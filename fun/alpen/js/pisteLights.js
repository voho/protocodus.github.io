/* Floodlights along the piste, as a night-skiing run has them: a mast every
   sixty metres on alternate sides, a lamp that comes on at dusk and goes off
   at dawn, and its pool of light on the snow. The masts stand all day. */

import { centersAt, corridorHalfAt, heightAt } from './terrain.js';
import { compose } from './geom.js';

const LIGHTS = {
  every: 60,      // metres between masts
  from: 90,       // none on the start flat
  off: 2.6,       // metres outside the piste edge
  height: 7.2,
  reach: 3.2,     // how far the arm holds the lamp in over the piste
  pool: 17,       // metres of lit snow under a lamp
  behind: 90,
  ahead: 560,
  // Share of the night at which the lamps start to come on, and are full
  lit: [0.22, 0.5],
};

// The pool's rings: share of the radius and share of the light, rim dark
const RINGS = [[0.3, 0.8], [0.62, 0.32], [1, 0]];
const SPOKES = 16;
const LIFT = 0.2;   // metres above the snow, clear of its drawn relief

function mastGeometry(THREE) {
  const tube = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const h = LIGHTS.height;
  const geometry = compose(THREE, [
    { geo: tube, color: '#5b6066', pos: [0, h / 2 - 0.4, 0], scale: [0.2, h + 0.8, 0.2] },
    { geo: tube, color: '#5b6066', pos: [LIGHTS.reach / 2, h, 0], rot: [0, 0, Math.PI / 2], scale: [0.11, LIGHTS.reach, 0.11] },
    { geo: box, color: '#2b2e33', pos: [LIGHTS.reach, h - 0.06, 0], scale: [0.62, 0.16, 0.34] },
    // The snow that sits on the arm and the lamp
    { geo: box, color: '#f4f8fc', pos: [LIGHTS.reach * 0.55, h + 0.08, 0], scale: [LIGHTS.reach * 0.8, 0.07, 0.13] },
  ]);
  tube.dispose();
  box.dispose();
  return geometry;
}

export function createPisteLights(THREE, shading) {
  const group = new THREE.Group();
  group.name = 'piste-lights';
  const count = Math.ceil((LIGHTS.behind + LIGHTS.ahead) / LIGHTS.every) + 1;

  const masts = new THREE.InstancedMesh(mastGeometry(THREE),
    shading.apply(new THREE.MeshLambertMaterial({ vertexColors: true })), count);
  masts.name = 'piste-light-masts';

  const uniforms = { uLit: { value: 0 }, uFar: { value: 1000 } };
  const glowMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec2 vP; varying float vNear;
      uniform float uFar;
      void main() {
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vP = position.xy * 2.0;
        float d = -mv.z;
        vNear = 1.0 - smoothstep(uFar * 0.45, uFar * 0.95, d);
        // Held to a few pixels a long way off: a string of lamps down the hill
        mv.xy += position.xy * (5.0 + d * 0.02);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec2 vP; varying float vNear;
      uniform float uLit;
      void main() {
        float r = length(vP);
        float halo = pow(max(0.0, 1.0 - r), 3.0) * 0.9;
        float core = smoothstep(0.22, 0.05, r);
        vec3 c = vec3(1.0, 0.86, 0.62) * halo + vec3(2.4, 2.2, 1.8) * core;
        gl_FragColor = vec4(c * uLit * vNear, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMat, count);
  glows.renderOrder = 4;

  /* The pools are one mesh draped over the snow, ring by ring: a flat disc
     this wide sinks into any slope that is not a plane. */
  const ringVerts = 1 + RINGS.length * SPOKES;
  const poolPos = new Float32Array(count * ringVerts * 3);
  const poolColour = new Float32Array(count * ringVerts * 3);
  const poolIndex = [];
  for (let n = 0; n < count; n++) {
    const base = n * ringVerts;
    poolColour.set([1.0, 0.84, 0.58], base * 3);
    RINGS.forEach(([, glow], r) => {
      for (let i = 0; i < SPOKES; i++) {
        const v = base + 1 + r * SPOKES + i;
        const next = base + 1 + r * SPOKES + (i + 1) % SPOKES;
        poolColour.set([1.0 * glow, 0.84 * glow, 0.58 * glow], v * 3);
        if (r === 0) poolIndex.push(base, next, v);
        else poolIndex.push(v - SPOKES, next - SPOKES, next, v - SPOKES, next, v);
      }
    });
  }
  const disc = new THREE.BufferGeometry();
  disc.setAttribute('position', new THREE.BufferAttribute(poolPos, 3));
  disc.setAttribute('color', new THREE.BufferAttribute(poolColour, 3));
  disc.setIndex(poolIndex);
  // Its own shader, so the light on the snow fades into the weather with the
  // lamp above it: additive light cannot take the scene's fog.
  const poolMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute vec3 color;
      varying vec3 vGlow;
      uniform float uFar; uniform float uLit;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vGlow = color * uLit * 0.9 * (1.0 - smoothstep(uFar * 0.45, uFar * 0.95, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vGlow;
      void main() { gl_FragColor = vec4(vGlow, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  });
  const pools = new THREE.Mesh(disc, poolMat);
  pools.renderOrder = 2;

  for (const mesh of [masts, glows, pools]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  masts.count = glows.count = 0;
  disc.setDrawRange(0, 0);
  masts.castShadow = true;

  const centres = [];
  const at = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  let builtAt = Infinity;

  // The run goes down -z; mast `k` stands `k * every` metres down it.
  function rebuild(z) {
    builtAt = z;
    const first = Math.max(Math.ceil(LIGHTS.from / LIGHTS.every), Math.floor((-z - LIGHTS.behind) / LIGHTS.every));
    const last = Math.floor((-z + LIGHTS.ahead) / LIGHTS.every);
    let n = 0;
    for (let k = first; k <= last && n < count; k++, n++) {
      const side = k % 2 ? 1 : -1;
      const pz = -k * LIGHTS.every;
      centersAt(pz, centres);
      const edge = (side < 0 ? centres[0] : centres[1]) + side * corridorHalfAt(pz);
      const x = edge + side * LIGHTS.off;
      const lampX = x - side * LIGHTS.reach;
      // The arm is built along +X, so the left-hand mast is as built and the
      // right-hand one turns round to reach back over the piste.
      turn.setFromAxisAngle(up, side < 0 ? 0 : Math.PI);
      masts.setMatrixAt(n, m.compose(at.set(x, heightAt(x, pz), pz), turn, one));
      glows.setMatrixAt(n, m.compose(at.set(lampX, heightAt(x, pz) + LIGHTS.height - 0.2, pz), turn, one));
      let v = n * ringVerts * 3;
      poolPos.set([lampX, heightAt(lampX, pz) + LIFT, pz], v);
      for (const [radius] of RINGS) {
        for (let i = 0; i < SPOKES; i++) {
          v += 3;
          const px = lampX + Math.cos(i / SPOKES * Math.PI * 2) * radius * LIGHTS.pool;
          const qz = pz + Math.sin(i / SPOKES * Math.PI * 2) * radius * LIGHTS.pool;
          poolPos.set([px, heightAt(px, qz) + LIFT, qz], v);
        }
      }
    }
    for (const mesh of [masts, glows]) {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
    disc.attributes.position.needsUpdate = true;
    disc.setDrawRange(0, n * RINGS.length * SPOKES * 6 - n * SPOKES * 3);
  }

  function update(z, w) {
    if (Math.abs(z - builtAt) > LIGHTS.every) rebuild(z);
    const lit = Math.min(1, Math.max(0, (w.night - LIGHTS.lit[0]) / (LIGHTS.lit[1] - LIGHTS.lit[0])));
    glows.visible = pools.visible = lit > 0;
    uniforms.uLit.value = lit;
    uniforms.uFar.value = w.fogFar;
  }

  function reset() { builtAt = Infinity; }

  return { group, update, reset, lit: () => uniforms.uLit.value };
}
