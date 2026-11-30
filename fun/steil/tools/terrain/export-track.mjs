// Run from anywhere: node fun/steil/tools/terrain/export-track.mjs
/* Writes track.json beside this file: the centre line of the course every
   10 m, for build_dem.py to fit the mountain to. Columns, one entry per
   point from the first sample to the last (lead and run-out included):
   s (m from the first sample), x, z (plan, m), y (altitude, m), halfWidth
   (m), biome (of the section the point is in). Rerun it whenever course.js
   changes, then rebuild the DEM. */
import { writeFileSync } from 'node:fs';
import { COURSE } from '../../js/course.js';
import { buildTrack } from '../../js/track.js';

const STEP = 10;
const track = buildTrack(COURSE);
const columns = { s: [], x: [], z: [], y: [], halfWidth: [], biome: [] };
const frame = {};
const cm = (value) => Math.round(value * 100) / 100;
for (let s = 0; s <= track.length; s += STEP) {
  track.frameAt(s, frame);
  columns.s.push(s);
  columns.x.push(cm(frame.x));
  columns.z.push(cm(frame.z));
  columns.y.push(cm(frame.y));
  columns.halfWidth.push(cm(frame.halfWidth));
  columns.biome.push(track.sections[frame.section].biome);
}
const out = {
  id: track.id,
  step: STEP,
  startS: track.startS,
  finishS: cm(track.finishS),
  bounds: Object.fromEntries(Object.entries(track.bounds).map(([key, value]) => [key, cm(value)])),
  ...columns,
};
const file = new URL('./track.json', import.meta.url);
writeFileSync(file, `${JSON.stringify(out)}\n`);
console.log(`export-track: ${columns.s.length} points every ${STEP} m to ${file.pathname}`);
