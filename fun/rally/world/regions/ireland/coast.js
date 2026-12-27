import * as THREE from 'three';
import { meadowAlbedo } from '../../meadow.js';
import { hash, noise, smooth } from '../../geology/surface.js';

// Jointed beds on both Atlantic stages. The pebbly sandstone of Mount Eagle
// dips steeply. On Fréhel the pink beds weather into much squarer buttresses.
const devonian = {
  slabs: [0xbfc4bf, 0xaaa6a0, 0xb5b1ad, 0xb7b9b5, 0x999590, 0xa39ca3],
  seam: 0x79777a, wet: 0x707778, crest: 0xb1b68a, dip: 0.61,
};
const frehel = {
  slabs: [0xe3b5a0, 0xd7b5b1, 0xd6aa94, 0xb39693, 0xe7beaa, 0xc4998c],
  seam: 0x896e6e, wet: 0x7d7779, crest: 0xc6b18a, dip: 0.25,
};

// Each section runs from the low foot through the fractured face and over
// the cap, then disappears into the surveyed ground. Adjacent sections share
// their edges even where the bedding turns at a promontory.
function* beds(c, set, path, shore) {
  const { route } = c, stone = c.stage.id === 'ireland' ? devonian : frehel;
  const seed = Math.round(path[0].x + path[0].z), facets = [], colours = [], uv = [], indices = [];
  const turf = [], grassTint = [], grassUV = [], strips = [];
  const farBank = path[0].farBank, tint = new THREE.Color(), slab = shore || farBank ? 4.1 : 1.48;
  const direction = path.map((p, i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(i + 1, path.length - 1)];
    return new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
  });
  const put = (vertices, colour, light) => {
    const start = facets.length / 3;
    tint.setHex(colour).multiplyScalar(light);
    for (const [x, y, z, u] of vertices) {
      facets.push(x, y, z);
      colours.push(tint.r, tint.g, tint.b);
      uv.push((u + stone.dip * y) / 5.2, (y - u * stone.dip) / 5.2);
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  };
  let walked = 0, previous, count = 0;
  for (let j = 0; j + 1 < path.length; j++) {
    const a = path[j], b = path[j + 1], length = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.ceil(length / slab);
    for (let k = j ? 1 : 0; k <= n; k++, count++) {
      const pick = (i) => hash(count, seed, i), t = (k + (k === 0 || k === n ? 0 : (pick(1) - 0.5) * 0.58)) / n;
      const at = (key) => a[key] + (b[key] - a[key]) * t;
      const d = direction[j].clone().lerp(direction[j + 1], t).normalize();
      const x = at('x'), z = at('z'), u = walked + length * t, back = at('depth');
      const ground = (v) => route.heightAt(x - d.y * v, z + d.x * v);
      const base = shore ? route.land.lake : ground(0) - 0.32;
      const rise = shore ? 0 : Math.max(0, ground(back * 0.53) - base);
      const hollow = pick(2) < 0.13;
      const shape = noise(u / (3.4 * slab), seed, 105);
      const h = shore ? 0.82 + 0.26 * shape + 0.036 * pick(3) : (0.71 + 0.4 * shape + 0.14 * pick(3)) * (hollow ? 0.85 : 1);
      const height = (rise + at('height')) * (farBank ? 0.44 + 0.59 * h : h);
      const broken = Math.min(farBank ? 1.95 : slab, height * 0.26);
      const inset = broken * (0.5 - noise(u / (3 * slab), seed, 65) + pick(4) * 0.7 + (hollow ? 1.1 : 0));
      const lean = Math.min(0.7 * height, slab * 2.45) * stone.dip;
      const joint = 0.37 + 0.23 * noise(u / (slab * 2), 3, seed);
      const p = (h, v, run = lean * h) => [x - d.y * v + d.x * run, base + h * height, z + d.x * v + d.y * run, u + run + 0.32 * v];
      // The outer toe projects downhill. Sink it into the ground there,
      // which can be several metres below the foot of the fracture.
      const toe = inset - broken;
      const bottom = shore ? base - 4 : Math.min(base, ground(toe)) - 1.5;
      const section = [
        [x - d.y * toe, bottom, z + d.x * toe, u],
        p(0.13, inset - broken * 0.5),
        p(joint, inset + broken * (pick(5) - 0.65)),
        p(joint + 0.035, inset + broken * 0.38),
        p(0.86 + 0.10 * pick(6), inset + broken * pick(7)),
        p(1, inset + broken * (1.05 + pick(8))),
        [x - d.y * back, ground(back) - 1.6, z + d.x * back, u + 0.35 * back],
      ];
      if (shore) {
        // Turf lies across the joints behind the lip. Three intermediate rows
        // carry the softer fall of the heath back to the existing hillside.
        const first = turf.length / 3;
        for (let r = 0; r <= 4; r++) {
          const t = r / 4, u = back * t, y = ground(u);
          const level = Math.max(y - 1.4, base + height * (1 - smooth(0.21, 1, t)));
          const [px, py, pz] = r ? [x - d.y * u, level, z + d.x * u] : section[5];
          turf.push(px, py, pz);
          grassUV.push(px / 5.3, pz / 5.3);
          // Match the pigments of the ground, including heather drifts.
          const crop = route.land.crop(px, pz, 50, 0);
          meadowAlbedo(px, pz, tint, crop, route.land.meadow);
          tint.lerp(route.land.meadow.rock, route.land.bare(px, pz) * (1 - crop.weight));
          grassTint.push(tint.r / 0.149, tint.g / 0.191, tint.b / 0.086);
          if (previous && r) {
            const i = first + r;
            strips.push(i - 6, i - 5, i, i - 6, i, i - 1);
          }
        }
      }
      if (previous) {
        const rock = stone.slabs[Math.floor(pick(9) * stone.slabs.length)], light = 0.88 + 0.26 * pick(10);
        const tones = [shore ? stone.wet : rock, rock, stone.seam, rock, rock, pick(11) > 0.35 ? stone.crest : rock];
        for (let i = 0; i < (shore ? 5 : 6); i++) {
          const fade = hollow ? 0.74 : i === 4 ? 1.08 : i === 0 ? 0.86 : 1;
          put([previous[i], section[i], section[i + 1], previous[i + 1]], tones[i], light * fade);
        }
      }
      previous = section;
      if (count % 64 === 0) yield;
    }
    walked += length;
  }
  const add = (material, positions, mapping, colours, index) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(mapping, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, set.material(material));
    mesh.userData.hill = true;
    mesh.userData.shore = shore;
    mesh.receiveShadow = !shore;
    c.root.add(mesh);
  };
  add('rock', facets, uv, colours, indices);
  if (shore) add('bank', turf, grassUV, grassTint, strips);
}

// Coastal picks [x, z, exposed height, distance back to the hillside], in
// order along the drive. The sea stays on the left of the line.
export function* cliffs(c, set, spurs) {
  for (const spur of spurs) yield* beds(c, set, spur.map(([x, z, height, depth]) => ({ x, z, height, depth })), true);
}

// Between the fields the road cuts directly into the dipping beds.
export function* cuttings(c, set, patches) {
  for (const [start, end, clearance, h, depth] of patches) {
    const path = [], n = Math.ceil((end - start) / 6);
    for (let i = 0; i <= n; i++) {
      const t = i / n, d = start + (end - start) * t;
      const weight = Math.sin(Math.PI * t) ** 0.6;
      const farBank = clearance < 0;
      const lateral = clearance + (1 - weight) * 3.2 + (farBank ? 3.9 : 1.2) * noise(d / 10, start);
      const { x, z } = c.at(d, lateral);
      path.push({ x, z, height: 0.3 + h * weight, depth: 1 + depth * weight, farBank });
    }
    yield* beds(c, set, path, false);
  }
}
