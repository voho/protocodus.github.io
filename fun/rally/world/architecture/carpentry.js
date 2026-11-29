// Cut each siding board against the tier and the pitched edge. The grain
// follows the sawn board, including where the two halves meet in a chevron.
function cut(polygon, value, boundary, above) {
  const out = [];
  let a = polygon.at(-1);
  for (const b of polygon) {
    const av = value(a) - boundary,
      bv = value(b) - boundary;
    if (av < 0 !== bv < 0) {
      const t = av / (av - bv);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    if (above ? bv >= 0 : bv <= 0) out.push(b);
    a = b;
  }
  return out;
}

export function boardedGable(f, width, top, rise, variant) {
  const half = width / 2,
    division = rise * (variant % 2 ? 0.39 : 0.54);
  const trims = [0xcebea0, 0xb2b7a7, 0xc6ab8a];
  const boards = [0xd5b598, 0xe1c3a7, 0xc4a288, 0xd0b49c, 0xcbb197];
  for (const side of [-1, 1]) {
    for (const [y0, y1, rake] of [
      [0, division, variant % 2 ? 0 : -0.48],
      [division, rise, 0.68],
    ]) {
      const polygon = [
        [0, y0],
        [half * (1 - y0 / rise), y0],
        [half * (1 - y1 / rise), y1],
        [0, y1],
      ];
      const across = ([x, y]) => x + rake * y;
      const min = Math.min(...polygon.map(across)),
        max = Math.max(...polygon.map(across));
      const pitch = 0.205 + (variant % 3) * 0.018;
      for (let j = Math.floor(min / pitch); j * pitch < max; j++) {
        const lower = cut(polygon, across, j * pitch + 0.006, true);
        if (lower.length < 3) continue;
        const plank = cut(lower, across, (j + 1) * pitch - 0.005, false);
        if (plank.length < 3) continue;
        const id = Math.abs(j + variant * 3);
        const proud = 0.027 + 0.004 * (id % 4);
        const pts = plank.map(([x, y]) => [side * x, top + y, proud]);
        const uv = plank.map(([x, y]) => [
          (y - rake * x) / 2.1 + id * 0.47,
          (across([x, y]) - j * pitch) * 0.096 + ((id % 9) + 0.42) / 12,
        ]);
        for (let i = 1; i < pts.length - 1; i++) {
          const order = side > 0 ? [0, i, i + 1] : [0, i + 1, i];
          f.surface(
            'boards',
            boards[id % boards.length],
            order.map((k) => pts[k]),
            order.map((k) => uv[k]),
          );
        }
      }
    }
  }
  for (const [y, span] of [
    [0.085, width + 0.12],
    [division, width * (1 - division / rise) + 0.11],
  ]) {
    f.box('paintedWood', trims[variant % 3], 0, top + y, 0.065, span, 0.105, 0.1);
    f.box('boards', 0xcfac90, 0, top + y + 0.061, 0.087, span + 0.08, 0.045, 0.14);
  }
}

export function rakingTrim(f, halfWidth, top, rise, breadth, projection, finish, tint) {
  for (const side of [-1, 1]) {
    const u = side * halfWidth;
    f.quad(
      finish,
      tint,
      [u, top, projection],
      [0, top + rise, projection],
      [0, top + rise - breadth, projection],
      [u, top - breadth, projection],
      halfWidth / 2,
      0.11,
    );
    f.quad(
      finish,
      tint,
      [u, top - breadth, 0],
      [u, top - breadth, projection],
      [0, top + rise - breadth, projection],
      [0, top + rise - breadth, 0],
      0.14,
      halfWidth / 2,
    );
  }
}

// An upper door opens directly onto the deck. The outer beam, shoes and braces
// carry it down to the sloping yard. Leave a clear bay by the ground-floor door.
export function gallery(f, width, depth, height, trim) {
  const g = f.at(0, 0, depth / 2, 0, 360);
  const half = Math.min(4.7, width * 0.4),
    railZ = 1.19,
    floor = height / 2 + 0.08;
  g.box('boards', 0xd5b89b, 0, floor - 0.09, 0.65, half * 2 + 0.22, 0.17, 1.4);
  g.box('boards', 0xb19c86, 0, floor - 0.21, railZ, half * 2 + 0.26, 0.22, 0.22);
  const roofTop = height - 0.3,
    roofEdge = height - 0.94;
  g.quad(
    'tiles',
    0xd6b5a1,
    [-half - 0.25, roofEdge, 1.62],
    [half + 0.25, roofEdge, 1.62],
    [half + 0.25, roofTop, -0.02],
    [-half - 0.25, roofTop, -0.02],
    half * 1.3,
    1.2,
  );
  g.box('boards', 0xbaa18a, 0, roofEdge - 0.07, 1.52, half * 2 + 0.51, 0.15, 0.19);
  const posts = [-half, -half * 0.36, half * 0.36, half];
  for (const x of posts) {
    const bottom = g.ground(x, railZ);
    g.box('stone', 0xcdbfa9, x, bottom + 0.09, railZ, 0.32, 0.26, 0.34);
    g.box(
      'boards',
      0xc2a98c,
      x,
      (bottom + 0.18 + roofEdge) / 2,
      railZ,
      0.155,
      roofEdge - bottom - 0.18,
      0.155,
    );
    const sign = Math.sign(x);
    for (const y of [floor - 0.19, roofEdge - 0.085])
      g.rod('boards', 0xbda58b, [x, y - 0.46, railZ], [x - sign * 0.45, y, railZ], 0.06, 0.074, 4, 205);
  }
  g.box('paintedWood', trim, 0, floor + 0.95, railZ, half * 2 + 0.13, 0.11, 0.16);
  g.box('boards', 0xc9ad91, 0, floor + 0.16, railZ, half * 2, 0.084, 0.1);
  for (let j = 1; j < posts.length; j++) {
    const a = posts[j - 1],
      b = posts[j],
      n = Math.ceil((b - a) / 0.23);
    for (let i = 1; i < n; i++) {
      const x = a + ((b - a) * i) / n;
      g.box('paintedWood', trim, x, floor + 0.53, railZ, 0.073, 0.77, 0.06, 205);
    }
  }
  for (const x of [-half, half]) {
    g.box('paintedWood', trim, x, floor + 0.95, 0.62, 0.11, 0.11, 1.2);
    for (let i = 1; i < 5; i++)
      g.box('paintedWood', trim, x, floor + 0.52, i * 0.23, 0.064, 0.84, 0.063, 205);
  }
}
