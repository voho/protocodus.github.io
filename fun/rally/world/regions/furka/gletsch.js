import { bicycle } from '../../architecture/bicycle.js';
import { cafeTable, resident } from '../../architecture/neighbours.js';
import { flowers, landing, steps } from '../ireland/yard.js';
import { pack, portersCart, suitcase } from './travel.js';

const green = 0x375747, red = 0xa5352d, dark = 0x344c61;

// The central portico gives onto a pair of retaining walls with stone
// copings. The restaurant side is a little shorter to clear the coach bay.
function balustrade(f, length) {
  const n = Math.round(length / 1.442);
  for (let i = 0; i <= n; i++) {
    const x = length * i / n;
    f.box('plain', green, x, .506, 0, .084, 1.037, .087);
    f.box('plain', 0xdcd7c9, x, 1.058, 0, .131, .094, .132);
  }
  for (const h of [.329, .962]) f.box('plain', green, length / 2, h, 0, length, .073, .082);
}

function terrace(set, f, side) {
  const end = side < 0 ? 16.61 : 17.593, start = 3.004, w = end - start;
  const x = side * (start + end) / 2;
  f.box('rubble', 0xbfc6bf, x, -1.268, 8.734, w, 2.314, 4.411, 620);
  f.box('stone', 0xebe6d9, x, -.058, 8.731, w + .006, .166, 4.521, 620);
  f.reserve(x, 8.727, w / 2, 2.317).cutHeight = f.map([0, -.089, 0]).y;
  set.solid(f, x, 9.02, w / 2, 1.959);
  balustrade(f.at(x - w / 2 + .093, .025, 10.822), w - .186);
  balustrade(f.at(side * (end - .093), .025, 6.579, -Math.PI / 2), 4.231);
  balustrade(f.at(side * (start + .095), .025, 8.794, -Math.PI / 2), 2.003);
}

export function grandHotel(c, set, f, art) {
  for (const s of [-1, 1]) terrace(set, f, s);
  const x0 = -9.6, x1 = 9.6;
  // Guests stand inside the balcony rails, leaving the central windows clear.
  resident(c, f.at(x0 + .419, 3.82, 7.112, .261), 'stand', { shirt: 0xb96c42 });
  resident(c, f.at(x1 - .592, 6.92, 7.106, .45));
  resident(c, f.at(x1 + .412, 6.92, 7.142, -.674));
  resident(c, f.at(-3.22, 7.092, 6.439), 'window', { width: .858, height: 1.388 });
  resident(c, f.at(17.937, 3.992, 4.101, Math.PI / 2), 'window', { width: .861, height: 1.408 });
  // Side returns to the timber balcony rails.
  for (const x of [x0, x1])
    for (const y of [3.82, 6.92, 10.02])
      for (const s of [-1, 1]) {
        f.box('plain', 0x765034, x + s * 1.426, y + .97, 7.021, .09, .09, 1.077);
        for (const z of [6.688, 6.999, 7.318]) f.box('plain', 0x765034, x + s * 1.426, y + .477, z, .067, .961, .072);
      }
  for (const x of [-1.374, 1.374]) art.lantern(f.at(x, 2.237, 6.518));
  art.sign(f.at(9.607, 2.874, 6.546), 0, 5.483, .647, red);
  art.blade(f.at(16.993, 2.409, 6.566), 4, .977);
  art.menu(f.at(3.767, .025, 9.738, .468), 11);
  art.sign(f.at(-8.069, 1.652, 6.526), 10, .946, 1.367, green);
  cafeTable(c, f.at(5.572, .025, 8.751, -.203), { colour: red, shade: true });
  cafeTable(c, f.at(9.106, .025, 9.218, .227), { colour: green, people: 1 });
  cafeTable(c, f.at(13.089, .025, 8.663, -.288), { colour: red, shade: true });
  cafeTable(c, f.at(-11.916, .025, 9.049, .151), { colour: green, shade: true, drink: 'wine' });
  cafeTable(c, f.at(-7.914, .025, 8.715, -.356), { colour: green, people: 0 });
  for (const [x, tint] of [[-15.484, 0xd93639], [-5.201, 0xffc788], [7.386, 0xef604c], [15.674, 0xe84135]]) {
    flowers(f.at(x, .737, 10.959), tint, true);
    for (const u of [x - .339, x + .339]) {
      f.box('plain', green, u, .863, 10.838, .037, .284, .067, 125);
      f.box('plain', green, u, .721, 10.955, .037, .046, .312, 125);
    }
  }
  // A porter by the steps and luggage inside the shelter of the canvas.
  resident(c, f.at(1.642, .025, 7.847, -.422), 'stand', { shirt: 0x873936 });
  suitcase(f.at(2.093, .025, 8.107, .526), 0x946241);
  resident(c, f.at(-1.877, .025, 8.146, .525));
  bicycle(f.at(-5.029, .025, 7.092), { reverse: true, bags: true, paint: 0x805038 });
}

export function postBus(c, f, art) {
  // The small yellow stop and timetable already stand on the kerb.
  for (const s of [-1, 1]) {
    const face = f.at(-2.13, 2.71, -5.68 + s * .092, s < 0 ? Math.PI : 0);
    art.picture(face, 12, .742, .217);
    art.picture(f.at(-2.13, 1.42, -5.68 + s * .068, s < 0 ? Math.PI : 0), 8, .314, .482);
  }
  // Passenger door between z=1.2 and 2.1, with free access along the apron.
  resident(c, f.at(-1.936, -.022, .297, -.893), 'stand', { shirt: 0xcc854c });
  suitcase(f.at(-2.096, -.022, -.406, 1.782), 0x904034);
  resident(c, f.at(-2.117, -.022, -2.226, -1.783));
  resident(c, f.at(-1.811, -.022, -3.321, -.634));
  pack(f.at(-1.932, -.022, -4.139, -2.06), 0x466469, false);
  resident(c, f.at(-.84, -.022, -5.441, -1.016), 'stand', { shirt: 0x324961 });
  suitcase(f.at(-.12, -.022, -5.649, -.386));
}

export function station(c, f, art) {
  art.sign(f.at(9.23, 2.962, 3.158), 2, 3.856, .462, dark);
  art.sign(f.at(-7.067, 1.474, 0, -Math.PI / 2), 9, 1.122, 1.472, green);
  art.sign(f.at(-.549, 1.566, 3.491), 8, .861, 1.06, green);
  art.sign(f.at(.553, 1.552, 3.492), 9, .813, 1.092, dark);
  steps(f.at(0, .018, 6.066), 3.056);
  resident(c, f.at(-4.478, .067, 3.932, .102), 'sit');
  suitcase(f.at(-3.196, .059, 3.972, .164), 0x465147);
  resident(c, f.at(-.272, .015, 4.636, -2.953));
  resident(c, f.at(3.124, .019, 4.941, 2.192));
  resident(c, f.at(4.466, .069, 3.939, -.237), 'sit', { shirt: 0xa64e2a });
  portersCart(f.at(6.854, .022, 4.876, .144));
  resident(c, f.at(8.389, .022, 4.742, -.635), 'stand', { shirt: dark });
  resident(c, f.at(-1.788, 4.348, 3.34), 'window', { width: .882, height: 1.317 });
}

export function chapel(c, f) {
  landing(f, -2.13, 2.14, 1.747, 0, 1.922);
  flowers(f.at(-1.561, 0, .672), 0xffecd3);
  resident(c, f.at(1.512, 0, .967, -.325));
  f.box('plain', 0x584b3d, -1.671, 1.556, .038, .987, 1.233, .102);
  f.box('plain', 0xaca483, -1.671, 1.489, .097, .832, .945, .024);
  for (const x of [-1.873, -1.472]) f.box('plain', 0xffefcf, x, 1.493, .129, .324, .677, .013, 125);
  f.box('plain', 0x5b4835, -1.668, 2.213, .113, 1.129, .102, .292);
}
