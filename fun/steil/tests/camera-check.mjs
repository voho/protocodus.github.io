/* The chase camera's framing and manners, checked on paths with known answers.

   Each scenario is a rider (a point that follows a plan line over an analytic
   ground at a given speed, and flies when the ground falls away faster than
   gravity) filmed by `createChase` at 60 Hz. For every frame: the rider is
   inside the middle 60% of the frame's width and between a quarter and three
   quarters of its height, the spot the camera is aiming for is in frame with
   clear ground between, the lens is 0.6 m above the ground, and the camera
   never accelerates at more than 60 m/s² outside a reset or a cut.

   `node tests/camera-check.mjs --stats` prints the per-scenario figures used
   to tune js/config/camera.js. */
import assert from 'node:assert/strict';
import { createChase } from '../js/camera.js';
import { CAMERA, RENDER } from '../js/config.js';
import { COURSE } from '../js/course.js';
import { flatDem } from '../js/dem.js';
import { createGround } from '../js/ground.js';
import { createSnapshot } from '../js/snapshot.js';
import { SURFACES } from '../js/surfaces.js';
import { buildTrack } from '../js/track.js';

const STEP = 1 / 240;
const G = 9.81;
const ASPECT = 16 / 9;
const BB = 0.3;            // the bottom bracket above the ground
const stats = [];
const failures = [];
let checks = 0;
// Framing failures are gathered, so one run shows every scenario's figures.
const expect = (ok, message) => { if (!ok) failures.push(message); };

assert.equal(CAMERA.rough.length, SURFACES.length, 'one roughness per surface');

/* ---------------------------------------------------------------------------
   Plan lines: straights and arcs, sampled every 5 cm.
   pieces: [{ len }] or [{ radius, angle }] (angle in radians, + left).
   --------------------------------------------------------------------------- */
function planLine(pieces, heading = 0) {
  const ds = 0.05;
  const xs = [0], zs = [0], hs = [heading];
  for (const piece of pieces) {
    const len = piece.len ?? Math.abs(piece.radius * piece.angle);
    const k = piece.len ? 0 : Math.sign(piece.angle) / piece.radius;
    for (let n = Math.round(len / ds); n > 0; n--) {
      const h = hs.at(-1) + k * ds;
      xs.push(xs.at(-1) + Math.sin(h - k * ds / 2) * ds);
      zs.push(zs.at(-1) + Math.cos(h - k * ds / 2) * ds);
      hs.push(h);
    }
  }
  const last = xs.length - 1;
  function at(s, out = {}) {
    const g = Math.max(0, Math.min(last - 1e-9, s / ds));
    const i = Math.floor(g), u = g - i;
    const beyond = s / ds - g;
    out.heading = hs[i] + (hs[i + 1] - hs[i]) * u;
    out.tx = Math.sin(out.heading); out.tz = Math.cos(out.heading);
    out.lx = out.tz; out.lz = -out.tx;
    out.x = xs[i] + (xs[i + 1] - xs[i]) * u + out.tx * beyond * ds;
    out.z = zs[i] + (zs[i + 1] - zs[i]) * u + out.tz * beyond * ds;
    out.curvature = (hs[i + 1] - hs[i]) / ds;
    out.halfWidth = 2;
    return out;
  }
  return { at, length: last * ds };
}

/* ---------------------------------------------------------------------------
   The rider: samples at 240 Hz of a point following `line` at speed(t) over
   `height`, ballistic whenever the ground drops away faster than it can fall.
   --------------------------------------------------------------------------- */
function ride({ line, height, speed, seconds }) {
  const samples = [];
  const f = {};
  let s = 0, air = false, airTime = 0, vy = 0;
  line.at(0, f);
  let y = height(f.x, f.z);
  for (let i = 0; i <= Math.round(seconds / STEP); i++) {
    const v = speed(i * STEP, s);
    line.at(s, f);
    const ground = height(f.x, f.z);
    if (!air) y = ground;
    samples.push({
      x: f.x, y: y + BB, z: f.z, heading: f.heading, vx: f.tx * v, vy, vz: f.tz * v, v,
      s, mode: air ? 1 : 0, airTime, lean: Math.atan(v * v * f.curvature / G),
    });
    const x0 = f.x, z0 = f.z;
    s += v * STEP;
    line.at(s, f);
    const next = height(f.x, f.z);
    if (!air) {
      const follow = (next - ground) / STEP;
      // The ground ahead is lower than a free fall from here would reach.
      if (next < y + vy * STEP - 0.5 * G * STEP * STEP - 1e-4) {
        air = true;
        airTime = 0;
      } else {
        vy = follow;
      }
    }
    if (air) {
      vy -= G * STEP;
      y += vy * STEP;
      airTime += STEP;
      if (y <= next) {
        air = false;
        y = next;
        vy = (next - height(x0, z0)) / STEP;
      }
    }
  }
  return samples;
}

const quatOfHeading = (snap, heading) => {
  snap.qx = 0; snap.qz = 0;
  snap.qy = Math.sin(heading / 2);
  snap.qw = Math.cos(heading / 2);
};

/* The snapshot at time t, blended from the two samples around it the way
   main blends two physics states. `stage(snap, t)` may then rewrite it (a
   crash, a respawn). */
function snapshotAt(samples, t, snap, stage) {
  const g = Math.min(samples.length - 1.000001, t / STEP);
  const i = Math.floor(g), u = g - i;
  const a = samples[i], b = samples[i + 1];
  const lerp = (key) => a[key] + (b[key] - a[key]) * u;
  snap.epoch = 0;
  snap.px = lerp('x'); snap.py = lerp('y'); snap.pz = lerp('z');
  snap.vx = lerp('vx'); snap.vy = lerp('vy'); snap.vz = lerp('vz');
  snap.speed = Math.hypot(snap.vx, snap.vy, snap.vz);
  quatOfHeading(snap, lerp('heading'));
  snap.lean = lerp('lean');
  snap.s = lerp('s'); snap.d = 0;
  snap.mode = b.mode;
  snap.airTime = b.airTime;
  snap.contactF = snap.contactR = b.mode === 0 ? 1 : 0;
  snap.nx = 0; snap.ny = 1; snap.nz = 0;
  snap.ragdoll.fill(0);
  stage?.(snap, t);
  return snap;
}

/* ---------------------------------------------------------------------------
   A plain perspective camera: where a world point lands in the frame, as
   x and y in −1..1 (+x right, +y up), and how far in front of the lens it is.
   --------------------------------------------------------------------------- */
function project(pose, x, y, z, out) {
  let fx = pose.tx - pose.x, fy = pose.ty - pose.y, fz = pose.tz - pose.z;
  const fl = Math.hypot(fx, fy, fz);
  fx /= fl; fy /= fl; fz /= fl;
  // right = forward × up, for a camera that looks along its own −z with +y up
  let rx = -fz, rz = fx;
  const rl = Math.hypot(rx, rz);
  rx /= rl; rz /= rl;
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  // Positive roll tips the top of the frame to the left.
  const cos = Math.cos(pose.roll), sin = Math.sin(pose.roll);
  const dx = x - pose.x, dy = y - pose.y, dz = z - pose.z;
  const depth = dx * fx + dy * fy + dz * fz;
  const right = dx * rx + dz * rz, up = dx * ux + dy * uy + dz * uz;
  const tan = Math.tan((RENDER.fov + pose.widen) * Math.PI / 360);
  out.x = (right * cos + up * sin) / (depth * tan * ASPECT);
  out.y = (up * cos - right * sin) / (depth * tan);
  out.depth = depth;
  return out;
}

/* How far the ground stands above the straight line from a to b, at worst. */
function intrusion(height, ax, ay, az, bx, by, bz) {
  let worst = -Infinity;
  for (let i = 1; i < 32; i++) {
    const t = i / 32;
    worst = Math.max(worst, height(ax + (bx - ax) * t, az + (bz - az) * t) - (ay + (by - ay) * t));
  }
  return worst;
}

/* ---------------------------------------------------------------------------
   Films `samples` and returns what was measured. Options:
     dt        frame time (default 1/60)
     stage     (snap, t) rewrite of the snapshot (crashes, respawns)
     mode      main's game mode (default 'playing')
     subject   (snap) → [x, y, z] to hold in frame (default: the rider's hips)
     cuts      true when the scenario cuts on purpose (attract)
     record    array to push the lens position into, every frame
     each      (pose, snap, t) called every frame
   --------------------------------------------------------------------------- */
function film(name, world, samples, options = {}) {
  const { dt = 1 / 60, stage, mode = 'playing', cuts = false, record, quiet = false } = options;
  const chase = createChase(options.config ?? CAMERA, world);
  const snap = createSnapshot();
  const p = {};
  const seconds = (samples.length - 1) * STEP;
  const m = {
    name, frames: 0, maxAccel: 0, minClear: Infinity, maxX: 0, minY: Infinity, maxY: -Infinity,
    lookSeen: 0, lookFrames: 0, lookGap: 0, minDistance: Infinity, maxDistance: 0, maxLead: 0, insideX: 0,
  };
  let x1 = 0, y1 = 0, z1 = 0, x2 = 0, y2 = 0, z2 = 0, since = 0, epoch = null, hidden = 0;
  for (let frame = 0; frame * dt <= seconds + 1e-9; frame++) {
    const t = frame * dt;
    snapshotAt(samples, t, snap, stage);
    let pose;
    if (frame === 0) {
      chase.reset(snap);
      pose = chase.update(snap, 0, mode, false);
    } else {
      pose = chase.update(snap, dt, mode, false);
    }
    for (const key of Object.keys(pose)) assert.ok(Number.isFinite(pose[key]), `${name}: pose.${key} is finite at t=${t.toFixed(2)}`);
    record?.push([pose.x, pose.y, pose.z]);
    options.each?.(pose, snap, t);

    const clear = pose.y - world.height(pose.x, pose.z);
    m.minClear = Math.min(m.minClear, clear);

    const [sx, sy, sz] = options.subject?.(snap) ?? [snap.px, snap.py + 0.6, snap.pz];
    project(pose, sx, sy, sz, p);
    assert.ok(p.depth > 1, `${name}: rider in front of the lens at t=${t.toFixed(2)}`);
    if (Math.abs(p.x) > m.maxX) { m.maxX = Math.abs(p.x); m.maxXAt = t; }
    if (p.y < m.minY) { m.minY = p.y; m.minYAt = t; }
    m.maxY = Math.max(m.maxY, p.y);
    m.minDistance = Math.min(m.minDistance, pose.distance);
    m.maxDistance = Math.max(m.maxDistance, pose.distance);
    // Through a corner: positive when the rider sits toward the inside of the frame.
    const turning = options.turning?.(t) ?? 0;
    if (turning !== 0) { m.insideX += -p.x * turning; m.turnFrames = (m.turnFrames ?? 0) + 1; }

    if (snap.mode === 0 && mode === 'playing' && !options.noLook) {
      m.lookFrames++;
      project(pose, pose.lookX, pose.lookY, pose.lookZ, p);
      const seen = p.depth > 0 && Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.95
        && intrusion(world.height, pose.x, pose.y, pose.z, pose.lookX, pose.lookY, pose.lookZ) < 0;
      m.lookX = Math.max(m.lookX ?? 0, Math.abs(p.x));
      if (seen) m.lookSeen++;
      else m.lookLostAt ??= t;
      hidden = seen ? 0 : hidden + 1;
      m.lookGap = Math.max(m.lookGap, hidden);
    }

    // A reset or a cut is allowed to move the lens at once; nothing else is.
    if (snap.epoch !== epoch) { epoch = snap.epoch; since = 0; }
    if (since >= 2) {
      const accel = Math.hypot(pose.x - 2 * x1 + x2, pose.y - 2 * y1 + y2, pose.z - 2 * z1 + z2) / (dt * dt);
      if (!cuts || accel < 2000) {
        if (accel > m.maxAccel) { m.maxAccel = accel; m.maxAccelAt = t; }
      } else {
        m.cuts = (m.cuts ?? 0) + 1;
        since = 0;
      }
    }
    since++;
    x2 = x1; y2 = y1; z2 = z1;
    x1 = pose.x; y1 = pose.y; z1 = pose.z;
    m.frames++;
  }
  stats.push(m);
  if (quiet) return m;

  expect(m.minClear >= CAMERA.clearance - 1e-6, `${name}: lens ${m.minClear.toFixed(2)} m above the ground`);
  expect(m.maxX <= 0.6, `${name}: rider at ${m.maxX.toFixed(2)} of the half width (t=${m.maxXAt?.toFixed(2)})`);
  expect(m.minY >= -0.5 && m.maxY <= 0.5, `${name}: rider between ${m.minY.toFixed(2)} and ${m.maxY.toFixed(2)} of the half height`);
  expect(m.maxAccel < 60, `${name}: camera accelerates at ${m.maxAccel.toFixed(1)} m/s² (t=${m.maxAccelAt?.toFixed(2)})`);
  if (m.lookFrames) {
    /* Not every frame: for the moment the look point is passing the foot of
       a vertical step, no camera that stays with the rider can see it. */
    expect(m.lookSeen >= 0.97 * m.lookFrames && m.lookGap * dt <= 0.5,
      `${name}: look-ahead point hidden in ${m.lookFrames - m.lookSeen} of ${m.lookFrames} frames, ${(m.lookGap * dt).toFixed(2)} s at a stretch (first at t=${m.lookLostAt?.toFixed(2)})`);
  }
  checks += 5;
  return m;
}

/* ---------------------------------------------------------------------------
   Grounds
   --------------------------------------------------------------------------- */
const softplus = (u) => (u > 30 ? u : Math.log1p(Math.exp(u)));
const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const plane = (grade) => (x, z) => 2050 - grade * z;

const straight = planLine([{ len: 400 }]);
const worldOf = (height, line) => ({ height, trail: line.at });

/* 1. Straight down a 20% slope, from walking pace to 61 km/h. */
{
  const height = plane(0.2);
  const samples = ride({ line: straight, height, speed: (t) => Math.min(17, 2 + 2.5 * t), seconds: 12 });
  const m = film('straight descent', worldOf(height, straight), samples);
  // Settled at speed: the full boom, and the lens widened by all of fovGain.
  expect(Math.abs(m.maxDistance - Math.hypot(CAMERA.back + CAMERA.backPull, CAMERA.height - BB + 0.2 * (CAMERA.back + CAMERA.backPull))) < 0.4,
    `straight descent: boom ${m.maxDistance.toFixed(2)} m at speed`);
  expect(m.maxAccel < 8, `straight descent: steady riding moves the camera gently (${m.maxAccel.toFixed(1)} m/s²)`);
  checks += 2;
}

/* 2. An S of two hairpins, 7 m radius at 8 m/s, across a 6% slope. */
const hairpins = planLine([{ len: 40 }, { radius: 7, angle: 2.6 }, { len: 14 }, { radius: 7, angle: -2.6 }, { len: 60 }]);
const hairpinRide = () => ride({ line: hairpins, height: plane(0.06), speed: () => 8, seconds: 17 });
{
  const height = plane(0.06);
  // Left through the first arc (s 40..58.2), right through the second (s 72.2..90.4).
  const turning = (t) => (t > 5.5 && t < 7 ? 1 : t > 9.5 && t < 11 ? -1 : 0);
  const m = film('hairpins', worldOf(height, hairpins), hairpinRide(), { turning });
  expect(m.insideX > 0, 'hairpins: the bike swings to the inside of the frame');
  checks++;
  // The same corner with no trail to read, as off the course.
  film('hairpins, no trail', { height }, hairpinRide());
}

/* 3. A crest into a 45% chute, ridden slowly enough to stay on the ground,
      then a 1.5 m step ridden off at the same speed. */
const chute = (x, z) => 2050 - 0.05 * z - 0.4 * 2 * softplus((z - 44) / 2) + 0.35 * 2.5 * softplus((z - 75) / 2.5)
  - 1.5 * smooth(110, 110.3, z);
{
  const samples = ride({ line: straight, height: chute, speed: () => 8, seconds: 18 });
  expect(samples.some((sample) => sample.mode === 1 && sample.airTime > 0.3), 'the step is flown');
  film('crest and drop', worldOf(chute, straight), samples);
}

/* 4. A tabletop on a 10% slope: a 1.2 m lip, hit at 11 m/s. */
const table = (x, z) => 2050 - 0.1 * z + 1.2 * smooth(40, 44.5, z) - 1.2 * smooth(51, 58, z);
const tableRide = () => ride({ line: straight, height: table, speed: () => 11, seconds: 9 });
{
  const samples = tableRide();
  const air = Math.max(...samples.map((sample) => sample.airTime));
  expect(air > 0.5, `the tabletop is jumped (${air.toFixed(2)} s)`);
  film('jump', worldOf(table, straight), samples);
}

/* 5. Stops. Braking at more than a tyre can give, then standing still; and
      the worst case, 13 m/s to nothing in one physics step with no crash. */
{
  const height = plane(0.15);
  /* 15 m/s to a stop at 8 m/s², then standing: the springs' lag must not
     carry the lens in toward the rider and back out once the bike is still. */
  const braking = ride({ line: straight, height, speed: (t) => Math.max(0, Math.min(15, 15 - 8 * (t - 2))), seconds: 8 });
  let closest = Infinity;
  const stop = 2 + 15 / 8;
  const m = film('hard braking', worldOf(height, straight), braking, {
    each: (pose, snap, t) => { if (t > 2 && t < stop + 2) closest = Math.min(closest, pose.distance); },
  });
  const rest = Math.hypot(CAMERA.back, CAMERA.height - BB + 0.15 * CAMERA.back);
  expect(closest > rest - 0.15, `hard braking: the lens closes to ${closest.toFixed(2)} m of a ${rest.toFixed(2)} m boom`);
  checks++;
  void m;
  const dead = ride({ line: straight, height, speed: (t) => (t < 3 ? 13 : 0), seconds: 7 });
  film('dead stop', worldOf(height, straight), dead);
}

/* 6. A crash at 13 m/s on a 15% slope. The rider is thrown ahead, lands and
      slides to rest; the bike cartwheels off to the left. Then the respawn,
      30 m further down and facing another way. */
function crashStage({ at, until, stopDead = false }) {
  const height = plane(0.15);
  const from = createSnapshot();
  let taken = false;
  return (snap, t) => {
    if (t < at) return;
    if (t >= until) {
      // Back on the trail, elsewhere: main resets the bike and the epoch moves on.
      const since = t - until;
      snap.epoch = 1;
      snap.mode = 0;
      const heading = 0.9;
      snap.vx = Math.sin(heading) * 9; snap.vz = Math.cos(heading) * 9;
      snap.px = 20 + snap.vx * since; snap.pz = 120 + snap.vz * since;
      snap.py = height(snap.px, snap.pz) + BB;
      snap.vy = -0.15 * snap.vz;
      snap.speed = 9;
      quatOfHeading(snap, heading);
      snap.s = snap.pz; snap.d = 0;
      snap.contactF = snap.contactR = 1;
      return;
    }
    if (!taken) {
      taken = true;
      Object.assign(from, snap, { ragdoll: from.ragdoll });
    }
    const since = t - at;
    snap.mode = 2;
    snap.contactF = snap.contactR = 0;
    /* Torso: off the bike at the bike's speed and 3 m/s upward, then sliding
       at 7 m/s² once down; or stopped dead by a tree 0.3 s in. */
    const flight = stopDead ? Math.min(since, 0.3) : since;
    let tx = from.px + from.vx * flight, tz = from.pz + from.vz * flight;
    let ty = from.py + 0.55 + (from.vy + 3) * flight - 0.5 * G * flight * flight;
    const floor = height(tx, tz) + 0.15;
    if (ty < floor && !stopDead) {
      // Time of touchdown, from the same parabola against the falling slope.
      const a = 0.5 * G, b = -(3), c0 = -(0.55 - 0.15);
      const down = (-b + Math.sqrt(b * b - 4 * a * c0)) / (2 * a);
      const slide = Math.min(since - down, 13 / 7);
      const run = 13 * down + 13 * slide - 0.5 * 7 * slide * slide;
      tx = from.px + (from.vx / 13) * run * 0.99;
      tz = from.pz + (from.vz / 13) * run * 0.99;
      ty = height(tx, tz) + 0.15;
    }
    snap.ragdoll[7] = tx; snap.ragdoll[8] = Math.max(ty, floor); snap.ragdoll[9] = tz;
    snap.ragdoll[13] = 1;
    // Bike: cartwheeling after the rider, ending to the left, three metres short or past the tree.
    const part = Math.min(1, since / 1.5);
    snap.px = tx + (stopDead ? 1.8 : 2.2) * part; snap.pz = tz + (stopDead ? 1 : -2.4) * part;
    snap.py = height(snap.px, snap.pz) + BB + Math.abs(Math.sin(since * 6)) * 0.5 * Math.max(0, 1 - since / 2);
    snap.vx = 0; snap.vz = 0; snap.vy = 0;
    snap.speed = 5;
    snap.lean = 1.2;
    snap.qx = Math.sin(since * 4); snap.qw = Math.cos(since * 4); snap.qy = 0; snap.qz = 0;
  };
}
{
  const height = plane(0.15);
  const world = { height };
  const samples = ride({ line: straight, height, speed: () => 13, seconds: 9 });
  const torso = (snap) => (snap.mode === 2 ? [snap.ragdoll[7], snap.ragdoll[8], snap.ragdoll[9]] : [snap.px, snap.py + 0.6, snap.pz]);
  const p = {};

  for (const stopDead of [false, true]) {
    const name = stopDead ? 'crash into a tree' : 'crash and respawn';
    const stage = crashStage({ at: 2.5, until: 6, stopDead });
    const chase = createChase(CAMERA, world);
    // The bike too, loosely: it is the smaller half of the story.
    let bikeSeen = 0, crashFrames = 0, firstAfter = null;
    const snap = createSnapshot();
    chase.reset(snapshotAt(samples, 0, snap, stage));
    for (let frame = 1; frame <= 9 * 60; frame++) {
      const pose = chase.update(snapshotAt(samples, frame / 60, snap, stage), 1 / 60, 'crash', false);
      if (snap.mode === 2) {
        crashFrames++;
        project(pose, snap.px, snap.py, snap.pz, p);
        if (p.depth > 0 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1) bikeSeen++;
      } else if (snap.epoch === 1 && firstAfter === null) {
        // The first frame after the respawn is already the chase shot.
        const behind = (snap.px - pose.x) * snap.vx / 9 + (snap.pz - pose.z) * snap.vz / 9;
        firstAfter = { behind, distance: pose.distance };
      }
    }
    expect(bikeSeen / crashFrames > 0.9, `${name}: the bike is in frame for ${(100 * bikeSeen / crashFrames).toFixed(0)}% of the crash`);
    expect(Math.abs(firstAfter.behind - CAMERA.back - CAMERA.backPull * 9 / CAMERA.speedRef) < 0.3,
      `${name}: the respawn puts the lens ${firstAfter.behind.toFixed(2)} m behind the bike at once`);
    checks += 2;
    const m = film(name, world, samples, { stage, subject: torso, mode: 'crash' });
    m.bikeSeen = bikeSeen / crashFrames;
  }
}

/* 7. The course itself, on its Wave 0 slope: every berm, roller, the
      tabletop, the step-down and the drop, at a pace that flies them. */
{
  const track = buildTrack(COURSE);
  const ground = createGround(track, flatDem({}));
  const hint = { s: 0 };
  const height = (x, z) => ground.height(x, z, hint);
  const line = { at: track.frameAt };
  const from = track.startS;
  const pace = (t, s) => {
    const k = Math.abs(track.frameAt(from + s + 6, {}).curvature);
    return Math.max(5, Math.min(13, Math.sqrt(7 / Math.max(k, 1e-3))));
  };
  // Smoothed, as no rider changes speed in a step.
  let v = 6;
  const speed = (t, s) => (v += (pace(t, s) - v) * 0.01);
  const course = { at: (s, out) => track.frameAt(from + s, out) };
  // Long enough at the slowest pace; cut a little past the finish line, as the run ends there.
  let samples = ride({ line: course, height, speed, seconds: (track.finishS - from) / 8 });
  for (const sample of samples) sample.s += from;
  const end = samples.findIndex((sample) => sample.s > track.finishS + 20);
  if (end > 0) samples = samples.slice(0, end);
  if (process.argv.includes('--course')) {
    for (const t of process.argv.slice(process.argv.indexOf('--course') + 1).map(Number)) {
      const q = samples[Math.round(t / STEP)];
      console.log(`t ${t}: s ${q.s.toFixed(1)} v ${q.v.toFixed(1)} mode ${q.mode} air ${q.airTime.toFixed(2)} y-ground ${(q.y - BB - height(q.x, q.z)).toFixed(2)}`);
    }
  }
  expect(samples.at(-1).s > track.finishS - 40, `the course is ridden to its end (s=${samples.at(-1).s.toFixed(0)})`);
  film('the course', { height, trail: track.frameAt }, samples);
  void line;
}

/* 7b. Walking pace through a 5.5 m switchback (the larch hairpins), and
       rolling backwards after stalling on a rise: below headingSpeed, and
       against the bike's nose, the velocity is no guide to where to look. */
{
  const height = plane(0.15);
  const pin = planLine([{ len: 20 }, { radius: 5.5, angle: -140 * Math.PI / 180 }, { len: 25 }], Math.PI / 4);
  const ahead = {}, p = {};
  for (const v of [0.8, 1.5]) {
    const samples = ride({ line: pin, height, speed: () => v, seconds: (pin.length - 3) / v });
    let seen = 0, frames = 0, exit = 0;
    const each = (pose, snap, t) => {
      // The trail 8 m on is on screen, and once out of the corner the lens looks down it.
      pin.at(snap.s + 8, ahead);
      project(pose, ahead.x, height(ahead.x, ahead.z), ahead.z, p);
      frames++;
      if (p.depth > 0 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1) seen++;
      if (snap.s > 20 + 5.5 * 140 * Math.PI / 180 + 8) {
        pin.at(snap.s, ahead);
        const fx = pose.tx - pose.x, fz = pose.tz - pose.z;
        exit = Math.max(exit, Math.acos(Math.min(1, (fx * ahead.tx + fz * ahead.tz) / Math.hypot(fx, fz))));
      }
    };
    film(`switchback at ${v} m/s`, { height, trail: pin.at }, samples, { each });
    expect(seen > 0.8 * frames, `switchback at ${v} m/s: the trail 8 m ahead on screen in ${seen} of ${frames} frames`);
    expect(exit < 0.2, `switchback at ${v} m/s: ${(exit * 180 / Math.PI).toFixed(0)}° off the trail after the corner`);
    checks += 2;
  }

  // Up a 10% rise at 6 m/s, stalling, then rolling back down it at 3 m/s, nose still up the hill.
  const rise = (x, z) => 2050 + 0.1 * z;
  const back = ride({ line: straight, height: rise, speed: (t) => Math.max(-3, 6 - 2.5 * t), seconds: 7 });
  let lens = -Infinity;
  const m = film('rolling backwards', { height: rise, trail: straight.at }, back, {
    noLook: true,
    each: (pose, snap) => { lens = Math.max(lens, pose.z - snap.pz); },
  });
  expect(m.maxAccel < 10, `rolling backwards: the camera is not swung round (${m.maxAccel.toFixed(1)} m/s²)`);
  expect(lens < -4, `rolling backwards: the lens stays behind the nose (${lens.toFixed(2)} m)`);
  checks += 2;
}

/* 8. The same shot at 30, 60 and 120 frames a second. */
for (const [name, world, samples] of [
  ['hairpins', worldOf(plane(0.06), hairpins), hairpinRide()],
  ['jump', worldOf(table, straight), tableRide()],
]) {
  const runs = [1 / 30, 1 / 60, 1 / 120].map((dt) => {
    const record = [];
    film(`${name} at ${Math.round(1 / dt)} Hz`, world, samples, { dt, record, quiet: true });
    return record;
  });
  let worst = 0;
  for (let i = 0; i < runs[0].length; i++) {
    for (const [other, every] of [[runs[1], 2], [runs[2], 4]]) {
      const a = runs[0][i], b = other[i * every];
      worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
  }
  stats.push({ name: `${name}: 30 / 60 / 120 Hz apart by`, worst });
  expect(worst < 0.05, `${name}: frame rates film the same path (${(worst * 100).toFixed(1)} cm apart)`);
  checks++;
}

/* 9. Shake, and the wish for less motion. */
{
  const height = plane(0.1);
  const world = worldOf(height, straight);
  const samples = ride({ line: hairpins, height, speed: () => 9, seconds: 8 });
  const snap = createSnapshot();
  const chase = createChase(CAMERA, world);
  const calm = createChase(CAMERA, world);
  chase.reset(snapshotAt(samples, 0, snap));
  calm.reset(snap);
  let rolled = 0, shaken = 0, buzzed = 0;
  for (let frame = 1; frame <= 8 * 60; frame++) {
    snapshotAt(samples, frame / 60, snap);
    snap.surfaceF = 5;
    if (frame === 120) {
      chase.shake(1);
      calm.shake(1);
    }
    const pose = chase.update(snap, 1 / 60, 'playing', false);
    const size = Math.max(Math.abs(pose.shakeX), Math.abs(pose.shakeY), Math.abs(pose.shakeZ));
    expect(size <= CAMERA.shake.angle + CAMERA.vibration + 1e-9, 'shake stays within its angle');
    expect(Math.abs(pose.roll) <= CAMERA.rollMax + 1e-9, 'roll stays within a few degrees');
    rolled = Math.max(rolled, Math.abs(pose.roll));
    if (frame > 120 && frame < 150) shaken = Math.max(shaken, size);
    if (frame > 300) {
      buzzed = Math.max(buzzed, size);
      expect(size <= CAMERA.vibration * 1.01, 'an impact has drained away within three seconds');
    }
    const still = calm.update(snap, 1 / 60, 'playing', true);
    assert.equal(still.roll, 0, 'reduced motion: level horizon');
    assert.equal(still.widen, 0, 'reduced motion: a steady lens');
    assert.equal(Math.abs(still.shakeX) + Math.abs(still.shakeY) + Math.abs(still.shakeZ), 0, 'reduced motion: no shake');
    expect(Math.hypot(still.x - pose.x, still.y - pose.y, still.z - pose.z) < 1e-9, 'reduced motion films from the same place');
  }
  expect(rolled > 0.02, 'the frame tips into a corner');
  expect(shaken > CAMERA.shake.angle * 0.3, 'an impact shakes the frame');
  expect(buzzed > 0, 'rock buzzes the frame at speed');
  checks += 8;

  // A landing shakes without being told to: the tabletop of scenario 4.
  const jumper = createChase(CAMERA, worldOf(table, straight));
  const jump = tableRide();
  let landed = 0;
  jumper.reset(snapshotAt(jump, 0, snap));
  for (let frame = 1; frame <= 9 * 60; frame++) {
    const pose = jumper.update(snapshotAt(jump, frame / 60, snap), 1 / 60, 'playing', false);
    snap.surfaceF = 8;
    landed = Math.max(landed, Math.abs(pose.shakeX));
  }
  expect(landed > 0.0005, `a landing shakes the frame (${landed.toFixed(4)} rad)`);
  checks++;
}

/* 9b. Reduced motion in a crash: no drift round the fall. And one snapshot
       with a NaN in it is held over, not fed to the springs. */
{
  const height = plane(0.15);
  const samples = ride({ line: straight, height, speed: () => 13, seconds: 10 });
  const stage = crashStage({ at: 2, until: 99 });
  const snap = createSnapshot();
  const calm = createChase(CAMERA, { height });
  calm.reset(snapshotAt(samples, 0, snap, stage));
  let turned = 0, first = null;
  for (let frame = 1; frame <= 10 * 60; frame++) {
    const pose = calm.update(snapshotAt(samples, frame / 60, snap, stage), 1 / 60, 'crash', true);
    // Rider and bike lie still from 4.5 s; once the springs have settled on them, nothing should circle.
    if (frame / 60 > 7) {
      first ??= [pose.x, pose.z];
      turned = Math.max(turned, Math.hypot(pose.x - first[0], pose.z - first[1]));
    }
  }
  expect(turned < 0.05, `reduced motion: the lens drifts ${turned.toFixed(2)} m round a crash`);

  const chase = createChase(CAMERA, worldOf(height, straight));
  chase.reset(snapshotAt(samples, 0, snap));
  for (let frame = 1; frame <= 120; frame++) {
    snapshotAt(samples, frame / 60, snap);
    if (frame === 60) snap.speed = NaN;
    const pose = chase.update(snap, 1 / 60, 'playing', false);
    for (const key of Object.keys(pose)) assert.ok(Number.isFinite(pose[key]), `NaN snapshot: pose.${key} finite at frame ${frame}`);
  }
  checks += 2;
}

/* 10. The title screen: the chase, cut to a side-on shot, cut back. */
{
  const height = plane(0.12);
  const samples = ride({ line: hairpins, height, speed: () => 9, seconds: 15 });
  const m = film('attract', worldOf(height, hairpins), samples, { mode: 'attract', cuts: true, noLook: true });
  expect(m.cuts >= 1, `attract: the shot is cut, not blended (${m.cuts} cuts)`);
  expect(m.maxDistance > CAMERA.attract.side * 0.9, 'attract: the side-on shot stands off to the side');
  checks += 2;
}

/* 11. A boulder where the lens wants to be. */
{
  const height = plane(0.1);
  // One cylinder beside the line, with the query of DESIGN §3.5.
  const rock = { x: 0.3, z: 60, r: 1.2, top: 2100 };
  let inside = 0;
  const solids = {
    query(x, y, z, r, out) {
      const dx = x - rock.x, dz = z - rock.z;
      const gap = Math.hypot(dx, dz);
      if (y > rock.top || gap >= rock.r + r) return 0;
      out[0] = dx / gap; out[1] = dz / gap; out[2] = rock.r + r - gap; out[3] = 0; out[4] = rock.top;
      return 1;
    },
  };
  const world = { height, trail: straight.at, solids };
  const samples = ride({ line: straight, height, speed: () => 10, seconds: 10 });
  const record = [];
  // Its stage shifts the rider a metre left of the rock, as a rider would go.
  const m = film('boulder', world, samples, { record, stage: (snap) => { snap.px += 1.6; snap.d = 1.6; } });
  for (const [x, , z] of record) if (Math.hypot(x - rock.x, z - rock.z) < rock.r) inside++;
  assert.equal(inside, 0, 'boulder: the lens never enters a solid');
  checks++;
  void m;
}

if (process.argv.includes('--stats')) {
  for (const m of stats) {
    if (m.worst !== undefined) { console.log(`${m.name} ${(m.worst * 100).toFixed(2)} cm`); continue; }
    console.log(`${m.name.padEnd(22)} accel ${m.maxAccel.toFixed(1).padStart(5)} @${(m.maxAccelAt ?? 0).toFixed(2)}  clear ${m.minClear.toFixed(2)}`
      + `  x ${m.maxX.toFixed(2)} @${(m.maxXAt ?? 0).toFixed(2)}  y ${m.minY.toFixed(2)}@${(m.minYAt ?? 0).toFixed(2)}..${m.maxY.toFixed(2)}`
      + `  boom ${m.minDistance.toFixed(1)}..${m.maxDistance.toFixed(1)}  look ${m.lookSeen}/${m.lookFrames}`
      + (m.lookLostAt !== undefined ? ` lost@${m.lookLostAt.toFixed(2)}` : '')
      + (m.lookX ? `  lookx ${m.lookX.toFixed(2)}` : '') + (m.insideX ? `  inside ${(m.insideX / m.turnFrames).toFixed(3)}` : '') + (m.bikeSeen !== undefined ? `  bike ${(m.bikeSeen * 100).toFixed(0)}%` : ''));
  }
}
assert.equal(failures.length, 0, [...new Set(failures)].slice(0, 20).join('\n'));
console.log(`camera-check: ok (${checks} checks over ${stats.filter((m) => m.frames).length} filmed scenarios)`);
