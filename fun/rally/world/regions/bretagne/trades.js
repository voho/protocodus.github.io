import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, resident } from '../../architecture/neighbours.js';
import { awning, shopWindow } from '../ireland/frontage.js';
import { barrel, bench, crate, flowers, landing, parkingBay } from '../ireland/yard.js';

const wine = 0x862b31, cream = 0xffe6ac, gold = 0xddae55, blue = 0x183955, moss = 0x405737, teal = 0x16707d;

function counter(f, tint, width) {
  for (const x of [-width / 2 + .085, width / 2 - .085])
    for (const z of [-.214, .214]) f.box('plain', tint, x, .421, z, .076, .842, .079);
  f.box('plain', tint, 0, .662, 0, width - .041, .315, .457);
  f.box('plain', 0xbb8453, 0, .844, 0, width, .067, .578);
}

function loaves(f) {
  // A pair of wicker baskets of baguettes leaning out in opposite directions.
  for (const s of [-1, 1]) {
    const x = s * .23;
    f.rod('plain', 0xae6d37, [x, 0, 0], [x, .237, 0], .129, .197, 10, 125);
    for (const y of [.072, .219]) f.rod('plain', 0x815630, [x, y, 0], [x, y + .02, 0], .144 + .28 * y, .151 + .28 * y, 10, 125);
    for (let i = 0; i < 4; i++) {
      const hue = i === 1 ? 0xf3b548 : 0xe59a33, dx = s * (.02 + .188 * (i % 2));
      const z = i < 2 ? .097 : -.084, y = .603 + i * .053;
      f.rod('plain', hue, [x + dx * .356, .174, z * .679], [x + dx, y, z], .043, .048, 6, 125);
      f.rod('plain', hue, [x + dx, y, z], [x + dx, y + .038, z], .048, .014, 6, 125);
      for (let j = 0; j < 3; j++) {
        const a = x + dx * (.78 + j * .074);
        f.rod('plain', 0xffdc92, [a - .026, y - .154 + j * .053, z + .036], [a + .022, y - .128 + j * .053, z + .036], .008, .01, 4, 125);
      }
    }
  }
}

// The longère by the chapel sells flowers from a folding trestle.
// Paper collars keep the bunches together in the zinc pails.
export function cutFlowers(f) {
  const ash = 0x9b6840, base = .713;
  for (const x of [-.743, .743]) {
    for (const s of [-1, 1]) f.rod('plain', ash, [x, 0, -.276 * s], [x, .658, .251 * s], .049, .045, 4);
    f.box('plain', ash, x, .622, 0, .146, .074, .622);
  }
  f.box('plain', ash, 0, .327, 0, 1.601, .079, .062);
  f.box('plain', 0x4c705b, 0, .682, 0, 1.984, .062, .694);
  for (const [j, tint] of [0xe8a440, 0xdc5370, 0xffe6ce].entries()) {
    const bucket = f.at((j - 1) * .598, base, .023, .493 * j);
    bucket.rod('plain', 0x87938b, [0, 0, 0], [0, .306, 0], .136, .194, 9);
    bucket.rod('plain', 0xc3cccc, [0, .287, 0], [0, .317, 0], .2, .2, 9);
    bucket.rod('plain', j === 1 ? 0xdfcd93 : 0xe7dcb9, [0, .309, 0], [0, .484, 0], .138, .22, 7);
    for (let i = 0; i < 7; i++) {
      const plant = bucket.at(0, 0, 0, 2.4 * i);
      const h = .548 + .077 * Math.cos(i * 3.73), z = .08 + .022 * i;
      plant.rod('plain', 0x477040, [0, .427, 0], [0, h, z], .042, .027, 4, 125);
      plant.quad('plain', 0x719038, [0, .435, .065], [.062, .513, z], [.031, h + .038, z + .119], [-.042, .515, z]);
      plant.rod('plain', tint, [0, h, z], [0, h + .103, z], .064, .084, 6);
      plant.rod('plain', j === 0 ? 0x6a483d : 0xf3c955, [0, h + .103, z], [0, h + .115, z], .037, .033, 5, 125);
    }
  }
}

export function bakery(c, f, art) {
  landing(f, -4.43, 4.43, 1.938, 0, 1.728);
  for (const s of [-1, 1]) {
    art.lantern(f.at(s * .753, 1.844, .173));
    shopWindow(f.at(s * 2.67, 0, 0), 2.921, wine, cream, s > 0 ? 2 : 3);
    awning(f.at(s * 2.67, 2.582, .133), 2.95, wine, 1.167, 11);
    f.box('plain', wine, s * .753, 1.22, .074, .151, 2.44, .156);
    f.box('plain', cream, s * .753, 1.128, .163, .04, 1.943, .035);
  }
  f.box('plain', wine, 0, 2.906, .096, 8.363, .724, .192);
  art.sign(f.at(0, 2.904, .22), 0, 5.013, .576, wine);
  art.blade(f.at(4.204, 2.447, .143), 4, .947);
  art.sign(f.at(-4.526, 2.543, -2.803, -Math.PI / 2), 4, 1.409, 1.409, wine);
  art.sign(f.at(4.525, 1.748, -1.533, Math.PI / 2), 10, 1.454, 1.774, wine);
  counter(f.at(3.017, 0, 1.003), wine, 1.675);
  loaves(f.at(3.184, .878, 1.051));
  for (let i = 0; i < 3; i++)
    f.rod('plain', i % 2 ? 0xe0a14e : 0xd3863e, [2.523, .926 + .074 * i, .902], [2.58, .944 + .074 * i, 1.129], .083, .068, 7, 125);
  resident(c, f.at(1.678, 0, 1.054, .837), 'stand', { shirt: 0xf3ecd9 });
  art.menu(f.at(-1.686, 0, 1.368, .604), 8);
  bicycle(f.at(-3.151, 0, .743), { paint: 0x2f6474, basket: true });
  resident(c, f.at(0, 3.487, -.057), 'window', { width: .743, height: 1.133 });
}

export function creperie(c, f, art) {
  landing(f, -7.829, 7.893, 2.698, -3.6, 1.892);
  shopWindow(f.at(-1.041, 0, 0), 2.523, blue, cream, 1);
  art.sign(f.at(-.731, 2.662, .296), 1, 4.621, .468, blue);
  art.sign(f.at(-8.061, 1.694, -2.024, -Math.PI / 2), 10, 1.325, 1.672, blue);
  art.sign(f.at(8.058, 2.153, -2.876, Math.PI / 2), 1, 4.252, .528, blue);
  for (const x of [-2.726, 1.45]) art.lantern(f.at(x, 1.861, .035));
  art.blade(f.at(6.054, 2.03, .088), 5, .871);
  awning(f.at(-1.034, 2.435, .238), 3.09, blue, 1.653, 11);
  awning(f.at(4.697, 2.582, .104), 2.523, blue, 1.497, 9);
  cafeTable(c, f.at(-6.145, 0, 1.468, -.169), { colour: blue, shade: true, drink: 'beer' });
  cafeTable(c, f.at(-1.054, 0, 1.609, .237), { colour: blue, people: 1 });
  cafeTable(c, f.at(4.669, 0, 1.409, -.233), { colour: blue });
  art.menu(f.at(.828, 0, 1.954, .484), 9);
  flowers(f.at(-7.431, 0, 1.999), 0xe95552);
  // A small cast-iron billig and T-shaped wooden spreader for takeaway crêpes.
  counter(f.at(6.866, 0, 1.526), blue, 1.117);
  const plate = f.at(6.683, .879, 1.526);
  plate.rod('plain', 0x292b2e, [0, 0, 0], [0, .081, 0], .247, .247, 14, 125);
  plate.rod('plain', 0xd89749, [0, .082, 0], [0, .089, 0], .222, .222, 14, 125);
  plate.rod('plain', 0xa5794d, [-.143, .095, .097], [.072, .095, .157], .012, .012, 5, 125);
  plate.rod('plain', 0xa5794d, [-.037, .095, .131], [.033, .159, -.149], .012, .012, 5, 125);
  plate.rod('plain', 0xf8e6c6, [.43, 0, 0], [.43, .133, 0], .122, .138, 10, 125, 0xddb579);
  resident(c, f.at(6.876, 0, .74, .194), 'stand', { shirt: 0xe8dfce });
}

// Short-staved basket below a central screw press. The handle sits in
// the moving iron nut just above the oak crosshead.
function press(f) {
  const oak = 0x95623c, iron = 0x37423c;
  for (const x of [-.561, .561]) {
    f.box('plain', oak, x, .947, 0, .167, 1.894, .204);
    f.box('plain', oak, x, .089, 0, .182, .178, 1.109);
    f.box('plain', iron, x, 1.791, 0, .209, .225, .267);
  }
  f.box('plain', oak, 0, 1.779, 0, 1.487, .173, .249);
  f.box('plain', oak, 0, .319, 0, 1.397, .126, 1.027);
  for (let i = 0; i < 14; i++) {
    const t = i * Math.PI / 7;
    f.at(.393 * Math.sin(t), .714, .393 * Math.cos(t), t).box('plain', i % 3 ? 0xb78452 : 0x966b44, 0, 0, 0, .153, .704, .04);
  }
  for (const h of [.449, .885]) f.rod('plain', iron, [0, h, 0], [0, h + .061, 0], .428, .428, 14);
  f.rod('plain', oak, [0, 1.016, 0], [0, 1.112, 0], .369, .369, 14);
  f.rod('plain', iron, [0, 1.098, 0], [0, 2.262, 0], .068, .068);
  for (const y of [1.223, 1.347, 1.471, 1.595, 2.183])
    f.rod('plain', 0x667169, [0, y, 0], [0, y + .037, 0], .083, .083, 8, 125);
  f.rod('plain', iron, [0, 1.886, 0], [0, 2.056, 0], .138, .138);
  f.rod('plain', iron, [-.964, 1.973, .234], [.964, 1.973, -.234], .032, .032);
  f.rod('plain', 0x765030, [-1.019, 1.973, .248], [-.771, 1.973, .183], .059, .054);
}

export function apples(f) {
  crate(f);
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 3; j++) {
      const x = (i - 2) * .112, z = (j - 1) * .115, y = .239 + .013 * Math.sin(i * 3 + j);
      const colour = [0x9dae45, 0xb94727, 0xd79c3e, 0x832929, 0xa33928][(i + j * 2) % 5];
      f.rod('plain', colour, [x, y - .034, z], [x, y + .036, z], .058, .047, 6, 125);
    }
}

// The orchard handcart doubles as a roadside produce display. Two oak
// shafts point into the yard so the customer can reach the fruit from the gate.
function appleCart(f, art) {
  const ash = 0xa5794d, iron = 0x454239;
  const rim = (i, r, z) => [r * Math.cos(i * Math.PI / 8), .401 + r * Math.sin(i * Math.PI / 8), z];
  f.rod('plain', iron, [0, .401, -.664], [0, .401, .664], .046, .046);
  for (const s of [-1, 1]) {
    const z = s * .562;
    for (let i = 0; i < 16; i++) {
      f.rod('plain', iron, rim(i, .382, z), rim(i + 1, .382, z), .035, .035, 5);
      if (i % 2 === 0) f.rod('plain', ash, [0, .401, z], rim(i, .371, z), .026, .019, 4, 125);
    }
    f.rod('plain', ash, [0, .401, z - .084], [0, .401, z + .084], .087, .083);
    f.rod('plain', ash, [-.778, .553, s * .313], [1.73, .461, s * .336], .056, .038, 6);
    f.rod('plain', ash, [.662, .568, s * .329], [.774, -.031, s * .331], .04, .044, 5);
    f.box('plain', moss, 0, .772, s * .463, 1.652, .291, .048);
    for (const x of [-.79, .79]) f.box('plain', ash, x, .803, s * .431, .071, .387, .077);
  }
  f.box('plain', ash, 0, .613, 0, 1.683, .122, .968);
  for (const x of [-.806, .806]) f.box('plain', moss, x, .798, 0, .053, .289, .834);
  for (const x of [-.377, .377]) {
    apples(f.at(x, .675, .206));
    crate(f.at(x, .675, -.217));
    apples(f.at(x, .945, -.217));
  }
  const stand = f.at(-.463, 0, -.426, .431);
  stand.box('plain', ash, 0, 1.426, 0, .093, 1.542, .091);
  art.sign(stand.at(0, 1.899, .061), 6, 1.084, 1.084, moss);
}

export function ciderFarm(c, f, art) {
  landing(f, -5.056, 7.681, 2.899, -3.6, 1.81);
  f.reserve(4.034, 5.812, 6.05, 4.401); // open space for deliveries and picking
  const gate = f.at(.956, -.078, 8.185, .36);
  appleCart(gate, art);
  resident(c, gate.at(-1.379, 0, .334, .769), 'stand', { shirt: 0x436d76, onSoil: true });
  art.sign(f.at(4.756, 2.685, .19), 2, 3.89, .454, moss);
  art.sign(f.at(-8.061, 1.781, -1.869, -Math.PI / 2), 6, 1.364, 1.364, moss);
  art.sign(f.at(8.057, 2.491, -3, Math.PI / 2), 2, 4.261, .571, moss);
  awning(f.at(4.71, 2.444, .092), 2.612, moss, 1.511, 9);
  press(f.at(-1.478, 0, 1.327, .22));
  barrel(f.at(6.888, 0, .762));
  barrel(f.at(6.804, 0, 1.917));
  counter(f.at(4.694, 0, 1.521), moss, 2.138);
  apples(f.at(4.177, .878, 1.507));
  for (let i = 0; i < 3; i++) {
    const x = 4.918 + .219 * i;
    f.rod('plain', 0x384c31, [x, .879, 1.56], [x, 1.091, 1.56], .064, .059, 8, 125);
    f.rod('plain', 0x384c31, [x, 1.086, 1.56], [x, 1.211, 1.56], .048, .021, 8, 125);
    f.rod('plain', cream, [x, .921, 1.56], [x, 1.037, 1.56], .068, .065, 8, 125);
    f.rod('plain', gold, [x, 1.194, 1.56], [x, 1.236, 1.56], .024, .023, 8, 125);
  }
  resident(c, f.at(4.757, 0, .739, .328));
  resident(c, f.at(3.782, 0, 2.389, 2.281), 'stand', { shirt: 0xb55a31 });
  art.menu(f.at(.654, 0, 1.939, .818), 11);
  parkingBay(c, f.at(-6.44, -.127, 5.166, .174), { model: 'estate', colour: 0xd7d3bd }, f.map([-3.6, 0, 9.229]));
}

export function cycleHire(c, f, art) {
  landing(f, -5.8, 5.921, 3.565, -.6, 2.191);
  art.sign(f.at(-.592, 2.749, .359), 3, 4.722, .484, teal);
  art.sign(f.at(5.633, 2.669, -3.771, Math.PI / 2), 3, 4.34, .473, teal);
  art.blade(f.at(4.814, 2.059, .09), 7, .837);
  art.sign(f.at(-1.812, 1.496, .148), 10, .835, 1.175, teal);
  const rack = f.at(3.296, 0, 1.996, -.284);
  for (const x of [-1.612, 1.612]) rack.box('plain', 0x555755, x, .474, 0, .078, .957, .077);
  rack.box('plain', 0x555755, 0, .91, 0, 3.277, .075, .075);
  for (const [i, paint] of [teal, 0xc44239, 0xe5ac4a, teal].entries())
    bicycle(rack.at(-1.221 + i * .743, 0, .154, 1.372), { paint, basket: i === 3 });
  bicycle(f.at(-4.171, 0, .569), { paint: teal, bags: true });
  resident(c, f.at(-3.161, 0, 1.484, .125), 'stand', { shirt: 0x2d8191 });
  resident(c, f.at(-3.871, 0, 2.296, 2.454));
  flowers(f.at(5.224, 0, .822), 0xf1ab55);

  // The hire building is set well back from the track. A double-sided
  // cycle sign and a waiting bench mark the turn off at the foot of the lane.
  const halt = f.at(3.683, .357, 12.729, .038);
  landing(halt, -2.202, 2.264, 1.733);
  bench(halt.at(-1.059, 0, .593), teal, 1.931);
  resident(c, halt.at(-.715, 0, .616, .39), 'sit', { shirt: 0xe9a957 });
  const post = halt.at(.326, 0, .216);
  post.box('plain', 0x865435, 0, 1.362, 0, .142, 2.724, .138);
  post.box('plain', teal, 0, 2.739, 0, .219, .069, .218);
  art.blade(post.at(0, 1.947, .056), 7, 1.032);
  post.box('plain', teal, .785, .721, 0, 1.569, .114, .087);
  post.box('plain', 0x865435, 1.537, .469, 0, .124, .938, .116);
  bicycle(halt.at(1.122, 0, .607, -.082), { paint: 0xde5c32, bags: true });
}
