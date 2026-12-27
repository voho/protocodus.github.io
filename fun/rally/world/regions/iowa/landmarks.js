import * as THREE from 'three';
import { farmDrive } from '../../architecture/driveways.js';
import { hash, HAY } from '../../geology/surface.js';
import { overheadLines } from '../../structures.js';
import { bales, builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { models } from './models.js';
import { farmLife } from './porches.js';

export function* landmarks(c) {
  yield* stageFurniture(c, { posts: false });
  const set = builder(c, models), { route } = c;
  coveredBridge(c, set);
  yield;
  for (const [name, distance, side, setback, turn] of farmyards) {
    if (name === 'tractor' || name === 'combine') park(c, set, name, distance, side, setback, turn);
    else {
      const f = set.beside(name, distance, side, setback, { turn, eaves: 0.35, paint: paint[distance] });
      if (name === 'bins' && (distance === 2378 || distance === 4100))
        f.model(models.grainLeg, { spouts: distance === 2378 ? 0xb9694a : 0xb8c3c4 });
      if (name === 'farmhouse') {
        for (const u of [-4.7, -3, 2.4, 4.1, 5.7]) {
          const v = 6.72 + 0.26 * hash(u, distance, 11);
          f.at(u, f.ground(u, v), v, u * 2.4).model(models.hydrangea, {}, 0.76 + 0.49 * hash(u, distance, 13));
        }
      }
      if (name === 'barn' && quilts[distance]) barnQuilt(f.at(0, 6.35, 9.18, 0, 330), quilts[distance]);
    }
    yield;
  }
  // The white church stands at the end of the long straight, where the road turns away.
  const church = set.place('church', 2222, -808, -Math.PI / 2);
  const steps = church.map([0, 0, set.box('church').max.z]);
  for (const [distance, side, offset, along] of drives) {
    const p = route.sample(distance);
    const door = distance === 2494 ? steps : c.at(distance + along, side * (p.width / 2 + offset));
    farmDrive(c, distance + 4, side * offset, [door.x, door.z], c.at(distance + along * 0.15, side * (p.width / 2 + 7)));
    const { x, y, z, angle } = c.at(distance - 4, side * (p.width / 2 + 1.5));
    c.knockable({ x, z, radius: 0.12, mass: 12 }, () => set.repeated('mailbox', 160)(x, y, z, -angle - (side * Math.PI) / 2));
  }
  yield;
  for (const [distance, side, turn] of stops) set.beside('stopSign', distance, side, 1.4, { eaves: 0, turn });
  // Power lines follow the section roads.
  for (const [from, to, side] of lines) {
    const poles = [];
    for (let d = from; d <= to; d += 58) poles.push(d);
    overheadLines(c, poles, side);
    for (const d of poles) {
      const { x, z } = c.at(d, side * (route.sample(d).width / 2 + 4.7));
      route.obstacles.push({ x, z, radius: 0.2 });
    }
    yield;
  }
  for (const spot of paddocks) boardFence(c, ...spot);
  for (const spot of pastures) wireFence(c, ...spot);
  yield;
  bales(c, [HAY], 38);
  set.place('waterTower', 3506, -1790, 0.4);
  windFarm(c, set);
  yield* farmLife(c, set);
  yield* set.finishSteps();
}

// The ground falls away behind some driveways. Fit the vehicle to its four
// tyre contacts, keeping the surveyed plan of each parked machine.
function park(c, set, name, distance, side, setback, turn) {
  const b = set.box(name), p = c.route.sample(distance);
  const { x, z, angle } = c.at(distance, side * (p.width / 2 + setback + b.max.z));
  const yaw = angle - side * Math.PI / 2 + turn;
  const machine = settle(c, set, name, x, z, yaw);
  if (distance === 2396) {
    // The wagon follows its own wheel contacts, not the tractor's pitch.
    const hitch = machine(0, 0.57, -1.76), tail = machine(0, 0, -5.7);
    const wagon = settle(c, set, 'wagon', tail.x, tail.z, yaw);
    for (const side of [-1, 1]) {
      const axle = wagon(side * 0.49, 0.58, 1.5);
      c.beam(hitch.x, hitch.y, hitch.z, axle.x, axle.y, axle.z, 0.102, c.mats.plain, 0x5b6255);
    }
    const pin = machine(0, 0.57, -1.1);
    c.beam(hitch.x, hitch.y, hitch.z, pin.x, pin.y, pin.z, 0.125, c.mats.plain, 0x393e36);
  }
}

// Front and rear axles, followed by the wheel offsets on each axle.
const axles = {
  tractor: [1.55, -1.05, 0.78, 1], combine: [1.55, -2.6, 1.44, 1.22], wagon: [1.5, -1.5, 1, 1],
};

// The wagon straddles the terrain tile seam at x = 2048. Its edge is
// interpolated from 8 m samples, so the survey alone can leave a wheel
// in the air. Fit the tyres to the actual diagonal across each yard cell.
function wagonBed(route, x, z) {
  function height(i, j) {
    if (i % 128) return route.heightAt(i, j);
    const start = 8 * Math.floor(j / 8);
    return THREE.MathUtils.lerp(route.heightAt(i, start), route.heightAt(i, start + 8), (j - start) / 8);
  }
  function triangle(step) {
    const i = step * Math.floor(x / step), j = step * Math.floor(z / step);
    const u = (x - i) / step, v = (z - j) / step;
    const middle = u > v ? height(i + step, j) : height(i, j + step);
    return height(i, j) * (1 - Math.max(u, v)) + middle * Math.abs(u - v) + height(i + step, j + step) * Math.min(u, v);
  }
  // Give the rear axle a little extra travel where the ground falls
  // away as the two-metre triangles blend into the four-metre mesh.
  const fine = triangle(2);
  return fine + Math.min(0, triangle(4) - fine) * 2 / 3;
}

function settle(c, set, name, x, z, yaw) {
  const b = set.box(name), f = set.frame(x, 0, z, yaw);
  const [front, back, fw, bw] = axles[name];
  const ground = (u, v) => {
    if (name !== 'wagon') return f.ground(u, v);
    const point = f.map([u, 0, v]);
    return wagonBed(c.route, point.x, point.z);
  };
  const lf = ground(-fw, front), rf = ground(fw, front), lb = ground(-bw, back), rb = ground(bw, back);
  const slope = (lf + rf - lb - rb) / (2 * (front - back));
  const cross = ((rf - lf) / fw + (rb - lb) / bw) / 4;
  // Sink the lowest contact by seven centimetres into the loose soil.
  // This also covers the small difference between survey and terrain triangles.
  const y = Math.min(lf + fw * cross - front * slope, rf - fw * cross - front * slope,
    lb + bw * cross - back * slope, rb - bw * cross - back * slope) - 0.07;
  set.repeated(name, 380)(x, y, z, yaw, { pitch: -Math.atan(slope), roll: Math.atan(cross) });
  const u = (b.min.x + b.max.x) / 2, v = (b.min.z + b.max.z) / 2;
  const w = (b.max.x - b.min.x) / 2, h = (b.max.z - b.min.z) / 2;
  const { sx, sz } = f.reserve(u, v, w + 0.5, h + 0.5), centre = f.map([u, 0, v]);
  c.skylight.cover(centre.x, centre.z, sx * 1.15, sz * 1.15, y + b.max.y * 0.8);
  if (name !== 'combine') set.solid(f, u, v, w, h);
  else {
    set.solid(f, 0, -0.3, 1.55, 3.2);
    set.solid(f, 0, 4.9, 3.22, 1.25);
  }
  return (a, h, b) => f.map([a, y + h + a * cross + b * slope, b]);
}

// The Cedar Covered Bridge. Only its lattice walls stop a car: the road runs on through it.
function coveredBridge(c, set) {
  const { route } = c, distance = route.brook.distance, p = route.sample(distance), right = [Math.cos(p.heading), Math.sin(p.heading)];
  // The planks lie just above the crown of the road.
  const f = set.frame(p.x, p.y + 0.02, p.z, Math.atan2(right[1], -right[0]));
  f.model(models.bridge);
  for (const turn of [0, Math.PI])
    for (const side of [-1, 1]) railMarker(f.at(0, 0, 0, turn).at(side * 4.15, 1.04, 21.12, 0, 330), side);
  for (let v = -20.4; v <= 20.5; v += 0.8)
    for (const side of [-1, 1]) {
      const covered = Math.abs(v) < 13, { x, z } = f.map([side * (covered ? 3.95 : 3.75 + (Math.abs(v) - 13) * 0.05), 0, v]);
      route.obstacles.push({ x, z, radius: covered ? 0.4 : 0.2 });
      c.reservations.push({ x, z, sx: 1, sz: 1 });
      if (!covered) continue;
      const middle = f.map([side * 1.6, 0, v]);
      c.skylight.cover(middle.x, middle.z, 4, 4, p.y + 5);
    }
  set.sign('Covered bridge', distance - 128, 1, { width: 2.6 });
  set.sign('Covered bridge', distance + 96, -1, { width: 2.6, reverse: true });
}

// The slashes on the two object markers slope down toward the clear opening.
function railMarker(f, side) {
  f.box('plain', 0x5c5b51, 0, 0, 0, 0.36, 1.08, 0.05);
  f.quad('plain', 0xffc51a, [-0.17, -0.53, 0.026], [0.17, -0.53, 0.026], [0.17, 0.53, 0.026], [-0.17, 0.53, 0.026]);
  for (let i = 0; i < 3; i++) {
    const y = -0.51 + i * 0.32;
    const left = y + (side < 0 ? 0.22 : 0), right = y + (side > 0 ? 0.22 : 0);
    f.quad('plain', 0x241e1b, [-0.17, left, 0.032], [0.17, right, 0.032], [0.17, right + 0.16, 0.032], [-0.17, left + 0.16, 0.032]);
  }
}

// Quilt blocks mounted on the hayloft doors. A sawtooth star is made
// from four pairs of flying geese and a contrasting centre square.
function barnQuilt(f, [dark, light, centre]) {
  const h = 1.03;
  f.box('plain', dark, 0, 0, 0, 2.2, 2.2, 0.06);
  f.quad('plain', 0xfff0cc, [-h, -h, 0.04], [h, -h, 0.04], [h, h, 0.04], [-h, h, 0.04]);
  const triangle = (a, b, d, tint) => f.surface('plain', tint, [a, b, d], [[0, 0], [1, 0], [0, 1]]);
  for (let i = 0; i < 4; i++) {
    const point = (x, y) => [[x, y, 0.055], [-y, x, 0.055], [-x, -y, 0.055], [y, -x, 0.055]][i];
    triangle(point(-0.5, 0.5), point(0, 0.5), point(-0.5, 1), dark);
    triangle(point(0, 0.5), point(0.5, 0.5), point(0.5, 1), light);
    triangle(point(0.5, 0.5), point(1, 0.5), point(0.5, 1), centre);
    triangle(point(0, 0), point(0.5, 0.5), point(-0.5, 0.5), i % 2 ? centre : dark);
  }
}

// White board fences around the paddocks of the farms.
function boardFence(c, from, to, side, setback) {
  let last = null;
  for (let d = from; d <= to; d += 3) {
    const at = c.at(d, side * (c.route.sample(d).width / 2 + setback));
    const post = { x: at.x, z: at.z, radius: 0.25, mass: 30, holds: 5 }, before = last;
    last = at;
    c.knockable(post, () => {
      c.beam(at.x, at.y - 0.3, at.z, at.x, at.y + 1.28, at.z, 0.13, c.mats.plain, 0xe9e7df);
      if (before) for (const h of [0.42, 0.8, 1.16]) c.beam(before.x, before.y + h, before.z, at.x, at.y + h, at.z, 0.09, c.mats.plain, 0xf0eee6);
    });
    if (before) c.fences.push({ a: before, b: at });
  }
}

// A light stock fence, with braced timber corners and five-bar gates.
// Wire stays well back from the shoulders, on the far bank of the ditch.
function wireFence(c, from, to, side, setback, gate) {
  const count = Math.ceil((to - from) / 4.8);
  let before;
  for (let i = 0; i <= count; i++) {
    const d = from + (to - from) * i / count;
    const at = c.at(d, side * (c.route.sample(d).width / 2 + setback + 0.45 * Math.sin(d / 14)));
    const near = c.route.project(at.x, at.z);
    if (near.offset < near.width / 2 + 5 || !c.free(at.x, at.z, 0.4)) {
      before = null;
      continue;
    }
    const a = before, heavy = i === gate || i === gate - 1 || i <= 1 || i >= count - 1;
    const wood = hash(i, from, 94) < 0.54 ? 0x70513b : 0x877363;
    const post = { x: at.x, z: at.z, radius: heavy ? 0.11 : 0.07, mass: heavy ? 17 : 8, holds: 1.6 };
    c.knockable(post, () => {
      const beam = (p, h, q, k, w, tint) => c.beam(p.x, p.y + h, p.z, q.x, q.y + k, q.z, w, c.mats.plain, tint);
      beam(at, -0.22, at, 1.17 + hash(i, from, 93) * 0.16, heavy ? 0.15 : 0.09, wood);
      if (!a) return;
      if (i === gate) {
        const mid = { x: (at.x + a.x) / 2, y: (at.y + a.y) / 2, z: (at.z + a.z) / 2 };
        for (let h = 0.22; h <= 1.18; h += 0.23) beam(a, h, at, h, 0.055, 0x7f3225);
        beam(a, 0.22, mid, 1.14, 0.05, 0x7f3225);
        beam(mid, 1.14, at, 0.22, 0.05, 0x7f3225);
      } else {
        for (const h of [0.42, 0.75, 1.08]) beam(a, h, at, h, 0.019, 0x645c4d);
        if (i === 1 || i === count) {
          beam(a, 1, at, 1, 0.1, wood);
          beam(a, i === 1 ? 0.13 : 1, at, i === 1 ? 1 : 0.13, 0.05, wood);
        }
      }
    });
    if (a) c.fences.push({ a, b: at });
    before = at;
  }
}

// Turbines turn slowly along the plateau in the north.
function windFarm(c, set) {
  const { land } = c.route, tower = set.repeated('turbine', 4200), matrices = [], place = new THREE.Object3D();
  for (const [i, [x, z]] of turbines.entries()) {
    const y = land.height(x, z), wind = 2.5 + 0.12 * Math.sin(i * 7);
    tower(x, y, z, wind);
    place.position.set(x, y + 79.4, z);
    place.rotation.set(0, wind, 0);
    place.translateZ(7.6);
    place.updateMatrix();
    matrices.push(place.matrix.clone());
  }
  for (const { geometry } of models.rotor) {
    const material = new THREE.MeshLambertMaterial({ color: 0xe9ecec });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = c.windTime;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
        uniform float uTime;
        mat2 turned() { float a = uTime * 1.25 + instanceMatrix[3].x; return mat2(cos(a), sin(a), -sin(a), cos(a)); }`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal.xy = turned() * objectNormal.xy;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xy = turned() * transformed.xy;');
    };
    const rotors = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, i) => rotors.setMatrixAt(i, matrix));
    rotors.computeBoundingSphere();
    rotors.name = 'Wind turbines';
    rotors.userData.range = 4200;
    c.root.add(rotors);
  }
}

// Faded cream, pale sage, blue-grey and unpainted zinc break up the
// red-and-white farmsteads. The distances match the building list below.
const paint = {
  86: { wall: 0xa5392e, door: 0x872b21 },
  1908: { wall: 0xd5cfb8, door: 0x8e3024, trim: 0xe7dcbf, roof: 0xe4c6b5 },
  2416: { wall: 0x9c2f26, door: 0x9c2f26 },
  3420: { wall: 0x893627, door: 0x68362a, roof: 0xc3ced8 },
  4070: { wall: 0xb34938, door: 0x863227 },
  112: { enamel: 0x24477c, lid: 0x24477c },
  1934: { enamel: 0x9e7561, lid: 0xc1bcb3 },
  3392: { enamel: 0x365976, lid: 0xcee2e8 },
  44: { wall: 0xfff6df, roof: 0xd7e3ed },
  1774: { wall: 0xbaa890, roof: 0xe9e9dc },
  1856: { wall: 0xd8e4d7, roof: 0xe2c4ac },
  2350: { wall: 0xe6edf4, roof: 0xccdae0 },
  3350: { wall: 0xede3c2, roof: 0xcedcd8 },
  3452: { wall: 0xa4a79a, roof: 0x788b84 },
  4140: { wall: 0xf9f1e7, roof: 0xceada0 },
  4520: { wall: 0xd4e0ea, roof: 0xa9bbc0 },
};
const quilts = {
  86: [0x204069, 0xca3735, 0xecad31],
  2416: [0x1b3555, 0xc32f2b, 0x3e92a1],
  3420: [0x393654, 0xe7a629, 0xad302c],
};
// [model, distance, side, setback, turn]
const farmyards = [
  ['farmhouse', 44, 1, 19, 0], ['barn', 86, 1, 30, 0.25], ['silo', 112, 1, 35, 0], ['windPump', 66, 1, 42, 0.4], ['tractor', 70, 1, 13, 1.2], ['shed', 34, -1, 44, 0], ['bins', 66, -1, 34, 0],
  ['shed', 1774, 1, 20, 0.1], ['farmhouse', 1856, 1, 24, 0], ['barn', 1908, 1, 34, -0.2], ['silo', 1934, 1, 40, 0], ['windPump', 1880, 1, 46, 0],
  ['farmhouse', 2350, 1, 15, 0], ['bins', 2378, 1, 30, 0], ['barn', 2416, 1, 13, 0], ['tractor', 2396, 1, 8, -0.5],
  ['farmhouse', 3350, 1, 24, 0.1], ['silo', 3392, 1, 26, 0], ['barn', 3420, 1, 17, 0], ['shed', 3452, 1, 30, 0.2], ['windPump', 3330, 1, 40, 0],
  ['barn', 4070, -1, 28, 0], ['combine', 4089, -1, 9.5, -0.38], ['bins', 4100, -1, 24, 0], ['farmhouse', 4140, -1, 18, 0], ['tractor', 4120, -1, 10, 0.8],
  ['shed', 4520, 1, 26, 0], ['bins', 4556, -1, 22, 0],
];
// [distance, side, length, how much further along the road it ends]
const drives = [[56, 1, 30, 14], [1868, 1, 32, 12], [2368, 1, 26, 22], [2494, -1, 60, 26], [3372, 1, 28, 18], [4110, -1, 26, 10]];
const stops = [[1064, -1, 0], [2092, -1, 0.2], [2500, -1, 0.6], [2696, 1, 0], [3996, 1, 0.3]];
const lines = [[14, 420, -1], [1700, 2064, -1], [2130, 2490, -1], [3300, 3940, -1], [4060, 4560, 1]];
const paddocks = [[128, 206, 1, 3.4], [1800, 1846, 1, 4], [1878, 1960, 1, 3.4], [2300, 2341, 1, 3.6], [2440, 2486, 1, 3.4], [3440, 3530, 1, 3.4], [4150, 4240, -1, 3.4]];
// [from, to, side, setback, gated span]
const pastures = [
  [827, 889, -1, 5.85, 5], [1518, 1568, -1, 5.65, 0],
  [2846, 2902, 1, 6.4, 0], [3646, 3700, -1, 5.85, 0],
  [4052, 4118, 1, 6.3, 10], [4378, 4440, 1, 6.3, 0],
];
const turbines = [[420, -1640], [900, -1980], [1360, -1690], [1820, -2060], [2240, -1700], [2700, -2010], [3080, -1720], [3960, -1880], [4420, -1560], [4300, -2280], [3500, -2380]];
