import { finishSteps } from '../world/construction.js';
import * as THREE from 'three';
import { v } from './mesh.js';
import { doorEnds, pillar, uvFor } from './livery.js';
import { rearDetails, aerofoil, tailGrid } from './tail.js';
import { rallyInteriorSteps } from './cockpit.js';
import { frontDetails } from './nose.js';
import { bodyShape, greenhouse, roundedOutline } from './shell.js';

const clamp = THREE.MathUtils.clamp,
  lerp = THREE.MathUtils.lerp;
const rubber = '#20252a',
  gasket = '#161c20';
const up = v(0, 1, 0);

function stroke(batch, finish, color, point, radius, steps = 8) {
  let last = point(0);
  for (let i = 1; i <= steps; i++) {
    const next = point(i / steps);
    batch.rod(finish, color, last, next, radius, 5);
    last = next;
  }
}
// Walks a list of values or points from 0 to 1.
const along = (list) => (t) => {
  const at = clamp(t, 0, 1) * (list.length - 1), i = Math.min(list.length - 2, Math.floor(at + 1e-6)), f = at - i;
  const a = list[i], b = list[i + 1];
  return Array.isArray(a) ? a.map((value, k) => lerp(value, b[k], f)) : lerp(a, b, f);
};

// Cuts a window into a wall of the cabin. The sheet around it fills `cell`, a
// rubber seal follows the round corners and the glass lies a little deeper.
function opening(batch, car, wall, outward, size, cell, corners, radius, tint) {
  const metres = ([u, t]) => [u * size[0], t * size[1]];
  let outline = roundedOutline(corners.map(metres), radius);
  const centre = [0, 1].map((k) => corners.reduce((sum, c) => sum + metres(c)[k], 0) / corners.length);
  const [lo, hi] = [metres([cell[0], cell[1]]), metres([cell[2], cell[3]])];
  // The corners of the cell need a spoke of their own.
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0], from = (p) => [p[0] - centre[0], p[1] - centre[1]];
  for (const corner of [[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]]]) {
    const ray = from(corner);
    for (let i = 0; i < outline.length; i++) {
      const a = from(outline[i]), b = from(outline[(i + 1) % outline.length]), ca = cross(ray, a), cb = cross(ray, b);
      if (ca * cb > 0 || ca === cb || ray[0] * a[0] + ray[1] * a[1] < 0) continue;
      const f = ca / (ca - cb);
      outline.splice(i + 1, 0, [0, 1].map((k) => lerp(a[k], b[k], f) + centre[k]));
      break;
    }
  }
  const n = outline.length;
  const inward = outline.map((p, i) => {
    const a = outline[(i + n - 1) % n], b = outline[(i + 1) % n], d = [b[0] - a[0], b[1] - a[1]], long = Math.hypot(...d) || 1;
    const normal = [-d[1] / long, d[0] / long], toCentre = from(p);
    return normal[0] * toCentre[0] + normal[1] * toCentre[1] > 0 ? normal.map((x) => -x) : normal;
  });
  const outer = outline.map((p) => {
    const d = from(p);
    const reach = Math.min(...[0, 1].map((k) => (d[k] > 1e-6 ? (hi[k] - centre[k]) / d[k] : d[k] < -1e-6 ? (lo[k] - centre[k]) / d[k] : Infinity)));
    return [centre[0] + d[0] * reach, centre[1] + d[1] * reach];
  });
  const closed = (list) => along([...list, list[0]]);
  const edge = closed(outline), rim = closed(outer), into = closed(inward);
  const place = (p, lift) => wall(p[0] / size[0], p[1] / size[1], lift);
  const ring = (finish, color, steps, inset, lift, out) => {
    const step = along(steps);
    batch.panel(finish, color, n, steps.length - 1, (u, t) => {
      const a = edge(u), b = rim(u), d = into(u), f = step(t);
      return place([0, 1].map((k) => lerp(a[k] + d[k] * inset, b[k], f)), lift);
    }, out);
  };
  ring('paint', car.color, [0, 0.12, 0.35, 0.65, 1], 0, 0, outward);
  // The inside of the pillars, for the far side and for the driver.
  ring('trim', '#26292b', [0, 1], 0.0135, -0.024, outward.clone().negate());
  const bead = along([[-0.004, 0], [-0.002, 0.0035], [0.007, 0.0035], [0.011, -0.001], [0.013, -0.006], [0.0135, -0.025]]);
  batch.panel('trim', gasket, n, 5, (u, t) => {
    const p = edge(u), d = into(u), [offset, lift] = bead(t);
    return place([p[0] + d[0] * offset, p[1] + d[1] * offset], lift);
  }, outward);
  batch.panel('glass', tint, n, 5, (u, t) => {
    const p = edge(u), d = into(u);
    return place([lerp(p[0] + d[0] * 0.012, centre[0], t), lerp(p[1] + d[1] * 0.012, centre[1], t)], -0.005);
  }, outward);
}

function* cabin(car, batch, house, s, driver) {
  const high = 0.505;
  const rings = along([1, 0.985, 0.968, 0.95, 0.93, 0.9, 0.8, 0.6, 0.35, 0]);
  batch.panel('paint', car.color, 112, 9, (u, t) => house.roofRing(u * Math.PI * 2, rings(t)), up);
  batch.panel('trim', '#3a3d3d', 40, 2, (u, t) => house.roofRing(u * Math.PI * 2, 0.97 - 0.97 * t).add(v(0, -0.03, 0)), v(0, -1, 0));
  const { centre, b: deep } = house.top, wide = house.top.a(0);
  batch.panel(
    'decal',
    '#fff',
    18,
    12,
    (u, t) => house.roof(lerp(-0.86, 0.86, u) * wide, centre + lerp(-0.87, 0.85, t) * deep, 0.002),
    up,
    (u, t) => uvFor('roof', u, 1 - t),
  );

  for (const sign of [-1, 1]) {
    const out = v(sign, 0, 0), frame = house.wall(sign), long = house.length;
    const divider = pillar(car), post = 0.024;
    const quarterEnd = { lancia: 0.795, mitsubishi: 0.8, subaru: 0.862 }[car.id] ?? 0.815;
    const size = [long, high];
    opening(batch, car, frame, out, size, [0, 0, divider, 1],
      [[0.024, 0.135], [divider - post, 0.135], [divider - post, 0.885], [0.038, 0.885]], [0.03, 0.028, 0.034, 0.05], '#5b6e75');
    opening(batch, car, frame, out, size, [divider, 0, 1, 1],
      [[divider + post, 0.135], [quarterEnd, 0.135], [quarterEnd + 0.045, 0.885], [divider + post, 0.885]], [0.028, 0.06, 0.045, 0.034], '#50616a');
    // The door frames part here, and the pillar between them is black.
    batch.panel('trim', gasket, 2, 8, (u, t) => frame(divider + lerp(-0.013, 0.013, u), lerp(0.09, 0.9, t), 0.0015), out);
    for (const u of [divider - 0.015, 0.012])
      batch.seam((t) => frame(u + (u < 0.1 ? 0.016 * t : 0), lerp(0.075, 0.915, t), 0.0015), out, 0.004);
    batch.seam((t) => frame(lerp(0.02, quarterEnd + 0.03, t), 0.918, 0.0015), out, 0.004, 30);
    const flag = (u, t) => frame(lerp(quarterEnd - 0.1, quarterEnd - 0.035, u), lerp(0.24, 0.33, t), -0.003);
    batch.panel('decal', '#fff', 2, 1, flag, out, (u, t) => uvFor('flag', sign > 0 ? 1 - u : u, t));
    // The gutters that these two shells carry above the doors.
    if (car.id !== 'subaru') stroke(batch, 'trim', '#2a2e30', (u) => frame(lerp(0.01, 0.985, u), 0.945, 0.001), 0.0055, 26);
    for (const end of doorEnds(car)) {
      const top = frame(end, 0.12), z = top.z - (car.id === 'audi' ? 0.17 : 0.108), y = s.section(z)[1] - (car.id === 'lancia' ? 0.052 : 0.075);
      batch.panel('trim', '#15181a', 5, 2, (u, t) => s.side(sign, z + lerp(-0.072, 0.072, u), y + lerp(-0.021, 0.021, t), 0.004), out);
      batch.block('trim', rubber, s.side(sign, z, y + 0.004, 0.006), [0.016, 0.02, 0.12], 0.007, [0, 0, sign * 0.1]);
    }
    const armStart = frame(0.052, 0.17);
    const armEnd = armStart.clone().add(v(sign * 0.095, 0.014, -0.004));
    batch.panel('trim', rubber, 3, 3, (u, t) => frame(lerp(0.036, 0.036 + 0.05 * (1 - t), u), lerp(0.14, 0.33, t), 0.003), out);
    batch.rod('trim', rubber, armStart, armEnd, 0.02, 10, 0.016);
    const m = armEnd.clone().add(v(sign * 0.052, 0.022, -0.019));
    batch.block('paint', car.color, m, [0.18, 0.11, 0.1], 0.049, [0, sign * 0.2, 0]);
    batch.block('trim', rubber, m.clone().add(v(sign * 0.009, 0, 0.041)), [0.16, 0.092, 0.02], 0.009, [0, sign * 0.2, 0]);
    const pane = roundedOutline([[-0.073, -0.039], [0.073, -0.039], [0.073, 0.039], [-0.073, 0.039]], 0.014), turned = new THREE.Euler(0, sign * 0.2, 0);
    const rim = along([...pane, pane[0]]), glass = (u, t) => rim(u).map((d) => d * t);
    batch.panel('mirror', car.color, pane.length, 1, (u, t) => v(...glass(u, t), 0.0525).applyEuler(turned).add(m), v(0, 0, 1),
      (u, t) => glass(u, t).map((d, k) => 0.5 + d / [0.146, 0.078][k]));
  }

  yield;
  for (const front of [true, false]) {
    const end = front ? -1 : 1, outward = v(0, 0.65, end), wind = house.screen(end);
    opening(batch, car, wind, outward, [house.width * 0.9, high + 0.12], [0, 0, 1, 1],
      front ? [[0.014, 0.09], [0.986, 0.09], [0.986, 0.905], [0.014, 0.905]] : [[0.05, 0.12], [0.95, 0.12], [0.945, 0.885], [0.055, 0.885]],
      front ? [0.04, 0.04, 0.06, 0.06] : 0.075, front ? '#687c84' : '#5d737a');
    if (front) {
      const strip = (u, t) => wind(lerp(0.05, 0.95, u), lerp(0.755, 0.872, t), -0.003);
      batch.panel('decal', '#fff', 24, 3, strip, outward, (u, t) => uvFor('sunstrip', 1 - u, t));
      // The scuttle under the wipers.
      const base = (x, back) => s.crown(x, wind(0.5 + x / 2 / wind(1, 0.06).x, 0.06).z + back);
      batch.panel('trim', '#1c1f21', 28, 5, (u, t) => base(lerp(-0.76, 0.76, u) * car.cabin[0][2], 0.105 * t - 0.085).add(v(0, 0.004 + (t > 0.1 && t < 0.9 ? 0.004 : 0), 0)), up);
      for (const side of [-1, 1]) for (let i = 0; i < 9; i++) {
        batch.box('gap', '#050606', base(side * (0.14 + i * 0.042), -0.052).add(v(0, 0.009, 0)), [0.026, 0.002, 0.03]);
      }
    } else {
      for (let i = 1; i <= 9; i++) {
        const t = 0.17 + i * 0.066;
        batch.panel('metal', '#68655e', 14, 1, (u, h) => wind(lerp(0.09, 0.91, u), t + 0.003 * h, -0.004), outward);
      }
      if (car.id !== 'subaru') {
        batch.rod('trim', rubber, wind(0.5, 0.115, 0.01), wind(0.5, 0.115, 0.034), 0.016, 12);
        batch.rod('trim', rubber, wind(0.5, 0.12, 0.022), wind(0.79, 0.21, 0.012), 0.006);
        batch.rod('trim', '#101213', wind(0.56, 0.135, 0.006), wind(0.9, 0.24, 0.006), 0.006);
      }
    }
  }
  yield;
  batch.scope = 'cabin';
  yield* rallyInteriorSteps(car, batch, driver);
  batch.scope = 'exterior';
}

function* fascia(car, batch, s, end) {
  const front = end < 0,
    out = v(0, 0, end),
    z = end * s.half,
    [xs, ys] = front ? s.noseGrid() : tailGrid(car);
  const fill = (set, from, to, step) => {
    for (let x = from; x <= to + 1e-6; x += step) if (![...set].some((other) => Math.abs(other - x) < step * 0.3)) set.add(x);
    return along([...set].sort((a, b) => a - b));
  };
  const columns = fill(xs, -0.936, 0.936, 0.036), rows = fill(ys, 0.196, 0.9, 0.022);
  batch.panel(
    'paint',
    car.color,
    xs.size - 1,
    ys.size - 1,
    (u, t) => {
      const shelf = s.shelf(z), wanted = columns(u), x0 = clamp(wanted, -0.9, 0.9);
      let y = rows(t);
      const wide = s.side(1, z, Math.min(y, s.section(z)[1])).x, x = clamp(x0, -wide, wide);
      y = Math.min(y, s.crown(clamp(x, -shelf, shelf), z).y);
      // Beyond the corner it tucks in behind the flank.
      const p = s.face(end, x, y);
      return Math.abs(wanted) > 0.92 ? p.add(v(-Math.sign(x) * 0.003, 0, -end * 0.02)) : p;
    },
    out,
  );
  // The bumper turns under, down to the undertray.
  batch.panel('trim', '#1d2022', 30, 3, (u, t) => {
    const wide = s.side(1, z, 0.196).x - 0.004;
    return s.face(end, lerp(-wide, wide, u), 0.196).add(v(0, -0.012 * Math.sin(t * 1.57), -end * 0.34 * t));
  }, v(0, -1, end * 0.2));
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
  // Bars of the bonnet's own colour over a dark opening.
  const louvres = (x0, x1, z, pitch, count) => {
    for (let i = 0; i < count; i++)
      batch.panel('paint', car.color, 6, 4, (u, t) => hood(lerp(x0, x1, u), z + pitch * (i + 0.2 + 0.52 * t), 0.008 + 0.005 * Math.sin(Math.PI * t)), up);
  };
  const tailZ = car.cabin[0][0],
    noseZ = -s.half + 0.084;
  batch.seam((t) => hood(lerp(-0.8, 0.8, t) * s.shelf(noseZ), noseZ + 0.022, 0.0025), up);
  for (const sign of [-1, 1]) {
    batch.seam((t) => hood(sign * lerp(0.8, 0.87, t) * s.shelf(lerp(noseZ, tailZ, t)), lerp(noseZ + 0.022, tailZ, t), 0.0025), up);
    const pin = hood(sign * 0.76 * s.shelf(noseZ), noseZ + 0.16, 0.005);
    batch.rod('metal', '#acaeab', pin, pin.clone().add(v(0, 0.006, 0)), 0.019, 12);
    batch.rod(
      'trim',
      '#333a3a',
      pin.clone().add(v(-0.024, 0.01, -0.003)),
      pin.clone().add(v(0.023, 0.01, 0.004)),
      0.003,
    );
  }
  const strips = car.id === 'subaru' ? [] : car.stripes;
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
      louvres(sign * 0.354, sign * 0.501, -1.422, 0.047, 5);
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
      patch('trim', '#292d30', sign * inner, sign * outer, tailZ - 0.4, tailZ - 0.074, 0.0065);
      louvres(sign * (inner + 0.005), sign * (outer - 0.005), tailZ - 0.394, 0.0395, 8);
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

export function* makeBodySteps(car, batch, target, driver) {
  const s = bodyShape(car), house = greenhouse(car);
  const stations = s.flankStations(), station = along(stations), columns = stations.length - 1;
  const { crease } = s, round = s.edge / 0.05, climb = [];
  for (let i = 0; i <= 11; i++) climb.push(lerp(0.184, crease - 0.02, i / 11));
  climb.push(crease - 0.007, crease, crease + 0.007, crease + 0.02);
  // From the sill to the pressed edge at fixed heights, then up to the shoulder.
  const below = climb.length, rows = below + 8;
  const height = (z, t) => {
    const j = t * rows, shoulder = s.section(z)[1];
    // Where the wing is low the rows under the shoulder crowd together, in order.
    const at = (k) => (k < below ? Math.min(climb[k], shoulder - round * 0.055 - 0.002 * (below - k)) : shoulder - round * [0.055, 0.045, 0.034, 0.024, 0.0155, 0.009, 0.004, 0, 0][k - below]);
    const i = Math.min(rows - 1, Math.floor(j + 1e-6));
    return clamp(lerp(at(i), at(i + 1), j - i), s.lower(z), shoulder);
  };
  for (const sign of [-1, 1]) {
    const zone = sign > 0 ? 'right' : 'left';
    batch.panel(
      'flank',
      '#fff',
      columns,
      rows,
      (u, t) => s.side(sign, station(u), height(station(u), t)),
      v(sign, 0, 0),
      (u, t, p) => {
        const at = (station(u) + s.half) / car.length;
        return uvFor(zone, sign > 0 ? 1 - at : at, clamp((p.y - 0.15) / 0.75, 0.003, 0.995));
      },
    );
    yield;
    // Return the edge of each arch into the wheel well to give the panel real thickness.
    batch.panel(
      'trim',
      '#2a2d30',
      columns,
      2,
      (u, t) => {
        const z = station(u), p = s.side(sign, z, s.lower(z));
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
          return s.side(sign, z, car.wheelRadius + Math.sin(a) * radius + 0.001, -0.004);
        },
        0.0095,
        40,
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
      // Close the well towards the engine bay, or daylight shows through it.
      batch.panel(
        'trim',
        '#17191a',
        16,
        2,
        (u, t) => {
          const angle = lerp(-0.1, Math.PI + 0.1, u);
          return v(sign * (car.track / 2 - 0.26), car.wheelRadius + t * liner * Math.sin(angle), axle + t * liner * Math.cos(angle));
        },
        v(sign, 0, 0),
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
  // Neighbouring panels are sampled at different places. The last row of each
  // tucks in under the next one, so no light shows between them.
  const rolled = [0, 0.007, 0.015, 0.026, 0.038, 0.06].map((d) => 1 - d * round), columnsAcross = [1.01, ...rolled, 0.82, 0.68, 0.5, 0.25];
  const across = along([...columnsAcross.map((x) => -x), 0, ...columnsAcross.reverse()]);
  for (const [first, last, rows] of [
    [-s.half, car.cabin[0][0] + 0.07, 34],
    [car.cabin[3][0] - 0.07, s.half, 16],
  ]) {
    batch.panel(
      'paint',
      car.color,
      22,
      rows + 2,
      (u, t) => {
        const step = (t * (rows + 2) - 1) / rows, z = lerp(first, last, clamp(step, 0, 1)), a = across(u);
        const p = s.crown(clamp(a, -1, 1) * s.shelf(z), z);
        const under = Math.max(0, Math.abs(a) - 1) * 100 + (step < -1e-6 || step > 1 + 1e-6 ? 1 : 0);
        return p.add(v(-Math.sign(a) * (Math.abs(a) > 1 ? 0.003 : 0), -0.02 * Math.min(1, under), step < 0 ? 0.003 : step > 1 ? -0.003 : 0));
      },
      up,
    );
  }
  for (const sign of [-1, 1]) {
    // The bonnet and the boot part from the shoulders along a joint.
    for (const z of [car.cabin[0][0] + 0.069, car.cabin[3][0] - 0.069])
      batch.seam((t) => s.crown(sign * lerp(s.shelf(z) - 0.004, car.cabin[0][2] - 0.02, t), z).add(v(0, 0.0015, 0)), up, 0.006);
    batch.panel(
      'paint',
      car.color,
      10,
      40,
      (u, t) => {
        const front = car.cabin[0][0],
          rear = car.cabin[3][0],
          z = lerp(front + 0.068, rear - 0.068, t);
        // From just inside the wall of the cabin out to the flank.
        const inner = Math.abs(house.wall(sign)((z - front) / (rear - front), 0).x) - 0.02;
        const p = s.crown(sign * lerp(s.shelf(z), inner, Math.max(0, 1 - u / 0.9) ** 2), z);
        return u > 0.95 ? p.add(v(-sign * 0.003, -0.02, 0)) : p;
      },
      up,
    );
  }
  batch.box('trim', '#232629', v(0, 0.235, 0), [1.31, 0.082, car.length - 0.7]);
  yield;
  yield* fascia(car, batch, s, -1);
  yield;
  yield* fascia(car, batch, s, 1);
  yield;
  yield* cabin(car, batch, house, s, driver);
  yield;
  topDetails(car, batch, s);
  yield;
  return yield* batch.finishSteps(target);
}
