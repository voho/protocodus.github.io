/**
 * Podcare DSP — Mastering, Loudness Metering (ITU-R BS.1770-4 / EBU R128),
 * True-Peak Limiting, Bookend Assembly, Lossless Encoders (WAV / FLAC), and Delivery QC.
 *
 * Zero-build ES module. Pure JS, no external dependencies, no WASM/COOP/COEP.
 */

import {
  normalizeConfig,
  dbToLin,
  linToDb,
  compRatio,
  compThreshold,
  effExciterAmount,
  butterworthSos,
  sosfilt,
  sosfiltfilt,
  crossfadeConcat,
  resampleAudio,
  percentile,
} from './core.js';
import { encodeMp3Mono } from '../vendor/mp3-encoder.js';

const DUAL_MONO_DB = 10.0 * Math.log10(2.0);
const HEADROOM_LIN = 10.0 ** (-1.0 / 20.0); // -1 dBFS
const LUFS_TOLERANCE = 1.0;
const TP_TOLERANCE = 0.1;
const COMP_REFERENCE_LUFS = -17.0;
const EXC_AIR_ENOUGH_DB = -8.0;
const EXC_AIR_DULL_DB = -14.0;
const LOUDNESS_PASSES = 4;
const LOUDNESS_EXACT_LU = 0.05;
const BOOKEND_XF_S = 0.1;
const MEASURE_MIN_S = 4.0;

// ITU-R BS.1770-4 exact K-weighting biquad coefficients at 48 kHz.
// Stage 1: pre-filter high shelf. Stage 2: RLB weighting high-pass.
const BS1770_48K_SOS = [
  [
    1.53512485958697,
    -2.69169618940638,
    1.19839281085285,
    1.0,
    -1.69065929318241,
    0.73248077421585,
  ],
  [
    1.0,
    -2.0,
    1.0,
    1.0,
    -1.99004745483398,
    0.99007225036621,
  ],
];

// ---------------------------------------------------------------------------
// 4x Polyphase Kaiser-windowed sinc interpolator for True Peak (dBTP)
// ---------------------------------------------------------------------------

function besselI0(x) {
  let sum = 1.0;
  let term = 1.0;
  const xHalf = x * 0.5;
  for (let k = 1; k <= 25; k++) {
    term *= (xHalf / k) * (xHalf / k);
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

const TP_OVERSAMPLE = 4;
const TP_TAPS_PER_PHASE = 16; // 64-tap total filter -> >65 dB stopband rejection
const TP_HALF = TP_TAPS_PER_PHASE / 2;

function buildTruePeakPolyphase() {
  const beta = 6.5;
  const i0Beta = besselI0(beta);
  const cutoff = 0.92; // fraction of Nyquist; preserves passband up to ~20 kHz @ 44.1/48
  const phases = [];
  const l1Norms = new Float64Array(TP_OVERSAMPLE);

  for (let p = 0; p < TP_OVERSAMPLE; p++) {
    const h = new Float64Array(TP_TAPS_PER_PHASE);
    if (p === 0) {
      // Exact identity phase aligns with integer sample index (TP_HALF - 1)
      h[TP_HALF - 1] = 1.0;
      phases.push(h);
      l1Norms[0] = 1.0;
      continue;
    }
    const frac = p / TP_OVERSAMPLE;
    let sum = 0.0;
    for (let k = 0; k < TP_TAPS_PER_PHASE; k++) {
      // Center symmetric around sample index (TP_HALF - 1) + frac
      const t = (k - (TP_HALF - 1)) - frac;
      const winPos = (k + 0.5 - frac) / TP_TAPS_PER_PHASE; // [0..1] approx
      const u = 2.0 * winPos - 1.0;
      const w = Math.abs(u) <= 1.0 ? besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) / i0Beta : 0.0;
      const sincArg = t * cutoff;
      const sinc = Math.abs(sincArg) < 1e-12 ? 1.0 : Math.sin(Math.PI * sincArg) / (Math.PI * sincArg);
      h[k] = sinc * w;
      sum += h[k];
    }
    let l1 = 0.0;
    for (let k = 0; k < TP_TAPS_PER_PHASE; k++) {
      h[k] /= sum; // exact 0.0 dB DC gain per phase
      l1 += Math.abs(h[k]);
    }
    phases.push(h);
    l1Norms[p] = l1;
  }
  return { phases, l1Norms };
}

const TP_FILTER = buildTruePeakPolyphase();

/**
 * Measure 4x polyphase interpolated peak amplitude (linear) of `audio`.
 * Uses exact branch-and-bound pruning for speed without changing the result.
 */
function measureTruePeakLin(audio) {
  const n = audio.length;
  if (n === 0) return 0.0;

  let maxPeak = 0.0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(audio[i]);
    if (a > maxPeak) maxPeak = a;
  }
  if (maxPeak === 0.0 || !Number.isFinite(maxPeak)) return maxPeak;

  const { phases, l1Norms } = TP_FILTER;
  const maxL1 = Math.max(l1Norms[1], l1Norms[2], l1Norms[3]);
  const centerOff = TP_HALF - 1;

  for (let i = 0; i < n; i++) {
    // Fast lower-bound prune: local window max * maxL1 <= maxPeak => cannot beat maxPeak
    let localMax = 0.0;
    const j0 = Math.max(0, i - centerOff);
    const j1 = Math.min(n - 1, i - centerOff + TP_TAPS_PER_PHASE - 1);
    for (let j = j0; j <= j1; j++) {
      const a = Math.abs(audio[j]);
      if (a > localMax) localMax = a;
    }
    if (localMax * maxL1 <= maxPeak) continue;

    for (let p = 1; p < TP_OVERSAMPLE; p++) {
      if (localMax * l1Norms[p] <= maxPeak) continue;
      const h = phases[p];
      let acc = 0.0;
      const base = i - centerOff;
      for (let k = 0; k < TP_TAPS_PER_PHASE; k++) {
        const idx = base + k;
        if (idx >= 0 && idx < n) {
          acc += h[k] * audio[idx];
        }
      }
      const ap = Math.abs(acc);
      if (ap > maxPeak) maxPeak = ap;
    }
  }
  return maxPeak;
}

/**
 * Compute per-sample 4x interpolated peak envelope for the brickwall limiter.
 */
function computeTruePeakEnvelope(audio) {
  const n = audio.length;
  const env = new Float32Array(n);
  if (n === 0) return env;

  const { phases } = TP_FILTER;
  const h1 = phases[1];
  const h2 = phases[2];
  const h3 = phases[3];
  const centerOff = TP_HALF - 1;

  for (let i = 0; i < n; i++) {
    let pk = Math.abs(audio[i]);
    const base = i - centerOff;
    if (base >= 0 && base + TP_TAPS_PER_PHASE <= n) {
      let a1 = 0.0;
      let a2 = 0.0;
      let a3 = 0.0;
      for (let k = 0; k < TP_TAPS_PER_PHASE; k++) {
        const s = audio[base + k];
        a1 += h1[k] * s;
        a2 += h2[k] * s;
        a3 += h3[k] * s;
      }
      const p1 = Math.abs(a1);
      const p2 = Math.abs(a2);
      const p3 = Math.abs(a3);
      if (p1 > pk) pk = p1;
      if (p2 > pk) pk = p2;
      if (p3 > pk) pk = p3;
    } else {
      let a1 = 0.0;
      let a2 = 0.0;
      let a3 = 0.0;
      for (let k = 0; k < TP_TAPS_PER_PHASE; k++) {
        const idx = base + k;
        if (idx >= 0 && idx < n) {
          const s = audio[idx];
          a1 += h1[k] * s;
          a2 += h2[k] * s;
          a3 += h3[k] * s;
        }
      }
      const p1 = Math.abs(a1);
      const p2 = Math.abs(a2);
      const p3 = Math.abs(a3);
      if (p1 > pk) pk = p1;
      if (p2 > pk) pk = p2;
      if (p3 > pk) pk = p3;
    }
    env[i] = pk;
  }
  return env;
}

// ---------------------------------------------------------------------------
// ITU-R BS.1770-4 / EBU R128 Loudness Measurement
// ---------------------------------------------------------------------------

/**
 * Measure mono ITU-R BS.1770-4 integrated loudness, dual-mono playback loudness,
 * 4x oversampled True Peak (dBTP), and EBU Tech 3342 short-term LRA.
 */
export function measureLoudness(audio, sr, withTruePeak = true) {
  if (!audio || audio.length === 0 || !(sr > 0)) {
    return {
      lufs: -Infinity,
      lufsDualMono: -Infinity,
      truePeakDb: -Infinity,
      lra: 0,
      threshold: -Infinity,
      finite: false,
    };
  }

  // Measure 4x true peak at the signal's actual sample rate
  const tpLin = withTruePeak ? measureTruePeakLin(audio) : 0.0;
  const truePeakDb = tpLin > 0 && Number.isFinite(tpLin) ? 20.0 * Math.log10(tpLin) : -Infinity;

  // Always apply exact 48 kHz K-weighting coefficients
  const x48 = sr === 48000 ? audio : resampleAudio(audio, sr, 48000);
  const weighted = sosfilt(BS1770_48K_SOS, x48);

  const subLen = 4800; // 100 ms @ 48 kHz
  const blockSubs = 4; // 400 ms gating block
  const stSubs = 30;   // 3.0 s short-term LRA block
  const nSubs = Math.floor(weighted.length / subLen);

  // Sum squares per 100 ms sub-block to avoid floating-point cancellation
  let blockMs = [];
  if (nSubs >= blockSubs) {
    const subSumSq = new Float64Array(nSubs);
    for (let s = 0; s < nSubs; s++) {
      let acc = 0.0;
      const start = s * subLen;
      for (let i = start; i < start + subLen; i++) {
        const v = weighted[i];
        acc += v * v;
      }
      subSumSq[s] = acc;
    }

    const blockLen = blockSubs * subLen;
    for (let s = 0; s <= nSubs - blockSubs; s++) {
      const e = subSumSq[s] + subSumSq[s + 1] + subSumSq[s + 2] + subSumSq[s + 3];
      blockMs.push(e / blockLen);
    }

    // Integrated loudness gating: -70 LUFS absolute, -10 LU relative
    const absGate = [];
    for (let i = 0; i < blockMs.length; i++) {
      const z = blockMs[i];
      if (z > 0) {
        const l = -0.691 + 10.0 * Math.log10(z);
        if (l > -70.0) absGate.push(z);
      }
    }
    if (absGate.length === 0) {
      return {
        lufs: -Infinity,
        lufsDualMono: -Infinity,
        truePeakDb,
        lra: 0,
        threshold: -Infinity,
        finite: false,
      };
    }

    let absMean = 0.0;
    for (let i = 0; i < absGate.length; i++) absMean += absGate[i];
    absMean /= absGate.length;
    const relThresh = -0.691 + 10.0 * Math.log10(absMean) - 10.0;

    let relSum = 0.0;
    let relCount = 0;
    for (let i = 0; i < absGate.length; i++) {
      const z = absGate[i];
      const l = -0.691 + 10.0 * Math.log10(z);
      if (l > relThresh) {
        relSum += z;
        relCount++;
      }
    }
    if (relCount === 0) {
      return {
        lufs: -Infinity,
        lufsDualMono: -Infinity,
        truePeakDb,
        lra: 0,
        threshold: relThresh,
        finite: false,
      };
    }

    const lufs = -0.691 + 10.0 * Math.log10(relSum / relCount);
    const lufsDualMono = lufs + DUAL_MONO_DB;

    // EBU Tech 3342 short-term LRA (3 s blocks, 100 ms hop, -70 abs / -20 rel)
    let lra = 0.0;
    if (nSubs >= stSubs) {
      const stLen = stSubs * subLen;
      let rolling = 0.0;
      for (let s = 0; s < stSubs; s++) rolling += subSumSq[s];
      const stAbs = [];
      for (let s = 0; s <= nSubs - stSubs; s++) {
        if (s > 0) rolling += subSumSq[s + stSubs - 1] - subSumSq[s - 1];
        const z = rolling / stLen;
        if (z > 0) {
          const l = -0.691 + 10.0 * Math.log10(z);
          if (l > -70.0) stAbs.push(z);
        }
      }
      if (stAbs.length > 0) {
        let stMean = 0.0;
        for (let i = 0; i < stAbs.length; i++) stMean += stAbs[i];
        stMean /= stAbs.length;
        const stRelThresh = -0.691 + 10.0 * Math.log10(stMean) - 20.0;
        const stGatedLufs = [];
        for (let i = 0; i < stAbs.length; i++) {
          const l = -0.691 + 10.0 * Math.log10(stAbs[i]);
          if (l > stRelThresh) stGatedLufs.push(l);
        }
        if (stGatedLufs.length >= 2) {
          const p10 = percentile(stGatedLufs, 10);
          const p95 = percentile(stGatedLufs, 95);
          lra = Math.max(0.0, p95 - p10);
        }
      }
    }

    const finite = Number.isFinite(lufs) && Number.isFinite(truePeakDb);
    return { lufs, lufsDualMono, truePeakDb, lra, threshold: relThresh, finite };
  }

  // Fallback for very short (<400 ms) signals: single block mean-square
  let acc = 0.0;
  for (let i = 0; i < weighted.length; i++) {
    const v = weighted[i];
    acc += v * v;
  }
  const z = acc / Math.max(1, weighted.length);
  const lufs = z > 0 ? -0.691 + 10.0 * Math.log10(z) : -Infinity;
  if (!Number.isFinite(lufs) || lufs <= -70.0) {
    return {
      lufs: -Infinity,
      lufsDualMono: -Infinity,
      truePeakDb,
      lra: 0,
      threshold: -Infinity,
      finite: false,
    };
  }
  return {
    lufs,
    lufsDualMono: lufs + DUAL_MONO_DB,
    truePeakDb,
    lra: 0,
    threshold: lufs - 10.0,
    finite: Number.isFinite(truePeakDb),
  };
}

// ---------------------------------------------------------------------------
// Compressor
// ---------------------------------------------------------------------------

function compressBand(band, sr, thresholdLin, ratio, attackMs, releaseMs, kneeDb) {
  const n = band.length;
  if (n === 0 || ratio <= 1.001) return new Float32Array(band);

  const thLin = Math.max(1e-6, Math.min(1.0, thresholdLin));
  const thDb = 20.0 * Math.log10(thLin);
  const halfKnee = kneeDb * 0.5;
  const kneeLowLin = dbToLin(thDb - halfKnee);
  const slope = 1.0 / ratio - 1.0;

  const aAtt = Math.exp(-1.0 / Math.max(1.0, attackMs * 0.001 * sr));
  const aRel = Math.exp(-1.0 / Math.max(1.0, releaseMs * 0.001 * sr));
  const oneMinusAtt = 1.0 - aAtt;
  const oneMinusRel = 1.0 - aRel;

  const out = new Float32Array(n);
  let env = 0.0;

  for (let i = 0; i < n; i++) {
    const x = band[i];
    const ax = Math.abs(x);
    if (ax > env) {
      env = aAtt * env + oneMinusAtt * ax;
    } else {
      env = aRel * env + oneMinusRel * ax;
    }

    if (env <= kneeLowLin) {
      out[i] = x;
      continue;
    }

    const envDb = 20.0 * Math.log10(env + 1e-12);
    const diff = envDb - thDb;
    let gainDb;
    if (2.0 * diff <= -kneeDb) {
      gainDb = 0.0;
    } else if (2.0 * diff < kneeDb) {
      const t = diff + halfKnee;
      gainDb = (slope * t * t) / (2.0 * kneeDb);
    } else {
      gainDb = slope * diff;
    }
    out[i] = x * Math.pow(10.0, gainDb / 20.0);
  }
  return out;
}

/**
 * One compressor over the whole voice. Split into lows, mids and highs it changed the tone
 * of clean speech and evened the level out less. `level` moves the threshold, which is set
 * for a programme at COMP_REFERENCE_LUFS, along with the loudness that actually came in.
 */
export function compress(audio, sr, cfg, level = 1.0) {
  const c = normalizeConfig(cfg);
  return compressBand(audio || new Float32Array(0), sr, compThreshold(c) * level, compRatio(c), 10, 200, 4.0);
}

// ---------------------------------------------------------------------------
// Harmonic Air Exciter
// ---------------------------------------------------------------------------

/**
 * How much air the voice has: the level from 6 to 12 kHz against the level from 1 to 4 kHz, in dB.
 */
function airDb(audio, sr) {
  const energy = (lo, hi) => {
    const band = sosfilt(butterworthSos(2, [lo, Math.min(hi, sr * 0.46)], 'bandpass', sr), audio);
    let e = 0.0;
    for (let i = 0; i < band.length; i++) e += band[i] * band[i];
    return e;
  };
  return 10.0 * Math.log10((energy(6000, 12000) + 1e-20) / (energy(1000, 4000) + 1e-20));
}

/**
 * Harmonic presence ("air") exciter:
 * 4 kHz HPF -> soft odd + subtle 2nd harmonic generator -> 4–16 kHz BPF -> wet blend.
 * Calibrated so amount=0.8, drive=4.0 lifts >6 kHz presence by ~+2 to +3 dB on a dull voice.
 * A voice that has its air gets none added: on clean speech the harmonics only cost quality.
 * `level` is the programme's loudness against COMP_REFERENCE_LUFS, so that a quiet programme
 * is driven like a loud one.
 */
export function applyExciter(audio, sr, cfg, level = 1.0) {
  const c = normalizeConfig(cfg);
  const drive = (Number.isFinite(c.exciterDrive) ? Math.max(0.1, Math.min(10.0, c.exciterDrive)) : 4.0) / level;

  if (!audio || audio.length === 0 || effExciterAmount(c) <= 0 || sr < 16000) {
    return new Float32Array(audio || 0);
  }
  const missing = (EXC_AIR_ENOUGH_DB - airDb(audio, sr)) / (EXC_AIR_ENOUGH_DB - EXC_AIR_DULL_DB);
  const amount = effExciterAmount(c) * Math.max(0.0, Math.min(1.0, missing));
  if (amount <= 0) return new Float32Array(audio);

  // Zero-phase filters prevent ~180° phase cancellation against the dry band near 4–6 kHz.
  const hpSos = butterworthSos(2, 4000, 'highpass', sr);
  const hp = sosfiltfilt(hpSos, audio);

  const n = audio.length;
  const harm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = hp[i];
    // Odd harmonic soft saturation (tanh(drive*x)) + subtle 2nd harmonic (x^2 soft-normalized).
    // The subsequent BPF strips any DC introduced by the even term.
    const odd = Math.tanh(drive * x);
    const even = 0.25 * (x * x) / (Math.abs(x) + 0.08 * level);
    harm[i] = odd + even;
  }

  const hiEdge = Math.min(16000, sr * 0.46);
  const bpSos = butterworthSos(2, [4000, hiEdge], 'bandpass', sr);
  const wet = sosfiltfilt(bpSos, harm);

  // Calibrated so amount=0.8, drive=4.0 adds ~+2.0..+3.0 dB air across 5–12 kHz without harshness.
  const wetGain = 0.14 * amount * level;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = audio[i] + wetGain * wet[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// 5 ms Lookahead Brickwall True-Peak Limiter
// ---------------------------------------------------------------------------

/**
 * 5 ms lookahead brickwall true-peak limiter with 4x oversampled peak envelope,
 * smooth 5 ms attack ramp (guaranteed zero overshoot via sliding-min + boxcar),
 * and 50 ms exponential release.
 */
export function applyTruePeakLimiter(audio, sr, ceilingDb, pk = computeTruePeakEnvelope(audio)) {
  const n = audio ? audio.length : 0;
  if (n === 0) return new Float32Array(0);
  if (!Number.isFinite(ceilingDb)) return new Float32Array(audio);

  const ceil = dbToLin(ceilingDb);
  // Compute 4x oversampled peak envelope; reserve tiny 0.05 dB guard so gain modulation
  // transitions never allow inter-sample ripple to poke above ceilingDb.
  const targetCeil = ceil * dbToLin(-0.05);

  let needsLimit = false;
  for (let i = 0; i < n; i++) {
    if (pk[i] > targetCeil) {
      needsLimit = true;
      break;
    }
  }
  if (!needsLimit) {
    return new Float32Array(audio);
  }

  const rawG = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rawG[i] = pk[i] > targetCeil ? targetCeil / pk[i] : 1.0;
  }

  const lookahead = Math.max(1, Math.round(0.005 * sr)); // 5 ms attack / lookahead
  const winLen = lookahead + 1;

  // Step 1: Sliding-window minimum over [i, min(n-1, i+lookahead)] using monotonic deque
  const minG = new Float64Array(n);
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let right = -1;

  for (let i = 0; i < n; i++) {
    const targetRight = Math.min(n - 1, i + lookahead);
    while (right < targetRight) {
      right++;
      const val = rawG[right];
      while (tail > head && rawG[deque[tail - 1]] >= val) {
        tail--;
      }
      deque[tail++] = right;
    }
    while (head < tail && deque[head] < i) {
      head++;
    }
    minG[i] = rawG[deque[head]];
  }

  // Step 2: Boxcar average over [max(0, i-lookahead), i].
  // Because every j in [i-L, i] has i in [j, j+L], minG[j] <= rawG[i] for all j,
  // guaranteeing avgG[i] <= rawG[i] with a smooth linear attack ramp!
  const aRel = Math.exp(-1.0 / Math.max(1.0, 0.050 * sr)); // 50 ms release
  const oneMinusRel = 1.0 - aRel;

  const out = new Float32Array(n);
  let sum = 0.0;
  let prevG = 1.0;

  for (let i = 0; i < n; i++) {
    sum += minG[i];
    if (i >= winLen) {
      sum -= minG[i - winLen];
    }
    const denom = i < winLen ? i + 1 : winLen;
    let avgG = sum / denom;
    if (avgG > rawG[i]) avgG = rawG[i];

    // Follow reductions immediately (already ramped over 5 ms), release smoothly (50 ms)
    const g = avgG < prevG ? avgG : aRel * prevG + oneMinusRel * avgG;
    prevG = g;
    out[i] = audio[i] * g;
  }

  // Final safety check on true peak in case rapid gain curvature added >0.05 dB ISP
  const outTp = measureTruePeakLin(out);
  if (outTp > ceil && outTp > 0) {
    const trim = ceil / outTp;
    for (let i = 0; i < n; i++) out[i] *= trim;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bookend Assembly & Mastering Chain
// ---------------------------------------------------------------------------

function applyHeadroom(audio, logs) {
  let peak = 0.0;
  for (let i = 0; i < audio.length; i++) {
    const a = Math.abs(audio[i]);
    if (a > peak) peak = a;
  }
  if (peak > HEADROOM_LIN) {
    const scale = HEADROOM_LIN / peak;
    const out = new Float32Array(audio.length);
    for (let i = 0; i < audio.length; i++) out[i] = audio[i] * scale;
    logs.push(`headroom: peak ${linToDb(peak).toFixed(2)} dBFS -> -1.00 dBFS (${linToDb(scale).toFixed(1)} dB)`);
    return out;
  }
  return audio;
}

function measureBookend(audio, sr) {
  if (audio.length > 0 && audio.length < MEASURE_MIN_S * sr) {
    const reps = Math.ceil((MEASURE_MIN_S * sr) / audio.length);
    const tiled = new Float32Array(audio.length * reps);
    for (let r = 0; r < reps; r++) {
      tiled.set(audio, r * audio.length);
    }
    return measureLoudness(tiled, sr);
  }
  return measureLoudness(audio, sr);
}

function prepareBookend(audio, sr, cfg, name, targetLufs, logs) {
  const m = measureBookend(audio, sr);
  if (!m.finite) {
    logs.push(`${name}: silent/near-silent — kept as-is`);
    return audio;
  }
  const gainDb = Math.min(targetLufs - m.lufsDualMono, cfg.truePeakDb - m.truePeakDb);
  const gainLin = dbToLin(gainDb);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) out[i] = audio[i] * gainLin;
  logs.push(`${name}: ${m.lufsDualMono.toFixed(1)} -> ${(m.lufsDualMono + gainDb).toFixed(1)} LUFS (${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB)`);
  return out;
}

function assembleBookends(program, sr, cfg, intro, outro, logs) {
  if ((!intro || intro.length === 0) && (!outro || outro.length === 0)) {
    return { audio: program, joined: false, introS: 0 };
  }

  let targetLufs = cfg.lufs;
  if (!cfg.master) {
    const pm = measureLoudness(program, sr);
    if (pm.finite) {
      targetLufs = pm.lufsDualMono;
    } else {
      logs.push(`bookends: raw program silent — matching bookends to ${cfg.lufs.toFixed(1)} LUFS`);
    }
  }

  const xfFor = (b) => Math.min(Math.floor(BOOKEND_XF_S * sr), Math.max(2, Math.floor(b.length / 2)));
  let out = program;
  let xfIn = 0;
  let xfOut = 0;

  if (intro && intro.length > 0) {
    const prep = prepareBookend(intro, sr, cfg, 'intro', targetLufs, logs);
    xfIn = xfFor(prep);
    out = crossfadeConcat([prep, out], xfIn);
  }
  if (outro && outro.length > 0) {
    const prep = prepareBookend(outro, sr, cfg, 'outro', targetLufs, logs);
    xfOut = xfFor(prep);
    out = crossfadeConcat([out, prep], xfOut);
  }
  logs.push(`bookends: intro=${!!(intro && intro.length)} outro=${!!(outro && outro.length)} xfade=${Math.round((1000 * xfIn) / sr)}/${Math.round((1000 * xfOut) / sr)}ms`);
  return { audio: out, joined: true, introS: xfIn ? intro.length / sr - xfIn / sr : 0 };
}

/**
 * Full mastering stage: optional compressor, harmonic air exciter,
 * 2-pass linear EBU R128 loudness normalization, lookahead true-peak limiter,
 * and intro/outro bookend assembly.
 */
export function masterTrack(track, cfg, { intro = null, outro = null, onProgress, checkAbort } = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const ceilingDb = c.truePeakDb - c.tpLimiterMarginDb;
  const logs = [];

  let effIntro = intro;
  let effOutro = outro;
  if (c.nocut && (effIntro || effOutro)) {
    logs.push('intro/outro ignored (nocut keeps original timeline)');
    effIntro = null;
    effOutro = null;
  }

  const inputAudio = track.audio instanceof Float32Array ? track.audio : new Float32Array(track.audio || 0);
  checkAbort?.();

  if (!c.master) {
    onProgress?.(0.3);
    const { audio: assembled, joined, introS } = assembleBookends(inputAudio, sr, c, effIntro, effOutro, logs);
    let out = assembled;
    if (joined) {
      checkAbort?.();
      out = applyTruePeakLimiter(out, sr, ceilingDb);
      logs.push(`bookend limiter ceiling=${ceilingDb.toFixed(1)} dBTP`);
    }
    out = applyHeadroom(out, logs);
    onProgress?.(1.0);
    return {
      audio: out,
      log: logs.length ? logs.join(' · ') : 'raw mix (unmastered)',
      metrics: { mastered: false, joined, introS },
    };
  }

  let audio = inputAudio;

  // Steps 1 and 2 are set for a programme at the usual loudness; a quieter or louder one moves them along.
  const inputLufs = measureLoudness(audio, sr, false).lufsDualMono;
  const level = Number.isFinite(inputLufs) ? dbToLin(inputLufs - COMP_REFERENCE_LUFS) : 1.0;

  // Step 1: compression
  if (c.compress && c.s > 0 && compRatio(c) > 1.001) {
    onProgress?.(0.15);
    audio = compress(audio, sr, c, level);
    logs.push(`comp ${compRatio(c).toFixed(1)}:1@${compThreshold(c).toFixed(2)}`);
    checkAbort?.();
  }

  // Step 2: Harmonic air exciter
  if (c.exciter && c.s > 0 && effExciterAmount(c) > 0) {
    onProgress?.(0.35);
    const before = audio;
    audio = applyExciter(audio, sr, c, level);
    logs.push(audio.some((v, i) => v !== before[i]) ? `exciter up to ${effExciterAmount(c).toFixed(2)} drive=${c.exciterDrive.toFixed(1)}` : 'exciter idle: the voice has its air');
    checkAbort?.();
  }

  // Step 3: Pass 1 BS.1770-4 loudness measurement
  onProgress?.(0.5);
  const measured = measureLoudness(audio, sr);
  checkAbort?.();

  if (!measured.finite) {
    logs.push('program silent/near-silent — skipped loudnorm');
    const { audio: assembled, joined, introS } = assembleBookends(audio, sr, c, effIntro, effOutro, logs);
    let out = assembled;
    if (joined) {
      out = applyTruePeakLimiter(out, sr, ceilingDb);
    }
    onProgress?.(1.0);
    return {
      audio: out,
      log: logs.join(' · '),
      metrics: { mastered: true, silent: true, joined, introS },
    };
  }

  // Step 4: gain to the target, then the true-peak limiter. The limiter takes a little loudness
  // away again, so the gain is corrected and the limiter run afresh until the result is on
  // target. Where more gain no longer helps, because the peaks are all that is left to raise,
  // the closest result stays.
  onProgress?.(0.7);
  let gainDb = c.lufs - measured.lufsDualMono;
  let mastered = null;
  let offBy = Infinity;
  const peaks = computeTruePeakEnvelope(audio);
  for (let pass = 0, tryDb = gainDb; pass < LOUDNESS_PASSES; pass++) {
    // Limiting a louder copy is limiting this one under a lower ceiling: the peaks are found once.
    const tryLin = dbToLin(tryDb);
    const limited = applyTruePeakLimiter(audio, sr, ceilingDb - tryDb, peaks);
    for (let i = 0; i < limited.length; i++) limited[i] *= tryLin;
    checkAbort?.();
    const after = measureLoudness(limited, sr, false).lufsDualMono;
    const drift = Number.isFinite(after) ? c.lufs - after : 0.0;
    if (Math.abs(drift) >= offBy) break;
    mastered = limited;
    gainDb = tryDb;
    offBy = Math.abs(drift);
    if (offBy < LOUDNESS_EXACT_LU) break;
    tryDb += drift;
  }

  logs.push(
    `measured ${measured.lufsDualMono.toFixed(1)} -> ${c.lufs.toFixed(1)} LUFS dual-mono ` +
      `(${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB), limiter=${ceilingDb.toFixed(1)} dBTP`
  );

  // Step 6: Bookend assembly + safety limiter when joined
  onProgress?.(0.9);
  const { audio: assembled, joined, introS } = assembleBookends(mastered, sr, c, effIntro, effOutro, logs);
  let out = assembled;
  if (joined) {
    out = applyTruePeakLimiter(out, sr, ceilingDb);
  }
  onProgress?.(1.0);

  return {
    audio: out,
    log: logs.join(' · '),
    metrics: {
      mastered: true,
      joined,
      introS,
      inputLufsDualMono: measured.lufsDualMono,
      inputTruePeakDb: measured.truePeakDb,
      gainDb,
      ceilingDb,
    },
  };
}

// ---------------------------------------------------------------------------
// Delivery QC (exact port of podcare/qc.py)
// ---------------------------------------------------------------------------

/**
 * Verify loudness, true peak, and LRA of the final rendered audio buffer.
 */
export function verifyDelivery(audio, sr, cfg) {
  const c = normalizeConfig(cfg);
  const durationS = audio && sr > 0 ? audio.length / sr : 0.0;
  const m = measureLoudness(audio, sr);

  if (!m.finite) {
    return {
      lufs: -Infinity,
      lufsDualMono: -Infinity,
      truePeakDb: m.truePeakDb,
      lra: 0,
      targetLufs: c.lufs,
      targetTruePeakDb: c.truePeakDb,
      durationS,
      warnings: ['Program is silent or near-silent — loudness could not be measured'],
      ok: false,
      finite: false,
    };
  }

  const warnings = [];
  if (c.master) {
    const drift = m.lufsDualMono - c.lufs;
    if (Math.abs(drift) > LUFS_TOLERANCE) {
      warnings.push(
        `loudness ${drift >= 0 ? '+' : ''}${drift.toFixed(1)} LU off target ` +
          `(${m.lufsDualMono.toFixed(1)} vs ${c.lufs.toFixed(1)} LUFS dual-mono)`
      );
    }
    if (m.truePeakDb > c.truePeakDb + TP_TOLERANCE) {
      warnings.push(
        `true peak ${m.truePeakDb.toFixed(1)} dBTP exceeds the ${c.truePeakDb.toFixed(1)} dBTP ceiling`
      );
    }
  }
  if (m.lra > 15.0) {
    warnings.push(`loudness range ${m.lra.toFixed(1)} LU is wide — levels may feel uneven`);
  }

  return {
    lufs: m.lufs,
    lufsDualMono: m.lufsDualMono,
    truePeakDb: m.truePeakDb,
    lra: m.lra,
    targetLufs: c.lufs,
    targetTruePeakDb: c.truePeakDb,
    durationS,
    warnings,
    ok: warnings.length === 0,
    finite: true,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Triangular High-Pass Dither (matching ffmpeg triangular_hp)
// ---------------------------------------------------------------------------

function quantizePcm16TpdfHp(audio) {
  const n = audio.length;
  const pcm = new Int16Array(n);
  // Deterministic xorshift32 PRNG for reproducible output
  let state = 0x6d2b79f5;
  let prevR = 0.0;
  for (let i = 0; i < n; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const r = (state >>> 0) / 4294967296.0 - 0.5; // [-0.5, 0.5)
    const dither = r - prevR; // triangular HP in (-1, 1) LSB
    prevR = r;

    const s = Number.isFinite(audio[i]) ? audio[i] : 0.0;
    let q = Math.round(s * 32768.0 + dither);
    if (q < -32768) q = -32768;
    else if (q > 32767) q = 32767;
    pcm[i] = q;
  }
  return pcm;
}

// ---------------------------------------------------------------------------
// WAV Encoder (16-bit TPDF-HP, 24-bit PCM, 32-bit IEEE Float)
// ---------------------------------------------------------------------------

/**
 * Encode mono Float32Array to RIFF/WAVE bytes (16, 24, or 32-bit float).
 * Returns Uint8Array.
 */
export function encodeWav(audio, sr, bitDepth = 16) {
  if (bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) {
    throw new Error(`Unsupported WAV bit depth: ${bitDepth} (expected 16, 24, or 32)`);
  }
  const n = audio.length;
  const bytesPerSample = bitDepth / 8;
  const dataBytes = n * bytesPerSample;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);

  // RIFF header
  out.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, 36 + dataBytes, true);
  out.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"

  // fmt chunk
  out.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true); // IEEE float=3, PCM=1
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, bitDepth, true);

  // data chunk
  out.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataBytes, true);

  if (bitDepth === 16) {
    const pcm = quantizePcm16TpdfHp(audio);
    let off = 44;
    for (let i = 0; i < n; i++) {
      const v = pcm[i];
      out[off++] = v & 0xff;
      out[off++] = (v >> 8) & 0xff;
    }
  } else if (bitDepth === 24) {
    let off = 44;
    for (let i = 0; i < n; i++) {
      const s = Number.isFinite(audio[i]) ? Math.max(-1.0, Math.min(1.0, audio[i])) : 0.0;
      let q = Math.round(s * 8388607.0);
      if (q < -8388608) q = -8388608;
      else if (q > 8388607) q = 8388607;
      out[off++] = q & 0xff;
      out[off++] = (q >> 8) & 0xff;
      out[off++] = (q >> 16) & 0xff;
    }
  } else {
    let off = 44;
    for (let i = 0; i < n; i++) {
      const s = Number.isFinite(audio[i]) ? audio[i] : 0.0;
      view.setFloat32(off, s, true);
      off += 4;
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Pure-JS RFC 1321 MD5 (for FLAC STREAMINFO MD5 signature)
// ---------------------------------------------------------------------------

const MD5_K = new Uint32Array(64);
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
}

function md5Digest(bytes) {
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLen >>> 0, true);
  dv.setUint32(paddedLen - 4, Math.floor(bitLen / 4294967296) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = dv.getUint32(off + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const rot = MD5_S[i];
      const nextB = (B + ((sum << rot) | (sum >>> (32 - rot)))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = nextB;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return out;
}

// ---------------------------------------------------------------------------
// FLAC CRC-8 (0x07) and CRC-16 (0x8005)
// ---------------------------------------------------------------------------

const CRC8_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let b = 0; b < 8; b++) {
    c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  }
  CRC8_TABLE[i] = c;
}

const CRC16_TABLE = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i << 8;
  for (let b = 0; b < 8; b++) {
    c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
  }
  CRC16_TABLE[i] = c;
}

function crc8(bytes, start, end) {
  let c = 0;
  for (let i = start; i < end; i++) c = CRC8_TABLE[c ^ bytes[i]];
  return c;
}

function crc16(bytes, start, end) {
  let c = 0;
  for (let i = start; i < end; i++) c = ((c << 8) ^ CRC16_TABLE[((c >>> 8) ^ bytes[i]) & 0xff]) & 0xffff;
  return c;
}

// ---------------------------------------------------------------------------
// Pure-JS BitWriter for FLAC Frame Encoding
// ---------------------------------------------------------------------------

class BitWriter {
  constructor(initialCap = 4096) {
    this.buf = new Uint8Array(initialCap);
    this.byteLen = 0;
    this.acc = 0;
    this.bits = 0;
  }

  ensure(extraBytes) {
    if (this.byteLen + extraBytes <= this.buf.length) return;
    let newCap = this.buf.length * 2;
    while (newCap < this.byteLen + extraBytes) newCap *= 2;
    const next = new Uint8Array(newCap);
    next.set(this.buf.subarray(0, this.byteLen));
    this.buf = next;
  }

  writeByte(b) {
    this.ensure(1);
    this.buf[this.byteLen++] = b & 0xff;
  }

  writeBits(val, count) {
    // Write `count` bits (1 <= count <= 32) from MSB of lower `count` bits of val.
    let v = val;
    let remaining = count;
    while (remaining > 0) {
      const space = 8 - this.bits;
      const take = remaining < space ? remaining : space;
      const shift = remaining - take;
      const chunk = Math.floor(v / 2 ** shift) & ((1 << take) - 1);
      this.acc = (this.acc << take) | chunk;
      this.bits += take;
      remaining -= take;
      if (this.bits === 8) {
        this.ensure(1);
        this.buf[this.byteLen++] = this.acc;
        this.acc = 0;
        this.bits = 0;
      }
    }
  }

  writeSignedBits(val, count) {
    const mask = 2 ** count;
    const u = val < 0 ? mask + val : val;
    this.writeBits(u, count);
  }

  writeZeros(count) {
    let rem = count;
    if (this.bits > 0) {
      const take = Math.min(rem, 8 - this.bits);
      this.acc <<= take;
      this.bits += take;
      rem -= take;
      if (this.bits === 8) {
        this.writeByte(this.acc);
        this.acc = 0;
        this.bits = 0;
      }
    }
    while (rem >= 8) {
      this.writeByte(0);
      rem -= 8;
    }
    if (rem > 0) {
      this.acc = 0;
      this.bits = rem;
    }
  }

  writeRice(u, k) {
    const q = Math.floor(u / 2 ** k);
    this.writeZeros(q);
    this.writeBits(1, 1);
    if (k > 0) {
      this.writeBits(u & ((1 << k) - 1), k);
    }
  }

  alignToByte() {
    if (this.bits > 0) {
      this.acc <<= 8 - this.bits;
      this.writeByte(this.acc);
      this.acc = 0;
      this.bits = 0;
    }
  }

  writeUtf8Uint(n) {
    if (n <= 0x7f) {
      this.writeByte(n);
    } else if (n <= 0x7ff) {
      this.writeByte(0xc0 | (n >>> 6));
      this.writeByte(0x80 | (n & 0x3f));
    } else if (n <= 0xffff) {
      this.writeByte(0xe0 | (n >>> 12));
      this.writeByte(0x80 | ((n >>> 6) & 0x3f));
      this.writeByte(0x80 | (n & 0x3f));
    } else if (n <= 0x1fffff) {
      this.writeByte(0xf0 | (n >>> 18));
      this.writeByte(0x80 | ((n >>> 12) & 0x3f));
      this.writeByte(0x80 | ((n >>> 6) & 0x3f));
      this.writeByte(0x80 | (n & 0x3f));
    } else {
      const hi = Math.floor(n / 0x1000000);
      this.writeByte(0xf8 | (hi & 0x03));
      this.writeByte(0x80 | ((n >>> 18) & 0x3f));
      this.writeByte(0x80 | ((n >>> 12) & 0x3f));
      this.writeByte(0x80 | ((n >>> 6) & 0x3f));
      this.writeByte(0x80 | (n & 0x3f));
    }
  }

  toUint8Array() {
    return this.buf.subarray(0, this.byteLen);
  }
}

function flacSampleRateCode(sr) {
  switch (sr) {
    case 88200: return 1;
    case 176400: return 2;
    case 192000: return 3;
    case 8000: return 4;
    case 16000: return 5;
    case 22050: return 6;
    case 24000: return 7;
    case 32000: return 8;
    case 44100: return 9;
    case 48000: return 10;
    case 96000: return 11;
    default: return 0; // read from STREAMINFO
  }
}

function computeFixedResidual(pcm, start, n, order, out) {
  let absSum = 0.0;
  let maxU = 0;
  const count = n - order;
  for (let i = 0; i < count; i++) {
    const p = start + order + i;
    let r;
    if (order === 0) r = pcm[p];
    else if (order === 1) r = pcm[p] - pcm[p - 1];
    else if (order === 2) r = pcm[p] - 2 * pcm[p - 1] + pcm[p - 2];
    else if (order === 3) r = pcm[p] - 3 * pcm[p - 1] + 3 * pcm[p - 2] - pcm[p - 3];
    else r = pcm[p] - 4 * pcm[p - 1] + 6 * pcm[p - 2] - 4 * pcm[p - 3] + pcm[p - 4];

    const u = r >= 0 ? r * 2 : -r * 2 - 1;
    out[i] = u;
    absSum += u;
    if (u > maxU) maxU = u;
  }
  return { absSum, maxU, count };
}

function bestRiceParam(resU, start, count) {
  if (count === 0) return { k: 0, bits: 0 };
  let sum = 0.0;
  let maxU = 0;
  for (let i = 0; i < count; i++) {
    const u = resU[start + i];
    sum += u;
    if (u > maxU) maxU = u;
  }
  // Analytic starting estimate from mean mapped residual
  const mean = sum / count;
  let k0 = mean > 0.5 ? Math.round(Math.log2(mean * 0.69314718)) : 0;
  k0 = Math.max(0, Math.min(14, k0));

  let bestK = k0;
  let bestBits = Infinity;
  const lo = Math.max(0, k0 - 2);
  const hi = Math.min(14, k0 + 2);
  for (let k = lo; k <= hi; k++) {
    const scale = 2 ** k;
    let maxQ = 0;
    let bits = 4 + count * (1 + k);
    for (let i = 0; i < count; i++) {
      const q = Math.floor(resU[start + i] / scale);
      bits += q;
      if (q > maxQ) maxQ = q;
    }
    // Avoid pathological unary runs; fall back to verbatim if maxQ is huge
    if (maxQ <= 512 && bits < bestBits) {
      bestBits = bits;
      bestK = k;
    }
  }
  return { k: bestK, bits: bestBits };
}

/**
 * Encode mono Float32Array to spec-compliant 16-bit lossless FLAC (Uint8Array).
 * Includes exact STREAMINFO MD5 digest, fixed predictors 0–4 with Rice coding
 * (plus constant/verbatim fallbacks), CRC-8 frame headers and CRC-16 footers.
 */
export function encodeFlac16(audio, sr) {
  const nSamples = audio.length;
  const pcm = quantizePcm16TpdfHp(audio);

  // Exact little-endian signed 16-bit PCM byte representation for FLAC MD5 signature
  const pcmBytes = new Uint8Array(nSamples * 2);
  for (let i = 0; i < nSamples; i++) {
    const v = pcm[i];
    pcmBytes[i * 2] = v & 0xff;
    pcmBytes[i * 2 + 1] = (v >> 8) & 0xff;
  }
  const md5 = md5Digest(pcmBytes);

  const BLOCK_SIZE = 4096;
  const bw = new BitWriter(Math.max(256, nSamples + 128));

  // fLaC magic
  bw.writeByte(0x66); // 'f'
  bw.writeByte(0x4c); // 'L'
  bw.writeByte(0x61); // 'a'
  bw.writeByte(0x43); // 'C'

  // STREAMINFO metadata block (isLast=1, type=0, length=34)
  bw.writeByte(0x80);
  bw.writeByte(0x00);
  bw.writeByte(0x00);
  bw.writeByte(0x22);

  // min_blocksize, max_blocksize (16-bit each)
  const metaBlockSize = nSamples === 0 ? 16 : BLOCK_SIZE;
  bw.writeBits(metaBlockSize, 16);
  bw.writeBits(metaBlockSize, 16);
  // min_framesize, max_framesize (24-bit each, 0 = unknown)
  bw.writeBits(0, 24);
  bw.writeBits(0, 24);
  // sample_rate (20 bits), channels-1 (3 bits = 0 mono), bps-1 (5 bits = 15 -> 16-bit)
  bw.writeBits(sr, 20);
  bw.writeBits(0, 3);
  bw.writeBits(15, 5);
  // total_samples (36 bits)
  bw.writeBits(Math.floor(nSamples / 0x100000000) & 0x0f, 4);
  bw.writeBits(nSamples >>> 0, 32);
  // 16-byte MD5 signature
  for (let i = 0; i < 16; i++) bw.writeByte(md5[i]);

  const srCode = flacSampleRateCode(sr);
  const resBuf = new Float64Array(BLOCK_SIZE);
  const bestResBuf = new Float64Array(BLOCK_SIZE);
  let frameIndex = 0;

  for (let offset = 0; offset < nSamples; offset += BLOCK_SIZE) {
    const n = Math.min(BLOCK_SIZE, nSamples - offset);
    const frameStart = bw.byteLen;

    // Frame header: sync 14b (0x3FFE), reserved 1b (0), blocking 1b (0 = fixed)
    bw.writeBits(0x3ffe, 14);
    bw.writeBits(0, 1);
    bw.writeBits(0, 1);

    // Block size code (4 bits)
    let bsCode;
    if (n === 4096) bsCode = 12;
    else if (n <= 256) bsCode = 6; // 8-bit (n - 1) follows UTF-8 frame number
    else bsCode = 7;               // 16-bit (n - 1) follows UTF-8 frame number
    bw.writeBits(bsCode, 4);
    bw.writeBits(srCode, 4);
    bw.writeBits(0, 4); // channel assignment: mono
    bw.writeBits(4, 3); // sample size: 16-bit
    bw.writeBits(0, 1); // reserved

    bw.writeUtf8Uint(frameIndex++);
    if (bsCode === 6) bw.writeByte(n - 1);
    else if (bsCode === 7) bw.writeBits(n - 1, 16);

    const headerCrc = crc8(bw.buf, frameStart, bw.byteLen);
    bw.writeByte(headerCrc);

    // Check constant subframe
    const first = pcm[offset];
    let allSame = true;
    for (let i = 1; i < n; i++) {
      if (pcm[offset + i] !== first) {
        allSame = false;
        break;
      }
    }

    if (allSame) {
      // Subframe header: 0 pad, type 000000 (CONSTANT), wasted bits 0
      bw.writeByte(0x00);
      bw.writeSignedBits(first, 16);
    } else {
      // Evaluate FIXED predictor orders 0..4 with partition order 0 (single Rice partition)
      // or best partition order up to 3 when cleanly divisible.
      const verbatimBits = 8 + n * 16;
      let bestOrder = -1;
      let bestPartOrder = 0;
      let bestTotalBits = verbatimBits;
      let bestKs = null;

      const maxOrder = Math.min(4, n - 1);
      for (let order = 0; order <= maxOrder; order++) {
        const { count } = computeFixedResidual(pcm, offset, n, order, resBuf);
        if (count <= 0) continue;

        // Try partition orders 0..3 where n % (1 << p) === 0 and (n >> p) > order
        const maxPartOrder = n === BLOCK_SIZE ? 3 : 0;
        for (let pOrder = 0; pOrder <= maxPartOrder; pOrder++) {
          const nParts = 1 << pOrder;
          if (n % nParts !== 0) continue;
          const partLen = n / nParts;
          if (partLen <= order) continue;

          const ks = [];
          let bits = 8 + order * 16 + 2 + 4; // header + warmups + rice coding method + pOrder
          let rOff = 0;
          let feasible = true;
          for (let p = 0; p < nParts; p++) {
            const pCount = p === 0 ? partLen - order : partLen;
            const res = bestRiceParam(resBuf, rOff, pCount);
            if (!Number.isFinite(res.bits)) {
              feasible = false;
              break;
            }
            ks.push(res.k);
            bits += res.bits;
            rOff += pCount;
          }
          if (feasible && bits < bestTotalBits) {
            bestTotalBits = bits;
            bestOrder = order;
            bestPartOrder = pOrder;
            bestKs = ks;
            bestResBuf.set(resBuf.subarray(0, count));
          }
        }
      }

      if (bestOrder < 0 || !bestKs) {
        // VERBATIM subframe: 0 pad, type 000001, wasted bits 0 -> 0x02
        bw.writeByte(0x02);
        for (let i = 0; i < n; i++) {
          bw.writeSignedBits(pcm[offset + i], 16);
        }
      } else {
        // FIXED subframe: 0 pad, type 001000 | order, wasted bits 0
        bw.writeByte((0x08 | bestOrder) << 1);
        for (let i = 0; i < bestOrder; i++) {
          bw.writeSignedBits(pcm[offset + i], 16);
        }
        // Residual header: coding method 00 (4-bit Rice param), partition order (4 bits)
        bw.writeBits(0, 2);
        bw.writeBits(bestPartOrder, 4);

        const nParts = 1 << bestPartOrder;
        const partLen = n / nParts;
        let rOff = 0;
        for (let p = 0; p < nParts; p++) {
          const pCount = p === 0 ? partLen - bestOrder : partLen;
          const k = bestKs[p];
          bw.writeBits(k, 4);
          for (let i = 0; i < pCount; i++) {
            bw.writeRice(bestResBuf[rOff + i], k);
          }
          rOff += pCount;
        }
        bw.alignToByte();
      }
    }

    const frameCrc = crc16(bw.buf, frameStart, bw.byteLen);
    bw.writeBits(frameCrc, 16);
  }

  // Return an exact-sized copy (safe for ArrayBuffer transfer in Web Worker)
  return bw.toUint8Array().slice();
}

// ---------------------------------------------------------------------------
// MP3 CBR Encoder (LAME WebAssembly — 160 / 320 kbps)
// ---------------------------------------------------------------------------

/**
 * Resolve the valid MP3 output sample rate for a requested bitrate.
 * MPEG-2 Layer III (< 32 kHz) caps at 160 kbps, so > 160 kbps promotes to 44.1 kHz.
 */
export function effectiveMp3SampleRate(sr, bitrateKbps = 320) {
  const rate = Math.round(Number(sr) || 44100);
  const br = Math.round(Number(bitrateKbps) || 320);
  if (br > 160 && rate < 32000) return 44100;
  const supported = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  if (supported.includes(rate)) return rate;
  return rate >= 46000 ? 48000 : 44100;
}

/**
 * Encode mono Float32 audio to CBR MP3 (e.g. 320 or 160 kbps) using vendored LAME WASM.
 */
export async function encodeMp3(audio, sr, bitrateKbps = 320) {
  const br = Math.round(Number(bitrateKbps) || 320);
  const input = audio instanceof Float32Array ? audio : Float32Array.from(audio || []);
  const srcSr = Math.round(Number(sr) || 44100);
  const targetSr = effectiveMp3SampleRate(srcSr, br);
  const workAudio = targetSr === srcSr ? input : resampleAudio(input, srcSr, targetSr);
  // LAME turns lower bitrates down, to 0.95 up to 160 kbps and 0.97 at 192, which would leave
  // the file under the loudness that was measured. The limiter has left room for the encoder.
  const lameScale = br <= 160 ? 0.95 : br <= 192 ? 0.97 : 1.0;
  return encodeMp3Mono(lameScale === 1.0 ? workAudio : workAudio.map((v) => v / lameScale), targetSr, br);
}
