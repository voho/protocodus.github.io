import * as THREE from 'three';
import { Coachwork, v } from './mesh.js';
import { redlineOf } from '../physics.js';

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
// One flocked moulding from the windscreen to the knees.
function dashboard(b, car, color) {
  const [front] = car.cabin;
  const profile = [[0.03, 0], [0.036, 0.1], [0.034, 0.2], [0.024, 0.252], [0.002, 0.276], [-0.045, 0.282], [-0.1, 0.284], [-0.15, 0.3], [-0.2, 0.29]];
  const moulding = new THREE.CatmullRomCurve3(profile.map(([y, z]) => v(0, front[1] + y, front[0] + z)));
  b.panel('flock', color, 14, 22, (u, t) => {
    const x = 2 * u - 1;
    return moulding.getPoint(t).add(v(x * (front[2] - 0.03), 0, 0.03 * x * x * t));
  }, v(0, 0.6, 1));
}
// `driver` collects what the cockpit camera has to look past.
export function* rallyInteriorSteps(car, shell, driver) {
  const [baseF, roofF, roofR, baseR] = car.cabin;
  const seatTone = car.id === 'lancia' ? '#364e54' : car.id === 'subaru' ? '#35465c' : '#4b4b49';
  const suit = car.id === 'subaru' ? '#3d5171' : car.id === 'lancia' ? '#52677b' : '#62615a';
  const belt = car.id === 'audi' ? '#ac6742' : '#ab423a';
  let b = shell;
  b.box('trim', '#363a3a', v(0, 0.432, 0.04), [1.38, 0.072, 2.32]);
  dashboard(driver, car, '#3a3e40');
  b.box('trim', '#2d3234', v(0, 0.485, 0.0), [0.22, 0.1, 1.06]);
  b.rod('metal', '#828487', v(0.047, 0.521, -0.069), v(0.049, 0.67, -0.122), 0.011, 9);
  cushion(b, 'trim', '#282c2f', 0.049, 0.68, -0.122, 0.022, 0.022, 0.022);
  for (const s of [-1, 1]) {
    yield;
    const x = s * 0.323,
      z = s === -1 ? 0.083 : 0.109;
    b = s < 0 ? driver : shell;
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
    b = shell;
    const archX = s * 0.57;
    const bar = '#787f80';
    b.rod('metal', bar, v(s * 0.637, 0.54, 0.46), v(archX, 1.21, 0.49), 0.019, 10);
    b.rod('metal', bar, v(archX, 1.21, 0.49), v(s * 0.56, 1.227, roofF[0] + 0.115), 0.019, 10);
    // The driver looks past this bar, so it goes with them.
    (s < 0 ? driver : shell).rod('metal', bar, v(s * 0.56, 1.227, roofF[0] + 0.115), v(s * 0.648, 0.55, baseF[0] + 0.094), 0.019, 10);
    b.rod('metal', bar, v(archX, 1.21, 0.49), v(s * 0.53, 0.633, baseR[0] - 0.248), 0.019, 10);
    b.rod('metal', '#828687', v(archX, 1.21, 0.49), v(-s * 0.53, 0.634, baseR[0] - 0.25), 0.016, 8);
  }
  b.rod('metal', '#83898b', v(-0.57, 1.21, 0.49), v(0.57, 1.21, 0.49), 0.018, 10);
  b.rod('metal', '#787e80', v(-0.564, 0.686, 0.76), v(0.564, 0.686, 0.76), 0.018, 10);
  b.box('trim', '#484b4a', v(0, 0.605, baseR[0] - 0.26), [1.25, 0.078, 0.55], [-0.035, 0, 0]);
  b = driver;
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
  b = shell;
  b.rod('trim', '#34383a', v(0, 1.267, roofF[0] + 0.008), v(0, 1.184, roofF[0] + 0.048), 0.008);
  b.block('trim', '#26292b', v(0, 1.184, roofF[0] + 0.048), [0.212, 0.052, 0.03], 0.012);
  b.block('mirror', '#ffffff', v(0, 1.184, roofF[0] + 0.062), [0.196, 0.038, 0.007], 0.003);
}

// A part that turns about `at`. Its vertices stay in body coordinates, where
// the paint shaders look up dirt and wear.
function hinge(batch, at, parent) {
  const pivot = new THREE.Group();
  batch.finish(pivot);
  for (const mesh of pivot.children) {
    mesh.position.copy(at).negate();
    mesh.castShadow = false;
  }
  pivot.position.copy(at);
  parent.add(pivot);
  return pivot;
}

// The windscreen as a flat plane: where it starts, its two axes in metres, its
// size, and the wipers. The rain on the glass is drawn by postprocess.js.
export function windscreen(car) {
  const [base, roof] = car.cabin;
  const origin = v(0, base[1], base[0] - 0.045), up = v(0, roof[1], roof[0] - 0.02).sub(origin);
  const length = up.length();
  up.divideScalar(length);
  return {
    origin, up, length,
    right: v(1, 0, 0),
    halves: [base[2], roof[2]],
    pivots: [[-0.44, 0.02], [0.1, 0.02]],
    reach: [0.1, 0.53],
    sweep: 1.72,
    period: 1.5,
  };
}

export function makeWipers(car, materials) {
  const screen = windscreen(car), group = new THREE.Group();
  group.name = 'Wipers';
  const axis = screen.right.clone().cross(screen.up);
  const arms = screen.pivots.map(([x, y]) => {
    const at = screen.origin.clone().addScaledVector(screen.right, x).addScaledVector(screen.up, y).addScaledVector(axis, 0.012);
    const along = (r, lift) => at.clone().addScaledVector(screen.right, r).addScaledVector(axis, lift);
    const b = new Coachwork(materials);
    b.rod('trim', '#23272a', along(0, 0), along(0.33, 0.016), 0.0065);
    b.rod('trim', '#171a1c', along(screen.reach[0], 0.004), along(screen.reach[1], 0.004), 0.006);
    return hinge(b, at, group);
  });
  return {
    group,
    screen,
    // `time` in seconds, or null to park the blades.
    update(time) {
      const angle = time === null ? 0 : screen.sweep * (0.5 - 0.5 * Math.cos((2 * Math.PI * time) / screen.period));
      for (const arm of arms) arm.quaternion.setFromAxisAngle(axis, angle);
    },
  };
}

const dialArea = { width: 0.29, height: 0.145 };
function dialFace(redline) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 512;
  const c = canvas.getContext('2d');
  c.fillStyle = '#0b0d0e';
  c.fillRect(0, 0, 768, 512);
  function dial(x, y, r, from, to, marks, labels, danger) {
    c.lineCap = 'butt';
    c.strokeStyle = '#3a4043';
    c.lineWidth = 5;
    c.beginPath();
    c.arc(x, y, r + 9, 0, 7);
    c.stroke();
    c.strokeStyle = '#e8402c';
    c.lineWidth = 12;
    c.beginPath();
    c.arc(x, y, r - 7, from + (to - from) * danger, to);
    c.stroke();
    for (let i = 0; i <= marks; i++) {
      const a = from + ((to - from) * i) / marks, long = i % 2 ? 14 : 28;
      c.strokeStyle = '#fffbea';
      c.lineWidth = i % 2 ? 3 : 6;
      c.beginPath();
      c.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      c.lineTo(x + Math.cos(a) * (r - long), y + Math.sin(a) * (r - long));
      c.stroke();
    }
    c.fillStyle = '#fffbea';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `600 ${Math.round(r * 0.24)}px sans-serif`;
    labels.forEach((label, i) => {
      const a = from + ((to - from) * i) / (labels.length - 1);
      c.fillText(label, x + Math.cos(a) * r * 0.66, y + Math.sin(a) * r * 0.66);
    });
  }
  dial(210, 200, 160, tach.from, tach.to, 18, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], redline / 9000);
  dial(610, 132, 98, turbo.from, turbo.to, 8, ['0', '', '1', '', '2'], 0.85);
  c.font = '500 22px sans-serif';
  c.fillText('rpm × 1000', 210, 318);
  c.fillText('bar', 610, 196);
  // Labels under the switches.
  c.fillStyle = '#d8d9d2';
  c.font = '600 30px sans-serif';
  ['IGN', 'FUEL', 'FAN', 'LAMP', 'WIPE', 'HEAT'].forEach((label, i) => c.fillText(label, 64 + i * 128, 450));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
const tach = { from: Math.PI * 0.75, to: Math.PI * 2.25, x: 210, y: 200, r: 142 };
const turbo = { from: Math.PI * 0.75, to: Math.PI * 2.25, x: 610, y: 132, r: 84 };

// The driver's place, drawn only for the cockpit camera: trim on the inside of
// the bodywork, working instruments, and hands on a wheel that turns.
export function makeDriversView(car, materials) {
  const [baseF, roofF, roofR, baseR] = car.cabin;
  const group = new THREE.Group();
  group.name = 'Cockpit';
  group.visible = false;
  const b = new Coachwork(materials, 'cockpit');
  const post = (station, s, inset = 0.02) => v(s * (station[2] - inset), station[1] - inset * 0.6, station[0] + 0.012);
  const lining = '#303435', dark = '#1f2325';
  for (const s of [-1, 1]) {
    b.rod('suede', lining, post(baseF, s), post(roofF, s), 0.027, 14);
    b.rod('suede', lining, post(roofF, s), post(roofR, s), 0.026, 14);
    b.rod('suede', lining, post(roofR, s), post(baseR, s), 0.03, 14);
    b.rod('flock', dark, post(baseF, s), post(baseR, s), 0.024, 12);
    const middle = car.id === 'lancia' ? 0.497 : 0.65;
    b.rod('suede', lining, post(baseF, s).lerp(post(baseR, s), middle), post(roofF, s).lerp(post(roofR, s), middle), 0.026, 14);
    // Ties hold the padding on the pillar.
    for (const t of [0.24, 0.5, 0.76]) {
      const at = (d) => post(baseF, s).lerp(post(roofF, s), t + d);
      b.rod('trim', '#101213', at(-0.004), at(0.004), 0.0285, 14);
    }
    // Door card: padding on top, a bare sheet below with its rivets, and a strap.
    const sill = (u) => post(baseF, s, 0.035).lerp(post(baseR, s, 0.035), u);
    const card = (from, to, bulge) => (u, t) => sill(u).add(v(-s * bulge * Math.sin(Math.PI * t), -from - (to - from) * t, 0));
    b.panel('flock', dark, 8, 6, card(0, 0.1, 0.03), v(-s, 0.2, 0));
    b.panel('metal', '#6d7274', 8, 6, card(0.1, 0.42, 0.012), v(-s, 0, 0));
    for (let i = 0; i < 9; i++) {
      const p = sill(0.06 + i * 0.07).add(v(-s * 0.004, -0.122, 0));
      b.rod('metal', '#a8adad', p, p.clone().add(v(-s * 0.004, 0, 0)), 0.006, 10);
    }
    const strapAt = sill(0.42).add(v(-s * 0.02, -0.15, 0));
    b.block('suede', '#a8312a', strapAt, [0.008, 0.03, 0.17], 0.0035);
  }
  b.rod('suede', lining, post(roofF, -1), post(roofF, 1), 0.024, 14);
  b.panel(
    'flock', '#5d605c', 4, 4,
    (x, t) => post(roofF, -1).lerp(post(roofF, 1), x).lerp(post(roofR, -1).lerp(post(roofR, 1), x), t).add(v(0, 0.012, 0)),
    v(0, -1, 0),
  );
  dashboard(b, car, '#1d2022');
  // Binnacle, switch panel and the co-driver's trip meter.
  const seat = -0.323, face = v(seat, 0.915, baseF[0] + 0.322), tilt = -0.2;
  b.block('flock', dark, face.clone().add(v(0, -0.005, -0.077)), [0.335, 0.176, 0.15], 0.022, [tilt, 0, 0]);
  for (const s of [-1, 1]) b.block('flock', dark, face.clone().add(v(s * 0.163, 0.004, -0.002)), [0.018, 0.164, 0.07], 0.008, [tilt, 0, 0]);
  b.block('flock', dark, face.clone().add(v(0, 0.085, -0.03)), [0.35, 0.024, 0.15], 0.011, [0.05, 0, 0]);
  const panel = v(0.02, 0.845, baseF[0] + 0.305);
  b.block('metal', '#5b6062', panel, [0.25, 0.14, 0.02], 0.007, [tilt, 0, 0]);
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const p = panel.clone().add(v(x * 0.114, y * 0.059, 0.009 + y * 0.012));
    b.rod('metal', '#b9bebd', p, p.clone().add(v(0, 0, 0.004)), 0.004, 10);
  }
  for (let i = 0; i < 6; i++) {
    const x = panel.x - 0.095 + 0.038 * i, y = panel.y + 0.034, z = panel.z + 0.013;
    b.rod('metal', '#8e9493', v(x, y, z - 0.004), v(x, y, z + 0.005), 0.008, 6);
    b.rod('metal', '#d5d9d8', v(x, y, z), v(x, y + (i % 3 ? 0.01 : -0.01), z + 0.024), 0.0026, 10, 0.0042);
    b.block('trim', ['#b5382b', '#33383a', '#33383a', '#c78b2c', '#33383a', '#3f7a4d'][i], v(x, y - 0.04, z - 0.002), [0.024, 0.015, 0.012], 0.004, [tilt, 0, 0]);
  }
  b.rod('trim', '#c2331f', panel.clone().add(v(0.09, -0.042, 0)), panel.clone().add(v(0.09, -0.048, 0.034)), 0.015, 18);
  const trip = v(0.33, 0.915, baseF[0] + 0.27);
  b.block('trim', dark, trip, [0.21, 0.095, 0.075], 0.014, [tilt, 0, 0]);
  b.finish(group);

  const hub = v(seat, 0.862, baseF[0] + 0.44), rim = 0.168, lean = -0.34;
  const axis = v(0, Math.sin(-lean), Math.cos(lean));
  // A point on the wheel, clockwise from the top as the driver sees it.
  const onRim = (angle, r = rim, out = 0) =>
    v(Math.sin(angle) * r, Math.cos(angle) * r, out).applyAxisAngle(v(1, 0, 0), lean).add(hub);
  const wheel = new Coachwork(materials, 'cockpit');
  const ring = (from, to, color, thick) => {
    const steps = Math.ceil((to - from) * 14);
    for (let i = 0; i < steps; i++)
      wheel.rod('suede', color, onRim(from + ((to - from) * i) / steps), onRim(from + ((to - from) * (i + 1.04)) / steps), thick, 10);
  };
  ring(0.09, Math.PI * 2 - 0.09, '#26292a', 0.0155);
  ring(-0.09, 0.09, '#d9a92e', 0.0162);
  // Three flat black spokes, each with a row of holes.
  for (const angle of [-1.75, 1.75, Math.PI]) {
    const spoke = (u, t) => onRim(angle + (u - 0.5) * (0.62 - 0.46 * t) * (1 - 0.35 * Math.sin(Math.PI * t)), 0.034 + (rim - 0.044) * t, 0.004 - 0.012 * (1 - t));
    wheel.panel('metal', '#2f3335', 6, 8, spoke, axis);
    wheel.panel('metal', '#2f3335', 6, 8, spoke, axis.clone().negate());
    for (let i = 0; i < 3; i++) {
      const r = 0.066 + 0.029 * i, size = 0.0086 - 0.0012 * i, lift = 0.004 - 0.012 * (1 - (r - 0.034) / (rim - 0.044));
      wheel.rod('metal', '#74797a', onRim(angle, r, lift - 0.001), onRim(angle, r, lift + 0.0012), size + 0.0016, 16);
      wheel.rod('gap', '#08090a', onRim(angle, r, lift - 0.0015), onRim(angle, r, lift + 0.0017), size, 16);
    }
  }
  wheel.rod('metal', '#3c4143', onRim(0, 0, -0.03), onRim(0, 0, 0.002), 0.046, 28);
  for (let i = 0; i < 6; i++) wheel.rod('metal', '#b9bebd', onRim(i * 1.047 + 0.5, 0.037, 0.001), onRim(i * 1.047 + 0.5, 0.037, 0.005), 0.0042, 6);
  wheel.rod('trim', '#a83227', onRim(0, 0, 0.004), onRim(0, 0, 0.014), 0.027, 20);
  const wheelPivot = hinge(wheel, hub, group);

  const glove = '#3d4347', suit = car.id === 'subaru' ? '#3d5171' : car.id === 'lancia' ? '#52677b' : '#62615a';
  const accent = car.id === 'subaru' ? '#b9a13a' : car.id === 'lancia' ? '#a3372f' : '#a86a35';
  const gloves = new Coachwork(materials, 'cockpit'), wrists = [], arms = [];
  // A finger bone with round ends.
  const bone = (color, a, b, thick) => {
    gloves.rod('suede', color, a, b, thick, 12);
    for (const p of [a, b]) cushion(gloves, 'suede', color, p.x, p.y, p.z, thick * 1.03, thick * 1.03, thick * 1.03);
  };
  for (const s of [-1, 1]) {
    const hold = s * 1.3;
    const palm = onRim(hold, rim + 0.014, 0.014);
    cushion(gloves, 'suede', glove, palm.x, palm.y, palm.z, 0.03, 0.046, 0.03, lean);
    for (let i = 0; i < 4; i++) {
      const a = hold + s * (0.17 - i * 0.115), knuckle = onRim(a, rim + 0.02, 0.021);
      bone(glove, knuckle, onRim(a, rim + 0.016, -0.018), 0.0112);
      bone(glove, onRim(a, rim + 0.016, -0.018), onRim(a, rim - 0.018, -0.016), 0.0102);
      bone(glove, knuckle, onRim(a, rim - 0.002, 0.024), 0.0112);
      // Padding on the knuckles.
      cushion(gloves, 'suede', '#23282b', ...onRim(a, rim + 0.024, 0.026), 0.0098, 0.0086, 0.0098, lean);
    }
    bone(glove, onRim(hold - s * 0.1, rim + 0.005, 0.024), onRim(hold - s * 0.36, rim - 0.004, 0.02), 0.0115);
    const wrist = onRim(hold + s * 0.12, rim + 0.03, 0.045), elbow = v(seat + s * 0.27, 0.74, 0.02);
    const sleeve = new Coachwork(materials, 'cockpit'), at = (t) => wrist.clone().lerp(elbow, t);
    const run = elbow.clone().sub(wrist).normalize(), across = v(1, 0, 0).cross(run).normalize(), over = run.clone().cross(across);
    // The cuff of the glove with its strap, then the sleeve, gathered at the
    // wrist and creased towards the elbow.
    const tube = (finish, color, from, to, steps, radius) => {
      for (const half of [0, Math.PI])
        sleeve.panel(finish, color, 14, steps, (u, t) => {
          const a = half + u * Math.PI, r = radius(t, a);
          return at(from + (to - from) * t).addScaledVector(across, Math.cos(a) * r).addScaledVector(over, Math.sin(a) * r);
        }, across.clone().multiplyScalar(Math.cos(half + Math.PI / 2)).addScaledVector(over, Math.sin(half + Math.PI / 2)));
    };
    tube('suede', glove, -0.1, 0.18, 6, (t) => 0.031 + 0.007 * t);
    tube('suede', accent, 0.06, 0.12, 2, () => 0.0365);
    tube('cloth', suit, 0.14, 1.05, 60, (t, a) => {
      const gather = 0.0032 * Math.exp(-t * 9) * Math.sin(t * 130), rim = 0.002 * THREE.MathUtils.smoothstep(t, 0, 0.02);
      const crease = Math.sin(t * 21 + 1.5 * Math.sin(a * 2 + t * 5 + s) + a) * Math.sin(t * 9 + a * 1.5 - s);
      return 0.0385 + rim + 0.016 * t + gather + 0.0042 * crease * (0.25 + t);
    });
    wrists.push(wrist);
    arms.push({ pivot: hinge(sleeve, wrist, group), elbow, rest: elbow.clone().sub(wrist).normalize() });
  }
  const hands = hinge(gloves, hub, group);

  // The dials light themselves a little, so they can be read at night.
  const dials = new THREE.Group();
  dials.position.copy(face).add(v(0, -0.002, 0.001));
  dials.rotation.x = tilt;
  const print = dialFace(redlineOf(car.id));
  const lit = (map, strength) => new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: strength, roughness: 0.6 });
  const faceMaterial = lit(print, 0.22);
  // The lower quarter of the print holds the labels of the switches.
  const printed = (width, height, bottom, top) => {
    const shape = new THREE.PlaneGeometry(width, height), { uv } = shape.attributes;
    for (let i = 0; i < 4; i++) uv.setY(i, uv.getY(i) ? top : bottom);
    return new THREE.Mesh(shape, faceMaterial);
  };
  dials.add(printed(dialArea.width, dialArea.height, 0.25, 1));
  const labels = printed(0.228, 0.0127, 0.092, 0.148);
  labels.position.copy(panel).add(v(0, 0.013, 0.0135));
  labels.rotation.x = tilt;
  group.add(labels);
  const needleMaterial = new THREE.MeshStandardMaterial({ color: 0xff4a1c, emissive: 0xff3a10, emissiveIntensity: 0.9 });
  const bezelMaterial = new THREE.MeshStandardMaterial({ color: 0x9aa0a2, metalness: 0.85, roughness: 0.34 });
  const onFace = (x, y, z) => v((x / 768 - 0.5) * dialArea.width, (0.5 - y / 384) * dialArea.height, z);
  const needles = [tach, turbo].map(({ x, y, r }) => {
    const long = (r / 768) * dialArea.width, shape = new THREE.BoxGeometry(long * 1.15, 0.0032, 0.0015);
    shape.translate(long * 0.425, 0, 0);
    const needle = new THREE.Mesh(shape, needleMaterial);
    needle.position.copy(onFace(x, y, 0.004));
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(((r + 32) / 768) * dialArea.width, 0.0026, 8, 48), bezelMaterial);
    bezel.position.copy(onFace(x, y, 0.001));
    dials.add(needle, bezel);
    return needle;
  });
  const digit = document.createElement('canvas');
  digit.width = digit.height = 96;
  const pen = digit.getContext('2d'), digitMap = new THREE.CanvasTexture(digit);
  digitMap.colorSpace = THREE.SRGBColorSpace;
  const digitMaterial = lit(digitMap, 0.9);
  const gearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.036, 0.036), digitMaterial);
  gearPlate.position.copy(onFace(410, 158, 0.002));
  dials.add(gearPlate);
  // The trip meter counts the kilometres of the stage.
  const odometer = document.createElement('canvas');
  odometer.width = 256;
  odometer.height = 80;
  const counter = odometer.getContext('2d'), tripMap = new THREE.CanvasTexture(odometer);
  tripMap.colorSpace = THREE.SRGBColorSpace;
  const tripMaterial = lit(tripMap, 0.7);
  const tripFace = new THREE.Mesh(new THREE.PlaneGeometry(0.176, 0.055), tripMaterial);
  tripFace.position.copy(trip).add(v(0, 0.0055, 0.0385));
  tripFace.rotation.x = tilt;
  group.add(tripFace);
  const shiftMaterial = new THREE.MeshStandardMaterial({ color: 0x401008, emissive: 0xff2a0a, emissiveIntensity: 0 });
  const shiftLight = new THREE.Mesh(new THREE.SphereGeometry(0.007, 12, 8), shiftMaterial);
  shiftLight.position.copy(onFace(410, 52, 0.003));
  dials.add(shiftLight);
  group.add(dials);

  const turn = new THREE.Quaternion(), wrist = v(), pull = v();
  let shownGear, shownTrip;
  return {
    group,
    // Where the driver's eyes are, in body coordinates.
    eye: v(seat, 1.112, Math.min(-0.02, hub.z + 0.42)),
    update({ steer, rpm, boost, gear, distance }) {
      const angle = -steer * 6.5;
      wheelPivot.quaternion.setFromAxisAngle(axis, angle);
      // Past a comfortable reach the wheel slides through the gloves.
      turn.setFromAxisAngle(axis, THREE.MathUtils.clamp(angle, -1.5, 1.5));
      hands.quaternion.copy(turn);
      arms.forEach(({ pivot, elbow, rest }, i) => {
        wrist.copy(wrists[i]).sub(hub).applyQuaternion(turn).add(hub);
        pivot.position.copy(wrist);
        pivot.quaternion.setFromUnitVectors(rest, pull.copy(elbow).sub(wrist).normalize());
      });
      needles[0].rotation.z = -(tach.from + (tach.to - tach.from) * Math.min(1, rpm / 9000));
      needles[1].rotation.z = -(turbo.from + (turbo.to - turbo.from) * 0.8 * boost);
      shiftMaterial.emissiveIntensity = rpm > redlineOf(car.id) * 0.92 ? 9 : 0;
      const kilometres = (Math.max(0, distance) / 1000).toFixed(2);
      if (kilometres !== shownTrip) {
        shownTrip = kilometres;
        counter.fillStyle = '#10150f';
        counter.fillRect(0, 0, 256, 80);
        counter.fillStyle = '#b9e08a';
        counter.font = '700 60px monospace';
        counter.textAlign = 'right';
        counter.textBaseline = 'middle';
        counter.fillText(kilometres, 186, 43);
        counter.font = '600 26px sans-serif';
        counter.fillText('km', 242, 53);
        tripMap.needsUpdate = true;
      }
      if (gear === shownGear) return;
      shownGear = gear;
      pen.fillStyle = '#0b0d0e';
      pen.fillRect(0, 0, 96, 96);
      pen.fillStyle = '#ffb43a';
      pen.font = '700 84px sans-serif';
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.fillText(gear < 0 ? 'R' : String(gear), 48, 52);
      digitMap.needsUpdate = true;
    },
    textures: [print, digitMap, tripMap],
    dispose() {
      for (const item of [bezelMaterial, faceMaterial, needleMaterial, digitMaterial, tripMaterial, shiftMaterial, print, digitMap, tripMap]) item.dispose();
    },
  };
}
