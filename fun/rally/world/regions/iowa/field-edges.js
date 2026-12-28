import { hash, noise } from '../../geology/surface.js';
import { plantRows } from '../../rows.js';
import { models } from '../crops.js';

// The row crop survey sees the farm and field as one parcel. Leave room to
// turn a wagon between the buildings, and keep the lane to the church open.
// [centre on the road, half length, side, setback of the rear windbreak]
const farms = [
  [74, 54, 1, 62], [49, 37, -1, 61], [1854, 104, 1, 72], [2382, 55, 1, 51],
  [3390, 78, 1, 59], [4105, 58, -1, 54], [4520, 19, 1, 52], [4556, 18, -1, 47],
];

export function* cropRows(c) {
  const yards = farms.map(([d, half, side, depth]) => {
    const { x, z, heading } = c.route.sample(d), a = Math.sin(heading), b = Math.cos(heading);
    return { x, z, a, b, half, side, depth };
  });
  const free = (x, z, pad) => {
    if (x > 2142 && x < 2249 && z < -782 && z > -838) return false;
    for (const yard of yards) {
      const dx = x - yard.x, dz = z - yard.z;
      if (Math.abs(dx * yard.a - dz * yard.b) > yard.half) continue;
      const across = (dx * yard.b + dz * yard.a) * yard.side;
      if (across > 1 && across < yard.depth) return false;
    }
    return c.free(x, z, pad);
  };
  yield* plantRows({ ...c, free }, models);
}

const greens = [0x9dae66, 0x7d995a, 0xb5bf72, 0xb7bd8a, 0x9cb281];

// In the open grain country most trees follow field boundaries, the back of
// the house lots or the drainage. Keep the long views between those groups.
export function* shelterbelts(c, { tree }) {
  const { route } = c, { land } = route;
  function grow(x, z, species, h) {
    const p = route.project(x, z);
    if (p.offset < 15 || p.offset > 330 || !c.free(x, z, 2)) return;
    const tint = greens[Math.floor(hash(x, z, 183) * greens.length)];
    tree(x, z, species, h, 0.88 + 0.32 * hash(x, z, 184), tint, p);
  }

  // Willows on the creek bank, taller trees up on the levee. The bridge
  // passes between the two stands, leaving both portals in full view.
  for (const [i, station] of route.brook.stations.entries()) {
    if (Math.abs(station.l) < 14 || Math.abs(station.l) > 102) continue;
    for (const side of [-1, 1]) {
      // The meadow on the near left bank is pasture, open to the water.
      if (station.l < 0 && station.l > -47 && side < 0) continue;
      const n = hash(i, side, 187);
      if (n < 0.66) continue;
      const { x, z } = c.at(route.brook.distance + station.s + side * (5 + 6 * hash(i, side, 188)), station.l);
      grow(x, z, n < 0.83 ? 'willow' : 'oak', 7.5 + 7 * hash(i, side, 189));
    }
  }
  for (const [x, z, h] of [[2194, -815, 11], [2205, -826, 15], [2220, -834, 12], [2240, -829, 17], [2237, -793, 14], [2228, -784, 9], [2205, -787, 13]]) grow(x, z, 'oak', h);
  yield;

  // Mature shade trees at the porch corners, framing the approach to each
  // house without lining the roads or blocking the working yards.
  for (const [d, off, h] of [
    [24, 21, 11], [58, 25, 14], [76, -24, 8], [91, 23, 9], [118, 18, 13],
    [1798, 24, 12], [1829, 25, 13], [1922, 35, 10], [1944, 17, 7],
    [2335, 20, 12], [2362, 33, 14], [2407, 37, 15], [2433, 17, 8],
    [3321, 26, 13], [3363, 37, 10], [3399, 20, 8],
    [4053, -23, 12], [4119, -34, 10], [4156, -19, 13], [4164, -26, 9], [4532, 29, 10],
  ]) {
    const { x, z } = c.at(d, off);
    grow(x, z, d % 3 ? 'oak' : 'beech', h);
  }
  for (const [d, half, side, depth] of farms) {
    for (let i = -half + 6; i < half; i += 9) {
      const n = hash(d, i, 191);
      if (n < 0.32) continue;
      const { x, z } = c.at(d + i, side * (depth - 5 + 7 * hash(d, i, 192)));
      grow(x, z, n < 0.5 ? 'beech' : 'oak', 8 + 7 * hash(d, i, 193));
    }
    yield;
  }

  // Old fence lines survive in short stretches. Follow the actual parcel
  // edges, varying the gaps over tens of metres to avoid a regular grid.
  for (const { xs, zs } of land.parcels) {
    let along = 0;
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
      const dx = xs[i] - xs[j], dz = zs[i] - zs[j], length = Math.hypot(dx, dz);
      for (; along < length; along += 10.5) {
        const x = xs[j] + dx * along / length, z = zs[j] + dz * along / length;
        if (noise(x / 56, z / 48, 194) < 0.61 || land.trees(x, z) > 0.24 || route.project(x, z).offset < 45) continue;
        const size = hash(x, z, 195);
        grow(x + 5 * hash(x, z, 196) - 2.5, z + 6 * hash(x, z, 197) - 3, size < 0.34 ? 'hazel' : 'oak', size < 0.34 ? 2 + size * 6 : 5 + size * 9);
      }
      along -= length;
    }
    yield;
  }
}
