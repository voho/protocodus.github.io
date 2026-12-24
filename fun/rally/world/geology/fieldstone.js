import * as THREE from 'three';
import { finishSteps } from '../construction.js';
import { scans } from './scan-data.js';
import { hash } from './surface.js';

function bytes(base64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
  const binary = atob(base64),
    data = new Uint8Array(binary.length);
  for (let i = 0; i < data.length; i++) data[i] = binary.charCodeAt(i);
  return data;
}

// Offline-decimated UV seams and scan normals are kept separately. The same
// shape, index and material storage is shared by all stones of each kind.
function unpack({ name, vertices, triangles }) {
  const records = new DataView(bytes(vertices).buffer);
  const indices = new DataView(bytes(triangles).buffer);
  const count = records.byteLength / 13;
  const pos = new Float32Array(count * 3),
    nor = new Int8Array(count * 3),
    uv = new Uint16Array(count * 2);
  for (let i = 0; i < count; i++) {
    const start = i * 13;
    for (let axis = 0; axis < 3; axis++) {
      pos[i * 3 + axis] = records.getInt16(start + 2 * axis, true) / 6000;
      nor[i * 3 + axis] = records.getInt8(start + 10 + axis);
    }
    uv[i * 2] = records.getUint16(start + 6, true);
    uv[i * 2 + 1] = records.getUint16(start + 8, true);
  }
  const corners = new Uint16Array(indices.byteLength / 2);
  for (let i = 0; i < corners.length; i++) corners[i] = indices.getUint16(i * 2, true);
  const geom = new THREE.BufferGeometry();
  geom.name = name;
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  geom.setIndex(new THREE.BufferAttribute(corners, 1));
  geom.computeBoundingSphere();
  return geom;
}

// Freshly detached blocks keep the beds and grain of the parent cliff. The
// scan still supplies the broken edge relief and the cavities of each wedge.
function fracturedStone(c, scanned) {
  const material = scanned.clone();
  material.color.setScalar(1);
  const face = c.texture('geology/tower-face'),
    layers = c.texture('geology/bedding');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wallStone = { value: face };
    shader.uniforms.wallBeds = { value: layers };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBlock, vBlockUp;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 axes=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
        vBlock = position*axes;
        vBlockUp = normalize(normal/axes);
      `,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D wallStone, wallBeds; varying vec3 vBlock, vBlockUp;',
      )
      .replace(
        '#include <map_fragment>',
        `
        vec3 weight=abs(normalize(vBlockUp));
        weight*=weight;
        vec2 side=vec2((vBlock.x + .28*vBlock.z)*.23,(vBlock.y+.16*vBlock.z)*.225);
        vec2 back=vec2(vBlock.z*.22+.32,(vBlock.y+.16*vBlock.z)*.225);
        vec3 colour=texture2D(wallStone,side).rgb*weight.z
                    + texture2D(wallStone,back).rgb*weight.x
                    + texture2D(wallStone,vBlock.xz*.23).rgb*weight.y;
        float fracture=dot(texture2D(map,vMapUv).rgb,vec3(.29,.58,.13));
        vec3 beds=texture2D(wallBeds,vec2(vBlock.x+vBlock.z*.63,vBlock.y+.19*vBlock.x)/16.+.31).rgb;
        colour *= (0.68+0.62*smoothstep(.033,.33,fracture))*(1.-.31*beds.g*(1.-weight.y));
        diffuseColor.rgb*=mix(colour,vec3(dot(colour,vec3(.27,.56,.17))),.32);
      `,
      );
  };
  return material;
}

// Three distinct deposits: joint-bounded outcrop, detached angular talus,
// and lichen/moss-covered fieldstones in damp forest hollows.
export function fieldstones(c) {
  const shapes = scans.map(unpack);
  const normal = c.texture('geology/fieldstone-normal', true);
  normal.colorSpace = THREE.NoColorSpace;
  const material = new THREE.MeshStandardMaterial({
    map: c.texture('geology/fieldstone-faces', true),
    normalMap: normal,
    normalScale: new THREE.Vector2(0.78, 0.78),
    roughness: 0.97,
  });
  // The scans were taken in deep shade; these stones lie in open fields.
  material.color.setScalar(1.8);
  material.userData.range = 165;
  material.userData.cellSize = 144;
  let fresh;
  const blockPalette = [0xdcd8ca, 0xe1ddd2, 0xe6d6c7, 0xd6d7cd, 0xcfccc5];
  const palette = [0xefdfc5, 0xd9d6c1, 0xd2c7ad, 0xf2e9d5, 0xcacdc0];

  function place(id, x, z, sx, sy, sz, angle, seed, bury = 0.16, freshFace = false) {
    const q = c.route.project(x, z);
    const radius = Math.max(sx, sz);
    if (q.offset < q.width / 2 + radius + 0.88) return;
    // Sink the base to the lowest support along both axes so that a slab crossing a
    // cut or ditch cannot hang horizontally in the air on its downhill side.
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    const dx = cs * sx * 0.56,
      dz = -sn * sx * 0.56;
    const vx = sn * sz * 0.56,
      vz = cs * sz * 0.56;
    const ground = c.route.heightAt(x, z, q.distance);
    const y = Math.min(
      ground,
      c.route.heightAt(x + dx, z + dz, q.distance),
      c.route.heightAt(x - dx, z - dz, q.distance),
      c.route.heightAt(x + vx, z + vz, q.distance),
      c.route.heightAt(x - vx, z - vz, q.distance),
    );
    const tilt = (hash(seed, 9, 7) - 0.5) * 0.24;
    c.instance(
      shapes[id],
      freshFace ? (fresh ??= fracturedStone(c, material)) : material,
      x,
      y - sy * bury,
      z,
      sx,
      sy,
      sz,
      angle,
      (freshFace ? blockPalette : palette)[Math.floor(hash(seed, 2, 18) * palette.length)],
      tilt,
      tilt * 0.47,
    );
    if (radius > 0.67 && q.offset < 27) c.route.obstacles.push({ x, z, radius: radius * 0.79 });
  }

  function* borderSteps() {
    // Each deposit has an axis. Bedding emerges from the ground in coherent
    // groups and old field boundaries keep their shorter, weathered fragments.
    // prettier-ignore
    const deposits = [
      [.121, 1, 2], [.166, -1, 2], [.212, -1, 0], [.241, 1, 0], [.263, -1, 0],
      [.303, 1, 1], [.334, 1, 0], [.379, -1, 0], [.407, 1, 1], [.439, 1, 0],
      [.478, -1, 2], [.517, -1, 2], [.553, 1, 0], [.583, -1, 2], [.624, 1, 2],
      [.712, -1, 2], [.754, 1, 1], [.786, -1, 0], [.838, 1, 2], [.889, -1, 2],
    ];
    for (const [station, side, kind] of deposits) {
      yield;
      const seed = Math.floor(station * 1000);
      const moss = 2 + Math.floor(hash(seed, 1, 4) * 7);
      const n = kind === 0 ? 6 : 9;
      for (let i = 0; i < n; i++) {
        const d = station * c.route.length + (i - n * 0.5) * (4 + 2.1 * hash(i, seed, 42));
        const q = c.route.sample(d);
        const large = kind === 0 && i % 3 !== 0;
        const radius = large ? 2.0 + 2.5 * hash(i, seed, 53) : 0.41 + 1.25 * hash(i, seed, 6) ** 1.5;
        const l = side * (q.width / 2 + radius + 2.1 + hash(i, seed, 12) * (large ? 2.6 : 4.6));
        const x = q.x + l * Math.cos(q.heading),
          z = q.z + l * Math.sin(q.heading);
        if (!c.free(x, z, radius * 0.63)) continue;
        const id = large ? (i % 3 === 1 ? 1 : moss) : kind === 2 || i % 3 === 0 ? moss : 1;
        const angle = (large ? -q.heading + Math.PI / 2 : 0) + hash(i, seed, 26) * (large ? 0.58 : 6.28);
        const h = large
          ? radius * (0.51 + 0.24 * hash(i, seed, 23))
          : radius * (0.78 + 0.4 * hash(i, seed, 23));
        place(
          id,
          x,
          z,
          radius,
          h,
          radius * (0.65 + 0.37 * hash(i, seed, 38)),
          angle,
          seed + i,
          large ? 0.29 : 0.18,
        );
      }
    }
  }
  return { place, borderSteps, borders: () => finishSteps(borderSteps()) };
}
