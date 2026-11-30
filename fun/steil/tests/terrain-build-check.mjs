// Run from fun/steil: node tests/terrain-build-check.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { createGround } from '../js/ground.js';
import { decodeDem, flatDem } from '../js/dem.js';
import { GROUND, RENDER, SKY, TERRAIN } from '../js/config.js';
import { buildTerrain, transferList } from '../js/terrain-build.js';

// mulberry32: the checks must fail the same way twice.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* A 2.5 km course of the same kind: straights and alternating corners down
   the fall line, every biome, berms in the corners and a jump or two. */
function longCourse() {
  const random = seeded(7);
  const biomes = ['meadow', 'forest', 'meadow', 'rock', 'forest', 'meadow'];
  const segments = [], features = [];
  let s = 0, side = 1, section = 0;
  while (s < 2500) {
    const straight = 30 + 50 * random();
    const halfWidth = 1.8 + 1.5 * random();
    const segment = { len: straight, k: 0, grade: 0.14 + 0.08 * random(), halfWidth, bank: 0, surface: random() < 0.5 ? 'hardpack' : 'loose' };
    if (s >= section * 420) {
      segment.section = { id: `section-${section}`, name: `Section ${section}`, biome: biomes[section % biomes.length] };
      section++;
    }
    segments.push(segment);
    if (random() < 0.3) features.push({ type: 'roller', s0: s + 8, s1: s + 13, height: 0.4 });
    s += straight;
    const radius = 9 + 12 * random(), turn = (50 + 50 * random()) * Math.PI / 180;
    const len = radius * turn;
    segments.push({ len, k: side / radius, grade: 0.12, halfWidth, bank: 0, surface: 'berm' });
    features.push({ type: 'berm', s0: s - 2, s1: s + len + 4, side: -side, height: 0.8 });
    s += len;
    side = -side;
  }
  return {
    ...COURSE, segments, features,
    props: [{ kind: 'startHut', s: 0, d: 0, yaw: 0 }, { kind: 'chalet', s: 900, d: -16, yaw: 0 }, { kind: 'finishArch', s, d: 0, yaw: 0 }],
  };
}

/* A real-format DEM: the flat test slope with a ridge 120 m high running
   north to south at x = ridgeX, encoded as dem.bin bytes. */
function ridgeDem(ridgeX) {
  const json = { size: 1024, cell: 20, originX: -10240, originZ: -10240, base: 800, scale: 0.05, sunDir: SKY.sunDir };
  const words = new Uint16Array(json.size * json.size);
  for (let j = 0; j < json.size; j++) {
    for (let i = 0; i < json.size; i++) {
      const x = json.originX + i * json.cell, z = json.originZ + j * json.cell;
      const y = 2050 - 0.17 * z + 120 * Math.exp(-(((x - ridgeX) / 40) ** 2));
      words[j * json.size + i] = Math.max(0, Math.min(65535, Math.round((y - json.base) / json.scale)));
    }
  }
  return { json, buffer: words.buffer };
}

const demPath = new URL('../assets/terrain/dem.json', import.meta.url);
const realDem = existsSync(demPath);
let demJson = null, demBuffer = null;
if (realDem) {
  demJson = JSON.parse(readFileSync(demPath, 'utf8'));
  demBuffer = readFileSync(new URL('../assets/terrain/dem.bin', import.meta.url)).buffer;
  // The baked lighting and the live sun are one sun.
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(demJson.sunDir[k] - SKY.sunDir[k]) <= 1e-3, `dem.json sunDir ${demJson.sunDir} vs SKY ${SKY.sunDir}`);
}

/* ----------------------------------------------------------------- builds */
/* The box this runs on is shared with Blender bakes and software-GL
   browsers, so a build is timed by the CPU it used as well as by the clock,
   and held to the smaller. */
function timed(build) {
  const cpu = process.cpuUsage();
  const result = build();
  const used = process.cpuUsage(cpu);
  return { result, ms: Math.min(result.stats.ms, (used.user + used.system) / 1000) };
}
const stages = [];
const { result, ms: courseMs } = timed(() => buildTerrain({ course: COURSE, demJson, demBuffer, tier: 'high', onProgress: (stage, fraction) => stages.push([stage, fraction]) }));
assert.ok(courseMs < 8000, `buildTerrain took ${courseMs.toFixed(0)} ms on the course`);
assert.equal(stages[stages.length - 1][0], 'done');
for (let k = 1; k < stages.length; k++) assert.ok(stages[k][1] >= stages[k - 1][1], 'progress runs forward');

const synthetic = longCourse();
const { result: long, ms: longMs } = timed(() => buildTerrain({ course: synthetic, tier: 'high' }));
assert.ok(longMs < 8000, `buildTerrain took ${longMs.toFixed(0)} ms on a 2.5 km course`);

const track = buildTrack(COURSE);
const ground = createGround(track, realDem ? decodeDem(demJson, demBuffer) : flatDem({}));

/* ----------------------------------------------------------------- determinism */
function digest(value) {
  let h = 0x811c9dc5;
  for (const buffer of transferList(value)) {
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 7) h = Math.imul(h ^ bytes[i], 0x01000193);
    h = Math.imul(h ^ bytes.length, 0x01000193);
  }
  return h >>> 0;
}
const again = buildTerrain({ course: COURSE, demJson, demBuffer, tier: 'high' });
assert.equal(digest(again), digest(result), 'two builds of the same course are the same bytes');

/* ----------------------------------------------------------------- shapes */
function checkShapes(r, t) {
  const levels = TERRAIN.levels.length;
  const side = TERRAIN.cells + 1;
  for (const tile of r.tiles) {
    const n = tile.position.length / 3;
    assert.equal(n, side * side + 4 * side);
    for (const [name, size] of [['normal', 3], ['aMat', 4], ['aTrail', 2], ['aSink', 1]]) assert.equal(tile[name].length, n * size, name);
    assert.ok(tile.level >= 0 && tile.level < levels);
    assert.equal(tile.level === 0, !!tile.index2, 'only 1 m tiles carry the 2 m LOD');
    for (let v = 0; v < n; v++) assert.ok(Number.isFinite(tile.position[v * 3 + 1]) && Number.isFinite(tile.normal[v * 3 + 1]));
    if (tile.level > 0) assert.ok(tile.aSink.every((v) => v === 0), 'coarse tiles never sink');
    // Tile-local: no vertex more than a tile from its origin.
    const size = TERRAIN.cells * TERRAIN.levels[tile.level].cell;
    for (let v = 0; v < n; v++) assert.ok(tile.position[v * 3] >= 0 && tile.position[v * 3] <= size && tile.position[v * 3 + 2] >= 0 && tile.position[v * 3 + 2] <= size);
  }
  for (const segment of r.ribbon) {
    const n = segment.position.length / 3;
    for (const name of ['index', 'indexLow']) assert.ok(segment[name].every((v) => v < n), name);
    assert.ok(segment.indexLow.length < segment.index.length / 3, 'the low ribbon LOD is coarser');
  }
  // Chunks, drawn as one batch: what matters is that each is small enough to cull.
  for (const chunk of r.far) {
    assert.ok(chunk.index.every((v) => v < chunk.position.length / 3));
    assert.ok(chunk.index.length / 3 <= 2 * (TERRAIN.far.chunk + 2) ** 2 + 16 * (TERRAIN.far.chunk + 2), `far chunk of ${chunk.index.length / 3} triangles`);
  }
  assert.equal(r.farShadow.length, TERRAIN.farShadow.size ** 2 * 2);
  const nf = r.nearField;
  assert.equal(nf.height.length, nf.w * nf.h);
  assert.equal(nf.biome.length, nf.w * nf.h * 4);
  assert.ok(nf.minX <= t.bounds.minX - GROUND.near && nf.minX + (nf.w - 1) * nf.cell >= t.bounds.maxX + GROUND.near);
  assert.equal(r.tileData.layers, r.tiles.filter((tile) => tile.level === 0).length);
}
checkShapes(result, track);
checkShapes(long, buildTrack(synthetic));

// The near field is ground.height at its nodes; tileData is the 1 m tiles' own vertices.
{
  const nf = result.nearField;
  const random = seeded(3);
  for (let k = 0; k < 2000; k++) {
    const i = Math.floor(random() * nf.w), j = Math.floor(random() * nf.h);
    assert.equal(nf.height[j * nf.w + i], Math.fround(ground.height(nf.minX + i * nf.cell, nf.minZ + j * nf.cell, null)));
  }
  const td = result.tileData;
  for (const entry of td.index) {
    const tile = result.tiles.find((t) => t.level === 0 && t.ox === entry.ox && t.oz === entry.oz);
    for (let v = 0; v < 65 * 65; v += 37) {
      const o = (entry.layer * 65 * 65 + v) * 4;
      assert.ok(Math.abs(td.height[o] + entry.base - tile.position[v * 3 + 1]) < 1e-3);
      assert.ok(Math.abs(td.height[o + 1] - tile.normal[v * 3]) < 1e-6);
    }
  }
}

/* ----------------------------------------------------------------- seams */
const cellOf = (tile) => TERRAIN.levels[tile.level].cell;
const sizeOf = (tile) => TERRAIN.cells * cellOf(tile);
/* Height of a tile's edge at world coordinate `along` on side `side`
   (0 north z = oz, 1 east, 2 south, 3 west), drawn with every `step`-th vertex. */
function edgeHeight(tile, side, along, step) {
  const cell = cellOf(tile), side1 = TERRAIN.cells + 1;
  const origin = side === 0 || side === 2 ? tile.ox : tile.oz;
  const g = (along - origin) / cell / step;
  const i0 = Math.min(Math.floor(g), TERRAIN.cells / step - 1), u = g - i0;
  const at = (k) => {
    const i = k * step;
    const v = side === 0 ? i : side === 2 ? TERRAIN.cells * side1 + i : side === 1 ? i * side1 + TERRAIN.cells : i * side1;
    return tile.position[v * 3 + 1];
  };
  return at(i0) + (at(i0 + 1) - at(i0)) * u;
}
function seams(r) {
  let worst = 0, worstLevels = '';
  const byLevel = {};
  const tiles = r.tiles;
  for (const a of tiles) {
    for (const b of tiles) {
      if (a === b) continue;
      // b east of a, or b south of a.
      for (const [sideA, sideB, shared] of [
        [1, 3, a.ox + sizeOf(a) === b.ox ? [Math.max(a.oz, b.oz), Math.min(a.oz + sizeOf(a), b.oz + sizeOf(b))] : null],
        [2, 0, a.oz + sizeOf(a) === b.oz ? [Math.max(a.ox, b.ox), Math.min(a.ox + sizeOf(a), b.ox + sizeOf(b))] : null],
      ]) {
        if (!shared || shared[1] <= shared[0]) continue;
        for (const stepA of a.index2 ? [1, 2] : [1]) {
          for (const stepB of b.index2 ? [1, 2] : [1]) {
            let miss = 0;
            for (let p = shared[0]; p <= shared[1]; p += 1) {
              miss = Math.max(miss, Math.abs(edgeHeight(a, sideA, p, stepA) - edgeHeight(b, sideB, p, stepB)));
            }
            const key = `${a.level}${stepA === 2 ? 'L' : ''}/${b.level}${stepB === 2 ? 'L' : ''}`;
            byLevel[key] = Math.max(byLevel[key] ?? 0, miss);
            // Whichever edge is higher, the other's skirt hangs below it.
            const skirt = Math.min(TERRAIN.skirt[a.level], TERRAIN.skirt[b.level]);
            assert.ok(miss < skirt, `seam ${key} at ${a.ox},${a.oz} misses by ${miss.toFixed(3)} m, skirt ${skirt}`);
            if (miss > worst) { worst = miss; worstLevels = key; }
          }
        }
      }
    }
  }
  return { worst, worstLevels, byLevel };
}
const seamReport = seams(result);
const longSeams = seams(long);

/* The far mesh's inner edge against the near tiles' outer edges. */
function farSeam(r) {
  const minX = Math.min(...r.tiles.map((t) => t.ox)), maxX = Math.max(...r.tiles.map((t) => t.ox + sizeOf(t)));
  const minZ = Math.min(...r.tiles.map((t) => t.oz)), maxZ = Math.max(...r.tiles.map((t) => t.oz + sizeOf(t)));
  // The far mesh's top vertices on the near tiles' boundary, by side.
  const lines = [new Map(), new Map(), new Map(), new Map()];
  for (const sector of r.far) {
    for (let v = 0; v < sector.position.length / 3; v++) {
      const x = sector.position[v * 3] + sector.ox, y = sector.position[v * 3 + 1], z = sector.position[v * 3 + 2] + sector.oz;
      const put = (map, key) => map.set(key, Math.max(map.get(key) ?? -Infinity, y));
      if (Math.abs(z - minZ) < 1e-3 && x >= minX && x <= maxX) put(lines[0], x);
      if (Math.abs(x - maxX) < 1e-3 && z >= minZ && z <= maxZ) put(lines[1], z);
      if (Math.abs(z - maxZ) < 1e-3 && x >= minX && x <= maxX) put(lines[2], x);
      if (Math.abs(x - minX) < 1e-3 && z >= minZ && z <= maxZ) put(lines[3], z);
    }
  }
  let worst = 0;
  for (let side = 0; side < 4; side++) {
    const keys = [...lines[side].keys()].sort((p, q) => p - q);
    assert.ok(keys.length > 2, 'the far mesh borders every side of the near tiles');
    for (const tile of r.tiles) {
      const onEdge = side === 0 ? tile.oz === minZ : side === 1 ? tile.ox + sizeOf(tile) === maxX
        : side === 2 ? tile.oz + sizeOf(tile) === maxZ : tile.ox === minX;
      if (!onEdge) continue;
      const lo = side % 2 === 0 ? tile.ox : tile.oz;
      for (let p = lo; p <= lo + sizeOf(tile); p += 2) {
        const k = keys.findIndex((q) => q >= p);
        const k0 = Math.max(0, k - 1), k1 = Math.max(k, 1);
        const u = keys[k1] === keys[k0] ? 0 : (p - keys[k0]) / (keys[k1] - keys[k0]);
        const farY = lines[side].get(keys[k0]) + (lines[side].get(keys[k1]) - lines[side].get(keys[k0])) * u;
        worst = Math.max(worst, Math.abs(farY - edgeHeight(tile, side, p, 1)));
      }
    }
  }
  assert.ok(worst < Math.min(TERRAIN.far.skirt, TERRAIN.skirt[TERRAIN.skirt.length - 1]), `far/near seam misses by ${worst.toFixed(2)} m`);
  return worst;
}
const farMiss = farSeam(result);

/* ----------------------------------------------------------------- ribbon */
const RIBBON_SINK = 0.5;   // the shader's smallest sink on a 1 m tile: max(0.4, 0.5·cell)
function ribbonChecks(r, t, g) {
  let vertexMiss = 0, middleMiss = 0, edgeGapUp = 0, edgeGapDown = 0, poke = 0, removed = 0;
  const frame = {}, spot = { s: 0, d: 0, dist: 0 };
  const level0 = new Map(r.tiles.filter((tile) => tile.level === 0).map((tile) => [`${tile.ox},${tile.oz}`, tile]));
  const triangleSets = new Map();
  const N = TERRAIN.cells, side1 = N + 1;
  const trianglesOf = (tile) => {
    if (!triangleSets.has(tile)) {
      const set = new Set();
      for (let k = 0; k < tile.index.length; k += 3) {
        const v = [tile.index[k], tile.index[k + 1], tile.index[k + 2]].sort((p, q) => p - q);
        set.add((v[0] * 5000 + v[1]) * 5000 + v[2]);
      }
      triangleSets.set(tile, set);
    }
    return triangleSets.get(tile);
  };
  /* The drawn height of the 1 m tiles at (x, z), with their footprint
     vertices sunk, or null where the triangle under it was removed. */
  function tileSurface(x, z) {
    const ox = 64 * Math.floor(x / 64), oz = 64 * Math.floor(z / 64);
    const tile = level0.get(`${ox},${oz}`);
    assert.ok(tile, `the ribbon at ${x.toFixed(1)}, ${z.toFixed(1)} lies over a 1 m tile`);
    const gx = x - ox, gz = z - oz;
    const i = Math.min(Math.floor(gx), N - 1), j = Math.min(Math.floor(gz), N - 1);
    const u = gx - i, w = gz - j;
    const a = j * side1 + i, b = a + 1, c = a + side1, d = c + 1;
    const y = (v) => tile.position[v * 3 + 1] - (tile.aSink[v] ? RIBBON_SINK : 0);
    const flip = (i + j) % 2 === 1;
    let tri, h;
    if (flip) {
      // Diagonal a–d.
      if (w >= u) { tri = [a, c, d]; h = y(a) + (y(d) - y(c)) * u + (y(c) - y(a)) * w; } else { tri = [a, d, b]; h = y(a) + (y(b) - y(a)) * u + (y(d) - y(b)) * w; }
    } else if (u + w <= 1) {
      tri = [a, c, b]; h = y(a) + (y(b) - y(a)) * u + (y(c) - y(a)) * w;
    } else {
      tri = [b, c, d]; h = y(d) + (y(c) - y(d)) * (1 - u) + (y(b) - y(d)) * (1 - w);
    }
    tri.sort((p, q) => p - q);
    return trianglesOf(tile).has((tri[0] * 5000 + tri[1]) * 5000 + tri[2]) ? h : null;
  }

  for (const segment of r.ribbon) {
    const n = segment.position.length / 3;
    for (let v = 0; v < n; v++) {
      if (segment.aSink[v]) continue;
      const x = segment.position[v * 3] + segment.ox, z = segment.position[v * 3 + 2] + segment.oz;
      vertexMiss = Math.max(vertexMiss, Math.abs(segment.position[v * 3 + 1] - g.height(x, z, null)));
    }
    // Triangle centres against the ground they stand for.
    for (let k = 0; k < segment.index.length; k += 3) {
      const [p, q, s] = [segment.index[k], segment.index[k + 1], segment.index[k + 2]];
      if (segment.aSink[p] || segment.aSink[q] || segment.aSink[s]) continue;
      const cx = (segment.position[p * 3] + segment.position[q * 3] + segment.position[s * 3]) / 3 + segment.ox;
      const cy = (segment.position[p * 3 + 1] + segment.position[q * 3 + 1] + segment.position[s * 3 + 1]) / 3;
      const cz = (segment.position[p * 3 + 2] + segment.position[q * 3 + 2] + segment.position[s * 3 + 2]) / 3 + segment.oz;
      middleMiss = Math.max(middleMiss, Math.abs(cy - g.height(cx, cz, null)));
    }
  }

  // Along both edges: how the tiles meet the ribbon's edge, and inside the
  // footprint: that no tile surface pokes up through it.
  const random = seeded(11);
  for (let s = 0.2; s < t.length - 0.2; s += 0.5) {
    t.frameAt(s, frame);
    for (const sideSign of [1, -1]) {
      const limit = Math.min(frame.halfWidth + GROUND.blend, sideSign > 0 ? frame.reachL : frame.reachR);
      const d = sideSign * limit;
      const x = frame.x + d * frame.lx, z = frame.z + d * frame.lz;
      const h = tileSurface(x, z), y = g.height(x, z, null);
      if (h !== null) {
        edgeGapUp = Math.max(edgeGapUp, h - y);
        edgeGapDown = Math.max(edgeGapDown, y - h);
      }
      for (let k = 0; k < 2; k++) {
        const dd = sideSign * limit * random();
        const px = frame.x + dd * frame.lx, pz = frame.z + dd * frame.lz;
        const ph = tileSurface(px, pz);
        if (ph === null) { removed++; continue; }
        poke = Math.max(poke, ph - g.height(px, pz, null));
      }
    }
  }
  // Footprint: a vertex sinks exactly when it is inside the ribbon's reach.
  let sunk = 0;
  for (const tile of r.tiles) {
    if (tile.level !== 0) continue;
    for (let v = 0; v < side1 * side1; v++) {
      const x = tile.ox + tile.position[v * 3], z = tile.oz + tile.position[v * 3 + 2];
      t.locate(x, z, null, spot);
      if (spot.s < 0 || spot.s > t.length) { assert.equal(tile.aSink[v], 0); continue; }
      t.frameAt(spot.s, frame);
      const limit = Math.min(frame.halfWidth + GROUND.blend, spot.d > 0 ? frame.reachL : frame.reachR);
      const inside = Math.abs(spot.d) < limit;
      if (Math.abs(Math.abs(spot.d) - limit) > 1e-6) assert.equal(tile.aSink[v], inside ? 255 : 0, `aSink at ${x}, ${z}`);
      if (tile.aSink[v]) sunk++;
    }
  }
  assert.ok(vertexMiss <= 0.01, `a ribbon vertex is ${vertexMiss} m off ground.height`);
  // The tiles under the ribbon stay under it, and its skirt reaches below the tiles at its edge.
  assert.ok(poke < 0.01, `a sunk tile pokes ${poke.toFixed(3)} m through the ribbon`);
  assert.ok(edgeGapDown < TERRAIN.ribbon.skirt + RIBBON_SINK, `the ribbon edge stands ${edgeGapDown.toFixed(3)} m above the tiles`);
  assert.ok(edgeGapUp < 0.05, `the tiles stand ${edgeGapUp.toFixed(3)} m above the ribbon's edge`);
  assert.ok(removed > 0, 'triangles under the ribbon are removed');
  return { vertexMiss, middleMiss, edgeGapUp, edgeGapDown, poke, sunk };
}
const ribbonReport = ribbonChecks(result, track, ground);
const longTrack = buildTrack(synthetic);
const longRibbon = ribbonChecks(long, longTrack, createGround(longTrack, flatDem({})));

/* ----------------------------------------------------------------- budgets */
/* Triangles three.js would draw at 8 stations down the course: the chase
   view (5 m back, 2.5 m up, 14° down), meshes culled by bounding sphere as
   three does, 1 m tiles on their 2 m LOD beyond 160 m, the ribbon on its low
   LOD beyond 60 m. No fog cut-off. */
function drawnAtStations(r, t) {
  const sphere = (mesh) => {
    const p = mesh.position;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
    }
    const c = [0.5 * (lo[0] + hi[0]) + mesh.ox, 0.5 * (lo[1] + hi[1]), 0.5 * (lo[2] + hi[2]) + mesh.oz];
    let radius = 0;
    for (let i = 0; i < p.length; i += 3) radius = Math.max(radius, Math.hypot(p[i] + mesh.ox - c[0], p[i + 1] - c[1], p[i + 2] + mesh.oz - c[2]));
    return { c, radius };
  };
  const spheres = new Map([...r.tiles, ...r.ribbon, ...r.far].map((mesh) => [mesh, sphere(mesh)]));
  const fov = RENDER.fov * Math.PI / 180, aspect = 16 / 9;
  const rows = [];
  const frame = {};
  for (let k = 0; k < 8; k++) {
    t.frameAt(t.startS + (t.finishS - t.startS) * (k + 0.1) / 8, frame);
    const eye = [frame.x - 5 * frame.tx, frame.y + 2.5, frame.z - 5 * frame.tz];
    const pitch = -0.25;
    const fwd = [frame.tx * Math.cos(pitch), Math.sin(pitch), frame.tz * Math.cos(pitch)];
    const right = [-frame.tz, 0, frame.tx];
    const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
    const ty = Math.tan(fov / 2), tx = ty * aspect;
    const planes = [fwd, ...[[right, tx], [up, ty]].flatMap(([axis, tan]) => [1, -1].map((sgn) => {
      const n = fwd.map((f, i) => f * tan - sgn * axis[i]);
      const l = Math.hypot(...n);
      return n.map((v) => v / l);
    }))];
    const visible = (mesh) => {
      const { c, radius } = spheres.get(mesh);
      return planes.every((n) => n[0] * (c[0] - eye[0]) + n[1] * (c[1] - eye[1]) + n[2] * (c[2] - eye[2]) >= -radius);
    };
    const distance = (mesh) => {
      const { c, radius } = spheres.get(mesh);
      return Math.max(0, Math.hypot(c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]) - radius);
    };
    const row = { near: [0, 0], ribbon: [0, 0], far: [0, 0] };
    for (const tile of r.tiles) {
      if (!visible(tile)) continue;
      row.near[0]++;
      row.near[1] += (tile.index2 && distance(tile) > 160 ? tile.index2 : tile.index).length / 3;
    }
    for (const segment of r.ribbon) {
      if (!visible(segment)) continue;
      row.ribbon[0]++;
      row.ribbon[1] += (distance(segment) > 60 ? segment.indexLow : segment.index).length / 3;
    }
    for (const sector of r.far) {
      if (!visible(sector)) continue;
      row.far[0]++;
      row.far[1] += sector.index.length / 3;
    }
    rows.push(row);
  }
  return rows;
}
const stations = drawnAtStations(result, track);

/* ----------------------------------------------------------------- far shadow */
{
  const ridgeX = Math.round(track.bounds.maxX + 200);
  const { json, buffer } = ridgeDem(ridgeX);
  const ridged = buildTerrain({ course: COURSE, demJson: json, demBuffer: buffer, tier: 'low' });
  const [minX, minZ, w, h] = ridged.farRect;
  const size = TERRAIN.farShadow.size;
  const at = (x, z) => {
    const i = Math.floor((x - minX) / w * size), j = Math.floor((z - minZ) / h * size);
    return ridged.farShadow[(j * size + i) * 2];
  };
  // The sun stands in the south-west, so the ridge shades its east side,
  // wherever the ridge still stands (the trail's conformance levels it near the line).
  const ridgedGround = createGround(track, decodeDem(json, buffer));
  const zs = [];
  for (let z = track.bounds.minZ; z <= track.bounds.maxZ; z += 40) {
    if (ridgedGround.macro(ridgeX, z) - ridgedGround.macro(ridgeX + 70, z) > 80) zs.push(z);
  }
  assert.ok(zs.length > 5);
  let east = 0, west = 0;
  for (const z of zs) {
    east += at(ridgeX + 70, z) < 64 ? 1 : 0;
    west += at(ridgeX - 70, z) > 200 ? 1 : 0;
  }
  assert.ok(east >= 0.9 * zs.length, `the ridge shades its east foot at ${east} of ${zs.length} points`);
  assert.ok(west >= 0.9 * zs.length, `the ridge leaves its west foot lit at ${west} of ${zs.length} points`);
  // On the open slope away from the ridge, the sun reaches the ground.
  assert.ok(at(track.bounds.minX - 100, 0.5 * (track.bounds.minZ + track.bounds.maxZ)) > 200);
}
// Caster blobs: the ground just down-sun of a tree is darker than just up-sun of it.
{
  const trees = result.scattered.trees;
  const [minX, minZ, w] = result.farRect;
  const size = TERRAIN.farShadow.size;
  const g = (x, z) => result.farShadow[(Math.floor((z - minZ) / w * size) * size + Math.floor((x - minX) / w * size)) * 2 + 1];
  const flat = Math.hypot(SKY.sunDir[0], SKY.sunDir[2]);
  const ux = -SKY.sunDir[0] / flat, uz = -SKY.sunDir[2] / flat;
  let notLighter = 0, down = 0, up = 0;
  for (let k = 0; k < trees.count; k++) {
    const x = trees.x[k], z = trees.z[k];
    const a = g(x + 8 * ux, z + 8 * uz), b = g(x - 8 * ux, z - 8 * uz);
    if (a <= b) notLighter++;
    down += a;
    up += b;
  }
  assert.ok(notLighter > 0.7 * trees.count, `${notLighter} of ${trees.count} trees cast down-sun`);
  assert.ok(down / trees.count < up / trees.count - 20, `mean caster mask ${down / trees.count} down-sun, ${up / trees.count} up-sun`);
}

/* ----------------------------------------------------------------- transfer */
{
  const list = transferList(result);
  assert.equal(new Set(list).size, list.length);
  const moved = structuredClone(result, { transfer: list });
  assert.equal(result.tiles[0].position.byteLength, 0, 'transferred buffers are detached');
  assert.ok(moved.tiles[0].position.length > 0);
}

/* ----------------------------------------------------------------- report */
const s = again.stats;
const kTris = (n) => `${(n / 1000).toFixed(0)}k`;
console.log(`tiles per level ${s.tiles.join(' / ')}; triangles: near ${kTris(s.triangles.near)} (1 m tiles on 2 m: ${kTris(s.triangles.nearLow)}), `
  + `ribbon ${kTris(s.triangles.ribbon)} (low ${kTris(s.triangles.ribbonLow)}) in ${again.ribbon.length} segments, far ${kTris(s.triangles.far)} in ${again.far.length} chunks`);
console.log('drawn at 8 stations (calls/triangles; budget near 70/400k, ribbon 10/100k, far 12/150k):');
for (const row of stations) {
  console.log(`  near ${row.near[0]}/${kTris(row.near[1])}  ribbon ${row.ribbon[0]}/${kTris(row.ribbon[1])}  far ${row.far[0]}/${kTris(row.far[1])}`);
}
console.log('worst seam per level pair (m):', Object.entries(seamReport.byLevel).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', '));
console.log(`terrain-build-check ok: ${realDem ? 'real DEM' : 'flat DEM'}, course ${track.length.toFixed(0)} m in ${courseMs.toFixed(0)} ms `
  + `(${result.stats.heightCalls} height evaluations, ${result.stats.calls.biomeAt} biomeAt, ${result.stats.calls.macro} macro), `
  + `${(longTrack.length / 1000).toFixed(1)} km course ${longMs.toFixed(0)} ms; seams ≤ ${seamReport.worst.toFixed(3)} m (${seamReport.worstLevels}; 2.5 km ${longSeams.worst.toFixed(3)}), `
  + `far edge ${farMiss.toFixed(2)} m; ribbon on ground.height ${(ribbonReport.vertexMiss * 1000).toFixed(1)} mm at vertices, `
  + `${(ribbonReport.middleMiss * 100).toFixed(1)} cm at triangle centres (2.5 km ${(longRibbon.middleMiss * 100).toFixed(1)}), `
  + `tiles ${ribbonReport.poke.toFixed(3)} m under it, edge gap ${ribbonReport.edgeGapDown.toFixed(3)} m, ${ribbonReport.sunk} sunk vertices; deterministic`);
