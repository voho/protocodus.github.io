// Samplay page. Loads Stable Audio Open Small while the visitor writes a prompt, then generates
// four playable, downloadable 44.1 kHz WAV / FLAC variations locally in the browser.
import { BARS, DEFAULT_BPM, KEYS, MAX_SECONDS, NOTES, PRESETS, SR, composePrompt, pickRandomPrompt } from './engine/prompt.js';
import { randomSeeds } from './engine/sampler.js';
import { SamplePlayer } from './player.js';
import { Wave } from './wave.js';
import { isLight, keepLight, lastCrash, working } from './crash.js';
import { DOWNLOAD } from './engine/files.js';
import { SAMPLE_FORMATS, downloadGroup, updateDownloads } from '/assets/js/audio-downloads.js';
import { addIcon, showModel, durationScale, countToolControls, track } from '/assets/js/audio-tools.js';

const SAMPLE_COUNT = 4;
const showDuration = durationScale(MAX_SECONDS, 's');
const STEPS = 8;
// How much of a sample its variations keep; the rest starts as noise (owner, 2026-12-29). Measured on eight prompts as a
// share of the spectral distance between unrelated samples of one prompt, 35% lands at 0.49-0.67 and 20% at 0.65-0.98,
// further from the source on every prompt. At 5% the average is 1: unrelated to it.
const VARIATIONS = [
  { id: 'similar', label: 'Similar', keep: 0.35, aria: (n) => `Generate samples similar to sample ${n}` },
  { id: 'vary', label: 'Vary', keep: 0.2, aria: (n) => `Generate looser variations of sample ${n}` },
];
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
// Facebook, Messenger and Instagram open links in a browser of their own.
const IN_APP = /FBAN|FBAV|Instagram/.test(navigator.userAgent);
const BROWSER = /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'Safari' : 'Chrome';
const mb = (bytes) => Math.round(bytes / 1e6);

const state = {
  model: 'waiting', // waiting, downloading, preparing, ready, failed
  percent: 0,
  durationMode: 'seconds', // seconds | bars
  channelsMode: 'stereo', // stereo | mono
  job: null, // { id, startedAt, completed, slots, sample, step, steps, stage, slug, channelsMode, seconds, targetFrames, lastStepAt }
  samples: Array(SAMPLE_COUNT).fill(null), // { buffer, latent, seed, slug, channelsMode, sr }
  saving: false,
  modelStartedAt: 0,
  light: isLight(), // one sample at a time, in smaller pieces, after a crash or a graphics error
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
const errorCode = (message) => (/no-gpu/.test(message) ? 'no_webgpu'
  : /memory|allocat|device.*lost|lost.*device/i.test(message) ? 'graphics'
    : /fetch|network|HTTP|Incomplete/i.test(message) ? 'network' : 'other');

// ---------------------------------------------------------------------------
// Controls setup
// ---------------------------------------------------------------------------
function initControls() {
  for (const preset of PRESETS) {
    const btn = el('button', { type: 'button', className: 'chip', textContent: preset.label });
    btn.dataset.cta = 'preset';
    addIcon(btn, preset.icon);
    btn.addEventListener('click', () => {
      $('prompt').value = preset.prompt;
      $('prompt').focus();
      updateForm();
    });
    $('presets').append(btn);
  }
  $('random-prompt').addEventListener('click', () => {
    applyPromptPreset(pickRandomPrompt($('prompt').value));
    $('prompt').focus();
  });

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
  $('generate').addEventListener('click', () => generate());
  $('cancel').addEventListener('click', cancel);
  $('model-load').addEventListener('click', loadModel);

  $('loop').addEventListener('click', () => {
    player.setLoop(!player.loop);
    $('loop').setAttribute('aria-pressed', String(player.loop));
  });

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
  const prompt = $('prompt').value.trim();

  $('prompt-summary').textContent = spec.error ? '' : spec.summary;
  showDuration(spec.seconds);
  $('control-error').textContent = spec.error || '';
  const blocked = !ready || busy || state.saving || !prompt || Boolean(spec.error);
  $('generate').disabled = blocked;
  rows.forEach((row, i) => { row.variations.forEach((button) => { button.disabled = blocked || !state.samples[i]; }); });

  for (const id of ['prompt', 'seconds', 'bars', 'bpm', 'key', 'note', 'mode-seconds', 'mode-bars', 'ch-stereo', 'ch-mono']) {
    $(id).disabled = busy;
  }
  $('random-prompt').disabled = busy;
  $('presets').querySelectorAll('button').forEach((chip, i) => {
    chip.disabled = busy;
    chip.setAttribute('aria-pressed', String(prompt === PRESETS[i].prompt));
  });

  $('gen-note').classList.toggle('sr-only', Boolean(prompt));
  $('gen-note').textContent = busy || state.model === 'failed' ? ''
    : !prompt ? 'Describe a sound or choose a sample prompt.'
    : state.model === 'waiting' ? 'Load the model to generate samples.'
    : !ready ? 'Waiting for the model to generate samples.' : '';
}

// ---------------------------------------------------------------------------
// Model lifecycle
// ---------------------------------------------------------------------------
function setModel(name, title, note = '', percent = state.percent) {
  Object.assign(state, { model: name, percent });
  working(name === 'downloading' || name === 'preparing' ? name : null);
  showModel(name, title, note, percent);
  $('generate-label').textContent = name === 'ready' ? 'Generate 4 samples' : 'Generate (waiting for model)';
  updateForm();
}

const FAILURES = [
  [/no-gpu/, 'Samplay needs WebGPU, which this browser or graphics card does not offer. Try the current Chrome, Edge or Safari on a computer. An iPhone needs iOS 26 or later.'],
  [/memory|allocat|device.*lost|lost.*device|instance reference/i, 'The graphics processor ran out of memory or stopped. Samplay will now use a lighter, slower mode. Close other tabs and apps, then try again.'],
  [/fetch|network|HTTP|Incomplete/i, 'The model could not be downloaded. Check your connection and try again. Finished parts are kept.'],
];
function explain(message) {
  const known = FAILURES.find(([pattern]) => pattern.test(message))?.[1] || 'Something went wrong. Try again, or reload the page.';
  // The first line is enough to report a problem from a screenshot.
  return message === 'no-gpu' ? known : `${known} Details: ${message.split('\n')[0].slice(0, 160)}`;
}

function explainCrash(stage) {
  const doing = stage === 'downloading' || stage === 'preparing' ? 'loading the model' : 'generating';
  return `The page stopped while ${doing}, probably out of memory. `
    + 'Load the model to try again in a lighter, slower mode. '
    + `If it stops again, ${IN_APP ? `open this page in ${BROWSER} or` : 'open this page'} on a computer.`;
}

function showError(text) {
  $('error').textContent = text;
  $('error').hidden = !text;
}

function loadModel() {
  worker?.terminate();
  showError('');
  state.modelStartedAt = performance.now();
  setModel('downloading', 'Loading the model', '', 0);
  worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module', name: state.light ? 'light' : '' });
  worker.onmessage = ({ data }) => receive[data.type]?.(data);
  worker.onerror = (event) => {
    event.preventDefault();
    receive.error({ loading: !state.job, message: event.message || 'the model could not start' });
  };
}

const receive = {
  download({ loaded, total }) {
    if (state.model !== 'downloading') return;
    setModel(
      'downloading',
      'Loading the model',
      `${mb(Math.min(loaded, total))} of ${mb(total)} MB · Saved for next time`,
      Math.min(100, (100 * loaded) / total),
    );
  },
  preparing() {
    setModel('preparing', 'Preparing the model', 'Loading onto your graphics card…', 100);
  },
  ready() {
    setModel('ready', 'Model ready', '', 100);
    track('samplay_model', { result: 'complete', duration_seconds: (performance.now() - state.modelStartedAt) / 1000 });
  },
  progress(data) {
    if (data.id !== state.job?.id) return;
    state.job.sample = data.sample;
    state.job.step = data.step;
    state.job.steps = data.totalSteps;
    state.job.stage = data.stage;
    working(data.stage);
    state.job.lastUpdateAt = performance.now();
    showWork();
  },
  sample(data) {
    if (data.id !== state.job?.id) return;
    const { seed, channels, sr, latent } = data;
    const index = state.job.slots[data.index];
    const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: sr });
    channels.forEach((ch, c) => buffer.copyToChannel(ch, c));
    state.samples[index] = {
      buffer,
      latent,
      seed,
      sizes: {},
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
    // The panel stays with the result: hiding it would pull the samples up from under the pointer.
    $('work').hidden = false;
    $('work').classList.add('is-done');
    $('work-bar').firstElementChild.style.width = '100%';
    $('work-bar').setAttribute('aria-valuenow', '100');
    $('work-stage').textContent = `Done in ${elapsed.toFixed(1)} s`;
    $('work-meta').textContent = '';
    track('samplay_generate', { result: 'complete', duration_seconds: elapsed, method });
    updateActions();
  },
  error({ loading, message }) {
    console.error(message);
    const code = errorCode(message);
    if (code === 'graphics') {
      state.light = true;
      keepLight();
    }
    if (loading) {
      track('samplay_model', { result: 'error', error_code: code, action: state.model, duration_seconds: (performance.now() - state.modelStartedAt) / 1000 });
    } else if (state.job) {
      track('samplay_generate', { result: 'error', error_code: code, action: state.job.stage, duration_seconds: (performance.now() - state.job.startedAt) / 1000, method: state.job.channelsMode });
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
    playBtn.dataset.cta = 'play';
    playBtn.setAttribute('aria-label', `Play sample ${i + 1}`);
    playBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-play" d="M4 2.2v11.6L13.6 8z"/><path class="i-pause" d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';
    playBtn.addEventListener('click', () => player.toggle(i));

    const name = el('span', { className: 'sample-name', textContent: `Sample ${i + 1}` });
    const sub = el('span', { className: 'sample-sub num', textContent: '' });
    const meta = el('div', { className: 'sample-meta' }, name, sub);

    const canvas = el('canvas');
    const head = el('i', { className: 'sample-head' });
    const paper = el('div', { className: 'sample-paper', tabIndex: 0 }, canvas, head);
    paper.dataset.cta = 'seek';
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', `Position in sample ${i + 1}`);
    paper.setAttribute('aria-valuemin', '0');
    paper.setAttribute('aria-valuemax', '0');
    paper.addEventListener('click', (event) => {
      const sample = state.samples[i];
      if (!sample || event.button) return;
      player.play(i);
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

    const downloads = downloadGroup(SAMPLE_FORMATS, `sample ${i + 1}`, 'download', format => saveSamples(format, i));
    const variations = VARIATIONS.map(({ id, label, keep, aria }) => {
      const button = el('button', { type: 'button', textContent: label, title: `Keeps ${keep * 100}% of this sample` });
      button.dataset.cta = id;
      button.setAttribute('aria-label', aria(i + 1));
      addIcon(button, 'wand');
      button.addEventListener('click', () => generate(i, 1 - keep));
      return button;
    });
    const node = el('li', { className: 'sample-row is-empty' }, playBtn, meta, paper, time, downloads, el('div', { className: 'variations' }, ...variations));
    node.style.setProperty('--ink-row', color);

    return { index: i, node, playBtn, sub, paper, head, time, downloads, variations, wave: new Wave(canvas, color) };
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

/** Fills every row, or, given a sample to start from, keeps its row and fills the others with variations that start from it mixed with `noise`. */
function generate(sourceIndex, noise) {
  const spec = readSpec();
  if (spec.error || !spec.text || state.saving || state.model !== 'ready' || state.job) return;
  showError('');
  player.stop();
  const source = state.samples[sourceIndex];
  state.samples = state.samples.map((sample) => (sample === source ? sample : null));
  ensureRows();
  $('results').hidden = false;

  const slots = rows.map((row) => row.index).filter((i) => !state.samples[i]);
  const seeds = randomSeeds(slots.length);
  state.job = {
    id: ++jobs,
    startedAt: performance.now(),
    completed: 0,
    slots,
    sample: 1,
    step: 0,
    steps: STEPS,
    stage: 'condition',
    slug: spec.slug,
    channelsMode: spec.channelsMode,
    seconds: spec.seconds,
    targetFrames: spec.targetFrames,
  };
  working('condition');
  for (let i = 0; i < SAMPLE_COUNT; i++) renderRow(i);
  $('work').hidden = false;
  $('work').classList.remove('is-done');
  state.job.timer = setInterval(showWork, 400);
  showWork();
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
    from: source?.latent,
    noise,
  });
}

function showWork() {
  const job = state.job;
  if (!job) return;
  const elapsed = (performance.now() - job.startedAt) / 1000;
  // Batched diffusion = STEPS units (weighted heavier), plus 1 unit per decoded sample.
  const diffuseWeight = 2;
  const count = job.slots.length;
  const totalUnits = job.steps * diffuseWeight + count;
  const doneUnits = job.stage === 'decode'
    ? job.steps * diffuseWeight + job.completed
    : job.stage === 'diffuse' && job.sample === 0
      ? job.step * diffuseWeight
      : job.completed * 2 + (job.stage === 'diffuse' ? job.step * 0.5 : 0);
  const percent = Math.min(99, (100 * doneUnits) / totalUnits);
  $('work-bar').firstElementChild.style.width = `${percent}%`;
  $('work-bar').setAttribute('aria-valuenow', String(Math.floor(percent)));

  const stageText = job.stage === 'condition'
    ? 'Reading prompt'
    : job.stage === 'decode'
      ? `Decoding sample ${job.sample} of ${count}`
      : job.sample === 0
        ? `Generating ${count} samples · step ${job.step} of ${job.steps}`
        : `Sample ${job.sample} of ${count} · step ${job.step} of ${job.steps}`;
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
  working(null);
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

const allDownloads = downloadGroup(SAMPLE_FORMATS, 'all samples', 'download_all', format => saveSamples(format));
$('save-all').append(allDownloads);

function updateActions() {
  updateForm();
  const ready = state.samples.filter(Boolean);
  $('loop').disabled = !ready.length;
  rows.forEach((row, i) => {
    const sample = state.samples[i];
    row.downloads.hidden = !sample;
    if (sample) updateDownloads(row.downloads, [sample], state.saving);
  });
  $('save-all').hidden = Boolean(state.job) || ready.length < 2;
  if (!$('save-all').hidden) updateDownloads(allDownloads, ready, state.saving);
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
  el('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function saveSamples(format, onlyIndex) {
  const ready = state.samples.map((sample, index) => ({ sample, index }))
    .filter(({ sample, index }) => sample && (onlyIndex === undefined || onlyIndex === index));
  if (!ready.length || state.saving) return;
  const ext = format.split('_')[0];
  const method = ready[0].sample.channelsMode;
  state.saving = true;
  updateActions();
  try {
    for (const { sample, index } of ready) {
      const bytes = await encodeSample(sample, format);
      sample.sizes[format] = { bytes: bytes.byteLength };
      triggerDownload(bytes, `${sample.slug}-${index + 1}.${ext}`, `audio/${ext}`);
      track('samplay_download', { file_extension: ext, method });
      if (ready.length > 1) await new Promise(resolve => setTimeout(resolve, 120));
    }
  } catch (error) {
    showError(`Could not save ${ext.toUpperCase()}: ${error.message}`);
    track('samplay_export_error', { file_extension: ext, method });
  } finally {
    state.saving = false;
    updateActions();
  }
}

countToolControls('samplay');
initControls();
const crashed = await lastCrash();
if (crashed) {
  state.light = true;
  keepLight();
  showError(explainCrash(crashed));
  const event = crashed === 'downloading' || crashed === 'preparing' ? 'samplay_model' : 'samplay_generate';
  track(event, { result: 'error', error_code: 'crash', action: crashed });
}
if (IN_APP && !crashed) {
  $('in-app').textContent = `This app's built-in browser may be too small for the model. Use the app's menu to open the page in ${BROWSER}.`;
  $('in-app').hidden = false;
}
// Loading by itself would repeat a crash forever, because iOS reloads the page after one.
if (state.light || IN_APP) setModel('waiting', 'The model is not loaded', `${mb(DOWNLOAD)} MB · Saved for next time`);
else loadModel();
