import * as THREE from 'three';
import { farmDrive, footpath } from '../../architecture/driveways.js';
import { hash, noise } from '../../geology/surface.js';
import { builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { desertGardens } from './desert-gardens.js';
import { visitors } from './visitors.js';
import { models } from './models.js';
import { escarpments, fans, headlands, sandstone, shelves } from './sandstone.js';

export function* landmarks(c) {
  yield* stageFurniture(c, { posts: false });
  const set = builder(c, models);
  // The stone cabins and the picnic place at Mouse's Tank, and another at the White Domes.
  const cabin = set.beside('cabin', 62, -1, 14, { turn: 0.15, eaves: 0.2, cutBank: true });
  const access = (f, side, mouth, front) => {
    const entrance = f.map([0, 0, front]), offset = side * (c.route.sample(mouth).width / 2 + 4);
    farmDrive(c, mouth + 4, offset, [entrance.x, entrance.z], c.at(mouth + 1.3, offset));
  };
  access(cabin, -1, 58, 3.04);
  for (const [d, side, setback] of [[30, 1, 8], [44, 1, 12], [2690, -1, 9], [5420, 1, 8], [5438, 1, 13]]) {
    const f = set.beside('shelter', d, side, setback, { eaves: 0.8, cutBank: true });
    f.box('rubble', 0xd19270, 0, -0.66, 0, 6.2, 1.23, 4.42, 620);
    f.box('paving', 0xe9c5a5, 0, -0.05, 0, 6.34, 0.12, 4.56, 620);
    if (d === 2690 || d === 5420) {
      f.at(side * 2.7, 1.61, 2.16).model(models.trailMarker);
      access(f, side, d - 4, 2.22);
    } else {
      const bend = d === 30 ? 34 : d - 2;
      const edge = c.route.sample(bend).width / 2;
      footpath(c, [c.at(bend, edge), c.at(bend, edge + 2.8), f.map([0, 0, 3.24]), f.map([0, 0, 2.18])], 1.7);
    }
  }
  set.sign('White Domes', 4400, 1, { width: 2.6 });
  yield;
  sandstone(c, set.material('rock'));
  yield* rocks(c, set);
  yield* escarpments(c, set);
  yield* headlands(c, set);
  yield* shelves(c, set);
  yield* desert(c, set);
  yield* fans(c, set);
  yield* visitors(c, set);
  yield* desertGardens(c, set);
  yield* set.finishSteps();
}

// The kinds of rock from each distance on: [name, half length, half depth, height].
const DOME_A = ['domeA', 9, 6.5, 9.5], DOME_B = ['domeB', 12, 7.5, 7.5], FIN = ['fin', 11, 3.8, 12], HOODOO = ['hoodoo', 2, 1.7, 6.4];
const STRIPED_A = ['stripedA', 10, 7.5, 7], STRIPED_B = ['stripedB', 8.5, 5, 5], WHITE = ['whiteDome', 13, 10, 12], ARCH = ['arch', 8, 2.4, 6];
const country = [
  [0, [DOME_A, FIN, DOME_B, DOME_A, FIN]], [1500, [DOME_B, DOME_A, DOME_B, FIN]], [2350, [STRIPED_A, DOME_B, STRIPED_B, DOME_A]],
  [3300, [STRIPED_A, STRIPED_B, STRIPED_A, DOME_B]], [4300, [STRIPED_A, WHITE, STRIPED_B, WHITE]],
];
// Rock walls crowd the road here and leave it open in between: [from, to, side, nearest].
const narrows = [[150, 420, -1, 3.4], [170, 400, 1, 4], [470, 800, 1, 4.5], [560, 1080, -1, 4], [900, 1500, 1, 5], [1240, 1700, -1, 6], [2380, 2660, 1, 4.5], [2560, 3050, -1, 7], [3240, 3700, 1, 5], [3480, 4100, -1, 5], [4040, 4460, 1, 6], [4620, 5240, -1, 4.5], [4900, 5360, 1, 6]];
// Single rocks that people stop for: [kind, distance, side, setback, scale, turn].
const famous = [[ARCH, 1130, 1, 9, 1.15, 0.5], [HOODOO, 505, -1, 7, 1.1, 0], [HOODOO, 1890, 1, 12, 1.3, 1], [HOODOO, 2210, -1, 9, 1, 2], [ARCH, 2960, 1, 16, 1.4, -0.3], [HOODOO, 3950, 1, 7, 0.9, 0.6], [HOODOO, 4560, 1, 9, 1.2, 0.2]];

function* rocks(c, set) {
  const { route, random } = c, put = {};
  const stand = ([name, long, deep, high], x, z, angle, scale, d, tint) => {
    const p = route.project(x, z, d), reach = deep * scale;
    // The angle runs along the rock, so near the road it lies beside it.
    const away = Math.abs(Math.sin(angle - Math.PI / 2 + p.heading)) * (long - deep) * scale + reach;
    if (p.offset < p.width / 2 + away + 2.4 || !c.free(x, z, reach * 0.55)) return false;
    const ground = [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.7], [0, -0.7]].map(([u, v]) => {
      const a = u * long * scale, b = v * deep * scale;
      return route.heightAt(x + Math.cos(angle) * a + Math.sin(angle) * b, z - Math.sin(angle) * a + Math.cos(angle) * b, p.distance);
    });
    // It stands on the lower part of its slope, but is never sunk out of sight.
    const y = Math.max(Math.min(...ground), ground[0] - high * scale * 0.45) + 0.3;
    // A low ledge in front of the stone window, so the opening reads
    // above it from the approach without moving its foot or the arch.
    const ledge = p.lateral > 0 && p.distance > 1084 && p.distance < 1120 && p.offset < 20;
    const shape = name === 'whiteDome' && hash(x, z, 284) > 0.57 ? 'kaolin' : name;
    (put[shape] ??= set.repeated(shape, 1400))(x, y - (ledge ? 0.73 * high * scale : 0), z, angle, { scale, tint });
    c.reservations.push({ x, z, sx: reach, sz: reach });
    const beads = Math.max(1, Math.round(long / deep) * 2 - 1);
    for (let i = 0; i < beads; i++) {
      const l = beads === 1 ? 0 : ((2 * i) / (beads - 1) - 1) * (long - deep) * scale, bx = x + Math.cos(angle) * l, bz = z - Math.sin(angle) * l;
      c.reservations.push({ x: bx, z: bz, sx: reach * 0.8, sz: reach * 0.8 });
      if (p.offset < 45 && name !== 'arch') route.obstacles.push({ x: bx, z: bz, radius: reach * 0.86 });
    }
    if (name === 'arch')
      for (const l of [-0.72, 0.72]) route.obstacles.push({ x: x + Math.cos(angle) * long * scale * l, z: z - Math.sin(angle) * long * scale * l, radius: 2.4 * scale });
    return true;
  };
  for (const [kind, d, side, setback, scale, turn] of famous) {
    const p = route.sample(d), { x, z } = c.at(d, side * (p.width / 2 + setback + kind[2] * scale));
    stand(kind, x, z, Math.PI / 2 - p.heading + turn, scale, d, new THREE.Color(1.25, 1.15, 1.1));
  }
  yield;
  // The scan of the rock was taken in the shade, so the pale stone needs more light than white.
  const tone = ([name]) => new THREE.Color(...(name === 'whiteDome' ? [2.1, 1.85, 1.6] : name.startsWith('striped') ? [1.6, 1.4, 1.25] : [1.25, 1.15, 1.1])).multiplyScalar(0.84 + 0.2 * random());
  const kindAt = (d) => country.findLast(([from]) => from <= d)[1];
  for (const [from, to, side, nearest] of narrows)
    for (let d = from; d < to; ) {
      const kinds = kindAt(d), kind = kinds[Math.floor(random() * kinds.length)], scale = 0.5 + 0.55 * random(), p = route.sample(d);
      const { x, z } = c.at(d, side * (p.width / 2 + nearest + kind[2] * scale + 5 * random() ** 2));
      stand(kind, x, z, Math.PI / 2 - p.heading + (random() - 0.5) * 0.35 + (random() < 0.5 ? Math.PI : 0), scale, d, tone(kind));
      d += kind[1] * scale * (1.5 + 0.9 * random());
      yield;
    }
  // Out in the valley they gather in ranges.
  for (let d = 0; d < route.length; d += 6) {
    const kinds = kindAt(d);
    for (const side of [-1, 1]) {
      const off = 34 + random() * 210, p = route.sample(d), { x, z } = c.at(d, side * off);
      // The hills are bare rock, and the sand lies between them.
      const steep = Math.hypot(route.land.height(x + 12, z) - route.land.height(x - 12, z), route.land.height(x, z + 12) - route.land.height(x, z - 12)) / 24;
      if (noise(x / 95, z / 95, 77) + steep < 0.42) continue;
      const kind = kinds[Math.floor(random() * kinds.length)], scale = (0.7 + 0.9 * random()) * (1 + off / 180);
      stand(kind, x, z, 1.35 + (random() - 0.5) * 0.7 + (random() < 0.5 ? Math.PI : 0), scale, d, tone(kind));
    }
    if (d % 42 < 6) yield;
  }
  // Broken pieces lie at the foot of the walls.
  const cobble = set.repeated('cobble', 200);
  for (let d = 10; d < route.length; d += 5) {
    const p = route.sample(d), side = random() < 0.5 ? -1 : 1, size = 0.25 + 0.9 * random() ** 2, { x, y, z } = c.at(d, side * (p.width / 2 + 2.2 + size * 1.6 + random() ** 2 * 22));
    if (random() < 0.35 || !c.free(x, z, size) || route.project(x, z, d).offset < p.width / 2 + 1.6 + size * 1.6) continue;
    cobble(x, y - size * 0.1, z, random() * 6.28, { scale: size, tint: d > 4300 ? 0xffe2c8 : 0xffffff });
    route.obstacles.push({ x, z, radius: size * 1.3 });
  }
}

function* desert(c, set) {
  const { route, random } = c;
  const spike = set.repeated('spike', 260, true);
  const plants = [['creosote', 260, 0.46], ['brittlebush', 170, 0.3], ['yucca', 260, 0.14], ['cactus', 170, 0.1]].map(([name, range, share]) => [set.repeated(name, range, true), share]);
  for (let d = 5; d < route.length; d += 1.9) {
    if (d % 40 < 2) yield;
    const p = route.sample(d), side = random() < 0.5 ? -1 : 1, { x, y, z } = c.at(d, side * (p.width / 2 + 2 + random() ** 1.6 * 60));
    if (!c.free(x, z, 0.8) || route.project(x, z, d).offset < p.width / 2 + 1.9) continue;
    let pick = random(), i = 0;
    while (i < plants.length - 1 && pick > plants[i][1]) pick -= plants[i++][1];
    const scale = 0.7 + 0.7 * random(), turn = random() * 6.28;
    plants[i][0](x, y - 0.05, z, turn, { scale });
    if (i === 2 && hash(x, z, 285) > 0.69) spike(x, y - 0.05, z, turn, { scale });
    c.reservations.push({ x, z, sx: 0.5 * scale, sz: 0.5 * scale });
  }
}
