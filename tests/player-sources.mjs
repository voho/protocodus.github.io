// Static QA checks internal consistency without private sources. For publication
// pass a freshly fetched dsp-product-lib checkout to check against origin/main.
// With --stale it prints only the players whose sources changed there.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const checkout = process.argv[2];
const listStale = process.argv[3] === '--stale';
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
const cards = [...read('fun/index.html').matchAll(/data-analytics-cta="instrument_([a-z0-9]+)"/g)]
  .map((m) => m[1])
  .sort();
const players = readdirSync(new URL('fun/', root))
  .filter((name) => existsSync(new URL('fun/' + name + '/dsp/SOURCE.txt', root)))
  .sort();
assert.deepEqual(cards, players, 'every browser instrument needs a card and a DSP source record');
assert.ok(players.length > 0);
for (const id of players) {
  const product = read('scripts/' + id + '/revision.txt').trim();
  const record = read('fun/' + id + '/dsp/SOURCE.txt');
  assert.match(product, /^[a-f0-9]{40}$/);
  assert.ok(record.includes('protocodus/dsp-product-lib ' + product), id + ' renderer needs a rebuild');
  const folder = record.match(/\(Products\/(\w+)/)?.[1];
  assert.equal(folder?.toLowerCase(), id, id + ' wrong source');
  const shared = record.match(/protocodus\/dsp-shared-lib ([a-f0-9]{40})/)?.[1];
  assert.ok(shared, id + ' missing shared DSP pin');
  if (checkout) {
    git('merge-base', '--is-ancestor', product, 'origin/main');
    assert.equal(shared, git('rev-parse', product + ':External/ProtocodusDSP'), id + ' shared revision');
    const inputs = ['Source/DSP', 'LICENSE', 'THIRD_PARTY_NOTICES.md'].map(
      (path) => 'Products/' + folder + '/' + path
    );
    inputs.push('External/ProtocodusDSP');
    if (id === 'keyra') {
      const refs = 'Products/Keyra/Experiments/Research/GrandPianoV2/reference/';
      inputs.push(refs + 'ATTRIBUTION.md', refs + 'upstream/LICENSE-CC-BY-3.0.txt');
    }
    if (id === 'oregana') inputs.push('Products/Churech/Source/DSP/Nave.h');
    const changed = git('diff', '--name-only', product, 'origin/main', '--', ...inputs);
    if (listStale) {
      if (changed) console.log(id);
      continue;
    }
    assert.equal(changed, '', id + ' needs a rebuild for origin/main\n' + changed);
  }
  console.log(
    id,
    product.slice(0, 12),
    'shared',
    shared.slice(0, 12),
    checkout ? 'matches origin/main' : 'source record verified'
  );
}
