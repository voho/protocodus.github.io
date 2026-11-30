// Run from fun/steil: node tests/snapshot-check.mjs
import assert from 'node:assert/strict';
import { createSnapshot, copySnapshot, lerpSnapshot, setAttitude, SNAPSHOT_FIELDS } from '../js/snapshot.js';

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} / ${expected}`);

// The contract's field list, written out again so a field dropped from
// snapshot.js is noticed here.
const FIELDS = `epoch px py pz qx qy qz qw vx vy vz speed steer spinF spinR crank
  omegaF omegaR cadence freehub lean pitch riderX riderY riderZ riderLean dab
  contactF contactR loadF loadR compF compR slipF slipR skidR surfaceF surfaceR
  cFx cFy cFz cRx cRy cRz nx ny nz s d sFront airTime mode gForce
  pedalling braking preload`.split(/\s+/);
const STEPPED = ['epoch', 'mode', 'surfaceF', 'surfaceR', 'dab'];
const ATTITUDE = ['qx', 'qy', 'qz', 'qw', 'lean', 'pitch'];

/* ===========================================================================
   createSnapshot
   ======================================================================== */
const blank = createSnapshot();
assert.deepEqual(Object.keys(blank).sort(), [...FIELDS, 'tumble', 'ragdoll'].sort());
assert.deepEqual([...SNAPSHOT_FIELDS].sort(), [...FIELDS].sort());
for (const key of FIELDS) assert.equal(typeof blank[key], 'number', `${key} is a number`);
assert.ok(blank.tumble instanceof Float32Array && blank.tumble.length === 15);
// An untouched snapshot is a bike standing upright at the origin.
assert.deepEqual([blank.qx, blank.qy, blank.qz, blank.qw], [0, 0, 0, 1]);
assert.deepEqual([blank.nx, blank.ny, blank.nz], [0, 1, 0]);
assert.notEqual(createSnapshot().tumble, blank.tumble, 'every snapshot owns its tumble buffer');

/* A quaternion for heading, then pitch (nose-up positive), then lean (left
   positive), in the frame's axes: +x left, +y up, +z forward. */
function attitude(heading, pitch, lean) {
  const axisAngle = (x, y, z, angle) => [x * Math.sin(angle / 2), y * Math.sin(angle / 2), z * Math.sin(angle / 2), Math.cos(angle / 2)];
  const multiply = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
  // A positive turn about +x drops the nose and one about +z lifts the left
  // side, hence the two minus signs.
  return multiply(multiply(axisAngle(0, 1, 0, heading), axisAngle(1, 0, 0, -pitch)), axisAngle(0, 0, 1, -lean));
}
const rotate = ([qx, qy, qz, qw], [vx, vy, vz]) => {
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  return [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx];
};
const pose = (snapshot, quaternion) => {
  [snapshot.qx, snapshot.qy, snapshot.qz, snapshot.qw] = quaternion;
  return setAttitude(snapshot);
};

/* ===========================================================================
   setAttitude: lean is positive to the left, pitch positive nose-up
   ======================================================================== */
// Heading 0 faces +Z with the frame's left along +X.
assert.ok(rotate(attitude(0, 0, 0.3), [0, 1, 0])[0] > 0, 'a left lean tips the top of the bike to the left');
assert.ok(rotate(attitude(0, 0.3, 0), [0, 0, 1])[1] > 0, 'a positive pitch lifts the nose');
near(rotate(attitude(Math.PI / 2, 0, 0), [0, 0, 1])[0], 1, 1e-12, 'heading π/2 faces +X');
const probe = createSnapshot();
for (const [heading, pitch, lean] of [[0, 0, 0], [1.1, 0, 0.5], [-2.4, 0.3, 0], [0.7, -0.4, -0.9], [3, 1.2, 1.3], [-0.2, -1.3, 2.6]]) {
  pose(probe, attitude(heading, pitch, lean));
  near(probe.lean, lean, 1e-12, `lean of heading ${heading}, pitch ${pitch}, lean ${lean}`);
  near(probe.pitch, pitch, 1e-12, `pitch of heading ${heading}, pitch ${pitch}, lean ${lean}`);
}
assert.equal(setAttitude(probe), probe);

/* ===========================================================================
   copySnapshot
   ======================================================================== */
function filled(offset, epoch = 3, mode = 0) {
  const snapshot = createSnapshot();
  FIELDS.forEach((key, i) => { snapshot[key] = offset + i * 0.25; });
  snapshot.tumble.forEach((_, i) => { snapshot.tumble[i] = offset - i; });
  Object.assign(snapshot, { epoch, mode, surfaceF: 1 + offset, surfaceR: 2 + offset, dab: offset > 5 ? 1 : -1 });
  return pose(snapshot, attitude(0.1 * offset, 0.02 * offset, 0.03 * offset));
}
const a = filled(1), b = filled(9);
const copy = createSnapshot();
assert.equal(copySnapshot(a, copy), copy);
assert.deepEqual(copy, a);
assert.notEqual(copy.tumble, a.tumble, 'the rider particles are copied, not shared');
copy.tumble[0] = 99;
assert.notEqual(a.tumble[0], 99);

/* ===========================================================================
   lerpSnapshot
   ======================================================================== */
const out = createSnapshot();
assert.equal(lerpSnapshot(a, b, 0.25, out), out);
for (const key of FIELDS) {
  if (STEPPED.includes(key)) assert.equal(out[key], b[key], `${key} is taken from the newer snapshot`);
  else if (!ATTITUDE.includes(key)) near(out[key], a[key] + (b[key] - a[key]) * 0.25, 1e-12, `${key} is blended`);
}
near(Math.hypot(out.qx, out.qy, out.qz, out.qw), 1, 1e-12, 'the blended quaternion is normalised');
// Neither mode is a crash, so there is nothing on the older side to blend.
assert.deepEqual(out.tumble, b.tumble);

// The ends of the blend are the two snapshots.
for (const [t, end] of [[0, a], [1, b]]) {
  lerpSnapshot(a, b, t, out);
  for (const key of FIELDS) {
    if (!STEPPED.includes(key)) near(out[key], end[key], 1e-12, `${key} at t = ${t}`);
  }
}

// Accumulated angles are blended as numbers, never wrapped: a wheel that
// turned from 1000 to 1003 rad is at 1001.5 halfway.
const rolling = createSnapshot(), rolled = createSnapshot();
Object.assign(rolling, { spinF: 1000, spinR: -40, crank: 7 });
Object.assign(rolled, { spinF: 1003, spinR: -46, crank: 7 + 4 * Math.PI });
lerpSnapshot(rolling, rolled, 0.5, out);
assert.deepEqual([out.spinF, out.spinR, out.crank], [1001.5, -43, 7 + 2 * Math.PI]);

// Lean and pitch come from the blended quaternion, whatever the snapshots
// claim, and take the short way through ±π.
const tilted = pose(createSnapshot(), attitude(0.4, 0.2, 0.1));
const tiltedMore = pose(createSnapshot(), attitude(0.4, 0.2, 0.5));
tilted.lean = tiltedMore.lean = 77;
tilted.pitch = tiltedMore.pitch = -77;
lerpSnapshot(tilted, tiltedMore, 0.5, out);
near(out.lean, 0.3, 1e-3, 'lean is recomputed');
near(out.pitch, 0.2, 1e-3, 'pitch is recomputed');
const upsideLeft = pose(createSnapshot(), attitude(0, 0, Math.PI - 0.1));
const upsideRight = pose(createSnapshot(), attitude(0, 0, -Math.PI + 0.1));
lerpSnapshot(upsideLeft, upsideRight, 0.5, out);
near(Math.abs(out.lean), Math.PI, 1e-9, 'a roll through upside-down does not swing back through upright');

// The same pose with every sign flipped must blend as the same pose, not
// collapse through zero.
const flipped = pose(createSnapshot(), attitude(0.4, 0.2, 0.5).map((component) => -component));
near(flipped.lean, 0.5, 1e-12, 'a quaternion and its negative are one attitude');
tilted.lean = 0.1;
lerpSnapshot(tilted, flipped, 0.5, out);
near(Math.hypot(out.qx, out.qy, out.qz, out.qw), 1, 1e-12, 'unit length across a sign flip');
near(out.lean, 0.3, 1e-3, 'lean blends the short way across a sign flip');
near(out.pitch, 0.2, 1e-3, 'pitch blends the short way across a sign flip');
const unflipped = createSnapshot();
lerpSnapshot(tilted, tiltedMore, 0.5, unflipped);
for (const key of ['qx', 'qy', 'qz', 'qw']) near(out[key], unflipped[key], 1e-12, `${key} ignores the sign of the newer quaternion`);

// A reset teleports the bike: nothing is blended across it.
const respawned = filled(40, 4);
for (const t of [0, 0.5, 1]) {
  lerpSnapshot(a, respawned, t, out);
  assert.deepEqual(out, respawned, `a new epoch shows the new snapshot at t = ${t}`);
}

// The rider particles blend only while both snapshots are a crash.
const crashing = filled(2, 3, 2), crashed = filled(6, 3, 2);
lerpSnapshot(crashing, crashed, 0.5, out);
out.tumble.forEach((value, i) => near(value, 4 - i, 1e-6, `tumble[${i}] is blended`));
assert.equal(out.mode, 2);
lerpSnapshot(a, crashed, 0.5, out);
assert.deepEqual(out.tumble, crashed.tumble, 'the first frame of a crash shows its particles where they are');
assert.equal(out.tumble.length, 15);

/* The rider's fifteen bodies, each a position and a quaternion: blended
   like the frame while both snapshots are a crash, shown as they are
   otherwise. Float32, hence the tolerances. */
function crashedWith(offset, flip = 1, mode = 2) {
  const snapshot = filled(offset, 3, mode);
  for (let i = 0; i < 15; i++) {
    const q = attitude(0.1 * i + offset, 0.05 * i - 0.02 * offset, 0.03 * offset).map((component) => flip * component);
    snapshot.ragdoll.set([offset + i, 2 * offset - i, 0.5 * i, ...q], 7 * i);
  }
  return snapshot;
}
const pose0 = crashedWith(2), pose1 = crashedWith(3);
const bodies = (snapshot) => [...snapshot.ragdoll];
const sameBodies = (actual, expected, message) => actual.forEach((value, i) => near(value, expected[i], 1e-6, `${message}: ragdoll[${i}]`));

const ragdollCopy = copySnapshot(pose0, createSnapshot());
assert.deepEqual(bodies(ragdollCopy), bodies(pose0), 'the bodies are copied');
assert.notEqual(ragdollCopy.ragdoll, pose0.ragdoll, 'the bodies are copied, not shared');

lerpSnapshot(pose0, pose1, 0.25, out);
for (let i = 0; i < 105; i += 7) {
  for (let k = 0; k < 3; k++) near(out.ragdoll[i + k], pose0.ragdoll[i + k] + (pose1.ragdoll[i + k] - pose0.ragdoll[i + k]) * 0.25, 1e-6, `body ${i / 7} position`);
  const q = [3, 4, 5, 6].map((k) => pose0.ragdoll[i + k] + (pose1.ragdoll[i + k] - pose0.ragdoll[i + k]) * 0.25);
  const length = Math.hypot(...q);
  [3, 4, 5, 6].forEach((k, n) => near(out.ragdoll[i + k], q[n] / length, 1e-6, `body ${i / 7} attitude`));
}
const blendedBodies = bodies(out);
// A body whose newer quaternion has every sign flipped is in the same pose.
lerpSnapshot(pose0, crashedWith(3, -1), 0.25, out);
sameBodies(bodies(out), blendedBodies, 'across a sign flip');
// Not in a crash on both sides: the newer bodies as they are.
for (const [older, newer] of [[crashedWith(2, 1, 1), pose1], [pose0, crashedWith(3, 1, 0)]]) {
  lerpSnapshot(older, newer, 0.25, out);
  assert.deepEqual(bodies(out), bodies(newer), `bodies with modes ${older.mode} → ${newer.mode}`);
}
// Before anything has crashed every pose is zero, and blends to zero, not NaN.
const unposed = filled(2, 3, 2), unposedToo = filled(3, 3, 2);
lerpSnapshot(unposed, unposedToo, 0.5, out);
assert.ok(out.ragdoll.every((value) => value === 0), 'zero poses stay zero');
// Into either input.
const intoPose0 = copySnapshot(pose0, createSnapshot()), intoPose1 = copySnapshot(pose1, createSnapshot());
sameBodies(bodies(lerpSnapshot(intoPose0, pose1, 0.25, intoPose0)), blendedBodies, 'blended into the older snapshot');
sameBodies(bodies(lerpSnapshot(pose0, intoPose1, 0.25, intoPose1)), blendedBodies, 'blended into the newer snapshot');

// `out` may be either input.
const expected = lerpSnapshot(a, b, 0.4, createSnapshot());
const intoOlder = copySnapshot(a, createSnapshot()), intoNewer = copySnapshot(b, createSnapshot());
assert.deepEqual(lerpSnapshot(intoOlder, b, 0.4, intoOlder), expected);
assert.deepEqual(lerpSnapshot(a, intoNewer, 0.4, intoNewer), expected);
assert.deepEqual(a, filled(1), 'the inputs are left alone');
assert.deepEqual(b, filled(9), 'the inputs are left alone');

console.log(`snapshot-check ok: ${FIELDS.length} fields, 15 tumble values and 15 rider bodies copied and blended`);
