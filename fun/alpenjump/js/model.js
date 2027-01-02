/* The hill and the jump, as numbers only: the shape of a flying hill, and a
   jumper on it from the gate to a standstill. Nothing here draws anything,
   so tests/flight-check.mjs can fly it in node.

   x runs downhill from the edge of the take-off table, y is up, z is to the
   jumper's right. Distances are metres, angles radians. */
export const G = 9.81;
const RAD = Math.PI / 180;

/* Four hills of one shape. Large is the size of the biggest hills there are;
   huge is twice that, which nobody has built. */
export const SIZES = { small: 100 / 240, medium: 140 / 240, large: 1, huge: 2 };
export const INRUN = { alpha: 10.5 * RAD, gamma: 35.5 * RAD, half: 1.5 };
export const HILL = {};

/* The track, d metres back up from the edge: where it is and how steep. */
export function inrunAt(d) {
  const { table, alpha, gamma, r1 } = INRUN;
  if (d <= table) return { x: -d * Math.cos(alpha), y: d * Math.sin(alpha), a: alpha };
  const x0 = -table * Math.cos(alpha), y0 = table * Math.sin(alpha), arc = r1 * (gamma - alpha);
  const s = Math.min(d - table, arc), a = alpha + s / r1;
  let x = x0 - r1 * (Math.sin(a) - Math.sin(alpha)), y = y0 + r1 * (Math.cos(alpha) - Math.cos(a));
  const rest = d - table - s;
  x -= rest * Math.cos(gamma); y += rest * Math.sin(gamma);
  return { x, y, a };
}

/* The landing hill by the metre marks painted on it: the knoll, the steep
   straight between the K point and the hill size, then the long curve out
   onto the flat, which rises a little at the end to stop people. */
const STEP = 0.25;
function slopeAt(at) {
  const m = at / HILL.scale, hs = 240;
  if (m < 120) return (7 + 30 * (m / 120) ** 0.7) * RAD;
  if (m < hs) return (37 - 4.5 * (m - 120) / (hs - 120)) * RAD;
  const a = 32.5 * RAD - (m - hs) / 310;
  if (a > 0) return a;
  const flat = m - hs - 32.5 * RAD * 310;
  return -Math.min(3.2 * RAD, Math.max(0, flat - 45) / 400);
}
const byX = { y: [], a: [], m: [] };
/* Every length grows with the hill. So that a jump keeps its shape, the air
   thins in step (see lift and drag): speeds and times then grow with the
   square root of the size, as they do for anything that falls. */
export function setSize(scale) {
  Object.assign(INRUN, { table: 7 * scale, r1: 105 * scale, gate: 114 * scale, top: 128 * scale });
  Object.assign(HILL, { scale, drop: 4.2 * scale, k: Math.round(200 * scale), hs: Math.round(240 * scale), end: 560 * scale });
  byX.y.length = byX.a.length = byX.m.length = 0;
  let x = 0, y = -HILL.drop, m = 0, next = 0;
  while (next * STEP <= HILL.end + 1) {
    const a = slopeAt(m), nx = x + Math.cos(a) * 0.05, ny = y - Math.sin(a) * 0.05;
    while (next * STEP <= nx && next * STEP >= x) {
      const f = (next * STEP - x) / (nx - x);
      byX.y.push(y + (ny - y) * f); byX.a.push(a); byX.m.push(m + 0.05 * f);
      next++;
    }
    x = nx; y = ny; m += 0.05;
  }
}
setSize(1);
const read = (list, x) => {
  const u = Math.min(Math.max(x / STEP, 0), list.length - 1.001), i = Math.floor(u);
  return list[i] + (list[i + 1] - list[i]) * (u - i);
};
/* Height, slope and metre mark of the landing hill under x. */
export const hillY = (x) => read(byX.y, x);
export const hillSlope = (x) => read(byX.a, x);
export const hillMark = (x) => read(byX.m, x);
export function xAtMark(m) {
  let lo = 0, hi = HILL.end;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (hillMark(mid) < m) lo = mid; else hi = mid; }
  return lo;
}
/* Half the width of the prepared snow. */
export const hillHalf = (x) => (11 + 15 * Math.min(1, Math.max(0, x) / (230 * HILL.scale))) * (0.6 + 0.4 * HILL.scale);

/* How the air carries a body: lean is how far the jumper has come forward
   over the skis (0 is the flying position, -1 upright, 1 and past it is
   falling over the tips), tilt is how far one side has dropped. */
const KL = 0.00676, KD = 0.0040;
// How far the best lean moves for each radian the flight steepens.
const STEEPEN = 0.55;
// How much of the measured wind reaches the jumper: close over the snow the air is slower than at the masts.
const WIND = 0.33;
// The body unfolds in the same second on every hill, which is a bigger share of
// a short flight than of a long one; this gives the small hills that back, so
// that a well flown jump reaches about the same part of each.
const trim = () => 1 + 0.045 * (1 / Math.sqrt(HILL.scale) - 1);
export function lift(lean, tilt, open) {
  const off = lean - 0.12;
  // Coming back costs lift slowly; going forward costs little until, past about 0.6, it costs everything.
  const shape = Math.max(0, 1 - (off < 0 ? 0.95 : 0.9) * off * off - 6 * Math.max(0, off - 0.5) ** 2);
  return KL * trim() / HILL.scale * shape * (1 - 0.45 * tilt * tilt) * (1 - 0.55 * open);
}
export function drag(lean, tilt, open) {
  return KD / HILL.scale * (1 + 1.5 * Math.max(0, -lean) ** 1.5 + 0.5 * Math.max(0, lean - 0.3) + 0.3 * tilt * tilt + 1.1 * open);
}

// Wind that never repeats: a few slow waves on top of each other.
const gust = (t, seed) => Math.sin(t * 1.13 + seed) * 0.5 + Math.sin(t * 2.71 + seed * 2.3) * 0.32 + Math.sin(t * 5.3 + seed * 5.1) * 0.18;

export function createJump() {
  const jump = {
    phase: 'gate',            // gate, inrun, flight, ride, fall, done
    d: INRUN.gate,            // metres of track left, on the inrun
    pos: [0, 0, 0], vel: [0, 0, 0], speed: 0,
    lean: -1, leanRate: 0, tilt: 0, tiltRate: 0,
    open: 0,                  // 0 flying, 1 standing up to land
    wind: 1,                  // m/s up the hill, into the jumper's face; from behind if less than 0
    cross: 0,                 // m/s across the hill, towards the jumper's right
    gusts: 1,                 // how restless both are
    track: 0.028,             // how the inrun holds the skis back
    load: 1,                  // how many times their own weight the legs carry
    best: 0.12,               // the lean that flies furthest at this moment: it moves forward as the flight steepens
    seed: 0, time: 0, air: 0,
    push: null,               // how well the take-off was timed, 0 to 1
    pushed: false, early: 0, called: false,
    height: 0, shake: 0, wobble: 0, wobbleTime: 0,
    tumble: 0,                // how far a fall has turned the body over, radians
    brake: 0,                 // how far the skis are turned across the hill to stop, 0 to 1
    result: null,
  };

  jump.reset = (wind = 1, seed = Math.random() * 100, { cross = 0, gusts = 1, track = 0.028 } = {}) => {
    Object.assign(jump, {
      phase: 'gate', d: INRUN.gate, speed: 0, lean: -1, leanRate: 0, tilt: 0, tiltRate: 0, open: 0,
      wind, cross, gusts, track, load: 1, best: 0.12, blown: 0, blownTime: 0, tumble: 0, brake: 0, seed, time: 0, air: 0, push: null, pushed: false, early: 0, called: false, height: 0, shake: 0, wobble: 0, wobbleTime: 0, result: null,
    });
    const at = inrunAt(jump.d);
    jump.pos = [at.x, at.y, 0]; jump.vel = [0, 0, 0];
  };
  jump.reset();

  /* The wind at this moment: [against the jumper, across to their right], m/s. */
  jump.windNow = () => {
    const t = jump.time, k = jump.gusts;
    return [jump.wind + k * (0.25 * Math.abs(jump.wind) + 0.15) * gust(t * 0.6, jump.seed + 9), jump.cross * (1 + 0.5 * k * gust(t * 0.8, jump.seed + 21)) + 0.12 * k * gust(t * 1.9, jump.seed + 33)];
  };

  /* The one button: let go of the bar, jump, stand up to land. */
  jump.act = () => {
    if (jump.phase === 'gate') jump.phase = 'inrun';
    else if (jump.phase === 'inrun' && !jump.pushed && jump.d < 40 * HILL.scale) { jump.pushed = true; jump.early = jump.d; }
    else if (jump.phase === 'flight' && jump.air > 0.5) jump.called = true;
  };

  function leave(late) {
    const { alpha } = INRUN, v = jump.speed;
    // A push in the last metres of the table is worth the most; one made
    // before the curve is over pushes into a floor that is still falling away.
    const root = Math.sqrt(HILL.scale), miss = (late ? 9 : jump.early / root - 1.2);
    jump.push = jump.pushed || late ? Math.exp(-(miss * miss) / (2 * 4.2 * 4.2)) : 0;
    const up = (0.5 + 2.4 * jump.push) * root;
    jump.vel = [v * Math.cos(alpha) + up * Math.sin(alpha), -v * Math.sin(alpha) + up * Math.cos(alpha), 0];
    jump.pos = [0, 0.02, jump.pos[2]];
    jump.phase = 'flight';
    jump.lean = -0.8 + 0.2 * jump.push; jump.leanRate = 0.8 + 1.0 * jump.push;
    jump.takeoff = v;
  }

  function land(hit) {
    const x = jump.pos[0], slope = hillSlope(x);
    const mark = hillMark(x);
    const ready = jump.open, root = Math.sqrt(HILL.scale);
    // Legs are the same on every hill, so the smaller ones land softer. Only the
    // huge one is forgiven its speed, or nobody would stand on it.
    hit /= Math.max(1, root);
    // What a pair of legs can take falls as the body is less set for it.
    const limit = 2.6 + 3.0 * ready - 2.2 * Math.abs(jump.tilt) - 1.6 * Math.max(0, jump.lean);
    const fell = hit > limit || ready < 0.35 || Math.abs(jump.tilt) > 0.8 || jump.lean > 0.85 || Math.abs(jump.pos[2]) > hillHalf(x) - 0.5;
    const why = !fell ? '' : Math.abs(jump.pos[2]) > hillHalf(x) - 0.5 ? 'wide' : jump.lean > 0.85 ? 'tips' : ready < 0.35 ? 'flat' : Math.abs(jump.tilt) > 0.8 ? 'side' : 'hard';
    const telemark = !fell && ready > 0.75 && hit < limit - 1.2;
    const calm = Math.max(0, 1 - (jump.wobble / Math.max(jump.wobbleTime, 0.5)) * 2.4);
    const style = fell ? 6 + 3 * calm : 12 + 4 * calm + (telemark ? 4 : ready > 0.4 ? 2 : 0) - Math.min(2, Math.max(0, hit - 3) * 0.7);
    const metres = Math.round(mark * 2) / 2;
    // Five judges, each seeing it a little differently; the highest and the lowest mark are struck.
    const judges = [0, 1, 2, 3, 4].map((i) => Math.min(20, Math.max(1, Math.round((style + 0.7 * gust(i * 3.1 + 1, jump.seed * 7)) * 2) / 2)));
    const order = judges.map((mark, i) => [mark, i]).sort((a, b) => a[0] - b[0]);
    const struck = [order[0][1], order[4][1]];
    const marks = order[1][0] + order[2][0] + order[3][0];
    // Wind is paid for as the rules do it: points off for what a head wind carried, and a little more back for a tail wind.
    const mean = jump.blownTime > 0 ? jump.blown / jump.blownTime : 0;
    const windPoints = Math.round(-mean * (mean > 0 ? 1 : 1.21) * (HILL.hs - 36) / 20 * 10) / 10;
    jump.result = {
      metres, fell, why, telemark, hit, at: jump.time, early: jump.pushed ? jump.early - 1.2 * root : null, style: marks / 3, judges, struck, wind: mean, windPoints,
      push: jump.push, takeoff: jump.takeoff, air: jump.air,
      points: Math.max(0, Math.round((120 + (metres - HILL.k) * 1.2 / HILL.scale + marks + windPoints) * 10) / 10),
    };
    const along = jump.vel[0] * Math.cos(slope) - jump.vel[1] * Math.sin(slope);
    jump.speed = along * (fell ? 0.8 : 1);
    jump.phase = fell ? 'fall' : 'ride';
    jump.shake = Math.min(1.5, hit / 4);
    jump.landed = jump.time;
  }

  /* Seconds until the best moment to push, while on the inrun. */
  jump.toPush = () => {
    let d = jump.d, v = jump.speed, t = 0;
    const best = 1.2 * Math.sqrt(HILL.scale);
    while (d > best && t < 20) {
      const at = inrunAt(d);
      v += (G * (Math.sin(at.a) - jump.track * Math.cos(at.a)) - 0.0021 / HILL.scale * v * v) * (1 / 60);
      d -= v / 60; t += 1 / 60;
    }
    return t;
  };

  /* stick: x right, y forward, each -1 to 1. */
  jump.step = (dt, stick = { x: 0, y: 0 }) => {
    jump.time += dt;
    jump.shake *= Math.exp(-dt * 4);
    if (jump.phase === 'gate' || jump.phase === 'done') return;

    if (jump.phase === 'inrun') {
      const at = inrunAt(jump.d);
      jump.speed += (G * (Math.sin(at.a) - jump.track * Math.cos(at.a)) - 0.0021 / HILL.scale * jump.speed * jump.speed) * dt;
      jump.d -= jump.speed * dt;
      // Through the curve the track pushes back with more than the jumper's weight.
      const curved = jump.d > INRUN.table && jump.d < INRUN.table + INRUN.r1 * (INRUN.gamma - INRUN.alpha);
      jump.load = Math.cos(at.a) + (curved ? jump.speed * jump.speed / (INRUN.r1 * G) : 0);
      if (jump.d <= 0) { leave(!jump.pushed); return; }
      const now = inrunAt(jump.d);
      jump.pos = [now.x, now.y, 0];
      jump.vel = [jump.speed * Math.cos(now.a), -jump.speed * Math.sin(now.a), 0];
      jump.height = 0;
      return;
    }

    if (jump.phase === 'flight') {
      jump.air += dt;
      const t = jump.time, hard = 0.55 + 0.3 * Math.min(1, jump.air / 4) + 0.12 * Math.abs(jump.wind);
      // The body wants to fall further the way it is already going; the
      // jumper holds it. Forward over the tips it gets much worse.
      const tip = 1.3 + 3.0 * Math.max(0, jump.lean - 0.35);
      jump.leanRate += (tip * (jump.lean - 0.0) * 0.55 + gust(t, jump.seed) * 1.5 * hard + stick.y * 2.7 - jump.leanRate * 3.0) * dt;
      const [head, side] = jump.windNow();
      // Wind from one side gets under the ski on that side and lifts it.
      jump.tiltRate += (1.3 * jump.tilt + gust(t * 1.17, jump.seed + 40) * 1.7 * hard + side * 0.55 + stick.x * 3.4 - jump.tiltRate * 3.0) * dt;
      if (jump.called) {
        jump.open = Math.min(1, jump.open + dt / (0.42 * Math.sqrt(HILL.scale)));
        jump.leanRate += (-0.75 - jump.lean) * 9 * dt * jump.open;
        jump.tiltRate += -jump.tilt * 5 * dt * jump.open;
      }
      jump.lean += jump.leanRate * dt;
      jump.tilt += jump.tiltRate * dt;
      if (jump.lean < -1) { jump.lean = -1; jump.leanRate = Math.max(0, jump.leanRate); }
      if (jump.lean > 1.5) { jump.lean = 1.5; jump.leanRate = Math.min(0, jump.leanRate); }
      jump.tilt = Math.max(-1.2, Math.min(1.2, jump.tilt));
      if (!jump.called) { jump.wobble += (Math.abs(jump.lean - jump.best) + Math.abs(jump.tilt)) * dt; jump.wobbleTime += dt; }

      const [vx, vy, vz] = jump.vel;
      // What carries the body is the air going past it, and the air is moving too:
      // a head wind is more of it.
      // It blows along the hill, so a head wind comes up the slope as well as against the jumper.
      const lie = hillSlope(Math.max(0, jump.pos[0])), reach = head * WIND * Math.sqrt(HILL.scale);
      const ax = vx + reach * Math.cos(lie), ay = vy - reach * Math.sin(lie), az = vz - side;
      const air = Math.hypot(ax, ay, az);
      const near = Math.exp(-Math.max(0, jump.height) / (2.5 * HILL.scale));
      // The steeper the air comes up at the body, the further forward it has to lie to meet it flat:
      // off the table the skis are almost level with the flight, by the end the snow is coming up at 35 degrees.
      const steep = Math.atan2(-ay, ax);
      jump.best = 0.12 + Math.max(-0.2, Math.min(0.2, STEEPEN * (steep - 0.42)));
      const lying = jump.lean - jump.best + 0.12;
      const kl = lift(lying, jump.tilt, jump.open) * (1 + 0.22 * near), kd = drag(lying, jump.tilt, jump.open);
      jump.blown += head * dt; jump.blownTime += dt;
      const flat = Math.hypot(ax, ay), roll = jump.tilt * 0.5;
      const lx = -ay / flat, ly = ax / flat;
      jump.vel[0] += (-kd * air * ax + kl * air * air * lx * Math.cos(roll)) * dt;
      jump.vel[1] += (-G - kd * air * ay + kl * air * air * ly * Math.cos(roll)) * dt;
      jump.vel[2] += (-kd * air * az * 6 + kl * air * air * Math.sin(roll) * 0.8 - vz * 0.4) * dt;
      for (let i = 0; i < 3; i++) jump.pos[i] += jump.vel[i] * dt;
      jump.speed = Math.hypot(...jump.vel);
      if (jump.lean > 1.05) jump.tumbling = true;
      const floor = hillY(jump.pos[0]);
      jump.height = jump.pos[1] - floor;
      if (jump.height <= 0 && jump.pos[0] > 1) {
        const slope = hillSlope(jump.pos[0]);
        const hit = -(jump.vel[0] * Math.sin(slope) + jump.vel[1] * Math.cos(slope));
        jump.pos[1] = floor;
        land(hit);
      }
      return;
    }

    // On the snow again: sliding out on the skis, or on a hip.
    const x = jump.pos[0], slope = hillSlope(x);
    // Out on the flat the skis are swung across the hill, and it is their edges that stop the jumper.
    const far = 400 * HILL.scale;
    if (jump.phase === 'ride') jump.brake += ((x > far ? 1 : 0) - jump.brake) * Math.min(1, dt * 2.2);
    const rub = jump.phase === 'fall' ? 0.42 : 0.035 + 0.24 * jump.brake;
    // A fall goes over and over while there is speed to turn it, then slides.
    if (jump.phase === 'fall') jump.tumble += Math.max(0, jump.speed - 6) * 0.22 * Math.exp(-(jump.time - jump.landed) * 0.9) * dt;
    jump.speed += (G * (Math.sin(slope) - rub * Math.cos(slope)) - 0.0034 / HILL.scale * jump.speed * jump.speed) * dt;
    if (jump.phase === 'ride') {
      jump.lean += (-0.8 - jump.lean) * Math.min(1, dt * 5); jump.tilt += -jump.tilt * Math.min(1, dt * 5);
      jump.open = Math.min(1, jump.open + dt * 3);
    }
    jump.vel[2] *= Math.exp(-dt * 2.5);
    jump.pos[2] += jump.vel[2] * dt;
    const half = hillHalf(x) - 1;
    jump.pos[2] = Math.max(-half, Math.min(half, jump.pos[2]));
    if (jump.speed <= 0.4 && (slope < 0.05 || jump.phase === 'fall' && jump.speed <= 0)) { jump.speed = 0; jump.phase = 'done'; }
    if (x > HILL.end - 12) { jump.speed = 0; jump.phase = 'done'; }
    jump.pos[0] = x + jump.speed * Math.cos(slope) * dt;
    jump.pos[1] = hillY(jump.pos[0]);
    jump.vel[0] = jump.speed * Math.cos(slope); jump.vel[1] = -jump.speed * Math.sin(slope);
    jump.height = 0;
  };
  return jump;
}
