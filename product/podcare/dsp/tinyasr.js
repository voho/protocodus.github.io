// TinyASR, a small recognizer in its own WebAssembly. It is told the language and never guesses it.
const SR = 16000;
// Speech that starts with the first sample can come back empty
// (github.com/dkaraush/tinyasr/issues/107).
const LEAD = 0.3 * SR;

export function openTinyasr(module, model, vad) {
  const x = new WebAssembly.Instance(module, { env: { now: () => performance.now() / 1000 } }).exports;
  // The memory can grow, which replaces its buffer, so never keep a view of it.
  const bytes = () => new Uint8Array(x.memory.buffer);
  const put = data => {
    const at = x.tinyasr_alloc(data.byteLength);
    bytes().set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), at);
    return [at, data.byteLength];
  };
  const string = at => new TextDecoder().decode(bytes().subarray(at, bytes().indexOf(0, at)));
  const error = x.tinyasr_alloc(512);
  const checked = pointer => {
    if (!pointer) throw new Error(string(error));
    return pointer;
  };
  const files = [put(model), put(vad)];
  const models = checked(x.tinyasr_load(...files.flat(), error, 512));
  for (const file of files) x.tinyasr_dealloc(...file);

  /** Words with their times in seconds. `beam` 1 is greedy, 4 weighs more alternatives. */
  return function listen(audio, language, beam) {
    const code = put(new TextEncoder().encode(language + '\0'));
    const file = checked(x.tinyasr_file_new(models, code[0], beam, error, 512));
    const padded = new Float32Array(LEAD + audio.length);
    padded.set(audio, LEAD);
    const pcm = put(padded);
    x.tinyasr_file_push(file, pcm[0], padded.length);
    x.tinyasr_file_finish(file);
    const words = [];
    for (let next = x.tinyasr_file_next(file); next; next = x.tinyasr_file_next(file)) {
      for (const { text, start, end } of JSON.parse(string(next))) {
        words.push({ text, start: Math.max(0, start - LEAD / SR), end: Math.max(0, end - LEAD / SR) });
      }
    }
    // It marks a thought cut off by the end of the sound, which here is only the end of a piece.
    if (words.length) words.at(-1).text = words.at(-1).text.replace(/\.\.\.$/, '');
    x.tinyasr_file_free(file);
    x.tinyasr_dealloc(...pcm);
    x.tinyasr_dealloc(...code);
    return words;
  };
}
