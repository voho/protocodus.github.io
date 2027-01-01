// Samplay page. Loads Stable Audio Open Small while the visitor writes a prompt, then generates
// four playable, downloadable 44.1 kHz WAV / FLAC variations locally in the browser.
import { compactSampleSnapshot, formatPitchText, formatWidthText, maxHistoryLimit, popTake, pushTake, resolveShortcutAction, resolveWaveformKey, swapTake } from './engine/history.js';
import { BARS, DEFAULT_BPM, KEYS, MAX_SECONDS, MODIFIERS, NOTES, PRESETS, SR, composePrompt, hasModifier, pickRandomPrompt, toggleModifier } from './engine/prompt.js';
import { isStaleJobError, rejectPendingMap } from './engine/jobs.js';
import { applyLoopPatch, applyStereoWidth, makeSeamlessLoop, parseSeedInput, resolveSeeds, trimLeadingSilence } from './engine/sampler.js';
import { shouldAutoLoadModel } from './engine/runtime.js';
import { DOWNLOAD } from './engine/files.js';
import { SamplePlayer } from './player.js';
import { Wave } from './wave.js';
import { BATCH_DOWNLOAD_DELAY_MS, SAMPLE_FORMATS, audioSize, createZipBlob, downloadGroup, sanitizeFilename, triggerDownload, updateDownloads } from '/assets/js/audio-downloads.js';
import { BROWSER, IN_APP, crashWatch } from '/assets/js/crash.js';
import { addIcon, bindShortcutsDialog, countToolControls, durationScale, formatClock, showModel, track } from '/assets/js/audio-tools.js';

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
const clock = (seconds) => formatClock(seconds, { decimals: 1 });
const { isLight, keepLight, lastCrash, working } = crashWatch('samplay');
const mb = (bytes) => Math.round(bytes / 1e6);

const HISTORY_LIMIT = maxHistoryLimit({
  deviceMemory: navigator.deviceMemory,
  userAgent: navigator.userAgent,
  maxTouchPoints: navigator.maxTouchPoints,
});

const state = {
  model: 'waiting', // waiting, downloading, preparing, ready, failed
  percent: 0,
  durationMode: 'seconds', // seconds | bars
  channelsMode: 'stereo', // stereo | mono
  trimStart: false,
  width: 100, // stereo M/S width percentage (0..150, 100 = identity)
  job: null, // { id, startedAt, completed, slots, sample, step, steps, stage, slug, channelsMode, seconds, targetFrames, lastStepAt }
  samples: Array(SAMPLE_COUNT).fill(null), // { buffer, latent, seed, slug, channelsMode, sr }
  pinned: Array(SAMPLE_COUNT).fill(false),
  history: [],
  takeComplete: false,
  saving: false,
  modelStartedAt: 0,
  light: isLight(), // one sample at a time, in smaller pieces, after a crash or a graphics error
};

let worker;
let exporter;
let shortcuts = null;
let lastGenFocus = null;
let genFromKeyboard = false;
let exportIdleTimer = null;
let exportSeq = 0;
let savingExt = '';
const EXPORT_IDLE_MS = 60_000;
const pendingExports = new Map();
let rows = [];
let jobs = 0;

// ---------------------------------------------------------------------------
// Analytics (privacy-safe: never sends prompt text or filenames)
// ---------------------------------------------------------------------------
const NETWORK_ERROR_RE = /fetch|network|HTTP|Incomplete|stalled|Load failed|input stream/i;
const errorCode = (message) => (/no-gpu/.test(message) ? 'no_webgpu'
  : /memory|allocat|device.*lost|lost.*device|instance reference/i.test(message) ? 'graphics'
    : NETWORK_ERROR_RE.test(message) ? 'network' : 'other');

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
  for (const mod of MODIFIERS) {
    const btn = el('button', { type: 'button', className: 'chip', textContent: mod.label });
    btn.dataset.cta = `mod_${mod.id}`;
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      $('prompt').value = toggleModifier($('prompt').value, mod.phrase);
      $('prompt').focus();
      updateForm();
    });
    $('modifiers').append(btn);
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

  for (const id of ['prompt', 'seconds', 'bars', 'bpm', 'key', 'note', 'seed']) {
    $(id).addEventListener('input', updateForm);
    $(id).addEventListener('change', updateForm);
  }
  $('prompt').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!$('generate').disabled) generate(undefined, undefined, { fromKeyboard: true });
    }
  });
  $('generate').addEventListener('click', (event) => generate(undefined, undefined, { fromKeyboard: event.detail === 0 }));
  $('cancel').addEventListener('click', cancel);
  $('model-load').addEventListener('click', () => loadModel());
  $('seed-clear').addEventListener('click', () => {
    $('seed').value = '';
    $('seed').focus();
    updateForm();
  });

  $('loop').addEventListener('click', () => setLoopMode(!player.loop));
  $('trim-start').addEventListener('click', () => setTrimStart(!state.trimStart));
  $('undo-take').addEventListener('click', restorePreviousTake);
  $('pitch').addEventListener('input', () => setPitch(Number($('pitch').value)));
  $('pitch').addEventListener('dblclick', () => setPitch(0));
  $('pitch').addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === '0' || event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setPitch(0);
    }
  });
  $('pitch-reset').addEventListener('click', () => setPitch(0));
  $('width').addEventListener('input', () => setWidth(Number($('width').value), { commit: false }));
  $('width').addEventListener('change', () => setWidth(Number($('width').value), { commit: true }));
  $('width').addEventListener('dblclick', () => setWidth(100, { commit: true }));
  $('width').addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === '0' || event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setWidth(100, { commit: true });
    }
  });
  $('width-reset').addEventListener('click', () => setWidth(100, { commit: true }));

  $('error-dismiss').addEventListener('click', () => showError(''));
  shortcuts = bindShortcutsDialog($('shortcuts-dialog'), {
    trigger: $('shortcuts-btn'),
    closeButton: $('shortcuts-close'),
  });

  document.addEventListener('keydown', (event) => {
    if (shortcuts.isOpen()) {
      if (!event.isComposing && event.keyCode !== 229 && !event.metaKey && !event.ctrlKey && !event.altKey
        && (event.key === '?' || event.key === 'Escape')) {
        event.preventDefault();
        if (!event.repeat) shortcuts.close();
      }
      return;
    }
    const action = resolveShortcutAction(event, {
      samples: state.samples,
      activeIndex: player.activeIndex,
      playing: player.playing,
      loopDisabled: $('loop').disabled,
    });
    if (!action) return;
    event.preventDefault();
    if (event.repeat) return;
    if (action.type === 'toggle') player.toggle(action.index);
    else if (action.type === 'pause') player.pause();
    else if (action.type === 'loop') setLoopMode(!player.loop);
    else if (action.type === 'help') shortcuts.open(document.activeElement);
  });

  $('pitch').setAttribute('aria-valuetext', formatPitchText(0));
  $('pitch-reset').setAttribute('aria-label', 'Pitch 0 semitones (original)');
  $('width').setAttribute('aria-valuetext', formatWidthText(100));
  $('width-reset').setAttribute('aria-label', 'Stereo width 100% (original stereo)');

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

function setPitch(semitones) {
  if (state.saving) return;
  const st = Number.isFinite(semitones) ? Math.max(-12, Math.min(12, Math.round(semitones))) : 0;
  const changed = st !== player.semitones;
  $('pitch').value = String(st);
  $('pitch').setAttribute('aria-valuetext', formatPitchText(st));
  $('pitch-reset').textContent = `${st > 0 ? '+' : ''}${st} st`;
  $('pitch-reset').setAttribute('aria-label', st === 0
    ? 'Pitch 0 semitones (original)'
    : `Reset pitch from ${formatPitchText(st)} to 0 semitones`);
  player.setPitch(st);
  $('pitch-reset').disabled = !state.samples.some(Boolean) || st === 0;
  if (changed) {
    for (const sample of state.samples) if (sample) sample.sizes = {};
    updateActions();
  }
}

function getTrimmedBuffer(sample) {
  if (!sample) return null;
  if (!sample.trimmedBuffer) {
    const base = Array.from({ length: sample.buffer.numberOfChannels }, (_, c) => sample.buffer.getChannelData(c));
    const trimmed = trimLeadingSilence(base, sample.sr || SR);
    if (trimmed === base) {
      sample.trimmedBuffer = sample.buffer;
    } else {
      try {
        const buf = new AudioBuffer({ numberOfChannels: trimmed.length, length: trimmed[0].length, sampleRate: sample.sr || SR });
        trimmed.forEach((ch, c) => buf.copyToChannel(ch, c));
        sample.trimmedBuffer = buf;
      } catch {
        return sample.buffer;
      }
    }
  }
  return sample.trimmedBuffer;
}

function getActiveBuffer(sample) {
  if (!sample) return null;
  return state.trimStart ? getTrimmedBuffer(sample) : sample.buffer;
}

function getLoopBuffer(sample) {
  if (!sample) return null;
  if (state.trimStart) {
    if (!sample.trimmedLoopBuffer) {
      const tb = getTrimmedBuffer(sample);
      if (tb === sample.buffer) {
        sample.trimmedLoopBuffer = getRawLoopBuffer(sample);
      } else {
        try {
          const chs = Array.from({ length: tb.numberOfChannels }, (_, c) => tb.getChannelData(c).slice());
          const unFaded = sample.loopPatch?.unFadedEnd;
          if (unFaded && unFaded.length === chs.length) {
            for (let c = 0; c < chs.length; c++) {
              const tail = unFaded[c];
              if (tail && tail.length <= chs[c].length) chs[c].set(tail, chs[c].length - tail.length);
            }
          }
          const seamless = makeSeamlessLoop(chs, sample.sr || SR);
          const buf = new AudioBuffer({ numberOfChannels: seamless.length, length: seamless[0].length, sampleRate: sample.sr || SR });
          seamless.forEach((ch, c) => buf.copyToChannel(ch, c));
          sample.trimmedLoopBuffer = buf;
        } catch {
          return tb;
        }
      }
    }
    return sample.trimmedLoopBuffer;
  }
  return getRawLoopBuffer(sample);
}

function getRawLoopBuffer(sample) {
  if (!sample) return null;
  if (!sample.loopBuffer) {
    try {
      const base = Array.from({ length: sample.buffer.numberOfChannels }, (_, c) => sample.buffer.getChannelData(c));
      const seamless = applyLoopPatch(base, sample.loopPatch);
      const buf = new AudioBuffer({ numberOfChannels: seamless.length, length: seamless[0].length, sampleRate: sample.sr || SR });
      seamless.forEach((ch, c) => buf.copyToChannel(ch, c));
      sample.loopBuffer = buf;
    } catch {
      return sample.buffer;
    }
  }
  return sample.loopBuffer;
}

function clearWidthCache(sample) {
  if (!sample) return;
  sample.widthBuffer = null;
  sample.widthKey = '';
  sample.widthShotDirty = false;
}

function getRenderedBuffer(sample, { forLoop = false } = {}) {
  if (!sample) return null;
  const base = forLoop ? getLoopBuffer(sample) : getActiveBuffer(sample);
  if (!base || state.width === 100 || base.numberOfChannels !== 2) {
    if (state.width === 100) clearWidthCache(sample);
    return base;
  }
  // Keep a single lazy width slot per sample instead of caching 4 full stereo AudioBuffers.
  const key = `${forLoop ? 'loop' : 'shot'}:${state.trimStart ? 't' : 'r'}:${state.width}`;
  if (sample.widthKey !== key || !sample.widthBuffer) {
    try {
      const chs = [base.getChannelData(0), base.getChannelData(1)];
      const widened = applyStereoWidth(chs, state.width / 100);
      const buf = new AudioBuffer({ numberOfChannels: 2, length: widened[0].length, sampleRate: sample.sr || SR });
      widened.forEach((ch, c) => buf.copyToChannel(ch, c));
      sample.widthKey = key;
      sample.widthBuffer = buf;
    } catch {
      return base;
    }
  }
  return sample.widthBuffer;
}

let widthRaf = 0;
function syncStereoBuffers({ activeOnly = false } = {}) {
  state.samples.forEach((sample, i) => {
    if (!sample || sample.buffer.numberOfChannels !== 2) return;
    if (activeOnly && player.activeIndex !== i) {
      // Release stale widened AudioBuffer references on inactive rows; prepareBuffer rebuilds lazily on play.
      clearWidthCache(sample);
      sample.widthShotDirty = state.width !== 100;
      player.buffers[i] = getActiveBuffer(sample);
      player.loopBuffers[i] = null;
      return;
    }
    const shot = getRenderedBuffer(sample);
    const loop = player.loop ? getRenderedBuffer(sample, { forLoop: true }) : null;
    sample.widthShotDirty = false;
    player.buffers[i] = shot;
    player.loopBuffers[i] = loop;
    if (player.activeIndex === i && player.playing) {
      player.play(i, player.timeOf(i));
    }
  });
}

function prepareSampleBuffer(index) {
  const sample = state.samples[index];
  if (!sample || sample.buffer.numberOfChannels !== 2) return;
  if (player.loop && player.buffers[index]) {
    player.loopBuffers[index] = getRenderedBuffer(sample, { forLoop: true });
    return;
  }
  sample.widthShotDirty = false;
  player.buffers[index] = getRenderedBuffer(sample);
  player.loopBuffers[index] = player.loop ? getRenderedBuffer(sample, { forLoop: true }) : null;
}

function cancelWidthRaf() {
  if (widthRaf) {
    cancelAnimationFrame(widthRaf);
    widthRaf = 0;
  }
}

function setWidth(percent, { commit = true } = {}) {
  if (state.saving) return;
  const w = Number.isFinite(percent) ? Math.max(0, Math.min(150, Math.round(percent))) : 100;
  const changed = w !== state.width;
  state.width = w;
  $('width').value = String(w);
  $('width').setAttribute('aria-valuetext', formatWidthText(w));
  $('width-reset').textContent = `${w}%`;
  $('width-reset').setAttribute('aria-label', w === 100
    ? 'Stereo width 100% (original stereo)'
    : `Reset stereo width from ${formatWidthText(w)} to 100%`);
  const hasStereo = state.samples.some((s) => s?.buffer?.numberOfChannels === 2);
  $('width-reset').disabled = !hasStereo || w === 100;
  if (changed) {
    for (const sample of state.samples) if (sample && sample.buffer.numberOfChannels === 2) sample.sizes = {};
    updateActions();
  }
  cancelWidthRaf();
  if (commit) {
    syncStereoBuffers({ activeOnly: false });
  } else {
    widthRaf = requestAnimationFrame(() => {
      widthRaf = 0;
      syncStereoBuffers({ activeOnly: true });
    });
  }
}

function setTrimStart(enabled) {
  if (state.saving) return;
  cancelWidthRaf();
  state.trimStart = Boolean(enabled);
  $('trim-start').setAttribute('aria-pressed', String(state.trimStart));
  state.samples.forEach((sample, i) => {
    if (!sample) return;
    sample.sizes = {};
    clearWidthCache(sample);
    player.setBuffer(i, getRenderedBuffer(sample), player.loop ? getRenderedBuffer(sample, { forLoop: true }) : null);
    renderRow(i);
  });
  updateActions();
}

function setLoopMode(enabled) {
  if (state.saving) return;
  cancelWidthRaf();
  const changed = Boolean(enabled) !== player.loop;
  state.samples.forEach((sample, i) => {
    if (!sample) return;
    if (enabled) player.loopBuffers[i] = getRenderedBuffer(sample, { forLoop: true });
    else if (sample.buffer.numberOfChannels === 2 && (sample.widthShotDirty || !player.buffers[i])) {
      sample.widthShotDirty = false;
      player.buffers[i] = getRenderedBuffer(sample);
    }
  });
  player.setLoop(enabled);
  $('loop').setAttribute('aria-pressed', String(player.loop));
  if (changed) {
    for (const sample of state.samples) if (sample) sample.sizes = {};
    updateActions();
  }
}

function readSpec() {
  const bpmEl = $('bpm');
  return composePrompt({
    prompt: $('prompt').value,
    bpm: bpmEl.validity?.badInput ? NaN : bpmEl.value.trim(),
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
  const seedSpec = parseSeedInput($('seed').value);
  const ready = state.model === 'ready';
  const busy = Boolean(state.job);
  const prompt = $('prompt').value.trim();

  $('prompt-summary').textContent = spec.error ? '' : spec.summary;
  const promptNote = $('prompt-note');
  const durationDrifted = !spec.error && state.samples.some((s) => {
    if (!s?.seconds) return false;
    const diff = Math.abs(spec.seconds - s.seconds);
    return diff > 1.5 || diff / s.seconds > 0.35;
  });
  if (spec.likelyTruncated) {
    promptNote.textContent = spec.tagsText
      ? 'Long prompt — extra words may be trimmed, while tempo, key and note are kept.'
      : 'Long prompt — words at the end may be trimmed to fit the model limit.';
    promptNote.hidden = false;
  } else if (durationDrifted) {
    promptNote.textContent = 'Duration changed from the current samples — Generate similar works best near the same length.';
    promptNote.hidden = false;
  } else {
    promptNote.textContent = '';
    promptNote.hidden = true;
  }
  showDuration(spec.seconds);
  $('control-error').textContent = spec.error || seedSpec.error || '';
  const pinnedCount = state.samples.filter((s, i) => s && state.pinned[i]).length;
  const freshCount = SAMPLE_COUNT - pinnedCount;
  const allPinned = ready && freshCount === 0;
  if (ready) {
    const nextLabel = allPinned
      ? 'All 4 samples pinned'
      : `Generate ${freshCount} ${freshCount === 1 ? 'sample' : 'samples'}`;
    const labelEl = $('generate-label');
    if (labelEl.textContent !== nextLabel) labelEl.textContent = nextLabel;
  }
  const blocked = !ready || busy || state.saving || !prompt || Boolean(spec.error) || Boolean(seedSpec.error);
  $('generate').disabled = blocked || allPinned;
  rows.forEach((row, i) => {
    row.variations.forEach((button) => { button.disabled = blocked || allPinned || !state.samples[i]; });
    row.pin.disabled = busy || state.saving || !state.samples[i];
    const isPinned = Boolean(state.samples[i] && state.pinned[i]);
    row.pin.setAttribute('aria-pressed', String(isPinned));
    row.pin.setAttribute('aria-label', `${isPinned ? 'Unpin' : 'Pin'} sample ${i + 1}`);
    const nextPinText = isPinned ? 'Pinned' : 'Pin';
    if (row.pinLabel.textContent !== nextPinText) row.pinLabel.textContent = nextPinText;
    row.node.classList.toggle('is-pinned', isPinned);
  });

  for (const id of ['prompt', 'seconds', 'bars', 'bpm', 'key', 'note', 'seed', 'mode-seconds', 'mode-bars', 'ch-stereo', 'ch-mono']) {
    $(id).disabled = busy;
  }
  $('seed-clear').hidden = !$('seed').value.trim();
  $('seed-clear').disabled = busy;
  $('random-prompt').disabled = busy;
  $('presets').querySelectorAll('button').forEach((chip, i) => {
    chip.disabled = busy;
    chip.setAttribute('aria-pressed', String(prompt === PRESETS[i].prompt));
  });
  $('modifiers').querySelectorAll('button').forEach((chip, i) => {
    chip.disabled = busy;
    chip.setAttribute('aria-pressed', String(hasModifier(prompt, MODIFIERS[i].phrase)));
  });

  $('gen-note').classList.toggle('sr-only', Boolean(prompt) && ready && !allPinned);
  $('gen-note').textContent = busy || state.model === 'failed' ? ''
    : !prompt ? 'Describe a sound or choose a sample prompt.'
    : state.model === 'waiting' ? 'Load the model to generate samples.'
    : !ready ? 'Waiting for the model to generate samples.'
    : allPinned ? 'Unpin a sample to generate a new one.' : '';
}

// ---------------------------------------------------------------------------
// Model lifecycle
// ---------------------------------------------------------------------------
const isExportCrash = (stage) => stage === 'export' || (typeof stage === 'string' && stage.startsWith('export:'));

function syncWorkingStage() {
  if (state.saving) {
    if (savingExt) working(`export:${savingExt}`);
    else working('export');
  } else if (state.job) working(state.job.stage || 'condition');
  else if (state.model === 'downloading' || state.model === 'preparing') working(state.model);
  else working(null);
}

function setModel(name, title, note = '', percent = state.percent) {
  Object.assign(state, { model: name, percent });
  syncWorkingStage();
  showModel(name, title, note, percent);
  $('generate-label').textContent = name === 'ready' ? 'Generate 4 samples' : 'Generate (waiting for model)';
  updateForm();
}

const FAILURES = [
  [/no-gpu/, 'Samplay needs WebGPU, which this browser or graphics card does not offer. Try the current Chrome, Edge or Safari on a computer. An iPhone needs iOS 26 or later.'],
  [/memory|allocat|device.*lost|lost.*device|instance reference/i, 'The graphics processor ran out of memory or stopped. Samplay will now use a lighter, slower mode. Close other tabs and apps, then try again.'],
  [NETWORK_ERROR_RE, 'The model could not be downloaded. Check your connection and try again. Finished parts are kept.'],
];
function explain(message) {
  const known = FAILURES.find(([pattern]) => pattern.test(message))?.[1] || 'Something went wrong. Try again, or reload the page.';
  // The first line is enough to report a problem from a screenshot.
  return message === 'no-gpu' ? known : `${known} Details: ${message.split('\n')[0].slice(0, 160)}`;
}

function explainCrash(stage) {
  if (isExportCrash(stage)) {
    return 'The page stopped while exporting a sample, probably out of memory. '
      + 'Try a smaller format (like FLAC or 16-bit WAV) or download one sample at a time.';
  }
  const doing = stage === 'downloading' || stage === 'preparing' ? 'loading the model' : 'generating';
  return `The page stopped while ${doing}, probably out of memory. `
    + 'Load the model to try again in a lighter, slower mode. '
    + `If it stops again, ${IN_APP ? `open this page in ${BROWSER} or` : 'open this page'} on a computer.`;
}

function showError(text) {
  $('error-text').textContent = text;
  $('error').hidden = !text;
}

function loadModel({ keepError = false } = {}) {
  if (state.job) {
    endJob();
    for (let i = 0; i < SAMPLE_COUNT; i++) renderRow(i);
  }
  worker?.terminate();
  worker = null;
  if (!keepError) showError('');
  state.modelStartedAt = performance.now();
  setModel('downloading', 'Loading the model', '', 0);
  const isIpad = (navigator.maxTouchPoints || 0) > 1 && /Macintosh/i.test(navigator.userAgent);
  const workerName = state.light ? 'light' : isIpad ? 'ipad' : '';
  let nextWorker;
  try {
    nextWorker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module', name: workerName });
  } catch (error) {
    receive.error({ loading: true, message: error?.message || 'the model could not start' });
    return;
  }
  worker = nextWorker;
  worker.onmessage = ({ data }) => {
    if (worker !== nextWorker) return;
    if (data && typeof data === 'object') receive[data.type]?.(data);
  };
  worker.onerror = (event) => {
    if (worker !== nextWorker) return;
    event.preventDefault();
    receive.error({ loading: !state.job, id: state.job?.id, message: event.message || 'the model could not start' });
  };
  worker.onmessageerror = () => {
    if (worker !== nextWorker) return;
    receive.error({ loading: !state.job, id: state.job?.id, message: 'could not read message from the model worker' });
  };
}

const receive = {
  download({ loaded, total }) {
    if (state.model !== 'downloading') return;
    const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
    const safeLoaded = Number.isFinite(loaded) ? Math.max(0, Math.min(loaded, safeTotal)) : 0;
    setModel(
      'downloading',
      'Loading the model',
      safeTotal > 0 ? `${mb(safeLoaded)} of ${mb(safeTotal)} MB · Saved for next time` : 'Saved for next time',
      safeTotal > 0 ? Math.min(100, (100 * safeLoaded) / safeTotal) : 0,
    );
  },
  preparing() {
    if (state.model !== 'downloading' && state.model !== 'preparing') return;
    setModel('preparing', 'Preparing the model', 'Loading onto your graphics card…', 100);
  },
  ready() {
    if (state.model !== 'downloading' && state.model !== 'preparing') return;
    setModel('ready', 'Model ready', '', 100);
    track('samplay_model', { result: 'complete', duration_seconds: (performance.now() - state.modelStartedAt) / 1000 });
  },
  progress(data) {
    if (data.id !== state.job?.id) return;
    const now = performance.now();
    const prevStep = state.job.step;
    state.job.sample = data.sample;
    state.job.step = data.step;
    state.job.steps = data.totalSteps;
    state.job.stage = data.stage;
    // Anchor steady-step ETA after step 1 finishes so cold shader compilation does not skew it.
    if (data.stage === 'diffuse' && prevStep === 1 && data.step === 2 && !state.job.steadyAt) {
      state.job.steadyAt = now;
      state.job.steadyStep = data.step;
      state.job.steadyUnits = calcDoneUnits(state.job);
    }
    syncWorkingStage();
    state.job.lastUpdateAt = now;
    showWork();
  },
  sample(data) {
    if (data.id !== state.job?.id) return;
    const { seed, channels, loopPatch, sr, latent } = data;
    if (!Array.isArray(channels) || !channels.length || !channels[0]?.length || !Number.isFinite(sr) || sr <= 0) {
      receive.error({ loading: false, id: data.id, message: 'Decoded sample audio was empty or invalid.' });
      return;
    }
    const index = state.job.slots[data.index];
    if (!Number.isInteger(index) || index < 0 || index >= SAMPLE_COUNT) return;
    let buffer;
    try {
      buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: sr });
      channels.forEach((ch, c) => buffer.copyToChannel(ch, c));
    } catch (error) {
      receive.error({ loading: false, id: data.id, message: error?.message || 'memory allocation failed' });
      return;
    }
    const sample = {
      buffer,
      loopPatch: loopPatch || null,
      loopBuffer: null,
      latent,
      seed,
      sizes: {},
      slug: state.job.slug,
      channelsMode: channels.length === 1 ? 'mono' : 'stereo',
      seconds: state.job.seconds,
      bpm: state.job.bpm,
      bars: state.job.bars,
      key: state.job.key,
      note: state.job.note,
      prompt: state.job.prompt,
      sr,
    };
    state.samples[index] = sample;
    state.job.completed += 1;
    player.setBuffer(index, getRenderedBuffer(sample), player.loop ? getRenderedBuffer(sample, { forLoop: true }) : null);
    renderRow(index);
    showWork();
    updateActions();
  },
  done({ id }) {
    if (id !== state.job?.id) return;
    const elapsed = (performance.now() - state.job.startedAt) / 1000;
    const method = state.job.channelsMode;
    endJob();
    state.takeComplete = true;
    // The panel stays with the result: hiding it would pull the samples up from under the pointer.
    $('work').hidden = false;
    $('work').classList.add('is-done');
    $('work-bar').firstElementChild.style.width = '100%';
    $('work-bar').setAttribute('aria-valuenow', '100');
    const doneMsg = `Done in ${elapsed.toFixed(1)} s`;
    $('work-stage').textContent = doneMsg;
    $('work-live').textContent = doneMsg;
    $('work-meta').textContent = '';
    track('samplay_generate', { result: 'complete', duration_seconds: elapsed, method });
    updateActions();
    restoreGenFocus({ toResults: true });
  },
  error({ loading, id, message }) {
    if (isStaleJobError({ loading, id }, state.job?.id ?? 0)) return;
    if (message !== 'no-gpu') console.error(message);
    const code = errorCode(message);
    if (code === 'graphics') {
      state.light = true;
      keepLight();
    }
    let hadJob = false;
    if (loading) {
      track('samplay_model', { result: 'error', error_code: code, action: state.model, duration_seconds: (performance.now() - state.modelStartedAt) / 1000 });
    } else if (state.job) {
      hadJob = true;
      track('samplay_generate', { result: 'error', error_code: code, action: state.job.stage, duration_seconds: (performance.now() - state.job.startedAt) / 1000, method: state.job.channelsMode });
      endJob();
      for (let i = 0; i < SAMPLE_COUNT; i++) renderRow(i);
    }
    worker?.terminate();
    worker = null;
    setModel('failed', message === 'no-gpu' ? 'This browser cannot run the model' : 'The model is not loaded', '', 0);
    showError(explain(message));
    updateActions();
    if (hadJob) restoreGenFocus();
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
    const sub = el('button', { type: 'button', className: 'sample-sub num seed-btn', textContent: '', disabled: true });
    sub.dataset.cta = 'copy_seed';
    sub.title = 'Click to copy and reuse this seed';
    sub.addEventListener('click', () => {
      const sample = state.samples[i];
      if (!sample) return;
      const seedText = String(sample.seed);
      $('seed').value = seedText;
      updateForm();
      const lockedMsg = `Seed #${seedText} locked in Seed.`;
      $('gen-note').classList.remove('sr-only');
      $('gen-note').textContent = lockedMsg;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(seedText).then(() => {
          if ($('seed').value === seedText && $('gen-note').textContent === lockedMsg) {
            $('gen-note').textContent = `Seed #${seedText} copied and locked in Seed.`;
          }
        }).catch(() => {});
      }
    });
    const pinLabel = el('span', { textContent: 'Pin' });
    const pin = el('button', { type: 'button', className: 'pin-btn', disabled: true }, pinLabel);
    pin.dataset.cta = 'pin';
    pin.setAttribute('aria-pressed', 'false');
    pin.setAttribute('aria-label', `Pin sample ${i + 1}`);
    pin.insertAdjacentHTML('afterbegin', '<svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>');
    pin.addEventListener('click', () => {
      if (!state.samples[i] || state.job || state.saving) return;
      state.pinned[i] = !state.pinned[i];
      updateForm();
    });
    const meta = el('div', { className: 'sample-meta' }, name, sub, pin);

    const canvas = el('canvas');
    const head = el('i', { className: 'sample-head' });
    const paper = el('div', { className: 'sample-paper', tabIndex: -1 }, canvas, head);
    paper.dataset.cta = 'seek';
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', `Position in sample ${i + 1}`);
    paper.setAttribute('aria-disabled', 'true');
    paper.setAttribute('aria-valuemin', '0');
    paper.setAttribute('aria-valuemax', '0');
    let drag = null;
    let scrubRaf = 0;
    let pendingScrubX = 0;
    let suppressClick = false;
    const cancelScrub = () => {
      if (!scrubRaf) return;
      cancelAnimationFrame(scrubRaf);
      scrubRaf = 0;
    };
    const seekAtClientX = (sample, clientX) => {
      const rect = paper.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const dur = getActiveBuffer(sample).duration;
      const pos = frac * dur;
      const endGuard = Math.max(0, dur - 0.03);
      if (drag?.scrubbing && !player.loop) {
        if (player.playing && player.activeIndex === i && pos >= endGuard) {
          drag.stoppedAtEnd = true;
          player.seek(i, pos);
          return;
        }
        if (drag.stoppedAtEnd && !player.playing && pos < endGuard) {
          drag.stoppedAtEnd = false;
          player.play(i, pos);
          return;
        }
        if (pos < endGuard) drag.stoppedAtEnd = false;
      }
      player.seek(i, pos);
    };
    const endDrag = (event, cancelled) => {
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      cancelScrub();
      if (drag.scrubbing) {
        if (!cancelled) {
          suppressClick = true;
          const sample = state.samples[i];
          if (sample && event) seekAtClientX(sample, event.clientX);
        }
        try { paper.releasePointerCapture?.(drag.pointerId); } catch {}
        paper.classList.remove('is-scrubbing');
      }
      drag = null;
    };
    paper.addEventListener('pointerdown', (event) => {
      const sample = state.samples[i];
      if (!sample || (event.pointerType === 'mouse' && event.button !== 0)) return;
      suppressClick = false;
      drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, scrubbing: false };
    });
    paper.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (event.pointerType === 'mouse' && !event.buttons) {
        endDrag(event, true);
        return;
      }
      const sample = state.samples[i];
      if (!sample) { endDrag(event, true); return; }
      if (!drag.scrubbing) {
        const dx = Math.abs(event.clientX - drag.startX);
        const dy = Math.abs(event.clientY - drag.startY);
        if (dy > 8 && dy >= dx) { drag = null; return; }
        if (dx <= 8) return;
        drag.scrubbing = true;
        drag.stoppedAtEnd = false;
        try { paper.setPointerCapture?.(event.pointerId); } catch {}
        paper.classList.add('is-scrubbing');
      }
      event.preventDefault();
      pendingScrubX = event.clientX;
      if (!scrubRaf) {
        scrubRaf = requestAnimationFrame(() => {
          scrubRaf = 0;
          const active = state.samples[i];
          if (active && drag?.scrubbing) seekAtClientX(active, pendingScrubX);
        });
      }
    });
    paper.addEventListener('pointerup', (event) => endDrag(event, false));
    paper.addEventListener('pointercancel', (event) => endDrag(event, true));
    paper.addEventListener('lostpointercapture', (event) => endDrag(event, true));
    paper.addEventListener('click', (event) => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      const sample = state.samples[i];
      if (!sample || event.button) return;
      player.play(i);
    });
    paper.addEventListener('keydown', (event) => {
      const sample = state.samples[i];
      if (!sample) return;
      const action = resolveWaveformKey(event, player.timeOf(i), getActiveBuffer(sample).duration);
      if (!action) return;
      event.preventDefault();
      if (action.type === 'seek') player.seek(i, action.time);
      else if (!event.repeat) player.toggle(i);
    });

    const time = el('span', { className: 'sample-time num', textContent: '—' });

    const downloads = downloadGroup(SAMPLE_FORMATS, `sample ${i + 1}`, 'download', format => saveSamples(format, i));
    const variations = VARIATIONS.map(({ id, label, keep, aria }) => {
      const button = el('button', { type: 'button', textContent: label, title: `Keeps ${keep * 100}% of this sample` });
      button.dataset.cta = id;
      button.setAttribute('aria-label', aria(i + 1));
      addIcon(button, 'wand');
      button.addEventListener('click', (event) => generate(i, 1 - keep, { fromKeyboard: event.detail === 0 }));
      return button;
    });
    const node = el('li', { className: 'sample-row is-empty' }, playBtn, meta, paper, time, downloads, el('div', { className: 'variations' }, ...variations));
    node.style.setProperty('--ink-row', color);

    return { index: i, node, playBtn, sub, pin, pinLabel, paper, head, time, downloads, variations, cancelScrub, wave: new Wave(canvas, color) };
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
    const activeBuf = getActiveBuffer(sample);
    row.wave.setBuffer(activeBuf);
    row.sub.textContent = `${sample.channelsMode} · #${sample.seed}`;
    row.sub.disabled = false;
    row.sub.setAttribute('aria-label', `${sample.channelsMode}, seed ${sample.seed}. Copy seed into Seed field`);
    row.paper.tabIndex = 0;
    row.paper.removeAttribute('aria-disabled');
    row.paper.setAttribute('aria-valuemax', activeBuf.duration.toFixed(1));
  } else {
    row.wave.setBuffer(null);
    row.sub.textContent = pending ? 'Generating…' : '';
    row.sub.disabled = true;
    row.sub.removeAttribute('aria-label');
    row.paper.tabIndex = -1;
    row.paper.setAttribute('aria-disabled', 'true');
    row.paper.setAttribute('aria-valuemax', '0');
  }
  updatePlayheads();
}

/** Fills every row, or, given a sample to start from, keeps its row and fills the others with variations that start from it mixed with `noise`. */
function generate(sourceIndex, noise, { fromKeyboard = false } = {}) {
  const spec = readSpec();
  const seedSpec = parseSeedInput($('seed').value);
  if (spec.error || seedSpec.error || !spec.text || state.saving || state.model !== 'ready' || state.job) return;
  const source = state.samples[sourceIndex];
  const slots = Array.from({ length: SAMPLE_COUNT }, (_, i) => i)
    .filter((i) => {
      const sample = state.samples[i];
      return !sample || (sample !== source && !state.pinned[i]);
    });
  if (!slots.length) {
    $('gen-note').classList.remove('sr-only');
    $('gen-note').textContent = 'Unpin a sample to generate variations.';
    return;
  }
  const activeEl = document.activeElement;
  genFromKeyboard = Boolean(fromKeyboard);
  lastGenFocus = genFromKeyboard && activeEl?.closest?.('.tool-studio') ? activeEl : null;
  showError('');
  cancelWidthRaf();
  player.stop();
  if (state.takeComplete) {
    state.history = pushTake(state.history, state.samples, HISTORY_LIMIT);
  }
  state.takeComplete = false;
  state.samples = state.samples.map((sample, i) => (sample && (sample === source || state.pinned[i]) ? sample : null));
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    if (!state.samples[i]) {
      player.buffers[i] = null;
      player.loopBuffers[i] = null;
    }
  }
  ensureRows();
  $('results').hidden = false;
  const usedSeeds = new Set(
    state.samples
      .filter((s) => s && s.prompt === spec.baseText && s.seconds === spec.seconds
        && s.bpm === spec.bpm && s.key === spec.key && s.note === spec.note && s.channelsMode === spec.channelsMode)
      .map((s) => s.seed),
  );
  const seeds = seedSpec.seed !== null
    ? resolveSeeds(slots.length + usedSeeds.size, seedSpec.seed).filter((s) => !usedSeeds.has(s)).slice(0, slots.length)
    : resolveSeeds(slots.length, null);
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
    bpm: spec.bpm,
    bars: spec.bars,
    key: spec.key,
    note: spec.note,
    prompt: spec.baseText,
    targetFrames: spec.targetFrames,
  };
  syncWorkingStage();
  for (let i = 0; i < SAMPLE_COUNT; i++) renderRow(i);
  $('work').hidden = false;
  $('work').classList.remove('is-done');
  state.job.timer = setInterval(showWork, 400);
  showWork();
  updateActions();

  track('samplay_generate_start', { method: spec.channelsMode, duration_seconds: spec.seconds });
  try {
    worker.postMessage({
      type: 'generate',
      id: state.job.id,
      promptText: spec.text,
      baseText: spec.baseText,
      tagsText: spec.tagsText,
      seconds: spec.seconds,
      targetFrames: spec.targetFrames,
      channelsMode: spec.channelsMode,
      seeds,
      from: source?.latent,
      noise,
    });
  } catch (error) {
    receive.error({ loading: false, id: state.job.id, message: error?.message || String(error) });
  }
}

const DIFFUSE_WEIGHT = 2;

function calcDoneUnits(job) {
  const count = job.slots.length;
  if (job.stage === 'decode') return job.steps * DIFFUSE_WEIGHT + job.completed;
  if (job.stage === 'diffuse') {
    if (job.sample === 0) return job.step * DIFFUSE_WEIGHT;
    const totalStepsAll = Math.max(1, count * job.steps);
    const doneSteps = (Math.max(1, job.sample) - 1) * job.steps + job.step;
    return (doneSteps / totalStepsAll) * job.steps * DIFFUSE_WEIGHT;
  }
  return 0;
}

function showWork() {
  const job = state.job;
  if (!job) return;
  const now = performance.now();
  const elapsed = (now - job.startedAt) / 1000;
  // Batched diffusion = STEPS units (weighted heavier), plus 1 unit per decoded sample.
  const count = job.slots.length;
  const totalUnits = job.steps * DIFFUSE_WEIGHT + count;
  const doneUnits = calcDoneUnits(job);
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
  if (job.announcedStage !== job.stage) {
    job.announcedStage = job.stage;
    $('work-live').textContent = job.stage === 'condition'
      ? 'Reading prompt'
      : job.stage === 'decode'
        ? `Decoding ${count} ${count === 1 ? 'sample' : 'samples'}`
        : `Generating ${count} ${count === 1 ? 'sample' : 'samples'}`;
  }

  let eta = 0;
  if (job.steadyAt && doneUnits >= 2) {
    const anchor = Number.isFinite(job.steadyUnits) ? job.steadyUnits : job.steadyStep * DIFFUSE_WEIGHT;
    const steadyDone = Math.max(0, doneUnits - anchor);
    if (steadyDone > 0) {
      const steadyElapsed = (now - job.steadyAt) / 1000;
      eta = ((totalUnits - doneUnits) * steadyElapsed) / steadyDone;
    }
  }
  $('work-meta').textContent = eta >= 1
    ? `${Math.floor(percent)}% · about ${clock(eta)} left`
    : `${clock(elapsed)} elapsed`;
}

function endJob() {
  if (!state.job) return;
  clearInterval(state.job.timer);
  state.job = null;
  syncWorkingStage();
  $('work').hidden = true;
  $('work-live').textContent = '';
}

function restoreGenFocus({ toResults = false } = {}) {
  const prev = lastGenFocus;
  const fromKeyboard = genFromKeyboard;
  lastGenFocus = null;
  genFromKeyboard = false;
  const active = document.activeElement;
  const insideWork = Boolean(active && $('work').contains(active));
  const focusLost = !active || active === document.body || insideWork;
  if (!focusLost || (!fromKeyboard && !insideWork)) return;
  const target = toResults && !$('results').hidden
    ? $('results-heading')
    : (fromKeyboard && prev?.isConnected && !prev.disabled && prev !== $('generate') && !$('work').contains(prev))
      ? prev
      : !$('results').hidden
        ? $('results-heading')
        : !$('prompt').disabled
          ? $('prompt')
          : null;
  target?.focus({ preventScroll: true });
}

function restorePreviousTake() {
  if (state.job || state.saving || !state.history.length) return;
  const canSwap = state.takeComplete && state.samples.some(Boolean);
  const { take, history } = canSwap
    ? swapTake(state.history, state.samples, HISTORY_LIMIT)
    : popTake(state.history);
  if (!take) return;
  cancelWidthRaf();
  state.history = history;
  state.takeComplete = true;
  state.pinned.fill(false);
  player.stop();
  state.samples = take;
  ensureRows();
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const sample = state.samples[i];
    if (sample) sample.sizes = {};
    player.setBuffer(i, getRenderedBuffer(sample), sample && player.loop ? getRenderedBuffer(sample, { forLoop: true }) : null);
    renderRow(i);
  }
  updateActions();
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
  restoreGenFocus();
}

// ---------------------------------------------------------------------------
// Playback & UI sync
// ---------------------------------------------------------------------------
const player = new SamplePlayer(updatePlayheads, { prepareBuffer: prepareSampleBuffer });

function updatePlayheads() {
  rows.forEach((row, i) => {
    const sample = state.samples[i];
    const active = player.activeIndex === i && Boolean(sample);
    const playing = active && player.playing;
    row.node.classList.toggle('is-playing', playing);
    row.playBtn.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} sample ${i + 1}`);
    if (!sample) {
      if (row.lastLabel !== '—') {
        row.lastLabel = '—';
        row.time.textContent = '—';
      }
      if (row.lastLeft !== '0%') {
        row.lastLeft = '0%';
        row.head.style.left = '0%';
      }
      const emptyText = state.job ? 'Generating…' : 'Empty';
      if (row.lastValueNow !== '0' || row.lastValueText !== emptyText) {
        row.lastValueNow = '0';
        row.lastValueText = emptyText;
        row.paper.setAttribute('aria-valuenow', '0');
        row.paper.setAttribute('aria-valuetext', emptyText);
      }
      return;
    }
    const duration = getActiveBuffer(sample).duration;
    const t = active ? Math.max(0, Math.min(duration, player.timeOf(i))) : 0;
    const tText = t.toFixed(1);
    const dText = duration.toFixed(1);
    const label = `${tText} / ${dText} s`;
    if (row.lastLabel !== label) {
      row.lastLabel = label;
      row.time.textContent = label;
    }
    const leftPct = `${duration ? (100 * t) / duration : 0}%`;
    if (row.lastLeft !== leftPct) {
      row.lastLeft = leftPct;
      row.head.style.left = leftPct;
    }
    const valueText = `${tText} of ${dText} seconds`;
    if (row.lastValueNow !== tText || row.lastValueText !== valueText) {
      row.lastValueNow = tText;
      row.lastValueText = valueText;
      row.paper.setAttribute('aria-valuenow', tText);
      row.paper.setAttribute('aria-valuetext', valueText);
    }
  });
  cancelAnimationFrame(updatePlayheads.frame);
  if (player.playing) updatePlayheads.frame = requestAnimationFrame(updatePlayheads);
}

const allDownloads = downloadGroup(SAMPLE_FORMATS, 'all samples', 'download_all', format => saveSamples(format));
const zipFormat = el('select', { id: 'zip-format', ariaLabel: 'ZIP audio format' },
  el('option', { value: 'wav_24', textContent: 'WAV 24-bit', selected: true }),
  el('option', { value: 'wav_16', textContent: 'WAV 16-bit' }),
  el('option', { value: 'wav_32', textContent: 'WAV 32-bit float' }),
  el('option', { value: 'flac_16', textContent: 'FLAC 16-bit' }),
);
const zipLabel = el('span', { id: 'save-zip-label', textContent: 'Download all as ZIP' });
const zipButton = el('button', { id: 'save-zip', type: 'button' }, zipLabel);
zipButton.dataset.cta = 'download_zip';
addIcon(zipButton, 'download');
zipButton.addEventListener('click', () => saveZip(zipFormat.value));
const zipRow = el('div', { className: 'save-zip' }, zipFormat, zipButton);
$('save-all').append(allDownloads, zipRow);

function updateActions() {
  updateForm();
  const ready = state.samples.filter(Boolean);
  const hasStereo = ready.some((s) => s.buffer.numberOfChannels === 2);
  $('loop').disabled = !ready.length || state.saving;
  $('trim-start').disabled = !ready.length || state.saving;
  $('pitch').disabled = !ready.length || state.saving;
  $('pitch-reset').disabled = !ready.length || player.semitones === 0 || state.saving;
  $('width').disabled = !hasStereo || state.saving;
  $('width-reset').disabled = !hasStereo || state.width === 100 || state.saving;
  $('undo-take').hidden = !state.history.length;
  $('undo-take').disabled = Boolean(state.job) || state.saving;
  const rate = player.rate || 1;
  const viewBuffer = (sample) => {
    const active = getActiveBuffer(sample);
    if (Math.abs(rate - 1) < 1e-6) return active;
    return {
      numberOfChannels: active.numberOfChannels,
      sampleRate: active.sampleRate,
      length: Math.max(1, Math.round(active.length / rate)),
      duration: active.duration / rate,
    };
  };
  const viewSizes = (sample) => {
    if (Math.abs(rate - 1) < 1e-6 || sample.sizes?.flac_16) return sample.sizes;
    const baseEst = audioSize('flac_16', getActiveBuffer(sample));
    if (!baseEst?.bytes) return sample.sizes;
    const scaled = Math.max(42, Math.round(42 + (baseEst.bytes - 42) / rate));
    return { ...sample.sizes, flac_16: { bytes: scaled, estimated: true } };
  };
  const viewSamples = ready.map((sample) => ({ buffer: viewBuffer(sample), sizes: viewSizes(sample) }));
  rows.forEach((row, i) => {
    const sample = state.samples[i];
    row.downloads.hidden = !sample;
    if (sample) updateDownloads(row.downloads, [{ buffer: viewBuffer(sample), sizes: viewSizes(sample) }], state.saving);
  });
  $('save-all').hidden = Boolean(state.job) || ready.length < 2;
  if (!$('save-all').hidden) {
    updateDownloads(allDownloads, viewSamples, state.saving);
    zipFormat.disabled = state.saving;
    zipButton.disabled = state.saving;
  }
}

// ---------------------------------------------------------------------------
// WAV / FLAC export
// ---------------------------------------------------------------------------
function clearExporterIdle() {
  if (exportIdleTimer) {
    clearTimeout(exportIdleTimer);
    exportIdleTimer = null;
  }
}

function scheduleExporterIdle() {
  clearExporterIdle();
  if (pendingExports.size > 0 || !exporter) return;
  exportIdleTimer = setTimeout(() => {
    exportIdleTimer = null;
    if (pendingExports.size > 0 || !exporter) return;
    const idle = exporter;
    exporter = null;
    idle.terminate();
  }, EXPORT_IDLE_MS);
}

function failExporter(message) {
  clearExporterIdle();
  const broken = exporter;
  exporter = null;
  broken?.terminate();
  rejectPendingMap(pendingExports, new Error(message || 'the export worker stopped'));
}

function encodeSample(sample, format) {
  clearExporterIdle();
  exporter ||= (() => {
    const w = new Worker(new URL('./engine/export.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      if (exporter !== w) return;
      if (!data || typeof data !== 'object') return;
      const entry = pendingExports.get(data.id);
      if (!entry) return;
      pendingExports.delete(data.id);
      if (data.error) entry.reject(new Error(data.error));
      else entry.resolve(data.bytes);
      if (pendingExports.size === 0) scheduleExporterIdle();
    };
    w.onerror = (event) => {
      if (exporter !== w) return;
      event.preventDefault();
      failExporter(event.message || 'the export worker could not start');
    };
    w.onmessageerror = () => {
      if (exporter !== w) return;
      failExporter('could not read encoded audio from the export worker');
    };
    return w;
  })();

  const id = ++exportSeq;
  const sourceBuffer = getRenderedBuffer(sample, { forLoop: player.loop });
  const trimmed = sourceBuffer.length < sample.buffer.length;
  const channels = Array.from({ length: sourceBuffer.numberOfChannels }, (_, c) => sourceBuffer.getChannelData(c).slice());
  const meta = {
    loop: player.loop,
    note: sample.note || '',
    bpm: sample.bpm ?? null,
    bars: trimmed ? null : (sample.bars ?? null),
    title: sample.prompt || sample.slug || '',
    seed: sample.seed ?? null,
    key: sample.key || '',
    semitones: player.semitones || 0,
  };
  return new Promise((resolve, reject) => {
    pendingExports.set(id, { resolve, reject });
    try {
      exporter.postMessage({ id, channels, sr: sample.sr || SR, format, meta }, channels.map((c) => c.buffer));
    } catch (error) {
      pendingExports.delete(id);
      if (pendingExports.size === 0) scheduleExporterIdle();
      reject(error);
    }
  });
}

async function saveZip(format) {
  const ready = state.samples.map((sample, index) => ({ sample, index }))
    .filter(({ sample }) => Boolean(sample));
  if (!ready.length || state.saving) return;
  if (widthRaf) {
    cancelWidthRaf();
    syncStereoBuffers({ activeOnly: true });
  }
  const ext = format.split('_')[0];
  const method = ready[0].sample.channelsMode;
  const restoreFocus = document.activeElement;
  state.saving = true;
  savingExt = 'zip';
  syncWorkingStage();
  updateActions();
  try {
    const entries = [];
    for (let idx = 0; idx < ready.length; idx++) {
      const { sample, index } = ready[idx];
      zipLabel.textContent = `Packing ${idx + 1}/${ready.length}…`;
      const bytes = await encodeSample(sample, format);
      sample.sizes[format] = { bytes: bytes.byteLength };
      entries.push({ name: sanitizeFilename(sample.slug, 'sample', { suffix: `-${index + 1}.${ext}` }), data: bytes });
    }
    const zipBlob = createZipBlob(entries);
    entries.length = 0;
    triggerDownload(zipBlob, `${ready[0].sample.slug}-samples.zip`, 'application/zip');
    track('samplay_download', { file_extension: 'zip', method });
  } catch (error) {
    showError(`Could not save ZIP: ${error.message}`);
    track('samplay_export_error', { file_extension: 'zip', method });
  } finally {
    zipLabel.textContent = 'Download all as ZIP';
    state.saving = false;
    savingExt = '';
    syncWorkingStage();
    updateActions();
    if (restoreFocus?.isConnected && !restoreFocus.disabled && document.activeElement === document.body) {
      restoreFocus.focus({ preventScroll: true });
    }
  }
}

async function saveSamples(format, onlyIndex) {
  const ready = state.samples.map((sample, index) => ({ sample, index }))
    .filter(({ sample, index }) => sample && (onlyIndex === undefined || onlyIndex === index));
  if (!ready.length || state.saving) return;
  if (widthRaf) {
    cancelWidthRaf();
    syncStereoBuffers({ activeOnly: true });
  }
  const ext = format.split('_')[0];
  const method = ready[0].sample.channelsMode;
  const batchSize = ready.length > 1
    ? allDownloads.querySelector(`[data-format="${format}"] .format-size`)
    : null;
  const origSizeText = batchSize ? batchSize.textContent : '';
  const restoreFocus = document.activeElement;
  state.saving = true;
  savingExt = ext;
  syncWorkingStage();
  updateActions();
  try {
    for (let idx = 0; idx < ready.length; idx++) {
      const { sample, index } = ready[idx];
      if (batchSize) batchSize.textContent = `Saving ${idx + 1}/${ready.length}…`;
      const bytes = await encodeSample(sample, format);
      sample.sizes[format] = { bytes: bytes.byteLength };
      triggerDownload(bytes, `${sample.slug}-${index + 1}.${ext}`, `audio/${ext}`);
      track('samplay_download', { file_extension: ext, method });
      if (ready.length > 1) await new Promise(resolve => setTimeout(resolve, BATCH_DOWNLOAD_DELAY_MS));
    }
  } catch (error) {
    showError(`Could not save ${ext.toUpperCase()}: ${error.message}`);
    track('samplay_export_error', { file_extension: ext, method });
  } finally {
    if (batchSize) batchSize.textContent = origSizeText;
    state.saving = false;
    savingExt = '';
    syncWorkingStage();
    updateActions();
    if (restoreFocus?.isConnected && !restoreFocus.disabled && document.activeElement === document.body) {
      restoreFocus.focus({ preventScroll: true });
    }
  }
}

countToolControls('samplay');
initControls();
window.addEventListener('beforeunload', (event) => {
  if (state.job || state.saving) {
    event.preventDefault();
    event.returnValue = '';
  }
});
window.addEventListener('pagehide', (event) => {
  cancelAnimationFrame(updatePlayheads.frame);
  cancelWidthRaf();
  rows.forEach((row) => row.cancelScrub());
  if (player.playing) player.pause();
  if (!event.persisted) {
    if (state.job) {
      clearInterval(state.job.timer);
      state.job = null;
    }
    worker?.terminate();
    worker = null;
    failExporter('page closed');
    shortcuts?.dispose();
    rows.forEach((row) => row.wave.remove());
    player.dispose();
  }
});
const crashed = await lastCrash();
if (crashed) {
  const exportCrash = isExportCrash(crashed);
  if (!exportCrash) {
    state.light = true;
    keepLight();
  }
  showError(explainCrash(crashed));
  if (exportCrash) {
    const ext = crashed.slice('export:'.length);
    if (['wav', 'flac', 'zip'].includes(ext)) track('samplay_export_error', { file_extension: ext });
  } else {
    const event = crashed === 'downloading' || crashed === 'preparing' ? 'samplay_model' : 'samplay_generate';
    track(event, { result: 'error', error_code: 'crash', action: crashed });
  }
}
if (IN_APP && !crashed) {
  $('in-app').textContent = `This app's built-in browser may be too small for the model. Use the app's menu to open the page in ${BROWSER}.`;
  $('in-app').hidden = false;
}
// Loading by itself would repeat a crash forever, because iOS reloads the page after one.
// Also gate mobile touch browsers lacking navigator.connection (Safari) so cellular visitors tap to download.
const isMobileTouch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (hover: none)').matches;
const gateUnknownMobile = isMobileTouch && !navigator.connection;
if (state.light || IN_APP) setModel('waiting', 'The model is not loaded', `${mb(DOWNLOAD)} MB · Saved for next time`);
else if (!gateUnknownMobile && shouldAutoLoadModel(navigator.connection)) loadModel({ keepError: Boolean(crashed) });
else setModel('waiting', 'Model ready to download', `${gateUnknownMobile ? 'Tap to download' : 'Data Saver is on'} · ${mb(DOWNLOAD)} MB, saved for next time`, 0);
