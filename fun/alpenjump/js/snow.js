/* Snow, as every white thing here wears it: its own small relief, and the
   single crystals that flash in the sun. (From Eiskanal's ground.) */
import * as THREE from 'three';
import { dress } from './light.js';

export const SNOW_GLSL = /* glsl */`
uniform sampler2D uNoise;
uniform vec3 uSun;
varying vec3 vWorld;

// The snow's own small relief, as a slope in x and z.
vec2 snowSlope(vec2 p, float far) {
  vec2 e = vec2(0.02, 0.0);
  vec2 s = vec2(0.0);
  float a = exp(-far / 260.0), b = exp(-far / 55.0), c = exp(-far / 14.0);
  #define RISE(uv, k) k * vec2(texture2D(uNoise, (uv) - e.xy).r - texture2D(uNoise, (uv) + e.xy).r, texture2D(uNoise, (uv) - e.yx).r - texture2D(uNoise, (uv) + e.yx).r)
  s += RISE(p * 0.016, 0.85) * (0.35 + 0.65 * a);
  s += RISE(mat2(0.8, 0.6, -0.6, 0.8) * p * 0.073, 0.5) * b;
  s += RISE(mat2(0.28, 0.96, -0.96, 0.28) * p * 0.31, 0.30) * c;
  return s;
}

// Single crystals that happen to face the sun and the eye.
float glint(vec3 p, vec3 toEye, vec3 n, float far) {
  float size = 90.0 / (1.0 + far * 0.16);
  vec2 cell = floor(p.xz * size);
  vec2 h = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
  vec3 facet = normalize(n + vec3(h.x - 0.5, 0.25, h.y - 0.5) * 1.5);
  return pow(max(dot(facet, normalize(toEye + uSun)), 0.0), 420.0) * smoothstep(70.0, 6.0, far);
}`;

/* extra: key, uniforms, pars (vertex declarations), vertex (vertex code),
   head (fragment declarations), colour (fragment code that may change
   diffuseColor and snowy), relief (fragment code that may add to slope). */
export function snowMaterial(extra = {}) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0 });
  return dress(material, (shader) => {
    Object.assign(shader.uniforms, extra.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorld;\n${extra.pars || ''}`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        ${extra.vertex || ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SNOW_GLSL}\n${extra.head || ''}`)
      .replace('#include <fog_pars_fragment>', THREE.ShaderChunk.fog_pars_fragment.replace('uniform vec3 uSun;', ''))
      .replace('#include <map_fragment>', `
        float far = length(vWorld - cameraPosition);
        float lumps = texture2D(uNoise, vWorld.xz * 0.045).r;
        diffuseColor.rgb = mix(vec3(0.80, 0.845, 0.90), vec3(0.90, 0.915, 0.935), lumps);
        float snowy = 1.0;
        ${extra.colour || ''}`)
      .replace('#include <normal_fragment_maps>', `
        vec2 slope = snowSlope(vWorld.xz, far) * snowy;
        ${extra.relief || ''}
        normal = normalize(normal + (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz);`)
      .replace('#include <opaque_fragment>', `
        vec3 toEye = normalize(cameraPosition - vWorld);
        vec3 worldNormal = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        outgoingLight += directLight.color * glint(vWorld, toEye, worldNormal, far) * 2.6 * snowy;
        #include <opaque_fragment>`);
  }, extra.key || 'snow');
}
