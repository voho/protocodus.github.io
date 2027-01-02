// Writes data/line.json: the line the pilot takes, which the ice wears as a polished stripe.
// Run it again after changing the track or the physics: node fun/alpenslide/tools/line.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { createTrack } from '../js/track.js';
import { createSled, STEP } from '../js/physics.js';
import { createPilot } from '../js/pilot.js';
import { createRun } from '../js/run.js';

// node tools/line.mjs [venue]: a venue other than St. Moritz keeps its files in data/<venue>/.
const venue = process.argv[2] && process.argv[2] !== 'stmoritz' ? `${process.argv[2]}/` : '';
const at = (name) => new URL(`../data/${venue}${name}`, import.meta.url);
const track = createTrack(JSON.parse(await readFile(at('track.json'), 'utf8')));
const sled = createSled(track), drive = createPilot(track);
sled.place(45, 0, 10.5);
const q = Array(11).fill(0);
while (sled.s < track.length - 6 && !sled.crashed && sled.speed > 3) {
  sled.step(drive(sled, STEP), STEP);
  if (sled.s >= q.length * 4) q.push(Math.round(sled.q * 100) / 100);
}
// The pilot's own time from the block, which a venue other than St. Moritz sets its medals by (see world.js).
const trial = createRun(track, { step: 4, q }), hand = createPilot(track);
let side = -1, next = 0;
for (let time = 0; trial.phase !== 'done' && time < 150; time += STEP) {
  if (time >= next && (trial.phase === 'block' || trial.phase === 'push')) { trial.foot(side = -side); next += 1 / 8; }
  trial.advance(STEP, hand(trial.sled, STEP));
}
console.log('pilot', trial.time.toFixed(2), 's, top', (trial.top * 3.6).toFixed(0), 'km/h, hardest', trial.peak.toFixed(1), 'g', trial.crashes ? 'CRASHED' : '');
await writeFile(at('line.json'), JSON.stringify(venue ? { step: 4, q, pilot: Math.round(trial.time * 100) / 100 } : { step: 4, q }));
console.log('points', q.length, 'ends at', sled.s.toFixed(0), 'at', (sled.speed * 3.6).toFixed(0), 'km/h', sled.crashed ? 'CRASHED' : '');
