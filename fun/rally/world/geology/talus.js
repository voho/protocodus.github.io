import { hash } from './surface.js';

// Fallen sandstone collects on the exposed side of the parent face. Large
// blocks stop at the foot; small fragments travel farther down the bank.
export function dressTalus(c, stones, center, rx, rz, turn, seed) {
  const near = c.route.project(center.x, center.z);
  const t = c.route.character(near.distance);
  if (t < 0.22 || t > 0.405 || near.offset > 49) return;
  const towardRoad = Math.atan2(near.z - center.z, near.x - center.x);
  const side = hash(seed, 1, 28) < 0.5 ? -1 : 1;
  for (let k = 0; k < 11; k++) {
    const fan = towardRoad + (k % 4 === 0 ? Math.PI * 0.83 : side * 0.6) + (hash(seed, k, 62) - 0.5) * 1.82;
    const nx = Math.cos(fan),
      nz = Math.sin(fan);
    const local = fan - turn;
    const envelope = 1 / Math.max(Math.abs(Math.cos(local)) / rx, Math.abs(Math.sin(local)) / rz);
    const travel = hash(seed, k, 77);
    const large = k < 3;
    const radius = large ? 1.65 + hash(seed, k, 382) * 2.05 : 0.3 + 1.16 * (1 - travel);
    const reach =
      envelope * (large ? 0.92 + 0.24 * travel : 1.1 + 0.37 * travel) + (!large ? 1.2 * travel : 0);
    const x = center.x + nx * reach,
      z = center.z + nz * reach;
    const road = c.route.project(x, z, near.distance);
    if (road.offset < road.width / 2 + radius + 1.45) continue;
    // Do not stack independent deposits on top of each other.
    if (c.cragTalus.some((r) => (r.x - x) ** 2 + (r.z - z) ** 2 < ((r.radius + radius) * 0.55) ** 2))
      continue;
    const id = large ? (k === 0 ? 0 : 1) : 2 + Math.floor(hash(seed, k, 8) * 7);
    const height = radius * (large ? 0.62 + 0.26 * hash(seed, k, 40) : 0.53 + 0.34 * travel);
    stones.place(
      id,
      x,
      z,
      radius,
      height,
      radius * (0.65 + 0.27 * travel),
      fan + side * (0.94 + 0.39 * travel),
      seed + k,
      large ? 0.21 : 0.16,
      large,
    );
    c.cragTalus.push({ x, z, radius });
    if (large) c.shade(x, z, 1.3 * radius, 0.46);
  }
}
