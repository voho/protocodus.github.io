import { farmDrive } from '../../architecture/driveways.js';
import { STUBBLE } from '../../geology/surface.js';
import { bales, builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { models } from './models.js';

const limewash = [0xf7e3c4, 0xf0d6b0, 0xf3dcc8, 0xe8cda6], shutters = [0xffffff, 0xb9c6a4, 0xd9b99a, 0x9fb0a0];

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, models);
  const dress = (i, name) => ({ wall: name === 'house' ? limewash[i % 4] : 0xffffff, shutter: shutters[(i * 3) % 4] });

  // The farm at the start, and the chapel across the road from it.
  set.beside('podere', 34, 1, 13, { paint: dress(1, 'podere'), turn: 0.12 });
  set.beside('fienile', 62, 1, 11, { turn: -0.25 });
  set.beside('chapel', 92, -1, 3.2, { turn: 0.1 });
  yield;
  // San Martino in Grania, on the outside of the long bend.
  set.sign('San Martino', 452, 1);
  set.beside('house', 486, 1, 3.4, { paint: dress(2, 'house') });
  set.beside('casale', 522, 1, 9, { paint: dress(0, 'casale'), turn: -0.05 });
  set.beside('podere', 562, 1, 6.5, { paint: dress(3, 'podere') });
  set.beside('house', 588, 1, 4.2, { paint: dress(1, 'house'), turn: 0.1 });
  set.beside('fienile', 505, -1, 2.6, { turn: 0.05 });
  set.beside('house', 552, -1, 2.8, { paint: dress(0, 'house') });
  yield;
  // Lonely farms, each at the end of its cypress avenue.
  for (const [distance, side, setback, name, turn, i] of farms) {
    const f = set.beside(name, distance, side, setback, { paint: dress(i, name), turn, sink: 0.2 });
    const door = f.map([0, 0, set.box(name).max.z + 1]), p = c.route.sample(distance);
    farmDrive(c, distance + 4, side * setback, [door.x, door.z], c.at(distance, side * (p.width / 2 + 7)));
    yield;
  }
  set.beside('fienile', 3024, 1, 24, { turn: 0.3 });
  set.beside('fienile', 1226, -1, 44, { turn: -0.4 });
  // Torre a Castello, the hamlet under the old tower.
  set.sign('Torre a Castello', 4404, 1);
  set.beside('casale', 4424, -1, 12, { paint: dress(2, 'casale'), turn: 0.2 });
  set.beside('tower', 4496, 1, 9, { paint: dress(0, 'tower') });
  set.beside('house', 4526, -1, 2.4, { paint: dress(1, 'house') });
  set.beside('house', 4532, 1, 5, { paint: dress(3, 'house'), turn: -0.08 });
  set.beside('chapel', 4552, 1, 6.5);
  set.beside('house', 4574, 1, 3.4, { paint: dress(2, 'house') });
  set.beside('podere', 4596, 1, 9, { paint: dress(0, 'podere') });
  set.beside('fienile', 4602, -1, 2.6);
  yield;
  // Gateposts where the avenues leave the road.
  for (const [distance, side] of farms)
    for (const along of [-2.6, 2.6]) set.beside('pillar', distance + along, side, 1.6, { eaves: 0 });
  bales(c, [STUBBLE]);
  yield* set.finishSteps();
}

// [distance, side, setback, model, turn, paint]
const farms = [[1204, -1, 50, 'podere', 0.3, 2], [1690, 1, 26, 'casale', 0, 1], [2432, 1, 46, 'podere', -0.2, 0], [2996, 1, 26, 'casale', 0.1, 3], [3232, 1, 42, 'podere', 0.2, 2], [3790, -1, 34, 'casale', 0.1, 0]];
