// @ts-check
// Ordered by Whisper language token. These are transcription languages,
// independent of the language used by the rest of the site.
export const LANGUAGES = (
  'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr ' +
  'bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn ' +
  'yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'
).split(' ');

// Only the selected recognizer is fetched and run. The same runtime is
// used (and cached) by Studio, except for TinyASR, which brings its own.
// Sizes in bytes, from the packaging scripts.
export const RUNTIME_SIZE = 14848852;
const tinyasr = (pack, packed, size) => ({
  runtime: { path: 'tinyasr/tinyasr.wasm', size: 885977 },
  vad: { path: 'tinyasr/vad', packed: 1936861, size: 2204103 },
  model: { path: 'tinyasr/' + pack, packed, size },
});
export const MODELS = {
  english: {
    tokens: { path: 'tokens.txt', size: 9953 },
    model: { path: 'model', packed: 99851137, size: 131652171 },
  },
  whisper: {
    config: { path: 'whisper/generation_config.json', size: 3832 },
    tokens: { path: 'whisper/vocabulary', packed: 220134, size: 357314 },
    encoder: { path: 'whisper/encoder', packed: 15126451, size: 23159167 },
    decoder: { path: 'whisper/decoder', packed: 35963018, size: 53712708 },
  },
  omni: {
    // Keep an updated model out of the old cache. Full parts have the
    // same length even when their weights and vocabulary have changed.
    tokens: { path: 'omni-v2/tokens.txt', size: 90630 },
    model: { path: 'omni-v2/model', packed: 240463218, size: 328094351 },
  },
  'pl-cs-sk': tinyasr('pl-cs-sk', 31813790, 39697123),
  'fr-de': tinyasr('fr-de', 32274593, 37013290),
  'en-es-it-pt': tinyasr('en-es-it-pt', 32201841, 36923569),
  'en-ru-uk': tinyasr('en-ru-uk', 33400935, 38257705),
};

// Languages where TinyASR made far fewer mistakes than the recognizers
// below on the same recordings. English stays with Parakeet, which made fewer.
const TINYASR = {
  cs: 'pl-cs-sk', pl: 'pl-cs-sk', sk: 'pl-cs-sk', de: 'fr-de', fr: 'fr-de', es: 'en-es-it-pt', uk: 'en-ru-uk',
};

// On these FLEURS samples the compact model often lost words, switched
// scripts or transliterated speech. Selecting the language opts into the
// broader recognizer. Never switch to a larger download during a job.
const EXTENDED = new Set(['cy', 'hi', 'mr', 'sw', 'yo']);

export function recognizer(language) {
  if (language === 'en') return 'english';
  if (Object.hasOwn(TINYASR, language)) return TINYASR[language];
  if (language === 'omni' || EXTENDED.has(language)) return 'omni';
  return 'whisper';
}

// Whisper always listens to 30 seconds, and TinyASR writes better with context.
export const usesLongPieces = type => type === 'whisper' || (Object.hasOwn(MODELS, type) && Boolean(MODELS[type].runtime));

export function downloadBytes(language) {
  const type = recognizer(language);
  const files = Object.hasOwn(MODELS, type) ? MODELS[type] : MODELS.whisper;
  return Object.values(files).reduce((n, file) => n + (file.packed || file.size), files.runtime ? 0 : RUNTIME_SIZE);
}
