// Turns speech into timed words, on this computer. The page sends the sound piece by piece and
// waits for each answer, so memory stays small and stopping means sending no more.
import { disposeOutputs, disposeTensor, ort } from './ort-session.js';
import { rfft, resampleAudio } from './core.js';
import { modelAsset } from './model-assets.js';

import { MODELS, downloadBytes, recognizer, RUNTIME_SIZE, usesLongPieces } from './languages.js';
import { melBands } from './speech-mel.js';
import { readCharacters } from './timed-text.js';
import { openTinyasr } from './tinyasr.js';
import { readVocabulary, recognizeWhisper } from './whisper.js';

const SR = 16000;
const HOP = 160;
const NFFT = 512;
const WINDOW = 400;
const BANDS = 80;
const TOKEN_S = 0.08; // one output frame of the model
const MIN_CUT_S = 6;
const QUIET_S = 0.3;
const BLOCKS = 50; // per second, for telling sound from silence

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
const PART = 20 * 1024 * 1024 - 1;

function load(name, onBytes, bytes) {
  return modelAsset(new URL(`../vendor/transcript/${name}`, import.meta.url), onBytes, bytes);
}

/** Send one part at a time through the inflater, without keeping a second
 * copy of a large model. A failed transfer must also stop the reader. */
async function asset({ path, packed, size }, onBytes) {
  if (!packed) return load(path, onBytes, size);
  const model = new Uint8Array(size);
  const gunzip = new DecompressionStream('gzip');
  const writer = gunzip.writable.getWriter();
  const reader = gunzip.readable.getReader();
  const unpack = async () => {
    let at = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      model.set(next.value, at);
      at += next.value.length;
    }
    if (at !== size) throw new Error('The model is incomplete');
  };
  const fetchParts = async () => {
    let part = 0;
    for (let left = packed; left > 0; left -= PART) {
      await writer.write(await load(path + '.gz.' + ++part, onBytes, Math.min(PART, left)));
    }
    await writer.close();
  };
  try {
    await Promise.all([unpack(), fetchParts()]);
  } catch (error) {
    await Promise.allSettled([writer.abort(error), reader.cancel(error)]);
    throw error;
  }
  return model;
}

// The worker is retained offline, including after a partially cached
// model fails to load. Finish cleanup before the next queued retry.
export async function openWhisperSessions(open) {
  const encoder = await open(MODELS.whisper.encoder);
  try {
    const decoder = await open(MODELS.whisper.decoder);
    return { encoder, decoder };
  } catch (error) {
    await encoder.release();
    throw error;
  }
}

export async function start(language, onProgress) {
  let loaded = 0;
  const total = downloadBytes(language);
  const onBytes = n => onProgress(Math.min(1, (loaded += n) / total));
  const type = recognizer(language);
  const files = MODELS[type];
  const text = async file => new TextDecoder().decode(await asset(file, onBytes));
  const open = async file => ort.InferenceSession.create(await asset(file, onBytes), { executionProviders: ['wasm'] });
  if (files.runtime) {
    // Relaxed SIMD is much faster with the same words, but Safari lacks it.
    const relaxed = await load('tinyasr/tinyasr-relaxed.wasm');
    const wasm = WebAssembly.validate(relaxed) ? relaxed : await load(files.runtime.path);
    onBytes(files.runtime.size);
    const [vad, model] = [await asset(files.vad, onBytes), await asset(files.model, onBytes)];
    return { type, session: { listen: openTinyasr(await WebAssembly.compile(wasm), model, vad), release() {} } };
  }
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await load('ort-wasm-simd-threaded.wasm', onBytes, RUNTIME_SIZE);
  if (type === 'whisper') {
    const config = JSON.parse(await text(files.config));
    const tokens = readVocabulary(await asset(files.tokens, onBytes));
    return { type, config, tokens, ...await openWhisperSessions(open) };
  }
  return { type, tokens: readTokens(await text(files.tokens)), session: await open(files.model) };
}

export function readTokens(text) {
  return text.trimEnd().split('\n').map((line) => line.slice(0, line.lastIndexOf(' ')));
}

// ---------------------------------------------------------------------------
// Sound to words
// ---------------------------------------------------------------------------
const windowed = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)));

const bands = melBands(NFFT);

/** Log mel spectrogram, band by band, each band with a mean of 0 and a deviation of 1. */
export function features(audio) {
  const frames = Math.floor(audio.length / HOP) + 1;
  const out = new Float32Array(BANDS * frames);
  const frame = new Float64Array(NFFT);
  const pad = (NFFT - WINDOW) / 2;
  for (let t = 0; t < frames; t++) {
    for (let i = 0; i < WINDOW; i++) {
      const at = t * HOP - NFFT / 2 + pad + i;
      const emphasised = at >= 0 && at < audio.length ? audio[at] - (at ? 0.97 * audio[at - 1] : 0) : 0;
      frame[pad + i] = emphasised * windowed[i];
    }
    const { re, im } = rfft(frame, NFFT);
    for (let b = 0; b < BANDS; b++) {
      const { first, weights } = bands[b];
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i] * (re[first + i] ** 2 + im[first + i] ** 2);
      out[b * frames + t] = Math.log(sum + 2 ** -24);
    }
  }
  for (let b = 0; b < BANDS; b++) {
    const row = out.subarray(b * frames, (b + 1) * frames);
    const mean = row.reduce((a, v) => a + v, 0) / frames;
    const deviation = Math.sqrt(row.reduce((a, v) => a + (v - mean) ** 2, 0) / (frames - 1)) + 1e-5;
    for (let t = 0; t < frames; t++) row[t] = (row[t] - mean) / deviation;
  }
  return { data: out, frames };
}

/** Where to end a piece so that no word is cut: the middle of its quietest moment. */
export function quietCut(audio, minSeconds = MIN_CUT_S, remaining = Infinity) {
  const size = QUIET_S * SR;
  const step = size / 10;
  // Avoid leaving an isolated final syllable with no language context.
  const limit = Math.min(audio.length, Math.max((minSeconds + 0.3) * SR, (remaining - 3) * SR));
  let best = Math.floor(limit);
  let bestSum = Infinity;
  for (let at = minSeconds * SR; at + size <= limit; at += step) {
    let sum = 0;
    for (let i = at; i < at + size; i++) sum += audio[i] * audio[i];
    if (sum < bestSum) [best, bestSum] = [at + size / 2, sum];
  }
  return best;
}

// A long edit gap can use up most of a window and leave just the
// beginning of the next speaker. Restart in the gap with a little
// pre-roll. Include the skipped time in the next word's absolute offset.
// Only skip near-digital silence, below half a 16-bit quantization step.
export function recognitionWindow(audio, type, language, isLast, remaining) {
  const padding = Math.round(QUIET_S * SR);
  let gapStart = 0;
  for (let i = 0; i <= audio.length; i++) {
    if (i < audio.length && Math.abs(audio[i]) < 1 / 65536) continue;
    if (gapStart === 0 && i >= 2 * SR) {
      return { end: i === audio.length ? i : i - padding, skip: true };
    }
    // Auto chooses one language per window. At an editorial pause,
    // separate the next speaker even between short passages.
    if (language === 'auto' && gapStart >= 3 * SR && i - gapStart >= 1.4 * SR && remaining * SR - i >= 3 * SR) {
      return { end: gapStart + padding, skip: false };
    }
    gapStart = i + 1;
    if (language !== 'auto') break;
  }
  const end = isLast ? audio.length : quietCut(audio, usesLongPieces(type) ? 19 : MIN_CUT_S, remaining);
  return { end, skip: false };
}

/** The likeliest token of every frame, joined into words with their times in seconds. */
export function readWords(scores, tokens) {
  const words = [];
  const blank = tokens.length - 1;
  let last = blank;
  for (let frame = 0; frame * tokens.length < scores.length; frame++) {
    const row = scores.subarray(frame * tokens.length, (frame + 1) * tokens.length);
    let best = 0;
    for (let i = 1; i < row.length; i++) if (row[i] > row[best]) best = i;
    if (best !== last && best !== blank && tokens[best] !== '<unk>') {
      const time = frame * TOKEN_S;
      const token = tokens[best];
      const text = token.replace('▁', '');
      if (!words.length || token.startsWith('▁')) words.push({ text: '', start: time, end: time });
      const word = words.at(-1);
      if (!word.text) word.start = time;
      word.text += text;
      // A full stop is written well into the pause after the word.
      if (/[\p{L}\p{N}]/u.test(text)) word.end = time + TOKEN_S;
    }
    last = best;
  }
  // CTC occasionally emits punctuation as a word. Never create an empty
  // caption or a clickable dot with a timestamp of its own.
  const joined = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!word.text) continue;
    if (/^[.,!?:;…]+$/u.test(word.text)) {
      const previous = joined.at(-1);
      const continuation = word.text === '.' && /^\p{Ll}/u.test(words[i + 1]?.text || '');
      if (previous && !continuation && !/[.,!?:;…]$/u.test(previous.text)) previous.text += word.text;
    } else {
      joined.push(word);
    }
  }
  return joined;
}

/** Which 20 ms blocks have a sound in them. */
function soundIn(audio) {
  const size = SR / BLOCKS;
  const levels = Array.from({ length: Math.ceil(audio.length / size) }, (_, i) => {
    const block = audio.subarray(i * size, (i + 1) * size);
    return Math.sqrt(block.reduce((a, v) => a + v * v, 0) / block.length);
  });
  const sorted = [...levels].sort((a, b) => a - b);
  const loud = sorted[Math.floor(levels.length * 0.95)];
  // A fan, steady hiss or test tone can produce fluent invented words.
  // Only skip near-constant levels. Sparse words after a long silence
  // can fall above the 95th percentile, so check the peak as well.
  const steady = sorted.length >= BLOCKS && sorted.at(-1) < 1.5 * sorted[Math.floor(levels.length * 0.1)];
  return levels.map(level => !steady && level > Math.max(1e-6, loud * 0.03));
}

/**
 * After a pause the model writes the start of a word before anyone speaks. Moves such words to
 * where the sound begins.
 */
function moveToSound(words, sound) {
  words.forEach((word, i) => {
    const limit = Math.max(word.end - 2 * TOKEN_S, words[i + 1] ? words[i + 1].start - TOKEN_S : 0);
    while (word.start < limit && !sound[Math.floor(word.start * BLOCKS)]) word.start += 1 / BLOCKS;
    word.end = Math.max(word.end, word.start + TOKEN_S);
  });
}

/** The stretches between the words with at least a second of sound in them. */
function holes(words, sound) {
  const edges = [0, ...words.flatMap(({ start, end }) => [start, end]), sound.length / BLOCKS];
  const found = [];
  for (let i = 0; i < edges.length; i += 2) {
    const [start, end] = [edges[i], edges[i + 1]];
    if (sound.slice(Math.round(start * BLOCKS), Math.round(end * BLOCKS)).filter(Boolean).length > BLOCKS) found.push({ start, end });
  }
  return found;
}

export async function listen({ session, tokens }, audio, language, beam) {
  if (session.listen) return session.listen(audio, language, beam);
  const { data, frames } = features(audio);
  const audioSignal = new ort.Tensor('float32', data, [1, BANDS, frames]);
  const length = new ort.Tensor('int64', [BigInt(frames)], [1]);
  let out;
  try {
    out = await session.run({ audio_signal: audioSignal, length });
    return readWords(out.logprobs.data, tokens);
  } finally {
    disposeTensor(audioSignal);
    disposeTensor(length);
    disposeOutputs(out);
  }
}

/**
 * The words of one piece. `audio` is at 16 kHz. The model sometimes skips a whole sentence when
 * the speaker changes, so what it left out is played to it again on its own.
 * TinyASR's wider search is what loses clear speech, so its second try is greedy
 * (github.com/dkaraush/tinyasr/issues/91).
 */
export async function transcribe(model, audio, sound = soundIn(audio), language = 'en') {
  if (!sound.includes(true)) return [];
  const words = await listen(model, audio, language, 4);
  moveToSound(words, sound);
  for (const { start, end } of holes(words, sound)) {
    const from = Math.round(start * SR);
    for (const word of await listen(model, audio.subarray(from, Math.round(end * SR)), language, 1)) {
      words.push({ ...word, start: word.start + start, end: word.end + start });
    }
  }
  words.sort((a, b) => a.start - b.start);
  moveToSound(words, sound);
  return words;
}

// ---------------------------------------------------------------------------
// Other languages
// ---------------------------------------------------------------------------

export async function omnilingual({ session, tokens }, audio) {
  // This recognizer expects zero-mean, variance-normalized 16 kHz PCM.
  const mean = audio.reduce((sum, v) => sum + v, 0) / audio.length;
  const std = Math.sqrt(audio.reduce((sum, v) => sum + (v - mean) ** 2, 0) / audio.length + 1e-5);
  const x = Float32Array.from(audio, v => (v - mean) / std);
  const input = new ort.Tensor('float32', x, [1, x.length]);
  let out;
  try {
    out = await session.run({ x: input });
    return readCharacters(out.logits.data, tokens);
  } finally {
    disposeTensor(input);
    disposeOutputs(out);
  }
}

export async function transcribePiece(model, audio, requested) {
  const sound = soundIn(audio);
  if (sound.filter(Boolean).length < 5) return { words: [] };
  const result = model.type === 'english'
    ? { language: 'en', words: await transcribe(model, audio, sound) }
    : MODELS[model.type].runtime
    ? { language: requested, words: await transcribe(model, audio, sound, requested) }
    : model.type === 'omni'
    ? { language: requested === 'omni' ? undefined : requested, words: await omnilingual(model, audio) }
    : await recognizeWhisper(model, audio, requested);
  // Keep the text anchored to audible speech. DTW may allocate a whole
  // pause to one word and two fragments can share a timestamp.
  const duration = audio.length / SR;
  const words = [];
  for (const word of result.words) {
    const prev = words.at(-1);
    word.start = Math.min(word.start, duration - 0.02);
    word.end = Math.min(duration, word.end);
    while (word.start + 0.06 < word.end && !sound[Math.floor(word.start * BLOCKS)]) word.start += 1 / BLOCKS;
    while (word.end - 0.06 > word.start && !sound[Math.ceil(word.end * BLOCKS) - 1]) word.end -= 1 / BLOCKS;
    word.end = Math.min(duration, Math.max(word.start + 0.02, word.end));
    if (prev && word.start <= prev.start) {
      prev.text += (word.joined ? '' : ' ') + word.text;
      prev.end = Math.max(prev.end, word.end);
      continue;
    }
    if (prev) prev.end = Math.min(prev.end, word.start);
    words.push(word);
  }
  return { ...result, words };
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------
// Offline, a cancelled job and its retry share this worker. Finish the
// current inference or load before reusing or releasing its WASM session.
// A retry can reuse a model still being loaded, even for another language.
export function transcriptQueue(send, loadModel = start) {
  let engine, latest;
  let queue = Promise.resolve();

  async function handle({ id, type, audio, sr, isLast, remaining }, job) {
    if (job !== latest) return;
    try {
      if (type === 'load') {
        const wanted = recognizer(job.language);
        if (engine?.type !== wanted) {
          if (engine) {
            if (engine.session) await engine.session.release();
            else {
              try { await engine.encoder.release(); }
              finally { await engine.decoder.release(); }
            }
            engine = null;
            if (job !== latest) return;
          }
          engine = await loadModel(job.language, progress => {
            if (recognizer(latest.language) === wanted) send({ id: latest.id, progress });
          });
        }
        if (job === latest) send({ id });
      } else {
        const sound = resampleAudio(audio, sr, SR);
        const { end, skip } = recognitionWindow(sound, engine.type, job.language, isLast, remaining);
        const result = skip ? { words: [] } : await transcribePiece(engine, sound.subarray(0, end), job.language);
        if (job === latest) send({ id, ...result, seconds: end / SR, done: isLast && end === sound.length });
      }
    } catch (err) {
      if (type === 'load') engine = null;
      if (job === latest) send({ id, error: err.message || String(err) });
    }
  }

  return ({ data }) => {
    if (data.type === 'ping') return send({ ready: true });
    if (data.type === 'load') latest = data;
    const job = latest;
    queue = queue.then(() => handle(data, job));
    return queue;
  };
}

globalThis.onmessage = transcriptQueue(message => postMessage(message));
