/* The Staz forest: Swiss stone pine, larch and spruce, standing where the map
   has them. The trees are Alpen's own (fun/alpen/assets/models/MODELS.md). */
import * as THREE from 'three';
import { dress } from './light.js';
import { HILL } from './model.js';

const KINDS = [   // node, height range, share of the forest
  ['tree_swissHighPine', 15, 22, 0.13], ['tree_swissHighPine_2', 14, 21, 0.11],
  ['tree_stormHighPine', 10, 15, 0.07], ['tree_monarchCathedralPine_2', 15, 22, 0.09],
  ['tree_highAlpineLarch', 17, 24, 0.14], ['tree_highAlpineLarch_2', 15, 22, 0.13],
  ['tree_toweringAlpineSpruce', 17, 25, 0.10], ['tree_nobleHighSpruce_2', 16, 24, 0.10],
  ['tree_weepingHighSpruce', 17, 25, 0.13],
];
const NEAR = 62, FADE = 18, PER_KIND = 110;
const PATCH = 220;

const hash = 'fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453)';

function treeGeometry(node, prims = node.prims) {
  const parts = { position: [], normal: [], uv: [], color: [] }, index = [];
  for (const { attributes: a, index: order } of prims) {
    const base = parts.position.length / 3;
    for (let i = 0; i < a._AO.length; i++) {
      parts.position.push(a.POSITION[i * 3], a.POSITION[i * 3 + 1], a.POSITION[i * 3 + 2]);
      parts.normal.push(a.NORMAL[i * 3], a.NORMAL[i * 3 + 1], a.NORMAL[i * 3 + 2]);
      parts.uv.push(a.TEXCOORD_0[i * 2], 1 - a.TEXCOORD_0[i * 2 + 1]);
      const ao = 0.35 + 0.65 * a._AO[i];
      parts.color.push(ao, ao, ao);
    }
    for (const i of order) index.push(i + base);
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list] of Object.entries(parts)) g.setAttribute(name, new THREE.Float32BufferAttribute(list, name === 'uv' ? 2 : 3));
  g.setIndex(index);
  return g;
}

/* Three photographs of the tree, standing through each other. */
function cardGeometry() {
  const position = [], normal = [], uv = [], index = [];
  for (let r = 0; r < 3; r++) {
    const a = (r * Math.PI) / 3, base = r * 4;
    for (const [side, top] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
      position.push(Math.cos(a) * side, top, -Math.sin(a) * side);
      normal.push(Math.sin(a) * 0.45, 0.6, Math.cos(a) * 0.45);
      uv.push((side + 1) / 2, (2 - r + top * 0.996 + 0.002) / 3);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/* Needles let the sun through: a crown against the light has a bright edge. */
function foliage(material, key, near) {
  return dress(material, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${near ? '' : 'attribute vec4 aCard;'} varying float vFar;`)
      .replace('#include <begin_vertex>', near ? '#include <begin_vertex>' : `
        vec3 transformed = vec3(position.x * aCard.y, mix(aCard.z, aCard.w, position.y), position.z * aCard.y);`)
      .replace('#include <uv_vertex>', near ? '#include <uv_vertex>' : '#include <uv_vertex>\nvMapUv = vec2((aCard.x + 0.01 + uv.x * 0.98) * 170.0 / 4096.0, uv.y);')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vFar = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, cameraPosition);
        ${near ? '' : `if (vFar < ${NEAR.toFixed(1)}) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFar; uniform vec3 uSun;')
      .replace('#include <fog_pars_fragment>', THREE.ShaderChunk.fog_pars_fragment.replace('uniform vec3 uSun;', ''))
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float swap = smoothstep(${NEAR.toFixed(1)}, ${(NEAR + FADE).toFixed(1)}, vFar);
        if (${near ? 'swap > ' : 'swap <= '}${hash}) discard;`)
      .replace('#include <opaque_fragment>', `
        vec3 sunView = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
        float behind = pow(max(dot(-geometryViewDir, sunView), 0.0), 5.0);
        outgoingLight += diffuseColor.rgb * uSunLight * vec3(1.0, 0.95, 0.78) * behind * 0.9 * (1.0 - uVenue.w);
        #include <opaque_fragment>`);
  }, key);
}

export function buildForest(list, nodes, sprigs, photos) {
  const group = new THREE.Group();
  for (const map of [sprigs, photos]) { map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; }
  const whole = foliage(new THREE.MeshStandardMaterial({ map: sprigs, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9 }), 'tree', true);
  const card = foliage(new THREE.MeshStandardMaterial({ map: photos, alphaTest: 0.38, side: THREE.DoubleSide, roughness: 1 }), 'card', false);

  const kinds = KINDS.map(([name]) => nodes[name]);
  const limits = []; let sum = 0;
  for (const kind of KINDS) limits.push(sum += kind[3]);
  const count = list.length / 4;
  const trees = [];
  const patches = new Map();
  for (let i = 0; i < count; i++) {
    const x = list[i * 4] / 10, y = list[i * 4 + 1] / 10, z = list[i * 4 + 2] / 10;
    const pick = ((list[i * 4 + 3] >> 8) / 127) * sum, size = (list[i * 4 + 3] & 255) / 200;
    const kind = Math.max(0, limits.findIndex((l) => pick <= l));
    const node = kinds[kind], [, short, tall] = KINDS[kind];
    const scale = ((short + (tall - short) * (((i * 7919) % 101) / 101)) * size) / node.extras.height;
    const tree = { x, y: y - 0.25, z, kind, scale, turn: (i * 2.399) % (Math.PI * 2) };
    // Only trees a camera can come near get a whole model; the huge hill runs out twice as far.
    if (x > -620 && x < Math.max(620, HILL.end + 200) && Math.abs(z) < 620) trees.push(tree);
    const key = `${Math.floor(x / PATCH)},${Math.floor(z / PATCH)}`;
    if (!patches.has(key)) patches.set(key, []);
    patches.get(key).push(tree);
  }

  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3();
  const pose = (t) => matrix.compose(at.set(t.x, t.y, t.z), turn.setFromAxisAngle(up, t.turn), size.setScalar(t.scale));
  const cards = [];
  // The cards throw the forest's standing shadows; the shadow pass needs the same stretch the cards get.
  const shade = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: photos, alphaTest: 0.38, side: THREE.DoubleSide });
  shade.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aCard;')
      .replace('#include <begin_vertex>', 'vec3 transformed = vec3(position.x * aCard.y, mix(aCard.z, aCard.w, position.y), position.z * aCard.y);')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2((aCard.x + 0.01 + uv.x * 0.98) * 170.0 / 4096.0, uv.y);');
  };
  for (const patch of patches.values()) {
    const g = cardGeometry();
    const frame = new Float32Array(patch.length * 4);
    const mesh = new THREE.InstancedMesh(g, card, patch.length);
    patch.forEach((t, i) => { frame.set(kinds[t.kind].extras.impostor, i * 4); mesh.setMatrixAt(i, pose(t)); });
    g.setAttribute('aCard', new THREE.InstancedBufferAttribute(frame, 4));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 9, 0), 14);
    mesh.computeBoundingSphere();
    mesh.customDepthMaterial = shade;
    group.add(mesh);
    cards.push(mesh);
  }

  const pools = kinds.map((node) => {
    const mesh = new THREE.InstancedMesh(treeGeometry(node), whole, PER_KIND);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  });
  const seen = new THREE.Vector3(Infinity, 0, 0);
  return {
    group, cards,
    /* For a slow machine: no whole tree throws a shadow. */
    thin() { for (const pool of pools) pool.castShadow = false; },
    /* Bring out the whole trees round a point; the cards stand aside for them in the shader. */
    update(eye) {
      if (seen.distanceToSquared(eye) < 36) return;
      seen.copy(eye);
      const reach = (NEAR + FADE + 8) ** 2, used = pools.map(() => 0);
      for (const t of trees) {
        const dx = t.x - eye.x, dz = t.z - eye.z;
        if (dx * dx + dz * dz > reach || used[t.kind] >= PER_KIND) continue;
        pools[t.kind].setMatrixAt(used[t.kind]++, pose(t));
      }
      pools.forEach((pool, i) => { pool.count = used[i]; pool.instanceMatrix.needsUpdate = true; });
    },
  };
}
