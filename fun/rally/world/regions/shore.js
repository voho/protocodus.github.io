import * as THREE from 'three';

// Trace where the finished terrain triangles meet the water. In a narrow
// inlet the coarse vertices of the ocean can be entirely on the far side
// of a headland. This small, one-channel map follows the actual headland.
export function shoreline(c) {
  const { bounds, land } = c.route;
  const step = 5, margin = 1430, x0 = bounds.minX - margin, z0 = bounds.minZ - margin;
  const width = Math.ceil((bounds.maxX + margin - x0) / step);
  const height = Math.ceil((bounds.maxZ + margin - z0) / step);
  const pixels = new Uint8Array(width * height).fill(255);
  const map = c.ownTexture(new THREE.DataTexture(pixels, width, height, THREE.RedFormat));
  map.unpackAlignment = 1;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  const transform = new THREE.Vector4(x0 - step / 2, z0 - step / 2, 1 / (width * step), 1 / (height * step));

  // Distances are encoded in half-metres. Seed the four closest samples
  // on both sides of the contour before propagating them across the bay.
  function segment(x, z, endX, endZ) {
    const n = Math.max(1, Math.ceil(Math.hypot(endX - x, endZ - z) / (step * .56)));
    for (let k = 0; k <= n; k++) {
      const px = (x - x0 + (endX - x) * k / n) / step, pz = (z - z0 + (endZ - z) * k / n) / step;
      if (px < 0 || pz < 0 || px >= width - 1 || pz >= height - 1) continue;
      for (let i = Math.floor(px); i <= Math.floor(px) + 1; i++)
        for (let j = Math.floor(pz); j <= Math.floor(pz) + 1; j++) {
          const index = j * width + i;
          pixels[index] = Math.min(pixels[index], Math.round(2 * step * Math.hypot(px - i, pz - j)));
        }
    }
  }

  c.afterTerrain = function* () {
    const surfaces = c.groundGroups.map(group => group.coarse.geometry);
    for (const mesh of c.root.children) if (mesh.userData.relief || mesh.userData.shore) surfaces.push(mesh.geometry);
    for (const geometry of surfaces) {
      yield;
      const p = geometry.attributes.position.array, list = geometry.index.array;
      for (let i = 0; i < list.length; i += 3) {
        const a = p[3 * list[i] + 1], b = p[3 * list[i + 1] + 1], d = p[3 * list[i + 2] + 1];
        if (Math.min(a, b, d) > land.lake || Math.max(a, b, d) <= land.lake) continue;
        let x, z;
        for (let j = 0; j < 3; j++) {
          const u = 3 * list[i + j], v = 3 * list[i + ((j + 1) % 3)];
          if ((p[u + 1] > land.lake) === (p[v + 1] > land.lake)) continue;
          const t = (land.lake - p[u + 1]) / (p[v + 1] - p[u + 1]);
          const tx = p[u] + (p[v] - p[u]) * t, tz = p[u + 2] + (p[v + 2] - p[u + 2]) * t;
          if (x === undefined) { x = tx; z = tz; }
          else segment(x, z, tx, tz);
        }
      }
    }
    // Forward and reverse chamfer passes. The outside stays at deep water
    // so the texture can be clamped beyond its edges.
    for (const sign of [1, -1]) {
      const row = width * sign, end = sign > 0 ? pixels.length - width : width - 1;
      for (let i = sign > 0 ? width : pixels.length - width - 1; i !== end; i += sign) {
        if (i % (width * 96) === 0) yield;
        if (i % width === 0 || i % width === width - 1) continue;
        pixels[i] = Math.min(pixels[i], pixels[i - sign] + 10, pixels[i - row] + 10,
          pixels[i - row + 1] + 14, pixels[i - row - 1] + 14);
      }
    }
    map.needsUpdate = true;
    c.afterTerrain = null;
  };
  return { map, transform };
}
