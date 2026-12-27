import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, resident } from '../../architecture/neighbours.js';
import { shopfronts } from '../ireland/frontage.js';
import { bench, crate, flowers, kitchenGarden, landing, parkingBay, washing } from '../ireland/yard.js';
import { apples, bakery, ciderFarm, creperie, cutFlowers, cycleHire } from './trades.js';

const red = 0xe34947, pink = 0xed8e97, yellow = 0xffc457, blue = 0x34678c;

function openWindow(c, f, x, sill) {
  resident(c, f.at(x, sill + .042, -.061), 'window', { width: .743, height: 1.072 });
}

// A portable easel outside the house of a landscape painter.
function easel(f, art) {
  const oak = 0x97633f;
  for (const x of [-.451, .451]) f.rod('plain', oak, [x, 0, .173], [x * .135, 1.824, -.025], .036, .032, 5);
  f.rod('plain', oak, [0, 0, -.536], [0, 1.661, -.042], .036, .034, 5);
  f.box('plain', oak, 0, .783, .113, 1.07, .069, .179);
  f.box('plain', oak, 0, 1.339, .02, .083, 1.336, .078);
  art.sign(f.at(0, 1.293, .113), 10, .807, .914, 0xc89255);
  f.box('plain', oak, 0, 1.811, .112, .227, .065, .188);
  f.rod('plain', 0x355d78, [-.464, .819, .159], [-.464, .94, .159], .054, .063, 7, 125);
  for (const offset of [-.039, .01, .068])
    f.rod('plain', 0xe8c78b, [-.464, .92, .16], [-.464 + offset, 1.067, .163], .009, .008, 4, 125);
}

function villageHouse(c, f, d, art) {
  if (d === 266) return bakery(c, f, art);
  if (d === 361) {
    landing(f, -2.803, 1.182, 1.366, 0);
    openWindow(c, f, 2.8, 3.45);
    bench(f.at(-1.809, 0, .431), 0x356856, 1.523);
    flowers(f.at(.821, 0, .574), pink);
  } else if (d === 416) {
    // At the house opposite the crêperie, neighbours chat over the sill.
    landing(f, -1.191, 3.633, 2.157, 0);
    openWindow(c, f, 2.8, .85);
    resident(c, f.at(2.162, 0, 1.613, 2.742), 'stand', { shirt: 0xc37445 });
    flowers(f.at(-.824, 0, .683), red);
  } else if (d === 506) {
    landing(f, -2.036, 1.91, 1.391, 0);
    art.sign(f.at(-4.526, 2.235, -3.16, -Math.PI / 2), 12, 3.771, .534, 0x21413f);
    art.sign(f.at(0, 2.862, .024), 12, 3.81, .502, 0x21413f);
    art.lantern(f.at(1.072, 1.954, .025));
    flowers(f.at(-1.298, 0, .497), pink);
    flowers(f.at(1.323, 0, .553), pink);
    openWindow(c, f, -2.8, 3.45);
  } else if (d === 556) {
    landing(f, -1.316, 3.091, 1.449, 0);
    bicycle(f.at(1.884, 0, .648), { paint: 0x9b3632, basket: true });
    resident(c, f.at(-.881, 0, .831, -.341));
  } else if (d === 1308) {
    landing(f, -1.361, 1.567, 1.661, 0);
    openWindow(c, f, 0, 3.45);
    flowers(f.at(-1.064, 0, .577), yellow);
    parkingBay(c, f.at(-4.768, -.047, 4.178, .173), { colour: 0x467c8c }, f.map([-.606, 0, 6.471]));
  } else if (d === 1577) {
    landing(f, -2.606, 2.577, 2.599, 0);
    easel(f.at(-1.731, 0, .998, .429), art);
    resident(c, f.at(-1.358, 0, 1.971, -2.788), 'stand', { shirt: 0x51819a });
    flowers(f.at(1.229, 0, .524), pink);
    flowers(f.at(1.797, 0, .579), yellow);
  }
}

// The longères have two entrances. Join their thresholds under the
// long eaves and use the cross walls and wider bays for the furniture.
function longere(c, f, d, art) {
  if (d === 398) return creperie(c, f, art);
  if (d === 1604) return ciderFarm(c, f, art);
  const left = d === 1552 ? -7.058 : -4.561;
  landing(f, left, 5.338, d === 532 ? .929 : 1.347, -3.6);
  if (d === 299) {
    bench(f.at(-1.207, 0, .486), 0x50684e);
    resident(c, f.at(-1.472, 0, .487, .115), 'sit');
    bicycle(f.at(4.182, 0, .613), { paint: 0x284f74 });
    openWindow(c, f, 5.4, 3.05);
  } else if (d === 440) {
    bicycle(f.at(-1.043, 0, .579), { paint: 0x8c4126, basket: true, reverse: true });
    flowers(f.at(1.082, 0, .379), red);
    openWindow(c, f, 4.6, .8);
  } else if (d === 532) {
    openWindow(c, f, -1.1, .8);
    flowers(f.at(4.6, .585, .161), pink, true);
    resident(c, f.at(1.034, 0, .534, .635), 'stand', { shirt: 0x93373a });
  } else if (d === 586) {
    bench(f.at(-.974, 0, .484), 0x814531);
    resident(c, f.at(-.557, 0, .497, -.27), 'sit', { shirt: 0x39517c });
    flowers(f.at(-2.328, 0, .507), yellow);
    flowers(f.at(4.6, .587, .161), red, true);
  } else if (d === 676) {
    apples(f.at(4.611, 0, .487));
    crate(f.at(3.802, 0, .549));
    apples(f.at(3.795, .267, .554));
    resident(c, f.at(3.297, 0, .933, .625));
    openWindow(c, f, -4.4, 3.05);
  } else if (d === 1279) {
    // Cut flowers for the chapel down the lane.
    cutFlowers(f.at(-1.026, 0, .765));
    resident(c, f.at(.723, 0, .749, -.775));
    bicycle(f.at(4.196, 0, .631), { paint: 0x43615b, bags: true, reverse: true });
  } else if (d === 1552) {
    parkingBay(c, f.at(-6.919, -.391, 5.393, .234), { model: 'pickup', colour: 0x504b3a }, f.map([-3.822, 0, 9.913]));
    crate(f.at(-5.472, 0, .581));
    apples(f.at(-5.476, .27, .581));
    bench(f.at(4.201, 0, .475), 0x8e573d);
    resident(c, f.at(4.447, 0, .5, -.194), 'sit');
  } else if (d === 2068) {
    kitchenGarden(f.at(4.647, 0, 5.717, -.12));
    washing(f.at(9.776, -.186, .773, -.153), [0xd05741, 0xf5ebca, 0x517586, 0xe6a13e]);
    bicycle(f.at(-1.137, 0, .639), { paint: blue, bags: true });
    openWindow(c, f, 1, 3.05);
    parkingBay(c, f.at(-8.117, -.506, 6.215, .26), { model: 'estate', colour: 0xbfc6bf }, f.map([-6.122, 0, 12.91]));
  }
}

function renderedHouse(c, f, d, art) {
  if (d === 2470) return cycleHire(c, f, art);
  if (d === 334) {
    landing(f, -1.737, 3.202, 1.553, -.6);
    parkingBay(c, f.at(-4.961, 0, 5.252, .251), { model: 'estate', colour: 0xd6cbb1 }, f.map([-1.284, 0, 8.149]));
    openWindow(c, f, 0, 3.15);
    flowers(f.at(1.422, 0, .556), pink);
    flowers(f.at(1.963, 0, .631), red);
  } else if (d === 462) {
    landing(f, -1.857, 3.702, 1.727, -.6);
    parkingBay(c, f.at(4.32, -.013, 5.831, -.218), { colour: 0x596980 }, f.map([-.6, 0, 9.358]));
    resident(c, f.at(1.246, 0, 1.171, .387));
    crate(f.at(2.121, 0, .578));
    crate(f.at(2.1, .27, .575, -.054));
  } else if (d === 487) {
    landing(f, -3.758, .796, 1.625, -.6);
    bench(f.at(-2.747, 0, .512), blue);
    resident(c, f.at(-2.602, 0, .527, -.115), 'sit');
    washing(f.at(7.624, -.076, 2.392, .538), [0xc6e3da, 0xf6e9e3, 0x935256]);
  } else if (d === 612) {
    landing(f, -3.658, 3.614, 2.479, -.6);
    bicycle(f.at(-2.601, 0, .729), { paint: 0x2a766a, reverse: true });
    cafeTable(c, f.at(1.873, 0, 1.478, -.272), { colour: 0x4c7554, drink: 'wine' });
  } else if (d === 734) {
    landing(f, -1.897, 3.578, 1.819, -.6);
    bicycle(f.at(2.514, 0, .653), { paint: 0xe9923f, bags: true });
    resident(c, f.at(1.077, 0, 1.217, .772));
    openWindow(c, f, -2.9, 3.15);
  } else if (d === 1700) {
    landing(f, -3.216, 3.872, 3.149, -.6);
    cafeTable(c, f.at(2.047, 0, 1.659, -.234), { colour: 0xb45839, shade: true });
    flowers(f.at(-2.727, 0, .834), red);
    washing(f.at(-7.176, -.035, 3.116, -.528), [0xe3eaef, 0x9c5c6e, 0xe8d8a8, 0x45496a]);
  }
}

export function* village(c, set) {
  const art = shopfronts(c, set);
  for (const { name, f, distance } of set.houses) {
    if (name === 'maison') villageHouse(c, f.at(0, 0, 3.3, 0, 210), distance, art);
    else if (name === 'longere') longere(c, f.at(0, 0, 3, 0, 210), distance, art);
    else if (name === 'neobretonne') renderedHouse(c, f.at(0, 0, 3.7, 0, 210), distance, art);
    else if (name === 'chapel') {
      const porch = f.at(0, 0, 5.5, 0, 210);
      landing(porch, -3.028, 3.033, 1.818, 0, 1.91);
      bench(porch.at(-2.012, 0, .426), 0x715743, 1.621);
      resident(c, porch.at(-2.339, 0, .429, .218), 'sit');
      resident(c, porch.at(-1.519, 0, 1.217, -1.848), 'stand', { shirt: 0x524460 });
      flowers(porch.at(1.454, 0, .51), 0xfff0cc);
    }
    yield;
  }
}
