/* What grows and lies under the trees beside the run: dwarf pine, alder scrub,
   granite boulders half under the snow, and the small plants that still show
   above it in winter. The models are Alpen's own (fun/alpen/assets/models/MODELS.md). */
import * as THREE from 'three';
import { dress } from './light.js';
import { WORLD_VERTEX } from './ground.js';

// What each part of a plant is painted, by the role its maker gave it. The small plants' colours are Alpen's (FLORA_LOOKS in its props.js).
const LOOKS = {
  alderBark: '#6d665c', alderTwig: '#6a4d3e', willowBark: '#7a3d2b', catkin: '#6b4b3f', cone: '#3b2b22',
  pineNeedle: '#1f3325', pineShoot: '#2a4330', pineWood: '#4b3d33', snow: '#e6ebf2',
  straw: '#9c7646', strawDark: '#6c5232', seed: '#56412d', stalk: '#6e5640', bract: '#ddd6c2', disc: '#a8813f',
  leaf: '#2e4829', leafRust: '#7a4a2a', twig: '#5a4636', twigGreen: '#59552f', juniper: '#2b4434', snowcap: '#d6e3f4',
  stone: '#7a7570', berry: '#b5301c', hip: '#a3211b', cane: '#6b3b2e', frond: '#7a5634', frondDark: '#5e4227',
};
// Scrub and boulders in stretches short enough that the ones out of sight, and out of the shadows' reach, are not drawn.
const STRETCH = 72;
// A knee-high plant is a few pixels at a hundred metres, so the small ones are kept in short stretches and drawn only from near by.
const PLANT_STRETCH = 55, PLANTS_SEEN = 125;

function shrubGeometry(node) {
  const position = [], normal = [], color = [], index = [], tint = new THREE.Color();
  for (const { role, attributes: a, index: order } of node.prims) {
    const base = position.length / 3;
    tint.set(LOOKS[role] || '#5a5048');
    for (let i = 0; i < a.POSITION.length; i += 3) {
      position.push(a.POSITION[i], a.POSITION[i + 1], a.POSITION[i + 2]);
      normal.push(a.NORMAL[i], a.NORMAL[i + 1], a.NORMAL[i + 2]);
      color.push(tint.r, tint.g, tint.b);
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

function rockGeometry(node) {
  const { attributes: a, index } = node.prims[0], g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.POSITION, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.NORMAL, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

/* busy: [from, to, side] stretches where people stand, which stay clear. */
export function buildUndergrowth(track, ground, lipOf, shrubs, rocks, flora, busy) {
  const scrub = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), null, 'scrub');
  const granite = dress(new THREE.MeshStandardMaterial({ roughness: 0.9 }), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld; varying vec3 vUp;')
      .replace(...WORLD_VERTEX)
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvUp = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld; varying vec3 vUp; uniform sampler2D uNoise;')
      .replace('#include <map_fragment>', `
        float coarse = texture2D(uNoise, vWorld.xz * 0.23 + vWorld.y * 0.31).r, speck = texture2D(uNoise, vWorld.xz * 1.9 + vWorld.y * 2.3).g;
        vec3 stone = mix(vec3(0.16, 0.155, 0.15), vec3(0.40, 0.385, 0.36), coarse) * (0.75 + 0.5 * speck);
        // snow lies wherever the rock is flat enough to hold it
        float lying = smoothstep(0.42, 0.62, vUp.y + (coarse - 0.5) * 0.3);
        diffuseColor.rgb = mix(stone, vec3(0.86, 0.89, 0.93), lying);`);
  }, 'granite');
  const kinds = [
    [shrubGeometry(shrubs.shrub_mountainPine), scrub, 0.9, 1.6, 0.04], [shrubGeometry(shrubs.shrub_alderScrub), scrub, 1.0, 1.9, 0.02],
    [rockGeometry(rocks.boulder_granite_a), granite, 0.25, 0.8, 0.3], [rockGeometry(rocks.boulder_granite_b), granite, 0.2, 0.6, 0.3],
  ];
  const group = new THREE.Group(), m = new THREE.Matrix4(), turn = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
  // A run that doubles back on itself passes its own banks: nothing grows where another stretch of ice lies.
  const ice = [];
  for (let s = 0; s < track.length; s += 4) { const c = track.centre(s); ice.push([c.x, c.z, s]); }
  const onIce = (x, z, s) => ice.some(([cx, cz, at]) => Math.abs(at - s) > 50 && (cx - x) ** 2 + (cz - z) ** 2 < 81);
  let seed = 11;
  const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let from = 0; from < track.length; from += STRETCH) {
    const spots = kinds.map(() => []);
    for (let s = from; s < Math.min(from + STRETCH, track.length); s += 3.2) {
      const side = dice() < 0.5 ? -1 : 1, mid = track.centre(s), kind = dice() < 0.8 ? (dice() < 0.35 ? 0 : 1) : (dice() < 0.5 ? 2 : 3);
      const out = side * (lipOf(side < 0 ? mid.left : mid.right) + (kind < 2 ? 9 : 5) + dice() ** 1.6 * 34), grow = dice(), spin = dice();
      if (busy.some(([a, b, where]) => where === side && s > a - 6 && s < b + 6)) continue;
      const x = mid.x - mid.fz * out, z = mid.z + mid.fx * out, [, , low, high, sunk] = kinds[kind], size = low + (high - low) * grow;
      if (onIce(x, z, s)) continue;
      spots[kind].push(m.compose(new THREE.Vector3(x, ground(x, z) - sunk * size, z), turn.setFromAxisAngle(UP, spin * 6.283), new THREE.Vector3(size, size * (0.8 + 0.4 * spin), size)).clone());
    }
    spots.forEach((list, kind) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(kinds[kind][0], kinds[kind][1], list.length);
      list.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    });
  }

  const plants = Object.values(flora).map(shrubGeometry);
  for (let from = 50; from < track.length; from += PLANT_STRETCH) {
    const middle = track.centre(from + PLANT_STRETCH / 2), origin = new THREE.Vector3(middle.x, middle.y, middle.z), spots = plants.map(() => []);
    // a few kinds to a stretch, as plants keep company, which is also a few draws to a stretch
    const first = Math.floor(dice() * plants.length);
    for (let s = from; s < Math.min(from + PLANT_STRETCH, track.length); s += 1.1) {
      const side = dice() < 0.5 ? -1 : 1, mid = track.centre(s), kind = (first + Math.floor(dice() * 4) * 3) % plants.length;
      // thickest just beyond the bank of the run, thinning out into the trees
      const out = side * (lipOf(side < 0 ? mid.left : mid.right) + 3 + dice() ** 2 * 18);
      if (busy.some(([a, b, where]) => where === side && s > a - 6 && s < b + 6)) continue;
      // each kind grows in twos and threes
      for (let n = 1 + Math.floor(dice() * 3); n > 0; n--) {
        const x = mid.x - mid.fz * out + (dice() - 0.5) * 1.6, z = mid.z + mid.fx * out + (dice() - 0.5) * 1.6, size = 0.8 + 0.7 * dice();
        if (onIce(x, z, s)) continue;
        spots[kind].push(m.compose(new THREE.Vector3(x, ground(x, z) - 0.02, z).sub(origin), turn.setFromAxisAngle(UP, dice() * 6.283), new THREE.Vector3(size, size, size)).clone());
      }
    }
    const near = new THREE.Group(), stretch = new THREE.LOD();
    spots.forEach((list, kind) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(plants[kind], scrub, list.length);
      list.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      near.add(mesh);
    });
    stretch.position.copy(origin);
    stretch.addLevel(near, 0);
    stretch.addLevel(new THREE.Object3D(), PLANTS_SEEN);
    group.add(stretch);
  }
  return group;
}
