/* Snow in the air: a box of flakes that stays round the camera, each falling
   at its own pace and wandering on the wind. */
import * as THREE from 'three';
import { clock } from './light.js';
import { weather } from './weather.js';

const BOX = 30, FLAKES = 14000;
// A clear morning has a little diamond dust in the air; a snowfall fills it, and a gale drives it flat.
const COUNT = Math.round(FLAKES * (0.5 + 3.2 * weather.fall)), BIG = (0.8 + 0.7 * weather.fall).toFixed(2), DROP = (0.5 + 0.9 * weather.fall).toFixed(2);

export function createSnowfall() {
  const drift = new THREE.Vector3(), blow = new THREE.Vector3();
  const seed = new Float32Array(COUNT * 3);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const flakes = new THREE.BufferGeometry();
  flakes.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uClock: clock, uTall: { value: 720 }, uDrift: { value: drift }, uBlow: { value: blow } },
    vertexShader: `
      uniform float uClock, uTall; uniform vec3 uDrift, uBlow; varying float vSeen, vStreak; varying vec2 vWay;
      void main() {
        vec3 p = position * ${BOX}.0;
        p += vec3(sin(uClock * 0.6 + position.y * 40.0) * 0.35, -uClock * (0.9 + position.x * 0.9) * ${DROP}, cos(uClock * 0.5 + position.x * 40.0) * 0.35) + uDrift * (0.8 + 0.4 * position.z);
        p = mod(p - cameraPosition, ${BOX}.0) - ${BOX / 2}.0;          // the box wraps round the eye
        vec4 view = viewMatrix * vec4(p + cameraPosition, 1.0);
        gl_Position = projectionMatrix * view;
        float far = -view.z;
        // A flake that crosses the picture quickly is drawn as the streak it leaves.
        vec3 going = mat3(viewMatrix) * (uBlow + vec3(0.0, -(0.9 + position.x * 0.9) * ${DROP}, 0.0));
        float streak = clamp(length(going.xy) * 0.022, 0.0, 2.2);
        vWay = length(going.xy) > 1e-4 ? normalize(going.xy) : vec2(0.0, 1.0);
        gl_PointSize = clamp((0.012 + 0.016 * position.z) * ${BIG} * (1.0 + streak) * projectionMatrix[1][1] * uTall * 0.5 / far, 1.0, 26.0);
                vSeen = smoothstep(0.5, 1.6, far) * smoothstep(${BOX / 2}.0, ${BOX / 2 - 6}.0, length(p)) / (1.0 + streak * 0.35);
        vStreak = streak;
      }`,
    fragmentShader: `
      varying float vSeen, vStreak; varying vec2 vWay;
      void main() {
        vec2 c = gl_PointCoord - 0.5; c.y = -c.y;
        float on = dot(c, vWay), off = dot(c, vec2(-vWay.y, vWay.x));
        float a = smoothstep(0.5, 0.12, length(vec2(on, off * (1.0 + vStreak * 2.5)))) * vSeen;
        gl_FragColor = vec4(1.7, 1.75, 1.8, a * 0.75);
      }`,
  });
  const points = new THREE.Points(flakes, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return {
    points,
    size(height) { material.uniforms.uTall.value = height; },
    /* The wind carries the flakes: [east, south] in metres a second. */
    blow(wind, dt) {
      blow.set(wind[0], 0, wind[1]);
      drift.addScaledVector(blow, dt);
      for (const k of ['x', 'y', 'z']) drift[k] %= BOX * 40;
    },
  };
}
