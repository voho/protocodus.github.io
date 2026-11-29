import assert from 'node:assert/strict';
import { activeFrameSeconds, displayFrameSeconds, measureDisplayCadence } from '../loading.js';
import { runSteps } from '../world/construction.js';

// Deterministic display clock. Task continuations may outrank a queued paint.
let clock = 0,
  interval = 1000 / 30,
  nextId = 0,
  draining = false;
const frames = new Map();
function paint() {
  clock += interval;
  for (const [id, callback] of [...frames]) {
    if (frames.delete(id)) callback(clock);
  }
}
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock } });
globalThis.document = { hidden: false };
globalThis.scheduler = { yield: async () => {} };
globalThis.requestAnimationFrame = (callback) => {
  const id = ++nextId;
  frames.set(id, callback);
  if (!draining) {
    draining = true;
    setImmediate(() => {
      draining = false;
      paint();
    });
  }
  return id;
};
globalThis.cancelAnimationFrame = (id) => frames.delete(id);

for (const hz of [60, 30, 120]) {
  interval = 1000 / hz;
  measureDisplayCadence();
  for (let i = 0; i < 16; i++) paint();
  assert.ok(Math.abs(displayFrameSeconds() - 1 / Math.min(60, hz)) < 0.0001);
  assert.equal(frames.size, 0, 'idle display probe releases its callback');
  assert.equal(activeFrameSeconds(interval / 1000, 0.02), interval / 1000);
  assert.equal(activeFrameSeconds(0.2, 0.1), 0.125, 'the race clock shares the physics catch-up limit');
  assert.equal(activeFrameSeconds(1.7, 0.03), displayFrameSeconds(), 'a browser stall resumes with one driving frame');
  assert.equal(activeFrameSeconds(0.3, 0.31), 0.125, 'a consistently slow renderer can advance several steps');
}
for (const cancel of [false, true]) {
  const controller = new AbortController();
  let closed = false;
  function* construct() {
    try {
      for (let i = 0; i < 90; i++) {
        clock += 1;
        if (cancel && i === 60) controller.abort();
        yield;
      }
      return 'complete';
    } finally {
      closed = true;
    }
  }
  const result = runSteps(construct(), controller.signal);
  if (cancel) await assert.rejects(result, { name: 'AbortError' });
  else assert.equal(await result, 'complete');
  assert.ok(closed);
  assert.equal(frames.size, 0, 'no recurring paint callback after stage preparation ends');
}
console.log(
  'Rally loading passed 30/60/120 Hz pacing and released all frame callbacks after completion and cancellation.',
);
