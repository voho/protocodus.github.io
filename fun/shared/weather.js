/* Weather that falls: rain with rings where it lands, and shooting stars.
   Each streak is one instanced quad that a shader moves, so a shower costs
   two draws and no work per drop. */
import * as THREE from 'three';

/* No streak crosses the board, where it would hide the clues. */
const CLEAR_OF_BOARD = /* glsl */ `
uniform vec2 uBoard;
float clearOfBoard(vec2 place) {
  return smoothstep(1.0, 1.25, max(abs(place.x) / uBoard.x, abs(place.y) / uBoard.y));
}`;
/* `seed` holds a place, a phase and a pace; every round starts elsewhere. */
const ROUND = /* glsl */ `
attribute vec4 seed;
uniform float uTime, uUnit, uEvery;
uniform vec2 uArea;
vec2 place(float turn) { return (fract(seed.xy + floor(turn) * vec2(0.618, 0.382)) * 2.0 - 1.0) * uArea; }`;
const STREAK_VERTEX = /* glsl */ `
${ROUND}
${CLEAR_OF_BOARD}
uniform vec3 uVelocity;
uniform float uTop, uFlight, uLength, uWidth;
attribute vec3 tint;
varying vec4 vColour;
varying vec2 vUv;
void main() {
  float period = uEvery * (0.75 + 0.5 * seed.w), turn = uTime / period + seed.z, t = fract(turn) * period;
  vec2 start = place(turn);
  vec3 head = vec3(start.x, uTop, start.y) + uVelocity * t - vec3(uVelocity.x, 0.0, uVelocity.z) * uFlight * 0.5;
  vec3 along = normalize(uVelocity);
  vec3 side = normalize(cross(along, normalize(cameraPosition - head * uUnit)));
  vec3 p = head - along * uLength * uv.y + side * uWidth * (uv.x - 0.5) * (1.0 - 0.8 * uv.y);
  p *= uUnit;
  float shown = step(t, uFlight) * smoothstep(0.0, 0.12, t / uFlight) * (1.0 - smoothstep(0.8, 1.0, t / uFlight));
  vColour = vec4(tint, shown * clearOfBoard(p.xz));
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const STREAK_FRAGMENT = /* glsl */ `
uniform float uOpacity;
varying vec4 vColour;
varying vec2 vUv;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0), tail = (1.0 - vUv.y) * (1.0 - vUv.y);
  gl_FragColor = vec4(vColour.rgb, vColour.a * across * tail * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const RING_VERTEX = /* glsl */ `
${ROUND}
${CLEAR_OF_BOARD}
uniform float uGround;
varying float vAge, vShown;
varying vec2 vUv;
void main() {
  float turn = uTime / (uEvery * (0.75 + 0.5 * seed.w)) + seed.z;
  vec2 centre = place(turn);
  vec3 p = vec3(centre.x + (uv.x - 0.5) * 0.5, 0.0, centre.y + (uv.y - 0.5) * 0.5) * uUnit;
  p.y = uGround;
  vAge = fract(turn);
  vShown = clearOfBoard(p.xz);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const RING_FRAGMENT = /* glsl */ `
varying float vAge, vShown;
varying vec2 vUv;
void main() {
  float off = abs(length(vUv - 0.5) * 2.0 - vAge * 0.9) / 0.11;
  gl_FragColor = vec4(0.8, 0.92, 1.0, max(0.0, 1.0 - off) * (1.0 - vAge) * vShown * 0.4);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createFall(scene, { count, colours, velocity, length, width, top, flight, every, opacity, rings = 0 }, { ground, sparse }) {
  const meshes = [];
  const shared = { uTime: { value: 0 }, uUnit: { value: 1 }, uBoard: { value: new THREE.Vector2(3, 3) }, uArea: { value: new THREE.Vector2(9, 7) } };
  function add(n, vertexShader, fragmentShader, uniforms, tinted) {
    const geometry = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
    geometry.setIndex(quad.index);
    for (const name of ['position', 'uv']) geometry.setAttribute(name, quad.attributes[name]);
    geometry.instanceCount = n;
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: n * 4 }, Math.random), 4));
    if (tinted) geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: n }, (_, i) => new THREE.Color(colours[i % colours.length]).toArray()).flat()), 3));
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader, fragmentShader, uniforms: { ...shared, ...uniforms },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    meshes.push(mesh);
  }
  const some = (n) => (sparse && n > 20 ? Math.round(n / 2) : n);
  add(some(count), STREAK_VERTEX, STREAK_FRAGMENT, {
    uVelocity: { value: new THREE.Vector3(...velocity) }, uTop: { value: top }, uFlight: { value: flight }, uEvery: { value: every },
    uLength: { value: length }, uWidth: { value: width }, uOpacity: { value: opacity },
  }, true);
  if (rings) add(some(rings), RING_VERTEX, RING_FRAGMENT, { uEvery: { value: 0.7 }, uGround: { value: ground } }, false);
  return {
    update(time, unit, halfW, halfD) {
      shared.uTime.value = time;
      shared.uUnit.value = unit;
      shared.uBoard.value.set(halfW, halfD);
    },
    remove() { for (const mesh of meshes) scene.remove(mesh); },
    dispose() { for (const { geometry, material } of meshes) { geometry.dispose(); material.dispose(); } },
  };
}
