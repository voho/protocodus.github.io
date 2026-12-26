/**
 * Podcare DSP — Stage Catalog, Simple Groups, and End-to-End Pipeline Orchestrator.
 * Zero-build ES module mirroring src/podcare/pipeline.py with browser-native
 * reordering, per-stage overrides, cancellation, progress callbacks, and snapshots.
 */

import {
  DEFAULT_STAGE_ORDER,
  normalizeConfig,
  dehumMaxHarmonics,
  dehumMarginDb,
  repairDeclickThreshold,
  repairDeclipThreshold,
  dfAttenLimDb,
  eqCorrection,
  declickCrest,
  wpeTaps,
  wpeIterations,
  dropoutMaxGapMs,
  dethumpMarginDb,
  dethumpDepthDb,
  clarityAmountDb,
  resonanceMarginDb,
  resonanceMaxCutDb,
  effExciterAmount,
  plosiveBurstMult,
  plosiveDominance,
  plosiveTargetMult,
  deessRatio,
  deessMaxDb,
  gateDepthDb,
  breathDepthDb,
  effMaxPause,
  effTargetPause,
  levelerRangeDb,
  compRatio,
  compThreshold,
  dbToLin,
  resampleAudio,
  computeWaveformPeaks,
} from './core.js';

import {
  restoreDropoutsTrack,
  repairTrack,
  dethumpTrack,
  dehumTrack,
  alignSession,
  deplosiveTrack,
  denoiseTrack,
  denoiseTrackNeural,
  dereverbTrack,
} from './stages-restore.js';

import {
  tonebalanceTrack,
  declickTrack,
  deessTrack,
  resonanceTrack,
  clarityTrack,
  gateTrack,
  breathTrack,
  mixdownSession,
  tightenTrack,
  levelerTrack,
} from './stages-polish.js';

import { masterTrack, verifyDelivery } from './master-codec.js';

const HEADROOM_LIN = dbToLin(-1.0);

/**
 * Simple-mode stage groupings matching the studio UI.
 */
export const SIMPLE_GROUPS = Object.freeze({
  restore: ['dropouts', 'repair', 'dethump', 'dehum'],
  denoise: ['denoise', 'dereverb'],
  polish: ['plosives', 'tonebalance', 'declick', 'deess', 'resonance', 'clarity', 'gate', 'breath'],
  pace: ['align', 'tighten'],
  master: ['leveler', 'master'],
});

// Stage IDs anchored in the pre-mixdown, mixdown, post-mixdown, and master zones.
const PRE_MIX_IDS = new Set([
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
]);

const POST_MIX_IDS = new Set(['tighten', 'leveler']);

/**
 * Complete ordered catalog of all 19 Podcare browser DSP stages.
 */
export const STAGE_CATALOG = [
  {
    id: 'dropouts',
    name: 'Dropout Repair',
    shortName: 'Dropouts',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Fills short packet-loss holes and zero dropouts using two-sided LPC prediction.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'maxGapMs',
        label: 'Max gap',
        unit: 'ms',
        min: 0,
        max: 50,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dropoutMaxGapMs,
        hint: 'Longest silence hole eligible for LPC reconstruction.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.dropouts,
    describe: (c) => `fill 3–${dropoutMaxGapMs(c).toFixed(0)}ms gaps (two-sided LPC)`,
    fn: restoreDropoutsTrack,
  },
  {
    id: 'repair',
    name: 'Declip & Rumble HPF',
    shortName: 'Repair',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Reconstructs clipped peaks and isolated digital impulses, plus a 2nd-order sub-rumble high-pass filter.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'declip',
        label: 'Declick & declip',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        type: 'boolean',
        target: 'config',
        hint: 'Selective save-mode impulse and flat-top peak repair.',
      },
      {
        key: 'hpfHz',
        label: 'High-pass cutoff',
        unit: 'Hz',
        min: 0,
        max: 200,
        step: 5,
        type: 'range',
        target: 'config',
        hint: '2nd-order Butterworth sub-rumble filter (0 Hz disables).',
      },
      {
        key: 'declickThreshold',
        label: 'Declick sensitivity',
        unit: '',
        min: 6,
        max: 12,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: repairDeclickThreshold,
        hint: 'Lower is more sensitive (floor 6 protects fricatives).',
      },
      {
        key: 'declipThreshold',
        label: 'Declip sensitivity',
        unit: '',
        min: 6,
        max: 14,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: repairDeclipThreshold,
        hint: 'Lower catches milder clipping.',
      },
    ],
    isEnabled: (c) => c.s > 0 && (c.declip || c.hpfHz > 0),
    describe: (c) =>
      `declick+declip=${c.declip ? 'on' : 'off'} (${repairDeclickThreshold(c).toFixed(1)}/${repairDeclipThreshold(c).toFixed(1)}) hpf=${c.hpfHz.toFixed(0)}Hz`,
    fn: repairTrack,
  },
  {
    id: 'dethump',
    name: 'LF De-Thump',
    shortName: 'De-Thump',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Ducks transient mic bumps, desk knocks, and handling noise without touching voiced fundamentals.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'marginDb',
        label: 'Spike margin',
        unit: 'dB',
        min: 6,
        max: 18,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: dethumpMarginDb,
        hint: 'Minimum LF jump above local median to trigger.',
      },
      {
        key: 'depthDb',
        label: 'Max duck',
        unit: 'dB',
        min: 0,
        max: 12,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: dethumpDepthDb,
        hint: 'Maximum attenuation applied to confirmed thumps.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.dethump,
    describe: (c) => `50–160Hz thumps >${dethumpMarginDb(c).toFixed(0)}dB duck ${dethumpDepthDb(c).toFixed(0)}dB`,
    fn: dethumpTrack,
  },
  {
    id: 'dehum',
    name: 'Mains De-Hum',
    shortName: 'De-Hum',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Detects 50/60 Hz AC mains hum and applies narrow zero-phase harmonic notches.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'maxHarmonics',
        label: 'Max harmonics',
        unit: '',
        min: 0,
        max: 12,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dehumMaxHarmonics,
        hint: 'Maximum integer harmonics notched (up to 1500 Hz).',
      },
      {
        key: 'marginDb',
        label: 'Detection margin',
        unit: 'dB',
        min: 6,
        max: 20,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: dehumMarginDb,
        hint: 'Minimum spectral protrusion above neighboring bins.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.dehum,
    describe: (c) => `50/60Hz mains, up to ${dehumMaxHarmonics(c)} harmonics (margin ${dehumMarginDb(c).toFixed(0)}dB)`,
    fn: dehumTrack,
  },
  {
    id: 'align',
    name: 'Mic Alignment & Polarity',
    shortName: 'Align',
    category: 'Session',
    level: 'session',
    simpleGroup: 'pace',
    description: 'Time-aligns multi-mic tracks to Track 1 via GCC-PHAT cross-correlation and fixes inverted polarity.',
    timelineEdit: true,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'alignWindowS',
        label: 'Search window',
        unit: 's',
        min: 10,
        max: 600,
        step: 10,
        type: 'range',
        target: 'config',
        hint: 'Initial audio duration searched for mic lag.',
      },
      {
        key: 'alignMinConfidence',
        label: 'Min confidence z',
        unit: '',
        min: 4,
        max: 30,
        step: 1,
        type: 'range',
        target: 'config',
        hint: 'GCC-PHAT peak z-score required before shifting.',
      },
    ],
    isEnabled: (c) => c.align && !c.nocut,
    describe: (c) => `window=${c.alignWindowS.toFixed(0)}s conf_z>=${c.alignMinConfidence.toFixed(0)} (fixed)`,
    fn: alignSession,
  },
  {
    id: 'plosives',
    name: 'De-Plosive',
    shortName: 'Plosives',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Tames low-frequency p-pop and b-pop air blasts before denoising and dynamics.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'plosiveMaxHz',
        label: 'Band ceiling',
        unit: 'Hz',
        min: 80,
        max: 250,
        step: 10,
        type: 'range',
        target: 'config',
        hint: 'Upper frequency edge for plosive burst detection.',
      },
      {
        key: 'burstMult',
        label: 'Burst multiplier',
        unit: '×',
        min: 4,
        max: 24,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: plosiveBurstMult,
        hint: 'Minimum ratio over track LF median to trigger.',
      },
      {
        key: 'dominance',
        label: 'LF dominance',
        unit: '',
        min: 0.4,
        max: 0.8,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: plosiveDominance,
        hint: 'Share of frame energy required in the low band.',
      },
      {
        key: 'targetMult',
        label: 'Target ceiling',
        unit: '×',
        min: 3,
        max: 8,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: plosiveTargetMult,
        hint: 'Reduced burst ceiling relative to track LF median.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.plosives,
    describe: (c) =>
      `<=${c.plosiveMaxHz.toFixed(0)}Hz burst>${plosiveBurstMult(c).toFixed(1)}× dom>${plosiveDominance(c).toFixed(2)}`,
    fn: deplosiveTrack,
  },
  {
    id: 'denoise',
    name: 'Noise Reduction',
    shortName: 'Denoise',
    category: 'Denoise',
    level: 'track',
    simpleGroup: 'denoise',
    description: 'DeepFilterNet3 48 kHz neural speech enhancement (local WASM) or fast spectral MMSE-LSA denoiser with ambience preservation.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'denoiseEngine',
        label: 'Denoise engine',
        unit: '',
        type: 'select',
        target: 'config',
        options: [
          { value: 'neural', label: 'DeepFilterNet3 (Neural · 48 kHz)' },
          { value: 'spectral', label: 'Spectral MMSE-LSA (Fast DSP)' },
        ],
        hint: 'Neural runs locally in WebAssembly (~22 MB first load, cached offline).',
      },
      {
        key: 'attenLimDb',
        label: 'Attenuation limit',
        unit: 'dB',
        min: 0,
        max: 60,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dfAttenLimDb,
        hint: 'Maximum suppression ceiling (0 dB = bypass).',
      },
      {
        key: 'denoiseDryDb',
        label: 'Ambience floor',
        unit: 'dB',
        min: -40,
        max: 0,
        step: 1,
        type: 'range',
        target: 'config',
        hint: 'Dry pre-denoise blend (-15 dB keeps natural room tone).',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.denoise,
    describe: (c) =>
      `${c.denoiseEngine === 'neural' ? 'DeepFilterNet3 (neural)' : 'Spectral MMSE-LSA'} atten=${dfAttenLimDb(c).toFixed(0)}dB dry=${c.denoiseDryDb.toFixed(0)}dB`,
    fn: (track, cfg, ctx) =>
      cfg.denoiseEngine === 'neural'
        ? denoiseTrackNeural(track, cfg, ctx)
        : denoiseTrack(track, cfg, ctx),
  },
  {
    id: 'dereverb',
    name: 'WPE De-Reverb',
    shortName: 'De-Reverb',
    category: 'Denoise',
    level: 'track',
    simpleGroup: 'denoise',
    description: 'Weighted Prediction Error linear prediction removes late room reflections and echo.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'taps',
        label: 'Filter taps',
        unit: '',
        min: 6,
        max: 10,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: wpeTaps,
        hint: 'Prediction filter length (~5 ms per tap).',
      },
      {
        key: 'iterations',
        label: 'Iterations',
        unit: '',
        min: 1,
        max: 2,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: wpeIterations,
        hint: 'WPE refinement passes per chunk.',
      },
      {
        key: 'wpeDelay',
        label: 'Prediction delay',
        unit: 'frames',
        min: 1,
        max: 6,
        step: 1,
        type: 'range',
        target: 'config',
        hint: 'Preserves early direct voice energy before dereverberation.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.dereverb,
    describe: (c) => `WPE taps=${wpeTaps(c)} iters=${wpeIterations(c)} delay=${c.wpeDelay}`,
    fn: dereverbTrack,
  },
  {
    id: 'tonebalance',
    name: 'Tonal Balance EQ',
    shortName: 'Tone EQ',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Matches long-term average speech spectrum toward a warm, balanced broadcast voice curve.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'correction',
        label: 'EQ correction',
        unit: '×',
        min: 0,
        max: 1,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: eqCorrection,
        hint: 'Fraction of measured deviation corrected (clamped +3/-6 dB).',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.tonebalance,
    describe: (c) => `LTAS→broadcast curve (${Math.round(eqCorrection(c) * 100)}%, +3/-6dB)`,
    fn: tonebalanceTrack,
  },
  {
    id: 'declick',
    name: 'Mouth De-Click',
    shortName: 'De-Click',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Suppresses short mid-band lip smacks and mouth clicks sitting inside quiet gaps.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'crest',
        label: 'Crest threshold',
        unit: '×',
        min: 8,
        max: 40,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: declickCrest,
        hint: 'Lower catches subtler clicks in quiet regions.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.declick,
    describe: (c) => `1.5–9kHz transients, crest>${declickCrest(c).toFixed(0)}×`,
    fn: declickTrack,
  },
  {
    id: 'deess',
    name: 'De-Esser',
    shortName: 'De-Ess',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Split-band dynamic attenuation of harsh sibilance ("s", "sh", "t") without dulling vowels.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'deessLoHz',
        label: 'Low edge',
        unit: 'Hz',
        min: 3000,
        max: 7000,
        step: 100,
        type: 'range',
        target: 'config',
        hint: 'Lower edge of sibilance detection band.',
      },
      {
        key: 'deessHiHz',
        label: 'High edge',
        unit: 'Hz',
        min: 6000,
        max: 14000,
        step: 100,
        type: 'range',
        target: 'config',
        hint: 'Upper edge of sibilance detection band.',
      },
      {
        key: 'ratio',
        label: 'Trigger ratio',
        unit: '',
        min: 0.3,
        max: 0.9,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: deessRatio,
        hint: 'Lower triggers more easily on sibilant bursts.',
      },
      {
        key: 'maxDb',
        label: 'Max reduction',
        unit: 'dB',
        min: 0,
        max: 14,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: deessMaxDb,
        hint: 'Maximum split-band duck depth.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.deess,
    describe: (c) =>
      `${c.deessLoHz.toFixed(0)}–${c.deessHiHz.toFixed(0)}Hz ratio>${deessRatio(c).toFixed(2)} max=${deessMaxDb(c).toFixed(1)}dB`,
    fn: deessTrack,
  },
  {
    id: 'resonance',
    name: 'Resonance Suppressor',
    shortName: 'Resonance',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Dynamic spectral notching tames harsh room or mic ringing while preserving voice pitch harmonics.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'marginDb',
        label: 'Trigger margin',
        unit: 'dB',
        min: 6,
        max: 18,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: resonanceMarginDb,
        hint: 'Height above local spectral envelope before cutting.',
      },
      {
        key: 'maxCutDb',
        label: 'Max cut',
        unit: 'dB',
        min: 0,
        max: 10,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: resonanceMaxCutDb,
        hint: 'Maximum dynamic attenuation per bin.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.resonance,
    describe: (c) =>
      `800–9000Hz margin=${resonanceMarginDb(c).toFixed(1)}dB max=${resonanceMaxCutDb(c).toFixed(1)}dB`,
    fn: resonanceTrack,
  },
  {
    id: 'clarity',
    name: 'Consonant Clarity',
    shortName: 'Clarity',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Transient-gated onset lift in 1.5–4 kHz sharpens diction without raising static hiss.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'amountDb',
        label: 'Onset lift',
        unit: 'dB',
        min: 0,
        max: 3,
        step: 0.2,
        type: 'range',
        target: 'override',
        autoFn: clarityAmountDb,
        hint: 'Peak boost applied to consonant attacks.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.clarity,
    describe: (c) => `1.5–4kHz onsets +${clarityAmountDb(c).toFixed(1)}dB`,
    fn: clarityTrack,
  },
  {
    id: 'gate',
    name: 'Noise Gate & Track Level',
    shortName: 'Gate',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Gentle 2:1 downward expander attenuates bleed in pauses and matches active speech level per track.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'depthDb',
        label: 'Gate depth',
        unit: 'dB',
        min: 0,
        max: 24,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: gateDepthDb,
        hint: 'Maximum downward expansion during quiet pauses.',
      },
      {
        key: 'levelTargetDbfs',
        label: 'Speech RMS target',
        unit: 'dBFS',
        min: -32,
        max: -12,
        step: 1,
        type: 'range',
        target: 'config',
        hint: 'Per-track speech-active RMS target before mixdown.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.gate,
    describe: (c) => `depth=${gateDepthDb(c).toFixed(1)}dB target=${c.levelTargetDbfs.toFixed(0)}dBFS`,
    fn: gateTrack,
  },
  {
    id: 'breath',
    name: 'Breath Control',
    shortName: 'Breaths',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Detects unvoiced inhales between phrases and gently ducks them while keeping speech intact.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'depthDb',
        label: 'Duck depth',
        unit: 'dB',
        min: 0,
        max: 14,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: breathDepthDb,
        hint: 'Attenuation applied to detected breath bursts.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.breath,
    describe: (c) => `duck inhales by ${breathDepthDb(c).toFixed(0)}dB`,
    fn: breathTrack,
  },
  {
    id: 'mixdown',
    name: 'Mono Mixdown Bus',
    shortName: 'Mixdown',
    category: 'Session',
    level: 'session',
    simpleGroup: 'fixed',
    description: 'Sums all cleaned tracks onto one floating-point mono bus (applies -1 dBFS headroom when unmastered).',
    timelineEdit: false,
    reorderable: false,
    defaultEnabled: true,
    params: [],
    isEnabled: () => true,
    describe: (c) => (c.master ? 'sum→mono float bus' : 'sum→mono, -1dBFS headroom'),
    fn: mixdownSession,
  },
  {
    id: 'tighten',
    name: 'Pause Tightening',
    shortName: 'Tighten',
    category: 'Pace',
    level: 'track',
    simpleGroup: 'pace',
    description: 'Shortens overly long dead-air pauses and trims leading/trailing silence with 30 ms equal-power crossfades.',
    timelineEdit: true,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'maxPauseS',
        label: 'Max pause trigger',
        unit: 's',
        min: 0.4,
        max: 5.0,
        step: 0.1,
        type: 'range',
        target: 'override',
        autoFn: effMaxPause,
        hint: 'Pauses longer than this are shortened.',
      },
      {
        key: 'targetPauseS',
        label: 'Target pause',
        unit: 's',
        min: 0.1,
        max: 2.5,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: effTargetPause,
        hint: 'Natural beat retained inside shortened pauses.',
      },
      {
        key: 'leadTrailS',
        label: 'Lead/tail margin',
        unit: 's',
        min: 0,
        max: 2.0,
        step: 0.1,
        type: 'range',
        target: 'config',
        hint: 'Silence kept at episode start and end.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.tighten && !c.nocut,
    describe: (c) =>
      `max=${effMaxPause(c).toFixed(2)}s target=${effTargetPause(c).toFixed(2)}s lead/tail=${c.leadTrailS.toFixed(1)}s`,
    fn: tightenTrack,
  },
  {
    id: 'leveler',
    name: 'Slow Loudness Leveler',
    shortName: 'Leveler',
    category: 'Master',
    level: 'track',
    simpleGroup: 'master',
    description: 'Gently rides slow 3-second loudness drift across speakers and segments before mastering.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'rangeDb',
        label: 'Ride range',
        unit: '±dB',
        min: 0,
        max: 8,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: levelerRangeDb,
        hint: 'Maximum slow gain adjustment toward median loudness.',
      },
    ],
    isEnabled: (c) => c.s > 0 && c.leveler,
    describe: (c) => `slow ride ±${levelerRangeDb(c).toFixed(0)}dB over 3s windows`,
    fn: levelerTrack,
  },
  {
    id: 'master',
    name: 'Broadcast Mastering',
    shortName: 'Master',
    category: 'Master',
    level: 'master',
    simpleGroup: 'master',
    description: '3-band LR4 multiband compression, harmonic air exciter, linear BS.1770-4 loudnorm, lookahead true-peak limiter, and bookends.',
    timelineEdit: false,
    reorderable: false,
    defaultEnabled: true,
    params: [
      {
        key: 'compress',
        label: '3-band compressor',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        type: 'boolean',
        target: 'config',
        hint: 'Phase-aligned LR4 multiband dynamics at 250 Hz / 4 kHz.',
      },
      {
        key: 'compRatio',
        label: 'Comp ratio',
        unit: ':1',
        min: 1.0,
        max: 5.0,
        step: 0.1,
        type: 'range',
        target: 'override',
        autoFn: compRatio,
        hint: 'Mid-band compression ratio (low firmer, high gentler).',
      },
      {
        key: 'compThreshold',
        label: 'Comp threshold',
        unit: 'lin',
        min: 0.05,
        max: 0.4,
        step: 0.01,
        type: 'range',
        target: 'override',
        autoFn: compThreshold,
        hint: 'Linear amplitude threshold (lower = more compression).',
      },
      {
        key: 'exciter',
        label: 'Air exciter',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        type: 'boolean',
        target: 'config',
        hint: 'Synthesizes subtle high-frequency air above 4 kHz.',
      },
      {
        key: 'exciterAmount',
        label: 'Exciter amount',
        unit: '',
        min: 0,
        max: 2.0,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: effExciterAmount,
        hint: 'Harmonic blend (default 0.8 ≈ +2–3 dB air).',
      },
      {
        key: 'exciterDrive',
        label: 'Exciter drive',
        unit: '',
        min: 0.5,
        max: 10,
        step: 0.5,
        type: 'range',
        target: 'config',
        hint: 'Lower values produce smoother saturation harmonics.',
      },
      {
        key: 'lufs',
        label: 'Target loudness',
        unit: 'LUFS',
        min: -30,
        max: -9,
        step: 0.5,
        type: 'range',
        target: 'config',
        hint: 'Dual-mono playback loudness target (-16 podcast, -23 broadcast).',
      },
      {
        key: 'truePeakDb',
        label: 'True peak ceiling',
        unit: 'dBTP',
        min: -6,
        max: 0,
        step: 0.1,
        type: 'range',
        target: 'config',
        hint: 'Final delivery inter-sample peak ceiling.',
      },
      {
        key: 'tpLimiterMarginDb',
        label: 'Limiter margin',
        unit: 'dB',
        min: 0,
        max: 3,
        step: 0.1,
        type: 'range',
        target: 'config',
        hint: 'Safety headroom reserved below target ceiling for resampling.',
      },
    ],
    isEnabled: () => true,
    describe: (c) => {
      if (!c.master) return 'raw mix (limiter only if bookends)';
      const comp = c.compress && c.s > 0 ? `mb-comp ${compRatio(c).toFixed(1)}:1 ` : 'comp=off ';
      const exc = c.exciter && c.s > 0 ? `exc=${effExciterAmount(c).toFixed(2)} ` : 'exc=off ';
      return `${comp}${exc}I=${c.lufs.toFixed(0)}LUFS TP=${c.truePeakDb.toFixed(1)}dBTP`;
    },
    fn: masterTrack,
  },
];

const STAGE_MAP = new Map(STAGE_CATALOG.map((s) => [s.id, s]));

/**
 * Resolve execution order while preserving the structural invariants:
 *   [pre-mixdown stages in user order] -> mixdown -> [post-mixdown stages in user order] -> master
 */
function resolveExecutionOrder(stageOrder) {
  const requested = Array.isArray(stageOrder) && stageOrder.length ? stageOrder : DEFAULT_STAGE_ORDER;
  const pre = [];
  const post = [];
  const seen = new Set();

  for (const id of requested) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (PRE_MIX_IDS.has(id)) pre.push(id);
    else if (POST_MIX_IDS.has(id)) post.push(id);
  }
  for (const id of DEFAULT_STAGE_ORDER) {
    if (seen.has(id)) continue;
    if (PRE_MIX_IDS.has(id)) pre.push(id);
    else if (POST_MIX_IDS.has(id)) post.push(id);
  }

  return [...pre, 'mixdown', ...post, 'master'].map((id) => STAGE_MAP.get(id));
}

function sumTracksMono(tracks) {
  if (tracks.length === 0) return new Float32Array(0);
  if (tracks.length === 1) {
    const src = tracks[0].audio;
    const out = new Float32Array(src.length);
    out.set(src);
    return out;
  }
  let maxLen = 0;
  for (const t of tracks) {
    if (t.audio.length > maxLen) maxLen = t.audio.length;
  }
  const acc = new Float64Array(maxLen);
  for (const t of tracks) {
    const a = t.audio;
    for (let i = 0; i < a.length; i++) acc[i] += a[i];
  }
  const out = new Float32Array(maxLen);
  for (let i = 0; i < maxLen; i++) out[i] = acc[i];
  return out;
}

function safeHeadroom(audio) {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) {
    const a = Math.abs(audio[i]);
    if (a > peak) peak = a;
  }
  if (peak > HEADROOM_LIN) {
    const scale = HEADROOM_LIN / peak;
    for (let i = 0; i < audio.length; i++) audio[i] *= scale;
  }
  return audio;
}

function toFloat32(arr) {
  if (arr instanceof Float32Array) return arr;
  return Float32Array.from(arr || []);
}

/**
 * Run the full local Podcare DSP pipeline on in-memory Float32Array tracks.
 *
 * @param {object} opts
 * @param {Array<{name: string, audio: Float32Array, sr?: number}>} opts.tracks
 * @param {Float32Array|{audio: Float32Array, sr?: number}|null} [opts.intro]
 * @param {Float32Array|{audio: Float32Array, sr?: number}|null} [opts.outro]
 * @param {object} [opts.config]
 * @param {function} [opts.onProgress]
 * @param {function} [opts.checkAbort]
 */
export async function runPipeline({
  tracks,
  intro = null,
  outro = null,
  config = {},
  onProgress,
  onStageDone,
  checkAbort,
}) {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    throw new Error('At least one input track is required.');
  }

  const cfg = normalizeConfig(config);
  const tStart = performance.now();

  if (cfg.tighten && !cfg.nocut && cfg.s > 0) {
    const maxP = effMaxPause(cfg);
    const targetP = effTargetPause(cfg);
    if (
      !Number.isFinite(maxP) ||
      maxP <= 0 ||
      !Number.isFinite(targetP) ||
      targetP < 0 ||
      targetP >= maxP
    ) {
      throw new Error('Pause settings must satisfy 0 <= targetPauseS < maxPauseS.');
    }
  }

  checkAbort?.();

  // Resample tracks and bookends to internal working rate (cfg.sr, default 48 kHz)
  const seenNames = new Set();
  const workingTracks = tracks.map((t, idx) => {
    const baseName = (t.name && String(t.name).trim()) || `track-${idx + 1}`;
    let name = baseName;
    let suffix = 2;
    while (seenNames.has(name)) {
      name = `${baseName}-${suffix++}`;
    }
    seenNames.add(name);
    const raw = toFloat32(t.audio);
    const srcSr = Number.isFinite(t.sr) && t.sr > 0 ? t.sr : cfg.sr;
    const audio = srcSr === cfg.sr ? raw.slice() : resampleAudio(raw, srcSr, cfg.sr);
    return { name, audio };
  });

  const resampleBookend = (b) => {
    if (!b) return null;
    if (b instanceof Float32Array) return b.length ? b.slice() : null;
    if (b.audio) {
      const raw = toFloat32(b.audio);
      if (!raw.length) return null;
      const srcSr = Number.isFinite(b.sr) && b.sr > 0 ? b.sr : cfg.sr;
      return srcSr === cfg.sr ? raw.slice() : resampleAudio(raw, srcSr, cfg.sr);
    }
    return null;
  };

  let introAudio = resampleBookend(intro);
  let outroAudio = resampleBookend(outro);
  if (cfg.nocut && (introAudio || outroAudio)) {
    introAudio = null;
    outroAudio = null;
  }

  // Capture dry mono reference before any processing
  const rawMix48 = safeHeadroom(sumTracksMono(workingTracks));
  let inputLen = 0;
  for (const t of workingTracks) {
    if (t.audio.length > inputLen) inputLen = t.audio.length;
  }
  const inputDurationS = inputLen / cfg.sr;

  const orderedStages = resolveExecutionOrder(cfg.stageOrder);
  const enabledCount = orderedStages.filter((s) => s.isEnabled(cfg)).length;
  const totalStages = Math.max(1, enabledCount);

  let session = { sr: cfg.sr, tracks: workingTracks };
  const stageLogs = [];
  const snapshots = [];
  let stageIndex = 0;

  for (const stage of orderedStages) {
    checkAbort?.();
    const enabled = stage.isEnabled(cfg);
    if (!enabled) {
      stageLogs.push({
        stageId: stage.id,
        stageName: stage.name,
        skipped: true,
        durationMs: 0,
        log: 'skipped (disabled)',
        metrics: null,
      });
      continue;
    }

    stageIndex++;
    const describe = stage.describe(cfg);
    let currentStatusText = '';
    const emitProgress = (stageProgress, statusOverride) => {
      if (typeof statusOverride === 'string') currentStatusText = statusOverride;
      const clamped = Math.max(0, Math.min(1, Number.isFinite(stageProgress) ? stageProgress : 0));
      const overall = Math.max(0, Math.min(1, (stageIndex - 1 + clamped) / totalStages));
      onProgress?.({
        type: 'progress',
        stageIndex,
        totalStages,
        stageId: stage.id,
        stageName: stage.name,
        describe,
        statusText: currentStatusText,
        stageProgress: clamped,
        overallProgress: overall,
        elapsedMs: performance.now() - tStart,
      });
    };

    emitProgress(0);
    const t0 = performance.now();
    let logParts = [];
    let stageMetrics = null;

    if (stage.level === 'master') {
      if (session.tracks.length !== 1) {
        throw new Error(`Expected 1 track after mixdown, got ${session.tracks.length}.`);
      }
      const res = await stage.fn(session.tracks[0], cfg, {
        intro: introAudio,
        outro: outroAudio,
        onProgress: emitProgress,
        onStatus: (text) => emitProgress(0, text),
        checkAbort,
      });
      session = {
        sr: cfg.sr,
        tracks: [{ name: session.tracks[0].name, audio: toFloat32(res.audio) }],
      };
      if (res.log) logParts.push(res.log);
      stageMetrics = res.metrics || null;
    } else if (stage.level === 'session') {
      const res = await stage.fn(session, cfg, {
        onProgress: emitProgress,
        onStatus: (text) => emitProgress(0, text),
        checkAbort,
      });
      session = { sr: cfg.sr, tracks: res.tracks };
      if (res.log) logParts.push(res.log);
      stageMetrics = res.metrics || null;
    } else {
      const nextTracks = [];
      const nTracks = session.tracks.length;
      for (let ti = 0; ti < nTracks; ti++) {
        checkAbort?.();
        const tr = session.tracks[ti];
        const res = await stage.fn(tr, cfg, {
          onProgress: (p) => emitProgress((ti + Math.max(0, Math.min(1, p))) / nTracks),
          onStatus: (text) => emitProgress(ti / nTracks, text),
          checkAbort,
        });
        nextTracks.push({ name: tr.name, audio: toFloat32(res.audio) });
        if (res.log) {
          logParts.push(nTracks > 1 ? `[${tr.name}] ${res.log}` : res.log);
        }
        if (res.metrics) {
          stageMetrics = stageMetrics || {};
          stageMetrics[tr.name] = res.metrics;
        }
      }
      session = { sr: cfg.sr, tracks: nextTracks };
    }

    const durationMs = performance.now() - t0;
    const logText = logParts.join(' | ');
    emitProgress(1, '');

    const stageEntry = {
      stageId: stage.id,
      stageName: stage.name,
      skipped: false,
      durationMs,
      log: logText,
      metrics: stageMetrics,
    };
    stageLogs.push(stageEntry);
    onStageDone?.(stageEntry);

    if (cfg.keepSnapshots) {
      const snapAudio = session.tracks.length === 1
        ? session.tracks[0].audio.slice()
        : safeHeadroom(sumTracksMono(session.tracks));
      snapshots.push({
        stageId: stage.id,
        stageName: stage.name,
        audio: snapAudio,
        sr: cfg.sr,
      });
    }
  }

  checkAbort?.();

  // Final single resample to delivery sample rate (cfg.outSr)
  const final48 = session.tracks[0].audio;
  const outputSr = cfg.outSr;
  const outputAudio = outputSr === cfg.sr ? final48 : resampleAudio(final48, cfg.sr, outputSr);
  const rawMixAudio = outputSr === cfg.sr ? rawMix48 : resampleAudio(rawMix48, cfg.sr, outputSr);

  const qc = verifyDelivery(outputAudio, outputSr, cfg);
  const peaksBefore = computeWaveformPeaks(rawMixAudio, 600);
  const peaksAfter = computeWaveformPeaks(outputAudio, 600);
  const outputDurationS = outputAudio.length / outputSr;
  const totalTimeMs = performance.now() - tStart;

  return {
    outputAudio,
    outputSr,
    rawMixAudio,
    qc,
    stageLogs,
    snapshots,
    peaksBefore,
    peaksAfter,
    inputDurationS,
    outputDurationS,
    totalTimeMs,
  };
}
