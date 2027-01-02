/* One winter afternoon: the sky, the air, the sun and how things shade.
   (Eiskanal's, with the standing shadows centred where the caller says.) */
import * as THREE from 'three';
import { createClouds } from '../../alpen/js/clouds.js';

export const sun = { value: new THREE.Vector3(0, 1, 0) };

/* The hours and weathers a jump can be made in. sun: where the light comes
   from (at night, the lamps on the masts); light and power: its colour and
   strength; top, low, glow, halo, cloud: the sky overhead, at the horizon,
   the band along it, round the sun, and the cirrus; ground: the light that
   comes back up off the snow; haze: how thick the air is; flakes: how hard
   it snows; gusts: how restless the wind is; track: how much the inrun holds
   the skis back (fresh snow in the tracks is slow); indoors: how brightly
   lit windows show against the hour; clouds: how dark the shadows of the
   clouds are as they cross the ground; heaps: how much of the sky Alpen's
   cumulus takes, out over the ranges. */
export const SKIES = {
  day: { sun: [-0.40, 0.66, 0.64], light: [1.0, 0.905, 0.77], power: 5.2, top: [0.075, 0.185, 0.45], low: [0.52, 0.69, 0.92], glow: [0.34, 0.30, 0.24], halo: [1.0, 0.80, 0.55], cloud: [1.02, 1.0, 0.98],
    ground: [0.86, 0.86, 0.88], haze: 1, stars: 0, flood: 0, env: 0.92, exposure: 1.12, flakes: 0, gusts: 1, track: 0.028, indoors: 0.03, clouds: 0.5, heaps: 0.6 },
  evening: { sun: [0.50, 0.30, 0.80], light: [1.0, 0.55, 0.27], power: 5.6, top: [0.085, 0.13, 0.36], low: [0.95, 0.60, 0.40], glow: [0.60, 0.26, 0.10], halo: [1.0, 0.52, 0.22], cloud: [1.5, 0.80, 0.55],
    ground: [0.50, 0.46, 0.52], haze: 1.5, stars: 0, flood: 0, env: 0.85, exposure: 1.3, flakes: 0, gusts: 0.8, track: 0.028, indoors: 1.4, clouds: 0.35, heaps: 0.75 },
  snow: { sun: [-0.40, 0.66, 0.64], light: [0.86, 0.92, 1.0], power: 0.55, top: [0.42, 0.45, 0.50], low: [0.62, 0.65, 0.70], glow: [0, 0, 0], halo: [0, 0, 0], cloud: [0.62, 0.65, 0.70],
    ground: [0.66, 0.68, 0.72], haze: 26, stars: 0, flood: 0, env: 1.45, exposure: 1.18, flakes: 1, gusts: 1.5, track: 0.034, indoors: 0.9, clouds: 0, heaps: 0 },
  night: { sun: [-0.22, 0.86, 0.45], light: [1.0, 0.95, 0.86], power: 4.4, top: [0.003, 0.006, 0.016], low: [0.012, 0.020, 0.045], glow: [0.006, 0.008, 0.016], halo: [0, 0, 0], cloud: [0.03, 0.04, 0.07],
    ground: [0.016, 0.02, 0.034], haze: 2.2, stars: 1, flood: 1, env: 1.0, exposure: 1.3, flakes: 0.3, gusts: 1, track: 0.028, indoors: 2.6, clouds: 0, heaps: 0.35 },
};
const vec = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
/* What every shader is told about the hour: see SKIES. uAir is haze, stars,
   how brightly things in the air are lit, and how dark the clouds' shadows are; uVenue is the ground the lamps
   reach (from x, to x, half its width) and whether they are on. */
export const air = {
  uSun: sun, uSkyTop: vec(), uSkyLow: vec(), uSkyGlow: vec(), uSunGlow: vec(), uCloud: vec(), uGround: vec(), uSunLight: vec(),
  uAir: { value: new THREE.Vector4(1, 0, 1, 0) }, uVenue: { value: new THREE.Vector4(-200, 700, 60, 0) },
};
export const noiseMap = { value: null };
export const clock = { value: 0 };
export const cheer = { value: 0 };   // how loud the stands are, 0 to 1: the cameras in them flash with it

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

const SKY = /* glsl */`
uniform vec3 uSkyTop, uSkyLow, uSkyGlow, uSunGlow, uCloud, uGround, uSunLight;
uniform vec4 uAir, uVenue;
uniform sampler2D uCloudMap;   // the shared noise, under a name no material has taken
uniform float uCloudTime;
vec3 skyAt(vec3 dir, vec3 toSun) {
  float up = max(dir.y, 0.0);
  float near = max(dot(dir, toSun), 0.0);
  vec3 c = mix(uSkyLow, uSkyTop, 1.0 - exp(-up * 3.4));
  c += uSkyGlow * exp(-up * 13.0) * (0.5 + 0.5 * near);
  c += uSunGlow * (pow(near, 6.0) * 0.14 + pow(near, 48.0) * 0.34 + pow(near, 700.0) * 2.2);
  return c * 1.12;
}`;

const HAZE = /* glsl */`
  vec3 hazeDir = normalize(vHaze);
  float hazeFar = length(vHaze);
  vec3 hazeThrough = exp(-hazeFar * uAir.x * mix(vec3(1.5e-5, 2.5e-5, 4.6e-5), vec3(3.2e-5), smoothstep(4.0, 20.0, uAir.x)));
  vec3 hazeLight = skyAt(normalize(vec3(hazeDir.x, max(hazeDir.y, 0.0) * 0.5 + 0.03, hazeDir.z)), uSun);
  gl_FragColor.rgb = gl_FragColor.rgb * hazeThrough + hazeLight * (1.0 - hazeThrough) * 0.82;
  // Cold air lies in the valley floor, and the village stands in it.
  float mist = (1.0 - exp(-hazeFar * 0.00035)) * smoothstep(-470.0, -700.0, cameraPosition.y + vHaze.y);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeLight * 0.62 + vec3(0.05, 0.07, 0.10), mist * 0.55);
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
    #ifdef USE_FOG
      // Clouds cross the sun, and their shadows cross the mountains, the forest and the hill.
      if ( uAir.w > 0.0 ) {
        vec2 under = ( cameraPosition + vHaze ).xz * 0.00042 + uCloudTime * vec2( 0.0036, 0.0014 );
        float cover = texture2D( uCloudMap, under ).r * 0.65 + texture2D( uCloudMap, under * 2.9 ).r * 0.35;
        directLight.color *= 1.0 - uAir.w * smoothstep( 0.50, 0.66, cover );
      }
      // At night the light is the lamps', and it falls on the hill and the stands and little else.
      if ( uVenue.w > 0.0 ) {
        vec3 lampAt = cameraPosition + vHaze;
        directLight.color *= mix( 1.0, smoothstep( uVenue.z + 70.0, uVenue.z, abs( lampAt.z ) ) * smoothstep( uVenue.x - 40.0, uVenue.x, lampAt.x ) * smoothstep( uVenue.y + 90.0, uVenue.y, lampAt.x ), uVenue.w );
      }
    #endif
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  ${C.lights_fragment_begin.slice(to)}`;
}

/* Hook a material up to the shared sun and noise, then let it edit its own shader. */
export function dress(material, edit, key = '') {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air);
    shader.uniforms.uNoise = shader.uniforms.uCloudMap = noiseMap;
    shader.uniforms.uCloudTime = clock;
    shader.uniforms.uClock = clock;
    shader.uniforms.uCheer = cheer;
    edit?.(shader);
  };
  material.customProgramCacheKey = () => material.type + key;
  return material;
}

function skyMaterial(clouds) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { ...air, uNoise: noiseMap, uClock: clock, uCloudMap: noiseMap, uCloudTime: clock },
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
          vec3 lit = uCloud * (0.95 + 1.5 * pow(near, 10.0));
          c = mix(c, lit, a * 0.72);
        }
        c += uSunGlow * vec3(1.0, 1.15, 1.42) * smoothstep(0.99993, 0.99997, near) * 90.0;
        if (uAir.y > 0.0) {
          vec3 g = d * 190.0, cell = floor(g);
          float h = fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))) * 43758.5453);
          c += vec3(0.8, 0.88, 1.0) * smoothstep(0.9965, 1.0, h) * smoothstep(0.45, 0.1, length(fract(g) - 0.5)) * smoothstep(0.0, 0.2, d.y) * uAir.y * (1.2 + 6.0 * fract(h * 917.0));
          // A gibbous moon ahead of the hill: a lit ball, so its dark limb is round.
          vec3 moon = normalize(vec3(0.92, 0.25, -0.33)), mx = normalize(cross(vec3(0.0, 1.0, 0.0), moon)), my = cross(moon, mx);
          vec2 m = vec2(dot(d, mx), dot(d, my)) / 0.021;
          float r2 = dot(m, m);
          c += vec3(0.10, 0.13, 0.2) * exp(-r2 * 0.05) * uAir.y * step(0.0, dot(d, moon));
          if (r2 < 1.0 && dot(d, moon) > 0.0) {
            vec3 n = vec3(m, sqrt(1.0 - r2));
            float seas = texture2D(uNoise, m * 0.11 + 0.4).r;
            c = vec3(0.9, 0.93, 1.0) * (0.02 + 2.6 * smoothstep(-0.05, 0.25, dot(n, normalize(vec3(-0.55, 0.35, 0.75)))) * (0.62 + 0.38 * smoothstep(0.35, 0.6, seas))) * smoothstep(1.0, 0.86, r2) + c * smoothstep(0.86, 1.0, r2);
          }
        }` : `
        // Snow lies all round, so the light from below is the light of snow.
        c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.28);
        c = mix(c, uGround, smoothstep(0.02, -0.10, d.y));`}
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

export function createSky(renderer, scene, middle = [10, 60, -10]) {
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), skyMaterial(true));
  dome.frustumCulled = false;
  dome.renderOrder = 5;       // after the ground, so hidden sky costs nothing
  scene.add(dome);

  const bare = new THREE.Scene();
  bare.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMaterial(false)));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.fog = new THREE.Fog(0xffffff, 1, 2);   // switches the haze on; its numbers are unused

  const near = new THREE.DirectionalLight(0xffffff, 1);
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
  scene.add(near, near.target, wide, wide.target);

  // Alpen's fair-weather cloud, standing beyond the furthest peaks.
  const heaps = createClouds(THREE, { sunDir: sun.value, fray: noiseMap.value });
  heaps.mesh.material.uniforms.uTime = clock;
  heaps.mesh.scale.setScalar(9.5);
  scene.add(heaps.mesh);
  const tone = (rgb, k = 1) => new THREE.Color().fromArray(rgb).multiplyScalar(k);

  let env = null;   // the render target: disposing its texture alone would leave the target behind
  const right = new THREE.Vector3(), up = new THREE.Vector3(), at = new THREE.Vector3();
  return {
    near, wide,
    /* Change the hour: the light, the sky and what the snow gives back of it. The
       standing shadows have to be drawn again after this (see settle in main.js). */
    set(name) {
      const k = SKIES[name];
      sun.value.fromArray(k.sun).normalize();
      for (const [uniform, key] of [['uSkyTop', 'top'], ['uSkyLow', 'low'], ['uSkyGlow', 'glow'], ['uSunGlow', 'halo'], ['uCloud', 'cloud'], ['uGround', 'ground']]) air[uniform].value.fromArray(k[key]);
      air.uSunLight.value.fromArray(k.light).multiplyScalar(k.power / 5.2);
      air.uAir.value.set(k.haze, k.stars, k.flood ? 0.8 : k.flakes ? 0.62 : 1, k.clouds);
      air.uVenue.value.w = k.flood;
      near.color.fromArray(k.light);
      near.intensity = k.power;
      env?.dispose();
      env = pmrem.fromScene(bare, 0, 0.1, 100);
      scene.environment = env.texture;
      scene.environmentIntensity = k.env;
      // Lamps do not reach the clouds: at night they have only the sky's own light.
      heaps.update(clock.value, k.heaps, {
        key: { color: tone(k.light), intensity: k.flood ? 0 : k.power * 0.6 }, hemi: { color: tone(k.top, 1.6).add(tone(k.low, 0.8)), groundColor: tone(k.ground, 0.8), intensity: 1 },
        haze: tone(k.low), horizon: tone(k.low).add(tone(k.glow, 0.5)), glow: tone(k.halo),
      });
      return k;
    },
    /* Where the standing shadows are centred, and how far round. */
    stand(at, k) {
      Object.assign(wide.shadow.camera, { left: -440 * k, right: 440 * k, top: 330 * k, bottom: -330 * k, far: 1700 * k });
      wide.shadow.camera.updateProjectionMatrix();
      wide.position.fromArray(at).addScaledVector(sun.value, 850 * k);
      wide.target.position.fromArray(at);
    },
    /* Keep the sharp shadows round the sled, in whole texels so they do not crawl. */
    follow(x, y, z) {
      right.crossVectors(new THREE.Vector3(0, 1, 0), sun.value).normalize();
      up.crossVectors(sun.value, right);
      const texel = 76 / near.shadow.mapSize.x;
      at.set(x, y, z);
      heaps.mesh.position.copy(at);
      const a = Math.round(at.dot(right) / texel) * texel, b = Math.round(at.dot(up) / texel) * texel, c = at.dot(sun.value);
      at.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(sun.value, c);
      near.target.position.copy(at);
      near.position.copy(at).addScaledVector(sun.value, 130);
    },
  };
}
