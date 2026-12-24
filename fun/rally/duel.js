// A challenge: one run packed into the end of a link, so that whoever opens it
// races against the ghost. No server is involved.
import { createGhost, TRACE } from './ghost.js';

const interval = 0.3;
// What the ghost needs to be drawn, and how finely it is saved. The driver
// behind it cannot see the rest.
const channels = { x: 0.05, supportY: 0.05, z: 0.05, heading: 0.004, distance: 0.1 };
const names = Object.keys(channels);
const longest = 3600 / interval;

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function writeDuel({ stage, reverse, condition, car, time, trace }) {
  const ghost = createGhost({ trace, time }), rows = Math.ceil(time / interval) + 1;
  // Cars change direction slowly, so what is left after predicting each value
  // from the two before it is small. The large and small halves pack best apart.
  const bytes = new Uint8Array(rows * names.length * 3);
  const last = names.map(() => [0, 0]);
  for (let row = 0; row < rows; row++) {
    const pose = ghost.at((row * time) / (rows - 1));
    names.forEach((name, k) => {
      const value = Math.round(pose[name] / channels[name]), [a, b] = last[k];
      const rest = value - 2 * b + a, at = k * rows + row, folded = rest < 0 ? -2 * rest - 1 : 2 * rest;
      last[k] = [b, value];
      for (let part = 0; part < 3; part++) bytes[part * rows * names.length + at] = (folded >> (8 * part)) & 255;
    });
  }
  const packed = await through(bytes, new CompressionStream('deflate-raw'));
  const text = btoa(String.fromCharCode(...packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return [stage, reverse ? 'r' : 'f', condition, car, Math.round(time * 100), text].join('.');
}

// Throws if the text is not a run. The names in it are for the caller to check.
export async function readDuel(text) {
  const [stage, direction, condition, car, hundredths, packed] = text.split('.');
  const time = Number(hundredths) / 100;
  if (!(time > 1)) throw new Error('No time');
  const bytes = await through(Uint8Array.from(atob(packed.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'));
  const rows = bytes.length / names.length / 3;
  if (!Number.isInteger(rows) || rows < 3 || rows > longest) throw new Error('Damaged run');
  const trace = new Float32Array(rows * TRACE.length);
  names.forEach((name, k) => {
    let a = 0, b = 0;
    for (let row = 0; row < rows; row++) {
      let folded = 0;
      for (let part = 0; part < 3; part++) folded |= bytes[part * rows * names.length + k * rows + row] << (8 * part);
      const value = (folded & 1 ? -(folded + 1) / 2 : folded / 2) + 2 * b - a;
      [a, b] = [b, value];
      trace[row * TRACE.length + TRACE.indexOf(name)] = value * channels[name];
    }
  });
  return { stage, reverse: direction === 'r', condition, car, time, trace };
}
