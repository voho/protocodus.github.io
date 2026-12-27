// Restore recorded detail where suppression has removed part of a word.
// At a confirmed low-rate MP3 cutoff, a separate, much smaller correction
// can extend noisy consonants. Neither process runs on a clear full-band take.
import { blockRms, percentile, transformComplex } from './core.js';

const N = 1024;
const HOP = N / 2;
const LOOK = 72; // ±768 ms at 48 kHz
const WINDOW = Float64Array.from({ length: N }, (_, k) => Math.sin(Math.PI * (k + 0.5) / N));
const EDGES = [0, 5, 9, 14, 20, 27, 35, 43, 51, 60, 70, 81, 94, 109, 126, 146, 169, 196, 227, 263, 305, 354];
const BANDS = EDGES.length - 1;
const CENTERS = EDGES.slice(1).map((edge, i) => (edge + EDGES[i]) / 2);
const db = (a, b) => 10 * Math.log10((a + 1e-20) / (b + 1e-20));

function fade(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function spectrum(audio, start, real, imag) {
  for (let k = 0; k < N; k++) real[k] = (audio[start + k] ?? 0) * WINDOW[k];
  imag.fill(0);
  transformComplex(real, imag);
}

// Layer III frame sizes depend on MPEG version, sample rate, padding and
// bitrate. Use the stream itself. Cover art must not turn a low-rate file
// into an apparent high-rate one, and VBR can change rate on each frame.
const MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

export function mp3Bitrate(buffer) {
  const bytes = new Uint8Array(buffer);
  let p = 0;
  if (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) {
    // ID3v2 uses a 28-bit synchsafe length, excluding header and footer.
    for (let i = 6; i < 10; i++) p = p * 128 + (bytes[i] & 127);
    p += bytes[3] === 4 && (bytes[5] & 16) ? 20 : 10;
  }
  const header = bytes[p + 1] & 0xfe; // ignore optional CRC
  const version = (header >> 3) & 3;
  const rate = (bytes[p + 2] >> 2) & 3;
  if ((header & 0xe6) !== 0xe2 || version === 1 || rate === 3) return 0;
  const sr = [44100, 48000, 32000][rate] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const rates = version === 3 ? MPEG1 : MPEG2;
  const multiplier = (version === 3 ? 144000 : 72000) / sr;
  let frames = 0, sum = 0;
  while (p + 4 <= bytes.length && bytes[p] === 255 && (bytes[p + 1] & 0xfe) === header) {
    const flags = bytes[p + 2];
    const kbps = rates[flags >> 4];
    if (!kbps || ((flags >> 2) & 3) !== rate) break;
    p += Math.floor(kbps * multiplier) + ((flags >> 1) & 1);
    if (p > bytes.length) break;
    // The first frame can contain just a Xing / Info index.
    if (frames++) sum += kbps;
  }
  return frames >= 3 ? sum / (frames - 1) : 0;
}

/** Look for a persistent steep upper edge in the actual recording.
 * Never extrapolate a telephone passband, an isolated tone or an already
 * wideband source. This test is only requested for low-rate MP3 inputs. */
export function codecEdge(audio, sr) {
  if (sr !== 48000 || audio.length < sr * 0.4) return 0;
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
  let edge = 0, steepest = 24;
  for (let k = 108; k <= 265; k++) {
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
  const width = 2 * Math.round(Math.min(0.47 * edge, 76) / 2);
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
  if (sr !== 48000 || (!edge && dry === wet) || !strength || wet.length < N) return unchanged;
  const reference = (percentile(blockRms(wet, HOP), 95) * HOP) ** 2;
  if (reference < 1e-9) return unchanged;
  const count = Math.ceil(wet.length / HOP) + 1;
  const ring = Array.from({ length: 2 * LOOK + 1 }, frame);
  const at = i => ring[Math.min(count - 1, Math.max(0, i)) % ring.length];
  const floor = new Float64Array(BANDS), gains = new Float64Array(BANDS);
  const scratch = new Float64Array(2 * LOOK / 3 + 1);
  const re = new Float64Array(N), im = new Float64Array(N);
  const mix = (edge ? 0.62 : 0.34) * (echo ? 0.15 : 1);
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
      for (let k = 36; k < 320; k++) {
        while (k > CENTERS[b + 1]) b++;
        const blend = (k - CENTERS[b]) / (CENTERS[b + 1] - CENTERS[b]);
        const gain = (gains[b] + (gains[b + 1] - gains[b]) * blend) * fade((k - 36) / 15) * fade((320 - k) / 75);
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
    for (let k = 1; k < HOP; k++) {
      re[N - k] = re[k];
      im[N - k] = -im[k];
    }
    transformComplex(re, im, true);
    const start = (t - 1) * HOP;
    for (let j = Math.max(0, -start); j < Math.min(N, audio.length - start); j++) audio[start + j] += WINDOW[j] * re[j];
  }
  return { audio, restoredFrames, extendedFrames, edgeHz: Math.round(edge * sr / N) };
}
