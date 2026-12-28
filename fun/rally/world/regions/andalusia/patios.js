import * as THREE from 'three';
import { resident } from '../../architecture/neighbours.js';
import { models } from './models.js';

// Flatten a little of the slope against the house. The slab, retaining
// masonry and collision edge all end at the same place.
export function patio(set, f, left, right, depth, tint = 0xd89562) {
  const centre = (left + right) * 0.5, width = right - left;
  const bottom = Math.min(f.ground(left, depth), f.ground(right, depth),
    f.ground(left, 0), f.ground(right, 0), f.ground(centre, depth), -0.5) - 0.65;
  f.box('rubble', 0xdbc0a0, centre, (bottom - 0.162) / 2, depth / 2, width, -bottom - 0.162, depth, 330);
  // Match the albedo of the cobbles on the street below.
  const cobbles = new THREE.Color(tint).multiplyScalar(3.62);
  f.box('paving', cobbles, centre, -0.085, depth / 2, width + 0.086, 0.17, depth + 0.092, 330);
  f.reserve(centre, depth / 2, width / 2, depth / 2);
  set.solid(f, centre, depth / 2, width / 2, depth / 2);
}

export function bench(c, f, slat, left, right) {
  f.model(models.banco, { slat });
  if (left) resident(c, f.at(-0.385, 0.006, 0.064, 0.17), 'sit', { shirt: left });
  if (right) resident(c, f.at(0.385, 0.006, 0.064, -0.17), 'sit', { shirt: right });
}

// Cantilevered timber brackets support a run of half-round pantiles.
export function canopy(f, width, length) {
  const half = width / 2, depth = length * 0.866;
  const fall = v => -v * 0.342, wood = 0x633f2c;
  for (const x of [0.186 - half, half - 0.186]) {
    f.box('boards', wood, x, fall(depth) - 0.2, 0.066, 0.113, 0.794, 0.176);
    f.rod('boards', wood, [x, fall(depth) - 0.54, 0.068], [x, fall(depth) - 0.13, depth - 0.117], 0.073, 0.063, 4);
    f.rod('boards', wood, [x, -0.069, 0.009], [x, fall(length) - 0.076, length], 0.085, 0.091, 4);
  }
  f.box('boards', wood, 0, fall(depth) - 0.11, depth, width * 0.94, 0.115, 0.134);
  const a = [-half, 0, -0.024], b = [half, 0, -0.024], d = [-half, fall(length), length], e = [half, fall(length), length];
  f.quad('barrel', 0xbe6e4b, a, d, e, b, width / 3.93, length / 4.12);
  const n = Math.round(width / 0.207);
  for (let i = 0; i < n; i++) {
    const x = width * ((i + 0.5) / n - 0.5);
    f.rod('tiles', [0xde966d, 0xd68c61, 0xbb7356][i % 3], [x, 0, -0.015],
      [x, fall(length) - 0.014, length + 0.037], 0.057, 0.074, 7, 152, 0x674234);
  }
}
