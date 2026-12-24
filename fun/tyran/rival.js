import { campaignCycle, combatTier, cycleScale, environmentIndex } from './campaign.js';

/* One named pilot per circuit hunts the player through three sectors. It breaks
 * off from the first two meetings and has to be shot down in the third. The
 * meeting follows from the sector, so the campaign save needs no field for it. */
export const RIVAL_WORLDS = Object.freeze([2, 5, 8]);
export const RIVAL_NAMES = Object.freeze(['Mara Voss', 'Old Corvin', 'The Undertaker', 'Ilse Kade', 'Dry Lightning', 'Tamsin Roe', 'Half Moon', 'Ansel Wrack']);
export const RIVAL_BREAK = .3, RIVAL_HOLD = 28;
export const rivalMeeting = level => RIVAL_WORLDS.indexOf(environmentIndex(level));
export const rivalName = (level, salt) => ((salt >>> 3) + campaignCycle(level)) % RIVAL_NAMES.length;
/** It gets away twice, so nothing may finish it before the last meeting. */
export const rivalEscapes = enemy => enemy.role === 'rival' && enemy.mount < 2;

function breakOff(s, e, beaten) {
  e.ai = 'retreat'; e.noFire = true;
  s.events.push({ type: 'rival-flees', x: e.x, y: e.y, aceName: e.aceName, beaten });
  if (!beaten) return;
  s.score += Math.round(2500 * cycleScale(s.level, .3));
  s.pickups.push({ x: e.x - 24, y: e.y, age: 0, kind: 'power', value: 0 }, { x: e.x + 24, y: e.y, age: 0, kind: 'credit', value: Math.round(220 * cycleScale(s.level, .3)) });
}

export function steerRival(s, e, dt, pilot) {
  e.hold -= dt; e.dropTimer -= dt;
  const beaten = rivalEscapes(e) && e.hp <= e.maxHp * RIVAL_BREAK;
  if (beaten || e.hold <= 0) { breakOff(s, e, beaten); return; }
  const lane = pilot ? (pilot.x - s.width / 2) * .55 : 0, reach = s.width / 2 - 70;
  const x = s.width / 2 + Math.max(-reach, Math.min(reach, lane + Math.sin(e.age * .8) * s.width * .2)), y = 210 + Math.sin(e.age * 1.3) * 46, turn = Math.min(1, dt * 4);
  e.vx += ((x - e.x) * 2.2 - e.vx) * turn; e.vy += ((y - e.y) * 2.2 - e.vy) * turn;
  if (e.dropTimer <= 0) {
    // Like the player, it dashes out of a line of fire and then has to wait.
    const threat = s.bullets.find(b => b.team >= 0 && b.life > 0 && b.vy < 0 && b.y > e.y && b.y < e.y + 230 && Math.abs(b.x - e.x) < e.radius + 16);
    if (threat) {
      const side = e.x < 160 ? 1 : e.x > s.width - 160 ? -1 : threat.x > e.x ? -1 : 1;
      e.vx = side * 900; e.dropTimer = 2.8 - e.mount * .45;
      s.events.push({ type: 'rival-dash', x: e.x, y: e.y });
    }
  }
  e.x += e.vx * dt; e.y += e.vy * dt;
}

/** Fire patterns, one more at each meeting. `shoot(angle, speed, radius, options)` launches a round. */
export function rivalVolley(s, e, aimed, speed, shoot) {
  e.volley = ((e.volley || 0) + 1) % (2 + e.mount);
  if (e.volley === 1) for (const side of [-1, 1]) for (const lead of [0, 1]) shoot(aimed + side * .05, speed * (1.35 - lead * .2), 5);
  else if (e.volley === 0) for (let i = -2; i <= 2; i++) shoot(aimed + i * .2, speed, 5);
  else if (e.volley === 2) for (const side of [-1, 1]) shoot(aimed + side * .9, speed * .8, 6, { homing: .8 });
  else for (let i = 0; i < 12; i++) shoot(aimed + (i + .5) * Math.PI / 6, speed * .8, 5);
  e.fire = 1.05 - combatTier(s.level) * .02;
}
