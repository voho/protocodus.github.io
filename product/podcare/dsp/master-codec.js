// @ts-check
/**
 * Podcare DSP — Mastering, Loudness Metering (ITU-R BS.1770-4 / EBU R128),
 * True-Peak Limiting, Bookend Assembly, Lossless Encoders (WAV / FLAC), and Delivery QC.
 *
 * Zero-build ES module. The optional MP3 encoder uses a local WASM binary.
 */

import {
  DEFAULT_CONFIG,
  normalizeConfig,
  stageStrength,
  dbToLin,
  linToDb,
  compRatio,
  compThreshold,
  effExciterAmount,
  butterworthSos,
  filteredEnergy,
  kWeighting,
  smoothGain,
  gainToSamples,
  processChunked,
  sosfiltfilt,
  crossfadeConcat,
  resampleAudio,
  percentile,
} from './core.js';
import { encodeMp3Cbr } from '../vendor/mp3-encoder.js';

const DUAL_MONO_DB = 10.0 * Math.log10(2.0);
const HEADROOM_LIN = 10.0 ** (-1.0 / 20.0); // -1 dBFS
const LUFS_TOLERANCE = 1.0;
const TP_TOLERANCE = 0.1;
const COMP_REFERENCE_LUFS = -17.0;
const EXC_AIR_ENOUGH_DB = -13.5;
const EXC_AIR_DULL_DB = -21.5;
const LOUDNESS_PASSES = 4;
const LOUDNESS_EXACT_LU = 0.05;
const BOOKEND_XF_S = 0.1;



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
const TP_TAPS_PER_PHASE = 48;
const TP_HALF = TP_TAPS_PER_PHASE / 2;

function buildTruePeakPolyphase() {
  const beta = 7.5;
  const i0Beta = besselI0(beta);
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
      const u = t / TP_HALF;
      const w = Math.abs(u) <= 1.0 ? besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) / i0Beta : 0.0;
      const sinc = Math.sin(Math.PI * t) / (Math.PI * t);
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

// A peak between two of the 4x samples still matters for a near-Nyquist
// consonant. Estimate the maximum of the local parabola at an extremum.
function crest(a, b, c) {
  const size = Math.abs(b);
  if (size <= Math.abs(a) || size < Math.abs(c) || b * a < 0 || b * c < 0) return size;
  return size + 0.125 * (a - c) ** 2 / Math.max(1e-24, Math.abs(2 * b - a - c));
}

/** The meter and the limiter use exactly the same 4x polyphase detector.
 * For limiting, retain the maximum per 0.5 ms, not four full-rate arrays.
 * For metering alone, the FIR norm bounds the peak of an entire quiet
 * block, so most samples need no interpolation. */
function scanPeaks(audio, sr = 0, from = 0, until = audio.length) {
  const n = audio.length;
  const hop = sr ? Math.max(1, Math.round(0.0005 * sr)) : 64;
  const peaks = sr ? new Float32Array(Math.ceil(n / hop)) : null;
  const { phases, l1Norms } = TP_FILTER;
  const h1 = phases[1], h2 = phases[2], h3 = phases[3];
  const bound = 1.25 * Math.max(...l1Norms);
  let peak = 0;
  if (!peaks) {
    for (let i = from; i < until; i++) {
      const a = Math.abs(audio[i]);
      if (!Number.isFinite(a)) {
        peak = a;
        break;
      }
      if (a > peak) peak = a;
    }
    if (!Number.isFinite(peak)) return { peak, peaks, hop };
  }
  let previous = 0;
  for (let start = from, index = 0; start < until; start += hop, index++) {
    const end = Math.min(start + hop, until);
    if (!peaks) {
      let high = 0;
      const through = Math.min(n, end + TP_HALF);
      for (let j = Math.max(0, start - TP_HALF); j < through; j++) high = Math.max(high, Math.abs(audio[j]));
      if (high * bound <= peak) {
        previous = 0;
        continue;
      }
    }
    let top = 0;
    for (let i = start; i < end; i++) {
      const base = i - TP_HALF + 1;
      let a = 0, b = 0, c = 0;
      if (base >= 0 && base + TP_TAPS_PER_PHASE <= n) {
        // h2 is strictly symmetric; h3 is the exact reverse of h1 (<=3.4e-16).
        const last = base + TP_TAPS_PER_PHASE - 1;
        for (let j = 0; j < TP_HALF; j++) {
          const sL = audio[base + j];
          const sR = audio[last - j];
          const w1 = h1[j];
          const w3 = h1[TP_TAPS_PER_PHASE - 1 - j];
          a += w1 * sL + w3 * sR;
          b += h2[j] * (sL + sR);
          c += w3 * sL + w1 * sR;
        }
      } else {
        const lo = Math.max(0, -base);
        const hi = Math.min(TP_TAPS_PER_PHASE, n - base);
        for (let j = lo; j < hi; j++) {
          const sample = audio[base + j];
          a += h1[j] * sample;
          b += h2[j] * sample;
          c += h3[j] * sample;
        }
      }
      const x = audio[i], y = i + 1 < n ? audio[i + 1] : 0;
      top = Math.max(top, previous ? crest(previous, x, a) : Math.abs(x),
        crest(x, a, b), crest(a, b, c), crest(b, c, y));
      previous = c;
    }
    if (peaks) peaks[index] = top;
    peak = Math.max(peak, top);
  }
  return { peak, peaks, hop };
}

function measureTruePeakLin(audio) {
  return scanPeaks(audio).peak;
}

/** Fast bound-skipping overshoot finder using the exact same 4x polyphase
 * Kaiser-sinc detector as scanPeaks(). Returns only hop indices whose peak
 * exceeds ceilLin, or null when the entire buffer is already compliant. */
function findOvershootBlocks(audio, sr, ceilLin) {
  const n = audio.length;
  const hop = Math.max(1, Math.round(0.0005 * sr));
  const { phases, l1Norms } = TP_FILTER;
  const h1 = phases[1], h2 = phases[2], h3 = phases[3];
  const bound = 1.25 * Math.max(...l1Norms);
  let hits = null;
  let wasSkipped = true;
  let previous = 0;

  for (let start = 0, b = 0; start < n; start += hop, b++) {
    const end = Math.min(start + hop, n);
    let high = 0;
    const through = Math.min(n, end + TP_HALF + 1);
    for (let j = Math.max(0, start - TP_HALF - 1); j < through; j++) {
      const a = Math.abs(audio[j]);
      if (a > high) high = a;
    }
    if (high * bound <= ceilLin) {
      wasSkipped = true;
      previous = 0;
      continue;
    }
    if (wasSkipped && start > 0) {
      const pi = start - 1;
      const pBase = pi - TP_HALF + 1;
      const pLo = Math.max(0, -pBase);
      const pHi = Math.min(TP_TAPS_PER_PHASE, n - pBase);
      let c = 0;
      for (let j = pLo; j < pHi; j++) c += h3[j] * audio[pBase + j];
      previous = c;
    }
    wasSkipped = false;
    let top = 0;
    for (let i = start; i < end; i++) {
      const base = i - TP_HALF + 1;
      let a = 0, b1 = 0, c = 0;
      if (base >= 0 && base + TP_TAPS_PER_PHASE <= n) {
        const last = base + TP_TAPS_PER_PHASE - 1;
        for (let j = 0; j < TP_HALF; j++) {
          const sL = audio[base + j];
          const sR = audio[last - j];
          const w1 = h1[j];
          const w3 = h1[TP_TAPS_PER_PHASE - 1 - j];
          a += w1 * sL + w3 * sR;
          b1 += h2[j] * (sL + sR);
          c += w3 * sL + w1 * sR;
        }
      } else {
        const lo = Math.max(0, -base);
        const hi = Math.min(TP_TAPS_PER_PHASE, n - base);
        for (let j = lo; j < hi; j++) {
          const sample = audio[base + j];
          a += h1[j] * sample;
          b1 += h2[j] * sample;
          c += h3[j] * sample;
        }
      }
      const x = audio[i], y = i + 1 < n ? audio[i + 1] : 0;
      const p = Math.max(
        previous ? crest(previous, x, a) : Math.abs(x),
        crest(x, a, b1),
        crest(a, b1, c),
        crest(b1, c, y),
      );
      if (p > top) top = p;
      previous = c;
    }
    if (top > ceilLin) {
      if (!hits) hits = [];
      hits.push({ b, peak: top });
    }
  }
  return { hits, hop };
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
  const subLen = Math.max(1, Math.round(sr / 10));
  // Sum squares per 100 ms sub-block to avoid floating-point cancellation.
  const subSumSq = filteredEnergy(kWeighting(sr), audio, subLen, audio.length < 4 * subLen);
  return summarizeLoudness(audio.length, subLen, subSumSq, tpLin, withTruePeak);
}

function summarizeLoudness(length, subLen, subSumSq, tpLin, withTruePeak = true) {
  const truePeakDb = tpLin > 0 && Number.isFinite(tpLin) ? 20.0 * Math.log10(tpLin) : -Infinity;
  const blockSubs = 4; // 400 ms gating block
  const stSubs = 30;   // 3.0 s short-term LRA block
  const nSubs = Math.floor(length / subLen);
  const blockMs = [];
  if (nSubs >= blockSubs) {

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

    const finite = Number.isFinite(lufs) && (!withTruePeak || Number.isFinite(truePeakDb));
    return { lufs, lufsDualMono, truePeakDb, lra, threshold: relThresh, finite };
  }

  // Fallback for very short (<400 ms) signals: single block mean-square
  const z = subSumSq.reduce((sum, e) => sum + e, 0) / length;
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
    finite: !withTruePeak || Number.isFinite(truePeakDb),
  };
}

// ---------------------------------------------------------------------------
// Compressor
// ---------------------------------------------------------------------------

/**
 * Linked full-band dynamics, with the detector referenced to program loudness.
 * A short and a syllabic K-weighted RMS window let an initial consonant
 * through without letting sustained peaks dominate the rest of the sentence.
 */
export function compress(audio, sr, cfg, level = 1.0) {
  const c = normalizeConfig(cfg);
  const ratio = compRatio(c);
  if (!audio?.length || ratio <= 1.001) return new Float32Array(audio || 0);
  const manual = c.stageOverrides?.master || {};
  const attackMs = Number.isFinite(manual.compAttackMs)
    ? Math.max(1, Math.min(50, manual.compAttackMs))
    : 9;
  const knee = Number.isFinite(manual.compKneeDb)
    ? Math.max(0, Math.min(18, manual.compKneeDb))
    : 6;
  const relOverride = Number.isFinite(manual.compReleaseMs) && manual.compReleaseMs > 0
    ? Math.max(30, Math.min(600, manual.compReleaseMs))
    : null;
  // Auto dual-stage opto/broadcast release: fast ~60 ms transient recovery +
  // slow ~220 ms sustained leveling. Manual compReleaseMs scales both around
  // the same ratio (matching 60 / 220 ms at 125 ms nominal).
  const fastRelMs = relOverride === null ? 60 : Math.max(15, Math.min(600, relOverride * 0.48));
  const slowRelMs = relOverride === null ? 220 : Math.max(30, Math.min(1200, relOverride * 1.76));
  const slowChargeMs = Math.max(40, Math.min(400, slowRelMs * 0.8));

  const threshold = Math.max(1e-8, compThreshold(c) * level);
  const hop = Math.max(1, Math.round(0.0025 * sr));
  const energy = filteredEnergy(kWeighting(sr), audio, hop, true);
  const n = energy.length;
  for (let i = 1; i < n; i++) energy[i] += energy[i - 1];
  const blockPeak = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    const start = b * hop;
    const end = Math.min(audio.length, start + hop);
    let pk = 0;
    for (let k = start; k < end; k++) {
      const a = Math.abs(audio[k]);
      if (a > pk) pk = a;
    }
    blockPeak[b] = pk;
  }
  function rmsAround(i, radius) {
    const start = Math.max(0, i - radius);
    const end = Math.min(n, i + radius + 1);
    const samples = Math.min(audio.length, end * hop) - start * hop;
    return Math.sqrt((energy[end - 1] - (start ? energy[start - 1] : 0)) / samples);
  }
  const slope = 1 / ratio - 1;
  const halfKnee = knee * 0.5;
  const aAtt = Math.exp(-hop / Math.max(1e-6, (attackMs * 0.001) * sr));
  const aFastRel = Math.exp(-hop / Math.max(1e-6, (fastRelMs * 0.001) * sr));
  const aSlowCharge = Math.exp(-hop / Math.max(1e-6, (slowChargeMs * 0.001) * sr));
  const aSlowRel = Math.exp(-hop / Math.max(1e-6, (slowRelMs * 0.001) * sr));

  const gains = new Float32Array(n);
  let fastGr = 0;
  let slowGr = 0;
  for (let i = 0; i < n; i++) {
    const j = Math.min(n - 1, i + 4); // 10 ms preview, with no delay in the audio path
    const vFast = rmsAround(j, 1);
    const vSlow = rmsAround(j, 4);
    const v = Math.max(0.65 * vFast, vSlow);
    const diff = linToDb(v / threshold);
    let target = 0;
    if (knee > 0) {
      if (diff > -halfKnee) {
        target = slope * (diff < halfKnee ? (diff + halfKnee) ** 2 / (2 * knee) : diff);
      }
    } else if (diff > 0) {
      target = slope * diff;
    }

    // Scale-invariant local crest factor over the same 22.5 ms window as vSlow:
    // high-crest isolated transients limit slow opto cell charging so recovery
    // stays snappy without pumping.
    let pSlow = vFast;
    const pStart = Math.max(0, j - 4);
    const pEnd = Math.min(n, j + 5);
    for (let k = pStart; k < pEnd; k++) {
      if (blockPeak[k] > pSlow) pSlow = blockPeak[k];
    }
    const crest = pSlow / Math.max(vSlow, 1e-12);
    const crestMix = Math.max(0, Math.min(1, (crest - 2.5) / 3.5));
    const slowTarget = target * (1 - 0.85 * crestMix);

    if (i === 0) {
      fastGr = target;
      slowGr = 0;
    } else {
      const cFast = target < fastGr ? aAtt : aFastRel;
      fastGr = cFast * fastGr + (1 - cFast) * target;
      const cSlow = slowTarget < slowGr ? aSlowCharge : aSlowRel;
      slowGr = cSlow * slowGr + (1 - cSlow) * slowTarget;
    }
    gains[i] = dbToLin(Math.min(fastGr, slowGr));
  }
  const out = gainToSamples(gains, hop, audio.length);
  for (let i = 0; i < out.length; i++) out[i] *= audio[i];
  return out;
}

// ---------------------------------------------------------------------------
// Harmonic Air Exciter
// ---------------------------------------------------------------------------

/** Measure brightness across the programme and on individual consonants.
 * A voice can be dark on average but already have very forward S sounds. */
function airProfile(audio, sr) {
  const hop = Math.round(sr / 100);
  const energy = (lo, hi) => filteredEnergy(
    butterworthSos(2, [lo, Math.min(hi, sr * 0.46)], 'bandpass', sr), audio, hop, true);
  const voice = energy(1000, 4000), air = energy(6000, 12000);
  const ratio = (high, mid) => 10 * Math.log10((high + 1e-20) / (mid + 1e-20));
  const unit = x => Math.max(0, Math.min(1, x));
  const db = ratio(air.reduce((s, v) => s + v, 0), voice.reduce((s, v) => s + v, 0));
  const missing = unit((EXC_AIR_ENOUGH_DB - db) / (EXC_AIR_ENOUGH_DB - EXC_AIR_DULL_DB));
  // There is nothing to lift beyond the bandwidth of a telephone recording.
  const amount = missing * unit((db + 44) / 12);
  if (!amount) return null;
  const local = Float32Array.from(air, (v, i) => unit((-5 - ratio(v, voice[i])) / 11));
  // A 10 ms lookahead avoids adding back what the de-esser just removed.
  for (let i = 0; i + 1 < local.length; i++) local[i] = Math.min(local[i], local[i + 1]);
  return { hop, amount, envelope: smoothGain(local, 0.35, 7) };
}

// Half-band interpolation and matched decimation around the nonlinearity.
// The even input phase is exact, so only the odd phase needs convolution.
// The two midpoint offsets cancel. No time shift against the dry signal.
// Optimizations: symmetric tap folding (halves multiplies), skipping
// zero-envelope / near-silent blocks, and reusable scratch buffers.
function excite2x(hp, drive, level, envelope, envOffset, hop, scratch) {
  const weights = TP_FILTER.phases[2];
  const lastTap = TP_TAPS_PER_PHASE - 1;
  const n = hp.length;
  if (!n) return hp;

  const odd = scratch.odd.length >= n ? scratch.odd.subarray(0, n) : (scratch.odd = new Float32Array(n));
  const BLOCK = 128;
  const nBlocks = Math.ceil(n / BLOCK);
  const active = scratch.active.length >= nBlocks ? scratch.active.subarray(0, nBlocks) : (scratch.active = new Uint8Array(nBlocks));
  const invLevel = 1 / level;
  const silentThresh = 1e-6 * level;
  const hasEnv = Boolean(envelope && envelope.length);
  const envLast = hasEnv ? envelope.length - 1 : 0;
  const envGuard = Math.max(hop * 2, 160);

  let anyActive = false;
  for (let blk = 0; blk < nBlocks; blk++) {
    const s = blk * BLOCK;
    const e = Math.min(n, s + BLOCK);
    let envOk = !hasEnv;
    if (hasEnv) {
      const k0 = Math.max(0, Math.min(envLast, Math.floor((envOffset + s - envGuard) / hop)));
      const k1 = Math.max(0, Math.min(envLast, Math.ceil((envOffset + e + envGuard) / hop)));
      for (let k = k0; k <= k1; k++) {
        if (envelope[k] > 1e-4) {
          envOk = true;
          break;
        }
      }
    }
    if (!envOk) {
      active[blk] = 0;
      continue;
    }
    let sigOk = false;
    const p0 = Math.max(0, s - TP_HALF);
    const p1 = Math.min(n, e + TP_HALF);
    for (let i = p0; i < p1; i++) {
      const v = hp[i];
      if (v > silentThresh || v < -silentThresh) {
        sigOk = true;
        break;
      }
    }
    active[blk] = sigOk ? 1 : 0;
    if (sigOk) anyActive = true;
  }

  if (!anyActive) {
    hp.fill(0);
    return hp;
  }

  const interiorStart = TP_HALF - 1;
  const interiorEnd = n - TP_HALF;

  // Pass 1: half-band odd-phase interpolation + nonlinearity
  for (let blk = 0; blk < nBlocks; blk++) {
    const s = blk * BLOCK;
    const e = Math.min(n, s + BLOCK);
    if (!active[blk]) {
      odd.fill(0, s, e);
      continue;
    }
    if (s >= interiorStart && e <= interiorEnd) {
      for (let i = s; i < e; i++) {
        const from = i - TP_HALF + 1;
        let v = 0;
        for (let j = 0; j < TP_HALF; j++) {
          v += weights[j] * (hp[from + j] + hp[from + lastTap - j]);
        }
        const x = v * invLevel;
        const ax = x < 0 ? -x : x;
        odd[i] = level * (Math.tanh(drive * x) + 0.25 * x * x / (ax + 0.08));
      }
    } else {
      for (let i = s; i < e; i++) {
        const from = i - TP_HALF + 1;
        let v = 0;
        if (i >= interiorStart && i < interiorEnd) {
          for (let j = 0; j < TP_HALF; j++) {
            v += weights[j] * (hp[from + j] + hp[from + lastTap - j]);
          }
        } else {
          const end = Math.min(TP_TAPS_PER_PHASE, n - from);
          for (let j = Math.max(0, -from); j < end; j++) v += weights[j] * hp[from + j];
        }
        const x = v * invLevel;
        const ax = x < 0 ? -x : x;
        odd[i] = level * (Math.tanh(drive * x) + 0.25 * x * x / (ax + 0.08));
      }
    }
  }

  // Pass 2: matched half-band decimation + even-phase nonlinearity (zero shift)
  const decStart = TP_HALF;
  const decEnd = n - TP_HALF;
  for (let blk = 0; blk < nBlocks; blk++) {
    const s = blk * BLOCK;
    const e = Math.min(n, s + BLOCK);
    if (!active[blk]) {
      hp.fill(0, s, e);
      continue;
    }
    if (s >= decStart && e <= decEnd) {
      for (let i = s; i < e; i++) {
        const from = i - TP_HALF;
        let v = 0;
        for (let j = 0; j < TP_HALF; j++) {
          v += weights[j] * (odd[from + j] + odd[from + lastTap - j]);
        }
        const x = hp[i] * invLevel;
        const ax = x < 0 ? -x : x;
        const shapedEven = level * (Math.tanh(drive * x) + 0.25 * x * x / (ax + 0.08));
        hp[i] = 0.5 * (shapedEven + v);
      }
    } else {
      for (let i = s; i < e; i++) {
        const from = i - TP_HALF;
        let v = 0;
        if (i >= decStart && i <= decEnd) {
          for (let j = 0; j < TP_HALF; j++) {
            v += weights[j] * (odd[from + j] + odd[from + lastTap - j]);
          }
        } else {
          const end = Math.min(TP_TAPS_PER_PHASE, n - from);
          for (let j = Math.max(0, -from); j < end; j++) v += weights[j] * odd[from + j];
        }
        const x = hp[i] * invLevel;
        const ax = x < 0 ? -x : x;
        const shapedEven = level * (Math.tanh(drive * x) + 0.25 * x * x / (ax + 0.08));
        hp[i] = 0.5 * (shapedEven + v);
      }
    }
  }
  return hp;
}

export function applyExciter(audio, sr, cfg, level = 1.0) {
  const c = normalizeConfig(cfg);
  if (!audio?.length || effExciterAmount(c) <= 0 || sr < 16000) return audio || new Float32Array(0);
  const profile = airProfile(audio, sr);
  if (!profile) return audio;
  const hp = butterworthSos(2, 4000, 'highpass', sr);
  const bp = butterworthSos(2, [4000, Math.min(16000, sr * 0.46)], 'bandpass', sr);
  const wetGain = 0.14 * effExciterAmount(c) * profile.amount;
  const safeLevel = Math.max(level, 1e-8);
  const { envelope, hop } = profile;
  const chunkS = 15;
  const chunkLen = Math.max(1, Math.trunc(chunkS * sr));
  const scratch = { odd: new Float32Array(0), active: new Uint8Array(0) };
  let chunkOffset = 0;
  const out = processChunked(audio, sr, (chunk) => {
    const offset = chunkOffset;
    chunkOffset += chunkLen;
    const treble = sosfiltfilt(hp, chunk, 96);
    excite2x(treble, c.exciterDrive, safeLevel, envelope, offset, hop, scratch);
    let anyNz = false;
    for (let i = 0; i < treble.length; i++) {
      if (treble[i] !== 0) {
        anyNz = true;
        break;
      }
    }
    return anyNz ? sosfiltfilt(bp, treble, 96) : treble;
  }, { chunkS, overlapS: 0.05 });
  for (let i = 0; i < out.length; i++) {
    const pos = Math.min(envelope.length - 1, Math.max(0, i / hop - 0.5));
    const k = Math.floor(pos);
    const gain = envelope[k] + (pos - k) * ((envelope[k + 1] ?? envelope[k]) - envelope[k]);
    out[i] = audio[i] + gain * wetGain * out[i];
  }
  return out;
}

// ---------------------------------------------------------------------------
// 5 ms Lookahead Brickwall True-Peak Limiter
// ---------------------------------------------------------------------------

/** Raised cosine lookahead in dB with dual-stage transient/sustained release
 * and a localized second-pass overshoot micro-trim (no whole-track global trim).
 * Both ends of every half-millisecond interval meet its ceiling. */
export function applyTruePeakLimiter(audio, sr, ceilingDb, detector) {
  if (!audio?.length) return new Float32Array(0);
  if (!Number.isFinite(ceilingDb)) return audio.slice();
  const ceil = dbToLin(ceilingDb);
  const target = ceil * dbToLin(-0.05);
  const { peak, peaks, hop } = detector || scanPeaks(audio, sr);
  if (peak <= target) return audio.slice();

  const n = audio.length;
  const nBlocks = peaks.length;
  const attack = Math.max(1, Math.round(0.005 * sr / hop));
  const curve = Float64Array.from({ length: attack }, (_, i) => 0.5 + 0.5 * Math.cos(Math.PI * i / attack));
  const need = new Float32Array(nBlocks);
  for (let b = 0; b < nBlocks; b++) {
    const p = peaks[b];
    if (p > target) need[b] = 20 * Math.log10(p / target);
  }
  const out = new Float32Array(n);
  // Dual-stage release: fast ~25 ms recovery clears isolated clicks without
  // pumping adjacent words; slow ~140 ms stage (120 ms charge) smooths sustained passages.
  const aFastRel = Math.exp(-hop / (0.025 * sr));
  const aSlowCharge = Math.exp(-hop / (0.120 * sr));
  const aSlowRel = Math.exp(-hop / (0.140 * sr));
  let fastHeld = 0, slowHeld = 0, startGain = 1;
  for (let b = 0; b < nBlocks; b++) {
    const required = need[b];
    // Boundary b+1 belongs to this interval and the next.
    let next = Math.max(required, fastHeld * aFastRel, slowHeld * aSlowRel);
    for (let i = 0; i < attack && b + i + 1 < nBlocks; i++) {
      const look = need[b + i + 1] * curve[i];
      if (look > next) next = look;
    }
    if (b === 0) startGain = dbToLin(-Math.max(required, next));
    const endGain = dbToLin(-next);
    const from = b * hop;
    const len = Math.min(n - from, hop);
    if (len > 0) {
      const step = (endGain - startGain) / len;
      for (let i = 0; i < len; i++) out[from + i] = audio[from + i] * (startGain + step * i);
    }
    fastHeld = next;
    if (required > slowHeld) {
      slowHeld = slowHeld * aSlowCharge + required * (1 - aSlowCharge);
    } else {
      slowHeld *= aSlowRel;
    }
    startGain = endGain;
  }

  // Localized second-pass overshoot micro-trim: attenuate ONLY residual
  // overshooting blocks and a tiny raised-cosine guard around them so clean
  // regions stay bit-identical and integrated LUFS is preserved to ±0.05 LU.
  const cushions = [0.02, 0.06, 0.14];
  for (let pass = 0; pass < cushions.length; pass++) {
    const { hits, hop: trimHop } = findOvershootBlocks(out, sr, ceil);
    if (!hits) return out;
    const cushion = cushions[pass];
    const padIn = 2 + pass;   // 1..2 ms smooth fade-in
    const padOut = 3 + pass;  // 1.5..2.5 ms smooth fade-out
    const nTrim = Math.ceil(n / trimHop);
    const trimDb = new Float32Array(nTrim);
    let minB = nTrim;
    let maxB = -1;
    for (let h = 0; h < hits.length; h++) {
      const { b, peak: hp } = hits[h];
      const reqDb = 20 * Math.log10(hp / ceil) + cushion;
      if (reqDb > trimDb[b]) trimDb[b] = reqDb;
      for (let k = 1; k <= padIn; k++) {
        const idx = b - k;
        if (idx < 0) break;
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / (padIn + 1)));
        const val = reqDb * w;
        if (val > trimDb[idx]) trimDb[idx] = val;
      }
      for (let k = 1; k <= padOut; k++) {
        const idx = b + k;
        if (idx >= nTrim) break;
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / (padOut + 1)));
        const val = reqDb * w;
        if (val > trimDb[idx]) trimDb[idx] = val;
      }
      const lo = Math.max(0, b - padIn);
      const hi = Math.min(nTrim - 1, b + padOut);
      if (lo < minB) minB = lo;
      if (hi > maxB) maxB = hi;
    }
    for (let b = minB; b <= maxB; b++) {
      const leftDb = b > 0 ? Math.max(trimDb[b], trimDb[b - 1]) : trimDb[b];
      const rightDb = b + 1 < nTrim ? Math.max(trimDb[b], trimDb[b + 1]) : trimDb[b];
      if (leftDb === 0 && rightDb === 0) continue;
      // Only attenuate blocks that touch an active trim neighborhood.
      const g0 = dbToLin(-leftDb);
      const g1 = dbToLin(-rightDb);
      const from = b * trimHop;
      const len = Math.min(n - from, trimHop);
      if (len > 0) {
        const step = (g1 - g0) / len;
        for (let i = 0; i < len; i++) out[from + i] *= g0 + step * i;
      }
    }
  }
  // Final localized safety clamp in case a pathological transient still exceeds
  // ceil after 3 raised-cosine passes (never attenuates clean regions).
  const { hits: finalHits, hop: finalHop } = findOvershootBlocks(out, sr, ceil);
  if (finalHits) {
    for (let h = 0; h < finalHits.length; h++) {
      const { b, peak: hp } = finalHits[h];
      const scale = ceil / hp;
      const from = b * finalHop;
      const end = Math.min(n, from + finalHop);
      for (let i = from; i < end; i++) out[i] *= scale;
    }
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

function prepareBookend(audio, sr, cfg, name, targetLufs, logs) {
  const m = measureLoudness(audio, sr);
  if (!m.finite) {
    logs.push(`${name}: silent/near-silent — kept as-is`);
    return audio;
  }
  const tpLimit = cfg.master ? cfg.truePeakDb - cfg.tpLimiterMarginDb : cfg.truePeakDb;
  const gainDb = Math.min(targetLufs - m.lufsDualMono, tpLimit - m.truePeakDb);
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

  // Use the available room tone for the fade. When speech reaches the
  // recording edge a long equal-power crossfade would bury a syllable.
  const xfFor = (b, atEnd) => {
    const limit = Math.min(Math.floor(BOOKEND_XF_S * sr), b.length >> 1, program.length >> 1);
    if (limit < 2) return 0;
    const hop = Math.round(0.002 * sr);
    const quiet = dbToLin(targetLufs - DUAL_MONO_DB - 23);
    for (let i = 0; i + hop <= limit; i += hop) {
      const start = atEnd ? program.length - i - hop : i;
      let sum = 0;
      for (let j = 0; j < hop; j++) sum += program[start + j] ** 2;
      if (sum > hop * quiet ** 2) return Math.min(limit, Math.max(hop * 2, i));
    }
    return limit;
  };
  let out = program;
  let xfIn = 0;
  let xfOut = 0;

  if (intro && intro.length > 0) {
    const prep = prepareBookend(intro, sr, cfg, 'intro', targetLufs, logs);
    xfIn = xfFor(prep, false);
    out = crossfadeConcat([prep, out], xfIn);
  }
  if (outro && outro.length > 0) {
    const prep = prepareBookend(outro, sr, cfg, 'outro', targetLufs, logs);
    xfOut = xfFor(prep, true);
    out = crossfadeConcat([out, prep], xfOut);
  }
  logs.push(`bookends: intro=${!!(intro && intro.length)} outro=${!!(outro && outro.length)} xfade=${Math.round((1000 * xfIn) / sr)}/${Math.round((1000 * xfOut) / sr)}ms`);
  return { audio: out, joined: true, introS: ((intro?.length || 0) - xfIn) / sr };
}

/**
 * Full mastering stage: optional compressor, harmonic air exciter,
 * 2-pass linear EBU R128 loudness normalization, lookahead true-peak limiter,
 * and intro/outro bookend assembly.
 */
/**
 * @param {any} track
 * @param {any} cfg
 * @param {{ intro?: any, outro?: any, onProgress?: any, checkAbort?: any }} [opts]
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
  const enabled = stageStrength(c, 'master') > 0;
  const manual = c.stageOverrides.master || {};
  const automatic = track.clear && !Number.isFinite(manual.strength);
  const keepDynamics = automatic &&
    !Number.isFinite(manual.compRatio) &&
    !Number.isFinite(manual.compThreshold) &&
    !Number.isFinite(manual.compAttackMs) &&
    !Number.isFinite(manual.compReleaseMs) &&
    !Number.isFinite(manual.compKneeDb);
  const keepTone = automatic && !Number.isFinite(manual.exciterAmount) && c.exciterAmount === null &&
    c.exciterDrive === DEFAULT_CONFIG.exciterDrive;
  if (keepDynamics && keepTone) logs.push('clean recording, kept the original dynamics and tone');

  // Steps 1 and 2 are set for a programme at the usual loudness; a quieter or louder one moves them along.
  const inputMeter = measureLoudness(audio, sr, false);
  const inputLufs = inputMeter.lufsDualMono;
  const level = Number.isFinite(inputLufs) ? dbToLin(inputLufs - COMP_REFERENCE_LUFS) : 1.0;

  // Step 1: compression
  if (!keepDynamics && c.compress && enabled && compRatio(c) > 1.001) {
    onProgress?.(0.15);
    audio = compress(audio, sr, c, level);
    logs.push(`comp ${compRatio(c).toFixed(1)}:1@${compThreshold(c).toFixed(2)}`);
    checkAbort?.();
  }

  // Step 2: Harmonic air exciter
  if (!keepTone && c.exciter && enabled && effExciterAmount(c) > 0) {
    onProgress?.(0.35);
    const before = audio;
    audio = applyExciter(audio, sr, c, level);
    logs.push(audio !== before ? `exciter up to ${effExciterAmount(c).toFixed(2)} drive=${c.exciterDrive.toFixed(1)}` : 'exciter idle: no additional brightness needed');
    checkAbort?.();
  }

  // Step 3: Pass 1 BS.1770-4 loudness measurement
  onProgress?.(0.5);
  const measured = audio === inputAudio ? inputMeter : measureLoudness(audio, sr, false);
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
  const peaks = scanPeaks(audio, sr);
  const correctionDb = c.lufs - measured.lufsDualMono;
  // Keep a protected master unchanged within the existing loudness tolerance
  // if its peaks are safe. Bookends and delivery checks still run.
  const onTarget = keepDynamics && keepTone && Math.abs(correctionDb) < LOUDNESS_EXACT_LU &&
    peaks.peak <= dbToLin(ceilingDb);
  let gainDb = 0;
  let mastered = onTarget ? audio.slice() : null;
  let offBy = Infinity;
  for (let pass = 0, tryDb = correctionDb; !onTarget && pass < LOUDNESS_PASSES; pass++) {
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
      inputTruePeakDb: linToDb(peaks.peak),
      gainDb,
      ceilingDb,
    },
  };
}

// ---------------------------------------------------------------------------
// Delivery QC
// ---------------------------------------------------------------------------

/**
 * Verify loudness, true peak, and LRA of the final rendered audio buffer.
 */
export function verifyDelivery(audio, sr, cfg) {
  const durationS = audio && sr > 0 ? audio.length / sr : 0.0;
  return deliveryReport(measureLoudness(audio, sr), durationS, cfg);
}

/** Recheck after the delivery-rate filter and bookend fades. Do not feed
 * the output through the compressor twice or boost a missing passband. */
export function finalizeDelivery(audio, sr, cfg) {
  const c = normalizeConfig(cfg);
  let qc = verifyDelivery(audio, sr, c);
  if (!c.master) {
    const safe = applyHeadroom(audio, []);
    return { audio: safe, qc: safe === audio ? qc : verifyDelivery(safe, sr, c) };
  }
  const ceiling = c.truePeakDb - c.tpLimiterMarginDb;
  const delta = qc.finite ? c.lufs - qc.lufsDualMono : 0;
  // Large differences indicate a peak-constrained or bandwidth-limited
  // program. Avoid driving the limiter harder for an unreachable target.
  const gain = Math.abs(delta) > 0.1 && Math.abs(delta) <= 1.5
    ? Math.min(delta, Math.max(0, ceiling - qc.truePeakDb - 0.05)) : 0;
  if (qc.truePeakDb > ceiling) {
    audio = applyTruePeakLimiter(audio, sr, ceiling);
    qc = verifyDelivery(audio, sr, c);
  } else if (Math.abs(gain) > 0.05) {
    const scale = dbToLin(gain);
    audio = audio.map(v => v * scale);
    qc = verifyDelivery(audio, sr, c);
  }
  return { audio, qc };
}

/**
 * Meter decoded audio without allocating another episode-sized array. Preserve
 * the filter state and enough samples on both sides of each 2 s tile for
 * seamless true-peak interpolation. Incoming chunk sizes can be arbitrary.
 */
export function verifyChunks(chunks, sr, cfg, expectedSamples) {
  const sos = kWeighting(sr);
  const state = new Float64Array(2 * sos.length);
  const hop = Math.round(sr / 10);
  const tile = hop * 20;
  const guard = TP_HALF + 1;
  const buf = new Float32Array(tile + 2 * guard);
  const sums = [];
  let length = 0, used = 0, peak = 0;
  function flush(n) {
    // Include the preceding sub-sample when refining the first peak.
    peak = Math.max(peak, scanPeaks(buf.subarray(0, guard + used), 0,
      guard - (length > 0 ? 1 : 0), guard + n).peak);
    sums.push(...filteredEnergy(sos, buf.subarray(guard, guard + n), hop, true, state));
    length += n;
    buf.copyWithin(0, n, guard + used);
    used -= n;
  }
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length;) {
      const count = Math.min(chunk.length - i, tile + guard - used);
      buf.set(chunk.subarray(i, i + count), guard + used);
      i += count;
      used += count;
      if (used === tile + guard) flush(tile);
    }
  }
  if (used) flush(used);
  if (length !== expectedSamples) throw new Error('The saved audio length changed. Try a WAV download.');
  return deliveryReport(summarizeLoudness(length, hop, sums, peak), length / sr, cfg);
}

function deliveryReport(m, durationS, cfg) {
  const c = normalizeConfig(cfg);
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

function quantizePcm16TpdfHp(audio, onSample, seed = 0x6d2b79f5) {
  const n = audio.length;
  const pcm = onSample ? null : new Int16Array(n);
  // Deterministic xorshift32 PRNG for reproducible output (salted per channel so stereo dither is decorrelated)
  let state = (seed >>> 0) || 0x6d2b79f5;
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
    if (onSample) onSample(q, i);
    else pcm[i] = q;
  }
  return pcm;
}

// ---------------------------------------------------------------------------
// WAV Encoder (16-bit TPDF-HP, 24-bit PCM, 32-bit IEEE Float)
// ---------------------------------------------------------------------------

/** The encoders take a mono Float32Array, or an array of them with one for each channel. */
function channelsOf(audio) {
  const channels = ArrayBuffer.isView(audio) ? [audio] : audio;
  if (!Array.isArray(channels) || channels.length === 0) {
    throw new RangeError('At least one audio channel is required');
  }
  const len = channels[0]?.length;
  if (!Number.isInteger(len) || len < 0) {
    throw new RangeError('Invalid audio channel buffer');
  }
  for (let c = 1; c < channels.length; c++) {
    if (!channels[c] || channels[c].length !== len) {
      throw new RangeError(`Channel length mismatch: channel 0 has ${len} samples, channel ${c} has ${channels[c]?.length}`);
    }
  }
  return channels;
}

/**
 * Encode audio to RIFF/WAVE bytes (16, 24, or 32-bit float).
 * Returns Uint8Array.
 */
export function encodeWav(audio, sr, bitDepth = 16) {
  if (bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) {
    throw new Error(`Unsupported WAV bit depth: ${bitDepth} (expected 16, 24, or 32)`);
  }
  const channels = channelsOf(audio);
  const rate = Math.round(sr);
  if (!Number.isFinite(sr) || rate < 1 || rate > 0xffffffff) {
    throw new RangeError(`Invalid WAV sample rate: ${sr}`);
  }
  const n = channels[0].length;
  const bytesPerSample = bitDepth / 8;
  const frameBytes = channels.length * bytesPerSample;
  if (rate * frameBytes > 0xffffffff) {
    throw new RangeError(`WAV byte rate exceeds 32-bit RIFF limit: ${rate * frameBytes}`);
  }
  const dataBytes = n * frameBytes;
  const padByte = dataBytes & 1;
  if (36 + dataBytes + padByte > 0xffffffff) {
    throw new RangeError(`WAV size exceeds 4 GiB RIFF limit (${dataBytes} data bytes)`);
  }
  const out = new Uint8Array(44 + dataBytes + padByte);
  const view = new DataView(out.buffer);

  // RIFF header
  out.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, 36 + dataBytes + padByte, true);
  out.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"

  // fmt chunk
  out.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true); // IEEE float=3, PCM=1
  view.setUint16(22, channels.length, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, bitDepth, true);

  // data chunk
  out.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataBytes, true);

  channels.forEach((samples, c) => {
    let off = 44 + c * bytesPerSample;
    if (bitDepth === 16) {
      // Quantize directly into the output WAV buffer (avoids a full-length Int16Array temp per channel).
      const chSeed = ((0x6d2b79f5 + Math.imul(c, 0x9e3779b1)) >>> 0) || 1;
      quantizePcm16TpdfHp(samples, (q) => {
        out[off] = q & 0xff;
        out[off + 1] = (q >> 8) & 0xff;
        off += frameBytes;
      }, chSeed);
    } else if (bitDepth === 24) {
      for (let i = 0; i < n; i++, off += frameBytes) {
        const s = Number.isFinite(samples[i]) ? Math.max(-1.0, Math.min(1.0, samples[i])) : 0.0;
        const q = Math.round(s * 8388607.0);
        out[off] = q & 0xff;
        out[off + 1] = (q >> 8) & 0xff;
        out[off + 2] = (q >> 16) & 0xff;
      }
    } else {
      for (let i = 0; i < n; i++, off += frameBytes) {
        view.setFloat32(off, Number.isFinite(samples[i]) ? samples[i] : 0.0, true);
      }
    }
  });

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

class Md5Hasher {
  constructor() {
    this.a0 = 0x67452301;
    this.b0 = 0xefcdab89;
    this.c0 = 0x98badcfe;
    this.d0 = 0x10325476;
    this.block = new Uint8Array(64);
    this.view = new DataView(this.block.buffer);
    this.M = new Uint32Array(16);
    this.pos = 0;
    this.totalBytes = 0;
  }

  _compress() {
    const { block, M } = this;
    for (let j = 0, o = 0; j < 16; j++, o += 4) {
      M[j] = (block[o] | (block[o + 1] << 8) | (block[o + 2] << 16) | (block[o + 3] << 24)) >>> 0;
    }
    let A = this.a0;
    let B = this.b0;
    let C = this.c0;
    let D = this.d0;
    let tmp, sum, rot;
    for (let i = 0; i < 16; i++) {
      sum = (A + ((B & C) | (~B & D)) + MD5_K[i] + M[i]) >>> 0;
      rot = MD5_S[i];
      tmp = D; D = C; C = B;
      B = (B + ((sum << rot) | (sum >>> (32 - rot)))) >>> 0;
      A = tmp;
    }
    for (let i = 16; i < 32; i++) {
      sum = (A + ((D & B) | (~D & C)) + MD5_K[i] + M[(5 * i + 1) & 15]) >>> 0;
      rot = MD5_S[i];
      tmp = D; D = C; C = B;
      B = (B + ((sum << rot) | (sum >>> (32 - rot)))) >>> 0;
      A = tmp;
    }
    for (let i = 32; i < 48; i++) {
      sum = (A + (B ^ C ^ D) + MD5_K[i] + M[(3 * i + 5) & 15]) >>> 0;
      rot = MD5_S[i];
      tmp = D; D = C; C = B;
      B = (B + ((sum << rot) | (sum >>> (32 - rot)))) >>> 0;
      A = tmp;
    }
    for (let i = 48; i < 64; i++) {
      sum = (A + (C ^ (B | ~D)) + MD5_K[i] + M[(7 * i) & 15]) >>> 0;
      rot = MD5_S[i];
      tmp = D; D = C; C = B;
      B = (B + ((sum << rot) | (sum >>> (32 - rot)))) >>> 0;
      A = tmp;
    }
    this.a0 = (this.a0 + A) >>> 0;
    this.b0 = (this.b0 + B) >>> 0;
    this.c0 = (this.c0 + C) >>> 0;
    this.d0 = (this.d0 + D) >>> 0;
  }

  /** Stream interleaved little-endian signed 16-bit PCM using a fixed 64-byte block buffer. */
  updatePcm16Interleaved(channels, nSamples) {
    const { block } = this;
    const chCount = channels.length;
    let pos = this.pos;
    if (chCount === 1) {
      const pcm = channels[0];
      for (let i = 0; i < nSamples; i++) {
        const s = pcm[i];
        block[pos++] = s & 0xff;
        block[pos++] = (s >> 8) & 0xff;
        if (pos === 64) {
          this._compress();
          pos = 0;
        }
      }
    } else {
      for (let i = 0; i < nSamples; i++) {
        for (let c = 0; c < chCount; c++) {
          const s = channels[c][i];
          block[pos++] = s & 0xff;
          block[pos++] = (s >> 8) & 0xff;
          if (pos === 64) {
            this._compress();
            pos = 0;
          }
        }
      }
    }
    this.pos = pos;
    this.totalBytes += nSamples * 2 * chCount;
  }

  digest() {
    const { block, view } = this;
    const bitLen = this.totalBytes * 8;
    let pos = this.pos;
    block[pos++] = 0x80;
    if (pos > 56) {
      block.fill(0, pos, 64);
      this._compress();
      pos = 0;
    }
    block.fill(0, pos, 56);
    view.setUint32(56, bitLen >>> 0, true);
    view.setUint32(60, Math.floor(bitLen / 4294967296) >>> 0, true);
    this._compress();

    const out = new Uint8Array(16);
    const ov = new DataView(out.buffer);
    ov.setUint32(0, this.a0, true);
    ov.setUint32(4, this.b0, true);
    ov.setUint32(8, this.c0, true);
    ov.setUint32(12, this.d0, true);
    return out;
  }
}

function flacMd5Digest(channels, nSamples) {
  const hasher = new Md5Hasher();
  hasher.updatePcm16Interleaved(channels, nSamples);
  return hasher.digest();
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

const FLAC_CHUNK_BYTES = 1024 * 1024; // 1 MiB fixed chunks avoid 2x whole-file doubling

class BitWriter {
  constructor(initialCap = FLAC_CHUNK_BYTES, chunkBytes = FLAC_CHUNK_BYTES) {
    this.chunkBytes = Math.max(4096, chunkBytes);
    this.buf = new Uint8Array(Math.max(256, initialCap));
    this.chunks = [];
    this.totalBytes = 0;
    this.byteLen = 0;
    this.frameStart = -1;
    this.acc = 0;
    this.bits = 0;
  }

  beginFrame() {
    if (this.byteLen >= this.chunkBytes) {
      this.chunks.push(this.buf.subarray(0, this.byteLen));
      this.totalBytes += this.byteLen;
      this.buf = new Uint8Array(this.chunkBytes);
      this.byteLen = 0;
    }
    this.frameStart = this.byteLen;
  }

  ensure(extraBytes) {
    if (this.byteLen + extraBytes <= this.buf.length) return;
    if (this.frameStart > 0) {
      // Flush completed frames and keep the active frame contiguous for CRC-8/16.
      const frameLen = this.byteLen - this.frameStart;
      this.chunks.push(this.buf.subarray(0, this.frameStart));
      this.totalBytes += this.frameStart;
      const next = new Uint8Array(Math.max(this.chunkBytes, frameLen + extraBytes));
      next.set(this.buf.subarray(this.frameStart, this.byteLen));
      this.buf = next;
      this.frameStart = 0;
      this.byteLen = frameLen;
      return;
    }
    let newCap = Math.max(this.buf.length * 2, this.byteLen + extraBytes);
    if (this.frameStart < 0 && newCap > this.chunkBytes) newCap = Math.max(this.chunkBytes, this.byteLen + extraBytes);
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
    const v = val >>> 0;
    let remaining = count;
    while (remaining > 0) {
      const space = 8 - this.bits;
      const take = remaining < space ? remaining : space;
      const shift = remaining - take;
      const chunk = (v >>> shift) & ((1 << take) - 1);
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
    // Integer unary quotient + stop bit + k-bit remainder (0 <= k <= 14, u >= 0).
    let q = u >>> k;
    let acc = this.acc;
    let bits = this.bits;
    if (q > 0) {
      const fill = 8 - bits;
      if (q < fill) {
        acc <<= q;
        bits += q;
      } else {
        this.ensure(1 + ((q - fill) >>> 3));
        this.buf[this.byteLen++] = acc << fill;
        q -= fill;
        while (q >= 8) {
          this.buf[this.byteLen++] = 0;
          q -= 8;
        }
        acc = 0;
        bits = q;
      }
    }
    acc = (acc << 1) | 1;
    bits++;
    if (bits === 8) {
      this.ensure(1);
      this.buf[this.byteLen++] = acc;
      acc = 0;
      bits = 0;
    }
    if (k > 0) {
      let rem = k;
      const low = u & ((1 << k) - 1);
      while (rem > 0) {
        const space = 8 - bits;
        const take = rem < space ? rem : space;
        const shift = rem - take;
        acc = (acc << take) | ((low >>> shift) & ((1 << take) - 1));
        bits += take;
        rem -= take;
        if (bits === 8) {
          this.ensure(1);
          this.buf[this.byteLen++] = acc;
          acc = 0;
          bits = 0;
        }
      }
    }
    this.acc = acc;
    this.bits = bits;
  }

  writeRiceBlock(resBuf, rOff, count, k) {
    // Tight batch Rice encoder keeping bit accumulator and buffer pointer in locals.
    const remMask = (1 << k) - 1;
    const stopBit = 1 << k;
    const kPlus1 = k + 1;
    let acc = this.acc;
    let bits = this.bits;
    for (let i = 0; i < count; i++) {
      const u = resBuf[rOff + i];
      let q = u >>> k;
      // Reserve worst-case bytes needed for unary zeros + stop bit + k remainder bits.
      const needBytes = ((bits + q + kPlus1 + 7) >>> 3) + 1;
      if (this.byteLen + needBytes > this.buf.length) {
        this.acc = acc;
        this.bits = bits;
        this.ensure(needBytes);
      }
      const buf = this.buf;
      let byteLen = this.byteLen;
      if (q > 0) {
        const fill = 8 - bits;
        if (q < fill) {
          acc <<= q;
          bits += q;
        } else {
          buf[byteLen++] = (acc << fill) & 0xff;
          q -= fill;
          while (q >= 8) {
            buf[byteLen++] = 0;
            q -= 8;
          }
          acc = 0;
          bits = q;
        }
      }
      // Append stop bit (1) + k-bit remainder (0 <= k <= 14 -> kPlus1 <= 15 bits, fits in 32-bit int with bits <= 7).
      acc = (acc << kPlus1) | stopBit | (u & remMask);
      bits += kPlus1;
      while (bits >= 8) {
        bits -= 8;
        buf[byteLen++] = (acc >>> bits) & 0xff;
      }
      acc &= (1 << bits) - 1;
      this.byteLen = byteLen;
    }
    this.acc = acc;
    this.bits = bits;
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
    const out = new Uint8Array(this.totalBytes + this.byteLen);
    let off = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      out.set(chunk, off);
      off += chunk.length;
    }
    out.set(this.buf.subarray(0, this.byteLen), off);
    return out;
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
  const count = n - order;
  const base = start + order;
  let sad = 0;
  if (order === 0) {
    for (let i = 0; i < count; i++) {
      const r = pcm[base + i];
      const u = r >= 0 ? r << 1 : -(r << 1) - 1;
      out[i] = u;
      sad += u;
    }
  } else if (order === 1) {
    for (let i = 0; i < count; i++) {
      const p = base + i;
      const r = pcm[p] - pcm[p - 1];
      const u = r >= 0 ? r << 1 : -(r << 1) - 1;
      out[i] = u;
      sad += u;
    }
  } else if (order === 2) {
    for (let i = 0; i < count; i++) {
      const p = base + i;
      const r = pcm[p] - 2 * pcm[p - 1] + pcm[p - 2];
      const u = r >= 0 ? r << 1 : -(r << 1) - 1;
      out[i] = u;
      sad += u;
    }
  } else if (order === 3) {
    for (let i = 0; i < count; i++) {
      const p = base + i;
      const r = pcm[p] - 3 * pcm[p - 1] + 3 * pcm[p - 2] - pcm[p - 3];
      const u = r >= 0 ? r << 1 : -(r << 1) - 1;
      out[i] = u;
      sad += u;
    }
  } else {
    for (let i = 0; i < count; i++) {
      const p = base + i;
      const r = pcm[p] - 4 * pcm[p - 1] + 6 * pcm[p - 2] - 4 * pcm[p - 3] + pcm[p - 4];
      const u = r >= 0 ? r << 1 : -(r << 1) - 1;
      out[i] = u;
      sad += u;
    }
  }
  return { count, sad };
}

function bestRiceParam(resU, start, count) {
  if (count === 0) return { k: 0, bits: 0 };
  const end = start + count;
  let sum = 0;
  let maxU = 0;
  for (let i = start; i < end; i++) {
    const u = resU[i];
    sum += u;
    if (u > maxU) maxU = u;
  }
  // Analytic starting estimate from mean mapped residual.
  const mean = sum / count;
  let k0 = mean > 0.5 ? Math.round(Math.log2(mean * 0.69314718)) : 0;
  k0 = Math.max(0, Math.min(14, k0));

  let bestK = k0;
  let bestBits = Infinity;
  const lo = Math.max(0, k0 - 1);
  let hi = Math.min(14, k0 + 2);
  // Ensure a single isolated click in a quiet block can still select a feasible higher k instead of falling straight to verbatim.
  while (hi < 14 && (maxU >>> hi) > 512) hi++;
  for (let k = lo; k <= hi; k++) {
    // O(1) unary overflow check avoids scanning infeasible candidates.
    if ((maxU >>> k) > 512) continue;
    let bits = 4 + count * (1 + k);
    for (let i = start; i < end; i++) bits += resU[i] >>> k;
    if (bits < bestBits) {
      bestBits = bits;
      bestK = k;
    }
  }
  return { k: bestK, bits: bestBits };
}

/**
 * Encode audio to spec-compliant 16-bit lossless FLAC (Uint8Array).
 * Includes exact STREAMINFO MD5 digest, fixed predictors 0–4 with Rice coding
 * (plus constant/verbatim fallbacks), CRC-8 frame headers and CRC-16 footers.
 */
export function encodeFlac16(audio, sr, inspectPcm) {
  const inputChannels = channelsOf(audio);
  if (inputChannels.length > 8) {
    throw new RangeError(`FLAC supports at most 8 channels (got ${inputChannels.length}).`);
  }
  const rate = Math.round(sr);
  if (!Number.isFinite(sr) || rate < 1 || rate > 655350) {
    throw new RangeError(`Invalid FLAC sample rate: ${sr} (expected 1..655350 Hz)`);
  }
  const channels = inputChannels.map((c, idx) => (
    quantizePcm16TpdfHp(c, undefined, ((0x6d2b79f5 + Math.imul(idx, 0x9e3779b1)) >>> 0) || 1)
  ));
  const nSamples = channels[0].length;
  inspectPcm?.(...channels);

  // Exact little-endian signed 16-bit PCM MD5 signature streamed in 64-byte blocks
  // (avoids allocating 2x full-length PCM byte copies on long episodes).
  const md5 = flacMd5Digest(channels, nSamples);

  const BLOCK_SIZE = 4096;
  const bw = new BitWriter(Math.min(FLAC_CHUNK_BYTES, Math.max(256, nSamples * channels.length + 128)));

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
  // sample_rate (20 bits), channels-1 (3 bits), bps-1 (5 bits = 15 -> 16-bit)
  bw.writeBits(rate, 20);
  bw.writeBits(channels.length - 1, 3);
  bw.writeBits(15, 5);
  // total_samples (36 bits)
  bw.writeBits(Math.floor(nSamples / 0x100000000) & 0x0f, 4);
  bw.writeBits(nSamples >>> 0, 32);
  // 16-byte MD5 signature
  for (let i = 0; i < 16; i++) bw.writeByte(md5[i]);

  const srCode = flacSampleRateCode(rate);
  // Fixed order 0..4 zigzag residuals on 16-bit PCM stay <= 1,048,576 (fits cleanly in Int32).
  let resBuf = new Int32Array(BLOCK_SIZE);
  let bestResBuf = new Int32Array(BLOCK_SIZE);
  let frameIndex = 0;

  for (let offset = 0; offset < nSamples; offset += BLOCK_SIZE) {
    const n = Math.min(BLOCK_SIZE, nSamples - offset);
    bw.beginFrame();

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
    bw.writeBits(channels.length - 1, 4); // channel assignment: independent
    bw.writeBits(4, 3); // sample size: 16-bit
    bw.writeBits(0, 1); // reserved

    bw.writeUtf8Uint(frameIndex++);
    if (bsCode === 6) bw.writeByte(n - 1);
    else if (bsCode === 7) bw.writeBits(n - 1, 16);

    const headerCrc = crc8(bw.buf, bw.frameStart, bw.byteLen);
    bw.writeByte(headerCrc);

    for (const pcm of channels) {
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
        bw.writeBits(0x00, 8);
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
        // Fast single-pass SAD ranking selects the winning FIXED order before partition/Rice search.
        let winOrder = 0;
        let winSad = Infinity;
        let winCount = 0;
        for (let order = 0; order <= maxOrder; order++) {
          const { count, sad } = computeFixedResidual(pcm, offset, n, order, resBuf);
          if (count <= 0) continue;
          if (sad < winSad) {
            winSad = sad;
            winOrder = order;
            winCount = count;
            const tmp = bestResBuf;
            bestResBuf = resBuf;
            resBuf = tmp;
          }
        }
        if (winCount > 0) {
          // Try partition orders 0..3 where n % (1 << p) === 0 and (n >> p) > winOrder.
          const maxPartOrder = n === BLOCK_SIZE ? 3 : 0;
          for (let pOrder = 0; pOrder <= maxPartOrder; pOrder++) {
            const nParts = 1 << pOrder;
            if (n % nParts !== 0) continue;
            const partLen = n / nParts;
            if (partLen <= winOrder) continue;

            const ks = [];
            let bits = 8 + winOrder * 16 + 2 + 4; // header + warmups + rice coding method + pOrder
            let rOff = 0;
            let feasible = true;
            for (let p = 0; p < nParts; p++) {
              const pCount = p === 0 ? partLen - winOrder : partLen;
              const res = bestRiceParam(bestResBuf, rOff, pCount);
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
              bestOrder = winOrder;
              bestPartOrder = pOrder;
              bestKs = ks;
            }
          }
        }

        if (bestOrder < 0 || !bestKs) {
          // VERBATIM subframe: 0 pad, type 000001, wasted bits 0 -> 0x02
          bw.writeBits(0x02, 8);
          for (let i = 0; i < n; i++) {
            bw.writeSignedBits(pcm[offset + i], 16);
          }
        } else {
          // FIXED subframe: 0 pad, type 001000 | order, wasted bits 0
          bw.writeBits((0x08 | bestOrder) << 1, 8);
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
            bw.writeRiceBlock(bestResBuf, rOff, pCount, k);
            rOff += pCount;
          }
        }
      }
    }
    bw.alignToByte();

    const frameCrc = crc16(bw.buf, bw.frameStart, bw.byteLen);
    bw.writeBits(frameCrc, 16);
  }

  // Exact-sized single Uint8Array (safe for ArrayBuffer transfer in Web Worker, no trailing slice copy)
  return bw.toUint8Array();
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
  if (br > 64 && rate < 16000) return 16000;
  const supported = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  if (supported.includes(rate)) return rate;
  return rate >= 46000 ? 48000 : 44100;
}

/**
 * Encode audio to CBR MP3 (e.g. 320 or 160 kbps) using vendored LAME WASM.
 */
export async function encodeMp3(audio, sr, bitrateKbps = 320, gain = 1) {
  const br = Math.round(Number(bitrateKbps) || 320);
  const srcSr = Math.round(Number(sr) || 44100);
  const targetSr = effectiveMp3SampleRate(srcSr, br);
  const channels = channelsOf(audio).map((input) => (targetSr === srcSr ? input : resampleAudio(input, srcSr, targetSr)));
  // LAME turns lower bitrates down, to 0.95 up to 160 kbps and 0.97 at 192, which would leave
  // the file under the loudness that was measured. The limiter has left room for the encoder.
  const lameScale = br <= 160 ? 0.95 : br <= 192 ? 0.97 : 1.0;
  return encodeMp3Cbr(channels, targetSr, br, gain / lameScale);
}
