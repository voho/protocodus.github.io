// @ts-check
/**
 * Podcare DSP — Stage Catalog, Simple Groups, and End-to-End Pipeline Orchestrator.
 * Zero-build ES module with
 * reordering, per-stage overrides, cancellation, progress callbacks, and a playable preview after every stage.
 */

import {
  DEFAULT_CONFIG,
  DEFAULT_STAGE_ORDER,
  normalizeConfig,
  stageStrength,
  dehumMaxHarmonics,
  dehumMainsHz,
  dehumMarginDb,
  repairDeclickThreshold,
  repairDeclipThreshold,
  denoiseCeilingDb,
  dfAttenLimDb,
  eqCorrection,
  toneWarmthDb,
  tonePresenceDb,
  toneAirDb,
  declickCrest,
  wpeTaps,
  wpeIterations,
  dereverbTailDb,
  dropoutMaxGapMs,
  dethumpMarginDb,
  dethumpDepthDb,
  dethumpLowHz,
  resonanceMarginDb,
  resonanceMaxCutDb,
  effExciterAmount,
  deessThresholdDb,
  deessMaxDb,
  gateDepthDb,
  gateHoldMs,
  breathDepthDb,
  effMaxPause,
  effTargetPause,
  pauseAmounts,
  levelerRangeDb,
  levelerWindowS,
  crosstalkDepthDb,
  compRatio,
  compThreshold,
  compAttackMs,
  compReleaseMs,
  compKneeDb,
  dbToLin,
  resampleAudio,
} from './core.js';

import {
  restoreDropoutsTrack,
  repairTrack,
  dethumpTrack,
  dehumTrack,
  alignSession,
  DENOISE_CLASSIC_MAX_DB,
  denoiseTrack,
  denoiseTrackNeural,
  dereverbTrack,
  estimateT60,
} from './stages-restore.js';

import {
  tonebalanceTrack,
  declickTrack,
  deessTrack,
  resonanceTrack,
  gateWithSpeechCheck,
  breathTrack,
  sumTracksMono,
  mixdownSession,
  tightenWithSpeechCheck,
  levelerTrack,
} from './stages-polish.js';

import { masterTrack, finalizeDelivery } from './master-codec.js';
import { inspectRecording } from './recording.js';
import { codecEdge, restoreDetail } from './voice-detail.js';

const HEADROOM_LIN = dbToLin(-1.0);

/**
 * Simple-mode stage groupings matching the studio UI.
 */
export const SIMPLE_GROUPS = Object.freeze({
  restore: ['dropouts', 'repair', 'dehum', 'dethump'],
  denoise: ['denoise', 'dereverb'],
  polish: ['declick', 'deess', 'tonebalance', 'resonance', 'gate', 'breath'],
  pace: ['align', 'tighten'],
  master: ['leveler', 'master'],
});

// Stage IDs anchored in the pre-mixdown, mixdown, post-mixdown, and master zones.
const PRE_MIX_IDS = new Set([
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
]);

const POST_MIX_IDS = new Set(['tighten', 'leveler']);

function dereverbEnabled(cfg) {
  return cfg.dereverb && stageStrength(cfg, 'dereverb') > 0;
}

// Share the correction across methods, including the offline fallback.
async function removeNoise(track, cfg, ctx = {}) {
  const atten = dfAttenLimDb(cfg);
  const detail = cfg.restoreDetail && atten > 0;
  const edge = detail && track.lowRateMp3 ? codecEdge(track.audio, cfg.sr) : 0;
  const separatePass = dereverbEnabled(cfg);
  const echo = !track.clear && atten > 0 && (detail || separatePass) && estimateT60(track.audio, cfg.sr) > 0.35;
  const progress = { ...ctx, leaveRoomForEcho: echo && separatePass, onProgress: p => ctx.onProgress?.(p * (detail ? 0.88 : 1)) };
  const result = track.clear
    ? { audio: track.audio, log: 'denoise: clear voice', metrics: { protected: true } }
    : cfg.denoiseEngine === 'spectral' ? denoiseTrack(track, cfg, progress)
    : await denoiseTrackNeural(track, cfg, progress);
  if (!detail || (result.audio === track.audio && !edge)) {
    ctx.onProgress?.(1);
    return result;
  }
  const usedEngine = /** @type {{ engine?: string }} */ (result.metrics)?.engine || cfg.denoiseEngine;
  const usedCeiling = denoiseCeilingDb(usedEngine);
  const { audio, ...metrics } = restoreDetail(track.audio, result.audio, {
    sr: cfg.sr,
    edge,
    strength: Math.min(stageStrength(cfg, 'denoise'), Math.min(atten, usedCeiling) / usedCeiling),
    echo,
    checkAbort: ctx.checkAbort,
    onProgress: p => ctx.onProgress?.(0.88 + 0.12 * p),
  });
  if (metrics.restoredFrames) result.log += ' · preserved speech detail';
  if (metrics.extendedFrames) result.log += ` · softened MP3 cutoff at ${metrics.edgeHz} Hz`;
  ctx.onProgress?.(1);
  return { ...result, audio, metrics: { ...result.metrics, ...metrics } };
}

/** Complete ordered catalog of all 17 Podcare browser DSP stages. */
export const STAGE_CATALOG = [
  {
    id: 'dropouts',
    name: 'Fill dropouts',
    shortName: 'Dropouts',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Fills very short holes, such as lost packets in a call, by continuing the sound from both sides.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'maxGapMs',
        label: 'Longest gap',
        unit: 'ms',
        min: 0,
        max: 50,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dropoutMaxGapMs,
        hint: 'Longer holes stay as they are.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'dropouts') > 0 && c.dropouts,
    describe: (c) => `Gaps up to ${dropoutMaxGapMs(c).toFixed(0)} ms`,
    fn: restoreDropoutsTrack,
  },
  {
    id: 'repair',
    name: 'Repair distortion',
    shortName: 'Repair',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Rebuilds the peaks a hot recording cut off, takes out digital clicks and removes rumble below the voice.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'declip',
        label: 'Repair peaks and clicks',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        type: 'boolean',
        target: 'config',
        hint: 'Touches only the damaged samples.',
      },
      {
        key: 'hpfHz',
        label: 'Remove rumble below',
        unit: 'Hz',
        min: 0,
        max: 200,
        step: 5,
        type: 'range',
        target: 'config',
        hint: 'With protection on, 80 Hz applies only when low rumble is detected. Choose another cutoff to force it, or 0 Hz to switch it off.',
      },
      {
        key: 'declickThreshold',
        label: 'Click threshold',
        unit: '',
        min: 6,
        max: 12,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: repairDeclickThreshold,
        hint: 'Lower finds more clicks.',
      },
      {
        key: 'declipThreshold',
        label: 'Peak threshold',
        unit: '',
        min: 6,
        max: 14,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: repairDeclipThreshold,
        hint: 'Lower finds milder distortion.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'repair') > 0 && (c.declip || c.hpfHz > 0),
    describe: (c) =>
      [c.declip && 'Peaks and clicks', c.hpfHz > 0 && `rumble below ${c.hpfHz.toFixed(0)} Hz`].filter(Boolean).join(', '),
    fn: repairTrack,
  },
  {
    id: 'dehum',
    name: 'Remove mains hum',
    shortName: 'De-Hum',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Tracks steady 50 or 60 Hz hum and its overtones. Removes the buzz before checking for thumps.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'maxHarmonics',
        label: 'Overtones',
        unit: '',
        min: 0,
        max: 20,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dehumMaxHarmonics,
        hint: 'How many overtones of the hum may be cut.',
      },
      {
        key: 'mainsHz',
        label: 'Mains frequency',
        unit: 'Hz',
        type: 'select',
        target: 'override',
        autoFn: dehumMainsHz,
        options: [
          { value: 0, label: 'Auto (50 or 60 Hz)' },
          { value: 50, label: '50 Hz' },
          { value: 60, label: '60 Hz' },
        ],
        hint: 'Locks hum tracking to 50 Hz or 60 Hz mains, or auto-detects.',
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
        hint: 'How far the hum has to stand out. Lower finds more.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'dehum') > 0 && c.dehum,
    describe: (c) => `50 or 60 Hz and up to ${dehumMaxHarmonics(c)} overtones`,
    fn: dehumTrack,
  },
  {
    id: 'dethump',
    name: 'Soften thumps',
    shortName: 'De-Thump',
    category: 'Restore',
    level: 'track',
    simpleGroup: 'restore',
    description: 'Turns down knocks on the desk, bumps on the microphone and the blast of air of a popped P, and leaves the voice alone.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'marginDb',
        label: 'Knock threshold',
        unit: 'dB',
        min: 12,
        max: 27,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: dethumpMarginDb,
        hint: 'How far a knock or a pop has to stand out. Lower finds more.',
      },
      {
        key: 'depthDb',
        label: 'Most reduction',
        unit: 'dB',
        min: 0,
        max: 18,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: dethumpDepthDb,
        hint: 'How far a knock or a pop may be turned down.',
      },
      {
        key: 'lowHz',
        label: 'Thump ceiling',
        unit: 'Hz',
        min: 80,
        max: 250,
        step: 5,
        type: 'range',
        target: 'override',
        autoFn: dethumpLowHz,
        hint: 'Upper cutoff for plosive and desk-bump detection.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'dethump') > 0 && c.dethump,
    describe: (c) => `Down by up to ${dethumpDepthDb(c).toFixed(0)} dB`,
    fn: dethumpTrack,
  },
  {
    id: 'align',
    name: 'Line up microphones',
    shortName: 'Align',
    category: 'Session',
    level: 'session',
    simpleGroup: 'pace',
    description: 'Lines every microphone up with the first one, also when their recorders ran at slightly different speeds, and flips a microphone that is wired backwards.',
    timelineEdit: true,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'alignWindowS',
        label: 'Search the first',
        unit: 's',
        min: 10,
        max: 600,
        step: 10,
        type: 'range',
        target: 'config',
        hint: 'How much of the recording is compared.',
      },
      {
        key: 'alignMinConfidence',
        label: 'Certainty needed',
        unit: '',
        min: 4,
        max: 30,
        step: 1,
        type: 'range',
        target: 'config',
        hint: 'Below this, the microphones stay where they are.',
      },
    ],
    isEnabled: (c) => c.align && !c.nocut,
    describe: () => 'To the first microphone',
    fn: alignSession,
  },
  {
    id: 'denoise',
    name: 'Remove noise',
    shortName: 'Denoise',
    category: 'Denoise',
    level: 'track',
    simpleGroup: 'denoise',
    description: 'Separates the voice from hiss, fans, traffic and other background noise.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'denoiseEngine',
        label: 'Method',
        unit: '',
        type: 'select',
        target: 'config',
        options: [
          { value: 'neural', label: 'Neural network (DeepFilterNet3)' },
          { value: 'studio', label: 'Studio (DeepFilterNet3 + DPDFNet8)' },
          { value: 'spectral', label: 'Classic, quicker' },
        ],
        hint: 'Neural loads 23 MB. Studio takes longer and can double-check noise and pauses for quiet words. Up to 55 MB on first use. Both run locally.',
      },
      {
        key: 'attenLimDb',
        label: 'Most reduction',
        unit: 'dB',
        min: 0,
        max: 32,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dfAttenLimDb,
        hint: `How far noise may be turned down. 0 dB leaves it all in. Classic stops at ${DENOISE_CLASSIC_MAX_DB} dB.`,
      },
      {
        key: 'restoreDetail',
        label: 'Recover voice detail',
        type: 'boolean',
        target: 'config',
        hint: 'Keeps consonants clear during noise removal. On low-bitrate MP3s it can also soften a sharp treble cutoff.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'denoise') > 0 && c.denoise,
    describe: (c) =>
      c.denoiseEngine !== 'spectral'
        ? `${c.denoiseEngine === 'studio' ? 'Studio' : 'Neural network'}, down by up to ${dfAttenLimDb(c).toFixed(0)} dB`
        : `Classic, down by up to ${Math.min(dfAttenLimDb(c), DENOISE_CLASSIC_MAX_DB).toFixed(0)} dB`,
    fn: removeNoise,
  },
  {
    id: 'dereverb',
    name: 'Reduce room echo',
    shortName: 'De-Reverb',
    category: 'Denoise',
    level: 'track',
    simpleGroup: 'denoise',
    description: 'Turns down the sound of the room that trails behind the voice. Dry recordings are left alone.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'tailDb',
        label: 'Echo reduction',
        unit: 'dB',
        min: 0,
        max: 20,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: dereverbTailDb,
        hint: 'How far the measured room tail may be turned down.',
      },
      {
        key: 'taps',
        label: 'Echo length',
        unit: '',
        min: 6,
        max: 24,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: wpeTaps,
        hint: 'How far back echo is searched for, about 11 ms per unit.',
      },
      {
        key: 'iterations',
        label: 'Passes',
        unit: '',
        min: 1,
        max: 2,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: wpeIterations,
        hint: 'More passes are more thorough and slower.',
      },
      {
        key: 'wpeDelay',
        label: 'Protect the voice',
        unit: 'frames',
        min: 1,
        max: 6,
        step: 1,
        type: 'range',
        target: 'config',
        hint: 'Sound this close to the voice is never treated as echo.',
      },
    ],
    isEnabled: dereverbEnabled,
    describe: (c) => `Down by up to ${dereverbTailDb(c).toFixed(0)} dB`,
    fn: dereverbTrack,
  },
  {
    id: 'declick',
    name: 'Remove mouth clicks',
    shortName: 'De-Click',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Turns down mouth clicks a few milliseconds long, in the gaps and on top of the voice.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'crest',
        label: 'Click height',
        unit: '×',
        min: 8,
        max: 40,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: declickCrest,
        hint: 'Lower finds softer clicks.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'declick') > 0 && c.declick,
    describe: () => 'Short clicks only',
    fn: declickTrack,
  },
  {
    id: 'deess',
    name: 'Soften harsh S',
    shortName: 'De-Ess',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Turns down S and Sh sounds that are too loud for the voice, only while they last.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'deessLoHz',
        label: 'From',
        unit: 'Hz',
        min: 3000,
        max: 7000,
        step: 100,
        type: 'range',
        target: 'config',
        hint: 'Where the S sounds start.',
      },
      {
        key: 'deessHiHz',
        label: 'To',
        unit: 'Hz',
        min: 6000,
        max: 14000,
        step: 100,
        type: 'range',
        target: 'config',
        hint: 'Where the S sounds end.',
      },
      {
        key: 'thresholdDb',
        label: 'S threshold',
        unit: 'dB',
        min: -9,
        max: 6,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: deessThresholdDb,
        hint: 'How loud an S may be, against the level of the voice. Lower catches milder S sounds.',
      },
      {
        key: 'maxDb',
        label: 'Most reduction',
        unit: 'dB',
        min: 0,
        max: 14,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: deessMaxDb,
        hint: 'How far a sharp S may be turned down.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'deess') > 0 && c.deess,
    describe: (c) => `Down by up to ${deessMaxDb(c).toFixed(0)} dB`,
    fn: deessTrack,
  },
  {
    id: 'tonebalance',
    name: 'Balance the tone',
    shortName: 'Tone EQ',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Corrects a voice that is far too boomy, thin, dull or sharp. A voice with a normal tone is left as it is.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'correction',
        label: 'Correction',
        unit: '×',
        min: 0,
        max: 1,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: eqCorrection,
        hint: 'Never more than 3 dB up or 6 dB down.',
      },
      {
        key: 'warmthDb',
        label: 'Warmth trim',
        unit: 'dB',
        min: -6,
        max: 6,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: toneWarmthDb,
        hint: 'Manual low-body shelf trim added to auto tonal balance.',
      },
      {
        key: 'presenceDb',
        label: 'Presence trim',
        unit: 'dB',
        min: -6,
        max: 6,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: tonePresenceDb,
        hint: 'Manual 3 kHz presence trim added to auto tonal balance.',
      },
      {
        key: 'airDb',
        label: 'Air trim',
        unit: 'dB',
        min: -6,
        max: 6,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: toneAirDb,
        hint: 'Manual high-shelf air trim added to auto tonal balance.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'tonebalance') > 0 && c.tonebalance,
    describe: () => 'Only when the tone is far off',
    fn: tonebalanceTrack,
  },
  {
    id: 'resonance',
    name: 'Tame ringing',
    shortName: 'Resonance',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Finds single frequencies that ring in the room or the microphone all the time, and turns them down.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'marginDb',
        label: 'Ringing threshold',
        unit: 'dB',
        min: 6,
        max: 18,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: resonanceMarginDb,
        hint: 'How far a frequency has to stand out. Lower finds more.',
      },
      {
        key: 'maxCutDb',
        label: 'Most reduction',
        unit: 'dB',
        min: 0,
        max: 10,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: resonanceMaxCutDb,
        hint: 'How far a ringing frequency may be turned down.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'resonance') > 0 && c.resonance,
    describe: (c) => `Down by up to ${resonanceMaxCutDb(c).toFixed(0)} dB`,
    fn: resonanceTrack,
  },
  {
    id: 'gate',
    name: 'Quiet the gaps',
    shortName: 'Gate',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Turns down background sound between phrases. Studio checks for quiet words before lowering the level.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'depthDb',
        label: 'Most reduction',
        unit: 'dB',
        min: 0,
        max: 24,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: gateDepthDb,
        hint: 'How far the gaps may be turned down.',
      },
      {
        key: 'holdMs',
        label: 'Hold time',
        unit: 'ms',
        min: 0,
        max: 400,
        step: 10,
        type: 'range',
        target: 'override',
        autoFn: gateHoldMs,
        hint: 'Time the gate stays open after speech drops before closing, preventing choppy word tails.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'gate') > 0 && c.gate,
    describe: (c) => `Down by up to ${gateDepthDb(c).toFixed(0)} dB`,
    fn: gateWithSpeechCheck,
  },
  {
    id: 'breath',
    name: 'Lower breaths',
    shortName: 'Breaths',
    category: 'Polish',
    level: 'track',
    simpleGroup: 'polish',
    description: 'Turns down the breaths between phrases without cutting them out.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'depthDb',
        label: 'Reduction',
        unit: 'dB',
        min: 0,
        max: 14,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: breathDepthDb,
        hint: 'How far a breath is turned down.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'breath') > 0 && c.breath,
    describe: (c) => `Down by ${breathDepthDb(c).toFixed(0)} dB`,
    fn: breathTrack,
  },
  {
    id: 'mixdown',
    name: 'Mix to one track',
    shortName: 'Mixdown',
    category: 'Session',
    level: 'session',
    simpleGroup: 'fixed',
    description: 'Brings every speaker to the same loudness, puts the microphones together into one track, and turns each one down while it only overhears the others.',
    timelineEdit: false,
    reorderable: false,
    defaultEnabled: true,
    params: [
      {
        key: 'depthDb',
        label: 'Turn idle microphones down by',
        unit: 'dB',
        min: 0,
        max: 24,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: crosstalkDepthDb,
        hint: 'A microphone stays up while its own speaker talks. 0 dB only adds them up.',
      },
    ],
    isEnabled: () => true,
    describe: (c) => (crosstalkDepthDb(c) > 0 ? `Mono, idle microphones down by ${crosstalkDepthDb(c).toFixed(0)} dB` : 'Mono'),
    fn: mixdownSession,
  },
  {
    id: 'tighten',
    name: 'Shorten long pauses',
    shortName: 'Tighten',
    category: 'Pace',
    level: 'track',
    simpleGroup: 'pace',
    description: 'Shortens long silences and trims the ends. Studio checks proposed cuts for speech before removing them.',
    timelineEdit: true,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'maxPauseS',
        label: 'Shorten pauses over',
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
        label: 'Shorten to',
        unit: 's',
        min: 0.1,
        max: 2.5,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: effTargetPause,
        hint: 'How long a shortened pause still lasts.',
      },
      {
        key: 'leadTrailS',
        label: 'Silence at the ends',
        unit: 's',
        min: 0,
        max: 2.0,
        step: 0.1,
        type: 'range',
        target: 'config',
        hint: 'Silence kept before the first word and after the last.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'tighten') > 0 && c.tighten && !c.nocut,
    describe: (c) => `Over ${effMaxPause(c).toFixed(1)} s, ${pauseAmounts(c).gap < 1 ? 'partway toward' : 'down to'} ${effTargetPause(c).toFixed(1)} s`,
    fn: tightenWithSpeechCheck,
  },
  {
    id: 'leveler',
    name: 'Even out loudness',
    shortName: 'Leveler',
    category: 'Master',
    level: 'track',
    simpleGroup: 'master',
    description: 'Follows the slow drift in level through the episode and evens it out.',
    timelineEdit: false,
    reorderable: true,
    defaultEnabled: true,
    params: [
      {
        key: 'rangeDb',
        label: 'Most change',
        unit: '±dB',
        min: 0,
        max: 8,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: levelerRangeDb,
        hint: 'How far a quiet or loud passage may be moved.',
      },
      {
        key: 'windowS',
        label: 'Leveling window',
        unit: 's',
        min: 1.0,
        max: 6.0,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: levelerWindowS,
        hint: 'Context window used to estimate each speaker\'s local loudness.',
      },
    ],
    isEnabled: (c) => stageStrength(c, 'leveler') > 0 && c.leveler,
    describe: (c) => `By up to ${levelerRangeDb(c).toFixed(0)} dB`,
    fn: levelerTrack,
  },
  {
    id: 'master',
    name: 'Master for delivery',
    shortName: 'Master',
    category: 'Master',
    level: 'master',
    simpleGroup: 'master',
    description: 'Evens out the dynamics, adds air to a dull voice, sets the loudness and keeps the peaks under the limit.',
    timelineEdit: false,
    reorderable: false,
    defaultEnabled: true,
    params: [
      {
        key: 'compress',
        label: 'Compressor',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        type: 'boolean',
        target: 'config',
        hint: 'Brings loud and quiet passages closer together.',
      },
      {
        key: 'compRatio',
        label: 'Compressor ratio',
        unit: ':1',
        min: 1.0,
        max: 5.0,
        step: 0.1,
        type: 'range',
        target: 'override',
        autoFn: compRatio,
        hint: 'Higher is denser.',
      },
      {
        key: 'compThreshold',
        label: 'Compressor threshold',
        unit: 'lin',
        min: 0.05,
        max: 0.4,
        step: 0.01,
        type: 'range',
        target: 'override',
        autoFn: compThreshold,
        hint: 'Lower compresses more of the speech.',
      },
      {
        key: 'compAttackMs',
        label: 'Compressor attack',
        unit: 'ms',
        min: 1,
        max: 50,
        step: 1,
        type: 'range',
        target: 'override',
        autoFn: compAttackMs,
        hint: 'How quickly the compressor reacts to loud peaks.',
      },
      {
        key: 'compReleaseMs',
        label: 'Compressor release',
        unit: 'ms',
        min: 30,
        max: 600,
        step: 10,
        type: 'range',
        target: 'override',
        autoFn: compReleaseMs,
        hint: 'Recovery time after peaks; auto blends fast transient (~60 ms) and slow sustained (~220 ms) release.',
      },
      {
        key: 'compKneeDb',
        label: 'Compressor knee',
        unit: 'dB',
        min: 0,
        max: 18,
        step: 0.5,
        type: 'range',
        target: 'override',
        autoFn: compKneeDb,
        hint: 'Softness of the compression curve around the threshold (0 = hard knee).',
      },
      {
        key: 'exciter',
        label: 'Air',
        unit: '',
        min: 0,
        max: 1,
        step: 1,
        type: 'boolean',
        target: 'config',
        hint: 'Adds brightness above 4 kHz to a voice that sounds dull.',
      },
      {
        key: 'exciterAmount',
        label: 'Air amount',
        unit: '',
        min: 0,
        max: 2.0,
        step: 0.05,
        type: 'range',
        target: 'override',
        autoFn: effExciterAmount,
        hint: 'How much of it is mixed in.',
      },
      {
        key: 'exciterDrive',
        label: 'Air drive',
        unit: '',
        min: 0.5,
        max: 10,
        step: 0.5,
        type: 'range',
        target: 'config',
        hint: 'Lower is smoother.',
      },
      {
        key: 'lufs',
        label: 'Loudness',
        unit: 'LUFS',
        min: -30,
        max: -9,
        step: 0.5,
        type: 'range',
        target: 'config',
        hint: '−16 for podcasts, −23 for broadcast.',
      },
      {
        key: 'truePeakDb',
        label: 'Highest peak',
        unit: 'dBTP',
        min: -6,
        max: 0,
        step: 0.1,
        type: 'range',
        target: 'config',
        hint: 'Peaks in the finished file stay under this.',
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
        hint: 'Extra room under the limit, used up by MP3 encoding.',
      },
      {
        key: 'outSr',
        label: 'Sample rate',
        type: 'select',
        target: 'config',
        options: [
          { value: 44100, label: '44.1 kHz' },
          { value: 48000, label: '48 kHz' },
          { value: 24000, label: '24 kHz' },
        ],
        hint: '48 kHz keeps the processing rate and skips the final conversion.',
      },
    ],
    isEnabled: () => true,
    describe: (c) => (c.master ? `${c.lufs.toFixed(Number.isInteger(c.lufs) ? 0 : 1)} LUFS, peaks under ${c.truePeakDb.toFixed(1)} dBTP` : 'No final loudness target'),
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



function applyHeadroomAndGetPeak(audio) {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) {
    const a = Math.abs(audio[i]);
    if (a > peak) peak = a;
  }
  if (peak > HEADROOM_LIN) {
    const scale = HEADROOM_LIN / peak;
    for (let i = 0; i < audio.length; i++) audio[i] *= scale;
  }
  return peak;
}

function toFloat32(arr) {
  if (arr instanceof Float32Array) return arr;
  return Float32Array.from(arr || []);
}

// Long episodes keep only this much of each stage: 17 full copies of an hour would not fit in memory.
export const PREVIEW_S = 90;

/** 16-bit copy of the first PREVIEW_S seconds of the tracks' sum, turned down by `scale`. */
function previewMix(tracks, sr, scale) {
  const n = Math.min(Math.round(PREVIEW_S * sr), Math.max(...tracks.map((t) => t.audio.length)));
  const sum = sumTracksMono(tracks.map((t) => ({ audio: t.audio.subarray(0, n) })));
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(-1, Math.min(1, sum[i] * scale)) * 32767;
  return out;
}

/** What a stage's output depends on, besides the sound that goes into it. */
function stageKey(stage, cfg) {
  const own = new Set(stage.params.filter((p) => p.target === 'config').map((p) => p.key));
  const others = new Set(STAGE_CATALOG.flatMap((s) => s.params.filter((p) => p.target === 'config').map((p) => p.key)));
  // Which stages run, and in what order, shows in the list of keys itself.
  for (const key of [...DEFAULT_STAGE_ORDER, 'declip', 'stageOrder', 'stageOverrides', 'outFormat', 'outSr']) others.add(key);
  const settings = Object.entries(cfg).filter(([key]) => own.has(key) || !others.has(key));
  if (stage.id === 'denoise' && cfg.denoiseEngine !== 'spectral') {
    // The automatic attenuation curve makes room for a separate echo pass.
    settings.push(['dereverb', dereverbEnabled(cfg)]);
  }
  if (stage.id === 'gate' || stage.id === 'tighten') {
    // Both can use Studio speech detection, even when reordered before denoising.
    settings.push(['speechCheck', cfg.denoise && cfg.denoiseEngine === 'studio' && stageStrength(cfg, 'denoise') > 0]);
  }
  return JSON.stringify([stage.id, cfg.stageOverrides[stage.id], stage.id === 'repair' && cfg.declip, stage.id === 'mixdown' && cfg.master, settings]);
}

// Damage-specific repairs, alignment, mixing, pause edits and requested
// delivery levels stay available. A manual adjustment takes precedence.
const AUTOMATIC_EFFECTS = new Set([
  'dethump', 'denoise', 'dereverb', 'declick', 'deess', 'tonebalance', 'resonance', 'gate', 'breath',
]);

function adjusted(stage, cfg) {
  return Object.keys(cfg.stageOverrides[stage.id] || {}).length > 0 ||
    stage.params.some(p => p.target === 'config' && !['denoiseEngine', 'restoreDetail'].includes(p.key) && cfg[p.key] !== DEFAULT_CONFIG[p.key]);
}

/**
 * Run the full local Podcare DSP pipeline on in-memory Float32Array tracks.
 *
 * @param {object} opts
 * @param {Array<{name: string, audio: Float32Array, sr?: number, lowRateMp3?: boolean, profile?: { clear?: boolean, rumble?: boolean }}>} opts.tracks
 * @param {Float32Array|{audio: Float32Array, sr?: number}|null} [opts.intro]
 * @param {Float32Array|{audio: Float32Array, sr?: number}|null} [opts.outro]
 * @param {object} [opts.config]
 * @param {function} [opts.onProgress]
 * @param {function} [opts.onStageDone]
 * @param {function} [opts.onDelivery] final conversion and metering after the last stage
 * @param {function} [opts.onPreview] called with { stageId, audio: Int16Array, sr } for the
 *   untouched mix ('original') and after every stage but mastering, whose sound is the result
 * @param {function} [opts.beforeStage]
 * @param {Array<any>} [opts.cache]
 * @param {function} [opts.checkAbort]
 * @param {boolean} [opts.releaseTracks]
 * @param {function} [opts.runStage] (stage, track, cfg, ctx) runs a stage on one track, by default here;
 *   all tracks are handed over at once, so that worker.js can clean them side by side
 */
export async function runPipeline({
  tracks,
  intro = null,
  outro = null,
  config = {},
  onProgress,
  onStageDone,
  onDelivery,
  onPreview,
  beforeStage,
  cache,
  checkAbort,
  releaseTracks = false,
  runStage = (stage, track, cfg, ctx) => stage.fn(track, cfg, ctx),
}) {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    throw new Error('At least one input track is required.');
  }

  const cfg = normalizeConfig(config);
  const tStart = performance.now();

  if (cfg.tighten && !cfg.nocut && stageStrength(cfg, 'tighten') > 0) {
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

  const rawCheckAbort = checkAbort;
  checkAbort = rawCheckAbort
    ? () => {
        try { rawCheckAbort(); }
        catch (err) {
          try { if (err && typeof err === 'object') err.__podcareAbort = true; } catch {}
          throw err;
        }
      }
    : undefined;
  checkAbort?.();

  // Resample tracks and bookends to internal working rate (cfg.sr, default 48 kHz)
  const seenNames = new Set();
  const lowRate = new Set();
  const providedProfiles = new Map();
  let workingTracks = tracks.map((t, idx) => {
    const baseName = (t.name && String(t.name).trim()) || `track-${idx + 1}`;
    let name = baseName;
    let suffix = 2;
    while (seenNames.has(name)) {
      name = `${baseName}-${suffix++}`;
    }
    seenNames.add(name);
    if (t.lowRateMp3) lowRate.add(name);
    if (t.profile && typeof t.profile.clear === 'boolean' && typeof t.profile.rumble === 'boolean') {
      providedProfiles.set(name, t.profile);
    }
    const raw = toFloat32(t.audio);
    const srcSr = Number.isFinite(t.sr) && t.sr > 0 ? t.sr : cfg.sr;
    // A float WAV can hold NaN, and one such sample would spread through every filter.
    for (let i = 0; i < raw.length; i++) if (!Number.isFinite(raw[i])) raw[i] = 0;
    // Not copied, for the memory: no stage writes to the sound it is given.
    const audio = srcSr === cfg.sr ? raw : resampleAudio(raw, srcSr, cfg.sr);
    return { name, audio };
  });

  const profiles = new Map();
  if (cfg.protectClear && cfg.strength > 0) {
    for (const { name, audio } of workingTracks) {
      checkAbort?.();
      profiles.set(name, providedProfiles.get(name) || inspectRecording(audio, cfg.sr));
    }
  }
  const clearMix = profiles.size > 0 && [...profiles.values()].every(p => p.clear);

  function processTrack(stage, track, ctx) {
    const profile = profiles.get(track.name);
    const clear = (stage.id === 'leveler' ? clearMix : profile?.clear) && !adjusted(stage, cfg);
    const mp3 = stage.id === 'denoise' && lowRate.has(track.name);
    if (clear && !mp3 && AUTOMATIC_EFFECTS.has(stage.id)) {
      ctx.onProgress(1);
      return {
        audio: track.audio,
        log: `${stage.id}: clean recording, unchanged`,
        metrics: { protected: true },
      };
    }
    if (clear) track = { ...track, clear: true };
    if (mp3) track = { ...track, lowRateMp3: true };
    if (stage.id === 'repair' && profile && !profile.rumble && cfg.hpfHz === DEFAULT_CONFIG.hpfHz) {
      return runStage(stage, track, { ...cfg, hpfHz: 0 }, ctx);
    }
    return runStage(stage, track, cfg, ctx);
  }

  const resampleBookend = (b) => {
    if (!b) return null;
    if (b instanceof Float32Array) {
      if (!b.length) return null;
      const copy = b.slice();
      for (let i = 0; i < copy.length; i++) if (!Number.isFinite(copy[i])) copy[i] = 0;
      return copy;
    }
    if (b.audio) {
      const raw = toFloat32(b.audio);
      if (!raw.length) return null;
      const srcSr = Number.isFinite(b.sr) && b.sr > 0 ? b.sr : cfg.sr;
      const clean = raw.slice();
      for (let i = 0; i < clean.length; i++) if (!Number.isFinite(clean[i])) clean[i] = 0;
      return srcSr === cfg.sr ? clean : resampleAudio(clean, srcSr, cfg.sr);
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
  let rawMix48 = sumTracksMono(workingTracks);
  const inputPeak = applyHeadroomAndGetPeak(rawMix48);
  let inputLen = 0;
  for (const t of workingTracks) {
    if (t.audio.length > inputLen) inputLen = t.audio.length;
  }
  const inputDurationS = inputLen / cfg.sr;

  // One scale for all previews, so that subtracting two of them leaves only what the stage
  // changed. Half scale leaves room for peaks that declipping rebuilds.
  const previewScale = 0.5 / Math.max(0.5, inputPeak);
  const preview = (stageId) =>
    onPreview?.({ stageId, audio: previewMix(session.tracks, cfg.sr, previewScale), sr: cfg.sr });

  const orderedStages = resolveExecutionOrder(cfg.stageOrder);
  const enabledCount = orderedStages.filter((s) => s.isEnabled(cfg)).length;
  const totalStages = Math.max(1, enabledCount);

  let session = { sr: cfg.sr, tracks: workingTracks };
  // Drop local reference to raw input tracks so Stage 1 outputs can release them immediately.
  workingTracks = null;
  if (releaseTracks && Array.isArray(tracks)) tracks.length = 0;
  preview('original');
  const stageLogs = [];
  const reusedMetrics = new Map();
  let stageIndex = 0;

  // `cache` belongs to one set of tracks. A run picks up after the last stage that would give
  // the same result as in the run before.
  const keys = cache && orderedStages.filter((s) => s.isEnabled(cfg)).map((s) => stageKey(s, cfg));
  let reused = 0;
  if (cache) {
    while (reused < cache.length && cache[reused].key === keys[reused]) reused++;
    cache.length = reused;
    if (reused) session = { sr: cfg.sr, tracks: cache[reused - 1].tracks.map((t) => ({ ...t, audio: t.audio.slice() })) };
  }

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
    if (stageIndex <= reused) {
      const entry = cache[stageIndex - 1]?.entry;
      if (entry?.metrics) reusedMetrics.set(entry.stageId, entry.metrics);
      continue;
    }
    await beforeStage?.();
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
      const res = /** @type {any} */ (await (/** @type {any} */ (stage.fn))({ ...session.tracks[0], clear: clearMix }, cfg, {
        intro: introAudio,
        outro: outroAudio,
        onProgress: emitProgress,
        onStatus: (text) => emitProgress(0, text),
        checkAbort,
      }));
      session = {
        sr: cfg.sr,
        tracks: [{ name: session.tracks[0].name, audio: toFloat32(res.audio) }],
      };
      if (res.log) logParts.push(res.log);
      stageMetrics = res.metrics || null;
    } else if (stage.level === 'session') {
      const res = /** @type {any} */ (await (/** @type {any} */ (stage.fn))(session, cfg, {
        onProgress: emitProgress,
        onStatus: (text) => emitProgress(0, text),
        checkAbort,
      }));
      session = { sr: cfg.sr, tracks: res.tracks };
      if (res.log) logParts.push(res.log);
      stageMetrics = res.metrics || null;
    } else {
      const nTracks = session.tracks.length;
      const progress = new Float64Array(nTracks);
      const emitTracks = (text) => emitProgress(progress.reduce((sum, p) => sum + p, 0) / nTracks, text);
      const results = await Promise.all(session.tracks.map((tr, ti) => processTrack(stage, tr, {
        onProgress: (p) => {
          progress[ti] = Math.max(0, Math.min(1, p));
          emitTracks();
        },
        onStatus: emitTracks,
        checkAbort,
      })));
      const nextTracks = results.map((res, ti) => {
        const { name } = session.tracks[ti];
        if (res.log) logParts.push(nTracks > 1 ? `[${name}] ${res.log}` : res.log);
        if (res.metrics) {
          stageMetrics = stageMetrics || {};
          stageMetrics[name] = res.metrics;
        }
        return { name, audio: toFloat32(res.audio) };
      });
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

    if (stage.level !== 'master') {
      preview(stage.id);
      cache?.push({ key: keys[stageIndex - 1], tracks: session.tracks.map((t) => ({ ...t, audio: t.audio.slice() })), entry: stageEntry });
    }
  }

  checkAbort?.();

  // Final single resample to delivery sample rate (cfg.outSr)
  let final48 = session.tracks[0].audio;
  session = null;
  const outputSr = cfg.outSr;
  let rendered = final48, rawMixAudio = rawMix48;
  if (outputSr !== cfg.sr) {
    onDelivery?.(0, `Converting the finished audio to ${outputSr / 1000} kHz`);
    rendered = resampleAudio(final48, cfg.sr, outputSr);
    final48 = null;
    onDelivery?.(0.5, 'Preparing the original for comparison');
    rawMixAudio = resampleAudio(rawMix48, cfg.sr, outputSr);
    rawMix48 = null;
  }

  onDelivery?.(1, 'Checking final loudness and peaks');
  const { audio: outputAudio, qc } = finalizeDelivery(rendered, outputSr, cfg);
  const outputDurationS = outputAudio.length / outputSr;
  const totalTimeMs = performance.now() - tStart;
  const metricsOf = (id) => stageLogs.find((entry) => entry.stageId === id)?.metrics ?? reusedMetrics.get(id);
  if (Object.values(metricsOf('denoise') || {}).some((m) => m.fallback)) {
    qc.warnings.push('The neural network could not run here, so the quicker Classic noise removal was used.');
  }
  if (Object.values(metricsOf('denoise') || {}).some((m) => m.studioFallback)) {
    qc.warnings.push('The second Studio model was unavailable. Neural noise removal still ran.');
  }
  if (['gate', 'tighten'].some(id => Object.values(metricsOf(id) || {}).some(m => m.speechCheckUnavailable))) {
    qc.warnings.push('The extra Studio speech check was unavailable. Affected steps used their regular detectors.');
  }
  // How the result's clock relates to the recording's: see player.js.
  const timeline = {
    cuts: Object.values(metricsOf('tighten') || {})[0]?.cuts || [],
    leadS: metricsOf('align')?.leadS || 0,
    introS: metricsOf('master')?.introS || 0,
  };

  return {
    outputAudio,
    outputSr,
    rawMixAudio,
    qc,
    stageLogs,
    timeline,
    inputDurationS,
    outputDurationS,
    totalTimeMs,
  };
}
