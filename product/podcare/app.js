// @ts-check
// Podcare: free podcast cleanup in the browser. This file is the interface; the audio work is
// in dsp/, run by a web worker.
import {
  DEFAULT_CONFIG, DEFAULT_STAGE_ORDER, normalizeConfig, decodeAudioDataSafe, decodeWavFallback, readWavFile, downmix,
  denoiseCeilingDb, dfAttenLimDb, levelerRangeDb, effMaxPause,
} from './dsp/core.js';
import { STAGE_CATALOG, SIMPLE_GROUPS, PREVIEW_S } from './dsp/pipeline.js';
import {
  FACTORY_PRESETS,
  loadUserPresets,
  getAllPresets,
  createUserPreset,
  updateUserPreset,
  renameUserPreset,
  deleteUserPreset,
  exportPresetsJson,
  importPresetsJson,
  loadStudioState,
  saveStudioState,
} from './presets.js';
import { StudioPlayer, formatTime } from './player.js';
import { Strips } from './strips.js';
import { Transcript } from './transcript.js';
import { mp3Info, readMp3 } from './dsp/mp3-input.js';
import { localNumber, preferredLanguage, setLanguage, startLanguage, t } from './i18n.js';
import { audioButton, audioSize, fileButton, sanitizeFilename, triggerDownload } from '../../assets/js/audio-downloads.js';
import { hasShortcutModifier, isComposingKey, isEditableTarget } from '../../assets/js/audio-tools.js';
import { BROWSER, IN_APP, IOS, crashWatch } from '../../assets/js/crash.js';

startLanguage();

// Each version has two inks: one for its quiet sound and one for its loud sound. Yellow, rose,
// green and blue stand in two opposite pairs on the color wheel.
const BEFORE = [[251, 214, 65], [186, 18, 82]];
const AFTER = [[78, 208, 158], [28, 62, 178]];

const FORMATS = [
  { value: 'mp3_320', ext: 'mp3', tag: '-320k' },
  { value: 'mp3_160', ext: 'mp3', tag: '-160k' },
  { value: 'wav16', ext: 'wav', tag: '' },
  { value: 'wav24', ext: 'wav', tag: '' },
  { value: 'wav32', ext: 'wav', tag: '' },
  { value: 'flac16', ext: 'flac', tag: '' },
];

const GROUPS = [
  { key: 'restore', title: 'Repair damage', desc: 'Fix clicks, dropouts, clipping, thumps and hum.' },
  { key: 'denoise', title: 'Reduce noise and echo', desc: 'Soften hiss, fans, traffic and room reflections.' },
  { key: 'polish', title: 'Polish voices', desc: 'Tame mouth clicks, sharp S sounds and loud breaths.' },
  { key: 'pace', title: 'Tidy up timing', desc: 'Align microphones and shorten long pauses.' },
  { key: 'master', title: 'Balance loudness', desc: 'Even out voices and set the final volume.' },
];

const LIVE_S = 5; // length of the live preview
const LIVE_WAIT_MS = 3000; // it starts by itself this long after the last change

// iOS ends a page at about 2 GB. A cleanup takes about 0.4 GB and 0.1 GB per minute of each recording (measured in Chrome).
const IOS_SAFE_S = 600;
const { isLight, keepLight, lastCrash, working } = crashWatch('podcare');
const activeWork = new Map();
function setWork(id, label) {
  if (label) {
    activeWork.delete(id);
    activeWork.set(id, label);
  } else {
    activeWork.delete(id);
  }
  const values = [...activeWork.values()];
  working(values.length ? values[values.length - 1] : null);
}

const DELIVERY = { podcast: -16, streaming: -14, broadcast: -23 };

// Steps where the difference between before and after is itself worth hearing.
const REMOVES = new Set([
  'repair', 'dethump', 'dehum', 'denoise', 'dereverb', 'declick', 'deess', 'resonance', 'breath',
]);

// Step -> its on/off key in the config. Mixing down is always on.
const STAGE_KEY = Object.fromEntries(
  DEFAULT_STAGE_ORDER.filter((id) => id !== 'mixdown').map((id) => [id, id === 'repair' ? 'declip' : id]),
);
const STAGES = new Map(STAGE_CATALOG.map((stage) => [stage.id, stage]));

const DIFF = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-diff" d="M8 1.5v8M4 5.5h8M4 13.5h8"/><path class="i-pause" d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);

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

function button(label, onClick, props = {}) {
  return el('button', { type: 'button', className: 'btn-text', onClick, ...props }, t(label));
}

function decimal(value, digits = 1) {
  return Number.isFinite(value) ? localNumber(value.toFixed(digits)).replace('-', '−') : '−∞';
}

function clonePlainConfig(raw) {
  const norm = normalizeConfig(raw || DEFAULT_CONFIG);
  const out = {};
  for (const [k, v] of Object.entries(norm)) {
    if (k === 's') continue;
    out[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const saved = loadStudioState();

const state = {
  step: 1,
  mode: saved?.mode || 'simple',
  presetId: saved?.activePresetId || FACTORY_PRESETS[0].id,
  config: clonePlainConfig(saved?.config || FACTORY_PRESETS[0].config),
  tracks: [], // { id, name, audio, sr, channels }
  tracksVersion: 0, // goes up whenever the recordings or bookends change
  opening: false,
  reading: false,
  intro: null,
  outro: null,
  stage: 'denoise', // whose settings are open under “Every step”
  worker: null,
  jobSeq: 0,
  job: null, // { id, startedAt, endedAt, settings, stages, percent, done }
  result: null,
  live: { start: 0, passage: '', jobId: null, settings: null, timer: null, waiting: [] },
  encodes: new Map(), // format -> Promise of { bytes, mimeType, effectiveSr }
  encodeWaiting: new Map(), // job id -> { resolve, reject }
};

const player = new StudioPlayer({
  onChange() {
    // Someone who listens does not wait for the settings to rest.
    if (player.playing && state.live.timer) scheduleLive();
    renderPlayback();
    strips.sync();
    transcript.follow();
    persist();
  },
  onTime() {
    strips.moveHeads();
    transcript.follow();
  },
});
const strips = new Strips(player);
const transcript = new Transcript(
  player,
  () => setWork('transcript', `transcript ${state.result.action}`),
  (result) => {
    setWork('transcript', null);
    if (state.result) count('podcare_transcript', { action: state.result.action, result });
  },
  () => !state.reading,
);
const heardDemo = new Set();
player.matchLoudness = saved?.loudnessMatch ?? true;

/** What the audio depends on: everything but the file format, which is applied on export. */
function settingsKey(config) {
  const plain = clonePlainConfig(config);
  delete plain.outFormat;
  return JSON.stringify(plain);
}

function persist() {
  saveStudioState({
    mode: state.mode,
    activePresetId: state.presetId,
    config: state.config,
    loudnessMatch: player.matchLoudness,
  });
}

/** Call after any change to state.config. */
function configChanged() {
  renderStrengthHint();
  persist();
  scheduleLive();
  renderPresets();
  renderWizard();
}

function recordingsChanged() {
  state.tracksVersion++;
  if (state.tracks.length && player.active?.startsWith('demo-')) stopPlaying();
  renderTracks();
  resetLive(); // draws the recordings from the prints of their tracks
  renderBookends();
  renderWizard();
}

/** A sound must not go on when its row is no longer there to stop it. */
function stopPlaying() {
  player.pause();
  player.active = null;
  player.position = 0;
  strips.sync();
}

let toastTimer;
function showToast(message, isError = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('is-error', isError);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
}

function showError(message) {
  $('error-text').textContent = message;
  $('error-banner').hidden = !message;
  if (message) $('error-banner').scrollIntoView({ block: 'nearest' });
}

/**
 * Counts how the tool is used. `action` tells the sample from people's own recordings; nothing
 * about the sound, its length or its file name is sent.
 */
function recordingType() {
  return state.tracks.some((t) => t.sample) ? 'sample' : 'own_recording';
}

function count(event, params) {
  try { window.protocodusAnalytics?.track(event, params); }
  catch { /* A blocked tag must never interrupt editing or saving. */ }
}

function baseName() {
  const clean = (state.tracks[0]?.name || '')
    .normalize('NFC')
    .replace(/\.[^.]+$/, '')
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return `${clean || 'podcast'}-podcare`;
}

// ---------------------------------------------------------------------------
// Reading files
// ---------------------------------------------------------------------------
async function decode(buffer, name, onProgress) {
  let decoded;
  const mp3 = mp3Info(buffer); // decodeAudioData detaches this buffer
  if (mp3) {
    try { decoded = await readMp3(mp3, onProgress); }
    catch { /* Offline without the decoder or an unusual stream. Try the platform. */ }
  }
  // Keep the original PCM sample grid, including on 24-bit / float WAVs.
  // The worker does one high-quality rate conversion if needed.
  if (!decoded && buffer.byteLength >= 12 && new DataView(buffer).getUint32(8) === 0x57415645) {
    try {
      const { samples, sampleRate, channels, note } = decodeWavFallback(buffer);
      decoded = { audio: samples, sr: sampleRate, channels, note };
    } catch { /* Let the platform decode compressed WAV variants. */ }
  }
  if (!decoded) try {
    // An offline context decodes at the 48 kHz the cleanup works in. A live one would use the
    // sound card's rate, which drops to 16 kHz while a Bluetooth headset has its mic on.
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OfflineCtx(1, 1, 48000);
    const audio = await decodeAudioDataSafe(ctx, buffer);
    const channels = audio.numberOfChannels;
    const source = Array.from({ length: channels }, (_, c) => audio.getChannelData(c));
    const { samples, note } = downmix(channels, audio.length, (i, c) => source[c][i]);
    decoded = { audio: samples, sr: audio.sampleRate, channels, note };
  } catch {
    throw new Error(t('“{name}” could not be read. Try exporting it as WAV or MP3.', { name }));
  }
  if (!decoded.audio.length) throw new Error(t('“{name}” has no sound in it.', { name }));
  const lowRateMp3 = !!mp3 && mp3.kbps <= (decoded.channels > 1 ? 120 : 80);
  return { name, ...decoded, lowRateMp3 };
}

async function decodeFile(file) {
  const label = $('decode-status').textContent;
  let last = 0;
  function onProgress(progress, correcting) {
    if (performance.now() - last < 300) return;
    last = performance.now();
    $('decode-status').textContent = `${correcting ? t('Correcting stereo polarity') : label} · ${Math.round(progress * 100)}%`;
  }
  if (file.size > 524288) {
    const wav = await readWavFile(file, onProgress);
    if (wav) {
      if (!wav.samples.length) throw new Error(t('“{name}” has no sound in it.', file));
      return { name: file.name, audio: wav.samples, sr: wav.sampleRate, channels: wav.channels, note: wav.note };
    }
  }
  return decode(await file.arrayBuffer(), file.name, onProgress);
}

function addTrack(track) {
  state.tracks.push({ id: `track-${++state.jobSeq}`, ...track });
}

function setReading(text) {
  state.reading = Boolean(text);
  setWork('reading', text ? `reading ${state.opening ? 'sample' : 'own_recording'}` : null);
  const status = $('decode-status');
  status.textContent = text;
  status.hidden = !text;
  if (text && state.step !== 1) {
    const head = $(`wizard-step-${state.step}`)?.querySelector('.step-head');
    if (head && status.previousElementSibling !== head) head.after(status);
  } else {
    const panel = $('wizard-step-1').querySelector('.file-panel');
    if (panel && status.previousElementSibling !== panel) panel.after(status);
  }
  $('dropzone').setAttribute('aria-busy', String(state.reading));
  const controls = [
    ...$('wizard-step-1').querySelectorAll('button:not(.strip-play), input, select'),
    ...$('downloads').querySelectorAll('.format'),
    $('download-qc'),
    $('transcript-write'),
    $('transcript-language'),
    $('transcript-edit'),
    $('transcript-copy'),
    ...$('wizard-step-3').querySelectorAll('#transcript-exports button:not(.strip-play)'),
  ].filter(Boolean);
  for (const control of controls) {
    if (state.reading) {
      if (!control.disabled) control.dataset.reading = '';
      control.disabled = true;
    } else if (control.hasAttribute('data-reading')) {
      control.disabled = false;
      delete control.dataset.reading;
    }
  }
  renderWizard();
}

async function addFiles(files, onSuccess) {
  if (state.reading || !files.length) return;
  showError('');
  const problems = [];
  const loaded = [];
  for (const [i, file] of files.entries()) {
    setReading(t(files.length > 1 ? `Reading ${i + 1} of ${files.length}: {name}` : 'Reading {name}', file));
    try {
      loaded.push(await decodeFile(file));
    } catch (err) {
      problems.push(err.message);
    }
  }
  setReading('');
  if (loaded.length) {
    onSuccess?.();
    // A real episode always replaces the sample. Wait for a successful decode first so that
    // trying an unsupported format can't discard an existing session.
    if (state.tracks.some(t => t.sample)) state.tracks = [];
    const first = !state.tracks.length;
    loaded.forEach(addTrack);
    recordingsChanged();
    if (first) {
      count('podcare_start', { action: 'own_recording' });
      focusRecordings();
    }
  }
  if (problems.length) {
    count('podcare_import_error', { action: 'own_recording' });
    showError(problems.join(' '));
  }
}

function focusRecordings() {
  $('step1-heading').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function fetchAudio(path, name) {
  const res = await fetch(new URL(path, import.meta.url));
  if (!res.ok) throw new Error(t(`The sample could not be loaded (${res.status}). Check your connection and try again.`));
  return decode(await res.arrayBuffer(), name);
}

const SAMPLE = [
  { path: './sample/host-mic.flac', name: 'Host microphone', sample: true },
  { path: './sample/guest-mic.flac', name: 'Guest microphone', sample: true },
];

/** The recordings on the page. While the sample downloads, its rows are there without the sound. */
function shownTracks() {
  return state.opening ? SAMPLE : state.tracks;
}

function setOpening(on) {
  state.opening = on;
  setReading(on ? t('Opening the sample recording…') : '');
  renderTracks();
  renderWizard();
}

async function loadSample() {
  if (state.reading || state.tracks.length) return;
  showError('');
  stopPlaying();
  setOpening(true);
  focusRecordings();
  try {
    const sample = await Promise.all(SAMPLE.map(({ path, name }) => fetchAudio(path, name)));
    sample.forEach((track) => addTrack({ ...track, sample: true }));
    state.opening = false;
    setReading('');
    recordingsChanged();
    count('podcare_start', { action: 'sample' });
  } catch (err) {
    setOpening(false);
    $('load-sample').focus();
    count('podcare_import_error', { action: 'sample' });
    showError(err.message);
  }
}

async function setBookend(kind, file) {
  if (!file || state.reading) return;
  showError('');
  setReading(t('Opening {name}…', file));
  try {
    state[kind] = await decodeFile(file);
    setReading('');
    recordingsChanged();
  } catch (err) {
    setReading('');
    showError(err.message);
  }
}

// ---------------------------------------------------------------------------
// Step 1: recordings
// ---------------------------------------------------------------------------
function channelNote(track) {
  return `${formatTime(track.audio.length / track.sr)}, ${track.note || (track.channels === 1 ? 'mono' : 'mixed to mono')}`;
}

function moveTrack(index, delta) {
  if (state.reading || state.job) return;
  const to = index + delta;
  if (index < 0 || index >= state.tracks.length || to < 0 || to >= state.tracks.length) return;
  const [track] = state.tracks.splice(index, 1);
  state.tracks.splice(to, 0, track);
  recordingsChanged();
  const actions = $('track-list').children[to].querySelectorAll('.strip-actions button');
  const moved = actions[delta > 0 ? 1 : 0];
  (moved.disabled ? actions[delta > 0 ? 0 : 1] : moved).focus();
}

function renderTracks() {
  const tracks = shownTracks();
  const ids = new Set(tracks.map((t) => t.id));
  player.remove((key) => key.startsWith('track-') && !ids.has(key));
  for (const key of [...strips.strips.keys()]) if (key.startsWith('track-')) strips.unmount(key);

  const sample = tracks.some(t => t.sample);
  $('track-section').hidden = !tracks.length;
  $('load-sample').hidden = Boolean(tracks.length);
  $('clear-tracks').hidden = state.opening;
  $('step1-heading').textContent = t(sample ? 'Sample recording' : tracks.length ? 'Your recordings' : 'Add your recordings');
  $('track-count').textContent = state.opening ? t('Opening the sample recording…') : t(`${tracks.length} ${tracks.length === 1 ? 'file' : 'files'} · ${formatTime(Math.max(...tracks.map(({ audio, sr }) => audio.length / sr), 0))}`);
  $('browse-label').textContent = t(sample ? 'Use my own audio' : tracks.length ? 'Add more files' : 'Choose files');
  $('browse-tracks').classList.toggle('btn-quiet', Boolean(tracks.length));
  $('drop-hint').textContent = t(sample ? 'Adding your own files will replace these sample tracks.' : tracks.length ? 'Add another microphone from this conversation.' : 'One mixed episode or a file for each microphone.');
  $('track-list').replaceChildren(...tracks.map(() => el('li')));
  const longest = () => Math.max(...state.tracks.map((t) => t.audio.length / t.sr));

  tracks.forEach((track, i) => {
    const row = $('track-list').children[i];
    row.inert = state.opening;
    if (!state.opening && !player.has(track.id)) {
      player.add(track.id, { audio: track.audio, sr: track.sr, group: 'episode' });
    }
    strips.mount(row, {
      key: track.id || `track-${track.path}`,
      label: track.name,
      note: state.opening ? '' : channelNote(track),
      inks: BEFORE,
      span: longest,
      actions: () => {
        const mark = (disabled) => (state.reading && !disabled ? { reading: '' } : {});
        const upBaseDisabled = i === 0 || Boolean(state.job);
        const downBaseDisabled = i === tracks.length - 1 || Boolean(state.job);
        const removeBaseDisabled = Boolean(state.job);
        return [
          tracks.length > 1 ? button('Up', () => moveTrack(i, -1), { disabled: upBaseDisabled || state.reading, dataset: { analyticsCta: 'track-up', ...mark(upBaseDisabled) }, 'aria-label': t('Move {name} up', { name: t(track.name) }) }) : '',
          tracks.length > 1 ? button('Down', () => moveTrack(i, 1), { disabled: downBaseDisabled || state.reading, dataset: { analyticsCta: 'track-down', ...mark(downBaseDisabled) }, 'aria-label': t('Move {name} down', { name: t(track.name) }) }) : '',
          button('Remove', (e) => {
            const btn = e.currentTarget;
            if (!state.reading && !state.job) btn.disabled = true;
            const rowIndex = i;
            const targetTrack = track;
            setTimeout(() => {
              if (state.reading || state.job || state.step !== 1) {
                if (btn.isConnected) renderTracks();
                return;
              }
              const idx = state.tracks.indexOf(targetTrack);
              if (idx === -1) {
                if (btn.isConnected) btn.disabled = false;
                return;
              }
              state.tracks.splice(idx, 1);
              recordingsChanged();
              ($('track-list').children[Math.min(rowIndex, state.tracks.length - 1)]?.querySelector('.strip-actions button:last-child') || $('browse-tracks')).focus();
            }, 0);
          }, { disabled: removeBaseDisabled || state.reading, dataset: { analyticsCta: 'track-remove', ...mark(removeBaseDisabled) }, 'aria-label': t('Remove {name}', { name: t(track.name) }) }),
        ];
      },
    });
  });
}

function renderBookends() {
  let count = 0;
  for (const kind of ['intro', 'outro']) {
    const clip = state[kind];
    const host = $(`${kind}-strip`);
    $(`${kind}-clear`).hidden = !clip;
    $(`${kind}-pick`).hidden = Boolean(clip);
    if (clip) {
      count++;
      if (player.sources.get(kind)?.audio !== clip.audio) {
        player.add(kind, { audio: clip.audio, sr: clip.sr });
        strips.mount(host, { key: kind, label: clip.name, note: channelNote(clip), inks: AFTER });
      }
    } else {
      strips.unmount(kind);
      player.remove((key) => key === kind);
      host.className = '';
      host.replaceChildren(el('span', { className: 'bookend-empty' }, t(kind === 'intro' ? 'Intro' : 'Outro')));
    }
  }
  $('bookends-status').textContent = t(count ? `${count} added` : 'Optional');
  $('bookends-nocut-note').hidden = !(state.config.nocut && count);
}

// ---------------------------------------------------------------------------
// Step 2: settings
// ---------------------------------------------------------------------------
function activePreset() {
  return getAllPresets().find((p) => p.id === state.presetId);
}

function presetConfig(preset) {
  // Keep the chosen delivery rate and video timing unless a built-in preset explicitly sets them.
  const { nocut, outSr } = state.config;
  const keep = preset.factory
    ? {
      ...(preset.config.nocut === undefined ? { nocut } : {}),
      ...(preset.config.outSr === undefined ? { outSr } : {}),
    }
    : {};
  return { ...preset.config, ...keep };
}

function renderPresets() {
  const own = loadUserPresets();
  const active = activePreset();
  const edited = active && settingsKey(presetConfig(active)) !== settingsKey(state.config);
  const nameOf = (p) => p.factory ? t(p.name) : p.name;
  const option = (p) => el('option', { value: p.id }, p.id === active?.id && edited ? t('{name} (changed)', { name: nameOf(p) }) : nameOf(p));

  const select = $('preset-select');
  select.replaceChildren(
    ...(active ? [] : [el('option', { value: '' }, t('Your own settings'))]),
    ...FACTORY_PRESETS.map(option),
    ...(own.length ? [el('optgroup', { label: t('Saved by you') }, ...own.map(option))] : []),
  );
  select.value = active?.id || '';
  $('preset-desc').textContent = active?.factory ? t(active.description) : '';
  const isOwn = Boolean(active && !active.factory);
  $('preset-update').hidden = !(isOwn && edited);
  $('preset-rename').hidden = !isOwn;
  $('preset-delete').hidden = !isOwn;
  $('preset-export').hidden = !own.length;
  if (own.length) fileButton($('preset-export'), 'JSON', { bytes: new Blob([exportPresetsJson(own)]).size }, { action: t('Export mine') });
}

function usePreset(preset) {
  if (!$('preset-dialog').hidden) closePresetDialog(true);
  state.presetId = preset.id;
  state.config = clonePlainConfig(presetConfig(preset));
  configChanged();
  renderSettings();
  renderBookends();
}

/** Runs a preset action and reports a failure, such as blocked storage, in place. */
function presetAction(action) {
  try {
    showToast(action());
  } catch (err) {
    showToast(t(err.message), true);
  }
  renderPresets();
  persist();
}

function renderStrengthHint() {
  const c = normalizeConfig(state.config);
  const on = (id) => STAGES.get(id).isEnabled(c);
  const notes = [];
  if (!c.strength) {
    notes.push('Cleanup and pause cuts off');
    if (on('align') && state.tracks.length > 1) notes.push('Mic alignment on');
    if (c.master) notes.push(`${decimal(c.lufs, Number.isInteger(c.lufs) ? 0 : 1)} LUFS target`);
  } else {
    if (on('denoise')) notes.push(`Noise reduction up to ${decimal(dfAttenLimDb(c))} dB`);
    if (on('leveler')) notes.push(`Voice levels ±${decimal(levelerRangeDb(c))} dB`);
    if (on('tighten')) notes.push(`Pauses over ${decimal(effMaxPause(c), 2)} s`);
    if (Object.values(c.stageOverrides).some(o => Object.keys(o).length)) notes.push('Manual settings take priority');
  }
  $('strength-hint').textContent = notes.map((note) => t(note)).join(' · ') || t('Strength adjusts the enabled cleanup steps.');
  $('protect-clear').checked = c.protectClear;
}

function renderSettings() {
  const { config } = state;
  renderStrengthHint();
  const pct = Math.round(config.strength * 100);
  $('strength').value = pct;
  $('strength').style.setProperty('--fill', `${pct}%`);
  $('strength-value').textContent = `${pct}%`;
  $('strength').setAttribute('aria-valuetext', `${pct}%`);
  $('nocut').checked = config.nocut;

  const simple = state.mode === 'simple';
  for (const [id, on] of [['simple', simple], ['advanced', !simple]]) {
    $(`mode-${id}`).setAttribute('aria-selected', String(on));
    $(`mode-${id}`).tabIndex = on ? 0 : -1;
    $(`panel-${id}`).hidden = !on;
  }
  if (simple) renderSimple();
  else renderRack();
}

function renderSimple() {
  const { config } = state;
  $('simple-groups').replaceChildren(...GROUPS.map((group) => {
    const keys = SIMPLE_GROUPS[group.key].map((id) => STAGE_KEY[id]);
    const locked = group.key === 'pace' && config.nocut;
    const on = locked ? 0 : keys.filter((key) => config[key]).length;
    const input = el('input', {
      type: 'checkbox',
      className: 'switch',
      id: `group-${group.key}`,
      checked: on > 0,
      disabled: locked,
      onChange: (e) => {
        for (const key of keys) config[key] = e.target.checked;
        if (group.key === 'restore') config.hpfHz = e.target.checked ? config.hpfHz || DEFAULT_CONFIG.hpfHz : 0;
        configChanged();
        renderSimple();
        $(`group-${group.key}`).focus();
      },
    });
    return el('label', { className: 'check', for: `group-${group.key}` }, input, el(
      'span',
      {},
      el('strong', {}, t(group.title)),
      ` ${t(locked ? 'Off to keep your audio in sync with video.' : group.desc)}`,
      on > 0 && on < keys.length ? el('small', {}, ` ${t(`${on} of ${keys.length} steps on.`)}`) : null,
    ));
  }));

  const preset = !config.master ? 'raw' : Object.keys(DELIVERY).find((k) => DELIVERY[k] === config.lufs) || 'custom';
  $('delivery-custom').hidden = preset !== 'custom';
  $('delivery-custom').querySelector('small').textContent = `${decimal(config.lufs)} LUFS`;
  $('delivery-pills').querySelector(`[value="${preset}"]`).checked = true;
  $('engine-choices').querySelector(`[value="${config.denoiseEngine}"]`).checked = true;
  $('engine-choices').disabled = !config.denoise;
}

function isStageOn(id, config) {
  return id === 'mixdown' || id === 'master' || STAGES.get(id).isEnabled(normalizeConfig(config));
}

/** The order is free on both sides of the mixdown, but nothing crosses it. */
function splitOrder() {
  const order = state.config.stageOrder.filter((id) => id !== 'master');
  const mix = order.indexOf('mixdown');
  return { pre: order.slice(0, mix), post: order.slice(mix + 1) };
}

function moveStage(zone, id, toIndex, focus) {
  const order = splitOrder();
  const list = order[zone];
  const from = list.indexOf(id);
  if (from < 0 || toIndex < 0 || toIndex >= list.length || from === toIndex) return;
  list.splice(from, 1);
  list.splice(toIndex, 0, id);
  state.config.stageOrder = [...order.pre, 'mixdown', ...order.post, 'master'];
  configChanged();
  renderRack(focus);
}

function renderRack(focused = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.focus) {
  const { pre, post } = splitOrder();
  let number = 0;
  const rows = (ids, zone) => ids.map((id, i) => renderStage(id, zone, i, ids.length, ++number));
  $('stage-rack').replaceChildren(
    el('p', { className: 'rack-zone' }, t('On each microphone')),
    ...rows(pre, 'pre'),
    el('p', { className: 'rack-zone' }, t('On the mix')),
    ...rows(['mixdown'], null),
    ...rows(post, 'post'),
    ...rows(['master'], null),
  );
  renderStageDetail();
  // The move buttons are rebuilt each time. At the end of the list a disabled
  // button cannot take focus, so return to the step just moved.
  if (focused) {
    const target = $('panel-advanced').querySelector(`[data-focus="${focused}"]`);
    if (target?.disabled) $('stage-rack').querySelector('.is-open .stage-open')?.focus();
    else target?.focus();
  }
}

let dragged = null; // { id, zone }

function isLocked(meta) {
  return state.config.nocut && meta.timelineEdit;
}

function renderStage(id, zone, index, count, number) {
  const { config } = state;
  const meta = STAGES.get(id);
  const locked = isLocked(meta);
  const on = !locked && (id === 'mixdown' || (id === 'repair' ? config.declip || config.hpfHz > 0 : config[STAGE_KEY[id]]));
  const own = Object.keys(config.stageOverrides[id] || {}).length;

  const row = el(
    'div',
    { className: `stage${on ? '' : ' is-off'}${state.stage === id ? ' is-open' : ''}`, dataset: { stageId: id } },
    zone ? el('span', { className: 'stage-grip', draggable: 'true', title: t('Drag to change the order'), 'aria-hidden': 'true' }) : el('span'),
    el('input', {
      type: 'checkbox',
      checked: on,
      disabled: id === 'mixdown' || locked,
      'aria-label': t(meta.name),
      dataset: { focus: `${id}-on` },
      onChange: (e) => {
        config[STAGE_KEY[id]] = e.target.checked;
        if (id === 'repair') config.hpfHz = e.target.checked ? config.hpfHz || DEFAULT_CONFIG.hpfHz : 0;
        configChanged();
        renderRack();
      },
    }),
    el(
      'button',
      {
        type: 'button',
        className: 'stage-open',
        'aria-pressed': String(state.stage === id),
        dataset: { focus: `${id}-open` },
        onClick: () => {
          state.stage = id;
          renderRack();
          if (matchMedia('(max-width: 48rem)').matches) {
            $('stage-detail').scrollIntoView({ block: 'nearest' });
          }
        },
      },
      el('span', { className: 'stage-num num' }, String(number)),
      el('strong', {}, t(meta.name)),
      el('span', { className: 'stage-desc' }, `${t(locked ? 'Off, to keep the length' : meta.describe(normalizeConfig(config)))}${own ? t(', adjusted') : ''}`),
    ),
  );
  if (zone) {
    row.addEventListener('dragstart', (e) => {
      dragged = { id, zone };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setDragImage(row, 0, 0);
    });
    row.addEventListener('dragend', () => {
      dragged = null;
      row.classList.remove('is-target');
    });
    row.addEventListener('dragover', (e) => {
      if (dragged?.zone !== zone) return;
      e.preventDefault();
      row.classList.add('is-target');
    });
    row.addEventListener('dragleave', () => row.classList.remove('is-target'));
    row.addEventListener('drop', (e) => {
      row.classList.remove('is-target');
      if (dragged?.zone !== zone) return;
      e.preventDefault();
      moveStage(zone, dragged.id, index);
    });
  }
  return row;
}

/** The settings of the chosen step, beside the list. */
function renderStageDetail() {
  const id = state.stage;
  const meta = STAGES.get(id);
  const order = splitOrder();
  const zone = Object.keys(order).find((key) => order[key].includes(id));
  const index = zone ? order[zone].indexOf(id) : 0;
  $('stage-detail').replaceChildren(
    el(
      'div',
      { className: 'section-head' },
      el('h3', {}, t(meta.name)),
      zone ? el(
        'div',
        { className: 'stage-move' },
        button('Move up', () => moveStage(zone, id, index - 1, 'move-up'), { disabled: index === 0, dataset: { focus: 'move-up' } }),
        button('Move down', () => moveStage(zone, id, index + 1, 'move-down'), { disabled: index === order[zone].length - 1, dataset: { focus: 'move-down' } }),
      ) : null,
    ),
    renderParams(meta),
  );
}

function renderParams(meta) {
  const { config } = state;
  const box = el('div', { className: 'stage-params' }, el('p', { className: 'hint' }, t(meta.description)));
  if (!meta.params.length) return box;

  for (const p of meta.params) {
    // Either a setting of its own, or a value that follows the strength until someone sets it.
    const isSetting = p.target === 'config';
    const own = config.stageOverrides[meta.id]?.[p.key];
    const auto = DEFAULT_CONFIG[p.key];
    const value = isSetting ? normalizeConfig(config)[p.key] : p.autoFn(normalizeConfig(config));

    const set = (next) => {
      if (isSetting) {
        config[p.key] = next;
        if (p.key === 'deessLoHz' || p.key === 'deessHiHz') {
          const norm = normalizeConfig(config);
          config.deessLoHz = norm.deessLoHz;
          config.deessHiHz = norm.deessHiHz;
        }
      } else if (next === undefined) {
        delete config.stageOverrides[meta.id][p.key];
        if (!Object.keys(config.stageOverrides[meta.id]).length) delete config.stageOverrides[meta.id];
      } else {
        (config.stageOverrides[meta.id] ||= {})[p.key] = next;
      }
      configChanged();
    };
    const id = `param-${meta.id}-${p.key}`;
    const focus = { focus: id };

    let control;
    if (p.type === 'boolean') {
      control = el('input', { id, type: 'checkbox', checked: value, dataset: focus, onChange: (e) => { set(e.target.checked); renderRack(); } });
    } else if (p.type === 'select') {
      control = el('select', { id, dataset: focus, onChange: (e) => { set(p.options[e.target.selectedIndex].value); renderRack(); } },
        ...p.options.map((o) => el('option', { value: o.value, selected: o.value === value }, t(o.label))));
    } else {
      const shown = Number(value.toFixed(3));
      const max = p.key === 'attenLimDb' ? denoiseCeilingDb(config.denoiseEngine) : p.max;
      const range = el('input', { id, type: 'range', min: p.min, max, step: p.step, value: shown, dataset: focus });
      const number = el('input', { type: 'number', min: p.min, max, step: 'any', value: shown, 'aria-label': t(p.label), dataset: { focus: `${id}-number` } });
      range.addEventListener('input', () => { number.value = range.value; });
      range.addEventListener('change', () => { set(Number(range.value)); renderRack(); });
      number.addEventListener('change', () => {
        const raw = number.value.trim();
        const typed = raw === '' ? shown : Number(raw);
        set(Number.isFinite(typed) ? Math.max(p.min, Math.min(max, typed)) : shown);
        renderRack();
      });
      control = el('div', { className: 'param-range' }, range, number, el('span', { className: 'param-unit' }, t(p.unit)));
    }
    const changed = isSetting ? value !== auto : own !== undefined;
    box.append(el(
      'div',
      { className: 'param' },
      el('label', { for: id }, t(p.label)),
      control,
      changed ? button(isSetting ? 'Reset' : 'Automatic', () => { set(isSetting ? auto : undefined); renderRack(); }, { dataset: { analyticsCta: `${id}-reset` } }) : el('span'),
      el('p', { className: 'hint' }, t(p.hint)),
    ));
  }
  return box;
}

// ---------------------------------------------------------------------------
// Step 2: the live preview, a passage that follows the settings
// ---------------------------------------------------------------------------
/** Prefer a passage with active voices on several mics. A silent or
 * shorter track must not force a preview of silence at the start. */
const passageLevelCache = new WeakMap();
function trackLevels(audio, sr) {
  const cached = passageLevelCache.get(audio);
  if (cached && cached.sr === sr) return cached.norm;
  const size = Math.round(0.5 * sr);
  const blocks = Array.from({ length: Math.floor(audio.length / size) }, (_, b) => {
    let sum = 0;
    for (let i = b * size; i < (b + 1) * size; i++) sum += audio[i] * audio[i];
    return Math.sqrt(sum / size);
  });
  const loudest = blocks.reduce((a, b) => Math.max(a, b), 1e-6);
  const norm = blocks.map((v) => v / loudest);
  passageLevelCache.set(audio, { sr, norm });
  return norm;
}

function busiestPassage() {
  const hop = 0.5;
  const span = LIVE_S / hop;
  const levels = state.tracks.map(({ audio, sr }) => trackLevels(audio, sr));
  let best = 0;
  let bestScore = -1;
  for (let at = 0; at + span <= Math.max(...levels.map((l) => l.length)); at++) {
    let score = 0;
    for (const track of levels) {
      let total = 0;
      for (let b = at; b < Math.min(track.length, at + span); b++) total += track[b];
      score += Math.sqrt(total);
    }
    if (score > bestScore) [best, bestScore] = [at * hop, score];
  }
  return best;
}

/** Forgets the passage, because the recordings changed. */
function resetLive() {
  const { live } = state;
  stopLive();
  live.settings = null;
  player.remove((key) => key.startsWith('live-'));
  if (!state.tracks.length) {
    strips.unmount('live-before');
    strips.unmount('live-after');
    return;
  }
  live.start = recordingS() > LIVE_S ? busiestPassage() : 0;
  const prepare = (key) => () => new Promise((resolve) => {
    live.waiting.push({ key, resolve });
    runLive();
  });
  // Before is the whole recording, and the preview is a piece of it, right below its place.
  const pick = { total: recordingS, at: () => live.start, move: moveLive };
  strips.mount($('live-before'), { key: 'live-before', label: 'Before', note: 'Click to move the preview', inks: BEFORE, shared: true, prepare: prepare('live-before'), pick, actions: loudnessMatch });
  strips.setPrint('live-before', recordingPrint());
  strips.mount($('live-after'), { key: 'live-after', label: 'Preview', inks: AFTER, shared: true, prepare: prepare('live-after') });
  $('live-after').classList.add('is-empty');
  showLivePlace();
}

function recordingS() {
  return Math.max(...state.tracks.map((t) => t.audio.length / t.sr));
}

/** The prints of all recordings on top of each other. Mixing the sound of a long episode only for this takes too much memory. */
function recordingPrint() {
  const total = recordingS();
  const { cols, rows } = strips.printOf(state.tracks[0].id);
  const ink = new Uint8ClampedArray(cols * rows);
  for (const { id, audio, sr } of state.tracks) {
    const print = strips.printOf(id);
    const width = (cols * audio.length) / sr / total;
    for (let c = 0; c < Math.floor(width); c++) {
      const from = Math.floor((c * cols) / width);
      for (let r = 0; r < rows; r++) ink[r * cols + c] = Math.max(ink[r * cols + c], print.ink[r * cols + from]);
    }
  }
  return { ink, cols, rows };
}

function moveLive(seconds) {
  const start = Math.max(0, Math.min(recordingS() - LIVE_S, seconds));
  if (start === state.live.start) return;
  state.live.start = start;
  showLivePlace();
  scheduleLive();
}

function showLivePlace() {
  const total = recordingS();
  $('pair-live').style.setProperty('--from', total > 0 ? String(state.live.start / total) : '0');
  $('pair-live').style.setProperty('--part', total > 0 ? String(Math.min(1, LIVE_S / total)) : '1');
  showLiveUpdating($('live-after').classList.contains('is-updating'));
  strips.sync();
}

/** Lets go of a run in progress. Whoever waits for its sound stops waiting. */
function stopLive() {
  const { live } = state;
  clearTimeout(live.timer);
  live.timer = null;
  const hadLiveJob = Boolean(live.jobId);
  live.jobId = null;
  if (hadLiveJob) {
    live.settings = null;
    try { state.worker?.postMessage({ type: 'stopLive' }); } catch { /* ignore */ }
  }
  for (const { resolve } of live.waiting.splice(0)) resolve();
  if (strips.strips.has('live-after')) showLiveUpdating(false);
}

function showLiveUpdating(on) {
  $('live-after').classList.toggle('is-updating', on);
  strips.setNote('live-after', on ? 'Updating' : `${LIVE_S} seconds from ${formatTime(state.live.start)}`);
}

function liveRequest() {
  // The pauses stay, so that both sounds share one clock.
  /** @type {any} */
  const config = { ...clonePlainConfig(state.config), tighten: false };
  const passage = `${state.tracksVersion}:${state.live.start}`;
  return { config, passage, settings: `${passage}:${settingsKey(config)}` };
}

/** Makes the preview again once the settings rest. The worker keeps the sound after each step,
 * so only the first changed step and those after it run again. */
function scheduleLive() {
  const { live } = state;
  if (state.step !== 2 || state.job || !state.tracks.length) return;
  if (liveRequest().settings === live.settings) return;
  clearTimeout(live.timer);
  const hadLiveJob = Boolean(live.jobId);
  live.jobId = null;
  if (hadLiveJob) {
    try { state.worker?.postMessage({ type: 'stopLive' }); } catch { /* ignore */ }
  }
  live.settings = null;
  showLiveUpdating(true);
  live.timer = setTimeout(runLive, player.playing || live.waiting.length ? 120 : LIVE_WAIT_MS);
}

const workerProfiled = new WeakMap();
function ensureWorkerProfiles(worker) {
  let sent = workerProfiled.get(worker);
  if (!sent) {
    sent = new Set();
    workerProfiled.set(worker, sent);
  }
  return sent;
}

function runLive() {
  const { live } = state;
  clearTimeout(live.timer);
  live.timer = null;
  if (state.step !== 2 || state.job || !state.tracks.length) return;
  const { config, passage, settings } = liveRequest();
  if (settings === live.settings) return;
  live.settings = settings;
  live.passage = passage;
  live.jobId = `live-${++state.jobSeq}`;
  showLiveUpdating(true);
  try {
    const worker = getWorker();
    if (config.protectClear && config.strength > 0 && !isLight()) {
      const totalBytes = state.tracks.reduce((sum, tr) => sum + (tr.audio?.byteLength || 0), 0);
      if (totalBytes <= 128 * 1024 * 1024) {
        const sent = ensureWorkerProfiles(worker);
        for (const { id, audio, sr } of state.tracks) {
          if (sent.has(id)) continue;
          worker.postMessage({ type: 'profile', id, audio, sr });
          sent.add(id);
        }
      }
    }
    worker.postMessage({
      type: 'live',
      jobId: live.jobId,
      passage,
      config,
      tracks: state.tracks.map(({ id, name, audio, sr, lowRateMp3 }) => ({
        id, name, sr, lowRateMp3,
        audio: audio.slice(Math.round(live.start * sr), Math.round((live.start + LIVE_S) * sr)),
      })),
    });
  } catch {
    if (state.worker) workerProfiled.delete(state.worker);
    stopLive();
    showError(t('The preview could not start. Try closing other tabs and playing it again.'));
  }
}

function onLiveMessage(msg) {
  const { live } = state;
  if (msg.jobId !== live.jobId) return;
  if (msg.type === 'liveError') {
    dropWorker('The preview stopped.');
    showError(t('The preview failed: {reason}', { reason: t(msg.message) }));
    return;
  }
  const key = msg.type === 'live' ? 'live-after' : 'live-before';
  if (key === 'live-after') $(key).classList.remove('is-empty');
  if (key === 'live-after') {
    live.jobId = null;
    showLiveUpdating(false);
  } else if (live.shown === live.passage && player.has(key)) {
    return;
  } else {
    live.shown = live.passage;
  }
  player.add(key, {
    audio: msg.audio,
    sr: msg.sr,
    group: 'live',
    matchTo: 'live-after',
    loops: true,
  });
  if (key === 'live-after') strips.refresh(key);
  strips.sync();
  live.waiting = live.waiting.filter((w) => {
    if (w.key === key) w.resolve();
    return w.key !== key;
  });
}

// ---------------------------------------------------------------------------
// Step 3: cleanup
// ---------------------------------------------------------------------------
function renderSummary() {
  const { tracks, config } = state;
  $('track-hint').textContent = t(shownTracks().length > 1
    ? (config.align && !config.nocut ? 'The first mic is the timing reference. Podcare checks the other mics for a matching signal.' : 'The tracks will be mixed together from the start, without shifting them.')
    : 'Your original stays unchanged. Download the cleaned version as a new mono file.');
  if (!tracks.length) return;
  const length = formatTime(Math.max(...tracks.map((t) => t.audio.length / t.sr)));
  const soundS = tracks.reduce((sum, t) => sum + t.audio.length / t.sr, 0);
  const files = t(tracks.length === 1 ? 'One recording' : `${tracks.length} recordings`);
  const steps = DEFAULT_STAGE_ORDER.filter((id) => isStageOn(id, config)).length;
  const loudness = t(config.master ? `${decimal(config.lufs, Number.isInteger(config.lufs) ? 0 : 1)} LUFS target` : 'No final loudness adjustment');
  const timing = t(config.nocut ? 'Keep exact timing' : isStageOn('tighten', config) ? 'Shorten long pauses' : 'Keep pauses');
  $('process-summary').textContent = `${files} · ${length} · ${t(`${steps} steps at ${Math.round(config.strength * 100)}% strength`)} · ${loudness} · ${timing}`;
  if ((IOS || isLight() || (navigator.deviceMemory || 8) <= 4) && soundS > IOS_SAFE_S) $('process-summary').append(` — ${t('This device may run out of memory on a recording this long. Clean it up in shorter parts or on a computer.')}`);
  else if (soundS > 5400) $('process-summary').append(` — ${t('For a long episode, close other tabs to free up memory.')}`);
}

function getWorker() {
  if (state.worker) return state.worker;
  const worker = new Worker(new URL('./dsp/worker.js', import.meta.url), { type: 'module', name: IOS || isLight() ? 'light' : '' });
  state.worker = worker;
  worker.addEventListener('message', (e) => { if (state.worker === worker) onWorkerMessage(e.data); });
  const failed = (e) => {
    if (state.worker !== worker) return;
    dropWorker('The cleanup stopped unexpectedly.');
    showError(t('The cleanup stopped unexpectedly{reason}. If the recording is very long, your browser may have run out of memory.', { reason: e.message ? `: ${e.message}` : '' }));
  };
  worker.addEventListener('error', failed);
  worker.addEventListener('messageerror', failed);
  return worker;
}

/** Ends the worker and everything waiting for it. The next job starts a fresh one. */
function dropWorker(reason, outcome = 'error', nextStep = 2) {
  if (state.worker) workerProfiled.delete(state.worker);
  state.worker?.terminate();
  state.worker = null;
  for (const { reject } of state.encodeWaiting.values()) reject(new Error(t(reason)));
  state.encodeWaiting.clear();
  stopLive();
  if (state.job) {
    finishJob(outcome);
    clearEpisode();
    if (nextStep !== null) goToStep(nextStep);
  }
}

function finishJob(result) {
  const { job } = state;
  clearInterval(job.timer);
  job.endedAt = performance.now();
  setWork('cleanup', null);
  state.job = null;
  renderTracks();
  count('podcare_cleanup', { action: job.action, result, duration_seconds: (job.endedAt - job.startedAt) / 1000 });
}

function clearEpisode() {
  transcript.drop();
  for (const [jobId, { reject }] of state.encodeWaiting.entries()) {
    try { state.worker?.postMessage({ type: 'cancelEncode', jobId }); } catch { /* ignore */ }
    reject(new Error(t('Cancelled')));
  }
  state.encodeWaiting.clear();
  for (const key of [...strips.strips.keys()]) if (/^(original|final|stage:)/.test(key)) strips.unmount(key);
  player.remove((key) => /^(original|final|stage:|removed:)/.test(key));
  player.setTimeMap({ cuts: [], introS: 0 });
  state.result = null;
  state.downloaded = false;
  state.encodes.clear();
  $('ledger').hidden = true;
}

function renderProgress(job) {
  const elapsedS = ((job.endedAt || performance.now()) - job.startedAt) / 1000;
  const showEta = !job.endedAt && job.percent >= 5 && job.percent < 100 && elapsedS >= 3;
  const leftS = showEta ? Math.max(1, Math.ceil((elapsedS * (100 - job.percent)) / job.percent)) : 0;
  $('progress-meta').textContent = showEta
    ? t(`${job.percent}% · ${formatTime(elapsedS)} elapsed · ~${formatTime(leftS)} left`)
    : t(`${job.percent}% · ${formatTime(elapsedS)} elapsed`);
  $('process-cancel').hidden = Boolean(job.endedAt);
  $('progress-fill').style.width = `${job.percent}%`;
  $('progress-bar').setAttribute('aria-valuenow', String(job.percent));
}

function startJob() {
  if (!state.tracks.length || state.job || state.reading) return;
  showError('');
  const config = clonePlainConfig(state.config);
  const order = config.stageOrder.filter((id) => isStageOn(id, config));
  const job = {
    id: `job-${++state.jobSeq}`,
    action: recordingType(),
    startedAt: performance.now(),
    settings: settingsKey(config),
    stages: order,
    percent: 0,
    done: [],
    cut: false,
  };
  state.job = job;
  count('podcare_cleanup_start', { action: job.action });
  setWork('cleanup', `cleanup ${job.action}`);
  job.timer = setInterval(() => renderProgress(job), 500);
  $('progress-stage').textContent = t('Starting');
  renderProgress(job);
  renderLedger(job);
  goToStep(3);

  const clip = (c) => c && { name: c.name, audio: c.audio, sr: c.sr, lowRateMp3: c.lowRateMp3 };
  try {
    const worker = getWorker();
    workerProfiled.delete(worker);
    worker.postMessage({
      type: 'process',
      jobId: job.id,
      tracks: state.tracks.map(clip),
      intro: clip(state.intro),
      outro: clip(state.outro),
      config,
    });
  } catch {
    dropWorker('The cleanup could not start.');
    showError(t('The cleanup could not start. Close other tabs or try a shorter recording.'));
  }
}

function cancelJob() {
  dropWorker('Cancelled', 'cancelled');
  showToast(t('Cleanup cancelled. Your recordings and settings are still here.'));
}

function onWorkerMessage(msg) {
  if (msg.type === 'encoded' || (msg.type === 'error' && state.encodeWaiting.has(msg.jobId))) {
    const waiting = state.encodeWaiting.get(msg.jobId);
    state.encodeWaiting.delete(msg.jobId);
    if (msg.type === 'encoded') waiting?.resolve(msg);
    else waiting.reject(new Error(t(msg.message)));
    return;
  }
  if (msg.type.startsWith('live')) {
    onLiveMessage(msg);
    return;
  }
  const { job } = state;
  if (!job || msg.jobId !== job.id) return;

  if (msg.type === 'progress') {
    job.percent = Math.round(msg.overallProgress * 100);
    renderProgress(job);
    $('progress-stage').textContent = t(msg.statusText || STAGES.get(msg.stageId)?.name || '');
    for (const row of $('ledger-list').children) row.classList.toggle('is-running', row.dataset.stage === msg.stageId);
  } else if (msg.type === 'stageDone') {
    if (msg.stageId === 'align') {
      job.aligned = true;
      player.setTimeMap({ cuts: [], introS: 0, leadS: msg.metrics.leadS || 0 });
    }
    if (msg.stageId === 'tighten') {
      const [metrics] = Object.values(msg.metrics || {});
      player.setTimeMap({ ...player.map, cuts: metrics?.cuts || [] });
      job.cut = true;
    }
  } else if (msg.type === 'preview') {
    addPreview(job, msg);
  } else if (msg.type === 'complete') {
    finishJob('complete');
    showResult(msg, job);
  } else if (msg.type === 'error') {
    // A failed helper cannot safely be reused by the next attempt.
    dropWorker('The cleanup failed.');
    showError(/alloc|memory/i.test(msg.message)
      ? t('Your browser ran out of memory. Close other tabs, or clean up the recording in shorter parts.')
      : t('The cleanup failed: {reason}', { reason: t(msg.message) }));
  }
}

// ---------------------------------------------------------------------------
// The ledger: every step's sound
// ---------------------------------------------------------------------------
function renderLedger(job) {
  $('ledger').hidden = false;
  job.long = Math.max(...state.tracks.map((t) => t.audio.length / t.sr)) > PREVIEW_S;
  renderLedgerNote(job);
  $('ledger-list').replaceChildren(...['original', ...job.stages].map((id, i) => el(
    'li',
    { className: `strip is-pending${id === 'original' || id === 'master' ? ' is-whole' : ''}`, dataset: { stage: id } },
    el('span', { className: 'strip-play' }),
    el('div', { className: 'strip-text' }, el(
      'span', { className: 'strip-name' }, i && id !== 'master' ? el('span', { className: 'num strip-num' }, String(i)) : null, ` ${t(rowName(id))}`,
    )),
  )));
  $('ledger-list').style.setProperty('--rows', String(Math.ceil((job.stages.length - 1) / 2)));
}

function renderLedgerNote({ long }) {
  $('ledger-note').textContent = long ? t(`Step previews cover the first ${PREVIEW_S} seconds.`) : '';
}

/** The last step makes the finished version, so its row is After. */
function rowName(id) {
  return id === 'original' ? 'Before' : id === 'master' ? 'After' : STAGES.get(id).name;
}

function ledgerRow(id) {
  return $('ledger-list').querySelector(`[data-stage="${id}"]`);
}

/** The inks of Before for the first step, of After for the last, and mixed in between. */
function inksAt(position) {
  return BEFORE.map((ink, i) => ink.map((c, j) => Math.round(c + (AFTER[i][j] - c) * position)));
}

function addPreview(job, { stageId, audio, sr }) {
  if (stageId === 'master') return; // the finished version follows at once
  const original = stageId === 'original';
  const key = original ? 'original' : `stage:${stageId}`;
  // Taken now, because the finished result replaces the sound of the first preview.
  const before = player.sources.get(job.done.at(-1))?.audio;
  job.done.push(key);
  const name = rowName(stageId);
  const number = job.stages.indexOf(stageId) + 1;
  const inks = inksAt(number / job.stages.length);
  player.add(key, {
    audio,
    sr,
    group: 'episode',
    timeline: job.cut ? 'cut' : job.aligned ? 'aligned' : 'raw',
    matchTo: 'final',
  });

  const actions = () => {
    if (original) return loudnessMatch();
    if (!REMOVES.has(stageId)) return [];
    const removedKey = `removed:${stageId}`;
    let changed = Boolean(before && before.length === audio.length);
    if (changed) {
      changed = false;
      for (let i = 0; i < audio.length; i++) {
        if (before[i] !== audio[i]) { changed = true; break; }
      }
    }
    const label = changed
      ? t('Hear diff of “{name}”', { name: t(name) })
      : t('No change in “{name}”', { name: t(name) });
    const diff = el('button', {
      type: 'button',
      className: 'diff',
      disabled: !changed,
      'aria-pressed': 'false',
      dataset: { plays: removedKey, analyticsCta: `diff-${stageId}` },
      'aria-label': label,
      title: changed ? label : t('No change in this step'),
      onClick: () => {
        if (!changed) return;
        if (!player.has(removedKey)) {
          const removed = Int16Array.from(audio, (v, i) => Math.max(-32767, Math.min(32767, before[i] - v)));
          player.add(removedKey, {
            audio: removed, sr, group: 'episode', timeline: player.sources.get(key).timeline, matchTo: 'final', levelOf: key,
          });
        }
        player.toggle(removedKey);
      },
    });
    diff.innerHTML = DIFF;
    return [diff];
  };

  const row = ledgerRow(stageId);
  row.classList.remove('is-pending', 'is-running');
  strips.mount(row, {
    key,
    label: name,
    number: number || undefined,
    inks,
    span: () => Math.max(...job.done.map((k) => player.duration(k)).filter((d) => d <= PREVIEW_S + 1)),
    actions,
  });
}

// ---------------------------------------------------------------------------
// After, and its download
// ---------------------------------------------------------------------------
function showResult(msg, job) {
  transcript.setSource(job.action === 'sample');
  state.result = {
    ...msg, job, settings: job.settings, name: baseName(), downloads: {}, action: job.action,
  };
  state.downloaded = false;
  player.setTimeMap(msg.timeline);
  const { outputAudio, rawMixAudio, outputSr, inputDurationS, outputDurationS } = msg;

  player.add('final', { audio: outputAudio, sr: outputSr, group: 'episode', timeline: 'final', matchTo: 'final', meter: msg.qc });
  // The full length replaces the preview of the first row.
  player.add('original', { audio: rawMixAudio, sr: outputSr, group: 'episode', matchTo: 'final', meter: msg.originalMeter, scale: msg.rawMixScale });
  const span = () => Math.max(...['original', 'final'].map((key) => player.toShared(key, player.duration(key))));
  const before = ledgerRow('original');
  before.classList.remove('is-pending', 'is-running');
  strips.mount(before, { key: 'original', label: 'Before', note: formatTime(inputDurationS), inks: BEFORE, span, shared: true, actions: loudnessMatch });
  const after = ledgerRow('master');
  after.classList.remove('is-pending', 'is-running');
  strips.mount(after, { key: 'final', label: 'After', note: formatTime(outputDurationS), inks: AFTER, span, shared: true });

  job.percent = 100;
  renderProgress(job);
  renderQc();
  renderDownloads();
  renderWizard();
  player.onChange();
  // On a phone they can be a screen below the progress. Whoever listens to a step stays there.
  if (!player.playing) $('downloads').scrollIntoView({ block: 'nearest' });
}

function renderQc() {
  fileButton($('download-qc'), 'JSON', { bytes: new Blob([reportText()]).size }, { action: t('Report') });
  const { result } = state;
  const { outputDurationS, timeline: { cuts }, format } = result; // the format is the last one saved, if any
  const download = result.downloads[format];
  const qc = download?.qc || result.qc;
  const savedS = cuts.reduce((sum, cut) => sum + cut.shift, 0);
  const mastered = JSON.parse(result.settings).master;
  const rows = [
    ['Loudness', `${decimal(qc.lufsDualMono)} LUFS`, mastered ? `target ${decimal(qc.targetLufs)}` : 'no final target'],
    ['Highest peak', `${decimal(qc.truePeakDb)} dBTP`, mastered ? `limit ${decimal(qc.targetTruePeakDb)}` : ''],
    ['Length', formatTime(outputDurationS), cuts.length ? `${savedS.toFixed(1)} s shorter` : ''],
  ];
  const type = format?.split('_')[0].replace(/\d+$/, '').toUpperCase();
  $('qc-status').textContent = t(qc.ok ? (download ? '{type} passed' : 'Passed') : 'Check before publishing', { type });
  $('qc-list').replaceChildren(...rows.map(([name, value, note]) =>
    el('div', {}, el('dt', {}, t(name)), el('dd', { className: 'num' }, value, note ? el('small', {}, ` ${t(note)}`) : null))));
  const warnings = new Set([...result.qc.warnings, ...qc.warnings]);
  const protectedTracks = new Set();
  for (const stage of result.stageLogs) {
    for (const [name, m] of Object.entries(stage.metrics || {})) if (m?.protected) protectedTracks.add(name);
  }
  $('qc-protection').hidden = !protectedTracks.size;
  $('qc-protection').textContent = t(protectedTracks.size === 1
    ? 'One recording sounded clear. Podcare skipped unnecessary voice effects.'
    : `${protectedTracks.size} recordings sounded clear. Podcare skipped unnecessary voice effects.`);
  $('qc-warnings').replaceChildren(...Array.from(warnings, (w) => el('li', {}, t(w))));
}

function renderDownloads() {
  const { outputAudio, outputSr, downloads, settings } = state.result;
  const { nocut } = JSON.parse(settings);
  for (const button of $('downloads').querySelectorAll('.format')) {
    const { format } = button.dataset;
    button.classList.toggle('is-best', format === (nocut ? 'wav16' : 'mp3_320'));
    const size = downloads[format] ? { bytes: downloads[format].sizeBytes } : audioSize(format, outputAudio, outputSr);
    audioButton(button, format, size, t('Download'), t);
  }
  $('export-status').textContent = nocut ? t('For exact video sync in every editor, choose WAV or FLAC.') : '';
}

/** Encodes the result once per format. */
function encode(format) {
  if (!state.encodes.has(format)) {
    const { result } = state;
    const jobId = `encode-${++state.jobSeq}`;
    const promise = new Promise((resolve, reject) => {
      state.encodeWaiting.set(jobId, { resolve, reject });
      try {
        getWorker().postMessage({
          type: 'encode', jobId, audio: result.outputAudio, sr: result.outputSr, outFormat: format, config: JSON.parse(result.settings),
          metadata: { title: result.name }, asParts: true,
        });
      } catch (err) {
        reject(err);
      }
    });
    promise.catch(() => {
      state.encodeWaiting.delete(jobId);
      if (state.encodes.get(format) === promise) state.encodes.delete(format);
    });
    // Keep at most one export in memory. An hour of 32-bit audio alone is over 600 MB.
    state.encodes.clear();
    state.encodes.set(format, promise);
  }
  return state.encodes.get(format);
}

async function downloadResult(button) {
  const { result } = state;
  if (!result || button.disabled || state.reading) return;
  const format = FORMATS.find((f) => f.value === button.dataset.format);
  const restoreFocus = /** @type {any} */ (document.activeElement);
  const buttons = [...$('downloads').querySelectorAll('.format')];
  for (const each of buttons) each.disabled = true;
  button.classList.add('is-busy');
  $('export-status').textContent = t('Preparing and checking {type}…', { type: format.ext.toUpperCase() });
  setWork('export', `export ${result.action}`);
  try {
    const { bytes, trailer, mimeType, effectiveSr, qc } = await encode(format.value);
    if (result !== state.result) return;
    const sizeBytes = bytes.byteLength + (trailer ? trailer.byteLength : 0);
    result.format = format.value;
    result.downloads[format.value] = { sampleRate: effectiveSr, sizeBytes, qc };
    renderQc();
    renderDownloads();
    const filename = sanitizeFilename(result.name, 'podcast-podcare', { suffix: `${format.tag}.${format.ext}` });
    const payload = trailer ? new Blob([bytes, trailer], { type: mimeType }) : bytes;
    triggerDownload(payload, filename, mimeType);
    state.downloaded = true;
    count('podcare_download', { action: result.action, file_extension: format.ext });
    $('export-status').textContent = `${t('Download started')} · ${decimal(sizeBytes / 1e6)} MB · ${localNumber(String(effectiveSr / 1000))} kHz`;
  } catch (err) {
    if (result === state.result) {
      count('podcare_export_error', { action: result.action, file_extension: format.ext });
      $('export-status').textContent = '';
      showError(`${t('The file could not be made.')} ${err.message}`);
    }
  } finally {
    setWork('export', null);
    button.classList.remove('is-busy');
    for (const each of buttons) {
      if (state.reading) each.dataset.reading = '';
      else each.disabled = false;
    }
    if (result === state.result && restoreFocus?.isConnected && !restoreFocus.disabled && !restoreFocus.hidden && !restoreFocus.closest?.('[hidden]') && document.activeElement === document.body) {
      restoreFocus.focus({ preventScroll: true });
    }
  }
}

function reportText() {
  const { outputSr, inputDurationS, outputDurationS, totalTimeMs, qc, stageLogs, downloads } = state.result;
  return JSON.stringify({ app: 'Podcare', generatedAt: new Date().toISOString(), outputSr, inputDurationS, outputDurationS, totalTimeMs, qc, stageLogs, downloads }, null, 2);
}

function downloadReport() {
  if (!state.result || state.reading) return;
  triggerDownload(reportText(), sanitizeFilename(state.result.name, 'podcast-podcare', { suffix: '-report.json' }), 'application/json');
}

// ---------------------------------------------------------------------------
// Playback and steps
// ---------------------------------------------------------------------------
/** Stands in the row of every Before. */
function loudnessMatch() {
  return [el(
    'label',
    { className: 'loudness-match', title: t('Plays every version equally loud, so you compare the sound and not the volume') },
    el('input', { type: 'checkbox', checked: player.matchLoudness, dataset: { analyticsCta: 'loudness-match' }, onChange: (e) => player.setMatchLoudness(e.target.checked) }),
    t('Same volume'),
  )];
}

function renderPlayback() {
  const { active, playing } = player;
  for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('.loudness-match input'))) input.checked = player.matchLoudness;
  if (playing && active?.startsWith('demo-') && !heardDemo.has(active)) {
    heardDemo.add(active);
    count('podcare_demo', { action: 'sample', method: active.slice(5) });
  }
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-plays]'))) {
    const on = playing && node.dataset.plays === active;
    node.classList.toggle('is-on', on);
    node.setAttribute('aria-pressed', String(on));
  }
  const reading = playing && active === 'final';
  $('transcript-exports').classList.toggle('is-playing', reading);
  $('transcript-play').setAttribute('aria-label', t(reading ? 'Pause {name}' : 'Play {name}', { name: t('After') }));
}

const STEP_NAMES = ['Files', 'Settings', 'Cleanup'];

function canOpen(step) {
  if (state.reading) return step === state.step;
  if (step === 2) return state.tracks.length > 0;
  if (step === 3) return Boolean(state.job || state.result);
  return true;
}

function renderWizard() {
  const { step } = state;
  const busy = Boolean(state.job);

  for (let n = 1; n <= 3; n++) {
    $(`wizard-step-${n}`).hidden = n !== step;
    const tab = $(`step-tab-${n}`);
    tab.classList.toggle('is-done', n < step);
    tab.disabled = n !== step && !canOpen(n);
    if (n === step) tab.setAttribute('aria-current', 'step');
    else tab.removeAttribute('aria-current');
  }
  $('intro').hidden = step !== 1 || shownTracks().length > 0;
  $('studio-title').hidden = !$('intro').hidden;
  $('demo').hidden = $('intro').hidden;
  $('result').hidden = !state.result;

  if (state.result) $('progress-stage').textContent = t('Done');
  renderSummary();

  const head = $(`wizard-step-${step}`).querySelector('.step-head');
  // Moving it for nothing would take the keyboard focus away.
  if ($('step-nav').parentNode !== head) head.append($('step-nav'));
  $('step-nav').hidden = step === 1 && !shownTracks().length;
  $('wizard-start-over').hidden = step !== 3 || !state.result;
  $('wizard-start-over').disabled = state.reading;
  $('wizard-back').hidden = step === 1;
  $('wizard-back').disabled = state.reading;
  $('wizard-next').hidden = step === 3 || !shownTracks().length;
  $('wizard-next-name').textContent = step < 3 ? t(STEP_NAMES[step]) : '';
  $('wizard-next').disabled = state.reading;
}

/** Going back drops what the later steps made, so nothing on the page is ever out of date. */
function goToStep(step) {
  if (!canOpen(step)) return;
  if (step < 3 && state.job) {
    // Avoid bouncing through Step 2 when cancelling directly to Step 1.
    dropWorker('Cancelled', 'cancelled', null);
    showToast(t('Cleanup cancelled. Your recordings and settings are still here.'));
  }
  if (step === state.step) return;
  if (state.step === 2) {
    stopLive();
    if (!$('preset-dialog').hidden) {
      $('preset-dialog').hidden = true;
      presetDialogTrigger = null;
      presetDialogTargetId = null;
    }
  }
  stopPlaying();
  state.step = step;
  if (step < 3 && state.result) clearEpisode();
  if (step === 2) {
    renderSettings();
    scheduleLive();
  }
  showStep();
  window.scrollTo(0, 0);
}

function showStep() {
  const { step } = state;
  renderWizard();
  $('wizard-announce').textContent = t(`Step ${step} of 3: {name}`, { name: t(STEP_NAMES[step - 1]) });
  ($('intro').hidden ? $(`step${step}-heading`) : $('intro-heading')).focus({ preventScroll: true });
}

function startOver() {
  if (state.reading) return;
  showError('');
  clearEpisode();
  state.tracks = [];
  state.intro = null;
  state.outro = null;
  $('bookends').open = false;
  $('preset-dialog').hidden = true;
  presetDialogTrigger = null;
  presetDialogTargetId = null;
  recordingsChanged();
  goToStep(1);
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
$('error-dismiss').addEventListener('click', () => showError(''));

// Step 1
$('browse-tracks').addEventListener('click', () => $('track-file-input').click());
$('track-file-input').addEventListener('change', (e) => {
  addFiles([...e.target.files]);
  e.target.value = '';
});
$('load-sample').addEventListener('click', loadSample);
$('clear-tracks').addEventListener('click', () => {
  if (state.reading || state.job) return;
  state.tracks = [];
  recordingsChanged();
  $('browse-tracks').focus();
});
for (const kind of ['intro', 'outro']) {
  $(`${kind}-pick`).addEventListener('click', () => $(`${kind}-file-input`).click());
  $(`${kind}-file-input`).addEventListener('change', (e) => {
    setBookend(kind, e.target.files[0]);
    e.target.value = '';
  });
  $(`${kind}-clear`).addEventListener('click', () => {
    if (state.reading || state.job) return;
    state[kind] = null;
    recordingsChanged();
    $(`${kind}-pick`).focus({ preventScroll: true });
  });
}

// Files can be dropped anywhere. Without this, a near miss makes the browser leave the page.
// Use a dragover watchdog timer so detached elements or stopPropagation() can never stick .is-over on.
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
let dragTimer = null;
const clearDropHighlight = () => {
  clearTimeout(dragTimer);
  dragTimer = null;
  $('dropzone').classList.remove('is-over');
};
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('dropzone').classList.toggle('is-over', state.step === 1);
  clearTimeout(dragTimer);
  dragTimer = setTimeout(clearDropHighlight, 650);
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  if (!e.relatedTarget) clearDropHighlight();
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  clearDropHighlight();
  if (state.job || state.reading) return;
  addFiles([...e.dataTransfer.files], () => goToStep(1));
});

// Step 2
$('preset-select').addEventListener('change', (e) => {
  const preset = getAllPresets().find((p) => p.id === e.target.value);
  if (preset) usePreset(preset);
});
let presetDialogTrigger = null;
let presetDialogTargetId = null;
function openPresetDialog(mode, name, trigger = document.activeElement, targetId = state.presetId) {
  presetDialogTrigger = trigger;
  presetDialogTargetId = targetId;
  $('preset-dialog').dataset.mode = mode;
  $('preset-dialog').hidden = false;
  const input = $('preset-dialog-input');
  input.value = name;
  input.focus();
  input.select();
}
function closePresetDialog(focusSelect = false) {
  $('preset-dialog').hidden = true;
  const target = focusSelect
    ? $('preset-select')
    : presetDialogTrigger?.isConnected && !presetDialogTrigger.hidden && !presetDialogTrigger.disabled
      ? presetDialogTrigger
      : $('preset-select');
  presetDialogTrigger = null;
  presetDialogTargetId = null;
  target?.focus();
}
$('preset-save').addEventListener('click', (e) => openPresetDialog('save', '', e.currentTarget));
$('preset-rename').addEventListener('click', (e) => {
  const preset = activePreset();
  if (!preset) {
    renderPresets();
    showToast(t('Preset not found.'), true);
    return;
  }
  openPresetDialog('rename', preset.name, e.currentTarget, state.presetId);
});
$('preset-dialog-cancel').addEventListener('click', () => closePresetDialog());
$('preset-dialog').addEventListener('keydown', (e) => {
  if (isComposingKey(e)) return;
  if (e.key !== 'Escape') return;
  e.preventDefault();
  closePresetDialog();
});
$('preset-dialog').addEventListener('submit', (e) => {
  e.preventDefault();
  presetAction(() => {
    const name = $('preset-dialog-input').value;
    if (e.target.dataset.mode === 'rename') {
      const preset = renameUserPreset(presetDialogTargetId, name);
      closePresetDialog(true);
      return t('Renamed to “{name}”.', preset);
    }
    const preset = createUserPreset(name, state.config);
    state.presetId = preset.id;
    closePresetDialog(true);
    return t('Saved “{name}”.', preset);
  });
});
$('preset-update').addEventListener('click', () => presetAction(() => {
  const preset = updateUserPreset(state.presetId, state.config);
  $('preset-select').focus({ preventScroll: true });
  return t('Saved “{name}”.', preset);
}));
$('preset-delete').addEventListener('click', () => presetAction(() => {
  const preset = activePreset();
  if (!preset) throw new Error('Preset not found.');
  deleteUserPreset(state.presetId);
  usePreset(FACTORY_PRESETS[0]);
  $('preset-select').focus({ preventScroll: true });
  return t('Deleted “{name}”.', { name: preset.name });
}));
$('preset-export').addEventListener('click', () => {
  const own = loadUserPresets();
  if (!own.length) {
    renderPresets();
    return;
  }
  triggerDownload(exportPresetsJson(own), 'podcare-presets.json', 'application/json');
});
$('preset-import-btn').addEventListener('click', () => $('preset-import-file').click());
$('preset-import-file').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch {
    showToast(t('Invalid JSON file.'), true);
    return;
  }
  presetAction(() => {
    const added = importPresetsJson(text);
    usePreset(added[0]);
    return added.length === 1 ? t('Imported “{name}”.', added[0]) : t(`Imported ${added.length} presets.`);
  });
});

for (const mode of ['simple', 'advanced']) {
  $(`mode-${mode}`).addEventListener('click', () => {
    state.mode = mode;
    persist();
    renderSettings();
  });
}
document.querySelector('.mode-switch').addEventListener('keydown', (ev) => {
  const e = /** @type {KeyboardEvent} */ (ev);
  if (isComposingKey(e) || hasShortcutModifier(e)) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const other = $(state.mode === 'simple' ? 'mode-advanced' : 'mode-simple');
  other.click();
  other.focus();
});
$('strength').addEventListener('input', (e) => {
  state.config.strength = Number(e.target.value) / 100;
  configChanged();
  renderSettings();
});
$('protect-clear').addEventListener('change', (e) => {
  state.config.protectClear = e.target.checked;
  configChanged();
});
$('nocut').addEventListener('change', (e) => {
  state.config.nocut = e.target.checked;
  configChanged();
  renderSettings();
  renderBookends();
});
$('delivery-pills').addEventListener('change', (e) => {
  const { value } = e.target;
  state.config.master = value !== 'raw';
  if (DELIVERY[value]) state.config.lufs = DELIVERY[value];
  configChanged();
  renderSimple();
});
$('engine-choices').addEventListener('change', (e) => {
  state.config.denoiseEngine = e.target.value;
  configChanged();
});
$('reset-order-btn').addEventListener('click', () => {
  state.config.stageOrder = [...DEFAULT_STAGE_ORDER];
  configChanged();
  renderRack();
});

// Step 3
for (const each of $('downloads').querySelectorAll('.format')) each.addEventListener('click', () => downloadResult(each));
/**
 * Counts every press and every changed setting under a fixed name. The label of a control can hold
 * a file name and its value can be private, so neither is sent.
 */
function countControl(control, action) {
  const { analyticsCta, focus, word } = control.dataset;
  const choice = control.type === 'radio' && ['delivery', 'engine'].includes(control.name);
  const name = analyticsCta || control.id || focus || (word !== undefined ? 'transcript-word' : choice ? `${control.name}-${control.value}` : '');
  if (!name || control.disabled) return;
  const step = `wizard-step-${state.step}`;
  count('ui_action', {
    cta_id: `podcare_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    cta_location: control.closest('.site-header') ? 'header' : step,
    section_id: step,
    action,
  });
}
// Capture runs before the control's own handler, which can open another step or remove the control.
document.addEventListener('click', (event) => {
  const control = /** @type {Element | null} */ (event.target)?.closest?.('button, [role="slider"], [data-word]');
  if (control) countControl(control, 'click');
}, true);
document.addEventListener('change', ({ target }) => {
  const input = /** @type {HTMLInputElement | null} */ (target);
  if (!input) return;
  countControl(input, input.type === 'checkbox' ? (input.checked ? 'on' : 'off') : 'change');
}, true);
$('download-qc').addEventListener('click', downloadReport);
// Both open at the end of the page.
$('transcript').addEventListener('toggle', (e) => {
  if (e.target.open) e.target.scrollIntoView({ block: 'start' });
});
$('audio-checks').addEventListener('toggle', (e) => {
  if (e.target.open) e.target.scrollIntoView({ block: 'nearest' });
});
for (const format of ['txt', 'srt', 'vtt']) {
  $(`transcript-${format}`).addEventListener('click', () => {
    const mime = format === 'vtt' ? 'text/vtt;charset=utf-8' : 'text/plain;charset=utf-8';
    triggerDownload(transcript.exportText(format), `${state.result.name}.${format}`, mime);
    count('podcare_transcript_export', { action: state.result.action, file_extension: format });
  });
}
let copyTimer = null;
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* fall back to textarea selection below */ }
  }
  const field = el('textarea', { value: text, readOnly: true, 'aria-hidden': 'true' });
  field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(field);
  field.select();
  try { return document.execCommand('copy'); }
  catch { return false; }
  finally { field.remove(); }
}
$('transcript-copy').addEventListener('click', async () => {
  const result = state.result;
  const ok = await copyText(transcript.exportText('txt'));
  if (state.result !== result) return;
  if (!ok) {
    showError(t('Could not copy the text.'));
    return;
  }
  clearTimeout(copyTimer);
  $('transcript-copy').textContent = t('Copied');
  $('wizard-announce').textContent = t('Transcript copied');
  copyTimer = setTimeout(() => {
    copyTimer = null;
    $('transcript-copy').textContent = t('Copy text');
  }, 2000);
});

const AB_PAIRS = {
  'demo-before': ['demo-after', 'After'],
  'demo-after': ['demo-before', 'Before'],
  'live-before': ['live-after', 'Preview'],
  'live-after': ['live-before', 'Before'],
  original: ['final', 'After'],
  final: ['original', 'Before'],
};

$('transcript-play').addEventListener('click', () => player.toggle('final'));
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || isComposingKey(e) || hasShortcutModifier(e) || !player.active) return;
  if (!$('preset-dialog').hidden) return;
  if (isEditableTarget(e.target, { includeInteractive: true })) return;
  const tNode = /** @type {any} */ (e.target);
  const targetEl = tNode?.closest ? tNode : tNode?.parentElement;
  if (e.code === 'Space') {
    if (targetEl?.closest('button')) return;
    e.preventDefault();
    if (!e.repeat) player.toggle();
    return;
  }
  if (e.repeat) return;
  if (e.code === 'KeyB' && !e.shiftKey) {
    const pair = AB_PAIRS[player.active];
    if (!pair || !player.has(pair[0])) return;
    e.preventDefault();
    const [peer, label] = pair;
    if (player.playing) {
      player.play(peer);
    } else {
      const at = Math.max(0, Math.min(player.duration(peer), player.timeOn(peer) ?? 0));
      player.active = peer;
      player.position = at;
      player.onChange();
    }
    $('wizard-announce').textContent = t(label);
  }
});

for (let n = 1; n <= 3; n++) $(`step-tab-${n}`).addEventListener('click', () => goToStep(n));
$('wizard-back').addEventListener('click', () => goToStep(state.step - 1));
$('wizard-next').addEventListener('click', () => {
  if (state.step === 2) startJob();
  else goToStep(state.step + 1);
});
$('wizard-start-over').addEventListener('click', startOver);
$('process-cancel').addEventListener('click', cancelJob);
window.addEventListener('beforeunload', (e) => {
  if (state.job || state.encodeWaiting.size > 0 || Boolean(transcript.job) || (state.result && state.result.action !== 'sample' && !state.downloaded)) {
    e.preventDefault();
    e.returnValue = '';
  }
});
window.addEventListener('pagehide', (event) => {
  clearTimeout(toastTimer);
  toastTimer = null;
  $('toast').hidden = true;
  if (copyTimer) {
    clearTimeout(copyTimer);
    copyTimer = null;
    $('transcript-copy').textContent = t('Copy text');
  }
  clearDropHighlight();
  clearTimeout(state.live.timer);
  state.live.timer = null;
  player.pause();
  strips.abortScrubs();
  if (state.job) {
    clearInterval(state.job.timer);
    state.job.timer = null;
  }
  if (event.persisted) {
    if (strips.strips.has('live-after') && !state.live.jobId) showLiveUpdating(false);
    return;
  }
  state.worker?.terminate();
  state.worker = null;
  for (const { reject } of state.encodeWaiting.values()) reject(new Error(t('Cancelled')));
  state.encodeWaiting.clear();
  transcript.dispose();
  strips.dispose();
  player.dispose();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  if (state.job && !state.job.timer) {
    state.job.timer = setInterval(() => { if (state.job) renderProgress(state.job); }, 1000);
    renderProgress(state.job);
  }
  if (state.step === 2 && state.tracks.length && !state.job) scheduleLive();
});

// ---------------------------------------------------------------------------
// The sample's before and after: made by scripts/podcare-demo.mjs, loaded when played
// ---------------------------------------------------------------------------
function mountDemo() {
  let loading;
  const prepare = () => {
    loading ||= Promise.all(['before', 'after'].map(async (name) => {
      const clip = await fetchAudio(`./sample/${name}.mp3`, name);
      player.add(`demo-${name}`, {
        audio: clip.audio, sr: clip.sr, group: 'demo', matchTo: 'demo-after',
      });
    })).catch((err) => {
      loading = null;
      showError(err.message);
    });
    return loading;
  };
  const download = () => {
    const save = button('Download', () => {
      const link = el('a', { href: './sample/after.mp3', download: 'podcare-sample.mp3', rel: 'noopener', tabIndex: -1, 'aria-hidden': 'true', hidden: true, 'data-analytics-ignore': '' });
      document.body.appendChild(link);
      try { link.click(); }
      finally { link.remove(); }
    }, { className: '', dataset: { analyticsCta: 'download-sample' } });
    fileButton(save, 'MP3', { bytes: 948960 }, { action: t('Download') });
    return [save];
  };
  for (const [name, label, note, inks, actions] of [
    ['before', 'Before', 'Two microphones', BEFORE, loudnessMatch],
    ['after', 'After', 'Cleaned up', AFTER, download],
  ]) {
    const key = `demo-${name}`;
    strips.mount($(key), { key, label, note, inks, shared: true, prepare, actions });
    loadPrint(`./sample/${name}.png`)
      .then((print) => strips.setPrint(key, print))
      .catch(() => { /* The demo can play even if the image is unavailable. */ });
  }
}

async function loadPrint(path) {
  const image = new Image();
  image.src = new URL(path, import.meta.url).href;
  await image.decode();
  const canvas = el('canvas', { width: image.width, height: image.height });
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  canvas.width = 0;
  canvas.height = 0;
  const ink = new Uint8ClampedArray(image.width * image.height);
  for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4];
  return { ink, cols: image.width, rows: image.height };
}

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------
function renderInApp() {
  $('in-app').textContent = t('This app’s built-in browser may run out of memory. Use the app’s menu to open the page in {browser}.', { browser: BROWSER });
}
function renderLanguage() {
  renderInApp();
  renderPresets();
  renderSettings();
  renderTracks();
  renderBookends();
  strips.relabel();
  if (state.tracks.length) showLivePlace();
  transcript.relabel();
  if (state.reading) {
    for (const control of [$('transcript-language'), $('transcript-write'), $('transcript-edit'), $('transcript-copy'), ...$('transcript-exports').querySelectorAll('button:not(.strip-play)')]) {
      if (!control) continue;
      if (!control.disabled) control.dataset.reading = '';
      control.disabled = true;
    }
  }
  $('transcript-copy').textContent = t(copyTimer ? 'Copied' : 'Copy text');
  const job = state.job || state.result?.job;
  if (job) {
    renderProgress(job);
    renderLedgerNote(job);
    for (const row of $('ledger-list').querySelectorAll('.is-pending')) {
      row.querySelector('.strip-name').lastChild.data = ` ${t(rowName(row.dataset.stage))}`;
    }
  }
  if (state.result) {
    renderQc();
    renderDownloads();
  }
  renderWizard();
  renderPlayback();
}
for (const choice of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.languages button'))) choice.addEventListener('click', () => {
  setLanguage(choice.lang);
  // Whoever reads the page in a language most likely speaks it in the recording too.
  transcript.prefer(choice.lang);
  renderLanguage();
});
transcript.prefer(preferredLanguage());

mountDemo();
renderPresets();
renderSettings();
recordingsChanged();

const CRASHED = {
  reading: 'The page stopped while opening a recording, probably out of memory. Try a shorter part of it.',
  cleanup: 'The page stopped during the cleanup, probably out of memory. Add the recording again in shorter parts.',
  export: 'The page stopped while saving the file, probably out of memory. Try WAV 16-bit or a shorter part.',
  transcript: 'The page stopped while writing the transcript, probably out of memory. Try a shorter recording.',
};
const EVENTS = { reading: 'podcare_import_error', cleanup: 'podcare_cleanup', export: 'podcare_export_error', transcript: 'podcare_transcript' };
const crashed = await lastCrash();
if (crashed) {
  const [stage, action] = crashed.split(' ');
  keepLight();
  count(EVENTS[stage], { action, result: 'error', error_code: 'crash' });
  showError(`${t(CRASHED[stage])} ${IN_APP
    ? t('Close other apps, or open this page in {browser} or on a computer.', { browser: BROWSER })
    : t('Close other tabs and apps, or open this page on a computer.')}`);
} else if (IN_APP) {
  renderInApp();
  $('in-app').hidden = false;
}
