/**
 * Podcare restoration DSP stages (zero-build ES module).
 *
 * Ports the 8 restoration stages from Podcare's Python pipeline:
 *   1. restoreDropoutsTrack  (dropouts.py)
 *   2. repairTrack           (repair.py — selective declick/declip + Butterworth HPF)
 *   3. dethumpTrack          (dethump.py)
 *   4. dehumTrack            (dehum.py)
 *   5. alignSession          (align.py)
 *   6. deplosiveTrack        (plosives.py)
 *   7. denoiseTrack          (local Gerkmann-Hendriks 2012 SPP + Ephraim-Malah MMSE-LSA)
 *   8. dereverbTrack         (single-channel WPE matching nara-wpe)
 *
 * All track stages accept (track, cfg, ctx = {}) with track = { name, audio: Float32Array }
 * and return { audio: Float32Array, log: string, metrics: object }.
 * alignSession accepts (session, cfg, ctx = {}) with session = { sr, tracks }
 * and returns { tracks: Array, log: string, metrics: object }.
 */

import {
  normalizeConfig,
  dbToLin,
  dehumMaxHarmonics,
  dehumMarginDb,
  repairDeclickThreshold,
  repairDeclipThreshold,
  dfAttenLimDb,
  wpeTaps,
  wpeIterations,
  dereverbTailDb,
  dropoutMaxGapMs,
  dethumpMarginDb,
  dethumpDepthDb,
  plosiveBurstMult,
  blockRms,
  percentile,
  smoothGain,
  processChunked,
  resampleAudio,
  hannWindow,
  rfft,
  irfft,
  stft,
  istft,
  butterworthSos,
  rbjNotch,
  sosfilt,
  sosfiltfilt,
} from './core.js';
import { denoiseDeepFilterNet3 } from '../vendor/deepfilternet3.js';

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

/** Levinson-Durbin forward LPC coefficients: x[n] ~= sum_{k=0}^{order-1} a[k] * x[n-1-k]. */
const AR_ITERATIONS = 3;

function lpcCoeffs(x, order, regRel = 0.0) {
  const n = x.length;
  const a = new Float64Array(order);
  if (n <= order + 1) return a;

  const r = new Float64Array(order + 1);
  for (let lag = 0; lag <= order; lag++) {
    let sum = 0.0;
    const lim = n - lag;
    for (let i = 0; i < lim; i++) {
      sum += x[i] * x[i + lag];
    }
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
    if (!Number.isFinite(ref) || Math.abs(ref) >= 1.0) break;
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
// 1. Dropout / short-gap restoration (dropouts.py)
// ---------------------------------------------------------------------------

const DO_BLOCK_S = 0.003;
const DO_DROP_DB = 25.0;
const DO_CONTEXT_S = 0.3;
const DO_FILL_SR = 16000;
const DO_FILL_CONTEXT_S = 0.1;
const DO_FILL_MARGIN = 3;
const DO_AR_ORDER = 256;
const DO_MAX_FILL_PER_MIN_S = 1.2;
const DO_HOLE_FLOOR_MARGIN_DB = 6.0;
const DO_HOLE_ABS_DBFS = -60.0;
const DO_FLOOR_PERCENTILE = 5.0;

function findDropouts(audio, sr, maxGapS) {
  const hop = Math.max(1, Math.floor(DO_BLOCK_S * sr));
  const rms = blockRms(audio, hop);
  const nBlocks = rms.length;
  if (nBlocks < 8) return [];

  const db = new Float64Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    db[i] = 20.0 * Math.log10(rms[i] + 1e-12);
  }
  const ctx = Math.max(1, Math.floor(DO_CONTEXT_S / DO_BLOCK_S));
  const speechRms = Math.max(
    percentile(rms, 90.0) * dbToLin(-28.0),
    dbToLin(-55.0),
  );
  const maxBlocks = Math.max(0, Math.round(maxGapS / DO_BLOCK_S));
  const globalRef = percentile(db, 90.0);
  const noiseFloorDb = percentile(db, DO_FLOOR_PERCENTILE);
  const holeCeilingDb = Math.min(noiseFloorDb + DO_HOLE_FLOOR_MARGIN_DB, DO_HOLE_ABS_DBFS);

  const candidates = [];
  const globalThresh = globalRef - DO_DROP_DB;
  for (let i = 0; i < nBlocks; i++) {
    if (db[i] <= globalThresh || db[i] <= -65.0) {
      candidates.push(i);
    }
  }
  if (candidates.length === 0) return [];

  const out = [];
  const scratch = new Float64Array(ctx * 2 + 2);
  let k = 0;
  while (k < candidates.length) {
    const i = candidates[k];
    const lo = Math.max(0, i - ctx);
    const hi = Math.min(nBlocks, i + ctx);
    let cLen = 0;
    for (let m = lo; m < i; m++) scratch[cLen++] = db[m];
    for (let m = i + 1; m < hi; m++) scratch[cLen++] = db[m];
    let ref = -120.0;
    if (cLen > 0) {
      const sub = scratch.subarray(0, cLen);
      sub.sort();
      const mid = cLen >> 1;
      ref = (cLen & 1) ? sub[mid] : 0.5 * (sub[mid - 1] + sub[mid]);
    }
    const dropLevel = ref - DO_DROP_DB;
    if (db[i] > dropLevel) {
      k++;
      continue;
    }
    let j = i;
    while (j < nBlocks && db[j] <= dropLevel) {
      j++;
    }
    while (k < candidates.length && candidates[k] < j) {
      k++;
    }
    const span = j - i;
    if (span >= 1 && span <= maxBlocks) {
      let minDb = db[i];
      for (let m = i + 1; m < j; m++) {
        if (db[m] < minDb) minDb = db[m];
      }
      // A lost packet cuts speech off within a block or two on both sides; a pause fades in and out.
      const before = Math.max(i - 2, 0);
      const after = Math.min(j + 1, nBlocks - 1);
      const edgeDb = Math.max(minDb + DO_DROP_DB, 20.0 * Math.log10(speechRms));
      if (
        minDb <= holeCeilingDb
        && i > 0
        && j < nBlocks
        && Math.max(db[before], db[i - 1]) > edgeDb
        && Math.max(db[j], db[after]) > edgeDb
      ) {
        // The blocks rarely line up with the hole: widen to its real edges, sample by sample.
        const quiet = Math.max(1e-7, 4.0 * dbToLin(minDb));
        let start = i * hop;
        let end = Math.min(audio.length, j * hop);
        for (let m = 0; m < hop && start > 0 && Math.abs(audio[start - 1]) <= quiet; m++) start--;
        for (let m = 0; m < hop && end < audio.length && Math.abs(audio[end]) <= quiet; m++) end++;
        out.push([start, end]);
      }
    }
  }
  return out;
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
  for (let u = 0; u < m; u++) {
    bound[u] = s[idx[u]];
    if (!side) s[idx[u]] = 0.0;
  }
  for (let iter = 0; iter < AR_ITERATIONS; iter++) {
    const coeffs = lpcCoeffs(s, order, 1e-5);
    a[0] = 1.0;
    for (let k = 0; k < order; k++) a[k + 1] = -coeffs[k];
    for (let l = 0; l <= order; l++) {
      let acc = 0.0;
      for (let k = 0; k + l <= order; k++) acc += a[k] * a[k + l];
      b[l] = acc;
    }
    for (let u = 0; u < m; u++) s[idx[u]] = 0.0;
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
      const kLo = Math.max(0, u - bw);
      for (let v = kLo; v <= u; v++) {
        const d = idx[u] - idx[v];
        let acc = d <= order ? b[d] : 0.0;
        const rowV = v * w;
        for (let k = Math.max(kLo, v - bw); k < v; k++) {
          acc -= chol[row + k - u + bw] * chol[rowV + k - v + bw];
        }
        chol[row + v - u + bw] = v < u ? acc / chol[rowV + bw] : Math.sqrt(Math.max(acc, 1e-9 * b[0]));
      }
    }
    for (let u = 0; u < m; u++) {
      const row = u * w;
      let acc = x[u];
      for (let k = Math.max(0, u - bw); k < u; k++) acc -= chol[row + k - u + bw] * x[k];
      x[u] = acc / chol[row + bw];
    }
    for (let u = m - 1; u >= 0; u--) {
      let acc = x[u];
      const kHi = Math.min(m - 1, u + bw);
      for (let k = u + 1; k <= kHi; k++) acc -= chol[k * w + u - k + bw] * x[k];
      x[u] = acc / chol[u * w + bw];
    }
    for (let u = 0; u < m; u++) {
      let v = x[u];
      if (side && (side[u] > 0 ? v < bound[u] : v > bound[u])) v = bound[u];
      s[idx[u]] = v;
    }
  }
}

function indexRange(from, to) {
  const idx = new Int32Array(to - from);
  for (let i = 0; i < idx.length; i++) idx[i] = from + i;
  return idx;
}

/** Fills audio[start..end) from both sides, at a reduced rate so the model can span a pitch period. */
function fillGap(audio, sr, start, end) {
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
  for (let i = start; i < end; i++) audio[i] = fill[i - lo];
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
// 2. Distortion repair: selective declick + declip + HPF (repair.py)
// ---------------------------------------------------------------------------

const CLICK_OVER_PITCH = 4;
const CLICK_OVER_NEIGHBOURS = 3;
const CLICK_MAX_S = 0.000125;
const CLICK_NEIGHBOUR_S = 0.002;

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
function selectiveDeclick(audio, sr, threshold, ctx = {}) {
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
    // Compute forward residual across the whole window for MAD scale estimate.
    let resCount = 0;
    for (let i = order; i < wLen; i++) {
      let pred = 0.0;
      for (let k = 0; k < order; k++) {
        pred += a[k] * wBuf[i - 1 - k];
      }
      absRes[resCount++] = Math.abs(wBuf[i] - pred);
    }
    const madSub = absRes.subarray(0, resCount);
    madSub.sort();
    const mid = resCount >> 1;
    const mad = (resCount & 1) ? madSub[mid] : 0.5 * (madSub[mid - 1] + madSub[mid]);
    // 1.4826 * MAD estimates Gaussian std; floor protects float32 quantization on pure tones.
    const sigma = Math.max(1.4826 * mad, 0.005 * rms, 1e-5);
    // Voiced speech has a residual spike every pitch period; a click has to stand clear of those too.
    const limit = Math.max(threshold * sigma, CLICK_OVER_PITCH * madSub[Math.floor(0.99 * (resCount - 1))]);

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
      let pred = 0.0;
      for (let k = 0; k < order; k++) {
        pred += a[k] * cleanHist[i - 1 - k];
      }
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
  const ctxHalf = 256;
  for (let idx = 0; idx < merged.length; idx++) {
    const [s, e] = merged[idx];
    const cStart = Math.max(0, s - ctxHalf);
    const seg = Float64Array.from(out.subarray(cStart, Math.min(n, e + ctxHalf)));
    arInterpolate(seg, indexRange(s - cStart, e - cStart), 2 * order);
    for (let i = s; i < e; i++) out[i] = seg[i - cStart];
    totalRepaired += e - s;
  }

  return { audio: out, count: merged.length, samples: totalRepaired };
}

const DECLIP_ORDER = 64;
const DECLIP_BLOCK = 1024;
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

  const clipEps = Math.max(2e-5, 5e-5 * peak);
  const maxRun = Math.max(16, Math.round(0.02 * sr));
  // Strength 0 (14) -> 2.1% overshoot; strength 0.8 (7.6) -> 1.14%; strength 1.0 (6) -> 0.9%.
  const minOvFrac = threshold * 0.0015;
  const levelFloor = 0.5 * peak;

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
      if (isExtremum && overshoot / peak >= minOvFrac) {
        clips.push([i, j, side]);
        samples += runLen;
      }
    }
    i = j;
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
    for (let u = 0; u < idx.length; u++) out[lo + idx[u]] = seg[idx[u]];
    r = next;
  }
  return { audio: out, count: clips.length, samples };
}

export function repairTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const doDeclip = Boolean(c.declip);
  const doHpf = c.hpfHz > 0;
  if (!doDeclip && !doHpf) {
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

    const dc = selectiveDeclick(audio, c.sr, declickThr, ctx);
    audio = dc.audio;
    clicksRepaired = dc.count;
    clickSamples = dc.samples;
    parts.push(`adeclick(thr=${declickThr.toFixed(1)}, method=save, ${clicksRepaired} clicks)`);
  }

  if (doHpf) {
    checkAbort(ctx);
    const sos = butterworthSos(2, c.hpfHz, 'highpass', c.sr);
    audio = sosfilt(sos, audio);
    parts.push(`highpass(f=${c.hpfHz}, poles=2)`);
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
    },
  };
}

// ---------------------------------------------------------------------------
// 3. LF de-thump / handling-noise gate (dethump.py)
// ---------------------------------------------------------------------------

const LB_BLOCK_S = 0.01;
const LB_SUB_HZ = 50.0;
const LB_SEGMENT_S = 10.0;
const LB_MIN_SPEECH_BLOCKS = 50;
const LB_SPEECH_FRAC = 0.01;
const LB_AUDIBLE_FRAC = 1e-4;
const LB_SUB_FLOOR = dbToLin(-24.0);
const LB_UNVOICED_FRAC = 0.5;
const LB_RELEASE_BLOCKS = 3.0;

/**
 * Turns down bursts of low sound: a knock on the desk, a bump on the stand, a popped P.
 * A burst is what lifts the low end far above the level it usually has nearby. Below 50 Hz
 * there is no voice, so that band shows a burst under any speaker and is brought back to its
 * usual level. From there to `lowHz` lies the pitch of a low voice: it is steadier, so half the margin
 * is enough, and it is turned down by `depthDb` at most, also whenever the band below is.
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
      // A low voice comes with sound above it: with little there, less of the low band can be voice.
      const voiced = Math.min(Math.max(usualShare * eRest[i], LB_UNVOICED_FRAC * lowHere), lowHere);
      const limitLow = Math.max(marginLow * voiced, audible);
      if (eSub[i] > limitSub) subGain[i] = Math.max(limitSub / eSub[i], LB_SUB_FLOOR);
      if (eLow[i] > limitLow) lowGain[i] = limitLow / eLow[i];
      lowGain[i] = Math.max(Math.min(lowGain[i], subGain[i]), duck);
      if (lowGain[i] < 1.0) blocks++;
    }
  }
  if (blocks === 0) return { audio, blocks };

  const gSub = smoothGain(subGain, 0.0, LB_RELEASE_BLOCKS);
  const gLow = smoothGain(lowGain, 0.0, LB_RELEASE_BLOCKS);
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
  const res = limitLowBursts(track.audio, c.sr, DT_LOW_HZ, dethumpMarginDb(c), depth);
  if (!res || res.blocks === 0) {
    return {
      audio: track.audio,
      log: `dethump: ${track.name} — none detected`,
      metrics: { duckedBlocks: 0, depthDb: depth },
    };
  }
  return {
    audio: res.audio,
    log: `dethump: ${track.name} — turned down ${res.blocks} block(s) of low bursts`,
    metrics: { duckedBlocks: res.blocks, depthDb: depth },
  };
}

// ---------------------------------------------------------------------------
// 4. De-hum / mains harmonic notching (dehum.py)
// ---------------------------------------------------------------------------

const DH_NOTCH_Q = 30.0;
const DH_NPERSEG = 1 << 15; // 32768
const DH_MAINS = [50.0, 60.0];
const DH_MAINS_TOL_HZ = 1.0;
const DH_MAX_HARMONIC_HZ = 1500.0;
const DH_PROBE_WINDOWS = 8;
const DH_PROBE_WINDOW_S = 8.0;
const DH_BLOCK_S = 0.05;
const DH_STEADY_PERCENTILE = 20.0;
const DH_HEADROOM = 2.0;

function psdProbe(audio, sr) {
  const win = Math.floor(DH_PROBE_WINDOW_S * sr);
  if (audio.length <= win * DH_PROBE_WINDOWS) {
    const out = new Float64Array(audio.length);
    for (let i = 0; i < audio.length; i++) out[i] = audio[i];
    return out;
  }
  const out = new Float64Array(win * DH_PROBE_WINDOWS);
  const maxStart = audio.length - win;
  for (let w = 0; w < DH_PROBE_WINDOWS; w++) {
    const start = Math.floor((w * maxStart) / (DH_PROBE_WINDOWS - 1));
    const dst = w * win;
    for (let i = 0; i < win; i++) {
      out[dst + i] = audio[start + i];
    }
  }
  return out;
}

/**
 * Per bin, the 20th percentile of the periodogram across segments, in dB. Speech comes
 * and goes while hum does not, so hum stands out here even where speech buries it in
 * the average, and a knock or a room that rings at 50 Hz does not.
 */
function steadySpectrumDb(x, sr, nperseg) {
  const step = nperseg >> 1;
  const win = hannWindow(nperseg);
  const seg = new Float64Array(nperseg);
  const nBins = Math.min((nperseg >> 1) + 1, Math.ceil((DH_MAX_HARMONIC_HZ * 1.1 * nperseg) / sr));
  const segments = [];
  for (let start = 0; start + nperseg <= x.length; start += step) {
    let mean = 0.0;
    for (let i = 0; i < nperseg; i++) mean += x[start + i];
    mean /= nperseg;
    for (let i = 0; i < nperseg; i++) seg[i] = (x[start + i] - mean) * win[i];
    const { re, im } = rfft(seg, nperseg);
    const power = new Float64Array(nBins);
    for (let k = 0; k < nBins; k++) power[k] = re[k] * re[k] + im[k] * im[k];
    segments.push(power);
  }
  const freqs = new Float64Array(nBins);
  const steadyDb = new Float64Array(nBins);
  const column = new Float64Array(segments.length);
  for (let k = 0; k < nBins; k++) {
    for (let i = 0; i < segments.length; i++) column[i] = segments[i][k];
    freqs[k] = (k * sr) / nperseg;
    steadyDb[k] = 10.0 * Math.log10(percentile(column, DH_STEADY_PERCENTILE) + 1e-20);
  }
  return { freqs, steadyDb };
}

function localFloorDb(pDb, idx, half = 16) {
  const lo = Math.max(0, idx - half);
  const hi = Math.min(pDb.length, idx + half + 1);
  const leftEnd = Math.max(lo, idx - 1);
  const rightStart = idx + 2;
  const buf = [];
  for (let k = lo; k < leftEnd; k++) buf.push(pDb[k]);
  for (let k = rightStart; k < hi; k++) buf.push(pDb[k]);
  if (buf.length === 0) return pDb[idx];
  buf.sort((a, b) => a - b);
  const mid = buf.length >> 1;
  return (buf.length & 1) ? buf[mid] : 0.5 * (buf[mid - 1] + buf[mid]);
}

function detectMains(freqs, pDb, marginDb) {
  let bestProm = -Infinity;
  let bestPk = -1;
  for (let m = 0; m < DH_MAINS.length; m++) {
    const nominal = DH_MAINS[m];
    let localMax = -Infinity;
    let pk = -1;
    for (let k = 0; k < freqs.length; k++) {
      const f = freqs[k];
      if (f < nominal - DH_MAINS_TOL_HZ) continue;
      if (f > nominal + DH_MAINS_TOL_HZ) break;
      if (pDb[k] > localMax) {
        localMax = pDb[k];
        pk = k;
      }
    }
    if (pk >= 0) {
      const prom = pDb[pk] - localFloorDb(pDb, pk);
      if (prom > bestProm) {
        bestProm = prom;
        bestPk = pk;
      }
    }
  }
  if (bestPk < 0 || bestProm < marginDb) return null;
  if (bestPk > 0 && bestPk < freqs.length - 1) {
    const left = pDb[bestPk - 1];
    const center = pDb[bestPk];
    const right = pDb[bestPk + 1];
    const denom = left - 2.0 * center + right;
    let delta = Math.abs(denom) > 1e-12 ? 0.5 * (left - right) / denom : 0.0;
    if (delta > 0.5) delta = 0.5;
    else if (delta < -0.5) delta = -0.5;
    return freqs[bestPk] + delta * (freqs[bestPk + 1] - freqs[bestPk]);
  }
  return freqs[bestPk];
}

function findHumHarmonics(freqs, steadyDb, f0, sr, maxH, marginDb) {
  const nyq = sr * 0.5;
  const df = freqs.length > 1 ? freqs[1] - freqs[0] : 1.0;
  const out = [];
  for (let k = 1; k <= maxH; k++) {
    const fc = k * f0;
    if (fc > DH_MAX_HARMONIC_HZ || fc >= nyq * 0.95) break;
    const idx = Math.max(0, Math.min(freqs.length - 1, Math.round(fc / df)));
    if (k === 1 || steadyDb[idx] - localFloorDb(steadyDb, idx) >= marginDb) {
      out.push(fc);
    }
  }
  return out;
}

export function dehumTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const maxH = dehumMaxHarmonics(c);
  if (maxH < 1 || track.audio.length < DH_NPERSEG) {
    return {
      audio: track.audio,
      log: `dehum: ${track.name} — skipped`,
      metrics: { f0: null, harmonics: [] },
    };
  }
  checkAbort(ctx);

  const margin = dehumMarginDb(c);
  const { freqs, steadyDb } = steadySpectrumDb(psdProbe(track.audio, sr), sr, DH_NPERSEG);
  const f0 = detectMains(freqs, steadyDb, margin);
  if (f0 === null) {
    return {
      audio: track.audio,
      log: `dehum: ${track.name} — no mains hum detected`,
      metrics: { f0: null, harmonics: [] },
    };
  }
  const humFreqs = findHumHarmonics(freqs, steadyDb, f0, sr, maxH, margin);

  // Each overtone is taken out as the narrow band around it, but never more of that band than
  // the hum's own steady level: where the voice passes through, the voice is what stays.
  const n = track.audio.length;
  const hop = Math.floor(DH_BLOCK_S * sr);
  const out = new Float32Array(track.audio);
  for (const fc of humFreqs) {
    checkAbort(ctx);
    const band = sosfiltfilt([rbjNotch(fc, DH_NOTCH_Q, sr)], track.audio);
    for (let i = 0; i < n; i++) band[i] = track.audio[i] - band[i];
    const energy = blockEnergy(band, hop);
    const nBlocks = energy.length;
    const steady = DH_HEADROOM * percentile(energy, DH_STEADY_PERCENTILE);
    const share = new Float64Array(nBlocks);
    for (let b = 0; b < nBlocks; b++) share[b] = Math.min(1.0, Math.sqrt(steady / (energy[b] + 1e-20)));
    for (let i = 0; i < n; i++) {
      const pos = Math.min(Math.max(i / hop - 0.5, 0.0), nBlocks - 1);
      const k = Math.min(Math.floor(pos), nBlocks - 2);
      out[i] -= (share[k] + (share[k + 1] - share[k]) * (pos - k)) * band[i];
    }
  }
  return {
    audio: out,
    log: `dehum: ${track.name} — ${f0.toFixed(1)} Hz mains, notched ${humFreqs.length} harmonic(s) up to ${humFreqs[humFreqs.length - 1].toFixed(1)} Hz`,
    metrics: { f0, harmonics: humFreqs },
  };
}

// ---------------------------------------------------------------------------
// 5. Inter-track alignment & polarity correction (align.py)
// ---------------------------------------------------------------------------

const AL_COARSE_SR = 2000;
const AL_BLOCK_SR = 8000;
// Two recorders' clocks differ by up to a few hundred ppm, which smears the peak of a long
// window over this many coarse samples; a short block's peak stays narrow.
const AL_SMEARS = [1, 8, 64];
const AL_BLOCK_SMEARS = [1, 4];
const AL_BLOCK_S = 8;
const AL_MAX_BLOCKS = 32;
const AL_MIN_DRIFT_BLOCKS = 8;
const AL_MIN_DRIFT_S = 0.002;
const AL_MAX_DRIFT_PPM = 300;

/** Lag of b behind a, in samples: the strongest peak of the whitened cross-correlation, summed over each of `smears` lags. */
function gccPhat(a, b, smears) {
  const maxLag = Math.min(a.length, b.length) - 1;
  if (maxLag < 1) return { lag: 0, z: 0.0 };

  const n = a.length + b.length;
  const nfft = 1 << Math.ceil(Math.log2(n));
  const aPad = new Float64Array(nfft);
  const bPad = new Float64Array(nfft);
  for (let i = 0; i < a.length; i++) aPad[i] = a[i];
  for (let i = 0; i < b.length; i++) bPad[i] = b[i];

  const fa = rfft(aPad, nfft);
  const fb = rfft(bPad, nfft);
  const nBins = fa.re.length;
  const rRe = new Float64Array(nBins);
  const rIm = new Float64Array(nBins);
  for (let k = 0; k < nBins; k++) {
    const ar = fa.re[k], ai = fa.im[k];
    const br = fb.re[k], bi = fb.im[k];
    const rr = ar * br + ai * bi;
    const ri = ai * br - ar * bi;
    const mag = Math.hypot(rr, ri) + 1e-12;
    rRe[k] = rr / mag;
    rIm[k] = ri / mag;
  }

  // irfft(A * conj(B)) peaks at -d when b lags a by d samples: read it backwards, so +lag = b delayed.
  const cc = irfft(rRe, rIm, nfft);
  const total = 2 * maxLag + 1;
  const at = (i) => cc[i > maxLag ? nfft + maxLag - i : maxLag - i];
  let best = { lag: 0, z: 0.0 };
  for (const w of smears) {
    if (w > maxLag) break;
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
    if (z > best.z) best = { lag: peakAt - (w - 1) / 2 - maxLag, z };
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

/** The exact lag and the correlation there, in the loudest ten seconds of ref or in those around `centre`. */
function refineLag(ref, x, coarseLag, sr, radius, centre = null) {
  const win = Math.min(10 * sr, ref.length >> 1);
  if (win < Math.floor(sr / 10)) return { lag: coarseLag, r: 0.0 };

  let start = centre === null ? 0 : Math.max(0, Math.min(ref.length - win, Math.round(centre - win / 2)));
  if (centre === null) {
    const hop = sr;
    const nPos = Math.max(1, Math.floor((ref.length - win) / hop));
    // Prefix sum of squared reference samples for O(N) window-energy search.
    const cs = new Float64Array(ref.length + 1);
    for (let i = 0; i < ref.length; i++) {
      const v = ref[i];
      cs[i + 1] = cs[i] + v * v;
    }
    let bestE = -1.0;
    for (let p = 0; p < nPos; p++) {
      const s = p * hop;
      const e = cs[s + win] - cs[s];
      if (e > bestE) {
        bestE = e;
        start = s;
      }
    }
  }
  const minWin = Math.floor(sr / 10);
  let bestLag = coarseLag;
  let bestR = 0.0;
  let bestAbsR = 0.0;
  for (let lag = coarseLag - radius; lag <= coarseLag + radius; lag++) {
    const oLo = Math.max(0, -lag - start);
    const oHi = Math.min(win, x.length - start - lag);
    const oLen = oHi - oLo;
    if (oLen < minWin) continue;
    const aBase = start + oLo;
    const bBase = start + lag + oLo;
    let dot = 0.0;
    let aSq = 0.0;
    let bSq = 0.0;
    for (let i = 0; i < oLen; i++) {
      const av = ref[aBase + i];
      const bv = x[bBase + i];
      dot += av * bv;
      aSq += av * av;
      bSq += bv * bv;
    }
    const r = dot / ((Math.sqrt(aSq) + 1e-12) * (Math.sqrt(bSq) + 1e-12));
    const ar = Math.abs(r);
    if (ar > bestAbsR) {
      bestAbsR = ar;
      bestR = r;
      bestLag = lag;
    }
  }
  return { lag: bestLag, r: bestR };
}

function applyOffset(audio, lag) {
  if (lag > 0) {
    if (lag >= audio.length) return new Float32Array(0);
    return audio.slice(lag);
  }
  if (lag < 0) {
    const pad = -lag;
    const out = new Float32Array(pad + audio.length);
    out.set(audio, pad);
    return out;
  }
  return audio;
}

function median(values) {
  return Float64Array.from(values).sort()[values.length >> 1];
}

/** Median of the slopes between every two points: a few wrong lags do not move it. */
function medianSlope(points) {
  const slopes = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      slopes.push((points[j].lag - points[i].lag) / (points[j].at - points[i].at));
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
  const block = Math.round(AL_BLOCK_S * sr);
  const span = ref.length - block;
  const count = Math.min(AL_MAX_BLOCKS, Math.floor((2 * span) / block) + 1);
  const points = [];
  for (let i = 0; i < count; i++) {
    checkAbort(ctx);
    const start = count > 1 ? Math.round((i * span) / (count - 1)) : 0;
    const xStart = start + lag0;
    if (xStart < 0 || xStart + block > x.length) continue;
    const { lag, z } = gccPhat(
      decimate(ref.subarray(start, start + block), q),
      decimate(x.subarray(xStart, xStart + block), q),
      AL_BLOCK_SMEARS,
    );
    if (z >= minZ) points.push({ at: start + block / 2, lag: lag0 + lag * q });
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
  const slope = medianSlope(points);
  const total = Math.abs(slope) * (points[points.length - 1].at - points[0].at);
  const mid = median(points.map((p) => p.lag - slope * p.at));
  const scatter = 1.4826 * median(points.map((p) => Math.abs(p.lag - slope * p.at - mid)));
  // A real drift is at least four times its own uncertainty, and the same in both halves.
  if (total < AL_MIN_DRIFT_S * sr || total < 4 * scatter * Math.sqrt(12 / points.length)) return 0;
  if (Math.abs(slope) > AL_MAX_DRIFT_PPM * 1e-6) return 0;
  const half = points.length >> 1;
  for (const part of [points.slice(0, half), points.slice(half)]) {
    if (Math.abs(medianSlope(part) - slope) > 0.5 * Math.abs(slope)) return 0;
  }
  return slope;
}

const AL_WARP_HALF = 16;
const AL_WARP_PHASES = 1024;

/** Plays audio at `ratio` times its speed. For ratios next to 1: nothing is filtered against aliasing. */
function warpClock(audio, ratio) {
  const taps = 2 * AL_WARP_HALF;
  const table = new Float32Array((AL_WARP_PHASES + 1) * taps);
  for (let p = 0; p <= AL_WARP_PHASES; p++) {
    let sum = 0.0;
    for (let j = 0; j < taps; j++) {
      const d = j - AL_WARP_HALF + 1 - p / AL_WARP_PHASES;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / AL_WARP_HALF);
      const c = Math.abs(d) < 1e-9 ? 1.0 : (w * Math.sin(Math.PI * d)) / (Math.PI * d);
      table[p * taps + j] = c;
      sum += c;
    }
    for (let j = 0; j < taps; j++) table[p * taps + j] /= sum;
  }
  const n = audio.length;
  const out = new Float32Array(Math.floor((n - 1) / ratio) + 1);
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const base = Math.floor(pos);
    const c = Math.round((pos - base) * AL_WARP_PHASES) * taps;
    const lo = base - AL_WARP_HALF + 1;
    let acc = 0.0;
    if (lo >= 0 && lo + taps <= n) {
      for (let j = 0; j < taps; j++) acc += audio[lo + j] * table[c + j];
    } else {
      for (let j = Math.max(0, -lo); j < taps && lo + j < n; j++) acc += audio[lo + j] * table[c + j];
    }
    out[i] = acc;
  }
  return out;
}

export function alignSession(session, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const tracks = session.tracks || [];
  if (tracks.length < 2) {
    return {
      tracks,
      log: 'align: fewer than 2 tracks — skipped',
      metrics: { offsets: [] },
    };
  }
  checkAbort(ctx);

  const sr = session.sr || c.sr;
  const q = Math.max(1, Math.round(sr / AL_COARSE_SR));
  const windowSamples = Math.floor(c.alignWindowS * sr);

  const ref = tracks[0];
  const refWin = ref.audio.subarray(0, Math.min(windowSamples, ref.audio.length));
  const refCoarse = decimate(refWin, q);

  const newTracks = [ref];
  const offsets = [];
  const logs = [];

  for (let t = 1; t < tracks.length; t++) {
    checkAbort(ctx);
    const tr = tracks[t];
    const xWin = tr.audio.subarray(0, Math.min(windowSamples, tr.audio.length));
    const { lag: coarseLag, z } = gccPhat(refCoarse, decimate(xWin, q), AL_SMEARS);

    if (z < c.alignMinConfidence) {
      logs.push(`${tr.name}: no confident offset (z=${z.toFixed(1)})`);
      offsets.push({ name: tr.name, lagSamples: 0, offsetMs: 0, driftPpm: 0, z, r: 0, flipped: false, applied: false });
      newTracks.push(tr);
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
    if (Math.abs(r) < 0.08 && z < 3 * c.alignMinConfidence && agreeing < 3) {
      logs.push(`${tr.name}: peak z=${z.toFixed(1)} unconfirmed (r=${r >= 0 ? '+' : ''}${r.toFixed(2)})`);
      offsets.push({ name: tr.name, lagSamples: 0, offsetMs: 0, driftPpm: 0, z, r, flipped: false, applied: false });
      newTracks.push(tr);
      continue;
    }

    let shifted = applyOffset(audio, lag);
    let flipped = false;
    if (r < -0.05) {
      const neg = new Float32Array(shifted.length);
      for (let i = 0; i < shifted.length; i++) neg[i] = -shifted[i];
      shifted = neg;
      flipped = true;
    }
    const offsetMs = (1000.0 * lag) / sr;
    const driftPpm = drift * 1e6;
    logs.push(`${tr.name}: ${offsetMs >= 0 ? '+' : ''}${offsetMs.toFixed(1)} ms${drift !== 0 ? `, clock ${driftPpm >= 0 ? '+' : ''}${driftPpm.toFixed(0)} ppm` : ''} (z=${z.toFixed(1)}, r=${r >= 0 ? '+' : ''}${r.toFixed(2)})${flipped ? ' [polarity flipped]' : ''}`);
    offsets.push({ name: tr.name, lagSamples: lag, offsetMs, driftPpm, z, r, flipped, applied: true });
    newTracks.push({ name: tr.name, audio: shifted });
  }

  let maxLen = 0;
  for (let t = 0; t < newTracks.length; t++) {
    if (newTracks[t].audio.length > maxLen) maxLen = newTracks[t].audio.length;
  }
  const padded = newTracks.map((tr) => {
    if (tr.audio.length >= maxLen) return tr;
    const buf = new Float32Array(maxLen);
    buf.set(tr.audio);
    return { name: tr.name, audio: buf };
  });

  return {
    tracks: padded,
    log: `align: ${logs.join('; ')}`,
    metrics: { offsets },
  };
}

// ---------------------------------------------------------------------------
// 6. Plosive ("p-pop") ducking (plosives.py)
// ---------------------------------------------------------------------------

const PL_MAX_DUCK_DB = 12.0;

/** A popped P is a burst of low sound like a knock, so it goes through the same limiter. */
export function deplosiveTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  checkAbort(ctx);
  const marginDb = 20.0 * Math.log10(plosiveBurstMult(c));
  const res = track.audio.length < c.sr ? null : limitLowBursts(track.audio, c.sr, c.plosiveMaxHz, marginDb, PL_MAX_DUCK_DB);
  if (!res || res.blocks === 0) {
    return {
      audio: track.audio,
      log: `plosives: ${track.name} — none detected`,
      metrics: { duckedBlocks: 0 },
    };
  }
  return {
    audio: res.audio,
    log: `plosives: ${track.name} — turned down ${res.blocks} block(s)`,
    metrics: { duckedBlocks: res.blocks },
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
// Turned down further, what is left of the noise warbles more than it hisses.
export const DENOISE_CLASSIC_MAX_DB = 14;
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

function initNoisePsd(re, im, nBins, nFrames) {
  const psd = new Float64Array(nBins);
  const initWin = Math.min(5, nFrames);
  // Scan up to the first ~2 s (<= 375 frames) to find the quietest 5-frame block
  // so speech starting immediately at t=0 doesn't inflate the initial noise estimate.
  const searchLimit = Math.min(nFrames, 375);
  let bestStart = 0;
  if (searchLimit > initWin) {
    const frameE = new Float64Array(searchLimit);
    for (let t = 0; t < searchLimit; t++) {
      const base = t * nBins;
      let e = 0.0;
      for (let k = 0; k < nBins; k++) {
        const rr = re[base + k];
        const ii = im[base + k];
        e += rr * rr + ii * ii;
      }
      frameE[t] = e;
    }
    let bestE = Infinity;
    for (let t = 0; t + initWin <= searchLimit; t++) {
      let s = 0.0;
      for (let j = 0; j < initWin; j++) s += frameE[t + j];
      if (s < bestE) {
        bestE = s;
        bestStart = t;
      }
    }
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

function denoiseChunk(chunk, sr, minGain, ctx = {}) {
  if (chunk.length < DN_NFFT || maxAbs(chunk) <= DN_SILENCE_PEAK) {
    return chunk;
  }
  const { re, im, nBins, nFrames } = stft(chunk, { nfft: DN_NFFT, hop: DN_HOP, sr });
  const noisePsd = initNoisePsd(re, im, nBins, nFrames);
  const pSmooth = new Float64Array(nBins);
  const prevGain = new Float64Array(nBins);
  const prevPost = new Float64Array(nBins);
  for (let k = 0; k < nBins; k++) {
    prevGain[k] = 1.0;
    prevPost[k] = 1.0;
  }

  const smooth = new Float64Array(nBins);
  const minNow = new Float64Array(nBins).fill(Infinity);
  const minPast = new Float64Array(nBins).fill(Infinity);
  const minRing = new Float64Array(DN_MIN_WINDOWS * nBins).fill(Infinity);

  const xiFactor = DN_XI_H1 / (1.0 + DN_XI_H1);
  const xiPlus1 = 1.0 + DN_XI_H1;

  for (let t = 0; t < nFrames; t++) {
    if ((t & 127) === 0) checkAbort(ctx);
    const base = t * nBins;
    if (t > 0 && t % DN_MIN_FRAMES === 0) {
      const slot = ((t / DN_MIN_FRAMES - 1) % DN_MIN_WINDOWS) * nBins;
      minRing.set(minNow, slot);
      minNow.fill(Infinity);
      // Until the ring is full the lowest power may still be the voice.
      if (t >= DN_MIN_FRAMES * DN_MIN_WINDOWS) {
        minPast.fill(Infinity);
        for (let i = 0; i < minRing.length; i++) {
          const k = i % nBins;
          if (minRing[i] < minPast[k]) minPast[k] = minRing[i];
        }
      }
    }
    for (let k = 0; k < nBins; k++) {
      const rr = re[base + k];
      const ii = im[base + k];
      const y2 = rr * rr + ii * ii;

      const sm = t === 0 ? y2 : DN_MIN_SMOOTH * smooth[k] + (1.0 - DN_MIN_SMOOTH) * y2;
      smooth[k] = sm;
      if (sm < minNow[k]) minNow[k] = sm;
      const past = minPast[k];
      if (past < Infinity) {
        const lowest = DN_MIN_BIAS * (sm < past ? sm : past);
        if (noisePsd[k] < lowest) noisePsd[k] = lowest;
      }

      // 1. Gerkmann-Hendriks (2012) unbiased MMSE SPP noise PSD tracker.
      const nPsd = noisePsd[k];
      const gammaRaw = y2 / nPsd;
      const arg = gammaRaw * xiFactor;
      let pH1;
      if (arg > 700.0) {
        pH1 = 1.0;
      } else {
        pH1 = 1.0 / (1.0 + xiPlus1 * Math.exp(-arg));
      }
      // Stagnation prevention: avoid locking SPP at 1.0 when noise rises permanently,
      // but cap the upward step multiplicatively so high-SNR sustained vowels aren't absorbed.
      const ps = DN_ALPHA_P * pSmooth[k] + (1.0 - DN_ALPHA_P) * pH1;
      pSmooth[k] = ps;
      let estNoise;
      if (ps > DN_MAX_SPP && pH1 > DN_MAX_SPP) {
        const rawEst = (1.0 - DN_MAX_SPP) * y2 + DN_MAX_SPP * nPsd;
        const capEst = nPsd * DN_STAG_STEP;
        estNoise = rawEst < capEst ? rawEst : capEst;
      } else {
        estNoise = (1.0 - pH1) * y2 + pH1 * nPsd;
      }
      const nextPsd = Math.max(DN_ALPHA_PSD * nPsd + (1.0 - DN_ALPHA_PSD) * estNoise, 1e-20);
      noisePsd[k] = nextPsd;

      // 2. Ephraim-Malah (1985) MMSE-LSA gain with decision-directed a-priori SNR.
      const postSnr = Math.min(y2 / nextPsd, 1e6);
      const excess = postSnr > 1.0 ? postSnr - 1.0 : 0.0;
      let xi;
      if (t === 0) {
        xi = DN_ALPHA_DD + (1.0 - DN_ALPHA_DD) * excess;
      } else {
        const pg = prevGain[k];
        xi = DN_ALPHA_DD * (pg * pg * prevPost[k]) + (1.0 - DN_ALPHA_DD) * excess;
      }
      if (xi < DN_XI_MIN) xi = DN_XI_MIN;

      const xRatio = xi / (1.0 + xi);
      // Floor postSnr inside E1(nu) at 1.0 so very low-energy noise bins don't blow up G_LSA.
      const nu = xRatio * (postSnr > 1.0 ? postSnr : 1.0);
      let g = xRatio * Math.exp(0.5 * expIntE1(nu));
      if (!Number.isFinite(g) || g > 1.0) g = 1.0;
      else if (g < minGain) g = minGain;

      prevGain[k] = g;
      prevPost[k] = postSnr;

      re[base + k] = rr * g;
      im[base + k] = ii * g;
    }
  }

  return istft(re, im, nBins, nFrames, { nfft: DN_NFFT, hop: DN_HOP, length: chunk.length });
}

export function denoiseTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const atten = Math.min(dfAttenLimDb(c), DENOISE_CLASSIC_MAX_DB);
  if (atten <= 0.0) {
    return {
      audio: track.audio,
      log: `denoise: ${track.name} — identity (atten=${atten.toFixed(1)} dB)`,
      metrics: { attenDb: 0.0, energyChangeDb: 0.0 },
    };
  }
  const minGain = dbToLin(-atten);
  const audio = processChunked(
    track.audio,
    c.sr,
    (chunk) => denoiseChunk(chunk, c.sr, minGain, ctx),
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
const DFN_LEVEL = 0.4; // the loud 50 ms blocks, RMS
const DFN_MAX_PEAK = 2.0;
const DFN_MAX_GAIN = 1000.0;

function dfnInputGain(audio, sr) {
  const loud = percentile(blockRms(audio, Math.round(0.05 * sr)), 99.0);
  return Math.min(DFN_LEVEL / (loud + 1e-9), DFN_MAX_PEAK / (maxAbs(audio) + 1e-9), DFN_MAX_GAIN);
}

export async function denoiseTrackNeural(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const atten = dfAttenLimDb(c);
  if (atten <= 0.0 || maxAbs(track.audio) <= DN_SILENCE_PEAK) {
    return {
      audio: track.audio,
      log: `denoise: ${track.name} — identity (atten=${atten.toFixed(1)} dB)`,
      metrics: { attenDb: 0.0, energyChangeDb: 0.0, engine: 'neural' },
    };
  }
  checkAbort(ctx);
  try {
    const gain = dfnInputGain(track.audio, c.sr);
    const audio = await denoiseDeepFilterNet3(track.audio, {
      sr: c.sr,
      attenLimDb: atten,
      gain,
      onProgress: ctx.onProgress,
      onStatus: ctx.onStatus,
      checkAbort: ctx.checkAbort,
    });
    const before = meanEnergy(track.audio) + 1e-20;
    const after = meanEnergy(audio) + 1e-20;
    const changeDb = 10.0 * Math.log10(after / before);
    return {
      audio,
      log: `denoise: ${track.name} — DeepFilterNet3 (neural WASM), atten=${atten.toFixed(0)} dB, input ${gain >= 1 ? '+' : ''}${(20.0 * Math.log10(gain)).toFixed(0)} dB for the network, ${changeDb >= 0 ? '+' : ''}${changeDb.toFixed(1)} dB energy change`,
      metrics: { attenDb: atten, energyChangeDb: changeDb, engine: 'neural', fallback: false },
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
// 8. Dereverberation via single-channel WPE (dereverb.py / nara-wpe)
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
const DRY_T60_S = 0.25;
const WET_T60_S = 0.3;

/**
 * Blind reverberation time: sound cannot fade faster than the room lets it, so the
 * steepest fades in the recording are the room's own. Fits a line to the level over
 * every 150 ms that starts loud and stays above the noise. Returns 0 if unknown.
 */
function estimateT60(audio, sr) {
  const hopS = 0.01;
  const span = 15;
  const level = Float64Array.from(blockRms(audio, Math.round(hopS * sr)), (v) => 20.0 * Math.log10(v + 1e-9));
  const quietest = percentile(level, 10.0) + 6.0;
  const loud = percentile(level, 95.0) - 15.0;
  const mid = (span - 1) / 2;
  const norm = (span * (span * span - 1)) / 12;
  const slopes = []; // dB per second
  for (let i = 0; i + span <= level.length; i++) {
    if (level[i] < loud) continue;
    let slope = 0.0;
    let k = 0;
    for (; k < span && level[i + k] >= quietest; k++) slope += (k - mid) * level[i + k];
    if (k === span) slopes.push(slope / (norm * hopS));
  }
  if (slopes.length < 30) return 0.0;
  const steepest = percentile(slopes, 3.0);
  const t60 = steepest < 0.0 ? -60.0 / steepest : 0.0;
  // Slower than any room people record in: a held sound, not a decay.
  return t60 <= 3.0 ? t60 : 0.0;
}

/**
 * Late-reverb suppression (Lebart/Habets): the room's tail is the spectrum of
 * LATE_DELAY_S ago, decayed at the measured rate. Whatever is predicted is turned down.
 */
function suppressLateReverb(re, im, yPower, nBins, nFrames, sr, t60, floorLin) {
  const lag = Math.max(1, Math.round((LATE_DELAY_S * sr) / WPE_HOP));
  const perFrame = Math.pow(10.0, (-6.0 * WPE_HOP) / (t60 * sr));
  const decay = 0.5 * Math.pow(perFrame, lag); // half: some of the energy is the voice itself
  for (let f = 0; f < nBins; f++) {
    let tail = 0.0;
    let g = 1.0;
    for (let t = lag; t < nFrames; t++) {
      // Tail power lingers at the room's decay rate until newer sound replaces it.
      tail = Math.max(tail * perFrame, decay * yPower[(t - lag) * nBins + f]);
      const idx = t * nBins + f;
      const power = re[idx] * re[idx] + im[idx] * im[idx];
      const target = Math.max(floorLin, 1.0 - Math.sqrt(tail / (power + 1e-20)));
      g = target > g ? 0.3 * g + 0.7 * target : 0.6 * g + 0.4 * target;
      re[idx] *= g;
      im[idx] *= g;
    }
  }
}

/**
 * Direct complex Gaussian elimination with partial pivoting for K x K system A x = b.
 * Modifies matRe, matIm, rhsRe, rhsIm in place. Returns false if singular/non-finite.
 */
function solveComplexLinear(matRe, matIm, rhsRe, rhsIm, kSize, outRe, outIm) {
  for (let col = 0; col < kSize; col++) {
    let pivRow = col;
    let pivMag2 = 0.0;
    for (let row = col; row < kSize; row++) {
      const idx = row * kSize + col;
      const m2 = matRe[idx] * matRe[idx] + matIm[idx] * matIm[idx];
      if (m2 > pivMag2) {
        pivMag2 = m2;
        pivRow = row;
      }
    }
    if (pivMag2 <= 1e-24 || !Number.isFinite(pivMag2)) return false;

    if (pivRow !== col) {
      const rA = col * kSize;
      const rB = pivRow * kSize;
      for (let c = col; c < kSize; c++) {
        let tmp = matRe[rA + c]; matRe[rA + c] = matRe[rB + c]; matRe[rB + c] = tmp;
        tmp = matIm[rA + c]; matIm[rA + c] = matIm[rB + c]; matIm[rB + c] = tmp;
      }
      let tmp = rhsRe[col]; rhsRe[col] = rhsRe[pivRow]; rhsRe[pivRow] = tmp;
      tmp = rhsIm[col]; rhsIm[col] = rhsIm[pivRow]; rhsIm[pivRow] = tmp;
    }

    const pIdx = col * kSize + col;
    const pRe = matRe[pIdx];
    const pIm = matIm[pIdx];
    const invP = 1.0 / pivMag2;

    for (let row = col + 1; row < kSize; row++) {
      const aIdx = row * kSize + col;
      const aRe = matRe[aIdx];
      const aIm = matIm[aIdx];
      if (aRe === 0.0 && aIm === 0.0) continue;
      // factor = a / p = (a * conj(p)) / |p|^2
      const fRe = (aRe * pRe + aIm * pIm) * invP;
      const fIm = (aIm * pRe - aRe * pIm) * invP;
      matRe[aIdx] = 0.0;
      matIm[aIdx] = 0.0;
      const rowOff = row * kSize;
      const colOff = col * kSize;
      for (let c = col + 1; c < kSize; c++) {
        const cr = matRe[colOff + c];
        const ci = matIm[colOff + c];
        matRe[rowOff + c] -= fRe * cr - fIm * ci;
        matIm[rowOff + c] -= fRe * ci + fIm * cr;
      }
      const rr = rhsRe[col];
      const ri = rhsIm[col];
      rhsRe[row] -= fRe * rr - fIm * ri;
      rhsIm[row] -= fRe * ri + fIm * rr;
    }
  }

  // Back substitution.
  for (let row = kSize - 1; row >= 0; row--) {
    let sr = rhsRe[row];
    let si = rhsIm[row];
    const rowOff = row * kSize;
    for (let c = row + 1; c < kSize; c++) {
      const ar = matRe[rowOff + c];
      const ai = matIm[rowOff + c];
      const xr = outRe[c];
      const xi = outIm[c];
      sr -= ar * xr - ai * xi;
      si -= ar * xi + ai * xr;
    }
    const pr = matRe[rowOff + row];
    const pi = matIm[rowOff + row];
    const pm2 = pr * pr + pi * pi;
    if (pm2 <= 1e-24 || !Number.isFinite(pm2)) return false;
    const invP = 1.0 / pm2;
    const xr = (sr * pr + si * pi) * invP;
    const xi = (si * pr - sr * pi) * invP;
    if (!Number.isFinite(xr) || !Number.isFinite(xi)) return false;
    outRe[row] = xr;
    outIm[row] = xi;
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

  const yPower = late ? re.map((v, i) => v * v + im[i] * im[i]) : null;
  const wpeBins = Math.min(nBins, Math.ceil((WPE_MAX_HZ * WPE_NFFT) / sr));
  const yRe = new Float64Array(nFrames);
  const yIm = new Float64Array(nFrames);
  const xRe = new Float64Array(nFrames);
  const xIm = new Float64Array(nFrames);
  const invW = new Float64Array(nFrames);
  const wjRe = new Float64Array(nFrames);
  const wjIm = new Float64Array(nFrames);

  const k2 = taps * taps;
  const rRe = new Float64Array(k2);
  const rIm = new Float64Array(k2);
  const pRe = new Float64Array(taps);
  const pIm = new Float64Array(taps);
  const gRe = new Float64Array(taps);
  const gIm = new Float64Array(taps);

  for (let f = 0; f < wpeBins; f++) {
    if ((f & 15) === 0) checkAbort(ctx);
    let maxPower = 0.0;
    for (let t = 0; t < nFrames; t++) {
      const idx = t * nBins + f;
      const yr = re[idx];
      const yi = im[idx];
      yRe[t] = yr;
      yIm[t] = yi;
      xRe[t] = yr;
      xIm[t] = yi;
      const pw = yr * yr + yi * yi;
      if (pw > maxPower) maxPower = pw;
    }
    if (maxPower <= 1e-20) continue;

    let binFailed = false;
    for (let it = 0; it < iterations; it++) {
      let iterMaxP = 0.0;
      for (let t = 0; t < nFrames; t++) {
        const pw = xRe[t] * xRe[t] + xIm[t] * xIm[t];
        if (pw > iterMaxP) iterMaxP = pw;
      }
      if (iterMaxP <= 1e-20) break;
      const eps = WPE_WEIGHT_FLOOR * iterMaxP;
      for (let t = 0; t < nFrames; t++) {
        const pw = xRe[t] * xRe[t] + xIm[t] * xIm[t];
        invW[t] = 1.0 / (pw > eps ? pw : eps);
      }

      // Build Hermitian correlation matrix R and cross-correlation vector p from every
      // WPE_TAP_STEP-th frame: the frames between overlap them and add time, not knowledge.
      for (let j = 0; j < taps; j++) {
        const offJ = delay + WPE_TAP_STEP * j;
        const firstJ = WPE_TAP_STEP * Math.ceil(offJ / WPE_TAP_STEP);
        for (let t = firstJ; t < nFrames; t += WPE_TAP_STEP) {
          const wt = invW[t];
          const src = t - offJ;
          wjRe[t] = wt * yRe[src];
          wjIm[t] = wt * yIm[src];
        }
        let pr = 0.0;
        let pi = 0.0;
        for (let t = firstJ; t < nFrames; t += WPE_TAP_STEP) {
          const ar = wjRe[t];
          const ai = wjIm[t];
          const br = yRe[t];
          const bi = yIm[t];
          pr += ar * br + ai * bi;
          pi += ai * br - ar * bi;
        }
        pRe[j] = pr;
        pIm[j] = pi;

        for (let k = j; k < taps; k++) {
          const offK = delay + WPE_TAP_STEP * k;
          let rr = 0.0;
          let ri = 0.0;
          for (let t = WPE_TAP_STEP * Math.ceil(offK / WPE_TAP_STEP); t < nFrames; t += WPE_TAP_STEP) {
            const ar = wjRe[t];
            const ai = wjIm[t];
            const src = t - offK;
            const br = yRe[src];
            const bi = yIm[src];
            rr += ar * br + ai * bi;
            ri += ai * br - ar * bi;
          }
          const jk = j * taps + k;
          rRe[jk] = rr;
          rIm[jk] = ri;
          if (k !== j) {
            const kj = k * taps + j;
            rRe[kj] = rr;
            rIm[kj] = -ri;
          }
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

      if (!solveComplexLinear(rRe, rIm, pRe, pIm, taps, gRe, gIm)) {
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

  if (late) suppressLateReverb(re, im, yPower, nBins, nFrames, sr, late.t60, late.floorLin);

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
  if (c.s <= 0.0) {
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
  const amount = Math.min(1.0, (t60 - DRY_T60_S) / (WET_T60_S - DRY_T60_S));
  if (amount <= 0.0) {
    return {
      audio: track.audio,
      log: `dereverb: ${track.name} — no room echo to cut${t60 > 0.0 ? ` (${t60.toFixed(2)} s)` : ''}`,
      metrics: { taps: 0, iterations: 0, delay: c.wpeDelay, t60, energyChangeDb: 0.0, fallbackChunks: 0 },
    };
  }
  const lateDb = dereverbTailDb(c);
  const late = lateDb > 0 ? { t60, floorLin: dbToLin(-lateDb) } : null;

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
