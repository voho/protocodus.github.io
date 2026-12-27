import { awning, blind, entrance, hanging, linen, nameboard, rail, steps, ties, tile, village } from '../vineyard-shops.js';

const sienna = 0xa9442e, olive = 0x52603a, blue = 0x395d72, ochre = 0xd19235;
const ivory = 0xffe6bf, terracotta = 0xb85935, wine = 0x79303a, fruit = 0xffbc2c;

// A narrow checked runner with two loose ends. Keep the centre clear for
// the parasol and leave the cups at either side of the table.
function runner(f, colour) {
  function strip(k, x, height, z, endHeight, endZ) {
    for (let j = -2; j < 2; j++) {
      const tint = k % 2 && j % 2 ? colour : k % 2 || j % 2 ? 0xe9a276 : ivory;
      f.quad('plain', tint, [j * x, height, z], [(j + 1) * x, height, z],
        [(j + 1) * x, endHeight, endZ], [j * x, endHeight, endZ], 1, 1, 105);
    }
  }
  for (let i = -5; i < 5; i++) strip(i, .079, .757, i * .086, .757, (i + 1) * .086);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++)
    strip(i, .079, .757 - .075 * i, s * (.43 - .006 * i), .682 - .075 * i, s * (.424 - .006 * i));
}

// Sausages cure on the rail suspended inside the market stall.
function hooks(models, f, u, h, v) {
  for (const x of [u - .704, u + .704])
    f.rod('metal', 0x3b342f, [x, h + .207, .036], [x, h, v], .023, .017, 5);
  f.at(u, h, v).model(models.salumi);
}

function well(v, f) {
  v.guest(f, .042, 1.518, .952, blue, .104);
  v.guest(f, 1.326, 1.279, -.958, ivory);
  v.bicycleBy(f, 2.972, sienna, { z: -.947, turn: .795, basket: true });
}

function osteria(v, models, f) {
  // At San Martino, the kitchen uses the low building at the right,
  // the stairs on the left still lead straight up to the loggia.
  nameboard(f, 3, 3.974, 2.67, 3.645);
  hanging(f, 5, 6.978, 3.421);
  v.window(f, 1.881, 3.721, .876, 1.268);
  v.guest(f, -8.994, -4.915, .117, ochre, 3.079);
  const p = v.patio(f, 4.494, 3.752, 6.063, 4.897);
  runner(v.table(p, -1.337, -.988, olive, { drink: 'wine', turn: .113 }), sienna);
  runner(v.table(p, 1.277, -.829, olive, { people: 1, turn: -.095 }), olive);
  runner(v.table(p, -1.319, 1.161, sienna, { shade: true, drink: 'wine', turn: -.057 }), sienna);
  runner(v.table(p, 1.328, 1.134, sienna, { shade: true, drink: 'wine', people: 1, turn: .117 }), sienna);
  v.guest(p, -.017, .193, -1.422, ivory, 0);
  v.menu(f, 3, 7.986, 4.938, .693);
  v.tree(f, 1.387, 6.329, fruit, 1.092);
  v.tree(f, 7.641, 1.487, fruit, .945);
  f.at(8.013, f.ground(8.013, -.623), -.623).model(models.legna, {}, .868);
  f.at(12.031, f.ground(12.031, -.706), -.706).model(models.legna, {}, .85);
  v.cart(f, 11.787, 1.558, .179, sienna, ['bread', 'bread', 'bread', 'pottery']);
  v.guest(f, 10.058, 1.607, 1.317, ochre);
  awning(f, -1.989, 2.424, olive, 3.413, 1.316);
  hooks(models, f, -1.845, 2.355, .456);
  v.stall(f, -1.837, .607, -.021, ['cheese', 'wine']);
  v.bicycleBy(f, -6.701, blue, { z: .531, reverse: true });
  v.car(f, -10.974, 4.547, .31, 'estate', 0x7d8c84);
}

function casale(v, models, { f: shell, distance }) {
  const f = shell.at(0, 0, 4.5, 0, 210);
  entrance(f, -4.3, 1.7);
  entrance(f, .9, 1.5, { mail: false, left: true });
  entrance(f.at(0, 0, -1.1), 10.1, 2.3, { mail: false, bell: false });
  switch (distance) {
    case 522:
      osteria(v, models, f);
      break;
    case 1690:
      linen(f, -2.791, 4.062, blue, 4.562);
      v.window(f, 5.231, 3.717, .85, 1.256);
      v.bench(f, 3.053, 1.027, olive, 1, .055);
      v.patio(f, 3.055, 1.081, 3.127, 1.913, .055);
      break;
    case 2996: {
      const p = v.patio(f, -1.192, 1.464, 12.604, 2.958, .051);
      p.reserve(0, 0, 6.302, 1.479).cutHeight = p.map([0, -.126, 0]).y;
      steps(p, 2.091, 1.479, 0, 2.059, 6);
      rail(p, -6.207, 0, Math.PI / 2, 2.897);
      v.table(p, 4.394, .355, olive, { people: 1, drink: 'wine' });
      v.guest(p, .156, -.293, .549, terracotta, 0);
      v.bicycleBy(p, -5.078, blue, { z: -.481, y: 0 });
      v.tree(p, 5.652, -.516, fruit, 1.089, 0);
      break;
    }
    case 3790:
      v.window(f, -1.531, 3.713, .859, 1.266);
      v.barrel(f, -2.603, .735, 'grapes');
      v.cart(f, 4.163, 2.161, .09, olive, ['grapes', 'grapes', 'grapes', 'grapes']);
      v.car(f, -6.576, 4.415, .191, 'estate', 0x526d7e);
      break;
    case 4424: {
      // The ground falls away from the door. A retaining wall carries
      // the breakfast terrace, with a flight of steps at the loggia end.
      const p = v.patio(f, -2.509, 1.656, 9.939, 3.311, .121);
      steps(p, -1.774, 1.658, 0, 2.337, 6, .172);
      rail(p, -3.897, 1.541, 0, 1.841);
      rail(p, -4.836, .029, Math.PI / 2, 3.073);
      nameboard(f, 4, -4.223, 3.079, 2.538);
      hanging(f, 3, -6.942, 3.702);
      v.window(f, 1.921, 3.713, .853, 1.276);
      v.tree(p, -4.306, .212, fruit, 1.1, 0);
      v.menu(p, 5, -.224, .897, -.362, 0);
      runner(v.table(p, 1.211, .097, olive, { shade: true, people: 2 }), olive);
      v.guest(p, 2.753, .326, -1.31, ivory, 0);
      // A shelf cut into the higher end of the bank keeps the entrance
      // to the old oven clear and makes level parking beside the house.
      const court = v.patio(f, 7.774, 1.669, 10.557, 5.665, .067);
      court.reserve(0, 0, 5.278, 2.833).cutHeight = court.map([0, -.087, 0]).y;
      v.car(court, -.646, .392, .079, 'hatch', 0x8e3932, 0);
      break;
    }
    default:
      // The farmhouse at the end of the winding cypress drive.
      v.window(f, -1.519, 3.716, .86, 1.254);
      linen(f, 3.311, 3.948, sienna, 4.211);
      v.barrel(f, 5.957, 1.046, 'grapes');
  }
}

function podere(v, models, { f: shell, distance }) {
  const f = shell.at(0, 0, 5, 0, 210);
  for (const x of [-4.6, 4.6]) entrance(f, x, 2.6, { mail: false, bell: false });
  entrance(f, 0, 1.5);
  switch (distance) {
    case 34: {
      nameboard(f, 10, -4.719, 3.139, 2.616, .109, .41);
      v.window(f, 5.764, 4.018, .841, 1.291);
      const p = v.patio(f, 2.201, 5.233, 7.953, 3.104);
      rail(p, 3.905, -.017, Math.PI / 2, 2.974, .724);
      runner(v.table(p, 1.87, 0, olive, { shade: true, turn: .148 }), sienna);
      runner(v.table(p, -.947, .102, olive, { people: 1, turn: -.105 }), olive);
      v.guest(p, .468, -.917, .943, ivory, 0);
      v.tree(p, 3.382, 1.088, fruit, 1.052, 0);
      v.menu(p, 5, -2.475, .731, -.692, 0);
      v.bicycleBy(f, -1.973, sienna, { z: 1.181, basket: true });
      v.car(f, -7.439, 4.008, -.347, 'hatch', 0xcfccb4);
      break;
    }
    case 562: {
      shell.at(8.083, 0, 2.626, Math.PI / 2).model(models.espalier, { grape: 0x673353 }, 1.084);
      // The wine tasting takes place beyond the vine-covered posts.
      // No table sits between a door and the foot of the arbour.
      nameboard(f, 7, 4.694, 3.051, 2.287, .141, .388);
      hanging(f, 2, 7.061, 3.496);
      v.window(f, -2.085, 4.019, .864, 1.244);
      const p = v.patio(f, -2.32, 4.87, 7.371, 2.366);
      steps(p, 3.692, -.363, Math.PI / 2, 1.319, 2);
      runner(v.table(p, -1.671, .032, wine, { drink: 'wine', turn: -.093 }), wine);
      runner(v.table(p, 1.172, -.014, wine, { drink: 'wine', people: 1, turn: .185 }), wine);
      v.guest(p, -.284, -.459, -1.267, ivory, 0);
      v.menu(p, 1, 2.825, .111, .126, 0);
      f.at(-3.079, f.ground(-3.079, .637), .637, .21).model(models.damigiana);
      f.at(-2.409, f.ground(-2.409, .757), .757, -.158).model(models.damigiana, {}, .796);
      v.barrel(f, 2.34, .899, 'wine');
      v.barrel(f, 2.339, 1.889, 'grapes');
      v.stall(f, 6.991, 1.174, .184, ['oil', 'wine']);
      v.guest(f, 6.128, 2.183, .49, blue);
      v.bicycleBy(f, -6.663, olive, { basket: true });
      break;
    }
    case 1204:
      linen(f, 2.849, 4.242, 0xb84d34, 4.557);
      v.bench(f, -2.021, 1.228, olive, 1);
      v.car(f, 6.362, 5.348, -.28, 'estate', 0x7b3932);
      break;
    case 2432:
      v.window(f, 2.12, 4.021, .841, 1.28);
      v.barrel(f, -2.598, 1.056, 'grapes');
      v.cart(f, 2.214, 2.006, -.063, olive, ['grapes', 'grapes']);
      v.guest(f, .926, 2.647, 1.309, ochre);
      break;
    case 3232:
      linen(f, -3.135, 4.163, blue, 4.868, true);
      v.tree(f, 6.942, .893, fruit, 1.167);
      v.car(f, 5.636, 4.724, .29, 'hatch', 0xdedbc9);
      break;
    case 4596:
      nameboard(f, 2, 0, 3.022, 2.483, .132, .408);
      v.window(f, -5.824, 4.013, .863, 1.284);
      v.stall(f, 2.433, 1.284, -.134, ['oil', 'pottery']);
      v.guest(f, 1.172, 2.105, .963, ivory);
      v.menu(f, 2, 2.556, 2.532, .354);
      f.at(-6.929, f.ground(-6.929, .699), .699, .105).model(models.legna);
      v.barrel(f, -2.363, .842, 'oil');
      v.car(f, -8.813, 3.299, .31, 'hatch', 0x835a45);
      break;
    default:
      // At the second estate, where the avenues cross the hillside.
      v.window(f, -2.082, 4.014, .857, 1.257);
      v.barrel(f, 2.335, .686, 'wine');
      v.bicycleBy(f, 6.937, sienna);
  }
}

// The oven is fired with split chestnut. Keep its stack off the damp
// ground and just under a cantilevered roof of half-round clay tiles.
function woodStore(v, models, wall) {
  const pad = v.patio(wall, 2.288, .598, 2.685, 1.214);
  pad.at(0, .002, -.026).model(models.legna, {}, 1.19);
  for (const x of [-1.141, 1.141]) {
    pad.box('boards', 0x7d5233, x, 1.532, -.06, .105, .121, 1.161);
    pad.rod('boards', 0x92603e, [x, 1.041, -.574], [x, 1.531, .366], .063, .057, 4);
  }
  pad.box('boards', 0x6e492d, 0, 1.629, .487, 2.802, .117, .171);
  for (let i = -7; i <= 7; i++) {
    const x = i * .193, tint = [0xbb6046, 0xc36a49, 0xb7583c, 0xb0613b][(i + 9) % 4];
    pad.rod('plain', tint, [x, 1.924, -.589], [x, 1.684, .716], .103, .114, 7, 210, 0x804125);
  }
}

function townhouse(v, models, { f: shell, distance }) {
  const f = shell.at(0, 0, 4.4, 0, 210);
  const right = shell.at(4.2, 0, 0, Math.PI / 2, 210);
  const left = shell.at(-4.2, 0, 0, -Math.PI / 2, 210);
  entrance(f, -1.9, 1.3);
  switch (distance) {
    case 486:
      // A pecorino and salumi shop just inside San Martino.
      awning(f, 1.79, 3.291, wine, 3.116);
      v.display(f, 1.762, 6, 0x7b3931, ['cheese', 'oil', 'cheese'], 2.597);
      hanging(f, 4, 3.767, 3.127);
      ties(right, [-3.712, 3.712], [5.312]);
      hooks(models, right, -2.937, 2.208, .433);
      awning(right, -2.837, 2.344, wine, 3.184, 1.142);
      nameboard(right, 6, -2.832, 2.641, 1.914, 1.216, .28);
      v.window(right, 1.702, 3.514, .884, 1.273);
      v.stall(right, -2.887, .542, 0, ['cheese', 'wine']);
      v.window(f, -1.912, 3.518, .846, 1.274);
      v.menu(f, 6, -.068, 1.601, .746);
      v.guest(f, 2.864, 1.614, -2.583, ochre);
      break;
    case 552:
      ties(left, [-3.789, 3.789], [3.068, 5.326]);
      woodStore(v, models, left);
      nameboard(left, 1, 2.291, 2.694, 2.754);
      blind(left, -1.6, 2.183, .789, .508);
      right.at(-2.187, 0, .059).model(models.espalier, { grape: wine });
      awning(f, 1.653, 3.156, sienna);
      v.display(f, 1.694, 1, 0x93492b, ['bread', 'bread', 'honey'], 2.797);
      hanging(f, 1, -3.622, 3.267);
      blind(f, -1.888, 4.824, .946, .548);
      v.menu(f, 4, .037, 1.329, -.688);
      v.guest(f, 1.013, 1.657, 2.348, ivory);
      v.window(f, 1.681, 3.513, .871, 1.272);
      break;
    case 584:
      linen(f, -1.441, 3.878, blue, 4.071, true);
      v.window(f, 1.719, 3.519, .841, 1.287);
      v.bicycleBy(f, 1.495, sienna, { bags: true });
      v.car(f, 5.678, 1.543, .461, 'hatch', 0x5c8067);
      break;
    case 4526:
      // The potter made the majolica sundial for the south gable.
      tile(left, 2.427, 3.577, 2.472, 43.22);
      linen(right, -.738, 3.974, blue, 4.595, true);
      v.window(left, .007, 3.518, .868, 1.246);
      v.display(f, 1.694, 9, blue, ['pottery', 'flowers'], 2.568);
      v.tree(f, 3.47, .756, fruit, .934);
      v.window(f, -1.898, 3.515, .877, 1.274);
      v.guest(f, .124, 1.327, .776, sienna);
      break;
    case 4532: {
      ties(right, [-3.724, 3.724], [3.041, 5.332]);
      right.at(-2.28, 0, .081).model(models.espalier, { grape: 0x54336a }, 1.056);
      blind(right, 1.701, 4.814, .936, .751);
      nameboard(f, 0, 1.756, 2.847, 2.668);
      hanging(f, 0, 3.723, 3.145);
      const p = v.patio(f, 1.628, 2.274, 5.051, 2.836);
      steps(p, 2.528, -.143, Math.PI / 2, 1.267, 3);
      rail(p, 0, 1.347, 0, 4.957);
      runner(v.table(p, 1.419, .428, olive, { shade: true }), olive);
      v.table(p, -1.344, -.089, olive, { people: 1, turn: -.182 });
      v.guest(p, -.109, -.679, 1.221, ivory, 0);
      v.menu(f, 0, 4.782, .743, .715);
      v.tree(f, -.348, .442, fruit, .958);
      v.window(f, 1.708, 3.521, .853, 1.284);
      break;
    }
    case 4574:
      v.window(right, -1.712, 3.517, .872, 1.269);
      ties(left, [-3.784, 3.784], [3.107, 5.342]);
      blind(right, .003, 2.208, .821, .617);
      linen(f, 1.537, 3.855, sienna, 3.838);
      v.window(f, -1.886, 3.514, .884, 1.272);
      v.bicycleBy(f, 2.469, blue, { reverse: true, basket: true });
      v.guest(f, .343, .897, .231, olive);
      break;
    default:
      linen(f, .233, 3.81, blue, 4.317);
      v.window(f, 1.683, 5.913, .879, .949);
      v.tree(f, 3.543, .847, 0xe56e34, 1.063);
  }
}

// A millstone preserved outside the tasting room. Both the basin and
// the edge runner turn up as a landmark before its little sign is legible.
function frantoio(v, models, f) {
  nameboard(f, 2, .024, 3.003, 2.167);
  const mill = f.at(-5.257, f.ground(-5.257, 3.907) + .051, 3.907, .409);
  mill.model(models.macina);
  mill.reserve(0, 0, 1.753, 1.753, true);
  v.stall(f, .031, .763, .082, ['oil', 'pottery']);
  v.guest(f, -.537, 1.987, .595, sienna);
  v.menu(f, 2, .875, 2.135, .503);
  v.bicycleBy(f, 4.691, olive, { basket: true, turn: .23, z: .639 });
}

function barn(v, models, { f: shell, distance }) {
  const f = shell.at(0, 0, 3.6, 0, 210);
  for (const x of [-2.6, 2.6]) entrance(f, x, 2.8, { mail: false, bell: false });
  switch (distance) {
    case 62:
      frantoio(v, models, f);
      break;
    case 505: {
      const wall = shell.at(-5.5, 0, 0, -Math.PI / 2, 210);
      wall.at(.334, 0, .054).model(models.espalier, { grape: 0x857433 }, 1.079);
      ties(wall, [-2.594, 2.594], [3.476]);
      // Keep both cart doors open. The shafts point out from the pier
      // between the arches, clear of the steps into the barn.
      const p = v.patio(f, 0, 1.157, 2.287, 2.012);
      nameboard(f, 5, -.083, 2.883, 2.206);
      hanging(f, 4, -4.847, 3.243);
      v.cart(p, -.27, .046, -.379, olive, ['tomatoes', 'apples', 'peaches', 'tomatoes'], 0);
      v.guest(f, -1.667, 1.847, .44, ivory);
      v.tree(f, -4.851, .797, fruit, .937);
      break;
    }
    case 1226:
      v.cart(f, .213, 1.712, -.231, 0x825035, ['grapes', 'grapes']);
      break;
    case 3024:
      f.reserve(.216, 1.031, 5.269, .997).cutHeight = f.map([0, -.074, 0]).y;
      steps(v.patio(f, .216, 1.031, 10.539, 1.993, .091), -2.813, .996, 0, 2.91, 6);
      v.bicycleBy(f, .114, blue, { y: .091 });
      v.guest(f, -.933, 1.473, .604, ivory, .091);
      break;
    case 4602:
      nameboard(shell.at(-5.5, 0, 0, -Math.PI / 2, 210), 8, .643, 2.62, 3.09);
      f.at(4.752, f.ground(4.752, .588), .588, .149).model(models.damigiana);
      v.barrel(f, .06, .691, 'grapes');
      v.barrel(f, -.619, 1.443, 'wine');
      nameboard(f, 8, 0, 2.778, 2.234);
      v.guest(f, 1.174, 1.503, -.895, blue);
      break;
    default:
      v.barrel(f, .25, 1.023, 'grapes');
      v.bicycleBy(f, 4.558, olive);
  }
}

function tower(v, shell) {
  entrance(shell.at(0, 0, 3.1), 0, 1.3);
  const f = shell.at(0, 0, 2.6, 0, 210);
  entrance(f, 5.7, 1.4);
  v.window(f, 9.716, 3.624, .851, 1.276);
  nameboard(f, 11, 9.734, 2.853, 2.463);
  const p = v.patio(f, 9.294, 2.712, 4.368, 3.121);
  runner(v.table(p, .049, -.086, wine, { drink: 'wine', shade: true }), wine);
  v.guest(p, -1.617, .103, 1.441, ivory, 0);
  v.menu(p, 7, 1.732, .417, .643, 0);
}

// Only the large shapes read across the valley. The portico goes at the
// downhill end, with terracotta tiles, dark bays and cream sheets drying
// along the upstairs gallery. Use the same two finishes as the farmhouse.
function ridgeHouse(shell) {
  const side = shell.ground(-8, 9) < shell.ground(8, 9) ? -1 : 1;
  const f = shell.at(6.392 * side, 0, 6.5, 0, 1080), stone = 0xe7bd8c;
  f.box('lime', 0xb98055, 0, -1.088, 1.637, 8.311, 2.127, 3.287);
  for (const x of [-3.764, 0, 3.764]) f.box('lime', stone, x, 1.496, 2.934, .394, 3.161, .396);
  f.box('lime', 0x8e5538, 0, 2.831, 2.941, 8.208, .227, .272);
  f.quad('barrel', 0xc97455, [-4.298, 3.712, 0], [4.298, 3.712, 0], [4.298, 2.886, 3.347],
    [-4.298, 2.886, 3.347], 2.2, 1);
  f.reserve(0, 1.674, 4.294, 1.716);
  const clothes = side < 0 ? [ivory, sienna, ivory] : [blue, ivory, ivory, ochre];
  for (const x of [-3.201, 4.184]) f.box('lime', 0x735033, x, 4.614, .443, .082, .119, 1.008);
  f.box('lime', 0x735033, .491, 4.621, .889, 7.397, .061, .061);
  for (const [i, colour] of clothes.entries()) {
    const x = 1.723 * (i - 1.5), w = i === 1 ? 1.54 : 1.271, y = 4.621;
    f.quad('lime', colour, [x, y, .89], [x + w, y, .89], [x + w, y - 1.214, 1.414], [x, y - 1.214, 1.414]);
  }
}

export function* botteghe(c, set, models) {
  const v = village(c, set, models);
  for (const house of set.houses) {
    const { name, f, distance } = house;
    switch (name) {
      case 'colonica': ridgeHouse(f); break;
      case 'house': townhouse(v, models, house); break;
      case 'casale': casale(v, models, house); break;
      case 'podere': podere(v, models, house); break;
      case 'tower': tower(v, f); break;
      case 'fienile': barn(v, models, house); break;
      case 'pozzo': well(v, f); break;
      case 'portale':
        hanging(f.at(0, 0, .54), 5, 2.209, 3.517);
        break;
      case 'chapel':
        if (distance === 4552) {
          v.bench(f, -4.939, 4.341, olive, 1);
          v.guest(f, -3.826, 5.356, -1.302, blue);
          v.bicycleBy(f, 3.188, 0x825a42, { z: 5.624, basket: true });
        } else {
          v.guest(f, 2.695, 5.816, .81, ivory);
          v.guest(f, 3.923, 6.227, -1.352, terracotta);
        }
        break;
      default: continue;
    }
    yield;
  }
}
