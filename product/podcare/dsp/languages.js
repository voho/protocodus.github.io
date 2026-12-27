// Ordered by Whisper language token. These are transcription languages,
// independent of the language used by the rest of the site.
export const LANGUAGES = (
  'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr ' +
  'bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn ' +
  'yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'
).split(' ');

// Only the selected recognizer is fetched and run. The same runtime is
// used (and cached) by Studio. Sizes in bytes, from the packaging scripts.
export const RUNTIME_SIZE = 14848852;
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
};

// On these FLEURS samples the compact model often lost words, switched
// scripts or transliterated speech. Selecting the language opts into the
// broader recognizer. Never switch to a larger download during a job.
const EXTENDED = new Set(['cs', 'cy', 'fr', 'hi', 'mr', 'pl', 'sk', 'sw', 'yo']);

export function recognizer(language) {
  if (language === 'en') return 'english';
  if (language === 'omni' || EXTENDED.has(language)) return 'omni';
  return 'whisper';
}

export function downloadBytes(language) {
  return Object.values(MODELS[recognizer(language)]).reduce((n, file) => n + (file.packed || file.size), RUNTIME_SIZE);
}
