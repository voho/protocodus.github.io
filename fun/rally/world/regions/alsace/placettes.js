import { linen, steps } from '../vineyard-shops.js';

const ochre = 0xc89239, green = 0x35624f, madder = 0xa7392d;
const ivory = 0xffe7c1, oak = 0x895631, iron = 0x463f33;

// A winegrower's table, beside the old screw press. The arbour leaves
// room for the barrels and loaded handcart to pass on the downhill side.
export function tasting(c, set, v) {
  const pos = c.at(1153.48, -8.17);
  const a = set.frame(pos.x, pos.y + .258, pos.z, pos.angle + Math.PI / 2, 210);
  const p = v.patio(a, 0, 0, 6.94, 3.296, 0);
  for (const x of [-3.187, .123, 3.187]) {
    for (const s of [-1, 1]) {
      const z = s * 1.324;
      p.box('stone', 0xeab798, x, .192, z, .268, .384, .271);
      p.box('boards', oak, x, 1.47, z, .153, 2.22, .152);
      p.rod('boards', oak, [x, 1.957, z], [x, 2.449, .769 * s], .083, .081, 4);
    }
    p.box('boards', oak, x, 2.521, 0, .159, .167, 3.231);
  }
  for (const z of [-1.322, 1.322]) p.box('boards', oak, 0, 2.585, z, 6.891, .207, .173);
  for (let i = 0; i < 10; i++) p.box('boards', oak, i * .72 - 3.24, 2.745, 0, .089, .113, 3.218);
  for (const [x, tone] of [[-2.332, 0xc9d083], [-.501, 0xc5c97b], [1.587, 0xe0d38d], [2.717, 0xe8cb79]]) {
    p.quad('ivy', tone, [x - 1.21, 2.716, -1.67], [x + 1.061, 2.718, -1.61],
      [x + 1.154, 2.796, 1.637], [x - 1.094, 2.798, 1.701]);
    p.quad('ivy', tone, [x - 1.109, 2.34, 1.635], [x + 1.077, 2.274, 1.638],
      [x + 1.134, 2.842, 1.632], [x - 1.091, 2.824, 1.642]);
  }
  // Old vine knuckles climb opposite corners of the structure.
  for (const s of [-1, 1]) {
    const x = s * 3.197, z = s * 1.335;
    p.rod('boards', 0x61442d, [x + .099, 0, z + .147], [x - .144, 1.283, z + .126], .093, .074, 6);
    p.rod('boards', 0x644832, [x - .144, 1.283, z + .126], [x, 2.46, z + .144], .074, .054, 6);
    p.quad('ivy', 0xe7d28f, [x - .537, 1.034, z + .167], [x + .534, 1.076, z + .183],
      [x + .637, 2.776, z + .195], [x - .597, 2.787, z + .185]);
  }
  v.table(p, -1.586, .01, green, { drink: 'wine', turn: .23 });
  v.stall(p, 1.763, -.042, 0, ['grapes', 'wine'], 0);
  v.guest(p, 1.93, -.873, -.13, ivory, 0);
  v.guest(p, 1.118, .773, 2.612, madder, 0);
  v.barrel(p, 2.793, .564, 'wine', 0);
  v.tree(p, -2.662, -.884, 0xff7866, .895, 0);
  steps(p, -.503, 1.652, 0, 2.59, 2, .144);
}

// A small enamel pail with a wire bail.
function pail(f, colour) {
  f.rod('plain', colour, [0, 0, 0], [0, .313, 0], .128, .196, 9);
  f.rod('metal', 0x6a716c, [0, .298, 0], [0, .324, 0], .197, .197, 9, 105, 0x586365);
  for (const s of [-1, 1]) {
    f.rod('metal', iron, [s * .185, .241, 0], [s * .132, .472, 0], .014, .014, 4, 105);
    f.rod('metal', iron, [s * .132, .472, 0], [0, .537, 0], .014, .014, 4, 105);
  }
}

export function dryingYard(v, f, models) {
  // The washhouse has a level floor and the lane falls away to the left.
  // Three progressively shorter treads return the landing to the footway.
  const a = f.at(0, .081, 4.048, 0, 210);
  a.box('paving', 0xf2d6c6, 0, -.366, .278, 8.034, .732, .633);
  a.reserve(0, .271, 4.067, .41);
  for (let j = 0; j < 3; j++) {
    const w = [7.95, 6.42, 4.31][j];
    a.box('stone', 0xecbe9a, .5 * w - 3.984, -.538 - j * .154, .738 + .284 * j, w, .774, .3);
  }
  f.at(.964, .133, 3.068, -.183).model(models.washBasket);
  f.at(-1.824, .133, 2.864, .172).model(models.washBasket, {}, .866);
  v.guest(a, 2.165, .349, 1.236, ivory, 0);
  v.guest(a, 3.338, .208, -.861, 0x385280, 0);
  pail(f.at(.322, .133, 3.206), 0x417c84);
  // A damp linen towel over the sloped lip of the stone basin.
  const rim = f.at(-1.142, .996, 1.698, 0, 105);
  for (const [u, w, tint] of [[-.328, .093, madder], [-.235, .412, ivory], [.177, .055, madder], [.232, .081, ivory]]) {
    rim.quad('plain', tint, [u, -.036, 0], [u + w, -.036, 0], [u + w, .069, .484], [u, .069, .484]);
    rim.quad('plain', tint, [u, .069, .484], [u + w, .069, .484], [u + w, -.44, .491], [u, -.44, .491]);
  }

  const p = v.patio(f, -6.97, 2.216, 5.798, 3.756, -.124);
  const linenLine = p.at(0, 0, -1.616);
  for (const x of [-2.167, 2.167]) {
    linenLine.box('stone', 0xe4c4a4, x, .191, 0, .265, .387, .264);
    linenLine.box('boards', oak, x, 1.23, 0, .102, 2.222, .102);
    linenLine.box('metal', iron, x, 2.367, 0, .143, .088, .147);
  }
  linen(linenLine, 0, 2.217, 0x496b9d, 4.334, true);
  v.guest(p, .42, -.514, 2.82, ochre, 0);
  p.at(.993, .006, -.288, .355).model(models.washBasket);
  pail(p.at(1.663, 0, -.196), 0xf8e8d5);
  v.bench(p, -1.573, .179, green, -1, 0);
  v.tree(p, -2.459, 1.156, 0xff9383, .837, 0);
  steps(p, .664, 1.893, 0, 2.873, 3, .146);

  // The freestanding spring is on a different level to the washing floor.
  v.bicycleBy(f, 6.153, 0x4d7186, { z: 2.897, basket: true, turn: .106 });
  v.guest(f, 4.838, 3.694, .247, 0x86413e);
}

// The Dolder arch, pottery shop and wine inn are on three different
// levels. A sloping run of setts keeps the route from the arch to the
// fountain open. The inn's chairs all sit on its own level plinth.
export function innCourt(v, gate, models) {
  const court = gate.at(0, 0, 0, 0, 330);
  const a = 3.481, b = 15.053;
  const point = (x, z) => [x, .038 + (z - a) * .046, z];
  const base = ([x, , z]) => [x, -.377, z];
  for (const [left, right, colour, finish] of [
    [-1.838, -1.667, 0xd8b69e, 'stone'], [-1.667, 1.65, 0xf6e2cb, 'stone'],
    [1.65, 1.842, 0xc4997f, 'stone'], [1.842, 4.977, 0xead8bd, 'paving'],
  ]) {
    const l = point(left, b), r = point(right, b);
    court.quad(finish, colour, l, r, point(right, a), point(left, a), (right - left) / 2, (b - a) / 2);
    court.quad('stone', 0xead0b7, base(l), base(r), r, l, (right - left) / 1.6, .59);
  }
  for (const u of [-1.838, 4.977]) {
    const l = point(u, u < 0 ? a : b), r = point(u, u < 0 ? b : a);
    court.quad('stone', 0xe9c5a5, base(l), base(r), r, l, 6.72, .6);
  }
  court.reserve(1.59, 9.185, 3.395, 5.798);
  court.reserve(3.622, 9.669, 2.163, 3.191).cutHeight = court.map([0, .144, 0]).y;
  court.box('paving', 0xe9d2bc, 6.103, -.242, 4.236, 5.285, .872, 2.931);
  court.box('stone', 0xeabf9b, 4.178, -.124, 3.228, 1.839, .416, .64);

  const inn = gate.at(8.631, .594, 10.36, -Math.PI / 2, 210);
  inn.box('paving', 0xf6dbc4, 0, -.562, 1.846, 9.393, 1.124, 3.698);
  inn.box('stone', 0xf8cfad, 0, -.078, 3.695, 9.425, .153, .108);
  inn.reserve(0, 1.846, 4.697, 1.85);
  steps(inn, -3.248, 3.697, 0, 2.761, 3, .144);
  steps(inn, -.333, 3.697, 0, 3.041, 2, .138);

  v.table(inn, -.323, 1.683, green, { drink: 'wine', turn: .189 });
  v.table(inn, 2.678, 2.29, madder, { shade: true, turn: -.238 });
  v.guest(inn, -1.24, 2.658, 2.314, ivory, 0);
  v.tree(inn, -1.816, 3.137, 0xff7c88, .882, 0);
  v.tree(inn, 4.13, 3.131, 0xffbcc2, .962, 0);
  v.barrel(inn, 4.146, .612, 'wine', 0);

  // The end of the seating area overlooks the lower fountain yard.
  // A low sandstone rose trough marks the change in level.
  const bed = inn.at(5.022, 0, 1.883, -Math.PI / 2);
  bed.box('rubble', 0xd99c7a, 0, -.361, 0, 3.488, 1.247, .652);
  bed.box('stone', 0xf2bc9f, 0, .262, 0, 3.62, .119, .747);
  bed.box('plain', 0x52402f, 0, .322, 0, 3.409, .034, .557);
  for (const [u, bloom] of [[-1.245, 0xff7c91], [-.36, 0xf7b7bd], [.423, 0xe8395c], [1.196, 0xff928a]]) {
    bed.at(u, .288, .041, u).model(models.rosier, { bloom }, .893);
  }
  bed.reserve(0, 0, 1.818, .382);
}
