/* Rails: steel, boxes and fallen trunks to slide along.

   The mountain gave a rider one place to do tricks, the air. These are the
   second. Each stands beside the groomed ribbon, on its smooth outer half, in
   the stretch between two gates, and mostly where that stretch has no side
   hit, so the next thing to do is rarely far away and never two at once.

   Where they stand is a pure function of the gate slot and the world seed,
   the rule every feature of this mountain follows, so a restart finds the
   same rail in the same place. A rail follows the racing line's own curve and
   the ground's own fall: it is a polyline whose nodes are evenly spaced in z,
   which makes "where on the rail is the rider" a division, not a search.

   Riding them is in rider.js (`catchRail`, `grindStep`); what they pay is in
   flow.js (`scoreGrind`). */

import { compose } from './geom.js';
import { tunnelNear } from './iceTunnel.js';
import { hash2, getWorldSeed } from './noise.js';
import { sharedTexture } from './textures.js';
import {
  heightAt, guideAt, gateSlotsIn, sideHitsIn, pipesIn, chapterTreesAt,
} from './terrain.js';
import { RENDER, TERRAIN } from './config.js';

export const RAILS = {
  seed: 9203,
  from: 2,              // the first gate slot allowed one
  chance: 0.86,         // where the slot has no side hit
  chanceBeside: 0.5,    // …and where it has one, on the other side of the line
  span: [0.24, 0.80],   // share of the gate-to-gate gap a rail may use
  length: [28, 54],     // metres
  offset: [4.4, 5.6],   // metres off the racing line: still on the corduroy
  node: 2.5,            // metres of hill between nodes
  ramp: 3.2,            // metres of snow piled up to the start
  clear: 0.42,          // how high the top stands off the snow once under way
  step: 60,             // metres of riding between rebuilds
  behind: 60,
};

export const RAIL_STEEL = 'steel';
export const RAIL_BOX = 'box';
export const RAIL_LOG = 'log';

const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

const slots = [];
const hits = [];
const cache = new Map();
let cacheSeed = NaN;

function railFor(k) {
  const seed = getWorldSeed();
  if (cacheSeed !== seed) {
    cache.clear();
    cacheSeed = seed;
  }
  if (cache.has(k)) return cache.get(k);
  const rail = buildRail(k);
  cache.set(k, rail);
  return rail;
}

function gateZ(k) {
  const every = TERRAIN.guide.every;
  gateSlotsIn(-(k + 1) * every, -k * every, slots);
  return slots[0].z;
}

function buildRail(k) {
  const R = RAILS;
  if (k < R.from) return null;
  const zA = gateZ(k);
  const zB = gateZ(k + 1);
  if (pipesIn(zB, zA, hits).length || tunnelNear(zB, zA)) return null;
  sideHitsIn(zB, zA, hits);
  const hit = hits[0];
  if (hash2(k, R.seed, 121) > (hit ? R.chanceBeside : R.chance)) return null;
  const room = (zA - zB) * (R.span[1] - R.span[0]);
  const length = Math.min(room, lerp(R.length[0], R.length[1], hash2(k, R.seed, 122)));
  if (length < R.length[0] * 0.75) return null;
  const n = Math.round(length / R.node) + 1;
  const dz = length / (n - 1);
  const z0 = zA - (zA - zB) * R.span[0] - (room - length) * hash2(k, R.seed, 123);
  const side = hit ? -hit.side : (hash2(k, R.seed, 124) < 0.5 ? -1 : 1);
  const off = side * lerp(R.offset[0], R.offset[1], hash2(k, R.seed, 125));

  const pick = hash2(k, R.seed, 126);
  const wooded = Math.min(1, chapterTreesAt(z0) / 1.45);
  const kind = pick < 0.15 + 0.45 * wooded ? RAIL_LOG
    : pick < 0.62 + 0.18 * wooded ? RAIL_STEEL : RAIL_BOX;
  // One in three rises through the middle, so it is a crest to spin off
  const arch = kind !== RAIL_LOG && hash2(k, R.seed, 127) < 0.34
    ? 0.5 + 0.6 * hash2(k, R.seed, 128) : 0;

  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const z = new Float64Array(n);
  const ground = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    z[i] = z0 - i * dz;
    x[i] = guideAt(z[i]) + off;
    ground[i] = heightAt(x[i], z[i]);
    y[i] = ground[i];
  }
  // Rigid things do not follow every ripple in the snow
  for (let pass = 0; pass < 6; pass++) {
    let before = y[0];
    for (let i = 1; i < n - 1; i++) {
      const own = y[i];
      y[i] = (before + 2 * own + y[i + 1]) / 4;
      before = own;
    }
  }
  let sunk = 0;
  for (let i = 1; i < n; i++) sunk = Math.max(sunk, ground[i] - y[i]);
  const s = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const along = i * dz;
    y[i] += smooth(Math.min(1, along / R.ramp)) * (sunk + R.clear)
      + arch * Math.sin(Math.PI * Math.min(1, along / length)) ** 2;
    if (i) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1], dz);
  }
  return {
    k, kind, side, arch, n, dz, x, y, z, s, ground,
    z0, z1: z[n - 1], length: s[n - 1],
    colour: Math.floor(hash2(k, R.seed, 129) * 4),
  };
}

/* Every rail any part of which lies inside [zLo, zHi). */
export function railsIn(zLo, zHi, out = []) {
  out.length = 0;
  const every = TERRAIN.guide.every;
  const kLo = Math.max(RAILS.from, Math.floor(-zHi / every) - 2);
  const kHi = Math.floor(-zLo / every) + 1;
  for (let k = kLo; k <= kHi; k++) {
    const rail = railFor(k);
    if (rail && rail.z1 < zHi && rail.z0 >= zLo) out.push(rail);
  }
  return out;
}

/* The top of the rail at `z`, which must lie on it: the point, the unit
   tangent downhill, and the metres of rail behind it. */
export function railPoint(rail, z, out) {
  const u = Math.max(0, Math.min(rail.n - 1, (rail.z0 - z) / rail.dz));
  const i = Math.min(rail.n - 2, Math.floor(u));
  const t = u - i;
  const dx = rail.x[i + 1] - rail.x[i];
  const dy = rail.y[i + 1] - rail.y[i];
  const len = Math.hypot(dx, dy, rail.dz);
  out.x = rail.x[i] + dx * t;
  out.y = rail.y[i] + dy * t;
  out.z = z;
  out.tx = dx / len;
  out.ty = dy / len;
  out.tz = -rail.dz / len;
  out.s = lerp(rail.s[i], rail.s[i + 1], t);
  return out;
}

/* ==========================================================================
   Drawing them
   ========================================================================== */

const PAINT = ['#f05a28', '#1f9bb5', '#f2b632', '#d8344f'];
const MAX_NODES = Math.ceil(RAILS.length[1] / RAILS.node) + 2;

export function createRails(THREE, shading) {
  const group = new THREE.Group();
  group.name = 'rails';
  const visible = Math.ceil((RENDER.fogFar + RAILS.behind + RAILS.step)
    / TERRAIN.guide.every) + 2;
  const cap = visible * MAX_NODES;

  const painted = shading.apply(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.42, metalness: 0.15,
  }));
  const snow = shading.apply(new THREE.MeshLambertMaterial({ vertexColors: true }), { sheen: 0.6 });
  const bark = shading.apply(new THREE.MeshLambertMaterial({
    vertexColors: true,
    map: sharedTexture(THREE, './assets/textures/tree/weathered-tree-bark.jpg'),
  }));
  const bulbMat = shading.apply(new THREE.MeshBasicMaterial({ color: '#000000' }));

  const box = new THREE.BoxGeometry(1, 1, 1);
  const tube = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
  tube.rotateX(Math.PI / 2);
  const ball = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);

  const pool = (geometry, material, count, name) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    group.add(mesh);
    return mesh;
  };

  // Unit pieces: length 1 along z, the riding surface at y = 0
  const pools = {
    steel: pool(compose(THREE, [
      { geo: tube, color: '#ffffff', pos: [-0.13, -0.07, 0], scale: [0.07, 0.07, 1.02] },
      { geo: tube, color: '#ffffff', pos: [0.13, -0.07, 0], scale: [0.07, 0.07, 1.02] },
      { geo: box, color: '#8b929c', pos: [0, -0.075, 0], scale: [0.26, 0.03, 0.12] },
    ]), painted, cap, 'rail-steel'),
    box: pool(compose(THREE, [
      { geo: box, color: '#ffffff', pos: [0, -0.04, 0], scale: [0.62, 0.08, 1.01] },
      { geo: box, color: '#23262c', pos: [0, -0.036, 0], scale: [0.10, 0.08, 0.5] },
      { geo: box, color: '#c9ced6', pos: [-0.33, -0.045, 0], scale: [0.06, 0.09, 1.01] },
      { geo: box, color: '#c9ced6', pos: [0.33, -0.045, 0], scale: [0.06, 0.09, 1.01] },
    ]), painted, cap, 'rail-box'),
    // The box's painted sides, from its deck down into the snow
    skirt: pool(compose(THREE, [
      { geo: box, color: '#ffffff', pos: [0, -0.5, 0], scale: [0.6, 1, 1.0] },
    ]), painted, cap, 'rail-skirt'),
    leg: pool(compose(THREE, [
      { geo: box, color: '#6d747e', pos: [-0.13, -0.5, 0], scale: [0.05, 1, 0.07] },
      { geo: box, color: '#6d747e', pos: [0.13, -0.5, 0], scale: [0.05, 1, 0.07] },
    ]), painted, cap, 'rail-legs'),
    log: pool((() => {
      const trunk = new THREE.CylinderGeometry(0.29, 0.29, 1.02, 14, 1);
      trunk.rotateX(Math.PI / 2);
      const uv = trunk.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 1.4);
      const g = compose(THREE, [{ geo: trunk, color: '#f3e3d2', pos: [0, -0.28, 0] }], { uv: true });
      trunk.dispose();
      return g;
    })(), bark, cap, 'rail-log'),
    mound: pool(compose(THREE, [
      { geo: ball, color: '#eef4fc' },
    ]), snow, visible * 2, 'rail-mound'),
    flag: pool(flagGeometry(THREE), painted, visible * 2, 'rail-flags'),
    bulb: pool((() => {
      const g = new THREE.SphereGeometry(0.055, 8, 6);
      return g;
    })(), bulbMat, cap, 'rail-lamps'),
  };
  pools.mound.castShadow = false;
  pools.bulb.castShadow = false;
  box.dispose();
  tube.dispose();
  ball.dispose();

  const live = [];
  const near = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const from = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const paint = PAINT.map((c) => new THREE.Color(c));
  const white = new THREE.Color(1, 1, 1);
  const dark = new THREE.Color('#2c3138');
  const warm = new THREE.Color('#ffc173');
  let builtAt = Infinity;
  let builtSeed = NaN;

  function put(mesh, position, sx, sy, sz, colour) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    m.compose(position, q, scale.set(sx, sy, sz));
    mesh.setMatrixAt(mesh.count, m);
    mesh.setColorAt(mesh.count, colour);
    mesh.count += 1;
  }

  function place(rail) {
    const colour = paint[rail.colour];
    const first = Math.max(1, Math.round(RAILS.ramp / rail.dz) - 1);
    for (let i = first; i < rail.n - 1; i++) {
      dir.set(rail.x[i + 1] - rail.x[i], rail.y[i + 1] - rail.y[i], -rail.dz);
      const len = dir.length();
      dir.multiplyScalar(1 / len);
      right.set(-dir.z, 0, dir.x).normalize();
      up.crossVectors(right, dir);
      m.makeBasis(right, up, dir.negate());
      q.setFromRotationMatrix(m);
      from.set((rail.x[i] + rail.x[i + 1]) / 2, (rail.y[i] + rail.y[i + 1]) / 2,
        (rail.z[i] + rail.z[i + 1]) / 2);
      const depth = from.y - (rail.ground[i] + rail.ground[i + 1]) / 2 + 0.35;
      if (rail.kind === RAIL_STEEL) {
        put(pools.steel, from, 1, 1, len, colour);
        if ((i - first) % 2 === 0) put(pools.leg, from, 1, depth, 1, white);
      } else if (rail.kind === RAIL_BOX) {
        put(pools.box, from, 1, 1, len, colour);
        from.y -= 0.08;
        put(pools.skirt, from, 1, depth, len, dark);
      } else {
        // A trunk tapers, and its grain must not line up piece to piece
        const taper = 1.12 - 0.34 * (i / rail.n);
        put(pools.log, from, taper, taper, len, white);
      }
      if (rail.kind !== RAIL_LOG) {
        const reach = rail.kind === RAIL_BOX ? 0.40 : 0.24;
        for (const s of [-reach, reach]) {
          from.set(rail.x[i], rail.y[i] - 0.13, rail.z[i]).addScaledVector(right, s);
          put(pools.bulb, from, 1, 1, 1, white);
        }
      }
    }
    // The pile of snow the rider comes up, and the flags that say where it is
    const at = Math.min(rail.n - 1, first + 1);
    q.setFromAxisAngle(up.set(0, 1, 0), Math.atan2(-(rail.x[at] - rail.x[0]), rail.z[0] - rail.z[at]));
    from.set(rail.x[first], rail.ground[first] - 0.1, rail.z[first] + 0.5);
    put(pools.mound, from, 0.8, rail.y[first] - rail.ground[first] + 0.06, RAILS.ramp * 0.75, white);
    for (const s of [-1, 1]) {
      const x = rail.x[0] + s * 1.9;
      from.set(x, heightAt(x, rail.z0) - 0.1, rail.z0);
      put(pools.flag, from, s, 1, 1, colour);
    }
  }

  function rebuild(z) {
    builtAt = z;
    builtSeed = getWorldSeed();
    railsIn(z - RENDER.fogFar - RAILS.step, z + RAILS.behind, live);
    for (const mesh of Object.values(pools)) mesh.count = 0;
    for (const rail of live) place(rail);
    for (const mesh of Object.values(pools)) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.visible = mesh.count > 0;
    }
  }

  function update(z, night) {
    if (Math.abs(z - builtAt) > RAILS.step || builtSeed !== getWorldSeed()) rebuild(z);
    const lit = Math.min(1, night * 3);
    bulbMat.color.copy(warm).multiplyScalar(0.12 + lit * 2.4);
  }

  /* The rails a rider at `z` could be on: at most the one underfoot. */
  function at(z) {
    near.length = 0;
    for (let i = 0; i < live.length; i++) {
      if (z <= live[i].z0 && z > live[i].z1) near.push(live[i]);
    }
    return near;
  }

  function reset() { builtAt = Infinity; }

  return { group, live, at, update, reset };
}

/* The bowed banner every snow park stands at the mouth of a feature: a pole
   that bends over at the top and a sail filling the bend. */
function flagGeometry(THREE) {
  const H = 3.3;
  const W = 0.8;
  const rows = 14;
  const pos = [];
  const index = [];
  const edge = (t) => W * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88)) ** 0.6)
    * (t > 0.8 ? Math.sqrt(Math.max(0, 1 - ((t - 0.8) / 0.2) ** 2)) : 1);
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const y = 0.5 + t * (H - 0.5);
    const belly = 0.05 * Math.sin(t * Math.PI * 2.5);
    pos.push(0, y, 0, edge(t) * 0.5, y, belly + 0.03, edge(t), y, belly * 1.6);
    if (i < rows) {
      for (let c = 0; c < 2; c++) {
        const a = i * 3 + c;
        index.push(a, a + 1, a + 4, a, a + 4, a + 3);
        index.push(a, a + 4, a + 1, a, a + 3, a + 4);
      }
    }
  }
  const sail = new THREE.BufferGeometry();
  sail.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sail.setIndex(index);
  const flat = sail.toNonIndexed();
  flat.computeVertexNormals();
  const pole = new THREE.CylinderGeometry(0.018, 0.026, H + 0.2, 6);
  const geometry = compose(THREE, [
    { geo: flat, color: '#ffffff' },
    { geo: pole, color: '#3a3f47', pos: [0, H / 2, 0] },
  ]);
  sail.dispose();
  flat.dispose();
  pole.dispose();
  return geometry;
}
