/* The bike: a rigid frame on two tyre springs, carrying a rider who is a
   75 kg point on three springs (legs and arms). Everything the player feels
   comes from forces at the two contact patches. Lean is reached by steering
   the tyres out from under the bike, jumps happen because the ground falls
   away, a landing is hard because the legs run out of travel.

   One step, in order:
     1. the rider's reflexes turn the five control values into a bar angle,
        a hip position, a brake force per wheel and a crank torque;
     2. each wheel probes the ground on its lower arc and finds its contact;
     3. gravity, drag and the low-speed foot are applied to the velocities;
     4. leg springs, tyre springs and tyre friction are solved as impulses,
        each one implicit in its own velocity, twice round;
     5. positions follow the new velocities (semi-implicit Euler);
     6. launch, landing and crash rules read the result.

   World axes: +X east, +Y up, +Z south. Frame axes: +x left, +y up,
   +z forward. Every signed quantity is positive to the left. */
import { BIKE } from './config.js';
import { SURFACES } from './surfaces.js';
import { setAttitude } from './snapshot.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const toward = (x, target, step) => (x < target ? Math.min(x + step, target) : Math.max(x - step, target));
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/* The lean, from gravity-up, that a full steer input asks for at speed `v` on
   a surface of friction `mu` whose cross slope rises by `bank` radians away
   from the turn. steer × this is the lean the bike settles at, and
   v² / (g·tan(lean)) the radius it then rides. */
export function leanLimit(v, mu, bank, assist = 'assisted') {
  const grip = BIKE.lean.grip[assist] ?? BIKE.lean.grip.assisted;
  const cornering = Math.atan(v * v / (BIKE.lean.minRadius * BIKE.gravity));
  return Math.max(0, Math.min(bank + Math.atan(grip * mu), cornering));
}

/* Rows of the impulse solver: three rider springs along the frame axes, then
   normal, rolling and sideways directions of each tyre contact. */
const RIDER = 0, FRONT = 3, REAR = 6;
const NORMAL = 0, ALONG = 1, ACROSS = 2;

const newContact = () => ({
  active: false,
  // Deflection of the tyre, and how far the wheel is off the ground when it is not touching.
  depth: 0, gap: 0,
  // Contact point; when airborne, the point of the tyre nearest the ground. Hub.
  px: 0, py: 0, pz: 0, hx: 0, hy: 0, hz: 0,
  // Contact normal, rolling direction, and sideways direction (to the left).
  nx: 0, ny: 1, nz: 0,
  tx: 0, ty: 0, tz: 1,
  ux: 1, uy: 0, uz: 0,
  // Ground normal under the wheel, which also aims the next step's probes.
  gx: 0, gy: 1, gz: 0,
  // What the ground is under the wheel, its track coordinates, and where (x, z) it was asked.
  surface: 0, rough: 0, s: 0, d: 0, sx: 0, sz: 0,
  // This step's impulses: normal, rolling friction and brake, sideways stiction.
  jn: 0, jl: 0, js: 0, capL: 0, capS: 0,
  // Relaxed side force (N), normal force (N), its 30 ms average, sideways slip (m/s).
  fy: 0, load: 0, loadAvg: 0, slip: 0,
  // Force along the ground this step (N): sideways, and in all.
  side: 0, force: 0,
  // Speed of the contact patch along and across the wheel at the start of the step (m/s).
  vl: 0, vs: 0,
  // How far the wheel leans left of the contact normal (rad).
  camber: 0,
  saturated: false, locked: false,
  // Brake force asked of this wheel, wheel speed (rad/s) and turned angle (rad).
  brake: 0, omega: 0, spin: 0, skid: 0,
  contact: 0,
});

export function createBike(world, { assist = 'assisted', tune = null } = {}) {
  /* `tune` replaces single numbers of BIKE for one bike, section by section.
     The physics tests use it to switch losses off or leave a brake out. */
  const P = {};
  for (const key of Object.keys(BIKE)) {
    const value = BIKE[key];
    P[key] = tune && key in tune
      ? (typeof value === 'object' ? { ...value, ...tune[key] } : tune[key])
      : value;
  }

  const DT = P.dt, G = P.gravity;
  const geom = P.geom;
  const R = geom.wheelRadius;
  const REAR_Y = geom.rearAxle[0], REAR_Z = geom.rearAxle[1];
  const HEAD_Y = geom.headset[0], HEAD_Z = geom.headset[1];
  const COS_HEAD = Math.cos(geom.headAngle), SIN_HEAD = Math.sin(geom.headAngle);
  const FORK_Y = geom.forkAxle[0], FORK_Z = geom.forkAxle[1];
  const FRONT_Y = HEAD_Y + FORK_Y * COS_HEAD + FORK_Z * SIN_HEAD;
  const FRONT_Z = HEAD_Z - FORK_Y * SIN_HEAD + FORK_Z * COS_HEAD;
  const WHEELBASE = FRONT_Z - REAR_Z;

  const MB = P.mass.frame, MR = P.mass.rider, M = MB + MR;
  const COM_Y = P.mass.frameCom[0], COM_Z = P.mass.frameCom[1];
  const WHEEL_I = P.mass.wheelInertia;
  const RIDER_Y = P.rider.neutral[0], RIDER_Z = P.rider.neutral[1];
  const BODY = MR * G;
  // The leg spring's free length is above the riding position by the body's weight.
  const SAG = BODY / P.rider.up.k;
  const FRONT_SHARE = ((MB * COM_Z + MR * RIDER_Z) / M - REAR_Z) / WHEELBASE;
  const STATIC_F = M * G * FRONT_SHARE, STATIC_R = M * G * (1 - FRONT_SHARE);
  /* Height of the combined centre of mass, the roll inertia of bike and rider
     about it, and the length of the pendulum that falls over as fast as they
     do about the tyre line. */
  const COM_H = geom.bbHeight + (MB * COM_Y + MR * RIDER_Y) / M;
  const ROLL_I = P.mass.inertia[2] + MB * MR / M * (RIDER_Y - COM_Y) ** 2;
  const PENDULUM = (ROLL_I + M * COM_H * COM_H) / (M * COM_H);

  const TYRE = P.tyre, LEAN = P.lean, LOW = P.low, HOP = P.hop, AIR = P.air, CRASH = P.crash;
  const ARC_COS = new Float64Array(5), ARC_SIN = new Float64Array(5);
  for (let i = 0; i < 5; i++) {
    ARC_COS[i] = Math.cos((i - 2) * TYRE.arcStep);
    ARC_SIN[i] = Math.sin((i - 2) * TYRE.arcStep);
  }
  const LOW_STEER = Math.atan(WHEELBASE / LEAN.minRadius) / COS_HEAD;

  // Inverse mass and inverse inertia of the body being solved; the tumble swaps in the bare bike's.
  let iM = 1 / MB;
  let iIx = 1 / P.mass.inertia[0], iIy = 1 / P.mass.inertia[1], iIz = 1 / P.mass.inertia[2];

  const solids = world.solids || null;
  const hits = new Float32Array(8 * 5);
  const smp = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0, s: 0, d: 0, trail: 1, rough: 0 };
  const hintF = { s: 0 }, hintR = { s: 0 }, hintA = { s: 0 };
  const pen = new Float64Array(5), arcX = new Float64Array(5), arcY = new Float64Array(5), arcZ = new Float64Array(5);
  const row = new Float64Array(9 * 10);
  const listeners = new Map();

  let cF = newContact(), cR = newContact();

  const S = {
    epoch: 0, mode: 0, time: 0,
    // Frame: centre of mass, attitude, velocity, angular momentum (world).
    cx: 0, cy: 0, cz: 0, qx: 0, qy: 0, qz: 0, qw: 1,
    vx: 0, vy: 0, vz: 0, lx: 0, ly: 0, lz: 0,
    // Rider point.
    rx: 0, ry: 0, rz: 0, rvx: 0, rvy: 0, rvz: 0,
    // Where the rider is holding the hips, relative to neutral, and how fast that moves.
    restY: 0, restZ: 0, restYRate: 0,
    legX: 0, legY: 0, legZ: 0,
    steer: 0, leanRef: 0, leanRefRate: 0, leanRefAcc: 0, leanTrim: 0, sideways: 0, brake: 0,
    // Cross slope under the bike as last measured.
    bank: 0,
    crank: 0, cadence: 0, drive: 0,
    // Ground normal averaged over the last metre.
    nx: 0, ny: 1, nz: 0,
    airTime: 0, washTime: 0, noFront: 0, limp: 0,
    hopHold: 0, hopPhase: 0, hopTime: 0, hopStrength: 0, hopAir: 0, hopPress: 0, preload: 0,
    pumpSpeed: 0, pumpGravity: 0,
    // What the rider has changed about the bike's rotation this flight: rad/s now, rad so far.
    airPitch: 0, airRoll: 0, airYaw: 0, usedPitch: 0, usedRoll: 0, usedYaw: 0,
    // Landing forecast: probe in progress, then where and when, then the ground's pitch there.
    probe: 1, clear: 0, lift: 0, lip: 0, rearOn: 0, foundX: 0, foundZ: 0, foundTime: 0, found: 0, landTime: -1, landPitch: 0,
    dab: 0, riderLean: 0, gForce: 1, skidding: 0,
    pedalling: 0, braking: 0, speed: 0,
    s: 0, d: 0, sFront: 0,
    goodX: 0, goodZ: 0, goodHeading: 0,
    hintF: 0, hintR: 0,
    // Tumble: five rider particles now and one step ago, and the lengths holding them together.
    tp: new Float64Array(15), tq: new Float64Array(15), tl: new Float64Array(6),
    // The state at the instant of the last crash, in the shape ragdoll.start takes.
    crash: {
      bike: [0, 0, 0, 0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0],
      steer: 0, omegaF: 0, omegaR: 0, spinF: 0, spinR: 0, cause: '',
      riderOffset: [0, 0, 0], riderV: [0, 0, 0],
    },
  };

  // Frame axes in the world and angular velocity, refreshed at the top of each step.
  let Xx = 1, Xy = 0, Xz = 0, Yx = 0, Yy = 1, Yz = 0, Zx = 0, Zy = 0, Zz = 1;
  let wx = 0, wy = 0, wz = 0;

  function axes() {
    const { qx, qy, qz, qw } = S;
    Xx = 1 - 2 * (qy * qy + qz * qz); Xy = 2 * (qx * qy + qw * qz); Xz = 2 * (qx * qz - qw * qy);
    Yx = 2 * (qx * qy - qw * qz); Yy = 1 - 2 * (qx * qx + qz * qz); Yz = 2 * (qy * qz + qw * qx);
    Zx = 2 * (qx * qz + qw * qy); Zy = 2 * (qy * qz - qw * qx); Zz = 1 - 2 * (qx * qx + qy * qy);
  }

  /* The state carries angular momentum, not angular velocity: with no torque
     it then stays exactly constant however the bike turns, which a stored
     angular velocity would only do for a sphere. */
  function spinFromMomentum() {
    const a = (S.lx * Xx + S.ly * Xy + S.lz * Xz) * iIx;
    const b = (S.lx * Yx + S.ly * Yy + S.lz * Yz) * iIy;
    const c = (S.lx * Zx + S.ly * Zy + S.lz * Zz) * iIz;
    wx = Xx * a + Yx * b + Zx * c;
    wy = Xy * a + Yy * b + Zy * c;
    wz = Xz * a + Yz * b + Zz * c;
  }

  function momentumFromSpin() {
    const a = (wx * Xx + wy * Xy + wz * Xz) / iIx;
    const b = (wx * Yx + wy * Yy + wz * Yz) / iIy;
    const c = (wx * Zx + wy * Zy + wz * Zz) / iIz;
    S.lx = Xx * a + Yx * b + Zx * c;
    S.ly = Xy * a + Yy * b + Zy * c;
    S.lz = Xz * a + Yz * b + Zz * c;
  }

  /* A row is a direction at a point of the frame: the direction, the torque
     arm (point × direction), what a unit impulse there does to the spin, and
     the velocity it produces along itself. */
  function setRow(i, dx, dy, dz, rx, ry, rz, otherInverseMass) {
    const o = i * 10;
    const ax = ry * dz - rz * dy, ay = rz * dx - rx * dz, az = rx * dy - ry * dx;
    const a = (ax * Xx + ay * Xy + az * Xz) * iIx;
    const b = (ax * Yx + ay * Yy + az * Yz) * iIy;
    const c = (ax * Zx + ay * Zy + az * Zz) * iIz;
    const ix = Xx * a + Yx * b + Zx * c, iy = Xy * a + Yy * b + Zy * c, iz = Xz * a + Yz * b + Zz * c;
    row[o] = dx; row[o + 1] = dy; row[o + 2] = dz;
    row[o + 3] = ax; row[o + 4] = ay; row[o + 5] = az;
    row[o + 6] = ix; row[o + 7] = iy; row[o + 8] = iz;
    row[o + 9] = iM + ax * ix + ay * iy + az * iz + otherInverseMass;
  }

  function rowSpeed(i) {
    const o = i * 10;
    return S.vx * row[o] + S.vy * row[o + 1] + S.vz * row[o + 2]
      + wx * row[o + 3] + wy * row[o + 4] + wz * row[o + 5];
  }

  function rowPush(i, j) {
    const o = i * 10;
    const k = j * iM;
    S.vx += row[o] * k; S.vy += row[o + 1] * k; S.vz += row[o + 2] * k;
    wx += row[o + 6] * j; wy += row[o + 7] * j; wz += row[o + 8] * j;
  }

  /* The roll acceleration (rad/s²) with which the bike can still be lifted
     toward upright while it holds a lean of `tilt` against the ground. To
     lift it the tyre line has to be driven further into the corner, and the
     path that takes is tighter than the corner itself: this is what is left
     of the grip for that. */
  function rollLimit(tilt, mu) {
    const spare = LEAN.usable * mu * G - G * Math.tan(Math.min(Math.abs(tilt), 1.4));
    return Math.max(LEAN.stopMin, LEAN.stopShare * spare / PENDULUM);
  }

  function emit(event, payload) {
    const list = listeners.get(event);
    if (list) for (let i = 0; i < list.length; i++) list[i](payload);
  }

  /* Finds where a wheel meets the ground. Five points on the lower arc of the
     tyre are compared with the ground under them; the deepest decides the
     deflection and, through its direction to the hub, which way the ground
     pushes. A ledge is then met by the front of the tyre and pushes back and
     up, where a single probe under the hub would only ever push up. */
  function probe(c, hx, hy, hz, ax, ay, az, hint) {
    c.hx = hx; c.hy = hy; c.hz = hz;
    /* The arc is centred on the frame's own down, within the wheel's plane.
       The frame follows the ground closely enough for ±56° to cover it, and
       unlike a sampled normal its direction means something at an edge. */
    const along = Yx * ax + Yy * ay + Yz * az;
    let dx = along * ax - Yx, dy = along * ay - Yy, dz = along * az - Yz;
    let length = Math.hypot(dx, dy, dz) || 1;
    dx /= length; dy /= length; dz /= length;
    let fx = dy * az - dz * ay, fy = dz * ax - dx * az, fz = dx * ay - dy * ax;
    /* Pitched far over, as a bike straddling a ledge is, the ground is met
       nearer straight down than frame-down: past `arcFollow` the arc turns
       after gravity, so the edge under a wheel stays inside it, though never
       so far that frame-down leaves the arc. */
    const gx = ay * ax, gy = ay * ay - 1, gz = ay * az, gl = Math.hypot(gx, gy, gz);
    if (gl > 0.1) {
      const toward = Math.atan2((gx * fx + gy * fy + gz * fz) / gl, (gx * dx + gy * dy + gz * dz) / gl);
      const turn = Math.sign(toward) * clamp(Math.abs(toward) - TYRE.arcFollow, 0, 2 * TYRE.arcStep);
      if (turn !== 0) {
        const ct = Math.cos(turn), st = Math.sin(turn);
        const ndx = ct * dx + st * fx, ndy = ct * dy + st * fy, ndz = ct * dz + st * fz;
        fx = ct * fx - st * dx; fy = ct * fy - st * dy; fz = ct * fz - st * dz;
        dx = ndx; dy = ndy; dz = ndz;
      }
    }

    const bx = hx + R * dx, by = hy + R * dy, bz = hz + R * dz;
    world.sample(bx, bz, hint, smp);
    c.gx = smp.nx; c.gy = smp.ny; c.gz = smp.nz;
    c.surface = smp.surface; c.rough = smp.rough; c.s = smp.s; c.d = smp.d; c.sx = bx; c.sz = bz;
    // Heights first, as how far each point is below the ground.
    arcX[2] = bx; arcY[2] = smp.y; arcZ[2] = bz;
    pen[2] = smp.y - by;
    let best = 2;
    for (let i = 0; i < 5; i++) {
      if (i === 2) continue;
      const x = hx + R * (ARC_COS[i] * dx + ARC_SIN[i] * fx);
      const z = hz + R * (ARC_COS[i] * dz + ARC_SIN[i] * fz);
      const y = world.height(x, z, hint);
      arcX[i] = x; arcY[i] = y; arcZ[i] = z;
      pen[i] = y - (hy + R * (ARC_COS[i] * dy + ARC_SIN[i] * fy));
      if (pen[i] > pen[best]) best = i;
    }
    /* A height difference is measured straight down; the tyre is squeezed
       along the normal. The sampled normal is a difference over 12 cm either
       side, and within that of an edge it leans toward the drop, so a tyre
       still on the ramp would read itself as barely touching and let go
       early. Along the wheel the slope is taken instead between the deepest
       point and its deeper neighbour, which are on the same side of an edge
       whenever the tyre is; across it the sample is kept. */
    const near = best === 0 ? 1 : best === 4 ? 3 : pen[best - 1] > pen[best + 1] ? best - 1 : best + 1;
    let ux = arcX[near] - arcX[best], uz = arcZ[near] - arcZ[best];
    const run = Math.hypot(ux, uz);
    let perp = smp.ny;
    if (run > 1e-6) {
      ux /= run; uz /= run;
      const gx = -smp.nx / smp.ny, gz = -smp.nz / smp.ny;
      const sampled = gx * ux + gz * uz;
      const slope = (arcY[near] - arcY[best]) / run;
      perp = 1 / Math.sqrt(1 + gx * gx + gz * gz - sampled * sampled + slope * slope);
    }
    perp = Math.max(perp, 0.5);
    for (let i = 0; i < 5; i++) pen[i] *= perp;

    let depth = pen[best];
    let angle = (best - 2) * TYRE.arcStep;
    if (best > 0 && best < 4) {
      /* The true deepest point lies between this probe and its deeper
         neighbour. Where on a circle meeting a plane would put it is found
         from those two alone: a parabola through all three would also take
         in the far neighbour, and past an edge, where that one hangs over a
         drop, it invents a dent that gets deeper the further the drop
         falls, and a spring pushing out of it makes energy. */
      const side = pen[best - 1] > pen[best + 1] ? -1 : 1;
      const half = 0.5 * TYRE.arcStep;
      // Seen from the ground, a wheel leaned against it is a circle only this deep.
      const across = smp.nx * ax + smp.ny * ay + smp.nz * az;
      const reach = R * Math.sqrt(Math.max(1 - across * across, 0.1));
      const along = clamp((depth - pen[best + side]) / (2 * reach * Math.sin(half)), 0, 1);
      const off = clamp(half - Math.asin(along), 0, half);
      depth += reach * (1 - Math.cos(off));
      angle += side * off;
    }
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const ex = ca * dx + sa * fx, ey = ca * dy + sa * fy, ez = ca * dz + sa * fz;
    c.px = hx + (R - Math.max(depth, 0)) * ex;
    c.py = hy + (R - Math.max(depth, 0)) * ey;
    c.pz = hz + (R - Math.max(depth, 0)) * ez;
    c.depth = Math.max(depth, 0);
    c.gap = Math.max(-depth, 0);
    c.active = depth > 0;
    if (!c.active) return;

    /* The normal: toward the hub within the wheel plane, and as far out of
       that plane as the ground itself leans. On smooth ground this is the
       ground normal; at an edge, where a sampled normal means little, it is
       the direction from the edge to the hub. */
    const lean = clamp(smp.nx * ax + smp.ny * ay + smp.nz * az, -0.95, 0.95);
    const inPlane = Math.sqrt(1 - lean * lean);
    c.nx = lean * ax - inPlane * ex; c.ny = lean * ay - inPlane * ey; c.nz = lean * az - inPlane * ez;
    let tx = ay * c.nz - az * c.ny, ty = az * c.nx - ax * c.nz, tz = ax * c.ny - ay * c.nx;
    length = Math.hypot(tx, ty, tz);
    tx /= length; ty /= length; tz /= length;
    c.tx = tx; c.ty = ty; c.tz = tz;
    c.ux = c.ny * tz - c.nz * ty; c.uy = c.nz * tx - c.nx * tz; c.uz = c.nx * ty - c.ny * tx;
  }

  /* One implicit step of the tyre spring and damper, as an impulse. The
     velocity it uses is the one after the impulse, so the spring cannot
     overshoot however stiff it is against the light frame. */
  function solveNormal(c, base) {
    if (!c.active) return;
    const r = base + NORMAL;
    const vn = rowSpeed(r);
    const k = c.depth < TYRE.rim ? TYRE.k : 0;
    const gain = DT * (TYRE.c + DT * k);
    const spring = TYRE.k * Math.min(c.depth, TYRE.rim);
    const inverse = row[r * 10 + 9];
    let jn = clamp(c.jn + (DT * spring - gain * vn - c.jn) / (1 + gain * inverse), 0, TYRE.maxLoad * DT);
    /* Rim on the ground: nothing is left to compress, so the wheel goes no
       further down than `project` by the end of the step. */
    const allowed = Math.min(0, (c.depth - TYRE.project) / DT);
    jn = Math.max(jn, c.jn + (allowed - vn) / inverse);
    rowPush(r, jn - c.jn);
    c.jn = jn;
  }

  /* Tyre forces in the ground plane. Sideways force follows slip angle and
     camber and builds up over a relaxation length; rolling resistance and
     brake are friction that can stop the contact patch but not reverse it.
     Called once per step, between the two solver passes. */
  function tyreForces(c, base, drive, assisted, low) {
    c.locked = false;
    c.saturated = false;
    c.capL = 0;
    c.capS = 0;
    if (!c.active) {
      c.fy = 0;
      c.slip = 0;
      return 0;
    }
    const surface = SURFACES[c.surface];
    const mu = surface.mu;
    const n = c.jn / DT;
    const vl = c.vl, vs = c.vs;
    const vc = Math.hypot(vl, vs);
    c.slip = vs;

    // Longitudinal: what the brake and the chain ask for, against what the tyre can give.
    const limit = assisted
      ? Math.min(P.brake.along * mu * n, Math.sqrt(Math.max(0, (P.brake.circle * mu * n) ** 2 - c.fy * c.fy)))
      : mu * n;
    let brake = c.brake, push = drive;
    if (brake > limit) {
      if (assisted) brake = limit;
      else c.locked = vc > 0.5;
    }
    if (push > limit) push = assisted ? limit : surface.muSlide * n;

    let side;
    let sideLimit;
    if (c.locked) {
      // A locked wheel is a block of rubber: friction opposes whichever way it slides.
      const slide = surface.muSlide * n;
      brake = slide * Math.abs(vl) / vc;
      side = -slide * vs / vc;
      sideLimit = slide;
      c.fy = side;
      c.saturated = true;
    } else {
      const alpha = Math.atan2(vs, Math.abs(vl) + 0.5);
      const x = Math.abs(alpha) * surface.ca / mu;
      const grip = mu + (surface.muSlide - mu) * smoothstep(TYRE.slide[0], TYRE.slide[1], x);
      side = -grip * n * Math.tanh(surface.ca * alpha / mu) + TYRE.camber * n * c.camber;
      /* What the tyre is transmitting along the ground, not what was asked
         of it: a brake held on a bike standing still asks for far more than
         it takes to hold it, and the difference is still there for grip. */
      const used = Math.abs(push - Math.min(brake, Math.abs(c.jl) / DT));
      sideLimit = Math.sqrt(Math.max(0, (grip * n) ** 2 - used * used));
      if (Math.abs(side) >= sideLimit) {
        side = clamp(side, -sideLimit, sideLimit);
        c.saturated = true;
      }
      /* The carcass has to roll about 12 cm before a new slip angle is a new
         force. Below 2 m/s the bike would never get there, and a stopped
         bike would have no side grip at all, so the rate has a floor. */
      c.fy += (1 - Math.exp(-Math.max(vc, 2) * DT / TYRE.relaxation)) * (side - c.fy);
      c.fy = clamp(c.fy, -sideLimit, sideLimit);
    }

    /* With a foot down the tyres simply do not slide sideways (up to their
       grip): a slip-angle law has nothing to say at walking pace, and its
       creep would let a parked bike drift down a camber. */
    rowPush(base + ACROSS, (1 - low) * c.fy * DT);
    c.capS = low * sideLimit * DT;
    if (push > 0) rowPush(base + ALONG, push * DT);
    // A sliding tyre is not also rolling: its resistance is the slide.
    c.capL = (c.locked ? brake : Math.min(brake + surface.crr * (1 + c.rough) * n, mu * n)) * DT;
    return push;
  }

  function solveFriction(c, base) {
    if (!c.active) return;
    let r = base + ALONG;
    let j = clamp(c.jl - rowSpeed(r) / row[r * 10 + 9], -c.capL, c.capL);
    rowPush(r, j - c.jl);
    c.jl = j;
    if (c.capS > 0 || c.js !== 0) {
      r = base + ACROSS;
      j = clamp(c.js - rowSpeed(r) / row[r * 10 + 9], -c.capS, c.capS);
      rowPush(r, j - c.js);
      c.js = j;
    }
  }

  /* One implicit step of a leg spring along frame axis `i`, pushing the rider
     one way and the frame the other at the rider's position. `offset` is how
     far the rider is from where the spring wants them, `drift` how fast that
     target is itself moving. */
  function solveLeg(i, k, c, offset, drift, acc, lo, hi) {
    const o = i * 10;
    const u = S.rvx * row[o] + S.rvy * row[o + 1] + S.rvz * row[o + 2] - rowSpeed(i) - drift;
    const gain = DT * (c + DT * k);
    const j = clamp(acc + (-DT * k * offset - gain * u - acc) / (1 + gain * row[o + 9]), lo, hi);
    pushLeg(i, j - acc);
    return j;
  }

  function pushLeg(i, j) {
    const o = i * 10;
    S.rvx += row[o] * j / MR; S.rvy += row[o + 1] * j / MR; S.rvz += row[o + 2] * j / MR;
    rowPush(i, -j);
  }

  /* Puts the bike down at a point of the ground with both tyres carrying
     their static load, upright against gravity and rolling at `speed`. */
  function place(x, z, heading, speed) {
    const sh = Math.sin(heading), ch = Math.cos(heading);
    hintF.s = hintR.s = hintA.s = 0;
    /* A bike put down at a standstill is being held on its brakes, so the
       slope moves weight onto the front tyre and into the rider's arms; one
       put down rolling is not, and carries the flat split. Starting from the
       loads it will settle at keeps a held bike from rocking into motion. */
    const held = speed === 0;
    let pitch = 0, loadF = STATIC_F, loadR = STATIC_R;
    let rearY = 0, frontY = 0, rearSurfaceY = 0, frontSurfaceY = 0;
    /* How far an upright wheel reaches toward the ground, as a share of its
       radius: on a camber it cannot reach along the normal, only along the
       normal's part in its own plane. */
    /* The hub goes as low as its wheel can without passing into the ground
       anywhere round its lower half, less what the tyre gives under its
       load. Near an edge the ground under the hub says little: the sampled
       normal leans over the drop, and the ground ahead or behind can reach
       higher. On a camber an upright wheel meets the ground on its centre
       line, so the line along the heading is the only one that counts. */
    const need = new Float64Array(17);
    const clear = (ax, az, ny, load) => {
      let best = 0;
      for (let j = 0; j < 17; j++) {
        const angle = (j - 8) * Math.PI / 16, u = R * Math.sin(angle);
        need[j] = world.height(ax + sh * u, az + ch * u, hintA) + R * Math.cos(angle);
        if (need[j] > need[best]) best = j;
      }
      let top = need[best];
      // Between the points, where the circle meets a smooth slope.
      if (best > 0 && best < 16) {
        const a = need[best - 1], b = need[best + 1], curve = a - 2 * top + b;
        if (curve < 0) top -= 0.125 * (a - b) * (a - b) / curve;
      }
      return top - load / (TYRE.k * Math.max(ny, 0.5));
    };
    const keep = (c) => { c.gx = smp.nx; c.gy = smp.ny; c.gz = smp.nz; c.s = smp.s; c.d = smp.d; };
    /* Each pitch moves the axles over different ground. On a smooth slope
       this settles at once; straddling an edge it can swing, so from the
       fourth try on it is only allowed half of each change. */
    for (let i = 0; i < 16; i++) {
      const run = Math.cos(pitch), rise = Math.sin(pitch);
      const transfer = held ? -M * G * rise * COM_H / WHEELBASE : 0;
      loadF = STATIC_F * run + transfer; loadR = STATIC_R * run - transfer;
      const rx = x + sh * REAR_Z * run, rz = z + ch * REAR_Z * run;
      world.sample(rx, rz, i ? hintR : null, smp);
      if (!i) hintR.s = hintF.s = hintA.s = smp.s;
      rearSurfaceY = smp.y;
      keep(cR); cR.sx = rx; cR.sz = rz;
      rearY = clear(rx, rz, smp.ny, loadR);
      const fx = x + sh * FRONT_Z * run, fz = z + ch * FRONT_Z * run;
      world.sample(fx, fz, hintF, smp);
      frontSurfaceY = smp.y;
      keep(cF); cF.sx = fx; cF.sz = fz;
      frontY = clear(fx, fz, smp.ny, loadF);
      const next = Math.atan2(frontY - rearY, WHEELBASE * run);
      if (Math.abs(next - pitch) < 1e-6) break;
      pitch += (next - pitch) * (i < 3 ? 1 : 0.5);
    }
    // Heading, then pitch: no lean against gravity.
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    Xx = ch; Xy = 0; Xz = -sh;
    Zx = sh * cp; Zy = sp; Zz = ch * cp;
    Yx = Zy * Xz - Zz * Xy; Yy = Zz * Xx - Zx * Xz; Yz = Zx * Xy - Zy * Xx;
    const half = heading / 2, tilt = -pitch / 2;
    // q = yaw(heading about +Y) · pitch(−pitch about +X).
    S.qx = Math.cos(half) * Math.sin(tilt); S.qy = Math.sin(half) * Math.cos(tilt);
    S.qz = -Math.sin(half) * Math.sin(tilt); S.qw = Math.cos(half) * Math.cos(tilt);
    const rearX = x + sh * REAR_Z * cp, rearZ = z + ch * REAR_Z * cp;
    const oy = COM_Y - REAR_Y, oz = COM_Z - REAR_Z;
    S.cx = rearX + Yx * oy + Zx * oz; S.cy = rearY + Yy * oy + Zy * oz; S.cz = rearZ + Yz * oy + Zz * oz;
    const ry = RIDER_Y - COM_Y, rz = RIDER_Z - COM_Z;
    /* The legs take the rider's weight as it falls on this slope, not on the
       flat: placed for the flat, the rider would settle down the hill onto
       the springs and a bike held on its brakes would start out moving. */
    const sag = SAG * (1 - Yy), lean = held ? -MR * G * Zy / P.rider.fore.k : 0;
    S.rx = S.cx + Yx * (ry + sag) + Zx * (rz + lean);
    S.ry = S.cy + Yy * (ry + sag) + Zy * (rz + lean);
    S.rz = S.cz + Yz * (ry + sag) + Zz * (rz + lean);
    S.vx = S.rvx = Zx * speed; S.vy = S.rvy = Zy * speed; S.vz = S.rvz = Zz * speed;
    S.lx = S.ly = S.lz = 0;

    const keepF = cF, keepR = cR;
    cF = newContact(); cR = newContact();
    for (const key of ['gx', 'gy', 'gz', 's', 'd', 'sx', 'sz']) {
      cF[key] = keepF[key]; cR[key] = keepR[key];
    }
    cF.omega = cR.omega = speed / R;
    cF.load = cF.loadAvg = loadF; cR.load = cR.loadAvg = loadR;
    cF.jn = loadF * DT; cR.jn = loadR * DT;
    // Where the tyres touch, for the brake's lever arms on the first step.
    const frontX = x + sh * FRONT_Z * cp, frontZ = z + ch * FRONT_Z * cp;
    cR.px = rearX; cR.py = rearSurfaceY; cR.pz = rearZ;
    cF.px = frontX; cF.py = frontSurfaceY; cF.pz = frontZ;
    cF.contact = cR.contact = 1;
    cF.active = cR.active = true;
    let nx = cF.gx + cR.gx, ny = cF.gy + cR.gy, nz = cF.gz + cR.gz;
    const length = Math.hypot(nx, ny, nz);
    S.nx = nx / length; S.ny = ny / length; S.nz = nz / length;
    S.bank = Math.atan2(S.nx * ch - S.nz * sh, S.ny);

    S.mode = 0;
    S.restY = S.restZ = S.restYRate = 0;
    S.legX = 0; S.legY = BODY * Yy * DT; S.legZ = held ? MR * G * Zy * DT : 0;
    S.steer = S.leanRef = S.leanRefRate = S.leanRefAcc = S.leanTrim = S.sideways = S.brake = 0;
    S.cadence = S.drive = 0;
    S.airTime = S.washTime = S.noFront = S.limp = 0;
    S.hopHold = S.hopPhase = S.hopTime = S.hopStrength = S.hopAir = S.hopPress = S.preload = 0;
    S.airPitch = S.airRoll = S.airYaw = S.usedPitch = S.usedRoll = S.usedYaw = 0;
    S.probe = 1; S.found = 0; S.landTime = -1; S.clear = S.lift = S.lip = S.rearOn = 0;
    S.dab = 0; S.riderLean = 0; S.gForce = 1; S.skidding = 0;
    S.pedalling = S.braking = 0; S.speed = speed;
    S.goodX = x; S.goodZ = z; S.goodHeading = heading;
    iM = 1 / MB;
    iIx = 1 / P.mass.inertia[0]; iIy = 1 / P.mass.inertia[1]; iIz = 1 / P.mass.inertia[2];
    locate();
  }

  /* Track coordinates of the bottom bracket and the front axle as they are
     at the end of the step. Over a wheelbase the track's (s, d) is the
     ground's (z, x) turned by one angle, and the two wheels' own ground
     samples give that angle, so no further lookups are needed. */
  function locate() {
    const ax = cF.sx - cR.sx, az = cF.sz - cR.sz;
    const turn = Math.atan2(ax, az) - Math.atan2(cF.d - cR.d, cF.s - cR.s);
    const ct = Math.cos(turn), st = Math.sin(turn);
    const { qx, qy, qz, qw } = S;
    const yx = 2 * (qx * qy - qw * qz), yz = 2 * (qy * qz + qw * qx);
    const zx = 2 * (qx * qz + qw * qy), zz = 1 - 2 * (qx * qx + qy * qy);
    const bx = S.cx - yx * COM_Y - zx * COM_Z - cR.sx, bz = S.cz - yz * COM_Y - zz * COM_Z - cR.sz;
    S.s = cR.s + bz * ct + bx * st;
    S.d = cR.d + bx * ct - bz * st;
    const fx = bx + yx * FRONT_Y + zx * FRONT_Z, fz = bz + yz * FRONT_Y + zz * FRONT_Z;
    S.sFront = cR.s + fz * ct + fx * st;
  }

  /* The ride ends here and ragdoll.js takes over (DESIGN §3.7). Everything it
     needs is kept from this instant, and the 'crash' listeners run before
     anything changes, so a snapshot taken inside one is the last riding
     frame: that is the pose rig.solvePose turns into the ragdoll's start. */
  function crash(cause) {
    if (S.mode === 2) return;
    axes();
    spinFromMomentum();
    const C = S.crash;
    const bx = -Yx * COM_Y - Zx * COM_Z, by = -Yy * COM_Y - Zy * COM_Z, bz = -Yz * COM_Y - Zz * COM_Z;
    C.bike[0] = S.cx + bx; C.bike[1] = S.cy + by; C.bike[2] = S.cz + bz;
    C.bike[3] = S.qx; C.bike[4] = S.qy; C.bike[5] = S.qz; C.bike[6] = S.qw;
    C.v[0] = S.vx + wy * bz - wz * by; C.v[1] = S.vy + wz * bx - wx * bz; C.v[2] = S.vz + wx * by - wy * bx;
    C.w[0] = wx; C.w[1] = wy; C.w[2] = wz;
    const px = S.rx - S.cx, py = S.ry - S.cy, pz = S.rz - S.cz;
    C.riderOffset[0] = px * Xx + py * Xy + pz * Xz;
    C.riderOffset[1] = px * Yx + py * Yy + pz * Yz + COM_Y - RIDER_Y;
    C.riderOffset[2] = px * Zx + py * Zy + pz * Zz + COM_Z - RIDER_Z;
    // The rider is not bolted to the frame: what the legs were still absorbing goes with them.
    C.riderV[0] = S.rvx - S.vx - (wy * pz - wz * py);
    C.riderV[1] = S.rvy - S.vy - (wz * px - wx * pz);
    C.riderV[2] = S.rvz - S.vz - (wx * py - wy * px);
    C.steer = S.steer; C.omegaF = cF.omega; C.omegaR = cR.omega; C.spinF = cF.spin; C.spinR = cR.spin;
    C.cause = cause;
    emit('crash', { cause, speed: S.speed });
    S.mode = 2;
    startTumble();
  }

  function step(control) {
    S.time += DT;
    if (S.mode === 2) {
      tumbleStep();
      return;
    }
    const assisted = assist === 'assisted';
    const steerIn = clamp(+control.steer || 0, -1, 1);
    const pedalIn = clamp(+control.pedal || 0, 0, 1);
    const brakeIn = clamp(+control.brake || 0, 0, 1);
    const shiftIn = clamp(+control.shift || 0, -1, 1);
    const hopIn = !!control.hop;

    axes();
    spinFromMomentum();

    const touching = cF.active || cR.active;
    let sx = (MB * S.vx + MR * S.rvx) / M, sy = (MB * S.vy + MR * S.rvy) / M, sz = (MB * S.vz + MR * S.rvz) / M;
    let speed = Math.hypot(sx, sy, sz);
    const vCtl = Math.max(speed, LOW.minSpeed);
    const low = touching ? 1 - smoothstep(LOW.dab, LOW.ride, speed) : 0;

    // Heading and the horizontal direction to its left; lean and bank are measured about these.
    const flat = Math.hypot(Zx, Zz) || 1;
    const hx = Zx / flat, hz = Zz / flat;
    const lean = Math.atan2(-Xy, Yy);
    const leanRate = -(wx * Zx + wy * Zy + wz * Zz);
    const bank = Math.atan2(S.nx * hz - S.nz * hx, S.ny);
    const slope = (S.nx * hx + S.nz * hz) / S.ny;

    /* ---- 1. Reflexes ---- */

    /* Steering. The input sets a lean. The bike is an inverted pendulum
       standing on its tyre line, and the only way to tilt it is to move that
       line sideways from under it: the bars are turned to whatever angle
       curves the path so that the bike falls, or is caught, into the lean
       asked for. Turning in therefore starts with a flick the other way,
       which nobody asked for by name. */
    const muFront = SURFACES[cF.surface].mu;
    /* Sinking for a hop and pushing out of it take weight off the tyres and
       put it back; Assisted asks for less lean meanwhile, so the corner is
       not left resting on grip the hop is about to take away. */
    const hopping = assisted && (hopIn || S.hopPhase === 1 || S.hopPhase === 2);
    const grip = Math.atan(LEAN.grip[assist] * (hopping ? HOP.leanShare : 1) * muFront);
    const cornering = Math.atan(speed * speed / (LEAN.minRadius * G));
    const target = (b) => clamp(steerIn >= 0
      ? steerIn * Math.max(0, Math.min(b + grip, cornering))
      : steerIn * Math.max(0, Math.min(grip - b, cornering)),
    // On a bank steeper than the tyres hold, upright is not on offer.
    b - grip, b + grip);
    const want = target(bank); S.dbgWant = want;
    let refAcc = 0;
    if (touching) {
      /* What the input asks for is a lean against the ground as much as
         against gravity, and the ground's cross slope changes under a bike
         that turns across a hillside or climbs a berm wall. That part of
         the target moves with it at once: left to the rate limits below, a
         lean held into a turn onto an off-camber would be too much for the
         ground before it could be taken back. */
      S.leanRef += want - target(S.bank);
      /* The target moves toward the input no faster than a lean can be
         stopped again. Stopping takes side force on top of what the corner
         already uses, so a target near the grip limit is approached gently. */
      const rateMax = LEAN.rate[0] + (LEAN.rate[1] - LEAN.rate[0]) * clamp((speed - 8) / 12, 0, 1);
      const tilt = S.leanRef - bank;
      const deeper = Math.abs(want - bank) > Math.abs(tilt);
      const error = want - S.leanRef;
      const size = Math.abs(error);
      const upright = LEAN.startShare * muFront * G / PENDULUM;
      const stop = deeper ? rollLimit(want - bank, muFront) : upright;
      /* A lean is started no harder than it can be stopped: near the limit
         of grip, where stopping is slow, a quick start would only have to be
         caught again. */
      const free = Math.min(upright, LEAN.startRatio * stop);
      const rate = Math.sign(error) * Math.min(rateMax, LEAN.follow * size, Math.sqrt(2 * stop * size));
      const change = rate - S.leanRefRate;
      // Pushing the bike up out of its lean is the direction that costs grip; falling further in is free.
      const most = change * tilt < 0 ? rollLimit(tilt, muFront) : free;
      S.leanRefAcc = clamp(change * LEAN.settle, -most, most);
      refAcc = S.leanRefAcc;
      S.leanRefRate += refAcc * DT;
      S.leanRef += S.leanRefRate * DT;
      /* A target the bike is not following waits for it. Left to run on, it
         would ask for more and more correction from a bike that is already
         giving all it has. */
      const held = clamp(S.leanRef, lean - LEAN.leash, lean + LEAN.leash);
      if (held !== S.leanRef) {
        S.leanRef = held;
        S.leanRefRate = S.leanRefAcc = 0;
        refAcc = 0;
      }
    } else {
      // In the air there is nothing to steer against; the target waits where the bike is.
      S.leanRef = lean;
      S.leanRefRate = S.leanRefAcc = 0;
      S.leanTrim = 0;
    }
    S.bank = bank;
    if (cF.active) {
      const error = lean - S.leanRef;
      // What the model below gets wrong shows up as a lean that settles off target; the trim takes it out.
      if (low === 0) S.leanTrim = clamp(S.leanTrim + LEAN.ki * error * DT, -LEAN.trimMax, LEAN.trimMax);
      else S.leanTrim *= 1 - low;
      const fall = refAcc - LEAN.kp * error - LEAN.kd * (leanRate - S.leanRefRate) - S.leanTrim;
      const sideways = (G * Math.sin(lean) - PENDULUM * fall) / Math.max(Math.cos(lean), 0.3);
      const turn = WHEELBASE * Math.cos(bank) / (vCtl * vCtl);
      /* No further than a corner at the limit of grip needs, with a margin
         for the slip the tyres run at. Near the limit a tyre needs a degree
         or so more slip for its last tenth of force, which at 20 m/s is as
         much again as the whole corner takes, so part of the margin is an
         angle and not a share. */
      const slack = LEAN.steerSlack * muFront / SURFACES[cF.surface].ca;
      const limitL = Math.min(LEAN.steerMax, LEAN.steerMargin * Math.atan(turn * G * Math.tan(clamp(bank + grip, 0.05, 1.4))) + slack);
      const limitR = Math.min(LEAN.steerMax, LEAN.steerMargin * Math.atan(turn * G * Math.tan(clamp(grip - bank, 0.05, 1.4))) + slack);
      const tilt = lean - bank;
      const toBars = Math.cos(clamp(tilt, -1.2, 1.2)) / COS_HEAD;
      const onGround = clamp(Math.atan(turn * sideways), -limitR, limitL);
      S.sideways = Math.tan(onGround) / turn;
      // A leaned wheel turns further across the ground than the bars were turned, a raked one less.
      let bars = onGround * toBars;
      if (assisted) {
        /* Past its peak a front tyre gives less the further it is turned,
           and turning further is what the lean asks for as it runs away: a
           rider feels the front go and eases the bars back to where it
           grips best. */
        const surface = SURFACES[cF.surface];
        const alpha = Math.atan2(cF.slip, Math.abs(cF.vl) + 0.5);
        const over = Math.abs(alpha) - TYRE.slide[0] * surface.mu / surface.ca;
        if (over > 0 && bars * alpha < 0) bars += Math.sign(alpha) * Math.min(over * toBars, Math.abs(bars));
      }
      bars += (steerIn * LOW_STEER - bars) * low;
      S.steer = toward(S.steer, clamp(bars, -LEAN.steerMax, LEAN.steerMax), LEAN.steerRate * DT);
    } else if (!touching) {
      /* In the air the hands keep the bars where the lean will need them:
         a bike that comes down leaned has to be turning at once, or it
         falls into the lean before the front tyre has any load to steer it
         back with. */
      const tilt = clamp(lean - bank, -1.2, 1.2);
      const turn = Math.atan(WHEELBASE * G * Math.tan(tilt) / (vCtl * vCtl));
      const bars = clamp(turn * Math.cos(tilt) / COS_HEAD, -LEAN.steerMax, LEAN.steerMax);
      S.steer = toward(S.steer, bars, LEAN.steerRate * DT);
    } else if (speed > 1) {
      /* Front wheel off the ground, rear rolling. The fork trails its
         axle, so a free front wheel swings to where it is going the moment
         it touches, and a rider lets it: the bars follow the front hub's
         path over the ground, and the wheel comes down rolling instead of
         skidding. */
      const ox = FRONT_Z - COM_Z, oy = FRONT_Y - COM_Y;
      const rx = Yx * oy + Zx * ox, ry = Yy * oy + Zy * ox, rz = Yz * oy + Zz * ox;
      const vx = S.vx + wy * rz - wz * ry, vy = S.vy + wz * rx - wx * rz, vz = S.vz + wx * ry - wy * rx;
      const ux = S.nx, uy = S.ny, uz = S.nz;
      // Forward and left in the ground plane.
      const along = Zx * ux + Zy * uy + Zz * uz;
      let fx = Zx - along * ux, fy = Zy - along * uy, fz = Zz - along * uz;
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      const lx = uy * fz - uz * fy, ly = uz * fx - ux * fz, lz = ux * fy - uy * fx;
      const forward = vx * fx + vy * fy + vz * fz;
      if (forward > 1) {
        const path = Math.atan(clamp((vx * lx + vy * ly + vz * lz) / forward, -1, 1));
        const toBars = Math.cos(clamp(lean - bank, -1.2, 1.2)) / COS_HEAD;
        S.steer = toward(S.steer, clamp(path * toBars, -LEAN.steerMax, LEAN.steerMax), 2 * LEAN.steerRate * DT);
      }
    }

    /* Legs. Holding hop sinks the hips; letting go drives them up as hard as
       legs can, which on flat ground is a bunny hop and on the back of a
       roller is a pump. */
    let restTarget = 0, restRate = HOP.crouchRate;
    let pushCap = Infinity;
    if (S.hopPhase === 0 || S.hopPhase === 3) {
      // A wheel going light for a moment does not let go of the button.
      if (hopIn && (touching || S.hopHold > 0)) {
        S.hopHold += DT;
        S.hopPhase = 0;
      } else if (S.hopHold > 0) {
        /* A tap is a pump: the legs press the bike into the ground, no
           harder than the ground pushes back on the far side of a roller.
           Anything longer is a hop: as hard and as fast as legs go. */
        S.hopPress = S.hopHold < HOP.tap ? 1 : 0;
        S.hopStrength = S.hopPress ? 1 : clamp(S.hopHold / HOP.full, 0.25, 1);
        S.hopHold = 0;
        if (touching) {
          S.hopPhase = 1;
          S.hopTime = 0;
          S.hopAir = 0;
          S.pumpSpeed = speed;
          S.pumpGravity = 0;
          if (!S.hopPress) emit('hop', {});
        }
      }
    }
    S.preload = clamp(S.hopHold / HOP.full, 0, 1);
    const hipY = (S.rx - S.cx) * Yx + (S.ry - S.cy) * Yy + (S.rz - S.cz) * Yz + COM_Y - RIDER_Y;
    if (S.hopPhase === 0) {
      restTarget = -HOP.crouch * S.preload;
    } else if (S.hopPhase === 1) {
      S.hopTime += DT;
      S.pumpGravity -= G * sy / Math.max(speed, 0.5) * DT;
      restTarget = HOP.extend * S.hopStrength;
      restRate = S.hopPress ? HOP.pressRate : HOP.pushRate;
      pushCap = BODY * (S.hopPress ? HOP.press : 1 + (HOP.push - 1) * S.hopStrength);
      // Once the wheels are off the ground there is nothing left to push against.
      if (hipY > restTarget - 0.01 || S.hopTime > 0.4 || (!touching && S.hopTime > 0.05)) {
        S.hopPhase = 2;
        S.hopTime = 0;
      }
    } else if (S.hopPhase === 2) {
      /* The push is over. If it has taken the wheels off the ground it was a
         hop: pull the bike up under the body, and reach down again once the
         rider is falling. If the wheels stay down the push went into the
         ground, which on the far side of a roller is a pump, and pulling the
         bike up now would only give that back: the legs stay long. */
      S.hopTime += DT;
      S.pumpGravity -= G * sy / Math.max(speed, 0.5) * DT;
      if (!touching) S.hopAir = 1;
      if (S.hopAir && S.hopPress) {
        S.hopPhase = 3;
      } else if (S.hopAir) {
        restTarget = -HOP.tuck * S.hopStrength;
        restRate = HOP.tuckRate;
        if (touching || (S.hopTime > 0.12 && S.rvy < -0.5)) S.hopPhase = 3;
      } else {
        restTarget = S.restY;
        if (S.hopTime > HOP.pumpTime) {
          const gain = speed - S.pumpSpeed - S.pumpGravity;
          if (gain > 0.05) emit('pump', { gain });
          S.hopPhase = 3;
        }
      }
    } else {
      /* Legs out again in time to land on them; after a pump they come back
         slowly, or pulling them in would lift the bike off the next face. */
      restRate = S.hopAir ? HOP.tuckRate : HOP.relaxRate;
      if (Math.abs(S.restY) < 1e-4) S.hopPhase = 0;
    }
    let restY = toward(S.restY, restTarget, restRate * DT);
    /* Leaned over, Assisted sinks gently: a body dropped at once takes its
       weight off the tyres all at once too, and a corner near the grip
       limit lets go. Upright the drop is what a pump times its press on. */
    if (assisted && S.hopPhase === 0 && S.hopHold > 0 && Math.abs(lean - bank) > HOP.gentleLean) restY = Math.max(restY, S.restY + Math.min(S.restYRate - HOP.crouchAccel * DT, 0) * DT);
    // Legs have a strongest push: the target never leads the hips by more than that force.
    if (pushCap < Infinity) restY = Math.min(restY, hipY - SAG + pushCap / P.rider.up.k);
    S.restYRate = (restY - S.restY) / DT;
    S.restY = restY;

    let shiftTarget = shiftIn * P.rider.shift;
    // Not at a standstill: there is nothing to pitch over, and the bike should hold still.
    if (assisted) shiftTarget -= P.brake.shiftBack * brakeIn * clamp(slope / P.brake.shiftSlope, 0, 1) * (1 - low);
    S.restZ = toward(S.restZ, clamp(shiftTarget, -0.2, 0.15), P.rider.shiftRate * DT);

    /* Lip reflex (Assisted). When the front wheel has left a lip or a ledge
       the rear is still being pushed up, and that turns the bike nose-down.
       A rider lets it, until the bike is turning fast enough to meet the
       ground it will come down on, and then goes light on the pedals so the
       kick stops. */
    if (cF.active) {
      S.noFront = 0;
      S.lip = 0;
      if (S.mode === 0) S.landTime = -1;
    } else {
      S.noFront++;
    }
    S.rearOn = cR.active ? S.rearOn + 1 : 0;
    if (S.noFront === 3) {
      // Only off a lip the bike was riding: a rear wheel that has just landed is not one.
      S.lip = S.rearOn > 0.15 / DT ? 1 : 0;
      S.probe = 2; S.found = 0; S.clear = 0; S.lift = 0;
    }
    S.limp = 0;
    if (assisted && S.lip && cR.active && S.noFront > 2 && speed > AIR.reflexSpeed) {
      forecast(sx, sy, sz);
      /* A front tyre skipping over a rock looks the same for its first
         steps; what makes it a lip is a flight path that clears the ground
         ahead. Legs gone light over every rock would leave the rider
         falling onto the bike at each one. A hop pushed with the front
         already off is a take-off whatever the ground does. */
      if (S.lift > AIR.lift || S.landTime > S.time || S.hopPhase === 1) S.lip = 2;
      /* Until the landing is known the bike is kept from turning at all;
         after that it may turn as far as the landing needs, though never
         faster than its own flight path does. */
      let turn = S.lip === 2 ? 0 : -Infinity;
      if (S.landTime > S.time) {
        const pitch = Math.asin(clamp(Zy, -1, 1));
        turn = Math.max((S.landPitch - pitch) / Math.max(S.landTime - S.time, 0.1), -G * S.ny / vCtl);
      }
      if (-(wx * Xx + wy * Xy + wz * Xz) < turn) S.limp = 1;
    }

    /* Brakes. Full brake is a fixed share of the force that would lift the
       rear wheel, wherever the rider's weight is at this moment, split by
       the load each wheel carries so both use the same share of their grip. */
    S.braking = brakeIn;
    cF.brake = cR.brake = 0;
    let brakeTotal = 0;
    const tip = M * G * S.ny;
    /* Sideways force, as a share of the load, that the tyres must give: for
       the lean the bike has, and for the one it is being steered to by the
       time a hand could let the lever go again, whichever is most. The
       input's own final lean is not counted: a key held for a long, slow
       turn-in would release the brakes the moment it went down. */
    const coming = S.leanRef + S.leanRefRate * P.brake.squeeze * 1.5;
    const cornerLoad = Math.max(
      Math.tan(Math.min(Math.max(Math.abs(lean - bank), Math.abs(S.leanRef - bank), Math.abs(coming - bank)), 1.4)),
      Math.abs(S.sideways) / G,
    );
    if (brakeIn > 0 && touching) {
      const mx = (MB * S.cx + MR * S.rx) / M, my = (MB * S.cy + MR * S.ry) / M, mz = (MB * S.cz + MR * S.rz) / M;
      const along = Zx * S.nx + Zy * S.ny + Zz * S.nz;
      let gx = Zx - along * S.nx, gy = Zy - along * S.ny, gz = Zz - along * S.nz;
      const length = Math.hypot(gx, gy, gz) || 1;
      gx /= length; gy /= length; gz /= length;
      const c = cF.active ? cF : cR;
      let reach = (c.px - mx) * gx + (c.py - my) * gy + (c.pz - mz) * gz;
      if (!cF.active) reach += WHEELBASE;
      const height = (mx - c.px) * S.nx + (my - c.py) * S.ny + (mz - c.pz) * S.nz;
      brakeTotal = brakeIn * P.brake.pitchLimit * tip * Math.max(reach, 0.05) / Math.max(height, 0.3);
      if (assisted) {
        /* Braking moves weight off the rear tyre, and a rear tyre with no
           weight cannot hold a corner. Cornering comes first: the brakes get
           what the friction circle of the rear's grip leaves beside the lean
           the bike has or is being steered to. */
        const used = cornerLoad / (P.brake.corner * SURFACES[cR.surface].mu);
        brakeTotal *= Math.max(Math.sqrt(Math.max(0, 1 - used * used)), P.brake.leaned);
      }
    }
    /* A hand takes a moment to close or open; a step in brake force would
       bounce the bike on its fork. Near a standstill there is nothing to
       bounce, and a slow hand would let the bike roll off. */
    S.brake = toward(S.brake, brakeTotal, tip * DT / (P.brake.squeeze * clamp(speed / 2, 0.02, 1)));
    if (touching) {
      const share = cF.active ? P.brake.front * cF.loadAvg / Math.max(cF.loadAvg + cR.loadAvg, 1) : 0;
      cF.brake = S.brake * share;
      cR.brake = S.brake * (1 - share);
    }

    /* Drivetrain. The cranks drive only while they keep up with the wheel;
       torque falls linearly to nothing at the legs' top cadence. */
    const strike = Math.abs(lean - bank) > P.drive.strikeLean;
    let drive = 0;
    const wheelCadence = cR.omega / P.drive.ratio;
    if (pedalIn > 0 && !strike) {
      // The legs spin the cranks up to the wheel, and push once they have caught it.
      S.cadence = Math.max(0, Math.min(S.cadence + P.drive.catchUp * DT, wheelCadence));
      if (S.cadence >= wheelCadence - 1e-9) {
        const torque = P.drive.torque * pedalIn * Math.max(0, 1 - S.cadence / P.drive.cadenceMax);
        drive = torque / (P.drive.ratio * R);
        /* Pushing on the pedals lifts weight off the front tyre as braking
           lifts it off the rear. Assisted eases off by the share of the
           front's load the corner needs. */
        if (assisted) drive *= clamp(1 - cornerLoad / (P.brake.circle * muFront), 0, 1);
      }
    } else {
      S.cadence = Math.max(0, Math.min(S.cadence, wheelCadence) - P.drive.coastDown * DT);
    }
    S.pedalling = drive > 0 ? pedalIn : 0;
    S.crank += S.cadence * DT;

    /* ---- 2. Contacts ---- */

    const cd = Math.cos(S.steer), sd = Math.sin(S.steer);
    // Front axle direction and hub: the fork turned about the raked steering axis.
    const fa = -sd * SIN_HEAD, fb = -sd * COS_HEAD;
    const fax = cd * Xx + fa * Yx + fb * Zx, fay = cd * Xy + fa * Yy + fb * Zy, faz = cd * Xz + fa * Yz + fb * Zz;
    const fl = FORK_Z * sd;
    const fu = HEAD_Y + FORK_Y * COS_HEAD + FORK_Z * SIN_HEAD * cd - COM_Y;
    const ff = HEAD_Z - FORK_Y * SIN_HEAD + FORK_Z * COS_HEAD * cd - COM_Z;
    const fhx = S.cx + fl * Xx + fu * Yx + ff * Zx, fhy = S.cy + fl * Xy + fu * Yy + ff * Zy, fhz = S.cz + fl * Xz + fu * Yz + ff * Zz;
    const ru = REAR_Y - COM_Y, rf = REAR_Z - COM_Z;
    const rhx = S.cx + ru * Yx + rf * Zx, rhy = S.cy + ru * Yy + rf * Zy, rhz = S.cz + ru * Yz + rf * Zz;
    probe(cF, fhx, fhy, fhz, fax, fay, faz, hintF);
    probe(cR, rhx, rhy, rhz, Xx, Xy, Xz, hintR);
    cF.camber = cF.active ? -Math.asin(clamp(fax * cF.nx + fay * cF.ny + faz * cF.nz, -1, 1)) : 0;
    cR.camber = cR.active ? -Math.asin(clamp(Xx * cR.nx + Xy * cR.ny + Xz * cR.nz, -1, 1)) : 0;
    const nowTouching = cF.active || cR.active;

    // Rider rows act at the rider, tyre rows at the contact points.
    const px = S.rx - S.cx, py = S.ry - S.cy, pz = S.rz - S.cz;
    setRow(RIDER, Xx, Xy, Xz, px, py, pz, 1 / MR);
    setRow(RIDER + 1, Yx, Yy, Yz, px, py, pz, 1 / MR);
    setRow(RIDER + 2, Zx, Zy, Zz, px, py, pz, 1 / MR);
    if (cF.active) {
      const x = cF.px - S.cx, y = cF.py - S.cy, z = cF.pz - S.cz;
      setRow(FRONT + NORMAL, cF.nx, cF.ny, cF.nz, x, y, z, 0);
      setRow(FRONT + ALONG, cF.tx, cF.ty, cF.tz, x, y, z, 0);
      setRow(FRONT + ACROSS, cF.ux, cF.uy, cF.uz, x, y, z, 0);
    }
    if (cR.active) {
      const x = cR.px - S.cx, y = cR.py - S.cy, z = cR.pz - S.cz;
      setRow(REAR + NORMAL, cR.nx, cR.ny, cR.nz, x, y, z, 0);
      setRow(REAR + ALONG, cR.tx, cR.ty, cR.tz, x, y, z, 0);
      setRow(REAR + ACROSS, cR.ux, cR.uy, cR.uz, x, y, z, 0);
    }

    /* How the contact patches are moving, read before anything pushes on
       the frame this step. The frame is light: halfway through the solve its
       velocity holds whichever impulses happen to have been applied so far,
       and a slip angle taken there would be mostly that. */
    if (cF.active) {
      cF.vl = rowSpeed(FRONT + ALONG);
      cF.vs = rowSpeed(FRONT + ACROSS);
    }
    if (cR.active) {
      cR.vl = rowSpeed(REAR + ALONG);
      cR.vs = rowSpeed(REAR + ACROSS);
    }

    /* ---- 3. Forces that do not depend on this step's velocities ---- */

    S.vy -= G * DT;
    S.rvy -= G * DT;
    const cda = P.aero.cda + (P.aero.cdaBraking - P.aero.cda) * brakeIn;
    const drag = 0.5 * P.aero.rho * cda * speed / M * DT;
    S.vx -= drag * sx; S.vy -= drag * sy; S.vz -= drag * sz;
    S.rvx -= drag * sx; S.rvy -= drag * sy; S.rvz -= drag * sz;

    if (low > 0) {
      /* The foot: a spring and damper holding the frame upright, solved for
         the roll rate at the end of the step so its damping cannot ring.
         It holds toward gravity-up and not toward the lean target: the
         target is leashed to the lean, so a bike toppling slowly would drag
         it down too and the foot would never lift it. */
      const k = low * LOW.stiffness, c = low * LOW.damping;
      const roll = wx * Zx + wy * Zy + wz * Zz;
      const target = S.leanRef * (1 - low), targetRate = S.leanRefRate * (1 - low);
      const next = (roll + DT * (k * (lean - target) - c * targetRate) * iIz) / (1 + DT * (k * DT + c) * iIz);
      wx += Zx * (next - roll); wy += Zy * (next - roll); wz += Zz * (next - roll);
    }

    if (!nowTouching) airControl(assisted, shiftIn, sx, sy, sz);

    /* ---- 4. Solve ---- */

    const hipX = px * Xx + py * Xy + pz * Xz;
    const hipUp = px * Yx + py * Yy + pz * Yz + COM_Y - RIDER_Y - SAG - S.restY;
    const hipFore = px * Zx + py * Zy + pz * Zz + COM_Z - RIDER_Z - S.restZ;
    // Sitting on the bike: a second, harder spring takes over at the end of the legs' travel.
    const sunk = -(hipUp + SAG + S.restY) - P.rider.travel;
    const legK = P.rider.up.k + (sunk > 0 ? P.rider.stop : 0);
    const legOffset = sunk > 0 ? (P.rider.up.k * hipUp - P.rider.stop * sunk) / legK : hipUp;
    const closing = (S.rvx - S.vx) * Yx + (S.rvy - S.vy) * Yy + (S.rvz - S.vz) * Yz - S.restYRate < 0;
    const legC = closing ? P.rider.up.compress : P.rider.up.rebound;
    const pull = -P.rider.pull * BODY * DT;
    // The cap on a push holds for the damper too: a target that jumps is not a stronger leg.
    const legMax = S.limp ? AIR.limp * BODY * DT : pushCap * DT;

    /* Each spring starts from the impulse it ended the last step with. Two
       passes from nothing would leave the load split between legs and tyres
       a sixth short of settled, every step, and the tyres' grip with it. */
    let jx = S.legX, jy = clamp(S.legY, pull, legMax), jz = S.legZ;
    pushLeg(RIDER, jx);
    pushLeg(RIDER + 1, jy);
    pushLeg(RIDER + 2, jz);
    for (let i = 0; i < 2; i++) {
      const c = i ? cR : cF, base = i ? REAR : FRONT;
      if (c.active) {
        rowPush(base + NORMAL, c.jn);
        rowPush(base + ALONG, c.jl);
        rowPush(base + ACROSS, c.js);
      } else {
        c.jn = c.jl = c.js = 0;
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      jy = solveLeg(RIDER + 1, legK, legC, legOffset, S.restYRate, jy, pull, legMax);
      jz = solveLeg(RIDER + 2, P.rider.fore.k, P.rider.fore.c, hipFore, 0, jz, -Infinity, Infinity);
      jx = solveLeg(RIDER, P.rider.side.k, P.rider.side.c, hipX, 0, jx, -Infinity, Infinity);
      solveNormal(cF, FRONT);
      solveNormal(cR, REAR);
      if (pass === 0) {
        tyreForces(cF, FRONT, 0, assisted, low);
        S.drive = tyreForces(cR, REAR, drive, assisted, low);
      }
      solveFriction(cF, FRONT);
      solveFriction(cR, REAR);
    }
    S.legX = jx; S.legY = jy; S.legZ = jz;
    S.gForce = Math.hypot(jx, jy, jz) / (BODY * DT);
    for (let i = 0; i < 2; i++) {
      const c = i ? cR : cF;
      if (!c.active) {
        c.side = c.force = 0;
        continue;
      }
      /* The tyre forces were sized on the load of the first pass, and the
         second may have taken some of it away, while rolling resistance
         was never counted against the corner: whatever lies outside the
         friction circle of the load the tyre ended with is taken back. */
      const along = (i ? S.drive * DT : 0) + c.jl, side = (1 - low) * c.fy * DT + c.js;
      const total = Math.hypot(along, side), limit = SURFACES[c.surface].mu * c.jn;
      if (total > limit) {
        const cut = limit / total - 1;
        rowPush((i ? REAR : FRONT) + ALONG, along * cut);
        rowPush((i ? REAR : FRONT) + ACROSS, side * cut);
        c.jl += along * cut;
        c.js += side * cut;
        c.saturated = true;
      }
      // What the tyre ended up pushing along the ground (N): side, and all of it.
      c.side = (1 - low) * c.fy + c.js / DT;
      c.force = Math.hypot((i ? S.drive : 0) + c.jl / DT, c.side);
    }

    wheels(drive, brakeIn);

    /* ---- 5. Integrate ---- */

    /* Rim strike: the wheel is lifted back to its limit, bike and rider
       together. The depth it is held to is the one the step will end with,
       after the friction that came after the last normal row. */
    for (let i = 0; i < 2; i++) {
      const c = i ? cR : cF;
      const over = c.active ? c.depth - DT * rowSpeed((i ? REAR : FRONT) + NORMAL) - TYRE.project : 0;
      if (over > 0) {
        S.cx += c.nx * over; S.cy += c.ny * over; S.cz += c.nz * over;
        S.rx += c.nx * over; S.ry += c.ny * over; S.rz += c.nz * over;
      }
    }

    const spin = Math.hypot(wx, wy, wz);
    if (spin > 12) {
      wx *= 12 / spin; wy *= 12 / spin; wz *= 12 / spin;
    }
    let fast = Math.hypot(S.vx, S.vy, S.vz);
    if (fast > 40) {
      S.vx *= 40 / fast; S.vy *= 40 / fast; S.vz *= 40 / fast;
    }
    fast = Math.hypot(S.rvx, S.rvy, S.rvz);
    if (fast > 40) {
      S.rvx *= 40 / fast; S.rvy *= 40 / fast; S.rvz *= 40 / fast;
    }
    momentumFromSpin();
    S.cx += S.vx * DT; S.cy += S.vy * DT; S.cz += S.vz * DT;
    S.rx += S.rvx * DT; S.ry += S.rvy * DT; S.rz += S.rvz * DT;
    const h = 0.5 * DT;
    const { qx, qy, qz, qw } = S;
    let ax = qx + h * (wx * qw + wy * qz - wz * qy);
    let ay = qy + h * (wy * qw + wz * qx - wx * qz);
    let az = qz + h * (wz * qw + wx * qy - wy * qx);
    let aw = qw - h * (wx * qx + wy * qy + wz * qz);
    const norm = 1 / Math.sqrt(ax * ax + ay * ay + az * az + aw * aw);
    S.qx = ax * norm; S.qy = ay * norm; S.qz = az * norm; S.qw = aw * norm;

    if (!(Number.isFinite(S.cx + S.cy + S.cz + S.vx + S.vy + S.vz + S.rx + S.ry + S.rz + S.rvx + S.rvy + S.rvz)
      && Number.isFinite(S.qx + S.qy + S.qz + S.qw + S.lx + S.ly + S.lz))) {
      // Never hand a NaN to the renderer: put the bike back where it last made sense, as a crash.
      place(S.goodX, S.goodZ, S.goodHeading, 0);
      crash('numeric');
      return;
    }

    /* ---- 6. What happened ---- */

    sx = (MB * S.vx + MR * S.rvx) / M; sy = (MB * S.vy + MR * S.rvy) / M; sz = (MB * S.vz + MR * S.rvz) / M;
    speed = Math.hypot(sx, sy, sz);
    S.speed = speed;

    for (let i = 0; i < 2; i++) {
      const c = i ? cR : cF;
      c.load = c.jn / DT;
      c.loadAvg += (c.load - c.loadAvg) * (DT / 0.03);
      c.contact += ((c.active ? 1 : 0) - c.contact) * (DT / 0.05);
    }
    // The lean reference frame: ground normal under both wheels, averaged over a metre of travel.
    {
      const blend = 1 - Math.exp(-Math.max(speed, 1) * DT);
      const nx = S.nx + (0.5 * (cF.gx + cR.gx) - S.nx) * blend;
      const ny = S.ny + (0.5 * (cF.gy + cR.gy) - S.ny) * blend;
      const nz = S.nz + (0.5 * (cF.gz + cR.gz) - S.nz) * blend;
      const length = Math.hypot(nx, ny, nz);
      S.nx = nx / length; S.ny = ny / length; S.nz = nz / length;
    }
    locate();

    if (nowTouching) {
      if (S.mode === 1) land(sx, sy, sz, hx, hz);
      S.airTime = 0;
      if (S.mode === 2) return;
    } else {
      S.airTime += DT;
      if (S.mode === 0 && S.airTime > AIR.launch) {
        S.mode = 1;
        S.airPitch = S.airRoll = S.airYaw = S.usedPitch = S.usedRoll = S.usedYaw = 0;
        S.probe = 1; S.found = 0; S.clear = S.lip = 0;
        emit('launch', { speed });
      }
    }

    // Rear wheel sliding under brake or power.
    if (cR.skid > 0.3 && cR.active) {
      if (!S.skidding) emit('skid', {});
      S.skidding = 1;
    } else if (cR.skid < 0.1) {
      S.skidding = 0;
    }

    // Foot down, on the side the bike is leaning to.
    if (nowTouching && speed < LOW.dab - 0.2) {
      if (!S.dab) {
        S.dab = lean < 0 ? -1 : 1;
        emit('dab', {});
      }
    } else if (speed > LOW.dab + 0.3 || !nowTouching) {
      S.dab = 0;
    }

    const body = clamp(0.6 * (S.leanRef - lean), -0.25, 0.25) - Math.atan2(hipX, RIDER_Y);
    S.riderLean += (body - S.riderLean) * (DT / 0.1);

    crashRules(nowTouching, speed, sx, sz, lean, leanRate, hx, hz);
    if (S.mode !== 2 && solids) hitSolids(sx, sz);
    if (S.mode === 0 && nowTouching && cF.active && cR.active && Math.abs(lean) < 0.5) {
      S.goodX = S.cx; S.goodZ = S.cz; S.goodHeading = Math.atan2(hx, hz);
    }
  }

  /* Wheel speeds. A rolling wheel turns at ground speed. A wheel whose brake
     asks for more than the tyre has stops; a driven wheel with more torque
     than grip spins up. In the air brake and chain act on the wheel alone,
     and the frame turns the other way about the axle. */
  function wheels(drive, brakeIn) {
    for (let i = 0; i < 2; i++) {
      const c = i ? cR : cF;
      const before = c.omega;
      if (c.active) {
        // The hub's speed along the ground, not the contact point's: that one also carries the frame's pitching.
        const rx = c.hx - S.cx, ry = c.hy - S.cy, rz = c.hz - S.cz;
        const vl = (S.vx + wy * rz - wz * ry) * c.tx + (S.vy + wz * rx - wx * rz) * c.ty + (S.vz + wx * ry - wy * rx) * c.tz;
        if (c.locked) {
          c.omega *= 0.8;
        } else if (i && drive > S.drive + 1) {
          c.omega = Math.min(Math.max(c.omega, vl / R) + (drive - S.drive) * R / WHEEL_I * DT, P.drive.cadenceMax * P.drive.ratio);
        } else {
          c.omega = vl / R;
        }
        c.skid = Math.abs(vl - c.omega * R) / Math.max(Math.abs(vl), 1);
      } else {
        if (brakeIn > 0) c.omega = toward(c.omega, 0, brakeIn * 400 * DT);
        if (i && drive > 0) c.omega += drive * R / WHEEL_I * DT;
        c.skid = 0;
        const kick = -WHEEL_I * (c.omega - before);
        if (kick !== 0) {
          // Axle direction: the frame's left is close enough for the front wheel too.
          const a = kick * iIx;
          wx += Xx * a; wy += Xy * a; wz += Xz * a;
        }
      }
      c.spin += c.omega * DT;
    }
  }

  /* What a rider can do about the bike's attitude in the air: a little, and
     only so much per flight. Sim leaves all of it to the shift control;
     Assisted also aims the bike at the ground it is going to land on. */
  function airControl(assisted, shiftIn, sx, sy, sz) {
    let pitchDemand = -shiftIn * AIR.accel;
    let rollDemand = 0, yawDemand = 0;
    const noseUp = -(wx * Xx + wy * Xy + wz * Xz);
    if (assisted && S.mode === 1) {
      forecast(sx, sy, sz);
      const flat = Math.hypot(sx, sz);
      const path = Math.atan2(sy, flat);
      const pitch = Math.asin(clamp(Zy, -1, 1));
      // With a landing in sight, arrive at its slope; without one, follow the flight path.
      const left = S.landTime - S.time;
      /* The shift input leans the attitude it aims for, a little, instead of
         taking over from it: held through a flight it would otherwise spend
         the allowance turning the bike away from its landing. */
      const target = (left > 0 ? S.landPitch : path) - shiftIn * AIR.style;
      const rate = (target - pitch) / Math.max(left, 0.25);
      pitchDemand = (rate - noseUp) / 0.1;
      const lean = Math.atan2(-Xy, Yy);
      const leanRate = -(wx * Zx + wy * Zy + wz * Zz);
      rollDemand = (-lean / 0.3 - leanRate) / 0.1;
      if (flat > 2) {
        const slip = Math.atan2(sx * Zz - sz * Zx, sx * Zx + sz * Zz);
        yawDemand = (slip / 0.3 - wy) / 0.1;
      }
    }
    // Each axis: accelerate as asked until the flight's allowance is spent, then give the spin back.
    let d = allowance(pitchDemand, S.airPitch, S.usedPitch);
    S.airPitch += d; S.usedPitch += Math.abs(S.airPitch) * DT;
    wx -= Xx * d; wy -= Xy * d; wz -= Xz * d;
    d = allowance(rollDemand, S.airRoll, S.usedRoll);
    S.airRoll += d; S.usedRoll += Math.abs(S.airRoll) * DT;
    wx -= Zx * d; wy -= Zy * d; wz -= Zz * d;
    d = allowance(yawDemand, S.airYaw, S.usedYaw);
    S.airYaw += d; S.usedYaw += Math.abs(S.airYaw) * DT;
    wy += d;
  }

  function allowance(demand, given, used) {
    const most = AIR.accel * DT;
    // The budget is the attitude the rider changes in all, so the turn it
    // still takes to stop the spin given so far counts as already spent.
    const stopping = given * given / (2 * AIR.accel) + Math.abs(given) * DT;
    if (used + stopping >= AIR.budget) return clamp(-given, -most, most);
    return clamp(demand * DT, -most, most);
  }

  /* Looks along the ballistic path of the centre of mass for the ground,
     three points a step, and when it finds it reads the slope there. */
  function forecast(sx, sy, sz) {
    const mx = (MB * S.cx + MR * S.rx) / M, my = (MB * S.cy + MR * S.ry) / M, mz = (MB * S.cz + MR * S.rz) / M;
    if (S.found) {
      world.sample(S.foundX, S.foundZ, hintA, smp);
      const flat = Math.hypot(sx, sz) || 1;
      S.landPitch = Math.atan2(-(smp.nx * sx + smp.nz * sz) / flat, smp.ny);
      S.landTime = S.foundTime;
      S.found = 0;
      S.probe = 1;
      S.clear = 0;
      return;
    }
    for (let i = 0; i < 3; i++) {
      const t = S.probe * 0.06;
      const x = mx + sx * t, z = mz + sz * t;
      /* The landing is where the path comes back down to riding height
         after having been clear of the ground. Without the "after", a bike
         still rolling up its lip would count as landing on it. */
      const gap = my + sy * t - 0.5 * G * t * t - COM_H - world.height(x, z, hintA);
      if (gap > S.lift) S.lift = gap;
      if (gap > AIR.margin) {
        S.clear = 1;
      } else if (S.clear && gap < 0) {
        S.found = 1;
        S.foundX = x; S.foundZ = z;
        S.foundTime = S.time + t - 0.03;
        return;
      }
      if (S.probe < 30) {
        S.probe++;
      } else {
        S.probe = 1;
        S.clear = 0;
      }
    }
  }

  /* A landing is judged by how fast the centre of mass meets the ground,
     nothing else: clean, heavy, bottomed out (survived only if the bike is
     pointing the right way), or too much. */
  function land(sx, sy, sz, hx, hz) {
    const c = cF.active ? cF : cR;
    const vn = Math.max(0, -(sx * c.gx + sy * c.gy + sz * c.gz));
    S.mode = 0;
    let quality = 'clean';
    let fatal = false;
    if (vn >= CRASH.land[2]) {
      quality = 'bottom';
      fatal = true;
    } else if (vn >= CRASH.land[1]) {
      quality = 'bottom';
      const pitch = Math.asin(clamp(Zx * c.gx + Zy * c.gy + Zz * c.gz, -1, 1));
      const roll = Math.asin(clamp(Xx * c.gx + Xy * c.gy + Xz * c.gz, -1, 1));
      const yaw = Math.atan2(sx * hz - sz * hx, sx * hx + sz * hz);
      fatal = Math.abs(pitch) > CRASH.landPitch || Math.abs(roll) > CRASH.landRoll || Math.abs(yaw) > CRASH.landYaw;
    } else if (vn >= CRASH.land[0]) {
      quality = 'heavy';
    }
    emit('land', { vn, quality });
    if (fatal) crash('impact');
  }

  function crashRules(touching, speed, sx, sz, lean, leanRate, hx, hz) {
    if (S.mode === 2) return;
    if (!touching) {
      /* Coming down upside down or on a side, no wheel meets the ground
         first. One height a step, under the head and the hips in turn. */
      const head = Math.round(S.time / DT) & 1;
      const reach = head ? 0.4 : 0;
      const x = S.rx + Yx * reach, z = S.rz + Yz * reach;
      /* Pitched over the front, the tyre leaves the ground before the bike
         reaches the angle that counts on it; nose-first is still over the bars. */
      if (S.ry + Yy * reach < world.height(x, z, hintA) + 0.25) crash(Zy < -Math.sin(CRASH.overBars) ? 'overbars' : 'fall');
      return;
    }
    const nose = Zx * S.nx + Zy * S.ny + Zz * S.nz;
    const side = Xx * S.nx + Xy * S.ny + Xz * S.nz;
    if (cF.active && nose < -Math.sin(CRASH.overBars)) return crash('overbars');
    if (cR.active && nose > Math.sin(CRASH.loopOut)) return crash('loopout');
    /* A bike rolled past a right angle reads as nearly upright again by
       its side alone; upside down with a wheel still on the ground is down. */
    if (Math.abs(side) > Math.sin(CRASH.down) || Yx * S.nx + Yy * S.ny + Yz * S.nz < 0) return crash('fall');
    if (speed < CRASH.minSpeed) {
      S.washTime = 0;
      return;
    }
    // Washout: the front tyre has no more to give and the lean is running away from its target.
    const error = lean - S.leanRef;
    S.washTime = cF.active && cF.saturated ? S.washTime + DT : 0;
    if (S.washTime > CRASH.washTime && Math.abs(error) > CRASH.washLean && error * leanRate > 0) return crash('washout');
    // Slide: travelling too far sideways to steer out of. Rolling backward is not sideways.
    if (cR.active && Math.abs(sx * hz - sz * hx) > Math.sin(CRASH.slide) * speed) return crash('slide');
  }

  /* Trees and rocks against the rider's body. A hard hit is a crash; a
     glancing one pushes bike and rider aside and costs the speed into it. */
  function hitSolids(sx, sz) {
    const count = solids.query(S.rx, S.ry, S.rz, 0.3, hits);
    for (let i = 0; i < count; i++) {
      const nx = hits[i * 5], nz = hits[i * 5 + 1], depth = hits[i * 5 + 2], top = hits[i * 5 + 4];
      // Jumped clean over it.
      if (Math.min(cF.py, cR.py) > top) continue;
      const into = -(sx * nx + sz * nz);
      if (into > CRASH.solid) return crash('solid');
      const bounce = into > 0 ? 1.2 * into : 0;
      S.cx += nx * depth; S.cz += nz * depth; S.rx += nx * depth; S.rz += nz * depth;
      S.vx += nx * bounce; S.vz += nz * bounce; S.rvx += nx * bounce; S.rvz += nz * bounce;
    }
  }

  /* ---- Tumble ---- */

  /* After a crash the rider is five points (head, shoulders, hips, knees,
     feet) held apart by six sticks, and the bike a bare frame resting on
     three balls (two wheels and the bars). Both are thrown with the velocity
     they had and bounce and scrub along the ground until reset(). */
  const BODY_POINTS = [0, 0.62, 0.24, 0, 0.42, 0.20, 0, 0, 0, 0, -0.34, 0.20, 0, -0.74, 0];
  const STICKS = [0, 1, 1, 2, 2, 3, 3, 4, 0, 2, 1, 3];
  const BALLS = [0, REAR_Y, REAR_Z, R, 0, FRONT_Y, FRONT_Z, R, 0, HEAD_Y + 0.33, HEAD_Z - 0.08, 0.12];

  function startTumble() {
    axes();
    spinFromMomentum();
    const { tp, tq, tl } = S;
    for (let i = 0; i < 5; i++) {
      const y = BODY_POINTS[i * 3 + 1], z = BODY_POINTS[i * 3 + 2];
      const ox = Yx * y + Zx * z, oy = Yy * y + Zy * z, oz = Yz * y + Zz * z;
      tp[i * 3] = S.rx + ox; tp[i * 3 + 1] = S.ry + oy; tp[i * 3 + 2] = S.rz + oz;
      // Each point leaves with the rider's velocity plus the frame's turning about the rider.
      tq[i * 3] = tp[i * 3] - (S.rvx + wy * oz - wz * oy) * DT;
      tq[i * 3 + 1] = tp[i * 3 + 1] - (S.rvy + wz * ox - wx * oz) * DT;
      tq[i * 3 + 2] = tp[i * 3 + 2] - (S.rvz + wx * oy - wy * ox) * DT;
    }
    for (let i = 0; i < 6; i++) {
      const a = STICKS[i * 2] * 3, b = STICKS[i * 2 + 1] * 3;
      tl[i] = Math.hypot(tp[a] - tp[b], tp[a + 1] - tp[b + 1], tp[a + 2] - tp[b + 2]);
    }
    // The frame alone turns far more easily than frame and rider did.
    iIx = 1 / 1.6; iIy = 1 / 0.9; iIz = 1 / 1.2;
    momentumFromSpin();
    cF.active = cR.active = false;
    cF.contact = cR.contact = 0;
    cF.load = cR.load = 0;
    S.gForce = 0;
    S.dab = 0;
    S.preload = S.pedalling = S.braking = 0;
  }

  function tumbleStep() {
    const { friction, restitution } = P.tumble;
    axes();
    spinFromMomentum();
    S.vy -= G * DT;
    for (let i = 0; i < 3; i++) {
      const y = BALLS[i * 4 + 1] - COM_Y, z = BALLS[i * 4 + 2] - COM_Z, radius = BALLS[i * 4 + 3];
      const bx = S.cx + Yx * y + Zx * z, by = S.cy + Yy * y + Zy * z, bz = S.cz + Yz * y + Zz * z;
      let ground;
      if (i < 2) {
        // The wheels also keep the bike's place on the track up to date.
        const c = i ? cF : cR;
        world.sample(bx, bz, i ? hintF : hintR, smp);
        c.s = smp.s; c.d = smp.d; c.sx = bx; c.sz = bz;
        ground = smp.y;
      } else {
        ground = world.height(bx, bz, hintA);
      }
      const depth = ground + radius - by;
      if (depth <= 0) continue;
      // Contact under the ball, along the remembered ground normal.
      const rx = bx - S.cx - S.nx * radius, ry = by - S.cy - S.ny * radius, rz = bz - S.cz - S.nz * radius;
      setRow(0, S.nx, S.ny, S.nz, rx, ry, rz, 0);
      const vn = rowSpeed(0);
      let jn = 0;
      if (vn < 0) {
        jn = -(1 + restitution) * vn / row[9];
        rowPush(0, jn);
      }
      const ux = S.vx + wy * rz - wz * ry, uy = S.vy + wz * rx - wx * rz, uz = S.vz + wx * ry - wy * rx;
      const un = ux * S.nx + uy * S.ny + uz * S.nz;
      const tx = ux - un * S.nx, ty = uy - un * S.ny, tz = uz - un * S.nz;
      const slide = Math.hypot(tx, ty, tz);
      if (slide > 1e-6) {
        setRow(1, tx / slide, ty / slide, tz / slide, rx, ry, rz, 0);
        // Resting weight scrubs speed off too, not only the bounce.
        rowPush(1, -Math.min(friction * (jn + MB * G * DT / 3), slide / row[19]));
      }
      S.cy += depth * 0.5;
    }
    wx *= 1 - 0.4 * DT; wy *= 1 - 0.4 * DT; wz *= 1 - 0.4 * DT;
    momentumFromSpin();
    S.cx += S.vx * DT; S.cy += S.vy * DT; S.cz += S.vz * DT;
    const h = 0.5 * DT;
    const { qx, qy, qz, qw, tp, tq, tl } = S;
    const ax = qx + h * (wx * qw + wy * qz - wz * qy);
    const ay = qy + h * (wy * qw + wz * qx - wx * qz);
    const az = qz + h * (wz * qw + wx * qy - wy * qx);
    const aw = qw - h * (wx * qx + wy * qy + wz * qz);
    const norm = 1 / Math.sqrt(ax * ax + ay * ay + az * az + aw * aw);
    S.qx = ax * norm; S.qy = ay * norm; S.qz = az * norm; S.qw = aw * norm;
    S.speed = Math.hypot(S.vx, S.vy, S.vz);
    locate();

    // Rider: position Verlet, where the velocity is the difference of the last two positions.
    for (let i = 0; i < 15; i += 3) {
      let vx = tp[i] - tq[i], vy = tp[i + 1] - tq[i + 1] - G * DT * DT, vz = tp[i + 2] - tq[i + 2];
      tq[i] = tp[i]; tq[i + 1] = tp[i + 1]; tq[i + 2] = tp[i + 2];
      tp[i] += vx; tp[i + 1] += vy; tp[i + 2] += vz;
      const floor = world.height(tp[i], tp[i + 2], hintA) + 0.12;
      if (tp[i + 1] < floor) {
        tp[i + 1] = floor;
        const scrub = Math.max(0, 1 - friction * Math.max(-vy, G * DT * DT) / (Math.hypot(vx, vz) + 1e-9));
        tq[i] = tp[i] - vx * scrub;
        tq[i + 2] = tp[i + 2] - vz * scrub;
        tq[i + 1] = tp[i + 1] + Math.min(vy, 0) * restitution;
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 6; i++) {
        const a = STICKS[i * 2] * 3, b = STICKS[i * 2 + 1] * 3;
        const dx = tp[b] - tp[a], dy = tp[b + 1] - tp[a + 1], dz = tp[b + 2] - tp[a + 2];
        const length = Math.hypot(dx, dy, dz) || 1;
        const k = 0.5 * (length - tl[i]) / length;
        tp[a] += dx * k; tp[a + 1] += dy * k; tp[a + 2] += dz * k;
        tp[b] -= dx * k; tp[b + 1] -= dy * k; tp[b + 2] -= dz * k;
      }
    }
    if (!Number.isFinite(S.cx + S.cy + S.cz + S.qw + tp[0] + tp[7] + tp[14])) {
      place(S.goodX, S.goodZ, S.goodHeading, 0);
      S.mode = 2;
      startTumble();
    }
  }

  /* ---- Public face ---- */

  function reset({ x, z, heading, speed = 0 }) {
    S.epoch++;
    S.time = 0;
    S.crank = 0;
    place(x, z, heading, speed);
  }

  function snapshot(out) {
    axes();
    const crashed = S.mode === 2;
    out.epoch = S.epoch;
    out.px = S.cx - Yx * COM_Y - Zx * COM_Z;
    out.py = S.cy - Yy * COM_Y - Zy * COM_Z;
    out.pz = S.cz - Yz * COM_Y - Zz * COM_Z;
    out.qx = S.qx; out.qy = S.qy; out.qz = S.qz; out.qw = S.qw;
    // The velocity of bike and rider together: the frame alone buzzes over every bump.
    out.vx = crashed ? S.vx : (MB * S.vx + MR * S.rvx) / M;
    out.vy = crashed ? S.vy : (MB * S.vy + MR * S.rvy) / M;
    out.vz = crashed ? S.vz : (MB * S.vz + MR * S.rvz) / M;
    out.speed = S.speed;
    out.steer = S.steer;
    out.spinF = cF.spin; out.spinR = cR.spin; out.crank = S.crank;
    out.omegaF = cF.omega; out.omegaR = cR.omega; out.cadence = S.cadence;
    out.freehub = Math.max(0, cR.omega - S.cadence * P.drive.ratio);
    const px = S.rx - S.cx, py = S.ry - S.cy, pz = S.rz - S.cz;
    out.riderX = crashed ? 0 : px * Xx + py * Xy + pz * Xz;
    out.riderY = crashed ? 0 : px * Yx + py * Yy + pz * Yz + COM_Y - RIDER_Y;
    out.riderZ = crashed ? 0 : px * Zx + py * Zy + pz * Zz + COM_Z - RIDER_Z;
    out.riderLean = crashed ? 0 : S.riderLean;
    out.dab = S.dab;
    out.contactF = cF.contact; out.contactR = cR.contact;
    out.loadF = cF.load / STATIC_F; out.loadR = cR.load / STATIC_R;
    out.compF = cF.active ? cF.depth : 0; out.compR = cR.active ? cR.depth : 0;
    out.slipF = cF.slip; out.slipR = cR.slip; out.skidR = clamp(cR.skid, 0, 1);
    out.surfaceF = cF.surface; out.surfaceR = cR.surface;
    out.cFx = cF.px; out.cFy = cF.py; out.cFz = cF.pz;
    out.cRx = cR.px; out.cRy = cR.py; out.cRz = cR.pz;
    out.nx = S.nx; out.ny = S.ny; out.nz = S.nz;
    out.s = S.s; out.d = S.d; out.sFront = S.sFront;
    out.airTime = S.airTime; out.mode = S.mode;
    out.gForce = S.gForce;
    out.pedalling = S.pedalling; out.braking = S.braking; out.preload = S.preload;
    for (let i = 0; i < 15; i++) out.tumble[i] = crashed ? S.tp[i] : 0;
    return setAttitude(out);
  }

  const copyCrash = (c) => ({
    ...c, bike: c.bike.slice(), v: c.v.slice(), w: c.w.slice(),
    riderOffset: c.riderOffset.slice(), riderV: c.riderV.slice(),
  });

  function save() {
    S.hintF = hintF.s; S.hintR = hintR.s;
    return {
      ...S, tp: S.tp.slice(), tq: S.tq.slice(), tl: S.tl.slice(), crash: copyCrash(S.crash),
      front: { ...cF }, rear: { ...cR }, assist,
    };
  }

  function load(state) {
    const { tp, tq, tl } = S;
    Object.assign(S, state);
    S.tp = tp; S.tq = tq; S.tl = tl;
    tp.set(state.tp); tq.set(state.tq); tl.set(state.tl);
    S.crash = copyCrash(state.crash);
    delete S.front; delete S.rear; delete S.assist;
    Object.assign(cF, state.front);
    Object.assign(cR, state.rear);
    hintF.s = hintA.s = S.hintF; hintR.s = S.hintR;
    assist = state.assist;
    const crashed = S.mode === 2;
    iM = 1 / MB;
    iIx = 1 / (crashed ? 1.6 : P.mass.inertia[0]);
    iIy = 1 / (crashed ? 0.9 : P.mass.inertia[1]);
    iIz = 1 / (crashed ? 1.2 : P.mass.inertia[2]);
  }

  return {
    reset,
    step,
    setAssist(a) { assist = a; },
    save,
    load,
    snapshot,
    /* What ragdoll.start needs besides the rider's pose: the frame's pose
       (bottom bracket, world), the bottom bracket's velocity, the angular
       velocity (world), bars and wheels, the cause, the rider's offset from
       neutral (frame space) and the rider's velocity over the frame's.
       Valid from the 'crash' event until the next reset. */
    crashState() { return copyCrash(S.crash); },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    get crashed() { return S.mode === 2; },
    get grounded() { return S.mode !== 2 && (cF.active || cR.active); },
    get airTime() { return S.airTime; },
    get speed() { return S.speed; },
  };
}
