// Run with: node tests/speedtrap-check.mjs
import assert from 'node:assert/strict';
import { builtIn } from '../js/bigair.js';
import { rivalAt } from '../js/rivals.js';
import { setWorldSeed } from '../js/noise.js';
import { TRAP, trapAt, trapPoints, createTrapRun } from '../js/speedtrap.js';

for (const seed of [0x1EE9566, 0xA11CE, 0x5EED5]) {
  setWorldSeed(seed);
  let above = 0;
  for (let k = 0; k < 12; k++) {
    const trap = trapAt(k);
    assert.deepEqual(trap, trapAt(k), 'the same seed stands the same traps');
    assert.ok(trap.z < above - 500, 'well apart');
    above = trap.z;
    assert.ok(!builtIn(trap.z - 40, trap.z + 90), 'clear of kickers and halfpipes');
    for (let r = 0; r < 14; r++) {
      const { from, to } = rivalAt(r);
      assert.ok(trap.z >= from + TRAP.clearOfRace || trap.z <= to - TRAP.clearOfRace, 'and of a rival\'s course');
    }
  }
}

assert.equal(trapPoints(TRAP.floor - 10), 0);
assert.equal(trapPoints(TRAP.floor), 0);
assert.equal(trapPoints(TRAP.floor + 50), 50 * TRAP.perKmh);

setWorldSeed(0x1EE9566);
const saved = new Map();
const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
const run = createTrapRun(storage);
const first = trapAt(0);
assert.equal(run.update(first.z + TRAP.warn + 50, 30), null, 'too far off to mention');
assert.equal(run.update(first.z + TRAP.warn - 1, 30), 'ahead');
assert.equal(run.update(first.z + 100, 30), null, 'announced once');
assert.deepEqual(run.update(first.z - 0.2, 30), { kmh: 108, points: trapPoints(108), record: true, previous: 0 });
assert.equal(run.best, 108);
assert.equal(run.slot.k, 1, 'and the next one is up');
// Slower through the second: read and paid, but no record
const second = trapAt(1);
run.update(second.z + 10, 20);
assert.deepEqual(run.update(second.z - 1, 20), { kmh: 72, points: trapPoints(72), record: false, previous: 108 });
// Sliding through on your back reads nothing, and the trap is still spent
const third = trapAt(2);
assert.equal(run.update(third.z - 1, 50, false), 'missed');
assert.equal(run.slot.k, 3);
assert.equal(run.best, 108);
// The record outlives the run and the visit
assert.equal(createTrapRun(storage).best, 108);
assert.equal(createTrapRun(null).best, 0);
// A restart part of the way down faces the next one below
run.reset(second.z + 5);
assert.equal(run.slot.k, 2);
run.reset(0);
assert.equal(run.slot.k, 0);
console.log('speed traps ok');
