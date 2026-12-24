/* Meteora — hulls that show where they were hit.

   Every ship material carries a small shader layer that burns marks into
   the paint: soot with a ragged edge, and metal that glows and cools in
   the middle of it. A mark is a line through the hull — where the shot
   landed and which way it went — because hits land on collision spheres,
   not on the plating: whatever the line crosses is burnt. On top of the
   marks, soot spreads over the whole hull as it wears down.

   The layer is in every ship's shader from the start and costs an unhurt
   ship one comparison, so nothing compiles when the first shot lands. An
   entity gets marks (and materials) of its own at its first hit. */

import * as THREE from 'three';

const MARKS = 8;
const COOLING = 1.5;     // seconds for the glow to fall to a third
const IDENTITY = new THREE.Matrix4();
const NONE = { uScars: { value: 0 }, uScarAt: { value: blank() }, uScarDir: { value: blank() }, uScarDepth: { value: 1 }, uScarWear: { value: 0 }, uToHull: { value: IDENTITY } };

function blank() { return Array.from({ length: MARKS }, () => new THREE.Vector4()); }

export function addScars(material) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey;
  // `this` is the material being compiled: a copy brings its own marks.
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    // The pieces of a wreck (wrecks.js) are compiled with a cut in them;
    // whole ships have no `discard` in their way.
    const cut = this.cut;
    Object.assign(shader.uniforms, this.scars ?? NONE, cut);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uToHull;\nvarying vec3 vHullPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHullPos = (uToHull * (modelMatrix * vec4(position, 1.0))).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vHullPos;
uniform int uScars;
uniform vec4 uScarAt[${MARKS}];    // hull position, radius
uniform vec4 uScarDir[${MARKS}];   // the shot's way in, heat
uniform float uScarDepth;
uniform float uScarWear;
${cut ? 'uniform vec4 uCutA;\nuniform vec4 uCutB;\nuniform float uTear;\nuniform vec2 uTorn;   // how hot the edges are, how much is burnt away' : ''}
float scarNoise(vec3 p) {
  vec3 a = sin(p + 1.7 * sin(p.yzx * 1.31 + 2.0));
  vec3 b = sin(p.zxy * 2.17 + 1.9 * sin(p * 1.73));
  return (dot(a, vec3(0.33)) * 0.6 + dot(b, vec3(0.33)) * 0.4) * 0.5 + 0.5;
}`)
      .replace('#include <clipping_planes_fragment>', cut ? `#include <clipping_planes_fragment>
vec3 tearAt = vHullPos / uTear;
float ragged = (scarNoise(tearAt * 2.1) - 0.5) * 1.3 + (scarNoise(tearAt * 7.3) - 0.5) * 0.35;
float inside = min(dot(uCutA.xyz, vHullPos) - uCutA.w, dot(uCutB.xyz, vHullPos) - uCutB.w) / uTear + ragged;
float left = scarNoise(tearAt * 1.3 + 7.0) * 0.7 + scarNoise(tearAt * 5.1) * 0.3 - (uTorn.y * 1.25 - 0.12);
if (inside < 0.0 || (uTorn.y > 0.0 && left < 0.0)) discard;` : '#include <clipping_planes_fragment>')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
${cut ? `{
  // Hot where it tore, and where it is burning away; inside, soot and glow.
  float edge = exp(-inside * 3.2) * uTorn.x;
  if (uTorn.y > 0.0) edge = max(edge, exp(-left * 22.0) * 0.9);
  float inner = gl_FrontFacing ? 0.0 : 1.0;
  diffuseColor.rgb *= mix(1.0 - 0.85 * exp(-inside * 1.1), 0.12, inner);
  roughnessFactor = mix(roughnessFactor, 0.95, max(inner, exp(-inside)));
  edge = max(edge, inner * 0.55 * uTorn.x);
  totalEmissiveRadiance += vec3(1.0, 0.34 * edge + 0.05, 0.12 * edge * edge) * edge * edge * 9.0;
}` : ''}
if (uScars > 0) {
  float soot = 0.0, heat = 0.0;
  for (int i = 0; i < ${MARKS}; i++) {
    if (i >= uScars) break;
    vec3 off = vHullPos - uScarAt[i].xyz;
    float along = dot(off, uScarDir[i].xyz);
    float r = uScarAt[i].w;
    float d = length(off - along * uScarDir[i].xyz) / r;
    if (d > 1.5 || abs(along) > uScarDepth) continue;
    float n = scarNoise(vHullPos * (5.0 / r) + float(i) * 3.1);
    soot = max(soot, 1.0 - smoothstep(0.25, 1.05, d + (n - 0.5) * 0.9));
    float core = 1.0 - smoothstep(0.0, 0.62, d + (n - 0.5) * 0.7);
    heat = max(heat, core * uScarDir[i].w);
  }
  float grime = scarNoise(vHullPos * (9.0 / uScarDepth)) * 0.6 + scarNoise(vHullPos * (31.0 / uScarDepth)) * 0.4;
  soot = max(soot, 0.8 * uScarWear * smoothstep(0.7 - 0.45 * uScarWear, 0.95 - 0.3 * uScarWear, grime));
  diffuseColor.rgb *= 1.0 - 0.92 * soot;
  roughnessFactor = mix(roughnessFactor, 0.95, soot);
  metalnessFactor *= 1.0 - 0.7 * soot;
  totalEmissiveRadiance *= 1.0 - 0.85 * soot;
  totalEmissiveRadiance += vec3(1.0, 0.32 * heat + 0.06, 0.10 * heat * heat) * heat * heat * 7.0;
}`);
  };
  material.customProgramCacheKey = function () { return `${key.call(this)}|scars${this.cut ? '|cut' : ''}`; };
}

/* What a piece of a wreck is cut by: two half-spaces, kept where
   normal · p > distance. `length` sets how coarse the tear is. */
export function createCut(a, b, length) {
  return {
    uCutA: { value: new THREE.Vector4(...a) }, uCutB: { value: new THREE.Vector4(...b) },
    uTear: { value: Math.max(1, length * 0.09) }, uTorn: { value: new THREE.Vector2(1, 0) }, uToHull: { value: new THREE.Matrix4() },
  };
}

const at = new THREE.Vector3(), way = new THREE.Vector3(), turn = new THREE.Quaternion();

/* The marks of one entity: `uniforms` for its materials to share. */
export function createScars(entity) {
  const reach = entity.big ? Math.min(90, entity.radius * 0.5) : entity.radius * 1.2;
  const uniforms = {
    uScars: { value: 0 }, uScarAt: { value: blank() }, uScarDir: { value: blank() },
    uScarDepth: { value: reach }, uScarWear: { value: 0 }, uToHull: { value: new THREE.Matrix4() },
  };
  let next = 0;
  return {
    uniforms,
    hit(pos, dir, amount) {
      const s = entity.ship;
      turn.set(s.q[0], s.q[1], s.q[2], s.q[3]).invert();
      at.set(pos[0] - s.pos[0], pos[1] - s.pos[1], pos[2] - s.pos[2]).applyQuaternion(turn);
      if (entity.big && dir) way.set(dir[0], dir[1], dir[2]).applyQuaternion(turn);
      // A small craft's collision sphere is mostly air: send the line
      // through somewhere the hull is.
      else way.set((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.9).multiplyScalar(entity.radius).sub(at);
      way.normalize();
      const size = entity.big ? Math.min(26, 2.2 + 0.55 * Math.sqrt(amount)) : Math.min(entity.radius * 0.4, entity.radius * (0.07 + 0.022 * Math.sqrt(amount)));
      // A shot into a fresh wound widens it instead of taking another's place.
      for (let i = 0; i < uniforms.uScars.value; i++) {
        const p = uniforms.uScarAt.value[i];
        if (Math.hypot(p.x - at.x, p.y - at.y, p.z - at.z) > p.w * 0.8) continue;
        p.w = Math.min(p.w * 1.08, size * 1.8);
        uniforms.uScarDir.value[i].w = 1;
        return;
      }
      uniforms.uScarAt.value[next].set(at.x, at.y, at.z, size);
      uniforms.uScarDir.value[next].set(way.x, way.y, way.z, 1);
      next = (next + 1) % MARKS;
      uniforms.uScars.value = Math.min(MARKS, uniforms.uScars.value + 1);
    },
    step(dt, root) {
      root.updateMatrix();
      uniforms.uToHull.value.copy(root.matrix).invert();
      uniforms.uScarWear.value = Math.max(0, 1 - 1.3 * entity.hull / entity.maxHull);
      const cool = Math.exp(-dt / COOLING);
      for (const d of uniforms.uScarDir.value) d.w *= cool;
    },
  };
}
