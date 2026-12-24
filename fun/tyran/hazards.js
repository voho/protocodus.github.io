import { environmentIndex } from './campaign.js';
import { encounterSeed } from './encounters.js';

/* The battlefield strikes back in the later environments: marked circles that
 * lightning, magma or a rift hits a moment later. They hurt every hull inside,
 * hostile ones too, so a pilot can lure a formation under them. */
export const STRIKE_WARNING = 1.5;
export const STRIKE_RADIUS = 88;
const STRIKES = Object.freeze({
  3: { kind: 'lightning', name: 'Lightning storm' }, 5: { kind: 'eruption', name: 'Gas eruptions' },
  6: { kind: 'eruption', name: 'Magma eruptions' }, 7: { kind: 'lightning', name: 'Grid discharge' },
  8: { kind: 'rift', name: 'Spore rifts' }, 9: { kind: 'rift', name: 'Void rifts' },
});
const INTERVAL = 9, SPACING = STRIKE_RADIUS * 2.4;

/** The sector's own hazard; a storm contract brings lightning where there is none. */
export const strikesFor = (level, contract) => STRIKES[environmentIndex(level)] || (contract === 'storm' ? STRIKES[3] : null);

/** Advance the strike clock; returns the circles of a new volley, or null. */
export function scheduleStrikes(s, dt, pilot) {
  const strike = strikesFor(s.level, s.contract);
  // Only authored waves: rests, guardians, challenges and heavy scripted actors stay clear.
  if (!strike || !pilot || s.bossSpawned || !s.director || s.director.hold || s.director.state !== 'wave' || ['captor', 'midboss'].includes(s.director.kind)) return null;
  s.strikeClock = (s.strikeClock ?? 5) - dt;
  if (s.strikeClock > 0) return null;
  s.strikeClock = s.contract === 'storm' ? INTERVAL / 2 : INTERVAL;
  const volley = s.strikeCount = (s.strikeCount || 0) + 1, seed = encounterSeed(s.level, s.salt, 1000 + volley);
  // One circle under the pilot, the others beside it with room to pass between.
  const turn = (seed % 628) / 100, circles = [{ x: pilot.x, y: pilot.y }];
  for (let i = 0; i < 2; i++) {
    const angle = turn + i * (1.8 + (seed >>> 16) % 90 / 100), reach = SPACING * (1 + (seed >>> 8 * i) % 80 / 100);
    circles.push({ x: Math.max(60, Math.min(s.width - 60, pilot.x + Math.cos(angle) * reach)), y: Math.max(140, Math.min(s.height - 60, pilot.y + Math.sin(angle) * reach)) });
  }
  return circles.map((circle, i) => ({ ...circle, kind: strike.kind, time: STRIKE_WARNING + i * .22 }));
}

/* A gale leans on everything in the air for a while. Each environment has one
 * prevailing direction, so the drifting weather always shows where it pushes. */
export const GALE_TIME = 18;
const PREVAILING = [-1, -1, 1, -1, 0, 1, 0, -1, 0, 0];
/** Signed wind from -1 to 1; it builds and dies away over three seconds. */
export const windAt = s => s.gale > 0 ? PREVAILING[environmentIndex(s.level)] * Math.min(1, s.gale / 3, (GALE_TIME - s.gale) / 3) : 0;
