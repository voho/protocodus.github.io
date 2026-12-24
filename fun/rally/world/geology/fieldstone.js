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

// Splits every triangle into four and rounds and roughens the new points, for
// stones as large as a car. Points on both sides of a texture seam move alike.
function refined(geom) {
  const { position, normal, uv } = geom.attributes, corners = geom.index.array;
  const pos = Array.from(position.array), nor = [], tex = [], index = [], middles = new Map();
  for (let i = 0; i < position.count; i++) {
    nor.push(normal.getX(i), normal.getY(i), normal.getZ(i));
    tex.push(uv.getX(i), uv.getY(i));
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), na = new THREE.Vector3(), nb = new THREE.Vector3();
  const middle = (i, j) => {
    const key = i < j ? i * 65536 + j : j * 65536 + i;
    if (!middles.has(key)) {
      a.fromArray(pos, i * 3); b.fromArray(pos, j * 3);
      na.fromArray(nor, i * 3); nb.fromArray(nor, j * 3);
      const length = a.distanceTo(b), bulge = (b.sub(a).dot(na) - b.dot(nb)) / 8;
      a.addScaledVector(b, 0.5);
      na.add(nb).normalize();
      const rough = hash(Math.round(a.x * 500), Math.round(a.y * 500), Math.round(a.z * 500)) - 0.5;
      a.addScaledVector(na, 0.7 * bulge + 0.16 * length * rough);
      middles.set(key, pos.length / 3);
      pos.push(a.x, a.y, a.z);
      nor.push(na.x, na.y, na.z);
      tex.push((tex[i * 2] + tex[j * 2]) / 2, (tex[i * 2 + 1] + tex[j * 2 + 1]) / 2);
    }
    return middles.get(key);
  };
  for (let t = 0; t < corners.length; t += 3) {
    const [i, j, k] = corners.subarray(t, t + 3), ij = middle(i, j), jk = middle(j, k), ki = middle(k, i);
    index.push(i, ij, ki, ij, j, jk, ki, jk, k, ij, jk, ki);
  }
  const fine = new THREE.BufferGeometry();
  fine.name = geom.name;
  fine.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fine.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  fine.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  fine.setIndex(index);
  fine.computeBoundingSphere();
  return fine;
}

// The scan of a small stone is stretched over blocks of several metres. Grain,
// cracks and lichen at their true size keep those sharp up close. Freshly
// detached blocks also keep the beds and colour of the parent cliff.
function weatheredStone(c, scanned, fresh) {
  const material = scanned.clone();
  const textures = {
    stoneGrain: { value: c.texture('geology/moss-rock') },
    stoneField: { value: c.texture('geology/terrain-variation') },
    ...(fresh && { wallStone: { value: c.texture('geology/tower-face') }, wallBeds: { value: c.texture('geology/bedding') } }),
  };
  if (fresh) material.color.setScalar(1);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, textures);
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
        `#include <common>
        uniform sampler2D stoneGrain, stoneField${fresh ? ', wallStone, wallBeds' : ''};
        varying vec3 vBlock, vBlockUp;
        float stoneHeight;`,
      )
      .replace(
        '#include <map_fragment>',
        `
        vec3 weight=abs(normalize(vBlockUp));
        weight*=weight;
        vec3 scan=texture2D(map,vMapUv).rgb;
        float grain=(texture2D(stoneGrain,vBlock.xy*.55).g*weight.z+texture2D(stoneGrain,vBlock.zy*.55+.32).g*weight.x
                    +texture2D(stoneGrain,vBlock.xz*.55).g*weight.y)/.33;
        stoneHeight=grain;
        ${fresh ? `
        vec2 side=vec2((vBlock.x + .28*vBlock.z)*.23,(vBlock.y+.16*vBlock.z)*.225);
        vec2 back=vec2(vBlock.z*.22+.32,(vBlock.y+.16*vBlock.z)*.225);
        vec3 colour=texture2D(wallStone,side).rgb*weight.z
                    + texture2D(wallStone,back).rgb*weight.x
                    + texture2D(wallStone,vBlock.xz*.23).rgb*weight.y;
        float fracture=dot(scan,vec3(.29,.58,.13));
        vec3 beds=texture2D(wallBeds,vec2(vBlock.x+vBlock.z*.63,vBlock.y+.19*vBlock.x)/16.+.31).rgb;
        colour *= (0.68+0.62*smoothstep(.033,.33,fracture))*(1.-.31*beds.g*(1.-weight.y));
        colour=mix(colour,vec3(dot(colour,vec3(.27,.56,.17))),.32)*(.6+.4*grain);` : `
        vec3 colour=mix(scan,vec3(dot(scan,vec3(.3,.59,.11))),.5)*(.3+.7*grain);`}
        // Lichen spreads in rings over the weathered top, moss in the damp below.
        vec3 field=texture2D(stoneField,vBlock.xz*.11+vBlock.y*.07).rgb;
        float spots=texture2D(stoneField,vBlock.xz*.9+vBlock.yy*.6).g;
        float top=smoothstep(-.1,.7,normalize(vBlockUp).y);
        colour=mix(colour,vec3(.27,.275,.225)*(.5+.5*grain),.75*top*smoothstep(.5,.62,spots*.6+field.r*.4));
        diffuseColor.rgb*=colour;
      `,
      )
      // The grain also stands out of the surface.
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 dx=dFdx(-vViewPosition), dy=dFdy(-vViewPosition);
          vec3 r1=cross(dy,normal), r2=cross(normal,dx);
          float det=dot(dx,r1);
          float close=1.-smoothstep(18.,45.,vViewPosition.z);
          normal=normalize(abs(det)*normal-sign(det)*.022*close*(dFdx(stoneHeight)*r1+dFdy(stoneHeight)*r2));
        }`,
      );
  };
  material.customProgramCacheKey = () => (fresh ? 'fresh-stone' : 'weathered-stone');
  return material;
}

// Three distinct deposits: joint-bounded outcrop, detached angular talus,
// and lichen/moss-covered fieldstones in damp forest hollows.
export function fieldstones(c) {
  const shapes = scans.map(unpack);
  const normal = c.texture('geology/fieldstone-normal', true);
  normal.colorSpace = THREE.NoColorSpace;
  const scanned = new THREE.MeshStandardMaterial({
    map: c.texture('geology/fieldstone-faces', true),
    normalMap: normal,
    normalScale: new THREE.Vector2(0.78, 0.78),
    roughness: 0.97,
  });
  // The scans were taken in deep shade; these stones lie in open fields.
  scanned.color.setScalar(1.8);
  scanned.userData.range = 165;
  scanned.userData.cellSize = 144;
  const weathered = weatheredStone(c, scanned, false), large = [];
  let fresh;
  const blockPalette = [0xdcd8ca, 0xe1ddd2, 0xe6d6c7, 0xd6d7cd, 0xcfccc5];
  const palette = [0xefdfc5, 0xd9d6c1, 0xd2c7ad, 0xf2e9d5, 0xcacdc0];

  function place(id, x, z, sx, sy, sz, angle, seed, bury = 0.16, freshFace = false) {
    const q = c.route.project(x, z);
    const radius = Math.max(sx, sz);
    if (q.offset < q.width / 2 + radius + 0.88) return;
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    const dx = cs * sx * 0.56,
      dz = -sn * sx * 0.56;
    const vx = sn * sz * 0.56,
      vz = cs * sz * 0.56;
    const height = (px, pz) => c.route.heightAt(px, pz, q.distance);
    const ground = height(x, z);
    const right = height(x + dx, z + dz), left = height(x - dx, z - dz);
    const front = height(x + vx, z + vz), back = height(x - vx, z - vz);
    // A large block settles into the slope of a cut or ditch. A small one is sunk
    // to its lowest support, so that neither hangs in the air on the downhill side.
    const settled = radius > 1.2;
    const y = settled ? Math.min(ground, (right + left) / 2, (front + back) / 2) : Math.min(ground, right, left, front, back);
    const lean = (rise, width) => (settled ? 0.85 * Math.atan(rise / (1.12 * width)) : 0);
    const tilt = (hash(seed, 9, 7) - 0.5) * 0.24;
    c.instance(
      settled ? (large[id] ??= refined(shapes[id])) : shapes[id],
      freshFace ? (fresh ??= weatheredStone(c, scanned, true)) : weathered,
      x,
      y - sy * (settled ? bury + 0.14 : bury),
      z,
      sx,
      sy,
      sz,
      angle,
      (freshFace ? blockPalette : palette)[Math.floor(hash(seed, 2, 18) * palette.length)],
      tilt - lean(front - back, sz),
      tilt * 0.47 + lean(right - left, sx),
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
