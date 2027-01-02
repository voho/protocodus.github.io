/* A skeleton sled on ice.

   The sled is a mass held on the surface of the channel. Its two freedoms are
   the surface's own coordinates (s along, q across), and the equations of
   motion are solved in them exactly: the surface's first and second
   derivatives give the acceleration the ice forces on the sled, so riding up
   a bend, the pressure in it, the swing back down and the drop out of a late
   exit are all consequences of speed and shape. None of them is scripted.

   The ice can only push. Where it falls away faster than the sled can follow,
   the sled leaves it and flies until it comes down again, and a sled that
   goes over the lip of a wall keeps going: across the bank and into the snow,
   as a body thrown through the air.

   On top of that sits the slider. A skeleton has no steering: pressing a
   shoulder and the opposite knee twists the frame, the runners bite unevenly
   and the sled yaws a few degrees. The groove at the back of the runners
   resists sliding sideways, so the yawed sled is pushed across the ice, and
   the same groove pulls it straight again when the pressure comes off. */
import { lipOf, bankFall } from './track.js';

export const G = 9.81;
export const STEP = 1 / 240;

const MASS = 115;             // slider and sled, kg (the men's limit is 120)
const AIR = 1.06;             // kg/m3 at 1,800 m and -5 C
const AREA = 0.038;           // drag area of a slider lying flat, m2
const FRICTION = 0.0046;      // steel on prepared ice
const GRIP = 5.2;             // side force per radian of yaw, per unit of load
const GRIP_MAX = 0.42;
const SCRUB = 0.9;            // what a yawed runner costs, per radian squared
const SCRUB_MAX = 0.03;       // a sled far askew slides on its runners' sides, and that has a limit
const KERB = 0.045;           // extra friction when the frame rubs a wall
const TOES = 0.085;           // dragging a shoe spike
const STEER = 12.5;           // rad/s2 the slider can put into the frame
const ALIGN = 130;            // how the groove straightens the sled
const YAW_DAMP = 15;
const STEER_FULL = 22;        // m/s at which a press has its whole effect; slower, the runners have less to bite with
// What a slider does without thinking: leans against the slide across the ice, a third of a full press at most.
const BALANCE = 0.35, BALANCE_MAX = 0.3;
const HALF_WIDTH = 0.19;
const LIP_HOLD = 11;          // m/s up a bend's wall that the boards on its lip still turn back
const LIP_BOARD = 0.3;   // metres of board past the lip that still catch a sled
const VAULT = 10;              // m/s sideways that carries a sled over a straight's low wall
const HIT = 0.06, HIT_FULL = 25;   // the share of its speed a hard hit on a wall costs, at this many m/s and above
const SKEW = 0.5;             // how much of a bounce off a wall leaves the frame askew
const TUMBLE_AREA = 0.32;     // drag area of a slider in the air, all arms and legs
const SNOW = 0.6;             // friction of a body ploughing through snow
const BODY = 0.16;            // how high a fallen slider's middle is off the snow
const ICE_BODY = 0.11;        // and of a racing suit on ice
export const OUT_FOR = 3.4;   // seconds a slider who has left the run is followed for
// The slider lies on the saddle and is held there by their own weight and grip. A knock from a wall
// throws the body across it, and it swings back like a mass on a spring.
const SEAT = 330, SEAT_DAMP = 13;   // 1/s2 and 1/s: about three swings a second, soon over
const BRACE = 2.5;                  // seconds a press keeps the slider braced for
const SEAT_KICK = 0.62;             // how much of what a wall takes from the sled the body keeps for a moment

/* How forgiving the ice is.
   seat: metres the body may be thrown across the saddle before it is off the sled (in the run, on the ice).
   askew: radians the sled may point away from its travel at speed before it rolls.
   drop: m/s a sled may land with and keep its slider.
   lip: m/s added to what the boards on a wall's lip turn back.
   balance: how much of the leaning against a slide the slider does without thinking.
   wobble: how far a body out of place steers the sled, as a press per metre.
   slack: how much further a wall throws a body that is not braced: a slider who is pressing the sled one way or the
     other, or was a moment ago, holds on; one lying loose is thrown this much further.
   back: the share of their pace a slider put back on the ice keeps.

   The three are set by a slider who never steers, on every run: Easy keeps them on the sled to the
   finish, Medium loses them at least once, Hard at least twice. The pilot comes down clean on all three. */
export const LEVELS = {
  easy: { seat: Infinity, askew: Infinity, drop: Infinity, lip: 3, balance: 1.5, wobble: 0, slack: 0, back: 0.9 },
  medium: { seat: 0.235, askew: 0.55, drop: 9, lip: 0, balance: 1, wobble: 1.6, slack: 0.3, back: 0.8 },
  hard: { seat: 0.17, askew: 0.44, drop: 6.5, lip: -1.5, balance: 0.55, wobble: 3.2, slack: 0.6, back: 0.7 },
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b, o) => {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z;
  return o;
};
const unit = (a) => {
  const k = 1 / (Math.hypot(a[0], a[1], a[2]) || 1);
  a[0] *= k; a[1] *= k; a[2] *= k;
  return a;
};

export function createSled(track, level = LEVELS.medium) {
  const sled = {
    s: 0, q: 0, ds: 0, dq: 0,   // where it is on the ice and how fast that changes
    yaw: 0, yawRate: 0,         // heading away from the direction of travel, right positive
    speed: 0, load: 1, side: 0, // m/s, g through the ice, g across it from gravity and steering
    rub: 0, slam: 0,
    air: 0,                     // seconds since it left the ice; 0 on it
    lift: 0,                    // metres off the ice, along the ice's normal at (s, q)
    off: false,                 // over the lip and out of the run
    tumble: 0,                  // radians a thrown slider has turned over
    rest: false,                // has stopped out there, or been followed for long enough
    plough: 0,                  // m/s through the snow out there; 0 in the air and on the ice
    crashed: false,             // the same as off; what the pilot and the checks ask
    spilled: false,             // off the sled, but in the run: thrown by a wall, a landing or a sled gone sideways
    brace: 0,                   // 1 while the slider is pressing the sled, fading after
    shift: 0, shiftRate: 0,     // metres the body lies off the middle of the saddle, right positive
    level,
    lossless: false,
    pos: [0, 0, 0], dir: [0, 0, 1], up: [0, 1, 0],
  };
  const v3 = () => [0, 0, 0];
  const o = v3(), sp = v3(), sm = v3(), qp = v3(), qm = v3(), pp = v3(), pm = v3(), mp = v3(), mm = v3();
  const Xs = v3(), Xq = v3(), n = v3(), v = v3(), e = v3(), K = v3(), f = v3();
  const at = v3(), vel = v3();                 // a sled in the air: where, and how fast
  const mid = {}, cut = {}, edge = {};
  const H = 0.25, W = 0.02;
  let hurt = 0, spin = 0, board = 0, lipWas = 0;

  /* First and second derivatives of the surface where the sled is. */
  function shape() {
    const { s, q } = sled;
    track.point(s, q, o);
    track.point(s + H, q, sp); track.point(s - H, q, sm);
    track.point(s, q + W, qp); track.point(s, q - W, qm);
    track.point(s + H, q + W, pp); track.point(s + H, q - W, pm);
    track.point(s - H, q + W, mp); track.point(s - H, q - W, mm);
    const a = sled.ds * sled.ds, b = 2 * sled.ds * sled.dq, c = sled.dq * sled.dq;
    for (let i = 0; i < 3; i++) {
      Xs[i] = (sp[i] - sm[i]) / (2 * H);
      Xq[i] = (qp[i] - qm[i]) / (2 * W);
      K[i] = a * (sp[i] - 2 * o[i] + sm[i]) / (H * H)
        + b * (pp[i] - pm[i] - mp[i] + mm[i]) / (4 * H * W)
        + c * (qp[i] - 2 * o[i] + qm[i]) / (W * W);
      v[i] = Xs[i] * sled.ds + Xq[i] * sled.dq;
    }
    unit(cross(Xq, Xs, n));
  }

  function leave(over) {
    for (let i = 0; i < 3; i++) { at[i] = o[i]; vel[i] = v[i]; }
    sled.air = 1e-6;
    sled.load = 0; sled.rub = 0;
    if (over) {
      sled.off = sled.crashed = true;
      spin = 5 + sled.speed * 0.16;
    }
  }

  /* Off the sled and still in the run. `why`: 'wall', 'askew' or 'drop'. */
  function spill(why) {
    shape();
    leave(true);
    sled.spilled = true; sled.why = why;
    spin = 2 + sled.speed * 0.05;
  }

  /* The velocity a sled on or off the ice has, written to `out`. For whoever takes over from here. */
  function velocity(out) {
    if (sled.air > 0) { out[0] = vel[0]; out[1] = vel[1]; out[2] = vel[2]; return out; }
    shape();
    out[0] = v[0]; out[1] = v[1]; out[2] = v[2];
    return out;
  }

  /* Where a point in the air is over the run: s, and in the slice across the
     run there, the nearest point of the ice (or of the wall carried on upward
     past its lip) and the height over it. */
  const where = { s: 0, side: 1, q: 0, d: 0, lip: 0, out: 0, top: 0, ice: 0, y: 0 };
  function locate() {
    let s = sled.s;
    for (let i = 0; i < 3; i++) {
      track.centre(s, mid);
      s += (at[0] - mid.x) * mid.fx + (at[2] - mid.z) * mid.fz;
    }
    track.centre(s, mid);
    const a = (at[2] - mid.z) * mid.fx - (at[0] - mid.x) * mid.fz, y = at[1] - mid.y;
    const side = a < 0 ? -1 : 1, rise = a < 0 ? mid.left : mid.right, A = Math.abs(a), lip = lipOf(rise);
    let q = Math.min(Math.abs(sled.q), lip + 30);
    for (let i = 0; i < 6; i++) {
      track.across(q, rise, cut);
      q = Math.max(0, q + (A - cut.a) * Math.cos(cut.tilt) + (y - cut.h) * Math.sin(cut.tilt));
    }
    track.across(q, rise, cut);
    track.across(lip, rise, edge);
    where.s = s; where.side = side; where.q = q; where.lip = lip;
    where.d = (y - cut.h) * Math.cos(cut.tilt) - (A - cut.a) * Math.sin(cut.tilt);
    where.out = A - edge.a;               // metres beyond the lip, level
    where.top = edge.h; where.y = mid.y;
    where.ice = mid.y + (q < lip ? cut.h : edge.h);
  }

  /* Back on the ice: what the sled had along the surface it keeps. */
  function land() {
    sled.s = where.s; sled.q = where.side * where.q;
    shape();
    const E = dot(Xs, Xs), F = dot(Xs, Xq), Q = dot(Xq, Xq), D = E * Q - F * F;
    const a = dot(vel, Xs), b = dot(vel, Xq), into = -dot(vel, n);
    sled.ds = (a * Q - b * F) / D;
    sled.dq = (b * E - a * F) / D;
    if (into > 0.8) {
      sled.slam = Math.min(1, into / 6);
      sled.ds *= 1 - 0.05 * sled.slam;
    }
    sled.air = 0; sled.lift = 0;
    // Come down too hard and the sled stays where it is and the slider does not.
    if (into > sled.level.drop && !sled.lossless) spill('drop');
  }

  function fly(dt) {
    const speed = Math.hypot(vel[0], vel[1], vel[2]);
    const drag = 0.5 * AIR * (sled.off ? TUMBLE_AREA : AREA) * speed / MASS;
    for (let i = 0; i < 3; i++) vel[i] -= vel[i] * drag * dt;
    vel[1] -= G * dt;
    for (let i = 0; i < 3; i++) at[i] += vel[i] * dt;
    sled.air += dt;
    sled.slam = sled.plough = 0;
    sled.speed = speed;
    locate();
    if (!sled.off && where.d <= 0) {
      // Down on the ice again, or on the boards along the lip, which are a hand wide and part of the run.
      if (where.q < where.lip + LIP_BOARD) { where.q = Math.min(where.q, where.lip - HALF_WIDTH); land(); return; }
      sled.off = sled.crashed = true;
      spin = 5 + speed * 0.16;
    }
    sled.s = where.s; sled.q = where.side * where.q; sled.lift = where.d;
    if (!sled.off) return;

    // Out of the run there is the bank, then the land, and no more ice.
    let floor = where.ice;
    if (where.out > 0) {
      const land = track.ground ? track.ground(at[0], at[2]) : where.y - 0.4;
      const fall = bankFall(where.top, where.out);
      floor = (where.y + where.top) * (1 - fall) + land * fall;
    }
    sled.tumble += spin * dt;
    if (at[1] < floor + BODY) {
      at[1] = floor + BODY;
      const into = -vel[1];
      if (into > 0) {
        const hard = into > 1.5;
        vel[1] = hard ? into * 0.24 : 0;
        if (hard) { sled.slam = Math.min(1, into / 8); vel[0] *= 0.8; vel[2] *= 0.8; spin *= 0.75; }
      }
      const level = Math.hypot(vel[0], vel[2]), lose = Math.min(level, (where.out > 0 ? SNOW : ICE_BODY) * G * dt);
      if (level > 0) { vel[0] -= vel[0] / level * lose; vel[2] -= vel[2] / level * lose; }
      spin *= Math.exp(-2.5 * dt);
      if (level < 1) sled.rest = true;
      sled.plough = level;
      sled.lift = where.d + (floor + BODY - at[1]);
    }
    if (sled.air > OUT_FOR) sled.rest = true;
  }

  /* input: steer -1..1 (right positive), toes 0..1 */
  function step(input, dt = STEP) {
    if (sled.air > 0) { fly(dt); return; }
    shape();
    const speed = Math.hypot(v[0], v[1], v[2]);
    sled.speed = speed;
    const still = speed < 0.05;
    const inv = still ? 0 : 1 / speed;
    const push = dot(K, n) + G * n[1];                // m/s2 the ice must push with
    if (push < 0 && !still && !sled.lossless) { leave(false); return; }
    const load = Math.max(0, push);
    sled.load += (load / G - sled.load) * Math.min(1, dt * 40);

    // right-hand direction on the ice, across the travel
    const dir = still ? unit([...Xs]) : [v[0] * inv, v[1] * inv, v[2] * inv];
    cross(dir, n, e);

    track.centre(sled.s, mid);
    const rise = sled.q < 0 ? mid.left : mid.right;
    const over = Math.abs(sled.q) + HALF_WIDTH - (0.72 - 0.38 * rise) - 0.05;
    // In a bend the wall is the road. Out of one it only rubs speed off.
    sled.rub = board > 0 ? 1 : Math.max(0, Math.min(1, over * 4)) * (1 - Math.min(1, rise * 4));

    let along = 0, across = 0;
    if (!sled.lossless) {
      const grip = Math.max(-GRIP_MAX, Math.min(GRIP_MAX, GRIP * sled.yaw));
      across = load * grip;
      const resist = FRICTION + Math.min(SCRUB_MAX, SCRUB * sled.yaw * sled.yaw) + KERB * sled.rub + TOES * input.toes;
      // The air is met at the sled's speed through it: a wind in the face (track.wind, east and south in m/s) is more of it.
      const through = speed - (track.wind ? track.wind[0] * dir[0] + track.wind[1] * dir[2] : 0);
      along = -load * resist * (still ? 0 : 1) - 0.5 * AIR * AREA * through * Math.abs(through) / MASS;
    }
    for (let i = 0; i < 3; i++) f[i] = dir[i] * along + e[i] * across - K[i];
    f[1] -= G;

    const E = dot(Xs, Xs), F = dot(Xs, Xq), Q = dot(Xq, Xq), D = E * Q - F * F;
    const a = dot(f, Xs), b = dot(f, Xq);
    sled.ds += (a * Q - b * F) / D * dt;
    sled.dq += (b * E - a * F) / D * dt;
    sled.s += sled.ds * dt;
    sled.q += sled.dq * dt;

    /* The path itself turns on the ice, under gravity and the side force. The
       sled turns after it only because the grooves drag it round. */
    const sideways = across - G * e[1];
    sled.side = sideways / G;
    const bite = Math.min(1, speed / 12) * Math.min(1.6, 0.55 + 0.45 * sled.load);
    const turn = still ? 0 : Math.max(-2, Math.min(2, sideways * inv));
    const lean = Math.max(-BALANCE_MAX, Math.min(BALANCE_MAX, -sled.dq * BALANCE)) * sled.level.balance;
    // A body thrown across the saddle leans on that runner until it is back in the middle.
    sled.shiftRate += (-SEAT * sled.shift - SEAT_DAMP * sled.shiftRate) * dt;
    sled.shift += sled.shiftRate * dt;
    // Whoever has pressed the sled lately has a grip on it still.
    sled.brace = Math.max(Math.min(1, Math.abs(input.steer)), sled.brace - dt / BRACE);
    const steer = Math.max(-1.3, Math.min(1.3, input.steer + (1 - Math.abs(input.steer)) * lean + sled.shift * sled.level.wobble));
    sled.yawRate += (steer * STEER * (1 + 0.5 * input.toes) * bite * Math.min(1, speed / STEER_FULL) - ALIGN * bite * sled.yaw - YAW_DAMP * sled.yawRate) * dt;
    sled.yaw += (sled.yawRate - turn) * dt;

    sled.slam = 0;
    hurt = Math.max(0, hurt - dt);
    board = Math.max(0, board - dt);
    const lip = lipOf(rise) - HALF_WIDTH;
    // Where a bend's wall runs out, its lip comes down on a sled still high on it, and takes the sled down with it.
    const sink = Math.min(0, (lip - lipWas) / dt);
    lipWas = lip;
    if (Math.abs(sled.q) > lip) {
      const out = Math.sign(sled.q), hit = out * sled.dq;
      sled.q = out * lip;
      // A bend's wall ends in boards that turn a sled back down, up to a point.
      if (hit > VAULT + (LIP_HOLD - VAULT) * Math.min(1, rise * 1.5) + sled.level.lip && !sled.lossless) {
        shape();
        leave(true);
      } else if (hit > 1.2 || board === 0) {
        sled.slam = Math.min(1, 0.35 + hit / 7);
        if (hurt === 0) { sled.ds *= 1 - HIT * sled.slam * Math.min(1, speed / HIT_FULL); hurt = 1.6; }
        // The wall turns the travel at once and the frame only half as far, so
        // the grooves are left across the new way and drag the bounce out of it.
        const was = Math.atan2(sled.dq, sled.ds);
        sled.dq = -out * Math.max(0.8, hit * 0.35);
        sled.yaw -= (Math.atan2(sled.dq, sled.ds) - was) * SKEW;
        // The body was going the sled's way and the sled no longer is.
        sled.shiftRate += out * (hit + Math.abs(sled.dq)) * SEAT_KICK * Math.min(1, speed / 12) * (1 + sled.level.slack * (1 - sled.brace));
      } else sled.dq = out * Math.max(sink, -12);       // held against the boards, grinding along them
      board = 0.12;
    }
    if (!sled.lossless && sled.air === 0) {
      if (Math.abs(sled.shift) > sled.level.seat) spill('wall');
      else if (Math.abs(sled.yaw) > sled.level.askew && speed > 14) spill('askew');
    }
  }

  /* Where the sled is and which way it points, for drawing. Not part of a step. */
  function pose(banked = false) {
    shape();
    const speed = Math.hypot(v[0], v[1], v[2]);
    const d = sled.air > 0 ? [...vel] : speed < 0.05 ? [...Xs] : [...v];
    // Off the ice the heading is kept level, and the tumbling is the drawing's to add.
    // (`banked` asks for the ice's own lean all the same: the moment a slider leaves it, they still lie as it leans.)
    if (sled.off && !banked) { d[1] = 0; n[0] = 0; n[1] = 1; n[2] = 0; if (Math.hypot(d[0], d[2]) < 0.2) { d[0] = Xs[0]; d[2] = Xs[2]; } }
    unit(d);
    cross(d, n, e);
    unit(e);
    cross(n, e, d);
    const c = Math.cos(sled.yaw), k = Math.sin(sled.yaw);
    for (let i = 0; i < 3; i++) {
      sled.pos[i] = sled.air > 0 ? at[i] : o[i] + (sled.off ? 0 : n[i] * sled.lift);
      sled.dir[i] = d[i] * c + e[i] * k;
      sled.up[i] = n[i];
    }
    // A sled read back from a tape has no flight of its own: (s, q, lift) say where it was.
    if (sled.off && !(sled.air > 0)) {
      track.centre(sled.s, mid);
      const side = sled.q < 0 ? -1 : 1, rise = sled.q < 0 ? mid.left : mid.right;
      track.across(Math.abs(sled.q), rise, cut);
      const a = cut.a - Math.sin(cut.tilt) * sled.lift, h = cut.h + Math.cos(cut.tilt) * sled.lift;
      sled.pos[0] = mid.x - mid.fz * a * side; sled.pos[1] = mid.y + h; sled.pos[2] = mid.z + mid.fx * a * side;
    }
  }

  function place(s, q = 0, speed = 0) {
    Object.assign(sled, {
      s, q, ds: speed, dq: 0, yaw: 0, yawRate: 0, speed, load: 1, side: 0, rub: 0, slam: 0,
      air: 0, lift: 0, off: false, tumble: 0, rest: false, plough: 0, crashed: false, spilled: false, shift: 0, shiftRate: 0, brace: 0,
    });
    hurt = 0; board = 0;
    pose();
  }

  /* Take over another sled's state, to imagine its next second. */
  function set(other) {
    for (const k of ['s', 'q', 'ds', 'dq', 'yaw', 'yawRate', 'speed', 'load', 'crashed', 'off', 'shift', 'shiftRate', 'brace', 'level']) sled[k] = other[k];
    sled.air = 0; sled.lift = 0;
    hurt = 0;
  }

  const energy = () => { shape(); return 0.5 * dot(v, v) + G * o[1]; };

  return Object.assign(sled, { step, place, set, pose, energy, velocity });
}
