import * as THREE from 'three';
import { v } from './mesh.js';
import { uvFor } from './livery.js';

const forward = v(0, 0, -1);
const mix = (a, b, t) => a + (b - a) * t;

export function frontDetails(car, b, s) {
  const delta = car.id === 'lancia',
    audi = car.id === 'audi';
  const edge = s.section(-s.half)[0] - 0.039;
  const skin = (x, y, d = 0) => s.face(-1, x, y, d);
  function rect(mat, color, x0, x1, y0, y1, d = 0.004, prism = false, r = 0.006) {
    b.panel(
      mat,
      color,
      Math.max(3, Math.ceil((x1 - x0) / 0.039)),
      Math.max(2, Math.ceil((y1 - y0) / 0.028)),
      (u, t) => {
        const corner = r * (1 - Math.pow(Math.sin(Math.PI * t), 0.3));
        return skin(mix(x0 + corner, x1 - corner, u), mix(y0, y1, t), d);
      },
      forward,
      prism ? (u, t) => uvFor('optic', u, t) : undefined,
    );
  }
  function line(mat, color, coords, r = 0.004) {
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1],
        e = coords[i],
        steps = Math.max(1, Math.ceil((Math.abs(a[0] - e[0]) + Math.abs(a[1] - e[1])) / 0.054));
      let prev = skin(...a);
      for (let j = 1; j <= steps; j++) {
        const p = skin(...a.map((value, idx) => mix(value, e[idx], j / steps)));
        b.rod(mat, color, prev, p, r, 6);
        prev = p;
      }
    }
  }
  function surround(x0, x1, y0, y1, color, depth = 0.014) {
    for (const [outer, inner] of [
      [
        [x0, y0],
        [x1, y0],
      ],
      [
        [x1, y0],
        [x1, y1],
      ],
      [
        [x1, y1],
        [x0, y1],
      ],
      [
        [x0, y1],
        [x0, y0],
      ],
    ]) {
      line(
        'trim',
        color,
        [
          [...outer, depth],
          [...inner, depth],
        ],
        0.01,
      );
    }
  }
  function mesh(x0, x1, y0, y1, pitch = 0.023) {
    b.panel(
      'decal',
      '#fff',
      14,
      4,
      (u, t) => skin(mix(x0, x1, u), mix(y0, y1, t), 0.005),
      forward,
      (u, t) => uvFor('grille', u, t),
    );
    for (let x = x0 + 0.025; x < x1 - 0.003; x += pitch * 3.4)
      rect('trim', '#353c3e', x, x + 0.005, y0 + 0.005, y1 - 0.005, 0.009);
    const mid = (y0 + y1) * 0.5;
    rect('metal', '#4c5558', x0 + 0.004, x1 - 0.004, mid, mid + 0.006, 0.01);
  }
  function roundLamp(cx, cy, r, amber = false) {
    const point = (u, t, radius, z) => {
      const a = u * Math.PI * 2;
      return skin(cx + radius * t * Math.cos(a), cy + radius * t * Math.sin(a), z);
    };
    for (const [mat, col, radius, depth] of [
      ['trim', '#1e2326', r + 0.012, 0.013],
      ['metal', '#808a8b', r + 0.007, 0.017],
      ['metal', '#c2c6c2', r, 0.021],
    ])
      b.panel(mat, col, 28, 2, (u, t) => point(u, t, radius, depth), forward);
    b.panel(
      amber ? 'optic' : 'headlamp',
      amber ? '#ebcc87' : '#e1e5df',
      32,
      7,
      (u, t) => point(u, t, r * 0.96, 0.021 + 0.014 * (1 - t * t)),
      forward,
      (u, t) =>
        uvFor('optic', 0.5 + 0.49 * t * Math.cos(u * Math.PI * 2), 0.5 + 0.49 * t * Math.sin(u * Math.PI * 2)),
    );
    const center = skin(cx, cy, 0.037);
    b.rod('lens', '#bbc0ba', center, center.clone().add(v(0, 0, -0.002)), r * 0.086, 12);
  }
  const low = delta ? 0.553 : audi ? 0.504 : 0.514,
    high = delta ? 0.747 : audi ? 0.647 : 0.695;
  for (const side of [-1, 1]) {
    const x = (lo, hi) => (side < 0 ? [-hi, -lo] : [lo, hi]);
    if (delta) {
      const housing = x(0.337, edge);
      rect('trim', '#262b2c', ...housing, low, high, 0.008, false, 0.014);
      surround(...housing, low + 0.006, high - 0.004, '#555956', 0.012);
      roundLamp(side * 0.443, 0.651, 0.079);
      roundLamp(side * 0.655, 0.65, 0.091);
    } else {
      const start = audi ? 0.359 : 0.286,
        amber = edge - 0.071,
        housing = x(start, edge);
      rect('trim', '#272d2e', ...housing, low, high, 0.01, false, 0.012);
      rect('headlamp', '#c8cfc9', ...x(start + 0.013, amber - 0.006), low + 0.012, high - 0.012, 0.017, true);
      rect('optic', '#e9a544', ...x(amber, edge - 0.01), low + 0.018, high - 0.015, 0.018, true);
      line(
        'metal',
        '#a0a9aa',
        [
          [housing[0], high, 0.015],
          [housing[1], high, 0.015],
        ],
        0.0045,
      );
      const px = side * (start + 0.083),
        py = (low + high) * 0.5;
      b.panel(
        'headlamp',
        '#cfd7d3',
        19,
        4,
        (u, t) => {
          const a = u * 2 * Math.PI;
          return skin(px + Math.cos(a) * 0.072 * t, py + Math.sin(a) * 0.054 * t, 0.018 + 0.008 * (1 - t * t));
        },
        forward,
        (u, t) =>
          uvFor('optic', 0.5 + t * 0.5 * Math.cos(u * Math.PI * 2), 0.5 + t * 0.5 * Math.sin(u * Math.PI * 2)),
      );
    }
  }
  if (delta) {
    for (const side of [-1, 1]) {
      const x0 = side < 0 ? -0.334 : 0.024,
        x1 = side < 0 ? -0.024 : 0.334;
      mesh(x0, x1, low + 0.012, high - 0.012);
      surround(x0, x1, low + 0.012, high - 0.012, '#a09b88', 0.015);
      line(
        'paint',
        '#b63f3c',
        [
          [x0 + 0.008, high - 0.019, 0.017],
          [x1 - 0.008, high - 0.019, 0.017],
        ],
        0.004,
      );
    }
    const emblem = [
      [-0.031, high - 0.011],
      [0.031, high - 0.011],
      [0.024, high - 0.061],
      [0, high - 0.081],
      [-0.024, high - 0.061],
    ];
    const center = skin(0, high - 0.043, 0.02);
    for (let i = 0; i < emblem.length; i++) {
      const a = emblem[i],
        e = emblem[(i + 1) % emblem.length];
      line(
        'metal',
        '#d6d5c7',
        [
          [...a, 0.021],
          [...e, 0.021],
        ],
        0.005,
      );
      b.panel(
        'lens',
        '#24415c',
        3,
        2,
        (u, t) => center.clone().lerp(skin(mix(a[0], e[0], u), mix(a[1], e[1], u), 0.021), t),
        forward,
      );
    }
  } else {
    const w = audi ? 0.344 : 0.273;
    mesh(-w, w, low + 0.008, high + 0.002, 0.024);
    surround(-w, w, low + 0.008, high + 0.002, '#4a4d4b');
    if (audi) {
      for (let i = 0; i < 4; i++) {
        const ring = new THREE.TorusGeometry(0.029, 0.0043, 7, 24);
        const pos = skin((i - 1.5) * 0.042, (low + high) / 2, 0.021);
        ring.translate(pos.x, pos.y, pos.z);
        b.put(ring, 'metal', '#e2e1d3');
      }
    } else {
      const p = skin(0, (low + high) / 2, 0.022),
        badge = new THREE.SphereGeometry(1, 20, 10);
      badge.scale(0.055, 0.024, 0.006);
      badge.translate(p.x, p.y, p.z);
      b.put(badge, 'lens', '#274465');
      for (const [x, y, r] of [
        [-0.019, 0.004, 0.006],
        [0.003, 0.009, 0.0037],
        [0.014, -0.006, 0.0038],
        [0.029, 0.002, 0.0034],
      ]) {
        const q = p.clone().add(v(x, y, -0.008));
        b.rod('metal', '#c0c7c3', q, q.clone().add(v(0, 0, -0.0015)), r, 5);
      }
    }
  }
  const w = delta ? 0.376 : audi ? 0.432 : 0.392,
    by = delta ? 0.328 : 0.312,
    ty = delta ? 0.475 : 0.46;
  mesh(-w, w, by, ty, 0.026);
  surround(-w, w, by, ty, '#595b57');
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -0.718 : 0.493,
      x1 = side < 0 ? -0.493 : 0.718;
    rect('trim', '#242a2c', x0, x1, by + 0.008, ty - 0.01, 0.008, false, 0.02);
    if (delta) rect('optic', '#d1d6c9', x0 + 0.024, x1 - 0.024, by + 0.029, ty - 0.034, 0.015, true, 0.017);
    else if (!audi) roundLamp(side * 0.608, 0.387, 0.067, true);
    else
      for (let j = 0; j < 3; j++)
        rect('metal', '#596063', x0 + 0.013, x1 - 0.013, by + 0.02 + j * 0.038, by + 0.027 + j * 0.038, 0.014);
  }
  if (delta) {
    for (let j = 0; j < 3; j++)
      rect('trim', '#303738', -0.487, 0.487, 0.235 + j * 0.021, 0.246 + j * 0.021, 0.01);
    for (const x of [-0.31, 0, 0.31]) rect('paint', car.color, x - 0.012, x + 0.012, 0.224, 0.299, 0.013);
  }
}
