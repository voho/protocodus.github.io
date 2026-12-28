import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, resident } from '../../architecture/neighbours.js';
import { shopfronts, shopWindow } from './frontage.js';
import { barrel, bench, churn, crate, flowers, kitchenGarden, landing, parkingBay, steps, washing } from './yard.js';

const green = 0x154637, teal = 0x207281, wine = 0x852d32, gold = 0xe9b54f;

function publicHouse(c, f, art) {
  // The wind porch sits 1.5 m proud of the house. Carry the fascia on two
  // columns either side of it, with a pair of dry recesses under the slate.
  landing(f, -5.13, 5.13, 4.65, 0, 2.34);
  for (const s of [-1, 1]) {
    shopWindow(f.at(s * 2.97, 0, 0), 3.38, green, gold, s > 0 ? 1 : 2);
    f.box('slate', 0x899099, s * 3.01, 2.48, .933, 3.78, .136, 1.91);
    for (const x of [s * 1.25, s * 4.733]) {
      f.box('plain', green, x, 1.29, 1.756, .176, 2.58, .174);
      for (const y of [.23, 2.326]) {
        f.box('plain', green, x, y, 1.756, .24, .268, .24);
        f.box('plain', gold, x, y + .14, 1.756, .254, .039, .256);
      }
    }
    art.lantern(f.at(s * 1.25, 1.86, 1.834));
    const x = s * .667;
    f.box('plain', green, x, 1.077, 1.553, .2, 2.14, .117);
    f.box('plain', gold, x, 1.128, 1.617, .03, 1.86, .022);
    f.box('plain', green, s * 3.31, .423, 1.694, 2.21, .044, .415);
    for (const u of [2.41, 4.2]) f.box('plain', green, s * u, .207, 1.694, .082, .411, .351);
    flowers(f.at(4.708 * s, 0, 2.183), s === 1 ? 0xfad090 : 0xe75244);
  }
  f.box('plain', green, 0, 2.178, 1.553, 1.578, .161, .172);
  f.box('plain', green, 0, 2.788, 1.851, 9.79, .757, .185);
  for (const y of [2.428, 3.148]) f.box('plain', green, 0, y, 1.915, 9.96, .096, .294);
  for (const y of [2.511, 3.065]) f.box('plain', gold, 0, y, 1.953, 9.67, .027, .031);
  art.sign(f.at(0, 2.796, 1.953), 0, 5.23, .614, green);
  art.blade(f.at(4.702, 2.33, 2.032), 4, 1.039);
  art.menu(f.at(1.71, 0, 4.123, .816), 8);
  cafeTable(c, f.at(-3.083, 0, 3.513, -.157), { colour: green, drink: 'beer' });
  barrel(f.at(3.21, 0, 3.453));
  resident(c, f.at(2.51, 0, 3.194, 1.03), 'stand', { shirt: 0xc89248 });
  resident(c, f.at(3.954, 0, 3.69, -1.32));
  for (const s of [-1, 1]) {
    const x = 3.21 + s * .146;
    f.rod('plain', 0x311911, [x, .951, 3.447], [x, 1.101, 3.447], .037, .047, 9, 125);
    f.rod('plain', 0xffe6c6, [x, 1.101, 3.447], [x, 1.127, 3.447], .047, .047, 9, 125);
  }
  resident(c, f.at(-3, 3.392, -.068), 'window', { width: .777, height: 1.147 });
  parkingBay(c, f.at(-7.329, -.071, 4.626, .34), { colour: 0x9e252c }, f.map([-.96, 0, 7.24]));
  art.sign(f.at(-5.054, 2.393, -3.133, -Math.PI / 2), 0, 4.295, .592, green);
  art.sign(f.at(5.056, 1.797, -1.368, Math.PI / 2), 10, 1.53, 1.96, green);
}

function teaGarden(c, f, art) {
  landing(f, -5.11, 4.98, 3.71, .4);
  // A low eave leaves no room for a high painted shopfront.
  art.sign(f.at(.38, 2.078, .36), 1, 3.27, .352, teal);
  art.sign(f.at(5.664, 1.824, -2.6, Math.PI / 2), 1, 3.77, .476, teal);
  art.blade(f.at(4.476, 1.642, .062), 5, .784);
  art.lantern(f.at(1.37, 1.545, .027));
  art.menu(f.at(-1.037, 0, 2.85, .382), 9);
  cafeTable(c, f.at(-3.394, 0, 2.094, -.24), { colour: teal, shade: true });
  cafeTable(c, f.at(3.193, 0, 2.555, .27), { colour: teal, people: 1 });
  bench(f.at(2.81, 0, .447), teal);
  flowers(f.at(-4.583, 0, .804), 0xffeee2);
  flowers(f.at(4.342, 0, .771), 0xf5c54c);
  resident(c, f.at(-1.7, .887, -.064), 'window', { width: .701, height: 1.016 });
}

// The sheltered side of a fishing cottage. Cork floats, painted ends on
// the oars and a lobster pot left to dry with its hoop ribs exposed.
function fishingGear(f) {
  const net = 0x3f584c, cane = 0x94613c;
  f.box('plain', cane, 0, 1.239, .129, 1.77, .065, .085);
  for (const x of [-.67, .67]) f.box('plain', cane, x, 1.213, -.018, .046, .148, .28);
  for (let i = 0; i < 4; i++) {
    const x = -.639 + i * .404, y = i % 2 ? .89 : .734;
    f.rod('plain', 0xceaf7c, [x, y + .144, .203], [x, 1.274, .134], .01, .01, 4, 125);
    f.rod('plain', i % 3 ? 0xce4932 : 0xe2a035, [x, y - .142, .225], [x, y + .115, .225], .125, .136, 8);
    f.rod('plain', 0xf2e5be, [x, y + .115, .225], [x, y + .222, .225], .136, .036, 8);
  }
  for (const s of [-1, 1]) {
    const x = s * .896;
    f.rod('plain', cane, [x, 0, .302], [x + s * .394, 1.746, .111], .037, .045, 7);
    f.rod('plain', 0x2a7183, [x + s * .375, 1.643, .118], [x + s * .517, 2.19, .062], .06, .091, 5);
  }
  f.box('plain', net, 0, .065, .613, .964, .119, .569);
  const point = (x, i) => [x, .111 + .331 * Math.sin(i * Math.PI / 8), .613 + .27 * Math.cos(i * Math.PI / 8)];
  for (let i = 0; i < 8; i++) {
    for (const x of [-.451, -.168, .168, .451]) f.rod('plain', net, point(x, i), point(x, i + 1), .019, .019, 4, 125);
    f.rod('plain', cane, point(-.473, i), point(.473, i), .012, .012, 4, 125);
  }
}

// The tarred canvas of a naomhóg can dry upside down. A pair of
// narrow oars, a tar pail and the two crew are on the landward side.
export function boatCrew(c, f) {
  f.reserve(0, -1.35, 2.26, 1.05);
  const shore = (x, z, turn = 0) => f.at(x, f.ground(x, z) - .025, z, turn);
  resident(c, shore(-.872, -1.324, -2.451), 'stand', { shirt: 0xdd9441 });
  resident(c, shore(.65, -1.175, -1.883), 'stand', { shirt: 0x315e76 });
  const pail = shore(-.14, -1.029);
  pail.rod('plain', 0x595b59, [0, 0, 0], [0, .35, 0], .143, .181, 9);
  pail.rod('plain', 0xa2a28f, [0, .337, 0], [0, .363, 0], .189, .189, 9, 125, 0x1d1b19);
  pail.rod('plain', 0xbb8652, [-.045, .231, -.041], [.163, .578, .043], .033, .02, 5, 125);
  for (const x of [-1.65, 1.65]) {
    const tie = [[x, 1.173, -.414], [x, 1.379, -.234], [x, 1.378, .233], [x, 1.173, .414]];
    for (let i = 1; i < tie.length; i++) f.rod('plain', 0xc3a475, tie[i - 1], tie[i], .014, .014, 4, 125);
  }
  for (const z of [-.218, .218]) {
    const oar = f.at(-.232, 1.292, z, .026);
    oar.rod('plain', 0x996c3c, [-1.752, -.011, 0], [1.328, 0, 0], .033, .052, 6);
    oar.rod('plain', 0x936136, [1.256, 0, 0], [1.919, -.008, 0], .052, .079, 5);
  }
}

// A brown wooden entrance board for the Fahan huts just inside the gate.
function clochain(f, art) {
  const x = 4.18, z = 9.672;
  const board = f.at(x, f.ground(x, z), z, .875);
  board.reserve(0, 0, 1.389, .527);
  for (const u of [-.854, .854]) {
    const bottom = Math.min(board.ground(u, 0), 0) - .329;
    board.box('plain', 0x674936, u, (bottom + 1.946) / 2, 0, .127, 1.946 - bottom, .137);
  }
  art.sign(board.at(0, 1.756, .075), 3, 2.263, .472, 0x694530);
  board.box('plain', 0x64462f, 0, 1.143, .119, 1.344, .547, .087);
  for (const x of [-.282, .308]) {
    for (let i = 0; i < (x < 0 ? 5 : 4); i++)
      board.box('plain', 0xf3e7be, x, 1.014 + i * .078, .167, .519 - i * .084, .064, .024);
    board.box('plain', 0x67442e, x, 1.033, .187, .116, .133, .024);
  }
}

// The top leaf swings back over the wall. The lower half keeps the
// animals inside, and the wide cart door at the far end stays accessible.
function stableDoor(c, f, colour) {
  resident(c, f.at(-2.3, .991, -.091), 'window', { width: 1.142, height: .922 });
  const door = f.at(-2.9, .99, .029, .098);
  for (let i = 0; i < 5; i++)
    door.box('plain', colour, -.12 - .234 * i, .471, 0, .224, .922, .062, 210);
  for (const y of [.135, .816]) {
    door.box('plain', colour, -.587, y, .056, 1.181, .09, .051, 210);
    door.box('plain', 0x433e38, -.144, y, .098, .374, .051, .041, 125);
  }
  door.rod('plain', colour, [-.151, .191, .058], [-1.079, .757, .058], .052, .052, 5, 125);
}

function outbuilding(c, f, d, colour = 0x9d342c) {
  if (d === 1230 || d === 1728) stableDoor(c, f, colour);
  if (d === 1728) {
    landing(f, -3.27, 3.392, .835);
    steps(f.at(3.392, 0, .42, Math.PI / 2), .774);
  } else landing(f, -4.11, 4.143, 1.424, 1.9, 2.143);
  if (d === 200 || d === 4430) {
    for (const [x, z] of [[-.85, .393], [-.36, .423], [-.62, .852]]) churn(f.at(x, 0, z));
    resident(c, f.at(.341, 0, .771, -.82), 'stand', { shirt: d === 200 ? 0x4c737d : 0xc5ac78 });
    if (d === 200) parkingBay(c, f.at(5.61, -.418, 4.41, -.223), { model: 'pickup', colour: 0xb7b2a1 }, f.map([-1.13, 0, 7.36]));
    else barrel(f.at(3.569, 0, .602));
  } else if (d === 1230) {
    bicycle(f.at(-.232, 0, .376), { paint: 0xa43d2d, basket: true });
    crate(f.at(-3.444, 0, .514));
    crate(f.at(-3.444, .27, .514, .041));
  } else {
    const paint = d === 1728 ? 0x886141 : 0x427575;
    for (const [x, y] of [[-.884, 0], [-.191, 0], [-.865, .27], [-.168, .27], [-.552, .54]])
      crate(f.at(x, y, .373, y * .118), paint);
    if (d === 3872) {
      parkingBay(c, f.at(4.645, 0, 4.528, -.35), { model: 'estate', colour: 0x3e5365 }, f.map([.515, 0, 6.773]));
      resident(c, f.at(3.528, 0, .932, .454));
    }
  }
}

// On the steep western flank of Mount Eagle the access turns across the
// bank at the door to keep the steps within reach of the drive.
function hillPorch(f, side) {
  landing(f, -1.012, 1.012, 1.321);
  steps(f.at(side * 1.012, 0, .673, side * Math.PI / 2), 1.24);
  for (const x of [-.945, .945]) f.box('plain', 0x3d4742, x, .453, 1.265, .056, .906, .056);
  for (const y of [.477, .904]) f.box('plain', 0x3d4742, 0, y, 1.265, 1.961, .064, .057);
}

function farmhouse(c, f, d, art) {
  if (d === 3840) return publicHouse(c, f, art);
  const door = f.at(0, 0, 1.5);
  if ([168, 520, 1543, 1838, 3735].includes(d)) hillPorch(door, d === 3735 ? 1 : -1);
  else landing(door, -1.139, 1.139, .83, 0);
  const upstairs = (x) => resident(c, f.at(x, 3.397, -.064), 'window', { width: .777, height: 1.135 });
  if (d === 168) {
    upstairs(-3);
    washing(f.at(7.701, -.73, 1.728, .147), [0xd8edf0, 0x476797, 0xf2e4be, 0xb65445]);
  } else if (d === 520) {
    art.blade(f.at(1.469, 2.357, .035), 7, .803);
    landing(f, 1.196, 2.669, 1.559);
    churn(f.at(1.577, 0, .465));
    churn(f.at(1.959, 0, .895));
    resident(c, f.at(2.384, 0, .368, -.498));
  } else if (d === 1543) {
    landing(f, 1.208, 3.121, 1.232);
    bench(f.at(2.11, 0, .381), 0x536e62, 1.505);
    resident(c, f.at(1.949, 0, .389, .24), 'sit');
    flowers(f.at(-3, .61, .137), 0xd44048, true);
  } else if (d === 1838) {
    upstairs(0);
    washing(f.at(-7.176, -.536, 1.328, -.297), [0xe8c06a, 0x367787, 0xf3eddd]);
  } else if (d === 3735) {
    upstairs(3);
    flowers(f.at(-3, .606, .147), 0xf9d365, true);
    landing(f, -2.402, -1.29, 1.176);
    churn(f.at(-1.674, 0, .346));
    churn(f.at(-2.024, 0, .704));
  } else if (d === 3995) {
    parkingBay(c, f.at(-4.901, 0, 5.247, .354), { colour: 0x246454 }, f.map([.776, 0, 10.161]));
    upstairs(-3);
    landing(f, 1.23, 3.76, 1.535);
    bicycle(f.at(2.323, 0, .467), { paint: teal, reverse: true });
  } else if (d === 4256) {
    upstairs(0);
    landing(f, 1.23, 3.041, 1.421);
    flowers(f.at(1.735, 0, .464), 0xffcc89);
    resident(c, f.at(2.412, 0, .841, -.338));
    washing(f.at(7.492, -.113, 1.219), [0x735a86, 0xeba594, 0xd3dcc2]);
  } else if (d === 4612) {
    upstairs(3);
    flowers(f.at(-.807, 0, 2.041), 0xf6c059);
    flowers(f.at(.802, 0, 1.93), 0xfbd96e);
  }
}

function cottage(c, f, d, art) {
  const open = (x) => resident(c, f.at(x, .888, -.061), 'window', { width: .704, height: 1.011 });
  const seated = () => resident(c, f.at(-3.099, -.025, .484, .172), 'sit');
  if (d === 124) {
    landing(f, -2.34, 4.011, 1.722, .4);
    art.sign(f.at(-5.641, 1.94, -2.6, -Math.PI / 2), 12, 3.266, .488, wine);
    art.blade(f.at(4.517, 1.64, .095), 6, .768);
    art.lantern(f.at(-.523, 1.651, .023));
    art.sign(f.at(5.641, 1.928, -2.6, Math.PI / 2), 2, 3.565, .515, wine);
    bicycle(f.at(2.816, 0, .412), { paint: wine, basket: true });
    flowers(f.at(-.497, 0, .351), 0xf6ce6d);
    resident(c, f.at(-1.252, 0, .962, .493));
  } else if (d === 300) {
    landing(f, -.493, 3.825, 1.231, .4);
    bench(f.at(2.535, 0, .391), 0x33675d);
    resident(c, f.at(2.818, 0, .387, -.131), 'sit');
    flowers(f.at(1.421, 0, .344), 0xfff0cc);
  } else if (d === 1204) {
    landing(f, -4.134, 4.004, 2.012, .4);
    clochain(f, art);
    art.sign(f.at(5.641, 1.93, -2.6, Math.PI / 2), 3, 3.738, .513);
    art.menu(f.at(2.448, 0, 1.498, .73), 11);
    seated();
    resident(c, f.at(-2.039, 0, 1.245, -1.672), 'stand', { shirt: 0xb4502e });
  } else if (d === 1700) {
    landing(f, -2.172, 1.315, 1.353, .4);
    f.reserve(2.718, 2.934, 2.437, 2.813);
    const patch = f.at(4.745, 0, 6.824, .085);
    kitchenGarden(patch);
    resident(c, patch.at(2.344, patch.ground(2.344, .184), .184, -.867), 'stand', { shirt: 0x456367 });
    open(2.7);
    flowers(f.at(-1.731, 0, .396), 0xf77a3d);
    flowers(f.at(-1.24, 0, .533), 0xe4474e);
  } else if (d === 1880) {
    hillPorch(f.at(.4, 0, 0), -1);
    landing(f, 1.447, 3.77, .985);
    bicycle(f.at(2.62, 0, .393), { paint: 0x3984ac, bags: true });
    open(-1.7);
  } else if (d === 3790) {
    landing(f, -4.145, 5.553, 1.421, .4);
    fishingGear(f.at(4.247, 0, .077));
    resident(c, f.at(-2.879, -.025, .484, .318), 'sit');
  } else if (d === 3926) {
    landing(f, -1.23, 3.85, 1.378, .4);
    open(-1.7);
    bench(f.at(2.56, 0, .411), 0x75462f);
    flowers(f.at(-.707, 0, .406), 0xfacb48);
  } else if (d === 4056) {
    landing(f, -.518, 3.78, 1.343, .4);
    resident(c, f.at(1.51, 0, .935, .652));
    bicycle(f.at(2.696, 0, .416), { paint: green, reverse: true });
  } else if (d === 4210) teaGarden(c, f, art);
  else if (d === 4401) {
    landing(f, -4.262, 1.68, 1.193, .4);
    art.sign(f.at(3.97, 1.349, .036), 10, .897, 1.081, teal);
    seated();
    bicycle(f.at(-1.235, 0, .412), { paint: 0x36536d, bags: true, reverse: true });
  } else if (d === 4485) {
    landing(f, -2.207, 5.56, 1.836, .4);
    fishingGear(f.at(4.238, 0, .043));
    crate(f.at(-1.543, 0, .387), 0x548898);
    resident(c, f.at(-1.274, 0, 1.201, .728), 'stand', { shirt: 0x266383 });
  }
}

export function* households(c, set) {
  const art = shopfronts(c, set);
  for (const { name, f, distance, paint } of set.houses) {
    if (name === 'farmhouse') farmhouse(c, f.at(0, 0, 3.2, 0, 210), distance, art);
    if (name === 'cottage') cottage(c, f.at(0, 0, 2.6, 0, 210), distance, art);
    if (name === 'byre') outbuilding(c, f.at(0, 0, 2.3, 0, 210), distance, paint?.door);
    yield;
  }
}
