import { finishSteps } from '../world/construction.js';
import * as THREE from 'three';
import { v } from './mesh.js';

function cushion(b, mat, color, x, y, z, w, h, d, tilt = 0) {
  const g = new THREE.SphereGeometry(1, 16, 10);
  g.scale(w, h, d);
  g.rotateX(tilt);
  g.translate(x, y, z);
  b.put(g, mat, color);
}
function strap(b, color, a, end, width) {
  const across = v(width / 2, 0, 0);
  b.panel(
    'trim',
    color,
    2,
    5,
    (u, t) =>
      a
        .clone()
        .lerp(end, t)
        .addScaledVector(across, 2 * u - 1),
    v(0, 0, 1),
  );
}
function helmet(b, x, y, z, color, band) {
  const point = (u, t, add = 0) => {
    const az = 2 * Math.PI * u,
      theta = 0.1 + t * 2.59;
    return v(
      x + (0.1 + add) * Math.cos(az) * Math.sin(theta),
      y + 0.125 * Math.cos(theta),
      z + (0.115 + add) * Math.sin(az) * Math.sin(theta),
    );
  };
  // The shell narrows under the ears and leaves a shaded visor opening forward.
  for (let i = 0; i < 8; i++)
    b.panel(
      'paint',
      color,
      5,
      12,
      (u, t) => point((i + u) / 8, t),
      v(Math.cos(((i + 0.5) * Math.PI) / 4), 0.1, Math.sin(((i + 0.5) * Math.PI) / 4)),
    );
  for (let i = 0; i < 8; i++) {
    const normal = v(Math.cos(((i + 0.5) * Math.PI) / 4), 0, Math.sin(((i + 0.5) * Math.PI) / 4));
    b.panel('paint', band, 4, 2, (u, t) => point((i + u) / 8, 0.61 + 0.048 * t, 0.0015), normal);
    b.panel('trim', '#303033', 4, 2, (u, t) => point((i + u) / 8, 0.898 + 0.048 * t, 0.0008), normal);
  }
  b.panel(
    'lens',
    '#39464a',
    16,
    5,
    (u, t) => point(0.562 + 0.366 * u, 0.407 + 0.176 * t, 0.002),
    v(0, 0.06, -1),
  );
  for (const s of [-1, 1]) {
    const p = v(x + s * 0.1, y - 0.013, z - 0.023);
    b.rod('metal', '#70777a', p, p.clone().add(v(s * 0.004, 0, 0)), 0.009, 10);
  }
}
export function rallyInterior(car, b) {
  return finishSteps(rallyInteriorSteps(car, b));
}

export function* rallyInteriorSteps(car, b) {
  const [baseF, roofF, roofR, baseR] = car.cabin;
  const seatTone = car.id === 'lancia' ? '#364e54' : car.id === 'subaru' ? '#35465c' : '#4b4b49';
  const suit = car.id === 'subaru' ? '#3d5171' : car.id === 'lancia' ? '#52677b' : '#62615a';
  const belt = car.id === 'audi' ? '#ac6742' : '#ab423a';
  b.box('trim', '#363a3a', v(0, 0.432, 0.04), [1.38, 0.072, 2.32]);
  b.box('trim', '#383b3c', v(0, 0.774, baseF[0] + 0.151), [1.306, 0.23, 0.274], [-0.092, 0, 0]);
  cushion(b, 'trim', '#32373a', 0, 0.85, baseF[0] + 0.16, 0.655, 0.071, 0.193);
  b.box('trim', '#2d3234', v(0, 0.485, 0.0), [0.22, 0.1, 1.06]);
  b.rod('metal', '#828487', v(0.047, 0.521, -0.069), v(0.049, 0.67, -0.122), 0.011, 9);
  cushion(b, 'trim', '#282c2f', 0.049, 0.68, -0.122, 0.022, 0.022, 0.022);
  for (const s of [-1, 1]) {
    yield;
    const x = s * 0.323,
      z = s === -1 ? 0.083 : 0.109;
    b.box('trim', '#42484a', v(s * 0.682, 0.66, 0.08), [0.063, 0.34, 1.97], [0, 0, s * 0.08]);
    cushion(b, 'trim', '#343a3d', x, 0.573, z - 0.12, 0.218, 0.083, 0.258, -0.07);
    cushion(b, 'trim', seatTone, x, 0.824, z + 0.116, 0.185, 0.29, 0.085, 0.16);
    cushion(b, 'trim', seatTone, x, 1.048, z + 0.161, 0.103, 0.116, 0.063, 0.14);
    for (const side of [-1, 1]) {
      cushion(b, 'trim', seatTone, x + side * 0.167, 0.848, z + 0.071, 0.053, 0.168, 0.117, 0.14);
      cushion(b, 'trim', suit, x + side * 0.107, 0.875, z + 0.015, 0.096, 0.16, 0.089, 0.11);
    }
    cushion(b, 'trim', suit, x, 0.835, z - 0.005, 0.143, 0.17, 0.095, 0.11);
    helmet(
      b,
      x,
      1.071 + (s < 0 ? 0.009 : 0),
      z + 0.002,
      s < 0 ? '#e6e4d7' : '#c2c3ba',
      s < 0 ? '#3f596e' : '#884c46',
    );
    for (const side of [-1, 1]) {
      strap(b, belt, v(x + side * 0.105, 0.993, z + 0.103), v(x + side * 0.08, 0.826, z + 0.182), 0.039);
      strap(b, belt, v(x + side * 0.08, 0.826, z + 0.182), v(x + side * 0.087, 0.688, z + 0.57), 0.043);
    }
    const archX = s * 0.57;
    const bar = '#787f80';
    b.rod('metal', bar, v(s * 0.637, 0.54, 0.46), v(archX, 1.21, 0.49), 0.019, 10);
    b.rod('metal', bar, v(archX, 1.21, 0.49), v(s * 0.56, 1.227, roofF[0] + 0.115), 0.019, 10);
    b.rod('metal', bar, v(s * 0.56, 1.227, roofF[0] + 0.115), v(s * 0.648, 0.55, baseF[0] + 0.094), 0.019, 10);
    b.rod('metal', bar, v(archX, 1.21, 0.49), v(s * 0.53, 0.633, baseR[0] - 0.248), 0.019, 10);
    b.rod('metal', '#828687', v(archX, 1.21, 0.49), v(-s * 0.53, 0.634, baseR[0] - 0.25), 0.016, 8);
  }
  b.rod('metal', '#83898b', v(-0.57, 1.21, 0.49), v(0.57, 1.21, 0.49), 0.018, 10);
  b.rod('metal', '#787e80', v(-0.564, 0.686, 0.76), v(0.564, 0.686, 0.76), 0.018, 10);
  b.box('trim', '#484b4a', v(0, 0.605, baseR[0] - 0.26), [1.25, 0.078, 0.55], [-0.035, 0, 0]);
  const steering = new THREE.TorusGeometry(0.137, 0.013, 8, 32);
  steering.rotateX(-0.34);
  steering.translate(-0.323, 0.875, baseF[0] + 0.432);
  b.put(steering, 'trim', '#292e2f');
  const hub = v(-0.323, 0.875, baseF[0] + 0.432);
  for (const angle of [-1.34, 1.34, Math.PI]) {
    b.rod(
      'metal',
      '#575e61',
      hub,
      hub.clone().add(v(Math.sin(angle) * 0.129, Math.cos(angle) * 0.124, -Math.cos(angle) * 0.039)),
      0.009,
      7,
    );
  }
  b.rod('metal', '#656666', hub.clone().add(v(0, 0, -0.012)), hub.clone().add(v(0, 0, 0.008)), 0.027, 16);
  b.rod('trim', '#34383a', v(0, 1.267, roofF[0] + 0.008), v(0, 1.184, roofF[0] + 0.048), 0.008);
  b.box('trim', '#34383b', v(0, 1.184, roofF[0] + 0.048), [0.199, 0.04, 0.029]);
  b.box('lens', '#98a7a6', v(0, 1.184, roofF[0] + 0.065), [0.175, 0.027, 0.007]);
}
