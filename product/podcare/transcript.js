// @ts-check
// The transcript under the finished version: writes it, plays from a word, marks the word that is
// spoken and searches. dsp/transcribe-worker.js does the listening.
import { fileButton } from '../../assets/js/audio-downloads.js';
import { hasShortcutModifier, isComposingKey } from '../../assets/js/audio-tools.js';
import { formatTime } from './player.js';
import { language as pageLanguage, t } from './i18n.js';
import { LANGUAGES, downloadBytes, recognizer, usesLongPieces } from './dsp/languages.js';

const LEAD_S = 0.05;
const NOTE_DONE = 'Select a word to listen. Check the text before publishing.';
const SENTENCE = /[.?!…。！？؟۔।॥]["’”」』]?$/u;
const NO_SPACE = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー。，！？、]$/u;

const $ = (id) => document.getElementById(`transcript-${id}`);

function displayLanguage(code) {
  try {
    return new Intl.DisplayNames([pageLanguage], { type: 'language' }).of(code);
  } catch {
    return code.toUpperCase();
  }
}

function fillLanguages() {
  $('language').querySelector('optgroup')?.remove();
  const group = document.createElement('optgroup');
  group.label = t('Choose a language');
  const options = LANGUAGES.filter(code => code !== 'en').map(code => new Option(displayLanguage(code), code));
  options.sort((a, b) => a.text.localeCompare(b.text, pageLanguage));
  group.append(...options);
  $('language').append(group);
}

// Wide CJK characters use two columns. Combining marks take no extra space.
function columns(text) {
  let width = 0;
  for (const ch of text) {
    if (/\p{M}/u.test(ch)) continue;
    // The prolonged sound mark ー is shared by kana scripts. Count it,
    // ideographic punctuation and full-width forms as wide characters.
    width += /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}ー\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u.test(ch) ? 2 : 1;
  }
  return width;
}

// Balance 2-line space-separated captions to avoid 1-word orphan bottom lines while keeping <=42 cols/line.
function balanceTwoLines(cueWords, fallback) {
  if (cueWords.length < 3) return fallback;
  const widths = cueWords.map(columns);
  const total = widths.reduce((sum, w) => sum + w, cueWords.length - 1);
  let bestSplit = -1;
  let bestDiff = Math.abs(columns(fallback[0]) - columns(fallback[1]));
  let w1 = 0;
  for (let i = 0; i < cueWords.length - 1; i++) {
    w1 += (i > 0 ? 1 : 0) + widths[i];
    const w2 = total - w1 - 1;
    if (w1 > 42 || w2 > 42) continue;
    const diff = Math.abs(w1 - w2);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i + 1;
    }
  }
  return bestSplit > 0
    ? [cueWords.slice(0, bestSplit).join(' '), cueWords.slice(bestSplit).join(' ')]
    : fallback;
}

// Build non-overlapping timed cues for SubRip and WebVTT. Never silently drop a cue when
// rounded millisecond boundaries collide; keep cue times strictly increasing.
export function subtitleCues(words, duration) {
  if (!words?.length) return [];
  const hasDur = Number.isFinite(duration) && duration > 0;
  const durS = hasDur ? duration : 0;
  const maxEnd = hasDur ? Math.max(1, Math.round(durS * 1000)) : 0;
  const cues = [];
  let lastEnd = 0;
  for (let i = 0; i < words.length;) {
    if (!words[i]?.text || !words[i].text.trim()) {
      i++;
      continue;
    }
    const firstStart = Number.isFinite(words[i].start) ? Math.max(0, words[i].start) : lastEnd / 1000;
    const rawStart = Math.round(firstStart * 1000);
    const start = Math.max(lastEnd, maxEnd > 0 ? Math.min(maxEnd - 1, rawStart) : rawStart);
    const lines = [''];
    const cueWords = [];
    let hasJoined = false;
    let lastLang = undefined;
    let hasWord = false;
    let end = firstStart;
    do {
      const { text, joined } = words[i];
      if (!text || !text.trim()) {
        i++;
        continue;
      }
      const at = Number.isFinite(words[i].start) ? Math.max(0, words[i].start) : end;
      const until = Number.isFinite(words[i].end) ? Math.max(at, words[i].end) : at;
      // Start a new cue when automatic detection switches languages.
      // Mixed left-to-right and right-to-left passages need separate cues.
      if (lines[0] && ((hasWord && words[i].language !== lastLang) || at - end > 0.65 || until * 1000 - start > 6000)) break;
      if (lines.at(-1) && columns(lines.at(-1)) + (joined ? 0 : 1) + columns(text) > 42) {
        if (lines.length === 2) break;
        lines.push('');
      }
      lines[lines.length - 1] += (lines.at(-1) && !joined ? ' ' : '') + text;
      cueWords.push(text);
      if (joined) hasJoined = true;
      lastLang = words[i].language;
      hasWord = true;
      end = until;
      i++;
      if (SENTENCE.test(text)) break;
    } while (i < words.length);
    if (!lines[0]) continue;
    // Leave a short reading tail without overlapping the next cue or running past the file.
    let nextIdx = i;
    while (nextIdx < words.length && (!words[nextIdx]?.text || !words[nextIdx].text.trim())) nextIdx++;
    const nextWord = words[nextIdx];
    const nextStart = Number.isFinite(nextWord?.start) ? Math.max(0, nextWord.start) : (hasDur ? durS : Infinity);
    const nextLimit = Number.isFinite(nextStart)
      ? Math.round((hasDur ? Math.min(nextStart, durS) : nextStart) * 1000)
      : Infinity;
    const idealEnd = Math.max(start + 800, Math.round(end * 1000) + 150);
    const limit = nextLimit > start
      ? nextLimit
      : nextWord
        ? start + 1
        : maxEnd > 0
          ? Math.max(start + 1, Math.min(maxEnd, Math.max(start + 200, Math.round(end * 1000))))
          : idealEnd;
    const balanced = lines.length === 2 && !hasJoined ? balanceTwoLines(cueWords, lines) : lines;
    const cueText = balanced.join('\n');
    if (maxEnd > 0 && start >= maxEnd && cues.length > 0) {
      cues[cues.length - 1].text += '\n' + cueText;
      continue;
    }
    const endMs = maxEnd > 0
      ? Math.min(maxEnd, Math.max(start + 1, Math.min(limit, idealEnd)))
      : Math.max(start + 1, Math.min(limit, idealEnd));
    lastEnd = endMs;
    cues.push({ startMs: start, endMs, text: cueText });
  }
  return cues;
}

const utf8 = new TextEncoder();

function formatStamp(ms, sep) {
  const total = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0;
  const millis = total % 1000;
  const secs = Math.floor(total / 1000) % 60;
  const mins = Math.floor(total / 60000) % 60;
  const hours = Math.floor(total / 3600000);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}${sep}${String(millis).padStart(3, '0')}`;
}

function sanitizeCueLines(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n');
}

function formatSrt(cues) {
  if (!cues.length) return '';
  return cues.map((cue, idx) =>
    `${idx + 1}\n${formatStamp(cue.startMs, ',')} --> ${formatStamp(cue.endMs, ',')}\n${sanitizeCueLines(cue.text).replace(/-->/g, '→')}`).join('\n\n') + '\n';
}

function formatVtt(cues) {
  if (!cues.length) return 'WEBVTT\n';
  const escapeVtt = (text) => sanitizeCueLines(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return 'WEBVTT\n\n' + cues.map((cue) =>
    `${formatStamp(cue.startMs, '.')} --> ${formatStamp(cue.endMs, '.')}\n${escapeVtt(cue.text)}`).join('\n\n') + '\n';
}

// SubRip uses milliseconds and a comma decimal separator. Use the timestamps of the cleaned
// episode (including any intro) and break at a pause, a sentence or two lines of dialogue.
export function subtitles(words, duration) {
  return formatSrt(subtitleCues(words, duration));
}

// WebVTT uses dot milliseconds and requires escaping HTML-significant characters in cue text.
export function webvtt(words, duration) {
  return formatVtt(subtitleCues(words, duration));
}

// Letters that Unicode does not take apart into a plain letter and an accent.
const PLAIN = { ł: 'l', đ: 'd', ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe' };

/** The letters and digits of a text, so that case, accents and punctuation do not matter. */
export function searchable(text) {
  if (typeof text !== 'string') return '';
  return text.toLowerCase()
    .replace(/[。，、！？；：「」『』]/gu, '')
    .replace(/([\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー])[,!?;:.]+/gu, '$1')
    .normalize('NFKD')
    .replace(/[łđßøæœ]/g, (c) => PLAIN[c])
    .replace(/[\u0300-\u036f\u0640\u064b-\u065f'’]/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** The last index whose value is not above `x`, or -1. The values go up. */
function lastUpTo(list, x, value = (v) => v) {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (value(list[mid]) <= x) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export class Transcript {
  constructor(player, onStart, onDone, canWrite = () => true) {
    this.player = player;
    this.onStart = onStart;
    this.onDone = onDone;
    this.canWrite = canWrite;
    this.section = document.getElementById('transcript');
    this.box = $('text');
    this.requests = 0;

    fillLanguages();
    $('language').addEventListener('change', () => {
      if (!this.isSample) this.preference = /** @type {HTMLSelectElement} */ ($('language')).value;
      this._render(this.completed ? 'done' : 'idle');
    });
    $('write').addEventListener('click', () => this.write());
    $('edit').addEventListener('click', () => this._toggleEdit());
    $('cancel').addEventListener('click', () => {
      this._restore();
      ($('write').hidden ? $('language') : $('write')).focus({ preventScroll: true });
    });
    this.box.addEventListener('click', (event) => {
      const word = /** @type {HTMLElement | null} */ (/** @type {Element | null} */ (event.target)?.closest?.('[data-word]'));
      if (!word || !getSelection().isCollapsed) return;
      const index = Number(word.dataset.word);
      if (this.editing) this._editWord(index);
      else this._play(index);
    });
    this.box.addEventListener('keydown', (event) => this._key(event));

    $('query').addEventListener('input', () => {
      this._search();
      this._showMatch();
    });
    $('query').addEventListener('keydown', (event) => {
      if (isComposingKey(event)) return;
      if (event.key !== 'Enter' || !event.shiftKey) return;
      event.preventDefault();
      this._step(-1);
    });
    $('search').addEventListener('submit', (event) => {
      event.preventDefault();
      this._step(1);
    });
    $('previous').addEventListener('click', () => this._step(-1));
    this.drop();
  }

  setSource(isSample) {
    this.isSample = isSample;
    this._choose();
    this._render('idle');
  }

  /** Takes over the language of the page for people's own recordings. The sample is in English. */
  prefer(language) {
    this.preference = language;
  }

  _choose() {
    /** @type {HTMLSelectElement} */ ($('language')).value = this.isSample ? 'en' : this.preference || 'auto';
  }

  relabel() {
    const langEl = /** @type {HTMLSelectElement} */ ($('language'));
    const { value } = langEl;
    fillLanguages();
    langEl.value = value;
    this.exportSizesDirty = true;
    if (this.job) return; // It keeps its language. The next progress message is translated.
    if (!this.completed) this._choose();
    this._render(this.completed ? 'done' : 'idle');
  }

  // A retry can fail for reasons unrelated to the recording. Keep the
  // last complete text in memory until its replacement has succeeded.
  _restore(error = '') {
    const previous = this.previous;
    this.drop();
    if (previous) {
      this._append(previous.words, 0);
      this.completed = previous.language;
      this._render('done', error);
    } else {
      this._render('idle', error);
    }
  }

  /** Forgets the text and stops writing. */
  drop() {
    if (this.job) {
      this._rest(true);
      this.onDone('cancelled');
    }
    this.previous = this.completed = null;
    this.editing = false;
    this.activeEditor?.cancel?.();
    this.activeEditor = null;
    this.words = []; // { text, start, end, joined, language, node }
    this.paragraph = null; // { node, words } of the last one
    this.flat = ''; // the searchable text, and where in it every word starts
    this.offsets = [];
    this._pendingSpace = false;
    this.matches = []; // { from, to } as word numbers
    this.match = 0;
    this.spoken = -1;
    this.focusable = null;
    this.exportSizesDirty = true;
    this.box.replaceChildren();
    /** @type {HTMLInputElement} */ ($('query')).value = '';
    $('count').textContent = '';
    this._render('idle');
  }

  /** The place in the sound changed. Called for every frame, so it looks at the list only when the word is over. */
  follow() {
    if (!this.words.length) return;
    const t = this.player.timeOn('final') ?? -1;
    const { words, spoken } = this;
    if (t >= (words[spoken]?.start ?? -Infinity) && t < (words[spoken + 1]?.start ?? Infinity)) return;
    const next = lastUpTo(words, t, (word) => word.start);
    // Keeps the word in view, unless someone scrolled away to read.
    const following = this.player.playing && (spoken < 0 || this._isInView(words[spoken].node));
    words[spoken]?.node.classList.remove('is-spoken');
    words[next]?.node.classList.add('is-spoken');
    this.spoken = next;
    if (next >= 0 && following) this._bringIntoView(words[next].node);
  }

  async write() {
    if (!this.canWrite()) return;
    if (this.activeEditor) this.activeEditor.commit();
    const finalSource = this.player.sources.get('final');
    if (!finalSource) return;
    const { audio, sr } = finalSource;
    const language = /** @type {HTMLSelectElement} */ ($('language')).value;
    const mb = Math.ceil(downloadBytes(language) / 1e6);
    const secondsPerPiece = usesLongPieces(recognizer(language)) ? 28 : 14;
    const previous = this.completed && { language: this.completed, words: this.words.map(({ node, ...word }) => word) };
    this.drop();
    this.previous = previous;
    const job = {};
    this.job = job;
    this.onStart();
    this._render('busy');
    this._progress('Loading', 0, `0 of ${mb} MB`);
    // Keep progress and Cancel just below the sticky download controls.
    // Bottom alignment scrolls past them on shorter phone screens.
    $('picker').scrollIntoView({ block: 'start' });
    $('cancel').focus({ preventScroll: true });
    let loaded = false;
    try {
      await this._ask({ type: 'load', language }, (part) => {
        if (this.job !== job) return;
        loaded = part === 1; // From here on, only memory can run out.
        this._progress(loaded ? 'Preparing' : 'Loading', part, `${Math.round(part * mb)} of ${mb} MB`);
      });
      if (this.job !== job) return;
      loaded = true;
      const startedAt = performance.now();
      for (let at = 0; at < audio.length;) {
        const part = at / audio.length;
        const left = part ? (performance.now() - startedAt) / 1000 * (1 - part) / part : 0;
        this._progress('Writing', part, part ? `${Math.floor(part * 100)}% · ~${formatTime(Math.ceil(left))} left` : 'Starting…');
        const piece = audio.slice(at, at + secondsPerPiece * sr);
        const isLast = at + piece.length === audio.length;
        const { words, seconds, done, language: detected } = await this._ask({
          type: 'piece', audio: piece, sr, isLast, remaining: (audio.length - at) / sr,
        });
        if (this.job !== job) return;
        this._append(words, at / sr, detected);
        if (done) break;
        const advance = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * sr) : piece.length;
        at += Math.max(1, advance);
      }
      this._rest();
      const cancelFocused = document.activeElement === $('cancel');
      if (!this.words.length && this.previous) {
        this._restore(t('No words were found. Your previous transcript is still here.'));
        if (cancelFocused) (this.focusable || ($('write').hidden ? $('language') : $('write')))?.focus?.({ preventScroll: true });
        this.onDone('complete');
        return;
      }
      this.completed = this.words.length ? language : null;
      this.previous = null;
      this._render('done');
      if (cancelFocused) (this.focusable || ($('write').hidden ? $('language') : $('write')))?.focus?.({ preventScroll: true });
      this.onDone('complete');
    } catch {
      if (this.job !== job) return;
      const cancelFocused = document.activeElement === $('cancel');
      this._rest();
      this.onDone('error');
      const tip = loaded && (recognizer(language) === 'omni' ? 'Try Auto 99 languages or switch to a computer.' : 'Close other tabs and try again.');
      const message = loaded
        ? 'The transcript stopped. Your browser may have run out of memory.'
        : 'The language model could not load. Check your internet connection and try again.';
      this._restore([message, tip, previous && 'Your previous transcript is still here.'].filter(Boolean).map((text) => t(text)).join(' '));
      if (cancelFocused) (this.focusable || ($('write').hidden ? $('language') : $('write')))?.focus?.({ preventScroll: true });
    }
  }

  // Worker ----------------------------------------------------------------
  _ask(message, onProgress) {
    // A quick retry can beat the new worker's imports. Reuse the ready
    // worker and never move a running job to another one.
    if (this.replacement) {
      this.replacement.terminate();
      this.replacement = null;
    }
    this.worker ||= this._hire();
    const id = ++this.requests;
    return new Promise((resolve, reject) => {
      this.waiting = { id, resolve, reject, onProgress };
      try {
        this.worker.postMessage({ id, ...message }, message.audio ? [message.audio.buffer] : []);
      } catch (err) {
        if (this.waiting?.id === id) this.waiting = null;
        reject(err);
      }
    });
  }

  _hire() {
    const worker = new Worker(new URL('./dsp/transcribe-worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      if (!data || typeof data !== 'object') return;
      if (data.ready && this.replacement === worker) {
        this.replacement = null;
        this.worker?.terminate();
        this.worker = worker;
        return;
      }
      const { waiting } = this;
      if (worker !== this.worker || !waiting || data.id !== waiting.id) return;
      if (data.progress !== undefined) waiting.onProgress(data.progress);
      else if (data.error) waiting.reject(new Error(data.error));
      else waiting.resolve(data);
    });
    const fail = (message) => {
      if (this.replacement === worker) this.replacement = null;
      if (this.worker === worker) {
        this.worker = null;
        this.waiting?.reject(new Error(message));
      }
      try { worker.terminate(); } catch { /* ignore */ }
    };
    worker.addEventListener('error', (event) => {
      event.preventDefault();
      fail(event.message || 'Transcript worker stopped');
    });
    worker.addEventListener('messageerror', (event) => {
      event.preventDefault?.();
      fail('Transcript message could not be read');
    });
    return worker;
  }

  // Retire the model's WASM heap after a job. Keep a working copy of
  // the JS modules until the successor confirms it can run. Connectivity
  // can disappear while those imports are in flight, even when onLine
  // was true. Explicit cancellations still stop active downloads at once.
  _rest(cancelled = false) {
    this.job = null;
    this.waiting?.reject(new Error('Transcript stopped'));
    this.waiting = null;
    if (cancelled) {
      this.replacement?.terminate();
      this.replacement = null;
      this.worker?.terminate();
      this.worker = null;
    }
    if (!navigator.onLine) return;
    try {
      if (!this.worker) this.worker = this._hire();
      else {
        this.replacement?.terminate();
        this.replacement = this._hire();
        this.replacement.postMessage({ type: 'ping' });
      }
    } catch {
      this.replacement?.terminate();
      this.replacement = null;
    }
  }

  dispose() {
    this.job = null;
    this.waiting?.reject(new Error('Transcript stopped'));
    this.waiting = null;
    this.replacement?.terminate();
    this.replacement = null;
    this.worker?.terminate();
    this.worker = null;
    this.activeEditor?.cancel?.();
    this.activeEditor = null;
  }

  // Text --------------------------------------------------------------------
  _append(words, offset, detected) {
    for (const word of words) {
      const { text, start, end, language = detected } = word;
      const last = this.words.at(-1);
      const firstChar = typeof text === 'string' ? (text.match(/^./u)?.[0] ?? '') : '';
      const joined = word.joined || (word === words[0] && NO_SPACE.test(last?.text || '') && NO_SPACE.test(firstChar));
      const pause = last ? offset + start - last.end : 0;
      const sentenceEnds = SENTENCE.test(last?.text);
      // Character recognizers often omit punctuation entirely.
      if (!last || last.language !== language || pause > 1.5 || (sentenceEnds && pause > 0.5) ||
          (this.paragraph.words >= 60 && (sentenceEnds || pause > 0.25 || this.paragraph.words >= 100))) {
        const time = document.createElement('time');
        time.textContent = formatTime(offset + start);
        const body = document.createElement('span');
        body.dir = 'auto';
        if (language) body.lang = language;
        const p = document.createElement('p');
        p.append(time, body);
        this.box.append(p);
        this.paragraph = { node: body, words: 0 };
      }
      const node = document.createElement('span');
      node.dataset.word = String(this.words.length);
      node.textContent = text;
      if (this.paragraph.words && !joined) this.paragraph.node.append(' ');
      this.paragraph.node.append(node);
      this.paragraph.words++;
      this.words.push({ text, start: offset + start, end: offset + end, joined, language, node });

      this._indexWord(text, joined);
    }
    this.exportSizesDirty = true;
    if (!this.focusable && this.words.length) this._setFocusable(0);
    this._search();
    this.follow();
  }

  _render(phase, error = '') {
    const busy = phase === 'busy';
    const language = /** @type {HTMLSelectElement} */ ($('language')).value;
    const current = this.completed === language;
    const detected = new Set(this.words.map(w => w.language).filter(Boolean));
    const label = current && language === 'auto' && detected.size
      ? t('Detected {names}', { names: [...detected].map(displayLanguage).join(', ') }) : '';
    const size = Math.ceil(downloadBytes(language) / 1e6);
    const extended = recognizer(language) === 'omni';
    const extra = extended ? ` · ${t('Auto-detects speech, best on desktop')}`
      : language === 'auto' ? ` · ${t('Pick your language if you know it. More languages in Auto 1,600+.')}` : '';
    // A short clip can sound like a related language. Never recommend
    // the model's own guess as the way to correct a possible mistake.
    const tip = this.editing
      ? 'Select a word to edit it.'
      : label && detected.size === 1
      ? 'Select a word to listen. If the text looks wrong, choose the spoken language above.'
      : NOTE_DONE;
    const canRead = this.canWrite();
    const locked = busy || !canRead;
    this.section.classList.toggle('is-busy', busy);
    this.section.classList.toggle('is-editing', this.editing && !busy && this.words.length > 0);
    /** @type {HTMLSelectElement} */ ($('language')).disabled = locked;
    $('write').hidden = busy || current;
    /** @type {HTMLButtonElement} */ ($('write')).disabled = !canRead;
    $('write').textContent = t(this.completed ? 'Rewrite transcript' : 'Write the transcript');
    /** @type {HTMLButtonElement} */ ($('edit')).disabled = locked || !this.words.length;
    $('edit').setAttribute('aria-pressed', String(this.editing));
    $('edit').textContent = t('Edit text');
    if ($('copy')) /** @type {HTMLButtonElement} */ ($('copy')).disabled = locked || !this.words.length;
    for (const ctrl of [$('language'), $('write'), $('edit'), $('copy')]) {
      if (!ctrl) continue;
      if (!canRead) ctrl.dataset.reading = '';
      else delete ctrl.dataset.reading;
    }
    $('exports').hidden = phase !== 'done' || !this.words.length;
    if (!$('exports').hidden) {
      if (this.exportSizesDirty) this._renderExportSizes();
      for (const btn of /** @type {NodeListOf<HTMLButtonElement>} */ ($('exports').querySelectorAll('button:not(.strip-play)'))) {
        if (!this.canWrite()) {
          btn.dataset.reading = '';
          btn.disabled = true;
        } else if (btn.hasAttribute('data-reading')) {
          btn.disabled = false;
          delete btn.dataset.reading;
        }
      }
    }
    $('progress').hidden = !busy;
    $('search').hidden = phase === 'idle' || !this.words.length;
    $('text').hidden = !busy && !this.words.length;
    $('error').textContent = error;
    $('error').hidden = !error;
    $('note').textContent = this.editing && this.words.length ? t('Select a word to edit it.')
      : current ? [label, t(tip)].filter(Boolean).join(' · ')
      : phase === 'done' && !this.words.length ? t('No words found. Try selecting the spoken language.')
      : t(`On this device · Up to ${size} MB on first use`) + extra;
    $('note').hidden = busy;
  }

  _renderExportSizes() {
    this.exportSizesDirty = false;
    const cues = subtitleCues(this.words, this.player.duration('final'));
    const texts = {
      txt: [...this.box.querySelectorAll('p > span')].map(p => p.textContent.trim()).join('\n\n') + '\n',
      srt: formatSrt(cues),
      vtt: formatVtt(cues),
    };
    for (const format of ['txt', 'srt', 'vtt']) {
      const bytes = utf8.encode(texts[format]).byteLength;
      fileButton($(format), format.toUpperCase(), { bytes }, { action: t('Download') });
    }
  }

  _toggleEdit() {
    if (!this.words.length) return;
    if (this.editing && this.activeEditor) this.activeEditor.commit();
    this.editing = !this.editing;
    this._render('done');
  }

  _indexWord(text, joined) {
    const token = searchable(text);
    if (!joined && this.flat) this._pendingSpace = true;
    if (token && this._pendingSpace) {
      this.flat += ' ';
      this._pendingSpace = false;
    }
    this.offsets.push(this.flat.length);
    this.flat += token;
  }

  _rebuildSearchIndex() {
    this.flat = '';
    this.offsets = [];
    this._pendingSpace = false;
    for (const word of this.words) {
      this._indexWord(word.text, word.joined);
    }
  }

  _editWord(index) {
    const word = this.words[index];
    if (!word) return;
    if (this.activeEditor) {
      if (this.activeEditor.index === index) return;
      this.activeEditor.commit();
    }
    const { node } = word;
    const original = word.text;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'transcript-edit-input';
    input.dataset.analyticsCta = 'transcript-word-edit';
    input.value = original;
    input.setAttribute('aria-label', t('Edit text'));
    input.style.width = `${Math.max(4, original.length + 1)}ch`;
    let closed = false;
    const finish = (save, restoreFocus) => {
      if (closed) return;
      closed = true;
      if (this.activeEditor?.input === input) this.activeEditor = null;
      const next = save ? input.value.trim() : original;
      word.text = next || original;
      node.textContent = word.text;
      if (save && word.text !== original) {
        this.exportSizesDirty = true;
        this._rebuildSearchIndex();
        this._search();
        if (!$('exports').hidden) this._renderExportSizes();
      }
      if (restoreFocus) {
        this._setFocusable(index);
        node.focus({ preventScroll: true });
      }
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (isComposingKey(event)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true, true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false, true);
      }
    });
    input.addEventListener('input', () => {
      input.style.width = `${Math.max(4, input.value.length + 1)}ch`;
    });
    input.addEventListener('blur', () => finish(true, false));
    this.activeEditor = {
      index,
      input,
      commit: () => finish(true, false),
      cancel: () => { closed = true; if (this.activeEditor?.input === input) this.activeEditor = null; },
    };
    node.replaceChildren(input);
    input.focus({ preventScroll: true });
    input.select();
  }

  exportText(format) {
    if (this.activeEditor) this.activeEditor.commit();
    if (format === 'srt') return subtitles(this.words, this.player.duration('final'));
    if (format === 'vtt') return webvtt(this.words, this.player.duration('final'));
    return [...this.box.querySelectorAll('p > span')].map(p => p.textContent.trim()).join('\n\n') + '\n';
  }

  _progress(stage, part, meta) {
    const percent = Math.round(part * 100);
    $('stage').textContent = t(stage);
    $('meta').textContent = t(meta);
    /** @type {HTMLElement} */ ($('bar').firstChild).style.width = `${percent}%`;
    $('bar').setAttribute('aria-valuenow', String(percent));
    $('search').hidden = !this.words.length;
  }

  _play(index) {
    this._setFocusable(index);
    this.player.play('final', Math.max(0, this.words[index].start - LEAD_S));
  }

  // Only one word is a tab stop. The arrow keys move it.
  _setFocusable(index) {
    this.focusable?.removeAttribute('tabindex');
    this.focusable?.removeAttribute('role');
    this.focusable = this.words[index].node;
    this.focusable.tabIndex = 0;
    this.focusable.setAttribute('role', 'link');
  }

  _key(event) {
    const { words } = this;
    const from = Number(event.target.dataset.word);
    if (Number.isNaN(from) || isComposingKey(event) || hasShortcutModifier(event)) return;
    if (event.key === 'Enter') {
      if (this.editing) this._editWord(from);
      else this._play(from);
      return;
    }
    const paragraph = event.target.closest('p');
    const rtl = getComputedStyle(event.target).direction === 'rtl';
    const firstOf = (p) => {
      const node = p?.querySelector('[data-word]');
      return node ? Number(node.dataset.word) : from;
    };
    const to = {
      ArrowLeft: () => from + (rtl ? 1 : -1),
      ArrowRight: () => from + (rtl ? -1 : 1),
      ArrowUp: () => firstOf(paragraph?.previousSibling),
      ArrowDown: () => firstOf(paragraph?.nextSibling),
      Home: () => 0,
      End: () => words.length - 1,
    }[event.key]?.();
    if (to === undefined) return;
    event.preventDefault();
    if (!words[to]) return;
    this._setFocusable(to);
    words[to].node.focus({ preventScroll: true });
    this._bringIntoView(words[to].node);
  }

  _isInView(node) {
    const word = node.getBoundingClientRect();
    const box = this.box.getBoundingClientRect();
    return word.top >= box.top && word.bottom <= box.bottom;
  }

  /** Scrolls the words, never the page. */
  _bringIntoView(node) {
    if (this._isInView(node)) return;
    const { box } = this;
    box.scrollTop += node.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
  }

  // Search --------------------------------------------------------------------
  /** Finds every match, and stays at the one that was shown. */
  _search() {
    const { words, flat, offsets } = this;
    const at = this.matches[this.match]?.from ?? 0;
    this._mark(this.matches, 'is-match', false);
    this._mark(this.matches.slice(this.match, this.match + 1), 'is-current', false);
    const query = searchable(/** @type {HTMLInputElement} */ ($('query')).value);
    const matches = [];
    for (let pos = query ? flat.indexOf(query) : -1; pos >= 0;) {
      const from = lastUpTo(offsets, pos);
      const to = lastUpTo(offsets, pos + query.length - 1);
      matches.push({ from, to });
      pos = to + 1 < words.length ? flat.indexOf(query, offsets[to + 1]) : -1;
    }
    this.matches = matches;
    this.match = Math.max(0, matches.findIndex((m) => m.from >= at));
    this._mark(matches, 'is-match', true);
    this._renderMatch();
  }

  _mark(matches, name, on) {
    for (const { from, to } of matches) {
      for (let i = from; i <= to; i++) this.words[i].node.classList.toggle(name, on);
    }
  }

  _renderMatch() {
    const { matches, match } = this;
    this._mark(matches.slice(match, match + 1), 'is-current', true);
    $('count').textContent = !searchable(/** @type {HTMLInputElement} */ ($('query')).value) ? '' : matches.length ? t(`${match + 1} of ${matches.length}`) : t('No matches');
    /** @type {HTMLButtonElement} */ ($('previous')).disabled = /** @type {HTMLButtonElement} */ ($('next')).disabled = !matches.length;
  }

  _step(delta) {
    const { matches, match } = this;
    if (!matches.length) return;
    this._mark([matches[match]], 'is-current', false);
    this.match = (match + delta + matches.length) % matches.length;
    this._renderMatch();
    this._showMatch();
  }

  _showMatch() {
    const match = this.matches[this.match];
    if (!match) return;
    this._setFocusable(match.from);
    this._bringIntoView(this.words[match.from].node);
  }
}
