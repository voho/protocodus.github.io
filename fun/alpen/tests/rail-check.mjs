/* Rails: where they stand, how a rider gets on, what the board does along
   one, and what it pays. Real terrain, real physics, no page. */
import assert from 'node:assert/strict';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { setWorldSeed } from '../js/noise.js';
import {
  heightAt, guideAt, corridorHalfAt, nearestCenter, gateSlotsIn, sideHitsIn,
  getTerrainMaterialAt, beyondLipAt,
} from '../js/terrain.js';
import { railsIn, railPoint, RAILS } from '../js/rails.js';
import { Rider, grindName, BAIL } from '../js/rider.js';
import { scoreGrind } from '../js/flow.js';
import { SCORE } from '../js/config.js';

const STEP = 1 / 120;
const p = {};
const input = (over = {}) => ({
  turn: 0, tuck: false, brake: false, jump: false, trickGrab: false, trickFlip: false, ...over,
});

function ride(rail) {
  const events = [];
  const world = {
    height: heightAt, surfaceAt: getTerrainMaterialAt, beyond: beyondLipAt,
    canStall: () => false, grip: 1, surfaceDrag: 1,
    rails: (z) => (z <= rail.z0 && z > rail.z1 ? [rail] : []),
  };
  const rider = new Rider(THREE, world);
  for (const name of ['rail', 'grind', 'land', 'fall', 'launch']) {
    rider.on(name, (...a) => events.push([name, ...a]));
  }
  return { rider, events };
}

// Straight at the mouth of the rail, from a little way up the hill
function approach(rail, speed = 24, side = 0) {
  const r = ride(rail);
  const z = rail.z0 + 6;
  railPoint(rail, rail.z0 - 3, p);
  const x = rail.x[0] - (p.x - rail.x[0]) * 2 + side;
  r.rider.reset(z, x);
  const dx = p.x - x;
  const dz = rail.z0 - 3 - z;
  const l = Math.hypot(dx, dz);
  r.rider.vel.set(dx / l * speed, 0, dz / l * speed);
  r.rider.yaw = Math.atan2(dx, -dz);
  return r;
}

const seen = { steel: 0, box: 0, log: 0 };
let arched = 0;
const all = [];
for (const seed of ['PEAK01', 'PEAK02', 'PEAK03']) {
  setWorldSeed(seed);
  const rails = railsIn(-12000, 0).slice();
  assert.ok(rails.length >= 28 && rails.length <= 75, `${seed}: ${rails.length} rails in 12 km`);
  const again = railsIn(-12000, 0);
  assert.deepEqual(rails.map((r) => r.z0), again.map((r) => r.z0));
  const window = railsIn(rails[5].z1 - 1, rails[5].z0 + 1);
  assert.equal(window[0], rails[5], 'a rail is the same rail from any window');
  for (const rail of rails) {
    seen[rail.kind] += 1;
    if (rail.arch) arched += 1;
    all.push([seed, rail]);
    for (let i = 0; i < rail.n; i++) {
      const line = Math.abs(rail.x[i] - guideAt(rail.z[i]));
      assert.ok(line >= RAILS.offset[0] - 1e-6 && line <= RAILS.offset[1] + 1e-6);
      assert.ok(Math.abs(rail.x[i] - nearestCenter(rail.x[i], rail.z[i])) < corridorHalfAt(rail.z[i]),
        'a rail stays inside the corridor');
      const proud = rail.y[i] - heightAt(rail.x[i], rail.z[i]);
      assert.ok(proud > -0.12 && proud < 3.2, `${seed} ${rail.k} stands ${proud} m`);
      if (i * rail.dz > RAILS.ramp + 1) assert.ok(proud > 0.12, 'the top is clear of the snow');
    }
    for (const gate of gateSlotsIn(rail.z1 - 1, rail.z0 + 1)) assert.fail(`rail across gate ${gate.k}`);
    for (const hit of sideHitsIn(rail.z1 - 20, rail.z0 + 20)) {
      assert.ok(Math.sign(rail.side) !== Math.sign(hit.side) || hit.z > rail.z0 || hit.z < rail.z1,
        'never on top of a side hit');
    }
  }
}
assert.ok(Math.min(seen.steel, seen.box, seen.log) > 12, JSON.stringify(seen));
assert.ok(arched > 8);

// Riding on from the snow, holding nothing: every rail carries to its end
let whole = 0;
let upright = 0;
for (const [seed, rail] of all) {
  setWorldSeed(seed);
  const { rider, events } = approach(rail);
  const on = input();
  for (let i = 0; i < 900 && !events.some((e) => e[0] === 'grind'); i++) {
    rider.step(STEP, on);
    if (rider.grind && rider.grind.time > 0.4) {
      railPoint(rail, rider.pos.z, p);
      assert.ok(Math.hypot(rider.pos.x - p.x, rider.pos.y - p.y) < 0.12, 'the board is on the rail');
      assert.equal(rider.state, 'air');
      assert.equal(rider.grounded, false);
    }
  }
  const end = events.find((e) => e[0] === 'grind');
  if (!end) continue;
  const g = end[1];
  if (g.full) {
    whole += 1;
    assert.equal(grindName(g), '50-50');
    const { points, factors } = scoreGrind(g);
    assert.ok(Math.abs(points - g.metres * SCORE.grindPerMetre * SCORE.grindFull) < 1e-6);
    assert.deepEqual(factors, ['Whole rail']);
  }
  for (let i = 0; i < 360; i++) rider.step(STEP, on);
  const land = events.find((e) => e[0] === 'land');
  if (land && land[1].verdict !== BAIL && !events.some((e) => e[0] === 'fall')) upright += 1;
}
assert.ok(whole >= all.length * 0.93, `${whole} of ${all.length} ridden whole`);
assert.ok(upright >= all.length * 0.95, `${upright} of ${all.length} ridden away from`);

const [seed, rail] = all.find(([, r]) => r.length > 48 && !r.arch);
setWorldSeed(seed);

// A tap of turn parks the board square across: a boardslide, and it pays more
{
  const { rider, events } = approach(rail, 20);
  for (let i = 0; i < 1200 && !events.some((e) => e[0] === 'grind'); i++) {
    const t = rider.grind?.time ?? -1;
    rider.step(STEP, input({ turn: t >= 0 && t < 0.2 ? 1 : 0 }));
  }
  const g = events.find((e) => e[0] === 'grind')[1];
  assert.equal(grindName(g), 'BOARDSLIDE');
  assert.ok(scoreGrind(g).points > g.metres * SCORE.grindPerMetre * 1.5);
}

// Weight on one end, along it
{
  const { rider, events } = approach(rail, 20);
  for (let i = 0; i < 1200 && !events.some((e) => e[0] === 'grind'); i++) {
    rider.step(STEP, input({ trickGrab: !!rider.grind }));
  }
  assert.equal(grindName(events.find((e) => e[0] === 'grind')[1]), 'TAIL PRESS');
}

// Hold and let go of jump: off early, and up
{
  const { rider, events } = approach(rail, 20);
  let top = -Infinity;
  for (let i = 0; i < 1200 && !events.some((e) => e[0] === 'land'); i++) {
    const t = rider.grind?.time ?? -1;
    rider.step(STEP, input({ jump: t > 0.2 && t < 0.7 }));
    if (!rider.grind && events.some((e) => e[0] === 'grind')) {
      top = Math.max(top, rider.pos.y - heightAt(rider.pos.x, rider.pos.z));
    }
  }
  const g = events.find((e) => e[0] === 'grind')[1];
  assert.equal(g.full, false);
  assert.ok(g.metres < rail.length * 0.6);
  assert.ok(top > 0.9, `popped off to ${top}`);
}

// Out of the air, a little to one side, spinning: caught, drawn in, and paid
// for the spin that brought it there
{
  const { rider, events } = ride(rail);
  const z = rail.z0 - 10;
  railPoint(rail, z, p);
  rider.reset(z, p.x);
  rider.pos.set(p.x + 1.5, p.y + 2.2, z);
  rider.vel.set(p.tx * 20, p.ty * 20, p.tz * 20);
  rider.yaw = Math.atan2(p.tx, -p.tz) + Math.PI;
  rider.grounded = false;
  rider.state = 'air';
  rider.airTime = 0.5;
  rider.spinAccum = Math.PI;
  for (let i = 0; i < 400 && !rider.grind; i++) rider.step(STEP, input());
  assert.ok(rider.grind, 'caught out of the air');
  assert.equal(rider.grind.entryHalfTurns, 1);
  while (rider.grind) rider.step(STEP, input());
  const g = events.find((e) => e[0] === 'grind')[1];
  assert.match(grindName(g), /^180 ON /);
  assert.equal(g.full, false);
}

// Crossing one is not riding it, and neither is passing beside it
{
  const across = ride(rail);
  const z = rail.z0 - 3;
  railPoint(rail, z, p);
  across.rider.reset(z, p.x - 3);
  across.rider.vel.set(16, 0, -5);
  across.rider.yaw = Math.atan2(16, 5);
  for (let i = 0; i < 60; i++) across.rider.step(STEP, input());
  assert.ok(!across.events.some((e) => e[0] === 'rail'));
  const beside = approach(rail, 24, 0);
  beside.rider.pos.x += 3;
  for (let i = 0; i < 200; i++) beside.rider.step(STEP, input());
  assert.ok(!beside.events.some((e) => e[0] === 'rail'));
}

// Upside down onto steel is a fall, and a fall or a reset ends the slide
{
  const { rider, events } = ride(rail);
  const z = rail.z0 - 10;
  railPoint(rail, z, p);
  rider.reset(z, p.x);
  rider.pos.set(p.x, p.y + 0.5, z);
  rider.vel.set(p.tx * 20, p.ty * 20 - 3, p.tz * 20);
  rider.grounded = false;
  rider.state = 'air';
  rider.airTime = 0.5;
  rider.flip = Math.PI;
  for (let i = 0; i < 60 && rider.state === 'air'; i++) rider.step(STEP, input());
  assert.equal(rider.state, 'fall');
  assert.equal(events.find((e) => e[0] === 'fall')[3], 'UPSIDE DOWN');

  const again = approach(rail);
  while (!again.rider.grind) again.rider.step(STEP, input());
  again.rider.fall('hit', 10);
  assert.equal(again.rider.grind, null);
  const reset = approach(rail);
  while (!reset.rider.grind) reset.rider.step(STEP, input());
  reset.rider.reset(0);
  assert.equal(reset.rider.grind, null);
  assert.equal(reset.rider.state, 'ride');
}

assert.equal(scoreGrind({ metres: 2, time: 0.1, across: 0, pressed: 0 }).points, 0);
console.log(`rails: ${all.length} on three mountains (${JSON.stringify(seen)}), ${whole} ridden whole, ${upright} ridden away from`);
