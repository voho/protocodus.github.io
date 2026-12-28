import { hash } from '../../geology/surface.js';

// A leafy pergola over the cart arches. Its lintel stays level with the
// string course, while the feet of the posts follow the sloping yard.
export function pergola(house, side) {
  const f = house.at(side * 2.26, 0, 5, 0, 245), chestnut = 0x91694a;
  for (const x of [-4.56, 0, 4.56]) {
    const h = Math.min(0.52, f.ground(x, 3.28) + 0.28);
    f.box('stone', 0xebc99e, x, h - 0.68, 3.28, 0.41, 1.36, 0.41);
    f.box('boards', chestnut, x, (3 + h) * 0.5, 3.28, 0.19, 3.05 - h, 0.19);
    f.rod('boards', chestnut, [x, 2.19, 3.28], [x, 2.92, 2.55], 0.093, 0.093, 4);
    f.reserve(x, 3.28, 0.18, 0.18, true);
    if (x !== 0) {
      f.rod('boards', 0x785638, [x + 0.21, h - 0.49, 3.32], [x + 0.13, 1.8, 3.44], 0.057, 0.043, 6);
      f.quad('ivy', 0xc7d982, [x - 1.57, h - 0.36, 3.48], [x + 1.57, h - 0.36, 3.48],
        [x + 1.36, 3.27, 3.56], [x - 1.36, 3.27, 3.56]);
    }
  }
  f.box('boards', chestnut, 0, 2.97, 3.28, 9.84, 0.18, 0.21);
  f.box('boards', chestnut, 0, 2.97, 0.08, 9.84, 0.18, 0.21);
  for (let i = -6; i <= 6; i++)
    f.box('boards', chestnut, i * 0.8, 3.12, 1.91, 0.091, 0.13, 3.86);
  for (let i = -3; i <= 3; i++) {
    const x = i * 1.34, a = x - 1.9, b = x + 1.9, h = 3.15 + hash(i, 2) * 0.24;
    f.quad('ivy', 0xe7eea2, [a, h, 0.04], [b, h, 0.04], [b - 0.28, h + 0.18, 3.61], [a + 0.28, h + 0.18, 3.61]);
    f.quad('ivy', 0xd8db9b, [a, h + 0.18, 3.5], [b, h + 0.18, 3.5], [b - 0.2, 2.58, 3.69], [a + 0.2, 2.58, 3.69]);
  }
}

// Low walls on the brow of the hill. Leave the openings for carts, the
// stepped chapel doors and the entrance from the road to the well.
export function* courtyards(c, set) {
  for (const [from, to, lateral, h] of [
    [22, 38, 9.8, 0.77], [50, 59, 9.4, 0.81], [66, 76, 8.6, 0.68],
    [74, 87, -7.5, 0.69], [98, 117, -8.1, 0.77],
    [490, 512, 8.5, 0.98], [513, 546, -11.8, 0.87], [568, 578, 8.4, 0.87],
    [4388, 4407, -7.8, 0.91], [4454, 4472, -8.4, 0.93], [4498, 4518, -8.7, 0.94],
    [4535, 4553, -7.4, 0.76], [4556, 4571, 7.61, 0.85], [4577, 4589, 7.66, 0.74],
  ]) {
    yield* set.along(from, to, 3, () => lateral, ({ x, y, z, along, run, i, distance }) => {
      const f = set.frame(x, y, z, along, 380);
      f.box('rubble', 0xe4c9a9, 0, h - 0.94, 0, run + 0.054, 1.88, 0.44);
      f.box('stone', 0xcf8862, 0, h + 0.065, 0, run + 0.036, 0.13, 0.56);
      if (i % 3 === 0 || to - distance < 3) {
        const u = (to - distance < 3 ? 1 : -1) * (run / 2 - 0.14);
        f.box('stone', 0xd49b73, u, h - 0.71, 0, 0.55, 2, 0.56);
        f.box('stone', 0xf0cdac, u, h + 0.31, 0, 0.64, 0.12, 0.64);
      }
      f.reserve(0, 0, run / 2, 0.28, true);
    });
  }

  const jar = set.repeated('orcio', 172);
  for (const [d, lateral, scale] of [
    [38.14, 12, 0.91], [64, 11.6, 0.95], [66, 11.9, 0.68],
    [489.67, 6.1, 0.86], [514.04, 9.55, 1.14], [513.83, 8.48, 0.77], [546.4, -10.93, 1.05], [569, 8.42, 0.82],
    [4519, -7.1, 0.98], [4537, 6.54, 0.9], [4579, 9.31, 0.82], [4592, 9.03, 1.07],
  ]) {
    const { x, y, z, angle } = c.at(d, lateral);
    if (!c.free(x, z, 0.23)) continue;
    c.knockable({ x, z, radius: 0.44 * scale, mass: 61 }, () =>
      jar(x, y - 0.04, z, angle + 1.05, { scale, tint: 0xffefdc }));
    c.shade(x, z, 0.53, 0.45);
  }
}

// Each village has its own outline against the sky. A stand of stone pines
// shades the farms, olives face the old chapel and cypresses bracket the tower.
export function gardens(c, { tree, card }) {
  for (const [kind, locations] of [
    ['stonePine', [[44, 21, 14], [81, -20.5, 13.7], [503, 14.6, 11.7], [521, -17.9, 14.2],
      [4438, -23.8, 13.6], [4516, -16.8, 13.7], [4559, -17.5, 13.1], [4613, 21, 12.6]]],
    ['cypress', [[30, 30, 12.4], [34, 30, 11.5], [73, 12.3, 10.1], [77, 12.2, 13.7],
      [86, -9.61, 10.4], [100.6, -11.5, 12.8], [105, -11.6, 10.2], [132, -20, 10.4],
      [496, -18.3, 11.2], [499, -18.8, 10.6], [532, -15.7, 10.9], [537, -16.2, 12.8],
      [572.6, 21.7, 10.6], [579, 23.8, 13.5], [624, 24.7, 12.4],
      [4401, -11.8, 11.1], [4412, 14.7, 10.3], [4455, -12.3, 12.8], [4460, -13.1, 11.9],
      [4479, 18.6, 13.6], [4482, 18.7, 12.6], [4510, 14.6, 13.4], [4514, 14.6, 11.8],
      [4534, -12, 10.3], [4543, 10.2, 11.1], [4560, 10.7, 13.2], [4564, 11.3, 11.7],
      [4591, -15.9, 11.8], [4594, -16.4, 10.5]]],
    ['olive', [[54, 11, 4.6], [68, -14.4, 4.2], [110, -13.2, 4.7], [134, -13.8, 4.5],
      [519, -13.7, 4.2], [542, -14.1, 4.7], [574, 12.1, 4.3], [4431, 12.4, 4.7],
      [4507, -12.7, 4.2], [4542, -10.7, 4.7], [4584, 13.6, 4.7]]],
  ]) for (const [d, offset, h] of locations) {
    const { x, z } = c.at(d, offset), p = c.route.project(x, z);
    if (p.offset < p.width / 2 + 3.3 || !c.free(x, z, 0.62)) continue;
    tree(x, z, kind, h, 0.92 + 0.2 * hash(x, z, 35), kind === 'olive' ? 0xc5cda9 : 0xb3bf8b, p);
    c.reservations.push({ x, z, sx: 0.86, sz: 0.86 });
  }

  for (const [from, to, offset] of [[58, 78, 8.1], [96, 122, -9.4], [495, 511, 9.2], [520, 545, -13.9],
    [599, 624, 8.1], [4466, 4485, 11.3], [4502, 4518, -10.1], [4540, 4560, -9.1], [4558, 4567, 9.5]]) {
    for (let d = from; d < to; d += 0.83 + 0.76 * hash(d, 18)) {
      const { x, y, z } = c.at(d, offset + 2.3 * (hash(d, 8) - 0.5));
      const h = 0.64 + 0.96 * hash(d, 37);
      card(hash(d, 26) > 0.44 ? 'scrub1' : 'scrub0', x, y - 0.15, z, h, 1.56 * h, 0xbdc084);
    }
  }
}
