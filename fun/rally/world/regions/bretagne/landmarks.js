import { farmDrive } from '../../architecture/driveways.js';
import { HAY, STUBBLE } from '../../geology/surface.js';
import { bales, builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { layLake } from '../lake.js';
import { models } from './models.js';

// Shutters and doors are blue, grey, green or red over the same pink granite.
const shutters = [0xffffff, 0xe6e6de, 0xa8d8b0, 0xffffff, 0xd8a8a0], stones = [0xffffff, 0xf4ece6, 0xfff4ea];

export function* landmarks(c) {
  yield* stageFurniture(c);
  layLake(c, { x: 900, z: -2600, reach: 5200, cell: 80, shallow: 0x55b8a8, deep: 0x1b5a68 });
  yield;
  const set = builder(c, models), { route } = c;
  const dress = (i) => ({ wall: stones[i % 3], shutter: shutters[(i * 3) % 5], door: shutters[(i * 2) % 5] });
  for (const [name, distance, side, setback, turn] of houses) {
    const i = Math.round(distance), f = set.beside(name, distance, side, setback, { turn, paint: dress(i), eaves: 0.25 });
    if (setback > 6) {
      const door = f.map([0, 0, set.box(name).max.z + 0.6]), p = route.sample(distance);
      farmDrive(c, distance + 5, side * setback, [door.x, door.z], c.at(distance + 1, side * (p.width / 2 + 3)));
    }
    yield;
  }
  set.sign('Pléhérel', 240, 1);
  set.beside('chapel', 1254, -1, 7, { turn: 0.2, eaves: 0.2 });
  set.beside('calvary', 1226, -1, 3, { eaves: 0.1 });
  for (const [distance, side, setback, scale] of [[1846, 1, 9, 1], [1853, 1, 12, 0.7], [1860, 1, 9, 0.85], [3620, 1, 14, 1.2], [4300, 1, 10, 1]]) set.beside('menhir', distance, side, setback, { scale, eaves: 0.1, turn: distance });
  set.sign('Cap Fréhel', 2960, 1, { width: 2.6 });
  // The lighthouse stands just beyond the line, nearer to it than in life, with the tower of 1701 beside it.
  const end = route.sample(route.length), ahead = (along, lateral) => [end.x + Math.sin(end.heading) * along + Math.cos(end.heading) * lateral, end.z - Math.cos(end.heading) * along + Math.sin(end.heading) * lateral];
  set.place('lighthouse', ...ahead(150, 16), Math.PI - end.heading, { eaves: 0.3 });
  set.place('vauban', ...ahead(142, -26), Math.PI - end.heading, { eaves: 0.2 });
  yield;
  yield* gardens(c, set);
  yield* dunes(c, set);
  yield* heath(c, set);
  bales(c, [STUBBLE, HAY], 44);
  yield* set.finishSteps();
}

// Garden walls along the village streets, with hydrangeas that look over them.
function* gardens(c, set) {
  const { route, random } = c, near = set.repeated('dryWall', 62), far = set.repeated('dryWallFar', 420), hydrangea = set.repeated('hydrangea', 170, true);
  for (const [from, to, side] of walls)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + 1.7), ({ a, b, x, y, z, along, slope, run, i, distance }) => {
      if (c.farmLanes.some(([mouth]) => Math.hypot(mouth.x - x, mouth.z - z) < 3.6) || !c.free(x, z, 0.4)) return;
      const angle = along + (i % 2 ? Math.PI : 0), roll = i % 2 ? -slope : slope, tint = 0xe6e4ec;
      near(x, y - 0.1, z, angle, { roll, scale: 0.92, stretch: run / 3 / 0.92, tint });
      far(x, y - 0.12, z, angle, { roll, scale: 0.87, stretch: run / 3 / 0.87, tint });
      for (const t of [0.25, 0.75]) route.obstacles.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, radius: 0.42 });
      c.reservations.push({ x, z, sx: 1.2, sz: 1.2 });
      const h = c.at(distance, side * (route.sample(distance).width / 2 + 3.4));
      if (random() < 0.5 && c.free(h.x, h.z, 0.8)) {
        hydrangea(h.x, h.y, h.z, random() * 6.28, { scale: 1 + 0.5 * random() });
        c.reservations.push({ x: h.x, z: h.z, sx: 0.8, sz: 0.8 });
      }
    });
}

function* dunes(c, set) {
  const { route } = c, fence = set.repeated('fence', 200);
  for (const [from, to, side, off] of [[2500, 2960, -1, 2.6], [2560, 2820, -1, 11], [2640, 2900, 1, 3.4]])
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + off + 0.6 * Math.sin(d / 23)), ({ a, b, x, y, z, along, slope, run }) => {
      c.knockable({ x, z, radius: 0.8, mass: 14 }, () => fence(x, y, z, along, { roll: slope, stretch: run / 3 }));
      c.fences.push({ a, b });
    });
}

// Gorse in the lanes. Out on the cape heather and gorse cover the ground between blocks of granite.
function* heath(c, set) {
  const { route, random } = c, gorse = set.repeated('gorse', 200, true), heather = set.repeated('heather', 150, true), granite = set.repeated('granite', 420);
  for (let d = 12; d < route.length + 40; d += d > 2980 ? 0.7 : 1.4) {
    if (d % 40 < 1.4) yield;
    const cape = d > 2980, p = route.sample(d), side = random() < 0.5 ? -1 : 1, { x, y, z } = c.at(d, side * (p.width / 2 + 1.9 + random() ** 1.7 * (cape ? 42 : 16)));
    if (random() > (cape ? 1 : 0.2) || (!cape && route.fieldAt(x, z, d).weight > 0.3) || c.route.land.trees(x, z) > 0.4 || y < 3) continue;
    const pick = random(), size = 0.7 + 0.75 * random();
    if (!c.free(x, z, size * 0.5) || route.project(x, z, d).offset < p.width / 2 + 1.3 + size * 0.6) continue;
    if (cape && pick < 0.045) {
      granite(x, y - 0.25, z, random() * 6.28, { scale: size * 0.8 });
      route.obstacles.push({ x, z, radius: size * 1.4 });
      c.reservations.push({ x, z, sx: size * 1.5, sz: size * 1.5 });
    } else {
      (cape && pick < 0.72 ? heather : gorse)(x, y - 0.06, z, random() * 6.28, { scale: size });
      c.reservations.push({ x, z, sx: size * 0.55, sz: size * 0.55 });
    }
  }
}

// [model, distance, side, setback, turn]
const houses = [
  ['maison', 266, 1, 5, 0], ['longere', 299, 1, 6, 0.05], ['neobretonne', 334, -1, 12, 0.1], ['maison', 361, 1, 14, -0.1], ['longere', 398, 1, 5, 0], ['maison', 416, -1, 6, 0.1], ['longere', 440, 1, 4, 0], ['neobretonne', 462, 1, 13, 0],
  ['neobretonne', 487, -1, 14, 0.1], ['maison', 506, 1, 4, 0], ['longere', 532, 1, 3.4, 0], ['maison', 556, -1, 5, 0], ['longere', 586, 1, 4, 0.05], ['neobretonne', 612, 1, 13, -0.1], ['longere', 676, 1, 24, 0.2], ['neobretonne', 734, 1, 22, 0],
  ['longere', 1279, 1, 5, 0], ['maison', 1308, 1, 9, 0.1], ['longere', 1552, 1, 16, 0.1], ['maison', 1577, 1, 9, 0], ['longere', 1604, 1, 13, 0], ['neobretonne', 1700, -1, 26, 0], ['longere', 2068, -1, 30, 0.2], ['neobretonne', 2470, 1, 18, 0],
];
const walls = [[250, 420, -1], [276, 640, 1], [430, 640, -1], [1180, 1330, -1], [1260, 1330, 1], [1520, 1640, 1], [1560, 1660, -1]];
