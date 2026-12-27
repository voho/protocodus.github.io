import { steps } from '../vineyard-shops.js';

const cream = 0xffe7be, limestone = 0xf3dcba, iron = 0x454239;

// A short village pétanque court on the terrace by the cypresses.
// Keep a clear run from the throwing circle to the small beechwood jack.
function boules(c, set, v, church) {
  const rink = church.at(-9.57, .611, 6.352, 0, 210);
  set.material('gravelYard').map = c.texture('gravel_road');
  rink.box('rubble', limestone, 0, -.744, 0, 10.245, 1.269, 3.626);
  rink.box('gravelYard', 0xffe7bc, 0, -.079, 0, 10.291, .158, 3.667);
  rink.reserve(0, 0, 5.18, 1.853).cutHeight = rink.map([0, -.095, 0]).y;
  for (const s of [-1, 1]) {
    rink.box('boards', 0x946043, 0, .033, 1.801 * s, 10.296, .132, .116);
    rink.box('boards', 0x885a39, 5.101 * s, .05, 0, .122, .172, 3.705);
  }
  steps(rink, 3.853, 1.818, 0, 1.73, 2, .166);
  const chalk = t => [-3.561 + .253 * Math.cos(t), .008, -.119 + .253 * Math.sin(t)];
  for (let i = 0; i < 16; i++)
    rink.rod('plain', 0xf2eed9, chalk(i * Math.PI / 8), chalk((i + 1) * Math.PI / 8), .014, .014, 4, 105);
  for (const [x, z, size, colour] of [
    [3.237, .12, .018, 0xf05328], [3.067, .163, .039, 0x777365], [3.358, -.138, .038, 0x989997],
    [2.78, -.359, .039, 0x535150], [3.996, .39, .037, 0x7d7a71], [-3.402, -.533, .038, 0xb9b6aa],
  ]) {
    rink.rod('metal', colour, [x, .003, z], [x, size, z], size * .484, size, 7, 105);
    rink.rod('metal', colour, [x, size, z], [x, size * 1.96, z], size, size * .45, 7, 105);
  }
  v.guest(rink, -3.56, -.117, 1.54, 0xffecbc, 0);
  v.guest(rink, 3.891, -1.237, -.813, 0xb84e36, 0);
  v.guest(rink, 1.705, -1.236, -1.105, 0x457868, 0);
  const shade = v.patio(church, -6.57, 3.434, 3.973, 1.986, .401);
  v.bench(shade, -.346, -.262, 0x466855, 1, 0);
  v.tree(shade, 1.278, -.268, 0xff887c, .946, 0);
}

// A flower grower's stall. The market canvas folds over a timber ridge
// pole and the ends of the stripes hang below the front crossbar.
function flowers(v, church) {
  const a = v.patio(church, 6.515, 2.92, 3.898, 3.263, -.26);
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      const x = s * 1.533, z = t * .903 - .235;
      a.box('paintedWood', 0x855536, x, 1.103, z, .077, 2.206, .077);
      a.rod('boards', 0x875e42, [x, 2.16, z], [x, 2.68, -.235], .051, .051, 5);
      a.rod('boards', 0x875e42, [x, 1.77, z], [x * .743, 2.148, z], .04, .04, 5);
    }
    a.box('boards', 0x70472e, 0, 2.138, s * .903 - .235, 3.277, .108, .092);
  }
  a.box('boards', 0x845431, 0, 2.68, -.235, 3.463, .081, .085);
  for (let i = 0; i < 11; i++) {
    const x = .314 * (i - 5), u = x - .157, w = x + .157;
    const cloth = i % 2 ? cream : 0xe7a13b;
    for (const sign of [-1, 1]) {
      const eave = sign * 1.162 - .235;
      a.quad('plain', cloth, [u, 2.742, -.235], [w, 2.742, -.235], [w, 2.105, eave], [u, 2.105, eave]);
      a.quad('plain', cloth, [u, 2.105, eave], [w, 2.105, eave], [w, 1.973, eave], [u, 1.973, eave]);
      if (sign > 0) a.surface('plain', cloth,
        [[u, 1.973, eave], [w, 1.973, eave], [x, 1.897, eave]], [[0, 0], [1, 0], [.5, 1]]);
    }
  }
  v.stall(a, 0, .384, 0, ['flowers', 'lavender', 'flowers', 'honey'], 0);
  v.guest(a, -.551, -.35, .573, 0x976397, 0);
  v.guest(a, -.006, 1.193, -2.877, 0x476483, 0);
  v.barrel(a, 1.407, 1.111, 'lavender', 0);
  steps(a, -.183, 1.618, 0, 2.327, 2, .14);
}

// The spring has a rack for visitors' cycles. Its rear wheel rail is
// fastened into the return wall so that the spout and steps stay free.
function springRack(v, spring) {
  const a = spring.at(-2.87, .056, .179, Math.PI / 2, 210);
  for (const x of [-1.23, 1.23]) {
    a.rod('metal', iron, [x, 0, 0], [x, .752, 0], .032, .032, 6);
    a.box('plain', iron, x, .023, 0, .208, .054, .208);
  }
  a.rod('metal', iron, [-1.23, .755, 0], [1.23, .755, 0], .032, .032, 6);
  v.bicycleBy(a, -.04, 0x395e72, { z: -.389, y: 0, reverse: true, bags: true });
  v.bicycleBy(a, .04, 0xa93926, { z: .348, y: 0, basket: true });
}

export function villageSquare(c, set, v) {
  const church = set.houses.find(h => h.name === 'chapelle').f;
  boules(c, set, v, church);
  flowers(v, church);
  springRack(v, set.houses.find(h => h.name === 'fontaine').f);
}
