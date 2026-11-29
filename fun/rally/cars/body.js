import { finishSteps } from '../world/construction.js';
import * as THREE from 'three';
import { bilinear, v } from './mesh.js';
import { uvFor } from './livery.js';
import { rearDetails, aerofoil, tailPressing } from './tail.js';
import { rallyInteriorSteps } from './cockpit.js';
import { frontDetails } from './nose.js';

const clamp = THREE.MathUtils.clamp,
  lerp = THREE.MathUtils.lerp;
const rubber = '#20252a',
  gasket = '#161c20';
const up = v(0, 1, 0);

function bodyShape(car) {
  const half = car.length / 2,
    axles = [car.frontZ, car.frontZ + car.wheelbase];
  function section(z) {
    const distance = clamp((z + half) / car.length, 0, 1);
    const n = car.stations.findIndex((item) => item[0] >= distance);
    const a = car.stations[Math.max(0, n - 1)],
      b = car.stations[n];
    const u = a === b ? 0 : (distance - a[0]) / (b[0] - a[0]);
    return [car.width * 0.5 * lerp(a[1], b[1], u), lerp(a[2], b[2], u), lerp(a[3], b[3], u)];
  }
  function lower(z) {
    const dx = Math.min(...axles.map((axle) => Math.abs(z - axle)));
    const radius = car.wheelRadius + 0.058;
    const sill = 0.184 + 0.026 * Math.pow(Math.abs(z / half), 4);
    if (dx > radius + 0.025) return sill;
    if (dx > radius) return lerp(car.wheelRadius, sill, (dx - radius) / 0.025);
    return car.wheelRadius + Math.sqrt(Math.max(0, radius * radius - dx * dx));
  }
  const profile = [
    [0.18, -0.027],
    [0.24, 0.012],
    [0.32, 0.053],
    [0.43, 0.06],
    [0.493, 0.067],
    [0.516, 0.037],
    [0.555, -0.004],
    [0.66, -0.011],
    [0.77, 0],
  ];
  function endRelief(y) {
    let i = 1;
    while (i < profile.length - 1 && profile[i][0] < y) i++;
    const a = profile[i - 1],
      b = profile[i];
    return lerp(a[1], b[1], clamp((y - a[0]) / (b[0] - a[0]), 0, 1));
  }
  function wrappedZ(z, p, y) {
    const blend = clamp((Math.abs(z) - half + 0.418) / 0.418, 0, 1);
    // The homologation length includes both bumper crowns.
    return z + Math.sign(z) * blend * blend * (-0.074 - 0.18 * Math.pow(p, 4) + endRelief(y));
  }
  function side(sign, z, y, offset = 0) {
    const [w, shoulder] = section(z);
    const waist = clamp((y - lower(z)) / Math.max(0.012, shoulder - lower(z)), 0, 1);
    const flare = Math.min(...axles.map((axle) => Math.abs(axle - z)));
    const broadFender = car.id !== 'subaru';
    const fender = 1 - THREE.MathUtils.smoothstep(flare, broadFender ? 0.34 : 0.18, broadFender ? 0.67 : 0.65);
    const rounded = 0.041 * (1 - waist) ** 2 + (broadFender ? 0.044 : 0.031) * waist ** 5;
    const bulge = broadFender
      ? Math.min(1, waist * 5 + 0.48) * (1 - THREE.MathUtils.smoothstep(waist, 0.75, 1))
      : (0.48 + 0.52 * Math.sin(waist * Math.PI)) * (1 - waist ** 4);
    const swage = (broadFender ? 0.069 : 0.058) * fender * bulge;
    const inset = (broadFender ? 0.047 : 0.021) * (1 - fender) * Math.sin(Math.PI * waist);
    return v(sign * (w - rounded + swage - inset + offset), y, wrappedZ(z, 1, y));
  }
  function skin(sign, u, t) {
    const z = lerp(-half, half, u),
      lowerY = lower(z);
    return side(sign, z, lerp(lowerY, section(z)[1], t));
  }
  function crown(x, z) {
    const [w, shoulder, height] = section(z);
    const relative = Math.min(1, Math.abs(x) / (w - (car.id === 'subaru' ? 0.031 : 0.044)));
    const y = lerp(height, shoulder, Math.pow(relative, 4));
    return v(x, y, wrappedZ(z, relative, y));
  }
  function face(end, x, y, lift = 0) {
    const z = end * half,
      [w] = section(z);
    const p = Math.abs(x) / (w - (car.id === 'subaru' ? 0.031 : 0.044));
    return v(x, y, wrappedZ(z, p, y) + end * lift + (end > 0 ? tailPressing(car, x, y) : 0));
  }
  return { half, axles, section, lower, side, skin, crown, face };
}

function stroke(batch, finish, color, point, radius, steps = 8) {
  let last = point(0);
  for (let i = 1; i <= steps; i++) {
    const next = point(i / steps);
    batch.rod(finish, color, last, next, radius, 5);
    last = next;
  }
}
function* cabin(car, batch, s) {
  const [baseF, roofF, roofR, baseR] = car.cabin;
  const vertex = (station, side) => v(side * station[2], station[1], station[0]);
  const rounded = (a, b, c, d, bow = 0) => {
    const f = bilinear(a, b, c, d);
    return (u, t) => {
      const p = f(u, t);
      p.y += bow * Math.sin(Math.PI * u) * Math.sin(Math.PI * t);
      return p;
    };
  };
  const rectangle = (f, u0, t0, u1, t1, offset) => (u, t) => f(lerp(u0, u1, u), lerp(t0, t1, t)).add(offset);
  const roofPlane = rounded(vertex(roofF, -1), vertex(roofF, 1), vertex(roofR, 1), vertex(roofR, -1), 0.021);
  const roof = (u, t) => roofPlane(u, t).add(v(0, 0.027 * Math.sin(Math.PI * u), 0));
  batch.panel('paint', car.color, 14, 9, roof, up);
  batch.panel(
    'decal',
    '#fff',
    13,
    8,
    (u, t) => roof(0.075 + 0.85 * u, 0.06 + 0.89 * t).add(v(0, 0.002, 0)),
    up,
    (u, t) => uvFor('roof', u, 1 - t),
  );

  for (const sign of [-1, 1]) {
    const out = v(sign, 0, 0);
    const frame = rounded(vertex(baseF, sign), vertex(baseR, sign), vertex(roofR, sign), vertex(roofF, sign));
    const inset = (u0, t0, u1, t1, amount) => rectangle(frame, u0, t0, u1, t1, v(sign * amount, 0, 0));
    batch.panel(
      'paint',
      car.color,
      38,
      2,
      (u, t) => {
        const sill = frame(u, 0),
          outer = s.crown(sill.x, sill.z);
        return outer.lerp(sill, t);
      },
      out,
    );
    // Openings in the bodywork leave a view through to the seats and cage.
    const rails = [
      [0, 0, 1, 0.085],
      [0, 0.944, 1, 1],
      [0, 0, 0.039, 1],
      [0.948, 0, 1, 1],
    ];
    for (const r of rails) batch.panel('paint', car.color, 3, 2, inset(...r, 0), out);
    const divider = car.id === 'lancia' ? 0.497 : car.id === 'audi' ? 0.643 : 0.664;
    const quarterEnd = car.id === 'lancia' ? 0.79 : car.id === 'subaru' ? 0.85 : 0.806;
    const panes = [
      [0.039, divider - 0.016],
      [divider + 0.016, quarterEnd],
    ];
    for (const [min, max] of panes) {
      batch.panel('glass', '#5b6e75', 5, 5, inset(min, 0.089, max, 0.944, 0.001), out);
      for (const [u0, t0, u1, t1] of [
        [min, 0.085, max, 0.104],
        [min, 0.926, max, 0.944],
        [min, 0.087, min + 0.008, 0.943],
        [max - 0.008, 0.087, max, 0.943],
      ]) {
        batch.panel('trim', gasket, 2, 1, inset(u0, t0, u1, t1, 0.003), out);
      }
    }
    batch.panel('trim', gasket, 1, 2, inset(divider - 0.018, 0.065, divider + 0.016, 0.95, 0.002), out);
    // The painted sail panel separates the door glass from the rear screen.
    // Its substantial width is distinctive on the Delta five-door and Audi coupe.
    batch.panel(
      'paint',
      car.color,
      9,
      7,
      (u, t) => {
        const start = quarterEnd + 0.048 * t;
        return frame(lerp(start, 0.97, u), lerp(0.065, 0.956, t)).add(v(sign * 0.002, 0, 0));
      },
      out,
    );
    batch.panel(
      'glass',
      '#50616a',
      3,
      4,
      (u, t) =>
        frame(lerp(quarterEnd - 0.008, quarterEnd + 0.05 * t, u), lerp(0.093, 0.938, t)).add(
          v(sign * 0.001, 0, 0),
        ),
      out,
    );
    stroke(
      batch,
      'trim',
      gasket,
      (t) => frame(quarterEnd + 0.048 * t, lerp(0.087, 0.945, t)).add(v(sign * 0.004, 0, 0)),
      0.007,
      8,
    );
    const flag = inset(quarterEnd - 0.112, 0.28, quarterEnd - 0.044, 0.366, 0.005);
    batch.panel('decal', '#fff', 2, 1, flag, out, (u, t) => uvFor('flag', sign > 0 ? 1 - u : u, t));
    // Small body-colored drip rails cast a narrow line above the side glass.
    stroke(batch, 'paint', car.color, (u) => frame(u, 1), 0.012, 6);
    const doorEnds = car.id === 'lancia' ? [0.5, 0.911] : [divider + 0.003];
    for (const end of doorEnds) {
      const top = frame(end, 0.092),
        bottomZ = top.z - 0.13;
      stroke(
        batch,
        'trim',
        '#383d40',
        (t) => {
          const y = lerp(0.256, top.y, t),
            z = lerp(bottomZ, top.z, Math.min(1, t * 2));
          return s.side(sign, z, y, 0.002);
        },
        0.005,
      );
      const grip = s.side(sign, top.z - 0.108, top.y - 0.098, 0.006);
      batch.box('trim', rubber, grip, [0.023, 0.031, 0.122], [0, 0, 0]);
    }
    stroke(
      batch,
      'trim',
      '#363c40',
      (t) => {
        const z = lerp(baseF[0] - 0.025, baseF[0] + 0.04, t);
        return s.side(sign, z, lerp(0.237, baseF[1], t), 0.002);
      },
      0.004,
    );
    const armStart = frame(0.078, 0.169);
    const armEnd = armStart.clone().add(v(sign * 0.124, 0.012, 0));
    batch.rod('trim', rubber, armStart, armEnd, 0.022);
    const mirror = new THREE.SphereGeometry(1, 16, 10);
    mirror.scale(0.085, 0.049, 0.066);
    const m = armEnd.clone().add(v(sign * 0.047, 0.021, -0.019));
    mirror.translate(m.x, m.y, m.z);
    batch.put(mirror, 'paint', car.color);
    const backing = new THREE.SphereGeometry(1, 16, 10);
    backing.scale(0.069, 0.039, 0.014);
    backing.rotateY(sign * 0.2);
    backing.translate(m.x, m.y, m.z + 0.048);
    batch.put(backing, 'lens', '#768a93');
  }

  yield;
  for (const front of [true, false]) {
    const bottom = front ? baseF : baseR,
      top = front ? roofF : roofR;
    const end = front ? -1 : 1,
      outward = v(0, 0.65, end);
    const windPlane = rounded(vertex(bottom, -1), vertex(bottom, 1), vertex(top, 1), vertex(top, -1), 0.011);
    const wind = (u, t) => {
      const arc = Math.sin(Math.PI * u);
      return windPlane(u, t).add(v(0, arc * (0.005 + 0.022 * t), end * arc * 0.074 * (1 - t)));
    };
    const inset = (u0, t0, u1, t1, amount) =>
      rectangle(wind, u0, t0, u1, t1, v(0, amount * 0.55, end * amount));
    const borders = [
      [0, 0, 1, 0.043],
      [0, 0.963, 1, 1],
      [0, 0, 0.033, 1],
      [0.967, 0, 1, 1],
    ];
    for (const b of borders) batch.panel('paint', car.color, 6, 2, inset(...b, 0), outward);
    batch.panel('glass', front ? '#687c84' : '#5d737a', 12, 8, inset(0.03, 0.035, 0.97, 0.97, 0), outward);
    for (const b of [
      [0.029, 0.035, 0.971, 0.054],
      [0.029, 0.945, 0.971, 0.965],
      [0.027, 0.032, 0.037, 0.964],
      [0.963, 0.032, 0.973, 0.964],
    ]) {
      batch.panel('trim', gasket, 5, 2, inset(...b, 0.0015), outward);
    }
    if (!front) {
      // A wider painted hatch mask and frit band keep the glazing from
      // reading as a flat sheet spanning the full width of the car.
      for (const [u0, u1] of [
        [0, 0.045],
        [0.955, 1],
      ])
        batch.panel('paint', car.color, 3, 9, inset(u0, 0.02, u1, 0.973, 0.003), outward);
      batch.panel('trim', '#252c2e', 12, 2, inset(0.045, 0.057, 0.955, 0.086, 0.002), outward);
    }
    if (front) {
      batch.panel('decal', '#fff', 12, 2, inset(0.035, 0.797, 0.965, 0.946, 0.0025), outward, (u, t) =>
        uvFor('sunstrip', 1 - u, t),
      );
      for (const start of [0.17, 0.59]) {
        const wiper = (u, t) => wind(u, t).add(v(0, 0.004, -0.006));
        batch.rod('metal', '#303338', wiper(start + 0.17, 0.045), wiper(start + 0.06, 0.145), 0.0065);
        batch.rod('trim', rubber, wiper(start - 0.104, 0.157), wiper(start + 0.21, 0.136), 0.008);
      }
    } else {
      for (let i = 1; i <= 9; i++) {
        const t = 0.12 + i * 0.072;
        batch.panel('metal', '#68655e', 8, 1, inset(0.05, t, 0.95, t + 0.003, 0.002), outward);
      }
      if (car.id !== 'subaru')
        batch.rod(
          'trim',
          rubber,
          wind(0.45, 0.072).add(v(0, 0.005, 0.005)),
          wind(0.78, 0.16).add(v(0, 0.005, 0.005)),
          0.009,
        );
    }
  }
  yield;
  batch.scope = 'cabin';
  yield* rallyInteriorSteps(car, batch);
  batch.scope = 'exterior';
}

function* fascia(car, batch, s, end) {
  const front = end < 0,
    out = v(0, 0, end),
    halfWidth = s.section(end * s.half)[0];
  batch.panel(
    'paint',
    car.color,
    36,
    26,
    (u, t) => {
      const topWidth = halfWidth - (car.id === 'subaru' ? 0.031 : 0.044);
      const top = s.crown((2 * u - 1) * topWidth, end * s.half);
      const y = lerp(0.208, top.y, t),
        bodyWidth = s.side(1, end * s.half, y).x;
      return s.face(end, (2 * u - 1) * bodyWidth, y);
    },
    out,
  );
  batch.panel(
    'trim',
    '#373a3b',
    32,
    2,
    (u, t) => s.face(end, lerp(-halfWidth + 0.06, halfWidth - 0.06, u), lerp(0.233, 0.252, t), 0.009),
    out,
  );
  yield;
  if (front) {
    frontDetails(car, batch, s);
    return;
  }
  rearDetails(car, batch, s);
}
function topDetails(car, batch, s) {
  const hood = (x, z, dy = 0) => s.crown(x, z).add(v(0, dy, 0));
  const patch = (finish, color, x0, x1, z0, z1, dy = 0.004, zone = null) =>
    batch.panel(
      finish,
      color,
      6,
      10,
      (u, t) => hood(lerp(x0, x1, u), lerp(z0, z1, t), dy),
      up,
      zone ? (u, t) => uvFor(zone, 1 - u, t) : undefined,
    );
  const tailZ = car.cabin[0][0],
    noseZ = -s.half + 0.084;
  for (const sign of [-1, 1]) {
    stroke(
      batch,
      'trim',
      '#474b4d',
      (t) => hood(sign * lerp(0.586, 0.703, t), lerp(noseZ + 0.022, tailZ, t), 0.002),
      0.0045,
      10,
    );
    const pin = hood(sign * 0.614, noseZ + 0.222, 0.005);
    batch.rod('metal', '#acaeab', pin, pin.clone().add(v(0, 0.006, 0)), 0.019, 12);
    batch.rod(
      'trim',
      '#333a3a',
      pin.clone().add(v(-0.024, 0.01, -0.003)),
      pin.clone().add(v(0.023, 0.01, 0.004)),
      0.003,
    );
  }
  const strips =
    car.id === 'lancia'
      ? ['#25395a', '#5096bc', '#b93236']
      : car.id === 'audi'
        ? ['#3d4141', '#b8b0a0', '#c84a35']
        : [];
  for (let i = 0; i < strips.length; i++) {
    const x = -0.59 + 0.063 * i;
    patch('paint', strips[i], x, x + 0.055, noseZ, tailZ, 0.004);
  }
  if (car.id === 'subaru') {
    // Broad raised air scoop with three-sided duct and a hood-level dark throat.
    batch.panel(
      'paint',
      car.color,
      12,
      6,
      (u, t) => {
        const x = lerp(-0.277, 0.277, u),
          z = lerp(-1.46, -1.056, t);
        return hood(x, z, 0.014 + 0.084 * (1 - t) * Math.pow(Math.sin(Math.PI * u), 0.42));
      },
      up,
    );
    batch.panel(
      'trim',
      '#242931',
      12,
      2,
      (u, t) => {
        const x = lerp(-0.266, 0.266, u);
        return hood(x, -1.46, 0.013 + t * 0.074 * Math.pow(Math.sin(Math.PI * u), 0.42));
      },
      v(0, 0, -1),
    );
    for (const sign of [-1, 1]) {
      patch('trim', '#272d34', sign * 0.507, sign * 0.349, -1.43, -1.18);
      for (let j = 0; j < 5; j++)
        patch('paint', car.color, sign * 0.501, sign * 0.354, -1.417 + j * 0.048, -1.403 + j * 0.048, 0.011);
    }
  } else {
    if (car.id === 'lancia') {
      batch.panel(
        'paint',
        car.color,
        10,
        7,
        (u, t) =>
          hood(
            lerp(-0.315, 0.315, u),
            lerp(-1.73, -0.865, t),
            0.005 + 0.051 * Math.pow(Math.sin(Math.PI * u) * Math.sin(Math.PI * t), 0.55),
          ),
        up,
      );
    }
    for (const sign of [-1, 1]) {
      const inner = car.id === 'audi' ? 0.22 : 0.352,
        outer = car.id === 'audi' ? 0.48 : 0.492;
      patch('trim', '#292d30', sign * inner, sign * outer, tailZ - 0.4, tailZ - 0.074);
      for (let j = 0; j < 8; j++)
        patch(
          'paint',
          car.color,
          sign * (inner + 0.005),
          sign * (outer - 0.005),
          tailZ - 0.386 + j * 0.037,
          tailZ - 0.371 + j * 0.037,
          0.01,
        );
    }
  }
  patch('decal', '#fff', 0.196, 0.499, noseZ + 0.075, noseZ + 0.34, 0.005, 'bonnet');

  aerofoil(car, batch, s);

  const aerialBase = car.cabin[2],
    aerial = v(0.032, aerialBase[1] + 0.019, aerialBase[0] - 0.078);
  batch.rod('trim', gasket, aerial, aerial.clone().add(v(0, 0.026, 0)), 0.018, 9, 0.009);
  batch.rod(
    'metal',
    '#41484b',
    aerial.clone().add(v(0, 0.023, 0)),
    aerial.clone().add(v(0, 0.256, 0.137)),
    0.0045,
    6,
    0.002,
  );
}

export function makeBody(car, batch, target) {
  return finishSteps(makeBodySteps(car, batch, target));
}

export function* makeBodySteps(car, batch, target) {
  const s = bodyShape(car);
  for (const sign of [-1, 1]) {
    const zone = sign > 0 ? 'right' : 'left';
    batch.panel(
      'flank',
      '#fff',
      164,
      8,
      (u, t) => s.skin(sign, u, t),
      v(sign, 0, 0),
      (u, t, p) => uvFor(zone, sign > 0 ? 1 - u : u, clamp((p.y - 0.15) / 0.75, 0.003, 0.995)),
    );
    yield;
    // Return the edge of each arch into the wheel well to give the panel real thickness.
    batch.panel(
      'trim',
      '#2a2d30',
      164,
      2,
      (u, t) => {
        const p = s.skin(sign, u, 0);
        p.x -= sign * t * 0.128;
        p.y += 0.007 * t;
        return p;
      },
      v(0, -1, 0),
    );
    for (const axle of s.axles) {
      const radius = car.wheelRadius + 0.058;
      stroke(
        batch,
        'paint',
        car.color,
        (t) => {
          const a = lerp(0.025, Math.PI - 0.025, t),
            z = axle + Math.cos(a) * radius;
          return s.side(sign, z, car.wheelRadius + Math.sin(a) * radius + 0.003, 0.004);
        },
        car.id === 'subaru' ? 0.01 : 0.014,
        32,
      );
      // Rubberized wheel tubs are visible as a wheel extends over a crest.
      // The return follows the outside edge into the actual inner wing.
      const liner = radius + 0.017;
      batch.panel(
        'trim',
        '#343637',
        32,
        4,
        (u, t) => {
          const angle = lerp(-0.1, Math.PI + 0.1, u),
            z = axle + liner * Math.cos(angle),
            y = car.wheelRadius + liner * Math.sin(angle);
          const x = lerp(Math.abs(s.side(sign, z, y).x) - 0.061, car.track / 2 - 0.148, t);
          return v(sign * x, y, z);
        },
        v(0, -1, 0),
      );
      const flap = s.side(sign, axle + radius - 0.008, 0.265, -0.091);
      batch.box('trim', '#272828', flap, [0.175, 0.251, 0.021], [0.09, 0, 0]);
    }
    yield;
    const sillStart = car.frontZ + car.wheelRadius + 0.078,
      sillEnd = car.frontZ + car.wheelbase - car.wheelRadius - 0.078;
    batch.panel(
      'paint',
      car.color,
      30,
      3,
      (u, t) =>
        s.side(sign, lerp(sillStart, sillEnd, u), lerp(0.184, 0.249, t), 0.008 + 0.013 * Math.sin(Math.PI * t)),
      v(sign, 0, 0),
    );
  }
  yield;
  // Only sheet metal outside the cabin is closed over. Through the glass,
  // the viewer sees the tub, seats and rear bulkhead at their actual depths.
  for (const [first, last, rows] of [
    [-s.half, car.cabin[0][0], 29],
    [car.cabin[3][0], s.half, 12],
  ]) {
    batch.panel(
      'paint',
      car.color,
      17,
      rows,
      (u, t) => {
        const z = lerp(first, last, t),
          w = s.section(z)[0] - (car.id === 'subaru' ? 0.031 : 0.044);
        return s.crown((2 * u - 1) * w, z);
      },
      up,
    );
  }
  for (const sign of [-1, 1])
    batch.panel(
      'paint',
      car.color,
      5,
      40,
      (u, t) => {
        const front = car.cabin[0],
          rear = car.cabin[3],
          z = lerp(front[0], rear[0], t);
        const w = s.section(z)[0] - (car.id === 'subaru' ? 0.031 : 0.044);
        return s.crown(sign * lerp(lerp(front[2], rear[2], t) - 0.024, w, u), z);
      },
      up,
    );
  batch.box('trim', '#232629', v(0, 0.235, 0), [1.31, 0.082, car.length - 0.21]);
  yield;
  yield* fascia(car, batch, s, -1);
  yield;
  yield* fascia(car, batch, s, 1);
  yield;
  yield* cabin(car, batch, s);
  yield;
  topDetails(car, batch, s);
  yield;
  return yield* batch.finishSteps(target);
}
