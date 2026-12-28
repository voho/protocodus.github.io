import * as THREE from 'three';
import { bendFlowers } from './flora/wind.js';
import { hash, noise } from './geology/surface.js';

// A loose tussock. Blades curve outwards in fans, with two slender brown
// flower spikes above the tips. The clump uses one opaque, wind-bent mesh.
function rushes() {
  const pos = [], color = [], indices = [], pigment = new THREE.Color();
  function point(x, y, z, tint, light) {
    pos.push(x, y, z);
    pigment.set(tint).multiplyScalar(light);
    color.push(pigment.r, pigment.g, pigment.b);
  }
  for (let k = 0; k < 18; k++) {
    const a = k * 2.4, u = Math.sin(a), v = Math.cos(a);
    const reach = .1 + .35 * hash(k, 1, 754), tilt = .25 + .22 * hash(k, 2, 754);
    const height = 1.28 - reach + .32 * hash(k, 3, 754);
    const tint = k % 5 === 3 ? 0xb49b55 : k % 2 ? 0x929745 : 0x768339;
    for (let j = 0; j < 4; j++) {
      const t = j / 3, r = reach * .58 + tilt * t * t, half = .027 * (1 - t ** 3);
      const n = pos.length / 3;
      for (const s of [-1, 1])
        point(u * r + s * half * v, -.18 + height * t, v * r - s * half * u, tint, .34 + t * .95);
      if (j) {
        indices.push(n - 2, n - 1, n);
        if (j < 3) indices.push(n, n - 1, n + 1);
      }
    }
  }
  for (const s of [-1, 1]) {
    const height = 1.12 + s * .089;
    for (const [h, r, tint] of [[-.16, .014, 0x596430], [.97, .012, 0xaca259],
      [.98, .026, 0x5d391c], [1.14, .026, 0x743c1f], [1.16, .008, 0xc49960]]) {
      const n = pos.length / 3;
      for (let k = 0; k < 5; k++) {
        const a = k * 1.257, i = n + k, j = n + (k + 1) % 5;
        point(s * (.12 + .066 * h) + r * Math.cos(a), height * h, .11 * s + r * Math.sin(a), tint, 1);
        if (h > 0) indices.push(i - 5, i, j - 5, j - 5, i, j);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function plantBanks(c, { stations, pond, distance }) {
  // Alpine and Atlantic torrents have their own rock, foam and shrub pass.
  if (!pond && c.stage.id !== 'alsace') return;
  const geo = rushes();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.name = 'Bankside rushes';
  mat.defines = { STAGE_COVER: '' };
  mat.onBeforeCompile = shader => bendFlowers(shader, c.windTime);
  Object.assign(mat.userData, { range: 194, cellSize: 128 });
  const seed = Math.round(distance), heath = c.stage.id === 'bretagne';
  for (let i = 1; i < stations.length - 1; i++) {
    const q = stations[i], a = stations[i - 1], b = stations[i + 1];
    if (q.fade < .9 || Math.abs(q.l) < 9 || q.width < .6) continue;
    const dx = (b.x - a.x) / (b.arc - a.arc), dz = (b.z - a.z) / (b.arc - a.arc);
    for (const side of [-1, 1]) {
      const rand = k => hash(i, k * side, seed);
      const patch = noise(q.arc * .145, side, seed);
      const x0 = q.x - side * q.width * dz, z0 = q.z + side * q.width * dx;
      if (patch < .28 && rand(1) < .24) {
        const size = .19 + .52 * rand(2);
        const y = c.route.heightAt(x0, z0, distance + q.s);
        c.instance(c.geos.sculptedBoulderB ?? c.geos.boulder, c.mats.stone, x0, y - size * .29, z0,
          size * 1.5, size * .92, size, rand(3) * Math.PI, heath ? 0xc9c7bc : 0xc4b49d);
      }
      if (patch < .36 || rand(4) > .27 + patch) continue;
      const count = 1 + Math.floor(4 * (patch - .34));
      for (let j = 0; j < count; j++) {
        const across = (rand(5 + j) * 1.32 - .56) * side;
        const along = (rand(9 + j) - .5) * 1.29;
        const x = x0 - dz * across + dx * along, z = z0 + dx * across + dz * along;
        if (c.drives.some(l => Math.hypot(l.b.x - x, l.b.z - z) < l.radius + .9)) continue;
        const y = c.route.heightAt(x, z, distance + q.s);
        if (y < q.y - .26 || y > q.y + .43) continue;
        const h = (.33 + rand(13 + j) * .46) * (.54 + patch) * (heath ? .71 : 1);
        const tint = rand(19 + j) < .45 ? 0xffe6a3 : 0xd3f4db;
        c.instance(geo, mat, x, y, z, .6 + h * .53, h, .5 + h * .54, rand(24 + j) * 6.28, tint);
      }
    }
  }
}
