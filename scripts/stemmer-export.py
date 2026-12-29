"""Writes Stem Fission v1-Small as two ONNX graphs for ONNX Runtime Web.

encoder.onnx    mel [1,1,800,128] -> r0..r8, what the encoder adds to the separator at each layer
separator.onnx  spectrum [1,4,801,1025], r0..r8 -> masks [1,16,801,1025]

Weights go to <name>.data as 16-bit floats and n-bit blocks. The *.fp32.onnx graphs read the same
data and widen it, for graphics cards without 16-bit shaders.
Needs torch, numpy, onnx, a clone of https://github.com/facebookresearch/stem-fission and a folder
with its v1-Small encoder and separator weights.
Usage: python3 scripts/stemmer-export.py CLONE WEIGHTS OUT [--enc-bits 4|8|16] [--sep-bits 4|8|16]
Then:  node scripts/stemmer-model.mjs OUT <onnxruntime-web folder>
"""
import argparse, math, sys
import numpy as np, onnx, torch
from onnx import TensorProto as T, helper as h
sys.path.insert(0, sys.argv[1] if len(sys.argv) > 1 else '.')
from stem_fission.encoder import SAMPLE_RATE as ENC_SR, STEP_LENGTH
from stem_fission.models import MODELS

FRAMES, FREQS = 801, 1025
SPEC = MODELS['v1-Small']
MS = 'com.microsoft'


class Graph:
    def __init__(self, name, state, bits, wide):
        self.name, self.state, self.bits, self.wide = name, state, bits, wide
        self.nodes, self.inits, self.data, self.at, self.n = [], [], [], 0, 0
        self.const_cache = {}
        self.ftype = T.FLOAT if wide else T.FLOAT16

    def op(self, kind, inputs, domain='', outputs=1, **attrs):
        self.n += 1
        outs = [f'{kind}_{self.n}' + (f'_{i}' if outputs > 1 else '') for i in range(outputs)]
        self.nodes.append(h.make_node(kind, inputs, outs, name=f'{kind}_{self.n}', domain=domain, **attrs))
        return outs[0] if outputs == 1 else outs

    def ints(self, *v):
        key = ('i', v)
        if key not in self.const_cache:
            name = f'ints_{len(self.const_cache)}'
            self.inits.append(h.make_tensor(name, T.INT64, [len(v)], v))
            self.const_cache[key] = name
        return self.const_cache[key]

    def raw(self, name, array):
        """Adds an external tensor and returns its name."""
        if name in self.const_cache: return name
        kind = {'float16': T.FLOAT16, 'uint8': T.UINT8, 'float32': T.FLOAT}[str(array.dtype)]
        self.at += -self.at % 64
        blob = np.ascontiguousarray(array).tobytes()
        t = onnx.TensorProto(name=name, data_type=kind, dims=array.shape, data_location=T.EXTERNAL)
        for k, v in (('location', f'{self.name}.data'), ('offset', self.at), ('length', len(blob))):
            t.external_data.add(key=k, value=str(v))
        self.inits.append(t)
        self.data.append((self.at, blob)); self.at += len(blob)
        self.const_cache[name] = name
        return name

    def weight(self, name, array):
        """A float constant in the graph's precision."""
        a = array.numpy() if isinstance(array, torch.Tensor) else np.asarray(array)
        self.raw(name, a.astype(np.float16))
        if not self.wide: return name
        if name + ':f32' not in self.const_cache:
            self.nodes.append(h.make_node('Cast', [name], [name + ':f32'], name='Cast_' + name, to=T.FLOAT))
            self.const_cache[name + ':f32'] = name
        return name + ':f32'

    def p(self, name): return self.weight(name, self.state[name])

    def linear(self, x, name, w=None, bias='auto'):
        w = self.state[name + '.weight'] if w is None else w
        b = self.p(name + '.bias') if bias == 'auto' and name + '.bias' in self.state else ''
        n, k = w.shape
        if self.bits == 16 or n < 64:
            y = self.op('MatMul', [x, self.weight(name + '.weight', w.T)])
            return self.op('Add', [y, b]) if b else y
        block = 32
        blocks = -(-k // block)
        v = np.zeros((n, blocks * block), np.float32); v[:, :k] = w.numpy()
        v = v.reshape(n, blocks, block)
        if self.bits == 8:
            scale = np.maximum(np.abs(v).max(-1) / 127, 1e-7).astype(np.float16)
            q = np.clip(np.round(v / scale[..., None].astype(np.float32)), -128, 127) + 128
            q, zp = q.astype(np.uint8), ''
        else:
            lo, hi = np.minimum(v.min(-1), 0), np.maximum(v.max(-1), 0)
            scale = np.maximum((hi - lo) / 15, 1e-7).astype(np.float16)
            s = scale.astype(np.float32)
            z = np.clip(np.round(-lo / s), 0, 15)
            q = np.clip(np.round(v / s[..., None]) + z[..., None], 0, 15).astype(np.uint8)
            q = q[..., 0::2] | q[..., 1::2] << 4
            z = np.pad(z.astype(np.uint8), ((0, 0), (0, blocks % 2)))
            zp = self.raw(name + '.zp', (z[:, 0::2] | z[:, 1::2] << 4).reshape(-1))
        inputs = [x, self.raw(name + '.q', q), self.weight(name + '.scale', scale.reshape(-1)), zp, '', b]
        while not inputs[-1]: inputs.pop()
        return self.op('MatMulNBits', inputs, MS, K=k, N=n, bits=self.bits, block_size=block)

    def reshape(self, x, *shape): return self.op('Reshape', [x, self.ints(*shape)])
    def transpose(self, x, *perm): return self.op('Transpose', [x], perm=perm)
    def slice(self, x, axis, start, end, step=1):
        return self.op('Slice', [x, self.ints(start), self.ints(end), self.ints(axis), self.ints(step)])
    def silu(self, x): return self.op('Mul', [x, self.op('Sigmoid', [x])])
    def rms(self, x, name, eps=1e-24):
        return self.op('SimplifiedLayerNormalization', [x, self.p(name + '.weight')], axis=-1, epsilon=eps)

    def rope(self, x, angles, name, heads):
        cos = self.weight(name + '.cos', angles.cos()); sin = self.weight(name + '.sin', angles.sin())
        return self.op('RotaryEmbedding', [x, self.ints(0), cos, sin], MS, interleaved=1, num_heads=heads,
                       rotary_embedding_dim=2 * angles.shape[-1])

    def attend(self, q, k, v, heads, bias=None):
        return self.op('MultiHeadAttention', [q, k, v] + (['', '', bias] if bias else []), MS, num_heads=heads)

    def save(self, out, inputs, outputs):
        suffix = '.fp32' if self.wide else ''
        g = h.make_graph(self.nodes, self.name, [h.make_tensor_value_info(*i) for i in inputs],
                         [h.make_tensor_value_info(*o) for o in outputs], self.inits)
        m = h.make_model(g, opset_imports=[h.make_opsetid('', 20), h.make_opsetid(MS, 1)], ir_version=10)
        onnx.save(m, f'{out}/{self.name}{suffix}.onnx')
        if not self.wide:
            with open(f'{out}/{self.name}.data', 'wb') as f:
                for at, blob in self.data: f.seek(at); f.write(blob)
        print(self.name, 'wide' if self.wide else '', len(self.nodes), 'nodes', self.at / 1e6, 'MB')


def residual_shapes(kind):
    s = SPEC.separator
    return [(f'r{i}', kind, [1, -(-800 // st) if i else 800, 1, s.dim]) for i, st in enumerate((1, *s.strides))]


def encoder(enc, sep, bits, wide, out):
    c = SPEC.encoder
    g = Graph('encoder', {**{'e.' + k: v for k, v in enc.items()}, **{'s.' + k: v for k, v in sep.items()}}, bits, wide)
    x = g.op('Cast', ['mel'], to=g.ftype)
    x = g.op('Conv', [x, g.p('e.patch_embedding.weight'), g.p('e.patch_embedding.bias')], strides=[4, 16], kernel_shape=[4, 16])
    x = g.reshape(g.transpose(x, 0, 2, 3, 1), 1, 1600, c.dim)
    norm = lambda x, n: g.op('LayerNormalization', [x, g.p(n + '.weight'), g.p(n + '.bias')], axis=-1, epsilon=1e-5)
    x = norm(x, 'e.patch_norm')

    hd = c.dim // c.heads
    freq = torch.pi * 2 ** torch.linspace(0, math.log2(112), hd // 4)
    step = torch.linspace(-1, 1, 200)[:, None, None] * freq
    patch = torch.linspace(-1, 1, 8)[None, :, None] * freq
    angles = torch.cat(torch.broadcast_tensors(step, patch), -1).flatten(0, 1)

    pos = ((torch.arange(800) * (441 / 44100) * ENC_SR - (STEP_LENGTH - 1) / 2) / STEP_LENGTH).clamp(0, 199)
    left = pos.long(); right = (left + 1).clamp(max=199); w = (pos - left)[:, None]
    ones = g.weight('ones', np.ones(1024)); wl = g.weight('lerp.left', 1 - w); wr = g.weight('lerp.right', w)
    left, right = g.ints(*left.tolist()), g.ints(*right.tolist())
    features = []
    def pool(x):
        y = g.op('ReduceMean', [g.reshape(x, 1600, 128, c.dim // 128), g.ints(-1)], keepdims=0)
        y = g.reshape(y, 200, 1024)
        y = g.op('Add', [g.op('Mul', [g.op('Gather', [y, left]), wl]), g.op('Mul', [g.op('Gather', [y, right]), wr])])
        features.append(g.reshape(g.op('LayerNormalization', [y, ones], axis=-1, epsilon=1e-5), 1, 800, 1024))
    pool(x)
    for i in range(c.depth):
        n = f'e.blocks.{i}.'
        q, k, v = g.op('Split', [g.linear(norm(x, n + 'attention_norm'), n + 'qkv')], outputs=3, axis=-1, num_outputs=3)
        a = g.attend(g.rope(q, angles, 'rope', c.heads), g.rope(k, angles, 'rope', c.heads), v, c.heads)
        x = g.op('Add', [x, g.linear(a, n + 'attention_out')])
        gate, value = g.op('Split', [g.linear(norm(x, n + 'feed_forward_norm'), n + 'feed_forward_in')], outputs=2, axis=-1, num_outputs=2)
        x = g.op('Add', [x, g.linear(g.op('Mul', [g.silu(gate), value]), n + 'feed_forward_out')])
        if i == c.depth - 1: x = norm(x, 'e.norm')
        pool(x)

    outs = []
    for i, stride in enumerate((1, *SPEC.separator.strides)):
        n = f's.adapters.{i}.'
        # The weighted sum of the layers, taken in groups so that no shader binds too many buffers.
        total = g.p(n + 'layer_bias')
        for l, f in enumerate(features):
            total = g.op('Add', [g.op('Mul', [f, g.weight(f'{n}layer_weight.{l}', g.state[n + 'layer_weight'][l])]), total])
        y = g.slice(total, 1, 0, 800, stride) if stride > 1 else total
        y = g.linear(g.op('Gelu', [g.linear(y, n + 'proj_in')]), n + 'proj_out')
        y = g.op('Conv', [g.transpose(y, 0, 2, 1), g.p(n + 'conv.weight'), g.p(n + 'conv.bias')], group=384, kernel_shape=[3], pads=[1, 1])
        y = g.reshape(g.transpose(y, 0, 2, 1), 1, -1, 1, 384)
        g.nodes.append(h.make_node('Identity', [y], [f'r{i}'], name=f'out_{i}'))
    g.save(out, [('mel', T.FLOAT, [1, 1, 800, 128])], residual_shapes(g.ftype))


def separator(sep, bits, wide, out, segment=89):
    c = SPEC.separator
    g = Graph('separator', sep, bits, wide)

    def spectral(x, n, queries, frames, keys):
        """x [frames, keys, dim] -> [frames, queries, dim]"""
        d, hs = c.spectral_dim, c.spectral_heads
        kv = g.state[n + 'key_value.weight'].unflatten(0, (hs, 2, d // hs)).transpose(0, 1).flatten(0, 2)
        k, v = g.op('Split', [g.linear(g.rms(x, n + 'norm', 1e-6), n + 'key_value', kv)], outputs=2, axis=-1, num_outputs=2)
        q = g.weight(n + 'queries', g.state[n + 'queries'].transpose(0, 1).flatten(1)[None])
        q = g.op('Expand', [q, g.ints(frames, queries, d)])
        x = g.linear(g.attend(q, k, v, hs, g.weight(n + 'bias', g.state[n + 'bias'][None])), n + 'out')
        value, gate = g.op('Split', [g.linear(g.rms(x, n + 'feed_forward_norm', 1e-6), n + 'feed_forward_in')], outputs=2, axis=-1, num_outputs=2)
        return g.op('Add', [x, g.linear(g.op('Mul', [value, g.silu(gate)]), n + 'feed_forward_out')])

    def conv2d(x, n, pads):
        return g.op('Conv', [x, g.p(n + '.weight'), g.p(n + '.bias')], kernel_shape=[3, 3], pads=pads)

    # Full resolution (1025 bins of 128 channels) is worked through in segments of frames, because
    # the whole chunk at once would need gigabytes of graphics memory.
    spans = [(a, min(a + segment, FRAMES)) for a in range(0, FRAMES, segment)]
    spectrum = g.op('Cast', ['spectrum'], to=g.ftype)
    parts = []
    for a, b in spans:
        x = g.slice(spectrum, 2, max(a - 1, 0), min(b + 1, FRAMES))
        x = g.transpose(conv2d(x, 'encoder.conv_in', [int(a == 0), 1, int(b == FRAMES), 1]), 0, 2, 3, 1)
        x = g.rms(g.reshape(x, b - a, FREQS, c.spectral_dim), 'encoder.norm_in', 1e-6)
        parts.append(spectral(x, 'encoder.attention.', c.bands, b - a, FREQS))
    x = g.op('Concat', parts, axis=0) if len(parts) > 1 else parts[0]
    x = g.transpose(g.reshape(x, 1, FRAMES, c.bands, c.spectral_dim), 0, 3, 1, 2)
    x = g.rms(g.transpose(conv2d(x, 'encoder.conv_out', [1, 1, 1, 1]), 0, 2, 3, 1), 'encoder.norm_out', 1e-6)

    freq = 10000 ** (-torch.arange(0, 64, 2) / 64)
    angles = torch.outer(torch.arange(FRAMES), freq)

    def residual(x, i, frames, covered):
        r = g.op('Pad', [f'r{i}', g.ints(0, 0, 0, 0, 0, frames - covered, 0, 0)]) if frames > covered else f'r{i}'
        return g.op('Add', [x, r])

    def block(x, n, length, conv):
        a = g.rms(x, n + 'attention.norm')
        q, k, v = g.op('Split', [g.linear(a, n + 'attention.qkv')], outputs=3, axis=-1, num_outputs=3)
        rope = lambda t: g.rope(t, angles[:length], f'rope.{length}', c.heads)
        y = g.attend(rope(q), rope(k), v, c.heads)
        gain = g.weight(n + 'attention.value_gain', g.state[n + 'attention.value_gain'].view(-1, 1).expand(-1, 64).flatten())
        y = g.reshape(g.op('Add', [y, g.op('Mul', [v, gain])]), 0, 0, c.heads, 64)
        gate = g.op('Unsqueeze', [g.op('Sigmoid', [g.linear(a, n + 'attention.gate')]), g.ints(-1)])
        y = g.reshape(g.op('Mul', [y, gate]), 0, 0, c.heads * 64)
        x = g.op('Add', [x, g.linear(y, n + 'attention.out')])
        if conv:
            a, b = g.op('Split', [g.linear(g.rms(x, n + 'conv.norm_in'), n + 'conv.proj_in')], outputs=2, axis=-1, num_outputs=2)
            y = g.transpose(g.op('Mul', [a, g.op('Sigmoid', [b])]), 0, 2, 1)
            pad = c.conv_kernel // 2
            y = g.op('Conv', [y, g.p(n + 'conv.conv.weight'), g.p(n + 'conv.conv.bias')], group=c.dim, kernel_shape=[c.conv_kernel], pads=[pad, pad])
            y = g.silu(g.rms(g.transpose(y, 0, 2, 1), n + 'conv.norm_out'))
            x = g.op('Add', [x, g.linear(y, n + 'conv.proj_out')])
        y = g.linear(g.op('Gelu', [g.linear(g.rms(x, n + 'feed_forward.0'), n + 'feed_forward.1')]), n + 'feed_forward.3')
        return g.rms(g.op('Add', [x, y]), n + 'norm')

    def in_parts(x, n, length, conv, parts):
        """Rows of the first axis don't see each other, so long ones take turns and share the memory."""
        if parts == 1: return block(x, n, length, conv)
        return g.op('Concat', [block(p, n, length, conv) for p in g.op('Split', [x], outputs=parts, axis=0, num_outputs=parts)], axis=0)

    # Tokens are [frames, bands, dim] from here on.
    frames, covered, stride, skips = FRAMES, 800, 1, []
    x = residual(x, 0, frames, covered)
    x = g.reshape(x, frames, c.bands, c.dim)
    for i, next_stride in enumerate(c.strides):
        if next_stride > stride:
            skips.append((x, frames))
            n = f'downsample.{len(skips) - 1}.'
            y = g.op('Conv', [g.transpose(x, 1, 2, 0), g.p(n + 'conv.weight'), g.p(n + 'conv.bias')], group=c.dim, kernel_shape=[5], strides=[2], pads=[2, 2])
            x = g.silu(g.rms(g.linear(g.transpose(y, 2, 0, 1), n + 'proj'), n + 'norm'))
            frames = (frames + 1) // 2
        elif next_stride < stride:
            skip, longer = skips.pop()
            following = g.op('Gather', [x, g.ints(*range(1, frames), frames - 1)])
            half = g.op('Mul', [g.op('Add', [x, following]), g.weight('half', np.array([.5]))])
            pair = g.op('Concat', [g.reshape(x, frames, 1, c.bands, c.dim), g.reshape(half, frames, 1, c.bands, c.dim)], axis=1)
            x = g.reshape(pair, 2 * frames, c.bands, c.dim)
            if 2 * frames > longer: x = g.slice(x, 0, 0, longer)
            x = g.op('Add', [x, g.linear(skip, f'upsample.{len(skips)}.proj')])
            frames = longer
        stride = next_stride
        parts = max(1, 4 // stride)
        x = g.transpose(in_parts(g.transpose(x, 1, 0, 2), f'layers.{i}.time.', frames, True, parts), 1, 0, 2)
        x = in_parts(x, f'layers.{i}.band.', c.bands, False, parts)
        x = residual(g.reshape(x, 1, frames, c.bands, c.dim), i + 1, frames, -(-800 // stride))
        x = g.reshape(x, frames, c.bands, c.dim)

    parts = []
    for a, b in spans:
        lo, hi = max(a - 1, 0), min(b + 1, FRAMES)
        y = g.slice(x, 0, max(lo - 1, 0), min(hi + 1, FRAMES))
        y = g.transpose(g.op('Unsqueeze', [y, g.ints(0)]), 0, 3, 1, 2)
        y = g.transpose(conv2d(y, 'decoder.conv_in', [int(lo == 0), 1, int(hi == FRAMES), 1]), 0, 2, 3, 1)
        y = spectral(g.reshape(y, hi - lo, c.bands, c.spectral_dim), 'decoder.attention.', FREQS, hi - lo, c.bands)
        y = g.transpose(g.reshape(y, 1, hi - lo, FREQS, c.spectral_dim), 0, 3, 1, 2)
        parts.append(conv2d(y, 'decoder.conv_out', [int(a == 0), 1, int(b == FRAMES), 1]))
    x = g.op('Concat', parts, axis=2) if len(parts) > 1 else parts[0]
    g.nodes.append(h.make_node('Cast', [x], ['masks'], name='out', to=T.FLOAT))
    g.save(out, [('spectrum', T.FLOAT, [1, 4, FRAMES, FREQS])] + residual_shapes(g.ftype),
           [('masks', T.FLOAT, [1, 16, FRAMES, FREQS])])


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('clone'); p.add_argument('weights'); p.add_argument('out')
    p.add_argument('--enc-bits', type=int, default=4); p.add_argument('--sep-bits', type=int, default=8)
    a = p.parse_args()
    enc = torch.load(a.weights + '/' + SPEC.encoder_weights, mmap=True)
    sep = torch.load(a.weights + '/' + next(iter(SPEC.separator_weights.values())))
    for wide in (False, True):
        encoder(enc, sep, a.enc_bits, wide, a.out)
        separator(sep, a.sep_bits, wide, a.out)
