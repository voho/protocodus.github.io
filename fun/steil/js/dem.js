/* The mountain as a height grid.

   `dem.at(x, z)` is the only way to read it. It evaluates a cubic B-spline
   through the grid, which is smooth to the second derivative, so slopes and
   curvature have no creases at cell edges. The price is that the surface does
   not pass through the stored heights (a node is blended one sixth, four
   sixths, one sixth with its neighbours): anything that read `dem.heights`
   directly would sit up to a metre off the surface everyone else sees. */

/* Grid node (ix, iz) is at world (originX + ix·cell, originZ + iz·cell) and
   its height is at heights[iz·size + ix]. Beyond the grid the border row
   repeats, so the surface runs out level instead of ending. */
function createDem({ size, cell, originX, originZ, base, scale, sunDir }, heights) {
  const last = size - 1;
  const inverseCell = 1 / cell;
  const clamp = (i) => (i < 0 ? 0 : i > last ? last : i);

  function at(x, z) {
    const gx = (x - originX) * inverseCell;
    const gz = (z - originZ) * inverseCell;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const u = gx - ix;
    const v = gz - iz;

    // Uniform cubic B-spline weights of the four nodes around the sample.
    const u2 = u * u, u3 = u2 * u;
    const wx0 = (1 - 3 * u + 3 * u2 - u3) / 6;
    const wx1 = (4 - 6 * u2 + 3 * u3) / 6;
    const wx2 = (1 + 3 * u + 3 * u2 - 3 * u3) / 6;
    const wx3 = u3 / 6;
    const v2 = v * v, v3 = v2 * v;
    const wz0 = (1 - 3 * v + 3 * v2 - v3) / 6;
    const wz1 = (4 - 6 * v2 + 3 * v3) / 6;
    const wz2 = (1 + 3 * v + 3 * v2 - 3 * v3) / 6;
    const wz3 = v3 / 6;

    const x0 = clamp(ix - 1), x1 = clamp(ix), x2 = clamp(ix + 1), x3 = clamp(ix + 2);
    const r0 = clamp(iz - 1) * size, r1 = clamp(iz) * size;
    const r2 = clamp(iz + 1) * size, r3 = clamp(iz + 2) * size;

    return wz0 * (wx0 * heights[r0 + x0] + wx1 * heights[r0 + x1] + wx2 * heights[r0 + x2] + wx3 * heights[r0 + x3])
      + wz1 * (wx0 * heights[r1 + x0] + wx1 * heights[r1 + x1] + wx2 * heights[r1 + x2] + wx3 * heights[r1 + x3])
      + wz2 * (wx0 * heights[r2 + x0] + wx1 * heights[r2 + x1] + wx2 * heights[r2 + x2] + wx3 * heights[r2 + x3])
      + wz3 * (wx0 * heights[r3 + x0] + wx1 * heights[r3 + x1] + wx2 * heights[r3 + x2] + wx3 * heights[r3 + x3]);
  }

  return { size, cell, originX, originZ, base, scale, heights, sunDir, at };
}

/* `json` is assets/terrain/dem.json, `arrayBuffer` the bytes of dem.bin:
   size² little-endian Uint16, metres = base + scale·value. */
export function decodeDem(json, arrayBuffer) {
  const count = json.size * json.size;
  // A fetch cut short would otherwise decode into a mountain with a cliff
  // where the bytes ran out.
  if (arrayBuffer.byteLength !== count * 2) {
    throw new Error(`dem.bin holds ${arrayBuffer.byteLength} bytes, expected ${count * 2}`);
  }
  const view = new DataView(arrayBuffer);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) heights[i] = json.base + json.scale * view.getUint16(i * 2, true);
  return createDem(json, heights);
}

/* A plane falling toward +Z, y = y0 − slope·z, for tests and for running the
   game before the real mountain exists.

   It has the real DEM's extent (20 km square, centred on the start line) so
   whatever builds from `size` and `cell` covers the same ground, but
   `heights` is null: the plane is evaluated exactly, and a B-spline through
   a sampled plane would return the same plane anyway. `base` is its lowest
   point within that extent and `scale` is 0 because nothing is quantised.
   There is no baked lighting to agree with, so `sunDir` is left undefined. */
export function flatDem({ slope = 0.17, y0 = 2050 } = {}) {
  const size = 1024, cell = 20;
  const origin = -size * cell / 2;
  const at = (x, z) => y0 - slope * z;
  return {
    size, cell, originX: origin, originZ: origin,
    base: Math.min(at(0, origin), at(0, origin + (size - 1) * cell)),
    scale: 0,
    heights: null,
    sunDir: undefined,
    at,
  };
}
