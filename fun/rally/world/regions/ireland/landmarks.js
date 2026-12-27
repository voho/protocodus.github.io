import { farmDrive } from '../../architecture/driveways.js';
import { HAY } from '../../geology/surface.js';
import { bales, builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { layLake } from '../lake.js';
import { models } from './models.js';

const STONE = 0xf2f6fa; // grey sandstone, with lichen
const walls = [0xffffff, 0xf4d98a, 0xffffff, 0xe9b7a0, 0xbfd6da, 0xffffff], doors = [0xffffff, 0x9ac0e0, 0xa8d09a, 0xffe08a];

export function* landmarks(c) {
  yield* stageFurniture(c);
  layLake(c, { x: -3000, z: 1400, reach: 6400, cell: 80, shallow: 0x3f8f8c, deep: 0x123a4c });
  yield;
  const set = builder(c, models), { route } = c;
  for (const [name, distance, side, setback, turn, i] of houses) {
    const f = set.beside(name, distance, side, setback, { turn, paint: { wall: name === 'byre' ? 0xffffff : walls[i % 6], door: doors[i % 4], thatch: i % 2 ? 0xe0cfa6 : 0xffffff } });
    if (name === 'byre') continue;
    const door = f.map([0, 0, set.box(name).max.z + 0.8]), p = route.sample(distance);
    farmDrive(c, distance + 5, side * setback, [door.x, door.z], c.at(distance + 1, side * (p.width / 2 + 3)));
    yield;
  }
  // The beehive huts of Fahan, in their ring walls above the road.
  for (const [distance, setback, scale] of [[1150, 13, 1], [1157, 20, 0.85], [1168, 15, 1.1], [1406, 12, 1], [1416, 19, 0.9], [2240, 11, 1.05], [2250, 17, 0.8]])
    set.beside('borie', distance, 1, setback, { scale, eaves: 0.1, turn: 0.2 });
  // The Calvary looks out from the turn of the head.
  set.beside('cross', 2905, 1, 4.5, { eaves: 0.1 });
  for (const [distance, side, setback, turn] of [[372, 1, 5, 1.3], [4030, 1, 6, 1.2], [4490, -1, 9, 1.8], [4500, -1, 9.5, 1.5]]) set.beside('currach', distance, side, setback, { turn, eaves: 0.2 });
  set.sign('Fahan', 96, 1);
  set.sign('Slea Head', 2560, 1, { width: 2.6 });
  set.sign('Coumeenoole', 3860, 1, { width: 2.6 });
  yield;
  yield* roadWalls(c, set);
  yield* fieldWalls(c, set);
  yield* hedges(c, set);
  crags(c, ledges, 0xb9bcbd);
  bales(c, [HAY], 40);
  yield* set.finishSteps();
}

// Every field has its dry-stone wall, up to where the hill begins. A side that two fields share is built once.
function* fieldWalls(c, set) {
  const { route } = c, { land } = route, wall = set.repeated('dryWallFar', 420), built = new Set();
  for (const { xs, zs } of land.parcels) {
    for (let i = 0; i < xs.length; i++) {
      const j = (i + 1) % xs.length, dx = xs[j] - xs[i], dz = zs[j] - zs[i], length = Math.hypot(dx, dz), count = Math.max(1, Math.round(length / 3));
      const key = Math.round((xs[i] + xs[j]) / 4) + ',' + Math.round((zs[i] + zs[j]) / 4);
      if (built.has(key)) continue;
      built.add(key);
      for (let k = 0; k < count; k++) {
        const [ax, az, bx, bz] = [k, k + 1].flatMap((n) => [xs[i] + (dx * n) / count, zs[i] + (dz * n) / count]), x = (ax + bx) / 2, z = (az + bz) / 2, p = route.project(x, z);
        // Fallen stones leave gaps, and the wall beside the road is one of its own.
        if (p.offset < p.width / 2 + 3 || p.offset > 240 || c.random() < 0.05 || !c.free(x, z, 0.8)) continue;
        const a = route.heightAt(ax, az, p.distance), b = route.heightAt(bx, bz, p.distance), run = length / count;
        wall(x, (a + b) / 2 - 0.12, z, Math.atan2(-dz, dx), { roll: Math.atan2(b - a, run), scale: 0.92, stretch: run / 3 / 0.92, tint: STONE });
        c.reservations.push({ x, z, sx: 0.9, sz: 0.9 });
        if (p.offset < 34) for (const t of [0.25, 0.75]) route.obstacles.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, radius: 0.42 });
      }
      yield;
    }
  }
}

function* roadWalls(c, set) {
  const { route } = c, near = set.repeated('dryWall', 62), far = set.repeated('dryWallFar', 420), gate = set.repeated('gate', 260);
  for (const [from, to, side, height] of roadside)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + 1.5 + 0.25 * Math.sin(d / 17)), ({ a, b, x, y, z, along, slope, run, i }) => {
      if (c.farmLanes.some(([mouth]) => Math.hypot(mouth.x - x, mouth.z - z) < 3.8)) return;
      const solid = () => {
        for (const t of [0.25, 0.75]) route.obstacles.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, radius: 0.42 });
        c.reservations.push({ x, z, sx: 1.3, sz: 1.3 });
      };
      if (height > 0.8 && i % 29 === 14) {
        gate(x, y, z, along + (side > 0 ? 0 : Math.PI), { roll: side > 0 ? slope : -slope, scale: 0.78 });
        return solid();
      }
      const angle = along + (i % 2 ? Math.PI : 0), roll = i % 2 ? -slope : slope, scale = height * (0.96 + 0.08 * Math.sin(i * 2.3));
      near(x, y - 0.1, z, angle, { roll, scale, stretch: run / 3 / scale, tint: STONE });
      far(x, y - 0.12, z, angle, { roll, scale: scale * 0.94, stretch: run / 3 / scale / 0.94, tint: STONE });
      solid();
    });
}

function* hedges(c, set) {
  const { route, random } = c, gorse = set.repeated('gorse', 190, true), fuchsia = set.repeated('fuchsia', 190, true);
  for (let d = 20; d < route.length - 10; d += 2.6) {
    if (d % 60 < 3) yield;
    const side = random() < 0.62 ? 1 : -1, off = 3.2 + random() ** 2 * 26, p = route.sample(d), { x, y, z } = c.at(d, side * (p.width / 2 + off));
    // Fuchsia grows by the houses and gorse out on the hill.
    const sheltered = houses.some(([, at]) => Math.abs(at - d) < 130), size = 0.75 + 0.75 * random();
    if (random() > (sheltered ? 0.5 : 0.42) || route.fieldAt(x, z, d).weight > 0.4 || !c.free(x, z, size * 0.7) || route.project(x, z, d).offset < p.width / 2 + 2.2 + size * 0.6) continue;
    (sheltered && random() < 0.7 ? fuchsia : gorse)(x, y - 0.08, z, random() * 6.28, { scale: size });
    c.reservations.push({ x, z, sx: size * 0.8, sz: size * 0.8 });
  }
}

// [model, distance, side, setback, turn, paint]
const houses = [
  ['cottage', 124, 1, 7, 0.1, 0], ['farmhouse', 168, 1, 15, -0.1, 0], ['byre', 200, 1, 12, 0.4, 0], ['cottage', 300, 1, 20, 0.15, 1], ['farmhouse', 520, 1, 24, 0, 1],
  ['cottage', 1204, 1, 14, 0, 2], ['byre', 1230, 1, 16, 0.2, 0], ['farmhouse', 1543, 1, 16, 0.1, 3], ['cottage', 1700, 1, 15, -0.1, 0], ['byre', 1728, 1, 20, 0.3, 0], ['farmhouse', 1838, 1, 24, 0, 4], ['cottage', 1880, 1, 18, 0.1, 3],
  ['farmhouse', 3735, 1, 22, 0.1, 0], ['cottage', 3790, 1, 11, 0, 5], ['farmhouse', 3840, 1, 9, 0, 1], ['byre', 3872, 1, 10, 0.2, 0], ['cottage', 3926, 1, 14, 0.2, 2], ['farmhouse', 3995, -1, 14, 0, 3], ['cottage', 4056, 1, 16, 0, 0],
  ['cottage', 4210, 1, 8, 0.1, 1], ['farmhouse', 4256, 1, 14, -0.1, 0], ['cottage', 4401, 1, 14, 0, 5], ['byre', 4430, 1, 15, 0.2, 0], ['cottage', 4485, 1, 9, 0.1, 2], ['farmhouse', 4612, 1, 18, 0, 4],
];
// [from, to, side, height]
const roadside = [
  [44, 760, -1, 0.95], [60, 880, 1, 1], [1040, 1390, 1, 0.95], [1060, 1980, -1, 0.9], [1430, 2220, 1, 1], [2010, 2560, -1, 0.72], [2270, 2620, 1, 0.9],
  // Only a low wall keeps the cars from the sea around the head.
  [2600, 3420, -1, 0.62], [3440, 4300, -1, 0.85], [3560, 4520, 1, 0.95], [4330, 5180, -1, 0.7], [4560, 5190, 1, 0.9],
];
const ledges = [[2580, 2880, 1, 4, 12, 1.9], [2930, 3420, 1, 4, 14, 2.6], [2960, 3400, 1, 14, 40, 3.6], [2620, 3380, -1, 7, 24, 2.6, 0.6], [4560, 5200, 1, 6, 30, 1.8, 0.5], [860, 960, 1, 5, 20, 1.6], [1010, 1080, 1, 5, 20, 1.6]];
