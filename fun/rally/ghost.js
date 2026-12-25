// Ghost runs. A trace holds one row of these values every tenth of a second:
// position, attitude, steering, speed and distance along the stage.
export const TRACE = ['x', 'supportY', 'z', 'heading', 'pitch', 'roll', 'steer', 'speed', 'distance'];
export const traceStep = 0.1;
export function recordTrace(trace, state) {
  for (const key of TRACE) trace.push(state[key]);
}

const width = TRACE.length;
const X = TRACE.indexOf('x'), Z = TRACE.indexOf('z'), DISTANCE = TRACE.indexOf('distance');
// Units per step in a saved ghost. Sixteen bits then hold every channel, with
// the position counted from the middle of the run. The distance is never
// negative, so it fills the sign bit too and reaches past 9 km.
const RESOLUTION = [0.1, 0.02, 0.1, 0.0005, 0.0005, 0.0005, 0.0005, 0.02, 0.15];

export function encodeTrace(trace) {
  const words = new Int16Array(trace.length + 2);
  const origin = [X, Z].map((k) => {
    let low = Infinity, high = -Infinity;
    for (let i = k; i < trace.length; i += width) {
      low = Math.min(low, trace[i]);
      high = Math.max(high, trace[i]);
    }
    return Math.round((low + high) / 2);
  });
  words.set(origin, trace.length);
  for (let i = 0; i < trace.length; i++) {
    const k = i % width;
    // A run can turn through several circles. Save the heading within one.
    const value = TRACE[k] === 'heading' ? Math.atan2(Math.sin(trace[i]), Math.cos(trace[i]))
      : k === X ? trace[i] - origin[0] : k === Z ? trace[i] - origin[1] : trace[i];
    const steps = Math.round(value / RESOLUTION[k]);
    words[i] = k === DISTANCE ? steps : Math.max(-32768, Math.min(32767, steps));
  }
  const bytes = new Uint8Array(words.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export function decodeTrace(text) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const words = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  if (words.length < width || words.length % width !== 2) throw new Error('Damaged ghost');
  const x = words.at(-2), z = words.at(-1);
  return Float32Array.from(words.subarray(0, -2), (v, i) => {
    const k = i % width;
    return (k === DISTANCE ? v & 0xffff : v) * RESOLUTION[k] + (k === X ? x : k === Z ? z : 0);
  });
}

// `time` sets the finish. A simulated run is stretched a little to meet it.
export function createGhost({ trace, time, carId, label }) {
  const rows = trace.length / width;
  const step = time / (rows - 1);
  const pose = {};
  let cursor = 0;
  return {
    carId,
    label,
    time,
    // Where the ghost was after `elapsed` seconds.
    at(elapsed) {
      const t = Math.max(0, Math.min(rows - 1.0001, elapsed / step));
      const a = Math.floor(t) * width, b = Math.min(rows - 1, Math.floor(t) + 1) * width, f = t - Math.floor(t);
      for (let k = 0; k < width; k++) {
        const from = trace[a + k];
        let change = trace[b + k] - from;
        if (TRACE[k] === 'heading') change = Math.atan2(Math.sin(change), Math.cos(change));
        pose[TRACE[k]] = from + change * f;
      }
      // A recovery moves the car at once: do not slide it through the scenery.
      if ((trace[b + X] - trace[a + X]) ** 2 + (trace[b + Z] - trace[a + Z]) ** 2 > (80 * step) ** 2)
        for (let k = 0; k < width; k++) pose[TRACE[k]] = trace[(f < 0.5 ? a : b) + k];
      pose.finished = elapsed >= time;
      return pose;
    },
    // When the ghost first reached this distance along the stage.
    timeAt(distance) {
      const passed = (row) => trace[row * width + DISTANCE] >= distance;
      while (cursor > 0 && passed(cursor - 1)) cursor--;
      while (cursor < rows - 1 && !passed(cursor)) cursor++;
      if (!cursor) return 0;
      if (!passed(cursor)) return time;
      const before = trace[(cursor - 1) * width + DISTANCE], after = trace[cursor * width + DISTANCE];
      return Math.min(time, (cursor - 1 + (distance - before) / Math.max(0.001, after - before)) * step);
    },
  };
}
