/**
 * Podcare polish, mixdown, pacing, and leveling stages.
 * Zero-build ES module port of:
 *   tonebalance.py, declick.py, deess.py, resonance.py, clarity.py,
 *   gate.py, breath.py, mixdown.py, silence.py, leveler.py
 */

import {
  normalizeConfig,
  dbToLin,
  linToDb,
  eqCorrection,
  declickCrest,
  deessRatio,
  deessMaxDb,
  resonanceMarginDb,
  resonanceMaxCutDb,
  clarityAmountDb,
  gateDepthDb,
  breathDepthDb,
  effMaxPause,
  effTargetPause,
  levelerRangeDb,
  blockRms,
  percentile,
  medianFilter1d,
  minimumFilter1d,
  smoothGain,
  gainToSamples,
  speechThreshold,
  mergeIntervals,
  removeIntervals,
  processChunked,
  hannWindow,
  rfft,
  stft,
  istft,
  butterworthSos,
  rbjPeaking,
  rbjShelf,
  sosfilt,
  sosfiltfilt,
} from './core.js';

function fmtSigned(val, digits = 1) {
  const rounded = Object.is(val, -0) ? 0 : val;
  const fixed = rounded.toFixed(digits);
  return rounded >= 0 ? `+${fixed}` : fixed;
}

function linearInterp(x, xp, fp) {
  const n = xp.length;
  if (n === 0) return 0;
  if (x <= xp[0]) return fp[0];
  if (x >= xp[n - 1]) return fp[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xp[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xp[lo]) / (xp[hi] - xp[lo]);
  return fp[lo] + t * (fp[hi] - fp[lo]);
}

function meanSquareEnergy(audio) {
  if (audio.length === 0) return 0;
  let sum = 0.0;
  for (let i = 0; i < audio.length; i++) {
    const v = audio[i];
    sum += v * v;
  }
  return sum / audio.length;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// 1. Tonal-balance EQ (tonebalance.py)
// ---------------------------------------------------------------------------

const TB_GRID = new Float64Array([
  50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000,
  10000, 12500, 16000,
]);

const TB_TARGET_HZ = new Float64Array([
  60, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000,
]);

const TB_TARGET_DB = new Float64Array([
  -18, -7, 2, 5, 4, 2, 0, -3, -5, -9, -15, -21, -28,
]);

const TB_TARGET_LOG_HZ = Float64Array.from(TB_TARGET_HZ, Math.log);
const TB_GRID_LOG_HZ = Float64Array.from(TB_GRID, Math.log);

const TB_ANCHOR_INDICES = [];
for (let i = 0; i < TB_GRID.length; i++) {
  if (TB_GRID[i] >= 400 && TB_GRID[i] <= 1500) TB_ANCHOR_INDICES.push(i);
}

const TB_BANDS = [
  ['low', 'lowshelf', 120.0, null, 0.0, 150.0],
  ['low-mid', 'peak', 300.0, 1.0, 200.0, 450.0],
  ['presence', 'peak', 3000.0, 0.9, 2200.0, 4500.0],
  ['air', 'highshelf', 7000.0, null, 6000.0, 24000.0],
];

const TB_MAX_BOOST_DB = 3.0;
const TB_MAX_CUT_DB = 6.0;
const TB_MIN_APPLY_DB = 0.3;
const TB_MIN_SPEECH_S = 1.0;
const TB_DEAD_BAND_DB = 35.0;

function tbAnchorMean(arr) {
  let sum = 0.0;
  for (let i = 0; i < TB_ANCHOR_INDICES.length; i++) {
    sum += arr[TB_ANCHOR_INDICES[i]];
  }
  return sum / TB_ANCHOR_INDICES.length;
}

function tbTargetOnGrid() {
  const out = new Float64Array(TB_GRID.length);
  for (let i = 0; i < TB_GRID.length; i++) {
    out[i] = linearInterp(TB_GRID_LOG_HZ[i], TB_TARGET_LOG_HZ, TB_TARGET_DB);
  }
  return out;
}

function tbWithinSourceBandwidth(measDb) {
  const anchorMean = tbAnchorMean(measDb);
  let lastLive = -1;
  for (let i = 0; i < TB_GRID.length; i++) {
    if (measDb[i] - anchorMean > -TB_DEAD_BAND_DB) lastLive = i;
  }
  const mask = new Uint8Array(TB_GRID.length);
  if (lastLive >= 0) {
    for (let i = 0; i <= lastLive; i++) mask[i] = 1;
  } else {
    mask.fill(1);
  }
  return mask;
}

function tbTonalCorrection(measDb, fraction) {
  const tgt = tbTargetOnGrid();
  const tgtMean = tbAnchorMean(tgt);
  const measMean = tbAnchorMean(measDb);
  const dev = new Float64Array(TB_GRID.length);
  for (let i = 0; i < TB_GRID.length; i++) {
    dev[i] = (tgt[i] - tgtMean) - (measDb[i] - measMean);
  }
  const inBand = tbWithinSourceBandwidth(measDb);
  const specs = [];
  for (const [name, kind, f0, q, lo, hi] of TB_BANDS) {
    let sum = 0.0;
    let count = 0;
    for (let i = 0; i < TB_GRID.length; i++) {
      if (inBand[i] && TB_GRID[i] >= lo && TB_GRID[i] <= hi) {
        sum += dev[i];
        count++;
      }
    }
    if (count === 0) continue;
    const g = clamp((sum / count) * fraction, -TB_MAX_CUT_DB, TB_MAX_BOOST_DB);
    specs.push({ name, kind, f0, q, gainDb: g });
  }
  return specs;
}

function tbMeasureLtas(audio, sr, ctx) {
  const vadHop = Math.max(1, Math.trunc(0.02 * sr));
  const rms = blockRms(audio, vadHop);
  const thresh = speechThreshold(rms);
  const speech = new Uint8Array(rms.length);
  let speechBlocks = 0;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] >= thresh) {
      speech[i] = 1;
      speechBlocks++;
    }
  }
  const minSpeechSamples = Math.trunc(TB_MIN_SPEECH_S * sr);
  if (speechBlocks * vadHop < minSpeechSamples) return null;

  const nperseg = 4096;
  const fftHop = nperseg >> 1;
  if (audio.length < nperseg) return null;

  const nFrames = Math.floor((audio.length - nperseg) / fftHop) + 1;
  const activeIndices = [];
  for (let f = 0; f < nFrames; f++) {
    const center = f * fftHop + (nperseg >> 1);
    const centerBlock = Math.min(Math.floor(center / vadHop), speech.length - 1);
    if (speech[centerBlock]) activeIndices.push(f);
  }
  if (activeIndices.length * fftHop < minSpeechSamples) return null;

  const win = hannWindow(nperseg);
  const nBins = (nperseg >> 1) + 1;
  const powerSum = new Float64Array(nBins);
  const frameBuf = new Float64Array(nperseg);

  for (let k = 0; k < activeIndices.length; k++) {
    if ((k & 63) === 0) {
      ctx.checkAbort?.();
      ctx.onProgress?.(k / activeIndices.length);
    }
    const start = activeIndices[k] * fftHop;
    for (let i = 0; i < nperseg; i++) {
      frameBuf[i] = audio[start + i] * win[i];
    }
    const { re, im } = rfft(frameBuf, nperseg);
    for (let b = 0; b < nBins; b++) {
      powerSum[b] += re[b] * re[b] + im[b] * im[b];
    }
  }

  const denom = Math.max(1, activeIndices.length);
  const psdDb = new Float64Array(nBins);
  const freqs = new Float64Array(nBins);
  const binHz = sr / nperseg;
  for (let b = 0; b < nBins; b++) {
    psdDb[b] = 10.0 * Math.log10(powerSum[b] / denom + 1e-20);
    freqs[b] = b * binHz;
  }

  const measDb = new Float64Array(TB_GRID.length);
  for (let i = 0; i < TB_GRID.length; i++) {
    measDb[i] = linearInterp(TB_GRID[i], freqs, psdDb);
  }
  return measDb;
}

export function tonebalanceTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const frac = eqCorrection(c);
  if (frac <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `tonebalance: ${track.name} — correction 0, leaving as-is`,
      metrics: { applied: [], frac },
    };
  }

  const meas = tbMeasureLtas(track.audio, sr, ctx);
  if (meas === null) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `tonebalance: ${track.name} — not enough speech to measure, leaving as-is`,
      metrics: { applied: [], frac },
    };
  }

  const specs = tbTonalCorrection(meas, frac);
  const active = specs.filter(
    (s) => Math.abs(s.gainDb) >= TB_MIN_APPLY_DB && s.f0 < sr * 0.49
  );
  if (active.length === 0) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `tonebalance: ${track.name} — already balanced, no correction`,
      metrics: { applied: [], frac },
    };
  }

  const sos = active.map((s) =>
    s.kind === 'peak'
      ? rbjPeaking(s.f0, s.q, s.gainDb, sr)
      : rbjShelf(s.f0, s.gainDb, sr, s.kind === 'highshelf')
  );
  ctx.checkAbort?.();
  const out = sosfilt(sos, track.audio);
  const summary = active
    .map((s) => `${s.name} ${fmtSigned(s.gainDb, 1)}dB`)
    .join(', ');
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `tonebalance: ${track.name} — ${summary} (frac ${frac.toFixed(2)})`,
    metrics: {
      applied: active.map((s) => ({ name: s.name, gainDb: s.gainDb })),
      frac,
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Mouth-click / de-crackle (declick.py)
// ---------------------------------------------------------------------------

const DC_NPERSEG = 256;
const DC_HOP = 64;
const DC_CHUNK_S = 60.0;
const DC_LO_HZ = 1500.0;
const DC_HI_HZ = 6000.0;
const DC_DUCK_HI_HZ = 9000.0;
const DC_BASE_FRAMES = 201;
const DC_TARGET_MULT = 2.0;
const DC_QUIET_FRAC = 0.10;
const DC_FOLLOW_S = 0.06;

function dcGlobalSpeechRef(audio, sr, ctx) {
  const step = Math.max(DC_NPERSEG, Math.trunc(DC_CHUNK_S * sr));
  const chunks = [];
  let totalFrames = 0;

  for (let start = 0; start < audio.length; start += step) {
    ctx.checkAbort?.();
    const end = Math.min(audio.length, start + step);
    const len = end - start;
    if (len < DC_NPERSEG) continue;
    const seg = audio.subarray(start, end);
    const { re, im, nBins, nFrames } = stft(seg, {
      nfft: DC_NPERSEG,
      hop: DC_HOP,
      sr,
    });
    const energy = new Float64Array(nFrames);
    for (let t = 0; t < nFrames; t++) {
      const off = t * nBins;
      let sum = 0.0;
      for (let b = 0; b < nBins; b++) {
        const rv = re[off + b];
        const iv = im[off + b];
        sum += rv * rv + iv * iv;
      }
      energy[t] = sum;
    }
    chunks.push(energy);
    totalFrames += nFrames;
    if (ctx.onProgress) {
      ctx.onProgress(0.3 * (end / audio.length));
    }
  }

  if (totalFrames === 0) return null;
  const all = new Float64Array(totalFrames);
  let offset = 0;
  for (const ch of chunks) {
    all.set(ch, offset);
    offset += ch.length;
  }
  return percentile(all, 90.0) + 1e-20;
}

function dcFollowMean(x, w) {
  const n = x.length;
  const win = Math.max(1, w);
  const cs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cs[i + 1] = cs[i] + x[i];
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f0 = Math.min(n, i + 1);
    const f1 = Math.min(n, i + 1 + win);
    const span = f1 - f0;
    out[i] = span > 0 ? (cs[f1] - cs[f0]) / span : Infinity;
  }
  return out;
}

function dcDeclickChunk(chunk, c, sr, speechRef) {
  if (chunk.length < DC_NPERSEG * 4) {
    return { audio: chunk, count: 0 };
  }
  const { re, im, nBins, nFrames, freqs } = stft(chunk, {
    nfft: DC_NPERSEG,
    hop: DC_HOP,
    sr,
  });

  let midLo = -1;
  let midHi = -1;
  let duckLo = -1;
  let duckHi = -1;
  for (let b = 0; b < nBins; b++) {
    const f = freqs[b];
    if (f >= DC_LO_HZ && f <= DC_HI_HZ) {
      if (midLo === -1) midLo = b;
      midHi = b;
    }
    if (f >= DC_LO_HZ && f <= DC_DUCK_HI_HZ) {
      if (duckLo === -1) duckLo = b;
      duckHi = b;
    }
  }
  if (midLo === -1) {
    return { audio: chunk, count: 0 };
  }

  const e = new Float64Array(nFrames);
  const total = new Float64Array(nFrames);
  for (let t = 0; t < nFrames; t++) {
    const off = t * nBins;
    let midSum = 0.0;
    let totSum = 0.0;
    for (let b = 0; b < nBins; b++) {
      const rv = re[off + b];
      const iv = im[off + b];
      const p = rv * rv + iv * iv;
      totSum += p;
      if (b >= midLo && b <= midHi) midSum += p;
    }
    e[t] = midSum;
    total[t] = totSum + 1e-20;
  }

  const base = medianFilter1d(e, DC_BASE_FRAMES, 'reflect');
  for (let t = 0; t < nFrames; t++) base[t] += 1e-20;
  const baseTotal = medianFilter1d(total, DC_BASE_FRAMES, 'reflect');

  const followWin = Math.trunc((DC_FOLLOW_S * sr) / DC_HOP);
  const follow = dcFollowMean(total, followWin);
  const quietThresh = DC_QUIET_FRAC * speechRef;
  const crestThresh = declickCrest(c);

  const click = new Uint8Array(nFrames);
  let count = 0;
  for (let t = 1; t < nFrames - 1; t++) {
    if (
      e[t] > e[t - 1] &&
      e[t] > e[t + 1] &&
      baseTotal[t] < quietThresh &&
      follow[t] < quietThresh &&
      e[t] / base[t] > crestThresh
    ) {
      click[t] = 1;
      count++;
    }
  }
  if (count === 0) {
    return { audio: chunk, count: 0 };
  }

  const rawGain = new Float64Array(nFrames);
  rawGain.fill(1.0);
  for (let t = 0; t < nFrames; t++) {
    if (click[t]) {
      const ratio = clamp((base[t] * DC_TARGET_MULT) / e[t], 0.0, 1.0);
      rawGain[t] = Math.sqrt(ratio);
    }
  }

  for (let t = 0; t < nFrames; t++) {
    const gPrev = t > 0 ? rawGain[t - 1] : 1.0;
    const gCur = rawGain[t];
    const gNext = t < nFrames - 1 ? rawGain[t + 1] : 1.0;
    const g = Math.min(gPrev, gCur, gNext);
    if (g < 1.0) {
      const off = t * nBins;
      for (let b = duckLo; b <= duckHi; b++) {
        re[off + b] *= g;
        im[off + b] *= g;
      }
    }
  }

  const out = istft(re, im, nBins, nFrames, {
    nfft: DC_NPERSEG,
    hop: DC_HOP,
    length: chunk.length,
  });
  return { audio: out, count };
}

export function declickTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const speechRef = dcGlobalSpeechRef(track.audio, sr, ctx);
  if (speechRef === null) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `declick: ${track.name} — too short to resolve a spectrum`,
      metrics: { removedClicks: 0 },
    };
  }

  let totalClicks = 0;
  const audio = processChunked(
    track.audio,
    sr,
    (chunk) => {
      const res = dcDeclickChunk(chunk, c, sr, speechRef);
      totalClicks += res.count;
      return res.audio;
    },
    {
      chunkS: DC_CHUNK_S,
      overlapS: 1.0,
      onProgress: ctx.onProgress
        ? (done, total) => ctx.onProgress(0.3 + 0.7 * (done / Math.max(1, total)))
        : undefined,
      checkAbort: ctx.checkAbort,
    }
  );
  ctx.onProgress?.(1);
  return {
    audio,
    log: totalClicks
      ? `declick: ${track.name} — removed ${totalClicks} click frame(s)`
      : `declick: ${track.name} — no mouth clicks detected`,
    metrics: { removedClicks: totalClicks },
  };
}

// ---------------------------------------------------------------------------
// 3. De-esser (deess.py)
// ---------------------------------------------------------------------------

const DEESS_HOP = 128;

export function deessTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  if (audio.length < Math.trunc(sr / 10)) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — too short, leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0 },
    };
  }

  const maxDb = deessMaxDb(c);
  if (maxDb <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — depth 0 dB, leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0 },
    };
  }

  const hi = Math.min(c.deessHiHz, sr * 0.5 * 0.98);
  const lo = c.deessLoHz;
  if (!(lo > 0 && lo < hi)) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — invalid band (${lo}–${hi} Hz), leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0 },
    };
  }

  ctx.checkAbort?.();
  const sos = butterworthSos(4, [lo, hi], 'bandpass', sr);
  const band = sosfiltfilt(sos, audio);
  ctx.onProgress?.(0.5);
  ctx.checkAbort?.();

  const rest = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    rest[i] = audio[i] - band[i];
  }

  const bandRms = blockRms(band, DEESS_HOP);
  const fullRms = blockRms(audio, DEESS_HOP);
  const ratio = deessRatio(c);
  const minGain = dbToLin(-maxDb);
  const speechRef = percentile(fullRms, 90.0);
  const audibleThresh = Math.max(dbToLin(-55.0), speechRef * dbToLin(-30.0));

  const gains = new Float32Array(bandRms.length);
  let nSib = 0;
  for (let i = 0; i < bandRms.length; i++) {
    const fr = fullRms[i];
    const br = bandRms[i];
    const dominance = br / (fr + 1e-12);
    if (dominance > ratio && fr > audibleThresh) {
      gains[i] = Math.max(minGain, (ratio * fr) / br);
      nSib++;
    } else {
      gains[i] = 1.0;
    }
  }

  const smoothed = smoothGain(gains, 1.0, 11.0);
  const env = gainToSamples(smoothed, DEESS_HOP, audio.length);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    out[i] = rest[i] + band[i] * env[i];
  }
  const sibilanceS = (nSib * DEESS_HOP) / sr;
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: nSib
      ? `deess: ${track.name} — tamed ${sibilanceS.toFixed(1)} s of sibilance`
      : `deess: ${track.name} — no excessive sibilance`,
    metrics: { sibilantBlocks: nSib, sibilanceS },
  };
}

// ---------------------------------------------------------------------------
// 4. Dynamic resonance / harshness suppression (resonance.py)
// ---------------------------------------------------------------------------

const RES_NFFT = 1024;
const RES_HOP = 256;
const RES_LO_HZ = 800.0;
const RES_HI_HZ = 9000.0;
const RES_ENV_BINS = 9;
const RES_MIN_WIDTH_BINS = 3;
const RES_ATTACK_S = 0.005;
const RES_RELEASE_S = 0.080;

function resSuppressChunk(chunk, margin, maxCut, sr) {
  if (maxCut <= 0.0 || chunk.length < RES_NFFT) {
    return chunk;
  }
  const { re, im, nBins, nFrames, freqs } = stft(chunk, {
    nfft: RES_NFFT,
    hop: RES_HOP,
    sr,
  });

  const inBand = new Uint8Array(nBins);
  for (let b = 0; b < nBins; b++) {
    if (freqs[b] >= RES_LO_HZ && freqs[b] <= RES_HI_HZ) inBand[b] = 1;
  }

  const frameS = RES_HOP / sr;
  const aAtt = Math.exp(-frameS / RES_ATTACK_S);
  const aRel = Math.exp(-frameS / RES_RELEASE_S);
  const prev = new Float64Array(nBins);
  const magDb = new Float64Array(nBins);
  const rawCut = new Float64Array(nBins);

  for (let t = 0; t < nFrames; t++) {
    const off = t * nBins;
    for (let b = 0; b < nBins; b++) {
      const rv = re[off + b];
      const iv = im[off + b];
      magDb[b] = 20.0 * Math.log10(Math.hypot(rv, iv) + 1e-12);
    }

    const envDb = medianFilter1d(magDb, RES_ENV_BINS, 'nearest');
    for (let b = 0; b < nBins; b++) {
      rawCut[b] = clamp(magDb[b] - envDb[b] - margin, 0.0, maxCut);
    }
    // Require excess to span >= 3 bins so isolated voice pitch harmonics survive.
    const cut = minimumFilter1d(rawCut, RES_MIN_WIDTH_BINS);

    for (let b = 0; b < nBins; b++) {
      const target = inBand[b] ? cut[b] : 0.0;
      const p = prev[b];
      const coef = target > p ? aAtt : aRel;
      const s = coef * p + (1.0 - coef) * target;
      prev[b] = s;
      if (s > 0.0) {
        const g = Math.pow(10.0, -s / 20.0);
        re[off + b] *= g;
        im[off + b] *= g;
      }
    }
  }

  return istft(re, im, nBins, nFrames, {
    nfft: RES_NFFT,
    hop: RES_HOP,
    length: chunk.length,
  });
}

export function resonanceTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const margin = resonanceMarginDb(c);
  const maxCut = resonanceMaxCutDb(c);
  if (maxCut <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `resonance: ${track.name} — max cut 0 dB, leaving as-is`,
      metrics: { energyChangeDb: 0 },
    };
  }

  const sr = c.sr;
  const audio = processChunked(
    track.audio,
    sr,
    (chunk) => resSuppressChunk(chunk, margin, maxCut, sr),
    {
      chunkS: 30.0,
      overlapS: 1.0,
      onProgress: ctx.onProgress
        ? (done, total) => ctx.onProgress(done / Math.max(1, total))
        : undefined,
      checkAbort: ctx.checkAbort,
    }
  );

  const before = meanSquareEnergy(track.audio) + 1e-20;
  const after = meanSquareEnergy(audio) + 1e-20;
  const deltaDb = 10.0 * Math.log10(after / before);
  ctx.onProgress?.(1);
  return {
    audio,
    log: `resonance: ${track.name} — ${fmtSigned(deltaDb, 2)} dB energy change`,
    metrics: { energyChangeDb: deltaDb },
  };
}

// ---------------------------------------------------------------------------
// 5. Consonant-clarity / transient presence enhancer (clarity.py)
// ---------------------------------------------------------------------------

const CLR_NFFT = 1024;
const CLR_HOP = 256;
const CLR_LO_HZ = 1500.0;
const CLR_HI_HZ = 4000.0;
const CLR_GATE_REL_DB = -35.0;
const CLR_ATTACK_S = 0.003;
const CLR_RELEASE_S = 0.020;
const CLR_ONSET_LO_PCT = 90.0;
const CLR_ONSET_HI_PCT = 99.0;

function clrEnhanceChunk(chunk, boost, sr) {
  if (boost <= 0.0 || chunk.length < CLR_NFFT) {
    return chunk;
  }
  const { re, im, nBins, nFrames, freqs } = stft(chunk, {
    nfft: CLR_NFFT,
    hop: CLR_HOP,
    sr,
  });

  let bLo = -1;
  let bHi = -1;
  for (let b = 0; b < nBins; b++) {
    if (freqs[b] >= CLR_LO_HZ && freqs[b] <= CLR_HI_HZ) {
      if (bLo === -1) bLo = b;
      bHi = b;
    }
  }
  if (bLo === -1) return chunk;

  const bandLen = bHi - bLo + 1;
  const prevMag = new Float64Array(bandLen);
  const flux = new Float64Array(nFrames);
  const frameE = new Float64Array(nFrames);

  for (let t = 0; t < nFrames; t++) {
    const off = t * nBins;
    let eSum = 0.0;
    for (let b = 0; b < nBins; b++) {
      const rv = re[off + b];
      const iv = im[off + b];
      eSum += rv * rv + iv * iv;
    }
    frameE[t] = eSum;

    let dposSum = 0.0;
    let magSum = 0.0;
    for (let k = 0; k < bandLen; k++) {
      const b = bLo + k;
      const m = Math.hypot(re[off + b], im[off + b]);
      if (t > 0) {
        const d = m - prevMag[k];
        if (d > 0.0) dposSum += d;
      }
      prevMag[k] = m;
      magSum += m;
    }
    flux[t] = dposSum / (magSum + 1e-12);
  }

  // frameE is power, so convert the dB gate with 10*log10 semantics.
  const speechRef = percentile(frameE, 90.0) + 1e-20;
  const gateThresh = speechRef * Math.pow(10.0, CLR_GATE_REL_DB / 10.0);

  let nSpeech = 0;
  for (let t = 0; t < nFrames; t++) {
    if (frameE[t] > gateThresh) nSpeech++;
  }
  if (nSpeech < 2) return chunk;

  const speechFlux = new Float64Array(nSpeech);
  let sfIdx = 0;
  for (let t = 0; t < nFrames; t++) {
    if (frameE[t] > gateThresh) speechFlux[sfIdx++] = flux[t];
  }

  const lo = percentile(speechFlux, CLR_ONSET_LO_PCT);
  const hi = percentile(speechFlux, CLR_ONSET_HI_PCT);
  if (!(hi > lo)) return chunk;
  const invSpan = 1.0 / (hi - lo);

  const frameS = CLR_HOP / sr;
  const aAtt = Math.exp(-frameS / CLR_ATTACK_S);
  const aRel = Math.exp(-frameS / CLR_RELEASE_S);
  let prev = 1.0;

  for (let t = 0; t < nFrames; t++) {
    const onset = clamp((flux[t] - lo) * invSpan, 0.0, 1.0);
    const gate = frameE[t] > gateThresh ? 1.0 : 0.0;
    const g = 1.0 + boost * onset * gate;
    const coef = g > prev ? aAtt : aRel;
    prev = coef * prev + (1.0 - coef) * g;
    if (prev !== 1.0) {
      const off = t * nBins;
      for (let b = bLo; b <= bHi; b++) {
        re[off + b] *= prev;
        im[off + b] *= prev;
      }
    }
  }

  return istft(re, im, nBins, nFrames, {
    nfft: CLR_NFFT,
    hop: CLR_HOP,
    length: chunk.length,
  });
}

export function clarityTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const amountDb = clarityAmountDb(c);
  if (amountDb <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `clarity: ${track.name} — amount 0 dB, leaving as-is`,
      metrics: { energyChangeDb: 0 },
    };
  }

  const boost = dbToLin(amountDb) - 1.0;
  const sr = c.sr;
  const audio = processChunked(
    track.audio,
    sr,
    (chunk) => clrEnhanceChunk(chunk, boost, sr),
    {
      chunkS: 30.0,
      overlapS: 1.0,
      onProgress: ctx.onProgress
        ? (done, total) => ctx.onProgress(done / Math.max(1, total))
        : undefined,
      checkAbort: ctx.checkAbort,
    }
  );

  const before = meanSquareEnergy(track.audio) + 1e-20;
  const after = meanSquareEnergy(audio) + 1e-20;
  const deltaDb = 10.0 * Math.log10(after / before);
  ctx.onProgress?.(1);
  return {
    audio,
    log: `clarity: ${track.name} — ${fmtSigned(deltaDb, 2)} dB energy change`,
    metrics: { energyChangeDb: deltaDb },
  };
}

// ---------------------------------------------------------------------------
// 6. Downward expander / gate + per-track level match (gate.py)
// ---------------------------------------------------------------------------

const GATE_HOP = 256;
const GATE_LEVEL_REL_DB = -15.0;

export function gateTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const audio = track.audio;
  const rms = blockRms(audio, GATE_HOP);
  const thresh = speechThreshold(rms);
  const depth = dbToLin(-gateDepthDb(c));

  const gains = new Float32Array(rms.length);
  let allBelow = true;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] < thresh) {
      gains[i] = Math.max(depth, rms[i] / thresh);
    } else {
      gains[i] = 1.0;
      allBelow = false;
    }
  }
  if (allBelow) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `gate: ${track.name} — threshold above the whole envelope, leaving as-is`,
      metrics: { bypassed: true, levelMatchDb: 0 },
    };
  }

  ctx.checkAbort?.();
  // Open fast (~10 ms release), close slow (~160 ms attack).
  const smoothed = smoothGain(gains, 30.0, 2.0);
  const env = gainToSamples(smoothed, GATE_HOP, audio.length);
  const gated = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    gated[i] = audio[i] * env[i];
  }

  const levelFloor = Math.max(
    thresh,
    percentile(rms, 90.0) * dbToLin(GATE_LEVEL_REL_DB)
  );
  let activeSqSum = 0.0;
  let activeCount = 0;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] >= levelFloor) {
      activeSqSum += rms[i] * rms[i];
      activeCount++;
    }
  }

  let levelMatchDb = 0.0;
  let logMsg = `gate: ${track.name} — gated`;
  if (activeCount > 0) {
    const speechRms = Math.sqrt(activeSqSum / activeCount);
    const rawGain = dbToLin(c.levelTargetDbfs) / Math.max(speechRms, 1e-9);
    const gain = clamp(rawGain, dbToLin(-12.0), dbToLin(12.0));
    for (let i = 0; i < gated.length; i++) {
      gated[i] *= gain;
    }
    levelMatchDb = linToDb(gain);
    logMsg = `gate: ${track.name} — level match ${fmtSigned(levelMatchDb, 1)} dB`;
  }

  ctx.onProgress?.(1);
  return {
    audio: gated,
    log: logMsg,
    metrics: { bypassed: false, levelMatchDb },
  };
}

// ---------------------------------------------------------------------------
// 7. Breath control (breath.py)
// ---------------------------------------------------------------------------

const BR_BLOCK_S = 0.02;
const BR_MIN_BREATH_S = 0.08;
const BR_MAX_BREATH_S = 0.7;
const BR_VOICED_ZCR = 0.03;
const BR_MAX_REL_DB = -6.0;
const BR_AUDIBLE_FLOOR_MULT = 2.0;
const BR_ZCR_MIN = 0.05;
const BR_VOICED_MAX = 0.5;
const BR_WORD_GUARD_BLOCKS = 2;
const BR_HF_HZ = 4500.0;

function brBlockZcr(audio, hop, nBlocks) {
  const zcr = new Float64Array(nBlocks);
  const len = audio.length;
  for (let b = 0; b < nBlocks; b++) {
    const base = b * hop;
    let sum = 0.0;
    for (let j = 0; j < hop; j++) {
      const idx = base + j;
      if (idx + 1 < len) {
        sum += Math.abs(Math.sign(audio[idx + 1]) - Math.sign(audio[idx])) * 0.5;
      }
    }
    zcr[b] = sum / hop;
  }
  return zcr;
}

function brRuns(mask) {
  const runs = [];
  let inRun = false;
  let start = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && !inRun) {
      inRun = true;
      start = i;
    } else if (!mask[i] && inRun) {
      inRun = false;
      runs.push([start, i]);
    }
  }
  if (inRun) runs.push([start, mask.length]);
  return runs;
}

function brIsBreath(seg, sr, sosLo, sosMid, sosHi) {
  if (seg.length < Math.trunc(sr / 50) || seg.length < 2) return false;
  let crossSum = 0.0;
  for (let i = 0; i < seg.length - 1; i++) {
    crossSum += Math.abs(Math.sign(seg[i + 1]) - Math.sign(seg[i])) * 0.5;
  }
  const zcr = crossSum / (seg.length - 1);
  if (!(zcr > BR_ZCR_MIN)) return false;

  const lo = sosfilt(sosLo, seg);
  const mid = sosfilt(sosMid, seg);
  const loMeanSq = meanSquareEnergy(lo);
  const midMeanSq = meanSquareEnergy(mid);
  const voicedRatio = (loMeanSq + 1e-12) / (midMeanSq + 1e-12);
  if (!(voicedRatio < BR_VOICED_MAX)) return false;

  const hi = sosfilt(sosHi, seg);
  return meanSquareEnergy(hi) <= midMeanSq;
}

export function breathTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const depth = breathDepthDb(c);
  const hop = Math.trunc(BR_BLOCK_S * sr);
  if (depth <= 0.0 || hop <= 0 || audio.length < hop * 4) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `breath: ${track.name} — no breaths ducked`,
      metrics: { duckedCount: 0, depthDb: depth },
    };
  }

  const rms = blockRms(audio, hop);
  const nBlocks = Math.floor(audio.length / hop);
  if (nBlocks !== rms.length) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `breath: ${track.name} — short clip, leaving as-is`,
      metrics: { duckedCount: 0, depthDb: depth },
    };
  }

  const noiseFloor = percentile(rms, 10.0);
  const speechRef = percentile(rms, 90.0);
  if (speechRef <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `breath: ${track.name} — silent track, leaving as-is`,
      metrics: { duckedCount: 0, depthDb: depth },
    };
  }

  ctx.checkAbort?.();
  const zcr = brBlockZcr(audio, hop, nBlocks);
  const audibleThresh = BR_AUDIBLE_FLOOR_MULT * noiseFloor;
  const maxBreathRms = speechRef * dbToLin(BR_MAX_REL_DB);

  const candidate = new Uint8Array(nBlocks);
  const voicedNear = new Uint8Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    const audible = rms[i] > audibleThresh;
    if (audible && zcr[i] >= BR_VOICED_ZCR && rms[i] < maxBreathRms) {
      candidate[i] = 1;
    }
    if (audible && zcr[i] < BR_VOICED_ZCR) {
      voicedNear[i] = 1;
    }
  }

  const runs = brRuns(candidate);
  const nyq = sr * 0.5;
  const sosLo = butterworthSos(2, Math.min(300.0, nyq * 0.9), 'lowpass', sr);
  const sosMid = butterworthSos(
    2,
    [Math.min(500.0, nyq * 0.8), Math.min(4000.0, nyq * 0.95)],
    'bandpass',
    sr
  );
  const sosHi = butterworthSos(2, Math.min(BR_HF_HZ, nyq * 0.95), 'highpass', sr);

  const gains = new Float32Array(nBlocks);
  gains.fill(1.0);
  const duck = dbToLin(-depth);
  let count = 0;

  for (const [i0, i1] of runs) {
    const durS = (i1 - i0) * BR_BLOCK_S;
    if (durS < BR_MIN_BREATH_S || durS > BR_MAX_BREATH_S) continue;

    const guardLo = Math.max(0, i0 - BR_WORD_GUARD_BLOCKS);
    const guardHi = Math.min(nBlocks, i1 + BR_WORD_GUARD_BLOCKS);
    let hasVoicedNeighbour = false;
    for (let j = guardLo; j < i0; j++) {
      if (voicedNear[j]) {
        hasVoicedNeighbour = true;
        break;
      }
    }
    if (!hasVoicedNeighbour) {
      for (let j = i1; j < guardHi; j++) {
        if (voicedNear[j]) {
          hasVoicedNeighbour = true;
          break;
        }
      }
    }
    if (hasVoicedNeighbour) continue;

    const seg = audio.subarray(i0 * hop, i1 * hop);
    if (!brIsBreath(seg, sr, sosLo, sosMid, sosHi)) continue;

    for (let j = i0; j < i1; j++) gains[j] = duck;
    count++;
  }

  if (count === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `breath: ${track.name} — no breaths detected`,
      metrics: { duckedCount: 0, depthDb: depth },
    };
  }

  // Duck in over ~40 ms, recover fast (~10 ms) so the next word onset is untouched.
  const smoothed = smoothGain(gains, 2.0, 0.5);
  const env = gainToSamples(smoothed, hop, audio.length);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    out[i] = audio[i] * env[i];
  }
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `breath: ${track.name} — ducked ${count} breath(s) by ${Math.round(depth)} dB`,
    metrics: { duckedCount: count, depthDb: depth },
  };
}

// ---------------------------------------------------------------------------
// 8. Mixdown (mixdown.py)
// ---------------------------------------------------------------------------

const MIX_HEADROOM = Math.pow(10.0, -1.0 / 20.0); // -1 dBFS

function applyHeadroom(mix, label) {
  let peak = 0.0;
  for (let i = 0; i < mix.length; i++) {
    const a = Math.abs(mix[i]);
    if (a > peak) peak = a;
  }
  if (peak > MIX_HEADROOM) {
    const scale = MIX_HEADROOM / peak;
    const out = new Float32Array(mix.length);
    for (let i = 0; i < mix.length; i++) {
      out[i] = mix[i] * scale;
    }
    const peakDb = linToDb(peak + 1e-12);
    const scaleDb = linToDb(scale);
    return {
      audio: out,
      peakDbfs: peakDb,
      scaledDb: scaleDb,
      log: `mixdown: ${label} peak ${peakDb.toFixed(2)} dBFS — scaling by ${scaleDb.toFixed(1)} dB`,
    };
  }
  const out = new Float32Array(mix);
  return {
    audio: out,
    peakDbfs: linToDb(peak + 1e-12),
    scaledDb: 0.0,
    log: `mixdown: ${label} peak ${linToDb(peak + 1e-12).toFixed(2)} dBFS`,
  };
}

export function mixdownSession(session, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const tracks = session?.tracks;
  if (!tracks || tracks.length === 0) {
    throw new Error('mixdown requires at least one track');
  }

  ctx.checkAbort?.();
  if (tracks.length === 1) {
    const t = tracks[0];
    if (c.master) {
      let peak = 0.0;
      for (let i = 0; i < t.audio.length; i++) {
        const a = Math.abs(t.audio[i]);
        if (a > peak) peak = a;
      }
      ctx.onProgress?.(1);
      return {
        tracks: [{ name: t.name, audio: new Float32Array(t.audio) }],
        log: `mixdown: passthrough 1 track (${t.name})`,
        metrics: { inputTracks: 1, peakDbfs: linToDb(peak + 1e-12), scaledDb: 0 },
      };
    }
    const res = applyHeadroom(t.audio, t.name);
    ctx.onProgress?.(1);
    return {
      tracks: [{ name: t.name, audio: res.audio }],
      log: res.log,
      metrics: { inputTracks: 1, peakDbfs: res.peakDbfs, scaledDb: res.scaledDb },
    };
  }

  let maxLen = 0;
  for (const t of tracks) {
    if (t.audio.length > maxLen) maxLen = t.audio.length;
  }
  const mix = new Float64Array(maxLen);
  for (const t of tracks) {
    const a = t.audio;
    for (let i = 0; i < a.length; i++) {
      mix[i] += a[i];
    }
  }

  if (c.master) {
    const out = new Float32Array(maxLen);
    let peak = 0.0;
    for (let i = 0; i < maxLen; i++) {
      const v = mix[i];
      out[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    ctx.onProgress?.(1);
    return {
      tracks: [{ name: 'mix', audio: out }],
      log: `mixdown: summed ${tracks.length} tracks to mono`,
      metrics: { inputTracks: tracks.length, peakDbfs: linToDb(peak + 1e-12), scaledDb: 0 },
    };
  }

  const res = applyHeadroom(mix, 'mix');
  ctx.onProgress?.(1);
  return {
    tracks: [{ name: 'mix', audio: res.audio }],
    log: `mixdown: summed ${tracks.length} tracks — ${res.log}`,
    metrics: { inputTracks: tracks.length, peakDbfs: res.peakDbfs, scaledDb: res.scaledDb },
  };
}

// ---------------------------------------------------------------------------
// 9. Pause tightening (silence.py)
// ---------------------------------------------------------------------------

const SIL_BLOCK_S = 0.010;

function findPauseCuts(speech, blockS, { maxPauseS, targetPauseS, leadTrailS }) {
  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < speech.length; i++) {
    if (speech[i]) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }
  if (firstIdx === -1) return [];

  const effTarget = Math.min(targetPauseS, maxPauseS);
  const cuts = [];
  const firstS = firstIdx * blockS;
  const lastS = (lastIdx + 1) * blockS;
  const totalS = speech.length * blockS;

  if (firstS > leadTrailS) {
    cuts.push([0.0, firstS - leadTrailS]);
  }
  if (totalS - lastS > leadTrailS) {
    cuts.push([lastS + leadTrailS, totalS]);
  }

  let i = firstIdx;
  while (i <= lastIdx) {
    if (speech[i]) {
      i++;
      continue;
    }
    const runStart = i;
    while (i <= lastIdx && !speech[i]) i++;
    const runEnd = i;
    const startS = runStart * blockS;
    const dur = (runEnd - runStart) * blockS;
    if (dur > maxPauseS) {
      cuts.push([
        startS + effTarget * 0.5,
        startS + dur - effTarget * 0.5,
      ]);
    }
  }
  return mergeIntervals(cuts);
}

const TIGHTEN_XFADE_S = 0.03;

export function tightenTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const hop = Math.trunc(SIL_BLOCK_S * sr);
  const rms = blockRms(audio, hop);
  const thresh = speechThreshold(rms, {
    floorPercentile: 5.0,
    floorFactor: 3.0,
    minDbfs: -60.0,
    speechRelDb: -45.0,
  });

  const speech = new Uint8Array(rms.length);
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] >= thresh) speech[i] = 1;
  }

  const maxPauseS = effMaxPause(c);
  const targetPauseS = effTargetPause(c);
  const cuts = findPauseCuts(speech, SIL_BLOCK_S, {
    maxPauseS,
    targetPauseS,
    leadTrailS: c.leadTrailS,
  });
  if (cuts.length === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `tighten: no pauses longer than ${maxPauseS.toFixed(2)} s to shorten`,
      metrics: { cutS: 0, pauseCount: 0 },
    };
  }

  ctx.checkAbort?.();
  let cutS = 0.0;
  for (const [s, e] of cuts) cutS += e - s;
  const out = removeIntervals(audio, sr, cuts, TIGHTEN_XFADE_S);
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `tighten: removing ${cutS.toFixed(1)} s of dead air across ${cuts.length} pauses`,
    // `shift`: how much earlier everything after the cut plays, crossfade overlap included.
    metrics: {
      cutS,
      pauseCount: cuts.length,
      cuts: cuts.map(([start, end]) => ({ start, end, shift: end - start + (start > 0 && end < audio.length / sr ? TIGHTEN_XFADE_S : 0) })),
    },
  };
}

// ---------------------------------------------------------------------------
// 10. Segment loudness leveler (leveler.py)
// ---------------------------------------------------------------------------

const LVL_BLOCK_S = 0.1;
const LVL_WINDOW_S = 3.0;
const LVL_MIN_SPEECH_BLOCKS = 20;

export function levelerTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const maxDb = levelerRangeDb(c);
  const hop = Math.trunc(LVL_BLOCK_S * sr);

  if (maxDb <= 0.0 || hop <= 0 || audio.length < hop * (LVL_MIN_SPEECH_BLOCKS + 1)) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — too short or range 0, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0 },
    };
  }

  const rms = blockRms(audio, hop);
  const n = rms.length;
  if (n < LVL_MIN_SPEECH_BLOCKS) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — too few blocks, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0 },
    };
  }

  const thresh = speechThreshold(rms);
  const speech = new Uint8Array(n);
  let nSpeech = 0;
  for (let i = 0; i < n; i++) {
    if (rms[i] >= thresh) {
      speech[i] = 1;
      nSpeech++;
    }
  }
  if (nSpeech < LVL_MIN_SPEECH_BLOCKS) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — not enough speech, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0 },
    };
  }

  ctx.checkAbort?.();
  // Match np.convolve(..., np.ones(win), mode="same") via prefix sums.
  const win = Math.max(1, Math.trunc(LVL_WINDOW_S / LVL_BLOCK_S));
  const left = win >> 1;
  const right = win - 1 - left;
  const numCs = new Float64Array(n + 1);
  const denCs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const r = rms[i];
    const sp = speech[i];
    numCs[i + 1] = numCs[i] + (sp ? r * r : 0.0);
    denCs[i + 1] = denCs[i] + sp;
  }

  const valid = new Uint8Array(n);
  const st = new Float64Array(n);
  const speechSt = [];
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - left);
    const hi = Math.min(n, i + right + 1);
    const den = denCs[hi] - denCs[lo];
    if (den > 0.0) {
      const val = Math.sqrt((numCs[hi] - numCs[lo]) / Math.max(den, 1e-9));
      valid[i] = 1;
      st[i] = val;
      if (speech[i]) speechSt.push(val);
    } else {
      st[i] = NaN;
    }
  }

  const speechStArr = Float64Array.from(speechSt);
  const target = percentile(speechStArr, 50.0);
  if (!Number.isFinite(target) || target <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — invalid target loudness, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0 },
    };
  }

  const loSt = percentile(speechStArr, 10.0);
  const hiSt = percentile(speechStArr, 90.0);
  const spreadDb = loSt > 0.0 ? 20.0 * Math.log10(hiSt / loSt) : 0.0;
  if (loSt > 0.0 && spreadDb < 2.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — speech loudness already even (<2 dB spread), holding`,
      metrics: { skipped: true, spreadDb, minDb: 0, maxDb: 0 },
    };
  }

  const lo = dbToLin(-maxDb);
  const hi = dbToLin(maxDb);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const stFilled = valid[i] ? st[i] : target;
    const g = clamp(target / Math.max(stFilled, 1e-9), lo, hi);
    // Return boosts to unity in non-speech BEFORE 3s smoothing so room tone
    // isn't lifted and transitions stay governed by the multi-second ramp.
    raw[i] = speech[i] ? g : Math.min(g, 1.0);
  }

  const gains = smoothGain(raw, win, win);
  const env = gainToSamples(gains, hop, audio.length);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    out[i] = audio[i] * env[i];
  }

  let minG = Infinity;
  let maxG = -Infinity;
  for (let i = 0; i < gains.length; i++) {
    if (gains[i] < minG) minG = gains[i];
    if (gains[i] > maxG) maxG = gains[i];
  }
  const minDbOut = linToDb(minG + 1e-12);
  const maxDbOut = linToDb(maxG + 1e-12);
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `leveler: ${track.name} — ride ${fmtSigned(minDbOut, 1)}..${fmtSigned(maxDbOut, 1)} dB toward median speech loudness`,
    metrics: { skipped: false, spreadDb, minDb: minDbOut, maxDb: maxDbOut },
  };
}
