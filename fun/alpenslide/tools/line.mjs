// Writes data/line.json: the line the pilot takes, which the ice wears as a polished stripe.
// Run it again after changing the track or the physics: node fun/alpenslide/tools/line.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { createTrack } from '../js/track.js';
import { createSled, STEP } from '../js/physics.js';
import { createPilot } from '../js/pilot.js';

const at = (name) => new URL(`../data/${name}`, import.meta.url);
const track = createTrack(JSON.parse(await readFile(at('track.json'), 'utf8')));
const sled = createSled(track), drive = createPilot(track);
sled.place(45, 0, 10.5);
const q = Array(11).fill(0);
while (sled.s < track.length - 6 && !sled.crashed && sled.speed > 3) {
  sled.step(drive(sled, STEP), STEP);
  if (sled.s >= q.length * 4) q.push(Math.round(sled.q * 100) / 100);
}
await writeFile(at('line.json'), JSON.stringify({ step: 4, q }));
console.log('points', q.length, 'ends at', sled.s.toFixed(0), 'at', (sled.speed * 3.6).toFixed(0), 'km/h', sled.crashed ? 'CRASHED' : '');
