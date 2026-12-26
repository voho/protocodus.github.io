// Podcare — Local Browser Podcast Studio UI & Worker Orchestrator
import {
  DEFAULT_CONFIG,
  DEFAULT_STAGE_ORDER,
  normalizeConfig,
  decodeWavFallback,
  computeWaveformPeaks,
} from './dsp/core.js';
import { STAGE_CATALOG, SIMPLE_GROUPS } from './dsp/pipeline.js';
import { generateSamplePodcast } from './sample-gen.js';
import {
  FACTORY_PRESETS,
  loadUserPresets,
  getAllPresets,
  createUserPreset,
  updateUserPreset,
  renameUserPreset,
  duplicatePreset,
  deleteUserPreset,
  exportPresetsJson,
  importPresetsJson,
  loadStudioState,
  saveStudioState,
} from './presets.js';
import {
  StudioPlayer,
  WaveformView,
  drawMiniWaveform,
  formatTime,
} from './player.js';

const FORMAT_OPTIONS = [
  { value: 'mp3_320', label: 'MP3 320 kbps (CBR)', ext: 'mp3', mime: 'audio/mpeg', fileTag: '320k' },
  { value: 'mp3_160', label: 'MP3 160 kbps (CBR)', ext: 'mp3', mime: 'audio/mpeg', fileTag: '160k' },
  { value: 'wav16', label: 'WAV 16-bit Dithered', ext: 'wav', mime: 'audio/wav' },
  { value: 'wav24', label: 'WAV 24-bit PCM', ext: 'wav', mime: 'audio/wav' },
  { value: 'wav32', label: 'WAV 32-bit Float', ext: 'wav', mime: 'audio/wav' },
  { value: 'flac16', label: 'FLAC 16-bit Lossless', ext: 'flac', mime: 'audio/flac' },
];

const SIMPLE_GROUP_META = [
  {
    key: 'restore',
    title: 'Repair & Restore',
    desc: 'Dropout fill, click/clip repair, thump and mains hum removal.',
    fallbackStages: ['dropouts', 'repair', 'dethump', 'dehum'],
  },
  {
    key: 'denoise',
    title: 'Noise & Reverb',
    desc: 'Broadband denoising and single-channel room dereverberation.',
    fallbackStages: ['denoise', 'dereverb'],
  },
  {
    key: 'polish',
    title: 'Voice Tone & Polish',
    desc: 'Plosives, tone balance, de-click, de-ess, resonance, clarity, gate, breath.',
    fallbackStages: ['plosives', 'tonebalance', 'declick', 'deess', 'resonance', 'clarity', 'gate', 'breath'],
  },
  {
    key: 'pace',
    title: 'Pacing & Cuts',
    desc: 'Multi-mic crosstalk alignment and dead-air pause tightening.',
    fallbackStages: ['align', 'tighten'],
  },
  {
    key: 'master',
    title: 'Broadcast Mastering',
    desc: 'Speech leveler, multiband compression, air exciter and true-peak limiter.',
    fallbackStages: ['leveler', 'master'],
  },
];

// Map stage IDs -> boolean toggle key in config (except always-on 'mixdown')
const STAGE_BOOL_KEY = {
  dropouts: 'dropouts',
  repair: 'declip', // note: repair runs declick/declip when declip=true or hpfHz>0
  dethump: 'dethump',
  dehum: 'dehum',
  align: 'align',
  plosives: 'plosives',
  denoise: 'denoise',
  dereverb: 'dereverb',
  tonebalance: 'tonebalance',
  declick: 'declick',
  deess: 'deess',
  resonance: 'resonance',
  clarity: 'clarity',
  gate: 'gate',
  breath: 'breath',
  tighten: 'tighten',
  leveler: 'leveler',
  master: 'master',
};

const CATALOG_MAP = new Map(STAGE_CATALOG.map((s) => [s.id, s]));

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') node[k] = Boolean(v);
    else if (k === 'value') node.value = String(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function strengthWord(pct) {
  if (pct <= 0) return 'Off';
  if (pct < 25) return 'Subtle';
  if (pct < 50) return 'Gentle';
  if (pct < 70) return 'Balanced';
  if (pct < 90) return 'Strong';
  return 'Maximum';
}

function fmtSampleRate(sr) {
  if (!sr) return '—';
  return sr % 1000 === 0 ? `${sr / 1000} kHz` : `${(sr / 1000).toFixed(1)} kHz`;
}

function fmtDb(val, unit = 'dB', digits = 1) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val > 0 ? '+' : ''}${val.toFixed(digits)} ${unit}`;
}

function fmtLufs(val) {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= -99) return '−∞';
  return `${val.toFixed(1).replace('-', '−')}`;
}

function sanitizeBaseName(name) {
  const base = String(name || 'podcare-output').replace(/\.[^.]+$/, '');
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'podcast';
}

function getGroupStages(groupMeta) {
  const raw = SIMPLE_GROUPS?.[groupMeta.key];
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === 'string' ? item : item?.id)).filter((id) => STAGE_BOOL_KEY[id]);
  }
  if (raw && Array.isArray(raw.stages)) {
    return raw.stages.filter((id) => STAGE_BOOL_KEY[id]);
  }
  return groupMeta.fallbackStages;
}

function isStageEnabled(stageId, cfg) {
  if (stageId === 'mixdown') return true;
  const meta = CATALOG_MAP.get(stageId);
  if (typeof meta?.isEnabled === 'function') {
    try {
      return Boolean(meta.isEnabled(cfg));
    } catch {
      // fallback below
    }
  }
  if (cfg.nocut && (stageId === 'align' || stageId === 'tighten')) return false;
  if (stageId === 'repair') return Boolean(cfg.declip || cfg.hpfHz > 0);
  const key = STAGE_BOOL_KEY[stageId];
  return key ? Boolean(cfg[key]) : true;
}

function describeStage(stageId, cfg) {
  const meta = CATALOG_MAP.get(stageId);
  if (typeof meta?.describe === 'function') {
    try {
      return meta.describe(cfg) || '';
    } catch {
      return meta.description || '';
    }
  }
  return meta?.description || '';
}

function clonePlainConfig(raw) {
  const norm = normalizeConfig(raw || DEFAULT_CONFIG);
  const out = {};
  for (const [k, v] of Object.entries(norm)) {
    if (k === 's') continue;
    out[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  if (!Array.isArray(out.stageOrder) || out.stageOrder.length !== DEFAULT_STAGE_ORDER.length) {
    out.stageOrder = [...DEFAULT_STAGE_ORDER];
  }
  if (!out.stageOverrides || typeof out.stageOverrides !== 'object') {
    out.stageOverrides = {};
  }
  return out;
}

function splitOrderAroundMixdown(order) {
  const clean = Array.isArray(order) && order.length ? order : [...DEFAULT_STAGE_ORDER];
  const filtered = clean.filter((id) => id !== 'mixdown' && id !== 'master');
  const mixIdx = clean.indexOf('mixdown');
  if (mixIdx === -1) {
    const defMix = DEFAULT_STAGE_ORDER.indexOf('mixdown');
    return {
      pre: DEFAULT_STAGE_ORDER.slice(0, defMix).filter((id) => id !== 'mixdown' && id !== 'master'),
      post: DEFAULT_STAGE_ORDER.slice(defMix + 1).filter((id) => id !== 'mixdown' && id !== 'master'),
    };
  }
  const pre = [];
  const post = [];
  for (const id of filtered) {
    if (clean.indexOf(id) < mixIdx) pre.push(id);
    else post.push(id);
  }
  return { pre, post };
}

// ---------------------------------------------------------------------------
// App State
// ---------------------------------------------------------------------------
const savedState = loadStudioState();

const state = {
  mode: savedState?.mode || 'simple',
  activePresetId: savedState?.activePresetId || FACTORY_PRESETS[0].id,
  config: clonePlainConfig(savedState?.config || FACTORY_PRESETS[0].config),
  tracks: [], // { id, name, audio: Float32Array, sr, origSr, channels, durationS }
  intro: null, // { name, audio, sr, origSr, channels, durationS }
  outro: null,
  stageFilter: 'all',
  expandedStages: new Set(),
  processing: false,
  activeJobId: null,
  jobSeq: 0,
  encodeJobId: null,
  encodeMetaByJob: new Map(),
  pendingDownloadFormat: null,
  worker: null,
  result: null, // { outputAudio, rawMixAudio, outputSr, qc, stageLogs, snapshots, peaksBefore, peaksAfter, inputDurationS, outputDurationS, totalTimeMs }
  encodedCache: new Map(), // format -> { bytes, mimeType, ext, qc }
  presetDialogMode: null, // 'save' | 'rename'
  dragStageId: null,
  dragGroup: null, // 'pre' | 'post'
  toastTimer: null,
  progressStartMs: 0,
  elapsedTimer: null,
  lastElapsedText: '0.0s',
  step: 1,
  resultStale: false,
};

let decodeCtx = null;
function getDecodeCtx() {
  if (!decodeCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    decodeCtx = new AudioCtx();
  }
  return decodeCtx;
}

// DOM refs
const $ = (id) => document.getElementById(id);
const dom = {
  presetSelect: $('preset-select'),
  presetSave: $('preset-save'),
  presetUpdate: $('preset-update'),
  presetRename: $('preset-rename'),
  presetDuplicate: $('preset-duplicate'),
  presetDelete: $('preset-delete'),
  presetExport: $('preset-export'),
  presetImportBtn: $('preset-import-btn'),
  presetImportFile: $('preset-import-file'),
  presetToast: $('preset-toast'),
  presetDialog: $('preset-dialog'),
  presetDialogLabel: $('preset-dialog-label'),
  presetDialogInput: $('preset-dialog-input'),
  presetDialogCancel: $('preset-dialog-cancel'),
  modeSimple: $('mode-simple'),
  modeAdvanced: $('mode-advanced'),
  panelSimple: $('panel-simple'),
  panelAdvanced: $('panel-advanced'),
  trackCount: $('track-count'),
  clearTracks: $('clear-tracks'),
  dropzone: $('dropzone'),
  browseTracks: $('browse-tracks'),
  loadSample: $('load-sample'),
  trackFileInput: $('track-file-input'),
  decodeStatus: $('decode-status'),
  trackList: $('track-list'),
  bookendsStatus: $('bookends-status'),
  introName: $('intro-name'),
  introPick: $('intro-pick'),
  introClear: $('intro-clear'),
  introFileInput: $('intro-file-input'),
  outroName: $('outro-name'),
  outroPick: $('outro-pick'),
  outroClear: $('outro-clear'),
  outroFileInput: $('outro-file-input'),
  bookendsNocutNote: $('bookends-nocut-note'),
  simplePresetDesc: $('simple-preset-desc'),
  simpleStrength: $('simple-strength'),
  strengthLabel: $('strength-label'),
  strengthValue: $('strength-value'),
  simpleGroups: $('simple-groups'),
  simpleDenoiseEngine: $('simple-denoise-engine'),
  simpleNocut: $('simple-nocut'),
  deliveryPills: $('delivery-pills'),
  simpleFormat: $('simple-format'),
  resetOrderBtn: $('reset-order-btn'),
  advStrength: $('adv-strength'),
  advStrengthValue: $('adv-strength-value'),
  advNocut: $('adv-nocut'),
  stageFilters: $('stage-filters'),
  stageRack: $('stage-rack'),
  cfgLufs: $('cfg-lufs'),
  cfgTruePeak: $('cfg-true-peak'),
  cfgTpMargin: $('cfg-tp-margin'),
  cfgOutSr: $('cfg-out-sr'),
  cfgMaster: $('cfg-master'),
  cfgSnapshots: $('cfg-snapshots'),
  processBtn: $('process-btn'),
  cancelBtn: $('cancel-btn'),
  processHint: $('process-hint'),
  progressBox: $('progress-box'),
  progressStageLabel: $('progress-stage-label'),
  progressMeta: $('progress-meta'),
  progressBarAria: $('progress-bar-aria'),
  progressFill: $('progress-fill'),
  progressDesc: $('progress-desc'),
  errorBanner: $('error-banner'),
  errorText: $('error-text'),
  errorDismiss: $('error-dismiss'),
  waveformCanvas: $('waveform-canvas'),
  transportBack: $('transport-back'),
  transportPlay: $('transport-play'),
  transportFwd: $('transport-fwd'),
  transportLoop: $('transport-loop'),
  timeCurrent: $('time-current'),
  timeTotal: $('time-total'),
  abOriginal: $('ab-original'),
  abProcessed: $('ab-processed'),
  abLoudnessMatch: $('ab-loudness-match'),
  abMatchDelta: $('ab-match-delta'),
  snapshotBar: $('snapshot-bar'),
  snapshotSelect: $('snapshot-select'),
  durationDiffNote: $('duration-diff-note'),
  qcStatusBadge: $('qc-status-badge'),
  qcLufs: $('qc-lufs'),
  qcDualLufs: $('qc-dual-lufs'),
  qcTargetSub: $('qc-target-sub'),
  qcTp: $('qc-tp'),
  qcTpSub: $('qc-tp-sub'),
  qcLra: $('qc-lra'),
  qcDuration: $('qc-duration'),
  qcTrimmed: $('qc-trimmed'),
  qcTime: $('qc-time'),
  qcSpeed: $('qc-speed'),
  qcWarnings: $('qc-warnings'),
  exportFormat: $('export-format'),
  downloadAudio: $('download-audio'),
  downloadQc: $('download-qc'),
  exportStatus: $('export-status'),
  logDetails: $('log-details'),
  logCount: $('log-count'),
  stageLogList: $('stage-log-list'),
  studioShell: $('studio-shell'),
  wizardAnnounce: $('wizard-announce'),
  stepTabs: [1, 2, 3, 4].map((n) => $(`step-tab-${n}`)),
  stepPanels: [1, 2, 3, 4].map((n) => $(`wizard-step-${n}`)),
  wizardPrev: $('wizard-prev'),
  wizardNext: $('wizard-next'),
  wizardStartOver: $('wizard-start-over'),
  wizardNavHint: $('wizard-nav-hint'),
  step2SessionChip: $('step2-session-chip'),
  step4SessionChip: $('step4-session-chip'),
  summaryEditBtn: $('summary-edit-btn'),
  sumTracks: $('sum-tracks'),
  sumTracksSub: $('sum-tracks-sub'),
  sumPreset: $('sum-preset'),
  sumPresetSub: $('sum-preset-sub'),
  sumDenoise: $('sum-denoise'),
  sumStagesSub: $('sum-stages-sub'),
  sumTarget: $('sum-target'),
  sumFormatSub: $('sum-format-sub'),
  processCardTitle: $('process-card-title'),
  processCompleteNote: $('process-complete-note'),
  staleResultBanner: $('stale-result-banner'),
  reprocessFromStep4: $('reprocess-from-step4'),
};

// Populate format selectors
function populateFormatSelect(selectEl) {
  selectEl.innerHTML = '';
  for (const opt of FORMAT_OPTIONS) {
    selectEl.appendChild(el('option', { value: opt.value }, opt.label));
  }
}
populateFormatSelect(dom.simpleFormat);
populateFormatSelect(dom.exportFormat);

// Initialize Player & Waveform View
let waveformView;
const player = new StudioPlayer({
  onTimeUpdate(t, dur) {
    dom.timeCurrent.textContent = formatTime(t);
    dom.timeTotal.textContent = formatTime(dur);
    waveformView?.setPlayhead(t, dur, player.activeSource);
  },
  onStateChange(ps) {
    dom.transportPlay.textContent = ps.playing ? 'Pause' : 'Play';
    dom.transportPlay.classList.toggle('is-playing', ps.playing);
    dom.transportPlay.setAttribute('aria-label', ps.playing ? 'Pause' : 'Play');
    dom.transportLoop.classList.toggle('is-active', ps.loop);
    dom.transportLoop.setAttribute('aria-pressed', String(ps.loop));

    const has = ps.hasAudio;
    dom.transportBack.disabled = !has;
    dom.transportPlay.disabled = !has;
    dom.transportFwd.disabled = !has;
    dom.transportLoop.disabled = !has;
    dom.abOriginal.disabled = !has;
    dom.abProcessed.disabled = !has;

    const isOrig = ps.activeSource === 'original';
    const isProc = ps.activeSource === 'processed';
    dom.abOriginal.classList.toggle('is-active', isOrig);
    dom.abOriginal.setAttribute('aria-pressed', String(isOrig));
    dom.abProcessed.classList.toggle('is-active', isProc);
    dom.abProcessed.setAttribute('aria-pressed', String(isProc));

    if (has && ps.loudnessMatch && Math.abs(ps.matchGainDb) >= 0.1) {
      dom.abMatchDelta.textContent = `A ${fmtDb(ps.matchGainDb, 'dB')}`;
    } else {
      dom.abMatchDelta.textContent = '';
    }

    if (ps.activeSource.startsWith('snapshot:')) {
      const snapId = ps.activeSource.slice('snapshot:'.length);
      const snap = state.result?.snapshots?.find((s) => s.stageId === snapId);
      waveformView?.setSnapshotAudio(snap?.audio || null);
      if (dom.snapshotSelect.value !== snapId) dom.snapshotSelect.value = snapId;
    } else {
      waveformView?.setSnapshotAudio(null);
      if (dom.snapshotSelect.value !== '') dom.snapshotSelect.value = '';
    }
    waveformView?.setPlayhead(player.getCurrentTime(), ps.duration, ps.activeSource);
    persistState();
  },
});

waveformView = new WaveformView(dom.waveformCanvas, {
  onSeek(t) {
    player.seek(t);
  },
});

player.setLoudnessMatch(savedState?.loudnessMatch ?? true);
dom.abLoudnessMatch.checked = player.loudnessMatch;
player.setLoop(savedState?.loop ?? false);

// ---------------------------------------------------------------------------
// Helpers: Toast, Errors, State Persistence
// ---------------------------------------------------------------------------
function showToast(msg, isError = false) {
  dom.presetToast.textContent = msg;
  dom.presetToast.classList.toggle('is-error', isError);
  dom.presetToast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    dom.presetToast.hidden = true;
  }, 3600);
}

function showError(msg) {
  dom.errorText.textContent = msg;
  dom.errorBanner.hidden = false;
}

function clearError() {
  dom.errorBanner.hidden = true;
  dom.errorText.textContent = '';
}

function configSignature(cfg) {
  const c = clonePlainConfig(cfg);
  delete c.outFormat;
  return JSON.stringify(c);
}

function persistState() {
  saveStudioState({
    mode: state.mode,
    activePresetId: state.activePresetId,
    config: state.config,
    loudnessMatch: player.loudnessMatch,
    loop: player.loop,
    abMode: player.activeSource === 'original' ? 'original' : 'processed',
  });
  if (state.result && state.lastProcessedConfigKey) {
    const stale = Boolean(state.tracksDirty || configSignature(state.config) !== state.lastProcessedConfigKey);
    if (stale !== state.resultStale) {
      state.resultStale = stale;
      if (dom.staleResultBanner) dom.staleResultBanner.hidden = !(stale && state.step === 4);
      if (dom.processCompleteNote) dom.processCompleteNote.hidden = !(!stale && !state.processing);
      updateProcessAvailability();
    }
  }
}

function triggerDownload(bytes, filename, mimeType) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---------------------------------------------------------------------------
// Audio File Decoding (Local Web Audio API + WAV Fallback)
// ---------------------------------------------------------------------------
async function decodeAudioFile(file) {
  const buf = await file.arrayBuffer();
  try {
    const ctx = getDecodeCtx();
    const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
    const n = audioBuffer.length;
    const ch = audioBuffer.numberOfChannels;
    const mono = new Float32Array(n);
    if (ch === 1) {
      mono.set(audioBuffer.getChannelData(0));
    } else {
      const inv = 1 / ch;
      for (let c = 0; c < ch; c++) {
        const data = audioBuffer.getChannelData(c);
        for (let i = 0; i < n; i++) mono[i] += data[i] * inv;
      }
    }
    return {
      name: file.name,
      audio: mono,
      sr: audioBuffer.sampleRate,
      origSr: audioBuffer.sampleRate,
      channels: ch,
      durationS: n / audioBuffer.sampleRate,
    };
  } catch (webAudioErr) {
    // Fallback for uncommon WAV headers (24/32-bit, float64, extensible)
    if (/\.wav$/i.test(file.name) || file.type.includes('wav')) {
      const decoded = decodeWavFallback(buf);
      return {
        name: file.name,
        audio: decoded.samples,
        sr: decoded.sampleRate,
        origSr: decoded.sampleRate,
        channels: decoded.channels,
        durationS: decoded.samples.length / decoded.sampleRate,
      };
    }
    throw new Error(`Could not decode "${file.name}": ${webAudioErr.message || 'unsupported audio format'}`);
  }
}

async function addTrackFiles(fileList) {
  const files = [...fileList].filter(Boolean);
  if (!files.length) return;
  dom.decodeStatus.hidden = false;
  dom.decodeStatus.classList.remove('is-error');
  dom.decodeStatus.textContent = `Decoding ${files.length} file${files.length > 1 ? 's' : ''} locally…`;
  clearError();

  let added = 0;
  for (const file of files) {
    try {
      const decoded = await decodeAudioFile(file);
      state.tracks.push({
        id: `trk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ...decoded,
      });
      added++;
    } catch (err) {
      dom.decodeStatus.classList.add('is-error');
      dom.decodeStatus.textContent = err.message;
      showError(err.message);
    }
  }
  if (added > 0) {
    if (state.result) state.tracksDirty = true;
    markResultStale();
    dom.decodeStatus.textContent = `Added ${added} track${added > 1 ? 's' : ''} locally.`;
    setTimeout(() => {
      if (!dom.decodeStatus.classList.contains('is-error')) dom.decodeStatus.hidden = true;
    }, 2800);
  }
  renderTracks();
  updateProcessAvailability();
}

async function loadBookendFile(kind, file) {
  if (!file) return;
  try {
    const decoded = await decodeAudioFile(file);
    state[kind] = decoded;
    if (state.result) state.tracksDirty = true;
    markResultStale();
    renderBookends();
    updateProcessAvailability();
    showToast(`Loaded ${kind}: ${decoded.name}`);
  } catch (err) {
    showError(err.message);
  }
}

// ---------------------------------------------------------------------------
// Rendering: Tracks, Bookends, Presets, Mode, Simple, Advanced
// ---------------------------------------------------------------------------
function renderTracks() {
  const count = state.tracks.length;
  dom.trackCount.textContent = `${count} loaded`;
  dom.clearTracks.hidden = count === 0;
  dom.trackList.innerHTML = '';

  state.tracks.forEach((trk, idx) => {
    const canvas = el('canvas', { className: 'track-wave', width: 320, height: 32, 'aria-hidden': 'true' });
    const li = el(
      'li',
      { className: 'track-card' },
      el(
        'div',
        { className: 'track-main' },
        el(
          'div',
          { className: 'track-title-row' },
          el('span', { className: 'track-index' }, `#${idx + 1}`),
          el('span', { className: 'track-name', title: trk.name }, trk.name),
          idx === 0 && count > 1 ? el('span', { className: 'ref-badge', title: 'Other tracks align against Track 1' }, 'Sync Ref') : null,
        ),
        canvas,
        el(
          'div',
          { className: 'track-meta' },
          `${formatTime(trk.durationS)} · ${fmtSampleRate(trk.origSr)} · ${trk.channels === 1 ? 'Mono' : `${trk.channels} ch → mono`}`,
        ),
      ),
      el(
        'div',
        { className: 'track-actions' },
        el('button', {
          type: 'button',
          className: 'icon-btn',
          title: 'Move track up',
          'aria-label': `Move ${trk.name} up`,
          disabled: idx === 0,
          onClick: () => {
            if (idx === 0) return;
            [state.tracks[idx - 1], state.tracks[idx]] = [state.tracks[idx], state.tracks[idx - 1]];
            if (state.result) state.tracksDirty = true;
            markResultStale();
            renderTracks();
            updateProcessAvailability();
          },
        }, '↑'),
        el('button', {
          type: 'button',
          className: 'icon-btn',
          title: 'Move track down',
          'aria-label': `Move ${trk.name} down`,
          disabled: idx === count - 1,
          onClick: () => {
            if (idx === count - 1) return;
            [state.tracks[idx], state.tracks[idx + 1]] = [state.tracks[idx + 1], state.tracks[idx]];
            if (state.result) state.tracksDirty = true;
            markResultStale();
            renderTracks();
            updateProcessAvailability();
          },
        }, '↓'),
        el('button', {
          type: 'button',
          className: 'icon-btn icon-btn-danger',
          title: 'Remove track',
          'aria-label': `Remove ${trk.name}`,
          onClick: () => {
            state.tracks.splice(idx, 1);
            if (state.tracks.length === 0) {
              state.tracksDirty = false;
              clearProcessedResult();
            } else if (state.result) {
              state.tracksDirty = true;
              markResultStale();
            }
            renderTracks();
            updateProcessAvailability();
          },
        }, '×'),
      ),
    );
    dom.trackList.appendChild(li);
    drawMiniWaveform(canvas, trk.audio, idx === 0 ? '#F6D155' : '#87D7BE');
  });
}

function renderBookends() {
  const introLoaded = Boolean(state.intro);
  const outroLoaded = Boolean(state.outro);
  dom.introName.textContent = introLoaded ? `${state.intro.name} (${formatTime(state.intro.durationS)})` : 'Not loaded';
  dom.introClear.hidden = !introLoaded;
  dom.outroName.textContent = outroLoaded ? `${state.outro.name} (${formatTime(state.outro.durationS)})` : 'Not loaded';
  dom.outroClear.hidden = !outroLoaded;
  const loadedCount = (introLoaded ? 1 : 0) + (outroLoaded ? 1 : 0);
  dom.bookendsStatus.textContent = loadedCount === 0 ? 'None' : `${loadedCount} loaded`;
  dom.bookendsNocutNote.hidden = !(state.config.nocut && loadedCount > 0);
}

function renderPresets() {
  const all = getAllPresets();
  const userPresets = loadUserPresets();
  dom.presetSelect.innerHTML = '';

  const factoryGroup = el('optgroup', { label: 'Factory Presets' });
  for (const p of FACTORY_PRESETS) {
    factoryGroup.appendChild(el('option', { value: p.id, selected: p.id === state.activePresetId }, p.name));
  }
  dom.presetSelect.appendChild(factoryGroup);

  if (userPresets.length) {
    const userGroup = el('optgroup', { label: 'Saved User Presets' });
    for (const p of userPresets) {
      userGroup.appendChild(el('option', { value: p.id, selected: p.id === state.activePresetId }, p.name));
    }
    dom.presetSelect.appendChild(userGroup);
  }

  const active = all.find((p) => p.id === state.activePresetId);
  const isUser = Boolean(active && !active.factory);
  dom.presetUpdate.hidden = !isUser;
  dom.presetRename.hidden = !isUser;
  dom.presetDelete.hidden = !isUser;
  dom.simplePresetDesc.textContent = active ? active.description : 'Custom settings';
}

function setMode(mode) {
  state.mode = mode === 'advanced' ? 'advanced' : 'simple';
  const isAdv = state.mode === 'advanced';
  dom.modeSimple.classList.toggle('is-active', !isAdv);
  dom.modeSimple.setAttribute('aria-selected', String(!isAdv));
  dom.modeAdvanced.classList.toggle('is-active', isAdv);
  dom.modeAdvanced.setAttribute('aria-selected', String(isAdv));
  dom.panelSimple.hidden = isAdv;
  dom.panelAdvanced.hidden = !isAdv;
  if (isAdv) renderAdvancedRack();
  else renderSimpleControls();
  persistState();
}

function renderSimpleControls() {
  const cfg = state.config;
  const pct = Math.round(Math.max(0, Math.min(1, cfg.strength)) * 100);
  dom.simpleStrength.value = String(pct);
  dom.strengthValue.textContent = `${pct}%`;
  dom.strengthLabel.textContent = strengthWord(pct);

  dom.simpleGroups.innerHTML = '';
  for (const g of SIMPLE_GROUP_META) {
    const stageIds = getGroupStages(g);
    const anyOn = stageIds.some((id) => Boolean(cfg[STAGE_BOOL_KEY[id]]));
    const inputId = `grp-${g.key}`;
    const checkbox = el('input', {
      id: inputId,
      type: 'checkbox',
      className: 'switch-input',
      checked: anyOn,
      onChange: (e) => {
        const checked = e.target.checked;
        for (const id of stageIds) {
          const key = STAGE_BOOL_KEY[id];
          if (key) state.config[key] = checked;
        }
        state.activePresetId = '';
        renderSimpleControls();
        renderAdvancedEngine();
        persistState();
      },
    });
    const row = el(
      'label',
      { className: `toggle-row${anyOn ? '' : ' is-off'}`, htmlFor: inputId },
      el(
        'span',
        { className: 'toggle-copy' },
        el('span', { className: 'toggle-title' }, g.title),
        el('span', { className: 'toggle-desc' }, g.desc),
      ),
      checkbox,
      el('span', { className: 'switch-track', 'aria-hidden': 'true' }),
    );
    // htmlFor via setAttribute for label association
    row.setAttribute('for', inputId);
    dom.simpleGroups.appendChild(row);
  }

  if (dom.simpleDenoiseEngine) {
    dom.simpleDenoiseEngine.value = cfg.denoiseEngine === 'spectral' ? 'spectral' : 'neural';
    dom.simpleDenoiseEngine.disabled = !cfg.denoise;
  }
  dom.simpleNocut.checked = Boolean(cfg.nocut);
  dom.simpleFormat.value = cfg.outFormat || 'wav16';

  // Highlight delivery target pill
  let activeTarget = '';
  if (!cfg.master) activeTarget = 'raw';
  else if (Math.abs(cfg.lufs - -16) < 0.25) activeTarget = 'podcast';
  else if (Math.abs(cfg.lufs - -23) < 0.25) activeTarget = 'broadcast';
  else if (Math.abs(cfg.lufs - -14) < 0.25) activeTarget = 'streaming';

  for (const btn of dom.deliveryPills.querySelectorAll('.pill-btn')) {
    const isActive = btn.dataset.target === activeTarget;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }
  renderBookends();
}

function renderAdvancedEngine() {
  const cfg = state.config;
  const pct = Math.round(Math.max(0, Math.min(1, cfg.strength)) * 100);
  dom.advStrength.value = String(pct);
  dom.advStrengthValue.textContent = `${pct}%`;
  dom.advNocut.checked = Boolean(cfg.nocut);
  dom.cfgLufs.value = String(cfg.lufs);
  dom.cfgTruePeak.value = String(cfg.truePeakDb);
  dom.cfgTpMargin.value = String(cfg.tpLimiterMarginDb);
  dom.cfgOutSr.value = String(cfg.outSr || 44100);
  dom.cfgMaster.checked = Boolean(cfg.master);
  dom.cfgSnapshots.checked = Boolean(cfg.keepSnapshots);
}

function renderStageFilters() {
  const categories = [...new Set(STAGE_CATALOG.map((s) => s.category).filter(Boolean))];
  const filters = [
    { key: 'all', label: `All (${STAGE_CATALOG.length})` },
    { key: 'active', label: 'Active' },
    ...categories.map((c) => ({ key: `cat:${c}`, label: c })),
  ];
  dom.stageFilters.innerHTML = '';
  for (const f of filters) {
    dom.stageFilters.appendChild(
      el('button', {
        type: 'button',
        className: `filter-chip${state.stageFilter === f.key ? ' is-active' : ''}`,
        onClick: () => {
          state.stageFilter = f.key;
          renderAdvancedRack();
        },
      }, f.label),
    );
  }
}

function stageMatchesFilter(stageId, normCfg) {
  const f = state.stageFilter;
  if (f === 'all') return true;
  if (f === 'active') return isStageEnabled(stageId, normCfg);
  if (f.startsWith('cat:')) {
    const meta = CATALOG_MAP.get(stageId);
    return meta?.category === f.slice(4);
  }
  return true;
}

function getOverride(stageId, paramKey) {
  const map = state.config.stageOverrides?.[stageId];
  if (map && Object.prototype.hasOwnProperty.call(map, paramKey)) {
    const v = map[paramKey];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function setOverride(stageId, paramKey, val) {
  if (!state.config.stageOverrides) state.config.stageOverrides = {};
  if (!state.config.stageOverrides[stageId]) state.config.stageOverrides[stageId] = {};
  state.config.stageOverrides[stageId][paramKey] = val;
  state.activePresetId = '';
  persistState();
}

function clearOverride(stageId, paramKey) {
  const map = state.config.stageOverrides?.[stageId];
  if (!map) return;
  delete map[paramKey];
  if (!Object.keys(map).length) delete state.config.stageOverrides[stageId];
  state.activePresetId = '';
  persistState();
}

function isConfigLevelParam(stageId, paramKey) {
  // Some params live directly on top-level config (like hpfHz, denoiseDryDb, lufs, etc.)
  return Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, paramKey) &&
    !(stageId === 'tighten' && (paramKey === 'maxPauseS' || paramKey === 'targetPauseS'));
}

function formatAutoVal(val, unit) {
  if (val === null || val === undefined || (typeof val === 'number' && !Number.isFinite(val))) return 'Auto';
  if (typeof val === 'boolean') return val ? 'On' : 'Off';
  if (typeof val === 'number') {
    const str = Number.isInteger(val) ? String(val) : Math.abs(val) < 1 ? val.toFixed(2) : val.toFixed(1);
    return unit ? `${str} ${unit}` : str;
  }
  return String(val);
}

function renderParamDrawer(stageMeta, normCfg) {
  const params = Array.isArray(stageMeta.params) ? stageMeta.params : [];
  const drawer = el('div', { className: 'stage-drawer' });
  drawer.appendChild(el('p', { className: 'stage-drawer-desc' }, stageMeta.description || ''));

  if (!params.length) {
    drawer.appendChild(el('p', { className: 'param-hint' }, 'Automatic stage scaled by Master Strength.'));
    return drawer;
  }

  for (const p of params) {
    const useTopLevel = p.target ? p.target === 'config' : isConfigLevelParam(stageMeta.id, p.key);
    const hasOverride = !useTopLevel && getOverride(stageMeta.id, p.key) !== undefined;
    const autoVal = typeof p.autoFn === 'function' ? p.autoFn(normalizeConfig({ ...state.config, stageOverrides: {} })) : undefined;
    const currentVal = useTopLevel
      ? state.config[p.key]
      : hasOverride
        ? getOverride(stageMeta.id, p.key)
        : autoVal ?? DEFAULT_CONFIG[p.key] ?? '';

    const unit = p.unit || '';

    if (p.type === 'boolean') {
      const check = el('input', {
        type: 'checkbox',
        checked: Boolean(currentVal),
        onChange: (e) => {
          if (useTopLevel) {
            state.config[p.key] = e.target.checked;
            state.activePresetId = '';
            persistState();
            renderSimpleControls();
          } else {
            setOverride(stageMeta.id, p.key, e.target.checked);
          }
          renderAdvancedRack();
        },
      });
      drawer.appendChild(
        el(
          'div',
          { className: 'param-row' },
          el('label', { className: 'inline-check' }, check, el('span', {}, p.label || p.key)),
          p.hint ? el('span', { className: 'param-hint' }, p.hint) : null,
        ),
      );
      continue;
    }

    const min = p.min ?? 0;
    const max = p.max ?? 100;
    const step = p.step ?? 0.1;
    const numericVal = Number.isFinite(Number(currentVal)) ? Number(currentVal) : Number(min);

    const badge = el(
      'span',
      { className: `auto-tag${hasOverride ? ' is-override' : ''}` },
      useTopLevel
        ? formatAutoVal(numericVal, unit)
        : hasOverride
          ? `Override (${formatAutoVal(numericVal, unit)})`
          : `Auto: ${formatAutoVal(autoVal ?? numericVal, unit)}`,
    );

    const range = el('input', {
      type: 'range',
      className: 'range-input',
      min,
      max,
      step,
      value: numericVal,
      'aria-label': `${stageMeta.name} ${p.label}`,
    });

    const num = el('input', {
      type: 'number',
      className: 'num-input',
      min,
      max,
      step,
      value: Number.isInteger(step) ? Math.round(numericVal) : Number(numericVal.toFixed(3)),
      'aria-label': `${stageMeta.name} ${p.label} value`,
    });

    const resetBtn = el('button', {
      type: 'button',
      className: 'btn-link',
      hidden: useTopLevel ? state.config[p.key] === DEFAULT_CONFIG[p.key] : !hasOverride,
      onClick: () => {
        if (useTopLevel) {
          state.config[p.key] = DEFAULT_CONFIG[p.key];
          state.activePresetId = '';
          persistState();
          renderSimpleControls();
        } else {
          clearOverride(stageMeta.id, p.key);
        }
        renderAdvancedRack();
      },
    }, 'Reset');

    const applyVal = (raw) => {
      const v = Number(raw);
      if (!Number.isFinite(v)) return;
      const clamped = Math.max(Number(min), Math.min(Number(max), v));
      range.value = String(clamped);
      num.value = String(Number.isInteger(step) ? Math.round(clamped) : Number(clamped.toFixed(3)));
      if (useTopLevel) {
        state.config[p.key] = clamped;
        state.activePresetId = '';
        badge.textContent = formatAutoVal(clamped, unit);
        resetBtn.hidden = clamped === DEFAULT_CONFIG[p.key];
        renderSimpleControls();
        renderAdvancedEngine();
        persistState();
      } else {
        setOverride(stageMeta.id, p.key, clamped);
        badge.textContent = `Override (${formatAutoVal(clamped, unit)})`;
        badge.classList.add('is-override');
        resetBtn.hidden = false;
      }
      const descEl = drawer.closest('.stage-card')?.querySelector('.stage-desc');
      if (descEl) descEl.textContent = describeStage(stageMeta.id, normalizeConfig(state.config));
    };

    range.addEventListener('input', () => applyVal(range.value));
    num.addEventListener('change', () => applyVal(num.value));

    drawer.appendChild(
      el(
        'div',
        { className: 'param-row' },
        el(
          'div',
          { className: 'param-head' },
          el('span', { className: 'param-label' }, unit ? `${p.label} (${unit})` : p.label),
          el('span', { className: 'param-badges' }, badge, resetBtn),
        ),
        el('div', { className: 'param-input-row' }, range, num),
        p.hint ? el('span', { className: 'param-hint' }, p.hint) : null,
      ),
    );
  }
  return drawer;
}

function reorderInGroup(group, fromId, toId) {
  if (!fromId || !toId || fromId === toId) return;
  const { pre, post } = splitOrderAroundMixdown(state.config.stageOrder);
  const list = group === 'pre' ? pre : post;
  const fi = list.indexOf(fromId);
  const ti = list.indexOf(toId);
  if (fi === -1 || ti === -1) return;
  const [moved] = list.splice(fi, 1);
  list.splice(ti, 0, moved);
  state.config.stageOrder = [...pre, 'mixdown', ...post];
  state.activePresetId = '';
  persistState();
  renderAdvancedRack();
}

function moveStageBy(group, stageId, delta) {
  const { pre, post } = splitOrderAroundMixdown(state.config.stageOrder);
  const list = group === 'pre' ? pre : post;
  const idx = list.indexOf(stageId);
  const target = idx + delta;
  if (idx === -1 || target < 0 || target >= list.length) return;
  [list[idx], list[target]] = [list[target], list[idx]];
  state.config.stageOrder = [...pre, 'mixdown', ...post];
  state.activePresetId = '';
  persistState();
  renderAdvancedRack();
}

function renderStageCard(stageId, group, groupIndex, groupLength, orderNumber, normCfg) {
  const meta = CATALOG_MAP.get(stageId) || { id: stageId, name: stageId, description: '' };
  const isCore = stageId === 'mixdown';
  const enabled = isStageEnabled(stageId, normCfg);
  const expanded = state.expandedStages.has(stageId);
  const overridesCount = Object.keys(state.config.stageOverrides?.[stageId] || {}).length;
  const canReorder = !isCore && meta.reorderable !== false && state.stageFilter === 'all';
  const lockedByNocut = Boolean(state.config.nocut && meta.timelineEdit);

  const card = el('div', {
    className: `stage-card${enabled ? '' : ' is-disabled'}${isCore ? ' is-core' : ''}`,
    dataset: { stageId, group },
    draggable: canReorder ? 'true' : undefined,
  });

  if (canReorder) {
    card.addEventListener('dragstart', (e) => {
      state.dragStageId = stageId;
      state.dragGroup = group;
      card.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', stageId);
    });
    card.addEventListener('dragend', () => {
      state.dragStageId = null;
      state.dragGroup = null;
      dom.stageRack.querySelectorAll('.is-dragging,.is-drop-target').forEach((n) => {
        n.classList.remove('is-dragging', 'is-drop-target');
      });
    });
    card.addEventListener('dragover', (e) => {
      if (state.dragGroup !== group || state.dragStageId === stageId) return;
      e.preventDefault();
      card.classList.add('is-drop-target');
    });
    card.addEventListener('dragleave', () => {
      card.classList.remove('is-drop-target');
    });
    card.addEventListener('drop', (e) => {
      if (state.dragGroup !== group) return;
      e.preventDefault();
      card.classList.remove('is-drop-target');
      reorderInGroup(group, state.dragStageId, stageId);
    });
  }

  const toggle = el('input', {
    type: 'checkbox',
    className: 'stage-check',
    checked: isCore ? true : stageId === 'master' ? Boolean(state.config.master) : enabled,
    disabled: isCore || lockedByNocut,
    'aria-label': `Toggle ${meta.name}`,
    onChange: (e) => {
      const checked = e.target.checked;
      if (stageId === 'repair') {
        state.config.declip = checked;
        if (!checked) state.config.hpfHz = 0;
        else if (state.config.hpfHz <= 0) state.config.hpfHz = DEFAULT_CONFIG.hpfHz;
      } else {
        const key = STAGE_BOOL_KEY[stageId];
        if (key) state.config[key] = checked;
      }
      state.activePresetId = '';
      renderAdvancedRack();
      renderSimpleControls();
      persistState();
    },
  });

  const row = el(
    'div',
    { className: 'stage-row' },
    el('span', { className: `drag-handle${canReorder ? '' : ' is-static'}`, title: 'Drag to reorder', 'aria-hidden': 'true' }, '⋮⋮'),
    toggle,
    el(
      'div',
      { className: 'stage-info' },
      el(
        'div',
        { className: 'stage-title-line' },
        el('span', { className: 'stage-num' }, String(orderNumber).padStart(2, '0')),
        el('span', { className: 'stage-name' }, meta.name || stageId),
        isCore ? el('span', { className: 'stage-badge is-core' }, 'Core') : null,
        stageId === 'master' && !state.config.master ? el('span', { className: 'stage-badge is-cut' }, 'Raw Mix') : null,
        lockedByNocut ? el('span', { className: 'stage-badge is-cut' }, 'Locked') : null,
        overridesCount > 0 ? el('span', { className: 'stage-badge is-custom' }, `${overridesCount} custom`) : null,
      ),
      el('div', { className: 'stage-desc' }, describeStage(stageId, normCfg)),
    ),
    el(
      'div',
      { className: 'stage-controls' },
      !isCore && meta.reorderable !== false
        ? el('button', {
            type: 'button',
            className: 'icon-btn',
            title: `Move ${meta.name} up`,
            'aria-label': `Move ${meta.name} up`,
            disabled: groupIndex === 0 || state.stageFilter !== 'all',
            onClick: () => moveStageBy(group, stageId, -1),
          }, '↑')
        : null,
      !isCore && meta.reorderable !== false
        ? el('button', {
            type: 'button',
            className: 'icon-btn',
            title: `Move ${meta.name} down`,
            'aria-label': `Move ${meta.name} down`,
            disabled: groupIndex === groupLength - 1 || state.stageFilter !== 'all',
            onClick: () => moveStageBy(group, stageId, 1),
          }, '↓')
        : null,
      el('button', {
        type: 'button',
        className: 'icon-btn',
        title: expanded ? 'Collapse parameters' : 'Configure parameters',
        'aria-expanded': String(expanded),
        'aria-label': `${expanded ? 'Collapse' : 'Configure'} ${meta.name}`,
        onClick: () => {
          if (expanded) state.expandedStages.delete(stageId);
          else state.expandedStages.add(stageId);
          renderAdvancedRack();
        },
      }, expanded ? '▾' : '▸'),
    ),
  );

  card.appendChild(row);
  if (expanded) {
    card.appendChild(renderParamDrawer(meta, normCfg));
  }
  return card;
}

function renderAdvancedRack() {
  renderAdvancedEngine();
  renderStageFilters();
  dom.stageRack.innerHTML = '';

  const normCfg = normalizeConfig(state.config);
  const { pre, post } = splitOrderAroundMixdown(state.config.stageOrder);
  let num = 1;

  const visiblePre = pre.filter((id) => stageMatchesFilter(id, normCfg));
  if (visiblePre.length) {
    dom.stageRack.appendChild(el('div', { className: 'rack-divider' }, 'Pre-mixdown (per-track & alignment)'));
    pre.forEach((id, i) => {
      const n = num++;
      if (!stageMatchesFilter(id, normCfg)) return;
      dom.stageRack.appendChild(renderStageCard(id, 'pre', i, pre.length, n, normCfg));
    });
  } else {
    num += pre.length;
  }

  const mixNum = num++;
  if (stageMatchesFilter('mixdown', normCfg)) {
    dom.stageRack.appendChild(el('div', { className: 'rack-divider' }, 'Summing bus'));
    dom.stageRack.appendChild(renderStageCard('mixdown', 'core', 0, 1, mixNum, normCfg));
  }

  const visiblePost = post.filter((id) => stageMatchesFilter(id, normCfg));
  if (visiblePost.length) {
    dom.stageRack.appendChild(el('div', { className: 'rack-divider' }, 'Post-mixdown (bus)'));
    post.forEach((id, i) => {
      const n = num++;
      if (!stageMatchesFilter(id, normCfg)) return;
      dom.stageRack.appendChild(renderStageCard(id, 'post', i, post.length, n, normCfg));
    });
  } else {
    num += post.length;
  }

  const masterNum = num++;
  if (stageMatchesFilter('master', normCfg)) {
    dom.stageRack.appendChild(el('div', { className: 'rack-divider' }, 'Mastering'));
    dom.stageRack.appendChild(renderStageCard('master', 'master', 0, 1, masterNum, normCfg));
  }
}

function formatTrackChipText() {
  const count = state.tracks.length;
  if (!count) return '';
  const maxDur = Math.max(...state.tracks.map((t) => t.durationS));
  const bookends = (state.intro ? 1 : 0) + (state.outro ? 1 : 0);
  const bText = bookends ? ` · +${bookends} bookend${bookends > 1 ? 's' : ''}` : '';
  return `${count} track${count > 1 ? 's' : ''} · ${formatTime(maxDur)}${bText}`;
}

function renderSessionChips() {
  const text = formatTrackChipText();
  for (const chip of [dom.step2SessionChip, dom.step4SessionChip]) {
    if (!chip) continue;
    chip.hidden = !text;
    chip.textContent = text;
  }
}

function renderProcessSummary() {
  const count = state.tracks.length;
  if (!count) {
    dom.sumTracks.textContent = 'None loaded';
    dom.sumTracksSub.textContent = 'Add audio in Step 1';
  } else {
    const maxDur = Math.max(...state.tracks.map((t) => t.durationS));
    const names = state.tracks.map((t) => t.name).join(', ');
    dom.sumTracks.textContent = `${count} track${count > 1 ? 's' : ''} · ${formatTime(maxDur)}`;
    const bookends = (state.intro ? 1 : 0) + (state.outro ? 1 : 0);
    dom.sumTracksSub.textContent = bookends ? `${names} (+${bookends} bookend${bookends > 1 ? 's' : ''})` : names;
    dom.sumTracksSub.title = dom.sumTracksSub.textContent;
  }

  const all = getAllPresets();
  const activePreset = all.find((p) => p.id === state.activePresetId);
  const pct = Math.round(Math.max(0, Math.min(1, state.config.strength)) * 100);
  dom.sumPreset.textContent = activePreset ? activePreset.name : 'Custom settings';
  dom.sumPresetSub.textContent = `${pct}% ${strengthWord(pct)} · ${state.mode === 'advanced' ? 'Advanced' : 'Simple'} mode`;

  const normCfg = normalizeConfig(state.config);
  const enabledCount = DEFAULT_STAGE_ORDER.filter((id) => isStageEnabled(id, normCfg)).length;
  const engineLabel = !state.config.denoise
    ? 'Denoise off'
    : state.config.denoiseEngine === 'spectral'
      ? 'Spectral DSP'
      : 'DeepFilterNet3';
  dom.sumDenoise.textContent = engineLabel;
  dom.sumStagesSub.textContent = `${enabledCount} of ${DEFAULT_STAGE_ORDER.length} stages${state.config.nocut ? ' · Locked' : ''}`;

  const fmtOpt = FORMAT_OPTIONS.find((f) => f.value === (state.config.outFormat || 'wav16'));
  dom.sumTarget.textContent = state.config.master
    ? `${fmtLufs(state.config.lufs)} LUFS`
    : 'Raw Mix';
  dom.sumFormatSub.textContent = fmtOpt ? fmtOpt.label : (state.config.outFormat || 'WAV 16-bit');
}

function markResultStale() {
  if (!state.result) return;
  state.resultStale = true;
  renderWizard();
}

function clearProcessedResult() {
  player.stop();
  state.result = null;
  state.resultStale = false;
  state.encodedCache.clear();
  dom.qcStatusBadge.textContent = 'Awaiting render';
  dom.qcStatusBadge.className = 'status-badge is-idle';
  dom.qcLufs.textContent = '—';
  dom.qcDualLufs.textContent = '—';
  dom.qcDualLufs.className = 'qc-value num-value';
  dom.qcTp.textContent = '—';
  dom.qcTp.className = 'qc-value num-value';
  dom.qcLra.textContent = '—';
  dom.qcLra.className = 'qc-value num-value';
  dom.qcDuration.textContent = '—';
  dom.qcTime.textContent = '—';
  dom.qcWarnings.hidden = true;
  dom.exportFormat.disabled = true;
  dom.downloadAudio.disabled = true;
  dom.downloadQc.disabled = true;
  dom.exportStatus.textContent = '';
  dom.logDetails.hidden = true;
  dom.snapshotBar.hidden = true;
  dom.durationDiffNote.hidden = true;
  dom.processCompleteNote.hidden = true;
  waveformView?.setData({ peaksBefore: null, peaksAfter: null, durationBefore: 0, durationAfter: 0 });
}

function renderWizard() {
  const hasTracks = state.tracks.length > 0;
  const hasResult = Boolean(state.result);
  const busy = state.processing;

  // Enforce step validity if tracks/results were removed
  if (!hasTracks && state.step > 2) state.step = 1;
  if (!hasResult && state.step === 4) state.step = hasTracks ? 3 : 1;

  // Show active step panel
  dom.stepPanels.forEach((panel, idx) => {
    const n = idx + 1;
    panel.hidden = n !== state.step;
  });

  // Update stepper buttons
  const unlocked = {
    1: !busy,
    2: !busy,
    3: hasTracks && !busy,
    4: hasResult && !busy,
  };
  const complete = {
    1: hasTracks,
    2: hasTracks && (state.step >= 3 || hasResult),
    3: hasResult && !state.resultStale,
    4: false,
  };

  dom.stepTabs.forEach((btn, idx) => {
    const n = idx + 1;
    const isActive = n === state.step;
    const isDone = complete[n];
    btn.disabled = !isActive && !unlocked[n];
    btn.classList.toggle('is-active', isActive);
    btn.classList.toggle('is-complete', isDone);
    if (isActive) btn.setAttribute('aria-current', 'step');
    else btn.removeAttribute('aria-current');
    const numEl = btn.querySelector('.stepper-num');
    if (numEl) numEl.textContent = isDone && !isActive ? '✓' : String(n);
  });

  renderSessionChips();
  renderProcessSummary();

  // Stale banner on Step 4
  if (dom.staleResultBanner) {
    dom.staleResultBanner.hidden = !(hasResult && state.resultStale && state.step === 4);
  }
  if (dom.processCompleteNote) {
    dom.processCompleteNote.hidden = !(hasResult && !state.resultStale && !busy);
  }

  // Footer Prev / Next / Hint / Start over
  dom.wizardPrev.disabled = busy || state.step === 1;
  dom.wizardPrev.hidden = state.step === 1;
  dom.wizardStartOver.hidden = state.step !== 4;

  if (state.step === 1) {
    dom.wizardNext.hidden = false;
    dom.wizardNext.disabled = !hasTracks || busy;
    dom.wizardNext.textContent = 'Next: Configure →';
    dom.wizardNavHint.textContent = hasTracks
      ? `${state.tracks.length} track${state.tracks.length > 1 ? 's' : ''} ready. Click Next to choose cleanup settings.`
      : 'Add audio or click “Try sample podcast” to continue.';
  } else if (state.step === 2) {
    dom.wizardNext.hidden = false;
    dom.wizardNext.disabled = !hasTracks || busy;
    dom.wizardNext.textContent = 'Next: Process →';
    if (!hasTracks) {
      dom.wizardNavHint.textContent = 'Add at least one track in Step 1 before processing.';
    } else {
      const pct = Math.round(Math.max(0, Math.min(1, state.config.strength)) * 100);
      const engine = !state.config.denoise ? 'Denoise off' : state.config.denoiseEngine === 'spectral' ? 'Spectral' : 'DeepFilterNet3';
      const target = state.config.master ? `${fmtLufs(state.config.lufs)} LUFS` : 'Raw Mix';
      dom.wizardNavHint.textContent = `${pct}% strength · ${engine} · ${target}`;
    }
  } else if (state.step === 3) {
    dom.wizardNext.hidden = false;
    dom.wizardNext.disabled = !hasResult || busy;
    dom.wizardNext.textContent = 'Next: Export →';
    if (busy) {
      dom.wizardNavHint.textContent = 'Processing locally — wait for completion or cancel above.';
    } else if (hasResult && !state.resultStale) {
      dom.wizardNavHint.textContent = 'Render complete — proceed to listen and download.';
    } else if (hasResult && state.resultStale) {
      dom.wizardNavHint.textContent = 'Settings changed — re-run above, or view your previous render.';
    } else {
      dom.wizardNavHint.textContent = 'Click “Process Podcast” above to run the pipeline.';
    }
  } else {
    dom.wizardNext.hidden = true;
    dom.wizardNavHint.textContent = state.resultStale
      ? 'Previous render shown — reprocess in Step 3 to apply changes.'
      : 'All done — compare A/B above and download your audio.';
  }
}

function goToStep(step, { scroll = true } = {}) {
  const target = Math.max(1, Math.min(4, Number(step)));
  if (state.processing && target !== 3) return;
  if (target === 3 && !state.tracks.length) {
    showToast('Add at least one audio track first.', true);
    return;
  }
  if (target === 4 && !state.result) return;
  state.step = target;
  if (target === 2) {
    if (state.mode === 'advanced') renderAdvancedRack();
    else renderSimpleControls();
  }
  renderWizard();
  if (target === 4) {
    requestAnimationFrame(() => waveformView?.draw());
  }
  const labels = ['', 'Step 1 of 4: Add Audio', 'Step 2 of 4: Configure', 'Step 3 of 4: Process', 'Step 4 of 4: Export'];
  if (dom.wizardAnnounce) dom.wizardAnnounce.textContent = labels[target] || '';
  if (scroll && window.scrollY > 40) {
    window.scrollTo(0, 0);
  }
}

function updateProcessAvailability() {
  const hasTracks = state.tracks.length > 0;
  dom.processBtn.disabled = !hasTracks || state.processing;
  dom.processBtn.textContent = state.result && !state.resultStale
    ? 'Re-process Podcast'
    : state.result && state.resultStale
      ? 'Process Updated Settings'
      : 'Process Podcast';

  if (state.processing) {
    dom.processCardTitle.textContent = 'Processing locally…';
    dom.processHint.textContent = 'Running in a background Web Worker. Keep this tab open until finished.';
  } else if (!hasTracks) {
    dom.processCardTitle.textContent = 'Add audio first';
    dom.processHint.textContent = 'Return to Step 1 to load audio tracks or try the sample podcast.';
  } else if (state.result && !state.resultStale) {
    dom.processCardTitle.textContent = 'Render complete';
    dom.processHint.textContent = 'Your audio is ready to audition and export in Step 4.';
  } else if (state.result && state.resultStale) {
    dom.processCardTitle.textContent = 'Settings or tracks changed';
    dom.processHint.textContent = 'Click below to re-run the pipeline with your latest changes.';
  } else {
    const totalDur = Math.max(...state.tracks.map((t) => t.durationS));
    dom.processCardTitle.textContent = 'Ready to process';
    dom.processHint.textContent = `${state.tracks.length} track${state.tracks.length > 1 ? 's' : ''} (longest ${formatTime(totalDur)}) · Runs 100% locally in your browser.`;
  }
  renderWizard();
}

// ---------------------------------------------------------------------------
// Web Worker Lifecycle & Processing
// ---------------------------------------------------------------------------
function ensureWorker() {
  if (state.worker) return state.worker;
  const worker = new Worker('./dsp/worker.js', { type: 'module' });
  worker.addEventListener('message', onWorkerMessage);
  worker.addEventListener('error', (err) => {
    stopProcessingUi();
    showError(`DSP worker error: ${err.message || 'unknown runtime failure'}`);
  });
  state.worker = worker;
  return worker;
}

function stopProcessingUi() {
  state.processing = false;
  state.activeJobId = null;
  clearInterval(state.elapsedTimer);
  state.elapsedTimer = null;
  dom.cancelBtn.hidden = true;
  dom.progressBox.hidden = true;
  updateProcessAvailability();
}

function onWorkerMessage(e) {
  const msg = e.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'progress' && msg.jobId === state.activeJobId) {
    const pct = Math.max(0, Math.min(100, Math.round((msg.overallProgress ?? 0) * 100)));
    const elapsedS = ((msg.elapsedMs ?? (performance.now() - state.progressStartMs)) / 1000).toFixed(1);
    state.lastElapsedText = `${elapsedS}s`;
    const idx = Math.max(1, msg.stageIndex ?? 1);
    const total = Math.max(1, msg.totalStages ?? 19);
    dom.progressStageLabel.textContent = `Stage ${Math.min(idx, total)} of ${total} · ${msg.stageName || msg.stageId || 'Working'}`;
    dom.progressMeta.textContent = `${pct}% · ${state.lastElapsedText}`;
    dom.progressFill.style.width = `${pct}%`;
    dom.progressBarAria.setAttribute('aria-valuenow', String(pct));
    dom.progressDesc.textContent = msg.statusText || msg.describe || '';
    return;
  }

  if (msg.type === 'stageDone' && msg.jobId === state.activeJobId) {
    return;
  }

  if (msg.type === 'complete' && msg.jobId === state.activeJobId) {
    state.result = msg;
    state.resultStale = false;
    state.tracksDirty = false;
    state.lastProcessedConfigKey = state.pendingConfigKey || configSignature(state.config);
    state.encodedCache.clear();
    stopProcessingUi();
    renderResults(msg);
    goToStep(4);
    return;
  }

  if (msg.type === 'cancelled' && msg.jobId === state.activeJobId) {
    stopProcessingUi();
    showToast('Processing cancelled.');
    return;
  }

  if (msg.type === 'encoded') {
    const jobMeta = state.encodeMetaByJob.get(msg.jobId);
    state.encodeMetaByJob.delete(msg.jobId);
    if (!jobMeta) return;
    const meta = FORMAT_OPTIONS.find((f) => f.value === jobMeta.format);
    const entry = {
      bytes: msg.bytes,
      mimeType: msg.mimeType,
      ext: msg.ext,
      effectiveSr: msg.effectiveSr || state.result?.outputSr,
      qc: msg.qc,
    };
    state.encodedCache.set(jobMeta.format, entry);
    if (msg.jobId === state.encodeJobId) {
      const label = meta?.fileTag ? `${msg.ext.toUpperCase()} ${meta.fileTag}` : msg.ext.toUpperCase();
      const srText = entry.effectiveSr ? ` · ${fmtSampleRate(entry.effectiveSr)}` : '';
      dom.exportStatus.textContent = `Ready · ${label}${srText} (${(msg.bytes.byteLength / 1024 / 1024).toFixed(2)} MB)`;
      dom.downloadAudio.disabled = false;
    }
    if (jobMeta.autoDownload) {
      const base = sanitizeBaseName(state.tracks[0]?.name || 'podcast');
      const suffix = meta?.fileTag ? `-${meta.fileTag}` : '';
      triggerDownload(
        msg.bytes,
        `${base}-podcare${suffix}.${msg.ext || meta?.ext || 'wav'}`,
        msg.mimeType || meta?.mime || 'audio/wav',
      );
    }
    return;
  }

  if (msg.type === 'error') {
    if (msg.jobId === state.activeJobId) {
      stopProcessingUi();
      showError(msg.message || 'Processing failed.');
    } else if (state.encodeMetaByJob.has(msg.jobId)) {
      state.encodeMetaByJob.delete(msg.jobId);
      dom.exportStatus.textContent = `Encode error: ${msg.message}`;
      showError(`Export failed: ${msg.message}`);
    }
  }
}

function startProcessing() {
  if (!state.tracks.length || state.processing) return;
  clearError();
  player.stop();

  const jobId = `job-${++state.jobSeq}`;
  state.activeJobId = jobId;
  state.pendingConfigKey = configSignature(state.config);
  state.processing = true;
  state.progressStartMs = performance.now();
  dom.cancelBtn.hidden = false;
  dom.progressBox.hidden = false;
  dom.progressStageLabel.textContent = 'Starting DSP pipeline…';
  dom.progressMeta.textContent = '0% · 0.0s';
  dom.progressFill.style.width = '0%';
  dom.progressBarAria.setAttribute('aria-valuenow', '0');
  dom.progressDesc.textContent = '';
  updateProcessAvailability();

  state.elapsedTimer = setInterval(() => {
    const s = ((performance.now() - state.progressStartMs) / 1000).toFixed(1);
    const pct = dom.progressBarAria.getAttribute('aria-valuenow') || '0';
    dom.progressMeta.textContent = `${pct}% · ${s}s`;
  }, 150);

  const worker = ensureWorker();
  // Clone arrays before posting so original tracks stay intact for re-runs!
  const tracksPayload = state.tracks.map((t) => ({
    name: t.name,
    audio: t.audio.slice(),
    sr: t.sr,
  }));
  const introPayload = state.intro
    ? { name: state.intro.name, audio: state.intro.audio.slice(), sr: state.intro.sr }
    : null;
  const outroPayload = state.outro
    ? { name: state.outro.name, audio: state.outro.audio.slice(), sr: state.outro.sr }
    : null;

  worker.postMessage({
    type: 'process',
    jobId,
    tracks: tracksPayload,
    intro: introPayload,
    outro: outroPayload,
    config: clonePlainConfig(state.config),
  });
}

function cancelProcessing() {
  if (!state.processing || !state.worker) return;
  const jobId = state.activeJobId;
  state.worker.postMessage({ type: 'cancel', jobId });
  // Terminate promptly if stuck in a tight loop after 600 ms
  setTimeout(() => {
    if (state.processing && state.activeJobId === jobId && state.worker) {
      state.worker.terminate();
      state.worker = null;
      stopProcessingUi();
      showToast('Processing cancelled.');
    }
  }, 600);
}

// ---------------------------------------------------------------------------
// Results, QC & Instant Re-Encoding
// ---------------------------------------------------------------------------
function renderResults(res) {
  const {
    outputAudio,
    rawMixAudio,
    outputSr,
    qc,
    stageLogs = [],
    snapshots = [],
    peaksBefore,
    peaksAfter,
    inputDurationS,
    outputDurationS,
    totalTimeMs,
  } = res;

  player.loadResults({
    originalAudio: rawMixAudio,
    processedAudio: outputAudio,
    sr: outputSr,
    snapshots,
  });

  waveformView.setData({
    peaksBefore: peaksBefore || computeWaveformPeaks(rawMixAudio, 700),
    peaksAfter: peaksAfter || computeWaveformPeaks(outputAudio, 700),
    durationBefore: rawMixAudio.length / outputSr,
    durationAfter: outputAudio.length / outputSr,
  });
  waveformView.setPlayhead(0, outputAudio.length / outputSr, player.activeSource);

  // Duration diff notice if tighten changed length
  const durDiff = Math.abs(inputDurationS - outputDurationS);
  if (durDiff >= 0.08) {
    const trimmed = inputDurationS - outputDurationS;
    dom.durationDiffNote.hidden = false;
    dom.durationDiffNote.textContent = trimmed > 0
      ? `Timeline tightened by ${trimmed.toFixed(2)}s (${formatTime(inputDurationS)} → ${formatTime(outputDurationS)}). A/B switching clamps cleanly to the active duration.`
      : `Output duration changed by ${Math.abs(trimmed).toFixed(2)}s (${formatTime(inputDurationS)} → ${formatTime(outputDurationS)}).`;
  } else {
    dom.durationDiffNote.hidden = true;
  }

  // Stage snapshot audition selector
  if (Array.isArray(snapshots) && snapshots.length > 0) {
    dom.snapshotBar.hidden = false;
    dom.snapshotSelect.innerHTML = '';
    dom.snapshotSelect.appendChild(el('option', { value: '' }, 'Use A/B toggle (Original / Final)'));
    for (const snap of snapshots) {
      dom.snapshotSelect.appendChild(el('option', { value: snap.stageId }, `After: ${snap.stageName || snap.stageId}`));
    }
  } else {
    dom.snapshotBar.hidden = true;
  }

  // QC metrics
  const ok = Boolean(qc?.ok);
  dom.qcStatusBadge.textContent = ok ? 'QC Pass' : `${qc?.warnings?.length || 1} warning${qc?.warnings?.length === 1 ? '' : 's'}`;
  dom.qcStatusBadge.className = `status-badge ${ok ? 'is-pass' : 'is-warn'}`;

  dom.qcLufs.textContent = `${fmtLufs(qc?.lufs)} LUFS`;
  dom.qcDualLufs.textContent = `${fmtLufs(qc?.lufsDualMono)} LUFS`;
  dom.qcDualLufs.className = `qc-value num-value ${
    state.config.master && qc && Math.abs(qc.lufsDualMono - qc.targetLufs) > 1.0 ? 'is-warn' : 'is-pass'
  }`;
  dom.qcTargetSub.textContent = state.config.master ? `Target ${fmtLufs(qc?.targetLufs)} LUFS` : 'Raw mix (no target)';

  dom.qcTp.textContent = `${fmtLufs(qc?.truePeakDb)} dBTP`;
  dom.qcTp.className = `qc-value num-value ${
    qc && qc.truePeakDb > (qc.targetTruePeakDb ?? state.config.truePeakDb) + 0.1 ? 'is-warn' : 'is-pass'
  }`;
  dom.qcTpSub.textContent = `Ceiling ${fmtLufs(qc?.targetTruePeakDb ?? state.config.truePeakDb)} dBTP`;

  dom.qcLra.textContent = Number.isFinite(qc?.lra) ? `${qc.lra.toFixed(1)} LU` : '—';
  dom.qcLra.className = `qc-value num-value ${qc && qc.lra > 15 ? 'is-warn' : ''}`;

  dom.qcDuration.textContent = `${formatTime(outputDurationS)}`;
  const savedS = inputDurationS - outputDurationS;
  dom.qcTrimmed.textContent = Math.abs(savedS) >= 0.05
    ? `${formatTime(inputDurationS)} → ${savedS > 0 ? `−${savedS.toFixed(1)}s` : `+${Math.abs(savedS).toFixed(1)}s`}`
    : `${fmtSampleRate(outputSr)} · Locked`;

  const sec = (totalTimeMs || 0) / 1000;
  dom.qcTime.textContent = `${sec.toFixed(2)}s`;
  const rtf = sec > 0 && inputDurationS > 0 ? inputDurationS / sec : 0;
  dom.qcSpeed.textContent = rtf > 0 ? `${rtf.toFixed(1)}× realtime` : 'Local worker';

  // Warnings
  const warnings = Array.isArray(qc?.warnings) ? qc.warnings : [];
  dom.qcWarnings.innerHTML = '';
  if (warnings.length) {
    dom.qcWarnings.hidden = false;
    for (const w of warnings) dom.qcWarnings.appendChild(el('li', {}, w));
  } else {
    dom.qcWarnings.hidden = true;
  }

  // Export bar
  dom.exportFormat.value = state.config.outFormat || 'wav16';
  dom.exportFormat.disabled = false;
  dom.downloadAudio.disabled = false;
  dom.downloadQc.disabled = false;
  dom.exportStatus.textContent = `Ready · ${FORMAT_OPTIONS.find((f) => f.value === dom.exportFormat.value)?.label || 'WAV'} at ${fmtSampleRate(outputSr)}`;

  // Processing log
  dom.logDetails.hidden = false;
  dom.logCount.textContent = `${stageLogs.length} stages`;
  dom.stageLogList.innerHTML = '';
  for (const entry of stageLogs) {
    dom.stageLogList.appendChild(
      el(
        'li',
        { className: `stage-log-item${entry.skipped ? ' is-skipped' : ''}` },
        el('span', { className: 'log-stage-name' }, entry.stageName || entry.stageId),
        el('span', { className: 'log-stage-msg' }, entry.log || '—'),
        el('span', { className: 'log-stage-ms' }, entry.durationMs !== undefined ? `${Math.round(entry.durationMs)} ms` : ''),
      ),
    );
  }
}

function requestEncode(format, autoDownload = false) {
  if (!state.result) return;
  const cached = state.encodedCache.get(format);
  const meta = FORMAT_OPTIONS.find((f) => f.value === format);
  if (cached) {
    const label = meta?.fileTag ? `${cached.ext.toUpperCase()} ${meta.fileTag}` : cached.ext.toUpperCase();
    const srText = cached.effectiveSr ? ` · ${fmtSampleRate(cached.effectiveSr)}` : '';
    dom.exportStatus.textContent = `Ready · ${label}${srText} (${(cached.bytes.byteLength / 1024 / 1024).toFixed(2)} MB)`;
    if (autoDownload) {
      const base = sanitizeBaseName(state.tracks[0]?.name || 'podcast');
      const suffix = meta?.fileTag ? `-${meta.fileTag}` : '';
      triggerDownload(cached.bytes, `${base}-podcare${suffix}.${cached.ext}`, cached.mimeType);
    }
    return;
  }

  const jobId = `enc-${++state.jobSeq}`;
  state.encodeJobId = jobId;
  state.encodeMetaByJob.set(jobId, { format, autoDownload });
  dom.exportStatus.textContent = `Encoding ${meta?.label || format} locally…`;

  const worker = ensureWorker();
  worker.postMessage({
    type: 'encode',
    jobId,
    audio: state.result.outputAudio.slice(),
    sr: state.result.outputSr,
    outSr: state.result.outputSr,
    outFormat: format,
    config: clonePlainConfig(state.config),
  });
}

// ---------------------------------------------------------------------------
// Preset Dialog & Events
// ---------------------------------------------------------------------------
function openPresetDialog(mode, defaultValue = '') {
  state.presetDialogMode = mode;
  dom.presetDialogLabel.textContent = mode === 'rename' ? 'Rename preset' : 'New preset name';
  dom.presetDialogInput.value = defaultValue;
  dom.presetDialog.hidden = false;
  dom.presetDialogInput.focus();
  dom.presetDialogInput.select();
}

function closePresetDialog() {
  state.presetDialogMode = null;
  dom.presetDialog.hidden = true;
}

dom.presetSelect.addEventListener('change', () => {
  const id = dom.presetSelect.value;
  const found = getAllPresets().find((p) => p.id === id);
  if (!found) return;
  state.activePresetId = found.id;
  state.config = clonePlainConfig(found.config);
  renderPresets();
  renderSimpleControls();
  renderAdvancedRack();
  persistState();
  showToast(`Loaded preset: ${found.name}`);
});

dom.presetSave.addEventListener('click', () => openPresetDialog('save', ''));
dom.presetRename.addEventListener('click', () => {
  const active = loadUserPresets().find((p) => p.id === state.activePresetId);
  if (!active) return;
  openPresetDialog('rename', active.name);
});
dom.presetDialogCancel.addEventListener('click', closePresetDialog);
dom.presetDialog.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = dom.presetDialogInput.value.trim();
  if (!name) return;
  try {
    if (state.presetDialogMode === 'save') {
      const created = createUserPreset(name, state.config);
      state.activePresetId = created.id;
      showToast(`Saved preset: ${created.name}`);
    } else if (state.presetDialogMode === 'rename') {
      const updated = renameUserPreset(state.activePresetId, name);
      showToast(`Renamed preset: ${updated.name}`);
    }
    closePresetDialog();
    renderPresets();
    persistState();
  } catch (err) {
    showToast(err.message, true);
  }
});

dom.presetUpdate.addEventListener('click', () => {
  try {
    const updated = updateUserPreset(state.activePresetId, state.config);
    renderPresets();
    showToast(`Updated preset: ${updated.name}`);
  } catch (err) {
    showToast(err.message, true);
  }
});

dom.presetDuplicate.addEventListener('click', () => {
  const source = getAllPresets().find((p) => p.id === state.activePresetId) || {
    name: 'Custom',
    description: 'Duplicated from current settings.',
    config: state.config,
  };
  try {
    const copy = duplicatePreset({ ...source, config: state.config });
    state.activePresetId = copy.id;
    renderPresets();
    persistState();
    showToast(`Duplicated as: ${copy.name}`);
  } catch (err) {
    showToast(err.message, true);
  }
});

dom.presetDelete.addEventListener('click', () => {
  const active = loadUserPresets().find((p) => p.id === state.activePresetId);
  if (!active) return;
  deleteUserPreset(active.id);
  state.activePresetId = FACTORY_PRESETS[0].id;
  state.config = clonePlainConfig(FACTORY_PRESETS[0].config);
  renderPresets();
  renderSimpleControls();
  renderAdvancedRack();
  persistState();
  showToast(`Deleted preset: ${active.name}`);
});

dom.presetExport.addEventListener('click', () => {
  const list = loadUserPresets();
  if (!list.length) {
    showToast('Save at least one custom preset before exporting.', true);
    return;
  }
  triggerDownload(exportPresetsJson(list), 'podcare-presets.json', 'application/json');
  showToast(`Exported ${list.length} preset${list.length > 1 ? 's' : ''}.`);
});

dom.presetImportBtn.addEventListener('click', () => dom.presetImportFile.click());
dom.presetImportFile.addEventListener('change', async () => {
  const file = dom.presetImportFile.files?.[0];
  dom.presetImportFile.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const added = importPresetsJson(text);
    state.activePresetId = added[0].id;
    state.config = clonePlainConfig(added[0].config);
    renderPresets();
    renderSimpleControls();
    renderAdvancedRack();
    persistState();
    showToast(`Imported ${added.length} preset${added.length > 1 ? 's' : ''}.`);
  } catch (err) {
    showToast(err.message, true);
  }
});

// Mode switch
dom.modeSimple.addEventListener('click', () => setMode('simple'));
dom.modeAdvanced.addEventListener('click', () => setMode('advanced'));

// Tracks & Drag-Drop
dom.browseTracks.addEventListener('click', (e) => {
  e.stopPropagation();
  dom.trackFileInput.click();
});
dom.dropzone.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  dom.trackFileInput.click();
});
dom.dropzone.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target === dom.dropzone) {
    e.preventDefault();
    dom.trackFileInput.click();
  }
});
dom.trackFileInput.addEventListener('change', () => {
  addTrackFiles(dom.trackFileInput.files);
  dom.trackFileInput.value = '';
});
dom.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dom.dropzone.classList.add('is-dragover');
});
dom.dropzone.addEventListener('dragleave', () => dom.dropzone.classList.remove('is-dragover'));
dom.dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dom.dropzone.classList.remove('is-dragover');
  if (e.dataTransfer?.files?.length) addTrackFiles(e.dataTransfer.files);
});

dom.loadSample.addEventListener('click', (e) => {
  e.stopPropagation();
  clearError();
  const sampleTracks = generateSamplePodcast();
  state.tracks = sampleTracks.map((t, i) => ({
    id: `sample-${Date.now()}-${i}`,
    origSr: t.sr,
    ...t,
  }));
  if (state.result) state.tracksDirty = true;
  markResultStale();
  dom.decodeStatus.hidden = false;
  dom.decodeStatus.classList.remove('is-error');
  dom.decodeStatus.textContent = 'Loaded 2 synthetic tracks (Host + Guest, 8.0s, 50 Hz hum, 2.25s pause, +32 ms lag).';
  renderTracks();
  updateProcessAvailability();
});

dom.clearTracks.addEventListener('click', () => {
  state.tracks = [];
  state.tracksDirty = false;
  clearProcessedResult();
  dom.decodeStatus.hidden = true;
  renderTracks();
  updateProcessAvailability();
});

// Bookends
dom.introPick.addEventListener('click', () => dom.introFileInput.click());
dom.introFileInput.addEventListener('change', () => {
  loadBookendFile('intro', dom.introFileInput.files?.[0]);
  dom.introFileInput.value = '';
});
dom.introClear.addEventListener('click', () => {
  state.intro = null;
  if (state.result) state.tracksDirty = true;
  markResultStale();
  renderBookends();
  updateProcessAvailability();
});
dom.outroPick.addEventListener('click', () => dom.outroFileInput.click());
dom.outroFileInput.addEventListener('change', () => {
  loadBookendFile('outro', dom.outroFileInput.files?.[0]);
  dom.outroFileInput.value = '';
});
dom.outroClear.addEventListener('click', () => {
  state.outro = null;
  if (state.result) state.tracksDirty = true;
  markResultStale();
  renderBookends();
  updateProcessAvailability();
});

// Simple Mode Controls
function updateStrengthFromSlider(pctVal) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(pctVal))));
  state.config.strength = pct / 100;
  state.activePresetId = '';
  dom.simpleStrength.value = String(pct);
  dom.strengthValue.textContent = `${pct}%`;
  dom.strengthLabel.textContent = strengthWord(pct);
  dom.advStrength.value = String(pct);
  dom.advStrengthValue.textContent = `${pct}%`;
  if (state.mode === 'advanced') renderAdvancedRack();
  persistState();
}
dom.simpleStrength.addEventListener('input', () => updateStrengthFromSlider(dom.simpleStrength.value));
dom.advStrength.addEventListener('input', () => updateStrengthFromSlider(dom.advStrength.value));

function updateNocut(checked) {
  state.config.nocut = Boolean(checked);
  state.activePresetId = '';
  dom.simpleNocut.checked = state.config.nocut;
  dom.advNocut.checked = state.config.nocut;
  renderBookends();
  if (state.mode === 'advanced') renderAdvancedRack();
  persistState();
}
dom.simpleNocut.addEventListener('change', () => updateNocut(dom.simpleNocut.checked));
dom.advNocut.addEventListener('change', () => updateNocut(dom.advNocut.checked));

dom.deliveryPills.addEventListener('click', (e) => {
  const btn = e.target.closest('.pill-btn');
  if (!btn) return;
  const target = btn.dataset.target;
  if (target === 'raw') {
    state.config.master = false;
  } else if (target === 'podcast') {
    state.config.master = true;
    state.config.lufs = -16;
  } else if (target === 'broadcast') {
    state.config.master = true;
    state.config.lufs = -23;
  } else if (target === 'streaming') {
    state.config.master = true;
    state.config.lufs = -14;
  }
  state.activePresetId = '';
  renderSimpleControls();
  renderAdvancedEngine();
  persistState();
});

dom.simpleFormat.addEventListener('change', () => {
  state.config.outFormat = dom.simpleFormat.value;
  dom.exportFormat.value = state.config.outFormat;
  persistState();
});

dom.simpleDenoiseEngine?.addEventListener('change', () => {
  state.config.denoiseEngine = dom.simpleDenoiseEngine.value === 'spectral' ? 'spectral' : 'neural';
  state.activePresetId = '';
  if (state.mode === 'advanced') renderAdvancedRack();
  persistState();
});

// Advanced Engine Settings
dom.resetOrderBtn.addEventListener('click', () => {
  state.config.stageOrder = [...DEFAULT_STAGE_ORDER];
  state.activePresetId = '';
  renderAdvancedRack();
  persistState();
  showToast('Pipeline order reset to default.');
});

dom.cfgLufs.addEventListener('change', () => {
  const v = Number(dom.cfgLufs.value);
  if (Number.isFinite(v)) state.config.lufs = Math.max(-36, Math.min(-8, v));
  state.activePresetId = '';
  renderSimpleControls();
  persistState();
});
dom.cfgTruePeak.addEventListener('change', () => {
  const v = Number(dom.cfgTruePeak.value);
  if (Number.isFinite(v)) state.config.truePeakDb = Math.max(-6, Math.min(0, v));
  state.activePresetId = '';
  persistState();
});
dom.cfgTpMargin.addEventListener('change', () => {
  const v = Number(dom.cfgTpMargin.value);
  if (Number.isFinite(v)) state.config.tpLimiterMarginDb = Math.max(0, Math.min(4, v));
  state.activePresetId = '';
  persistState();
});
dom.cfgOutSr.addEventListener('change', () => {
  state.config.outSr = Number(dom.cfgOutSr.value);
  state.activePresetId = '';
  persistState();
});
dom.cfgMaster.addEventListener('change', () => {
  state.config.master = dom.cfgMaster.checked;
  state.activePresetId = '';
  renderSimpleControls();
  persistState();
});
dom.cfgSnapshots.addEventListener('change', () => {
  state.config.keepSnapshots = dom.cfgSnapshots.checked;
  persistState();
});

// Process & Cancel
dom.processBtn.addEventListener('click', startProcessing);
dom.cancelBtn.addEventListener('click', cancelProcessing);
dom.errorDismiss.addEventListener('click', clearError);

// Transport & A/B
dom.transportPlay.addEventListener('click', () => player.togglePlay());
dom.transportBack.addEventListener('click', () => player.skip(-5));
dom.transportFwd.addEventListener('click', () => player.skip(5));
dom.transportLoop.addEventListener('click', () => player.setLoop(!player.loop));
dom.abOriginal.addEventListener('click', () => player.setSource('original'));
dom.abProcessed.addEventListener('click', () => player.setSource('processed'));
dom.abLoudnessMatch.addEventListener('change', () => player.setLoudnessMatch(dom.abLoudnessMatch.checked));
dom.snapshotSelect.addEventListener('change', () => {
  const val = dom.snapshotSelect.value;
  if (!val) player.setSource('processed');
  else player.setSource(`snapshot:${val}`);
});

// Export & Download
dom.exportFormat.addEventListener('change', () => {
  const fmt = dom.exportFormat.value;
  state.config.outFormat = fmt;
  dom.simpleFormat.value = fmt;
  persistState();
  requestEncode(fmt, false);
});
dom.downloadAudio.addEventListener('click', () => {
  if (!state.result) return;
  requestEncode(dom.exportFormat.value, true);
});
dom.downloadQc.addEventListener('click', () => {
  if (!state.result) return;
  const base = sanitizeBaseName(state.tracks[0]?.name || 'podcast');
  const report = {
    app: 'Podcare Browser Studio',
    generatedAt: new Date().toISOString(),
    outputSr: state.result.outputSr,
    inputDurationS: state.result.inputDurationS,
    outputDurationS: state.result.outputDurationS,
    totalTimeMs: state.result.totalTimeMs,
    qc: state.result.qc,
    stageLogs: state.result.stageLogs,
  };
  triggerDownload(JSON.stringify(report, null, 2), `${base}-podcare-qc.json`, 'application/json');
});

// Keyboard shortcuts (Space: play/pause, A: original, B: processed)
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target?.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
  if (!player.hasAudio()) return;

  if (e.code === 'Space' && tag !== 'button') {
    e.preventDefault();
    player.togglePlay();
  } else if (e.key === 'a' || e.key === 'A') {
    player.setSource('original');
  } else if (e.key === 'b' || e.key === 'B') {
    player.setSource('processed');
  }
});

// Wizard Navigation
dom.stepTabs.forEach((btn, idx) => {
  btn.addEventListener('click', () => goToStep(idx + 1));
});
dom.wizardPrev.addEventListener('click', () => goToStep(state.step - 1));
dom.wizardNext.addEventListener('click', () => goToStep(state.step + 1));
dom.summaryEditBtn.addEventListener('click', () => goToStep(2));
dom.reprocessFromStep4.addEventListener('click', () => goToStep(3));
dom.wizardStartOver.addEventListener('click', () => {
  if (state.processing) return;
  state.tracks = [];
  state.intro = null;
  state.outro = null;
  state.tracksDirty = false;
  clearProcessedResult();
  dom.decodeStatus.hidden = true;
  renderTracks();
  renderBookends();
  updateProcessAvailability();
  goToStep(1);
});

// Initial render
renderPresets();
renderTracks();
renderBookends();
renderSimpleControls();
setMode(state.mode);
updateProcessAvailability();
renderWizard();
waveformView.draw();
