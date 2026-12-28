import * as THREE from 'three';
import { models } from './models.js';
import { hash, noise, smooth } from '../../geology/surface.js';

// Slatted footway out through the two lines of chestnut paling at the
// Grèves d'en Bas. The twist follows the natural fall towards the beach.
const access = (left) => 2778 + (left - 5) * 0.26 + 2.45 * Math.sin((left - 5) * 0.081);

export function* dunes(c, set) {
  const { route } = c, fence = set.repeated('fence', 250);
  const ganivelles = [[2500, 2960, -1, 2.6], [2560, 2820, -1, 11], [2640, 2900, 1, 3.4]];
  for (const [from, to, side, off] of ganivelles)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + off + 0.6 * Math.sin(d / 23)), ({ a, b, x, y, z, along, slope, run, distance }) => {
      if (side < 0 && Math.abs(distance - access(off + 3)) < 2.5) return;
      c.knockable({ x, z, radius: 0.8, mass: 14 }, () => fence(x, y, z, along, { roll: slope, stretch: run / 3 }));
      c.fences.push({ a, b });
    });
  const deck = set.repeated('walkway', 250), sign = set.repeated('shorePost', 250);
  const post = c.at(2781.2, -6.9);
  sign(post.x, post.y, post.z, post.angle + 0.45);
  const station = (l) => {
    const d = access(l), p = c.at(d, -l);
    // Keep the duckboards above the high corner at the edge of the road.
    p.y = 0.13 + Math.max(p.y, c.at(d + 0.84, -l + 0.38).y, c.at(d - 0.84, -l - 0.38).y);
    return p;
  };
  let a = station(5.3);
  for (let i = 1; i <= 18; i++) {
    const b = station(5.3 + 2.85 * i);
    const dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz), dy = b.y - a.y;
    const x = (a.x + b.x) * 0.5, z = (a.z + b.z) * 0.5;
    deck(x, (a.y + b.y) * 0.5, z, Math.atan2(-dz, dx), {
      roll: Math.atan2(dy, run), stretch: Math.hypot(run, dy) / 3,
    });
    // Uprights stay vertical through every change of grade.
    const f = set.frame(a.x, a.y, a.z, 0);
    for (const side of [-0.95, 0.95]) {
      const along = (t, h) => [dx * t - dz / run * side, dy * t + h, dz * t + dx / run * side];
      f.rod('paintedWood', 0x88755e, along(0, -0.75), along(0, 0.89), 0.071, 0.066, 7, 210);
      if (i === 18) f.rod('paintedWood', 0x88755e, along(1, -0.75), along(1, 0.89), 0.071, 0.066, 7, 210);
      const rope = (t) => along(t, 0.79 - 0.66 * t * (1 - t));
      for (let k = 0; k < 4; k++) f.rod('paintedWood', 0xcab793, rope(k / 4), rope((k + 1) / 4), 0.026, 0.026, 4, 105);
    }
    c.reservations.push({ x, z, sx: 1.65, sz: 1.65 });
    a = b;
  }
  yield* foredunes(c);
}

// Wind lays sand unevenly against the paling, leaving blowouts and low gaps
// along the crest. Each bank is buried round its edges in the surveyed soil.
const ridges = [
  // Start, end, lateral centre, half width, height in metres.
  [2465, 2695, -9.8, 4, 0.94], [2700, 2810, -9.9, 3.85, 0.63], [2815, 2948, -9.7, 4, 0.74],
  [2510, 2775, -21.2, 6.7, 1.54], [2770, 2898, -21, 6.3, 0.97], [2550, 2736, -35.6, 8.5, 1.49],
  [2494, 2642, 11.6, 5.3, 1.13], [2644, 2892, 12.5, 5.6, 1.02], [2538, 2682, 25.8, 8.4, 1.48],
];

function* foredunes(c) {
  const blades = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  Object.assign(blades.userData, { range: 180, cellSize: 64, understory: true });
  blades.defines = { STAGE_COVER: '' };
  const grass = (x, y, z, angle, scale, tint) =>
    c.instance(models.marram[0].geometry, blades, x, y, z, scale, scale, scale, angle, tint);
  const pos = [], uv = [], colours = [], indices = [];
  const sand = new THREE.Color(0xc8b48d), roots = new THREE.Color(0x928557), tint = new THREE.Color();
  const straw = [0xe8c98c, 0xffe6c6, 0xe7eca2, 0xbed78e, 0xffefbb, 0xe6eac9];
  for (const [from, to, lateral, half, rise] of ridges) {
    const count = Math.ceil((to - from) / 1.68);
    for (let i = 0; i <= count; i++) {
      if (!(i % 24)) yield;
      const d = from + (to - from) * i / count;
      const deep = noise(d / 18, lateral, 54), width = half * (0.78 + 0.22 * deep);
      const axis = lateral + (noise(d / 9, lateral, 13) - 0.5) * half * 0.41;
      for (let j = -4; j <= 4; j++) {
        const s = j / 4, off = axis + s * width, { x, y, z } = c.at(d, off);
        const margin = smooth(0, 8, Math.min(d - from, to - d));
        const trail = off < 0 ? smooth(1.9, 5.5, Math.abs(d - access(-off))) : 1;
        const height = (1 - s * s) ** 1.6 * margin * trail * (rise * (0.38 + 0.86 * deep + 0.44 * noise(x / 4, z / 4, 76)) + 0.26) - 0.41;
        const density = smooth(0.28, 0.76, noise(x / 5, z / 5.4, 316));
        tint.copy(sand).lerp(roots, density * 0.87).multiplyScalar(0.76 + 0.29 * hash(i, j, from));
        const k = pos.length / 3;
        pos.push(x, y + height, z);
        uv.push(x * 0.39, z * 0.39);
        colours.push(tint.r * 11.76, tint.g * 13.51, tint.b * 17.5);
        if (i && j > -4) indices.push(k - 10, k - 9, k, k - 10, k, k - 1);
        if (height < 0.05 || hash(i, j, to) > density * 0.94) continue;
        const size = 0.72 + 0.72 * hash(i, j, 41), tone = straw[Math.floor(hash(i, j, 42) * straw.length)];
        grass(x, y + height - 0.04, z, -0.5 + hash(i, j, 43), size, tone);
        if (density > 0.57) grass(x + 0.39, y + height - 0.09, z + 0.31, 0.88, size * 0.83, 0xe7dda6);
        if (density > 0.82) grass(x - 0.31, y + height - 0.09, z + 0.4, -0.4, size * 0.67, 0xd7e585);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: c.texture('geology/sand-grit'), vertexColors: true }));
  mesh.receiveShadow = true;
  mesh.userData.road = true;
  c.root.add(mesh);
}
