import { combatTier, cycleScale } from './campaign.js';

/* A course of light gates drifts down the arena. Every gate flown through feeds
 * the Overdrive meter; the whole course fills it. */
export const GATE_COUNT = 9, GATE_REACH = 58, GATE_SPEED = 235;
const GATE_GAP = 1.15, GATE_CHARGE = 7;

export function startGates(s, seed) {
  s.gates = { list: [], sent: 0, flown: 0, clock: .8, phase: (seed % 628) / 100 };
}

/** `charge` feeds the pilot's Overdrive meter. */
export function updateGates(s, dt, pilot, charge) {
  const course = s.gates;
  if (!course) return;
  course.clock -= dt;
  if (course.sent < GATE_COUNT && course.clock <= 0) {
    const x = s.width * (.5 + .32 * Math.sin(course.phase + course.sent * .85));
    course.list.push({ x, y: -50, py: -50, flown: false }); course.sent++; course.clock = GATE_GAP;
  }
  for (const gate of course.list) {
    gate.py = gate.y; gate.y += GATE_SPEED * dt;
    if (gate.flown || !pilot || Math.abs(pilot.x - gate.x) > GATE_REACH || Math.abs(pilot.y - gate.y) > 26) continue;
    gate.flown = true; course.flown++;
    const score = Math.round(150 * course.flown * (1 + combatTier(s.level) * .15) * cycleScale(s.level, .3));
    s.score += score; charge(GATE_CHARGE);
    s.events.push({ type: 'gate', x: gate.x, y: gate.y, step: course.flown, score });
  }
  course.list = course.list.filter(gate => gate.y < s.height + 60);
  if (course.sent < GATE_COUNT || course.list.length) return;
  s.gates = null;
  const credits = Math.round(course.flown * 32 * cycleScale(s.level, .3)), perfect = course.flown === GATE_COUNT;
  s.credits += credits;
  if (perfect) charge(100);
  s.events.push({ type: 'gates-done', flown: course.flown, credits, perfect });
}
