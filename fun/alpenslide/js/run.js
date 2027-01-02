/* One run, from the block to the run-out: the push, the dive, the ride, the
   clock and the tape. Nothing here draws or listens, so the checks run it too. */
import { createSled, STEP, G, OUT_FOR, LEVELS } from './physics.js';
import { createRagdoll, COUNT } from './ragdoll.js';
import { cadence } from './gait.js';

export const CLOCK_FROM = 15;            // metres from the block to the first timing eye
export const SPLITS = [250, 640, 1050, 1420, 1722];
export const MEDALS = [['gold', 67], ['silver', 68.5], ['bronze', 70.5]];
const PADDLE = 4;                        // m/s a slider can push a sled along at, lying on it
const LOAD_AT = 40, DIVE = 0.62;         // where the slider gets on, and how long that takes
const TAU = Math.PI * 2;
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
  track.brake = line?.brake || null;      // where the pilot drags a shoe
  if (track.splits) SPLITS.splice(0, SPLITS.length, ...track.splits);
  // track.handicap: what the day's wind costs the pilot, in seconds, which the medals allow for.
  [1.0396, 1.0628, 1.0939].forEach((k, i) => { MEDALS[i][1] = (line?.pilot ? Math.round(line.pilot * k * 2) / 2 : STILL[i]) + (track.handicap || 0); });
}

/* Where the fallen slider's joints and the loose sled's corners were at a time on the tape, written to `out`;
   null when the slider was on the sled then. `falls` is run.falls. */
export function readFall(falls, time, out) {
  const at = Math.max(0, time / TAPE);
  for (const fall of falls || []) {
    const i = Math.floor(at) - fall.from, n = fall.frames.length;
    if (i < 0 || i >= n) continue;
    const a = fall.frames[i], b = fall.frames[Math.min(n - 1, i + 1)], f = at - Math.floor(at);
    for (let k = 0; k < a.length; k++) out[k] = a[k] * (1 - f) + b[k] * f;
    return out;
  }
  return null;
}

export function createRun(track, line, level = 'medium') {
  courseOf(track, line);
  const sled = createSled(track, LEVELS[level]);
  const doll = createRagdoll(track);
  const vBody = [0, 0, 0], vSled = [0, 0, 0];
  const run = {
    doll, falls: [], level,
    sled, phase: 'block', time: 0, since: 0, on: 0, stride: 0, splits: [], top: 0, peak: 0, slams: 0,
    tape: [], start: 0, bend: null, pushed: 0, crashes: 0,
    lie: null,                          // the slider's joints on the sled as last drawn (js/rider.js `joints`), or null
  };
  let speed = 0, lastFoot = 0, rest = 0, spare = 0, taped = 0, fell = -1e9, again = 0, paddling = false, held = 1, fall = null, lag = 0;
  const trail = [];                      // how fast the sled was, every 5 m

  function reset() {
    Object.assign(run, { phase: 'block', time: 0, since: 0, on: 0, stride: 0, splits: [], top: 0, peak: 0, slams: 0, tape: [], start: 0, bend: null, crashes: 0, falls: [] });
    doll.stop(); fall = null;
    speed = 0; lastFoot = 0; spare = 0; taped = 0; fell = -1e9; again = 0; paddling = false; held = 1; lag = 0; trail.length = 0;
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
    // The foot that was tapped is the one that strikes the ice: the stride is pulled to where that foot lands.
    lag = (((side < 0 ? -0.2 : 0.8) * Math.PI - run.stride) % TAU + TAU + Math.PI) % TAU - Math.PI;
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
    sled.place(s, line.q[Math.round(s / line.step)], Math.max(9, pace * sled.level.back ** (again + 1)));
    doll.stop(); fall = null;
    run.phase = 'ride';
    run.on = 0.15;                       // beside the moving sled again, and about to dive on
    events.push(['back', s]);
  }

  /* The slider comes off: from here the body is its own joints, and the sled goes where it will. */
  function thrown() {
    sled.pose(true);
    sled.velocity(vBody);
    const { dir, up } = sled, right = [up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]];
    const fast = Math.hypot(vBody[0], vBody[1], vBody[2]), out = Math.sign(sled.q) || 1;
    for (let i = 0; i < 3; i++) vSled[i] = vBody[i];
    let spin;
    if (sled.spilled) {
      // Off in the run: the body is rolled off the side it was thrown to, or pitched over the front of a sled that dug in.
      const over = sled.why === 'wall' ? Math.sign(sled.shift) : sled.why === 'askew' ? Math.sign(sled.yaw) : 0;
      for (let i = 0; i < 3; i++) {
        vBody[i] += up[i] * (0.9 + fast * 0.015) - right[i] * over * 1.2;
        vSled[i] = vSled[i] * (sled.why === 'askew' ? 0.8 : 1.02) + right[i] * over * 1.2;
      }
      spin = [dir[0] * over * -5 + right[0] * (over ? 1 : -4), dir[1] * over * -5 + right[1] * (over ? 1 : -4), dir[2] * over * -5 + right[2] * (over ? 1 : -4)];
    } else {
      // Over the lip: the wall let go of the sled first, and the body rolls on over it, outward.
      // The boards on the lip take most of the climb out of both: over the wall, not over the trees.
      if (vBody[1] > 3) vBody[1] = vSled[1] = 3 + (vBody[1] - 3) * 0.22;
      for (let i = 0; i < 3; i++) { vBody[i] += up[i] * 0.8; vSled[i] += -up[i] * 0.5 - right[i] * out * 0.6; }
      const turn = 3.5 + fast * 0.12;
      spin = [dir[0] * out * -turn - right[0] * 1.5, dir[1] * out * -turn - right[1] * 1.5, dir[2] * out * -turn - right[2] * 1.5];
    }
    doll.spawn({ at: sled.pos, dir, up, bodyVel: vBody, sledVel: vSled, spin, s: sled.s, q: sled.q, limp: sled.spilled ? 0.5 : 1, lie: run.lie,
      // Knocked off sideways a slider still has the rails in their hands, and is dragged beside the sled for a moment.
      cling: sled.spilled && sled.why === 'wall' ? 0.45 : 0 });
    fall = { from: Math.ceil(run.tape.length / TAPE_FIELDS), frames: [] };
    run.falls.push(fall);
  }

  function tick(input, events) {
    run.since += STEP;
    if (run.phase === 'push' || run.phase === 'load') {
      const slope = (track.centre(sled.s - 1).y - track.centre(sled.s + 1).y) / 2;
      rest += STEP;
      speed += (G * slope * 0.9 - (run.phase === 'push' && rest > 0.3 ? 1.4 : 0.15)) * STEP;
      speed = Math.max(0, speed);
      // Steps come quickly from the first and lengthen with the run (js/gait.js); nobody steps on the spot.
      // The foot that was tapped is the one that strikes: the stride is pulled to where that foot lands.
      const pull = lag * Math.min(1, STEP / 0.07);
      lag -= pull;
      run.stride += Math.max(0, TAU * cadence(speed) * Math.min(1, speed / 1.2) * STEP + pull);
      sled.place(sled.s + speed * STEP, 0, speed);
      if (run.phase === 'push' && sled.s >= LOAD_AT) run.phase = 'load';
      if (run.phase === 'load') {
        run.on = Math.min(1, run.on + STEP / DIVE);
        if (run.on === 1) { run.phase = 'ride'; run.start = speed; events.push(['on', speed]); }
      }
    } else if (run.phase === 'ride' || run.phase === 'done' || run.phase === 'off') {
      const before = sled.slam;
      sled.step(input, STEP);
      // Put back on the ice, the slider takes the last strides beside the sled and dives on as at the start.
      if (run.phase === 'ride' && run.on < 1) { run.on = Math.min(1, run.on + STEP / DIVE); run.stride += TAU * 2.9 * STEP; }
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
          thrown();
          events.push(['crash', sled.s, sled.spilled ? sled.why : 'lip']);
        }
        const struck = doll.hit;
        doll.step(STEP);
        if (doll.hit > 0.12 && struck === 0) events.push(['slam', doll.hit]);
        // Followed until they lie still, and no longer than a camera would stay.
        if (doll.quiet > 0.5 || doll.age > OUT_FOR + (sled.spilled ? 0.8 : 0)) {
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
      if (fall && doll.live) fall.frames.push(Float32Array.from(doll.points));
    }
  }

  /* Move the run on by dt and say what happened: [[name, ...], ...]. */
  function advance(dt, input) {
    const events = [];
    spare = Math.min(spare + dt, 0.1);
    while (spare >= STEP && run.phase !== 'stopped') { tick(input, events); spare -= STEP; }
    sled.pose();
    // Whoever watches a fallen slider watches the body, not the place the sled's sums have got to.
    if (doll.live) { sled.pos[0] = doll.centre[0]; sled.pos[1] = doll.centre[1]; sled.pos[2] = doll.centre[2]; sled.speed = doll.speed; sled.plough = doll.plough; }
    return events;
  }

  reset();
  /* How forgiving the ice is from here on: 'easy', 'medium' or 'hard'. */
  function setLevel(name) { run.level = name; sled.level = LEVELS[name]; }

  return Object.assign(run, { reset, foot, dive, advance, setLevel });
}

export const FALL_POINTS = COUNT;
