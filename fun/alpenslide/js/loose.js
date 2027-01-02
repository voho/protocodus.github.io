/* A slider lying on a sled is not part of it. The head hangs off the front on a neck, the
   legs off the back from the hips, and nothing but their own weight and a pair of hands
   holds the rest down. So everything the sled does, the body does late and a little more:
   the head is pressed to the ice in a bend and nods out of it, a knock from a wall whips
   the legs across and bends the trunk, rough ice sets the feet trembling, a landing
   bounces the hips.

   Each of those is a mass on a spring here, pushed by what the sled just did. Nothing
   draws; js/rider.js adds what this says to the pose. It reads only what a tape of a run
   also holds (s, q, yaw, load, lift, speed and the slider's own hands), so a replay and a
   ghost move as the run did. */

const TAU = Math.PI * 2;
const spring = (hz, damp) => ({ x: 0, v: 0, k: (TAU * hz) ** 2, c: 2 * damp * TAU * hz });
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function createLoose(seed = 0) {
  const parts = {
    headDown: spring(3.6, 0.42), headSide: spring(3.1, 0.30), headTurn: spring(2.4, 0.7),
    twist: spring(3.0, 0.75), bend: spring(4.6, 0.40), roll: spring(3.8, 0.45),
    lift: spring(5.2, 0.38), swing: spring(2.5, 0.27), split: spring(4.4, 0.40),
    legL: spring(6.3, 0.22), legR: spring(7.1, 0.22), kneeL: spring(8.2, 0.25), kneeR: spring(7.4, 0.25),
    elbows: spring(5.5, 0.45),
  };
  const out = {};
  for (const name in parts) out[name] = 0;
  let q = 0, dq = 0, yaw = 0, load = 1, s = 0, lift = 0, clock = seed * 7.3, fresh = true, was = 0;

  const move = (p, target, push, dt) => {
    p.v += (p.k * (target - p.x) - p.c * p.v + push) * dt;
    p.x += p.v * dt;
  };
  // Rough ice under the runners: no two joints shake in time.
  const rough = (a, b, c) => Math.sin(clock * a) * 0.5 + Math.sin(clock * b + 1.3) * 0.3 + Math.sin(clock * c + 2.1) * 0.2;

  /* feel: { s, q, yaw, load, lift, speed, rub, steer, toes, look } where look is the bend ahead, -1..1.
     on: how far the slider is on the sled. Returns the offsets, in radians and metres. */
  function step(dt, feel, on = 1) {
    if (!(dt > 0)) return out;
    dt = Math.min(dt, 0.05);
    const jump = fresh || Math.abs(feel.s - s) > 6 || Math.abs(feel.q - q) > 0.6;
    const wasDq = dq;
    dq = jump ? 0 : (feel.q - q) / dt;
    // What the sled did since the last look: a change in how fast it crosses the ice, turns, and is pressed.
    const knock = jump ? 0 : clamp(dq - wasDq, -7, 7);
    const turned = jump ? 0 : clamp(feel.yaw - yaw, -0.3, 0.3);
    const pressed = jump ? 0 : clamp(feel.load - load, -3, 3);
    const landed = !jump && lift > 0.02 && !(feel.lift > 0.02);
    q = feel.q; yaw = feel.yaw; load = feel.load; s = feel.s; lift = feel.lift || 0; fresh = false;
    if (jump) for (const name in parts) { parts[name].x = 0; parts[name].v = 0; }

    // Getting on: the chest lands, the hips and legs bounce once and settle.
    if (on >= 1 && was < 1) { parts.lift.v += 0.55; parts.legL.v += 2.6; parts.legR.v += 2.1; parts.headDown.v += 2.2; parts.kneeL.v += 2.0; parts.kneeR.v += 3.0; parts.elbows.v += 1.5; }
    was = on;

    const g = clamp(feel.load, 0, 6), fast = Math.min(1.2, feel.speed / 35), hard = Math.abs(knock);
    // kicks: what a sudden change throws
    parts.headSide.v += -knock * 1.8 + turned * 9;
    parts.bend.v += -knock * 0.9;
    parts.swing.v += knock * 1.7 - turned * 30;
    parts.roll.v += -knock * 0.8;
    parts.split.v += hard * 0.9;
    parts.elbows.v += hard * 0.9 + Math.abs(pressed) * 1.2;
    parts.headDown.v += pressed * 1.5 + hard * 0.5;
    parts.legL.v += -pressed * 1.6 + hard * 0.8; parts.legR.v += -pressed * 1.3 + hard * 1.1;
    parts.lift.v += Math.max(0, -pressed) * 0.25;
    if (landed) { parts.lift.v += 0.8; parts.legL.v += 3.2; parts.legR.v += 2.6; parts.headDown.v += 2.5; parts.kneeL.v += 3; parts.kneeR.v += 2.2; }

    const steps = Math.max(1, Math.ceil(dt / (1 / 180))), h = dt / steps;
    const shake = (fast ** 1.6) * (1 + 1.8 * (feel.rub || 0)) * Math.min(1.5, 0.55 + 0.45 * g);
    const steer = feel.steer || 0, press = Math.max(0, g - 1);
    for (let i = 0; i < steps; i++) {
      clock += h;
      // The head: pressed down by the bend, lifted for a look on a straight, turned to where the run goes.
      move(parts.headDown, clamp(press * 0.11 - 0.05 * (1 - Math.min(1, press)), -0.08, 0.36), rough(61, 97, 143) * 22 * shake, h);
      move(parts.headSide, clamp(-dq * 0.06, -0.26, 0.26), rough(53, 89, 131) * 16 * shake, h);
      move(parts.headTurn, clamp((feel.look || 0) * 0.30 - steer * 0.12, -0.4, 0.4), 0, h);
      // The shoulder that steers goes down, and the trunk with it.
      move(parts.twist, -steer * 0.21, 0, h);
      move(parts.roll, steer * 0.05, 0, h);
      move(parts.bend, clamp(dq * 0.04, -0.12, 0.12), 0, h);
      // The hips come off the saddle when the ice falls away, and cannot go into it.
      move(parts.lift, Math.max(0, 1 - g) * 0.02, rough(41, 73, 109) * 2.6 * shake, h);
      if (parts.lift.x < -0.006) { parts.lift.x = -0.006; parts.lift.v = Math.max(0, parts.lift.v); }
      // The legs trail behind whatever the sled does sideways, and are heavy enough to float in no g.
      move(parts.swing, clamp(dq * 0.055, -0.18, 0.18), rough(23, 37, 59) * 5 * shake, h);
      move(parts.split, 0, 0, h);
      const float = clamp((1 - g) * 0.05, -0.05, 0.09) + (feel.toes || 0) * -0.02;
      move(parts.legL, float + Math.max(0, -steer) * -0.035, rough(43, 67, 101) * 80 * shake, h);
      move(parts.legR, float + Math.max(0, steer) * -0.035, rough(47, 79, 113) * 80 * shake, h);
      move(parts.kneeL, 0, rough(57, 83, 127) * 120 * shake, h);
      move(parts.kneeR, 0, rough(51, 91, 137) * 120 * shake, h);
      move(parts.elbows, press * 0.02, 0, h);
    }
    out.headDown = clamp(parts.headDown.x, -0.2, 0.42); out.headSide = clamp(parts.headSide.x, -0.45, 0.45); out.headTurn = parts.headTurn.x;
    out.twist = parts.twist.x; out.bend = clamp(parts.bend.x, -0.16, 0.16); out.roll = clamp(parts.roll.x, -0.14, 0.14);
    out.lift = clamp(parts.lift.x, -0.006, 0.09); out.swing = clamp(parts.swing.x, -0.36, 0.36); out.split = clamp(parts.split.x, -0.02, 0.2);
    out.legL = clamp(parts.legL.x, -0.09, 0.32); out.legR = clamp(parts.legR.x, -0.09, 0.32);
    out.kneeL = clamp(parts.kneeL.x, -0.04, 0.5); out.kneeR = clamp(parts.kneeR.x, -0.04, 0.5);
    out.elbows = clamp(parts.elbows.x, -0.1, 0.3);
    out.press = press;
    return out;
  }

  return { step, out, reset() { fresh = true; } };
}
