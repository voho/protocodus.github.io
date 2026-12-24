/* One-time tips for a first flight. Each waits for the moment it helps, and a
 * pilot who already uses a control never sees the tip for it. */
import { isDormant } from './waves.js';

const near = (s, p, range) => s.bullets.some(b => b.team < 0 && b.life > 0 && Math.hypot(b.x - p.x, b.y - p.y) < range);
export const HINTS = Object.freeze([
  { id: 'fire', used: c => c.fire, when: s => s.time > 2.5,
    keys: 'Hold Space to fire', touch: 'Hold the right button to fire', text: 'Primary fire is unlimited.' },
  { id: 'dash', used: c => c.dash, when: (s, p) => near(s, p, 190),
    keys: 'Shift dashes through fire', touch: 'Tap Dash to slip through fire', text: 'Rounds you pass through charge Overdrive.' },
  { id: 'secondary', used: c => c.secondary, when: s => s.time > 12 && s.enemies.filter(e => !e.dead && !isDormant(e) && e.y > 0).length >= 4,
    keys: 'Hold Q for the secondary gun', touch: 'Hold Plasma for the secondary gun', text: 'It hits hard and drains the energy bar.' },
  { id: 'bomb', used: c => c.bomb, when: (s, p) => p.bombs > 0 && (p.shield < p.maxShield * .3 || s.hostileCount > 24),
    keys: 'E detonates a nova', touch: 'Tap Nova to clear the screen', text: 'It wipes out hostile rounds and hits every ship.' },
]);

/** The next tip worth showing, or null. Records controls the pilot already found. */
export function nextHint(s, controls, seen) {
  const pilot = s.players[0];
  if (!pilot?.alive || s.bossSpawned || s.challenge) return null;
  for (const hint of HINTS) if (hint.used(controls)) seen.add(hint.id);
  return HINTS.find(hint => !seen.has(hint.id) && hint.when(s, pilot)) || null;
}
