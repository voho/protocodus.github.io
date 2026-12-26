// Podcare: free podcast cleanup in the browser. This file is the interface; the audio work is
// in dsp/, run by a web worker.
import { DEFAULT_CONFIG, DEFAULT_STAGE_ORDER, normalizeConfig, decodeWavFallback } from './dsp/core.js';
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

// Red ink is the recording as it came in, blue is the finished version.
const RED = [196, 30, 48];
const BLUE = [28, 62, 178];

const FORMATS = [
  { value: 'mp3_320', label: 'MP3, 320 kbps', ext: 'mp3', tag: '-320k' },
  { value: 'mp3_160', label: 'MP3, 160 kbps', ext: 'mp3', tag: '-160k' },
  { value: 'wav16', label: 'WAV, 16-bit', ext: 'wav', tag: '' },
  { value: 'wav24', label: 'WAV, 24-bit', ext: 'wav', tag: '' },
  { value: 'wav32', label: 'WAV, 32-bit float', ext: 'wav', tag: '' },
  { value: 'flac16', label: 'FLAC, 16-bit', ext: 'flac', tag: '' },
];

const GROUPS = [
  { key: 'restore', title: 'Repair damage', desc: 'Distortion, clicks, dropouts, desk thumps and mains hum.' },
  { key: 'denoise', title: 'Remove noise and echo', desc: 'Hiss, fans, traffic and the sound of the room.' },
  { key: 'polish', title: 'Polish the voice', desc: 'Popped Ps, harsh S, mouth clicks, breaths and tone.' },
  { key: 'pace', title: 'Tidy the timing', desc: 'Lines up the microphones and shortens long pauses.' },
  { key: 'master', title: 'Finish the loudness', desc: 'Evens out the voices and sets the loudness you pick below.' },
];

const DELIVERY = { podcast: -16, streaming: -14, broadcast: -23 };

// Steps where the difference between before and after is itself worth hearing.
const REMOVES = new Set([
  'repair', 'dethump', 'dehum', 'plosives', 'denoise', 'dereverb', 'declick', 'deess', 'resonance', 'breath',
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
  return el('button', { type: 'button', className: 'btn-text', onClick, ...props }, label);
}

function decimal(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits).replace('-', '−') : '−∞';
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
  intro: null,
  outro: null,
  openStages: new Set(),
  worker: null,
  jobSeq: 0,
  job: null, // { id, startedAt, settings, tracksVersion, stages, previews }
  result: null,
  encodes: new Map(), // format -> Promise of { bytes, mimeType, effectiveSr }
  encodeWaiting: new Map(), // job id -> { resolve, reject }
};

const player = new StudioPlayer({
  onChange() {
    renderTransport();
    strips.sync();
    persist();
  },
  onTime() {
    renderTime();
    strips.moveHeads();
  },
});
const strips = new Strips(player);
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
  persist();
  renderPresets();
  renderWizard();
}

function recordingsChanged() {
  state.tracksVersion++;
  if (state.tracks.length && player.active?.startsWith('demo-')) {
    // The opening disappears once there is something to work on.
    player.pause();
    player.active = null;
    player.position = 0;
  }
  renderTracks();
  renderBookends();
  renderWizard();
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
}

function triggerDownload(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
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
async function decode(buffer, name) {
  let decoded;
  try {
    // An offline context decodes at the 48 kHz the cleanup works in. A live one would use the
    // sound card's rate, which drops to 16 kHz while a Bluetooth headset has its mic on.
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const audio = await ctx.decodeAudioData(buffer.slice(0));
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const data = audio.getChannelData(c);
      for (let i = 0; i < mono.length; i++) mono[i] += data[i] / audio.numberOfChannels;
    }
    decoded = { audio: mono, sr: audio.sampleRate, channels: audio.numberOfChannels };
  } catch {
    // Some WAV variants (24-bit extensible, 64-bit float) are not read by every browser.
    try {
      const wav = decodeWavFallback(buffer);
      decoded = { audio: wav.samples, sr: wav.sampleRate, channels: wav.channels };
    } catch {
      throw new Error(`“${name}” could not be read. Try exporting it as WAV or MP3.`);
    }
  }
  if (!decoded.audio.length) throw new Error(`“${name}” has no sound in it.`);
  return { name, ...decoded };
}

function addTrack(track) {
  state.tracks.push({ id: `track-${++state.jobSeq}`, ...track });
}

function setReading(text) {
  $('decode-status').textContent = text;
  $('decode-status').hidden = !text;
}

async function addFiles(files) {
  showError('');
  const problems = [];
  const before = state.tracks.length;
  for (const [i, file] of files.entries()) {
    setReading(files.length > 1 ? `Reading ${i + 1} of ${files.length}: ${file.name}` : `Reading ${file.name}`);
    try {
      addTrack(await decode(await file.arrayBuffer(), file.name));
    } catch (err) {
      problems.push(err.message);
    }
  }
  setReading('');
  if (problems.length) showError(problems.join(' '));
  if (state.tracks.length > before) recordingsChanged();
}

async function fetchAudio(path, name) {
  const res = await fetch(new URL(path, import.meta.url));
  if (!res.ok) throw new Error(`The sample could not be loaded (${res.status}). Check your connection and try again.`);
  return decode(await res.arrayBuffer(), name);
}

async function loadSample() {
  showError('');
  $('load-sample').disabled = true;
  setReading('Loading the sample');
  try {
    const sample = await Promise.all([
      fetchAudio('./sample/host-mic.flac', 'Host microphone'),
      fetchAudio('./sample/guest-mic.flac', 'Guest microphone'),
    ]);
    state.tracks = [];
    sample.forEach(addTrack);
    recordingsChanged();
  } catch (err) {
    showError(err.message);
  }
  setReading('');
  $('load-sample').disabled = false;
}

async function setBookend(kind, file) {
  if (!file) return;
  showError('');
  try {
    state[kind] = await decode(await file.arrayBuffer(), file.name);
    recordingsChanged();
  } catch (err) {
    showError(err.message);
  }
}

// ---------------------------------------------------------------------------
// Step 1: recordings
// ---------------------------------------------------------------------------
function channelNote(track) {
  return `${formatTime(track.audio.length / track.sr)}, ${track.channels === 1 ? 'mono' : 'mixed to mono'}`;
}

function moveTrack(index, delta) {
  const [track] = state.tracks.splice(index, 1);
  state.tracks.splice(index + delta, 0, track);
  recordingsChanged();
}

function renderTracks() {
  const { tracks } = state;
  const ids = new Set(tracks.map((t) => t.id));
  player.remove((key) => key.startsWith('track-') && !ids.has(key));
  for (const key of [...strips.strips.keys()]) if (key.startsWith('track-')) strips.unmount(key);

  if (!player.active && tracks.length) player.active = tracks[0].id;
  $('track-section').hidden = !tracks.length;
  $('track-hint').hidden = tracks.length < 2;
  $('track-list').replaceChildren(...tracks.map(() => el('li')));
  const longest = () => Math.max(...state.tracks.map((t) => t.audio.length / t.sr));

  tracks.forEach((track, i) => {
    if (!player.has(track.id)) {
      player.add(track.id, { audio: track.audio, sr: track.sr, label: track.name, group: 'episode' });
    }
    strips.mount($('track-list').children[i], {
      key: track.id,
      label: track.name,
      note: channelNote(track),
      ink: RED,
      span: longest,
      actions: [
        tracks.length > 1 ? button('Up', () => moveTrack(i, -1), { disabled: i === 0, 'aria-label': `Move ${track.name} up` }) : '',
        tracks.length > 1 ? button('Down', () => moveTrack(i, 1), { disabled: i === tracks.length - 1, 'aria-label': `Move ${track.name} down` }) : '',
        button('Remove', () => {
          state.tracks.splice(i, 1);
          recordingsChanged();
        }, { 'aria-label': `Remove ${track.name}` }),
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
        player.add(kind, { audio: clip.audio, sr: clip.sr, label: clip.name });
        strips.mount(host, { key: kind, label: clip.name, note: channelNote(clip), ink: BLUE });
      }
    } else {
      strips.unmount(kind);
      player.remove((key) => key === kind);
      host.className = '';
      host.replaceChildren(el('span', { className: 'bookend-empty' }, kind === 'intro' ? 'Intro' : 'Outro'));
    }
  }
  $('bookends-status').textContent = count ? `${count} added` : 'Optional';
  $('bookends-nocut-note').hidden = !(state.config.nocut && count);
}

// ---------------------------------------------------------------------------
// Step 2: settings
// ---------------------------------------------------------------------------
function activePreset() {
  return getAllPresets().find((p) => p.id === state.presetId);
}

function isPresetEdited(preset) {
  return settingsKey(preset.config) !== settingsKey(state.config);
}

function renderPresets() {
  const own = loadUserPresets();
  const active = activePreset();
  const edited = active && isPresetEdited(active);
  const option = (p) => el('option', { value: p.id }, p.id === active?.id ? `${p.name}${edited ? ' (changed)' : ''}` : p.name);

  const select = $('preset-select');
  select.replaceChildren(
    ...(active ? [] : [el('option', { value: '' }, 'Your own settings')]),
    ...FACTORY_PRESETS.map(option),
    ...(own.length ? [el('optgroup', { label: 'Saved by you' }, ...own.map(option))] : []),
  );
  select.value = active?.id || '';
  $('preset-desc').textContent = active?.factory ? active.description : '';
  const isOwn = Boolean(active && !active.factory);
  $('preset-update').hidden = !(isOwn && edited);
  $('preset-rename').hidden = !isOwn;
  $('preset-delete').hidden = !isOwn;
  $('preset-export').hidden = !own.length;
}

function usePreset(preset) {
  const { outFormat } = state.config;
  state.presetId = preset.id;
  state.config = clonePlainConfig({ ...preset.config, outFormat: preset.config.outFormat || outFormat });
  configChanged();
  renderSettings();
}

/** Runs a preset action and reports a failure, such as blocked storage, in place. */
function presetAction(action) {
  try {
    showToast(action());
  } catch (err) {
    showToast(err.message, true);
  }
  renderPresets();
  persist();
}

function renderSettings() {
  const { config } = state;
  const pct = Math.round(config.strength * 100);
  $('strength').value = pct;
  $('strength').style.setProperty('--fill', `${pct}%`);
  $('strength-value').textContent = `${pct}%`;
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
    const on = keys.filter((key) => config[key]).length;
    const input = el('input', {
      type: 'checkbox',
      className: 'switch',
      id: `group-${group.key}`,
      checked: on > 0,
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
      el('strong', {}, group.title),
      ` ${group.desc}`,
      on > 0 && on < keys.length ? el('small', {}, ` ${on} of ${keys.length} steps on.`) : null,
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

function moveStage(zone, id, toIndex) {
  const order = splitOrder();
  const list = order[zone];
  const from = list.indexOf(id);
  if (from < 0 || toIndex < 0 || toIndex >= list.length || from === toIndex) return;
  list.splice(from, 1);
  list.splice(toIndex, 0, id);
  state.config.stageOrder = [...order.pre, 'mixdown', ...order.post, 'master'];
  configChanged();
  renderRack();
}

function renderRack() {
  const { config } = state;
  // Rows are rebuilt on every change, so hand the keyboard focus to the new copy.
  const focused = document.activeElement?.dataset?.focus;
  $('cfg-lufs').value = config.lufs;
  $('cfg-true-peak').value = config.truePeakDb;
  $('cfg-tp-margin').value = config.tpLimiterMarginDb;
  $('cfg-out-sr').value = config.outSr;

  const { pre, post } = splitOrder();
  let number = 0;
  const rows = (ids, zone) => ids.map((id, i) => renderStage(id, zone, i, ids.length, ++number));
  $('stage-rack').replaceChildren(
    el('p', { className: 'rack-zone' }, 'On each microphone'),
    ...rows(pre, 'pre'),
    el('p', { className: 'rack-zone' }, 'On the mix'),
    ...rows(['mixdown'], null),
    ...rows(post, 'post'),
    ...rows(['master'], null),
  );
  if (focused) $('stage-rack').querySelector(`[data-focus="${focused}"]`)?.focus();
}

let dragged = null; // { id, zone }

function renderStage(id, zone, index, count, number) {
  const { config } = state;
  const meta = STAGES.get(id);
  const locked = config.nocut && meta.timelineEdit;
  const on = id === 'mixdown' || (id === 'repair' ? config.declip || config.hpfHz > 0 : config[STAGE_KEY[id]]);
  const open = state.openStages.has(id);
  const own = Object.keys(config.stageOverrides[id] || {}).length;

  const row = el(
    'div',
    { className: 'stage-row' },
    zone ? el('span', { className: 'stage-grip', draggable: 'true', title: 'Drag to change the order', 'aria-hidden': 'true' }) : el('span'),
    el('input', {
      type: 'checkbox',
      checked: on && !locked,
      disabled: id === 'mixdown' || locked,
      'aria-label': meta.name,
      dataset: { focus: `${id}-on` },
      onChange: (e) => {
        config[STAGE_KEY[id]] = e.target.checked;
        if (id === 'repair') config.hpfHz = e.target.checked ? config.hpfHz || DEFAULT_CONFIG.hpfHz : 0;
        configChanged();
        renderRack();
      },
    }),
    el(
      'div',
      { className: 'stage-info' },
      el('span', { className: 'stage-num num' }, String(number)),
      el('strong', {}, meta.name),
      el('span', { className: 'stage-desc' }, locked ? 'Off, to keep the exact length' : meta.describe(normalizeConfig(config))),
      own ? el('span', { className: 'stage-own' }, 'Adjusted') : null,
    ),
    el(
      'div',
      { className: 'stage-controls' },
      zone ? button('Up', () => moveStage(zone, id, index - 1), { disabled: index === 0, 'aria-label': `Move “${meta.name}” up`, dataset: { focus: `${id}-up` } }) : null,
      zone ? button('Down', () => moveStage(zone, id, index + 1), { disabled: index === count - 1, 'aria-label': `Move “${meta.name}” down`, dataset: { focus: `${id}-down` } }) : null,
      button(open ? 'Close' : 'Adjust', () => {
        if (open) state.openStages.delete(id);
        else state.openStages.add(id);
        renderRack();
      }, { 'aria-expanded': String(open), 'aria-label': `${open ? 'Close' : 'Adjust'} “${meta.name}”`, dataset: { focus: `${id}-open` } }),
    ),
  );

  const card = el('div', { className: `stage${on && !locked ? '' : ' is-off'}`, dataset: { stageId: id } }, row, open ? renderParams(meta) : null);
  if (zone) {
    card.addEventListener('dragstart', (e) => {
      dragged = { id, zone };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setDragImage(row, 0, 0);
    });
    card.addEventListener('dragend', () => { dragged = null; });
    card.addEventListener('dragover', (e) => {
      if (dragged?.zone !== zone) return;
      e.preventDefault();
      card.classList.add('is-target');
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-target'));
    card.addEventListener('drop', (e) => {
      if (dragged?.zone !== zone) return;
      e.preventDefault();
      moveStage(zone, dragged.id, index);
    });
  }
  return card;
}

function renderParams(meta) {
  const { config } = state;
  const box = el('div', { className: 'stage-params' }, el('p', { className: 'hint' }, meta.description));
  if (!meta.params.length) return box;

  for (const p of meta.params) {
    // Either a setting of its own, or a value that follows the strength until someone sets it.
    const isSetting = p.target === 'config';
    const own = config.stageOverrides[meta.id]?.[p.key];
    const auto = isSetting ? DEFAULT_CONFIG[p.key] : p.autoFn(normalizeConfig({ ...config, stageOverrides: {} }));
    const value = isSetting ? config[p.key] : own ?? auto;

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
      control = el('select', { id, dataset: focus, onChange: (e) => { set(e.target.value); renderRack(); } },
        ...p.options.map((o) => el('option', { value: o.value, selected: o.value === value }, o.label)));
    } else {
      const shown = Number(value.toFixed(3));
      const range = el('input', { id, type: 'range', min: p.min, max: p.max, step: p.step, value: shown, dataset: focus });
      const number = el('input', { type: 'number', min: p.min, max: p.max, step: p.step, value: shown, 'aria-label': p.label, dataset: { focus: `${id}-number` } });
      range.addEventListener('input', () => { number.value = range.value; });
      range.addEventListener('change', () => { set(Number(range.value)); renderRack(); });
      number.addEventListener('change', () => {
        const typed = number.value === '' ? shown : Number(number.value);
        set(Math.max(p.min, Math.min(p.max, typed)));
        renderRack();
      });
      control = el('div', { className: 'param-range' }, range, number, el('span', { className: 'param-unit' }, p.unit));
    }
    const changed = isSetting ? value !== auto : own !== undefined;
    box.append(el(
      'div',
      { className: 'param' },
      el('label', { for: id }, p.label),
      control,
      changed ? button(isSetting ? 'Reset' : 'Automatic', () => { set(isSetting ? auto : undefined); renderRack(); }) : el('span'),
      el('p', { className: 'hint' }, p.hint),
    ));
  }
  return box;
}

// ---------------------------------------------------------------------------
// Step 3: cleanup
// ---------------------------------------------------------------------------
function renderSummary() {
  const { tracks, config } = state;
  if (!tracks.length) return;
  const length = formatTime(Math.max(...tracks.map((t) => t.audio.length / t.sr)));
  const files = tracks.length === 1 ? tracks[0].name : `${tracks.length} recordings`;
  const steps = DEFAULT_STAGE_ORDER.filter((id) => isStageOn(id, config)).length;
  const loudness = config.master ? `finished at ${decimal(config.lufs, 0)} LUFS` : 'with the loudness left as it is';
  $('process-summary').textContent = `${files}, ${length} long. ${steps} steps at ${Math.round(config.strength * 100)}% strength, ${loudness}. You can listen to each step as soon as it is done.`;
}

function getWorker() {
  if (state.worker) return state.worker;
  state.worker = new Worker(new URL('./dsp/worker.js', import.meta.url), { type: 'module' });
  state.worker.addEventListener('message', (e) => onWorkerMessage(e.data));
  state.worker.addEventListener('error', (e) => {
    dropWorker('The cleanup stopped unexpectedly.');
    showError(`The cleanup stopped unexpectedly${e.message ? `: ${e.message}` : ''}. If the recording is very long, your browser may have run out of memory.`);
  });
  return state.worker;
}

/** Ends the worker and everything waiting for it. The next job starts a fresh one. */
function dropWorker(reason) {
  state.worker?.terminate();
  state.worker = null;
  for (const { reject } of state.encodeWaiting.values()) reject(new Error(reason));
  state.encodeWaiting.clear();
  if (state.job) finishJob();
}

function finishJob() {
  clearInterval(state.job.timer);
  state.job = null;
  renderWizard();
}

function clearEpisode() {
  player.remove((key) => /^(original|final|stage:|removed:)/.test(key));
  for (const key of [...strips.strips.keys()]) if (/^(original|final|stage:)/.test(key)) strips.unmount(key);
  player.setTimeMap({ cuts: [], introS: 0 });
  state.result = null;
  state.encodes.clear();
  $('ledger').hidden = true;
}

function startJob() {
  if (!state.tracks.length || state.job) return;
  showError('');
  clearEpisode();
  const worker = getWorker();
  const config = clonePlainConfig(state.config);
  const order = config.stageOrder.filter((id) => isStageOn(id, config));
  const job = {
    id: `job-${++state.jobSeq}`,
    startedAt: performance.now(),
    settings: settingsKey(config),
    tracksVersion: state.tracksVersion,
    stages: order,
    percent: 0,
    done: [],
    cut: false,
  };
  state.job = job;
  const showElapsed = () => {
    $('progress-meta').textContent = `${job.percent}%, ${formatTime((performance.now() - job.startedAt) / 1000)}`;
  };
  job.timer = setInterval(showElapsed, 500);
  $('progress-stage').textContent = 'Starting';
  $('progress-fill').style.width = '0%';
  showElapsed();
  renderLedger(job);
  renderWizard();

  const clip = (c) => c && { name: c.name, audio: c.audio, sr: c.sr };
  worker.postMessage({
    type: 'process',
    jobId: job.id,
    tracks: state.tracks.map(clip),
    intro: clip(state.intro),
    outro: clip(state.outro),
    config,
  });
}

function cancelJob() {
  if (!state.job) return;
  dropWorker('Cancelled');
  clearEpisode();
  renderWizard();
  showToast('Cleanup cancelled. Your recordings and settings are still here.');
}

function onWorkerMessage(msg) {
  if (msg.type === 'encoded' || (msg.type === 'error' && state.encodeWaiting.has(msg.jobId))) {
    const waiting = state.encodeWaiting.get(msg.jobId);
    state.encodeWaiting.delete(msg.jobId);
    if (msg.type === 'encoded') waiting?.resolve(msg);
    else waiting.reject(new Error(msg.message));
    return;
  }
  const { job } = state;
  if (!job || msg.jobId !== job.id) return;

  if (msg.type === 'progress') {
    job.percent = Math.round(msg.overallProgress * 100);
    $('progress-fill').style.width = `${job.percent}%`;
    $('progress-bar').setAttribute('aria-valuenow', String(job.percent));
    $('progress-stage').textContent = msg.statusText || STAGES.get(msg.stageId).name;
    for (const row of $('ledger-list').children) row.classList.toggle('is-running', row.dataset.stage === msg.stageId);
  } else if (msg.type === 'stageDone') {
    if (msg.stageId === 'tighten') {
      const [metrics] = Object.values(msg.metrics || {});
      player.setTimeMap({ cuts: metrics?.cuts || [], introS: 0 });
      job.cut = true;
    }
  } else if (msg.type === 'preview') {
    addPreview(job, msg);
  } else if (msg.type === 'complete') {
    finishJob();
    showResult(msg, job);
  } else if (msg.type === 'error') {
    finishJob();
    showError(`The cleanup failed: ${msg.message}`);
  }
}

// ---------------------------------------------------------------------------
// The ledger: every step's sound
// ---------------------------------------------------------------------------
function renderLedger(job) {
  $('ledger').hidden = false;
  $('ledger-slot-3').append($('ledger'));
  const long = Math.max(...state.tracks.map((t) => t.audio.length / t.sr)) > PREVIEW_S;
  $('ledger-note').textContent = `Play any step. “Removed” plays only what that step took out.${long ? ` For a long recording, these are its first ${PREVIEW_S} seconds.` : ''}`;
  $('ledger-list').replaceChildren(...['original', ...job.stages].map((id) => el(
    'li',
    { className: 'strip is-pending', dataset: { stage: id } },
    el('span', { className: 'strip-play' }),
    el('div', { className: 'strip-text' }, el('span', { className: 'strip-name' }, id === 'original' ? 'Before' : STAGES.get(id).name)),
  )));
}

function ledgerRow(id) {
  return $('ledger-list').querySelector(`[data-stage="${id}"]`);
}

/** Red for the first step, blue for the last, and the pencils mixed in between. */
function inkAt(position) {
  return RED.map((c, i) => Math.round(c + (BLUE[i] - c) * position));
}

function addPreview(job, { stageId, audio, sr }) {
  const original = stageId === 'original';
  const key = original ? 'original' : `stage:${stageId}`;
  const previous = job.done.at(-1);
  job.done.push(key);
  const name = original ? 'Before' : STAGES.get(stageId).name;
  player.add(key, {
    audio,
    sr,
    label: original ? name : `After “${name}”`,
    group: 'episode',
    timeline: job.cut ? 'cut' : 'raw',
    matchTo: 'final',
  });

  const actions = [];
  if (REMOVES.has(stageId)) {
    const removedKey = `removed:${stageId}`;
    actions.push(button('Removed', () => {
      if (!player.has(removedKey)) {
        const before = player.sources.get(previous).audio;
        const removed = Int16Array.from(audio, (v, i) => Math.max(-32767, Math.min(32767, before[i] - v)));
        player.add(removedKey, {
          audio: removed, sr, label: `Removed by “${name}”`, group: 'episode', timeline: player.sources.get(key).timeline, matchTo: 'final', levelOf: key,
        });
      }
      player.toggle(removedKey);
    }, { className: 'btn-text removed', dataset: { plays: removedKey }, 'aria-label': `Play what “${name}” removed` }));
  }

  const row = ledgerRow(stageId);
  row.classList.remove('is-pending', 'is-running');
  strips.mount(row, {
    key,
    label: name,
    ink: inkAt(original ? 0 : (job.stages.indexOf(stageId) + 1) / job.stages.length),
    span: () => Math.max(...job.done.map((k) => player.duration(k)).filter((d) => d <= PREVIEW_S + 1)),
    actions,
  });
}

// ---------------------------------------------------------------------------
// Step 4: result
// ---------------------------------------------------------------------------
function showResult(msg, job) {
  state.result = { ...msg, settings: job.settings, tracksVersion: job.tracksVersion };
  player.setTimeMap(msg.timeline);
  const { outputAudio, rawMixAudio, outputSr, inputDurationS, outputDurationS } = msg;

  // The full-length versions replace the previews of the first and the last step.
  strips.unmount('original');
  ledgerRow('original').remove();
  ledgerRow('master').remove();
  player.add('final', { audio: outputAudio, sr: outputSr, label: 'After', group: 'episode', timeline: 'final', matchTo: 'final' });
  player.add('original', { audio: rawMixAudio, sr: outputSr, label: 'Before', group: 'episode', matchTo: 'final' });
  const span = () => Math.max(player.duration('original'), player.duration('final'));
  strips.mount($('result-original'), { key: 'original', label: 'Before', note: formatTime(inputDurationS), ink: RED, span });
  strips.mount($('result-final'), { key: 'final', label: 'After', note: formatTime(outputDurationS), ink: BLUE, span });
  if (!player.playing) player.active = 'final';

  const { cuts } = msg.timeline;
  const savedS = cuts.reduce((sum, cut) => sum + cut.shift, 0);
  $('duration-note').hidden = savedS < 0.1;
  $('duration-note').textContent = `Shortened ${cuts.length === 1 ? 'one pause' : `${cuts.length} pauses`}, ${savedS.toFixed(1)} seconds in all. Switching between the two keeps your place in the conversation.`;

  renderQc(msg);
  $('export-status').textContent = '';
  $('ledger-slot-4').append($('ledger'));
  goToStep(4);
  // Fonts, layout and the two canvases are ready only now that the step is on screen.
  strips.redraw();
  player.onChange();
}

function renderQc(msg) {
  const { qc, outputDurationS, totalTimeMs } = msg;
  const mastered = JSON.parse(state.result.settings).master;
  const rows = [
    ['Loudness', `${decimal(qc.lufsDualMono)} LUFS`, mastered ? `target ${decimal(qc.targetLufs)}` : 'left as it was'],
    ['Highest peak', `${decimal(qc.truePeakDb)} dBTP`, mastered ? `limit ${decimal(qc.targetTruePeakDb)}` : ''],
    ['Loudness range', `${decimal(qc.lra)} LU`, ''],
    ['Length', formatTime(outputDurationS), ''],
    ['Cleanup took', formatTime(totalTimeMs / 1000), ''],
  ];
  $('qc-heading').textContent = qc.ok ? 'Delivery check: passed' : 'Delivery check: have a look';
  $('qc-list').replaceChildren(...rows.map(([name, value, note]) =>
    el('div', {}, el('dt', {}, name), el('dd', { className: 'num' }, value, note ? el('small', {}, ` ${note}`) : null))));
  $('qc-warnings').replaceChildren(...qc.warnings.map((w) => el('li', {}, w)));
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
    promise.catch(() => state.encodes.delete(format));
    state.encodes.set(format, promise);
  }
  return state.encodes.get(format);
}

async function downloadResult() {
  const format = FORMATS.find((f) => f.value === $('export-format').value);
  $('download-audio').disabled = true;
  $('export-status').textContent = `Preparing the ${format.ext.toUpperCase()}`;
  try {
    const { bytes, mimeType, effectiveSr } = await encode(format.value);
    const filename = `${baseName()}${format.tag}.${format.ext}`;
    triggerDownload(bytes, filename, mimeType);
    $('export-status').textContent = `Saved ${filename}, ${(bytes.byteLength / 1048576).toFixed(1)} MB at ${effectiveSr / 1000} kHz.`;
  } catch (err) {
    $('export-status').textContent = '';
    showError(`The file could not be made: ${err.message}`);
  }
  $('download-audio').disabled = false;
}

function downloadReport() {
  const { outputSr, inputDurationS, outputDurationS, totalTimeMs, qc, stageLogs } = state.result;
  triggerDownload(
    JSON.stringify({ app: 'Podcare', generatedAt: new Date().toISOString(), outputSr, inputDurationS, outputDurationS, totalTimeMs, qc, stageLogs }, null, 2),
    `${baseName()}-report.json`,
    'application/json',
  );
}

// ---------------------------------------------------------------------------
// Transport and steps
// ---------------------------------------------------------------------------
function renderTime() {
  $('time-current').textContent = formatTime(player.time());
  $('time-total').textContent = formatTime(player.duration());
}

function renderTransport() {
  const source = player.sources.get(player.active);
  $('transport').hidden = !source;
  if (!source) return;
  $('transport').classList.toggle('is-playing', player.playing);
  $('transport-play').setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  $('now-label').textContent = source.label;
  $('transport-loop').setAttribute('aria-pressed', String(player.loop));
  $('loudness-match').hidden = !source.matchTo;
  $('loudness-match').setAttribute('aria-pressed', String(player.matchLoudness));
  for (const node of document.querySelectorAll('[data-plays]')) {
    node.classList.toggle('is-on', player.playing && node.dataset.plays === player.active);
  }
  renderTime();
}

const STEP_NAMES = ['Recordings', 'Settings', 'Cleanup', 'Download'];

function canOpen(step) {
  if (state.job) return step === 3;
  if (step === 3) return state.tracks.length > 0;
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
    tab.disabled = n !== step && !canOpen(n);
    if (n === step) tab.setAttribute('aria-current', 'step');
    else tab.removeAttribute('aria-current');
  }
  $('intro').hidden = step !== 1 || state.tracks.length > 0;

  $('process-btn').hidden = busy;
  $('process-btn').disabled = !state.tracks.length;
  $('process-btn').textContent = stale ? 'Clean up again with your changes' : state.result ? 'Clean up again' : 'Clean up the audio';
  $('cancel-btn').hidden = !busy;
  $('progress-box').hidden = !busy;
  $('stale-result-banner').hidden = !stale;
  renderSummary();

  $('wizard-prev').hidden = step === 1 || busy;
  $('wizard-start-over').hidden = step !== 4;
  const next = $('wizard-next');
  next.hidden = step === 4 || busy || !state.tracks.length || (step === 3 && !state.result);
  next.textContent = `Next: ${STEP_NAMES[step] || ''}`;
}

function goToStep(step) {
  if (!canOpen(step) || step === state.step) return;
  state.step = step;
  if (step === 3) $('ledger-slot-3').append($('ledger'));
  if (step === 4) $('ledger-slot-4').append($('ledger'));
  if (step === 2) renderSettings();
  renderWizard();
  $('wizard-announce').textContent = `Step ${step} of 4: ${STEP_NAMES[step - 1]}`;
  $(`step${step}-heading`).focus({ preventScroll: true });
  if (window.scrollY > $('studio-shell').offsetTop) $('studio-shell').scrollIntoView();
}

function startOver() {
  clearEpisode();
  state.tracks = [];
  state.intro = null;
  state.outro = null;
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
  if (state.job) return;
  goToStep(1);
  addFiles([...e.dataTransfer.files]);
});

// Step 2
$('preset-select').addEventListener('change', (e) => {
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
      return `Renamed to “${preset.name}”.`;
    }
    const preset = createUserPreset(name, state.config);
    state.presetId = preset.id;
    e.target.hidden = true;
    return `Saved “${preset.name}”.`;
  });
});
$('preset-update').addEventListener('click', () => presetAction(() => `Saved “${updateUserPreset(state.presetId, state.config).name}”.`));
$('preset-delete').addEventListener('click', () => presetAction(() => {
  const { name } = activePreset();
  deleteUserPreset(state.presetId);
  usePreset(FACTORY_PRESETS[0]);
  return `Deleted “${name}”.`;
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
    return `Imported ${added.length === 1 ? `“${added[0].name}”` : `${added.length} presets`}.`;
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
$('strength').addEventListener('input', (e) => {
  state.config.strength = Number(e.target.value) / 100;
  configChanged();
  renderSettings();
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
for (const [id, key] of [['cfg-lufs', 'lufs'], ['cfg-true-peak', 'truePeakDb'], ['cfg-tp-margin', 'tpLimiterMarginDb']]) {
  $(id).addEventListener('change', ({ target }) => {
    if (target.value !== '') state.config[key] = Math.max(Number(target.min), Math.min(Number(target.max), Number(target.value)));
    configChanged();
    renderRack();
  });
}
$('cfg-out-sr').addEventListener('change', (e) => {
  state.config.outSr = Number(e.target.value);
  configChanged();
});

// Steps 3 and 4
$('process-btn').addEventListener('click', startJob);
$('cancel-btn').addEventListener('click', cancelJob);
$('reprocess-from-step4').addEventListener('click', () => {
  goToStep(3);
  startJob();
});
$('export-format').append(...FORMATS.map((f) => el('option', { value: f.value }, f.label)));
$('export-format').addEventListener('change', (e) => {
  state.config.outFormat = e.target.value;
  $('export-status').textContent = '';
  persist();
});
$('download-audio').addEventListener('click', downloadResult);
$('download-qc').addEventListener('click', downloadReport);

// Transport
$('transport-play').addEventListener('click', () => player.toggle());
$('transport-back').addEventListener('click', () => player.skip(-5));
$('transport-fwd').addEventListener('click', () => player.skip(5));
$('transport-loop').addEventListener('click', () => player.setLoop(!player.loop));
$('loudness-match').addEventListener('click', () => player.setMatchLoudness(!player.matchLoudness));
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.code !== 'Space' || !player.active) return;
  if (e.target.closest('input, textarea, select, button, a, summary')) return;
  e.preventDefault();
  if (!e.repeat) player.toggle();
});

for (let n = 1; n <= 4; n++) $(`step-tab-${n}`).addEventListener('click', () => goToStep(n));
$('wizard-prev').addEventListener('click', () => goToStep(state.step - 1));
$('wizard-next').addEventListener('click', () => goToStep(state.step + 1));
$('wizard-start-over').addEventListener('click', startOver);
window.addEventListener('beforeunload', (e) => {
  if (state.job) e.preventDefault();
});

// ---------------------------------------------------------------------------
// The before and after at the top: made by scripts/podcare-demo.mjs, loaded when played
// ---------------------------------------------------------------------------
function mountDemo() {
  let loading;
  const prepare = () => {
    loading ||= Promise.all(['before', 'after'].map(async (name) => {
      const clip = await fetchAudio(`./sample/${name}.mp3`, name);
      player.add(`demo-${name}`, {
        audio: clip.audio, sr: clip.sr, label: name === 'before' ? 'Sample, before' : 'Sample, after', group: 'demo', matchTo: 'demo-after',
      });
    })).catch((err) => {
      loading = null;
      showError(err.message);
    });
    return loading;
  };
  for (const [name, label, note, ink] of [
    ['before', 'Before', 'Two microphones, one fridge', RED],
    ['after', 'After', 'Cleaned up by Podcare', BLUE],
  ]) {
    const key = `demo-${name}`;
    strips.mount($(key), { key, label, note, ink, prepare });
    loadPrint(`./sample/${name}.png`).then((print) => strips.setPrint(key, print));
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

mountDemo();
renderPresets();
renderSettings();
recordingsChanged();
