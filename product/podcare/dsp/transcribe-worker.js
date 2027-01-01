// @ts-check
// Turns speech into timed words, on this computer. The page sends the sound piece by piece and
// waits for each answer, so memory stays small and stopping means sending no more.
import { disposeOutputs, disposeTensor, ort } from './ort-session.js';
import { resampleAudio } from './core.js';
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
      if (at + next.value.length > size) throw new Error('The model is too large');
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
    const listen = openTinyasr(await WebAssembly.compile(wasm), model, vad);
    return { type, session: { listen, release: listen.release } };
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
const BAND_FIRST = Int32Array.from(bands, b => b.first);
const BAND_LEN = Int32Array.from(bands, b => b.weights.length);
const BAND_OFFSET = new Int32Array(BANDS);
const BAND_WEIGHTS = (() => {
  let total = 0;
  for (let b = 0; b < BANDS; b++) {
    BAND_OFFSET[b] = total;
    total += BAND_LEN[b];
  }
  const flat = new Float64Array(total);
  for (let b = 0; b < BANDS; b++) flat.set(bands[b].weights, BAND_OFFSET[b]);
  return flat;
})();

// Packed N/2=256 complex FFT for real NFFT=512 frames: zero per-frame allocations.
const HALF_FFT = NFFT >>> 1;
const BITREV = new Uint16Array(HALF_FFT);
for (let i = 0; i < HALF_FFT; i++) {
  let x = i, r = 0;
  for (let bit = 1; bit < HALF_FFT; bit <<= 1) {
    r = (r << 1) | (x & 1);
    x >>>= 1;
  }
  BITREV[i] = r;
}
const TW_HALF_R = new Float64Array(HALF_FFT);
const TW_HALF_I = new Float64Array(HALF_FFT);
for (let i = 0; i < HALF_FFT; i++) {
  const a = (-2 * Math.PI * i) / HALF_FFT;
  TW_HALF_R[i] = Math.cos(a);
  TW_HALF_I[i] = Math.sin(a);
}
const UNPACK_R = new Float64Array((HALF_FFT >>> 1) + 1);
const UNPACK_I = new Float64Array((HALF_FFT >>> 1) + 1);
for (let k = 0; k <= (HALF_FFT >>> 1); k++) {
  const a = (-Math.PI * k) / HALF_FFT;
  UNPACK_R[k] = Math.cos(a);
  UNPACK_I[k] = Math.sin(a);
}
const fftFrame = new Float64Array(NFFT);
const fftRe = new Float64Array(HALF_FFT);
const fftIm = new Float64Array(HALF_FFT);
const fftPower = new Float64Array(HALF_FFT + 1);

function rfft512Power(frame, power) {
  for (let i = 0; i < HALF_FFT; i++) {
    const j = BITREV[i];
    fftRe[j] = frame[2 * i];
    fftIm[j] = frame[2 * i + 1];
  }
  // Size-2 stage
  for (let i = 0; i < HALF_FFT; i += 2) {
    const r0 = fftRe[i], i0 = fftIm[i], r1 = fftRe[i + 1], i1 = fftIm[i + 1];
    fftRe[i] = r0 + r1; fftIm[i] = i0 + i1;
    fftRe[i + 1] = r0 - r1; fftIm[i + 1] = i0 - i1;
  }
  for (let size = 4; size <= HALF_FFT; size <<= 1) {
    const half = size >>> 1;
    const step = HALF_FFT / size;
    for (let start = 0; start < HALF_FFT; start += size) {
      for (let k = 0; k < half; k++) {
        const ti = k * step;
        const wr = TW_HALF_R[ti], wi = TW_HALF_I[ti];
        const i0 = start + k, i1 = i0 + half;
        const tr = wr * fftRe[i1] - wi * fftIm[i1];
        const tm = wr * fftIm[i1] + wi * fftRe[i1];
        fftRe[i1] = fftRe[i0] - tr; fftIm[i1] = fftIm[i0] - tm;
        fftRe[i0] += tr; fftIm[i0] += tm;
      }
    }
  }
  const x0 = fftRe[0] + fftIm[0];
  const xN = fftRe[0] - fftIm[0];
  power[0] = x0 * x0;
  power[HALF_FFT] = xN * xN;
  const q = HALF_FFT >>> 1;
  for (let k = 1; k < q; k++) {
    const j = HALF_FFT - k;
    const er = 0.5 * (fftRe[k] + fftRe[j]);
    const ei = 0.5 * (fftIm[k] - fftIm[j]);
    const or = 0.5 * (fftIm[k] + fftIm[j]);
    const oi = 0.5 * (fftRe[j] - fftRe[k]);
    const wr = UNPACK_R[k], wi = UNPACK_I[k];
    const tr = wr * or - wi * oi;
    const ti = wr * oi + wi * or;
    const rk = er + tr, ik = ei + ti;
    const rj = er - tr, ij = ei - ti;
    power[k] = rk * rk + ik * ik;
    power[j] = rj * rj + ij * ij;
  }
  power[q] = fftRe[q] * fftRe[q] + fftIm[q] * fftIm[q];
}

const LOG_EPS = 2 ** -24;

/** Log mel spectrogram, band by band, each band with a mean of 0 and a deviation of 1. */
export function features(audio) {
  const frames = Math.floor(audio.length / HOP) + 1;
  const out = new Float32Array(BANDS * frames);
  const pad = (NFFT - WINDOW) / 2;
  fftFrame.fill(0);
  for (let t = 0; t < frames; t++) {
    const base = t * HOP - HALF_FFT + pad;
    if (base >= 1 && base + WINDOW <= audio.length) {
      for (let i = 0; i < WINDOW; i++) {
        const at = base + i;
        fftFrame[pad + i] = (audio[at] - 0.97 * audio[at - 1]) * windowed[i];
      }
    } else {
      for (let i = 0; i < WINDOW; i++) {
        const at = base + i;
        const emphasised = at >= 0 && at < audio.length ? audio[at] - (at ? 0.97 * audio[at - 1] : 0) : 0;
        fftFrame[pad + i] = emphasised * windowed[i];
      }
    }
    rfft512Power(fftFrame, fftPower);
    for (let b = 0; b < BANDS; b++) {
      const first = BAND_FIRST[b];
      const len = BAND_LEN[b];
      const off = BAND_OFFSET[b];
      let sum = 0;
      for (let i = 0; i < len; i++) sum += BAND_WEIGHTS[off + i] * fftPower[first + i];
      out[b * frames + t] = Math.log(sum + LOG_EPS);
    }
  }
  if (frames <= 1) {
    out.fill(0);
    return { data: out, frames };
  }
  const invFrames = 1 / frames;
  const invDenom = 1 / (frames - 1);
  for (let b = 0; b < BANDS; b++) {
    const rowStart = b * frames;
    let sum = 0;
    for (let t = 0; t < frames; t++) sum += out[rowStart + t];
    const mean = sum * invFrames;
    let sq = 0;
    for (let t = 0; t < frames; t++) {
      const d = out[rowStart + t] - mean;
      sq += d * d;
    }
    const invStd = 1 / (Math.sqrt(sq * invDenom) + 1e-5);
    for (let t = 0; t < frames; t++) out[rowStart + t] = (out[rowStart + t] - mean) * invStd;
  }
  return { data: out, frames };
}

/** Where to end a piece so that no word is cut: the middle of its quietest moment. */
export function quietCut(audio, minSeconds = MIN_CUT_S, remaining = Infinity) {
  const size = Math.round(QUIET_S * SR);
  const step = Math.round(size / 10);
  const chunksPerWin = Math.max(1, Math.round(size / step));
  const winSize = chunksPerWin * step;
  const minS = Number.isFinite(minSeconds) && minSeconds > 0 ? minSeconds : 0;
  const startAt = Math.round(minS * SR);
  // Avoid leaving an isolated final syllable with no language context.
  const rem = Number.isFinite(remaining) ? remaining : Infinity;
  const limit = Math.max(0, Math.min(audio.length, Math.max(Math.round((minS + 0.3) * SR), Math.round((rem - 3) * SR))));
  const fallback = Math.floor(limit);
  if (startAt + winSize > limit) return fallback;
  const numChunks = Math.floor((limit - startAt) / step);
  if (numChunks < chunksPerWin) return fallback;
  const energies = new Float64Array(numChunks);
  for (let c = 0; c < numChunks; c++) {
    let e = 0;
    const from = startAt + c * step;
    const to = from + step;
    for (let i = from; i < to; i++) {
      const v = audio[i];
      e += v * v;
    }
    energies[c] = e;
  }
  let sum = 0;
  for (let c = 0; c < chunksPerWin; c++) sum += energies[c];
  let best = startAt + Math.floor(winSize / 2);
  let bestSum = sum;
  for (let c = chunksPerWin; c < numChunks; c++) {
    sum += energies[c] - energies[c - chunksPerWin];
    if (sum < bestSum) {
      bestSum = sum;
      best = startAt + (c - chunksPerWin + 1) * step + Math.floor(winSize / 2);
    }
  }
  return best;
}

const SILENCE_THRESH = 1 / 65536;

// A long edit gap can use up most of a window and leave just the
// beginning of the next speaker. Restart in the gap with a little
// pre-roll. Include the skipped time in the next word's absolute offset.
// Only skip near-digital silence, below half a 16-bit quantization step.
export function recognitionWindow(audio, type, language, isLast, remaining) {
  const padding = Math.round(QUIET_S * SR);
  const isAuto = language === 'auto';
  const minGap = 1.4 * SR;
  const minAutoStart = 3 * SR;
  const minSkip = 2 * SR;
  const minTail = 3 * SR;
  let gapStart = 0;
  for (let i = 0; i <= audio.length; i++) {
    if (i < audio.length) {
      const v = audio[i];
      if (v < SILENCE_THRESH && v > -SILENCE_THRESH) continue;
    }
    if (gapStart === 0 && i >= minSkip) {
      return { end: i === audio.length ? i : i - padding, skip: true };
    }
    // Auto chooses one language per window. At an editorial pause,
    // separate the next speaker even between short passages.
    if (isAuto && gapStart >= minAutoStart && i - gapStart >= minGap && remaining * SR - i >= minTail) {
      return { end: gapStart + padding, skip: false };
    }
    gapStart = i + 1;
    if (!isAuto) break;
  }
  const end = isLast ? audio.length : quietCut(audio, usesLongPieces(type) ? 19 : MIN_CUT_S, remaining);
  return { end, skip: false };
}

/** The likeliest token of every frame, joined into words with their times in seconds. */
export function readWords(scores, tokens) {
  const words = [];
  const tokenCount = tokens.length;
  if (!tokenCount) return words;
  const blank = tokenCount - 1;
  let last = blank;
  for (let frame = 0; (frame + 1) * tokenCount <= scores.length; frame++) {
    const off = frame * tokenCount;
    let best = 0;
    let bestVal = scores[off];
    for (let i = 1; i < tokenCount; i++) {
      const v = scores[off + i];
      if (v > bestVal) {
        bestVal = v;
        best = i;
      }
    }
    if (best !== last && best !== blank && tokens[best] !== '<unk>') {
      const time = frame * TOKEN_S;
      const parts = tokens[best].split('▁');
      for (let p = 0; p < parts.length; p++) {
        const text = parts[p];
        if (!words.length || (p > 0 && words.at(-1).text)) words.push({ text: '', start: time, end: time });
        if (!text) continue;
        const word = words.at(-1);
        if (!word.text) word.start = time;
        word.text += text;
        // A full stop is written well into the pause after the word.
        if (/[\p{L}\p{N}]/u.test(text)) word.end = time + TOKEN_S;
      }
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
  if (!audio?.length) return [];
  const size = SR / BLOCKS;
  const count = Math.ceil(audio.length / size);
  const levels = new Float64Array(count);
  for (let b = 0; b < count; b++) {
    const from = b * size;
    const to = Math.min(audio.length, from + size);
    let sum = 0;
    for (let i = from; i < to; i++) {
      const v = audio[i];
      sum += v * v;
    }
    levels[b] = Math.sqrt(sum / (to - from));
  }
  const sorted = Float64Array.from(levels).sort();
  const loud = sorted[Math.floor(count * 0.95)];
  // A fan, steady hiss or test tone can produce fluent invented words.
  // Only skip near-constant levels. Sparse words after a long silence
  // can fall above the 95th percentile, so check the peak as well.
  const steady = sorted.length >= BLOCKS && sorted[count - 1] < 1.5 * sorted[Math.floor(count * 0.1)];
  const floor = Math.max(1e-6, loud * 0.03);
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = !steady && levels[i] > floor;
  return out;
}

/**
 * After a pause the model writes the start of a word before anyone speaks. Moves such words to
 * where the sound begins.
 */
function moveToSound(words, sound) {
  const maxTime = sound.length / BLOCKS;
  words.forEach((word, i) => {
    word.start = Number.isFinite(word.start) ? Math.max(0, Math.min(word.start, maxTime)) : 0;
    word.end = Number.isFinite(word.end) ? Math.max(word.start, Math.min(word.end, maxTime)) : word.start;
    const rawNext = words[i + 1]?.start;
    const nextStart = Number.isFinite(rawNext) ? Math.max(0, Math.min(maxTime, rawNext) - TOKEN_S) : 0;
    const limit = Math.min(maxTime, Math.max(word.end - 2 * TOKEN_S, nextStart));
    while (word.start < limit && !sound[Math.floor(word.start * BLOCKS)]) word.start += 1 / BLOCKS;
    word.start = Math.min(word.start, maxTime);
    word.end = Math.min(maxTime, Math.max(word.end, word.start + TOKEN_S));
  });
}

/** The stretches between the words with at least a second of sound in them. */
function holes(words, sound) {
  const endAll = sound.length / BLOCKS;
  const found = [];
  let cursor = 0;
  for (const { start, end } of words) {
    if (start > cursor) {
      let active = 0;
      const from = Math.max(0, Math.round(cursor * BLOCKS));
      const to = Math.min(sound.length, Math.round(start * BLOCKS));
      for (let i = from; i < to; i++) if (sound[i]) active++;
      if (active > BLOCKS) found.push({ start: cursor, end: Math.min(endAll, start) });
    }
    if (end > cursor) cursor = end;
  }
  if (endAll > cursor) {
    let active = 0;
    const from = Math.max(0, Math.round(cursor * BLOCKS));
    for (let i = from; i < sound.length; i++) if (sound[i]) active++;
    if (active > BLOCKS) found.push({ start: cursor, end: endAll });
  }
  return found;
}

export async function listen({ session, tokens }, audio, language, beam) {
  if (session.listen) return session.listen(audio, language, beam);
  const { data, frames } = features(audio);
  let audioSignal;
  let length;
  let out;
  try {
    audioSignal = new ort.Tensor('float32', data, [1, BANDS, frames]);
    length = new ort.Tensor('int64', [BigInt(frames)], [1]);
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
    const from = Math.max(0, Math.round(start * SR));
    const to = Math.min(audio.length, Math.round(end * SR));
    if (to <= from) continue;
    for (const word of await listen(model, audio.subarray(from, to), language, 1)) {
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
  if (!audio?.length) return [];
  // This recognizer expects zero-mean, variance-normalized 16 kHz PCM.
  let sum = 0;
  for (let i = 0; i < audio.length; i++) sum += audio[i];
  const mean = sum / audio.length;
  let sq = 0;
  for (let i = 0; i < audio.length; i++) {
    const d = audio[i] - mean;
    sq += d * d;
  }
  const invStd = 1 / Math.sqrt(sq / audio.length + 1e-5);
  const x = new Float32Array(audio.length);
  for (let i = 0; i < audio.length; i++) x[i] = (audio[i] - mean) * invStd;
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
  let activeBlocks = 0;
  for (let i = 0; i < sound.length; i++) if (sound[i]) activeBlocks++;
  if (activeBlocks < 5) return { words: [] };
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
  const maxStart = Math.max(0, duration - 0.02);
  const words = [];
  for (const word of result.words) {
    const prev = words.at(-1);
    const rawStart = Number.isFinite(word.start) ? word.start : (prev ? prev.end : 0);
    const rawEnd = Number.isFinite(word.end) ? word.end : rawStart + 0.02;
    word.start = Math.max(0, Math.min(rawStart, maxStart));
    word.end = Math.max(word.start, Math.min(duration, rawEnd));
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
            if (latest && recognizer(latest.language) === wanted) send({ id: latest.id, progress });
          });
        }
        if (job === latest) send({ id });
      } else {
        if (!engine) throw new Error('Model is not loaded');
        const sound = resampleAudio(audio, sr, SR);
        const { end, skip } = recognitionWindow(sound, engine.type, job.language, isLast, remaining);
        const result = skip ? { words: [] } : await transcribePiece(engine, sound.subarray(0, end), job.language);
        if (job === latest) send({ id, ...result, seconds: end / SR, done: isLast && end === sound.length });
      }
    } catch (err) {
      if (type === 'load') engine = null;
      if (job === latest) send({ id, error: err?.message || String(err) });
    }
  }

  return ({ data }) => {
    if (!data || typeof data !== 'object') return queue;
    if (data.type === 'ping') return send({ ready: true });
    if (data.type === 'load') latest = data;
    const job = latest;
    queue = queue.then(() => handle(data, job)).catch(() => {});
    return queue;
  };
}

globalThis.onmessage = transcriptQueue(message => postMessage(message));
