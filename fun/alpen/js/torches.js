/* The torchlight descent: after dark everybody else on the hill rides with a
   burning torch in their pack. A pole, a flame that always faces the lens and
   its light on the snow, each one instanced draw for the whole hill. */

import { heightAt } from './terrain.js';

const POLE = { x: 0.13, y: 1.42, z: 0.24, length: 0.7 };   // on the figure, uphill of its back
const POOL = 4.2;                                          // metres of lit snow round it

export function createTorches(THREE, shading, count) {
  const group = new THREE.Group();
  group.name = 'torches';
  const pole = new THREE.CylinderGeometry(0.022, 0.016, POLE.length, 5);
  const poles = new THREE.InstancedMesh(pole, shading.apply(new THREE.MeshLambertMaterial({ color: '#6b4a2c' })), count);

  const uniforms = { uTime: { value: 0 }, uLit: { value: 0 }, uFar: { value: 1000 } };
  const flame = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec2 vP; varying float vSeed; varying float vNear;
      uniform float uFar;
      void main() {
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vP = position.xy * 2.0;
        vSeed = float(gl_InstanceID) * 1.7;
        float d = -mv.z;
        vNear = 1.0 - smoothstep(uFar * 0.35, uFar * 0.9, d);
        // Held to a couple of pixels a long way off: a string of lights down the hill
        mv.xy += position.xy * (3.2 + d * 0.012) + vec2(0.0, 0.18);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec2 vP; varying float vSeed; varying float vNear;
      uniform float uTime; uniform float uLit;
      void main() {
        float t = uTime * 9.0 + vSeed * 5.0;
        float flick = 0.86 + 0.14 * sin(t) * sin(t * 1.73 + 1.0);
        float r = length(vP);
        float halo = pow(max(0.0, 1.0 - r), 3.0) * 0.55 * flick;
        // The flame: a drop, thinner and restless towards its tip
        vec2 p = vP * 3.6;
        float up = clamp(p.y * 0.8 + 0.35, 0.0, 1.0);
        p.x += sin(t * 1.3 + p.y * 5.0) * 0.10 * up;
        float body = length(vec2(p.x * (2.6 + up * 2.6), p.y - 0.12));
        float core = smoothstep(0.62, 0.10, body);
        vec3 c = vec3(1.0, 0.33, 0.08) * halo + mix(vec3(1.7, 0.55, 0.10), vec3(2.6, 1.9, 0.9), core) * core;
        gl_FragColor = vec4(c * uLit * vNear, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const flames = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), flame, count);
  flames.renderOrder = 4;

  const disc = new THREE.CircleGeometry(POOL, 20);
  disc.rotateX(-Math.PI / 2);
  const colour = new Float32Array(disc.attributes.position.count * 3);
  colour.set([0.95, 0.36, 0.10]);              // the middle; the rim is dark
  disc.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  const poolMat = shading.apply(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  }), { fog: false });
  const pools = new THREE.InstancedMesh(disc, poolMat, count);
  pools.renderOrder = 2;

  for (const mesh of [poles, flames, pools]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  group.visible = false;

  const at = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();

  /* `riders` are whoever carries one: a `mesh` each, standing on the snow. */
  function update(dt, riders, w) {
    const lit = Math.min(1, Math.max(0, (w.night - 0.3) / 0.35));
    group.visible = lit > 0;
    if (!group.visible) return;
    uniforms.uTime.value = (uniforms.uTime.value + dt) % 1000;
    uniforms.uLit.value = lit;
    uniforms.uFar.value = w.fogFar;
    poolMat.opacity = lit * 0.55;
    riders.forEach(({ mesh }, i) => {
      const { position: p, quaternion: q } = mesh;
      at.set(POLE.x, POLE.y + POLE.length / 2, POLE.z).applyQuaternion(q).add(p);
      poles.setMatrixAt(i, m.compose(at, q, one));
      at.set(POLE.x, POLE.y + POLE.length, POLE.z).applyQuaternion(q).add(p);
      flames.setMatrixAt(i, m.compose(at, q, one));
      const e = POOL * 0.6;
      normal.set(heightAt(p.x - e, p.z) - heightAt(p.x + e, p.z), 2 * e,
        heightAt(p.x, p.z - e) - heightAt(p.x, p.z + e)).normalize();
      at.set(p.x, heightAt(p.x, p.z) + 0.1, p.z);
      pools.setMatrixAt(i, m.compose(at, tilt.setFromUnitVectors(up, normal), one));
    });
    for (const mesh of [poles, flames, pools]) mesh.instanceMatrix.needsUpdate = true;
  }

  return { group, update };
}
