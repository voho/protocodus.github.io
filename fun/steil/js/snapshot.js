/* The bike's observable state, as plain numbers.

   bike.js fills one of these after every step; main keeps the last two and
   draws a blend of them, so the picture moves smoothly whatever the display
   rate. Everything that draws, sounds or scores reads a snapshot and nothing
   else, which is what keeps those modules free of the physics.

   Frame space: origin at the bottom bracket, +x left, +y up, +z forward.
   Signed values are positive to the left. */

/* Written out field by field, not built in a loop: an object given sixty
   properties through computed keys falls into V8's dictionary mode, and this
   one is read on every drawn frame by a dozen modules. */
export function createSnapshot() {
  return {
    epoch: 0,
    px: 0, py: 0, pz: 0,
    qx: 0, qy: 0, qz: 0, qw: 1,
    vx: 0, vy: 0, vz: 0, speed: 0,
    steer: 0,
    spinF: 0, spinR: 0, crank: 0,
    omegaF: 0, omegaR: 0, cadence: 0, freehub: 0,
    lean: 0, pitch: 0,
    riderX: 0, riderY: 0, riderZ: 0,
    riderLean: 0,
    dab: 0,
    contactF: 0, contactR: 0, loadF: 0, loadR: 0,
    compF: 0, compR: 0,
    slipF: 0, slipR: 0, skidR: 0,
    surfaceF: 0, surfaceR: 0,
    cFx: 0, cFy: 0, cFz: 0,
    cRx: 0, cRy: 0, cRz: 0,
    nx: 0, ny: 1, nz: 0,
    s: 0, d: 0, sFront: 0,
    airTime: 0, mode: 0,
    gForce: 0,
    pedalling: 0, braking: 0, preload: 0,
    tumble: new Float32Array(15),
    // World poses of the fifteen rider bodies while crashed: xyz, then a quaternion xyzw.
    ragdoll: new Float32Array(105),
  };
}

/* Every scalar field, in the order above. */
export const SNAPSHOT_FIELDS = Object.keys(createSnapshot()).filter((key) => key !== 'tumble' && key !== 'ragdoll');

/* A value halfway between "left foot down" and "on rock" means nothing, so
   these always show the newer state. */
const STEPPED = new Set(['epoch', 'mode', 'surfaceF', 'surfaceR', 'dab']);
const DERIVED = new Set(['qx', 'qy', 'qz', 'qw', 'lean', 'pitch']);
const BLENDED = SNAPSHOT_FIELDS.filter((key) => !STEPPED.has(key) && !DERIVED.has(key));

/* Lean and pitch of the frame against gravity, from its quaternion. Lean is
   positive to the left; pitch is positive nose-up. With the frame built as
   heading, then pitch, then lean, these return exactly those two angles.
   bike.js calls this too, so a drawn frame and a simulated one agree. */
export function setAttitude(snapshot) {
  const { qx, qy, qz, qw } = snapshot;
  // The height of the frame's left, up and forward axes in the world.
  const leftY = 2 * (qx * qy + qw * qz);
  const upY = 1 - 2 * (qx * qx + qz * qz);
  const forwardY = 2 * (qy * qz - qw * qx);
  snapshot.lean = Math.atan2(-leftY, upY);
  snapshot.pitch = Math.asin(Math.max(-1, Math.min(1, forwardY)));
  return snapshot;
}

export function copySnapshot(a, out) {
  for (let i = 0; i < SNAPSHOT_FIELDS.length; i++) {
    const key = SNAPSHOT_FIELDS[i];
    out[key] = a[key];
  }
  out.tumble.set(a.tumble);
  out.ragdoll.set(a.ragdoll);
  return out;
}

function blendBodies(a, b, t, out) {
  for (let i = 0; i < 105; i += 7) {
    out[i] = a[i] + (b[i] - a[i]) * t;
    out[i + 1] = a[i + 1] + (b[i + 1] - a[i + 1]) * t;
    out[i + 2] = a[i + 2] + (b[i + 2] - a[i + 2]) * t;
    const sign = a[i + 3] * b[i + 3] + a[i + 4] * b[i + 4] + a[i + 5] * b[i + 5] + a[i + 6] * b[i + 6] < 0 ? -1 : 1;
    const qx = a[i + 3] + (sign * b[i + 3] - a[i + 3]) * t;
    const qy = a[i + 4] + (sign * b[i + 4] - a[i + 4]) * t;
    const qz = a[i + 5] + (sign * b[i + 5] - a[i + 5]) * t;
    const qw = a[i + 6] + (sign * b[i + 6] - a[i + 6]) * t;
    // An all-zero pose (nothing has crashed yet) must stay zero, not become NaN.
    const scale = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1);
    out[i + 3] = qx * scale;
    out[i + 4] = qy * scale;
    out[i + 5] = qz * scale;
    out[i + 6] = qw * scale;
  }
}

/* `out` may be `a` or `b`. */
export function lerpSnapshot(a, b, t, out) {
  // A reset teleports the bike: blending across it would streak the bike over
  // the map for a frame and unwind its wheels by thousands of turns.
  if (a.epoch !== b.epoch) return copySnapshot(b, out);

  // The two quaternions can describe the same pose with opposite signs, in
  // which case a plain blend would pass through zero.
  const sign = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -1 : 1;
  const qx = a.qx + (sign * b.qx - a.qx) * t;
  const qy = a.qy + (sign * b.qy - a.qy) * t;
  const qz = a.qz + (sign * b.qz - a.qz) * t;
  const qw = a.qw + (sign * b.qw - a.qw) * t;
  const scale = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);

  // The rider particles exist only while crashed, so on the frame a crash
  // begins there is nothing on the older side to blend from.
  const tumbling = a.mode === 2 && b.mode === 2;
  for (let i = 0; i < 15; i++) {
    out.tumble[i] = tumbling ? a.tumble[i] + (b.tumble[i] - a.tumble[i]) * t : b.tumble[i];
  }

  if (tumbling) blendBodies(a.ragdoll, b.ragdoll, t, out.ragdoll);
  else out.ragdoll.set(b.ragdoll);

  for (let i = 0; i < BLENDED.length; i++) {
    const key = BLENDED[i];
    out[key] = a[key] + (b[key] - a[key]) * t;
  }
  out.epoch = b.epoch;
  out.mode = b.mode;
  out.surfaceF = b.surfaceF;
  out.surfaceR = b.surfaceR;
  out.dab = b.dab;
  out.qx = qx * scale;
  out.qy = qy * scale;
  out.qz = qz * scale;
  out.qw = qw * scale;
  return setAttitude(out);
}
