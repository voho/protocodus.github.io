/* Meteora — contracts: something extra to go for in a Survival wave.

   From the second wave on, most waves come with one: a way of winning it
   that is worth more than winning it. Kept, it pays in points, lamp oil and
   two pods of salvage; broken, it costs nothing.

   A contract starts with `open(m, wave)`, which says what it asks and holds
   what it needs to remember; `check(m, c, cleared)` runs every tick and
   answers 'done', 'failed' or nothing. `cleared` is true once, when the
   last of the wave is down. */

import { charge } from './pilot-systems.js';
import { dropSalvage } from './salvage.js';
import { forward } from './flight.js';

export const CONTRACTS = {
  swift: {
    open: (m, { count }) => { const seconds = 25 + 14 * count; return { text: `Clear the wave in ${seconds} seconds`, until: m.world.time + seconds }; },
    check: (m, c, cleared) => (m.world.time > c.until ? 'failed' : cleared ? 'done' : null),
  },
  whole: {
    open: m => ({ text: 'Clear the wave without losing hull', taken: m.world.stats.hullTaken }),
    check: (m, c, cleared) => (m.world.stats.hullTaken > c.taken + 0.5 ? 'failed' : cleared ? 'done' : null),
  },
  mark: {
    open: (m, { ships }) => { const mark = m.world.rng.pick(ships); mark.marked = true; return { text: `Shoot down the marked ${mark.name} first`, mark, kills: m.world.stats.killCount }; },
    check: (m, c) => (!c.mark.alive ? (c.mark.lastHitBy === m.world.player.id && m.world.stats.killCount <= c.kills + 1 ? 'done' : 'failed') : m.world.stats.killCount > c.kills ? 'failed' : null),
    fits: ships => ships.length > 1,
  },
  style: {
    open: m => ({ text: 'Two kills with style: drifting, point blank or at long range', from: m.world.stats.styleKills }),
    check: (m, c, cleared) => (m.world.stats.styleKills >= c.from + 2 ? 'done' : cleared ? 'failed' : null),
    fits: ships => ships.length > 3,
  },
  guns: {
    open: m => ({ text: 'Guns only: launch nothing', from: m.world.stats.missilesFired }),
    check: (m, c, cleared) => (m.world.stats.missilesFired > c.from ? 'failed' : cleared ? 'done' : null),
  },
};

/* The wave's contract, or null: one that fits it and is not the last one's. */
export function offerContract(m, wave, last) {
  const w = m.world;
  if (wave < 2 || w.rng.next() < 0.25) return null;
  const ships = w.entities.filter(e => e.team === 1 && e.alive && e.cls !== 'mite' && !e.big);
  const keys = Object.keys(CONTRACTS).filter(k => k !== last && ships.length && (CONTRACTS[k].fits?.(ships) ?? true));
  if (!keys.length) return null;
  const key = w.rng.pick(keys), c = CONTRACTS[key].open(m, { ships, count: ships.length });
  return { ...c, key, id: `contract${wave}`, wave };
}

export function payContract(m, c) {
  const w = m.world, p = w.player, f = forward([0, 0, 0], p.ship);
  w.award(200 * c.wave, p.ship.pos, 'Contract kept');
  charge(w, 25);
  for (const side of [-1, 1]) dropSalvage(w, p.ship.pos.map((v, k) => v + f[k] * 200 + (k === 1 ? 0 : side * 40)), p.ship.vel);
}
