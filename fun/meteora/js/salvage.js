/* Meteora — salvage: what a wreck leaves behind in Survival.

   A pod drifts where its ship died and is gone after a while. Close to it
   the fighter's tractor pulls it in. Which kind falls is weighed toward
   what the pilot is short of, so a pod is worth a detour when it matters. */

import { charge } from './pilot-systems.js';

export const SALVAGE = {
  plate: { name: 'Plating', text: 'Hull patched', color: [0.45, 1, 0.6], need: p => 1 - p.hull / p.maxHull, take: p => { p.hull = Math.min(p.maxHull, p.hull + p.maxHull * 0.22); } },
  cell: {
    name: 'Shield cell', text: 'Shields refilled', color: [0.4, 0.75, 1], need: p => 0.6 * (1 - p.shield / p.maxShield),
    take: p => { p.quad.fill(p.maxShield / 4); p.shield = p.maxShield; p.sinceHit = 99; },
  },
  rounds: {
    name: 'Ordnance', text: 'Secondaries rearmed', color: [1, 0.62, 0.3], need: p => 0.8 * (1 - p.banks.reduce((n, b) => n + b.count, 0) / p.banks.reduce((n, b) => n + b.max, 0)),
    take: p => { for (const b of p.banks) b.count = Math.min(b.max, b.count + Math.max(1, Math.round(b.max / 3))); p.flares.count = Math.min(p.flares.max, p.flares.count + 1); },
  },
  oil: { name: 'Lamp oil', text: 'Lantern fed', color: [1, 0.85, 0.45], need: p => (p.lantern.left > 0 ? 0 : 0.5), take: (p, world) => charge(world, 40) },
};
export const LIFE = 24;
const PULL = 280, REACH = 24;

export function dropSalvage(world, pos, vel) {
  const p = world.player, kinds = Object.keys(SALVAGE);
  const weights = kinds.map(k => 0.12 + SALVAGE[k].need(p));
  let at = world.rng.next() * weights.reduce((a, b) => a + b, 0), i = 0;
  while (i < kinds.length - 1 && (at -= weights[i]) > 0) i++;
  world.salvage.push({ id: world.nextId++, kind: kinds[i], pos: [...pos], vel: vel.map(v => v * 0.25), age: 0 });
}

export function stepSalvage(world, dt) {
  const list = world.salvage, p = world.player;
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    s.age += dt;
    if (s.age > LIFE) { list.splice(i, 1); continue; }
    const drag = Math.exp(-dt * 0.8);
    for (let k = 0; k < 3; k++) s.vel[k] *= drag;
    if (p.alive) {
      const x = p.ship.pos[0] - s.pos[0], y = p.ship.pos[1] - s.pos[1], z = p.ship.pos[2] - s.pos[2], d = Math.hypot(x, y, z);
      if (d < REACH + p.radius) {
        list.splice(i, 1);
        SALVAGE[s.kind].take(p, world);
        world.events.push({ type: 'salvage', kind: s.kind, pos: [...s.pos] });
        continue;
      }
      if (d < PULL) {
        // Drawn in faster than the fighter can leave it behind.
        const v = (140 + Math.hypot(...p.ship.vel)) * (1 - 0.5 * d / PULL) / d;
        s.vel[0] = x * v; s.vel[1] = y * v; s.vel[2] = z * v;
      }
    }
    for (let k = 0; k < 3; k++) s.pos[k] += s.vel[k] * dt;
  }
}
