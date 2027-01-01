// Run with: node fun/alpenslide/tests/physics-check.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTrack } from '../js/track.js';
import { createSled, STEP } from '../js/physics.js';
import { createPilot } from '../js/pilot.js';

const track = createTrack(JSON.parse(await readFile(new URL('../data/track.json', import.meta.url), 'utf8')));
const idle = { steer: 0, toes: 0 };

export function run({ drive = () => idle, from = 45, speed = 10.5, until = track.finish, log } = {}) {
  const sled = createSled(track);
  sled.place(from, 0, speed);
  let time = 0, top = 0, peak = 0, slams = 0, rub = 0;
  while (sled.s < until && !sled.crashed && time < 200) {
    sled.step(drive(sled, STEP), STEP);
    time += STEP;
    top = Math.max(top, sled.speed); peak = Math.max(peak, sled.load);
    if (sled.slam) slams++;
    rub += sled.rub * STEP;
    log?.(sled, time);
  }
  return { sled, time, top: top * 3.6, peak, slams, rub, crashed: sled.crashed };
}

if (process.argv.includes('--log')) {
  let next = 0;
  for (const [name, drive] of [['pilot', createPilot(track)], ['hands off', undefined]]) {
    next = 0;
    const r = run({ drive, log: (k, t) => { if (k.s >= next) { next += 40; console.log(k.s.toFixed(0).padStart(5), t.toFixed(1).padStart(5), (k.speed * 3.6).toFixed(0).padStart(4), 'q', k.q.toFixed(2).padStart(6), 'load', k.load.toFixed(1), 'yaw', (k.yaw * 57).toFixed(1)); } } });
    console.log(name, { ...r, sled: r.sled.s });
  }
  process.exit();
}
