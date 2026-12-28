import { farmDrive } from '../../architecture/driveways.js';
import { gradeLane, stairLane } from '../../architecture/hillside.js';
import { builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { enclosures, terraces } from './restanques.js';
import { approaches, sheepGate } from './chemins.js';
import { market } from './marche.js';
import { models } from './models.js';

const shutters = [0xffffff, 0xb4c4d6, 0xc8b8d8, 0xc6d0b0, 0xe0d8c8], stones = [0xffffff, 0xf8f0e0, 0xf2e8d8, 0xfaf4ea];

function shadeTerrace(house) {
  // Grapevines on the timber crosspieces of the farm terrace.
  for (const [x, tint] of [[1.63, 0xd8db9e], [3.36, 0xe7eea2], [5.4, 0xd8de8b]])
    house.quad('ivy', tint, [x - 1.86, 2.89, 4.12], [x + 1.86, 2.89, 4.12],
      [x + 2.3, 2.84, 7.56], [x - 2.3, 2.84, 7.56], 1, 1, 218);
  for (const x of [0.6, 6.4])
    house.quad('ivy', 0xd1d890, [x - 1.13, -0.22, 7.45], [x + 1.13, -0.22, 7.45],
      [x + 1.61, 2.81, 7.48], [x - 1.61, 2.81, 7.48], 1, 1, 218);
}

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, models), { route } = c;
  const dress = (i) => ({ wall: stones[i % 4], shutter: shutters[(i * 3) % 5] });

  // The last houses of Gordes.
  set.beside('houseB', 22, -1, 2.6, { paint: dress(0), eaves: 0.2 });
  set.beside('houseA', 34, 1, 2.6, { paint: dress(2), eaves: 0.2 });
  set.beside('houseA', 35, -1, 3.4, { paint: dress(4), eaves: 0.2 });
  set.beside('chapelle', 54, -1, 5.2, { turn: -0.5, cutBank: true });
  set.place('houseB', -135, 23, 1.94, { paint: dress(4), scale: 0.88 });
  set.place('houseA', -143, 6, 1.61, { paint: dress(2) });
  set.beside('houseB', 70, -1, 4.1, { paint: dress(2), eaves: 0.2 });
  set.beside('cabanon', 63, 1, 4.6, { turn: 0.22, paint: dress(1) });
  shadeTerrace(set.beside('mas', 84, 1, 6, { paint: dress(3) }));
  const spring = set.beside('fontaine', 83, -1, 2.26, {
    y: c.at(83, -7.2).y - 0.14, cutBank: true, eaves: 0.47, turn: -0.08,
  });
  spring.box('stone', 0xebe0c6, 0, -0.85, -0.3, 7.3, 1.81, 6.84);
  spring.reserve(0, -0.3, 3.97, 3.61);
  spring.box('rubble', 0xf7eccf, 0, -0.42, -3.58, 8.28, 2.68, 0.51);
  spring.box('stone', 0xffedcd, 0, 0.97, -3.58, 8.34, 0.14, 0.61);
  spring.reserve(0, -3.58, 4.12, 0.27, true);
  const corner = set.beside('houseC', 94, -1, 3, { paint: dress(1), eaves: 0.2 });
  const wallFace = corner.at(-3.19, 0, 0, -Math.PI / 2);
  wallFace.quad('ivy', 0xe2e7b5, [-0.24, -0.64, 0], [3.5, -0.64, 0], [3.5, 6.74, 0], [-0.24, 6.74, 0], 1, 1, 218);
  set.beside('houseA', 106, -1, 5, { paint: dress(3), eaves: 0.2 });
  set.beside('houseA', 111, 1, 5, { paint: dress(4), eaves: 0.2 });
  set.sign('Gordes', 128, -1, { reverse: true });
  yield;
  // Farms along the road, where the survey has them.
  for (const [distance, side, setback, name, turn, i] of farms) {
    const f = set.beside(name, distance, side, setback, { paint: dress(i), turn, cutBank: [958, 3180, 4586].includes(distance) || name === 'distillerie' });
    if (name === 'mas') shadeTerrace(f);
    // At the roadside cabanon the entire drive is shorter than five
    // metres. Keep the elbow outside its porch and clear of the bench.
    const door = f.map([name === 'cabanon' ? -.831 : 0, 0, set.box(name).max.z + .6]);
    const p = route.sample(distance), elbow = Math.min(5, (setback - .6) / 2);
    const gate = c.at(distance, side * (p.width / 2 + elbow));
    farmDrive(c, distance + 4, side * setback, [door.x, door.z], gate);
    if (distance === 4586) {
      // The iron gate is below an eight-metre rise. Walk up the steps,
      // bring the farm vehicles in along the contour from the upper bend.
      const turn = c.at(4636, -14.1), apron = f.map([4.32, -.085, 8.86]);
      farmDrive(c, 4649, -14, [apron.x, apron.z], turn);
      gradeLane(c, turn, apron);
      stairLane(c, gate, { ...door, y: door.y - .08 }, { start: 2.26, width: 2.26, toeCut: .27, warm: true });
    }
    yield;
  }
  // Shepherds' huts of dry stone.
  for (const [distance, side, setback, scale] of [[214, 1, 9, 1], [222, 1, 15, 0.8], [468, 1, 8, 1.1], [716, -1, 9, 1], [806, -1, 11, 0.85], [1348, 1, 7, 1], [1560, 1, 9, 0.9], [4330, -1, 16, 1.1]])
    set.beside('borie', distance, side, setback, { scale, eaves: 0.1, turn: 0.2 });
  // Sénanque stands 480 m further down its valley than it really does, so that the
  // cliff road looks down on it all the way and the hairpins go round it.
  set.sign('Sénanque', 1972, 1, { width: 2.6 });
  // Face the apse and dormitory across the lavender, as on the approach
  // from Gordes. The cloister sits on a level terrace above the stream.
  // Fit the footings to the nave, transept, cloister and enclosed
  // garden separately. Leave the west approach at the meadow's grade.
  set.place('abbey', -641, -2022, 1.98, {
    eaves: .4, y: 21.3, cutBank: true,
    plan: [[-9.6, 0, 10.4, 7.24], [7.6, 0, 7.6, 11.55],
      [-7.69, 21.6, 19.31, 14.4], [-33.5, 22, 6.5, 14]],
  });
  yield;
  yield* market(c, set, models);
  yield* approaches(c, set);
  yield* terraces(c, set);
  yield* enclosures(c, set);
  const wall = set.repeated('dryWall', 62), far = set.repeated('dryWallFar', 420);
  for (const [from, to, side, height] of walls)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + 1.35 + 0.25 * Math.sin(d / 17)), (segment) => {
      if (side < 0 && sheepGate(set, segment)) return;
      const { a, b, x, y, z, along, slope, run, i } = segment;
      if (c.farmLanes.some(([mouth]) => Math.hypot(mouth.x - x, mouth.z - z) < 3.6)) return;
      const angle = along + (i % 2 ? Math.PI : 0), roll = i % 2 ? -slope : slope, scale = height * (0.96 + 0.08 * Math.sin(i * 2.3));
      const stretch = run / Math.cos(slope) / (3 * scale);
      wall(x, y - 0.1, z, angle, { roll, scale, stretch });
      // The distant wall is drawn from its front face. Centre it within
      // the detailed wall even where consecutive stones face opposite ways.
      const centre = 0.2 * scale * 0.94;
      far(x + Math.sin(angle) * centre, y - 0.12, z + Math.cos(angle) * centre, angle,
        { roll, scale: scale * 0.94, stretch: stretch / 0.94 });
      for (const t of [0.25, 0.75]) route.obstacles.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, radius: 0.42 });
      c.reservations.push({ x, z, sx: 1.3, sz: 1.3 });
    });
  crags(c, cliffs, 0xfff4e2);
  yield* set.finishSteps();
}

// [distance, side, setback, model, turn, paint]
const farms = [
  [391, 1, 14, 'cabanon', 0, 1], [536, -1, 20, 'mas', 0.2, 0], [600, 1, 30, 'mas', -0.2, 2], [742, -1, 34, 'mas', 0.1, 3], [958, -1, 26, 'mas', 0, 1],
  [2872, -1, 13, 'mas', 0.15, 2], [3180, 1, 4, 'cabanon', 0, 0], [4236, -1, 12, 'cabanon', 0.2, 3], [4486, 1, 6.8, 'distillerie', 0.36, 0],
  [4586, -1, 26, 'mas', 0.1, 0], [4900, -1, 9, 'cabanon', -0.2, 1],
];
// [from, to, side, height]
const walls = [
  [132, 206, 1, 1], [140, 380, -1, 0.95], [232, 384, 1, 1.05], [400, 460, 1, 0.9], [412, 528, -1, 1], [482, 592, 1, 1], [548, 730, -1, 0.95], [610, 800, 1, 1.05], [756, 946, -1, 1], [820, 1010, 1, 1],
  [972, 1170, -1, 1.05], [1030, 1160, 1, 0.95], [1250, 1420, -1, 0.9], [1640, 1900, -1, 0.62], [1930, 2080, -1, 0.62], [2110, 2330, -1, 0.62], [2400, 2600, -1, 0.62], [3400, 3560, 1, 0.62], [3960, 4080, 1, 0.8],
];
const cliffs = [[1790, 2020, 1, 4, 10, 2.2], [2030, 2620, 1, 4, 9, 2.6], [2040, 2600, 1, 12, 34, 4.2], [2740, 2900, 1, 5, 16, 2], [3370, 3560, -1, 6, 20, 2.2], [3740, 3900, -1, 7, 26, 2.8]];
