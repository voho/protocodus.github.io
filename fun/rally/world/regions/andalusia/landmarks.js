import { farmDrive } from '../../architecture/driveways.js';
import { gradeLane } from '../../architecture/hillside.js';
import { builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { layLake } from '../lake.js';
import { azulejos } from './azulejos.js';
import { cortijos } from './cortijos.js';
import { doorways, terraceHouse, thresholds } from './doorways.js';
import { footways, steps } from './footways.js';
import { models } from './models.js';
import { plazuelas } from './plazuelas.js';
import { subida } from './subida.js';
import { terraces } from './terraces.js';

const petals = [0xe33d65, 0xd82771, 0xb6294d, 0xe06597, 0xc13e99];
const canvas = [0x53756b, 0xb66940, 0x487082, 0xbe8f57, 0x414f55];
const casas = ['casaA', 'casaE', 'casaC', 'casaB', 'casaD', 'casaA', 'casaB', 'casaE'];
// Whitewash is never quite the same white, and a painted skirt keeps off the splashes.
const lime = [0xffffff, 0xfbf6ea, 0xf6f2e6, 0xfffaf0], skirts = [0xffffff, 0xd9b25a, 0x8fa3b0, 0xc9a07a, 0xffffff], doors = [0xffffff, 0x9fb08a, 0xc08a6a, 0x8aa0b8];

export function* landmarks(c) {
  yield* stageFurniture(c);
  layLake(c, { x: 1100, z: -900 });
  yield;
  const set = builder(c, models);
  const dress = (i) => ({
    wall: lime[i % 4], base: skirts[(i * 3) % 5], door: doors[i % 4],
    bloom: petals[i % 5], canvas: canvas[(i * 3) % 5], shutter: canvas[i % 5],
  });
  const row = (from, to, side, first, setback = 1.3) => set.street(from, to, side, (i) => {
    const k = first + i;
    return { name: casas[(k * 3) % 8], paint: dress(k), setback: setback + [0, 0.5, 0.2][k % 3], gap: k % 6 === 5 ? 1.8 : -0.1, eaves: 0.3, sink: -(thresholds[from][i] ?? 0) };
  });
  const terrace = (spots) => {
    for (const [distance, side, setback, k] of spots) terraceHouse(c, set, casas[k % 8], distance, side, setback, dress(k));
  };

  // Zahara de la Sierra. The road turns under the first houses and becomes their street.
  set.sign('Zahara de la Sierra', 3058, 1);
  row(3146, 3196, 1, 0, 1.6);
  row(3218, 3254, 1, 6);
  yield;
  const church = set.beside('church', 3270, 1, 5.5, { eaves: 0.2, sink: -0.25 });
  church.model(models.plaza);
  set.solid(church, 6.98, 9.51, 3.47, 2.21);
  row(3286, 3420, 1, 9);
  yield;
  row(3226, 3292, -1, 2);
  row(3322, 3372, -1, 12);
  yield;
  // One roof above the other, up to the foot of the crag.
  terrace([[3158, 1, 13, 3], [3170, 1, 15, 6], [3182, 1, 12, 0], [3232, 1, 13, 1], [3244, 1, 15, 4], [3302, 1, 13, 2], [3312, 1, 15, 7], [3323, 1, 12, 5], [3334, 1, 14, 1], [3345, 1, 13, 6], [3357, 1, 15, 3], [3368, 1, 12, 0]]);
  terrace([[3310, 1, 25, 4], [3322, 1, 27, 0], [3336, 1, 25, 3], [3348, 1, 27, 6], [3240, -1, 13, 4], [3252, -1, 15, 1], [3266, -1, 13, 7]]);
  set.sign('Zahara de la Sierra', 3446, -1, { reverse: true });
  yield;
  yield* footways(c);
  // The Nasrid keep on the rock over the village.
  const rock = c.at(3444, 78), { land } = c.route;
  const keep = set.place('keep', rock.x, rock.z, rock.angle - Math.PI / 2, { y: Math.max(rock.y, land.height(rock.x, rock.z)) + 38, eaves: 0.5 });
  keep.model(models.limestone);
  yield;
  // Cut into the slope behind each courtyard. Align the entrance to the
  // gate, where the road to the mill ends, rather than the top of the hill.
  for (const [d, side, setback, turn, entry] of [[1262, -1, 26, 0.25, 1256], [4452, 1, 16, -0.15, 4437]]) {
    const depth = set.box('cortijo').max.z;
    const at = c.at(d, side * (c.route.sample(d).width / 2 + setback + depth));
    const level = set.frame(at.x, 0, at.z, at.angle - side * Math.PI / 2 + turn);
    const y = level.ground(0, 9.1) - (side < 0 ? 0.361 : 0.183);
    const f = set.beside('cortijo', d, side, setback, { turn, y, cutBank: true });
    const gate = f.map([0, 0, 8.67]);
    // Meet the entrance almost squarely. The inside of the bend must clear
    // both the balcony foundations and their stairs on the downhill side.
    const bend = f.map([2.037 * side, 0, side < 0 ? 20.813 : 17.127]);
    farmDrive(c, entry + 4, side * setback, [gate.x, gate.z], bend);
    // Carry the drive over the drainage hollow below the first mill.
    // The second already climbs most of the way before the bend.
    bend.y = Math.max(y - 2.04, c.route.heightAt(bend.x, bend.z));
    if (side < 0) gradeLane(c, c.at(entry, side * (c.route.sample(entry).width / 2 + 2.9)), bend);
    gradeLane(c, bend, { ...gate, y: y - .06 });
  }
  set.beside('casaE', 640, 1, 5, { paint: dress(1), eaves: 0.3 });
  set.beside('casaD', 4704, 1, 7, { paint: dress(3), eaves: 0.3, sink: -0.095 });
  yield;
  // Whitewashed kerbstones stand along the drops, as on every mountain road of the Sierra.
  const kerb = set.repeated('kerb', 260);
  for (const [from, to, side] of drops)
    yield* set.along(from, to, 2.6, (d) => side * (c.route.sample(d).width / 2 + 0.85), ({ x, y, z, along, slope }) => {
      kerb(x, y - 0.06, z, along, { roll: slope });
      c.route.obstacles.push({ x, z, radius: 0.3 });
    });
  yield;
  crags(c, [[2920, 3060, -1, 5, 16, 2.6], [3432, 3560, 1, 7, 30, 3.4], [3440, 3540, 1, 34, 80, 5], [3600, 3790, 1, 5, 26, 2.8], [3990, 4170, 1, 9, 34, 3], [4240, 4330, 1, 12, 30, 2.6], [4830, 4938, 1, 12, 34, 3]], 0xe6dccb);
  // Agaves and prickly pears along the walls, dwarf palms on the open slopes.
  const agave = set.repeated('agave', 150, true), pear = set.repeated('pricklyPear', 110, true), palm = set.repeated('palmito', 120, true);
  for (let d = 12; d < c.route.length - 12; d += 5 + 12 * c.random()) {
    const p = c.route.sample(d), side = c.random() < 0.5 ? -1 : 1, group = c.random();
    const [put, size, count] = group < 0.42 ? [palm, 1.3, 3] : group < 0.8 ? [agave, 1.05, 2] : [pear, 1.15, 1];
    const from = c.at(d, side * (p.width / 2 + 3 + 9 * c.random() ** 1.5));
    for (let i = 0; i < count; i++) {
      const x = from.x + (c.random() - 0.5) * 3.4 * (count - 1), z = from.z + (c.random() - 0.5) * 3.4 * (count - 1), q = c.route.project(x, z, d);
      const scale = size * (0.7 + 0.6 * c.random());
      if (q.offset - q.width / 2 < 1.4 + scale || !c.free(x, z, 1)) continue;
      put(x, c.route.heightAt(x, z, q.distance) - 0.03, z, c.random() * 6.28, { scale });
      c.reservations.push({ x, z, sx: 0.8, sz: 0.8 });
      c.route.obstacles.push({ x, z, radius: scale * 0.7, drag: 1.4 });
    }
  }
  steps(c, set);
  // The upper barrio rounds the spur above the first hairpin. The streets
  // follow the contour, with little stone aprons at the front of the houses.
  for (const [heading, houses] of [
    [-1.76, [[-916, -321, 0], [-918, -312, 4], [-920, -304, 3]]],
    [-1.81, [[-901, -332, 6], [-903, -323, 2], [-905, -314, 1], [-908, -303, 4]]],
    // Set the last door back from the lower row's roof and leave
    // a walkable landing as the alley turns up the hillside.
    [-1.98, [[-882, -357, 2], [-886, -348, 3], [-890, -339, 0], [-891.6, -327.96, 4]]],
    [-1.68, [[-869, -371, 0], [-870, -363, 6], [-872, -352, 1]]],
    [-1.86, [[-856, -365, 4], [-859, -357, 0], [-861, -349, 3], [-864, -339, 2]]],
  ]) {
    for (const [x, z, k] of houses) {
      const name = casas[k], b = set.box(name);
      const f = set.place(name, x, z, heading, { paint: dress(k), eaves: 0.3, cutBank: true });
      const w = b.max.x - b.min.x + 0.45;
      const base = Math.min(-1.4, f.ground(-w / 2, 5.3), f.ground(w / 2, 5.3)) - 0.65;
      f.box('rubble', 0xdbcdb4, 0, (base - 0.19) / 2, 4.42, w, -base - 0.19, 1.71, 620);
      f.box('stone', 0xf3ebd5, 0, -0.12, 4.46, w + 0.1, 0.15, 1.77, 620);
    }
    yield;
  }
  yield* terraces(c, set);
  const { tile, mural } = azulejos(c, set);
  yield* doorways(c, set, tile);
  yield* plazuelas(c, set, tile, mural);
  yield* cortijos(c, set, tile);
  yield* subida(c, set, keep, church);
  yield* set.finishSteps();
}

const drops = [[322, 460, 1], [690, 860, 1], [1290, 1500, 1], [2010, 2140, 1], [2230, 2420, -1], [2560, 2610, -1], [2900, 3090, 1], [3376, 3440, -1], [3452, 3700, -1], [3960, 4140, -1], [4600, 4800, -1]];
