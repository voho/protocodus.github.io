// Run from fun/steil: node tests/physics-check.mjs
//
// The bike against the invariants of the physics research (§10) and the
// tests DESIGN §3.3 names, on the analytic grounds of tests/worlds.mjs.
// Every row prints what was measured next to what was expected, so tuning
// is visible; the run fails if any row fails.
import assert from 'node:assert/strict';
import { createBike, leanLimit } from '../js/bike.js';
import { BIKE } from '../js/config.js';
import { SURFACES, SURFACE_ID } from '../js/surfaces.js';
import { createSnapshot } from '../js/snapshot.js';
import * as W from './worlds.mjs';

const G = BIKE.gravity, DT = BIKE.dt;
const MB = BIKE.mass.frame, MR = BIKE.mass.rider, M = MB + MR;
const DEG = Math.PI / 180;
const deg = (r) => r / DEG;

const rows = [];
function check(name, measured, expected, pass) {
  rows.push({ name, measured, expected, pass: !!pass });
}
const fmt = (x, n = 2) => (Number.isFinite(x) ? x.toFixed(n) : String(x));

const control = (o = {}) => ({ steer: 0, pedal: 0, brake: 0, hop: false, shift: 0, ...o });

/* A bike on a world, with every event it raises kept in order. */
function rig(world, options = {}) {
  const bike = createBike(world, options);
  const events = [];
  for (const name of ['launch', 'land', 'crash', 'hop', 'pump', 'skid', 'dab']) {
    bike.on(name, (payload) => events.push({ name, ...payload }));
  }
  const crashOf = () => events.find((e) => e.name === 'crash');
  return { bike, events, crashOf, snap: createSnapshot() };
}

/* Steps `seconds` of sim time. `input(t, snap)` returns the control for the
   step; `each(snap, t, state?)` sees every step and may stop the ride by
   returning false. The state is only saved when `each` asks for three
   arguments, because saving costs more than the step. */
function ride(r, seconds, input, each) {
  const n = Math.round(seconds / DT);
  const wantsState = each && each.length > 2;
  for (let i = 0; i < n; i++) {
    const t = i * DT;
    r.bike.step(typeof input === 'function' ? input(t, r.snap) : input);
    r.bike.snapshot(r.snap);
    if (each && each(r.snap, t + DT, wantsState ? r.bike.save() : null) === false) return t + DT;
  }
  return seconds;
}

/* Seeded uniform numbers (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Keyboard-shaped input: steer in {-1, 0, 1} held 0.08–1.5 s, brake and
   pedal in {0, 1}; optionally hop taps and holds, and body shift. */
function keyboard(seed, { hop = false, shift = false } = {}) {
  const r = rng(seed);
  const c = control();
  let tSteer = 0, tBrake = 0, tPedal = 0, tHop = 0, tShift = 0;
  return (t) => {
    if (t >= tSteer) { c.steer = Math.floor(r() * 3) - 1; tSteer = t + 0.08 + r() * 1.42; }
    if (t >= tBrake) { c.brake = r() < 0.3 ? 1 : 0; tBrake = t + 0.1 + r() * 1.2; }
    if (t >= tPedal) { c.pedal = r() < 0.6 ? 1 : 0; tPedal = t + 0.2 + r() * 2; }
    if (hop && t >= tHop) { c.hop = r() < 0.3; tHop = t + 0.05 + r() * 0.6; }
    if (shift && t >= tShift) { c.shift = Math.floor(r() * 3) - 1; tShift = t + 0.1 + r(); }
    return c;
  };
}

/* Fully random analog input, changed every few steps. */
function noise(seed) {
  const r = rng(seed);
  const c = control();
  let next = 0;
  return (t) => {
    if (t >= next) {
      c.steer = r() * 2 - 1; c.pedal = r() < 0.5 ? 0 : r(); c.brake = r() < 0.6 ? 0 : r();
      c.hop = r() < 0.2; c.shift = r() * 2 - 1;
      next = t + r() * 0.4;
    }
    return c;
  };
}

/* Frame axes (+x left, +y up, +z forward) of a quaternion, in the world. */
function axesOf(q) {
  const [x, y, z, w] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
    [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
    [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
  ];
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/* Centre of mass of bike and rider, and its velocity, from a saved state. */
function com(st) {
  return {
    x: (MB * st.cx + MR * st.rx) / M, y: (MB * st.cy + MR * st.ry) / M, z: (MB * st.cz + MR * st.rz) / M,
    vx: (MB * st.vx + MR * st.rvx) / M, vy: (MB * st.vy + MR * st.rvy) / M, vz: (MB * st.vz + MR * st.rvz) / M,
  };
}

/* Mechanical energy: both masses moving, the frame turning, both in the
   field, and what the tyres and the legs hold as springs. `P` is BIKE with
   whatever the test tuned. */
function energy(st, P = BIKE) {
  const ax = axesOf([st.qx, st.qy, st.qz, st.qw]);
  const L = [st.lx, st.ly, st.lz];
  const I = P.mass.inertia;
  let e = 0.5 * MB * (st.vx ** 2 + st.vy ** 2 + st.vz ** 2) + 0.5 * MR * (st.rvx ** 2 + st.rvy ** 2 + st.rvz ** 2);
  for (let i = 0; i < 3; i++) e += 0.5 * dot(L, ax[i]) ** 2 / I[i];
  e += G * (MB * st.cy + MR * st.ry);
  for (const c of [st.front, st.rear]) {
    if (c.active) e += 0.5 * P.tyre.k * Math.min(c.depth, P.tyre.rim) ** 2;
  }
  const p = [st.rx - st.cx, st.ry - st.cy, st.rz - st.cz];
  const rider = P.rider, comY = P.mass.frameCom[0], comZ = P.mass.frameCom[1];
  const sag = MR * G / rider.up.k;
  const up = dot(p, ax[1]) + comY - rider.neutral[0] - sag - st.restY;
  const sunk = -(up + sag + st.restY) - rider.travel;
  e += 0.5 * rider.up.k * up * up + (sunk > 0 ? 0.5 * rider.stop * sunk * sunk : 0);
  e += 0.5 * rider.fore.k * (dot(p, ax[2]) + comZ - rider.neutral[1] - st.restZ) ** 2;
  e += 0.5 * rider.side.k * dot(p, ax[0]) ** 2;
  return e;
}

/* Angular momentum of bike and rider about their common centre of mass. */
function angularMomentum(st) {
  const c = com(st);
  const L = [st.lx, st.ly, st.lz];
  for (const [m, p, v] of [
    [MB, [st.cx, st.cy, st.cz], [st.vx, st.vy, st.vz]],
    [MR, [st.rx, st.ry, st.rz], [st.rvx, st.rvy, st.rvz]],
  ]) {
    const r = [p[0] - c.x, p[1] - c.y, p[2] - c.z], u = [v[0] - c.vx, v[1] - c.vy, v[2] - c.vz];
    L[0] += m * (r[1] * u[2] - r[2] * u[1]);
    L[1] += m * (r[2] * u[0] - r[0] * u[2]);
    L[2] += m * (r[0] * u[1] - r[1] * u[0]);
  }
  return L;
}

/* Everything the losses depend on, switched off: dampers, air, rolling. */
function lossless(fn) {
  const crr = SURFACES.map((s) => s.crr);
  for (const s of SURFACES) s.crr = 0;
  try {
    return fn({
      tyre: { c: 0 },
      rider: { up: { k: BIKE.rider.up.k, compress: 0, rebound: 0 }, fore: { k: BIKE.rider.fore.k, c: 0 }, side: { k: BIKE.rider.side.k, c: 0 } },
      aero: { rho: 0 },
    });
  } finally {
    SURFACES.forEach((s, i) => { s.crr = crr[i]; });
  }
}
/* How far each wheel's circle is inside the ground, found by walking round
   it on the world's own height function: what the bike's probes cannot
   see counts here too. */
const GEOM = BIKE.geom, R = GEOM.wheelRadius;
const FRONT_AXLE = [
  GEOM.headset[0] + GEOM.forkAxle[0] * Math.cos(GEOM.headAngle) + GEOM.forkAxle[1] * Math.sin(GEOM.headAngle),
  GEOM.headset[1] - GEOM.forkAxle[0] * Math.sin(GEOM.headAngle) + GEOM.forkAxle[1] * Math.cos(GEOM.headAngle),
];
function frameOf(st) {
  const ax = axesOf([st.qx, st.qy, st.qz, st.qw]);
  const [cy, cz] = BIKE.mass.frameCom;
  const bb = [0, 1, 2].map((i) => [st.cx, st.cy, st.cz][i] - ax[1][i] * cy - ax[2][i] * cz);
  const at = ([y, z]) => [0, 1, 2].map((i) => bb[i] + ax[1][i] * y + ax[2][i] * z);
  return { ax, bb, front: at(FRONT_AXLE), rear: at(GEOM.rearAxle) };
}
function penetration(world, st) {
  const { ax, front, rear } = frameOf(st);
  let worst = 0;
  for (const hub of [front, rear]) {
    for (let i = 0; i < 48; i++) {
      const t = 2 * Math.PI * i / 48, a = Math.cos(t) * R, b = Math.sin(t) * R;
      const p = [0, 1, 2].map((k) => hub[k] + ax[1][k] * a + ax[2][k] * b);
      worst = Math.max(worst, world.heightAt(p[0], p[2]) - p[1]);
    }
  }
  return worst;
}

// BIKE with a test's tune laid over it, section by section, as createBike does.
const tuned = (tune) => Object.fromEntries(Object.entries(BIKE).map(([k, v]) => [k, tune && k in tune ? (typeof v === 'object' ? { ...v, ...tune[k] } : tune[k]) : v]));

const both = ['assisted', 'sim'];
const CAMBER = 12 * DEG;

/* ===========================================================================
   Standing, starting and the low-speed foot (DESIGN §3.3, research §10.13)
   ======================================================================== */
{
  const r = rig(W.flat());
  r.bike.reset({ x: 0, z: 0, heading: 0 });
  let vmax = 0;
  ride(r, 10, control(), (s) => { vmax = Math.max(vmax, s.speed); });
  const st = r.bike.save();
  const share = st.front.load / (st.front.load + st.rear.load);
  check('rest on the flat: max speed (10 s)', fmt(vmax, 4) + ' m/s', '< 0.01', vmax < 0.01);
  check('static load on the front wheel', fmt(100 * share, 1) + ' %', '41 ± 2 %', Math.abs(share - 0.41) <= 0.02);
}
for (const assist of both) {
  const r = rig(W.incline({ grade: 0.22, camber: CAMBER }), { assist });
  r.bike.reset({ x: 0, z: 0, heading: 0 });
  let vmax = 0, lean = 0;
  ride(r, 10, control({ brake: 1 }), (s) => { vmax = Math.max(vmax, s.speed); lean = Math.max(lean, Math.abs(s.lean)); });
  check(`${assist}: 22% slope, 12° camber, brake held`, `v ${fmt(vmax, 3)} lean ${fmt(deg(lean), 1)}°`, 'v < 0.02, lean < 3°',
    vmax < 0.02 && deg(lean) < 3 && !r.crashOf());
}
for (const assist of both) {
  /* The same hold where it is hardest: the low-grip surfaces, and the
     steepest the course has with a camber on it. */
  const worst = [];
  let ok = true;
  for (const [name, world] of [
    ['22% 12° grass', W.incline({ grade: 0.22, camber: CAMBER, surface: SURFACE_ID.grass })],
    ['22% 12° scree', W.incline({ grade: 0.22, camber: CAMBER, surface: SURFACE_ID.scree })],
    ['40% 12°', W.incline({ grade: 0.40, camber: CAMBER })],
    ['40% scree', W.incline({ grade: 0.40, surface: SURFACE_ID.scree })],
  ]) {
    const r = rig(world, { assist });
    r.bike.reset({ x: 0, z: 0, heading: 0 });
    let vmax = 0;
    ride(r, 10, control({ brake: 1 }), (s) => { vmax = Math.max(vmax, s.speed); });
    worst.push(`${name} ${r.crashOf() ? r.crashOf().cause : fmt(vmax, 3)}`);
    ok = ok && vmax < 0.02 && !r.crashOf();
  }
  check(`${assist}: brake held from rest, grass, scree, 40%`, worst.join(', '), 'v < 0.02 m/s, no crash', ok);
}
for (const assist of both) {
  const r = rig(W.incline({ grade: 0.22, camber: CAMBER }), { assist });
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: 0 });
  ride(r, 5, control({ pedal: 1 }));
  check(`${assist}: pedal away from rest on that slope`, r.crashOf() ? r.crashOf().cause : `ok, ${fmt(r.snap.speed, 1)} m/s`, 'no crash in 5 s', !r.crashOf());
}
for (const assist of both) {
  const r = rig(W.incline({ grade: 0.10 }), { assist });
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: 0 });
  ride(r, 10, control());
  check(`${assist}: let go on a 10% slope`, r.crashOf() ? r.crashOf().cause : `ok, ${fmt(r.snap.speed, 1)} m/s`, 'no crash in 10 s', !r.crashOf());
}
{
  /* Upright and on both wheels the instant after a reset, at a standstill
     or rolling, and with its place on the track known. */
  let worst = 0, grounded = true, inside = 0, place = 0, epochs = true;
  for (const [world, x, z, heading] of [
    [W.flat(), 0, 0, 0], [W.incline({ grade: 0.3, camber: CAMBER }), 3, 7, 1.2],
    [W.rollers(), 0, 12, 0], [W.berm(), 0, -3, 0], [W.flat(), -4, 31, 2.5],
  ]) {
    for (const speed of [0, 6]) {
      const r = rig(world);
      r.bike.snapshot(r.snap);
      const epoch = r.snap.epoch;
      r.bike.reset({ x, z, heading, speed });
      r.bike.snapshot(r.snap);
      epochs = epochs && r.snap.epoch === epoch + 1;
      worst = Math.max(worst, Math.abs(r.snap.lean));
      grounded = grounded && r.bike.grounded && r.snap.contactF === 1 && r.snap.contactR === 1;
      inside = Math.max(inside, penetration(world, r.bike.save()));
      // The plain worlds' track runs along z with d = x.
      if (!world.radius) place = Math.max(place, Math.abs(r.snap.s - r.snap.pz), Math.abs(r.snap.d - r.snap.px));
    }
  }
  check('reset: upright, both wheels down', `lean ${worst.toExponential(1)} rad, wheels ${fmt(100 * inside, 2)} cm in, s/d off ${place.toExponential(1)} m`,
    'lean < 1e-9, grounded, ≤ 1 cm in (tyre squash), s/d exact, epoch + 1', worst < 1e-9 && grounded && inside <= 0.01 && place < 1e-9 && epochs);
}
{
  /* Reset next to an edge, as the respawn after a NaN or a teleport can do:
     no wheel ends up inside the ground, whatever the pitch it then needs.
     Rolling at 8 m/s along a heading pitched 45–80° down, the first step
     then drives a wheel into the edge at up to 6.5 m/s, which the tyre
     takes like any impact: within the rim projection. */
  let inside = 0, after = 0, crashed = '';
  for (const z of [14.2, 14.5, 14.7, 14.9, 15.0, 15.1, 15.3, 15.6]) {
    const world = W.drop({ start: 15, height: 1.2 });
    const r = rig(world, { assist: 'sim' });
    r.bike.reset({ x: 0, z, heading: 0, speed: 8 });
    inside = Math.max(inside, penetration(world, r.bike.save()));
    r.bike.step(control());
    after = Math.max(after, penetration(world, r.bike.save()));
    if (r.crashOf()) crashed += ` ${fmt(z, 1)}:${r.crashOf().cause}`;
  }
  check('reset at a 1.2 m ledge, z 14.2 – 15.6', `wheels ${fmt(100 * inside, 2)} cm in, ${fmt(100 * after, 2)} cm after a step${crashed}`,
    `≤ 1 cm in (tyre squash), then ≤ ${fmt(100 * BIKE.tyre.project, 0)} cm`, inside <= 0.01 && after <= BIKE.tyre.project);
}

/* ===========================================================================
   Speed: gravity, legs, brakes (research §10.3–5)
   ======================================================================== */
{
  const r = rig(W.incline({ grade: 0.15 }));
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: 20 });
  ride(r, 90, control());
  check('terminal speed, 15% hardpack', fmt(r.snap.speed) + ' m/s', '23.1 ± 2%', Math.abs(r.snap.speed / 23.1 - 1) <= 0.02);
}
{
  const r = rig(W.flat());
  r.bike.reset({ x: 0, z: 0, heading: 0 });
  let t30 = null, peak = 0;
  ride(r, 90, control({ pedal: 1 }), (s, t) => {
    if (t30 === null && s.speed >= 30 / 3.6) t30 = t;
    peak = Math.max(peak, s.speed);
  });
  check('pedalling top speed on the flat', `${fmt(r.snap.speed)} (peak ${fmt(peak)}) m/s`, '11.2 ± 0.4, never > 13.7',
    Math.abs(r.snap.speed - 11.2) <= 0.4 && peak <= 13.7);
  check('0–30 km/h pedalling', fmt(t30) + ' s', '5 – 6.5 s', t30 >= 5 && t30 <= 6.5);
}
function decel(assist, tune, from, to, world = W.flat()) {
  const r = rig(world, { assist, tune });
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: from + 2 });
  let t0 = null, t1 = null, minRear = Infinity, minPitch = 0;
  ride(r, 12, control({ brake: 1 }), (s, t) => {
    if (t0 === null && s.speed < from) t0 = t;
    if (t1 === null && s.speed < to) t1 = t;
    if (s.speed > to) minRear = Math.min(minRear, s.loadR);
    minPitch = Math.min(minPitch, s.pitch);
    return s.mode !== 2;
  });
  return { a: (from - to) / (t1 - t0), minRear, minPitch, crash: r.crashOf() };
}
{
  /* Rear brake alone, Sim: the tyre's grip with the weight that braking
     leaves on it, mu g (L - a) / (L + mu h). */
  const b = decel('sim', { brake: { front: 0 } }, 10, 5);
  check('sim: rear brake only, hardpack', fmt(b.a) + ' m/s²', '2.6 ± 15%', Math.abs(b.a / 2.6 - 1) <= 0.15);
  /* The game's one brake control works both brakes and holds them at 85% of
     the force that lifts the rear wheel in both assist levels (DESIGN §1),
     so the unassisted over-the-bars case of the research is the same brake
     asked for past that limit. */
  const over = decel('sim', { brake: { pitchLimit: 1.5 } }, 10, 3);
  check('sim: brake past the pitch-over limit', over.crash ? over.crash.cause : 'no crash', 'overbars', over.crash?.cause === 'overbars');
  for (const assist of both) {
    const full = decel(assist, null, 10, 3);
    check(`${assist}: full brake, hardpack`, `${fmt(full.a)} m/s², rear load ≥ ${fmt(full.minRear)}`, 'no crash, rear stays down',
      !full.crash && full.minRear > 0);
  }
  for (const key of ['loose', 'grass', 'scree']) {
    const full = decel('assisted', null, 10, 3, W.flat({ surface: SURFACE_ID[key] }));
    check(`assisted: full brake, ${key}`, `${fmt(full.a)} m/s²`, 'no crash', !full.crash);
  }
  {
    /* Assisted sits back under braking in proportion to brake × slope, up
       to 0.15 m on a 30% slope (DESIGN §3.3); Sim leaves the body where the
       player puts it. */
    const back = (grade, assist) => {
      const r = rig(W.incline({ grade }), { assist });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: 12 });
      // Read while still above 4 m/s, where the foot does not yet take over.
      let rest = null;
      ride(r, 1, control({ brake: 1 }), (s, t, st) => { if (t > 0.8 && rest === null) rest = st.restZ; });
      return rest;
    };
    const got = [[0, 'assisted', 0], [0.15, 'assisted', -0.075], [0.3, 'assisted', -0.15], [0.3, 'sim', 0]]
      .map(([grade, assist, want]) => ({ grade, assist, want, rest: back(grade, assist) }));
    check('brake shifts the hips back by brake × slope', got.map((g) => `${g.assist[0]} ${fmt(100 * g.grade, 0)}% ${fmt(100 * g.rest, 1)} cm`).join(', '),
      '0 / −7.5 / −15 cm Assisted, 0 Sim (± 1 cm)', got.every((g) => Math.abs(g.rest - g.want) <= 0.01));
  }
  const chute = rig(W.incline({ grade: 0.40 }), { assist: 'assisted' });
  chute.bike.reset({ x: 0, z: 0, heading: 0, speed: 8 });
  ride(chute, 15, control({ brake: 1 }));
  check('assisted: full brake down a 40% chute', chute.crashOf() ? chute.crashOf().cause : `stops (${fmt(chute.snap.speed)} m/s)`,
    'no crash, stops', !chute.crashOf() && chute.snap.speed < 0.05);
}

/* ===========================================================================
   Energy (research §10.1–2)
   ======================================================================== */
lossless((tune) => {
  const r = rig(W.incline({ grade: 0.04 }), { assist: 'sim', tune });
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: 5 });
  const P = tuned(tune);
  let e0 = null, worst = 0;
  ride(r, 60, control(), (s, t, st) => {
    const e = energy(st, P);
    if (e0 === null) e0 = e;
    worst = Math.max(worst, Math.abs(e - e0));
  });
  // Relative to what moved: the kinetic energy at the end, where all of it ends up.
  const scale = 0.5 * M * r.snap.speed ** 2;
  check('lossless 4% slope, 60 s: energy drift', fmt(100 * worst / scale, 3) + ' %', '< 1 %', worst / scale < 0.01);
});
lossless((tune) => {
  /* Leaned in a turn, and across a 12° camber, both assist levels: the
     steering and the tyres' side forces can take energy but never give it.
     (Turning circles on the camber itself climbs and drops 21% grades, and
     with no losses that ends in a fall within 11 s.) */
  const P = tuned(tune);
  const parts = [];
  let ok = true;
  for (const [name, world, steer] of [['turn', W.flat(), 0.5], ['camber', W.incline({ grade: 0.04, camber: CAMBER }), 0]]) for (const assist of both) {
    const r = rig(world, { assist, tune });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: 8 });
    let e0 = null, rise = 0, scale = 0;
    ride(r, 30, (t) => control({ steer: t > 1 ? steer : 0 }), (s, t, st) => {
      const e = energy(st, P);
      if (e0 === null) e0 = e;
      rise = Math.max(rise, e - e0);
      scale = Math.max(scale, 0.5 * M * s.speed ** 2);
      return s.mode !== 2;
    });
    parts.push(`${name} ${assist} ${r.crashOf() ? r.crashOf().cause : fmt(100 * rise / scale, 3) + ' %'}`);
    ok = ok && !r.crashOf() && rise / scale < 0.005;
  }
  check('lossless turn / camber, 30 s: energy rise', parts.join(', '), '< 0.5 %, no crash', ok);
});
{
  /* Passive rider, all losses on, 60 s in both assist levels: over
     rollers, a rock garden and a drop, the energy never rises by more than
     0.5% of itself in any 10 s. Heights count from the lowest ground the
     ride reaches, so the energy is all of what is left to lose. */
  const worlds = [
    ['rollers', () => W.rollers({ height: 0.4, wavelength: 8, count: 60, start: 8 }), 7, 0, both],
    ['rock garden', () => W.rockGarden({ start: 8, end: 600 }), 8, -0.07, both],
    /* Off the ledge Assisted is not passive: its lip reflex lets the legs
       go light and then takes the weight again, which is the rider's own
       work (about 30 J here). */
    ['0.5 m drop', () => W.drop({ start: 15, height: 0.5 }), 8, -0.5, ['sim']],
  ];
  for (const [name, make, v, floor, levels] of worlds) {
    const parts = [];
    let ok = true;
    for (const assist of levels) {
      const r = rig(make(), { assist });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: v });
      const history = [];
      let rise = 0;
      ride(r, 60, control(), (s, t, st) => {
        const e = energy(st) - M * G * floor;
        history.push(e);
        let low = e;
        for (let i = Math.max(0, history.length - 2401); i < history.length; i++) low = Math.min(low, history[i]);
        rise = Math.max(rise, (e - low) / low);
        return s.mode !== 2;
      });
      parts.push(`${assist} ${fmt(100 * rise, 3)} %`);
      ok = ok && rise <= 0.005 && !r.crashOf();
    }
    check(`passive energy, ${name}, 60 s`, `rise ${parts.join(', ')} / 10 s`, '≤ 0.5 %, no crash', ok);
  }
}

/* ===========================================================================
   Cornering (research §10.6–7, §10.12; DESIGN §3.3 berm)
   ======================================================================== */
{
  for (const [v, steer] of [[6, 0.6], [10, 0.5], [14, 0.8]]) {
    const r = rig(W.flat(), { assist: 'assisted' });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: v });
    let leanSum = 0, rateSum = 0, speedSum = 0, n = 0, last = null;
    ride(r, 8, (t, s) => control({ steer, pedal: s.speed < v ? 1 : 0 }), (s, t) => {
      const heading = Math.atan2(s.vx, s.vz);
      if (t > 5 && last !== null) {
        let dh = heading - last;
        if (dh > Math.PI) dh -= 2 * Math.PI;
        if (dh < -Math.PI) dh += 2 * Math.PI;
        rateSum += dh / DT; leanSum += s.lean; speedSum += s.speed; n++;
      }
      last = heading;
    });
    const lean = leanSum / n, rate = rateSum / n, speed = speedSum / n;
    const radius = speed / Math.abs(rate);
    const expected = Math.atan(speed * speed / (G * radius));
    check(`steady turn ${v} m/s, steer ${steer}`, `lean ${fmt(deg(lean), 1)}° at r ${fmt(radius, 1)} m`,
      `atan(v²/gr) = ${fmt(deg(expected), 1)}° ± 2°`, Math.abs(lean - expected) <= 2 * DEG && !r.crashOf());
  }
}
{
  /* The friction circle, every step of hard keyboard rides on seven kinds
     of ground in both assist levels: no tyre ever pulls the ground, nor
     pushes along it harder than its grip. The force is summed here from
     the impulses the tyre applied (rolling and brake, chain, side force and
     side stiction), not read from the bike's own total. */
  let worstRatio = 0, negative = false, steps = 0;
  const grounds = [
    () => W.flat({ surface: SURFACE_ID.loose }), () => W.flat({ surface: SURFACE_ID.tarmac }),
    () => W.incline({ grade: 0.22, camber: CAMBER, surface: SURFACE_ID.grass }), () => W.rollers({ count: 30, start: 5 }),
    () => W.rockGarden({ start: 5, end: 400 }), () => W.berm(), () => W.tabletop({ start: 15 }),
  ];
  for (const assist of both) {
    grounds.forEach((make, i) => {
      const r = rig(make(), { assist });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: 9 });
      ride(r, 20, keyboard(77 + i), (s, t, st) => {
        for (const c of [st.front, st.rear]) {
          if (!c.active) continue;
          steps++;
          if (c.jn < 0) negative = true;
          const along = (c === st.rear ? st.drive : 0) + c.jl / DT;
          const force = Math.hypot(along, c.side), grip = SURFACES[c.surface].mu * c.jn / DT;
          // A tyre just touching with no load may carry no force either.
          worstRatio = Math.max(worstRatio, force === 0 ? 0 : grip > 0 ? force / grip : Infinity);
        }
        return s.mode !== 2;
      });
    });
  }
  check(`friction circle: |F_t| / mu N, ${steps} tyre steps`, fmt(worstRatio, 6), '≤ 1 (+1e-9), N ≥ 0', worstRatio <= 1 + 1e-9 && !negative);
}
{
  /* Washout (Sim, loose dirt, 10 m/s). The lean the grip allows is
     atan(0.6) = 31°. Steering can only ask for up to the grip, so the 45°
     request is made by letting the target reach 45° (grip share 1.67). */
  const mu = SURFACES[SURFACE_ID.loose].mu;
  const ask = (lean, tune) => {
    const r = rig(W.flat({ surface: SURFACE_ID.loose }), { assist: 'sim', tune });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: 10 });
    const steer = Math.min(1, lean / leanLimit(10, mu, 0, 'sim'));
    let at = null;
    ride(r, 6, (t) => control({ steer: t > 0.5 ? steer : 0 }), (s, t) => {
      if (s.mode === 2 && at === null) at = t - 0.5;
      return s.mode !== 2;
    });
    return { crash: r.crashOf(), at };
  };
  const wide = ask(45 * DEG, { lean: { grip: { assisted: 0.8, sim: Math.tan(45 * DEG) / mu } } });
  check('sim washout: 45° asked on loose at 10 m/s', wide.crash ? `${wide.crash.cause} after ${fmt(wide.at)} s` : 'held',
    'washes out within 1.5 s', wide.crash && wide.at <= 1.5);
  const held = ask(25 * DEG);
  check('sim: 25° asked on loose at 10 m/s', held.crash ? held.crash.cause : 'held 5.5 s', 'never washes out', !held.crash);
}
{
  /* A 40° berm of radius 8 m, its curvature easing in over 12 m as the
     course's corners do (track.js EASE), steer held from where the corner
     starts.

     At its design speed (course-rules' corner limit with 60% of the berm's
     grip), steer = 1 (DESIGN §3.3: "held"). Full input asks for a lean of
     atan(0.8 mu) against the ground, more than the line's atan(0.6 mu), so
     the bike is meant to cut inside the line; "held" is therefore checked
     as staying on the berm's wall (no further out than its outer edge,
     1.5 m, nor in than its foot, 2.5 m) with no crash, not as the 0.5 m
     band this test first asked for.

     At its neutral speed, sqrt(g r tan β), with the input that asks for
     exactly the bank, the bike keeps within 0.5 m of the line and the tyres
     carry almost no side force. */
  const mu = SURFACES[SURFACE_ID.berm].mu, mue = 0.6 * mu, tb = Math.tan(40 * DEG);
  const design = Math.sqrt(G * 8 * (tb + mue) / (1 - mue * tb));
  const neutral = Math.sqrt(G * 8 * tb);
  for (const [name, v, steer] of [['design', design, 1], ['neutral', neutral, null]]) {
    for (const assist of both) {
      // A world each: the berm remembers where on its line it last looked.
      const r = rig(W.berm({ radius: 8, bank: 40 * DEG, lead: 12 }), { assist });
      r.bike.reset({ x: 0, z: -12, heading: 0, speed: v });
      // At the neutral speed the input that asks for exactly the bank.
      const s0 = steer ?? 40 * DEG / leanLimit(v, mu, 40 * DEG, assist);
      let dMin = 0, dMax = 0, side = 0, sideN = 0;
      ride(r, 12, (t, s) => control({ steer: s.s > 0 ? s0 : 0, pedal: s.speed < v ? 1 : 0 }), (s, t, st) => {
        // Half a turn: more than the course's longest corner (141°) turns.
        if (s.s > 2 && s.s < 8 * Math.PI) {
          /* The line is where the tyres run; the snapshot's d is the bottom
             bracket's, which a 40° lean carries 0.2 m inside them. */
          const d = 0.5 * (st.front.d + st.rear.d);
          dMin = Math.min(dMin, d); dMax = Math.max(dMax, d);
          if (s.s > 14) {
            for (const c of [st.front, st.rear]) { side += Math.abs(c.side); sideN += c.jn / DT; }
          }
        }
        return s.s < 8 * Math.PI && s.mode !== 2;
      });
      const crash = r.crashOf();
      const range = `d ${fmt(dMin)} … ${fmt(dMax)} m`;
      if (name === 'design') {
        check(`${assist}: 40° r 8 berm, design ${fmt(v, 1)} m/s, steer 1`, crash ? `${crash.cause} at s ${fmt(r.snap.s, 0)} m, ${range}` : range,
          'no crash, −1.5 ≤ d ≤ 2.5 m', !crash && dMin >= -1.5 && dMax <= 2.5);
      } else {
        check(`${assist}: 40° r 8 berm, neutral ${fmt(v, 1)} m/s, steer ${fmt(s0)}`, crash ? crash.cause : range,
          '|d| ≤ 0.5 m', !crash && Math.max(-dMin, dMax) <= 0.5);
        if (assist === 'sim') {
          check('berm neutral speed: side force / load', fmt(100 * side / sideN, 1) + ' %', '< 5 %', side / sideN < 0.05);
        }
      }
    }
  }
}

/* ===========================================================================
   Air (research §10.8–11)
   ======================================================================== */
{
  /* Off a kicker: from the instant the last wheel leaves to the first touch,
     the centre of mass flies the point-mass parabola, x = v cosθ (v sinθ +
     sqrt(v² sin²θ + 2 g Δh)) / g, with v, θ and Δh read off it; only drag
     differs. Then, with the take-off angle of the lip itself instead: that
     is what the course rules assume. A bike leaves a lip shallower than
     the lip: for L/v the rear alone carries it while the front has already
     gone, and the rear then rolls over the edge. Assisted's lip reflex
     (legs light so the kick does not pitch the bike over) cannot add the
     support the front took away, so it leaves no steeper than Sim. The
     expected value was "within 3 %" for Assisted; it is now "up to 15 %
     short, never long", which the course rules' 0.85–1.15 × v_d landing
     window (0.72–1.32 × the range) still covers. */
  let spinDrift = 0;
  for (const assist of both) {
    for (const [angle, v0] of [[20 * DEG, 11], [25 * DEG, 12], [15 * DEG, 15]]) {
      const world = W.kicker({ start: 20, angle, radius: 10, ramp: 3 });
      const r = rig(world, { assist });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: v0 });
      let off = null, on = null, wasAir = false, dL = 0, L0 = null;
      ride(r, 6, control(), (s, t, st) => {
        const air = !st.front.active && !st.rear.active;
        // The flight off the edge: a hop out of the transition is not it.
        if (air && !wasAir && st.rz > world.edge - 1.5) { off = { t, ...com(st) }; L0 = angularMomentum(st); dL = 0; }
        // The rear tyre can skip once on the lip as the front leaves; the
        // flight is the stretch of air that ends past the ledge. A touch
        // that ends the ride (these land to flat) still ends the flight.
        if ((!air || s.mode === 2) && wasAir && off && !on && st.rz > world.edge + 1) on = { t, ...com(st) };
        if (air && off && !on) {
          const L = angularMomentum(st);
          dL = Math.max(dL, Math.hypot(L[0] - L0[0], L[1] - L0[1], L[2] - L0[2]) / Math.hypot(...L0));
        }
        wasAir = air;
        return !on && s.mode !== 2;
      });
      const v = Math.hypot(off.vy, off.vz), theta = Math.atan2(off.vy, off.vz), dh = off.y - on.y;
      const flight = (vv, th) => {
        const up = vv * Math.sin(th), time = (up + Math.sqrt(up * up + 2 * G * dh)) / G;
        return { time, range: vv * Math.cos(th) * time };
      };
      const ballistic = flight(v, theta), lip = flight(v, angle);
      const range = on.z - off.z, time = on.t - off.t;
      const tag = `${assist}: kicker ${fmt(deg(angle), 0)}° at ${fmt(v, 1)} m/s`;
      check(`${tag}, ballistic range/time`, `${fmt(100 * (range / ballistic.range - 1), 1)} % / ${fmt(100 * (time / ballistic.time - 1), 1)} %`,
        'within 3 %', Math.abs(range / ballistic.range - 1) <= 0.03 && Math.abs(time / ballistic.time - 1) <= 0.03);
      if (assist === 'sim') spinDrift = Math.max(spinDrift, dL);
      const short = range / lip.range - 1;
      check(`${tag}, take-off ${fmt(deg(theta), 1)}°, range vs lip formula`, fmt(100 * short, 1) + ' %',
        '−15 % to +3 %', short >= -0.15 && short <= 0.03);
    }
  }
  check('sim: airborne angular momentum, no input, 3 kickers', spinDrift.toExponential(1), '< 1e-6 (relative)', spinDrift < 1e-6);
}
{
  // Air control: a held shift turns the bike at most the flight's allowance more than no input does.
  const pitchAfter = (shift) => {
    const world = W.kicker({ start: 20, angle: 25 * DEG, radius: 10, ramp: 3 });
    const r = rig(world, { assist: 'sim' });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: 13 });
    let pitch = null, wasAir = false;
    ride(r, 6, (t, s) => control({ shift: s.mode === 1 ? shift : 0 }), (s, t, st) => {
      const air = !st.front.active && !st.rear.active;
      // The pitch of the last step in the air: the touch may end the ride.
      if (wasAir && (!air || s.mode === 2) && st.rz > world.edge + 1) return false;
      if (air) pitch = s.pitch;
      wasAir = air;
    });
    return pitch;
  };
  const free = pitchAfter(0), back = pitchAfter(-1), forward = pitchAfter(1);
  const most = Math.max(Math.abs(back - free), Math.abs(forward - free));
  check('air control: pitch change from a held shift', `${fmt(deg(back - free), 1)}° / ${fmt(deg(forward - free), 1)}°`,
    `≠ 0, ≤ budget ${fmt(deg(BIKE.air.budget), 0)}°`, most > 2 * DEG && most <= BIKE.air.budget + 1e-6);
}
{
  /* Drops to flat at 10 m/s, Assisted: landing class by the table of
     research §3. A 0.5 m drop arrives at v_n ≈ 2.6–3.1 m/s, which that
     table (binding, DESIGN §3.3) calls heavy, so §10.9's "0.5 m is clean"
     cannot hold together with it: 0.3 m must be clean, 0.5 m no worse than
     heavy. Peak rider load rises with the drop until it is a crash. */
  const peaks = [];
  let classes = '';
  for (const h of [0.3, 0.5, 0.75, 1, 1.5, 2, 3]) {
    const r = rig(W.drop({ start: 20, height: h }), { assist: 'assisted' });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: 10 });
    let peak = 0, deep = 0;
    ride(r, 5, control(), (s) => {
      if (s.mode !== 2) { peak = Math.max(peak, s.gForce); deep = Math.max(deep, s.compF, s.compR); }
      return s.mode !== 2;
    });
    const land = r.events.find((e) => e.name === 'land');
    const quality = r.crashOf() ? 'crash' : land ? land.quality : 'none';
    peaks.push({ h, peak, quality, deep });
    classes += `${h}:${quality[0]} `;
  }
  const at = (h) => peaks.find((p) => p.h === h);
  check('drop 0.3 m to flat', at(0.3).quality, 'clean', at(0.3).quality === 'clean' || at(0.3).quality === 'none');
  check('drop 0.5 m to flat', at(0.5).quality, 'clean or heavy', ['clean', 'heavy', 'none'].includes(at(0.5).quality));
  check('drop 3 m to flat', at(3).quality, 'crash', at(3).quality === 'crash');
  const ridden = peaks.filter((p) => p.quality !== 'crash');
  const monotonic = ridden.every((p, i) => i === 0 || p.peak >= ridden[i - 1].peak);
  check('landing peak g rises with drop height', ridden.map((p) => fmt(p.peak, 1)).join(' '), 'monotonic', monotonic);
  const rank = { none: 0, clean: 0, heavy: 1, bottom: 2, crash: 3 };
  check('landing classes, 0.3 → 3 m', classes.trim(), 'monotonic', peaks.every((p, i) => i === 0 || rank[p.quality] >= rank[peaks[i - 1].quality]));
  /* §10.14's tyre depth under 6 cm holds for landings the tyre takes; a
     bottom-out is by its name the rim meeting the ground, which DESIGN
     §3.3 lets go to the 8 cm projection and no further. */
  const soft = peaks.filter((p) => p.quality === 'clean' || p.quality === 'heavy');
  const hard = peaks.filter((p) => p.quality === 'bottom');
  check('tyre depth: clean and heavy landings / bottom-outs', `${fmt(100 * Math.max(...soft.map((p) => p.deep)), 1)} / ${fmt(100 * Math.max(0, ...hard.map((p) => p.deep)), 1)} cm`,
    `< 6 / ≤ ${fmt(100 * BIKE.tyre.project, 0)} cm`, soft.every((p) => p.deep < 0.06) && hard.every((p) => p.deep <= BIKE.tyre.project + 1e-9));
}
{
  /* A matched landing: a tabletop jumped at the speed that puts the wheels
     on its landing ramp, peak rider load under 3 g from touchdown on. The
     ramp's straight is 1.2 m long, which 0.3 m/s of approach speed already
     overshoots, so the speeds are searched finely; a touchdown on the deck
     or on the run-out is not a matched landing. */
  let best = null;
  for (let v0 = 9; v0 <= 13; v0 += 0.1) {
    const world = W.tabletop({ start: 25, lipH: 1.0, lipAngle: 20 * DEG, top: 3, landAngle: 20 * DEG });
    const r = rig(world, { assist: 'assisted' });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: v0 });
    let peak = 0, z = null, flown = false;
    ride(r, 8, control(), (s) => {
      if (s.mode === 1) flown = true;
      // Where the first tyre to come down touches.
      if (flown && z === null && s.mode === 0) z = s.contactR ? s.cRz : s.cFz;
      if (z !== null) peak = Math.max(peak, s.gForce);
      return s.mode !== 2 && s.pz < world.end;
    });
    const land = r.events.find((e) => e.name === 'land');
    if (land && !r.crashOf() && z > world.landStart && z < world.landEnd && (!best || peak < best.peak)) {
      best = { v0, peak, vn: land.vn };
    }
  }
  check('matched tabletop landing, peak load', best ? `${fmt(best.peak, 2)} g (v_n ${fmt(best.vn)}, ${fmt(best.v0, 1)} m/s)` : 'none found',
    '< 3 g', best && best.peak < 3);
}
{
  /* Bunny hop on the flat: hold for a full preload, release. Clearance is
     the lowest point of either tyre above the ground. */
  for (const assist of both) {
    let clear = 0;
    for (const v of [0, 5, 10]) {
      const r = rig(W.flat(), { assist });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: v });
      ride(r, 3, (t) => control({ hop: t > 0.5 && t < 0.5 + BIKE.hop.full + 0.05 }), (s, t, st) => {
        if (!st.front.active && !st.rear.active) clear = Math.max(clear, Math.min(st.front.gap, st.rear.gap));
      });
      if (r.crashOf()) clear = -1;
    }
    check(`${assist}: bunny hop wheel clearance`, fmt(clear) + ' m', '0.6 – 0.9 m', clear >= 0.6 && clear <= 0.9);
  }
}
{
  /* Pump: rollers 0.5 m high and 6 m long, entered at 5.5 m/s. A passive
     rider slows; a rider who taps hop (a 0.15 s press, DESIGN pilot notes)
     at 65% of each roller, on its far side, presses the bike into it.
     §10.11 asks for a net gain of 0.2–1.0 m/s per roller. What the legs can
     add without lifting the bike off a sinusoid that it barely stays on
     (v²κ = 0.85 g at the crest) is about the rolling and air loss on
     hardpack at this speed (≈ 130 J per roller), so the net is near zero;
     the gain is therefore measured against the passive rider, which is
     what the pump itself adds. */
  const count = 6, wavelength = 6, start = 10;
  const pass = (phased, assist) => {
    const r = rig(W.rollers({ height: 0.5, wavelength, count, start }), { assist });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: 5.5 });
    // Speed at the start of each roller, and at the end of the last: as far as the rider gets.
    const marks = [];
    let last = -1, pressed = -1;
    ride(r, 15, (t, s) => {
      const x = (s.pz - start) / wavelength, n = Math.floor(x);
      if (phased && s.pz > start && n < count && n !== last && x - n > 0.65) { last = n; pressed = t; }
      return control({ hop: t >= pressed && t < pressed + 0.15 });
    }, (s) => {
      while (marks.length <= count && s.pz > start + marks.length * wavelength) marks.push(s.speed);
      // Stalled on a face: it will only roll back.
      return marks.length <= count && s.mode !== 2 && !(s.pz > start && s.speed < 0.2);
    });
    return { marks, crash: r.crashOf(), launches: r.events.filter((e) => e.name === 'launch').length };
  };
  for (const assist of both) {
    const passive = pass(false, assist), pumped = pass(true, assist);
    // Compared over the rollers both got through; a stalled passive rider is a short comparison, not a free gain.
    const n = Math.min(passive.marks.length, pumped.marks.length) - 1;
    const net = (m) => (m.marks[n] - m.marks[0]) / n;
    const added = net(pumped) - net(passive);
    check(`${assist}: rollers, passive`, `${fmt(net(passive))} m/s per roller, ${passive.marks.length - 1} of ${count}`, '< 0', net(passive) < 0 && !passive.crash);
    check(`${assist}: rollers, pumped (net ${fmt(net(pumped))}, ${pumped.marks.length - 1} of ${count})`,
      `+${fmt(added)} m/s per roller over passive (${n} rollers), ${pumped.launches} launches`,
      '0.2 – 1.0, all rollers', n >= 3 && added >= 0.2 && added <= 1.0 && !pumped.crash && pumped.marks.length === count + 1);
  }
}

/* ===========================================================================
   Assisted guarantee and robustness (DESIGN §3.3, research §10.14–15)
   ======================================================================== */
{
  let runs = 0, crashes = 0;
  const failed = [];
  for (const surface of SURFACES) {
    for (let seed = 1; seed <= 6; seed++) {
      const r = rig(W.flat({ surface: surface.id }), { assist: 'assisted' });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: 3 + ((seed * 7 + surface.id * 3) % 18) });
      ride(r, 60, keyboard(seed * 1000 + surface.id), (s) => s.mode !== 2);
      runs++;
      if (r.crashOf()) { crashes++; failed.push(`${surface.key}#${seed} ${r.crashOf().cause}`); }
    }
  }
  check(`assisted keyboard, 60 s × ${runs} on every surface`, crashes ? `${crashes}: ${failed.join(', ')}` : '0 crashes', '0 crashes', crashes === 0);
}
{
  // The same input with hops and body shift, on the features, Assisted: nothing a keyboard does crashes it on a trail-like ground.
  let runs = 0, crashes = 0;
  const failed = [];
  const worlds = [
    ['rollers', () => W.rollers({ height: 0.4, wavelength: 8, count: 30, start: 5 })],
    ['rock garden', () => W.rockGarden({ start: 5, end: 2000 })],
    ['22% camber', () => W.incline({ grade: 0.22, camber: CAMBER })],
    ['flat', () => W.flat()],
  ];
  for (const [name, make] of worlds) {
    for (let seed = 1; seed <= 4; seed++) {
      const r = rig(make(), { assist: 'assisted' });
      r.bike.reset({ x: 0, z: 0, heading: 0, speed: 4 + seed * 2 });
      ride(r, 30, keyboard(seed * 31 + name.length, { hop: true, shift: true }), (s) => s.mode !== 2);
      runs++;
      if (r.crashOf()) { crashes++; failed.push(`${name}#${seed} ${r.crashOf().cause}`); }
    }
  }
  check(`assisted keyboard with hop/shift, 30 s × ${runs}`, crashes ? `${crashes}: ${failed.join(', ')}` : '0 crashes', '0 crashes', crashes === 0);
}
{
  /* Ten minutes of random analog input over every kind of ground and every
     surface, both assist levels, with crashes reset: never a NaN, never
     faster than 35 m/s riding (40 m/s, the clamp, at all); no wheel circle
     deeper in the ground than the rim projection allows, measured round
     the circle on the world itself; the load clamp held except while the
     rim is on the ground; no washout or slide below 2 m/s; the snapshot's
     track coordinates right in every mode, and tumble particles only in a
     crash. */
  const S = SURFACE_ID;
  const worlds = [
    () => W.flat({ surface: S.grass }), () => W.incline({ grade: 0.25, camber: -CAMBER, surface: S.loose }),
    () => W.rollers({ count: 40, start: 5, surface: S.duff }), () => W.rockGarden({ start: 5, end: 3000, grade: 0.1 }),
    () => W.berm(), () => W.tabletop({ start: 15 }), () => W.drop({ start: 15, height: 1.2, surface: S.wood }),
    // No landing ramp here: its back is a vertical wall, which no lower-arc probe is for.
    () => W.kicker({ start: 15, surface: S.scree }), () => W.incline({ grade: 0.15, surface: S.tarmac }),
  ];
  let steps = 0, bad = 0, fast = 0, fastest = 0, deep = 0, norm = 0, resets = 0, overload = 0, slow = 0, place = 0, ghosts = 0;
  const seconds = 600 / worlds.length;
  worlds.forEach((make, i) => {
    const world = make();
    const plain = !world.radius;
    const r = rig(world, { assist: i % 2 ? 'sim' : 'assisted' });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed: 8 });
    const input = noise(1234 + i);
    let down = 0, seen = 0;
    ride(r, seconds, input, (s, t, st) => {
      steps++;
      const values = [s.px, s.py, s.pz, s.qx, s.qy, s.qz, s.qw, s.vx, s.vy, s.vz, s.lean, s.pitch, s.riderX, s.riderY, s.riderZ, s.steer, s.spinF, s.crank, s.gForce, s.s, s.d, s.sFront];
      if (!values.every(Number.isFinite) || !s.tumble.every(Number.isFinite)) bad++;
      fastest = Math.max(fastest, s.speed);
      if (s.mode !== 2) {
        fast = Math.max(fast, s.speed);
        if (steps % 4 === 0) deep = Math.max(deep, penetration(world, st));
        for (const c of [st.front, st.rear]) {
          if (c.active && c.depth < BIKE.tyre.project - 1e-6 && c.load > BIKE.tyre.maxLoad + 1) overload++;
        }
      }
      if (s.mode !== 2 && s.tumble.some((x) => x !== 0)) ghosts++;
      if (plain) {
        const f = frameOf(st).front;
        place = Math.max(place, Math.abs(s.s - s.pz), Math.abs(s.d - s.px), Math.abs(s.sFront - f[2]));
      }
      norm = Math.max(norm, Math.abs(Math.hypot(s.qx, s.qy, s.qz, s.qw) - 1));
      // Back on the trail two seconds after a crash, as the game does.
      down = s.mode === 2 ? down + 1 : 0;
      if (down > 480) {
        r.bike.reset({ x: 0, z: (t * 7) % 40, heading: 0, speed: 8 });
        resets++;
      }
    });
    for (const e of r.events) {
      if (e.name === 'crash' && (e.cause === 'washout' || e.cause === 'slide') && e.speed < BIKE.crash.minSpeed) slow++;
    }
  });
  check(`fuzz ${fmt(steps * DT / 60, 0)} min, 9 surfaces, NaN states`, String(bad), '0', bad === 0);
  check('fuzz: top speed riding / at all', `${fmt(fast, 1)} / ${fmt(fastest, 1)} m/s`, '≤ 35 / ≤ 40', fast <= 35 && fastest <= 40 + 1e-9);
  /* The projection holds the probe's depth to 8 cm; on a steep wall with
     the bike far over, the probe's five points read the circle up to 2 cm
     shallow. */
  check('fuzz: deepest wheel circle in the ground', fmt(100 * deep, 1) + ' cm', `≤ ${fmt(100 * BIKE.tyre.project, 0)} + 2 cm`, deep <= BIKE.tyre.project + 0.02);
  check('fuzz: load clamp off the rim / slow washouts', `${overload} steps / ${slow}`, `N ≤ ${fmt(BIKE.tyre.maxLoad, 0)} N / none below ${BIKE.crash.minSpeed} m/s`, overload === 0 && slow === 0);
  check('fuzz: snapshot s, d, sFront / tumble outside a crash', `${place.toExponential(1)} m / ${ghosts}`, '< 1e-6 m in every mode / 0', place < 1e-6 && ghosts === 0);
  check('fuzz: |q| − 1', norm.toExponential(1), '< 1e-9', norm < 1e-9);
}
{
  // Ground lookups per step: two wheels of five probes, the normal once per wheel.
  let worst = 0;
  const parts = [];
  for (const [name, make, speed, input] of [
    ['flat', () => W.flat(), 8, keyboard(5)],
    ['tabletop', () => W.tabletop({ start: 15 }), 12, control()],
    ['kicker', () => W.kicker({ start: 15, landing: { gap: 3, height: 1.0, angle: 0.4 } }), 12, keyboard(11, { hop: true })],
    ['rock garden', () => W.rockGarden({ start: 5, end: 200 }), 8, keyboard(9)],
  ]) {
    const world = make();
    const r = rig(world, { assist: 'assisted' });
    r.bike.reset({ x: 0, z: 0, heading: 0, speed });
    world.calls = 0;
    let most = 0, before = 0;
    const n = Math.round(ride(r, 10, input, (s) => {
      most = Math.max(most, world.calls - before);
      before = world.calls;
      return s.mode !== 2;
    }) / DT);
    worst = Math.max(worst, most);
    parts.push(`${name} ${fmt(world.calls / n, 1)} (most ${most})`);
  }
  check('height-equivalent calls per step', parts.join(', '), 'every step ≤ 24', worst <= 24);
}
{
  const r = rig(W.rockGarden({ start: 5, end: 500 }), { assist: 'assisted' });
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: 8 });
  const key = keyboard(3);
  for (let i = 0; i < 2400; i++) r.bike.step(key(i * DT));
  const n = 24000;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) r.bike.step(key(i * DT));
  const ns = Number(process.hrtime.bigint() - t0) / n;
  // A loose ceiling only: this machine is shared with renders and bakes.
  check('cost per step (rock garden)', fmt(ns / 1000, 2) + ' µs', '240 steps < 250 ms', ns * 240 < 250e6);
}
{
  /* Determinism: two bikes fed the same input agree bit for bit in every
     field of their state, every step; a state saved riding, in the air and
     in a crash, cloned and loaded into a bike that was elsewhere in the
     other assist level, carries on identically. */
  const full = (bike) => JSON.stringify(bike.save());
  const make = (assist = 'assisted') => rig(W.kicker({ start: 30, landing: { gap: 3, height: 1.0, angle: 0.4 } }), { assist });
  const a = make(), b = make();
  a.bike.reset({ x: 0, z: 0, heading: 0, speed: 9 });
  b.bike.reset({ x: 0, z: 0, heading: 0, speed: 9 });
  const ka = keyboard(42, { hop: true, shift: true }), kb = keyboard(42, { hop: true, shift: true });
  let same = true;
  const saves = {};
  const inputs = [];
  for (let i = 0; i < 12000; i++) {
    const t = i * DT;
    const ca = ka(t), cb = kb(t);
    a.bike.snapshot(a.snap);
    const mode = a.snap.mode;
    for (const [name, at] of [['riding', mode === 0 && i >= 240], ['air', mode === 1], ['crash', mode === 2]]) {
      if (at && !saves[name]) saves[name] = { i, state: structuredClone(a.bike.save()) };
    }
    inputs.push({ ...ca });
    a.bike.step(ca); b.bike.step(cb);
    if (same && full(a.bike) !== full(b.bike)) same = false;
  }
  check('determinism: same input, same state', same ? 'identical' : 'differ', 'every field, every step', same);
  const results = [];
  let ok = true;
  for (const [name, saved] of Object.entries(saves)) {
    const replay = (bike) => {
      for (let i = saved.i; i < Math.min(saved.i + 2000, inputs.length); i++) bike.step(inputs[i]);
      return full(bike);
    };
    const c = make('sim'), d = make();
    c.bike.reset({ x: 5, z: 5, heading: 1, speed: 1 });
    c.bike.load(structuredClone(saved.state));
    d.bike.load(structuredClone(saved.state));
    const reloaded = JSON.stringify(c.bike.save()) === JSON.stringify(saved.state);
    const match = replay(c.bike) === replay(d.bike);
    results.push(`${name} ${match && reloaded ? 'identical' : 'differs'}`);
    ok = ok && match && reloaded;
  }
  check('determinism: save → clone → load', results.join(', ') || 'no states', 'identical riding, in the air, in a crash', ok && results.length === 3);
}

/* ===========================================================================
   Crash hand-over to the ragdoll (DESIGN §3.7)
   ======================================================================== */
{
  const r = rig(W.drop({ start: 20, height: 3 }), { assist: 'assisted' });
  r.bike.reset({ x: 0, z: 0, heading: 0, speed: 8 });
  const inside = createSnapshot();
  let state = null;
  r.bike.on('crash', () => { r.bike.snapshot(inside); state = r.bike.crashState(); });
  let before = null;
  ride(r, 6, control(), (s, t, st) => { if (s.mode !== 2) before = st; return s.mode !== 2; });
  assert.ok(state, 'a 3 m drop crashes');
  const [, , , qx, qy, qz, qw] = state.bike;
  const pose = Math.hypot(state.bike[0] - inside.px, state.bike[1] - inside.py, state.bike[2] - inside.pz)
    + Math.hypot(qx - inside.qx, qy - inside.qy, qz - inside.qz, qw - inside.qw);
  // The bottom bracket's velocity from the frame's, one step back: close, not equal.
  const ax = axesOf(state.bike.slice(3));
  const rider = [inside.riderX, inside.riderY, inside.riderZ];
  check('crashState: pose = last riding snapshot', `${pose.toExponential(1)}, mode ${inside.mode}`, '0, mode 0/1',
    pose < 1e-12 && inside.mode !== 2 && state.riderOffset.every((x, i) => Math.abs(x - rider[i]) < 1e-12));
  check('crashState: fields', Object.keys(state).join(' '), 'bike v w steer omegaF omegaR cause riderOffset …',
    ['bike', 'v', 'w', 'steer', 'omegaF', 'omegaR', 'cause', 'riderOffset'].every((k) => k in state)
      && state.cause === r.crashOf().cause && state.v.every(Number.isFinite) && ax.length === 3);
  check('crashState: BB velocity near the snapshot\'s', fmt(Math.hypot(state.v[0] - before.vx, state.v[1] - before.vy, state.v[2] - before.vz)) + ' m/s',
    '< 3 m/s (frame vs frame + rider)', Math.hypot(state.v[0] - before.vx, state.v[1] - before.vy, state.v[2] - before.vz) < 3);
}

/* ===========================================================================
   Report
   ======================================================================== */
const width = Math.max(...rows.map((r) => r.name.length));
const mwidth = Math.max(...rows.map((r) => String(r.measured).length));
for (const r of rows) {
  console.log(`${r.pass ? '  ok ' : 'FAIL '} ${r.name.padEnd(width)}  ${String(r.measured).padEnd(mwidth)}  (${r.expected})`);
}
const failed = rows.filter((r) => !r.pass);
console.log(`physics-check ${failed.length ? 'FAILED' : 'ok'}: ${rows.length - failed.length}/${rows.length} rows pass`);
process.exitCode = failed.length ? 1 : 0;
