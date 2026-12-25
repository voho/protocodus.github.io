import * as THREE from 'three';
import { farmDrive } from '../../architecture/driveways.js';
import { HAY } from '../../geology/surface.js';
import { overheadLines } from '../../structures.js';
import { bales, builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { models } from './models.js';

export function* landmarks(c) {
  yield* stageFurniture(c, { posts: false });
  const set = builder(c, models), { route } = c;
  coveredBridge(c, set);
  yield;
  for (const [name, distance, side, setback, turn] of farmyards) {
    set.beside(name, distance, side, setback, { turn, eaves: name === 'tractor' ? 0 : 0.35 });
    yield;
  }
  // The white church stands at the end of the long straight, where the road turns away.
  set.place('church', 2222, -808, -Math.PI / 2);
  for (const [distance, side, offset, along] of drives) {
    const p = route.sample(distance), door = c.at(distance + along, side * (p.width / 2 + offset));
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
  yield;
  bales(c, [HAY], 38);
  set.place('waterTower', 3506, -1790, 0.4);
  windFarm(c, set);
  yield* set.finishSteps();
}

// The Cedar Covered Bridge. Only its lattice walls stop a car: the road runs on through it.
function coveredBridge(c, set) {
  const { route } = c, distance = route.brook.distance, p = route.sample(distance), right = [Math.cos(p.heading), Math.sin(p.heading)];
  // The planks lie just above the crown of the road.
  const f = set.frame(p.x, p.y + 0.02, p.z, Math.atan2(right[1], -right[0]));
  f.model(models.bridge);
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

// [model, distance, side, setback, turn]
const farmyards = [
  ['farmhouse', 44, 1, 19, 0], ['barn', 86, 1, 30, 0.25], ['silo', 112, 1, 35, 0], ['windPump', 66, 1, 42, 0.4], ['tractor', 70, 1, 13, 1.2], ['shed', 34, -1, 44, 0], ['bins', 66, -1, 34, 0],
  ['shed', 1774, 1, 20, 0.1], ['farmhouse', 1856, 1, 24, 0], ['barn', 1908, 1, 34, -0.2], ['silo', 1934, 1, 40, 0], ['windPump', 1880, 1, 46, 0],
  ['farmhouse', 2350, 1, 15, 0], ['bins', 2378, 1, 30, 0], ['barn', 2416, 1, 13, 0], ['tractor', 2396, 1, 8, -0.5],
  ['farmhouse', 3350, 1, 24, 0.1], ['silo', 3392, 1, 26, 0], ['barn', 3420, 1, 17, 0], ['shed', 3452, 1, 30, 0.2], ['windPump', 3330, 1, 40, 0],
  ['barn', 4070, -1, 28, 0], ['bins', 4100, -1, 24, 0], ['farmhouse', 4140, -1, 18, 0], ['tractor', 4120, -1, 10, 0.8],
  ['shed', 4520, 1, 26, 0], ['bins', 4556, -1, 22, 0],
];
// [distance, side, length, how much further along the road it ends]
const drives = [[56, 1, 30, 14], [1868, 1, 32, 12], [2368, 1, 26, 22], [2494, -1, 60, 26], [3372, 1, 28, 18], [4110, -1, 26, 10]];
const stops = [[1064, -1, 0], [2092, -1, 0.2], [2500, -1, 0.6], [2696, 1, 0], [3996, 1, 0.3]];
const lines = [[14, 420, -1], [1700, 2064, -1], [2130, 2490, -1], [3300, 3940, -1], [4060, 4560, 1]];
const paddocks = [[128, 206, 1, 3.4], [1800, 1846, 1, 4], [1878, 1960, 1, 3.4], [2300, 2341, 1, 3.6], [2440, 2486, 1, 3.4], [3440, 3530, 1, 3.4], [4150, 4240, -1, 3.4]];
const turbines = [[420, -1640], [900, -1980], [1360, -1690], [1820, -2060], [2240, -1700], [2700, -2010], [3080, -1720], [3960, -1880], [4420, -1560], [4300, -2280], [3500, -2380]];
