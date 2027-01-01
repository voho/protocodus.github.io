// Static coverage of everything a comparison can lazily request, including the
// performances a browser smoke test does not play.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../../fun/streng/' + path, import.meta.url));
function data(file, name) {
  const script = read(file).toString().trim();
  const prefix = 'window.' + name + '=';
  assert.ok(script.startsWith(prefix), file);
  return JSON.parse(script.slice(prefix.length).replace(/;$/, ''));
}

const bank = data('metadata.js', 'StrengBank');
const takes = data('performances.js', 'StrengPerformances');
const panel = data('panel.js', 'StrengArt');
const credits = JSON.parse(read('recordings/credits.json'));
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

const recordings = new Set();
const archive = read('performances/all.zip');
assert.equal(new Set(takes.map((take) => take.slug)).size, takes.length);
for (const take of takes) {
  const key = take.ref || take.slug;
  assert.match(take.slug, /^[a-zA-Z0-9-]+$/);
  assert.match(key, /^[a-zA-Z0-9-]+$/);
  assert.ok(
    take.credit && take.links.length && take.links.every(([, href]) => href.startsWith('https://')),
    take.slug
  );
  assert.ok(take.modelGain > 0 && take.refGain > 0, take.slug);
  assert.equal(credits[key].frames, take.frames, take.slug);
  assert.equal(read('performances/' + take.slug + '.zip').readUInt32LE(0), 0x04034b50);
  assert.ok(archive.includes(take.slug + '/Sources.txt'), take.slug);
  checkValues(take.values);
  assert.ok(take.parts.length > 0 && take.parts.length <= 2);
  for (const { events, trim } of take.parts) {
    assert.ok(Number.isFinite(trim) && events.length > 0);
    let last = 0;
    for (const [at, type, index, value] of events) {
      assert.ok(Number.isInteger(at) && at >= last && at <= take.frames, take.slug);
      last = at;
      assert.ok(Number.isInteger(index) && index >= 0 && index < 128);
      if (type === 0) {
        assert.ok(index < bank.keys.length && unit(value), take.slug);
      } else {
        assert.ok([128, 144, 176].includes(type) && Number.isInteger(value) && value >= 0 && value < 128);
        if (type === 176) assert.ok([1, 11, 16, 21, 33, 64].includes(index));
      }
    }
  }
  if (recordings.has(key)) continue;
  recordings.add(key);
  const wav = read('recordings/' + key + '.wav');
  assert.equal(createHash('sha256').update(wav).digest('hex'), credits[key].sha256, key);
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt16LE(20), 1); // uncompressed PCM
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 48000);
  const bits = wav.readUInt16LE(34);
  assert.ok([16, 24].includes(bits));
  assert.equal(wav.length, 44 + 2 * (bits / 8) * take.frames, key);
}
assert.deepEqual([...recordings].sort(), Object.keys(credits).sort());
const wavs = readdirSync(new URL('../../fun/streng/recordings/', import.meta.url)).filter((file) =>
  file.endsWith('.wav')
);
assert.equal(wavs.length, recordings.size);
assert.ok(read('index.html').includes('All ' + takes.length + ' performances'));
console.log(
  'Streng verified',
  takes.length,
  'scores and downloads,',
  recordings.size,
  'credited recordings, the patch bank and panel.'
);
