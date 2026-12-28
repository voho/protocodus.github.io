import { farmDrive } from '../../architecture/driveways.js';
import { gradeLane } from '../../architecture/hillside.js';
import { STUBBLE } from '../../geology/surface.js';
import { bales, builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { courtyards, pergola } from './borghi.js';
import { biancane } from './crete.js';
import { poderi } from './poderi.js';
import { botteghe } from './botteghe.js';
import { sentieri } from './sentieri.js';
import { models } from './models.js';

const limewash = [0xf7e3c4, 0xd79a6f, 0xede0c4, 0xd7b068], shutters = [0xadc2aa, 0xb58468, 0x7e9f94, 0xd2c495];

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, models);
  const dress = (i, name) => ({ wall: name === 'house' ? limewash[i % 4] : 0xffffff, shutter: shutters[(i * 3) % 4] });

  // The farm at the start, and the chapel across the road from it.
  pergola(set.beside('podere', 34, 1, 13, { paint: dress(1, 'podere'), turn: 0.12 }), 1);
  set.beside('fienile', 62, 1, 11, { turn: -0.25 });
  set.beside('chapel', 92, -1, 3.9, { turn: -0.54 });
  yield;
  // San Martino in Grania, on the outside of the long bend.
  set.sign('San Martino', 452, 1);
  set.beside('house', 486, 1, 3.4, { paint: dress(2, 'house') });
  set.beside('casale', 522, 1, 9, { paint: dress(0, 'casale'), turn: -0.05 });
  pergola(set.beside('podere', 562, 1, 6.5, { paint: dress(3, 'podere') }), -1);
  set.beside('house', 584, 1, 12.5, { paint: dress(1, 'house'), turn: 0.1 });
  set.beside('fienile', 505, -1, 2.6, { turn: 0.05 });
  set.beside('pozzo', 530, -1, 2.6, { turn: -0.74, eaves: 0.2, cutBank: true });
  set.beside('house', 552, -1, 2.8, { paint: dress(0, 'house') });
  // Beyond the last house a break in the trees reveals the ruined pieve.
  const ruin = set.place('pieve', 345, -447, 0.42, { y: 43.1, eaves: 0.06 });
  ruin.reserve(-3.2, 12.4, 8.7, 6.8);
  for (const [x, w, h] of [[-5.22, 1.33, 5], [-2.77, 1.76, 4.77], [4.25, 1.15, 5.86]])
    ruin.quad('ivy', 0xaaa879, [x - w, -0.5, 10.02], [x + w, -0.5, 10.02], [x + w, h, 9.91], [x - w, h, 9.91], 1, 1, 270);
  yield;
  // Lonely farms, each at the end of its cypress avenue.
  for (const [distance, side, setback, name, turn, i] of farms) {
    const f = set.beside(name, distance, side, setback, { paint: dress(i, name), turn, sink: 0.2, cutBank: distance === 1690 });
    const door = f.map([0, 0, set.box(name).max.z + 1]), p = c.route.sample(distance);
    const gate = c.at(distance, side * (p.width / 2 + 7));
    farmDrive(c, distance + 4, side * setback, [door.x, door.z], gate);
    if (distance === 1690 || distance === 2996)
      gradeLane(c, gate, { ...door, y: door.y - .08 });
    yield;
  }
  set.beside('fienile', 3024, 1, 24, { turn: 0.3 });
  set.beside('fienile', 1226, -1, 44, { turn: -0.4 });
  // Torre a Castello, the hamlet under the old tower.
  set.sign('Torre a Castello', 4404, 1);
  set.beside('casale', 4424, -1, 12, { paint: dress(2, 'casale'), turn: 0.2 });
  const tower = set.beside('tower', 4496, 1, 9, { paint: dress(0, 'tower') });
  const door = tower.map([0, 0, 3.6]);
  const gate = set.beside('portale', 4496, 1, 2.4, {
    plan: [[-2.26, 0, 0.42, 0.54], [2.26, 0, 0.42, 0.54]],
  });
  farmDrive(c, 4500, 9, [door.x, door.z], gate.origin);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const u = s * (4.37 + 3.4 * i), h = gate.ground(u, 0);
    gate.box('rubble', 0xf0dcbd, u, h + 0.37, 0, 3.44, 2.28, 0.42);
    gate.box('barrel', 0xe7be96, u, h + 1.56, 0, 3.44, 0.14, 0.58);
    gate.box('stone', 0xd59871, u + s * 1.6, h + 0.49, 0, 0.51, 2.58, 0.56);
    gate.reserve(u, 0, 1.72, 0.32, true);
  }
  set.beside('house', 4526, -1, 2.4, { paint: dress(1, 'house') });
  set.beside('house', 4532, 1, 5, { paint: dress(3, 'house'), turn: -0.08 });
  set.beside('chapel', 4552, 1, 6.5, { turn: 0.37 });
  set.beside('house', 4574, 1, 3.4, { paint: dress(2, 'house') });
  set.beside('podere', 4596, 1, 9, { paint: dress(0, 'podere') });
  set.beside('fienile', 4602, -1, 2.6);
  yield;
  // Gateposts where the avenues leave the road.
  for (const [distance, side] of farms)
    for (const along of [-2.6, 2.6]) set.beside('pillar', distance + along, side, 1.6, { eaves: 0 });
  yield* courtyards(c, set);
  biancane(c, set);
  poderi(c, set);
  yield* botteghe(c, set, models);
  bales(c, [STUBBLE]);
  yield* sentieri(c, set);
  yield* set.finishSteps();
}

// [distance, side, setback, model, turn, paint]
const farms = [[1204, -1, 50, 'podere', 0.3, 2], [1690, 1, 26, 'casale', 0, 1], [2432, 1, 46, 'podere', -0.2, 0], [2996, 1, 26, 'casale', 0.1, 3], [3232, 1, 42, 'podere', 0.2, 2], [3790, -1, 34, 'casale', 0.1, 0]];
