import { footpath } from '../../architecture/driveways.js';
import { steps } from '../vineyard-shops.js';

const sandstone = 0xe7be9e;
const site = (f, u, v) => f.map([u, 0, v]);

// Between the two roads above Riquewihr the grade is too steep for
// a cart. A narrow stair with a continuous rail serves the upper pair.
function hillStair(c, set) {
  const lip = c.at(905, -11.9), bottom = c.at(905, -20.48);
  const stair = set.frame(lip.x, lip.y + .248, lip.z, lip.angle - Math.PI / 2, 330);
  const rise = .175;
  steps(stair, 0, 0, 0, 1.94, 31, rise);
  for (const sign of [-1, 1]) {
    const x = sign * .963;
    const point = (i, h) => [x, h - rise * i, i * .294];
    for (let i = 0; i <= 30; i += 5) stair.rod('metal', 0x413c35, point(i, -.21), point(i, .856), .038, .034, 6);
    stair.rod('metal', 0x413c35, point(0, .856), point(30, .856), .049, .049, 6);
    stair.box('rubble', 0xd7b198, sign * 1.106, .178, -.692, .406, 1.103, 1.65);
    stair.box('stone', sandstone, sign * 1.106, .75, -.692, .468, .115, 1.72);
  }
  stair.reserve(0, 3.64, 1.286, 5.23);
  stair.box('paving', 0xedd7c5, 0, -.171, -.653, 1.935, .339, 1.326);
  footpath(c, [c.at(906, -3.27), c.at(905, -8), lip], 1.976);
  return bottom;
}

// The back doors are on the uphill side. The front entrances open on
// landings, with a quarter-turn flight down to the vineyard lane.
function doorstep(f, lateral, count, rise) {
  const turn = lateral ? Math.PI / 2 : 0;
  f.box('rubble', 0xe5ccbb, 0, -1.244, .697, 1.832, 2.393, 1.543);
  f.box('stone', sandstone, 0, -.058, .711, 1.907, .122, 1.592);
  const a = f.at(lateral ? .948 : 0, 0, lateral ? .712 : 1.487, turn, 210);
  steps(a, 0, 0, 0, 1.364, count, rise);
  for (const sign of [-1, 1]) {
    const u = .621 * sign, top = [u, .872, .017], low = [u, .872 - count * rise, count * .294];
    a.rod('metal', 0x483e35, top, low, .035, .035, 5);
    a.rod('metal', 0x483e35, top, [u, -.21, 0], .032, .032, 5);
    a.rod('metal', 0x483e35, low, [u, -count * rise - .19, count * .294], .032, .032, 5);
  }
  return site(a, 0, count * .294 - .08);
}

function backLanes(c, set, fronts) {
  const lane = (d, depth) => c.at(d, -depth);
  const door = d => {
    const h = set.houses.find(q => q.distance === d), [width, depth] = fronts[h.name];
    return h.f.at(-.23 * width, 0, depth, 0, 210);
  };
  const landing = hillStair(c, set);
  footpath(c, [landing, lane(902, 20.66), lane(897, 21.63), doorstep(door(1124), true, 7, .18)], 1.44);
  footpath(c, [landing, lane(908, 20.6), doorstep(door(1106), false, 7, .172)], 1.45);

  // The lower pair have a shared cart entrance on the uphill road.
  const gate = lane(1070, 18.21);
  footpath(c, [lane(964, 3.26), lane(964, 7), lane(962, 12), lane(958, 17),
    lane(1061, 18.1), gate, lane(1083, 18.88), lane(1092, 19.51)], 2.283);
  footpath(c, [gate, site(door(1072), 0, .176)], 1.365);
  footpath(c, [lane(1092, 19.51), doorstep(door(1090), true, 4, .168)], 1.482);

  // The high street bends sharply. Follow its rear walls and let each
  // gate branch off into the yard, clear of the projecting gables.
  const branch = [[1220, 19.56], [1235, 20.65], [1261, 18.55], [1273, 18.72], [1296, 18.54]];
  const joins = branch.map(([d, l]) => lane(d, l));
  footpath(c, [lane(1186, 3.26), lane(1190, 8), lane(1195, 18.3),
    lane(1201, 21.1), lane(1208, 20.34), lane(1216, 19.5), joins[0], lane(1226, 19.6),
    joins[1], lane(1244, 20.12), lane(1253, 18.36), joins[2], joins[3], lane(1284, 19.26), joins[4]], 2.247);
  for (const [i, d] of [1216, 1236, 1256, 1276, 1298].entries()) {
    const f = door(d);
    // Two gables face down the lane. Round their projecting corners
    // before turning in towards the threshold.
    const bend = d === 1216 || d === 1256 ? [site(f, -3.363, 1.779)] : [];
    footpath(c, [joins[i], ...bend, site(f, 0, 1.492), site(f, 0, .01)], 1.52);
  }
}

// The churchyard is a flat, elevated garden within the bastions. It
// has its own paving above the road, leading round to the tower door.
function parvis(f, models) {
  f.box('stone', 0xf2bc9e, 1, -2.756, 22.663, 2.318, .238, .675, 210);
  f.quad('stone', 0xefbd9c, [-.155, -2.628, 22.959], [2.155, -2.628, 22.959],
    [2.155, -2.816, 23.344], [-.155, -2.674, 23.344], 1.313, .224, 210);
  const walk = [[1, 17.36], [1, 13.6], [.26, 11.7], [-2.58, 9.94],
    [-6.19, 9.16], [-13, 8.7], [-16.81, 7.12], [-18.57, 4.84], [-18.63, 1.9],
    [-18.31, .372], [-17.2, 0]];
  let left, right, travelled = 0;
  for (let i = 0; i < walk.length; i++) {
    const [u, v] = walk[i], a = walk[Math.max(0, i - 1)], b = walk[Math.min(walk.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], k = .864 / Math.hypot(dx, dz);
    const l = [u - dz * k, -.161, v + dx * k], r = [u + dz * k, -.161, v - dx * k];
    if (i) {
      const t = travelled + Math.hypot(u - a[0], v - a[1]) / 2;
      f.surface('paving', 0xf3ddcc, [left, right, r, l], [[0, travelled], [1, travelled], [1, t], [0, t]], 330);
      travelled = t;
    }
    left = l;
    right = r;
  }

  // Small family plots flank the path. Roses in sandstone surrounds,
  // with a mixture of simple upright stones and iron crosses.
  for (const [i, x] of [-7.11, -5.42, -3.75, -2, 3.51, 5.26, 7.09, 8.91].entries()) {
    const a = f.at(x, -.189, 13.52 + .128 * (i % 3), 0, 210);
    a.box('stone', i % 2 ? 0xe6b296 : 0xd3c0ac, 0, .061, 0, 1.27, .165, 2.24);
    a.box('plain', 0x615241, 0, .148, 0, 1.07, .034, 2.061);
    a.box('stone', 0xe7bf9c, 0, .271, -.838, .914, .373, .31);
    if (i % 3 === 1) {
      a.box('stone', 0x827565, 0, .816, -.834, .693, .851, .158);
      a.box('stone', 0x988369, 0, 1.265, -.834, .786, .101, .207);
    } else {
      a.box('metal', 0x43403d, 0, .852, -.838, .089, .884, .098);
      a.box('metal', 0x43403d, 0, 1.053, -.838, .597, .095, .097);
    }
    a.at(.013, .134, .296, i).model(models.rosier, { bloom: i % 2 ? 0xfb756a : 0xffcaca }, .699);
  }
}

export function* ruelles(c, set, models, fronts) {
  backLanes(c, set, fronts);
  yield;
  for (const h of set.houses) {
    const { name, f, side, distance } = h;
    if (name === 'church') parvis(f, models);
    if (name === 'pressoir') footpath(c, [c.at(1160, -2.96), site(f, .298, 4.189), site(f, .232, 1.366)], 2.82);
    if (name === 'reposoir' || name === 'calvary')
      footpath(c, [c.at(distance + (distance === 1983 ? 1.53 : -.56), side * (c.route.sample(distance).width / 2 + .07)), site(f, 0, .27)], 1.465);
    if (!fronts[name] || h.setback >= 16 || !side) continue;
    const [w, depth] = fronts[name], u = -.23 * w, door = site(f, u, depth);
    const p = c.route.project(door.x, door.z), gap = p.offset - p.width / 2 - 2.5;
    if (gap > .3) {
      const end = site(f, u, depth + gap + .271);
      footpath(c, [door, end], 1.493);
    }
  }
}
