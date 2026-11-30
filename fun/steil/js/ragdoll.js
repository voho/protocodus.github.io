/* The crash. When the rider comes off, the rider's fifteen body segments and
   the bare bike become sixteen rigid bodies and are simulated: jointed where
   a person is jointed, colliding with the ground, with trees and rocks and
   with each other, sliding with the friction of whatever they landed on.

   The method is XPBD for rigid bodies (Müller et al. 2020, "Detailed Rigid
   Body Simulation with Small Substeps"): move every body freely for one
   step, push the positions back until joints hold and nothing is inside the
   ground, read the velocities off what actually moved, then settle friction,
   bounce and joint damping on those velocities. One call is one substep; the
   game calls it at 240 Hz.

   A body's frame is its rig segment's frame moved to the centre of mass, so
   the inertia tensor is diagonal in it. Angular velocity is kept in that
   frame. Everything is deterministic and nothing here allocates after
   createRagdoll returns, save() aside. */
import { RAGDOLL, BIKE } from './config.js';
import { SURFACES } from './surfaces.js';

export const BODIES = [
  'pelvis', 'torso', 'head',
  'upperArm_l', 'upperArm_r', 'foreArm_l', 'foreArm_r', 'hand_l', 'hand_r',
  'thigh_l', 'thigh_r', 'shin_l', 'shin_r', 'foot_l', 'foot_r',
];
const BIKE_BODY = 15;
const NB = 16;

/* Where a person bends. Each joint ties a child segment to its parent at the
   child's origin. `y` and `x` are the child's Y and X axes, in the parent's
   frame, at the joint's reference pose: the middle of a ball joint's range
   with no twist, or a hinge at zero angle. `axis` is a hinge's axis in the
   child's frame; its angle is the child's turn about it from the reference.

   This table is the one place that knows the rig's segment frames, which are
   those of tools/blender/rider.py: pelvis, torso and head have +x left, +y
   up, +z forward, and so has a foot (toes toward +z); the four limb bones
   and the hand run along −y from their joint, a limb bone with +x toward the
   point of the elbow or the kneecap, the hand with +x toward the little
   finger. So a left knee or elbow flexes by a negative turn about +z and a
   straight limb is the identity. Every right-hand segment is the left one
   mirrored in x, so a right joint is the left joint seen in a mirror.
   Limits are in RAGDOLL.joints. */
const LEFT = [
  // Arm reaching forward, outward and a little down, elbow out and back.
  ['shoulder', 1, 3, [-0.55, 0.35, -0.75], [0.6, 0.3, -0.75], null],
  ['elbow', 3, 5, [0, 1, 0], [1, 0, 0], [0, 0, 1]],
  ['wrist', 5, 7, [0, 1, 0], [1, 0, 0], null],
  // Thigh 55° forward of straight down and 12° outward, knee ahead.
  ['hip', 0, 9, [-0.208, 0.561, -0.801], [0, 0.82, 0.57], null],
  ['knee', 9, 11, [0, 1, 0], [1, 0, 0], [0, 0, 1]],
  // Positive is toes down.
  ['ankle', 11, 13, [0, 1, 0], [0, 0, -1], [1, 0, 0]],
];

// Orthonormal copies of the two axes.
function reference(y, x) {
  const yl = Math.hypot(y[0], y[1], y[2]);
  const ny = [y[0] / yl, y[1] / yl, y[2] / yl];
  const dot = x[0] * ny[0] + x[1] * ny[1] + x[2] * ny[2];
  const px = [x[0] - dot * ny[0], x[1] - dot * ny[1], x[2] - dot * ny[2]];
  const xl = Math.hypot(px[0], px[1], px[2]);
  return { y: ny, x: [px[0] / xl, px[1] / xl, px[2] / xl] };
}
/* A rotation seen in the mirror x → −x: a vector's image for the Y axis, and
   the image turned about for X and for a rotation axis, which is what keeps
   the mirrored frame right-handed and the angles' signs the same. */
const image = ([x, y, z]) => [-x || 0, y, z];
const turned = ([x, y, z]) => [x, -y || 0, -z || 0];

export const JOINTS = [
  // The torso's middle position leans 25° forward of the pelvis.
  { name: 'waist', limits: 'waist', a: 0, b: 1, ...reference([0, 0.906, 0.423], [1, 0, 0]), axis: null },
  { name: 'neck', limits: 'neck', a: 1, b: 2, ...reference([0, 1, 0], [1, 0, 0]), axis: null },
  ...LEFT.flatMap(([name, a, b, y, x, axis]) => [
    { name: `${name}_l`, limits: name, a, b, ...reference(y, x), axis },
    {
      name: `${name}_r`, limits: name, a: a < 3 ? a : a + 1, b: b + 1,
      ...reference(image(y), turned(x)), axis: axis && turned(axis),
    },
  ]),
];
const NJ = JOINTS.length;

/* Times per piece of a step that the contacts are solved and the joints
   after them, from the trunk outward and back. A foot between the ground and
   a falling body is a kilogram between two things that will not give, and
   one round leaves it 11 cm under; two leave 8. */
const ROUNDS = 2;
const MAX_COLLIDERS = 96;
const MAX_CONTACTS = 192;

export function createRagdoll(world, { skeleton }) {
  const cfg = RAGDOLL, geom = BIKE.geom, bikeCfg = cfg.bike;
  const solids = world.solids || null;

  // Centre of mass, attitude (xyzw), velocity (world), angular velocity (body frame).
  const P = new Float64Array(NB * 3), Q = new Float64Array(NB * 4);
  const V = new Float64Array(NB * 3), W = new Float64Array(NB * 3);
  // Where each body was before the step, and where free flight alone would have put it.
  const P0 = new Float64Array(NB * 3), Q0 = new Float64Array(NB * 4);
  const P1 = new Float64Array(NB * 3), Q1 = new Float64Array(NB * 4);
  // Where each body was when it was last looked at for having come to rest.
  const PR = new Float64Array(NB * 3), QR = new Float64Array(NB * 4);
  const mass = new Float64Array(NB), inertia = new Float64Array(NB * 3), com = new Float64Array(NB * 3);
  const IM = new Float64Array(NB), II = new Float64Array(NB * 3);
  const bound = new Float64Array(NB), grounded = new Uint8Array(NB), lastHit = new Float64Array(NB);

  // Collision spheres: body, centre in the body frame, radius.
  const colBody = new Int8Array(MAX_COLLIDERS), colL = new Float64Array(MAX_COLLIDERS * 3);
  const colR = new Float64Array(MAX_COLLIDERS);
  /* How far below a sphere's centre the ground's grip on it acts. The trunk
     and the bike are gripped at their surface, which is what makes a sliding
     body start to roll. A limb or the head is gripped at its centre: it
     cannot roll on its own while it hangs from a joint, and a forearm or a
     helmet that tries to, at the 100-300 rad/s that rolling at 15 m/s would
     be, does nothing but wrench at its joints. */
  const colGrip = new Float64Array(MAX_COLLIDERS);
  /* A rim point also knows its wheel (0 front, 1 rear) and which way the
     tyre's surface moves there per radian of spin. */
  const colSpin = new Int8Array(MAX_COLLIDERS).fill(-1), colS = new Float64Array(MAX_COLLIDERS * 3);
  // Bit 0: touched the ground or a solid last step; bit 1: touches now.
  const touching = new Uint8Array(MAX_COLLIDERS);
  // The same for a rider's sphere against the bike, which may land on him where he lies.
  const onBike = new Uint8Array(MAX_COLLIDERS);
  const first = new Int16Array(NB + 1);
  let colCount = 0;

  function setBody(b, m, cx, cy, cz, ix, iy, iz) {
    const i = b * 3;
    mass[b] = m; IM[b] = 1 / m;
    com[i] = cx; com[i + 1] = cy; com[i + 2] = cz;
    const least = b === BIKE_BODY ? 0 : m * cfg.gyration ** 2;
    ix = Math.max(ix, least); iy = Math.max(iy, least); iz = Math.max(iz, least);
    inertia[i] = ix; inertia[i + 1] = iy; inertia[i + 2] = iz;
    II[i] = 1 / ix; II[i + 1] = 1 / iy; II[i + 2] = 1 / iz;
  }
  // x, y, z in the segment's own frame.
  function setCollider(c, b, x, y, z, r) {
    colBody[c] = b; colR[c] = r; colGrip[c] = b < 2 || b === BIKE_BODY ? r : 0;
    colL[c * 3] = x - com[b * 3]; colL[c * 3 + 1] = y - com[b * 3 + 1]; colL[c * 3 + 2] = z - com[b * 3 + 2];
    bound[b] = Math.max(bound[b], Math.hypot(colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]) + r);
  }
  const box = (b, m, cx, cy, cz, w, h, d) => setBody(b, m, cx, cy, cz,
    m * (h * h + d * d) / 12, m * (w * w + d * d) / 12, m * (w * w + h * h) / 12);

  /* ---- the rider ---- */

  const sk = skeleton, rad = cfg.radius, share = cfg.share, M = cfg.mass;
  // The big spheres that can meet the bike.
  const mainCols = [];
  {
    const [hipX, hipY, hipZ] = sk.hip, [waistY, waistZ] = sk.waist;
    const [shoulderX, shoulderY, shoulderZ] = sk.shoulder, [neckY, neckZ] = sk.neck;
    const [headY, headZ] = cfg.headCentre, [soleY, soleZ] = sk.sole;
    const add = (b, x, y, z, r, main) => {
      if (main) mainCols.push(colCount);
      setCollider(colCount++, b, x, y, z, r);
    };

    first[0] = 0;
    box(0, share.pelvis * M, 0, (hipY + waistY) / 2, (hipZ + waistZ) / 2,
      2 * (hipX + rad.thigh), Math.abs(waistY - hipY) + rad.pelvis, 2 * rad.pelvis);
    add(0, hipX, hipY, hipZ, rad.pelvis, true);
    add(0, -hipX, hipY, hipZ, rad.pelvis, true);

    first[1] = colCount;
    box(1, share.torso * M, 0, 0.55 * neckY, 0.55 * neckZ, 2 * shoulderX, neckY, 2 * rad.torso);
    add(1, 0, 0.22 * neckY, 0.22 * neckZ, rad.torso, true);
    add(1, 0.5 * shoulderX, 0.72 * neckY, 0.72 * neckZ, rad.torso, true);
    add(1, -0.5 * shoulderX, 0.72 * neckY, 0.72 * neckZ, rad.torso, true);

    first[2] = colCount;
    const headMass = share.head * M + cfg.helmet, headI = 0.4 * headMass * rad.head * rad.head;
    setBody(2, headMass, 0, headY, headZ, headI, headI, headI);
    add(2, 0, headY, headZ, rad.head, true);

    // A limb segment is a cylinder hanging from its joint.
    const limb = (b, key, length, r) => {
      const m = share[key] * M, across = m * (3 * r * r + length * length) / 12;
      setBody(b, m, 0, -cfg.balance[key] * length, 0, across, m * r * r / 2, across);
    };
    for (let side = 0; side < 2; side++) {
      first[3 + side] = colCount;
      limb(3 + side, 'upperArm', sk.upperArm, rad.upperArm);
      add(3 + side, 0, 0, 0, rad.upperArm, false);
      add(3 + side, 0, -sk.upperArm, 0, rad.upperArm, false);
    }
    for (let side = 0; side < 2; side++) {
      first[5 + side] = colCount;
      limb(5 + side, 'foreArm', sk.foreArm, rad.foreArm);
      add(5 + side, 0, -sk.foreArm, 0, rad.foreArm, false);
    }
    for (let side = 0; side < 2; side++) {
      first[7 + side] = colCount;
      // A flat hand, as long again beyond the palm as the palm is from the wrist.
      const m = share.hand * M, x = side ? -sk.palm[0] : sk.palm[0];
      box(7 + side, m, x, sk.palm[1], sk.palm[2], 2 * rad.hand, -2.5 * sk.palm[1], rad.hand);
      add(7 + side, x, sk.palm[1], sk.palm[2], rad.hand, false);
    }
    for (let side = 0; side < 2; side++) {
      first[9 + side] = colCount;
      limb(9 + side, 'thigh', sk.thigh, rad.thigh);
      add(9 + side, 0, -0.5 * sk.thigh, 0, rad.thigh, true);
      add(9 + side, 0, -sk.thigh, 0, 0.85 * rad.thigh, true);
    }
    for (let side = 0; side < 2; side++) {
      first[11 + side] = colCount;
      limb(11 + side, 'shin', sk.shin, rad.shin);
      add(11 + side, 0, -0.5 * sk.shin, 0, rad.shin, true);
      add(11 + side, 0, -sk.shin, 0, rad.shin, true);
    }
    for (let side = 0; side < 2; side++) {
      first[13 + side] = colCount;
      const length = cfg.heel + soleZ + cfg.toe;
      box(13 + side, share.foot * M, 0, soleY / 2, (soleZ + cfg.toe - cfg.heel) / 2,
        2 * rad.foot, Math.abs(soleY), length);
      add(13 + side, 0, soleY + rad.foot, rad.foot - cfg.heel, rad.foot, false);
      add(13 + side, 0, soleY + rad.foot, soleZ + cfg.toe - rad.foot, rad.foot, false);
    }
    first[BIKE_BODY] = colCount;
  }
  const mainCount = mainCols.length;

  /* ---- joints ---- */

  const jA = new Int8Array(NJ), jB = new Int8Array(NJ), jHinge = new Uint8Array(NJ);
  // Anchor in each body's frame; the reference Y and X and the hinge axis in the parent's.
  const jRa = new Float64Array(NJ * 3), jRb = new Float64Array(NJ * 3);
  const jY = new Float64Array(NJ * 3), jX = new Float64Array(NJ * 3);
  const jH = new Float64Array(NJ * 3), jHb = new Float64Array(NJ * 3);
  // The reference as an attitude in the parent's frame.
  const jQ = new Float64Array(NJ * 4);
  // Swing limits about the reference X and Z, or a hinge's range; then the twist range.
  const jLim = new Float64Array(NJ * 2), jTwist = new Float64Array(NJ * 2), jCos = new Float64Array(NJ);
  // How far a hinge's axis may tip out of line (RAGDOLL.joints[...].slop).
  const jSlop = new Float64Array(NJ);
  // Each joint's damping (1/s) and lasting spring toward its reference (N·m/rad).
  const jDamp = new Float64Array(NJ), jTone = new Float64Array(NJ);
  // The start pose's own error at each joint, which is let out slowly: anchor gap, hinge axis, limit, twist.
  const slackGap = new Float64Array(NJ), slackAxis = new Float64Array(NJ);
  const slackLimit = new Float64Array(NJ), slackTwist = new Float64Array(NJ);
  // Child attitude relative to the parent when the crash began.
  const held = new Float64Array(NJ * 4);
  // What of each joint's range the solve ran into this piece: 1 hinge axis, 2 hinge angle or swing, 4 twist.
  const jHit = new Uint8Array(NJ);
  {
    const anchors = {
      waist: [0, sk.waist[0], sk.waist[1]], neck: [0, sk.neck[0], sk.neck[1]],
      shoulder: sk.shoulder, elbow: [0, -sk.upperArm, 0], wrist: [0, -sk.foreArm, 0],
      hip: sk.hip, knee: [0, -sk.thigh, 0], ankle: [0, -sk.shin, 0],
    };
    JOINTS.forEach((joint, j) => {
      const { a, b, x, y, axis } = joint, k = j * 3;
      const at = anchors[joint.limits], right = joint.name.endsWith('_r');
      jA[j] = a; jB[j] = b;
      jRa[k] = (right ? -at[0] : at[0]) - com[a * 3];
      jRa[k + 1] = at[1] - com[a * 3 + 1];
      jRa[k + 2] = at[2] - com[a * 3 + 2];
      jRb[k] = -com[b * 3]; jRb[k + 1] = -com[b * 3 + 1]; jRb[k + 2] = -com[b * 3 + 2];
      jY.set(y, k); jX.set(x, k);
      const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
      // The largest of the four components is found first so the others divide by something that is not small.
      const qw = Math.sqrt(Math.max(0, 1 + x[0] + y[1] + z[2])) / 2;
      const qx = Math.sqrt(Math.max(0, 1 + x[0] - y[1] - z[2])) / 2;
      const qy = Math.sqrt(Math.max(0, 1 - x[0] + y[1] - z[2])) / 2;
      const qz = Math.sqrt(Math.max(0, 1 - x[0] - y[1] + z[2])) / 2;
      if (qw >= qx && qw >= qy && qw >= qz) {
        jQ.set([(y[2] - z[1]) / (4 * qw), (z[0] - x[2]) / (4 * qw), (x[1] - y[0]) / (4 * qw), qw], j * 4);
      } else if (qx >= qy && qx >= qz) {
        jQ.set([qx, (x[1] + y[0]) / (4 * qx), (x[2] + z[0]) / (4 * qx), (y[2] - z[1]) / (4 * qx)], j * 4);
      } else if (qy >= qz) {
        jQ.set([(x[1] + y[0]) / (4 * qy), qy, (y[2] + z[1]) / (4 * qy), (z[0] - x[2]) / (4 * qy)], j * 4);
      } else {
        jQ.set([(x[2] + z[0]) / (4 * qz), (y[2] + z[1]) / (4 * qz), qz, (x[1] - y[0]) / (4 * qz)], j * 4);
      }
      const limits = cfg.joints[joint.limits];
      jDamp[j] = limits.damping ?? cfg.damping;
      jTone[j] = limits.tone || 0;
      if (axis) {
        jHinge[j] = 1;
        jHb.set(axis, k);
        for (let i = 0; i < 3; i++) jH[k + i] = axis[0] * x[i] + axis[1] * y[i] + axis[2] * z[i];
        jLim.set(limits.hinge, j * 2);
        jSlop[j] = limits.slop || 0;
      } else {
        jLim.set(limits.swing, j * 2);
        jTwist.set(limits.twist, j * 2);
        jCos[j] = Math.cos(Math.min(limits.swing[0], limits.swing[1]));
      }
    });
  }

  /* ---- the bike ---- */

  const RIM = bikeCfg.rimPoints, WHEEL_R = geom.wheelRadius, TYRE = bikeCfg.tyre, IW = bikeCfg.wheelInertia;
  const bikeCols = first[BIKE_BODY];
  const COS_HEAD = Math.cos(geom.headAngle), SIN_HEAD = Math.sin(geom.headAngle);
  // What a rider's body can hit: tubes as capsules (two ends and a radius), wheels as discs (centre, axle).
  const CAPSULES = 7;
  const capsule = new Float64Array(CAPSULES * 7), disc = new Float64Array(2 * 6);
  // Steering angle; wheel angles and rates (front, rear); wheel angles before the step.
  let steer = 0;
  const spin = new Float64Array(2), omega = new Float64Array(2), spin0 = new Float64Array(2);
  setBody(BIKE_BODY, bikeCfg.mass, 0, bikeCfg.com[0], bikeCfg.com[1],
    bikeCfg.inertia[0], bikeCfg.inertia[1], bikeCfg.inertia[2]);
  first[NB] = colCount = bikeCols + 2 * RIM + 11;

  /* The bike's shape depends on where the bars point, which stays as it was
     at the moment of the crash. */
  let fx = 0, fy = 0, fz = 0;
  // A fork-space point, or with `free` a direction, in frame space.
  function fork(x, y, z, free) {
    const c = Math.cos(steer), s = Math.sin(steer);
    const x1 = x * c + z * s, z1 = z * c - x * s;
    fx = x1;
    fy = y * COS_HEAD + z1 * SIN_HEAD + (free ? 0 : geom.headset[0]);
    fz = z1 * COS_HEAD - y * SIN_HEAD + (free ? 0 : geom.headset[1]);
  }
  function setCapsule(n, ax, ay, az, bx, by, bz, r) {
    const cy = bikeCfg.com[0], cz = bikeCfg.com[1];
    capsule.set([ax, ay - cy, az - cz, bx, by - cy, bz - cz, r], n * 7);
  }
  function shapeBike(angle) {
    steer = angle;
    const [rearY, rearZ] = geom.rearAxle, [axleY, axleZ] = geom.forkAxle;
    const [headY, headZ] = geom.headset, [gripX, gripY, gripZ] = geom.grip, [seatY, seatZ] = geom.seat;
    const cy = bikeCfg.com[0], cz = bikeCfg.com[1];
    let c = bikeCols;
    bound[BIKE_BODY] = 0;
    for (let k = 0; k < RIM; k++, c++) {
      const cos = Math.cos(2 * Math.PI * k / RIM), sin = Math.sin(2 * Math.PI * k / RIM);
      const ring = WHEEL_R - TYRE;
      fork(0, axleY + ring * cos, axleZ + ring * sin);
      setCollider(c, BIKE_BODY, fx, fy, fz, TYRE);
      // The axle is +x: a forward-rolling wheel carries its lowest point backwards.
      fork(0, -WHEEL_R * sin, WHEEL_R * cos, true);
      colSpin[c] = 0; colS[c * 3] = fx; colS[c * 3 + 1] = fy; colS[c * 3 + 2] = fz;
      setCollider(c + RIM, BIKE_BODY, 0, rearY + ring * cos, rearZ + ring * sin, TYRE);
      colSpin[c + RIM] = 1; colS[c * 3 + RIM * 3 + 1] = -WHEEL_R * sin; colS[c * 3 + RIM * 3 + 2] = WHEEL_R * cos;
    }
    c += RIM;
    for (let side = -1; side <= 1; side += 2) {
      fork(side * (gripX + 0.04), gripY, gripZ);
      setCollider(c++, BIKE_BODY, fx, fy, fz, 0.02);
      fork(side * 0.06, axleY, axleZ);
      setCollider(c++, BIKE_BODY, fx, fy, fz, 0.02);
      setCollider(c++, BIKE_BODY, side * 0.07, rearY, rearZ, 0.02);
      // Cranks level, left foot forward.
      setCollider(c++, BIKE_BODY, side * (geom.pedalQ + 0.05), 0, side * geom.crankL, 0.03);
    }
    fork(0, 0.12, 0.03);
    setCollider(c++, BIKE_BODY, fx, fy, fz, 0.03);
    setCollider(c++, BIKE_BODY, 0, seatY - 0.03, seatZ, 0.05);
    setCollider(c++, BIKE_BODY, 0, 0, 0, 0.05);

    const topY = headY + 0.09 * COS_HEAD, topZ = headZ - 0.09 * SIN_HEAD;
    setCapsule(0, 0, headY, headZ, 0, 0, 0, 0.025);
    setCapsule(1, 0, topY, topZ, 0, seatY - 0.1, seatZ + 0.03, 0.02);
    setCapsule(2, 0, seatY, seatZ, 0, 0, 0, 0.03);
    setCapsule(3, 0, 0, 0, 0, rearY, rearZ, 0.03);
    fork(0, axleY, axleZ);
    const frontY = fy, frontZ = fz, frontX = fx;
    setCapsule(4, 0, headY, headZ, frontX, frontY, frontZ, 0.03);
    fork(0, gripY, gripZ);
    setCapsule(5, 0, headY, headZ, fx, fy, fz, 0.03);
    fork(gripX + 0.04, gripY, gripZ);
    const leftX = fx, leftY = fy, leftZ = fz;
    fork(-gripX - 0.04, gripY, gripZ);
    setCapsule(6, leftX, leftY, leftZ, fx, fy, fz, 0.02);
    fork(1, 0, 0, true);
    disc.set([frontX, frontY - cy, frontZ - cz, fx, fy, fz, 0, rearY - cy, rearZ - cz, 1, 0, 0]);
  }
  shapeBike(0);

  /* ---- contacts found this step ---- */

  // Body, its collider, the other body (−1 for the ground or a solid).
  const kB = new Int8Array(MAX_CONTACTS), kC = new Int16Array(MAX_CONTACTS), kJ = new Int8Array(MAX_CONTACTS);
  /* Normal, out of what was hit. Against the world, the plane's offset along
     it; against the bike, the point on the bike (its frame) and the radius of
     the tube there. */
  const kN = new Float64Array(MAX_CONTACTS * 3), kD = new Float64Array(MAX_CONTACTS);
  const kM = new Float64Array(MAX_CONTACTS * 3), kRM = new Float64Array(MAX_CONTACTS);
  // Friction coefficient; speed along the normal before the solve; the normal push so far.
  const kMu = new Float64Array(MAX_CONTACTS);
  const kVn = new Float64Array(MAX_CONTACTS), kLam = new Float64Array(MAX_CONTACTS);
  let nK = 0;

  const smp = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0, s: 0, d: 0, trail: 1, rough: 0 };
  // A sphere higher above the ground under it than this many radii is clear of all but a near-vertical face.
  const clear = 4;
  const hits = new Float32Array(16 * 5);
  const hintRider = { s: 0 }, hintBike = { s: 0 };
  // One object for every report: a listener reads it during the call and must not keep it.
  const impact = { body: '', speed: 0, x: 0, y: 0, z: 0, surface: -1, kind: -1 };
  const listeners = [];

  let time = 0, still = 0, resting = false;
  // True while start() measures the pose it was given.
  let measuring = false;
  // How much of the start pose's error is still allowed.
  let slack = 0;

  /* ---- vectors ---- */

  /* What rot, rot0 and irot leave: x, y, z. In a typed array because V8
     boxes a number stored in a closure variable or an object, which is a
     fresh allocation on every write, hundreds of times a step. */
  const rv = new Float64Array(3);
  // A body-frame vector in the world.
  function rot(b, x, y, z) {
    const k = b * 4, qx = Q[k], qy = Q[k + 1], qz = Q[k + 2], qw = Q[k + 3];
    const ux = 2 * (qy * z - qz * y), uy = 2 * (qz * x - qx * z), uz = 2 * (qx * y - qy * x);
    rv[0] = x + qw * ux + qy * uz - qz * uy;
    rv[1] = y + qw * uy + qz * ux - qx * uz;
    rv[2] = z + qw * uz + qx * uy - qy * ux;
  }
  // The same with the attitude the body had before this step.
  function rot0(b, x, y, z) {
    const k = b * 4, qx = Q0[k], qy = Q0[k + 1], qz = Q0[k + 2], qw = Q0[k + 3];
    const ux = 2 * (qy * z - qz * y), uy = 2 * (qz * x - qx * z), uz = 2 * (qx * y - qy * x);
    rv[0] = x + qw * ux + qy * uz - qz * uy;
    rv[1] = y + qw * uy + qz * ux - qx * uz;
    rv[2] = z + qw * uz + qx * uy - qy * ux;
  }
  // A world vector in the body's frame.
  function irot(b, x, y, z) {
    const k = b * 4, qx = Q[k], qy = Q[k + 1], qz = Q[k + 2], qw = Q[k + 3];
    const ux = 2 * (qy * z - qz * y), uy = 2 * (qz * x - qx * z), uz = 2 * (qx * y - qy * x);
    rv[0] = x - qw * ux + qy * uz - qz * uy;
    rv[1] = y - qw * uy + qz * ux - qx * uz;
    rv[2] = z - qw * uz + qx * uy - qy * ux;
  }
  /* Turn a body by a small rotation vector given in its own frame. The same
     map integrates the angular velocity and, inverted in `velocities`, reads
     it back, so a body nothing touched keeps exactly the spin it had. */
  function turn(b, x, y, z) {
    const k = b * 4, qx = Q[k], qy = Q[k + 1], qz = Q[k + 2], qw = Q[k + 3];
    const nx = qx + 0.5 * (qw * x + qy * z - qz * y);
    const ny = qy + 0.5 * (qw * y + qz * x - qx * z);
    const nz = qz + 0.5 * (qw * z + qx * y - qy * x);
    const nw = qw - 0.5 * (qx * x + qy * y + qz * z);
    const s = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    Q[k] = nx * s; Q[k + 1] = ny * s; Q[k + 2] = nz * s; Q[k + 3] = nw * s;
  }

  /* How readily a body gives way to a push along n at lever r from its
     centre (both world): its generalised inverse mass. Slot k (0 or 3) keeps
     the turning part for `push` and `kick`: U is r × n in the body frame,
     T the same through the inverse inertia. */
  const U = new Float64Array(6), T = new Float64Array(6);
  function prep(b, rx, ry, rz, nx, ny, nz, k) {
    irot(b, ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx);
    const i = b * 3;
    U[k] = rv[0]; U[k + 1] = rv[1]; U[k + 2] = rv[2];
    T[k] = rv[0] * II[i]; T[k + 1] = rv[1] * II[i + 1]; T[k + 2] = rv[2] * II[i + 2];
    return IM[b] + rv[0] * T[k] + rv[1] * T[k + 1] + rv[2] * T[k + 2];
  }
  // Move a body as an impulse-like `amount` along n at the prepared lever would.
  function push(b, amount, nx, ny, nz, k) {
    const i = b * 3, m = amount * IM[b];
    P[i] += m * nx; P[i + 1] += m * ny; P[i + 2] += m * nz;
    turn(b, amount * T[k], amount * T[k + 1], amount * T[k + 2]);
  }
  // The same on velocities.
  function kick(b, impulse, nx, ny, nz, k) {
    const i = b * 3, m = impulse * IM[b];
    V[i] += m * nx; V[i + 1] += m * ny; V[i + 2] += m * nz;
    W[i] += impulse * T[k]; W[i + 1] += impulse * T[k + 1]; W[i + 2] += impulse * T[k + 2];
  }
  // Speed of the prepared point along n.
  function along(b, nx, ny, nz, k) {
    const i = b * 3;
    return V[i] * nx + V[i + 1] * ny + V[i + 2] * nz + W[i] * U[k] + W[i + 1] * U[k + 1] + W[i + 2] * U[k + 2];
  }

  /* Turn body a by `angle` about the world axis n relative to body b, each
     giving way in proportion to how easily it turns about n. `soft` is a
     compliance already divided by dt². */
  function twistPair(a, b, nx, ny, nz, angle, soft) {
    irot(a, nx, ny, nz);
    let i = a * 3;
    const ax = rv[0] * II[i], ay = rv[1] * II[i + 1], az = rv[2] * II[i + 2];
    const wa = rv[0] * ax + rv[1] * ay + rv[2] * az;
    irot(b, nx, ny, nz);
    i = b * 3;
    const bx = rv[0] * II[i], by = rv[1] * II[i + 1], bz = rv[2] * II[i + 2];
    const amount = angle / (wa + rv[0] * bx + rv[1] * by + rv[2] * bz + soft);
    turn(a, amount * ax, amount * ay, amount * az);
    turn(b, -amount * bx, -amount * by, -amount * bz);
  }

  /* ---- joints ---- */

  // What is left of an error once the allowance for the start pose is taken off.
  function eased(over, allowed) {
    const s = allowed * slack;
    return over > s ? over - s : over < -s ? over + s : 0;
  }

  function attach(j) {
    const a = jA[j], b = jB[j], k = j * 3, ia = a * 3, ib = b * 3;
    rot(a, jRa[k], jRa[k + 1], jRa[k + 2]);
    const ax = rv[0], ay = rv[1], az = rv[2];
    rot(b, jRb[k], jRb[k + 1], jRb[k + 2]);
    const bx = rv[0], by = rv[1], bz = rv[2];
    const ex = P[ib] + bx - P[ia] - ax, ey = P[ib + 1] + by - P[ia + 1] - ay, ez = P[ib + 2] + bz - P[ia + 2] - az;
    const gap = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (measuring) { slackGap[j] = gap; return; }
    const error = gap - slackGap[j] * slack;
    if (error < 1e-9) return;
    const nx = ex / gap, ny = ey / gap, nz = ez / gap;
    const amount = error / (prep(a, ax, ay, az, nx, ny, nz, 0) + prep(b, bx, by, bz, nx, ny, nz, 3));
    push(a, amount, nx, ny, nz, 0);
    push(b, -amount, nx, ny, nz, 3);
  }

  function hinge(j) {
    const a = jA[j], b = jB[j], k = j * 3;
    rot(a, jH[k], jH[k + 1], jH[k + 2]);
    let ax = rv[0], ay = rv[1], az = rv[2];
    rot(b, jHb[k], jHb[k + 1], jHb[k + 2]);
    const cx = ay * rv[2] - az * rv[1], cy = az * rv[0] - ax * rv[2], cz = ax * rv[1] - ay * rv[0];
    const sin = Math.sqrt(cx * cx + cy * cy + cz * cz);
    const tipped = Math.asin(Math.min(1, sin)) - jSlop[j];
    if (measuring) slackAxis[j] = Math.max(0, tipped);
    else if (sin > 1e-9) {
      const error = tipped - slackAxis[j] * slack;
      if (error > 0) {
        twistPair(a, b, cx / sin, cy / sin, cz / sin, error, 0);
        jHit[j] |= 1;
        rot(a, jH[k], jH[k + 1], jH[k + 2]);
        ax = rv[0]; ay = rv[1]; az = rv[2];
      }
    }
    rot(a, jY[k], jY[k + 1], jY[k + 2]);
    const ux = rv[0], uy = rv[1], uz = rv[2];
    rot(b, 0, 1, 0);
    const angle = Math.atan2(
      ax * (uy * rv[2] - uz * rv[1]) + ay * (uz * rv[0] - ux * rv[2]) + az * (ux * rv[1] - uy * rv[0]),
      ux * rv[0] + uy * rv[1] + uz * rv[2],
    );
    const lo = jLim[j * 2], hi = jLim[j * 2 + 1];
    let over = angle < lo ? angle - lo : angle > hi ? angle - hi : 0;
    if (measuring) { slackLimit[j] = Math.abs(over); return; }
    over = eased(over, slackLimit[j]);
    if (over === 0) return;
    twistPair(a, b, ax, ay, az, over, 0);
    jHit[j] |= 2;
  }

  /* How far (rad) a ball joint's bone is outside its swing ellipse, and in
     `cone` the turn of the child, world axes, that leads most directly out
     of it. The ellipse is drawn on the bone's turn away from the reference:
     its angle times its axis. Pushed back straight toward the reference
     instead of across the ellipse's edge, a bone pressed out against the
     long side of it is slid along that edge a little every step, and that
     work, done by nothing, winds a hip up to tens of rad/s. Negative inside,
     and −Infinity well inside, where `cone` is not filled in. */
  const cone = new Float64Array(3);
  function outOfCone(j) {
    const a = jA[j], b = jB[j], k = j * 3;
    rot(a, jY[k], jY[k + 1], jY[k + 2]);
    const ux = rv[0], uy = rv[1], uz = rv[2];
    rot(b, 0, 1, 0);
    const cos = ux * rv[0] + uy * rv[1] + uz * rv[2];
    // Inside the narrow way of the ellipse it is inside all of it.
    if (cos >= jCos[j]) return -Infinity;
    let nx = uy * rv[2] - uz * rv[1], ny = uz * rv[0] - ux * rv[2], nz = ux * rv[1] - uy * rv[0];
    const sin = Math.sqrt(nx * nx + ny * ny + nz * nz);
    // Bent right back on itself there is no way round that is shorter than another.
    if (sin < 1e-9) return -Infinity;
    nx /= sin; ny /= sin; nz /= sin;
    rot(a, jX[k], jX[k + 1], jX[k + 2]);
    const kx = nx * rv[0] + ny * rv[1] + nz * rv[2];
    const kz = nx * (rv[1] * uz - rv[2] * uy) + ny * (rv[2] * ux - rv[0] * uz) + nz * (rv[0] * uy - rv[1] * ux);
    const angle = Math.atan2(sin, cos), lx = jLim[j * 2], lz = jLim[j * 2 + 1];
    const sx = angle * kx / lx, sz = angle * kz / lz, f = Math.sqrt(sx * sx + sz * sz);
    // The edge's normal, split along the axis (which tips the bone) and across it (which swings it round).
    const gx = sx / (lx * f), gz = sz / (lz * f);
    const tip = gx * kx + gz * kz, round = (gz * kx - gx * kz) * angle / sin;
    // Swinging round: the child turns about the line across the bone and the axis.
    const px = ny * uz - nz * uy, py = nz * ux - nx * uz, pz = nx * uy - ny * ux;
    const length = Math.sqrt(tip * tip + round * round);
    cone[0] = (tip * nx + round * (cos * px - sin * ux)) / length;
    cone[1] = (tip * ny + round * (cos * py - sin * uy)) / length;
    cone[2] = (tip * nz + round * (cos * pz - sin * uz)) / length;
    return (f - 1) / length;
  }

  function swing(j) {
    const over = outOfCone(j);
    if (measuring) { slackLimit[j] = Math.max(0, over); return; }
    const error = over - slackLimit[j] * slack;
    if (error <= 0) return;
    twistPair(jA[j], jB[j], cone[0], cone[1], cone[2], error, 0);
    jHit[j] |= 2;
  }

  /* Twist is what is left of the child's attitude, seen from the reference,
     once the swing of its bone is taken out: a turn about its own Y. Turning
     the child about its bone changes the twist alone, but so does swinging
     the bone round the reference, and the turn that changes it most for the
     least motion is about the line halfway between the two. Correcting about
     the bone is another push that is not square to the limit, with the same
     result as for the swing: an upper arm wound up to 150 rad/s. `bisector`
     gets that line (world axes) and returns how much twist one radian about
     it makes, or 0 with the bone bent right back. */
  const bisect = new Float64Array(3);
  function bisector(j) {
    const k = j * 3;
    rot(jA[j], jY[k], jY[k + 1], jY[k + 2]);
    const ux = rv[0], uy = rv[1], uz = rv[2];
    rot(jB[j], 0, 1, 0);
    const x = ux + rv[0], y = uy + rv[1], z = uz + rv[2], length = Math.sqrt(x * x + y * y + z * z);
    if (length < 1e-6) return 0;
    bisect[0] = x / length; bisect[1] = y / length; bisect[2] = z / length;
    return 2 / length;
  }

  function twist(j) {
    const a = jA[j] * 4, b = jB[j] * 4, k = j * 4;
    const ax = -Q[a], ay = -Q[a + 1], az = -Q[a + 2], aw = Q[a + 3];
    const bx = Q[b], by = Q[b + 1], bz = Q[b + 2], bw = Q[b + 3];
    const cx = aw * bx + ax * bw + ay * bz - az * by;
    const cy = aw * by - ax * bz + ay * bw + az * bx;
    const cz = aw * bz + ax * by - ay * bx + az * bw;
    const cw = aw * bw - ax * bx - ay * by - az * bz;
    const rx = -jQ[k], ry = -jQ[k + 1], rz = -jQ[k + 2], rw = jQ[k + 3];
    const y = rw * cy - rx * cz + ry * cw + rz * cx;
    const w = rw * cw - rx * cx - ry * cy - rz * cz;
    const angle = 2 * (w < 0 ? Math.atan2(-y, -w) : Math.atan2(y, w));
    const lo = jTwist[j * 2], hi = jTwist[j * 2 + 1];
    let over = angle < lo ? angle - lo : angle > hi ? angle - hi : 0;
    if (measuring) { slackTwist[j] = Math.abs(over); return; }
    over = eased(over, slackTwist[j]);
    if (over === 0) return;
    const rate = bisector(j);
    if (rate === 0) return;
    twistPair(jA[j], jB[j], bisect[0], bisect[1], bisect[2], over / rate, 0);
    jHit[j] |= 4;
  }

  /* A spring toward an attitude of the child in the parent's frame, from
     `toward` (NJ × 4): the one each joint had at the start, which is the
     braced rider, or its reference, which is muscle tone. */
  function pull(j, toward, soft) {
    const a = jA[j] * 4, b = jB[j] * 4, k = j * 4;
    const ax = Q[a], ay = Q[a + 1], az = Q[a + 2], aw = Q[a + 3];
    const hx = toward[k], hy = toward[k + 1], hz = toward[k + 2], hw = toward[k + 3];
    // Where the child would be, negated in its vector part: its inverse.
    const gx = -(aw * hx + ax * hw + ay * hz - az * hy);
    const gy = -(aw * hy - ax * hz + ay * hw + az * hx);
    const gz = -(aw * hz + ax * hy - ay * hx + az * hw);
    const gw = aw * hw - ax * hx - ay * hy - az * hz;
    const bx = Q[b], by = Q[b + 1], bz = Q[b + 2], bw = Q[b + 3];
    // The world rotation from there to where the child is.
    const ew = bw * gw - bx * gx - by * gy - bz * gz;
    const s = ew < 0 ? -2 : 2;
    const ex = s * (bw * gx + bx * gw + by * gz - bz * gy);
    const ey = s * (bw * gy - bx * gz + by * gw + bz * gx);
    const ez = s * (bw * gz + bx * gy - by * gx + bz * gw);
    const angle = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (angle > 1e-9) twistPair(jA[j], jB[j], ex / angle, ey / angle, ez / angle, angle, soft);
  }

  /* The anchor first and the angles last: what the second leaves of the
     first is a millimetre of gap, where the other way round it is degrees of
     a knee bent backwards. */
  function solveJoint(j) {
    attach(j);
    if (jHinge[j]) hinge(j);
    else { twist(j); swing(j); }
  }

  // How fast b turns relative to a, world axes, into rv.
  function relTurn(a, b) {
    const ia = a * 3, ib = b * 3;
    rot(a, W[ia], W[ia + 1], W[ia + 2]);
    const x = rv[0], y = rv[1], z = rv[2];
    rot(b, W[ib], W[ib + 1], W[ib + 2]);
    rv[0] -= x; rv[1] -= y; rv[2] -= z;
  }

  // Take `rate` of b's turning about the world axis n relative to a away, as a pair of opposite twists.
  function stopTurn(a, b, nx, ny, nz, rate) {
    const ia = a * 3, ib = b * 3;
    irot(a, nx, ny, nz);
    const ax = rv[0] * II[ia], ay = rv[1] * II[ia + 1], az = rv[2] * II[ia + 2];
    const wa = rv[0] * ax + rv[1] * ay + rv[2] * az;
    irot(b, nx, ny, nz);
    const bx = rv[0] * II[ib], by = rv[1] * II[ib + 1], bz = rv[2] * II[ib + 2];
    const impulse = rate / (wa + rv[0] * bx + rv[1] * by + rv[2] * bz);
    W[ia] += impulse * ax; W[ia + 1] += impulse * ay; W[ia + 2] += impulse * az;
    W[ib] -= impulse * bx; W[ib + 1] -= impulse * by; W[ib + 2] -= impulse * bz;
  }

  /* Velocities read off positions carry, besides the motion, whatever the
     solve took back of an error left from the step before; at a joint that
     sits on its limit, divided by a piece of a step, that is tens of rad/s of
     limb flung back out of nowhere. So every joint ends the piece moving the
     way it must: the two halves of a socket together, a hinge only about its
     axis, and a joint that ran into its range neither further in nor back
     out. Each of these takes kinetic energy away and none can add any. */
  function holdJoints() {
    for (let pass = 0; pass < 2; pass++) {
      for (let n = 0; n < NJ; n++) holdJoint(pass ? NJ - 1 - n : n);
    }
    jHit.fill(0);
  }

  function holdJoint(j) {
    const a = jA[j], b = jB[j], k = j * 3, ia = a * 3, ib = b * 3, hit = jHit[j];
    if (jHinge[j]) {
      rot(a, jH[k], jH[k + 1], jH[k + 2]);
      const hx = rv[0], hy = rv[1], hz = rv[2];
      relTurn(a, b);
      const along = hx * rv[0] + hy * rv[1] + hz * rv[2];
      // A strict hinge never tips; the ankle only stops tipping where its give runs out.
      if (jSlop[j] === 0 || hit & 1) {
        const px = rv[0] - along * hx, py = rv[1] - along * hy, pz = rv[2] - along * hz;
        const tip = Math.sqrt(px * px + py * py + pz * pz);
        if (tip > 1e-9) stopTurn(a, b, px / tip, py / tip, pz / tip, tip);
      }
      if (hit & 2) {
        relTurn(a, b);
        stopTurn(a, b, hx, hy, hz, hx * rv[0] + hy * rv[1] + hz * rv[2]);
      }
    } else {
      if (hit & 4 && bisector(j) > 0) {
        relTurn(a, b);
        stopTurn(a, b, bisect[0], bisect[1], bisect[2], bisect[0] * rv[0] + bisect[1] * rv[1] + bisect[2] * rv[2]);
      }
      if (hit & 2 && outOfCone(j) > -Infinity) {
        relTurn(a, b);
        stopTurn(a, b, cone[0], cone[1], cone[2], cone[0] * rv[0] + cone[1] * rv[1] + cone[2] * rv[2]);
      }
    }
    rot(a, jRa[k], jRa[k + 1], jRa[k + 2]);
    const ax = rv[0], ay = rv[1], az = rv[2];
    rot(b, jRb[k], jRb[k + 1], jRb[k + 2]);
    const bx = rv[0], by = rv[1], bz = rv[2];
    rot(a, W[ia], W[ia + 1], W[ia + 2]);
    let dx = -(V[ia] + rv[1] * az - rv[2] * ay), dy = -(V[ia + 1] + rv[2] * ax - rv[0] * az), dz = -(V[ia + 2] + rv[0] * ay - rv[1] * ax);
    rot(b, W[ib], W[ib + 1], W[ib + 2]);
    dx += V[ib] + rv[1] * bz - rv[2] * by; dy += V[ib + 1] + rv[2] * bx - rv[0] * bz; dz += V[ib + 2] + rv[0] * by - rv[1] * bx;
    const apart = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (apart > 1e-9) {
      dx /= apart; dy /= apart; dz /= apart;
      const impulse = apart / (prep(a, ax, ay, az, dx, dy, dz, 0) + prep(b, bx, by, bz, dx, dy, dz, 3));
      kick(a, impulse, dx, dy, dz, 0);
      kick(b, -impulse, dx, dy, dz, 3);
    }
  }

  function dampJoints(h) {
    for (let j = 0; j < NJ; j++) {
      const a = jA[j], b = jB[j];
      relTurn(a, b);
      const rate = Math.sqrt(rv[0] * rv[0] + rv[1] * rv[1] + rv[2] * rv[2]);
      if (rate < 1e-9) continue;
      stopTurn(a, b, rv[0] / rate, rv[1] / rate, rv[2] / rate, rate * Math.min(1, jDamp[j] * h));
    }
  }

  /* ---- finding contacts ---- */

  /* A collider of body b at world offset (ox, oy, oz) from the body's centre
     is inside something whose surface there is the plane n·p = offset. */
  function addContact(b, c, ox, oy, oz, nx, ny, nz, offset, mu, surface, kind) {
    if (nK === MAX_CONTACTS) return;
    const k = nK++, r = colR[c], i = b * 3;
    kB[k] = b; kC[k] = c; kJ[k] = -1;
    kN[k * 3] = nx; kN[k * 3 + 1] = ny; kN[k * 3 + 2] = nz;
    kD[k] = offset; kMu[k] = mu; kLam[k] = 0;
    const lx = ox - nx * r, ly = oy - ny * r, lz = oz - nz * r;
    prep(b, lx, ly, lz, nx, ny, nz, 0);
    const vn = along(b, nx, ny, nz, 0);
    kVn[k] = vn;
    if (!(touching[c] & 1)) report(b, lx, ly, lz, vn, surface, kind);
    touching[c] |= 2;
  }

  // A first touch at closing speed -vn, at lever l from body b's centre.
  function report(b, lx, ly, lz, vn, surface, kind) {
    if (-vn <= cfg.impactSpeed || time - lastHit[b] < cfg.impactGap) return;
    const i = b * 3;
    lastHit[b] = time;
    impact.body = b === BIKE_BODY ? 'bike' : BODIES[b];
    impact.speed = -vn;
    impact.x = P[i] + lx; impact.y = P[i + 1] + ly; impact.z = P[i + 2] + lz;
    impact.surface = surface; impact.kind = kind;
    for (let n = 0; n < listeners.length; n++) listeners[n](impact);
  }

  /* A full sample costs five heights and a look-up on the track, so a sphere
     first asks only for the height under it: one standing more than
     `clear` radii above that cannot be touching anything but a face steeper
     than about 75 degrees. */
  function touchGround(b, hint) {
    const i = b * 3, reach = bound[b];
    // High enough that nothing of it reaches ground even where it rises as steeply as it runs.
    if (P[i + 1] - world.height(P[i], P[i + 2], hint) > 2 * reach + 0.25) return;
    for (let c = first[b]; c < first[b + 1]; c++) {
      rot(b, colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]);
      const ox = rv[0], oy = rv[1], oz = rv[2], x = P[i] + ox, z = P[i + 2] + oz;
      if (P[i + 1] + oy - world.height(x, z, hint) > clear * colR[c]) continue;
      world.sample(x, z, hint, smp);
      // Height is measured straight down; how deep the sphere sits is measured along the normal.
      if (colR[c] - (P[i + 1] + oy - smp.y) * smp.ny <= 0) continue;
      addContact(b, c, ox, oy, oz, smp.nx, smp.ny, smp.nz,
        smp.nx * x + smp.ny * smp.y + smp.nz * z, SURFACES[smp.surface].mu, smp.surface, -1);
    }
  }

  // Trees, rocks and walls near bodies from..to, all of which lie within `reach` of body `centre`.
  function touchSolids(centre, reach, from, to) {
    if (solids.query(P[centre * 3], P[centre * 3 + 1], P[centre * 3 + 2], reach, hits) === 0) return;
    for (let b = from; b < to; b++) {
      const i = b * 3;
      for (let c = first[b]; c < first[b + 1]; c++) {
        rot(b, colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]);
        const ox = rv[0], oy = rv[1], oz = rv[2], r = colR[c];
        const x = P[i] + ox, y = P[i + 1] + oy, z = P[i + 2] + oz;
        const count = solids.query(x, y, z, r, hits);
        for (let n = 0; n < count; n++) {
          const nx = hits[n * 5], nz = hits[n * 5 + 1], depth = hits[n * 5 + 2], top = hits[n * 5 + 4];
          const sunk = top - (y - r);
          if (sunk <= 0) continue;
          // Nearer the top than the side: it is lying on the thing, not against it.
          if (sunk < depth) addContact(b, c, ox, oy, oz, 0, 1, 0, top, cfg.solidMu, -1, hits[n * 5 + 3]);
          else {
            addContact(b, c, ox, oy, oz, nx, 0, nz, nx * x + nz * z - r + depth, cfg.solidMu, -1, hits[n * 5 + 3]);
          }
        }
      }
    }
  }

  /* The rider's large spheres against the bike's tubes and wheels, in the
     bike's frame, where those do not move. Each sphere keeps only its deepest
     hit. */
  function touchBike() {
    const o = BIKE_BODY * 3;
    const far = bound[BIKE_BODY] + 1.3;
    if ((P[0] - P[o]) ** 2 + (P[1] - P[o + 1]) ** 2 + (P[2] - P[o + 2]) ** 2 > far * far) return;
    for (let m = 0; m < mainCount; m++) {
      const c = mainCols[m], b = colBody[c], i = b * 3, r = colR[c];
      rot(b, colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]);
      irot(BIKE_BODY, P[i] + rv[0] - P[o], P[i + 1] + rv[1] - P[o + 1], P[i + 2] + rv[2] - P[o + 2]);
      const px = rv[0], py = rv[1], pz = rv[2];
      if (px * px + py * py + pz * pz > (bound[BIKE_BODY] + r) ** 2) continue;
      let deepest = 0, hx = 0, hy = 0, hz = 0, hr = 0;
      for (let n = 0; n < CAPSULES * 7; n += 7) {
        const ax = capsule[n], ay = capsule[n + 1], az = capsule[n + 2];
        const dx = capsule[n + 3] - ax, dy = capsule[n + 4] - ay, dz = capsule[n + 5] - az;
        let t = ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / (dx * dx + dy * dy + dz * dz);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = ax + t * dx, qy = ay + t * dy, qz = az + t * dz;
        const depth = r + capsule[n + 6] - Math.sqrt((px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2);
        if (depth > deepest) { deepest = depth; hx = qx; hy = qy; hz = qz; hr = capsule[n + 6]; }
      }
      for (let n = 0; n < 12; n += 6) {
        const dx = px - disc[n], dy = py - disc[n + 1], dz = pz - disc[n + 2];
        const ax = disc[n + 3], ay = disc[n + 4], az = disc[n + 5];
        const off = dx * ax + dy * ay + dz * az;
        // The nearest point of the wheel: in its plane, no further out than the tyre's centre line.
        let qx = dx - off * ax, qy = dy - off * ay, qz = dz - off * az;
        const out = Math.sqrt(qx * qx + qy * qy + qz * qz), ring = WHEEL_R - TYRE;
        if (out > ring) { qx *= ring / out; qy *= ring / out; qz *= ring / out; }
        const depth = r + TYRE - Math.sqrt((dx - qx) ** 2 + (dy - qy) ** 2 + (dz - qz) ** 2);
        if (depth > deepest) {
          deepest = depth; hr = TYRE;
          hx = disc[n] + qx; hy = disc[n + 1] + qy; hz = disc[n + 2] + qz;
        }
      }
      if (deepest <= 0 || nK === MAX_CONTACTS) continue;
      const k = nK++;
      let nx = px - hx, ny = py - hy, nz = pz - hz;
      const gap = Math.sqrt(nx * nx + ny * ny + nz * nz);
      // Dead centre on a tube: any way out will do.
      if (gap < 1e-6) { nx = 1; ny = 0; nz = 0; } else { nx /= gap; ny /= gap; nz /= gap; }
      rot(BIKE_BODY, nx, ny, nz);
      kB[k] = b; kC[k] = c; kJ[k] = BIKE_BODY;
      kN[k * 3] = rv[0]; kN[k * 3 + 1] = rv[1]; kN[k * 3 + 2] = rv[2];
      kM[k * 3] = hx; kM[k * 3 + 1] = hy; kM[k * 3 + 2] = hz; kRM[k] = hr;
      kMu[k] = bikeCfg.riderMu; kVn[k] = 0; kLam[k] = 0;
      if (!(onBike[c] & 1)) {
        // How fast the two meet, for the thud of a bike landing on its rider.
        const wx = rv[0], wy = rv[1], wz = rv[2], ox = P[i] - P[o], oy = P[i + 1] - P[o + 1], oz = P[i + 2] - P[o + 2];
        rot(b, colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]);
        const lx = rv[0] - wx * r, ly = rv[1] - wy * r, lz = rv[2] - wz * r;
        prep(b, lx, ly, lz, wx, wy, wz, 0);
        prep(BIKE_BODY, ox + lx, oy + ly, oz + lz, wx, wy, wz, 3);
        report(b, lx, ly, lz, along(b, wx, wy, wz, 0) - along(BIKE_BODY, wx, wy, wz, 3), -1, -1);
      }
      onBike[c] |= 2;
    }
  }

  /* ---- resolving contacts ---- */

  function solveContacts(h) {
    const ease = cfg.pushSpeed * h;
    for (let k = 0; k < nK; k++) {
      const b = kB[k], c = kC[k], j = kJ[k], i = b * 3, r = colR[c];
      const nx = kN[k * 3], ny = kN[k * 3 + 1], nz = kN[k * 3 + 2];
      const lx = colL[c * 3], ly = colL[c * 3 + 1], lz = colL[c * 3 + 2];
      rot(b, lx, ly, lz);
      const ox = rv[0], oy = rv[1], oz = rv[2];

      if (j >= 0) {
        /* Rider against bike. They start the crash interleaved, so the
           overlap there was before the step is only eased apart; what the
           step drove in comes out at once, or a rider landing on the bike
           sinks into it and is then lifted out again, stood back up. */
        const o = j * 3;
        rot0(j, kM[k * 3], kM[k * 3 + 1], kM[k * 3 + 2]);
        const mx0 = rv[0], my0 = rv[1], mz0 = rv[2];
        rot0(b, lx, ly, lz);
        const before = r + kRM[k] - nx * (P0[i] + rv[0] - P0[o] - mx0)
          - ny * (P0[i + 1] + rv[1] - P0[o + 1] - my0) - nz * (P0[i + 2] + rv[2] - P0[o + 2] - mz0);
        rot(j, kM[k * 3], kM[k * 3 + 1], kM[k * 3 + 2]);
        const mx = rv[0], my = rv[1], mz = rv[2], rm = kRM[k];
        const depth = r + rm
          - nx * (P[i] + ox - P[o] - mx) - ny * (P[i + 1] + oy - P[o + 1] - my) - nz * (P[i + 2] + oz - P[o + 2] - mz);
        const error = before > ease ? depth - before + ease : depth;
        if (error <= 0) continue;
        const amount = error / (
          prep(b, ox - nx * r, oy - ny * r, oz - nz * r, nx, ny, nz, 0)
          + prep(j, mx + nx * rm, my + ny * rm, mz + nz * rm, nx, ny, nz, 3));
        push(b, amount, nx, ny, nz, 0);
        push(j, -amount, nx, ny, nz, 3);
        kLam[k] += amount;
        continue;
      }

      const depth = r - (nx * (P[i] + ox) + ny * (P[i + 1] + oy) + nz * (P[i + 2] + oz) - kD[k]);
      if (depth > 0) {
        /* All of what this step's motion drove in comes out at once. What
           was already inside before the step comes out at `pushSpeed`, or a
           body that starts the crash in the ground would be thrown from it. */
        rot0(b, lx, ly, lz);
        const before = r - (nx * (P0[i] + rv[0]) + ny * (P0[i + 1] + rv[1]) + nz * (P0[i + 2] + rv[2]) - kD[k]);
        const error = before > ease ? depth - before + ease : depth;
        if (error > 0) {
          const amount = error / prep(b, ox - nx * r, oy - ny * r, oz - nz * r, nx, ny, nz, 0);
          push(b, amount, nx, ny, nz, 0);
          kLam[k] += amount;
        }
      }
      if (kLam[k] <= 0) continue;

      /* Static friction: if the ground can hold the point of the body that
         touches it, that point goes back to where it was before the step. */
      irot(b, nx, ny, nz);
      const grip = colGrip[c];
      const cx = lx - grip * rv[0], cy = ly - grip * rv[1], cz = lz - grip * rv[2];
      rot(b, cx, cy, cz);
      const ax = rv[0], ay = rv[1], az = rv[2];
      rot0(b, cx, cy, cz);
      let dx = P[i] + ax - P0[i] - rv[0], dy = P[i + 1] + ay - P0[i + 1] - rv[1], dz = P[i + 2] + az - P0[i + 2] - rv[2];
      const wheel = colSpin[c];
      let sx = 0, sy = 0, sz = 0;
      if (wheel >= 0) {
        rot(b, colS[c * 3], colS[c * 3 + 1], colS[c * 3 + 2]);
        sx = rv[0]; sy = rv[1]; sz = rv[2];
        const turned = spin[wheel] - spin0[wheel];
        dx += turned * sx; dy += turned * sy; dz += turned * sz;
      }
      const dn = dx * nx + dy * ny + dz * nz;
      dx -= dn * nx; dy -= dn * ny; dz -= dn * nz;
      const slid = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (slid < 1e-9) continue;
      dx /= slid; dy /= slid; dz /= slid;
      let give = prep(b, ax, ay, az, dx, dy, dz, 0);
      // A rim point can also give by the wheel turning.
      const roll = wheel >= 0 ? (dx * sx + dy * sy + dz * sz) / IW : 0;
      if (wheel >= 0) give += roll * roll * IW;
      const amount = slid / give;
      if (amount < kMu[k] * kLam[k]) {
        push(b, -amount, dx, dy, dz, 0);
        if (wheel >= 0) spin[wheel] -= amount * roll;
      }
    }
  }

  function contactVelocities(h) {
    for (let k = 0; k < nK; k++) {
      const normal = kLam[k] / h;
      if (normal <= 0) continue;
      const b = kB[k], c = kC[k], j = kJ[k], i = b * 3, o = j * 3, r = colR[c];
      const nx = kN[k * 3], ny = kN[k * 3 + 1], nz = kN[k * 3 + 2];
      rot(b, colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]);
      const ax = rv[0] - nx * r, ay = rv[1] - ny * r, az = rv[2] - nz * r;
      // Where friction acts, which for a limb is not where the ground is.
      const fx = ax + nx * (r - colGrip[c]), fy = ay + ny * (r - colGrip[c]), fz = az + nz * (r - colGrip[c]);
      rot(b, W[i], W[i + 1], W[i + 2]);
      let vx = V[i] + rv[1] * fz - rv[2] * fy, vy = V[i + 1] + rv[2] * fx - rv[0] * fz, vz = V[i + 2] + rv[0] * fy - rv[1] * fx;
      const wheel = colSpin[c];
      let sx = 0, sy = 0, sz = 0;
      if (wheel >= 0) {
        rot(b, colS[c * 3], colS[c * 3 + 1], colS[c * 3 + 2]);
        sx = rv[0]; sy = rv[1]; sz = rv[2];
        vx += omega[wheel] * sx; vy += omega[wheel] * sy; vz += omega[wheel] * sz;
      }
      let mx = 0, my = 0, mz = 0;
      if (j >= 0) {
        rot(j, kM[k * 3], kM[k * 3 + 1], kM[k * 3 + 2]);
        mx = rv[0] + nx * kRM[k]; my = rv[1] + ny * kRM[k]; mz = rv[2] + nz * kRM[k];
        rot(j, W[o], W[o + 1], W[o + 2]);
        vx -= V[o] + rv[1] * mz - rv[2] * my; vy -= V[o + 1] + rv[2] * mx - rv[0] * mz; vz -= V[o + 2] + rv[0] * my - rv[1] * mx;
      }

      // Sliding friction: against the slide, no more than the normal force allows or than stops it.
      const vn = vx * nx + vy * ny + vz * nz;
      vx -= vn * nx; vy -= vn * ny; vz -= vn * nz;
      const slide = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (slide > 1e-6) {
        vx /= slide; vy /= slide; vz /= slide;
        let give = prep(b, fx, fy, fz, vx, vy, vz, 0);
        if (j >= 0) give += prep(j, mx, my, mz, vx, vy, vz, 3);
        const roll = wheel >= 0 ? (vx * sx + vy * sy + vz * sz) / IW : 0;
        if (wheel >= 0) give += roll * roll * IW;
        const impulse = Math.min(kMu[k] * normal, slide / give);
        kick(b, -impulse, vx, vy, vz, 0);
        if (j >= 0) kick(j, impulse, vx, vy, vz, 3);
        if (wheel >= 0) omega[wheel] -= impulse * roll;
      }

      /* Along the normal the point leaves at the bounce speed, or not at
         all. That also takes back the speed the position solve gave it while
         pushing it out of the ground, but never more than was given: a
         contact cannot pull. */
      let give = prep(b, ax, ay, az, nx, ny, nz, 0);
      let leaving = along(b, nx, ny, nz, 0);
      if (j >= 0) {
        give += prep(j, mx, my, mz, nx, ny, nz, 3);
        leaving -= along(j, nx, ny, nz, 3);
      }
      const bounce = kVn[k] < -cfg.bounceSpeed ? -cfg.restitution * kVn[k] : 0;
      const impulse = Math.max((bounce - leaving) / give, -normal);
      kick(b, impulse, nx, ny, nz, 0);
      if (j >= 0) kick(j, -impulse, nx, ny, nz, 3);
      else grounded[b] = 1;
    }
  }

  /* ---- free flight ---- */

  /* Bodies from..to as one thing: its centre and that centre's velocity, its
     angular momentum about the centre, and the inverse of its inertia about
     the centre, all in world axes. */
  // Centre xyz, its velocity xyz, angular momentum xyz, inverse inertia 00 01 02 11 12 22.
  const fig = new Float64Array(15);
  /* Angular momentum, world axes: the rider's about its centre as the last
     `carry` held it, and rider and bike together about their common centre
     before the solve. */
  const carried = new Float64Array(3), together = new Float64Array(3);
  function gather(from, to) {
    let m = 0, gx = 0, gy = 0, gz = 0, gvx = 0, gvy = 0, gvz = 0, glx = 0, gly = 0, glz = 0;
    for (let b = from; b < to; b++) {
      const i = b * 3, mb = mass[b];
      m += mb;
      gx += mb * P[i]; gy += mb * P[i + 1]; gz += mb * P[i + 2];
      gvx += mb * V[i]; gvy += mb * V[i + 1]; gvz += mb * V[i + 2];
    }
    gx /= m; gy /= m; gz /= m; gvx /= m; gvy /= m; gvz /= m;
    let j00 = 0, j01 = 0, j02 = 0, j11 = 0, j12 = 0, j22 = 0;
    for (let b = from; b < to; b++) {
      const i = b * 3, k = b * 4, mb = mass[b];
      const rx = P[i] - gx, ry = P[i + 1] - gy, rz = P[i + 2] - gz;
      const qx = Q[k], qy = Q[k + 1], qz = Q[k + 2], qw = Q[k + 3];
      // The body's axes in the world.
      const xx = 1 - 2 * (qy * qy + qz * qz), xy = 2 * (qx * qy + qw * qz), xz = 2 * (qx * qz - qw * qy);
      const yx = 2 * (qx * qy - qw * qz), yy = 1 - 2 * (qx * qx + qz * qz), yz = 2 * (qy * qz + qw * qx);
      const zx = 2 * (qx * qz + qw * qy), zy = 2 * (qy * qz - qw * qx), zz = 1 - 2 * (qx * qx + qy * qy);
      const ix = inertia[i], iy = inertia[i + 1], iz = inertia[i + 2];
      const r2 = rx * rx + ry * ry + rz * rz;
      j00 += ix * xx * xx + iy * yx * yx + iz * zx * zx + mb * (r2 - rx * rx);
      j11 += ix * xy * xy + iy * yy * yy + iz * zy * zy + mb * (r2 - ry * ry);
      j22 += ix * xz * xz + iy * yz * yz + iz * zz * zz + mb * (r2 - rz * rz);
      j01 += ix * xx * xy + iy * yx * yy + iz * zx * zy - mb * rx * ry;
      j02 += ix * xx * xz + iy * yx * yz + iz * zx * zz - mb * rx * rz;
      j12 += ix * xy * xz + iy * yy * yz + iz * zy * zz - mb * ry * rz;
      const sx = ix * W[i], sy = iy * W[i + 1], sz = iz * W[i + 2];
      glx += mb * (ry * V[i + 2] - rz * V[i + 1]) + xx * sx + yx * sy + zx * sz;
      gly += mb * (rz * V[i] - rx * V[i + 2]) + xy * sx + yy * sy + zy * sz;
      glz += mb * (rx * V[i + 1] - ry * V[i]) + xz * sx + yz * sy + zz * sz;
    }
    const c00 = j11 * j22 - j12 * j12, c01 = j02 * j12 - j01 * j22, c02 = j01 * j12 - j02 * j11;
    const det = j00 * c00 + j01 * c01 + j02 * c02;
    fig[0] = gx; fig[1] = gy; fig[2] = gz; fig[3] = gvx; fig[4] = gvy; fig[5] = gvz;
    fig[6] = glx; fig[7] = gly; fig[8] = glz;
    fig[9] = c00 / det; fig[10] = c01 / det; fig[11] = c02 / det;
    fig[12] = (j00 * j22 - j02 * j02) / det; fig[13] = (j01 * j02 - j00 * j12) / det; fig[14] = (j00 * j11 - j01 * j01) / det;
  }

  /* One step of free flight for bodies from..to, which hang together (the
     rider) or are one body (the bike). Their common motion, falling and
     turning about their common centre, is taken along its true curved path
     with their angular momentum held exactly; only what each body does
     relative to that goes in a straight line.

     Moving every body straight and letting the joints pull the figure back
     together, as the method is usually written, shortens every arc a little:
     a rider spinning at 8 rad/s would lose a quarter of the spin each second
     to arithmetic. */
  function carry(from, to, h) {
    gather(from, to);
    const ox = fig[0], oy = fig[1], oz = fig[2], gvx = fig[3], gvy = fig[4], gvz = fig[5];
    const lx = fig[6], ly = fig[7], lz = fig[8];
    carried[0] = lx; carried[1] = ly; carried[2] = lz;
    let i00 = fig[9], i01 = fig[10], i02 = fig[11], i11 = fig[12], i12 = fig[13], i22 = fig[14];
    const wx = i00 * lx + i01 * ly + i02 * lz, wy = i01 * lx + i11 * ly + i12 * lz, wz = i02 * lx + i12 * ly + i22 * lz;
    // The turning rate half a step on: a body turning about no axis of symmetry wobbles.
    const cx = ly * wz - lz * wy, cy = lz * wx - lx * wz, cz = lx * wy - ly * wx;
    const mx = wx + 0.5 * h * (i00 * cx + i01 * cy + i02 * cz);
    const my = wy + 0.5 * h * (i01 * cx + i11 * cy + i12 * cz);
    const mz = wz + 0.5 * h * (i02 * cx + i12 * cy + i22 * cz);
    const rate = Math.sqrt(mx * mx + my * my + mz * mz), half = 0.5 * rate * h;
    const s = rate > 1e-9 ? Math.sin(half) / rate : 0.5 * h;
    const tqx = mx * s, tqy = my * s, tqz = mz * s, tqw = Math.cos(half);
    const vx = gvx, vy = gvy - cfg.gravity * h, vz = gvz;
    for (let b = from; b < to; b++) {
      const i = b * 3, k = b * 4;
      const rx = P[i] - ox, ry = P[i + 1] - oy, rz = P[i + 2] - oz;
      const sx = wy * rz - wz * ry, sy = wz * rx - wx * rz, sz = wx * ry - wy * rx;
      // Its own motion over and above the common one.
      let ux = V[i] - gvx - sx, uy = V[i + 1] - gvy - sy, uz = V[i + 2] - gvz - sz;
      /* Seen from the turning figure a free body is flung outward and
         sideways (centrifugal and Coriolis). Only the joints hold a limb in
         against that; leave it out and the whole figure turns like a statue. */
      const kx = wy * sz - wz * sy + 2 * (wy * uz - wz * uy);
      const ky = wz * sx - wx * sz + 2 * (wz * ux - wx * uz);
      const kz = wx * sy - wy * sx + 2 * (wx * uy - wy * ux);
      ux -= kx * h; uy -= ky * h; uz -= kz * h;
      irot(b, wx, wy, wz);
      // Its own turning relative to the figure's, which the figure's turning tips over the same way.
      const ex = W[i] - rv[0], ey = W[i + 1] - rv[1], ez = W[i + 2] - rv[2];
      W[i] = ex + h * (ey * rv[2] - ez * rv[1]);
      W[i + 1] = ey + h * (ez * rv[0] - ex * rv[2]);
      W[i + 2] = ez + h * (ex * rv[1] - ey * rv[0]);
      let ax = rx + ux * h, ay = ry + uy * h, az = rz + uz * h;
      let bx = 2 * (tqy * az - tqz * ay), by = 2 * (tqz * ax - tqx * az), bz = 2 * (tqx * ay - tqy * ax);
      P[i] = ox + vx * h + ax + tqw * bx + tqy * bz - tqz * by;
      P[i + 1] = oy + vy * h + ay + tqw * by + tqz * bx - tqx * bz;
      P[i + 2] = oz + vz * h + az + tqw * bz + tqx * by - tqy * bx;
      bx = 2 * (tqy * uz - tqz * uy); by = 2 * (tqz * ux - tqx * uz); bz = 2 * (tqx * uy - tqy * ux);
      V[i] = ux + tqw * bx + tqy * bz - tqz * by;
      V[i + 1] = uy + tqw * by + tqz * bx - tqx * bz;
      V[i + 2] = uz + tqw * bz + tqx * by - tqy * bx;
      ax = Q[k]; ay = Q[k + 1]; az = Q[k + 2];
      const aw = Q[k + 3];
      Q[k] = tqw * ax + tqx * aw + tqy * az - tqz * ay;
      Q[k + 1] = tqw * ay - tqx * az + tqy * aw + tqz * ax;
      Q[k + 2] = tqw * az + tqx * ay - tqy * ax + tqz * aw;
      Q[k + 3] = tqw * aw - tqx * ax - tqy * ay - tqz * az;
      turn(b, W[i] * h, W[i + 1] * h, W[i + 2] * h);
    }
    /* The figure has turned and changed shape, so the same angular momentum
       is now a different turning rate. V and W hold only each body's own
       motion at this point, and whatever angular momentum that carries the
       common turning rate must not count again. */
    gather(from, to);
    const gx = fig[0], gy = fig[1], gz = fig[2];
    const rlx = lx - fig[6], rly = ly - fig[7], rlz = lz - fig[8];
    i00 = fig[9]; i01 = fig[10]; i02 = fig[11]; i11 = fig[12]; i12 = fig[13]; i22 = fig[14];
    const nx = i00 * rlx + i01 * rly + i02 * rlz, ny = i01 * rlx + i11 * rly + i12 * rlz, nz = i02 * rlx + i12 * rly + i22 * rlz;
    for (let b = from; b < to; b++) {
      const i = b * 3;
      const rx = P[i] - gx, ry = P[i + 1] - gy, rz = P[i + 2] - gz;
      V[i] += vx + ny * rz - nz * ry; V[i + 1] += vy + nz * rx - nx * rz; V[i + 2] += vz + nx * ry - ny * rx;
      irot(b, nx, ny, nz);
      W[i] += rv[0]; W[i + 1] += rv[1]; W[i + 2] += rv[2];
    }
  }

  /* A joint that holds a limb in against the figure's turning pulls along a
     line that has turned on by the time its pull becomes velocity, and that
     always slows the turning: a rider spinning at 6 rad/s would lose a tenth
     of it a second. With nothing touching the rider, or nothing touching
     anything but the rider and the bike each other, whatever the solve has
     changed of their angular momentum was arithmetic, and the rider is given
     it back as one rigid turn. */
  function keepSpin(withBike) {
    let dx, dy, dz;
    if (withBike) {
      gather(0, NB);
      dx = together[0] - fig[6]; dy = together[1] - fig[7]; dz = together[2] - fig[8];
    }
    gather(0, BIKE_BODY);
    if (!withBike) { dx = carried[0] - fig[6]; dy = carried[1] - fig[7]; dz = carried[2] - fig[8]; }
    const ox = fig[9] * dx + fig[10] * dy + fig[11] * dz;
    const oy = fig[10] * dx + fig[12] * dy + fig[13] * dz;
    const oz = fig[11] * dx + fig[13] * dy + fig[14] * dz;
    for (let b = 0; b < BIKE_BODY; b++) {
      const i = b * 3, rx = P[i] - fig[0], ry = P[i + 1] - fig[1], rz = P[i + 2] - fig[2];
      V[i] += oy * rz - oz * ry; V[i + 1] += oz * rx - ox * rz; V[i + 2] += ox * ry - oy * rx;
      irot(b, ox, oy, oz);
      W[i] += rv[0]; W[i + 1] += rv[1]; W[i + 2] += rv[2];
    }
  }

  /* ---- the step ---- */

  function coast(h) {
    for (let n = 0; n < 2; n++) {
      const slowed = omega[n] * (1 - bikeCfg.spinDrag * h), stop = bikeCfg.spinStop * h;
      omega[n] = slowed > stop ? slowed - stop : slowed < -stop ? slowed + stop : 0;
    }
  }

  /* How many pieces to cut a step into. One is enough in the air and for
     anything sliding or lying. Something about to hit the ground hard is
     another matter: at 20 m/s a body is 8 cm into the ground after one step,
     and the one pass over joints and contacts that pushes it out again leaves
     the limbs it landed on bent well past their limits. So no body may close
     on what it is about to hit by more than `stride` in one piece: on the
     ground under it, or on ground rising ahead of it, which under the body
     is still level when a face it runs into is a step away. */
  function pieces(dt) {
    let fastest = 0, whip = 0;
    for (let b = 0; b < NB; b++) {
      const i = b * 3, hint = b < BIKE_BODY ? hintRider : hintBike;
      const spin = Math.sqrt(W[i] * W[i] + W[i + 1] * W[i + 1] + W[i + 2] * W[i + 2]);
      if (b < BIKE_BODY && spin > whip) whip = spin;
      const ground = world.height(P[i], P[i + 2], hint);
      if (P[i + 1] - ground > 2 * bound[b] + 0.25) continue;
      // How fast the ground comes up under it over the step; on an even slope at least its speed into the slope.
      const rising = (world.height(P[i] + V[i] * dt, P[i + 2] + V[i + 2] * dt, hint) - ground) / dt - V[i + 1];
      const closing = spin * bound[b] + rising;
      if (closing > fastest) fastest = closing;
    }
    if (solids) {
      // Near a tree or a rock the way in is sideways.
      for (let b = 0; b < NB; b++) {
        const i = b * 3;
        const speed = Math.sqrt(V[i] * V[i] + V[i + 1] * V[i + 1] + V[i + 2] * V[i + 2]);
        if (speed <= fastest) continue;
        if (solids.query(P[i], P[i + 1], P[i + 2], bound[b] + speed * dt, hits) > 0) fastest = speed;
      }
    }
    return Math.min(cfg.maxPieces, Math.max(1, Math.ceil(fastest * dt / cfg.stride), Math.ceil(whip * dt / cfg.turn)));
  }

  function step(dt) {
    if (resting) {
      // Nothing moves but the wheels, which run down on their own.
      for (let n = 0; n < 2; n++) spin[n] += omega[n] * dt;
      coast(dt);
      return;
    }
    const n = pieces(dt);
    for (let k = 0; k < n && !resting; k++) advance(dt / n);
  }

  function advance(h) {
    slack = Math.max(0, 1 - time / cfg.settleTime);

    P0.set(P); Q0.set(Q);
    carry(BIKE_BODY, NB, h);
    carry(0, BIKE_BODY, h);
    P1.set(P); Q1.set(Q);
    for (let n = 0; n < 2; n++) {
      spin0[n] = spin[n];
      spin[n] += omega[n] * h;
    }

    nK = 0;
    for (let b = 0; b < BIKE_BODY; b++) touchGround(b, hintRider);
    touchGround(BIKE_BODY, hintBike);
    if (solids) {
      touchSolids(1, 1.5, 0, BIKE_BODY);
      touchSolids(BIKE_BODY, bound[BIKE_BODY], BIKE_BODY, NB);
    }
    touchBike();
    let alone = true, closed = true;
    for (let k = 0; k < nK; k++) {
      if (kB[k] < BIKE_BODY) alone = false;
      if (kJ[k] < 0) closed = false;
    }
    if (closed && !alone) {
      gather(0, NB);
      together[0] = fig[6]; together[1] = fig[7]; together[2] = fig[8];
    }

    if (time < cfg.tenseTime) {
      const soft = 1 / (cfg.tense * (1 - time / cfg.tenseTime) * h * h);
      for (let j = 0; j < NJ; j++) pull(j, held, soft);
    }
    for (let j = 0; j < NJ; j++) {
      if (jTone[j] > 0) pull(j, jQ, 1 / (jTone[j] * h * h));
    }
    for (let round = 0; round < ROUNDS; round++) {
      solveContacts(h);
      for (let j = 0; j < NJ; j++) solveJoint(j);
      for (let j = NJ - 1; j >= 0; j--) solveJoint(j);
    }
    // The joints have the last word: a hand is left a few millimetres in the ground before an arm is left out of its socket.
    for (let j = 0; j < NJ; j++) solveJoint(j);

    // What the solve moved each body by, over the step, is a change of velocity.
    for (let b = 0; b < NB; b++) {
      const i = b * 3, k = b * 4;
      V[i] += (P[i] - P1[i]) / h; V[i + 1] += (P[i + 1] - P1[i + 1]) / h; V[i + 2] += (P[i + 2] - P1[i + 2]) / h;
      const ax = Q1[k], ay = Q1[k + 1], az = Q1[k + 2], aw = Q1[k + 3];
      const bx = Q[k], by = Q[k + 1], bz = Q[k + 2], bw = Q[k + 3];
      // The turn it made, in the body frame: the inverse of `turn`.
      const s = 2 / (h * (aw * bw + ax * bx + ay * by + az * bz));
      W[i] += s * (aw * bx - bw * ax - ay * bz + az * by);
      W[i + 1] += s * (aw * by - bw * ay - az * bx + ax * bz);
      W[i + 2] += s * (aw * bz - bw * az - ax * by + ay * bx);
    }
    for (let n = 0; n < 2; n++) omega[n] = (spin[n] - spin0[n]) / h;
    holdJoints();
    if (alone || closed) keepSpin(!alone);

    dampJoints(h);
    contactVelocities(h);
    coast(h);

    const roll = Math.max(0, 1 - cfg.roll * h), creep = Math.max(0, 1 - cfg.creep * h);
    for (let b = 0; b < NB; b++) {
      if (!grounded[b]) continue;
      grounded[b] = 0;
      const i = b * 3;
      W[i] *= roll; W[i + 1] *= roll; W[i + 2] *= roll;
      if (V[i] * V[i] + V[i + 1] * V[i + 1] + V[i + 2] * V[i + 2] < cfg.creepSpeed * cfg.creepSpeed) {
        V[i] *= creep; V[i + 1] *= creep; V[i + 2] *= creep;
      }
    }
    for (let c = 0; c < colCount; c++) { touching[c] >>= 1; onBike[c] >>= 1; }
    time += h;

    /* Lying still is judged by where every body has got to since `restTime`
       ago: a hand wedged between the ground and its wrist's limit trembles
       by a fraction of a degree for as long as it is simulated, and going
       nowhere is what rest means. But nothing may be on its way somewhere
       either, as a body that has just begun to tip over is, or the freeze
       stops it visibly in mid-motion. */
    still += h;
    if (still < cfg.restTime) return;
    const far = (cfg.restSpeed * still) ** 2, round = (cfg.restSpin * still) ** 2;
    const fast = cfg.restSpeed * cfg.restSpeed, spinning = cfg.restSpin * cfg.restSpin;
    let moved = false, moving = false;
    for (let b = 0; b < NB && !moved; b++) {
      const i = b * 3, k = b * 4;
      const dot = Q[k] * QR[k] + Q[k + 1] * QR[k + 1] + Q[k + 2] * QR[k + 2] + Q[k + 3] * QR[k + 3];
      // 4(1 − dot²) is the square of the angle turned, while that is small.
      moved = (P[i] - PR[i]) ** 2 + (P[i + 1] - PR[i + 1]) ** 2 + (P[i + 2] - PR[i + 2]) ** 2 > far
        || 4 * (1 - dot * dot) > round;
      moving ||= V[i] * V[i] + V[i + 1] * V[i + 1] + V[i + 2] * V[i + 2] > fast
        || W[i] * W[i] + W[i + 1] * W[i + 1] + W[i + 2] * W[i + 2] > spinning;
    }
    if (moved) { PR.set(P); QR.set(Q); still = 0; return; }
    if (moving) return;
    resting = true;
    /* From here on a wheel only coasts, so one whose tyre lies on the ground,
       or as good as (the rim is only so many points), must not turn. */
    const o = BIKE_BODY * 3;
    for (let c = first[BIKE_BODY]; c < colCount; c++) {
      if (colSpin[c] < 0) continue;
      rot(BIKE_BODY, colL[c * 3], colL[c * 3 + 1], colL[c * 3 + 2]);
      world.sample(P[o] + rv[0], P[o + 2] + rv[2], hintBike, smp);
      if ((P[o + 1] + rv[1] - smp.y) * smp.ny - colR[c] < 0.01) omega[colSpin[c]] = 0;
    }
  }

  /* ---- in and out ---- */

  /* init = {
       rider    Float32Array(105): world position xyz and attitude xyzw of the 15 rider segments, in BODIES order
       bike     [px, py, pz, qx, qy, qz, qw]: the frame (origin at the bottom bracket), world
       v, w     velocity of the bottom bracket and angular velocity of the bike, world
       steer, omegaF, omegaR
       spinF, spinR   optional wheel angles to carry on from (default 0)
       riderV   optional [x, y, z], world: velocity the rider has over and above the bike's
     }
     Every body starts moving as part of the one rigid thing bike and rider
     were, so the first frame of the crash continues the last frame of the
     ride. `cause` is accepted and not used: how the crash looks follows from
     the velocities alone. */
  function start(init) {
    const { rider, bike, v, w, riderV } = init;
    shapeBike(init.steer);
    for (let b = 0; b < NB; b++) {
      const i = b * 3, k = b * 4;
      const from = b < BIKE_BODY ? rider : bike, at = b < BIKE_BODY ? b * 7 : 0;
      const qx = from[at + 3], qy = from[at + 4], qz = from[at + 5], qw = from[at + 6];
      const s = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
      Q[k] = qx * s; Q[k + 1] = qy * s; Q[k + 2] = qz * s; Q[k + 3] = qw * s;
      rot(b, com[i], com[i + 1], com[i + 2]);
      P[i] = from[at] + rv[0]; P[i + 1] = from[at + 1] + rv[1]; P[i + 2] = from[at + 2] + rv[2];
      const rx = P[i] - bike[0], ry = P[i + 1] - bike[1], rz = P[i + 2] - bike[2];
      V[i] = v[0] + w[1] * rz - w[2] * ry;
      V[i + 1] = v[1] + w[2] * rx - w[0] * rz;
      V[i + 2] = v[2] + w[0] * ry - w[1] * rx;
      if (riderV && b < BIKE_BODY) { V[i] += riderV[0]; V[i + 1] += riderV[1]; V[i + 2] += riderV[2]; }
      irot(b, w[0], w[1], w[2]);
      W[i] = rv[0]; W[i + 1] = rv[1]; W[i + 2] = rv[2];
    }
    omega[0] = init.omegaF; omega[1] = init.omegaR;
    spin[0] = init.spinF || 0; spin[1] = init.spinR || 0;
    for (let j = 0; j < NJ; j++) {
      const a = jA[j] * 4, b = jB[j] * 4, k = j * 4;
      const ax = -Q[a], ay = -Q[a + 1], az = -Q[a + 2], aw = Q[a + 3];
      const bx = Q[b], by = Q[b + 1], bz = Q[b + 2], bw = Q[b + 3];
      held[k] = aw * bx + ax * bw + ay * bz - az * by;
      held[k + 1] = aw * by - ax * bz + ay * bw + az * bx;
      held[k + 2] = aw * bz + ax * by - ay * bx + az * bw;
      held[k + 3] = aw * bw - ax * bx - ay * by - az * bz;
    }
    slackLimit.fill(0);
    measuring = true;
    for (let j = 0; j < NJ; j++) solveJoint(j);
    measuring = false;
    time = 0; still = 0; resting = false;
    PR.set(P); QR.set(Q);
    touching.fill(0); onBike.fill(0); grounded.fill(0);
    lastHit.fill(-cfg.impactGap);
  }

  function write(riderOut, bikeOut) {
    for (let b = 0; b < NB; b++) {
      const i = b * 3, k = b * 4;
      const out = b < BIKE_BODY ? riderOut : bikeOut, at = b < BIKE_BODY ? b * 7 : 0;
      rot(b, com[i], com[i + 1], com[i + 2]);
      out[at] = P[i] - rv[0]; out[at + 1] = P[i + 1] - rv[1]; out[at + 2] = P[i + 2] - rv[2];
      out[at + 3] = Q[k]; out[at + 4] = Q[k + 1]; out[at + 5] = Q[k + 2]; out[at + 6] = Q[k + 3];
    }
    bikeOut[7] = steer; bikeOut[8] = spin[0]; bikeOut[9] = spin[1];
  }

  /* p and v are the centres of mass and their velocities (world), q the
     attitudes, w the angular velocities in each body's own frame. */
  function save() {
    return {
      p: P.slice(), q: Q.slice(), v: V.slice(), w: W.slice(),
      steer, spin: spin.slice(), omega: omega.slice(),
      time, still, resting, pr: PR.slice(), qr: QR.slice(),
      slackGap: slackGap.slice(), slackAxis: slackAxis.slice(),
      slackLimit: slackLimit.slice(), slackTwist: slackTwist.slice(),
      held: held.slice(), touching: touching.slice(), onBike: onBike.slice(), lastHit: lastHit.slice(),
      hintRider: hintRider.s, hintBike: hintBike.s,
    };
  }

  function load(state) {
    P.set(state.p); Q.set(state.q); V.set(state.v); W.set(state.w);
    shapeBike(state.steer);
    spin.set(state.spin); omega.set(state.omega);
    time = state.time; still = state.still; resting = state.resting;
    PR.set(state.pr); QR.set(state.qr);
    slackGap.set(state.slackGap); slackAxis.set(state.slackAxis);
    slackLimit.set(state.slackLimit); slackTwist.set(state.slackTwist);
    held.set(state.held); touching.set(state.touching); onBike.set(state.onBike); lastHit.set(state.lastHit);
    hintRider.s = state.hintRider; hintBike.s = state.hintBike;
  }

  return {
    start,
    step,
    write,
    get resting() { return resting; },
    on(event, fn) { if (event === 'impact') listeners.push(fn); },
    save,
    load,
    /* What the bodies are, for tests and debug drawing: per body (the bike
       last) mass, inertia about the segment's axes and centre of mass in the
       segment's frame; per collision sphere its body, centre relative to that
       centre of mass, and radius. Live arrays; do not write to them. */
    model: { mass, inertia, com, colBody, colLocal: colL, colRadius: colR, colCount },
  };
}
