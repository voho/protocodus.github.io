// Stem Fission's own signal steps around the two networks. They follow encoder.py, separator.py and
// pipeline.py of https://github.com/facebookresearch/stem-fission, and tests/stemmer/signal-check.mjs
// holds them to numbers from that code.
import { hannWindow, transformComplex } from '../../podcare/dsp/core.js';

export const SR = 44100;
export const CHUNK = 8 * SR;
export const HOP = CHUNK / 2; // every sample is separated twice, as in the reference
export const STEMS = ['drums', 'bass', 'other', 'vocals']; // the order the network returns
export const FRAMES = 801;
export const BINS = 1025;
export const MEL_FRAMES = 800;
export const MELS = 128;

const NFFT = 2048;
const STFT_HOP = 441;
const FADE = CHUNK / 10;

const EAR_SR = 24000; // the encoder's rate
const EAR_NFFT = 1024;
const EAR_HOP = 240;
const EAR_LENGTH = 8 * EAR_SR;

/** Index into a signal of `length` samples that is mirrored at both ends, without repeating the ends. */
export function mirror(i, length) {
  if (length === 1) return 0;
  const period = 2 * (length - 1);
  const at = ((i % period) + period) % period;
  return at < length ? at : period - at;
}

/** The chunk that starts `HOP` samples before `index * HOP`. A song is mirrored for one hop at each
 * end, so that its first and last seconds are heard twice as well. After that comes silence. */
export function readChunk(channels, index) {
  const length = channels[0].length;
  const start = (index - 1) * HOP;
  return channels.map((channel) => {
    const chunk = new Float32Array(CHUNK);
    for (let i = 0; i < CHUNK; i++) {
      const at = start + i;
      if (at >= length + HOP) break;
      chunk[i] = channel[mirror(at, length)];
    }
    return chunk;
  });
}

export function chunkCount(length) {
  return Math.ceil((length + HOP) / HOP);
}

// 44.1 to 24 kHz as torchaudio does it: a windowed sinc for each of the 80 output phases.
const FROM = 147;
const TO = 80;
const WIDTH = 12;
const kernels = Array.from({ length: TO }, (_, phase) => {
  const base = TO * 0.99;
  return Float64Array.from({ length: 2 * WIDTH + FROM }, (_, i) => {
    const t = Math.max(-6, Math.min(6, (-phase / TO + (i - WIDTH) / FROM) * base));
    const window = Math.cos((t * Math.PI) / 12) ** 2;
    return ((t ? Math.sin(t * Math.PI) / (t * Math.PI) : 1) * window * base) / FROM;
  });
});

function toEarRate(audio) {
  const out = new Float32Array(EAR_LENGTH);
  for (let i = 0; i < EAR_LENGTH; i++) {
    const kernel = kernels[i % TO];
    const start = Math.floor(i / TO) * FROM - WIDTH;
    let sum = 0;
    for (let k = Math.max(0, -start); k < kernel.length && start + k < audio.length; k++) sum += kernel[k] * audio[start + k];
    out[i] = sum;
  }
  return out;
}

/** Slaney's mel scale, each band with the same area. */
const bands = (() => {
  const step = Math.log(6.4) / 27;
  const top = 15 + Math.log(EAR_SR / 2000) / step;
  const edges = Array.from({ length: MELS + 2 }, (_, i) => {
    const mel = (top * i) / (MELS + 1);
    return mel < 15 ? (mel * 200) / 3 : 1000 * Math.exp(step * (mel - 15));
  });
  return Array.from({ length: MELS }, (_, b) => {
    const [low, mid, high] = edges.slice(b, b + 3);
    const first = Math.ceil((low * EAR_NFFT) / EAR_SR);
    const weights = [];
    for (let k = first; (k * EAR_SR) / EAR_NFFT < high; k++) {
      const hz = (k * EAR_SR) / EAR_NFFT;
      weights.push((Math.min((hz - low) / (mid - low), (high - hz) / (high - mid)) * 2) / (high - low));
    }
    return { first, weights };
  });
})();

/** What the encoder hears of a chunk: a normalized log mel spectrogram, frame by frame. */
export function melSpectrogram([left, right]) {
  const audio = toEarRate(left.map((v, i) => (v + right[i]) / 2));
  const window = hannWindow(EAR_NFFT);
  const pad = (EAR_NFFT - EAR_HOP) / 2;
  const out = new Float32Array(MEL_FRAMES * MELS);
  const re = new Float64Array(EAR_NFFT);
  const im = new Float64Array(EAR_NFFT);
  const magnitude = new Float64Array(EAR_NFFT / 2 + 1);
  for (let frame = 0; frame < MEL_FRAMES; frame++) {
    for (let i = 0; i < EAR_NFFT; i++) re[i] = audio[mirror(frame * EAR_HOP - pad + i, EAR_LENGTH)] * window[i];
    im.fill(0);
    transformComplex(re, im);
    for (let k = 0; k < magnitude.length; k++) magnitude[k] = Math.sqrt(re[k] ** 2 + im[k] ** 2 + 1e-9);
    for (let b = 0; b < MELS; b++) {
      const { first, weights } = bands[b];
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i] * magnitude[first + i];
      out[frame * MELS + b] = (Math.log(Math.max(sum, 1e-5)) + 4.089994845986366) / 2.0242277159094813;
    }
  }
  return out;
}

/** Spectrum of a stereo chunk as four planes of frames × bins: left re, left im, right re, right im. */
export function spectrogram([left, right]) {
  const window = hannWindow(NFFT);
  const plane = FRAMES * BINS;
  const out = new Float32Array(4 * plane);
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  for (let frame = 0; frame < FRAMES; frame++) {
    for (let i = 0; i < NFFT; i++) {
      const at = mirror(frame * STFT_HOP - NFFT / 2 + i, CHUNK);
      re[i] = left[at] * window[i];
      im[i] = right[at] * window[i];
    }
    // One transform does both channels: left in the real part, right in the imaginary part.
    transformComplex(re, im);
    for (let k = 0; k < BINS; k++) {
      const n = (NFFT - k) % NFFT;
      const at = frame * BINS + k;
      out[at] = (re[k] + re[n]) / 2;
      out[plane + at] = (im[k] - im[n]) / 2;
      out[2 * plane + at] = (im[k] + im[n]) / 2;
      out[3 * plane + at] = (re[n] - re[k]) / 2;
    }
  }
  return out;
}

const envelope = (() => {
  const window = hannWindow(NFFT);
  const sum = new Float64Array((FRAMES - 1) * STFT_HOP + NFFT);
  for (let frame = 0; frame < FRAMES; frame++) {
    for (let i = 0; i < NFFT; i++) sum[frame * STFT_HOP + i] += window[i] ** 2;
  }
  return sum;
})();

/** Applies the network's complex masks. Returns [left, right] for each of STEMS. */
export function applyMasks(masks, spectrum) {
  const window = hannWindow(NFFT);
  const plane = FRAMES * BINS;
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  return STEMS.map((_, stem) => {
    const sum = [new Float64Array(envelope.length), new Float64Array(envelope.length)];
    for (let frame = 0; frame < FRAMES; frame++) {
      for (let k = 0; k < BINS; k++) {
        const at = frame * BINS + k;
        const bin = [];
        for (let c = 0; c < 2; c++) {
          const mr = masks[(2 * stem + c) * plane + at];
          const mi = masks[(8 + 2 * stem + c) * plane + at];
          const xr = spectrum[2 * c * plane + at];
          const xi = spectrum[(2 * c + 1) * plane + at];
          bin.push(mr * xr - mi * xi, k % (BINS - 1) ? mr * xi + mi * xr : 0);
        }
        const [lr, li, rr, ri] = bin;
        re[k] = lr - ri;
        im[k] = li + rr;
        if (k % (BINS - 1)) {
          re[NFFT - k] = lr + ri;
          im[NFFT - k] = rr - li;
        }
      }
      transformComplex(re, im, true);
      const start = frame * STFT_HOP;
      for (let i = 0; i < NFFT; i++) {
        sum[0][start + i] += re[i] * window[i];
        sum[1][start + i] += im[i] * window[i];
      }
    }
    return sum.map((channel) => Float32Array.from({ length: CHUNK }, (_, i) => channel[NFFT / 2 + i] / envelope[NFFT / 2 + i]));
  });
}

/** Cross-fades the chunks of a song. `add` returns the stretch that no later chunk will change. */
export class Joiner {
  constructor(length) {
    this.length = length;
    this.index = 0;
    this.count = chunkCount(length);
    this.sum = STEMS.map(() => [new Float32Array(CHUNK), new Float32Array(CHUNK)]);
    this.weight = new Float32Array(CHUNK);
  }

  add(stems) {
    const first = this.index === 0;
    const last = this.index === this.count - 1;
    for (let i = 0; i < CHUNK; i++) {
      let w = 1;
      if (!first && i < FADE) w = i / (FADE - 1);
      if (!last && i >= CHUNK - FADE) w = (CHUNK - 1 - i) / (FADE - 1);
      this.weight[i] += w;
      stems.forEach((stem, s) => stem.forEach((channel, c) => { this.sum[s][c][i] += w * channel[i]; }));
    }
    // The chunk's place in the song, without the mirrored seconds around it.
    const start = (this.index - 1) * HOP;
    const from = Math.max(0, start);
    const to = Math.min(this.length, last ? start + CHUNK : start + HOP);
    const done = this.sum.map((stem) => stem.map((channel) => {
      const out = new Float32Array(Math.max(0, to - from));
      for (let i = 0; i < out.length; i++) out[i] = channel[from - start + i] / this.weight[from - start + i];
      channel.copyWithin(0, HOP);
      channel.fill(0, HOP);
      return out;
    }));
    this.weight.copyWithin(0, HOP);
    this.weight.fill(0, HOP);
    this.index++;
    return { from, stems: done };
  }
}
