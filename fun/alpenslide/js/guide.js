/* The pilot's line, painted on the ice a little way ahead of a slider who has no medal yet. */
import * as THREE from 'three';

const EVERY = 1, HALF = 0.1, LIFT = 0.025, FROM = 24;

export function createGuide(track, line) {
  const n = Math.floor((track.finish - FROM) / EVERY) + 1;
  const position = new Float32Array(n * 2 * 3), along = new Float32Array(n * 2), index = [];
  const p = [0, 0, 0], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), up = new THREE.Vector3();
  const qAt = (s) => { const t = s / line.step, i = Math.min(line.q.length - 2, Math.floor(t)); return line.q[i] + (line.q[i + 1] - line.q[i]) * (t - i); };
  for (let i = 0; i < n; i++) {
    const s = FROM + i * EVERY, q = qAt(s);
    a.fromArray(track.point(s, q - HALF, p)); b.fromArray(track.point(s, q + HALF, p)); c.fromArray(track.point(s + 0.5, q, p));
    // Lifted off the ice along its own normal: the wall is drawn in flat strips, and a line on the true curve would sink into them.
    up.subVectors(b, a).cross(c.sub(a)).normalize();
    if (up.y < 0) up.negate();
    a.addScaledVector(up, LIFT).toArray(position, i * 6); b.addScaledVector(up, LIFT).toArray(position, i * 6 + 3);
    along[i * 2] = along[i * 2 + 1] = s;
    if (i < n - 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  g.setIndex(index);
  const uniforms = { uAt: { value: 0 }, uShow: { value: 0 } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms,
    vertexShader: 'attribute float aAlong; varying float vAlong; void main() { vAlong = aAlong; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uAt, uShow; varying float vAlong;
      void main() {
        float ahead = vAlong - uAt;
        float dash = step(fract(vAlong / 5.0), 0.6);
        gl_FragColor = vec4(0.0, 0.3, 1.1, 0.8 * uShow * dash * smoothstep(2.0, 7.0, ahead) * (1.0 - smoothstep(50.0, 95.0, ahead)));
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return {
    mesh,
    /* s: where the sled is. show: whether the line is wanted. */
    update(s, show, dt) {
      uniforms.uAt.value = s;
      uniforms.uShow.value += ((show ? 1 : 0) - uniforms.uShow.value) * Math.min(1, dt * 4);
      mesh.visible = uniforms.uShow.value > 0.01;
    },
  };
}
