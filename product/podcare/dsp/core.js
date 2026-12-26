/**
 * Podcare Web Studio — Core configuration, strength curves, and DSP primitives.
 * Zero-build ES module mirroring src/podcare/config.py and src/podcare/dsp.py.
 */

export const DEFAULT_STAGE_ORDER = Object.freeze([
  'dropouts',
  'repair',
  'dethump',
  'dehum',
  'align',
  'plosives',
  'denoise',
  'dereverb',
  'tonebalance',
  'declick',
  'deess',
  'resonance',
  'clarity',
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
  outSr: 44100,
  outFormat: 'wav16',
  lossyBitrate: 192000,
  nocut: false,
  strength: 0.8,
  keepSnapshots: false,
  declip: true,
  hpfHz: 80,
  dropouts: true,
  dethump: true,
  dehum: true,
  align: true,
  alignWindowS: 300,
  alignMinConfidence: 12,
  plosives: true,
  plosiveMaxHz: 150,
  denoise: true,
  denoiseEngine: 'neural', // 'neural' (DeepFilterNet3 WASM) | 'spectral' (fast MMSE-LSA)
  denoiseDryDb: -15,
  dereverb: true,
  dereverbChunkS: 15,
  wpeDelay: 3,
  tonebalance: true,
  declick: true,
  deess: true,
  deessLoHz: 4500,
  deessHiHz: 9500,
  resonance: true,
  clarity: true,
  gate: true,
  levelTargetDbfs: -20,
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
  'keepSnapshots',
  'declip',
  'dropouts',
  'dethump',
  'dehum',
  'align',
  'plosives',
  'denoise',
  'dereverb',
  'tonebalance',
  'declick',
  'deess',
  'resonance',
  'clarity',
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
  'plosiveMaxHz',
  'denoiseDryDb',
  'dereverbChunkS',
  'wpeDelay',
  'deessLoHz',
  'deessHiHz',
  'levelTargetDbfs',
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
    cfg.denoiseEngine = eng === 'spectral' ? 'spectral' : 'neural';
  }

  cfg.sr = Math.max(8000, Math.round(cfg.sr));
  cfg.outSr = Math.max(8000, Math.round(cfg.outSr));
  cfg.lossyBitrate = Math.max(32000, Math.round(cfg.lossyBitrate));
  cfg.strength = clamp(cfg.strength, 0, 1);
  cfg.hpfHz = Math.max(0, cfg.hpfHz);
  cfg.alignWindowS = Math.max(1, cfg.alignWindowS);
  cfg.alignMinConfidence = Math.max(0, cfg.alignMinConfidence);
  cfg.plosiveMaxHz = clamp(cfg.plosiveMaxHz, 20, cfg.sr * 0.45);
  cfg.dereverbChunkS = Math.max(1, cfg.dereverbChunkS);
  cfg.wpeDelay = Math.round(cfg.wpeDelay);
  cfg.deessLoHz = clamp(cfg.deessLoHz, 1000, cfg.sr * 0.48);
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

function stageStrength(cfg, stageId) {
  const o = getOverride(cfg, stageId, 'strength');
  if (o !== undefined) return clamp(o, 0, 1);
  if (Number.isFinite(cfg?.s)) return clamp(cfg.s, 0, 1);
  if (Number.isFinite(cfg?.strength)) return clamp(cfg.strength, 0, 1);
  return DEFAULT_CONFIG.strength;
}

export function dehumMaxHarmonics(cfg) {
  const o = getOverride(cfg, 'dehum', 'maxHarmonics');
  if (o !== undefined) return Math.max(0, Math.round(o));
  return Math.round(lerp(0.0, 12.0, stageStrength(cfg, 'dehum')));
}

export function dehumMarginDb(cfg) {
  const o = getOverride(cfg, 'dehum', 'marginDb');
  if (o !== undefined) return o;
  return lerp(20.0, 6.0, stageStrength(cfg, 'dehum'));
}

export function repairDeclickThreshold(cfg) {
  const o = getOverride(cfg, 'repair', 'declickThreshold');
  if (o !== undefined) return o;
  return lerp(12.0, 6.0, stageStrength(cfg, 'repair'));
}

export function repairDeclipThreshold(cfg) {
  const o = getOverride(cfg, 'repair', 'declipThreshold');
  if (o !== undefined) return o;
  return lerp(14.0, 6.0, stageStrength(cfg, 'repair'));
}

export function dfAttenLimDb(cfg) {
  const o = getOverride(cfg, 'denoise', 'attenLimDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 60.0, stageStrength(cfg, 'denoise'));
}

export function eqCorrection(cfg) {
  const o = getOverride(cfg, 'tonebalance', 'correction');
  if (o !== undefined) return o;
  return stageStrength(cfg, 'tonebalance') / 3.0;
}

export function declickCrest(cfg) {
  const o = getOverride(cfg, 'declick', 'crest');
  if (o !== undefined) return o;
  return lerp(40.0, 8.0, stageStrength(cfg, 'declick'));
}

export function wpeTaps(cfg) {
  const o = getOverride(cfg, 'dereverb', 'taps');
  if (o !== undefined) return Math.max(1, Math.round(o));
  return Math.round(lerp(6, 10, stageStrength(cfg, 'dereverb')));
}

export function wpeIterations(cfg) {
  const o = getOverride(cfg, 'dereverb', 'iterations');
  if (o !== undefined) return Math.max(1, Math.round(o));
  return Math.round(lerp(1, 2, stageStrength(cfg, 'dereverb')));
}

export function dropoutMaxGapMs(cfg) {
  const o = getOverride(cfg, 'dropouts', 'maxGapMs');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 50.0, stageStrength(cfg, 'dropouts'));
}

export function dethumpMarginDb(cfg) {
  const o = getOverride(cfg, 'dethump', 'marginDb');
  if (o !== undefined) return o;
  return lerp(18.0, 6.0, stageStrength(cfg, 'dethump'));
}

export function dethumpDepthDb(cfg) {
  const o = getOverride(cfg, 'dethump', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 12.0, stageStrength(cfg, 'dethump'));
}

export function clarityAmountDb(cfg) {
  const o = getOverride(cfg, 'clarity', 'amountDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 3.0, stageStrength(cfg, 'clarity'));
}

export function resonanceMarginDb(cfg) {
  const o = getOverride(cfg, 'resonance', 'marginDb');
  if (o !== undefined) return o;
  return lerp(18.0, 6.0, stageStrength(cfg, 'resonance'));
}

export function resonanceMaxCutDb(cfg) {
  const o = getOverride(cfg, 'resonance', 'maxCutDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 10.0, stageStrength(cfg, 'resonance'));
}

export function effExciterAmount(cfg) {
  const o = getOverride(cfg, 'master', 'exciterAmount');
  if (o !== undefined) return Math.max(0, o);
  if (Number.isFinite(cfg?.exciterAmount)) return cfg.exciterAmount;
  return lerp(0.0, 1.0, stageStrength(cfg, 'master'));
}

export function plosiveBurstMult(cfg) {
  const o = getOverride(cfg, 'plosives', 'burstMult');
  if (o !== undefined) return o;
  return lerp(24.0, 4.0, stageStrength(cfg, 'plosives'));
}

export function plosiveDominance(cfg) {
  const o = getOverride(cfg, 'plosives', 'dominance');
  if (o !== undefined) return o;
  return lerp(0.8, 0.4, stageStrength(cfg, 'plosives'));
}

export function plosiveTargetMult(cfg) {
  const o = getOverride(cfg, 'plosives', 'targetMult');
  if (o !== undefined) return o;
  return lerp(8.0, 3.0, stageStrength(cfg, 'plosives'));
}

export function deessRatio(cfg) {
  const o = getOverride(cfg, 'deess', 'ratio');
  if (o !== undefined) return o;
  return lerp(0.9, 0.3, stageStrength(cfg, 'deess'));
}

export function deessMaxDb(cfg) {
  const o = getOverride(cfg, 'deess', 'maxDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 14.0, stageStrength(cfg, 'deess'));
}

export function gateDepthDb(cfg) {
  const o = getOverride(cfg, 'gate', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 24.0, stageStrength(cfg, 'gate'));
}

export function breathDepthDb(cfg) {
  const o = getOverride(cfg, 'breath', 'depthDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 14.0, stageStrength(cfg, 'breath'));
}

export function effMaxPause(cfg) {
  const maxO = getOverride(cfg, 'tighten', 'maxPauseS');
  const maxVal = maxO !== undefined ? maxO : (Number.isFinite(cfg?.maxPauseS) ? cfg.maxPauseS : null);
  if (maxVal !== null) return maxVal;
  const derived = lerp(4.0, 1.0, stageStrength(cfg, 'tighten'));
  const targetO = getOverride(cfg, 'tighten', 'targetPauseS');
  const targetVal = targetO !== undefined ? targetO : (Number.isFinite(cfg?.targetPauseS) ? cfg.targetPauseS : null);
  if (targetVal !== null) {
    return Math.max(derived, 2.0 * targetVal);
  }
  return derived;
}

export function effTargetPause(cfg) {
  const targetO = getOverride(cfg, 'tighten', 'targetPauseS');
  const targetVal = targetO !== undefined ? targetO : (Number.isFinite(cfg?.targetPauseS) ? cfg.targetPauseS : null);
  if (targetVal !== null) return targetVal;
  const derived = lerp(1.2, 0.4, stageStrength(cfg, 'tighten'));
  const maxO = getOverride(cfg, 'tighten', 'maxPauseS');
  const maxVal = maxO !== undefined ? maxO : (Number.isFinite(cfg?.maxPauseS) ? cfg.maxPauseS : null);
  if (maxVal !== null) {
    return Math.min(derived, 0.5 * maxVal);
  }
  return derived;
}

export function levelerRangeDb(cfg) {
  const o = getOverride(cfg, 'leveler', 'rangeDb');
  if (o !== undefined) return Math.max(0, o);
  return lerp(0.0, 8.0, stageStrength(cfg, 'leveler'));
}

export function compRatio(cfg) {
  const o = getOverride(cfg, 'master', 'compRatio');
  if (o !== undefined) return Math.max(1.0, o);
  return lerp(1.0, 3.5, stageStrength(cfg, 'master'));
}

export function compThreshold(cfg) {
  const o = getOverride(cfg, 'master', 'compThreshold');
  if (o !== undefined) return clamp(o, 1e-4, 1.0);
  return lerp(0.30, 0.10, stageStrength(cfg, 'master'));
}

// ---------------------------------------------------------------------------
// Envelopes, filters, morphology, intervals, chunking
// ---------------------------------------------------------------------------

export function blockRms(audio, hop) {
  if (!audio || audio.length === 0) {
    return new Float32Array([Math.sqrt(1e-20)]);
  }
  const h = Math.max(1, hop | 0);
  const nBlocks = Math.floor(audio.length / h);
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
    for (let i = 0; i < h; i++) {
      const v = audio[base + i];
      sum += v * v;
    }
    out[b] = Math.sqrt(sum / h + 1e-20);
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

export function minimumFilter1d(arr, size) {
  const n = arr ? arr.length : 0;
  if (n === 0) return new Float64Array(0);
  const k = Math.max(1, size | 0);
  if (k <= 1) return Float64Array.from(arr);

  const out = new Float64Array(n);
  const half = Math.floor(k / 2);
  const right = k - 1 - half;
  // Monotonic increasing deque of indices
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let nextPush = 0;

  for (let i = 0; i < n; i++) {
    const winLo = Math.max(0, i - half);
    const winHi = Math.min(n - 1, i + right);
    while (nextPush <= winHi) {
      const val = arr[nextPush];
      while (tail > head && arr[deque[tail - 1]] >= val) tail--;
      deque[tail++] = nextPush++;
    }
    while (head < tail && deque[head] < winLo) head++;
    out[i] = arr[deque[head]];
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
  let total = 0;
  for (const seg of segments || []) {
    if (seg && seg.length > 0) {
      nonEmpty.push(seg);
      total += seg.length;
    }
  }
  if (nonEmpty.length === 0) return new Float32Array(0);
  const out = new Float32Array(total);
  out.set(nonEmpty[0], 0);
  let pos = nonEmpty[0].length;
  const xfInt = Math.max(0, xf | 0);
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
  return pos === out.length ? out : out.slice(0, pos);
}

export function removeIntervals(audio, sr, intervals, xfadeS = 0.015) {
  if (!intervals || intervals.length === 0) return audio;
  const n = audio.length;
  const xf = Math.max(2, Math.trunc(xfadeS * sr));
  const segments = [];
  let pos = 0;
  for (const [s, e] of intervals) {
    const sI = clamp(Math.round(s * sr), 0, n);
    const eI = clamp(Math.round(e * sr), sI, n);
    if (eI <= sI) continue;
    if (sI > pos) segments.push(audio.subarray(pos, sI));
    pos = eI;
  }
  if (pos < n) segments.push(audio.subarray(pos));
  if (segments.length === 0) return new Float32Array(0);
  return crossfadeConcat(segments, xf);
}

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
  const weight = new Float32Array(nTotal);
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
    const n = Math.min(overlap, len);
    const fadeIn = start > 0 && n > 0;
    const fadeOut = end < nTotal && n > 0;
    const denom = n > 1 ? n - 1 : 1;

    for (let i = 0; i < len; i++) {
      let w = 1.0;
      if (fadeIn && i < n) {
        w = n > 1 ? i / denom : 0.0;
      }
      if (fadeOut && i >= len - n) {
        const idx = i - (len - n);
        const wOut = n > 1 ? 1.0 - idx / denom : 1.0;
        if (wOut < w) w = wOut;
      }
      out[start + i] += piece[i] * w;
      weight[start + i] += w;
    }

    done++;
    onProgress?.(done, nChunks);
    if (end === nTotal) break;
    start += chunk;
  }

  for (let i = 0; i < nTotal; i++) {
    out[i] /= Math.max(weight[i], 1e-9);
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

function fftInPlace(re, im, n, inverse, plan) {
  const { bitrev, cosTable, sinTable } = plan;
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
  const sign = inverse ? -1 : 1;
  for (let size = 2; size <= n; size <<= 1) {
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

export function stft(audio, { nfft, hop, sr = 48000 }) {
  const plan = getFftPlan(nfft);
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
  const bufRe = new Float64Array(nfft);
  const bufIm = new Float64Array(nfft);

  for (let f = 0; f < nFrames; f++) {
    const start = f * h - pad;
    for (let k = 0; k < nfft; k++) {
      const idx = start + k;
      bufRe[k] = idx >= 0 && idx < n ? audio[idx] * win[k] : 0.0;
      bufIm[k] = 0.0;
    }
    fftInPlace(bufRe, bufIm, nfft, false, plan);
    const base = f * nBins;
    re.set(bufRe.subarray(0, nBins), base);
    im.set(bufIm.subarray(0, nBins), base);
  }

  const freqs = new Float32Array(nBins);
  const df = sr / nfft;
  for (let k = 0; k < nBins; k++) freqs[k] = k * df;

  return { re, im, nBins, nFrames, freqs };
}

export function istft(re, im, nBins, nFrames, { nfft, hop, length } = {}) {
  const plan = getFftPlan(nfft);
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
  const bufRe = new Float64Array(nfft);
  const bufIm = new Float64Array(nfft);
  const half = nfft >>> 1;
  const copyBins = Math.min(nBins, half + 1);

  for (let f = 0; f < nFrames; f++) {
    const base = f * nBins;
    bufRe.fill(0);
    bufIm.fill(0);
    for (let k = 0; k < copyBins; k++) {
      bufRe[k] = re[base + k];
      bufIm[k] = im ? im[base + k] : 0.0;
    }
    bufIm[0] = 0.0;
    bufIm[half] = 0.0;
    for (let k = 1; k < half; k++) {
      bufRe[nfft - k] = bufRe[k];
      bufIm[nfft - k] = -bufIm[k];
    }
    fftInPlace(bufRe, bufIm, nfft, true, plan);
    const start = f * h;
    for (let k = 0; k < nfft; k++) {
      const w = win[k];
      acc[start + k] += bufRe[k] * w;
      wSum[start + k] += w * w;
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

function sosfiltInPlace64(sos, buf) {
  const n = buf.length;
  for (let s = 0; s < sos.length; s++) {
    const sec = sos[s];
    const a0 = sec[3];
    const b0 = sec[0] / a0;
    const b1 = sec[1] / a0;
    const b2 = sec[2] / a0;
    const a1 = sec[4] / a0;
    const a2 = sec[5] / a0;
    let z1 = 0.0;
    let z2 = 0.0;
    for (let i = 0; i < n; i++) {
      const x = buf[i];
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      buf[i] = y;
    }
  }
}

export function sosfilt(sos, audio) {
  if (!audio || audio.length === 0) return new Float32Array(0);
  if (!sos || sos.length === 0) return audio instanceof Float32Array ? audio.slice() : Float32Array.from(audio);
  const buf = Float64Array.from(audio);
  sosfiltInPlace64(sos, buf);
  return Float32Array.from(buf);
}

export function sosfiltfilt(sos, audio) {
  const n = audio ? audio.length : 0;
  if (n === 0) return new Float32Array(0);
  if (!sos || sos.length === 0 || n <= 1) {
    return audio instanceof Float32Array ? audio.slice() : Float32Array.from(audio);
  }
  const padlen = Math.min(3 * (2 * sos.length + 1), n - 1);
  const total = n + 2 * padlen;
  const buf = new Float64Array(total);
  const x0 = audio[0];
  const xLast = audio[n - 1];
  for (let k = 0; k < padlen; k++) {
    buf[k] = 2.0 * x0 - audio[padlen - k];
  }
  for (let i = 0; i < n; i++) {
    buf[padlen + i] = audio[i];
  }
  for (let k = 0; k < padlen; k++) {
    buf[padlen + n + k] = 2.0 * xLast - audio[n - 2 - k];
  }
  sosfiltInPlace64(sos, buf);
  buf.reverse();
  sosfiltInPlace64(sos, buf);
  buf.reverse();
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf[padlen + i];
  return out;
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

export function resampleAudio(audio, srcSr, dstSr) {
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
  const fc = ratio < 1.0 ? 0.90 * ratio : 0.95;
  const beta = 7.0;
  const invI0Beta = 1.0 / besselI0(beta);
  // Transition margin in units of srcSr; Kaiser beta=7 gives half-transition ~2.1 / N_taps.
  const halfTrans = ratio < 1.0 ? 0.5 * (ratio - fc) : 0.044;
  const half = clamp(Math.ceil(2.1 / Math.max(halfTrans, 0.006)), 24, 180);
  const taps = 2 * half + 1;

  const g = gcd(Math.round(srcSr), Math.round(dstSr));
  const up = Math.round(dstSr) / g;
  const down = Math.round(srcSr) / g;
  const exactPoly = Number.isInteger(srcSr) && Number.isInteger(dstSr) && up <= 512;

  const nPhases = exactPoly ? up : 256;
  const tableLen = exactPoly ? nPhases : nPhases + 1;
  const phases = new Array(tableLen);
  for (let p = 0; p < tableLen; p++) {
    phases[p] = buildPhaseCoeffs(p / nPhases, half, fc, beta, invI0Beta);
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
    for (let i = 0; i < outLen; i++) {
      const num = i * down;
      const base = Math.floor(num / up);
      const rem = num - base * up;
      const c = phases[rem];
      let acc = 0.0;
      const lo = base - half;
      if (lo >= 0 && lo + taps <= n) {
        for (let t = 0; t < taps; t++) acc += audio[lo + t] * c[t];
      } else {
        for (let t = 0; t < taps; t++) acc += audio[reflectIdx(lo + t)] * c[t];
      }
      out[i] = acc;
    }
  } else {
    const invRatio = srcSr / dstSr;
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
        for (let t = 0; t < taps; t++) {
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

export function decodeWavFallback(arrayBuffer) {
  const buf = arrayBuffer instanceof ArrayBuffer
    ? arrayBuffer
    : arrayBuffer.buffer.slice(arrayBuffer.byteOffset, arrayBuffer.byteOffset + arrayBuffer.byteLength);
  const view = new DataView(buf);
  if (view.byteLength < 12) throw new Error('Invalid WAV: file too short');
  if (readFourCC(view, 0) !== 'RIFF' || readFourCC(view, 8) !== 'WAVE') {
    throw new Error('Invalid WAV: missing RIFF/WAVE header');
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let off = 12;
  while (off + 8 <= view.byteLength) {
    const id = readFourCC(view, off);
    const size = view.getUint32(off + 4, true);
    const payload = off + 8;
    if (id === 'fmt ' && payload + 16 <= view.byteLength) {
      audioFormat = view.getUint16(payload, true);
      channels = view.getUint16(payload + 2, true);
      sampleRate = view.getUint32(payload + 4, true);
      blockAlign = view.getUint16(payload + 12, true);
      bitsPerSample = view.getUint16(payload + 14, true);
      if (audioFormat === 0xfffe && size >= 40 && payload + 26 <= view.byteLength) {
        audioFormat = view.getUint16(payload + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = payload;
      dataSize = Math.min(size, view.byteLength - payload);
    }
    off = payload + size + (size & 1);
  }

  if (dataOffset < 0 || channels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    throw new Error('Invalid WAV: missing fmt or data chunk');
  }
  const bytesPerSample = bitsPerSample >>> 3;
  if (bytesPerSample <= 0) throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
  const frameBytes = blockAlign > 0 ? blockAlign : channels * bytesPerSample;
  const nFrames = Math.floor(dataSize / frameBytes);
  const samples = new Float32Array(nFrames);
  const invCh = 1.0 / channels;

  if (audioFormat === 1) {
    if (bitsPerSample === 8) {
      for (let i = 0; i < nFrames; i++) {
        let sum = 0.0;
        const base = dataOffset + i * frameBytes;
        for (let c = 0; c < channels; c++) sum += (view.getUint8(base + c) - 128) / 128.0;
        samples[i] = sum * invCh;
      }
    } else if (bitsPerSample === 16) {
      for (let i = 0; i < nFrames; i++) {
        let sum = 0.0;
        const base = dataOffset + i * frameBytes;
        for (let c = 0; c < channels; c++) sum += view.getInt16(base + c * 2, true) / 32768.0;
        samples[i] = sum * invCh;
      }
    } else if (bitsPerSample === 24) {
      for (let i = 0; i < nFrames; i++) {
        let sum = 0.0;
        const base = dataOffset + i * frameBytes;
        for (let c = 0; c < channels; c++) {
          const p = base + c * 3;
          let v = view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getUint8(p + 2) << 16);
          if (v & 0x800000) v |= 0xff000000;
          sum += v / 8388608.0;
        }
        samples[i] = sum * invCh;
      }
    } else if (bitsPerSample === 32) {
      for (let i = 0; i < nFrames; i++) {
        let sum = 0.0;
        const base = dataOffset + i * frameBytes;
        for (let c = 0; c < channels; c++) sum += view.getInt32(base + c * 4, true) / 2147483648.0;
        samples[i] = sum * invCh;
      }
    } else {
      throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}`);
    }
  } else if (audioFormat === 3) {
    if (bitsPerSample === 32) {
      for (let i = 0; i < nFrames; i++) {
        let sum = 0.0;
        const base = dataOffset + i * frameBytes;
        for (let c = 0; c < channels; c++) sum += view.getFloat32(base + c * 4, true);
        samples[i] = sum * invCh;
      }
    } else if (bitsPerSample === 64) {
      for (let i = 0; i < nFrames; i++) {
        let sum = 0.0;
        const base = dataOffset + i * frameBytes;
        for (let c = 0; c < channels; c++) sum += view.getFloat64(base + c * 8, true);
        samples[i] = sum * invCh;
      }
    } else {
      throw new Error(`Unsupported IEEE float bit depth: ${bitsPerSample}`);
    }
  } else {
    throw new Error(`Unsupported WAV format tag: ${audioFormat}`);
  }

  return { samples, sampleRate, channels };
}

export function computeWaveformPeaks(audio, numBins = 600) {
  const bins = Math.max(0, numBins | 0);
  const min = new Float32Array(bins);
  const max = new Float32Array(bins);
  const rms = new Float32Array(bins);
  const n = audio ? audio.length : 0;
  if (n === 0 || bins === 0) return { min, max, rms };

  for (let b = 0; b < bins; b++) {
    const start = Math.floor((b * n) / bins);
    const end = Math.floor(((b + 1) * n) / bins);
    if (end <= start) {
      const v = audio[Math.min(n - 1, start)];
      min[b] = v;
      max[b] = v;
      rms[b] = Math.abs(v);
    } else {
      let lo = Infinity;
      let hi = -Infinity;
      let sumSq = 0.0;
      for (let i = start; i < end; i++) {
        const v = audio[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
        sumSq += v * v;
      }
      min[b] = lo;
      max[b] = hi;
      rms[b] = Math.sqrt(sumSq / (end - start));
    }
  }
  return { min, max, rms };
}
