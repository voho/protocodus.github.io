import { bicycle } from '../architecture/bicycle.js';
import { cafeTable, parkCar, resident } from '../architecture/neighbours.js';

// Coordinates are those of the front wall, measured from its middle at
// ground level. +x runs to the right of a doorway, +z out towards the street.
const iron = 0x39362f, brass = 0xe7b360, oak = 0x834c2e, wood = 0xcd9558, ivory = 0xfff1d0;
const halfTurn = Math.PI / 2;

// The three local sign painters share a cutting plan.
// See scripts/rally/models/vineyard-signs.py for the artwork and type.
function lettering(f, index, width, height, pitch = 0) {
  const [x, y, dx, dy] = index < 12 ? [index % 2 * 512, Math.floor(index / 2) * 112, 512, 112]
    : index < 20 ? [(index - 12) * 128, 672, 128, 184] : [(index - 20) * 146, 856, 146, 168];
  const l = (x + 3) / 1024, r = (x + dx - 3) / 1024, t = 1 - (y + 3) / 1024, b = 1 - (y + dy - 3) / 1024;
  const w = width * .5, h = height * .5;
  f.surface('villageSign', 0xffffff,
    [[-w, -h, pitch], [w, -h, pitch], [w, h, -pitch], [-w, h, -pitch]],
    [[l, b], [r, b], [r, t], [l, t]], 210);
}

export function nameboard(f, index, x, y, width, z = .08, height = width * .204) {
  f.box('paintedWood', 0x5c3628, x, y, z - .041, width + .071, height + .065, .097, 210);
  f.box('paintedWood', 0xb78445, x, y + height * .5 + .032, z - .026, width + .116, .044, .154, 210);
  lettering(f.at(x, y, z + .016), index, width, height);
}

// A painted ceramic panel. On a south-facing gable the local painter
// has laid out hour lines for that wall and set the style parallel to
// the Earth's axis. The stork at the winegrower's is a simpler tile.
export function tile(f, x, y, size, latitude) {
  const panel = f.at(x, y, .064, 0, 210);
  panel.box('stone', 0xead8b8, 0, 0, -.048, size + .085, size + .085, .083);
  lettering(panel, 26, size, size);
  if (!latitude) return;
  const r = .326 * size, h = size / 6, phi = latitude * Math.PI / 180;
  const tip = [-r * Math.cos(phi) * Math.sin(f.angle), h - r * Math.sin(phi), r * Math.cos(phi) * Math.cos(f.angle)];
  panel.rod('metal', iron, [0, h, 0], tip, .023, .017, 6);
  panel.rod('metal', iron, [tip[0], tip[1], 0], tip, .013, .013, 5);
  panel.rod('metal', brass, [0, h, 0], [0, h, .023], .043, .043, 8);
}

// Wrought-iron tie plates over the ends of the floor joists.
export function ties(f, xs, heights) {
  for (const x of xs) for (const h of heights) {
    const a = f.at(x, h, .037, 0, 210);
    a.rod('metal', iron, [0, 0, -.04], [0, 0, .032], .099, .089, 7);
    a.rod('metal', iron, [-.068, -.307, 0], [.068, .307, 0], .044, .044, 4);
    a.rod('metal', iron, [-.049, 0, .051], [.049, 0, .051], .052, .052, 4);
  }
}

// A painted board on chains under a curled iron arm, legible both ways.
export function hanging(f, index, x, height = 2.98) {
  const a = f.at(x, height, 0, halfTurn, 210);
  a.box('metal', iron, -.044, -.14, 0, .109, .56, .12);
  a.rod('metal', iron, [0, 0, 0], [-1.48, .021, 0], .032, .027, 6);
  a.rod('metal', brass, [-1.475, -.037, 0], [-1.475, .117, 0], .072, .008, 7);
  const arc = [[-.055, -.335], [-.233, -.31], [-.431, -.113], [-.7, .049],
    [-.939, .066], [-1.112, .124], [-1.099, .238], [-1.015, .259], [-.981, .197]];
  for (let i = 1; i < arc.length; i++) a.rod('metal', iron, [...arc[i - 1], 0], [...arc[i], 0], .018, .019, 4);
  for (const u of [-1.205, -.695]) a.rod('metal', iron, [u, 0, 0], [u, -.177, 0], .016, .016, 4);
  a.box('paintedWood', 0x69402d, -.95, -.581, 0, .864, .864, .084);
  for (const s of [-1, 1]) {
    lettering(a.at(-.95, -.581, s * .049, s < 0 ? Math.PI : 0), 20 + index, .82, .82);
    a.box('metal', brass, -.95, -.581 + .432 * s, 0, .92, .04, .098);
  }
}

// The blind rolls over two folding arms. The existing Alsatian striped
// awnings are part of the buildings and share their painted shutters.
export function awning(f, x, width, colour, height = 3.14, reach = 1.48) {
  const a = f.at(x, height, 0, 0, 210), stripes = Math.ceil(width / .53) * 2 + 1;
  for (let i = 0; i < stripes; i++) {
    const l = width * (i / stripes - .5), r = l + width / stripes, cloth = i % 2 ? ivory : colour;
    a.quad('plain', cloth, [l, -.424, reach], [r, -.424, reach], [r, 0, 0], [l, 0, 0]);
    a.quad('plain', cloth, [l, -.59, reach], [r, -.59, reach], [r, -.424, reach], [l, -.424, reach]);
    a.surface('plain', cloth, [[l, -.59, reach], [(l + r) / 2, -.638, reach], [r, -.59, reach]], [[0, 1], [.5, 0], [1, 1]]);
  }
  for (const u of [.1 - width / 2, width / 2 - .1])
    a.rod('metal', iron, [u, -.751, .012], [u, -.435, reach - .045], .023, .017, 5);
  a.box('paintedWood', iron, 0, -.449, reach - .034, width, .043, .048);
  a.box('paintedWood', colour, 0, .027, .041, width + .11, .129, .171);
}

function chalkboard(f, index) {
  const angle = .213;
  for (const side of [-1, 1]) {
    const g = f.at(0, 0, 0, side > 0 ? 0 : Math.PI, 210);
    for (const u of [-.336, .336])
      g.rod('paintedWood', oak, [u, -.022, .278], [u, 1.206, .017], .043, .037, 4);
    g.quad('paintedWood', wood, [-.342, .19, .247], [.342, .19, .247], [.342, 1.163, .04], [-.342, 1.163, .04]);
    lettering(g.at(0, .68, .156), 12 + index, .607, .887, angle * .4435);
    g.box('paintedWood', oak, 0, .183, .248, .723, .059, .091);
  }
  f.rod('plain', brass, [-.382, 1.19, 0], [.382, 1.19, 0], .032, .032, 5);
}

// Brass letter flap, latch and bell. The centre of the frame is the
// middle of the recessed door opening, not the outside of its stonework.
export function entrance(f, x, width, { reveal = .22, mail = true, left = false, bell = true } = {}) {
  const a = f.at(x, 0, .033 - reveal, 0, 105);
  const side = left ? -1 : 1, grip = (width > 1.46 ? .124 : width * .31) * side;
  a.box('metal', 0xa68050, grip, 1.095, .014, .07, .235, .024);
  a.rod('metal', brass, [grip, 1.102, .021], [grip, 1.102, .132], .033, .059, 8);
  if (mail) {
    const off = width > 1.46 ? -.22 * width * side : 0;
    a.box('metal', 0xc89253, off, .859, .016, .344, .107, .037);
    a.box('plain', 0x382a23, off, .865, .039, .294, .053, .012);
  }
  if (bell) {
    const p = x + (width * .5 + .078) * side;
    f.box('metal', 0x947347, p, 1.32, .064, .092, .169, .063, 105);
    f.rod('plain', ivory, [p, 1.315, .093], [p, 1.315, .109], .027, .025, 6, 105);
  }
}

// A few part-drawn, slatted blinds at the top of a real window reveal.
export function blind(f, x, head, width, drop, tone = 0xc6975b) {
  const a = f.at(x, head, -.044, 0, 105);
  a.box('plain', tone, 0, -.5 * drop, 0, width - .06, drop, .028);
  for (let y = .034; y < drop; y += .066)
    a.box('plain', 0x77523c, 0, -y, .013, width - .06, .013, .011);
  a.rod('paintedWood', tone, [.028 - width / 2, -drop, .012], [width / 2 - .028, -drop, .012], .047, .047, 6);
}

// A line braced out from the plaster, with a little sag under the sheets.
// Each cloth is folded across its width and caught with two wooden pegs.
export function linen(f, x, y, colour, span = 3.15, reverse = false) {
  const a = f.at(x, y, 0, 0, 210);
  const cord = (s) => [s * span, s * s * .51 - .128, .576];
  for (const s of [-.5, .5]) a.rod('metal', iron, [s * span, -.12, .024], cord(s), .022, .013, 5);
  for (let i = -4; i < 4; i++) a.rod('plain', 0x776853, cord(i / 8), cord((i + 1) / 8), .009, .009, 4);
  const pieces = [[-.438, -.243, .712, colour], [-.197, .156, 1.118, 0xfff5dc], [.183, .318, .643, 0xd4e1e1], [.35, .474, .532, colour]];
  for (const [left, right, drop, cloth] of pieces) {
    const point = (i, v) => {
      const t = (reverse ? -1 : 1) * (left + (right - left) * i / 6), [u, h, z] = cord(t);
      return [u + v * .073, h - drop * v + .019 * Math.cos(i * 2 + v), z + .123 * v + (.011 + v * .046) * Math.sin(i * 2)];
    };
    for (const i of [1, 5]) {
      const [u, h, z] = point(i, 0);
      a.box('plain', wood, u, h - .007, z + .012, .029, .104, .03, 105);
    }
    for (let i = 0; i < 6; i++)
      for (const [s, e, tint] of [[0, .87, cloth], [.87, .934, cloth === colour ? ivory : colour], [.934, 1, cloth]])
        a.quad('plain', tint, point(i, e), point(i + 1, e), point(i + 1, s), point(i, s));
  }
}

// A case fits two abreast on the cart. Flutes have a long tapered
// shoulder. Olive oil is sold in shorter, broad-shouldered bottles.
function bottleCase(f, oil, blue) {
  const dark = oil ? 0x4f621e : blue ? 0x374e48 : 0x643736, foil = oil ? 0xd5a348 : blue ? 0xd8994c : 0xa43e31;
  f.box('paintedWood', 0x965c37, 0, .044, 0, .646, .088, .277);
  for (const z of [-.133, .133]) f.box('paintedWood', wood, 0, .108, z, .646, .051, .022);
  for (const x of [-.309, .309]) f.box('paintedWood', wood, x, .112, 0, .027, .131, .277);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * .112, z = i % 2 ? .045 : -.047, neck = oil ? .305 : .386;
    f.rod('plain', dark, [x, .078, z], [x, .276, z], .047, .047, 6);
    f.rod('plain', dark, [x, .271, z], [x, neck, z], .047, .018, 6);
    f.rod('plain', foil, [x, neck - .012, z], [x, neck + .07, z], .021, .021, 6);
    f.quad('plain', ivory, [x - .035, .159, z + .047], [x + .035, .159, z + .047], [x + .035, .238, z + .047], [x - .035, .238, z + .047]);
  }
}

function bunches(f, lavender, red) {
  const blooms = lavender ? [0x7d5bb5, 0x9c83d6, 0x554184] : red ? [0xffe6da, 0xcf3a27, 0xea666c] : [0xf8d555, 0xfff0d7, 0xe87521];
  for (let i = -1; i < 2; i++) {
    const x = i * .213, z = i === 0 ? .048 : -.028;
    f.rod('plain', lavender ? 0xc28b5b : 0x709183, [x, 0, z], [x, .192, z], .066, .098, 8);
    for (let k = 0; k < 6; k++) {
      const t = k * 2.4 + i * .65, a = Math.cos(t), b = Math.sin(t), r = .127 - k * .017;
      const base = [x + a * r, .29 + k * .016, z + b * r], end = [x + a * (r + .022), base[1] + (lavender ? .114 : .056), z + b * (r + .022)];
      f.rod('plain', i === 0 ? 0x52773e : 0x6a8637, [x, .147, z], base, .036, .021, 4);
      f.rod('plain', blooms[k % 3], base, end, lavender ? .031 : .056, lavender ? .015 : .048, 5);
    }
  }
}

function wheel(f, x, y, z, radius, rind) {
  f.rod('plain', rind, [x, y, z], [x, y + .126, z], radius, radius, 10, 105, 0xffde91);
  f.rod('plain', 0xa26038, [x, y + .068, z], [x, y + .082, z], radius + .002, radius + .002, 10);
}

function honey(f) {
  for (let k = 0; k < 6; k++) {
    const x = ((k % 4) - (k < 4 ? 1.5 : .5)) * .153, y = k < 4 ? 0 : .19;
    f.rod('plain', k % 3 ? 0xca6e16 : 0xe89c16, [x, y, 0], [x, y + .168, 0], .068, .064, 8);
    f.rod('plain', 0xe5b53f, [x, y + .168, 0], [x, y + .192, 0], .068, .068, 8);
    f.box('plain', 0xffe8b3, x, y + .09, .064, .091, .064, .012);
  }
}

function crate(f, fruit) {
  const colour = { apples: 0x9bb13f, tomatoes: 0xd44121, peaches: 0xf3a648, grapes: 0x473052 }[fruit];
  f.box('paintedWood', oak, 0, .045, 0, .687, .092, .352);
  for (const z of [-.171, .171]) f.box('paintedWood', wood, 0, .131, z, .714, .057, .025);
  for (const x of [-.349, .349]) f.box('paintedWood', wood, x, .112, 0, .027, .171, .361);
  for (let k = 0; k < 14; k++) {
    const x = (k % 5 - (k < 10 ? 2 : 1.5)) * .124, y = k < 10 ? .134 : .219;
    const z = k < 5 ? .078 : k < 10 ? -.078 : .004;
    f.rod('plain', colour, [x, y - .045, z], [x, y + .04, z], .062, .057, 6);
    f.rod('plain', colour, [x, y + .04, z], [x, y + .066, z], .057, .024, 6);
    if (k >= 10) f.quad('plain', 0x507039, [x, y + .058, z], [x + .035, y + .092, z - .026], [x + .087, y + .08, z], [x + .05, y + .063, z + .032]);
  }
}

function wares(models, f, type, alternate = false) {
  switch (type) {
    case 'wine': case 'oil': bottleCase(f, type === 'oil', alternate); break;
    case 'flowers': case 'lavender': bunches(f, type === 'lavender', alternate); break;
    case 'bread': f.model(models.breadbasket, {}, alternate ? .87 : 1); break;
    case 'cake': f.model(models.kougelhopf, {}, alternate ? .89 : 1); break;
    case 'soap': f.model(models.savon, {}, alternate ? .91 : 1); break;
    case 'pottery': f.model(models.pitchers, { glaze: alternate ? 0xffb243 : 0x589ac4 }, alternate ? .88 : 1); break;
    case 'honey': honey(f); break;
    case 'cheese':
      wheel(f, -.17, 0, 0, .152, 0xe7a542);
      wheel(f, .135, 0, 0, .141, 0xb56938);
      wheel(f, -.137, .126, 0, .126, 0xf2cc69);
      wheel(f, -.168, .252, 0, .105, 0xc46b38);
      break;
    default: crate(f, type);
  }
}

// A display fits over a ground-floor window. Retain the house's original
// doorway and step. Use a dark reveal and real depth behind the woodwork.
function shopfront(models, f, x, title, tint, stock, width, low) {
  const a = f.at(x, 0, 0, 0, 210), wall = .199, head = low ? 1.842 : 2.099;
  a.box('paintedWood', tint, 0, head * .5, wall, width, head, .333);
  a.box('paintedWood', 0x503624, 0, -.164, .363, width, .594, .671);
  a.box('plain', 0x291e18, 0, (head + .611) / 2, .376, width - .196, head - .59, .031);
  const bays = width > 2.66 ? 3 : 2, span = (width - .21) / bays;
  for (const s of [-1, 1]) {
    const jamb = s * (width * .5 - .074);
    a.box('paintedWood', tint, jamb, head * .5, .436, .179, head, .509);
    for (const y of [.123, head - .087]) a.box('paintedWood', tint, jamb, y, .448, .238, .158, .55);
    a.box('plain', brass, jamb, head * .5, .699, .022, head - .379, .011, 105);
  }
  for (let k = 0; k < bays; k++) {
    const u = (k + .5 - bays / 2) * span;
    a.box('paintedWood', tint, u, .372, .487, span - .132, .372, .267);
    a.box('plain', 0x402921, u, .377, .623, span - .248, .242, .014);
    a.box('paintedWood', tint, u, .377, .632, span - .295, .198, .018);
    if (k > 0) a.box('paintedWood', tint, u - span / 2, (head + .583) / 2, .707, .047, head - .583, .055);
    // Small cream tickets along the lip of the display.
    const tag = a.at(u - .131, k % 2 ? 1.218 : .652, .81, 0, 105);
    tag.box('plain', ivory, 0, 0, 0, .188, .082, .012);
    tag.box('plain', oak, 0, .012, .008, .135, .013, .008);
    tag.box('plain', oak, 0, -.015, .008, .075, .009, .008);
    for (let shelf = 0; shelf < 2; shelf++) {
      const type = stock[(k + shelf * (bays - 1)) % stock.length];
      wares(models, a.at(u, .679 + shelf * .577, .579, .063 * (k - .7), 105), type, Boolean((shelf + k) % 2));
    }
  }
  for (const y of [.64, 1.217, head - .036]) {
    a.box('paintedWood', tint, 0, y, .536, width + .115, .078, .503);
    a.box('plain', brass, 0, y + .014, .79, width + .127, .021, .013, 105);
  }
  const h = low ? .319 : .394;
  a.box('paintedWood', tint, 0, head + h * .5, .362, width + .039, h + .083, .695);
  nameboard(a, title, 0, head + h * .5, width - .113, .746, h);
}

// Place the top landing at the outer edge of the terrace. Steps descend
// along the new +z, with a solid riser extending below the sloping yard.
export function steps(f, x, z, turn, width, count, rise = .159) {
  const edge = f.at(x, 0, z, turn, 210), h = count * rise + .313;
  for (let i = 0; i < count; i++) {
    const y = -(i + 1) * rise;
    edge.box('stone', 0xe7be96, 0, y - h / 2, .146 + i * .294, width, h, .301);
    edge.box('stone', 0xffe6c1, 0, y - .025, .281 + i * .294, width + .012, .057, .108);
  }
  edge.reserve(0, .147 * count, width * .5, .15 * count);
}

export function rail(f, x, z, turn, length, h = .849) {
  const a = f.at(x, 0, z, turn, 210), n = Math.ceil(length / .171);
  for (const y of [.123, h]) a.box('metal', iron, 0, y, 0, length + .031, .043, .048);
  for (let i = 0; i <= n; i++) {
    const u = length * (i / n - .5), post = i % 6 === 0 || i === n;
    const w = post ? .045 : .022;
    a.box('metal', iron, u, (h + (post ? 0 : .123)) / 2, 0, w, post ? h + .14 : h - .123, w);
    if (post) a.box('metal', brass, u, h + .069, 0, .062, .046, .062);
  }
}

export function village(c, set, models, level = (f, x, z) => f.ground(x, z)) {
  set.material('villageSign').map = c.texture('regions/' + c.stage.id + '/shops', true);
  const onGround = (f, x, z, turn = 0, y = level(f, x, z)) => f.at(x, y, z, turn, 210);

  function patio(f, x, z, width, depth, y, tint = 0xf3ddbd) {
    const corners = [-.5, .5].flatMap((u) => [-.5, .5].map((v) => level(f, x + width * u, z + depth * v)));
    const top = y ?? Math.max(...corners) + .051, height = Math.max(.18, top - Math.min(...corners) + .137);
    const p = f.at(x, top, z, 0, 210);
    if (c.stage.id === 'alsace') {
      p.box('paving', tint, 0, -height / 2, 0, width, height, depth);
      p.box('stone', 0xe7c59d, 0, -.076, depth / 2, width + .016, .144, .07);
    } else {
      p.box('rubble', 0xd5ad87, 0, -height / 2 - .045, 0, width - .052, height - .09, depth - .052);
      p.box('stone', tint, 0, -.056, 0, width, .112, depth);
      p.box('stone', c.stage.id === 'tuscany' ? 0xe09b6c : 0xeac498, 0, -.078, depth / 2, width + .018, .077, .081);
    }
    p.reserve(0, 0, width / 2, depth / 2);
    return p;
  }

  function table(p, x, z, colour, { shade = false, drink = 'coffee', people = 2, turn = 0 } = {}) {
    const a = p.at(x, 0, z, turn, 210);
    a.reserve(0, 0, 1.17, .664);
    cafeTable(c, a, { shade, colour, drink, people });
    return a;
  }

  function guest(f, x, z, turn, shirt, y) {
    const height = y ?? level(f, x, z);
    const a = onGround(f, x, z, turn, height);
    a.reserve(0, 0, .407, .395);
    // Keep an explicit step or the crossfall of a raised pavement.
    resident(c, a, 'stand', { shirt, onSoil: y === undefined && height === f.ground(x, z) });
  }

  function window(f, x, y, width = .77, height = 1.11, z = .028) {
    resident(c, f.at(x, y, z, 0, 210), 'window', { width, height });
  }

  function tree(f, x, z, colour, scale = 1, y) {
    const a = onGround(f, x, z, x, y);
    a.model(models.orchard, { petal: colour, glaze: c.stage.id === 'tuscany' ? 0xcc855d : 0xb75338 }, scale);
    a.reserve(0, 0, .38 * scale, .38 * scale);
  }

  function menu(f, index, x, z, turn, y) {
    const a = onGround(f, x, z, turn, y);
    chalkboard(a, index);
    a.reserve(0, 0, .387, .285);
  }

  function bicycleBy(f, x, colour, { reverse = false, basket = false, bags = false, z = .4, turn = 0, y } = {}) {
    const a = onGround(f, x, z, turn, y);
    bicycle(a, { paint: colour, reverse, basket, bags });
    a.reserve(0, 0, .977, .33);
  }

  function cart(f, x, z, turn, colour, stock, y) {
    const a = onGround(f, x, z, turn, y);
    a.model(models.handcart, { enamel: colour });
    a.reserve(.58, 0, 1.5, .62);
    stock.forEach((type, i) => wares(models, a.at((i % 2 - .5) * .71, .719, (i < 2 ? .172 : -.167), 0, 105), type, Boolean(i % 2)));
  }

  function stall(f, x, z, turn, stock, y) {
    const a = onGround(f, x, z, turn, y), w = stock.length * .762;
    a.reserve(0, 0, w * .5, .39);
    for (const u of [.116 - w / 2, w / 2 - .116]) {
      for (const s of [-1, 1]) a.rod('paintedWood', oak, [u, -.125, s * .314], [u, .773, -s * .155], .044, .044, 4);
    }
    a.box('paintedWood', wood, 0, .728, 0, w, .102, .628);
    a.box('paintedWood', oak, 0, .593, .239, w - .03, .17, .083);
    a.box('plain', ivory, 0, .751, .028, w - .027, .067, .648);
    stock.forEach((type, i) => wares(models, a.at((i + .5 - stock.length / 2) * .762, .785, .031, 0, 105), type, Boolean(i % 2)));
  }

  function barrel(f, x, z, stock, y) {
    const a = onGround(f, x, z, 0, y);
    a.reserve(0, 0, .413, .413);
    for (const s of [-1, 1]) {
      a.rod('paintedWood', 0xb5794c, [0, .456, 0], [0, .456 + .49 * s, 0], .391, .319, 11);
      for (const h of [.145, .407])
        a.rod('plain', iron, [0, .456 + s * h, 0], [0, .456 + s * (h + .04), 0], .397 - h * .136, .391 - h * .136, 11);
    }
    if (stock === 'wine') {
      a.rod('metal', brass, [0, .343, .342], [0, .343, .468], .048, .028, 6, 105);
      a.rod('metal', brass, [0, .297, .446], [0, .424, .446], .022, .017, 5, 105);
      a.box('plain', oak, 0, .42, .446, .11, .018, .035, 105);
    }
    if (stock) wares(models, a.at(0, .949, 0, .064, 105), stock, true);
  }

  function bench(f, x, z, colour, seated, y) {
    const a = onGround(f, x, z, 0, y);
    a.reserve(0, .122, 1.04, .54);
    for (const u of [-.786, .786]) {
      a.rod('plain', iron, [u, -.153, .226], [u, .927, -.311], .044, .036, 5);
      a.rod('plain', iron, [u, -.153, -.231], [u, .403, .178], .039, .035, 5);
    }
    for (let i = 0; i < 4; i++) a.box('paintedWood', colour, 0, .423, -.18 + i * .126, 2.013, .054, .112);
    for (let i = 0; i < 3; i++) a.box('paintedWood', colour, 0, .574 + i * .148, -.149 - i * .061, 2.013, .116, .049);
    if (seated) resident(c, a.at(seated * .483, 0, .036, .081 * seated), 'sit');
  }

  return {
    patio, table, guest, window, tree, menu, bicycleBy, cart, stall, barrel, bench,
    car: (f, x, z, turn, model, colour, y) => parkCar(c, onGround(f, x, z, turn, y), { model, colour, level: y !== undefined }),
    display: (f, x, title, tint, stock, width = 2.42, low = false) => shopfront(models, f, x, title, tint, stock, width, low),
  };
}
