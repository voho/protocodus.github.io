// Two metres per sample, aligned with the detailed terrain tiles. The working
// height fields only live during construction. Keep one byte per sample for
// open sky and, on software renderers, a second byte for direct sunlight.
export function stageSkylight(bounds, sun, software) {
  const x0 = Math.floor(bounds.minX / 2) - 100, z0 = Math.floor(bounds.minZ / 2) - 100;
  const width = Math.ceil(bounds.maxX / 2) + 101 - x0;
  const height = Math.ceil(bounds.maxZ / 2) + 101 - z0;
  const count = width * height;
  const sky = new Uint8Array(count).fill(255);
  const direct = software ? sky.slice() : null;
  let ground = new Float32Array(count).fill(-Infinity);
  let tops = ground.slice();
  // Keep solid heights separate on the software path. A taller crown must
  // never open a gap in a wall or outcrop that shares the same grid square.
  let solid = software ? ground.slice() : null;
  let crowns = software ? new Float32Array(count).fill(Infinity) : null;
  function cover(x, z, rx, rz, top, bottom = -Infinity) {
    // Opaque rock and buildings reach the ground. Leave a gap below crowns
    // so that low rays can still reach the lane underneath a stand of trees.
    const u = x / 2 - x0, v = z / 2 - z0;
    for (let j = Math.max(0, Math.ceil(v - rz / 2)); j <= Math.min(height - 1, v + rz / 2); j++)
      for (let i = Math.max(0, Math.ceil(u - rx / 2)); i <= Math.min(width - 1, u + rx / 2); i++) {
        const d = ((i - u) * 2 / rx) ** 2 + ((j - v) * 2 / rz) ** 2;
        if (d > 1) continue;
        const k = j * width + i;
        const y = top - (Number.isFinite(bottom) ? d * (top - bottom) * .32 : 0);
        tops[k] = Math.max(tops[k], y);
        if (!software) continue;
        if (Number.isFinite(bottom)) crowns[k] = Math.min(crowns[k], bottom);
        else solid[k] = Math.max(solid[k], y);
      }
  }
  function terrain(x, y, z) {
    const u = x / 2 - x0, v = z / 2 - z0;
    if (u >= 0 && u < width && v >= 0 && v < height) ground[v * width + u] = y;
  }
  // A pond needs only its immediate skyline. Copy that patch before
  // releasing the stage-wide working grids. One byte spans -2 to +30 m
  // relative to the water surface, at the same two-metre spacing.
  const shorelines = [];
  function shoreline(x, y, z, size) {
    const data = new Uint8Array(size * size);
    const left = Math.round(x / 2) - size / 2, top = Math.round(z / 2) - size / 2;
    shorelines.push(() => {
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
        const u = left - x0 + i, v = top - z0 + j;
        if (u < 0 || u >= width || v < 0 || v >= height) continue;
        const k = v * width + u;
        const h = Math.max(ground[k], tops[k]) - y;
        data[j * size + i] = Math.max(0, Math.min(255, Math.round((h + 2) * 8)));
      }
    });
    return { data, left: left * 2 - 1, top: top * 2 - 1 };
  }
  function* bake() {
    for (const capture of shorelines) capture();
    shorelines.length = 0;
    // For each azimuth, the cosine-weighted fraction of sky above a horizon
    // of slope s is cos²(atan(s)). The taps are shared by every probe.
    const offsets = [], slopes = [], rays = 12;
    for (let i = 0; i < rays; i++) {
      const a = i * Math.PI * 2 / rays;
      for (const r of [1, 2, 4, 7, 11, 16]) {
        const dx = Math.round(r * Math.sin(a)), dz = Math.round(r * Math.cos(a));
        offsets.push(dz * width + dx);
        slopes.push(.5 / Math.hypot(dx, dz));
      }
    }
    const sunlight = [];
    for (let i = 1; i <= 76; i++)
      sunlight.push(Math.round(sun.x * i) + Math.round(sun.z * i) * width);
    for (let j = 16; j < height - 16; j++) {
      if (!(j % 16)) yield;
      for (let i = 16; i < width - 16; i++) {
        const k = j * width + i, y = ground[k] + .65;
        if (!Number.isFinite(y)) continue;
        let open = 0;
        for (let a = 0; a < offsets.length;) {
          let slope = 0;
          for (let n = 0; n < 6; n++, a++) {
            const b = k + offsets[a];
            slope = Math.max(slope, (Math.max(ground[b], tops[b]) - y) * slopes[a]);
          }
          open += 1 / (1 + slope * slope);
        }
        sky[k] = Math.round(255 * open / rays);
        if (!software || i < 76 || j < 76 || i >= width - 76 || j >= height - 76) continue;
        for (let n = 0; n < sunlight.length; n++) {
          const b = k + sunlight[n], elevation = y + (n + 1) * 2 * sun.y;
          if (ground[b] > elevation || solid[b] > elevation) {
            direct[k] = 16;
            break;
          }
          if (crowns[b] < elevation && tops[b] > elevation) direct[k] = 60;
        }
      }
    }
    ground = tops = solid = crowns = null;
  }
  function sample(x, z, channel = 0) {
    const light = channel ? direct : sky;
    if (!light) return 1;
    const u = x / 2 - x0, v = z / 2 - z0;
    if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return 1;
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    const a = j * width + i, b = a + width;
    return ((light[a] * (1 - fx) + light[a + 1] * fx) * (1 - fz) +
      (light[b] * (1 - fx) + light[b + 1] * fx) * fz) / 255;
  }
  return { cover, terrain, bake, sample, shoreline };
}
