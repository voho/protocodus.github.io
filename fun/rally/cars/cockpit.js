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
// `driver` collects what the cockpit camera has to look past.
export function* rallyInteriorSteps(car, shell, driver) {
  const [baseF, roofF, roofR, baseR] = car.cabin;
  const seatTone = car.id === 'lancia' ? '#364e54' : car.id === 'subaru' ? '#35465c' : '#4b4b49';
  const suit = car.id === 'subaru' ? '#3d5171' : car.id === 'lancia' ? '#52677b' : '#62615a';
  const belt = car.id === 'audi' ? '#ac6742' : '#ab423a';
  let b = shell;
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
  b.box('trim', '#34383b', v(0, 1.184, roofF[0] + 0.048), [0.199, 0.04, 0.029]);
  b.box('lens', '#98a7a6', v(0, 1.184, roofF[0] + 0.065), [0.175, 0.027, 0.007]);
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
  canvas.height = 384;
  const c = canvas.getContext('2d');
  c.fillStyle = '#0b0d0e';
  c.fillRect(0, 0, 768, 384);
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
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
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
  const lining = '#565a59', dark = '#33383a';
  for (const s of [-1, 1]) {
    b.rod('trim', lining, post(baseF, s), post(roofF, s), 0.027, 10);
    b.rod('trim', lining, post(roofF, s), post(roofR, s), 0.026, 10);
    b.rod('trim', lining, post(roofR, s), post(baseR, s), 0.03, 10);
    b.rod('trim', dark, post(baseF, s), post(baseR, s), 0.024, 8);
    const middle = car.id === 'lancia' ? 0.497 : 0.65;
    b.rod('trim', lining, post(baseF, s).lerp(post(baseR, s), middle), post(roofF, s).lerp(post(roofR, s), middle), 0.026, 10);
  }
  b.rod('trim', lining, post(roofF, -1), post(roofF, 1), 0.024, 10);
  b.panel(
    'trim', '#74766f', 4, 4,
    (x, t) => post(roofF, -1).lerp(post(roofF, 1), x).lerp(post(roofR, -1).lerp(post(roofR, 1), x), t).add(v(0, 0.012, 0)),
    v(0, -1, 0),
  );
  // Binnacle, switch panel and the co-driver's trip meter.
  const seat = -0.323, face = v(seat, 0.915, baseF[0] + 0.302), tilt = -0.2;
  b.box('trim', dark, face.clone().add(v(0, -0.005, -0.075)), [0.33, 0.17, 0.14], [tilt, 0, 0]);
  b.box('trim', '#24282a', face.clone().add(v(0, 0.086, 0.005)), [0.35, 0.014, 0.2], [0.05, 0, 0]);
  const panel = v(0.02, 0.86, baseF[0] + 0.3);
  b.box('metal', '#666b6d', panel, [0.24, 0.13, 0.02], [tilt, 0, 0]);
  for (let i = 0; i < 6; i++) {
    const x = panel.x - 0.09 + 0.036 * i, y = panel.y + 0.032;
    b.rod('metal', '#c9cdcc', v(x, y, panel.z + 0.006), v(x, y + (i % 3 ? 0.012 : -0.012), panel.z + 0.032), 0.0045, 8);
    b.box('trim', ['#b5382b', '#33383a', '#33383a', '#c78b2c', '#33383a', '#3f7a4d'][i], v(x, y - 0.033, panel.z + 0.017), [0.022, 0.012, 0.006], [tilt, 0, 0]);
  }
  b.rod('trim', '#c2331f', panel.clone().add(v(0.09, -0.035, 0)), panel.clone().add(v(0.09, -0.041, 0.034)), 0.015, 14);
  const trip = v(0.33, 0.93, baseF[0] + 0.29);
  b.box('trim', dark, trip, [0.2, 0.085, 0.07], [tilt, 0, 0]);
  b.box('lens', '#7f8f86', trip.clone().add(v(0, 0.004, 0.034)), [0.165, 0.045, 0.006], [tilt, 0, 0]);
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
      wheel.rod('trim', color, onRim(from + ((to - from) * i) / steps), onRim(from + ((to - from) * (i + 1.04)) / steps), thick, 10);
  };
  ring(0.09, Math.PI * 2 - 0.09, '#2c2f30', 0.0155);
  ring(-0.09, 0.09, '#d9a92e', 0.0162);
  for (const angle of [-1.75, 1.75, Math.PI])
    for (const s of [-1, 1]) wheel.rod('metal', '#575d5f', onRim(angle + s * 0.35, 0.035, 0.0), onRim(angle + s * 0.05, rim - 0.008), 0.0065, 8);
  wheel.rod('metal', '#5d6365', onRim(0, 0, -0.03), onRim(0, 0, 0.004), 0.046, 24);
  wheel.rod('trim', '#a83227', onRim(0, 0, 0.004), onRim(0, 0, 0.014), 0.027, 20);
  const wheelPivot = hinge(wheel, hub, group);

  const glove = '#3d4347', suit = car.id === 'subaru' ? '#3d5171' : car.id === 'lancia' ? '#52677b' : '#62615a';
  const gloves = new Coachwork(materials, 'cockpit'), wrists = [], arms = [];
  for (const s of [-1, 1]) {
    const hold = s * 1.3;
    const palm = onRim(hold, rim + 0.014, 0.014);
    cushion(gloves, 'trim', glove, palm.x, palm.y, palm.z, 0.03, 0.046, 0.03, lean);
    for (let i = 0; i < 4; i++) {
      const a = hold + s * (0.17 - i * 0.115);
      gloves.rod('trim', i % 2 ? '#4c5357' : glove, onRim(a, rim + 0.02, 0.02), onRim(a, rim + 0.014, -0.02), 0.0115, 8);
      gloves.rod('trim', glove, onRim(a, rim + 0.014, -0.02), onRim(a, rim - 0.018, -0.016), 0.0105, 8);
      gloves.rod('trim', glove, onRim(a, rim + 0.02, 0.02), onRim(a, rim - 0.002, 0.024), 0.0115, 8);
    }
    gloves.rod('trim', glove, onRim(hold - s * 0.1, rim + 0.005, 0.024), onRim(hold - s * 0.36, rim - 0.004, 0.02), 0.012, 8, 0.0095);
    const wrist = onRim(hold + s * 0.12, rim + 0.03, 0.045), elbow = v(seat + s * 0.27, 0.74, 0.02);
    const sleeve = new Coachwork(materials, 'cockpit'), at = (t) => wrist.clone().lerp(elbow, t);
    sleeve.rod('trim', glove, at(-0.1), at(0.17), 0.031, 12, 0.037);
    sleeve.rod('trim', suit, at(0.13), at(1.05), 0.041, 14, 0.055);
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
  dials.add(new THREE.Mesh(new THREE.PlaneGeometry(dialArea.width, dialArea.height), faceMaterial));
  const needleMaterial = new THREE.MeshStandardMaterial({ color: 0xff4a1c, emissive: 0xff3a10, emissiveIntensity: 0.9 });
  const onFace = (x, y, z) => v((x / 768 - 0.5) * dialArea.width, (0.5 - y / 384) * dialArea.height, z);
  const needles = [tach, turbo].map(({ x, y, r }) => {
    const long = (r / 768) * dialArea.width, shape = new THREE.BoxGeometry(long * 1.15, 0.0032, 0.0015);
    shape.translate(long * 0.425, 0, 0);
    const needle = new THREE.Mesh(shape, needleMaterial);
    needle.position.copy(onFace(x, y, 0.004));
    dials.add(needle);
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
  const shiftMaterial = new THREE.MeshStandardMaterial({ color: 0x401008, emissive: 0xff2a0a, emissiveIntensity: 0 });
  const shiftLight = new THREE.Mesh(new THREE.SphereGeometry(0.007, 12, 8), shiftMaterial);
  shiftLight.position.copy(onFace(410, 52, 0.003));
  dials.add(shiftLight);
  group.add(dials);

  const turn = new THREE.Quaternion(), wrist = v(), pull = v();
  let shownGear;
  return {
    group,
    // Where the driver's eyes are, in body coordinates.
    eye: v(seat, 1.112, Math.min(-0.02, hub.z + 0.42)),
    update({ steer, rpm, boost, gear }) {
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
    textures: [print, digitMap],
    dispose() {
      for (const item of [faceMaterial, needleMaterial, digitMaterial, shiftMaterial, print, digitMap]) item.dispose();
    },
  };
}
