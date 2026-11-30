/* The crash simulation: a rider who comes off is fifteen jointed bodies and
   the bike a sixteenth, and what they do follows from mechanics alone.

   In free flight momentum follows gravity and angular momentum and energy
   do not grow, and a spinning rider flings his limbs out; the first frame
   is the last riding frame; a thousand random crashes on slopes up to 60%
   never pull a joint apart, bend one past a person's range, sink into the
   ground, gain energy or whip the head round, and none comes to rest with a
   wheel turning on the ground; a body comes to rest on grass and keeps
   sliding on scree; the bike cartwheels on its own, its wheels rolling and
   scrubbing; rider and bike collide with each other, with a steep bank and
   with a tree; impacts, the bike landing on its rider among them, are
   reported once; and all of it is deterministic.

   Everything is measured from what write() and save() hand out, with the
   joint geometry of JOINTS and the skeleton, never from the solver's own
   bookkeeping.

     node tests/ragdoll-check.mjs        (from fun/steil)
   RAGDOLL_CRASHES=n changes the number of random crashes (default 1000). */
import assert from 'node:assert/strict';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { createRagdoll, BODIES, JOINTS } from '../js/ragdoll.js';
import { RAGDOLL, BIKE, RIDER, RUN } from '../js/config.js';
import { SURFACES } from '../js/surfaces.js';
import { createPose, solvePose, poseToWorld, RIDER_FIRST, POSE_STRIDE } from '../js/rig.js';
import { createSnapshot } from '../js/snapshot.js';

const SK = RIDER.skeleton, G = BIKE.geom, H = 1 / 240, DEG = Math.PI / 180, GRAVITY = RAGDOLL.gravity;

/* ---- vectors and quaternions (xyzw) ---- */

const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q, v) => {
  const [x, y, z, w] = q;
  const ux = 2 * (y * v[2] - z * v[1]), uy = 2 * (z * v[0] - x * v[2]), uz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * ux + y * uz - z * uy, v[1] + w * uy + z * ux - x * uz, v[2] + w * uz + x * uy - y * ux];
};
const qaxis = (axis, angle) => {
  const l = Math.hypot(...axis) || 1, s = Math.sin(angle / 2) / l;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

// The attitude whose X and Y axes are the given orthonormal vectors.
function qbasis(x, y) {
  const z = cross(x, y), tr = x[0] + y[1] + z[2];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    return [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    return [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  }
  if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    return [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  }
  const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- the skeleton laid out by forward kinematics ---- */

// Where a joint sits in its parent segment's frame, straight from the skeleton.
function anchorOf(joint) {
  const at = {
    waist: [0, SK.waist[0], SK.waist[1]], neck: [0, SK.neck[0], SK.neck[1]],
    shoulder: SK.shoulder, elbow: [0, -SK.upperArm, 0], wrist: [0, -SK.foreArm, 0],
    hip: SK.hip, knee: [0, -SK.thigh, 0], ankle: [0, -SK.shin, 0],
  }[joint.limits];
  return [joint.name.endsWith('_r') ? -at[0] : at[0], at[1], at[2]];
}

/* World poses (Float32Array(105)) from the pelvis outward. `angles[name]`
   (or the joint kind, for both sides) is a hinge angle or, for a ball joint,
   { bone: where the limb points in the parent's frame (left side, the right
   mirrored), twist }. Joints not named sit in the middle of their range. */
function layOut(pelvisPos, pelvisQuat, angles = {}) {
  const pos = [pelvisPos], quat = [pelvisQuat];
  for (const joint of JOINTS) {
    const ref = qbasis(joint.x, joint.y), value = angles[joint.name] ?? angles[joint.limits];
    const right = joint.name.endsWith('_r');
    let local = [0, 0, 0, 1];
    if (joint.axis) local = qaxis(joint.axis, value ?? 0);
    else if (value) {
      // A limb bone runs down its -y, a trunk segment up its +y.
      const s = joint.b < 3 ? 1 : -1, bone = value.bone;
      const aim = qrot(qconj(ref), [s * (right ? -bone[0] : bone[0]), s * bone[1], s * bone[2]]);
      const axis = cross([0, 1, 0], aim);
      const swing = Math.hypot(...axis) > 1e-9 ? qaxis(axis, Math.atan2(Math.hypot(...axis), aim[1])) : [0, 0, 0, 1];
      local = qmul(swing, qaxis([0, 1, 0], (right ? -1 : 1) * (value.twist || 0)));
    }
    quat[joint.b] = qmul(qmul(quat[joint.a], ref), local);
    pos[joint.b] = add(pos[joint.a], qrot(quat[joint.a], anchorOf(joint)));
  }
  const out = new Float32Array(105);
  for (let b = 0; b < 15; b++) out.set([...pos[b], ...quat[b]], b * 7);
  return out;
}

/* The attack position, near enough: standing on level pedals, left foot
   forward, hips back, arms almost straight. Frame space. */
const ATTACK = {
  pelvis: [0, 0.86, -0.17], pitch: 0.59,
  angles: {
    neck: { bone: [0, 0.7, -0.71] },
    shoulder: { bone: [0.26, -0.23, 0.94], twist: 0.3 },
    elbow: -0.45,
    hip_l: { bone: [0.12, -0.26, 0.96] }, hip_r: { bone: [0.12, -0.59, 0.80] },
    knee_l: -0.8, knee_r: -0.98, ankle_l: -0.2, ankle_r: -0.35,
  },
};
const ridingPose = (bikePos, bikeQuat) =>
  layOut(add(bikePos, qrot(bikeQuat, ATTACK.pelvis)), qmul(bikeQuat, qaxis([1, 0, 0], ATTACK.pitch)), ATTACK.angles);

// Lying on the back, feet toward +z, arms a little out: a rider who has already come off.
const lyingPose = (x, y, z, turn = 0) => layOut([x, y, z], qmul(qaxis([0, 1, 0], turn), qaxis([1, 0, 0], -Math.PI / 2)), {
  shoulder: { bone: [0.3, -1, 0] }, hip: { bone: [0.1, -1, 0] }, neck: { bone: [0, 0.7, 0.2] },
});

/* ---- worlds ---- */

/* Ground falling toward +z at `grade`, with an optional smooth bump and an
   optional smoothstep drop across the slope; `solids` as DESIGN §3.5. */
function slopeWorld({ grade = 0, y0 = 0, surface = 3, bump = null, step = null, solids = null } = {}) {
  const height = (x, z) => {
    let y = y0 - grade * z;
    if (bump) y += bump.h * Math.exp(-((x - bump.x) ** 2 + (z - bump.z) ** 2) / (2 * bump.r * bump.r));
    if (step) {
      const t = Math.min(1, Math.max(0, (z - step.z) / step.run));
      y -= step.drop * t * t * (3 - 2 * t);
    }
    return y;
  };
  const world = {
    height: (x, z) => height(x, z),
    sample(x, z, hint, out) {
      const e = 0.12;
      const dx = (height(x + e, z) - height(x - e, z)) / (2 * e), dz = (height(x, z + e) - height(x, z - e)) / (2 * e);
      const l = 1 / Math.hypot(dx, 1, dz);
      out.y = height(x, z); out.nx = -dx * l; out.ny = l; out.nz = -dz * l; out.surface = surface;
      return out;
    },
  };
  if (solids) world.solids = solids;
  return world;
}
const voidWorld = () => slopeWorld({ y0: -1e9 });

// One upright cylinder, answering queries the way solids.js does: n × (nx, nz, depth, kind, top).
function cylinderSolids(cx, cz, radius, y0, y1, kind) {
  return {
    query(x, y, z, r, out) {
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      if (d >= r + radius || y + r < y0 || y - r > y1) return 0;
      out[0] = d > 1e-9 ? dx / d : 1; out[1] = d > 1e-9 ? dz / d : 0;
      out[2] = r + radius - d; out[3] = kind; out[4] = y1;
      return 1;
    },
  };
}

/* A crash: the bike heading +z on the slope under (x, z), lifted `lift`,
   pitched (+ nose down) and leaned (+ left) on it, moving at `speed` along
   the ground, turning at w (bike axes: pitch, yaw, roll). */
function crashInit(world, { speed = 10, w = [0, 0, 0], steer = 0, lift = 0, lean = 0, pitch = 0, x = 0, z = 0, cause = 'fall', riderV = null, omega = null } = {}) {
  const s = {};
  world.sample(x, z, null, s);
  // The ground falls toward +z, so the bike's nose turns down by the slope's angle.
  const slopeQ = qaxis([1, 0, 0], Math.atan(s.nz / s.ny));
  const bikeQ = qmul(slopeQ, qmul(qaxis([1, 0, 0], pitch), qaxis([0, 0, 1], -lean)));
  const bikeP = add([x, s.y + lift, z], scale(qrot(slopeQ, [0, 1, 0]), G.bbHeight));
  return {
    rider: ridingPose(bikeP, bikeQ),
    bike: [...bikeP, ...bikeQ],
    v: scale(qrot(slopeQ, [0, 0, 1]), speed), w: qrot(bikeQ, w), steer,
    omegaF: omega ? omega[0] : speed / G.wheelRadius,
    omegaR: omega ? omega[1] : speed / G.wheelRadius,
    cause, riderV,
  };
}

/* ---- measurements ---- */

const seg = (a, b) => ({ p: [a[b * 7], a[b * 7 + 1], a[b * 7 + 2]], q: [a[b * 7 + 3], a[b * 7 + 4], a[b * 7 + 5], a[b * 7 + 6]] });
const REFS = JOINTS.map((joint) => qbasis(joint.x, joint.y));

function jointGap(rider) {
  let worst = 0;
  for (const joint of JOINTS) {
    const a = seg(rider, joint.a), b = seg(rider, joint.b);
    worst = Math.max(worst, Math.hypot(...sub(add(a.p, qrot(a.q, anchorOf(joint))), b.p)));
  }
  return worst;
}

/* How far (rad) the most strained joint is outside a person's range: a
   hinge's axis out of line (beyond its slop) or its angle out of range; a
   ball joint's bone outside its swing ellipse or twisted too far. */
function limitExcess(rider) {
  let worst = -Infinity, where = '';
  const note = (value, name) => { if (value > worst) { worst = value; where = name; } };
  JOINTS.forEach((joint, j) => {
    const a = seg(rider, joint.a), b = seg(rider, joint.b);
    const rel = qmul(qconj(qmul(a.q, REFS[j])), b.q), lim = RAGDOLL.joints[joint.limits];
    if (joint.axis) {
      note(Math.acos(Math.min(1, dot(qrot(rel, joint.axis), joint.axis))) - (lim.slop || 0), `${joint.name} axis`);
      let angle = 2 * Math.atan2(dot(rel, joint.axis), rel[3]);
      if (angle > Math.PI) angle -= 2 * Math.PI;
      if (angle < -Math.PI) angle += 2 * Math.PI;
      note(Math.max(lim.hinge[0] - angle, angle - lim.hinge[1]), `${joint.name} hinge`);
    } else {
      const t = qrot(rel, [0, 1, 0]), flat = Math.hypot(t[0], t[2]);
      if (flat > 1e-9) {
        const kx = t[2] / flat, kz = -t[0] / flat;
        note(Math.acos(Math.max(-1, Math.min(1, t[1]))) - 1 / Math.hypot(kx / lim.swing[0], kz / lim.swing[1]), `${joint.name} swing`);
      }
      let twist = 2 * Math.atan2(rel[1], rel[3]);
      if (twist > Math.PI) twist -= 2 * Math.PI;
      if (twist < -Math.PI) twist += 2 * Math.PI;
      note(Math.max(lim.twist[0] - twist, twist - lim.twist[1]), `${joint.name} twist`);
    }
  });
  return { worst, where };
}

// What the trunk's and neck's tone stores: a spring of `tone` N·m/rad about the middle of the range.
function toneEnergy(rider) {
  let stored = 0;
  JOINTS.forEach((joint, j) => {
    const tone = RAGDOLL.joints[joint.limits].tone;
    if (!tone) return;
    const a = seg(rider, joint.a), b = seg(rider, joint.b), rel = qmul(qconj(qmul(a.q, REFS[j])), b.q);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(rel[3])));
    stored += 0.5 * tone * angle * angle;
  });
  return stored;
}

// Deepest any collision sphere sits in the ground (m, along the normal).
const smp = {};
function sink(ragdoll, world, rider, bike, bodies = 16) {
  const { com, colBody, colLocal, colRadius, colCount } = ragdoll.model;
  let worst = -Infinity;
  for (let c = 0; c < colCount; c++) {
    if (colBody[c] >= bodies) continue;
    const b = colBody[c], s = b < 15 ? seg(rider, b) : seg(bike, 0);
    const p = add(s.p, qrot(s.q, [colLocal[c * 3] + com[b * 3], colLocal[c * 3 + 1] + com[b * 3 + 1], colLocal[c * 3 + 2] + com[b * 3 + 2]]));
    world.sample(p[0], p[2], null, smp);
    worst = Math.max(worst, colRadius[c] - (p[1] - smp.y) * smp.ny);
  }
  return worst;
}

/* Whether each wheel (front, rear) lies within 1 cm of the ground. Its rim
   points are the bike's spheres of the tyre's size, the front's first. */
function wheelsDown(ragdoll, world, bike) {
  const { com, colBody, colLocal, colRadius, colCount } = ragdoll.model, s = seg(bike, 0), down = [false, false];
  let rim = 0;
  for (let c = 0; c < colCount; c++) {
    if (colBody[c] !== 15 || colRadius[c] !== RAGDOLL.bike.tyre) continue;
    const p = add(s.p, qrot(s.q, [colLocal[c * 3] + com[45], colLocal[c * 3 + 1] + com[46], colLocal[c * 3 + 2] + com[47]]));
    world.sample(p[0], p[2], null, smp);
    if ((p[1] - smp.y) * smp.ny - colRadius[c] < 0.01) down[rim < RAGDOLL.bike.rimPoints ? 0 : 1] = true;
    rim++;
  }
  return down;
}

// Momentum, angular momentum about the common centre and energy of bodies from..to.
function mechanics(ragdoll, from = 0, to = 16, state = ragdoll.save()) {
  const { mass, inertia } = ragdoll.model, { p, q, v, w } = state;
  let m = 0;
  const c = [0, 0, 0], mom = [0, 0, 0], L = [0, 0, 0];
  for (let b = from; b < to; b++) {
    m += mass[b];
    for (let i = 0; i < 3; i++) { c[i] += mass[b] * p[b * 3 + i]; mom[i] += mass[b] * v[b * 3 + i]; }
  }
  for (let i = 0; i < 3; i++) c[i] /= m;
  let energy = 0;
  for (let b = from; b < to; b++) {
    const pb = [p[b * 3], p[b * 3 + 1], p[b * 3 + 2]], vb = [v[b * 3], v[b * 3 + 1], v[b * 3 + 2]];
    const wb = [w[b * 3], w[b * 3 + 1], w[b * 3 + 2]], Iw = [inertia[b * 3] * wb[0], inertia[b * 3 + 1] * wb[1], inertia[b * 3 + 2] * wb[2]];
    const orbital = scale(cross(sub(pb, c), vb), mass[b]), own = qrot([q[b * 4], q[b * 4 + 1], q[b * 4 + 2], q[b * 4 + 3]], Iw);
    for (let i = 0; i < 3; i++) L[i] += orbital[i] + own[i];
    energy += 0.5 * mass[b] * dot(vb, vb) + 0.5 * dot(wb, Iw) + mass[b] * GRAVITY * pb[1];
  }
  return { mass: m, com: c, momentum: mom, L, energy };
}

// Start a crash lifted just clear of the ground if the pose given reaches into it.
function startClear(ragdoll, world, init) {
  const rider = new Float32Array(105), bike = new Float32Array(10);
  ragdoll.start(init);
  ragdoll.write(rider, bike);
  const deep = sink(ragdoll, world, rider, bike);
  if (deep <= 0) return;
  for (let b = 0; b < 15; b++) init.rider[b * 7 + 1] += 1.3 * deep + 0.01;
  init.bike[1] += 1.3 * deep + 0.01;
  ragdoll.start(init);
}

const CAUSES = ['fall', 'overbars', 'washout', 'slide', 'impact', 'loopout'];
function randomCrash(seed) {
  const r = mulberry(seed);
  const grade = 0.6 * r(), speed = 3 + 15 * r();
  const world = slopeWorld({ grade, surface: Math.floor(r() * SURFACES.length), bump: seed % 3 === 0 ? { x: 0.3, z: 4 + 6 * r(), h: 0.4, r: 0.8 } : null });
  const spin = [2 * r() - 1, 2 * r() - 1, 2 * r() - 1], k = 8 * r() / Math.hypot(...spin);
  const init = crashInit(world, {
    speed, w: scale(spin, k), steer: 1.2 * r() - 0.6, lift: 0.8 * r(), lean: 2 * r() - 1, pitch: 1.6 * r() - 0.8,
    cause: CAUSES[seed % CAUSES.length], riderV: seed % 2 ? [2 * r() - 1, 2 * r(), 3 * r()] : null,
  });
  return { world, init, grade, speed };
}

/* ---- worker: a share of the random crashes ---- */

if (!isMainThread) {
  const { from, to, seconds } = workerData;
  const rider = new Float32Array(105), bike = new Float32Array(10);
  const worst = {
    gap: 0, gapAt: '', limit: -Infinity, limitAt: '', sink: -Infinity, sinkAt: '', rested: 0, restedSink: -Infinity, quat: 0, nan: '',
    gain: 0, gainAt: '', flung: 0, flungAt: '', whipped: 0, spinning: 0,
  };
  for (let seed = from; seed < to && !worst.nan; seed++) {
    const { world, init } = randomCrash(seed);
    const ragdoll = createRagdoll(world, { skeleton: SK });
    startClear(ragdoll, world, init);
    const total = seconds * 240, energies = [];
    let calmest = Infinity, whip = false;
    for (let n = 1; n <= total; n++) {
      ragdoll.step(H);
      ragdoll.write(rider, bike);
      if (!rider.every(Number.isFinite) || !bike.every(Number.isFinite)) { worst.nan = `seed ${seed} step ${n}`; break; }
      /* Lying still, nothing changes any more (the rest check below holds
         that to the bit); before that, every third step: a joint does not
         open and close again within 12 ms. */
      if (ragdoll.resting) {
        // A wheel lying on the ground does not go on turning once everything else has stopped.
        const { omega } = ragdoll.save(), down = wheelsDown(ragdoll, world, bike);
        if ((down[0] && Math.abs(omega[0]) > 1) || (down[1] && Math.abs(omega[1]) > 1)) worst.spinning++;
        const s = sink(ragdoll, world, rider, bike);
        worst.rested++; worst.restedSink = Math.max(worst.restedSink, s);
        if (s > worst.sink) { worst.sink = s; worst.sinkAt = `seed ${seed} at rest`; }
        break;
      }
      if (n % 3 && n !== total) continue;
      /* Contacts and joints only ever take energy out, so over 50 ms the
         total, with what the tone stores, never grows once the brace
         (which stores some too) has let go. */
      const state = ragdoll.save(), at = `seed ${seed} t ${(n * H).toFixed(2)}`, toned = toneEnergy(rider);
      const wheels = 0.5 * RAGDOLL.bike.wheelInertia * (state.omega[0] ** 2 + state.omega[1] ** 2);
      energies.push(mechanics(ragdoll, 0, 16, state).energy + wheels + toned);
      if (energies.length > 4) energies.shift();
      if (n * H > 0.15 && energies[energies.length - 1] - energies[0] > worst.gain) {
        worst.gain = energies[energies.length - 1] - energies[0]; worst.gainAt = at;
      }
      /* With the whole rider in the air and well clear of the bike, the
         motion of his limbs about his centre can only die away. */
      // A helmet the ground grabs at 15 m/s would roll at 100 rad/s were it not for the neck.
      whip ||= Math.hypot(state.w[6], state.w[7], state.w[8]) > 80;
      const own = mechanics(ragdoll, 0, 15, state);
      if (n * H > 0.15 && Math.hypot(...sub(own.com, state.p.subarray(45, 48))) > 2.5 && sink(ragdoll, world, rider, bike, 15) < -0.02) {
        const inner = own.energy - own.mass * GRAVITY * own.com[1] - dot(own.momentum, own.momentum) / (2 * own.mass) + toned;
        calmest = Math.min(calmest, inner);
        if (inner - calmest > worst.flung) { worst.flung = inner - calmest; worst.flungAt = at; }
      } else calmest = Infinity;
      const gap = jointGap(rider);
      if (gap > worst.gap) { worst.gap = gap; worst.gapAt = `seed ${seed} t ${(n * H).toFixed(2)}`; }
      const l = limitExcess(rider);
      if (l.worst > worst.limit) { worst.limit = l.worst; worst.limitAt = `${l.where}, seed ${seed} t ${(n * H).toFixed(2)}`; }
      for (let b = 0; b < 16; b++) {
        const a = b < 15 ? rider : bike, at = b < 15 ? b * 7 : 0;
        worst.quat = Math.max(worst.quat, Math.abs(Math.hypot(a[at + 3], a[at + 4], a[at + 5], a[at + 6]) - 1));
      }
      if (n % 6 === 0) {
        const s = sink(ragdoll, world, rider, bike);
        if (s > worst.sink) { worst.sink = s; worst.sinkAt = `seed ${seed} t ${(n * H).toFixed(2)}`; }
      }
    }
    if (whip) worst.whipped++;
  }
  parentPort.postMessage(worst);
} else {
  await main();
}

async function main() {
  const t0 = performance.now();
  const lines = [];
  const pass = (line) => { lines.push(line); console.log(line); };
  const rider = new Float32Array(105), bike = new Float32Array(10);
  const quiet = () => createRagdoll(voidWorld(), { skeleton: SK });

  /* ---- the bodies ---- */
  assert.deepEqual(BODIES, ['pelvis', 'torso', 'head', 'upperArm_l', 'upperArm_r', 'foreArm_l', 'foreArm_r',
    'hand_l', 'hand_r', 'thigh_l', 'thigh_r', 'shin_l', 'shin_r', 'foot_l', 'foot_r']);
  {
    const { mass, inertia } = quiet().model;
    const riderMass = Array.from(mass.subarray(0, 15)).reduce((s, m) => s + m, 0);
    assert.ok(Math.abs(riderMass - RAGDOLL.mass - RAGDOLL.helmet) < 0.5, `rider weighs ${riderMass.toFixed(2)} kg`);
    assert.equal(mass[15], RAGDOLL.bike.mass);
    for (let i = 0; i < 48; i++) assert.ok(inertia[i] > 0);
    // Triangle inequality of a real body's principal moments.
    for (let b = 0; b < 16; b++) {
      const [a, c, d] = inertia.subarray(b * 3, b * 3 + 3);
      assert.ok(a <= c + d + 1e-9 && c <= a + d + 1e-9 && d <= a + c + 1e-9, `${BODIES[b] || 'bike'} inertia`);
    }
    pass(`bodies: rider ${riderMass.toFixed(1)} kg in 15 segments, bike ${mass[15]} kg`);
  }

  /* ---- 1. free flight ---- */
  {
    let worstL = 0, worstGain = -Infinity, worstP = 0, stiffest = Infinity, stillest = 0;
    // Joints with no tone of their own: nothing but the turning of the whole can move them in flight.
    const limp = JOINTS.filter((joint) => !RAGDOLL.joints[joint.limits].tone);
    const relative = (joint) => { const a = seg(rider, joint.a), b = seg(rider, joint.b); return qmul(qconj(a.q), b.q); };
    for (const [w, riderV] of [[[0, 0, 0], null], [[6, 0, 0], null], [[0, 3, 5], [1, 2, 0]], [[-4, 2, -7], [0, 3, 2]], [[8, -1, 2], null]]) {
      const ragdoll = quiet();
      const init = crashInit(slopeWorld(), { speed: 12, w, riderV, lift: 1, steer: 0.3 });
      ragdoll.start(init);
      ragdoll.write(rider, bike);
      const rel0 = limp.map(relative);
      const m0 = mechanics(ragdoll);
      const L0 = Math.hypot(...m0.L);
      for (let n = 1; n <= 480; n++) {
        ragdoll.step(H);
        if (n === 240) {
          // A spinning figure on free joints flings its limbs out; one that keeps its shape turns like a statue.
          ragdoll.write(rider, bike);
          let most = 0;
          limp.forEach((joint, k) => {
            const d = qmul(qconj(rel0[k]), relative(joint));
            most = Math.max(most, 2 * Math.acos(Math.min(1, Math.abs(d[3]))));
          });
          if (Math.hypot(...w) > 5) stiffest = Math.min(stiffest, most);
          else stillest = Math.max(stillest, most);
        }
        const m = mechanics(ragdoll);
        // Gravity is the only outside force.
        const expect = [m0.momentum[0], m0.momentum[1] - m0.mass * GRAVITY * n * H, m0.momentum[2]];
        worstP = Math.max(worstP, Math.hypot(...sub(m.momentum, expect)) / m0.mass);
        worstL = Math.max(worstL, Math.hypot(...sub(m.L, m0.L)) / Math.max(L0, 1));
        worstGain = Math.max(worstGain, (m.energy - m0.energy) / Math.abs(m0.energy - m0.mass * GRAVITY * m0.com[1] + 1e-9));
      }
    }
    assert.ok(worstP < 1e-6, `momentum strays ${worstP} m/s from free fall`);
    assert.ok(worstL < 0.01, `angular momentum drifts ${(worstL * 100).toFixed(2)}%`);
    assert.ok(worstGain < 0.005, `energy grows ${(worstGain * 100).toFixed(2)}%`);
    assert.ok(stiffest > 30 * DEG, `a spinning rider keeps his shape: no limb joint moved more than ${(stiffest / DEG).toFixed(1)}° in 1 s`);
    assert.ok(stillest < 8 * DEG, `a rider thrown without spin flails ${(stillest / DEG).toFixed(1)}° in 1 s`);
    pass(`free flight: momentum within ${worstP.toExponential(1)} m/s of gravity, angular momentum within ${(worstL * 100).toFixed(3)}%, energy gain at most ${(Math.max(0, worstGain) * 100).toFixed(3)}% (5 spins, 2 s); spinning, limbs move at least ${(stiffest / DEG).toFixed(0)}° in 1 s, unspun ${(stillest / DEG).toFixed(1)}°`);
  }

  /* ---- 2. the first frame is the last riding frame ---- */
  {
    const ragdoll = quiet();
    const init = crashInit(slopeWorld({ grade: 0.25 }), { speed: 11, w: [3, -1, 4], lean: 0.4, steer: 0.4, lift: 0.5, riderV: [0.5, 1, 0.2] });
    ragdoll.start(init);
    ragdoll.write(rider, bike);
    let dp = 0, dq = 0;
    for (let b = 0; b < 16; b++) {
      const a = b < 15 ? init.rider : init.bike, at = b < 15 ? b * 7 : 0, o = b < 15 ? rider : bike, ot = b < 15 ? b * 7 : 0;
      dp = Math.max(dp, Math.hypot(a[at] - o[ot], a[at + 1] - o[ot + 1], a[at + 2] - o[ot + 2]));
      const d = Math.abs(a[at + 3] * o[ot + 3] + a[at + 4] * o[ot + 4] + a[at + 5] * o[ot + 5] + a[at + 6] * o[ot + 6]);
      dq = Math.max(dq, 2 * Math.acos(Math.min(1, d)));
    }
    assert.ok(dp < 0.001 && dq < 0.2 * DEG, `start pose moved ${dp} m, ${dq / DEG}°`);
    assert.equal(bike[7], Math.fround(init.steer));
    // Every body moves as a point of the one rigid thing bike and rider were.
    const { p, v, w, q } = ragdoll.save();
    let dv = 0, dw = 0;
    for (let b = 0; b < 16; b++) {
      const r = sub([p[b * 3], p[b * 3 + 1], p[b * 3 + 2]], init.bike.slice(0, 3));
      const expect = add(add(init.v, cross(init.w, r)), b < 15 ? init.riderV : [0, 0, 0]);
      dv = Math.max(dv, Math.hypot(...sub([v[b * 3], v[b * 3 + 1], v[b * 3 + 2]], expect)));
      const ww = qrot([q[b * 4], q[b * 4 + 1], q[b * 4 + 2], q[b * 4 + 3]], [w[b * 3], w[b * 3 + 1], w[b * 3 + 2]]);
      dw = Math.max(dw, Math.hypot(...sub(ww, init.w)));
    }
    assert.ok(dv < 1e-9 && dw < 1e-9, `start velocities off by ${dv} m/s, ${dw} rad/s`);

    /* A riding pose from imperfect inverse kinematics: joints 6 mm apart and
       8° past their limits. It closes over the first tenth of a second
       without anything flying off. */
    const rough = crashInit(slopeWorld(), { speed: 8, lift: 1 });
    const r = mulberry(7);
    for (let b = 1; b < 15; b++) {
      for (let i = 0; i < 3; i++) rough.rider[b * 7 + i] += 0.0035 * (2 * r() - 1);
    }
    const bent = qaxis([0, 0, 1], 8 * DEG);
    for (const b of [11, 12]) rough.rider.set(qmul([...rough.rider.subarray(b * 7 + 3, b * 7 + 7)], bent), b * 7 + 3);
    const rag2 = quiet();
    rag2.start(rough);
    let fastest = 0;
    for (let n = 1; n <= 48; n++) {
      rag2.step(H);
      const s = rag2.save();
      for (let b = 0; b < 15; b++) fastest = Math.max(fastest, Math.hypot(s.v[b * 3] - s.v[0], s.v[b * 3 + 1] - s.v[1], s.v[b * 3 + 2] - s.v[2]));
    }
    rag2.write(rider, bike);
    const gap = jointGap(rider), l = limitExcess(rider);
    assert.ok(gap < 0.001, `rough start still ${(gap * 1000).toFixed(1)} mm apart after 0.2 s`);
    assert.ok(l.worst < 0.5 * DEG, `rough start still ${(l.worst / DEG).toFixed(1)}° out (${l.where})`);
    assert.ok(fastest < 6, `rough start flings a limb at ${fastest.toFixed(1)} m/s relative to the pelvis`);
    pass(`start: pose within ${(dp * 1000).toFixed(3)} mm / ${(dq / DEG).toFixed(3)}°, velocities v + w × r exact; a rough start closes to ${(gap * 1000).toFixed(2)} mm, ${(Math.max(0, l.worst) / DEG).toFixed(2)}° with limbs under ${fastest.toFixed(1)} m/s`);
  }

  /* ---- the riding poses rig.js hands over fit these joints ---- */
  {
    const out = [];
    const variants = {
      attack: () => {}, dab: (s) => { s.dab = 1; }, back: (s) => { s.riderZ = -0.15; s.riderY = -0.1; },
      steered: (s) => { s.steer = 0.5; s.speed = s.vz = 5; }, leaning: (s) => { s.riderLean = 0.3; s.riderX = 0.08; },
      loaded: (s) => { s.preload = 1; s.riderY = -0.15; s.crank = 1.2; },
    };
    for (const [label, change] of Object.entries(variants)) {
      const snap = createSnapshot();
      snap.py = G.bbHeight;
      change(snap);
      const pose = solvePose(snap, createPose());
      const world = poseToWorld(snap, pose, new Float32Array(pose.length)).subarray(RIDER_FIRST * POSE_STRIDE);
      const gap = jointGap(world), l = limitExcess(world);
      assert.ok(gap < 0.001, `rig ${label} pose: joints ${(gap * 1000).toFixed(1)} mm apart`);
      assert.ok(l.worst < 1 * DEG, `rig ${label} pose: ${(l.worst / DEG).toFixed(1)}° past ${l.where}`);
      out.push(`${label} ${(Math.max(0, l.worst) / DEG).toFixed(1)}°${l.worst > 0.1 * DEG ? ` (${l.where})` : ''}`);
    }
    pass(`rig poses inside the joints' ranges: ${out.join(', ')}`);
  }

  /* ---- 3 and 5. a thousand random crashes ---- */
  {
    const count = +(process.env.RAGDOLL_CRASHES ?? 1000), threads = Math.max(1, Math.min(4, availableParallelism()));
    const t = performance.now();
    const shares = await Promise.all(Array.from({ length: threads }, (_, i) => new Promise((resolve, reject) => {
      const from = 1 + Math.floor(count * i / threads), to = 1 + Math.floor(count * (i + 1) / threads);
      const worker = new Worker(new URL(import.meta.url), { workerData: { from, to, seconds: RUN.crashMax } });
      worker.on('message', resolve);
      worker.on('error', reject);
    })));
    const pick = (key, at) => shares.reduce((a, b) => (b[key] > a[key] ? b : a));
    const nan = shares.find((s) => s.nan);
    assert.ok(!nan, `NaN in ${nan?.nan}`);
    const gap = pick('gap'), limit = pick('limit'), deep = pick('sink');
    const quat = Math.max(...shares.map((s) => s.quat)), rested = shares.reduce((s, x) => s + x.rested, 0);
    const restedSink = Math.max(...shares.map((s) => s.restedSink));
    assert.ok(gap.gap < 0.02, `joint ${(gap.gap * 1000).toFixed(1)} mm apart (${gap.gapAt})`);
    assert.ok(limit.limit < 3 * DEG, `joint ${(limit.limit / DEG).toFixed(1)}° past its limit (${limit.limitAt})`);
    assert.ok(quat < 1e-5, `quaternion off unit by ${quat}`);
    assert.ok(deep.sink < 0.12, `${(deep.sink * 100).toFixed(1)} cm into the ground (${deep.sinkAt})`);
    assert.ok(restedSink < 0.03, `${(restedSink * 100).toFixed(1)} cm into the ground at rest`);
    const gain = pick('gain'), flung = pick('flung');
    const whipped = shares.reduce((s, x) => s + x.whipped, 0), spinning = shares.reduce((s, x) => s + x.spinning, 0);
    assert.ok(whipped < 0.05 * count, `the head spins faster than 80 rad/s in ${whipped} of ${count} crashes`);
    assert.equal(spinning, 0, `${spinning} crashes come to rest with a wheel turning on the ground`);
    assert.ok(gain.gain < 30, `${gain.gain.toFixed(0)} J of energy from nowhere within 50 ms (${gain.gainAt})`);
    assert.ok(flung.flung < 20, `limbs gain ${flung.flung.toFixed(0)} J in the air (${flung.flungAt})`);
    pass(`${count} crashes × ${RUN.crashMax} s, as long as the game lets one run (3–18 m/s, 0–60%, ≤ 8 rad/s): joints within ${(gap.gap * 1000).toFixed(1)} mm (${gap.gapAt}), limits within ${(Math.max(0, limit.limit) / DEG).toFixed(2)}° (${limit.limitAt}), deepest ${(deep.sink * 100).toFixed(1)} cm (${deep.sinkAt}), ${rested} at rest by then, sunk ≤ ${(Math.max(0, restedSink) * 100).toFixed(1)} cm, energy gain over 50 ms ≤ ${gain.gain.toFixed(1)} J (${gain.gainAt}), limbs in the air gain ≤ ${flung.flung.toFixed(1)} J${flung.flungAt && ` (${flung.flungAt})`}, head over 80 rad/s in ${whipped}, no wheel turning at rest, no NaN (${((performance.now() - t) / 1000).toFixed(1)} s on ${threads} threads)`);
  }

  /* ---- 4. limits under 10 g ---- */
  {
    const world = slopeWorld({ surface: 0 });
    const cases = {
      back: lyingPose(0, 5, 0),
      'head first': layOut([0, 5.9, 0], qaxis([1, 0, 0], Math.PI * 0.9), { shoulder: { bone: [0.3, -1, 0.1] } }),
      'outstretched arm': layOut([0, 5, 0], qmul(qaxis([0, 0, 1], 0.5), qaxis([1, 0, 0], 1.3)), {
        shoulder_l: { bone: [0.25, -0.35, 0.9] }, elbow_l: -0.1, hip: { bone: [0.1, -1, 0.3] },
      }),
    };
    const out = [];
    for (const [label, pose] of Object.entries(cases)) {
      const ragdoll = createRagdoll(world, { skeleton: SK });
      ragdoll.start({ rider: pose, bike: [40, 0.4, 0, 0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], steer: 0, omegaF: 0, omegaR: 0, cause: 'test' });
      let worst = -Infinity, where = '', gap = 0, peak = 0;
      // The trunk's vertical speed over the last 50 ms, for its mean deceleration.
      const history = new Float64Array(12);
      for (let n = 1; n <= 720; n++) {
        ragdoll.step(H);
        ragdoll.write(rider, bike);
        const l = limitExcess(rider);
        if (l.worst > worst) { worst = l.worst; where = l.where; }
        gap = Math.max(gap, jointGap(rider));
        const trunk = mechanics(ragdoll, 0, 3), vy = trunk.momentum[1] / trunk.mass;
        if (n > 12) peak = Math.max(peak, (vy - history[n % 12]) / 0.05 / GRAVITY);
        history[n % 12] = vy;
      }
      assert.ok(worst < 3 * DEG, `${label}: ${(worst / DEG).toFixed(1)}° past ${where}`);
      assert.ok(gap < 0.02, `${label}: joint ${(gap * 1000).toFixed(1)} mm apart`);
      assert.ok(peak > 10, `${label}: only ${peak.toFixed(1)} g on the trunk`);
      out.push(`${label} ${(Math.max(0, worst) / DEG).toFixed(1)}° (${peak.toFixed(0)} g over 50 ms)`);
    }
    pass(`10 g: dropped 5 m onto hardpack, limits held within ${out.join(', ')}`);
  }

  /* ---- 6. rest, and friction ---- */
  {
    const runUntilRest = (ragdoll, limit) => {
      let n = 0;
      while (!ragdoll.resting && n < limit * 240) { ragdoll.step(H); n++; }
      return n * H;
    };
    const times = [];
    const world = slopeWorld({ grade: 0.2, surface: 3 });
    for (const w of [[2, 0, 0], [-1, 1, 2], [0.5, 0, -3]]) {
      const ragdoll = createRagdoll(world, { skeleton: SK });
      startClear(ragdoll, world, crashInit(world, { speed: 10, lift: 2, w, lean: 0.3 }));
      const t = runUntilRest(ragdoll, 6);
      assert.ok(ragdoll.resting, `2 m drop at 10 m/s on 20% grass with spin ${w} still moving after 6 s`);
      // Lying still means still: no jitter wakes it, nothing creeps.
      ragdoll.write(rider, bike);
      const before = rider.slice();
      for (let n = 0; n < 480; n++) ragdoll.step(H);
      ragdoll.write(rider, bike);
      assert.ok(ragdoll.resting);
      assert.deepEqual(rider, before);
      assert.ok(sink(ragdoll, world, rider, bike) < 0.03, 'sunk at rest');
      times.push(t);
    }
    const flat = slopeWorld({ surface: 3 });
    for (const w of [[0, 0, 0], [3, 0, 0], [0, 1, 3]]) {
      const ragdoll = createRagdoll(flat, { skeleton: SK });
      startClear(ragdoll, flat, crashInit(flat, { speed: 15, w, lift: 0.1 }));
      // Twice the speed, and on the flat nothing helps it lie down: rest takes 3.6-6.4 s around here.
      times.push(runUntilRest(ragdoll, 7));
      assert.ok(ragdoll.resting, `15 m/s on flat grass with spin ${w} still moving after 7 s`);
    }

    // A body that only slides, no bike near it: Coulomb's v²/(2μg), within a factor of two.
    const wood = slopeWorld({ surface: 6 }), mu = SURFACES[6].mu;
    const slider = createRagdoll(wood, { skeleton: SK });
    slider.start({ rider: lyingPose(0, 0.13, 0), bike: [30, 0.1, 0, 0, 0, 0.7071, 0.7071], v: [0, 0, 10], w: [0, 0, 0], steer: 0, omegaF: 0, omegaR: 0, cause: 'test' });
    // The bike lies elsewhere, still, out of the way.
    const st = slider.save();
    st.v.fill(0, 45, 48); st.w.fill(0, 45, 48);
    slider.load(st);
    const z0 = mechanics(slider, 0, 15).com[2];
    runUntilRest(slider, 10);
    const slid = mechanics(slider, 0, 15).com[2] - z0, coulomb = 100 / (2 * mu * GRAVITY);
    assert.ok(slider.resting);
    assert.ok(slid > coulomb / 2 && slid < 2 * coulomb, `slid ${slid.toFixed(2)} m, Coulomb says ${coulomb.toFixed(2)} m`);

    // On 60% scree a lying body keeps going.
    const scree = slopeWorld({ grade: 0.6, surface: 7 });
    const slipping = createRagdoll(scree, { skeleton: SK });
    slipping.start({ rider: lyingPose(0, 0.14, 0, Math.PI), bike: [30, 0, 0, 0, 0, 0.7071, 0.7071], v: [0, 0, 0], w: [0, 0, 0], steer: 0, omegaF: 0, omegaR: 0, cause: 'test' });
    const s0 = mechanics(slipping, 0, 15).com[2];
    for (let n = 0; n < 4 * 240; n++) slipping.step(H);
    const s1 = mechanics(slipping, 0, 15).com[2];
    assert.ok(!slipping.resting && s1 - s0 > 3, `on 60% scree the body went ${(s1 - s0).toFixed(2)} m in 4 s`);
    pass(`rest: 2 m drop at 10 m/s on 20% grass at rest in ${times.slice(0, 3).map((t) => t.toFixed(1)).join(', ')} s and stays still; 15 m/s on flat in ${times.slice(3).map((t) => t.toFixed(1)).join(', ')} s; slid ${slid.toFixed(1)} m from 10 m/s on μ ${mu} (Coulomb ${coulomb.toFixed(1)} m); still sliding on 60% scree (${(s1 - s0).toFixed(1)} m in 4 s)`);
  }

  /* ---- 7. determinism, save and load ---- */
  {
    const make = () => {
      const { world, init } = randomCrash(42);
      const ragdoll = createRagdoll(world, { skeleton: SK });
      startClear(ragdoll, world, init);
      return ragdoll;
    };
    const a = make(), b = make();
    for (let n = 0; n < 300; n++) { a.step(H); b.step(H); }
    const saved = structuredClone(a.save());
    for (let n = 0; n < 300; n++) a.step(H);
    const c = make();
    c.load(saved);
    for (let n = 0; n < 300; n++) { b.step(H); c.step(H); }
    const sa = a.save(), sb = b.save(), sc = c.save();
    for (const key of ['p', 'q', 'v', 'w', 'spin', 'omega']) {
      assert.deepEqual(sb[key], sa[key], `${key} differs between identical runs`);
      assert.deepEqual(sc[key], sa[key], `${key} differs after save and load`);
    }
    pass('determinism: identical runs and a save/load round trip agree bit for bit after 600 steps');
  }

  /* ---- 8. the bike on its own ---- */
  {
    const world = slopeWorld({ surface: 0 });
    const away = lyingPose(-30, 0.13, 0);
    const bikeOnly = (init) => {
      const ragdoll = createRagdoll(world, { skeleton: SK });
      ragdoll.start({ rider: away, steer: 0, cause: 'test', ...init });
      // The rider lies still elsewhere.
      const s = ragdoll.save();
      s.v.fill(0, 0, 45); s.w.fill(0, 0, 45);
      ragdoll.load(s);
      return ragdoll;
    };
    const upright = [0, G.bbHeight + 0.3, 0, 0, 0, 0, 1];
    const thrown = bikeOnly({ bike: upright, v: [0, 1, 10], w: [0, 0, 6], omegaF: 10 / G.wheelRadius, omegaR: 10 / G.wheelRadius, steer: 0.3 });
    let n = 0;
    while (!thrown.resting && n < 10 * 240) { thrown.step(H); n++; }
    assert.ok(thrown.resting, 'thrown bike still moving after 10 s');
    thrown.write(rider, bike);
    const left = qrot([bike[3], bike[4], bike[5], bike[6]], [1, 0, 0]);
    const lying = Math.acos(Math.abs(left[1])) / DEG;
    assert.ok(lying < 35, `bike at rest leans only ${(90 - lying).toFixed(0)}° over`);
    for (let k = 0; k < 20 * 240; k++) thrown.step(H);
    const spins = thrown.save().omega;
    assert.ok(spins[0] === 0 && spins[1] === 0, `wheels still turning at ${spins[0]}, ${spins[1]} rad/s`);

    // A spinning rear wheel set down on the ground drives the bike forward and slows.
    const driven = bikeOnly({ bike: [0, G.bbHeight + 0.02, 0, 0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], omegaF: 0, omegaR: 40 });
    for (let k = 0; k < 120; k++) driven.step(H);
    const s = driven.save();
    driven.write(rider, bike);
    const forward = qrot([bike[3], bike[4], bike[5], bike[6]], [0, 0, 1]);
    const ahead = dot([s.v[45], s.v[46], s.v[47]], forward);
    assert.ok(ahead > 0.5, `scrubbing wheel pushed the bike forward at only ${ahead.toFixed(2)} m/s`);
    assert.ok(s.omega[1] < 40 && s.omega[1] > 0, `rear wheel spin ${s.omega[1].toFixed(1)} rad/s`);
    pass(`bike: thrown at 10 m/s rolling 6 rad/s it cartwheels and lies down in ${(n * H).toFixed(1)} s (left axis ${lying.toFixed(0)}° from vertical), wheels stopped; a 40 rad/s rear wheel set down drives it to ${ahead.toFixed(1)} m/s and slows to ${s.omega[1].toFixed(1)} rad/s in 0.5 s`);
  }

  /* ---- 9. rider and bike ---- */
  {
    const world = slopeWorld({ surface: 3 });
    const ragdoll = createRagdoll(world, { skeleton: SK });
    // The bike flat on its side, its frame over the rider's chest.
    const bikeQ = qaxis([0, 0, 1], Math.PI / 2), torso = lyingPose(0, 0.13, 0);
    const chest = [torso[7], torso[8], torso[9]], com = qrot(bikeQ, [0, RAGDOLL.bike.com[0], RAGDOLL.bike.com[1]]);
    const start = sub(add(chest, [0, 1, 0]), com);
    ragdoll.start({ rider: torso, bike: [...start, ...bikeQ], v: [0, 0, 0], w: [0, 0, 0], steer: 0, omegaF: 0, omegaR: 0, cause: 'test' });
    // The rider already lies on the ground; the bike landing on him is a thud of its own.
    let thud = null;
    ragdoll.on('impact', (e) => { if (!thud && e.surface === -1 && e.kind === -1) thud = { ...e }; });
    let lowest = Infinity, n = 0;
    const torsoR = RAGDOLL.radius.torso;
    while (!ragdoll.resting && n < 8 * 240) {
      ragdoll.step(H); n++;
      const s = ragdoll.save();
      lowest = Math.min(lowest, s.p[46] - s.p[4]);
    }
    assert.ok(ragdoll.resting, 'bike on rider still moving after 8 s');
    assert.ok(lowest > torsoR - 0.05, `bike's centre came within ${(lowest * 100).toFixed(1)} cm of the torso's`);
    assert.ok(thud && thud.speed > 3, 'the bike landing on the rider is not reported');
    pass(`rider–bike: a bike dropped 1 m onto a lying rider stops ${(lowest * 100).toFixed(1)} cm above the torso's centre (its surface is ${(torsoR * 100).toFixed(1)} cm), both at rest in ${(n * H).toFixed(1)} s; the hit is reported on the ${thud.body} at ${thud.speed.toFixed(1)} m/s`);
  }

  /* ---- a bank: ground rising steeply ahead, which under the bodies is still level when they reach it ---- */
  {
    let deepest = 0, where = '';
    for (const [rise, run, speed] of [[0.5, 0.2, 18], [1, 0.5, 25], [0.4, 0.4, 18]]) {
      const world = slopeWorld({ step: { z: 4, run, drop: -rise } });
      const ragdoll = createRagdoll(world, { skeleton: SK });
      startClear(ragdoll, world, crashInit(world, { speed, lift: 0.02 }));
      for (let n = 1; n <= 360; n++) {
        ragdoll.step(H);
        ragdoll.write(rider, bike);
        const s = sink(ragdoll, world, rider, bike);
        if (s > deepest) { deepest = s; where = `${rise} m over ${run} m at ${speed} m/s`; }
      }
    }
    assert.ok(deepest < 0.05, `${(deepest * 100).toFixed(1)} cm into a bank (${where})`);
    pass(`bank: hitting a rise as steep as 75° at up to 25 m/s, nothing more than ${(deepest * 100).toFixed(1)} cm into it (${where})`);
  }

  /* ---- 10 and 11. a tree, and impacts ---- */
  {
    const TREE = { x: 0.15, z: 5, r: 0.22, kind: 3 };
    const world = slopeWorld({ grade: 0.05, surface: 3, solids: cylinderSolids(TREE.x, TREE.z, TREE.r, -10, 15, TREE.kind) });
    const ragdoll = createRagdoll(world, { skeleton: SK });
    const events = [];
    ragdoll.on('impact', (e) => events.push({ ...e }));
    startClear(ragdoll, world, crashInit(world, { speed: 8, lift: 0.02 }));
    const { colBody, colLocal, colRadius, colCount, com } = ragdoll.model;
    let deepest = -Infinity;
    for (let n = 0; n < 3 * 240; n++) {
      ragdoll.step(H);
      ragdoll.write(rider, bike);
      for (let c = 0; c < colCount; c++) {
        const b = colBody[c], s = b < 15 ? seg(rider, b) : seg(bike, 0);
        const p = add(s.p, qrot(s.q, [colLocal[c * 3] + com[b * 3], colLocal[c * 3 + 1] + com[b * 3 + 1], colLocal[c * 3 + 2] + com[b * 3 + 2]]));
        deepest = Math.max(deepest, colRadius[c] + TREE.r - Math.hypot(p[0] - TREE.x, p[2] - TREE.z));
      }
    }
    const treeHits = events.filter((e) => e.kind === TREE.kind);
    assert.ok(deepest < 0.06, `${(deepest * 100).toFixed(1)} cm inside the trunk`);
    assert.ok(treeHits.length > 0 && treeHits.every((e) => e.surface === -1 && e.body), 'no impact on the trunk');
    const pelvisZ = mechanics(ragdoll, 0, 1).com[2];
    assert.ok(pelvisZ < TREE.z + 1.5, `rider ended ${pelvisZ.toFixed(2)} m down the hill, through the tree`);
    pass(`solids: thrown at 8 m/s into a 0.44 m trunk, nothing more than ${(Math.max(0, deepest) * 100).toFixed(1)} cm inside it; ${treeHits.length} trunk impacts (first ${treeHits[0].body} at ${treeHits[0].speed.toFixed(1)} m/s)`);

    // In the air nothing is hit.
    const flying = quiet(), heard = [];
    flying.on('impact', (e) => heard.push(e.body));
    flying.start(crashInit(slopeWorld(), { speed: 15, w: [4, 2, 6], lift: 1 }));
    for (let n = 0; n < 480; n++) flying.step(H);
    assert.equal(heard.length, 0, 'impacts in free flight');

    // Dropped 1.5 m flat on its back: the first touch is the fall's speed, and no body reports twice within impactGap.
    const flat = slopeWorld({ surface: 0 });
    const dropped = createRagdoll(flat, { skeleton: SK }), log = [];
    let time = 0;
    dropped.on('impact', (e) => log.push({ t: time, body: e.body, speed: e.speed, y: e.y, surface: e.surface }));
    dropped.start({ rider: lyingPose(0, 1.63, 0), bike: [30, 0.1, 0, 0, 0, 0.7071, 0.7071], v: [0, 0, 0], w: [0, 0, 0], steer: 0, omegaF: 0, omegaR: 0, cause: 'test' });
    for (let n = 0; n < 3 * 240; n++) { time = n * H; dropped.step(H); }
    assert.ok(log.length > 0, 'no impact landing on the back');
    const fall = Math.sqrt(2 * GRAVITY * 1.5);
    assert.ok(Math.abs(log[0].t - Math.sqrt(3 / GRAVITY)) < 0.08, `first impact at ${log[0].t.toFixed(2)} s`);
    assert.ok(Math.abs(log[0].speed - fall) < 1.2, `first impact at ${log[0].speed.toFixed(2)} m/s, fell at ${fall.toFixed(2)}`);
    assert.ok(Math.abs(log[0].y) < 0.05 && log[0].surface === 0, 'impact point is on the ground');
    for (const body of new Set(log.map((e) => e.body))) {
      const times = log.filter((e) => e.body === body).map((e) => e.t);
      for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= RAGDOLL.impactGap - 1e-9, `${body} reported twice within ${RAGDOLL.impactGap} s`);
    }
    pass(`impacts: none in 2 s of flight; a 1.5 m drop reports ${log.length} (first ${log[0].body} at ${log[0].speed.toFixed(1)} m/s, t ${log[0].t.toFixed(2)} s), each body at most once per ${RAGDOLL.impactGap} s`);
  }

  /* ---- 12. cost ---- */
  {
    const world = slopeWorld({ grade: 0.35, surface: 7 });
    const ragdoll = createRagdoll(world, { skeleton: SK });
    const go = () => startClear(ragdoll, world, crashInit(world, { speed: 12, w: [3, 0.5, 1], lift: 0.1, riderV: [0, 1, 2] }));
    go();
    for (let n = 0; n < 3000; n++) ragdoll.step(H);
    go();
    let restarts = 0;
    const t = performance.now();
    for (let n = 0; n < 20000; n++) {
      if (ragdoll.resting) { go(); restarts++; }
      ragdoll.step(H);
    }
    const ms = (performance.now() - t) / 20000;
    assert.ok(ms < 0.6, `${ms.toFixed(3)} ms per step`);
    pass(`cost: ${ms.toFixed(3)} ms per step over 20 000 steps of tumbling on 35% scree (${restarts} restarts)`);
  }

  console.log(`ragdoll-check ok: ${lines.length} checks in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
