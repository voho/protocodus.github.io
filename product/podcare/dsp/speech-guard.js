// FireRedVAD non-streaming model. Guides the Studio expander and can
// veto a proposed pause cut. A missed word cannot create a new cut.
import { resampleAudio, transformComplex } from './core.js';
import { disposeOutputs, disposeTensor, ort, speechSession } from './ort-session.js';
import { modelAsset } from './model-assets.js';

const RATE = 16000, HOP = 160, SIZE = 400, FFT = 512, BANDS = 80;
const WINDOW = Float64Array.from({ length: SIZE }, (_, i) =>
  (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1))) ** 0.85);
const mel = hz => Math.log1p(hz / 700);
const bins = Array.from({ length: BANDS }, (_, b) => {
  const weights = [];
  for (let k = 1; k < FFT / 2; k++) {
    const pos = (mel(k * RATE / FFT) - mel(20)) * (BANDS + 1) / (mel(RATE / 2) - mel(20));
    const weight = 1 - Math.abs(pos - b - 1);
    if (weight > 0) weights.push([k, weight]);
  }
  return weights;
});

let engine;
async function load() {
  const [model, data] = await Promise.all([
    modelAsset(new URL('../vendor/fireredvad.onnx', import.meta.url), undefined, 2388488),
    modelAsset(new URL('../vendor/fireredvad-cmvn.ark', import.meta.url), undefined, 1311),
  ]);
  // Kaldi binary double matrix: 2 x 81, row sums then squared sums.
  const stats = new DataView(data.buffer, data.byteOffset + 15);
  const number = i => stats.getFloat64(8 * i, true);
  const n = number(BANDS);
  const means = Float64Array.from({ length: BANDS }, (_, b) => number(b) / n);
  const scales = means.map((mean, b) => 1 / Math.sqrt(Math.max(1e-20, number(BANDS + 1 + b) / n - mean ** 2)));
  return { session: await speechSession(model), means, scales };
}

// Match the checkpoint's Kaldi filterbank: 16-bit PCM levels, DC removal,
// pre-emphasis, Povey window, unnormalized FFT and log mel power.
function features(audio, frames, { means, scales }) {
  const out = new Float32Array(frames * BANDS);
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP;
    let dc = 0;
    for (let i = 0; i < SIZE; i++) dc += audio[start + i];
    dc /= SIZE;
    let previous = audio[start] - dc;
    for (let i = 0; i < SIZE; i++) {
      const current = audio[start + i] - dc;
      re[i] = (current - 0.97 * previous) * 32768 * WINDOW[i];
      previous = current;
    }
    re.fill(0, SIZE);
    im.fill(0);
    transformComplex(re, im);
    for (let k = 0; k < FFT / 2; k++) re[k] = re[k] ** 2 + im[k] ** 2;
    for (let b = 0; b < BANDS; b++) {
      let e = 0;
      for (const [k, w] of bins[b]) e += re[k] * w;
      out[f * BANDS + b] = (Math.log(Math.max(2 ** -23, e)) - means[b]) * scales[b];
    }
  }
  return out;
}

/** One score per 10 ms. Process only the requested neighbourhoods,
 * with a second of context on each side and bounded memory on long shows. */
export async function speechScoresWithSession(audio, sr, pauses, network, ctx = {}) {
  const total = Math.ceil(audio.length * 100 / sr);
  const result = new Float32Array(total);
  const batch = 2400;
  let next = 0;
  for (let pos = 0; pos < total; pos += batch) {
    ctx.checkAbort?.();
    const end = Math.min(total, pos + batch);
    while (next < pauses.length && pauses[next][1] * 100 < pos) next++;
    if (next === pauses.length) break;
    if (pauses[next][0] * 100 > end) continue;
    const lo = Math.max(0, pos - 100), hi = Math.min(total, end + 100);
    const piece = audio.subarray(Math.round(lo * sr / 100), Math.round(hi * sr / 100));
    const samples = sr === RATE ? piece : resampleAudio(piece, sr, RATE);
    const frames = 1 + Math.floor((samples.length - SIZE) / HOP);
    if (frames < 4) continue;
    const feat = new ort.Tensor('float32', features(samples, frames, network), [1, frames, BANDS]);
    let out;
    try {
      out = await network.session.run({ feat });
      const data = out.probs.data;
      // The feature center is 12.5 ms after the frame start.
      for (let f = 0; f < frames; f++) {
        const b = lo + f + 1;
        if (b >= pos && b < end) result[b] = data[f];
      }
    } finally {
      disposeTensor(feat);
      disposeOutputs(out);
    }
    ctx.onProgress?.(0.9 * end / total);
  }
  ctx.onStatus?.('');
  return result;
}

export async function speechScores(audio, sr, pauses, ctx = {}) {
  ctx.onStatus?.('Checking pauses for quiet words…');
  engine ||= load().catch((err) => { engine = null; throw err; });
  return speechScoresWithSession(audio, sr, pauses, await engine, ctx);
}
