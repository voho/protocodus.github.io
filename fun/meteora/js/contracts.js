/* Meteora — contracts: something extra to go for in a Survival wave.

   From the second wave on, most waves come with one: a way of winning it
   that is worth more than winning it. Kept, it pays in points, lamp oil and
   two pods of salvage; broken, it costs nothing.

   A contract starts with `open(m, wave)`, which says what it asks and holds
   what it needs to remember; `check(m, c, cleared)` runs every tick and
   answers 'done', 'failed' or nothing. `cleared` is true once, when the
   last of the wave is down. `close(m, c)` tidies up after the verdict.
   `open` may find no room for what it wants and return null. */

import { charge } from './pilot-systems.js';
import { dropSalvage } from './salvage.js';
import { foldOut } from './world.js';
import { forward } from './flight.js';

const SKIFF = { run: 2000, speed: 42, clear: 25, tries: 150 }, CACHE = { away: 2600, seconds: 28, reach: 220 };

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
  // Someone who should not be here, crossing the fight to a fold point.
  stray: {
    open(m, { ships, wave }) {
      const w = m.world, at = w.player.ship.pos;
      // Its helm steers round nothing: a straight lane with no rock in it.
      for (let i = 0; i < SKIFF.tries; i++) {
        const d = w.rng.unit([0, 0, 0]), side = w.rng.unit([0, 0, 0]);
        const from = at.map((c, k) => c - d[k] * SKIFF.run / 2 + side[k] * 350), to = from.map((c, k) => c + d[k] * SKIFF.run);
        if (w.field.sweepSphere(from, to, SKIFF.clear)) continue;
        const skiff = m.spawn('skiff', { team: 0, name: 'Stray Skiff', pos: from, forward: d, fold: true, hullScale: 1 + 0.08 * wave, tags: ['convoy', 'stray'], helm: { path: [to], speed: SKIFF.speed, then: 'fold' } });
        for (const e of ships) e.prefer = 'stray';
        return { text: 'A stray Skiff is crossing: keep it alive', skiff };
      }
      return null;
    },
    check: (m, c, cleared) => (c.skiff.departed || (cleared && c.skiff.alive) ? 'done' : !c.skiff.alive ? 'failed' : null),
    close: (m, c) => { if (c.skiff.alive) foldOut(m.world, c.skiff); },
    fits: (ships, w) => ships.length > 1 && !w.well,
  },
  cache: {
    open(m, { wave }) {
      const w = m.world, p = w.player.ship, f = forward([0, 0, 0], p), off = w.rng.unit([0, 0, 0]);
      const d = f.map((c, k) => c + 0.8 * off[k]), l = Math.hypot(...d) || 1, pos = p.pos.map((c, k) => c + d[k] / l * CACHE.away);
      if (w.field.sweepSphere(pos, pos, 60)) return null;
      return { text: 'Reach the drifting cache before it burns out', until: w.time + CACHE.seconds, nav: Object.assign(m.nav(`cache${wave}`, 'Cache', pos, { r: CACHE.reach }), { beacon: true }) };
    },
    check: (m, c) => (m.near(m.player, c.nav.pos, CACHE.reach) ? 'done' : m.world.time > c.until ? 'failed' : null),
    close(m, c) { m.hideNav(c.nav.id); m.world.navs.splice(m.world.navs.indexOf(c.nav), 1); },
    fits: (ships, w) => !w.well,
  },
};

/* The wave's contract, or null: one that fits it and is not the last one's. */
export function offerContract(m, wave, last) {
  const w = m.world;
  if (wave < 2 || w.rng.next() < 0.25) return null;
  const ships = w.entities.filter(e => e.team === 1 && e.alive && e.cls !== 'mite' && !e.big);
  const keys = Object.keys(CONTRACTS).filter(k => k !== last && ships.length && (CONTRACTS[k].fits?.(ships, w) ?? true));
  if (!keys.length) return null;
  const key = w.rng.pick(keys), c = CONTRACTS[key].open(m, { ships, wave, count: ships.length });
  return c && { ...c, key, id: `contract${wave}`, wave };
}

export function payContract(m, c) {
  const w = m.world, p = w.player, f = forward([0, 0, 0], p.ship);
  w.award(200 * c.wave, p.ship.pos, 'Contract kept');
  charge(w, 25);
  for (const side of [-1, 1]) dropSalvage(w, p.ship.pos.map((v, k) => v + f[k] * 200 + (k === 1 ? 0 : side * 40)), p.ship.vel);
}
