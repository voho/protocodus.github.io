// @ts-check
// FireRedVAD non-streaming model. Guides the Studio expander and can
// veto a proposed pause cut. A missed word cannot create a new cut.
import { resampleAudio } from './core.js';
import { disposeOutputs, disposeTensor, ort, runSerialized, speechSession } from './ort-session.js';
import { modelAsset } from './model-assets.js';

const RATE = 16000, HOP = 160, SIZE = 400, FFT = 512, HALF = FFT >>> 1, BANDS = 80;
const WINDOW = Float64Array.from({ length: SIZE }, (_, i) =>
  (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1))) ** 0.85);
const mel = hz => Math.log1p(hz / 700);
const BIN_OFFSET = new Int32Array(BANDS);
const BIN_LEN = new Int32Array(BANDS);
const { BIN_K, BIN_W } = (() => {
  const ks = [], ws = [];
  const lo = mel(20), scale = (BANDS + 1) / (mel(RATE / 2) - lo);
  for (let b = 0; b < BANDS; b++) {
    BIN_OFFSET[b] = ks.length;
    for (let k = 1; k < HALF; k++) {
      const weight = 1 - Math.abs((mel(k * RATE / FFT) - lo) * scale - b - 1);
      if (weight > 0) { ks.push(k); ws.push(weight); }
    }
    BIN_LEN[b] = ks.length - BIN_OFFSET[b];
  }
  return { BIN_K: Int32Array.from(ks), BIN_W: Float64Array.from(ws) };
})();

// Zero-alloc packed N/2=256 complex FFT for real 512-pt Kaldi filterbank frames.
const BITREV = new Uint16Array(HALF);
for (let i = 0; i < HALF; i++) {
  let x = i, r = 0;
  for (let bit = 1; bit < HALF; bit <<= 1) { r = (r << 1) | (x & 1); x >>>= 1; }
  BITREV[i] = r;
}
const TW_R = new Float64Array(HALF);
const TW_I = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) {
  const a = (-2 * Math.PI * i) / HALF;
  TW_R[i] = Math.cos(a);
  TW_I[i] = Math.sin(a);
}
const UNPACK_R = new Float64Array((HALF >>> 1) + 1);
const UNPACK_I = new Float64Array((HALF >>> 1) + 1);
for (let k = 0; k <= (HALF >>> 1); k++) {
  const a = (-Math.PI * k) / HALF;
  UNPACK_R[k] = Math.cos(a);
  UNPACK_I[k] = Math.sin(a);
}
const fftFrame = new Float64Array(FFT);
const fftRe = new Float64Array(HALF);
const fftIm = new Float64Array(HALF);
const fftPower = new Float64Array(HALF);

function rfft512Power(frame, power) {
  for (let i = 0; i < HALF; i++) {
    const j = BITREV[i];
    fftRe[j] = frame[2 * i];
    fftIm[j] = frame[2 * i + 1];
  }
  for (let i = 0; i < HALF; i += 2) {
    const r0 = fftRe[i], i0 = fftIm[i], r1 = fftRe[i + 1], i1 = fftIm[i + 1];
    fftRe[i] = r0 + r1; fftIm[i] = i0 + i1;
    fftRe[i + 1] = r0 - r1; fftIm[i + 1] = i0 - i1;
  }
  for (let size = 4; size <= HALF; size <<= 1) {
    const half = size >>> 1;
    const step = HALF / size;
    for (let start = 0; start < HALF; start += size) {
      for (let k = 0; k < half; k++) {
        const ti = k * step;
        const wr = TW_R[ti], wi = TW_I[ti];
        const i0 = start + k, i1 = i0 + half;
        const tr = wr * fftRe[i1] - wi * fftIm[i1];
        const tm = wr * fftIm[i1] + wi * fftRe[i1];
        fftRe[i1] = fftRe[i0] - tr; fftIm[i1] = fftIm[i0] - tm;
        fftRe[i0] += tr; fftIm[i0] += tm;
      }
    }
  }
  const x0 = fftRe[0] + fftIm[0];
  power[0] = x0 * x0;
  const q = HALF >>> 1;
  for (let k = 1; k < q; k++) {
    const j = HALF - k;
    const er = 0.5 * (fftRe[k] + fftRe[j]);
    const ei = 0.5 * (fftIm[k] - fftIm[j]);
    const or = 0.5 * (fftIm[k] + fftIm[j]);
    const oi = 0.5 * (fftRe[j] - fftRe[k]);
    const wr = UNPACK_R[k], wi = UNPACK_I[k];
    const tr = wr * or - wi * oi;
    const ti = wr * oi + wi * or;
    const rk = er + tr, ik = ei + ti;
    const rj = er - tr, ij = ei - ti;
    power[k] = rk * rk + ik * ik;
    power[j] = rj * rj + ij * ij;
  }
  power[q] = fftRe[q] * fftRe[q] + fftIm[q] * fftIm[q];
}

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

const LOG_FLOOR = 2 ** -23;

// Match the checkpoint's Kaldi filterbank: 16-bit PCM levels, DC removal,
// pre-emphasis, Povey window, unnormalized FFT and log mel power.
function features(audio, frames, { means, scales }) {
  const out = new Float32Array(frames * BANDS);
  fftFrame.fill(0, SIZE);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP;
    let dc = 0;
    for (let i = 0; i < SIZE; i++) {
      const s = audio[start + i];
      if (Number.isFinite(s)) dc += s;
    }
    dc /= SIZE;
    const s0 = audio[start];
    let previous = (Number.isFinite(s0) ? s0 : 0) - dc;
    for (let i = 0; i < SIZE; i++) {
      const s = audio[start + i];
      const current = (Number.isFinite(s) ? s : 0) - dc;
      fftFrame[i] = (current - 0.97 * previous) * 32768 * WINDOW[i];
      previous = current;
    }
    rfft512Power(fftFrame, fftPower);
    const outOff = f * BANDS;
    for (let b = 0; b < BANDS; b++) {
      const off = BIN_OFFSET[b];
      const len = BIN_LEN[b];
      let e = 0;
      for (let i = 0; i < len; i++) e += fftPower[BIN_K[off + i]] * BIN_W[off + i];
      out[outOff + b] = (Math.log(e > LOG_FLOOR ? e : LOG_FLOOR) - means[b]) * scales[b];
    }
  }
  return out;
}

/** One score per 10 ms. Process only the requested neighbourhoods,
 * with a second of context on each side and bounded memory on long shows. */
export async function speechScoresWithSession(audio, sr, pauses, network, ctx = {}) {
  if (!audio?.length || !Number.isFinite(sr) || sr <= 0) return new Float32Array(0);
  const total = Math.ceil(audio.length * 100 / sr);
  const result = new Float32Array(total);
  if (!pauses?.length) return result;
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
      out = await runSerialized(() => network.session.run({ feat }));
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
