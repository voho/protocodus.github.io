// The two people in the car and their seats, in metres.
import * as THREE from 'three';
import { v } from './mesh.js';

const { lerp, smoothstep, clamp } = THREE.MathUtils;
const TAU = Math.PI * 2;

// What the crew of each car wears.
export const teamwear = {
  subaru: { suit: '#3d5171', accent: '#b9a13a', helmet: '#e6e4d7', stripe: '#2f5fae', belt: '#ab423a' },
  lancia: { suit: '#52677b', accent: '#a3372f', helmet: '#e6e4d7', stripe: '#3f596e', belt: '#ab423a' },
  audi: { suit: '#62615a', accent: '#a86a35', helmet: '#d9d5c6', stripe: '#8a3b2c', belt: '#ac6742' },
  mitsubishi: { suit: '#6a2f2f', accent: '#d8d2c2', helmet: '#e6e4d7', stripe: '#b3262a', belt: '#2f3a55' },
  peugeot: { suit: '#3f5a86', accent: '#d2b23a', helmet: '#e6e4d7', stripe: '#2a4c92', belt: '#ab423a' },
};
const glove = '#3d4347', balaclava = '#d2cfc4';

export function cushion(b, mat, color, x, y, z, w, h, d, tilt = 0) {
  const g = new THREE.SphereGeometry(1, 16, 10);
  g.scale(w, h, d);
  g.rotateX(tilt);
  g.translate(x, y, z);
  b.put(g, mat, color);
}

// A soft tube through `points`. `shape(t, a)` is its half width and half depth
// at t along it, `wide` the direction that the width points in.
function limb(b, mat, color, points, wide, shape, steps = 14, sides = 14) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal'), rings = [];
  for (let i = 0; i <= steps; i++) {
    const run = curve.getTangentAt(i / steps), across = wide.clone().addScaledVector(run, -wide.dot(run)).normalize();
    rings.push([curve.getPointAt(i / steps), across, run.cross(across)]);
  }
  // In two halves, because one panel can only face one way.
  for (const half of [0, Math.PI])
    b.panel(mat, color, sides / 2, steps, (u, t) => {
      const at = clamp(t, 0, 1) * steps, i = Math.min(steps - 1, Math.floor(at)), f = at - i, a = half + u * Math.PI;
      const [w, d] = shape(clamp(t, 0, 1), a), [p, across, over] = rings[i], [q, across1, over1] = rings[i + 1];
      return p.clone().lerp(q, f)
        .addScaledVector(across, Math.cos(a) * w * (1 - f)).addScaledVector(across1, Math.cos(a) * w * f)
        .addScaledVector(over, Math.sin(a) * d * (1 - f)).addScaledVector(over1, Math.sin(a) * d * f);
    }, rings[steps >> 1][2].clone().multiplyScalar(half ? -1 : 1));
}
// Reads a table of [t, a, b] rows as a smooth curve.
const table = (rows) => (t) => {
  let i = 1;
  while (i < rows.length - 1 && rows[i][0] < t) i++;
  const f = smoothstep(t, rows[i - 1][0], rows[i][0]);
  return [lerp(rows[i - 1][1], rows[i][1], f), lerp(rows[i - 1][2], rows[i][2], f)];
};

// A competition seat: one moulded shell with wings beside the hips, the
// shoulders and the head, and slots for the harness.
export function bucketSeat(b, x, z, tone) {
  const spine = new THREE.CatmullRomCurve3([v(0, 0.5, -0.4), v(0, 0.485, -0.18), v(0, 0.5, 0.0), v(0, 0.6, 0.1), v(0, 0.8, 0.155), v(0, 1.0, 0.2), v(0, 1.17, 0.215)]);
  const width = table([[0, 0.2, 0.05], [0.3, 0.215, 0.13], [0.45, 0.215, 0.17], [0.6, 0.225, 0.15], [0.74, 0.235, 0.13], [0.84, 0.15, 0.06], [0.92, 0.135, 0.075], [1, 0.11, 0.03]]);
  const shell = (lift) => (u, t) => {
    const s = 2 * u - 1, p = spine.getPoint(t), run = spine.getTangent(t), up = v(0, -run.z, run.y);
    if (up.y < 0) up.negate();
    if (t > 0.5) up.set(0, run.z, -run.y);
    const [half, wing] = width(t);
    // The wings turn forward out of the back.
    const fold = Math.max(0, Math.abs(s) - 0.62) / 0.38;
    const flat = clamp(Math.abs(s) / 0.62, 0, 1);
    p.x = Math.sign(s) * (half * 0.8 * flat + half * 0.2 * Math.sin(fold * 1.5)) * (1 - lift * 2);
    p.addScaledVector(up, wing * fold ** 1.4 + 0.02 * flat ** 2 + lift);
    return p.add(v(x, 0, z));
  };
  b.panel('trim', tone, 18, 26, shell(0.012), v(0, 0.3, -1));
  b.panel('trim', '#17191b', 18, 26, shell(-0.012), v(0, -0.3, 1));
  const inner = shell(0.012), outer = shell(-0.012);
  for (const side of [0, 1]) b.panel('trim', '#22262a', 1, 26, (u, t) => inner(side, t).lerp(outer(side, t), u), v(side ? 1 : -1, 0, 0));
  b.panel('trim', '#22262a', 18, 1, (u, t) => inner(u, 1).lerp(outer(u, 1), t), v(0, 1, 0));
  // Two stitched pads down the back, and one behind the head.
  for (const [from, to, half, side] of [[0.5, 0.73, 0.07, -1], [0.5, 0.73, 0.07, 1], [0.86, 0.97, 0.085, 0]]) {
    b.panel('trim', tone, 8, 8, (u, t) => {
      const s = 2 * u - 1, puff = 0.022 * Math.sqrt(Math.max(0, (1 - s ** 4) * (1 - (2 * t - 1) ** 4)));
      const at = spine.getPoint(lerp(from, to, t)), run = spine.getTangent(lerp(from, to, t));
      return at.add(v(x + side * 0.078 + s * half, 0, z)).addScaledVector(v(0, run.z, -run.y), 0.012 + puff);
    }, v(0, 0.2, -1));
  }
}

// An open helmet with a peak over a fireproof hood, sunglasses and the
// microphone of the intercom.
function head(b, at, { helmet, stripe, skin, nod = 0, turn = 0 }) {
  const pose = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(new THREE.Euler(nod, turn, 0, 'YXZ')), v(1, 1, 1));
  const facing = new THREE.Matrix4().extractRotation(pose);
  const place = (p) => p.applyMatrix4(pose), aim = (p) => p.applyMatrix4(facing);
  // `az` runs around the head from the face, `down` from the crown to the rim.
  const brow = (az) => lerp(1.32, 2.36, smoothstep(Math.abs(az), 0.72, 1.12)) - 0.16 * smoothstep(Math.abs(az), 1.9, 3);
  const shell = (az, theta, add = 0) => {
    const s = Math.sin(theta), c = Math.cos(theta), back = Math.cos(az) < 0 ? 1.06 : 1;
    // Fuller over the ears than a ball, and drawn in towards the neck.
    const full = Math.sign(s) * Math.abs(s) ** 0.86, neck = 1 - 0.2 * Math.max(0, -c) ** 2;
    return v(-Math.sin(az) * (0.117 + add) * full * neck, c * (0.131 + add), -Math.cos(az) * (0.139 + add) * back * full * neck);
  };
  const quarters = [-1, 1].flatMap((side) => [0, 1, 2, 3].map((i) => [side * i * Math.PI / 4, side * (i + 1) * Math.PI / 4]));
  for (const [a, e] of quarters) {
    const out = aim(shell((a + e) / 2, 1.2));
    b.panel('paint', helmet, 7, 16, (u, t) => place(shell(lerp(a, e, u), 0.02 + (brow(lerp(a, e, u)) - 0.02) * t)), out);
    // The rubber edge, and the dark lining behind it.
    b.panel('trim', '#1c1f21', 7, 3, (u, t) => {
      const az = lerp(a, e, u), c = Math.cos(t * Math.PI), s = Math.sin(t * Math.PI);
      return place(shell(az, brow(az) - 0.01 + 0.055 * s, -0.004 + 0.007 * c));
    }, out);
    b.panel('trim', '#121415', 7, 5, (u, t) => place(shell(lerp(a, e, u), brow(lerp(a, e, u)) * (1 - 0.6 * t), -0.011)), out.clone().negate());
  }
  // One broad stripe over the top between two thin ones, and a patch on each side.
  for (const [from, to, color] of [[-0.034, 0.034, stripe], [0.044, 0.053, '#1d2124'], [-0.053, -0.044, '#1d2124']])
    for (const half of [0, 1])
      b.panel('paint', color, 2, 14, (u, t) => {
        const theta = 0.02 + ((half ? 2.18 : 1.31) - 0.02) * t, p = shell(half ? Math.PI : 0, theta, 0.0012);
        p.x = lerp(from, to, u);
        p.multiplyScalar(1 - 0.5 * (p.x / 0.117) ** 2 * Math.sin(theta));
        p.x = lerp(from, to, u);
        return place(p);
      }, aim(v(0, 1, half ? 0.6 : -0.6)));
  for (const s of [-1, 1]) {
    b.panel('paint', stripe, 8, 2, (u, t) => place(shell(s * lerp(1.0, 2.7, u), lerp(1.32, 1.5 - 0.17 * u, t) + 0.12 * u, 0.0012)), aim(v(-s, 0, 0.3)));
    const ear = shell(s * 1.62, 1.86, 0.002), out = shell(s * 1.62, 1.86, 0.012);
    b.rod('trim', '#2a2e30', place(ear), place(out), 0.032, 18);
  }
  // The peak.
  for (const [lift, up] of [[0.003, 1], [-0.003, -1]])
    b.panel('trim', '#24282a', 14, 4, (u, t) => {
      const az = lerp(-0.74, 0.74, u), p = shell(az, 1.2, 0.001);
      const reach = 0.06 * Math.max(0, 1 - Math.abs(az / 0.74) ** 3.2) ** 0.7 * t;
      return place(p.add(v(-Math.sin(az) * reach * 0.25, lift - 0.3 * reach, -reach)));
    }, aim(v(0, up, 0)));
  // The hood: brow, nose, cheeks and chin under the cloth.
  const face = (az, y) => {
    const h = (y + 0.02) / 0.115, r = Math.sqrt(Math.max(0, 1 - Math.abs(h) ** 2.4)), front = Math.max(0, Math.cos(az));
    const x = Math.abs(Math.sin(az)) * 0.074 * r;
    const nose = 0.021 * smoothstep(y, 0.012, -0.022) * smoothstep(y, -0.05, -0.036) * Math.exp(-((x / 0.0125) ** 2));
    const chin = 0.011 * Math.exp(-(((y + 0.096) / 0.02) ** 2)) * Math.exp(-((x / 0.028) ** 2));
    const lips = 0.004 * Math.exp(-(((y + 0.064) / 0.012) ** 2)) * Math.exp(-((x / 0.024) ** 2));
    const socket = 0.007 * Math.exp(-(((y - 0.005) / 0.015) ** 2)) * Math.exp(-(((x - 0.031) / 0.018) ** 2));
    return v(-Math.sin(az) * 0.074 * r, y, -(0.098 * front * r + (nose + chin + lips - socket) * front) + (Math.cos(az) < 0 ? 0.08 * -Math.cos(az) * r : 0));
  };

  b.panel('suede', balaclava, 30, 24, (u, t) => place(face(lerp(-1.7, 1.7, u), lerp(-0.128, 0.06, t))), aim(v(0, 0, -1)));
  b.panel('trim', skin, 26, 8, (u, t) => place(face(lerp(-0.92, 0.92, u), lerp(-0.024, 0.03, t)).multiplyScalar(1.012)), aim(v(0, 0, -1)));
  // Sunglasses with a bent bar and arms back to the ears.
  for (const s of [-1, 1]) {
    b.panel('lens', '#15191b', 10, 6, (u, t) => {
      const x = lerp(0.006, 0.062, u), y = lerp(-0.017, 0.02, t) * (1 - 0.35 * u ** 3) + 0.002 - 0.004 * u;
      return place(v(s * x, y, -0.111 + 0.3 * x * x * 14 * 0.55));
    }, aim(v(s * 0.3, 0, -1)));
    b.rod('trim', '#101213', place(v(s * 0.062, 0.012, -0.102)), place(v(s * 0.078, 0.008, -0.03)), 0.0025, 6);
  }
  b.rod('trim', '#101213', place(v(-0.012, 0.014, -0.1125)), place(v(0.012, 0.014, -0.1125)), 0.0028, 6);
  // The microphone on its boom, at the corner of the mouth.
  const boom = [v(-0.112, -0.045, -0.012), v(-0.098, -0.075, -0.07), v(-0.056, -0.076, -0.112), v(-0.022, -0.068, -0.12)].map(place);
  for (let i = 1; i < boom.length; i++) b.rod('trim', '#17191a', boom[i - 1], boom[i], 0.0032, 7);
  const mic = boom[3];
  cushion(b, 'trim', '#101213', mic.x, mic.y, mic.z, 0.012, 0.01, 0.01);
}

function hand(b, palm, reach, across, curl) {
  // Four gloved fingers around whatever is held, and the thumb over it.
  cushion(b, 'trim', glove, palm.x, palm.y, palm.z, 0.03, 0.044, 0.03);
  for (let i = 0; i < 4; i++) {
    const root = palm.clone().addScaledVector(across, (i - 1.5) * 0.021).addScaledVector(reach, 0.018);
    const joint = root.clone().addScaledVector(reach, 0.03).addScaledVector(curl, 0.008);
    b.rod('trim', glove, root, joint, 0.0112, 8);
    b.rod('trim', glove, joint, joint.clone().addScaledVector(curl, 0.032).addScaledVector(reach, -0.012), 0.0105, 8, 0.009);
    cushion(b, 'trim', glove, joint.x, joint.y, joint.z, 0.0115, 0.0115, 0.0115);
  }
}

// `hands` are where the wrists end up: on the wheel or at the pace notes.
export function crewMember(b, car, x, z, { hands, skin, look }) {
  const wear = teamwear[car.id], { suit, accent } = wear, right = v(1, 0, 0);
  const spot = (dx, y, dz) => v(x + dx, y, z + dz);
  // Creases gather where the body bends.
  const crease = (t, a, depth) => depth * Math.sin(t * 34 + 2.2 * Math.sin(a * 2 + t * 6)) * Math.sin(t * 11 + a);
  const trunk = table([[0, 0.168, 0.12], [0.2, 0.166, 0.124], [0.45, 0.176, 0.128], [0.68, 0.19, 0.124], [0.82, 0.176, 0.104], [0.91, 0.128, 0.084], [0.97, 0.076, 0.07], [1, 0.064, 0.064]]);
  limb(b, 'cloth', suit, [spot(0, 0.5, -0.04), spot(0, 0.62, -0.03), spot(0, 0.76, 0.012), spot(0, 0.87, 0.045), spot(0, 0.95, 0.058), spot(0, 0.99, 0.056)], right, (t, a) => {
    const [w, d] = trunk(t), fold = crease(t, a, 0.003) * smoothstep(t, 0.8, 0.6);
    // Flatter than an ellipse over the chest and the back.
    const square = 1 + 0.08 * Math.sin(a * 2) ** 2;
    return [w * square + fold, d * square + fold];
  }, 30, 24);
  limb(b, 'cloth', accent, [spot(0, 0.957, 0.057), spot(0, 0.998, 0.054)], right, () => [0.0655, 0.0655], 2, 20);
  limb(b, 'suede', balaclava, [spot(0, 0.96, 0.056), spot(0, 1.03, 0.03)], right, () => [0.056, 0.058], 3, 16);
  for (const s of [-1, 1]) {
    const [wrist, reach] = hands(s), top = spot(s * 0.176, 0.892, 0.05);
    const elbow = top.clone().lerp(wrist, 0.52).add(v(s * 0.085, -0.115, 0.03));
    // From inside the shoulder over the arm to the glove.
    const sleeve = table([[0, 0.052, 0.05], [0.12, 0.067, 0.066], [0.3, 0.057, 0.058], [0.52, 0.049, 0.05], [0.62, 0.049, 0.048], [0.9, 0.037, 0.036], [1, 0.034, 0.033]]);
    const cuff = wrist.clone().lerp(elbow, 0.14), arm = [spot(s * 0.1, 0.905, 0.052), top, elbow, cuff];
    limb(b, 'cloth', suit, arm, v(0, 1, 0.3), (t, a) => sleeve(t).map((r) => r + crease(t * 1.3 + s, a, 0.0034) * smoothstep(t, 0.2, 0.4)), 26, 14);
    // A stripe down the outside of the sleeve.
    limb(b, 'trim', glove, [wrist.clone().lerp(elbow, 0.24), wrist], v(0, 1, 0.3), (t) => [0.041 - 0.009 * t, 0.04 - 0.009 * t], 4, 14);
    limb(b, 'trim', accent, [wrist.clone().lerp(elbow, 0.17), wrist.clone().lerp(elbow, 0.11)], v(0, 1, 0.3), () => [0.0392, 0.0382], 1, 14);
    hand(b, wrist.clone().addScaledVector(reach.along, 0.036), reach.along, reach.across, reach.curl);
    limb(b, 'cloth', suit, [spot(s * 0.09, 0.56, -0.02), spot(s * 0.115, 0.62, -0.24), spot(s * 0.13, 0.655, -0.42), spot(s * 0.13, 0.52, -0.62)], right, (t, a) => {
      const r = lerp(0.092, 0.062, t) + crease(t, a, 0.004);
      return [r, r];
    }, 16, 14);
    // The harness: over the shoulder to the buckle, and across the lap.
    const over = [spot(s * 0.07, 0.975, 0.16), spot(s * 0.072, 0.985, 0.075), spot(s * 0.078, 0.925, -0.052), spot(s * 0.066, 0.8, -0.118), spot(s * 0.03, 0.655, -0.156)];
    const web = new THREE.CatmullRomCurve3(over);
    b.panel('trim', wear.belt, 2, 18, (u, t) => web.getPoint(t).add(v((u - 0.5) * 0.05, 0, 0)), v(0, 0.35, -1));
    b.block('metal', '#a9adac', web.getPoint(0.62).add(v(0, 0, -0.006)), [0.058, 0.03, 0.012], 0.005, [-0.3, 0, 0]);
    b.panel('trim', wear.belt, 6, 2, (u, t) => spot(s * lerp(0.02, 0.185, u), lerp(0.62, 0.6, u) + (t - 0.5) * 0.05, -0.16 + 0.1 * u * u), v(0, 0.2, -1));
  }
  b.rod('metal', '#8f9593', spot(0, 0.64, -0.155), spot(0, 0.636, -0.175), 0.03, 16);
  // The names on the chest.
  b.panel('trim', '#dcd9ce', 3, 1, (u, t) => spot(lerp(0.108, 0.158, u), lerp(0.822, 0.84, t), -0.088 + 0.02 * u), v(0, 0, -1));
  head(b, spot(0, look.y, 0.012), { ...wear, ...look, skin });
}
