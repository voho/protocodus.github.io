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
// The crowd file from the disk, as the page would fetch it
globalThis.fetch = async (url) => {
  const file = await readFile(new URL(url)).catch(() => null);
  return { ok: !!file, arrayBuffer: async () => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) };
};

const { setWorldSeed } = await import('../js/noise.js');
const { heightAt } = await import('../js/terrain.js');
const { createSpeedTraps } = await import('../js/speedtrap.js');
const { createRace } = await import('../js/race.js');
const { spectators } = await import('../js/spectators.js');

setWorldSeed('a1');
const shading = { apply: (material) => material };
const people = (arch) => arch.children.filter((c) => c.userData.feet !== undefined);

const traps = createSpeedTraps(THREE, shading, null, { ahead() {}, missed() {}, through() {} });
const race = createRace(THREE, shading, null, '2026-12-24');
const finish = race.group.getObjectByName('race-finish');
assert.ok(finish, 'the race has its finish arch');

assert.ok(await spectators(), 'the crowd file loads');
await null;
for (const [arch, count] of [[traps.group, 6], [finish, 8]]) {
  const standing = people(arch);
  assert.equal(standing.length, count, `${arch.name}: ${standing.length} people`);
  for (const p of standing) {
    assert.ok(Math.abs(p.position.x) > 8, 'outside the legs, clear of the opening');
    const snow = heightAt(arch.position.x + p.position.x, arch.position.z + p.position.z);
    assert.ok(Math.abs(arch.position.y + p.position.y - snow) < 0.05, 'feet on the snow');
  }
}

// Through the trap: they jump, then settle where they stood
const rider = { pos: { x: traps.group.position.x, z: traps.group.position.z + 30 }, speed: 20, state: 'ride' };
const lift = () => Math.max(...people(traps.group).map((p) => p.position.y - p.userData.feet));
let jumped = 0;
for (let i = 0; i < 400; i++) {
  rider.pos.z -= 20 / 60;
  traps.update(rider, true, 1 / 60);
  if (rider.pos.z > traps.group.position.z) assert.equal(lift(), 0, 'still until the rider is through');
  else jumped = Math.max(jumped, lift());
}
assert.ok(jumped > 0.1, `they jump when the rider comes through (${jumped.toFixed(2)} m)`);
assert.ok(lift() < 0.01, 'and stand again afterwards');

// And over the finish line of the race
{
  const { guideAt } = await import('../js/terrain.js');
  const racer = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, flip: 0 };
  const up = () => Math.max(...people(finish).map((p) => p.position.y - p.userData.feet));
  let finished = false;
  let high = 0;
  while (racer.pos.z > race.end - 60) {
    racer.pos.z -= 1;
    racer.pos.x = guideAt(racer.pos.z);
    finished ||= race.update(1 / 30, racer)?.type === 'finish';
    if (finished) high = Math.max(high, up());
    else assert.equal(up(), 0, 'still until the finish');
  }
  assert.ok(finished, 'the race finishes');
  assert.ok(high > 0.1, `they jump at the finish (${high.toFixed(2)} m)`);
}

console.log('Speed trap and race finish build, with their people on the snow.');
