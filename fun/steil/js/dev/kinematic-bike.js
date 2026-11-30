/* DEVELOPMENT STAND-IN for bike.js. Delete this file when main.js rides the
   real bike.

   It has the real bike's interface and no physics: it rolls down the centre
   line at a speed that follows the grade and the corners, and fills every
   field of the snapshot with what a bike doing that would report. That is
   enough to build and test the camera, the model, the HUD, the sound and the
   run rules before the physics exists.

   Three things are there only for those tests. Over the deck of every
   tabletop it reports a short flight (mode 1, with 'launch' and 'land'
   events). Past the finish it jumps back behind the start line. And
   debugCrash() throws bike and rider into a ballistic tumble (mode 2); it
   never crashes by itself.

   World axes: +X east, +Y up, +Z south. Frame axes: +x left, +y up,
   +z forward. Every signed quantity is positive to the left. */
import { BIKE } from '../config.js';
import { setAttitude } from '../snapshot.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export function createKinematicBike(world, { speed: cruise = 9, assist = 'assisted' } = {}) {
  const { track } = world;
  const dt = BIKE.dt, g = BIKE.gravity;
  const geom = BIKE.geom;
  const radius = geom.wheelRadius;
  // Where the axles sit ahead of the bottom bracket; the fork's axle is given
  // in the fork's own tilted space.
  const rearZ = geom.rearAxle[1];
  const frontZ = geom.headset[1] - geom.forkAxle[0] * Math.sin(geom.headAngle) + geom.forkAxle[1] * Math.cos(geom.headAngle);
  const wheelbase = frontZ - rearZ;
  const decks = track.features.filter((feature) => feature.type === 'tabletop')
    .map((feature) => ({ from: feature.s0 + feature.lipLen, to: feature.s0 + feature.lipLen + feature.top }));
  // Where the five rider particles start a tumble, in frame space: head,
  // chest, hips, left foot, right foot.
  const BODY = [0, 1.0, 0.25, 0, 0.75, 0.05, 0, 0.55, -0.2, 0.13, 0.05, 0.1, -0.13, 0.05, -0.1];

  const S = {
    epoch: 0, mode: 0, assist,
    s: track.startS, v: 0, lean: 0, airTime: 0, hop: 0,
    spin: 0, crank: 0, cadence: 0,
    pedal: 0, brake: 0, shift: 0, preload: 0,
    // Frame origin, velocity and attitude; in a tumble these are integrated, otherwise posed.
    px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
    qx: 0, qy: 0, qz: 0, qw: 1,
    // Tumble: the axis the bike spins about and how fast.
    wx: 0, wy: 0, wz: 0,
    // Contact points, ground normal and surfaces under the wheels.
    cFx: 0, cFy: 0, cFz: 0, cRx: 0, cRy: 0, cRz: 0,
    nx: 0, ny: 1, nz: 0, surfaceF: 0, surfaceR: 0,
    curvature: 0,
    tumble: new Float32Array(15),
    tumbleV: new Float32Array(15),
  };
  const hintF = { s: 0 }, hintR = { s: 0 };
  const frame = {}, spot = {}, under = {};
  const listeners = new Map();

  function emit(event, payload) {
    for (const fn of listeners.get(event) ?? []) fn(payload);
  }

  /* Stand the bike on the centre line at S.s: both wheels on the ground one
     wheelbase apart, the frame along the line between them and leaned into
     the corner by the angle that balances it. */
  function pose() {
    track.frameAt(S.s + rearZ, frame);
    const rx = frame.x, rz = frame.z;
    world.sample(rx, rz, hintR, under);
    const ry = under.y;
    let nx = under.nx, ny = under.ny, nz = under.nz;
    S.surfaceR = under.surface;
    // On a slope the front wheel is less than a wheelbase ahead in plan;
    // two corrections put it within millimetres of the right distance.
    let ahead = wheelbase;
    for (let n = 0; n < 2; n++) {
      track.frameAt(S.s + rearZ + ahead, frame);
      ahead *= wheelbase / Math.hypot(ahead, world.height(frame.x, frame.z, hintF) - ry);
    }
    track.frameAt(S.s + rearZ + ahead, frame);
    world.sample(frame.x, frame.z, hintF, under);
    S.surfaceF = under.surface;
    nx += under.nx; ny += under.ny; nz += under.nz;
    const scale = 1 / Math.hypot(nx, ny, nz);
    S.nx = nx * scale; S.ny = ny * scale; S.nz = nz * scale;

    let fx = frame.x - rx, fy = under.y - ry, fz = frame.z - rz;
    const along = 1 / Math.hypot(fx, fy, fz);
    fx *= along; fy *= along; fz *= along;
    // Level left of the heading, and the up that is square to both.
    const level = Math.hypot(fx, fz);
    const lx = fz / level, lz = -fx / level;
    const ux = -fx * fy / level, uy = level, uz = -fz * fy / level;
    const cos = Math.cos(S.lean), sin = Math.sin(S.lean);
    const leftX = lx * cos - ux * sin, leftY = -uy * sin, leftZ = lz * cos - uz * sin;
    const upX = ux * cos + lx * sin, upY = uy * cos, upZ = uz * cos + lz * sin;

    S.cRx = rx; S.cRy = ry; S.cRz = rz;
    S.cFx = frame.x; S.cFy = under.y; S.cFz = frame.z;
    S.px = rx + upX * geom.bbHeight - fx * rearZ;
    S.py = ry + upY * geom.bbHeight - fy * rearZ + S.hop;
    S.pz = rz + upZ * geom.bbHeight - fz * rearZ;
    S.vx = fx * S.v; S.vy = fy * S.v; S.vz = fz * S.v;

    // The rotation whose columns are the frame's left, up and forward axes.
    const trace = leftX + upY + fz;
    if (trace > 0) {
      const k = 0.5 / Math.sqrt(trace + 1);
      S.qw = 0.25 / k;
      S.qx = (upZ - fy) * k;
      S.qy = (fx - leftZ) * k;
      S.qz = (leftY - upX) * k;
    } else {
      // Heading back north, more than a third of a turn round: up is then the steadiest axis.
      const k = 0.5 / Math.sqrt(1 + upY - leftX - fz);
      S.qw = (fx - leftZ) * k;
      S.qx = (upX + leftY) * k;
      S.qy = 0.25 / k;
      S.qz = (fy + upZ) * k;
    }
  }

  function reset({ x, z, speed = 0 }) {
    track.locate(x, z, null, spot);
    S.epoch++;
    S.mode = 0;
    S.s = spot.s;
    S.v = speed;
    S.lean = 0;
    S.airTime = 0;
    S.hop = 0;
    S.spin = 0;
    S.crank = 0;
    S.cadence = 0;
    hintF.s = hintR.s = S.s;
    pose();
  }

  /* Bike and rider particles fly, bounce and slide to a stop. */
  function tumble() {
    const drag = Math.exp(-3 * dt);
    S.vy -= g * dt;
    S.px += S.vx * dt; S.py += S.vy * dt; S.pz += S.vz * dt;
    const floor = world.height(S.px, S.pz, null) + radius;
    if (S.py < floor) {
      S.py = floor;
      if (S.vy < 0) S.vy *= -0.3;
      S.vx *= drag; S.vz *= drag;
      S.wx *= drag; S.wy *= drag; S.wz *= drag;
    }
    // q ← q + ½·dt·ω·q, renormalised.
    const { qx, qy, qz, qw } = S;
    const hx = 0.5 * dt * S.wx, hy = 0.5 * dt * S.wy, hz = 0.5 * dt * S.wz;
    const ax = qx + hx * qw + hy * qz - hz * qy, ay = qy + hy * qw + hz * qx - hx * qz;
    const az = qz + hz * qw + hx * qy - hy * qx, aw = qw - hx * qx - hy * qy - hz * qz;
    const unit = 1 / Math.hypot(ax, ay, az, aw);
    S.qx = ax * unit; S.qy = ay * unit; S.qz = az * unit; S.qw = aw * unit;

    const p = S.tumble, v = S.tumbleV;
    for (let i = 0; i < 15; i += 3) {
      v[i + 1] -= g * dt;
      p[i] += v[i] * dt; p[i + 1] += v[i + 1] * dt; p[i + 2] += v[i + 2] * dt;
      const ground = world.height(p[i], p[i + 2], null) + 0.1;
      if (p[i + 1] < ground) {
        p[i + 1] = ground;
        if (v[i + 1] < 0) v[i + 1] *= -0.25;
        v[i] *= drag; v[i + 2] *= drag;
      }
    }
    S.v = Math.hypot(S.vx, S.vy, S.vz);
    S.airTime += dt;
  }

  function step(control) {
    S.pedal = control.pedal;
    S.brake = control.brake;
    S.shift = control.shift;
    S.preload = control.hop ? 1 : 0;
    if (S.mode === 2) {
      tumble();
      return;
    }

    track.frameAt(S.s, frame);
    S.curvature = frame.curvature;
    // Faster where it is steep, no faster through a corner than 0.7 g of
    // side force allows, and the controls nudge it either way.
    let target = cruise * clamp(1 + 2 * (frame.grade - 0.15), 0.5, 1.6);
    if (frame.curvature !== 0) target = Math.min(target, Math.sqrt(0.7 * g / Math.abs(frame.curvature)));
    target *= 1 + 0.2 * control.pedal - 0.7 * control.brake;
    S.v += clamp(target - S.v, -6 * dt, 3 * dt);
    // s is plan distance; the speed is along the slope.
    S.s += S.v * dt / Math.hypot(1, frame.grade);
    S.lean += (Math.atan(S.v * S.v * frame.curvature / g) - S.lean) * Math.min(1, 8 * dt);
    S.spin += S.v / radius * dt;
    S.cadence = control.pedal > 0 ? Math.min(S.v / radius / BIKE.drive.ratio, BIKE.drive.cadenceMax) : 0;
    S.crank += S.cadence * dt;

    if (S.s > track.finishS + 30) {
      // Round again: back to just behind the start line, as a respawn would.
      track.frameAt(track.startS - 3, frame);
      reset({ x: frame.x, z: frame.z, speed: 0.5 * cruise });
      return;
    }

    const deck = decks.find((span) => S.s >= span.from && S.s < span.to);
    if (deck) {
      if (S.mode === 0) emit('launch', { speed: S.v });
      S.mode = 1;
      S.airTime += dt;
      const t = (S.s - deck.from) / (deck.to - deck.from);
      S.hop = 1.4 * t * (1 - t);
    } else if (S.mode === 1) {
      S.mode = 0;
      S.airTime = 0;
      S.hop = 0;
      emit('land', { vn: 2, quality: 'clean' });
    }
    pose();
  }

  /* For tests: come off here and now. The bike somersaults forward; the
     five rider particles are thrown ahead of it. */
  function debugCrash() {
    if (S.mode === 2) return;
    const speed = S.v;
    // The frame's axes, from its quaternion.
    const { qx, qy, qz, qw } = S;
    const axes = [
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qw * qz), 2 * (qx * qz - qw * qy),
      2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx),
      2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy),
    ];
    for (let i = 0; i < 15; i += 3) {
      const [x, y, z] = [BODY[i], BODY[i + 1], BODY[i + 2]];
      S.tumble[i] = S.px + axes[0] * x + axes[3] * y + axes[6] * z;
      S.tumble[i + 1] = S.py + axes[1] * x + axes[4] * y + axes[7] * z;
      S.tumble[i + 2] = S.pz + axes[2] * x + axes[5] * y + axes[8] * z;
      // Higher parts are thrown harder, so the body pitches over the bars.
      S.tumbleV[i] = S.vx * (1 + 0.2 * y);
      S.tumbleV[i + 1] = S.vy + 1.5 + 2 * y;
      S.tumbleV[i + 2] = S.vz * (1 + 0.2 * y);
    }
    // Nose-down about the frame's left axis.
    S.wx = 7 * axes[0]; S.wy = 7 * axes[1]; S.wz = 7 * axes[2];
    S.vx *= 0.7; S.vz *= 0.7;
    S.vy += 2;
    S.mode = 2;
    S.airTime = 0;
    S.hop = 0;
    emit('crash', { cause: 'debug', speed });
  }

  function snapshot(out) {
    const riding = S.mode === 0;
    const crashed = S.mode === 2;
    // Weight on the wheels in units of standing weight: the corner adds to it.
    const load = riding ? Math.hypot(1, S.v * S.v * S.curvature / g) : 0;
    const omega = crashed ? 0 : S.v / radius;
    out.epoch = S.epoch;
    out.px = S.px; out.py = S.py; out.pz = S.pz;
    out.qx = S.qx; out.qy = S.qy; out.qz = S.qz; out.qw = S.qw;
    out.vx = S.vx; out.vy = S.vy; out.vz = S.vz;
    out.speed = S.v;
    out.steer = crashed ? 0 : Math.atan(wheelbase * S.curvature);
    out.spinF = S.spin; out.spinR = S.spin; out.crank = S.crank;
    out.omegaF = omega; out.omegaR = omega; out.cadence = S.cadence;
    out.freehub = Math.max(0, omega - S.cadence * BIKE.drive.ratio);
    out.riderX = 0;
    out.riderY = crashed ? 0 : -0.04 * (load - 1) - 0.08 * S.preload;
    out.riderZ = crashed ? 0 : BIKE.rider.shift * S.shift - 0.1 * S.brake;
    out.riderLean = crashed ? 0 : -0.2 * S.lean;
    out.dab = riding && S.v < 1 ? 1 : 0;
    out.contactF = riding ? 1 : 0; out.contactR = out.contactF;
    out.loadF = load; out.loadR = load;
    out.compF = 0.004 * load; out.compR = 0.004 * load;
    out.slipF = 0; out.slipR = 0;
    out.skidR = riding && S.brake > 0.9 && S.v > 2 ? 0.6 : 0;
    out.surfaceF = S.surfaceF; out.surfaceR = S.surfaceR;
    out.cFx = S.cFx; out.cFy = S.cFy; out.cFz = S.cFz;
    out.cRx = S.cRx; out.cRy = S.cRy; out.cRz = S.cRz;
    out.nx = S.nx; out.ny = S.ny; out.nz = S.nz;
    out.s = S.s; out.d = 0; out.sFront = S.s + frontZ;
    out.airTime = S.airTime; out.mode = S.mode;
    out.gForce = load;
    out.pedalling = S.pedal; out.braking = S.brake; out.preload = S.preload;
    out.tumble.set(S.tumble);
    return setAttitude(out);
  }

  function save() {
    return { ...S, tumble: S.tumble.slice(), tumbleV: S.tumbleV.slice(), hintF: hintF.s, hintR: hintR.s };
  }

  function load(state) {
    const { tumble: p, tumbleV: v } = S;
    Object.assign(S, state);
    S.tumble = p; S.tumbleV = v;
    p.set(state.tumble);
    v.set(state.tumbleV);
    hintF.s = S.hintF; hintR.s = S.hintR;
    delete S.hintF; delete S.hintR;
  }

  track.frameAt(track.startS - 1, frame);
  reset({ x: frame.x, z: frame.z });
  S.epoch = 0;

  return {
    reset,
    step,
    setAssist(a) { S.assist = a; },
    save,
    load,
    snapshot,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    debugCrash,
    get crashed() { return S.mode === 2; },
    get grounded() { return S.mode === 0; },
    get airTime() { return S.airTime; },
    get speed() { return S.v; },
  };
}
