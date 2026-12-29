// Stemmer's page. The networks load while a song is being chosen; Split waits for both.
import { DOWNLOAD } from './engine/files.js';
import { Mixer } from './mixer.js';
import { Wave } from './wave.js';

const SR = 44100;
const MAX_MINUTES = 15; // four stereo stems of this length take 1.3 GB of memory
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

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const since = (start) => (performance.now() - start) / 1000;
function track(event, params) {
  try { window.protocodusAnalytics?.track(event, params); }
  catch { /* A blocked tag must never interrupt splitting or saving. */ }
}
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
  gain: null, // what keeps the loudest stem from clipping, worked out once
};
let worker;
let rows = [];

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------
function setModel(name, title, note = '', percent = state.percent) {
  Object.assign(state, { model: name, percent });
  $('model').dataset.state = name;
  if ($('model-title').textContent !== title) $('model-title').textContent = title;
  $('model-note').textContent = note;
  $('model-bar').firstElementChild.style.width = `${percent}%`;
  $('model-bar').setAttribute('aria-valuenow', Math.floor(percent));
  $('model-load').hidden = name !== 'waiting' && name !== 'failed';
  $('model-load').textContent = name === 'failed' ? 'Try again' : 'Load the model';
  showSplit();
}

const FAILURES = [
  ['no_webgpu', /no-gpu/, 'Stemmer needs WebGPU, which this browser or graphics card does not offer. Try the current Chrome, Edge or Safari on a computer.'],
  ['graphics', /memory|allocat|device.*lost|lost.*device|instance reference/i, 'The graphics card ran out of memory or stopped. Close other tabs and apps, then try again.'],
  ['network', /fetch|network|HTTP|Incomplete/i, 'The model could not be downloaded. Check your connection and try again. Finished parts are kept.'],
];
const failure = (message) => FAILURES.find(([, pattern]) => pattern.test(message)) || ['other', null, `Something went wrong: ${message}`];
const explain = (message) => failure(message)[2];

function loadModel() {
  worker?.terminate();
  state.loadingSince = performance.now();
  setModel('downloading', 'Loading the model', '', 0);
  worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => receive[data.type](data);
  worker.onerror = (event) => {
    event.preventDefault();
    receive.error({ loading: true, message: event.message || 'the model could not start' });
  };
}

const receive = {
  download({ loaded, total }) {
    if (state.model !== 'downloading') return;
    setModel('downloading', 'Loading the model', `${mb(Math.min(loaded, total))} of ${mb(total)} MB, downloaded only once. You can already choose a song.`, Math.min(100, (100 * loaded) / total));
  },
  preparing() {
    setModel('preparing', 'Preparing the model', 'Moving it to your graphics card.', 100);
  },
  ready() {
    setModel('ready', 'Model ready', '', 100);
    track('stemmer_model', { result: 'complete', duration_seconds: since(state.loadingSince) });
  },
  chunk(data) {
    if (data.id === state.job?.id) addChunk(data);
  },
  error({ message }) {
    console.error(message);
    const working = state.job;
    track(working ? 'stemmer_split' : 'stemmer_model', {
      result: 'error', error_code: failure(message)[0], duration_seconds: since(working?.startedAt ?? state.loadingSince),
    });
    if (working) {
      endJob();
      showSong();
    }
    // A card that failed once has to be set up again. The download is kept.
    worker.terminate();
    setModel('failed', message === 'no-gpu' ? 'This browser cannot run the model' : 'The model is not loaded', '', 0);
    showError(explain(message));
  },
};

function showError(text) {
  $('error').textContent = text;
  $('error').hidden = !text;
}

// ---------------------------------------------------------------------------
// The song
// ---------------------------------------------------------------------------
async function openSong(file, sampleKey = '') {
  if (!file || state.reading || state.job) return;
  showError('');
  state.reading = true;
  state.sample = sampleKey;
  showSplit();
  try {
    // Decodes at the model's rate, whatever the sound card runs at.
    const decoded = await new OfflineAudioContext(2, 1, SR).decodeAudioData(await file.arrayBuffer())
      .catch(() => { throw new Error(`“${file.name}” could not be read. Try exporting it as WAV or MP3.`); });
    if (decoded.duration > MAX_MINUTES * 60) throw new Error(`“${file.name}” is ${clock(decoded.duration)} long. Stemmer takes up to ${MAX_MINUTES} minutes.`);
    state.song = { name: file.name.replace(/\.[^.]+$/, ''), buffer: decoded };
    state.stems = null;
    state.gain = null;
    $('song-name').textContent = file.name;
    $('song-note').textContent = `${clock(decoded.duration)}, ${decoded.numberOfChannels === 1 ? 'mono' : 'stereo'}`;
    $('browse').textContent = 'Choose another';
    showSong();
    track('stemmer_start');
  } catch (error) {
    state.sample = '';
    showError(error.message);
    track('stemmer_import_error');
  }
  state.reading = false;
  showSplit();
}

async function openSample(key) {
  const sample = SAMPLES[key];
  if (!sample || state.reading || state.job || state.saving) return;
  showError('');
  state.reading = true;
  state.sample = key;
  showSplit();
  try {
    const response = await fetch(sample.path);
    if (!response.ok) throw new Error(`Could not load the ${sample.label.toLowerCase()} (HTTP ${response.status}).`);
    const blob = await response.blob();
    const file = new File([blob], sample.filename, { type: 'audio/mpeg' });
    state.reading = false;
    await openSong(file, key);
  } catch (error) {
    state.sample = '';
    state.reading = false;
    showError(error.message);
    track('stemmer_import_error');
    showSplit();
  }
}

/** Says why Split has to wait. */
function showSplit() {
  const { song, reading, job, model, percent, stems } = state;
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
  const waiting = { downloading: `the model, ${Math.floor(percent)}% loaded`, preparing: 'the model, almost ready' }[model];
  $('split-note').textContent = reading ? 'Reading the song…'
    : job || stems ? ''
    : song && waiting ? `Split unlocks when the model is here. Waiting for ${waiting}.`
    : song && !ready ? 'Load the model to split this song.'
    : ready && !song ? 'The model is ready. Choose a song to split.' : '';
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------
let jobs = 0;

function split() {
  const { buffer } = state.song;
  // Send a single channel for mono songs to halve transfer and worker memory.
  const channels = buffer.numberOfChannels === 1
    ? [buffer.getChannelData(0).slice()]
    : [0, 1].map((c) => buffer.getChannelData(c).slice());
  mixer.pause();
  showError('');
  track('stemmer_split_start');
  state.job = {
    id: ++jobs, startedAt: performance.now(), done: 0, count: 0,
    buffers: STEMS.map(() => new AudioBuffer({ numberOfChannels: 2, length: buffer.length, sampleRate: SR })),
  };
  showRows(ROWS.map((i) => ({ ...STEMS[i], index: i, buffer: state.job.buffers[i] })));
  $('mixer').classList.add('is-working');
  $('work').hidden = false;
  state.job.timer = setInterval(showWork, 500);
  showWork();
  showSplit();
  mixerChanged();
  worker.postMessage({ type: 'split', id: state.job.id, channels }, channels.map((channel) => channel.buffer));
}

function showWork() {
  const { done, count, startedAt, firstAt } = state.job;
  const now = performance.now();
  const each = done > 1 ? (state.job.lastAt - firstAt) / (done - 1) : 0;
  // Between two parts the bar moves on by the clock, up to the next part's end.
  const part = each ? Math.min(0.95, (now - state.job.lastAt) / each) : 0;
  const percent = count ? (100 * Math.min(count, done + part)) / count : 0;
  $('work-bar').firstElementChild.style.width = `${percent}%`;
  $('work-bar').setAttribute('aria-valuenow', Math.floor(percent));
  $('work-stage').textContent = count ? `Splitting part ${Math.min(count, done + 1)} of ${count}` : 'Listening to the first seconds';
  $('work-meta').textContent = each ? `${Math.floor(percent)}% · about ${clock(Math.max(1, ((count - done - part) * each) / 1000))} left`
    : `${clock((now - startedAt) / 1000)} elapsed`;
}

function addChunk({ done, count, from, stems }) {
  const { job } = state;
  job.firstAt ||= performance.now();
  Object.assign(job, { done, count, lastAt: performance.now() });
  for (const row of rows) {
    const channels = stems[row.index];
    if (!channels[0].length) continue;
    channels.forEach((channel, c) => row.buffer.copyToChannel(channel, c, from));
    row.wave.add(channels, from);
  }
  showWork();
  if (done < count) return;
  const seconds = Math.round(since(job.startedAt));
  track('stemmer_split', { result: 'complete', duration_seconds: seconds });
  endJob();
  state.stems = rows.map((row) => row.buffer);
  // Release the original decoded AudioBuffer once splitting completes (up to 317 MB for 15 min).
  state.song.buffer = null;
  mixer.load(state.stems);
  $('mixer-note').textContent = `Done in ${clock(seconds)}. Click a waveform to play from there.`;
  showSplit();
  mixerChanged();
}

function endJob() {
  clearInterval(state.job.timer);
  state.job = null;
  $('work').hidden = true;
  $('mixer').classList.remove('is-working');
}

function showSong() {
  showRows([{ name: 'Song', color: '#15181c', buffer: state.song.buffer, whole: true }]);
  mixer.load([state.song.buffer]);
}

function cancel() {
  worker.postMessage({ type: 'cancel' });
  track('stemmer_split', { result: 'cancelled', duration_seconds: since(state.job.startedAt) });
  endJob();
  showSong();
  showSplit();
}

// ---------------------------------------------------------------------------
// Listening
// ---------------------------------------------------------------------------
const mixer = new Mixer(mixerChanged);

function showRows(list) {
  for (const { wave } of rows) wave.remove();
  $('mixer').hidden = false;
  $('mixer-note').textContent = '';
  rows = list.map(({ name, color, index, buffer, whole }, at) => {
    const canvas = el('canvas');
    const head = el('i', { className: 'row-head' });
    const paper = el('div', { className: 'row-paper', tabIndex: 0 }, canvas, head);
    paper.setAttribute('role', 'slider');
    paper.setAttribute('aria-label', `Position in ${name}`);
    paper.setAttribute('aria-valuemin', '0');
    paper.setAttribute('aria-valuemax', Math.round(buffer.duration));
    const press = (event) => {
      if (state.job || event.button) return;
      const box = paper.getBoundingClientRect();
      mixer.play(((event.clientX - box.left) / box.width) * buffer.duration);
    };
    paper.addEventListener('click', press);
    paper.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[event.key];
      if (state.job || (!step && event.key !== 'Enter')) return;
      event.preventDefault();
      if (step) mixer.seek(mixer.time() + step);
      else mixer.play();
    });
    const node = el('li', { className: `row${whole ? ' is-song' : ''}` }, el('span', { className: 'row-name', textContent: name }));
    node.style.setProperty('--ink-row', color);
    const row = { name, index, buffer, node, paper, head, wave: new Wave(canvas, color, buffer.length) };
    if (!whole) {
      const toggle = (what, label) => {
        const button = el('button', { type: 'button', textContent: label });
        button.setAttribute('aria-label', `${label} ${name}`);
        button.dataset.cta = `${label}-${name}`.toLowerCase();
        button.addEventListener('click', () => mixer.toggle(mixer.tracks[at], what));
        return button;
      };
      row.mute = toggle('muted', 'Mute');
      row.solo = toggle('solo', 'Solo');
      row.save = el('button', { type: 'button', className: 'btn-text', textContent: 'Download' });
      row.save.setAttribute('aria-label', `Download ${name}`);
      row.save.dataset.cta = `download-${name}`.toLowerCase();
      row.save.addEventListener('click', () => save([row]));
      node.append(el('div', { className: 'row-switches' }, row.mute, row.solo));
    }
    node.append(paper);
    if (row.save) node.append(row.save);
    if (whole) row.wave.add(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)));
    return row;
  });
  $('rows').replaceChildren(...rows.map(({ node }) => node));
}

function mixerChanged() {
  const working = Boolean(state.job);
  $('play').disabled = working || !mixer.tracks.length;
  $('play').parentElement.classList.toggle('is-playing', mixer.playing);
  $('play').setAttribute('aria-label', mixer.playing ? 'Pause' : 'Play');
  $('save-all').hidden = !state.stems;
  rows.forEach((row, i) => {
    if (!row.mute) return;
    const track = state.stems && mixer.tracks[i];
    for (const button of [row.mute, row.solo]) button.disabled = !track;
    row.save.disabled = !track || state.saving;
    row.mute.setAttribute('aria-pressed', Boolean(track?.muted));
    row.solo.setAttribute('aria-pressed', Boolean(track?.solo));
    row.node.classList.toggle('is-quiet', Boolean(track) && !mixer.audible(track));
  });
  showTime();
}

function showTime() {
  const time = mixer.time();
  const { duration } = mixer;
  $('time').textContent = state.job ? 'Ready to play when the split is done' : `${clock(time)} / ${clock(duration)}`;
  for (const { head, paper } of rows) {
    head.style.left = `${duration ? (100 * time) / duration : 0}%`;
    paper.setAttribute('aria-valuenow', Math.round(time));
    paper.setAttribute('aria-valuetext', clock(time));
  }
  cancelAnimationFrame(showTime.frame);
  if (mixer.playing) showTime.frame = requestAnimationFrame(showTime);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------
/** A stem can peak above full scale although the song does not. Only 32-bit float can hold that, so
 * for other formats all four are turned down by the same amount and still add up to the song. */
function headroom() {
  let peak = 1;
  for (const buffer of state.stems) {
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
    }
  }
  return 1 / peak;
}

function encode(buffer, format, gain) {
  const channels = [0, 1].map((c) => buffer.getChannelData(c).slice());
  return new Promise((resolve, reject) => {
    const encoder = new Worker(new URL('./engine/export.js', import.meta.url), { type: 'module' });
    encoder.onmessage = ({ data }) => {
      encoder.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.bytes);
    };
    encoder.onerror = (event) => {
      event.preventDefault();
      encoder.terminate();
      reject(new Error(event.message || 'the encoder could not start'));
    };
    encoder.postMessage({ channels, sr: SR, format, gain }, channels.map((channel) => channel.buffer));
  });
}

async function save(list) {
  const format = $('format').value;
  const type = format.split('_')[0];
  const { name } = state.song;
  state.saving = true;
  $('download-all').disabled = $('format').disabled = true;
  showSplit();
  mixerChanged();
  try {
    const gain = format === 'wav_32' ? 1 : (state.gain ??= headroom());
    for (const row of list) {
      $('mixer-note').textContent = `Preparing ${row.name} as ${type.toUpperCase()}…`;
      const bytes = await encode(row.buffer, format, gain);
      const url = URL.createObjectURL(new Blob([bytes], { type: { wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg' }[type] }));
      el('a', { href: url, download: `${name} - ${row.name}.${type}` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      track('stemmer_download', { file_extension: type });
    }
    $('mixer-note').textContent = gain < 1
      ? `Saved. All stems are ${(-20 * Math.log10(gain)).toFixed(1)} dB quieter, so that the loudest one does not clip.` : 'Saved.';
  } catch (error) {
    $('mixer-note').textContent = '';
    showError(`The file could not be made: ${error.message}`);
    track('stemmer_export_error', { file_extension: type });
  }
  state.saving = false;
  $('download-all').disabled = $('format').disabled = false;
  showSplit();
  mixerChanged();
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
$('browse').addEventListener('click', () => $('file').click());
for (const chip of $('samples').querySelectorAll('.sample-chip')) {
  chip.addEventListener('click', () => openSample(chip.dataset.sample));
}
$('file').addEventListener('change', () => {
  openSong($('file').files[0]);
  $('file').value = '';
});
for (const type of ['dragover', 'dragleave', 'drop']) {
  document.addEventListener(type, (event) => {
    event.preventDefault();
    $('dropzone').classList.toggle('is-over', type === 'dragover');
    if (type === 'drop') openSong(event.dataTransfer.files[0]);
  });
}
$('split').addEventListener('click', split);
$('cancel').addEventListener('click', cancel);
$('play').addEventListener('click', () => (mixer.playing ? mixer.pause() : mixer.play()));
$('download-all').addEventListener('click', () => save(rows));
$('model-load').addEventListener('click', () => {
  showError('');
  loadModel();
});
// The tool has data-analytics-ignore because its links carry song names, so it counts its buttons itself.
$('main').addEventListener('click', (event) => {
  const button = event.target.closest('button, .row-paper');
  if (!button) return;
  const name = button.id || button.dataset.cta || 'seek';
  track('ui_action', { cta_id: `stemmer_${name.replace(/-/g, '_')}`, cta_location: 'tool', action: 'click' });
}, true);
window.addEventListener('beforeunload', (event) => {
  if (state.job) event.preventDefault();
});

if (!navigator.gpu) {
  setModel('failed', 'This browser cannot run the model');
  track('stemmer_model', { result: 'error', error_code: 'no_webgpu' });
  $('model-load').hidden = true;
  showError(explain('no-gpu'));
} else if (navigator.connection?.saveData || matchMedia('(pointer: coarse) and (hover: none)').matches) {
  // Phones and metered connections ask before a download of this size.
  setModel('waiting', `The model is a ${mb(DOWNLOAD)} MB download`, 'It is kept for your next visit.');
} else {
  loadModel();
}
