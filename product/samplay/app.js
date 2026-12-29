// Samplay page. Loads Stable Audio Open Small while the visitor writes a prompt, then generates
// four playable, downloadable 44.1 kHz WAV / FLAC variations locally in the browser.
import { BARS, DEFAULT_BPM, KEYS, NOTES, PRESETS, SR, composePrompt, pickRandomPrompt } from './engine/prompt.js';
import { randomSeeds } from './engine/sampler.js';
import { SamplePlayer } from './player.js';
import { Wave } from './wave.js';

const SAMPLE_COUNT = 4;
const STEPS = 8;
const ACCENTS = ['#1c3eb2', '#17694a', '#8a5200', '#ba1252'];

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const clock = (seconds) => {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
};
const mb = (bytes) => Math.round(bytes / 1e6);

const state = {
  model: 'waiting', // waiting, downloading, preparing, ready, failed
  percent: 0,
  durationMode: 'seconds', // seconds | bars
  channelsMode: 'stereo', // stereo | mono
  job: null, // { id, startedAt, completed, sample, step, stage, slug, channelsMode, seconds, targetFrames, lastStepAt }
  samples: Array(SAMPLE_COUNT).fill(null), // { buffer, seed, slug, channelsMode, sr }
  saving: false,
  modelStartedAt: 0,
};

let worker;
let exporter;
let exportSeq = 0;
const pendingExports = new Map();
let rows = [];
let jobs = 0;

// ---------------------------------------------------------------------------
// Analytics (privacy-safe: never sends prompt text or filenames)
// ---------------------------------------------------------------------------
const track = (name, params = {}) => window.protocodusAnalytics?.track(name, params);
const errorCode = (message) => (/no-gpu/.test(message) ? 'no_webgpu'
  : /memory|allocat|device.*lost|lost.*device/i.test(message) ? 'graphics'
    : /fetch|network|HTTP|Incomplete/i.test(message) ? 'network' : 'other');

// ---------------------------------------------------------------------------
// Controls setup
// ---------------------------------------------------------------------------
function initControls() {
  for (const preset of PRESETS) {
    const btn = el('button', { type: 'button', className: 'chip', textContent: preset.label });
    btn.addEventListener('click', () => {
      $('prompt').value = preset.prompt;
      $('prompt').focus();
      updateForm();
    });
    $('presets').append(btn);
  }
  const randomBtn = el('button', { id: 'random-prompt', type: 'button', className: 'chip', textContent: 'Random' });
  randomBtn.addEventListener('click', () => {
    applyPromptPreset(pickRandomPrompt($('prompt').value));
    $('prompt').focus();
  });
  $('presets').append(randomBtn);

  for (const item of BARS) {
    $('bars').append(el('option', { value: String(item.value), textContent: item.label, selected: item.value === 1 }));
  }
  for (const item of KEYS) {
    $('key').append(el('option', { value: item.value, textContent: item.label }));
  }
  for (const item of NOTES) {
    $('note').append(el('option', { value: item.value, textContent: item.label }));
  }

  $('mode-seconds').addEventListener('click', () => setDurationMode('seconds'));
  $('mode-bars').addEventListener('click', () => setDurationMode('bars'));
  $('ch-stereo').addEventListener('click', () => setChannelsMode('stereo'));
  $('ch-mono').addEventListener('click', () => setChannelsMode('mono'));

  for (const id of ['prompt', 'seconds', 'bars', 'bpm', 'key', 'note']) {
    $(id).addEventListener('input', updateForm);
    $(id).addEventListener('change', updateForm);
  }
  $('prompt').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!$('generate').disabled) generate();
    }
  });
  $('generate').addEventListener('click', generate);
  $('cancel').addEventListener('click', cancel);
  $('model-load').addEventListener('click', loadModel);

  $('loop').addEventListener('click', () => {
    player.setLoop(!player.loop);
    $('loop').setAttribute('aria-pressed', String(player.loop));
  });
  $('download-all-wav').addEventListener('click', () => saveAll('wav'));
  $('download-all-flac').addEventListener('click', () => saveAll('flac'));

  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.target.closest('input, textarea, select, button')) return;
    if (player.activeIndex >= 0 && state.samples[player.activeIndex]) {
      event.preventDefault();
      player.toggle(player.activeIndex);
    }
  });

  applyPromptPreset(pickRandomPrompt());
}

function applyPromptPreset(entry) {
  if (!entry) return;
  $('prompt').value = entry.prompt;
  if (entry.durationMode === 'bars' || entry.durationMode === 'seconds') {
    state.durationMode = entry.durationMode;
    $('mode-seconds').setAttribute('aria-pressed', String(entry.durationMode === 'seconds'));
    $('mode-bars').setAttribute('aria-pressed', String(entry.durationMode === 'bars'));
    $('seconds').hidden = entry.durationMode !== 'seconds';
    $('bars').hidden = entry.durationMode !== 'bars';
  }
  if (entry.bars !== undefined) $('bars').value = String(entry.bars);
  if (entry.seconds !== undefined) $('seconds').value = String(entry.seconds);
  if (entry.bpm !== undefined) $('bpm').value = entry.bpm === '' ? '' : String(entry.bpm);
  if (entry.key !== undefined) $('key').value = entry.key;
  if (entry.note !== undefined) $('note').value = entry.note;
  if (entry.channels === 'mono' || entry.channels === 'stereo') {
    state.channelsMode = entry.channels;
    $('ch-stereo').setAttribute('aria-pressed', String(entry.channels === 'stereo'));
    $('ch-mono').setAttribute('aria-pressed', String(entry.channels === 'mono'));
  }
  updateForm();
}

function setDurationMode(mode) {
  state.durationMode = mode;
  $('mode-seconds').setAttribute('aria-pressed', String(mode === 'seconds'));
  $('mode-bars').setAttribute('aria-pressed', String(mode === 'bars'));
  $('seconds').hidden = mode !== 'seconds';
  $('bars').hidden = mode !== 'bars';
  if (mode === 'bars' && !$('bpm').value.trim()) {
    $('bpm').value = String(DEFAULT_BPM);
  }
  updateForm();
}

function setChannelsMode(mode) {
  state.channelsMode = mode;
  $('ch-stereo').setAttribute('aria-pressed', String(mode === 'stereo'));
  $('ch-mono').setAttribute('aria-pressed', String(mode === 'mono'));
  updateForm();
}

function readSpec() {
  return composePrompt({
    prompt: $('prompt').value,
    bpm: $('bpm').value.trim(),
    key: $('key').value,
    note: $('note').value,
    durationMode: state.durationMode,
    bars: $('bars').value,
    seconds: $('seconds').value,
    channels: state.channelsMode,
  });
}

function updateForm() {
  const spec = readSpec();
  const ready = state.model === 'ready';
  const busy = Boolean(state.job);
  const hasPrompt = Boolean($('prompt').value.trim());

  $('prompt-summary').textContent = spec.error ? '' : spec.summary;
  $('control-error').textContent = spec.error || '';
  $('generate').disabled = !ready || busy || !hasPrompt || Boolean(spec.error);

  for (const id of ['prompt', 'seconds', 'bars', 'bpm', 'key', 'note', 'mode-seconds', 'mode-bars', 'ch-stereo', 'ch-mono']) {
    $(id).disabled = busy;
  }
  for (const chip of $('presets').querySelectorAll('button')) {
    chip.disabled = busy;
  }

  const waiting = state.model === 'downloading'
    ? `the model, ${Math.floor(state.percent)}% loaded`
    : state.model === 'preparing' ? 'the model, almost ready' : '';

  $('gen-note').textContent = busy ? ''
    : hasPrompt && waiting ? `Generate unlocks when ready. Waiting for ${waiting}.`
      : hasPrompt && !ready && state.model !== 'failed' ? 'Load the model to generate samples.'
        : ready && !hasPrompt ? 'Model ready. Describe a sound or pick a quick prompt.'
          : '';
}

// ---------------------------------------------------------------------------
// Model lifecycle
// ---------------------------------------------------------------------------
function setModel(name, title, note = '', percent = state.percent) {
  Object.assign(state, { model: name, percent });
  $('model').dataset.state = name;
  if ($('model-title').textContent !== title) $('model-title').textContent = title;
  $('model-note').textContent = note;
  $('model-bar').firstElementChild.style.width = `${percent}%`;
  $('model-bar').setAttribute('aria-valuenow', String(Math.floor(percent)));
  $('model-load').hidden = name !== 'waiting' && name !== 'failed';
  $('model-load').textContent = name === 'failed' ? 'Try again' : 'Load the model';
  updateForm();
}

const FAILURES = [
  [/no-gpu/, 'Samplay needs WebGPU, which this browser or graphics card does not offer. Try the current Chrome, Edge or Safari on a computer.'],
  [/memory|allocat|device.*lost|lost.*device|instance reference/i, 'The graphics card ran out of memory or stopped. Close other tabs and apps, then try again.'],
  [/fetch|network|HTTP|Incomplete/i, 'The model could not be downloaded. Check your connection and try again. Finished parts are kept.'],
];
const explain = (message) => FAILURES.find(([pattern]) => pattern.test(message))?.[1] || `Something went wrong: ${message}`;

function showError(text) {
  $('error').textContent = text;
  $('error').hidden = !text;
}

function loadModel() {
  worker?.terminate();
  showError('');
  state.modelStartedAt = performance.now();
  setModel('downloading', 'Loading the model', '', 0);
  worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => receive[data.type]?.(data);
  worker.onerror = (event) => {
    event.preventDefault();
    receive.error({ loading: true, message: event.message || 'the model could not start' });
  };
}

const receive = {
  download({ loaded, total }) {
    if (state.model !== 'downloading') return;
    setModel(
      'downloading',
      'Loading the model',
      `${mb(Math.min(loaded, total))} of ${mb(total)} MB, downloaded only once. You can write a prompt now.`,
      Math.min(100, (100 * loaded) / total),
    );
  },
  preparing() {
    setModel('preparing', 'Preparing the model', 'Loading onto your graphics card.', 100);
  },
  ready() {
    setModel('ready', 'Model ready', '', 100);
    track('samplay_model', { result: 'complete', duration_seconds: (performance.now() - state.modelStartedAt) / 1000 });
  },
  progress(data) {
    if (data.id !== state.job?.id) return;
    state.job.sample = data.sample;
    state.job.step = data.step;
    state.job.stage = data.stage;
    state.job.lastUpdateAt = performance.now();
    showWork();
  },
  sample(data) {
    if (data.id !== state.job?.id) return;
    const { index, seed, channels, sr } = data;
    const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: sr });
    channels.forEach((ch, c) => buffer.copyToChannel(ch, c));
    state.samples[index] = {
      buffer,
      seed,
      slug: state.job.slug,
      channelsMode: channels.length === 1 ? 'mono' : 'stereo',
      sr,
    };
    state.job.completed += 1;
    player.setBuffer(index, buffer);
    renderRow(index);
    showWork();
    updateActions();
  },
  done({ id }) {
    if (id !== state.job?.id) return;
    const elapsed = (performance.now() - state.job.startedAt) / 1000;
    const method = state.job.channelsMode;
    endJob();
    $('results-note').textContent = `Done in ${elapsed.toFixed(1)} s. Click a waveform to scrub, or save any variation as WAV or FLAC.`;
    track('samplay_generate', { result: 'complete', duration_seconds: elapsed, method });
    updateForm();
    updateActions();
  },
  error({ loading, message }) {
    console.error(message);
    const code = errorCode(message);
    if (loading) {
      track('samplay_model', { result: 'error', error_code: code, duration_seconds: (performance.now() - state.modelStartedAt) / 1000 });
    } else if (state.job) {
      track('samplay_generate', { result: 'error', error_code: code, duration_seconds: (performance.now() - state.job.startedAt) / 1000, method: state.job.channelsMode });
      endJob();
    }
    worker?.terminate();
    setModel('failed', message === 'no-gpu' ? 'This browser cannot run the model' : 'The model is not loaded', '', 0);
    showError(explain(message));
    updateActions();
  },
};

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------
function ensureRows() {
  if (rows.length === SAMPLE_COUNT) return;
  $('results').hidden = false;
  rows = Array.from({ length: SAMPLE_COUNT }, (_, i) => {
    const color = ACCENTS[i];
    const playBtn = el('button', { type: 'button', className: 'strip-play' });
    playBtn.setAttribute('aria-label', `Play sample ${i + 1}`);
    playBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-play" d="M4 2.2v11.6L13.6 8z"/><path class="i-pause" d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';
    playBtn.addEventListener('click', () => player.toggle(i));

    const name = el('span', { className: 'sample-name', textContent: `Sample ${i + 1}` });
    const sub = el('span', { className: 'sample-sub num', textContent: '' });
    const meta = el('div', { className: 'sample-meta' }, name, sub);

    const canvas = el('canvas');
    const head = el('i', { className: 'sample-head' });
    const paper = el('div', { className: 'sample-paper', tabIndex: 0 }, canvas, head);
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', `Position in sample ${i + 1}`);
    paper.setAttribute('aria-valuemin', '0');
    paper.setAttribute('aria-valuemax', '0');
    paper.addEventListener('click', (event) => {
      const sample = state.samples[i];
      if (!sample || event.button) return;
      const box = paper.getBoundingClientRect();
      player.play(i, ((event.clientX - box.left) / box.width) * sample.buffer.duration);
    });
    paper.addEventListener('keydown', (event) => {
      const sample = state.samples[i];
      if (!sample) return;
      const step = { ArrowLeft: -0.5, ArrowDown: -0.5, ArrowRight: 0.5, ArrowUp: 0.5 }[event.key];
      if (!step && event.key !== 'Enter') return;
      event.preventDefault();
      if (step) player.seek(i, player.timeOf(i) + step);
      else player.toggle(i);
    });

    const time = el('span', { className: 'sample-time num', textContent: '—' });

    const wavBtn = el('button', { type: 'button', className: 'dl-btn', textContent: 'WAV' });
    wavBtn.setAttribute('aria-label', `Download sample ${i + 1} as WAV`);
    wavBtn.addEventListener('click', () => saveOne(i, $('wav-depth').value));

    const flacBtn = el('button', { type: 'button', className: 'dl-btn', textContent: 'FLAC' });
    flacBtn.setAttribute('aria-label', `Download sample ${i + 1} as FLAC`);
    flacBtn.addEventListener('click', () => saveOne(i, 'flac_16'));

    const dl = el('div', { className: 'sample-dl' }, wavBtn, flacBtn);
    const node = el('li', { className: 'sample-row is-empty' }, playBtn, meta, paper, time, dl);
    node.style.setProperty('--ink-row', color);

    return { index: i, node, playBtn, sub, paper, head, time, wavBtn, flacBtn, wave: new Wave(canvas, color) };
  });
  $('rows').replaceChildren(...rows.map((r) => r.node));
}

function renderRow(index) {
  const row = rows[index];
  if (!row) return;
  const sample = state.samples[index];
  const pending = Boolean(state.job) && !sample;
  row.node.classList.toggle('is-empty', !sample && !pending);
  row.node.classList.toggle('is-pending', pending);
  row.playBtn.disabled = !sample;
  row.wavBtn.disabled = !sample || state.saving;
  row.flacBtn.disabled = !sample || state.saving;
  if (sample) {
    row.wave.setBuffer(sample.buffer);
    row.sub.textContent = `${sample.channelsMode} · #${sample.seed}`;
    row.paper.setAttribute('aria-valuemax', sample.buffer.duration.toFixed(1));
  } else {
    row.wave.setBuffer(null);
    row.sub.textContent = pending ? 'Generating…' : '';
    row.paper.setAttribute('aria-valuemax', '0');
  }
  updatePlayheads();
}

function generate() {
  const spec = readSpec();
  if (spec.error || !spec.text || state.model !== 'ready' || state.job) return;
  showError('');
  player.stop();
  state.samples = Array(SAMPLE_COUNT).fill(null);
  ensureRows();
  $('results').hidden = false;
  $('results-note').textContent = '';

  const seeds = randomSeeds(SAMPLE_COUNT);
  state.job = {
    id: ++jobs,
    startedAt: performance.now(),
    completed: 0,
    sample: 1,
    step: 0,
    stage: 'condition',
    slug: spec.slug,
    channelsMode: spec.channelsMode,
    seconds: spec.seconds,
    targetFrames: spec.targetFrames,
  };
  for (let i = 0; i < SAMPLE_COUNT; i++) renderRow(i);
  $('work').hidden = false;
  state.job.timer = setInterval(showWork, 400);
  showWork();
  updateForm();
  updateActions();

  track('samplay_generate_start', { method: spec.channelsMode, duration_seconds: spec.seconds });
  worker.postMessage({
    type: 'generate',
    id: state.job.id,
    promptText: spec.text,
    seconds: spec.seconds,
    targetFrames: spec.targetFrames,
    channelsMode: spec.channelsMode,
    seeds,
  });
}

function showWork() {
  const job = state.job;
  if (!job) return;
  const elapsed = (performance.now() - job.startedAt) / 1000;
  // Batched diffusion = STEPS units (weighted heavier), plus 1 unit per decoded sample.
  const diffuseWeight = 2;
  const totalUnits = STEPS * diffuseWeight + SAMPLE_COUNT;
  const doneUnits = job.stage === 'decode'
    ? STEPS * diffuseWeight + job.completed
    : job.stage === 'diffuse' && job.sample === 0
      ? job.step * diffuseWeight
      : job.completed * 2 + (job.stage === 'diffuse' ? job.step * 0.5 : 0);
  const percent = Math.min(99, (100 * doneUnits) / totalUnits);
  $('work-bar').firstElementChild.style.width = `${percent}%`;
  $('work-bar').setAttribute('aria-valuenow', String(Math.floor(percent)));

  const stageText = job.stage === 'condition'
    ? 'Reading prompt'
    : job.stage === 'decode'
      ? `Decoding sample ${job.sample} of ${SAMPLE_COUNT}`
      : job.sample === 0
        ? `Generating ${SAMPLE_COUNT} samples · step ${job.step} of ${STEPS}`
        : `Sample ${job.sample} of ${SAMPLE_COUNT} · step ${job.step} of ${STEPS}`;
  $('work-stage').textContent = stageText;

  const eta = doneUnits >= 2 ? ((totalUnits - doneUnits) * elapsed) / doneUnits : 0;
  $('work-meta').textContent = eta >= 1
    ? `${Math.floor(percent)}% · about ${clock(eta)} left`
    : `${clock(elapsed)} elapsed`;
}

function endJob() {
  if (!state.job) return;
  clearInterval(state.job.timer);
  state.job = null;
  $('work').hidden = true;
}

function cancel() {
  if (!state.job) return;
  const elapsed = (performance.now() - state.job.startedAt) / 1000;
  const method = state.job.channelsMode;
  worker?.postMessage({ type: 'cancel', id: state.job.id });
  endJob();
  for (let i = 0; i < SAMPLE_COUNT; i++) renderRow(i);
  track('samplay_generate', { result: 'cancelled', duration_seconds: elapsed, method });
  updateForm();
  updateActions();
}

// ---------------------------------------------------------------------------
// Playback & UI sync
// ---------------------------------------------------------------------------
const player = new SamplePlayer(updatePlayheads);

function updatePlayheads() {
  rows.forEach((row, i) => {
    const sample = state.samples[i];
    const active = player.activeIndex === i && Boolean(sample);
    const playing = active && player.playing;
    row.node.classList.toggle('is-playing', playing);
    row.playBtn.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} sample ${i + 1}`);
    if (!sample) {
      row.time.textContent = '—';
      row.head.style.left = '0%';
      row.paper.setAttribute('aria-valuenow', '0');
      return;
    }
    const duration = sample.buffer.duration;
    const t = active ? player.timeOf(i) : 0;
    row.time.textContent = `${t.toFixed(1)} / ${duration.toFixed(1)} s`;
    row.head.style.left = `${duration ? (100 * t) / duration : 0}%`;
    row.paper.setAttribute('aria-valuenow', t.toFixed(1));
  });
  cancelAnimationFrame(updatePlayheads.frame);
  if (player.playing) updatePlayheads.frame = requestAnimationFrame(updatePlayheads);
}

function updateActions() {
  const anyReady = state.samples.some(Boolean);
  $('loop').disabled = !anyReady;
  $('wav-depth').disabled = !anyReady || state.saving;
  $('download-all-wav').disabled = !anyReady || state.saving;
  $('download-all-flac').disabled = !anyReady || state.saving;
  rows.forEach((row, i) => {
    const ready = Boolean(state.samples[i]);
    row.wavBtn.disabled = !ready || state.saving;
    row.flacBtn.disabled = !ready || state.saving;
  });
}

// ---------------------------------------------------------------------------
// WAV / FLAC export
// ---------------------------------------------------------------------------
function encodeSample(sample, format) {
  exporter ||= (() => {
    const w = new Worker(new URL('./engine/export.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      const entry = pendingExports.get(data.id);
      if (!entry) return;
      pendingExports.delete(data.id);
      if (data.error) entry.reject(new Error(data.error));
      else entry.resolve(data.bytes);
    };
    return w;
  })();

  const id = ++exportSeq;
  const channels = Array.from({ length: sample.buffer.numberOfChannels }, (_, c) => sample.buffer.getChannelData(c).slice());
  return new Promise((resolve, reject) => {
    pendingExports.set(id, { resolve, reject });
    exporter.postMessage({ id, channels, sr: sample.sr || SR, format }, channels.map((c) => c.buffer));
  });
}

function triggerDownload(bytes, filename, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function saveOne(index, format) {
  const sample = state.samples[index];
  if (!sample || state.saving) return;
  const ext = format.startsWith('flac') ? 'flac' : 'wav';
  const mime = ext === 'flac' ? 'audio/flac' : 'audio/wav';
  state.saving = true;
  updateActions();
  try {
    const bytes = await encodeSample(sample, format);
    triggerDownload(bytes, `${sample.slug}-${index + 1}.${ext}`, mime);
    track('samplay_download', { file_extension: ext, method: sample.channelsMode });
  } catch (error) {
    showError(`Could not save ${ext.toUpperCase()}: ${error.message}`);
    track('samplay_export_error', { file_extension: ext, method: sample.channelsMode });
  } finally {
    state.saving = false;
    updateActions();
  }
}

async function saveAll(kind) {
  const ready = state.samples.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  if (!ready.length || state.saving) return;
  const format = kind === 'flac' ? 'flac_16' : $('wav-depth').value;
  const ext = kind === 'flac' ? 'flac' : 'wav';
  const mime = ext === 'flac' ? 'audio/flac' : 'audio/wav';
  state.saving = true;
  updateActions();
  try {
    for (const index of ready) {
      const sample = state.samples[index];
      const bytes = await encodeSample(sample, format);
      triggerDownload(bytes, `${sample.slug}-${index + 1}.${ext}`, mime);
      track('samplay_download', { file_extension: ext, method: sample.channelsMode });
      await new Promise((r) => setTimeout(r, 120));
    }
  } catch (error) {
    showError(`Could not save ${ext.toUpperCase()}: ${error.message}`);
    track('samplay_export_error', { file_extension: ext, method: sample.channelsMode });
  } finally {
    state.saving = false;
    updateActions();
  }
}

initControls();
loadModel();
