import { hash } from './surface.js';

// Keep the near triangles until planting has finished. A vertical ray finds
// the actual exposed shelf, including any neighbouring tower above it.
export function rockShelves() {
  const cells = new Map();
  const sites = [],
    feet = [];
  const key = (x, z) => x * 65536 + z;
  const cell = 24;

  function addSection(batch, firstTriangle, endTriangle, firstVertex) {
    const positions = batch.pos;
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (let i = firstVertex * 3; i < positions.length; i += 3) {
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      minZ = Math.min(minZ, positions[i + 2]);
      maxZ = Math.max(maxZ, positions[i + 2]);
    }
    const section = {
      positions,
      indices: batch.indices[0],
      firstTriangle,
      endTriangle,
      minX,
      maxX,
      minZ,
      maxZ,
    };
    for (let i = Math.floor(minX / cell); i <= Math.floor(maxX / cell); i++)
      for (let j = Math.floor(minZ / cell); j <= Math.floor(maxZ / cell); j++) {
        const id = key(i, j);
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(section);
      }
  }

  function topAt(x, z) {
    let top = -Infinity,
      slope = 0;
    for (const section of cells.get(key(Math.floor(x / cell), Math.floor(z / cell))) ?? []) {
      const { positions: p, indices, firstTriangle, endTriangle } = section;
      if (x < section.minX || x > section.maxX || z < section.minZ || z > section.maxZ) continue;
      for (let i = firstTriangle; i < endTriangle; i += 3) {
        const a = 3 * indices[i],
          b = 3 * indices[i + 1],
          c = 3 * indices[i + 2];
        const ux = p[b] - p[a],
          uz = p[b + 2] - p[a + 2];
        const vx = p[c] - p[a],
          vz = p[c + 2] - p[a + 2];
        const det = uz * vx - ux * vz;
        if (det < 0.00001) continue;
        const dx = x - p[a],
          dz = z - p[a + 2];
        const u = (vx * dz - vz * dx) / det,
          v = (uz * dx - ux * dz) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const uy = p[b + 1] - p[a + 1],
          vy = p[c + 1] - p[a + 1];
        const y = p[a + 1] + u * uy + v * vy;
        if (y > top) {
          top = y;
          slope = det / Math.hypot(uy * vz - uz * vy, det, ux * vy - uy * vx);
        }
      }
    }
    return { y: top, up: slope };
  }

  function* plant(c) {
    const planted = [];
    for (const { candidates, base, height, pineHeight } of sites) {
      yield;
      let hasPine = false;
      for (const { x, z, shrub } of candidates) {
        const { y, up } = topAt(x, z);
        if (up < 0.53 || y < base + height * 0.19 || y > base + height + 3) continue;
        const pine = !hasPine && !shrub && up > 0.7;
        const h = pine ? pineHeight : 0.53 + 0.18 * pineHeight;
        if (
          planted.some(
            (p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (0.9 + (h + p.h) * 0.33) ** 2 && Math.abs(y - p.y) < 4,
          )
        )
          continue;
        const site = { x, y, z, h, pine };
        c.ledgePlants.push(site);
        planted.push(site);
        hasPine ||= pine;
      }
    }
    // Between blocks a reserved rectangular footprint can still contain
    // open soil, low bedrock or an overhanging cliff. Sample each planting
    // against the top surface so it only grows in the first two habitats.
    for (const [index, foot] of feet.entries()) {
      yield;
      const { x, z, rx, rz, angle, seed } = foot;
      for (let i = 0; i < 28; i++) {
        const a = hash(i, seed, 64) * Math.PI * 2,
          reach = 0.87 + hash(seed, i, 33) * 0.81;
        const u = rx * Math.cos(a) * reach,
          v = rz * Math.sin(a) * reach;
        const px = x + u * Math.cos(angle) - v * Math.sin(angle),
          pz = z + v * Math.cos(angle) + u * Math.sin(angle);
        const road = c.route.project(px, pz),
          verge = road.offset - road.width / 2;
        if (verge < 2.2 || verge > 45) continue;
        const ground = c.route.heightAtProjection(px, pz, road);
        const surface = topAt(px, pz);
        const rise = surface.y - ground;
        if (rise > 4.5 || (rise > 0 && surface.up < 0.63)) continue;
        if (c.cragTalus.some((r) => (r.x - px) ** 2 + (r.z - pz) ** 2 < (r.radius * 0.75) ** 2)) continue;
        const wooded = i % 5 === 0,
          h = wooded ? 2.3 + 5.9 * hash(i, seed, 31) : 0.49 + 1.63 * hash(i, seed, 12);
        if (wooded && verge < 2.5 + h * 0.24) continue;
        const y = Math.max(ground, surface.y);
        if (
          planted.some(
            (p) =>
              (p.x - px) ** 2 + (p.z - pz) ** 2 < (0.42 + (h + p.h) * 0.2) ** 2 && Math.abs(y - p.y) < 3.7,
          )
        )
          continue;
        const species = wooded ? (hash(index, i, 81) < 0.65 ? 'pine' : 'beech') : null;
        const site = {
          x: px,
          y,
          z: pz,
          h,
          species,
          grounded: rise <= 0.1,
          herb: hash(i, seed, 79) < 0.56 ? 'scrub0' : 'flora/bracken1',
        };
        planted.push(site);
        c.ledgePlants.push(site);
        if (!wooded || !site.grounded) c.shade(px, pz, 0.6 + h * 0.63, 0.49);
      }
    }
    cells.clear();
    sites.length = feet.length = 0;
  }

  return { addSection, sites, feet, plant };
}
