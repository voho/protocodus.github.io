import * as THREE from 'three';
import { finishSteps } from '../construction.js';
import { herbAspect } from './impostors.js';
import { hash, noise } from '../geology/surface.js';
import { fieldMargins } from '../grass-surface.js';

const flowers = { oxeye: 0.76, yarrow: 0.73, knapweed: 0.57, fireweed: 0.46, seedhead: 0.77 };
const warm = [0xe8dfbd, 0xd7d1a5, 0xffe9c0, 0xd4d6b0, 0xe3daa8];
const shade = [0xc9d3b0, 0xb5c6a2, 0xcac6a4, 0xc5cfaa, 0xaebc96];
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

// Flowers that escape the mower follow the rails in intermittent colonies.
// The seed for this understory is independent of trees and their collisions.
export function dressFenceMargins(c, card) {
  return finishSteps(dressFenceMarginsSteps(c, card));
}

export function* dressFenceMarginsSteps(c, card) {
  const margins = fieldMargins(c);
  for (const [index, { a, b }] of c.fences.entries()) {
    yield;
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.4) continue;
    for (let i = 0; i < length * 3.2; i++) {
      const u = hash(index, i, 405);
      const offset = (hash(index, i, 701) - 0.42) * 1.85;
      const x = a.x + u * dx - (offset * dz) / length;
      const z = a.z + u * dz + (offset * dx) / length;
      const pr = c.route.project(x, z),
        rim = pr.offset - pr.width * 0.5;
      if (rim < 1.42 || margins.clearance(x, z) < 0.28 || c.shadeAt(x, z) > 0.63) continue;
      const patch = noise(x * 0.12, z * 0.11, 369);
      if (hash(index, i, 571) > (patch - 0.25) * 1.64) continue;
      const family = noise(x * 0.089, z * 0.09, 219) + (hash(index, i, 205) - 0.5) * 0.22;
      const kind =
        family < 0.25 ? 'knapweed' : family < 0.5 ? 'oxeye' : family < 0.63 ? 'yarrow' : 'seedhead';
      const height = 0.49 + 0.34 * hash(index, i, 521) + 0.15 * patch;
      const ground =
        c.route.heightAt(x, z, pr.distance) - 0.22 * (1 - THREE.MathUtils.smoothstep(rim, 0.7, 2.9));
      card(
        'flora/' + kind,
        x,
        ground - 0.04,
        z,
        height,
        height * flowers[kind] * (0.67 + 0.38 * u),
        0xf3e8ca,
      );
    }
  }
}

export function dressUnderstory(c, card, tree) {
  return finishSteps(dressUnderstorySteps(c, card, tree));
}

export function* dressUnderstorySteps(c, card, tree) {
  const { route, random: r } = c,
    L = route.length;
  function group(at, kind, count, radius, h, underCanopy = false) {
    const name = 'flora/' + kind,
      aspect = flowers[kind] ?? herbAspect[name];
    const along = route.sample(at.distance ?? route.project(at.x, at.z).distance).heading;
    for (let i = 0; i < count; i++) {
      const a = r() * Math.PI * 2,
        dist = Math.sqrt(r()) * radius;
      const u = Math.cos(a) * dist,
        v = Math.sin(a) * dist * 0.41;
      const x = at.x + u * Math.sin(along) + v * Math.cos(along),
        z = at.z - u * Math.cos(along) + v * Math.sin(along);
      const pr = route.project(x, z, at.distance);
      const verge = pr.offset - pr.width / 2;
      if (verge < 1.05 || !c.free(x, z, 0.11)) continue;
      const ground =
        route.heightAt(x, z, pr.distance) - 0.24 * (1 - THREE.MathUtils.smoothstep(verge, 0.7, 2.9));
      const height = h * (0.61 + r() * 0.67);
      const tone = pick(r, underCanopy ? shade : warm);
      // Keep basal leaves embedded in the live verge and seedheads above the shorter turf.
      card(name, x, ground - 0.048, z, height, height * aspect * (0.79 + r() * 0.43), tone);
    }
  }
  function bush(x, z, h, species = 'hazel') {
    const pr = route.project(x, z);
    if (pr.offset < pr.width / 2 + h * 0.54 + 1 || !c.free(x, z, h * 0.35)) return;
    tree(x, z, species, h, 0.88 + r() * 0.41, pick(r, shade), pr);
  }
  // Field boundaries are independent of the road. Field corners have trees,
  // thick suckering hazels and breaks for tractor access.
  const hedges = [
    [0.022, -1, 19, 0.78, 27],
    [0.053, 1, 21, -0.6, 44],
    [0.091, -1, 31, 0.95, 52],
    [0.128, 1, 43, 0.35, 50],
    [0.167, -1, 30, -0.83, 38],
    [0.359, -1, 47, 0.51, 30],
    [0.765, 1, 26, -0.76, 39],
    [0.832, -1, 33, 0.47, 42],
    [0.885, 1, 31, 0.89, 39],
    [0.964, -1, 29, -0.52, 33],
    [0.102, -1, 25, -1.03, 48],
    [0.137, 1, 21, 0.74, 36],
    [0.744, -1, 28, 0.82, 49],
    [0.81, 1, 31, -0.87, 56],
    [0.905, -1, 23, 0.64, 38],
  ];
  for (const [fraction, side, off, turn, length] of hedges) {
    const d = fraction * L,
      at = c.at(d, off * side),
      angle = route.sample(d).heading + turn;
    for (let n = -length * 0.5; n <= length * 0.5; n += 1.9 + r() * 3.4) {
      if (Math.abs(n - length * 0.1) < 2.6 || r() < 0.16) continue;
      const wander = Math.sin(n * 0.18 + fraction * 12) * 2.1 + (r() - 0.5) * 2.4;
      const x = at.x + Math.sin(angle) * n + Math.cos(angle) * wander,
        z = at.z - Math.cos(angle) * n + Math.sin(angle) * wander;
      const species = r() < 0.18 ? 'young-fir0' : r() < 0.10 ? 'beech' : 'hazel';
      bush(x, z, species === 'hazel' ? 0.95 + r() * 2.45 : 3.2 + r() * 3.8, species);
      if (r() < 0.52) group({ x, z, distance: d }, r() < 0.42 ? 'nettles1' : r() < 0.75 ? 'bracken0' : 'forbs0', 6, 2.3, 0.72, true);
    }
    if (r() < 0.85) {
      const endWander = (r() - 0.5) * 2.6;
      bush(
        at.x + Math.sin(angle) * length * 0.52 + Math.cos(angle) * endWander,
        at.z - Math.cos(angle) * length * 0.52 + Math.sin(angle) * endWander,
        6.8 + r() * 4.9,
        r() < 0.5 ? 'beech' : 'oak',
      );
    }
  }
  // Natural communities occupy patches as light and moisture change. The
  // flowering forbs form irregular drifts across the grasses, with much
  // deeper bracken colonies in the shade below the ridge.
  for (let d = 3; d < L; d += 2.2 + r() * 4.8) {
    yield;
    const t = route.character(d),
      meadow = t < 0.214 || t > 0.738,
      stream = t > 0.659 && t < 0.699;
    const side = r() < 0.5 ? -1 : 1;
    const lateral = side * (route.sample(d).width * 0.5 + 1.6 + Math.pow(r(), 1.8) * (meadow ? 16 : 9));
    const at = c.at(d, lateral);
    at.distance = d;
    if (!c.free(at.x, at.z, 0.2)) continue;
    if (stream) {
      const kind = pick(r, ['bracken0', 'bracken1', 'nettles0', 'nettles1', 'periwinkle0', 'forbs1']);
      group(at, kind, 8 + Math.floor(r() * 10), 2 + r() * 4, 0.65 + r() * 0.59, true);
      if (r() < 0.13) bush(at.x + side * 2, at.z, 2.5 + r() * 2.8, 'willow');
    } else if (meadow) {
      const band = 0.6 * Math.sin(at.x * 0.11 + at.z * 0.064) + 0.38 * Math.cos(at.z * 0.032 - at.x * 0.1);
      const name =
        band > 0.46
          ? 'oxeye'
          : band < -0.4
            ? 'knapweed'
            : band < -0.1
              ? 'yarrow'
              : r() < 0.38
                ? 'forbs1'
                : 'seedhead';
      group(at, name, 5 + Math.floor(r() * 13), 2.2 + r() * 5.3, 0.37 + r() * 0.48);
      if (r() < 0.26) group(at, name === 'oxeye' ? 'knapweed' : 'oxeye', 3, 2.8, 0.46);
    } else {
      const fern = r() < 0.5 ? 'bracken0' : 'bracken1';
      const name =
        t > 0.48 && t < 0.73 && r() < 0.73
          ? fern
          : pick(r, [fern, 'nettles0', 'forbs0', 'periwinkle1', 'fireweed']);
      group(at, name, 5 + Math.floor(r() * 12), 2 + r() * 5, 0.41 + r() * 0.63, true);
    }
  }
  // A few taller drifts in clearings and a damp streamside willow stand
  // remain legible from a moving car at both ends of each straight.
  for (const [f, l, plant] of [
    [0.011, 7, 'oxeye'],
    [0.049, -7, 'yarrow'],
    [0.087, 10, 'knapweed'],
    [0.177, -8, 'seedhead'],
    [0.239, 9, 'fireweed'],
    [0.476, -8, 'fireweed'],
    [0.57, 8, 'bracken1'],
    [0.68, -11, 'nettles1'],
    [0.748, 7, 'fireweed'],
    [0.819, -10, 'knapweed'],
    [0.953, 8, 'oxeye'],
  ]) {
    const at = c.at(f * L, l);
    at.distance = f * L;
    group(
      at,
      plant,
      44,
      8.2,
      plant === 'fireweed' ? 0.98 : 0.69,
      plant.startsWith('bracken') || plant.startsWith('nettles'),
    );
  }
}
