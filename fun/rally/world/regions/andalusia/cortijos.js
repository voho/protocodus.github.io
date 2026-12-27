import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, parkCar, resident, shopSign } from '../../architecture/neighbours.js';
import { clothesline } from './doorways.js';
import { models } from './models.js';
import { bench, canopy, patio } from './patios.js';

const olive = 0x526132, green = 0x3c674c, brick = 0x9e442f;
const white = 0xfff0cc, blue = 0x2d5872;

function pottery(f, x, z, glaze, size = 1) {
  f.at(x, 0, z).model(models.tinaja, { clay: glaze }, size);
}

function crates(f, tiers) {
  for (let i = 0; i < tiers; i++) f.at(0, i * 0.334, 0, i % 2 ? 0.012 : 0).model(models.cajon, { crate: i % 3 ? green : olive });
}

function ladder(f, length, reach, rungs) {
  const rung = (s, t) => [s * (0.344 - t * 0.122), t * length, (1 - t) * reach + 0.043];
  for (const s of [-1, 1]) f.rod('boards', 0x98633e, rung(s, 0), rung(s, 1), 0.042, 0.034, 6);
  for (let i = 0; i < rungs; i++) {
    const t = (i + 1) / (rungs + 1);
    f.rod('boards', i % 2 ? 0xb87d46 : 0xc49961, rung(-1, t), rung(1, t), 0.026, 0.026, 5);
  }
}

// A tiny raised loggia for the old stone rollers. The ground falls by
// two metres across this wing, hence the stone base and the iron guard.
function stoneMill(c, set, tile, f) {
  const gallery = f.at(0, -0.407, 8.812);
  patio(set, gallery, -7.609, -2.144, 3.564, 0xebcc9f);
  gallery.at(-5.525, 0.012, 1.747, -0.402).model(models.rulos);
  gallery.box('lime', white, -4.862, 0.272, 0.092, 5.436, 0.687, 0.269);
  gallery.box('stone', 0xbd8558, -4.862, 0.658, 0.105, 5.498, 0.106, 0.319);
  for (const x of [-7.462, -2.299]) {
    gallery.box('lime', white, x, 0.418, 3.401, 0.32, 0.867, 0.32);
    gallery.box('stone', 0xc68155, x, 0.909, 3.401, 0.385, 0.126, 0.385);
  }
  gallery.box('metal', 0x342f24, -4.881, 0.813, 3.401, 5.041, 0.06, 0.067);
  for (let i = 0; i < 21; i++) gallery.box('metal', 0x382f24, -7.168 + i * 0.229, 0.407, 3.401, 0.027, 0.824, 0.04);
  gallery.box('lime', white, -7.46, 0.246, 1.637, 0.251, 0.534, 3.265);
  gallery.box('stone', 0xc68155, -7.46, 0.557, 1.637, 0.287, 0.088, 3.265);
  for (let i = 0; i < 11; i++) tile(gallery, -6.596 + i * 0.27, 2.347, 0.014, i % 2 ? 61 : 64, 0.268);
  for (let i = 0; i < 3; i++)
    gallery.box('stone', 0xd7b991, -2.732, -0.112 - i * 0.14, 0.491 + i * 0.311, 1.179, 0.876, 0.336);
  resident(c, gallery.at(-3.078, 0.007, 2.067, -0.692), 'stand', { shirt: 0xdd9c45 });
  // The cut on the uphill side makes a level shoulder for the hatch.
  parkCar(c, f.at(8.117, -0.055, 10.705, -1.467), { model: 'hatch', colour: 0x6a9496, level: true });
  const stall = f.at(4.594, -0.058, 8.841);
  stall.at(0, 0.825, 0.092).model(models.vitrina, { trim: olive });
  canopy(stall.at(0, 2.761, 0), 2.11, 0.696);
  stall.at(1.37, 0, 0.666).model(models.naranjo, { clay: 0xac5731 });
  pottery(stall, -1.333, 0.467, brick, 1.161);
  pottery(stall, -0.728, 0.592, 0xd88c55, 0.865);
  resident(c, stall.at(-0.02, -0.029, 1.207, -0.278), 'stand', { shirt: 0x607b59 });
  resident(c, f.at(0, 3.414, -4.945), 'window', { width: 0.766, height: 1.077 });
}

function loadingYard(c, set, tile, f) {
  const pickup = f.at(-10.216, -0.052, 10.647, 1.456);
  if (parkCar(c, pickup, { model: 'pickup', colour: 0xe3d6b3, level: true })) {
    // Corrugated pickup bed at 0.87 m, between the side rails.
    for (const x of [-0.359, 0.359]) for (const z of [-1.144, -1.612, -2.081])
      crates(pickup.at(x, 0.858, z), x < 0 && z < -1.674 ? 1 : 2);
  }
  const yard = f.at(-5.102, -0.071, 8.845);
  // A pallet and two shorter stacks by the driver's door.
  for (const x of [-0.54, 0, 0.54]) yard.box('boards', 0x96673b, x, 0.004, 0.742, 0.149, 0.198, 0.978);
  for (let i = 0; i < 6; i++)
    yard.box('boards', 0xd7a56c, 0, 0.124, 0.325 + 0.165 * i, 1.398, 0.044, 0.153);
  for (const x of [-0.338, 0.338]) for (const z of [0.488, 0.971])
    crates(yard.at(x, 0.145, z), (x > 0 ? 2 : 3) + (z > 0.5 ? 0 : 1));
  resident(c, yard.at(-1.315, -0.012, 1.084, 0.564), 'stand', { shirt: 0xb25e33 });
  for (let i = 0; i < 3; i++) tile(yard, -0.561 + i * 0.489, 1.838, -0.026, i % 2 ? 64 : 60, 0.478);

  const quay = f.at(0, -0.358, 8.815);
  patio(set, quay, 2.213, 7.656, 2.47, 0xd19c69);
  quay.box('lime', white, 4.931, 0.173, 0.089, 5.427, 0.446, 0.258);
  quay.at(4.763, 0, 0.028).model(models.parra);
  bench(c, quay.at(4.623, 0, 0.542), 0x725336, 0x82a5a2, 0xf2d594);
  quay.at(6.934, 0, 0.887).model(models.naranjo, { clay: 0xc86d36 });
  pottery(quay, 2.785, 0.643, 0xb0693a);
  quay.box('lime', white, 5.546, 0.232, 2.371, 4.197, 0.519, 0.212);
  quay.box('stone', 0xbb704d, 5.546, 0.546, 2.371, 4.269, 0.122, 0.269);
  // Steps run beside the entrance, clear of the two rut lines crossing it.
  for (let i = 0; i < 7; i++)
    quay.box('stone', 0xe3c9a8, 2.871, -1.119 - i * 0.173, 2.606 + i * 0.266, 1.323, 1.916, 0.281);
  ladder(f.at(11.636, -2.152, 9.036), 5.073, 1.163, 16);
}

function mill(c, set, tile, f, museum) {
  const label = museum ? 'Almazara' : 'Cooperativa';
  f.box('stone', 0xf4dbb2, 0, 4.646, 8.823, 3.249, 0.776, 0.117);
  shopSign(c, f.at(0, 4.646, 8.895), label, 3.173, 0.709, { ink: white, back: museum ? green : brick });
  if (museum) stoneMill(c, set, tile, f);
  else loadingYard(c, set, tile, f);
}

function cottageSteps(c, f, x, z, n, rise, length) {
  for (let i = 0; i < n; i++) {
    f.box('stone', i % 2 ? 0xdab889 : 0xe8cda3, x, -0.436 - (i + 1) * rise,
      z + 0.276 * (i + 0.5), 1.558 + 0.033 * i, 0.872, 0.317);
  }
  c.drives.push({ a: f.map([x, 0, z]), b: f.map([x, 0, z + length]), radius: 0.997 });
}

function lakeside(c, set, f) {
  const door = f.at(0, 0.031, 3.613), garden = door.at(0, 0.201, 0);
  patio(set, door, -4.43, -1.994, 2.094, 0xeacfaf);
  cottageSteps(c, door, -3.139, 2.124, 3, 0.107, 2.641);
  patio(set, garden, -1.988, 4.59, 2.143);
  door.at(-4.066, 0, 0.618).model(models.maceta, { clay: blue, bloom: 0xec4061 }, 1.513);
  cafeTable(c, garden.at(-0.372, 0.007, 1.044, -0.117), { colour: blue });
  garden.at(1.449, 0, 1.496).model(models.naranjo, { clay: 0xaf5c32 });
  bicycle(garden.at(3.128, 0, 0.612, 0.069), { paint: 0x386745, basket: true });
  clothesline(f.at(-4.702, 0.43, 0, -Math.PI / 2), 3);
  const window = f.at(4.742, 0.916, -0.686, Math.PI / 2);
  window.model(models.vitrina, { trim: 0x7d492d });
  for (const x of [-1.008, 1.008]) {
    window.box('paintedWood', blue, x, 0.776, 0.033, 0.576, 1.486, 0.109);
    for (const y of [0.208, 0.716, 1.304]) window.box('paintedWood', 0x506d83, x, y, 0.101, 0.548, 0.065, 0.045);
  }
  for (const x of [-0.343, 0.024, 0.393])
    window.at(x, 0.046, 0.165).model(models.maceta, { clay: 0xb25331, bloom: x > 0 ? 0xdb285a : white });
}

function oliveFarm(c, set, f) {
  const door = f.at(0, 0.036, 3.621), shade = door.at(1.525, 0.081, 0);
  patio(set, door, -3.352, -0.304, 2.887, 0xe8c8a4);
  cottageSteps(c, door, -1.743, 2.924, 3, 0.118, 3.624);
  patio(set, shade, -1.832, 1.894, 2.894, 0xe7be96);
  shade.model(models.parra);
  bench(c, shade.at(-0.115, 0.007, 0.562), green, 0xf0af51);
  shade.at(0.448, 0.458, 0.591).model(models.panCesto, {}, 0.812);
  pottery(shade, 1.129, 1.074, 0xae663a, 1.024);
  pottery(shade, 1.484, 0.551, 0xce8551, 0.846);
  bicycle(door.at(-2.87, 0, 1.479, Math.PI / 2), { paint: 0xa5352c, bags: true });
  crates(shade.at(0.993, 0, 2.294, -0.252), 2);
  crates(shade.at(0.229, 0, 2.509, -0.159), 1);
  // A pair of narrow shutters on each small end window.
  for (const sign of [-1, 1]) {
    const flank = f.at(sign * 3.511, 4.017, 0, sign * Math.PI / 2);
    for (const x of [0.301, 1.426]) {
      flank.box('paintedWood', blue, x, 0.44, 0.052, 0.363, 0.903, 0.148);
      for (const y of [0.145, 0.74]) flank.box('metal', 0x353330, x, y, 0.143, 0.273, 0.028, 0.029);
    }
    flank.box('stone', 0xc37948, 0.864, -0.041, 0.133, 0.972, 0.079, 0.365);
    for (const x of [0.593, 1.077]) flank.at(x, -0.006, 0.149).model(models.maceta, { clay: brick, bloom: white }, 0.816);
  }
}

export function* cortijos(c, set, tile) {
  for (const { name, f, distance } of set.houses) {
    if (name !== 'cortijo' && distance !== 640 && distance !== 4704) continue;
    const farm = f.at(0, 0, 0, 0, 210);
    if (name === 'cortijo') mill(c, set, tile, farm, distance === 1262);
    else if (distance === 640) lakeside(c, set, farm);
    else oliveFarm(c, set, farm);
    yield;
  }
}
