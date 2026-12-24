/* Meteora — a hull's colour map gone over in a livery's colours.

   The seams, soot and stencils stay as dark against the new paint as they
   were against the old. */

import * as THREE from 'three';
import { LIVERIES } from './liveries.js';

// How bright the baked paints are where they are clean.
const WHITE = 0.85, ORANGE = 0.5;
const painted = new Map();

/* The map in a livery. The last three are kept: each is a big picture, and
   a pilot trying on paints would fill the card with them. */
export function repaint(map, key) {
  const id = `${map.uuid}|${key}`;
  if (painted.has(id)) return painted.get(id);
  const { width, height } = map.image, { body, accent } = LIVERIES[key];
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(map.image, 0, 0);
  const picture = ctx.getImageData(0, 0, width, height), d = picture.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    // Orange by how far red stands out over blue.
    const orange = Math.min(1, Math.max(0, ((r - b) / (r + 1) - 0.3) / 0.25));
    const light = 0.3 * r + 0.59 * g + 0.11 * b, onBody = light / WHITE, onAccent = light / ORANGE;
    for (let k = 0; k < 3; k++) d[i + k] = body[k] * onBody * (1 - orange) + accent[k] * onAccent * orange;
  }
  ctx.putImageData(picture, 0, 0);
  const copy = map.clone();
  copy.source = new THREE.Source(canvas);
  copy.needsUpdate = true;
  painted.set(id, copy);
  if (painted.size > 3) { const [oldest, old] = painted.entries().next().value; old.dispose(); painted.delete(oldest); }
  return copy;
}
