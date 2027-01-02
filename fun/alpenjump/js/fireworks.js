/* Fireworks over the end of the outrun, for a new longest jump when the light
   is low enough to see them. (Alpen's, from fun/alpen/js/fireworks.js: one
   cloud of points for all the shells, flown in the vertex shader.) */
import * as THREE from 'three';

const SHELLS = 7, STARS = 46, TAIL = 7;
const CLIMB = 1.1;            // seconds from the ground to the burst
const LIFE = 2.7;             // seconds from the burst to the last ember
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
      at.y -= 160.0 * (1.0 - up) * (1.0 - up);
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
      glow = pow(1.0 - age, 1.4) * mix(1.0, twinkle, smoothstep(0.3, 0.7, age)) * (1.0 - aKind.z * 0.13);
      tint = mix(vec3(1.0, 0.96, 0.9), tint, smoothstep(0.0, 0.08, age));
      size = mix(6.5, 4.4 - aKind.z * 0.3, smoothstep(0.0, 0.15, age));
    }
    vColor = vec4(tint * 5.0, glow);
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

/* onBurst is called as each shell opens. */
export function createFireworks(onBurst) {
  const n = SHELLS * STARS * TAIL, fly = new Float32Array(n * 3), kind = new Float32Array(n * 3);
  for (let s = 0; s < SHELLS; s++) for (let i = 0; i < STARS; i++) {
    // About evenly over a ball, with most of them out at its skin
    const y = Math.max(-1, Math.min(1, 1 - 2 * (i + Math.random()) / STARS)), r = Math.sqrt(1 - y * y);
    const a = i * 2.39996 + Math.random() * 0.7, far = 0.7 + 0.3 * Math.random(), own = Math.random();
    for (let k = 0; k < TAIL; k++) {
      const o = ((s * STARS + i) * TAIL + k) * 3;
      fly.set([Math.cos(a) * r * far, y * far, Math.sin(a) * r * far], o);
      kind.set([s, own, k], o);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(fly, 3));
  geometry.setAttribute('aFly', geometry.attributes.position);
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 3));
  const shells = Array.from({ length: SHELLS }, () => new THREE.Vector4(0, 0, 0, LIFE));
  const tints = Array.from({ length: SHELLS }, () => new THREE.Vector4(1, 1, 1, 1));
  const scale = { value: 500 };
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, uniforms: { uShell: { value: shells }, uTint: { value: tints }, uScale: scale },
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }));
  points.frustumCulled = false;
  points.visible = false;
  points.renderOrder = 8;
  let next = 0, owed = 0, wait = 0, over = [0, 0, 0];

  return {
    points,
    size(height) { scale.value = height * 0.55; },
    /* A show of so many shells, over a place. */
    show(count, at) { owed = count; wait = 0; over = at; },
    stop() { owed = 0; for (const shell of shells) shell.w = LIFE; points.visible = false; },
    update(dt) {
      if (owed > 0 && (wait -= dt) <= 0) {
        owed--; wait = 0.3 + Math.random() * 0.8;
        shells[next].set(over[0] + (Math.random() - 0.5) * 90, over[1] + 50 + Math.random() * 50, over[2] + (Math.random() - 0.5) * 150, -CLIMB);
        tints[next].set(...TINTS[Math.floor(Math.random() * TINTS.length)], 34 + Math.random() * 26);
        next = (next + 1) % SHELLS;
      }
      let live = false;
      for (const shell of shells) {
        if (shell.w >= LIFE) continue;
        const before = shell.w;
        shell.w += dt;
        if (before < 0 && shell.w >= 0) onBurst();
        live = true;
      }
      points.visible = live;
    },
  };
}
