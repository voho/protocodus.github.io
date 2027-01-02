// Run with: node fun/alpenslide/tests/physics-check.mjs
// Whole runs, from the block to a standstill, through the same code the game steps: a pilot who
// knows the line, a slider who never steers, one who rides every wall until it throws them off,
// one who falls after the finish, and one who fights every wall.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTrack } from '../js/track.js';
import { createRun, SPLITS, MEDALS } from '../js/run.js';
import { createPilot } from '../js/pilot.js';
import { STEP } from '../js/physics.js';

const read = async (name) => JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const track = createTrack(await read('track.json')), line = await read('line.json');

/* One run: feet alternate `rate` times a second until the slider is on the sled, then `drive` steers. */
function slide(drive, rate = 7, level = 'medium', each = null, patience = 240) {
  const run = createRun(track, line, level), events = [];
  let side = -1, next = 0, time = 0;
  while (run.phase !== 'stopped' && time < patience) {
    if (time >= next && (run.phase === 'block' || run.phase === 'push')) { run.foot(side = -side); next += 1 / rate; }
    const control = drive(run.sled, STEP);
    // Past the finish the game brakes for the slider.
    for (const [what, , why] of run.advance(STEP, run.phase === 'done' ? { steer: control.steer, toes: 1 } : control)) { events.push(what); if (what === 'crash') events.push(`crash:${why}`); }
    each?.(run);
    time += STEP;
  }
  return { run, events, took: time };
}
const told = process.argv.includes('--log');
const fallen = (result) => result.events.filter((e) => e.startsWith('crash:'));
const report = (name, { run, events }) => {
  if (told) console.log(name.padEnd(10), run.phase, run.time.toFixed(2), 's, top', (run.top * 3.6).toFixed(0), 'km/h,', run.peak.toFixed(1), 'g,', run.slams, 'hits,', run.crashes, 'crashes, splits', run.splits.map((t) => t.toFixed(1)).join(' '), events.filter((e) => e === 'crash' || e === 'back').join(' '));
};

// The pilot: a clean run in a time a person can chase.
const clean = slide(createPilot(track), 8);
report('pilot', clean);
assert.equal(clean.run.phase, 'stopped', 'the pilot reaches the finish and stops');
assert.equal(clean.run.crashes, 0, 'the pilot stays on the ice');
assert.equal(clean.run.splits.length, SPLITS.length, 'every split is taken');
assert.ok(clean.run.splits.every((t, i, all) => !i || t > all[i - 1]), 'splits come in order');
assert.ok(clean.run.time > 58 && clean.run.time < MEDALS[0][1], `the pilot's time beats gold and is not absurd: ${clean.run.time.toFixed(2)} s`);
assert.ok(clean.run.top * 3.6 > 125 && clean.run.top * 3.6 < 160, `top speed is a skeleton's: ${(clean.run.top * 3.6).toFixed(0)} km/h`);
assert.ok(clean.run.peak > 3 && clean.run.peak < 8, `the hardest bend presses like a real one: ${clean.run.peak.toFixed(1)} g`);
assert.ok(clean.run.start * 3.6 > 30 && clean.run.start * 3.6 < 50, `the push is a sprinter's: ${(clean.run.start * 3.6).toFixed(0)} km/h`);

// Nobody steering: slower, and rougher, but the run still ends. On Medium the walls have them off the sled at least once.
const idle = { steer: 0, toes: 0 };
const loose = slide(() => idle, 6);
report('hands off', loose);
assert.equal(loose.run.phase, 'stopped', 'a run nobody steers still ends');
assert.equal(loose.run.splits.length, SPLITS.length, 'and crosses the finish');
assert.ok(loose.run.crashes >= 1, 'and does not stay on the sled all the way');
assert.ok(fallen(loose).every((e) => e !== 'crash:lip'), `though it stays in the run: ${fallen(loose)}`);
assert.ok(loose.run.time > MEDALS.at(-1)[1], `but wins nothing: ${loose.run.time.toFixed(2)} s`);
assert.ok(loose.run.time < clean.run.time + 40, 'and is not hopeless either');

// Pressed up the wall in every bend: the walls throw the slider off, they are put back each time,
// and no place keeps them for ever.
const bendAt = (s) => track.bends.find((b) => s > b.from && s < b.to);
const wild = slide((sled) => ({ steer: -Math.sign(bendAt(sled.s)?.turn || 0), toes: 0 }), 8);
report('wall rider', wild);
assert.ok(wild.run.crashes >= 1, 'riding up a wall ends off the run');
assert.ok(wild.events.indexOf('crash') >= 0 && wild.events.indexOf('back') > wild.events.indexOf('crash'), 'a crash is followed by a return to the ice');
assert.equal(wild.run.phase, 'stopped', 'and the run still ends, however often they are thrown');
assert.equal(wild.run.splits.length, SPLITS.length, 'at the finish');
assert.ok(wild.run.time > clean.run.time, 'a crash costs time');

// The pilot to the finish, and there a shove across the ice that no wall of the run-out holds: the
// fall comes after the clock has stopped, and must not start it again.
const pilot = createPilot(track);
let shoved = false;
const late = slide((sled, dt) => {
  if (sled.s > track.finish + 2 && !shoved) { sled.dq = 14; shoved = true; }
  return pilot(sled, dt);
}, 8);
report('late fall', late);
assert.ok(late.events.indexOf('crash') > late.events.indexOf('finish'), 'the slider falls after the finish');
assert.equal(late.run.phase, 'stopped', 'a fall in the run-out ends the run');
assert.equal(late.run.time, late.run.splits.at(-1), 'and leaves the finish time as it was');

// A slider who presses away from every wall, a quarter of a second late: the worst of hands. Slow, and
// often on the boards and off the sled, but the run ends, over the rise to the finish as well.
const seen = [];
const panic = slide((sled) => {
  seen.push([sled.s, sled.q]);
  const [s, q] = seen[Math.max(0, seen.length - 61)];
  return { steer: Math.abs(q) > track.lip(s, q) * 0.25 ? -Math.sign(q) : 0, toes: 0 };
}, 6, 'medium', null, 480);
report('panic', panic);
assert.equal(panic.run.phase, 'stopped', 'the worst of hands still reaches the finish');
assert.ok(panic.took < 300, `in a time someone would wait for: ${panic.took.toFixed(0)} s`);

// The three levels. Easy: only a wall's lip throws a slider, and hands off stays on. Hard: a run nobody
// steers loses its slider in the run itself, twice at least. On every level the run ends.
const riot = () => { let t = 0; return () => ({ steer: Math.sin((t += STEP) * 2.2) > 0 ? 1 : -1, toes: 0 }); };
const soft = slide(riot(), 7, 'easy');
report('easy', soft);
assert.equal(soft.run.phase, 'stopped', 'an easy run ends');
assert.ok(fallen(soft).every((e) => e === 'crash:lip'), `on easy nothing but a lip throws a slider: ${fallen(soft)}`);
assert.equal(slide(() => idle, 6, 'easy').run.crashes, 0, 'and hands off stays on the sled');

// A fallen slider is a body: its bones keep their lengths, nothing of it leaves at a speed no sled has,
// it does not sink into the ground it lies on, and it comes to rest or is fetched back in a few seconds.
const LENGTHS = [[1, 2], [3, 4], [1, 5], [5, 7], [3, 9], [9, 11], [13, 14], [13, 15]];
let bent = 0, fastest = 0, longest = 0, wrong = false, rests = null;
const watch = (run) => {
  const { doll } = run, p = doll.points;
  if (!doll.live) return;
  if (rests === null) rests = LENGTHS.map(() => 0);
  LENGTHS.forEach(([a, b], i) => {
    const d = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
    if (doll.age < 0.01) rests[i] = d; else bent = Math.max(bent, Math.abs(d - rests[i]));
  });
  for (const v of p) if (!Number.isFinite(v)) wrong = true;
  fastest = Math.max(fastest, doll.speed); longest = Math.max(longest, doll.age);
};
// Thrown off eight times and more, such a run is long: it is given the time.
const rough = slide(riot(), 7, 'hard', watch, 480);
report('hard', rough);
assert.equal(rough.run.phase, 'stopped', 'a hard run ends, however it goes');
assert.ok(fallen(rough).some((e) => e !== 'crash:lip'), `on hard the sled loses its slider in the run as well: ${fallen(rough)}`);
assert.ok(slide(() => idle, 6, 'hard', null, 480).run.crashes >= 2, 'and a run nobody steers loses its slider more than once');
assert.ok(!wrong, 'a fallen slider is always somewhere');
assert.ok(bent < 0.06, `and keeps the length of their bones: ${bent.toFixed(3)} m`);
assert.ok(fastest < 45, `and is never faster than a sled: ${fastest.toFixed(0)} m/s`);
assert.ok(longest < 4.5, `and is back on the ice soon: ${longest.toFixed(1)} s`);
assert.equal(rough.run.falls.length, rough.run.crashes, 'every fall is on the tape for the replay');
assert.ok(rough.run.falls.every((f) => f.frames.length > 10), 'with the body in it');

console.log('Alpenslide physics checks passed.');
