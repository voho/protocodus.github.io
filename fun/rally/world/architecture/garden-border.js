import { hash } from '../geology/surface.js';

const uv = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const flowers = [
  [0xb6506a, 0xe18499, 0x923b55],
  [0xe5c493, 0xf4e2c0, 0xd1a77c],
  [0xb46d9c, 0xd19cbb, 0x935679],
  [0xb85c55, 0xde8977, 0x9d453d],
];

function bloom(f, r, palette) {
  // The throat sits behind the scalloped corolla. Each lobe curls toward
  // the light, and the column of pollen projects in front of the petals.
  const point = (a, rad, depth) => [
    rad * Math.cos(a),
    rad * Math.sin(a) * 0.89 + depth * 0.33,
    depth - rad * Math.sin(a) * 0.32,
  ];
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    f.surface(
      'plain',
      palette[i % 3],
      [
        [0, 0, 0],
        point(a - 0.67, r * 0.77, r * 0.44),
        point(a - 0.22, r, r * 0.57),
        point(a + 0.28, r * 1.02, r * 0.54),
      ],
      uv,
    );
    f.surface(
      'plain',
      palette[i % 3],
      [[0, 0, 0], point(a + 0.28, r * 1.02, r * 0.54), point(a + 0.67, r * 0.77, r * 0.44)],
      uv,
    );
  }
  f.rod('plain', 0xdab76b, [0, 0, 0], [0, r * 0.26, r * 0.68], r * 0.12, r * 0.085, 5);
}

function stem(f, height, seed) {
  const palette = flowers[seed % flowers.length];
  const lean = (hash(seed, 2) - 0.5) * 0.15;
  f.rod('plain', 0x5d7147, [0, 0, 0], [lean * 0.5, height * 0.57, 0], 0.016, 0.01, 5);
  f.rod('plain', 0x73855c, [lean * 0.5, height * 0.57, 0], [lean, height, 0.035], 0.011, 0.0045, 5);
  for (let i = 0; i < 6; i++) {
    const t = 0.11 + i * 0.112;
    const leaf = f.at(lean * t, height * t, 0, seed + i * 2.38);
    const span = (0.23 - 0.12 * t) * (0.7 + hash(i, seed) * 0.5);
    leaf.surface(
      'plain',
      i % 2 ? 0x597441 : 0x6a814b,
      [
        [0, 0, 0],
        [-span * 0.5, 0.01, span * 0.32],
        [-span * 0.4, -0.02, span * 0.66],
        [0, -0.04, span],
      ],
      uv,
    );
    leaf.surface(
      'plain',
      0x708654,
      [
        [0, 0, 0],
        [0, -0.04, span],
        [span * 0.43, -0.008, span * 0.68],
        [span * 0.53, 0.018, span * 0.35],
      ],
      uv,
    );
  }
  for (let j = 0; j < 7; j++) {
    const t = 0.46 + j * 0.069;
    const branch = f.at(lean * t, height * t, 0.026 * t, seed * 0.72 + j * 2.3);
    const reach = 0.042 + 0.025 * (1 - t);
    branch.rod('plain', 0x698157, [0, 0, 0], [0, 0.031, reach], 0.008, 0.005, 5);
    bloom(branch.at(0, 0.031, reach), (0.097 - 0.027 * t) * (0.9 + hash(j, seed) * 0.2), palette);
  }
  for (let i = 0; i < 3; i++) {
    const y = height * (0.94 + i * 0.021);
    f.rod('plain', 0x869361, [lean, y, 0.028], [lean + 0.018, y + 0.04, 0.045], 0.02 - i * 0.003, 0.012, 5);
  }
}

export function* plantBorderSteps(c, frame, width, depth, variant) {
  if (variant % 4 === 0) return;
  for (const side of [-1, 1]) {
    if (side < 0 && variant % 4 !== 1) continue;
    const bed = frame.at(side * (width / 2), 0, 0, (side * Math.PI) / 2, 112);
    const length = depth * (variant % 2 ? 0.71 : 0.49);
    const count = Math.max(5, Math.ceil(length / 0.56));
    const safe = (u, v) => {
      const world = bed.map([u, 0, v]),
        p = c.route.project(world.x, world.z);
      return p.offset > p.width * 0.5 + 1.7;
    };
    if (!safe(-length / 2, 1.32) || !safe(length / 2, 1.32)) continue;
    for (let i = 0; i < count; i++) {
      if (i % 3 === 0) yield;
      const x = -length / 2 + ((i + 0.5) * length) / count;
      const seed = variant * 83 + i * 7 + (side + 1) * 3;
      const v = 0.53 + hash(seed, 2) * 0.38;
      const h = 0.89 + hash(seed, 7) * 0.75;
      const y = bed.ground(x, v);
      stem(bed.at(x, y - 0.035, v, hash(seed, 13) * 6.28), h, seed);
      const edge = 0.99 + hash(seed, 17) * 0.19;
      const r = 0.085 + hash(seed, 19) * 0.055;
      if (i % 3 !== 1)
        bed.rod(
          'stone',
          i % 2 ? 0xbcb193 : 0xaaa791,
          [x, bed.ground(x, edge) - 0.02, edge],
          [x + 0.042, bed.ground(x, edge) + r * 0.6, edge - 0.014],
          r,
          r * 0.87,
          6,
        );
    }
  }
}
