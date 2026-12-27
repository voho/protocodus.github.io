import { builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { cellar, churchyard, streets, washhouse } from './pavements.js';
import { shopkeepers } from './commerces.js';
import { vineyards } from './vignes.js';
import { models } from './models.js';

// Riquewihr and Hunawihr paint their plaster in every colour there is.
const plaster = [0xfff4dc, 0xe8b96a, 0xc7634a, 0xf0dcae, 0x8fae9c, 0xe39a6c, 0xd9c37a, 0xa9c0cf, 0xf3cfa8, 0xb9564a, 0xc9d3a4, 0xeee4d2];
const shutters = [0x5a7a5c, 0x8c3f32, 0x5d7f98, 0x7a5a3a, 0x3f6a5c, 0xb9a06a], tiles = [0xe2c4a4, 0xc9b49c, 0xf0c8a4, 0xb8a692];
const doors = [0x835131, 0x813e34, 0x44655c, 0x8e6344, 0x395774, 0x693f2c, 0x386340];
const canvas = [0x385c4c, 0x99392a, 0x395873, 0xb77633, 0x752c35];
// Keep the joinery separate. A wine grower and the family next door
// can have the same roof without sharing a sign, bench or awning.
const shapes = ['houseA', 'houseC', 'houseB', 'houseD', 'houseB', 'houseA', 'houseD', 'houseC'];
const homes = Object.fromEntries([...new Set(shapes)].map((name) =>
  [name, models[name].filter(({ slot }) => slot !== 'trade' && slot !== 'bench' && !slot?.startsWith('awning'))]));
const geraniums = [0xff513b, 0xff6ba5, 0xe22528, 0xff8862, 0xffeef6];

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, { ...models, ...homes });
  const dress = (i) => ({ wall: plaster[(i * 5) % 12], door: doors[i % 7], shutter: shutters[(i * 7) % 6], roof: tiles[(i * 3) % 4], awning: canvas[i % 5], bloom: geraniums[(i * 3) % 5] });
  // `first` picks where in the lists above a row of houses begins.
  const row = (from, to, side, first, setback = 1.5) => set.street(from, to, side, (i) => {
    const k = first + i, name = shapes[k % shapes.length];
    return { name, paint: dress(k), setback: setback + [0, 0.4, 0.15, 0.6][k % 4], gap: k % 5 === 4 ? 2.4 : 0.1 };
  });

  // Riquewihr: under the wall of houses, round the hairpin and down the high street to the Dolder.
  set.sign('Riquewihr', 1008, 1);
  row(1062, 1142, -1, 0, 2);
  yield;
  row(1196, 1318, -1, 3);
  row(1214, 1304, 1, 9);
  yield;
  // The houses behind them, up the slope and over the roofs.
  for (const [distance, side, setback, k] of [[1072, -1, 17, 5], [1090, -1, 20, 2], [1106, -1, 16, 9], [1124, -1, 19, 4], [1216, -1, 17, 6], [1236, -1, 20, 11], [1256, -1, 16, 0], [1276, -1, 19, 13], [1298, -1, 17, 8]])
    set.beside(shapes[k % 8], distance, side, setback, { paint: dress(k), turn: k % 3 ? 0 : Math.PI / 2 });
  // At the turn the high street opens into a small square. Keep the two
  // gate piers solid, leaving the passage between them and the road clear.
  const gate = set.beside('dolder', 1338, 1, 1.8, {
    turn: Math.PI / 2 - 0.18, paint: { wall: 0xe9c98f, bloom: 0xee3746 }, cutBank: true,
    plan: [[-2.73, 0, 0.98, 3.2], [2.73, 0, 0.98, 3.2]],
  });
  gate.at(0, set.box('dolder').max.y - 0.2, 0).model(models.nest);
  const wing = gate.map([7.03, 0.18, -1.6]);
  set.place('houseB', wing.x, wing.z, gate.angle, { paint: dress(7), y: wing.y, cutBank: true });
  const inn = gate.map([12.7, 0.58, 9.6]);
  set.place('houseC', inn.x, inn.z, gate.angle - Math.PI / 2, { paint: dress(5), y: inn.y, cutBank: true });
  cellar(c, set);
  const fountain = c.at(1322, 7.7);
  set.place('fontaine', fountain.x, fountain.z, gate.angle - 0.38, { y: fountain.y, cutBank: true, eaves: 0.18 });
  set.sign('Riquewihr', 1372, -1, { reverse: true });
  yield;
  // Hunawihr below its walled church.
  set.sign('Hunawihr', 2936, 1);
  row(2952, 3052, 1, 5);
  row(2968, 3040, -1, 14);
  yield;
  row(3066, 3112, 1, 11);
  row(3140, 3186, 1, 2);
  set.sign('Hunawihr', 3204, -1, { reverse: true });
  yield;
  churchyard(c, set);
  washhouse(c, set);
  // Each cross overlooks a crest in the vines.
  for (const [distance, side] of [[1983, 1], [3717, -1]]) set.beside('calvary', distance, side, 2.4, { eaves: 0 });
  // The three castles of Ribeauvillé, where they stand on their ridge.
  for (const [latitude, longitude, scale, turn] of [[48.2046, 7.3047, 1, 0.6], [48.2058, 7.3063, 0.62, 2.2], [48.2093, 7.3022, 0.7, 4]]) {
    const { x, z } = c.route.land.local(latitude, longitude);
    set.frame(x, c.route.land.height(x, z) + 1, z, turn).model(models.castle, {}, scale);
  }
  // The first houses of Ribeauvillé.
  row(4520, 4580, 1, 7, 3);
  row(4540, 4580, -1, 1, 3);
  yield* vineyards(c, set, models);
  yield* shopkeepers(c, set, models);
  yield* streets(c, set);
  yield* set.finishSteps();
}
