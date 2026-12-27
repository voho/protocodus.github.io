// The frame-time controller picks a target. Moving the fades over several
// frames keeps an entire hillside from changing representation at once.
export function approachSight(current, target, dt) {
  const step = Math.min(dt, 0.1) * (target < current ? 0.46 : 0.24);
  return current + Math.max(-step, Math.min(step, target - current));
}

// Last visible metres. The CPU keeps a small margin around these distances
// between culls. Shadow cameras have their own fixed distances.
export function sightRanges(sight) {
  return {
    road: 800 + 480 * sight,
    landmarks: 1080 + 420 * sight,
    // The lower bound keeps large branches in 3D while they fill the
    // windscreen. The shorter plants have their own, cheaper range.
    branches: 44 + 62 * sight,
    rowModels: 13 + 31 * sight,
    crowns: 680 + 600 * sight,
    skyline: 1760 + 700 * sight,
    herbs: 66 + 104 * sight,
    rows: 102 + 154 * sight,
    blades: 18 * Math.min(1, Math.max(0, (sight - 0.52) / 0.48)),
    tufts: 56 + 74 * sight,
    grass: 105 + 275 * sight,
    relief: 23 + 73 * sight,
    ground: [50 + 48 * sight, 156 + 300 * sight, 230 + 354 * sight],
  };
}

// Only keep the fine mesh where it describes a cutting or an embankment.
// Adjacent cells decide whether to split their common edge by sampling
// the same midpoint. A triangle fan joins the two resolutions without gaps.
export function terrainIndices(cells, stride = 1, margins) {
  const pitch = cells + 1, out = [];
  function square(a, step) {
    const b = a + pitch * step, c = b + step, d = a + step;
    if (margins && step > 1) {
      const centre = (a + c) / 2, limit = step === 4 ? 34 : 15;
      const split = (p, q) => margins[(p + q) * 2] <= limit;
      const ab = split(a, b), bc = split(b, c), cd = split(c, d), da = split(d, a);
      if (ab && bc && cd && da) {
        const half = step / 2;
        square(a, half);
        square(a + half, half);
        square(a + pitch * half, half);
        square(centre, half);
        return;
      }
      if (ab || bc || cd || da) {
        const join = (p, q, divide) => {
          if (divide) out.push(p, (p + q) / 2, centre, (p + q) / 2, q, centre);
          else out.push(p, q, centre);
        };
        join(a, b, ab);
        join(b, c, bc);
        join(c, d, cd);
        join(d, a, da);
        return;
      }
    }
    out.push(b, c, a, c, d, a);
  }
  for (let j = 0; j < cells; j += stride) for (let i = 0; i < cells; i += stride) square(i + j * pitch, stride);
  return new Uint16Array(out);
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
