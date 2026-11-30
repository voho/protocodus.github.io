// All lateral distances are positive on the right of the forward survey.
// Bank is rise/run. Seep is signed toward the verge that supplies the water.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export const runoutLength = 38;

// Projection ends at the clock. The paved ribbon continues along its tangent.
export function pavementDistance(x, z, p, length) {
  if (p.distance > 0.001 && p.distance < length - 0.001) return p.offset;
  const along = (x - p.x) * Math.sin(p.heading) - (z - p.z) * Math.cos(p.heading);
  return Math.hypot(p.lateral, Math.max(0, Math.abs(along) - runoutLength));
}

const seeps = [
  // Distance fraction, source side, half-length in metres, reach.
  [0.241, 1, 34, 0.72], [0.282, -1, 40, 0.90], [0.331, 1, 32, 0.83],
  [0.380, -1, 48, 0.94], [0.601, -1, 40, 0.64], [0.672, 1, 43, 1],
];

export function surveyPavement(points, spacing, length) {
  const heading = i => points[clamp(i, 0, points.length - 1)].heading;
  function curvature(i) {
    const angle = heading(i + 4) - heading(i - 4);
    return Math.atan2(Math.sin(angle), Math.cos(angle)) / (8 * spacing);
  }
  for (const [i, p] of points.entries()) {
    const bend = curvature(i);
    // The outside of a bend rises gently. The preceding and following
    // bends also shape where traffic enters and leaves the apex.
    p.crossfall = -0.047 * Math.tanh(24 * bend);
    p.drivingLine = 1.18 * Math.tanh(37 * bend - 14 * (curvature(i - 8) + curvature(i + 8)));
    p.seep = 0;
    for (const [station, side, radius, water] of seeps) {
      const t = Math.abs(p.distance - station * length) / radius;
      if (t < 1) p.seep += side * water * (1 - t * t * (3 - 2 * t));
    }
  }
}

export function pavementOffset(p, lateral) {
  const half = p.width / 2;
  const x = clamp(lateral, -half, half);
  // A rounded crown drains straights to both verges. On faster bends the
  // bank increasingly carries the water to the inside edge.
  const crown = 0.024 * (1 - Math.min(0.85, Math.abs(p.crossfall) * 17));
  return x * p.crossfall - crown * (Math.hypot(x, 0.25) - 0.25);
}

export function pavementMoisture(p, lateral) {
  if (!p.seep) return 0;
  const supply = Math.abs(p.seep);
  const across = Math.sign(p.seep) * lateral / (p.width / 2);
  const t = clamp((across + 0.80 * supply - 0.10) / 0.96, 0, 1);
  return supply * t * t * (3 - 2 * t);
}
