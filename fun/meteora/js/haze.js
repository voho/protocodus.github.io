/* Meteora — clouds of dust hanging in the belt.

   A few dozen great soft clouds, hundreds of metres across, stand around
   the camera and are flown through and past: the parallax between them is
   what turns the space between the rocks from a black backdrop into a
   place. Each is a camera-facing puff of baked noise, fixed in space and
   wrapped round the camera's box as the dust motes are (dust.js), lit by
   the sun behind it: clouds between the eye and the sun glow, the ones
   opposite only dim what is behind them.

   They are faint on purpose. One alone is hardly there; a line of sight
   through ten of them is. */

import * as THREE from 'three';
import { makeRng } from './rng.js';

const COUNT = 46, BOX = [7000, 3600, 7000], SIZE = 128;

const VERTEX = /* glsl */`
attribute vec4 iPlace;   // a place in the box, 0 to 1, and the radius (m)
attribute vec4 iLook;    // rotation, density, where in the noise (2)
uniform vec3 uBox;
uniform vec3 uSunDir;
varying vec2 vUv;
varying vec2 vCorner;
varying float vDensity;
varying float vToward;
void main() {
  vec3 c = mod(iPlace.xyz * uBox - cameraPosition, uBox) - uBox * 0.5;
  float far = length(c);
  // Gone before the box's edge, where it wraps, and thin round the lens.
  vec3 k = 1.0 - smoothstep(vec3(0.62), vec3(0.98), abs(c) / (uBox * 0.5));
  vDensity = iLook.y * k.x * k.y * k.z * smoothstep(0.15, 0.9, far / iPlace.w);
  vToward = max(dot(c / max(far, 1.0), uSunDir), 0.0);
  float cs = cos(iLook.x), sn = sin(iLook.x);
  vCorner = position.xy;
  vUv = position.xy * 0.42 + iLook.zw;
  vec4 mv = viewMatrix * vec4(c + cameraPosition, 1.0);
  mv.xy += vec2(position.x * cs - position.y * sn, position.x * sn + position.y * cs) * iPlace.w;
  gl_Position = vDensity < 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
}`;
const FRAGMENT = /* glsl */`
uniform sampler2D uNoise;
uniform vec3 uTint;
varying vec2 vUv;
varying vec2 vCorner;
varying float vDensity;
varying float vToward;
void main() {
  float r = dot(vCorner, vCorner);
  if (r >= 1.0) discard;
  float ball = (1.0 - r) * (1.0 - r);
  float a = ball * smoothstep(0.18, 0.95, texture2D(uNoise, vUv).r + 0.35 * ball) * vDensity;
  float light = 0.55 + 0.45 * vToward + 3.2 * pow(vToward, 14.0);
  gl_FragColor = vec4(uTint * light * a, a * 0.55);
}`;

// Smooth noise that tiles, five octaves of it.
function noiseTexture() {
  const rng = makeRng(404), out = new Float32Array(SIZE * SIZE);
  let amp = 0.5;
  for (let cells = 4; cells <= 64; cells *= 2, amp *= 0.5) {
    const grid = Float32Array.from({ length: cells * cells }, () => rng.next());
    const at = (x, y) => grid[(y % cells) * cells + x % cells];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE * cells, v = y / SIZE * cells, i = Math.floor(u), j = Math.floor(v);
      const f = (u - i) ** 2 * (3 - 2 * (u - i)), g = (v - j) ** 2 * (3 - 2 * (v - j));
      out[y * SIZE + x] += amp * ((at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g);
    }
  }
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < out.length; i++) { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = 255 * Math.min(1, out[i]); data[4 * i + 3] = 255; }
  const texture = new THREE.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

export function createHaze(scene) {
  const rng = makeRng(77);
  const place = new Float32Array(COUNT * 4), look = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    place.set([rng.next(), rng.next(), rng.next(), rng.range(480, 1250)], 4 * i);
    look.set([rng.range(0, Math.PI * 2), rng.range(0.35, 1), rng.next(), rng.next()], 4 * i);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('iPlace', new THREE.InstancedBufferAttribute(place, 4));
  geometry.setAttribute('iLook', new THREE.InstancedBufferAttribute(look, 4));
  geometry.instanceCount = COUNT;
  const uniforms = {
    uBox: { value: new THREE.Vector3(...BOX) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uTint: { value: new THREE.Vector3() }, uNoise: { value: noiseTexture() },
  };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.frustumCulled = false;
  scene.add(mesh);
  let wanted = 0, lean = false;
  const share = () => { geometry.instanceCount = Math.round(wanted * (lean ? 0.5 : 1)); mesh.visible = wanted > 0; };
  return {
    mesh,
    /* Half the clouds, for a renderer that cannot keep up. */
    setLean(on) { lean = on; share(); },
    /* `amount`: how much of it, as the place's dust; `tint`: its light. */
    setLook(tint, amount, sunDir) {
      uniforms.uTint.value.set(tint[0], tint[1], tint[2]);
      uniforms.uSunDir.value.copy(sunDir);
      wanted = COUNT * Math.min(1, amount);
      share();
    },
  };
}
