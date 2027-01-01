// @ts-check
/**
 * Podcare Web Studio — Core configuration, strength curves, and DSP primitives.
 * Zero-build ES module.
 */

export const DEFAULT_STAGE_ORDER = Object.freeze([
  'dropouts',
  'repair',
  'dehum',
  'dethump',
  'align',
  'denoise',
  'dereverb',
  'declick',
  'deess',
  'tonebalance',
  'resonance',
  'gate',
  'breath',
  'mixdown',
  'tighten',
  'leveler',
  'master',
]);

const KNOWN_STAGES = new Set(DEFAULT_STAGE_ORDER);

export const DEFAULT_CONFIG = Object.freeze({
  sr: 48000,
  // Keep the processing rate through delivery unless the listener requests a conversion.
  outSr: 48000,
  outFormat: 'wav16',
  lossyBitrate: 192000,
  nocut: false,
  strength: 0.8,
  protectClear: true,
  declip: true,
  hpfHz: 80,
  dropouts: true,
  dethump: true,
  dehum: true,
  align: true,
  alignWindowS: 300,
  alignMinConfidence: 12,
  denoise: true,
  restoreDetail: true,
  denoiseEngine: 'neural', // 'neural' (DFN3) | 'studio' (DFN3 + DPDFNet8) | 'spectral' (MMSE-LSA)
  dereverb: true,
  dereverbChunkS: 15,
  wpeDelay: 3,
  tonebalance: true,
  declick: true,
  deess: true,
  deessLoHz: 4500,
  deessHiHz: 11000,
  resonance: true,
  gate: true,
  breath: true,
  tighten: true,
  maxPauseS: null,
  targetPauseS: null,
  leadTrailS: 0.5,
  leveler: true,
  master: true,
  compress: true,
  lufs: -16,
  truePeakDb: -1.5,
  tpLimiterMarginDb: 1.0,
  exciter: true,
  exciterAmount: null,
  exciterDrive: 4.0,
  stageOrder: [...DEFAULT_STAGE_ORDER],
  stageOverrides: {},
});

const BOOLEAN_KEYS = [
  'nocut',
  'protectClear',
  'declip',
  'dropouts',
  'dethump',
  'dehum',
  'align',
  'denoise',
  'dereverb',
  'tonebalance',
  'restoreDetail',
  'declick',
  'deess',
  'resonance',
  'gate',
  'breath',
  'tighten',
  'leveler',
  'master',
  'compress',
  'exciter',
];

const NUMBER_KEYS = [
  'sr',
  'outSr',
  'lossyBitrate',
  'strength',
  'hpfHz',
  'alignWindowS',
  'alignMinConfidence',
  'dereverbChunkS',
  'wpeDelay',
  'deessLoHz',
  'deessHiHz',
  'leadTrailS',
  'lufs',
  'truePeakDb',
  'tpLimiterMarginDb',
  'exciterDrive',
];

const NULLABLE_NUMBER_KEYS = ['maxPauseS', 'targetPauseS', 'exciterAmount'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeStageOrder(order) {
  const out = [];
  const seen = new Set();
  if (Array.isArray(order)) {
    for (const id of order) {
      if (typeof id === 'string' && KNOWN_STAGES.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  for (const id of DEFAULT_STAGE_ORDER) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function normalizeStageOverrides(overrides) {
  const out = {};
  if (!isPlainObject(overrides)) return out;
  for (const [stageId, params] of Object.entries(overrides)) {
    if (!KNOWN_STAGES.has(stageId) || !isPlainObject(params)) continue;
    const clean = {};
    for (const [k, v] of Object.entries(params)) {
      if (Number.isFinite(v) || typeof v === 'boolean' || v === null) {
        clean[k] = v;
      }
    }
    if (Object.keys(clean).length > 0) out[stageId] = clean;
  }
  return out;
}

export function normalizeConfig(raw = {}) {
  const src = isPlainObject(raw) ? raw : {};
  /** @type {Record<string, any>} */
  const cfg = {
    ...DEFAULT_CONFIG,
    stageOrder: normalizeStageOrder(src.stageOrder),
    stageOverrides: normalizeStageOverrides(src.stageOverrides),
  };

  for (const k of BOOLEAN_KEYS) {
    if (typeof src[k] === 'boolean') cfg[k] = src[k];
  }
  for (const k of NUMBER_KEYS) {
    const v = src[k];
    if (Number.isFinite(v)) cfg[k] = Number(v);
  }
  for (const k of NULLABLE_NUMBER_KEYS) {
    if (src[k] === null || src[k] === undefined || src[k] === '') {
      cfg[k] = null;
    } else if (Number.isFinite(src[k])) {
      cfg[k] = Number(src[k]);
    }
  }

  if (typeof src.outFormat === 'string' && src.outFormat.trim().length > 0) {
    cfg.outFormat = src.outFormat.trim().toLowerCase();
  }
  if (typeof src.denoiseEngine === 'string') {
    const eng = src.denoiseEngine.trim().toLowerCase();
    cfg.denoiseEngine = ['spectral', 'studio'].includes(eng) ? eng : 'neural';
  }

  cfg.sr = clamp(Math.round(cfg.sr), 8000, 192000);
  cfg.outSr = clamp(Math.round(cfg.outSr), 8000, 192000);
  cfg.lossyBitrate = Math.max(32000, Math.round(cfg.lossyBitrate));
  cfg.strength = clamp(cfg.strength, 0, 1);
  cfg.hpfHz = clamp(cfg.hpfHz, 0, cfg.sr * 0.48);
  cfg.alignWindowS = Math.max(1, cfg.alignWindowS);
  cfg.alignMinConfidence = Math.max(0, cfg.alignMinConfidence);
  cfg.dereverbChunkS = Math.max(1, cfg.dereverbChunkS);
  cfg.wpeDelay = clamp(Math.round(cfg.wpeDelay), 1, 20);
  cfg.deessLoHz = clamp(cfg.deessLoHz, 1000, Math.max(1000, cfg.sr * 0.49 - 100));
  cfg.deessHiHz = clamp(cfg.deessHiHz, cfg.deessLoHz + 100, cfg.sr * 0.49);
  cfg.leadTrailS = Math.max(0, cfg.leadTrailS);
  cfg.tpLimiterMarginDb = Math.max(0, cfg.tpLimiterMarginDb);
  cfg.exciterDrive = clamp(cfg.exciterDrive, 0.1, 10.0);

  if (cfg.maxPauseS !== null && cfg.maxPauseS < 0) cfg.maxPauseS = 0;
  if (cfg.targetPauseS !== null && cfg.targetPauseS < 0) cfg.targetPauseS = 0;

  Object.defineProperty(cfg, 's', {
    enumerable: true,
    configurable: true,
    get() {
      return clamp(Number.isFinite(this.strength) ? this.strength : 0, 0, 1);
    },
  });

  return cfg;
}

// ---------------------------------------------------------------------------
// Basic math / unit conversions
// ---------------------------------------------------------------------------

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function dbToLin(db) {
  return Math.pow(10, db / 20);
}

export function linToDb(lin) {
  return 20 * Math.log10(Math.max(lin, 1e-20));
}

// ---------------------------------------------------------------------------
// Strength -> per-stage parameter helpers (honoring cfg.stageOverrides)
// ---------------------------------------------------------------------------

function getOverride(cfg, stageId, param) {
  const val = cfg?.stageOverrides?.[stageId]?.[param];
  return Number.isFinite(val) ? Number(val) : undefined;
}

export function stageStrength(cfg, stageId) {
  // The global bypass also wins over a saved per-stage strength.
  if (cfg?.strength === 0) return 0;
  const o = getOverride(cfg, stageId, 'strength');
  if (o !== undefined) return clamp(o, 0, 1);
  if (Number.isFinite(cfg?.strength)) return clamp(cfg.strength, 0, 1);
  if (Number.isFinite(cfg?.s)) return clamp(cfg.s, 0, 1);
  return DEFAULT_CONFIG.strength;
}

// A detector threshold alone gives full-scale repairs at 1%. Fade the
// correction itself in too, keeping the full repair at Balanced and above.
export function repairMix(cfg, stageId) {
  const t = Math.min(1, stageStrength(cfg, stageId) / DEFAULT_CONFIG.strength);
  return t * (2 - t);
}

// Slightly more range in the middle of the dial. Keep both endpoints
// and a positive slope all the way up, including Strong to 100%.
export function correctionAmount(s) {
  return s + 0.5 * s * (1 - s);
}

export function dehumMaxHarmonics(cfg) {
  const s = stageStrength(cfg, 'dehum');
  if (!s) return 0;
  const o = getOverride(cfg, 'dehum', 'maxHarmonics');
  if (o !== undefined) return Math.max(0, Math.round(o));
  return Math.max(1, Math.round(lerp(0.0, 12.0, s)));
}

export function dehumMainsHz(cfg) {
  if (!stageStrength(cfg, 'dehum')) return 0;
  const o = getOverride(cfg, 'dehum', 'mainsHz');
  return o === 50 || o === 60 ? o : 0;
}

export function dethumpLowHz(cfg) {
  if (!stageStrength(cfg, 'dethump')) return 150;
  const o = getOverride(cfg, 'dethump', 'lowHz');
  if (o !== undefined) return clamp(o, 80, 250);
  return 150;
}

export function toneWarmthDb(cfg) {
  if (!stageStrength(cfg, 'tonebalance')) return 0;
  const o = getOverride(cfg, 'tonebalance', 'warmthDb');
  if (o !== undefined) return clamp(o, -6, 6);
  return 0;
}

export function tonePresenceDb(cfg) {
  if (!stageStrength(cfg, 'tonebalance')) return 0;
  const o = getOverride(cfg, 'tonebalance', 'presenceDb');
  if (o !== undefined) return clamp(o, -6, 6);
  return 0;
}

export function toneAirDb(cfg) {
  if (!stageStrength(cfg, 'tonebalance')) return 0;
  const o = getOverride(cfg, 'tonebalance', 'airDb');
  if (o !== undefined) return clamp(o, -6, 6);
  return 0;
}

export function gateHoldMs(cfg) {
  if (!stageStrength(cfg, 'gate')) return 120;
  const o = getOverride(cfg, 'gate', 'holdMs');
  if (o !== undefined) return clamp(o, 0, 400);
  return 120;
}

export function levelerWindowS(cfg) {
  if (!stageStrength(cfg, 'leveler')) return 3.0;
  const o = getOverride(cfg, 'leveler', 'windowS');
  if (o !== undefined) return clamp(o, 1.0, 6.0);
  return 3.0;
}

export function compAttackMs(cfg) {
  if (!stageStrength(cfg, 'master')) return 9;
  const o = getOverride(cfg, 'master', 'compAttackMs');
  if (o !== undefined) return clamp(o, 1, 50);
  return 9;
}

export function compReleaseMs(cfg) {
  // 125 ms matches the auto dual-stage program-dependent release curve (60/220 ms).
  if (!stageStrength(cfg, 'master')) return 125;
  const o = getOverride(cfg, 'master', 'compReleaseMs');
  if (o !== undefined) return clamp(o, 30, 600);
  return 125;
}

export function compKneeDb(cfg) {
  if (!stageStrength(cfg, 'master')) return 6;
  const o = getOverride(cfg, 'master', 'compKneeDb');
  if (o !== undefined) return clamp(o, 0, 18);
  return 6;
}

export function dehumMarginDb(cfg) {
  const s = stageStrength(cfg, 'dehum');
  if (!s) return 20.0;
  const o = getOverride(cfg, 'dehum', 'marginDb');
  if (o !== undefined) return o;
  return lerp(20.0, 6.0, s);
}

export function repairDeclickThreshold(cfg) {
  const s = stageStrength(cfg, 'repair');
  if (!s) return 12.0;
  const o = getOverride(cfg, 'repair', 'declickThreshold');
  if (o !== undefined) return o;
  return lerp(12.0, 6.0, s);
}

export function repairDeclipThreshold(cfg) {
  const s = stageStrength(cfg, 'repair');
  if (!s) return 14.0;
  const o = getOverride(cfg, 'repair', 'declipThreshold');
  if (o !== undefined) return o;
  return lerp(14.0, 6.0, s);
}

// The spectral estimator starts to warble beyond 14 dB. The neural
// mixer limits attenuation to 16–32 dB depending on speech confidence.
export const DENOISE_CLASSIC_MAX_DB = 14;
export const DENOISE_NEURAL_MAX_DB = 32;

export function denoiseCeilingDb(engine) {
  return engine === 'spectral' ? DENOISE_CLASSIC_MAX_DB : DENOISE_NEURAL_MAX_DB;
}

export function dfAttenLimDb(cfg, engine = cfg?.denoiseEngine, echo = false) {
  const s = stageStrength(cfg, 'denoise');
  if (!s) return 0;
  const max = denoiseCeilingDb(engine);
  const o = getOverride(cfg, 'denoise', 'attenLimDb');
  if (o !== undefined) return clamp(o, 0, max);
  // Give the middle of the dial enough reach for traffic and fans.
  // Leave room for the separate echo pass when both would remove tails.
  return max * (echo ? s : correctionAmount(s));
}

export function eqCorrection(cfg) {
  const s = stageStrength(cfg, 'tonebalance');
  if (!s) return 0;
  const o = getOverride(cfg, 'tonebalance', 'correction');
  if (o !== undefined) return o;
  return s;
}

export function declickCrest(cfg) {
  const s = stageStrength(cfg, 'declick');
  if (!s) return 40.0;
  const o = getOverride(cfg, 'declick', 'crest');
  if (o !== undefined) return o;
  return lerp(40.0, 8.0, s);
}

export function wpeTaps(cfg) {
  const s = stageStrength(cfg, 'dereverb');
  if (!s) return 8;
  const o = getOverride(cfg, 'dereverb', 'taps');
  if (o !== undefined) return Math.max(1, Math.round(o));
  return Math.round(lerp(8, 18, s));
}

export function wpeIterations(cfg) {
  const s = stageStrength(cfg, 'dereverb');
  if (!s) return 1;
  const o = getOverride(cfg, 'dereverb', 'iterations');
  if (o !== undefined) return Math.max(1, Math.round(o));
  return Math.round(lerp(1, 2, s));
}

export function dereverbTailDb(cfg) {
  const s = stageStrength(cfg, 'dereverb');
  if (!s) return 0;
  const o = getOverride(cfg, 'dereverb', 'tailDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0, 15, s);
}

export function dropoutMaxGapMs(cfg) {
  const s = stageStrength(cfg, 'dropouts');
  if (!s) return 0;
  const o = getOverride(cfg, 'dropouts', 'maxGapMs');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 50.0, s);
}

export function dethumpMarginDb(cfg) {
  const s = stageStrength(cfg, 'dethump');
  if (!s) return 27.0;
  const o = getOverride(cfg, 'dethump', 'marginDb');
  if (o !== undefined) return o;
  return lerp(27.0, 12.0, s);
}

export function dethumpDepthDb(cfg) {
  const s = stageStrength(cfg, 'dethump');
  if (!s) return 0;
  const o = getOverride(cfg, 'dethump', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 18.0, s);
}

export function resonanceMarginDb(cfg) {
  const s = stageStrength(cfg, 'resonance');
  if (!s) return 18.0;
  const o = getOverride(cfg, 'resonance', 'marginDb');
  if (o !== undefined) return o;
  return lerp(18.0, 6.0, s);
}

export function resonanceMaxCutDb(cfg) {
  const s = stageStrength(cfg, 'resonance');
  if (!s) return 0;
  const o = getOverride(cfg, 'resonance', 'maxCutDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 10.0, s);
}

export function effExciterAmount(cfg) {
  const s = stageStrength(cfg, 'master');
  if (!s) return 0;
  const o = getOverride(cfg, 'master', 'exciterAmount');
  if (o !== undefined) return Math.max(0, o);
  if (Number.isFinite(cfg?.exciterAmount)) return Math.max(0, cfg.exciterAmount);
  return lerp(0.0, 1.0, s);
}

export function deessThresholdDb(cfg) {
  const s = stageStrength(cfg, 'deess');
  if (!s) return 6.0;
  const o = getOverride(cfg, 'deess', 'thresholdDb');
  if (o !== undefined) return o;
  return lerp(6.0, -9.0, s);
}

export function deessMaxDb(cfg) {
  const s = stageStrength(cfg, 'deess');
  if (!s) return 0;
  const o = getOverride(cfg, 'deess', 'maxDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 14.0, s);
}

export function gateDepthDb(cfg) {
  const s = stageStrength(cfg, 'gate');
  if (!s) return 0;
  const o = getOverride(cfg, 'gate', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  // A quiet, steady background: a deeper gate pumps against what is left under the words.
  return lerp(0.0, 10.0, s);
}

export function breathDepthDb(cfg) {
  const s = stageStrength(cfg, 'breath');
  if (!s) return 0;
  const o = getOverride(cfg, 'breath', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 14.0, s);
}

export function crosstalkDepthDb(cfg) {
  const s = stageStrength(cfg, 'mixdown');
  if (!s) return 0;
  const o = getOverride(cfg, 'mixdown', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 15.0, s);
}

export function effMaxPause(cfg) {
  const s = stageStrength(cfg, 'tighten');
  if (!s) return 4.0;
  const maxO = getOverride(cfg, 'tighten', 'maxPauseS');
  const maxVal = maxO !== undefined ? maxO : (Number.isFinite(cfg?.maxPauseS) ? cfg.maxPauseS : null);
  if (maxVal !== null) return Math.max(0.05, maxVal);
  const derived = lerp(4.0, 1.0, s);
  const targetO = getOverride(cfg, 'tighten', 'targetPauseS');
  const targetVal = targetO !== undefined ? targetO : (Number.isFinite(cfg?.targetPauseS) ? cfg.targetPauseS : null);
  if (targetVal !== null) {
    return Math.max(derived, 2.0 * Math.max(0, targetVal), 0.05);
  }
  return derived;
}

export function effTargetPause(cfg) {
  const s = stageStrength(cfg, 'tighten');
  if (!s) return 1.2;
  const targetO = getOverride(cfg, 'tighten', 'targetPauseS');
  const targetVal = targetO !== undefined ? targetO : (Number.isFinite(cfg?.targetPauseS) ? cfg.targetPauseS : null);
  const maxO = getOverride(cfg, 'tighten', 'maxPauseS');
  const maxVal = maxO !== undefined ? maxO : (Number.isFinite(cfg?.maxPauseS) ? cfg.maxPauseS : null);
  if (targetVal !== null) {
    const safeTarget = Math.max(0, targetVal);
    if (maxVal !== null) {
      const safeMax = Math.max(0.05, maxVal);
      if (safeTarget >= safeMax) return Math.max(0, safeMax - 0.01);
    }
    return safeTarget;
  }
  const derived = lerp(1.2, 0.4, s);
  if (maxVal !== null) {
    return Math.min(derived, 0.5 * Math.max(0.05, maxVal));
  }
  return derived;
}

// With automatic timing, ease into cuts up to Gentle. Preserve explicit
// requests for a particular pause length or amount of end padding.
export function pauseAmounts(cfg) {
  const s = stageStrength(cfg, 'tighten');
  if (!s) return { gap: 0, outer: 0 };
  const amount = Math.min(1, s / 0.45);
  const fixed = getOverride(cfg, 'tighten', 'targetPauseS') !== undefined || Number.isFinite(cfg.targetPauseS);
  return { gap: fixed ? 1 : amount, outer: cfg.leadTrailS === DEFAULT_CONFIG.leadTrailS ? amount : 1 };
}

export function levelerRangeDb(cfg) {
  const s = stageStrength(cfg, 'leveler');
  if (!s) return 0;
  const o = getOverride(cfg, 'leveler', 'rangeDb');
  if (o !== undefined) return Math.max(0, o);
  return 8 * correctionAmount(s);
}

export function compRatio(cfg) {
  const s = stageStrength(cfg, 'master');
  if (!s) return 1.0;
  const o = getOverride(cfg, 'master', 'compRatio');
  if (o !== undefined) return Math.max(1.0, o);
  // The leveler has already addressed large differences between turns.
  // Heavy compression here brings room noise back up during normalization.
  return lerp(1.0, 2.4, s ** 3);
}

export function compThreshold(cfg) {
  const s = stageStrength(cfg, 'master');
  if (!s) return 0.30;
  const o = getOverride(cfg, 'master', 'compThreshold');
  if (o !== undefined) return clamp(o, 1e-4, 1.0);
  return lerp(0.30, 0.18, s ** 2);
}

// ---------------------------------------------------------------------------
// Envelopes, filters, morphology, intervals, chunking
// ---------------------------------------------------------------------------

export function blockRms(audio, hop, includeTail = false) {
  if (!audio || audio.length === 0) {
    return new Float32Array([Math.sqrt(1e-20)]);
  }
  const h = Math.max(1, hop | 0);
  const nBlocks = includeTail ? Math.ceil(audio.length / h) : Math.floor(audio.length / h);
  if (nBlocks === 0) {
    let sum = 0.0;
    for (let i = 0; i < audio.length; i++) {
      const v = audio[i];
      sum += v * v;
    }
    return new Float32Array([Math.sqrt(sum / audio.length + 1e-20)]);
  }
  const out = new Float32Array(nBlocks);
  for (let b = 0; b < nBlocks; b++) {
    let sum = 0.0;
    const base = b * h;
    const width = Math.min(h, audio.length - base);
    for (let i = 0; i < width; i++) {
      const v = audio[base + i];
      sum += v * v;
    }
    out[b] = Math.sqrt(sum / width + 1e-20);
  }
  return out;
}

export function percentile(arr, p) {
  if (!arr || arr.length === 0) return 0;
  const n = arr.length;
  if (n === 1) return Number(arr[0]);
  const sorted = Float64Array.from(arr);
  sorted.sort();
  const cp = clamp(p, 0, 100);
  const idx = (cp / 100) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function boundarySample(arr, idx, n, mode) {
  if (idx >= 0 && idx < n) return arr[idx];
  if (mode === 'constant') return 0;
  if (mode === 'nearest') return idx < 0 ? arr[0] : arr[n - 1];
  if (mode === 'mirror') {
    if (n === 1) return arr[0];
    const period = 2 * (n - 1);
    let m = ((idx % period) + period) % period;
    if (m >= n) m = period - m;
    return arr[m];
  }
  // Default: 'reflect' (scipy.ndimage semantics: d c b a | a b c d | d c b a)
  const period = 2 * n;
  let m = ((idx % period) + period) % period;
  if (m >= n) m = period - 1 - m;
  return arr[m];
}

function lowerBound(buf, len, val) {
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (buf[mid] < val) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function medianFilter1d(arr, size, mode = 'reflect') {
  const n = arr ? arr.length : 0;
  if (n === 0) return new Float64Array(0);
  const k = Math.max(1, size | 0);
  if (k <= 1) return Float64Array.from(arr);

  const half = Math.floor(k / 2);
  const out = new Float64Array(n);
  const mid = k >>> 1;
  const isEven = (k & 1) === 0;

  if (k <= 15) {
    const win = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      const start = i - half;
      for (let j = 0; j < k; j++) {
        win[j] = boundarySample(arr, start + j, n, mode);
      }
      win.sort();
      out[i] = isEven ? 0.5 * (win[mid - 1] + win[mid]) : win[mid];
    }
    return out;
  }

  // Sorted sliding window: binary search remove + insert using copyWithin.
  const win = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    win[j] = boundarySample(arr, -half + j, n, mode);
  }
  win.sort();
  out[0] = isEven ? 0.5 * (win[mid - 1] + win[mid]) : win[mid];

  for (let i = 1; i < n; i++) {
    const oldVal = boundarySample(arr, i - 1 - half, n, mode);
    const newVal = boundarySample(arr, i - 1 - half + k, n, mode);
    if (oldVal !== newVal) {
      const rem = lowerBound(win, k, oldVal);
      const ins = lowerBound(win, k, newVal);
      if (rem < ins) {
        const dest = ins - 1;
        if (dest > rem) win.copyWithin(rem, rem + 1, dest + 1);
        win[dest] = newVal;
      } else if (rem > ins) {
        win.copyWithin(ins + 1, ins, rem);
        win[ins] = newVal;
      } else {
        win[rem] = newVal;
      }
    }
    out[i] = isEven ? 0.5 * (win[mid - 1] + win[mid]) : win[mid];
  }
  return out;
}

export function binaryDilation1d(mask, iterations) {
  const n = mask ? mask.length : 0;
  const out = new Uint8Array(n);
  if (n === 0) return out;
  const r = Math.max(0, iterations | 0);
  if (r === 0) {
    for (let i = 0; i < n; i++) out[i] = mask[i] ? 1 : 0;
    return out;
  }
  const INF = n + r + 1;
  let dist = INF;
  for (let i = 0; i < n; i++) {
    dist = mask[i] ? 0 : dist + 1;
    if (dist <= r) out[i] = 1;
  }
  dist = INF;
  for (let i = n - 1; i >= 0; i--) {
    dist = mask[i] ? 0 : dist + 1;
    if (dist <= r) out[i] = 1;
  }
  return out;
}

export function smoothGain(gains, attackBlocks, releaseBlocks) {
  if (!gains || gains.length === 0) return new Float32Array(0);
  const aAtt = Math.exp(-1.0 / Math.max(attackBlocks, 1e-6));
  const aRel = Math.exp(-1.0 / Math.max(releaseBlocks, 1e-6));
  const out = new Float32Array(gains.length);
  let prev = gains[0];
  for (let i = 0; i < gains.length; i++) {
    const g = gains[i];
    const coef = g < prev ? aAtt : aRel;
    prev = coef * prev + (1.0 - coef) * g;
    out[i] = prev;
  }
  return out;
}

export function gainToSamples(gains, hop, nSamples) {
  if (nSamples <= 0) return new Float32Array(0);
  const out = new Float32Array(nSamples);
  if (!gains || gains.length === 0) {
    out.fill(1);
    return out;
  }
  const m = gains.length;
  if (m === 1) {
    out.fill(gains[0]);
    return out;
  }
  const h = hop;
  const halfHop = h * 0.5;
  const firstCenter = halfHop;
  const lastCenter = (m - 1) * h + halfHop;
  const invHop = 1.0 / h;
  let k = 0;
  for (let i = 0; i < nSamples; i++) {
    if (i <= firstCenter) {
      out[i] = gains[0];
    } else if (i >= lastCenter) {
      out[i] = gains[m - 1];
    } else {
      while (k + 1 < m && (k + 1) * h + halfHop <= i) k++;
      const c0 = k * h + halfHop;
      const frac = (i - c0) * invHop;
      out[i] = gains[k] + (gains[k + 1] - gains[k]) * frac;
    }
  }
  return out;
}

export function speechThreshold(
  rms,
  { floorPercentile = 10, floorFactor = 3, minDbfs = -55, speechRelDb = -28 } = {},
) {
  const floor = percentile(rms, floorPercentile);
  const speechRef = percentile(rms, 90.0);
  return Math.max(
    floor * floorFactor,
    speechRef * dbToLin(speechRelDb),
    dbToLin(minDbfs),
  );
}

export function mergeIntervals(intervals, minGap = 0) {
  if (!intervals || intervals.length === 0) return [];
  const ordered = [];
  for (const iv of intervals) {
    const s = Math.max(0.0, iv[0]);
    const e = iv[1];
    if (e > s) ordered.push([s, e]);
  }
  if (ordered.length === 0) return [];
  ordered.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [ordered[0]];
  for (let i = 1; i < ordered.length; i++) {
    const [s, e] = ordered[i];
    const last = merged[merged.length - 1];
    if (s <= last[1] + minGap) {
      if (e > last[1]) last[1] = e;
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

export function crossfadeConcat(segments, xf) {
  const nonEmpty = [];
  const xfInt = Math.max(0, xf | 0);
  let total = 0;
  for (const seg of segments || []) {
    if (seg && seg.length > 0) {
      nonEmpty.push(seg);
      const overlap = Math.min(xfInt, total, seg.length);
      total += seg.length - (overlap >= 2 ? overlap : 0);
    }
  }
  if (nonEmpty.length === 0) return new Float32Array(0);
  const out = new Float32Array(total);
  out.set(nonEmpty[0], 0);
  let pos = nonEmpty[0].length;
  for (let s = 1; s < nonEmpty.length; s++) {
    const seg = nonEmpty[s];
    const n = Math.min(xfInt, pos, seg.length);
    if (n >= 2) {
      const step = (Math.PI * 0.5) / (n - 1);
      const start = pos - n;
      for (let k = 0; k < n; k++) {
        const ang = k * step;
        out[start + k] = out[start + k] * Math.cos(ang) + seg[k] * Math.sin(ang);
      }
      if (seg.length > n) {
        out.set(seg.subarray(n), pos);
        pos += seg.length - n;
      }
    } else {
      out.set(seg, pos);
      pos += seg.length;
    }
  }
  return out;
}

/**
 * @param {Float32Array} audio
 * @param {number} sr
 * @param {(chunk: Float32Array, info: any) => any} fn
 * @param {{ chunkS?: number, overlapS?: number, onProgress?: (done: number, total: number) => void, checkAbort?: () => void }} [opts]
 */
export function processChunked(
  audio,
  sr,
  fn,
  { chunkS, overlapS = 1.0, onProgress, checkAbort } = {},
) {
  if (!(sr > 0)) throw new RangeError('sample rate must be positive');
  if (!Number.isFinite(chunkS) || chunkS <= 0) {
    throw new RangeError('chunkS must be a finite number greater than 0');
  }
  if (!Number.isFinite(overlapS) || overlapS < 0) {
    throw new RangeError('overlapS must be a finite number at least 0');
  }
  const nTotal = audio.length;
  const chunk = Math.max(1, Math.trunc(chunkS * sr));
  const overlap = Math.max(0, Math.trunc(overlapS * sr));
  if (nTotal <= chunk + overlap) {
    checkAbort?.();
    const res = fn(audio);
    if (res.length !== nTotal) {
      throw new Error(`chunk fn changed length: ${nTotal} -> ${res.length}`);
    }
    onProgress?.(1, 1);
    return res instanceof Float32Array ? res : Float32Array.from(res);
  }

  const nChunks = Math.ceil((nTotal - chunk - overlap) / chunk) + 1;
  const out = new Float32Array(nTotal);
  let start = 0;
  let done = 0;

  while (start < nTotal) {
    checkAbort?.();
    const end = Math.min(nTotal, start + chunk + overlap);
    const piece = fn(audio.subarray(start, end));
    const len = end - start;
    if (piece.length !== len) {
      throw new Error(`chunk fn changed length: ${len} -> ${piece.length}`);
    }
    // Complementary raised cosines. Only the overlap needs a blend. Equal inputs
    // stay bit-identical, and an hour of 48 kHz audio no longer needs a 691 MB weight array.
    const n = start ? Math.min(overlap, len) : 0;
    for (let i = 0; i < n; i++) {
      const w = n === 1 ? 0.5 : 0.5 - 0.5 * Math.cos(Math.PI * i / (n - 1));
      out[start + i] += w * (piece[i] - out[start + i]);
    }
    out.set(piece.subarray ? piece.subarray(n) : piece.slice(n), start + n);

    done++;
    onProgress?.(done, nChunks);
    if (end === nTotal) break;
    start += chunk;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Windowing, Radix-2 Cooley-Tukey FFT, STFT / ISTFT
// ---------------------------------------------------------------------------

const hannCache = new Map();
const fftPlanCache = new Map();

export function hannWindow(n) {
  const cached = hannCache.get(n);
  if (cached) return cached.slice();
  const w = new Float64Array(n);
  if (n === 1) {
    w[0] = 1.0;
  } else {
    const kScale = (2.0 * Math.PI) / n;
    for (let i = 0; i < n; i++) {
      w[i] = 0.5 - 0.5 * Math.cos(kScale * i);
    }
  }
  if (n <= 65536) hannCache.set(n, w);
  return w.slice();
}

function getFftPlan(n) {
  let plan = fftPlanCache.get(n);
  if (plan) return plan;
  if (n <= 0 || (n & (n - 1)) !== 0) {
    throw new RangeError(`FFT size must be a positive power of 2, got ${n}`);
  }
  const bitrev = new Uint32Array(n);
  const bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    bitrev[i] = r;
  }
  const cosTable = new Float64Array(n >> 1);
  const sinTable = new Float64Array(n >> 1);
  const step = (-2.0 * Math.PI) / n;
  for (let i = 0; i < (n >> 1); i++) {
    cosTable[i] = Math.cos(step * i);
    sinTable[i] = Math.sin(step * i);
  }
  plan = { n, bitrev, cosTable, sinTable };
  if (n <= 65536) fftPlanCache.set(n, plan);
  return plan;
}

function fftButterflies(re, im, n, inverse, plan) {
  if (n <= 1) return;
  const { cosTable, sinTable } = plan;
  // Stage 1 (size = 2): twiddle is always (1, 0), so no multiplies or table loads.
  for (let i = 0; i < n; i += 2) {
    const r0 = re[i];
    const i0 = im[i];
    const r1 = re[i + 1];
    const i1 = im[i + 1];
    re[i] = r0 + r1;
    im[i] = i0 + i1;
    re[i + 1] = r0 - r1;
    im[i + 1] = i0 - i1;
  }
  const sign = inverse ? -1 : 1;
  // Keep block-sequential inner loop for L1 cache locality on large FFTs.
  for (let size = 4; size <= n; size <<= 1) {
    const half = size >>> 1;
    const stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const idx = k * stride;
        const wr = cosTable[idx];
        const wi = sign * sinTable[idx];
        const i0 = start + k;
        const i1 = i0 + half;
        const tr = wr * re[i1] - wi * im[i1];
        const ti = wr * im[i1] + wi * re[i1];
        re[i1] = re[i0] - tr;
        im[i1] = im[i0] - ti;
        re[i0] += tr;
        im[i0] += ti;
      }
    }
  }
  if (inverse) {
    const invN = 1.0 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

function fftInPlace(re, im, n, inverse, plan) {
  const { bitrev } = plan;
  for (let i = 0; i < n; i++) {
    const j = bitrev[i];
    if (j > i) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  fftButterflies(re, im, n, inverse, plan);
}

/** Complex transform with reusable storage for streaming analysis. */
export function transformComplex(re, im, inverse = false) {
  if (re.length !== im.length) throw new RangeError('FFT buffer size mismatch');
  fftInPlace(re, im, re.length, inverse, getFftPlan(re.length));
}

/** Reusable Bluestein transform for even lengths that are not powers of two.
 * Padding the window instead would shift the neural model's frequency bins. */
export function realTransform(N) {
  const HOP = N / 2;
  const size = 2 ** Math.ceil(Math.log2(2 * N - 1));
  const cos = new Float64Array(N);
  const sin = new Float64Array(N);
  const cr = new Float64Array(size);
  const ci = new Float64Array(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let k = 0; k < N; k++) {
    const angle = Math.PI * k * k / N;
    cos[k] = cr[k] = Math.cos(angle);
    sin[k] = ci[k] = Math.sin(angle);
    if (k) {
      cr[size - k] = cos[k];
      ci[size - k] = sin[k];
    }
  }
  transformComplex(cr, ci);

  function convolve() {
    re.fill(0, N);
    im.fill(0, N);
    transformComplex(re, im);
    for (let k = 0; k < size; k++) {
      const r = re[k], i = im[k];
      re[k] = r * cr[k] - i * ci[k];
      im[k] = r * ci[k] + i * cr[k];
    }
    transformComplex(re, im, true);
  }
  return {
    forward(frame, spec) {
      for (let k = 0; k < N; k++) {
        re[k] = frame[k] * cos[k];
        im[k] = -frame[k] * sin[k];
      }
      convolve();
      for (let k = 0; k <= HOP; k++) {
        spec[2 * k] = re[k] * cos[k] + im[k] * sin[k];
        spec[2 * k + 1] = im[k] * cos[k] - re[k] * sin[k];
      }
      spec[1] = spec[N + 1] = 0;
    },
    inverse(spec, frame) {
      for (let k = 0; k < N; k++) {
        const bin = k <= HOP ? k : N - k;
        const r = spec[2 * bin];
        const i = k === 0 || k === HOP ? 0 : (k > HOP ? 1 : -1) * spec[2 * bin + 1];
        re[k] = r * cos[k] + i * sin[k];
        im[k] = i * cos[k] - r * sin[k];
      }
      convolve();
      for (let k = 0; k < N; k++) frame[k] = (re[k] * cos[k] + im[k] * sin[k]) / N;
    },
  };
}

export function rfft(real, nfft = real.length) {
  const plan = getFftPlan(nfft);
  const bufRe = new Float64Array(nfft);
  const bufIm = new Float64Array(nfft);
  const copyLen = Math.min(real.length, nfft);
  for (let i = 0; i < copyLen; i++) bufRe[i] = real[i];
  fftInPlace(bufRe, bufIm, nfft, false, plan);
  const nBins = (nfft >>> 1) + 1;
  const re = new Float64Array(nBins);
  const im = new Float64Array(nBins);
  re.set(bufRe.subarray(0, nBins));
  im.set(bufIm.subarray(0, nBins));
  im[0] = 0;
  im[nBins - 1] = 0;
  return { re, im };
}

export function irfft(re, im, nfft) {
  const plan = getFftPlan(nfft);
  const bufRe = new Float64Array(nfft);
  const bufIm = new Float64Array(nfft);
  const half = nfft >>> 1;
  const nBins = half + 1;
  const avail = Math.min(re.length, nBins);
  for (let k = 0; k < avail; k++) {
    bufRe[k] = re[k];
    bufIm[k] = im ? im[k] : 0;
  }
  bufIm[0] = 0;
  bufIm[half] = 0;
  for (let k = 1; k < half; k++) {
    bufRe[nfft - k] = bufRe[k];
    bufIm[nfft - k] = -bufIm[k];
  }
  fftInPlace(bufRe, bufIm, nfft, true, plan);
  return bufRe;
}

const realUnpackCache = new Map();

function getRealUnpack(half) {
  let tbl = realUnpackCache.get(half);
  if (tbl) return tbl;
  const q = (half >>> 1) + 1;
  const cos = new Float64Array(q);
  const sin = new Float64Array(q);
  const step = -Math.PI / half;
  for (let k = 0; k < q; k++) {
    cos[k] = Math.cos(step * k);
    sin[k] = Math.sin(step * k);
  }
  tbl = { cos, sin };
  if (half <= 32768) realUnpackCache.set(half, tbl);
  return tbl;
}

export function stft(audio, { nfft, hop, sr = 48000 }) {
  const h = hop | 0;
  if (!(h > 0 && h <= nfft)) {
    throw new RangeError(`hop must be in [1, nfft], got ${h}`);
  }
  const win = hannCache.get(nfft) || hannWindow(nfft);
  if (!hannCache.has(nfft) && nfft <= 65536) hannCache.set(nfft, win);

  const n = audio.length;
  const pad = nfft >>> 1;
  const baseLen = n + 2 * pad;
  const rem = (baseLen - nfft) % h;
  const extra = rem === 0 ? 0 : h - rem;
  const paddedLen = baseLen + extra;
  const nFrames = Math.floor((paddedLen - nfft) / h) + 1;
  const nBins = (nfft >>> 1) + 1;

  const re = new Float64Array(nFrames * nBins);
  const im = new Float64Array(nFrames * nBins);

  if (nfft >= 4 && (nfft & (nfft - 1)) === 0) {
    // Packed N/2 complex FFT for real frames (~1.8-2x faster than full complex N-pt FFT).
    const half = nfft >>> 1;
    const quarter = half >>> 1;
    const plan = getFftPlan(half);
    const { bitrev } = plan;
    const { cos: upCos, sin: upSin } = getRealUnpack(half);
    const bufRe = new Float64Array(half);
    const bufIm = new Float64Array(half);
    for (let f = 0; f < nFrames; f++) {
      const start = f * h - pad;
      for (let k = 0; k < half; k++) {
        const i0 = start + 2 * k;
        const i1 = i0 + 1;
        const dst = bitrev[k];
        bufRe[dst] = i0 >= 0 && i0 < n ? audio[i0] * win[2 * k] : 0.0;
        bufIm[dst] = i1 >= 0 && i1 < n ? audio[i1] * win[2 * k + 1] : 0.0;
      }
      fftButterflies(bufRe, bufIm, half, false, plan);
      const base = f * nBins;
      re[base] = bufRe[0] + bufIm[0];
      im[base] = 0.0;
      re[base + half] = bufRe[0] - bufIm[0];
      im[base + half] = 0.0;
      for (let k = 1; k < quarter; k++) {
        const j = half - k;
        const er = 0.5 * (bufRe[k] + bufRe[j]);
        const ei = 0.5 * (bufIm[k] - bufIm[j]);
        const or = 0.5 * (bufIm[k] + bufIm[j]);
        const oi = 0.5 * (bufRe[j] - bufRe[k]);
        const wr = upCos[k];
        const wi = upSin[k];
        const xr = wr * or - wi * oi;
        const xi = wr * oi + wi * or;
        re[base + k] = er + xr;
        im[base + k] = ei + xi;
        re[base + j] = er - xr;
        im[base + j] = xi - ei;
      }
      re[base + quarter] = bufRe[quarter];
      im[base + quarter] = -bufIm[quarter];
    }
  } else {
    const plan = getFftPlan(nfft);
    const { bitrev } = plan;
    const bufRe = new Float64Array(nfft);
    const bufIm = new Float64Array(nfft);
    for (let f = 0; f < nFrames; f++) {
      const start = f * h - pad;
      for (let k = 0; k < nfft; k++) {
        const idx = start + k;
        const dst = bitrev[k];
        bufRe[dst] = idx >= 0 && idx < n ? audio[idx] * win[k] : 0.0;
        bufIm[dst] = 0.0;
      }
      fftButterflies(bufRe, bufIm, nfft, false, plan);
      const base = f * nBins;
      re.set(bufRe.subarray(0, nBins), base);
      im.set(bufIm.subarray(0, nBins), base);
    }
  }

  const freqs = new Float32Array(nBins);
  const df = sr / nfft;
  for (let k = 0; k < nBins; k++) freqs[k] = k * df;

  return { re, im, nBins, nFrames, freqs };
}

/**
 * @param {any} re
 * @param {any} im
 * @param {number} nBins
 * @param {number} nFrames
 * @param {{ nfft?: number, hop?: number, length?: number }} [opts]
 */
export function istft(re, im, nBins, nFrames, { nfft, hop, length } = {}) {
  const h = hop | 0;
  if (!(h > 0 && h <= nfft)) {
    throw new RangeError(`hop must be in [1, nfft], got ${h}`);
  }
  const win = hannCache.get(nfft) || hannWindow(nfft);
  if (!hannCache.has(nfft) && nfft <= 65536) hannCache.set(nfft, win);

  const outLen = length !== undefined ? Math.max(0, length | 0) : Math.max(0, (nFrames - 1) * h);
  if (nFrames <= 0 || outLen === 0) return new Float32Array(outLen);

  const pad = nfft >>> 1;
  const paddedLen = (nFrames - 1) * h + nfft;
  const acc = new Float64Array(paddedLen);
  const wSum = new Float64Array(paddedLen);
  const half = nfft >>> 1;
  const copyBins = Math.min(nBins, half + 1);
  const winSq = new Float64Array(nfft);
  for (let k = 0; k < nfft; k++) winSq[k] = win[k] * win[k];
  const fullBins = copyBins === half + 1;

  if (nfft >= 4 && (nfft & (nfft - 1)) === 0) {
    // Packed N/2 complex FFT inverse (reusing forward butterflies on conjugated packed spectrum).
    const quarter = half >>> 1;
    const invHalf = 1.0 / half;
    const plan = getFftPlan(half);
    const { bitrev } = plan;
    const { cos: upCos, sin: upSin } = getRealUnpack(half);
    const bufRe = new Float64Array(half);
    const bufIm = new Float64Array(half);
    for (let f = 0; f < nFrames; f++) {
      const base = f * nBins;
      const x0 = copyBins > 0 ? re[base] : 0.0;
      const xM = fullBins ? re[base + half] : 0.0;
      bufRe[0] = 0.5 * (x0 + xM);
      bufIm[0] = -0.5 * (x0 - xM); // conjugated
      for (let k = 1; k < quarter; k++) {
        const j = half - k;
        const xkr = k < copyBins ? re[base + k] : 0.0;
        const xki = k < copyBins && im ? im[base + k] : 0.0;
        const xjr = j < copyBins ? re[base + j] : 0.0;
        const xji = j < copyBins && im ? im[base + j] : 0.0;
        const er = 0.5 * (xkr + xjr);
        const ei = 0.5 * (xki - xji);
        const dr = 0.5 * (xkr - xjr);
        const di = 0.5 * (xki + xji);
        const wr = upCos[k];
        const wi = -upSin[k];
        const or = wr * dr - wi * di;
        const oi = wr * di + wi * dr;
        const dk = bitrev[k];
        const dj = bitrev[j];
        bufRe[dk] = er - oi;
        bufIm[dk] = -(ei + or);
        bufRe[dj] = er + oi;
        bufIm[dj] = ei - or;
      }
      const dq = bitrev[quarter];
      bufRe[dq] = quarter < copyBins ? re[base + quarter] : 0.0;
      bufIm[dq] = quarter < copyBins && im ? im[base + quarter] : 0.0;
      fftButterflies(bufRe, bufIm, half, false, plan);
      const start = f * h;
      for (let k = 0; k < half; k++) {
        const k0 = 2 * k;
        const k1 = k0 + 1;
        acc[start + k0] += bufRe[k] * invHalf * win[k0];
        acc[start + k1] += -bufIm[k] * invHalf * win[k1];
        wSum[start + k0] += winSq[k0];
        wSum[start + k1] += winSq[k1];
      }
    }
  } else {
    const plan = getFftPlan(nfft);
    const { bitrev } = plan;
    const bufRe = new Float64Array(nfft);
    const bufIm = new Float64Array(nfft);
    for (let f = 0; f < nFrames; f++) {
      const base = f * nBins;
      if (!fullBins) {
        bufRe.fill(0);
        bufIm.fill(0);
      }
      bufRe[0] = re[base];
      bufIm[0] = 0.0;
      const dHalf = bitrev[half];
      if (fullBins) {
        bufRe[dHalf] = re[base + half];
        bufIm[dHalf] = 0.0;
      }
      const symEnd = Math.min(half, copyBins);
      for (let k = 1; k < symEnd; k++) {
        const rv = re[base + k];
        const iv = im ? im[base + k] : 0.0;
        const d0 = bitrev[k];
        const d1 = bitrev[nfft - k];
        bufRe[d0] = rv;
        bufIm[d0] = iv;
        bufRe[d1] = rv;
        bufIm[d1] = -iv;
      }
      fftButterflies(bufRe, bufIm, nfft, true, plan);
      const start = f * h;
      for (let k = 0; k < nfft; k++) {
        acc[start + k] += bufRe[k] * win[k];
        wSum[start + k] += winSq[k];
      }
    }
  }

  const out = new Float32Array(outLen);
  const avail = Math.min(outLen, Math.max(0, paddedLen - pad));
  for (let i = 0; i < avail; i++) {
    const ws = wSum[pad + i];
    out[i] = ws > 1e-12 ? acc[pad + i] / ws : 0.0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// IIR filters: Butterworth bilinear SOS, RBJ biquads, sosfilt, sosfiltfilt
// ---------------------------------------------------------------------------

function cMul(ar, ai, br, bi) {
  return [ar * br - ai * bi, ar * bi + ai * br];
}

function cDiv(ar, ai, br, bi) {
  const denom = br * br + bi * bi;
  return [(ar * br + ai * bi) / denom, (ai * br - ar * bi) / denom];
}

function cSqrt(r, i) {
  const mag = Math.hypot(r, i);
  const re = Math.sqrt(Math.max(0, 0.5 * (mag + r)));
  const imMag = Math.sqrt(Math.max(0, 0.5 * (mag - r)));
  return [re, i < 0 ? -imMag : imMag];
}

function sectionMagAt(sec, omega) {
  const c1 = Math.cos(omega);
  const s1 = -Math.sin(omega);
  const c2 = Math.cos(2 * omega);
  const s2 = -Math.sin(2 * omega);
  const nr = sec[0] + sec[1] * c1 + sec[2] * c2;
  const ni = sec[1] * s1 + sec[2] * s2;
  const dr = sec[3] + sec[4] * c1 + sec[5] * c2;
  const di = sec[4] * s1 + sec[5] * s2;
  return Math.hypot(nr, ni) / Math.max(Math.hypot(dr, di), 1e-30);
}

function normalizeSection(b0, b1, b2, a0, a1, a2) {
  return [b0 / a0, b1 / a0, b2 / a0, 1, a1 / a0, a2 / a0];
}

export function butterworthSos(order, cutoffOrBand, type, fs) {
  const N = order | 0;
  if (N < 1) throw new RangeError(`Butterworth order must be >= 1, got ${order}`);
  if (!(fs > 0)) throw new RangeError(`Sample rate must be positive, got ${fs}`);
  const nyq = fs * 0.5;
  const sos = [];

  if (type === 'lowpass' || type === 'highpass') {
    const fc = Number(cutoffOrBand);
    if (!(fc > 0 && fc < nyq)) {
      throw new RangeError(`Cutoff ${fc} Hz must be in (0, ${nyq})`);
    }
    const wa = Math.tan((Math.PI * fc) / fs);
    const wa2 = wa * wa;
    const pairs = N >>> 1;

    for (let m = 0; m < pairs; m++) {
      const c = 2.0 * Math.sin((Math.PI * (2 * m + 1)) / (2 * N));
      const a0 = 1.0 + c * wa + wa2;
      const a1 = 2.0 * (wa2 - 1.0);
      const a2 = 1.0 - c * wa + wa2;
      if (type === 'lowpass') {
        sos.push(normalizeSection(wa2, 2.0 * wa2, wa2, a0, a1, a2));
      } else {
        sos.push(normalizeSection(1.0, -2.0, 1.0, a0, a1, a2));
      }
    }
    if ((N & 1) === 1) {
      const a0 = 1.0 + wa;
      const a1 = wa - 1.0;
      if (type === 'lowpass') {
        sos.push(normalizeSection(wa, wa, 0.0, a0, a1, 0.0));
      } else {
        sos.push(normalizeSection(1.0, -1.0, 0.0, a0, a1, 0.0));
      }
    }
    return sos;
  }

  if (type === 'bandpass') {
    if (!Array.isArray(cutoffOrBand) || cutoffOrBand.length !== 2) {
      throw new TypeError('bandpass cutoffOrBand must be [fLo, fHi]');
    }
    const fLo = Number(cutoffOrBand[0]);
    const fHi = Number(cutoffOrBand[1]);
    if (!(fLo > 0 && fHi > fLo && fHi < nyq)) {
      throw new RangeError(`Bandpass [${fLo}, ${fHi}] Hz must satisfy 0 < fLo < fHi < ${nyq}`);
    }
    const u1 = Math.tan((Math.PI * fLo) / fs);
    const u2 = Math.tan((Math.PI * fHi) / fs);
    const bw = u2 - u1;
    const w0sq = u1 * u2;
    const omega0 = 2.0 * Math.atan(Math.sqrt(w0sq));

    const pushBiquadFromZPair = (zr1, zi1, zr2, zi2) => {
      // Denominator (1 - z1 z^-1)(1 - z2 z^-1) = 1 - (z1 + z2) z^-1 + (z1*z2) z^-2
      const a1 = -(zr1 + zr2);
      const a2 = zr1 * zr2 - zi1 * zi2;
      const sec = [1.0, 0.0, -1.0, 1.0, a1, a2];
      const gain = 1.0 / Math.max(sectionMagAt(sec, omega0), 1e-30);
      sec[0] *= gain;
      sec[2] *= gain;
      sos.push(sec);
    };

    const pairs = N >>> 1;
    for (let m = 0; m < pairs; m++) {
      const ang = (Math.PI * (2 * m + N + 1)) / (2 * N);
      const pr = Math.cos(ang);
      const pi = Math.sin(ang);
      const bwr = pr * bw;
      const bwi = pi * bw;
      const [sqR, sqI] = cMul(bwr, bwi, bwr, bwi);
      const [dR, dI] = cSqrt(sqR - 4.0 * w0sq, sqI);
      const s1r = 0.5 * (bwr + dR);
      const s1i = 0.5 * (bwi + dI);
      const s2r = 0.5 * (bwr - dR);
      const s2i = 0.5 * (bwi - dI);
      const [z1r, z1i] = cDiv(1.0 + s1r, s1i, 1.0 - s1r, -s1i);
      const [z2r, z2i] = cDiv(1.0 + s2r, s2i, 1.0 - s2r, -s2i);
      pushBiquadFromZPair(z1r, z1i, z1r, -z1i);
      pushBiquadFromZPair(z2r, z2i, z2r, -z2i);
    }
    if ((N & 1) === 1) {
      // Real LP pole p = -1 -> s^2 + bw*s + w0sq = 0
      const disc = bw * bw - 4.0 * w0sq;
      if (disc < 0) {
        const sr = -0.5 * bw;
        const si = 0.5 * Math.sqrt(-disc);
        const [z1r, z1i] = cDiv(1.0 + sr, si, 1.0 - sr, -si);
        pushBiquadFromZPair(z1r, z1i, z1r, -z1i);
      } else {
        const sd = Math.sqrt(disc);
        const s1 = 0.5 * (-bw + sd);
        const s2 = 0.5 * (-bw - sd);
        pushBiquadFromZPair((1.0 + s1) / (1.0 - s1), 0.0, (1.0 + s2) / (1.0 - s2), 0.0);
      }
    }
    return sos;
  }

  throw new RangeError(`Unsupported Butterworth type: ${type}`);
}

export function rbjPeaking(f0, q, gainDb, fs) {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2.0 * Math.PI * f0) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2.0 * Math.max(q, 1e-6));
  return normalizeSection(
    1.0 + alpha * A,
    -2.0 * cos,
    1.0 - alpha * A,
    1.0 + alpha / A,
    -2.0 * cos,
    1.0 - alpha / A,
  );
}

export function rbjShelf(f0, gainDb, fs, high = false) {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2.0 * Math.PI * f0) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / Math.SQRT2; // shelf slope S = 1
  const twoSqrtAAlpha = 2.0 * Math.sqrt(A) * alpha;
  if (high) {
    return normalizeSection(
      A * ((A + 1) + (A - 1) * cos + twoSqrtAAlpha),
      -2 * A * ((A - 1) + (A + 1) * cos),
      A * ((A + 1) + (A - 1) * cos - twoSqrtAAlpha),
      (A + 1) - (A - 1) * cos + twoSqrtAAlpha,
      2 * ((A - 1) - (A + 1) * cos),
      (A + 1) - (A - 1) * cos - twoSqrtAAlpha,
    );
  }
  return normalizeSection(
    A * ((A + 1) - (A - 1) * cos + twoSqrtAAlpha),
    2 * A * ((A - 1) - (A + 1) * cos),
    A * ((A + 1) - (A - 1) * cos - twoSqrtAAlpha),
    (A + 1) + (A - 1) * cos + twoSqrtAAlpha,
    -2 * ((A - 1) + (A + 1) * cos),
    (A + 1) + (A - 1) * cos - twoSqrtAAlpha,
  );
}

export function rbjNotch(f0, q, fs) {
  const w0 = (2.0 * Math.PI * f0) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2.0 * Math.max(q, 1e-6));
  return normalizeSection(
    1.0,
    -2.0 * cos,
    1.0,
    1.0 + alpha,
    -2.0 * cos,
    1.0 - alpha,
  );
}

const SOS_BLOCK = 256;
// Digital silence lets the state decay into subnormal numbers, which many
// processors handle about ten times slower. Far below what a 32-bit sample can
// hold, and checked once per block, so the loops never reach them.
const SOS_SILENT = 1e-50;

/** Filters `src` into `dst`, which may be the same array. In blocks, so that an hour of sound needs no 64-bit copy. */
function sosfiltInto(sos, src, dst, backwards = false, steady = false, state = new Float64Array(2 * sos.length)) {
  const n = src.length;
  const nSec = sos.length;
  if (nSec === 0) {
    if (dst !== src) dst.set(src);
    return;
  }
  const buf = nSec > 1 ? new Float64Array(SOS_BLOCK) : null;
  for (let start = 0; start < n; start += SOS_BLOCK) {
    const m = Math.min(SOS_BLOCK, n - start);
    const first = backwards ? n - 1 - start : start;
    const step = backwards ? -1 : 1;
    for (let s = 0; s < nSec; s++) {
      const sec = sos[s];
      const a0 = sec[3];
      const b0 = sec[0] / a0;
      const b1 = sec[1] / a0;
      const b2 = sec[2] / a0;
      const a1 = sec[4] / a0;
      const a2 = sec[5] / a0;
      let z1 = state[2 * s];
      let z2 = state[2 * s + 1];
      // Start both passes of a zero-phase filter in equilibrium at the reflected edge.
      if (steady && !start) {
        const x0 = s === 0 ? src[first] : buf[0];
        const dc = x0 * (b0 + b1 + b2) / Math.max(1e-18, 1 + a1 + a2);
        z1 = dc - b0 * x0;
        z2 = b2 * x0 - a2 * dc;
      }
      if (s === 0 && s === nSec - 1) {
        for (let i = 0; i < m; i++) {
          const idx = first + step * i;
          const x = src[idx];
          const y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2;
          z2 = b2 * x - a2 * y;
          dst[idx] = y;
        }
      } else if (s === 0) {
        for (let i = 0; i < m; i++) {
          const x = src[first + step * i];
          const y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2;
          z2 = b2 * x - a2 * y;
          buf[i] = y;
        }
      } else if (s === nSec - 1) {
        for (let i = 0; i < m; i++) {
          const x = buf[i];
          const y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2;
          z2 = b2 * x - a2 * y;
          dst[first + step * i] = y;
        }
      } else {
        for (let i = 0; i < m; i++) {
          const x = buf[i];
          const y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2;
          z2 = b2 * x - a2 * y;
          buf[i] = y;
        }
      }
      const silent = Math.abs(z1) < SOS_SILENT && Math.abs(z2) < SOS_SILENT;
      state[2 * s] = silent ? 0 : z1;
      state[2 * s + 1] = silent ? 0 : z2;
    }
  }
}

export function sosfilt(sos, audio) {
  if (!audio || audio.length === 0) return new Float32Array(0);
  if (!sos || sos.length === 0) return audio instanceof Float32Array ? audio.slice() : Float32Array.from(audio);
  const out = new Float32Array(audio.length);
  sosfiltInto(sos, audio, out);
  return out;
}

/** Sum of squares by hop, carrying the filter state through every block.
 * The detector keeps at most ~1.5 s of temporary audio at 48 kHz. */
export function filteredEnergy(sos, audio, hop, includeTail = false, state = new Float64Array(2 * sos.length)) {
  const n = Math.max(1, includeTail ? Math.ceil(audio.length / hop) : Math.floor(audio.length / hop));
  const out = new Float64Array(n);
  const batch = Math.max(1, Math.floor(65536 / hop));
  const buf = new Float32Array(Math.min(audio.length, batch * hop));
  for (let b = 0; b < n; b += batch) {
    const end = Math.min(n, b + batch);
    const chunk = audio.subarray(b * hop, end * hop);
    sosfiltInto(sos, chunk, buf, false, false, state);
    for (let j = b; j < end; j++) {
      const start = (j - b) * hop;
      const stop = Math.min(chunk.length, start + hop);
      let sum = 0;
      for (let i = start; i < stop; i++) sum += buf[i] * buf[i];
      out[j] = sum;
    }
  }
  return out;
}

/** De Man bilinear design. At 48 kHz these are the two sections in
 * BS.1770 Annex 1. Measure delivery rates directly without resampling. */
export function kWeighting(sr) {
  let k = Math.tan(Math.PI * 1681.974450955533 / sr);
  let q = 0.7071752369554196;
  const vh = dbToLin(3.999843853973347);
  const vb = vh ** 0.4996667741545416;
  const shelf = [vh + vb * k / q + k * k, 2 * (k * k - vh), vh - vb * k / q + k * k,
    1 + k / q + k * k, 2 * (k * k - 1), 1 - k / q + k * k];
  k = Math.tan(Math.PI * 38.13547087602444 / sr);
  q = 0.5003270373238773;
  const a0 = 1 + k / q + k * k;
  return [shelf.map(v => v / shelf[3]), [1, -2, 1, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]];
}

export function sosfiltfilt(sos, audio, extension = 3 * (2 * (sos?.length || 0) + 1)) {
  const n = audio ? audio.length : 0;
  if (n === 0) return new Float32Array(0);
  if (!sos || sos.length === 0 || n <= 1) {
    return audio instanceof Float32Array ? audio.slice() : Float32Array.from(audio);
  }
  // Keep the extension separate so the worker can transfer the whole
  // output buffer, including after a zero-phase filter on a long track.
  const padlen = Math.min(Math.max(0, Math.round(extension)), n - 1);
  const edge = new Float32Array(padlen);
  const buf = new Float32Array(n);
  const state = new Float64Array(2 * sos.length);
  const x0 = audio[0];
  const xLast = audio[n - 1];
  for (let k = 0; k < padlen; k++) {
    edge[k] = 2.0 * x0 - audio[padlen - k];
  }
  sosfiltInto(sos, edge, edge, false, true, state);
  sosfiltInto(sos, audio, buf, false, !padlen, state);
  for (let k = 0; k < padlen; k++) {
    edge[k] = 2.0 * xLast - audio[n - 2 - k];
  }
  sosfiltInto(sos, edge, edge, false, false, state);
  state.fill(0);
  sosfiltInto(sos, edge, edge, true, true, state);
  sosfiltInto(sos, buf, buf, true, !padlen, state);
  return buf;
}

// ---------------------------------------------------------------------------
// Kaiser-windowed sinc resampler
// ---------------------------------------------------------------------------

function besselI0(x) {
  const half = 0.5 * x;
  const hh = half * half;
  let sum = 1.0;
  let term = 1.0;
  for (let k = 1; k < 40; k++) {
    term *= hh / (k * k);
    sum += term;
    if (term <= sum * 1e-15) break;
  }
  return sum;
}

function gcd(a, b) {
  let x = Math.abs(a | 0);
  let y = Math.abs(b | 0);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function buildPhaseCoeffs(frac, half, fc, beta, invI0Beta) {
  const taps = 2 * half + 1;
  const coeffs = new Float64Array(taps);
  let sum = 0.0;
  for (let j = -half; j <= half; j++) {
    const dist = j - frac;
    const u = dist / half;
    const w = Math.abs(u) <= 1.0 ? besselI0(beta * Math.sqrt(Math.max(0.0, 1.0 - u * u))) * invI0Beta : 0.0;
    const x = Math.PI * fc * dist;
    const s = Math.abs(x) < 1e-12 ? fc : Math.sin(x) / (Math.PI * dist);
    const c = w * s;
    coeffs[j + half] = c;
    sum += c;
  }
  if (sum !== 0.0) {
    const invSum = 1.0 / sum;
    for (let i = 0; i < taps; i++) coeffs[i] *= invSum;
  }
  return coeffs;
}

const resamplePlans = new Map();

export function resampleAudio(audio, srcSr, dstSr, analysisOnly = false) {
  const n = audio ? audio.length : 0;
  if (n === 0) return new Float32Array(0);
  if (!(srcSr > 0 && dstSr > 0)) {
    throw new RangeError(`Sample rates must be positive: ${srcSr} -> ${dstSr}`);
  }
  if (srcSr === dstSr) {
    return audio instanceof Float32Array ? audio.slice() : Float32Array.from(audio);
  }
  const outLen = Math.max(1, Math.round((n * dstSr) / srcSr));
  if (n === 1) return new Float32Array(outLen).fill(audio[0]);

  const ratio = dstSr / srcSr;
  // Match a high-quality audio converter's ~91% pass band and >100 dB
  // rejection. The low-frequency hum detector needs only the middle of
  // its passband and uses a shorter kernel. Never use that for delivery.
  const bandwidth = Math.min(1, ratio);
  const fc = (analysisOnly ? 0.9 : 0.956) * bandwidth;
  const beta = analysisOnly ? 7 : 11;
  const invI0Beta = 1.0 / besselI0(beta);
  const half = Math.min(analysisOnly ? 180 : 1200, Math.ceil((analysisOnly ? 42 : 164) / bandwidth));
  const taps = 2 * half + 1;

  const g = gcd(Math.round(srcSr), Math.round(dstSr));
  const up = Math.round(dstSr) / g;
  const down = Math.round(srcSr) / g;
  const exactPoly = Number.isInteger(srcSr) && Number.isInteger(dstSr) && up <= 512;

  const nPhases = exactPoly ? up : 256;
  const tableLen = exactPoly ? nPhases : nPhases + 1;
  const key = `${srcSr}/${dstSr}/${analysisOnly}`;
  let phases = resamplePlans.get(key);
  if (!phases) {
    phases = new Array(tableLen);
    for (let p = 0; p < tableLen; p++) phases[p] = buildPhaseCoeffs(p / nPhases, half, fc, beta, invI0Beta);
    if (taps * tableLen <= 160000) {
      if (resamplePlans.size >= 4) resamplePlans.delete(resamplePlans.keys().next().value);
      resamplePlans.set(key, phases);
    }
  }

  const out = new Float32Array(outLen);
  const reflectIdx = (idx) => {
    if (idx >= 0 && idx < n) return idx;
    const period = 2 * (n - 1);
    let m = ((idx % period) + period) % period;
    if (m >= n) m = period - m;
    return m;
  };

  if (exactPoly) {
    const lastTap = taps - 1;
    const symEnd = half & ~7;
    const fullEnd = taps & ~3;
    for (let i = 0; i < outLen; i++) {
      const num = i * down;
      const base = Math.floor(num / up);
      const rem = num - base * up;
      const c = phases[rem];
      const lo = base - half;
      if (lo >= 0 && lo + taps <= n) {
        if (rem === 0) {
          // Integer phase kernel is strictly symmetric: fold taps to cut multiplies in half.
          const hi = lo + lastTap;
          let a0 = 0.0, a1 = 0.0, a2 = 0.0, a3 = 0.0;
          let a4 = 0.0, a5 = 0.0, a6 = 0.0, a7 = 0.0;
          let t = 0;
          for (; t < symEnd; t += 8) {
            a0 += (audio[lo + t] + audio[hi - t]) * c[t];
            a1 += (audio[lo + t + 1] + audio[hi - t - 1]) * c[t + 1];
            a2 += (audio[lo + t + 2] + audio[hi - t - 2]) * c[t + 2];
            a3 += (audio[lo + t + 3] + audio[hi - t - 3]) * c[t + 3];
            a4 += (audio[lo + t + 4] + audio[hi - t - 4]) * c[t + 4];
            a5 += (audio[lo + t + 5] + audio[hi - t - 5]) * c[t + 5];
            a6 += (audio[lo + t + 6] + audio[hi - t - 6]) * c[t + 6];
            a7 += (audio[lo + t + 7] + audio[hi - t - 7]) * c[t + 7];
          }
          for (; t < half; t++) a0 += (audio[lo + t] + audio[hi - t]) * c[t];
          out[i] = (a0 + a1) + (a2 + a3) + (a4 + a5) + (a6 + a7) + audio[base] * c[half];
        } else {
          let a0 = 0.0, a1 = 0.0, a2 = 0.0, a3 = 0.0;
          let t = 0;
          for (; t < fullEnd; t += 4) {
            a0 += audio[lo + t] * c[t];
            a1 += audio[lo + t + 1] * c[t + 1];
            a2 += audio[lo + t + 2] * c[t + 2];
            a3 += audio[lo + t + 3] * c[t + 3];
          }
          for (; t < taps; t++) a0 += audio[lo + t] * c[t];
          out[i] = a0 + a1 + a2 + a3;
        }
      } else {
        let acc = 0.0;
        for (let t = 0; t < taps; t++) acc += audio[reflectIdx(lo + t)] * c[t];
        out[i] = acc;
      }
    }
  } else {
    const invRatio = srcSr / dstSr;
    const fullEnd = taps & ~3;
    for (let i = 0; i < outLen; i++) {
      const pos = i * invRatio;
      const base = Math.floor(pos);
      const pf = (pos - base) * nPhases;
      const p0 = Math.min(nPhases - 1, Math.floor(pf));
      const alpha = pf - p0;
      const c0 = phases[p0];
      const c1 = phases[p0 + 1];
      let acc0 = 0.0;
      let acc1 = 0.0;
      const lo = base - half;
      if (lo >= 0 && lo + taps <= n) {
        let a00 = 0.0, a01 = 0.0, a02 = 0.0, a03 = 0.0;
        let a10 = 0.0, a11 = 0.0, a12 = 0.0, a13 = 0.0;
        let t = 0;
        for (; t < fullEnd; t += 4) {
          const s0 = audio[lo + t], s1 = audio[lo + t + 1], s2 = audio[lo + t + 2], s3 = audio[lo + t + 3];
          a00 += s0 * c0[t];     a10 += s0 * c1[t];
          a01 += s1 * c0[t + 1]; a11 += s1 * c1[t + 1];
          a02 += s2 * c0[t + 2]; a12 += s2 * c1[t + 2];
          a03 += s3 * c0[t + 3]; a13 += s3 * c1[t + 3];
        }
        acc0 = a00 + a01 + a02 + a03;
        acc1 = a10 + a11 + a12 + a13;
        for (; t < taps; t++) {
          const s = audio[lo + t];
          acc0 += s * c0[t];
          acc1 += s * c1[t];
        }
      } else {
        for (let t = 0; t < taps; t++) {
          const s = audio[reflectIdx(lo + t)];
          acc0 += s * c0[t];
          acc1 += s * c1[t];
        }
      }
      out[i] = acc0 + (acc1 - acc0) * alpha;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// WAV fallback decoder + waveform peaks
// ---------------------------------------------------------------------------

function readFourCC(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/** Measure polarity across the whole recording, including when a file is read
 * a block at a time. Never switch polarity in the middle of a conversation. */
export function monoMix(channels, frames) {
  const samples = new Float32Array(frames);
  let l = 0, r = 0, ll = 0, rr = 0, lr = 0;
  function add(read, offset, count, invert) {
    if (channels === 2 && !invert) {
      for (let i = 0; i < count; i++) {
        const a = read(i, 0), b = read(i, 1);
        samples[offset + i] = (a + b) / 2;
        l += a;
        r += b;
        ll += a * a;
        rr += b * b;
        lr += a * b;
      }
    } else if (invert) {
      for (let i = 0; i < count; i++) samples[offset + i] = (read(i, 0) - read(i, 1)) / 2;
    } else {
      for (let i = 0; i < count; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += read(i, c);
        samples[offset + i] = sum / channels;
      }
    }
  }
  function finish(count = frames) {
    if (channels !== 2 || count <= 0) return { samples, note: '' };
    if ((ll === 0) !== (rr === 0)) {
      for (let i = 0; i < count; i++) samples[i] *= 2;
      return { samples, note: ll === 0 ? 'Right mic only' : 'Left mic only' };
    }
    const scale = Math.sqrt(Math.max(0, ll - l * l / count) * Math.max(0, rr - r * r / count));
    const inverted = scale > 1e-12 && (lr - l * r / count) < -0.6 * scale;
    return { samples, note: inverted ? 'Polarity corrected' : '', inverted };
  }
  return { add, finish };
}

export function downmix(channels, frames, read) {
  const mix = monoMix(channels, frames);
  mix.add(read, 0, frames, false);
  const { samples, note, inverted } = mix.finish();
  if (inverted) mix.add(read, 0, frames, true);
  return { samples, note };
}

function wavHeader(view, fileSize) {
  if (view.byteLength < 12 || !['RIFF', 'RF64', 'BW64'].includes(readFourCC(view, 0)) || readFourCC(view, 8) !== 'WAVE') {
    throw new Error('Invalid WAV: missing RIFF/WAVE header');
  }
  let audioFormat, channels, sampleRate, bits, blockAlign, dataOffset, dataSize, size64;
  for (let off = 12; off + 8 <= view.byteLength;) {
    const id = readFourCC(view, off);
    const size = view.getUint32(off + 4, true);
    const payload = off + 8;
    if (id === 'ds64' && size >= 28 && payload + 28 <= view.byteLength) {
      size64 = Number(view.getBigUint64(payload + 8, true));
    } else if (id === 'fmt ' && size >= 16 && payload + 16 <= view.byteLength) {
      audioFormat = view.getUint16(payload, true);
      channels = view.getUint16(payload + 2, true);
      sampleRate = view.getUint32(payload + 4, true);
      blockAlign = view.getUint16(payload + 12, true);
      bits = view.getUint16(payload + 14, true);
      if (audioFormat === 0xfffe && size >= 40 && payload + 40 <= view.byteLength) {
        const isBaseGuid =
          view.getUint16(payload + 26, true) === 0 &&
          view.getUint32(payload + 28, true) === 0x00100000 &&
          view.getUint32(payload + 32, true) === 0xaa000080 &&
          view.getUint32(payload + 36, true) === 0x719b3800;
        if (isBaseGuid) audioFormat = view.getUint16(payload + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = payload;
      const rawSize = size === 0xffffffff && Number.isFinite(size64) && size64 > 0 ? size64 : size;
      const maxFileSize = Number.isFinite(fileSize) ? fileSize : view.byteLength;
      dataSize = Math.max(0, Math.min(rawSize, Math.max(0, maxFileSize - payload)));
      if (audioFormat) break;
      off = payload + rawSize + (rawSize & 1);
      continue;
    }
    off = payload + size + (size & 1);
  }
  if (!dataOffset || !channels || !(sampleRate >= 8000 && sampleRate <= 192000) || !bits) {
    throw new Error('Invalid WAV: missing fmt or data chunk');
  }
  if (blockAlign < channels * bits / 8) throw new Error('Invalid WAV channel layout');
  let sample;
  if (audioFormat === 1) {
    if (bits === 8) sample = (v, p) => (v.getUint8(p) - 128) / 128;
    if (bits === 16) sample = (v, p) => v.getInt16(p, true) / 32768;
    if (bits === 24) sample = (v, p) => ((v.getInt8(p + 2) << 16) | v.getUint16(p, true)) / 8388608;
    if (bits === 32) sample = (v, p) => v.getInt32(p, true) / 2147483648;
  } else if (audioFormat === 3) {
    if (bits === 32) sample = (v, p) => v.getFloat32(p, true);
    if (bits === 64) sample = (v, p) => v.getFloat64(p, true);
  }
  if (!sample) throw new Error(`Unsupported WAV format: ${audioFormat}, ${bits} bit`);
  const frames = Math.floor(dataSize / blockAlign);
  if (!Number.isSafeInteger(frames) || frames < 0) throw new Error('Invalid WAV length');
  const reader = (data, base) => (i, c) => {
    const value = sample(data, base + i * blockAlign + c * (bits / 8));
    return Number.isFinite(value) ? value : 0;
  };
  return { sampleRate, channels, frames, dataOffset, blockAlign, reader };
}

export function decodeWavFallback(arrayBuffer) {
  const view = arrayBuffer instanceof ArrayBuffer ? new DataView(arrayBuffer)
    : new DataView(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
  const { sampleRate, channels, frames, dataOffset, reader } = wavHeader(view, view.byteLength);
  return { sampleRate, channels, ...downmix(channels, frames, reader(view, dataOffset)) };
}

// Keep only mono samples and one short piece of the original PCM in memory.
// Yield between reads so a long import can paint progress and respond to input.
export async function readWavFile(file, onProgress) {
  const header = await file.slice(0, 131072).arrayBuffer();
  let info;
  try { info = wavHeader(new DataView(header), file.size); }
  catch { return null; } // Compressed audio or an unusually long header. Try the platform decoder.
  const { sampleRate, channels, frames, dataOffset, blockAlign, reader } = info;
  const mix = monoMix(channels, frames);
  const blockFrames = Math.max(1, Math.floor(524288 / blockAlign));
  async function read(invert) {
    for (let i = 0; i < frames; i += blockFrames) {
      const n = Math.min(frames - i, blockFrames);
      const start = dataOffset + i * blockAlign;
      const buffer = await file.slice(start, start + n * blockAlign).arrayBuffer();
      mix.add(reader(new DataView(buffer), 0), i, n, invert);
      onProgress?.((i + n) / frames, invert);
    }
  }
  await read(false);
  const { samples, note, inverted } = mix.finish();
  if (inverted) await read(true);
  return { samples, sampleRate, channels, note };
}

/** Decode via promise or legacy callback form, normalizing Safari's null rejections to Error. */
export function decodeAudioDataSafe(ctx, buffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (decoded) => {
      if (settled) return;
      settled = true;
      if (decoded) resolve(decoded);
      else reject(new Error('Empty audio buffer'));
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(err ? String(err) : 'Audio decoding failed'));
    };
    try {
      const maybePromise = ctx.decodeAudioData(buffer, ok, fail);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(ok, fail);
      }
    } catch (err) {
      fail(err);
    }
  });
}
