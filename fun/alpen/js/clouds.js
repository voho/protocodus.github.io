/* FAIR-WEATHER CLOUD, standing over the ranges.

   The dome paints what is thin and high, the cirrus and the storm's deck, and
   a flat field on a dome can do no more than that: it has no sides. These
   have. Eight clouds were heaped up and lit offline (tools/textures/clouds.py),
   each three times, from its right, its left and overhead, and what is drawn
   here is those three added up in the shares the sun's bearing and height
   give them. So the bright side of a cloud is the sun's side at every hour, a
   low sun reddens the flanks and leaves the tops, and one between the lens
   and the sun is dark in the middle with a burning edge.

   They lie on one level, just over the summits, out to forty kilometres,
   which is what makes a sky of them recede: near ones large and high, far
   ones small, many and low. One draw, no sorting, since the table is written
   far to near. */

import { hash2 } from './noise.js';

export const CUMULUS = new URL('../assets/textures/clouds/cumulus.webp', import.meta.url).href;

const COUNT = 96;
const LEVEL = 2.5;             // kilometres over the eye to a cloud's foot
const NEAR = 15;
const FAR = 42;
const DRAWN = 2840;            // metres out: inside the dome, past the ranges
const FOOT = 0.13;             // where the foot stands in a tile

const VERT = `
  attribute vec4 aAt;          // bearing, distance in km, width in km, seed
  attribute vec3 aLook;        // tile, mirrored, order of arrival
  uniform float uTime;
  uniform float uAmount;
  uniform vec3 uSunDir;
  varying vec2 vUv;
  varying vec3 vShare;
  varying float vFront;
  varying float vShow;
  varying float vHaze;
  varying float vSeed;
  void main() {
    // The nearer they are, the faster the same wind takes them past
    float a = aAt.x + uTime * 0.012 / aAt.y;
    float elev = ${LEVEL.toFixed(2)} / aAt.y;
    float s = sin(a), c = cos(a);
    vec3 out_ = normalize(vec3(s, elev, -c));
    vec3 right = vec3(c, 0.0, s);
    vec3 up = cross(right, out_);
    float wide = aAt.z / aAt.y * 0.5;
    vec3 at = out_ + right * position.x * wide
      + up * (position.y * 0.5 + 0.5 - ${FOOT.toFixed(2)}) * wide * 0.74;
    float side = aLook.y;
    vec2 q = vec2(position.x * side, position.y) * 0.5 + 0.5;
    // half a texel in, so a tile never filters into its neighbour
    q = mix(vec2(0.004), vec2(0.996), q);
    vUv = vec2((mod(aLook.x, 2.0) + q.x) * 0.5,
      1.0 - (floor(aLook.x / 2.0) + 1.0 - q.y) * 0.25);
    float across = dot(uSunDir, right) * side;
    vShare = vec3(max(across, 0.0), max(-across, 0.0), max(uSunDir.y, 0.0));
    vFront = -dot(uSunDir, out_);
    vShow = smoothstep(0.0, 0.25, uAmount * 1.25 - aLook.z);
    vHaze = 1.0 - exp(-aAt.y / 38.0);
    vSeed = aAt.w;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(at * ${DRAWN.toFixed(1)}, 1.0);
    if (vShow <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const FRAG = `
  precision highp float;
  uniform sampler2D uCumulus;
  uniform sampler2D uFray;
  uniform vec3 uKey, uFill, uUnder, uAir, uGlow;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vShare;
  varying float vFront;
  varying float vShow;
  varying float vHaze;
  varying float vSeed;
  void main() {
    vec4 t = texture2D(uCumulus, vUv);
    if (t.a < 0.01) discard;
    // The edge frays and mends while it is watched
    vec2 at = vUv * vec2(3.0, 6.0) + vec2(vSeed + uTime * 0.0012, vSeed * 3.7);
    float fray = texture2D(uFray, at).g * 0.6 + texture2D(uFray, at * 3.3 + 0.4).r * 0.4;
    // read a few mips down as well, so it thins out rather than being cut
    float soft = mix(t.a, texture2D(uCumulus, vUv, 3.5).a, 0.35);
    float a = smoothstep(fray * 0.9 - 0.10, fray * 0.9 + 0.55, soft) * vShow;
    if (a < 0.01) discard;
    float open = (t.r + t.g + t.b) * 0.3333;
    float lit = dot(t.rgb, vShare) + max(vFront, 0.0) * (0.35 + 0.65 * open) * 0.8;
    // Against the sun: the body is its own shadow and the rim is not
    float against = max(-vFront, 0.0);
    lit += against * against * (1.0 - smoothstep(0.15, 0.95, t.a)) * 0.5 * t.b;
    // The heaps the picture is too coarse to carry on a near one: light where
    // the plate says bulge, and deeper where the cloud already folds in
    float heap = clamp((fray - 0.35) * 1.6, -0.4, 0.4);
    lit *= 0.82 + heap * (1.1 - open) + 0.45 * (open - 0.4);
    vec3 c = mix(uUnder, uFill, 0.25 + 0.75 * t.b) * (0.62 + 0.38 * open)
      + uKey * lit * 0.78;
    c *= 0.3183099;
    c += uGlow * pow(against, 8.0) * 0.18;
    c = mix(c, uAir, vHaze);
    gl_FragColor = vec4(min(c, vec3(1.35)), a * (1.0 - vHaze * 0.35));
  }
`;

export function createClouds(THREE, { sunDir, fray }) {
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new Float32Array(COUNT * 4);
  const look = new Float32Array(COUNT * 3);
  // Heaps come in company: a large one with two smaller against its flanks,
  // or the same eight outlines are counted one by one along the skyline.
  for (let i = 0; i < COUNT; i++) {
    const g = Math.floor(i / 3);
    const n = i % 3;
    const h = (k) => hash2(g, k, 907);
    const own = (k) => hash2(i, k, 911);
    // Even over the ground they cover, so most of them are far
    const share = 1 - (g + 0.5) / (COUNT / 3);
    const far = Math.sqrt(NEAR * NEAR + (FAR * FAR - NEAR * NEAR) * share);
    const width = 6 + 7 * h(2);
    // the golden angle keeps any stretch of sky from being left bare
    const middle = (g * 2.39996 + h(1) * 0.9) % (Math.PI * 2);
    const beside = n && (n === 1 ? -1 : 1) * width * (0.34 + 0.22 * own(1)) / far;
    at.set([middle + beside, far - n * 0.3, width * (n ? 0.45 + 0.3 * own(2) : 1), own(3)], i * 4);
    look.set([(g * 3 + n * 5 + Math.floor(own(4) * 2)) % 8, own(5) < 0.5 ? -1 : 1, h(6)], i * 3);
  }
  quad.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  quad.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 3));

  const texture = new THREE.TextureLoader().load(CUMULUS);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  const uniforms = {
    uCumulus: { value: texture },
    uFray: { value: fray },
    uSunDir: { value: sunDir },
    uTime: { value: 0 },
    uAmount: { value: 0 },
    uKey: { value: new THREE.Color() },
    uFill: { value: new THREE.Color() },
    uUnder: { value: new THREE.Color() },
    uAir: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
  };
  const mesh = new THREE.Mesh(quad, new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
  }));
  mesh.name = 'cumulus';
  mesh.frustumCulled = false;

  /* `amount` is how much of the sky they take. Zero draws nothing, which is
     every storm: by then the dome's own deck has closed over them. */
  function update(time, amount, { key, hemi, haze, horizon, glow }) {
    mesh.visible = amount > 0.001;
    uniforms.uTime.value = time;
    uniforms.uAmount.value = amount;
    uniforms.uKey.value.copy(key.color).multiplyScalar(key.intensity);
    uniforms.uFill.value.copy(hemi.color).multiplyScalar(hemi.intensity * 1.15);
    uniforms.uUnder.value.copy(hemi.groundColor).multiplyScalar(hemi.intensity * 0.95);
    uniforms.uAir.value.copy(haze).lerp(horizon, 0.6);
    uniforms.uGlow.value.copy(glow);
  }

  return { mesh, update };
}
