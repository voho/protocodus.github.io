/* The yeti's rules: where one can stand, that holding a line gets caught,
   that turning, braking or jumping does not, and that it gives up. */
import assert from 'node:assert/strict';
import { setWorldSeed } from '../js/noise.js';
import { heightAt } from '../js/terrain.js';
import { slideIn } from '../js/avalanche.js';
import { rivalAt } from '../js/rivals.js';
import { createHunt, yetiAt, YETI as Y } from '../js/yeti.js';

const DT = 1 / 60;
let found = 0;
for (const seed of ['YETI1', 'YETI2', 'YETI3', 'YETI4']) {
  setWorldSeed(seed);
  const places = Array.from({ length: 12 }, (_, k) => yetiAt(k)).filter(Boolean);
  assert.deepEqual(places, Array.from({ length: 12 }, (_, k) => yetiAt(k)).filter(Boolean));
  found += places.length;
  for (let i = 0; i < places.length; i++) {
    const { z } = places[i];
    assert.ok(-z >= Y.first, 'not before the rider has found their feet');
    if (i) assert.ok(places[i - 1].z - z > 200, 'one at a time');
    for (let k = 0; k < 20; k++) {
      const rival = rivalAt(k);
      assert.ok(rival.to >= z || rival.from <= z - Y.room, 'never in the middle of a race');
      const slide = slideIn(k);
      assert.ok(!slide || slide.z < z - Y.room || slide.z > z, 'no slide breaks during a hunt');
    }
  }
}
assert.ok(found >= 30, `${found} in 48 blocks`);

setWorldSeed('YETI1');
const first = Array.from({ length: 12 }, (_, k) => yetiAt(k)).find(Boolean);

/* Rides past the first one. `steer` may change the velocity and the height. */
function run(steer = () => {}, { ready = true, speed = 28, seconds = 40 } = {}) {
  const log = [];
  const on = Object.fromEntries(['start', 'windup', 'leap', 'miss', 'lost', 'caught']
    .map((name) => [name, () => log.push(name)]));
  const hunt = createHunt(on);
  const start = first.z + 150;
  const rider = { pos: { x: first.x - first.side * 14, y: 0, z: start }, vel: { x: 0, y: 0, z: -speed }, state: 'ride', air: 0 };
  hunt.reset(start);
  const s = hunt.state;
  for (let t = 0; t < seconds && s.phase !== 'done'; t += DT) {
    rider.air = 0;
    steer(s, rider);
    rider.pos.x += rider.vel.x * DT;
    rider.pos.z += rider.vel.z * DT;
    rider.pos.y = heightAt(rider.pos.x, rider.pos.z) + rider.air;
    hunt.update(DT, rider, ready);
    assert.ok(Number.isFinite(s.x + s.y + s.z + s.face + s.speed));
    if (s.slot.z !== first.z) break;
  }
  return { log, hunt, rider };
}

const caught = ['start', 'windup', 'leap', 'caught'];
const away = ['start', 'windup', 'leap', 'miss', 'windup', 'leap', 'miss', 'windup', 'leap', 'lost'];
for (const speed of [9, 18, 28, 42]) {
  assert.deepEqual(run(undefined, { speed }).log, caught, `straight on at ${speed} m/s is caught`);
}
// A carve begun when it leaves the ground, at a pace anybody can turn
assert.deepEqual(run((s, r) => {
  r.vel.x = s.phase === 'leaping' ? r.vel.x + 10 * DT : 0;
}).log, away, 'turning gets away');
assert.deepEqual(run((s, r) => { r.air = s.phase === 'leaping' ? 1.6 : 0; }).log, away, 'jumping gets away');
assert.deepEqual(run((s, r) => {
  r.vel.z = s.phase === 'leaping' ? r.vel.z + 14 * DT : -28;
}).log, away, 'braking hard gets away');
// It leaves a rider alone who is racing somebody, or already down
assert.deepEqual(run(undefined, { ready: false }).log, []);
{
  const down = run((s, r) => { if (s.phase === 'stalking') r.state = 'fall'; });
  assert.deepEqual(down.log, ['start']);
  assert.equal(down.hunt.state.outcome, 'bored');
}
// One ridden past is not waiting for whoever restarts below it
{
  const { hunt } = run(undefined, { seconds: 0 });
  hunt.reset(first.z - 1);
  assert.ok(hunt.state.slot.z < first.z);
  hunt.reset(first.z + 30);
  assert.equal(hunt.state.slot.z, first.z);
}
console.log(`yeti: ${found} in 48 blocks; a held line is caught, a turn, a jump or the brakes get away`);
