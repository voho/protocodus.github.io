"""Compresses atauser001's FP32 Stable Audio Open Small ONNX graphs for ONNX Runtime Web.

cond.onnx  (input_ids [1,64], attention_mask [1,64], seconds_total [1]) -> (cross [1,65,768], global [1,768])
           MatMul weights >= 64x64 -> 4-bit com.microsoft:MatMulNBits (block_size=32, fp32 activations)
           t5.shared.weight [32128,768] -> per-row symmetric int8 (Gather -> Cast fp32 -> Mul scale)
           remaining large fp32 constants -> fp16 storage cast to fp32

dit.onnx   (x [1,64,256], t [1], cross [1,65,768], global [1,768]) -> v [1,64,256]
           MatMul weights >= 64x64 -> 4-bit com.microsoft:MatMulNBits (block_size=32, fp32 activations)
           remaining large fp32 constants -> fp16 storage cast to fp32

dec.onnx   (z [1,64,latlen]) -> audio [1,2,samples]
           Conv / ConvTranspose weights > 16 KB -> per-channel symmetric int8 DequantizeLinear -> fp32
           (use --dec-mode fp16 to store decoder weights as fp16 cast to fp32 instead)

Every graph writes external weights to <name>.data (64-byte aligned) and keeps all activations in fp32
so a single graph set runs across WASM and all WebGPU devices without shader-f16 divergence.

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
BLOCK_SIZE = 32


class ExternalWriter:
    def __init__(self, filename):
        self.filename = filename
        self.chunks = []
        self.offset = 0

    def add(self, name, array):
        arr = np.ascontiguousarray(array)
        if arr.dtype == np.float16:
            dtype = T.FLOAT16
        elif arr.dtype == np.uint8:
            dtype = T.UINT8
        elif arr.dtype == np.int8:
            dtype = T.INT8
        elif arr.dtype == np.float32:
            dtype = T.FLOAT
        else:
            raise ValueError(f'Unsupported external tensor dtype {arr.dtype} for {name}')
        pad = -self.offset % 64
        if pad:
            self.chunks.append(b'\x00' * pad)
            self.offset += pad
        blob = arr.tobytes()
        tensor = onnx.TensorProto(name=name, data_type=dtype, dims=list(arr.shape), data_location=T.EXTERNAL)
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


def quantize_nbits_4(weight_nk):
    """Packs [N, K] float32 matrix into asymmetric 4-bit MatMulNBits (block_size=32)."""
    n, k = weight_nk.shape
    blocks = -(-k // BLOCK_SIZE)
    v = np.zeros((n, blocks * BLOCK_SIZE), dtype=np.float32)
    v[:, :k] = weight_nk
    v = v.reshape(n, blocks, BLOCK_SIZE)

    lo = np.minimum(v.min(axis=-1), 0.0)
    hi = np.maximum(v.max(axis=-1), 0.0)
    scale = np.maximum((hi - lo) / 15.0, 1e-7).astype(np.float32)
    zp = np.clip(np.round(-lo / scale), 0, 15)
    q = np.clip(np.round(v / scale[..., None]) + zp[..., None], 0, 15).astype(np.uint8)

    # Pack two 4-bit values per uint8 byte (low nibble = even index, high nibble = odd index).
    q_packed = (q[..., 0::2] | (q[..., 1::2] << 4)).astype(np.uint8)
    zp_u8 = zp.astype(np.uint8)
    if blocks % 2:
        zp_u8 = np.pad(zp_u8, ((0, 0), (0, 1)))
    zp_packed = (zp_u8[:, 0::2] | (zp_u8[:, 1::2] << 4)).reshape(-1).astype(np.uint8)
    return q_packed, scale.reshape(-1), zp_packed, k, n


def quantize_nbits_4_symmetric(weight_nk):
    """Packs [N, K] float32 matrix into symmetric 4-bit MatMulNBits (block_size=32, no zp tensor)."""
    n, k = weight_nk.shape
    blocks = -(-k // BLOCK_SIZE)
    v = np.zeros((n, blocks * BLOCK_SIZE), dtype=np.float32)
    v[:, :k] = weight_nk
    v = v.reshape(n, blocks, BLOCK_SIZE)

    scale = np.maximum(np.abs(v).max(axis=-1) / 7.0, 1e-7).astype(np.float32)
    q = np.clip(np.round(v / scale[..., None]) + 8.0, 0, 15).astype(np.uint8)
    q_packed = (q[..., 0::2] | (q[..., 1::2] << 4)).astype(np.uint8)
    return q_packed, scale.reshape(-1), k, n


def quantize_per_row_int8(arr):
    """Symmetric per-row int8 quantization returning (q_int8, scale_fp16 [rows, 1])."""
    flat = arr.reshape(arr.shape[0], -1).astype(np.float32)
    max_abs = np.max(np.abs(flat), axis=1, keepdims=True)
    scale = np.maximum(max_abs / 127.0, 1e-7).astype(np.float16)
    q = np.clip(np.round(flat / scale.astype(np.float32)), -127, 127).astype(np.int8)
    return q.reshape(arr.shape), scale.reshape((arr.shape[0],) + (1,) * (arr.ndim - 1))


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


def transform_transformer(src_path, out_dir, name, bits=4, symmetric=False):
    t0 = time.time()
    model = onnx.load(src_path)
    g = model.graph
    inits = {t.name: t for t in g.initializer}
    init_arrays = {t.name: nh.to_array(t) for t in g.initializer if t.data_type == T.FLOAT}
    consumers = build_consumers(g)
    writer = ExternalWriter(f'{name}.data')

    new_inits = []
    replaced_inits = set()
    new_nodes = []
    matmul_count = 0
    gather_count = 0
    fp16_count = 0

    def add_cast_fp16(orig_name, arr):
        nonlocal fp16_count
        fp16_name = f'{orig_name}__fp16'
        new_inits.append(writer.add(fp16_name, arr.astype(np.float16)))
        cast_node = h.make_node('Cast', [fp16_name], [orig_name], name=f'Cast_{orig_name}', to=T.FLOAT)
        fp16_count += 1
        return cast_node

    # Pre-pass: insert Cast nodes and MatMulNBits nodes while keeping topological order.
    prepend_nodes = []
    for node in g.node:
        # 1. Quantize T5 token embedding Gather weight to per-row symmetric int8.
        if (
            node.op_type == 'Gather'
            and len(node.input) == 2
            and node.input[0] in init_arrays
            and init_arrays[node.input[0]].ndim == 2
            and init_arrays[node.input[0]].nbytes >= 1024 * 1024
            and node.input[0] not in replaced_inits
            and len(consumers.get(node.input[0], [])) == 1
        ):
            w_name = node.input[0]
            arr = init_arrays[w_name]
            q, scale = quantize_per_row_int8(arr)
            axis = 0
            for attr in node.attribute:
                if attr.name == 'axis':
                    axis = attr.i
            if axis == 0:
                q_name = f'{w_name}__i8'
                s_name = f'{w_name}__s16'
                s_f32_name = f'{w_name}__sf32'
                new_inits.append(writer.add(q_name, q))
                new_inits.append(writer.add(s_name, scale.squeeze(-1)))  # [V]
                g_q = f'{node.name}__gq'
                g_qf = f'{node.name}__gqf'
                g_s = f'{node.name}__gs'
                g_su = f'{node.name}__gsu'
                out_name = node.output[0]
                new_nodes.append(h.make_node('Gather', [q_name, node.input[1]], [g_q], name=f'{node.name}_qi8', axis=0))
                new_nodes.append(h.make_node('Cast', [g_q], [g_qf], name=f'{node.name}_qf32', to=T.FLOAT))
                new_nodes.append(h.make_node('Gather', [s_name, node.input[1]], [g_s], name=f'{node.name}_gs16', axis=0))
                new_nodes.append(h.make_node('Cast', [g_s], [g_su], name=f'{node.name}_gsf32', to=T.FLOAT))
                new_nodes.append(h.make_node('Unsqueeze', [g_su, f'{node.name}__neg1'], [s_f32_name], name=f'{node.name}_unsq'))
                new_inits.append(h.make_tensor(f'{node.name}__neg1', T.INT64, [1], [-1]))
                new_nodes.append(h.make_node('Mul', [g_qf, s_f32_name], [out_name], name=f'{node.name}_mul'))
                replaced_inits.add(w_name)
                gather_count += 1
                continue

        # 2. Replace 2D MatMul(A, B_const) with MatMulNBits(A, q, scales, [zp])
        if (
            node.op_type == 'MatMul'
            and len(node.input) == 2
            and node.input[1] in init_arrays
            and node.input[1] not in replaced_inits
            and len(consumers.get(node.input[1], [])) == 1
        ):
            b_name = node.input[1]
            b_arr = init_arrays[b_name]
            if b_arr.ndim == 2 and b_arr.shape[0] >= 64 and b_arr.shape[1] >= 64:
                # MatMul(A [..., K], B [K, N]) -> MatMulNBits expects B_nk = B.T [N, K]
                w_nk = np.ascontiguousarray(b_arr.T, dtype=np.float32)
                if symmetric:
                    q_packed, scale, k, n = quantize_nbits_4_symmetric(w_nk)
                    zp_packed = None
                else:
                    q_packed, scale, zp_packed, k, n = quantize_nbits_4(w_nk)
                q_name = f'{b_name}__q4'
                s_name = f'{b_name}__scale'
                s_f16 = scale.astype(np.float16)
                new_inits.append(writer.add(q_name, q_packed))
                new_inits.append(writer.add(s_name + '16', s_f16))
                prepend_nodes.append(h.make_node('Cast', [s_name + '16'], [s_name], name=f'Cast_{s_name}', to=T.FLOAT))
                mm_inputs = [node.input[0], q_name, s_name]
                if zp_packed is not None:
                    zp_name = f'{b_name}__zp'
                    new_inits.append(writer.add(zp_name, zp_packed))
                    mm_inputs.append(zp_name)
                new_nodes.append(
                    h.make_node(
                        'MatMulNBits',
                        mm_inputs,
                        list(node.output),
                        name=f'{node.name}_nbits',
                        domain=MS,
                        K=k,
                        N=n,
                        bits=bits,
                        block_size=BLOCK_SIZE,
                    )
                )
                replaced_inits.add(b_name)
                matmul_count += 1
                continue

        new_nodes.append(node)

    # Handle remaining initializers: store fp32 > 4 KB as fp16 cast to fp32; keep small ones exact.
    used_inputs = {inp for node in new_nodes for inp in node.input if inp}
    for init in g.initializer:
        if init.name in replaced_inits:
            continue
        if init.name not in used_inputs:
            continue
        if init.data_type == T.FLOAT and init.name in init_arrays and init_arrays[init.name].nbytes > 4096:
            prepend_nodes.append(add_cast_fp16(init.name, init_arrays[init.name]))
        else:
            new_inits.append(init)

    del g.initializer[:]
    g.initializer.extend(new_inits)
    del g.node[:]
    g.node.extend(prepend_nodes + new_nodes)
    set_opset(model)

    onnx_path = os.path.join(out_dir, f'{name}.onnx')
    data_path = os.path.join(out_dir, f'{name}.data')
    data_bytes = writer.save(data_path)
    onnx.save(model, onnx_path)
    total = os.path.getsize(onnx_path) + data_bytes
    print(f'[{name}] MatMulNBits={matmul_count}, GatherI8={gather_count}, FP16Cast={fp16_count}, '
          f'onnx={os.path.getsize(onnx_path)/1e6:.2f} MB, data={data_bytes/1e6:.2f} MB, '
          f'total={total/1e6:.2f} MB ({time.time()-t0:.1f}s)')
    return onnx_path


def transform_decoder(src_path, out_dir, name='dec', mode='int8'):
    t0 = time.time()
    model = onnx.load(src_path)
    g = model.graph
    init_arrays = {t.name: nh.to_array(t) for t in g.initializer if t.data_type == T.FLOAT}
    consumers = build_consumers(g)
    writer = ExternalWriter(f'{name}.data')

    new_inits = []
    replaced_inits = set()
    prepend_nodes = []
    quant_count = 0
    fp16_count = 0

    for node in g.node:
        if mode == 'int8' and node.op_type in ('Conv', 'ConvTranspose') and len(node.input) >= 2:
            w_name = node.input[1]
            if w_name in init_arrays and w_name not in replaced_inits and len(consumers.get(w_name, [])) == 1:
                arr = init_arrays[w_name]
                if arr.nbytes > 16384:
                    q, scale = quantize_per_row_int8(arr)
                    q_name = f'{w_name}__i8'
                    s_name = f'{w_name}__s'
                    zp_name = f'{w_name}__zp'
                    new_inits.append(writer.add(q_name, q))
                    new_inits.append(h.make_tensor(s_name, T.FLOAT, [arr.shape[0]], scale.reshape(-1).astype(np.float32)))
                    new_inits.append(h.make_tensor(zp_name, T.INT8, [arr.shape[0]], np.zeros(arr.shape[0], dtype=np.int8)))
                    prepend_nodes.append(
                        h.make_node('DequantizeLinear', [q_name, s_name, zp_name], [w_name], name=f'Dequant_{w_name}', axis=0)
                    )
                    replaced_inits.add(w_name)
                    quant_count += 1

    used_inputs = {inp for node in g.node for inp in node.input if inp}
    for init in g.initializer:
        if init.name in replaced_inits or init.name not in used_inputs:
            continue
        if mode == 'fp16' and init.data_type == T.FLOAT and init.name in init_arrays and init_arrays[init.name].nbytes > 16384:
            fp16_name = f'{init.name}__fp16'
            new_inits.append(writer.add(fp16_name, init_arrays[init.name].astype(np.float16)))
            prepend_nodes.append(h.make_node('Cast', [fp16_name], [init.name], name=f'Cast_{init.name}', to=T.FLOAT))
            fp16_count += 1
        else:
            new_inits.append(init)

    del g.initializer[:]
    g.initializer.extend(new_inits)
    old_nodes = list(g.node)
    del g.node[:]
    g.node.extend(prepend_nodes + old_nodes)
    set_opset(model)

    onnx_path = os.path.join(out_dir, f'{name}.onnx')
    data_path = os.path.join(out_dir, f'{name}.data')
    data_bytes = writer.save(data_path)
    onnx.save(model, onnx_path)
    total = os.path.getsize(onnx_path) + data_bytes
    print(f'[{name}:{mode}] DequantI8={quant_count}, FP16Cast={fp16_count}, '
          f'onnx={os.path.getsize(onnx_path)/1e6:.2f} MB, data={data_bytes/1e6:.2f} MB, '
          f'total={total/1e6:.2f} MB ({time.time()-t0:.1f}s)')
    return onnx_path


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
    """Exact SentencePiece Unigram Viterbi matching engine/tokenizer.js."""
    vocab = tokenizer_json['model']['vocab']
    unk_id = tokenizer_json['model'].get('unk_id', 2)
    eos_id = 1
    pad_id = 0
    trie = {}
    min_score = float('inf')
    for idx, (piece, score) in enumerate(vocab):
        if idx < 3:
            continue
        if score < min_score:
            min_score = score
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


def verify_quality(src_dir, out_dir, tokenize):
    print('\n--- Verifying quantized graphs vs FP32 reference ---')
    prompt = 'Tight Snare Drum'
    ids, mask = tokenize(prompt)
    ids_arr = np.array([ids], dtype=np.int64)
    mask_arr = np.array([mask], dtype=np.int64)
    sec_arr = np.array([2.0], dtype=np.float32)

    so = ort.SessionOptions()
    so.intra_op_num_threads = 4

    # 1. cond check
    c_ref = ort.InferenceSession(os.path.join(src_dir, 'cond.onnx'), so, providers=['CPUExecutionProvider'])
    cross_ref, glob_ref = c_ref.run(None, {'input_ids': ids_arr, 'attention_mask': mask_arr, 'seconds_total': sec_arr})
    del c_ref

    c_q = ort.InferenceSession(os.path.join(out_dir, 'cond.onnx'), so, providers=['CPUExecutionProvider'])
    cross_q, glob_q = c_q.run(None, {'input_ids': ids_arr, 'attention_mask': mask_arr, 'seconds_total': sec_arr})
    del c_q

    cond_cos = cosine(cross_ref, cross_q)
    glob_cos = cosine(glob_ref, glob_q)
    print(f'cond cosine: cross={cond_cos:.6f}, global={glob_cos:.6f}')

    # 2. dec check on fixed random latent (short 32 frames = ~1.5s)
    rng = np.random.default_rng(1234)
    z_test = rng.standard_normal((1, 64, 32), dtype=np.float32)
    d_ref = ort.InferenceSession(os.path.join(src_dir, 'dec.onnx'), so, providers=['CPUExecutionProvider'])
    a_ref = d_ref.run(None, {'z': z_test})[0]
    del d_ref

    d_q = ort.InferenceSession(os.path.join(out_dir, 'dec.onnx'), so, providers=['CPUExecutionProvider'])
    a_q = d_q.run(None, {'z': z_test})[0]
    del d_q

    dec_cos = cosine(a_ref, a_q)
    print(f'dec cosine (same latent): {dec_cos:.6f}, finite={np.isfinite(a_q).all()}, peak={np.abs(a_q).max():.4f}')

    # 3. Single DiT step check (quantized vs fp32)
    x_test = rng.standard_normal((1, 64, 256), dtype=np.float32)
    t_test = np.array([0.85], dtype=np.float32)
    dit_ref = ort.InferenceSession(os.path.join(src_dir, 'dit.onnx'), so, providers=['CPUExecutionProvider'])
    v_ref = dit_ref.run(None, {'x': x_test, 't': t_test, 'cross': cross_ref, 'global': glob_ref})[0]
    del dit_ref

    dit_q = ort.InferenceSession(os.path.join(out_dir, 'dit.onnx'), so, providers=['CPUExecutionProvider'])
    v_q = dit_q.run(None, {'x': x_test, 't': t_test, 'cross': cross_q, 'global': glob_q})[0]
    dit_cos = cosine(v_ref, v_q)
    print(f'dit 1-step cosine: {dit_cos:.6f}, finite={np.isfinite(v_q).all()}')

    # 4. Full 8-step pingpong run through quantized pipeline
    tt = pingpong_schedule(8)
    x = rng.standard_normal((1, 64, 256), dtype=np.float32)
    for s in range(8):
        v = dit_q.run(None, {'x': x, 't': np.array([tt[s]], dtype=np.float32), 'cross': cross_q, 'global': glob_q})[0]
        den = x - tt[s] * v
        if tt[s + 1] > 0:
            x = (1.0 - tt[s + 1]) * den + tt[s + 1] * rng.standard_normal((1, 64, 256), dtype=np.float32)
        else:
            x = den
    del dit_q
    d_q = ort.InferenceSession(os.path.join(out_dir, 'dec.onnx'), so, providers=['CPUExecutionProvider'])
    audio = d_q.run(None, {'z': x[:, :, :46]})[0]
    del d_q
    peak = float(np.abs(audio).max())
    print(f'end-to-end 8-step audio: shape={audio.shape}, finite={np.isfinite(audio).all()}, peak={peak:.4f}, rms={float(np.sqrt(np.mean(audio**2))):.4f}')
    return {'cond_cos': cond_cos, 'glob_cos': glob_cos, 'dec_cos': dec_cos, 'dit_cos': dit_cos, 'e2e_peak': peak}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src_dir')
    ap.add_argument('out_dir')
    ap.add_argument('--dec-mode', choices=['int8', 'fp16'], default='int8')
    ap.add_argument('--symmetric-dit', action='store_true')
    ap.add_argument('--ref-out', default='')
    ap.add_argument('--skip-verify', action='store_true')
    args = ap.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    transform_transformer(os.path.join(args.src_dir, 'cond.onnx'), args.out_dir, 'cond', bits=4, symmetric=False)
    transform_transformer(os.path.join(args.src_dir, 'dit.onnx'), args.out_dir, 'dit', bits=4, symmetric=args.symmetric_dit)
    transform_decoder(os.path.join(args.src_dir, 'dec.onnx'), args.out_dir, 'dec', mode=args.dec_mode)

    tok_json = json.load(open(os.path.join(args.src_dir, 'tokenizer.json'), encoding='utf-8'))
    tokenize = make_reference_tokenizer(tok_json)

    if not args.skip_verify:
        metrics = verify_quality(args.src_dir, args.out_dir, tokenize)
        if metrics['dec_cos'] < 0.96 and args.dec_mode == 'int8':
            print(f'WARN: dec_cos={metrics["dec_cos"]:.4f} < 0.96, re-exporting dec with fp16 storage...')
            transform_decoder(os.path.join(args.src_dir, 'dec.onnx'), args.out_dir, 'dec', mode='fp16')
            metrics = verify_quality(args.src_dir, args.out_dir, tokenize)
        assert metrics['cond_cos'] > 0.99, f'cond cosine too low: {metrics["cond_cos"]}'
        assert metrics['dec_cos'] > 0.96, f'dec cosine too low: {metrics["dec_cos"]}'
        assert 0.05 <= metrics['e2e_peak'] <= 5.0, f'unexpected e2e peak: {metrics["e2e_peak"]}'

    if args.ref_out:
        os.makedirs(os.path.dirname(args.ref_out), exist_ok=True)
        prompts = [
            'Tight Snare Drum',
            'expressive electric guitar solo, 120 BPM, G minor, note G2',
            'realistic tree frog croaking by a quiet pond at night',
            'cinematic metallic whoosh impact sound effect with deep sub tail',
            'drum breaks 174 BPM',
            '',
            'a very long prompt ' * 20,
        ]
        tokenizations = []
        for p in prompts:
            ids, mask = tokenize(p)
            tokenizations.append({'text': p, 'input_ids': ids, 'attention_mask': mask})
        ref = {
            'schedule': [float(v) for v in pingpong_schedule(8)],
            'tokenizations': tokenizations,
        }
        with open(args.ref_out, 'w', encoding='utf-8') as f:
            json.dump(ref, f, indent=2)
        print(f'Wrote {args.ref_out}')


if __name__ == '__main__':
    main()
