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
  deessThresholdDb,
  deessMaxDb,
  resonanceMarginDb,
  resonanceMaxCutDb,
  clarityAmountDb,
  gateDepthDb,
  breathDepthDb,
  effMaxPause,
  effTargetPause,
  levelerRangeDb,
  crosstalkDepthDb,
  blockRms,
  percentile,
  smoothGain,
  gainToSamples,
  speechThreshold,
  mergeIntervals,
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
  100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000,
  10000, 12500,
]);

const TB_ANCHOR_LO_HZ = 400.0;
const TB_ANCHOR_HI_HZ = 1500.0;

// Voices differ from each other by more than most recordings are off, so a
// band is corrected only when its level (dB against 400 to 1500 Hz) leaves
// the range that natural close-mic voices cover: name, filter, f0, Q, band
// edges, lowest and highest natural level.
const TB_BANDS = [
  ['body', 'lowshelf', 250.0, null, 100.0, 320.0, -4.5, 13.5],
  ['presence', 'peak', 3000.0, 0.9, 2200.0, 4500.0, -20.5, -5.5],
  ['air', 'highshelf', 7000.0, null, 6000.0, 13000.0, -29.0, -12.5],
];

const TB_MAX_BOOST_DB = 3.0;
const TB_MAX_CUT_DB = 6.0;
const TB_MIN_APPLY_DB = 0.3;
const TB_MIN_SPEECH_S = 1.0;
const TB_DEAD_BAND_DB = 35.0;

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

function tbTonalCorrection(measDb, fraction) {
  const anchor = tbBandMean(measDb, TB_ANCHOR_LO_HZ, TB_ANCHOR_HI_HZ, TB_GRID.length - 1);
  // A band above the source's bandwidth (a phone call, a low-rate codec) holds nothing to correct.
  let lastLive = -1;
  for (let i = 0; i < TB_GRID.length; i++) {
    if (measDb[i] - anchor > -TB_DEAD_BAND_DB) lastLive = i;
  }
  const specs = [];
  for (const [name, kind, f0, q, lo, hi, natLo, natHi] of TB_BANDS) {
    const mean = tbBandMean(measDb, lo, hi, lastLive);
    if (mean === null) continue;
    const level = mean - anchor;
    const off = level < natLo ? natLo - level : level > natHi ? natHi - level : 0.0;
    const g = clamp(off * fraction, -TB_MAX_CUT_DB, TB_MAX_BOOST_DB);
    specs.push({ name, kind, f0, q, gainDb: g });
  }
  return specs;
}

// Average power spectrum of the stretches with speech, or null when there is too little.
function speechLtas(audio, sr, ctx, minSpeechS) {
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
  const minSpeechSamples = Math.trunc(minSpeechS * sr);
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

  const scale = 1.0 / Math.max(1, activeIndices.length);
  for (let b = 0; b < nBins; b++) powerSum[b] *= scale;
  return { power: powerSum, binHz: sr / nperseg };
}

// Third-octave band levels: single bins would follow the pitch harmonics.
function tbBandLevels({ power, binHz }) {
  const sixth = Math.pow(2.0, 1.0 / 6.0);
  const measDb = new Float64Array(TB_GRID.length);
  for (let i = 0; i < TB_GRID.length; i++) {
    const b0 = Math.ceil(TB_GRID[i] / sixth / binHz);
    const b1 = Math.min(power.length, Math.ceil((TB_GRID[i] * sixth) / binHz));
    let sum = 0.0;
    for (let b = b0; b < b1; b++) sum += power[b];
    measDb[i] = 10.0 * Math.log10(sum / Math.max(1, b1 - b0) + 1e-20);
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

  const ltas = speechLtas(track.audio, sr, ctx, TB_MIN_SPEECH_S);
  if (ltas === null) {
    ctx.onProgress?.(1);
    return {
      audio: track.audio,
      log: `tonebalance: ${track.name} — not enough speech to measure, leaving as-is`,
      metrics: { applied: [], frac },
    };
  }

  const specs = tbTonalCorrection(tbBandLevels(ltas), frac);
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

const DC_HP_HZ = 2000.0;
const DC_BLOCK = 64;
const DC_GUARD_BLOCKS = 6;
const DC_SIDE_BLOCKS = 15;
const DC_MAX_SKIRT_BLOCKS = 3;
const DC_CONTEXT_BLOCKS = 40;
const DC_LONE_MULT = 30.0;
const DC_PAD = 512;
// Mean square of a block that nobody hears (-75 dBFS).
const DC_AUDIBLE = Math.pow(10.0, -7.5);

export function declickTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const crest = declickCrest(c);
  const nBlocks = Math.floor(audio.length / DC_BLOCK);
  const reach = DC_GUARD_BLOCKS + DC_SIDE_BLOCKS;
  if (nBlocks <= 2 * reach || DC_HP_HZ >= sr * 0.45) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `declick: ${track.name} — too short, leaving as-is`,
      metrics: { removedClicks: 0 },
    };
  }

  // A click is a burst of treble a few ms long. Voice treble comes in pitch
  // pulses and consonants, so a click has to tower over the loudest block on
  // both sides. The release of a T, K or P does that too, with only its faint
  // hiss after it, so a burst that is louder than the sound around it has to
  // tower far higher than one that rides on a vowel.
  const sos = butterworthSos(4, DC_HP_HZ, 'highpass', sr);
  const energy = blockRms(sosfilt(sos, audio), DC_BLOCK);
  for (let k = 0; k < nBlocks; k++) energy[k] *= energy[k];
  const loud = new Float64Array(nBlocks + 1);
  const full = blockRms(audio, DC_BLOCK);
  for (let k = 0; k < nBlocks; k++) loud[k + 1] = loud[k] + full[k] * full[k];
  const context = (from, to) =>
    loud[Math.min(nBlocks, Math.max(0, to))] - loud[Math.min(nBlocks, Math.max(0, from))] + 1e-12;
  ctx.onProgress?.(0.5);
  ctx.checkAbort?.();

  const sideMax = (from, to) => {
    let m = 0.0;
    for (let j = Math.max(0, from); j < Math.min(nBlocks, to); j++) {
      if (energy[j] > m) m = energy[j];
    }
    return m;
  };

  let out = null;
  let count = 0;
  for (let k = 0; k < nBlocks; k++) {
    if (energy[k] < DC_AUDIBLE) continue;
    const ref = Math.max(
      sideMax(k - reach, k - DC_GUARD_BLOCKS + 1),
      sideMax(k + DC_GUARD_BLOCKS, k + reach + 1)
    );
    if (energy[k] <= crest * ref) continue;
    const around = Math.min(
      context(k - DC_GUARD_BLOCKS - DC_CONTEXT_BLOCKS, k - DC_GUARD_BLOCKS),
      context(k + DC_GUARD_BLOCKS + 1, k + DC_GUARD_BLOCKS + 1 + DC_CONTEXT_BLOCKS)
    );
    if (around < energy[k] * DC_CONTEXT_BLOCKS && energy[k] <= crest * DC_LONE_MULT * ref) continue;

    // The whole click: its skirts on both sides, down to the surrounding level.
    let k0 = k;
    let k1 = k;
    while (k - k0 < DC_MAX_SKIRT_BLOCKS && k0 > 0 && energy[k0 - 1] > ref) k0--;
    while (k1 - k < DC_MAX_SKIRT_BLOCKS && k1 < nBlocks - 1 && energy[k1 + 1] > ref) k1++;

    const start = Math.max(0, (k0 - 1) * DC_BLOCK - DC_PAD);
    const end = Math.min(audio.length, (k1 + 2) * DC_BLOCK + DC_PAD);
    if (out === null) out = Float32Array.from(audio);
    const seg = out.subarray(start, end);
    const treble = sosfiltfilt(sos, seg);
    const gains = new Float32Array(Math.ceil(seg.length / DC_BLOCK)).fill(1.0);
    for (let j = k0; j <= k1; j++) {
      gains[Math.floor((j * DC_BLOCK - start) / DC_BLOCK)] = Math.sqrt(Math.min(1.0, ref / energy[j]));
    }
    const env = gainToSamples(gains, DC_BLOCK, seg.length);
    for (let i = 0; i < seg.length; i++) seg[i] -= treble[i] * (1.0 - env[i]);
    count++;
    k = k1 + DC_GUARD_BLOCKS;
  }

  ctx.onProgress?.(1);
  return {
    audio: out ?? audio,
    log: count
      ? `declick: ${track.name} — removed ${count} mouth click(s)`
      : `declick: ${track.name} — no mouth clicks detected`,
    metrics: { removedClicks: count },
  };
}

// ---------------------------------------------------------------------------
// 3. De-esser (deess.py)
// ---------------------------------------------------------------------------

const DEESS_HOP = 128;
const DEESS_VOICE_REL_DB = -25.0;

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

  const bandRms = blockRms(band, DEESS_HOP);
  const fullRms = blockRms(audio, DEESS_HOP);
  // Every S is mostly treble, so that says nothing. An S is too sharp when it
  // is loud against this voice's own level: the loud blocks of the track.
  const loudest = percentile(fullRms, 99.0);
  const voiced = fullRms.filter((v) => v > loudest * dbToLin(DEESS_VOICE_REL_DB));
  const limit = (voiced.length ? percentile(voiced, 90.0) : 0.0) * dbToLin(deessThresholdDb(c));
  const minGain = dbToLin(-maxDb);

  const gains = new Float32Array(bandRms.length);
  let nSib = 0;
  for (let i = 0; i < bandRms.length; i++) {
    if (limit > 0.0 && bandRms[i] > limit) {
      gains[i] = Math.max(minGain, limit / bandRms[i]);
      nSib++;
    } else {
      gains[i] = 1.0;
    }
  }

  if (nSib === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `deess: ${track.name} — no excessive sibilance`,
      metrics: { sibilantBlocks: 0, sibilanceS: 0 },
    };
  }

  const smoothed = smoothGain(gains, 1.0, 11.0);
  const env = gainToSamples(smoothed, DEESS_HOP, audio.length);
  const out = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    out[i] = audio[i] - band[i] * (1.0 - env[i]);
  }
  const sibilanceS = (nSib * DEESS_HOP) / sr;
  ctx.onProgress?.(1);
  return {
    audio: out,
    log: `deess: ${track.name} — tamed ${sibilanceS.toFixed(1)} s of sibilance`,
    metrics: { sibilantBlocks: nSib, sibilanceS },
  };
}

// ---------------------------------------------------------------------------
// 4. Dynamic resonance / harshness suppression (resonance.py)
// ---------------------------------------------------------------------------

const RES_LO_HZ = 800.0;
const RES_HI_HZ = 9000.0;
const RES_MAX_NOTCHES = 4;
const RES_MIN_Q = 4.0;
const RES_MAX_Q = 30.0;
const RES_KEEP_DB = 3.0;
// In a few seconds of speech the words themselves leave narrow peaks.
const RES_MIN_SPEECH_S = 6.0;

// A resonance of the room or the microphone is always there, so it shows in
// the average spectrum as a narrow peak (1/48 octave) above its surroundings
// (the median over an octave). Voices have such peaks too, up to about 8 dB
// in a short recording, so the cut grows from nothing at the margin.
function resFindPeaks({ power, binHz }, margin, maxCut) {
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

  const bLo = Math.ceil(RES_LO_HZ / binHz);
  const bHi = Math.min(n - 1, Math.floor(RES_HI_HZ / binHz));
  const excess = new Float64Array(n);
  for (let b = bLo; b <= bHi; b++) {
    const around = fineDb.subarray(Math.floor(b / Math.SQRT2), Math.min(n, Math.ceil(b * Math.SQRT2) + 1));
    excess[b] = fineDb[b] - percentile(around, 50.0);
  }

  const peaks = [];
  while (peaks.length < RES_MAX_NOTCHES) {
    let best = -1;
    for (let b = bLo; b <= bHi; b++) {
      if (excess[b] > margin && (best < 0 || excess[b] > excess[best])) best = b;
    }
    if (best < 0) break;
    const top = excess[best];
    let lo = best;
    let hi = best;
    while (lo > bLo && excess[lo - 1] > 0.5 * top) lo--;
    while (hi < bHi && excess[hi + 1] > 0.5 * top) hi++;
    peaks.push({
      hz: 0.5 * (lo + hi) * binHz,
      q: clamp((lo + hi) / (2.0 * (hi - lo + 1)), RES_MIN_Q, RES_MAX_Q),
      cutDb: Math.min(maxCut, top - RES_KEEP_DB, 2.0 * (top - margin)),
    });
    // One notch per peak: its skirts are not peaks of their own.
    for (let b = Math.floor(lo / 1.1); b <= Math.min(bHi, Math.ceil(hi * 1.1)); b++) excess[b] = 0.0;
  }
  return peaks;
}

export function resonanceTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const margin = resonanceMarginDb(c);
  const maxCut = resonanceMaxCutDb(c);
  const ltas = maxCut > 0.0 ? speechLtas(track.audio, c.sr, ctx, RES_MIN_SPEECH_S) : null;
  const peaks = ltas ? resFindPeaks(ltas, margin, maxCut) : [];
  ctx.onProgress?.(1);
  if (peaks.length === 0) {
    return {
      audio: track.audio,
      log: `resonance: ${track.name} — no ringing found`,
      metrics: { notches: [] },
    };
  }

  ctx.checkAbort?.();
  const sos = peaks.map((p) => rbjPeaking(p.hz, p.q, -p.cutDb, c.sr));
  const summary = peaks.map((p) => `${Math.round(p.hz)} Hz -${p.cutDb.toFixed(1)} dB`).join(', ');
  return {
    audio: sosfilt(sos, track.audio),
    log: `resonance: ${track.name} — ${summary}`,
    metrics: { notches: peaks.map((p) => ({ hz: p.hz, cutDb: p.cutDb })) },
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
const GATE_LOOKAHEAD_BLOCKS = 6;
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
  // Open ahead of the word, so that a soft first consonant is not cut.
  for (let i = 0; i < gains.length; i++) {
    const end = Math.min(gains.length, i + 1 + GATE_LOOKAHEAD_BLOCKS);
    for (let j = i + 1; j < end; j++) {
      if (gains[j] > gains[i]) gains[i] = gains[j];
    }
  }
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
const BR_MIN_BREATH_S = 0.15;
const BR_MAX_BREATH_S = 0.7;
const BR_VOICED_ZCR = 0.03;
const BR_MAX_REL_DB = -6.0;
const BR_AUDIBLE_FLOOR_MULT = 2.0;
const BR_AUDIBLE_REL_DB = -45.0;
const BR_SPEECH_REL_DB = -25.0;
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
  // On a clean or denoised track the floor is next to nothing, so "audible"
  // and "speech" are also set against the level of the speech.
  const audibleThresh = Math.max(BR_AUDIBLE_FLOOR_MULT * noiseFloor, speechRef * dbToLin(BR_AUDIBLE_REL_DB));
  const speechThresh = Math.max(audibleThresh, speechRef * dbToLin(BR_SPEECH_REL_DB));
  const maxBreathRms = speechRef * dbToLin(BR_MAX_REL_DB);

  // A run of candidates ends at a quiet block or at speech. A breath is set
  // off from the words, so speech right next to the run makes it a consonant.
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
  const duck = dbToLin(-depth);
  let count = 0;

  for (const [i0, i1] of runs) {
    const durS = (i1 - i0) * BR_BLOCK_S;
    if (durS < BR_MIN_BREATH_S || durS > BR_MAX_BREATH_S) continue;

    const guardLo = Math.max(0, i0 - BR_WORD_GUARD_BLOCKS);
    const guardHi = Math.min(nBlocks, i1 + BR_WORD_GUARD_BLOCKS);
    let nearSpeech = false;
    for (let j = guardLo; j < guardHi; j++) {
      if (speechNear[j]) nearSpeech = true;
    }
    if (nearSpeech) continue;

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
  const power = tracks.map(() => new Float32Array(nBins));
  const tail = tracks.map(() => new Float32Array(nBins));
  for (let block = Math.max(0, from - XT_WARMUP_BLOCKS); block < to; block++) {
    const start = Math.round((block + 0.5) * XT_HOP - XT_NFFT / 2) * q;
    for (let t = 0; t < tracks.length; t++) {
      const a = tracks[t].audio;
      for (let j = 0; j < XT_NFFT; j++) {
        const at = start + j * q;
        let sum = 0.0;
        if (at >= 0 && at + q <= a.length) for (let i = 0; i < q; i++) sum += a[at + i];
        frame[j] = sum * win[j];
      }
      const { re, im } = rfft(frame, XT_NFFT);
      for (let k = 0; k < nBins; k++) {
        power[t][k] = re[k] * re[k] + im[k] * im[k];
        tail[t][k] = Math.max(power[t][k], tail[t][k] * XT_TAIL);
      }
    }
    if (block >= from) visit(block, power, tail);
  }
}

/**
 * How microphone k's speaker shows up in each other microphone t: bleed[t][k] is the share of
 * k's power per bin, or null when t does not overhear k. Measured on samples of the session.
 */
function xtBleed(tracks, sr, nBlocks) {
  const nBins = XT_NFFT / 2 + 1;
  const nSamples = Math.min(XT_SAMPLES, Math.floor(nBlocks / XT_SAMPLE_BLOCKS));
  const powers = tracks.map(() => []);
  const tails = tracks.map(() => []);
  for (let s = 0; s < nSamples; s++) {
    const from = Math.floor((s * (nBlocks - XT_SAMPLE_BLOCKS)) / Math.max(1, nSamples - 1));
    xtSpectra(tracks, sr, from, from + XT_SAMPLE_BLOCKS, (block, power, tail) => {
      for (let t = 0; t < tracks.length; t++) {
        powers[t].push(power[t].slice());
        tails[t].push(tail[t].slice());
      }
    });
  }
  const levels = powers.map((frames) => Float32Array.from(frames, (p) => 10.0 * Math.log10(p.reduce((a, b) => a + b, 0) + 1e-20)));
  const active = levels.map((db) => percentile(db, 95.0) + XT_ACTIVE_REL_DB);

  return tracks.map((_, t) => tracks.map((_, k) => {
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
  const bleed = xtBleed(tracks, sr, nBlocks);
  if (bleed.every((row) => row.every((share) => share === null))) return null;

  const nBins = XT_NFFT / 2 + 1;
  const gains = tracks.map(() => new Float32Array(nBlocks));
  xtSpectra(tracks, sr, 0, nBlocks, (block, power, tail) => {
    for (let t = 0; t < tracks.length; t++) {
      let own = 0.0;
      let overheard = 0.0;
      for (let b = 0; b < nBins; b++) {
        let expected = 0.0;
        for (let k = 0; k < tracks.length; k++) {
          if (bleed[t][k]) expected = Math.max(expected, bleed[t][k][b] * tail[k][b]);
        }
        overheard += expected;
        own += Math.max(0.0, power[t][b] - XT_OWN_FACTOR * expected);
      }
      const ownDb = 10.0 * Math.log10((own + 1e-20) / (overheard + 1e-20));
      gains[t][block] = depthDb * (clamp((ownDb - XT_OPEN_FROM_DB) / XT_OPEN_RANGE_DB, 0.0, 1.0) - 1.0);
    }
  });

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
  const depthDb = crosstalkDepthDb(c);
  const crosstalk = crosstalkGains(tracks, c.sr, depthDb);
  const mix = new Float64Array(maxLen);
  const closedShare = [];
  tracks.forEach((t, ti) => {
    const a = t.audio;
    if (!crosstalk) {
      for (let i = 0; i < a.length; i++) mix[i] += a[i];
      return;
    }
    const { hop } = crosstalk;
    const lin = Float32Array.from(crosstalk.gains[ti], dbToLin);
    closedShare.push(lin.reduce((n, g) => n + (g < 0.9), 0) / lin.length);
    for (let i = 0; i < a.length; i++) {
      // Blocks are centred half a hop in; in between, the gain moves in a straight line.
      const pos = Math.min(lin.length - 1, Math.max(0, i / hop - 0.5));
      const k = Math.min(lin.length - 2, Math.floor(pos));
      mix[i] += a[i] * (lin[k] + (lin[k + 1] - lin[k]) * (pos - k));
    }
  });
  const crosstalkLog = crosstalk
    ? `, idle microphones down by up to ${depthDb.toFixed(0)} dB (${tracks.map((t, i) => `${t.name} ${Math.round(100 * closedShare[i])}%`).join(', ')} of the time)`
    : '';
  const crosstalkMetrics = { depthDb: crosstalk ? depthDb : 0, closedShare };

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
      log: `mixdown: summed ${tracks.length} tracks to mono${crosstalkLog}`,
      metrics: { inputTracks: tracks.length, peakDbfs: linToDb(peak + 1e-12), scaledDb: 0, crosstalk: crosstalkMetrics },
    };
  }

  const res = applyHeadroom(mix, 'mix');
  ctx.onProgress?.(1);
  return {
    tracks: [{ name: 'mix', audio: res.audio }],
    log: `mixdown: summed ${tracks.length} tracks${crosstalkLog} — ${res.log}`,
    metrics: { inputTracks: tracks.length, peakDbfs: res.peakDbfs, scaledDb: res.scaledDb, crosstalk: crosstalkMetrics },
  };
}

// ---------------------------------------------------------------------------
// 9. Pause tightening (silence.py)
// ---------------------------------------------------------------------------

const SIL_BLOCK_S = 0.010;
const TIGHTEN_XFADE_S = 0.03;
// Kept around every sound whatever the settings say: a word dies away under the threshold
// for a moment, and the next one begins there.
const TIGHTEN_KEEP_AFTER_S = 0.15;
const TIGHTEN_KEEP_BEFORE_S = 0.1;
// One period of 50 Hz hum: room to find where the background lines up across a cut.
const TIGHTEN_MATCH_S = 0.02;

function findPauseCuts(speech, blockS, totalS, { maxPauseS, targetPauseS, leadTrailS }) {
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
  // The crossfade and the search for a matching spot use up audio on the far side of these.
  const after = Math.max(effTarget * 0.5, TIGHTEN_KEEP_AFTER_S + TIGHTEN_XFADE_S);
  const before = Math.max(effTarget * 0.5, TIGHTEN_KEEP_BEFORE_S + TIGHTEN_XFADE_S + TIGHTEN_MATCH_S);
  const cuts = [];
  const firstS = firstIdx * blockS;
  const lastS = (lastIdx + 1) * blockS;
  const lead = Math.max(leadTrailS, TIGHTEN_KEEP_BEFORE_S);
  const trail = Math.max(leadTrailS, TIGHTEN_KEEP_AFTER_S);

  if (firstS > lead) {
    cuts.push([0.0, firstS - lead]);
  }
  if (totalS - lastS > trail) {
    cuts.push([lastS + trail, totalS]);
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
    if (dur > maxPauseS && dur - after - before > TIGHTEN_MATCH_S) {
      cuts.push([startS + after, startS + dur - before]);
    }
  }
  return mergeIntervals(cuts);
}

/**
 * Where to pick the sound up again after a cut from `start` to `end`: within 20 ms before `end`,
 * the spot whose next `n` samples look most like the `n` before `start`. `match` is how alike
 * they are, 0 to 1: a background that hums would beat in a crossfade at any other spot.
 */
function tightenResume(audio, start, end, n, search) {
  let before = 1e-20;
  for (let i = start - n; i < start; i++) before += audio[i] * audio[i];
  let best = end;
  let match = 0.0;
  for (let at = end; at > end - search; at--) {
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
    }
  }
  return { resume: best, match };
}

export function tightenTrack(track, cfg, ctx = {}) {
  const c = normalizeConfig(cfg);
  const sr = c.sr;
  const audio = track.audio;
  const n = audio.length;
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
  const pauses = findPauseCuts(speech, SIL_BLOCK_S, n / sr, {
    maxPauseS,
    targetPauseS,
    leadTrailS: c.leadTrailS,
  });
  if (pauses.length === 0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `tighten: no pauses longer than ${maxPauseS.toFixed(2)} s to shorten`,
      metrics: { cutS: 0, pauseCount: 0 },
    };
  }

  ctx.checkAbort?.();
  const xf = Math.round(TIGHTEN_XFADE_S * sr);
  const out = new Float32Array(n);
  // `shift`: how much earlier everything after the cut plays, crossfade overlap included.
  const cuts = [];
  let kept = 0;
  let pos = 0;
  for (const [startS, endS] of pauses) {
    const start = Math.round(startS * sr);
    const end = Math.min(n, Math.round(endS * sr));
    out.set(audio.subarray(kept, start), pos);
    pos += start - kept;
    if (start === 0 || end === n) {
      cuts.push({ start: start / sr, end: end / sr, shift: (end - start) / sr });
      kept = end;
      continue;
    }
    const { resume, match } = tightenResume(audio, start, end, xf, Math.round(TIGHTEN_MATCH_S * sr));
    for (let i = 0; i < xf; i++) {
      const angle = ((i + 0.5) / xf) * Math.PI * 0.5;
      const a = Math.cos(angle);
      const b = Math.sin(angle);
      // Equal power for noise, equal amplitude for a hum that lines up, and in between.
      out[pos - xf + i] = (a * out[pos - xf + i] + b * audio[resume + i]) / Math.sqrt(1.0 + 2.0 * match * a * b);
    }
    cuts.push({ start: start / sr, end: resume / sr, shift: (resume - start + xf) / sr });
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
// 10. Segment loudness leveler (leveler.py)
// ---------------------------------------------------------------------------

const LVL_BLOCK_S = 0.1;
const LVL_WINDOW_S = 3.0;
const LVL_MIN_SPEECH_BLOCKS = 20;
const LVL_MIN_WINDOW_BLOCKS = 3;
const LVL_SMOOTH_S = 0.5;
const LVL_NEAR_S = 1.0;
const LVL_SAME_SPEAKER_DB = 3.0;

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
    nearDb[i] = count < LVL_MIN_WINDOW_BLOCKS ? NaN : 10.0 * Math.log10((energies[to] - energies[from]) / count);
  }
  // Loudness around each block: the mean of those levels within 3 s on either side, counting
  // the ones near the block's own level: fully within 3 dB, which is one speaker's emphasis,
  // and not at all beyond 6 dB, which is someone else. So the level steps with the speaker
  // instead of sliding. A pause has no level of its own and takes what surrounds it.
  const reach = Math.trunc(LVL_WINDOW_S / LVL_BLOCK_S);
  const around = new Float64Array(n).fill(NaN);
  const speechDb = [];
  for (let i = 0; i < n; i++) {
    let sum = 0.0;
    let weights = 0.0;
    const end = Math.min(n - 1, i + reach);
    for (let j = Math.max(0, i - reach); j <= end; j++) {
      if (Number.isNaN(nearDb[j])) continue;
      const apart = Number.isNaN(nearDb[i]) ? 0.0 : Math.abs(nearDb[j] - nearDb[i]);
      const w = clamp(2.0 - apart / LVL_SAME_SPEAKER_DB, 0.0, 1.0);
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
      metrics: { skipped: true, minDb: 0, maxDb: 0 },
    };
  }

  const speechDbArr = Float64Array.from(speechDb);
  const target = percentile(speechDbArr, 50.0);
  const spreadDb = percentile(speechDbArr, 90.0) - percentile(speechDbArr, 10.0);
  if (spreadDb < 2.0) {
    ctx.onProgress?.(1);
    return {
      audio,
      log: `leveler: ${track.name} — speech loudness already even (<2 dB spread), holding`,
      metrics: { skipped: true, spreadDb, minDb: 0, maxDb: 0 },
    };
  }

  // Long silences have no level of their own: the gain crosses them in a straight line, so the
  // background neither jumps nor swells there.
  const rawDb = new Float64Array(n);
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(around[i])) continue;
    rawDb[i] = clamp(target - around[i], -maxDb, maxDb);
    for (let j = last + 1; j < i; j++) {
      rawDb[j] = last < 0 ? rawDb[i] : rawDb[last] + ((rawDb[i] - rawDb[last]) * (j - last)) / (i - last);
    }
    last = i;
  }
  for (let j = last + 1; j < n; j++) rawDb[j] = rawDb[last];

  // Half a second to move from one speaker's gain to the next one's.
  const ramp = Math.trunc(LVL_SMOOTH_S / LVL_BLOCK_S) >> 1;
  const gains = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0.0;
    const lo = Math.max(0, i - ramp);
    const hi = Math.min(n - 1, i + ramp);
    for (let j = lo; j <= hi; j++) sum += rawDb[j];
    gains[i] = dbToLin(sum / (hi - lo + 1));
  }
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
