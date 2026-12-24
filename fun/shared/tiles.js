/* One draw call for the board's tiles. Their colours, light and shallow
   relief vary independently without one physical material per cell. */
import * as THREE from 'three';

/* A tile is a soft cushion: its top curves away towards the edges, more and
   more, so the lights of the scene shade it like the clay around it. */
const CUSHION = `
vec2 tileOut = abs(vTileSurface) / 0.46;
float tileRim = pow(pow(tileOut.x, 4.0) + pow(tileOut.y, 4.0), 0.25);
float glassTop = smoothstep(0.55, 0.95, vTileTop);
float tileBend = glassTop * smoothstep(0.3, 1.05, tileRim);
vec2 tileAway = sign(vTileSurface) * tileOut * tileOut * tileOut / max(0.001, tileRim * tileRim * tileRim);
normal = normalize(normal + mat3(viewMatrix) * vec3(tileAway.x, 0.0, tileAway.y) * tileBend * 0.55);
`;
/* Light on the tile tops: the side turned from the key light is a little
   deeper, a soft gleam sits on the shoulder nearest to it, and a narrow band
   of light crosses the whole board about every half minute. It is faint, so
   clues keep their contrast and the board underneath stays neutral. */
const GLASS = `
float towardLight = clamp(0.5 + (vTileSurface.y - vTileSurface.x) * 0.75, 0.0, 1.0);
float sweep = sin(dot(vTileWorld, vec2(0.42, 0.28)) - uSheenTime * 0.22);
float sheen = pow(max(0.0, sweep), 16.0);
diffuseColor.rgb *= mix(1.0, 0.88 + 0.2 * towardLight, glassTop);
// The gleam is a bow along the rounded corner.
vec2 shoulder = vTileSurface - vec2(-0.12, 0.12);
float bow = 1.0 - smoothstep(0.0, 0.045, abs(length(shoulder) - 0.215));
bow *= smoothstep(0.8, 1.0, dot(normalize(shoulder + 0.0001), vec2(-0.7071, 0.7071)));
totalEmissiveRadiance += glassTop * (bow * (0.05 + 0.4 * diffuseColor.rgb) + sheen * 0.025 * vec3(0.92, 0.97, 1.0));
`;

export function createTileBatch(stage, sourceGeometry, count, { finish = 'satin', ...options }) {
  // The slab cache belongs to every board; instance attributes belong only
  // to this board and must never be attached to the cached geometry.
  const geometry = sourceGeometry.clone();
  const emission = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  emission.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('tileEmission', emission);
  const material = stage.material({ ...options, color: '#ffffff', emissive: '#000000' });
  // Scenery time for the glass sheen; held still under reduced motion.
  const sheenTime = { value: 0 };
  const stopSheen = stage.onFrame((dt, time) => { sheenTime.value = stage.reduced ? 0 : time; });
  const compile = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.uSheenTime = sheenTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 tileEmission;\nvarying vec3 vTileEmission;\nvarying vec2 vTileSurface;\nvarying vec2 vTileWorld;\nvarying float vTileTop;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTileEmission = tileEmission;\nvTileSurface = position.xz;\nvTileWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;\nvTileTop = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSheenTime;\nvarying vec3 vTileEmission;\nvarying vec2 vTileSurface;\nvarying vec2 vTileWorld;\nvarying float vTileTop;')
      // A restrained satin finish gives the tile tops relief without a
      // texture fetch, animated shader or another rendering pass.
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (finish === 'inset'
        ? 'float keyEdge = smoothstep(0.31, 0.435, max(abs(vTileSurface.x), abs(vTileSurface.y)));\ndiffuseColor.rgb *= 1.035 - keyEdge * 0.12;'
        : 'diffuseColor.rgb *= 0.985 + 0.025 * clamp(vTileSurface.x - vTileSurface.y, -1.0, 1.0);'))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + CUSHION)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vTileEmission;\n' + GLASS);
  };
  material.customProgramCacheKey = () => `puzzle-instanced-tiles-v6-${finish}`;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'tiles';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const tiles = Array.from({ length: count }, () => {
    // A tiny transform holder also carries any clue label. No tile has a
    // separate GPU material or draw call.
    const tile = new THREE.Object3D();
    tile.material = { color: new THREE.Color(), emissive: new THREE.Color(), emissiveIntensity: 0 };
    return tile;
  });
  const previous = new Float64Array(count * 9).fill(NaN);
  const matrix = new THREE.Matrix4();
  let first = true;
  function flush() {
    let moved = false, coloured = false, lit = false;
    for (let i = 0; i < count; i++) {
      const tile = tiles[i], p = tile.position, m = tile.material, offset = i * 9;
      if (p.x !== previous[offset] || p.y !== previous[offset + 1] || p.z !== previous[offset + 2]) {
        matrix.makeTranslation(p.x, p.y, p.z);
        mesh.setMatrixAt(i, matrix);
        previous[offset] = p.x; previous[offset + 1] = p.y; previous[offset + 2] = p.z;
        moved = true;
      }
      if (m.color.r !== previous[offset + 3] || m.color.g !== previous[offset + 4] || m.color.b !== previous[offset + 5]) {
        mesh.setColorAt(i, m.color);
        previous[offset + 3] = m.color.r; previous[offset + 4] = m.color.g; previous[offset + 5] = m.color.b;
        coloured = true;
      }
      const r = m.emissive.r * m.emissiveIntensity, g = m.emissive.g * m.emissiveIntensity, b = m.emissive.b * m.emissiveIntensity;
      if (r !== previous[offset + 6] || g !== previous[offset + 7] || b !== previous[offset + 8]) {
        emission.setXYZ(i, r, g, b);
        previous[offset + 6] = r; previous[offset + 7] = g; previous[offset + 8] = b;
        lit = true;
      }
    }
    if (moved) { mesh.instanceMatrix.needsUpdate = true; stage.invalidateShadows?.(); }
    if (coloured) mesh.instanceColor.needsUpdate = true;
    if (lit) emission.needsUpdate = true;
    if (first) { mesh.instanceColor.setUsage(THREE.DynamicDrawUsage); first = false; }
  }
  return { mesh, tiles, flush, dispose() { stopSheen(); mesh.dispose(); geometry.dispose(); material.dispose(); } };
}
