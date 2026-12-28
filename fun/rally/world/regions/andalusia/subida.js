import { footpath } from '../../architecture/driveways.js';
import { resident } from '../../architecture/neighbours.js';
import { models } from './models.js';

// The trail starts by the last white house. Follow the back of the houses
// to the saddle, take a long switchback, then turn on to the limestone.
const trail = [
  [19, 70], [26, 68], [35, 69], [44, 77], [53, 82], [64, 85], [73, 84], [80, 81],
  [87, 76], [102, 69], [123, 61], [142, 53], [159, 41], [166, 33], [155, 29],
  [143, 22], [125, 19], [105, 10], [91, -1], [78, -6], [74, -10],
];

// Local x,z and height above the keep's datum. Here the rock itself is
// the ground. Follow its ridgeline and bridge the narrow cleft at x=32.
const spine = [
  [74, -10, -18.95], [65, -10, -14], [58, -10, -10.25], [56, -9, -9.2],
  [51, -6, -6.58], [47, -2, -5.62], [44, 3, -5.56], [40, 6, -5.7],
  [36, 7, -4.58], [32, 6, -2.36], [29, 5, -1.34], [25, 4.7, -0.26],
  [19.5, 5, 0.95], [15, 6, 1.93], [10, 6, 0.86], [7, 6, 0.412],
  [4, 6, 0.116], [0, 6, 0.116],
];

function* castleStairs(c, f) {
  const edges = spine.slice(1).map(([x, z], i) => {
    const [u, v] = spine[i], run = Math.hypot(x - u, z - v);
    return { x: (z - v) / run, z: (u - x) / run, run };
  });
  // Identical end sections on neighbouring flights keep the stone and
  // railings joined, even where we have to turn quite sharply.
  const sides = spine.map((_, i) => {
    const a = edges[i - 1] ?? edges[i], b = edges[i] ?? a;
    const k = 1 / (1 + a.x * b.x + a.z * b.z);
    return { x: (a.x + b.x) * k, z: (a.z + b.z) * k };
  });
  const iron = 0x49453d;
  for (const [i, { run }] of edges.entries()) {
    if (!(i % 5)) yield;
    const [x, z, y] = spine[i], [u, v, h] = spine[i + 1], rise = h - y;
    const a = sides[i], b = sides[i + 1];
    const point = (t, w, level) => [
      x + t * (u - x) + w * (a.x + t * (b.x - a.x)), level,
      z + t * (v - z) + w * (a.z + t * (b.z - a.z)),
    ];
    const n = Math.max(1, Math.ceil(Math.abs(rise) / 0.19));
    for (let j = 0; j < n; j++) {
      const t = j / n, end = (j + 1) / n;
      const top = y + rise * (rise > 0 ? end : t);
      f.quad('stone', j % 3 ? 0xdec7a4 : 0xe9d5b9, point(t, -0.82, top), point(end, -0.82, top),
        point(end, 0.82, top), point(t, 0.82, top), run / n / 2, 0.82, 730);
      const face = rise > 0 ? t : end, low = top - Math.abs(rise) / n - 0.01;
      f.quad('stone', 0xbaa98c, point(face, -0.82, low), point(face, -0.82, top),
        point(face, 0.82, top), point(face, 0.82, low), 0.11, 0.82, 730);
      for (const w of [-0.82, 0.82])
        f.quad('rubble', 0xcbb89b, point(t, w, top), point(end, w, top), point(end, w, top - 7),
          point(t, w, top - 7), run / n / 3, 2.33, 730);
    }
    const bays = Math.ceil(run / 1.55);
    for (const w of [-0.751, 0.751]) {
      if (w < 0 && i === edges.length - 1) continue; // opening into the keep
      for (let j = 0; j <= bays; j++) {
        const t = j / bays, low = y + rise * t;
        if (j === bays && i < edges.length - 1) continue;
        f.rod('metal', iron, point(t, w, low), point(t, w, low + 1.04), 0.032, 0.032, 5, 265);
      }
      for (const height of [0.55, 1.04])
        f.rod('metal', iron, point(0, w, y + height), point(1, w, h + height), 0.034, 0.034, 5, 318);
    }
  }
  f.box('rubble', 0xcbb89b, -0.817, -1.69, 5.34, 1.634, 3.53, 2.928, 730);
  f.box('stone', 0xe9d5b9, -0.818, 0.066, 5.341, 1.636, 0.1, 2.924, 730);
  f.box('stone', 0xe2ccaa, 0.819, 0.013, 4.53, 1.664, 0.206, 1.321, 730);
  for (const z of [4.32, 5.54, 6.75])
    f.rod('metal', iron, [-1.53, 0.08, z], [-1.53, 1.156, z], 0.032, 0.032, 5, 265);
  for (const h of [0.666, 1.156]) {
    f.rod('metal', iron, [-1.53, h, 4.32], [-1.53, h, 6.75], 0.034, 0.034, 5, 318);
    f.rod('metal', iron, [-1.53, h, 6.75], [0, h, 6.75], 0.034, 0.034, 5, 318);
  }
  resident(c, f.at(2.214, 0.116, 6.369, 0.27), 'stand', { shirt: 0xc76939 });
  resident(c, f.at(3.355, 0.116, 6.387, -0.86), 'stand', { shirt: 0xb7d5d3 });
}

// The lower lanes meet the high street in the gaps at its bends. Follow
// the open fronts of the next row. The houses stand on staggered plots.
function alleys(c, set, church, path) {
  const kerb = (d, side = 1) => c.at(d, side * (c.route.sample(d).width / 2 + 1.53));
  const lane = (start, points, width = 1.65) =>
    footpath(c, [start, ...points.map(([x, z]) => ({ x, z }))], width);
  // Cut just the high side of the bank below the steps. This leaves the
  // whole flight exposed without lowering the cafe terrace or the street.
  church.reserve(-0.74, 11.96, 1.852, 0.56).cutHeight = church.map([0, -0.718, 0]).y;
  footpath(c, [kerb(3270), church.map([0, 0, 12.59])], 4.79);
  lane(kerb(3199), [[-920, -421.4], [-919.3, -412.9], [-916.2, -408], [-913.4, -404.2], [-911.4, -387.2]]);
  lane(kerb(3257), [[-885, -424], [-890, -423.7], [-895.5, -424.3], [-902.4, -426.4], [-911.6, -425.5], [-920, -421.4]]);
  lane(kerb(3279), [[-866.2, -417.3], [-864.4, -412.7], [-858, -409.3], [-851, -406.9], [-841.5, -405.5],
    [-828.2, -402.4], [-817.5, -405.2], [-803.7, -404.5], [-791.8, -407.7],
    [-780.3, -408.1], [-772.7, -411.9], [-766.7, -410.5], [path[5].x, path[5].z]]);
  lane({ x: -851, z: -406.9 }, [[-850, -398], [-843, -393], [-832.6, -391.9],
    [-818.4, -390.2], [-800, -393.7], [-785.8, -394.8], [path[7].x, path[7].z]]);
  lane(kerb(3298, -1), [[-840, -435], [-849, -439.6], [-859, -444.2], [-870.2, -448.4],
    [-884.6, -455.2], [-898.7, -454.5]]);

  // The upper barrio is reached by the existing walled stair off the
  // hairpin. Its top landing opens on to a succession of cross streets.
  lane({ x: -907, z: -333 }, [[-905.9, -336.1], [-905.4, -340], [-897, -341], [-894.6, -342.7]]);
  lane({ x: -907, z: -333 }, [[-908.2, -325.8], [-909.8, -318.4], [-913.1, -306.1],
    [-914.6, -297.5], [-920.6, -297.8], [-925.4, -298.8], [-926.2, -303.6], [-925.1, -307.9], [-923.3, -314.8], [-921.3, -323.6]]);
  lane({ x: -896.1, z: -331.8 }, [[-894.6, -342.7], [-890.1, -352.9], [-886.7, -360.6],
    [-882.6, -365.6], [-874.5, -373.2], [-873.6, -377.8], [-866.6, -377.2], [-861, -368.3]]);
  lane({ x: -874.5, z: -373.2 }, [[-875.4, -366.5], [-877.3, -355.7]]);
  lane({ x: -861, z: -368.3 }, [[-864, -360.2], [-865.6, -353.4], [-869, -342]]);

  for (const { distance, f } of set.houses) {
    if (distance === 640 || distance === 4704) {
      const door = distance === 640 ? [-3.139, 6.34] : [-1.743, 7.24];
      const end = f.map([door[0], 0, door[1]]), p = c.route.project(end.x, end.z);
      footpath(c, [c.at(p.distance, p.width / 2 + 0.04), end], 1.53);
    }
  }
}

// A shaded water stop under the end gable where hikers join the climb.
function trailhead(c, f) {
  const rest = f.at(-5.362, 0.493, 1.426, -Math.PI / 2, 235);
  rest.box('lime', 0xfaeee3, 0, -0.572, 0, 4.147, 1.036, 1.934);
  rest.box('stone', 0xddc09e, 0, -0.053, 0, 4.163, 0.106, 1.957);
  for (const u of [-0.63, 0.63]) rest.box('lime', 0xf3ebd7, u, 0.194, -0.358, 0.154, 0.388, 0.497);
  rest.box('stone', 0xe0bb92, 0, 0.417, -0.355, 1.832, 0.082, 0.53);
  rest.at(-1.448, 0, -0.117).model(models.maceta, { clay: 0x2a5969, bloom: 0xb72d4b }, 1.403);
  resident(c, rest.at(0.464, 0, -0.347, 0.129), 'sit', { shirt: 0xa64634 });
  resident(c, rest.at(1.329, 0, 0.547, -1.591), 'stand', { shirt: 0x62918a });
  rest.box('cloth', 0x374b51, -0.452, 0.676, -0.332, 0.337, 0.434, 0.224);
  rest.box('cloth', 0xb57b37, -0.452, 0.612, -0.191, 0.294, 0.225, 0.095);
  for (const u of [-0.561, -0.359])
    rest.rod('cloth', 0x584637, [u, 0.862, -0.392], [u, 0.933, -0.289], 0.024, 0.018, 6);
  for (const x of [0.047, -0.129]) {
    rest.rod('metal', 0x46748b, [x, 0.459, -0.238], [x, 0.702, -0.238], 0.053, 0.053, 8);
    rest.rod('plain', 0xd8d2ba, [x, 0.702, -0.238], [x, 0.74, -0.238], 0.029, 0.029, 8);
  }
  rest.reserve(0, 0, 2.13, 1.07);
}

export function* subida(c, set, keep, church) {
  const path = trail.map(([x, z]) => keep.map([x, 0, z]));
  const start = c.at(3426, c.route.sample(3426).width / 2 + 0.07);
  footpath(c, [start, ...path], 1.48);
  alleys(c, set, church, path);
  const last = set.houses.find(h => Math.round(h.distance) === 3419 && h.side > 0);
  trailhead(c, last.f);
  yield;
  yield* castleStairs(c, keep);
}
