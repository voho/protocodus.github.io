import { footpath } from '../../architecture/driveways.js';
import { hash } from '../../geology/surface.js';

// Two old estates on the crown of the hill. The track up to each farmhouse
// follows the contours rather than climbing directly up the clay bank.
// Pairs of legs share each draped gravel strip, from the road to the yard.
const estates = [
  {
    mouth: 2675, gap: 7.8, rows: [1],
    lane: [[1464, -1821], [1477, -1812], [1489, -1810], [1503, -1814], [1518, -1819], [1530, -1820]],
    buildings: [['casale', 1539, -1821, -1.47], ['fienile', 1529, -1838, -0.02]],
  },
  {
    mouth: 3832, gap: 8.6, rows: [-1, 1],
    lane: [[2214, -2605], [2231, -2593], [2248, -2588], [2266, -2591], [2286, -2598], [2306, -2605], [2319, -2608], [2330, -2608]],
    buildings: [['podere', 2340, -2609, -1.62], ['house', 2342, -2590, -2.95], ['fienile', 2320, -2621, -0.16]],
  },
];

function lanePoints(c, { mouth, lane }) {
  const start = c.at(mouth, c.route.sample(mouth).width / 2 - 0.03);
  return [start, ...lane.map(([x, z]) => ({ x, z }))];
}

// The road only glimpses these farms across the valley. Keep the low
// outbuildings and dovecote in one compact mesh at that distance.
const acrossValley = [
  [1604, -1450, -1.87, 0xf2e5d6],
  [2380, -2462, -1.32, 0xf5c999],
];

// The distant farms share their access with the two closer courtyards.
// Follow the clay ridges and leave the cypresses on the verge of the lane.
const ridgeLanes = [
  [[1518,-1819], [1522,-1803], [1536,-1788], [1558,-1776], [1589,-1755], [1601,-1734],
    [1607,-1697], [1613,-1636], [1614,-1586], [1608,-1544], [1602,-1514], [1593,-1477],
    [1592,-1462], [1594,-1456], [1597.4,-1452.1]],
  [[2330,-2608], [2331,-2600], [2334,-2591], [2339,-2580], [2348,-2575], [2356,-2569],
    [2367,-2544], [2374,-2529], [2382,-2488], [2381,-2479], [2374,-2477], [2369,-2473], [2368,-2466], [2369,-2462], [2373.2,-2460.3]],
];
const yardLanes = [
  [[1534,-1821], [1530,-1820], [1527,-1822], [1526.3,-1834.3]],
  [[2322,-2616.8], [2322,-2612], [2319,-2608]],
  [[2334.7,-2609.3], [2330,-2608], [2333,-2601], [2339,-2597], [2343,-2594.7]],
];

export function estatePaths(c) {
  for (const lane of [...ridgeLanes, ...yardLanes])
    footpath(c, lane.map(([x, z]) => ({ x, z })), 2.64);
}

export function poderi(c, set) {
  for (const [x, z, turn, wall] of acrossValley)
    set.place('colonica', x, z, turn, { paint: { wall }, y: c.route.land.height(x, z) - 0.27 });
  for (const estate of estates) {
    const { mouth, buildings } = estate, points = lanePoints(c, estate);
    for (const [name, x, z, turn] of buildings) set.place(name, x, z, turn, { sink: 0.14 });
    for (const side of [-1, 1]) set.beside('pillar', mouth + side * 2.8, 1, 1.7, { eaves: 0 });
    for (let i = 1; i < points.length; i++) c.drives.push({ a: points[i - 1], b: points[i], radius: 1.55 });
  }
}

export function cypresses(c, { tree }) {
  for (const [x, z, angle] of acrossValley) {
    const co = Math.cos(angle), si = Math.sin(angle);
    // Rows of cypresses leave the yard and follow the crest into the fields.
    for (const [u, v, species, h] of [
      [-20, -8, 'stonePine', 14.8], [-15, -12, 'holm', 9], [-18, 8, 'cypress', 13.2],
      [-24, 6, 'cypress', 15], [12, 12, 'stonePine', 14], [21, 6, 'cypress', 16],
      [24, 2, 'cypress', 12.5], [26, -8, 'holm', 9.2],
    ]) {
      const px = x + u * co + v * si, pz = z - u * si + v * co;
      tree(px, pz, species, h, 1, 0xb3c797, c.route.project(px, pz));
    }
  }
  for (const [ax, az, bx, bz] of [[2377, -2487, 2369, -2528], [2368, -2536, 2350, -2575],
    [1597, -1476, 1606, -1514], [1608, -1524, 1612, -1545]]) {
    const count = Math.round(Math.hypot(ax - bx, az - bz) / 8.6);
    for (let i = 0; i <= count; i++) {
      if (hash(ax, i, 212) < 0.09) continue;
      const x = ax + (bx - ax) * i / count, z = az + (bz - az) * i / count;
      tree(x, z, 'cypress', 9.7 + 4.2 * hash(i, bz, 28), 1.12, 0x9ca78b, c.route.project(x, z));
    }
  }
  // Register these after the short farm drives have been planted. Keep
  // spacing continuous through the bends, with a few losses in the rows.
  for (const estate of estates) {
    const { gap, rows } = estate, points = lanePoints(c, estate);
    let next = 7;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz);
      if (i % 2 === 0) c.farmLanes.push([points[i - 2], a, b]);
      for (; next < run; next += gap) for (const side of rows) {
        const x = a.x + (next * dx - side * 3.2 * dz) / run, z = a.z + (next * dz + side * 3.2 * dx) / run;
        const p = c.route.project(x, z);
        if (p.offset < p.width / 2 + 3 || !c.free(x, z, 0.75) || hash(x, z, 23) < 0.07) continue;
        tree(x, z, 'cypress', 9.4 + 4.1 * hash(x, z, 5), 0.85 + 0.24 * hash(x, z, 17), 0xa2b291, p);
      }
      next -= run;
    }
  }
  for (const [x, z, species, height] of [
    [1545, -1832, 'stonePine', 14], [1538, -1808, 'cypress', 12], [1533, -1806, 'cypress', 11],
    [2321, -2595, 'stonePine', 15], [2330, -2590, 'cypress', 12], [2333, -2584, 'cypress', 10],
    [2351, -2614, 'cypress', 15], [2355, -2618, 'cypress', 14], [2341, -2623, 'holm', 10],
  ]) tree(x, z, species, height, 1, 0xb5c598, c.route.project(x, z));
}
