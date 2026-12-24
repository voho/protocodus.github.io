import { applyRole } from './roles.js';

/* Pairs of linked ships fly down the arena with a beam strung between them.
 * The beam pulses: slip past an end, cross while it is dark, or break a ship. */
export const TRIPWIRE_PAIRS = 3, WIRE_CYCLE = 3.4, WIRE_WARNING = 1.5, WIRE_LIVE = 2.1;
const SPEED = 118, SPACING = 235;
// Where the two ships of each pair fly, as shares of the arena width.
const POSTS = [[.05, .55], [.45, .95], [.24, .76]];

export function startTripwires(s, spawn, mirror, wave) {
  for (let pair = 0; pair < TRIPWIRE_PAIRS; pair++) for (const side of [0, 1]) {
    const share = POSTS[pair][side], x = s.width * (mirror > 0 ? share : 1 - share);
    const ship = applyRole(spawn(s, 3, x, -60 - pair * SPACING), 'link', { mount: pair * 2 + side });
    ship.wave = wave; ship.ai = 'drift';
  }
}
export function steerLink(ship, dt) {
  // The last pair swings from side to side together.
  ship.vx = ship.mount >= 4 ? Math.cos(ship.age * 1.1) * 150 : 0; ship.vy = SPEED;
  ship.x += ship.vx * dt; ship.y += ship.vy * dt;
}
/** 0 dark, up to 1 while it charges, 2 while it burns. */
export function wirePhase(ship, before = 0) {
  const at = (ship.age - before + (ship.mount >> 1) * .9) % WIRE_CYCLE;
  return at >= WIRE_CYCLE - WIRE_LIVE ? 2 : at / WIRE_WARNING;
}
/** Calls `each(left, right)` for every pair with both ships alive. */
export function eachWire(enemies, each) {
  for (const ship of enemies) {
    if (ship.role !== 'link' || ship.dead || ship.mount & 1) continue;
    const mate = enemies.find(other => other.role === 'link' && !other.dead && other.mount === ship.mount + 1);
    if (mate) each(ship, mate);
  }
}
export function wireDistance(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t);
}
