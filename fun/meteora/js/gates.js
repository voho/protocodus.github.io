/* Meteora — what a race looks like (race.js): the gates, and the ghost.

   A gate is a ring of light with ticks running round it and chevrons drawn
   in toward its middle: amber for the one to fly through next, a blue that
   fades with its place in the line for those after it, and a flash that
   opens outward as it is taken. The ghost is a ship made of nothing but
   its own edges. */

import * as THREE from 'three';
import { GATE, ghostAt } from './race.js';

const MOST = 24, FLASH = 0.7;
const NEXT = [2.6, 1.15, 0.25], LATER = [0.25, 0.62, 1.1], LAST = [0.5, 2.2, 0.9];

const HOOP_VERTEX = /* glsl */`
attribute vec4 aGate;   // colour, and how far its flash has run
varying vec3 vColour;
void main() {
  vColour = aGate.rgb;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const HOOP_FRAGMENT = /* glsl */`
varying vec3 vColour;
void main() {
  gl_FragColor = vec4(vColour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const DISC_VERTEX = /* glsl */`
attribute vec4 aGate;
varying vec4 vGate;
varying vec2 vAt;
void main() {
  vGate = aGate; vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const DISC_FRAGMENT = /* glsl */`
uniform float uTime;
varying vec4 vGate;
varying vec2 vAt;
void main() {
  float r = length(vAt), a = atan(vAt.y, vAt.x);
  // Ticks just inside the hoop, going round.
  float tick = smoothstep(0.35, 0.5, abs(fract(a * 24.0 / 6.28318 + uTime * 0.6) - 0.5)) * smoothstep(0.86, 0.88, r) * smoothstep(0.95, 0.93, r);
  // Chevrons at the four quarters, marching inward.
  float across = abs(fract(a * 4.0 / 6.28318 + 0.5) - 0.5);
  float march = fract(r * 5.0 + across * 3.0 + uTime * 1.4);
  float chevron = smoothstep(0.12, 0.09, across) * smoothstep(0.55, 0.7, march) * smoothstep(1.0, 0.9, march) * smoothstep(0.42, 0.6, r) * smoothstep(0.86, 0.8, r);
  float rim = pow(r, 14.0) * 0.35;
  float flash = vGate.a > 0.0 ? 0.6 * smoothstep(0.2, 1.0, r) : 0.0;
  gl_FragColor = vec4(vGate.rgb * (tick * 0.8 + chevron * 0.55 + rim + 0.012 + flash), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const GHOST_VERTEX = /* glsl */`
varying vec3 vNormal_, vEye;
void main() {
  vec4 at = modelViewMatrix * vec4(position, 1.0);
  vNormal_ = normalMatrix * normal; vEye = -at.xyz;
  gl_Position = projectionMatrix * at;
}`;
const GHOST_FRAGMENT = /* glsl */`
uniform float uShown;
varying vec3 vNormal_, vEye;
void main() {
  float edge = 1.0 - abs(dot(normalize(vNormal_), normalize(vEye)));
  gl_FragColor = vec4(vec3(0.35, 0.85, 1.25) * (0.05 + 0.9 * edge * edge) * uShown, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createGates(scene, library) {
  const light = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  const time = { value: 0 }, shown = { value: 0 };
  const data = new Float32Array(MOST * 4);
  const part = (geometry, material) => {
    geometry.setAttribute('aGate', new THREE.InstancedBufferAttribute(data, 4).setUsage(THREE.DynamicDrawUsage));
    const mesh = new THREE.InstancedMesh(geometry, material, MOST);
    mesh.frustumCulled = false; mesh.count = 0;
    scene.add(mesh);
    return mesh;
  };
  const parts = [
    part(new THREE.TorusGeometry(1, 0.022, 8, 96), new THREE.ShaderMaterial({ ...light, vertexShader: HOOP_VERTEX, fragmentShader: HOOP_FRAGMENT })),
    part(new THREE.CircleGeometry(1, 64), new THREE.ShaderMaterial({ ...light, uniforms: { uTime: time }, vertexShader: DISC_VERTEX, fragmentShader: DISC_FRAGMENT, side: THREE.DoubleSide })),
  ];
  const ghostly = new THREE.ShaderMaterial({ ...light, uniforms: { uShown: shown }, vertexShader: GHOST_VERTEX, fragmentShader: GHOST_FRAGMENT });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), n = new THREE.Vector3();
  const FACE = new THREE.Vector3(0, 0, 1);
  const at = [0, 0, 0], turn = [0, 0, 0, 1];
  let ghost = null, ghostModel = null, takenAt = [];

  return {
    clear() { takenAt = []; for (const x of parts) x.count = 0; if (ghost) ghost.visible = false; },
    /* `model`: the ghost's hull, by its model's name. */
    update(world, model, dt) {
      const race = world.race;
      if (!race) { if (parts[0].count) this.clear(); if (ghost) ghost.visible = false; return; }
      time.value += dt;
      let count = 0;
      race.gates.forEach((g, i) => {
        let r = GATE.radius, colour, k = 1, flash = 0;
        if (i < race.next) {
          takenAt[i] ??= time.value;
          flash = (time.value - takenAt[i]) / FLASH;
          if (flash >= 1) return;
          colour = NEXT; k = (1 - flash) ** 2; r *= 1 + 0.5 * flash; flash = Math.max(flash, 1e-3);
        } else if (i === race.next) { colour = i === race.gates.length - 1 ? LAST : NEXT; k = 1 + 0.25 * Math.sin(time.value * 6); }
        else { colour = i === race.gates.length - 1 ? LAST : LATER; k = Math.max(0.12, 0.75 - 0.2 * (i - race.next - 1)); }
        q.setFromUnitVectors(FACE, n.fromArray(g.normal));
        m.compose(p.fromArray(g.pos), q, s.setScalar(r));
        for (const x of parts) x.setMatrixAt(count, m);
        for (let c = 0; c < 3; c++) data[count * 4 + c] = colour[c] * k;
        data[count * 4 + 3] = flash;
        count++;
      });
      for (const x of parts) { x.count = count; x.instanceMatrix.needsUpdate = true; x.geometry.attributes.aGate.needsUpdate = true; }

      if (ghostModel !== model) { if (ghost) scene.remove(ghost); ghost = null; ghostModel = model; }
      if (!ghost && model) {
        ghost = library.instantiate(model)?.root ?? null;
        ghost?.traverse(o => { if (o.isMesh) { o.material = ghostly; o.castShadow = o.receiveShadow = false; } });
        if (ghost) scene.add(ghost);
      }
      if (!ghost) return;
      ghost.visible = !!race.ghost && race.time < race.ghost.time + 0.5;
      if (!ghost.visible) { race.ghostAt = null; return; }
      ghostAt(race.ghost, race.time, at, turn);
      ghost.position.fromArray(at); ghost.quaternion.fromArray(turn);
      race.ghostAt = at;
      // Flying through it, only its outline is left.
      const d = ghost.position.distanceTo(p.fromArray(world.player.ship.pos));
      shown.value = 0.25 + 0.75 * Math.min(1, Math.max(0, (d - 15) / 60));
    },
  };
}
