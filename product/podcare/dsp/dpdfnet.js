// Ceva DPDFNet8 HR. This module (including ONNX Runtime) loads only for
// Studio on a track where the first pass found both speech and interference.
import { ort, speechSession } from './ort-session.js';
import { transformComplex } from './core.js';
import { modelAsset } from './model-assets.js';

const HOP = 480;
const N = 2 * HOP;
const DELAY = 4;
const STATE = 90228;
const WINDOW = Float64Array.from({ length: N }, (_, i) =>
  Math.sin(0.5 * Math.PI * Math.sin(Math.PI * (i + 0.5) / N) ** 2));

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

/** Bluestein transform. The model requires exactly 960 points; padding its
 * analysis window to 1024 would shift every frequency bin. All scratch arrays
 * are reused across a track. The inverse uses conj(FFT(conj(x))) / N. */
export function fourier960() {
  const size = 2048; // power of two >= 2N-1
  const cos = new Float64Array(N);
  const sin = new Float64Array(N);
  const cr = new Float64Array(size);
  const ci = new Float64Array(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let k = 0; k < N; k++) {
    const angle = Math.PI * k * k / N;
    cos[k] = cr[k] = Math.cos(angle);
    sin[k] = ci[k] = Math.sin(angle);
    if (k) {
      cr[size - k] = cos[k];
      ci[size - k] = sin[k];
    }
  }
  transformComplex(cr, ci);

  function convolve() {
    re.fill(0, N);
    im.fill(0, N);
    transformComplex(re, im);
    for (let k = 0; k < size; k++) {
      const r = re[k], i = im[k];
      re[k] = r * cr[k] - i * ci[k];
      im[k] = r * ci[k] + i * cr[k];
    }
    transformComplex(re, im, true);
  }
  return {
    forward(frame, spec) {
      for (let k = 0; k < N; k++) {
        re[k] = frame[k] * cos[k];
        im[k] = -frame[k] * sin[k];
      }
      convolve();
      for (let k = 0; k <= HOP; k++) {
        spec[2 * k] = re[k] * cos[k] + im[k] * sin[k];
        spec[2 * k + 1] = im[k] * cos[k] - re[k] * sin[k];
      }
      spec[1] = spec[N + 1] = 0;
    },
    inverse(spec, frame) {
      for (let k = 0; k < N; k++) {
        const bin = k <= HOP ? k : N - k;
        const r = spec[2 * bin];
        const i = k === 0 || k === HOP ? 0 : (k > HOP ? 1 : -1) * spec[2 * bin + 1];
        re[k] = r * cos[k] + i * sin[k];
        im[k] = i * cos[k] - r * sin[k];
      }
      convolve();
      for (let k = 0; k < N; k++) frame[k] = (re[k] * cos[k] + im[k] * sin[k]) / N;
    },
  };
}

/** Stream a centered Vorbis STFT through one continuous recurrent state per
 * track. Reflect at the head, feed zeros until every delayed sample is out,
 * and synthesize directly into the caller's short lookahead buffer. */
export async function estimate(audio, gain, onHop, ctx = {}) {
  ctx.checkAbort?.();
  ctx.onStatus?.('Loading the second noise model…');
  engine ||= load().catch((err) => { engine = null; throw err; });
  const { session, initial } = await engine;
  ctx.onStatus?.('Checking the voice with both models');
  const fft = fourier960();
  const frame = new Float32Array(N);
  const tail = new Float32Array(HOP);
  const samples = new Float32Array(HOP);
  const spec = new ort.Tensor('float32', new Float32Array(N + 2), [1, 1, HOP + 1, 2]);
  let state = new ort.Tensor('float32', new Float32Array(STATE), [STATE]);
  state.data.set(initial);
  const count = Math.ceil(audio.length / HOP) + DELAY + 1;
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
    const out = await session.run({ spec, state_in: state });
    state = out.state_out;
    fft.inverse(out.spec_e.data, frame);
    for (let i = 0; i < HOP; i++) {
      samples[i] = (tail[i] + WINDOW[i] * frame[i]) / gain;
      tail[i] = WINDOW[i + HOP] * frame[i + HOP];
      if (!Number.isFinite(samples[i])) throw new Error('Invalid Studio model output');
    }
    const offset = (f - DELAY - 1) * HOP;
    if (offset >= 0) onHop(offset, samples);
  }
  ctx.onProgress?.(1);
  ctx.onStatus?.('');
}
