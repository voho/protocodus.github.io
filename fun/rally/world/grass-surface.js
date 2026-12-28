// Only the visible terrain carries grass. In particular the shoulder ribbon
// crosses above the coarser terrain grid as it turns through a road cutting.
function spatialBins(size) {
  const cells = new Map();
  const key = (i, j) => i * 65536 + j;
  return {
    add(x0, z0, x1, z1, item) {
      for (let i = Math.floor(x0 / size); i <= Math.floor(x1 / size); i++)
        for (let j = Math.floor(z0 / size); j <= Math.floor(z1 / size); j++) {
          const id = key(i, j);
          if (!cells.has(id)) cells.set(id, []);
          cells.get(id).push(item);
        }
    },
    at(x, z) {
      return cells.get(key(Math.floor(x / size), Math.floor(z / size)));
    },
  };
}

import { finishSteps } from './construction.js';
import { smooth } from './geology/surface.js';

export function grassSurface(ctx) {
  return finishSteps(grassSurfaceSteps(ctx));
}

export function* grassSurfaceSteps(ctx) {
  const terrain = new Map(),
    ribbonCells = spatialBins(2);
  let width;
  for (const group of ctx.groundGroups)
    for (const tile of group.tiles) {
      const pos = tile.geometry.attributes.position;
      const n = Math.round(Math.sqrt(pos.count)) - 1,
        x = pos.getX(0),
        z = pos.getZ(0);
      width = pos.getX(n) - x;
      terrain.set(Math.round(x / width) * 65536 + Math.round(z / width), { pos, n, x, z });
    }
  // The triangle coefficients stay packed. A spatial cell needs only a
  // numeric offset, even where the road, a shoulder and a drive overlap.
  const ribbons = ctx.root.children.filter(mesh => mesh.userData.contactRibbon);
  let coefficients = new Float32Array(ribbons.reduce((sum, mesh) => sum + mesh.geometry.index.count * 3, 0));
  let count = 0;
  function* addRibbon(mesh) {
    yield;
    const required = count + mesh.geometry.index.count * 3;
    if (required > coefficients.length) {
      const grown = new Float32Array(Math.max(required, Math.ceil(coefficients.length * 1.12)));
      grown.set(coefficients);
      coefficients = grown;
    }
    const pos = mesh.geometry.attributes.position,
      ix = mesh.geometry.index.array;
    for (let i = 0; i < ix.length; i += 3) {
      if (!(i % 768)) yield;
      const a = ix[i],
        b = ix[i + 1],
        c = ix[i + 2],
        x = pos.getX(a),
        z = pos.getZ(a),
        y = pos.getY(a);
      const ux = pos.getX(b) - x,
        uz = pos.getZ(b) - z,
        vx = pos.getX(c) - x,
        vz = pos.getZ(c) - z;
      const area = ux * vz - uz * vx;
      if (Math.abs(area) < 1e-9) continue;
      coefficients[count] = x;
      coefficients[count + 1] = z;
      coefficients[count + 2] = y;
      coefficients[count + 3] = vz / area;
      coefficients[count + 4] = -vx / area;
      coefficients[count + 5] = -uz / area;
      coefficients[count + 6] = ux / area;
      coefficients[count + 7] = pos.getY(b) - y;
      coefficients[count + 8] = pos.getY(c) - y;
      ribbonCells.add(Math.min(x, x + ux, x + vx), Math.min(z, z + uz, z + vz),
        Math.max(x, x + ux, x + vx), Math.max(z, z + uz, z + vz), count);
      count += 9;
    }
  }
  for (const ribbon of ribbons) yield* addRibbon(ribbon);
  // All four tyres and the undertray usually share the same terrain tile.
  let lastTile;
  function ground(x, z, hint) {
    let tile = lastTile;
    if (!tile || x < tile.x || x >= tile.x + width || z < tile.z || z >= tile.z + width)
      tile = lastTile = terrain.get(Math.floor(x / width) * 65536 + Math.floor(z / width));
    if (!tile) return ctx.route.heightAt(x, z, typeof hint === 'number' ? hint : hint?.distance);
    const { n, pos } = tile,
      u = ((x - tile.x) * n) / width,
      v = ((z - tile.z) * n) / width;
    const i = Math.min(n - 1, Math.floor(u)),
      j = Math.min(n - 1, Math.floor(v)),
      a = j * (n + 1) + i;
    const sy = pos.getY(a),
      ey = pos.getY(a + n + 2),
      fx = u - i,
      fz = v - j;
    const by = fx > fz ? pos.getY(a + 1) : pos.getY(a + n + 1);
    let y = sy + (by - sy) * Math.max(fx, fz) + (ey - by) * Math.min(fx, fz);
    const cell = ribbonCells.at(x, z);
    if (cell) {
      for (let i = 0; i < cell.length; i++) {
        const k = cell[i];
        const dx = x - coefficients[k], dz = z - coefficients[k + 1];
        const u = dx * coefficients[k + 3] + dz * coefficients[k + 4];
        if (u < -.0001 || u > 1.0002) continue;
        const v = dx * coefficients[k + 5] + dz * coefficients[k + 6];
        if (v >= -.0001 && u + v <= 1.0001)
          y = Math.max(y, coefficients[k + 2] + u * coefficients[k + 7] + v * coefficients[k + 8]);
      }
    }
    return y;
  }
  ground.addRibbon = addRibbon;
  return ground;
}

function segmentDistance(x, z, line) {
  const dx = x - line.a.x,
    dz = z - line.a.z;
  const t = Math.max(0, Math.min(1, (dx * line.ux + dz * line.uz) * line.inv));
  return Math.hypot(dx - t * line.ux, dz - t * line.uz);
}

function outside(r, x, z) {
  const dx = x - r.x, dz = z - r.z;
  if (r.cos === undefined) return Math.max(Math.abs(dx) - r.sx, Math.abs(dz) - r.sz);
  return Math.max(Math.abs(dx * r.cos - dz * r.sin) - r.halfX, Math.abs(dx * r.sin + dz * r.cos) - r.halfZ);
}

// Keep the stoop, seats and flower beds on the same small level plot as
// the house, blending the garden back into the hillside before the verge.
export function cottageGrade(r, x, z, edge, y) {
  const blend = (1 - smooth(2.35, r.apron ?? 6.45, outside(r, x, z))) * smooth(.9, 3.2, edge);
  return y + (r.padHeight - y) * blend;
}

function line(grid, seg, range) {
  const { a, b } = seg,
    ux = b.x - a.x,
    uz = b.z - a.z;
  grid.add(
    Math.min(a.x, b.x) - range,
    Math.min(a.z, b.z) - range,
    Math.max(a.x, b.x) + range,
    Math.max(a.z, b.z) + range,
    { ...seg, ux, uz, inv: 1 / Math.max(0.0001, ux * ux + uz * uz) },
  );
}

// Landmarks settle the heights before the trees go in. Index the earthworks
// separately because vegetation can still add reservations for ground cover.
export function bankProfile(ctx) {
  if (ctx.bankProfile) return ctx.bankProfile;
  const cuttings = spatialBins(20);
  for (const r of ctx.reservations) {
    if (r.padHeight !== undefined || r.cutHeight !== undefined)
      cuttings.add(r.x - r.sx - 12, r.z - r.sz - 12, r.x + r.sx + 12, r.z + r.sz + 12, r);
  }
  for (const ramp of ctx.grades ?? []) line(cuttings, { ...ramp, grade: true }, ramp.half + 4);
  // Cut a shelf into an uphill bank. Preserve the road and the downhill
  // side, where the model's stone foundation is already exposed.
  ctx.bankProfile = (x, z, edge, y) => {
    const plots = cuttings.at(x, z);
    if (!plots) return y;
    for (const r of plots) {
      if (r.grade) {
        const t = Math.max(0, Math.min(1, ((x - r.a.x) * r.ux + (z - r.a.z) * r.uz) * r.inv));
        const target = r.a.y + (r.b.y - r.a.y) * t;
        const blend = (1 - smooth(r.half, r.half + 3.8, segmentDistance(x, z, r))) * smooth(.9, 3.1, edge);
        y += (target - y) * blend;
        continue;
      }
      if (r.padHeight !== undefined) {
        y = cottageGrade(r, x, z, edge, y);
        continue;
      }
      if (y <= r.cutHeight) continue;
      const cut = (1 - smooth(2, 8, outside(r, x, z))) * smooth(.9, 3.2, edge);
      y -= cut * (y - r.cutHeight);
    }
    return y;
  };
  return ctx.bankProfile;
}

export function fieldMargins(ctx) {
  if (ctx.fieldMargins) return ctx.fieldMargins;
  const fences = spatialBins(10),
    paths = spatialBins(10),
    obstacles = spatialBins(14);
  for (const l of ctx.fences) line(fences, l, 3.0);
  for (const l of ctx.drives) line(paths, l, l.radius + 1.5);
  for (const r of ctx.reservations) {
    if (r.path) continue;
    const pad = r.bedrock ? 8 : r.cottage || r.lawn ? 5 : 0.7;
    obstacles.add(r.x - r.sx - pad, r.z - r.sz - pad, r.x + r.sx + pad, r.z + r.sz + pad, r);
  }
  ctx.fieldMargins = {
    cutBank: bankProfile(ctx),
    rockDistance(x, z) {
      let d = 8;
      for (const r of obstacles.at(x, z) ?? []) {
        if (!r.bedrock) continue;
        // A rounded corner keeps a damp apron wrapped around each buttress.
        const dx = Math.abs(x - r.x) - r.sx * 0.83,
          dz = Math.abs(z - r.z) - r.sz * 0.83;
        d = Math.min(d, Math.hypot(Math.max(0, dx), Math.max(0, dz)) + Math.min(0, Math.max(dx, dz)));
      }
      return d;
    },
    cottageDistance(x, z) {
      let d = 5;
      for (const r of obstacles.at(x, z) ?? []) {
        if (r.cottage) d = Math.min(d, outside(r, x, z) + 0.255);
      }
      return d;
    },
    lawnDistance(x, z) {
      let d = 5;
      for (const r of obstacles.at(x, z) ?? []) {
        if (r.lawn) d = Math.min(d, outside(r, x, z));
      }
      return d;
    },
    fenceDistance(x, z) {
      let d = 4;
      for (const l of fences.at(x, z) ?? []) d = Math.min(d, segmentDistance(x, z, l));
      return d;
    },
    clearance(x, z) {
      let d = 2;
      for (const l of paths.at(x, z) ?? []) d = Math.min(d, segmentDistance(x, z, l) - l.radius);
      for (const r of obstacles.at(x, z) ?? []) d = Math.min(d, outside(r, x, z) - (r.cottage ? 0.35 : 0));
      return d;
    },
  };
  return ctx.fieldMargins;
}
