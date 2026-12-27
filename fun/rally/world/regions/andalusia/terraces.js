import { hash, OLIVE, YARD } from '../../geology/surface.js';

// Retaining walls on the contour, with gaps for paths down through the olives.
// [from, to, lateral at each end, exposed height]
const banks = [
  [58, 168, -27, -20, 1.13], [234, 386, -35, -24, 1.04],
  [663, 746, -20, -23, 1.15], [690, 812, -39, -35, 1.34], [762, 845, -24, -18, 1.03],
  [1048, 1186, -32, -19, 1.1], [1213, 1253, -18, -20, 0.92], [1274, 1356, -20, -35, 0.96],
  [1832, 1928, -38, -26, 1.14], [1950, 2047, -21, -19, 1.06], [2254, 2396, 26, 20, 1.13],
  [2628, 2720, -63, -51, 0.82], [2763, 2840, 46, 73, 1.17],
  [3021, 3098, -38, -21, 1.23], [3059, 3108, -23, -17, 1.02],
  [3447, 3532, 23, 28, 1.18], [3647, 3734, 26, 22, 1.37],
  [3933, 4034, 18, 24, 1.14], [4154, 4208, 26, 30, 1.29],
  [4231, 4314, 31, 24, 1.03], [4346, 4428, 25, 18, 1.34], [4478, 4563, 18, 34, 1.15],
  [4691, 4760, 32, 21, 1.04], [4779, 4872, 23, 27, 1.1],
];

// Build to the ground at both ends of each stretch. Wall and coping share
// vertices around the contour, even where a bend makes the inside very short.
export function* terraces(c, set) {
  for (const [from, to, start, end, high] of banks) {
    const pieces = Math.ceil((to - from) / 2.3);
    let last;
    for (let i = 0; i <= pieces; i++) {
      const t = i / pieces, d = from + (to - from) * t;
      const offset = start + (end - start) * t + 0.73 * Math.sin(d / 11);
      const { x, y, z, angle } = c.at(d, offset);
      if (c.route.project(x, z).offset < 16 || !c.free(x, z, 0.62)) {
        last = null;
        continue;
      }
      const top = y + high * (0.83 + 0.17 * hash(from, i, 11) + 0.16 * Math.sin(d / 4.7));
      const dx = Math.cos(angle) * 0.31, dz = -Math.sin(angle) * 0.31;
      const point = (side, h) => [x + side * dx, h, z + side * dz];
      const section = {
        x, z, left: point(-1, top), right: point(1, top),
        footL: point(-1.3, y - 0.64), footR: point(1.3, y - 0.64),
        capL: point(-1.15, top + 0.105), capR: point(1.15, top + 0.105),
      };
      if (last) {
        const run = Math.hypot(x - last.x, z - last.z);
        if (run > 0.45 && run < 4.4) {
          const f = set.frame(x, 0, z, 0, 620);
          const quad = (finish, tint, a, b, p, q, scale) =>
            f.quad(finish, tint, ...[a, b, p, q].map(([u, h, v]) => [u - x, h, v - z]), run / 2.55, scale);
          quad('rubble', 0xddd0b5, last.footL, section.footL, section.left, last.left, 0.64);
          quad('rubble', 0xd1c4aa, section.footR, last.footR, last.right, section.right, 0.64);
          quad('stone', 0xf3e7d0, last.left, section.left, section.capL, last.capL, 0.08);
          quad('stone', 0xeddcc4, section.right, last.right, last.capR, section.capR, 0.08);
          quad('stone', 0xe7d8bd, last.capL, section.capL, section.capR, last.capR, 0.29);
        }
      }
      last = section;
    }
    yield;
  }
}

// Small patches of evergreen oak and wild olive interrupt the dry open
// slopes. Irregular clumps leave sightlines to the reservoir and the castle.
const groves = [
  [115, -24, 7], [266, 44, 8], [477, -40, 6], [586, 28, 6], [735, -76, 10],
  [929, 52, 7], [1036, 24, 4], [1138, -45, 9], [1183, 68, 11], [1380, -22, 8],
  [1515, 58, 11], [1672, -35, 8], [1750, 51, 5], [1815, -63, 12], [1988, 68, 8],
  [2156, 46, 5], [2220, 29, 6], [2433, 69, 8], [2540, -51, 9], [2622, 34, 6],
  [2692, -56, 9], [2792, 42, 8], [2820, -23, 6], [2870, 83, 11], [2974, -52, 13],
  [3060, -33, 7], [3102, -22, 4], [3203, 45, 6], [3447, 33, 4], [3566, 34, 9],
  [3634, -62, 15], [3746, 27, 5], [3819, -38, 11], [3894, 69, 12],
  [4022, -47, 7], [4094, -35, 8], [4291, 24, 6], [4322, -62, 12], [4404, 23, 5],
  [4514, -31, 8], [4544, 27, 7], [4660, 38, 6], [4745, -53, 14], [4818, 29, 11],
];

export function* hillFarms(c, { tree }) {
  for (const [d, offset, count] of groves) {
    const centre = c.at(d, offset);
    for (let i = 0; i < count; i++) {
      const a = i * 2.4, r = (2.9 + hash(d, i, 51) * 2.7) * Math.sqrt(i);
      const x = centre.x + Math.cos(a) * r, z = centre.z + Math.sin(a) * r;
      const p = c.route.project(x, z);
      if (p.offset < 16 || !c.free(x, z, 1.2) || c.route.land.trees(x, z) > 0.32) continue;
      const { kind } = c.route.fieldAt(x, z, p.distance);
      if (kind === YARD || kind === OLIVE) continue;
      const k = hash(d, i, 52), size = 0.78 + 0.45 * hash(d, i, 53);
      if (k < 0.36) tree(x, z, 'olive', 3.8 * size, 1.18, 0xb9be8c, p);
      else tree(x, z, 'holm', 6.7 * size, 0.94 + k * 0.14, k < 0.74 ? 0x97a570 : 0xb5b579, p);
    }
    yield;
  }
  // Private gardens and the old path up through the white village.
  for (const [x, z, h] of [
    [-920, -353, 6.3], [-915, -345, 10.1], [-916, -341, 8.3], [-925, -333, 4.2],
    [-931, -316, 5.1], [-927, -308, 6.3], [-915, -295, 6.2],
    [-904, -366, 9.5], [-903, -360, 12.4], [-909, -353, 5.5], [-896, -349, 5.6],
    [-891, -369, 6.2], [-890, -365, 4.2], [-887, -319, 11.6], [-885, -315, 9.4],
    [-882, -310, 5.9], [-874, -325, 6.2], [-857, -379, 9.1], [-855, -375, 11.8],
    [-845, -343, 5.3], [-841, -344, 6.7], [-836, -347, 5.6],
  ]) {
    const p = c.route.project(x, z);
    if (p.offset > 15 && c.free(x, z, 1.3))
      tree(x, z, h > 8 ? 'cypress' : h > 5.8 ? 'holm' : 'olive', h, 0.97, 0xb1bc91, p);
  }
  // Pairs of upright cypresses mark entrances and the ends of the terraces.
  for (const [d, offset] of [[612, 17], [662, 21], [1235, -21], [1282, -23], [3110, -31], [3208, 17], [3282, 19], [3417, 21], [4425, 21], [4474, 24], [4685, 19], [4714, 16]]) {
    for (const i of [0, 1]) {
      const { x, z } = c.at(d + 4.2 * i, offset + 1.6 * i * Math.sign(offset)), p = c.route.project(x, z);
      if (p.offset < 15 || !c.free(x, z, 0.8)) continue;
      tree(x, z, 'cypress', (10.6 + hash(d, i, 57) * 3.2) * (1 - 0.18 * i), 0.92, 0xa2ad7f, p);
    }
  }
}
