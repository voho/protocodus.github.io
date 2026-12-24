/* The built kickers: where they stand, that everything about one is inside
   the run, and that riding straight at one is a long flight that lands. */
import assert from 'node:assert/strict';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { TERRAIN, SCORE } from '../js/config.js';
import { setWorldSeed } from '../js/noise.js';
import {
  heightAt, guideAt, sideHitsIn, nearestCenter, corridorHalfAt,
  getTerrainMaterialAt, beyondLipAt,
} from '../js/terrain.js';
import { Rider, trickName, BAIL } from '../js/rider.js';
import { scoreTrick } from '../js/flow.js';
import { railsIn } from '../js/rails.js';

const K = TERRAIN.sideHits.kicker;
let built = 0;
let flights = 0;
let clean = 0;
let longest = 0;
for (const seed of ['a1', 'k2', 'matterhorn', 'ALP123']) {
  setWorldSeed(seed);
  const kickers = sideHitsIn(-15000, 0).filter((h) => h.shape === 'kicker');
  built += kickers.length;
  assert.ok(kickers.length >= 8, `${seed}: ${kickers.length} kickers in 15 km`);
  for (const h of kickers) {
    assert.ok(h.height >= K.rise[0] && h.height <= K.rise[1]);
    assert.ok(Math.abs(h.x - guideAt(h.z)) >= TERRAIN.guide.tol, 'the racing line stays open');
    for (const d of [0, ...K.clearAhead]) {
      assert.ok(Math.abs(h.x - nearestCenter(h.x, h.z - d)) < corridorHalfAt(h.z - d),
        'the run is under the whole flight');
    }
    for (const rail of railsIn(h.z - h.lee, h.z + h.face)) {
      assert.ok(Math.sign(rail.side) !== Math.sign(h.side), 'a rail in the same slot is across the line');
    }
  }

  const world = {
    height: heightAt, surfaceAt: getTerrainMaterialAt, canStall: () => false,
    beyond: beyondLipAt, grip: 1, surfaceDrag: 1,
    kickerAt: (x, z) => kickers.find((h) => Math.abs(x - h.x) < h.halfWidth
      && z < h.z + h.face && z > h.z - h.lee) || null,
  };
  for (const h of kickers.slice(0, 8)) {
    const rider = new Rider(THREE, world);
    rider.reset(h.z + 170, h.x);
    let landing = null;
    rider.on('land', (s) => { if (s.flown > 0) landing ||= s; });
    const c = { turn: 0, tuck: true, brake: false, jump: false, trickGrab: false, trickFlip: false };
    for (let t = 0; t < 14 && !landing; t += 1 / 120) {
      const want = Math.atan2(h.x - rider.pos.x, Math.max(14, rider.pos.z - h.z))
        - Math.atan2(rider.vel.x, -rider.vel.z);
      c.turn = rider.grounded && rider.pos.z > h.z ? Math.max(-1, Math.min(1, want * 3)) : 0;
      rider.step(1 / 120, c);
    }
    if (!landing) continue;
    assert.notEqual(landing.verdict, BAIL, `${seed}: a straight air off a kicker never bails`);
    flights += 1;
    if (landing.verdict === 0) clean += 1;
    longest = Math.max(longest, landing.flown);
    if (landing.flown > 25) {
      assert.match(trickName(landing, landing.verdict), /^BIG AIR/);
      const ordinary = scoreTrick({ ...landing, flown: 0 }).points;
      assert.ok(scoreTrick(landing).points > ordinary + landing.flown * SCORE.kickerPerMetre * 0.49);
    }
  }
}
assert.ok(flights >= 24, `${flights} of 32 approaches fly`);
assert.ok(clean >= flights * 0.7, `${clean} of ${flights} straight airs land clean`);
assert.ok(longest > 60, `the longest is ${longest.toFixed(0)} m`);
console.log(`big air: ${built} kickers in 60 km; ${clean}/${flights} clean, longest ${longest.toFixed(0)} m`);
