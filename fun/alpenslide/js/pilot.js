/* A slider that drives the run by itself: for the title screen, for the
   checks, and as the yardstick the medal times are set against. Twenty times
   a second it imagines the next second and a bit for a few ways of pressing,
   and takes the one that keeps the sled quiet: off the kerbs, away from the
   lip, and low as a bend lets go. Where a run is too quick for any line to
   hold, it takes speed off with a shoe first, as a slider does. */
import { createSled } from './physics.js';

const CHOICES = [0, -0.4, 0.4, -1, 1];
const LOOK = 1.15, TICK = 1 / 90, HOLD = 0.22, EVERY = 1 / 20;

export function createPilot(track) {
  const dream = createSled(track);
  const input = { steer: 0, toes: 0 };
  const press = { steer: 0, toes: 0 };
  let wait = 0;

  // Where this run's pilot drags a shoe (track.brake, which tools/line.mjs finds): metres along the run, from and to.
  const braking = (s) => (track.brake?.some(([from, to]) => s > from && s < to) ? 1 : 0);

  function cost(sled, steer) {
    dream.set(sled);
    let sum = Math.abs(steer) * 0.06;
    for (let t = 0; t < LOOK; t += TICK) {
      press.steer = t < HOLD ? steer : Math.max(-1, Math.min(1, -dream.dq * 0.35));
      press.toes = braking(dream.s);
      dream.step(press, TICK);
      const room = track.lip(dream.s, dream.q) - Math.abs(dream.q);
      sum += (dream.dq * dream.dq * 0.12 + dream.rub * 2 + Math.max(0, 1.3 - room) * 2.5 * (Math.abs(dream.q) > 1.5)
        + dream.slam * 60 + Math.max(0, dream.load - 3.5) * 0.3) * TICK;
      if (dream.crashed || dream.air > 0.05) return sum + 100 - t * 50;
    }
    const mid = track.centre(dream.s);
    const rise = dream.q < 0 ? mid.left : mid.right;
    return sum + Math.max(0, Math.abs(dream.q) - 0.3 - rise * 3) * 0.6;
  }

  return function drive(sled, dt) {
    wait -= dt;
    if (wait <= 0) {
      wait = EVERY;
      let best = Infinity;
      for (const steer of CHOICES) {
        const c = cost(sled, steer);
        if (c < best) { best = c; input.steer = steer; }
      }
    }
    input.toes = braking(sled.s);
    return input;
  };
}
