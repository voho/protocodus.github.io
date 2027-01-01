// @ts-check
// TinyASR, a small recognizer in its own WebAssembly. It is told the language and never guesses it.
const SR = 16000;
// Speech that starts with the first sample can come back empty
// (github.com/dkaraush/tinyasr/issues/107).
const LEAD = 0.3 * SR;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * @typedef {{
 *   memory: WebAssembly.Memory,
 *   tinyasr_alloc: (size: number) => number,
 *   tinyasr_dealloc: (ptr: number, size: number) => void,
 *   tinyasr_load: (mPtr: number, mLen: number, vPtr: number, vLen: number, errPtr: number, errLen: number) => number,
 *   tinyasr_free: (models: number) => void,
 *   tinyasr_file_new: (models: number, langPtr: number, beam: number, errPtr: number, errLen: number) => number,
 *   tinyasr_file_push: (file: number, pcmPtr: number, pcmLen: number) => void,
 *   tinyasr_file_finish: (file: number) => void,
 *   tinyasr_file_next: (file: number) => number,
 *   tinyasr_file_free: (file: number) => void,
 * }} TinyAsrExports
 */
export function openTinyasr(module, model, vad) {
  const x = /** @type {TinyAsrExports} */ (/** @type {unknown} */ (new WebAssembly.Instance(module, { env: { now: () => performance.now() / 1000 } }).exports));
  // The memory can grow, which replaces its buffer, so never keep a view of it.
  const bytes = () => new Uint8Array(x.memory.buffer);
  /** @returns {[number, number]} */
  const put = data => {
    const at = x.tinyasr_alloc(data.byteLength);
    if (!at) throw new Error('TinyASR out of memory');
    bytes().set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at);
    return [at, data.byteLength];
  };
  const string = at => {
    const mem = bytes();
    const end = mem.indexOf(0, at);
    return decoder.decode(end >= 0 ? mem.subarray(at, end) : mem.subarray(at));
  };
  const error = x.tinyasr_alloc(512);
  if (!error) throw new Error('TinyASR out of memory');
  const checked = pointer => {
    if (!pointer) throw new Error(string(error));
    return pointer;
  };
  const tryFree = fn => {
    try { fn(); } catch { /* never mask the primary error */ }
  };
  let models = 0;
  let freed = false;
  const files = [];
  try {
    files.push(put(model), put(vad));
    models = checked(x.tinyasr_load(files[0][0], files[0][1], files[1][0], files[1][1], error, 512));
  } catch (err) {
    tryFree(() => x.tinyasr_dealloc(error, 512));
    throw err;
  } finally {
    for (const file of files) tryFree(() => x.tinyasr_dealloc(...file));
  }

  /** Words with their times in seconds. `beam` 1 is greedy, 4 weighs more alternatives. */
  function listen(audio, language, beam) {
    if (freed) throw new Error('TinyASR session was released');
    if (!audio?.length) return [];
    const code = put(encoder.encode(language + '\0'));
    let file = 0;
    let pcm = null;
    try {
      file = checked(x.tinyasr_file_new(models, code[0], beam, error, 512));
      const padded = new Float32Array(LEAD + audio.length);
      padded.set(audio, LEAD);
      pcm = put(padded);
      x.tinyasr_file_push(file, pcm[0], padded.length);
      x.tinyasr_file_finish(file);
      const words = [];
      for (let next = x.tinyasr_file_next(file); next; next = x.tinyasr_file_next(file)) {
        for (const { text, start, end } of JSON.parse(string(next))) {
          if (typeof text !== 'string' || !text) continue;
          const s = Number.isFinite(start) ? Math.max(0, start - LEAD / SR) : 0;
          const e = Number.isFinite(end) ? Math.max(s, end - LEAD / SR) : s;
          words.push({ text, start: s, end: e });
        }
      }
      // It marks a thought cut off by the end of the sound, which here is only the end of a piece.
      if (words.length) {
        words.at(-1).text = words.at(-1).text.replace(/\.\.\.$/, '');
        if (!words.at(-1).text) words.pop();
      }
      return words;
    } finally {
      if (file) tryFree(() => x.tinyasr_file_free(file));
      if (pcm) tryFree(() => x.tinyasr_dealloc(pcm[0], pcm[1]));
      tryFree(() => x.tinyasr_dealloc(...code));
    }
  }

  listen.release = () => {
    if (freed) return;
    freed = true;
    if (models) tryFree(() => x.tinyasr_free?.(models));
    tryFree(() => x.tinyasr_dealloc(error, 512));
  };
  return listen;
}
