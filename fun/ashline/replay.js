// The match as a time-lapse for the debrief: where every force stood, sampled while the operation runs. It
// lives in memory only and reads the state without changing it. It holds what fog hid from the player, so
// frames are handed out only once the operation has ended, like the debrief's rival figures.
import { entityRole } from './sim.js';
import { environmentFor } from './environments.js';

const STEP = 2, LIMIT = 600;
const PAINT = ['#5ba3e0', '#e0575a'], EDGE = ['#cfe6fa', '#ffd0c8'];

export function createReplay() {
  let game = null, frames = [], step = STEP, next = 0, standing = new Map();
  function sample() {
    const bodies = [], losses = [], now = new Map();
    for (const e of game.entities) {
      if (e.hp <= 0 || e.kind !== 'unit' && e.kind !== 'building') continue;
      const half = e.kind === 'building' ? e.size / 2 : 0, x = Math.floor(e.x + half), y = Math.floor(e.y + half);
      bodies.push(x, y, half * 2, e.team);
      // A construction vehicle that vanishes usually became a nexus.
      if (entityRole(e) !== 'constructor') now.set(e.id, [x, y, half * 2, e.team]);
    }
    for (const [id, body] of standing) if (!now.has(id)) losses.push(...body);
    standing = now;
    frames.push({ time: game.time, bodies: Uint8Array.from(bodies), losses: Uint8Array.from(losses) });
    if (frames.length <= LIMIT) return;
    // A long match thins to every other frame and keeps the losses of the ones it drops.
    step *= 2;
    frames = frames.filter((frame, i) => {
      if (i % 2) return false;
      if (i) frame.losses = Uint8Array.from([...frames[i - 1].losses, ...frame.losses]);
      return true;
    });
  }
  return {
    // Called after every simulation step.
    tick(state) {
      if (state !== game) { game = state; frames = []; step = STEP; next = state.time; standing = new Map(); }
      if (state.time < next && state.status === 'playing') return;
      sample(); next = state.time + step;
    },
    // The finished match as {state, frames}, or null while it is still being fought or was too short.
    of(state) { return state === game && state.status !== 'playing' && frames.length > 9 ? { state, frames } : null; },
  };
}

// The bare battlefield, one pixel a tile.
export function replayGround(state) {
  const canvas = document.createElement('canvas'), { mini } = environmentFor(state);
  canvas.width = state.width; canvas.height = state.height;
  const ctx = canvas.getContext('2d'), image = ctx.createImageData(state.width, state.height);
  const palette = [mini.ground, mini.rock, mini.basalt, mini.rock, mini.tree, mini.crater];
  state.terrain.forEach((kind, i) => { const color = palette[kind] || palette[0]; for (let k = 0; k < 3; k++) image.data[i * 4 + k] = color[k] * .62; image.data[i * 4 + 3] = 255; });
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function drawReplayFrame(ctx, ground, frames, index) {
  const { width, height } = ctx.canvas, s = width / ground.width;
  ctx.imageSmoothingEnabled = false; ctx.drawImage(ground, 0, 0, width, height);
  const { bodies } = frames[index];
  for (const structures of [true, false]) for (let i = 0; i < bodies.length; i += 4) {
    const size = bodies[i + 2], team = bodies[i + 3];
    if (size > 0 !== structures) continue;
    const r = size ? size * s * .5 : Math.max(2.2, s * .5), x = (bodies[i] + (size % 2 ? .5 : 0)) * s, y = (bodies[i + 1] + (size % 2 ? .5 : 0)) * s;
    ctx.fillStyle = PAINT[team]; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    if (size > 1) { ctx.strokeStyle = EDGE[team]; ctx.lineWidth = 1.5; ctx.strokeRect(x - r, y - r, r * 2, r * 2); }
  }
  // Losses flare where they fell and fade over the next frames.
  for (let age = 0; age < 6 && age <= index; age++) {
    const { losses } = frames[index - age];
    ctx.globalAlpha = 1 - age / 6;
    for (let i = 0; i < losses.length; i += 4) {
      const r = (losses[i + 2] ? 6 + losses[i + 2] * 3 : 5) + age * 2;
      ctx.strokeStyle = losses[i + 3] ? '#ffb25c' : '#fff3c9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc((losses[i] + .5) * s, (losses[i + 1] + .5) * s, r, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}
