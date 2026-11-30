// Run from fun/steil: node tests/run-check.mjs
/* The time-trial rules (DESIGN §3.4) against scripted snapshot streams on
   the real Gratweg: no bike, just s, d, sFront, speed and mode as a rider
   would produce them at 240 Hz, so every crossing time is known exactly. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { createGround } from '../js/ground.js';
import { decodeDem } from '../js/dem.js';
import { designSpeed } from '../js/course-rules.js';
import { createRun } from '../js/run.js';
import { RUN } from '../js/config.js';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc');

const DT = 1 / 240;
// Bottom bracket to front axle on the real bike, near enough.
const FRONT = 0.63;
const KEY = 'steil.best.v1';

const track = buildTrack(COURSE);
const demJson = JSON.parse(readFileSync(new URL('../assets/terrain/dem.json', import.meta.url)));
const demBin = readFileSync(new URL('../assets/terrain/dem.bin', import.meta.url));
const dem = decodeDem(demJson, demBin.buffer.slice(demBin.byteOffset, demBin.byteOffset + demBin.byteLength));
const speeds = designSpeed(track, createGround(track, dem));
const { startS, finishS, checkpoints } = track;
const last = checkpoints.length - 1;

function storage(initial) {
  const store = { [KEY]: initial === undefined ? undefined : JSON.stringify(initial), saves: 0 };
  return {
    store,
    load: () => (store[KEY] === undefined ? null : JSON.parse(store[KEY])),
    save: (root) => {
      store.saves += 1;
      store[KEY] = JSON.stringify(root);
    },
  };
}

function makeRun(store = storage(), assist) {
  return createRun(track, { designSpeed: speeds, load: store.load, save: store.save, assist });
}

/* A rider: one snapshot, a step counter that makes simTime = n/240 exactly,
   and a log of every event with the step it came on. */
function rider(run) {
  const snap = { epoch: 1, s: 0, d: 0, sFront: 0, speed: 0, mode: 0 };
  const r = {
    snap, n: 0, log: [],
    get t() { return r.n * DT; },
    step(s, { d = 0, speed = 10, mode = 0 } = {}) {
      r.n += 1;
      if (mode !== 2) {
        snap.s = s;
        snap.sFront = s + FRONT;
        snap.d = d;
      }
      snap.speed = speed;
      snap.mode = mode;
      const events = run.update(snap, r.t);
      for (const e of events) r.log.push({ ...e, n: r.n });
      return events;
    },
    place(point) {
      snap.epoch += 1;
      snap.s = point.s;
      snap.sFront = point.s + FRONT;
      snap.d = 0;
      snap.speed = point.speed;
      snap.mode = 0;
    },
    types: () => r.log.map((e) => e.type),
  };
  r.place(run.respawnPoint());
  return r;
}

/* A smooth ride from the gate: standing start, settling at V with a gentle
   surge on top, never rolling backwards. s(t) is a formula, so where the
   front axle crosses a line is found by bisection to 1e-12 s. */
function profile(s0, V) {
  const tau = 2, A = 1.5, w = 0.9;
  const pos = (t) => {
    const e = 1 - Math.exp(-t / tau);
    return s0 + V * (t - tau * e) + A * Math.sin(w * t) * e * e;
  };
  const crossing = (line) => {
    let a = 0, b = 1;
    while (pos(b) + FRONT < line) b *= 2;
    for (let i = 0; i < 200; i++) {
      const m = (a + b) / 2;
      if (pos(m) + FRONT < line) a = m; else b = m;
    }
    return (a + b) / 2;
  };
  return { pos, crossing };
}

// A feature or its 20 m run-up, from the course data rather than from run.js.
const inFeatureZone = (s) => track.features.some((f) => s >= f.s0 - RUN.safeFeatureLead && s <= f.s1);
const airborne = (s) => track.features.some((f) => ['tabletop', 'stepdown', 'drop'].includes(f.type) && s >= f.s0 && s <= f.s1);
const halfWidthAt = (s) => track.halfWidth[Math.round(s / track.step)];

/* Rides the whole course and checks what a clean run must produce. */
function cleanRun(run, V, label) {
  const r = rider(run);
  const gate = run.respawnPoint();
  const { pos, crossing } = profile(gate.s, V);
  const safePoints = [];
  let grounded = 0;
  let maxErr = 0;
  while (run.state.phase !== 'finished') {
    const t = (r.n + 1) * DT;
    const s = pos(t);
    const d = 0.6 * Math.sin(0.3 * t);
    const mode = airborne(s) ? 1 : 0;
    r.step(s, { d, speed: V, mode });
    grounded = mode === 0 && Math.abs(d) <= halfWidthAt(s) ? grounded + DT : 0;
    const p = run.respawnPoint();
    if (p.s !== (safePoints.at(-1) ?? gate).s && run.state.phase !== 'finished') {
      assert.ok(grounded >= RUN.safeGrounded - 1e-9, `${label}: safe point after ${grounded} s grounded`);
      safePoints.push(p);
    }
    assert.ok(r.t < 600, `${label}: never finished`);
  }
  const t0 = crossing(startS);
  const start = r.log.find((e) => e.type === 'start');
  assert.ok(start && r.log.filter((e) => e.type === 'start').length === 1, `${label}: one start`);
  const cps = r.log.filter((e) => e.type === 'checkpoint');
  assert.deepEqual(cps.map((e) => e.index), Array.from({ length: last - 1 }, (_, i) => i + 1), `${label}: checkpoints in order`);
  for (const e of cps) {
    const expected = crossing(checkpoints[e.index].s) - t0;
    maxErr = Math.max(maxErr, Math.abs(e.time - expected));
    const i = r.log.indexOf(e);
    assert.equal(r.log[i + 1].type, 'section', `${label}: a section follows checkpoint ${e.index}`);
    assert.equal(r.log[i + 1].id, track.sections[e.index].id);
    assert.equal(r.log[i + 1].name, track.sections[e.index].name);
  }
  const finish = r.log.at(-1);
  assert.equal(finish.type, 'finish');
  const expected = crossing(finishS) - t0;
  maxErr = Math.max(maxErr, Math.abs(finish.time - expected));
  assert.ok(maxErr < 1e-3, `${label}: crossing error ${maxErr} s`);
  assert.equal(run.state.time, finish.time);
  assert.equal(finish.medal, run.medalFor(finish.time));
  assert.deepEqual(run.splits.map((x) => x.index), Array.from({ length: last }, (_, i) => i + 1));
  assert.equal(run.splits.at(-1).time, finish.time);
  assert.ok(!r.types().includes('wrongway') && !r.types().includes('respawn'), `${label}: nothing else happened`);

  // Safe points: spaced, outside features, on the centre line, at design speed.
  assert.ok(safePoints.length >= 20, `${label}: only ${safePoints.length} safe points`);
  let prevS = gate.s;
  const frame = {};
  for (const p of safePoints) {
    assert.ok(p.s >= prevS + RUN.safeSpacing, `safe point ${p.s} too close to ${prevS}`);
    assert.ok(!inFeatureZone(p.s), `safe point ${p.s} inside a feature zone`);
    track.frameAt(p.s, frame);
    assert.ok(Math.abs(p.x - frame.x) < 1e-9 && Math.abs(p.z - frame.z) < 1e-9 && p.heading === frame.heading);
    assert.equal(p.speed, speeds[Math.round(p.s / track.step)]);
    assert.ok(p.speed > 0);
    prevS = p.s;
  }
  return { r, finish, maxErr, safePoints, events: r.log };
}

/* ---------- the gate, medals, payloads ---------- */
{
  const run = makeRun();
  const gate = run.respawnPoint();
  const frame = track.frameAt(startS - RUN.gateBack, {});
  assert.deepEqual(gate, { s: startS - RUN.gateBack, x: frame.x, z: frame.z, heading: frame.heading, speed: 0 });
  assert.ok(gate.s + FRONT < startS, 'the front axle starts behind the line');
  assert.equal(run.state.phase, 'ready');
  assert.equal(run.state.time, 0);
  assert.equal(run.best, null);

  const m = COURSE.medals;
  assert.equal(run.medalFor(m.gold), 'gold');
  assert.equal(run.medalFor(m.gold + 1e-6), 'silver');
  assert.equal(run.medalFor(m.silver), 'silver');
  assert.equal(run.medalFor(m.bronze), 'bronze');
  assert.equal(run.medalFor(m.bronze + 0.01), null);

  assert.equal(JSON.stringify(run.analyticsStart('drop_in', 'assisted')),
    '{"game_name":"steil","game_mode":"time_trial","level":"swiss-alps","difficulty":"assisted","action":"drop_in"}');
  assert.equal(JSON.stringify(run.analyticsStart('restart', 'sim')),
    '{"game_name":"steil","game_mode":"time_trial","level":"swiss-alps","difficulty":"sim","action":"restart"}');
}

/* ---------- standing in the gate does nothing; the clock waits ---------- */
{
  const run = makeRun();
  const r = rider(run);
  const gate = run.respawnPoint();
  for (let i = 0; i < 240 * 10; i++) r.step(gate.s, { speed: 0 });
  assert.equal(r.log.length, 0, 'ten seconds in the gate');
  assert.equal(run.state.time, 0);
  // Rolling forward until the front axle is on the line exactly still starts it.
  r.step(startS - FRONT - 0.01, { speed: 1 });
  const events = r.step(startS - FRONT, { speed: 1 });
  assert.equal(events[0]?.type, 'start');
  assert.ok(Math.abs(run.state.time) < 1e-12, 'clock at zero on the line');
}

/* ---------- a full clean run, then slower, then faster, then Sim ---------- */
const store = storage();
const run = makeRun(store);
const first = cleanRun(run, 12, 'first');
assert.equal(first.finish.improved, true);
assert.equal(first.finish.best, first.finish.time);
assert.ok(first.events.filter((e) => e.type === 'checkpoint').every((e) => e.delta === null), 'no deltas without a best');
assert.equal(store.store.saves, 1);
assert.deepEqual(JSON.parse(store.store[KEY]), {
  v: 1, courses: { 'swiss-alps': { assisted: { time: first.finish.time, splits: run.splits.map((x) => x.time) } } },
});
assert.equal(run.best.time, first.finish.time);
assert.equal(JSON.stringify(run.analyticsEnd('assisted')), JSON.stringify({
  game_name: 'steil', game_mode: 'time_trial', level: 'swiss-alps', difficulty: 'assisted', result: 'win',
  score: ['bronze', 'silver', 'gold'].indexOf(run.medalFor(first.finish.time)) + 1,
  duration_seconds: Math.round(first.finish.time),
}));
// Updates after the finish change nothing.
assert.equal(run.update({ epoch: 99, s: 5000, sFront: 5000, d: 99, speed: 0, mode: 0 }, 1e4).length, 0);
assert.equal(run.state.time, first.finish.time);

run.reset();
assert.equal(run.state.phase, 'ready');
assert.equal(run.splits.length, 0);
assert.equal(run.respawnPoint().s, startS - RUN.gateBack, 'reset puts the respawn back at the gate');
const slower = cleanRun(run, 11, 'slower');
assert.equal(slower.finish.improved, false);
assert.equal(slower.finish.best, first.finish.time);
assert.equal(store.store.saves, 1, 'a slower run is not saved');
const firstSplits = first.events.filter((e) => e.type === 'checkpoint');
for (const e of slower.events.filter((x) => x.type === 'checkpoint')) {
  assert.ok(Math.abs(e.delta - (e.time - firstSplits[e.index - 1].time)) < 1e-12, 'delta against the best run');
  assert.ok(e.delta > 0);
}

run.reset();
const faster = cleanRun(run, 13, 'faster');
assert.equal(faster.finish.improved, true);
assert.ok(faster.finish.time < first.finish.time);
assert.equal(store.store.saves, 2);
assert.ok(faster.events.filter((e) => e.type === 'checkpoint').every((e) => e.delta < 0));

run.setAssist('sim');
assert.equal(run.best, null, 'Sim has its own record');
run.reset();
const sim = cleanRun(run, 10, 'sim');
assert.equal(sim.finish.improved, true);
{
  const again = makeRun(store);
  assert.equal(again.best.time, faster.finish.time, 'Assisted record reloads');
  again.setAssist('sim');
  assert.equal(again.best.time, sim.finish.time, 'Sim record reloads');
  assert.equal(makeRun(store, 'sim').best.time, sim.finish.time, 'assist option at creation');
}

/* ---------- determinism ---------- */
{
  const a = cleanRun(makeRun(), 12, 'det-a');
  const b = cleanRun(makeRun(), 12, 'det-b');
  assert.deepEqual(a.events, b.events);
  assert.deepEqual(a.safePoints, b.safePoints);
  assert.deepEqual(a.events, first.events, 'identical to the first run');
}

/* ---------- crashes and respawns: the clock keeps running ---------- */
{
  const run = makeRun();
  const r = rider(run);
  const V = 12;
  let s = run.respawnPoint().s;
  // Crash before the first safe point: back to the gate, standing; no second start.
  while (s < startS + 15) r.step(s += V * DT * Math.min(1, r.t));
  for (let i = 0; i < 120; i++) r.step(s, { mode: 2, d: 40, speed: 0 });
  assert.equal(r.log.length, 1, 'a tumbling bike triggers nothing');
  run.requestRespawn('crash');
  assert.deepEqual(r.step(s, { mode: 2 }).map((e) => [e.type, e.cause]), [['respawn', 'crash']]);
  const gate = run.respawnPoint();
  assert.equal(gate.s, startS - RUN.gateBack);
  assert.equal(gate.speed, 0);
  const clock = run.state.time;
  r.place(gate);
  assert.equal(r.step(gate.s).length, 0, 'the new epoch is not a crossing');
  assert.ok(run.state.time > clock, 'clock running through the respawn');

  // Ride on; crash at s 600 and 1500, and press R at 1000.
  s = gate.s;
  const crashes = [600, 1500];
  let manualDone = false;
  let respawns = 0;
  while (run.state.phase !== 'finished') {
    r.step(s += V * DT);
    if (crashes.length && s > crashes[0]) {
      crashes.shift();
      const before = run.respawnPoint();
      for (let i = 0; i < 240 * 2; i++) r.step(s, { mode: 2, speed: 3 });
      run.requestRespawn('crash');
      const e = r.step(s, { mode: 2 });
      assert.deepEqual(e.map((x) => [x.type, x.cause]), [['respawn', 'crash']]);
      const p = run.respawnPoint();
      assert.deepEqual(p, before, 'respawn at the last safe point');
      assert.ok(p.s <= s && s - p.s < 2 * RUN.safeSpacing + 60, `respawn ${p.s} for a crash at ${s}`);
      r.place(p);
      s = p.s;
      respawns += 1;
    }
    if (!manualDone && s > 1000) {
      manualDone = true;
      run.requestRespawn('manual');
      assert.equal(r.step(s += V * DT)[0].cause, 'manual');
      r.place(run.respawnPoint());
      s = run.respawnPoint().s;
      respawns += 1;
    }
    assert.ok(r.t < 1000);
  }
  assert.equal(respawns, 3);
  const finish = r.log.at(-1);
  const start = r.log.find((e) => e.type === 'start');
  assert.equal(r.log.filter((e) => e.type === 'start').length, 1);
  assert.deepEqual(r.log.filter((e) => e.type === 'checkpoint').map((e) => e.index), Array.from({ length: last - 1 }, (_, i) => i + 1));
  // The clock is sim time from the start crossing to the finish crossing.
  assert.ok(finish.time > (r.n - start.n - 1) * DT && finish.time <= (r.n - start.n + 1) * DT);
  assert.ok(finish.time > (finishS - startS) / V + 6, 'crashes cost time');
}

/* ---------- wrong way ---------- */
{
  const run = makeRun();
  const r = rider(run);
  let s = run.respawnPoint().s;
  while (s < startS + 100) r.step(s += 10 * DT);
  // A 1 s roll back: no warning.
  for (let i = 0; i < 240; i++) r.step(s -= 2 * DT);
  for (let i = 0; i < 240; i++) r.step(s += 5 * DT);
  assert.ok(!r.types().includes('wrongway'));
  // 2 s back: the warning comes on at 1.5 s and goes off on riding forward.
  const n0 = r.n;
  for (let i = 0; i < 480; i++) r.step(s -= 2 * DT);
  for (let i = 0; i < 10; i++) r.step(s += 5 * DT);
  const ways = r.log.filter((e) => e.type === 'wrongway');
  assert.deepEqual(ways.map((e) => e.on), [true, false]);
  assert.ok(Math.abs((ways[0].n - n0) * DT - RUN.wrongWayWarn) <= DT);
  assert.equal(ways[1].n, n0 + 481);
  // Balancing in place (a few cm/s either way) is not riding the wrong way.
  for (let i = 0; i < 240 * 6; i++) r.step(s + 0.002 * Math.sin(i * 0.05), { speed: 0.05 });
  assert.equal(r.log.filter((e) => e.type === 'wrongway').length, 2);
  // 4 s back: warning, then the respawn with the warning cleared.
  r.log.length = 0;
  const n1 = r.n;
  for (let i = 0; i < 240 * 5 && !r.types().includes('respawn'); i++) r.step(s -= 3 * DT);
  assert.deepEqual(r.log.map((e) => [e.type, e.on ?? e.cause]), [['wrongway', true], ['wrongway', false], ['respawn', 'wrongway']]);
  assert.ok(Math.abs((r.log[2].n - n1) * DT - RUN.wrongWayTime) <= DT);
  r.place(run.respawnPoint());
  s = r.snap.s;
  assert.equal(r.step(s).length, 0);
  // A respawn main made by itself also clears a warning that was on.
  r.log.length = 0;
  for (let i = 0; i < 240 * 2; i++) r.step(s -= 3 * DT);
  r.place(run.respawnPoint());
  r.step(r.snap.s);
  assert.deepEqual(r.log.map((e) => e.on), [true, false]);
}

/* ---------- off course, stuck, shortcut ---------- */
{
  const run = makeRun();
  const r = rider(run);
  let s = run.respawnPoint().s;
  while (s < startS + 100) r.step(s += 10 * DT);
  const hw = halfWidthAt(s);
  // Out in the meadow but within 10 m of the tread: allowed.
  for (let i = 0; i < 240 * 5; i++) r.step(s += 5 * DT, { d: hw + RUN.offCourseMargin - 0.5 });
  assert.equal(r.log.length, 1);
  const n0 = r.n;
  for (let i = 0; i < 240 * 3 && r.log.length === 1; i++) r.step(s += 5 * DT, { d: -(hw + RUN.offCourseMargin + 1) });
  assert.deepEqual([r.log[1].type, r.log[1].cause], ['respawn', 'offcourse']);
  assert.ok(Math.abs((r.log[1].n - n0) * DT - RUN.offCourseTime) <= DT);

  // Stuck: 3 s under 1 m/s past the first 20 m.
  // (The respawn would be the gate, where standing is allowed; put the bike on.)
  s = startS + 300;
  r.place({ s, speed: 0 });
  r.step(s);
  const n1 = r.n;
  for (let i = 0; i < 240 * 4 && r.log.length === 2; i++) r.step(s, { speed: 0.4 });
  assert.deepEqual([r.log[2].type, r.log[2].cause], ['respawn', 'stuck']);
  assert.ok(Math.abs((r.log[2].n - n1) * DT - RUN.stuckTime) <= DT);

  // Cutting across a switchback: s leaps ahead past a checkpoint line.
  s = checkpoints[1].s - 5;
  r.place({ s, speed: 10 });
  r.step(s);
  const events = r.step(s + 30);
  assert.deepEqual(events.map((e) => [e.type, e.cause]), [['respawn', 'offcourse']]);
  assert.ok(!r.types().includes('checkpoint'));
}

/* ---------- checkpoints only in order, once ---------- */
{
  const run = makeRun();
  const r = rider(run);
  let s = run.respawnPoint().s;
  while (s < checkpoints[1].s + 5) r.step(s += 10 * DT);
  assert.equal(r.log.filter((e) => e.type === 'checkpoint').length, 1);
  // Back over the line and forward again: counted once.
  while (s > checkpoints[1].s - 3) r.step(s -= 4 * DT);
  while (s < checkpoints[1].s + 5) r.step(s += 10 * DT);
  assert.equal(r.log.filter((e) => e.type === 'checkpoint').length, 1);
  // Put past checkpoint 2 (as qa.teleport does) and over checkpoint 3: not counted.
  r.place({ s: checkpoints[3].s - 20, speed: 10 });
  s = checkpoints[3].s - 20;
  while (s < checkpoints[3].s + 5) r.step(s += 10 * DT);
  assert.equal(r.log.filter((e) => e.type === 'checkpoint').length, 1);
  // Checkpoint 2 still counts when it is reached, and then 3.
  r.place({ s: checkpoints[2].s - 20, speed: 10 });
  s = checkpoints[2].s - 20;
  while (s < checkpoints[3].s + 5) r.step(s += 10 * DT);
  assert.deepEqual(r.log.filter((e) => e.type === 'checkpoint').map((e) => e.index), [1, 2, 3]);
}

/* ---------- safe points need grounded riding inside the tread ---------- */
{
  const run = makeRun();
  const r = rider(run);
  let s = run.respawnPoint().s;
  while (s < startS + 5) r.step(s += 10 * DT);
  // Off the tread, or hopping (in the air 0.3 s of every 0.8 s): no safe point.
  for (let i = 0; i < 240 * 20; i++) r.step(s += 10 * DT, { d: halfWidthAt(s) + 0.5 });
  for (let i = 0; i < 240 * 20; i++) r.step(s += 10 * DT, { mode: i % 192 < 72 ? 1 : 0 });
  assert.equal(run.respawnPoint().s, startS - RUN.gateBack);
  const hopped = s;
  for (let i = 0; i < 240 * 15; i++) r.step(s += 10 * DT);
  assert.ok(run.respawnPoint().s > hopped + 1);
}

/* ---------- storage: garbage, other courses, failing storage ---------- */
{
  const garbage = [
    undefined, null, 'x', 42, [], { v: 2, courses: {} }, { v: 1 }, { v: 1, courses: [] }, { v: 1, courses: 'x' },
    { time: 150, splits: [] }, // the shape before versioning
    { v: 1, courses: { 'swiss-alps': null } },
    { v: 1, courses: { 'swiss-alps': { assisted: { time: 'fast' }, sim: { time: -1 } } } },
    { v: 1, courses: { 'swiss-alps': { assisted: { time: null }, sim: [] } } },
  ];
  for (const g of garbage) {
    const run = makeRun(storage(g));
    assert.equal(run.best, null, `garbage ${JSON.stringify(g)}`);
  }
  // Not JSON at all, or storage that throws.
  assert.equal(createRun(track, { designSpeed: speeds, load: () => JSON.parse('{x'), save() {} }).best, null);
  // A bad splits list keeps the time but gives no deltas; NaN-ish times are dropped.
  const partial = storage({
    v: 1,
    courses: {
      'swiss-alps': { assisted: { time: 300, splits: [1, 2] }, sim: { time: 1e400 } },
      'other-course': { sim: { time: 99, splits: [5] } },
    },
  });
  const run = makeRun(partial);
  assert.deepEqual(run.best, { time: 300, splits: null });
  run.setAssist('sim');
  assert.equal(run.best, null);
  run.setAssist('assisted');
  const result = cleanRun(run, 12, 'over-garbage');
  assert.ok(result.events.filter((e) => e.type === 'checkpoint').every((e) => e.delta === null));
  assert.equal(result.finish.improved, true);
  assert.deepEqual(JSON.parse(partial.store[KEY]), {
    v: 1,
    courses: {
      'swiss-alps': { assisted: { time: result.finish.time, splits: run.splits.map((x) => x.time) } },
      'other-course': { sim: { time: 99, splits: [5] } },
    },
  }, 'other courses kept, garbage dropped');
  // A save that throws still finishes the run and keeps the record for the session.
  const broken = createRun(track, { designSpeed: speeds, load: () => null, save() { throw new Error('quota'); } });
  const r = cleanRun(broken, 12, 'broken-storage');
  assert.equal(broken.best.time, r.finish.time);
}

/* ---------- no allocation when nothing happens ---------- */
{
  const run = makeRun();
  const snap = { epoch: 1, s: startS + 100, d: 0.2, sFront: startS + 100 + FRONT, speed: 10, mode: 0 };
  let t = 0;
  run.update(snap, t);
  const array = run.update(snap, (t += DT));
  const quiet = (n) => {
    for (let i = 0; i < n; i++) {
      snap.s += 0.001;
      snap.sFront += 0.001;
      const events = run.update(snap, (t += DT));
      if (events.length !== 0 || events !== array) throw new Error('not quiet');
    }
  };
  quiet(20000);
  gc();
  const before = process.memoryUsage().heapUsed;
  quiet(200000);
  const grown = process.memoryUsage().heapUsed - before;
  assert.ok(grown < 200e3, `update allocated ${grown} B over 200k quiet steps`);
}

console.log(`run-check ok: ${last - 1} checkpoints, crossing error ≤ ${(first.maxErr * 1e6).toFixed(2)} µs at 240 Hz, `
  + `${first.safePoints.length} safe points, clean run ${first.finish.time.toFixed(3)} s (${first.finish.medal ?? 'no medal'}), `
  + 'crashes, respawns, wrong way, off course, stuck, shortcut, storage garbage, determinism, no allocation');
