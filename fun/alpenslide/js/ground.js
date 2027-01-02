/* The Engadin: the ground round the run and the peaks behind it, from the
   files tools/world.py bakes out of survey data. */
import * as THREE from 'three';
import { dress } from './light.js';
import { weather } from './weather.js';

export const SNOW_GLSL = /* glsl */`
uniform sampler2D uNoise, uPackLit, uPackStand, uPackWide;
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

/* Close to, the relief is Alpen's snowpack (fun/alpen/js/snowpack.js): powder a metre and a half
   across and drifts twenty metres across, already lit for this sun with the light that goes through
   snow. x is what the sun gives a point against flat snow, y what the sky does. */
vec2 snowLit(vec2 p) {
  // A pixel that lies long on the ground reads a tile as stripes of its rows, so each tile has gone by then.
  vec2 dx = dFdx(p), dy = dFdy(p);
  float reach = sqrt(max(dot(dx, dx), dot(dy, dy)));
  // The drifts are the open mountain's, ribbed by its wind: in this sheltered valley there is only a little of them.
  float near = 0.85 * smoothstep(0.3, 0.08, reach), mid = 0.55 * smoothstep(1.0, 0.3, reach), wide = 0.3 * smoothstep(4.0, 1.2, reach);
  // The same snow over three times the size as well: lumps are made of lumps, and it hides where the small tile begins again.
  float fine = texture2D(uPackLit, p / 1.5).r * 2.5, lumps = texture2D(uPackLit, p / 5.0).r * 2.5;
  float stand = texture2D(uPackStand, p / 1.5).r;
  // Two readings of the drifts lie side by side in patches, or twenty metres repeated is a pattern.
  float other = smoothstep(0.44, 0.56, texture2D(uNoise, p * 0.017).r);
  vec2 drift = mix(texture2D(uPackWide, p / 20.0).rb, texture2D(uPackWide, p / 20.0 + vec2(0.37, 0.61)).rb, other);
  float sunlit = mix(1.0, fine, near) * mix(1.0, lumps, mid) * mix(1.0, drift.x * 2.5, wide);
  float open = 1.0 + (stand - 0.5) * 0.26 * near + (drift.y - 0.5) * 0.45 * wide;
  return vec2(sunlit, open);
}

// Single crystals that happen to face the sun and the eye.
float glint(vec3 p, vec3 toEye, vec3 n, float far) {
  float size = 90.0 / (1.0 + far * 0.16);
  vec2 cell = floor(p.xz * size);
  vec2 h = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
  vec3 facet = normalize(n + vec3(h.x - 0.5, 0.25, h.y - 0.5) * 1.5);
  return pow(max(dot(facet, normalize(toEye + uSun)), 0.0), 420.0) * ${weather.sun.toFixed(2)} * smoothstep(70.0, 6.0, far);
}`;

export const WORLD_VERTEX = ['#include <fog_vertex>', `#include <fog_vertex>
  vec4 worldAt = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    worldAt = instanceMatrix * worldAt;
  #endif
  vWorld = (modelMatrix * worldAt).xyz;`];

/* Snow on its own, for the banks of the run: shared by the ground material. */
export function snowMaterial(extra = {}) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0 });
  return dress(material, (shader) => {
    Object.assign(shader.uniforms, extra.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace(...WORLD_VERTEX);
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
        normal = normalize(normal + (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec2 pack = mix(vec2(1.0), snowLit(vWorld.xz), snowy);
        reflectedLight.directDiffuse *= pack.x;
        reflectedLight.indirectDiffuse *= pack.y;`)
      .replace('#include <opaque_fragment>', `
        vec3 toEye = normalize(cameraPosition - vWorld);
        vec3 worldNormal = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        outgoingLight += directLight.color * glint(vWorld, toEye, worldNormal, far) * 2.6 * snowy;
        #include <opaque_fragment>`);
  }, extra.key || 'snow');
}

export function createGround(data, near, far, nearMap, farMap) {
  const group = new THREE.Group();
  const { half, cell } = data;
  const side = (2 * half) / cell + 1;
  const height = (x, z) => {
    const u = Math.min(Math.max((x + half) / cell, 0), side - 1.001), v = Math.min(Math.max((z + half) / cell, 0), side - 1.001);
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, o = j * side + i;
    return ((near[o] * (1 - fu) + near[o + 1] * fu) * (1 - fv) + (near[o + side] * (1 - fu) + near[o + side + 1] * fu) * fv) / 50;
  };

  return {
    group, height,
    /* sink(x, z) says how far the ground drops away, to make room for the run. */
    build(sink) {
      nearMap.flipY = false;
      const material = snowMaterial({
        key: 'ground',
        uniforms: { uMarks: { value: nearMap }, uHalf: { value: half } },
        head: 'uniform sampler2D uMarks; uniform float uHalf;',
        colour: `
          vec3 marks = texture2D(uMarks, vWorld.xz / (2.0 * uHalf) + 0.5).rgb;
          float grit = texture2D(uNoise, vWorld.xz * 0.31).g;
          float litter = texture2D(uNoise, vWorld.xz * 0.9).g * texture2D(uNoise, vWorld.xz * 0.13).r;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.65, 0.69) * (0.85 + 0.3 * grit), smoothstep(0.15, 0.7, marks.r) * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.33, 0.27, 0.20), smoothstep(0.30, 0.52, litter) * marks.g * 0.30);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.28, 0.27) * (0.6 + grit), smoothstep(0.35, 0.8, marks.b) * smoothstep(0.38, 0.62, grit) * 0.8);
          snowy = 1.0 - 0.6 * smoothstep(0.15, 0.7, marks.r);
          // Past the reach of the shadow map the forest floor lies in the shade of its trees.
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.34, 0.41, 0.52), smoothstep(0.1, 0.5, marks.g) * smoothstep(80.0, 200.0, far));`,
      });
      // In tiles, so the ground behind the camera is not drawn.
      const TILE = 40, tiles = (side - 1) / TILE;
      for (let tz = 0; tz < tiles; tz++) for (let tx = 0; tx < tiles; tx++) {
        const n = TILE + 1, position = new Float32Array(n * n * 3), normal = new Float32Array(n * n * 3);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const x = -half + (tx * TILE + i) * cell, z = -half + (tz * TILE + j) * cell, o = (j * n + i) * 3;
          position[o] = x; position[o + 1] = height(x, z) - sink(x, z); position[o + 2] = z;
          const gx = (height(x - cell, z) - height(x + cell, z)) / (2 * cell), gz = (height(x, z - cell) - height(x, z + cell)) / (2 * cell);
          const k = 1 / Math.hypot(gx, 1, gz);
          normal[o] = gx * k; normal[o + 1] = k; normal[o + 2] = gz * k;
        }
        const index = new Uint16Array(TILE * TILE * 6);
        let w = 0;
        for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
          const a = j * n + i;
          index[w++] = a; index[w++] = a + n; index[w++] = a + 1;
          index[w++] = a + 1; index[w++] = a + n; index[w++] = a + n + 1;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(position, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
        g.setIndex(new THREE.BufferAttribute(index, 1));
        const mesh = new THREE.Mesh(g, material);
        mesh.receiveShadow = true;
        group.add(mesh);
      }
      group.add(peaks(data.far, far, farMap));
    },
  };
}

/* The mountains, lit by a map that already holds their slopes, the shadows
   they throw on each other and the forest on their sides. */
function peaks({ around, rings, from, to }, far, map) {
  const n = around + 1, position = new Float32Array(n * rings * 3);
  for (let j = 0; j < rings; j++) {
    const r = from * (to / from) ** (j / (rings - 1));
    for (let i = 0; i < n; i++) {
      const a = (i / around) * Math.PI * 2, o = (j * n + i) * 3;
      position[o] = Math.sin(a) * r; position[o + 1] = far[j * n + i] / 8; position[o + 2] = -Math.cos(a) * r;
    }
  }
  const index = new Uint32Array(around * (rings - 1) * 6);
  let w = 0;
  for (let j = 0; j < rings - 1; j++) for (let i = 0; i < around; i++) {
    const a = j * n + i;
    index[w++] = a; index[w++] = a + 1; index[w++] = a + n;
    index[w++] = a + 1; index[w++] = a + n + 1; index[w++] = a + n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  map.flipY = false;
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false;           // two pictures stacked: mips would mix them
  map.minFilter = THREE.LinearFilter;
  const material = dress(new THREE.MeshBasicMaterial(), (shader) => {
    Object.assign(shader.uniforms, { uMap: { value: map }, uFrom: { value: from }, uSpan: { value: Math.log(to / from) } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWorld = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld; uniform sampler2D uMap, uNoise; uniform float uFrom, uSpan;')
      .replace('#include <map_fragment>', `
        float r = length(vWorld.xz);
        vec2 at = vec2(atan(vWorld.x, -vWorld.z) / 6.2831853, log(r / uFrom) / uSpan);
        at.y = clamp(at.y, 0.0005, 0.9985);
        vec2 dx = vec2(dFdx(vWorld.x), dFdx(vWorld.z)), dy = vec2(dFdy(vWorld.x), dFdy(vWorld.z));
        vec3 a = textureLod(uMap, vec2(at.x, at.y * 0.5), 0.0).rgb, b = textureLod(uMap, vec2(at.x, 0.5 + at.y * 0.5), 0.0).rgb;
        vec3 n = vec3(a.r * 2.0 - 1.0, 0.0, a.b * 2.0 - 1.0);
        // The survey is smooth; rock and wind are not.
        float fade = smoothstep(9000.0, 1200.0, r);
        vec2 rough = vec2(texture2D(uNoise, vWorld.xz * 0.0031).b, texture2D(uNoise, vWorld.zx * 0.0037 + 0.4).b) - 0.5;
        vec2 finer = vec2(texture2D(uNoise, vWorld.xz * 0.013).r, texture2D(uNoise, vWorld.zx * 0.015 + 0.2).r) - 0.5;
        float steep = length(n.xz);
        n.xz += (rough * 0.55 + finer * 0.5 * fade) * smoothstep(0.12, 0.6, steep);
        n.y = sqrt(max(0.06, 1.0 - dot(n.xz, n.xz)));
        n = normalize(n);
        float strata = texture2D(uNoise, vec2(vWorld.y * 0.011 + rough.x * 0.3, dot(vWorld.xz, vec2(0.0007)))).r;
        float bare = smoothstep(0.55, 0.70, length(n.xz) + (strata - 0.5) * 0.30 + finer.y * 0.18);
        vec3 snow = mix(vec3(0.84, 0.875, 0.92), vec3(0.93, 0.94, 0.95), finer.x + 0.5);
        vec3 rock = mix(vec3(0.17, 0.155, 0.15), vec3(0.33, 0.295, 0.27), strata);
        vec3 tint = mix(snow, rock, bare * 0.88);
        float crowns = texture2D(uNoise, vWorld.xz * 0.021).g * 0.6 + texture2D(uNoise, vWorld.xz * 0.006).r * 0.4;
        float trees = smoothstep(0.35, 0.60, b.g + (crowns - 0.5) * 0.5);
        tint = mix(tint, mix(vec3(0.045, 0.066, 0.055), vec3(0.20, 0.23, 0.23), smoothstep(0.42, 0.70, crowns)), trees * 0.94);
        float light = max(dot(n, uSun), 0.0) * a.g;
        vec3 shade = vec3(0.27, 0.36, 0.52) * (0.55 + 0.45 * n.y) * (0.45 + 0.55 * b.r);
        diffuseColor.rgb = tint * (vec3(1.0, 0.905, 0.77) * ${(1.655 * weather.sun).toFixed(3)} * light + mix(shade, vec3(dot(shade, vec3(0.33))) * 1.9, ${weather.gloom.toFixed(3)}));`);
  }, 'peaks');
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}
