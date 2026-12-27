import * as THREE from 'three';
import { farmDrive, footpath } from '../../architecture/driveways.js';
import { stairLane } from '../../architecture/hillside.js';
import { pavementOffset } from '../../../road-surface.js';
import { hash, smooth } from '../../geology/surface.js';
import { builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { glacier, snowDrifts } from '../ice.js';
import { firn } from './firn.js';
import { outcrops } from '../ireland/outcrops.js';
import { exposures } from './exposures.js';
import { grandHotel, postBus, station as stationLife, chapel as chapelLife } from './gletsch.js';
import { upPass } from './pass.js';
import { openDrives } from '../ireland/yard.js';
import { shopfronts } from '../ireland/frontage.js';
import { models } from './models.js';
import { steam } from './steam.js';

// The road crews' houses share the same construction but differ in age
// and shutter paint. Keep the red against the dairy sign, moss at the lodge.
const huts = {
  22: { shutter: 0x96402d, larch: 0xfff8ef }, 172: { shutter: 0x3c5a45, larch: 0xe9e9ed },
  806: { shutter: 0x6d4031, larch: 0xf2e5df }, 842: { shutter: 0x4c5541, larch: 0xdcdad9 },
  1186: { shutter: 0xb74931, larch: 0xfff7f0 }, 2314: { shutter: 0x50687b, larch: 0xf5ebdf },
  4262: { shutter: 0x873828, larch: 0xfff8e9 }, 5016: { shutter: 0x496351, larch: 0xe1e0e0 },
  5494: { shutter: 0xa53e2b, larch: 0xf6f6f7 },
};

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, models), { route } = c;
  const art = shopfronts(c, set);
  const geraniums = set.repeated('geraniums', 135), bench = set.repeated('seat', 180);
  const decorate = (put, f, u, h, v, turn = 0) => {
    const { x, y, z } = f.map([u, h, v]);
    put(x, y, z, f.angle + turn);
  };

  // Gletsch: the grand hotel, its chapel and the station of the steam railway.
  const hotel = set.beside('grand', 72, 1, 9, { eaves: 0.6, cutBank: true });
  portico(hotel);
  grandHotel(c, set, hotel.at(0, 0, 0, 0, 210), art);
  const stairs = hotel.map([0, 0, 11.83]);
  farmDrive(c, 74, 9, [stairs.x, stairs.z], c.at(71, 6.2));
  yield;
  const chapel = set.beside('chapel', 128, 1, 12, { turn: -0.5, cutBank: true });
  chapelLife(c, chapel.at(0, 0, 5, 0, 210));
  const door = chapel.map([0, 0, 8.86]);
  farmDrive(c, 127, 12, [door.x, door.z], c.at(124, 6.1));
  for (const [d, setback, turn] of [[22, 5, 0], [172, 8, .3]]) {
    const chalet = set.beside('hut', d, 1, setback, { turn, cutBank: true, paint: huts[d] });
    const step = chalet.map([-2.3, 0, 3.78]), at = route.project(step.x, step.z, d);
    farmDrive(c, at.distance + 4, setback, [step.x, step.z], c.at(at.distance, 6.29));
  }
  const stop = c.at(96, 8.67), apron = route.sample(96).y + 0.21;
  const coach = set.place('postbus', stop.x, stop.z, stop.angle, {
    y: apron, plan: [[0, 0, 1.27, 4.65]], cutBank: true,
  });
  coach.reserve(0, 0, 3.18, 7.31).cutHeight = apron - 0.11;
  postBus(c, coach.at(0, 0, 0, 0, 210), art);
  const entrance = c.at(89, 8.02), exit = c.at(103, 8.3);
  farmDrive(c, 87, 5, [entrance.x, entrance.z], c.at(86, 5.85));
  farmDrive(c, 114, 5, [exit.x, exit.z], c.at(106, 5.92));
  const station = c.at(108, -13.1);
  const office = set.place('station', station.x, station.z, station.angle + Math.PI / 2, {
    cutBank: true, eaves: 0.48, plan: [[0, 0, 7, 3.45], [9.18, 0, 2.2, 3.14]],
  });
  const ticketOffice = c.at(108, -8.67);
  farmDrive(c, 111, -9, [ticketOffice.x, ticketOffice.z], c.at(107, -5.8));
  set.sign('Gletsch', 446, 1, { reverse: true });
  office.box('paving', 0xebe4cc, 1.94, -0.24, 4.77, 18.34, 0.52, 2.45);
  office.box('stone', 0xd5d2c8, 1.94, -0.16, 5.94, 18.34, 0.36, 0.25);
  office.reserve(1.94, 4.8, 9.2, 1.4).cutHeight = office.map([0, -0.06, 0]).y;
  for (const z of [-1.63, 1.63]) for (const y of [0.66, 4.08])
    decorate(geraniums, office, -7.19, y, z, -Math.PI / 2);
  for (const side of [-1, 1]) {
    decorate(bench, office, side * 4.2, 0.06, 3.91);
    decorate(geraniums, office, side * 5.3, 0.66, 3.66);
    decorate(geraniums, office, side * 5.3, 4.08, 3.66);
  }
  stationLife(c, office.at(0, 0, 0, 0, 210), art);
  yield* railway(c, set, office.map([0, 0.02, 0]).y);
  const pasture = [];
  // Alpine huts: Oberalpstafel below the bends, then the road-menders' houses.
  for (const [distance, side, setback, turn] of [[806, -1, 38, 0], [842, -1, 44, 0.3], [1186, -1, 5, 0.1], [2314, 1, 8, 0], [4262, -1, 6.4, -0.07], [5016, -1, 8, -0.2], [5494, -1, 9, 0]]) {
    const hut = set.beside('hut', distance, side, setback, { turn, cutBank: true, paint: huts[distance], footing: 0xb1b5b4 });
    if (setback > 15) {
      pasture.push(hut);
      continue;
    }
    // Leave room either side of the door for the eaves and firewood.
    // Nearby granite blocks can be six metres across at the shoulder.
    if (distance > 4800) hut.reserve(0, 0.9, 7.8, 6.5);
    if (distance === 5016) hut.reserve(6.6, 4.21, 3.94, 4.12);
    let v = 3.68;
    for (let j = 1; j <= 4 && hut.ground(-2.3, v) < 0.07 - j * 0.18; j++) {
      hut.box('stone', 0xbbbeb9, -2.3, -0.62 - 0.09 * j, v + 0.23, 1.96, 1.27 - 0.18 * j, 0.46, 210);
      v += 0.38;
    }
    const door = hut.map([-2.3, 0, v]), d = route.project(door.x, door.z, distance).distance;
    farmDrive(c, d + 3.2, side * setback, [door.x, door.z], c.at(d, side * 5.84));
    if (distance !== 1186) decorate(bench, hut, 0, 0, 3.32);
    if (distance < 4300)
      for (const x of [-2, 2]) decorate(geraniums, hut, x, 2.71, 3.16);
  }
  yield;
  pastureTrack(c, pasture);
  // The Belvédère stands in the hairpin, with its name to the valley.
  const view = set.beside('belvedere', 4052, 1, 3.4, { eaves: 0.6, cutBank: true });
  view.box('paving', 0xede9dc, 0, -0.29, 6.72, 22.18, 0.55, 1.58);
  view.box('stone', 0xd7d3c7, 0, -0.25, 7.47, 22.25, 0.51, 0.18);
  footpath(c, [c.at(4052, route.sample(4052).width / 2), view.map([0, 0, 7.42])], 2.75);
  for (const side of [-1, 1]) {
    decorate(bench, view, side * 7.2, -0.01, 6.56);
    for (const x of [1.8, 5.4, 9.0]) decorate(geraniums, view, x * side, 3.78, 6.2);
  }
  // Opposite the hotel a path leads down from the bend to the ice grotto.
  const ticket = set.beside('grotto', 4110, -1, 8.4, { eaves: 0.35, cutBank: true, turn: 0.12 });
  const step = ticket.map([0, 0, 5.12]);
  farmDrive(c, 4108, -8.4, [step.x, step.z], c.at(4107, -6.8));
  for (const side of [-1, 1]) decorate(bench, ticket, side * 3.1, 0.11, 3.76);
  set.sign('Furkapass', 5636, 1, { width: 2.8 });
  // An inn on the high side of the pass road, just beyond the flying finish.
  const end = route.sample(route.length), sn = Math.sin(end.heading), cs = Math.cos(end.heading);
  const inn = set.place('passInn', end.x + sn * 68 - cs * 35, end.z - cs * 68 - sn * 35, 0.92 - end.heading, { cutBank: true });
  terrace(inn);
  const approach = inn.map([-6.6, -2.29, 16.4]);
  const forecourt = { x: end.x + sn * 27 - cs * 7.8, z: end.z - cs * 27 - sn * 7.8 };
  farmDrive(c, route.length + 3.6, -7, [approach.x, approach.z], forecourt);
  stairLane(c, forecourt, approach, { start: 5.16, inset: .44, width: 2.35 });
  for (const x of [-11.2, -1.2, 5.8, 11.6]) decorate(bench, inn, x, 0.13, 7.22);
  yield* upPass(c, set, art);
  openDrives(c, set);
  // Yellow hiking arrows only at a real branch off the pass road.
  for (const distance of [682, 4100, route.length - 4.5])
    set.beside('signpost', distance, -1, 1.72, { eaves: 0, turn: -.34 });
  yield;
  // Granite bollards guard the drop. Tall poles find the road for the snow ploughs.
  const bollard = set.repeated('bollard', 230), pole = set.repeated('snowPole', 320);
  for (const [from, to, side] of drops) {
    let last;
    for (let d = from; d < to; d += 4.6) {
      const { x, y, z, angle } = c.at(d, side * (route.sample(d).width / 2 + 0.8));
      if (!c.free(x, z, 0.3)) {
        last = null;
        continue;
      }
      bollard(x, y, z, angle);
      route.obstacles.push({ x, z, radius: 0.22 });
      // One iron pipe passes through the stone posts on exposed stretches.
      if (last && rails.some(([a, b]) => d >= a && d <= b))
        set.frame(x, y, z).rod('metal', 0x75797c, [last.x - x, last.y - y + 0.57, last.z - z], [0, 0.57, 0], 0.048, 0.048, 6, 430);
      last = { x, y, z };
    }
  }
  yield;
  for (let d = 2020; d < route.length; d += 38)
    for (const side of [-1, 1]) {
      const { x, y, z, angle } = c.at(d + side * 4, side * (route.sample(d).width / 2 + 1.5));
      if (c.free(x, z, 0.3)) c.knockable({ x, z, radius: 0.08, mass: 4 }, () => pole(x, y, z, angle));
    }
  crags(c, ledges, 0xd3d6da);
  yield;
  // The Rhone glacier, as the travellers of the 1960s still saw it from the terrace.
  glacier(c, [[-345, -985, 150, 74], [-285, -1110, 230, 142], [-215, -1260, 340, 204], [-190, -1450, 520, 232], [-170, -1700, 640, 252], [-30, -2100, 640, 294], [90, -2500, 700, 326], [40, -3000, 900, 398], [-100, -3600, 1100, 462], [-200, -4200, 1300, 512]]);
  yield* snowDrifts(c, drifts);
  firn(c);
  yield* retainingWalls(c, set);
  yield* outcrops(c, set, exposures);
  yield* set.finishSteps();
}

// The two lower cattle sheds stand 15 m below the pass road. The track
// descends from the lower bend, then follows the contour across the meadow.
function pastureTrack(c, [a, b]) {
  const turn = c.at(686, -6.03), bank = c.at(743, -24.722);
  const gate = a.map([-2.3, 0, 5.745]), end = b.map([-2.3, 0, 5.746]);
  const branch = (p, q, r) => {
    c.farmLanes.push([p, q, r]);
    c.drives.push({ a: p, b: q, radius: 1.41 }, { a: q, b: r, radius: 1.41 });
  };
  farmDrive(c, 690, -20, [bank.x, bank.z], turn);
  branch(bank, a.map([-8.1, 0, 5.68]), gate);
  branch(gate, a.map([7.21, 0, 5.718]), end);
  for (const [hut, fork] of [[a, gate], [b, end]])
    branch(fork, hut.map([-2.3, 0, 4.77]), hut.map([-2.3, 0, 3.72]));
}

// The old summit inn looks down on the finish from a stone terrace.
function terrace(f) {
  f.box('rubble', 0x9ca5a7, 0.6, -2.35, 9.16, 33, 4.8, 4.5);
  f.box('stone', 0xe7e4dc, 0.6, 0.06, 9.7, 33.25, 0.16, 3.76);
  f.reserve(0.6, 9.7, 16.66, 2.1).cutHeight = f.map([0, -0.18, 0]).y;
  for (let i = 0; i < 13; i++) {
    f.box('stone', 0xcacbc6, -6.6, -1.76 - i * 0.091, 11.7 + i * 0.38, 3.65, 3.53 - i * 0.182, 0.42, 500);
  }
  for (const [a, b] of [[-15.7, -8.45], [-4.75, 16.95]]) {
    const n = Math.round((b - a) / 1.48);
    for (let i = 0; i <= n; i++)
      f.box('paintedWood', 0x46534a, a + (b - a) * i / n, 0.67, 11.34, 0.096, 1.1, 0.11, 460);
    for (const y of [0.61, 1.2])
      f.box('paintedWood', 0x45534b, (a + b) / 2, y, 11.37, b - a, 0.09, 0.11, 460);
  }
  // Square Swiss flag. The white cross follows the fold in the cloth.
  f.rod('metal', 0xe9e9e9, [-13.9, 0, 10.1], [-13.9, 8.22, 10.1], 0.077, 0.041, 8, 530);
  const point = (t, h) => [-13.9 + 2.48 * t, 5.6 + 2.48 * h - 0.21 * t + 0.059 * Math.sin(t * 7), 10.1 + 0.28 * Math.sin(t * 6.6)];
  const edges = [0, 0.1875, 0.405, 0.595, 0.8125, 1];
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 5; j++) {
      const white = i === 2 && j > 0 && j < 4 || j === 2 && i > 0 && i < 4;
      const a = edges[i], b = edges[i + 1], low = edges[j], high = edges[j + 1];
      f.quad('canvas', white ? 0xfffdf7 : 0xec2228, point(a, low), point(b, low), point(b, high), point(a, high), 1, 1, 530);
    }
}

// The hotel steps and its striped canvas canopy face the PostBus stop.
function portico(f) {
  const green = 0x355749;
  f.box('stone', 0xbbbdbb, 0, -0.22, 7.62, 6, 0.49, 2.32);
  f.box('rubble', 0xbfc6bf, 0, -1.279, 7.635, 5.977, 1.679, 2.258);
  // Sink the lowest treads into the sloping forecourt.
  for (let i = 1; i <= 9; i++) {
    const top = .025 - .172 * i;
    f.box('stone', 0xd4d3cd, 0, (top - 2.282) / 2, 8.78 + (i - .5) * .352, 5.984, top + 2.282, .353);
  }
  f.reserve(0, 9.1, 3.04, 2.989);
  f.box('plain', green, 0, 2.771, 8.74, 5.874, .139, .094, 320);
  for (const x of [-2.64, 2.64]) {
    f.rod('metal', green, [x, 0, 8.7], [x, 2.83, 8.7], 0.074, 0.054, 7, 320);
    f.rod('metal', green, [x, 2.4, 8.7], [x, 2.98, 7.95], 0.04, 0.04, 6, 230);
    f.rod('metal', green, [x, 2.80, 8.76], [x, 3.26, 6.52], 0.046, 0.046, 6, 240);
  }
  for (let i = 0; i < 17; i++) {
    const x = (i - 8.5) * 0.36, b = x + 0.36, tint = i % 2 ? 0xf1dfbc : 0x486454;
    f.quad('canvas', tint, [x, 2.84, 8.95], [b, 2.84, 8.95], [b, 3.34, 6.45], [x, 3.34, 6.45]);
    f.quad('canvas', tint, [x, 2.58, 8.95], [b, 2.58, 8.95], [b, 2.84, 8.95], [x, 2.84, 8.95]);
  }
}

// Battered rubble masonry keeps the toe of the uphill bank off the road.
// The coping steps down into the grass where the natural slope runs out.
function* retainingWalls(c, set) {
  for (const [start, end, side, height] of walls) {
    const n = Math.ceil((end - start) / 1.65), origin = c.at((start + end) / 2, 0);
    const f = set.frame(origin.x, 0, origin.z);
    const point = ({ x, z }, y) => [x - origin.x, y, z - origin.z];
    let last;
    for (let i = 0; i <= n; i++) {
      const d = start + i * (end - start) / n, p = c.route.sample(d);
      const at = (l) => c.at(d, side * (p.width / 2 + l));
      const foot = at(2.2), back = at(9.8), fill = at(6.6);
      const rise = Math.min(height, Math.max(0.18, back.y - p.y + 0.2));
      const top = p.y + rise * smooth(0, 9, Math.min(d - start, end - d));
      const front = at(2.14 + rise * 0.15), rear = at(2.68 + rise * 0.15);
      const row = [point(foot, p.y - 0.9), point(front, top - 0.17), point(front, top), point(rear, top), point(fill, Math.min(top + 0.38, fill.y - 0.35))];
      if (last) {
        const panel = (j, material, tint, u, v) => f.quad(material, tint, last[j], row[j], row[j + 1], last[j + 1], u, v, 620);
        const block = hash(i, start) < 0.4 ? 0xb9b5b1 : 0xcfcdc8;
        const u = d / 3;
        f.surface('rubble', 0xd1d1ce, [last[0], row[0], row[1], last[1]],
          [[u - 0.55, 0], [u, 0], [u, (top - p.y + 0.73) / 3], [u - 0.55, (last[1][1] - last[0][1]) / 3]], 620);
        panel(1, 'stone', block, 0.9, 0.1);
        panel(2, 'stone', block, 0.9, 0.32);
        panel(3, 'bank', 0xfff9d1, 0.39, 0.98);
      }
      last = row;
    }
    yield;
  }
}

const walls = [
  [968, 1024, 1, 1.4], [1116, 1196, 1, 1.8], [1238, 1306, 1, 1.9],
  [1746, 1820, -1, 1.3], [2170, 2254, 1, 1.45], [2376, 2454, 1, 1.65],
  [2952, 3030, 1, 1.4], [3938, 4004, 1, 1.7], [4292, 4350, -1, 1.6],
];
const rails = [
  [815, 982], [1492, 1742], [2205, 2360], [2840, 3028], [3340, 3520], [3816, 4020], [5450, 5626],
];

// The Furka steam railway climbs beside the road on a walled ledge, crosses it
// at the first hairpin and goes on up the valley.
function* railway(c, set, platform) {
  const { route } = c, points = [];
  for (let d = 0; d <= 430; d += 26) points.push(c.at(d, -22));
  points.push(...[[1044, -159], [1082, -166], [1128, -172], [1190, -180], [1290, -184]].map(([x, z]) => ({ x, z })));
  const line = new THREE.CatmullRomCurve3(points.map(({ x, z }) => new THREE.Vector3(x, 0, z))), length = line.getLength(), step = length / Math.round(length / 6);
  // Rack rails manage 11 %: the ledge is the lowest such line above the ground.
  const crossing = route.project(1082, -166, 505), ground = [];
  for (let s = 0; s <= length; s += 3) {
    const { x, z } = line.getPointAt(s / length);
    const bed = Math.hypot(x - crossing.x, z - crossing.z) < 7 ? crossing.y - 0.27 : route.heightAt(x, z) + 0.35;
    // Keep the full station length level, feathering the embankment down
    // to the valley floor beyond the platform ends.
    const blend = smooth(0, 64, s) * (1 - smooth(150, 252, s));
    ground.push(THREE.MathUtils.lerp(bed, platform - 0.74, blend));
  }
  const height = (s) => ground.reduce((top, y, i) => Math.max(top, y - 0.11 * Math.abs(i * 3 - s)), -Infinity);
  const at = (s) => {
    const { x, z } = line.getPointAt(THREE.MathUtils.clamp(s / length, 0, 1));
    return { x, y: height(s), z };
  };
  const track = set.repeated('track', 780);
  for (let s = 0; s < length - 1; s += step) {
    const a = at(s), b = at(s + step), dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz), nx = -dz / run, nz = dx / run;
    c.reservations.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, sx: 3.6, sz: 3.6 });
    const near = Math.min(Math.hypot(a.x - crossing.x, a.z - crossing.z), Math.hypot(b.x - crossing.x, b.z - crossing.z));
    if (near < 4.6) {
      // The rack stops short of the road. Only the two running rails and
      // their flangeways continue across the tarmac, flush with the camber.
      const f = set.frame(a.x, 0, a.z);
      const deck = (i, l) => {
        const t = i / 6, x = a.x + t * dx + nx * l, z = a.z + t * dz + nz * l;
        const p = route.project(x, z, crossing.distance), y = p.y + pavementOffset(p, p.lateral) + 0.067;
        const grade = THREE.MathUtils.smoothstep(p.offset, p.width / 2, 7.5);
        return [x - a.x, THREE.MathUtils.lerp(y, a.y + t * (b.y - a.y) + 0.24, grade), z - a.z];
      };
      for (let i = 0; i < 6; i++) {
        const strip = (l, r, colour, finish = 'metal') => f.quad(finish, colour, deck(i, l), deck(i, r), deck(i + 1, r), deck(i + 1, l), (r - l) / 2, 0.5, 420);
        // The ballast falls away only outside the rails. Its skirts join
        // the raised railway embankment down to the verge on each side.
        for (const sign of [-1, 1]) {
          const foot = (n) => {
            const p = deck(n, sign * 2);
            p[1] -= 1.65;
            return p;
          };
          f.quad('rock', 0xaaa79c, deck(i, sign), deck(i + 1, sign), foot(i + 1), foot(i), 0.3, 0.6, 420);
        }
        strip(-1, -0.56, 0xb9a893, 'boards');
        strip(-0.56, -0.5, 0xcacdd0);
        strip(-0.5, -0.43, 0x26282a);
        strip(-0.43, 0.43, 0xc3b19c, 'boards');
        strip(0.43, 0.5, 0x26282a);
        strip(0.5, 0.56, 0xcacdd0);
        strip(0.56, 1, 0xb9a893, 'boards');
      }
      continue;
    }
    track(a.x, a.y, a.z, Math.atan2(-dx, -dz), { pitch: Math.atan2(b.y - a.y, run) });
    if (near > 9) for (const t of [0, 0.5]) route.obstacles.push({ x: a.x + dx * t, z: a.z + dz * t, radius: 1.8 });
    const f = set.frame(a.x, 0, a.z);
    const ta = line.getTangentAt(s / length), tb = line.getTangentAt((s + step) / length);
    const corner = (p, side, drop) => {
      const t = p === a ? ta : tb;
      return [p.x - a.x - t.z * side, p.y - drop, p.z - a.z + t.x * side];
    };
    for (const side of [-2, 2]) {
      const foot = (p) => Math.max(3.6, p.y - route.heightAt(p.x + nx * side, p.z + nz * side) + 0.6);
      const base = s < 262 ? [foot(a), foot(b)] : [3.6, 3.6];
      f.quad('rubble', 0xd9d6cf, corner(a, side, base[0]), corner(b, side, base[1]), corner(b, side, -0.02), corner(a, side, -0.02), run / 2.8, base[0] / 2.8, 620);
    }
    f.quad('rock', 0xb9b6ae, corner(a, -2, -0.02), corner(b, -2, -0.02), corner(b, 2, -0.02), corner(a, 2, -0.02), run / 3, 1.3, 620);
    if (s >= 66 && s < 146) {
      c.reservations.push({ x: (a.x + b.x)/2 + 4 * nx, z: (a.z + b.z)/2 + 4 * nz, sx: 3.6, sz: 3.6 });
      for (const side of [1.78, 5.8])
        f.quad('rubble', 0xd0cdc6, corner(a, side, 3.7), corner(b, side, 3.7), corner(b, side, -0.74), corner(a, side, -0.74), run / 2.8, 1.6, 620);
      f.quad('stone', 0xf6efdc, corner(a, 1.72, -0.75), corner(b, 1.72, -0.75), corner(b, 2.03, -0.75), corner(a, 2.03, -0.75), run / 1.9, 0.16, 620);
      f.quad('paving', 0xedede1, corner(a, 1.78, -0.74), corner(b, 1.78, -0.74), corner(b, 5.8, -0.74), corner(a, 5.8, -0.74), run / 2.8, 1.45, 620);
      if (s < 94 || s > 122) {
        const rail = (t, h) => corner(a, 5.67, -0.74 - h).map((v, i) => v * (1 - t) + corner(b, 5.67, -0.74 - h)[i] * t);
        for (const t of [0, 0.5, 1]) f.rod('metal', 0x39464a, rail(t, 0), rail(t, 1.02), 0.038, 0.038, 5, 210);
        for (const h of [0.54, 0.98]) f.rod('metal', 0x39464a, rail(0, h), rail(1, h), 0.035, 0.035, 5, 210);
      }
    }
    yield;
  }
  for (const side of [-1, 1]) {
    const { x, y, z, angle } = c.at(crossing.distance - 4.9 * side, 4.85 * side);
    set.frame(x, y, z, angle + (side < 0 ? Math.PI : 0)).model(models.crossing);
  }
  // The morning train waits just short of the crossing.
  const put = (name, s) => {
    const a = at(s - 2), b = at(s + 2), p = at(s);
    const angle = Math.atan2(b.x - a.x, b.z - a.z), pitch = -Math.atan2(b.y - a.y, 4);
    set.repeated(name, 1200)(p.x, p.y, p.z, angle, { pitch });
    if (name === 'loco') {
      const chimney = new THREE.Vector3(0, 3.64, 3.2).applyEuler(new THREE.Euler(pitch, angle, 0, 'YXZ'));
      steam(c, chimney.add(p));
    }
  };
  put('loco', 456);
  put('coach', 445.4);
  put('coach', 433.6);
}

const drops = [
  [230, 456, -1], [560, 1000, -1], [1040, 1296, -1], [1400, 1950, 1], [2060, 2760, -1], [2830, 3096, -1], [3170, 3630, 1], [3690, 4060, -1], [4160, 4640, 1], [5270, 5716, 1],
];
// Granite shows along the uphill side, more of it the higher the road gets.
const ledges = [
  [560, 1000, 1, 8, 26, 1.8], [1420, 1960, -1, 7, 30, 2.2], [2060, 2700, 1, 6, 30, 2.6], [2700, 3080, 1, 5, 24, 3], [3180, 3640, -1, 6, 34, 3], [3690, 3980, 1, 5, 14, 2.2], [4160, 4320, -1, 7, 40, 3.4],
  [4340, 4660, -1, 5, 12, 2], [4760, 4960, 1, 5, 14, 2], [5000, 5280, -1, 6, 34, 3], [5280, 5720, -1, 5, 40, 3.2], [2080, 2400, -1, 12, 34, 2.4], [5300, 5700, 1, 8, 30, 2.4], [3200, 3600, 1, 9, 30, 2.4],
];
// [distance, lateral, length, width]
const drifts = [
  [2160, 34, 26, 9], [2620, 26, 34, 10], [2900, 18, 22, 8], [3010, 27, 30, 12], [3230, -20, 30, 11], [3330, -33, 40, 13], [3480, -14, 26, 7], [3580, -24, 34, 12], [3770, 16, 28, 9], [3850, -22, 34, 11],
  [4180, -30, 40, 14], [4290, -17, 32, 9], [4420, -13, 24, 7], [4560, 14, 30, 10], [4800, 11, 26, 8], [4900, -15, 30, 9], [5046, -16, 28, 11], [5130, -34, 46, 16], [5230, -13, 28, 8], [5330, -26, 44, 14],
  [5400, 13, 26, 9], [5450, -12, 26, 7], [5540, -30, 48, 16], [5610, 12, 28, 8], [5660, -14, 32, 9], [5700, -36, 40, 15],
];
