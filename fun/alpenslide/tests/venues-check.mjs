// Run with: node fun/alpenslide/tests/venues-check.mjs
// The runs other than St. Moritz, each slid whole through the game's own code: the pilot must
// come down clean on every level and inside the gold time its own run sets, a slider who never
// steers must still reach the bottom (on the sled all the way, on Easy), and a wind in the face must cost time that a wind behind gives back.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTrack } from '../js/track.js';
import { createRun, SPLITS, MEDALS } from '../js/run.js';
import { createPilot } from '../js/pilot.js';
import { STEP } from '../js/physics.js';

const read = async (name) => JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const told = process.argv.includes('--log');

for (const venue of ['igls', 'lakeplacid']) {
  const data = await read(`${venue}/track.json`), line = await read(`${venue}/line.json`);
  const slide = (steered, blow = 0, level = 'medium') => {
    const track = createTrack(data), run = createRun(track, line, level), drive = createPilot(track), idle = { steer: 0, toes: 0 };
    let side = -1, next = 0, time = 0;
    while (run.phase !== 'stopped' && time < 480) {
      if (blow) { const mid = track.centre(run.sled.s); track.wind = [mid.fx * blow, mid.fz * blow]; }
      if (time >= next && (run.phase === 'block' || run.phase === 'push')) { run.foot(side = -side); next += 1 / 8; }
      const control = steered ? drive(run.sled, STEP) : idle;
      run.advance(STEP, run.phase === 'done' ? { steer: control.steer, toes: 1 } : control);
      time += STEP;
    }
    if (told) console.log(venue.padEnd(11), level.padEnd(6), steered ? 'pilot' : 'idle ', blow, run.time.toFixed(2), 's, top', (run.top * 3.6).toFixed(0), 'km/h,', run.peak.toFixed(1), 'g,', run.slams, 'hits,', run.crashes, 'crashes');
    return run;
  };
  const pilot = slide(true), nobody = slide(false), against = slide(true, -10), behind = slide(true, 10);
  assert.equal(SPLITS.at(-1), data.finish, `${venue}: the last timing eye is the finish`);
  assert.equal(pilot.splits.length, SPLITS.length, `${venue}: the pilot crosses every eye`);
  assert.equal(pilot.crashes, 0, `${venue}: the pilot stays on the ice`);
  assert.ok(Math.abs(pilot.time - line.pilot) < 0.05, `${venue}: line.json holds the pilot's time (${pilot.time.toFixed(2)} against ${line.pilot}); run tools/line.mjs ${venue}`);
  assert.ok(pilot.time < MEDALS[0][1], `${venue}: the pilot is inside gold`);
  assert.ok(pilot.top * 3.6 > 95 && pilot.top * 3.6 < 160, `${venue}: a believable top speed, ${(pilot.top * 3.6).toFixed(0)} km/h`);
  assert.equal(nobody.splits.length, SPLITS.length, `${venue}: a slider who never steers still finishes`);
  // The walls knock a slider who never steers off the sled in the run: at least once on Medium, at least twice on
  // Hard, and never on Easy. The pilot, who
  // drags a shoe where the run asks for it (line.json's brake), keeps the sled on every level and in any wind.
  assert.equal(slide(false, 0, 'easy').crashes, 0, `${venue}: on easy a slider who never steers is knocked about but stays on the sled`);
  assert.ok(nobody.crashes >= 1, `${venue}: on medium a slider who never steers is thrown off at least once`);
  assert.ok(slide(false, 0, 'hard').crashes >= 2, `${venue}: and on hard more than once`);
  assert.equal(slide(true, 0, 'easy').crashes + slide(true, 0, 'hard').crashes, 0, `${venue}: the pilot stays on the sled on easy and on hard`);
  assert.equal(against.crashes + behind.crashes, 0, `${venue}: and in a wind`);
  assert.ok(against.time > pilot.time + 0.5 && behind.time < pilot.time - 0.5, `${venue}: wind in the face is slower, wind behind is quicker`);
}
console.log('Alpenslide venue checks passed.');
