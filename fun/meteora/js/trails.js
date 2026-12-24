/* Meteora — the trails ships and missiles leave.

   A dogfight is easier to read when it draws itself: every small craft
   drags two thin ribbons of light from its engines, blue for the Watch,
   red for the Harrow, brighter on the burner, and every missile one of its
   own. A ribbon is where the ship has been over the last second or so; it
   thins and fades toward its tail and always turns its flat side to the
   eye. All of them are one mesh, rewritten every frame. */

import * as THREE from 'three';
import { hardpoints } from './hardpoints.js';

const POINTS = 26, STEP = 0.045, RIBBONS = 72, RANGE = 3200;
const COLOURS = { watch: [0.34, 0.55, 1], civil: [1, 0.72, 0.42], harrow: [1, 0.2, 0.05] };
const MISSILE = [1, 0.62, 0.3], TORPEDO = [0.6, 0.78, 1];

const VERTEX = /* glsl */`
attribute vec3 aAlong;    // the way the ribbon runs here
attribute vec4 aLight;    // colour, already faded
attribute float aSide;    // half-width, one sign per edge
varying vec3 vLight;
varying float vEdge;
void main() {
  vec3 eye = normalize(position - cameraPosition);
  vec3 across = cross(aAlong, eye);
  // Run end on at the eye there is no flat side to turn.
  float l = length(across);
  vLight = aLight.rgb * smoothstep(0.02, 0.2, l);
  vEdge = sign(aSide);
  // Never thinner than a pixel or so, only dimmer.
  float far = length(position - cameraPosition), least = far * 0.0011;
  float half_ = max(abs(aSide), least);
  // Round the camera's own ship they are only a hint: a ribbon metres from
  // the lens is a beam across the screen.
  vLight *= abs(aSide) / half_ * (0.22 + 0.78 * smoothstep(20.0, 140.0, far));
  gl_Position = projectionMatrix * viewMatrix * vec4(position + across / max(l, 1e-4) * half_ * vEdge, 1.0);
}`;
const FRAGMENT = /* glsl */`
varying vec3 vLight;
varying float vEdge;
void main() {
  float k = 1.0 - vEdge * vEdge;
  gl_FragColor = vec4(vLight * k * k, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createTrails(scene) {
  const n = RIBBONS * POINTS * 2;
  const pos = new Float32Array(n * 3), along = new Float32Array(n * 3), light = new Float32Array(n * 4), side = new Float32Array(n);
  const index = [];
  for (let r = 0; r < RIBBONS; r++) for (let i = 0; i < POINTS - 1; i++) {
    const a = (r * POINTS + i) * 2;
    index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(index);
  const attrs = [['position', pos, 3], ['aAlong', along, 3], ['aLight', light, 4], ['aSide', side, 1]].map(([name, array, size]) => {
    const a = new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  });
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  }));
  mesh.frustumCulled = false;
  scene.add(mesh);

  /* By owner: `points` is POINTS × (position, brightness), newest first in
     time order from `head`; the live end follows the ship every frame. */
  const ribbons = new Map(), q = new THREE.Quaternion(), v = new THREE.Vector3();
  let clock = 0, stamp = 0, used = 0;

  const follow = (key, x, y, z, bright, width, colour, push) => {
    let r = ribbons.get(key);
    if (!r) {
      ribbons.set(key, r = { points: new Float32Array(POINTS * 4), count: 0, head: 0, width, colour, stamp });
      push = true;
    }
    // A jump (a ship put somewhere else) starts a new ribbon.
    const h = r.head * 4;
    if (r.count && Math.abs(x - r.points[h]) + Math.abs(y - r.points[h + 1]) + Math.abs(z - r.points[h + 2]) > 400) { r.count = 0; push = true; }
    r.stamp = stamp;
    if (push) { r.head = (r.head + POINTS - 1) % POINTS; r.count = Math.min(POINTS, r.count + 1); }
    const o = r.head * 4, P = r.points;
    P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = bright;
  };
  function write(r) {
    if (used >= RIBBONS || r.count < 2) return;
    const base = used++ * POINTS * 2, P = r.points;
    for (let i = 0; i < POINTS; i++) {
      // A short ribbon's spare points gather at its tail.
      const k = Math.min(i, r.count - 1), o = ((r.head + k) % POINTS) * 4;
      const a = ((r.head + Math.max(0, k - 1)) % POINTS) * 4, b = ((r.head + Math.min(r.count - 1, k + 1)) % POINTS) * 4;
      let dx = P[a] - P[b], dy = P[a + 1] - P[b + 1], dz = P[a + 2] - P[b + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      dx /= l; dy /= l; dz /= l;
      const t = i / (POINTS - 1), bright = P[o + 3] * (1 - t) * (1 - t) * Math.min(1, t * 8), w = r.width * (1 - 0.6 * t);
      for (let s = 0; s < 2; s++) {
        const j = base + 2 * i + s;
        pos[3 * j] = P[o]; pos[3 * j + 1] = P[o + 1]; pos[3 * j + 2] = P[o + 2];
        along[3 * j] = dx; along[3 * j + 1] = dy; along[3 * j + 2] = dz;
        light[4 * j] = r.colour[0] * bright; light[4 * j + 1] = r.colour[1] * bright; light[4 * j + 2] = r.colour[2] * bright;
        side[j] = s ? w : -w;
      }
    }
  }

  return {
    mesh,
    /* `poseOf(id)`: where a ship is drawn this frame. */
    update(world, poseOf, camera, dt) {
      stamp++;
      clock += dt;
      const push = clock >= STEP;
      if (push) clock %= STEP;
      for (const e of world.entities) {
        if (!e.alive || e.big || e.folding || e.hidden || !e.def) continue;
        const pose = poseOf(e.id), nozzles = hardpoints(e.model).nozzles;
        if (!pose || !nozzles.length || pose.position.distanceToSquared(camera.position) > RANGE * RANGE) continue;
        const ship = e.ship, speed = Math.hypot(ship.vel[0], ship.vel[1], ship.vel[2]);
        const bright = Math.min(1, speed / 220) * (0.55 + (ship.afterburner ? 1.1 : 0) + (ship.drifting ? 0.8 : 0));
        const colour = COLOURS[e.def.faction] ?? COLOURS.watch;
        q.copy(pose.quaternion);
        // The outermost engines, one each side.
        let left = nozzles[0], right = nozzles[0];
        for (const nz of nozzles) { if (nz.pos[0] < left.pos[0]) left = nz; if (nz.pos[0] > right.pos[0]) right = nz; }
        for (const nz of left === right ? [left] : [left, right]) {
          v.set(nz.pos[0], nz.pos[1], nz.pos[2]).applyQuaternion(q).add(pose.position);
          follow(`${e.id}${nz === left ? 'l' : 'r'}`, v.x, v.y, v.z, bright, Math.max(0.22, 0.42 * (nz.size ?? 0.5)), colour, push);
        }
      }
      for (const m of world.weapons.missiles) {
        const torpedo = !!m.p.torpedo;
        follow(`m${m.id}`, m.pos[0], m.pos[1], m.pos[2], m.motor ? 1.5 : 0.3, torpedo ? 1.6 : 0.5, m.team === 1 ? COLOURS.harrow : torpedo ? TORPEDO : MISSILE, push);
      }
      used = 0;
      for (const [key, r] of ribbons) {
        // Whoever drew it has gone: it runs out from the tail.
        if (r.stamp !== stamp && push && --r.count < 2) { ribbons.delete(key); continue; }
        write(r);
      }
      geometry.setDrawRange(0, used * (POINTS - 1) * 6);
      mesh.visible = used > 0;
      const verts = used * POINTS * 2;
      for (const a of attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, verts * a.itemSize); a.needsUpdate = true; }
    },
    clear() { ribbons.clear(); },
  };
}
