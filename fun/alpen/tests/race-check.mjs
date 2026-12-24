// The daily race: dates, clock, splits, ghost and the saved record.
import assert from 'node:assert/strict';
import { setWorldSeed } from '../js/noise.js';
import {
  RACE, clockText, createRaceClock, finishZ, gapText, medalFor, raceDay, today,
} from '../js/race.js';
import { kickersIn } from '../js/bigair.js';

assert.equal(raceDay('2026-12-24'), '2026-12-24');
for (const bad of [null, '', '2026-2-3', '2026-02-31', 'today', '2026-13-01']) {
  assert.equal(raceDay(bad), null, `${bad} is not a day`);
}
assert.equal(today(new Date('2026-12-24T23:59:59Z')), '2026-12-24', 'days turn over in UTC');

assert.equal(clockText(83.456), '1:23.46');
assert.equal(clockText(59.999), '1:00.00', 'rounding carries into the minute');
assert.equal(clockText(5), '0:05.00');
assert.equal(gapText(-0.4), '−0.40');
assert.equal(medalFor(85), 'Gold');
assert.equal(medalFor(125.01), null);

// The line is never under a kicker's flight, whatever the day
for (let d = 1; d <= 28; d++) {
  setWorldSeed(`race-2026-12-${String(d).padStart(2, '0')}`);
  const z = finishZ();
  assert(z <= -RACE.metres && z > -RACE.metres - 400, `day ${d}: the finish is near ${RACE.metres} m (${z})`);
  assert.equal(kickersIn(z - 40, z + RACE.kickerClear).length, 0, `day ${d}: no kicker over the finish`);
}

const store = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), data };
};
// Rides at a steady speed and returns everything the clock reported
function ride(clock, speed, hz = 60) {
  clock.reset();
  const events = [];
  const pos = { x: 1, y: 0, z: 0 };
  for (let i = 0; i < hz * 400 && !clock.done; i++) {
    pos.z -= speed / hz;
    pos.y = pos.z * 0.3;
    const event = clock.update(1 / hz, pos, 0.1, 0);
    if (event) events.push(event);
  }
  return events;
}

{
  const s = store();
  const clock = createRaceClock(s, '2026-12-24', -3000);
  const first = ride(clock, 30);
  assert.deepEqual(first.map((e) => e.type), ['split', 'split', 'split', 'split', 'split', 'finish']);
  const end = first.at(-1);
  assert(Math.abs(end.time - 100) < 0.02, `3 km at 30 m/s is 100 s (${end.time})`);
  assert.equal(end.record, true);
  assert.equal(end.previous, null);
  assert(first.slice(0, 5).every((e) => e.gap === null), 'nothing to be behind on a first run');
  assert.equal(clock.update(1, { x: 0, y: 0, z: -3100 }, 0, 0), null, 'the clock stops at the line');
  assert.equal(clock.time, end.time);

  // Reloading the page keeps the record and its ghost
  const again = createRaceClock(s, '2026-12-24', -3000);
  assert.equal(again.best.time, end.time);
  const slow = ride(again, 25, 144);
  assert(Math.abs(slow[1].gap - (40 - 1000 / 30)) < 0.1, `behind by the right amount (${slow[1].gap})`);
  assert.equal(slow.at(-1).record, false);
  assert.equal(again.best.time, end.time, 'a slower run leaves the record alone');
  const fast = ride(again, 40);
  assert(fast[0].gap < -4, 'ahead reads as negative');
  assert.equal(fast.at(-1).record, true);
  assert.equal(fast.at(-1).previous, end.time);
  assert(s.data.get('alpen.race').length < 60000, 'a ghost is small enough to keep');

  // Yesterday's ghost does not ride today's mountain
  assert.equal(createRaceClock(s, '2026-12-25', -3000).best, null);

  again.reset();
  const out = {};
  again.update(10, { x: 1, y: 0, z: -400 }, 0.1, 0);
  assert.equal(again.ghost(out), true);
  assert(Math.abs(out.z + 400) < 5 && Math.abs(out.yaw - 0.1) < 0.01, `the ghost is where the run was (${out.z})`);
}

// Broken saves and blocked storage
for (const text of ['{', 'null', '{"day":"2026-12-24","time":"x"}', '{"day":"2026-12-24","time":50,"ghost":[1,null]}']) {
  const s = store();
  s.setItem('alpen.race', text);
  assert.equal(createRaceClock(s, '2026-12-24', -3000).best, null);
}
assert.equal(ride(createRaceClock(null, '2026-12-24', -3000), 30).at(-1).record, true);
const refused = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
assert.equal(ride(createRaceClock(refused, '2026-12-24', -3000), 30).at(-1).record, true);

console.log('Daily race dates, clock, splits, ghost and record passed.');
