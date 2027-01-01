/* Snow in the air: a box of flakes that stays round the camera, each falling
   at its own pace and wandering on the wind. */
import * as THREE from 'three';
import { clock } from './light.js';

const BOX = 30, FLAKES = 14000;

export function createSnowfall() {
  const seed = new Float32Array(FLAKES * 3);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const flakes = new THREE.BufferGeometry();
  flakes.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uClock: clock, uTall: { value: 720 } },
    vertexShader: `
      uniform float uClock, uTall; varying float vSeen;
      void main() {
        vec3 p = position * ${BOX}.0;
        p += vec3(uClock * 0.7 + sin(uClock * 0.6 + position.y * 40.0) * 0.35, -uClock * (0.9 + position.x * 0.9), uClock * 0.25 + cos(uClock * 0.5 + position.x * 40.0) * 0.35);
        p = mod(p - cameraPosition, ${BOX}.0) - ${BOX / 2}.0;          // the box wraps round the eye
        vec4 view = viewMatrix * vec4(p + cameraPosition, 1.0);
        gl_Position = projectionMatrix * view;
        float far = -view.z;
        gl_PointSize = clamp((0.012 + 0.016 * position.z) * projectionMatrix[1][1] * uTall * 0.5 / far, 1.0, 12.0);
        vSeen = smoothstep(0.5, 1.6, far) * smoothstep(${BOX / 2}.0, ${BOX / 2 - 6}.0, length(p));
      }`,
    fragmentShader: `
      varying float vSeen;
      void main() {
        float a = smoothstep(0.5, 0.12, length(gl_PointCoord - 0.5)) * vSeen;
        gl_FragColor = vec4(1.7, 1.75, 1.8, a * 0.75);
      }`,
  });
  const points = new THREE.Points(flakes, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return { points, size(height) { material.uniforms.uTall.value = height; } };
}
