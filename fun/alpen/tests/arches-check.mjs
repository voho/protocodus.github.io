// Run with: node tests/arches-check.mjs
/* The speed trap and the race finish, built the way the game builds them.
   The other checks of these two only drive their pure parts (the run, the
   clock), so a slip in the part that makes the scene, a missing import for
   one, passed every check and stopped the daily race from loading. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';

// Enough of a page to print a banner on
const ink = new Proxy({}, { get: () => () => ({ width: 0 }), set: () => true });
globalThis.document = { createElement: () => ({ getContext: () => ink }) };
const { setWorldSeed } = await import('../js/noise.js');
const { heightAt } = await import('../js/terrain.js');
const { createSpeedTraps } = await import('../js/speedtrap.js');
const { createRace } = await import('../js/race.js');

setWorldSeed('a1');
const shading = { apply: (material) => material };
const traps = createSpeedTraps(THREE, shading, null, { ahead() {}, missed() {}, through() {} });
const race = createRace(THREE, shading, null, '2026-12-24');
const finish = race.group.getObjectByName('race-finish');
assert.ok(finish, 'the race has its finish arch');

for (const [arch, watching, count] of [[traps.group, traps.watching, 6], [finish, race.watching, 8]]) {
  assert.equal(watching.spots.length, count, `${arch.name}: ${watching.spots.length} people`);
  const drawn = arch.getObjectByName('Spectators').children.reduce((n, mesh) => n + mesh.count, 0);
  assert.equal(drawn, count, `${arch.name}: ${drawn} of them drawn`);
  for (const p of watching.spots) {
    assert.ok(Math.abs(p.x) > 8, 'outside the legs, clear of the opening');
    const snow = heightAt(arch.position.x + p.x, arch.position.z + p.z);
    assert.ok(Math.abs(arch.position.y + p.y - snow) < 0.05, 'feet on the snow');
  }
}

// Through the trap: they cheer, then settle
const rider = { pos: { x: traps.group.position.x, z: traps.group.position.z + 30 }, speed: 20, state: 'ride' };
let cheered = 0;
for (let i = 0; i < 400; i++) {
  rider.pos.z -= 20 / 60;
  traps.update(rider, true, 1 / 60);
  if (rider.pos.z > traps.group.position.z) assert.equal(traps.watching.joy, 0, 'still until the rider is through');
  else cheered = Math.max(cheered, traps.watching.joy);
}
assert.ok(cheered > 0.5, `they cheer when the rider comes through (${cheered.toFixed(2)})`);
assert.ok(traps.watching.joy < 0.01, 'and stand again afterwards');

// And over the finish line of the race
{
  const { guideAt } = await import('../js/terrain.js');
  const racer = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, flip: 0 };
  let finished = false;
  let high = 0;
  while (racer.pos.z > race.end - 60) {
    racer.pos.z -= 1;
    racer.pos.x = guideAt(racer.pos.z);
    finished ||= race.update(1 / 30, racer)?.type === 'finish';
    if (finished) high = Math.max(high, race.watching.joy);
    else assert.equal(race.watching.joy, 0, 'still until the finish');
  }
  assert.ok(finished, 'the race finishes');
  assert.ok(high > 0.5, `they cheer at the finish (${high.toFixed(2)})`);
}

console.log('Speed trap and race finish build, with their people on the snow.');
