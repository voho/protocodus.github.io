import { applyRole } from './roles.js';
import { combatTier, cycleScale } from './campaign.js';

/* A friendly transport crosses the arena. Raiders ignore the pilot and ram it;
 * what is left of its hull when it leaves decides the pay. */
export const ESCORT_HULL = 100, ESCORT_STAY = 21, RAID_DAMAGE = 17;

export function startEscort(s, size, mirror, wave) {
  const x = s.width * (.5 + mirror * .16), y = s.height + 90;
  s.escort = { x, y, px: x, py: y, originX: x, hp: ESCORT_HULL, age: 0, raiders: 12 + size * 4, clock: 3, wave };
}

export function updateEscort(s, dt, spawn) {
  const ship = s.escort;
  if (!ship) return;
  ship.age += dt; ship.px = ship.x; ship.py = ship.y;
  if (ship.age < ESCORT_STAY) ship.y += (s.height * .6 - ship.y) * Math.min(1, dt * .9);
  else ship.y -= Math.min(420, 40 + (ship.age - ESCORT_STAY) * 190) * dt;
  ship.x = ship.originX + Math.sin(ship.age * .35) * 70;
  ship.clock -= dt;
  if (ship.raiders > 0 && ship.clock <= 0 && ship.age < ESCORT_STAY - 3 && !s.bossSpawned) {
    ship.clock = 2.4;
    for (const side of [-1, 1]) {
      ship.raiders--;
      const raider = applyRole(spawn(s, 0, s.width * (.5 + side * (.2 + ship.raiders * .037 % .3)), -40), 'raider');
      raider.wave = ship.wave;
    }
  }
  for (const raider of s.enemies) {
    if (raider.role !== 'raider' || raider.dead || Math.hypot(raider.x - ship.x, raider.y - ship.y) > 46) continue;
    raider.dead = true; ship.hp -= RAID_DAMAGE;
    s.events.push({ type: 'blast', x: raider.x, y: raider.y, size: 30, color: '#ff9a4b' });
  }
  if (ship.hp <= 0) {
    s.escort = null;
    s.events.push({ type: 'explosion', x: ship.x, y: ship.y, size: 62, secondary: true }, { type: 'escort-lost' });
  } else if (ship.y < -110) {
    s.escort = null;
    const credits = Math.round((160 + ship.hp * 3.4) * cycleScale(s.level, .3)), score = Math.round(ship.hp * 40 * (1 + combatTier(s.level) * .15));
    s.credits += credits; s.score += score;
    s.events.push({ type: 'escort-saved', hull: Math.round(ship.hp), credits, score });
  }
}

/** Raiders steer for the transport; without one they fly on and leave. */
export function steerRaider(s, raider, dt) {
  const ship = s.escort, speed = 190 + combatTier(s.level) * 7;
  if (!ship) { raider.ai = 'leave'; return; }
  const reach = Math.max(1, Math.hypot(ship.x - raider.x, ship.y - raider.y)), turn = Math.min(1, dt * 2.4);
  raider.vx += ((ship.x - raider.x) / reach * speed - raider.vx) * turn; raider.vy += ((ship.y - raider.y) / reach * speed - raider.vy) * turn;
  raider.x += raider.vx * dt; raider.y += raider.vy * dt;
}
