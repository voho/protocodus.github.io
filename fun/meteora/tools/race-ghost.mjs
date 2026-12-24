// Flies the race courses and records Saint's ghosts:
//   node tools/race-ghost.mjs           times only
//   node tools/race-ghost.mjs --write   and writes assets/ghosts/*.json
// Saint is a plain pilot: the nose on the gate, a little toward the one
// after it, the afterburner whenever the way ahead is straight. No drift,
// no Lantern: that is where a person beats it.
import fs from 'node:fs';
import { COURSES } from '../js/races.js';
import { ghostOf, raceClock } from '../js/race.js';
import { IDLE, createWorld, startRun, stepWorld } from '../js/world.js';
import { STEP } from '../js/config.js';

const BRAKE = 30;
export const SAINT = { corner: 50, lean: 1.4, fuel: 90 }, BOLD = { corner: 90, lean: 1, fuel: 15 };

/* The controls for one step. */
export function racer(world, { corner, lean, fuel } = SAINT) {
  const { gates, next } = world.race, s = world.player.ship;
  const g = gates[next], after = gates[next + 1];
  // Through the gate on the side that opens the next turn.
  const aim = [...g.pos];
  if (after) {
    const out = after.pos.map((c, k) => c - g.pos[k]), along = out.reduce((n, c, k) => n + c * g.normal[k], 0);
    const side = out.map((c, k) => c - along * g.normal[k]), w = Math.hypot(...side) || 1;
    for (let k = 0; k < 3; k++) aim[k] += side[k] / w * 16;
  }
  const dir = aim.map((c, k) => c - s.pos[k]), len = Math.hypot(...dir) || 1;
  for (let k = 0; k < 3; k++) dir[k] /= len;
  // As fast as the corner at the gate can still be taken, from here.
  const v = Math.hypot(...s.vel);
  let most = 600;
  if (after) {
    const out = after.pos.map((c, k) => c - g.pos[k]), l = Math.hypot(...out);
    const turn = Math.acos(Math.max(-1, Math.min(1, out.reduce((n, c, k) => n + c / l * dir[k], 0))));
    most = Math.sqrt((corner * l / Math.max(0.05, turn)) + 2 * BRAKE * len);
  }
  // The nose goes where the momentum has to change.
  const want = Math.min(most, v + 60), push = dir.map((c, k) => c * want - s.vel[k]), side = push.reduce((n, c, k) => n + c * dir[k], 0);
  const point = s.pos.map((c, k) => c + dir[k] * 200 + (push[k] - dir[k] * side) * lean);
  const nose = [-(2 * (s.q[0] * s.q[2] + s.q[3] * s.q[1])), -(2 * (s.q[1] * s.q[2] - s.q[3] * s.q[0])), -(1 - 2 * (s.q[0] ** 2 + s.q[1] ** 2))];
  const way = point.map((c, k) => c - s.pos[k]), on = nose.reduce((n, c, k) => n + c * way[k], 0) / Math.hypot(...way);
  const slow = v > most;
  return { ...IDLE, aimPoint: point, throttleSet: slow ? 0.3 : 1, boost: !slow && on > 0.95 && s.boost > (s.afterburner ? 0 : fuel) };
}

export function flyCourse(def, style = SAINT, limit = 240) {
  const w = createWorld({ mission: def, loadout: def.recommend, difficulty: 'pilot' });
  startRun(w);
  let missed = 0;
  for (let t = 0; t < limit && !w.race.done && w.player.alive; t += STEP) {
    stepWorld(w, racer(w, style), STEP);
    missed += w.events.filter(e => e.type === 'gateMissed').length;
    w.events.length = 0; w.mission.cursor = 0;
  }
  return { world: w, race: w.race, missed };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const dir = new URL('../assets/ghosts/', import.meta.url);
  for (const [id, def] of Object.entries(COURSES)) {
    const { race, world, missed } = flyCourse(def);
    const bold = flyCourse(def, BOLD).race;
    console.log(id, race.done ? raceClock(race.time) : `stopped at gate ${race.next}`, `missed ${missed} · hull ${Math.round(100 * world.player.hull / world.player.maxHull)}% · a bolder line ${raceClock(bold.time)}`);
    if (process.argv.includes('--write') && race.done) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(new URL(`${id}.json`, dir), JSON.stringify({ ...ghostOf(race, world.player.cls), by: 'Saint' }));
    }
  }
}
