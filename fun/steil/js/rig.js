/* Where every rigid piece of the bike and the rider is, given a snapshot.

   The physics knows the rider as a point on three springs. This turns that
   point back into a person: hands on the grips, feet on the pedals, hips
   where the point says the weight is, and the rest of the body wherever
   those five things leave it. Nothing is animated; every pose is worked out
   from the one snapshot, so the same snapshot always gives the same pose
   and bike.js can ask for the riding pose at the instant of a crash and
   hand exactly that to the ragdoll.

   Everything is in frame space: origin at the bottom bracket, +x left, +y
   up, +z forward. A segment's frame is the one its mesh was modelled in
   (tools/blender/bike.py, rider.py): limb bones run down -y from their
   joint with +x toward the point of the elbow or the kneecap, a hand has +x
   along the grip, a foot has +z to the toes. A right-hand segment is drawn
   from the left one's mesh with x negated, so its pose is the left pose of
   the mirrored problem, mirrored back. */
import { BIKE, RIDER } from './config.js';

export const SEGMENTS = [
  'bike_frame', 'bike_fork', 'bike_wheel_f', 'bike_wheel_r', 'bike_crank', 'bike_pedal_l', 'bike_pedal_r',
  'rider_pelvis', 'rider_torso', 'rider_head',
  'rider_upperArm_l', 'rider_upperArm_r', 'rider_foreArm_l', 'rider_foreArm_r', 'rider_hand_l', 'rider_hand_r',
  'rider_thigh_l', 'rider_thigh_r', 'rider_shin_l', 'rider_shin_r', 'rider_foot_l', 'rider_foot_r',
];
// Position xyz and quaternion xyzw per segment.
export const POSE_STRIDE = 7;
/* The fifteen rider segments are the tail of the list, in the order
   ragdoll.js numbers its bodies. */
export const RIDER_FIRST = 7;

const FORK = 1, WHEEL_F = 2, WHEEL_R = 3, CRANK = 4, PEDAL = 5;
const PELVIS = 7, TORSO = 8, HEAD = 9, UPPER = 10, FORE = 12, HAND = 14, THIGH = 16, SHIN = 18, FOOT = 20;

export function createPose() {
  const pose = new Float32Array(SEGMENTS.length * POSE_STRIDE);
  for (let i = 0; i < SEGMENTS.length; i++) pose[i * POSE_STRIDE + 6] = 1;
  return pose;
}

const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
const lerp = (a, b, t) => a + (b - a) * t;
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
/* x held between lo < 0 and hi > 0: itself over the inner 60% of either
   side, then easing onto the limit without ever reaching it. */
function soften(x, lo, hi) {
  const limit = x < 0 ? -lo : hi, free = 0.6 * limit, size = Math.abs(x);
  if (size <= free) return x;
  return Math.sign(x) * (free + (limit - free) * Math.tanh((size - free) / (limit - free)));
}

/* ---- small linear algebra: vectors of 3, rotations as three columns of 3 ---- */

const vec = () => new Float64Array(3);
const mat = () => new Float64Array(9);

function rotX(a, m) {
  const c = Math.cos(a), s = Math.sin(a);
  m[0] = 1; m[1] = 0; m[2] = 0; m[3] = 0; m[4] = c; m[5] = s; m[6] = 0; m[7] = -s; m[8] = c;
  return m;
}
function rotY(a, m) {
  const c = Math.cos(a), s = Math.sin(a);
  m[0] = c; m[1] = 0; m[2] = -s; m[3] = 0; m[4] = 1; m[5] = 0; m[6] = s; m[7] = 0; m[8] = c;
  return m;
}
function rotZ(a, m) {
  const c = Math.cos(a), s = Math.sin(a);
  m[0] = c; m[1] = s; m[2] = 0; m[3] = -s; m[4] = c; m[5] = 0; m[6] = 0; m[7] = 0; m[8] = 1;
  return m;
}
// out = a · b; out may not be a or b.
function mul(a, b, out) {
  for (let j = 0; j < 9; j += 3) {
    const x = b[j], y = b[j + 1], z = b[j + 2];
    out[j] = a[0] * x + a[3] * y + a[6] * z;
    out[j + 1] = a[1] * x + a[4] * y + a[7] * z;
    out[j + 2] = a[2] * x + a[5] * y + a[8] * z;
  }
  return out;
}
function turn(m, x, y, z, out) {
  out[0] = m[0] * x + m[3] * y + m[6] * z;
  out[1] = m[1] * x + m[4] * y + m[7] * z;
  out[2] = m[2] * x + m[5] * y + m[8] * z;
  return out;
}
/* The rotation whose Y column is the unit vector (yx, yy, yz) and whose X
   column is as near (xx, xy, xz) as a right angle to Y allows. */
function frameOf(xx, xy, xz, yx, yy, yz, m) {
  let d = xx * yx + xy * yy + xz * yz;
  let ax = xx - yx * d, ay = xy - yy * d, az = xz - yz * d;
  let l = Math.hypot(ax, ay, az);
  if (l < 1e-5) {
    // X asked for along Y: take whichever body axis is furthest from Y.
    if (Math.abs(yx) < 0.7) { ax = 1; ay = 0; az = 0; d = yx; } else { ax = 0; ay = 0; az = 1; d = yz; }
    ax -= yx * d; ay -= yy * d; az -= yz * d;
    l = Math.hypot(ax, ay, az);
  }
  ax /= l; ay /= l; az /= l;
  m[0] = ax; m[1] = ay; m[2] = az;
  m[3] = yx; m[4] = yy; m[5] = yz;
  m[6] = ay * yz - az * yy; m[7] = az * yx - ax * yz; m[8] = ax * yy - ay * yx;
  return m;
}

/* Position p and rotation m into slot `index`. A mirrored segment is the
   reflection in x of what was solved: the position's x changes sign, and the
   rotation M·R·M has the quaternion (x, -y, -z, w). */
function put(pose, index, px, py, pz, m, mirrored) {
  const m00 = m[0], m10 = m[1], m20 = m[2], m01 = m[3], m11 = m[4], m21 = m[5], m02 = m[6], m12 = m[7], m22 = m[8];
  const trace = m00 + m11 + m22;
  let x, y, z, w;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const n = (w < 0 ? -1 : 1) / Math.hypot(x, y, z, w);
  const at = index * POSE_STRIDE;
  pose[at] = mirrored ? -px : px; pose[at + 1] = py; pose[at + 2] = pz;
  pose[at + 3] = x * n; pose[at + 4] = (mirrored ? -y : y) * n; pose[at + 5] = (mirrored ? -z : z) * n;
  pose[at + 6] = w * n;
}

/* ---- frame space and the world ---- */

/* A point of frame space in the world. `out` is anything with x, y and z. */
export function frameToWorld(snapshot, x, y, z, out) {
  const { qx, qy, qz, qw } = snapshot;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out.x = snapshot.px + x + qw * tx + qy * tz - qz * ty;
  out.y = snapshot.py + y + qw * ty + qz * tx - qx * tz;
  out.z = snapshot.pz + z + qw * tz + qx * ty - qy * tx;
  return out;
}

// A world direction seen from the frame.
function directionToFrame(snapshot, x, y, z, out) {
  const qx = -snapshot.qx, qy = -snapshot.qy, qz = -snapshot.qz, qw = snapshot.qw;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + qy * tz - qz * ty;
  out[1] = y + qw * ty + qz * tx - qx * tz;
  out[2] = z + qw * tz + qx * ty - qy * tx;
  return out;
}

const point = { x: 0, y: 0, z: 0 };

/* A whole pose moved from frame space into the world: what ragdoll.start
   takes (its `rider` is `out.subarray(RIDER_FIRST * POSE_STRIDE)`). `out`
   may be `pose`. */
export function poseToWorld(snapshot, pose, out) {
  const { qx, qy, qz, qw } = snapshot;
  for (let at = 0; at < pose.length; at += POSE_STRIDE) {
    frameToWorld(snapshot, pose[at], pose[at + 1], pose[at + 2], point);
    const x = pose[at + 3], y = pose[at + 4], z = pose[at + 5], w = pose[at + 6];
    out[at] = point.x; out[at + 1] = point.y; out[at + 2] = point.z;
    out[at + 3] = qw * x + qx * w + qy * z - qz * y;
    out[at + 4] = qw * y - qx * z + qy * w + qz * x;
    out[at + 5] = qw * z + qx * y - qy * x + qz * w;
    out[at + 6] = qw * w - qx * x - qy * y - qz * z;
  }
  return out;
}

/* ---- two bones ---- */

// How far apart the ends of a two-bone limb are when its joint is bent through `bend`.
const span = (a, b, bend) => Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(bend));

const boneA = mat(), boneB = mat(), joint = vec(), tip = vec();

function bone(m, p0, p1, ux, uy, uz) {
  const dx = p0[0] - p1[0], dy = p0[1] - p1[1], dz = p0[2] - p1[2];
  const l = Math.hypot(dx, dy, dz);
  frameOf(ux, uy, uz, dx / l, dy / l, dz / l, m);
}

/* A limb of bones a and b from `root` to `target`, its joint bent toward
   `pole`. Leaves the two bone frames in boneA and boneB, the joint in
   `joint` and where the limb actually ends in `tip`: the target, unless
   that is nearer than `lo` or further than `hi`. */
function twoBone(root, target, a, b, pole, lo, hi) {
  let fx = target[0] - root[0], fy = target[1] - root[1], fz = target[2] - root[2];
  const d = Math.hypot(fx, fy, fz);
  if (d < 1e-6) { fx = 0; fy = -1; fz = 0; } else { fx /= d; fy /= d; fz /= d; }
  const reach = clamp(d, lo, hi);

  // The bend plane: the pole with anything along the limb's line removed.
  let dot = pole[0] * fx + pole[1] * fy + pole[2] * fz;
  let ux = pole[0] - fx * dot, uy = pole[1] - fy * dot, uz = pole[2] - fz * dot;
  let l = Math.hypot(ux, uy, uz);
  if (l < 1e-4) {
    // The limb points along its pole. Any plane will do; take a fixed one.
    if (Math.abs(fx) < 0.7) { ux = 1 - fx * fx; uy = -fy * fx; uz = -fz * fx; } else { ux = -fx * fz; uy = -fy * fz; uz = 1 - fz * fz; }
    l = Math.hypot(ux, uy, uz);
  }
  ux /= l; uy /= l; uz /= l;

  const c = clamp((a * a + reach * reach - b * b) / (2 * a * reach), -1, 1);
  const along = a * c, out = a * Math.sqrt(1 - c * c);
  joint[0] = root[0] + fx * along + ux * out;
  joint[1] = root[1] + fy * along + uy * out;
  joint[2] = root[2] + fz * along + uz * out;
  tip[0] = root[0] + fx * reach; tip[1] = root[1] + fy * reach; tip[2] = root[2] + fz * reach;
  bone(boneA, root, joint, ux, uy, uz);
  bone(boneB, joint, tip, ux, uy, uz);
}

/* ---- the bike ---- */

const forkTurn = mat(), forkAt = vec();
const m0 = mat(), m1 = mat(), m2 = mat(), v0 = vec();
const IDENTITY = rotX(0, mat());
let drawnCrank = 0, cranking = 0;

function solveBike(snapshot, pose) {
  const g = BIKE.geom, P = RIDER.pose;
  put(pose, 0, 0, 0, 0, IDENTITY, false);

  forkAt[0] = 0; forkAt[1] = g.headset[0]; forkAt[2] = g.headset[1];
  mul(rotX(-g.headAngle, m0), rotY(snapshot.steer, m1), forkTurn);
  put(pose, FORK, 0, forkAt[1], forkAt[2], forkTurn, false);

  turn(forkTurn, 0, g.forkAxle[0], g.forkAxle[1], v0);
  put(pose, WHEEL_F, v0[0], forkAt[1] + v0[1], forkAt[2] + v0[2], mul(forkTurn, rotX(snapshot.spinF, m0), m1), false);
  put(pose, WHEEL_R, 0, g.rearAxle[0], g.rearAxle[1], rotX(snapshot.spinR, m0), false);

  /* A rider who stops pedalling brings the cranks level, and the physics
     lets them stop wherever they were. So as the cadence dies away the drawn
     cranks ease to the nearer level position; while the legs are turning
     they are the physics' cranks exactly. The pull lets go in a narrow band
     around vertical, where "nearer" changes sides, so that the drawn angle
     is continuous in the real one. */
  cranking = smoothstep(0, P.crankSettle, snapshot.cadence);
  const off = snapshot.crank - Math.PI * Math.round(snapshot.crank / Math.PI);
  const hold = 1 - smoothstep(Math.PI / 2 - P.crankBand, Math.PI / 2, Math.abs(off));
  drawnCrank = snapshot.crank - (1 - cranking) * hold * off;
  put(pose, CRANK, 0, 0, 0, rotX(drawnCrank, m0), false);
}

/* ---- the rider, riding ---- */

const hips = vec(), pelvisTurn = mat(), torsoTurn = mat(), torsoAt = vec(), headTurn = mat();
const up = vec(), ground = vec(), look = vec();
/* Per side, in the mirrored problem where that side is a left side: joint
   centres, the grip and its axis, the wrist and the ankle to reach, the
   frames of hand, foot and pedal. */
const sides = [0, 1].map(() => ({
  hip: vec(), shoulder: vec(), grip: vec(), axis: vec(), wrist: vec(), ankle: vec(), axle: vec(),
  hand: mat(), foot: mat(), pedal: mat(), tilt: 0,
}));
const pull = vec(), elbowPole = vec();

/* The hand lies round the grip with its knuckles away from `toward` (the
   shoulder, or better the elbow), then the wrist drops by the cock angle. */
function placeHand(side, toward) {
  const { grip, axis, hand, wrist } = side, sk = RIDER.skeleton;
  let tx = toward[0] - grip[0], ty = toward[1] - grip[1], tz = toward[2] - grip[2];
  let d = tx * axis[0] + ty * axis[1] + tz * axis[2];
  let yx = tx - axis[0] * d, yy = ty - axis[1] * d, yz = tz - axis[2] * d;
  let l = Math.hypot(yx, yy, yz);
  if (l < 1e-6) {
    // An arm lying along its own grip: the grips are never upright, so "up" will do.
    d = axis[1];
    yx = -axis[0] * d; yy = 1 - axis[1] * d; yz = -axis[2] * d;
    l = Math.hypot(yx, yy, yz);
  }
  yx /= l; yy /= l; yz /= l;
  const zx = axis[1] * yz - axis[2] * yy, zy = axis[2] * yx - axis[0] * yz, zz = axis[0] * yy - axis[1] * yx;
  const c = Math.cos(RIDER.pose.wristCock), s = Math.sin(RIDER.pose.wristCock);
  hand[0] = axis[0]; hand[1] = axis[1]; hand[2] = axis[2];
  hand[3] = yx * c + zx * s; hand[4] = yy * c + zy * s; hand[5] = yz * c + zz * s;
  hand[6] = zx * c - yx * s; hand[7] = zy * c - yy * s; hand[8] = zz * c - yz * s;
  turn(hand, sk.palm[0], sk.palm[1], sk.palm[2], v0);
  wrist[0] = grip[0] - v0[0]; wrist[1] = grip[1] - v0[1]; wrist[2] = grip[2] - v0[2];
}

/* Where one side's foot stands: on its pedal, or, as `dab` goes to 1, on
   the ground beside the bike. `s` is +1 for the left side. `side.tilt` is
   what the ankle has asked the foot to give (see easeAnkle). */
function placeFoot(side, s, dab) {
  const g = BIKE.geom, P = RIDER.pose, sk = RIDER.skeleton;
  const { axle, foot, pedal, ankle } = side;
  const angle = drawnCrank + (s > 0 ? 0 : Math.PI);
  axle[0] = g.pedalQ; axle[1] = -g.crankL * Math.sin(angle); axle[2] = g.crankL * Math.cos(angle);

  /* Heels dropped, and while pedalling the toes point down through the
     bottom and the back of the stroke, which is what lets a leg that is
     nearly straight still follow the pedal round. */
  const pitch = -P.heelDrop + cranking * P.ankling * (0.5 - 0.5 * Math.cos(angle + Math.PI / 4));
  const e = smoothstep(0, 1, dab);
  // The pedal turns on its axle and lies under the sole; a pedal left alone hangs level.
  rotX((pitch + side.tilt) * (1 - e), pedal);
  let sx = axle[0] + pedal[3] * P.pedalTop, sy = axle[1] + pedal[4] * P.pedalTop, sz = axle[2] + pedal[5] * P.pedalTop;
  rotX(pitch, foot);

  if (e > 0) {
    /* The ground under the bike is the plane through the tyres' contact
       line with the snapshot's normal; the foot goes down flat on it, out
       to the side, toes turned out. */
    const nx = s * ground[0], ny = ground[1], nz = ground[2];
    const qx = P.dabFoot[0], qz = P.dabFoot[1];
    const qy = -g.bbHeight - (nx * qx + nz * qz) / Math.max(ny, 0.3);
    const lift = P.dabLift * 4 * e * (1 - e);
    sx = lerp(sx, qx, e) + nx * lift; sy = lerp(sy, qy, e) + ny * lift; sz = lerp(sz, qz, e) + nz * lift;
    const yx = lerp(0, nx, e), yy = lerp(foot[4], ny, e), yz = lerp(foot[5], nz, e);
    const l = Math.hypot(yx, yy, yz);
    const zx = lerp(0, Math.sin(P.dabToe), e), zy = lerp(foot[7], 0, e), zz = lerp(foot[8], Math.cos(P.dabToe), e);
    // Built from the toes' direction: Z leads, X follows, as frameOf does for X and Y.
    frameOf(zx, zy, zz, yx / l, yy / l, yz / l, m0);
    foot[0] = -m0[6]; foot[1] = -m0[7]; foot[2] = -m0[8];
    foot[3] = m0[3]; foot[4] = m0[4]; foot[5] = m0[5];
    foot[6] = m0[0]; foot[7] = m0[1]; foot[8] = m0[2];
  }
  // What the ankle asked for, about the foot's own side-to-side axis.
  const c = Math.cos(side.tilt), t = Math.sin(side.tilt);
  for (let k = 0; k < 3; k++) {
    const y = foot[3 + k], z = foot[6 + k];
    foot[3 + k] = y * c + z * t;
    foot[6 + k] = z * c - y * t;
  }
  turn(foot, 0, sk.sole[0], sk.sole[1], v0);
  ankle[0] = sx - v0[0]; ankle[1] = sy - v0[1]; ankle[2] = sz - v0[2];
}

/* Pelvis and torso for the hips where they are now. Seen from the side the
   trunk and the arms are a two-bone limb from the hips to the bars with the
   shoulders as its joint, so the trunk's pitch follows from how bent the
   elbows should be. `tuck` shortens (or, negative, lengthens) the reach the
   arms are allowed; `twist` turns the shoulders about the spine and `sway`
   leans them, which between them give an arm that has further to go than
   the other its share; `curl` rounds the lower back, which tips the pelvis
   up off a thigh that is folded hard against it. Hips too far from the bars
   for any pitch to reach them are brought toward the bars. */
function placeTrunk(snapshot, lean, elbow, tuck, twist, sway, curl) {
  const g = BIKE.geom, P = RIDER.pose, sk = RIDER.skeleton;
  const back = P.back + curl;
  const cb = Math.cos(back), sb = Math.sin(back);
  const vy = sk.waist[0] + sk.shoulder[1] * cb - sk.shoulder[2] * sb;
  const vz = sk.waist[1] + sk.shoulder[1] * sb + sk.shoulder[2] * cb;
  const a = Math.hypot(vy, vz);

  /* The same limb seen from the side is shorter than the arm: the grips
     are wider than the shoulders, and the wrist is a palm's length short of
     the grip. */
  const wide = g.grip[0] - sk.shoulder[0];
  const flat = (bend) => Math.sqrt(Math.max(span(sk.upperArm, sk.foreArm, bend) ** 2 - wide * wide, 0)) + P.palmReach;
  const most = flat(P.elbow[0]) - Math.max(tuck, 0), least = Math.min(flat(P.elbow[1]) + Math.max(-tuck, 0), most);

  // The middle of the bars, which steering does not move.
  let dy = forkAt[1] + forkTurn[4] * g.grip[1] - hips[1], dz = forkAt[2] + forkTurn[5] * g.grip[1] - hips[2];
  let d = Math.hypot(dy, dz);
  if (d > a + most) {
    const k = 1 - (a + most) / d;
    hips[1] += dy * k; hips[2] += dz * k;
    dy -= dy * k; dz -= dz * k;
    d = a + most;
  }
  const toBars = Math.atan2(dz, dy);
  const open = (b) => Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
  let pitch = clamp(toBars - open(flat(elbow)), P.pitch[0], P.pitch[1]);
  /* Arms at their limit sit the rider up or fold the back further, but
     never past the most a back and a pair of hips will fold: beyond that
     the hips have to come to the bars. */
  pitch = Math.min(clamp(pitch, toBars - open(most), toBars - open(least)), P.pitch[1]);
  pitch -= Math.atan2(vz, vy);

  // Leaning left is a negative turn about the frame's forward axis.
  mul(rotZ(-P.pelvisRoll * (lean + sway), m0), rotX(pitch, m1), pelvisTurn);
  /* The shoulders turn with the bars about the frame's up, not about the
     spine: with the back this flat a turn about the spine would raise one
     shoulder and drop the other instead of bringing it forward. */
  mul(rotZ(-lean - sway, m0), rotY(clamp(P.shoulderSteer * snapshot.steer + twist, -P.twist, P.twist), m1), m2);
  mul(m2, rotX(pitch + back, m0), torsoTurn);
  turn(pelvisTurn, 0, sk.waist[0], sk.waist[1], v0);
  torsoAt[0] = hips[0] + v0[0]; torsoAt[1] = hips[1] + v0[1]; torsoAt[2] = hips[2] + v0[2];
}

// Hip, shoulder, grip and wrist of one side, mirrored so that it is a left side.
function placeJoints(side, s) {
  const g = BIKE.geom, P = RIDER.pose, sk = RIDER.skeleton;
  turn(pelvisTurn, s * sk.hip[0], sk.hip[1], sk.hip[2], v0);
  side.hip[0] = s * (hips[0] + v0[0]); side.hip[1] = hips[1] + v0[1]; side.hip[2] = hips[2] + v0[2];
  turn(torsoTurn, s * sk.shoulder[0], sk.shoulder[1], sk.shoulder[2], v0);
  side.shoulder[0] = s * (torsoAt[0] + v0[0]); side.shoulder[1] = torsoAt[1] + v0[1]; side.shoulder[2] = torsoAt[2] + v0[2];
  turn(forkTurn, s * g.grip[0], g.grip[1], g.grip[2], v0);
  side.grip[0] = s * (forkAt[0] + v0[0]); side.grip[1] = forkAt[1] + v0[1]; side.grip[2] = forkAt[2] + v0[2];
  turn(forkTurn, s * P.gripAxis[0], P.gripAxis[1], P.gripAxis[2], v0);
  side.axis[0] = s * v0[0]; side.axis[1] = v0[1]; side.axis[2] = v0[2];
  placeHand(side, side.shoulder);
}

/* An ankle bends less than a knee. With the leg solved for the foot as it
   stands, whatever the ankle is past its range by is given to the foot
   instead, which tips on the pedal's axle, heel up or heel down. Returns
   how far the thigh is folded up against the pelvis past what a hip allows. */
function easeAnkle(side, s, dab, lo, hi) {
  const sk = RIDER.skeleton, P = RIDER.pose, { foot } = side, t = pelvisTurn;
  twoBone(side.hip, side.ankle, sk.thigh, sk.shin, P.kneePole, lo, hi);
  // Toes down from square to the shin is positive.
  const bend = Math.asin(clamp(-(boneB[3] * foot[6] + boneB[4] * foot[7] + boneB[5] * foot[8]), -1, 1));
  side.tilt -= bend - clamp(bend, P.ankle[0], P.ankle[1]);
  placeFoot(side, s, dab);
  // The thigh runs down the bone's -Y; the pelvis is seen in this side's mirror.
  const along = s * t[3] * boneA[3] + t[4] * boneA[4] + t[5] * boneA[5];
  const ahead = s * t[6] * boneA[3] + t[7] * boneA[4] + t[8] * boneA[5];
  return Math.max(Math.atan2(-ahead, along) - P.hipFlex, 0);
}

/* The elbow's pole is fixed down and back, but its sideways part lies
   along the grip, so that elbows held out stay out along the bars as the
   bars turn and the wrists are not asked to make up the difference. */
function aimElbow(side) {
  const pole = RIDER.pose.elbowPole;
  elbowPole[0] = pole[0] * side.axis[0];
  elbowPole[1] = pole[0] * side.axis[1] + pole[1];
  elbowPole[2] = pole[0] * side.axis[2] + pole[2];
}

/* A wrist bends sideways far less than an elbow can ask of it. With the arm
   just solved, this swings the pole round the line from shoulder to wrist
   until the forearm is within RIDER.pose.wrist of square to the grip:
   elbows out while the arms are long, tucked down when the bars come close. */
function easeWrist(side) {
  const { shoulder, axis } = side, b = RIDER.skeleton.foreArm;
  let nx = tip[0] - shoulder[0], ny = tip[1] - shoulder[1], nz = tip[2] - shoulder[2];
  let l = Math.hypot(nx, ny, nz);
  if (l < 1e-6) return;
  nx /= l; ny /= l; nz /= l;
  // The elbow's circle about that line: which way it is out now (u), and how far (r).
  let ux = joint[0] - shoulder[0], uy = joint[1] - shoulder[1], uz = joint[2] - shoulder[2];
  let d = ux * nx + uy * ny + uz * nz;
  ux -= nx * d; uy -= ny * d; uz -= nz * d;
  const r = Math.hypot(ux, uy, uz);
  if (r < 1e-6) return;
  ux /= r; uy /= r; uz /= r;
  // The part of the grip's direction the circle can move the elbow along.
  d = axis[0] * nx + axis[1] * ny + axis[2] * nz;
  let ax = axis[0] - nx * d, ay = axis[1] - ny * d, az = axis[2] - nz * d;
  const m = Math.hypot(ax, ay, az);
  if (m < 1e-6) return;
  ax /= m; ay /= m; az /= m;

  const outboard = (joint[0] - tip[0]) * axis[0] + (joint[1] - tip[1]) * axis[1] + (joint[2] - tip[2]) * axis[2];
  const wanted = clamp(outboard, -b * Math.sin(RIDER.pose.wrist[0]), b * Math.sin(RIDER.pose.wrist[1]));
  if (wanted === outboard) return;
  const t = ux * ax + uy * ay + uz * az;
  const to = clamp(t + (wanted - outboard) / (r * m), -1, 1);
  // Round the circle from u: keep the side of the grip's line the elbow is already on.
  let wx = ux - ax * t, wy = uy - ay * t, wz = uz - az * t;
  l = Math.hypot(wx, wy, wz);
  if (l < 1e-6) {
    // Dead along the grip: down and back, as the pole has it.
    const pole = RIDER.pose.elbowPole;
    wx = ny * az - nz * ay; wy = nz * ax - nx * az; wz = nx * ay - ny * ax;
    l = Math.sign(wy * pole[1] + wz * pole[2]) || 1;
  }
  const k = Math.sqrt(1 - to * to) / l;
  elbowPole[0] = ax * to + wx * k; elbowPole[1] = ay * to + wy * k; elbowPole[2] = az * to + wz * k;
}

/* Moves the hips by however much the limb from `root` to `target` is
   longer than `hi` or shorter than `lo`, along the limb; by `share` of it
   for a leg whose foot is on its way to the ground, which a rider reaches
   for without leaving the saddle. */
function fit(root, target, lo, hi, s, share) {
  const dx = target[0] - root[0] - s * pull[0], dy = target[1] - root[1] - pull[1], dz = target[2] - root[2] - pull[2];
  const d = Math.hypot(dx, dy, dz);
  if (d < 1e-6) return;
  const k = share * (d - clamp(d, lo, hi)) / d;
  pull[0] += s * dx * k; pull[1] += dy * k; pull[2] += dz * k;
}

function solveRider(snapshot, pose) {
  const g = BIKE.geom, P = RIDER.pose, sk = RIDER.skeleton;
  const dab = clamp(snapshot.dab, -1, 1), down = Math.abs(dab);
  const preload = clamp(snapshot.preload, 0, 1), braking = clamp(snapshot.braking, 0, 1);
  const air = smoothstep(0, P.airTime, snapshot.airTime);

  directionToFrame(snapshot, 0, 1, 0, up);
  directionToFrame(snapshot, snapshot.nx, snapshot.ny, snapshot.nz, ground);
  // A snapshot nobody has given a ground normal yet: level ground.
  if (Math.hypot(ground[0], ground[1], ground[2]) < 0.5) ground.set(up);

  /* The hips move further than the centre of mass they stand for, because
     hands and feet stay where they are, but only as far as a body on this
     bike can put them: the physics' rider is a point and can go anywhere.
     A rider with a foot down has stopped, and sits. */
  const lean = soften(snapshot.riderLean, -P.lean, P.lean);
  hips[0] = soften(P.follow[0] * snapshot.riderX, -P.hipsX, P.hipsX) + P.dabSide * dab;
  hips[1] = P.hips[0] + soften(P.follow[1] * snapshot.riderY - P.preloadDrop * preload + P.airRise * air, P.hipsY[0], P.hipsY[1]);
  hips[2] = P.hips[1] + soften(P.follow[2] * snapshot.riderZ - P.brakeBack * braking, P.hipsZ[0], P.hipsZ[1]);
  hips[1] = Math.max(lerp(hips[1], P.seated[0], down), g.seat[0] + P.seatClear);
  hips[2] = lerp(hips[2], P.seated[1], down);

  sides[0].tilt = sides[1].tilt = 0;
  placeFoot(sides[0], 1, Math.max(dab, 0));
  placeFoot(sides[1], -1, Math.max(-dab, 0));

  /* Hands and feet are fixed, so hips the springs have thrown too far from
     them are brought back until every limb reaches with its joint still
     bent, or pushed out until none is folded shut. The legs move the hips.
     The arms move the trunk: what both are over their limit by pitches it,
     and what one is over by more than the other turns and leans the
     shoulders toward that hand, half of it each. A few passes settle the
     one against the other. */
  const elbow = P.elbowRest + P.elbowPreload * preload - P.elbowBrake * braking - P.elbowAir * air;
  const legLo = span(sk.thigh, sk.shin, P.knee[1]), legHi = span(sk.thigh, sk.shin, P.knee[0]);
  const armLo = span(sk.upperArm, sk.foreArm, P.elbow[1]), armHi = span(sk.upperArm, sk.foreArm, P.elbow[0]);
  const armReach = span(sk.upperArm, sk.foreArm, P.elbow[2]), legReach = span(sk.thigh, sk.shin, P.knee[2]);
  const armFold = span(sk.upperArm, sk.foreArm, P.elbow[3]), legFold = span(sk.thigh, sk.shin, P.knee[3]);
  const onPedalL = 1 - smoothstep(0, 1, dab), onPedalR = 1 - smoothstep(0, 1, -dab);
  let tuck = 0, twist = 0, sway = 0, curl = 0;
  for (let pass = 0; pass < P.passes; pass++) {
    placeTrunk(snapshot, lean, elbow, tuck, twist, sway, curl);
    let over = 0, uneven = 0, folded = 0;
    for (let i = 0; i < 2; i++) {
      const side = sides[i], s = i ? -1 : 1;
      placeJoints(side, s);
      const arm = Math.hypot(side.wrist[0] - side.shoulder[0], side.wrist[1] - side.shoulder[1], side.wrist[2] - side.shoulder[2]);
      const excess = arm - clamp(arm, armLo, armHi);
      over += excess / 2;
      uneven += s * excess / 2;
      folded = Math.max(folded, easeAnkle(side, s, Math.max(s * dab, 0), legFold, legReach));
    }
    tuck += over;
    // A positive turn about the spine takes the left shoulder back.
    twist = clamp(twist - 0.5 * uneven / sk.shoulder[0], -2 * P.twist, 2 * P.twist);
    sway = clamp(sway + 0.5 * uneven / sk.shoulder[1], -P.sway, P.sway);
    // A back rounded as far as it goes leaves only standing up off the knee.
    const spare = P.curl - curl;
    curl += Math.min(folded, spare);
    hips[1] += P.unfold * Math.max(folded - spare, 0);
    pull[0] = pull[1] = pull[2] = 0;
    fit(sides[0].hip, sides[0].ankle, legLo, legHi, 1, onPedalL);
    fit(sides[1].hip, sides[1].ankle, legLo, legHi, -1, onPedalR);
    hips[0] += pull[0]; hips[1] += pull[1]; hips[2] += pull[2];
  }

  /* The limbs have the last word: they are what must stay on the bike. With
     the trunk now held as it is, the whole body is moved until all four
     reach: each limb in turn pulls or pushes the hips by what it is out by,
     which closes in on a place that suits all of them. */
  placeTrunk(snapshot, lean, elbow, tuck, twist, sway, curl);
  const floor = g.seat[0] + P.seatClear;
  for (let pass = 0; pass < P.settle; pass++) {
    pull[0] = pull[1] = pull[2] = 0;
    for (let i = 0; i < 2; i++) {
      const side = sides[i], s = i ? -1 : 1;
      placeJoints(side, s);
      fit(side.hip, side.ankle, legLo, legHi, s, i ? onPedalR : onPedalL);
      fit(side.shoulder, side.wrist, armLo, armHi, s, 1);
    }
    // Not through the saddle, whatever a limb asks.
    pull[1] = Math.max(pull[1], floor - hips[1]);
    for (let k = 0; k < 3; k++) { hips[k] += pull[k]; torsoAt[k] += pull[k]; }
  }

  put(pose, PELVIS, hips[0], hips[1], hips[2], pelvisTurn, false);
  put(pose, TORSO, torsoAt[0], torsoAt[1], torsoAt[2], torsoTurn, false);

  /* The head looks where the bike is going, not where it points, and stays
     level while the bike leans under it. */
  directionToFrame(snapshot, snapshot.vx, snapshot.vy, snapshot.vz, look);
  const speed = Math.hypot(look[0], look[1], look[2]);
  /* Not when rolling backwards or sliding tail first: nobody rides looking
     over a shoulder, and "behind" has no nearer side to turn to. */
  const moving = smoothstep(P.lookSpeed[0], P.lookSpeed[1], speed) * smoothstep(-0.5, 0.3, look[2] / Math.max(speed, 1e-6));
  // Standing still: straight ahead, along the ground.
  let fx = -up[0] * up[2], fy = -up[1] * up[2], fz = 1 - up[2] * up[2];
  let l = Math.hypot(fx, fy, fz) || 1;
  fx /= l; fy /= l; fz /= l;
  if (speed > 1e-6) {
    fx = lerp(fx, look[0] / speed, moving); fy = lerp(fy, look[1] / speed, moving); fz = lerp(fz, look[2] / speed, moving);
  }
  // Into the turn, and down at the trail a few bike lengths ahead.
  fx += P.lookSteer * snapshot.steer - up[0] * P.lookDown;
  fy -= up[1] * P.lookDown;
  fz -= up[2] * P.lookDown;
  l = Math.hypot(fx, fy, fz);
  if (l < 1e-6) { fx = 0; fy = 0; fz = 1; l = 1; }
  fx /= l; fy /= l; fz /= l;
  const ux = lerp(torsoTurn[3], up[0], P.headLevel), uy = lerp(torsoTurn[4], up[1], P.headLevel), uz = lerp(torsoTurn[5], up[2], P.headLevel);
  // Z leads (the look), Y follows (the level): frameOf with the roles of X and Y moved round.
  frameOf(ux, uy, uz, fx, fy, fz, m0);
  headTurn[0] = m0[6]; headTurn[1] = m0[7]; headTurn[2] = m0[8];
  headTurn[3] = m0[0]; headTurn[4] = m0[1]; headTurn[5] = m0[2];
  headTurn[6] = m0[3]; headTurn[7] = m0[4]; headTurn[8] = m0[5];
  limitNeck();
  turn(torsoTurn, 0, sk.neck[0], sk.neck[1], v0);
  put(pose, HEAD, torsoAt[0] + v0[0], torsoAt[1] + v0[1], torsoAt[2] + v0[2], headTurn, false);

  for (let i = 0; i < 2; i++) {
    const side = sides[i], s = i ? -1 : 1, mirrored = i === 1;
    placeJoints(side, s);
    aimElbow(side);
    /* The hand lies toward the elbow and the elbow's place depends on the
       wrist's, so twice round: the second time with the elbow where the
       wrist can bear it. */
    for (let pass = 0; pass < 2; pass++) {
      twoBone(side.shoulder, side.wrist, sk.upperArm, sk.foreArm, elbowPole, armFold, armReach);
      placeHand(side, joint);
      twoBone(side.shoulder, side.wrist, sk.upperArm, sk.foreArm, elbowPole, armFold, armReach);
      if (pass === 0) easeWrist(side);
    }
    put(pose, UPPER + i, side.shoulder[0], side.shoulder[1], side.shoulder[2], boneA, mirrored);
    put(pose, FORE + i, joint[0], joint[1], joint[2], boneB, mirrored);
    put(pose, HAND + i, tip[0], tip[1], tip[2], side.hand, mirrored);

    // The hips have moved since the ankle was last asked.
    easeAnkle(side, s, Math.max(s * dab, 0), legFold, legReach);
    twoBone(side.hip, side.ankle, sk.thigh, sk.shin, P.kneePole, legFold, legReach);
    put(pose, THIGH + i, side.hip[0], side.hip[1], side.hip[2], boneA, mirrored);
    put(pose, SHIN + i, joint[0], joint[1], joint[2], boneB, mirrored);
    put(pose, FOOT + i, tip[0], tip[1], tip[2], side.foot, mirrored);
    put(pose, PEDAL + i, side.axle[0], side.axle[1], side.axle[2], side.pedal, mirrored);
  }
}

/* A neck turns only so far from the line of the back: the head's turn
   relative to the torso is cut down to RIDER.pose.neck about the same axis. */
function limitNeck() {
  const t = torsoTurn, h = headTurn, r = m0;
  // r = torsoᵀ · head
  for (let j = 0; j < 9; j += 3) {
    r[j] = t[0] * h[j] + t[1] * h[j + 1] + t[2] * h[j + 2];
    r[j + 1] = t[3] * h[j] + t[4] * h[j + 1] + t[5] * h[j + 2];
    r[j + 2] = t[6] * h[j] + t[7] * h[j + 1] + t[8] * h[j + 2];
  }
  const angle = Math.acos(clamp((r[0] + r[4] + r[8] - 1) / 2, -1, 1));
  const most = RIDER.pose.neck;
  if (angle <= most) return;
  let ax = r[5] - r[7], ay = r[6] - r[2], az = r[1] - r[3];
  const l = Math.hypot(ax, ay, az);
  // Facing exactly backwards has no one axis; nod, as a neck would.
  if (l < 1e-6) { ax = 1; ay = 0; az = 0; } else { ax /= l; ay /= l; az /= l; }
  const c = Math.cos(most), s = Math.sin(most), k = 1 - c;
  m1[0] = c + ax * ax * k; m1[1] = az * s + ax * ay * k; m1[2] = -ay * s + ax * az * k;
  m1[3] = -az * s + ax * ay * k; m1[4] = c + ay * ay * k; m1[5] = ax * s + ay * az * k;
  m1[6] = ay * s + ax * az * k; m1[7] = -ax * s + ay * az * k; m1[8] = c + az * az * k;
  mul(torsoTurn, m1, m2);
  headTurn.set(m2);
}

/* ---- the rider, crashed ---- */

function levelPedals(pose) {
  const g = BIKE.geom;
  for (let i = 0; i < 2; i++) {
    const angle = drawnCrank + i * Math.PI;
    put(pose, PEDAL + i, g.pedalQ, -g.crankL * Math.sin(angle), g.crankL * Math.cos(angle), IDENTITY, i === 1);
  }
}

/* The ragdoll's segments are already whole poses in the world; all that is
   left is to see them from the tumbling frame. */
function solveRagdoll(snapshot, pose) {
  const { ragdoll, px, py, pz } = snapshot;
  const qx = -snapshot.qx, qy = -snapshot.qy, qz = -snapshot.qz, qw = snapshot.qw;
  for (let i = 0; i < 15; i++) {
    const from = i * POSE_STRIDE, at = (RIDER_FIRST + i) * POSE_STRIDE;
    directionToFrame(snapshot, ragdoll[from] - px, ragdoll[from + 1] - py, ragdoll[from + 2] - pz, v0);
    const x = ragdoll[from + 3], y = ragdoll[from + 4], z = ragdoll[from + 5], w = ragdoll[from + 6];
    pose[at] = v0[0]; pose[at + 1] = v0[1]; pose[at + 2] = v0[2];
    pose[at + 3] = qw * x + qx * w + qy * z - qz * y;
    pose[at + 4] = qw * y - qx * z + qy * w + qz * x;
    pose[at + 5] = qw * z + qx * y - qy * x + qz * w;
    pose[at + 6] = qw * w - qx * x - qy * y - qz * z;
  }
}

const particles = [vec(), vec(), vec(), vec(), vec()];
const trunk = mat(), from = vec(), to = vec();

// Unit vector from a to b into v0, or the fallback when they coincide.
function toward(a, b, fx, fy, fz) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const l = Math.hypot(dx, dy, dz);
  if (l < 1e-5) { v0[0] = fx; v0[1] = fy; v0[2] = fz; } else { v0[0] = dx / l; v0[1] = dy / l; v0[2] = dz / l; }
  return v0;
}

/* Before the ragdoll there were five points: head, shoulders, hips, knees,
   feet. The skeleton is laid along them: each bone keeps its own length and
   takes its direction from the two points it lies between, so the body
   stays in one piece whatever the points do. A right-hand bone's mesh is a
   mirror image, bending toward its -x, hence the `s` on every bend axis. */
function solveTumble(snapshot, pose) {
  const sk = RIDER.skeleton, { tumble, px, py, pz } = snapshot;
  for (let i = 0; i < 5; i++) {
    directionToFrame(snapshot, tumble[i * 3] - px, tumble[i * 3 + 1] - py, tumble[i * 3 + 2] - pz, particles[i]);
  }
  const [head, shoulders, middle, knees, feet] = particles;

  toward(middle, shoulders, 0, 1, 0);
  frameOf(1, 0, 0, v0[0], v0[1], v0[2], trunk);
  put(pose, PELVIS, middle[0], middle[1], middle[2], trunk, false);
  turn(trunk, 0, sk.waist[0], sk.waist[1], v0);
  const tx = middle[0] + v0[0], ty = middle[1] + v0[1], tz = middle[2] + v0[2];
  put(pose, TORSO, tx, ty, tz, trunk, false);
  toward(shoulders, head, trunk[3], trunk[4], trunk[5]);
  frameOf(trunk[0], trunk[1], trunk[2], v0[0], v0[1], v0[2], m1);
  turn(trunk, 0, sk.neck[0], sk.neck[1], v0);
  put(pose, HEAD, tx + v0[0], ty + v0[1], tz + v0[2], m1, false);

  for (let i = 0; i < 2; i++) {
    const s = i ? -1 : 1;
    // Arms hang out from the shoulders, elbows a little bent and pointing back.
    turn(trunk, s * sk.shoulder[0], sk.shoulder[1], sk.shoulder[2], v0);
    from[0] = tx + v0[0]; from[1] = ty + v0[1]; from[2] = tz + v0[2];
    turn(trunk, s * 0.45, -0.8, 0.3, v0);
    let l = Math.hypot(v0[0], v0[1], v0[2]);
    frameOf(-s * trunk[6], -s * trunk[7], -s * trunk[8], -v0[0] / l, -v0[1] / l, -v0[2] / l, m1);
    put(pose, UPPER + i, from[0], from[1], from[2], m1, false);
    from[0] -= m1[3] * sk.upperArm; from[1] -= m1[4] * sk.upperArm; from[2] -= m1[5] * sk.upperArm;
    turn(trunk, s * 0.35, -0.6, 0.7, v0);
    l = Math.hypot(v0[0], v0[1], v0[2]);
    frameOf(-s * trunk[6], -s * trunk[7], -s * trunk[8], -v0[0] / l, -v0[1] / l, -v0[2] / l, m1);
    put(pose, FORE + i, from[0], from[1], from[2], m1, false);
    from[0] -= m1[3] * sk.foreArm; from[1] -= m1[4] * sk.foreArm; from[2] -= m1[5] * sk.foreArm;
    put(pose, HAND + i, from[0], from[1], from[2], m1, false);

    // Legs: hip to the knees' point, then on to the feet's, each a hip's width off the middle.
    turn(trunk, s * sk.hip[0], sk.hip[1], sk.hip[2], v0);
    from[0] = middle[0] + v0[0]; from[1] = middle[1] + v0[1]; from[2] = middle[2] + v0[2];
    const ox = trunk[0] * s * sk.hip[0], oy = trunk[1] * s * sk.hip[0], oz = trunk[2] * s * sk.hip[0];
    to[0] = knees[0] + ox; to[1] = knees[1] + oy; to[2] = knees[2] + oz;
    toward(from, to, -trunk[3], -trunk[4], -trunk[5]);
    const hx = v0[0], hy = v0[1], hz = v0[2];
    const kx = from[0] + hx * sk.thigh, ky = from[1] + hy * sk.thigh, kz = from[2] + hz * sk.thigh;
    from[0] = kx; from[1] = ky; from[2] = kz;
    to[0] = feet[0] + ox; to[1] = feet[1] + oy; to[2] = feet[2] + oz;
    toward(from, to, hx, hy, hz);
    /* The kneecap is on the side the shin folds away from, whichever way
       the points have thrown it; a leg lying straight faces the trunk's front. */
    const fold = v0[0] * hx + v0[1] * hy + v0[2] * hz;
    const ux = s * (hx * fold - v0[0] + 1e-3 * trunk[6]), uy = s * (hy * fold - v0[1] + 1e-3 * trunk[7]), uz = s * (hz * fold - v0[2] + 1e-3 * trunk[8]);
    frameOf(ux, uy, uz, -hx, -hy, -hz, m1);
    put(pose, THIGH + i, kx - hx * sk.thigh, ky - hy * sk.thigh, kz - hz * sk.thigh, m1, false);
    frameOf(ux, uy, uz, -v0[0], -v0[1], -v0[2], m1);
    put(pose, SHIN + i, kx, ky, kz, m1, false);
    from[0] = kx - m1[3] * sk.shin; from[1] = ky - m1[4] * sk.shin; from[2] = kz - m1[5] * sk.shin;
    // The foot at a right angle to the shin: toes where the kneecap faces.
    m2[0] = -s * m1[6]; m2[1] = -s * m1[7]; m2[2] = -s * m1[8];
    m2[3] = m1[3]; m2[4] = m1[4]; m2[5] = m1[5];
    m2[6] = s * m1[0]; m2[7] = s * m1[1]; m2[8] = s * m1[2];
    put(pose, FOOT + i, from[0], from[1], from[2], m2, false);
  }
}

/* The pose for a snapshot: `pose` is a Float32Array(SEGMENTS.length × 7),
   position xyz and quaternion xyzw per segment, in frame space. Stateless:
   the same snapshot gives the same pose, bit for bit.

   `dab` is read as a blend, -1..1, so whoever draws can ease a foot down
   instead of snapping it; the physics only ever writes -1, 0 or 1. In a
   crash (mode 2) the rider is `snapshot.ragdoll` (DESIGN §3.7: 15 world
   poses). A snapshot whose ragdoll was never written — every quaternion
   still zero, as createSnapshot leaves it — is draped over the five
   `tumble` points instead. */
export function solvePose(snapshot, pose) {
  solveBike(snapshot, pose);
  if (snapshot.mode !== 2) {
    solveRider(snapshot, pose);
  } else {
    levelPedals(pose);
    const r = snapshot.ragdoll;
    if (r && (r[3] !== 0 || r[4] !== 0 || r[5] !== 0 || r[6] !== 0)) solveRagdoll(snapshot, pose);
    else solveTumble(snapshot, pose);
  }
  return pose;
}
