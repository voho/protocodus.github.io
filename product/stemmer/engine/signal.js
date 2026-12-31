// Stem Fission's own signal steps around the two networks. They follow encoder.py, separator.py and
// pipeline.py of https://github.com/facebookresearch/stem-fission, and tests/stemmer/signal-check.mjs
// holds them to numbers from that code.
import { hannWindow } from '../../podcare/dsp/core.js';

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
const HALF_NFFT = NFFT >> 1;
const FADE = CHUNK / 10;
// C¹ raised-cosine (Hann) ramp: satisfies exact COLA w[i] + w[FADE - 1 - i] === 1
// with zero slope at both crossfade endpoints.
export const FADE_WINDOW = (() => {
  const w = new Float64Array(FADE);
  const scale = Math.PI / (FADE - 1);
  for (let i = 0; i < FADE; i++) w[i] = 0.5 * (1 - Math.cos(i * scale));
  return w;
})();

const EAR_SR = 24000; // the encoder's rate
const EAR_NFFT = 1024;
const EAR_HOP = 240;
const EAR_LENGTH = 8 * EAR_SR;
const EAR_HALF_NFFT = EAR_NFFT >> 1;
const EAR_BINS = EAR_HALF_NFFT + 1;

const ENV_LEN = (FRAMES - 1) * STFT_HOP + NFFT;
const PLANE = FRAMES * BINS;

// Cached windows and overlap-add envelope computed once at module load.
const EAR_WINDOW = hannWindow(EAR_NFFT);
const STFT_WINDOW = hannWindow(NFFT);
const STFT_WINDOW_INV_N = Float64Array.from(STFT_WINDOW, (v) => v / NFFT);
const INV_ENVELOPE = (() => {
  const sum = new Float64Array(ENV_LEN);
  for (let frame = 0; frame < FRAMES; frame++) {
    const start = frame * STFT_HOP;
    for (let i = 0; i < NFFT; i++) sum[start + i] += STFT_WINDOW[i] * STFT_WINDOW[i];
  }
  const inv = new Float64Array(CHUNK);
  for (let i = 0; i < CHUNK; i++) inv[i] = 1 / sum[HALF_NFFT + i];
  return inv;
})();

/** Iterative radix-4/2 FFT plan with precomputed bit-reversal and contiguous twiddle tables. */
function makeFFT(n) {
  const bits = Math.round(Math.log2(n));
  const bitrev = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    bitrev[i] = r;
  }

  // Build one contiguous twiddle table for base N (cos/sin for k = 0..n/2-1).
  const half = n >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const step = (-2 * Math.PI) / n;
  for (let i = 0; i < half; i++) {
    const angle = step * i;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
  }

  // Precompute per-stage radix-4 twiddle arrays (stages: 16, 64, 256, ... <= n)
  const r4Stages = [];
  for (let size = 16; size <= n; size <<= 2) {
    const q = size >> 2;
    const stride = n / size;
    const c1 = new Float64Array(q);
    const s1 = new Float64Array(q);
    const c2 = new Float64Array(q);
    const s2 = new Float64Array(q);
    const c3 = new Float64Array(q);
    const s3 = new Float64Array(q);
    for (let k = 0; k < q; k++) {
      const a1 = step * k * stride;
      const a2 = 2 * a1;
      const a3 = 3 * a1;
      c1[k] = Math.cos(a1); s1[k] = Math.sin(a1);
      c2[k] = Math.cos(a2); s2[k] = Math.sin(a2);
      c3[k] = Math.cos(a3); s3[k] = Math.sin(a3);
    }
    r4Stages.push({ size, q, c1, s1, c2, s2, c3, s3 });
  }
  const hasFinalR2 = (bits & 1) === 1;

  // Forward FFT on input already in bit-reversed order (avoids a full swap pass).
  function forwardFromBitrev(re, im) {
    // Stage size = 4 (twiddle-free; binary bit-rev places mod-4 order as [0, 2, 1, 3])
    for (let i = 0; i < n; i += 4) {
      const r0 = re[i], i0 = im[i];
      const r2 = re[i + 1], i2 = im[i + 1];
      const r1 = re[i + 2], i1 = im[i + 2];
      const r3 = re[i + 3], i3 = im[i + 3];
      const t0r = r0 + r2, t0i = i0 + i2;
      const t1r = r0 - r2, t1i = i0 - i2;
      const t2r = r1 + r3, t2i = i1 + i3;
      const t3r = r1 - r3, t3i = i1 - i3;
      re[i] = t0r + t2r;     im[i] = t0i + t2i;
      re[i + 1] = t1r + t3i; im[i + 1] = t1i - t3r;
      re[i + 2] = t0r - t2r; im[i + 2] = t0i - t2i;
      re[i + 3] = t1r - t3i; im[i + 3] = t1i + t3r;
    }
    // Subsequent radix-4 stages
    for (let s = 0; s < r4Stages.length; s++) {
      const { size, q, c1, s1, c2, s2, c3, s3 } = r4Stages[s];
      for (let start = 0; start < n; start += size) {
        // k = 0 (twiddle-free!)
        const p0 = start;
        const p1 = p0 + q;
        const p2 = p1 + q;
        const p3 = p2 + q;
        {
          const ar = re[p0], ai = im[p0];
          const cr = re[p1], ci = im[p1];
          const br = re[p2], bi = im[p2];
          const dr = re[p3], di = im[p3];
          const t0r = ar + cr, t0i = ai + ci;
          const t1r = ar - cr, t1i = ai - ci;
          const t2r = br + dr, t2i = bi + di;
          const t3r = br - dr, t3i = bi - di;
          re[p0] = t0r + t2r; im[p0] = t0i + t2i;
          re[p1] = t1r + t3i; im[p1] = t1i - t3r;
          re[p2] = t0r - t2r; im[p2] = t0i - t2i;
          re[p3] = t1r - t3i; im[p3] = t1i + t3r;
        }
        for (let k = 1; k < q; k++) {
          const j0 = p0 + k;
          const j1 = p1 + k;
          const j2 = p2 + k;
          const j3 = p3 + k;
          const ar = re[j0], ai = im[j0];
          const x2r = re[j1], x2i = im[j1];
          const x1r = re[j2], x1i = im[j2];
          const x3r = re[j3], x3i = im[j3];
          const br = c1[k] * x1r - s1[k] * x1i;
          const bi = c1[k] * x1i + s1[k] * x1r;
          const cr = c2[k] * x2r - s2[k] * x2i;
          const ci = c2[k] * x2i + s2[k] * x2r;
          const dr = c3[k] * x3r - s3[k] * x3i;
          const di = c3[k] * x3i + s3[k] * x3r;
          const t0r = ar + cr, t0i = ai + ci;
          const t1r = ar - cr, t1i = ai - ci;
          const t2r = br + dr, t2i = bi + di;
          const t3r = br - dr, t3i = bi - di;
          re[j0] = t0r + t2r; im[j0] = t0i + t2i;
          re[j1] = t1r + t3i; im[j1] = t1i - t3r;
          re[j2] = t0r - t2r; im[j2] = t0i - t2i;
          re[j3] = t1r - t3i; im[j3] = t1i + t3r;
        }
      }
    }
    if (hasFinalR2) {
      for (let k = 0; k < half; k++) {
        const j1 = k + half;
        const wr = cos[k], wi = sin[k];
        const x1r = re[j1], x1i = im[j1];
        const tr = wr * x1r - wi * x1i;
        const ti = wr * x1i + wi * x1r;
        re[j1] = re[k] - tr; im[j1] = im[k] - ti;
        re[k] += tr;         im[k] += ti;
      }
    }
  }

  // Forward FFT (normal order in, normal order out)
  function forward(re, im) {
    // Bit-reversal swap
    for (let i = 0; i < n; i++) {
      const j = bitrev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    forwardFromBitrev(re, im);
  }

  // Unscaled inverse FFT on input already in bit-reversed order (avoids a full swap pass).
  function inverseFromBitrev(re, im) {
    for (let i = 0; i < n; i += 4) {
      const r0 = re[i], i0 = im[i];
      const r2 = re[i + 1], i2 = im[i + 1];
      const r1 = re[i + 2], i1 = im[i + 2];
      const r3 = re[i + 3], i3 = im[i + 3];
      const t0r = r0 + r2, t0i = i0 + i2;
      const t1r = r0 - r2, t1i = i0 - i2;
      const t2r = r1 + r3, t2i = i1 + i3;
      const t3r = r1 - r3, t3i = i1 - i3;
      re[i] = t0r + t2r;     im[i] = t0i + t2i;
      re[i + 1] = t1r - t3i; im[i + 1] = t1i + t3r;
      re[i + 2] = t0r - t2r; im[i + 2] = t0i - t2i;
      re[i + 3] = t1r + t3i; im[i + 3] = t1i - t3r;
    }
    for (let s = 0; s < r4Stages.length; s++) {
      const { size, q, c1, s1, c2, s2, c3, s3 } = r4Stages[s];
      for (let start = 0; start < n; start += size) {
        const p0 = start;
        const p1 = p0 + q;
        const p2 = p1 + q;
        const p3 = p2 + q;
        {
          const ar = re[p0], ai = im[p0];
          const cr = re[p1], ci = im[p1];
          const br = re[p2], bi = im[p2];
          const dr = re[p3], di = im[p3];
          const t0r = ar + cr, t0i = ai + ci;
          const t1r = ar - cr, t1i = ai - ci;
          const t2r = br + dr, t2i = bi + di;
          const t3r = br - dr, t3i = bi - di;
          re[p0] = t0r + t2r; im[p0] = t0i + t2i;
          re[p1] = t1r - t3i; im[p1] = t1i + t3r;
          re[p2] = t0r - t2r; im[p2] = t0i - t2i;
          re[p3] = t1r + t3i; im[p3] = t1i - t3r;
        }
        for (let k = 1; k < q; k++) {
          const j0 = p0 + k;
          const j1 = p1 + k;
          const j2 = p2 + k;
          const j3 = p3 + k;
          const ar = re[j0], ai = im[j0];
          const x2r = re[j1], x2i = im[j1];
          const x1r = re[j2], x1i = im[j2];
          const x3r = re[j3], x3i = im[j3];
          // Conjugate twiddles: wi = -sin
          const br = c1[k] * x1r + s1[k] * x1i;
          const bi = c1[k] * x1i - s1[k] * x1r;
          const cr = c2[k] * x2r + s2[k] * x2i;
          const ci = c2[k] * x2i - s2[k] * x2r;
          const dr = c3[k] * x3r + s3[k] * x3i;
          const di = c3[k] * x3i - s3[k] * x3r;
          const t0r = ar + cr, t0i = ai + ci;
          const t1r = ar - cr, t1i = ai - ci;
          const t2r = br + dr, t2i = bi + di;
          const t3r = br - dr, t3i = bi - di;
          re[j0] = t0r + t2r; im[j0] = t0i + t2i;
          re[j1] = t1r - t3i; im[j1] = t1i + t3r;
          re[j2] = t0r - t2r; im[j2] = t0i - t2i;
          re[j3] = t1r + t3i; im[j3] = t1i - t3r;
        }
      }
    }
    if (hasFinalR2) {
      for (let k = 0; k < half; k++) {
        const j1 = k + half;
        const wr = cos[k], wi = -sin[k];
        const x1r = re[j1], x1i = im[j1];
        const tr = wr * x1r - wi * x1i;
        const ti = wr * x1i + wi * x1r;
        re[j1] = re[k] - tr; im[j1] = im[k] - ti;
        re[k] += tr;         im[k] += ti;
      }
    }
  }

  // Unscaled inverse FFT (caller bakes 1/N into window multiplication)
  function inverseUnscaled(re, im) {
    for (let i = 0; i < n; i++) {
      const j = bitrev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    inverseFromBitrev(re, im);
  }

  return { forward, forwardFromBitrev, inverseUnscaled, inverseFromBitrev, bitrev };
}

const earFFT = makeFFT(EAR_NFFT);
const stftFFT = makeFFT(NFFT);

// Preallocated scratch buffers (single-threaded per worker / JS context).
const earAudio = new Float32Array(EAR_LENGTH);
const earRe = new Float64Array(EAR_NFFT);
const earIm = new Float64Array(EAR_NFFT);
const earMagA = new Float64Array(EAR_BINS);
const earMagB = new Float64Array(EAR_BINS);

const stftRe = new Float64Array(NFFT);
const stftIm = new Float64Array(NFFT);
const sumL = new Float64Array(ENV_LEN);
const sumR = new Float64Array(ENV_LEN);
const invWeightBuf = new Float32Array(CHUNK);

// Lazy IEEE-754 binary16 -> float32 lookup table, only built if a browser returns Uint16Array for float16 masks.
let f16ToF32;
function getF16Table() {
  if (f16ToF32) return f16ToF32;
  const table = new Float32Array(65536);
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  for (let h = 0; h < 65536; h++) {
    const s = (h & 0x8000) << 16;
    const e = (h >> 10) & 0x1f;
    const m = h & 0x03ff;
    if (e === 0) {
      if (m === 0) u32[0] = s;
      else {
        let em = m;
        let ee = -14;
        while ((em & 0x0400) === 0) { em <<= 1; ee--; }
        em &= 0x03ff;
        u32[0] = s | ((ee + 127) << 23) | (em << 13);
      }
    } else if (e === 31) {
      u32[0] = s | 0x7f800000 | (m << 13);
    } else {
      u32[0] = s | ((e + 112) << 23) | (m << 13);
    }
    table[h] = f32[0];
  }
  f16ToF32 = table;
  return table;
}

/** Index into a signal of `length` samples that is mirrored at both ends, without repeating the ends. */
export function mirror(i, length) {
  if (length === 1) return 0;
  const period = 2 * (length - 1);
  const at = ((i % period) + period) % period;
  return at < length ? at : period - at;
}

/** The chunk that starts `HOP` samples before `index * HOP` for songs longer than `CHUNK`.
 * Songs up to `CHUNK` (8 s) are not reflect-padded at the ends, matching stem-fission pipeline.py. */
export function readChunk(channels, index, out) {
  const length = channels[0].length;
  const result = out || channels.map(() => new Float32Array(CHUNK));
  if (length <= CHUNK) {
    const start = index * HOP;
    const validLen = Math.max(0, Math.min(CHUNK, length - start));
    const reflect = validLen > HOP;
    for (let c = 0; c < channels.length; c++) {
      const channel = channels[c];
      const chunk = result[c];
      if (validLen > 0) chunk.set(channel.subarray(start, start + validLen), 0);
      if (reflect) {
        // Match F.pad(chunk, (0, CHUNK - samples), mode='reflect') in pipeline.py.
        for (let i = validLen; i < CHUNK; i++) chunk[i] = channel[start + mirror(i, validLen)];
      } else if (validLen < CHUNK) {
        chunk.fill(0, validLen);
      }
    }
    return result;
  }
  const start = (index - 1) * HOP;
  const end = start + CHUNK;
  const validEnd = Math.min(end, length + HOP);
  const validLen = validEnd - start;
  for (let c = 0; c < channels.length; c++) {
    const channel = channels[c];
    const chunk = result[c];
    if (validLen <= 0) {
      chunk.fill(0);
      continue;
    }
    // Fast copy for the interior region [0, length) that needs no mirroring.
    const innerStart = Math.max(0, start);
    const innerEnd = Math.min(length, validEnd);
    const headEnd = Math.max(0, innerStart - start);
    for (let i = 0; i < headEnd; i++) chunk[i] = channel[mirror(start + i, length)];
    if (innerEnd > innerStart) {
      chunk.set(channel.subarray(innerStart, innerEnd), headEnd);
    }
    const tailStart = headEnd + Math.max(0, innerEnd - innerStart);
    for (let i = tailStart; i < validLen; i++) chunk[i] = channel[mirror(start + i, length)];
    if (validLen < CHUNK) chunk.fill(0, validLen);
  }
  return result;
}

export function chunkCount(length) {
  return length <= CHUNK ? Math.ceil(length / HOP) : Math.ceil((length + HOP) / HOP);
}

// 44.1 to 24 kHz as torchaudio does it: a windowed sinc for each of the 80 output phases.
// Trim zero tails (|t| >= 6 -> cos(t*pi/12)^2 == 0) so only ~23 non-zero taps run per sample.
// Bake the 0.5 stereo-to-mono factor into the taps to avoid an intermediate downmix allocation.
const FROM = 147;
const TO = 80;
const WIDTH = 12;
const kernels = Array.from({ length: TO }, (_, phase) => {
  const base = TO * 0.99;
  const fullLen = 2 * WIDTH + FROM;
  const full = new Float64Array(fullLen);
  let first = -1;
  let last = -1;
  for (let i = 0; i < fullLen; i++) {
    const raw = (-phase / TO + (i - WIDTH) / FROM) * base;
    if (raw <= -6 || raw >= 6) continue;
    const window = Math.cos((raw * Math.PI) / 12) ** 2;
    const val = 0.5 * ((raw ? Math.sin(raw * Math.PI) / (raw * Math.PI) : 1) * window * base) / FROM;
    if (val !== 0) {
      full[i] = val;
      if (first === -1) first = i;
      last = i;
    }
  }
  return {
    offset: first,
    taps: full.slice(first, last + 1),
  };
});

function toEarRateMono(left, right) {
  const inLen = left.length;
  let phase = 0;
  let base = -WIDTH;
  for (let i = 0; i < EAR_LENGTH; i++) {
    const { offset, taps } = kernels[phase];
    const start = base + offset;
    const kLen = taps.length;
    let sum = 0;
    if (start >= 0 && start + kLen <= inLen) {
      for (let k = 0; k < kLen; k++) {
        const idx = start + k;
        sum += taps[k] * (left[idx] + right[idx]);
      }
    } else {
      const k0 = start < 0 ? -start : 0;
      const k1 = Math.min(kLen, inLen - start);
      for (let k = k0; k < k1; k++) {
        const idx = start + k;
        sum += taps[k] * (left[idx] + right[idx]);
      }
    }
    earAudio[i] = sum;
    if (++phase === TO) {
      phase = 0;
      base += FROM;
    }
  }
  return earAudio;
}

/** Slaney's mel scale, each band with the same area, flattened into contiguous typed arrays. */
const { bandFirst, bandOffset, bandWeights } = (() => {
  const step = Math.log(6.4) / 27;
  const top = 15 + Math.log(EAR_SR / 2000) / step;
  const edges = Array.from({ length: MELS + 2 }, (_, i) => {
    const mel = (top * i) / (MELS + 1);
    return mel < 15 ? (mel * 200) / 3 : 1000 * Math.exp(step * (mel - 15));
  });
  const firsts = new Uint16Array(MELS);
  const offsets = new Uint32Array(MELS + 1);
  const flat = [];
  for (let b = 0; b < MELS; b++) {
    const [low, mid, high] = edges.slice(b, b + 3);
    const first = Math.ceil((low * EAR_NFFT) / EAR_SR);
    firsts[b] = first;
    offsets[b] = flat.length;
    for (let k = first; (k * EAR_SR) / EAR_NFFT < high; k++) {
      const hz = (k * EAR_SR) / EAR_NFFT;
      flat.push((Math.min((hz - low) / (mid - low), (high - hz) / (high - mid)) * 2) / (high - low));
    }
  }
  offsets[MELS] = flat.length;
  return { bandFirst: firsts, bandOffset: offsets, bandWeights: Float64Array.from(flat) };
})();

const MEL_BIAS = 4.089994845986366;
const MEL_INV_SCALE = 1 / 2.0242277159094813;
const earBitrev = earFFT.bitrev;

function fillEarFrameBitrev(dst, audio, frame) {
  const pad = (EAR_NFFT - EAR_HOP) >> 1;
  const start = frame * EAR_HOP - pad;
  const end = start + EAR_NFFT;
  if (start >= 0 && end <= EAR_LENGTH) {
    for (let i = 0; i < EAR_NFFT; i++) dst[earBitrev[i]] = audio[start + i] * EAR_WINDOW[i];
  } else {
    for (let i = 0; i < EAR_NFFT; i++) dst[earBitrev[i]] = audio[mirror(start + i, EAR_LENGTH)] * EAR_WINDOW[i];
  }
}

function fillEarPairBitrev(audio, frame) {
  const pad = (EAR_NFFT - EAR_HOP) >> 1;
  const startA = frame * EAR_HOP - pad;
  const startB = startA + EAR_HOP;
  if (startA >= 0 && startB + EAR_NFFT <= EAR_LENGTH) {
    for (let i = 0; i < EAR_NFFT; i++) {
      const w = EAR_WINDOW[i];
      const j = earBitrev[i];
      earRe[j] = audio[startA + i] * w;
      earIm[j] = audio[startB + i] * w;
    }
  } else {
    fillEarFrameBitrev(earRe, audio, frame);
    fillEarFrameBitrev(earIm, audio, frame + 1);
  }
}

function writeMelFrame(out, frame, mag) {
  const outBase = frame * MELS;
  for (let b = 0; b < MELS; b++) {
    let mi = bandFirst[b];
    const w0 = bandOffset[b];
    const w1 = bandOffset[b + 1];
    let sum = 0;
    for (let w = w0; w < w1; w++) sum += bandWeights[w] * mag[mi++];
    out[outBase + b] = (Math.log(sum > 1e-5 ? sum : 1e-5) + MEL_BIAS) * MEL_INV_SCALE;
  }
}

/** What the encoder hears of a chunk: a normalized log mel spectrogram, frame by frame. */
export function melSpectrogram([left, right], out) {
  const audio = toEarRateMono(left, right);
  const result = out || new Float32Array(MEL_FRAMES * MELS);
  // Pack two consecutive real frames into one complex FFT (400 transforms instead of 800).
  for (let frame = 0; frame < MEL_FRAMES; frame += 2) {
    fillEarPairBitrev(audio, frame);
    earFFT.forwardFromBitrev(earRe, earIm);
    earMagA[0] = Math.sqrt(earRe[0] * earRe[0] + 1e-9);
    earMagB[0] = Math.sqrt(earIm[0] * earIm[0] + 1e-9);
    earMagA[EAR_HALF_NFFT] = Math.sqrt(earRe[EAR_HALF_NFFT] * earRe[EAR_HALF_NFFT] + 1e-9);
    earMagB[EAR_HALF_NFFT] = Math.sqrt(earIm[EAR_HALF_NFFT] * earIm[EAR_HALF_NFFT] + 1e-9);
    for (let k = 1; k < EAR_HALF_NFFT; k++) {
      const n = EAR_NFFT - k;
      const ar = 0.5 * (earRe[k] + earRe[n]);
      const ai = 0.5 * (earIm[k] - earIm[n]);
      const br = 0.5 * (earIm[k] + earIm[n]);
      const bi = 0.5 * (earRe[n] - earRe[k]);
      earMagA[k] = Math.sqrt(ar * ar + ai * ai + 1e-9);
      earMagB[k] = Math.sqrt(br * br + bi * bi + 1e-9);
    }
    writeMelFrame(result, frame, earMagA);
    writeMelFrame(result, frame + 1, earMagB);
  }
  return result;
}

/** Spectrum of a stereo chunk as four planes of frames × bins: left re, left im, right re, right im. */
export function spectrogram([left, right], out) {
  const result = out || new Float32Array(4 * PLANE);
  const plane2 = 2 * PLANE;
  const plane3 = 3 * PLANE;
  const bitrev = stftFFT.bitrev;
  for (let frame = 0; frame < FRAMES; frame++) {
    const start = frame * STFT_HOP - HALF_NFFT;
    const end = start + NFFT;
    if (start >= 0 && end <= CHUNK) {
      let idx = start;
      for (let i = 0; i < NFFT; i++, idx++) {
        const w = STFT_WINDOW[i];
        const j = bitrev[i];
        stftRe[j] = left[idx] * w;
        stftIm[j] = right[idx] * w;
      }
    } else {
      for (let i = 0; i < NFFT; i++) {
        const at = mirror(start + i, CHUNK);
        const w = STFT_WINDOW[i];
        const j = bitrev[i];
        stftRe[j] = left[at] * w;
        stftIm[j] = right[at] * w;
      }
    }
    // One transform does both channels: left in the real part, right in the imaginary part.
    stftFFT.forwardFromBitrev(stftRe, stftIm);
    const frameOff = frame * BINS;
    // k = 0 (DC)
    result[frameOff] = stftRe[0];
    result[PLANE + frameOff] = 0;
    result[plane2 + frameOff] = stftIm[0];
    result[plane3 + frameOff] = 0;
    // k = BINS - 1 (Nyquist)
    const nyq = frameOff + HALF_NFFT;
    result[nyq] = stftRe[HALF_NFFT];
    result[PLANE + nyq] = 0;
    result[plane2 + nyq] = stftIm[HALF_NFFT];
    result[plane3 + nyq] = 0;
    // Interior bins 1..HALF_NFFT-1 with sequential plane pointers.
    let p0 = frameOff + 1;
    let p1 = PLANE + p0;
    let p2 = plane2 + p0;
    let p3 = plane3 + p0;
    for (let k = 1, n = NFFT - 1; k < HALF_NFFT; k++, n--) {
      const rk = stftRe[k];
      const rn = stftRe[n];
      const ik = stftIm[k];
      const in_ = stftIm[n];
      result[p0++] = 0.5 * (rk + rn);
      result[p1++] = 0.5 * (ik - in_);
      result[p2++] = 0.5 * (ik + in_);
      result[p3++] = 0.5 * (rn - rk);
    }
  }
  return result;
}

const stftBitrev = stftFFT.bitrev;
// Precompute paired bit-reversed destination indices for interior bins 1..HALF_NFFT-1.
const stftBrK = new Uint16Array(HALF_NFFT);
const stftBrN = new Uint16Array(HALF_NFFT);
for (let k = 1; k < HALF_NFFT; k++) {
  stftBrK[k] = stftBitrev[k];
  stftBrN[k] = stftBitrev[NFFT - k];
}
const stftBrNyq = stftBitrev[HALF_NFFT];

function applyMasksDirect(masks, spectrum, result, mrLBase, mrRBase, miLBase, miRBase, stem) {
  sumL.fill(0);
  sumR.fill(0);
  for (let frame = 0; frame < FRAMES; frame++) {
    const fOff = frame * BINS;
    let mrLIdx = mrLBase + fOff;
    let mrRIdx = mrRBase + fOff;
    let miLIdx = miLBase + fOff;
    let miRIdx = miRBase + fOff;
    let xrLIdx = fOff;
    let xiLIdx = PLANE + fOff;
    let xrRIdx = 2 * PLANE + fOff;
    let xiRIdx = 3 * PLANE + fOff;

    // k = 0 (DC): imaginary parts of masked spectrum are forced to 0 (bitrev[0] === 0)
    stftRe[0] = masks[mrLIdx] * spectrum[xrLIdx] - masks[miLIdx] * spectrum[xiLIdx];
    stftIm[0] = masks[mrRIdx] * spectrum[xrRIdx] - masks[miRIdx] * spectrum[xiRIdx];
    // k = BINS - 1 (Nyquist): imaginary parts of masked spectrum are forced to 0
    stftRe[stftBrNyq] = masks[mrLIdx + HALF_NFFT] * spectrum[xrLIdx + HALF_NFFT] - masks[miLIdx + HALF_NFFT] * spectrum[xiLIdx + HALF_NFFT];
    stftIm[stftBrNyq] = masks[mrRIdx + HALF_NFFT] * spectrum[xrRIdx + HALF_NFFT] - masks[miRIdx + HALF_NFFT] * spectrum[xiRIdx + HALF_NFFT];

    mrLIdx++; mrRIdx++; miLIdx++; miRIdx++;
    xrLIdx++; xiLIdx++; xrRIdx++; xiRIdx++;
    for (let k = 1; k < HALF_NFFT; k++) {
      const mrL = masks[mrLIdx++];
      const miL = masks[miLIdx++];
      const xrL = spectrum[xrLIdx++];
      const xiL = spectrum[xiLIdx++];
      const lr = mrL * xrL - miL * xiL;
      const li = mrL * xiL + miL * xrL;

      const mrR = masks[mrRIdx++];
      const miR = masks[miRIdx++];
      const xrR = spectrum[xrRIdx++];
      const xiR = spectrum[xiRIdx++];
      const rr = mrR * xrR - miR * xiR;
      const ri = mrR * xiR + miR * xrR;

      const brk = stftBrK[k];
      const brn = stftBrN[k];
      stftRe[brk] = lr - ri;
      stftIm[brk] = li + rr;
      stftRe[brn] = lr + ri;
      stftIm[brn] = rr - li;
    }

    stftFFT.inverseFromBitrev(stftRe, stftIm);
    // Any non-finite mask bin (e.g. WebGPU FP16 overflow) spreads to bins 0/1; skip the frame so it never poisons OLA.
    if (!Number.isFinite(stftRe[0]) || !Number.isFinite(stftIm[0]) || !Number.isFinite(stftRe[1]) || !Number.isFinite(stftIm[1])) continue;
    const start = frame * STFT_HOP;
    for (let i = 0; i < NFFT; i++) {
      const w = STFT_WINDOW_INV_N[i];
      sumL[start + i] += stftRe[i] * w;
      sumR[start + i] += stftIm[i] * w;
    }
  }
  const outL = result[stem][0];
  const outR = result[stem][1];
  for (let i = 0; i < CHUNK; i++) {
    const inv = INV_ENVELOPE[i];
    outL[i] = sumL[HALF_NFFT + i] * inv;
    outR[i] = sumR[HALF_NFFT + i] * inv;
  }
}

function applyMasksU16(masks, lut, spectrum, result, mrLBase, mrRBase, miLBase, miRBase, stem) {
  sumL.fill(0);
  sumR.fill(0);
  for (let frame = 0; frame < FRAMES; frame++) {
    const fOff = frame * BINS;
    let mrLIdx = mrLBase + fOff;
    let mrRIdx = mrRBase + fOff;
    let miLIdx = miLBase + fOff;
    let miRIdx = miRBase + fOff;
    let xrLIdx = fOff;
    let xiLIdx = PLANE + fOff;
    let xrRIdx = 2 * PLANE + fOff;
    let xiRIdx = 3 * PLANE + fOff;

    stftRe[0] = lut[masks[mrLIdx]] * spectrum[xrLIdx] - lut[masks[miLIdx]] * spectrum[xiLIdx];
    stftIm[0] = lut[masks[mrRIdx]] * spectrum[xrRIdx] - lut[masks[miRIdx]] * spectrum[xiRIdx];
    stftRe[stftBrNyq] = lut[masks[mrLIdx + HALF_NFFT]] * spectrum[xrLIdx + HALF_NFFT] - lut[masks[miLIdx + HALF_NFFT]] * spectrum[xiLIdx + HALF_NFFT];
    stftIm[stftBrNyq] = lut[masks[mrRIdx + HALF_NFFT]] * spectrum[xrRIdx + HALF_NFFT] - lut[masks[miRIdx + HALF_NFFT]] * spectrum[xiRIdx + HALF_NFFT];

    mrLIdx++; mrRIdx++; miLIdx++; miRIdx++;
    xrLIdx++; xiLIdx++; xrRIdx++; xiRIdx++;
    for (let k = 1; k < HALF_NFFT; k++) {
      const mrL = lut[masks[mrLIdx++]];
      const miL = lut[masks[miLIdx++]];
      const xrL = spectrum[xrLIdx++];
      const xiL = spectrum[xiLIdx++];
      const lr = mrL * xrL - miL * xiL;
      const li = mrL * xiL + miL * xrL;

      const mrR = lut[masks[mrRIdx++]];
      const miR = lut[masks[miRIdx++]];
      const xrR = spectrum[xrRIdx++];
      const xiR = spectrum[xiRIdx++];
      const rr = mrR * xrR - miR * xiR;
      const ri = mrR * xiR + miR * xrR;

      const brk = stftBrK[k];
      const brn = stftBrN[k];
      stftRe[brk] = lr - ri;
      stftIm[brk] = li + rr;
      stftRe[brn] = lr + ri;
      stftIm[brn] = rr - li;
    }

    stftFFT.inverseFromBitrev(stftRe, stftIm);
    // Any non-finite mask bin (e.g. WebGPU FP16 overflow) spreads to bins 0/1; skip the frame so it never poisons OLA.
    if (!Number.isFinite(stftRe[0]) || !Number.isFinite(stftIm[0]) || !Number.isFinite(stftRe[1]) || !Number.isFinite(stftIm[1])) continue;
    const start = frame * STFT_HOP;
    for (let i = 0; i < NFFT; i++) {
      const w = STFT_WINDOW_INV_N[i];
      sumL[start + i] += stftRe[i] * w;
      sumR[start + i] += stftIm[i] * w;
    }
  }
  const outL = result[stem][0];
  const outR = result[stem][1];
  for (let i = 0; i < CHUNK; i++) {
    const inv = INV_ENVELOPE[i];
    outL[i] = sumL[HALF_NFFT + i] * inv;
    outR[i] = sumR[HALF_NFFT + i] * inv;
  }
}

/** Applies the network's complex masks. Returns [left, right] for each of STEMS. */
export function applyMasks(masks, spectrum, out) {
  const result = out || STEMS.map(() => [new Float32Array(CHUNK), new Float32Array(CHUNK)]);
  if (masks instanceof Uint16Array) {
    const lut = getF16Table();
    for (let stem = 0; stem < STEMS.length; stem++) {
      const s2 = stem << 1;
      applyMasksU16(masks, lut, spectrum, result, s2 * PLANE, (s2 + 1) * PLANE, (8 + s2) * PLANE, (9 + s2) * PLANE, stem);
    }
  } else {
    for (let stem = 0; stem < STEMS.length; stem++) {
      const s2 = stem << 1;
      applyMasksDirect(masks, spectrum, result, s2 * PLANE, (s2 + 1) * PLANE, (8 + s2) * PLANE, (9 + s2) * PLANE, stem);
    }
  }
  return result;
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
    const short = this.length <= CHUNK;
    const first = this.index === 0;
    const last = short || this.index === this.count - 1;
    const start = short ? this.index * HOP : (this.index - 1) * HOP;
    const validEnd = short ? Math.min(CHUNK, this.length - start) : CHUNK;
    const fadeStart = first ? 0 : Math.min(FADE, validEnd);
    const fadeEnd = last ? validEnd : Math.max(fadeStart, CHUNK - FADE);
    const weight = this.weight;
    const fadeWin = FADE_WINDOW;
    const tailBase = CHUNK - 1;

    if (!first) {
      for (let i = 0; i < fadeStart; i++) weight[i] += fadeWin[i];
    }
    for (let i = fadeStart; i < fadeEnd; i++) weight[i] += 1;
    if (!last) {
      for (let i = fadeEnd; i < CHUNK; i++) weight[i] += fadeWin[tailBase - i];
    }

    for (let s = 0; s < STEMS.length; s++) {
      const stemSum = this.sum[s];
      const stemIn = stems[s];
      for (let c = 0; c < 2; c++) {
        const dst = stemSum[c];
        const src = stemIn[c];
        if (!first) {
          for (let i = 0; i < fadeStart; i++) dst[i] += fadeWin[i] * src[i];
        }
        for (let i = fadeStart; i < fadeEnd; i++) dst[i] += src[i];
        if (!last) {
          for (let i = fadeEnd; i < CHUNK; i++) dst[i] += fadeWin[tailBase - i] * src[i];
        }
      }
    }

    // The chunk's place in the song, without the mirrored seconds around it.
    const from = Math.max(0, start);
    const isFinalChunk = this.index === this.count - 1;
    const to = Math.min(this.length, isFinalChunk ? start + CHUNK : start + HOP);
    const outLen = Math.max(0, to - from);
    const offset = from - start;

    const invWeight = invWeightBuf;
    if (offset === 0) {
      for (let i = 0; i < outLen; i++) invWeight[i] = 1 / weight[i];
    } else {
      for (let i = 0; i < outLen; i++) invWeight[i] = 1 / weight[offset + i];
    }

    const done = new Array(STEMS.length);
    for (let s = 0; s < STEMS.length; s++) {
      const stemSum = this.sum[s];
      const outStem = new Array(2);
      for (let c = 0; c < 2; c++) {
        const channel = stemSum[c];
        const out = new Float32Array(outLen);
        if (offset === 0) {
          for (let i = 0; i < outLen; i++) out[i] = channel[i] * invWeight[i];
        } else {
          for (let i = 0; i < outLen; i++) out[i] = channel[offset + i] * invWeight[i];
        }
        if (!isFinalChunk) {
          channel.copyWithin(0, HOP);
          channel.fill(0, HOP);
        }
        outStem[c] = out;
      }
      done[s] = outStem;
    }
    if (!isFinalChunk) {
      weight.copyWithin(0, HOP);
      weight.fill(0, HOP);
    }
    this.index++;
    return { from, stems: done };
  }
}
