/* Snowmen: somebody has been building them along the edge of the piste, and
   they are there to be ridden through.

   One, or a family of two or three, stands just inside the groomed edge every
   few hundred metres: off the racing line, so going through one is a choice.
   A rider who does goes through a cloud of powder and is paid for it, a little
   more for each in a row. They cost no speed and put nobody down. Now and
   then one that stands alone is gold, and worth several.

   `snowmenIn` says where they stand, as a pure function of the seed;
   `createSnowmen` draws them and knocks them over. */

import { compose } from './geom.js';
import { kickersIn } from './bigair.js';
import { onHutGround } from './huts.js';
import { centersAt, corridorHalfAt, guideAt, heightAt, nearestCenter, pipeAt, sideHitsIn } from './terrain.js';
import { hash2 } from './noise.js';

export const SNOWMEN = {
  from: 260,             // metres down the hill before the first
  cell: 170,             // one place in every stretch this long…
  chance: 0.62,          // …this often
  edgeIn: 4,             // metres inside the groomed edge
  lineClear: 6,          // and never nearer the racing line than this
  gold: 0.3,             // of those standing alone, how many are gold
  family: [1, 0.78, 0.55],   // sizes, the tallest 1.9 m
  apart: 1.5,            // metres between two of a family
  reach: 0.55,           // metres, added to a snowman's own radius
  ahead: 700,
  behind: 60,
};
const BODY = 0.62;       // radius of the bottom ball at size 1
const TALL = 1.9;
const HASH = 6203;
const MOST = 18;         // drawn at once

const hits = [];
const kickers = [];
const centres = [0, 0];

/* Every snowman standing in [zLo, zHi): where, how big, and which family
   (`cell`) and member (`n`) it is. */
export function snowmenIn(zLo, zHi, out = []) {
  out.length = 0;
  const S = SNOWMEN;
  const cLo = Math.max(0, Math.floor((-zHi - S.from) / S.cell));
  const cHi = Math.floor((-zLo - S.from) / S.cell);
  for (let cell = cLo; cell <= cHi; cell++) {
    if (hash2(cell, HASH, 1) > S.chance) continue;
    const z = -(S.from + (cell + 0.15 + 0.7 * hash2(cell, HASH, 2)) * S.cell);
    if (z < zLo || z >= zHi) continue;
    const line = guideAt(z);
    if (pipeAt(line, z) || kickersIn(z - 30, z + 110, kickers).length) continue;
    const centre = nearestCenter(line, z);
    const half = corridorHalfAt(z);
    // The side with more room, so the line never runs through them
    const lean = line - centre;
    let side = Math.abs(lean) > 1 ? -Math.sign(lean) : hash2(cell, HASH, 3) < 0.5 ? -1 : 1;
    // Where the run has forked, the outside edge: the inside one is the island's
    const [left, right] = centersAt(z, centres);
    if (right - left > 1) side = centre < (left + right) / 2 ? -1 : 1;
    const x = centre + side * (half - S.edgeIn);
    if (Math.abs(x - line) < S.lineClear || onHutGround(x, z)) continue;
    // Not on the face of a side hit, where a rider is looking at the lip
    if (sideHitsIn(z - 30, z + 30, hits).some((h) => Math.abs(h.x - x) < h.halfWidth + 3)) continue;
    const count = 1 + Math.floor(hash2(cell, HASH, 4) * 3);
    const gold = count === 1 && hash2(cell, HASH, 6) < S.gold;
    for (let n = 0; n < count; n++) {
      out.push({
        cell, n, z: z - n * 0.5,
        // The family stands in towards the piste, the smallest nearest it
        x: x - side * n * S.apart,
        size: S.family[n], gold,
        turn: (hash2(cell * 4 + n, HASH, 5) - 0.5) * 1.2,
      });
    }
  }
  return out;
}

/* Whether a rider going from (x0, z0) to (x1, z1), `over` metres above the
   snow, went through one. The whole step, so a slow frame cannot skip it. */
export function strikes(man, x0, z0, x1, z1, over) {
  if (over >= TALL * man.size) return false;
  const r = BODY * man.size + SNOWMEN.reach;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((man.x - x0) * dx + (man.z - z0) * dz) / len2)) : 1;
  const ax = x0 + dx * t - man.x;
  const az = z0 + dz * t - man.z;
  return ax * ax + az * az < r * r;
}

/* `on(man, inRow)` is told of each one ridden through, and how many that
   makes without a family passed by. */
export function createSnowmen(THREE, shading, spray, on) {
  const ball = (r, y, squash = 0.88) => ({
    geo: new THREE.SphereGeometry(r, 12, 9), pos: [0, y, 0], scale: [1, squash, 1], color: '#f4f7fb',
  });
  const coal = (x, y, z, r = 0.045) => ({
    geo: new THREE.SphereGeometry(r, 6, 4), pos: [x, y, z], color: '#1b1d22',
  });
  const arm = (side) => ({
    geo: new THREE.CylinderGeometry(0.022, 0.03, 0.8, 5),
    pos: [side * 0.68, 1.12, 0], rot: [0, 0, -side * 1.05], color: '#4f3a28',
  });
  // Facing up the hill, +z: the way a rider comes at them
  const geometry = compose(THREE, [
    ball(BODY, 0.5), ball(0.45, 1.16), ball(0.31, 1.66, 0.95),
    { geo: new THREE.ConeGeometry(0.06, 0.34, 6), pos: [0, 1.66, 0.42], rot: [Math.PI / 2, 0, 0], color: '#f0742a' },
    coal(-0.11, 1.75, 0.27), coal(0.11, 1.75, 0.27),
    coal(0, 1.32, 0.42), coal(0, 1.12, 0.45), coal(0, 0.92, 0.42),
    arm(-1), arm(1),
    { geo: new THREE.TorusGeometry(0.27, 0.07, 6, 12), pos: [0, 1.43, 0], rot: [Math.PI / 2, 0, 0], color: '#c2263a' },
    { geo: new THREE.CylinderGeometry(0.2, 0.22, 0.26, 10), pos: [0, 2.02, 0], color: '#22252c' },
    { geo: new THREE.CylinderGeometry(0.34, 0.34, 0.035, 12), pos: [0, 1.9, 0], color: '#22252c' },
  ]);
  const mesh = new THREE.InstancedMesh(geometry,
    shading.apply(new THREE.MeshLambertMaterial({ vertexColors: true })), MOST);
  mesh.name = 'snowmen';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;

  const live = [];
  const down = new Set();    // `cell:n` of those ridden through, while in range
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);
  // Multiplied into the paint: the snow turns gold and the coal stays coal
  const snow = new THREE.Color('#ffffff');
  const gold = new THREE.Color('#ffc21f');
  let builtAt = Infinity;
  let inRow = 0;
  let rowCell = -1;
  let px = NaN;
  let pz = 0;

  function build(z) {
    builtAt = z;
    snowmenIn(z - SNOWMEN.ahead, z + SNOWMEN.behind, live);
    for (const key of down) {
      if (!live.some((man) => `${man.cell}:${man.n}` === key)) down.delete(key);
    }
    let count = 0;
    for (const man of live) {
      man.gone = down.has(`${man.cell}:${man.n}`);
      if (man.gone || count >= MOST) continue;
      at.set(man.x, heightAt(man.x, man.z) - 0.06 * man.size, man.z);
      q.setFromAxisAngle(upAxis, man.turn);
      mesh.setColorAt(count, man.gold ? gold : snow);
      mesh.setMatrixAt(count++, m.compose(at, q, scale.setScalar(man.size)));
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  function reset(z) {
    down.clear();
    inRow = 0;
    rowCell = -1;
    px = NaN;
    build(z);
  }

  function update(rider, playing) {
    const { x, z } = rider.pos;
    if (builtAt - z > 90 || z > builtAt) build(z);
    const x0 = Number.isNaN(px) ? x : px;
    const z0 = Number.isNaN(px) ? z : pz;
    px = x;
    pz = z;
    if (!playing || rider.state === 'fall') return;
    const over = rider.pos.y - heightAt(x, z);
    let struck = false;
    for (const man of live) {
      if (man.gone) continue;
      // A family ridden past whole ends the row
      if (man.n === 0 && man.z > z + 8 && man.cell > rowCell) {
        rowCell = man.cell;
        inRow = 0;
      }
      if (!strikes(man, x0, z0, x, z, over)) continue;
      man.gone = true;
      struck = true;
      down.add(`${man.cell}:${man.n}`);
      rowCell = man.cell;
      inRow++;
      at.set(man.x, heightAt(man.x, man.z) + 0.9 * man.size, man.z);
      spray.burst(at, rider.vel.x * 0.12, rider.vel.z * 0.12, Math.round(34 * man.size), 1);
      on(man, inRow);
    }
    if (struck) build(builtAt);
  }

  return { mesh, reset, update, get live() { return live; } };
}
