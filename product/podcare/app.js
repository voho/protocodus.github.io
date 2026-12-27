// Podcare: free podcast cleanup in the browser. This file is the interface; the audio work is
// in dsp/, run by a web worker.
import {
  DEFAULT_CONFIG, DEFAULT_STAGE_ORDER, normalizeConfig, decodeWavFallback, readWavFile, downmix,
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
import { Strips, scrub } from './strips.js';
import { drawPrint } from './print.js';
import { Transcript } from './transcript.js';
import { mp3Info, readMp3 } from './dsp/mp3-input.js';
import { localNumber, preferredLanguage, setLanguage, startLanguage, t } from './i18n.js';

startLanguage();

// Each version has two inks: one for its quiet sound and one for its loud sound. Yellow, rose,
// green and blue stand in two opposite pairs on the color wheel.
const BEFORE = [[251, 214, 65], [186, 18, 82]];
const AFTER = [[78, 208, 158], [28, 62, 178]];

const FORMATS = [
  { value: 'mp3_320', label: 'MP3, 320 kbps', ext: 'mp3', tag: '-320k' },
  { value: 'mp3_160', label: 'MP3, 160 kbps', ext: 'mp3', tag: '-160k' },
  { value: 'wav16', label: 'WAV, 16-bit', ext: 'wav', tag: '' },
  { value: 'wav24', label: 'WAV, 24-bit', ext: 'wav', tag: '' },
  { value: 'wav32', label: 'WAV, 32-bit float', ext: 'wav', tag: '' },
  { value: 'flac16', label: 'FLAC, 16-bit', ext: 'flac', tag: '' },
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
  reading: false,
  intro: null,
  outro: null,
  stage: 'denoise', // whose settings are open under “Every step”
  worker: null,
  jobSeq: 0,
  job: null, // { id, startedAt, settings, tracksVersion, stages, previews }
  result: null,
  live: { start: 0, passage: '', jobId: null, settings: null, timer: null, waiting: [] },
  encodes: new Map(), // format -> Promise of { bytes, mimeType, effectiveSr }
  encodeWaiting: new Map(), // job id -> { resolve, reject }
};

const player = new StudioPlayer({
  onChange() {
    // Someone who listens does not wait for the settings to rest.
    if (player.playing && state.live.timer) scheduleLive();
    renderTransport();
    strips.sync();
    transcript.follow();
    persist();
  },
  onTime() {
    renderTime();
    strips.moveHeads();
    transcript.follow();
  },
});
const strips = new Strips(player);
const transcript = new Transcript(player, (result) => {
  if (state.result) count('podcare_transcript', { action: state.result.action, result });
});
const heardDemo = new Set();
player.matchLoudness = saved?.loudnessMatch ?? true;
player.loop = saved?.loop ?? false;

/** What the audio depends on: everything but the file format, which is applied on export. */
function settingsKey(config) {
  const plain = clonePlainConfig(config);
  delete plain.outFormat;
  return JSON.stringify(plain);
}

function isStale() {
  return Boolean(state.result)
    && (state.result.tracksVersion !== state.tracksVersion || state.result.settings !== settingsKey(state.config));
}

function persist() {
  saveStudioState({
    mode: state.mode,
    activePresetId: state.presetId,
    config: state.config,
    loudnessMatch: player.matchLoudness,
    loop: player.loop,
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
  if (!state.tracks.length && state.result) clearEpisode();
  if (state.tracks.length && player.active?.startsWith('demo-')) {
    // The opening disappears once there is something to work on.
    player.pause();
    player.active = null;
    player.position = 0;
  }
  resetLive();
  renderTracks();
  renderBookends();
  renderWizard();
  renderTransport();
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

function triggerDownload(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = el('a', { href: url, download: filename, 'data-analytics-ignore': true });
  // Keep the private download name out of document-level click handlers.
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function baseName() {
  const clean = (state.tracks[0]?.name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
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
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const audio = await ctx.decodeAudioData(buffer);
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
  $('decode-status').textContent = text;
  $('decode-status').hidden = !text;
  $('dropzone').setAttribute('aria-busy', String(state.reading));
  for (const control of $('wizard-step-1').querySelectorAll('button:not(.strip-play), input, select')) {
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

async function addFiles(files) {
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
    // A real episode always replaces the sample. Wait for a successful decode first so that
    // trying an unsupported format can't discard an existing session.
    if (state.tracks.some(t => t.sample)) {
      clearEpisode();
      state.tracks = [];
    }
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

async function loadSample() {
  if (state.reading || state.tracks.length) return;
  showError('');
  setReading(t('Opening the sample recording…'));
  try {
    const sample = await Promise.all([
      fetchAudio('./sample/host-mic.flac', 'Host microphone'),
      fetchAudio('./sample/guest-mic.flac', 'Guest microphone'),
    ]);
    sample.forEach((track) => addTrack({ ...track, sample: true }));
    setReading('');
    recordingsChanged();
    count('podcare_start', { action: 'sample' });
    focusRecordings();
  } catch (err) {
    setReading('');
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
  const [track] = state.tracks.splice(index, 1);
  state.tracks.splice(index + delta, 0, track);
  recordingsChanged();
  const actions = $('track-list').children[index + delta].querySelectorAll('.strip-actions button');
  const moved = actions[delta > 0 ? 1 : 0];
  (moved.disabled ? actions[delta > 0 ? 0 : 1] : moved).focus();
}

function renderTracks() {
  const { tracks } = state;
  const ids = new Set(tracks.map((t) => t.id));
  player.remove((key) => key.startsWith('track-') && !ids.has(key));
  for (const key of [...strips.strips.keys()]) if (key.startsWith('track-')) strips.unmount(key);

  if (!player.active && tracks.length) player.active = tracks[0].id;
  const sample = tracks.some(t => t.sample);
  $('track-section').hidden = !tracks.length;
  $('load-sample').hidden = Boolean(tracks.length);
  $('step1-heading').textContent = t(sample ? 'Sample recording' : tracks.length ? 'Your recordings' : 'Add your recordings');
  $('track-count').textContent = t(`${tracks.length} ${tracks.length === 1 ? 'file' : 'files'} · ${formatTime(Math.max(...tracks.map(({ audio, sr }) => audio.length / sr), 0))}`);
  $('browse-tracks').textContent = t(sample ? 'Use my own audio' : tracks.length ? 'Add more files' : 'Choose files');
  $('browse-tracks').classList.toggle('btn-quiet', Boolean(tracks.length));
  $('drop-hint').textContent = t(sample ? 'Adding your own files will replace these sample tracks.' : tracks.length ? 'Add another microphone from this conversation.' : 'One mixed episode or a file for each microphone.');
  $('track-list').replaceChildren(...tracks.map(() => el('li')));
  const longest = () => Math.max(...state.tracks.map((t) => t.audio.length / t.sr));

  tracks.forEach((track, i) => {
    if (!player.has(track.id)) {
      player.add(track.id, { audio: track.audio, sr: track.sr, label: track.name, detail: 'Recording, as it came in', inks: BEFORE, group: 'episode' });
    }
    strips.mount($('track-list').children[i], {
      key: track.id,
      label: track.name,
      note: channelNote(track),
      inks: BEFORE,
      span: longest,
      actions: () => [
        tracks.length > 1 ? button('Up', () => moveTrack(i, -1), { disabled: i === 0, dataset: { analyticsCta: 'track-up' }, 'aria-label': t('Move {name} up', { name: t(track.name) }) }) : '',
        tracks.length > 1 ? button('Down', () => moveTrack(i, 1), { disabled: i === tracks.length - 1, dataset: { analyticsCta: 'track-down' }, 'aria-label': t('Move {name} down', { name: t(track.name) }) }) : '',
        button('Remove', () => {
          state.tracks.splice(i, 1);
          recordingsChanged();
          ($('track-list').children[Math.min(i, state.tracks.length - 1)]?.querySelector('.strip-actions button:last-child') || $('browse-tracks')).focus();
        }, { dataset: { analyticsCta: 'track-remove' }, 'aria-label': t('Remove {name}', { name: t(track.name) }) }),
      ],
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
        player.add(kind, { audio: clip.audio, sr: clip.sr, label: clip.name, detail: 'Joined on as it is', inks: AFTER });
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
  // A built-in sound leaves the chosen delivery rate and video timing alone.
  const { outFormat, nocut, outSr } = state.config;
  return { ...preset.config, outFormat, ...(preset.factory ? { nocut, outSr } : {}) };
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
  const quick = $('quick-preset');
  quick.replaceChildren(...Array.from(select.children, o => o.cloneNode(true)));
  quick.value = select.value;
  $('quick-nocut').checked = state.config.nocut;
}

function usePreset(preset) {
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
  if (!c.s) {
    notes.push('Cleanup and pause cuts off');
    if (on('align') && state.tracks.length > 1) notes.push('Mic alignment on');
    if (c.master) notes.push(`${decimal(c.lufs, 0)} LUFS target`);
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
  $('export-format').value = config.outFormat;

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

function renderRack(focused = document.activeElement?.dataset?.focus) {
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
    row.addEventListener('dragend', () => { dragged = null; });
    row.addEventListener('dragover', (e) => {
      if (dragged?.zone !== zone) return;
      e.preventDefault();
      row.classList.add('is-target');
    });
    row.addEventListener('dragleave', () => row.classList.remove('is-target'));
    row.addEventListener('drop', (e) => {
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
      el('h2', {}, t(meta.name)),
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
    const value = isSetting ? config[p.key] : p.autoFn(normalizeConfig(config));

    const set = (next) => {
      if (isSetting) {
        config[p.key] = next;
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
        const typed = number.value === '' ? shown : Number(number.value);
        set(Math.max(p.min, Math.min(max, typed)));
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
function busiestPassage() {
  const hop = 0.5;
  const span = LIVE_S / hop;
  const levels = state.tracks.map(({ audio, sr }) => {
    const size = Math.round(hop * sr);
    const blocks = Array.from({ length: Math.floor(audio.length / size) }, (_, b) => {
      let sum = 0;
      for (let i = b * size; i < (b + 1) * size; i++) sum += audio[i] * audio[i];
      return Math.sqrt(sum / size);
    });
    const loudest = blocks.reduce((a, b) => Math.max(a, b), 1e-6);
    return blocks.map((v) => v / loudest);
  });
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
  if (!state.tracks.length) return;
  const last = Math.max(...state.tracks.map((t) => t.audio.length / t.sr)) - LIVE_S;
  live.start = last > 0 ? busiestPassage() : 0;
  $('live-range').max = Math.max(0, last);
  $('live-range').value = live.start;
  $('live-start').textContent = formatTime(live.start);
  const prepare = (key) => () => new Promise((resolve) => {
    live.waiting.push({ key, resolve });
    runLive();
  });
  strips.mount($('live-before'), { key: 'live-before', label: 'Before', note: 'As it came in', inks: BEFORE, shared: true, prepare: prepare('live-before') });
  strips.mount($('live-after'), { key: 'live-after', label: 'After', note: 'Your settings', inks: AFTER, shared: true, prepare: prepare('live-after') });
  for (const id of ['live-before', 'live-after']) $(id).classList.add('is-empty');
}

/** Lets go of a run in progress. Whoever waits for its sound stops waiting. */
function stopLive() {
  const { live } = state;
  clearTimeout(live.timer);
  live.timer = null;
  if (live.jobId) live.settings = null;
  live.jobId = null;
  for (const { resolve } of live.waiting.splice(0)) resolve();
  if (strips.strips.has('live-after')) showLiveUpdating(false);
}

function showLiveUpdating(on) {
  $('live-after').classList.toggle('is-updating', on);
  strips.setNote('live-after', on ? 'Updating' : 'Your settings');
  renderTransport();
}

function liveRequest() {
  // The pauses stay, so that both sounds share one clock.
  const config = { ...clonePlainConfig(state.config), tighten: false };
  const passage = `${state.tracksVersion}:${state.live.start}`;
  return { config, passage, settings: `${passage}:${settingsKey(config)}` };
}

/** Makes the preview again once the settings rest. The worker keeps the sound after each step,
 * so only the first changed step and those after it run again. */
function scheduleLive() {
  const { live } = state;
  if (state.step !== 2 || state.job) return;
  if (liveRequest().settings === live.settings) return;
  clearTimeout(live.timer);
  if (live.jobId) getWorker().postMessage({ type: 'stopLive' });
  live.jobId = null;
  live.settings = null;
  showLiveUpdating(true);
  live.timer = setTimeout(runLive, player.playing || live.waiting.length ? 120 : LIVE_WAIT_MS);
}

function runLive() {
  const { live } = state;
  clearTimeout(live.timer);
  live.timer = null;
  const { config, passage, settings } = liveRequest();
  if (settings === live.settings) return;
  live.settings = settings;
  live.passage = passage;
  live.jobId = `live-${++state.jobSeq}`;
  showLiveUpdating(true);
  try {
    getWorker().postMessage({
      type: 'live',
      jobId: live.jobId,
      passage,
      config,
      tracks: state.tracks.map(({ name, audio, sr, lowRateMp3 }) => ({
        name, sr, lowRateMp3, audio: audio.slice(Math.round(live.start * sr), Math.round((live.start + LIVE_S) * sr)),
      })),
    });
  } catch {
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
  $(key).classList.remove('is-empty');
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
    label: key === 'live-after' ? 'After' : 'Before',
    detail: `Five seconds from ${formatTime(live.start)}, ${key === 'live-after' ? 'with your settings' : 'as they came in'}`,
    inks: key === 'live-after' ? AFTER : BEFORE,
    group: 'live',
    matchTo: 'live-after',
    loops: true,
  });
  strips.refresh(key);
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
  if (!tracks.length) return;
  const length = formatTime(Math.max(...tracks.map((t) => t.audio.length / t.sr)));
  const soundS = tracks.reduce((sum, t) => sum + t.audio.length / t.sr, 0);
  const files = t(tracks.length === 1 ? 'One recording' : `${tracks.length} recordings`);
  const steps = DEFAULT_STAGE_ORDER.filter((id) => isStageOn(id, config)).length;
  const loudness = t(config.master ? `${decimal(config.lufs, 0)} LUFS target` : 'No final loudness adjustment');
  const timing = t(config.nocut ? 'Keep exact timing' : isStageOn('tighten', config) ? 'Shorten long pauses' : 'Keep pauses');
  $('track-hint').textContent = t(tracks.length > 1
    ? (config.align && !config.nocut ? 'The first mic is the timing reference. Podcare checks the other mics for a matching signal.' : 'The tracks will be mixed together from the start, without shifting them.')
    : 'Your original stays unchanged. Download the cleaned version as a new mono file.');
  $('process-summary').textContent = `${files} · ${length} · ${t(`${steps} steps at ${Math.round(config.strength * 100)}% strength`)} · ${loudness} · ${timing}`;
  if (soundS > 5400) $('process-summary').append(` — ${t('For a long episode, close other tabs to free up memory.')}`);
}

function getWorker() {
  if (state.worker) return state.worker;
  const worker = new Worker(new URL('./dsp/worker.js', import.meta.url), { type: 'module' });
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
function dropWorker(reason, outcome = 'error') {
  state.worker?.terminate();
  state.worker = null;
  for (const { reject } of state.encodeWaiting.values()) reject(new Error(t(reason)));
  state.encodeWaiting.clear();
  stopLive();
  if (state.job) finishJob(outcome);
}

function finishJob(result) {
  const { action, method, startedAt, timer } = state.job;
  clearInterval(timer);
  state.job = null;
  count('podcare_cleanup', { action, method, result, duration_seconds: (performance.now() - startedAt) / 1000 });
  renderWizard();
}

function clearEpisode() {
  transcript.drop();
  for (const key of [...strips.strips.keys()]) if (/^(original|final|stage:)/.test(key)) strips.unmount(key);
  player.remove((key) => /^(original|final|stage:|removed:)/.test(key));
  player.setTimeMap({ cuts: [], introS: 0 });
  state.result = null;
  state.encodes.clear();
  $('ledger').hidden = true;
  settlePlayer();
}

function startJob(method = 'guided') {
  if (!state.tracks.length || state.job || state.reading) return;
  showError('');
  if (player.active?.startsWith('live-')) player.pause();
  clearEpisode();
  stopLive();
  const config = clonePlainConfig(state.config);
  const order = config.stageOrder.filter((id) => isStageOn(id, config));
  const job = {
    id: `job-${++state.jobSeq}`,
    action: recordingType(),
    method,
    startedAt: performance.now(),
    settings: settingsKey(config),
    tracksVersion: state.tracksVersion,
    stages: order,
    percent: 0,
    done: [],
    cut: false,
  };
  state.job = job;
  count('podcare_cleanup_start', { action: job.action, method });
  const showElapsed = () => {
    $('progress-meta').textContent = t(`${job.percent}% · ${formatTime((performance.now() - job.startedAt) / 1000)} elapsed`);
  };
  job.timer = setInterval(showElapsed, 500);
  $('progress-stage').textContent = t('Starting');
  $('progress-fill').style.width = '0%';
  $('progress-bar').setAttribute('aria-valuenow', '0');
  showElapsed();
  renderLedger(job);
  renderWizard();
  $('cancel-btn').focus({ preventScroll: true });

  const clip = (c) => c && { name: c.name, audio: c.audio, sr: c.sr, lowRateMp3: c.lowRateMp3 };
  try {
    getWorker().postMessage({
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
  if (!state.job) return;
  dropWorker('Cancelled', 'cancelled');
  clearEpisode();
  renderWizard();
  $('process-btn').focus();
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
    $('progress-meta').textContent = t(`${job.percent}% · ${formatTime((performance.now() - job.startedAt) / 1000)} elapsed`);
    $('progress-fill').style.width = `${job.percent}%`;
    $('progress-bar').setAttribute('aria-valuenow', String(job.percent));
    $('progress-stage').textContent = t(msg.statusText || STAGES.get(msg.stageId).name);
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
  $('ledger-slot-3').append($('ledger'));
  job.long = Math.max(...state.tracks.map((t) => t.audio.length / t.sr)) > PREVIEW_S;
  renderLedgerNote(job);
  $('ledger-list').replaceChildren(...['original', ...job.stages].map((id, i) => el(
    'li',
    { className: 'strip is-pending', dataset: { stage: id } },
    el('span', { className: 'strip-play' }),
    el('div', { className: 'strip-text' }, el(
      'span', { className: 'strip-name' }, i ? el('span', { className: 'num strip-num' }, String(i)) : null, i ? ` ${t(STAGES.get(id).name)}` : t('Before'),
    )),
  )));
  layOutLedger();
}

function renderLedgerNote({ long, stages }) {
  $('ledger-note').textContent = [
    '“Hear diff” plays only what a step changed.',
    long && `Step previews cover the first ${PREVIEW_S} seconds.`,
    state.result && `Step ${stages.length} is After, in the player.`,
  ].filter(Boolean).map((text) => t(text)).join(' ');
}

/** Two columns, read downwards. */
function layOutLedger() {
  $('ledger-list').style.setProperty('--rows', Math.ceil($('ledger-list').children.length / 2));
}

function ledgerRow(id) {
  return $('ledger-list').querySelector(`[data-stage="${id}"]`);
}

/** The inks of Before for the first step, of After for the last, and mixed in between. */
function inksAt(position) {
  return BEFORE.map((ink, i) => ink.map((c, j) => Math.round(c + (AFTER[i][j] - c) * position)));
}

function addPreview(job, { stageId, audio, sr }) {
  const original = stageId === 'original';
  const key = original ? 'original' : `stage:${stageId}`;
  // Taken now, because the finished result replaces the sound of the first preview.
  const before = player.sources.get(job.done.at(-1))?.audio;
  job.done.push(key);
  const name = original ? 'Before' : STAGES.get(stageId).name;
  const number = job.stages.indexOf(stageId) + 1;
  const place = `Step ${number} of ${job.stages.length}`;
  const inks = inksAt(number / job.stages.length);
  player.add(key, {
    audio,
    sr,
    label: name,
    detail: original ? 'All recordings, as they came in' : place,
    inks,
    group: 'episode',
    timeline: job.cut ? 'cut' : job.aligned ? 'aligned' : 'raw',
    matchTo: 'final',
  });

  const actions = () => {
    if (!REMOVES.has(stageId)) return [];
    const removedKey = `removed:${stageId}`;
    return [button('Hear diff', () => {
      if (!player.has(removedKey)) {
        const removed = Int16Array.from(audio, (v, i) => Math.max(-32767, Math.min(32767, before[i] - v)));
        player.add(removedKey, {
          audio: removed, sr, label: name, detail: `Step ${number}: only the difference`, inks: BEFORE, group: 'episode', timeline: player.sources.get(key).timeline, matchTo: 'final', levelOf: key,
        });
      }
      player.toggle(removedKey);
    }, { className: 'btn-text diff', dataset: { plays: removedKey, analyticsCta: `diff-${stageId}` }, 'aria-label': t('Hear diff of “{name}”', { name: t(name) }) })];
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
// Step 4: result
// ---------------------------------------------------------------------------
function showResult(msg, job) {
  transcript.setSource(job.action === 'sample');
  state.result = {
    ...msg, job, settings: job.settings, tracksVersion: job.tracksVersion, name: baseName(), downloads: {},
    action: job.action, method: job.method,
  };
  player.setTimeMap(msg.timeline);
  const { outputAudio, rawMixAudio, outputSr, inputDurationS, outputDurationS } = msg;

  // The full-length versions replace the previews of the first and the last step.
  strips.unmount('original');
  ledgerRow('original').remove();
  ledgerRow('master').remove();
  renderLedgerNote(job);
  layOutLedger();
  player.add('final', { audio: outputAudio, sr: outputSr, label: 'After', detail: 'The finished version', inks: AFTER, group: 'episode', timeline: 'final', matchTo: 'final', meter: msg.qc });
  player.add('original', { audio: rawMixAudio, sr: outputSr, label: 'Before', detail: 'All recordings, as they came in', inks: BEFORE, group: 'episode', matchTo: 'final', meter: msg.originalMeter });
  const span = () => Math.max(...['original', 'final'].map((key) => player.toShared(key, player.duration(key))));
  strips.mount($('result-original'), { key: 'original', label: 'Before', note: formatTime(inputDurationS), inks: BEFORE, span, shared: true });
  strips.mount($('result-final'), { key: 'final', label: 'After', note: formatTime(outputDurationS), inks: AFTER, span, shared: true });

  renderQc(msg);
  $('toggle-waveform').setAttribute('aria-pressed', 'false');
  renderFormat();
  $('export-status').textContent = '';
  $('ledger-slot-4').append($('ledger'));
  goToStep(4);
  // Fonts, layout and the two canvases are ready only now that the step is on screen.
  strips.redraw();
  player.onChange();
}

function renderQc(msg) {
  const { outputDurationS, timeline: { cuts } } = msg;
  const format = $('export-format').value;
  const download = msg.downloads?.[format];
  const qc = download?.qc || msg.qc;
  const savedS = cuts.reduce((sum, cut) => sum + cut.shift, 0);
  const mastered = JSON.parse(state.result.settings).master;
  const rows = [
    ['Loudness', `${decimal(qc.lufsDualMono)} LUFS`, mastered ? `target ${decimal(qc.targetLufs)}` : 'no final target'],
    ['Highest peak', `${decimal(qc.truePeakDb)} dBTP`, mastered ? `limit ${decimal(qc.targetTruePeakDb)}` : ''],
    ['Length', formatTime(outputDurationS), cuts.length ? `${savedS.toFixed(1)} s shorter` : ''],
  ];
  const type = format.split('_')[0].replace(/\d+$/, '').toUpperCase();
  $('qc-heading').textContent = t(qc.ok ? (download ? '{type} checks passed' : 'Checks passed') : 'Check before publishing', { type });
  $('qc-heading').classList.toggle('is-ok', qc.ok);
  $('qc-list').replaceChildren(...rows.map(([name, value, note]) =>
    el('div', {}, el('dt', {}, t(name)), el('dd', { className: 'num' }, value, note ? el('small', {}, ` ${t(note)}`) : null))));
  const warnings = new Set([...msg.qc.warnings, ...qc.warnings]);
  const protectedTracks = new Set();
  for (const stage of msg.stageLogs) {
    for (const [name, m] of Object.entries(stage.metrics || {})) if (m?.protected) protectedTracks.add(name);
  }
  $('qc-protection').hidden = !protectedTracks.size;
  $('qc-protection').textContent = t(protectedTracks.size === 1
    ? 'One recording sounded clear. Podcare skipped unnecessary voice effects.'
    : `${protectedTracks.size} recordings sounded clear. Podcare skipped unnecessary voice effects.`);
  $('qc-warnings').replaceChildren(...Array.from(warnings, (w) => el('li', {}, t(w))));
}

function renderFormat() {
  const { outputDurationS, outputSr } = state.result;
  const format = $('export-format').value;
  const mp3 = format.startsWith('mp3_');
  const wave = format.startsWith('wav');
  const rate = mp3 ? Number(format.slice(4)) * 1000 : wave ? Number(format.slice(3)) * outputSr : 0;
  const mb = outputDurationS * rate / 8e6;
  const help = {
    mp3_160: 'Small file for sharing',
    mp3_320: 'High bitrate for publishing',
    wav16: 'Uncompressed audio for most players',
    wav24: 'Extra precision for editing',
    wav32: 'Floating point for further mixing',
    flac16: 'Lossless compression · Size depends on the audio',
  };
  $('format-help').textContent = t(help[format]) + (rate ? ` · ${t(mb < 0.1 ? 'Under 0.1' : `About ${mb.toFixed(1)}`)}\u00a0MB` : '');
  if (mp3 && JSON.parse(state.result.settings).nocut) {
    $('format-help').textContent += ` · ${t('For exact video sync in every editor, choose WAV or FLAC.')}`;
  }
}

/** Encodes the result once per format. */
function encode(format) {
  if (!state.encodes.has(format)) {
    const { result } = state;
    const jobId = `encode-${++state.jobSeq}`;
    const promise = new Promise((resolve, reject) => {
      state.encodeWaiting.set(jobId, { resolve, reject });
      getWorker().postMessage({
        type: 'encode', jobId, audio: result.outputAudio, sr: result.outputSr, outFormat: format, config: JSON.parse(result.settings),
      });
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

async function downloadResult() {
  const { result } = state;
  const format = FORMATS.find((f) => f.value === $('export-format').value);
  $('download-audio').disabled = $('export-format').disabled = true;
  $('export-status').textContent = t('Preparing and checking {type}…', { type: format.ext.toUpperCase() });
  try {
    const { bytes, mimeType, effectiveSr, qc } = await encode(format.value);
    if (result !== state.result) return;
    result.downloads[format.value] = { sampleRate: effectiveSr, sizeBytes: bytes.byteLength, qc };
    renderQc(result);
    const filename = `${result.name}${format.tag}.${format.ext}`;
    triggerDownload(bytes, filename, mimeType);
    count('podcare_download', { action: result.action, method: result.method, file_extension: format.ext });
    $('export-status').textContent = `${t('Download started')} · ${filename} · ${decimal(bytes.byteLength / 1e6)} MB · ${localNumber(String(effectiveSr / 1000))} kHz`;
  } catch (err) {
    if (result === state.result) {
      count('podcare_export_error', { action: result.action, method: result.method, file_extension: format.ext });
      $('export-status').textContent = '';
      showError(`${t('The file could not be made.')} ${err.message}`);
    }
  } finally {
    $('download-audio').disabled = $('export-format').disabled = false;
  }
}

function downloadReport() {
  const { outputSr, inputDurationS, outputDurationS, totalTimeMs, qc, stageLogs, downloads } = state.result;
  triggerDownload(
    JSON.stringify({ app: 'Podcare', generatedAt: new Date().toISOString(), outputSr, inputDurationS, outputDurationS, totalTimeMs, qc, stageLogs, downloads }, null, 2),
    `${state.result.name}-report.json`,
    'application/json',
  );
}

// ---------------------------------------------------------------------------
// Transport and steps
// ---------------------------------------------------------------------------
const PAIRS = {
  demo: ['demo-before', 'demo-after'],
  live: ['live-before', 'live-after'],
  result: ['original', 'final'],
};

/** The two versions that the open step compares. */
function openPair() {
  if (state.step === 2) return 'live';
  if (state.step > 2 && state.result) return 'result';
  return state.tracks.length ? null : 'demo';
}

/** Unless something plays, the player turns to what the open step is about. */
function settlePlayer() {
  const pair = PAIRS[openPair()];
  if (player.playing || pair?.includes(player.active)) return;
  const key = pair ? pair[1] : state.tracks[0].id;
  player.position = player.timeOn(key) ?? 0;
  player.active = player.has(key) ? key : null;
}

/** The sample and the preview are loaded by their first play. */
function playPause() {
  if (player.active) player.toggle();
  else strips.go(PAIRS[openPair()][1]);
}

let drawnNow = null;

/** The active sound's own print, so that the player shows what plays and where in it. */
function drawNow() {
  const print = strips.printOf(player.active);
  if (print === drawnNow) return;
  drawnNow = print;
  drawPrint($('now-paper').firstChild, print, player.sources.get(player.active).inks);
}

/** Takes the page to the strip of the active sound. */
function showActive() {
  const key = player.sources.get(player.active).levelOf;
  const section = strips.strips.get(key)?.host.closest('section[id^="wizard-step"]');
  if (section) goToStep(Number(section.id.at(-1)));
  strips.strips.get(key)?.host.scrollIntoView({ block: 'center' });
}

function renderTime() {
  const at = player.duration() ? (player.time() / player.duration()) * 100 : 0;
  $('now-paper').lastChild.style.left = `${at}%`;
  $('now-paper').setAttribute('aria-valuemax', String(Math.round(player.duration())));
  $('now-paper').setAttribute('aria-valuenow', String(Math.round(player.time())));
  $('now-paper').setAttribute('aria-valuetext', t(`${formatTime(player.time())} of ${formatTime(player.duration())}`));
  $('time-current').textContent = formatTime(player.time());
  $('time-total').textContent = formatTime(player.duration());
}

function renderTransport() {
  const open = openPair();
  const pair = PAIRS[open] || [];
  for (const name of Object.keys(PAIRS)) $(`pair-${name}`).hidden = name !== open;
  for (const key of pair) strips.strips.get(key)?.host.classList.toggle('is-picked', key === (player.active || pair[1]));
  const source = player.sources.get(player.active);
  $('transport').hidden = !source && !open;
  $('live-place').hidden = open !== 'live' || !Number($('live-range').max);
  $('transport-loop').hidden = open === 'live';
  $('loudness-match').hidden = !open && !source?.matchTo;
  $('toggle-waveform').hidden = open !== 'result';
  $('now-row').hidden = !source || pair.includes(player.active);
  $('now-time').style.visibility = source ? '' : 'hidden';
  $('transport-loop').setAttribute('aria-pressed', String(player.loop));
  $('loudness-match').setAttribute('aria-pressed', String(player.matchLoudness));
  $('transport-play').setAttribute('aria-label', t(player.playing ? 'Pause' : 'Play'));
  $('transport').classList.toggle('is-playing', player.playing);
  if (player.playing && source.group === 'demo' && !heardDemo.has(player.active)) {
    heardDemo.add(player.active);
    count('podcare_demo', { action: 'sample', method: player.active === 'demo-before' ? 'before' : 'after' });
  }
  for (const node of document.querySelectorAll('[data-plays]')) {
    node.classList.toggle('is-on', player.playing && node.dataset.plays === player.active);
  }
  if (!source) return;
  $('now-label').textContent = t(source.label);
  $('now-detail').textContent = t(state.live.jobId && player.active === 'live-after' ? 'Updating to your latest change' : source.detail);
  drawNow();
  renderTime();
}

const STEP_NAMES = ['Recordings', 'Settings', 'Cleanup', 'Download'];

function canOpen(step) {
  if (state.reading) return step === 1;
  if (state.job) return step === 3;
  if (step === 2 || step === 3) return state.tracks.length > 0;
  if (step === 4) return Boolean(state.result);
  return true;
}

function renderWizard() {
  const { step } = state;
  const busy = Boolean(state.job);
  const stale = isStale();

  for (let n = 1; n <= 4; n++) {
    $(`wizard-step-${n}`).hidden = n !== step;
    const tab = $(`step-tab-${n}`);
    tab.classList.toggle('is-done', n < step);
    tab.disabled = n !== step && !canOpen(n);
    if (n === step) tab.setAttribute('aria-current', 'step');
    else tab.removeAttribute('aria-current');
  }
  $('intro').hidden = step !== 1 || state.tracks.length > 0;
  $('studio-title').hidden = !$('intro').hidden;

  $('step3-heading').textContent = t(busy ? 'Cleaning up your audio' : state.result ? 'Review your settings' : 'Ready to clean up');
  $('process-btn').hidden = busy;
  $('process-btn').disabled = !state.tracks.length;
  $('process-btn').textContent = t(stale ? 'Apply changes' : state.result ? 'Clean up again' : 'Clean up audio');
  $('cancel-btn').hidden = !busy;
  $('progress-box').hidden = !busy;
  $('stale-result-banner').hidden = !stale;
  renderSummary();

  // Highlight the next action, including cleanup and download on their own steps.
  const last = step === 4 || (step === 3 && (!state.result || stale));
  $('process-btn').className = `btn ${last ? 'btn-go' : 'btn-quiet'}`;
  const head = $(`wizard-step-${step}`).querySelector('.step-head');
  // Keep the support link beside the download without showing a second yellow button.
  const support = $(step === 4 ? 'export-actions' : 'privacy-bar');
  if ($('coffee').parentNode !== support) {
    if (step === 4) $('download-audio').after($('coffee'));
    else support.append($('coffee'));
    $('coffee').dataset.analyticsCta = step === 4 ? 'download_buy_me_a_coffee' : 'player_buy_me_a_coffee';
  }
  const before = last ? head.firstElementChild : head.lastElementChild;
  // Moving it for nothing would take the keyboard focus away.
  if (before !== $('step-nav') && before.nextElementSibling !== $('step-nav')) before.after($('step-nav'));
  $('step-nav').hidden = busy || (step === 1 && !state.tracks.length);
  $('wizard-back').hidden = step === 1;
  $('wizard-next').hidden = last || !state.tracks.length;
  $('wizard-next-name').textContent = step < 4 ? t(STEP_NAMES[step]) : '';
  $('wizard-next').disabled = $('quick-start').disabled = state.reading;
  $('quick-start').textContent = t(state.result ? (stale ? 'Apply changes' : 'View result') : 'Clean up now');
}

function goToStep(step) {
  if (!canOpen(step) || step === state.step) return;
  if (state.step === 2) {
    stopLive();
    if (player.active?.startsWith('live-')) player.pause();
  }
  state.step = step;
  settlePlayer();
  if (step === 3) $('ledger-slot-3').append($('ledger'));
  if (step === 4) $('ledger-slot-4').append($('ledger'));
  if (step === 2) {
    renderSettings();
    scheduleLive();
  }
  renderWizard();
  renderTransport();
  strips.sync();
  $('wizard-announce').textContent = t(`Step ${step} of 4: {name}`, { name: t(STEP_NAMES[step - 1]) });
  ($('intro').hidden ? $(`step${step}-heading`) : $('intro-heading')).focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function startOver() {
  showError('');
  clearEpisode();
  state.tracks = [];
  state.intro = null;
  state.outro = null;
  $('bookends').open = false;
  $('preset-dialog').hidden = true;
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
    state[kind] = null;
    recordingsChanged();
  });
}

// Files can be dropped anywhere. Without this, a near miss makes the browser leave the page.
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('dropzone').classList.toggle('is-over', state.step === 1);
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('dropzone').classList.remove('is-over');
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('dropzone').classList.remove('is-over');
  if (state.job || state.reading) return;
  goToStep(1);
  addFiles([...e.dataTransfer.files]);
});

// Step 2
for (const id of ['quick-preset', 'preset-select']) $(id).addEventListener('change', (e) => {
  const preset = getAllPresets().find((p) => p.id === e.target.value);
  if (preset) usePreset(preset);
});
function openPresetDialog(mode, name) {
  $('preset-dialog').dataset.mode = mode;
  $('preset-dialog').hidden = false;
  $('preset-dialog-input').value = name;
  $('preset-dialog-input').select();
}
$('preset-save').addEventListener('click', () => openPresetDialog('save', ''));
$('preset-rename').addEventListener('click', () => openPresetDialog('rename', activePreset().name));
$('preset-dialog-cancel').addEventListener('click', () => { $('preset-dialog').hidden = true; });
$('preset-dialog').addEventListener('submit', (e) => {
  e.preventDefault();
  presetAction(() => {
    const name = $('preset-dialog-input').value;
    if (e.target.dataset.mode === 'rename') {
      const preset = renameUserPreset(state.presetId, name);
      e.target.hidden = true;
      return t('Renamed to “{name}”.', preset);
    }
    const preset = createUserPreset(name, state.config);
    state.presetId = preset.id;
    e.target.hidden = true;
    return t('Saved “{name}”.', preset);
  });
});
$('preset-update').addEventListener('click', () => presetAction(() => t('Saved “{name}”.', updateUserPreset(state.presetId, state.config))));
$('preset-delete').addEventListener('click', () => presetAction(() => {
  const { name } = activePreset();
  deleteUserPreset(state.presetId);
  usePreset(FACTORY_PRESETS[0]);
  return t('Deleted “{name}”.', { name });
}));
$('preset-export').addEventListener('click', () => {
  triggerDownload(exportPresetsJson(loadUserPresets()), 'podcare-presets.json', 'application/json');
});
$('preset-import-btn').addEventListener('click', () => $('preset-import-file').click());
$('preset-import-file').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  const text = await file.text();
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
document.querySelector('.mode-switch').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const other = $(state.mode === 'simple' ? 'mode-advanced' : 'mode-simple');
  other.click();
  other.focus();
});
$('live-range').addEventListener('input', (e) => {
  state.live.start = Number(e.target.value);
  $('live-start').textContent = formatTime(state.live.start);
  scheduleLive();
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
for (const id of ['quick-nocut', 'nocut']) $(id).addEventListener('change', (e) => {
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
// Steps 3 and 4
$('process-btn').addEventListener('click', () => startJob());
$('quick-start').addEventListener('click', () => {
  if (state.result && !isStale()) return goToStep(4);
  goToStep(3);
  startJob('quick');
});
$('cancel-btn').addEventListener('click', cancelJob);
$('reprocess-from-step4').addEventListener('click', () => {
  goToStep(3);
  startJob();
});
const fillFormats = () => $('export-format').replaceChildren(...FORMATS.map((f) => el('option', { value: f.value }, t(f.label))));
fillFormats();
$('export-format').addEventListener('change', (e) => {
  state.config.outFormat = e.target.value;
  $('export-status').textContent = '';
  renderFormat();
  renderQc(state.result);
  persist();
});
$('download-audio').addEventListener('click', downloadResult);
// The editor opts out of generic link tracking. Count only this fixed support link
// while it is in the editor. The site handles clicks in the player and footer.
function countSupport(event) {
  if (state.step !== 4 || (event.type === 'auxclick' && event.button !== 1)) return;
  count('outbound_click', {
    cta_id: 'download_buy_me_a_coffee', cta_location: 'wizard-step-4', section_id: 'wizard-step-4',
    action: 'open_support', link_domain: 'buymeacoffee.com', link_url: 'https://buymeacoffee.com/protocodus',
  });
}
/**
 * Counts every press and every changed setting under a fixed name. The label of a control can hold
 * a file name and its value can be private, so neither is sent.
 */
function countControl(control, action) {
  const { analyticsCta, focus, word } = control.dataset;
  const name = analyticsCta || control.id || focus || (word ? 'transcript-word' : `${control.name}-${control.value}`);
  const step = `wizard-step-${state.step}`;
  count('ui_action', {
    cta_id: `podcare_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    cta_location: control.closest('.deck') ? 'player' : control.closest('.site-header') ? 'header' : step,
    section_id: step,
    action,
  });
}
// Capture runs before the control's own handler, which can open another step or remove the control.
document.addEventListener('click', (event) => {
  const control = event.target.closest('button, [role="slider"], [data-word]');
  if (control) countControl(control, 'click');
}, true);
document.addEventListener('change', ({ target }) => {
  countControl(target, target.type === 'checkbox' ? (target.checked ? 'on' : 'off') : 'change');
}, true);
$('coffee').addEventListener('click', countSupport);
$('coffee').addEventListener('auxclick', countSupport);
$('download-qc').addEventListener('click', downloadReport);
// It opens at the end of the page, where the player would cover it.
$('transcript').addEventListener('toggle', (e) => {
  if (e.target.open) e.target.scrollIntoView({ block: 'start' });
});
$('toggle-waveform').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  for (const key of ['original', 'final']) strips.showWaveform(key, on);
});
for (const format of ['txt', 'srt']) {
  $(`transcript-${format}`).addEventListener('click', () => {
    triggerDownload(transcript.exportText(format), `${state.result.name}.${format}`, 'text/plain;charset=utf-8');
    count('podcare_transcript_export', { action: state.result.action, file_extension: format });
  });
}

// Transport
$('transport-play').addEventListener('click', playPause);
$('now').addEventListener('click', showActive);
scrub($('now-paper'), (x) => player.seek(x * player.duration()), (x) => player.seek(x * player.duration()));
$('now-paper').addEventListener('keydown', (e) => {
  const delta = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
  if (!delta && e.key !== 'Home' && e.key !== 'End') return;
  e.preventDefault();
  if (delta) player.skip(delta);
  else player.seek(e.key === 'Home' ? 0 : player.duration());
});
new ResizeObserver(() => {
  drawnNow = null;
  if (player.active) drawNow();
}).observe($('now-paper'));
$('transport-loop').addEventListener('click', () => player.setLoop(!player.loop));
$('loudness-match').addEventListener('click', () => player.setMatchLoudness(!player.matchLoudness));
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.code !== 'Space' || $('transport').hidden) return;
  if (e.target.closest('input, textarea, select, button, a, summary')) return;
  e.preventDefault();
  if (!e.repeat) playPause();
});

for (let n = 1; n <= 4; n++) $(`step-tab-${n}`).addEventListener('click', () => goToStep(n));
$('wizard-back').addEventListener('click', () => goToStep(state.step - 1));
$('wizard-next').addEventListener('click', () => goToStep(state.step + 1));
$('wizard-start-over').addEventListener('click', startOver);
window.addEventListener('beforeunload', (e) => {
  if (state.job) e.preventDefault();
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
        audio: clip.audio, sr: clip.sr, label: name === 'before' ? 'Sample, before' : 'Sample, after', detail: name === 'before' ? 'Two microphones, as they came in' : 'Cleaned up by Podcare', inks: name === 'before' ? BEFORE : AFTER, group: 'demo', matchTo: 'demo-after',
      });
    })).catch((err) => {
      loading = null;
      showError(err.message);
    });
    return loading;
  };
  for (const [name, label, note, inks] of [
    ['before', 'Before', 'Two microphones', BEFORE],
    ['after', 'After', 'Cleaned up', AFTER],
  ]) {
    const key = `demo-${name}`;
    strips.mount($(key), { key, label, note, inks, shared: true, prepare });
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
  return { ink: data.filter((_, i) => i % 4 === 0), cols: image.width, rows: image.height };
}

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------
function renderLanguage() {
  const format = $('export-format').value;
  fillFormats();
  $('export-format').value = format;
  renderPresets();
  renderSettings();
  renderTracks();
  renderBookends();
  strips.relabel();
  transcript.relabel();
  const job = state.job || state.result?.job;
  if (job) {
    renderLedgerNote(job);
    for (const row of $('ledger-list').querySelectorAll('.is-pending')) {
      row.querySelector('.strip-name').lastChild.data = ` ${t(STAGES.get(row.dataset.stage)?.name || 'Before')}`;
    }
  }
  if (state.result) {
    renderFormat();
    renderQc(state.result);
    $('export-status').textContent = '';
  }
  showError('');
  renderWizard();
  renderTransport();
}
for (const choice of document.querySelectorAll('.languages button')) choice.addEventListener('click', () => {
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
