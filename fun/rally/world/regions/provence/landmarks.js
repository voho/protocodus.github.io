import { farmDrive } from '../../architecture/driveways.js';
import { builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { models } from './models.js';

const shutters = [0xffffff, 0xb4c4d6, 0xc8b8d8, 0xc6d0b0, 0xe0d8c8], stones = [0xffffff, 0xf8f0e0, 0xf2e8d8, 0xfaf4ea];

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, models), { route } = c;
  const dress = (i) => ({ wall: stones[i % 4], shutter: shutters[(i * 3) % 5] });

  // The last houses of Gordes.
  set.beside('houseB', 22, -1, 2.6, { paint: dress(0), eaves: 0.2 });
  set.beside('houseA', 34, 1, 2.6, { paint: dress(2), eaves: 0.2 });
  set.beside('mas', 84, 1, 6, { paint: dress(3) });
  set.beside('houseC', 94, -1, 3, { paint: dress(1), eaves: 0.2 });
  set.beside('houseA', 106, -1, 5, { paint: dress(3), eaves: 0.2 });
  set.sign('Gordes', 128, -1, { reverse: true });
  yield;
  // Farms along the road, where the survey has them.
  for (const [distance, side, setback, name, turn, i] of farms) {
    const f = set.beside(name, distance, side, setback, { paint: dress(i), turn });
    const door = f.map([0, 0, set.box(name).max.z + 0.6]), p = route.sample(distance);
    farmDrive(c, distance + 4, side * setback, [door.x, door.z], c.at(distance, side * (p.width / 2 + 5)));
    yield;
  }
  // Shepherds' huts of dry stone.
  for (const [distance, side, setback, scale] of [[214, 1, 9, 1], [222, 1, 15, 0.8], [468, 1, 8, 1.1], [716, -1, 9, 1], [806, -1, 11, 0.85], [1348, 1, 7, 1], [1560, 1, 9, 0.9], [4330, -1, 16, 1.1]])
    set.beside('borie', distance, side, setback, { scale, eaves: 0.1, turn: 0.2 });
  // Sénanque stands 480 m further down its valley than it really does, so that the
  // cliff road looks down on it all the way and the hairpins go round it.
  set.sign('Sénanque', 1972, 1, { width: 2.6 });
  set.place('abbey', -622, -2027, 0.42, { eaves: 0.4 });
  yield;
  const wall = set.repeated('dryWall', 62), far = set.repeated('dryWallFar', 420);
  for (const [from, to, side, height] of walls)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + 1.35 + 0.25 * Math.sin(d / 17)), ({ a, b, x, y, z, along, slope, run, i }) => {
      if (c.farmLanes.some(([mouth]) => Math.hypot(mouth.x - x, mouth.z - z) < 3.6)) return;
      const angle = along + (i % 2 ? Math.PI : 0), roll = i % 2 ? -slope : slope, scale = height * (0.96 + 0.08 * Math.sin(i * 2.3));
      wall(x, y - 0.1, z, angle, { roll, scale, stretch: run / 3 / scale });
      far(x, y - 0.12, z, angle, { roll, scale: scale * 0.94, stretch: run / 3 / scale / 0.94 });
      for (const t of [0.25, 0.75]) route.obstacles.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, radius: 0.42 });
      c.reservations.push({ x, z, sx: 1.3, sz: 1.3 });
    });
  crags(c, cliffs, 0xfff4e2);
  yield* set.finishSteps();
}

// [distance, side, setback, model, turn, paint]
const farms = [
  [391, 1, 14, 'cabanon', 0, 1], [536, -1, 20, 'mas', 0.2, 0], [600, 1, 30, 'mas', -0.2, 2], [742, -1, 34, 'mas', 0.1, 3], [958, -1, 26, 'mas', 0, 1],
  [2872, -1, 13, 'mas', 0.15, 2], [3180, 1, 4, 'cabanon', 0, 0], [4236, -1, 12, 'cabanon', 0.2, 3], [4586, -1, 26, 'mas', 0.1, 0], [4900, -1, 9, 'cabanon', -0.2, 1],
];
// [from, to, side, height]
const walls = [
  [132, 206, 1, 1], [140, 380, -1, 0.95], [232, 384, 1, 1.05], [400, 460, 1, 0.9], [412, 528, -1, 1], [482, 592, 1, 1], [548, 730, -1, 0.95], [610, 800, 1, 1.05], [756, 946, -1, 1], [820, 1010, 1, 1],
  [972, 1170, -1, 1.05], [1030, 1160, 1, 0.95], [1250, 1420, -1, 0.9], [1640, 1900, -1, 0.62], [1930, 2080, -1, 0.62], [2110, 2330, -1, 0.62], [2400, 2600, -1, 0.62], [3400, 3560, 1, 0.62], [3960, 4080, 1, 0.8],
];
const cliffs = [[1790, 2020, 1, 4, 10, 2.2], [2030, 2620, 1, 4, 9, 2.6], [2040, 2600, 1, 12, 34, 4.2], [2740, 2900, 1, 5, 16, 2], [3370, 3560, -1, 6, 20, 2.2], [3740, 3900, -1, 7, 26, 2.8]];
