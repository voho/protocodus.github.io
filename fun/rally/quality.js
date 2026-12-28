// Each step down gives up the least visible quality first: the extra reach that
// only a fast graphics card can draw, resolution on dense displays, then
// vegetation and shadow detail, then post-processing.
// `scale` is the size of the picture and `drawn` that of the scene behind it.
// The frames before fill in what a smaller scene leaves out. `reach` above 1
// brings finer shadow maps. The step's place on the ladder also sets how far
// trees, crops, grass and ground keep their detail (world/sight.js).
export const qualitySteps = (fullScale) =>
  [
    [0, 1.5, 1.5, 1.5],
    [0, 1.5, 1.35, 1.5],
    [0, 1.5, 1.2, 1.25],
    [0, 1.5, 1.2, 1],
    [0, 1.5, 1, 1],
    [0, 1.25, 0.84, 1],
    [1, 1.25, 0.75, 1],
    [1, 1, 0.6, 1],
    [2, 0.58, 0.58, 1],
  ]
    .map(([detail, size, drawn, reach]) => ({ detail, scale: Math.min(fullScale, size), drawn: Math.min(fullScale, drawn), reach }))
    .filter((step, i, steps) => {
      const above = steps[i - 1];
      return !above || step.detail !== above.detail || step.drawn !== above.drawn || step.reach !== above.reach;
    });

// Moves along the steps to hold the frame time. Begins on the best one without extra reach.
export function createGovernor(steps) {
  let level = steps.findIndex((step) => step.reach === 1);
  let frameTime = 1 / 60,
    overBudget = 0,
    steady = 0,
    sinceRaise = Infinity,
    patience = 8;
  return {
    get level() { return level; },
    get frameTime() { return frameTime; },
    // `target` is the frame time to hold and `gpuTime` what the graphics card
    // needs for one, or 0 where the browser does not tell.
    sample(dt, target, gpuTime = 0) {
      // An averaged frame time notices a steady 45 fps; a brief hitch decays
      // before the half second is up.
      frameTime += (Math.min(dt, 0.1) - frameTime) * 0.08;
      overBudget = frameTime > target * 1.15 ? overBudget + dt : 0;
      steady += dt;
      sinceRaise += dt;
      let next = level;
      if (overBudget > 0.5 && level < steps.length - 1) {
        next = level + 1;
        // The display hides spare capacity, so raising is a trial. Wait longer
        // after each trial that fails.
        if (sinceRaise < 5) patience = Math.min(120, patience * 2);
      } else if (frameTime < target * 1.06 && gpuTime < target * 0.7 && steady > patience && level > 0) {
        next = level - 1;
        sinceRaise = 0;
      }
      if (next === level) return false;
      level = next;
      frameTime = target;
      overBudget = steady = 0;
      return true;
    },
  };
}
