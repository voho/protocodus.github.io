// Drives the car as fast as it will go, through the same wheel and pedals as
// the player. autopilot-table.js holds how hard it can lean on the tyres along
// each stage, which scripts/rally/build-autopilot-table.mjs found by driving.
import { crewInput, paceFor, planPace, planSpacing, racingLine } from './crew.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Metres of road for each entry of the table.
export const pushSpacing = 60;
const digits = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const [leastPush, mostPush] = [0.4, 1.62];
export const pushCount = (route) => Math.ceil(route.length / pushSpacing) + 1;
export const writePush = (push) => Array.from(push, (v) => digits[Math.round((v - leastPush) * 50)]).join('');
export const readPush = (text) => Array.from(text, (c) => leastPush + digits.indexOf(c) / 50);
export const pushKey = (stage, reverse, condition, car) => `${stage.id}.${reverse ? 'reverse' : 'forward'}.${condition.id}.${car.id}`;

export const autopilotLine = (route) => racingLine(route, 1.05);

export function createAutopilot({ car, stage, route, condition, push, line = autopilotLine(route) }) {
  const { corner, brake, top } = paceFor(1, condition, car, stage);
  const pace = planPace(line, { corner, brake: brake * 1.1, top }, Float64Array.from({ length: line.count }, (_, i) => {
    const at = (i * planSpacing) / pushSpacing, k = Math.min(push.length - 2, Math.floor(at));
    return push[k] + (push[k + 1] - push[k]) * (at - k);
  }));
  return (state, input) => {
    crewInput(state, car, line, pace, input, 0.8);
    input.shift = state.manual && state.gear > 0 && !state.shiftTimer ? chooseGear(state, input.throttle) : 0;
  };
}

// With a manual gearbox, change up near the red line and down once the lower
// gear leaves room to pull.
function chooseGear({ gear, speed, wheelRadius, setup }, throttle) {
  const rpm = (n) => (Math.abs(speed) / wheelRadius) * (30 / Math.PI) * setup.gears[n - 1] * setup.final;
  if (gear < setup.gears.length && rpm(gear) > setup.redline * (0.63 + 0.3 * throttle)) return 1;
  return gear > 1 && rpm(gear - 1) < setup.redline * (0.63 + 0.3 * throttle) * 0.89 && rpm(gear) < setup.peak * (0.32 + 0.12 * throttle) ? -1 : 0;
}
