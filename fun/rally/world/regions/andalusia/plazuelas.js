import { cafeTable, resident, shopSign } from '../../architecture/neighbours.js';
import { frontage } from './footways.js';
import { models } from './models.js';
import { bench, canopy, patio } from './patios.js';

const iron = 0x332f2c, pale = 0xfff8e4, ochre = 0xe9a853, brown = 0x553320;
const green = 0x33564b, blue = 0x355774, red = 0x914233;

// A terrace abuts an exposed gable. In this frame u runs along the wall,
// v faces downhill, and the pavement is on the "road" end of the u axis.
function terrace(c, set, f, road, depth, width, colour) {
  const edge = road * width, far = -road * 3.362;
  patio(set, f, Math.min(edge, far), Math.max(edge, far), depth);
  const steps = entranceSteps(c, f, edge, road, 0.873, 1.49);
  const pier = (x, z) => {
    f.box('lime', pale, x, 0.433, z, 0.291, 0.902, 0.291);
    f.box('stone', 0xd37f55, x, 0.916, z, 0.339, 0.105, 0.339);
  };
  const railing = (x1, z1, x2, z2, bays) => {
    const length = Math.hypot(x2 - x1, z2 - z1);
    const rail = f.at(x1, 0, z1, Math.atan2(z1 - z2, x2 - x1), 210);
    const run = length / bays;
    rail.box('lime', pale, length / 2, 0.079, 0, length, 0.212, 0.224);
    rail.box('stone', 0xce7953, length / 2, 0.208, 0, length, 0.066, 0.252);
    rail.box('metal', iron, length / 2, 0.856, 0, length, 0.051, 0.065);
    for (let i = 0; i < bays; i++) {
      if (i) pier(x1 + (x2 - x1) * i / bays, z1 + (z2 - z1) * i / bays);
      const n = Math.round(run / 0.165);
      for (let j = 1; j < n; j++)
        rail.box('metal', iron, (i + j / n) * run, 0.538, 0, 0.022, 0.616, 0.027);
    }
  };
  const a = edge - road * 0.14, b = far + road * 0.14, end = depth - 0.14;
  for (const [x, v] of [[a, end], [b, end], [b, 0.222], [a, 1.84]]) pier(x, v);
  railing(a, end, b, end, 3);
  railing(b, end, b, 0.222, 2);
  railing(a, 1.84, a, end, depth > 4 ? 2 : 1);
  // A low rail continues beside the flight on the street.
  const tail = edge + road * (steps.run - 0.11);
  f.rod('metal', iron, [tail, steps.low - 0.022, 1.592], [tail, steps.low + 0.813, 1.592], 0.028, 0.028, 6);
  f.rod('metal', iron, [edge, 0.828, 1.758], [tail, steps.low + 0.816, 1.592], 0.028, 0.028, 6);
  for (const u of [a, b]) f.at(u, 0.967, end).model(models.maceta, { clay: colour, bloom: u === b ? 0xf3dbbc : 0xe43856 }, 1.08);
}

function entranceSteps(c, f, edge, side, mid, width) {
  const p = frontage(c, f, edge, mid);
  const drop = Math.max(0.096, -p.level);
  const count = Math.min(5, Math.max(1, Math.round(drop / 0.161)));
  const run = Math.max(count * 0.291, p.off - p.width + 0.16);
  const rise = drop / (count + 1);
  for (let i = 0; i < count; i++) {
    const u = edge + side * run * (i + 0.5) / count, top = -(i + 1) * rise;
    f.box('stone', i % 2 ? 0xe5cc9d : 0xead8b9, u, top - 0.517, mid, run / count + 0.01, 1.034, width);
  }
  return { low: -count * rise, run };
}

function fascia(c, f, text, span, hue, style = 'serif') {
  f.box('paintedWood', brown, 0, 0, 0, span + 0.063, 0.614, 0.11);
  shopSign(c, f.at(0, 0, 0.062), text, span, 0.55, { ink: 0xffedc4, back: hue, style });
}

// A sign on wrought iron reads from the street as well as across the bar.
function hangingSign(c, wall, x, y, label, colour) {
  const f = wall.at(x, y, 0.007, Math.PI / 2);
  f.box('metal', iron, -0.731, 0.346, 0, 1.551, 0.049, 0.055);
  f.box('metal', iron, -0.046, 0.361, 0, 0.117, 0.688, 0.132);
  f.rod('metal', iron, [-0.047, 0.658, 0], [-0.817, 0.351, 0], 0.026, 0.021, 6);
  for (const a of [-0.328, -1.244]) f.rod('metal', iron, [a, 0.233, 0], [a, 0.342, 0], 0.022, 0.022, 6);
  f.box('boards', 0x67482a, -0.808, 0, 0, 1.226, 0.487, 0.097);
  for (const side of [-1, 1])
    shopSign(c, f.at(-0.808, 0, side * 0.058, side > 0 ? 0 : Math.PI), label, 1.174, 0.432, { back: colour, ink: 0xffefbf, style: 'sans' });
}

function stripedAwning(f, x, h, width, hue) {
  const shade = f.at(x, h, 0, 0, 210);
  for (const side of [-1, 1]) {
    const u = side * width * 0.44;
    shade.rod('metal', iron, [u, -0.08, 0.032], [u, -0.423, 1.238], 0.022, 0.022, 6);
    shade.rod('metal', iron, [u, -0.721, 0.052], [u, -0.423, 1.238], 0.021, 0.021, 6);
  }
  for (let i = 0; i < 13; i++) {
    const a = width * (i / 13 - 0.5), b = a + width / 13, m = (a + b) / 2;
    const colour = i % 2 ? 0xffedc9 : hue;
    shade.quad('cloth', colour, [a, 0, 0.01], [a, -0.415, 1.28], [b, -0.415, 1.28], [b, 0, 0.01]);
    shade.quad('cloth', colour, [a, -0.415, 1.28], [b, -0.415, 1.28], [b, -0.569, 1.29], [a, -0.569, 1.29]);
    shade.surface('cloth', colour, [[a, -0.569, 1.29], [m, -0.603, 1.294], [b, -0.569, 1.29]], [[0, 0], [0.5, 1], [1, 0]]);
  }
}

function display(f, tile, x, colour) {
  const bay = f.at(x, 0.853, 0.049, 0, 170);
  bay.model(models.vitrina, { trim: colour });
  for (let i = -3; i <= 3; i++) tile(bay, i * 0.188, -0.178, -0.012, i % 2 ? 62 : 59, 0.183);
  for (const s of [-1, 1]) {
    const u = s * 0.904;
    bay.box('paintedWood', colour, u, 0.809, 0.033, 0.387, 1.435, 0.082);
    for (let i = 0; i < 8; i++) bay.box('paintedWood', colour, u, 0.231 + i * 0.153, 0.091, 0.364, 0.05, 0.045);
  }
  return bay.at(0, 0.056, 0.197);
}

function bottles(f) {
  for (const [x, hue, neck] of [[-0.412, 0x623927, 0.362], [-0.223, 0x566138, 0.386], [0.222, 0x405037, 0.308], [0.382, 0x945529, 0.38]]) {
    const here = f.at(x, 0, 0, 0, 105);
    const top = neck * 0.63;
    here.rod('plain', hue, [0, 0, 0], [0, top, 0], 0.059, 0.058, 8);
    here.rod('plain', pale, [0, 0.069, 0], [0, 0.161, 0], 0.06, 0.06, 8);
    here.rod('plain', hue, [0, top, 0], [0, neck - 0.083, 0], 0.059, 0.024, 8);
    here.rod('plain', hue, [0, neck - 0.083, 0], [0, neck, 0], 0.023, 0.023, 8, 105, ochre);
  }
}

function menu(c, f, label) {
  for (const u of [-0.313, 0.313]) {
    f.box('boards', 0xb3764e, u, 0.62, 0, 0.054, 1.24, 0.071);
    f.rod('boards', brown, [u, 1.217, -0.031], [u, 0, -0.442], 0.034, 0.038, 4);
  }
  f.box('boards', 0xc98e56, 0, 0.688, 0.01, 0.652, 1.06, 0.082);
  f.box('plain', 0x2d3934, 0, 0.687, 0.054, 0.572, 0.984, 0.021);
  shopSign(c, f.at(0, 1.035, 0.073), label, 0.551, 0.177, { style: 'italic', rule: false, back: 0x2d3934, ink: 0xf5ebca });
  f.box('plain', 0xe6b885, 0, 0.916, 0.069, 0.398, 0.011, 0.009);
  for (const [i, name] of ['Jamón', 'Queso', 'Aceitunas', 'Tortilla'].entries())
    shopSign(c, f.at(0, 0.82 - i * 0.137, 0.073), name, 0.531, 0.123,
      { style: 'italic', rule: false, back: 0x2d3934, ink: i % 2 ? 0xe6d7bc : pale });
}

function bar(c, set, tile, wall) {
  const f = wall.at(-3.515, -0.123, 0, -Math.PI / 2, 210);
  terrace(c, set, f, 1, 4.77, 2.64, green);
  f.at(0.604, 0, 0.007).model(models.entrada, { trim: green });
  fascia(c, f.at(0.143, 3.412, 0.088), 'Bar del Olivo', 3.59, green);
  hangingSign(c, f, 2.816, 2.78, 'TAPAS', red);
  stripedAwning(f, -1.664, 2.953, 2.441, green);
  bottles(display(f, tile, -1.664, green));
  f.at(-2.817, 0.018, 0.922, -0.3).model(models.naranjo, { clay: 0xbd6e42 });
  menu(c, f.at(1.967, 0, 2.023, 1.057), 'Tapas');
  for (const [table, shade] of [[f.at(-1.772, 0.005, 3.031, -0.111), true], [f.at(0.984, 0.005, 3.247, 0.212), false]]) {
    cafeTable(c, table, { colour: shade ? 0x99523b : green, shade, drink: shade ? 'beer' : 'wine' });
    olives(table.at(0, 0.757, shade ? -0.177 : 0.045, 0, 95));
  }
  resident(c, f.at(-0.482, 0.017, 1.043, 0.442), 'stand', { shirt: 0xefe3d2 });
}

function cafe(c, set, tile, wall) {
  const f = wall.at(4.312, -0.586, 0, Math.PI / 2, 210);
  terrace(c, set, f, -1, 4.137, 2.55, blue);
  f.at(-0.606, 0, 0.007).model(models.entrada, { trim: blue });
  fascia(c, f.at(-0.202, 3.391, 0.087), 'Café de la Plaza', 3.977, blue, 'italic');
  hangingSign(c, f, -2.741, 2.767, 'CAFÉ', blue);
  canopy(f.at(1.664, 2.91, 0), 2.334, 0.929);
  const shelf = display(f, tile, 1.664, blue);
  shelf.at(-0.16, 0, -0.025).model(models.panCesto, {}, 0.772);
  shelf.at(0.287, 0, 0).model(models.maceta, { clay: red, bloom: 0xe2364b }, 0.772);
  f.at(2.789, 0.02, 0.721).model(models.naranjo, { clay: 0x4f7081 }, 0.863);
  cafeTable(c, f.at(-1.007, 0.005, 2.56, 0.123), { colour: 0xe0a44c, shade: true });
  cafeTable(c, f.at(1.637, 0.005, 2.556, -0.128), { colour: blue, people: 1 });
  resident(c, f.at(0.604, 0.018, 0.847, -0.557), 'stand', { shirt: 0xab5644 });
}

function olives(f) {
  f.rod('plain', 0xc77f50, [0, 0, 0], [0, 0.055, 0], 0.084, 0.123, 12, 95, 0x796229);
  for (let i = 0; i < 10; i++) {
    const t = i * 2.4, r = 0.027 * Math.sqrt(i), x = r * Math.cos(t), z = r * Math.sin(t);
    f.rod('plain', i % 3 ? 0x8e9028 : 0x34362a, [x, 0.049, z], [x + 0.007, 0.071, z], 0.021, 0.013, 5);
  }
}

function posada(c, set, tile, wall) {
  const f = wall.at(2.917, -0.565, 0, Math.PI / 2, 210);
  patio(set, f, -2.146, 2.578, 1.891, 0xe7d2a8);
  entranceSteps(c, f, -2.146, -1, 0.896, 1.536);
  const door = f.at(-0.569, 0, 0.081);
  door.box('stone', 0xe7d7b8, 0, 1.233, -0.015, 1.692, 2.567, 0.174);
  door.box('plain', 0x31271e, 0, 1.162, 0.076, 1.436, 2.357, 0.044);
  for (let i = 0; i < 8; i++) {
    const x = (i - 3.5) * 0.171;
    door.box('boards', i % 3 ? 0x925638 : 0x8a4c30, x, 1.153, 0.087, 0.167, 2.297, 0.086);
    for (const y of [0.191, 1.56, 2.094])
      door.rod('metal', iron, [x, y, 0.121], [x, y, 0.157], 0.032, 0.017, 5);
  }
  for (const x of [-0.133, 0.133]) {
    door.rod('metal', 0xbf8c4e, [x, 1.134, 0.128], [x, 1.134, 0.186], 0.078, 0.052, 8);
    door.rod('metal', 0xb88b4e, [x, 1.123, 0.19], [x, 0.976, 0.205], 0.013, 0.031, 7);
  }
  canopy(door.at(0, 2.947, -0.074), 2.282, 1.088);
  hangingSign(c, f, -2.457, 2.741, 'POSADA', red);
  for (let i = 0; i < 5; i++) tile(f, 1.026 + i * 0.241, 1.593, 0.031, i % 2 ? 61 : 64, 0.237);
  for (const [x, y] of [[1.14, 1.845], [1.856, 2.084]]) {
    f.box('metal', iron, x, y, 0.109, 0.226, 0.056, 0.316);
    f.at(x, y + 0.021, 0.146).model(models.maceta, { clay: blue, bloom: x > 1.5 ? 0xe73348 : pale });
  }
  bench(c, f.at(1.374, 0, 0.512), 0x58683f, 0xf6d5aa, 0x5d838d);
  f.box('lime', pale, 0.217, 0.149, 1.786, 4.73, 0.347, 0.212);
  f.box('stone', 0xd58555, 0.217, 0.347, 1.786, 4.782, 0.093, 0.277);
  for (const x of [-1.832, 2.264]) f.at(x, 0.386, 1.78).model(models.maceta, { clay: blue, bloom: 0xe63351 });
}

function aceite(c, set, tile, wall) {
  const f = wall.at(-4.312, 0.061, 0, -Math.PI / 2, 210);
  patio(set, f, -3.08, 2.48, 2.616, 0xecce9e);
  entranceSteps(c, f, 2.48, 1, 0.905, 1.639);
  f.at(0.868, 0, 0.047).model(models.entrada, { trim: 0x7d4834 });
  const sign = f.at(-1.619, 2.929, 0.102);
  sign.box('lime', 0xd7b582, 0, 0, -0.042, 2.851, 0.886, 0.159);
  shopSign(c, sign.at(0, 0, 0.051), 'Aceite de oliva', 2.763, 0.772, { back: 0xfff6d5, ink: 0x46562f, style: 'italic' });
  const counter = f.at(-1.386, 0, 0.419);
  counter.box('boards', 0x8f542b, 0, 0.452, 0, 1.774, 0.904, 0.583);
  counter.box('stone', 0xe6bf8c, 0, 0.927, 0, 1.878, 0.075, 0.711);
  for (let i = -3; i <= 3; i++) tile(counter, 0.222 * i, 0.698, 0.302, i % 2 ? 59 : 63, 0.218);
  bottles(counter.at(0.238, 0.964, 0.174));
  bottles(counter.at(0.136, 0.964, -0.112));
  counter.at(-0.598, 0.964, 0.015).model(models.tinaja, { clay: 0x7a803e }, 0.818);
  for (const x of [-2.316, -0.422])
    f.rod('boards', brown, [x, 1.618, 0.027], [x, 2.157, 0.92], 0.055, 0.054, 4);
  canopy(f.at(-1.37, 2.461, 0), 2.414, 0.918);
  f.at(-2.486, 0, 1.532).model(models.naranjo, { clay: ochre });
  f.at(1.964, 0, 2.051).model(models.tinaja, { clay: 0xd08243 }, 1.444);
  f.at(1.362, 0, 2.136).model(models.tinaja, { clay: 0x8b452a });
  resident(c, f.at(-0.423, 0.008, 1.569, -1.148), 'stand', { shirt: 0xc36241 });
  resident(c, f.at(-1.425, 0.008, 1.379, 1.918), 'stand', { shirt: 0xf1d1a2 });
}

// The bakery faces the bend. Its narrow footway has room for a shallow
// shelf; the fruiterer further uphill has space for a second tier.
function counter(c, tile, wall, fruit) {
  const f = wall.at(0, 0, 3.762, 0, 175);
  const trim = fruit ? blue : 0x80362c, label = fruit ? 'Frutería' : 'Panadería';
  f.at(0, 0.803, 0).model(models.vitrina, { trim });
  f.box('cloth', trim, 0, 2.227, 0.903, 2.257, 0.309, 0.033);
  shopSign(c, f.at(0, 2.227, 0.927), label, 2.234, 0.304, { back: trim, ink: pale });
  f.box('paintedWood', trim, 0, 0.069, 0.165, 1.648, 1.521, 0.603);
  f.box('stone', 0xeed4b0, 0, 0.858, 0.151, 1.754, 0.078, 0.672);
  for (let i = -3; i <= 3; i++) tile(f, i * 0.216, 0.621, 0.478, i % 2 ? 62 : 60, 0.213);
  if (fruit) {
    for (const [x, colour] of [[-0.372, 0xf48b15], [0.372, 0xd03925]])
      f.at(x, 0.894, 0.226).model(models.fruta, { fruit: colour });
    f.box('boards', 0xab7848, 1.194, 0.012, 0.224, 0.737, 0.974, 0.537);
    f.at(1.194, 0.498, 0.224).model(models.fruta, { fruit: 0xbace4d });
    const h = frontage(c, wall, 2.043, 4.161).floor;
    resident(c, wall.at(2.043, h - 0.023, 4.161, -0.477), 'stand', { shirt: 0xe6d5be });
  } else {
    for (const s of [-1, 1]) f.at(s * 0.359, 0.893, 0.259, s * 0.417).model(models.panCesto, {}, s > 0 ? 0.948 : 0.851);
  }
}

function plaza(c, wall) {
  const f = wall.at(0, -0.47, 0, 0, 210);
  bench(c, f.at(4.841, 0, 10.161), 0x75452c, 0xe6d1b3, 0x429599);
  f.at(9.584, 0, 8.119).model(models.naranjo, { clay: 0x487076 });
  resident(c, f.at(9.138, 0.014, 10.767, -0.488), 'stand', { shirt: 0xc06d33 });
}

function gable(f, mural, panel) {
  if (panel === 1) {
    mural(f.at(1.615, 2.829, 0), 1, 2.49);
  } else if (panel === 2) {
    mural(f.at(0.13, 3.124, 0), 2, 3.399);
    f.at(0.109, 0.914, 0.025).model(models.vitrina, { trim: 0x684d38 });
    for (const x of [-0.235, 0.182, 0.531]) f.at(x, 0.965, 0.202).model(models.maceta, { clay: blue, bloom: x > 0.3 ? pale : 0xe9426a });
    for (const x of [-0.89, 1.103]) {
      f.box('paintedWood', green, x, 1.704, 0.058, 0.578, 1.454, 0.126);
      for (const h of [1.207, 2.167]) f.box('paintedWood', 0x486658, x, h, 0.134, 0.576, 0.082, 0.066);
    }
  } else {
    mural(f.at(-0.174, 1.917, 0), 0, 3.952);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      const x = s * (2.315 + 0.401 * (i % 2)) - 0.174;
      const pot = f.at(x, 1.007 + i * 0.617, 0.174);
      pot.box('metal', iron, 0, 0.093, -0.092, 0.246, 0.069, 0.263);
      pot.model(models.maceta, { clay: [blue, ochre, red][i], bloom: i ? 0xed386b : pale }, 1.063);
    }
  }
}

// A roadside spring at the edge of town. The tiled splashback follows the
// round head of the arch, with a pair of bronze spouts over a stone trough.
function fuente(c, set, tile, wall) {
  const landing = wall.at(4.314, 0.482, 0, Math.PI / 2, 210);
  patio(set, landing, -2.682, 2.729, 1.685, 0xf2e5d0);
  entranceSteps(c, landing, -2.682, -1, 0.832, 1.631);
  bench(c, landing.at(1.418, 0, 0.552), 0x5c6041, 0xd48854);
  const f = landing.at(-1.179, 0, 0);
  const arch = (i, radius, depth) => [radius * Math.cos(i * Math.PI / 16),
    1.537 + radius * Math.sin(i * Math.PI / 16), depth];
  f.box('lime', 0xeee0c2, 0, 0.762, 0.051, 1.843, 1.564, 0.146);
  for (let i = 0; i < 16; i++) {
    f.surface('lime', 0xfff0d7, [[0, 1.531, 0.124], arch(i, 0.916, 0.124), arch(i + 1, 0.916, 0.124)],
      [[0.5, 0], [1, 1], [0, 1]]);
    const tint = i % 2 ? 0xcd8845 : 0xe7a25b;
    f.quad('stone', tint, arch(i, 0.851, 0.201), arch(i, 1.019, 0.201),
      arch(i + 1, 1.019, 0.201), arch(i + 1, 0.851, 0.201));
    f.quad('stone', tint, arch(i, 1.019, 0.201), arch(i, 1.019, -0.026),
      arch(i + 1, 1.019, -0.026), arch(i + 1, 1.019, 0.201));
  }
  for (let i = -3; i <= 3; i++) for (let j = 0; j < 5 - Math.abs(i); j++)
    tile(f, 0.225 * i, 1.143 + j * 0.223, 0.133, (i + j) % 2 ? 60 : 62, 0.221);
  f.box('stone', 0xe1c48f, 0, 0.244, 0.473, 2.383, 0.494, 0.92);
  f.box('metal', 0x57848d, 0, 0.498, 0.493, 2.124, 0.022, 0.686);
  f.box('stone', 0xf5ddb3, 0, 0.523, 0.869, 2.425, 0.137, 0.169);
  for (const s of [-1, 1]) {
    f.box('stone', 0xd78e50, s * 0.933, 0.995, 0.085, 0.169, 1.124, 0.233);
    f.box('stone', 0xf5ddb3, s * 1.132, 0.527, 0.396, 0.164, 0.138, 0.801);
    const x = s * 0.451;
    f.rod('metal', 0xb07d42, [x, 1.367, 0.116], [x, 1.367, 0.181], 0.102, 0.087, 9);
    f.rod('metal', 0xb28243, [x, 1.367, 0.17], [x, 1.347, 0.429], 0.044, 0.039, 7);
    const jet = t => [x, 1.348 - 0.842 * t * t, 0.413 + 0.282 * t];
    for (let j = 0; j < 5; j++) {
      const radius = 0.016 - j * 0.0015;
      f.rod('plain', j % 2 ? 0xb5d2cd : 0xe3f6e8, jet(j / 5), jet((j + 1) / 5), radius, radius - 0.0015, 4, 105);
    }
    f.rod('plain', 0xd1e4dc, [x, 0.505, 0.695], [x, 0.529, 0.695], 0.064, 0.026, 8, 105);
  }
  landing.at(2.404, 0, 1.219).model(models.tinaja, { clay: 0xc17b4a });
}

function balcony(c, wall) {
  // A deeper iron balcony above the passage facing the church.
  const f = wall.at(4.315, 3.062, 0, Math.PI / 2, 210);
  const deck = f.at(0.864, 0, 0);
  deck.box('stone', 0xe1bd89, 0, -0.088, 0.521, 2.873, 0.184, 1.057);
  deck.box('paintedWood', green, 0, 1.089, 0.017, 1.356, 2.189, 0.154);
  for (const x of [-0.971, 0.971]) {
    deck.box('paintedWood', green, x, 1.138, 0.044, 0.512, 2.132, 0.154);
    for (let i = 0; i < 11; i++) deck.box('paintedWood', 0x4d7864, x, 0.28 + i * 0.171, 0.132, 0.488, 0.044, 0.044);
    deck.rod('metal', iron, [x, -0.773, 0.011], [x, -0.145, 0.87], 0.033, 0.034, 6);
    deck.box('metal', iron, Math.sign(x) * 1.389, 0.486, 0.487, 0.045, 0.039, 0.995);
    deck.box('metal', iron, Math.sign(x) * 1.389, 0.993, 0.487, 0.045, 0.039, 0.995);
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++)
      deck.box('glass', 0x647376, s * 0.298, 0.705 + i * 0.533, 0.099, 0.534, 0.479, 0.027);
    for (let i = 0; i < 8; i++) deck.box('metal', iron, s * 1.389, 0.49, i * 0.14, 0.021, 1.024, 0.028);
  }
  for (const h of [0.119, 0.977]) deck.box('metal', iron, 0, h, 0.983, 2.817, 0.052, 0.056);
  for (let i = -9; i <= 9; i++) deck.box('metal', iron, 0.139 * i, 0.49, 0.983, 0.022, 1.024, 0.028);
  resident(c, deck.at(-0.561, 0.011, 0.547, -0.278), 'stand', { shirt: 0xc7503b });
  for (const x of [-1.147, 0.036, 0.626, 1.107])
    deck.at(x, 0, 0.761).model(models.maceta, { clay: red, bloom: x > 0.2 ? pale : 0xe9233c });
  f.at(-1.791, -1.555, 0.113).model(models.vitrina, { trim: 0x654a3f }, 0.879);
  for (const x of [-2.09, -1.627]) f.at(x, -1.51, 0.275).model(models.maceta, { clay: blue, bloom: red }, 0.86);
}

export function* plazuelas(c, set, tile, mural) {
  for (const { name, f, side, distance, setback } of set.houses) {
    if (name === 'church') plaza(c, f);
    if (!name.startsWith('casa') || setback > 3) continue;
    const key = side * Math.round(distance);
    if (key === -3325) bar(c, set, tile, f);
    else if (key === 3290) cafe(c, set, tile, f);
    else if (key === 3221) posada(c, set, tile, f);
    else if (key === -3230) aceite(c, set, tile, f);
    else if (key === -3369) fuente(c, set, tile, f);
    else if (key === -3289) balcony(c, f);
    else if (key === 3189) {
      const wall = f.at(-4.708, 0, 0, -Math.PI / 2, 210);
      const shelf = display(wall.at(0, 0.427, 0), tile, 0.127, green);
      for (const x of [-0.344, 0.067, 0.43]) shelf.at(x, 0, 0).model(models.maceta, { clay: red, bloom: x > 0.2 ? pale : 0xe1365e }, 0.846);
    } else if (key === 3149) gable(f.at(3.21, 0, 0, Math.PI / 2, 280), mural, 0);
    else if (key === 3251 || key === 3419) gable(f.at(-4.312, 0, 0, -Math.PI / 2, 280), mural, key === 3251 ? 1 : 2);
    else if (key === -3238 || key === 3367) counter(c, tile, f, key === 3367);
    else continue;
    yield;
  }
}
