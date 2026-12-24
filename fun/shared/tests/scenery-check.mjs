// Run with: node fun/shared/tests/scenery-check.mjs
// Build every world, crawler and buddy with real geometry and a renderer that
// only records what it is asked to draw.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { registerHooks } from 'node:module';
import { THEMES } from '../themes.js';

// The page resolves `three` with an import map; do the same here.
const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (name, context, next) => (name === 'three' ? { url: three, format: 'module', shortCircuit: true } : next(name, context)) });
const { createScenery } = await import('../scenery.js');
const { createHead, createBuddy } = await import('../creatures.js');

const renderer = {
  shadowMap: {}, getRenderTarget: () => null, setRenderTarget() {}, clear() {}, render() {},
  getClearColor: (colour) => colour, getClearAlpha: () => 1, setClearColor() {},
};
const triangles = (object) => {
  let count = 0;
  object.traverse((mesh) => { if (mesh.geometry) count += mesh.geometry.index.count / 3 * (mesh.isInstancedMesh ? mesh.count : 1); });
  return count;
};
const report = [];
for (const { world } of Object.values(THEMES)) {
  for (const sparse of [false, true]) {
    const scenery = createScenery(renderer, world, { light: new THREE.Vector3(-6, 8, 7), sparse });
    const props = scenery.group.getObjectByName('props'), at = props.geometry.attributes.position;
    let onBoard = 0;
    for (let i = 0; i < at.count; i++) {
      assert.ok(Number.isFinite(at.getX(i) + at.getY(i) + at.getZ(i)), `${world}: finite props`);
      if (Math.abs(at.getX(i)) < 2.95 && Math.abs(at.getZ(i)) < 2.95) onBoard++;
    }
    assert.ok(onBoard / at.count < 0.002, `${world}: props keep off the board (${onBoard} of ${at.count})`);
    const total = triangles(scenery.group);
    assert.ok(total < (sparse ? 85000 : 170000), `${world}: ${total} triangles`);
    assert.ok(scenery.group.children.length <= 6, `${world}: a handful of draw calls`);
    // The passing creatures go round the board, never across it.
    const matrix = new THREE.Matrix4(), place = new THREE.Vector3();
    for (let time = 0; time < 240; time += 1.7) {
      scenery.update(time);
      for (const mesh of scenery.group.children.filter((child) => child.isInstancedMesh)) for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        place.setFromMatrixPosition(matrix);
        assert.ok(Math.max(Math.abs(place.x), Math.abs(place.z)) > 3, `${world}: a creature crossed the board at ${time}`);
      }
    }
    // A tap on a creature scatters it, and it finds its way back.
    const first = scenery.group.children.find((child) => child.isInstancedMesh);
    const spot = (time) => { scenery.update(time); first.getMatrixAt(0, matrix); return new THREE.Vector3().setFromMatrixPosition(matrix); };
    const calm = spot(300);
    assert.equal(scenery.scare(calm.x + 0.05, calm.z), true, `${world}: a creature can be tapped`);
    assert.equal(scenery.scare(0, 0), false, `${world}: the middle of the board is empty`);
    const fled = spot(300.8), after = spot(303);
    assert.ok(Number.isFinite(fled.x + fled.y + fled.z) && fled.y > calm.y - 1, `${world}: it runs`);
    assert.ok(after.distanceTo(calm) < 5, `${world}: and carries on`);
    if (!sparse) report.push(`${world} ${Math.round(total / 1000)}k`);
    let released = 0;
    scenery.group.traverse((mesh) => mesh.geometry?.addEventListener('dispose', () => released++));
    const meshes = scenery.group.children.length;
    scenery.dispose();
    assert.equal(released, meshes, `${world}: every geometry is released`);
  }
  const head = createHead(world);
  assert.ok(triangles(head.group) < 11000, `${world}: a light head`);
  head.dispose();
  const buddy = createBuddy(world);
  assert.ok(triangles(buddy.group) < 24000, `${world}: a light buddy`);
  const box = new THREE.Box3().setFromObject(buddy.group, true);
  assert.ok(box.min.y > -0.1 && box.max.y > 0.7 && box.max.y < 1.5, `${world}: the buddy stands on the ground (${box.min.y.toFixed(2)} to ${box.max.y.toFixed(2)})`);
  buddy.update(1 / 60, 1);
  buddy.cheer(1);
  buddy.update(1 / 60, 1.2);
  assert.ok(buddy.busy, `${world}: a cheer jumps`);
  buddy.update(1 / 60, 3);
  assert.equal(buddy.busy, false, `${world}: and lands`);
  buddy.poke();
  buddy.update(1 / 60, 3.3);
  assert.ok(buddy.busy, `${world}: a poke does a trick`);
  buddy.update(1 / 60, 5);
  assert.equal(buddy.busy, false, `${world}: and ends it`);
  buddy.look(1, 1);
  buddy.update(1 / 60, 6);
  assert.equal(buddy.busy, false, `${world}: a look alone is no reason to jump`);
  for (let t = 6; t < 60; t += 0.1) buddy.update(0.1, t);
  buddy.look(1, 1);
  buddy.update(1 / 60, 60.1);
  assert.ok(buddy.busy, `${world}: left alone it dozes off, and starts when play goes on`);
  buddy.dispose();
}
const source = await readFile(new URL('../scenery.js', import.meta.url), 'utf8');
assert.ok(!/https?:/.test(source), 'the worlds load nothing');
console.log(`Scenery checks passed: eight worlds clear of the board, light creatures, released geometry (${report.join(', ')} triangles).`);
