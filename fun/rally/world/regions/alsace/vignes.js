import { hash, noise, VINE } from '../../geology/surface.js';

// Two high uprights: a traveller could rest a load on the lintel without
// having to put it on the ground. Each bench sits between two shade trees.
const benches = [[672, 1], [2588, -1]];

// Distance, side, setback from the paving, relative height and stepped access.
const terraces = [
  [1060, 1086, 1, 1.94, 0.76], [1092, 1108, 1, 1.85, 0.7],
  [1522, 1588, -1, 2.8, 1.08, 1553], [1596, 1640, -1, 3.5, 0.96],
  [1830, 1894, -1, 3.6, 1.23, 1862], [1908, 1952, -1, 3.1, 0.95],
  [2312, 2374, 1, 3.2, 0.88], [2480, 2558, -1, 2.7, 1.18, 2512],
  [3274, 3388, -1, 2.6, 1.27, 3344], [3452, 3498, 1, 3.5, 0.82],
  [3576, 3642, -1, 4.3, 0.87], [3884, 3956, -1, 2.8, 1.24, 3934],
];

// Alternating intact faces and fallen blocks of pink Vosges sandstone.
function sandstone(c) {
  for (const [from, to, setback] of [[168, 205, 6.8], [222, 279, 8.1], [360, 405, 6.4], [582, 622, 9.5]]) {
    for (let d = from; d < to; d += 3.2 + hash(d, 11) * 3.8) {
      const road = c.route.sample(d), rim = road.width / 2;
      const offset = rim + setback + 2.1 * hash(d, 1), { x, z, angle } = c.at(d, offset);
      const h = 0.97 + 1.55 * hash(d, 2), depth = 1.8 + 1.2 * hash(d, 3);
      if (!c.free(x, z, 1.6)) continue;
      const at = c.at(d, offset - 0.7 * depth);
      const turn = angle + Math.PI / 2 + 0.31 * (hash(d, 4) - 0.5);
      const shade = hash(d, 5) > 0.45 ? 0xc18a6b : 0xb38a73;
      c.instance(c.geos.sculptedBoulderA, c.mats.stone, x, at.y - 0.27 * h, z, 2.25 + 2.53 * hash(d, 8), h, depth, turn, shade, 0.12, -0.07);
      if (hash(d, 6) > 0.28) {
        const cap = c.at(d + 0.16, offset + 1.54);
        c.instance(c.geos.sculptedBoulderB, c.mats.stone, cap.x, at.y + 0.64 * h, cap.z, 3.1, 0.85 * h, depth, turn + Math.PI, 0xc49984, -0.16, 0.1);
      }
      c.reservations.push({ x, z, sx: depth, sz: depth });
      const p = c.route.project(x, z);
      if (p.offset > p.width / 2 + depth + 1.4) c.route.obstacles.push({ x, z, radius: depth * 0.83 });
    }
  }
}

// The old wooden wine press occupies the broad shelf at the hairpin.
// At the back of the yard a retaining wall steps down towards the trees.
function* pressYard(c, set) {
  const centre = c.at(1162, -8.67);
  set.place('pressoir', centre.x, centre.z, centre.angle + 0.84, { y: centre.y + 0.03, eaves: 0.1 });
  yield* set.along(1140, 1169, 3.2, () => -13.1, ({ x, y, z, along, run, distance, i }) => {
    const f = set.frame(x, y, z, along, 360);
    const h = Math.min(1.95, 1.02 + (1169 - distance) * 0.051);
    f.box('rubble', 0xe9c5ac, 0, h - 1.76, 0, run + 0.17, 3.52, 0.79);
    f.box('stone', 0xf3c2a3, 0, h + 0.075, 0, run + 0.15, 0.17, 0.95);
    f.reserve(0, 0, run / 2, 0.43, true);
    if (i % 3 === 1) {
      f.box('stone', 0xe8c0a3, 0, h - 1.71, 0.35, 0.63, 3.51, 0.61);
      f.box('stone', 0xf3c2a3, 0, h + 0.09, 0.32, 0.74, 0.19, 0.78);
    } else if (hash(i, 3) > 0.3) {
      const w = 0.98 + hash(i, 4) * 0.49;
      f.quad('ivy', 0xe6eac9, [-w, -0.91, 0.48], [w, -0.91, 0.48], [w, h + 0.09, 0.51], [-w, h + 0.09, 0.51], 1, 1, 162);
    }
  });
  const put = set.repeated('tonneau', 168);
  for (const [d, offset] of [[1158.6, -8.7], [1159, -7.9], [1164.4, -7.3], [1165, -8.1]]) {
    const { x, y, z, angle } = c.at(d, offset);
    c.knockable({ x, z, mass: 61, radius: 0.36 }, () => put(x, y + 0.03, z, angle, { scale: 1.11 }));
    c.shade(x, z, 0.47, 0.55);
  }
}

export function* vineyards(c, set, models) {
  sandstone(c);
  yield* pressYard(c, set);
  for (const [d, side] of benches) {
    set.beside('reposoir', d, side, 2.9, {
      turn: side * 0.21, cutBank: true,
      plan: [[0, 0, 1.35, 0.25], [-2.15, 0, 0.23, 0.23], [2.15, 0, 0.23, 0.23]],
    });
  }
  // An old wheel and pole by the first vines above Hunawihr.
  const site = c.at(2888, -8.8), mast = set.frame(site.x, site.y, site.z, site.angle);
  mast.rod('boards', 0x81624c, [0, -0.6, 0], [0, 7.5, 0], 0.19, 0.115);
  mast.at(0, 7.62, 0).model(models.nest);
  mast.reserve(0, 0, 0.44, 0.44, true);
  yield;

  const near = set.repeated('terrace', 90), far = set.repeated('terraceFar', 460);
  for (const [from, to, side, setback, rise, steps] of terraces) {
    const lateral = (d) => side * (c.route.sample(d).width / 2 + setback + 0.36 * Math.sin(d / 19));
    yield* set.along(from, to, 4, lateral, ({ x, y, z, along, slope, run, distance }) => {
      if (c.route.brook.crossings.some(d => Math.abs(distance - d) < 4.1)) return;
      const turn = side > 0 ? along + Math.PI : along, roll = -side * slope;
      const f = set.frame(x, y, z, turn, 320), scale = rise * (0.95 + 0.09 * hash(distance, 1));
      if (steps !== undefined && Math.abs(distance - steps) < 2) {
        for (let j = 0; j < 5; j++) {
          const h = scale * (j + 1) * 0.151;
          f.box('stone', 0xf1bc98, 0, (h - 0.62) / 2, 0.08 - j * 0.42, 2.4, h + 0.62, 0.48);
        }
        f.reserve(0, -0.7, 1.25, 1.2);
        stairCheeks(f, scale);
        return;
      }
      const stretch = run / Math.cos(slope) / (4 * scale);
      const tint = hash(from, 3) < 0.56 ? 0xe7efef : 0xc8d4da;
      near(x, y - 0.08, z, turn, { roll, scale, stretch, tint });
      far(x, y - 0.08, z, turn, { roll, scale, stretch, tint });
      if (hash(distance, 13) < 0.28) {
        const u = hash(distance, 21) * 1.8 - 0.9, w = 0.6 + hash(distance, 6) * 0.65;
        const top = 1.07 * scale + u * Math.tan(roll);
        f.quad('ivy', 0xe6eac9, [u - w, -0.25, 0.49], [u + w, -0.25, 0.49], [u + w, top, 0.46], [u - w, top, 0.46], 1, 1, 152);
      }
      f.reserve(0, 0, run * 0.5, 0.47, true);
    });
  }
  const roses = set.repeated('rosier', 126, true);
  for (const [from, to, side] of [[1550, 1612, 1], [1826, 1900, 1], [2116, 2180, -1], [2405, 2476, 1],
    [2724, 2788, -1], [3312, 3360, 1], [3530, 3566, -1], [3894, 3956, 1], [4196, 4274, -1]]) {
    for (let d = from; d < to; d += 5.2 + hash(d, 17) * 2.5) {
      const { x, y, z } = c.at(d, side * (c.route.sample(d).width / 2 + 2.33 + 0.46 * hash(d, 18)));
      if (c.route.fieldAt(x, z, d).kind !== VINE || !c.free(x, z, 0.48)) continue;
      roses(x, y - 0.09, z, d, { scale: 0.77 + hash(d, 19) * 0.44, tint: hash(d, 20) < 0.45 ? 0xffe6f4 : 0xffb193 });
    }
  }
}

function stairCheeks(f, scale) {
  for (const s of [-1, 1]) {
    f.box('rubble', 0xf4c1a8, s * 1.61, scale * 0.21, -0.5, 0.86, scale * 1.48, 1.65);
    f.box('stone', 0xf5caaa, s * 1.61, scale * 0.96, -0.5, 0.92, 0.13, 1.71);
    f.reserve(s * 1.61, -0.5, 0.43, 0.8, true);
  }
}

// Below the forest the rock is colonised in pockets, with hazels
// following the small gullies and taller trees further up the bank.
export function* bank(c, { tree, card }) {
  for (let d = 1143; d < 1175; d += 2.8) {
    for (let j = 0; j < 5; j++) {
      const offset = -15.7 - 3.7 * j - 1.9 * hash(d, j, 14);
      const { x, y, z } = c.at(d + hash(d, j, 15) * 2.6, offset);
      if (!c.free(x, z, 0.85)) continue;
      const n = hash(d, j, 137);
      if (n > 0.71) {
        const h = n > 0.88 ? 7.9 + 1.14 * j : 2.4 + j * 0.49;
        tree(x, z, h > 5 ? 'oak' : 'hazel', h, 1, 0xb9c381, c.route.project(x, z));
      } else {
        const h = 0.99 + n;
        card(n > 0.38 ? 'scrub1' : 'scrub0', x, y - 0.13, z, h, h * 1.59, 0xb2c38a);
      }
    }
  }
  yield;
  for (let d = 521; d < 774; d += 3.4) {
    for (let i = 0; i < 7; i++) {
      const along = d + hash(d, i, 33) * 3.1, offset = 16.9 + (i + hash(d, i, 37)) * 4.1;
      const { x, y, z, angle } = c.at(along, offset);
      if (!c.free(x, z, 0.71)) continue;
      const patch = noise(x / 14, z / 16, 338), roll = hash(d, i, 58);
      if (patch > 0.62 && roll > 0.57) {
        const h = 2.4 + (patch - 0.61) * 8 + 0.27 * i;
        tree(x, z, roll > 0.87 ? 'beech' : 'hazel', roll > 0.87 ? h * 1.87 : h, 1.12, 0xbacc90, c.route.project(x, z));
      } else if (patch > 0.36 && roll > 0.22) {
        const h = 0.88 + patch * 1.7;
        card(roll > 0.65 ? 'scrub0' : 'scrub1', x, y - 0.21, z, h, h * 1.7, roll > 0.44 ? 0xabc38b : 0xb9c397);
      } else if (patch < 0.28 && roll > 0.67 && i < 5) {
        const s = 1.38 + roll * 1.18;
        c.instance(i % 2 ? c.geos.sculptedBoulderA : c.geos.sculptedBoulderB, c.mats.stone, x, y - 0.66 * s, z,
          s * 1.78, s * 0.92, s, angle + Math.PI / 2 + patch, 0x9e785f, 0.28);
      }
    }
    if (Math.floor(d) % 4 === 0) yield;
  }
}

export function shadeTrees(c, { tree }) {
  for (const [d, side] of benches) {
    for (const offset of [-4.3, 4.3]) {
      const { x, z } = c.at(d + offset, side * 7.25);
      tree(x, z, 'beech', 9.4 + 0.23 * offset, 1.07, 0xc2cb8d, c.route.project(x, z));
      c.reservations.push({ x, z, sx: 0.83, sz: 0.83 });
    }
  }
  for (let d = 532; d < 774; d += 6.7) {
    const { x, z } = c.at(d, 11 + 12 * hash(d, 44));
    if (!c.free(x, z, 1.7) || hash(d, 48) < 0.23) continue;
    const kind = hash(d, 52) < 0.31 ? 'oak' : 'hazel';
    tree(x, z, kind, kind === 'oak' ? 5.8 + 2.9 * hash(d, 57) : 1.9 + 1.1 * hash(d, 60), 1.13, 0xc6ce94, c.route.project(x, z));
  }
  // Solitary trees mark the junctions between terraces and breaks in the vines.
  for (const [d, lateral, kind, height] of [
    [1542, -11.2, 'oak', 8], [1686, 10.2, 'beech', 7.1], [2103, -9.1, 'oak', 11.2],
    [2261, 8.6, 'beech', 6.3], [2540, -12.6, 'oak', 6.8], [2852, -11.6, 'beech', 10],
    [3328, 11.4, 'oak', 8.3], [3466, -17.8, 'beech', 7.5], [3697, -9.7, 'oak', 10.2],
    [3818, 15.2, 'beech', 6.2], [4100, -10.2, 'oak', 8.1], [4214, 10.3, 'beech', 7.9],
  ]) {
    const { x, z } = c.at(d, lateral);
    if (!c.free(x, z, 1.8)) continue;
    tree(x, z, kind, height, 1, 0xb5c386, c.route.project(x, z));
    c.reservations.push({ x, z, sx: 1.2, sz: 1.2 });
  }
}
