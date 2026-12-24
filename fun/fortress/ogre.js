// The ogre: a boss who stands between the crews and the fort. He is no Matter
// body, because nothing in the field could knock him over. He trudges toward a
// catapult, hurls boulders at it, and wears down blow by blow.
import Matter from './vendor/matter.min.js';

const { Body } = Matter;
const REACH = 27, HEART = 30, SPEED = 9, WINDUP = 1.4;
// Blows of each stone. Bombs and fire hurt by how close they burst.
const blows = { 'small-stone': 1, stone: 1, 'big-stone': 2, 'scatter-shot': 2 };

export function createOgre(sim) {
  const keep = sim.level.sections[0];
  const side = sim.seed & 1 ? 'left' : 'right', dir = side === 'left' ? -1 : 1;
  const x = side === 'left' ? keep.left - 78 : keep.right + 78;
  const full = sim.difficulty === 'large' ? 8 : 6;
  const ogre = { x, y: sim.terrainHeight(x), dir, side, full, health: full, hitAt: -9, threwAt: -9, frozenUntil: 0, nextThrow: 4.5, stride: 0,
    goal: (x + sim.level.catapults[side].x) / 2 };
  const heart = () => ({ x: ogre.x, y: ogre.y - HEART });
  let safeUntil = 0;

  function hurt(blow, cooldown = 0) {
    if (ogre.health <= 0 || sim.time < safeUntil) return;
    ogre.health -= sim.time < ogre.frozenUntil ? blow * 2 : blow;
    ogre.hitAt = sim.time;
    safeUntil = sim.time + cooldown;
    // A blow in the middle of a throw costs him the boulder.
    if (ogre.windupAt !== undefined) {
      ogre.windupAt = undefined;
      ogre.nextThrow = sim.time + 3;
    }
    if (ogre.health > 0) sim.events.push({ type: 'ogre-hurt', ...heart(), strength: 0.8 });
    else sim.fell({ type: 'faint', ...heart(), material: 'orc', strength: 1, id: 1, role: 'ogre', frozen: sim.time < ogre.frozenUntil,
      vx: ogre.dir * -90, vy: 0, angle: 0, gunAngle: ogre.dir < 0 ? Math.PI : 0 });
  }

  function meetShots() {
    const { x, y } = heart();
    for (const shot of sim.projectiles) {
      const { position: p, speed } = shot.body;
      if (shot.metOgre || speed < 1.5 || Math.hypot(p.x - x, (p.y - y) * 0.85) > shot.radius + REACH) continue;
      shot.metOgre = true;
      if (!sim.remoteBombs.has(shot) && (shot.blast || shot.flameRadius || shot.frostRadius)) {
        sim.explode(shot);
        continue;
      }
      const v = Body.getVelocity(shot.body);
      Body.setVelocity(shot.body, { x: v.x * -0.35, y: -Math.abs(v.y) * 0.3 - 1.5 });
      shot.flightPath = null;
      if (blows[shot.material]) hurt(blows[shot.material]);
    }
  }

  // Half a tower coming down on his head counts too.
  function meetRubble() {
    const { x, y } = heart();
    for (const e of sim.bodies)
      if ((e.kind === 'block' || e.kind === 'fragment') && e.body.speed > 3 && e.body.mass > 0.5 && Math.hypot(e.x - x, e.y - y) < REACH + 6) {
        hurt(1, 0.6);
        return;
      }
  }

  return Object.assign(ogre, {
    blast(origin, radius) {
      const { x, y } = heart(), near = Math.max(0, Math.hypot(origin.x - x, origin.y - y) - REACH) / radius;
      if (near < 0.75) hurt(1 + (near < 0.35) + (radius > 130));
    },
    freeze(origin, radius, until) {
      const { x, y } = heart();
      if (Math.hypot(origin.x - x, origin.y - y) < radius + REACH) Object.assign(ogre, { frozenAt: sim.time, frozenUntil: until, windupAt: undefined });
    },
    update(dt) {
      if (ogre.health <= 0) return;
      meetShots();
      if (sim.ticks % 6 === 0) meetRubble();
      if (sim.time < ogre.frozenUntil || ogre.health <= 0) return;
      if (ogre.windupAt !== undefined) {
        if (sim.time < ogre.windupAt + WINDUP) return;
        ogre.windupAt = undefined;
        ogre.threwAt = sim.time;
        ogre.nextThrow = sim.time + 9;
        sim.garrison.lob({ x: ogre.x, y: ogre.y - 74 }, ogre.targetSide, true);
        sim.events.push({ type: 'ogre-throw', ...heart(), strength: 0.8 });
      } else if (sim.time >= ogre.nextThrow) {
        ogre.targetSide = sim.engines[side].hull > 0 ? side : side === 'left' ? 'right' : 'left';
        ogre.windupAt = sim.time;
        sim.events.push({ type: 'ogre-roar', ...heart(), strength: 1 });
      } else if ((ogre.goal - ogre.x) * dir > 0 && sim.time > ogre.threwAt + 0.6) {
        ogre.x += dir * SPEED * dt;
        ogre.stride += dt;
      }
      ogre.y = sim.terrainHeight(ogre.x);
    },
  });
}
