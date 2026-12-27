import { bicycle } from '../../architecture/bicycle.js';
import { resident } from '../../architecture/neighbours.js';
import { frontage } from './footways.js';
import { models } from './models.js';

// The front doors occupy the *first* bay, well up or down the hill from
// the centre of each footprint. Heights measured at the footways, in street
// order. Raise the uphill end out of the pavement and expose a little plinth
// at the opposite corner, as on a stepped row of actual village houses.
export const thresholds = {
  3146: [0.59, 0.66, 0.66, 0.71, 0.39, 0.69],
  3218: [0.52, 0.32, 0.33, 0.58, 0.51],
  3286: [0.73, 0.69, 0.78, 0.55, 0.61, 0.53, 0.56, 0.49, 0.73, 0.69, 0.78, 0.58, 0.62, 0.5, 0.5, 0.45, 0.48, 0.41],
  3226: [0.05, 0.02, 0.1, 0.03, 0.24, 0.16, 0.24, 0.04, 0.02],
  3322: [0.23, 0, 0.16, 0.12, 0, 0, 0],
};

const firstBay = { casaA: 1.6, casaB: 8.6 / 3, casaC: 1.45, casaD: 1.75, casaE: 9.4 / 3 };
const cobalt = 0x265387, teal = 0x2a695f, clay = 0xc36d42, brick = 0x9f4e3a;
const glazes = [cobalt, teal, clay, 0x8c5138, 0x31677e];
const weave = [0x953c38, 0x39677e, 0xaa7234, 0x486454];
const wools = [0xf8e8ce, 0xe9d9a8, 0xefe9dc];

// The scattered upper row sits well behind the pavement. Put the sill
// just clear of the higher doorpost and let the plinth take the gradient.
export function terraceHouse(c, set, name, distance, side, setback, paint) {
  const box = set.box(name);
  const position = c.at(distance, side * (c.route.sample(distance).width / 2 + setback + box.max.z));
  const level = set.frame(position.x, 0, position.z, position.angle - side * Math.PI / 2);
  const door = -firstBay[name];
  const y = Math.max(level.ground(0, box.max.z + 0.3),
    level.ground(door - 0.76, 3.742), level.ground(door + 0.76, 3.742)) + 0.069;
  const f = set.beside(name, distance, side, setback, { paint, eaves: 0.3, y });
  const drop = Math.max(0.113, 0.037 - f.ground(door, 4.443));
  const count = Math.min(5, Math.max(1, Math.round(drop / 0.185)));
  for (let i = 0; i < count; i++) {
    f.box('stone', 0xead6b2, door, -0.483 - i * drop / count, 3.798 + i * 0.307,
      1.418 + i * 0.052, 1.032, 0.339, 210);
  }
  c.drives.push({ a: f.map([door, 0, 3.624]), b: f.map([door, 0, 4.179 + count * 0.307]), radius: 0.853 });
}

// Signed chainages pick out individual households on either side of the
// street. Leave the narrowest pavements to the people walking past.
const windowWatchers = [3149, 3162, 3241, 3298, 3358, 3399, 3419, -3280, -3361];
const balconyWatchers = [3221, 3234, 3330, 3391, -3262, -3273, -3341, -3353];
const doorstep = [3170, 3227, 3251, 3323, 3341, 3411, -3255, -3289, -3333];
const bicycles = [3162, 3298, -3267, -3361];
const shades = [3155, 3178, 3234, 3251, 3290, 3335, 3350, 3375, 3405, -3230, -3267, -3289, -3347, -3369];
const blankets = [3149, 3227, 3330, 3335, 3391, 3405, -3262, -3347];

// A small stone landing joins each recessed doorway to the sloping kerb.
function landing(c, f, u) {
  const { off, width } = frontage(c, f, u, 3.64);
  const reach = Math.min(0.963, Math.max(0.292, off - width + 0.21));
  const front = frontage(c, f, u, 3.64 + reach);
  const rise = 0.04 - front.floor;
  const n = Math.min(3, Math.max(1, Math.ceil(rise / 0.204)));
  for (let i = 0; i < n; i++) {
    const depth = 0.085 + reach + (n - 1 - i) * 0.245;
    const h = 0.04 - rise * (n - 1 - i) / n;
    f.box('stone', 0xe2c7a2, u, h - 0.492, 3.553 + depth / 2, 1.404 - 0.034 * i, 0.984, depth);
  }
  if (reach > 0.5) f.box('cloth', 0x815833, u, 0.051, 3.843, 0.856, 0.022, 0.387);
}

// The little shelf keeps two wheels, a jar or a pot level on a steep lane.
function shelf(c, f, u, width, depth = 0.57) {
  const v = 3.628 + depth / 2;
  const y = Math.max(...[-1, 0, 1].map(s => frontage(c, f, u + s * width * 0.46, v).floor)) + 0.059;
  f.box('lime', 0xf0e4c9, u, y - 0.567, v, width - 0.043, 1.026, depth);
  f.box('stone', 0xc98b63, u, y - 0.058, v, width, 0.116, depth + 0.046);
  return f.at(u, y, v);
}

function letterBox(f, x, paint) {
  f.box('metal', paint, x, 1.276, 3.704, 0.317, 0.347, 0.158);
  f.box('metal', 0x302a23, x, 1.431, 3.726, 0.357, 0.066, 0.198);
  f.box('plain', 0x181a1b, x, 1.365, 3.788, 0.237, 0.023, 0.014);
  f.box('metal', 0xcab58c, x, 1.239, 3.789, 0.153, 0.056, 0.013);
}

function flowerWall(f, x, paint, k) {
  for (let i = 0; i < 2; i++) {
    const slot = f.at(x + (i && k % 2 ? 0.181 : 0), 1.118 + i * 0.683, 3.765);
    slot.box('metal', 0x39362e, 0, 0.11, -0.07, 0.23, 0.049, 0.23);
    slot.model(models.maceta, { clay: glazes[k % 5], bloom: i ? 0xfff1d6 : paint.bloom }, i ? 0.843 : 1);
  }
}

function blind(f, x, k) {
  // A traditional rolled reed blind hangs from the upper lintel.
  const length = 0.594 + 0.17 * (k % 4);
  const screen = f.at(x, 5.193, 3.734);
  screen.quad('cloth', 0xbb9061, [-0.517, 0, 0], [0.517, 0, 0], [0.517, -length, 0.065], [-0.517, -length, 0.065]);
  for (const u of [-0.349, 0.349])
    screen.rod('cloth', 0x786146, [u, 0, 0.014], [u, -length, 0.082], 0.012, 0.01, 4);
  screen.rod('boards', 0xcd9d62, [-0.546, -length, 0.082], [0.546, -length, 0.082], 0.072, 0.072, 8);
}

function coverlet(f, x, k) {
  const cloth = f.at(x, 4.038, 4.233);
  const point = (t, h) => [(t - 0.5) * 1.087, -h * 0.735, (0.023 + 0.017 * Math.cos(t * 19)) * (0.55 + h)];
  const main = weave[k % 4], cream = wools[k % 3];
  for (let i = 0; i < 7; i++) {
    const a = i / 7, b = (i + 1) / 7;
    const tint = i === 0 || i === 6 ? cream : main;
    for (const [low, high, colour] of [[0, 0.721, tint], [0.721, 0.794, cream], [0.794, 0.926, main], [0.926, 1, cream]])
      cloth.quad('cloth', colour, point(a, low), point(a, high), point(b, high), point(b, low));
    cloth.quad('cloth', tint, point(a, 0), point(b, 0), [(b - 0.5) * 1.087, -0.015, -0.104], [(a - 0.5) * 1.087, -0.015, -0.104]);
  }
}

function washing(f, k) {
  // On flat roofs the line is behind the parapet and clear of the stair.
  const line = f.at(0, 6.2, 1.147, k % 2 ? 0.128 : -0.175);
  for (const x of [-2.49, 2.49])
    line.rod('metal', 0x60645a, [x, -0.072, 0], [x, 2.289, 0], 0.037, 0.029, 6);
  linens(line, k);
}

// Brackets put this clothesline clear of the lower wall and plants.
export function clothesline(wall, k) {
  const line = wall.at(0, 0, 0.593);
  for (const x of [-2.49, 2.49]) {
    line.box('metal', 0x544e41, x, 2.214, -0.287, 0.049, 0.047, 0.678);
    line.rod('metal', 0x514b43, [x, 1.768, -0.593], [x, 2.194, -0.039], 0.022, 0.022, 5);
  }
  linens(line, k);
}

function linens(line, k) {
  const y = x => 1.994 + 0.037 * x * x;
  for (let i = 0; i < 8; i++) {
    const a = 4.98 * i / 8 - 2.49, b = a + 4.98 / 8;
    line.rod('cloth', 0x604e37, [a, y(a), 0], [b, y(b), 0], 0.011, 0.011, 4);
  }
  for (const [x, width, drop, hue] of [[-2.13, 1.294, 1.062, wools[k % 3]], [-0.69, 0.633, 0.746, weave[k % 4]],
    [0.056, 0.671, 0.886, 0xb8c3bc], [0.906, 1.243, 1.081, k % 2 ? 0xf3ebd7 : 0xe1b76a]]) {
    const p = (t, down) => {
      const u = x + width * t;
      return [u + down * 0.12, y(u) - drop * down, down * (0.17 + 0.099 * Math.sin(17 * t + k))];
    };
    for (let i = 0; i < 7; i++) {
      const a = i / 7, b = (i + 1) / 7;
      line.quad('cloth', hue, p(a, 0), p(a, 0.9), p(b, 0.9), p(b, 0));
      line.quad('cloth', 0xebe4cc, p(a, 0.9), p(a, 1), p(b, 1), p(b, 0.9));
    }
  }
}

export function* doorways(c, set, tile) {
  let east = 1, west = 2, back = 1;
  for (const { f: wall, name, distance, setback, side, paint } of set.houses) {
    const bay = firstBay[name];
    if (!bay) continue;
    const f = wall.at(0, 0, 0, 0, 170);
    const street = setback < 3, remote = distance === 640 || distance === 4704;
    const number = street ? (side > 0 ? (east += 2) - 2 : (west += 2) - 2) : back++;
    const key = street ? side * Math.round(distance) : 0;
    const door = -bay, lintel = door + 0.956;
    f.box('lime', 0xefe6d4, lintel, 1.609, 3.634, 0.285, 0.285, 0.079);
    tile(f, lintel, 1.609, 3.677, number, 0.263);
    f.box('metal', 0xbf9a58, door + 0.407, 1.058, 3.426, 0.071, 0.174, 0.032);
    f.rod('metal', 0xdaaf5b, [door + 0.407, 1.056, 3.437], [door + 0.407, 1.056, 3.491], 0.044, 0.039, 6);
    if (name !== 'casaD' && number % 3 !== 1) letterBox(f, door - 0.992, glazes[(number + 2) % 5]);
    if (street) {
      landing(c, f, door);
      if (doorstep.includes(key)) {
        const x = name === 'casaE' ? 1.43 : 0.197;
        const z = 4.131, ground = frontage(c, f, x, z);
        if (ground.off > 1.16) resident(c, f.at(x, ground.floor - 0.022, z, side * 0.39));
      }
      if (bicycles.includes(key)) {
        const x = name === 'casaB' ? 2.391 : 1.52;
        bicycle(shelf(c, f, x, 1.931, 0.765).at(0, 0, 0.137), { paint: glazes[number % 5], basket: number % 3 === 0, reverse: side > 0 });
      } else if ([3155, 3189, 3227, 3251, 3341, 3399, 3411, -3246, -3273, -3289, -3333, -3353].includes(key)) {
        const x = name === 'casaB' ? 2.762 : name === 'casaE' ? -1.261 : 1.815;
        const shelfTop = shelf(c, f, x, 1.27, 0.678);
        shelfTop.at(-0.253, 0, 0).model(models.tinaja, { clay: number % 2 ? clay : brick }, 0.897);
        shelfTop.at(0.322, 0, 0.092).model(models.maceta, { clay: cobalt, bloom: paint.bloom }, 1.143);
      }
    }
    const rack = name === 'casaB' || name === 'casaE' ? 1.496 : 0.382;
    if (!remote && !doorstep.includes(key) && (!street || number % 3 !== 2) && ![-3238, 3367].includes(key))
      flowerWall(f, rack, paint, number);
    if (windowWatchers.includes(key) || (remote && name === 'casaD'))
      resident(c, f.at(bay, 3.85, 3.692), 'window', { width: 0.877, height: 1.265 });
    else if (shades.includes(key) || (!street && name !== 'casaE' && name !== 'casaC' && number % 3 === 0))
      blind(f, bay, number);
    if (name === 'casaA' || name === 'casaC') {
      if (balconyWatchers.includes(key) || (!street && number % 5 === 2)) {
        const x = (name === 'casaC' ? bay : -bay) - 0.307;
        resident(c, f.at(x, 3.021, 3.856, 0.23 * (side || 1)), 'stand', { shirt: [0xf4ddbd, 0x5586a0, 0xc85b3d][number % 3] });
      }
      if (blankets.includes(key) || (!street && number % 2)) coverlet(f, -bay, number);
    } else if (name === 'casaD') {
      if ([3178, 3315, -3246].includes(key) || (!street && number % 2)) washing(f, number);
      if (key === -3325 || key === 3375) resident(c, f.at(-1.28, 6.215, 2.93, side * 0.38));
    }
    yield;
  }
}
