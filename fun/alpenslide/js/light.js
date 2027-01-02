/* One January morning: the sky, the air, the sun and how things shade. */
import * as THREE from 'three';
import { createClouds } from '../../alpen/js/clouds.js';
import { createSnowpack } from '../../alpen/js/snowpack.js';
import { weather } from './weather.js';

export const SUN_COLOR = new THREE.Color(1.0, 0.905, 0.77);
const SUN_POWER = 5.2;

export const sun = { value: new THREE.Vector3(0, 1, 0) };
export const noiseMap = { value: null };
// Alpen's snow, lit as a whole for the sun of the moment: the close-up relief of lying snow (see ground.js).
export const snowpack = createSnowpack(THREE);
export const clock = { value: 0 };
// The last frame as it was drawn, and the view it was drawn from: what the ice mirrors (see ice.js, post.js).
export const mirror = { map: { value: null }, view: { value: new THREE.Matrix4() }, on: { value: 1 } };

/* Tiling noise, four kinds to a texel: broad lumps, fine lumps, ridges, grain. */
export function makeNoise(size = 256) {
  const grid = (cells, seed) => {
    const g = new Float32Array(cells * cells);
    let a = seed >>> 0;
    for (let i = 0; i < g.length; i++) {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      g[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return (x, y) => {
      const u = (x / size) * cells, v = (y / size) * cells;
      const i = Math.floor(u), j = Math.floor(v);
      let fu = u - i, fv = v - j;
      fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv);
      const at = (p, q) => g[((q + cells) % cells) * cells + ((p + cells) % cells)];
      return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
    };
  };
  const layers = (first, count, seed) => Array.from({ length: count }, (_, i) => [grid(first << i, seed + i * 77), 0.5 ** i]);
  const broad = layers(4, 5, 11), fine = layers(16, 4, 401), ridge = layers(6, 5, 977), grain = grid(size, 31);
  const data = new Uint8Array(size * size * 4);
  const sum = (set, x, y, fold) => {
    let v = 0, w = 0;
    for (const [f, k] of set) { const n = f(x, y); v += (fold ? 1 - Math.abs(n * 2 - 1) : n) * k; w += k; }
    return v / w;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4;
    data[o] = sum(broad, x, y) * 255;
    data[o + 1] = sum(fine, x, y) * 255;
    data[o + 2] = sum(ridge, x, y, true) * 255;
    data[o + 3] = grain(x, y) * 255;
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

// The weather is the page's from its first frame (see weather.js), so it is written into the shaders.
const GLOOM = weather.gloom.toFixed(3), THICK = weather.thick.toFixed(2), CLEAR = ((1 - weather.gloom) ** 2).toFixed(3);
const SKY = /* glsl */`
vec3 skyAt(vec3 dir, vec3 toSun) {
  float up = max(dir.y, 0.0);
  float near = max(dot(dir, toSun), 0.0);
  vec3 c = mix(vec3(0.52, 0.69, 0.92), vec3(0.075, 0.185, 0.45), 1.0 - exp(-up * 3.4));
  c += vec3(0.34, 0.30, 0.24) * exp(-up * 13.0) * (0.5 + 0.5 * near);
  // Under cloud the sky is one pale grey, a little brighter where the sun stands behind it.
  vec3 lid = vec3(0.60, 0.625, 0.665) * (0.82 + 0.26 * up + 0.22 * pow(near, 3.0));
  c = mix(c, lid, ${GLOOM});
  c += vec3(1.0, 0.80, 0.55) * (pow(near, 6.0) * 0.14 + pow(near, 48.0) * 0.34 + pow(near, 700.0) * 2.2) * ${CLEAR};
  return c * 1.12;
}`;

const HAZE = /* glsl */`
  vec3 hazeDir = normalize(vHaze);
  float hazeFar = length(vHaze);
  vec3 hazeThrough = exp(-hazeFar * mix(vec3(1.5e-5, 2.5e-5, 4.6e-5), vec3(3.0e-5), ${GLOOM}) * ${THICK});
  vec3 hazeLight = skyAt(normalize(vec3(hazeDir.x, max(hazeDir.y, 0.0) * 0.5 + 0.03, hazeDir.z)), uSun);
  gl_FragColor.rgb = gl_FragColor.rgb * hazeThrough + hazeLight * (1.0 - hazeThrough) * 0.82;
`;

/* Every lit material takes its air and its shadows from here. The sun throws
   two maps: one of the whole run, drawn once, and a sharp one of whatever
   stands near the sled. The ground is only in the first: in the second, low
   sun on gentle slopes would stripe it with its own shadow. */
export function prepareShaders() {
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vHaze;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vHaze = mvPosition.xyz * mat3(viewMatrix);\n#endif';
  C.fog_pars_fragment = `#ifdef USE_FOG\n varying vec3 vHaze;\n uniform vec3 uSun;\n${SKY}\n#endif`;
  C.fog_fragment = `#ifdef USE_FOG\n${HAZE}\n#endif`;
  const from = C.lights_fragment_begin.indexOf('DirectionalLight directionalLight;');
  const to = C.lights_fragment_begin.indexOf('#endif\n#if ( NUM_RECT_AREA_LIGHTS');
  C.lights_fragment_begin = `${C.lights_fragment_begin.slice(0, from)}
    getDirectionalLightInfo( directionalLights[ 0 ], directLight );
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
      if ( receiveShadow ) {
        vec2 edge = min( vDirectionalShadowCoord[ 0 ].xy, 1.0 - vDirectionalShadowCoord[ 0 ].xy );
        float close = smoothstep( 0.0, 0.1, min( edge.x, edge.y ) );
        float lit = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, 1.0, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
        if ( close > 0.0 ) lit = min( lit, mix( 1.0, getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, 1.0, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] ), close ) );
        directLight.color *= lit;
      }
    #endif
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  ${C.lights_fragment_begin.slice(to)}`;
}

/* Hook a material up to the shared sun and noise, then let it edit its own shader. */
export function dress(material, edit, key = '') {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSun = sun;
    shader.uniforms.uNoise = noiseMap;
    Object.assign(shader.uniforms, snowpack.uniforms);
    shader.uniforms.uClock = clock;
    shader.uniforms.uMirror = mirror.map;
    shader.uniforms.uMirrorView = mirror.view;
    shader.uniforms.uMirrorOn = mirror.on;
    edit?.(shader);
  };
  material.customProgramCacheKey = () => material.type + key;
  return material;
}

function skyMaterial(clouds) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: sun, uNoise: noiseMap, uClock: clock },
    vertexShader: `varying vec3 vDir;
      void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `varying vec3 vDir; uniform vec3 uSun; uniform sampler2D uNoise; uniform float uClock;
      ${SKY}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyAt(d, uSun);
        ${clouds ? `
        float near = max(dot(d, uSun), 0.0);
        if (d.y > 0.02) {
          // High cirrus, combed out by the wind, thinning to nothing overhead.
          vec2 p = d.xz / (d.y + 0.12) * 0.11;
          vec2 q = mat2(0.82, 0.57, -0.57, 0.82) * p + vec2(uClock * 0.0004, 0.0);
          float warp = texture2D(uNoise, q * 0.7).r;
          float wisp = texture2D(uNoise, vec2(q.x * 0.55, q.y * 2.6) + warp * 0.35).b;
          float veil = texture2D(uNoise, q * 0.45 + 0.31).r;
          float a = smoothstep(0.56, 0.93, wisp) * smoothstep(0.44, 0.64, veil) * smoothstep(0.02, 0.16, d.y);
          vec3 lit = vec3(1.02, 1.0, 0.98) * (0.95 + 1.5 * pow(near, 10.0));
          c = mix(c, lit, a * 0.72 * ${CLEAR});
        }
        c += vec3(1.0, 0.92, 0.78) * smoothstep(0.99993, 0.99997, near) * 90.0 * ${CLEAR};` : `
        // Snow lies all round, so the light from below is the light of snow.
        vec3 snow = vec3(0.86, 0.86, 0.88);
        c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.28);
        c = mix(c, snow, smoothstep(0.02, -0.10, d.y));`}
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

export function createSky(renderer, scene, direction) {
  sun.value.fromArray(direction).normalize();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), skyMaterial(true));
  dome.frustumCulled = false;
  dome.renderOrder = 5;       // after the ground, so hidden sky costs nothing
  scene.add(dome);

  const bare = new THREE.Scene();
  bare.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMaterial(false)));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(bare, 0, 0.1, 100).texture;
  scene.environmentIntensity = 0.92 * (1 + 0.75 * weather.gloom);
  pmrem.dispose();
  scene.fog = new THREE.Fog(0xffffff, 1, 2);   // switches the haze on; its numbers are unused

  const near = new THREE.DirectionalLight(SUN_COLOR, SUN_POWER * weather.sun);
  near.castShadow = true;
  near.shadow.mapSize.set(2048, 2048);
  Object.assign(near.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 260 });
  near.shadow.bias = -0.0007;
  near.shadow.normalBias = 0.12;
  near.shadow.radius = 1.7;
  const wide = new THREE.DirectionalLight(0xffffff, 0);
  wide.castShadow = true;
  wide.shadow.mapSize.set(4096, 4096);
  Object.assign(wide.shadow.camera, { left: -440, right: 440, top: 330, bottom: -330, near: 10, far: 1700 });
  wide.shadow.bias = -0.0012;
  wide.shadow.normalBias = 1.0;
  wide.shadow.radius = 1.6;
  wide.shadow.autoUpdate = false;
  wide.shadow.needsUpdate = true;
  wide.position.set(10, 60, -10).addScaledVector(sun.value, 850);
  wide.target.position.set(10, 60, -10);
  scene.add(near, near.target, wide, wide.target);

  /* Alpen's fair-weather cumulus, heaped over the ranges and lit from the sun's side. Alpen draws
     them inside its own horizon; here the ground is the real one for thirty kilometres round, so
     they stand out past its farthest ridge, and travel with whichever camera is looking. */
  const clouds = createClouds(THREE, { sunDir: sun.value, fray: noiseMap.value });
  clouds.mesh.scale.setScalar(18);
  clouds.mesh.onBeforeRender = (_renderer, _scene, camera) => { clouds.mesh.position.copy(camera.position); clouds.mesh.updateMatrixWorld(); };
  if (weather.gloom < 0.5) scene.add(clouds.mesh);     // under a closed sky there are no heaps to see
  const air = {
    key: { color: SUN_COLOR, intensity: 4.2 },
    hemi: { color: new THREE.Color(0.58, 0.72, 1.0), groundColor: new THREE.Color(0.86, 0.9, 0.98), intensity: 1.55 },
    haze: new THREE.Color(0.78, 0.9, 1.08), horizon: new THREE.Color(0.78, 0.9, 1.08), glow: SUN_COLOR.clone().multiplyScalar(4),
  };

  const right = new THREE.Vector3(), up = new THREE.Vector3(), at = new THREE.Vector3();
  return {
    near, wide,
    /* Keep the sharp shadows round the sled, in whole texels so they do not crawl. */
    follow(x, y, z) {
      if (clouds.mesh.parent) clouds.update(clock.value, 0.62, air);
      right.crossVectors(new THREE.Vector3(0, 1, 0), sun.value).normalize();
      up.crossVectors(sun.value, right);
      const texel = 76 / near.shadow.mapSize.x;
      at.set(x, y, z);
      const a = Math.round(at.dot(right) / texel) * texel, b = Math.round(at.dot(up) / texel) * texel, c = at.dot(sun.value);
      at.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(sun.value, c);
      near.target.position.copy(at);
      near.position.copy(at).addScaledVector(sun.value, 130);
    },
  };
}
