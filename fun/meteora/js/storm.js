/* Meteora — the storm front: lightning out of a charged cloud.

   Every few seconds the cloud picks a spot and gathers there for a moment,
   in plain sight, and then it strikes: any ship near the spot, on either
   side, loses its shields and some of its hull. It goes for where the
   fighting is, so a pilot who watches it can bring the Harrow to it.

   With a rod (the mission's `storm: { rod: true }`, missions/m12.js) the
   player's ship is the conductor. The cloud gathers ahead of it, for
   longer; a strike caught puts a charge on the hull, three at the most.
   The charge goes to earth in whatever comes near first: the ship set as
   `rod.bank`, which takes all of it, or a Harrow, a charge at a time — a
   small one dies of it, a large one loses its shields and part of its
   hull, and lies dark for a few seconds. */

import { forward } from './flight.js';

export const STORM = { every: [4, 9], warn: 2.2, radius: 190, hull: 10, ahead: 0.6, scatter: 260 };
export const ROD = { every: [3.2, 4.6], warn: 5, radius: 260, ahead: [420, 900], scatter: 320, max: 3, reach: 170, reachLarge: 420, bank: 240, large: 800, gap: 0.5, stun: 6 };

export const createStorm = ({ rod } = {}) => ({ next: rod ? 3 : 6, strikes: [], rod: rod ? { charge: 0, wait: 0, bank: null, dark: null } : null });

const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function gather(world, pos, warn, radius) {
  world.storm.strikes.push({ pos, left: warn, warn, radius });
  world.events.push({ type: 'stormGather', pos: [...pos], warn });
}

function stepRod(world, dt) {
  const { storm, player: p } = world, rod = storm.rod;
  rod.wait -= dt;
  if (rod.dark && rod.wait <= 0) { rod.dark.frozen = false; rod.dark = null; }
  if (!p.alive || !rod.charge) return;
  const bank = world.byId.get(rod.bank);
  if (bank?.alive && apart(bank.ship.pos, p.ship.pos) < ROD.bank + bank.radius) {
    world.events.push({ type: 'arc', from: [...p.ship.pos], to: [...bank.ship.pos] }, { type: 'rodBanked', n: rod.charge });
    rod.charge = 0;
    return;
  }
  if (rod.wait > 0) return;
  let to = null, near = 1;
  for (const e of world.entities) {
    if (!e.alive || e.team !== 1 || e.folding || e.untargetable) continue;
    const d = (apart(e.ship.pos, p.ship.pos) - e.radius) / (e.big ? ROD.reachLarge : ROD.reach);
    if (d < near) { near = d; to = e; }
  }
  if (!to) return;
  rod.charge--; rod.wait = to.big ? ROD.stun : ROD.gap;
  world.stats.struck++;
  world.events.push({ type: 'arc', from: [...p.ship.pos], to: [...to.ship.pos] }, { type: 'rodGrounded', id: to.id });
  to.quad?.fill(0); to.shield = 0;
  world.damage(to, to.big ? ROD.large : to.maxHull * 4, [...to.ship.pos], null, { sourceTeam: 0, sourceId: p.id, weapon: { pierce: 1, scramble: ROD.stun } });
  if (to.big && to.alive) { to.frozen = true; rod.dark = to; }
}

export function stepStorm(world, dt) {
  const storm = world.storm, rng = world.rng, rod = storm.rod;
  storm.next -= dt;
  if (storm.next <= 0) {
    storm.next = rng.range(...(rod ? ROD : STORM).every);
    const off = rng.unit([0, 0, 0]), p = world.player.ship;
    if (rod) {
      const f = forward([0, 0, 0], p), d = rng.range(...ROD.ahead);
      gather(world, p.pos.map((c, k) => c + f[k] * d + off[k] * ROD.scatter), ROD.warn, ROD.radius);
    } else {
      // Someone in the fight, where they will be when it strikes, more or less.
      const near = world.smalls.filter(e => e.alive && e !== world.player && apart(e.ship.pos, p.pos) < 2500);
      if (near.length) {
        const e = rng.next() < 0.3 ? world.player : rng.pick(near), r = STORM.scatter * rng.next();
        gather(world, e.ship.pos.map((c, k) => c + e.ship.vel[k] * STORM.warn * STORM.ahead + off[k] * r), STORM.warn, STORM.radius);
      }
    }
  }
  for (let i = storm.strikes.length - 1; i >= 0; i--) {
    const s = storm.strikes[i];
    if ((s.left -= dt) > 0) continue;
    storm.strikes.splice(i, 1);
    world.events.push({ type: 'stormStrike', pos: s.pos });
    for (const e of world.smalls) {
      const to = e.ship.pos.map((c, k) => c - s.pos[k]), d = Math.hypot(...to);
      // The Watch flies grounded behind a rod: only the rod draws it.
      if (!e.alive || d > s.radius + e.radius || (rod && e.team === 0 && e !== world.player)) continue;
      world.events.push({ type: 'arc', from: [...s.pos], to: [...e.ship.pos] });
      if (rod && e === world.player) {
        rod.charge = Math.min(ROD.max, rod.charge + 1);
        world.events.push({ type: 'rodCharged', n: rod.charge });
        continue;
      }
      if (e.team === 1) world.stats.struck++;
      e.quad?.fill(0); e.shield = 0;
      world.damage(e, STORM.hull, [...e.ship.pos], to.map(c => c / (d || 1)), { weapon: 'storm' });
    }
  }
  if (rod) stepRod(world, dt);
}
