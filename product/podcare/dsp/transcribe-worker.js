// Turns speech into timed words, on this computer. The page sends the sound piece by piece and
// waits for each answer, so memory stays small and stopping means sending no more.
import * as ort from '../vendor/transcript/ort.wasm.bundle.min.mjs';
import { rfft, resampleAudio } from './core.js';

// Printed by scripts/podcare-transcript-model.mjs.
const MODEL = { parts: 5, packed: 99851137, size: 131652171 };
const RUNTIME_SIZE = 14848852;
const CACHE = 'podcare-models-v1';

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
/** Reads a file next to the runtime, from the browser's cache once it was loaded. */
async function load(name, onBytes) {
  const url = new URL(`../vendor/transcript/${name}`, import.meta.url).href;
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const hit = await cache?.match(url);
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer());
    onBytes(bytes.length);
    return bytes;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const counted = res.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      onBytes(chunk.length);
      controller.enqueue(chunk);
    },
  }));
  const bytes = new Uint8Array(await new Response(counted).arrayBuffer());
  // With no room to keep it, the model still works and is loaded again next time.
  await cache?.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}

async function loadModel(onBytes) {
  const model = new Uint8Array(MODEL.size);
  const gunzip = new DecompressionStream('gzip');
  const unpacked = (async () => {
    let at = 0;
    for await (const chunk of chunks(gunzip.readable)) {
      model.set(chunk, at);
      at += chunk.length;
    }
    if (at !== MODEL.size) throw new Error('The model is incomplete');
  })();
  const packed = (async () => {
    const writer = gunzip.writable.getWriter();
    for (let n = 1; n <= MODEL.parts; n++) await writer.write(await load(`model.gz.${n}`, onBytes));
    await writer.close();
  })();
  await Promise.all([packed, unpacked]);
  return model;
}

/** Safari cannot loop over a stream itself. */
async function* chunks(stream) {
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) yield next.value;
}

let engine; // Promise of { session, tokens }

async function start(onProgress) {
  let loaded = 0;
  const onBytes = (n) => {
    loaded += n;
    onProgress(Math.min(1, loaded / (MODEL.packed + RUNTIME_SIZE)));
  };
  const text = new TextDecoder().decode(await load('tokens.txt', () => {}));
  const runtime = await load('ort-wasm-simd-threaded.wasm', onBytes);
  const model = await loadModel(onBytes);
  ort.env.wasm.wasmBinary = runtime;
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  return { session, tokens: readTokens(text) };
}

export function readTokens(text) {
  return text.trimEnd().split('\n').map((line) => line.slice(0, line.lastIndexOf(' ')));
}

// ---------------------------------------------------------------------------
// Sound to words
// ---------------------------------------------------------------------------
const windowed = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)));

/** The mel bands the model was trained on: Slaney's scale, each band with the same area. */
const bands = (() => {
  const step = Math.log(6.4) / 27;
  const top = 15 + Math.log(8) / step;
  const edges = Array.from({ length: BANDS + 2 }, (_, i) => {
    const mel = (top * i) / (BANDS + 1);
    return mel < 15 ? (mel * 200) / 3 : 1000 * Math.exp(step * (mel - 15));
  });
  return Array.from({ length: BANDS }, (_, b) => {
    const [low, mid, high] = edges.slice(b, b + 3);
    const first = Math.ceil((low * NFFT) / SR);
    const weights = [];
    for (let k = first; (k * SR) / NFFT < high; k++) {
      const hz = (k * SR) / NFFT;
      weights.push((Math.min((hz - low) / (mid - low), (high - hz) / (high - mid)) * 2) / (high - low));
    }
    return { first, weights };
  });
})();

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
export function quietCut(audio) {
  const size = QUIET_S * SR;
  const step = size / 10;
  let best = audio.length;
  let bestSum = Infinity;
  for (let at = MIN_CUT_S * SR; at + size <= audio.length; at += step) {
    let sum = 0;
    for (let i = at; i < at + size; i++) sum += audio[i] * audio[i];
    if (sum < bestSum) [best, bestSum] = [at + size / 2, sum];
  }
  return best;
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
  return words.filter((word) => word.text);
}

/** Which 20 ms blocks have a sound in them. */
function soundIn(audio) {
  const size = SR / BLOCKS;
  const levels = Array.from({ length: Math.ceil(audio.length / size) }, (_, i) => {
    const block = audio.subarray(i * size, (i + 1) * size);
    return Math.sqrt(block.reduce((a, v) => a + v * v, 0) / block.length);
  });
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)];
  return levels.map((level) => level > loud * 0.03);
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

async function listen({ session, tokens }, audio) {
  const { data, frames } = features(audio);
  const { logprobs } = await session.run({
    audio_signal: new ort.Tensor('float32', data, [1, BANDS, frames]),
    length: new ort.Tensor('int64', [BigInt(frames)], [1]),
  });
  return readWords(logprobs.data, tokens);
}

/**
 * The words of one piece. `audio` is at 16 kHz. The model sometimes skips a whole sentence when
 * the speaker changes, so what it left out is played to it again on its own.
 */
export async function transcribe(model, audio) {
  const sound = soundIn(audio);
  if (!sound.includes(true)) return [];
  const words = await listen(model, audio);
  moveToSound(words, sound);
  for (const { start, end } of holes(words, sound)) {
    const from = Math.round(start * SR);
    for (const word of await listen(model, audio.subarray(from, Math.round(end * SR)))) {
      words.push({ ...word, start: word.start + start, end: word.end + start });
    }
  }
  words.sort((a, b) => a.start - b.start);
  moveToSound(words, sound);
  return words;
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------
globalThis.onmessage = async ({ data: { id, type, audio, sr, isLast } }) => {
  try {
    if (type === 'load') {
      engine ||= start((progress) => postMessage({ id, progress }));
      await engine;
      postMessage({ id });
    } else {
      const sound = resampleAudio(audio, sr, SR);
      const end = isLast ? sound.length : quietCut(sound);
      const words = await transcribe(await engine, sound.subarray(0, end));
      postMessage({ id, words, seconds: end / SR });
    }
  } catch (err) {
    if (type === 'load') engine = null;
    postMessage({ id, error: err.message || String(err) });
  }
};
