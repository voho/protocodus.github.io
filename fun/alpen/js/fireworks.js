/* Fireworks over the villages at midnight, some nights.

   One cloud of points for all of them. A shell is a place, a moment and a
   colour; the vertex shader flies every spark from those, so a show costs one
   draw call and a few uniforms a frame, and nothing at all when there is
   none. They hang most of a kilometre down the valley, where the distance is
   in the sound as well: the bang comes after the flash. */

import { pointScale } from './particles.js';

const SHELLS = 7;             // in the air at once
const STARS = 46;             // each
const TAIL = 7;               // points drawn along the tail of each star
const SPARKS = STARS * TAIL;
const CLIMB = 1.1;            // seconds from the ground to the burst
const LIFE = 2.7;             // seconds from the burst to the last ember
export const SHOW = {
  from: 0.965, to: 0.05,      // the hours it runs between, round midnight
  chance: 0.6,                // of a night having one
  calm: 0.35,                 // no storm stronger than this
  every: [0.35, 1.5],         // seconds between shells
  away: [760, 1050],          // metres down the valley
  aside: [90, 360],           // of the middle, where the messages are
  high: [95, 220],            // metres over the rider
};
const TINTS = [[1.0, 0.52, 0.12], [1.0, 0.14, 0.10], [0.16, 0.50, 1.0], [0.22, 1.0, 0.30], [1.0, 0.22, 0.75], [1.0, 0.82, 0.5]];

const VERT = `
  attribute vec3 aFly;        // where this spark goes
  attribute vec3 aKind;       // shell, 0..1 at random, place in the tail
  uniform vec4 uShell[${SHELLS}];   // centre, and seconds since it burst
  uniform vec4 uTint[${SHELLS}];    // colour, and how wide it opens, metres
  uniform float uScale;
  varying vec4 vColor;
  void main() {
    int i = int(aKind.x + 0.5);
    float t = uShell[i].w;
    vec3 at = uShell[i].xyz;
    vec3 tint = uTint[i].rgb;
    float glow = 0.0;
    float size = 3.6;
    if (t < 0.0 && t > -${CLIMB.toFixed(2)} && aKind.y < 0.05) {
      // Going up: a short tail of sparks under the shell
      float up = 1.0 + t / ${CLIMB.toFixed(2)} - aKind.z * 0.045;
      at.y -= 260.0 * (1.0 - up) * (1.0 - up);
      at.x += sin(up * 9.0 + at.z) * 2.0;
      glow = step(0.0, up) * (1.0 - aKind.z * 0.13) * 0.55;
      tint = vec3(1.0, 0.72, 0.42);
      size = 2.6;
    } else if (t >= 0.0 && t < ${LIFE.toFixed(2)}) {
      // The air stops a star quickly, and then it only falls. Its tail is
      // where it was a moment ago, and there is less of it as it slows.
      float age = t / ${LIFE.toFixed(2)};
      t = max(0.0, t - aKind.z * 0.055);
      at += aFly * uTint[i].w * (1.0 - exp(-2.6 * t));
      at.y -= 7.0 * t * t;
      float twinkle = 0.55 + 0.45 * sin(t * (22.0 + 26.0 * aKind.y) + aKind.y * 40.0);
      glow = pow(1.0 - age, 1.4) * mix(1.0, twinkle, smoothstep(0.3, 0.7, age))
        * (1.0 - aKind.z * 0.13);
      tint = mix(vec3(1.0, 0.96, 0.9), tint, smoothstep(0.0, 0.08, age));
      size = mix(6.5, 4.4 - aKind.z * 0.3, smoothstep(0.0, 0.15, age));
    }
    vColor = vec4(tint * 2.6, glow);
    vec4 view = viewMatrix * vec4(at, 1.0);
    gl_Position = glow > 0.004 ? projectionMatrix * view : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = clamp(size * uScale / max(1.0, -view.z), 1.5, 14.0);
  }`;
const FRAG = `
  varying vec4 vColor;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = vColor.a * (1.0 - smoothstep(0.25, 1.0, r));
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb * a, a);
  }`;

export function createFireworks(THREE, onBurst) {
  const n = SHELLS * SPARKS;
  const fly = new Float32Array(n * 3);
  const kind = new Float32Array(n * 3);
  for (let s = 0; s < SHELLS; s++) {
    for (let i = 0; i < STARS; i++) {
      // About evenly over a ball, with most of them out at its skin
      const y = Math.max(-1, Math.min(1, 1 - 2 * (i + Math.random()) / STARS));
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.39996 + Math.random() * 0.7;
      const far = 0.7 + 0.3 * Math.random();
      const own = Math.random();
      for (let k = 0; k < TAIL; k++) {
        const o = ((s * STARS + i) * TAIL + k) * 3;
        fly[o] = Math.cos(a) * r * far;
        fly[o + 1] = y * far;
        fly[o + 2] = Math.sin(a) * r * far;
        kind[o] = s;
        kind[o + 1] = own;
        kind[o + 2] = k;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(fly, 3));
  geometry.setAttribute('aFly', geometry.attributes.position);
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 3));
  const shells = Array.from({ length: SHELLS }, () => new THREE.Vector4(0, 0, 0, LIFE));
  const tints = Array.from({ length: SHELLS }, () => new THREE.Vector4(1, 1, 1, 1));
  const scale = { value: 1 };
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uShell: { value: shells }, uTint: { value: tints }, uScale: scale },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  }));
  points.name = 'fireworks';
  points.frustumCulled = false;
  points.visible = false;

  const between = ([a, b]) => a + (b - a) * Math.random();
  let night = false;     // between the hours
  let on = false;        // and tonight has a show
  let wait = 0;
  let next = 0;

  function launch(pos) {
    const shell = shells[next];
    shell.set(pos.x + (Math.random() < 0.5 ? -1 : 1) * between(SHOW.aside), pos.y + between(SHOW.high),
      pos.z - between(SHOW.away), -CLIMB);
    const tint = TINTS[Math.floor(Math.random() * TINTS.length)];
    tints[next].set(tint[0], tint[1], tint[2], 75 + Math.random() * 55);
    next = (next + 1) % SHELLS;
  }

  function update(dt, w, pos, camera) {
    const inHours = w.tod > SHOW.from || w.tod < SHOW.to;
    if (inHours !== night) {
      night = inHours;
      on = inHours && w.storm < SHOW.calm && Math.random() < SHOW.chance;
    }
    if (on && inHours) {
      wait -= dt;
      if (wait <= 0) {
        launch(pos);
        wait = between(SHOW.every);
      }
    }
    let live = false;
    for (const shell of shells) {
      if (shell.w >= LIFE) continue;
      const before = shell.w;
      shell.w += dt;
      if (before < 0 && shell.w >= 0) onBurst(Math.max(-1, Math.min(1, (shell.x - pos.x) / SHOW.aside[1])));
      live = true;
    }
    points.visible = live;
    if (live) scale.value = pointScale(camera);
  }

  return { points, update, launch };
}
