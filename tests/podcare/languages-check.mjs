// Every text of Podcare has a Czech and a Slovak translation with the same numbers and names in it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cs from '../../product/podcare/lang/cs.js';
import sk from '../../product/podcare/lang/sk.js';
import { STAGE_CATALOG } from '../../product/podcare/dsp/pipeline.js';
import { normalizeConfig } from '../../product/podcare/dsp/core.js';
import { FACTORY_PRESETS } from '../../product/podcare/presets.js';

const read = (path) => readFileSync(new URL(`../../product/podcare/${path}`, import.meta.url), 'utf8');
const missing = new Set();
const need = (text) => {
  if (!(text in cs) && !(text.replace(/\d+(?:[.:,]\d+)*/g, '#') in cs)) missing.add(text);
};

assert.deepEqual(Object.keys(cs), Object.keys(sk), 'Czech and Slovak cover the same texts');
for (const [language, dictionary] of Object.entries({ cs, sk })) {
  for (const [key, text] of Object.entries(dictionary)) {
    const marks = (s) => (s.match(/\{\w+\}/g) || []).join();
    assert.equal(marks(text), marks(key), `${language}: “${key}” has to keep its names`);
    // A key with its numbers written out may write them differently.
    if (key.includes('#')) assert.equal(text.split('#').length, key.split('#').length, `${language}: “${key}” has to keep its numbers`);
  }
}

// The page itself. Names of products and models stay as they are.
const NAMES = /^(Protocodus|Podcare|Stemmer|Samplay|samplibro|DeepFilterNet3|DPDFNet8|FireRedVAD|Whisper|Omnilingual ASR|TinyASR|Parakeet|EN|CZ|SK|MP3|WAV|FLAC|[−\d.,]+ LUFS)$/;
const body = read('index.html').split('<body')[1].replace(/^[^>]*>/, '').replace(/<svg.*?<\/svg>/gs, '');
for (const [, text] of body.matchAll(/>([^<]+)/g)) {
  const key = text.replace(/\s+/g, ' ').trim();
  if (/[a-z]{2}/i.test(key) && !NAMES.test(key)) need(key);
}
for (const [, text] of body.matchAll(/ (?:aria-label|title|placeholder)="([^"]+)"/g)) {
  if (!/^(English|Čeština|Slovenčina|Google Tag Manager)$/.test(text)) need(text);
}

// The steps, with their descriptions at the usual settings, and the presets.
for (const stage of STAGE_CATALOG) {
  [stage.name, stage.description, stage.describe(normalizeConfig({}))].forEach(need);
  for (const { label, hint, options = [] } of stage.params) [label, hint, ...options.map((o) => o.label)].forEach(need);
}
for (const preset of FACTORY_PRESETS) [preset.name, preset.description].forEach(need);

// Sentences in the code.
for (const file of ['app.js', 'strips.js', 'transcript.js', 'presets.js']) {
  for (const [, text] of read(file).matchAll(/'((?:[A-Z][a-z]+|“[^']+|No) [^'\n]*[a-z][^'\n]*)'/g)) need(text);
}
for (const text of ['Saved custom preset.', 'Custom user preset.', 'No preset selected.', 'Transcript stopped']) missing.delete(text); // never shown
assert.deepEqual([...missing], [], 'These texts have no translation');
console.log(`PASS  podcare languages: ${Object.keys(cs).length} texts in Czech and Slovak`);
