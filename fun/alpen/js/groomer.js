/* The piste groomer: out on the hill with its beacon turning, crawling up
   against the traffic beside the line.

   One is alive at a time. It is solid like a hut, except that it moves. The
   bank of snow it pushes faces the traffic, so to somebody coming down fast
   enough it is a ramp, and over the cab in the air pays. */

import { compose } from './geom.js';
import { getWorldSeed, hash2 } from './noise.js';
import { corridorHalfAt, guideAt, heightAt } from './terrain.js';
import { HARD, RENDER } from './config.js';
import { builtIn } from './bigair.js';
import { tunnelNear } from './iceTunnel.js';
import { railsIn } from './rails.js';
import { finishZ } from './race.js';
import { RIVAL, rivalAt } from './rivals.js';

export const GROOMER = {
  first: 1900,          // metres down the hill
  every: 3100,
  jitter: 900,
  climb: 2.2,           // m/s uphill
  reach: 90,            // metres of hill it may climb while in sight
  offset: [9, 12.5],    // metres off the line: past the rails, inside the edge
  hw: 2.15, hd: 3.7,
  deck: 1.55,           // how high the blade, the tracks and the tail stand
  cab: { hw: 0.95, hd: 0.95, z: 0.95, top: 2.7 },
  bank: { half: 2.1, side: 1.3, from: 4.0, length: 8, height: 1.75 },
};

/* The bank, as height on top of the hill's. Kept here and not in the terrain,
   because it moves: `world.height` in main.js adds the two. */
const bank = { on: false, x: 0, z: 0, lean: 0 };
export function bankAt(x, z) {
  if (!bank.on) return 0;
  const B = GROOMER.bank;
  const s = 1 - (z - bank.z) / B.length;       // 0 at its foot, 1 at the lip
  if (s <= 0 || s > 1) return 0;
  const a = (Math.abs(x - bank.x - (z - bank.z) * bank.lean) - B.half) / B.side;
  if (a >= 1) return 0;
  const edge = a <= 0 ? 1 : 1 - a * a * (3 - 2 * a);
  return B.height * s * s * edge;
}

const found = [];

// Somebody waiting for a race, their arch, or the end of the run
function meetsPeople(lo, hi) {
  const end = finishZ();
  if (end > lo && end < hi) return true;
  for (let k = Math.max(0, Math.floor(-hi / RIVAL.every) - 1); k * RIVAL.every < -lo; k++) {
    const { from, to } = rivalAt(k);
    if ((from > lo && from < hi) || (to > lo && to < hi)) return true;
  }
  return false;
}

/* Where the k-th one starts, or null where there is no room for it. */
export function groomerAt(k) {
  if (k < 0) return null;
  const G = GROOMER;
  let z = -(G.first + k * G.every + hash2(k, 6121, 1) * G.jitter);
  const last = z - 900;
  const side = hash2(k, 6121, 2) < 0.5 ? -1 : 1;
  const off = G.offset[0] + hash2(k, 6121, 3) * (G.offset[1] - G.offset[0]);
  for (; z > last; z -= 30) {
    const upper = z + G.reach;
    if (builtIn(z - 30, upper + 60) || tunnelNear(z - 10, upper + 10)
      || meetsPeople(z - 20, upper + 20) || railsIn(z - 10, upper + 10, found).some((r) => r.side === side)) continue;
    if (Math.min(corridorHalfAt(z), corridorHalfAt(upper)) < off + 6) continue;
    return { k, z, side, off };
  }
  return null;
}

function machine(THREE) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const wheel = new THREE.CylinderGeometry(1, 1, 1, 14);
  const red = '#d8301f';
  const dark = '#1b1e23';
  const parts = [
    { geo: box, color: red, pos: [0, 1.15, 0.1], scale: [1.9, 0.72, 4.3] },
    { geo: box, color: '#f4efe6', pos: [0, 0.98, 0.1], scale: [1.93, 0.14, 4.33] },
    // The cab leans forward over the blade
    { geo: box, color: red, pos: [0, 1.58, 0.95], scale: [1.86, 0.3, 1.6] },
    { geo: box, color: '#16283a', pos: [0, 2.12, 1.0], rot: [-0.12, 0, 0], scale: [1.72, 0.86, 1.42] },
    { geo: box, color: '#6f93ad', pos: [0.42, 2.2, 1.715], rot: [-0.12, 0, 0.5], scale: [0.16, 0.62, 0.01] },
    { geo: box, color: '#c92a1a', pos: [0, 2.1, 0.32], scale: [1.84, 0.9, 0.12] },
    { geo: box, color: red, pos: [0, 2.58, 0.95], scale: [1.9, 0.12, 1.75] },
    { geo: box, color: '#30363f', pos: [0, 1.62, -1.1], scale: [1.7, 0.28, 1.9] },
    { geo: box, color: dark, pos: [0, 2.72, 1.62], scale: [1.5, 0.12, 0.12] },
    { geo: wheel, color: '#777f8a', pos: [0.72, 2.15, -0.25], scale: [0.06, 1.1, 0.06] },
    // The blade on its arms, and the tiller with its flap behind
    { geo: box, color: '#e9a21a', pos: [0, 0.52, 3.35], rot: [-0.16, 0, 0], scale: [3.5, 0.8, 0.13] },
    { geo: box, color: dark, pos: [0, 0.16, 3.44], scale: [3.5, 0.12, 0.16] },
    { geo: box, color: '#3b424c', pos: [0, 0.55, -2.85], scale: [4.4, 0.42, 0.7] },
    { geo: box, color: dark, pos: [0, 0.24, -3.4], rot: [0.32, 0, 0], scale: [4.4, 0.06, 0.8] },
  ];
  for (const s of [-1, 1]) {
    parts.push(
      { geo: box, color: '#c92a1a', pos: [s * 0.86, 2.1, 1.66], rot: [-0.12, 0, 0], scale: [0.1, 0.9, 0.1] },
      { geo: box, color: dark, pos: [s * 1.12, 2.15, 1.75], scale: [0.2, 0.34, 0.05] },
      { geo: box, color: '#e9a21a', pos: [s * 2.0, 0.5, 3.6], rot: [0, -s * 0.55, 0], scale: [0.8, 0.8, 0.12] },
      { geo: box, color: '#3b424c', pos: [s * 0.6, 0.6, 2.7], scale: [0.16, 0.2, 1.3] },
      { geo: box, color: '#3b424c', pos: [s * 0.6, 0.72, -2.3], scale: [0.16, 0.2, 0.9] },
      { geo: box, color: dark, pos: [s * 1.38, 0.95, 0.1], scale: [0.95, 0.12, 3.6] },
      { geo: box, color: dark, pos: [s * 1.38, 0.07, 0.1], scale: [0.95, 0.12, 3.3] },
      { geo: wheel, color: dark, pos: [s * 1.38, 0.5, 1.9], rot: [0, 0, Math.PI / 2], scale: [0.5, 0.95, 0.5] },
      { geo: wheel, color: dark, pos: [s * 1.38, 0.5, -1.7], rot: [0, 0, Math.PI / 2], scale: [0.5, 0.95, 0.5] },
    );
    for (let i = 0; i < 4; i++) {
      parts.push({ geo: wheel, color: '#59616c', pos: [s * 1.38, 0.42, 1.2 - i * 0.75], rot: [0, 0, Math.PI / 2], scale: [0.32, 0.9, 0.32] });
    }
    for (let i = 0; i < 11; i++) {
      parts.push({ geo: box, color: '#8b939e', pos: [s * 1.38, 1.03, 1.75 - i * 0.33], scale: [0.95, 0.05, 0.05] });
    }
  }
  const g = compose(THREE, parts);
  box.dispose();
  wheel.dispose();
  return g;
}

// Snow a blade has turned over: lumps of every size, tiling, bright on top
function ploughedSnow(THREE) {
  const n = 128;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0, o = 0; y < n; y++) {
    for (let x = 0; x < n; x++, o += 4) {
      let h = 0;
      for (const [cells, weight] of [[6, 0.45], [14, 0.33], [32, 0.22]]) {
        const u = x / n * cells;
        const v = y / n * cells;
        const at = (i, j) => hash2((Math.floor(u) + i) % cells, (Math.floor(v) + j) % cells, 6200 + cells);
        const s = u % 1;
        const t = v % 1;
        const fs = s * s * (3 - 2 * s);
        const ft = t * t * (3 - 2 * t);
        const low = at(0, 0) + (at(1, 0) - at(0, 0)) * fs;
        const high = at(0, 1) + (at(1, 1) - at(0, 1)) * fs;
        h += weight * (low + (high - low) * ft);
      }
      data.fill(226 + 29 * h, o, o + 3);
      data[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 5);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createGroomer(THREE, shading, on) {
  const group = new THREE.Group();
  group.name = 'groomer';
  const body = new THREE.Mesh(machine(THREE),
    shading.apply(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15 })));
  body.castShadow = body.receiveShadow = true;
  group.add(body);

  // Work lights along the roof, and a beacon that turns
  const lampGeo = compose(THREE, [-0.6, -0.2, 0.2, 0.6].map((x) => (
    { geo: new THREE.BoxGeometry(0.26, 0.14, 0.06), color: '#ffffff', pos: [x, 2.72, 1.7] })));
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  group.add(new THREE.Mesh(lampGeo, lampMat));
  const beaconMat = new THREE.MeshBasicMaterial();
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.2, 10), beaconMat);
  beacon.position.set(-0.6, 2.74, 0.4);
  group.add(beacon);

  const dot = document.createElement('canvas');
  dot.width = dot.height = 64;
  const ink = dot.getContext('2d');
  const fade = ink.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, '#ffffff');
  fade.addColorStop(0.12, 'rgba(255,255,255,0.55)');
  fade.addColorStop(0.3, 'rgba(255,255,255,0.2)');
  fade.addColorStop(0.6, 'rgba(255,255,255,0.045)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  ink.fillStyle = fade;
  ink.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(dot);
  const flare = (x, y, z, size) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    s.position.set(x, y, z);
    s.scale.setScalar(size);
    group.add(s);
    return s;
  };
  const amber = flare(-0.6, 2.8, 0.4, 5);
  const white = flare(0, 2.72, 1.9, 6);
  // What the work lights put on the snow in front of the blade
  const pool = new THREE.CircleGeometry(1, 28);
  pool.rotateX(-Math.PI / 2);
  pool.scale(3.6, 1, 6);
  const shine = new Float32Array(pool.attributes.position.count * 3);
  shine.fill(1, 0, 3);
  pool.setAttribute('color', new THREE.BufferAttribute(shine, 3));
  const lit = new THREE.Mesh(pool, shading.apply(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  }), { fog: false }));
  lit.position.set(0, 0.14, 7.6);
  lit.renderOrder = 2;
  group.add(lit);
  group.visible = false;

  // The bank follows the snow point by point, so it is laid in the world
  const ACROSS = 14;
  const ALONG = 12;
  const heap = new THREE.PlaneGeometry(1, 1, ACROSS, ALONG);
  const paint = new Float32Array(heap.attributes.position.count * 3);
  for (let j = 0, o = 0; j <= ALONG; j++) {
    for (let i = 0; i <= ACROSS; i++, o += 3) {
      // Dyed along both edges, as every made jump on the hill is
      const dyed = j > 1 && (i === 3 || i === ACROSS - 3);
      paint.set(dyed ? [0.10, 0.36, 0.78] : [0.88, 0.97, 1.06], o);
    }
  }
  heap.setAttribute('color', new THREE.BufferAttribute(paint, 3));
  const lumps = ploughedSnow(THREE);
  const mound = new THREE.Mesh(heap, shading.apply(new THREE.MeshLambertMaterial({
    vertexColors: true, side: THREE.DoubleSide, map: lumps, bumpMap: lumps, bumpScale: 1.6,
  })));
  mound.name = 'groomer-bank';
  mound.receiveShadow = true;
  mound.frustumCulled = false;
  mound.visible = false;

  function layBank() {
    const B = GROOMER.bank;
    const wide = B.half + B.side;
    const p = heap.attributes.position;
    for (let j = 0, v = 0; j <= ALONG; j++) {
      const s = B.length * (1 - j / ALONG);
      const z = bank.z + s;
      for (let i = 0; i <= ACROSS; i++, v++) {
        const x = bank.x + s * bank.lean + (i / ACROSS * 2 - 1) * wide;
        const h = bankAt(x, z + 1e-4);
        p.setXYZ(v, x - bank.x, heightAt(x, z) + h + (h > 0.02 ? 0.02 : -0.06) - group.position.y, s);
      }
    }
    p.needsUpdate = true;
    heap.computeVertexNormals();
    mound.position.set(bank.x, group.position.y, bank.z);
  }

  const contact = { hit: false };
  const solid = (hw, hd, along, top) => ({ type: 'groomer', kind: HARD, r: Math.hypot(hw, hd), hw, hd, along, over: top,
    x: 0, z: 0, cos: 1, sin: 0, top: 0, cameraPad: 0.55, volume: true, contact });
  const { cab } = GROOMER;
  const boxes = [solid(GROOMER.hw, GROOMER.hd, 0, GROOMER.deck), solid(cab.hw, cab.hd, cab.z, cab.top)];
  const solids = [];
  const up = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const across = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let k = -1;
  let slot = null;
  let seed = NaN;
  let gone = 0;            // metres climbed
  let clock = 0;
  let side = 0;            // the rider's last side of it, up or down the hill

  // The next one that is still ahead of z
  function find(z) {
    seed = getWorldSeed();
    slot = null;
    for (k = Math.max(0, Math.floor((-z - GROOMER.first - GROOMER.jitter - 900) / GROOMER.every)); !slot; k++) {
      const next = groomerAt(k);
      if (next && next.z < z) slot = next;
    }
    gone = 0;
    side = 1;
    contact.hit = false;
  }

  function update(dt, rider, w) {
    const p = rider.pos;
    clock += dt;
    if (!slot || seed !== getWorldSeed() || slot.z + gone - p.z > 60) find(p.z);
    const away = p.z - slot.z;
    group.visible = away < RENDER.fogFar;
    solids.length = 0;
    mound.visible = bank.on = group.visible;
    if (!group.visible) return;
    /* The driver stops for somebody lying in the way, and for anybody on the
       bank: a lip that creeps forward under a board leaves it past the edge
       and still on the ground, which costs it all of its speed. */
    const inTheWay = away > 0 && away - gone < 14
      && (rider.speed < 4 || Math.abs(p.x - group.position.x) < 4);
    if (away < 420 && !inTheWay) gone = Math.min(GROOMER.reach, gone + GROOMER.climb * dt);
    const z = slot.z + gone;
    const x = guideAt(z) + slot.side * slot.off;
    const y = heightAt(x, z);
    // Seated on the snow under its tracks, nose up the hill along the line
    ahead.set(guideAt(z + 2) - guideAt(z - 2), heightAt(guideAt(z + 2) + slot.side * slot.off, z + 2)
      - heightAt(guideAt(z - 2) + slot.side * slot.off, z - 2), 4).normalize();
    across.set(2.8, heightAt(x + 1.4, z) - heightAt(x - 1.4, z), 0).normalize();
    up.crossVectors(ahead, across).normalize();
    across.crossVectors(up, ahead);
    group.quaternion.setFromRotationMatrix(basis.makeBasis(across, up, ahead));
    group.position.set(x, y - 0.04, z);
    body.position.y = gone < GROOMER.reach ? Math.sin(clock * 31) * 0.008 : 0;

    const yaw = Math.atan2(ahead.x, ahead.z);
    for (const box of boxes) {
      box.cos = Math.cos(yaw);
      box.sin = Math.sin(yaw);
      box.x = x + box.along * box.sin;
      box.z = z + box.along * box.cos;
      box.top = y + box.over;
      solids.push(box);
    }
    bank.lean = ahead.x / ahead.z;
    bank.x = x + GROOMER.bank.from * bank.lean;
    bank.z = z + GROOMER.bank.from;
    if (away < 260) layBank();

    const spin = Math.max(0, Math.cos(clock * 7)) ** 6;
    const night = w.night;
    beaconMat.color.setRGB(1, 0.42, 0.04).multiplyScalar(0.5 + 3.5 * spin);
    amber.material.color.setRGB(1, 0.45, 0.08).multiplyScalar(spin * (0.35 + 0.65 * night));
    lampMat.color.setScalar(0.9 + night * 3);
    // The lamps look up the hill, so past the cab only their spill is left
    white.material.color.setRGB(1, 0.94, 0.82).multiplyScalar((0.12 + night * 0.8) * (p.z > z ? 1 : 0.25));

    lit.visible = night > 0.05;
    lit.material.opacity = night * 0.75;

    // Over it, not past it
    const now = p.z > z ? 1 : -1;
    if (now < side && Math.abs(p.x - x) < GROOMER.hw && p.y > y + GROOMER.deck && rider.state === 'air') on.over();
    side = now;
  }

  function reset() { slot = null; group.visible = mound.visible = bank.on = false; solids.length = 0; }

  return { group, mound, solids, update, reset, get slot() { return slot; }, get z() { return slot ? slot.z + gone : NaN; } };
}
