/* Paper shot into the air over the run-out when a run wins a medal. */
import * as THREE from 'three';

const PIECES = 1400, LASTS = 9;
const PAPER = [[1.0, 0.72, 0.1], [0.86, 0.05, 0.08], [0.95, 0.95, 0.97], [0.1, 0.35, 0.9]];

export function createConfetti() {
  const from = new Float32Array(PIECES * 3), speed = new Float32Array(PIECES * 3), colour = new Float32Array(PIECES * 3), seed = new Float32Array(PIECES);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(from, 3));
  g.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = { uSince: { value: LASTS }, uTall: { value: 720 } };
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, vertexColors: true, uniforms,
    vertexShader: `
      attribute vec3 aSpeed; attribute float aSeed; uniform float uSince, uTall; varying vec3 vColour; varying float vSeen;
      void main() {
        // Paper is stopped by the air in a second, then falls slowly and wanders.
        float t = uSince, gone = (1.0 - exp(-t * 2.2)) / 2.2;
        vec3 p = position + aSpeed * gone;
        p.y -= 1.2 * (t - gone) * (0.7 + 0.6 * aSeed);
        p.xz += vec2(sin(t * (2.0 + aSeed * 3.0) + aSeed * 40.0), cos(t * (1.7 + aSeed * 2.0) + aSeed * 17.0)) * 0.25 * min(1.0, t);
        vec4 view = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(0.05 * projectionMatrix[1][1] * uTall * 0.5 / -view.z, 1.5, 14.0);
        // Each piece turns, and shows its face and its edge by turns.
        vColour = color * (0.55 + 0.75 * abs(sin(t * (7.0 + aSeed * 9.0) + aSeed * 60.0)));
        vSeen = 1.0 - smoothstep(${LASTS - 3}.0, ${LASTS}.0, t);
      }`,
    fragmentShader: 'varying vec3 vColour; varying float vSeen; void main() { gl_FragColor = vec4(vColour, vSeen); }',
  }));
  points.frustumCulled = false;
  points.renderOrder = 6;
  points.visible = false;
  return {
    points,
    size(height) { uniforms.uTall.value = height; },
    /* Shoot the paper up from these spots, each [x, y, z]. */
    burst(spots) {
      for (let i = 0; i < PIECES; i++) {
        const spot = spots[i % spots.length], turn = Math.random() * Math.PI * 2, out = Math.random() * 7;
        from.set(spot, i * 3);
        speed.set([Math.cos(turn) * out, 12 + Math.random() * 14, Math.sin(turn) * out], i * 3);
        colour.set(PAPER[Math.floor(Math.random() * PAPER.length)], i * 3);
        seed[i] = Math.random();
      }
      for (const name of ['position', 'aSpeed', 'color', 'aSeed']) g.attributes[name].needsUpdate = true;
      uniforms.uSince.value = 0;
      points.visible = true;
    },
    update(dt) {
      if (!points.visible) return;
      uniforms.uSince.value += dt;
      if (uniforms.uSince.value > LASTS) points.visible = false;
    },
  };
}
