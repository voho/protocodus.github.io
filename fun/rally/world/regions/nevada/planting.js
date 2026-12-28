import * as THREE from 'three';
import { hash, noise } from '../../geology/surface.js';
import { createPlanting, verges } from '../dressing.js';
import { models } from './models.js';

// Creosote and brittlebush stand far apart, each with the water of its own patch of sand.
export function* planting(c) {
  c.afterTerrain = () => washScrub(c);
  yield* verges(c, createPlanting(c), {
    drifts: [
      ['flora/seedhead', 0.42, 0.9, 0xeed3a0], ['flora/yarrow', 0.36, 0.8, 0xf3cf62], ['flora/seedhead', 0.34, 1, 0xe2c08c],
    ],
    bushes: 0, stones: 0.7, stone: 0xd98a62, scrub: 0.12, tints: [0xc9b98c, 0xb8a878],
  });
}

// Carry sparse scrub out into the basin and beyond the start and finish.
// Each root uses its actual triangle, with a second height test against the
// survey so even these small plants stay buried as the ground detail changes.
function* washScrub(c) {
  const { route } = c, { geometry } = models.scrub[0], tint = new THREE.Color(), near = {};
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  Object.assign(material.userData, { understory: true, cellSize: 176, range: 505 });
  material.defines = { STAGE_COVER: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.scrubReach = c.skylineRange;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 scrubReach;')
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float d = distance(cameraPosition.xz, instanceMatrix[3].xz);
        float end = .19 * max(1760., scrubReach.x);
        transformed *= 1. - smoothstep(.72 * end, end, d);`);
  };
  material.customProgramCacheKey = () => 'mojave-scrub';
  for (const { coarse } of c.groundGroups) {
    yield;
    const pos = coarse.geometry.attributes.position.array, ids = coarse.geometry.index.array;
    for (let k = 0; k < ids.length; k += 3) {
      const a = ids[k] * 3, b = ids[k + 1] * 3, e = ids[k + 2] * 3;
      const ax = pos[a], az = pos[a + 2], bx = pos[b] - ax, bz = pos[b + 2] - az;
      const ex = pos[e] - ax, ez = pos[e + 2] - az;
      const area = Math.abs(bx * ez - bz * ex) / 2;
      if (area < 0.1) continue;
      const ay = pos[a + 1], by = pos[b + 1] - ay, ey = pos[e + 1] - ay;
      if (Math.hypot(by * ez - ey * bz, ey * bx - by * ex) > 0.62 * area) continue;
      const i = ax + (bx + ex) / 3, j = az + (bz + ez) / 3;
      const count = Math.floor(area / 71 + hash(i, j, 251));
      for (let n = 0; n < count; n++) {
        let u = hash(i, j, 252 + 2 * n), v = hash(i, j, 253 + 2 * n);
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        const x = ax + bx * u + ex * v, z = az + bz * u + ez * v;
        const patch = 0.63 * noise(x / 47, z / 53, 254) + 0.37 * noise(x / 13, z / 19, 255);
        if (1.45 * patch - 0.27 < hash(x, z, 256)) continue;
        route.projectInto(x, z, undefined, near);
        if (near.offset < 24 + 31 * hash(x, z, 261) || near.offset > 245 + 53 * patch || !c.free(x, z, 0.75)) continue;
        const y = ay + by * u + ey * v;
        if (Math.abs(y - route.heightAt(x, z, near.distance)) > 0.32) continue;
        const scale = 0.6 + 0.42 * patch + 0.57 * hash(x, z, 257);
        const silver = hash(x, z, 258) > 0.57;
        tint.setRGB(1.34, silver ? 1.33 : 1.08, silver ? 1.31 : 0.71).multiplyScalar(0.93 + 0.45 * hash(x, z, 259));
        c.instance(geometry, material, x, y - 0.16 * scale, z, scale * 1.14, scale, scale, hash(x, z, 260) * 6.28, tint);
      }
    }
  }
}
