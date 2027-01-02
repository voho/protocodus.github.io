/* What stands round the hill besides the hill: television cameras and
   loudspeakers (Alpenslide's venue), snow guns along the landing hill and a
   mountain hut by the outrun (Alpen's). The models are the other games' own
   files; only where they stand is decided here. */
import * as THREE from 'three';
import { HILL, hillY, hillHalf, xAtMark } from './model.js';
import { natural } from './terrain.js';
import { dress } from './light.js';
import { builder } from './kit.js';

/* The paint each part of Alpen's models wears, as their materials have it (linear). */
const PAINT = {
  beam: [0.07, 0.03, 0.02], board: [0.24, 0.12, 0.05], door: [0.1, 0.04, 0.02], drift: [0.8, 0.86, 0.96], endgrain: [0.11, 0.06, 0.03], frame: [0.05, 0.02, 0.01],
  ice: [0.72, 0.83, 0.88], ink: [0.03, 0.01, 0.01], iron: [0.02, 0.02, 0.02], log: [0.15, 0.07, 0.03], masonry: [0.19, 0.18, 0.16], quoin: [0.27, 0.25, 0.22],
  shutter: [0.04, 0.1, 0.09], sign: [1, 0.41, 0], ski: [0.39, 0.07, 0.03], slate: [0.11, 0.12, 0.13], snow: [0.9, 0.94, 1], soot: [0, 0, 0], timber: [0.19, 0.09, 0.04], woodpile: [0.32, 0.16, 0.06],
  concrete: [0.33, 0.33, 0.3], liftSteel: [0.18, 0.22, 0.25], gunAccent: [0.01, 0.1, 0.48], gunNozzleTip: [0.54, 0.6, 0.63], gunTrim: [0.02, 0.03, 0.04], gunHousing: [0.77, 0.4, 0],
  gunInterior: [0.01, 0.01, 0.01], gunHub: [0.25, 0.3, 0.33], gunGrille: [0.05, 0.06, 0.07], gunNozzle: [0.02, 0.12, 0.55], hose: [0.01, 0.01, 0.02], gunCabinet: [0.03, 0.1, 0.15],
  gunScreen: [0, 0.01, 0.02], gunLamp: [1, 0.25, 0.01], gunLid: [0.07, 0.1, 0.08], cable: [0.01, 0.01, 0.01],
};
const WINDOWS = ['glass', 'curtain', 'interior'];   // what shows the light inside

/* One geometry from a node's parts, painted by part or by the colours it carries. */
function shape(node, keep = () => true) {
  const position = [], normal = [], color = [], index = [];
  for (const { role, attributes: a, index: order } of node.prims) {
    if (!keep(role)) continue;
    const base = position.length / 3, paint = PAINT[role] || [0.3, 0.3, 0.3], n = a.POSITION.length / 3;
    for (let i = 0; i < n; i++) {
      position.push(a.POSITION[i * 3], a.POSITION[i * 3 + 1], a.POSITION[i * 3 + 2]);
      normal.push(a.NORMAL[i * 3], a.NORMAL[i * 3 + 1], a.NORMAL[i * 3 + 2]);
      const shade = a._AO ? 0.45 + 0.55 * a._AO[i] : a._SHADE ? 0.45 + 0.55 * a._SHADE[i] : 1;
      if (a._COLOR) color.push(a._COLOR[i * 3] * shade, a._COLOR[i * 3 + 1] * shade, a._COLOR[i * 3 + 2] * shade);
      else color.push(paint[0] * shade, paint[1] * shade, paint[2] * shade);
    }
    for (const i of order) index.push(i + base);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}

export function buildProps({ venue, hut, lift, rocks, rockMap }) {
  const group = new THREE.Group(), S = HILL.scale;
  const solid = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  const lit = dress(new THREE.MeshBasicMaterial());
  const steel = builder();
  const stand = (geometry, x, y, z, turn, material = solid) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z); mesh.rotation.y = turn;
    mesh.castShadow = mesh.receiveShadow = material === solid;
    group.add(mesh);
  };
  const edge = (part, side, out) => { const x = xAtMark(part * HILL.hs); return [x, side * (hillHalf(x) + out)]; };

  // Television: a camera on a scaffold beside the knoll, and one by the fence where the long jumps come down.
  // (They stand just behind the posts the replay is filmed from, so as not to film themselves.)
  const camera = shape(venue.camera);
  for (const [part, side, out, high, turn] of [[0.29, -1, 11.6, 6.4, 0.5], [0.77, 1, 3.6, 0.9, Math.PI - 0.4]]) {
    const [x, z] = edge(part, side, out), y = natural(x, z);
    for (const [dx, dz] of [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]]) steel.beam(new THREE.Vector3(x + dx, y - 1, z + dz), new THREE.Vector3(x + dx, y + high, z + dz), 0.09, '#8e979f');
    steel.box(new THREE.Matrix4(), x, y + high, z, 1.1, 0.05, 1.1, '#6d757c');
    stand(camera, x, y + high + 0.5, z, turn);
  }
  // Loudspeakers down both sides, for the one voice everybody hears.
  const speaker = shape(venue.speaker);
  for (const part of [0.55, 0.95, 1.5]) for (const side of [-1, 1]) {
    const [x, z] = edge(part, side, 7.2);
    stand(speaker, x, natural(x, z) + 0.9, z, side > 0 ? Math.PI : 0);
  }
  // Snow guns along the right of the landing hill: all of this snow was made.
  const gun = shape(lift.snowgun);
  for (const part of [0.34, 0.6, 0.86, 1.12]) {
    const [x, z] = edge(part, 1, 9.5);
    stand(gun, x, natural(x, z), z, Math.PI + 0.25);
  }
  // The hut, on the left where the outrun flattens, its front to the hill.
  const x = 392 * S, z = -(hillHalf(x) + 31), y = Math.max(natural(x - 3, z - 3), natural(x + 3, z - 3), natural(x - 3, z + 3), natural(x + 3, z + 3));
  stand(shape(hut.hut, (role) => !WINDOWS.includes(role)), x, y, z, Math.PI);
  stand(shape(hut.hut, (role) => WINDOWS.includes(role)), x, y, z, Math.PI, lit);
  group.add(steel.mesh(dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 }))));

  // Alpen's boulders in the woods beside the hill, half sunk in the snow and capped with it.
  const stone = dress(new THREE.MeshStandardMaterial({ map: rockMap, roughness: 0.9 }), (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vSkyward;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkyward = normal.y;');   // they are only turned about the upright
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSkyward;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), smoothstep(0.5, 0.78, vSkyward));');
  }, 'stone');
  const spots = Object.keys(rocks).map(() => []);
  const dice = (n, k) => { const v = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
  for (let n = 0; n < 26; n++) {
    const bx = (dice(n, 1) * 500 - 40) * S, side = n % 2 ? 1 : -1;
    if (side < 0 && Math.abs(bx - x) < 16 * S) continue;          // the hut stands here
    const bz = side * (hillHalf(Math.max(0, bx)) + (bx > 400 * S ? 24 : 11) + dice(n, 2) * 30);
    spots[Math.floor(dice(n, 3) * spots.length)].push([bx, bz, 0.55 + dice(n, 4) * 1.3, dice(n, 5) * 6.283]);
  }
  const m = new THREE.Matrix4(), turn = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3();
  Object.values(rocks).forEach((node, i) => {
    if (!spots[i].length) return;
    const a = node.prims[0].attributes, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.POSITION, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.NORMAL, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(a.TEXCOORD_0, 2));
    g.setIndex(new THREE.BufferAttribute(node.prims[0].index, 1));
    const mesh = new THREE.InstancedMesh(g, stone, spots[i].length);
    spots[i].forEach(([bx, bz, k, yaw], n) => mesh.setMatrixAt(n, m.compose(at.set(bx, natural(bx, bz) - 0.3 * k, bz), turn.setFromAxisAngle(UP, yaw), size.setScalar(k))));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;     // they throw none: under the trees it would not show, and it is drawn twice more
    group.add(mesh);
  });

  return {
    group,
    /* The hut has its lamps on from the evening. */
    light(hour) { lit.color.setRGB(1, 0.62, 0.28).multiplyScalar(hour.indoors); },
  };
}
