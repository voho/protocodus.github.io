// Rivals: where they wait, and how a race with one starts and ends.
import assert from 'node:assert/strict';
import { setWorldSeed } from '../js/noise.js';
import { kickersIn } from '../js/bigair.js';
import { PEOPLE, RIVAL, createRivalRun, rivalAt } from '../js/rivals.js';

for (const seed of ['ALP123', 'MONT77', 'K2', 'race-free']) {
  setWorldSeed(seed);
  for (let k = 0; k < 12; k++) {
    const a = rivalAt(k);
    const b = rivalAt(k + 1);
    assert.deepEqual(a, rivalAt(k), 'a rival does not move between looks');
    assert(a.from - a.to >= RIVAL.course && a.from - a.to < RIVAL.course + 400, `${seed} ${k}: the course is its length`);
    assert(b.from < a.to - 300, `${seed} ${k}: one race is over well before the next`);
    assert.notEqual(a.who, b.who, 'the next one down is somebody else');
    for (const z of [a.from, a.to]) {
      assert.equal(kickersIn(z - 40, z + 90).length, 0, `${seed} ${k}: nothing flies over the ends`);
    }
  }
}
assert.equal(new Set(PEOPLE.map((p) => p.name)).size, PEOPLE.length);

setWorldSeed('ALP123');
const run = createRivalRun();
run.reset(0);
const { from, to } = run.slot;
assert.equal(run.update(from + 100, from), null, 'nobody races from a hundred metres off');
assert.equal(run.update(from + 10, from), 'start');
assert.equal(run.phase, 'racing');
assert.equal(run.update(from - 100, from - 130), null);
assert.equal(run.lead, -30, 'behind by thirty metres');
assert(run.pace() < RIVAL.pace, 'they look over their shoulder early on');
assert.equal(run.update(to + 60, to + 20), null);
assert.equal(run.pace(), RIVAL.pace, 'but not near the arch');
assert.equal(run.update(to + 5, to - 1), 'lose');
assert.equal(run.wins, 0);
assert.equal(run.update(to - 5, to - 9), null, 'a race ends once');

run.next();
const second = run.slot;
assert.equal(run.update(second.from + 5, second.from), 'start');
assert.equal(run.update(second.to - 1, second.to + 40), 'win');
assert.equal(run.wins, 1);
assert.equal(run.lead, 41);
run.next();
assert(run.pace() > RIVAL.pace * 0.8, 'the next one is faster');

// Left behind for good, or ridden past while in no state to race
const third = run.slot;
run.update(third.from + 5, third.from);
assert.equal(run.update(third.from - 400, third.from - 100), 'off');
run.next();
const fourth = run.slot;
assert.equal(run.update(fourth.from + 5, fourth.from, false), null);
assert.equal(run.phase, 'waiting');
run.update(fourth.from - 41, fourth.from, false);
assert.equal(run.slot.k, fourth.k + 1, 'ridden past, the next one waits');

// Back at a gate above, the same one is waiting again
run.reset(from + 200);
assert.equal(run.slot.k, 0);
run.reset(from + 10);
assert.equal(run.slot.k, 1, 'never one already level with the rider');

console.log('Rival checks passed: places, starts, wins, losses, pace and restarts.');
