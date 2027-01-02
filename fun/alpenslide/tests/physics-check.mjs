// Run with: node fun/alpenslide/tests/physics-check.mjs
// Whole runs, from the block to a standstill, through the same code the game steps: a pilot who
// knows the line, a slider who never steers, one who rides a wall until it throws them off, and
// one who falls after the finish.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTrack } from '../js/track.js';
import { createRun, SPLITS, MEDALS } from '../js/run.js';
import { createPilot } from '../js/pilot.js';
import { STEP } from '../js/physics.js';

const read = async (name) => JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const track = createTrack(await read('track.json')), line = await read('line.json');

/* One run: feet alternate `rate` times a second until the slider is on the sled, then `drive` steers. */
function slide(drive, rate = 7) {
  const run = createRun(track, line), events = [];
  let side = -1, next = 0, time = 0;
  while (run.phase !== 'stopped' && time < 240) {
    if (time >= next && (run.phase === 'block' || run.phase === 'push')) { run.foot(side = -side); next += 1 / rate; }
    const control = drive(run.sled, STEP);
    // Past the finish the game brakes for the slider.
    for (const [what] of run.advance(STEP, run.phase === 'done' ? { steer: control.steer, toes: 1 } : control)) events.push(what);
    time += STEP;
  }
  return { run, events, took: time };
}
const told = process.argv.includes('--log');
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

// Nobody steering: slower, and rougher, but the run still ends.
const idle = { steer: 0, toes: 0 };
const loose = slide(() => idle, 6);
report('hands off', loose);
assert.equal(loose.run.phase, 'stopped', 'a run nobody steers still ends');
assert.equal(loose.run.splits.length, SPLITS.length, 'and crosses the finish');
assert.ok(loose.run.time > clean.run.time, 'steering is worth something');

// Held hard to one side through the upper bends, then left alone: the walls throw the slider off,
// they are put back each time, and no place keeps them for ever.
const wild = slide((sled) => ({ steer: sled.s > 250 && sled.s < 700 ? 1 : 0, toes: 0 }), 8);
report('wall rider', wild);
assert.ok(wild.run.crashes >= 1, 'riding up a wall ends off the run');
assert.ok(wild.events.indexOf('crash') >= 0 && wild.events.indexOf('back') > wild.events.indexOf('crash'), 'a crash is followed by a return to the ice');
assert.equal(wild.run.phase, 'stopped', 'and the run still ends, however often they are thrown');
assert.equal(wild.run.splits.length, SPLITS.length, 'at the finish');
assert.ok(wild.run.time > clean.run.time, 'a crash costs time');

// The pilot as far as the last bend, then hard right through the finish and into the run-out: the
// fall comes after the clock has stopped, and must not start it again.
const pilot = createPilot(track);
const late = slide((sled, dt) => (sled.s < 1640 ? pilot(sled, dt) : { steer: 1, toes: 0 }), 8);
report('late fall', late);
assert.ok(late.events.indexOf('crash') > late.events.indexOf('finish'), 'the slider falls after the finish');
assert.equal(late.run.phase, 'stopped', 'a fall in the run-out ends the run');
assert.equal(late.run.time, late.run.splits.at(-1), 'and leaves the finish time as it was');

console.log('Alpenslide physics checks passed.');
