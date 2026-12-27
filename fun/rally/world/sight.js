// The frame-time controller picks a target. Moving the fades over several
// frames keeps an entire hillside from changing representation at once.
export function approachSight(current, target, dt) {
  const step = Math.min(dt, 0.1) * (target < current ? 0.72 : 0.32);
  return current + Math.max(-step, Math.min(step, target - current));
}

// Last visible metres. The CPU keeps a small margin around these distances
// between culls. Shadow cameras have their own fixed distances.
export function sightRanges(sight) {
  const branches = 26 + 62 * sight;
  return {
    road: 800 + 480 * sight,
    landmarks: 1080 + 420 * sight,
    branches,
    rowModels: branches / 2,
    crowns: 680 + 600 * sight,
    herbs: 66 + 104 * sight,
    rows: 102 + 154 * sight,
    blades: 18 * Math.min(1, Math.max(0, (sight - 0.52) / 0.48)),
    tufts: 56 + 74 * sight,
    grass: 105 + 275 * sight,
    relief: 23 + 73 * sight,
    ground: [44 + 40 * sight, 145 + 87 * sight, 210 + 120 * sight],
  };
}

// Height changes to reach the 4, 8 and 16 m meshes. Every coarser triangle
// uses the same diagonal as the road-contact grid. As a result a shared
// vertex never moves when its neighbours disappear. Outer tiles start at 8 m.
export function terrainSteps(positions, cells) {
  const pitch = cells + 1, data = new Float32Array(pitch * pitch * 3);
  const height = (x, z) => positions[3 * (x + z * pitch) + 1];
  for (let z = 0; z <= cells; z++) for (let x = 0; x <= cells; x++) {
    let last = height(x, z);
    for (let level = cells === 64 ? 0 : 2; level < 3; level++) {
      const stride = cells >> (5 - level);
      if (!(x % stride || z % stride)) continue;
      const i = Math.min(cells - stride, x - x % stride), j = Math.min(cells - stride, z - z % stride);
      const u = (x - i) / stride, v = (z - j) / stride;
      const b = u > v ? height(i + stride, j) : height(i, j + stride);
      const y = height(i, j) * (1 - Math.max(u, v)) + b * Math.abs(u - v) + height(i + stride, j + stride) * Math.min(u, v);
      data[3 * (x + z * pitch) + level] = y - last;
      last = y;
    }
  }
  return data;
}
