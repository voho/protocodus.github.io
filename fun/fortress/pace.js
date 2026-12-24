// A screen too large for its graphics chip gives up some sharpness before it
// gives up smoothness. Every couple of seconds of slow frames lowers the
// resolution one step. If a step does not help, something else sets the pace
// (a battery saver holding 30 frames, a busy processor), so it is undone and
// the picture stays sharp from then on.
const WINDOW = 90, PATIENCE = 2, SLOW = 1 / 40, FLOOR = 0.5;

export function createPace() {
  let sharpness = 1, frames = 0, seconds = 0, before = 0, settled = false;
  return {
    get sharpness() { return sharpness; },
    // Takes the seconds since the last frame. Half a second and more is a pause.
    measure(dt) {
      if (settled || dt <= 0 || dt > 0.5) return;
      seconds += dt;
      if (++frames < WINDOW && seconds < PATIENCE) return;
      const average = seconds / frames;
      frames = seconds = 0;
      if (before && average > before * 0.92) {
        sharpness = Math.min(1, sharpness / 0.8);
        settled = true;
      } else if (average > SLOW && sharpness * 0.8 >= FLOOR) {
        sharpness *= 0.8;
        before = average;
      } else before = 0;
    },
  };
}
