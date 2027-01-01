/* The halfpipes: where they stand, that the walls are the walls config asks
   for, and that a rider who jumps off one comes back down into it. */
import assert from 'node:assert/strict';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { TERRAIN, SCORE } from '../js/config.js';
import { setWorldSeed } from '../js/noise.js';
import {
  heightAt, guideAt, sideHitsIn, pipesIn, pipeAt, PIPE_LIP, centersAt,
  getTerrainMaterialAt, beyondLipAt, corridorHalfAt, nearestCenter,
} from '../js/terrain.js';
import { Rider, trickName, CLEAN, BAIL } from '../js/rider.js';
import { scoreTrick } from '../js/flow.js';
import { railsIn } from '../js/rails.js';

const P = TERRAIN.pipe;
let built = 0;
let walls = 0;
let clean = 0;
let most = 0;
let ridden = 0;
for (const seed of ['a1', 'k2', 'matterhorn', 'ALP123']) {
  setWorldSeed(seed);
  const pipes = pipesIn(-15000, 0);
  built += pipes.length;
  // Five, because a seed can spend half its hill in grand forks, which take none
  assert.ok(pipes.length >= 5, `${seed}: ${pipes.length} halfpipes in 15 km`);
  for (const p of pipes) {
    assert.ok(p.z0 - p.z1 >= P.length);
    assert.equal(sideHitsIn(p.z1, p.z0).length, 0, 'no side hit in a pipe');
    for (const rail of railsIn(p.z1 - 80, p.z0 + 80)) {
      assert.ok(rail.z0 < p.z1 || rail.z1 > p.z0, 'no rail in a pipe');
    }
    for (let i = 0; i <= 10; i++) {
      const z = p.z0 - P.rampIn - (p.z0 - p.z1 - P.rampIn - P.rampOut) * i / 10;
      const g = guideAt(z);
      const [a, b] = centersAt(z);
      assert.equal(a, b, 'the run does not fork inside one');
      for (const s of [-1, 1]) {
        const lip = g + s * PIPE_LIP;
        assert.ok(Math.abs(lip - nearestCenter(lip, z)) < corridorHalfAt(z), 'the lip is on the run');
        const rise = heightAt(lip, z) - heightAt(g, z);
        assert.ok(rise > P.height - 1 && rise < P.height + 3, `${seed}: a wall ${rise.toFixed(1)} m high`);
      }
      assert.ok(Math.abs(heightAt(g + 3, z) - heightAt(g - 3, z)) < 0.8, 'the floor is level');
      assert.equal(pipeAt(g + 9, z).side, 1);
      assert.equal(pipeAt(g - 9, z).side, -1);
    }
    assert.equal(pipeAt(guideAt(p.z0 + 1), p.z0 + 1), null);
    assert.equal(pipeAt(guideAt(p.z1 - 1), p.z1 - 1), null);
  }

  const world = {
    height: heightAt, surfaceAt: getTerrainMaterialAt, canStall: () => false,
    beyond: beyondLipAt, grip: 1, surfaceDrag: 1, pipeAt,
  };
  for (const p of pipes.slice(0, 8)) {
    const rider = new Rider(THREE, world);
    rider.reset(p.z0 + 90, guideAt(p.z0 + 90));
    let side = 1;
    let inPipe = 0;
    rider.on('land', (s) => {
      if (!s.wall) return;
      side = -side;
      inPipe += 1;
      assert.equal(s.wall, inPipe, 'walls are counted within a pipe');
      assert.notEqual(s.verdict, BAIL, `${seed}: a straight air off a wall never bails`);
      const off = Math.abs(rider.pos.x - guideAt(rider.pos.z));
      assert.ok(off < PIPE_LIP, `${seed}: lands ${off.toFixed(1)} m off the line, inside the lip`);
      walls += 1;
      if (s.verdict === CLEAN) clean += 1;
      if (s.airTime > 0.7) assert.match(trickName(s, s.verdict), /^WALL AIR/);
      assert.ok(scoreTrick(s).points >= scoreTrick({ ...s, wall: 0 }).points + s.wall * SCORE.pipeWall * 0.49);
    });
    const c = { turn: 0, tuck: true, brake: false, jump: false, trickGrab: false, trickFlip: false };
    for (let t = 0; t < 16 && rider.pos.z > p.z1; t += 1 / 120) {
      const inside = rider.pos.z < p.z0 - 14;
      const off = rider.pos.x - guideAt(rider.pos.z);
      const course = Math.atan2(rider.vel.x, -rider.vel.z);
      // Across the pipe's own axis, which a dogleg turns off the fall line
      const axis = Math.atan2(guideAt(rider.pos.z - 10) - guideAt(rider.pos.z), 10);
      const want = inside ? axis + side * 0.65 : Math.atan2(-off, 20);
      c.turn = rider.grounded ? Math.max(-1, Math.min(1, (want - course) * 3)) : 0;
      c.jump = rider.grounded && inside && side * off > PIPE_LIP - 4 && side * off < PIPE_LIP - 0.5;
      c.tuck = rider.speed < 24;
      c.brake = rider.speed > 28;
      rider.step(1 / 120, c);
    }
    most = Math.max(most, inPipe);
    ridden += 1;
  }
}
// Seven walls in every five pipes: 38 in 26 since the run has doglegs and terraces,
// where this straight-line rider gets fewer out of a pipe than a player does
assert.ok(walls >= ridden * 1.4, `${walls} walls in ${ridden} pipes`);
assert.ok(clean >= walls * 0.8, `${clean} of ${walls} land clean`);
// The long stretches that held a three-wall pipe on these seeds are grand forks now
assert.ok(most >= 2, `the most in one pipe is ${most}`);
console.log(`halfpipes: ${built} in 60 km; ${walls} walls in ${ridden} of them, ${clean} clean, ${most} in one`);
