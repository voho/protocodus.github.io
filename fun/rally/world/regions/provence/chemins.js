import { footpath } from '../../architecture/driveways.js';
import { steps } from '../vineyard-shops.js';

const local = f => (u, v) => f.map([u, 0, v]);
const shoulder = (c, d, side, inset = .09) => c.at(d, side * (c.route.sample(d).width / 2 + inset));

// Start at the pass, traverse the bank obliquely and turn along the
// lavender headland. The two doors are on the gable beyond the apse.
function abbeyWalk(c, abbey) {
  const at = local(abbey), fork = at(24, -13);
  footpath(c, [
    shoulder(c, 3233, -1), c.at(3235, -7.2), at(52, -2), at(42, -5),
    at(33, -10), fork, at(17, -19.2), at(9, -21.2), at(1, -21),
    at(-13, -17.5), at(-24, -15), at(-28, -12.4), at(-29.5, -8.7),
    at(-29.5, 3.1), at(-28.5, 5.4), at(-26.2, 5.4),
  ], 2.64);
  footpath(c, [at(-29.5, -5.4), at(-26.2, -5.4)], 2.42);
  // A narrower track for the wheelbarrow passes the hives.
  footpath(c, [fork, at(23.4, -4), at(23.2, 6), at(21.86, 13.5),
    at(20.8, 20.4), at(18.9, 25.6), at(14.8, 26.4), at(12.1, 23.1)], 1.59);

  // The church floor stands about three metres above this end of the
  // meadow. Both short flights share a level limestone landing at the top.
  const west = abbey.at(-20, -.115, 0, -Math.PI / 2, 540);
  west.box('rubble', 0xead8bb, 0, -1.932, .854, 13.92, 3.64, 1.831);
  west.box('stone', 0xf6e4cc, 0, -.078, .875, 14.072, .156, 1.906);
  for (const sign of [-1, 1]) {
    const x = 5.4 * sign;
    steps(west, x, 1.823, 0, 2.914, 17, .172);
    for (const side of [-1, 1]) {
      const u = x + side * 1.575;
      west.box('stone', 0xecd4b4, u, -1.338, 1.567, .421, 3.682, .489);
      west.box('stone', 0xffefd7, u, .571, 1.567, .522, .116, .573);
      west.box('stone', 0xecd4b4, u, -2.929, 6.621, .443, 1.36, .392);
      west.rod('metal', 0x554937, [u, .581, 1.58], [u, -2.274, 6.652], .054, .054, 5);
    }
    west.reserve(x, 4.1, 1.8, 2.94);
  }

  // Stone gate cheeks give the field entrance a readable silhouette
  // without interrupting the view of the bell tower from the bend.
  const p = c.at(3235, -7.2), q = at(52, -2);
  const gate = c.architecture.frame(p.x, p.y, p.z, Math.atan2(q.x - p.x, q.z - p.z), 520);
  for (const s of [-1, 1]) {
    const a = gate.at(s * 2.066, gate.ground(s * 2.066, 0), 0);
    a.box('rubble', 0xead2ac, 0, .37, 0, .714, 2.171, .681);
    a.box('stone', 0xffeed9, 0, 1.529, 0, .864, .175, .831);
    a.box('stone', 0xf1dfbc, 0, 1.65, 0, .724, .102, .697);
    a.reserve(0, 0, .436, .439, true);
    const wing = a.at(0, 0, 0, s < 0 ? .851 : 0);
    for (let j = 0; j < 3; j++) {
      const u = s * (.99 + j * 1.256), y = wing.ground(u, 0);
      wing.box('rubble', 0xead9ba, u, y + .083, 0, 1.275, 1.47, .489);
      wing.box('stone', 0xf6e3c2, u, y + .839, 0, 1.276, .152, .541);
      wing.reserve(u, 0, .613, .26, true);
    }
  }
}

// A calade runs beside the chapel and forks to two doorways on the
// lane below. The artist's easels stay on the other side of the steps.
function villageLanes(c, houses) {
  const church = houses.find(h => h.name === 'chapelle').f, at = local(church);
  const fork = at(8.67, -10.58);
  footpath(c, [shoulder(c, 49.8, -1), at(-.42, 9.38), at(0, 5.78)], 2.06);
  footpath(c, [shoulder(c, 59, -1), at(9.8, 5.3), at(9.84, 1.4),
    at(8.31, -5.7), fork, at(11.57, -12.74), at(17.88, -13.27), at(19.76, -15.43), at(19.65, -17.63)], 2.12);
  footpath(c, [fork, at(6, -12.26), at(2.37, -13.3), at(1.11, -14.46), at(.93, -16.58)], 1.66);
  for (const [d, x, front, delta] of [
    [22, -3.167, 3.75, -3.5], [34, -1.75, 3.75, 2.8], [35, -1.75, 3.75, -2.07],
    [63, -1, 2, 1.17], [70, -3.167, 3.75, -3.67], [84, -2.4, 4, 2.87],
    [94, -1.55, 3.75, -.72], [106, -1.75, 3.75, -2.1], [111, -1.75, 3.75, 2.48],
  ]) {
    const { f, side } = houses.find(h => h.distance === d), door = local(f);
    footpath(c, [shoulder(c, d + delta, side), door(x, front + 1.3), door(x, front - .03)], 1.57);
    if (d === 106 || d === 111) steps(f, x, front, 0, 1.57, 2, .14);
  }
}

// Each figure is the centre of one three-metre length of dry wall.
// Turn the rails into the field, leaving the full pedestrian opening.
const gaps = [717.46, 807.38];

export function sheepGate(set, { distance, x, y, z, along }) {
  if (!gaps.some(d => Math.abs(d - distance) < .7)) return false;
  const f = set.frame(x, y, z, along + Math.PI, 210);
  for (const s of [-1, 1]) {
    const u = s * 1.23, a = f.at(u, f.ground(u, 0), 0);
    a.box('rubble', 0xe7d2af, 0, .314, 0, .481, 1.646, .552);
    a.box('stone', 0xf6e3bf, 0, 1.206, 0, .596, .148, .608);
    a.reserve(0, 0, .24, .274, true);
    const leaf = a.at(-s * .129, 0, .303, -s * .12);
    for (const v of [.076, .911]) leaf.box('boards', 0x875537, 0, .503, v, .082, .995, .103);
    for (const h of [.171, .881]) leaf.box('boards', 0x936138, .046, h, .494, .06, .146, .974);
    leaf.rod('boards', 0x885735, [.031, .196, .123], [.031, .866, .877], .059, .059, 4);
  }
  return true;
}

// The survey drive ends at the edge of the pergola. A worn path runs
// round its corner to the front door and an apron serves the barn.
// At 536 m and 2872 m one level, paved gallery already serves both.
function farmhouse(c, f, d) {
  const door = local(f), apron = door(-2.194, 8.44);
  if (d === 536 || d === 2872) {
    footpath(c, [door(0, 8.2), apron, door(-2.4, 7.437)], 1.72);
    steps(f.at(0, .067, 0), -2.403, 7.532, 0, 1.916, d === 2872 ? 2 : 1, .128);
    return;
  }
  footpath(c, [door(0, 8.2), apron, door(-2.443, 7.521), door(-2.4, 4.123)], 1.628);
  // One drive turns onto a paved parking bay. The two hillside barns
  // have steps on the lower side, the last has a level cart entrance.
  const approach = [apron, door(-4.846, 8.684)];
  if (d === 600) approach.push(door(-7.431, 8.522));
  if (d === 742) approach.push(door(-8.715, 8.779), door(-10.526, 8.096), door(-10.526, 6.529));
  if (d === 958) approach.push(door(-6.07, 8.114), door(-8.644, 7.626), door(-10.432, 8.56));
  if (d === 4586) approach.push(door(-8.275, 8.116), door(-10.272, 7.16), door(-10.5, 4.874));
  footpath(c, approach, d === 4586 ? 2.278 : 1.822);
}

export function* approaches(c, set) {
  villageLanes(c, set.houses);
  yield;
  abbeyWalk(c, set.houses.find(h => h.name === 'abbey').f);
  yield;
  // The second borie shares the gate and takes a branch behind the wall.
  const split = c.at(214, c.route.sample(214).width / 2 + 5.54);
  for (const { name, distance, side, f, scale } of set.houses) {
    if (name === 'mas' && distance > 120) farmhouse(c, f, distance);
    if (name === 'distillerie') {
      const door = local(f);
      footpath(c, [shoulder(c, 4487.23, side), door(-4.873, 7.624), door(-5, 5.591), door(-4.98, 3.539)], 1.648);
    }
    if (name !== 'borie') continue;
    const d = gaps.find(at => Math.abs(at - distance) < 2) ?? distance;
    const door = f.map([0, 0, 2.85 * scale]);
    f.box('stone', 0xe9dbbc, 0, .216, 2.923 * scale, 1.356 * scale, .17, .459, 210);
    steps(f.at(0, .301, 0, 0, 210), 0, 3.147 * scale, 0, 1.357 * scale, 2, .15);

    if (distance === 222) {
      footpath(c, [split, c.at(219, 10.384), c.at(221.6, 13), door], 1.19);
    } else {
      const bend = distance === 214 ? split : f.map([.298, 0, 5.6 * scale]);
      footpath(c, [shoulder(c, d, side), shoulder(c, d, side, 2.48), bend, door], 1.39);
    }
  }
}
