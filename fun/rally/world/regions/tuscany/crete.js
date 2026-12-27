import { hash, noise } from '../../geology/surface.js';

// The pale, fluted faces of the clay hillocks come into view on the climb
// to the last hairpin. Short exposed ribs merge into the bank above them.
export function biancane(c, set) {
  const put = set.repeated('biancana', 590);
  for (const [d, lateral, scale, stretch, turn] of [
    [3916, 32, 0.8, 1.26, 0.2], [3926, 29, 1.06, 1.36, -0.2], [3934, 33, 1.28, 1.06, 0.27],
    [3949, 24, 1.11, 1.49, -0.12], [3957, 22, 0.88, 1.31, 0.31], [3959, 30, 1.36, 1.23, -0.4],
    [3967, 24, 1.29, 1.09, -0.27], [3973, 17.5, 0.69, 0.84, 0.26], [3979, 24, 1.0, 1.35, 0.12],
    [3991, 23, 1.06, 1.32, 0.37], [4000, 18, 0.92, 0.96, -0.21], [4017, 19, 0.81, 1.12, -0.13],
  ]) {
    const { x, z, angle } = c.at(d, lateral);
    const p = c.route.project(x, z), wide = 5.3 * scale * stretch, deep = 3.8 * scale;
    if (p.offset < p.width / 2 + wide + 1.8) continue;
    const frame = set.frame(x, 0, z, angle - Math.PI / 2 + turn);
    const y = Math.min(frame.ground(0, 0), frame.ground(0, deep * 0.72) + 0.5 * scale);
    const roll = Math.atan2(frame.ground(wide, 0) - frame.ground(-wide, 0), wide * 2);
    put(x, y - 0.12 * scale, z, frame.angle, { scale, stretch, roll, tint: 0xfff8ea });
    frame.reserve(0, 0, wide, deep).bedrock = true;
    for (const u of [-0.65, 0, 0.65]) {
      const centre = frame.map([u * wide, 0, 0]);
      c.route.obstacles.push({ x: centre.x, z: centre.z, radius: deep * 0.72 });
    }
  }
}

// Thin, broken hedges on the strips left between the harvested fields. They
// fall away into the hollows. Most of the ridge itself remains open.
const margins = [
  [[465, -578], [519, -573], [536, -543], [523, -500]],
  [[640, -757], [667, -786], [664, -879]],
  [[684, -899], [671, -920], [641, -953]],
  [[905, -1459], [941, -1471], [983, -1425], [984, -1361]],
  [[972, -1465], [1017, -1491], [1046, -1525], [1065, -1528]],
  [[1149, -1531], [1171, -1499], [1218, -1448]],
  [[1438, -1775], [1473, -1766], [1492, -1775], [1536, -1776]],
  [[1909, -2301], [1952, -2295], [1977, -2323]],
  [[1995, -2386], [2041, -2387], [2103, -2388]],
  [[2055, -2539], [2089, -2546], [2103, -2527], [2158, -2516], [2162, -2491], [2179, -2475]],
  [[2208, -2529], [2205, -2575], [2191, -2583]],
  [[2258, -2504], [2296, -2502], [2313, -2464], [2317, -2423]],
  [[2254, -2705], [2258, -2760], [2266, -2768]],
  [[2373, -2849], [2382, -2858], [2405, -2867]],
];

export function* fieldEdges(c, { tree, card }) {
  // Coarse grasses and small shrubs take hold just at the foot of the
  // biancane. Leave open patches between them to expose the white clay.
  for (let d = 3904; d <= 4022; d += 2.4) {
    const toe = 13.8 + 4.65 * Math.cos((d - 3915) / 18);
    for (let j = 0; j < 4; j++) {
      const along = d + 2.4 * hash(d, j, 9);
      const { x, y, z } = c.at(along, toe + 3.1 * (j + hash(d, j, 8)));
      const patch = noise(x / 8, z / 11, 776);
      if (patch < 0.3) continue;
      const tall = hash(d, j, 31) > 0.6 && patch > 0.61;
      const h = (tall ? 1.28 : 0.48) + (patch - 0.3) * 0.7;
      card(tall ? 'scrub1' : 'flora/seedhead', x, y - 0.09, z, h, h * 1.43, tall ? 0xb3b27e : 0xe7d995);
    }
  }
  yield;
  for (const line of margins) {
    yield;
    for (let i = 1; i < line.length; i++) {
      const [x0, z0] = line[i - 1], [x1, z1] = line[i], length = Math.hypot(x1 - x0, z1 - z0);
      for (let d = 2; d < length; d += 4.4) {
        const x = x0 + (x1 - x0) * d / length + 2.4 * (hash(x0, d, 4) - 0.5);
        const z = z0 + (z1 - z0) * d / length + 2.4 * (hash(z0, d, 5) - 0.5);
        const p = c.route.project(x, z), clump = noise(x / 17, z / 19, 103);
        if (p.offset < 13 || p.offset > 204 || clump < 0.34 || !c.free(x, z, 2)) continue;
        const tall = hash(x, z, 7) < 0.13, h = (tall ? 6.6 : 1.7) + clump * 2.1 + 1.6 * hash(x, z, 9);
        tree(x, z, tall ? 'oak' : 'holm', h, 1.12, tall ? 0xb5c898 : 0xb5b986, p);
      }
    }
  }
}
