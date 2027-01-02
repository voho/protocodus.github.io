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
// Where no line holds the slider on the sled, the pilot takes speed off first. A fall anywhere, on the hard
// level in still air or on medium in a wind of 10 m/s in the face or behind, puts a shoe down over the 80 m
// before it, and further back each time the same place still throws the pilot off.
const still = { step: 4, q: Array(600).fill(0) };
function falls(level, blow) {
  const trial = createRun(track, { ...still, brake: track.brake }, level), hand = createPilot(track);
  let side = -1, next = 0;
  for (let time = 0; trial.phase !== 'done' && !trial.crashes && time < 150; time += STEP) {
    if (blow) { const mid = track.centre(trial.sled.s); track.wind = [mid.fx * blow, mid.fz * blow]; }
    if (time >= next && (trial.phase === 'block' || trial.phase === 'push')) { trial.foot(side = -side); next += 1 / 8; }
    trial.advance(STEP, hand(trial.sled, STEP));
  }
  track.wind = null;
  return trial.crashes ? trial.sled.s : null;
}
const brake = [];
for (let tries = 0; tries < 24; tries++) {
  track.brake = brake.length ? brake : null;
  const at = [['hard', 0], ['medium', -10], ['medium', 10]].map(([level, blow]) => falls(level, blow)).filter((s) => s !== null).sort((a, b) => a - b)[0];
  if (at === undefined) break;
  const zone = brake.find(([, to]) => Math.abs(to + 10 - at) < 40);
  if (zone) zone[0] -= 40; else brake.push([Math.round(at) - 90, Math.round(at) - 10]);
  console.log('a fall at', at.toFixed(0), 'm: a shoe down over', JSON.stringify(brake));
  if (tries === 23) throw new Error('no amount of braking keeps the pilot on this run');
}
track.brake = brake.length ? brake : null;

const sled = createSled(track), drive = createPilot(track);
sled.place(45, 0, 10.5);
const q = Array(11).fill(0);
while (sled.s < track.length - 6 && !sled.crashed && sled.speed > 3) {
  sled.step(drive(sled, STEP), STEP);
  if (sled.s >= q.length * 4) q.push(Math.round(sled.q * 100) / 100);
}
// The pilot's own time from the block, which a venue other than St. Moritz sets its medals by (see world.js).
const trial = createRun(track, { step: 4, q, brake: track.brake }), hand = createPilot(track);
let side = -1, next = 0;
for (let time = 0; trial.phase !== 'done' && time < 150; time += STEP) {
  if (time >= next && (trial.phase === 'block' || trial.phase === 'push')) { trial.foot(side = -side); next += 1 / 8; }
  trial.advance(STEP, hand(trial.sled, STEP));
}
console.log('pilot', trial.time.toFixed(2), 's, top', (trial.top * 3.6).toFixed(0), 'km/h, hardest', trial.peak.toFixed(1), 'g', trial.crashes ? 'CRASHED' : '');
await writeFile(at('line.json'), JSON.stringify({ step: 4, q, ...(venue ? { pilot: Math.round(trial.time * 100) / 100 } : {}), ...(track.brake ? { brake: track.brake } : {}) }));
console.log('points', q.length, 'ends at', sled.s.toFixed(0), 'at', (sled.speed * 3.6).toFixed(0), 'km/h', sled.crashed ? 'CRASHED' : '');
