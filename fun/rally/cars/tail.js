// Panel stampings, period optics and aerodynamic equipment sculpted in metres.
import { v } from './mesh.js';
import { uvFor } from './livery.js';

const mix = (a, b, t) => a + (b - a) * t;
const sat = (t) => Math.max(0, Math.min(1, t));
const smooth = (t) => {
  t = sat(t);
  return t * t * (3 - 2 * t);
};
const rear = v(0, 0, 1),
  up = v(0, 1, 0);

// The well of the number plate: the height of its middle, and half its size.
const plateWell = {
  subaru: [0.616, 0.301, 0.094],
  lancia: [0.671, 0.318, 0.094],
  audi: [0.654, 0.301, 0.094],
  peugeot: [0.655, 0.312, 0.094],
  mitsubishi: [0.62, 0.301, 0.094],
};
// Where a grid over the tail needs its lines to follow the edges of the well.
export function tailGrid(car) {
  const [centerY, wide, high] = plateWell[car.id], xs = new Set([0]), ys = new Set();
  for (const k of [0, 0.2, 0.4, 0.6, 0.8, 1])
    for (const s of [-1, 1]) {
      xs.add(s * (wide - 0.053 * k));
      ys.add(centerY + s * (high - 0.025 * k));
    }
  return [xs, ys];
}
export function tailPressing(car, x, y) {
  const delta = car.id === 'lancia',
    audi = car.id === 'audi';
  const [centerY, wide, high] = plateWell[car.id];
  const well = smooth((wide - Math.abs(x)) / 0.053) * smooth((high - Math.abs(y - centerY)) / 0.025);
  const shoulder = smooth((y - 0.495) / 0.042) * smooth((0.865 - y) / 0.049);
  return (delta ? -0.078 : audi ? -0.051 : -0.064) * well + shoulder * 0.013 * (1 - (Math.abs(x) / 0.86) ** 2);
}

function contour(batch, finish, color, pts, r = 0.006) {
  for (let i = 1; i < pts.length; i++) batch.rod(finish, color, pts[i - 1], pts[i], r, 6);
}

export function rearDetails(car, b, s) {
  const delta = car.id === 'lancia',
    audi = car.id === 'audi',
    width = s.section(s.half)[0];
  const cy = plateWell[car.id][0];
  const skin = (x, y, push = 0) => s.face(1, x, y, push);
  function rect(mat, color, x0, x1, y0, y1, push = 0.004, zone, round = 0, fine = 1) {
    const p = (u, t) => {
      const bend = 1 - Math.pow(Math.sin(Math.PI * t), 0.32);
      const x = mix(x0 + round * bend, x1 - round * bend, u),
        y = mix(y0, y1, t);
      return skin(x, y, push);
    };
    b.panel(
      mat,
      color,
      Math.max(4, Math.ceil(((x1 - x0) / 0.027) * fine)),
      Math.max(3, Math.ceil(((y1 - y0) / 0.018) * fine)),
      p,
      rear,
      zone ? (u, t) => uvFor(zone, u, t) : undefined,
    );
  }
  // Stamped surround, plate mountings and the undercut over the number-plate lamps.
  rect('flank', '#ffffff', -width + 0.052, width - 0.052, 0.213, 0.445, 0.002, 'bumper', 0.019);
  rect('trim', '#353839', -0.251, 0.251, cy - 0.059, cy + 0.059, 0.006, undefined, 0.008);
  rect('decal', '#ffffff', -0.233, 0.233, cy - 0.051, cy + 0.051, 0.009, 'plate', 0.004);
  const eyebrow = delta ? 0.302 : 0.293;
  b.panel(
    'paint',
    car.color,
    21,
    4,
    (u, t) => {
      const x = mix(-eyebrow, eyebrow, u),
        y = cy + 0.084 + 0.012 * Math.sin(Math.PI * t);
      return skin(x, y, 0.007 + (0.03 * (1 - t) + 0.003) * Math.pow(Math.sin(Math.PI * u), 0.26));
    },
    up,
  );
  for (const sign of [-1, 1]) {
    const lamp = skin(sign * 0.146, cy + 0.082, 0.011);
    b.box('trim', '#25292b', lamp, [0.061, 0.013, 0.025]);
    b.box('lens', '#d1cdb3', lamp.clone().add(v(0, -0.005, 0.006)), [0.044, 0.009, 0.015]);
  }

  if (audi) rect('trim', '#25292b', -0.727, 0.727, 0.551, 0.787, 0.005, undefined, 0.018, 2);
  const lower = delta ? 0.523 : audi ? 0.568 : 0.551,
    upper = delta ? 0.824 : audi ? 0.781 : 0.757;
  const inner = delta ? 0.588 : audi ? 0.351 : 0.358,
    outer = (y) => s.side(1, s.half, y).x - 0.003;
  for (const sign of [-1, 1]) {
    // All three use molded corner units. The Delta has vertically stacked
    // lenses with an amber top and a tapered upper inside shoulder.
    function lensPoint(u, t, push) {
      const shift = delta ? 0.042 * t * t : audi ? 0.009 * t : 0.046 * (1 - t);
      const y = mix(lower, upper, t),
        x = sign * mix(inner + shift, outer(y), u);
      return skin(x, y, push + 0.007 * Math.sin(Math.PI * u) * Math.sin(Math.PI * t));
    }
    function lens(mat, tint, u0, t0, u1, t1, depth, prism = false) {
      b.panel(
        mat,
        tint,
        22,
        5,
        (u, t) => lensPoint(mix(u0, u1, u), mix(t0, t1, t), depth),
        rear,
        prism ? (u, t) => uvFor('optic', u, t) : undefined,
      );
    }
    lens('trim', '#222525', -0.055, -0.028, 1.016, 1.03, 0.008);
    lens('optic', '#78221c', 0, 0, 1, 1, 0.014, true);
    if (delta) {
      lens('optic', '#f6a438', 0.045, 0.696, 0.973, 0.963, 0.019, true);
      lens('brake', '#bd241c', 0.04, 0.313, 0.975, 0.676, 0.019, true);
      lens('reverse', '#c8c4b6', 0.04, 0.035, 0.36, 0.298, 0.019, true);
      lens('optic', '#a33729', 0.38, 0.035, 0.975, 0.298, 0.019, true);
    } else {
      lens('brake', audi ? '#bc261f' : '#d53a33', 0.02, 0.45, 0.984, 0.973, 0.019, true);
      lens('optic', '#e7ad59', 0.58, 0.07, 0.984, 0.42, 0.019, true);
      lens('reverse', '#c7c4b6', 0.018, 0.07, 0.235, 0.42, 0.019, true);
      lens('optic', '#8a2824', 0.25, 0.07, 0.555, 0.42, 0.019, true);
    }
    for (const t of delta ? [0.3, 0.685] : [0.435]) {
      const line = [];
      for (let i = 0; i <= 8; i++) line.push(lensPoint(i / 8, t, 0.022));
      contour(b, 'trim', '#643b33', line, 0.0028);
    }
    const z0 = s.half - (delta ? 0.103 : audi ? 0.155 : 0.232);
    b.panel('trim', '#222525', 7, 4, (u, t) => s.side(sign, mix(z0 - 0.008, s.half, u), mix(lower + 0.006, upper, t), 0.003), v(sign, 0, 0));
    b.panel(
      'optic',
      delta ? '#bd422a' : '#a72b22',
      7,
      4,
      (u, t) => s.side(sign, mix(z0, s.half, u), mix(lower + 0.016, upper - 0.01, t), 0.008),
      v(sign, 0, 0),
      (u, t) => uvFor('optic', u, t),
    );
  }
  // Wrap a flush rubber parting strip around the bumper and pull the corner
  // radii in under the wheel shoulders.
  rect('trim', '#32363a', -width + 0.045, width - 0.045, 0.452, 0.467, 0.007);
  rect(
    'decal',
    '#fff',
    -inner + 0.009,
    inner - 0.009,
    delta ? 0.508 : 0.527,
    delta ? 0.85 : 0.803,
    0.007,
    'tail',
    0,
    2,
  );
  for (const sign of [-1, 1]) {
    b.seam(
      (t) =>
        skin(
          sign * mix(delta ? 0.565 : audi ? 0.339 : 0.369, delta ? 0.584 : audi ? 0.386 : 0.441, Math.pow(t, 0.6)),
          mix(delta ? 0.519 : 0.49, delta ? 0.854 : 0.819, t),
          0.0045,
        ),
      rear,
      0.006,
      15,
    );
    const pt = skin(sign * 0.633, 0.349, 0.011);
    if (!delta) b.box('lens', '#9b3027', pt, [0.104, 0.019, 0.015], [0, sign * 0.16, 0]);
  }
  b.seam((t) => skin(mix(-inner + 0.036, inner - 0.036, t), delta ? 0.516 : 0.496, 0.0045), rear, 0.007, 26);
  if (delta) {
    rect('trim', '#2d3030', -0.077, 0.077, 0.525, 0.558, 0.012, undefined, 0.008);
    const handle = skin(0, 0.546, 0.019);
    b.box('metal', '#b0aca2', handle, [0.049, 0.007, 0.009]);
  }
  // The visible lower edge has a return and a heat-shielded exhaust recess.
  const exitX = delta ? -0.56 : audi ? -0.61 : -0.544;
  rect('trim', '#282b2c', exitX - 0.082, exitX + 0.082, 0.212, 0.273, 0.006, undefined, 0.024);
  const exhaust = skin(exitX, 0.217, 0.005);
  b.rod(
    'metal',
    '#92948d',
    exhaust.clone().add(v(0, 0.018, -0.33)),
    exhaust.clone().add(v(0, 0, 0.073)),
    0.048,
    24,
    0.053,
  );
  b.rod('trim', '#191d1f', exhaust.clone().add(v(0, 0, 0.073)), exhaust.clone().add(v(0, 0, 0.076)), 0.042, 24);
  const muffler = exhaust.clone().add(v(0.066, 0.018, -0.21));
  b.box('metal', '#776e61', muffler, [0.24, 0.11, 0.32], [0.05, 0, 0]);
  for (const x of [-0.07, 0.09])
    b.box('metal', '#9b9b91', muffler.clone().add(v(x, 0, 0.01)), [0.012, 0.115, 0.29]);
  // A period fabric pull tab is visible below the near-side towing socket.
  const hook = skin(delta ? 0.49 : 0.43, 0.239, 0.006);
  b.box('trim', '#2b2d2b', hook, [0.09, 0.037, 0.025]);
  const a = hook.clone().add(v(-0.019, 0.003, 0.012)),
    mid = hook.clone().add(v(-0.003, -0.062, 0.013)),
    end = hook.clone().add(v(0.024, 0.002, 0.013));
  contour(b, 'paint', '#ae4133', [a, mid, end], 0.007);
}

// A wing on the roof of a hatchback: where it starts, its height, span and
// chord, how far it rises, and the height of the roof under its feet.
const roofWings = { lancia: [1.145, 1.331, 1.406, 0.195, 0.161, 1.257], peugeot: [1.15, 1.318, 1.37, 0.2, 0.15, 1.244] };

export function aerofoil(car, b, s) {
  const roof = roofWings[car.id], delta = Boolean(roof),
    audi = car.id === 'audi';
  // The Lancer carries its wing higher over the boot than the Impreza.
  const [root, height, span, chord, rise] = roof ?? { audi: [1.816, 1.006, 1.55, 0.245, 0.044], mitsubishi: [1.84, 1.17, 1.58, 0.25, 0.06] }[car.id] ?? [1.797, 1.101, 1.6, 0.244, 0.054],
    pigment = audi ? '#34393b' : car.color;
  const point = (u, t, under = 0) => {
    const across = Math.abs(2 * u - 1),
      x = (u - 0.5) * span;
    const z = root + chord * t + 0.055 * across ** 3 - (delta ? 0 : 0.04) * (1 - across ** 1.5);
    const y = height + t * rise + 0.018 * Math.sin(t * Math.PI) - 0.014 * (1 - across ** 2) + under;
    return v(x, y, z);
  };
  b.panel('paint', pigment, 20, 8, (u, t) => point(u, t), up);
  b.panel('paint', pigment, 20, 6, (u, t) => point(u, t, -0.026), v(0, -1, 0));
  for (const t of [0, 1])
    b.panel('paint', pigment, 20, 2, (u, h) => point(u, t, -0.026 * h), v(0, 0, t ? 1 : -1));
  for (const sign of [-1, 1]) {
    const u = sign < 0 ? 0 : 1;
    b.panel('paint', pigment, 6, 3, (t, h) => point(u, t, -0.026 * h), v(sign, 0, 0));
    const sx = sign * (span * 0.416),
      foot = roof ? roof[5] : s.crown(sx, root).y;
    const a = v(sx, foot, root - 0.035),
      d = v(sx, foot, root + (delta ? 0.197 : 0.17));
    const topA = point(sign < 0 ? 0.073 : 0.927, 0.09, -0.019),
      topB = point(sign < 0 ? 0.073 : 0.927, 0.965, -0.02);
    for (const side of [-1, 1])
      b.panel(
        'paint',
        pigment,
        7,
        5,
        (t, h) => {
          const p = a.clone().lerp(d, t).lerp(topA.clone().lerp(topB, t), h);
          p.x += side * (0.018 + 0.015 * (1 - h) ** 2);
          return p;
        },
        v(side, 0, 0),
      );
    for (const t of [0, 1])
      b.panel(
        'paint',
        pigment,
        5,
        3,
        (w, h) => {
          const p = (t ? d : a).clone().lerp(t ? topB : topA, h);
          p.x += (2 * w - 1) * (0.018 + 0.015 * (1 - h) ** 2);
          return p;
        },
        v(0, 0, t ? 1 : -1),
      );
    if (delta) {
      const bolt = topB.clone().lerp(d, 0.4);
      bolt.x += sign * 0.027;
      b.rod('metal', '#777d7d', bolt, bolt.clone().add(v(sign * 0.006, 0, 0)), 0.013, 10);
    }
  }
  b.panel(
    'decal',
    '#fff',
    20,
    5,
    (u, t) => {
      const p = point(mix(0.075, 0.925, u), mix(0.15, 0.88, t));
      p.y += 0.002;
      p.z += 0.001;
      return p;
    },
    up,
    (u, t) => uvFor('wing', delta ? 1 - u : u, delta ? t : 1 - t),
  );
  if (delta)
    b.panel(
      'decal',
      '#fff',
      20,
      5,
      (u, t) => {
        const p = point(mix(0.075, 0.925, u), mix(0.15, 0.88, t), -0.028);
        p.z += 0.001;
        return p;
      },
      v(0, -1, 1),
      (u, t) => uvFor('wing', u, t),
    );
}
