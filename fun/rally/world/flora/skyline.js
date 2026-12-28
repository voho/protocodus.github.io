import * as THREE from 'three';
import { hash, smooth } from '../geology/surface.js';
import { crownDimensions } from './impostors.js';
import { speciesNames } from './trees.js';

// Draw the wood on the *rendered* mountainside. Sampling raw survey
// heights here can put a stand several metres into the air over the long
// triangles of a valley wall. Each jittered root belongs to one triangle.
export function* plantSkyline(ctx) {
  const { route, skyline, groundGroups, root } = ctx;
  if (!skyline) return;
  const { canopy, mix, start } = skyline, { land } = route;
  const spacing = 11, reach = 2220, tint = new THREE.Color(), p = {}, bounds = route.bounds;
  const surfaces = groundGroups.map(({ coarse }) => coarse.geometry);
  for (const mesh of root.children) if (mesh.userData.relief) surfaces.push(mesh.geometry);
  for (const geometry of surfaces) {
    yield;
    const positions = geometry.attributes.position.array, indices = geometry.index.array;
    for (let k = 0; k < indices.length; k += 3) {
      const a = indices[k] * 3, b = indices[k + 1] * 3, c = indices[k + 2] * 3;
      const ax = positions[a], az = positions[a + 2], bx = positions[b], bz = positions[b + 2];
      const cx = positions[c], cz = positions[c + 2];
      if (Math.min(ax, bx, cx) > bounds.maxX + reach || Math.max(ax, bx, cx) < bounds.minX - reach ||
          Math.min(az, bz, cz) > bounds.maxZ + reach || Math.max(az, bz, cz) < bounds.minZ - reach) continue;
      const dx = bx - ax, dz = bz - az, ex = cx - ax, ez = cz - az;
      const det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-5) continue;
      const i0 = Math.floor(Math.min(ax, bx, cx) / spacing), i1 = Math.floor(Math.max(ax, bx, cx) / spacing);
      const j0 = Math.floor(Math.min(az, bz, cz) / spacing), j1 = Math.floor(Math.max(az, bz, cz) / spacing);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const x = (i + hash(i, j, 431)) * spacing, z = (j + hash(i, j, 432)) * spacing;
        const u = ((x - ax) * ez - (z - az) * ex) / det;
        if (u < 0 || u > 1) continue;
        const v = ((z - az) * dx - (x - ax) * dz) / det;
        if (v < 0 || u + v > 1) continue;
        const cover = land.woodland(x, z);
        if (cover < .035 && !(land.surveyed?.(x, z) && land.trees(x, z) > .24)) continue;
        const y = positions[a + 1] * (1 - u - v) + positions[b + 1] * u + positions[c + 1] * v;
        if (y < land.lake + 2) continue;
        route.projectInto(x, z, undefined, p);
        if (p.offset < start || p.offset >= reach) continue;
        const remote = smooth(390, 1640, p.offset);
        // Keep individual clumps as their distance increases. Do not simply
        // spread single, equally tall trees over the whole hillside.
        let density = smooth(.06, .82, cover);
        if (p.offset < 365 && land.surveyed?.(x, z)) {
          const local = land.habitat(route.character(p.distance), p.lateral, x, z).cover;
          density = local + (density - local) * smooth(start, 365, p.offset);
        }
        const survival = (1 - .52 * remote) * (1 - smooth(1730, reach, p.offset));
        if (hash(i, j, 433) >= density * survival || (p.offset < 360 && !ctx.free(x, z, 2))) continue;
        const kinds = typeof mix === 'function' ? mix(p, x, z) : mix;
        let pick = hash(i, j, 434), n = 0;
        while (n < kinds.length - 1 && pick > kinds[n][1]) pick -= kinds[n++][1];
        const [species, , height] = kinds[n];
        const name = species + '-' + Math.floor(hash(i, j, 435) * (speciesNames.includes(species) ? 3 : 2));
        const [w, h] = crownDimensions[name];
        const size = height * (.78 + .55 * hash(i, j, 436) + .09 * density);
        tint.setHex(0xc9d2b2).multiplyScalar(.73 + .33 * hash(i, j, 437));
        canopy('flora/' + name, x, y - .093 * size, z, size, size * w / h * (1 + .26 * remote), tint, false, true);
      }
    }
  }
  if (skyline.orchards) yield* skyline.orchards(surfaces);
  ctx.skyline = null;
}
