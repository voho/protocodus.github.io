import { displayFrameSeconds } from '../loading.js';

// Geometry generation is deterministic. Synchronous tools drain the same
// iterators that the browser advances within its short main-thread budget.
export function finishSteps(steps) {
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

function nextPaint(signal) {
  // rAF stops in background tabs. A bounded fallback also lets an interrupted
  // hidden load settle and release its scene without waiting to be foregrounded.
  return new Promise((resolve) => {
    const finish = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const frame = requestAnimationFrame(finish);
    const timer = setTimeout(finish, 48);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

function nextTask() {
  if (globalThis.scheduler?.yield) return globalThis.scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function runSteps(steps, signal, report) {
  let previous = -1,
    label = '',
    paint = performance.now();
  let frame;
  function observedPaint() {
    paint = performance.now();
    frame = requestAnimationFrame(observedPaint);
  }
  frame = requestAnimationFrame(observedPaint);
  try {
    // Keep the first geometry slice separate from scene and loading UI setup.
    await nextTask();
    while (true) {
      signal?.throwIfAborted();
      const deadline = performance.now() + 6;
      do {
        const result = steps.next();
        if (result.done) return result.value;
        if (result.value) {
          const [fraction, text] = result.value;
          if (text !== label || fraction - previous >= 0.01) {
            report?.(fraction, text);
            previous = fraction;
            label = text;
          }
        }
      } while (performance.now() < deadline);
      // Cooperative tasks may run between refreshes. Explicitly wait only
      // if the browser has gone more than one and a quarter frames without
      // painting; slower displays can use the remaining time for setup.
      const overdueMs = 1.25 * displayFrameSeconds() * 1000;
      if (performance.now() - paint > overdueMs && !document.hidden) {
        await nextPaint(signal);
        paint = performance.now();
      }
      await nextTask();
    }
  } finally {
    cancelAnimationFrame(frame);
    steps.return();
  }
}

export function* phase(steps, start, end, label) {
  yield [start, label];
  let result = steps.next();
  while (!result.done) {
    yield typeof result.value === 'number'
      ? [start + Math.max(0, Math.min(1, result.value)) * (end - start), label]
      : undefined;
    result = steps.next();
  }
  return result.value;
}

// Stop waiting for slow or failed images immediately on cancellation. The
// loading manager can finish in the background; late textures are disposed.
export function waitForAssets(ready, signal) {
  if (!signal) return ready;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
