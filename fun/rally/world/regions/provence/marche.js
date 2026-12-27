import { villageSquare } from './place.js';
import { awning, blind, entrance, hanging, linen, nameboard, rail, steps, ties, tile, village } from '../vineyard-shops.js';

const sage = 0x51736b, blue = 0x365782, ochre = 0xc4812a, red = 0xad4135;
const ivory = 0xf6e6c6, rose = 0xf26776, lavender = 0x655a9a, goldFruit = 0xffb127, greenOlive = 0x676f41;

// Small paintings for sale in the shade of the chapel. Each panel is
// the width of an artist's field easel, propped on its own ledge.
function painting(f, colour, lavenderRows) {
  const easel = 0x9b6036;
  for (const x of [-.454, .454])
    f.rod('paintedWood', easel, [x, -.163, .166], [x * .45, 1.887, -.147], .037, .033, 4);
  f.rod('paintedWood', easel, [0, -.081, -.442], [0, 1.86, -.15], .043, .033, 4);
  f.box('paintedWood', 0x663b28, 0, .711, .075, 1.25, .079, .188);
  f.box('plain', ivory, 0, 1.182, .034, 1.169, .867, .084);
  const a = f.at(0, 1.178, .084, 0, 105);
  a.quad('plain', colour, [-.535, -.1, 0], [.535, -.1, 0], [.535, .382, 0], [-.535, .382, 0]);
  a.rod('plain', 0xffe6a1, [.23, .216, 0], [.23, .216, .009], .082, .082, 9);
  for (let i = 0; i < 7; i++) {
    const pt = (k, h) => [(k / 7 - .5) * 1.07, h ?? .087 + .073 * Math.sin(k * 1.308), .014];
    a.quad('plain', 0x748e9c, pt(i, -.102), pt(i + 1, -.102), pt(i + 1), pt(i));
  }
  a.quad('plain', lavenderRows ? 0x647433 : 0xe7b94a, [-.535, -.382, .018], [.535, -.382, .018],
    [.535, -.021, .018], [-.535, .001, .018]);
  for (let i = -3; i <= 3; i++) {
    const base = i * .151;
    a.quad('plain', lavenderRows ? 0x9b82c7 : 0x68843b, [base - .069, -.382, .022], [base + .063, -.382, .022],
      [.06 + base * .29, -.057, .022], [.038 + base * .29, -.057, .022]);
  }
  a.box('plain', 0xffdaa1, .029, .016, .029, .239, .13, .011);
  a.box('plain', 0xab5334, .029, .081, .033, .264, .038, .013);
  for (const x of [-.264, -.18, .261])
    a.rod('plain', 0x2d5535, [x, -.039, .035], [x, .189 + .52 * Math.abs(x), .035], .041, .002, 5);
  f.reserve(0, 0, .671, .536);
}

function chapel(v, f) {
  const front = f.at(0, 0, 5.2, 0, 210);
  entrance(front, 0, 1.94, { reveal: .38, mail: false, bell: false });
  // Leave the two steps and the way to the church door completely open.
  const pad = v.patio(front, 2.682, 1.834, 3.173, 1.834);
  painting(pad.at(-.715, 0, -.097, -.19), 0x94bac6, true);
  painting(pad.at(.751, 0, -.185, -.47), 0xe7a583, false);
  steps(pad, .557, .918, 0, 1.66, 3);
  v.guest(front, 3.561, 3.992, -2.539, sage);
  v.guest(front, 2.191, 3.975, 1.444, ivory);
}

function gordes(v, models, { f: shell, distance, name, scale }) {
  const w = name === 'houseB' ? 9.5 : name === 'houseC' ? 6.2 : 7;
  const u = (name === 'houseB' ? w / 3 : w / 4) * scale, f = shell.at(0, 0, 3.75 * scale, 0, 210);
  const left = shell.at(-w * scale / 2, 0, 0, -Math.PI / 2, 210), right = shell.at(w * scale / 2, 0, 0, Math.PI / 2, 210);
  const balcony = (shirt) => v.guest(f, u, .241, -.096, shirt, 3.687 * scale);
  const vine = (wall, x, bloom) => wall.at(x, 0, 0).model(models.climbingRose, { bloom });
  entrance(f, -u, 1.15 * scale);
  switch (distance) {
    case 22:
      // The first shop has an oven at the back and an open side balcony.
      nameboard(left, 1, 1.218, 2.586, 2.83);
      vine(left, -2.104, 0xeca46c);
      awning(f, .092, 2.792, red);
      v.display(f, .042, 1, red, ['bread', 'honey']);
      hanging(f, 1, -4.26, 3.19);
      v.guest(left, 1.089, .244, .237, ochre, 3.676);
      v.menu(f, 4, -1.451, 1.416, -.503);
      v.guest(f, -.459, 1.698, 2.321, blue);
      v.tree(f, 1.976, .697, 0xffb429);
      v.bicycleBy(f, 3.55, sage, { basket: true, reverse: true });
      blind(f, u, 2.224, .897, .626);
      break;
    case 34: {
      // The cafe terrace faces the street. Its name is also painted on
      // the return wall so it reads on the approach past the start grid.
      const p = v.patio(f, 1.604, 1.446, 3.586, 2.325);
      steps(p, -1.794, .233, -Math.PI / 2, .877, 2);
      nameboard(right, 0, -1.022, 2.595, 2.948);
      hanging(f, 0, 3.117, 3.247);
      vine(right, .657, rose);
      balcony(red);
      v.table(p, .112, -.016, blue, { shade: true, turn: -.112 });
      v.menu(p, 0, -1.343, .656, .39, 0);
      v.guest(f, -.383, .934, 1.284, ivory);
      v.tree(f, -2.977, .553, 0xffac2a);

      // A second terrace under the pine catches the afternoon sun.
      // The stair runs along the wall to the café door.
      const terrace = v.patio(left, .023, 1.462, 4.166, 2.916, .555);
      steps(terrace, 2.073, -.302, Math.PI / 2, 1.906, 5, .15);
      awning(left, -.212, 3.541, blue, 3.473, 2.14);
      rail(terrace, -.015, 1.373, 0, 4.087);
      v.table(terrace, -.41, -.096, blue, { turn: .211 });
      v.guest(terrace, .925, .653, -2.135, ivory, 0);
      v.tree(terrace, 1.683, .929, rose, .812, 0);
      vine(left, 2.768, 0xffa023);
      break;
    }
    case 35:
      v.window(right, -1.11, 3.819, .846, 1.14);
      blind(right, 1.642, 4.971, .889, .431);
      vine(f, -2.907, rose);
      nameboard(f, 4, 1.582, 2.731, 2.361);
      v.menu(f, 5, .091, 1.273, -.747);
      v.window(f, -u, 3.817, .842, 1.38);
      v.bicycleBy(f, 1.842, red, { bags: true });
      v.guest(f, 2.724, 1.188, -.127, blue);
      break;
    case 70: {
      // Market day. Vendors stand behind the cart, shoppers stop on
      // its outer side. The entrance to the left of the display stays free.
      v.guest(left, 1.164, .254, .119, red, 3.676);
      nameboard(left, 8, 1.667, 2.625, 2.553);
      vine(left, -1.542, 0xffb5c7);
      blind(right, -1.114, 4.971, .881, .647);
      awning(f, .071, 2.835, sage, 3.226, 1.648);
      v.display(f, 0, 6, 0x526450, ['oil', 'cheese']);
      v.window(f, 0, 3.814, .81, 1.391);
      const p = v.patio(f, 2.741, 1.961, 4.508, 3.047);
      steps(p, -.355, 1.527, 0, 1.763, 2);
      v.cart(p, .144, .143, .095, sage, ['tomatoes', 'apples', 'peaches', 'tomatoes'], 0);
      v.guest(p, -.327, -.961, .146, ochre, 0);
      v.guest(p, -.535, 1.235, 2.449, blue, 0);
      v.stall(p, -1.48, .182, .024, ['honey', 'soap'], 0);
      v.menu(f, 7, .07, 2.596, -.763);
      v.guest(f, -.554, 1.644, 2.732, ivory);
      v.tree(f, 4.213, .581, rose, .861);
      break;
    }
    case 94:
      v.window(left, -1.133, 3.814, .827, 1.161);
      ties(left, [-3.046, 3.031], [6.247, 9.274]);
      v.display(f, 1.425, 9, blue, ['pottery'], 2.256);
      hanging(f, 4, -2.706, 3.163);
      balcony(ochre);
      v.tree(f, -.406, .572, goldFruit, .828);
      v.stall(f, 1.629, 1.676, -.093, ['pottery', 'flowers']);
      v.guest(f, .296, 1.472, 1.058, sage);
      break;
    case 106:
      v.window(right, 1.636, 3.814, .834, 1.159);
      v.bench(f, 1.498, .531, sage, -1);
      linen(f, -1.125, 4.083, red, 3.287);
      v.tree(f, 2.969, .628, rose);
      blind(f, u, 2.236, .889, .497);
      break;
    case 111:
      // The gable at the very end of the village faces the morning sun.
      tile(right, -1.334, 2.202, 2.321, 43.91);
      vine(right, .715, 0xf3b568);
      blind(right, 1.662, 4.972, .891, .538);
      vine(f, -2.886, 0xd9536b);
      v.window(f, -u, 3.817, .813, 1.388);
      v.bicycleBy(f, 1.605, blue, { basket: true });
      v.guest(f, .12, 1.232, .317, ochre);
      break;
    default:
      // Beyond the chapel one balcony looks across to a laundry line.
      if (name === 'houseB') {
        balcony(blue);
        v.tree(f, -1.507, .628, rose, .814);
      } else {
        linen(f, -1.251, 4.329, 0x7e99a7, 3.462, true);
        blind(f, u, 2.211, .882, .661);
      }
  }
}

function oldMas(v, f, patio) {
  // The posts of the vine arbour are at x=.6, 3.4 and 6.4. Set one
  // table in each bay and two on the wider gravel apron in front.
  nameboard(f, 3, -2.452, 2.891, 2.62);
  v.window(f, -4.976, 3.513, .809, 1.152);
  v.table(patio, -1.383, .113, sage, { drink: 'wine' });
  v.table(patio, 1.528, -.018, sage, { people: 1 });
  const garden = v.patio(f, 3.498, 5.426, 7.363, 3.081);
  v.table(garden, -1.597, -.11, red, { shade: true, drink: 'wine', turn: .18 });
  v.table(garden, 1.517, .177, red, { drink: 'coffee', turn: -.069, people: 1 });
  v.menu(garden, 3, 3.083, .472, .923, 0);
  v.tree(garden, -3.241, .675, goldFruit, .978, 0);
  v.guest(garden, .065, -.687, -1.238, ivory, 0);
  for (const x of [-1.416, 1.431]) steps(patio, x, 1.769, 0, 1.46, 1);
  v.bicycleBy(f, -4.738, red, { basket: true });
  const apron = v.patio(f, -11.114, 4.286, 2.647, 4.73, .034);
  v.car(apron, .017, .078, -.098, 'hatch', 0x5d8195, 0);
}

function mas(v, models, { f: shell, distance }) {
  const f = shell.at(0, 0, 4, 0, 210);
  entrance(f, -2.4, 1.25);
  entrance(f.at(0, 0, .8), -10.5, 2.6, { mail: false, bell: false });
  // A falling grade can put the door a metre above the orchard. Join
  // the drive to the entire facade on these two downhill farms.
  const ledge = distance === 536 || distance === 2872;
  const patio = v.patio(f, 3.404, 1.798, 6.794, 3.532, distance === 84 ? .281 : .054);
  if (ledge) {
    v.patio(f, -3.444, 1.767, 6.896, 3.534, .067);
    v.patio(f, -10.127, 2.086, 6.397, 2.864, .033);
  }
  switch (distance) {
    case 84:
      nameboard(shell.at(7, 0, 0, Math.PI / 2, 210), 3, -1.134, 2.837, 2.61);
      oldMas(v, f, patio);
      break;
    case 536:
      linen(f, -3.297, 3.81, blue, 4.427);
      v.table(patio, 1.505, .069, sage, { people: 1 });
      v.tree(patio, -1.327, .405, goldFruit, 1.169, 0);
      v.guest(f, -4.367, 1.785, .217, red, .067);
      v.car(f, -10.156, 6.172, .102, 'estate', 0x813c38);
      break;
    case 600: {
      // The cart door opens onto a flat stone apron cut into the olive
      // bank. Fit the estate car to its paving instead of the old hill.
      const court = v.patio(f, -10.212, 4.085, 6.633, 6.601, .016);
      court.reserve(0, 0, 3.316, 3.301).cutHeight = court.map([0, -.072, 0]).y;
      f.at(-3.528, 0, 0).model(models.climbingRose, { bloom: rose });
      v.stall(patio, .321, .039, .079, ['grapes', 'grapes', 'wine'], 0);
      v.guest(patio, .105, -.743, -.344, ivory, 0);
      v.barrel(patio, -2.047, .556, 'wine', 0);
      v.car(court, .631, .524, -.147, 'estate', 0x486074, 0);
      rail(patio, 3.312, .017, Math.PI / 2, 3.378);
      break;
    }
    case 742:
      steps(v.patio(f, -10.376, 1.418, 3.851, 1.309, .032), -.12, .655, 0, 3.245, 2);
      v.window(f, 1.211, 3.518, .821, 1.126);
      v.bicycleBy(f, -5.068, sage, { basket: true });
      v.cart(patio, -1.452, .013, -.16, blue, ['tomatoes', 'apples', 'peaches'], 0);
      v.guest(patio, -.303, -.768, .386, ochre, 0);
      break;
    case 958: {
      const porch = v.patio(f, -8.891, 1.698, 9.163, 1.914, .032);
      steps(porch, -1.533, .956, 0, 2.861, 7);
      rail(porch, -3.737, .893, 0, 1.513);
      rail(porch, -4.519, .003, Math.PI / 2, 1.819);
      rail(porch, 1.371, .901, 0, 2.894);
      nameboard(f, 4, -2.433, 2.883, 2.552);
      v.table(patio, -1.395, .013, red, { drink: 'wine' });
      v.tree(patio, 1.584, .327, goldFruit, 1.161, 0);
      v.menu(patio, 5, 2.058, 1.217, .418, 0);
      v.car(f, -7.519, 6.93, 3.296, 'hatch', 0xe9d5bd);
      break;
    }
    case 2872:
      rail(patio, 3.342, .014, Math.PI / 2, 3.47);
      v.window(f, -2.015, 3.52, .804, 1.128);
      f.at(-3.551, .067, 0).model(models.climbingRose, { bloom: 0xe23863 });
      v.bicycleBy(f, -4.724, red, { reverse: true, y: .067 });
      v.guest(f, -5.466, 1.369, .732, sage, .067);
      v.table(patio, 1.408, .07, blue, { people: 1 });
      v.barrel(patio, -1.469, .36, 'lavender', 0);
      v.car(f, -9.981, 6.38, -.124, 'hatch', 0xcacfbf);
      break;
    case 4586:
      linen(f, -3.556, 3.842, red, 4.143, true);
      v.bench(patio, 1.363, -.683, sage, 1, 0);
      v.tree(patio, -1.451, -.118, 0xff9187, 1.169, 0);
      v.guest(patio, .693, .761, 2.463, blue, 0);
      break;
  }
}

function hut(v, models, { f: shell, distance }) {
  const f = shell.at(0, 0, 2, 0, 210);
  entrance(f, -1, 1, { mail: distance === 63, bell: false });
  switch (distance) {
    case 63:
      shell.at(2.6, 0, 1.603, Math.PI / 2).model(models.climbingRose, { bloom: 0xcd5f94 }, .817);
      nameboard(f, 5, 1.114, 2.304, 2.258);
      hanging(f, 3, -2.102, 2.803);
      v.stall(f, 1.228, .738, .042, ['lavender', 'soap', 'lavender']);
      v.menu(f, 6, 2.737, 1.691, .749);
      v.guest(f, .361, 1.857, 2.402, ivory);
      v.tree(f, -2.174, .655, rose, .892);
      break;
    case 391:
      hanging(f, 5, -2.074, 2.832);
      nameboard(f, 7, .987, 2.353, 2.259);
      for (const [x, z, enamel] of [[-5.327, .356, ochre], [-4.396, .584, blue], [-3.589, .917, sage], [-2.646, 1.312, ochre]]) {
        f.at(x, f.ground(x, z), z, .221).model(models.ruche, { enamel });
        f.reserve(x, z, .39, .468);
      }
      v.guest(f, -2.823, 2.066, -.981, ivory);
      v.car(f, 5.411, .762, -.212, 'estate', 0x345368);
      break;
    case 3180:
      f.at(-2.162, 0, 0).model(models.climbingRose, { bloom: 0xf3aec4 }, .873);
      v.bench(f, 1.17, .595, blue, -1);
      v.tree(f, 2.711, .646, goldFruit, .893);
      break;
    case 4236:
      nameboard(f, 2, 1.014, 2.352, 2.373);
      v.barrel(f, .438, .771, 'oil');
      v.cart(f, 3.156, 2.776, .981, greenOlive, ['oil', 'apples', 'oil']);
      v.guest(f, 1.871, 1.533, .527, blue);
      break;
    case 4900:
      blind(f, 1.113, 1.884, .679, .481);
      v.bicycleBy(f, 1.234, red, { bags: true });
      v.tree(f, -2.048, .643, 0xff6047, .921);
      break;
  }
}

function distillery(v, shell) {
  const f = shell.at(0, 0, 3.4, 0, 210);
  entrance(f, -4.98, 1.68);
  nameboard(f, 10, -3.957, 3.366, 3.772);
  hanging(f, 3, -6.08, 3.358);
  // Keep the apparatus visible from either end of the lane.
  const p = v.patio(f, 3.855, 1.262, 4.067, 2.187, .088);
  v.stall(p, -.064, -.12, -.046, ['lavender', 'soap', 'lavender'], 0);
  v.guest(p, -.546, -.887, .344, ivory, 0);
  v.guest(p, .142, .802, -2.421, blue, 0);
  v.barrel(p, 1.538, .097, 'lavender', 0);
  v.menu(f, 6, 1.119, 1.561, .834);
  v.cart(f, -2.413, 1.738, -.156, lavender, ['lavender', 'lavender', 'soap', 'honey']);
  v.guest(f, -3.751, 1.687, .824, sage);
  // The cut bank runs into the distillery parking bay.
  const bay = v.patio(f, -8.063, -1.944, 2.765, 5.178, .027);
  bay.reserve(0, 0, 1.382, 2.589).cutHeight = bay.map([0, -.062, 0]).y;
  v.car(bay, 0, 0, -.036, 'estate', 0x8c4f3e, 0);
}

// The abbey still produces lavender honey. A few hives and the day's
// cuttings sit on the field side of the path, outside the cloister.
function apiary(v, models, abbey) {
  const edge = abbey.at(16.715, 0, 19.047, Math.PI / 2, 210);
  for (const [x, z, enamel] of [[-2.962, -.081, blue], [-2.143, .024, ochre], [-1.327, .133, sage],
    [.252, -.074, ivory], [1.124, -.13, blue], [1.988, -.249, ochre]]) {
    edge.at(x, edge.ground(x, z), z, .199).model(models.ruche, { enamel });
    edge.reserve(x, z, .395, .469);
  }
  v.cart(edge, 5.966, -1.037, .428, sage, ['lavender', 'lavender', 'lavender']);
  v.guest(edge, 4.972, .116, 2.664, ivory);
  v.guest(edge, 6.263, .141, -2.556, ochre);
}

export function* market(c, set, models) {
  const v = village(c, set, models);
  villageSquare(c, set, v);
  for (const house of set.houses) {
    const { name, f } = house;
    if (name === 'abbey') apiary(v, models, f);
    else if (name.startsWith('house')) gordes(v, models, house);
    else if (name === 'mas') mas(v, models, house);
    else if (name === 'cabanon') hut(v, models, house);
    else if (name === 'distillerie') distillery(v, f);
    else if (name === 'chapelle') chapel(v, f);
    else if (name === 'fontaine') {
      v.guest(f, 1.437, 2.683, .967, red, .105);
      v.guest(f, 2.653, 2.724, -1.016, ivory, .105);
    } else continue;
    yield;
  }
}
