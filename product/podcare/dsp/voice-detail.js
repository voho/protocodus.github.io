// @ts-check
// Restore recorded detail where suppression has removed part of a word.
// At a confirmed low-rate MP3 cutoff, a separate, much smaller correction
// can extend noisy consonants. Neither process runs on a clear full-band take.
import { blockRms, percentile, transformComplex } from './core.js';

const N = 1024;
const HOP = N / 2;
const QUARTER = N / 4;
const LOOK = 72; // ±768 ms at 48 kHz
const WINDOW = Float64Array.from({ length: N }, (_, k) => Math.sin(Math.PI * (k + 0.5) / N));
const TW_COS = Float64Array.from({ length: QUARTER }, (_, k) => Math.cos((-2 * Math.PI * k) / N));
const TW_SIN = Float64Array.from({ length: QUARTER }, (_, k) => Math.sin((-2 * Math.PI * k) / N));
const EDGES = [0, 5, 9, 14, 20, 27, 35, 43, 51, 60, 70, 81, 94, 109, 126, 146, 169, 196, 227, 263, 305, 354];
const BANDS = EDGES.length - 1;
const CENTERS = EDGES.slice(1).map((edge, i) => (edge + EDGES[i]) / 2);
const db = (a, b) => 10 * Math.log10((a + 1e-20) / (b + 1e-20));
const PACK_RE = new Float64Array(HOP);
const PACK_IM = new Float64Array(HOP);

function fade(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

// Packed N/2-point real FFT (~2x faster than transformComplex(1024), exact power-of-2
// radix-2 instead of Bluestein realTransform(1024)).
function spectrum(audio, start, real, imag) {
  for (let k = 0; k < HOP; k++) {
    const i0 = 2 * k;
    const i1 = i0 + 1;
    PACK_RE[k] = (audio[start + i0] ?? 0) * WINDOW[i0];
    PACK_IM[k] = (audio[start + i1] ?? 0) * WINDOW[i1];
  }
  transformComplex(PACK_RE, PACK_IM, false);
  real[0] = PACK_RE[0] + PACK_IM[0];
  imag[0] = 0;
  real[HOP] = PACK_RE[0] - PACK_IM[0];
  imag[HOP] = 0;
  real[QUARTER] = PACK_RE[QUARTER];
  imag[QUARTER] = -PACK_IM[QUARTER];
  for (let k = 1; k < QUARTER; k++) {
    const r1 = PACK_RE[k], i1 = PACK_IM[k];
    const r2 = PACK_RE[HOP - k], i2 = PACK_IM[HOP - k];
    const sr = 0.5 * (r1 + r2);
    const si = 0.5 * (i1 - i2);
    const dr = 0.5 * (i1 + i2);
    const di = 0.5 * (r2 - r1);
    const c = TW_COS[k], s = TW_SIN[k];
    const tr = c * dr - s * di;
    const ti = c * di + s * dr;
    real[k] = sr + tr;
    imag[k] = si + ti;
    real[HOP - k] = sr - tr;
    imag[HOP - k] = -si + ti;
  }
}

function inverseSpectrum(real, imag, out) {
  const sum0 = real[0];
  const diff0 = real[HOP];
  PACK_RE[0] = 0.5 * (sum0 + diff0);
  PACK_IM[0] = 0.5 * (sum0 - diff0);
  PACK_RE[QUARTER] = real[QUARTER];
  PACK_IM[QUARTER] = -imag[QUARTER];
  for (let k = 1; k < QUARTER; k++) {
    const r1 = real[k], i1 = imag[k];
    const r2 = real[HOP - k], i2 = imag[HOP - k];
    const sr = 0.5 * (r1 + r2);
    const si = 0.5 * (i1 - i2);
    const ar = r1 - r2;
    const ai = i1 + i2;
    const c = TW_COS[k], s = TW_SIN[k]; // conjugate twiddle = (c, -s)
    const ur = 0.5 * (c * ar + s * ai);
    const ui = 0.5 * (c * ai - s * ar);
    PACK_RE[k] = sr - ui;
    PACK_IM[k] = si + ur;
    PACK_RE[HOP - k] = sr + ui;
    PACK_IM[HOP - k] = -si + ur;
  }
  transformComplex(PACK_RE, PACK_IM, true);
  for (let k = 0; k < HOP; k++) {
    out[2 * k] = PACK_RE[k];
    out[2 * k + 1] = PACK_IM[k];
  }
}

/** Look for a persistent steep upper edge in the actual recording.
 * Supports 24–48 kHz sample rates. Never extrapolate a telephone passband,
 * an isolated tone or an already wideband source. */
export function codecEdge(audio, sr) {
  if (sr < 24000 || sr > 48000 || audio.length < sr * 0.4) return 0;
  const power = new Float64Array(HOP);
  const re = new Float64Array(N), im = new Float64Array(N);
  const frames = Math.min(192, Math.floor(audio.length / HOP) - 1);
  let total = 0;
  for (let t = 0; t < frames; t++) {
    spectrum(audio, Math.round(t * (audio.length - N) / (frames - 1)), re, im);
    for (let k = 0; k < HOP; k++) {
      const energy = re[k] ** 2 + im[k] ** 2;
      power[k] += energy;
      total += energy;
    }
  }
  const kLo = Math.max(20, Math.round((108 * 48000) / sr));
  const kHi = Math.min(HOP - 28, Math.round((265 * 48000) / sr));
  let edge = 0, steepest = 24;
  for (let k = kLo; k <= kHi; k++) {
    let before = 0, after = 0, peak = 0;
    for (let i = k - 18; i < k - 4; i++) {
      before += power[i];
      peak = Math.max(peak, power[i]);
    }
    for (let i = k + 6; i < k + 26; i++) after += power[i];
    if (before < total * 0.0001 || peak > before * 0.45) continue;
    const drop = db(before, after);
    if (drop > steepest) {
      edge = k;
      steepest = drop;
    }
  }
  if (!edge || power.subarray(edge + 12).reduce((a, v) => a + v, 0) > total * 1e-5) return 0;
  return edge;
}

function frame() {
  return {
    re: new Float32Array(HOP), im: new Float32Array(HOP),
    diffRe: new Float32Array(HOP), diffIm: new Float32Array(HOP),
    dry: new Float64Array(BANDS), wet: new Float64Array(BANDS), energy: 0,
  };
}

function analyze(f, dry, wet, start, re, im) {
  spectrum(wet, start, re, im);
  f.re.set(re.subarray(0, HOP));
  f.im.set(im.subarray(0, HOP));
  if (dry !== wet) spectrum(dry, start, re, im);
  f.energy = 0;
  for (let b = 0; b < BANDS; b++) {
    let input = 0, output = 0;
    for (let k = EDGES[b]; k < EDGES[b + 1]; k++) {
      input += re[k] ** 2 + im[k] ** 2;
      output += f.re[k] ** 2 + f.im[k] ** 2;
      f.diffRe[k] = re[k] - f.re[k];
      f.diffIm[k] = im[k] - f.im[k];
    }
    f.dry[b] = input;
    f.wet[b] = output;
    f.energy += output;
  }
}

// Estimate a local noise floor in each band. Require both nearby speech
// and real input detail above that floor, with a dip in the processed
// version. A deep rejection is more likely noise or a room tail.
function detailMask(t, at, floor, gains, scratch, reference, limit) {
  let speech = 0;
  for (let j = -6; j <= 6; j++) speech += at(t + j).energy;
  const weight = limit * fade((db(speech / 13, reference) + 22) / 14);
  for (let b = 5; b < BANDS; b++) {
    if (t % 6 === 0) {
      for (let i = 0; i < scratch.length; i++) scratch[i] = at(t - LOOK + 3 * i).dry[b];
      const estimate = scratch.sort()[Math.floor(scratch.length * 0.25)];
      floor[b] = t ? 0.5 * (estimate + floor[b]) : estimate;
    }
    const a = at(t - 1), f = at(t), z = at(t + 1);
    const input = a.dry[b] + f.dry[b] + z.dry[b];
    const loss = db(input, a.wet[b] + f.wet[b] + z.wet[b]);
    const snr = db(input / 3, Math.max(floor[b], reference * 1e-7));
    const target = weight * fade((snr - 5) / 9) * fade((loss - 0.8) / 4) * fade((21 - loss) / 10);
    gains[b] += (target - gains[b]) * (target > gains[b] ? 0.6 : 0.38);
  }
}

// Shift only a noise-like band at the top of a consonant. An even bin
// offset preserves phase across 50% overlaps. The tapered copy stays well
// below the original and is never used to generate a vowel or a pitch.
function extend(f, edge, reference, limit, re, im) {
  const width = 2 * Math.round(Math.min(0.47 * edge, 76, HOP - 1 - edge) / 2);
  if (width < 8) return false;
  let energy = 0, log = 0, middle = 0;
  for (let k = 8; k < edge; k++) {
    const p = f.re[k] ** 2 + f.im[k] ** 2;
    if (k < edge - width) middle += p;
    else {
      energy += p;
      log += Math.log(p + 1e-20);
    }
  }
  const flatness = Math.exp(log / width) / (energy / width + 1e-20);
  const gain = limit * fade((db(energy, reference) + 38) / 18) *
    fade((db(energy, middle) + 24) / 16) * fade((flatness - 0.05) / 0.22);
  if (gain < 0.001) return false;
  for (let k = 0; k < width; k++) {
    const scale = gain * fade(k / 8) * fade((width - 1 - k) / (0.65 * width));
    const from = edge - width + k;
    re[edge + k] += scale * f.re[from];
    im[edge + k] += scale * f.im[from];
  }
  return true;
}

/** The wet estimate is private to the denoiser and may be updated in place.
 * Analysis stays ahead of synthesis. Only 1.55 s of spectra are retained.
 * The original samples are never changed, even on a protection bypass. */
export function restoreDetail(dry, wet, { sr, edge, strength, echo, checkAbort, onProgress }) {
  const unchanged = { audio: wet, restoredFrames: 0, extendedFrames: 0, edgeHz: 0 };
  if (sr < 24000 || sr > 48000 || (!edge && dry === wet) || !strength || wet.length < N) return unchanged;
  const reference = (percentile(blockRms(wet, HOP), 95) * HOP) ** 2;
  if (reference < 1e-9) return unchanged;
  const count = Math.ceil(wet.length / HOP) + 1;
  const ring = Array.from({ length: 2 * LOOK + 1 }, frame);
  const at = i => ring[Math.min(count - 1, Math.max(0, i)) % ring.length];
  const floor = new Float64Array(BANDS), gains = new Float64Array(BANDS);
  const scratch = new Float64Array(2 * LOOK / 3 + 1);
  const re = new Float64Array(N), im = new Float64Array(N);
  const timeBuf = new Float64Array(N);
  const mix = (edge ? 0.62 : 0.34) * (echo ? 0.15 : 1);
  const kStart = Math.max(EDGES[5], Math.round((36 * 48000) / sr));
  const kEnd = Math.min(350, HOP - 1, Math.round((320 * 48000) / sr));
  // After suppression the highest band can contain just the codec's
  // residual noise. Recover real input there, never transpose that noise.
  const lift = dry === wet && !echo ? strength * 0.42 : 0;
  let restoredFrames = 0, extendedFrames = 0;
  let audio = wet;
  for (let i = 0; i < count + LOOK; i++) {
    if (i < count) analyze(at(i), dry, wet, (i - 1) * HOP, re, im);
    if (i < LOOK) continue;
    const t = i - LOOK;
    const f = at(t);
    if (t % 64 === 0) {
      checkAbort?.();
      onProgress?.(t / count);
    }
    re.fill(0);
    im.fill(0);
    let active = false;
    if (dry !== wet) {
      detailMask(t, at, floor, gains, scratch, reference, mix);
      let b = 0;
      for (let k = kStart; k < kEnd; k++) {
        while (b < BANDS - 2 && k > CENTERS[b + 1]) b++;
        const blend = Math.max(0, Math.min(1, (k - CENTERS[b]) / (CENTERS[b + 1] - CENTERS[b])));
        const gain = (gains[b] + (gains[b + 1] - gains[b]) * blend) * fade((k - kStart) / 15) * fade((kEnd - k) / 75);
        if (gain < 0.001) continue;
        re[k] = gain * f.diffRe[k];
        im[k] = gain * f.diffIm[k];
        active = true;
      }
    }
    if (active) restoredFrames++;
    if (edge && lift && extend(f, edge, reference, lift, re, im)) {
      extendedFrames++;
      active = true;
    }
    if (!active) continue;
    if (audio === dry) audio = dry.slice();
    inverseSpectrum(re, im, timeBuf);
    const start = (t - 1) * HOP;
    for (let j = Math.max(0, -start); j < Math.min(N, audio.length - start); j++) audio[start + j] += WINDOW[j] * timeBuf[j];
  }
  return { audio, restoredFrames, extendedFrames, edgeHz: Math.round(edge * sr / N) };
}
