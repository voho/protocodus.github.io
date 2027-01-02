/* One run, from the block to the run-out: the push, the dive, the ride, the
   clock and the tape. Nothing here draws or listens, so the checks run it too. */
import { createSled, STEP, G } from './physics.js';

export const CLOCK_FROM = 15;            // metres from the block to the first timing eye
export const SPLITS = [250, 640, 1050, 1420, 1722];
export const MEDALS = [['gold', 67], ['silver', 68.5], ['bronze', 70.5]];
const PADDLE = 4;                        // m/s a slider can push a sled along at, lying on it
const LOAD_AT = 40, DIVE = 0.62;         // where the slider gets on, and how long that takes
const TAPE = 1 / 30;
export const TAPE_FIELDS = 9;            // s, q, yaw, load, steer, on, stride, lift, tumble

export function medalFor(time) {
  return MEDALS.find(([, limit]) => time <= limit)?.[0] || null;
}

/* Where a run was at a given time on its tape, which starts as the clock does
   not: at the first step. Returns null past the end. */
export function readTape(tape, time, out = {}) {
  const at = Math.max(0, time / TAPE), i = Math.floor(at), n = tape.length / TAPE_FIELDS;
  if (i + 1 >= n) return null;
  const a = i * TAPE_FIELDS, b = a + TAPE_FIELDS;
  // Where the slider was put back on the ice there is nothing in between.
  const jump = Math.abs(tape[b] - tape[a]) > 8, f = jump ? 1 : at - i;
  const v = (k) => tape[a + k] * (1 - f) + tape[b + k] * f;
  out.s = v(0); out.q = v(1); out.yaw = v(2); out.load = v(3); out.steer = v(4); out.on = v(5); out.stride = v(6);
  out.lift = v(7); out.tumble = v(8);
  if (!jump) out.speed = (tape[b] - tape[a]) / TAPE;
  return out;
}

/* Show on `sled` what a tape read says. */
export function showTape(sled, at) {
  sled.place(at.s, at.q, at.speed || 0);
  sled.yaw = at.yaw; sled.load = at.load; sled.lift = at.lift; sled.tumble = at.tumble; sled.off = at.tumble > 0;
  sled.pose();
}

/* A run other than St. Moritz brings its own timing eyes (track.json) and its
   pilot's time (line.json), which its medals are set from in the same
   proportion as St. Moritz's are to its pilot's 64.45 s. */
const STILL = MEDALS.map(([, limit]) => limit);      // St. Moritz's medal times in still air
export function courseOf(track, line) {
  if (track.splits) SPLITS.splice(0, SPLITS.length, ...track.splits);
  // track.handicap: what the day's wind costs the pilot, in seconds, which the medals allow for.
  [1.0396, 1.0628, 1.0939].forEach((k, i) => { MEDALS[i][1] = (line?.pilot ? Math.round(line.pilot * k * 2) / 2 : STILL[i]) + (track.handicap || 0); });
}

export function createRun(track, line) {
  courseOf(track, line);
  const sled = createSled(track);
  const run = {
    sled, phase: 'block', time: 0, since: 0, on: 0, stride: 0, splits: [], top: 0, peak: 0, slams: 0,
    tape: [], start: 0, bend: null, pushed: 0, crashes: 0,
  };
  let speed = 0, lastFoot = 0, rest = 0, spare = 0, taped = 0, fell = -1e9, again = 0, paddling = false, held = 1;
  const trail = [];                      // how fast the sled was, every 5 m

  function reset() {
    Object.assign(run, { phase: 'block', time: 0, since: 0, on: 0, stride: 0, splits: [], top: 0, peak: 0, slams: 0, tape: [], start: 0, bend: null, crashes: 0 });
    speed = 0; lastFoot = 0; spare = 0; taped = 0; fell = -1e9; again = 0; paddling = false; held = 1; trail.length = 0;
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

  /* A slider who left the run is put back where the racing line last ran low
     and quiet before the mistake, slower than they came, and slower again if
     the same place throws them off twice. */
  function back(events) {
    const low = (i) => Math.abs(line.q[i]) < 0.45 && Math.abs(line.q[i + 1] - line.q[i - 1]) < 0.3;
    let i = Math.floor((fell - 25) / line.step);
    while (i > 12 && !low(i)) i--;
    // The third time one place throws the slider off they go back on below it, or a run could last for ever.
    if (again >= 2) { i = Math.ceil((fell + 25) / line.step); while (i < line.q.length - 2 && !low(i)) i++; }
    const s = Math.max(45, i * line.step);
    const pace = trail[Math.floor(s / 5)] || 12;
    sled.place(s, line.q[Math.round(s / line.step)], Math.max(9, pace * 0.8 ** (again + 1)));
    run.phase = 'ride';
    events.push(['back', s]);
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
    } else if (run.phase === 'ride' || run.phase === 'done' || run.phase === 'off') {
      const before = sled.slam;
      sled.step(input, STEP);
      // A sled with no speed left would never get over the rise to the finish: the slider paddles it along by hand.
      if (run.phase === 'ride' && sled.air === 0 && sled.ds < PADDLE) {
        sled.ds = Math.min(PADDLE, sled.ds + 3 * STEP);
        if (!paddling) events.push(['paddle']);
        paddling = true;
      } else if (sled.ds > PADDLE * 2) paddling = false;
      if (sled.off) {
        if (run.phase !== 'off') {
          again = Math.abs(sled.s - fell) < 150 ? again + 1 : 0;
          fell = sled.s;
          run.crashes++;
          run.over = run.phase === 'done';
          run.phase = 'off';
          events.push(['crash', sled.s]);
        }
        if (sled.slam && !before) events.push(['slam', sled.slam]);
        if (sled.rest) {
          if (run.over) { run.phase = 'stopped'; events.push(['stopped']); } else back(events);
        }
      } else {
        trail[Math.floor(sled.s / 5)] = sled.speed;
        run.top = Math.max(run.top, sled.speed);
        // The g a slider would feel and remember: what lasts a moment, not the knock of a wall.
        held += (sled.load - held) * STEP / 0.12;
        run.peak = Math.max(run.peak, held);
        if (sled.slam && !before) { run.slams++; events.push(['slam', sled.slam]); }
        if (run.phase === 'done' && (sled.speed < 1.2 || sled.s > track.length - 25)) { run.phase = 'stopped'; events.push(['stopped']); }
      }
    }
    // The finish is the last split, and the clock stops there for good: a fall in the run-out does not start it again.
    if (run.splits.length < SPLITS.length) {
      if (sled.s >= CLOCK_FROM && run.phase !== 'block') run.time += STEP;
      const next = SPLITS[run.splits.length];
      if (next && sled.s >= next && !sled.off) {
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
      run.tape.push(sled.s, sled.q, sled.yaw, sled.load, input.steer, run.on, run.stride, sled.lift, sled.tumble);
    }
  }

  /* Move the run on by dt and say what happened: [[name, ...], ...]. */
  function advance(dt, input) {
    const events = [];
    spare = Math.min(spare + dt, 0.1);
    while (spare >= STEP && run.phase !== 'stopped') { tick(input, events); spare -= STEP; }
    sled.pose();
    return events;
  }

  reset();
  return Object.assign(run, { reset, foot, dive, advance });
}
