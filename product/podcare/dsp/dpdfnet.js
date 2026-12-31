// Ceva DPDFNet8 HR. This module (including ONNX Runtime) loads only for
// Studio on a track where the first pass found both speech and interference.
import { disposeOutputs, disposeTensor, ort, speechSession } from './ort-session.js';
import { realTransform } from './core.js';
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

export function fourier960() {
  return realTransform(N);
}

/** Stream a centered Vorbis STFT through one continuous recurrent state per
 * track. Reflect at the head, feed zeros until every delayed sample is out,
 * and synthesize directly into the caller's short lookahead buffer. */
export async function estimateWithSession(audio, gain, onHop, { session, initial }, ctx = {}) {
  const fft = fourier960();
  const frame = new Float32Array(N);
  const tail = new Float32Array(HOP);
  const samples = new Float32Array(HOP);
  const spec = new ort.Tensor('float32', new Float32Array(N + 2), [1, 1, HOP + 1, 2]);
  let state = new ort.Tensor('float32', new Float32Array(STATE), [STATE]);
  state.data.set(initial);
  const count = Math.ceil(audio.length / HOP) + DELAY + 1;
  try {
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
      const prevState = state;
      state = out.state_out;
      try {
        fft.inverse(out.spec_e.data, frame);
      } finally {
        if (prevState !== state) disposeTensor(prevState);
        disposeOutputs(out, [state]);
      }
      for (let i = 0; i < HOP; i++) {
        samples[i] = (tail[i] + WINDOW[i] * frame[i]) / gain;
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
