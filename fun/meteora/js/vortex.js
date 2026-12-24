/* Meteora — the Undertow: a fold anchor's heart, turned into a warhead.

   Where it goes off it folds space in on itself for a few seconds: every
   fighter, loose rock, missile and pod nearby is dragged toward the middle and
   held there, either side's, and then it lets go all at once. */

import { blast } from './weapons.js';

export const VORTEX = { life: 2.8, reach: 480, pull: 210, swirl: 70, drag: 1.1 };

/* One opens for every Undertow warhead that went off since event `from`. */
export function openVortices(world, from) {
  for (let i = from, n = world.events.length; i < n; i++) {
    const e = world.events[i];
    if (e.weapon !== 'undertow' || (e.type !== 'missileExplode' && e.type !== 'missileExpire')) continue;
    world.vortices.push({ pos: [...e.pos], left: VORTEX.life, warhead: e.warhead });
    world.events.push({ type: 'vortexOpen', pos: [...e.pos] });
  }
}

export function stepVortices(world, dt) {
  for (let i = world.vortices.length - 1; i >= 0; i--) {
    const v = world.vortices[i];
    v.left -= dt;
    const drag = (pos, vel, weight = 1) => {
      const x = v.pos[0] - pos[0], y = v.pos[1] - pos[1], z = v.pos[2] - pos[2], d = Math.hypot(x, y, z);
      if (d > VORTEX.reach || d < 1) return;
      const k = weight * dt * Math.sqrt(1 - d / VORTEX.reach), a = VORTEX.pull * k * Math.min(1, d / 40) / d, s = VORTEX.swirl * k / d;
      const slow = Math.exp(-VORTEX.drag * k);
      vel[0] = vel[0] * slow + x * a + z * s; vel[1] = vel[1] * slow + y * a; vel[2] = vel[2] * slow + z * a - x * s;
    };
    for (const e of world.smalls) if (e.alive && !e.folding) drag(e.ship.pos, e.ship.vel, e === world.player ? 0.6 : 1);
    for (const r of world.field.dynamic) drag(r.pos, r.vel);
    for (const m of world.weapons.missiles) drag(m.pos, m.vel);
    for (const s of world.salvage) drag(s.pos, s.vel);
    if (v.left > 0) continue;
    world.vortices.splice(i, 1);
    world.events.push({ type: 'vortexCollapse', pos: v.pos });
    blast(world.scratch.weaponsCtx, { team: 0, ownerId: world.player.id }, v.warhead, v.pos, null);
  }
}
