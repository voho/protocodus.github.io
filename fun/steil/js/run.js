/* The time trial's rules (DESIGN §3.4): the clock, checkpoints and splits,
   safe points and the respawns that use them, medals, the personal best and
   the analytics payloads. PURE.

   main calls update() after every bike.step with the raw snapshot. Lines
   are crossed by the front axle (`sFront`) and the crossing instant is
   interpolated inside the step, so the time does not depend on where the
   240 Hz grid happens to fall.

   Records are kept per assist level: an Assisted time beside a Sim one says
   nothing about either, and a Sim rider should not be chasing a ghost the
   brake limiter rode. Stored under one versioned key for every course:
     { v: 1, courses: { [track.id]: { assisted?: { time, splits }, sim?: … } } }
   where splits[i] is the clock at checkpoints[i + 1] (the last is the finish)
   in the personal-best run; deltas are against that run, not a sum of best
   sectors, so they say how this ride compares with the one to beat. */

import { RUN } from './config.js';
import { COURSE } from './course.js';

const VERSION = 1;
const MEDALS = ['bronze', 'silver', 'gold'];

export function createRun(track, { designSpeed, load, save, assist = 'assisted' }) {
  const { checkpoints, sections, step, count, halfWidth } = track;
  const startS = checkpoints[0].s;
  const last = checkpoints.length - 1;

  // 1 where a safe point may not go: inside a feature or on its run-up.
  const blocked = new Uint8Array(count);
  for (const f of track.features) {
    const i0 = Math.max(0, Math.floor((f.s0 - RUN.safeFeatureLead) / step));
    const i1 = Math.min(count - 1, Math.ceil(f.s1 / step));
    for (let i = i0; i <= i1; i++) blocked[i] = 1;
  }
  const index = (s) => Math.min(count - 1, Math.max(0, Math.round(s / step)));

  const frame = {};
  const point = (s, out) => {
    track.frameAt(s, frame);
    out.s = s;
    out.x = frame.x;
    out.z = frame.z;
    out.heading = frame.heading;
    out.speed = designSpeed[index(s)];
    return out;
  };
  // A standing start, like the first one.
  const gate = { ...point(startS - RUN.gateBack, {}), speed: 0 };
  const safe = { ...gate };

  let root = readRoot();
  let level = assist;

  const state = { phase: 'ready', time: 0 };
  const splits = [];
  const events = [];
  let next = 1;           // the checkpoint the run is waiting for
  let primed = false;
  let epoch = 0;
  let wrongOn = false;
  let pending = null;
  /* The numbers rewritten every step live on one object: V8 boxes a double
     held in a closure variable afresh on every write, so as plain `let`s
     they would make a quiet update allocate. startTime is the simTime the
     front axle crossed the start line; the timers are how long each respawn
     condition has held. */
  const k = {
    startTime: 0, prevS: 0, prevFront: 0, prevTime: 0, offTime: 0, stuckTime: 0, wrongTime: 0, grounded: 0,
  };

  function readRoot() {
    let raw = null;
    try {
      raw = load();
    } catch { /* unreadable storage is no storage */ }
    const fresh = { v: VERSION, courses: {} };
    if (!raw || typeof raw !== 'object' || raw.v !== VERSION
      || !raw.courses || typeof raw.courses !== 'object' || Array.isArray(raw.courses)) return fresh;
    // Only well-formed records survive; anything else is dropped on the next save.
    for (const [id, levels] of Object.entries(raw.courses)) {
      if (!levels || typeof levels !== 'object') continue;
      const kept = {};
      for (const key of ['assisted', 'sim']) {
        const record = clean(levels[key], id === track.id);
        if (record) kept[key] = record;
      }
      fresh.courses[id] = kept;
    }
    return fresh;
  }

  function clean(record, ours) {
    if (!record || typeof record !== 'object') return null;
    const { time, splits: times } = record;
    if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return null;
    // Splits from a differently cut course would be compared with the wrong lines.
    const fits = Array.isArray(times) && (!ours || times.length === last)
      && times.every((t) => typeof t === 'number' && Number.isFinite(t));
    return { time, splits: fits ? times.slice() : null };
  }

  const bestFor = () => root.courses[track.id]?.[level] ?? null;

  const medalFor = (time) => {
    const m = COURSE.medals;
    return time <= m.gold ? 'gold' : time <= m.silver ? 'silver' : time <= m.bronze ? 'bronze' : null;
  };

  function cross(line, front, simTime) {
    return k.prevTime + (simTime - k.prevTime) * (line - k.prevFront) / (front - k.prevFront);
  }

  function clearTriggers() {
    k.offTime = 0;
    k.stuckTime = 0;
    k.wrongTime = 0;
    k.grounded = 0;
    if (wrongOn) {
      wrongOn = false;
      events.push({ type: 'wrongway', on: false });
    }
  }

  function respawn(cause) {
    clearTriggers();
    events.push({ type: 'respawn', cause });
  }

  function pass(time) {
    const best = bestFor();
    const was = best?.splits?.[next - 1];
    const delta = was == null ? null : time - was;
    splits.push({ index: next, time, delta });
    if (next < last) {
      events.push({ type: 'checkpoint', index: next, time, delta });
      events.push({ type: 'section', id: sections[next].id, name: sections[next].name });
      next += 1;
      return;
    }
    state.phase = 'finished';
    state.time = time;
    const improved = !best || time < best.time;
    if (improved) {
      root.courses[track.id] = { ...root.courses[track.id], [level]: { time, splits: splits.map((x) => x.time) } };
      try {
        save(root);
      } catch { /* the record still stands for this session */ }
    }
    events.push({ type: 'finish', time, medal: medalFor(time), best: bestFor().time, improved });
  }

  function remember(snapshot, simTime) {
    k.prevS = snapshot.s;
    k.prevFront = snapshot.sFront;
    k.prevTime = simTime;
  }

  function update(snapshot, simTime) {
    events.length = 0;
    if (state.phase === 'finished') return events;
    if (state.phase === 'running') state.time = simTime - k.startTime;

    // A reset bike has teleported: nothing between the two states was ridden.
    if (!primed || snapshot.epoch !== epoch) {
      primed = true;
      epoch = snapshot.epoch;
      pending = null;
      clearTriggers();
      remember(snapshot, simTime);
      return events;
    }
    if (pending) {
      respawn(pending);
      pending = null;
      remember(snapshot, simTime);
      return events;
    }
    // The crash is main's to handle, and s stops following a tumbling bike.
    if (snapshot.mode === 2) {
      remember(snapshot, simTime);
      return events;
    }
    const { s, sFront: front } = snapshot;
    if (s - k.prevS > RUN.shortcutJump) {
      respawn('offcourse');
      remember(snapshot, simTime);
      return events;
    }

    if (state.phase === 'ready' && k.prevFront < startS && front >= startS) {
      k.startTime = cross(startS, front, simTime);
      state.phase = 'running';
      state.time = simTime - k.startTime;
      events.push({ type: 'start' });
    }
    if (state.phase === 'running') {
      while (state.phase === 'running' && k.prevFront < checkpoints[next].s && front >= checkpoints[next].s) {
        pass(cross(checkpoints[next].s, front, simTime) - k.startTime);
      }
      if (state.phase === 'finished') return events;
    }

    const dt = simTime - k.prevTime;
    const i = index(s);
    const width = halfWidth[i];
    const absD = Math.abs(snapshot.d);
    let cause = null;

    k.offTime = absD > width + RUN.offCourseMargin ? k.offTime + dt : 0;
    if (k.offTime >= RUN.offCourseTime) cause = 'offcourse';

    k.stuckTime = s >= startS + RUN.stuckAfter && snapshot.speed < RUN.stuckSpeed ? k.stuckTime + dt : 0;
    if (k.stuckTime >= RUN.stuckTime) cause ??= 'stuck';

    k.wrongTime = dt > 0 && s - k.prevS < -RUN.wrongWaySpeed * dt ? k.wrongTime + dt : 0;
    if (k.wrongTime >= RUN.wrongWayTime) cause ??= 'wrongway';

    if (cause) {
      respawn(cause);
    } else {
      if (wrongOn !== k.wrongTime >= RUN.wrongWayWarn) {
        wrongOn = !wrongOn;
        events.push({ type: 'wrongway', on: wrongOn });
      }
      if (state.phase === 'running') {
        k.grounded = snapshot.mode === 0 && absD <= width ? k.grounded + dt : 0;
        if (k.grounded >= RUN.safeGrounded && s >= safe.s + RUN.safeSpacing && !blocked[i]) point(s, safe);
      }
    }
    remember(snapshot, simTime);
    return events;
  }

  return {
    state,
    splits,
    get best() { return bestFor(); },
    medalFor,
    update,
    reset() {
      state.phase = 'ready';
      state.time = 0;
      splits.length = 0;
      next = 1;
      primed = false;
      pending = null;
      wrongOn = false;
      Object.assign(safe, gate);
    },
    // Crash (after main's hold) and R: the next update returns `respawn {cause}`.
    requestRespawn(cause) {
      pending = cause;
    },
    // Which record `best`, the split deltas and a finish belong to.
    setAssist(a) {
      level = a;
    },
    respawnPoint: () => ({ ...safe }),
    analyticsStart: (action, difficulty) => ({
      game_name: 'steil', game_mode: 'time_trial', level: track.id, difficulty, action,
    }),
    analyticsEnd: (difficulty) => ({
      game_name: 'steil',
      game_mode: 'time_trial',
      level: track.id,
      difficulty,
      result: 'win',
      score: MEDALS.indexOf(medalFor(state.time)) + 1,
      duration_seconds: Math.round(state.time),
    }),
  };
}
