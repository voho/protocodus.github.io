// @ts-check
// Ceva DPDFNet8 HR. This module (including ONNX Runtime) loads only for
// Studio on a track where the first pass found both speech and interference.
import { disposeOutputs, disposeTensor, ort, runSerialized, speechSession } from './ort-session.js';
import { modelAsset } from './model-assets.js';

const HOP = 480;
const N = 2 * HOP; // 960
const M = HOP; // 480 = 32 x 15 (15 = 3 x 5)
const DELAY = 4;
const STATE = 90228;
const WINDOW = Float64Array.from({ length: N }, (_, i) =>
  Math.sin(0.5 * Math.PI * Math.sin(Math.PI * (i + 0.5) / N) ** 2));

// Mixed-radix packed N=960 real FFT via M=480 (32 x 3 x 5) complex FFT.
// Matches Bluestein realTransform(960) (fwd <1e-10, inv <1e-11) with ~7.4x less CPU and zero per-frame allocs.
const BITREV32 = new Uint8Array(32);
for (let i = 0; i < 32; i++) {
  let x = i, r = 0;
  for (let b = 0; b < 5; b++) { r = (r << 1) | (x & 1); x >>>= 1; }
  BITREV32[i] = r;
}
const TW32_R = new Float64Array(32);
const TW32_I = new Float64Array(32);
for (let i = 0; i < 32; i++) {
  const a = (-2 * Math.PI * i) / 32;
  TW32_R[i] = Math.cos(a);
  TW32_I[i] = Math.sin(a);
}
const TW480_R = new Float64Array(32 * 15);
const TW480_I = new Float64Array(32 * 15);
for (let k1 = 0; k1 < 32; k1++) {
  for (let n2 = 0; n2 < 15; n2++) {
    const a = (-2 * Math.PI * k1 * n2) / M;
    TW480_R[k1 * 15 + n2] = Math.cos(a);
    TW480_I[k1 * 15 + n2] = Math.sin(a);
  }
}
const TW15_R = new Float64Array(3 * 5);
const TW15_I = new Float64Array(3 * 5);
for (let p = 0; p < 3; p++) {
  for (let b = 0; b < 5; b++) {
    const a = (-2 * Math.PI * p * b) / 15;
    TW15_R[p * 5 + b] = Math.cos(a);
    TW15_I[p * 5 + b] = Math.sin(a);
  }
}
const UNPACK_R = new Float64Array(M / 2 + 1);
const UNPACK_I = new Float64Array(M / 2 + 1);
for (let k = 0; k <= M / 2; k++) {
  const a = (-Math.PI * k) / M;
  UNPACK_R[k] = Math.cos(a);
  UNPACK_I[k] = Math.sin(a);
}
const S3 = Math.sin((2 * Math.PI) / 3);
const C5_1 = Math.cos((2 * Math.PI) / 5);
const C5_2 = Math.cos((4 * Math.PI) / 5);
const S5_1 = Math.sin((2 * Math.PI) / 5);
const S5_2 = Math.sin((4 * Math.PI) / 5);

let engine;
async function load() {
  const file = (name, bytes) =>
    modelAsset(new URL(`../vendor/${name}`, import.meta.url), undefined, bytes);
  const [model, means] = await Promise.all([
    file('dpdfnet8-48k.onnx', 14857107),
    file('dpdfnet8-init.f32', 2308),
  ]);
  const session = await speechSession(model);
  return { session, initial: new Float32Array(means.buffer, means.byteOffset, means.length / 4) };
}

export function fourier960() {
  const zr = new Float64Array(M);
  const zi = new Float64Array(M);
  const tr = new Float64Array(M);
  const ti = new Float64Array(M);
  const fr = new Float64Array(M);
  const fi = new Float64Array(M);
  const r32 = new Float64Array(32);
  const i32 = new Float64Array(32);
  const m15r = new Float64Array(15);
  const m15i = new Float64Array(15);

  function cfft480Forward(inR, inI, outR, outI) {
    // Stage 1: 15 x 32-pt radix-2 FFT + twiddle W_480^{k1 * n2}
    for (let n2 = 0; n2 < 15; n2++) {
      for (let n1 = 0; n1 < 32; n1++) {
        const j = BITREV32[n1];
        const idx = n1 * 15 + n2;
        r32[j] = inR[idx];
        i32[j] = inI[idx];
      }
      for (let i = 0; i < 32; i += 2) {
        const a = r32[i], b = i32[i], c = r32[i + 1], d = i32[i + 1];
        r32[i] = a + c; i32[i] = b + d;
        r32[i + 1] = a - c; i32[i + 1] = b - d;
      }
      for (let size = 4; size <= 32; size <<= 1) {
        const half = size >>> 1;
        const step = 32 / size;
        for (let start = 0; start < 32; start += size) {
          for (let k = 0; k < half; k++) {
            const tw = k * step;
            const wr = TW32_R[tw], wi = TW32_I[tw];
            const i0 = start + k, i1 = i0 + half;
            const xr = wr * r32[i1] - wi * i32[i1];
            const xi = wr * i32[i1] + wi * r32[i1];
            r32[i1] = r32[i0] - xr; i32[i1] = i32[i0] - xi;
            r32[i0] += xr; i32[i0] += xi;
          }
        }
      }
      for (let k1 = 0; k1 < 32; k1++) {
        const idx = k1 * 15 + n2;
        const wr = TW480_R[idx], wi = TW480_I[idx];
        tr[idx] = r32[k1] * wr - i32[k1] * wi;
        ti[idx] = r32[k1] * wi + i32[k1] * wr;
      }
    }
    // Stage 2: 32 x 15-pt complex FFT (3 x 5 Cooley-Tukey)
    for (let k1 = 0; k1 < 32; k1++) {
      const base = k1 * 15;
      // 5 x 3-pt DFTs across a (stride 5) + twiddle W_15^{p * b}
      for (let b = 0; b < 5; b++) {
        const x0r = tr[base + b], x0i = ti[base + b];
        const x1r = tr[base + b + 5], x1i = ti[base + b + 5];
        const x2r = tr[base + b + 10], x2i = ti[base + b + 10];
        const sr = x1r + x2r, si = x1i + x2i;
        const dr = (x1r - x2r) * S3, di = (x1i - x2i) * S3;
        const t1r = x0r - 0.5 * sr, t1i = x0i - 0.5 * si;
        m15r[b] = x0r + sr;
        m15i[b] = x0i + si;
        const y1r = t1r + di, y1i = t1i - dr;
        const y2r = t1r - di, y2i = t1i + dr;
        let wr = TW15_R[5 + b], wi = TW15_I[5 + b];
        m15r[5 + b] = y1r * wr - y1i * wi;
        m15i[5 + b] = y1r * wi + y1i * wr;
        wr = TW15_R[10 + b]; wi = TW15_I[10 + b];
        m15r[10 + b] = y2r * wr - y2i * wi;
        m15i[10 + b] = y2r * wi + y2i * wr;
      }
      // 3 x 5-pt DFTs across b (contiguous)
      for (let p = 0; p < 3; p++) {
        const m = p * 5;
        const x0r = m15r[m], x0i = m15i[m];
        const x1r = m15r[m + 1], x1i = m15i[m + 1];
        const x2r = m15r[m + 2], x2i = m15i[m + 2];
        const x3r = m15r[m + 3], x3i = m15i[m + 3];
        const x4r = m15r[m + 4], x4i = m15i[m + 4];
        const s1r = x1r + x4r, d1r = x1r - x4r, s1i = x1i + x4i, d1i = x1i - x4i;
        const s2r = x2r + x3r, d2r = x2r - x3r, s2i = x2i + x3i, d2i = x2i - x3i;
        const t1r = x0r + C5_1 * s1r + C5_2 * s2r, t1i = x0i + C5_1 * s1i + C5_2 * s2i;
        const t2r = x0r + C5_2 * s1r + C5_1 * s2r, t2i = x0i + C5_2 * s1i + C5_1 * s2i;
        const u1r = S5_1 * d1r + S5_2 * d2r, u1i = S5_1 * d1i + S5_2 * d2i;
        const u2r = S5_2 * d1r - S5_1 * d2r, u2i = S5_2 * d1i - S5_1 * d2i;
        const o0 = k1 + 32 * p;
        outR[o0] = x0r + s1r + s2r; outI[o0] = x0i + s1i + s2i;
        const o1 = o0 + 96;
        outR[o1] = t1r + u1i; outI[o1] = t1i - u1r;
        const o2 = o0 + 192;
        outR[o2] = t2r + u2i; outI[o2] = t2i - u2r;
        const o3 = o0 + 288;
        outR[o3] = t2r - u2i; outI[o3] = t2i + u2r;
        const o4 = o0 + 384;
        outR[o4] = t1r - u1i; outI[o4] = t1i + u1r;
      }
    }
  }

  return {
    forward(frame, spec) {
      for (let i = 0; i < M; i++) {
        zr[i] = frame[2 * i];
        zi[i] = frame[2 * i + 1];
      }
      cfft480Forward(zr, zi, fr, fi);
      spec[0] = fr[0] + fi[0];
      spec[1] = 0;
      spec[N] = fr[0] - fi[0];
      spec[N + 1] = 0;
      const q = M / 2;
      for (let k = 1; k < q; k++) {
        const j = M - k;
        const er = 0.5 * (fr[k] + fr[j]);
        const ei = 0.5 * (fi[k] - fi[j]);
        const or = 0.5 * (fi[k] + fi[j]);
        const oi = 0.5 * (fr[j] - fr[k]);
        const wr = UNPACK_R[k], wi = UNPACK_I[k];
        const xr = wr * or - wi * oi;
        const xi = wr * oi + wi * or;
        spec[2 * k] = er + xr;
        spec[2 * k + 1] = ei + xi;
        spec[2 * j] = er - xr;
        spec[2 * j + 1] = xi - ei;
      }
      spec[2 * q] = fr[q];
      spec[2 * q + 1] = -fi[q];
    },
    inverse(spec, frame) {
      // Hermitian pack back into M=480 complex spectrum Z[k] = E[k] + i * O[k]
      // Conjugate immediately so we reuse the forward 480-pt FFT for the inverse.
      const x0 = spec[0];
      const xM = spec[N];
      zr[0] = 0.5 * (x0 + xM);
      zi[0] = -0.5 * (x0 - xM); // conjugated
      const q = M / 2;
      for (let k = 1; k < q; k++) {
        const j = M - k;
        const xkr = spec[2 * k], xki = spec[2 * k + 1];
        const xjr = spec[2 * j], xji = spec[2 * j + 1];
        const er = 0.5 * (xkr + xjr);
        const ei = 0.5 * (xki - xji);
        const dr = 0.5 * (xkr - xjr);
        const di = 0.5 * (xki + xji);
        // O[k] = conj(W_960^k) * (X[k] - E[k])
        const wr = UNPACK_R[k], wi = -UNPACK_I[k];
        const or = wr * dr - wi * di;
        const oi = wr * di + wi * dr;
        // Z[k] = E[k] + i*O[k] = (er - oi) + i*(ei + or) -> conjugate for forward FFT
        zr[k] = er - oi;
        zi[k] = -(ei + or);
        // Z[j] = E*[k] + i*O*[k] = (er + oi) + i*(-ei + or) -> conjugate for forward FFT
        zr[j] = er + oi;
        zi[j] = ei - or;
      }
      // Z[q] = conj(X[q]); double-conjugated for forward-as-inverse = X[q]
      zr[q] = spec[2 * q];
      zi[q] = spec[2 * q + 1];
      cfft480Forward(zr, zi, fr, fi);
      const invM = 1 / M;
      for (let i = 0; i < M; i++) {
        frame[2 * i] = fr[i] * invM;
        frame[2 * i + 1] = -fi[i] * invM;
      }
    },
  };
}

/** Stream a centered Vorbis STFT through one continuous recurrent state per
 * track. Reflect at the head, feed zeros until every delayed sample is out,
 * and synthesize directly into the caller's short lookahead buffer. */
export async function estimateWithSession(audio, gain, onHop, { session, initial }, ctx = {}) {
  const invGain = 1 / gain;
  if (!Number.isFinite(gain) || !Number.isFinite(invGain)) {
    throw new Error('Invalid Studio model gain');
  }
  const fft = fourier960();
  const frame = new Float32Array(N);
  const tail = new Float32Array(HOP);
  const samples = new Float32Array(HOP);
  let spec;
  let state;
  const count = Math.ceil(audio.length / HOP) + DELAY + 1;
  try {
    spec = new ort.Tensor('float32', new Float32Array(N + 2), [1, 1, HOP + 1, 2]);
    state = new ort.Tensor('float32', new Float32Array(STATE), [STATE]);
    state.data.set(initial);
    for (let f = 0; f < count; f++) {
      if (f % 16 === 0) {
        ctx.checkAbort?.();
        ctx.onProgress?.(f / count);
      }
      for (let i = 0; i < N; i++) {
        const pos = Math.abs((f - 1) * HOP + i);
        frame[i] = pos < audio.length ? gain * audio[pos] * WINDOW[i] : 0;
      }
      fft.forward(frame, spec.data);
      const out = await runSerialized(() => session.run({ spec, state_in: state }));
      const prevState = state;
      state = out.state_out;
      try {
        fft.inverse(out.spec_e.data, frame);
      } finally {
        if (prevState !== state) disposeTensor(prevState);
        disposeOutputs(out, [state]);
      }
      for (let i = 0; i < HOP; i++) {
        samples[i] = (tail[i] + WINDOW[i] * frame[i]) * invGain;
        tail[i] = WINDOW[i + HOP] * frame[i + HOP];
        if (!Number.isFinite(samples[i])) throw new Error('Invalid Studio model output');
      }
      const offset = (f - DELAY - 1) * HOP;
      if (offset >= 0) onHop(offset, samples);
    }
  } finally {
    disposeTensor(state);
    disposeTensor(spec);
  }
  ctx.onProgress?.(1);
  ctx.onStatus?.('');
}

export async function estimate(audio, gain, onHop, ctx = {}) {
  ctx.checkAbort?.();
  ctx.onStatus?.('Loading the second noise model…');
  engine ||= load().catch((err) => { engine = null; throw err; });
  const loaded = await engine;
  ctx.onStatus?.('Checking the voice with both models');
  return estimateWithSession(audio, gain, onHop, loaded, ctx);
}
