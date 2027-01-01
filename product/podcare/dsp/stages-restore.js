// @ts-check
/**
 * Podcare restoration DSP stages (zero-build ES module).
 *
 * The restoration stages:
 *   1. restoreDropoutsTrack
 *   2. repairTrack           (selective declick/declip + Butterworth HPF)
 *   3. dehumTrack
 *   4. dethumpTrack
 *   5. alignSession
 *   6. denoiseTrack          (DFN3, DFN3 + DPDFNet8 or Gerkmann-Hendriks SPP + MMSE-LSA)
 *   7. dereverbTrack         (single-channel WPE)
 *
 * All track stages accept (track, cfg, ctx = {}) with track = { name, audio: Float32Array }
 * and return { audio: Float32Array, log: string, metrics: object }.
 * alignSession accepts (session, cfg, ctx = {}) with session = { sr, tracks }
 * and returns { tracks: Array, log: string, metrics: object }.
 */

import { DRY_T60_S, estimateSubbandT60, estimateT60, rumbleEnvelope } from './recording.js';
export { estimateT60 };

import {
  normalizeConfig,
  stageStrength,
  repairMix,
  dbToLin,
  repairDeclickThreshold,
  repairDeclipThreshold,
  dfAttenLimDb,
  wpeTaps,
  wpeIterations,
  dereverbTailDb,
  dropoutMaxGapMs,
  dethumpMarginDb,
  dethumpDepthDb,
  blockRms,
  filteredEnergy,
  percentile,
  smoothGain,
  processChunked,
  resampleAudio,
  rfft,
  irfft,
  stft,
  istft,
  butterworthSos,
  sosfiltfilt,
} from './core.js';
import { denoiseDeepFilterNet3 } from '../vendor/deepfilternet3.js';
import { adaptiveLevelEnvelope, applyLevelEnvelope, mixEstimates } from './denoise-mix.js';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function checkAbort(ctx) {
  if (ctx && typeof ctx.checkAbort === 'function') {
    ctx.checkAbort();
  }
}

function chunkProgressFn(ctx) {
  if (!ctx || typeof ctx.onProgress !== 'function') return undefined;
  return (done, total) => ctx.onProgress(total > 0 ? done / total : 1.0);
}

function meanEnergy(audio) {
  const n = audio.length;
  if (n === 0) return 0.0;
  let sum = 0.0;
  for (let i = 0; i < n; i++) {
    const v = audio[i];
    sum += v * v;
  }
  return sum / n;
}

function maxAbs(audio) {
  let m = 0.0;
  for (let i = 0; i < audio.length; i++) {
    const a = Math.abs(audio[i]);
    if (a > m) m = a;
  }
  return m;
}

const AR_ITERATIONS = 3;
const JANSSEN_MAX_ITERATIONS = 5;
const LPC_MAX_REF = 0.99999;
// Fade only the analysis window. A hard edge biases autocorrelation toward short lags
// and flattens the peaks of a clipped vowel. Never window the observed samples in the solve.
const DECLIP_TAPER = Float64Array.from({ length: 212 }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / 212));

/** Levinson-Durbin forward LPC coefficients: x[n] ~= sum_{k=0}^{order-1} a[k] * x[n-1-k]. */
function lpcCoeffs(x, order, regRel = 0.0) {
  const n = x.length;
  const a = new Float64Array(order);
  if (n <= order + 1) return a;

  const r = new Float64Array(order + 1);
  for (let lag = 0; lag <= order; lag++) {
    let s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
    const lim = n - lag;
    const lim4 = lim & ~3;
    let i = 0;
    for (; i < lim4; i += 4) {
      s0 += x[i] * x[i + lag];
      s1 += x[i + 1] * x[i + 1 + lag];
      s2 += x[i + 2] * x[i + 2 + lag];
      s3 += x[i + 3] * x[i + 3 + lag];
    }
    let sum = (s0 + s1) + (s2 + s3);
    for (; i < lim; i++) sum += x[i] * x[i + lag];
    r[lag] = sum;
  }
  if (r[0] <= 1e-12 || !Number.isFinite(r[0])) return a;
  if (regRel > 0.0) {
    r[0] *= 1.0 + regRel;
  }

  const newA = new Float64Array(order);
  let e = r[0];
  for (let k = 0; k < order; k++) {
    let acc = r[k + 1];
    for (let m = 0; m < k; m++) {
      acc -= a[m] * r[k - m];
    }
    const ref = acc / e;
    if (!Number.isFinite(ref) || Math.abs(ref) >= LPC_MAX_REF) break;
    newA[k] = ref;
    for (let m = 0; m < k; m++) {
      newA[m] = a[m] - ref * a[k - 1 - m];
    }
    for (let m = 0; m <= k; m++) {
      a[m] = newA[m];
    }
    e *= 1.0 - ref * ref;
    if (e <= 1e-12) break;
  }
  return a;
}

// ---------------------------------------------------------------------------
// 1. Dropout / short-gap restoration
// ---------------------------------------------------------------------------

const DO_FILL_SR = 16000;
const DO_FILL_CONTEXT_S = 0.1;
const DO_FILL_MARGIN = 3;
const DO_AR_ORDER = 256;
const DO_MAX_FILL_PER_MIN_S = 1.2;

// A real packet loss drops *below* the room tone. A consonant closure, breath or end of
// a syllable can be 25 dB down on the surrounding speech and still be perfectly intact.
function findDropouts(audio, sr, maxGapS) {
  const hop = Math.max(1, Math.round(0.001 * sr));
  const levels = blockRms(audio, hop);
  if (levels.length < 8) return [];
  // Bound percentile work on long shows. Walk whole quiet runs once, even minutes of silence.
  const stride = Math.ceil(levels.length / 60000);
  const probe = stride === 1 ? levels
    : Float32Array.from({ length: Math.ceil(levels.length / stride) }, (_, i) => levels[i * stride]);
  const active = Math.max(dbToLin(-55), percentile(probe, 90) * dbToLin(-28));
  const ceiling = Math.min(dbToLin(-82), Math.max(dbToLin(-94), percentile(probe, 5) * dbToLin(-8)));
  const minLen = Math.round(0.003 * sr);
  const maxLen = Math.round(maxGapS * sr);
  const out = [];
  for (let j = 0; j < levels.length;) {
    // Use negated comparison so NaN/non-finite RMS blocks advance j instead of looping forever.
    if (!(levels[j] <= ceiling)) { j++; continue; }
    const i = j;
    let floor = 0;
    while (j < levels.length && levels[j] <= ceiling) floor = Math.max(floor, levels[j++]);
    const length = (j - i) * hop;
    if (!i || j === levels.length || length < minLen - 2 * hop || length > maxLen) continue;
    const before = levels.subarray(Math.max(0, i - 300), i);
    const after = levels.subarray(j, j + 300);
    const nearby = Math.min(percentile(before, 50), percentile(after, 50));
    if (nearby < active || floor > nearby * dbToLin(-25)) continue;
    if (Math.min(maxAbs(before.subarray(-8)), maxAbs(after.subarray(0, 8))) < nearby * dbToLin(-18)) continue;

    // Find the actual samples at the seams. A 1 ms error rotates a 250 Hz vowel by 90 degrees.
    let start = i * hop;
    let end = j * hop;
    const quiet = 4 * floor;
    while (start > (i - 1) * hop && Math.abs(audio[start - 1]) <= quiet) start--;
    while (end < (j + 1) * hop && Math.abs(audio[end]) <= quiet) end++;
    if (start === (i - 1) * hop || end === (j + 1) * hop) continue;
    if (end - start >= minLen && end - start <= maxLen) out.push([start, end]);
  }
  return out;
}

// Normalized autocorrelation at equal overlap. A parabolic peak gives a fractional period,
// important when continuing multiple cycles of a vowel across an off-grid gap.
function pitchPeriod(x, sr) {
  const window = Math.round(0.024 * sr);
  const lo = Math.floor(sr / 450);
  const hi = Math.ceil(sr / 65);
  if (x.length < window + hi) return 0;
  let mean = 0;
  for (let i = x.length - window - hi; i < x.length; i++) mean += x[i];
  mean /= window + hi;
  const rho = new Float64Array(hi + 1);
  const start = x.length - window;
  let best = 0;
  for (let lag = lo - 1; lag <= hi; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = start; i < x.length; i++) {
      const a = x[i] - mean, b = x[i - lag] - mean;
      xx += a * a;
      yy += b * b;
      xy += a * b;
    }
    rho[lag] = xy / Math.sqrt(xx * yy + 1e-24);
    if (lag > lo && rho[lag - 1] >= rho[lag - 2] && rho[lag - 1] > rho[lag]) {
      best = Math.max(best, rho[lag - 1]);
    }
  }
  for (let k = lo; k < hi; k++) {
    const a = rho[k - 1], b = rho[k], c = rho[k + 1];
    if (b >= Math.max(0.8, best - 0.035) && b >= a && b > c) return k + 0.5 * (a - c) / (a - 2 * b + c);
  }
  return 0;
}

function catmullRomSample(x, t) {
  const n = x.length;
  if (t <= 0) return x[0];
  if (t >= n - 1) return x[n - 1];
  const i = Math.floor(t);
  const f = t - i;
  const p0 = x[i > 0 ? i - 1 : 0];
  const p1 = x[i];
  const p2 = x[i + 1 < n ? i + 1 : n - 1];
  const p3 = x[i + 2 < n ? i + 2 : n - 1];
  const a0 = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
  const a1 = p0 - 2.5 * p1 + 2.0 * p2 - 0.5 * p3;
  const a2 = -0.5 * p0 + 0.5 * p2;
  return ((a0 * f + a1) * f + a2) * f + p1;
}

function repeatCycle(x, period, cycles) {
  const phase = cycles - Math.floor(cycles);
  const at = x.length - (1 - phase) * period;
  const last = catmullRomSample(x, at);
  return last + Math.sin(0.5 * Math.PI * phase) ** 2 * (catmullRomSample(x, at - period) - last);
}

function tailRms(x, period) {
  const win = Math.min(x.length, Math.max(1, Math.round(2 * period)));
  let sum = 0.0;
  for (let i = x.length - win; i < x.length; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / win);
}

function bestPhaseLag(fwd, bwd, maxLag) {
  const n = fwd.length;
  if (n < 8 || maxLag < 1) return 0;
  const corrAt = (lag) => {
    const i0 = Math.max(0, -lag);
    const i1 = Math.min(n, n - lag);
    let xy = 0.0, xx = 0.0, yy = 0.0;
    for (let i = i0; i < i1; i++) {
      const a = fwd[i + lag];
      const b = bwd[i];
      xy += a * b;
      xx += a * a;
      yy += b * b;
    }
    return xy / Math.sqrt(xx * yy + 1e-24);
  };
  const r0 = corrAt(0);
  if (r0 > 0.92) return 0;
  let bestLag = 0;
  let bestR = r0;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    if (lag === 0) continue;
    const r = corrAt(lag);
    if (r > bestR) {
      bestR = r;
      bestLag = lag;
    }
  }
  return bestR > 0.5 && bestR > r0 + 0.05 ? bestLag : 0;
}

// Blend two pitch-synchronous continuations with cross-correlation phase locking and
// amplitude-envelope matching across the gap. Integrate a linear glide in pitch between
// the two edges. Unvoiced or uncertain passages use the two-sided AR fit below.
function fillVoiced(audio, sr, start, end) {
  const n = end - start;
  const context = Math.ceil(sr * 0.04);
  const left = audio.subarray(Math.max(0, start - context), start);
  const right = audio.slice(end, end + context).reverse();
  const a = pitchPeriod(left, sr);
  const b = pitchPeriod(right, sr);
  if (!a || !b || Math.abs(Math.log(a / b)) > 0.25) return false;
  const slope = (1 / b - 1 / a) / (2 * n);
  const denom = Math.max(1, n - 1);

  const fwd = new Float64Array(n);
  const bwd = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = n - 1 - i;
    fwd[i] = repeatCycle(left, a, i / a + slope * i * i);
    bwd[i] = repeatCycle(right, b, j / b - slope * j * j);
  }

  const maxLag = Math.min(Math.floor(0.45 * Math.min(a, b)), Math.floor(0.35 * n));
  const lag = bestPhaseLag(fwd, bwd, maxLag);
  if (lag !== 0) {
    for (let i = 0; i < n; i++) {
      const j = n - 1 - i;
      const t = i / denom;
      const iAdj = i + lag * t;
      const jAdj = j + lag * (1.0 - t);
      fwd[i] = repeatCycle(left, a, iAdj / a + slope * iAdj * iAdj);
      bwd[i] = repeatCycle(right, b, jAdj / b - slope * jAdj * jAdj);
    }
  }

  const rmsL = tailRms(left, a);
  const rmsR = tailRms(right, b);
  const matchEnv = rmsL > 1e-7 && rmsR > 1e-7;
  for (let i = 0; i < n; i++) {
    const t = i / denom;
    let f = fwd[i];
    let g = bwd[i];
    if (matchEnv) {
      const target = rmsL + (rmsR - rmsL) * t;
      const gF = Math.max(0.35, Math.min(2.8, target / rmsL));
      const gB = Math.max(0.35, Math.min(2.8, target / rmsR));
      f *= gF;
      g *= gB;
    }
    const w = Math.sin(0.5 * Math.PI * t) ** 2;
    audio[start + i] = f + w * (g - f);
  }
  return true;
}

/**
 * Least-squares autoregressive interpolation (Janssen, Veldhuis and Vries 1986): the samples
 * s[idx[...]] that make the whole segment best fit one AR model, re-estimated from each result.
 * Without `side` the samples are unknown. With it they are clipped peaks: they start from their
 * present value and may only move outward from it (up for side > 0, down for side < 0).
 */
function arInterpolate(s, idx, order, side = null) {
  const m = idx.length;
  const bw = Math.min(order, m - 1);
  const w = bw + 1;
  const a = new Float64Array(order + 1);
  const b = new Float64Array(order + 1);
  const chol = new Float64Array(m * w);
  const x = new Float64Array(m);
  const bound = new Float64Array(m);
  const prevVal = new Float64Array(m);
  const analysis = side ? new Float64Array(s.length) : s;
  const left = new Int32Array(m);
  let first = 0;
  for (let u = 0; u < m; u++) {
    // Unknowns farther than the AR order apart have no common prediction equation.
    while (idx[u] - idx[first] > order) first++;
    left[u] = first;
    bound[u] = s[idx[u]];
    if (!side) s[idx[u]] = 0.0;
  }
  const maxIter = side ? JANSSEN_MAX_ITERATIONS : AR_ITERATIONS;
  for (let iter = 0; iter < maxIter; iter++) {
    if (side) {
      analysis.set(s);
      const fade = Math.min(DECLIP_TAPER.length, s.length >> 1);
      for (let i = 0; i < fade; i++) {
        analysis[i] *= DECLIP_TAPER[i];
        analysis[s.length - 1 - i] *= DECLIP_TAPER[i];
      }
    }
    const coeffs = lpcCoeffs(analysis, order, side ? 1e-6 : 1e-5);
    a[0] = 1.0;
    for (let k = 0; k < order; k++) a[k + 1] = -coeffs[k];
    for (let l = 0; l <= order; l++) {
      let acc = 0.0;
      for (let k = 0; k + l <= order; k++) acc += a[k] * a[k + l];
      b[l] = acc;
    }
    for (let u = 0; u < m; u++) {
      prevVal[u] = s[idx[u]];
      s[idx[u]] = 0.0;
    }
    for (let u = 0; u < m; u++) {
      let acc = 0.0;
      const t = idx[u];
      const lMax = Math.min(order, Math.max(t, s.length - 1 - t));
      for (let l = 1; l <= lMax; l++) {
        acc -= b[l] * ((t - l >= 0 ? s[t - l] : 0.0) + (t + l < s.length ? s[t + l] : 0.0));
      }
      x[u] = acc;
    }
    // Banded Cholesky of the matrix b[|idx[u] - idx[v]|]; row u keeps columns u-bw..u.
    for (let u = 0; u < m; u++) {
      const row = u * w;
      const kLo = left[u];
      for (let v = kLo; v <= u; v++) {
        let acc = b[idx[u] - idx[v]];
        const rowV = v * w;
        for (let k = kLo; k < v; k++) {
          acc -= chol[row + k - u + bw] * chol[rowV + k - v + bw];
        }
        chol[row + v - u + bw] = v < u ? acc / chol[rowV + bw] : Math.sqrt(Math.max(acc, 1e-9 * b[0]));
      }
    }
    for (let u = 0; u < m; u++) {
      const row = u * w;
      let acc = x[u];
      for (let k = left[u]; k < u; k++) acc -= chol[row + k - u + bw] * x[k];
      x[u] = acc / chol[row + bw];
    }
    for (let u = m - 1; u >= 0; u--) {
      let acc = x[u];
      const kHi = Math.min(m - 1, u + bw);
      for (let k = u + 1; k <= kHi; k++) acc -= chol[k * w + u - k + bw] * x[k];
      x[u] = acc / chol[u * w + bw];
    }
    let stepSq = 0.0;
    let valSq = 0.0;
    for (let u = 0; u < m; u++) {
      let v = x[u];
      if (!Number.isFinite(v)) v = bound[u];
      if (side) {
        // A very long plateau can be poorly constrained. Bound extrapolation to ~11 dB.
        const floor = Math.abs(bound[u]);
        v = side[u] * Math.min(3.5 * floor, Math.max(floor, side[u] * v));
      }
      const diff = v - prevVal[u];
      stepSq += diff * diff;
      valSq += v * v;
      s[idx[u]] = v;
    }
    if (side && iter >= 2 && stepSq <= 1e-6 * (valSq + 1e-18)) break;
  }
}

function indexRange(from, to) {
  const idx = new Int32Array(to - from);
  for (let i = 0; i < idx.length; i++) idx[i] = from + i;
  return idx;
}

/** Fills audio[start..end) from both sides, at a reduced rate so the model can span a pitch period. */
function fillGap(audio, sr, start, end) {
  if (fillVoiced(audio, sr, start, end)) return;
  const dec = Math.max(1, Math.round(sr / DO_FILL_SR));
  const ctxSamp = Math.floor(DO_FILL_CONTEXT_S * sr / dec) * dec;
  const lo = Math.max(0, start - ctxSamp);
  const hi = Math.min(audio.length, end + ctxSamp);
  const seg = audio.subarray(lo, hi);
  const low = Float64Array.from(dec > 1 ? resampleAudio(seg, sr, sr / dec) : seg);
  // The decimation filter smears the hole's edges a few samples outward.
  const g0 = Math.max(0, Math.floor((start - lo) / dec) - DO_FILL_MARGIN);
  const g1 = Math.min(low.length, Math.ceil((end - lo) / dec) + DO_FILL_MARGIN);
  const order = Math.min(DO_AR_ORDER, (low.length - (g1 - g0)) >> 2);
  if (order < 2) return;
  arInterpolate(low, indexRange(g0, g1), order);
  const fill = dec > 1 ? resampleAudio(Float32Array.from(low), sr / dec, sr) : low;
  const limit = 1.25 * maxAbs(seg);
  const clampFill = (v) => Math.max(-limit, Math.min(limit, v));
  const xf = Math.max(0, Math.min(Math.round(0.0005 * sr), start - lo, hi - end, lo + fill.length - end));
  if (xf >= 2) {
    for (let k = 0; k < xf; k++) {
      const i = start - xf + k;
      const w = 0.5 - 0.5 * Math.cos(Math.PI * (k + 1) / (xf + 1));
      audio[i] += w * (clampFill(fill[i - lo]) - audio[i]);
    }
  }
  const fillLast = fill.length - 1;
  for (let i = start; i < end; i++) audio[i] = clampFill(fill[Math.min(fillLast, Math.max(0, i - lo))]);
  if (xf >= 2) {
    for (let k = 0; k < xf; k++) {
      const i = end + k;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * (k + 1) / (xf + 1));
      audio[i] += w * (clampFill(fill[i - lo]) - audio[i]);
    }
  }
}

export function restoreDropoutsTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const maxGapS = dropoutMaxGapMs(c) / 1000.0;
  if (maxGapS <= 0.0 || track.audio.length === 0) {
    return {
      audio: track.audio,
      log: `dropouts: ${track.name} — skipped`,
      metrics: { gapsDetected: 0, gapsFilled: 0, filledMs: 0 },
    };
  }
  checkAbort(ctx);
  const gaps = findDropouts(track.audio, c.sr, maxGapS);
  if (gaps.length === 0) {
    return {
      audio: track.audio,
      log: `dropouts: ${track.name} — none detected`,
      metrics: { gapsDetected: 0, gapsFilled: 0, filledMs: 0 },
    };
  }

  const audio = new Float32Array(track.audio);
  const budgetS = DO_MAX_FILL_PER_MIN_S * (audio.length / c.sr / 60.0);
  let filledS = 0.0;
  let nFilled = 0;
  let budgetReached = false;
  for (let g = 0; g < gaps.length; g++) {
    if ((g & 7) === 0) checkAbort(ctx);
    const [start, end] = gaps[g];
    const dur = (end - start) / c.sr;
    if (filledS + dur > budgetS) {
      budgetReached = true;
      break;
    }
    fillGap(audio, c.sr, start, end);
    filledS += dur;
    nFilled++;
  }
  if (nFilled === 0) {
    return {
      audio: track.audio,
      log: `dropouts: ${track.name} — ${gaps.length} candidate(s) exceeded fill budget (${budgetS.toFixed(2)}s)`,
      metrics: { gapsDetected: gaps.length, gapsFilled: 0, filledMs: 0, budgetReached },
    };
  }
  const suffix = budgetReached
    ? ` (budget ${budgetS.toFixed(1)}s reached, ${gaps.length - nFilled} left unfilled)`
    : '';
  return {
    audio,
    log: `dropouts: ${track.name} — filled ${nFilled} gap(s), ${(filledS * 1000).toFixed(0)} ms total${suffix}`,
    metrics: { gapsDetected: gaps.length, gapsFilled: nFilled, filledMs: filledS * 1000, budgetReached },
  };
}

// ---------------------------------------------------------------------------
// 2. Distortion repair: selective declick + declip + HPF
// ---------------------------------------------------------------------------

const CLICK_OVER_PITCH = 4;
const CLICK_OVER_NEIGHBOURS = 3;
const CLICK_MAX_S = 0.000125;
const CLICK_NEIGHBOUR_S = 0.002;

// Partition a scratch buffer at one rank. Almost every speech frame can be
// ruled out using just its 99th percentile, without sorting 2,032 residuals.
function residualAt(values, rank, length) {
  let lo = 0, hi = length - 1;
  for (let pass = 0; lo < hi; pass++) {
    if (pass === 24) {
      values.subarray(lo, hi + 1).sort();
      break;
    }
    const a = values[lo], b = values[(lo + hi) >> 1], c = values[hi];
    const pivot = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    let i = lo, j = hi;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i > j) break;
      const tmp = values[i];
      values[i++] = values[j];
      values[j--] = tmp;
    }
    if (rank <= j) hi = j;
    else if (rank >= i) lo = i;
    else break;
  }
  return values[rank];
}

/**
 * Selective impulse declicker using local AR prediction error
 * (order 16, 2048-sample windows with 1024-sample inner hop).
 *
 * Uses a clean-history substitution during detection to eliminate AR ringing
 * tails and MAD scale estimation for Gaussian-noise invariance. A click is a
 * few samples that stand clear of everything within 2 ms: the burst of a
 * consonant is longer and sits in its own noise, and must stay.
 * Only flagged click intervals are replaced, by AR interpolation.
 */
function selectiveDeclick(audio, sr, threshold, ctx = {}, clear = false) {
  const n = audio.length;
  const order = 16;
  const win = 2048;
  const hop = 1024;
  const pad = (win - hop) >> 1; // 512 samples context on each side
  if (n < win) return { audio, count: 0, samples: 0 };

  const maxBurst = Math.max(2, Math.round(CLICK_MAX_S * sr));
  const neighbours = Math.round(CLICK_NEIGHBOUR_S * sr);
  const mergeGap = 2;
  const flagged = [];
  const wBuf = new Float64Array(win);
  const absRes = new Float64Array(win);
  const cleanHist = new Float64Array(win);
  const errs = new Float64Array(win);
  const inClick = new Uint8Array(win);

  for (let start = 0; start < n; start += hop) {
    if (((start / hop) & 15) === 0) checkAbort(ctx);
    const wStart = Math.max(0, start - pad);
    const wEnd = Math.min(n, start + hop + pad);
    const wLen = wEnd - wStart;
    if (wLen < order * 4) continue;

    let energy = 0.0;
    for (let i = 0; i < wLen; i++) {
      const v = audio[wStart + i];
      wBuf[i] = v;
      cleanHist[i] = v;
      energy += v * v;
    }
    const rms = Math.sqrt(energy / wLen);
    if (rms < 1e-7) continue;

    const a = lpcCoeffs(wBuf.subarray(0, wLen), order, 1e-8);
    // Hoist the 16 LPC coefficients into locals to eliminate inner-loop bounds checks.
    const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3];
    const a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7];
    const a8 = a[8], a9 = a[9], a10 = a[10], a11 = a[11];
    const a12 = a[12], a13 = a[13], a14 = a[14], a15 = a[15];
    // Compute forward residual across the whole window for MAD scale estimate.
    let resCount = 0, maxResidual = 0;
    for (let i = order; i < wLen; i++) {
      const pred = a0 * wBuf[i - 1] + a1 * wBuf[i - 2] + a2 * wBuf[i - 3] + a3 * wBuf[i - 4]
        + a4 * wBuf[i - 5] + a5 * wBuf[i - 6] + a6 * wBuf[i - 7] + a7 * wBuf[i - 8]
        + a8 * wBuf[i - 9] + a9 * wBuf[i - 10] + a10 * wBuf[i - 11] + a11 * wBuf[i - 12]
        + a12 * wBuf[i - 13] + a13 * wBuf[i - 14] + a14 * wBuf[i - 15] + a15 * wBuf[i - 16];
      const residual = Math.abs(wBuf[i] - pred);
      absRes[resCount++] = residual;
      if (residual > maxResidual) maxResidual = residual;
    }
    // The clean-history predictor is identical up to the first detected click.
    // If even the largest raw residual cannot trigger it, the second scan is redundant.
    const rank = Math.floor(0.99 * (resCount - 1));
    const pitchLimit = CLICK_OVER_PITCH * residualAt(absRes, rank, resCount);
    if (maxResidual <= pitchLimit) continue;
    const mid = resCount >> 1;
    let mad = residualAt(absRes, mid, rank);
    if (!(resCount & 1)) {
      let lower = 0;
      for (let i = 0; i < mid; i++) lower = Math.max(lower, absRes[i]);
      mad = 0.5 * (lower + mad);
    }
    // 1.4826 * MAD estimates Gaussian std; floor protects float32 quantization on pure tones.
    const sigma = Math.max(1.4826 * mad, 0.005 * rms, 1e-5);
    // Voiced speech has a residual spike every pitch period; a click has to stand clear of those too.
    const limit = Math.max(threshold * sigma, pitchLimit);
    if (maxResidual <= limit) continue;

    // Clean-buffer forward scan so an impulse doesn't ring into subsequent samples.
    // Scan past evalEnd so runs spanning the hop edge are measured at true length
    // and have their neighbourhood.
    const evalStart = Math.max(order, start - wStart);
    const evalEnd = Math.min(wLen, start + hop - wStart);
    const scanEnd = Math.min(wLen, evalEnd + maxBurst + 1 + neighbours);
    let inRun = false;
    let runStart = 0;
    let consecClean = 0;
    const runs = [];
    inClick.fill(0);
    const closeRun = (runEnd) => {
      if (runEnd - runStart > maxBurst) return;
      runs.push([runStart, runEnd]);
      inClick.fill(1, runStart, runEnd);
    };
    for (let i = order; i < scanEnd; i++) {
      const pred = a0 * cleanHist[i - 1] + a1 * cleanHist[i - 2] + a2 * cleanHist[i - 3] + a3 * cleanHist[i - 4]
        + a4 * cleanHist[i - 5] + a5 * cleanHist[i - 6] + a6 * cleanHist[i - 7] + a7 * cleanHist[i - 8]
        + a8 * cleanHist[i - 9] + a9 * cleanHist[i - 10] + a10 * cleanHist[i - 11] + a11 * cleanHist[i - 12]
        + a12 * cleanHist[i - 13] + a13 * cleanHist[i - 14] + a14 * cleanHist[i - 15] + a15 * cleanHist[i - 16];
      const err = Math.abs(wBuf[i] - pred);
      errs[i] = err;
      if (err > limit) {
        if (!inRun) {
          inRun = true;
          runStart = i;
        }
        consecClean = 0;
        cleanHist[i] = pred;
      } else {
        cleanHist[i] = wBuf[i];
        if (inRun) {
          consecClean++;
          if (consecClean > mergeGap) {
            closeRun(i - consecClean + 1);
            inRun = false;
            consecClean = 0;
          }
        }
      }
    }
    // Only close a run cleanly if it ended before the window edge.
    if (inRun && scanEnd < wLen) closeRun(scanEnd - consecClean);

    for (let r = 0; r < runs.length; r++) {
      const [rs, re] = runs[r];
      if (rs >= evalEnd || re <= evalStart) continue;
      // Require clean margin on both sides inside the window.
      if (rs < order || re + order > wLen) continue;
      let peak = 0.0;
      for (let i = rs; i < re; i++) peak = Math.max(peak, errs[i]);
      // Other clicks nearby do not count as surroundings: glitches come in groups.
      let around = 0.0;
      const lo = Math.max(order, rs - neighbours);
      const hi = Math.min(scanEnd, re + neighbours);
      for (let i = lo; i < hi; i++) {
        if (!inClick[i] && errs[i] > around) around = errs[i];
      }
      if (peak < CLICK_OVER_NEIGHBOURS * around) continue;
      flagged.push([wStart + rs, wStart + re]);
    }
  }

  if (flagged.length === 0) return { audio, count: 0, samples: 0 };

  // Sort & merge overlapping flagged intervals across adjacent hops.
  flagged.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (let i = 0; i < flagged.length; i++) {
    const [s, e] = flagged[i];
    if (merged.length && s <= merged[merged.length - 1][1] + mergeGap) {
      if (e > merged[merged.length - 1][1]) merged[merged.length - 1][1] = e;
    } else {
      merged.push([s, e]);
    }
  }

  const out = new Float32Array(audio);
  let totalRepaired = 0;
  let repaired = 0;
  // Isolated sharp consonants can look like tiny digital impulses. On a
  // clean track require a significant change before replacing samples.
  const minimum = clear ? maxAbs(audio) * 0.1 : 0;
  const ctxHalf = 256;
  for (let idx = 0; idx < merged.length; idx++) {
    const [s, e] = merged[idx];
    const cStart = Math.max(0, s - ctxHalf);
    const seg = Float64Array.from(out.subarray(cStart, Math.min(n, e + ctxHalf)));
    arInterpolate(seg, indexRange(s - cStart, e - cStart), 2 * order);
    if (minimum) {
      let error = 0;
      for (let i = s; i < e; i++) error = Math.max(error, Math.abs(out[i] - seg[i - cStart]));
      if (error < minimum) continue;
    }
    for (let i = s; i < e; i++) out[i] = seg[i - cStart];
    totalRepaired += e - s;
    repaired++;
  }

  return { audio: repaired ? out : audio, count: repaired, samples: totalRepaired };
}

const DECLIP_ORDER = 80;
const DECLIP_BLOCK = 768;
const DECLIP_CONTEXT = 512;

/**
 * Selective flat-top declipper.
 * Detects flat runs at local extrema that the slopes on both sides would
 * overshoot by more than the strength-scaled threshold (14..6 mapped to
 * 2.1%..0.9% of peak), staying bit-transparent on clean sine (including
 * low-frequency or half-sample shifted), clean noise, and clean speech.
 * The runs are rebuilt together, block by block, as the peaks that best fit
 * the AR model of the sound around them and lie beyond the flat top.
 */
function selectiveDeclip(audio, sr, threshold, ctx = {}) {
  const n = audio.length;
  if (n < 16) return { audio, count: 0, samples: 0 };
  const peak = maxAbs(audio);
  if (peak < 1e-4) return { audio, count: 0, samples: 0 };

  // Anchor levelFloor and overshoot scaling to active program peaks rather than a
  // single isolated click or mic bump (which would otherwise blind declipping).
  let refPeak = peak;
  const blockSize = Math.max(1, Math.round(0.05 * sr));
  const nBlocks = Math.floor(n / blockSize);
  if (nBlocks >= 8) {
    const activePeaks = [];
    for (let b = 0; b < nBlocks; b++) {
      let bp = 0.0;
      const base = b * blockSize;
      for (let k = 0; k < blockSize; k++) {
        const a = Math.abs(audio[base + k]);
        if (a > bp) bp = a;
      }
      if (bp > 1e-4) activePeaks.push(bp);
    }
    if (activePeaks.length >= 4) {
      refPeak = Math.max(1e-4, Math.min(peak, percentile(activePeaks, 95)));
    }
  }

  const clipEps = Math.max(2e-5, 5e-5 * refPeak);
  const maxRun = Math.max(16, Math.round(0.02 * sr));
  // Strength 0 (14) -> 2.1% overshoot; strength 0.8 (7.6) -> 1.14%; strength 1.0 (6) -> 0.9%.
  const minOvFrac = threshold * 0.0015;
  const levelFloor = 0.5 * refPeak;

  const clips = [];
  let samples = 0;
  let i = 2;
  while (i < n - 2) {
    if ((i & 0xffff) === 0) checkAbort(ctx);
    const v = audio[i];
    if (Math.abs(v) < levelFloor) {
      i++;
      continue;
    }
    if (Math.abs(audio[i + 1] - v) > clipEps) {
      i++;
      continue;
    }
    // Expand flat plateau.
    let j = i + 1;
    while (j < n - 2 && Math.abs(audio[j] - v) <= clipEps) {
      j++;
    }
    const runLen = j - i;
    const side = v > 0 ? 1 : -1;
    const nearFull = Math.abs(v) >= 0.999;
    // Require >= 3 consecutive identical/flat samples, or >= 2 at full-scale ceiling.
    if ((runLen >= 3 || (nearFull && runLen >= 2)) && runLen <= maxRun) {
      const rise = side * (audio[i - 1] - audio[i - 2]);
      const fall = side * (audio[j] - audio[j + 1]);
      const isExtremum = side * (v - audio[i - 1]) > clipEps && side * (v - audio[j]) > clipEps;
      // A parabola through the slopes on both sides tops the plateau by this much.
      const overshoot = (Math.max(rise, 0.0) + Math.max(fall, 0.0)) * (runLen + 1) / 8.0;
      if (isExtremum && overshoot / refPeak >= minOvFrac) {
        clips.push([i, j, side]);
        samples += runLen;
      }
    }
    i = j;
  }

  // Soft-clip shoulder pass: catches tanh/cubic saturation peaks whose center is
  // flattened relative to steep flanks (clean sines obey d2/d1 <= 3.0 strictly).
  const softEps = Math.max(1e-4, 0.002 * refPeak);
  const softFloor = 0.65 * refPeak;
  const softRatioThr = 4.8 + (threshold - 6.0) * 0.55;
  const softH = Math.max(4, Math.round(sr / 10000));
  const softMinRun = Math.max(4, Math.round(0.0001 * sr));
  const softCands = [];
  let hardPtr = 0;
  let si = 2 * softH + 2;
  const siEnd = n - 2 * softH - 2;
  while (si < siEnd) {
    if ((si & 0xffff) === 0) checkAbort(ctx);
    const v = audio[si];
    if (Math.abs(v) < softFloor) {
      si++;
      continue;
    }
    while (hardPtr < clips.length && clips[hardPtr][1] <= si) hardPtr++;
    if (hardPtr < clips.length && clips[hardPtr][0] <= si && si < clips[hardPtr][1]) {
      si = clips[hardPtr][1];
      continue;
    }
    let sj = si + 1;
    let loV = v;
    let hiV = v;
    let pIdx = si;
    const s = v > 0 ? 1 : -1;
    while (sj < siEnd) {
      const w = audio[sj];
      if (Math.abs(w - v) > softEps && Math.max(hiV, w) - Math.min(loV, w) > softEps * 1.5) break;
      if (w < loV) loV = w;
      if (w > hiV) hiV = w;
      if (s * w > s * audio[pIdx]) pIdx = sj;
      sj++;
    }
    const runLen = sj - si;
    if (runLen >= softMinRun && runLen <= maxRun) {
      let overlapsHard = false;
      for (let hp = hardPtr; hp < clips.length && clips[hp][0] < sj; hp++) {
        if (clips[hp][1] > si) { overlapsHard = true; break; }
      }
      if (!overlapsHard) {
        const pv = audio[pIdx];
        const pL = Math.max(2 * softH, si - softH);
        const pR = Math.min(n - 1 - 2 * softH, sj - 1 + softH);
        const d1 = s * (pv - 0.5 * (audio[si - 1] + audio[sj]));
        const d2 = s * (0.5 * (audio[si - 1] + audio[sj]) - 0.5 * (audio[pL] + audio[pR]));
        const slopeL = s * (audio[si - 1] - audio[pL]) / Math.max(1, si - 1 - pL);
        const slopeR = s * (audio[sj] - audio[pR]) / Math.max(1, pR - sj);
        const ov = (Math.max(slopeL, 0.0) + Math.max(slopeR, 0.0)) * (runLen + 1) / 8.0;
        if (s * (pv - audio[si - 1]) > 0.0 && s * (pv - audio[sj]) > 0.0 &&
            d2 > 0.008 * refPeak && d2 / Math.max(d1, 1e-9 * refPeak) >= softRatioThr &&
            ov / refPeak >= minOvFrac) {
          softCands.push([si, sj, s, Math.abs(pv), runLen]);
        }
      }
    }
    si = sj;
  }
  if (softCands.length > 0) {
    for (let cIdx = 0; cIdx < softCands.length; cIdx++) {
      const [cs, ce, cSide, cPeak, cLen] = softCands[cIdx];
      let repeats = false;
      if (cLen >= 12) {
        repeats = true;
      } else {
        for (let oIdx = 0; oIdx < softCands.length; oIdx++) {
          if (oIdx === cIdx) continue;
          const o = softCands[oIdx];
          if (o[2] === cSide && Math.abs(o[3] - cPeak) <= 0.05 * refPeak) {
            repeats = true;
            break;
          }
        }
      }
      if (repeats) {
        clips.push([cs, ce, cSide]);
        samples += cLen;
      }
    }
    clips.sort((a, b) => a[0] - b[0]);
  }

  if (clips.length === 0) return { audio, count: 0, samples: 0 };

  const out = new Float32Array(audio);
  let r = 0;
  while (r < clips.length) {
    checkAbort(ctx);
    // The runs that start within one block are final after this pass; those in the
    // context after it are solved along, so they do not pull the fit down, and again later.
    const first = clips[r][0];
    let next = r + 1;
    while (next < clips.length && clips[next][0] < first + DECLIP_BLOCK) next++;
    const lo = Math.max(0, first - DECLIP_CONTEXT);
    const hi = Math.min(n, clips[next - 1][1] + DECLIP_CONTEXT);
    const seg = Float64Array.from(out.subarray(lo, hi));
    const idx = [];
    const side = [];
    for (let q = r; q < clips.length && clips[q][0] < hi; q++) {
      for (let k = clips[q][0]; k < Math.min(clips[q][1], hi); k++) {
        idx.push(k - lo);
        side.push(clips[q][2]);
      }
    }
    arInterpolate(seg, idx, DECLIP_ORDER, side);
    // A provisional fit in the right context is not a new clipping threshold.
    // Keep that observation intact until its own block has both sides available.
    const end = clips[next - 1][1] - lo;
    for (let u = 0; u < idx.length && idx[u] < end; u++) out[lo + idx[u]] = seg[idx[u]];
    r = next;
  }
  return { audio: out, count: clips.length, samples };
}

export function repairTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const mix = repairMix(c, 'repair');
  const doDeclip = Boolean(c.declip);
  const doHpf = c.hpfHz > 0;
  if (!mix || (!doDeclip && !doHpf)) {
    return {
      audio: track.audio,
      log: `repair: ${track.name} — skipped`,
      metrics: { clicksRepaired: 0, clipsRepaired: 0, hpfHz: 0 },
    };
  }

  let audio = track.audio;
  let clicksRepaired = 0;
  let clickSamples = 0;
  let clipsRepaired = 0;
  let clipSamples = 0;
  const parts = [];

  if (doDeclip) {
    const declickThr = repairDeclickThreshold(c);
    const declipThr = repairDeclipThreshold(c);
    // Declip first: the declicker would smooth the flat tops the declipper looks for.
    const cl = selectiveDeclip(audio, c.sr, declipThr, ctx);
    audio = cl.audio;
    clipsRepaired = cl.count;
    clipSamples = cl.samples;
    parts.push(`adeclip(thr=${declipThr.toFixed(1)}, method=save, ${clipsRepaired} clips)`);

    const dc = selectiveDeclick(audio, c.sr, declickThr, ctx, track.clear);
    audio = dc.audio;
    clicksRepaired = dc.count;
    clickSamples = dc.samples;
    parts.push(`adeclick(thr=${declickThr.toFixed(1)}, method=save, ${clicksRepaired} clicks)`);
  }

  if (doHpf) {
    checkAbort(ctx);
    // Two passes square the magnitude. Prewarp so the combined -3 dB point is still the
    // selected cutoff, while preserving the waveform's phase for comparison and mixing.
    const order = 4;
    const k = Math.tan(Math.PI * c.hpfHz / c.sr) * (Math.SQRT2 - 1) ** (1 / (2 * order));
    const sos = butterworthSos(order, Math.atan(k) * c.sr / Math.PI, 'highpass', c.sr);
    const input = audio;
    audio = sosfiltfilt(sos, input, Math.ceil(3 * c.sr / c.hpfHz));
    if (track.clear) {
      const { mask, hop } = rumbleEnvelope(input, c.sr);
      for (let i = 0; i < input.length; i++) {
        const j = Math.floor(i / hop);
        const gain = mask[j] + ((mask[j + 1] ?? mask[j]) - mask[j]) * (i % hop) / hop;
        audio[i] = input[i] + gain * (audio[i] - input[i]);
      }
      parts.push('local rumble only');
    }
    parts.push(`zero-phase highpass(${c.hpfHz} Hz)`);
  }

  if (mix < 1 && audio !== track.audio) {
    const dry = track.audio;
    for (let i = 0; i < audio.length; i++) audio[i] = dry[i] + mix * (audio[i] - dry[i]);
    parts.push(`${Math.round(100 * mix)}% applied`);
  }

  return {
    audio,
    log: `repair: ${track.name} — applied ${parts.join(', ')}`,
    metrics: {
      clicksRepaired,
      clickSamples,
      clipsRepaired,
      clipSamples,
      hpfHz: doHpf ? c.hpfHz : 0,
      mix,
    },
  };
}

// ---------------------------------------------------------------------------
// 4. LF de-thump / handling-noise gate
// ---------------------------------------------------------------------------

const LB_BLOCK_S = 0.005;
const LB_SUB_HZ = 50.0;
const LB_SEGMENT_S = 10.0;
const LB_MIN_SPEECH_BLOCKS = 100;
const LB_SPEECH_FRAC = 0.01;
const LB_AUDIBLE_FRAC = 1e-4;
const LB_SUB_FLOOR = dbToLin(-24.0);
const LB_UNVOICED_FRAC = 0.5;
const LB_LOOKAHEAD_BLOCKS = 2; // 10 ms lookahead at 5 ms block hop
const LB_ATTACK_BLOCKS = 1.0;  // ~5 ms smooth fast attack
const LB_RELEASE_FAST_BLOCKS = 6.0;  // ~30 ms release for shallow/short taps
const LB_RELEASE_SLOW_BLOCKS = 24.0; // ~120 ms release for deep blasts

/** 10 ms lookahead + ~5 ms smooth attack + depth-adaptive release (zero block-step clicks). */
function smoothLowGain(gains) {
  const m = gains.length;
  if (m === 0) return new Float32Array(0);
  const aAtt = Math.exp(-1.0 / LB_ATTACK_BLOCKS);
  const out = new Float32Array(m);
  let prev = gains[0];
  for (let i = 0; i < m; i++) {
    let target = gains[i];
    const end = Math.min(m, i + LB_LOOKAHEAD_BLOCKS + 1);
    for (let j = i + 1; j < end; j++) {
      if (gains[j] < target) target = gains[j];
    }
    if (target < prev) {
      prev = aAtt * prev + (1.0 - aAtt) * target;
    } else {
      const depth = Math.max(0.0, Math.min(1.0, 1.0 - prev));
      const relBlocks = LB_RELEASE_FAST_BLOCKS + (LB_RELEASE_SLOW_BLOCKS - LB_RELEASE_FAST_BLOCKS) * depth;
      const aRel = Math.exp(-1.0 / relBlocks);
      prev = aRel * prev + (1.0 - aRel) * target;
    }
    out[i] = prev;
  }
  return out;
}

/**
 * Turns down bursts of low sound: a knock on the desk, a bump on the stand, a popped P.
 * A burst is what lifts the low end far above the level it usually has nearby. Below 50 Hz
 * there is no voice, so that band shows a burst under any speaker and is brought back to its
 * usual level. From there to `lowHz` lies the pitch of a low voice: it is steadier and carries
 * harmonic support in the upper speech band, so baritone chest fundamentals are protected while
 * plosive air blasts and desk bumps are crushed with 10 ms lookahead and adaptive release.
 */
function limitLowBursts(audio, sr, lowHz, marginDb, depthDb) {
  const n = audio.length;
  const hop = Math.floor(LB_BLOCK_S * sr);
  const sub = sosfiltfilt(butterworthSos(4, LB_SUB_HZ, 'lowpass', sr), audio);
  const low = sosfiltfilt(butterworthSos(4, lowHz, 'lowpass', sr), audio);
  for (let i = 0; i < n; i++) low[i] -= sub[i];
  const eSub = blockEnergy(sub, hop);
  const eLow = blockEnergy(low, hop);
  const eAll = blockEnergy(audio, hop);
  const nBlocks = eAll.length;
  const eRest = new Float64Array(nBlocks);
  const lowShare = new Float64Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    eRest[i] = Math.max(eAll[i] - eSub[i] - eLow[i], 0.0);
    lowShare[i] = eLow[i] / (eRest[i] + 1e-20);
  }
  const speech = LB_SPEECH_FRAC * percentile(eAll, 90.0);
  const audible = LB_AUDIBLE_FRAC * percentile(eAll, 90.0);

  // The usual level is that of the whole track, or of this stretch of it where the speaker is louder.
  // It is measured only where there is sound above the low end, so a knock in a pause does not count.
  const segBlocks = Math.round(LB_SEGMENT_S / LB_BLOCK_S);
  const usual = (e, from, to) => {
    const spoken = [];
    for (let i = from; i < to; i++) {
      if (eRest[i] > speech) spoken.push(e[i]);
    }
    return spoken.length >= LB_MIN_SPEECH_BLOCKS ? percentile(spoken, 90.0) : -1.0;
  };
  const usualSub = usual(eSub, 0, nBlocks);
  const usualLow = usual(eLow, 0, nBlocks);
  const usualShare = usual(lowShare, 0, nBlocks);
  if (usualSub < 0.0) return null;

  const marginSub = dbToLin(marginDb) ** 2;
  const marginLow = dbToLin(marginDb);
  const duck = dbToLin(-depthDb);
  const subGain = new Float32Array(nBlocks).fill(1.0);
  const lowGain = new Float32Array(nBlocks).fill(1.0);
  let blocks = 0;
  for (let from = 0; from < nBlocks; from += segBlocks) {
    const to = Math.min(nBlocks, from + segBlocks);
    const limitSub = Math.max(marginSub * Math.max(usualSub, usual(eSub, from, to)), audible);
    const lowHere = Math.max(usualLow, usual(eLow, from, to));
    for (let i = from; i < to; i++) {
      // Spectral/harmonic protection for deep baritone chest fundamentals: calm sub-50 Hz
      // plus strong upper speech partials distinguish voice from air blasts and desk bumps.
      const subCalm = eSub[i] <= limitSub;
      const voiceHarmRatio = eRest[i] / (eLow[i] + 1e-20);
      const subPurity = eLow[i] / (eSub[i] + eLow[i] + 1e-20);
      const baritoneProtect = subCalm && voiceHarmRatio > 0.35 && subPurity > 0.78
        ? Math.min(1.0, (voiceHarmRatio - 0.35) / 0.65) * Math.min(1.0, (subPurity - 0.78) / 0.15)
        : 0.0;
      const protectScale = 1.0 + 1.5 * baritoneProtect;
      // A low voice comes with sound above it: with little there, less of the low band can be voice.
      const voiced = Math.min(Math.max(usualShare * eRest[i], LB_UNVOICED_FRAC * lowHere), lowHere);
      const limitLow = Math.max(marginLow * voiced * protectScale, audible);
      if (eSub[i] > limitSub) subGain[i] = Math.max(limitSub / eSub[i], LB_SUB_FLOOR);
      if (eLow[i] > limitLow) lowGain[i] = limitLow / eLow[i];
      lowGain[i] = Math.max(Math.min(lowGain[i], subGain[i]), duck);
      if (lowGain[i] < 1.0) blocks++;
    }
  }
  if (blocks === 0) return { audio, blocks };

  const gSub = smoothLowGain(subGain);
  const gLow = smoothLowGain(lowGain);
  if (nBlocks === 1) {
    const cutSub = 1.0 - gSub[0];
    const cutLow = 1.0 - gLow[0];
    for (let i = 0; i < n; i++) low[i] = audio[i] - cutSub * sub[i] - cutLow * low[i];
    return { audio: low, blocks };
  }
  for (let i = 0; i < n; i++) {
    const pos = Math.min(Math.max(i / hop - 0.5, 0.0), nBlocks - 1);
    const k = Math.min(Math.floor(pos), nBlocks - 2);
    const frac = pos - k;
    const cutSub = 1.0 - (gSub[k] + (gSub[k + 1] - gSub[k]) * frac);
    const cutLow = 1.0 - (gLow[k] + (gLow[k + 1] - gLow[k]) * frac);
    low[i] = audio[i] - cutSub * sub[i] - cutLow * low[i];
  }
  return { audio: low, blocks };
}

/** Mean energy of each `hop` samples, averaged over three blocks. */
function blockEnergy(x, hop) {
  const rms = blockRms(x, hop);
  const m = rms.length;
  const out = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const a = rms[Math.max(i - 1, 0)];
    const b = rms[i];
    const c = rms[Math.min(i + 1, m - 1)];
    out[i] = (a * a + b * b + c * c) / 3.0;
  }
  return out;
}

const DT_LOW_HZ = 150.0;

export function dethumpTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const depth = dethumpDepthDb(c);
  if (depth <= 0.0 || track.audio.length < c.sr) {
    return {
      audio: track.audio,
      log: `dethump: ${track.name} — skipped`,
      metrics: { duckedBlocks: 0, depthDb: depth },
    };
  }
  checkAbort(ctx);
  const rawLow = c.stageOverrides?.dethump?.lowHz;
  const lowHz = Math.min(c.sr * 0.4, Number.isFinite(rawLow) ? Math.max(80.0, Math.min(250.0, rawLow)) : DT_LOW_HZ);
  const res = limitLowBursts(track.audio, c.sr, lowHz, dethumpMarginDb(c), depth);
  if (!res || res.blocks === 0) {
    return {
      audio: track.audio,
      log: `dethump: ${track.name} — none detected`,
      metrics: { duckedBlocks: 0, depthDb: depth, lowHz },
    };
  }
  return {
    audio: res.audio,
    log: `dethump: ${track.name} — turned down ${res.blocks} block(s) of low bursts (<= ${lowHz.toFixed(0)} Hz)`,
    metrics: { duckedBlocks: res.blocks, depthDb: depth, lowHz },
  };
}

// ---------------------------------------------------------------------------
// Mains detection and sinusoidal subtraction live in a separate module.
export { dehumTrack } from './hum.js';

// ---------------------------------------------------------------------------
// 5. Inter-track alignment & polarity correction
// ---------------------------------------------------------------------------

const AL_COARSE_SR = 2000;
const AL_MAX_COARSE_SAMPLES = 1 << 19; // cap coarse FFT at nfft <= 1,048,576 (~40 MB peak)
const AL_BLOCK_SR = 8000;
// Two recorders' clocks differ by up to a few hundred ppm, which smears the peak of a long
// window over this many coarse samples; a short block's peak stays narrow.
const AL_SMEARS = [1, 8, 64];
const AL_BLOCK_SMEARS = [1, 4];
const AL_MAX_BLOCKS = 23;
const AL_MIN_DRIFT_BLOCKS = 8;
const AL_MIN_DRIFT_S = 0.001;
const AL_MAX_DRIFT_PPM = 300;

/** Adaptive coarse decimation factor keeping GCC-PHAT FFT at <= 1M points even at alignWindowS=600. */
export function alignCoarseFactor(windowSamples, sr) {
  const baseQ = Math.max(1, Math.round(sr / AL_COARSE_SR));
  const minQ = Math.ceil(Math.max(0, windowSamples) / AL_MAX_COARSE_SAMPLES);
  return Math.max(baseQ, minQ);
}

/** Lag of b behind a, in samples: the strongest peak of the speech-band regularized PHAT cross-correlation, summed over each of `smears` lags. */
function gccPhat(a, b, smears, effSr = 0) {
  if (Math.min(a.length, b.length) < 2) return { lag: 0, z: 0.0 };

  const n = a.length + b.length;
  const nfft = 1 << Math.ceil(Math.log2(n));
  const pad = new Float64Array(nfft);
  for (let i = 0; i < a.length; i++) pad[i] = a[i];
  const fa = rfft(pad, nfft);
  pad.fill(0);
  for (let i = 0; i < b.length; i++) pad[i] = b[i];
  const fb = rfft(pad, nfft);
  const nBins = fa.re.length;
  // Write cross-spectrum in-place into fa to avoid two extra full-FFT arrays.
  const rRe = fa.re;
  const rIm = fa.im;
  const useBand = effSr > 400;
  const df = useBand ? effSr / nfft : 0.0;
  const loHz = 150.0;
  const hiHz = useBand ? Math.min(4500.0, 0.48 * effSr) : 0.0;
  const loTaper = 100.0;
  const hiTaper = useBand ? Math.min(4900.0, 0.495 * effSr) : 0.0;
  const kLo = useBand ? Math.max(1, Math.floor(loHz / df)) : 1;
  const kHi = useBand ? Math.min(nBins - 1, Math.ceil(hiHz / df)) : nBins - 1;

  const magBuf = new Float64Array(nBins);
  let bandMagSum = 0.0;
  let bandCount = 0;
  for (let k = 0; k < nBins; k++) {
    const ar = rRe[k], ai = rIm[k];
    const br = fb.re[k], bi = fb.im[k];
    const rr = ar * br + ai * bi;
    const ri = ai * br - ar * bi;
    rRe[k] = rr;
    rIm[k] = ri;
    const mag = Math.sqrt(rr * rr + ri * ri);
    magBuf[k] = mag;
    if (k >= kLo && k <= kHi) {
      bandMagSum += mag;
      bandCount++;
    }
  }
  const reg = Math.max(1e-12, 1e-4 * (bandCount > 0 ? bandMagSum / bandCount : 0.0));
  const outBandFloor = 0.15; // -16.5 dB shelf outside [150, 4500] Hz avoids hard-notch Gibbs edge spikes
  if (useBand) {
    const kLoT = Math.max(0, Math.min(nBins, Math.floor(loTaper / df) + 1));
    const kLoEnd = Math.max(kLoT, Math.min(nBins, Math.ceil(loHz / df)));
    const kHiStart = Math.max(kLoEnd, Math.min(nBins, Math.floor(hiHz / df) + 1));
    const kHiT = Math.max(kHiStart, Math.min(nBins, Math.ceil(hiTaper / df)));
    const loSpan = Math.PI / (loHz - loTaper);
    const hiSpan = Math.PI / Math.max(1e-6, hiTaper - hiHz);
    const taperSpan = 1.0 - outBandFloor;
    for (let k = 0; k < kLoT; k++) {
      const s = outBandFloor / (magBuf[k] + reg);
      rRe[k] *= s; rIm[k] *= s;
    }
    for (let k = kLoT; k < kLoEnd; k++) {
      const f = k * df;
      const w = outBandFloor + taperSpan * (0.5 - 0.5 * Math.cos((f - loTaper) * loSpan));
      const s = w / (magBuf[k] + reg);
      rRe[k] *= s; rIm[k] *= s;
    }
    for (let k = kLoEnd; k < kHiStart; k++) {
      const s = 1.0 / (magBuf[k] + reg);
      rRe[k] *= s; rIm[k] *= s;
    }
    for (let k = kHiStart; k < kHiT; k++) {
      const f = k * df;
      const w = outBandFloor + taperSpan * (0.5 + 0.5 * Math.cos((f - hiHz) * hiSpan));
      const s = w / (magBuf[k] + reg);
      rRe[k] *= s; rIm[k] *= s;
    }
    for (let k = kHiT; k < nBins; k++) {
      const s = outBandFloor / (magBuf[k] + reg);
      rRe[k] *= s; rIm[k] *= s;
    }
  } else {
    for (let k = 0; k < nBins; k++) {
      const s = 1.0 / (magBuf[k] + reg);
      rRe[k] *= s; rIm[k] *= s;
    }
  }

  // irfft(A * conj(B)) peaks at -d when b lags a by d samples: read it backwards, so +lag = b delayed.
  const cc = irfft(rRe, rIm, nfft);
  // A short guest take can start many minutes into a longer recording. Include both
  // asymmetric tails of the *linear* correlation and confirm the overlap at full rate.
  const zero = a.length - 1;
  const total = a.length + b.length - 1;
  const at = (i) => cc[i > zero ? nfft + zero - i : zero - i];
  let best = { lag: 0, z: 0.0 };
  for (const w of smears) {
    if (w >= Math.min(a.length, b.length)) break;
    let run = 0.0;
    for (let i = 0; i < w - 1; i++) run += at(i);
    let sum = 0.0;
    let sumSq = 0.0;
    let peakAbs = -1.0;
    let peakAt = 0;
    for (let i = w - 1; i < total; i++) {
      run += at(i);
      const av = Math.abs(run);
      sum += av;
      sumSq += av * av;
      if (av > peakAbs) {
        peakAbs = av;
        peakAt = i;
      }
      run -= at(i - w + 1);
    }
    const count = total - w + 1;
    const mean = sum / count;
    const std = Math.sqrt(Math.max(0.0, sumSq / count - mean * mean));
    const z = (peakAbs - mean) / (std + 1e-12);
    if (z > best.z) {
      let lag = peakAt - (w - 1) / 2 - zero;
      if (w === 1 && peakAt > 0 && peakAt < total - 1) {
        const y0 = Math.abs(at(peakAt - 1));
        const y1 = Math.abs(at(peakAt));
        const y2 = Math.abs(at(peakAt + 1));
        const denom = y0 - 2.0 * y1 + y2;
        if (Math.abs(denom) > 1e-12) {
          lag += Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / denom));
        }
      }
      best = { lag, z };
    }
  }
  return best;
}

/** Every q samples averaged into one. Crude, but the correlation whitens the spectrum anyway. */
function decimate(audio, q) {
  const out = new Float64Array(Math.floor(audio.length / q));
  for (let i = 0, k = 0; i < out.length; i++) {
    let sum = 0.0;
    for (const end = k + q; k < end; k++) sum += audio[k];
    out[i] = sum / q;
  }
  return out;
}

/** Confirm the coarse peak on common audio, with energy on both microphones. */
function refineLag(ref, x, coarseLag, sr, radius, centre = null, seconds = 5) {
  const lo = Math.max(0, radius - coarseLag);
  const hi = Math.min(ref.length, x.length - coarseLag - radius);
  const win = Math.min(Math.round(seconds * sr), hi - lo);
  if (win < sr / 10) return { lag: coarseLag, r: 0 };

  let start = Math.max(lo, Math.min(hi - win, Math.round(centre - win / 2)));
  if (centre === null && hi - lo > win) {
    // Rolling sum of short-time energy products avoids a recording-sized prefix array.
    const hop = Math.round(sr / 4);
    const a = blockRms(ref.subarray(lo, hi), hop);
    const b = blockRms(x.subarray(lo + coarseLag, hi + coarseLag), hop);
    const blocks = Math.floor(win / hop);
    let sum = 0, best = -1;
    for (let i = 0; i < a.length; i++) {
      sum += a[i] * b[i];
      if (i >= blocks) sum -= a[i - blocks] * b[i - blocks];
      if (i >= blocks - 1 && sum > best) {
        best = sum;
        start = Math.min(hi - win, lo + (i + 1 - blocks) * hop);
      }
    }
  }

  let sum = 0, power = 0;
  for (let i = start; i < start + win; i++) {
    sum += ref[i];
    power += ref[i] * ref[i];
  }
  power = Math.max(0, power - sum * sum / win);
  let bestLag = coarseLag, bestR = 0, bestIdx = 0;
  const rLen = 2 * radius + 1;
  const rAbs = new Float64Array(rLen);
  const invWin = 1.0 / win;
  const end = start + win;
  let idx = 0;
  // Evaluate 4 adjacent lags per pass, sharing ref[i] and sliding x[i + lag] in registers.
  for (; idx + 3 < rLen; idx += 4) {
    const baseLag = coarseLag - radius + idx;
    let d0 = 0, d1 = 0, d2 = 0, d3 = 0;
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
    let bb0 = 0, bb1 = 0, bb2 = 0, bb3 = 0;
    for (let i = start; i < end; i++) {
      const rv = ref[i];
      const xi = i + baseLag;
      const v0 = x[xi];
      const v1 = x[xi + 1];
      const v2 = x[xi + 2];
      const v3 = x[xi + 3];
      d0 += rv * v0; b0 += v0; bb0 += v0 * v0;
      d1 += rv * v1; b1 += v1; bb1 += v1 * v1;
      d2 += rv * v2; b2 += v2; bb2 += v2 * v2;
      d3 += rv * v3; b3 += v3; bb3 += v3 * v3;
    }
    const ds = [d0, d1, d2, d3];
    const bs = [b0, b1, b2, b3];
    const bbs = [bb0, bb1, bb2, bb3];
    for (let k = 0; k < 4; k++) {
      const r = (ds[k] - sum * bs[k] * invWin) / Math.sqrt(power * Math.max(0, bbs[k] - bs[k] * bs[k] * invWin) + 1e-20);
      const ar = r < 0 ? -r : r;
      rAbs[idx + k] = ar;
      if (ar > Math.abs(bestR)) {
        bestR = r;
        bestLag = baseLag + k;
        bestIdx = idx + k;
      }
    }
  }
  for (; idx < rLen; idx++) {
    const lag = coarseLag - radius + idx;
    let dot = 0, b = 0, bb = 0;
    for (let i = start; i < end; i++) {
      const v = x[i + lag];
      dot += ref[i] * v;
      b += v;
      bb += v * v;
    }
    const r = (dot - sum * b * invWin) / Math.sqrt(power * Math.max(0, bb - b * b * invWin) + 1e-20);
    const ar = r < 0 ? -r : r;
    rAbs[idx] = ar;
    if (ar > Math.abs(bestR)) {
      bestR = r;
      bestLag = lag;
      bestIdx = idx;
    }
  }
  let subLag = bestLag;
  if (bestIdx > 0 && bestIdx < rLen - 1) {
    const y0 = rAbs[bestIdx - 1];
    const y1 = rAbs[bestIdx];
    const y2 = rAbs[bestIdx + 1];
    const denom = y0 - 2.0 * y1 + y2;
    if (Math.abs(denom) > 1e-12) {
      subLag = bestLag + Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / denom));
    }
  }
  return { lag: bestLag, subLag, r: bestR };
}

function median(values) {
  return Float64Array.from(values).sort()[values.length >> 1];
}

/** Median of the slopes between every two points: a few wrong lags do not move it. */
function medianSlope(points) {
  const lagOf = (p) => (p.subLag !== undefined ? p.subLag : p.lag);
  const slopes = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      slopes.push((lagOf(points[j]) - lagOf(points[i])) / (points[j].at - points[i].at));
    }
  }
  return median(slopes);
}

/**
 * Lag of x behind ref measured in blocks through the whole recording: [{ at, lag }] in samples,
 * for the blocks where both microphones clearly hear the same sound.
 */
function blockLags(ref, x, lag0, sr, minZ, ctx) {
  const q = Math.max(1, Math.round(sr / AL_BLOCK_SR));
  const lo = Math.max(0, -lag0);
  const overlap = Math.min(ref.length, x.length - lag0) - lo;
  if (overlap < sr * 12) return [];
  const block = Math.round(sr * Math.min(5, Math.max(2, overlap / sr / 9)));
  const span = overlap - block;
  const count = Math.min(AL_MAX_BLOCKS, Math.floor((2 * span) / block) + 1);
  const points = [];
  for (let i = 0; i < count; i++) {
    checkAbort(ctx);
    const start = lo + Math.round((i * span) / Math.max(1, count - 1));
    const xStart = start + lag0;
    if (xStart < 0 || xStart + block > x.length) continue;
    const { lag, z } = gccPhat(
      decimate(ref.subarray(start, start + block), q),
      decimate(x.subarray(xStart, xStart + block), q),
      AL_BLOCK_SMEARS,
      sr / q,
    );
    if (z < minZ) continue;
    const at = start + block / 2;
    const radius = Math.ceil(2 * q + 0.5 * block * AL_MAX_DRIFT_PPM * 1e-6);
    const exact = refineLag(ref, x, lag0 + Math.round(lag * q), sr, radius, at, 0.45);
    if (Math.abs(exact.r) >= 0.1) points.push({ at, ...exact });
  }
  return points;
}

/**
 * Clock drift as the growth of the lag per sample, or 0 when it cannot be told from the scatter
 * of the lags: who is talking moves the peak by the few milliseconds that sound takes from one
 * microphone to the other.
 */
function measureDrift(points, sr) {
  if (points.length < AL_MIN_DRIFT_BLOCKS) return 0;
  const lagOf = (p) => (p.subLag !== undefined ? p.subLag : p.lag);
  const slope = medianSlope(points);
  const total = Math.abs(slope) * (points[points.length - 1].at - points[0].at);
  const mid = median(points.map((p) => lagOf(p) - slope * p.at));
  const scatter = 1.4826 * median(points.map((p) => Math.abs(lagOf(p) - slope * p.at - mid)));
  // A real drift is at least four times its own uncertainty, and the same in both halves.
  if (total < AL_MIN_DRIFT_S * sr || total < 4 * scatter * Math.sqrt(12 / points.length)) return 0;
  if (Math.abs(slope) > AL_MAX_DRIFT_PPM * 1e-6) return 0;
  const half = points.length >> 1;
  for (const part of [points.slice(0, half), points.slice(half)]) {
    if (Math.abs(medianSlope(part) - slope) > 0.5 * Math.abs(slope)) return 0;
  }
  // The Theil–Sen slope rejects timing jumps. Least squares on its inliers gives
  // sub-sample precision over the span of a real clock drift.
  const tolerance = Math.max(2.5, 3 * scatter);
  const good = points.filter(p => Math.abs(lagOf(p) - slope * p.at - mid) <= tolerance);
  if (good.length < 0.65 * points.length || good.at(-1).at - good[0].at < 0.6 * (points.at(-1).at - points[0].at)) return 0;
  const center = good.reduce((sum, p) => sum + p.at, 0) / good.length;
  let xx = 0, xy = 0;
  for (const p of good) {
    xx += (p.at - center) ** 2;
    xy += (p.at - center) * (lagOf(p) - mid);
  }
  const refined = xy / xx;
  return Math.abs(refined) <= AL_MAX_DRIFT_PPM * 1e-6 ? refined : 0;
}

const AL_WARP_HALF = 16;
const AL_WARP_PHASES = 1024;
let alWarpTable = null;

function getWarpTable() {
  if (alWarpTable) return alWarpTable;
  const taps = 2 * AL_WARP_HALF;
  const table = new Float32Array((AL_WARP_PHASES + 1) * taps);
  for (let p = 0; p <= AL_WARP_PHASES; p++) {
    let sum = 0.0;
    for (let j = 0; j < taps; j++) {
      const d = j - AL_WARP_HALF + 1 - p / AL_WARP_PHASES;
      // Blackman-windowed sinc (~-58 dB sidelobes, flat response through 20 kHz).
      const u = Math.min(1.0, Math.abs(d) / AL_WARP_HALF);
      const w = 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2.0 * Math.PI * u);
      const c = Math.abs(d) < 1e-9 ? 1.0 : (w * Math.sin(Math.PI * d)) / (Math.PI * d);
      table[p * taps + j] = c;
      sum += c;
    }
    for (let j = 0; j < taps; j++) table[p * taps + j] /= sum;
  }
  alWarpTable = table;
  return table;
}

/** Plays audio at `ratio` times its speed using cached Blackman-windowed sinc with linear phase interpolation. */
function warpClock(audio, ratio) {
  const taps = 2 * AL_WARP_HALF;
  const table = getWarpTable();
  const n = audio.length;
  const out = new Float32Array(Math.floor((n - 1) / ratio) + 1);
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const base = Math.floor(pos);
    const pf = (pos - base) * AL_WARP_PHASES;
    const p0 = Math.min(AL_WARP_PHASES - 1, Math.floor(pf));
    const alpha = pf - p0;
    const c0 = p0 * taps;
    const c1 = c0 + taps;
    const lo = base - AL_WARP_HALF + 1;
    let acc0 = 0.0;
    let acc1 = 0.0;
    if (lo >= 0 && lo + taps <= n) {
      for (let j = 0; j < taps; j++) {
        const s = audio[lo + j];
        acc0 += s * table[c0 + j];
        acc1 += s * table[c1 + j];
      }
    } else {
      for (let j = Math.max(0, -lo); j < taps && lo + j < n; j++) {
        const s = audio[lo + j];
        acc0 += s * table[c0 + j];
        acc1 += s * table[c1 + j];
      }
    }
    out[i] = acc0 + alpha * (acc1 - acc0);
  }
  return out;
}

export function alignSession(session, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const tracks = session.tracks || [];
  if (tracks.length < 2 || c.nocut) {
    return {
      tracks,
      log: c.nocut ? 'align: preserving original timing' : 'align: fewer than 2 tracks — skipped',
      metrics: { offsets: [] },
    };
  }
  checkAbort(ctx);

  const sr = session.sr || c.sr;
  const maxTrackSamples = Math.max(...tracks.map((tr) => tr.audio.length));
  const windowSamples = Math.min(Math.floor(c.alignWindowS * sr), maxTrackSamples);
  const q = alignCoarseFactor(windowSamples, sr);

  const ref = tracks[0];
  const refWin = ref.audio.subarray(0, Math.min(windowSamples, ref.audio.length));
  const refCoarse = decimate(refWin, q);

  const aligned = [{ track: ref, lag: 0 }];
  let lead = 0;
  const offsets = [];
  const logs = [];

  for (let t = 1; t < tracks.length; t++) {
    checkAbort(ctx);
    const tr = tracks[t];
    const xWin = tr.audio.subarray(0, Math.min(windowSamples, tr.audio.length));
    const { lag: coarseLag, z } = gccPhat(refCoarse, decimate(xWin, q), AL_SMEARS, sr / q);

    if (z < c.alignMinConfidence) {
      logs.push(`${tr.name}: no confident offset (z=${z.toFixed(1)})`);
      offsets.push({ name: tr.name, lagSamples: 0, offsetMs: 0, driftPpm: 0, z, r: 0, flipped: false, applied: false });
      aligned.push({ track: tr, lag: 0 });
      continue;
    }

    const lag0 = Math.round(coarseLag * q);
    const points = blockLags(ref.audio, tr.audio, lag0, sr, c.alignMinConfidence, ctx);
    const drift = measureDrift(points, sr);
    // ref[n] is x[n + lag(n)], and lag grows by `drift` a sample.
    const audio = drift !== 0 ? warpClock(tr.audio, 1 + drift) : tr.audio;
    // Who is talking moves the lag by a few milliseconds. The block in the middle of them is
    // one that was measured, and the correlation is read where it was measured.
    const steady = (p) => p.lag - drift * p.at;
    const typical = points.sort((a, b) => steady(a) - steady(b))[points.length >> 1];
    const { lag, r } = typical
      ? refineLag(ref.audio, audio, Math.round(steady(typical) / (1 + drift)), sr, 2 * q + 8, typical.at)
      : refineLag(refWin, audio, lag0, sr, 2 * q + 8);
    const agreeing = points.filter((p) => Math.abs(steady(p) - steady(typical)) < 0.01 * sr).length;
    // Two people taking turns share little sound, so r stays low even at the right offset;
    // an overwhelming peak, or three blocks that agree, need no second opinion.
    if (Math.abs(r) < 0.08 && agreeing < 3 && (Math.abs(r) < 0.025 || z < 3 * c.alignMinConfidence)) {
      logs.push(`${tr.name}: peak z=${z.toFixed(1)} unconfirmed (r=${r >= 0 ? '+' : ''}${r.toFixed(2)})`);
      offsets.push({ name: tr.name, lagSamples: 0, offsetMs: 0, driftPpm: 0, z, r, flipped: false, applied: false });
      aligned.push({ track: tr, lag: 0 });
      continue;
    }

    // A positive lag can contain a guest's opening words. Delay the other microphones
    // instead of slicing those words away. Ignore only empty padding before a delayed copy.
    if (lag > lead && maxAbs(tr.audio.subarray(0, lag)) > 1e-5) lead = lag;
    const flipped = r < -0.05;
    const offsetMs = (1000.0 * lag) / sr;
    const driftPpm = drift * 1e6;
    logs.push(`${tr.name}: ${offsetMs >= 0 ? '+' : ''}${offsetMs.toFixed(1)} ms${drift !== 0 ? `, clock ${driftPpm >= 0 ? '+' : ''}${driftPpm.toFixed(0)} ppm` : ''} (z=${z.toFixed(1)}, r=${r >= 0 ? '+' : ''}${r.toFixed(2)})${flipped ? ' [polarity flipped]' : ''}`);
    offsets.push({ name: tr.name, lagSamples: lag, offsetMs, driftPpm, z, r, flipped, applied: true });
    aligned.push({ track: { name: tr.name, audio }, lag, flipped });
  }

  const maxLen = Math.max(...aligned.map(({ track, lag }) => track.audio.length + lead - lag));
  const padded = aligned.map(({ track, lag, flipped }) => {
    const offset = lead - lag;
    if (!offset && !flipped && track.audio.length === maxLen) return track;
    const audio = new Float32Array(maxLen);
    audio.set(track.audio.subarray(Math.max(0, -offset)), Math.max(0, offset));
    if (flipped) for (let i = 0; i < audio.length; i++) audio[i] = -audio[i];
    return { name: track.name, audio };
  });

  return {
    tracks: padded,
    log: `align: ${logs.join('; ')}`,
    metrics: { offsets, leadS: lead / sr },
  };
}

// ---------------------------------------------------------------------------
// 7. Local 48 kHz Denoise: Gerkmann-Hendriks (2012) SPP + Ephraim-Malah MMSE-LSA
// ---------------------------------------------------------------------------

const DN_NFFT = 1024;
const DN_HOP = 256;
const DN_CHUNK_S = 60.0;
const DN_ALPHA_DD = 0.98;
const DN_XI_H1 = Math.pow(10.0, 15.0 / 10.0); // 15 dB optimal fixed SNR (Gerkmann-Hendriks 2012)
// Time constants scaled from the paper's 16 ms frame step to 48 kHz / 256 hop (5.33 ms):
// 0.8^(1/3) ~= 0.928, 0.9^(1/3) ~= 0.965.
const DN_ALPHA_PSD = 0.928;
const DN_ALPHA_P = 0.965;
const DN_XI_MIN = Math.pow(10.0, -25.0 / 10.0); // -25 dB power floor for a-priori SNR
const DN_MAX_SPP = 0.99; // stagnation prevention trigger
const DN_STAG_STEP = 1.015; // gentle multiplicative cap (~+1.8 dB/s) so clean harmonics aren't eaten
const DN_SILENCE_PEAK = 1e-7;
export { DENOISE_CLASSIC_MAX_DB } from './core.js';
// Safety net under the tracker (Martin 2001, minimum statistics): noise that rises after the
// quietest moment looks like speech to the tracker for good, but no voice holds one frequency
// for DN_MIN_WINDOWS x DN_MIN_FRAMES frames (1.5 s), so the lowest smoothed power in that time is noise.
const DN_MIN_FRAMES = 75;
const DN_MIN_WINDOWS = 8;
const DN_MIN_SMOOTH = 0.9;
const DN_MIN_BIAS = 0.5;

/**
 * Exponential integral E1(x) = int_x^inf (e^-t / t) dt for x > 0.
 * Abramowitz & Stegun 5.1.53 (x <= 1) and 5.1.56 (x > 1), max error < 2e-7.
 */
function expIntE1(x) {
  if (x <= 1e-12) x = 1e-12;
  if (x <= 1.0) {
    return -Math.log(x)
      - 0.57721566
      + x * (0.99999193
        + x * (-0.24991055
          + x * (0.05519968
            + x * (-0.00976004 + x * 0.00107857))));
  }
  if (x > 30.0) return 0.0;
  const num = (((x + 8.5733287401) * x + 18.0590169730) * x + 8.6347608925) * x + 0.2677737343;
  const den = (((x + 9.5733223454) * x + 25.6329561486) * x + 21.0996530827) * x + 3.9584969228;
  return (num / den) / (x * Math.exp(x));
}

function initNoisePsd(re, im, nBins, nFrames, sr = 48000, zeroFrame = null) {
  const psd = new Float64Array(nBins);
  const initWin = Math.min(5, nFrames);
  // Start the ~2 s quiet-block search at the first non-zero frame so long
  // leading digital silence doesn't exhaust the window before real audio starts.
  let firstActive = 0;
  if (zeroFrame) {
    while (firstActive < nFrames && zeroFrame[firstActive]) firstActive++;
    if (firstActive >= nFrames) firstActive = 0;
  }
  const searchSpan = Math.max(initWin, Math.round((2.0 * sr) / DN_HOP));
  const searchLimit = Math.min(nFrames, firstActive + searchSpan);
  const scanStart = Math.max(0, Math.min(firstActive, searchLimit - initWin));
  let bestStart = scanStart;
  if (searchLimit - scanStart > initWin) {
    const frameE = new Float64Array(searchLimit - scanStart);
    for (let t = scanStart; t < searchLimit; t++) {
      const base = t * nBins;
      let e = 0.0;
      for (let k = 0; k < nBins; k++) {
        const rr = re[base + k];
        const ii = im[base + k];
        e += rr * rr + ii * ii;
      }
      frameE[t - scanStart] = e;
    }
    let bestE = Infinity;
    let bestCleanE = Infinity;
    let bestCleanStart = -1;
    for (let t = scanStart; t + initWin <= searchLimit; t++) {
      let s = 0.0;
      let hasZero = false;
      for (let j = 0; j < initWin; j++) {
        s += frameE[t - scanStart + j];
        if (zeroFrame && zeroFrame[t + j]) hasZero = true;
      }
      if (!hasZero && s < bestCleanE) {
        bestCleanE = s;
        bestCleanStart = t;
      }
      if (s < bestE) {
        bestE = s;
        bestStart = t;
      }
    }
    if (bestCleanStart >= 0) bestStart = bestCleanStart;
  }
  const invW = 1.0 / Math.max(1, initWin);
  for (let t = bestStart; t < bestStart + initWin; t++) {
    const base = t * nBins;
    for (let k = 0; k < nBins; k++) {
      const rr = re[base + k];
      const ii = im[base + k];
      psd[k] += rr * rr + ii * ii;
    }
  }
  for (let k = 0; k < nBins; k++) {
    psd[k] = Math.max(psd[k] * invW, 1e-20);
  }
  return psd;
}

function denoiseChunk(chunk, sr, minGain, ctx = {}, carry = null) {
  if (chunk.length < DN_NFFT || maxAbs(chunk) <= DN_SILENCE_PEAK) {
    return chunk;
  }
  const { re, im, nBins, nFrames } = stft(chunk, { nfft: DN_NFFT, hop: DN_HOP, sr });
  // Flag exact-zero / digital-silence frames (±3 neighbors) so they neither collapse
  // noisePsd to 1e-20 nor get chosen by initNoisePsd (which stalls adaptation for 3–4 s).
  const zeroFrame = new Uint8Array(nFrames);
  let anyZero = false;
  for (let t = 0; t < nFrames; t++) {
    const base = t * nBins;
    let e = 0.0;
    for (let k = 0; k < nBins; k++) {
      const rr = re[base + k];
      const ii = im[base + k];
      e += rr * rr + ii * ii;
      if (e > 1e-18) break;
    }
    if (e <= 1e-18) {
      anyZero = true;
      const lo = Math.max(0, t - 3);
      const hi = Math.min(nFrames - 1, t + 3);
      for (let j = lo; j <= hi; j++) zeroFrame[j] = 1;
    }
  }
  const hasCarry = Boolean(
    carry
    && carry.noisePsd instanceof Float64Array
    && carry.noisePsd.length === nBins
    && carry.smooth instanceof Float64Array
    && carry.smooth.length === nBins
    && carry.pSmooth instanceof Float64Array
    && carry.pSmooth.length === nBins,
  );
  const noisePsd = hasCarry
    ? carry.noisePsd.slice()
    : initNoisePsd(re, im, nBins, nFrames, sr, anyZero ? zeroFrame : null);
  const pSmooth = hasCarry ? carry.pSmooth.slice() : new Float64Array(nBins);
  const prevGain = new Float64Array(nBins);
  const prevPost = new Float64Array(nBins);
  const y2Buf = new Float64Array(nBins);
  const pH1Raw = new Float64Array(nBins);
  for (let k = 0; k < nBins; k++) {
    prevGain[k] = 1.0;
    prevPost[k] = 1.0;
  }

  const smooth = hasCarry ? carry.smooth.slice() : new Float64Array(nBins);
  const minNow = new Float64Array(nBins).fill(Infinity);
  const minPast = new Float64Array(nBins).fill(Infinity);
  const minRing = new Float64Array(DN_MIN_WINDOWS * nBins).fill(Infinity);
  const saveAt = carry ? Math.max(0, Math.min(nFrames - 1, Math.round((DN_CHUNK_S * sr) / DN_HOP))) : -1;

  const xiFactor = DN_XI_H1 / (1.0 + DN_XI_H1);
  const xiPlus1 = 1.0 + DN_XI_H1;
  const logMinGain = Math.log(Math.max(minGain, 1e-12));
  const minXiRatio = DN_XI_MIN / (1.0 + DN_XI_MIN);
  const rawMinXiLogGH1 = Math.log(minXiRatio) + 0.5 * expIntE1(minXiRatio);
  const minXiLogGH1 = !Number.isFinite(rawMinXiLogGH1) || rawMinXiLogGH1 > 0.0
    ? 0.0 : rawMinXiLogGH1 < logMinGain ? logMinGain : rawMinXiLogGH1;

  const hopScale = 48000 / sr;
  const alphaPsd = DN_ALPHA_PSD ** hopScale;
  const alphaP = DN_ALPHA_P ** hopScale;
  const stagStep = DN_STAG_STEP ** hopScale;
  const minFrames = Math.max(1, Math.round(DN_MIN_FRAMES * (sr / 48000)));
  const minReadyAt = minFrames * DN_MIN_WINDOWS;
  const nBinsM1 = nBins - 1;
  const oneMinusMinSmooth = 1.0 - DN_MIN_SMOOTH;
  const oneMinusAlphaP = 1.0 - alphaP;
  const oneMinusMaxSpp = 1.0 - DN_MAX_SPP;
  const oneMinusAlphaPsd = 1.0 - alphaPsd;
  const oneMinusAlphaDd = 1.0 - DN_ALPHA_DD;

  for (let t = 0; t < nFrames; t++) {
    if ((t & 127) === 0) checkAbort(ctx);
    const base = t * nBins;
    const minReady = t >= minReadyAt;
    if (t > 0 && t % minFrames === 0) {
      const slot = ((t / minFrames - 1) % DN_MIN_WINDOWS) * nBins;
      minRing.set(minNow, slot);
      minNow.fill(Infinity);
      // Until the ring is full the lowest power may still be the voice.
      if (minReady) {
        minPast.fill(Infinity);
        for (let s = 0; s < DN_MIN_WINDOWS; s++) {
          const sOff = s * nBins;
          for (let k = 0; k < nBins; k++) {
            const v = minRing[sOff + k];
            if (v < minPast[k]) minPast[k] = v;
          }
        }
      }
    }

    // Pass 1: power, minimum-statistics floor, and raw Gerkmann-Hendriks SPP.
    const freezeNoise = anyZero && zeroFrame[t] === 1;
    if (minReady) {
      for (let k = 0; k < nBins; k++) {
        const rr = re[base + k];
        const ii = im[base + k];
        const y2 = rr * rr + ii * ii;
        y2Buf[k] = y2;

        if (!freezeNoise) {
          const sm = DN_MIN_SMOOTH * smooth[k] + oneMinusMinSmooth * y2;
          smooth[k] = sm;
          if (sm < minNow[k]) minNow[k] = sm;
          const past = minPast[k];
          if (past < Infinity) {
            const lowest = DN_MIN_BIAS * (sm < past ? sm : past);
            if (noisePsd[k] < lowest) noisePsd[k] = lowest;
          }
        }

        const arg = (y2 / noisePsd[k]) * xiFactor;
        pH1Raw[k] = arg > 40.0 ? 1.0 : 1.0 / (1.0 + xiPlus1 * Math.exp(-arg));
      }
    } else {
      for (let k = 0; k < nBins; k++) {
        const rr = re[base + k];
        const ii = im[base + k];
        const y2 = rr * rr + ii * ii;
        y2Buf[k] = y2;

        if (!freezeNoise) {
          const sm = (t === 0 && !hasCarry) ? y2 : DN_MIN_SMOOTH * smooth[k] + oneMinusMinSmooth * y2;
          smooth[k] = sm;
          if (sm < minNow[k]) minNow[k] = sm;
        }

        const arg = (y2 / noisePsd[k]) * xiFactor;
        pH1Raw[k] = arg > 40.0 ? 1.0 : 1.0 / (1.0 + xiPlus1 * Math.exp(-arg));
      }
    }

    // Pass 2: 3-bin frequency-neighborhood SPP smoothing + adaptive decision-directed
    // alpha_dd (fast consonant onsets) + Cohen OM-LSA spectral gain weighting.
    for (let k = 0; k < nBins; k++) {
      const y2 = y2Buf[k];
      const nPsd = noisePsd[k];
      const pL = pH1Raw[k > 0 ? k - 1 : 0];
      const pC = pH1Raw[k];
      const pR = pH1Raw[k < nBinsM1 ? k + 1 : nBinsM1];
      const pH1 = 0.2 * pL + 0.6 * pC + 0.2 * pR;
      // Protect sharp narrow speech harmonics (pC > 0.7) from empty neighbor bins in
      // both noise-PSD tracking and OM-LSA gain weighting, while keeping 3-bin smoothing
      // on weak/noise bins to suppress isolated musical-noise blips.
      const harmBlend = pC > 0.7 ? (pC >= 0.9 ? 1.0 : (pC - 0.7) * 5.0) : 0.0;
      const pGain = pH1 + harmBlend * (pC - pH1);

      let nextPsd = nPsd;
      if (!freezeNoise) {
        // Stagnation prevention: avoid locking SPP at 1.0 when noise rises permanently,
        // but cap the upward step multiplicatively so high-SNR sustained vowels aren't absorbed.
        const ps = alphaP * pSmooth[k] + oneMinusAlphaP * pGain;
        pSmooth[k] = ps;
        let estNoise;
        if (ps > DN_MAX_SPP && pC > DN_MAX_SPP) {
          const rawEst = oneMinusMaxSpp * y2 + DN_MAX_SPP * nPsd;
          const capEst = nPsd * stagStep;
          estNoise = rawEst < capEst ? rawEst : capEst;
        } else {
          estNoise = (1.0 - pGain) * y2 + pGain * nPsd;
        }
        nextPsd = Math.max(alphaPsd * nPsd + oneMinusAlphaPsd * estNoise, 1e-20);
        noisePsd[k] = nextPsd;
      }

      const postSnr = Math.min(y2 / nextPsd, 1e6);
      const excess = postSnr > 1.0 ? postSnr - 1.0 : 0.0;
      let xi;
      if (t === 0) {
        xi = DN_ALPHA_DD + oneMinusAlphaDd * excess;
      } else {
        const pg = prevGain[k];
        const pp = prevPost[k];
        // Lower alpha_dd briefly on fast consonant/transient onsets so attacks stay crisp.
        const onset = postSnr > 2.5 * pp && pGain > 0.65
          ? Math.min(1.0, (postSnr / (2.5 * (pp > 1.0 ? pp : 1.0)) - 1.0) * (1.0 / 3.0))
          : 0.0;
        const alphaDd = DN_ALPHA_DD - 0.14 * onset;
        xi = alphaDd * (pg * pg * pp) + (1.0 - alphaDd) * excess;
      }
      if (xi < DN_XI_MIN) xi = DN_XI_MIN;

      let gSafe;
      if (pGain <= 0.0) {
        gSafe = minGain;
      } else {
        let logGH1;
        if (xi === DN_XI_MIN && postSnr <= 1.0) {
          logGH1 = minXiLogGH1;
        } else {
          const xRatio = xi / (1.0 + xi);
          const nu = xRatio * (postSnr > 1.0 ? postSnr : 1.0);
          // Compute log(gH1) directly to avoid exp -> log -> exp round-trip per STFT bin.
          logGH1 = Math.log(xRatio) + 0.5 * expIntE1(nu);
          if (!Number.isFinite(logGH1) || logGH1 > 0.0) logGH1 = 0.0;
          else if (logGH1 < logMinGain) logGH1 = logMinGain;
        }

        if (pGain >= 1.0 && logGH1 === 0.0) {
          gSafe = 1.0;
        } else {
          // Cohen OM-LSA geometric combination strictly bounded within [minGain, 1.0].
          const g = Math.exp(pGain * logGH1 + (1.0 - pGain) * logMinGain);
          gSafe = !Number.isFinite(g) || g > 1.0 ? 1.0 : g < minGain ? minGain : g;
        }
      }

      prevGain[k] = gSafe;
      prevPost[k] = postSnr;

      re[base + k] *= gSafe;
      im[base + k] *= gSafe;
    }
    if (t === saveAt && carry) {
      carry.noisePsd = noisePsd.slice();
      carry.smooth = smooth.slice();
      carry.pSmooth = pSmooth.slice();
    }
  }

  return istft(re, im, nBins, nFrames, { nfft: DN_NFFT, hop: DN_HOP, length: chunk.length });
}

export function denoiseTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  // A fallback after a model load failure uses the Classic curve too.
  const atten = dfAttenLimDb(c, 'spectral');
  if (atten <= 0.0) {
    return {
      audio: track.audio,
      log: `denoise: ${track.name} — identity (atten=${atten.toFixed(1)} dB)`,
      metrics: { attenDb: 0.0, energyChangeDb: 0.0 },
    };
  }
  const minGain = dbToLin(-atten);
  const carry = { noisePsd: null, smooth: null, pSmooth: null };
  const audio = processChunked(
    track.audio,
    c.sr,
    (chunk) => denoiseChunk(chunk, c.sr, minGain, ctx, carry),
    {
      chunkS: DN_CHUNK_S,
      overlapS: 1.0,
      onProgress: chunkProgressFn(ctx),
      checkAbort: ctx.checkAbort,
    },
  );
  const before = meanEnergy(track.audio) + 1e-20;
  const after = meanEnergy(audio) + 1e-20;
  const changeDb = 10.0 * Math.log10(after / before);
  return {
    audio,
    log: `denoise: ${track.name} — MMSE-SPP/LSA, atten=${atten.toFixed(0)} dB, ${changeDb >= 0 ? '+' : ''}${changeDb.toFixed(1)} dB energy change`,
    metrics: { attenDb: atten, energyChangeDb: changeDb, engine: 'spectral' },
  };
}

// DeepFilterNet3 hears levels: a voice 20 dB under this loses words and one 30 dB under is wiped
// out, so every track is brought to this level for the network and scaled back afterwards.
const DFN_LEVEL = 0.25; // loud 50 ms blocks, RMS, with headroom for strong consonants
const DFN_MAX_PEAK = 1.25;
const DFN_MAX_GAIN = 1000.0;

function dfnInputGain(audio, sr) {
  const loud = percentile(blockRms(audio, Math.round(0.05 * sr)), 99.0);
  return Math.min(DFN_LEVEL / (loud + 1e-9), DFN_MAX_PEAK / (maxAbs(audio) + 1e-9), DFN_MAX_GAIN);
}

export async function denoiseTrackNeural(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const atten = dfAttenLimDb(c, c.denoiseEngine, ctx.leaveRoomForEcho);
  if (atten <= 0.0 || maxAbs(track.audio) <= DN_SILENCE_PEAK) {
    return {
      audio: track.audio,
      log: `denoise: ${track.name} — identity (atten=${atten.toFixed(1)} dB)`,
      metrics: { attenDb: 0.0, energyChangeDb: 0.0, engine: c.denoiseEngine },
    };
  }
  checkAbort(ctx);
  try {
    const env = adaptiveLevelEnvelope(track.audio, c.sr);
    const modelInput = env ? applyLevelEnvelope(track.audio, env, false) : track.audio;
    const gain = env ? 1.0 : dfnInputGain(track.audio, c.sr);
    const studio = c.denoiseEngine === 'studio';
    const share = studio ? 0.1 : 0.99;
    const audio = await denoiseDeepFilterNet3(modelInput, {
      sr: c.sr,
      attenLimDb: 100, // apply the user's limit once, after comparing the estimates
      gain,
      onProgress: (p) => ctx.onProgress?.(share * p),
      onStatus: ctx.onStatus,
      checkAbort: ctx.checkAbort,
    });
    const blend = await mixEstimates(modelInput, audio, gain, atten, studio, {
      automatic: !Number.isFinite(c.stageOverrides.denoise?.attenLimDb),
      ...ctx, onProgress: (p) => ctx.onProgress?.(share + (1 - share) * p),
    });
    if (env) applyLevelEnvelope(audio, env, true);
    const extra = blend.secondPass ? ` + DPDFNet8 (${Math.round(100 * blend.studioWeight)}% average)` : '';
    const before = meanEnergy(track.audio) + 1e-20;
    const after = meanEnergy(audio) + 1e-20;
    const changeDb = 10.0 * Math.log10(after / before);
    const levelNote = env ? 'adaptive input leveling' : `input ${gain >= 1 ? '+' : ''}${(20.0 * Math.log10(gain)).toFixed(0)} dB for the network`;
    return {
      audio,
      log: `denoise: ${track.name} — DeepFilterNet3${extra} (neural WASM), atten=${atten.toFixed(0)} dB, ${levelNote}, ${changeDb >= 0 ? '+' : ''}${changeDb.toFixed(1)} dB energy change`,
      metrics: { attenDb: atten, energyChangeDb: changeDb, ...blend, adaptiveLeveling: Boolean(env), fallback: false },
    };
  } catch (err) {
    if (err && typeof err === 'object' && err.__podcareAbort) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : String(err);
    ctx.onStatus?.('');
    const fallbackRes = denoiseTrack(track, c, ctx);
    return {
      audio: fallbackRes.audio,
      log: `${fallbackRes.log} (fallback from DeepFilterNet3: ${reason})`,
      metrics: { ...fallbackRes.metrics, engine: 'spectral', fallback: true, fallbackReason: reason },
    };
  }
}

// ---------------------------------------------------------------------------
// 8. Dereverberation via single-channel WPE (after nara-wpe)
// ---------------------------------------------------------------------------

const WPE_NFFT = 1024;
const WPE_HOP = 256;
const WPE_SILENCE_PEAK = 1e-7;
const WPE_MAX_ENERGY_GAIN_DB = 12.0;
// Weight floor relative to the loudest frame. Any lower and the 1/power weighting is
// dominated by silent frames, so the filter learns the noise floor instead of the room.
const WPE_WEIGHT_FLOOR = 1e-4;
// Taps sit two frames apart: at 11 ms a step, the filter reaches a quarter of a second back
// for the work that a tap on every frame spends on 60 ms.
const WPE_TAP_STEP = 2;
// Above this the echo dies quickly and the late-echo suppressor alone deals with it.
const WPE_MAX_HZ = 8000.0;
const LATE_DELAY_S = 0.05;
const LATE_MAX_T60_S = 1.5;
// A close microphone in a furnished room measures about 0.2 s and is left exactly alone.
// The stage fades in between the two, because the measurement is not sharper than that.
const WET_T60_S = 0.3;

function interpSubbandT60(hz, subband, fallbackT60) {
  if (!subband || !subband.centers?.length) return fallbackT60;
  const { centers, t60s } = subband;
  if (hz <= centers[0]) return t60s[0];
  const last = centers.length - 1;
  if (hz >= centers[last]) return t60s[last];
  for (let i = 0; i < last; i++) {
    if (hz <= centers[i + 1]) {
      const t = (hz - centers[i]) / Math.max(1e-6, centers[i + 1] - centers[i]);
      return Math.min(fallbackT60, t60s[i] + t * (t60s[i + 1] - t60s[i]));
    }
  }
  return fallbackT60;
}

/**
 * Late-reverb suppression with frequency-dependent sub-band T60(f) and
 * decision-directed MMSE/Wiener late-tail gain (minimal musical noise,
 * preserves airy consonant onsets).
 */
function suppressLateReverb(re, im, yPower, nBins, nFrames, sr, t60, floorLin, subband = null) {
  const lag = Math.max(1, Math.round((LATE_DELAY_S * sr) / WPE_HOP));
  if (lag >= nFrames) return;
  const alphaDd = 0.88;
  const df = sr / WPE_NFFT;
  // Precompute per-bin constants/state (~20 KB, L1-resident) and sweep frames
  // row-major so re/im/yPower accesses are strictly sequential (bit-exact).
  const perFrameArr = new Float64Array(nBins);
  const decayArr = new Float64Array(nBins);
  const tailArr = new Float64Array(nBins);
  const gArr = new Float64Array(nBins);
  const prevGammaArr = new Float64Array(nBins);
  for (let f = 0; f < nBins; f++) {
    const t60f = Math.max(0.12, interpSubbandT60(f * df, subband, t60));
    const pf = Math.pow(10.0, (-6.0 * WPE_HOP) / (t60f * sr));
    perFrameArr[f] = pf;
    decayArr[f] = 0.5 * Math.pow(pf, lag); // half: some of the energy is the voice itself
    gArr[f] = 1.0;
    prevGammaArr[f] = 1.0;
  }
  for (let t = lag; t < nFrames; t++) {
    const row = t * nBins;
    const lagRow = (t - lag) * nBins;
    for (let f = 0; f < nBins; f++) {
      const dec = decayArr[f] * yPower[lagRow + f];
      const nextTail = tailArr[f] * perFrameArr[f];
      const tail = nextTail > dec ? nextTail : dec;
      tailArr[f] = tail;
      const idx = row + f;
      const rv = re[idx];
      const iv = im[idx];
      const power = rv * rv + iv * iv;
      const gamma = Math.min(1e4, power / (tail + 1e-20));
      const excess = gamma > 1.0 ? gamma - 1.0 : 0.0;
      const prevG = gArr[f];
      const xi = alphaDd * (prevG * prevG * prevGammaArr[f]) + (1.0 - alphaDd) * excess;
      const wiener = xi / (1.0 + xi);
      const target = wiener < floorLin ? floorLin : wiener > 1.0 ? 1.0 : wiener;
      const g = target > prevG ? 0.35 * prevG + 0.65 * target : 0.65 * prevG + 0.35 * target;
      gArr[f] = g;
      prevGammaArr[f] = gamma;
      re[idx] = rv * g;
      im[idx] = iv * g;
    }
  }
}

/**
 * Hermitian positive-definite Cholesky solver (L L^H x = b) for K x K WPE normal equations.
 * Reads only the lower triangle of R and reuses caller-provided scratch buffers lRe/lIm.
 * ~2x faster and numerically cleaner than general complex Gaussian elimination.
 */
function solveHermitianLinear(rRe, rIm, rhsRe, rhsIm, kSize, outRe, outIm, lRe, lIm) {
  for (let i = 0; i < kSize; i++) {
    const rowI = i * kSize;
    for (let j = 0; j <= i; j++) {
      const rowJ = j * kSize;
      let sr = rRe[rowI + j];
      let si = rIm[rowI + j];
      for (let k = 0; k < j; k++) {
        const lrI = lRe[rowI + k], liI = lIm[rowI + k];
        const lrJ = lRe[rowJ + k], liJ = lIm[rowJ + k];
        // L[i,k] * conj(L[j,k])
        sr -= lrI * lrJ + liI * liJ;
        si -= liI * lrJ - lrI * liJ;
      }
      if (i === j) {
        if (sr <= 1e-24 || !Number.isFinite(sr)) return false;
        lRe[rowI + i] = Math.sqrt(sr);
        lIm[rowI + i] = 0.0;
      } else {
        const invD = 1.0 / lRe[rowJ + j];
        lRe[rowI + j] = sr * invD;
        lIm[rowI + j] = si * invD;
      }
    }
  }
  // Forward substitution: L y = rhs
  for (let i = 0; i < kSize; i++) {
    const rowI = i * kSize;
    let sr = rhsRe[i];
    let si = rhsIm[i];
    for (let k = 0; k < i; k++) {
      const lr = lRe[rowI + k], li = lIm[rowI + k];
      const yr = outRe[k], yi = outIm[k];
      sr -= lr * yr - li * yi;
      si -= lr * yi + li * yr;
    }
    const invD = 1.0 / lRe[rowI + i];
    outRe[i] = sr * invD;
    outIm[i] = si * invD;
  }
  // Back substitution: L^H x = y
  for (let i = kSize - 1; i >= 0; i--) {
    let sr = outRe[i];
    let si = outIm[i];
    for (let k = i + 1; k < kSize; k++) {
      const lr = lRe[k * kSize + i], li = lIm[k * kSize + i];
      const xr = outRe[k], xi = outIm[k];
      // conj(L[k,i]) * x[k]
      sr -= lr * xr + li * xi;
      si -= lr * xi - li * xr;
    }
    const invD = 1.0 / lRe[i * kSize + i];
    const xr = sr * invD;
    const xi = si * invD;
    if (!Number.isFinite(xr) || !Number.isFinite(xi)) return false;
    outRe[i] = xr;
    outIm[i] = xi;
  }
  return true;
}

function wpeChunk(chunk, sr, taps, delay, iterations, late, amount, ctx = {}) {
  if (chunk.length < WPE_NFFT || maxAbs(chunk) <= WPE_SILENCE_PEAK) {
    return { out: chunk, fallback: false };
  }
  const { re, im, nBins, nFrames } = stft(chunk, { nfft: WPE_NFFT, hop: WPE_HOP, sr });
  if (nFrames <= delay + WPE_TAP_STEP * taps) {
    return { out: chunk, fallback: false };
  }

  // Always retain original input power for Nara-WPE [f-1, f, f+1] PSD weighting
  // (and reuse it in suppressLateReverb when enabled).
  const yPower = new Float64Array(re.length);
  for (let i = 0; i < re.length; i++) {
    const rv = re[i], iv = im[i];
    yPower[i] = rv * rv + iv * iv;
  }
  const wpeBins = Math.min(nBins, Math.ceil((WPE_MAX_HZ * WPE_NFFT) / sr));
  const yRe = new Float64Array(nFrames);
  const yIm = new Float64Array(nFrames);
  const xRe = new Float64Array(nFrames);
  const xIm = new Float64Array(nFrames);
  const invW = new Float64Array(nFrames);
  // Pack stride-2 WPE frames (t = 2*m, src = 2*(m - k - dHalf) + dPar) into contiguous
  // half-length buffers so Hermitian Gram matrix accumulation runs strictly stride-1.
  const dHalf = (delay + 1) >> 1;
  const dPar = delay & 1;
  const halfN = (nFrames + 1) >> 1;
  const ypLen = (nFrames - dPar + 1) >> 1;
  const yEvenRe = new Float64Array(halfN);
  const yEvenIm = new Float64Array(halfN);
  const ypRe = new Float64Array(ypLen);
  const ypIm = new Float64Array(ypLen);
  const invWp = new Float64Array(halfN);
  const wpRe = new Float64Array(halfN);
  const wpIm = new Float64Array(halfN);

  const k2 = taps * taps;
  const rRe = new Float64Array(k2);
  const rIm = new Float64Array(k2);
  const lRe = new Float64Array(k2);
  const lIm = new Float64Array(k2);
  const pRe = new Float64Array(taps);
  const pIm = new Float64Array(taps);
  const gRe = new Float64Array(taps);
  const gIm = new Float64Array(taps);

  for (let f = 0; f < wpeBins; f++) {
    if ((f & 15) === 0) checkAbort(ctx);
    const fLo = f > 0 ? f - 1 : 0;
    const fHi = f + 1 < nBins ? f + 1 : nBins - 1;
    let maxPower = 0.0;
    for (let t = 0; t < nFrames; t++) {
      const idx = t * nBins + f;
      const yr = re[idx];
      const yi = im[idx];
      yRe[t] = yr;
      yIm[t] = yi;
      xRe[t] = yr;
      xIm[t] = yi;
      const pw = yPower[idx];
      if (pw > maxPower) maxPower = pw;
    }
    if (maxPower <= 1e-20) continue;
    for (let m = 0; m < halfN; m++) {
      yEvenRe[m] = yRe[m << 1];
      yEvenIm[m] = yIm[m << 1];
    }
    for (let m = 0; m < ypLen; m++) {
      const idx = (m << 1) + dPar;
      ypRe[m] = yRe[idx];
      ypIm[m] = yIm[idx];
    }

    let binFailed = false;
    for (let it = 0; it < iterations; it++) {
      let iterMaxP = 0.0;
      for (let t = 0; t < nFrames; t++) {
        const row = t * nBins;
        const xc = xRe[t] * xRe[t] + xIm[t] * xIm[t];
        // Nara-WPE 3-bin frequency-neighborhood PSD estimate [f-1, f, f+1] reduces
        // single-bin variance and protects narrow speech harmonics.
        const pw = 0.25 * yPower[row + fLo] + 0.5 * xc + 0.25 * yPower[row + fHi];
        invW[t] = pw;
        if (pw > iterMaxP) iterMaxP = pw;
      }
      if (iterMaxP <= 1e-20) break;
      const eps = WPE_WEIGHT_FLOOR * iterMaxP;
      for (let t = 0; t < nFrames; t += 2) {
        const pw = invW[t];
        invWp[t >> 1] = 1.0 / (pw > eps ? pw : eps);
      }

      // Build lower triangle of Hermitian correlation matrix R and cross-correlation vector p
      // over contiguous stride-1 half-length buffers (4x unrolled dot products).
      for (let j = 0; j < taps; j++) {
        const shiftJ = j + dHalf;
        const m0J = shiftJ;
        for (let m = m0J; m < halfN; m++) {
          const wt = invWp[m];
          const src = m - shiftJ;
          wpRe[m] = wt * ypRe[src];
          wpIm[m] = wt * ypIm[src];
        }
        let pr0 = 0.0, pi0 = 0.0, pr1 = 0.0, pi1 = 0.0;
        let m = m0J;
        const mEnd2 = m0J + ((halfN - m0J) & ~1);
        for (; m < mEnd2; m += 2) {
          const ar0 = wpRe[m], ai0 = wpIm[m], br0 = yEvenRe[m], bi0 = yEvenIm[m];
          const ar1 = wpRe[m + 1], ai1 = wpIm[m + 1], br1 = yEvenRe[m + 1], bi1 = yEvenIm[m + 1];
          pr0 += ar0 * br0 + ai0 * bi0;
          pi0 += ai0 * br0 - ar0 * bi0;
          pr1 += ar1 * br1 + ai1 * bi1;
          pi1 += ai1 * br1 - ar1 * bi1;
        }
        if (m < halfN) {
          const ar = wpRe[m], ai = wpIm[m], br = yEvenRe[m], bi = yEvenIm[m];
          pr0 += ar * br + ai * bi;
          pi0 += ai * br - ar * bi;
        }
        pRe[j] = pr0 + pr1;
        pIm[j] = pi0 + pi1;

        for (let k = j; k < taps; k++) {
          const shiftK = k + dHalf;
          let rr0 = 0.0, ri0 = 0.0, rr1 = 0.0, ri1 = 0.0;
          let mk = shiftK;
          const mkEnd4 = shiftK + ((halfN - shiftK) & ~3);
          for (; mk < mkEnd4; mk += 4) {
            const sk = mk - shiftK;
            const ar0 = wpRe[mk], ai0 = wpIm[mk], br0 = ypRe[sk], bi0 = ypIm[sk];
            const ar1 = wpRe[mk + 1], ai1 = wpIm[mk + 1], br1 = ypRe[sk + 1], bi1 = ypIm[sk + 1];
            const ar2 = wpRe[mk + 2], ai2 = wpIm[mk + 2], br2 = ypRe[sk + 2], bi2 = ypIm[sk + 2];
            const ar3 = wpRe[mk + 3], ai3 = wpIm[mk + 3], br3 = ypRe[sk + 3], bi3 = ypIm[sk + 3];
            rr0 += (ar0 * br0 + ai0 * bi0) + (ar2 * br2 + ai2 * bi2);
            ri0 += (ai0 * br0 - ar0 * bi0) + (ai2 * br2 - ar2 * bi2);
            rr1 += (ar1 * br1 + ai1 * bi1) + (ar3 * br3 + ai3 * bi3);
            ri1 += (ai1 * br1 - ar1 * bi1) + (ai3 * br3 - ar3 * bi3);
          }
          for (; mk < halfN; mk++) {
            const ar = wpRe[mk], ai = wpIm[mk];
            const sk = mk - shiftK;
            const br = ypRe[sk], bi = ypIm[sk];
            rr0 += ar * br + ai * bi;
            ri0 += ai * br - ar * bi;
          }
          const kj = k * taps + j;
          rRe[kj] = rr0 + rr1;
          rIm[kj] = -(ri0 + ri1);
        }
      }

      // Diagonal loading proportional to mean diagonal energy stabilizes rank-deficient bins.
      let trace = 0.0;
      for (let j = 0; j < taps; j++) trace += rRe[j * taps + j];
      if (trace <= 1e-20 || !Number.isFinite(trace)) {
        binFailed = true;
        break;
      }
      const load = 1e-6 * (trace / taps);
      for (let j = 0; j < taps; j++) {
        const d = j * taps + j;
        rRe[d] += load;
        rIm[d] = 0.0;
      }

      if (!solveHermitianLinear(rRe, rIm, pRe, pIm, taps, gRe, gIm, lRe, lIm)) {
        binFailed = true;
        break;
      }

      // X[t] = Y[t] - sum_k conj(g[k]) * Y[t - delay - WPE_TAP_STEP * k]
      for (let t = 0; t < nFrames; t++) {
        let xr = yRe[t];
        let xi = yIm[t];
        const maxK = t - delay;
        if (maxK >= 0) {
          const kLim = Math.min(taps, Math.floor(maxK / WPE_TAP_STEP) + 1);
          for (let k = 0; k < kLim; k++) {
            const src = maxK - WPE_TAP_STEP * k;
            const gr = gRe[k];
            const gi = gIm[k];
            const yr = yRe[src];
            const yi = yIm[src];
            xr -= gr * yr + gi * yi;
            xi -= gr * yi - gi * yr;
          }
        }
        if (!Number.isFinite(xr) || !Number.isFinite(xi)) {
          binFailed = true;
          break;
        }
        xRe[t] = xr;
        xIm[t] = xi;
      }
      if (binFailed) break;
    }

    if (!binFailed) {
      for (let t = 0; t < nFrames; t++) {
        const idx = t * nBins + f;
        re[idx] = xRe[t];
        im[idx] = xIm[t];
      }
    }
  }

  if (late) suppressLateReverb(re, im, yPower, nBins, nFrames, sr, late.t60, late.floorLin, late.subband);

  const out = istft(re, im, nBins, nFrames, { nfft: WPE_NFFT, hop: WPE_HOP, length: chunk.length });
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) {
      return { out: chunk, fallback: true };
    }
  }
  const before = meanEnergy(chunk) + 1e-20;
  const after = meanEnergy(out) + 1e-20;
  const gainDb = 10.0 * Math.log10(after / before);
  if (gainDb > WPE_MAX_ENERGY_GAIN_DB) {
    return { out: chunk, fallback: true };
  }
  if (amount < 1.0) {
    for (let i = 0; i < out.length; i++) out[i] = chunk[i] + amount * (out[i] - chunk[i]);
  }
  return { out, fallback: false };
}

export function dereverbTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  if (stageStrength(c, 'dereverb') <= 0.0) {
    return {
      audio: track.audio,
      log: `dereverb: ${track.name} — skipped (strength=0)`,
      metrics: { taps: 0, iterations: 0, energyChangeDb: 0.0, fallbackChunks: 0 },
    };
  }
  if (c.wpeDelay < 1) {
    throw new Error('wpeDelay must be at least 1 frame');
  }
  const taps = wpeTaps(c);
  const iterations = wpeIterations(c);
  let fallbackChunks = 0;
  const t60 = Math.min(LATE_MAX_T60_S, estimateT60(track.audio, c.sr));
  const amount = repairMix(c, 'dereverb') * Math.min(1.0, (t60 - DRY_T60_S) / (WET_T60_S - DRY_T60_S));
  if (amount <= 0.0) {
    return {
      audio: track.audio,
      log: `dereverb: ${track.name} — no room echo to cut${t60 > 0.0 ? ` (${t60.toFixed(2)} s)` : ''}`,
      metrics: { taps: 0, iterations: 0, delay: c.wpeDelay, t60, energyChangeDb: 0.0, fallbackChunks: 0 },
    };
  }
  const lateDb = dereverbTailDb(c);
  const subband = lateDb > 0 ? estimateSubbandT60(track.audio, c.sr, t60) : null;
  const late = lateDb > 0 ? { t60, floorLin: dbToLin(-lateDb), subband } : null;

  const audio = processChunked(
    track.audio,
    c.sr,
    (chunk) => {
      const { out, fallback } = wpeChunk(chunk, c.sr, taps, c.wpeDelay, iterations, late, amount, ctx);
      if (fallback) fallbackChunks++;
      return out;
    },
    {
      chunkS: c.dereverbChunkS,
      overlapS: 1.0,
      onProgress: chunkProgressFn(ctx),
      checkAbort: ctx.checkAbort,
    },
  );
  const before = meanEnergy(track.audio) + 1e-20;
  const after = meanEnergy(audio) + 1e-20;
  const changeDb = 10.0 * Math.log10(after / before);
  const fbNote = fallbackChunks > 0 ? `, ${fallbackChunks} fallback chunk(s)` : '';
  return {
    audio,
    log: `dereverb: ${track.name} — WPE(taps=${taps}, delay=${c.wpeDelay}, it=${iterations}), room echo ${t60.toFixed(2)} s${amount < 1.0 ? ` (${Math.round(100 * amount)}% applied)` : ''}, tail cut up to ${lateDb.toFixed(0)} dB, ${changeDb >= 0 ? '+' : ''}${changeDb.toFixed(1)} dB energy change${fbNote}`,
    metrics: { taps, iterations, delay: c.wpeDelay, t60, energyChangeDb: changeDb, fallbackChunks },
  };
}
