/* The avalanche: a slab lets go of the wall and the rider has to be somewhere
   else.

   The lens looks down the hill, which is the wrong way to see something that
   comes from behind, and that decides most of this file. So the slab breaks
   AHEAD, high on one wall and in plain sight, and rolls down to the piste as
   the rider goes past underneath. After that it is a chase, told by what does
   reach the frame: two arms that run down the flanks ahead of the middle and
   close in from the edges of the picture, blocks bounding past, the air
   filling with powder, the sound, and the metres on the read-out.

   Where one can happen is a pure function of the seed, like every feature
   here. What the front does after it lands is not: it answers the rider. Its
   speed is the rider's own recent pace and a little more, so it gains slowly
   on somebody who changes nothing, whatever the pitch, and loses to a tuck,
   which is faster than that pace, or gains fast on a mistake. It never hangs
   back far enough to be forgotten, and the last few metres are the hardest
   to close. */

import { hash2 } from './noise.js';
import { heightAt, guideAt, lipEdgeAt } from './terrain.js';
import { FOG_CURVE_GLSL } from './shading.js';

export const AVALANCHE = {
  seed: 6421,
  every: 2600,          // metres of hill per possible slide
  chance: 0.8,
  from: 1500,           // nothing before the rider has found their feet
  spread: 900,          // metres of the block the trigger may be drawn from
  fall: 4.4,            // seconds from the crack to the piste
  ahead: 270,           // metres past the rider the slab breaks
  up: 55,              // metres out past the lip, up the wall
  land: 44,             // metres behind the rider it arrives
  run: 760,             // metres of piste it chases for
  gain: [0.99, 1.08],   // × the rider's pace, at the start and the end
  pace: [14, 5],        // seconds it takes to learn a faster pace, and a slower
  speed: [20, 48],      // m/s, whatever the pace says
  leash: 72,            // the furthest behind it is allowed to fall
  mercy: 14,            // metres inside which it closes more slowly
  height: 5,            // an air this high goes over the front
  spent: 5,             // seconds the cloud takes to settle afterwards
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/* The slide in block `k`, or null. `z` is where a rider sets it off. */
export function slideIn(k) {
  const A = AVALANCHE;
  if (k < 0 || hash2(k, A.seed, 201) > A.chance) return null;
  const z = -(k * A.every + 600 + A.spread * hash2(k, A.seed, 202));
  if (-z < A.from) return null;
  return { k, z, side: hash2(k, A.seed, 203) < 0.5 ? -1 : 1 };
}

/* The rules, with nothing drawn: phases, the front, and how it ends. */
export function createSlide(events = {}) {
  const A = AVALANCHE;
  const state = {
    phase: 'idle',      // idle | falling | chasing | spent
    side: 1,
    clock: 0,
    front: 0,           // z of the leading edge
    speed: 0,
    gap: Infinity,      // metres between it and the rider
    closest: Infinity,
    threat: 0,          // 0..1, for the sound, the haze and the shake
    outcome: '',        // escaped | buried, once it is spent
    from: { x: 0, z: 0 },
  };
  let done = -1;        // the last block whose slide has been used
  let startZ = 0;
  let pace = 0;

  function update(dt, rider, active = true) {
    const riderZ = rider.pos.z;
    if (state.phase === 'idle') {
      state.threat = 0;
      if (!active || (rider.state !== 'ride' && rider.state !== 'air')) return state;
      const k = Math.floor(-riderZ / A.every);
      if (k <= done) return state;
      const slide = slideIn(k);
      if (!slide || riderZ > slide.z) return state;
      done = k;
      // Teleported or resumed past it: that one never happened
      if (slide.z - riderZ > 60) return state;
      begin(riderZ, slide.side, rider.speed);
      return state;
    }
    state.clock += dt;
    pace += (rider.speed - pace) * (1 - Math.exp(-dt / A.pace[rider.speed > pace ? 0 : 1]));
    if (state.phase === 'falling') {
      state.speed = pace;
      const t = clamp01(state.clock / A.fall);
      // It comes down to where the rider will have been, whatever they do
      state.front = lerp(state.from.z, riderZ + A.land, smooth(t));
      state.gap = A.land;
      state.threat = 0.25 + 0.35 * t;
      if (t >= 1) {
        state.phase = 'chasing';
        state.front = riderZ + A.land;
        startZ = state.front;
      }
    } else if (state.phase === 'chasing') {
      const run = clamp01((startZ - state.front) / A.run);
      let v = Math.max(A.speed[0], Math.min(A.speed[1], pace * lerp(A.gain[0], A.gain[1], run)));
      const gap = state.front - riderZ;
      if (gap > A.leash) v = Math.max(v, rider.speed * 1.02);
      else if (gap < A.mercy) v *= 0.88 + 0.12 * clamp01(gap / A.mercy);
      state.speed += (v - state.speed) * (1 - Math.exp(-2.5 * dt));
      state.front -= state.speed * dt;
      state.gap = Math.max(0, state.front - riderZ);
      state.closest = Math.min(state.closest, state.gap);
      state.threat = 0.35 + 0.65 * (1 - clamp01(state.gap / A.leash)) ** 1.4;
      const over = rider.pos.y - heightAt(rider.pos.x, riderZ) > A.height;
      if (state.front <= riderZ && !over) finish('buried');
      else if (run >= 1) finish('escaped');
    } else {
      // Spent: the cloud runs on a little under its own weight and lets go
      state.speed *= Math.exp(-0.55 * dt);
      state.front -= state.speed * dt;
      state.gap = Math.max(0, state.front - riderZ);
      state.threat = (state.outcome === 'buried' ? 0.9 : 0.55)
        * (1 - clamp01(state.clock / A.spent));
      if (state.clock >= A.spent) state.phase = 'idle';
    }
    return state;
  }

  function begin(riderZ, side, speed = 30) {
    pace = speed;
    state.phase = 'falling';
    state.side = side;
    state.clock = 0;
    state.closest = Infinity;
    state.outcome = '';
    state.from.z = riderZ - A.ahead;
    state.from.x = guideAt(state.from.z) + side * (lipEdgeAt(state.from.z) + A.up);
    state.front = state.from.z;
    state.threat = 0.25;
    events.start?.(state);
  }

  function finish(outcome) {
    state.phase = 'spent';
    state.outcome = outcome;
    state.clock = 0;
    events[outcome]?.(state);
  }

  // A restart takes back a chase in progress, and arms every slide below it
  function reset(z = 0) {
    state.phase = 'idle';
    state.threat = 0;
    state.gap = Infinity;
    done = Math.floor(-z / A.every) - 1;
    const here = slideIn(done + 1);
    if (here && z < here.z) done += 1;
  }

  return { state, update, begin, reset };
}

/* ==========================================================================
   What it looks like
   ========================================================================== */

const PUFFS = 420;
const BLOCKS = 96;
/* Where the cloud is fed from, across the front: metres off the line, metres
   ahead of the middle, and its share of the snow. The outer pair are the arms
   the player actually sees. */
const HEADS = [
  [0, 0, 0.12], [-11, 5, 0.10], [11, 5, 0.10],
  [-24, 32, 0.15], [24, 32, 0.15], [-36, 64, 0.19], [36, 64, 0.19],
];

const VERT = `
  attribute vec4 aPlace;      // centre, and the ground under it in w
  attribute vec4 aLook;       // size, alpha, angle, seed
  varying vec2 vUv;
  varying vec3 vLook;
  varying float vAbove;
  varying float vDist;
  void main() {
    vec4 centre = viewMatrix * vec4(aPlace.xyz, 1.0);
    vec2 corner = position.xy * aLook.x;
    vec4 view = centre + vec4(corner, 0.0, 0.0);
    vUv = position.xy * 2.0;
    vLook = vec3(aLook.y, aLook.z, aLook.w);
    vec3 world = aPlace.xyz + corner.x * vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0])
      + corner.y * vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vAbove = (world.y - aPlace.w) / (0.35 * aLook.x);
    vDist = length(view.xyz);
    // A cloud the lens is inside is haze, which the fog already draws
    vLook.x *= smoothstep(0.45, 1.8, -centre.z / max(aLook.x, 0.01));
    gl_Position = projectionMatrix * view;
  }`;

const FRAG = `
  uniform sampler2D uNoise;
  uniform vec3 uSunView;
  uniform vec3 uSunTint;
  uniform float uSunLevel;
  uniform vec3 uSkyMid;
  uniform vec3 uSkyHaze;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uSnowFresh;
  varying vec2 vUv;
  varying vec3 vLook;
  varying float vAbove;
  varying float vDist;
  ${FOG_CURVE_GLSL}
  void main() {
    float c = cos(vLook.y), s = sin(vLook.y);
    vec2 q = mat2(c, -s, s, c) * vUv;
    vec2 at = q * 0.28 + vec2(vLook.z, vLook.z * 1.7);
    vec4 n = texture2D(uNoise, at);
    float r = length(vUv);
    float body = 1.0 - r + (n.r - 0.5) * 0.95;
    float a = smoothstep(0.12, 0.38, body) * vLook.x * smoothstep(0.0, 1.0, vAbove)
      * (1.0 - smoothstep(0.78, 1.0, r));
    if (a < 0.004) discard;
    // The cloud's own round face, roughened by the same noise that eats its edge
    vec2 slope = vUv * 0.85 + mat2(c, s, -s, c) * (n.gb - 0.5) * 1.5;
    vec3 normal = normalize(vec3(slope, sqrt(max(0.05, 1.0 - min(0.95, dot(vUv, vUv))))));
    float sun = clamp(dot(normal, uSunView) * 0.62 + 0.38, 0.0, 1.0);
    float deep = 0.72 + 0.28 * smoothstep(0.1, 0.9, body);
    vec3 sky = mix(uSkyHaze, uSkyMid, 0.35);
    // Powder scatters whatever light there is: a dim sky still leaves it the
    // palest thing on the hill, and a low sun behind it comes through the edges
    sky *= pow(max(0.05, dot(sky, vec3(0.2126, 0.7152, 0.0722))), -0.3);
    // by the lumps and not by the rim, or every puff wears a bright ring
    float through = max(0.0, -uSunView.z) * (0.15 + 0.9 * n.g * n.g);
    vec3 col = sky * (0.62 + 0.24 * normal.y) * deep
      + uSunTint * uSunLevel * (0.27 * sun * deep + 0.30 * through);
    float fog = n64FogCurve(vDist, uFogNear, uFogFar, n64ClearAir(uSnowFresh));
    col = mix(col, uSkyHaze, fog);
    gl_FragColor = vec4(min(col, vec3(1.25)), a * (1.0 - fog * 0.85));
  }`;

/* Tiling value noise in one channel and its slope in the other two, so the
   billow's edge and its shading are the same lumps. */
function billowTexture(THREE) {
  const N = 128;
  const h = new Float32Array(N * N);
  let amp = 0.5;
  for (let cells = 5; cells <= 40; cells *= 2) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N * cells;
        const v = y / N * cells;
        const i = Math.floor(u);
        const j = Math.floor(v);
        const fu = smooth(u - i);
        const fv = smooth(v - j);
        const at = (a, b) => hash2(a % cells, b % cells, cells + 77);
        h[y * N + x] += amp * lerp(lerp(at(i, j), at(i + 1, j), fu),
          lerp(at(i, j + 1), at(i + 1, j + 1), fu), fv);
      }
    }
    amp *= 0.55;
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4;
      const get = (a, b) => h[((b + N) % N) * N + ((a + N) % N)];
      data[o] = 255 * clamp01(get(x, y) / 1.08);
      data[o + 1] = 255 * clamp01(0.5 + (get(x - 1, y) - get(x + 1, y)) * 3.2);
      data[o + 2] = 255 * clamp01(0.5 + (get(x, y - 1) - get(x, y + 1)) * 3.2);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, N, N);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createAvalanche(THREE, shading, events) {
  const slide = createSlide(events);
  const { state } = slide;
  const group = new THREE.Group();
  group.name = 'avalanche';
  group.visible = false;

  // --- the cloud -----------------------------------------------------------
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(
    [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const place = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  place.setUsage(THREE.DynamicDrawUsage);
  look.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aPlace', place);
  geometry.setAttribute('aLook', look);
  geometry.instanceCount = 0;
  const u = shading.uniforms;
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uNoise: { value: null },   // drawn the first time one runs
      uSunView: u.uSunView, uSunTint: u.uSunTint, uSunLevel: u.uSunLevel,
      uSkyMid: u.uSkyMid, uSkyHaze: u.uSkyHaze,
      uFogNear: u.uFogNear, uFogFar: u.uFogFar, uSnowFresh: u.uSnowFresh,
    },
    transparent: true,
    depthWrite: false,
  });
  const cloud = new THREE.Mesh(geometry, material);
  cloud.frustumCulled = false;
  cloud.renderOrder = 6;

  // --- the blocks ----------------------------------------------------------
  const lump = new THREE.IcosahedronGeometry(1, 2);
  const lp = lump.attributes.position;
  const v3 = new THREE.Vector3();
  for (let i = 0; i < lp.count; i++) {
    v3.fromBufferAttribute(lp, i);
    // By corner, not by vertex: the faces are unshared and must stay joined
    const k = 0.78 + 0.34 * hash2(Math.round(v3.x * 90), Math.round(v3.y * 90 + v3.z * 7000), 17);
    lp.setXYZ(i, v3.x * k, v3.y * k * 0.8, v3.z * k);
  }
  lump.computeVertexNormals();
  const blockMat = shading.apply(new THREE.MeshLambertMaterial({ color: '#fbfaf8', emissive: '#3a3734' }), { sheen: 0.4 });
  const blocks = new THREE.InstancedMesh(lump, blockMat, BLOCKS);
  blocks.frustumCulled = false;
  blocks.castShadow = true;
  blocks.receiveShadow = true;
  blocks.count = 0;
  group.add(blocks, cloud);

  const puffs = Array.from({ length: PUFFS }, () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1, grow: 1,
    ground: 0, angle: 0, spin: 0, seed: 0, alpha: 1, depth: 0,
  }));
  const order = puffs.slice();
  const stones = Array.from({ length: BLOCKS }, () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, life: 0, a: 0, b: 0, wa: 0, wb: 0,
  }));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const scale = new THREE.Vector3();
  let next = 0;
  let nextStone = 0;
  let owed = 0;
  let owedStones = 0;

  function emit(x, z, vx, vz, big) {
    const p = puffs[next];
    next = (next + 1) % PUFFS;
    p.x = x + (Math.random() - 0.5) * 9;
    p.z = z + (Math.random() - 0.5) * 9;
    p.ground = heightAt(p.x, p.z);
    p.y = p.ground + 1 + Math.random() * 3 * big;
    p.vx = vx * (0.55 + Math.random() * 0.4) + (Math.random() - 0.5) * 6;
    p.vz = vz * (0.55 + Math.random() * 0.45);
    p.vy = 2 + Math.random() * 6 * big;
    p.max = p.life = 2.4 + Math.random() * 1.9;
    p.size = (6 + Math.random() * 6) * big;
    p.grow = 2.0 + Math.random() * 1.2;
    p.angle = Math.random() * Math.PI * 2;
    p.spin = (Math.random() - 0.5) * 0.7;
    p.seed = Math.random();
    p.alpha = 0.85 + Math.random() * 0.15;
  }

  function throwStone(x, z, vx, vz) {
    const b = stones[nextStone];
    nextStone = (nextStone + 1) % BLOCKS;
    b.x = x + (Math.random() - 0.5) * 12;
    b.z = z - Math.random() * 5;
    b.y = heightAt(b.x, b.z) + 0.4;
    const k = 0.95 + Math.random() * 0.45;
    b.vx = vx * k + (Math.random() - 0.5) * 7;
    b.vz = vz * k;
    b.vy = 2 + Math.random() * 6;
    b.size = 0.12 + Math.random() ** 3 * 0.8;
    b.life = 2.6 + Math.random() * 1.4;
    b.wa = (Math.random() - 0.5) * 16;
    b.wb = -6 - Math.random() * 9;
  }

  // How far the arms reach down each flank, closing on the line as it nears
  function headAt(i, out) {
    const [off, lead] = HEADS[i];
    if (state.phase === 'falling') {
      const t = smooth(clamp01(state.clock / AVALANCHE.fall));
      const line = guideAt(state.front) + off * 0.5;
      const spread = 1 - t;
      out.x = lerp(state.from.x, line, t) + off * spread * 0.4;
      out.z = state.front - lead * t - off * 0.55 * spread;
      const d = (6 * t * (1 - state.clock / AVALANCHE.fall)) / AVALANCHE.fall;
      out.vx = (line - state.from.x) * Math.min(0.35, d + 0.06);
      out.vz = -10 - 18 * t;
      return out;
    }
    const pinch = 1 - 0.32 * clamp01(1 - state.gap / 45);
    out.z = state.front - lead;
    out.x = guideAt(out.z) + off * pinch;
    out.vx = 0;
    out.vz = -state.speed;
    return out;
  }
  const head = { x: 0, z: 0, vx: 0, vz: 0 };

  function step(dt, rider, camera, active) {
    slide.update(dt, rider, active);
    const feeding = state.phase === 'falling' || state.phase === 'chasing'
      || (state.phase === 'spent' && state.clock < AVALANCHE.spent * 0.35);
    if (feeding && !material.uniforms.uNoise.value) {
      material.uniforms.uNoise.value = billowTexture(THREE);
    }
    if (feeding) {
      const falling = state.phase === 'falling';
      const big = falling ? 1.5 : 1.1;
      owed = Math.min(10, owed + dt * (falling ? 125 : 105));
      owedStones = Math.min(3, owedStones + dt * 26);
      while (owed >= 1) {
        owed -= 1;
        let pick = Math.random();
        let i = 0;
        while (i < HEADS.length - 1 && pick > HEADS[i][2]) { pick -= HEADS[i][2]; i += 1; }
        headAt(i, head);
        emit(head.x, head.z, head.vx, head.vz, big);
      }
      while (owedStones >= 1) {
        owedStones -= 1;
        headAt(Math.floor(Math.random() * HEADS.length), head);
        throwStone(head.x, head.z, head.vx, head.vz);
      }
    }

    let alive = 0;
    const view = camera.matrixWorldInverse.elements;
    for (let i = 0; i < PUFFS; i++) {
      const p = puffs[i];
      if (p.life <= 0) { p.depth = Infinity; continue; }
      p.life -= dt;
      const drag = Math.exp(-0.85 * dt);
      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * Math.exp(-1.1 * dt) + 0.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.angle += p.spin * dt;
      p.depth = view[2] * p.x + view[6] * p.y + view[10] * p.z;
      alive += 1;
      // The hill falls away under a cloud running down it, and it follows
      const ground = heightAt(p.x, p.z);
      p.y += ground - p.ground;
      p.ground = ground;
    }
    if (alive) order.sort((a, b) => a.depth - b.depth);
    let n = 0;
    for (let i = 0; i < alive; i++) {
      const p = order[i];
      if (p.life <= 0) continue;
      const age = 1 - p.life / p.max;
      const size = p.size * (1 + (p.grow - 1) * Math.sqrt(age));
      const o = n * 4;
      place.array[o] = p.x;
      place.array[o + 1] = p.y + size * 0.16;
      place.array[o + 2] = p.z;
      place.array[o + 3] = p.ground - 0.3;
      look.array[o] = size;
      look.array[o + 1] = p.alpha * Math.min(1, age * 9) * (1 - smooth(clamp01((age - 0.45) / 0.55)));
      look.array[o + 2] = p.angle;
      look.array[o + 3] = p.seed;
      n += 1;
    }
    geometry.instanceCount = n;
    place.needsUpdate = look.needsUpdate = n > 0;

    let stonesLeft = 0;
    for (let i = 0; i < BLOCKS; i++) {
      const b = stones[i];
      if (b.life <= 0) continue;
      b.life -= dt;
      b.vy -= 22 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      b.a += b.wa * dt;
      b.b += b.wb * dt;
      const ground = heightAt(b.x, b.z) + b.size * 0.4;
      if (b.y < ground) {
        b.y = ground;
        b.vy = Math.abs(b.vy) * 0.32 + 1.6;
        b.vx *= 0.94;
        b.vz *= 0.96;
      }
      q.setFromEuler(e.set(b.b, b.a, 0));
      const s = b.size * Math.min(1, b.life * 2);
      m.compose(v3.set(b.x, b.y, b.z), q, scale.set(s, s, s));
      blocks.setMatrixAt(stonesLeft, m);
      stonesLeft += 1;
    }
    blocks.count = stonesLeft;
    blocks.visible = stonesLeft > 0;
    if (stonesLeft) blocks.instanceMatrix.needsUpdate = true;
    group.visible = n > 0 || stonesLeft > 0;
    return state;
  }

  function reset(z) {
    slide.reset(z);
    for (const p of puffs) p.life = 0;
    for (const b of stones) b.life = 0;
    geometry.instanceCount = 0;
    blocks.count = 0;
    group.visible = false;
  }

  return { group, state, update: step, reset, begin: slide.begin };
}
