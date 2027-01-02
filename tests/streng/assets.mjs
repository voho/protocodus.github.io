import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../../fun/streng/' + path, import.meta.url));
function data(file, name) {
  const script = read(file).toString().trim();
  const prefix = 'window.' + name + '=';
  assert.ok(script.startsWith(prefix), file);
  return JSON.parse(script.slice(prefix.length).replace(/;$/, ''));
}

const bank = data('metadata.js', 'StrengBank');
const panel = data('panel.js', 'StrengArt');
const unit = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const checkValues = (values) => {
  assert.equal(values.length, bank.keys.length);
  assert.ok(values.every(unit));
};
assert.equal(new Set(bank.keys).size, 57);
assert.deepEqual([bank.keys[42], ...bank.keys.slice(54)], ['prefer_iv', 'prefer_iii', 'prefer_ii', 'prefer_i']);
assert.deepEqual(bank.keys.slice(44, 48), ['mic_close', 'mic_live', 'mic_xy', 'mic_distant']);
assert.equal(bank.scales.length, bank.keys.length);
for (const patch of bank.patches) checkValues(patch.values);
for (const texture of Object.values(panel.textures)) {
  for (const path of texture.paths) assert.equal(read('art/' + path).toString('ascii', 8, 12), 'WEBP', path);
}
// Local comparisons can also be encoded in scripts. Only ship the live player
// and the images used by its panel, even if a review file has a new extension.
const liveFiles = [
  'index.html',
  'style.css',
  'app.js',
  'metadata.js',
  'panel.js',
  'processor.js',
  'streng-card.webp',
  'dsp/LICENSE',
  'dsp/PROTOCODUS-DSP-LICENSE.txt',
  'dsp/SOURCE.txt',
  'dsp/THIRD_PARTY_NOTICES.md',
  'dsp/streng-scalar.wasm',
  'dsp/streng-simd.wasm',
  ...Object.values(panel.textures).flatMap(({ paths }) => paths.map((path) => 'art/' + path))
];
const files = readdirSync(new URL('../../fun/streng/', import.meta.url), { recursive: true })
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => path !== 'art' && path !== 'dsp');
assert.deepEqual(files.sort(), liveFiles.sort(), 'Only player files belong online');
assert.doesNotMatch(read('index.html').toString(), /recording|comparison|performances|<aside|<audio/i);
console.log('Streng verified live-only assets, factory patches, microphones and panel.');
