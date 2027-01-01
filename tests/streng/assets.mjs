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
assert.equal(new Set(bank.keys).size, 54);
assert.deepEqual(bank.keys.slice(44, 48), ['mic_close', 'mic_live', 'mic_xy', 'mic_distant']);
assert.equal(bank.scales.length, bank.keys.length);
for (const patch of bank.patches) checkValues(patch.values);
for (const texture of Object.values(panel.textures)) {
  for (const path of texture.paths) assert.equal(read('art/' + path).toString('ascii', 8, 12), 'WEBP', path);
}
const files = readdirSync(new URL('../../fun/streng/', import.meta.url), { recursive: true });
assert.deepEqual(
  files.filter((path) => /recordings|performances|\.(?:wav|mid|zip|mp3|csv)$/i.test(path)),
  [],
  'Development material must stay local'
);
assert.doesNotMatch(read('index.html').toString(), /recording|comparison|performances|<aside|<audio/i);
console.log('Streng verified live-only assets, factory patches, microphones and panel.');
