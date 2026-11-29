import { finishSteps } from '../world/construction.js';
import * as THREE from 'three';
import { Coachwork, v } from './mesh.js';
import { uvFor } from './livery.js';

const TAU = Math.PI * 2;
function revolved(batch, finish, color, profile, segments = 48) {
  const geometry = new THREE.LatheGeometry(
    profile.map(([x, r]) => new THREE.Vector2(r, x)),
    segments,
  );
  geometry.rotateZ(-Math.PI / 2);
  batch.put(geometry, finish, color);
}
const radial = (x, r, angle) => v(x, r * Math.cos(angle), r * Math.sin(angle));

export function makeWheels(car, materials, target) {
  return finishSteps(makeWheelSteps(car, materials, target));
}

export function* makeWheelSteps(car, materials, target) {
  const wheel = new Coachwork(materials, 'wheel');
  const r = car.wheelRadius,
    rim = r * (car.id === 'lancia' ? 0.595 : 0.635),
    face = 0.105;
  const alloy = car.id === 'subaru' ? '#bea05f' : car.id === 'lancia' ? '#efeee0' : '#dddccc';
  revolved(wheel, 'rubber', '#1e2022', [
    [-0.103, rim - 0.005],
    [-0.114, r * 0.78],
    [-0.111, r * 0.91],
    [-0.089, r * 0.984],
    [-0.065, r],
    [0.065, r],
    [0.089, r * 0.984],
    [0.107, r * 0.92],
    [0.113, r * 0.8],
    [0.11, rim - 0.003],
  ]);
  for (let i = 0; i < 72; i++) {
    if (i % 24 === 0) yield;
    const angle = (i * TAU) / 72;
    for (const side of [-1, 1]) {
      wheel.panel(
        'rubber',
        i % 3 === 0 ? '#313336' : '#292c2d',
        1,
        1,
        (u, t) =>
          radial(side * (0.046 + t * 0.055), r * (1.001 - t * t * 0.047), angle + 0.017 * u + t * 0.042),
        radial(0, 1, angle),
      );
    }
  }
  revolved(wheel, 'rubber', '#292a29', [
    [0.11, rim * 1.05],
    [0.112, rim * 1.13],
    [0.111, rim * 1.145],
  ]);
  wheel.panel(
    'decal',
    '#fff',
    72,
    4,
    (u, t) => radial(0.114 - 0.004 * t, r * (0.81 + 0.102 * t), u * TAU),
    v(1, 0, 0),
    (u, t) => uvFor('sidewall', u, t),
  );
  for (const fraction of [0.78, 0.929]) {
    revolved(wheel, 'rubber', '#37383a', [
      [0.112, r * fraction - 0.002],
      [0.113, r * fraction],
      [0.111, r * fraction + 0.003],
    ]);
  }
  revolved(wheel, 'metal', alloy, [
    [-0.088, rim * 0.94],
    [-0.08, rim],
    [face - 0.012, rim],
    [face, rim * 0.983],
    [face + 0.003, rim * 0.94],
    [face - 0.022, rim * 0.9],
    [face - 0.042, rim * 0.89],
  ]);
  revolved(wheel, 'rotor', '#737471', [
    [face - 0.054, 0],
    [face - 0.054, rim * 0.8],
    [face - 0.046, rim * 0.83],
    [face - 0.044, rim * 0.8],
    [face - 0.044, 0],
  ]);
  yield;
  if (car.id === 'lancia') {
    // Cast magnesium face with two rings of actual cooling apertures.
    // Each sector is triangulated around its hole, with a deep beveled return.
    const perforations = (lo, hi, count, sweep) => {
      const middle = (lo + hi) / 2,
        half = (hi - lo) / 2;
      for (let i = 0; i < count; i++) {
        const angle = ((i + sweep) * TAU) / count;
        const sample = (u, t) => {
          const a = u * TAU,
            ca = Math.cos(a),
            sa = Math.sin(a),
            bound = 1 / Math.max(Math.abs(ca), Math.abs(sa));
          const innerR = 0.59 * ca,
            innerA = 0.62 * sa,
            between = Math.min(1, t * 1.18);
          const radius = middle + half * (ca * bound * (1 - between) + innerR * between);
          const azimuth = angle + (Math.PI / count) * (sa * bound * (1 - between) + innerA * between);
          const dish = 0.023 * ((radius - rim * 0.3) / (rim * 0.67)) ** 2;
          const depth = face + 0.011 - dish - (t > 0.849 ? (0.022 * (t - 0.849)) / 0.151 : 0);
          return radial(depth, radius, azimuth);
        };
        wheel.panel('metal', alloy, 16, 3, sample, v(1, 0, 0));
      }
    };
    perforations(rim * 0.28, rim * 0.57, 11, 0);
    yield;
    perforations(rim * 0.57, rim * 0.94, 18, 0.5);
  } else {
    const spokes = car.id === 'subaru' ? 6 : 10;
    const spoke = (a0, a1, r0, r1, w0, w1) => {
      const point = (u, t, deep = 0) => {
        const radius = r0 + (r1 - r0) * t,
          angle = a0 + (a1 - a0) * t + ((u - 0.5) * (w0 + (w1 - w0) * t)) / radius;
        const across = Math.abs(u * 2 - 1);
        return radial(face + 0.012 - 0.023 * t * t + 0.005 * (1 - across * across) - deep, radius, angle);
      };
      wheel.panel('metal', alloy, 4, 5, (u, t) => point(u, t), v(1, 0, 0));
      for (const u of [0, 1]) {
        wheel.panel(
          'metal',
          alloy,
          2,
          4,
          (h, t) => point(u, t, h * 0.027),
          radial(0.1, 1, a0 + ((u ? 1 : -1) * Math.PI) / 2),
        );
      }
    };
    for (let i = 0; i < spokes; i++) {
      const a = (i * TAU) / spokes;
      if (car.id === 'subaru') {
        spoke(a, a + 0.018, rim * 0.24, rim * 0.57, 0.043, 0.032);
        for (const branch of [-1, 1]) spoke(a + 0.018, a + branch * 0.168, rim * 0.5, rim * 0.936, 0.024, 0.02);
      } else spoke(a, a + 0.087, rim * 0.26, rim * 0.943, 0.04, 0.027);
    }
  }
  revolved(
    wheel,
    'metal',
    alloy,
    [
      [face - 0.023, 0],
      [face - 0.023, 0.057],
      [face + 0.006, 0.065],
      [face + 0.015, 0.048],
      [face + 0.015, 0],
    ],
    32,
  );
  for (let i = 0; i < 5; i++) {
    const a = (i * TAU) / 5;
    wheel.rod('metal', '#55575a', radial(face + 0.012, 0.044, a), radial(face + 0.023, 0.044, a), 0.007, 6);
  }
  wheel.rod('metal', '#37383a', v(face + 0.014, 0, 0), v(face + 0.023, 0, 0), 0.019, 20);

  yield;
  const valve = radial(face + 0.013, rim * 0.88, 0.37);
  wheel.rod('rubber', '#252629', valve, valve.clone().add(v(0.013, 0.007, 0)), 0.0045, 8);
  const prototype = wheel.finish(new THREE.Group());
  const result = [];
  for (const side of [-1, 1]) {
    for (const front of [true, false]) {
      const z = car.frontZ + (front ? 0 : car.wheelbase);
      const pivot = new THREE.Group();
      pivot.position.set((side * car.track) / 2, r, z);
      pivot.name = (front ? 'Front' : 'Rear') + (side < 0 ? ' left' : ' right') + ' wheel carrier';
      const disc = prototype.clone();
      disc.scale.x = side;
      pivot.add(disc);

      const caliper = new Coachwork(materials);
      caliper.box(
        'metal',
        car.id === 'subaru' ? '#a83b30' : '#555651',
        v(side * 0.052, -0.003, rim * 0.73),
        [0.039, 0.091, 0.035],
        [0.12, 0, 0],
      );
      caliper.finish(pivot);
      target.add(pivot);
      result.push({ pivot, disc, front, side, contact: (front ? 0 : 2) + (side < 0 ? 0 : 1) });
    }
  }
  return result;
}
