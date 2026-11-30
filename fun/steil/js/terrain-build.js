/* Every static buffer of the ground, built once from the course and the DEM:
   the near tiles, the trail ribbon, the far rings, the grass data of the
   1 m tiles, the near field, the far-shadow mask and the scattered objects.

   A pure function, so the worker and the page's fallback run the same code
   and the result is the same bytes. It rebuilds track and ground itself
   from what it is given. Nothing here reads RENDER: the tier arrives as an
   argument.

   Layout of what comes out (all typed arrays, tile-local where a mesh):
   - position xyz is relative to (ox, 0, oz); y stays absolute (float32
     holds 2 km to a quarter millimetre).
   - aMat (Uint8 ×4, normalised): trail wear, bare stone (1 rock or scree
     tread, 0.5 loose), duff (forest litter), wetness.
   - aTrail (Float32 ×2): d / halfWidth and s of the nearest trail point;
     (100, 0) wherever the trail is more than about 30 m away, which is
     every tile coarser than 1 m.
   - aSink (Uint8 ×1, normalised): 1 on tile vertices inside the ribbon's
     footprint and on the ribbon's skirt vertices (already 0.3 m down).
   - aCover (Uint8 ×4, normalised), far mesh only: snow/ice, bare ground
     (0 soil, 0.5 scree, 1 rock), forest density, sun visibility × occlusion.
   - Skirt vertices are already lowered; they hang from every tile edge,
     both ribbon edges and its two ends, and every far ring edge, facing away
     from their own mesh. */
import { TERRAIN, SKY, GROUND } from './config.js';
import { buildTrack } from './track.js';
import { createGround } from './ground.js';
import { decodeDem, flatDem } from './dem.js';
import { scatterAll, PROP_KINDS } from './scatter.js';
import { noise2 } from './noise.js';
import { SURFACE_ID } from './surfaces.js';

const N = TERRAIN.cells;
const SIDE = N + 1;
const ROOT = N * TERRAIN.levels[TERRAIN.levels.length - 1].cell;
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const byte = (v) => Math.round(clamp01(v) * 255);
const now = () => globalThis.performance?.now?.() ?? Date.now();
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function buildTerrain({ course, demJson, demBuffer, tier, onProgress }) {
  const started = now();
  const progress = (stage, fraction) => onProgress?.(stage, fraction);
  const dem = demJson ? decodeDem(demJson, demBuffer) : flatDem({});
  const track = buildTrack(course);
  const real = createGround(track, dem);
  const calls = { height: 0, sample: 0, macro: 0, biomeAt: 0 };
  const ground = {
    ...real,
    height(x, z, hint) { calls.height++; return real.height(x, z, hint); },
    sample(x, z, hint, out) { calls.sample++; return real.sample(x, z, hint, out); },
    macro(x, z) { calls.macro++; return real.macro(x, z); },
    biomeAt(x, z, out) { calls.biomeAt++; return real.biomeAt(x, z, out); },
  };
  const { near } = ground;
  const spot = { s: 0, d: 0, dist: 0 };
  const frame = {};

  /* How far out the ribbon reaches on the side of `d` at `s` (and `frame`
     is left at s): the tread plus the blend beside it, cut short by the
     trail's reach, as far as the trail shapes the ground. */
  function footprint(s, d) {
    track.frameAt(s, frame);
    return Math.min(frame.halfWidth + GROUND.blend, d > 0 ? frame.reachL : frame.reachR);
  }

  /* ------------------------------------------------------------- near field */
  progress('near field', 0);
  const NC = TERRAIN.nearCell;
  const nf = {
    minX: NC * Math.floor(near.minX / NC), minZ: NC * Math.floor(near.minZ / NC), cell: NC, w: 0, h: 0,
  };
  nf.w = Math.ceil((near.maxX - nf.minX) / NC) + 1;
  nf.h = Math.ceil((near.maxZ - nf.minZ) / NC) + 1;
  nf.height = new Float32Array(nf.w * nf.h);
  for (let j = 0; j < nf.h; j++) {
    const z = nf.minZ + j * NC;
    for (let i = 0; i < nf.w; i++) nf.height[j * nf.w + i] = ground.height(nf.minX + i * NC, z, null);
  }
  const nfHeight = (x, z) => {
    const i = (x - nf.minX) / NC, j = (z - nf.minZ) / NC;
    if (i >= 0 && j >= 0 && i <= nf.w - 1 && j <= nf.h - 1 && i === Math.floor(i) && j === Math.floor(j)) {
      return nf.height[j * nf.w + i];
    }
    return i >= 0 && j >= 0 && i <= nf.w - 1 && j <= nf.h - 1 ? ground.height(x, z, null) : dem.at(x, z);
  };

  /* The cover on a coarser grid, for everything that does not need it at
     the metre: the near field's biome, coarse tile materials, the ribbon's
     verge. Channels: meadow, forest, rock, scree, snow, village, trees, grass, wet. */
  progress('cover', 0.15);
  const CC = TERRAIN.coverCell;
  const cg = { minX: CC * Math.floor(near.minX / CC), minZ: CC * Math.floor(near.minZ / CC) };
  cg.w = Math.ceil((near.maxX - cg.minX) / CC) + 2;
  cg.h = Math.ceil((near.maxZ - cg.minZ) / CC) + 2;
  const CH = 9;
  cg.data = new Float32Array(cg.w * cg.h * CH);
  {
    const b = {};
    for (let j = 0; j < cg.h; j++) {
      for (let i = 0; i < cg.w; i++) {
        ground.biomeAt(cg.minX + i * CC, cg.minZ + j * CC, b);
        const o = (j * cg.w + i) * CH;
        cg.data[o] = b.meadow; cg.data[o + 1] = b.forest; cg.data[o + 2] = b.rock;
        cg.data[o + 3] = b.scree; cg.data[o + 4] = b.snow; cg.data[o + 5] = b.village;
        cg.data[o + 6] = b.trees; cg.data[o + 7] = b.grass; cg.data[o + 8] = b.wet;
      }
    }
  }
  const coverOut = new Float64Array(CH);
  function coverAt(x, z) {
    let gx = (x - cg.minX) / CC, gz = (z - cg.minZ) / CC;
    gx = Math.min(Math.max(gx, 0), cg.w - 1.001);
    gz = Math.min(Math.max(gz, 0), cg.h - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
    const o00 = (j * cg.w + i) * CH, o10 = o00 + CH, o01 = o00 + cg.w * CH, o11 = o01 + CH;
    for (let k = 0; k < CH; k++) {
      const a = cg.data[o00 + k] + (cg.data[o10 + k] - cg.data[o00 + k]) * u;
      const c = cg.data[o01 + k] + (cg.data[o11 + k] - cg.data[o01 + k]) * u;
      coverOut[k] = a + (c - a) * v;
    }
    return coverOut;
  }
  nf.biome = new Uint8Array(nf.w * nf.h * 4);
  for (let j = 0; j < nf.h; j++) {
    for (let i = 0; i < nf.w; i++) {
      const c = coverAt(nf.minX + i * NC, nf.minZ + j * NC);
      const o = (j * nf.w + i) * 4;
      nf.biome[o] = byte(c[7]);
      nf.biome[o + 1] = byte(c[6]);
      nf.biome[o + 2] = byte(c[2] + c[3]);
      nf.biome[o + 3] = byte(c[8]);
    }
  }

  /* ------------------------------------------------------------- quadtree */
  progress('tiles', 0.3);
  const X0 = ROOT * Math.floor(near.minX / ROOT), X1 = ROOT * Math.ceil(near.maxX / ROOT);
  const Z0 = ROOT * Math.floor(near.minZ / ROOT), Z1 = ROOT * Math.ceil(near.maxZ / ROOT);
  // The centre line every 2 m, for the distance from a tile to the trail.
  const lineX = [], lineZ = [];
  for (let i = 0; i < track.count; i += 4) { lineX.push(track.x[i]); lineZ.push(track.z[i]); }
  function within(minX, minZ, size, reach) {
    const r2 = reach * reach;
    for (let k = 0; k < lineX.length; k++) {
      const dx = Math.max(minX - lineX[k], 0, lineX[k] - minX - size);
      const dz = Math.max(minZ - lineZ[k], 0, lineZ[k] - minZ - size);
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  }
  const placed = [];
  function divide(level, ox, oz) {
    const size = N * TERRAIN.levels[level].cell;
    if (level > 0 && within(ox, oz, size, TERRAIN.levels[level - 1].reach)) {
      const half = size / 2;
      for (const [dx, dz] of [[0, 0], [half, 0], [0, half], [half, half]]) divide(level - 1, ox + dx, oz + dz);
    } else {
      placed.push({ level, ox, oz });
    }
  }
  for (let oz = Z0; oz < Z1; oz += ROOT) for (let ox = X0; ox < X1; ox += ROOT) divide(TERRAIN.levels.length - 1, ox, oz);
  placed.sort((a, b) => a.level - b.level || a.oz - b.oz || a.ox - b.ox);

  /* ------------------------------------------------------------- tiles */
  /* Which 4 m cells of the near tiles are close enough to the line to need
     its coordinates: within the widest footprint (reach is at most 12 m)
     plus the distance at which the cover grid is clear of the trail. */
  const CLEAR = 1.5 * CC;
  const CLOSE = 4;
  const closeW = (X1 - X0) / CLOSE, closeH = (Z1 - Z0) / CLOSE;
  const close = new Uint8Array(closeW * closeH);
  {
    const radius = 12 + CLEAR + GROUND.blend + CLOSE * Math.SQRT2;
    const cells = Math.ceil(radius / CLOSE);
    for (let k = 0; k < lineX.length; k++) {
      const ci = Math.floor((lineX[k] - X0) / CLOSE), cj = Math.floor((lineZ[k] - Z0) / CLOSE);
      for (let j = Math.max(0, cj - cells); j <= Math.min(closeH - 1, cj + cells); j++) {
        for (let i = Math.max(0, ci - cells); i <= Math.min(closeW - 1, ci + cells); i++) {
          const dx = X0 + (i + 0.5) * CLOSE - lineX[k], dz = Z0 + (j + 0.5) * CLOSE - lineZ[k];
          if (dx * dx + dz * dz < radius * radius) close[j * closeW + i] = 1;
        }
      }
    }
  }
  const tiles = [];
  const level0 = placed.filter((t) => t.level === 0);
  const tileData = {
    layers: level0.length, size: SIDE,
    height: new Float32Array(level0.length * SIDE * SIDE * 4),
    tint: new Uint8Array(level0.length * SIDE * SIDE * 4),
    index: [],
  };
  const span = TERRAIN.normalSpan;
  const biome = {};
  const A = TERRAIN.albedo;
  const triangles = { near: 0, nearLow: 0, ribbon: 0, ribbonLow: 0, far: 0 };
  const perLevel = TERRAIN.levels.map(() => 0);

  for (let t = 0; t < placed.length; t++) {
    const { level, ox, oz } = placed[t];
    const cell = TERRAIN.levels[level].cell;
    const total = SIDE * SIDE + 4 * SIDE;
    const position = new Float32Array(total * 3);
    const normal = new Float32Array(total * 3);
    const aMat = new Uint8Array(total * 4);
    const aTrail = new Float32Array(total * 2);
    const aSink = new Uint8Array(total);
    // How far inside the ribbon's footprint each vertex is (≤ 0 outside).
    const inset = level === 0 ? new Float32Array(SIDE * SIDE) : null;
    perLevel[level]++;

    if (level === 0) {
      const layer = tileData.index.length;
      const b = span / cell;
      const W = SIDE + 2 * b;
      const hs = new Float64Array(W * W);
      for (let j = 0; j < W; j++) {
        for (let i = 0; i < W; i++) hs[j * W + i] = nfHeight(ox + (i - b) * cell, oz + (j - b) * cell);
      }
      let base = Infinity;
      for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) base = Math.min(base, hs[(j + b) * W + i + b]);
      base = Math.floor(base);
      tileData.index.push({ ox, oz, base, layer });
      for (let j = 0; j < SIDE; j++) {
        for (let i = 0; i < SIDE; i++) {
          const v = j * SIDE + i;
          const x = ox + i * cell, z = oz + j * cell;
          const y = hs[(j + b) * W + i + b];
          const gx = (hs[(j + b) * W + i + 2 * b] - hs[(j + b) * W + i]) / (2 * span);
          const gz = (hs[(j + 2 * b) * W + i + b] - hs[j * W + i + b]) / (2 * span);
          const k = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
          position[v * 3] = i * cell; position[v * 3 + 1] = y; position[v * 3 + 2] = j * cell;
          normal[v * 3] = -gx * k; normal[v * 3 + 1] = k; normal[v * 3 + 2] = -gz * k;

          /* Beside the trail the cover is asked for at the vertex: the grass
             stops at the tread's edge to the metre. Further out the cover
             grid is as good, once its nodes are clear of the trail too. */
          let into = -Infinity, wear = 0, exact = false;
          aTrail[v * 2] = 100;
          if (close[Math.floor((z - Z0) / CLOSE) * closeW + Math.floor((x - X0) / CLOSE)]) {
            track.locate(x, z, null, spot);
            const s = spot.s, d = spot.d;
            const limit = footprint(Math.min(Math.max(s, 0), track.length), d);
            const hw = frame.halfWidth;
            into = Math.min(limit - Math.abs(d), s, track.length - s);
            if (into > 0) wear = 1 - smoothstep(hw, limit, Math.abs(d));
            aTrail[v * 2] = d / hw;
            aTrail[v * 2 + 1] = s;
            const past = s < 0 ? -s : s > track.length ? s - track.length : 0;
            exact = Math.abs(d) < limit + CLEAR && past < GROUND.blend + CLEAR;
          }
          inset[v] = into;
          aSink[v] = into > 0 ? 255 : 0;
          if (exact) {
            ground.biomeAt(x, z, biome);
          } else {
            const c = coverAt(x, z);
            biome.meadow = c[0]; biome.forest = c[1]; biome.rock = c[2]; biome.scree = c[3]; biome.snow = c[4];
            biome.village = c[5]; biome.trees = c[6]; biome.grass = c[7]; biome.wet = c[8];
          }
          aMat[v * 4] = byte(wear);
          aMat[v * 4 + 1] = byte(biome.rock + biome.scree);
          aMat[v * 4 + 2] = byte(biome.forest);
          aMat[v * 4 + 3] = byte(biome.wet);

          const o = (layer * SIDE * SIDE + v) * 4;
          tileData.height[o] = y - base;
          tileData.height[o + 1] = normal[v * 3];
          tileData.height[o + 2] = normal[v * 3 + 2];
          tileData.height[o + 3] = biome.grass;
          const m = biome.meadow + biome.village;
          for (let c = 0; c < 3; c++) {
            const lin = m * A[0][c] + biome.forest * A[3][c] + biome.rock * A[4][c] + biome.scree * A[5][c] + biome.snow * 0.8;
            tileData.tint[o + c] = byte(toSrgb(lin));
          }
          tileData.tint[o + 3] = byte(biome.wet);
        }
      }
    } else {
      for (let j = 0; j < SIDE; j++) {
        for (let i = 0; i < SIDE; i++) {
          const v = j * SIDE + i;
          const x = ox + i * cell, z = oz + j * cell;
          const gx = (nfHeight(x + span, z) - nfHeight(x - span, z)) / (2 * span);
          const gz = (nfHeight(x, z + span) - nfHeight(x, z - span)) / (2 * span);
          const k = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
          position[v * 3] = i * cell; position[v * 3 + 1] = nfHeight(x, z); position[v * 3 + 2] = j * cell;
          normal[v * 3] = -gx * k; normal[v * 3 + 1] = k; normal[v * 3 + 2] = -gz * k;
          aTrail[v * 2] = 100;
          const c = coverAt(x, z);
          aMat[v * 4 + 1] = byte(c[2] + c[3]);
          aMat[v * 4 + 2] = byte(c[1]);
          aMat[v * 4 + 3] = byte(c[8]);
        }
      }
    }

    // Skirts: each edge's vertices again, lowered, in order round the tile.
    const edges = [
      { at: (k) => k, out: [0, -1] },
      { at: (k) => k * SIDE + N, out: [1, 0] },
      { at: (k) => N * SIDE + N - k, out: [0, 1] },
      { at: (k) => (N - k) * SIDE, out: [-1, 0] },
    ];
    const drop = TERRAIN.skirt[level];
    edges.forEach((edge, e) => {
      for (let k = 0; k < SIDE; k++) {
        const from = edge.at(k), to = SIDE * SIDE + e * SIDE + k;
        copyVertex(from, to, position, normal, aMat, aTrail, aSink);
        position[to * 3 + 1] -= drop;
      }
    });

    const keep = (step) => (a, b, c) => !(inset && inset[a] > step && inset[b] > step && inset[c] > step);
    const index = gridIndex(1, keep(cell), edges, position);
    const tile = { level, ox, oz, position, normal, aMat, aTrail, aSink, index };
    triangles.near += index.length / 3;
    if (level === 0) {
      tile.index2 = gridIndex(2, keep(2 * cell), edges, position);
      triangles.nearLow += tile.index2.length / 3;
    }
    tiles.push(tile);
    if (t % 16 === 0) progress('tiles', 0.3 + 0.3 * t / placed.length);
  }

  /* ------------------------------------------------------------- ribbon */
  progress('ribbon', 0.6);
  const RB = TERRAIN.ribbon;
  let widest = 0;
  for (let i = 0; i < track.count; i++) widest = Math.max(widest, track.halfWidth[i]);
  const nT = Math.ceil(widest / RB.tread);
  const perSide = nT + RB.verge.length;
  const W = 2 * perSide + 1;
  const segments = Math.max(1, Math.round(track.length / RB.segment));
  const rows = Math.max(RB.lowRows, Math.round(track.length / segments / RB.along / RB.lowRows) * RB.lowRows);
  const ds = track.length / (segments * rows);
  // Low LOD columns: every lowCols-th across the tread, the tread edges, every other verge column, the outer edges.
  const lowColumns = [];
  for (let c = 0; c < W; c++) {
    const k = Math.abs(c - perSide);
    const verge = k - nT;
    if (k <= nT ? k % RB.lowCols === 0 || k === nT : verge % 2 === 0 || k === perSide) lowColumns.push(c);
  }
  const ribbon = [];
  const hint = { s: 0 };
  const smp = {};
  const ribFrame = {};
  for (let g = 0; g < segments; g++) {
    const first = g === 0, last = g === segments - 1;
    const R1 = rows + 1;
    const total = R1 * W + 2 * R1 + (first ? W : 0) + (last ? W : 0);
    const position = new Float32Array(total * 3);
    const normal = new Float32Array(total * 3);
    const aMat = new Uint8Array(total * 4);
    const aTrail = new Float32Array(total * 2);
    const aSink = new Uint8Array(total);
    track.frameAt((g + 0.5) * rows * ds, ribFrame);
    const ox = Math.round(ribFrame.x), oz = Math.round(ribFrame.z);
    for (let r = 0; r < R1; r++) {
      const s = (g * rows + r) * ds;
      track.frameAt(s, ribFrame);
      const hw = ribFrame.halfWidth;
      const limL = Math.min(hw + GROUND.blend, ribFrame.reachL), limR = Math.min(hw + GROUND.blend, ribFrame.reachR);
      for (let c = 0; c < W; c++) {
        const k = c - perSide, a = Math.abs(k);
        const lim = k > 0 ? limL : limR;
        const off = a <= nT ? hw * a / nT : hw + (lim - hw) * RB.verge[a - nT - 1];
        const d = k < 0 ? -off : off;
        const x = ribFrame.x + d * ribFrame.lx, z = ribFrame.z + d * ribFrame.lz;
        ground.sample(x, z, hint, smp);
        const v = r * W + c;
        position[v * 3] = x - ox; position[v * 3 + 1] = smp.y; position[v * 3 + 2] = z - oz;
        normal[v * 3] = smp.nx; normal[v * 3 + 1] = smp.ny; normal[v * 3 + 2] = smp.nz;
        aTrail[v * 2] = d / hw;
        aTrail[v * 2 + 1] = s;
        // A grass tread is grass ridden short, so half worn.
        const tread = smp.trail >= 0.5 ? smp.surface : ribFrame.surface;
        const cov = coverAt(x, z);
        const trail = smp.trail;
        const stone = tread === SURFACE_ID.rock || tread === SURFACE_ID.scree ? 1 : tread === SURFACE_ID.loose ? 0.5 : 0;
        aMat[v * 4] = byte(trail * (tread === SURFACE_ID.grass ? 0.5 : 1));
        aMat[v * 4 + 1] = byte(trail * stone + (1 - trail) * (cov[2] + cov[3]));
        aMat[v * 4 + 2] = byte(trail * (tread === SURFACE_ID.duff ? 1 : 0) + (1 - trail) * cov[1]);
        aMat[v * 4 + 3] = byte(cov[8]);
      }
    }
    // Skirts down both edges, then across the ends of the whole ribbon.
    const edges = [
      { at: (k) => k * W, n: R1, side: true },
      { at: (k) => (R1 - 1 - k) * W + W - 1, n: R1, side: true },
    ];
    if (first) edges.push({ at: (k) => W - 1 - k, n: W });
    if (last) edges.push({ at: (k) => (R1 - 1) * W + k, n: W });
    let next = R1 * W;
    for (const edge of edges) {
      edge.skirt = next;
      for (let k = 0; k < edge.n; k++) {
        copyVertex(edge.at(k), next, position, normal, aMat, aTrail, aSink);
        position[next * 3 + 1] -= RB.skirt;
        aSink[next] = 255;
        next++;
      }
    }
    const allColumns = Array.from({ length: W }, (_, c) => c);
    const allRows = Array.from({ length: R1 }, (_, r) => r);
    const lowRows = allRows.filter((r) => r % RB.lowRows === 0);
    const index = ribbonIndex(allRows, allColumns, W, R1, edges, position);
    const indexLow = ribbonIndex(lowRows, lowColumns, W, R1, edges, position);
    triangles.ribbon += index.length / 3;
    triangles.ribbonLow += indexLow.length / 3;
    ribbon.push({ ox, oz, position, normal, aMat, aTrail, aSink, index, indexLow });
  }

  /* ------------------------------------------------------------- scatter */
  progress('scatter', 0.72);
  const scattered = scatterAll(ground, track);

  /* ------------------------------------------------------------- far mesh */
  progress('far', 0.8);
  const far = buildFar(dem, { minX: X0, maxX: X1, minZ: Z0, maxZ: Z1 }, TERRAIN.far.rings[tier === 'low' ? 'low' : 'high']);
  for (const sector of far) triangles.far += sector.index.length / 3;

  /* ------------------------------------------------------------- far shadow */
  progress('shadow', 0.9);
  const { farShadow, farRect } = buildFarShadow(ground, dem, near, scattered);

  const ms = now() - started;
  progress('done', 1);
  return {
    tiles, ribbon, far, tileData,
    nearField: { minX: nf.minX, minZ: nf.minZ, cell: NC, w: nf.w, h: nf.h, height: nf.height, biome: nf.biome },
    farShadow, farRect,
    scattered,
    stats: {
      tiles: perLevel, triangles,
      heightCalls: calls.height + 5 * calls.sample,
      calls,
      ms,
    },
  };
}

function copyVertex(from, to, position, normal, aMat, aTrail, aSink) {
  for (let k = 0; k < 3; k++) {
    position[to * 3 + k] = position[from * 3 + k];
    normal[to * 3 + k] = normal[from * 3 + k];
  }
  for (let k = 0; k < 4; k++) aMat[to * 4 + k] = aMat[from * 4 + k];
  aTrail[to * 2] = aTrail[from * 2];
  aTrail[to * 2 + 1] = aTrail[from * 2 + 1];
  aSink[to] = aSink[from];
}

/* Two triangles per quad (a b / c d, a at the lowest i and j) with the
   diagonal alternating in a checkerboard, so long slopes show no grain. */
function pushQuad(out, a, b, c, d, flip, keep) {
  if (flip) {
    if (keep(a, c, d)) out.push(a, c, d);
    if (keep(a, d, b)) out.push(a, d, b);
  } else {
    if (keep(a, c, b)) out.push(a, c, b);
    if (keep(b, c, d)) out.push(b, c, d);
  }
}

/* A skirt strip between edge vertices e[k] and their lowered copies s[k],
   wound to face away from the mesh: the winding is checked against the
   outward direction on the first quad. */
function pushSkirt(out, e, s, position, outX, outZ) {
  const ax = position[e[1] * 3] - position[e[0] * 3], ay = position[e[1] * 3 + 1] - position[e[0] * 3 + 1];
  const az = position[e[1] * 3 + 2] - position[e[0] * 3 + 2];
  const bx = position[s[0] * 3] - position[e[0] * 3], by = position[s[0] * 3 + 1] - position[e[0] * 3 + 1];
  const bz = position[s[0] * 3 + 2] - position[e[0] * 3 + 2];
  // Normal of (e0, e1, s0) is a × b.
  const nx = ay * bz - az * by, nz = ax * by - ay * bx;
  const forward = nx * outX + nz * outZ > 0;
  for (let k = 0; k + 1 < e.length; k++) {
    if (forward) out.push(e[k], e[k + 1], s[k], e[k + 1], s[k + 1], s[k]);
    else out.push(e[k], s[k], e[k + 1], e[k + 1], s[k], s[k + 1]);
  }
}

function toIndex(list, vertices) {
  return vertices > 65535 ? Uint32Array.from(list) : Uint16Array.from(list);
}

function gridIndex(step, keep, edges, position) {
  const out = [];
  for (let j = 0; j < N; j += step) {
    for (let i = 0; i < N; i += step) {
      const a = j * SIDE + i, b = a + step, c = a + step * SIDE, d = c + step;
      pushQuad(out, a, b, c, d, ((i + j) / step) % 2 === 1, keep);
    }
  }
  edges.forEach((edge, e) => {
    const top = [], low = [];
    for (let k = 0; k < SIDE; k += step) { top.push(edge.at(k)); low.push(SIDE * SIDE + e * SIDE + k); }
    pushSkirt(out, top, low, position, edge.out[0], edge.out[1]);
  });
  return toIndex(out, SIDE * SIDE + 4 * SIDE);
}

function ribbonIndex(rows, columns, W, R1, edges, position) {
  const out = [];
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let c = 0; c + 1 < columns.length; c++) {
      const a = rows[r] * W + columns[c], b = rows[r] * W + columns[c + 1];
      const e = rows[r + 1] * W + columns[c], f = rows[r + 1] * W + columns[c + 1];
      // Columns run right to left and rows forward, so (a, e, b) faces up.
      out.push(a, e, b, b, e, f);
    }
  }
  const lastRow = rows[rows.length - 1];
  for (const edge of edges) {
    const top = [], low = [];
    for (let k = 0; k < edge.n; k++) {
      const v = edge.at(k);
      const r = Math.floor(v / W), c = v % W;
      // The side skirts follow the kept rows, the end skirts the kept columns.
      if (edge.side ? rows.includes(r) : columns.includes(c) && (r === 0 || r === lastRow)) {
        top.push(v);
        low.push(edge.skirt + k);
      }
    }
    if (top.length < 2) continue;
    // Away from the ribbon: from its middle vertex out through this edge.
    const mid = Math.floor(R1 / 2) * W + Math.floor(W / 2);
    const m = top[Math.floor(top.length / 2)];
    pushSkirt(out, top, low, position, position[m * 3] - position[mid * 3], position[m * 3 + 2] - position[mid * 3 + 2]);
  }
  return toIndex(out, position.length / 3);
}

/* ----------------------------------------------------------------- far mesh */

/* What the far cover holds at a point of the DEM, from height and slope,
   on the same lines as ground.js's biome. */
function farCover(x, z, y, slope, out) {
  const B = GROUND.biome;
  const broad = noise2(x / B.patch, z / B.patch, 301);
  const clump = noise2(x / B.clump, z / B.clump, 302);
  const line = y + (broad - 0.5) * 2 * B.wander;
  const snow = Math.max(smoothstep(B.snowLine - B.blur, B.snowLine + B.blur, line)
    * (1 - smoothstep(0.7 * TERRAIN.cover.snowSlope, TERRAIN.cover.snowSlope, slope)),
  smoothstep(TERRAIN.cover.glacier - B.blur, TERRAIN.cover.glacier + B.blur, line) * (1 - smoothstep(1.4, 2, slope)));
  const rock = smoothstep(B.rockSlope[0], B.rockSlope[1], slope);
  const scree = smoothstep(B.screeSlope[0], B.screeSlope[1], slope);
  const forest = smoothstep(B.forestFloor - B.blur, B.forestFloor + B.blur, line)
    * (1 - smoothstep(B.treeLine - B.blur, B.treeLine + B.blur, line))
    * (1 - smoothstep(B.forestSlope[0], B.forestSlope[1], slope))
    * smoothstep(B.clearing - 0.1, B.clearing + 0.1, 0.7 * broad + 0.3 * clump);
  out[0] = snow;
  out[1] = (1 - snow) * Math.min(1, rock + 0.5 * scree * (1 - rock));
  out[2] = (1 - snow) * (1 - rock) * (1 - scree) * forest * (0.55 + 0.45 * clump);
  return out;
}

const SUN = SKY.sunDir;
const SUN_FLAT = Math.hypot(SUN[0], SUN[2]);
const SUN_UX = SUN[0] / SUN_FLAT, SUN_UZ = SUN[2] / SUN_FLAT;
const SUN_TAN = SUN[1] / SUN_FLAT;

/* Highest point of the DEM, so a horizon march can stop once its ray is
   above everything. */
function demTop(dem) {
  if (dem.heights) {
    let top = -Infinity;
    for (let i = 0; i < dem.heights.length; i++) top = Math.max(top, dem.heights[i]);
    return top;
  }
  const last = dem.originX + (dem.size - 1) * dem.cell;
  let top = -Infinity;
  for (const x of [dem.originX, last]) for (const z of [dem.originZ, dem.originZ + (dem.size - 1) * dem.cell]) top = Math.max(top, dem.at(x, z));
  return top;
}

/* Sun visibility at a point, marching `height` toward the sun out to
   `reach`, the shadow's edge softened over TERRAIN.farShadow.soft. */
function sunVisibility(height, x, z, y0, reach, top, start) {
  let worst = -Infinity;
  for (let t = start; t < reach; t = t * 1.15 + 2) {
    if (y0 + t * SUN_TAN > top) break;
    const slope = (height(x + t * SUN_UX, z + t * SUN_UZ) - y0) / t;
    if (slope > worst) worst = slope;
  }
  const soft = TERRAIN.farShadow.soft;
  return 1 - smoothstep(-soft, soft, Math.atan(worst) - Math.atan(SUN_TAN));
}

function buildFar(dem, hole, rings) {
  const extentMinX = dem.originX, extentMaxX = dem.originX + (dem.size - 1) * dem.cell;
  const extentMinZ = dem.originZ, extentMaxZ = dem.originZ + (dem.size - 1) * dem.cell;
  const top = demTop(dem);
  const cx = 0.5 * (hole.minX + hole.maxX), cz = 0.5 * (hole.minZ + hole.maxZ);
  const skirt = TERRAIN.far.skirt;
  const cov = new Float64Array(3);
  const parts = [];

  // Node coordinates along one axis of a ring: the cell multiples, its
  // boundaries, and no sliver cells beside the boundaries.
  function axis(min, max, innerMin, innerMax, cell) {
    const fixed = [min, max, innerMin, innerMax].filter((v) => v >= min && v <= max);
    const list = [...fixed];
    for (let v = Math.ceil(min / cell) * cell; v <= max; v += cell) {
      if (fixed.every((f) => Math.abs(f - v) > cell / 3)) list.push(v);
    }
    return [...new Set(list)].sort((a, b) => a - b);
  }

  let inner = { ...hole };
  for (let r = 0; r < rings.length; r++) {
    const [cell, reach] = rings[r];
    // A square `reach` either side of the course's middle, and never less than a cell outside the ring within.
    const outer = {
      minX: Math.max(extentMinX, Math.floor(Math.min(cx - reach, inner.minX - cell) / cell) * cell),
      maxX: Math.min(extentMaxX, Math.ceil(Math.max(cx + reach, inner.maxX + cell) / cell) * cell),
      minZ: Math.max(extentMinZ, Math.floor(Math.min(cz - reach, inner.minZ - cell) / cell) * cell),
      maxZ: Math.min(extentMaxZ, Math.ceil(Math.max(cz + reach, inner.maxZ + cell) / cell) * cell),
    };
    if (outer.minX >= inner.minX && outer.maxX <= inner.maxX && outer.minZ >= inner.minZ && outer.maxZ <= inner.maxZ) break;
    const xs = axis(outer.minX, outer.maxX, inner.minX, inner.maxX, cell);
    const zs = axis(outer.minZ, outer.maxZ, inner.minZ, inner.maxZ, cell);
    const insideHole = (x, z) => x > inner.minX && x < inner.maxX && z > inner.minZ && z < inner.maxZ;
    const lastRing = r === rings.length - 1;

    const vertex = (part, i, j, lower) => {
      const key = (lower ? 1 : 0) + 2 * (i + xs.length * (j + zs.length * r));
      let v = part.map.get(key);
      if (v !== undefined) return v;
      if (lower) {
        // A skirt vertex: its top one, dropped.
        const o = vertex(part, i, j) * 10;
        v = part.verts.length / 10;
        part.verts.push(...part.verts.slice(o, o + 10));
        part.verts[v * 10 + 1] -= skirt;
        part.map.set(key, v);
        return v;
      }
      const x = xs[i], z = zs[j];
      const y = dem.at(x, z);
      const e = 0.5 * cell;
      const gx = (dem.at(x + e, z) - dem.at(x - e, z)) / (2 * e);
      const gz = (dem.at(x, z + e) - dem.at(x, z - e)) / (2 * e);
      const k = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      farCover(x, z, y, Math.hypot(gx, gz), cov);
      const sun = sunVisibility(dem.at, x, z, y + 2, 6000, top, cell);
      const around = 0.25 * (dem.at(x + 2 * cell, z) + dem.at(x - 2 * cell, z) + dem.at(x, z + 2 * cell) + dem.at(x, z - 2 * cell));
      const occlusion = 1 - 0.5 * smoothstep(0, 0.25, (around - y) / (2 * cell));
      v = part.verts.length / 10;
      part.verts.push(x, y, z, -gx * k, k, -gz * k, cov[0], cov[1], cov[2], sun * occlusion);
      part.map.set(key, v);
      return v;
    };
    /* Each ring is cut into square chunks of `chunk` cells, aligned to the
       world origin. The renderer draws them all in one batch and culls
       each against the view, so a chunk is what the frustum keeps or drops:
       from any point of the course most of the ring lies behind or beside
       the camera. */
    const span = cell * TERRAIN.far.chunk;
    const chunks = new Map();
    const chunkOf = (x, z) => {
      const key = `${Math.floor(x / span)},${Math.floor(z / span)}`;
      let part = chunks.get(key);
      if (!part) {
        part = { verts: [], index: [], map: new Map() };
        chunks.set(key, part);
        parts.push(part);
      }
      return part;
    };
    for (let j = 0; j + 1 < zs.length; j++) {
      for (let i = 0; i + 1 < xs.length; i++) {
        const mx = 0.5 * (xs[i] + xs[i + 1]), mz = 0.5 * (zs[j] + zs[j + 1]);
        if (insideHole(mx, mz)) continue;
        const part = chunkOf(mx, mz);
        const a = vertex(part, i, j), b = vertex(part, i + 1, j);
        const c = vertex(part, i, j + 1), d = vertex(part, i + 1, j + 1);
        pushQuad(part.index, a, b, c, d, (i + j) % 2 === 1, () => true);
        // Skirts on cell sides that lie on the ring's inner or outer edge.
        const onInner = (x0, z0, x1, z1) => (z0 === z1
          ? (z0 === inner.minZ || z0 === inner.maxZ) && 0.5 * (x0 + x1) > inner.minX && 0.5 * (x0 + x1) < inner.maxX
          : (x0 === inner.minX || x0 === inner.maxX) && 0.5 * (z0 + z1) > inner.minZ && 0.5 * (z0 + z1) < inner.maxZ);
        const onOuter = (x0, z0, x1, z1) => !lastRing && (z0 === z1
          ? z0 === outer.minZ || z0 === outer.maxZ
          : x0 === outer.minX || x0 === outer.maxX);
        for (const [i0, j0, i1, j1] of [[i, j, i + 1, j], [i + 1, j, i + 1, j + 1], [i + 1, j + 1, i, j + 1], [i, j + 1, i, j]]) {
          const x0 = xs[i0], z0 = zs[j0], x1 = xs[i1], z1 = zs[j1];
          if (!onInner(x0, z0, x1, z1) && !onOuter(x0, z0, x1, z1)) continue;
          const e0 = vertex(part, i0, j0), e1 = vertex(part, i1, j1);
          const s0 = vertex(part, i0, j0, true), s1 = vertex(part, i1, j1, true);
          // (e0, e1, s0) faces along (ez, −ex); it should face away from this cell.
          const outX = 0.5 * (x0 + x1) - mx, outZ = 0.5 * (z0 + z1) - mz;
          if ((z1 - z0) * outX - (x1 - x0) * outZ > 0) part.index.push(e0, e1, s0, e1, s1, s0);
          else part.index.push(e0, s0, e1, e1, s0, s1);
        }
      }
    }
    inner = outer;
  }

  return parts.filter((part) => part.index.length).map((part) => {
    const count = part.verts.length / 10;
    let sx = 0, sz = 0;
    for (let v = 0; v < count; v++) { sx += part.verts[v * 10]; sz += part.verts[v * 10 + 2]; }
    const ox = Math.round(sx / count), oz = Math.round(sz / count);
    const position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
    const aCover = new Uint8Array(count * 4);
    for (let v = 0; v < count; v++) {
      const o = v * 10;
      position[v * 3] = part.verts[o] - ox; position[v * 3 + 1] = part.verts[o + 1]; position[v * 3 + 2] = part.verts[o + 2] - oz;
      normal[v * 3] = part.verts[o + 3]; normal[v * 3 + 1] = part.verts[o + 4]; normal[v * 3 + 2] = part.verts[o + 5];
      for (let k = 0; k < 4; k++) aCover[v * 4 + k] = byte(part.verts[o + 6 + k]);
    }
    return { ox, oz, position, normal, aCover, index: toIndex(part.index, count) };
  });
}

/* ----------------------------------------------------------------- far shadow */

function buildFarShadow(ground, dem, near, scattered) {
  const FS = TERRAIN.farShadow;
  const size = FS.size;
  const L = Math.max(near.maxX - near.minX, near.maxZ - near.minZ);
  const minX = 0.5 * (near.minX + near.maxX) - L / 2, minZ = 0.5 * (near.minZ + near.maxZ) - L / 2;
  const farRect = [minX, minZ, L, L];

  // The mountain on the march grid, then the horizon of every grid point.
  const G = FS.grid;
  const gw = Math.ceil(L / G) + 1;
  const macro = new Float32Array(gw * gw);
  let top = -Infinity;
  for (let j = 0; j < gw; j++) {
    for (let i = 0; i < gw; i++) {
      const y = ground.macro(minX + i * G, minZ + j * G);
      macro[j * gw + i] = y;
      if (y > top) top = y;
    }
  }
  top = Math.max(top, demTop(dem));
  const height = (x, z) => {
    const gx = (x - minX) / G, gz = (z - minZ) / G;
    if (gx < 0 || gz < 0 || gx >= gw - 1 || gz >= gw - 1) return dem.at(x, z);
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
    const o = j * gw + i;
    const a = macro[o] + (macro[o + 1] - macro[o]) * u;
    const b = macro[o + gw] + (macro[o + gw + 1] - macro[o + gw]) * u;
    return a + (b - a) * v;
  };
  const visible = new Float32Array(gw * gw);
  for (let j = 0; j < gw; j++) {
    for (let i = 0; i < gw; i++) {
      const x = minX + i * G, z = minZ + j * G;
      // Half a metre up, so the bilinear surface does not shade itself.
      visible[j * gw + i] = sunVisibility(height, x, z, macro[j * gw + i] + 0.5, FS.reach, top, G);
    }
  }

  const texel = L / size;
  const out = new Uint8Array(size * size * 2);
  const blob = new Float32Array(size * size).fill(1);

  // Caster blobs: an ellipse down-sun from each base, half the shadow's length from it.
  const cot = 1 / SUN_TAN;
  const dx = -SUN_UX, dz = -SUN_UZ;
  function splat(x, z, h, radius, opacity) {
    const half = 0.5 * h * cot;
    const along = half + 0.5 * radius, across = radius;
    const cx = x + half * dx, cz = z + half * dz;
    const ex = Math.abs(along * dx) + Math.abs(across * dz), ez = Math.abs(along * dz) + Math.abs(across * dx);
    const i0 = Math.max(0, Math.floor((cx - ex - minX) / texel)), i1 = Math.min(size - 1, Math.ceil((cx + ex - minX) / texel));
    const j0 = Math.max(0, Math.floor((cz - ez - minZ) / texel)), j1 = Math.min(size - 1, Math.ceil((cz + ez - minZ) / texel));
    for (let j = j0; j <= j1; j++) {
      const pz = minZ + (j + 0.5) * texel - cz;
      for (let i = i0; i <= i1; i++) {
        const px = minX + (i + 0.5) * texel - cx;
        const a = (px * dx + pz * dz) / along, c = (px * dz - pz * dx) / across;
        const q = a * a + c * c;
        if (q < 1) blob[j * size + i] *= 1 - opacity * (1 - smoothstep(0.55, 1, q));
      }
    }
  }
  const C = TERRAIN.casters;
  for (const set of [scattered.trees, scattered.farTrees]) {
    for (let k = 0; k < set.count; k++) {
      const [h, r, o] = C.trees[set.kind[k]];
      splat(set.x[k], set.z[k], h * set.scale[k], r * set.scale[k], o);
    }
  }
  const rocks = scattered.rocks;
  for (let k = 0; k < rocks.count; k++) {
    splat(rocks.x[k], rocks.z[k], TERRAIN.rocks[rocks.kind[k]][0] * rocks.scale[k], rocks.r[k], C.rockOpacity);
  }
  const props = scattered.props;
  for (let k = 0; k < props.count; k++) {
    const caster = C[PROP_KINDS[props.kind[k]]];
    if (caster) splat(props.x[k], props.z[k], caster[0], caster[1], caster[2]);
  }

  for (let j = 0; j < size; j++) {
    const gz = ((j + 0.5) * texel) / G;
    const jj = Math.min(Math.floor(gz), gw - 2), v = gz - jj;
    for (let i = 0; i < size; i++) {
      const gx = ((i + 0.5) * texel) / G;
      const ii = Math.min(Math.floor(gx), gw - 2), u = gx - ii;
      const o = jj * gw + ii;
      const a = visible[o] + (visible[o + 1] - visible[o]) * u;
      const b = visible[o + gw] + (visible[o + gw + 1] - visible[o + gw]) * u;
      const p = (j * size + i) * 2;
      out[p] = byte(a + (b - a) * v);
      out[p + 1] = byte(blob[j * size + i]);
    }
  }
  return { farShadow: out, farRect };
}

/* Every ArrayBuffer in a result, once each, for postMessage. */
export function transferList(result) {
  const buffers = new Set();
  const walk = (value) => {
    if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(result);
  return [...buffers];
}
