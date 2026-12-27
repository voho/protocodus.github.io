import * as THREE from 'three';
import { rippleTexture } from '../brook.js';
import { shoreline } from './shore.js';

// The water of a lake, from the point `x`, `z` on it out to its shores. The level
// is that of `lake` in the survey, and `reach` how far from there it is drawn. A
// sea is laid in larger cells.
export function layLake(c, { x: x0, z: z0, reach = 2400, cell = 40, shallow = 0x79c2ab, deep = 0x1f7f80 }) {
  const { ocean } = c.route.land, coast = shoreline(c);
  const { land } = c.route, level = land.lake, half = Math.ceil(reach / cell), size = 2 * half + 1;
  const height = new Float32Array(size * size), wet = new Uint8Array(size * size);
  const place = (i) => [x0 + ((i % size) - half) * cell, z0 + (Math.floor(i / size) - half) * cell];
  for (let i = 0; i < height.length; i++) height[i] = land.height(...place(i));
  // From one crossing of the grid to the next, as long as there is open water.
  // A valley beyond the dam lies lower still, and stays dry.
  const open = [half * size + half], beside = [1, -1, size, -size];
  wet[open[0]] = 1;
  while (open.length) {
    const i = open.pop();
    for (const step of beside) {
      const j = i + step, column = j % size;
      if (wet[j] || column < 2 || column > size - 3 || j < 2 * size || j > size * (size - 2)) continue;
      if (Math.abs(height[j] + 4 - land.lake) > 0.6) continue;
      wet[j] = 1;
      open.push(j);
    }
  }
  const positions = [], colors = [], indices = [], corner = new Map(), near = new THREE.Color(shallow), far = new THREE.Color(deep), tint = new THREE.Color();
  const vertex = (i) => {
    if (!corner.has(i)) {
      const [x, z] = place(i);
      corner.set(i, positions.length / 3);
      positions.push(x, level, z);
      // The shelf along the shore shines through.
      let shore = 0;
      for (const step of [1, -1, size, -size, 2, -2, 2 * size, -2 * size]) shore += wet[i + step] ? 0 : 0.17;
      tint.copy(far).lerp(near, Math.min(1, wet[i] ? shore : 1));
      colors.push(tint.r, tint.g, tint.b);
    }
    return corner.get(i);
  };
  for (let row = 2; row < size - 3; row++)
    for (let column = 2; column < size - 3; column++) {
      const a = row * size + column, b = a + 1, d = a + size, e = d + 1;
      // Keep the sea continuous under islands outside the photo survey.
      // Only a reservoir needs the flood-fill to stop at the dam.
      if (ocean || wet[a] || wet[b] || wet[d] || wet[e]) indices.push(vertex(a), vertex(d), vertex(b), vertex(b), vertex(d), vertex(e));
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(positions.filter((_, i) => i % 3 !== 1), 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, normalMap: c.ownTexture(rippleTexture()), roughness: 0.16 });
  if (ocean) material.defines = { ...material.defines, OCEAN_SWELL: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.shoreMap = { value: coast.map };
    shader.uniforms.shoreBounds = { value: coast.transform };
    shader.uniforms.uShelf = { value: near };
    shader.uniforms.uWaterTime = c.windTime;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n#define STAGE_WATER\nuniform float uWaterTime; uniform sampler2D shoreMap; uniform vec4 shoreBounds; uniform vec3 uShelf;')
      .replace(
        '#include <normal_fragment_maps>',
        `
        // Keep the wind aligned across scales, but offset the shorter
        // ripples from the advancing swell. The alpha is crest height.
        vec2 p = vNormalMapUv;
        float metres = length(vViewPosition);
        vec2 along = mat2(.85,.527,-.527,.85) * p;
        vec4 swell = texture2D(normalMap, along * vec2(.023,.011) - vec2(.026,.004) * uWaterTime);
        vec3 chop = texture2D(normalMap, p.yx * .151 - vec2(uWaterTime * .037, uWaterTime * .041)).xyz * 2. - 1.;
        float gust = texture2D(normalMap, p * .0023 + uWaterTime * .0009).a;
        vec4 rollers = texture2D(normalMap, along * vec2(.0067,.0018) - vec2(.016,.0006) * uWaterTime + gust * .044);
        float calm = 1. / (1. + metres * .0026);
        vec2 waves = ((swell.xy * 2. - 1.) * .117 + chop.xy * .115 + (rollers.xy - .5) * .17)
          * (.26 + 1.03 * gust) * calm;
        normal = normalize((viewMatrix * vec4(waves.x, 1., waves.y, 0.)).xyz);
        vec2 at = (p - shoreBounds.xy) * shoreBounds.zw;
        float shore = texture2D(shoreMap, at).r * 127.5;
        float shelf = 1. - smoothstep(13., 107., shore + (gust - .5) * 55.);
        float flurry = smoothstep(.49, .85, rollers.a + .4 * (gust - .5));
        diffuseColor.rgb *= .66 + .33 * gust + .24 * rollers.a + .08 * flurry;
        diffuseColor.rgb = mix(diffuseColor.rgb, uShelf * (.83 + .48 * gust), .48 * shelf);
        roughnessFactor += .067 * flurry;
        #ifdef OCEAN_SWELL
          // Shallow waves refract around the coves. Vary their phase
          // along the beach and break the crest into short foamy runs.
          float froth = texture2D(normalMap, p*.047 + vec2(.013,.027)*uWaterTime + rollers.xy*.105).a;
          float waterline = shore + (rollers.a - .5) * 7. + (swell.a - .58) * 5.;
          float breaker = .5 + .5 * sin(waterline * .43 + uWaterTime * 1.3 + 6. * gust);
          float breaks = smoothstep(.39, .87, .55 * breaker + .45 * froth);
          float surf = (1. - smoothstep(1., 12., waterline)) * (.18 + .62 * froth)
            + breaks * (1. - smoothstep(5., 36., waterline)) * .48;
          float caps = smoothstep(.692, .84, .58 * swell.a + .24 * rollers.a + .18 * gust);
          float foam = min(.89, surf + .18 * caps) * (1. - smoothstep(850., 1640., metres));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.75,.85,.82), foam);
          roughnessFactor += .46 * foam;
        #endif`,
      );
  };
  material.customProgramCacheKey = () => ocean ? 'region-sea-v2' : 'region-lake-v2';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Lake';
  mesh.receiveShadow = true;
  // It is as flat as a road and casts no shadow.
  mesh.userData.road = true;
  mesh.userData.range = reach * 2;
  c.root.add(mesh);
}
