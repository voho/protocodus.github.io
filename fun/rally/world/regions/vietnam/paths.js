import { footpath } from '../../architecture/driveways.js';

// Each longhouse has a sloping timber stair. Add treads only above the
// bank and carry the foot on stone where the bottom beam misses the soil.
export function farmSteps(f, scale) {
  const x = 2.2 * scale, tip = 5.15 * scale, width = 1.12 * scale;
  let end = tip;
  for (let i = 0; i < 10; i++) {
    const z = (3.275 + 0.202 * i) * scale, top = (2.083 - 0.244 * i) * scale;
    if (f.ground(x, z) > top + 0.08) {
      end = z;
      break;
    }
    f.box('paintedWood', 0x9c7042, x, top - 0.049, z, width, 0.098, 0.259 * scale, 168);
  }
  const sill = -0.37 * scale, drop = sill - f.ground(x, tip);
  if (drop > 0) {
    const n = Math.ceil(drop / 0.212);
    for (let i = 0; i < n; i++) {
      end = tip + i * 0.298;
      f.box('stone', 0xbda991, x, sill - i * drop / n - 0.617, end, width + 0.165, 1.234, 0.322, 310);
    }
  }
  return f.map([x, 0, end + 0.16]);
}

// Paths follow the raised edges of the paddies. The second row joins
// through gaps in the first. Pairs are station and signed lateral offset,
// bare stations are destinations at the foot of the actual stair.
const villagePaths = [
  [[932, 0], [932, -9], [928, -23], [932, -32], [941, -46], [943, -59], [940, -75], [936, -84]],
  [[936, -84], [927, -86], [922, -90], 918],
  [[936, -84], 932],
  [[936, -84], [943, -85], [955, -81], 962],
  [[943, -85], [944, -95], 943],

  [[1117, 0], [1117, 12], [1119, 25], [1118, 41], [1122, 51]],
  [[1122, 51], [1115, 53], 1110],
  [[1122, 51], 1127],
  [[1122, 51], [1137, 48], [1144, 45], 1154],
  [[1137, 48], [1139, 58], 1146],

  [[1209, 0], [1209, -8], [1205, -17], [1199, -31], [1198, -43], [1203, -48]],
  [[1198, -43], [1189, -46], 1182],
  [[1203, -48], 1201],
  [[1203, -48], [1213, -49], [1223, -53], 1218],
  [[1223, -53], [1231, -60], [1237, -67], 1234],

  [[1310, 0], [1311, 13], [1307, 23], [1301, 34], [1300, 42]],
  [[1300, 42], [1289, 40], 1282],
  [[1300, 42], 1304],
  [[1289, 40], [1292, 52], 1296],
  [[1300, 42], [1311, 41], [1323, 42], 1323],
  [[1323, 42], [1335, 46], [1339, 53], 1343],
  [[1335, 46], [1332, 58], [1330, 67], 1332],
  [[1330, 67], [1339, 73], 1348],

  [[1732, 0], [1732, -14], [1738, -24], [1739, -37], [1737, -48], 1672],
  [[1779, 0], [1779, 11], [1786, 24], [1780, 36], [1767, 46]],
  [[1767, 46], [1756, 50], 1750],
  [[1767, 46], [1787, 48], 1783],
  [[1787, 48], [1793, 56], 1798],

  [[2010, 0], [2017.5, 13], [2019, 22], [2022, 29], [2025, 41]],
  [[2025, 41], 2023],
  [[2025, 41], [2039, 43], 2042],
  [[2039, 43], [2049, 49], [2051, 60], [2054, 68], 2054],
  [[2051, 60], [2065, 61], 2073],
];

const verge = (c, d, side) => c.at(d, Math.sign(side) * (c.route.sample(d).width / 2 + 0.093));
export function* hamletPaths(c, set, doors) {
  for (const [i, line] of villagePaths.entries()) {
    if (!(i % 5)) yield;
    if (typeof line.at(-1) === 'number' && !doors.has(line.at(-1))) continue;
    const points = line.map(point => {
      if (typeof point === 'number') return doors.get(point);
      const [d, offset] = point;
      return offset ? c.at(d, offset) : verge(c, d, line[1][1]);
    });
    const mouth = !line[0][1], station = line[0][0];
    footpath(c, points, mouth ? 1.87 : 1.22);
    // Bunds break the flat paddies into tiers. Cross only the short
    // rises with steps and keep the intervening flats as earthen lanes.
    if (mouth && [932, 1732, 1779].includes(station))
      bankSteps(c, set, points, false);
  }
}

// The little field huts sit on the outer edge of a terrace. A ladder
// leans on the front beam, away from the seat and the drying baskets.
function ladder(f) {
  const x = -0.495, foot = 1.987;
  const bottom = f.ground(x, foot) - 0.113;
  const count = Math.max(2, Math.round((0.79 - bottom) / 0.244));
  for (const u of [x - 0.323, x + 0.323]) {
    const low = Math.min(bottom, f.ground(u, foot) - 0.095);
    f.rod('boards', 0x91663a, [u, low, foot], [u, 0.818, 1.149], 0.049, 0.037, 6, 258);
  }
  for (let i = 1; i < count; i++) {
    const y = bottom + i * (0.79 - bottom) / count, v = foot - 0.825 * i / count;
    f.rod('boards', 0xc4995d, [x - 0.362, y, v], [x + 0.362, y, v], 0.042, 0.041, 6, 212);
  }
  return f.map([x, 0, foot]);
}

const approaches = [
  [380, 389, [[388, 9], [383, 17], [380, 24]]],
  [610, 630, [[631, -11], [624, -19], [615, -25], [613, -30]]],
  [860, 850, [[851, 13], [856, 23], [858, 30]]],
  [2620, 2613, [[2614, 8], [2621, 14], [2623, 20]]],
  // The cut bank below the two highest huts calls for a long traverse.
  [3420, 3462, [[3460, -8], [3452, -10.6], [3444, -12.8], [3437, -14.6],
    [3429, -17.3], [3425, -20.6], [3423, -23.6]]],
  [4420, 4439, [[4438, -7], [4435, -10], [4428, -13.1], [4420, -16.3], [4416, -19.2]]],
];

export function* shelterPaths(c, set) {
  const houses = new Map(set.houses.map(h => [h.distance, h]));
  for (const [site, mouth, turns] of approaches) {
    const { f, side } = houses.get(site);
    // Keep the taller rice back from the ladder and the seated worker.
    f.reserve(-0.177, 1.13, 1.714, 1.341).lawn = true;
    const path = [verge(c, mouth, side), ...turns.map(([d, l]) => c.at(d, l)), ladder(f)];
    footpath(c, path, 1.084);
    if (site === 3420 || site === 4420) bankSteps(c, set, path.slice(1), true);
    yield;
  }
}

// Log-edged earth treads sit across the grade. Match each step to the
// upper lip of its own patch, leaving the inside edge cut into the slope.
// On the two steep traverses a bamboo handrail protects the downhill side.
function bankSteps(c, set, points, hillside) {
  const width = hillside ? 1.143 : 1.486;
  let previous;
  for (let j = 1; j < points.length; j++) {
    const a = points[j - 1], b = points[j];
    const dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz);
    const f = set.frame(a.x, c.route.heightAt(a.x, a.z), a.z, Math.atan2(dx, dz), 292);
    const n = Math.ceil(run / (hillside ? 0.438 : 0.299)), depth = run / n;
    const heights = Array.from({ length: n + 1 }, (_, i) => f.ground(0, i * depth));
    // The treads meet a short landing where the traverse doubles back.
    for (let i = 0; i < n; i++) {
      const lo = heights[i], hi = heights[i + 1], z = (i + 0.5) * depth;
      if (!hillside && Math.abs(hi - lo) < depth * 0.391) continue;
      const top = Math.max(hi, lo) + (hillside ? 0.136 : 0.033);
      f.box('rubble', 0x9d8b63, 0, top - 0.811, z, width, 1.622, depth + 0.018);
      f.box('boards', 0x9b7242, 0, top - 0.058, (hi > lo ? i : i + 1) * depth, width + 0.037, 0.138, 0.056, 187);
    }
    if (!hillside || j === points.length - 1) continue;
    const x = width / 2 - 0.035, bays = Math.ceil(run / 1.773);
    for (let i = j === 1 ? 0 : 1; i <= bays; i++) {
      const z = i * run / bays, y = f.ground(0, z) + 1.145;
      f.rod('boards', 0x977044, [x, y - 1.325, z], [x, y + 0.038, z], 0.051, 0.034, 6, 210);
      const here = f.map([x, y, z]);
      if (previous) {
        const joint = set.frame(previous.x, previous.y, previous.z, 0, 210);
        joint.rod('boards', 0xb3894c, [0, 0, 0], [here.x - previous.x, here.y - previous.y, here.z - previous.z], 0.039, 0.04, 6);
      }
      previous = here;
    }
  }
}

// On four plots the house is well below the road. Connect the lower
// landing to the shoulder with a timber stair on posts, with the highest
// tread just off the edge of the road cut. Coordinates in each house frame
// account for the finished terrain after the shelf has been excavated.
const houseStairs = [
  [1716, 1.947, 7.502, -0.035, 0.172, 14.43, 3.129],
  [3560, 0, 5.086, 0.041, -1.14, 11.39, 2.98],
  [4090, 0, 4.307, 0.041, 0, 10.557, 4.026],
  [4800, 0, 5.083, 0.041, 0, 10.536, 2.818],
];

export function houseSteps(set) {
  for (const [site, u, v, low, x, z, top] of houseStairs) {
    const home = set.houses.find(h => h.distance === site);
    const f = home.f.at(u, low, v, Math.atan2(x - u, z - v), 240);
    const run = Math.hypot(x - u, z - v), rise = top - low;
    const steps = Math.ceil(rise / 0.187), pitch = run / steps, bays = Math.ceil(run / 1.61);
    for (let i = 0; i < steps; i++) {
      const level = rise * (i + 1) / steps;
      f.box('boards', i % 3 ? 0x9f7243 : 0xb78a52, 0, level - 0.039,
        (i + 0.5) * pitch, 1.507, 0.078, pitch + 0.036);
    }
    for (const side of [-1, 1]) {
      const w = 0.683 * side;
      for (let i = 0; i <= bays; i++) {
        const height = rise * i / bays + 1.061, depth = run * i / bays;
        const base = Math.min(-0.385, f.ground(w, depth) - 0.261);
        f.box('paintedWood', 0x785034, w, (height + base) / 2, depth, 0.109, height - base, 0.108);
      }
      f.rod('boards', 0x795133, [w, -0.045, 0], [w, rise - 0.045, run], 0.132, 0.132, 4);
      f.rod('boards', 0xbf9056, [w, 1.021, 0], [w, rise + 1.021, run], 0.058, 0.055, 7);
      f.rod('boards', 0x936745, [w, 0.614, 0], [w, rise + 0.614, run], 0.03, 0.03, 6);
    }
  }
}
