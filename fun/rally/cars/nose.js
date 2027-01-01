import * as THREE from 'three';
import { v } from './mesh.js';
import { uvFor } from './livery.js';

const forward = v(0, 0, -1);
const mix = (a, b, t) => a + (b - a) * t;

export function frontDetails(car, b, s) {
  const delta = car.id === 'lancia',
    audi = car.id === 'audi';
  // On the panel, down in its openings, or level with it across an opening.
  const skin = (x, y, d = 0) => s.face(-1, x, y, d);
  const flush = (x, y, d = 0) => s.face(-1, x, y, d, true);
  const grid = (length, step, least) => Math.max(least, Math.ceil(Math.abs(length) / step));
  function rect(mat, color, x0, x1, y0, y1, d = 0.004, place = skin, zone) {
    b.panel(
      mat, color, grid(x1 - x0, 0.04, 2), grid(y1 - y0, 0.03, 1),
      (u, t) => place(mix(x0, x1, u), mix(y0, y1, t), d),
      forward,
      zone ? (u, t) => uvFor(zone, u, t) : undefined,
    );
  }
  // A bar with a top and a bottom of its own.
  function bar(mat, color, x0, x1, y0, y1, d, deep = 0.012) {
    rect(mat, color, x0, x1, y0, y1, d, flush);
    for (const [y, up] of [[y0, -1], [y1, 1]])
      b.panel(mat, color, grid(x1 - x0, 0.06, 2), 1, (u, t) => flush(mix(x0, x1, u), y, d - deep * t), v(0, up, 0));
  }
  function line(mat, color, points, d, r = 0.004) {
    for (let i = 1; i < points.length; i++) {
      const [a, e] = [points[i - 1], points[i]], steps = grid(Math.hypot(a[0] - e[0], a[1] - e[1]), 0.054, 1);
      let last = flush(...a, d);
      for (let j = 1; j <= steps; j++) {
        const next = flush(mix(a[0], e[0], j / steps), mix(a[1], e[1], j / steps), d);
        b.rod(mat, color, last, next, r, 6);
        last = next;
      }
    }
  }
  const frame = (mat, color, x0, x1, y0, y1, d, r) => line(mat, color, [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], d, r);
  const mirrored = (side, lo, hi) => (side < 0 ? [-hi, -lo] : [lo, hi]);

  // A bright bowl with a bulb in it, behind clear glass.
  function roundLamp(cx, cy, r, { tint = '#e6e9e6', glow = '#f4f0e2', deep = 0.024, bezel = '#c9cecc', bulb = 0.17 } = {}) {
    const ring = (mat, color, rows, shape) =>
      b.panel(mat, color, 36, rows, (u, t) => {
        const [radius, d] = shape(t), a = u * Math.PI * 2;
        return flush(cx + radius * Math.cos(a), cy + radius * Math.sin(a), d);
      }, forward, (u, t) => {
        const a = u * Math.PI * 2, q = 0.49 * (1 - t);
        return uvFor('optic', 0.5 + q * Math.cos(a), 0.5 + q * Math.sin(a));
      });
    ring('metal', bezel, 5, (t) => [r + 0.011 - 0.014 * t, -0.004 + 0.011 * Math.sin(Math.PI * t)]);
    ring('headlamp', tint, 8, (t) => [r * (1 - 0.8 * t), -0.008 - deep * (1 - (1 - 0.8 * t) ** 2)]);
    ring('headlamp', glow, 4, (t) => [r * bulb * (1 - t), -0.012 - deep * (0.96 - 0.4 * t * t)]);
    ring('glass', '#dfe6e6', 6, (t) => [r * (1 - t), 0.002 + 0.011 * (1 - (1 - t) ** 2)]);
  }
  // One unit with a main and a dipped bowl under a common cover.
  function wideLamp(x0, x1, y0, y1, bowls) {
    const depth = (x, y) => {
      let most = 0;
      for (const [cx, r] of bowls) most = Math.max(most, 1 - ((x - cx) / r) ** 2 - ((y - (y0 + y1) / 2) / (0.62 * (y1 - y0))) ** 2);
      return -0.005 - 0.024 * Math.sqrt(Math.max(0, most));
    };
    const at = (u, t) => [mix(x0, x1, u), mix(y0, y1, t)];
    b.panel('headlamp', '#dde1df', 30, 12, (u, t) => flush(...at(u, t), depth(...at(u, t))), forward);
    for (const [cx, r] of bowls)
      b.panel('headlamp', '#f4f0e2', 24, 4, (u, t) => {
        const a = u * Math.PI * 2, q = r * 0.2 * (1 - t);
        return flush(cx + q * Math.cos(a), (y0 + y1) / 2 + q * Math.sin(a), -0.0265 + 0.012 * t * t);
      }, forward, (u, t) => uvFor('optic', 0.5 + 0.4 * (1 - t) * Math.cos(u * 6.283), 0.5 + 0.4 * (1 - t) * Math.sin(u * 6.283)));
    // The cover is fluted, to spread the beam.
    const flutes = Math.round((x1 - x0) / 0.019);
    b.panel('glass', '#dfe6e6', flutes * 3, 5, (u, t) => flush(...at(u, t), 0.002 + 0.006 * Math.sin(Math.PI * t) + 0.0016 * Math.abs(Math.sin(Math.PI * flutes * u))), forward);
  }

  const [centre, lamps, intake, fogs] = s.openings;
  const floor = 0.0015, black = '#101315';
  for (const [x0, x1, y0, y1] of s.openings)
    for (const side of x0 ? [-1, 1] : [0]) {
      const [a, e] = side ? mirrored(side, x0, x1) : [-x1, x1];
      rect('trim', black, a + 0.004, e - 0.004, y0 + 0.004, y1 - 0.004, floor);
      frame('trim', '#1a1d1f', a, e, y0, y1, 0.0002, y1 < 0.5 ? 0.0055 : 0.003);
    }

  // The grille: bars that stand in the opening, and the badge.
  const [gx0, gx1, gy0, gy1] = centre;
  for (const side of gx0 ? [-1, 1] : [0]) {
    const [a, e] = side ? mirrored(side, gx0, gx1) : [-gx1, gx1], bars = delta ? 7 : audi ? 5 : 3;
    for (let i = 1; i <= bars; i++) {
      const y = mix(gy0, gy1, i / (bars + 1));
      bar('trim', '#2b3033', a + 0.006, e - 0.006, y - 0.0028, y + 0.0028, -0.006);
    }
    if (delta) {
      frame('metal', '#c8c6ba', a + 0.007, e - 0.007, gy0 + 0.007, gy1 - 0.007, 0.004, 0.0052);
      frame('paint', '#b3262a', a + 0.016, e - 0.016, gy0 + 0.016, gy1 - 0.016, 0.001, 0.003);
    } else frame('metal', audi ? '#54595a' : '#a9afae', a + 0.005, e - 0.005, gy0 + 0.005, gy1 - 0.005, 0.002, 0.0038);
  }
  const middle = (gy0 + gy1) / 2;
  if (delta) {
    const top = gy1 - 0.004, shield = [[-0.027, top], [0.027, top], [0.023, top - 0.05], [0, top - 0.074], [-0.023, top - 0.05]];
    line('metal', '#d6d5c7', [...shield, shield[0]], 0.008, 0.0042);
    const heart = flush(0, top - 0.032, 0.009);
    for (let i = 0; i < 5; i++) {
      const a = shield[i], e = shield[(i + 1) % 5];
      b.panel('lens', '#1f3f66', 3, 2, (u, t) => heart.clone().lerp(flush(mix(a[0], e[0], u), mix(a[1], e[1], u), 0.007), t), forward);
    }
    line('metal', '#c8c6ba', [[0, gy0 + 0.004], [0, top - 0.076]], 0.002, 0.012);
  } else if (audi) {
    for (let i = 0; i < 4; i++) {
      const ring = new THREE.TorusGeometry(0.03, 0.0046, 8, 28), p = flush((i - 1.5) * 0.043, middle, 0.006);
      ring.translate(p.x, p.y, p.z);
      b.put(ring, 'metal', '#e2e1d3');
    }
  } else if (car.id === 'peugeot' || car.id === 'mitsubishi') {
    // A chrome shield for the lion, a red badge for the diamonds.
    bar('paint', car.color, -gx1 + 0.008, gx1 - 0.008, middle - 0.011, middle + 0.011, 0.001, 0.02);
    const p = flush(0, middle, 0.006), badge = new THREE.SphereGeometry(1, 20, 10);
    badge.scale(0.024, 0.03, 0.006);
    badge.translate(p.x, p.y, p.z);
    b.put(badge, ...(car.id === 'peugeot' ? ['metal', '#dcdcd0'] : ['lens', '#b3201d']));
  } else {
    bar('paint', car.color, -gx1 + 0.008, gx1 - 0.008, middle - 0.011, middle + 0.011, 0.001, 0.02);
    const p = flush(0, middle, 0.006), badge = new THREE.SphereGeometry(1, 24, 12);
    badge.scale(0.05, 0.026, 0.007);
    badge.translate(p.x, p.y, p.z);
    b.put(badge, 'lens', '#1d3f73');
    for (const [x, y, r] of [[-0.02, 0.005, 0.0052], [0.003, 0.009, 0.0034], [0.014, -0.006, 0.0034], [0.028, 0.002, 0.0032], [-0.004, -0.01, 0.0032]]) {
      const q = p.clone().add(v(x, y, -0.0062));
      b.rod('metal', '#dfe3e0', q, q.clone().add(v(0, 0, -0.0015)), r, 8);
    }
  }

  for (const side of [-1, 1]) {
    const [, , low, high] = lamps, outer = lamps[1];
    if (delta) {
      roundLamp(side * 0.406, (low + high) / 2, 0.07);
      roundLamp(side * 0.585, (low + high) / 2, 0.08);
    } else {
      const amber = outer - (audi ? 0.075 : 0.068), start = lamps[0] + 0.007;
      const [a, e] = mirrored(side, start, amber - 0.004);
      const long = amber - start;
      wideLamp(a, e, low + 0.007, high - 0.007, [[side * (start + long * 0.27), long * 0.27], [side * (start + long * 0.74), long * 0.27]]);
      rect('lens', '#d9711c', ...mirrored(side, amber, outer - 0.006), low + 0.007, high - 0.007, 0.002, flush);
      // It carries on around the corner.
      const corner = s.side(1, -s.half, (low + high) / 2).x - 0.004, seat = (t) => flush(corner, mix(low + 0.007, high - 0.007, t)).y;
      rect('lens', '#d9711c', ...mirrored(side, outer - 0.008, corner), low + 0.007, high - 0.007, 0.002, flush);
      b.panel('lens', '#d9711c', 6, 4, (u, t) => s.side(side, mix(-s.half, -s.half + 0.2 * (1 - 0.6 * Math.abs(2 * t - 1) ** 2.5), u), seat(t), 0.007), v(side, 0, 0));
      line('trim', '#15181a', [[side * (amber - 0.002), low + 0.004], [side * (amber - 0.002), high - 0.004]], 0.001, 0.003);
    }
  }

  // The cooler behind the lower intake, with a wire mesh against the stones.
  const [, ix, iy0, iy1] = intake;
  b.panel('metal', '#6d7475', 24, 1, (u, t) => skin(mix(-ix + 0.012, ix - 0.012, u), mix(iy0 + 0.016, iy1 - 0.016, t), 0.012), forward);
  for (let i = 1; i < 9; i++) {
    const y = mix(iy0 + 0.012, iy1 - 0.012, i / 9);
    rect('trim', '#1b1e20', -ix + 0.012, ix - 0.012, y - 0.0035, y + 0.0035, 0.0145);
  }
  for (let i = 1; i < 26; i++) {
    const x = mix(-ix, ix, i / 26);
    line('trim', '#23282a', [[x, iy0 + 0.004], [x, iy1 - 0.004]], -0.014, 0.0011);
  }
  bar('trim', '#24282a', -ix + 0.004, ix - 0.004, (iy0 + iy1) / 2 - 0.006, (iy0 + iy1) / 2 + 0.006, -0.006);
  for (const side of [-1, 1]) {
    const [x0, x1, y0, y1] = fogs, y = (y0 + y1) / 2;
    if (audi)
      for (let j = 0; j < 4; j++) bar('trim', '#2f3437', ...mirrored(side, x0 + 0.008, x1 - 0.008), y0 + 0.018 + j * 0.026, y0 + 0.025 + j * 0.026, -0.008);
    else if (delta) {
      const [a, e] = mirrored(side, x0 + 0.014, x1 - 0.014);
      wideLamp(a, e, y0 + 0.014, y1 - 0.014, [[(a + e) / 2, 0.085]]);
    } else roundLamp(side * (x0 + x1) / 2, y, 0.066, { tint: '#e2dccb', deep: 0.034, bezel: '#4a5052' });
  }

  // The guard under the engine, the towing eye and the chin.
  b.panel('metal', '#7f8584', 8, 6, (u, t) => {
    const p = flush(mix(-0.46, 0.46, u) * (1 - 0.12 * t), 0.2, -0.05);
    return p.add(v(0, 0.004 - 0.052 * Math.min(1, t * 2.2), 0.62 * t));
  }, v(0, -1, -0.6));
  const wide = s.shelf(-s.half) - 0.06;
  b.panel('trim', '#191c1e', 34, 3, (u, t) => skin(mix(-wide, wide, u), 0.224 - 0.03 * t, 0.004 + 0.017 * Math.sin(Math.PI * 0.5 * t)), v(0, 0.3, -1));
  const eye = flush(audi ? -0.47 : -0.44, 0.262, 0.004), loop = [];
  for (let i = 0; i <= 10; i++) loop.push(eye.clone().add(v(0.02 * Math.cos((i * Math.PI) / 5), 0.024 * Math.sin((i * Math.PI) / 5) - 0.012, -0.012 - 0.006 * Math.sin((i * Math.PI) / 10))));
  for (let i = 1; i < loop.length; i++) b.rod('paint', '#c4231d', loop[i - 1], loop[i], 0.0058, 8);
}
