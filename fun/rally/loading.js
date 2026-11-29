// Resume after the browser has had a chance to present the current loading UI.
export function nextPaint(signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    let timer;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, 0);
    });
    function cancel() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

// Browsers can pace every animation at 30 Hz in power-saving mode. Measure a
// short run of callbacks while the menu or loading screen owns the display.
let cadence = 1 / 60;
let sampling = false;
let measured = false;
export function measureDisplayCadence(onlyIfUnknown = false) {
  if (sampling || document.hidden || (onlyIfUnknown && measured)) return;
  sampling = true;
  let last,
    attempts = 0;
  const intervals = [];
  function sample(now) {
    const ms = now - last;
    last = now;
    if (ms >= 3 && ms < 45) intervals.push(ms);
    if (!document.hidden && ++attempts < 28 && intervals.length < 12) {
      requestAnimationFrame(sample);
      return;
    }
    sampling = false;
    if (intervals.length < 8) return;
    intervals.sort((a, b) => a - b);
    // A busy menu may miss a few refreshes. Use a repeated short interval.
    const low = intervals[2];
    if (intervals.filter((value) => Math.abs(value - low) < 1.8).length >= 6) {
      cadence = Math.min(1 / 30, Math.max(1 / 60, low / 1000));
      measured = true;
    }
  }
  requestAnimationFrame(sample);
}

export const displayFrameSeconds = () => cadence;

// After a browser interruption the previous picture has stayed on screen and
// the driver has had no chance to correct the car. Resume with one visible
// step; for ordinary frames use the same time in the stopwatch and physics.
export const activeFrameSeconds = (gap, previousGap) =>
  gap > 0.25 && gap > previousGap * 2 ? cadence : Math.max(0, Math.min(0.125, gap));
