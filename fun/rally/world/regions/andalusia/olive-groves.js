import * as THREE from 'three';
import { crownDimensions } from '../../flora/impostors.js';
import { hash, noise, OLIVE, ORCHARD } from '../../geology/surface.js';
import { orchards } from '../dressing.js';

const kinds = {
  [OLIVE]: { species: 'olive', spacing: 7.6, height: 4.5, tints: [0xc6cbb0, 0xb6bf9e, 0xd2d4bd] },
  [ORCHARD]: { species: 'olive', spacing: 6, height: 3.6, tints: [0xa9c07c, 0x9cb376] },
};
const reach = 170;

export function* oliveGroves(c, plants) {
  yield* orchards(c, plants, kinds, reach);
}

// Continue the same parcel-aligned rows down into the valley. Keep only a
// single camera-facing crown per tree, rooted in the rendered hill triangles.
// The survey stops at 330 m. Thin the last rows in patches before that limit.
export function* distantOlives(c, surfaces) {
  const { canopy } = c.skyline, tint = new THREE.Color(), roots = new Map(), cell = 14;
  const key = (i, j) => i * 65536 + j;
  const tree = (x, z, species, h, stretch, color, p) => {
    if (p.offset < reach + 0.6 || p.offset > 261 + 87 * noise(x / 46, z / 53, 147)) return;
    const id = key(Math.floor(x / cell), Math.floor(z / cell));
    if (!roots.has(id)) roots.set(id, []);
    roots.get(id).push({ x, z, species, h, stretch, color });
  };
  let n = 0;
  yield* orchards({ ...c, random: () => hash(n++, 0, 148) }, { tree }, kinds, 330);

  for (const { attributes, index } of surfaces) {
    yield;
    const pos = attributes.position.array, ids = index.array;
    for (let k = 0; k < ids.length; k += 3) {
      const a = ids[k] * 3, b = ids[k + 1] * 3, d = ids[k + 2] * 3;
      const ax = pos[a], az = pos[a + 2], bx = pos[b], bz = pos[b + 2], dx = pos[d], dz = pos[d + 2];
      const det = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
      if (Math.abs(det) < 1e-5) continue;
      const left = Math.floor(Math.min(ax, bx, dx) / cell), right = Math.floor(Math.max(ax, bx, dx) / cell);
      const top = Math.floor(Math.min(az, bz, dz) / cell), bottom = Math.floor(Math.max(az, bz, dz) / cell);
      for (let i = left; i <= right; i++) for (let j = top; j <= bottom; j++) {
        const bucket = roots.get(key(i, j));
        if (!bucket) continue;
        for (const root of bucket) {
          if (root.placed) continue;
          const { x, z, species, h, stretch, color } = root;
          const u = ((x - ax) * (dz - az) - (z - az) * (dx - ax)) / det;
          const v = ((z - az) * (bx - ax) - (x - ax) * (bz - az)) / det;
          if (u < 0 || v < 0 || u + v > 1) continue;
          root.placed = true;
          const y = pos[a + 1] * (1 - u - v) + pos[b + 1] * u + pos[d + 1] * v;
          if (y < c.route.land.lake + 2) continue;
          const variant = species + '-' + Math.floor(2 * hash(x, z, 149)), [w, height] = crownDimensions[variant];
          tint.setHex(color).multiplyScalar(0.94 + 0.34 * noise(x / 29, z / 33, 150));
          canopy('flora/' + variant, x, y - 0.05 * h, z, h, h * w / height * stretch, tint, false, true);
        }
      }
    }
  }
}
