import * as THREE from 'three';
import { rippleTexture } from '../brook.js';

// The water of a lake, from the point `x`, `z` on it out to its shores. The level
// is that of `lake` in the survey, and `reach` how far from there it is drawn. A
// sea is laid in larger cells.
export function layLake(c, { x: x0, z: z0, reach = 2400, cell = 40, shallow = 0x79c2ab, deep = 0x1f7f80 }) {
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
      if (wet[a] || wet[b] || wet[d] || wet[e]) indices.push(vertex(a), vertex(d), vertex(b), vertex(b), vertex(d), vertex(e));
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(positions.filter((_, i) => i % 3 !== 1), 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, normalMap: c.ownTexture(rippleTexture()), roughness: 0.16 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = c.windTime;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n#define STAGE_WATER\nuniform float uWaterTime;')
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 swell = texture2D(normalMap, vNormalMapUv * .031 + vec2(uWaterTime * .011, uWaterTime * .007)).xyz * 2. - 1.;
        vec3 chop = texture2D(normalMap, vNormalMapUv.yx * .17 - vec2(uWaterTime * .034, uWaterTime * .021)).xyz * 2. - 1.;
        // Gusts roughen the lake in broad lanes and leave it calm between them.
        float gust = texture2D(normalMap, vNormalMapUv * .0023 + uWaterTime * .0009).a;
        float calm = 1. / (1. + length(vViewPosition) * .004);
        vec2 waves = (swell.xy * .10 + chop.xy * .13) * (.35 + .9 * gust) * calm;
        normal = normalize((viewMatrix * vec4(waves.x, 1., waves.y, 0.)).xyz);
        diffuseColor.rgb *= .86 + .28 * gust;`,
      );
  };
  material.customProgramCacheKey = () => 'region-lake-v1';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Lake';
  mesh.receiveShadow = true;
  // It is as flat as a road and casts no shadow.
  mesh.userData.road = true;
  mesh.userData.range = reach * 2;
  c.root.add(mesh);
}
