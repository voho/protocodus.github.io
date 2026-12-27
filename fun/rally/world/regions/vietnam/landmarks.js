import { farmDrive } from '../../architecture/driveways.js';
import { overheadLines } from '../../structures.js';
import { builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { models } from './models.js';

const planks = [0xffffff, 0xe4d2c0, 0xfff0dc, 0xd2c0b0], sheets = [0xffffff, 0xd8a48c, 0x9cc0dc, 0xe8e4da];

export function* landmarks(c) {
  yield* stageFurniture(c, { posts: false });
  const set = builder(c, models), { route } = c;
  bridge(c, set);
  yield;
  for (const [name, distance, side, setback, turn] of houses) {
    const i = Math.round(distance), f = set.beside(name, distance, side, setback, { turn, eaves: name === 'hut' ? 0.5 : 0.7, paint: { wall: name === 'shop' ? 0xffffff : planks[i % 4], tin: sheets[i % 4] } });
    if (setback > 6 && name !== 'hut') {
      const door = f.map([0, 0, set.box(name).max.z + 0.5]), p = route.sample(distance);
      farmDrive(c, distance + 4, side * setback, [door.x, door.z], c.at(distance + 1, side * (p.width / 2 + 3)));
    }
    yield;
  }
  set.sign('Lìm Mông', 40, 1);
  set.sign('Khau Phạ', 2210, 1);
  const poles = [];
  for (let d = 1130; d <= 2150; d += 52) if (Math.abs(d - route.brook.distance) > 24) poles.push(d);
  overheadLines(c, poles, 1);
  for (const d of poles) {
    const { x, z } = c.at(d, route.sample(d).width / 2 + 4.7);
    route.obstacles.push({ x, z, radius: 0.2 });
  }
  yield;
  yield* guards(c, set);
  yield* groves(c, set);
  yield* set.finishSteps();
}

// A concrete deck with rails over the stream, and the water wheels beside it.
function bridge(c, set) {
  const { route } = c, d = route.brook.distance, p = route.sample(d), parapet = set.repeated('parapet', 420);
  for (const side of [-1, 1]) {
    const { x, z } = c.at(d, side * (p.width / 2 + 0.55));
    parapet(x, p.y, z, Math.PI / 2 - p.heading + (side > 0 ? Math.PI : 0), { roll: side > 0 ? -Math.atan(p.grade) : Math.atan(p.grade) });
    for (let l = -6.8; l <= 6.8; l += 0.85) {
      const at = c.at(d + l, side * (route.sample(d + l).width / 2 + 0.55));
      route.obstacles.push({ x: at.x, z: at.z, radius: 0.3 });
      c.reservations.push({ x: at.x, z: at.z, sx: 0.9, sz: 0.9 });
    }
  }
  const wheel = set.repeated('wheel', 420);
  for (const [at, scale] of [[70, 1], [63, 0.86]]) {
    const q = route.brook.stations.findIndex((s) => Math.abs(s.l - at) < 2.5), a = route.brook.stations[q], b = route.brook.stations[q + 1];
    wheel(a.x, a.y - 0.4, a.z, Math.atan2(-(b.z - a.z), b.x - a.x), { scale });
    c.reservations.push({ x: a.x, z: a.z, sx: 3, sz: 3 });
  }
}

// White posts with red heads stand wherever the ground falls away.
function* guards(c, set) {
  const { route } = c, post = set.repeated('post', 220);
  for (let d = 24; d < route.length - 16; d += 3.4) {
    if (d % 60 < 3.4) yield;
    const p = route.sample(d);
    if (Math.abs(d - route.brook.distance) < 12) continue;
    for (const side of [-1, 1]) {
      if (c.at(d, side * (p.width / 2 + 9)).y > p.y - 2.2) continue;
      const { x, y, z, angle } = c.at(d, side * (p.width / 2 + 0.85));
      if (!c.free(x, z, 0.3)) continue;
      post(x, y, z, angle);
      route.obstacles.push({ x, z, radius: 0.16 });
    }
  }
}

function* groves(c, set) {
  const { route, random } = c, { land } = route;
  const bamboo = [set.repeated('bambooA', 420, true), set.repeated('bambooB', 420, true)], banana = set.repeated('banana', 260, true), sheaf = set.repeated('sheaf', 200, true);
  const plant = (put, x, z, size, d, scale) => {
    const p = route.project(x, z, d);
    if (p.offset < p.width / 2 + 1.6 + size || !c.free(x, z, size)) return false;
    put(x, route.heightAt(x, z, p.distance) - 0.05, z, random() * 6.28, { scale });
    c.reservations.push({ x, z, sx: size, sz: size });
    return p;
  };
  for (const [name, d, side, setback] of houses)
    for (let i = 0; i < 9; i++) {
      const { x, z } = c.at(d + (random() - 0.5) * 34, side * (route.sample(d).width / 2 + setback + random() * 18 - 3));
      if (random() < 0.72) plant(banana, x, z, 1.1, d, 0.85 + 0.5 * random());
      else if (name !== 'shop') plant(bamboo[i % 2], x, z, 1.2, d, 0.8 + 0.4 * random());
    }
  yield;
  for (let d = 16; d < route.length; d += 8) {
    if (d % 80 < 8) yield;
    const side = random() < 0.5 ? -1 : 1, { x, z } = c.at(d, side * (route.sample(d).width / 2 + 4 + random() ** 1.5 * 46));
    if (random() < 0.5) {
      const p = plant(bamboo[d % 16 ? 0 : 1], x, z, 1.3, d, 0.75 + 0.5 * random());
      if (p && p.offset < 14) route.obstacles.push({ x, z, radius: 0.7 });
    } else if (random() < 0.4) plant(banana, x, z, 1.1, d, 0.85 + 0.5 * random());
  }
  // Part of the harvest is in and stands on the terraces in sheaves.
  for (let d = 30; d < route.length; d += 34) {
    const side = random() < 0.5 ? -1 : 1, off = 9 + random() * 30, middle = c.at(d, side * off);
    if (random() < 0.45 || route.fieldAt(middle.x, middle.z, d).weight < 0.8) continue;
    for (let i = 0; i < 7; i++) {
      const x = middle.x + (random() - 0.5) * 12, z = middle.z + (random() - 0.5) * 12;
      if (land.crop(x, z, 9, 0).weight > 0.8) plant(sheaf, x, z, 0.45, d, 1 + 0.3 * random());
    }
    yield;
  }
}

// [model, distance, side, setback, turn]
const houses = [
  ['hmong', 34, -1, 7, 0.1], ['hmong', 66, 1, 9, 0], ['hmong', 118, 1, 14, 0.3], ['hut', 380, 1, 26, 0.4], ['hut', 610, -1, 30, 1], ['hmong', 742, 1, 12, 0.1], ['hut', 860, 1, 34, 0],
  ['stilt', 1100, 1, 9, 0.1], ['stilt', 1136, -1, 10, 0], ['stilt', 1166, 1, 14, -0.1], ['shop', 1236, -1, 4, 0], ['stilt', 1290, 1, 12, 0.1], ['stilt', 1334, -1, 18, 0.2], ['stilt', 1476, 1, 16, 0],
  ['stilt', 1660, -1, 11, 0], ['shop', 1690, 1, 4, 0], ['stilt', 1716, -1, 16, 0.1], ['stilt', 1760, 1, 10, 0], ['stilt', 1990, 1, 14, 0.1], ['stilt', 2030, 1, 9, 0], ['shop', 2064, -1, 4, 0], ['hmong', 2240, -1, 9, 0.1],
  ['hut', 2620, 1, 22, 0.6], ['hmong', 2990, -1, 8, 0], ['hut', 3420, -1, 24, 0], ['hmong', 3560, 1, 9, 0.1], ['shop', 4040, 1, 5, 0], ['hmong', 4090, 1, 8, 0], ['hut', 4420, -1, 20, 0.4], ['shop', 4770, -1, 4, 0], ['hmong', 4800, 1, 8, 0],
];
