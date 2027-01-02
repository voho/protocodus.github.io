import { hash, noise, smooth } from './surface.js';

// The surveys give one height every 16 m, so they know the hill but not the
// gullies, spurs and hollows that rain has cut into it. This carves them along
// the fall line: each octave runs down the slope that the larger ones left, so
// small gullies join bigger ones. After "Advanced Terrain Erosion Filter"
// by Rune Skovbo Johansen, who built on Clay John and Fewes.
const octaves = [[88, 0.4], [41, 0.31], [19, 0.24], [9, 0.16]];

const step = 4, span = 16;

// `surface(x, z, out)` fills out.h, out.dx and out.dz. `strength` scales the
// depth of the gullies, `swell` is the height in metres of the soft undulation
// of level ground. Below the level `calm` the survey is left as it is.
export function carveGullies(surface, { strength = 1, swell = 2, calm = -Infinity, hold } = {}) {
  const tiles = new Map(), base = { h: 0, dx: 0, dz: 0 };
  let heights, gullies;

  function carve(x, z, k) {
    surface(x, z, base);
    const { h } = base;
    const shore = calm === -Infinity ? 1 : smooth(calm + 0.6, calm + 7, h);
    const firm = shore * (hold ? hold(x, z) : 1);
    if (!shore) {
      heights[k] = h;
      gullies[k] = 0;
      return;
    }
    // Slope of the ground so far, which turns the next octave. Uneven ground
    // pushes the water about, or a long even flank would look combed.
    const fall = Math.hypot(base.dx, base.dz);
    let sx = base.dx + fall * 1.5 * (noise(x / 47, z / 39, 2203) - 0.5) + 0.03 * (noise(x / 71, z / 64, 911) - 0.5),
      sz = base.dz + fall * 1.5 * (noise(x / 41, z / 49, 2711) - 0.5) + 0.03 * (noise(x / 66, z / 73, 347) - 0.5),
      sum = 0, cut = 0;
    const roll = (noise(x / 61, z / 53, 1409) - 0.5) + 0.45 * (noise(x / 23, z / 27, 1877) - 0.5);
    const hummock = (noise(x / 11, z / 12, 2063) - 0.5) * 0.7;
    // Some flanks are deeply cut, others stay smooth.
    const vigour = strength * (0.35 + 1.1 * smooth(0.28, 0.72, noise(x / 210, z / 190, 733)));
    for (const [size, depth] of octaves) {
      const slope = Math.hypot(sx, sz);
      if (slope < 0.004) break;
      const px = x / size, pz = z / size, ci = Math.floor(px), cj = Math.floor(pz);
      // Unit vector along the contour. The ridges alternate in this direction.
      const ax = -sz / slope, az = sx / slope;
      let c = 0, s = 0, weight = 0;
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
        const ox = px - i - 0.15 - 0.7 * hash(i, j, size), oz = pz - j - 0.15 - 0.7 * hash(i, j, size + 501);
        const near = Math.max(0, 1 - (ox * ox + oz * oz) / 1.7);
        const w = near * near * near;
        const phase = (ox * ax + oz * az) * 2 * Math.PI;
        c += Math.cos(phase) * w;
        s += Math.sin(phase) * w;
        weight += w;
      }
      c /= weight;
      s /= weight;
      // Depth grows with the slope and levels off where only rock would stand.
      const bite = vigour * depth * size * 0.5 * (slope / (1 + 1.9 * slope)) * 0.72;
      sum += c * bite;
      cut += c * depth;
      const turn = -s * bite * 2 * Math.PI / size;
      sx += ax * turn;
      sz += az * turn;
    }
    const steep = smooth(0.02, 0.16, fall);
    heights[k] = h + firm * sum + shore * roll * swell * (1 - 0.4 * steep) + firm * firm * hummock;
    gullies[k] = firm * steep * Math.max(-1, Math.min(1, cut * 1.5));
  }

  // Nodes are worked out when they are first asked for. The far hills only
  // need a few of them.
  function at(x, z, pick) {
    const u = x / step, v = z / step, i = Math.floor(u), j = Math.floor(v);
    return lerp(lerp(node(i, j, pick), node(i + 1, j, pick), u - i), lerp(node(i, j + 1, pick), node(i + 1, j + 1, pick), u - i), v - j);
  }
  function node(i, j, pick) {
    const ti = Math.floor(i / span), tj = Math.floor(j / span), key = (ti + 32768) * 65536 + tj + 32768;
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = [new Float32Array(span * span).fill(NaN), new Float32Array(span * span)]));
    const k = (j - tj * span) * span + i - ti * span;
    if (Number.isNaN(tile[0][k])) {
      [heights, gullies] = tile;
      carve(i * step, j * step, k);
    }
    return tile[pick][k];
  }
  return {
    height: (x, z) => at(x, z, 0),
    // 1 on the spurs and -1 down in the gullies, 0 on level ground.
    spur: (x, z) => at(x, z, 1),
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
