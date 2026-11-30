/* Where everything stands: trees, rocks, flowers, fence posts, tape poles
   and the authored props.

   Every placement is a jittered grid point kept or dropped by a hash of
   its cell, so the same course and DEM always give the same forest, in the
   worker and on the page. Heights are ground.height at the base. Yaw is
   three.js `rotation.y` (a model's +z then points along (sin yaw, cos yaw)),
   so a prop's yaw is the trail heading plus its authored turn. */
import { TERRAIN } from './config.js';
import { hash2, noise2 } from './noise.js';

export const PROP_KINDS = ['startHut', 'finishArch', 'chalet', 'sign', 'bridge', 'hayBarn'];

const S = TERRAIN.scatter;
const TAU = 2 * Math.PI;
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/* Columns of numbers, pushed to while placing and frozen into typed arrays. */
function collector(extra = {}) {
  const columns = { x: [], y: [], z: [], yaw: [], scale: [], kind: [] };
  for (const name of Object.keys(extra)) columns[name] = [];
  return {
    columns,
    push(x, y, z, yaw, scale, kind) {
      columns.x.push(x); columns.y.push(y); columns.z.push(z);
      columns.yaw.push(yaw); columns.scale.push(scale); columns.kind.push(kind);
    },
    freeze() {
      const set = { count: columns.x.length };
      for (const name of ['x', 'y', 'z', 'yaw', 'scale']) set[name] = Float32Array.from(columns[name]);
      set.kind = Uint8Array.from(columns.kind);
      for (const [name, Type] of Object.entries(extra)) set[name] = Type.from(columns[name]);
      return set;
    },
  };
}

export function scatterAll(ground, track) {
  const { near } = ground;
  const spot = { s: 0, d: 0, dist: 0 };
  const frame = {};
  const cover = {};
  const berms = track.features.filter((f) => f.type === 'berm');
  const bridges = track.features.filter((f) => f.type === 'bridge');
  const buildings = track.props.filter((p) => p.kind !== 'sign');

  /* Track coordinates of a point and its plan distance from the line
     (from the nearest end beyond either end, where locate carries the
     line on as a ray). */
  function place(x, z) {
    track.locate(x, z, null, spot);
    const past = spot.s < 0 ? -spot.s : spot.s > track.length ? spot.s - track.length : 0;
    spot.dist = past > 0 ? Math.hypot(past, spot.d) : Math.abs(spot.d);
    return spot;
  }

  /* True where a thing of radius `r` would stand on the tread or within
     `clear` of it, or in the run-off behind a berm. */
  function onTrail(s, d, r, clear) {
    if (s < -clear || s > track.length + clear) return false;
    track.frameAt(s, frame);
    const off = Math.abs(d) - r;
    if (off < frame.halfWidth + clear) return true;
    for (const berm of berms) {
      if (s > berm.s0 - 2 && s < berm.s1 + 2 && berm.side * d > 0 && off < frame.halfWidth + S.trees.runoff) return true;
    }
    return false;
  }

  function nearBuilding(x, z, margin) {
    for (const prop of buildings) {
      const r = (prop.kind === 'chalet' ? 7 : 4) + margin;
      if ((x - prop.x) ** 2 + (z - prop.z) ** 2 < r * r) return true;
    }
    return false;
  }

  /* Calls fn(x, z, i, j) for one hashed point in every `spacing` cell of the
     near field. */
  function grid(spacing, seed, fn) {
    const i0 = Math.floor(near.minX / spacing), i1 = Math.ceil(near.maxX / spacing);
    const j0 = Math.floor(near.minZ / spacing), j1 = Math.ceil(near.maxZ / spacing);
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) {
        const x = (i + hash2(i, j, seed)) * spacing;
        const z = (j + hash2(i, j, seed + 1)) * spacing;
        if (x < near.minX || x > near.maxX || z < near.minZ || z > near.maxZ) continue;
        fn(x, z, i, j);
      }
    }
  }

  /* -------------------------------------------------------------- rocks */
  const R = S.rocks;
  const rocks = collector({ r: Float32Array });
  // Rocks by 16 m cell, so trees can keep clear of them.
  const rockCells = new Map();
  const rockKey = (x, z) => Math.floor(x / 16) * 100003 + Math.floor(z / 16);
  grid(R.spacing, 11, (x, z, i, j) => {
    const at = place(x, z);
    if (at.dist > R.band) return;
    ground.biomeAt(x, z, cover);
    const chance = R.base + R.rock * cover.rock + R.scree * cover.scree;
    if (hash2(i, j, 13) >= chance) return;
    const crag = cover.rock > 0.5 && at.dist > R.cragFrom && hash2(i, j, 14) < R.crag;
    const kind = crag ? 5 + Math.floor(hash2(i, j, 15) * 3) : Math.floor(hash2(i, j, 15) * 5);
    const scale = lerp(R.scale[0], R.scale[1], hash2(i, j, 16));
    const [height, aspect] = TERRAIN.rocks[kind];
    const r = scale * height / aspect;
    if (onTrail(at.s, at.d, r, R.clear) || nearBuilding(x, z, r)) return;
    rocks.push(x, ground.height(x, z, null), z, hash2(i, j, 17) * TAU, scale, kind);
    rocks.columns.r.push(r);
    const key = rockKey(x, z);
    if (!rockCells.has(key)) rockCells.set(key, []);
    rockCells.get(key).push(rocks.columns.x.length - 1);
  });
  function inRock(x, z, margin) {
    const { x: rx, z: rz, r } = rocks.columns;
    for (let dx = -16; dx <= 16; dx += 16) {
      for (let dz = -16; dz <= 16; dz += 16) {
        const list = rockCells.get(rockKey(x + dx, z + dz));
        if (!list) continue;
        for (const k of list) if ((x - rx[k]) ** 2 + (z - rz[k]) ** 2 < (r[k] + margin) ** 2) return true;
      }
    }
    return false;
  }

  /* -------------------------------------------------------------- trees */
  // Larch takes over toward the tree line, in stands rather than one by one.
  function species(x, y, z, i, j, seed) {
    const larch = 0.25 + 0.45 * smoothstep(1700, 1980, y) + 0.4 * (noise2(x / 60, z / 60, 41) - 0.5);
    return hash2(i, j, seed) < larch ? 1 : 0;
  }

  const T = S.trees;
  const trees = collector();
  grid(T.spacing, 21, (x, z, i, j) => {
    const at = place(x, z);
    if (at.dist > T.band) return;
    if (hash2(i, j, 23) >= ground.biomeAt(x, z, cover).trees) return;
    if (onTrail(at.s, at.d, 0, T.clear) || nearBuilding(x, z, 2) || inRock(x, z, 0.8)) return;
    const y = ground.height(x, z, null);
    trees.push(x, y, z, hash2(i, j, 24) * TAU, lerp(T.scale[0], T.scale[1], hash2(i, j, 25)), species(x, y, z, i, j, 26));
  });

  const FT = S.farTrees;
  const farTrees = collector();
  grid(FT.spacing, 31, (x, z, i, j) => {
    if (place(x, z).dist <= T.band) return;
    if (hash2(i, j, 33) >= ground.biomeAt(x, z, cover).trees || inRock(x, z, 1)) return;
    const y = ground.height(x, z, null);
    farTrees.push(x, y, z, hash2(i, j, 34) * TAU, lerp(FT.scale[0], FT.scale[1], hash2(i, j, 35)), species(x, y, z, i, j, 36));
  });

  /* ------------------------------------------------------------ flowers */
  const FL = S.flowers;
  const flowers = collector();
  const bounds = track.bounds;
  {
    const sp = FL.spacing;
    const i0 = Math.floor((bounds.minX - FL.band) / sp), i1 = Math.ceil((bounds.maxX + FL.band) / sp);
    const j0 = Math.floor((bounds.minZ - FL.band) / sp), j1 = Math.ceil((bounds.maxZ + FL.band) / sp);
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) {
        const x = (i + hash2(i, j, 51)) * sp, z = (j + hash2(i, j, 52)) * sp;
        const patch = smoothstep(0.5, 0.78, noise2(x / FL.patch, z / FL.patch, 53));
        if (patch === 0 || hash2(i, j, 54) >= patch) continue;
        const at = place(x, z);
        if (at.dist > FL.band || onTrail(at.s, at.d, 0, 0.3)) continue;
        ground.biomeAt(x, z, cover);
        if (hash2(i, j, 55) >= cover.meadow * cover.grass) continue;
        // One species to a patch, mostly.
        const kind = Math.floor(noise2(x / (1.7 * FL.patch), z / (1.7 * FL.patch), 56) * 3.999 + 0.6 * (hash2(i, j, 57) - 0.5)) & 3;
        flowers.push(x, ground.height(x, z, null), z, hash2(i, j, 58) * TAU, 0.8 + 0.4 * hash2(i, j, 59), kind);
      }
    }
  }

  /* --------------------------------------------------------- tape poles */
  const TP = S.tape;
  const tapePoles = collector({ s: Float32Array, side: Int8Array });
  const sectionAt = (s) => track.sections.find((section) => s >= section.s0 && s < section.s1) ?? track.sections[track.sections.length - 1];
  // Forest marks its own trail; the open hill, the start and the finish do not.
  const marked = (s) => s < track.startS + TP.start || s > track.finishS - TP.finish || sectionAt(s).biome !== 'forest';
  const onBridge = (s, margin) => bridges.some((b) => s > b.s0 - margin && s < b.s1 + margin);
  for (const side of [1, -1]) {
    let k = 0;
    for (let s = track.startS + 2; s <= track.finishS + 4; s += lerp(TP.spacing[0], TP.spacing[1], hash2(k++, side, 61))) {
      if (!marked(s) || onBridge(s, 1)) continue;
      track.frameAt(s, frame);
      const d = side * (frame.halfWidth + TP.offset);
      if ((side > 0 ? frame.reachL : frame.reachR) < Math.abs(d) + 0.3) continue;
      const x = frame.x + d * frame.lx, z = frame.z + d * frame.lz;
      tapePoles.push(x, ground.height(x, z, null), z, frame.heading, 1, 0);
      tapePoles.columns.s.push(s);
      tapePoles.columns.side.push(side);
    }
  }

  /* -------------------------------------------------------- fence posts */
  const FE = S.fence;
  const fencePosts = collector({ run: Uint16Array });
  let run = 0, attempt = 0;
  for (const section of track.sections) {
    if (section.biome !== 'meadow') continue;
    let s = Math.max(section.s0, track.startS + TP.start) + lerp(FE.gap[0], FE.gap[1], hash2(attempt, 1, 71));
    while (s < section.s1 - 10) {
      const side = hash2(attempt, 2, 72) < 0.5 ? 1 : -1;
      const end = Math.min(section.s1 - 5, s + lerp(FE.run[0], FE.run[1], hash2(attempt, 3, 73)));
      const first = fencePosts.columns.x.length;
      while (s < end) {
        track.frameAt(s, frame);
        const d = side * (frame.halfWidth + FE.offset);
        const x = frame.x + d * frame.lx, z = frame.z + d * frame.lz;
        const reach = side > 0 ? frame.reachL : frame.reachR;
        const stray = reach < Math.abs(d) + 0.5 || onBridge(s, 3) || nearBuilding(x, z, 1)
          || berms.some((b) => b.side === side && s > b.s0 - 3 && s < b.s1 + 3)
          || Math.abs(place(x, z).s - s) > 5;
        if (stray) break;
        fencePosts.push(x, ground.height(x, z, null), z, 0, 1, 0);
        fencePosts.columns.run.push(run);
        // One bay to the next post, which is more or less than a bay of s
        // round a bend: step by the bend, then correct by the chord twice.
        let next = s + FE.bay / Math.max(0.3, 1 - frame.curvature * d);
        for (let k = 0; k < 2; k++) {
          track.frameAt(next, frame);
          const chord = Math.hypot(frame.x + d * frame.lx - x, frame.z + d * frame.lz - z);
          next += (FE.bay - chord) / Math.max(0.3, 1 - frame.curvature * d);
        }
        s = next;
      }
      const posts = fencePosts.columns.x.length - first;
      if (posts < 2) {
        for (const column of Object.values(fencePosts.columns)) column.length = first;
      } else {
        // Each post's rails reach its local +x to the next post.
        const { x, z, yaw } = fencePosts.columns;
        for (let p = first; p < first + posts - 1; p++) yaw[p] = Math.atan2(z[p] - z[p + 1], x[p + 1] - x[p]);
        yaw[first + posts - 1] = yaw[first + posts - 2];
        run++;
      }
      attempt++;
      s = Math.max(s + FE.bay, end) + lerp(FE.gap[0], FE.gap[1], hash2(attempt, 4, 74));
    }
  }

  /* -------------------------------------------------------------- props */
  const props = collector();
  for (const prop of track.props) {
    const kind = PROP_KINDS.indexOf(prop.kind);
    if (kind < 0) throw new Error(`scatter: unknown prop kind "${prop.kind}"`);
    props.push(prop.x, ground.height(prop.x, prop.z, null), prop.z, prop.heading, 1, kind);
  }

  return {
    trees: trees.freeze(),
    farTrees: farTrees.freeze(),
    rocks: rocks.freeze(),
    flowers: flowers.freeze(),
    fencePosts: fencePosts.freeze(),
    tapePoles: tapePoles.freeze(),
    props: props.freeze(),
  };
}
