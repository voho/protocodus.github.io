// @ts-check
// Multilingual Whisper base. One 30 s encoder window per piece and a
// cached greedy decoder. Everything, including word alignment, runs here.
import { melBands } from './speech-mel.js';
import { timedWords } from './timed-text.js';
import { disposeOutputs, disposeTensor, ort } from './ort-session.js';

const FFT = 400;
const HALF = FFT / 2;
const FRAMES = 3000;
const STEPS = FRAMES / 2;
const HOP = 160;
const bands = melBands(FFT);
const BAND_COUNT = bands.length;
const BAND_FIRST = Int32Array.from(bands, b => b.first);
const BAND_LEN = Int32Array.from(bands, b => b.weights.length);
const BAND_OFFSET = new Int32Array(BAND_COUNT);
const BAND_WEIGHTS = (() => {
  let total = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    BAND_OFFSET[b] = total;
    total += BAND_LEN[b];
  }
  const flat = new Float64Array(total);
  for (let b = 0; b < BAND_COUNT; b++) flat.set(bands[b].weights, BAND_OFFSET[b]);
  return flat;
})();
const taper = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT));

// Mixed-radix N=400 real FFT via packed M=200 complex FFT (8 x 5 x 5).
// Matches Bluestein realTransform(400) to <1e-13 with ~15x fewer flops and zero allocations.
const SQRT1_2 = Math.SQRT1_2;
const C5_1 = Math.cos((2 * Math.PI) / 5);
const C5_2 = Math.cos((4 * Math.PI) / 5);
const S5_1 = Math.sin((2 * Math.PI) / 5);
const S5_2 = Math.sin((4 * Math.PI) / 5);

const TW200_R = new Float64Array(25 * 8);
const TW200_I = new Float64Array(25 * 8);
for (let k1 = 0; k1 < 8; k1++) {
  for (let n2 = 0; n2 < 25; n2++) {
    const a = (-2 * Math.PI * k1 * n2) / 200;
    TW200_R[k1 * 25 + n2] = Math.cos(a);
    TW200_I[k1 * 25 + n2] = Math.sin(a);
  }
}
const TW25_R = new Float64Array(5 * 5);
const TW25_I = new Float64Array(5 * 5);
for (let p = 0; p < 5; p++) {
  for (let b = 0; b < 5; b++) {
    const a = (-2 * Math.PI * p * b) / 25;
    TW25_R[p * 5 + b] = Math.cos(a);
    TW25_I[p * 5 + b] = Math.sin(a);
  }
}
const UNPACK_R = new Float64Array(HALF / 2 + 1);
const UNPACK_I = new Float64Array(HALF / 2 + 1);
for (let k = 0; k <= HALF / 2; k++) {
  const a = (-Math.PI * k) / HALF;
  UNPACK_R[k] = Math.cos(a);
  UNPACK_I[k] = Math.sin(a);
}

const fftX = new Float64Array(FFT);
const fftZR = new Float64Array(HALF);
const fftZI = new Float64Array(HALF);
const fftTR = new Float64Array(HALF);
const fftTI = new Float64Array(HALF);
const fftOR = new Float64Array(HALF);
const fftOI = new Float64Array(HALF);
const fftMidR = new Float64Array(25);
const fftMidI = new Float64Array(25);
const fftPower = new Float64Array(HALF + 1);

function fft400Power(x, power) {
  for (let i = 0; i < HALF; i++) {
    fftZR[i] = x[2 * i];
    fftZI[i] = x[2 * i + 1];
  }
  // Stage 1: 25 x 8-pt complex FFT + twiddle W_200^{k1 * n2}
  for (let n2 = 0; n2 < 25; n2++) {
    const r0 = fftZR[n2], i0 = fftZI[n2];
    const r1 = fftZR[n2 + 25], i1 = fftZI[n2 + 25];
    const r2 = fftZR[n2 + 50], i2 = fftZI[n2 + 50];
    const r3 = fftZR[n2 + 75], i3 = fftZI[n2 + 75];
    const r4 = fftZR[n2 + 100], i4 = fftZI[n2 + 100];
    const r5 = fftZR[n2 + 125], i5 = fftZI[n2 + 125];
    const r6 = fftZR[n2 + 150], i6 = fftZI[n2 + 150];
    const r7 = fftZR[n2 + 175], i7 = fftZI[n2 + 175];

    // Even/odd 4-pt butterflies
    const a0r = r0 + r4, a0i = i0 + i4, a4r = r0 - r4, a4i = i0 - i4;
    const a2r = r2 + r6, a2i = i2 + i6, a6r = r2 - r6, a6i = i2 - i6;
    const e0r = a0r + a2r, e0i = a0i + a2i;
    const e2r = a0r - a2r, e2i = a0i - a2i;
    const e1r = a4r + a6i, e1i = a4i - a6r;
    const e3r = a4r - a6i, e3i = a4i + a6r;

    const b1r = r1 + r5, b1i = i1 + i5, b5r = r1 - r5, b5i = i1 - i5;
    const b3r = r3 + r7, b3i = i3 + i7, b7r = r3 - r7, b7i = i3 - i7;
    const o0r = b1r + b3r, o0i = b1i + b3i;
    const o2r = b1r - b3r, o2i = b1i - b3i;
    const o1r = b5r + b7i, o1i = b5i - b7r;
    const o3r = b5r - b7i, o3i = b5i + b7r;

    // Combine with W_8^k1
    const c1r = (o1r + o1i) * SQRT1_2, c1i = (o1i - o1r) * SQRT1_2;
    const c3r = (o3i - o3r) * SQRT1_2, c3i = -(o3r + o3i) * SQRT1_2;

    const vr0 = e0r + o0r, vi0 = e0i + o0i;
    const vr1 = e1r + c1r, vi1 = e1i + c1i;
    const vr2 = e2r + o2i, vi2 = e2i - o2r;
    const vr3 = e3r + c3r, vi3 = e3i + c3i;
    const vr4 = e0r - o0r, vi4 = e0i - o0i;
    const vr5 = e1r - c1r, vi5 = e1i - c1i;
    const vr6 = e2r - o2i, vi6 = e2i + o2r;
    const vr7 = e3r - c3r, vi7 = e3i - c3i;

    fftTR[n2] = vr0; fftTI[n2] = vi0;
    let idx = 25 + n2;
    let wr = TW200_R[idx], wi = TW200_I[idx];
    fftTR[idx] = vr1 * wr - vi1 * wi; fftTI[idx] = vr1 * wi + vi1 * wr;
    idx += 25; wr = TW200_R[idx]; wi = TW200_I[idx];
    fftTR[idx] = vr2 * wr - vi2 * wi; fftTI[idx] = vr2 * wi + vi2 * wr;
    idx += 25; wr = TW200_R[idx]; wi = TW200_I[idx];
    fftTR[idx] = vr3 * wr - vi3 * wi; fftTI[idx] = vr3 * wi + vi3 * wr;
    idx += 25; wr = TW200_R[idx]; wi = TW200_I[idx];
    fftTR[idx] = vr4 * wr - vi4 * wi; fftTI[idx] = vr4 * wi + vi4 * wr;
    idx += 25; wr = TW200_R[idx]; wi = TW200_I[idx];
    fftTR[idx] = vr5 * wr - vi5 * wi; fftTI[idx] = vr5 * wi + vi5 * wr;
    idx += 25; wr = TW200_R[idx]; wi = TW200_I[idx];
    fftTR[idx] = vr6 * wr - vi6 * wi; fftTI[idx] = vr6 * wi + vi6 * wr;
    idx += 25; wr = TW200_R[idx]; wi = TW200_I[idx];
    fftTR[idx] = vr7 * wr - vi7 * wi; fftTI[idx] = vr7 * wi + vi7 * wr;
  }

  // Stage 2: 8 x 25-pt complex FFT (5 x 5 Cooley-Tukey)
  for (let k1 = 0; k1 < 8; k1++) {
    const base = k1 * 25;
    for (let b = 0; b < 5; b++) {
      const r0 = fftTR[base + b], i0 = fftTI[base + b];
      const r1 = fftTR[base + b + 5], i1 = fftTI[base + b + 5];
      const r2 = fftTR[base + b + 10], i2 = fftTI[base + b + 10];
      const r3 = fftTR[base + b + 15], i3 = fftTI[base + b + 15];
      const r4 = fftTR[base + b + 20], i4 = fftTI[base + b + 20];
      const s1r = r1 + r4, d1r = r1 - r4, s1i = i1 + i4, d1i = i1 - i4;
      const s2r = r2 + r3, d2r = r2 - r3, s2i = i2 + i3, d2i = i2 - i3;
      const t1r = r0 + C5_1 * s1r + C5_2 * s2r, t1i = i0 + C5_1 * s1i + C5_2 * s2i;
      const t2r = r0 + C5_2 * s1r + C5_1 * s2r, t2i = i0 + C5_2 * s1i + C5_1 * s2i;
      const u1r = S5_1 * d1r + S5_2 * d2r, u1i = S5_1 * d1i + S5_2 * d2i;
      const u2r = S5_2 * d1r - S5_1 * d2r, u2i = S5_2 * d1i - S5_1 * d2i;
      fftMidR[b] = r0 + s1r + s2r; fftMidI[b] = i0 + s1i + s2i;
      let y1r = t1r + u1i, y1i = t1i - u1r;
      let y2r = t2r + u2i, y2i = t2i - u2r;
      let y3r = t2r - u2i, y3i = t2i + u2r;
      let y4r = t1r - u1i, y4i = t1i + u1r;
      let wr = TW25_R[5 + b], wi = TW25_I[5 + b];
      fftMidR[5 + b] = y1r * wr - y1i * wi; fftMidI[5 + b] = y1r * wi + y1i * wr;
      wr = TW25_R[10 + b]; wi = TW25_I[10 + b];
      fftMidR[10 + b] = y2r * wr - y2i * wi; fftMidI[10 + b] = y2r * wi + y2i * wr;
      wr = TW25_R[15 + b]; wi = TW25_I[15 + b];
      fftMidR[15 + b] = y3r * wr - y3i * wi; fftMidI[15 + b] = y3r * wi + y3i * wr;
      wr = TW25_R[20 + b]; wi = TW25_I[20 + b];
      fftMidR[20 + b] = y4r * wr - y4i * wi; fftMidI[20 + b] = y4r * wi + y4i * wr;
    }
    for (let p = 0; p < 5; p++) {
      const m = p * 5;
      const r0 = fftMidR[m], i0 = fftMidI[m];
      const r1 = fftMidR[m + 1], i1 = fftMidI[m + 1];
      const r2 = fftMidR[m + 2], i2 = fftMidI[m + 2];
      const r3 = fftMidR[m + 3], i3 = fftMidI[m + 3];
      const r4 = fftMidR[m + 4], i4 = fftMidI[m + 4];
      const s1r = r1 + r4, d1r = r1 - r4, s1i = i1 + i4, d1i = i1 - i4;
      const s2r = r2 + r3, d2r = r2 - r3, s2i = i2 + i3, d2i = i2 - i3;
      const t1r = r0 + C5_1 * s1r + C5_2 * s2r, t1i = i0 + C5_1 * s1i + C5_2 * s2i;
      const t2r = r0 + C5_2 * s1r + C5_1 * s2r, t2i = i0 + C5_2 * s1i + C5_1 * s2i;
      const u1r = S5_1 * d1r + S5_2 * d2r, u1i = S5_1 * d1i + S5_2 * d2i;
      const u2r = S5_2 * d1r - S5_1 * d2r, u2i = S5_2 * d1i - S5_1 * d2i;
      const o0 = k1 + 8 * p;
      fftOR[o0] = r0 + s1r + s2r; fftOI[o0] = i0 + s1i + s2i;
      const o1 = o0 + 40;
      fftOR[o1] = t1r + u1i; fftOI[o1] = t1i - u1r;
      const o2 = o0 + 80;
      fftOR[o2] = t2r + u2i; fftOI[o2] = t2i - u2r;
      const o3 = o0 + 120;
      fftOR[o3] = t2r - u2i; fftOI[o3] = t2i + u2r;
      const o4 = o0 + 160;
      fftOR[o4] = t1r - u1i; fftOI[o4] = t1i + u1r;
    }
  }

  // Unpack Hermitian-symmetric power spectrum for bins 0..200
  const x0 = fftOR[0] + fftOI[0];
  const x200 = fftOR[0] - fftOI[0];
  power[0] = x0 * x0;
  power[HALF] = x200 * x200;
  for (let k = 1; k < HALF / 2; k++) {
    const j = HALF - k;
    const er = 0.5 * (fftOR[k] + fftOR[j]);
    const ei = 0.5 * (fftOI[k] - fftOI[j]);
    const or = 0.5 * (fftOI[k] + fftOI[j]);
    const oi = 0.5 * (fftOR[j] - fftOR[k]);
    const wr = UNPACK_R[k], wi = UNPACK_I[k];
    const tr = wr * or - wi * oi;
    const ti = wr * oi + wi * or;
    const rk = er + tr, ik = ei + ti;
    const rj = er - tr, ij = ei - ti;
    power[k] = rk * rk + ik * ik;
    power[j] = rj * rj + ij * ij;
  }
  power[HALF / 2] = fftOR[HALF / 2] * fftOR[HALF / 2] + fftOI[HALF / 2] * fftOI[HALF / 2];
}

export function whisperFeatures(audio) {
  // Reflect the head, pad the end with silence. A periodic Hann window,
  // no pre-emphasis and a single 80 dB log-power range for all bands.
  const out = new Float32Array(FRAMES * BAND_COUNT).fill(-10);
  const active = Math.min(FRAMES, Math.max(0, Math.ceil((audio.length + HALF) / HOP)));
  let peak = -10;
  for (let t = 0; t < active; t++) {
    const base = t * HOP - HALF;
    if (base >= 0 && base + FFT <= audio.length) {
      for (let i = 0; i < FFT; i++) fftX[i] = taper[i] * audio[base + i];
    } else {
      for (let i = 0; i < FFT; i++) {
        const index = Math.abs(base + i);
        fftX[i] = index < audio.length ? taper[i] * audio[index] : 0;
      }
    }
    fft400Power(fftX, fftPower);
    for (let b = 0; b < BAND_COUNT; b++) {
      const first = BAND_FIRST[b];
      const len = BAND_LEN[b];
      const off = BAND_OFFSET[b];
      let sum = 0;
      for (let j = 0; j < len; j++) sum += BAND_WEIGHTS[off + j] * fftPower[first + j];
      const value = Math.log10(sum > 1e-10 ? sum : 1e-10);
      if (value > peak) peak = value;
      out[b * FRAMES + t] = value;
    }
  }
  const floor = peak - 8;
  const tailValue = (Math.max(floor, -10) + 4) * 0.25;
  for (let b = 0; b < BAND_COUNT; b++) {
    const rowStart = b * FRAMES;
    for (let t = 0; t < active; t++) {
      const v = out[rowStart + t];
      out[rowStart + t] = ((v > floor ? v : floor) + 4) * 0.25;
    }
    if (active < FRAMES) out.fill(tailValue, rowStart + active, rowStart + FRAMES);
  }
  return out;
}

export function readVocabulary(buffer) {
  const tokens = [];
  for (let p = 0; p < buffer.length;) {
    const size = buffer[p++];
    tokens.push(buffer.subarray(p, p + size));
    p += size;
  }
  if (tokens.length !== 50257) throw new Error('Invalid vocabulary');
  return tokens;
}

function maximum(row, start, end) {
  let best = start;
  for (let i = start + 1; i < end; i++) if (row[i] > row[best]) best = i;
  return best;
}

function logProbability(row, index) {
  const peak = row[maximum(row, 0, row.length)];
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += Math.exp(row[i] - peak);
  return row[index] - peak - Math.log(sum);
}

// Suppress runaway loops on music or noise, without dropping ordinary
// repetitions and stutters. Keep one copy of a repeated long phrase.
function loopSize(ids) {
  for (let n = 1; n <= 24; n++) {
    const reach = Math.max(n * 2, 8);
    if (ids.length < n + reach) continue;
    let i = ids.length - 1;
    while (i >= ids.length - reach && ids[i] === ids[i - n]) i--;
    if (i < ids.length - reach) return reach;
  }
  return 0;
}

// Cross-attention distributions come from the same decoding pass as
// the words. Keep only the trained alignment heads and the actual audio.
function attention(out, heads, length) {
  return heads.map(([layer, head]) => {
    const tensor = out['cross_attentions.' + layer];
    const offset = ((head + 1) * tensor.dims[2] - 1) * STEPS;
    return tensor.data.slice(offset, offset + length);
  });
}

// 16-comparator sorting network for 7 elements; returns median (index 3).
function median7(a, b, c, d, e, f, g) {
  let t;
  if (a > g) { t = a; a = g; g = t; }
  if (c > d) { t = c; c = d; d = t; }
  if (e > f) { t = e; e = f; f = t; }
  if (a > c) { t = a; a = c; c = t; }
  if (b > e) { t = b; b = e; e = t; }
  if (d > g) { t = d; d = g; g = t; }
  if (a > b) { t = a; a = b; b = t; }
  if (c > f) { t = c; c = f; f = t; }
  if (d > e) { t = d; d = e; e = t; }
  if (b > c) { t = b; b = c; c = t; }
  if (e > g) { t = e; e = g; g = t; }
  if (c > d) { t = c; c = d; d = t; }
  if (e > f) { t = e; e = f; f = t; }
  if (b > c) { t = b; b = c; c = t; }
  if (d > e) { t = d; d = e; e = t; }
  if (f > g) { t = f; f = g; g = t; }
  return d;
}

/** Normalize across tokens for each head, remove isolated peaks with
 * a 7-frame median and find the monotone path by dynamic time warping. */
export function alignTokens(rows) {
  if (!rows?.length || !rows[0]?.length || !rows[0][0]?.length) return new Float64Array(0);
  const n = rows.length, heads = rows[0].length, m = rows[0][0].length;
  const total = n * m;
  const scores = new Float32Array(total);
  const norm = new Float32Array(total);
  const lastM = m - 1;
  for (let h = 0; h < heads; h++) {
    for (let j = 0; j < m; j++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += rows[i][h][j];
      const mean = sum / n;
      let variance = 0;
      for (let i = 0; i < n; i++) {
        const d = rows[i][h][j] - mean;
        variance += d * d;
      }
      variance /= n;
      const scale = 1 / Math.sqrt(Math.max(1e-14, variance));
      for (let i = 0; i < n; i++) norm[i * m + j] = (rows[i][h][j] - mean) * scale;
    }
    for (let i = 0; i < n; i++) {
      const rowOff = i * m;
      for (let j = 0; j < m; j++) {
        if (j >= 3 && j + 3 < m) {
          scores[rowOff + j] += median7(
            norm[rowOff + j - 3], norm[rowOff + j - 2], norm[rowOff + j - 1],
            norm[rowOff + j],
            norm[rowOff + j + 1], norm[rowOff + j + 2], norm[rowOff + j + 3]
          );
        } else {
          scores[rowOff + j] += median7(
            norm[rowOff + (j > 3 ? j - 3 : 0)],
            norm[rowOff + (j > 2 ? j - 2 : 0)],
            norm[rowOff + (j > 1 ? j - 1 : 0)],
            norm[rowOff + j],
            norm[rowOff + (j + 1 < m ? j + 1 : lastM)],
            norm[rowOff + (j + 2 < m ? j + 2 : lastM)],
            norm[rowOff + (j + 3 < m ? j + 3 : lastM)]
          );
        }
      }
    }
  }
  const path = new Uint8Array(total);
  for (let j = 1; j < m; j++) {
    scores[j] += scores[j - 1];
    path[j] = 1;
  }
  for (let i = 1; i < n; i++) {
    const rowOff = i * m;
    scores[rowOff] += scores[rowOff - m];
    path[rowOff] = 2;
    for (let j = 1; j < m; j++) {
      const k = rowOff + j;
      const left = scores[k - 1];
      const up = scores[k - m];
      const diag = scores[k - m - 1];
      if (diag >= left && diag >= up) {
        scores[k] += diag;
        path[k] = 3;
      } else if (left >= up) {
        scores[k] += left;
        path[k] = 1;
      } else {
        scores[k] += up;
        path[k] = 2;
      }
    }
  }
  const times = new Float64Array(n);
  for (let i = n - 1, j = lastM; i || j;) {
    const step = path[i * m + j];
    if (step & 2) times[i--] = j * 0.02;
    if (step & 1) j--;
  }
  return times;
}

export function decodeWords(tokens, ids, times, language) {
  if (!ids?.length || !times?.length) return [];
  const decoder = new TextDecoder();
  const pieces = [];
  let from = 0;
  const maxTime = times[times.length - 1];
  for (let i = 0; i < ids.length; i++) {
    const token = tokens[ids[i]];
    if (!token) continue;
    // A length limit or loop guard may stop between two bytes of a
    // character. Discard an unfinished suffix instead of emitting U+FFFD.
    const text = decoder.decode(token, { stream: true });
    if (!text) continue;
    const start = times[from] ?? maxTime;
    const end = times[i + 1] ?? maxTime;
    pieces.push({ text, start, end: Math.max(start, end) });
    from = i + 1;
  }
  return timedWords(pieces, language);
}

export async function recognizeWhisper(model, audio, requested) {
  const { encoder, decoder, config, tokens } = model;
  const frames = Math.min(STEPS, Math.ceil(audio.length / (HOP * 2)));
  const input = new ort.Tensor('float32', whisperFeatures(audio), [1, bands.length, FRAMES]);
  let encOut;
  try {
    encOut = await encoder.run({ input_features: input });
  } finally {
    disposeTensor(input);
  }
  const { last_hidden_state } = encOut;
  disposeOutputs(encOut, [last_hidden_state]);
  const feed = { encoder_hidden_states: last_hidden_state };
  const keys = decoder.inputNames.filter(k => k.startsWith('past_key_values.'));
  try {
    feed.use_cache_branch = new ort.Tensor('bool', Uint8Array.of(0), [1]);
    for (const key of keys) feed[key] = new ort.Tensor('float32', new Float32Array(0), [1, 8, 0, 64]);

    // On subsequent calls use the original encoder keys and update only
    // the decoder cache. Each call then has just one new token to process.
    async function next(sequence) {
      const inputIds = new ort.Tensor('int64', BigInt64Array.from(sequence, BigInt), [1, sequence.length]);
      feed.input_ids = inputIds;
      let out;
      try {
        out = await decoder.run(feed);
      } finally {
        delete feed.input_ids;
        disposeTensor(inputIds);
      }
      const isCached = Boolean(feed.use_cache_branch.data[0]);
      const stale = new Set();
      for (const key of keys) {
        if (!isCached || key.includes('.decoder.')) {
          const prev = feed[key];
          const present = out[key.replace('past_key_values.', 'present.')];
          feed[key] = present;
          if (prev && prev !== present) stale.add(prev);
        }
      }
      for (const live of Object.values(feed)) stale.delete(live);
      for (const tensor of stale) disposeTensor(tensor);
      feed.use_cache_branch.data[0] = 1;
      return out;
    }

    const firstOut = await next([config.decoder_start_token_id]);
    let languageId, language, silence;
    const languages = config.lang_to_id;
    try {
      const first = firstOut.logits.data;
      languageId = requested === 'auto'
        ? maximum(first, config.decoder_start_token_id + 1, config.decoder_start_token_id + 1 + Object.keys(languages).length)
        : languages['<|' + requested + '|>'];
      if (!languageId) throw new Error('Unknown language');
      language = Object.keys(languages).find(k => languages[k] === languageId).slice(2, -2);
      silence = Math.exp(logProbability(first, config.no_timestamps_token_id - 1));
    } finally {
      disposeOutputs(firstOut, Object.values(feed));
    }
    let prompt = [languageId, config.task_to_id.transcribe, config.no_timestamps_token_id];
    const ids = [], rows = [];
    let confidence = 0;
    const limit = Math.min(config.max_length - 5, Math.ceil(12 + audio.length / 800));
    for (let i = 0; i <= limit; i++) {
      const out = await next(prompt);
      let token;
      try {
        rows.push(attention(out, config.alignment_heads, frames));
        const logits = out.logits.data.subarray((prompt.length - 1) * out.logits.dims[2], prompt.length * out.logits.dims[2])
          .subarray(0, config.eos_token_id + 1);
        for (const id of config.suppress_tokens) if (id < logits.length) logits[id] = -Infinity;
        if (!i) for (const id of config.begin_suppress_tokens) logits[id] = -Infinity;
        token = maximum(logits, 0, logits.length);
        if (token === config.eos_token_id || i === limit) break;
        ids.push(token);
        confidence += logProbability(logits, token);
      } finally {
        disposeOutputs(out, Object.values(feed));
      }
      const loop = loopSize(ids);
      if (loop) {
        ids.length -= loop;
        rows.length = ids.length + 1;
        break;
      }
      prompt = [token];
    }
    if (!ids.length || (silence > 0.6 && confidence / ids.length < -1)) return { language, words: [] };
    return { language, words: decodeWords(tokens, ids, alignTokens(rows), language) };
  } finally {
    disposeOutputs(feed);
  }
}
