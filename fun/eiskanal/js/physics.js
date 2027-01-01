/* A skeleton sled on ice.

   The sled is a mass held on the surface of the channel. Its two freedoms are
   the surface's own coordinates (s along, q across), and the equations of
   motion are solved in them exactly: the surface's first and second
   derivatives give the acceleration the ice forces on the sled, so riding up
   a bend, the pressure in it, the swing back down and the drop out of a late
   exit are all consequences of speed and shape. None of them is scripted.

   On top of that sits the slider. A skeleton has no steering: pressing a
   shoulder and the opposite knee twists the frame, the runners bite unevenly
   and the sled yaws a few degrees. The groove at the back of the runners
   resists sliding sideways, so the yawed sled is pushed across the ice, and
   the same groove pulls it straight again when the pressure comes off. */

export const G = 9.81;
export const STEP = 1 / 240;

const MASS = 115;             // slider and sled, kg (the men's limit is 120)
const AIR = 1.06;             // kg/m3 at 1,800 m and -5 C
const AREA = 0.038;           // drag area of a slider lying flat, m2
const FRICTION = 0.0046;      // steel on prepared ice
const GRIP = 5.2;             // side force per radian of yaw, per unit of load
const GRIP_MAX = 0.42;
const SCRUB = 0.9;            // what a yawed runner costs, per radian squared
const KERB = 0.045;           // extra friction when the frame rubs a wall
const TOES = 0.085;           // dragging a shoe spike
const STEER = 12.5;           // rad/s2 the slider can put into the frame
const ALIGN = 130;            // how the groove straightens the sled
const YAW_DAMP = 15;
const HALF_WIDTH = 0.19;
const OVER = 10.5;              // m/s into the lip of a wall that no one holds on to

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

export function createSled(track) {
  const sled = {
    s: 0, q: 0, ds: 0, dq: 0,   // where it is on the ice and how fast that changes
    yaw: 0, yawRate: 0,         // heading away from the direction of travel, right positive
    speed: 0, load: 1, side: 0, // m/s, g through the ice, g across it from gravity and steering
    rub: 0, slam: 0, crashed: false,
    drag: true, lossless: false,
    pos: [0, 0, 0], dir: [0, 0, 1], up: [0, 1, 0],
  };
  const v3 = () => [0, 0, 0];
  const o = v3(), sp = v3(), sm = v3(), qp = v3(), qm = v3(), pp = v3(), pm = v3(), mp = v3(), mm = v3();
  const Xs = v3(), Xq = v3(), n = v3(), v = v3(), e = v3(), K = v3(), f = v3();
  const H = 0.25, W = 0.02;
  let hurt = 0;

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

  /* input: steer -1..1 (right positive), toes 0..1 */
  function step(input, dt = STEP) {
    shape();
    const speed = Math.hypot(v[0], v[1], v[2]);
    sled.speed = speed;
    const still = speed < 0.05;
    const inv = still ? 0 : 1 / speed;
    const load = Math.max(0, dot(K, n) + G * n[1]);   // m/s2 through the ice
    sled.load += (load / G - sled.load) * Math.min(1, dt * 40);

    // right-hand direction on the ice, across the travel
    const dir = still ? unit([...Xs]) : [v[0] * inv, v[1] * inv, v[2] * inv];
    cross(dir, n, e);

    const mid = track.centre(sled.s);
    const rise = sled.q < 0 ? mid.left : mid.right;
    const over = Math.abs(sled.q) + HALF_WIDTH - (0.72 - 0.38 * rise) - 0.05;
    // In a bend the wall is the road. Out of one it only rubs speed off.
    sled.rub = Math.max(0, Math.min(1, over * 4)) * (1 - Math.min(1, rise * 4));

    let along = 0, across = 0;
    if (!sled.lossless) {
      const grip = Math.max(-GRIP_MAX, Math.min(GRIP_MAX, GRIP * sled.yaw));
      across = load * grip;
      const resist = FRICTION + SCRUB * sled.yaw * sled.yaw + KERB * sled.rub + TOES * input.toes;
      along = -load * resist * (still ? 0 : 1) - 0.5 * AIR * AREA * speed * speed / MASS;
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
    sled.yawRate += (input.steer * STEER * (1 + 0.5 * input.toes) * bite - ALIGN * bite * sled.yaw - YAW_DAMP * sled.yawRate) * dt;
    sled.yaw += (sled.yawRate - turn) * dt;

    sled.slam = 0;
    hurt = Math.max(0, hurt - dt);
    const lip = track.lip(sled.s, sled.q) - HALF_WIDTH;
    const beyond = Math.abs(sled.q) - lip;
    if (beyond > 0) {
      const hit = Math.abs(sled.dq);
      if (hit > OVER) sled.crashed = true;
      else {
        sled.slam = Math.min(1, 0.35 + hit / 7);
        if (hurt === 0) { sled.ds *= 1 - 0.07 * sled.slam; hurt = 1.6; }
        sled.q = Math.sign(sled.q) * lip;
        sled.dq = -Math.sign(sled.q) * Math.max(0.8, hit * 0.35);
      }
    }
  }

  /* Where the sled is and which way it points, for drawing. Not part of a step. */
  function pose() {
    shape();
    const speed = Math.hypot(v[0], v[1], v[2]);
    const d = speed < 0.05 ? [...Xs] : [...v];
    unit(d);
    cross(d, n, e);
    const c = Math.cos(sled.yaw), k = Math.sin(sled.yaw);
    for (let i = 0; i < 3; i++) {
      sled.pos[i] = o[i];
      sled.dir[i] = d[i] * c + e[i] * k;
      sled.up[i] = n[i];
    }
  }

  function place(s, q = 0, speed = 0) {
    Object.assign(sled, {
      s, q, ds: speed, dq: 0, yaw: 0, yawRate: 0, speed, load: 1, side: 0, rub: 0, slam: 0, crashed: false,
    });
    hurt = 0;
    pose();
  }

  /* Take over another sled's state, to imagine its next second. */
  function set(other) {
    for (const k of ['s', 'q', 'ds', 'dq', 'yaw', 'yawRate', 'speed', 'load', 'crashed']) sled[k] = other[k];
    hurt = 0;
  }

  const energy = () => { shape(); return 0.5 * dot(v, v) + G * o[1]; };

  return Object.assign(sled, { step, place, set, pose, energy });
}
