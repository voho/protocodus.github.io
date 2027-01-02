/* Ice dust off the runners and the walls, and the frost that hangs in the air. */
import * as THREE from 'three';
import { sun, air } from './light.js';

const COUNT = 900, FROST = 500;

export function createSpray() {
  const total = COUNT + FROST;
  const position = new Float32Array(total * 3), look = new Float32Array(total * 2);   // size, strength
  const speed = new Float32Array(COUNT * 3), life = new Float32Array(COUNT), span = new Float32Array(COUNT), size = new Float32Array(COUNT);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aLook', new THREE.BufferAttribute(look, 2).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uSun: sun, uScale: { value: 500 }, uGround: air.uGround, uSunLight: air.uSunLight },
    vertexShader: `attribute vec2 aLook; varying float vStrength; varying vec3 vWay; uniform float uScale;
      void main() {
        vec4 at = modelViewMatrix * vec4(position, 1.0);
        vStrength = aLook.y * smoothstep(0.25, 1.2, -at.z);
        vWay = position - cameraPosition;
        gl_Position = projectionMatrix * at;
        gl_PointSize = aLook.y > 0.0 ? clamp(aLook.x * uScale / max(0.2, -at.z), 1.0, 90.0) : 0.0;
      }`,
    fragmentShader: `varying float vStrength; varying vec3 vWay; uniform vec3 uSun, uGround, uSunLight;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = vStrength * pow(max(0.0, 1.0 - d), 1.6);
        float toward = pow(max(dot(normalize(vWay), uSun), 0.0), 6.0);
        gl_FragColor = vec4(uGround * 0.6 + uSunLight * (0.95 + 2.2 * toward), a);
      }`,
  });
  const points = new THREE.Points(g, material);
  points.frustumCulled = false;
  points.renderOrder = 6;
  let next = 0, owed = 0;
  const rnd = (k) => (Math.random() - 0.5) * 2 * k;

  return {
    points, material,
    /* Throw n grains a second from a spot, along a speed. */
    throw(n, dt, at, way, spread, big = 0.03, lasts = 0.5) {
      owed += n * dt;
      while (owed >= 1) {
        owed--;
        const i = next = (next + 1) % COUNT;
        for (let k = 0; k < 3; k++) {
          position[i * 3 + k] = at[k] + rnd(0.05) + way[k] * dt * Math.random();
          speed[i * 3 + k] = way[k] + rnd(spread);
        }
        life[i] = span[i] = lasts * (0.5 + Math.random());
        size[i] = big * (0.5 + Math.random());
      }
    },
    update(dt, eye, time) {
      for (let i = 0; i < COUNT; i++) {
        if (life[i] <= 0) { look[i * 2 + 1] = 0; continue; }
        life[i] -= dt;
        const slow = Math.exp(-dt * 2.6), age = 1 - Math.max(0, life[i]) / span[i];
        for (let k = 0; k < 3; k++) { speed[i * 3 + k] *= slow; position[i * 3 + k] += speed[i * 3 + k] * dt; }
        speed[i * 3 + 1] -= 5.5 * dt;
        look[i * 2] = size[i] * (1 + age * 5);
        look[i * 2 + 1] = 0.55 * (1 - age);
      }
      // Diamond dust: a small box of it that the eye never leaves.
      for (let j = 0; j < FROST; j++) {
        const i = COUNT + j, B = 16;
        const wrap = (v, c) => c + ((((v - c) % B) + B * 1.5) % B) - B / 2;
        position[i * 3] = wrap(((j * 7.13) % B) + time * 0.25, eye.x);
        position[i * 3 + 1] = wrap(((j * 3.77) % B) - time * 0.22, eye.y);
        position[i * 3 + 2] = wrap(((j * 11.9) % B) + Math.sin(time * 0.6 + j) * 0.2, eye.z);
        look[i * 2] = 0.012;
        look[i * 2 + 1] = 0.5 * Math.max(0, Math.sin(time * 3 + j * 1.7)) ** 3;
      }
      g.attributes.position.needsUpdate = g.attributes.aLook.needsUpdate = true;
    },
  };
}
