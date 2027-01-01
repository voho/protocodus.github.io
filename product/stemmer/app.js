// @ts-check
// Stemmer's page. The networks load while a song is being chosen; Split waits for both.
import { DOWNLOAD } from './engine/files.js';
import { buildYtDlpCommand } from './engine/youtube.js';
import { downmixToStereo, mixStems, sliceWithFades, stemsTruePeakGainAsync } from './engine/export.js';
import { Mixer } from './mixer.js';
import { Wave } from './wave.js';
import { BATCH_DOWNLOAD_DELAY_MS, STEM_FORMATS, audioSize, createZipBlob, downloadGroup, sanitizeFilename, triggerDownload, updateDownloads } from '/assets/js/audio-downloads.js';
import {
  addIcon,
  bindShortcutsDialog,
  bindWaveformScrub,
  countToolControls,
  createScrubResumeTracker,
  durationScale,
  formatClock,
  hasShortcutModifier,
  isComposingKey,
  isEditableTarget,
  showModel,
  track,
} from '/assets/js/audio-tools.js';
import { BROWSER, IN_APP, IOS, crashWatch } from '/assets/js/crash.js';

const SR = 44100;
const MIN_SECONDS = 0.05;
// Four stereo stems of 15 minutes take 1.3 GB of memory. iOS ends a page at about 2 GB, and there the networks
// and the page itself already need about 1.3 GB (estimate).
const MAX_MINUTES = IOS ? 5 : 15;
const MAX_FILE_BYTES = (IOS ? 200 : 600) * 1024 * 1024;
const MAX_MP3_BYTES = MAX_MINUTES * 60 * 40000 + 8_000_000; // 320 kbps max + 8 MB artwork slack
const LOW_RAM_WARN_MINUTES = 6; // warn mobile / <=4 GB devices before hitting browser tab watchdogs
const { lastCrash, working } = crashWatch('stemmer');
const showDuration = durationScale(MAX_MINUTES, 'min');
// In the order the network returns them. Vocals go on top, because most people come for them.
const STEMS = [
  { name: 'Drums', color: '#1c3eb2' }, { name: 'Bass', color: '#17694a' },
  { name: 'Other', color: '#8a5200' }, { name: 'Vocals', color: '#ba1252' },
];
const ROWS = [3, 0, 1, 2];
const SAMPLES = {
  acoustic: { path: './sample/acoustic.mp3', label: 'Acoustic song', filename: 'Acoustic sample.mp3' },
  edm: { path: './sample/edm.mp3', label: 'EDM song', filename: 'EDM sample.mp3' },
  pop: { path: './sample/pop.mp3', label: 'Pop song', filename: 'Pop sample.mp3' },
};

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const clock = (seconds) => formatClock(seconds);
const formatPan = (pct) => (pct === 0 ? 'C' : pct < 0 ? `L${-pct}` : `R${pct}`);
const since = (start) => (performance.now() - start) / 1000;
const mb = (bytes) => Math.round(bytes / 1e6);

const state = {
  model: 'waiting', // waiting, downloading, preparing, ready, failed
  percent: 0,
  song: null, // { name, buffer }
  sample: '',
  reading: false,
  job: null, // { id, startedAt, done, count, buffers }
  stems: null,
  saving: false,
  exportCancel: null,
  gain: null, // what keeps the loudest stem from clipping, worked out once
};
let worker;
let rows = [];

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------
function setModel(name, title, note = '', percent = state.percent) {
  Object.assign(state, { model: name, percent });
  if (!state.reading && !state.job && !state.saving) working(activeModelStage());
  showModel(name, title, note, percent);
  showSplit();
}

/** @type {Array<[string, RegExp | null, string]>} */
const FAILURES = [
  ['no_webgpu', /no-gpu/, 'Stemmer needs WebGPU, which this browser or graphics card does not offer. Try the current Chrome, Edge or Safari on a computer. An iPhone needs iOS 26 or later.'],
  ['graphics', /memory|allocat|device.*lost|lost.*device|instance reference/i, 'The graphics card ran out of memory or stopped. Close other tabs and apps, then try again.'],
  ['network', /fetch|network|HTTP|Incomplete|stalled|load failed|input stream/i, 'The model could not be downloaded. Check your connection and try again. Finished parts are kept.'],
];
const failure = (message) => {
  const text = String(message || 'unknown error');
  return FAILURES.find(([, pattern]) => pattern.test(text)) || ['other', null, 'Something went wrong. Try again, or reload the page.'];
};
// The first line is enough to report a problem from a screenshot.
const explain = (message) => {
  const text = String(message || 'unknown error');
  return text === 'no-gpu' ? failure(text)[2]
    : `${failure(text)[2]} Details: ${text.split('\n')[0].slice(0, 160)}`;
};

function activeModelStage() {
  return state.model === 'downloading' || state.model === 'preparing' ? state.model : null;
}

function explainCrash(stage) {
  const where = `${IN_APP ? `open this page in ${BROWSER} or` : 'open this page'} on a computer`;
  if (stage === 'reading') {
    return `The page stopped while reading the song, probably out of memory. Close other tabs and apps, then try a shorter or compressed file (MP3 or FLAC), or ${where}.`;
  }
  if (stage === 'export') {
    return `The page stopped while exporting the file, probably out of memory. Close other tabs and apps, then try exporting one stem at a time or a compressed format (MP3 or FLAC), or ${where}.`;
  }
  return stage === 'split'
    ? `The page stopped while splitting the song, probably out of memory. Close other tabs and apps, then try a shorter song, or ${where}.`
    : `The page stopped while loading the model, probably out of memory. Close other tabs and apps, then load it again. If it stops again, ${where}.`;
}

function isLowRamDevice() {
  return IOS || (navigator.deviceMemory || 8) <= 4 || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (hover: none)').matches);
}

function loadModel() {
  worker?.terminate();
  worker = null;
  state.loadingSince = performance.now();
  setModel('downloading', 'Loading the model', '', 0);
  // Pass low-ram via Worker.name so iPadOS 13+ (desktop UA) is capped at concurrency 3 before worker start.
  let nextWorker;
  try {
    nextWorker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module', name: isLowRamDevice() ? 'low-ram' : '' });
  } catch (err) {
    receive.error({ loading: true, message: err?.message || 'the model could not start' });
    return;
  }
  worker = nextWorker;
  nextWorker.onmessage = ({ data }) => {
    if (worker !== nextWorker) return;
    receive[data?.type]?.(data);
  };
  nextWorker.onmessageerror = (event) => {
    if (worker !== nextWorker) return;
    event.preventDefault?.();
    receive.error({ loading: !state.job, message: 'worker message could not be read' });
  };
  nextWorker.onerror = (event) => {
    if (worker !== nextWorker) return;
    event.preventDefault();
    receive.error({ loading: !state.job, message: event.message || 'the model could not start' });
  };
}

const receive = {
  download({ loaded, total }) {
    if (state.model !== 'downloading') return;
    setModel('downloading', 'Loading the model', `${mb(Math.min(loaded, total))} of ${mb(total)} MB · Saved for next time`, Math.min(100, (100 * loaded) / total));
  },
  preparing() {
    if (state.model !== 'downloading' && state.model !== 'preparing') return;
    setModel('preparing', 'Preparing the model', 'Loading onto your graphics card…', 100);
  },
  ready() {
    if (state.model !== 'downloading' && state.model !== 'preparing') return;
    setModel('ready', 'Model ready', '', 100);
    track('stemmer_model', { result: 'complete', duration_seconds: since(state.loadingSince) });
  },
  chunk(data) {
    if (data.id === state.job?.id) addChunk(data);
  },
  error({ message, id = undefined, loading = false }) {
    if (!loading && id !== undefined && id !== state.job?.id) return;
    if (message !== 'no-gpu') console.error(message);
    const { job } = state;
    track(job ? 'stemmer_split' : 'stemmer_model', {
      result: 'error', error_code: failure(message)[0], duration_seconds: since(job?.startedAt ?? state.loadingSince),
      ...(job ? {} : { action: state.model }),
    });
    if (job) {
      endJob();
      showSong();
    }
    // A card that failed once has to be set up again. The download is kept.
    worker?.terminate();
    worker = null;
    setModel('failed', message === 'no-gpu' ? 'This browser cannot run the model' : 'The model is not loaded', '', 0);
    showError(explain(message));
  },
};

function showError(text) {
  $('error-text').textContent = text;
  $('error').hidden = !text;
}

function showMemoryWarning(durationS = 0) {
  const warn = isLowRamDevice() && durationS > LOW_RAM_WARN_MINUTES * 60;
  $('memory-warning').textContent = warn
    ? `This song is ${clock(durationS)} long. On phones or devices with limited memory, splitting songs over ${LOW_RAM_WARN_MINUTES} minutes may cause the tab to reload.`
    : '';
  $('memory-warning').hidden = !warn;
}

// ---------------------------------------------------------------------------
// The song
// ---------------------------------------------------------------------------
function probeMediaDuration(file, isVideo) {
  if (typeof document?.createElement !== 'function' || typeof URL?.createObjectURL !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let url = '';
    const media = document.createElement(isVideo ? 'video' : 'audio');
    media.preload = 'metadata';
    media.muted = true;
    if (isVideo) /** @type {HTMLVideoElement} */ (media).playsInline = true;
    const finish = (duration) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      media.onloadedmetadata = null;
      media.onerror = null;
      try {
        media.removeAttribute('src');
        media.load?.();
      } catch {}
      if (url) {
        try { URL.revokeObjectURL(url); } catch {}
        url = '';
      }
      resolve(Number.isFinite(duration) && duration > 0 ? duration : null);
    };
    const timer = setTimeout(() => finish(null), 3000);
    /** @type {any} */ (timer)?.unref?.();
    media.onloadedmetadata = () => finish(media.duration);
    media.onerror = () => finish(null);
    try {
      url = URL.createObjectURL(file);
      media.src = url;
    } catch {
      finish(null);
    }
  });
}

async function openSong(file, sampleKey = '', prevSample = state.sample) {
  if (!file || state.reading || state.job || state.saving) return;
  showError('');
  showMemoryWarning(0);
  state.reading = true;
  state.sample = sampleKey;
  working('reading');
  showSplit();
  renderDownloads();
  try {
    const isVideo = /^video\//i.test(file.type || '') || /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(file.name || '');
    // VBR MP3 without Xing header (and raw ADTS AAC) can probe wildly wrong media.duration in Chromium.
    const isMp3 = /^audio\/(mpeg|mp3)$/i.test(file.type || '') || /\.mp3$/i.test(file.name || '');
    const isVbrProne = isMp3 || /^audio\/(aac|x-aac)$/i.test(file.type || '') || /\.aac$/i.test(file.name || '');
    const maxBytes = isMp3 ? Math.min(MAX_FILE_BYTES, MAX_MP3_BYTES) : MAX_FILE_BYTES;
    if (Number.isFinite(file.size) && file.size > maxBytes) {
      throw new Error(isMp3
        ? `“${file.name}” is ${mb(file.size)} MB, which is too large for ${MAX_MINUTES} minutes of MP3 audio${IOS ? ' on this device' : ''}. Trim the song or choose a shorter file.`
        : `“${file.name}” is ${mb(file.size)} MB. Stemmer takes files up to ${mb(MAX_FILE_BYTES)} MB${IOS ? ' on this device' : ''}. Extract the audio or try a compressed format (MP3 or FLAC).`);
    }
    // Probe duration via media metadata before reading the whole file into RAM / decodeAudioData.
    if (!isVbrProne) {
      const probedDuration = await probeMediaDuration(file, isVideo);
      if (probedDuration !== null && probedDuration > MAX_MINUTES * 60) {
        throw new Error(`“${file.name}” is ${clock(probedDuration)} long. Stemmer takes up to ${MAX_MINUTES} minutes${IOS ? ' on this device. Use a computer for longer songs' : ''}.`);
      }
    }
    // Read and decode at the model's rate, whatever the sound card runs at.
    const decoded = await (async () => {
      const rawBytes = await file.arrayBuffer();
      return new OfflineAudioContext(2, 1, SR).decodeAudioData(rawBytes);
    })()
      .catch((err) => {
        if (/memory|allocat|out of memory|rangeerror/i.test(`${err?.name || ''} ${err?.message || err || ''}`)) {
          throw new Error(`Not enough memory to open “${file.name}”. Close other tabs and apps, or try a shorter or compressed file (MP3 or FLAC).`);
        }
        throw new Error(isVideo
          ? `“${file.name}” could not be read. This video may use an unsupported codec or have no audio track. Try extracting the audio as WAV or MP3 (for example with yt-dlp -x --audio-format wav).`
          : `“${file.name}” could not be read. Try exporting it as WAV or MP3.`);
      });
    if (!decoded.length || decoded.duration < MIN_SECONDS) {
      throw new Error(`“${file.name}” is too short to split. Choose a song at least a fraction of a second long.`);
    }
    if (decoded.duration > MAX_MINUTES * 60) throw new Error(`“${file.name}” is ${clock(decoded.duration)} long. Stemmer takes up to ${MAX_MINUTES} minutes${IOS ? ' on this device. Use a computer for longer songs' : ''}.`);
    const fileName = typeof file.name === 'string' && file.name ? file.name : 'song';
    const rawBase = fileName.replace(/\.[^.]+$/, '').trim();
    state.song = { name: rawBase ? sanitizeFilename(rawBase) : 'song', buffer: decoded };
    state.stems = null;
    state.gain = null;
    clearExportCaches();
    $('song-name').textContent = fileName;
    const chLabel = decoded.numberOfChannels === 1 ? 'mono'
      : decoded.numberOfChannels > 2 ? `${decoded.numberOfChannels} ch → stereo`
      : 'stereo';
    $('song-note').textContent = `${clock(decoded.duration)}, ${chLabel}`;
    $('browse-label').textContent = 'Choose another';
    showMemoryWarning(decoded.duration);
    showSong();
    track('stemmer_start');
  } catch (error) {
    state.sample = prevSample;
    showMemoryWarning(state.song?.buffer?.duration || state.stems?.[0]?.duration || 0);
    showError(error.message);
    track('stemmer_import_error');
  } finally {
    working(activeModelStage());
    state.reading = false;
    showSplit();
    renderDownloads();
  }
}

async function openSample(key) {
  const sample = SAMPLES[key];
  if (!sample || state.reading || state.job || state.saving) return;
  const prevSample = state.sample;
  showError('');
  state.reading = true;
  state.sample = key;
  showSplit();
  renderDownloads();
  try {
    const response = await fetch(sample.path);
    if (!response.ok) throw new Error(`Could not load the ${sample.label.toLowerCase()} (HTTP ${response.status}).`);
    const blob = await response.blob();
    const file = new File([blob], sample.filename, { type: 'audio/mpeg' });
    state.reading = false;
    await openSong(file, key, prevSample);
  } catch (error) {
    state.sample = prevSample;
    state.reading = false;
    showError(error.message);
    track('stemmer_import_error');
    showSplit();
    renderDownloads();
  }
}

/** Says why Split has to wait. */
function showSplit() {
  const { song, reading, job, model, stems } = state;
  const ready = model === 'ready';
  const busy = reading || Boolean(job) || state.saving;
  $('split').disabled = !song || !ready || reading || Boolean(job) || Boolean(stems);
  $('split').hidden = Boolean(stems);
  $('browse').disabled = busy;
  $('browse').classList.toggle('btn-quiet', Boolean(song) && !stems);
  for (const chip of $('samples').querySelectorAll('.sample-chip')) {
    chip.disabled = busy;
    chip.setAttribute('aria-pressed', String(chip.dataset.sample === state.sample));
  }
  const duration = song?.buffer?.duration || 0;
  showDuration(duration / 60);
  $('split-note').textContent = reading ? 'Reading the song…'
    : job || stems ? ''
    : song && !ready && model !== 'failed' ? 'Waiting for the model to split your song.'
    : song ? `${clock(duration)} · 4 stems` : 'Choose a song or try a sample.';
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------
let jobs = 0;

function split() {
  const buffer = state.song?.buffer;
  if (!buffer || state.job || state.reading || state.saving || state.model !== 'ready' || !worker) return;
  mixer.pause();
  showError('');
  let channels;
  let buffers;
  try {
    // Send a single channel for mono songs to halve transfer and worker memory;
    // downmix >2ch (e.g. 5.1/7.1) preserving center/LFE/surround instead of dropping them.
    channels = buffer.numberOfChannels === 1
      ? [buffer.getChannelData(0).slice()]
      : buffer.numberOfChannels === 2
        ? [0, 1].map((c) => buffer.getChannelData(c).slice())
        : downmixToStereo(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)));
    buffers = STEMS.map(() => new AudioBuffer({ numberOfChannels: 2, length: buffer.length, sampleRate: SR }));
  } catch (err) {
    showError(`Not enough memory to split this song. Close other tabs and apps, then try a shorter song.`);
    return;
  }
  track('stemmer_split_start');
  splitRestoreFocus = document.activeElement?.isConnected ? document.activeElement : null;
  working('split');
  state.job = {
    id: ++jobs, startedAt: performance.now(), done: 0, count: 0,
    buffers,
  };
  showRows(ROWS.map((i) => ({ ...STEMS[i], index: i, buffer: state.job.buffers[i] })));
  $('mixer').classList.add('is-working');
  $('work').hidden = false;
  state.job.timer = setInterval(showWork, 500);
  showWork();
  showSplit();
  mixerChanged();
  try {
    worker.postMessage({ type: 'split', id: state.job.id, channels }, channels.map((channel) => channel.buffer));
  } catch (err) {
    endJob();
    if (state.song?.buffer) {
      showSong();
    } else {
      for (const { wave, disposeScrub } of rows) {
        disposeScrub?.();
        wave.remove();
      }
      rows = [];
      $('rows').replaceChildren();
    }
    showSplit();
    showError(`Could not start splitting: ${err?.message || err}`);
  }
}

function showWork() {
  if (!state.job) return;
  const { done, count, startedAt, firstAt } = state.job;
  const now = performance.now();
  const each = done > 1 ? (state.job.lastAt - firstAt) / (done - 1) : 0;
  // Between two parts the bar moves on by the clock, up to the next part's end.
  const part = each ? Math.min(0.95, (now - state.job.lastAt) / each) : 0;
  const percent = count ? (100 * Math.min(count, done + part)) / count : 0;
  $('work-bar').firstElementChild.style.width = `${percent}%`;
  $('work-bar').setAttribute('aria-valuenow', String(Math.floor(percent)));
  $('work-stage').textContent = count ? `Splitting part ${Math.min(count, done + 1)} of ${count}` : 'Listening to the first seconds';
  // Announce stage transitions only (not every chunk) so screen readers stay calm.
  const stageKey = count ? `splitting:${count}` : 'listening';
  if (state.job.announced !== stageKey) {
    state.job.announced = stageKey;
    $('work-live').textContent = count ? `Splitting into ${count} parts.` : 'Listening to the first seconds.';
  }
  $('work-meta').textContent = each ? `${Math.floor(percent)}% · about ${clock(Math.max(1, ((count - done - part) * each) / 1000))} left`
    : `${clock((now - startedAt) / 1000)} elapsed`;
}

function addChunk({ done, count, from, stems }) {
  const { job } = state;
  if (!job) return;
  job.firstAt ||= performance.now();
  Object.assign(job, { done, count, lastAt: performance.now() });
  for (const row of rows) {
    const channels = stems[row.index];
    if (!channels[0].length) continue;
    if (from < 0 || from + channels[0].length > row.buffer.length) continue;
    channels.forEach((channel, c) => row.buffer.copyToChannel(channel, c, from));
    row.wave.add(channels, from);
  }
  showWork();
  if (done < count) return;
  const seconds = Math.round(since(job.startedAt));
  track('stemmer_split', { result: 'complete', duration_seconds: seconds });
  job.buffers = null;
  endJob({ completed: true });
  state.stems = rows.map((row) => row.buffer);
  // Pre-cache 3 short excerpts per stem before playback so mix FLAC estimates never re-read full AudioBuffers (Firefox detach).
  for (const row of rows) {
    row.mixExcerpt = extractMixExcerptFromBuffer(row.buffer, null);
  }
  // Compute exact 4x polyphase Kaiser-sinc true-peak gain lazily on first non-wav_32 export.
  state.gain = null;
  // Release the original decoded AudioBuffer once splitting completes (up to 317 MB for 15 min).
  state.song.buffer = null;
  mixer.load(state.stems);
  renderDownloads();
  $('mixer-note').textContent = `Done in ${clock(seconds)}. Select a point on a waveform to play from there.`;
  showSplit();
  mixerChanged();
}

let splitRestoreFocus = null;

function endJob({ completed = false } = {}) {
  if (!state.job) return;
  const restore = splitRestoreFocus;
  splitRestoreFocus = null;
  const active = document.activeElement;
  const lostFocus = !active || active === document.body || $('work').contains(active);
  clearInterval(state.job.timer);
  working(null);
  state.job = null;
  $('work').hidden = true;
  $('work-live').textContent = '';
  $('mixer').classList.remove('is-working');
  if (lostFocus) {
    if (completed && rows[0]?.play?.isConnected && !rows[0].play.disabled) {
      rows[0].play.focus({ preventScroll: true });
    } else if (restore?.isConnected && !restore.disabled) {
      restore.focus({ preventScroll: true });
    }
  }
}

function showSong() {
  if (!state.song?.buffer) return;
  clearExportCaches();
  showRows([{ name: 'Song', color: '#15181c', buffer: state.song.buffer, whole: true }]);
  mixer.load([state.song.buffer]);
}

function cancel() {
  if (!state.job) return;
  const { startedAt } = state.job;
  worker?.postMessage({ type: 'cancel' });
  track('stemmer_split', { result: 'cancelled', duration_seconds: since(startedAt) });
  endJob();
  showSong();
  showSplit();
}

// ---------------------------------------------------------------------------
// Listening
// ---------------------------------------------------------------------------
const mixer = new Mixer(mixerChanged);

function showRows(list) {
  for (const { wave, disposeScrub } of rows) {
    disposeScrub?.();
    wave.remove();
  }
  const showTimeFn = /** @type {any} */ (showTime);
  showTimeFn.lastRows = null;
  $('mixer').hidden = false;
  $('mixer-note').textContent = '';
  rows = list.map(({ name, color, index, buffer, whole }, at) => {
    const canvas = el('canvas');
    const loopBand = el('i', { className: 'row-loop', hidden: true });
    loopBand.setAttribute('aria-hidden', 'true');
    const head = el('i', { className: 'row-head' });
    const paper = el('div', { className: 'row-paper', tabIndex: 0 }, canvas, loopBand, head);
    paper.dataset.cta = 'seek';
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', `Position in ${name}`);
    paper.setAttribute('aria-valuemin', '0');
    paper.setAttribute('aria-valuemax', Math.max(1, Math.round(buffer.duration)));
    const scrubResume = createScrubResumeTracker({ endGuard: 0.05 });
    const scrubCtrl = bindWaveformScrub(paper, {
      slopPx: 6,
      immediateMouse: false,
      captureMouseOnDown: true,
      activeClass: 'is-dragging',
      canStart: () => !state.job,
      isBlocked: () => Boolean(state.job),
      onPress: () => scrubResume.begin(mixer.playing),
      onMove: (x) => {
        scrubResume.step({
          playing: mixer.playing,
          looping: Boolean(mixer.loopRange()),
          ended: Boolean(mixer._ended),
          pos: x * buffer.duration,
          duration: buffer.duration,
          seek: (p) => mixer.seek(p),
          play: (p) => mixer.play(p),
          isPlaying: () => mixer.playing,
        });
      },
      onEnd: () => scrubResume.reset(),
      onClick: (x) => {
        if (!state.job) mixer.play(x * buffer.duration);
      },
    });
    const cancelScrub = scrubCtrl.cancel;
    const abortScrub = scrubCtrl.abort;
    const disposeScrub = scrubCtrl.dispose;
    paper.addEventListener('keydown', (event) => {
      if (state.job || isComposingKey(event) || hasShortcutModifier(event)) return;
      const delta = event.shiftKey ? 1 : 5;
      const step = { ArrowLeft: -delta, ArrowDown: -delta, ArrowRight: delta, ArrowUp: delta }[event.key];
      if (step) {
        event.preventDefault();
        mixer.seek(mixer.time() + step);
      } else if (event.key === 'Home' || event.key === '0') {
        event.preventDefault();
        mixer.seek(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        mixer.seek(buffer.duration);
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (event.repeat) return;
        if (mixer.playing) mixer.pause();
        else mixer.play();
      }
    });
    const node = el('li', { className: `row${whole ? ' is-song' : ''}` }, el('span', { className: 'row-name', textContent: name }));
    node.style.setProperty('--ink-row', color);
    const row = { name, index, buffer, node, paper, loopBand, head, cancelScrub, abortScrub, disposeScrub, wave: new Wave(canvas, color, buffer.length) };
    if (!whole) {
      const toggle = (what, label) => {
        const button = el('button', { type: 'button', textContent: label });
        addIcon(button, what === 'muted' ? 'mute' : 'solo');
        button.setAttribute('aria-label', `${label} ${name}`);
        button.title = what === 'muted' ? `Mute ${name} (Shift+${at + 1})` : `Solo ${name} (${at + 1})`;
        button.dataset.cta = `${label}-${name}`.toLowerCase();
        button.addEventListener('click', () => mixer.toggle(mixer.tracks[at], what));
        return button;
      };
      row.mute = toggle('muted', 'Mute');
      row.solo = toggle('solo', 'Solo');
      const bindTouchDoubleTap = (input, onReset) => {
        let lastTap = 0;
        let downX = 0;
        let downY = 0;
        input.addEventListener('pointerdown', (event) => {
          if (event.pointerType === 'mouse') return;
          downX = event.clientX;
          downY = event.clientY;
        });
        input.addEventListener('pointercancel', () => {
          lastTap = 0;
        });
        input.addEventListener('pointerup', (event) => {
          if (event.pointerType === 'mouse' || input.disabled) return;
          // Ignore drags so quick consecutive adjustments never snap back.
          if (Math.hypot(event.clientX - downX, event.clientY - downY) > 8) {
            lastTap = 0;
            return;
          }
          const now = performance.now();
          if (now - lastTap < 320) {
            lastTap = 0;
            onReset();
          } else {
            lastTap = now;
          }
        });
      };
      row.level = el('input', { type: 'range', min: '0', max: '150', step: '1', value: '100' });
      row.level.setAttribute('aria-label', `${name} volume`);
      row.level.setAttribute('aria-valuetext', '100%');
      row.level.title = 'Double-click or press 0 to reset to 100%';
      row.levelOut = el('output', { className: 'num', textContent: '100%' });
      row.level.addEventListener('input', () => {
        const track = state.stems && mixer.tracks[at];
        if (track) mixer.setLevel(track, Number(row.level.value) / 100);
      });
      const resetLevel = () => {
        const track = state.stems && mixer.tracks[at];
        if (track) mixer.setLevel(track, 1);
      };
      row.level.addEventListener('dblclick', resetLevel);
      bindTouchDoubleTap(row.level, resetLevel);
      row.level.addEventListener('keydown', (event) => {
        if (isComposingKey(event) || hasShortcutModifier(event)) return;
        if (event.key === '0' || event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          resetLevel();
        }
      });
      row.levelWrap = el('div', { className: 'row-level' }, el('span', { className: 'row-fader-label', textContent: 'Vol' }), row.level, row.levelOut);
      row.pan = el('input', { type: 'range', min: '-100', max: '100', step: '1', value: '0' });
      row.pan.setAttribute('aria-label', `${name} pan`);
      row.pan.setAttribute('aria-valuetext', 'Center');
      row.pan.title = 'Double-click or press 0 to center';
      row.panOut = el('output', { className: 'num', textContent: 'C' });
      row.pan.addEventListener('input', () => {
        const track = state.stems && mixer.tracks[at];
        if (track) mixer.setPan(track, Number(row.pan.value) / 100);
      });
      const centerPan = () => {
        const track = state.stems && mixer.tracks[at];
        if (track) mixer.setPan(track, 0);
      };
      row.pan.addEventListener('dblclick', centerPan);
      bindTouchDoubleTap(row.pan, centerPan);
      row.pan.addEventListener('keydown', (event) => {
        if (isComposingKey(event) || hasShortcutModifier(event)) return;
        if (event.key === '0' || event.key === 'c' || event.key === 'C' || event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          centerPan();
        }
      });
      row.panWrap = el('div', { className: 'row-pan' }, el('span', { className: 'row-fader-label', textContent: 'Pan' }), row.pan, row.panOut);
      row.faders = el('div', { className: 'row-faders' }, row.levelWrap, row.panWrap);
      row.sizes = {};
      row.downloads = downloadGroup(STEM_FORMATS, name, 'download_' + name.toLowerCase(), format => save([row], format));
      node.append(el('div', { className: 'row-switches' }, row.mute, row.solo));
    }
    node.append(paper);
    if (row.faders) node.append(row.faders);
    if (row.downloads) node.append(row.downloads);
    if (whole) row.wave.add(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)));
    return row;
  });
  $('rows').replaceChildren(...rows.map(({ node }) => node));
}

function mixerChanged() {
  const working = Boolean(state.job);
  const hasTracks = Boolean(mixer.tracks.length);
  $('play').disabled = working || !hasTracks;
  $('play').parentElement.classList.toggle('is-playing', mixer.playing);
  $('play').setAttribute('aria-label', mixer.playing ? 'Pause' : 'Play');
  $('loop').disabled = working || !hasTracks;
  $('loop').setAttribute('aria-pressed', String(mixer.loop));
  const loopBusy = working || state.saving || !hasTracks;
  $('loop-in').disabled = loopBusy;
  $('loop-out').disabled = loopBusy;
  const hasMarks = mixer.loopStart !== null || mixer.loopEnd !== null;
  $('loop-clear').hidden = !hasMarks;
  $('loop-clear').disabled = loopBusy;
  const abRange = activeAbRange();
  $('ab-export-wrap').hidden = !abRange;
  $('ab-export').disabled = !abRange || state.saving;
  if (!abRange) $('ab-export').checked = false;
  else $('ab-export-label').textContent = `Export A–B section only (${clock(abRange.start)}–${clock(abRange.end)})`;
  $('speed').disabled = working || !hasTracks;
  const rateText = String(mixer.rate);
  if ($('speed').value !== rateText) $('speed').value = rateText;
  $('mono').disabled = working || !hasTracks;
  $('mono').setAttribute('aria-pressed', String(mixer.mono));
  $('save-all').hidden = !state.stems;
  $('save-mix').hidden = !state.stems;
  $('reset-mix').hidden = !state.stems;
  $('reset-mix').disabled = !state.stems || !mixer.hasChanges();
  const dur = mixer.duration;
  const bStart = mixer.loopStart ?? 0;
  const bEnd = mixer.loopEnd ?? dur;
  const showBand = dur > 0 && hasMarks && bEnd - bStart >= 0.25;
  for (const row of rows) {
    row.loopBand.hidden = !showBand;
    if (showBand) {
      row.loopBand.style.left = `${(100 * bStart) / dur}%`;
      row.loopBand.style.width = `${(100 * Math.max(0, bEnd - bStart)) / dur}%`;
    }
  }
  rows.forEach((row, i) => {
    if (!row.mute) return;
    const track = state.stems && mixer.tracks[i];
    for (const button of [row.mute, row.solo]) button.disabled = !track;
    const pct = Math.round((track?.level ?? 1) * 100);
    row.level.disabled = !track;
    if (row.level.value !== String(pct)) row.level.value = String(pct);
    row.level.setAttribute('aria-valuetext', `${pct}%`);
    row.levelOut.textContent = `${pct}%`;
    const panPct = Math.round((track?.pan ?? 0) * 100);
    row.pan.disabled = !track;
    if (row.pan.value !== String(panPct)) row.pan.value = String(panPct);
    row.pan.setAttribute('aria-valuetext', panPct === 0 ? 'Center' : panPct < 0 ? `${-panPct}% left` : `${panPct}% right`);
    row.panOut.textContent = formatPan(panPct);
    row.mute.setAttribute('aria-pressed', Boolean(track?.muted));
    row.solo.setAttribute('aria-pressed', Boolean(track?.solo));
    row.node.classList.toggle('is-quiet', Boolean(track) && (!mixer.audible(track) || pct === 0));
  });
  if (state.stems) {
    const abExportKey = abKeyFor(abRange && $('ab-export').checked ? abRange : null);
    if (abExportKey !== lastAbKey) {
      lastAbKey = abExportKey;
      renderDownloads();
    } else {
      renderMixDownloads();
    }
  }
  showTime();
}

function showTime() {
  const self = /** @type {any} */ (showTime);
  const time = mixer.time();
  const { duration } = mixer;
  const text = state.job ? 'Ready to play when the split is done' : `${clock(time)} / ${clock(duration)}`;
  if (self.lastText !== text) {
    self.lastText = text;
    $('time').textContent = text;
  }
  const pct = duration ? `${(100 * time) / duration}%` : '0%';
  const rounded = Math.round(time);
  const valueText = clock(time);
  const rowsChanged = self.lastRows !== rows;
  const updateLeft = rowsChanged || self.lastPct !== pct;
  const updateAria = rowsChanged || self.lastSec !== rounded || self.lastValueText !== valueText;
  if (updateLeft) self.lastPct = pct;
  if (updateAria) {
    self.lastSec = rounded;
    self.lastValueText = valueText;
  }
  if (rowsChanged) self.lastRows = rows;
  if (updateLeft || updateAria) {
    for (const { head, paper } of rows) {
      if (updateLeft) head.style.left = pct;
      if (updateAria) {
        paper.setAttribute('aria-valuenow', rounded);
        paper.setAttribute('aria-valuetext', valueText);
      }
    }
  }
  cancelAnimationFrame(self.frame);
  if (mixer.playing) self.frame = requestAnimationFrame(showTime);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------
/** True-peak gain (-0.1 dBTP) shared across all four stems (copyFromChannel-safe, yielding & abortable). */
async function headroomAsync(format, isAborted) {
  if (!state.stems?.length) return 1;
  return stemsTruePeakGainAsync(state.stems, format, { isAborted });
}

function abSampleRange(buffer, range) {
  if (!buffer || !range) return null;
  const startSample = Math.max(0, Math.min(buffer.length, Math.floor(range.start * SR)));
  const endSample = Math.max(startSample, Math.min(buffer.length, Math.ceil(range.end * SR)));
  return { startSample, endSample };
}

function activeAbRange() {
  const dur = mixer.duration;
  if (!state.stems || !dur || (mixer.loopStart === null && mixer.loopEnd === null)) return null;
  const start = mixer.loopStart ?? 0;
  const end = mixer.loopEnd ?? dur;
  return end - start >= 0.25 ? { start, end } : null;
}

function exportAbRange() {
  return $('ab-export')?.checked ? activeAbRange() : null;
}

function abKeyFor(range) {
  if (!range) return '';
  return `${Math.floor(range.start * SR)}-${Math.ceil(range.end * SR)}`;
}

function abSuffix(range) {
  if (!range) return '';
  const tag = (s) => `${Math.floor(s / 60)}m${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return ` (${tag(range.start)}-${tag(range.end)})`;
}

function copyChannelSlice(buffer, c, i0, i1) {
  const len = Math.max(0, i1 - i0);
  if (typeof buffer.copyFromChannel === 'function') {
    const out = new Float32Array(len);
    if (len > 0) buffer.copyFromChannel(out, c, i0);
    return out;
  }
  return buffer.getChannelData(c).slice(i0, i1);
}

function abSubarrays(buffer, range) {
  const srcLen = buffer.length;
  const i0 = Math.max(0, Math.min(srcLen, Math.floor(range.start * SR)));
  const i1 = Math.max(i0, Math.min(srcLen, Math.ceil(range.end * SR)));
  return [0, 1].map((c) => copyChannelSlice(buffer, c, i0, i1));
}

function bufferChannels(buffer, range) {
  if (!range) return [0, 1].map((c) => copyChannelSlice(buffer, c, 0, buffer.length));
  const views = abSubarrays(buffer, range);
  return sliceWithFades(views, SR, 0, views[0].length / SR);
}

const MIME_TYPES = { wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg' };
const sleep = (ms, isAborted) => new Promise((resolve) => {
  if (isAborted?.()) { resolve(); return; }
  let poll = null;
  const finish = () => {
    clearTimeout(timer);
    if (poll !== null) clearInterval(poll);
    resolve();
  };
  const timer = setTimeout(finish, ms);
  if (isAborted) {
    poll = setInterval(() => { if (isAborted()) finish(); }, 25);
  }
});

const yieldToPaint = () => new Promise((resolve) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(resolve, 0));
  else setTimeout(resolve, 0);
});

function createExportRunner() {
  let encoder = null;
  let activeReject = null;
  let aborted = false;
  const kill = () => {
    encoder?.terminate();
    encoder = null;
    activeReject = null;
  };
  const send = (channels, format, gain, meta = null, asParts = false, withCrc = false) => {
    if (aborted) return Promise.reject(new DOMException('Export cancelled', 'AbortError'));
    return new Promise((resolve, reject) => {
      if (!encoder) encoder = new Worker(new URL('./engine/export.js', import.meta.url), { type: 'module' });
      const w = encoder;
      activeReject = reject;
      const clear = () => { w.onmessage = null; w.onerror = null; w.onmessageerror = null; activeReject = null; };
      w.onmessage = ({ data }) => {
        clear();
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      w.onerror = (event) => {
        event.preventDefault();
        clear();
        kill();
        reject(new Error(event.message || 'the encoder could not start'));
      };
      w.onmessageerror = () => {
        clear();
        kill();
        reject(new Error('the encoder response could not be read'));
      };
      try {
        w.postMessage({ channels, sr: SR, format, gain, meta, asParts, withCrc }, channels.map((channel) => channel.buffer));
      } catch (err) {
        clear();
        kill();
        reject(err);
      }
    });
  };
  return {
    get aborted() { return aborted; },
    abort() {
      if (aborted) return;
      aborted = true;
      const reject = activeReject;
      kill();
      if (reject) reject(new DOMException('Export cancelled', 'AbortError'));
    },
    async encodeBlob(channels, format, gain, meta = null, withCrc = false) {
      const type = format.split('_')[0];
      const data = await send(channels, format, gain, meta, true, withCrc);
      const blob = new Blob(data.parts, { type: MIME_TYPES[type] });
      data.parts = null;
      return withCrc
        ? { blob, byteLength: data.byteLength, crc: data.crc }
        : { blob, byteLength: data.byteLength };
    },
    close: kill,
  };
}

let exportRestoreFocus = null;

function beginExport(runner) {
  showError('');
  exportRestoreFocus = document.activeElement?.isConnected ? document.activeElement : null;
  state.saving = true;
  working('export');
  state.exportCancel = () => {
    $('cancel-export').disabled = true;
    runner.abort();
  };
  $('cancel-export').hidden = false;
  $('cancel-export').disabled = false;
  renderDownloads();
  showSplit();
  mixerChanged();
}

function endExport(runner) {
  const restore = exportRestoreFocus;
  exportRestoreFocus = null;
  const cancelBtn = $('cancel-export');
  const cancelFocused = document.activeElement === cancelBtn;
  state.exportCancel = null;
  cancelBtn.hidden = true;
  runner.close();
  working(activeModelStage());
  state.saving = false;
  renderDownloads();
  showSplit();
  mixerChanged();
  if (restore?.isConnected && !restore.disabled && (document.activeElement === document.body || cancelFocused)) {
    restore.focus?.({ preventScroll: true });
  }
}

function handleExportError(error, type) {
  if (error?.name === 'AbortError') {
    $('mixer-note').textContent = 'Export cancelled.';
    return;
  }
  $('mixer-note').textContent = '';
  showError(`The file could not be made: ${error.message}`);
  track('stemmer_export_error', { file_extension: type });
}

const allDownloads = downloadGroup(STEM_FORMATS, 'all stems', 'download_all', format => save(rows, format));
$('save-all').insertBefore(allDownloads, document.querySelector('#save-all .save-zip'));

const mixDownloads = downloadGroup(STEM_FORMATS, 'current mix', 'download_mix', format => saveMix(format));
$('save-mix').append(mixDownloads);
const mixTrackMeta = { source: null, buffer: null, sizes: {} };
let lastMixKey = '';
let lastAbKey = '';

function audibleRows() {
  if (!state.stems) return [];
  return rows.flatMap((row, i) => {
    const track = mixer.tracks[i];
    return track && mixer.audible(track) && (track.level ?? 1) > 0 ? [{ row, track }] : [];
  });
}

function mixInfo(list) {
  if (!list.length) return { summary: 'All stems are muted — unmute or solo a stem to export a mix.', suffix: 'Mix' };
  const formatPart = ({ row, track }) => {
    const pct = Math.round((track.level ?? 1) * 100);
    const panPct = Math.round((track.pan ?? 0) * 100);
    const extras = [];
    if (pct !== 100) extras.push(`${pct}%`);
    if (panPct !== 0) extras.push(formatPan(panPct));
    return extras.length ? `${row.name} ${extras.join(' ')}` : row.name;
  };
  const plainNames = list.map(({ row }) => row.name);
  const labels = list.map(formatPart);
  const key = plainNames.join(',');
  if (list.length === rows.length) return { summary: `All 4 stems (${labels.join(', ')})`, suffix: 'Mix' };
  if (key === 'Vocals') return { summary: `Acapella (${labels[0]})`, suffix: 'Acapella' };
  if (plainNames.length === 3 && !plainNames.includes('Vocals')) return { summary: `Instrumental (${labels.join(', ')})`, suffix: 'Instrumental' };
  return { summary: labels.join(' + '), suffix: plainNames.join(' + ') };
}

function abSizeEntry(row, idx, abRange, abKey) {
  if (!abRange) return null;
  const source = rows[0]?.buffer || null;
  if (abTargetsCache.excerptKey !== abKey || abTargetsCache.excerptSource !== source) {
    abTargetsCache.excerptKey = abKey;
    abTargetsCache.excerptSource = source;
    abTargetsCache.excerpts = rows.map((r) => extractMixExcerptFromBuffer(r.buffer, abRange));
  }
  const ex = abTargetsCache.excerpts[idx];
  const sizes = {};
  if (ex && ex.totalLen > 0) {
    const res = audioSize('flac_16', {
      length: ex.channels[0].length,
      numberOfChannels: 2,
      sampleRate: SR,
      getChannelData: (c) => ex.channels[c],
    }, SR);
    sizes.flac_16 = !ex.sampled
      ? res
      : res.bytes
        ? { bytes: Math.max(42, Math.round(42 + (res.bytes - 42) * ex.totalLen / ex.channels[0].length)), estimated: true }
        : { bytes: 0, estimated: true };
  }
  return {
    buffer: {
      length: ex ? ex.totalLen : 0,
      numberOfChannels: 2,
      sampleRate: SR,
    },
    sizes,
  };
}

const MIX_FLAC_BLOCK = 4096;
const MIX_FLAC_WINDOWS = 3;

function extractMixExcerptFromBuffer(buffer, range) {
  const srcLen = buffer.length;
  const i0 = range ? Math.max(0, Math.min(srcLen, Math.floor(range.start * SR))) : 0;
  const i1 = range ? Math.max(i0, Math.min(srcLen, Math.ceil(range.end * SR))) : srcLen;
  const totalLen = i1 - i0;
  if (!totalLen) return { channels: [new Float32Array(0), new Float32Array(0)], totalLen: 0, sampled: false };
  const sampleLen = MIX_FLAC_BLOCK * MIX_FLAC_WINDOWS;
  if (totalLen <= sampleLen) {
    return {
      channels: [copyChannelSlice(buffer, 0, i0, i1), copyChannelSlice(buffer, 1, i0, i1)],
      totalLen,
      sampled: false,
    };
  }
  const outL = new Float32Array(sampleLen);
  const outR = new Float32Array(sampleLen);
  for (let i = 0; i < MIX_FLAC_WINDOWS; i++) {
    const start = i0 + Math.floor((totalLen - MIX_FLAC_BLOCK) * (i + 0.5) / MIX_FLAC_WINDOWS);
    outL.set(copyChannelSlice(buffer, 0, start, start + MIX_FLAC_BLOCK), i * MIX_FLAC_BLOCK);
    outR.set(copyChannelSlice(buffer, 1, start, start + MIX_FLAC_BLOCK), i * MIX_FLAC_BLOCK);
  }
  return { channels: [outL, outR], totalLen, sampled: true };
}

function estimateMixFlacSize(list, abRange) {
  if (!list.length) return null;
  const getExcerpt = (row, idx) => {
    if (!abRange) {
      if (!row.mixExcerpt) row.mixExcerpt = extractMixExcerptFromBuffer(row.buffer, null);
      return row.mixExcerpt;
    }
    const abKey = abKeyFor(abRange);
    const source = rows[0]?.buffer || null;
    if (abTargetsCache.excerptKey !== abKey || abTargetsCache.excerptSource !== source) {
      abTargetsCache.excerptKey = abKey;
      abTargetsCache.excerptSource = source;
      abTargetsCache.excerpts = rows.map((r) => extractMixExcerptFromBuffer(r.buffer, abRange));
    }
    return abTargetsCache.excerpts[idx];
  };
  const stemInputs = list.map(({ row, track }) => {
    const idx = rows.indexOf(row);
    const ex = getExcerpt(row, idx);
    return { ex, gain: track.level ?? 1, pan: track.pan ?? 0 };
  });
  const first = stemInputs[0].ex;
  if (!first.totalLen) return { bytes: 0, estimated: true };
  if (stemInputs.length === 1 && stemInputs[0].gain === 1 && stemInputs[0].pan === 0) {
    const res = audioSize('flac_16', {
      length: first.channels[0].length,
      numberOfChannels: 2,
      sampleRate: SR,
      getChannelData: (c) => first.channels[c],
    }, SR);
    if (!first.sampled) return res;
    if (!res.bytes) return { bytes: 0, estimated: true };
    return {
      bytes: Math.max(42, Math.round(42 + (res.bytes - 42) * first.totalLen / first.channels[0].length)),
      estimated: true,
    };
  }
  const sum = mixStems(stemInputs.map(({ ex, gain, pan }) => ({ channels: ex.channels, gain, pan })), 'flac_16');
  if (sum.gain !== 1) {
    for (const ch of sum.channels) for (let i = 0; i < ch.length; i++) ch[i] *= sum.gain;
  }
  const excerptLen = sum.channels[0].length;
  const res = audioSize('flac_16', {
    length: excerptLen,
    numberOfChannels: 2,
    sampleRate: SR,
    getChannelData: (c) => sum.channels[c],
  }, SR);
  if (!first.sampled) return res;
  if (!res.bytes) return { bytes: 0, estimated: true };
  return {
    bytes: Math.max(42, Math.round(42 + (res.bytes - 42) * first.totalLen / excerptLen)),
    estimated: true,
  };
}

function renderMixDownloads() {
  if (!state.stems || !rows[0]?.buffer) return;
  const list = audibleRows();
  const { summary } = mixInfo(list);
  const abRange = exportAbRange();
  const abKey = abKeyFor(abRange);
  const refLen = abRange
    ? Math.max(0, Math.min(rows[0].buffer.length, Math.ceil(abRange.end * SR)) - Math.max(0, Math.min(rows[0].buffer.length, Math.floor(abRange.start * SR))))
    : rows[0].buffer.length;
  const key = `${list.map(({ row, track }) => `${row.name}:${track.level ?? 1}:${track.pan ?? 0}`).join('|')}|${abKey}`;
  if (mixTrackMeta.source !== rows[0].buffer || key !== lastMixKey) {
    lastMixKey = key;
    mixTrackMeta.source = rows[0].buffer;
    mixTrackMeta.sizes = {};
    const flacEst = estimateMixFlacSize(list, abRange);
    if (flacEst) mixTrackMeta.sizes.flac_16 = flacEst;
  }
  mixTrackMeta.buffer = { length: refLen, numberOfChannels: 2, sampleRate: SR };
  const plainNames = list.map(({ row }) => row.name);
  const activePreset = plainNames.length === rows.length ? 'full'
    : plainNames.length === 3 && !plainNames.includes('Vocals') ? 'instrumental'
    : plainNames.length === 1 && plainNames[0] === 'Vocals' ? 'acapella'
    : '';
  const busyMix = state.saving || state.reading;
  for (const button of $('mix-presets').querySelectorAll('[data-mix-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mixPreset === activePreset));
    button.disabled = busyMix;
  }
  $('mix-summary').textContent = abRange ? `${summary} · A–B ${clock(abRange.start)}–${clock(abRange.end)}` : summary;
  updateDownloads(mixDownloads, [mixTrackMeta], state.saving || list.length === 0);
  if (state.reading && !state.saving) {
    for (const button of mixDownloads.children) /** @type {HTMLButtonElement} */ (button).disabled = true;
  }
}

function applyMixPreset(preset) {
  if (!state.stems || !mixer.tracks.length || state.saving) return;
  const vocalsIdx = rows.findIndex((row) => row.name === 'Vocals');
  mixer.tracks.forEach((track, i) => {
    if (preset === 'full') {
      track.muted = false;
      track.solo = false;
    } else if (preset === 'instrumental') {
      track.muted = i === vocalsIdx;
      track.solo = false;
    } else if (preset === 'acapella') {
      track.muted = false;
      track.solo = i === vocalsIdx;
    }
  });
  mixer._syncGains();
  mixer.onChange();
}

const abTargetsCache = { source: null, key: '', targets: null, excerptKey: '', excerpts: null };

function clearExportCaches() {
  abTargetsCache.source = null;
  abTargetsCache.key = '';
  abTargetsCache.targets = null;
  abTargetsCache.excerptKey = '';
  abTargetsCache.excerpts = null;
  for (const row of rows) row.mixExcerpt = null;
  mixTrackMeta.source = null;
  mixTrackMeta.buffer = null;
  mixTrackMeta.sizes = {};
  lastMixKey = '';
  lastAbKey = '';
}

function setGroupDisabled(group, disabled) {
  for (const button of group.children) button.disabled = disabled;
}

function renderDownloads() {
  if (!state.stems) return;
  const abRange = exportAbRange();
  const abKey = abKeyFor(abRange);
  let targets;
  if (abRange) {
    if (abTargetsCache.source !== rows[0]?.buffer || abTargetsCache.key !== abKey) {
      abTargetsCache.source = rows[0]?.buffer || null;
      abTargetsCache.key = abKey;
      abTargetsCache.targets = rows.map((row, idx) => abSizeEntry(row, idx, abRange, abKey));
    }
    targets = abTargetsCache.targets;
  } else {
    abTargetsCache.source = null;
    abTargetsCache.key = '';
    abTargetsCache.targets = null;
    abTargetsCache.excerptKey = '';
    abTargetsCache.excerptSource = null;
    abTargetsCache.excerpts = null;
    targets = rows;
  }
  rows.forEach((row, i) => {
    updateDownloads(row.downloads, [targets[i]], state.saving);
    if (state.reading && !state.saving) setGroupDisabled(row.downloads, true);
  });
  updateDownloads(allDownloads, targets, state.saving);
  if (state.reading && !state.saving) setGroupDisabled(allDownloads, true);
  const busy = state.saving || state.reading;
  $('zip-format').disabled = busy;
  $('save-zip').disabled = busy;
  renderMixDownloads();
}

async function saveZip(format) {
  if (state.saving || state.reading || !state.stems) return;
  const targetRows = rows.slice();
  const type = format.split('_')[0];
  const { name } = state.song;
  const abRange = exportAbRange();
  const tag = abSuffix(abRange);
  const runner = createExportRunner();
  const entries = [];
  beginExport(runner);
  try {
    // Let Cancel export paint before scanning peaks across all stems.
    await yieldToPaint();
    if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
    // Copy-from-channel yielding scan keeps all stems sum-coherent without detaching views during Firefox playback.
    const gain = format === 'wav_32' ? 1
      : abRange ? await stemsTruePeakGainAsync(targetRows.map((row) => row.buffer), format, {
        isAborted: () => runner.aborted,
        range: abSampleRange(targetRows[0].buffer, abRange),
      })
      : (state.gain ??= await headroomAsync(format, () => runner.aborted));
    for (let i = 0; i < targetRows.length; i++) {
      if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const row = targetRows[i];
      $('mixer-note').textContent = `Packing ${row.name} (${i + 1}/${targetRows.length}) as ${type.toUpperCase()}…`;
      let channels = bufferChannels(row.buffer, abRange);
      const encoded = runner.encodeBlob(channels, format, gain, { title: `${name} - ${row.name}${tag}` }, true);
      channels = null;
      const { blob, byteLength, crc } = await encoded;
      if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (!abRange) row.sizes[format] = { bytes: byteLength };
      entries.push({
        name: sanitizeFilename(name, 'song', { suffix: ` - ${row.name}${tag}.${type}` }),
        blob,
        crc,
        size: byteLength,
      });
    }
    if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
    const blob = createZipBlob(entries);
    entries.length = 0;
    triggerDownload(blob, sanitizeFilename(name, 'song', { suffix: ` - stems${tag}.zip` }), 'application/zip');
    track('stemmer_download', { file_extension: 'zip' });
    $('mixer-note').textContent = gain < 1
      ? `Saved ZIP. All stems are ${(-20 * Math.log10(gain)).toFixed(1)} dB quieter, so that the loudest one does not clip.` : 'Saved ZIP.';
  } catch (error) {
    handleExportError(error, 'zip');
  } finally {
    entries.length = 0;
    endExport(runner);
  }
}

async function saveMix(format) {
  const list = audibleRows();
  if (state.saving || state.reading || !state.stems || !list.length) return;
  const type = format.split('_')[0];
  const { name } = state.song;
  const { suffix } = mixInfo(list);
  const abRange = exportAbRange();
  const tag = abSuffix(abRange);
  const exportSource = rows[0]?.buffer;
  const exportMixKey = lastMixKey;
  const snapshot = list.map(({ row, track }) => ({
    row,
    gain: track.level ?? 1,
    pan: track.pan ?? 0,
  }));
  const runner = createExportRunner();
  beginExport(runner);
  try {
    await yieldToPaint();
    if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
    $('mixer-note').textContent = `Preparing ${suffix} as ${type.toUpperCase()}…`;
    const sum = mixStems(snapshot.map(({ row, gain, pan }) => ({
      channels: abRange ? bufferChannels(row.buffer, abRange) : [0, 1].map((c) => row.buffer.getChannelData(c)),
      gain,
      pan,
    })), format);
    const { blob, byteLength } = await runner.encodeBlob(sum.channels, format, sum.gain, { title: `${name} - ${suffix}${tag}` });
    if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (mixTrackMeta.source === exportSource && lastMixKey === exportMixKey) {
      mixTrackMeta.sizes[format] = { bytes: byteLength };
    }
    triggerDownload(blob, sanitizeFilename(name, 'song', { suffix: ` - ${suffix}${tag}.${type}` }), MIME_TYPES[type]);
    track('stemmer_download', { file_extension: type });
    $('mixer-note').textContent = sum.gain < 1
      ? `Saved ${suffix}. Turned down ${(-20 * Math.log10(sum.gain)).toFixed(1)} dB to avoid clipping.` : `Saved ${suffix}.`;
  } catch (error) {
    handleExportError(error, type);
  } finally {
    endExport(runner);
  }
}

async function save(list, format) {
  if (state.saving || state.reading || !state.stems) return;
  const targetList = list.slice();
  const type = format.split('_')[0];
  const { name } = state.song;
  const abRange = exportAbRange();
  const tag = abSuffix(abRange);
  const runner = createExportRunner();
  beginExport(runner);
  try {
    await yieldToPaint();
    if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
    // Always compute A-B headroom across all 4 stems (copyFromChannel-safe, yielding) so single-stem A-B exports stay sum-coherent.
    const gain = format === 'wav_32' ? 1
      : abRange ? await stemsTruePeakGainAsync(rows.map((row) => row.buffer), format, {
        isAborted: () => runner.aborted,
        range: abSampleRange(rows[0].buffer, abRange),
      })
      : (state.gain ??= await headroomAsync(format, () => runner.aborted));
    for (let i = 0; i < targetList.length; i++) {
      if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const row = targetList[i];
      const count = targetList.length > 1 ? ` (${i + 1}/${targetList.length})` : '';
      $('mixer-note').textContent = `Preparing ${row.name}${count} as ${type.toUpperCase()}…`;
      const channels = bufferChannels(row.buffer, abRange);
      const { blob, byteLength } = await runner.encodeBlob(channels, format, gain, { title: `${name} - ${row.name}${tag}` });
      if (runner.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (!abRange) row.sizes[format] = { bytes: byteLength };
      triggerDownload(blob, sanitizeFilename(name, 'song', { suffix: ` - ${row.name}${tag}.${type}` }), MIME_TYPES[type]);
      track('stemmer_download', { file_extension: type });
      if (i + 1 < targetList.length) await sleep(BATCH_DOWNLOAD_DELAY_MS, () => runner.aborted);
    }
    $('mixer-note').textContent = gain < 1
      ? `Saved. All stems are ${(-20 * Math.log10(gain)).toFixed(1)} dB quieter, so that the loudest one does not clip.` : 'Saved.';
  } catch (error) {
    handleExportError(error, type);
  } finally {
    endExport(runner);
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
$('browse').addEventListener('click', () => $('file').click());
let youtubeCopyTimer = null;
let youtubeCopySeq = 0;
const clearYoutubeCopyTimer = () => {
  if (youtubeCopyTimer) {
    clearTimeout(youtubeCopyTimer);
    youtubeCopyTimer = null;
  }
};
const resetYoutubeStatus = () => {
  clearYoutubeCopyTimer();
  if ($('youtube-status').textContent === 'Command copied.') $('youtube-status').textContent = '';
};
const updateYoutubeHelper = () => {
  youtubeCopySeq++;
  const raw = $('youtube-url').value;
  const cmd = buildYtDlpCommand(raw);
  $('youtube-cmd').textContent = cmd || '';
  $('youtube-cmd').hidden = !cmd;
  $('youtube-copy').disabled = !cmd;
  clearYoutubeCopyTimer();
  $('youtube-status').textContent = !cmd && raw.trim() ? 'Paste a valid YouTube link.' : '';
};
$('youtube-url').addEventListener('input', updateYoutubeHelper);
$('youtube-copy').addEventListener('click', async () => {
  const cmd = buildYtDlpCommand($('youtube-url').value);
  if (!cmd) return;
  const seq = ++youtubeCopySeq;
  let copied = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(cmd);
      copied = true;
    } catch {}
  }
  if (seq !== youtubeCopySeq) return;
  if (!copied) {
    try {
      const range = document.createRange();
      range.selectNodeContents($('youtube-cmd'));
      const sel = window.getSelection?.();
      sel?.removeAllRanges?.();
      sel?.addRange?.(range);
      copied = Boolean(document.execCommand?.('copy'));
      if (copied) sel?.removeAllRanges?.();
    } catch {}
  }
  if (seq !== youtubeCopySeq) return;
  $('youtube-status').textContent = copied ? 'Command copied.' : 'Select the command above and copy it.';
  clearYoutubeCopyTimer();
  youtubeCopyTimer = setTimeout(() => {
    youtubeCopyTimer = null;
    if (seq === youtubeCopySeq && !$('youtube-cmd').hidden) $('youtube-status').textContent = '';
  }, 4000);
});
for (const chip of $('samples').querySelectorAll('.sample-chip')) {
  chip.addEventListener('click', () => openSample(chip.dataset.sample));
}
$('file').addEventListener('change', () => {
  openSong($('file').files[0]);
  $('file').value = '';
});
let dragTimer = 0;
const clearDropHighlight = () => {
  if (dragTimer) {
    clearTimeout(dragTimer);
    dragTimer = 0;
  }
  $('dropzone').classList.remove('is-over');
};
const hasDraggedFiles = (event) => {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes('Files'));
};
document.addEventListener('dragover', (event) => {
  if (!hasDraggedFiles(event)) return;
  event.preventDefault();
  $('dropzone').classList.add('is-over');
  if (dragTimer) clearTimeout(dragTimer);
  // Watchdog (above the HTML spec's 350 +/- 200 ms dragover cadence) clears .is-over even if dragleave is skipped.
  dragTimer = setTimeout(clearDropHighlight, 650);
});
document.addEventListener('dragleave', (event) => {
  if (dragTimer && event.target === document.documentElement) clearDropHighlight();
});
document.addEventListener('drop', (event) => {
  if (!hasDraggedFiles(event) && !event.dataTransfer?.files?.length) return;
  event.preventDefault();
  clearDropHighlight();
  const file = event.dataTransfer?.files?.[0];
  if (file) openSong(file);
});
$('split').addEventListener('click', split);
$('cancel').addEventListener('click', cancel);
$('play').addEventListener('click', () => (mixer.playing ? mixer.pause() : mixer.play()));
$('loop').addEventListener('click', () => mixer.toggleLoop());
$('loop-in').addEventListener('click', () => mixer.setLoopIn());
$('loop-out').addEventListener('click', () => mixer.setLoopOut());
$('loop-clear').addEventListener('click', () => mixer.clearLoop());
$('speed').addEventListener('change', () => mixer.setRate(Number($('speed').value)));
$('mono').addEventListener('click', () => mixer.toggleMono());
$('error-dismiss').addEventListener('click', () => showError(''));
$('reset-mix').addEventListener('click', () => mixer.reset());
const shortcuts = bindShortcutsDialog($('shortcuts-dialog'), {
  trigger: $('shortcuts-btn'),
  closeButton: $('shortcuts-close'),
});
$('ab-export').addEventListener('change', () => {
  lastAbKey = abKeyFor(exportAbRange());
  renderDownloads();
});
$('cancel-export').addEventListener('click', () => state.exportCancel?.());
$('save-zip').addEventListener('click', () => saveZip($('zip-format').value));
for (const button of $('mix-presets').querySelectorAll('[data-mix-preset]')) {
  button.addEventListener('click', () => applyMixPreset(button.dataset.mixPreset));
}
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || isComposingKey(event) || hasShortcutModifier(event, { allowAlt: event.key === '[' || event.key === ']' })) return;
  if (isEditableTarget(event.target)) return;
  if (shortcuts.isOpen()) {
    if (event.key === 'Escape' || event.key === '?') {
      event.preventDefault();
      if (!event.repeat) shortcuts.close();
    }
    return;
  }
  if ($('mixer').hidden || state.job) return;
  if (event.key === '?') {
    event.preventDefault();
    if (event.repeat) return;
    shortcuts.open(document.activeElement?.isConnected ? document.activeElement : $('shortcuts-btn'));
    return;
  }
  const onButton = Boolean(/** @type {any} */ (event.target)?.closest?.('button, a, summary'));
  const onSlider = Boolean(/** @type {any} */ (event.target)?.closest?.('[role="slider"]'));
  if (event.key === ' ') {
    if (onButton || onSlider) return;
    event.preventDefault();
    if (event.repeat) return;
    if (mixer.playing) mixer.pause();
    else mixer.play();
  } else if (event.key === 'l' || event.key === 'L') {
    event.preventDefault();
    if (event.repeat) return;
    mixer.toggleLoop();
  } else if (event.key === 'm' || event.key === 'M') {
    event.preventDefault();
    if (event.repeat) return;
    mixer.toggleMono();
  } else if (event.key === '[') {
    event.preventDefault();
    if (!state.saving) mixer.setLoopIn();
  } else if (event.key === ']') {
    event.preventDefault();
    if (!state.saving) mixer.setLoopOut();
  } else if ((event.key === 'r' || event.key === 'R') && state.stems && mixer.hasChanges()) {
    event.preventDefault();
    mixer.reset();
  } else if (!onSlider && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 5);
    mixer.seek(mixer.time() + delta);
  } else if (!onSlider && (event.key === 'Home' || event.key === '0')) {
    event.preventDefault();
    mixer.seek(0);
  } else if (!onSlider && event.key === 'End') {
    event.preventDefault();
    mixer.seek(mixer.duration);
  } else if (state.stems) {
    const codeDigit = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 }[event.code];
    const keyDigit = event.key >= '1' && event.key <= '4' ? Number(event.key) - 1 : undefined;
    const stemIdx = codeDigit ?? keyDigit;
    if (stemIdx !== undefined && mixer.tracks[stemIdx]) {
      event.preventDefault();
      if (event.repeat) return;
      mixer.toggle(mixer.tracks[stemIdx], event.shiftKey ? 'muted' : 'solo');
    }
  }
});
$('model-load').addEventListener('click', () => {
  showError('');
  loadModel();
});
countToolControls('stemmer');
window.addEventListener('beforeunload', (event) => {
  if (state.job || state.saving) {
    event.preventDefault();
    event.returnValue = '';
  }
});
window.addEventListener('pagehide', (event) => {
  cancelAnimationFrame(/** @type {any} */ (showTime).frame);
  clearDropHighlight();
  youtubeCopySeq++;
  resetYoutubeStatus();
  for (const { abortScrub, cancelScrub } of rows) (abortScrub || cancelScrub)?.();
  if (mixer.playing) mixer.pause();
  if (state.job?.timer) {
    clearInterval(state.job.timer);
    state.job.timer = null;
  }
  if (!event.persisted) {
    state.exportCancel?.();
    if (state.job) {
      state.job.buffers = null;
      state.job = null;
    }
    state.stems = null;
    state.song = null;
    worker?.terminate();
    worker = null;
    for (const { disposeScrub, wave } of rows) { disposeScrub?.(); wave.remove(); }
    shortcuts.dispose();
    mixer.dispose();
    clearExportCaches();
  }
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  if (state.job && !state.job.timer) {
    state.job.timer = setInterval(showWork, 500);
    showWork();
  }
});

$('song-note').textContent = `WAV, MP3, FLAC, M4A, OGG, MP4 or WebM · Up to ${MAX_MINUTES} minutes`;
const crashed = await lastCrash();
if (crashed) {
  showError(explainCrash(crashed));
  const eventName = crashed === 'split' ? 'stemmer_split'
    : crashed === 'reading' ? 'stemmer_import_error'
    : crashed === 'export' ? 'stemmer_export_error'
    : 'stemmer_model';
  track(eventName, {
    result: 'error', error_code: 'crash', ...(eventName === 'stemmer_model' ? { action: crashed } : {}),
  });
} else if (IN_APP) {
  $('in-app').textContent = `This app's built-in browser may be too small for the model. Use the app's menu to open the page in ${BROWSER}.`;
  $('in-app').hidden = false;
}
if (!navigator.gpu) {
  setModel('failed', 'This browser cannot run the model');
  track('stemmer_model', { result: 'error', error_code: 'no_webgpu' });
  $('model-load').hidden = true;
  showError(explain('no-gpu'));
} else if (crashed || navigator.connection?.saveData || (!navigator.connection && IOS) || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (hover: none)').matches)) {
  // Phones and metered connections ask before a download of this size. After a crash, loading by itself could repeat it forever.
  setModel('waiting', `${mb(DOWNLOAD)} MB download`, 'Saved for next time');
} else {
  loadModel();
}
