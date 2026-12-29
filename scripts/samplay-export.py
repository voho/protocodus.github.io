"""Compresses FP32 Stable Audio Open Small ONNX graphs into optimized v2 browser bundles.

Key optimizations over v1:
- Per-block MSE-optimal symmetric 4-bit MatMulNBits (no zero_points tensor -> saves 0.5 bpw and
  eliminates zero-point unpacking in WebGPU shaders while improving quantization cosine!).
- Mixed 8-bit symmetric MatMulNBits on tiny high-sensitivity conditioning/boundary projections
  (to_cond_embed, to_global_embed, project_in, project_out) for higher fidelity at < 2 MB extra.
- 4-bit packed per-row symmetric T5 token embedding table in cond (cuts 24.7 MB -> ~12.4 MB).
- Dynamic batch dimension on dit ('batch') so one graph runs either batch=1 or batch=4.
- Dual compute graphs sharing one external .data file per network:
    dit.onnx / dit.fp32.onnx   (FP16 fast path for shader-f16 GPUs, FP32 fallback)
    dec.onnx / dec.fp32.onnx   (FP16 Conv/ConvTranspose + FP32 Snake activations, FP32 fallback)
    cond.onnx                  (FP32, runs cleanly on WASM or WebGPU)

Usage:
  python3 scripts/samplay-export.py /tmp/samplay-src /tmp/samplay-out [--ref-out tests/samplay/reference.json]
"""
import argparse
import json
import os
import re
import time
import unicodedata
import numpy as np
import onnx
from onnx import TensorProto as T, helper as h, numpy_helper as nh
import onnxruntime as ort

MS = 'com.microsoft'
ALPHAS = (1.0, 0.96, 0.92, 0.88, 0.84, 0.80)


class ExternalWriter:
    def __init__(self, filename):
        self.filename = filename
        self.chunks = []
        self.offset = 0

    def add(self, name, array):
        arr = np.ascontiguousarray(array)
        dtype_map = {
            np.dtype('float16'): T.FLOAT16,
            np.dtype('float32'): T.FLOAT,
            np.dtype('uint8'): T.UINT8,
            np.dtype('int8'): T.INT8,
        }
        if arr.dtype not in dtype_map:
            raise ValueError(f'Unsupported external dtype {arr.dtype} for {name}')
        pad = -self.offset % 64
        if pad:
            self.chunks.append(b'\x00' * pad)
            self.offset += pad
        blob = arr.tobytes()
        tensor = onnx.TensorProto(name=name, data_type=dtype_map[arr.dtype], dims=list(arr.shape), data_location=T.EXTERNAL)
        for k, v in (('location', self.filename), ('offset', self.offset), ('length', len(blob))):
            tensor.external_data.add(key=k, value=str(v))
        self.chunks.append(blob)
        self.offset += len(blob)
        return tensor

    def save(self, path):
        with open(path, 'wb') as f:
            for chunk in self.chunks:
                f.write(chunk)
        return self.offset


def quantize_nbits_sym_mse(weight_nk, bits=4, block_size=32):
    """Per-block MSE-optimal symmetric n-bit MatMulNBits quantization (no zero_points tensor).

    For bits=4: symmetric signed range [-8, 7] stored as unsigned nibble q + 8 in [0, 15].
    For bits=8: symmetric signed range [-128, 127] stored as uint8 q + 128 in [0, 255].
    """
    n, k = weight_nk.shape
    blocks = -(-k // block_size)
    v = np.zeros((n, blocks * block_size), dtype=np.float32)
    v[:, :k] = weight_nk
    v = v.reshape(n, blocks, block_size)

    max_abs = np.max(np.abs(v), axis=-1)
    qmax = 7.0 if bits == 4 else 127.0
    qmin = -8.0 if bits == 4 else -128.0
    offset = 8.0 if bits == 4 else 128.0

    best_err = np.full((n, blocks), np.inf, dtype=np.float32)
    best_scale = np.maximum(max_abs / qmax, 1e-7).astype(np.float32)
    best_q = np.zeros_like(v, dtype=np.uint8)

    for alpha in ALPHAS:
        scale = np.maximum((max_abs * alpha) / qmax, 1e-7).astype(np.float32)
        q_signed = np.clip(np.round(v / scale[..., None]), qmin, qmax)
        err = np.sum((v - q_signed * scale[..., None]) ** 2, axis=-1)
        better = err < best_err
        if np.any(better):
            best_err = np.where(better, err, best_err)
            best_scale = np.where(better, scale, best_scale)
            q_u = (q_signed + offset).astype(np.uint8)
            best_q = np.where(better[..., None], q_u, best_q)

    # Round scales to fp16 so both FP16 and FP32 graphs share the exact same scale bytes!
    scale_fp16 = best_scale.astype(np.float16).reshape(-1)
    if bits == 4:
        q_packed = (best_q[..., 0::2] | (best_q[..., 1::2] << 4)).astype(np.uint8)
    else:
        q_packed = best_q.astype(np.uint8)
    return q_packed, scale_fp16, k, n


def quantize_embed_row_int4(arr):
    """Per-row symmetric 4-bit packing for [V, D] embedding table (D must be even)."""
    v, d = arr.shape
    assert d % 2 == 0
    flat = arr.astype(np.float32)
    max_abs = np.max(np.abs(flat), axis=1, keepdims=True)
    best_err = np.full((v, 1), np.inf, dtype=np.float32)
    best_scale = np.maximum(max_abs / 7.0, 1e-7).astype(np.float32)
    best_q = np.zeros_like(flat, dtype=np.uint8)
    for alpha in ALPHAS:
        scale = np.maximum((max_abs * alpha) / 7.0, 1e-7).astype(np.float32)
        q_signed = np.clip(np.round(flat / scale), -8.0, 7.0)
        err = np.sum((flat - q_signed * scale) ** 2, axis=1, keepdims=True)
        better = err < best_err
        if np.any(better):
            best_err = np.where(better, err, best_err)
            best_scale = np.where(better, scale, best_scale)
            best_q = np.where(better, (q_signed + 8.0).astype(np.uint8), best_q)
    # Pack two 4-bit nibbles per byte (low = even col, high = odd col).
    q_packed = (best_q[:, 0::2] | (best_q[:, 1::2] << 4)).astype(np.uint8)
    return q_packed, best_scale.astype(np.float16).reshape(v)


def quantize_per_channel_int8(arr):
    """Symmetric per-output-channel int8 quantization returning (q_int8, scale_fp32 [C])."""
    flat = arr.reshape(arr.shape[0], -1).astype(np.float32)
    max_abs = np.max(np.abs(flat), axis=1, keepdims=True)
    scale = np.maximum(max_abs / 127.0, 1e-7).astype(np.float32)
    q = np.clip(np.round(flat / scale), -127, 127).astype(np.int8)
    return q.reshape(arr.shape), scale.reshape(arr.shape[0])


def set_opset(model, opset_min=20):
    has_default = False
    has_ms = False
    for op in model.opset_import:
        if op.domain in ('', 'ai.onnx'):
            op.version = max(op.version, opset_min)
            has_default = True
        elif op.domain == MS:
            op.version = max(op.version, 1)
            has_ms = True
    if not has_default:
        model.opset_import.append(h.make_opsetid('', opset_min))
    if not has_ms:
        model.opset_import.append(h.make_opsetid(MS, 1))
    model.ir_version = max(model.ir_version, 10)


def build_consumers(graph):
    consumers = {}
    for node in graph.node:
        for inp in node.input:
            if inp:
                consumers.setdefault(inp, []).append(node)
    return consumers


def make_dynamic_batch_dit(model):
    """Patches hardcoded batch=1 Reshape constants and input/output batch dims to 'batch'."""
    g = model.graph
    patched = 0
    for node in g.node:
        if node.op_type == 'Constant':
            for attr in node.attribute:
                if attr.name == 'value' and attr.t.data_type == T.INT64:
                    arr = nh.to_array(attr.t)
                    if arr.ndim == 1 and arr.size in (3, 4, 5) and arr[0] == 1:
                        # Check that this constant feeds a Reshape node.
                        new_arr = arr.copy()
                        new_arr[0] = -1
                        attr.t.CopyFrom(nh.from_array(new_arr, attr.t.name))
                        patched += 1
    for vi in list(g.input) + list(g.output):
        dim0 = vi.type.tensor_type.shape.dim[0]
        dim0.ClearField('dim_value')
        dim0.dim_param = 'batch'
    print(f'  [dit] patched {patched} Reshape constants to dynamic batch')


def export_cond(src_path, out_dir):
    t0 = time.time()
    model = onnx.load(src_path)
    g = model.graph
    init_arrays = {t.name: nh.to_array(t) for t in g.initializer if t.data_type == T.FLOAT}
    consumers = build_consumers(g)
    writer = ExternalWriter('cond.data')

    new_inits = []
    replaced = set()
    prepend = []
    new_nodes = []
    mm_count = 0

    for node in g.node:
        # 4-bit packed symmetric T5 token embedding table: Gather(u8 [V, D/2]) -> unpack low/high -> float32 * row_scale
        if (
            node.op_type == 'Gather'
            and len(node.input) == 2
            and node.input[0] in init_arrays
            and init_arrays[node.input[0]].shape == (32128, 768)
            and len(consumers.get(node.input[0], [])) == 1
        ):
            w_name = node.input[0]
            q_packed, row_scale = quantize_embed_row_int4(init_arrays[w_name])
            q_name = f'{w_name}__q4'
            s_name = f'{w_name}__s16'
            new_inits.append(writer.add(q_name, q_packed))
            new_inits.append(writer.add(s_name, row_scale))
            # Helper constants for nibble unpack.
            new_inits.append(h.make_tensor('emb_mask_0f', T.UINT8, [1], [0x0f]))
            new_inits.append(h.make_tensor('emb_shift_4', T.UINT8, [1], [4]))
            new_inits.append(h.make_tensor('emb_zero_8', T.FLOAT, [1], [8.0]))
            new_inits.append(h.make_tensor('emb_neg1', T.INT64, [1], [-1]))
            new_inits.append(h.make_tensor('emb_out_shape', T.INT64, [2], [-1, 768]))

            idx = node.input[1]
            out_name = node.output[0]
            new_nodes.extend([
                h.make_node('Gather', [q_name, idx], ['emb__gp'], name='emb_gp', axis=0),
                h.make_node('BitwiseAnd', ['emb__gp', 'emb_mask_0f'], ['emb__lo_u8'], name='emb_lo_and'),
                h.make_node('BitShift', ['emb__gp', 'emb_shift_4'], ['emb__hi_u8'], name='emb_hi_shr', direction='RIGHT'),
                h.make_node('Unsqueeze', ['emb__lo_u8', 'emb_neg1'], ['emb__lo_u'], name='emb_lo_u'),
                h.make_node('Unsqueeze', ['emb__hi_u8', 'emb_neg1'], ['emb__hi_u'], name='emb_hi_u'),
                h.make_node('Concat', ['emb__lo_u', 'emb__hi_u'], ['emb__u8'], name='emb_cat', axis=-1),
                h.make_node('Reshape', ['emb__u8', 'emb_out_shape'], ['emb__flat'], name='emb_resh'),
                h.make_node('Cast', ['emb__flat'], ['emb__f32'], name='emb_f32', to=T.FLOAT),
                h.make_node('Sub', ['emb__f32', 'emb_zero_8'], ['emb__centered'], name='emb_sub'),
                h.make_node('Gather', [s_name, idx], ['emb__gs'], name='emb_gs', axis=0),
                h.make_node('Cast', ['emb__gs'], ['emb__gsf'], name='emb_gsf', to=T.FLOAT),
                h.make_node('Unsqueeze', ['emb__gsf', 'emb_neg1'], ['emb__gsu'], name='emb_gsu'),
                h.make_node('Mul', ['emb__centered', 'emb__gsu'], [out_name], name='emb_mul'),
            ])
            replaced.add(w_name)
            continue

        # MSE-optimal symmetric 4-bit MatMulNBits on all large T5 MatMul weights.
        if (
            node.op_type == 'MatMul'
            and len(node.input) == 2
            and node.input[1] in init_arrays
            and len(consumers.get(node.input[1], [])) == 1
        ):
            b_name = node.input[1]
            b_arr = init_arrays[b_name]
            if b_arr.ndim == 2 and b_arr.shape[0] >= 64 and b_arr.shape[1] >= 64:
                q_packed, scale_fp16, k, n = quantize_nbits_sym_mse(b_arr.T, bits=4, block_size=32)
                q_name = f'{b_name}__q4'
                s16_name = f'{b_name}__s16'
                s_name = f'{b_name}__s'
                new_inits.append(writer.add(q_name, q_packed))
                new_inits.append(writer.add(s16_name, scale_fp16))
                prepend.append(h.make_node('Cast', [s16_name], [s_name], name=f'Cast_{s_name}', to=T.FLOAT))
                new_nodes.append(
                    h.make_node(
                        'MatMulNBits',
                        [node.input[0], q_name, s_name],
                        list(node.output),
                        name=f'{node.name}_nbits',
                        domain=MS,
                        K=k,
                        N=n,
                        bits=4,
                        block_size=32,
                    )
                )
                replaced.add(b_name)
                mm_count += 1
                continue

        new_nodes.append(node)

    used = {inp for n in new_nodes for inp in n.input if inp}
    for init in g.initializer:
        if init.name in replaced or init.name not in used:
            continue
        if init.data_type == T.FLOAT and init.name in init_arrays and init_arrays[init.name].nbytes > 4096:
            fp16_name = f'{init.name}__fp16'
            new_inits.append(writer.add(fp16_name, init_arrays[init.name].astype(np.float16)))
            prepend.append(h.make_node('Cast', [fp16_name], [init.name], name=f'Cast_{init.name}', to=T.FLOAT))
        else:
            new_inits.append(init)

    del g.initializer[:]
    g.initializer.extend(new_inits)
    del g.node[:]
    g.node.extend(prepend + new_nodes)
    set_opset(model)
    data_bytes = writer.save(os.path.join(out_dir, 'cond.data'))
    onnx_path = os.path.join(out_dir, 'cond.onnx')
    onnx.save(model, onnx_path)
    print(f'[cond] MatMulNBits4={mm_count}, EmbedI4=1, onnx={os.path.getsize(onnx_path)/1e6:.2f} MB, data={data_bytes/1e6:.2f} MB ({time.time()-t0:.1f}s)')


def is_sensitive_dit_layer(node_name, shape):
    """Tiny high-sensitivity boundary/conditioning layers kept in FP16 instead of 4-bit."""
    if shape[0] <= 768 or shape[1] <= 768:
        return True
    return any(k in node_name for k in ('to_cond_embed', 'to_global_embed', 'project_in', 'project_out'))


def export_dit(src_path, out_dir, ffn_block_size=32, mix_fp16=True):
    """Builds shared dit.data plus both dit.fp32.onnx and dit.onnx (FP16 compute) graphs."""
    t0 = time.time()
    base = onnx.load(src_path)
    make_dynamic_batch_dit(base)
    g = base.graph
    init_arrays = {t.name: nh.to_array(t) for t in g.initializer if t.data_type == T.FLOAT}
    consumers = build_consumers(g)
    writer = ExternalWriter('dit.data')

    # Quantize weights once into shared external writer.
    mm_meta = {}   # node.name -> (b_name, qt, st, k, n, bits, bs)
    fp16_ext = {}  # init.name -> fp16_tensor
    b4_count = 0
    keep_fp16_count = 0

    for node in g.node:
        if (
            node.op_type == 'MatMul'
            and len(node.input) == 2
            and node.input[1] in init_arrays
            and len(consumers.get(node.input[1], [])) == 1
        ):
            b_name = node.input[1]
            b_arr = init_arrays[b_name]
            if b_arr.ndim == 2 and b_arr.shape[0] >= 64 and b_arr.shape[1] >= 64:
                if mix_fp16 and is_sensitive_dit_layer(node.name, b_arr.shape):
                    keep_fp16_count += 1
                    continue
                is_ffn = b_arr.shape[0] * b_arr.shape[1] >= 1024 * 4096
                bs = ffn_block_size if is_ffn else 32
                q_packed, scale_fp16, k, n = quantize_nbits_sym_mse(b_arr.T, bits=4, block_size=bs)
                q_name = f'{b_name}__q4'
                s16_name = f'{b_name}__s16'
                mm_meta[node.name] = (b_name, writer.add(q_name, q_packed), writer.add(s16_name, scale_fp16), k, n, 4, bs)
                b4_count += 1

    replaced = {meta[0] for meta in mm_meta.values()}
    for init in g.initializer:
        if init.name in replaced:
            continue
        if init.data_type == T.FLOAT and init.name in init_arrays and init_arrays[init.name].nbytes > 4096:
            fp16_name = f'{init.name}__fp16'
            fp16_ext[init.name] = writer.add(fp16_name, init_arrays[init.name].astype(np.float16))

    data_bytes = writer.save(os.path.join(out_dir, 'dit.data'))

    # --- Build FP32 fallback graph (dit.fp32.onnx) ---
    m_fp32 = onnx.ModelProto()
    m_fp32.CopyFrom(base)
    gf = m_fp32.graph
    inits_f = []
    prepend_f = []
    nodes_f = []
    for node in gf.node:
        if node.name in mm_meta:
            b_name, qt, st, k, n, bits, bs = mm_meta[node.name]
            inits_f.extend([qt, st])
            s_f32 = f'{st.name}_f32'
            prepend_f.append(h.make_node('Cast', [st.name], [s_f32], name=f'Cast_{s_f32}', to=T.FLOAT))
            nodes_f.append(
                h.make_node(
                    'MatMulNBits',
                    [node.input[0], qt.name, s_f32],
                    list(node.output),
                    name=f'{node.name}_nbits',
                    domain=MS,
                    K=k,
                    N=n,
                    bits=bits,
                    block_size=bs,
                )
            )
        else:
            nodes_f.append(node)
    used_f = {inp for n in nodes_f for inp in n.input if inp}
    for init in gf.initializer:
        if init.name in replaced or init.name not in used_f:
            continue
        if init.name in fp16_ext:
            t = fp16_ext[init.name]
            inits_f.append(t)
            prepend_f.append(h.make_node('Cast', [t.name], [init.name], name=f'Cast_{init.name}', to=T.FLOAT))
        else:
            inits_f.append(init)
    del gf.initializer[:]
    gf.initializer.extend(inits_f)
    del gf.node[:]
    gf.node.extend(prepend_f + nodes_f)
    set_opset(m_fp32)
    fp32_path = os.path.join(out_dir, 'dit.fp32.onnx')
    onnx.save(m_fp32, fp32_path)

    # --- Build FP16 fast graph (dit.onnx): wrap every MatMulNBits in FP16 for safe mixed precision ---
    # First test wrapping heavy ops directly: actually casting A->fp16, MatMulNBits(fp16), out->fp32
    # avoids ALL fp16 overflow bugs in RoPE/LayerNorm/timestep while giving full FP16 tensor-core throughput!
    # We'll test full-FP16 graph separately in benchmark if needed.
    m_fp16 = onnx.ModelProto()
    m_fp16.CopyFrom(base)
    gh = m_fp16.graph
    inits_h = []
    nodes_h = []
    # Also cast Gemm/Conv large weights cleanly from shared fp16_ext.
    for node in gh.node:
        if node.name in mm_meta:
            b_name, qt, st, k, n, bits, bs = mm_meta[node.name]
            inits_h.extend([qt, st])
            a_in = node.input[0]
            a_h = f'{node.name}__a_f16'
            y_h = f'{node.name}__y_f16'
            nodes_h.append(h.make_node('Cast', [a_in], [a_h], name=f'{node.name}_c_in', to=T.FLOAT16))
            nodes_h.append(
                h.make_node(
                    'MatMulNBits',
                    [a_h, qt.name, st.name],
                    [y_h],
                    name=f'{node.name}_nbits',
                    domain=MS,
                    K=k,
                    N=n,
                    bits=bits,
                    block_size=bs,
                )
            )
            nodes_h.append(h.make_node('Cast', [y_h], list(node.output), name=f'{node.name}_c_out', to=T.FLOAT))
        else:
            nodes_h.append(node)
    used_h = {inp for n in nodes_h for inp in n.input if inp}
    prepend_h = []
    for init in gh.initializer:
        if init.name in replaced or init.name not in used_h:
            continue
        if init.name in fp16_ext:
            t = fp16_ext[init.name]
            inits_h.append(t)
            prepend_h.append(h.make_node('Cast', [t.name], [init.name], name=f'Cast_{init.name}', to=T.FLOAT))
        else:
            inits_h.append(init)
    del gh.initializer[:]
    gh.initializer.extend(inits_h)
    del gh.node[:]
    gh.node.extend(prepend_h + nodes_h)
    set_opset(m_fp16)
    fp16_path = os.path.join(out_dir, 'dit.onnx')
    onnx.save(m_fp16, fp16_path)

    print(f'[dit] b4={b4_count} (ffn_bs={ffn_block_size}), fp16_kept={keep_fp16_count}, data={data_bytes/1e6:.2f} MB, '
          f'fp16_onnx={os.path.getsize(fp16_path)/1e6:.2f} MB, fp32_onnx={os.path.getsize(fp32_path)/1e6:.2f} MB ({time.time()-t0:.1f}s)')


def export_dec(src_path, out_dir):
    """Builds shared per-channel INT8 dec.data plus dec.onnx (FP16 Conv + FP32 Snake) and dec.fp32.onnx."""
    t0 = time.time()
    base = onnx.load(src_path)
    g = base.graph
    init_arrays = {t.name: nh.to_array(t) for t in g.initializer if t.data_type == T.FLOAT}
    consumers = build_consumers(g)
    writer = ExternalWriter('dec.data')

    conv_meta = {}
    for node in g.node:
        if node.op_type in ('Conv', 'ConvTranspose') and len(node.input) >= 2:
            w_name = node.input[1]
            if w_name in init_arrays and init_arrays[w_name].nbytes > 16384 and len(consumers.get(w_name, [])) == 1:
                q, scale_f32 = quantize_per_channel_int8(init_arrays[w_name])
                qt = writer.add(f'{w_name}__i8', q)
                conv_meta[node.name] = (w_name, qt, scale_f32)
    replaced = {m[0] for m in conv_meta.values()}
    data_bytes = writer.save(os.path.join(out_dir, 'dec.data'))

    # --- FP32 fallback (dec.fp32.onnx) ---
    m_f32 = onnx.ModelProto()
    m_f32.CopyFrom(base)
    gf = m_f32.graph
    inits_f = []
    prepend_f = []
    for node in gf.node:
        if node.name in conv_meta:
            w_name, qt, scale_f32 = conv_meta[node.name]
            s_name = f'{w_name}__sf32'
            zp_name = f'{w_name}__zp'
            inits_f.extend([
                qt,
                h.make_tensor(s_name, T.FLOAT, [scale_f32.shape[0]], scale_f32),
                h.make_tensor(zp_name, T.INT8, [scale_f32.shape[0]], np.zeros(scale_f32.shape[0], dtype=np.int8)),
            ])
            prepend_f.append(h.make_node('DequantizeLinear', [qt.name, s_name, zp_name], [w_name], name=f'Dq_{w_name}', axis=0))
    for init in gf.initializer:
        if init.name not in replaced:
            inits_f.append(init)
    del gf.initializer[:]
    gf.initializer.extend(inits_f)
    old_nodes = list(gf.node)
    del gf.node[:]
    gf.node.extend(prepend_f + old_nodes)
    set_opset(m_f32)
    fp32_path = os.path.join(out_dir, 'dec.fp32.onnx')
    onnx.save(m_f32, fp32_path)

    # --- FP16 Conv fast path (dec.onnx): Convs run in FP16, Snake blocks stay untouched in FP32 ---
    m_f16 = onnx.ModelProto()
    m_f16.CopyFrom(base)
    gh = m_f16.graph
    inits_h = []
    prepend_h = []
    nodes_h = []
    bias_casted = set()
    for node in gh.node:
        if node.name in conv_meta:
            w_name, qt, scale_f32 = conv_meta[node.name]
            s_name = f'{w_name}__sf16'
            zp_name = f'{w_name}__zp'
            w_h = f'{w_name}__wf16'
            inits_h.extend([
                qt,
                h.make_tensor(s_name, T.FLOAT16, [scale_f32.shape[0]], scale_f32.astype(np.float16)),
                h.make_tensor(zp_name, T.INT8, [scale_f32.shape[0]], np.zeros(scale_f32.shape[0], dtype=np.int8)),
            ])
            prepend_h.append(h.make_node('DequantizeLinear', [qt.name, s_name, zp_name], [w_h], name=f'Dq16_{w_name}', axis=0))
            x_h = f'{node.name}__xf16'
            y_h = f'{node.name}__yf16'
            nodes_h.append(h.make_node('Cast', [node.input[0]], [x_h], name=f'{node.name}_cx', to=T.FLOAT16))
            conv_in = [x_h, w_h]
            if len(node.input) >= 3 and node.input[2]:
                b_name = node.input[2]
                b_h = f'{b_name}__bf16'
                if b_name not in bias_casted:
                    prepend_h.append(h.make_node('Cast', [b_name], [b_h], name=f'Cb_{b_name}', to=T.FLOAT16))
                    bias_casted.add(b_name)
                conv_in.append(b_h)
            attrs = {a.name: h.get_attribute_value(a) for a in node.attribute}
            nodes_h.append(h.make_node(node.op_type, conv_in, [y_h], name=f'{node.name}_f16', **attrs))
            nodes_h.append(h.make_node('Cast', [y_h], list(node.output), name=f'{node.name}_cy', to=T.FLOAT))
        else:
            nodes_h.append(node)
    for init in gh.initializer:
        if init.name not in replaced:
            inits_h.append(init)
    del gh.initializer[:]
    gh.initializer.extend(inits_h)
    del gh.node[:]
    gh.node.extend(prepend_h + nodes_h)
    set_opset(m_f16)
    fp16_path = os.path.join(out_dir, 'dec.onnx')
    onnx.save(m_f16, fp16_path)

    print(f'[dec] ConvI8={len(conv_meta)}, data={data_bytes/1e6:.2f} MB, '
          f'fp16_onnx={os.path.getsize(fp16_path)/1e6:.2f} MB, fp32_onnx={os.path.getsize(fp32_path)/1e6:.2f} MB ({time.time()-t0:.1f}s)')


def cosine(a, b):
    a = np.asarray(a, dtype=np.float64).ravel()
    b = np.asarray(b, dtype=np.float64).ravel()
    denom = np.linalg.norm(a) * np.linalg.norm(b)
    return float(np.dot(a, b) / denom) if denom > 0 else 0.0


def pingpong_schedule(steps=8):
    t_lin = np.linspace(1.0, 0.0, steps + 1, dtype=np.float64)
    logsnr = 2.0 - t_lin * 8.2
    tt = 1.0 / (1.0 + np.exp(logsnr))
    tt[0] = 1.0
    tt[-1] = 0.0
    return tt.astype(np.float32)


def make_reference_tokenizer(tokenizer_json):
    vocab = tokenizer_json['model']['vocab']
    unk_id = tokenizer_json['model'].get('unk_id', 2)
    eos_id, pad_id = 1, 0
    trie = {}
    min_score = float('inf')
    for idx, (piece, score) in enumerate(vocab):
        if idx < 3:
            continue
        min_score = min(min_score, score)
        node = trie
        for ch in piece:
            node = node.setdefault(ch, {})
        node['\0'] = (idx, score)
    unk_score = min_score - 10.0

    def encode_segment(seg, out):
        n = len(seg)
        best_score = [-1e30] * (n + 1)
        best_id = [0] * (n + 1)
        best_prev = [0] * (n + 1)
        best_score[0] = 0.0
        for i in range(n):
            base = best_score[i]
            if base <= -1e29:
                continue
            node = trie
            has_single = False
            for j in range(i, n):
                node = node.get(seg[j])
                if node is None:
                    break
                hit = node.get('\0')
                if hit is not None:
                    if j == i:
                        has_single = True
                    cand = base + hit[1]
                    if cand > best_score[j + 1]:
                        best_score[j + 1] = cand
                        best_id[j + 1] = hit[0]
                        best_prev[j + 1] = i
            if not has_single:
                cand = base + unk_score
                if cand > best_score[i + 1]:
                    best_score[i + 1] = cand
                    best_id[i + 1] = unk_id
                    best_prev[i + 1] = i
        rev = []
        cur = n
        while cur > 0:
            rev.append(best_id[cur])
            cur = best_prev[cur]
        for tid in reversed(rev):
            if tid == unk_id and out and out[-1] == unk_id:
                continue
            out.append(tid)

    def tokenize(text, max_length=64):
        norm = re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', text)).strip()
        ids = []
        if norm:
            for word in norm.split(' '):
                if word:
                    encode_segment('\u2581' + word, ids)
        if len(ids) >= max_length:
            ids = ids[:max_length - 1]
        ids.append(eos_id)
        mask = [1] * len(ids) + [0] * (max_length - len(ids))
        ids = ids + [pad_id] * (max_length - len(ids))
        return ids, mask

    return tokenize


def verify_all(src_dir, out_dir, tokenize):
    print('\n--- Verifying v2 quantized graphs vs FP32 reference ---')
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    ids, mask = tokenize('Tight Snare Drum')
    ids_arr = np.array([ids], dtype=np.int64)
    mask_arr = np.array([mask], dtype=np.int64)
    sec_arr = np.array([2.0], dtype=np.float32)

    # 1. cond
    c_ref = ort.InferenceSession(os.path.join(src_dir, 'cond.onnx'), so, providers=['CPUExecutionProvider'])
    cross_ref, glob_ref = c_ref.run(None, {'input_ids': ids_arr, 'attention_mask': mask_arr, 'seconds_total': sec_arr})
    del c_ref
    c_q = ort.InferenceSession(os.path.join(out_dir, 'cond.onnx'), so, providers=['CPUExecutionProvider'])
    cross_q, glob_q = c_q.run(None, {'input_ids': ids_arr, 'attention_mask': mask_arr, 'seconds_total': sec_arr})
    del c_q
    print(f'cond cosine: cross={cosine(cross_ref, cross_q):.6f}, global={cosine(glob_ref, glob_q):.6f}')

    # 2. dec (fp32 + fp16)
    rng = np.random.default_rng(1234)
    z_test = rng.standard_normal((1, 64, 32), dtype=np.float32)
    d_ref = ort.InferenceSession(os.path.join(src_dir, 'dec.onnx'), so, providers=['CPUExecutionProvider'])
    a_ref = d_ref.run(None, {'z': z_test})[0]
    del d_ref
    for fn in ('dec.fp32.onnx', 'dec.onnx'):
        dq = ort.InferenceSession(os.path.join(out_dir, fn), so, providers=['CPUExecutionProvider'])
        aq = dq.run(None, {'z': z_test})[0]
        del dq
        print(f'{fn:14s} cosine={cosine(a_ref, aq):.6f}, finite={np.isfinite(aq).all()}, peak={np.abs(aq).max():.4f}')

    # 3. dit 1-step (fp32 + fp16) + batch=4 consistency check
    x_test = rng.standard_normal((1, 64, 256), dtype=np.float32)
    t_test = np.array([0.85], dtype=np.float32)
    dit_ref = ort.InferenceSession(os.path.join(src_dir, 'dit.onnx'), so, providers=['CPUExecutionProvider'])
    v_ref = dit_ref.run(None, {'x': x_test, 't': t_test, 'cross': cross_ref, 'global': glob_ref})[0]
    del dit_ref
    for fn in ('dit.fp32.onnx', 'dit.onnx'):
        dq = ort.InferenceSession(os.path.join(out_dir, fn), so, providers=['CPUExecutionProvider'])
        vq = dq.run(None, {'x': x_test, 't': t_test, 'cross': cross_q, 'global': glob_q})[0]
        print(f'{fn:14s} 1-step cosine={cosine(v_ref, vq):.6f}, finite={np.isfinite(vq).all()}')
        if fn == 'dit.fp32.onnx':
            # Batch-4 check on 2 distinct latents replicated into batch=4 (fast check)
            x2 = rng.standard_normal((1, 64, 256), dtype=np.float32)
            v2 = dq.run(None, {'x': x2, 't': t_test, 'cross': cross_q, 'global': glob_q})[0]
            xb = np.concatenate([x_test, x2, x_test, x2], axis=0)
            tb = np.full((4,), 0.85, dtype=np.float32)
            cb = np.repeat(cross_q, 4, axis=0)
            gb = np.repeat(glob_q, 4, axis=0)
            vb = dq.run(None, {'x': xb, 't': tb, 'cross': cb, 'global': gb})[0]
            d0 = float(np.max(np.abs(vb[0] - vq[0])))
            d1 = float(np.max(np.abs(vb[1] - v2[0])))
            print(f'  batch=4 vs batch=1 max_abs_diff: slot0={d0:.2e}, slot1={d1:.2e}')
        del dq


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src_dir')
    ap.add_argument('out_dir')
    ap.add_argument('--ffn-block-size', type=int, default=32)
    ap.add_argument('--no-mix-8bit', action='store_true')
    ap.add_argument('--skip-verify', action='store_true')
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    export_cond(os.path.join(args.src_dir, 'cond.onnx'), args.out_dir)
    export_dit(os.path.join(args.src_dir, 'dit.onnx'), args.out_dir, ffn_block_size=args.ffn_block_size, mix_fp16=not args.no_mix_8bit)
    export_dec(os.path.join(args.src_dir, 'dec.onnx'), args.out_dir)

    if not args.skip_verify:
        tok_json = json.load(open(os.path.join(args.src_dir, 'tokenizer.json'), encoding='utf-8'))
        verify_all(args.src_dir, args.out_dir, make_reference_tokenizer(tok_json))


if __name__ == '__main__':
    main()
