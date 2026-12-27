import assert from 'node:assert/strict';
import { createGovernor, qualitySteps } from '../quality.js';

const target = 1 / 60;
// Drives the governor on a display of `hz` whose graphics card needs `cost(step)`
// seconds for a frame, and counts the frames that missed 60 fps.
function drive({ cost, dpr = 2, hz = 60, timed = false, seconds = 180 }) {
  const steps = qualitySteps(Math.min(dpr, 1.5)), governor = createGovernor(steps);
  const start = steps[governor.level];
  let late = 0, frames = 0, best = governor.level;
  for (let t = 0; t < seconds; frames++) {
    const work = cost(steps[governor.level], t);
    const dt = Math.max(1, Math.ceil(work * hz - 1e-6)) / hz;
    if (dt > target * 1.15) late++;
    governor.sample(dt, target, timed ? work : 0);
    best = Math.min(best, governor.level);
    t += dt;
  }
  return { steps, start, end: steps[governor.level], best: steps[best], late: late / frames };
}
const pixels = (step) => step.drawn ** 2 * (1 + 0.5 * (step.reach - 1)) / (1 + step.detail);

for (const dpr of [1, 1.25, 2]) {
  const steps = qualitySteps(Math.min(dpr, 1.5));
  assert.equal(new Set(steps.map((step) => JSON.stringify(step))).size, steps.length, 'every step changes the picture');
  steps.forEach((step, i) => assert.ok(!i || pixels(step) < pixels(steps[i - 1]), 'every step down is cheaper'));
}
for (const hz of [60, 120, 144]) for (const timed of [false, true]) {
  const fast = drive({ cost: () => 0.004, hz, timed });
  assert.equal(fast.start.reach, 1, 'a stage opens without extra reach');
  assert.equal(fast.end, fast.steps[0], 'spare capacity goes into the best picture');
  const slow = drive({ cost: (step) => 0.03 * pixels(step) / 1.44, hz, timed });
  assert.ok(0.03 * pixels(slow.end) / 1.44 < target * 1.15, 'a slow card steps down until it holds 60 fps');
  assert.ok(slow.late < 0.05, 'and rarely misses it afterwards');
}
// Just fast enough for the opening step: a card that can be timed is never asked for more.
const full = (step) => 0.015 * pixels(step) / 1.44;
assert.equal(drive({ cost: full, timed: true }).late, 0);
assert.ok(drive({ cost: full }).late < 0.05, 'without a timer the trials become rare');
// A heavy landscape costs detail, and an open one brings it back.
const forest = drive({ cost: (step, t) => (t > 60 && t < 90 ? 0.03 : 0.006) * pixels(step) / 1.44, timed: true });
assert.equal(forest.end, forest.steps[0]);
console.log('Rally picture quality follows the frame rate at 60, 120 and 144 Hz.');
