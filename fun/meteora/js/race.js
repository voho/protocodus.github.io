/* Meteora — races: a line of gates through the belt, against the clock.

   No guns, no Harrow: only how well the ship is flown. The clock starts at
   the first gate and stops at the last. Every gate gives back some of the
   afterburner's fuel, so a clean line can burn longer than a ragged one;
   what hits a rock pays for it. A gate that is missed has to be flown
   again. The clock runs on the world's own time: the Lantern, which fills by
   skimming the rocks, slows both, and gives a ship that turns quicker.

   Someone always flies along: the ghost of the pilot's best run, or until
   that is quicker, Saint's (assets/ghosts, recorded by
   tools/race-ghost.mjs). A run is kept as places and attitudes, HZ times a
   second, in small integers. */

export const GATE = { radius: 48, fuel: 34, miss: 6 };
const HZ = 5, POS = 10, TURN = 1000;   // samples a second; units per metre and per quaternion one

export const raceMedal = (race, time) => (time <= race.gold ? 'gold' : time <= race.silver ? 'silver' : 'bronze');
export const raceClock = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

/* ---------- the race itself ---------- */

export const createRace = def => ({ gates: def.gates, gold: def.gold, silver: def.silver, next: 0, time: 0, splits: [], done: false, prev: null, track: [], top: 0, ghost: null, ghostAt: null });

/* One step: did the ship go through the next gate, or past it? */
export function stepRace(world, dt) {
  const race = world.race, p = world.player;
  if (race.done || !p.alive) return;
  const pos = p.ship.pos, prev = race.prev ?? [...pos], g = race.gates[race.next];
  const side = q => (q[0] - g.pos[0]) * g.normal[0] + (q[1] - g.pos[1]) * g.normal[1] + (q[2] - g.pos[2]) * g.normal[2];
  const a = side(prev), b = side(pos), running = race.next > 0;
  race.prev = [...pos];
  if (a < 0 && b >= 0) {
    // Crossed the gate's plane: where, and how far into this step.
    const t = -a / (b - a), off = Math.hypot(...pos.map((c, k) => prev[k] + (c - prev[k]) * t - g.pos[k]));
    if (off <= GATE.radius) {
      race.time = running ? race.time + dt * t : 0;
      race.splits.push(race.time);
      race.next++;
      race.done = race.next === race.gates.length;
      const ship = p.ship;
      ship.boost = Math.min(ship.stats.boost.capacity, ship.boost + GATE.fuel);
      if (race.next === 1) race.track.length = 0;
      world.events.push({ type: 'gate', i: race.next - 1, last: race.done, pos: [...g.pos], split: race.time, behind: race.ghost ? race.time - race.ghost.splits[race.next - 1] : null });
      // The run begins and ends on a sample of its own.
      if (!running || race.done) sample(race, p.ship);
      if (!race.done) race.time += dt * (1 - t);
      return;
    }
    if (off <= GATE.radius * GATE.miss) world.events.push({ type: 'gateMissed', i: race.next, off });
  }
  if (!running) return;
  race.top = Math.max(race.top, Math.hypot(...p.ship.vel));
  race.time += dt;
  if (race.time * HZ >= race.track.length / 7) sample(race, p.ship);
}
const sample = (race, ship) => race.track.push(...ship.pos.map(c => Math.round(c * POS)), ...ship.q.map(c => Math.round(c * TURN)));

/* ---------- ghosts ---------- */

export const ghostOf = (race, hull) => ({ time: race.time, hull, splits: race.splits.map(s => Math.round(s * 1000) / 1000), track: race.track });

/* Where a ghost was `time` seconds into its run: writes `pos` and `q`.
   Between samples it follows a curve through them, not the chords. */
export function ghostAt(ghost, time, pos, q) {
  const n = ghost.track.length / 7, T = ghost.track;
  // The first and the last sample are the gates themselves; the last comes
  // at the finish, not at the next whole sample.
  const at = Math.max(0, Math.min(time, ghost.time)) * HZ;
  const i = Math.min(n - 2, Math.floor(at)), end = i === n - 2 ? ghost.time * HZ - i : 1, t = Math.min(1, (at - i) / Math.max(1e-3, end));
  const A = i * 7, Z = Math.max(0, i - 1) * 7, B = (i + 1) * 7, C = Math.min(n - 1, i + 2) * 7;
  for (let k = 0; k < 3; k++) {
    const p0 = T[Z + k], p1 = T[A + k], p2 = T[B + k], p3 = T[C + k];
    pos[k] = (p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))) / POS;
  }
  let dot = 0;
  for (let k = 3; k < 7; k++) dot += T[A + k] * T[B + k];
  let len = 0;
  for (let k = 0; k < 4; k++) { q[k] = T[A + 3 + k] * (1 - t) + T[B + 3 + k] * t * (dot < 0 ? -1 : 1); len += q[k] * q[k]; }
  len = Math.sqrt(len) || 1;
  for (let k = 0; k < 4; k++) q[k] /= len;
}
/* A ghost read from storage or a file, or null when it is not one, or not
   of this course as it is now. */
export function readGhost(raw, race) {
  if (!raw || !(raw.time > 0) || !Array.isArray(raw.track) || raw.track.length < 14 || raw.track.length % 7
    || !raw.track.every(Number.isFinite) || raw.splits?.length !== race.gates.length) return null;
  const pos = [0, 0, 0], q = [0, 0, 0, 1];
  ghostAt(raw, raw.time, pos, q);
  const end = race.gates.at(-1).pos;
  return Math.hypot(...pos.map((c, k) => c - end[k])) < GATE.radius * 2 ? raw : null;
}
