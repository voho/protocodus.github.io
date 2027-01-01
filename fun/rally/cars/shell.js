// The sheet metal of a car as surfaces: flanks, wings, bonnet, the two ends and
// the cabin. Panels, glass, seams and stickers all sample the same functions.
import * as THREE from 'three';
import { v } from './mesh.js';
import { tailPressing } from './tail.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

// How the wings swell over the wheels: how square the blister is, how far it
// stands out, and where it starts and ends in wheel arch radii. Then the edge
// pressed along the doors: its height, and how fast the panel leans in above it.
const wings = {
  subaru: { square: 2.05, out: 0.078, from: 1.06, to: 1.8, base: 0.912, crease: 0.6, lean: 0.27, soft: 0.13 },
  lancia: { square: 2.5, out: 0.094, from: 1.1, to: 1.6, base: 0.893, crease: 0.67, lean: 0.3, soft: 0.07 },
  audi: { square: 2.7, out: 0.078, from: 1.13, to: 1.5, base: 0.912, crease: 0.66, lean: 0.26, soft: 0.025 },
  mitsubishi: { square: 2.4, out: 0.085, from: 1.06, to: 1.75, base: 0.912, crease: 0.62, lean: 0.27, soft: 0.09 },
  peugeot: { square: 2.9, out: 0.1, from: 1.1, to: 1.62, base: 0.885, crease: 0.64, lean: 0.29, soft: 0.04 },
};
// The plan: how far the ends sweep back towards the corners, as a wide bow and
// a tight one, and how far the flank turns in to meet them. Then the radius
// between the flank and the bonnet, and how far the wings rise over the wheels.
// `tail` is how much of the turn the rear end has.
const plans = {
  subaru: { bow: 0.075, turn: 0.185, power: 4, corner: 0.045, edge: 0.1, crest: 0.024, tail: 1, sweep: 0.034 },
  lancia: { bow: 0.065, turn: 0.13, power: 4, corner: 0.045, edge: 0.092, crest: 0.022, tail: 0.6 },
  audi: { bow: 0.06, turn: 0.15, power: 4.5, corner: 0.04, edge: 0.07, crest: 0.016, tail: 1 },
  mitsubishi: { bow: 0.07, turn: 0.17, power: 4, corner: 0.045, edge: 0.09, crest: 0.022, tail: 1, sweep: 0.03 },
  peugeot: { bow: 0.07, turn: 0.14, power: 4, corner: 0.05, edge: 0.085, crest: 0.018, tail: 0.6 },
};
// How far each end stands out at a height, from the ground up.
const ends = {
  subaru: [
    [[0.18, -0.05], [0.225, 0], [0.29, 0.045], [0.4, 0.066], [0.49, 0.06], [0.545, 0.034], [0.6, 0.014], [0.655, -0.004], [0.69, -0.024], [0.715, -0.05]],
    [[0.18, -0.03], [0.24, 0.012], [0.32, 0.055], [0.43, 0.066], [0.5, 0.06], [0.55, 0.02], [0.66, 0.004], [0.77, 0], [0.86, -0.012]],
  ],
  lancia: [
    [[0.18, -0.03], [0.225, 0.02], [0.3, 0.052], [0.42, 0.062], [0.5, 0.06], [0.532, 0.034], [0.555, 0.006], [0.655, -0.006], [0.72, -0.016], [0.757, -0.034]],
    [[0.18, -0.027], [0.24, 0.012], [0.32, 0.053], [0.43, 0.06], [0.493, 0.067], [0.516, 0.037], [0.555, -0.004], [0.66, -0.011], [0.77, 0]],
  ],
  audi: [
    [[0.18, -0.045], [0.225, 0.012], [0.3, 0.05], [0.4, 0.062], [0.47, 0.06], [0.495, 0.03], [0.51, 0.008], [0.6, -0.004], [0.635, -0.014], [0.662, -0.036]],
    [[0.18, -0.027], [0.24, 0.012], [0.32, 0.053], [0.43, 0.06], [0.493, 0.067], [0.516, 0.037], [0.555, -0.004], [0.66, -0.011], [0.77, 0]],
  ],
  mitsubishi: [
    [[0.18, -0.05], [0.225, 0], [0.29, 0.045], [0.4, 0.066], [0.49, 0.06], [0.545, 0.034], [0.6, 0.014], [0.655, -0.004], [0.69, -0.024], [0.715, -0.05]],
    [[0.18, -0.03], [0.24, 0.012], [0.32, 0.055], [0.43, 0.066], [0.5, 0.06], [0.55, 0.02], [0.66, 0.004], [0.77, 0], [0.86, -0.012]],
  ],
  peugeot: [
    [[0.18, -0.03], [0.225, 0.018], [0.3, 0.05], [0.41, 0.06], [0.48, 0.058], [0.508, 0.03], [0.53, 0.004], [0.62, -0.008], [0.675, -0.02], [0.7, -0.04]],
    [[0.18, -0.027], [0.24, 0.012], [0.32, 0.053], [0.43, 0.06], [0.493, 0.067], [0.516, 0.037], [0.555, -0.004], [0.66, -0.011], [0.77, 0]],
  ],
};
// Openings pressed into the nose: across, up and depth. All are mirrored.
const openings = {
  subaru: [[0, 0.24, 0.55, 0.676, 0.04], [0.268, 0.712, 0.545, 0.682, 0.034], [0, 0.37, 0.3, 0.452, 0.07], [0.478, 0.656, 0.318, 0.462, 0.05]],
  lancia: [[0.022, 0.305, 0.562, 0.722, 0.05], [0.315, 0.682, 0.556, 0.728, 0.04], [0, 0.36, 0.325, 0.47, 0.07], [0.462, 0.645, 0.34, 0.455, 0.035]],
  audi: [[0, 0.32, 0.516, 0.63, 0.04], [0.334, 0.742, 0.512, 0.634, 0.034], [0, 0.415, 0.305, 0.452, 0.07], [0.475, 0.68, 0.32, 0.44, 0.045]],
  mitsubishi: [[0, 0.25, 0.55, 0.672, 0.04], [0.278, 0.712, 0.545, 0.678, 0.034], [0, 0.4, 0.29, 0.46, 0.07], [0.5, 0.68, 0.3, 0.47, 0.05]],
  peugeot: [[0.02, 0.29, 0.535, 0.665, 0.045], [0.3, 0.655, 0.53, 0.67, 0.038], [0, 0.38, 0.31, 0.45, 0.07], [0.46, 0.635, 0.33, 0.445, 0.035]],
};
const rim = 0.007;

export function bodyShape(car) {
  const half = car.length / 2,
    axles = [car.frontZ, car.frontZ + car.wheelbase],
    wing = wings[car.id],
    arch = car.wheelRadius + 0.058,
    wells = openings[car.id],
    { bow, turn, power, corner, edge, crest, tail, sweep } = plans[car.id];
  // From each end to the wheel arch: there the plan has room to turn.
  const reach = axles.map((axle) => Math.max(0.39, half - Math.abs(axle) - arch));
  const nearEnd = (z) => clamp((Math.abs(z) - half) / reach[z < 0 ? 0 : 1] + 1, 0, 1);
  function section(z) {
    const distance = clamp((z + half) / car.length, 0, 1);
    const n = car.stations.findIndex((item) => item[0] >= distance);
    const a = car.stations[Math.max(0, n - 1)],
      b = car.stations[n];
    const u = a === b ? 0 : smoothstep(distance, a[0], b[0]) * 0.35 + 0.65 * (distance - a[0]) / (b[0] - a[0]);
    const rise = crest * Math.max(...axles.map((axle) => Math.exp(-(((z - axle) / 0.36) ** 2))));
    return [car.width * 0.5 * Math.min(wing.base, lerp(a[1], b[1], u)) - corner * (z < 0 ? 1 : tail) * nearEnd(z) ** 4, lerp(a[2], b[2], u) + rise, lerp(a[3], b[3], u) + rise * 0.4];
  }
  function lower(z) {
    const dx = Math.min(...axles.map((axle) => Math.abs(z - axle)));
    const sill = 0.184 + 0.012 * Math.pow(Math.abs(z / half), 4);
    if (dx > arch + 0.012) return sill;
    if (dx > arch) return lerp(car.wheelRadius, sill, (dx - arch) / 0.012);
    return car.wheelRadius + Math.sqrt(Math.max(0, arch * arch - dx * dx));
  }
  function relief(end, y) {
    const profile = ends[car.id][end < 0 ? 0 : 1];
    let i = 1;
    while (i < profile.length - 1 && profile[i][0] < y) i++;
    const a = profile[i - 1],
      b = profile[i];
    return lerp(a[1], b[1], smoothstep(y, a[0], b[0]));
  }
  const lips = [car.stations[0][2], car.stations.at(-1)[2]];
  function wrappedZ(z, p, y) {
    // The homologation length includes both bumper crowns. Above the lip the
    // bonnet and the wings follow it. A steeper blend would fold the corners.
    return z + Math.sign(z) * nearEnd(z) ** 1.2 * (-0.074 - bow * p * p - turn * (z < 0 ? 1 : tail) * p ** power + relief(z, Math.min(y, z < 0 ? lips[0] : lips[1])));
  }
  // The blister over the nearer wheel, from 0 to 1.
  function blister(z, y) {
    let most = 0;
    for (const axle of axles) {
      const dz = Math.abs(z - axle) / arch, dy = Math.max(0, y - car.wheelRadius) / arch;
      const d = Math.pow(dz ** wing.square + dy ** wing.square, 1 / wing.square);
      most = Math.max(most, 1 - smoothstep(d, wing.from, wing.to));
    }
    return most;
  }
  function side(sign, z, y, offset = 0) {
    const [w, shoulder] = section(z);
    // Above the pressed edge the panel leans in; the sill tucks under.
    const above = y - wing.crease;
    const lean = wing.lean * (above > 0 ? Math.sqrt(above * above + wing.soft * wing.soft) - wing.soft : 0) + 0.17 * Math.max(0, -above) ** 2;
    const tuck = 0.055 * Math.max(0, 1 - (y - 0.18) / 0.17) ** 2;
    // The top rolls over to half a right angle, where the bonnet takes on.
    const roll = Math.max(0, y - shoulder + edge * Math.SQRT1_2);
    const rounded = edge - Math.sqrt(Math.max(0, edge * edge - roll * roll));
    const swell = wing.out * blister(z, y);
    return v(sign * (w - lean - tuck - rounded + swell + offset), y, wrappedZ(z, 1, y));
  }
  function skin(sign, u, t) {
    const z = lerp(-half, half, u),
      lowerY = lower(z);
    return side(sign, z, lerp(lowerY, section(z)[1], t));
  }
  // Half the width of the upper surfaces, where they meet the flank.
  const shelf = (z) => side(1, z, section(z)[1]).x;
  // The ends curve back towards the corners, by how far out a point lies there.
  const corners = [shelf(-half), shelf(half)];
  const outward = (x, z) => Math.min(1, Math.abs(x) / corners[z < 0 ? 0 : 1]);
  function crown(x, z) {
    const [, shoulder, height] = section(z);
    const w = shelf(z), relative = Math.min(1, Math.abs(x) / w);
    const inside = Math.min(edge * Math.SQRT1_2, w - Math.min(w, Math.abs(x)));
    const arc = Math.sqrt(edge * edge - (edge * Math.SQRT1_2 - inside) ** 2) - edge * Math.SQRT1_2;
    const y = shoulder + arc + (height - shoulder) * (1 - relative ** 2.6);
    return v(x, y, wrappedZ(z, relative, y));
  }
  function well(x, y) {
    let depth = 0;
    for (const [x0, x1, y0, y1, d] of wells) {
      const inside = Math.min(x0 ? Math.abs(x) - x0 : 1, x1 - Math.abs(x), y - y0, y1 - y);
      depth = Math.max(depth, d * clamp(inside / rim, 0, 1));
    }
    return depth;
  }
  // `flush` ignores the openings, for what spans them.
  function face(end, x, y, lift = 0, flush = false) {
    const z = end * half;
    // Lamps taper towards the corners where the skin between two heights rises.
    const swept = end < 0 && sweep ? sweep * (x / 0.7) ** 2 * smoothstep(y, 0.47, 0.545) * (1 - smoothstep(y, 0.56, lips[0])) : 0;
    return v(x, y + swept, wrappedZ(z, outward(x, z), y) + end * (lift - (end < 0 && !flush ? well(x, y) : 0)) + (end > 0 ? tailPressing(car, x, y) : 0));
  }
  // Where a grid over the nose needs its lines to keep the openings crisp.
  function noseGrid() {
    const xs = new Set([0]), ys = new Set();
    for (const [x0, x1, y0, y1] of wells) {
      for (const x of [x0, x1]) if (x) for (const s of [-1, 1]) for (const d of [0, x === x0 ? rim : -rim]) xs.add(s * (x + d));
      for (const y of [y0, y0 + rim, y1 - rim, y1]) ys.add(y);
    }
    return [xs, ys];
  }
  // Stations along the flank, close together where the arches turn.
  function flankStations() {
    const list = [];
    for (let i = 0; i <= 130; i++) list.push(lerp(-half, half, i / 130));
    for (const axle of axles) {
      for (let a = 0; a <= 28; a++) list.push(axle + arch * Math.cos((a * Math.PI) / 28));
      for (const s of [-1, 1]) for (const d of [0.012, 0.03]) list.push(axle + s * (arch + d));
    }
    list.sort((a, b) => a - b);
    return list.filter((z, i) => !i || z - list[i - 1] > 0.003 || i === list.length - 1);
  }
  return { half, axles, arch, edge, crease: wing.crease, openings: wells, section, lower, side, skin, crown, shelf, face, noseGrid, flankStations };
}

// The cabin is a bowed box: each level is a rounded rectangle, drawn as a
// superellipse, that shrinks towards the roof and rolls over into it.
// Then the radius along the edge of the roof, how round the sides are, and how
// high the roof arches across and along the car.
const cabins = {
  subaru: { bows: [3.3, 7], cabinRoll: 0.105, barrel: 0.03, dome: 0.04, arch: 0.026 },
  lancia: { bows: [3.8, 8.4], cabinRoll: 0.092, barrel: 0.027, dome: 0.036, arch: 0.02 },
  audi: { bows: [4.1, 8.5], cabinRoll: 0.085, barrel: 0.024, dome: 0.034, arch: 0.02 },
  mitsubishi: { bows: [3.6, 7.6], cabinRoll: 0.1, barrel: 0.03, dome: 0.04, arch: 0.024 },
  peugeot: { bows: [3.7, 8.2], cabinRoll: 0.095, barrel: 0.028, dome: 0.036, arch: 0.02 },
};

export function greenhouse(car) {
  const [baseF, roofF, roofR, baseR] = car.cabin, { bows: [p, q], cabinRoll, barrel: bulge, dome: crowned, arch } = cabins[car.id];
  const cornerX = 0.5 ** (1 / p), cornerZ = 0.5 ** (1 / q);
  const bend = Math.PI / 4, skirt = 0.035;
  const arc = cabinRoll * bend, tall = roofF[1] - baseF[1] - cabinRoll * Math.SQRT1_2, total = skirt + tall + arc;
  // Height above the sill and how far the roll has come in, at t along the wall.
  function climb(t) {
    const s = t * total - skirt;
    if (s <= tall) return [s, 0];
    const a = (s - tall) / cabinRoll;
    return [tall + cabinRoll * Math.sin(a), cabinRoll * (1 - Math.cos(a))];
  }
  function level(t) {
    const [rise, inward] = climb(t), h = rise / (roofF[1] - baseF[1]);
    const barrel = bulge * Math.sin(Math.PI * clamp(h, 0, 1));
    const front = lerp(baseF[0], roofF[0], h), rear = lerp(baseR[0], roofR[0], h);
    const b = (rear - front) / 2 / 0.97 - inward;
    return {
      centre: (front + rear) / 2,
      b,
      a: (zn) => lerp(lerp(baseF[2], roofF[2], h), lerp(baseR[2], roofR[2], h), (zn + 1) / 2) / 0.965 + barrel - inward,
      y: (zn) => lerp(lerp(baseF[1], roofF[1], h), lerp(baseR[1], roofR[1], h), (zn + 1) / 2) + arch * clamp(h, 0, 1) ** 2 * (1 - zn * zn),
    };
  }
  // The side wall from the windscreen pillar to the rear one, t from the sill to the roof.
  const wall = (sign) => (u, t, lift = 0) => {
    const l = level(t), zn = lerp(-cornerZ, cornerZ, u);
    return v(sign * (l.a(zn) * (1 - Math.abs(zn) ** q) ** (1 / p) + lift), l.y(zn) + lift * 0.3, l.centre + l.b * zn);
  };
  const screen = (end) => (u, t, lift = 0) => {
    const l = level(t), xn = lerp(-cornerX, cornerX, u), zn = end * (1 - Math.abs(xn) ** p) ** (1 / q);
    return v(xn * l.a(zn), l.y(zn) + lift * 0.6, l.centre + l.b * zn + end * lift * 0.8);
  };
  const top = level(1);
  // `ahead` is 1 above the windows at both ends. They already lie so flat that
  // the roof takes on from them in one long arch, without the round edge.
  const dome = (k, ahead) => {
    const inside = Math.min((1 - k) * 0.6, cabinRoll * Math.SQRT1_2);
    const rolled = Math.sqrt(cabinRoll ** 2 - (cabinRoll * Math.SQRT1_2 - inside) ** 2) - cabinRoll * Math.SQRT1_2;
    return lerp(rolled, cabinRoll * (1 - Math.SQRT1_2) * (1 - k * k), smoothstep(ahead, 0.2, 0.9)) + crowned * (1 - k * k);
  };
  // The roof in rings: `angle` once around, k from the edge at 1 to the middle.
  function roofRing(angle, k) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const xn = Math.sign(c) * Math.abs(c) ** (2 / p), zn = Math.sign(s) * Math.abs(s) ** (2 / q);
    return v(xn * top.a(zn) * k, top.y(zn * k) + dome(k, s * s), top.centre + top.b * zn * k);
  }
  function roof(x, z, lift = 0) {
    const zn = (z - top.centre) / top.b, xn = x / top.a(zn);
    let lo = 0.01, hi = 1.05;
    for (let i = 0; i < 22; i++) {
      const k = (lo + hi) / 2;
      if (Math.abs(xn / k) ** p + Math.abs(zn / k) ** q > 1) lo = k;
      else hi = k;
    }
    return v(x, top.y(zn) + dome(Math.min(1, hi), Math.abs(zn / hi) ** q) + lift, z);
  }
  return { wall, screen, roof, roofRing, top, length: (baseR[0] - baseF[0] + roofR[0] - roofF[0]) / 2, width: baseF[2] * 2, tall: total };
}

// A closed outline in metres with round corners, from its corner points.
export function roundedOutline(corners, radius, spacing = 0.05) {
  const points = [], n = corners.length;
  const arcs = corners.map((c, i) => {
    const a = corners[(i + n - 1) % n], b = corners[(i + 1) % n];
    const p = new THREE.Vector2(...c), from = new THREE.Vector2(...a).sub(p), to = new THREE.Vector2(...b).sub(p);
    const angle = Math.abs(from.angleTo(to)), r = Array.isArray(radius) ? radius[i] : radius;
    const cut = Math.min(r / Math.tan(angle / 2), from.length() * 0.45, to.length() * 0.45);
    return { p, start: p.clone().addScaledVector(from.normalize(), cut), end: p.clone().addScaledVector(to.normalize(), cut) };
  });
  arcs.forEach(({ p, start, end }, i) => {
    // A quadratic through the corner is close enough to an arc.
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      points.push([0, 1].map((axis) => {
        const [a, c, b] = [start, p, end].map((q) => q.getComponent(axis));
        return a * (1 - t) ** 2 + 2 * c * t * (1 - t) + b * t * t;
      }));
    }
    const next = arcs[(i + 1) % n].start, steps = Math.ceil(end.distanceTo(next) / spacing);
    for (let k = 1; k < steps; k++) points.push([lerp(end.x, next.x, k / steps), lerp(end.y, next.y, k / steps)]);
  });
  return points;
}
