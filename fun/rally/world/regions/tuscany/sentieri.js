import { bicycle } from '../../architecture/bicycle.js';
import { footpath } from '../../architecture/driveways.js';
import { gradeLane } from '../../architecture/hillside.js';
import { resident } from '../../architecture/neighbours.js';
import { estatePaths } from './poderi.js';

// In the borghi the worn, pale verges widen into little forecourts. Start
// at the gaps in the walls and finish at the actual door or foot of a stair.
// [house station, entrance station, clear width, turns in the house frame]
const approaches = [
  [34, 41, 2.25, [-5.91, 13.42], [-4.56, 10.77], [-4.56, 5.12]],
  [62, 63.2, 2.38, [2.77, 9.16], [2.60, 3.64]],
  [92, 91.6, 2.54, [1.32, 8.53], [0, 7.25], [0, 6.18]],
  [486, 488, 1.64, [-1.9, 4.41]],
  [505, 507.8, 1.91, [2.6, 3.63]],
  [522, 526.7, 2.12, [-4.36, 9.54], [-4.31, 4.59]],
  [530, 531, 1.65, [.04, 1.38]],
  [552, 550.1, 1.48, [-1.9, 4.45]],
  [562, 557.5, 1.83, [4.23, 8.71], [4.62, 5.12]],
  [584, 585.2, 1.87, [-2.13, 11.31], [-1.89, 4.53]],
  [4424, 4422, 2.37, [-4.41, 12.62], [-4.28, 9.21]],
  [4526, 4524.1, 1.44, [-1.9, 4.53]],
  [4532, 4534.7, 1.55, [-1.9, 4.47]],
  [4552, 4550.7, 2.62, [1.34, 9.57], [.21, 7.03], [0, 6.21]],
  [4574, 4575.6, 1.62, [-1.9, 4.47]],
  [4596, 4596, 2.17, [-.37, 10.06], [.018, 5.11]],
  [4602, 4604.6, 2.06, [2.6, 3.71]],
];

function doorstep(f, x, z, width) {
  const fall = -f.ground(x, z + .37);
  if (fall < .154) return;
  const n = Math.min(4, Math.floor(fall / .156));
  for (let i = 0; i < n; i++) {
    const top = -.156 * (i + 1);
    f.box('stone', 0xead6b2, x, top - .38, z + .184 + i * .333, width + .13 * i, .76, .384);
  }
}

// A clay jardinière with a clipped rosemary bush and little pale blossoms.
function rosemary(f) {
  f.rod('plain', 0xae5632, [0, 0, 0], [0, .404, 0], .164, .273, 11);
  f.rod('plain', 0xc36d44, [0, .36, 0], [0, .433, 0], .286, .282, 11, 155, 0x48331f);
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4, r = .083 * Math.sqrt(i);
    const x = r * Math.cos(a), z = r * Math.sin(a), h = .95 - .033 * i;
    f.rod('plain', i % 2 ? 0x557039 : 0x38533d, [x * .44, .41, z * .44], [x, h, z], .121, .059, 5);
    if (i % 3) f.rod('plain', i % 2 ? 0xada0ea : 0xdcd6f1, [x, h - .05, z], [x, h + .078, z], .044, .014, 5);
  }
}

// A public drinking fountain beside the upper chapel. The spout projects
// over a hollow stone basin. Water is still visible below the coping.
function font(f) {
  const pale = 0xe7d2ab, green = 0x41635a;
  f.box('stone', pale, 0, .386, 0, .694, 1.785, .28);
  f.box('stone', 0xc79364, 0, 1.307, 0, .751, .092, .369);
  f.box('stone', pale, 0, .039, .298, .902, .689, .624);
  f.box('plain', 0x597c70, 0, .391, .331, .813, .027, .476);
  for (const s of [-1, 1]) f.box('stone', pale, s * .409, .416, .334, .084, .145, .55);
  f.box('stone', pale, 0, .413, .602, .913, .148, .086);
  f.rod('metal', green, [0,.961,.115], [0,.961,.211], .119, .108, 8);
  f.rod('metal', 0xb5975e, [0,.961,.19], [0,.961,.402], .041, .033, 8);
  f.rod('metal', 0xad8a4c, [0,.962,.396], [0,.881,.396], .034, .032, 8);
  f.rod('metal', green, [0,.97,.273], [0,1.049,.273], .017, .015, 6);
  f.box('metal', green, 0, 1.062, .273, .121, .021, .034);
}

function chapel(f, upper) {
  for (let i = 0; i < 2; i++)
    f.box('stone', 0xf3ddbf, 0, -.247 - .139 * i, 6.363 + i * .324, 4.22 + .26 * i, .782, .353);
  const porch = f.at(0, 0, 0, 0, 170);
  for (const x of [-1.61, 1.61]) {
    const s = porch.at(x, 2.47, 5.02);
    s.rod('metal', 0x383531, [0, .202, 0], [0, .235, .302], .021, .022, 5);
    s.rod('plain', 0xecd4a0, [0, -.169, .285], [0, .12, .285], .081, .134, 5);
    s.rod('metal', 0x3e3933, [0, .117, .285], [0, .242, .285], .167, .036, 5);
    s.rod('metal', 0x3e3933, [0, -.226, .285], [0, -.16, .285], .033, .115, 5);
    if (!upper) rosemary(porch.at(x, .283, 5.676));
  }
  if (upper) font(porch.at(-2.379, -.009, 5.153));
  else {
    // The thin iron cross is fixed to a stone saddle above the pediment.
    f.box('stone', 0xf9e4ca, 0, 7.034, 5.12, .401, .308, .39, 370);
    f.box('metal', 0x423e37, 0, 7.784, 5.132, .087, 1.29, .094, 370);
    f.box('metal', 0x423e37, 0, 8.016, 5.132, .797, .088, .09, 370);
  }
}

function pieve(c, f, mouth) {
  const at = (u, v) => f.map([u, 0, v]);
  footpath(c, [mouth, at(-15.6, 15.9), at(-9.1, 14.72), at(-4.4, 13.62), at(-1.36, 12.47), at(.06, 10.93), at(.06, 9.41)], 2.36);
  // A low vineyard wall beside the lane doubles as a seat for cyclists.
  const ledge = f.at(-8.79, f.ground(-8.79, 12.39) + .043, 12.39, .186, 212);
  ledge.box('rubble', 0xdcbb94, 0, -.238, 0, 5.46, 1.193, .596);
  ledge.box('stone', 0xe7c69e, 0, .401, 0, 5.527, .096, .663);
  resident(c, ledge.at(-.126, 0, .045, .28), 'sit', { shirt: 0xc64834 });
  const wheel = f.at(-10.493, f.ground(-10.493, 13.192), 13.192, .207, 183);
  bicycle(wheel, { paint: 0x345477, bags: true });
  const visitor = f.at(-7.21, f.ground(-7.21, 13.07), 13.07, -1.383, 183);
  resident(c, visitor, 'stand', { shirt: 0x3d7188, onSoil: true });
}

export function* sentieri(c, set) {
  const houses = new Map(set.houses.map(h => [h.distance, h]));
  const verge = (d, side) => c.at(d, side * (c.route.sample(d).width / 2 + .05));
  for (const [site, mouth, width, ...route] of approaches) {
    const { f, side, name } = houses.get(site);
    footpath(c, [verge(mouth, side), ...route.map(([u, v]) => f.map([u, 0, v]))], width);
    if (name === 'chapel') chapel(f, site === 4552);
    else if (name === 'house') doorstep(f, -1.90, 4.416, 1.63);
    else if (name === 'fienile') doorstep(f, 2.6, 3.61, 2.82);
    yield;
  }
  pieve(c, set.houses.find(h => h.name === 'pieve').f, verge(597, 1));
  // Barn spurs depart the avenue on the farm side of the gateposts.
  for (const [barn, farm, u, v] of [[1226,1204,-2.61,3.8], [3024,2996,-2.597,7.23]]) {
    const house = houses.get(farm);
    const gate = house.f.map([0, 0, house.box.max.z + 1]);
    const [, turn, door] = c.farmLanes.find(([, , d]) => d.x === gate.x && d.z === gate.z);
    const t = 8 / Math.hypot(turn.x - door.x, turn.z - door.z);
    const junction = { x: door.x + t * (turn.x - door.x), z: door.z + t * (turn.z - door.z) };
    const f = houses.get(barn).f;
    const bend = f.map([u, 0, 10.48]), toe = f.map([u, 0, v]);
    footpath(c, [junction, bend, toe], 2.21);
    if (barn === 3024) {
      // Share the level of the avenue at the fork, then climb to the
      // existing six stone steps up to the barn's loading platform.
      junction.y = (1 - t) * (gate.y - .08) + t * turn.y;
      toe.y -= .98;
      bend.y = toe.y - .48;
      gradeLane(c, junction, bend, 1.31);
      gradeLane(c, bend, toe, 1.31);
    }
  }
  estatePaths(c);
}
