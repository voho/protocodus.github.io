import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, resident } from '../../architecture/neighbours.js';
import { awning } from '../ireland/frontage.js';
import { bench, churn, flowers, landing, parkingBay } from '../ireland/yard.js';
import { camera, pack, suitcase } from './travel.js';

const red = 0xb2372a, green = 0x315341, larch = 0x895a37;

function dairy(c, f, art) {
  // A little dairy stall set back from the chalet door. The timber counter
  // has whole wheels of summer cheese and a half wheel on the cutting board.
  landing(f.at(0, .009, 3.004), -1.34, 3.911, 3.118);
  art.sign(f.at(0, 2.734, 3.082), 1, 2.803, .39, 0x6d3123);
  art.sign(f.at(-4.038, 2.112, 0, -Math.PI / 2), 1, 3.552, .48, 0x6d3123);
  art.blade(f.at(-3.549, 2.247, 3.053), 5, .811);
  awning(f.at(.015, 2.494, 3.09), 2.617, red, 1.829, 9);
  for (const x of [-1.184, 1.218]) {
    f.box('plain', larch, x, 1.069, 4.93, .073, 2.138, .071);
    f.box('plain', larch, x, .432, 4.482, .073, .846, .071);
  }
  f.box('plain', 0x905e3e, 0, .632, 4.928, 2.423, .404, .068);
  f.box('plain', 0xe9d6ac, 0, .878, 4.73, 2.532, .098, .686);
  for (const [x, n] of [[-.831, 3], [-.269, 2]]) {
    for (let i = 0; i < n; i++) {
      const y = .927 + .126 * i;
      f.rod('plain', i % 2 ? 0xc4853f : 0xe4a853, [x, y, 4.78], [x, y + .119, 4.78], .258, .253, 14);
    }
  }
  f.box('plain', 0xbe844c, .637, .955, 4.783, .782, .052, .439);
  const cheese = f.at(.618, .983, 4.846, -.163);
  const point = (i, y) => [.277 * Math.cos(i * Math.PI / 8), y, -.277 * Math.sin(i * Math.PI / 8)];
  for (let i = 0; i < 8; i++) {
    cheese.quad('plain', 0xd09845, point(i, 0), point(i + 1, 0), point(i + 1, .153), point(i, .153));
    cheese.surface('plain', 0xe5b668, [[0, .153, 0], point(i, .153), point(i + 1, .153)], [[0, 0], [1, 0], [1, 1]]);
  }
  cheese.quad('plain', 0xffe6a3, point(8, 0), point(0, 0), point(0, .153), point(8, .153));
  for (const [x, z] of [[2.011, 4.279], [2.508, 4.27], [2.287, 4.772]]) churn(f.at(x, .009, z));
  resident(c, f.at(.34, .009, 4.02, -.149), 'stand', { shirt: 0xe9a455 });
  resident(c, f.at(-.675, .009, 5.617, 2.591));
  pack(f.at(-1.064, .009, 5.287), 0x44655b, false);
}

// Split logs with a pale cut surface and a short splitting axe.
function choppingBlock(f) {
  f.rod('plain', 0x58402f, [0, 0, 0], [0, .522, 0], .264, .224, 11, 210, 0xbb8652);
  f.rod('plain', 0xba8858, [.01, .62, -.016], [.572, .889, .063], .023, .034, 6);
  f.box('plain', 0x43403d, .035, .591, -.013, .086, .218, .167);
  for (const [x, z, t] of [[-.386, .037, .081], [-.586, .168, -.131], [.486, -.106, .392]]) {
    const log = f.at(x, .1, z, t);
    log.rod('plain', 0x6c4830, [0, 0, -.223], [0, 0, .223], .108, .104, 7, 210, 0xe1b176);
  }
}

// The high guesthouse has a gallery on cantilevered joists. The lower
// panels turn the right sash into a glazed door. There is a clear path
// along the railing between that opening and the guest looking down.
function gallery(c, f) {
  const ash = 0x865637, dark = 0x5c3626;
  const g = f.at(.26, 2.273, 3.049);
  g.box('plain', dark, 0, -.058, .683, 6.461, .117, 1.447);
  for (const x of [-3.048, -1.524, 0, 1.524, 3.048]) {
    g.box('plain', ash, x, -.181, .741, .137, .162, 1.594);
    g.box('plain', dark, x, -.292, .49, .141, .088, 1.121);
  }
  g.box('plain', green, 1.74, .311, .016, .745, .608, .081);
  g.box('plain', ash, 1.74, .312, .066, .563, .415, .034, 125);
  g.box('plain', green, 1.74, .312, .091, .501, .353, .024, 125);
  for (const x of [1.357, 2.123]) g.box('plain', 0xeadcbb, x, .315, .049, .061, .632, .044);
  g.box('plain', 0xcaa870, 1.43, .757, .075, .132, .041, .08, 125);
  function rail(run, bays, length) {
    for (const y of [.107, .884]) run.box('plain', dark, 0, y, 0, length, .093, .113);
    run.box('plain', 0xb47c50, 0, .941, 0, length + .055, .052, .143);
    for (let i = 0; i <= bays; i++) {
      const x = length * (i / bays - .5);
      run.box('plain', ash, x, .483, 0, .109, .992, .122);
      if (i === bays) continue;
      for (let j = 0; j < 5; j++) {
        const u = x + (j + .5) * length / (5 * bays);
        run.box('plain', ash, u, .491, 0, .132, .714, .059);
        run.box('plain', ash, u, .583, 0, .188, .26, .067, 125);
      }
    }
  }
  rail(g.at(0, 0, 1.312), 4, 6.096);
  for (const side of [-1, 1]) {
    rail(g.at(3.048 * side, 0, .659, Math.PI / 2), 1, 1.306);
    const x = 2.282 * side;
    flowers(g.at(x, .428, 1.534), side > 0 ? 0xf46544 : 0xf33d35, true);
    for (const u of [x - .342, x + .342]) {
      g.box('plain', dark, u, .408, 1.469, .042, .061, .423, 125);
      g.box('plain', dark, u, .597, 1.375, .042, .39, .061, 125);
    }
  }
  resident(c, g.at(.298, .003, .863, -.284), 'stand', { shirt: 0xc78042 });
}

// A dry working bay over the chopping block. Three courses of loose
// stone shingles stand proud of the fascia, with braces under the corners.
function shelter(f) {
  const wood = 0x724a2d;
  for (const s of [-1, 1]) {
    const x = s * 1.666;
    f.box('plain', wood, x, 1.047, 1.856, .138, 2.095, .137);
    f.rod('plain', larch, [x, 1.583, 1.856], [x - s * .422, 2.049, 1.856], .066, .064, 5);
  }
  f.box('plain', wood, 0, 2.072, 1.862, 3.816, .164, .182);
  f.box('plain', wood, 0, 2.504, .163, 3.816, .167, .293);
  for (const x of [-1.77, -.589, .589, 1.77])
    f.rod('plain', larch, [x, 2.601, 0], [x, 2.086, 2.196], .094, .094, 5);
  for (let row = 0; row < 3; row++) {
    const n = row === 1 ? 7 : 6, z = (.714 * row) - .035;
    const p = (i, dz) => [(i / n - .5) * 3.966, 2.687 - (z + dz) * .234 + dz * .053, z + dz];
    for (let i = 0; i < n; i++) {
      const shade = [0xadb8be, 0x939fa1, 0x9ca5ae, 0xa2abb0][(i + row) % 4];
      f.quad('stone', shade, p(i, .834), p(i + 1, .834), p(i + 1, 0), p(i, 0), .28, .34);
      const lower = k => { const point = p(k, .834); point[1] -= .063; return point; };
      f.quad('stone', shade, lower(i), lower(i + 1), p(i + 1, .834), p(i, .834), .28, .034);
    }
  }
}

function hut(c, f, d, art) {
  const guest = (x) => resident(c, f.at(x, 2.917, 3.009), 'window', { width: .618, height: .761 });
  if (d === 22) {
    guest(2);
    landing(f.at(0, 0, 3), -1.329, 1.761, .944);
    bicycle(f.at(.149, 0, 3.419), { paint: red, bags: true });
  } else if (d === 172) {
    landing(f.at(0, .005, 3), -1.351, 2.883, 1.741);
    bench(f.at(.068, .005, 3.383), green);
    resident(c, f.at(.326, .006, 3.405, .173), 'sit');
    flowers(f.at(1.452, .005, 3.917), 0xfb6a46);
    parkingBay(c, f.at(-5.986, -.591, 4.423, .141), { colour: 0x984338 }, f.map([-2.36, 0, 8.411]));
  } else if (d === 806) {
    landing(f.at(0, .011, 3), -1.352, 3.41, 1.713);
    churn(f.at(-.76, .011, 3.514));
    churn(f.at(-.286, .011, 3.467));
    churn(f.at(-.55, .011, 3.983));
    resident(c, f.at(.613, .011, 3.992, -.331), 'stand', { shirt: 0xb54635 });
  } else if (d === 842) {
    landing(f.at(0, 0, 3), -1.348, 1.924, 1.756);
    guest(-2);
    choppingBlock(f.at(.45, 0, 3.997, -.309));
  } else if (d === 1186) dairy(c, f, art);
  else if (d === 2314) {
    landing(f.at(0, 0, 3), -1.357, 3.828, 1.647);
    resident(c, f.at(-.413, .006, 3.347, -.134), 'sit');
    pack(f.at(1.323, 0, 3.613), red);
    resident(c, f.at(.494, 0, 4.186, -1.889));
    parkingBay(c, f.at(-6.092, -.258, 4.155, .198), { model: 'pickup', colour: 0xd3cdb8 }, f.map([-2.302, 0, 9.365]));
  } else if (d === 4262) {
    landing(f.at(0, 0, 3), -1.347, 3.998, 2.179);
    shelter(f.at(2.089, 0, 3.05));
    choppingBlock(f.at(2.576, 0, 4.397, .194));
    resident(c, f.at(1.386, 0, 4.278, 1.235), 'stand', { shirt: 0x98633f });
    guest(-2);
  } else if (d === 5016) {
    landing(f.at(0, 0, 3), -1.352, 3.719, 1.748);
    gallery(c, f);
    art.lantern(f.at(-1.58, 1.557, 3.018));
    art.blade(f.at(-3.461, 2.469, 3.085), 7, .987);
    suitcase(f.at(-1.03, 0, 3.971, .911), 0x844633);
    resident(c, f.at(.257, .008, 3.351, -.324), 'sit');
    resident(c, f.at(1.305, 0, 4.308, -1.783));
    parkingBay(c, f.at(6.309, -.246, 4.381, -.221), { model: 'estate', colour: 0x435f71 }, f.map([-2.358, 0, 8.01]));
  } else if (d === 5494) {
    landing(f.at(0, 0, 3), -1.352, 3.949, 2.329);
    pack(f.at(-.843, 0, 4.011), 0xbe843d);
    resident(c, f.at(.292, .004, 3.349, .177), 'sit');
    resident(c, f.at(2.073, 0, 4.219, .297), 'stand', { shirt: 0x3c7587 });
    camera(f.at(2.274, 0, 4.763, .391));
  }
}

function belvedere(c, f, art) {
  // The roof of the semicircular red veranda is an outdoor terrace.
  // Leave the curved guard rail and approaches to both front doors clear.
  cafeTable(c, f.at(13.328, 3.42, 2.082, .445), { colour: red, shade: true });
  cafeTable(c, f.at(14.511, 3.42, -1.591, 1.258), { colour: red, people: 1 });
  resident(c, f.at(12.164, 3.42, 4.258, .355));
  resident(c, f.at(15.333, 3.42, .373, 1.297), 'stand', { shirt: 0xc4704c });
  resident(c, f.at(5.4, 7.194, 5.919), 'window', { width: .843, height: 1.39 });
  for (const x of [-2.799, 2.799]) art.lantern(f.at(x, 2.082, 6.018));
  art.sign(f.at(0, 1.731, 6.05), 4, .965, .965, red);
  art.sign(f.at(-3.491, 1.616, 6.064), 10, .956, 1.324, green);
  resident(c, f.at(-7.529, -.005, 6.593, .181), 'sit');
  resident(c, f.at(6.854, -.005, 6.587, -.202), 'sit');
  resident(c, f.at(3.564, -.01, 6.698, .439), 'stand', { shirt: 0x8c3424 });
  suitcase(f.at(4.239, -.01, 6.763, -.113), 0x805034);
  flowers(f.at(-.006, -.01, 6.436), 0xeb5245);
}

function kiosk(c, f, art) {
  art.sign(f.at(-5.086, 2.658, 0, -Math.PI / 2), 3, 3.674, .421, 0x226379);
  art.blade(f.at(-4.777, 2.04, 3.675), 6, .79);
  art.sign(f.at(4.068, 1.664, 3.135), 10, .646, .937, 0x5a4c39);
  // A three-sided stand of illustrated postcards.
  const cards = f.at(-1.578, .121, 3.784, .317);
  cards.rod('plain', green, [0, 0, 0], [0, .069, 0], .292, .263, 9);
  cards.rod('plain', green, [0, .056, 0], [0, 1.764, 0], .029, .028, 6);
  for (let j = 0; j < 3; j++) {
    const side = cards.at(0, 0, 0, j * Math.PI * 2 / 3);
    side.box('plain', 0xcecbb8, 0, 1.099, .134, .496, 1.212, .036);
    for (let i = 0; i < 4; i++) {
      for (const s of [-1, 1]) art.picture(side.at(s * .111, .659 + i * .29, .16), (i + j + s) % 2 ? 9 : 10, .207, .252);
      side.box('plain', green, 0, .544 + i * .29, .164, .497, .023, .025, 125);
    }
  }
  resident(c, f.at(-3.308, .118, 3.784, .251), 'sit');
  pack(f.at(-4.334, .12, 3.761), 0x78553a, false);
  resident(c, f.at(3.079, .121, 3.791, -.131), 'sit');
  resident(c, f.at(1.545, 1.118, 3.168), 'window', { width: .942, height: 1.042 });
  resident(c, f.at(1.492, .121, 4.036, -3.015), 'stand', { shirt: 0x377083 });
}

function passInn(c, f, art) {
  for (const x of [-7.963, -5.234]) art.lantern(f.at(x, 2.181, 6.202));
  art.sign(f.at(-6.602, 3.048, 6.223), 0, 4.53, .58, red);
  art.menu(f.at(-4.147, .14, 9.867, .379), 11);
  for (const [x, z, turn, colour, people] of [
    [-11.213, 9.53, .106, red, 2], [-1.673, 9.517, -.195, green, 1],
    [5.268, 9.406, .134, red, 2], [11.729, 9.363, -.14, red, 1],
  ]) cafeTable(c, f.at(x, .14, z, turn), { colour, shade: colour === red, people });
  resident(c, f.at(2.584, .14, 10.688, -.35));
  resident(c, f.at(3.442, .14, 10.223, -.962));
  resident(c, f.at(-8.801, .14, 8.61, .911));
}

export function* upPass(c, set, art) {
  for (const { name, distance, f } of set.houses) {
    const room = f.at(0, 0, 0, 0, 210);
    if (name === 'hut') hut(c, room, distance, art);
    if (name === 'belvedere') belvedere(c, room, art);
    if (name === 'grotto') kiosk(c, room, art);
    if (name === 'passInn') passInn(c, room, art);
    yield;
  }
}
