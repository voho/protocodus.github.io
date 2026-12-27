import { blind, entrance, hanging, linen, nameboard, steps, tile, village } from '../vineyard-shops.js';
import { pavingLevel } from './pavements.js';

const red = 0xa7392d, green = 0x336055, blue = 0x345580, gold = 0xd69537, wine = 0x803747;
const ivory = 0xf6e2b9, rose = 0xf75c77;
const fronts = { houseA: [8.2, 4.75], houseB: [6.6, 4.5], houseC: [11, 4.1], houseD: [7.4, 5.25] };

// The same timber frame can have a workshop, a covered terrace or a
// family's bench below it. Refit the original ironwork only where needed.
function facade(v, models, house) {
  const { f: shell, name, paint } = house, [w, depth] = fronts[name];
  const f = shell.at(0, 0, depth, 0, 210), windowX = w * .22;
  // On the downhill side, the pavement rises across the window.
  const lift = house.side === 1 && house.distance < 3100 ? .216 : 0;
  const joinery = (task) => shell.at(0, task === 'awning' ? lift : 0, 0)
    .model(models[name].filter(({ slot }) => slot?.startsWith(task)), paint);
  const canopy = () => joinery('awning');
  const guild = () => joinery('trade');
  const bench = () => joinery('bench');
  entrance(f, -w * .23, name === 'houseD' ? 1.5 : 1.9, { reveal: .2, left: house.side === -1 });
  function watcher(i, floor = 1) {
    // Measured at each projecting floor. Negative indices count from
    // the right so that the oriel and the open windows never coincide.
    const span = w + .192 * floor, count = Math.floor(span / 2.1);
    const x = span * (((i + count) % count + .5) / count - .5);
    v.window(f, x, 3.967 + (floor - 1) * 2.6, .787, 1.098, .24 * floor + .033);
  }
  function shade(drop) {
    blind(f, windowX, 2.24, 1.1, drop, 0xdab275);
  }
  function shop(title, colour, ...goods) {
    const low = name === 'houseB' || name === 'houseC';
    if (low) canopy();
    const width = name === 'houseC' ? 3.027 : name === 'houseB' ? 2.366 : 2.63;
    v.display(f.at(0, lift, 0), .206 * w, title, colour, goods, width, low);
  }
  function sign(index, right = false) {
    hanging(f, index, (right ? 1 : -1) * (w * .5 - .544), 2.859);
  }
  function sitting(x, z, colour, drink, people, shade = false) {
    const p = v.patio(f, x, z, 2.59, 1.392);
    v.table(p, 0, 0, colour, { shade, drink, people, turn: house.side * .05 });
  }
  const approach = () => gable(v, models, house, house.side);
  const departure = () => gable(v, models, house, -house.side);
  return { f, approach, departure, canopy, guild, bench, watcher, shade, shop, sign, sitting };
}

// The exposed gable is often visible long before the street frontage.
// Its upper windows are measured from the front of each jetty. The ones
// over an alley only get flowers where the next house does not obscure it.
function gable(v, models, { f, name, paint }, side) {
  const [width, depth] = fronts[name], wall = f.at(side * width / 2, 0, 0, side * Math.PI / 2, 210);
  function bay(front, floor) {
    const x = side * (front ? -.4 * depth - .168 * floor : .4 * depth - .072 * floor);
    return wall.at(x, 3.965 + 2.6 * (floor - 1), .096 * floor + .047);
  }
  function flowers(front, floor = 1) {
    bay(front, floor).at(0, -.233, .01).model(models.sillFlowers, paint);
  }
  function watcher(front, floor = 1) {
    v.window(bay(front, floor), 0, 0, .791, 1.101, .006);
  }
  function vine(x, grape, scale = 1) {
    wall.at(x, 0, .029).model(models.espalier, { grape }, scale);
  }
  return { wall, flowers, watcher, vine };
}

// Signed chainage distinguishes the two sides. Ground-level activity
// changes at the race barrier, even where an identical house recurs.
function riquewihr(v, address, { f, approach, departure, canopy, guild, bench, watcher, shade, shop, sign, sitting }) {
  switch (address) {
    case -1066: {
      const side = approach();
      side.flowers(true); side.flowers(false);
      side.vine(2.431, 0x6a4269, .971);
      v.bicycleBy(f, 1.42, green, { basket: true });
      v.tree(f, 3.38, .577, rose, .83);
      watcher(0);
      break;
    }
    case -1076:
      shop(1, red, 'bread', 'cake', 'honey');
      guild(); watcher(-2);
      v.menu(f, 4, -.21, 1.513, -.759);
      v.guest(f, 1.39, 1.387, -2.511, ivory);
      v.guest(f, .506, 1.96, 1.322, blue);
      v.tree(f, 4.416, .633, 0xffc42c);
      break;
    case -1085:
      shop(9, blue, 'pottery');
      sign(4);
      v.menu(f, 6, .13, 1.337, .631);
      break;
    case -1093:
      v.bench(f, 1.154, .556, green, -1);
      v.guest(f, 1.659, 1.635, -1.997);
      v.tree(f, 2.983, .638, red, .92);
      shade(.64);
      break;
    case -1103:
      linen(f, .463, 4.02, blue, 3.41, true);
      v.bicycleBy(f, 1.177, wine, { reverse: true });
      break;
    case -1110:
      guild(); bench();
      nameboard(f, 2, 1.614, 2.57, 2.263);
      v.barrel(f, 2.881, .647, 'wine');
      v.menu(f, 1, 2.931, 1.518, -.451);
      watcher(0, 2);
      break;
    case -1119:
      watcher(1); shade(.35);
      v.tree(f, .238, .56, ivory, .729);
      break;
    case -1128:
      nameboard(f, 4, -2.538, 2.753, 1.834);
      sign(3, true); watcher(-1);
      v.bicycleBy(f, 3.758, gold, { reverse: true, bags: true });
      break;
    case -1137: {
      const side = departure();
      side.flowers(true, 2); side.watcher(true);
      shade(.785);
      v.guest(f, .211, 1.051, -.433, gold);
      v.tree(f, 2.887, .63, rose);
      break;
    }
    case -1200: {
      const side = approach();
      side.flowers(true); side.flowers(false, 2);
      side.watcher(false);
      side.vine(2.839, 0x606338, .963);
      v.bicycleBy(f, 1.436, red, { basket: true });
      v.guest(f, .047, .877, .812);
      watcher(-1);
      break;
    }
    case -1209:
      shop(11, 0x884527, 'bread', 'cake');
      sign(1);
      v.guest(f, .314, 1.491, .641, ivory);
      break;
    case -1216:
      guild();
      v.bench(f, 1.06, .48, wine, 1);
      v.barrel(f, 3.017, .682, 'grapes');
      nameboard(f, 3, 1.66, 2.543, 2.447);
      break;
    case -1224:
      linen(f, .794, 4.134, red, 3.58);
      v.tree(f, .02, .683, gold, .767);
      break;
    case -1233:
      canopy(); watcher(-2);
      nameboard(f, 8, .187, 1.993, 1.739);
      sitting(2.396, 1.06, red, 'beer', 2);
      v.menu(f, 3, .206, 1.603, -.774);
      v.guest(f, 4.011, 1.215, -1.583, ivory);
      break;
    case -1243:
      watcher(0); shade(.487);
      v.bicycleBy(f, 1.775, blue, { reverse: true, bags: true });
      break;
    case -1255:
      shop(5, 0x51384b, 'cake', 'honey', 'bread');
      guild();
      v.stall(f, -4.416, .772, .023, ['honey', 'bread']);
      v.tree(f, 4.393, .485, red, .756);
      break;
    case -1264:
      shop(6, red, 'cheese', 'wine');
      watcher(-1);
      v.menu(f, 7, .116, 1.182, -.579);
      break;
    case -1272:
      shade(.345);
      v.bench(f, .987, .509, 0x704734, -1);
      v.guest(f, 1.644, 1.424, -1.871, green);
      break;
    case -1280:
      shop(9, blue, 'pottery');
      sign(4); watcher(0);
      break;
    case -1288:
      shop(2, green, 'wine', 'grapes');
      guild();
      v.barrel(f, 3.362, .59, 'wine');
      break;
    case -1299:
      watcher(-1, 2);
      v.tree(f, .23, .582, rose);
      v.bicycleBy(f, 2.144, green, { basket: true });
      break;
    case -1309: {
      const side = departure();
      side.flowers(true); side.flowers(false);
      nameboard(side.wall, 0, -2.146, 2.39, 2.571);
      sign(0);
      nameboard(f, 0, -2.482, 2.752, 1.933, .089, .291);
      sitting(1.947, 1.248, green, 'coffee', 2, true);
      v.menu(f, 0, .079, 1.181, -.416);
      v.tree(f, 4.221, .688, 0xf93252, .793);
      break;
    }

    // Downhill side of the main street. The narrow end of each shop
    // faces oncoming cars so its painted crest works at driving speed.
    case 1219: {
      const side = approach();
      side.flowers(true); side.flowers(false);
      side.watcher(true);
      shop(1, red, 'bread', 'honey', 'cake');
      guild();
      v.menu(f, 4, -.391, 1.328, .527);
      v.guest(f, .746, 1.651, .781, ivory);
      break;
    }
    case 1229:
      shop(7, green, 'flowers', 'pottery');
      watcher(-1); sign(5);
      v.tree(f, -.133, .586, rose, .67);
      break;
    case 1237:
      v.bicycleBy(f, 1.737, wine, { reverse: true, basket: true });
      watcher(0); shade(.42);
      break;
    case 1245:
      canopy();
      v.guest(f, .058, 1.394, 1.104, ivory);
      v.guest(f, 1.428, 1.525, -1.87, red);
      v.stall(f, 1.64, .512, 0, ['pottery', 'flowers']);
      break;
    case 1253:
      guild(); watcher(0);
      nameboard(f, 10, 1.934, 2.556, 2.397);
      v.barrel(f, .214, .648, 'wine');
      v.barrel(f, 2.913, .636, 'grapes');
      v.menu(f, 2, 1.729, 1.53, .725);
      break;
    case 1263:
      watcher(0, 2);
      v.bench(f, 1.139, .612, blue, -1);
      break;
    case 1273:
      nameboard(f, 4, -2.508, 2.763, 1.794);
      sign(3); watcher(2);
      v.menu(f, 5, -.427, 1.209, .435);
      v.bicycleBy(f, 2.717, gold, { basket: true, bags: true });
      v.tree(f, 4.312, .56, rose, .912);
      break;
    case 1282:
      shade(.568);
      linen(f, -2.304, 4.103, 0x7094a1, 2.862);
      break;
    case 1292:
      canopy(); watcher(-2);
      sitting(2.214, 1.062, wine, 'wine', 1);
      v.guest(f, 3.769, 1.48, -1.762);
      v.menu(f, 3, .354, 1.473, .663);
      break;
    case 1301: {
      const side = departure();
      side.flowers(true, 2);
      side.watcher(true);
      shop(6, 0x71442d, 'cheese', 'bread');
      v.guest(f, -.018, 1.422, .405, green);
      break;
    }
  }
}

function hunawihr(v, address, { f, approach, departure, canopy, guild, watcher, shade, shop, sign, sitting }) {
  switch (address) {
    // A quieter row uphill. Leave enough space for the bicycles and post.
    case -2972:
      approach().flowers(true, 2);
      v.bicycleBy(f, 1.367, green, { basket: true });
      watcher(-1);
      break;
    case -2982:
      linen(f, -2.146, 4.141, blue, 4.294);
      v.tree(f, 3.557, .641, red);
      shade(.554);
      break;
    case -2992:
      watcher(0, 2);
      v.bench(f, 1.74, .549, 0x7d553b, 1);
      break;
    case -3002:
      v.guest(f, .214, 1.076, .376, green);
      v.tree(f, -4.276, .566, gold);
      v.bicycleBy(f, 3.437, red, { bags: true, reverse: true });
      break;
    case -3011:
      shop(7, green, 'flowers', 'pottery');
      sign(5); watcher(1);
      break;
    case -3022:
      shade(.361);
      v.barrel(f, .374, .646);
      v.guest(f, 1.647, 1.145, -.741, ivory);
      break;
    case -3030:
      watcher(0);
      v.bicycleBy(f, 1.553, gold);
      v.tree(f, .19, .526, red, .703);
      break;
    case -3037:
      departure().vine(-2.569, 0x5c375f, .941);
      shade(.664);
      v.bench(f, 1.391, .492, blue, -1);
      v.tree(f, 3.21, .634, gold, .811);
      break;
    case 2956: {
      const side = approach();
      side.flowers(false); side.flowers(true, 2);
      nameboard(side.wall, 2, -2.545, 2.311, 2.749);
      guild();
      nameboard(f, 2, 1.838, 2.562, 2.124);
      v.barrel(f, .316, .615, 'wine');
      v.barrel(f, 2.911, .736, 'grapes');
      watcher(0);
      break;
    }
    case 2964:
      linen(f, -.061, 4.117, 0xcf654f, 3.373, true);
      v.tree(f, 2.818, .56, rose, .758);
      break;
    case 2974:
      watcher(2);
      v.bicycleBy(f, 3.26, 0x4e6d9a, { reverse: true, basket: true });
      v.guest(f, .253, .943, -.821, wine);
      break;
    case 2984:
      shade(.371);
      v.bench(f, 1.237, .521, 0x7b4f33, 1);
      break;
    case 2996:
      shop(1, wine, 'cake', 'bread', 'honey');
      guild(); watcher(-2);
      v.menu(f, 4, -.22, 1.211, .744);
      v.guest(f, 1.164, 1.679, 1.301, ivory);
      break;
    case 3004:
      canopy(); shade(.544);
      v.stall(f, 1.626, .555, 0, ['apples', 'peaches']);
      v.guest(f, .002, 1.029, .578);
      break;
    case 3012:
      v.tree(f, 2.891, .685, red);
      v.bicycleBy(f, 1.146, green, { bags: true });
      watcher(0, 2);
      break;
    case 3019:
      nameboard(f, 4, 1.365, 2.542, 1.888);
      sign(3); watcher(1);
      v.menu(f, 5, -.029, 1.257, .694);
      break;
    case 3026:
      v.guest(f, .233, 1.414, 1.21, red);
      v.guest(f, 1.547, 1.426, -1.085);
      v.tree(f, 3.236, .592, ivory);
      break;
    case 3037:
      v.bench(f, 1.312, .555, green, -1);
      shade(.34);
      break;
    case 3048: {
      const side = departure();
      side.watcher(true); side.flowers(false);
      canopy(); watcher(1);
      sitting(2.437, 1.035, green, 'coffee', 1);
      v.tree(f, 4.375, .578, red, .828);
      break;
    }

    // Opposite the church at the head of the steps, then the washhouse.
    case 3070: {
      const side = approach();
      side.flowers(true); side.flowers(true, 2);
      nameboard(side.wall, 8, -2.992, 2.447, 2.921);
      nameboard(f, 8, -1.65, 2.612, 1.817, .088, .291);
      sitting(1.603, 1.433, red, 'beer', 2, true);
      v.menu(f, 3, -.127, 1.822, .634);
      break;
    }
    case 3079:
      watcher(-1); shade(.681);
      v.bicycleBy(f, 1.424, wine, { reverse: true });
      break;
    case 3087:
      guild(); watcher(0);
      v.barrel(f, .417, .555, 'wine');
      v.stall(f, 2.131, .697, .063, ['cheese', 'wine']);
      break;
    case 3098:
      v.tree(f, .357, .628, rose);
      v.guest(f, 1.211, 1.253, -.3);
      shade(.421);
      break;
    case 3106:
      departure().vine(2.152, 0x927535, .932);
      linen(f, 1.655, 4.141, 0x7094a1, 4.189, true);
      v.bench(f, .972, .548, blue, 1);
      v.tree(f, -4.638, .616, ivory, .729);
      break;
    case 3143: {
      const side = approach();
      side.flowers(false);
      side.watcher(true);
      shop(6, red, 'cheese', 'honey');
      v.menu(f, 7, .191, 1.31, .49);
      watcher(0);
      break;
    }
    case 3150:
      shade(.625);
      v.bicycleBy(f, 1.723, blue, { reverse: true, bags: true });
      break;
    case 3160:
      v.bench(f, 1.087, .531, 0x7a513b, -1);
      watcher(-1);
      break;
    case 3168:
      nameboard(f, 10, 1.847, 2.534, 2.282);
      guild();
      v.menu(f, 1, .283, 1.392, .359);
      v.barrel(f, 2.736, .752, 'wine');
      break;
    case 3177:
      departure().flowers(false);
      v.tree(f, 2.724, .703, 0xe7a329);
      v.guest(f, .418, 1.276, .5, green);
      watcher(1, 2);
      break;
  }
}

function ribeauville(v, address, { f, approach, departure, canopy, guild, watcher, shade, shop, sign, sitting }) {
  switch (address) {
    case 4525: {
      const side = approach();
      tile(side.wall, -2.135, 1.896, 1.883);
      side.flowers(true); side.flowers(false);
      side.watcher(true);
      canopy(); watcher(-1);
      v.cart(f, 1.375, 1.477, -.056, green, ['apples', 'peaches', 'grapes', 'apples']);
      v.guest(f, -.028, 1.454, .202, green);
      v.guest(f, 1.309, 2.681, -2.993, gold);
      break;
    }
    case 4535:
      watcher(0); shade(.52);
      v.tree(f, .073, .628, ivory);
      v.bicycleBy(f, 2.16, green, { basket: true });
      break;
    case 4547:
      shop(1, red, 'bread', 'cake', 'honey');
      guild();
      v.menu(f, 4, .313, 2.412, .789);
      v.guest(f, 2.066, 1.332, -2.821);
      break;
    case 4556:
      shop(7, green, 'flowers', 'pottery');
      sign(5); watcher(-1, 2);
      v.tree(f, -.003, 1.45, red, .708);
      break;
    case 4563:
      linen(f, .324, 4.113, 0x51859c, 3.944);
      v.bench(f, 1.222, .581, wine, 1);
      break;
    case 4571:
      nameboard(f, 4, 1.257, 2.534, 1.865);
      sign(3);
      watcher(0);
      break;
    case 4579:
      departure().flowers(true);
      watcher(0, 2); shade(.212);
      v.bicycleBy(f, 1.414, red);
      break;
    case -4545: {
      const side = approach();
      side.vine(2.314, 0x473759, .907);
      side.flowers(false); side.watcher(false);
      nameboard(f, 8, -2.553, 2.759, 1.854, .088, .303);
      watcher(1);
      const p = v.patio(f, 2.167, 1.557, 5.075, 1.921);
      v.table(p, -1.232, 0, wine, { drink: 'beer', shade: true });
      v.table(p, 1.26, 0, wine, { people: 1, drink: 'coffee' });
      v.menu(f, 3, -.638, 1.738, -.436);
      v.guest(f, 4.295, 2.913, -1.754);
      break;
    }
    case -4555:
      shop(9, blue, 'pottery');
      sign(4);
      v.tree(f, .214, 1.224, gold, .756);
      break;
    case -4562:
      shade(.54);
      v.bench(f, 1.147, .651, blue, -1);
      watcher(-1);
      break;
    case -4572:
      canopy();
      v.stall(f, 1.464, .637, 0, ['cheese', 'wine']);
      watcher(0);
      break;
    case -4580:
      departure().watcher(true, 2);
      guild(); watcher(0);
      nameboard(f, 2, 1.616, 2.59, 2.319);
      v.barrel(f, 2.879, .65, 'wine');
      break;
  }
}

function museum(v, gate) {
  // The old watchman's house is reached through the pointed arch.
  // Leave the full spring of the vault clear for visitors.
  const f = gate.at(0, 0, 3.2, 0, 210);
  // A level paved passage between the jetties. Beyond the arch the
  // ground falls away, so return to the outer lane via stone steps.
  gate.box('paving', 0xdbc9b3, 0, -.386, .173, 3.554, .854, 6.785, 210);
  steps(gate.at(0, .041, 0), 0, -3.221, Math.PI, 3.505, 5, .15);
  v.guest(f, -2.874, 1.073, .675, red);
  v.guest(f, -2.218, 2.118, -2.159, ivory);
  v.window(f, 1.019, 6.204, .593, 1.058, .174);
  const a = f.at(-2.78, 3.357, .001);
  a.rod('metal', 0x4c4233, [0, -.295, 0], [0, .058, .487], .037, .033, 6);
  a.rod('metal', 0x40342c, [0, .057, 0], [0, .057, .697], .054, .038, 6);
  const at = (y) => [0, y, .575];
  a.rod('metal', 0x594638, at(.057), at(-.211), .063, .281, 6);
  a.rod('plain', 0xffe6a3, at(-.211), at(-.612), .218, .147, 6);
  for (let i = 0; i < 6; i++) {
    const x = Math.cos(i * Math.PI / 3), z = Math.sin(i * Math.PI / 3);
    a.rod('metal', 0x423829, [x * .207, -.199, .575 + z * .207],
      [x * .149, -.62, .575 + z * .149], .021, .016, 4);
  }
  a.rod('metal', 0x483a2d, at(-.607), at(-.762), .194, .032, 6);
}

function square(v, cellier) {
  // A low tasting terrace on the cut under the vineyard. The three
  // metres beneath the cellar arch remain free for deliveries.
  cellier.box('paintedWood', 0x5c3628, 0, 3.524, .048, 2.473, .338, .132, 210);
  nameboard(cellier, 10, 0, 3.524, 2.671, .18);
  const p = v.patio(cellier, -4.208, 1.505, 3.956, 2.847, .069);
  v.table(p, .092, .15, wine, { drink: 'wine', shade: true });
  v.menu(p, 2, 1.478, .77, .763, 0);
  v.barrel(p, -1.444, -.713, 'wine', 0);
  const q = v.patio(cellier, 4.428, 1.153, 4.192, 2.193, .069);
  v.barrel(q, .84, -.489, 'grapes', 0);
  v.barrel(q, -.947, -.394, 'wine', 0);
  v.guest(q, .958, .651, -1.387, green, 0);
  v.guest(q, -.512, .679, 1.184, ivory, 0);
}

export function* shopkeepers(c, set, models) {
  const v = village(c, set, models, (f, u, z) => pavingLevel(c, f, u, z));
  let i = 0;
  for (const h of set.houses) {
    if (h.name === 'cellier') square(v, h.f);
    if (h.name === 'dolder') museum(v, h.f);
    if (h.name === 'fontaine') v.guest(h.f, .167, 1.764, -.159, gold, .085);
    if (h.name === 'pressoir') {
      // The press is preserved on a stepped plinth. The loaded cart
      // stands clear of both the screw and the old flower barrels.
      v.cart(h.f, -1.244, 2.508, .138, green, ['grapes', 'grapes', 'grapes', 'apples']);
      v.guest(h.f, 1.019, 2.519, 1.138, gold);
      v.guest(h.f, 2.898, 1.786, -1.039, ivory);
    }
    if (h.name === 'church') {
      // The landing and fourth tread, each time on a different side.
      v.guest(h.f, 1.643, 17.842, -.676, blue, -.384);
      v.guest(h.f, .248, 19.627, .163, ivory, -1.253);
    }
    if (h.name === 'lavoir') {
      h.f.at(.964, .133, 3.068, -.183).model(models.washBasket);
      h.f.at(-1.824, .133, 2.864, .172).model(models.washBasket, {}, .866);
      v.guest(h.f, 2.165, 4.386, 1.236, ivory);
      v.guest(h.f, 3.338, 4.144, -.861, blue);
    }
    if (!fronts[h.name]) continue;
    const a = facade(v, models, h);
    if (h.setback >= 16) {
      // The changing levels reveal only the windows in the back lane.
      if ([1090, 1216, 1256, 1298].includes(h.distance)) a.watcher(0, 2);
      else if (h.distance === 1106) linen(a.f, 1.077, 4.129, red, 3.924);
      else a.shade(.647);
    } else if (h.distance === undefined) {
      // The two wings of the Dolder are aligned with the square.
      if (h.name === 'houseB') {
        a.shop(7, green, 'flowers', 'pottery');
        a.watcher(-1);
      } else {
        a.canopy(); a.sign(3);
        nameboard(a.f, 4, -2.482, 2.753, 1.81);
        a.watcher(2);
      }
    } else {
      const door = Math.round(h.distance) * h.side;
      if (h.distance < 1400) riquewihr(v, door, a);
      else if (h.distance < 3200) hunawihr(v, door, a);
      else ribeauville(v, door, a);
    }
    if (!(++i % 5)) yield;
  }

  // Vehicles sit in the gaps beyond the rows of shops.
  for (const [d, side, inset, turn, model, colour] of [
    [1147, -1, 2.751, -.09, 'hatch', 0x375850],
    [3059, 1, 2.748, 3.128, 'hatch', 0x9b3c2d],
    [3190.84, 1, 3.819, -.052, 'hatch', 0xf6e6c6],
    [3051, -1, 3.604, -.014, 'estate', 0x526883],
    [4532.5, -1, 3.9, -.09, 'hatch', 0x7d3127],
  ]) {
    const p = c.at(d, side * (c.route.sample(d).width * .5 + inset));
    v.car(set.frame(p.x, p.y, p.z, p.angle), 0, 0, turn, model, colour);
  }
}
