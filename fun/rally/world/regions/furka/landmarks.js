import * as THREE from 'three';
import { builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { glacier, snowDrifts } from '../ice.js';
import { models } from './models.js';

export function* landmarks(c) {
  yield* stageFurniture(c);
  const set = builder(c, models), { route } = c;

  // Gletsch: the grand hotel, its chapel and the station of the steam railway.
  set.beside('grand', 72, 1, 9, { eaves: 0.6 });
  yield;
  set.beside('chapel', 128, 1, 12, { turn: -0.5 });
  set.beside('hut', 22, 1, 5);
  set.beside('hut', 172, 1, 8, { turn: 0.3 });
  set.beside('postbus', 96, 1, 2.2, { turn: Math.PI / 2, eaves: 0 });
  set.sign('Gletsch', 446, 1, { reverse: true });
  yield* railway(c, set);
  // Alpine huts: Oberalpstafel below the bends, then the road-menders' houses.
  for (const [distance, side, setback, turn] of [[806, -1, 38, 0], [842, -1, 44, 0.3], [1186, -1, 5, 0.1], [2314, 1, 8, 0], [4262, -1, 14, 0.2], [5016, -1, 8, -0.2], [5494, -1, 9, 0]])
    set.beside('hut', distance, side, setback, { turn });
  yield;
  // The Belvédère stands in the hairpin, with its name to the valley.
  set.beside('belvedere', 4052, 1, 3.4, { eaves: 0.6 });
  set.beside('postbus', 4212, -1, 2.4, { turn: -Math.PI / 2, eaves: 0 });
  set.sign('Furkapass', 5636, 1, { width: 2.8 });
  for (const [distance, side] of [[452, -1], [2004, 1], [3140, -1], [4238, -1], [4716, -1]]) set.beside('signpost', distance, side, 1.6, { eaves: 0 });
  yield;
  // Granite bollards guard the drop. Tall poles find the road for the snow ploughs.
  const bollard = set.repeated('bollard', 230), pole = set.repeated('snowPole', 320);
  for (const [from, to, side] of drops)
    for (let d = from; d < to; d += 4.6) {
      const { x, y, z, angle } = c.at(d, side * (route.sample(d).width / 2 + 0.8));
      if (!c.free(x, z, 0.3)) continue;
      bollard(x, y, z, angle);
      route.obstacles.push({ x, z, radius: 0.22 });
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
  yield* set.finishSteps();
}

// The Furka steam railway climbs beside the road on a walled ledge, crosses it
// at the first hairpin and goes on up the valley.
function* railway(c, set) {
  const { route } = c, points = [];
  for (let d = 0; d <= 430; d += 26) points.push(c.at(d, -22));
  points.push(...[[1044, -159], [1082, -166], [1128, -172], [1190, -180], [1290, -184]].map(([x, z]) => ({ x, z })));
  const line = new THREE.CatmullRomCurve3(points.map(({ x, z }) => new THREE.Vector3(x, 0, z))), length = line.getLength(), step = length / Math.round(length / 6);
  // Rack rails manage 11 %: the ledge is the lowest such line above the ground.
  const crossing = route.project(1082, -166, 505), ground = [];
  for (let s = 0; s <= length; s += 3) {
    const { x, z } = line.getPointAt(s / length);
    ground.push(Math.hypot(x - crossing.x, z - crossing.z) < 7 ? crossing.y - 0.27 : route.heightAt(x, z) + 0.35);
  }
  const height = (s) => ground.reduce((top, y, i) => Math.max(top, y - 0.11 * Math.abs(i * 3 - s)), -Infinity);
  const at = (s) => {
    const { x, z } = line.getPointAt(THREE.MathUtils.clamp(s / length, 0, 1));
    return { x, y: height(s), z };
  };
  const track = set.repeated('track', 420);
  for (let s = 0; s < length - 1; s += step) {
    const a = at(s), b = at(s + step), dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz), nx = -dz / run, nz = dx / run;
    track(a.x, a.y, a.z, Math.atan2(-dx, -dz), { pitch: Math.atan2(b.y - a.y, run) });
    c.reservations.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, sx: 3.6, sz: 3.6 });
    const near = Math.min(Math.hypot(a.x - crossing.x, a.z - crossing.z), Math.hypot(b.x - crossing.x, b.z - crossing.z));
    if (near < 4.6) continue;
    if (near > 9) for (const t of [0, 0.5]) route.obstacles.push({ x: a.x + dx * t, z: a.z + dz * t, radius: 1.8 });
    const f = set.frame(a.x, 0, a.z), corner = (p, side, drop) => [p.x - a.x + nx * side, p.y - drop, p.z - a.z + nz * side];
    for (const side of [-2, 2])
      f.quad('rubble', 0xd9d6cf, corner(a, side, 3.6), corner(b, side, 3.6), corner(b, side, -0.02), corner(a, side, -0.02), run / 2.8, 1.3, 620);
    f.quad('rock', 0xb9b6ae, corner(a, -2, -0.02), corner(b, -2, -0.02), corner(b, 2, -0.02), corner(a, 2, -0.02), run / 3, 1.3, 620);
    yield;
  }
  // The morning train is on its way up.
  const put = (name, s) => {
    const a = at(s - 2), b = at(s + 2), p = at(s);
    set.repeated(name, 520)(p.x, p.y, p.z, Math.atan2(b.x - a.x, b.z - a.z), { pitch: -Math.atan2(b.y - a.y, 4) });
  };
  put('loco', 262);
  put('coach', 251.4);
  put('coach', 239.6);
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
  [4180, -30, 40, 14], [4290, -17, 32, 9], [4420, -13, 24, 7], [4560, 14, 30, 10], [4800, 11, 26, 8], [4900, -15, 30, 9], [5040, -16, 34, 11], [5130, -34, 46, 16], [5230, -13, 28, 8], [5330, -26, 44, 14],
  [5400, 13, 26, 9], [5450, -12, 26, 7], [5540, -30, 48, 16], [5610, 12, 28, 8], [5660, -14, 32, 9], [5700, -36, 40, 15],
];
