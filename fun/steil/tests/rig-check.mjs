/* The rig: every pose solvePose can be asked for is a person on a bicycle.

   Across a sweep of snapshots — bars turned, cranks anywhere, the rider
   thrown to the ends of the springs, leaning, a foot down, loading a hop,
   in the air, crashed — the hands are on the grips and the feet on the
   pedals, every bone has its length and ends where the next begins, no
   joint is bent the wrong way or further than a person's, the pose changes
   a little when the snapshot changes a little, and the same snapshot always
   gives the same pose.

     node tests/rig-check.mjs        (from fun/steil) */
import assert from 'node:assert/strict';
import { SEGMENTS, POSE_STRIDE, RIDER_FIRST, createPose, solvePose, frameToWorld, poseToWorld } from '../js/rig.js';
import { createSnapshot, setAttitude } from '../js/snapshot.js';
import { BIKE, RIDER } from '../js/config.js';

const g = BIKE.geom, sk = RIDER.skeleton, P = RIDER.pose;
const DEG = Math.PI / 180;

assert.deepEqual(SEGMENTS, [
  'bike_frame', 'bike_fork', 'bike_wheel_f', 'bike_wheel_r', 'bike_crank', 'bike_pedal_l', 'bike_pedal_r',
  'rider_pelvis', 'rider_torso', 'rider_head',
  'rider_upperArm_l', 'rider_upperArm_r', 'rider_foreArm_l', 'rider_foreArm_r', 'rider_hand_l', 'rider_hand_r',
  'rider_thigh_l', 'rider_thigh_r', 'rider_shin_l', 'rider_shin_r', 'rider_foot_l', 'rider_foot_r',
]);
assert.equal(POSE_STRIDE, 7);
assert.equal(SEGMENTS[RIDER_FIRST], 'rider_pelvis');
assert.equal(SEGMENTS.length - RIDER_FIRST, 15, 'the rider is the fifteen bodies ragdoll.js simulates');
assert.equal(createPose().length, SEGMENTS.length * 7);

/* ---- reading a pose ---- */

const INDEX = Object.fromEntries(SEGMENTS.map((name, i) => [name, i]));
const at = (pose, name) => pose.subarray(INDEX[name] * 7, INDEX[name] * 7 + 3);
const quat = (pose, name) => pose.subarray(INDEX[name] * 7 + 3, INDEX[name] * 7 + 7);
function rotate(q, [x, y, z]) {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
}
const unrotate = (q, v) => rotate([-q[0], -q[1], -q[2], q[3]], v);
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a) => Math.hypot(a[0], a[1], a[2]);
const distance = (a, b) => length(sub(a, b));
const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (length(a) * length(b)))));
// A point of a segment's own space, in frame space.
const point = (pose, name, local) => add(at(pose, name), rotate(quat(pose, name), local));
const turnBetween = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
const quatX = (a) => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
const quatY = (a) => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
const quatZ = (a) => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
const times = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

/* A snapshot with the frame heading south, pitched (+ nose up) and leaned
   (+ left), as bike.js builds it. */
function snapshot(fields = {}) {
  const { lean = 0, pitch = 0, ...rest } = fields;
  const s = createSnapshot();
  const q = times(quatX(-pitch), quatZ(-lean));
  Object.assign(s, { qx: q[0], qy: q[1], qz: q[2], qw: q[3] }, rest);
  return setAttitude(s);
}

/* ---- what is true of every riding pose ---- */

const worst = {
  hand: 0, sole: 0, bone: 0, elbow: [Infinity, 0], knee: [Infinity, 0], ankle: [Infinity, -Infinity],
  wrist: 0, neck: 0, hip: [Infinity, -Infinity], shoulder: 0,
};
const span = (pair, value) => { pair[0] = Math.min(pair[0], value); pair[1] = Math.max(pair[1], value); };

function checkCommon(pose, label) {
  for (let i = 0; i < pose.length; i++) assert.ok(Number.isFinite(pose[i]), `${label}: ${SEGMENTS[Math.floor(i / 7)]} is not finite`);
  for (const name of SEGMENTS) {
    const q = quat(pose, name);
    assert.ok(Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) < 1e-5, `${label}: ${name} quaternion is not unit`);
  }
}

// One limb: the bones have their lengths, each ends where the next begins, and the joint is a hinge bent the right way.
function checkLimb(pose, label, side, [upper, lower, end], [a, b], limits, tally) {
  const s = side === 'l' ? 1 : -1;
  const root = at(pose, `${upper}_${side}`), joint = at(pose, `${lower}_${side}`), tip = at(pose, `${end}_${side}`);
  for (const [from, to, len, name] of [[root, joint, a, upper], [joint, tip, b, lower]]) {
    const error = Math.abs(distance(from, to) - len);
    worst.bone = Math.max(worst.bone, error);
    assert.ok(error < 1e-4, `${label}: ${name}_${side} is ${error.toFixed(6)} m off its length`);
  }
  assert.ok(distance(point(pose, `${upper}_${side}`, [0, -a, 0]), joint) < 1e-4, `${label}: ${upper}_${side} does not point at its joint`);
  assert.ok(distance(point(pose, `${lower}_${side}`, [0, -b, 0]), tip) < 1e-4, `${label}: ${lower}_${side} does not point at its end`);

  const bend = Math.PI - angleBetween(sub(root, joint), sub(tip, joint));
  span(tally, bend);
  assert.ok(bend >= limits[2] - 1e-3, `${label}: ${lower}_${side} joint is straight or bent backwards (${(bend / DEG).toFixed(1)}°)`);
  assert.ok(bend <= 150 * DEG + 1e-3, `${label}: ${lower}_${side} joint is folded ${(bend / DEG).toFixed(1)}°`);
  /* Seen from the upper bone the lower one swings in its x–y plane, away
     from +x, the side the kneecap or the point of the elbow is on (-x for a
     mirrored right limb): the hinge ragdoll.js continues from. */
  const lowerDir = unrotate(quat(pose, `${upper}_${side}`), sub(tip, joint));
  assert.ok(s * lowerDir[0] < 0, `${label}: ${lower}_${side} bends the wrong way`);
  assert.ok(Math.abs(lowerDir[2]) < 1e-4, `${label}: ${lower}_${side} leaves the bend plane`);
  const hinge = dot(rotate(quat(pose, `${lower}_${side}`), [0, 0, 1]), rotate(quat(pose, `${upper}_${side}`), [0, 0, 1]));
  assert.ok(hinge > 0.9999, `${label}: ${lower}_${side} is rolled about its bone against the upper one`);
}

function checkRiding(s, pose, label) {
  checkCommon(pose, label);

  // The body is in one piece.
  const mirrored = (v, side) => [side === 'l' ? v[0] : -v[0], v[1], v[2]];
  assert.ok(distance(point(pose, 'rider_pelvis', [0, sk.waist[0], sk.waist[1]]), at(pose, 'rider_torso')) < 1e-4, `${label}: waist`);
  assert.ok(distance(point(pose, 'rider_torso', [0, sk.neck[0], sk.neck[1]]), at(pose, 'rider_head')) < 1e-4, `${label}: neck`);
  for (const side of ['l', 'r']) {
    assert.ok(distance(point(pose, 'rider_torso', mirrored(sk.shoulder, side)), at(pose, `rider_upperArm_${side}`)) < 1e-4, `${label}: shoulder_${side}`);
    assert.ok(distance(point(pose, 'rider_pelvis', mirrored(sk.hip, side)), at(pose, `rider_thigh_${side}`)) < 1e-4, `${label}: hip_${side}`);
    checkLimb(pose, label, side, ['rider_upperArm', 'rider_foreArm', 'rider_hand'], [sk.upperArm, sk.foreArm], P.elbow, worst.elbow);
    checkLimb(pose, label, side, ['rider_thigh', 'rider_shin', 'rider_foot'], [sk.thigh, sk.shin], P.knee, worst.knee);
  }

  // The bike: fork about its own +y at the headset, wheels on their axles, pedals on the crank.
  assert.ok(distance(at(pose, 'bike_fork'), [0, g.headset[0], g.headset[1]]) < 1e-6, `${label}: fork origin`);
  assert.ok(turnBetween(quat(pose, 'bike_fork'), times(quatX(-g.headAngle), quatY(s.steer))) < 1e-3, `${label}: fork turn`);
  assert.ok(distance(point(pose, 'bike_fork', [0, g.forkAxle[0], g.forkAxle[1]]), at(pose, 'bike_wheel_f')) < 1e-5, `${label}: front axle`);
  assert.ok(distance(at(pose, 'bike_wheel_r'), [0, g.rearAxle[0], g.rearAxle[1]]) < 1e-6, `${label}: rear axle`);
  assert.ok(turnBetween(quat(pose, 'bike_wheel_r'), quatX(s.spinR)) < 1e-3, `${label}: rear wheel spin`);
  assert.ok(turnBetween(quat(pose, 'bike_wheel_f'), times(quat(pose, 'bike_fork'), quatX(s.spinF))) < 1e-3, `${label}: front wheel spin`);
  assert.ok(distance(point(pose, 'bike_crank', [g.pedalQ, 0, g.crankL]), at(pose, 'bike_pedal_l')) < 1e-5, `${label}: left pedal on its crank`);
  assert.ok(distance(point(pose, 'bike_crank', [-g.pedalQ, 0, -g.crankL]), at(pose, 'bike_pedal_r')) < 1e-5, `${label}: right pedal on its crank`);

  for (const side of ['l', 'r']) {
    const sign = side === 'l' ? 1 : -1;
    // Hands: the middle of the palm on the middle of the grip, the hand along the grip.
    const grip = point(pose, 'bike_fork', mirrored(g.grip, side));
    const hand = distance(point(pose, `rider_hand_${side}`, mirrored(sk.palm, side)), grip);
    worst.hand = Math.max(worst.hand, hand);
    assert.ok(hand < 0.005, `${label}: hand_${side} is ${(hand * 1000).toFixed(1)} mm off its grip`);
    const along = rotate(quat(pose, 'bike_fork'), [P.gripAxis[0], sign * P.gripAxis[1], sign * P.gripAxis[2]]);
    assert.ok(angleBetween(rotate(quat(pose, `rider_hand_${side}`), [1, 0, 0]), along) < 3 * DEG, `${label}: hand_${side} lies across its grip`);
    const wrist = angleBetween(rotate(quat(pose, `rider_foreArm_${side}`), [0, -1, 0]), rotate(quat(pose, `rider_hand_${side}`), [0, -1, 0]));
    worst.wrist = Math.max(worst.wrist, wrist);
    assert.ok(wrist < 70 * DEG, `${label}: wrist_${side} is bent ${(wrist / DEG).toFixed(0)}°`);

    // Feet: the sole on the pedal's pins over the axle, unless that foot is on its way to the ground.
    const sole = point(pose, `rider_foot_${side}`, [0, sk.sole[0], sk.sole[1]]);
    if (sign * s.dab <= 0) {
      const off = distance(sole, point(pose, `bike_pedal_${side}`, [0, P.pedalTop, 0]));
      worst.sole = Math.max(worst.sole, off);
      assert.ok(off < 0.005, `${label}: sole_${side} is ${(off * 1000).toFixed(1)} mm off its pedal`);
      // A pedal lies flat under the sole: no roll or yaw, only its own axle's turn.
      const q = quat(pose, `bike_pedal_${side}`);
      assert.ok(Math.abs(q[1]) < 1e-6 && Math.abs(q[2]) < 1e-6, `${label}: pedal_${side} turns off its axle`);
      assert.ok(turnBetween(q, quat(pose, `rider_foot_${side}`)) < 1e-3, `${label}: pedal_${side} is not flat under the sole`);
    }
    // Toes up (-) or down (+) from square to the shin.
    const shinUp = rotate(quat(pose, `rider_shin_${side}`), [0, 1, 0]);
    const toes = rotate(quat(pose, `rider_foot_${side}`), [0, 0, 1]);
    const ankle = Math.asin(Math.max(-1, Math.min(1, -dot(shinUp, toes))));
    span(worst.ankle, ankle);
    assert.ok(ankle > -35 * DEG && ankle < 55 * DEG, `${label}: ankle_${side} is at ${(ankle / DEG).toFixed(0)}°`);

    // Thigh against the line of the pelvis: 0 is standing straight, + is the knee brought forward.
    const thigh = unrotate(quat(pose, 'rider_pelvis'), rotate(quat(pose, `rider_thigh_${side}`), [0, -1, 0]));
    const flexion = Math.atan2(thigh[2], -thigh[1]);
    span(worst.hip, flexion);
    assert.ok(flexion > -15 * DEG && flexion < 130 * DEG, `${label}: hip_${side} is flexed ${(flexion / DEG).toFixed(0)}°`);
    assert.ok(Math.abs(Math.asin(thigh[0])) < 50 * DEG, `${label}: thigh_${side} is splayed ${(Math.asin(thigh[0]) / DEG).toFixed(0)}°`);
    /* The upper arm stays within the shoulder's cone: 100° around a line
       forward, outward and a little down (the reference ragdoll.js limits
       the same joint about), which keeps it from behind the back and from
       straight overhead. */
    const arm = unrotate(quat(pose, 'rider_torso'), rotate(quat(pose, `rider_upperArm_${side}`), [0, -1, 0]));
    const swung = angleBetween(arm, [sign * 0.55, -0.35, 0.75]);
    worst.shoulder = Math.max(worst.shoulder, swung);
    assert.ok(swung < 105 * DEG, `${label}: upperArm_${side} is ${(swung / DEG).toFixed(0)}° from the middle of the shoulder's range`);
  }

  const neck = turnBetween(quat(pose, 'rider_torso'), quat(pose, 'rider_head'));
  worst.neck = Math.max(worst.neck, neck);
  assert.ok(neck < P.neck + 1e-3, `${label}: the neck is turned ${(neck / DEG).toFixed(0)}°`);
  // Nobody rides through the saddle.
  assert.ok(at(pose, 'rider_pelvis')[1] >= g.seat[0] + P.seatClear - 1e-6, `${label}: the pelvis is in the saddle`);
}

/* ---- the sweep ---- */

// Deterministic "random" numbers in [0, 1).
let seed = 20261126;
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const between = (lo, hi) => lo + (hi - lo) * random();
const pick = (...values) => values[Math.floor(random() * values.length)];

/* The ends of what the physics can report: the rider springs' travel and
   the shift control (BIKE.rider, BIKE.hop, BIKE.brake), the bars' lock, the
   lean and pitch at which bike.js calls a crash. */
const RANGE = {
  steer: [-BIKE.lean.steerMax, BIKE.lean.steerMax],
  crank: [0, 4 * Math.PI],
  riderX: [-0.10, 0.10],
  riderY: [-BIKE.rider.travel, BIKE.hop.extend + 0.03],
  riderZ: [-BIKE.rider.shift - BIKE.brake.shiftBack - 0.03, BIKE.rider.shift + 0.03],
  riderLean: [-0.40, 0.40],
  dab: [-1, 1],
  preload: [0, 1],
  braking: [0, 1],
  airTime: [0, 1.2],
  lean: [-0.9, 0.9],
  pitch: [-0.8, 0.8],
  heading: [-Math.PI, Math.PI],
};

/* A whole snapshot from the ranges. A foot goes down only as bike.js puts
   it down: on the ground, nearly stopped, the bike held within a few
   degrees of upright by that foot (BIKE.low), and nobody pedalling. */
function draw(riding = random() < 0.7) {
  const fields = {};
  for (const [key, [lo, hi]] of Object.entries(RANGE)) fields[key] = between(lo, hi);
  const speed = riding ? pick(0, 0.5, 3, 9, 16) : pick(0, 0.5, 1.2), heading = fields.heading;
  delete fields.heading;
  Object.assign(fields, {
    vx: speed * Math.sin(heading), vz: speed * Math.cos(heading), vy: between(-0.4, 0.2) * speed, speed,
    cadence: pick(0, 0, 1, 5, 14), pedalling: pick(0, 1),
    spinF: between(-50, 5000), spinR: between(-50, 5000),
    dab: 0, mode: pick(0, 0, 1),
    nx: between(-0.3, 0.3), nz: between(-0.3, 0.3),
  });
  if (!riding) {
    Object.assign(fields, {
      dab: pick(-1, 1, fields.dab), mode: 0, cadence: 0, pedalling: 0,
      lean: between(-0.3, 0.3), pitch: between(-0.4, 0.4), nx: between(-0.1, 0.1), nz: between(-0.1, 0.1),
    });
  }
  if (fields.mode === 0) fields.airTime = 0;
  const n = Math.hypot(fields.nx, 1, fields.nz);
  Object.assign(fields, { nx: fields.nx / n, ny: 1 / n, nz: fields.nz / n });
  return fields;
}

/* What no input may break, however little sense it makes: every number
   finite, every quaternion unit, the body in one piece. */
function anything() {
  const fields = draw(true);
  for (const key of ['steer', 'riderX', 'riderY', 'riderZ', 'riderLean', 'lean', 'pitch']) fields[key] *= between(0, 4);
  Object.assign(fields, { dab: between(-2, 2), preload: between(-1, 2), braking: between(-1, 2), airTime: between(0, 5), cadence: between(0, 30) });
  if (random() < 0.2) Object.assign(fields, { nx: 0, ny: 0, nz: 0 });
  if (random() < 0.2) Object.assign(fields, { nx: 1, ny: 0, nz: 0 });
  return fields;
}

let count = 0;
const pose = createPose();

// The corners first: every reported extreme at once is where limbs run out.
for (let corner = 0; corner < 512; corner++) {
  const fields = { cadence: corner & 256 ? 12 : 0, speed: 8, vz: 8 };
  ['steer', 'crank', 'riderX', 'riderY', 'riderZ', 'riderLean', 'preload', 'braking'].forEach((key, bit) => {
    fields[key] = RANGE[key][(corner >> bit) & 1];
  });
  fields.crank = (corner & 2 ? 0.5 : 0) * Math.PI + (corner & 256 ? 0.3 : 0);
  const s = snapshot(fields);
  checkRiding(s, solvePose(s, pose), `corner ${corner}`);
  count++;
}
const told = (s) => JSON.stringify(s, (key, value) => (ArrayBuffer.isView(value) ? undefined : typeof value === 'number' ? +value.toFixed(3) : value));
for (let i = 0; i < 20000; i++) {
  const s = snapshot(draw());
  checkRiding(s, solvePose(s, pose), `random ${i} ${told(s)}`);
  count++;
}
for (let i = 0; i < 20000; i++) {
  const s = snapshot(anything());
  solvePose(s, pose);
  const label = `anything ${i} ${told(s)}`;
  checkCommon(pose, label);
  for (const side of ['l', 'r']) {
    for (const [a, b, len] of [['rider_upperArm', 'rider_foreArm', sk.upperArm], ['rider_foreArm', 'rider_hand', sk.foreArm],
      ['rider_thigh', 'rider_shin', sk.thigh], ['rider_shin', 'rider_foot', sk.shin]]) {
      assert.ok(Math.abs(distance(at(pose, `${a}_${side}`), at(pose, `${b}_${side}`)) - len) < 1e-4, `${label}: ${a}_${side} length`);
    }
  }
  count++;
}

/* ---- the poses mean what they should ---- */

const neutral = solvePose(snapshot({ speed: 8, vz: 8 }), createPose());
const solved = (fields) => solvePose(snapshot({ speed: 8, vz: 8, ...fields }), createPose());
const hipsOf = (p) => Array.from(at(p, 'rider_pelvis'));
{
  const hips = hipsOf(neutral);
  assert.ok(Math.abs(hips[0]) < 1e-9 && Math.abs(hips[1] - P.hips[0]) < 1e-6 && Math.abs(hips[2] - P.hips[1]) < 1e-6, 'neutral hips are RIDER.pose.hips');
  // The attack position: knees and elbows well bent, back pitched forward, left foot leading on level cranks.
  const up = rotate(quat(neutral, 'rider_torso'), [0, 1, 0]);
  const pitch = Math.atan2(up[2], up[1]) / DEG;
  assert.ok(pitch > 40 && pitch < 75, `the back is pitched ${pitch.toFixed(0)}° forward`);
  assert.ok(Math.abs(at(neutral, 'bike_pedal_l')[1]) < 1e-6 && at(neutral, 'bike_pedal_l')[2] > 0, 'level cranks, left foot forward');
  /* Elbows out and back, never winged up; knees forward and a little out.
     The arms hang nearly straight down to the bars from a flat back, so
     "down" across that line would be inward: level is as low as they go. */
  const elbow = sub(at(neutral, 'rider_foreArm_l'), at(neutral, 'rider_upperArm_l'));
  const wristLine = sub(at(neutral, 'rider_hand_l'), at(neutral, 'rider_upperArm_l'));
  const out = sub(elbow, wristLine.map((v) => v * dot(elbow, wristLine) / dot(wristLine, wristLine)));
  assert.ok(out[0] > 0.1 && out[2] < 0 && out[1] < 0.15 * out[0], `left elbow points out and back (${out.map((v) => v.toFixed(2))})`);
  assert.ok(at(neutral, 'rider_shin_l')[2] > at(neutral, 'rider_thigh_l')[2] + 0.2, 'left knee is ahead of its hip');
  assert.ok(at(neutral, 'rider_shin_l')[0] > at(neutral, 'rider_thigh_l')[0], 'left knee is outside its hip');
  // Symmetry: the right arm is the left arm in a mirror when nothing is turned.
  const l = at(neutral, 'rider_foreArm_l'), r = at(neutral, 'rider_foreArm_r');
  assert.ok(distance(l, [-r[0], r[1], r[2]]) < 1e-6, 'the arms mirror each other');
  const ql = quat(neutral, 'rider_foreArm_l'), qr = quat(neutral, 'rider_foreArm_r');
  assert.ok(Math.hypot(ql[0] - qr[0], ql[1] + qr[1], ql[2] + qr[2], ql[3] - qr[3]) < 1e-6, 'the arm frames mirror each other');
}
assert.ok(hipsOf(solved({ riderY: -0.1 }))[1] < hipsOf(neutral)[1] - 0.09, 'riderY lowers the hips');
assert.ok(hipsOf(solved({ riderZ: -0.1 }))[2] < hipsOf(neutral)[2] - 0.09, 'riderZ moves the hips back');
assert.ok(hipsOf(solved({ riderX: 0.05 }))[0] > 0.04, 'riderX moves the hips left');
assert.ok(hipsOf(solved({ braking: 1 }))[2] < hipsOf(neutral)[2] - 0.02, 'braking shifts the hips back');
assert.ok(hipsOf(solved({ preload: 1 }))[1] < hipsOf(neutral)[1] - 0.01, 'preload compresses the stance');
assert.ok(hipsOf(solved({ mode: 1, airTime: 1 }))[1] > hipsOf(neutral)[1] + 0.01, 'the rider extends in the air');
// Rolled left, the torso's left side drops (its up axis lies mostly forward, so that says little).
assert.ok(rotate(quat(solved({ riderLean: 0.2 }), 'rider_torso'), [1, 0, 0])[1] < -0.15, 'riderLean rolls the torso left');
{
  const turned = solved({ steer: 0.4 });
  assert.ok(at(turned, 'rider_upperArm_r')[2] > at(neutral, 'rider_upperArm_r')[2] + 0.01, 'the outside shoulder follows the bars forward');
  assert.ok(at(turned, 'rider_upperArm_l')[2] < at(neutral, 'rider_upperArm_l')[2] - 0.01, 'the inside shoulder follows the bars back');
}

// Cranks: the physics' angle while the legs turn, the nearer level once they stop.
for (const crank of [0.3, 1.2, 2.2, 3.5, 4.4, 5.9, 40.1]) {
  const turning = solved({ crank, cadence: 10 });
  assert.ok(turnBetween(quat(turning, 'bike_crank'), quatX(crank)) < 1e-3, `pedalling: the cranks are at ${crank}`);
  const coasting = solved({ crank, cadence: 0 });
  assert.ok(Math.abs(at(coasting, 'bike_pedal_l')[1]) < 1e-6, `coasting from ${crank}: the cranks are level`);
  const level = Math.PI * Math.round(crank / Math.PI);
  assert.ok(turnBetween(quat(coasting, 'bike_crank'), quatX(level)) < 1e-3, `coasting from ${crank}: the nearer level`);
}

// A foot down: flat on the ground beside the bike, on the side asked for, the rider seated.
for (const side of [1, -1]) {
  for (const lean of [0, 0.12 * side]) {
    const s = snapshot({ dab: side, lean, speed: 0.3, vz: 0.3 });
    const down = solvePose(s, createPose());
    checkRiding(s, down, `dab ${side}`);
    const name = side > 0 ? 'rider_foot_l' : 'rider_foot_r';
    // The ground is level in the world; seen from the leaned frame it is the plane through the tyres' line.
    const up = unrotate([s.qx, s.qy, s.qz, s.qw], [0, 1, 0]);
    const sole = point(down, name, [0, sk.sole[0], sk.sole[1]]);
    const height = dot(sub(sole, [0, -g.bbHeight, 0]), up);
    assert.ok(Math.abs(height) < 0.01, `dab ${side}, lean ${lean}: the sole is ${(height * 1000).toFixed(0)} mm off the ground`);
    assert.ok(side * sole[0] > 0.25, `dab ${side}: the foot is out to its own side`);
    assert.ok(angleBetween(rotate(quat(down, name), [0, 1, 0]), up) < 2 * DEG, `dab ${side}: the foot is flat`);
    assert.ok(at(down, 'rider_pelvis')[1] < P.hips[0] - 0.15, `dab ${side}: the rider sits`);
    assert.ok(Math.abs(quat(down, side > 0 ? 'bike_pedal_l' : 'bike_pedal_r')[0]) < 1e-6, `dab ${side}: the pedal left alone hangs level`);
  }
}

// The head: along the velocity, level with the horizon.
{
  const s = snapshot({ lean: 0.45, speed: 10, vx: 10 * Math.sin(0.3), vz: 10 * Math.cos(0.3) });
  const p = solvePose(s, createPose());
  const frame = [s.qx, s.qy, s.qz, s.qw];
  const gaze = rotate(frame, rotate(quat(p, 'rider_head'), [0, 0, 1]));
  const toward = Math.atan2(gaze[0], gaze[2]);
  assert.ok(Math.abs(toward - 0.3) < 0.08, `the head looks ${toward.toFixed(2)} rad off south, the velocity 0.30`);
  assert.ok(gaze[1] < 0 && gaze[1] > -0.4, 'the head looks a little down, at the trail');
  const ear = rotate(frame, rotate(quat(p, 'rider_head'), [1, 0, 0]));
  assert.ok(Math.abs(ear[1]) < 0.12, `the head is level while the bike leans (${ear[1].toFixed(2)})`);
  const still = solvePose(snapshot({ pitch: -0.3 }), createPose());
  assert.ok(rotate(quat(still, 'rider_head'), [0, 0, 1])[2] > 0.8, 'standing still, the head looks ahead');
}

/* ---- continuity: a small change in the snapshot is a small change in the pose ---- */

let jump = 0, swing = 0;
function sweep(base, key, lo, hi, steps, set = (fields, value) => { fields[key] = value; }) {
  const a = createPose(), b = createPose();
  let prev = a, next = b;
  for (let i = 0; i <= steps; i++) {
    const fields = { ...base };
    set(fields, lo + (hi - lo) * i / steps);
    const s = snapshot(fields);
    solvePose(s, next);
    if (i > 0) {
      for (let seg = 0; seg < SEGMENTS.length; seg++) {
        // Wheels turn as fast as they are told to.
        if (seg === 2 || seg === 3) continue;
        const k = seg * 7;
        const moved = Math.hypot(next[k] - prev[k], next[k + 1] - prev[k + 1], next[k + 2] - prev[k + 2]);
        const same = Math.abs(next[k + 3] * prev[k + 3] + next[k + 4] * prev[k + 4] + next[k + 5] * prev[k + 5] + next[k + 6] * prev[k + 6]);
        const turned = 2 * Math.acos(Math.min(1, same));
        jump = Math.max(jump, moved);
        swing = Math.max(swing, turned);
        assert.ok(moved < 0.03 && turned < 0.25,
          `${SEGMENTS[seg]} jumps ${(moved * 1000).toFixed(0)} mm / ${(turned / DEG).toFixed(0)}° as ${key} passes ${(lo + (hi - lo) * i / steps).toFixed(4)} from ${JSON.stringify(base)}`);
      }
    }
    [prev, next] = [next, prev];
  }
}
const heading = (fields, value) => { fields.vx = 8 * Math.sin(value); fields.vz = 8 * Math.cos(value); };
const pace = (fields, value) => { fields.vx = value * 0.6; fields.vz = value * 0.8; fields.speed = Math.abs(value); };
for (let i = 0; i < 8; i++) {
  const base = i === 0 ? { speed: 8, vz: 8 } : draw(i % 3 > 0);
  for (const key of ['steer', 'riderX', 'riderY', 'riderZ', 'riderLean', 'dab', 'preload', 'braking', 'lean', 'pitch']) {
    sweep(base, key, RANGE[key][0], RANGE[key][1], 1000);
  }
  // Coasting, where the cranks are drawn to level; barely turning; and pedalling.
  sweep({ ...base, cadence: 0 }, 'crank', -2 * Math.PI, 2 * Math.PI, 8000);
  sweep({ ...base, cadence: 0.7 }, 'crank', -2 * Math.PI, 2 * Math.PI, 8000);
  sweep({ ...base, cadence: 12 }, 'crank', -2 * Math.PI, 2 * Math.PI, 4000);
  sweep({ ...base, crank: 1.1 }, 'cadence', 0, 6, 1000);
  sweep({ ...base, mode: 1 }, 'airTime', 0, 1.2, 1000);
  sweep(base, 'heading', -Math.PI, Math.PI, 2000, heading);
  // Through a standstill, where "along the velocity" stops meaning anything.
  sweep(base, 'speed', -6, 6, 2000, pace);
}

/* ---- determinism: the pose is a function of the snapshot and nothing else ---- */

{
  const a = snapshot(draw()), b = snapshot(draw(false));
  const first = solvePose(a, createPose()).slice();
  const dirty = createPose().fill(123);
  solvePose(b, createPose());
  assert.deepEqual(solvePose(a, dirty), first, 'the same snapshot gives the same pose, whatever was solved before and whatever the buffer held');
  const twin = snapshot({});
  Object.assign(twin, a, { tumble: a.tumble.slice(), ragdoll: a.ragdoll && a.ragdoll.slice() });
  assert.deepEqual(solvePose(twin, createPose()), first, 'an equal snapshot gives an equal pose');
  assert.equal(solvePose(a, dirty), dirty, 'solvePose returns the pose it was given');
}

/* ---- frame space and the world ---- */

{
  const s = snapshot({ lean: 0.3, pitch: -0.2, px: 12, py: 2040, pz: -7 });
  const q = [s.qx, s.qy, s.qz, s.qw];
  const out = frameToWorld(s, 0.1, 0.9, -0.2, {});
  assert.ok(distance([out.x, out.y, out.z], add([12, 2040, -7], rotate(q, [0.1, 0.9, -0.2]))) < 1e-9, 'frameToWorld');
  const up = frameToWorld(s, 0, 1, 0, {});
  assert.ok(up.x - 12 > 0.2, 'leaning left tips the frame\'s up toward +x');
  const p = solvePose(s, createPose());
  const world = poseToWorld(s, p, createPose());
  for (const name of SEGMENTS) {
    const local = at(p, name);
    const there = frameToWorld(s, local[0], local[1], local[2], {});
    assert.ok(distance(at(world, name), [there.x, there.y, there.z]) < 2e-4, `poseToWorld: ${name} position`);
    assert.ok(turnBetween(quat(world, name), times(q, quat(p, name))) < 1e-3, `poseToWorld: ${name} attitude`);
  }

  /* A crash: the ragdoll's world poses come back as the same poses seen
     from the frame, so handing the riding pose to the ragdoll and drawing
     what it holds changes nothing. */
  const crashed = snapshot({ lean: 0.3, pitch: -0.2, px: 12, py: 2040, pz: -7, mode: 2 });
  crashed.ragdoll.set(world.subarray(RIDER_FIRST * 7));
  const back = solvePose(crashed, createPose());
  checkCommon(back, 'ragdoll');
  for (let i = RIDER_FIRST; i < SEGMENTS.length; i++) {
    // The world pose is float32 at 2 km: a quarter of a millimetre.
    assert.ok(distance(at(back, SEGMENTS[i]), at(p, SEGMENTS[i])) < 5e-4, `ragdoll: ${SEGMENTS[i]} position`);
    assert.ok(turnBetween(quat(back, SEGMENTS[i]), quat(p, SEGMENTS[i])) < 1e-3, `ragdoll: ${SEGMENTS[i]} attitude`);
  }
  count++;
}

/* ---- a snapshot whose ragdoll was never written is draped over the five tumble points ---- */

function checkDraped(s, label) {
  const p = solvePose(s, createPose());
  checkCommon(p, label);
  for (const side of ['l', 'r']) {
    for (const [a, b, len] of [['rider_upperArm', 'rider_foreArm', sk.upperArm], ['rider_foreArm', 'rider_hand', sk.foreArm],
      ['rider_thigh', 'rider_shin', sk.thigh], ['rider_shin', 'rider_foot', sk.shin]]) {
      assert.ok(Math.abs(distance(at(p, `${a}_${side}`), at(p, `${b}_${side}`)) - len) < 1e-4, `${label}: ${a}_${side} length`);
      assert.ok(distance(point(p, `${a}_${side}`, [0, -len, 0]), at(p, `${b}_${side}`)) < 1e-4, `${label}: ${a}_${side} points at ${b}`);
    }
    // A mirrored right limb bends toward its own -x.
    const s1 = side === 'l' ? 1 : -1;
    const shin = unrotate(quat(p, `rider_thigh_${side}`), sub(at(p, `rider_foot_${side}`), at(p, `rider_shin_${side}`)));
    assert.ok(s1 * shin[0] < 1e-4, `${label}: knee_${side} bends backwards`);
  }
  assert.ok(distance(point(p, 'rider_pelvis', [0, sk.waist[0], sk.waist[1]]), at(p, 'rider_torso')) < 1e-4, `${label}: waist`);
  count++;
  return p;
}
{
  // The five points as bike.js throws them, on the bike.
  const s = snapshot({ mode: 2, lean: 0.4, px: 3, py: 2000, pz: 5 });
  const q = [s.qx, s.qy, s.qz, s.qw];
  [[0, 1.36, 0.27], [0, 1.16, 0.23], [0, 0.74, 0.03], [0, 0.40, 0.23], [0, 0, 0.03]].forEach((local, i) => {
    s.tumble.set(add([3, 2000, 5], rotate(q, local)), i * 3);
  });
  const p = checkDraped(s, 'tumble');
  assert.ok(distance(at(p, 'rider_pelvis'), [0, 0.74, 0.03]) < 1e-3, 'tumble: the pelvis is the hips\' point');
  assert.ok(at(p, 'rider_head')[1] > at(p, 'rider_torso')[1], 'tumble: head above the waist');
  assert.ok(at(p, 'rider_foot_l')[1] < at(p, 'rider_shin_l')[1], 'tumble: feet below the knees');
  // Every point in one place, and a random scatter, must still give a whole body.
  checkDraped(snapshot({ mode: 2 }), 'tumble at a point');
  for (let i = 0; i < 2000; i++) {
    const scattered = snapshot({ mode: 2, lean: between(-3, 3), pitch: between(-3, 3) });
    for (let k = 0; k < 15; k++) scattered.tumble[k] = between(-1, 1);
    checkDraped(scattered, `tumble scatter ${i}`);
  }
}

const deg = (value) => (value / DEG).toFixed(0);
console.log(`rig-check ok: ${count} poses — hands within ${(worst.hand * 1000).toFixed(2)} mm, soles within ${(worst.sole * 1000).toFixed(2)} mm, `
  + `bones within ${(worst.bone * 1e6).toFixed(0)} µm; elbows ${deg(worst.elbow[0])}–${deg(worst.elbow[1])}°, knees ${deg(worst.knee[0])}–${deg(worst.knee[1])}°, `
  + `ankles ${deg(worst.ankle[0])}–${deg(worst.ankle[1])}°, hips ${deg(worst.hip[0])}–${deg(worst.hip[1])}°, wrists ≤ ${deg(worst.wrist)}°, `
  + `shoulders ≤ ${deg(worst.shoulder)}°, neck ≤ ${deg(worst.neck)}°; largest step in the continuity sweeps ${(jump * 1000).toFixed(1)} mm / ${deg(swing)}°`);
