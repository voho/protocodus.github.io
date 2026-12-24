/* Meteora — the storm front: lightning out of a charged cloud.

   Every few seconds the cloud picks a spot and gathers there for a moment,
   in plain sight, and then it strikes: any ship near the spot, on either
   side, loses its shields and some of its hull. It goes for where the
   fighting is, so a pilot who watches it can bring the Harrow to it. */

export const STORM = { every: [4, 9], warn: 2.2, radius: 190, hull: 10, ahead: 0.6, scatter: 260 };

export const createStorm = () => ({ next: 6, strikes: [] });

export function stepStorm(world, dt) {
  const storm = world.storm, rng = world.rng;
  storm.next -= dt;
  if (storm.next <= 0) {
    storm.next = rng.range(...STORM.every);
    // Someone in the fight, where they will be when it strikes, more or less.
    const near = world.smalls.filter(e => e.alive && e !== world.player && Math.hypot(...e.ship.pos.map((c, k) => c - world.player.ship.pos[k])) < 2500);
    if (near.length) {
      const e = rng.next() < 0.3 ? world.player : rng.pick(near), off = rng.unit([0, 0, 0]), r = STORM.scatter * rng.next();
      storm.strikes.push({ pos: e.ship.pos.map((c, k) => c + e.ship.vel[k] * STORM.warn * STORM.ahead + off[k] * r), left: STORM.warn });
      world.events.push({ type: 'stormGather', pos: [...storm.strikes.at(-1).pos] });
    }
  }
  for (let i = storm.strikes.length - 1; i >= 0; i--) {
    const s = storm.strikes[i];
    if ((s.left -= dt) > 0) continue;
    storm.strikes.splice(i, 1);
    world.events.push({ type: 'stormStrike', pos: s.pos });
    for (const e of world.smalls) {
      const to = e.ship.pos.map((c, k) => c - s.pos[k]), d = Math.hypot(...to);
      if (!e.alive || d > STORM.radius + e.radius) continue;
      world.events.push({ type: 'arc', from: [...s.pos], to: [...e.ship.pos] });
      if (e.team === 1) world.stats.struck++;
      e.quad?.fill(0); e.shield = 0;
      world.damage(e, STORM.hull, [...e.ship.pos], to.map(c => c / (d || 1)), { weapon: 'storm' });
    }
  }
}
