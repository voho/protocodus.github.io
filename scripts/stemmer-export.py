"""Writes Stem Fission v1-Small as modular ONNX graphs for ONNX Runtime Web (v2).

encoder.onnx    mel [1,1,800,128] -> r0..r8  (incremental adapters, INT4 block_size=256 DQ -> FP16 MatMul)
separator:      13 tiny graphs sharing ONE separator.data (INT8 block_size=32 DQ -> FP16 MatMul, eps=1e-6):
  spec_enc      spectrum [1,4,34,1025] -> bands [1,128,32,128]   (loop 26x over padded 832 frames)
  core_pre      bands [1,128,801,128], r0 -> x0 [801,128,384]
  l0_time       x [32,801,384] -> y [32,801,384]                 (loop 4x along bands)
  l0_band       x [101,128,384] -> y [101,128,384]               (loop 8x along padded 808 frames)
  core_l1       x0 [801,128,384], r1, r2 -> skip0 [801,128,384], x1 [401,128,384]
  core_l2       x1 [401,128,384], r3 -> skip1 [401,128,384], x2 [201,128,384]
  core_l34      x2 [201,128,384], r4, r5 -> y4 [201,128,384]
  core_l5       y4 [201,128,384], skip1 [401,128,384], r6 -> y5 [401,128,384]
  core_l6       y5 [401,128,384], skip0 [801,128,384], r7 -> y7 [801,128,384]
  l7_time       x [32,801,384] -> y [32,801,384]                 (loop 4x along bands)
  l7_band       x [101,128,384] -> y [101,128,384]               (loop 8x along padded 808 frames)
  core_post     x7 [801,128,384], r8 -> hidden [1,128,801,128]
  spec_dec      hidden [1,128,34,128] -> masks [1,16,32,1025]    (loop 26x, FP16 in f16 mode)

Every graph also emits a *.fp32.onnx sibling reading the same *.data for GPUs without shader-f16.
Needs torch, numpy, onnx, a clone of https://github.com/facebookresearch/stem-fission and a folder
with its v1-Small encoder and separator weights.
Usage: python3 scripts/stemmer-export.py CLONE WEIGHTS OUT [--enc-block 256] [--sep-block 32] [--segment 32]
Then:  node scripts/stemmer-model.mjs OUT <onnxruntime-web folder>
"""
import argparse, math, sys
from pathlib import Path
import numpy as np, onnx, torch
from onnx import TensorProto as T, helper as h

sys.path.insert(0, sys.argv[1] if len(sys.argv) > 1 else '.')
from stem_fission.encoder import SAMPLE_RATE as ENC_SR, STEP_LENGTH
from stem_fission.models import MODELS

FRAMES, FREQS = 801, 1025
SPEC = MODELS['v1-Small']
MS = 'com.microsoft'
RMS_EPS = 1e-6


def pack_int4(arr_i8):
    """Pack signed int8 values in [-8, 7] into ONNX INT4 (two's complement, low nibble first)."""
    flat = np.clip(arr_i8, -8, 7).astype(np.int8).reshape(-1)
    if len(flat) % 2:
        flat = np.pad(flat, (0, 1))
    u = flat.view(np.uint8) & 0x0F
    return (u[0::2] | (u[1::2] << 4)).astype(np.uint8)


class DataPack:
    """Packs external tensors for one or more graphs into a single 64-byte-aligned .data file."""
    def __init__(self, location, state, wide):
        self.location, self.state, self.wide = location, state, wide
        self.data, self.at, self.meta = [], 0, {}

    def ensure(self, key, array, dtype_override=None, dims_override=None):
        if key in self.meta:
            return self.meta[key]
        kind = dtype_override if dtype_override is not None else {
            'float16': T.FLOAT16, 'uint8': T.UINT8, 'int8': T.INT8, 'float32': T.FLOAT,
        }[str(array.dtype)]
        dims = tuple(dims_override) if dims_override is not None else tuple(array.shape)
        self.at += -self.at % 64
        blob = np.ascontiguousarray(array).tobytes()
        self.data.append((self.at, blob))
        self.meta[key] = (kind, dims, self.at, len(blob))
        self.at += len(blob)
        return self.meta[key]

    def save(self, out):
        if self.wide:
            return
        Path(out).mkdir(parents=True, exist_ok=True)
        with open(f'{out}/{self.location}', 'wb') as f:
            for at, blob in self.data:
                f.seek(at)
                f.write(blob)
        print(f'{self.location}: {self.at / 1e6:.2f} MB')


class Graph:
    def __init__(self, pack, name):
        self.pack, self.name, self.state, self.wide = pack, name, pack.state, pack.wide
        self.nodes, self.inits, self.n, self.const_cache = [], [], 0, {}
        self.ftype = T.FLOAT if self.wide else T.FLOAT16

    def op(self, kind, inputs, domain='', outputs=1, **attrs):
        self.n += 1
        outs = [f'{kind}_{self.n}' + (f'_{i}' if outputs > 1 else '') for i in range(outputs)]
        self.nodes.append(h.make_node(kind, inputs, outs, name=f'{kind}_{self.n}', domain=domain, **attrs))
        return outs[0] if outputs == 1 else outs

    def ints(self, *v):
        key = ('i', v)
        if key not in self.const_cache:
            nm = f'ints_{len(self.const_cache)}'
            self.inits.append(h.make_tensor(nm, T.INT64, [len(v)], v))
            self.const_cache[key] = nm
        return self.const_cache[key]

    def raw(self, name, array, dtype_override=None, dims_override=None):
        if name in self.const_cache:
            return name
        kind, dims, off, length = self.pack.ensure(name, array, dtype_override, dims_override)
        t = onnx.TensorProto(name=name, data_type=kind, dims=dims, data_location=T.EXTERNAL)
        for k, v in (('location', self.pack.location), ('offset', off), ('length', length)):
            t.external_data.add(key=k, value=str(v))
        self.inits.append(t)
        self.const_cache[name] = name
        return name

    def weight(self, name, array):
        a = array.numpy() if isinstance(array, torch.Tensor) else np.asarray(array)
        self.raw(name, a.astype(np.float16))
        if not self.wide:
            return name
        if name + ':f32' not in self.const_cache:
            self.nodes.append(h.make_node('Cast', [name], [name + ':f32'], name='Cast_' + name, to=T.FLOAT))
            self.const_cache[name + ':f32'] = name
        return name + ':f32'

    def p(self, name):
        return self.weight(name, self.state[name])

    def linear(self, x, name, bits, block, w=None, bias='auto'):
        w = self.state[name + '.weight'] if w is None else w
        b = self.p(name + '.bias') if bias == 'auto' and name + '.bias' in self.state else ''
        n, k = w.shape
        if n < 64 or k % block != 0:
            y = self.op('MatMul', [x, self.weight(name + '.weight', w.T)])
            return self.op('Add', [y, b]) if b else y
        wt = w.T.numpy().astype(np.float32)  # [K, N]
        v = wt.reshape(k // block, block, n)
        qmax = 7.0 if bits == 4 else 127.0
        scale = np.maximum(np.abs(v).max(axis=1) / qmax, 1e-7).astype(np.float16)  # [K/block, N]
        qmin, qhi = (-8, 7) if bits == 4 else (-128, 127)
        qi = np.clip(np.round(v / scale[:, None, :].astype(np.float32)), qmin, qhi).astype(np.int8).reshape(k, n)
        if bits == 4:
            q_name = self.raw(name + '.q4', pack_int4(qi), dtype_override=T.INT4, dims_override=(k, n))
        else:
            q_name = self.raw(name + '.q8', qi)
        s_name = self.weight(name + '.s', scale)
        w_dq = self.op('DequantizeLinear', [q_name, s_name], axis=0, block_size=block)
        y = self.op('MatMul', [x, w_dq])
        return self.op('Add', [y, b]) if b else y

    def reshape(self, x, *shape): return self.op('Reshape', [x, self.ints(*shape)])
    def transpose(self, x, *perm): return self.op('Transpose', [x], perm=perm)
    def slice(self, x, axis, start, end, step=1):
        return self.op('Slice', [x, self.ints(start), self.ints(end), self.ints(axis), self.ints(step)])
    def silu(self, x): return self.op('Mul', [x, self.op('Sigmoid', [x])])
    def rms(self, x, name, eps=RMS_EPS):
        return self.op('SimplifiedLayerNormalization', [x, self.p(name + '.weight')], axis=-1, epsilon=eps)
    def rope(self, x, angles, name, heads):
        cos = self.weight(name + '.cos', angles.cos())
        sin = self.weight(name + '.sin', angles.sin())
        return self.op('RotaryEmbedding', [x, self.ints(0), cos, sin], MS, interleaved=1, num_heads=heads,
                       rotary_embedding_dim=2 * angles.shape[-1])
    def attend(self, q, k, v, heads, bias=None):
        return self.op('MultiHeadAttention', [q, k, v] + (['', '', bias] if bias else []), MS, num_heads=heads)
    def conv2d(self, x, n, pads):
        return self.op('Conv', [x, self.p(n + '.weight'), self.p(n + '.bias')], kernel_shape=[3, 3], pads=pads)

    def save(self, out, inputs, outputs):
        Path(out).mkdir(parents=True, exist_ok=True)
        suffix = '.fp32' if self.wide else ''
        g = h.make_graph(self.nodes, self.name, [h.make_tensor_value_info(*i) for i in inputs],
                         [h.make_tensor_value_info(*o) for o in outputs], self.inits)
        m = h.make_model(g, opset_imports=[h.make_opsetid('', 21), h.make_opsetid(MS, 1)], ir_version=10)
        onnx.save(m, f'{out}/{self.name}{suffix}.onnx')
        print(f'  {self.name}{suffix}.onnx: {len(self.nodes)} nodes')


def residual_shapes(kind):
    s = SPEC.separator
    return [(f'r{i}', kind, [1, -(-800 // st) if i else 800, 1, s.dim]) for i, st in enumerate((1, *s.strides))]


def encoder(enc, sep, block, wide, out):
    c = SPEC.encoder
    pack = DataPack('encoder.data', {**{'e.' + k: v for k, v in enc.items()}, **{'s.' + k: v for k, v in sep.items()}}, wide)
    g = Graph(pack, 'encoder')
    x = g.op('Cast', ['mel'], to=g.ftype)
    x = g.op('Conv', [x, g.p('e.patch_embedding.weight'), g.p('e.patch_embedding.bias')], strides=[4, 16], kernel_shape=[4, 16])
    x = g.reshape(g.transpose(x, 0, 2, 3, 1), 1, 1600, c.dim)
    norm = lambda t, n: g.op('LayerNormalization', [t, g.p(n + '.weight'), g.p(n + '.bias')], axis=-1, epsilon=1e-5)
    x = norm(x, 'e.patch_norm')

    hd = c.dim // c.heads
    freq = torch.pi * 2 ** torch.linspace(0, math.log2(112), hd // 4)
    step = torch.linspace(-1, 1, 200)[:, None, None] * freq
    patch = torch.linspace(-1, 1, 8)[None, :, None] * freq
    angles = torch.cat(torch.broadcast_tensors(step, patch), -1).flatten(0, 1)

    pos = ((torch.arange(800) * (441 / 44100) * ENC_SR - (STEP_LENGTH - 1) / 2) / STEP_LENGTH).clamp(0, 199)
    left = pos.long(); right = (left + 1).clamp(max=199); w = (pos - left)[:, None]
    ones = g.weight('ones', np.ones(1024))
    wl = g.weight('lerp.left', 1 - w); wr = g.weight('lerp.right', w)
    left_i, right_i = g.ints(*left.tolist()), g.ints(*right.tolist())

    # Accumulate weighted layer features incrementally per stride group so only ~7.8 MB f16 stays live
    # instead of all 25 [1, 800, 1024] feature maps (41 MB f16 / 82 MB fp32).
    strides = (1, *SPEC.separator.strides)
    groups = {}
    for idx, st in enumerate(strides):
        groups.setdefault(st, []).append(idx)
    acc = {}
    for st, idxs in groups.items():
        bias = np.stack([g.state[f's.adapters.{i}.layer_bias'].numpy() for i in idxs])[:, None, :]
        acc[st] = g.weight(f'ad.bias.s{st}', bias)

    def accum(x, layer_idx):
        y = g.op('ReduceMean', [g.reshape(x, 1600, 128, c.dim // 128), g.ints(-1)], keepdims=0)
        y = g.reshape(y, 200, 1024)
        y = g.op('Add', [g.op('Mul', [g.op('Gather', [y, left_i]), wl]),
                         g.op('Mul', [g.op('Gather', [y, right_i]), wr])])
        f1 = g.op('LayerNormalization', [y, ones], axis=-1, epsilon=1e-5)
        f_by_st = {1: f1}
        prev = f1
        for st in (2, 4, 8):
            prev = g.slice(prev, 0, 0, 800 // (st // 2), 2)
            f_by_st[st] = prev
        for st, idxs in groups.items():
            ws = np.stack([g.state[f's.adapters.{i}.layer_weight'][layer_idx].numpy() for i in idxs])[:, None, :]
            wn = g.weight(f'ad.w.s{st}.{layer_idx}', ws)
            acc[st] = g.op('Add', [acc[st], g.op('Mul', [f_by_st[st], wn])])

    accum(x, 0)
    for i in range(c.depth):
        n = f'e.blocks.{i}.'
        q, k, v = g.op('Split', [g.linear(norm(x, n + 'attention_norm'), n + 'qkv', 4, block)], outputs=3, axis=-1, num_outputs=3)
        a = g.attend(g.rope(q, angles, 'rope', c.heads), g.rope(k, angles, 'rope', c.heads), v, c.heads)
        x = g.op('Add', [x, g.linear(a, n + 'attention_out', 4, block)])
        gate, value = g.op('Split', [g.linear(norm(x, n + 'feed_forward_norm'), n + 'feed_forward_in', 4, block)], outputs=2, axis=-1, num_outputs=2)
        x = g.op('Add', [x, g.linear(g.op('Mul', [g.silu(gate), value]), n + 'feed_forward_out', 4, block)])
        if i == c.depth - 1:
            x = norm(x, 'e.norm')
        accum(x, i + 1)

    by_idx = {}
    for st, idxs in groups.items():
        if len(idxs) == 1:
            by_idx[idxs[0]] = acc[st]
        else:
            for idx, part in zip(idxs, g.op('Split', [acc[st]], outputs=len(idxs), axis=0, num_outputs=len(idxs))):
                by_idx[idx] = part
    for i in range(len(strides)):
        n = f's.adapters.{i}.'
        y = g.linear(g.op('Gelu', [g.linear(by_idx[i], n + 'proj_in', 4, block)]), n + 'proj_out', 4, block)
        y = g.op('Conv', [g.transpose(y, 0, 2, 1), g.p(n + 'conv.weight'), g.p(n + 'conv.bias')],
                 group=384, kernel_shape=[3], pads=[1, 1])
        y = g.reshape(g.transpose(y, 0, 2, 1), 1, -1, 1, 384)
        g.nodes.append(h.make_node('Identity', [y], [f'r{i}'], name=f'out_{i}'))

    g.save(out, [('mel', T.FLOAT, [1, 1, 800, 128])], residual_shapes(g.ftype))
    pack.save(out)


def separator(sep, block, segment, wide, out):
    c = SPEC.separator
    freq = 10000 ** (-torch.arange(0, 64, 2) / 64)
    angles = torch.outer(torch.arange(FRAMES), freq)
    pack = DataPack('separator.data', sep, wide)

    def spectral(g, x, n, queries, frames, keys):
        d, hs = c.spectral_dim, c.spectral_heads
        kv = g.state[n + 'key_value.weight'].unflatten(0, (hs, 2, d // hs)).transpose(0, 1).flatten(0, 2)
        k, v = g.op('Split', [g.linear(g.rms(x, n + 'norm'), n + 'key_value', 8, block, kv)], outputs=2, axis=-1, num_outputs=2)
        q = g.weight(n + 'queries', g.state[n + 'queries'].transpose(0, 1).flatten(1)[None])
        q = g.op('Expand', [q, g.ints(frames, queries, d)])
        x = g.linear(g.attend(q, k, v, hs, g.weight(n + 'bias', g.state[n + 'bias'][None])), n + 'out', 8, block)
        value, gate = g.op('Split', [g.linear(g.rms(x, n + 'feed_forward_norm'), n + 'feed_forward_in', 8, block)], outputs=2, axis=-1, num_outputs=2)
        return g.op('Add', [x, g.linear(g.op('Mul', [value, g.silu(gate)]), n + 'feed_forward_out', 8, block)])

    def emit_block(g, x, n, length, conv):
        a = g.rms(x, n + 'attention.norm')
        q, k, v = g.op('Split', [g.linear(a, n + 'attention.qkv', 8, block)], outputs=3, axis=-1, num_outputs=3)
        rope = lambda t: g.rope(t, angles[:length], f'rope.{length}', c.heads)
        y = g.attend(rope(q), rope(k), v, c.heads)
        gain = g.weight(n + 'attention.value_gain', g.state[n + 'attention.value_gain'].view(-1, 1).expand(-1, 64).flatten())
        y = g.reshape(g.op('Add', [y, g.op('Mul', [v, gain])]), 0, 0, c.heads, 64)
        gate = g.op('Unsqueeze', [g.op('Sigmoid', [g.linear(a, n + 'attention.gate', 8, block)]), g.ints(-1)])
        y = g.reshape(g.op('Mul', [y, gate]), 0, 0, c.heads * 64)
        x = g.op('Add', [x, g.linear(y, n + 'attention.out', 8, block)])
        if conv:
            a, b = g.op('Split', [g.linear(g.rms(x, n + 'conv.norm_in'), n + 'conv.proj_in', 8, block)], outputs=2, axis=-1, num_outputs=2)
            y = g.transpose(g.op('Mul', [a, g.op('Sigmoid', [b])]), 0, 2, 1)
            pad = c.conv_kernel // 2
            y = g.op('Conv', [y, g.p(n + 'conv.conv.weight'), g.p(n + 'conv.conv.bias')], group=c.dim, kernel_shape=[c.conv_kernel], pads=[pad, pad])
            y = g.silu(g.rms(g.transpose(y, 0, 2, 1), n + 'conv.norm_out'))
            x = g.op('Add', [x, g.linear(y, n + 'conv.proj_out', 8, block)])
        y = g.linear(g.op('Gelu', [g.linear(g.rms(x, n + 'feed_forward.0'), n + 'feed_forward.1', 8, block)]), n + 'feed_forward.3', 8, block)
        return g.rms(g.op('Add', [x, y]), n + 'norm')

    def in_parts(g, x, n, length, conv, parts, rows):
        if parts == 1:
            return emit_block(g, x, n, length, conv)
        if rows % parts != 0:
            xp = g.op('Pad', [x, g.ints(0, 0, 0, parts - (rows % parts), 0, 0)])
            ps = g.op('Split', [xp], outputs=parts, axis=0, num_outputs=parts)
            return g.slice(g.op('Concat', [emit_block(g, p, n, length, conv) for p in ps], axis=0), 0, 0, rows)
        ps = g.op('Split', [x], outputs=parts, axis=0, num_outputs=parts)
        return g.op('Concat', [emit_block(g, p, n, length, conv) for p in ps], axis=0)

    def add_res(g, x, i, frames, covered):
        r = g.op('Pad', [f'r{i}', g.ints(0, 0, 0, 0, 0, frames - covered, 0, 0)]) if frames > covered else f'r{i}'
        return g.op('Add', [x, r])

    def down_op(g, x, idx):
        n = f'downsample.{idx}.'
        y = g.op('Conv', [g.transpose(x, 1, 2, 0), g.p(n + 'conv.weight'), g.p(n + 'conv.bias')], group=c.dim, kernel_shape=[5], strides=[2], pads=[2, 2])
        return g.silu(g.rms(g.linear(g.transpose(y, 2, 0, 1), n + 'proj', 8, block), n + 'norm'))

    def up_op(g, x, skip, frames, longer, idx):
        following = g.op('Gather', [x, g.ints(*range(1, frames), frames - 1)])
        half = g.op('Mul', [g.op('Add', [x, following]), g.weight('half', np.array([.5]))])
        pair = g.op('Concat', [g.reshape(x, frames, 1, c.bands, c.dim), g.reshape(half, frames, 1, c.bands, c.dim)], axis=1)
        x = g.reshape(pair, 2 * frames, c.bands, c.dim)
        if 2 * frames > longer:
            x = g.slice(x, 0, 0, longer)
        return g.op('Add', [x, g.linear(skip, f'upsample.{idx}.proj', 8, block)])

    # 1. spec_enc: [1, 4, S+2, 1025] -> [1, 128, S, 128]
    g = Graph(pack, 'spec_enc')
    x = g.transpose(g.conv2d(g.op('Cast', ['spectrum'], to=g.ftype), 'encoder.conv_in', [0, 1, 0, 1]), 0, 2, 3, 1)
    x = g.rms(g.reshape(x, segment, FREQS, c.spectral_dim), 'encoder.norm_in')
    x = spectral(g, x, 'encoder.attention.', c.bands, segment, FREQS)
    x = g.transpose(g.reshape(x, 1, segment, c.bands, c.spectral_dim), 0, 3, 1, 2)
    g.nodes.append(h.make_node('Identity', [x], ['bands'], name='out'))
    g.save(out, [('spectrum', T.FLOAT, [1, 4, segment + 2, FREQS])], [('bands', g.ftype, [1, c.spectral_dim, segment, c.bands])])

    # 2. core_pre: bands [1, 128, 801, 128], r0 -> x0 [801, 128, 384]
    g = Graph(pack, 'core_pre')
    y = g.rms(g.transpose(g.conv2d('bands', 'encoder.conv_out', [1, 1, 1, 1]), 0, 2, 3, 1), 'encoder.norm_out')
    y = g.reshape(add_res(g, y, 0, FRAMES, 800), FRAMES, c.bands, c.dim)
    g.nodes.append(h.make_node('Identity', [y], ['x0'], name='out'))
    g.save(out, [('bands', g.ftype, [1, c.spectral_dim, FRAMES, c.bands]), ('r0', g.ftype, [1, 800, 1, c.dim])],
           [('x0', g.ftype, [FRAMES, c.bands, c.dim])])

    # 3. l0 / l7 axial blocks (looped in JS over fixed-shape slices; zero Split/Concat bloat)
    for li, pfx in ((0, 'l0'), (7, 'l7')):
        g = Graph(pack, f'{pfx}_time')
        g.nodes.append(h.make_node('Identity', [emit_block(g, 'x', f'layers.{li}.time.', FRAMES, True)], ['y'], name='out'))
        g.save(out, [('x', g.ftype, [32, FRAMES, c.dim])], [('y', g.ftype, [32, FRAMES, c.dim])])
        g = Graph(pack, f'{pfx}_band')
        g.nodes.append(h.make_node('Identity', [emit_block(g, 'x', f'layers.{li}.band.', c.bands, False)], ['y'], name='out'))
        g.save(out, [('x', g.ftype, [101, c.bands, c.dim])], [('y', g.ftype, [101, c.bands, c.dim])])

    # 4. core_l1: x0, r1, r2 -> skip0 [801, 128, 384], x1 [401, 128, 384]
    g = Graph(pack, 'core_l1')
    skip0 = g.reshape(add_res(g, g.reshape('x0', 1, FRAMES, c.bands, c.dim), 1, FRAMES, 800), FRAMES, c.bands, c.dim)
    x = down_op(g, skip0, 0)
    x = g.transpose(in_parts(g, g.transpose(x, 1, 0, 2), 'layers.1.time.', 401, True, 4, c.bands), 1, 0, 2)
    x = in_parts(g, x, 'layers.1.band.', c.bands, False, 4, 401)
    x1 = g.reshape(add_res(g, g.reshape(x, 1, 401, c.bands, c.dim), 2, 401, 400), 401, c.bands, c.dim)
    g.nodes.append(h.make_node('Identity', [skip0], ['skip0'], name='out0'))
    g.nodes.append(h.make_node('Identity', [x1], ['x1'], name='out1'))
    g.save(out, [('x0', g.ftype, [FRAMES, c.bands, c.dim]), ('r1', g.ftype, [1, 800, 1, c.dim]), ('r2', g.ftype, [1, 400, 1, c.dim])],
           [('skip0', g.ftype, [FRAMES, c.bands, c.dim]), ('x1', g.ftype, [401, c.bands, c.dim])])

    # 5. core_l2: x1, r3 -> skip1 [401, 128, 384], x2 [201, 128, 384]
    g = Graph(pack, 'core_l2')
    x = down_op(g, 'x1', 1)
    x = g.transpose(emit_block(g, g.transpose(x, 1, 0, 2), 'layers.2.time.', 201, True), 1, 0, 2)
    x = emit_block(g, x, 'layers.2.band.', c.bands, False)
    x2 = g.reshape(add_res(g, g.reshape(x, 1, 201, c.bands, c.dim), 3, 201, 200), 201, c.bands, c.dim)
    g.nodes.append(h.make_node('Identity', ['x1'], ['skip1'], name='out0'))
    g.nodes.append(h.make_node('Identity', [x2], ['x2'], name='out1'))
    g.save(out, [('x1', g.ftype, [401, c.bands, c.dim]), ('r3', g.ftype, [1, 200, 1, c.dim])],
           [('skip1', g.ftype, [401, c.bands, c.dim]), ('x2', g.ftype, [201, c.bands, c.dim])])

    # 6. core_l34: x2, r4, r5 -> y4 [201, 128, 384]  (stride 8 bottleneck)
    g = Graph(pack, 'core_l34')
    x = down_op(g, 'x2', 2)  # [101, 128, 384]
    for i in (3, 4):
        x = g.transpose(emit_block(g, g.transpose(x, 1, 0, 2), f'layers.{i}.time.', 101, True), 1, 0, 2)
        x = emit_block(g, x, f'layers.{i}.band.', c.bands, False)
        x = g.reshape(add_res(g, g.reshape(x, 1, 101, c.bands, c.dim), i + 1, 101, 100), 101, c.bands, c.dim)
    y4 = up_op(g, x, 'x2', 101, 201, 2)
    g.nodes.append(h.make_node('Identity', [y4], ['y4'], name='out'))
    g.save(out, [('x2', g.ftype, [201, c.bands, c.dim]), ('r4', g.ftype, [1, 100, 1, c.dim]), ('r5', g.ftype, [1, 100, 1, c.dim])],
           [('y4', g.ftype, [201, c.bands, c.dim])])

    # 7. core_l5: y4, skip1, r6 -> y5 [401, 128, 384]
    g = Graph(pack, 'core_l5')
    x = g.transpose(emit_block(g, g.transpose('y4', 1, 0, 2), 'layers.5.time.', 201, True), 1, 0, 2)
    x = emit_block(g, x, 'layers.5.band.', c.bands, False)
    x = g.reshape(add_res(g, g.reshape(x, 1, 201, c.bands, c.dim), 6, 201, 200), 201, c.bands, c.dim)
    y5 = up_op(g, x, 'skip1', 201, 401, 1)
    g.nodes.append(h.make_node('Identity', [y5], ['y5'], name='out'))
    g.save(out, [('y4', g.ftype, [201, c.bands, c.dim]), ('skip1', g.ftype, [401, c.bands, c.dim]), ('r6', g.ftype, [1, 200, 1, c.dim])],
           [('y5', g.ftype, [401, c.bands, c.dim])])

    # 8. core_l6: y5, skip0, r7 -> y7 [801, 128, 384]
    g = Graph(pack, 'core_l6')
    x = g.transpose(in_parts(g, g.transpose('y5', 1, 0, 2), 'layers.6.time.', 401, True, 4, c.bands), 1, 0, 2)
    x = in_parts(g, x, 'layers.6.band.', c.bands, False, 4, 401)
    x = g.reshape(add_res(g, g.reshape(x, 1, 401, c.bands, c.dim), 7, 401, 400), 401, c.bands, c.dim)
    y7 = up_op(g, x, 'skip0', 401, FRAMES, 0)
    g.nodes.append(h.make_node('Identity', [y7], ['y7'], name='out'))
    g.save(out, [('y5', g.ftype, [401, c.bands, c.dim]), ('skip0', g.ftype, [FRAMES, c.bands, c.dim]), ('r7', g.ftype, [1, 400, 1, c.dim])],
           [('y7', g.ftype, [FRAMES, c.bands, c.dim])])

    # 9. core_post: x7, r8 -> hidden [1, 128, 801, 128]
    g = Graph(pack, 'core_post')
    y = add_res(g, g.reshape('x7', 1, FRAMES, c.bands, c.dim), 8, FRAMES, 800)
    y = g.conv2d(g.transpose(y, 0, 3, 1, 2), 'decoder.conv_in', [1, 1, 1, 1])
    g.nodes.append(h.make_node('Identity', [y], ['hidden'], name='out'))
    g.save(out, [('x7', g.ftype, [FRAMES, c.bands, c.dim]), ('r8', g.ftype, [1, 800, 1, c.dim])],
           [('hidden', g.ftype, [1, c.spectral_dim, FRAMES, c.bands])])

    # 10. spec_dec: hidden [1, 128, S+2, 128] -> masks [1, 16, S, 1025] (FP16 in f16 mode)
    g = Graph(pack, 'spec_dec')
    y = g.transpose('hidden', 0, 2, 3, 1)
    y = spectral(g, g.reshape(y, segment + 2, c.bands, c.spectral_dim), 'decoder.attention.', FREQS, segment + 2, c.bands)
    y = g.conv2d(g.transpose(g.reshape(y, 1, segment + 2, FREQS, c.spectral_dim), 0, 3, 1, 2), 'decoder.conv_out', [0, 1, 0, 1])
    g.nodes.append(h.make_node('Identity', [y], ['masks'], name='out'))
    g.save(out, [('hidden', g.ftype, [1, c.spectral_dim, segment + 2, c.bands])],
           [('masks', g.ftype, [1, 16, segment, FREQS])])

    pack.save(out)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('clone'); p.add_argument('weights'); p.add_argument('out')
    p.add_argument('--enc-block', type=int, default=256)
    p.add_argument('--sep-block', type=int, default=32)
    p.add_argument('--segment', type=int, default=32)
    a = p.parse_args()
    enc = torch.load(a.weights + '/' + SPEC.encoder_weights, map_location='cpu', weights_only=True, mmap=True)
    sep = torch.load(a.weights + '/' + next(iter(SPEC.separator_weights.values())), map_location='cpu', weights_only=True, mmap=True)
    for wide in (False, True):
        encoder(enc, sep, a.enc_block, wide, a.out)
        separator(sep, a.sep_block, a.segment, wide, a.out)
