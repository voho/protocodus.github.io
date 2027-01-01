// @ts-check
/**
 * Podcare polish, mixdown, pacing, and leveling stages.
 * Zero-build ES module.
 */

import {
  DEFAULT_CONFIG,
  normalizeConfig,
  repairMix,
  stageStrength,
  correctionAmount,
  pauseAmounts,
  dbToLin,
  linToDb,
  eqCorrection,
  declickCrest,
  deessThresholdDb,
  deessMaxDb,
  resonanceMarginDb,
  resonanceMaxCutDb,
  gateDepthDb,
  breathDepthDb,
  effMaxPause,
  effTargetPause,
  levelerRangeDb,
  crosstalkDepthDb,
  blockRms,
  filteredEnergy,
  kWeighting,
  percentile,
  smoothGain,
  gainToSamples,
  speechThreshold,
  mergeIntervals,
  hannWindow,
  transformComplex,
  butterworthSos,
  rbjPeaking,
  rbjShelf,
  sosfilt,
  sosfiltfilt,
} from './core.js';
import { measureLoudness } from './master-codec.js';
import { voicePeriodicity } from './denoise-mix.js';

function fmtSigned(val, digits = 1) {
  const rounded = Object.is(val, -0) ? 0 : val;
  const fixed = rounded.toFixed(digits);
  return rounded >= 0 ? `+${fixed}` : fixed;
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

// The mic may sit idle for most of the show. Estimate speech relative to
// the loud blocks, and keep the gate below softer turns even in a take
// where speech fills the entire recording.
function foregroundThreshold(rms, capDb = -19) {
  const loud = percentile(rms, 98);
  return Math.max(1e-8, Math.min(speechThreshold(rms), loud * dbToLin(capDb)));
}

// ---------------------------------------------------------------------------
// 1. Tonal-balance EQ
// ---------------------------------------------------------------------------

// Fast power-of-2 real FFT via a single N/2-point complex transform + Hermitian unpack.
// (~2x faster than transformComplex(N) on real frames; avoids Bluestein overhead for 2^k sizes.)
const packedRfftPlans = new Map();
function getPackedRfft(n) {
  let plan = packedRfftPlans.get(n);
  if (plan) return plan;
  const half = n >> 1;
  const re = new Float64Array(half);
  const im = new Float64Array(half);
  const cos = new Float64Array(half >> 1);
  const sin = new Float64Array(half >> 1);
  for (let k = 1; k < (half >> 1); k++) {
    const a = (-2.0 * Math.PI * k) / n;
    cos[k] = Math.cos(a);
    sin[k] = Math.sin(a);
  }
  plan = { n, half, re, im, cos, sin };
  packedRfftPlans.set(n, plan);
  return plan;
}

function packedRfftPower(plan, frame, power, weight) {
  const { half, re, im, cos, sin } = plan;
  for (let i = 0; i < half; i++) {
    re[i] = frame[i * 2];
    im[i] = frame[i * 2 + 1];
  }
  transformComplex(re, im);
  // DC (k=0) and Nyquist (k=half)
  const dc = re[0] + im[0];
  const nyq = re[0] - im[0];
  power[0] += weight * dc * dc;
  power[half] += weight * nyq * nyq;
  // Quarter-Nyquist (k=half/2)
  const q = half >> 1;
  power[q] += weight * (re[q] * re[q] + im[q] * im[q]);
  // Conjugate-symmetric pairs k and half-k
  for (let k = 1; k < q; k++) {
    const mk = half - k;
    const xr = 0.5 * (re[k] + re[mk]);
    const xi = 0.5 * (im[k] - im[mk]);
    const yr = 0.5 * (im[k] + im[mk]);
    const yi = -0.5 * (re[k] - re[mk]);
    const c = cos[k];
    const s = sin[k];
    const wr = c * yr - s * yi;
    const wi = c * yi + s * yr;
    const ar = xr + wr;
    const ai = xi + wi;
    const br = xr - wr;
    const bi = -(xi - wi);
    power[k] += weight * (ar * ar + ai * ai);
    power[mk] += weight * (br * br + bi * bi);
  }
}

const TB_GRID = new Float64Array([
  100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000,
  10000, 12500,
]);

// Anchor on the 500–1600 Hz median so boxy low-mid room buildup cannot skew the reference.
const TB_ANCHOR_LO_HZ = 500.0;
const TB_ANCHOR_HI_HZ = 1600.0;

// Voices differ from each other by more than most recordings are off, so a
// band is corrected only when its level (dB against the 500–1600 Hz median) leaves
// the range that natural close-mic voices cover: name, filter, f0, Q, band
// edges, lowest and highest natural level, max boost dB.
/** @type {Array<[string, string, number, number | null, number, number, number, number, number]>} */
const TB_BANDS = [
  ['body', 'lowshelf', 250.0, null, 100.0, 320.0, -4.5, 13.5, 1.5],
  ['mud', 'peak', 420.0, 1.3, 300.0, 550.0, -Infinity, 8.0, 0.0],
  ['presence', 'peak', 3000.0, 0.9, 2200.0, 4500.0, -20.5, -5.5, 3.0],
  ['air', 'highshelf', 7000.0, null, 6000.0, 13000.0, -29.0, -12.5, 3.0],
];

const TB_MAX_CUT_DB = 6.0;
const TB_MIN_APPLY_DB = 0.3;
const TB_MIN_SPEECH_S = 1.0;
const TB_DEAD_BAND_DB = 35.0;
const TB_TRIM_LIMIT_DB = 6.0;

function tbBandMean(arr, lo, hi, last) {
  let sum = 0.0;
  let count = 0;
  for (let i = 0; i <= last; i++) {
    if (TB_GRID[i] >= lo && TB_GRID[i] <= hi) {
      sum += arr[i];
      count++;
    }
  }
  return count ? sum / count : null;
}

function tbBandMedian(arr, lo, hi, last) {
  const vals = [];
  for (let i = 0; i <= last; i++) {
    if (TB_GRID[i] >= lo && TB_GRID[i] <= hi) vals.push(arr[i]);
  }
  return vals.length ? percentile(vals, 50.0) : null;
}

function tbReadTrim(cfg, key) {
  const v = cfg?.stageOverrides?.tonebalance?.[key];
  return Number.isFinite(v) ? clamp(Number(v), -TB_TRIM_LIMIT_DB, TB_TRIM_LIMIT_DB) : 0.0;
}

function tbTonalCorrection(measDb, fraction, background, trims = {}) {
  const anchor = tbBandMedian(measDb, TB_ANCHOR_LO_HZ, TB_ANCHOR_HI_HZ, TB_GRID.length - 1);
  // A band above the source's bandwidth (a phone call, a low-rate codec) holds nothing to correct.
  let lastLive = -1;
  for (let i = 0; i < TB_GRID.length; i++) {
    if (measDb[i] - anchor > -TB_DEAD_BAND_DB) lastLive = i;
  }
  const sibMean = tbBandMean(measDb, 5000.0, 8000.0, lastLive);
  const sibLevel = sibMean !== null ? sibMean - anchor : -99.0;
  const trimMap = {
    body: trims.warmthDb || 0.0,
    presence: trims.presenceDb || 0.0,
    air: trims.airDb || 0.0,
  };
  const specs = [];
  for (const [name, kind, f0, q, lo, hi, natLo, natHi, maxBoost] of TB_BANDS) {
    const trim = trimMap[name] || 0.0;
    const mean = tbBandMean(measDb, lo, hi, lastLive);
    let g = 0.0;
    if (mean !== null) {
      const level = mean - anchor;
      const off = level < natLo ? natLo - level : level > natHi ? natHi - level : 0.0;
      g = clamp(off * fraction, -TB_MAX_CUT_DB, maxBoost);
      if (g > 0 && background) {
        // Boost detail only if it rises with the voice. A thin phone recording
        // can contain plenty of treble in the form of stationary hiss.
        const gap = tbBandMean(background, lo, hi, lastLive);
        if (gap !== null) g *= clamp((mean - gap - 4) / 8, 0, 1);
      }
      if (g > 0 && name === 'air' && sibLevel > -15.0) {
        // Sibilance-safe air: taper auto air boost when 5–8 kHz is already hot.
        g *= clamp((-10.0 - sibLevel) / 5.0, 0.0, 1.0);
      }
    }
    const finalDb = clamp(g + trim, -TB_MAX_CUT_DB - TB_TRIM_LIMIT_DB, 3.0 + TB_TRIM_LIMIT_DB);
    specs.push({ name, kind, f0, q, gainDb: finalDb });
  }
  return specs;
}

// Average power spectrum of the stretches with speech, or null when there is too little.
function speechLtas(audio, sr, ctx, minSpeechS, collectThirds = false) {
  const vadHop = Math.max(1, Math.trunc(0.02 * sr));
  const rms = blockRms(audio, vadHop);
  const thresh = foregroundThreshold(rms);
  const speech = new Uint8Array(rms.length);
  let speechBlocks = 0;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] >= thresh) {
      speech[i] = 1;
      speechBlocks++;
    }
  }
  const minSpeechSamples = Math.trunc(minSpeechS * sr);
  if (speechBlocks * vadHop < minSpeechSamples) return null;

  const nperseg = 4096;
  const fftHop = nperseg >> 1;
  if (audio.length < nperseg) return null;

  const nFrames = Math.floor((audio.length - nperseg) / fftHop) + 1;
  const activeIndices = [];
  const quietIndices = [];
  const quiet = Math.min(thresh, percentile(rms, 15) * 1.4);
  for (let f = 0; f < nFrames; f++) {
    const center = f * fftHop + (nperseg >> 1);
    const centerBlock = Math.min(Math.floor(center / vadHop), speech.length - 1);
    if (speech[centerBlock]) activeIndices.push(f);
    else if (rms[centerBlock] <= quiet && !speech[centerBlock - 2] && !speech[centerBlock + 2]) quietIndices.push(f);
  }
  if (activeIndices.length * fftHop < minSpeechSamples) return null;

  const win = hannWindow(nperseg);
  const nBins = (nperseg >> 1) + 1;
  const frame = new Float64Array(nperseg);
  const rfftPlan = getPackedRfft(nperseg);
  const cap = 2 * percentile(rms.filter(v => v >= thresh), 95);
  const thirdPowers = collectThirds ? [new Float64Array(nBins), new Float64Array(nBins), new Float64Array(nBins)] : null;
  const thirdWeights = collectThirds ? new Float64Array(3) : null;
  function average(indices, maxFrames, report, splitThirds = false) {
    const power = new Float64Array(nBins);
    // Sample the whole episode uniformly. Winsorize unusually loud events
    // so a few bumps or shouts cannot set the EQ for the whole recording.
    const count = Math.min(maxFrames, indices.length);
    for (let k = 0; k < count; k++) {
      if ((k & 63) === 0) {
        ctx.checkAbort?.();
        if (report) ctx.onProgress?.(k / count);
      }
      const start = indices[Math.floor((k + 0.5) * indices.length / count)] * fftHop;
      let sum = 0;
      for (let i = 0; i < nperseg; i++) {
        frame[i] = audio[start + i] * win[i];
        sum += frame[i] * frame[i];
      }
      const wRaw = Math.min(1, (cap * cap * nperseg * 0.375) / (sum + 1e-24));
      const weight = wRaw / count;
      if (splitThirds) {
        const seg = Math.min(2, Math.floor((k * 3) / count));
        const segBuf = thirdPowers[seg];
        packedRfftPower(rfftPlan, frame, segBuf, wRaw);
        thirdWeights[seg] += wRaw;
      } else {
        packedRfftPower(rfftPlan, frame, power, weight);
      }
    }
    if (splitThirds) {
      let totalW = 0;
      for (let s = 0; s < 3; s++) totalW += thirdWeights[s];
      const invTotal = totalW > 0 ? 1.0 / totalW : 0.0;
      for (let s = 0; s < 3; s++) {
        const sp = thirdPowers[s];
        const invSeg = thirdWeights[s] > 0 ? 1.0 / thirdWeights[s] : 0.0;
        for (let b = 0; b < nBins; b++) {
          power[b] += sp[b] * invTotal;
          sp[b] *= invSeg;
        }
      }
    }
    return power;
  }
  const power = average(activeIndices, 8192, true, collectThirds);
  const background = minSpeechS === TB_MIN_SPEECH_S && quietIndices.length >= 5
    ? average(quietIndices, 512, false, false) : null;
  return { power, background, thirdPowers, binHz: sr / nperseg };
}

// Third-octave band levels: single bins would follow the pitch harmonics.
function tbBandLevels({ power, binHz }) {
  const sixth = Math.pow(2.0, 1.0 / 6.0);
  const measDb = new Float64Array(TB_GRID.length);
  for (let i = 0; i < TB_GRID.length; i++) {
    const b0 = TB_GRID[i] / sixth / binHz;
    const b1 = Math.min(power.length - 0.5, (TB_GRID[i] * sixth) / binHz);
    let sum = 0.0;
    for (let b = Math.round(b0); b < b1 + 0.5; b++) {
      const width = Math.min(b + 0.5, b1) - Math.max(b - 0.5, b0);
      sum += power[b] * Math.max(0, width);
    }
    measDb[i] = 10.0 * Math.log10(sum / Math.max(1e-12, b1 - b0) + 1e-20);
  }
  return measDb;
}

export function tonebalanceTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  if (stageStrength(c, 'tonebalance') <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `tonebalance: ${track.name} — strength 0, leaving as-is`,
      metrics: { applied: [], frac: 0 },
    };
  }
  const frac = eqCorrection(c);
  const trims = {
    warmthDb: tbReadTrim(c, 'warmthDb'),
    presenceDb: tbReadTrim(c, 'presenceDb'),
    airDb: tbReadTrim(c, 'airDb'),
  };
  const hasTrims =
    Math.abs(trims.warmthDb) >= TB_MIN_APPLY_DB ||
    Math.abs(trims.presenceDb) >= TB_MIN_APPLY_DB ||
    Math.abs(trims.airDb) >= TB_MIN_APPLY_DB;
  if (frac <= 0.0 && !hasTrims) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `tonebalance: ${track.name} — correction 0, leaving as-is`,
      metrics: { applied: [], frac },
    };
  }

  const ltas = speechLtas(track.audio, sr, ctx, TB_MIN_SPEECH_S);
  let specs;
  if (ltas === null) {
    if (!hasTrims) {
      ctx.onProgress?.(1);
      return {
        audio: track.audio,
        log: `tonebalance: ${track.name} — not enough speech to measure, leaving as-is`,
        metrics: { applied: [], frac },
      };
    }
    specs = TB_BANDS.map(([name, kind, f0, q]) => ({
      name,
      kind,
      f0,
      q,
      gainDb: name === 'body' ? trims.warmthDb : name === 'presence' ? trims.presenceDb : name === 'air' ? trims.airDb : 0.0,
    }));
  } else {
    const background = ltas.background && tbBandLevels({ power: ltas.background, binHz: ltas.binHz });
    specs = tbTonalCorrection(tbBandLevels(ltas), frac, background, trims);
  }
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
      ? rbjPeaking(s.f0, s.q, s.gainDb * 0.5, sr)
      : rbjShelf(s.f0, s.gainDb * 0.5, sr, s.kind === 'highshelf')
  );
  ctx.checkAbort?.();
  const out = sosfiltfilt(sos, track.audio, Math.round(0.02 * sr));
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
// 2. Mouth-click / de-crackle
// ---------------------------------------------------------------------------

const DC_LOW_BAND_HZ = [1400.0, 3500.0];
const DC_HI_HZ = 3500.0;
const DC_HOP = 32; // 50% overlapping 64-sample windows (0.67 ms hop at 48 kHz)
const DC_GUARD_HOPS = 12;
const DC_SIDE_HOPS = 30;
const DC_MAX_SKIRT_HOPS = 6;
const DC_CONTEXT_HOPS = 80;
const DC_LONE_MULT = 30.0;
const DC_PAD = 512;
const DC_GAP_MAX_SAMPLES = 256;
// Mean square of a block that nobody hears (-75 dBFS).
const DC_AUDIBLE = Math.pow(10.0, -7.5);

function dcDetectBand(energy, fullHopSq, nHops, crest, hop = DC_HOP, gapMaxSamples = DC_GAP_MAX_SAMPLES) {
  const reach = DC_GUARD_HOPS + DC_SIDE_HOPS;
  const loud = new Float64Array(nHops + 1);
  for (let k = 0; k < nHops; k++) loud[k + 1] = loud[k] + fullHopSq[k];
  const context = (from, to) =>
    loud[Math.min(nHops, Math.max(0, to))] - loud[Math.min(nHops, Math.max(0, from))] + 1e-12;
  const sideMax = (from, to) => {
    let m = 0.0;
    const lo = Math.max(0, from);
    const hi = Math.min(nHops, to);
    for (let j = lo; j < hi; j++) {
      if (energy[j] > m) m = energy[j];
    }
    return m;
  };

  const events = [];
  for (let k = 0; k < nHops; k++) {
    if (energy[k] < DC_AUDIBLE) continue;
    const ref = Math.max(
      sideMax(k - reach, k - DC_GUARD_HOPS + 1),
      sideMax(k + DC_GUARD_HOPS, k + reach + 1)
    );
    if (energy[k] <= crest * ref) continue;
    const aroundBefore = context(k - DC_GUARD_HOPS - DC_CONTEXT_HOPS, k - DC_GUARD_HOPS);
    const aroundAfter = context(k + DC_GUARD_HOPS + 1, k + DC_GUARD_HOPS + 1 + DC_CONTEXT_HOPS);
    const around = Math.min(aroundBefore, aroundAfter);
    if (around < energy[k] * DC_CONTEXT_HOPS) {
      // On a lone burst or a sharp vowel onset/offset against silence, require a stronger spike
      // relative to both the band floor and any adjacent loud speech energy.
      const maxAroundMean = Math.max(aroundBefore, aroundAfter) / DC_CONTEXT_HOPS;
      const loneRef = Math.max(ref, 0.0015 * maxAroundMean);
      if (energy[k] <= crest * DC_LONE_MULT * loneRef) continue;
    }

    // Expand across click skirts down to the surrounding band level.
    let k0 = k;
    let k1 = k;
    while (k - k0 < DC_MAX_SKIRT_HOPS && k0 > 0 && energy[k0 - 1] > ref) k0--;
    while (k1 - k < DC_MAX_SKIRT_HOPS && k1 < nHops - 1 && energy[k1 + 1] > ref) k1++;

    // Isolated gap click: both sides are much quieter than the click itself and it is brief.
    const maxAroundMean = Math.max(aroundBefore, aroundAfter) / DC_CONTEXT_HOPS;
    const spanSamples = (k1 - k0 + 2) * hop;
    const isGap = maxAroundMean < energy[k] * 0.04 && spanSamples <= gapMaxSamples;
    events.push({ k0, k1, ref, isGap });
    k = k1 + DC_GUARD_HOPS;
  }
  return events;
}

function dcApplyBandDuck(out, audio, sos, energy, events, mix, hop = DC_HOP, pad = DC_PAD) {
  for (const ev of events) {
    const start = Math.max(0, (ev.k0 - 1) * hop - pad);
    const end = Math.min(audio.length, (ev.k1 + 2) * hop + pad);
    const seg = out.subarray(start, end);
    const bandSig = sosfiltfilt(sos, seg);
    const nSegHops = Math.ceil(seg.length / hop);
    const gains = new Float32Array(nSegHops).fill(1.0);
    for (let j = ev.k0; j <= ev.k1; j++) {
      const idx = Math.floor((j * hop - start) / hop);
      if (idx >= 0 && idx < nSegHops) {
        const g = Math.sqrt(Math.min(1.0, ev.ref / (energy[j] + 1e-24)));
        if (g < gains[idx]) gains[idx] = g;
      }
    }
    const env = gainToSamples(gains, hop, seg.length);
    for (let i = 0; i < seg.length; i++) {
      seg[i] -= bandSig[i] * (1.0 - env[i]) * mix;
    }
  }
}

function dcInterpolateGapClick(out, k0, k1, mix, hop = DC_HOP) {
  const n = out.length;
  const s0 = Math.max(0, k0 * hop);
  const s1 = Math.min(n, (k1 + 2) * hop);
  const len = s1 - s0;
  if (len < 4 || s0 < 8 || s1 + 8 > n) return false;
  let y0 = 0.0;
  let y1 = 0.0;
  for (let i = 0; i < 8; i++) {
    y0 += out[s0 - 1 - i];
    y1 += out[s1 + i];
  }
  y0 /= 8;
  y1 /= 8;
  const fade = Math.min(Math.max(2, Math.round(12 * (hop / DC_HOP))), len >> 2);
  for (let i = 0; i < len; i++) {
    const t = i / (len - 1);
    const target = y0 + (y1 - y0) * t;
    let w = mix;
    if (i < fade) w *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
    else if (i >= len - fade) w *= 0.5 - 0.5 * Math.cos((Math.PI * (len - 1 - i)) / fade);
    out[s0 + i] += w * (target - out[s0 + i]);
  }
  return true;
}

function dcCountMergedEvents(eventsA, eventsB) {
  const all = [...eventsA, ...eventsB].sort((a, b) => a.k0 - b.k0 || a.k1 - b.k1);
  if (all.length === 0) return [];
  const merged = [{ k0: all[0].k0, k1: all[0].k1, isGap: all[0].isGap }];
  for (let i = 1; i < all.length; i++) {
    const cur = all[i];
    const last = merged[merged.length - 1];
    if (cur.k0 <= last.k1 + DC_GUARD_HOPS) {
      if (cur.k1 > last.k1) last.k1 = cur.k1;
      last.isGap = last.isGap && cur.isGap;
    } else {
      merged.push({ k0: cur.k0, k1: cur.k1, isGap: cur.isGap });
    }
  }
  return merged;
}

export function declickTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const strength = stageStrength(c, 'declick');
  const crest = declickCrest(c);
  const mix = repairMix(c, 'declick');
  const srScale = sr / 48000;
  const hop = Math.max(8, Math.round(DC_HOP * srScale));
  const pad = Math.round(DC_PAD * srScale);
  const gapMaxSamples = (DC_GAP_MAX_SAMPLES / DC_HOP) * hop;
  const nSub = Math.floor(audio.length / hop);
  const nHops = nSub - 1; // 50% overlapping windows stepped by hop samples (0.67 ms at 48 kHz)
  const reach = DC_GUARD_HOPS + DC_SIDE_HOPS;
  if (strength <= 0.0 || mix <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `declick: ${track.name} — strength 0, leaving as-is`,
      metrics: { removedClicks: 0, lowBandClicks: 0, highBandClicks: 0 },
    };
  }
  if (nHops <= 2 * reach || DC_HI_HZ >= sr * 0.45) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `declick: ${track.name} — too short, leaving as-is`,
      metrics: { removedClicks: 0, lowBandClicks: 0, highBandClicks: 0 },
    };
  }

  // Dual-band 50%-overlapping 64-sample detector (32-sample hop):
  //  - low-mid (1.4–3.5 kHz) catches mouth "thocks" without dulling bright vowels
  //  - high band (>3.5 kHz) catches crisp saliva snaps without warming/muddying vowels
  const sosLow = butterworthSos(4, DC_LOW_BAND_HZ, 'bandpass', sr);
  const sosHi = butterworthSos(4, DC_HI_HZ, 'highpass', sr);
  const eLowSub = filteredEnergy(sosLow, audio, hop);
  const eHiSub = filteredEnergy(sosHi, audio, hop);
  const fullSub = blockRms(audio, hop);
  const eLow = new Float64Array(nHops);
  const eHi = new Float64Array(nHops);
  const fullHopSq = new Float64Array(nHops);
  const invWin = 1.0 / (2 * hop);
  for (let k = 0; k < nHops; k++) {
    eLow[k] = (eLowSub[k] + eLowSub[k + 1]) * invWin;
    eHi[k] = (eHiSub[k] + eHiSub[k + 1]) * invWin;
    fullHopSq[k] = 0.5 * (fullSub[k] * fullSub[k] + fullSub[k + 1] * fullSub[k + 1]);
  }
  ctx.onProgress?.(0.5);
  ctx.checkAbort?.();

  const evLow = dcDetectBand(eLow, fullHopSq, nHops, crest, hop, gapMaxSamples);
  const evHi = dcDetectBand(eHi, fullHopSq, nHops, crest, hop, gapMaxSamples);
  const merged = dcCountMergedEvents(evLow, evHi);
  if (merged.length === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `declick: ${track.name} — no mouth clicks detected`,
      metrics: { removedClicks: 0, lowBandClicks: 0, highBandClicks: 0 },
    };
  }

  const out = Float32Array.from(audio);
  // Two-pointer O(N+M) partition separating non-gap events from isolated gap events.
  const splitNonGap = (events) => {
    const keep = [];
    let mi = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      while (mi < merged.length && merged[mi].k1 < ev.k1) mi++;
      const m = merged[mi];
      if (!(m && m.isGap && ev.k0 >= m.k0 && ev.k1 <= m.k1)) keep.push(ev);
    }
    return keep;
  };
  const lowNonGap = splitNonGap(evLow);
  const hiNonGap = splitNonGap(evHi);
  if (lowNonGap.length > 0) dcApplyBandDuck(out, audio, sosLow, eLow, lowNonGap, mix, hop, pad);
  if (hiNonGap.length > 0) dcApplyBandDuck(out, audio, sosHi, eHi, hiNonGap, mix, hop, pad);

  // Clean local interpolation for isolated gap clicks; fall back to dual-band ducking if too close to edge.
  let li = 0;
  let hi = 0;
  for (const m of merged) {
    if (!m.isGap) continue;
    if (!dcInterpolateGapClick(out, m.k0, m.k1, mix, hop)) {
      while (li < evLow.length && evLow[li].k0 < m.k0) li++;
      const lFallback = [];
      for (let j = li; j < evLow.length && evLow[j].k1 <= m.k1; j++) lFallback.push(evLow[j]);
      while (hi < evHi.length && evHi[hi].k0 < m.k0) hi++;
      const hFallback = [];
      for (let j = hi; j < evHi.length && evHi[j].k1 <= m.k1; j++) hFallback.push(evHi[j]);
      if (lFallback.length > 0) dcApplyBandDuck(out, audio, sosLow, eLow, lFallback, mix, hop, pad);
      if (hFallback.length > 0) dcApplyBandDuck(out, audio, sosHi, eHi, hFallback, mix, hop, pad);
    }
  }

  const count = merged.length;
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `declick: ${track.name} — removed ${count} mouth click(s)`,
    metrics: { removedClicks: count, lowBandClicks: evLow.length, highBandClicks: evHi.length },
  };
}

// ---------------------------------------------------------------------------
// 3. De-esser (multi-subband spectral-focus dynamic de-esser)
// ---------------------------------------------------------------------------

const DEESS_HOP = 128;
const DEESS_VOICE_REL_DB = -25.0;
const DEESS_CENTROID_LO_HZ = 1400.0;
const DEESS_CENTROID_SPAN_HZ = 1400.0;

function deessDiffRms(audio, hop, nBlocks) {
  const out = new Float32Array(nBlocks);
  let prev = 0.0;
  for (let b = 0; b < nBlocks; b++) {
    const base = b * hop;
    let sum = 0.0;
    for (let i = 0; i < hop; i++) {
      const x = audio[base + i];
      const d = x - prev;
      sum += d * d;
      prev = x;
    }
    out[b] = Math.sqrt(sum / hop + 1e-20);
  }
  return out;
}

function deessSmoothProgramDependent(reductionDb, hopS) {
  const n = reductionDb.length;
  const out = new Float32Array(n);
  const aAtt = Math.exp(-hopS / 0.0025);
  const aRelFast = Math.exp(-hopS / 0.010);
  const aRelSlow = Math.exp(-hopS / 0.048);
  let prev = reductionDb[0];
  let sustained = 0;
  const sustainMax = Math.max(1, Math.round(0.09 / hopS));
  for (let i = 0; i < n; i++) {
    const g = reductionDb[i];
    if (g < -0.15) sustained = Math.min(sustainMax, sustained + 1);
    else sustained = Math.max(0, sustained - 1);
    let coef;
    if (g < prev) {
      coef = aAtt;
    } else {
      const t = sustained / sustainMax;
      coef = aRelFast + (aRelSlow - aRelFast) * t;
    }
    prev = coef * prev + (1.0 - coef) * g;
    out[i] = prev;
  }
  return out;
}

function deessDetectSubband(detRms, fullRms, diffRms, limit, maxDb, sr) {
  const n = detRms.length;
  const reduction = new Float32Array(n);
  const knee = 4.0;
  const centScale = sr / (2.0 * Math.PI);
  let nSib = 0;
  for (let i = 0; i < n; i++) {
    if (limit <= 0 || detRms[i] < 0.79 * limit) continue;
    const over = linToDb(detRms[i] / limit);
    const soft = over > knee / 2 ? over : (over + knee / 2) ** 2 / (2 * knee);
    const full = Math.max(1e-10, fullRms[i]);
    const share = linToDb(detRms[i] / full);
    // Spectral-centroid proxy via first-difference RMS ratio protects bright voiced harmonics.
    const centroidHz = centScale * (diffRms[i] / full);
    const harmProtect = clamp((centroidHz - DEESS_CENTROID_LO_HZ) / DEESS_CENTROID_SPAN_HZ, 0.15, 1.0);
    const shareProtect = clamp((share + 15) / 8, 0, 1);
    reduction[i] = -Math.min(maxDb, soft) * shareProtect * harmProtect;
    if (reduction[i] < -0.1) nSib++;
  }
  return { reduction, nSib };
}

export function deessTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  if (stageStrength(c, 'deess') <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — strength 0, leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0, subbands: 0 },
    };
  }
  if (audio.length < Math.trunc(sr / 10)) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — too short, leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0, subbands: 0 },
    };
  }

  const maxDb = deessMaxDb(c);
  if (maxDb <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — depth 0 dB, leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0, subbands: 0 },
    };
  }
  let isSilent = true;
  for (let i = 0; i < audio.length; i++) {
    const v = audio[i];
    if (!(v <= 1e-6 && v >= -1e-6)) { isSilent = false; break; }
  }
  if (isSilent) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — silent, leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0, subbands: 0 },
    };
  }

  const hi = Math.min(c.deessHiHz, sr * 0.5 * 0.98);
  const lo = c.deessLoHz;
  if (!(lo > 0 && lo < hi)) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — invalid band (${lo}–${hi} Hz), leaving as-is`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0, subbands: 0 },
    };
  }

  ctx.checkAbort?.();
  const totalBand = sosfiltfilt(butterworthSos(4, [lo, hi], 'bandpass', sr), audio);
  const span = hi - lo;
  // Complementary zero-phase split (b_0 + ... + b_{K-1} === totalBand) avoids over-subtraction
  // when adjacent sub-bands both act; overlapping detector bands prevent crossover dips.
  const nBands = span >= 1800 ? 3 : 2;
  const cuts = nBands === 3 ? [lo + 0.35 * span, lo + 0.68 * span] : [lo + 0.5 * span];
  const ov = 0.14 * span;
  // Split subbands lazily only if at least one detector triggers (saves 2x order-4 sosfiltfilt on clean tracks).
  let bands = null;
  const getBands = () => {
    if (bands !== null) return bands;
    bands = [];
    let rest = totalBand;
    for (let k = 0; k < cuts.length; k++) {
      const lp = sosfiltfilt(butterworthSos(4, cuts[k], 'lowpass', sr), rest);
      const rem = new Float32Array(rest.length);
      for (let i = 0; i < rest.length; i++) rem[i] = rest[i] - lp[i];
      bands.push(lp);
      rest = rem;
    }
    bands.push(rest);
    return bands;
  };

  const detRanges = nBands === 3
    ? [[lo, Math.min(hi, cuts[0] + ov)], [Math.max(lo, cuts[0] - ov), Math.min(hi, cuts[1] + ov)], [Math.max(lo, cuts[1] - ov), hi]]
    : [[lo, Math.min(hi, cuts[0] + ov)], [Math.max(lo, cuts[0] - ov), hi]];

  ctx.onProgress?.(0.4);
  ctx.checkAbort?.();

  const fullRms = blockRms(audio, DEESS_HOP);
  const diffRms = deessDiffRms(audio, DEESS_HOP, fullRms.length);
  const loudest = percentile(fullRms, 99.0);
  const voiced = fullRms.filter((v) => v > loudest * dbToLin(DEESS_VOICE_REL_DB));
  const voice = voiced.length ? percentile(voiced, 88) : 0;
  const threshLin = dbToLin(deessThresholdDb(c));
  const hopS = DEESS_HOP / sr;

  let out = null;
  let totalSibBlocks = 0;
  const subbandBlocks = [];
  for (let b = 0; b < nBands; b++) {
    const [dLo, dHi] = detRanges[b];
    const detEnergy = filteredEnergy(butterworthSos(2, [dLo, dHi], 'bandpass', sr), totalBand, DEESS_HOP);
    const detRms = new Float32Array(detEnergy.length);
    for (let i = 0; i < detEnergy.length; i++) detRms[i] = Math.sqrt(detEnergy[i] / DEESS_HOP + 1e-20);
    const limit = Math.max(voice * threshLin, 2 * percentile(detRms, 10));
    const { reduction, nSib } = deessDetectSubband(detRms, fullRms, diffRms, limit, maxDb, sr);
    subbandBlocks.push(nSib);
    if (nSib === 0) continue;

    // 1-block lookahead so the onset of an S is caught cleanly.
    for (let i = 0; i + 1 < reduction.length; i++) reduction[i] = Math.min(reduction[i], reduction[i + 1]);
    const smoothed = deessSmoothProgramDependent(reduction, hopS);
    const env = gainToSamples(smoothed.map(dbToLin), DEESS_HOP, audio.length);
    if (out === null) out = Float32Array.from(audio);
    const sub = getBands()[b];
    for (let i = 0; i < audio.length; i++) out[i] -= sub[i] * (1.0 - env[i]);
    totalSibBlocks = Math.max(totalSibBlocks, nSib);
    ctx.checkAbort?.();
  }

  if (out === null) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — no excessive sibilance`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0, subbands: nBands, subbandBlocks },
    };
  }

  const sibilanceS = (totalSibBlocks * DEESS_HOP) / sr;
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `deess: ${track.name} — tamed ${sibilanceS.toFixed(1)} s of sibilance (${nBands} sub-bands)`,
    metrics: { sibilantBlocks: totalSibBlocks, sibilanceS, subbands: nBands, subbandBlocks },
  };
}

// ---------------------------------------------------------------------------
// 4. Dynamic resonance / harshness suppression (Soothe-style adaptive notches)
// ---------------------------------------------------------------------------

const RES_LO_HZ = 250.0;
const RES_HI_HZ = 9000.0;
const RES_LOW_GUARD_HZ = 600.0;
const RES_LOW_EXTRA_MARGIN_DB = 4.5;
const RES_MAX_NOTCHES = 4;
const RES_MIN_Q = 4.0;
const RES_MAX_Q = 30.0;
const RES_KEEP_DB = 3.0;
const RES_DYN_HOP = 128;
// In a few seconds of speech the words themselves leave narrow peaks.
const RES_MIN_SPEECH_S = 6.0;

function resFineDb(power) {
  const n = power.length;
  const cum = new Float64Array(n + 1);
  for (let b = 0; b < n; b++) cum[b + 1] = cum[b] + power[b];
  const narrow = Math.pow(2.0, 1.0 / 96.0);
  const fineDb = new Float64Array(n);
  for (let b = 1; b < n; b++) {
    const b0 = Math.floor(b / narrow);
    const b1 = Math.min(n, Math.ceil(b * narrow) + 1);
    fineDb[b] = 10.0 * Math.log10((cum[b1] - cum[b0]) / (b1 - b0) + 1e-20);
  }
  return fineDb;
}

function resOctaveExcess(fineDb, bLo, bHi) {
  const n = fineDb.length;
  const excess = new Float64Array(n);
  for (let b = bLo; b <= bHi; b++) {
    const around = fineDb.subarray(Math.floor(b / Math.SQRT2), Math.min(n, Math.ceil(b * Math.SQRT2) + 1));
    excess[b] = fineDb[b] - percentile(around, 50.0);
  }
  return excess;
}

// A resonance of the room or the microphone is always there, so it shows in
// the average spectrum as a narrow peak (1/48 octave) above its surroundings
// (the median over an octave). Below 600 Hz require higher margin AND
// persistence across all three thirds of the recording so pitch fundamentals
// and shifting vowels are never notched.
function resFindPeaks({ power, thirdPowers, binHz }, margin, maxCut) {
  const n = power.length;
  const fineDb = resFineDb(power);
  const bLo = Math.ceil(RES_LO_HZ / binHz);
  const bHi = Math.min(n - 1, Math.floor(RES_HI_HZ / binHz));
  const bLowGuard = Math.min(bHi, Math.ceil(RES_LOW_GUARD_HZ / binHz));
  const excess = resOctaveExcess(fineDb, bLo, bHi);

  // Per-third excess only needed for low-frequency persistence guard (< 600 Hz).
  const thirdExcess = thirdPowers && thirdPowers.length === 3
    ? thirdPowers.map((tp) => resOctaveExcess(resFineDb(tp), bLo, bLowGuard))
    : null;

  const reqMargin = (b) => {
    const hz = b * binHz;
    if (hz >= RES_LOW_GUARD_HZ + 100.0) return margin;
    const t = clamp((RES_LOW_GUARD_HZ + 100.0 - hz) / 200.0, 0.0, 1.0);
    return margin + RES_LOW_EXTRA_MARGIN_DB * t;
  };

  const peaks = [];
  while (peaks.length < RES_MAX_NOTCHES) {
    let best = -1;
    let bestScore = -Infinity;
    for (let b = bLo; b <= bHi; b++) {
      const m = reqMargin(b);
      if (excess[b] <= m) continue;
      if (b <= bLowGuard && thirdExcess) {
        // Must ring steadily in all 3 thirds of the recording (rejects shifting pitch/vowels).
        const minThird = Math.min(thirdExcess[0][b], thirdExcess[1][b], thirdExcess[2][b]);
        if (minThird < margin * 0.65) continue;
      }
      const score = excess[b] - m;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (best < 0) break;
    const top = excess[best];
    const mBest = reqMargin(best);
    let lo = best;
    let hi = best;
    while (lo > bLo && excess[lo - 1] > 0.5 * top) lo--;
    while (hi < bHi && excess[hi + 1] > 0.5 * top) hi++;
    const hz = 0.5 * (lo + hi) * binHz;
    const cutDb = Math.min(maxCut, top - RES_KEEP_DB, 2.0 * (top - mBest));
    if (cutDb >= 0.25) {
      peaks.push({
        hz,
        q: clamp((lo + hi) / (2.0 * (hi - lo + 1)), RES_MIN_Q, RES_MAX_Q),
        cutDb,
      });
    }
    // One notch per peak: its skirts are not peaks of their own.
    for (let b = Math.floor(lo / 1.1); b <= Math.min(bHi, Math.ceil(hi * 1.1)); b++) excess[b] = 0.0;
  }
  return peaks;
}

export function resonanceTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  if (stageStrength(c, 'resonance') <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `resonance: ${track.name} — strength 0, leaving as-is`,
      metrics: { notches: [], dynamic: true },
    };
  }
  const margin = resonanceMarginDb(c);
  const maxCut = resonanceMaxCutDb(c);
  const ltas = maxCut > 0.0 ? speechLtas(audio, sr, ctx, RES_MIN_SPEECH_S, true) : null;
  const peaks = ltas ? resFindPeaks(ltas, margin, maxCut) : [];
  if (peaks.length === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `resonance: ${track.name} — no ringing found`,
      metrics: { notches: [], dynamic: true },
    };
  }

  ctx.checkAbort?.();
  // Dynamic Soothe-style adaptive-depth notches: each narrowband O(N) sidechain tracks
  // when that resonance is actually excited, leaving unexcited passages untouched.
  const fullRms = blockRms(audio, RES_DYN_HOP);
  const nyq = sr * 0.5;
  const hopS = RES_DYN_HOP / sr;
  const attBlocks = Math.max(0.5, 0.005 / hopS);
  const relBlocks = Math.max(1.0, 0.060 / hopS);
  let y = audio;
  for (const p of peaks) {
    const bw = Math.max(30.0, p.hz / p.q);
    const fLo = Math.max(20.0, p.hz - 0.5 * bw);
    const fHi = Math.min(nyq * 0.96, p.hz + 0.5 * bw);
    if (!(fHi > fLo)) continue;
    const scEnergy = filteredEnergy(butterworthSos(2, [fLo, fHi], 'bandpass', sr), y, RES_DYN_HOP);
    const nBlocks = Math.min(scEnergy.length, fullRms.length);
    const ratios = new Float32Array(nBlocks);
    const activeRatios = [];
    const floor = Math.max(1e-10, percentile(scEnergy, 10.0) / RES_DYN_HOP);
    for (let i = 0; i < nBlocks; i++) {
      const e = scEnergy[i] / RES_DYN_HOP;
      ratios[i] = Math.sqrt(e + 1e-20) / Math.max(1e-8, fullRms[i]);
      if (e > floor * 4.0) activeRatios.push(ratios[i]);
    }
    const refRatio = activeRatios.length ? percentile(activeRatios, 50.0) : percentile(ratios, 75.0);
    const refRatioDb = linToDb(Math.max(1e-8, refRatio));
    const depth = new Float32Array(nBlocks);
    for (let i = 0; i < nBlocks; i++) {
      const e = scEnergy[i] / RES_DYN_HOP;
      if (e <= floor * 2.0) continue;
      // Full notch whenever the resonance rings within 3 dB of its active median;
      // relaxes smoothly to 0 dB when 12+ dB weaker (Soothe-style adaptive depth).
      const relDb = linToDb(Math.max(1e-8, ratios[i])) - refRatioDb;
      depth[i] = clamp((relDb + 12.0) / 9.0, 0.0, 1.0);
    }
    // smoothGain applies attack when value decreases and release when it increases;
    // because `depth` rises 0 -> 1 to cut deeper, pass (relBlocks, attBlocks) for fast 5 ms engage / 60 ms release.
    const smoothed = smoothGain(depth, relBlocks, attBlocks);
    const notched = sosfiltfilt([rbjPeaking(p.hz, p.q, -0.5 * p.cutDb, sr)], y, Math.round(sr * 0.04));
    // Inline gainToSamples interpolation eliminates a full-length Float32Array env allocation per peak.
    const out = y === audio ? new Float32Array(y.length) : y;
    const m = smoothed.length;
    const halfHop = RES_DYN_HOP * 0.5;
    const lastCenter = (m - 1) * RES_DYN_HOP + halfHop;
    const invHop = 1.0 / RES_DYN_HOP;
    let k = 0;
    for (let i = 0; i < y.length; i++) {
      let e;
      if (m === 0) e = 1.0;
      else if (m === 1 || i <= halfHop) e = smoothed[0];
      else if (i >= lastCenter) e = smoothed[m - 1];
      else {
        while (k + 1 < m && (k + 1) * RES_DYN_HOP + halfHop <= i) k++;
        e = smoothed[k] + (smoothed[k + 1] - smoothed[k]) * ((i - (k * RES_DYN_HOP + halfHop)) * invHop);
      }
      out[i] = y[i] + e * (notched[i] - y[i]);
    }
    y = out;
    ctx.checkAbort?.();
  }

  const summary = peaks.map((p) => `${Math.round(p.hz)} Hz -${p.cutDb.toFixed(1)} dB`).join(', ');
  ctx.onProgress?.(1);
  return {
    audio: y,
    log: `resonance: ${track.name} — ${summary}`,
    metrics: { notches: peaks.map((p) => ({ hz: p.hz, q: p.q, cutDb: p.cutDb })), dynamic: true },
  };
}

// ---------------------------------------------------------------------------
// 6. Downward expander / gate
// ---------------------------------------------------------------------------

const GATE_HOP = 256;
const GATE_SC_LO_HZ = 200.0;
const GATE_SC_HI_HZ = 6500.0;
const GATE_KNEE_DB = 6.0;
const GATE_RATIO_SLOPE = 1.5; // smooth ~2.5:1 downward expansion below threshold
const GATE_DEFAULT_HOLD_MS = 120.0;

function gateHoldMs(cfg) {
  const v = cfg?.stageOverrides?.gate?.holdMs;
  return Number.isFinite(v) ? clamp(Number(v), 0.0, 400.0) : GATE_DEFAULT_HOLD_MS;
}

// Fast sliding local noise floor: bucket into ~0.2 s windows, take the 20th percentile
// over a surrounding ~4 s span, and linearly interpolate per hop. Adapts cleanly when
// AC/room tone turns on or off mid-episode without latching onto speech.
function gateSlidingFloor(scRms, hopS) {
  const n = scRms.length;
  const globalFloor = percentile(scRms, 10.0);
  const bucketBlocks = Math.max(1, Math.round(0.2 / hopS));
  const nBuckets = Math.ceil(n / bucketBlocks);
  if (nBuckets < 6) return new Float32Array(n).fill(globalFloor);

  const coarse = new Float32Array(nBuckets);
  for (let b = 0; b < nBuckets; b++) {
    const lo = b * bucketBlocks;
    const hi = Math.min(n, lo + bucketBlocks);
    let m = Infinity;
    for (let i = lo; i < hi; i++) if (scRms[i] < m) m = scRms[i];
    coarse[b] = Number.isFinite(m) ? m : globalFloor;
  }

  const halfWin = Math.max(2, Math.round(2.0 / (bucketBlocks * hopS)));
  const smoothCoarse = new Float32Array(nBuckets);
  for (let b = 0; b < nBuckets; b++) {
    const lo = Math.max(0, b - halfWin);
    const hi = Math.min(nBuckets, b + halfWin + 1);
    const slice = coarse.subarray(lo, hi);
    smoothCoarse[b] = Math.max(1e-10, percentile(slice, 20.0));
  }

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = Math.min(nBuckets - 1, Math.max(0, (i + 0.5) / bucketBlocks - 0.5));
    const b0 = Math.floor(pos);
    const b1 = Math.min(nBuckets - 1, b0 + 1);
    const frac = pos - b0;
    out[i] = smoothCoarse[b0] + (smoothCoarse[b1] - smoothCoarse[b0]) * frac;
  }
  return out;
}

// Studio can distinguish a soft reply from residual background even
// when they have the same RMS. Use the neural score to open the gate
// for speech. Only add attenuation in short, quiet gaps bounded by
// speech on both sides. Leave intros, outros and music breaks alone.
function guideGaps(gains, rms, sr, scores, depth) {
  const blockS = GATE_HOP / sr;
  const reference = percentile(rms, 95);
  if (!reference) return 0;
  const margin = Math.ceil(0.08 / blockS);
  const min = Math.ceil(0.32 / blockS);
  const max = Math.floor(3.5 / blockS);
  let last = -1, gaps = 0;
  for (let i = 0; i < gains.length; i++) {
    if (!(scores[Math.floor(i * blockS * 100)] >= 0.18)) continue;
    gains[i] = 1;
    if (last >= 0 && i - last >= min && i - last <= max) {
      // Avoid pumping an already quiet noise floor. Measure the interior
      // of the pause, excluding both word boundaries.
      let sum = 0;
      const start = last + margin, end = i - margin;
      for (let j = start; j < end; j++) sum += rms[j] * rms[j];
      const bed = linToDb(Math.sqrt(sum / (end - start)) / reference);
      const audible = clamp((bed + 46) / 10, 0, 1);
      let changed = false;
      for (let j = start; j < end; j++) {
        const quiet = clamp((-16 - linToDb(rms[j] / reference)) / 10, 0, 1);
        const target = 1 - (1 - depth) * quiet * audible;
        if (target < gains[j]) {
          gains[j] = target;
          changed = true;
        }
      }
      if (changed) gaps++;
    }
    last = i;
  }
  return gaps;
}

export async function gateWithSpeechCheck(track, cfg, ctx = {}) {
  if (!cfg.denoise || cfg.denoiseEngine !== 'studio' || !stageStrength(cfg, 'denoise') ||
      gateDepthDb(cfg) <= 0 || track.audio.length < cfg.sr || track.clear) return gateTrack(track, cfg, ctx);
  let speech;
  try {
    const { speechScores } = await import('./speech-guard.js');
    speech = await speechScores(track.audio, cfg.sr, [[0, track.audio.length / cfg.sr]], ctx);
  } catch (error) {
    if (error?.__podcareAbort) throw error;
    ctx.onStatus?.('');
    const result = gateTrack(track, cfg, ctx);
    result.metrics.speechCheckUnavailable = true;
    return result;
  }
  return gateTrack(track, cfg, { ...ctx, speech });
}

export function gateTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const maxDepthDb = gateDepthDb(c);
  if (stageStrength(c, 'gate') <= 0.0 || maxDepthDb <= 0.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `gate: ${track.name} — depth 0 dB, leaving as-is`,
      metrics: { bypassed: true, guidedGaps: 0, holdMs: gateHoldMs(c) },
    };
  }

  const hopS = GATE_HOP / sr;
  const rms = blockRms(audio, GATE_HOP);
  // Speech-band-weighted sidechain (200–6500 Hz) prevents sub-bass rumble and HF hiss
  // from falsely holding the gate open while still reacting cleanly to voice energy.
  const scHi = Math.min(GATE_SC_HI_HZ, sr * 0.46);
  const scEnergy = scHi > GATE_SC_LO_HZ
    ? filteredEnergy(butterworthSos(2, [GATE_SC_LO_HZ, scHi], 'bandpass', sr), audio, GATE_HOP)
    : null;
  const scRms = scEnergy
    ? Float32Array.from(scEnergy, (e) => Math.sqrt(e / GATE_HOP + 1e-20))
    : rms;

  // Sliding local floor adapts smoothly to mid-episode AC/room-tone changes.
  const localFloor = gateSlidingFloor(scRms, hopS);
  const ref90 = percentile(scRms, 90.0);
  const ref98 = percentile(scRms, 98.0);
  const minThresh = dbToLin(-70.0);
  const relThresh = ref90 * dbToLin(-42.0);
  const capThresh = ref98 * dbToLin(-14.0);
  const depth = dbToLin(-maxDepthDb);
  const halfKnee = GATE_KNEE_DB * 0.5;

  const gains = new Float32Array(rms.length);
  let allBelow = true;
  for (let i = 0; i < rms.length; i++) {
    const rawThresh = Math.max(localFloor[i] * 3.0, relThresh, minThresh);
    const thresh = Math.max(1e-8, Math.min(rawThresh, capThresh));
    const overDb = linToDb(Math.max(1e-12, scRms[i]) / thresh);
    if (overDb >= halfKnee) {
      gains[i] = 1.0;
      allBelow = false;
    } else if (overDb > -halfKnee) {
      const d = halfKnee - overDb;
      const gDb = Math.max(-maxDepthDb, -((d * d) / (2.0 * GATE_KNEE_DB)) * GATE_RATIO_SLOPE);
      gains[i] = dbToLin(gDb);
      allBelow = false;
    } else {
      const gDb = Math.max(-maxDepthDb, overDb * GATE_RATIO_SLOPE);
      gains[i] = dbToLin(gDb);
    }
  }
  if (allBelow) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `gate: ${track.name} — threshold above the whole envelope, leaving as-is`,
      metrics: { bypassed: true, guidedGaps: 0, holdMs: gateHoldMs(c) },
    };
  }

  ctx.checkAbort?.();
  const guided = ctx.speech ? guideGaps(gains, rms, sr, ctx.speech, depth) : 0;
  // Check only ambiguous frames, at most once every 20 ms. An isolated soft vowel
  // should still open the gate even when there is a much louder voice on this mic.
  const hop = Math.max(1, Math.round(sr * 0.02 / GATE_HOP));
  const frame = new Float32Array(240);
  for (let i = hop; i < gains.length - hop; i += hop) {
    if (gains[i] === 1 || rms[i] < Math.max(1e-5, localFloor[i] * 1.25)) continue;
    if (voicePeriodicity(audio, i * GATE_HOP, frame, sr) > 0.25) gains.fill(1, i - hop + 1, i + hop + 1);
  }
  // Adaptive hold time (~120 ms default) before release prevents chatter and choppy word tails.
  const holdMs = gateHoldMs(c);
  const holdBlocks = Math.round((holdMs / 1000.0) / hopS);
  if (holdBlocks > 0) {
    let held = gains[0];
    let counter = 0;
    for (let i = 0; i < gains.length; i++) {
      if (gains[i] >= held - 1e-4) {
        held = gains[i];
        counter = holdBlocks;
      } else if (counter > 0) {
        gains[i] = held;
        counter--;
      } else {
        held = gains[i];
      }
    }
  }
  // Open ahead of the word (~50 ms), so that a soft first consonant is not cut.
  const lookahead = Math.ceil(sr * 0.05 / GATE_HOP);
  for (let i = 0; i < gains.length; i++) {
    const end = Math.min(gains.length, i + 1 + lookahead);
    for (let j = i + 1; j < end; j++) {
      if (gains[j] > gains[i]) gains[i] = gains[j];
    }
  }
  // Open fast (~10 ms release), close smoothly (~100 ms attack, paired with hold).
  const smoothed = smoothGain(gains, sr * 0.10 / GATE_HOP, sr * 0.01 / GATE_HOP);
  const gated = gainToSamples(smoothed, GATE_HOP, audio.length);
  for (let i = 0; i < audio.length; i++) gated[i] *= audio[i];

  ctx.onProgress?.(1);
  return {
    audio: gated,
    log: `gate: ${track.name} — gaps down by up to ${maxDepthDb.toFixed(0)} dB (hold ${Math.round(holdMs)} ms)` +
      (ctx.speech ? ' · checked for quiet words' : ''),
    metrics: { bypassed: false, guidedGaps: guided, holdMs },
  };
}

// ---------------------------------------------------------------------------
// 7. Breath control
// ---------------------------------------------------------------------------

const BR_BLOCK_S = 0.02;
const BR_MIN_BREATH_S = 0.14;
const BR_MAX_BREATH_S = 0.7;
const BR_VOICED_ZCR = 0.03;
const BR_MAX_REL_DB = -6.0;
const BR_AUDIBLE_FLOOR_MULT = 2.0;
const BR_AUDIBLE_REL_DB = -45.0;
const BR_SPEECH_REL_DB = -25.0;
const BR_TARGET_REL_DB = -36.0;
const BR_ZCR_MIN = 0.05;
const BR_VOICED_MAX = 0.5;
const BR_MIN_SFM = 0.42;
// Trim ducking windows cleanly away from word boundaries instead of discarding pre-sentence inhales.
const BR_TRIM_GAP_BLOCKS = 2; // 40 ms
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

// Spectral flatness inside 700–3200 Hz distinguishes broadband breath noise (~0.9+)
// from formant-resonant whispered vowels and sighs (~0.1–0.35).
function brSpectralFlatness(seg, sr) {
  const nfft = 1024;
  if (seg.length < nfft) return 1.0;
  const plan = getPackedRfft(nfft);
  const win = hannWindow(nfft);
  const frame = new Float64Array(nfft);
  const nBins = (nfft >> 1) + 1;
  const power = new Float64Array(nBins);
  const hop = nfft >> 1;
  let nf = 0;
  for (let st = 0; st + nfft <= seg.length; st += hop) {
    for (let i = 0; i < nfft; i++) frame[i] = seg[st + i] * win[i];
    packedRfftPower(plan, frame, power, 1.0);
    nf++;
  }
  if (nf === 0) return 1.0;
  const b0 = Math.max(1, Math.ceil((700.0 * nfft) / sr));
  const b1 = Math.min(nBins - 1, Math.floor((3200.0 * nfft) / sr));
  if (b1 <= b0 + 2) return 1.0;
  let logSum = 0.0;
  let linSum = 0.0;
  let cnt = 0;
  for (let b = b0; b <= b1; b++) {
    const p = power[b] / nf + 1e-24;
    logSum += Math.log(p);
    linSum += p;
    cnt++;
  }
  return Math.exp(logSum / cnt) / (linSum / cnt);
}

// A quiet word from a thin mic can have almost no fundamental or bass.
// The remaining upper harmonics still repeat at the voice period.
function containsVoicing(mid, sr) {
  const step = Math.max(1, Math.round(sr / 8000));
  const rate = sr / step;
  const width = Math.round(0.042 * rate);
  const reach = Math.floor(rate / 70);
  const frame = new Float32Array(width);
  let periodic = 0;
  for (let start = 0; start + step * width <= mid.length; start += step * Math.floor(width / 2)) {
    for (let i = 0; i < width; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += mid[start + i * step + j];
      frame[i] = sum;
    }
    let best = 0;
    for (let lag = Math.floor(rate / 450); lag <= reach; lag++) {
      let xy = 0, power = 0;
      for (let i = reach; i < width; i++) {
        const a = frame[i], b = frame[i - lag];
        xy += a * b;
        power += a * a + b * b;
      }
      best = Math.max(best, 2 * xy / (power + 1e-24));
    }
    periodic = best > 0.53 ? periodic + 1 : 0;
    if (periodic >= 2) return true;
  }
  return false;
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
  if (meanSquareEnergy(hi) > midMeanSq) return false;
  if (containsVoicing(mid, sr)) return false;
  // Formant guard protects whispered words and resonant sighs from being ducked as inhales.
  return brSpectralFlatness(seg, sr) >= BR_MIN_SFM;
}

export function breathTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const depth = breathDepthDb(c);
  const hop = Math.trunc(BR_BLOCK_S * sr);
  if (stageStrength(c, 'breath') <= 0.0 || depth <= 0.0 || hop <= 0 || audio.length < hop * 4) {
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
  // On a clean or denoised track the floor is next to nothing, so "audible"
  // and "speech" are also set against the level of the speech.
  const audibleThresh = Math.max(BR_AUDIBLE_FLOOR_MULT * noiseFloor, speechRef * dbToLin(BR_AUDIBLE_REL_DB));
  const speechThresh = Math.max(audibleThresh, speechRef * dbToLin(BR_SPEECH_REL_DB));
  const maxBreathRms = speechRef * dbToLin(BR_MAX_REL_DB);

  const candidate = new Uint8Array(nBlocks);
  const speechNear = new Uint8Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    if (rms[i] > audibleThresh && zcr[i] >= BR_VOICED_ZCR && rms[i] < maxBreathRms) {
      candidate[i] = 1;
    } else if (rms[i] > speechThresh) {
      speechNear[i] = 1;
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
  let count = 0;
  let maxCutApplied = 0.0;

  for (const [i0, i1] of runs) {
    // Smart word-boundary trimming: trim the ducking window away from neighboring speech
    // instead of discarding an entire pre-sentence inhale.
    let t0 = i0;
    let t1 = i1;
    for (let j = i0 - 1; j >= Math.max(0, i0 - BR_TRIM_GAP_BLOCKS); j--) {
      if (speechNear[j]) {
        t0 = Math.max(t0, j + BR_TRIM_GAP_BLOCKS + 1);
        break;
      }
    }
    for (let j = i1; j < Math.min(nBlocks, i1 + BR_TRIM_GAP_BLOCKS); j++) {
      if (speechNear[j]) {
        t1 = Math.min(t1, j - BR_TRIM_GAP_BLOCKS);
        break;
      }
    }
    // Also trim internal leading/trailing edge blocks that sit right next to speech.
    while (t0 < t1 && t0 > 0 && speechNear[t0 - 1]) t0++;
    while (t1 > t0 && t1 < nBlocks && speechNear[t1]) t1--;

    const durS = (t1 - t0) * BR_BLOCK_S;
    if (durS < BR_MIN_BREATH_S || durS > BR_MAX_BREATH_S) continue;

    const seg = audio.subarray(t0 * hop, t1 * hop);
    if (!brIsBreath(seg, sr, sosLo, sosMid, sosHi)) continue;

    // Level-proportional target-capped ducking: loud gasps get full depthDb; soft breaths get gentle trim.
    const bRms = Math.sqrt(meanSquareEnergy(seg) + 1e-20);
    const bRelDb = linToDb(bRms / speechRef);
    const cutDb = clamp(bRelDb - BR_TARGET_REL_DB, 0.0, depth);
    if (cutDb < 0.25) continue;
    const duck = dbToLin(-cutDb);
    for (let j = t0; j < t1; j++) gains[j] = Math.min(gains[j], duck);
    if (cutDb > maxCutApplied) maxCutApplied = cutDb;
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
  const out = gainToSamples(smoothed, hop, audio.length);
  for (let i = 0; i < audio.length; i++) out[i] *= audio[i];
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `breath: ${track.name} — ducked ${count} breath(s) by up to ${Math.round(maxCutApplied)} dB`,
    metrics: { duckedCount: count, depthDb: depth, maxCutDb: maxCutApplied },
  };
}

// ---------------------------------------------------------------------------
// 8. Mixdown
// ---------------------------------------------------------------------------

const MIX_HEADROOM = Math.pow(10.0, -1.0 / 20.0); // -1 dBTP

function applyHeadroom(mix, label, sr = 48000) {
  let samplePeak = 0.0;
  for (let i = 0; i < mix.length; i++) {
    const a = Math.abs(mix[i]);
    if (a > samplePeak) samplePeak = a;
  }
  // Measure 4x true peak whenever sample peak could realistically produce an inter-sample overshoot above -1 dBTP.
  let peak = samplePeak;
  if (samplePeak > MIX_HEADROOM * 0.5 && mix.length > 0 && sr > 0) {
    const tp = measureLoudness(mix, sr, true);
    if (tp.finite && Number.isFinite(tp.truePeakDb)) {
      peak = Math.max(samplePeak, dbToLin(tp.truePeakDb));
    }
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
      truePeakDb: peakDb + scaleDb,
      scaledDb: scaleDb,
      log: `mixdown: ${label} true peak ${peakDb.toFixed(2)} dBTP — scaling by ${scaleDb.toFixed(1)} dB`,
    };
  }
  const out = new Float32Array(mix);
  const peakDb = linToDb(peak + 1e-12);
  return {
    audio: out,
    peakDbfs: peakDb,
    truePeakDb: peakDb,
    scaledDb: 0.0,
    log: `mixdown: ${label} true peak ${peakDb.toFixed(2)} dBTP`,
  };
}

const XT_SR = 16000;
const XT_NFFT = 512;
const XT_HOP = 160;
const XT_SAMPLE_BLOCKS = 200;
const XT_SAMPLES = 60;
const XT_WARMUP_BLOCKS = 20;
const XT_ACTIVE_REL_DB = -25.0;
// A microphone that hears the others less than 10 dB down cannot be told from them, and one
// that hears them more than 40 dB down has nothing worth turning down.
const XT_MAX_BLEED_DB = -10.0;
const XT_MIN_BLEED_DB = -40.0;
const XT_BLEED_PERCENTILE = 75.0;
const XT_MIN_BLOCKS = 100;
const XT_OWN_FACTOR = 8.0;
const XT_OPEN_FROM_DB = -6.0;
const XT_OPEN_RANGE_DB = 6.0;
const XT_TAIL = Math.pow(10.0, -1.5 / 10.0);
const XT_LOOKAHEAD_BLOCKS = 10;
const XT_HOLD_BLOCKS = 25;
const XT_OPEN_BLOCKS = 3;
const XT_CLOSE_BLOCKS = 20;

/**
 * Spectra of every track for blocks [from, to), 10 ms apart, up to 8 kHz: calls
 * visit(block, power, tail) with one array per track. `tail` is the power with the room's
 * decay held on: a room keeps sounding in the other microphones after a speaker stops.
 */
function xtSpectra(tracks, sr, from, to, visit) {
  const q = Math.max(1, Math.round(sr / XT_SR));
  const nBins = XT_NFFT / 2 + 1;
  const win = hannWindow(XT_NFFT);
  const frame = new Float64Array(XT_NFFT);
  const pBuf = new Float64Array(nBins);
  const rfftPlan = getPackedRfft(XT_NFFT);
  const power = tracks.map(() => new Float32Array(nBins));
  const tail = tracks.map(() => new Float32Array(nBins));
  for (let block = Math.max(0, from - XT_WARMUP_BLOCKS); block < to; block++) {
    const start = Math.round((block + 0.5) * XT_HOP - XT_NFFT / 2) * q;
    for (let t = 0; t < tracks.length; t++) {
      const { audio: a, gain = 1 } = tracks[t];
      const pOut = power[t];
      const tOut = tail[t];
      for (let j = 0; j < XT_NFFT; j++) {
        const at = start + j * q;
        let sum = 0.0;
        if (at >= 0 && at + q <= a.length) for (let i = 0; i < q; i++) sum += a[at + i];
        frame[j] = sum * gain * win[j];
      }
      pBuf.fill(0);
      packedRfftPower(rfftPlan, frame, pBuf, 1.0);
      for (let k = 0; k < nBins; k++) {
        const pk = pBuf[k];
        pOut[k] = pk;
        const decayed = tOut[k] * XT_TAIL;
        tOut[k] = pk > decayed ? pk : decayed;
      }
    }
    if (block >= from) visit(block, power, tail);
  }
}

// A difference in level does not establish that the mics share any sound.
// Check for a repeatable acoustic path across the candidate speech frames.
// Correlate pre-emphasized signals at 8 kHz, testing both polarities and
// +/- 50 ms, also covering unshifted video takes. Averaging signed correlations rejects unrelated voices, even
// with similar pitch, while keeping an inverted or slightly delayed leak.
function sharedPath(a, b, sr, times, candidates, hop = XT_HOP * Math.max(1, Math.round(sr / XT_SR))) {
  const step = Math.max(1, Math.round(sr / 8000));
  const radius = Math.round(0.05 * sr / step);
  const width = Math.round(0.06 * sr / step);
  const size = width + radius * 2;
  const x = new Float32Array(size), y = new Float32Array(size);
  const sum = new Float64Array(radius * 2 + 1);
  // FFT cross-correlation + O(1) prefix-sum energy replaces O(width * lags) brute force.
  let fftLen = 1;
  while (fftLen < size) fftLen <<= 1;
  const fxRe = new Float64Array(fftLen);
  const fxIm = new Float64Array(fftLen);
  const fyRe = new Float64Array(fftLen);
  const fyIm = new Float64Array(fftLen);
  const prefixY2 = new Float64Array(size + 1);
  const n = Math.min(48, candidates.length);
  let valid = 0;
  for (let k = 0; k < n; k++) {
    const b0 = times[candidates[Math.floor((k + 0.5) * candidates.length / n)]];
    const start = Math.round((b0 + 0.5) * hop - size * step / 2);
    if (start < 0 || start + size * step > Math.min(a.length, b.length)) continue;
    let prevA = 0, prevB = 0, aa = 0;
    for (let j = 0; j < size; j++) {
      let p = 0, q = 0;
      for (let i = start + step * j; i < start + step * (j + 1); i++) {
        p += a[i];
        q += b[i];
      }
      const xj = p - 0.92 * prevA;
      const yj = q - 0.92 * prevB;
      x[j] = xj;
      y[j] = yj;
      prefixY2[j + 1] = prefixY2[j] + yj * yj;
      prevA = p;
      prevB = q;
      if (j >= radius && j < radius + width) aa += x[j] * x[j];
    }
    if (aa < 1e-14) continue;
    valid++;
    fxRe.fill(0);
    fxIm.fill(0);
    fyRe.fill(0);
    fyIm.fill(0);
    for (let i = 0; i < width; i++) fxRe[i] = x[i + radius];
    for (let i = 0; i < size; i++) fyRe[i] = y[i];
    transformComplex(fxRe, fxIm, false);
    transformComplex(fyRe, fyIm, false);
    for (let i = 0; i < fftLen; i++) {
      const xr = fxRe[i], xi = fxIm[i], yr = fyRe[i], yi = fyIm[i];
      fyRe[i] = yr * xr + yi * xi;
      fyIm[i] = yi * xr - yr * xi;
    }
    transformComplex(fyRe, fyIm, true);
    for (let lag = 0; lag < sum.length; lag++) {
      const bb = Math.max(0.0, prefixY2[lag + width] - prefixY2[lag]);
      sum[lag] += fyRe[lag] / Math.sqrt(aa * bb + 1e-24);
    }
  }
  return valid >= 8 && sum.some(v => Math.abs(v) / valid >= 0.16);
}

/**
 * How microphone k's speaker shows up in each other microphone t: bleed[t][k] is the share of
 * k's power per bin, or null when t does not overhear k. Measured on samples of the session.
 */
function xtBleed(tracks, sr, nBlocks) {
  const nBins = XT_NFFT / 2 + 1;
  const nSamples = Math.min(XT_SAMPLES, Math.floor(nBlocks / XT_SAMPLE_BLOCKS));
  // For bounded sessions (<= 12k track-blocks, e.g. 2 tracks x 60 s or 4 tracks x 30 s),
  // run one continuous xtSpectra pass regardless of whether nBlocks divides XT_SAMPLE_BLOCKS
  // and reuse the spectra directly inside crosstalkGains().
  const reuseAll = tracks.length * nBlocks <= 12000;
  const powers = tracks.map(() => []);
  const tails = tracks.map(() => []);
  const times = [];
  if (reuseAll) {
    xtSpectra(tracks, sr, 0, nBlocks, (block, power, tail) => {
      times.push(block);
      for (let t = 0; t < tracks.length; t++) {
        powers[t].push(power[t].slice());
        tails[t].push(tail[t].slice());
      }
    });
  } else {
    for (let s = 0; s < nSamples; s++) {
      const from = Math.floor((s * (nBlocks - XT_SAMPLE_BLOCKS)) / Math.max(1, nSamples - 1));
      xtSpectra(tracks, sr, from, from + XT_SAMPLE_BLOCKS, (block, power, tail) => {
        times.push(block);
        for (let t = 0; t < tracks.length; t++) {
          powers[t].push(power[t].slice());
          tails[t].push(tail[t].slice());
        }
      });
    }
  }
  const levels = powers.map((frames) => {
    const db = new Float32Array(frames.length);
    for (let i = 0; i < frames.length; i++) {
      const p = frames[i];
      let sum = 0.0;
      for (let b = 0; b < p.length; b++) sum += p[b];
      db[i] = 10.0 * Math.log10(sum + 1e-20);
    }
    return db;
  });
  const active = levels.map((db) => percentile(db, 95.0) + XT_ACTIVE_REL_DB);

  const bleed = tracks.map((_, t) => tracks.map((_, k) => {
    if (k === t) return null;
    // Blocks where k talks and t is clearly quieter: t holds what it overhears, and little else.
    const blocks = [];
    const diffs = [];
    for (let i = 0; i < levels[k].length; i++) {
      const d = levels[t][i] - levels[k][i];
      if (levels[k][i] > active[k] && d < XT_MAX_BLEED_DB) {
        blocks.push(i);
        diffs.push(d);
      }
    }
    if (blocks.length < XT_MIN_BLOCKS || percentile(diffs, XT_BLEED_PERCENTILE) < XT_MIN_BLEED_DB) return null;
    if (!sharedPath(tracks[k].audio, tracks[t].audio, sr, times, blocks, XT_HOP * Math.max(1, Math.round(sr / XT_SR)))) return null;
    const raw = new Float32Array(nBins);
    const ratios = new Float32Array(blocks.length);
    for (let b = 0; b < nBins; b++) {
      for (let i = 0; i < blocks.length; i++) ratios[i] = powers[t][blocks[i]][b] / (tails[k][blocks[i]][b] + 1e-20);
      raw[b] = percentile(ratios, XT_BLEED_PERCENTILE);
    }
    // One bin's estimate is rough; its neighbours share the same path through the room.
    const share = new Float32Array(nBins);
    for (let b = 0; b < nBins; b++) {
      let sum = 0.0;
      const lo = Math.max(0, b - 4);
      const hi = Math.min(nBins - 1, b + 4);
      for (let j = lo; j <= hi; j++) sum += raw[j];
      share[b] = sum / (hi - lo + 1);
    }
    return share;
  }));
  return { bleed, cached: reuseAll ? { powers, tails } : null };
}

/**
 * Automatic mixing: a gain in dB per 10 ms block for every track, down to -depthDb while a
 * microphone holds only what it overhears of the others. What a microphone overhears is
 * predicted bin by bin from the other microphones; a voice of its own stands out of that in
 * its own harmonics even when it is the softer one, so people talking over each other all
 * stay open. Returns null when no microphone overhears another.
 */
export function crosstalkGains(tracks, sr, depthDb) {
  const hop = XT_HOP * Math.max(1, Math.round(sr / XT_SR));
  const nBlocks = Math.floor(Math.max(...tracks.map((t) => t.audio.length)) / hop);
  if (depthDb <= 0 || tracks.length < 2 || nBlocks < XT_SAMPLE_BLOCKS) return null;
  const { bleed, cached } = xtBleed(tracks, sr, nBlocks);
  if (bleed.every((row) => row.every((share) => share === null))) return null;

  const nBins = XT_NFFT / 2 + 1;
  const gains = tracks.map(() => new Float32Array(nBlocks));
  const scoreBlock = (block, power, tail) => {
    for (let t = 0; t < tracks.length; t++) {
      let own = 0.0;
      let overheard = 0.0;
      for (let b = 0; b < nBins; b++) {
        let expected = 0.0;
        for (let k = 0; k < tracks.length; k++) {
          // Uncorrelated voices add in power, fixing underestimated bleed in 3–4+ host rooms.
          if (bleed[t][k]) expected += bleed[t][k][b] * tail[k][b];
        }
        overheard += expected;
        own += Math.max(0.0, power[t][b] - XT_OWN_FACTOR * expected);
      }
      const ownDb = 10.0 * Math.log10((own + 1e-20) / (overheard + 1e-20));
      gains[t][block] = depthDb * (clamp((ownDb - XT_OPEN_FROM_DB) / XT_OPEN_RANGE_DB, 0.0, 1.0) - 1.0);
    }
  };
  if (cached) {
    const pBlock = new Array(tracks.length);
    const tBlock = new Array(tracks.length);
    for (let block = 0; block < nBlocks; block++) {
      for (let t = 0; t < tracks.length; t++) {
        pBlock[t] = cached.powers[t][block];
        tBlock[t] = cached.tails[t][block];
      }
      scoreBlock(block, pBlock, tBlock);
    }
  } else {
    xtSpectra(tracks, sr, 0, nBlocks, scoreBlock);
  }

  for (const target of gains) {
    // A voice lasts: one block that stands out alone is a click or a peak of the bleed.
    const lasting = new Float32Array(nBlocks);
    for (let i = 0; i < nBlocks; i++) {
      lasting[i] = Math.min(target[Math.max(0, i - 1)], target[i], target[Math.min(nBlocks - 1, i + 1)]);
    }
    // Open ahead of the first syllable and stay open through the pauses inside a phrase.
    const held = new Float32Array(nBlocks);
    for (let i = 0; i < nBlocks; i++) {
      let top = -depthDb;
      const end = Math.min(nBlocks - 1, i + XT_LOOKAHEAD_BLOCKS);
      for (let j = Math.max(0, i - XT_HOLD_BLOCKS); j <= end; j++) top = Math.max(top, lasting[j]);
      held[i] = top;
    }
    for (let i = 1; i < nBlocks; i++) held[i] = Math.max(held[i], held[i - 1] - depthDb / XT_CLOSE_BLOCKS);
    for (let i = nBlocks - 2; i >= 0; i--) held[i] = Math.max(held[i], held[i + 1] - depthDb / XT_OPEN_BLOCKS);
    target.set(held);
  }
  return { gains, hop };
}

// The loudness mastering expects, so that every speaker arrives at the same one.
const MIX_SPEAKER_LUFS = -17.0;
const MIX_MAX_MATCH_DB = 12.0;

// If the preferred reference would leave one voice outside the correction
// range, move it just enough to use the available gain on both sides.
function reachableTarget(preferred, quiet, loud, limit) {
  const radius = Math.max(limit, (loud - quiet) / 2);
  return clamp(preferred, loud - radius, quiet + radius);
}

// A mic that contains only steady room tone must not pull down the
// reference for every speaker or get a 12 dB boost of its own.
function hasSpeechDynamics(audio, sr) {
  const hop = Math.round(0.1 * sr);
  const levels = blockRms(audio, hop);
  if (levels.length < 5) return true;
  const floor = percentile(levels, 20);
  if (percentile(levels, 98) > 2 * floor) return true;
  // Allow sparse contributions and sustained voiced sounds.
  let peak = 0;
  for (let i = 1; i < levels.length; i++) if (levels[i] > levels[peak]) peak = i;
  if (levels[peak] > 3 * floor) return true;
  const from = Math.max(0, peak - 1) * hop;
  return containsVoicing(audio.subarray(from, from + 3 * hop), sr);
}

/** Keep the matching gain separate until the sum. No normalized stem copies. */
function matchLevels(tracks, sr, amount) {
  const levels = tracks.map(({ audio }) => {
    const level = measureLoudness(audio, sr, false).lufsDualMono;
    return Number.isFinite(level) && hasSpeechDynamics(audio, sr) ? level : null;
  });
  const voices = levels.filter(Number.isFinite);
  const target = voices.length > 1
    ? reachableTarget(MIX_SPEAKER_LUFS, Math.min(...voices), Math.max(...voices), MIX_MAX_MATCH_DB)
    : MIX_SPEAKER_LUFS;
  return tracks.map((track, i) => {
    const matchDb = levels[i] === null ? 0 : amount * clamp(target - levels[i], -MIX_MAX_MATCH_DB, MIX_MAX_MATCH_DB);
    return { ...track, gain: dbToLin(matchDb), matchDb };
  });
}

/** Sum with double precision and a fixed scratch buffer, shared by the dry
 * reference, stage previews and the final automix. */
export function sumTracksMono(tracks, hop = 0) {
  const maxLen = tracks.reduce((n, t) => Math.max(n, t.audio.length), 0);
  if (tracks.length === 1 && (tracks[0].gain === undefined || tracks[0].gain === 1) && !tracks[0].envelope && !hop) {
    return tracks[0].audio.slice();
  }
  const out = new Float32Array(maxLen);
  const acc = new Float64Array(Math.min(65536, maxLen));
  for (let start = 0; start < maxLen; start += acc.length) {
    acc.fill(0);
    const n = Math.min(maxLen - start, acc.length);
    for (const { audio, gain = 1, envelope } of tracks) {
      const end = Math.min(n, audio.length - start);
      if (!envelope || !envelope.length) {
        for (let i = 0; i < end; i++) acc[i] += audio[start + i] * gain;
      } else if (envelope.length === 1) {
        const g = gain * envelope[0];
        for (let i = 0; i < end; i++) acc[i] += audio[start + i] * g;
      } else {
        for (let i = 0; i < end; i++) {
          const pos = clamp((start + i) / hop - 0.5, 0, envelope.length - 1);
          const k = Math.min(envelope.length - 2, Math.floor(pos));
          const g = envelope[k] + (envelope[k + 1] - envelope[k]) * (pos - k);
          acc[i] += audio[start + i] * gain * g;
        }
      }
    }
    out.set(acc.subarray(0, n), start);
  }
  return out;
}

// Dugan-style constant-power gain sharing during simultaneous multi-talker overlaps:
// scales all open mics by sqrt(maxP / sumP) so single talkers remain at 0 dB, relative
// interjection balance is preserved, and 2–4 simultaneous voices never spike +3..+6 dB.
const DUGAN_HOP_S = 0.01;
const DUGAN_MAX_CUT_LIN = dbToLin(-6.0);

function duganOverlapGain(tracks, sr, hop, nBlocks, amount) {
  if (tracks.length < 2 || nBlocks < 2 || amount <= 0) return null;
  const levels = tracks.map((t) => {
    const r = blockRms(t.audio, hop);
    const out = new Float32Array(nBlocks);
    const g = t.gain ?? 1.0;
    const env = t.envelope;
    const nCopy = Math.min(nBlocks, r.length);
    for (let i = 0; i < nCopy; i++) {
      let e = g;
      if (env && env.length > 0) {
        const idx = Math.min(env.length - 1, Math.round((i * hop) / (t.envHop || hop)));
        e *= env[idx];
      }
      out[i] = r[i] * e;
    }
    return out;
  });

  // Noise-floor guard: only count mics that are genuinely active relative to program level.
  let maxTrack = 0.0;
  for (const lv of levels) {
    const p95 = percentile(lv, 95.0);
    if (p95 > maxTrack) maxTrack = p95;
  }
  const activeGate = Math.max(1e-5, maxTrack * dbToLin(-30.0));
  const target = new Float32Array(nBlocks).fill(1.0);
  let touched = false;
  for (let i = 0; i < nBlocks; i++) {
    let maxP = 0.0;
    let sumP = 0.0;
    let activeCount = 0;
    for (let t = 0; t < tracks.length; t++) {
      const v = levels[t][i];
      if (v < activeGate) continue;
      const p = v * v;
      sumP += p;
      if (p > maxP) maxP = p;
      activeCount++;
    }
    if (activeCount >= 2 && sumP > 0.0) {
      const share = Math.max(DUGAN_MAX_CUT_LIN, Math.sqrt(maxP / sumP));
      target[i] = 1.0 + amount * (share - 1.0);
      if (target[i] < 0.995) touched = true;
    }
  }
  if (!touched) return null;
  const hopS = hop / sr;
  return smoothGain(target, 0.015 / hopS, 0.120 / hopS);
}

export function mixdownSession(session, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  if (!session?.tracks || session.tracks.length === 0) {
    throw new Error('mixdown requires at least one track');
  }

  ctx.checkAbort?.();
  const amount = Math.min(1, stageStrength(c, 'mixdown') / DEFAULT_CONFIG.strength);
  const match = amount > 0 && session.tracks.length > 1;
  const tracks = match ? matchLevels(session.tracks, c.sr, amount) : session.tracks.map((t) => ({ ...t, matchDb: 0.0 }));
  const levelLog = match ? `, level ${tracks.map((t) => `${t.name} ${fmtSigned(t.matchDb, 1)} dB`).join(', ')}` : '';
  const levelMatchDb = tracks.map((t) => t.matchDb);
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
        tracks: [{ name: t.name, audio: t.audio }],
        log: `mixdown: 1 track${levelLog}`,
        metrics: { inputTracks: 1, peakDbfs: linToDb(peak + 1e-12), scaledDb: 0, levelMatchDb },
      };
    }
    const res = applyHeadroom(t.audio, t.name, c.sr);
    ctx.onProgress?.(1);
    return {
      tracks: [{ name: t.name, audio: res.audio }],
      log: res.log + levelLog,
      metrics: { inputTracks: 1, peakDbfs: res.peakDbfs, truePeakDb: res.truePeakDb, scaledDb: res.scaledDb, levelMatchDb },
    };
  }

  const depthDb = match ? crosstalkDepthDb(c) : 0;
  const crosstalk = crosstalkGains(tracks, c.sr, depthDb);
  const closedShare = [];
  if (crosstalk) {
    for (const [i, gains] of crosstalk.gains.entries()) {
      const envelope = gains.map(dbToLin);
      tracks[i].envelope = envelope;
      tracks[i].envHop = crosstalk.hop;
      closedShare.push(envelope.reduce((n, g) => n + (g < 0.9), 0) / envelope.length);
    }
  }
  const mixHop = crosstalk ? crosstalk.hop : Math.max(1, Math.round(DUGAN_HOP_S * c.sr));
  const maxLen = tracks.reduce((n, t) => Math.max(n, t.audio.length), 0);
  const nBlocks = Math.floor(maxLen / mixHop);
  const duganEnv = match ? duganOverlapGain(tracks, c.sr, mixHop, nBlocks, amount) : null;
  let duganMinDb = 0.0;
  if (duganEnv) {
    let minG = 1.0;
    for (let i = 0; i < duganEnv.length; i++) if (duganEnv[i] < minG) minG = duganEnv[i];
    duganMinDb = linToDb(minG);
    for (const t of tracks) {
      if (t.envelope) {
        const len = Math.min(t.envelope.length, duganEnv.length);
        for (let i = 0; i < len; i++) t.envelope[i] *= duganEnv[i];
      } else {
        t.envelope = duganEnv;
      }
    }
  }
  const mix = sumTracksMono(tracks, mixHop);
  const crosstalkLog = crosstalk
    ? `, idle microphones down by up to ${depthDb.toFixed(0)} dB (${tracks.map((t, i) => `${t.name} ${Math.round(100 * closedShare[i])}%`).join(', ')} of the time)`
    : '';
  const duganLog = duganEnv ? `, overlap automix down to ${duganMinDb.toFixed(1)} dB` : '';
  const crosstalkMetrics = { depthDb: crosstalk ? depthDb : 0, closedShare, duganMinDb };

  if (c.master) {
    let peak = 0.0;
    for (let i = 0; i < mix.length; i++) peak = Math.max(peak, Math.abs(mix[i]));
    ctx.onProgress?.(1);
    return {
      tracks: [{ name: 'mix', audio: mix }],
      log: `mixdown: summed ${tracks.length} tracks to mono${levelLog}${crosstalkLog}${duganLog}`,
      metrics: { inputTracks: tracks.length, peakDbfs: linToDb(peak + 1e-12), scaledDb: 0, crosstalk: crosstalkMetrics, levelMatchDb },
    };
  }

  const res = applyHeadroom(mix, 'mix', c.sr);
  ctx.onProgress?.(1);
  return {
    tracks: [{ name: 'mix', audio: res.audio }],
    log: `mixdown: summed ${tracks.length} tracks${levelLog}${crosstalkLog}${duganLog} — ${res.log}`,
    metrics: { inputTracks: tracks.length, peakDbfs: res.peakDbfs, truePeakDb: res.truePeakDb, scaledDb: res.scaledDb, crosstalk: crosstalkMetrics, levelMatchDb },
  };
}

// ---------------------------------------------------------------------------
// 9. Pause tightening
// ---------------------------------------------------------------------------

const SIL_BLOCK_S = 0.010;
const TIGHTEN_XFADE_S = 0.03;
const TIGHTEN_XFADE_MAX_S = 0.045;
const TIGHTEN_BREATH_SEARCH_S = 0.14;
// Kept around every sound whatever the settings say: a word dies away under the threshold
// for a moment, and the next one begins there.
const TIGHTEN_KEEP_AFTER_S = 0.15;
const TIGHTEN_KEEP_BEFORE_S = 0.1;
// One period of 50 Hz hum: room to find where the background lines up across a cut.
const TIGHTEN_MATCH_S = 0.02;
const TIGHTEN_WORD_REL_DB = -32.0;
const TIGHTEN_MIN_WORD_S = 0.04;

// Shift a pause cut endpoint into the quietest local sub-window inside [loS, hiS]
// so inhales/rustles inside a pause are not sliced in half. Leaves flat silence unchanged.
function quietestEdge(rms, blockS, nominalS, loS, hiS) {
  const n = rms.length;
  const win = 3; // 30 ms energy probe
  const energyAt = (tS) => {
    const c = clamp(Math.floor(tS / blockS + 1e-6), 0, n - 1);
    const a = Math.max(0, c - 1);
    const b = Math.min(n - 1, c + 1);
    let s = 0.0;
    for (let j = a; j <= b; j++) s += rms[j] * rms[j];
    return s / (b - a + 1);
  };
  const nomE = energyAt(nominalS);
  if (nomE <= 1e-12) return nominalS;
  let bestS = nominalS;
  let bestE = nomE;
  const iLo = Math.max(0, Math.ceil(loS / blockS - 1.5));
  const iHi = Math.min(n - win, Math.floor(hiS / blockS - 1.5));
  for (let i = iLo; i <= iHi; i++) {
    let s = 0.0;
    for (let j = 0; j < win; j++) s += rms[i + j] * rms[i + j];
    const e = s / win;
    if (e < bestE) {
      bestE = e;
      bestS = (i + 1.5) * blockS;
    }
  }
  // Only move off the nominal endpoint when the quieter spot is meaningfully quieter (>3 dB).
  return bestE < nomE * 0.5 ? bestS : nominalS;
}

function findPauseCuts(speech, blockS, totalS, { maxPauseS, targetPauseS, leadTrailS, gap, outer }, rms = null) {
  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < speech.length; i++) {
    if (speech[i]) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }
  if (firstIdx === -1) return [];

  // The overlap itself removes one extra fade length from the timeline.
  const effTarget = Math.min(targetPauseS, maxPauseS) + TIGHTEN_XFADE_S;
  // The crossfade and the search for a matching spot use up audio on the far side of these.
  const after = Math.max(effTarget * 0.5, TIGHTEN_KEEP_AFTER_S + TIGHTEN_XFADE_S);
  const before = Math.max(effTarget * 0.5, TIGHTEN_KEEP_BEFORE_S + TIGHTEN_XFADE_S + TIGHTEN_MATCH_S);
  const cuts = [];
  const firstS = firstIdx * blockS;
  const lastS = Math.min(totalS, (lastIdx + 1) * blockS);
  const lead = Math.max(leadTrailS, TIGHTEN_KEEP_BEFORE_S);
  const trail = Math.max(leadTrailS, TIGHTEN_KEEP_AFTER_S);

  if (firstS > lead) {
    cuts.push([0.0, (firstS - lead) * outer]);
  }
  if (totalS - lastS > trail) {
    cuts.push([totalS - (totalS - lastS - trail) * outer, totalS]);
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
    // A cut shorter than the search for its join is not worth a join.
    const extra = (dur - after - before + TIGHTEN_XFADE_S) * (1 - gap);
    if (dur > maxPauseS && dur - after - before - extra > TIGHTEN_MATCH_S) {
      let c0 = startS + after + extra / 2;
      let c1 = startS + dur - before - extra / 2;
      if (rms) {
        // Shift endpoints into the quietest local sub-window while keeping safety margins and minimum cut length.
        const minC0 = startS + TIGHTEN_KEEP_AFTER_S + TIGHTEN_XFADE_S;
        const maxC1 = startS + dur - TIGHTEN_KEEP_BEFORE_S - TIGHTEN_XFADE_S - TIGHTEN_MATCH_S;
        const q0 = quietestEdge(rms, blockS, c0, Math.max(minC0, c0 - TIGHTEN_BREATH_SEARCH_S), Math.min(c1 - TIGHTEN_MATCH_S, c0 + TIGHTEN_BREATH_SEARCH_S));
        const q1 = quietestEdge(rms, blockS, c1, Math.max(q0 + TIGHTEN_MATCH_S, c1 - TIGHTEN_BREATH_SEARCH_S), Math.min(maxC1, c1 + TIGHTEN_BREATH_SEARCH_S));
        c0 = q0;
        c1 = q1;
      }
      cuts.push([c0, c1]);
    }
  }
  return mergeIntervals(cuts);
}

/**
 * Where to pick the sound up again after a cut from `start` to `end`: within 10 ms of `end`,
 * the spot whose next `n` samples look most like the `n` before `start`. `match` is how alike
 * they are, 0 to 1: a background that hums would beat in a crossfade at any other spot.
 */
function tightenResume(audio, start, end, n, search) {
  let before = 1e-20;
  for (let i = start - n; i < start; i++) before += audio[i] * audio[i];
  let best = end;
  let match = 0.0;
  if (before <= 1e-18) return { resume: best, match };
  // Test the requested duration first and break ties in favour of proximity.
  for (let j = 0; j <= search; j++) {
    const at = end + (j % 2 ? -(j + 1) / 2 : j / 2);
    if (at < 0 || at + n > audio.length) continue;
    let dot = 0.0;
    let energy = 1e-20;
    for (let i = 0; i < n; i++) {
      const v = audio[at + i];
      dot += audio[start - n + i] * v;
      energy += v * v;
    }
    const r = dot / Math.sqrt(before * energy);
    if (r > match) {
      match = r;
      best = at;
      if (r >= 0.99999) break;
    }
  }
  return { resume: best, match };
}

function proposeCuts(track, c) {
  const sr = c.sr;
  const audio = track.audio;
  const n = audio.length;
  const hop = Math.trunc(SIL_BLOCK_S * sr);
  const rms = blockRms(audio, hop, true);
  // A quiet reply or a breath between two words needs much less energy than
  // the loudest speaker. Compare the speech band as well, so bass rumble
  // does not cover up a quiet word. A single tick is too brief to count.
  if (!n || c.nocut || !stageStrength(c, 'tighten')) return [];
  const speechEnergy = filteredEnergy(butterworthSos(3, [280, Math.min(6800, sr * 0.46)], 'bandpass', sr), audio, hop, true);
  const band = Float32Array.from(speechEnergy, (v, i) => Math.sqrt(v / Math.min(hop, n - i * hop)));
  const limit = (levels, speechRelDb) => speechThreshold(levels, {
    floorPercentile: 5.0, floorFactor: 2.4, minDbfs: -78, speechRelDb,
  });
  // Two passes keep a change of room tone from connecting a desk bump to the
  // next sentence. Find clear words, then test short, quieter islands locally.
  const thresh = limit(rms, -36);
  const bandThresh = limit(band, -36);
  const wordLevel = percentile(rms, 90.0) * dbToLin(TIGHTEN_WORD_REL_DB);
  const wordBlocks = Math.round(TIGHTEN_MIN_WORD_S / SIL_BLOCK_S);
  const speech = new Uint8Array(rms.length);
  const active = (i) => rms[i] >= thresh || (rms[i] >= bandThresh && band[i] >= bandThresh);
  for (let i = 0; i < rms.length; ) {
    if (!active(i)) {
      i++;
      continue;
    }
    let end = i;
    let peak = 0.0;
    while (end < rms.length && active(end)) peak = Math.max(peak, rms[end++]);
    if (end - i >= wordBlocks) {
      // Desk knocks can ring long after a very brief, bass-only attack.
      // Keep vowels and quiet answers, including low voices with harmonics.
      let peakBand = 0, loudBlocks = 0;
      for (let b = i; b < end; b++) {
        peakBand = Math.max(peakBand, band[b]);
        if (rms[b] > 0.5 * peak) loudBlocks++;
      }
      const impact = peakBand < 0.24 * peak && loudBlocks < 9 && end - i < 100;
      if (!impact && (peak >= wordLevel || containsVoicing(audio.subarray(i * hop, end * hop), sr))) speech.fill(1, i, end);
    }
    i = end;
  }

  const soft = limit(rms, -48);
  const softBand = limit(band, -48);
  const frame = new Float32Array(240);
  for (let i = 0; i < rms.length; i += 3) {
    if (speech[i] || (rms[i] < soft && band[i] < softBand)) continue;
    // A resonating table or mains fundamental is periodic too. Look for
    // harmonics in the speech band before protecting a low-level sound.
    if (band[i] < 0.18 * rms[i] || voicePeriodicity(audio, i * hop, frame, sr) < 0.15) continue;
    const from = Math.max(0, i - 4), to = Math.min(rms.length, i + 5);
    if (containsVoicing(audio.subarray(from * hop, to * hop), sr)) speech.fill(1, from, to);
  }

  return findPauseCuts(speech, hop / sr, n / sr, {
    maxPauseS: effMaxPause(c),
    targetPauseS: effTargetPause(c),
    leadTrailS: c.leadTrailS,
    ...pauseAmounts(c),
  }, rms);
}

export function tightenTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  return applyCuts(track.audio, c, proposeCuts(track, c), ctx);
}

/** When Studio is selected, check the exact spans about to disappear.
 * The network can veto an edit but cannot create or extend one. */
export async function tightenWithSpeechCheck(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const pauses = proposeCuts(track, c);
  if (!pauses.length || !c.denoise || c.denoiseEngine !== 'studio' || !stageStrength(c, 'denoise')) {
    return applyCuts(track.audio, c, pauses, ctx);
  }
  let scores;
  try {
    const { speechScores } = await import('./speech-guard.js');
    scores = await speechScores(track.audio, c.sr, pauses, ctx);
  } catch (error) {
    if (error?.__podcareAbort) throw error;
    ctx.onStatus?.('');
    const result = applyCuts(track.audio, c, pauses, ctx);
    result.metrics.speechCheckUnavailable = true;
    return result;
  }
  const safe = pauses.filter(([start, end]) => {
    let active = 0;
    const hi = Math.min(scores.length, Math.ceil(100 * (end + TIGHTEN_XFADE_S)));
    for (let b = Math.max(0, Math.floor(100 * (start - TIGHTEN_XFADE_S))); b < hi; b++) {
      active = scores[b] >= 0.25 ? active + 1 : 0;
      if (active >= 5) return false;
    }
    return true;
  });
  const result = applyCuts(track.audio, c, safe, ctx);
  result.metrics.protectedPauses = pauses.length - safe.length;
  result.log += ` · checked ${pauses.length} possible cuts for speech, kept ${pauses.length - safe.length}`;
  return result;
}

function applyCuts(audio, c, pauses, ctx) {
  const n = audio.length, sr = c.sr;
  const maxPauseS = effMaxPause(c);
  if (pauses.length === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `tighten: no pauses longer than ${maxPauseS.toFixed(2)} s to shorten`,
      metrics: { cutS: 0, pauseCount: 0, cuts: [] },
    };
  }

  ctx.checkAbort?.();
  const xfBase = Math.round(TIGHTEN_XFADE_S * sr);
  const xfMax = Math.round(TIGHTEN_XFADE_MAX_S * sr);
  const matchSearch = Math.round(TIGHTEN_MATCH_S * sr);
  const out = new Float32Array(n);
  // `shift`: how much earlier everything after the cut plays, crossfade overlap included.
  const cuts = [];
  let kept = 0;
  let pos = 0;
  for (const [startS, endS] of pauses) {
    const start = Math.round(startS * sr);
    const end = Math.min(n, Math.round(endS * sr));
    if (start === 0 || end === n) {
      out.set(audio.subarray(kept, start), pos);
      pos += start - kept;
      cuts.push({ start: start / sr, end: end / sr, shift: (end - start) / sr });
      kept = end;
      continue;
    }
    // Widen crossfade smoothly up to 45 ms when quiet cut margin permits, keeping total cut length exact.
    const extra = xfMax - xfBase;
    const halfExtra = extra >> 1;
    const canWiden =
      end - start >= extra + matchSearch &&
      start - kept >= xfMax &&
      end + xfMax <= n &&
      start + halfExtra <= end - halfExtra;
    const xf = canWiden ? xfMax : xfBase;
    const startUse = canWiden ? start + halfExtra : start;
    const endUse = canWiden ? end - (extra - halfExtra) : end;
    out.set(audio.subarray(kept, startUse), pos);
    pos += startUse - kept;
    const { resume, match } = tightenResume(audio, startUse, endUse, xf, matchSearch);
    for (let i = 0; i < xf; i++) {
      const angle = ((i + 0.5) / xf) * Math.PI * 0.5;
      const a = Math.cos(angle);
      const b = Math.sin(angle);
      // Equal power for noise, equal amplitude for a hum that lines up, and in between.
      out[pos - xf + i] = (a * out[pos - xf + i] + b * audio[resume + i]) / Math.sqrt(1.0 + 2.0 * match * a * b);
    }
    const middle = Math.floor(xf / 2);
    cuts.push({ start: (startUse - middle) / sr, end: (resume + xf - middle) / sr, shift: (resume - startUse + xf) / sr });
    kept = resume + xf;
  }
  out.set(audio.subarray(kept), pos);
  pos += n - kept;

  let cutS = 0.0;
  for (const cut of cuts) cutS += cut.shift;
  ctx.onProgress?.(1);
  return {
    audio: out.slice(0, pos),
    log: `tighten: removing ${cutS.toFixed(1)} s of dead air across ${cuts.length} pauses`,
    metrics: { cutS, pauseCount: cuts.length, cuts },
  };
}

// ---------------------------------------------------------------------------
// 10. Segment loudness leveler
// ---------------------------------------------------------------------------

const LVL_BLOCK_S = 0.1;
const LVL_WINDOW_S = 3.0;
const LVL_MIN_SPEECH_BLOCKS = 20;
const LVL_MIN_WINDOW_BLOCKS = 3;
const LVL_SMOOTH_S = 0.5;
const LVL_NEAR_S = 1.0;
const LVL_SAME_SPEAKER_DB = 3.0;
const LVL_SNR_FULL_BOOST_DB = 36.0;
const LVL_SNR_ZERO_BOOST_DB = 18.0;

function levelerWindowS(cfg) {
  const v = cfg?.stageOverrides?.leveler?.windowS;
  return Number.isFinite(v) ? clamp(Number(v), 1.0, 6.0) : LVL_WINDOW_S;
}

export function levelerTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const maxDb = levelerRangeDb(c);
  const windowS = levelerWindowS(c);
  const hop = Math.trunc(LVL_BLOCK_S * sr);

  if (stageStrength(c, 'leveler') <= 0.0 || maxDb <= 0.0 || hop <= 0 || audio.length < hop * (LVL_MIN_SPEECH_BLOCKS + 1)) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — too short or range 0, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0, windowS },
    };
  }

  const energiesByHop = filteredEnergy(kWeighting(sr), audio, hop);
  const rms = Float32Array.from(energiesByHop, e => Math.sqrt(e / hop));
  const n = rms.length;
  if (n < LVL_MIN_SPEECH_BLOCKS) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — too few blocks, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0, windowS },
    };
  }

  const floorDb = linToDb(Math.max(1e-10, percentile(rms, 10.0)));
  const thresh = foregroundThreshold(rms);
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
      metrics: { skipped: true, minDb: 0, maxDb: 0, windowS },
    };
  }

  ctx.checkAbort?.();
  // Level of the speech in the second around each block, NaN where there is too little of it.
  const near = Math.trunc(LVL_NEAR_S / LVL_BLOCK_S) >> 1;
  const counts = new Float64Array(n + 1);
  const energies = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    counts[i + 1] = counts[i] + speech[i];
    energies[i + 1] = energies[i] + (speech[i] ? rms[i] * rms[i] : 0.0);
  }
  const nearDb = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - near);
    const to = Math.min(n, i + near + 1);
    const count = counts[to] - counts[from];
    nearDb[i] = count < LVL_MIN_WINDOW_BLOCKS
      ? NaN
      : 10.0 * Math.log10(Math.max(1e-20, (energies[to] - energies[from]) / count));
  }
  // Loudness around each block: the mean of those levels within windowS on either side, counting
  // the ones near the block's own level: fully within 3 dB, which is one speaker's emphasis,
  // and not at all beyond 6 dB, which is someone else. So the level steps with the speaker
  // instead of sliding. A pause has no level of its own and takes what surrounds it.
  const reach = Math.max(1, Math.trunc(windowS / LVL_BLOCK_S));
  const distance = Float64Array.from({ length: reach + 1 }, (_, j) => 0.5 + 0.5 * Math.cos(Math.PI * j / reach));
  const around = new Float64Array(n).fill(NaN);
  const speechDb = [];
  for (let i = 0; i < n; i++) {
    let sum = 0.0;
    let weights = 0.0;
    const end = Math.min(n - 1, i + reach);
    for (let j = Math.max(0, i - reach); j <= end; j++) {
      if (Number.isNaN(nearDb[j])) continue;
      const apart = Number.isNaN(nearDb[i]) ? 0.0 : Math.abs(nearDb[j] - nearDb[i]);
      const w = distance[Math.abs(j - i)] * clamp(2.0 - apart / LVL_SAME_SPEAKER_DB, 0.0, 1.0);
      sum += w * nearDb[j];
      weights += w;
    }
    if (weights > 0.0) {
      around[i] = sum / weights;
      if (speech[i]) speechDb.push(around[i]);
    }
  }
  if (speechDb.length < LVL_MIN_SPEECH_BLOCKS) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — not enough speech, holding`,
      metrics: { skipped: true, minDb: 0, maxDb: 0, windowS },
    };
  }

  const speechDbArr = Float64Array.from(speechDb);
  const quiet = percentile(speechDbArr, 10);
  const loud = percentile(speechDbArr, 90);
  const spreadDb = loud - quiet;
  // In a quiet, dry take preserve natural emphasis and acting. Only a
  // substantial imbalance warrants gain riding there.
  const tolerance = track.clear ? 9 : 2;
  if (spreadDb <= tolerance || !stageStrength(c, 'leveler')) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — keeping speech dynamics (${spreadDb.toFixed(1)} dB spread)`,
      metrics: { skipped: true, spreadDb, minDb: 0, maxDb: 0, windowS },
    };
  }

  // Fade in over the first 2 dB of audible imbalance. Two voices with
  // the same RMS can still differ by 4 LU purely because of timbre.
  // Put the extra range to work only for a substantial speaker mismatch.
  // Leave the smaller changes inside a natural phrase alone.
  const s = stageStrength(c, 'leveler');
  const amount = s + (correctionAmount(s) - s) * clamp((spreadDb - 6) / 6, 0, 1);
  const ride = amount * Math.min(1, (spreadDb - tolerance) / (track.clear ? 4 : 2));
  const target = reachableTarget(percentile(speechDbArr, 50), quiet, loud, maxDb / ride);
  // Long silences have no level of their own: the gain crosses them in a straight line, so the
  // background neither jumps nor swells there. Noise-floor-aware positive boost ceiling
  // prevents raising noisy room floors by +8 dB while keeping full boost on clean quiet voices
  // (and continuous gap-free recordings where percentile(rms, 10) is speech, not silence).
  const hasQuietFloor = quiet - floorDb >= 3.0;
  const rawDb = new Float64Array(n);
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(around[i])) continue;
    const maxBoostDb = hasQuietFloor
      ? maxDb * clamp((around[i] - floorDb - LVL_SNR_ZERO_BOOST_DB) / (LVL_SNR_FULL_BOOST_DB - LVL_SNR_ZERO_BOOST_DB), 0.0, 1.0)
      : maxDb;
    rawDb[i] = clamp((target - around[i]) * ride, -maxDb, maxBoostDb);
    for (let j = last + 1; j < i; j++) {
      rawDb[j] = last < 0 ? rawDb[i] : rawDb[last] + ((rawDb[i] - rawDb[last]) * (j - last)) / (i - last);
    }
    last = i;
  }
  for (let j = last + 1; j < n; j++) rawDb[j] = rawDb[last];

  // Raised-cosine / Hann kernel smoothing (C1-smooth gain transitions across speaker changes).
  const ramp = Math.max(1, Math.trunc(LVL_SMOOTH_S / LVL_BLOCK_S) >> 1);
  const kernel = Float64Array.from({ length: ramp + 1 }, (_, d) => 0.5 + 0.5 * Math.cos((Math.PI * d) / (ramp + 1)));
  const gains = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0.0;
    let wSum = 0.0;
    const lo = Math.max(0, i - ramp);
    const hi = Math.min(n - 1, i + ramp);
    for (let j = lo; j <= hi; j++) {
      const w = kernel[Math.abs(j - i)];
      sum += w * rawDb[j];
      wSum += w;
    }
    gains[i] = dbToLin(wSum > 0.0 ? sum / wSum : rawDb[i]);
  }
  const out = gainToSamples(gains, hop, audio.length);
  for (let i = 0; i < audio.length; i++) out[i] *= audio[i];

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
    log: `leveler: ${track.name} — ride ${fmtSigned(minDbOut, 1)}..${fmtSigned(maxDbOut, 1)} dB to balance speech`,
    metrics: { skipped: false, spreadDb, minDb: minDbOut, maxDb: maxDbOut, ride, windowS },
  };
}
