/* One run, from the block to the run-out: the push, the dive, the ride, the
   clock and the tape. Nothing here draws or listens, so the checks run it too. */
import { createSled, STEP, G } from './physics.js';

export const CLOCK_FROM = 15;            // metres from the block to the first timing eye
export const SPLITS = [250, 640, 1050, 1420, 1722];
export const MEDALS = [['gold', 67], ['silver', 70], ['bronze', 74]];
const LOAD_AT = 40, DIVE = 0.62;         // where the slider gets on, and how long that takes
const TAPE = 1 / 30;
export const TAPE_FIELDS = 7;            // s, q, yaw, load, steer, on, stride

export function medalFor(time) {
  return MEDALS.find(([, limit]) => time <= limit)?.[0] || null;
}

/* Where a run was at a given time on its tape, which starts as the clock does
   not: at the first step. Returns null past the end. */
export function readTape(tape, time, out = {}) {
  const at = Math.max(0, time / TAPE), i = Math.floor(at), f = at - i, n = tape.length / TAPE_FIELDS;
  if (i + 1 >= n) return null;
  const v = (k) => tape[i * TAPE_FIELDS + k] * (1 - f) + tape[(i + 1) * TAPE_FIELDS + k] * f;
  out.s = v(0); out.q = v(1); out.yaw = v(2); out.load = v(3); out.steer = v(4); out.on = v(5); out.stride = v(6);
  out.speed = (tape[(i + 1) * TAPE_FIELDS] - tape[i * TAPE_FIELDS]) / TAPE;
  return out;
}

export function createRun(track) {
  const sled = createSled(track);
  const run = {
    sled, phase: 'block', time: 0, since: 0, on: 0, stride: 0, splits: [], top: 0, peak: 0, slams: 0,
    tape: [], start: 0, bend: null, pushed: 0,
  };
  let speed = 0, lastFoot = 0, rest = 0, spare = 0, taped = 0;

  function reset() {
    Object.assign(run, { phase: 'block', time: 0, since: 0, on: 0, stride: 0, splits: [], top: 0, peak: 0, slams: 0, tape: [], start: 0, bend: null });
    speed = 0; lastFoot = 0; spare = 0; taped = 0;
    sled.place(1, 0, 0);
    sled.pose();
  }

  /* A step of the sprint. Left and right in turn is running; the same foot twice is a stumble. */
  function foot(side) {
    if (run.phase === 'block') { run.phase = 'push'; run.pushed = taped = run.since; }
    if (run.phase !== 'push') return;
    const good = side !== lastFoot;
    lastFoot = side; rest = 0;
    speed += (good ? 1.0 : 0.3) * Math.max(0, 1 - speed / 12.4);
  }

  function dive() {
    if (run.phase === 'push' && sled.s > 8) run.phase = 'load';
  }

  function tick(input, events) {
    run.since += STEP;
    if (run.phase === 'push' || run.phase === 'load') {
      const slope = (track.centre(sled.s - 1).y - track.centre(sled.s + 1).y) / 2;
      rest += STEP;
      speed += (G * slope * 0.9 - (run.phase === 'push' && rest > 0.3 ? 1.4 : 0.15)) * STEP;
      speed = Math.max(0, speed);
      run.stride += speed * 1.55 * STEP;
      sled.place(sled.s + speed * STEP, 0, speed);
      if (run.phase === 'push' && sled.s >= LOAD_AT) run.phase = 'load';
      if (run.phase === 'load') {
        run.on = Math.min(1, run.on + STEP / DIVE);
        if (run.on === 1) { run.phase = 'ride'; run.start = speed; events.push(['on', speed]); }
      }
    } else if (run.phase === 'ride' || run.phase === 'done') {
      const before = sled.slam;
      sled.step(input, STEP);
      run.top = Math.max(run.top, sled.speed);
      run.peak = Math.max(run.peak, sled.load);
      if (sled.slam && !before) { run.slams++; events.push(['slam', sled.slam]); }
      if (sled.crashed) { run.phase = 'crash'; events.push(['crash', sled.s]); }
      if (run.phase === 'done' && (sled.speed < 1.2 || sled.s > track.length - 25)) { run.phase = 'stopped'; events.push(['stopped']); }
    }
    if (run.phase !== 'done' && run.phase !== 'stopped') {
      if (sled.s >= CLOCK_FROM && run.phase !== 'block') run.time += STEP;
      const next = SPLITS[run.splits.length];
      if (next && sled.s >= next) {
        // Back to the exact moment the nose crossed the eye.
        const time = run.time - (sled.s - next) / Math.max(1, sled.speed);
        run.splits.push(time);
        events.push(['split', run.splits.length - 1, time]);
        if (next === track.finish) { run.time = time; run.phase = 'done'; events.push(['finish', time]); }
      }
    }
    const bend = track.bends.find((b) => sled.s > b.from - 12 && sled.s < b.to) || null;
    if (bend !== run.bend) { run.bend = bend; if (bend) events.push(['bend', bend]); }
    if (run.phase !== 'block' && run.since >= taped) {
      taped += TAPE;
      run.tape.push(sled.s, sled.q, sled.yaw, sled.load, input.steer, run.on, run.stride);
    }
  }

  /* Move the run on by dt and say what happened: [[name, ...], ...]. */
  function advance(dt, input) {
    const events = [];
    spare = Math.min(spare + dt, 0.1);
    while (spare >= STEP && run.phase !== 'crash' && run.phase !== 'stopped') { tick(input, events); spare -= STEP; }
    sled.pose();
    return events;
  }

  reset();
  return Object.assign(run, { reset, foot, dive, advance });
}
