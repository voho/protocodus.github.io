import * as THREE from 'three';
import { weather } from './daylight.js';

// The lookout tower on the summit of Kozákov: a concrete shaft that carries a
// glazed gallery, an open deck and a red and white aerial. Heights are metres
// above the ground.
const concrete = [0.72, 0.71, 0.68], pale = [0.86, 0.85, 0.81], glass = [0.06, 0.08, 0.1];
const steel = [0.3, 0.32, 0.34], red = [0.62, 0.05, 0.035], white = [0.86, 0.86, 0.84];

function painted(geometry, colour, x = 0, y = 0, z = 0, turn = 0) {
  geometry.rotateY(turn).translate(x, y, z);
  const count = geometry.attributes.position.count;
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => colour).flat(), 3));
  return geometry;
}
function merge(pieces) {
  const parts = pieces.map((g) => g.toNonIndexed()), merged = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3]])
    merged.setAttribute(name, new THREE.Float32BufferAttribute(parts.flatMap((g) => Array.from(g.attributes[name].array)), size));
  return merged;
}
const drum = (top, bottom, height, y, colour) =>
  painted(new THREE.CylinderGeometry(top, bottom, height, 28), colour, 0, y + height / 2);
function around(count, radius, make) {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    return make(Math.sin(a) * radius, Math.cos(a) * radius, a);
  });
}

export function lookout(c, [x, north]) {
  const z = -north, base = c.route.heightAt(x, z);
  const body = [
    drum(4.6, 5.2, 6, -3, concrete),
    drum(2.5, 3.1, 32, 2, concrete),
    drum(5.4, 2.6, 3.4, 30.6, concrete),
    drum(5.7, 5.7, 0.5, 34, pale),
    drum(5.9, 5.7, 0.55, 37.1, pale),
    drum(1.5, 1.5, 3.2, 37.6, concrete),
    drum(2.1, 2.1, 0.3, 40.8, pale),
    // Buttresses, window posts and the railing of the open deck.
    ...around(4, 3.3, (px, pz, a) => painted(new THREE.BoxGeometry(0.7, 29, 1.7), pale, px, 14, pz, a)),
    ...around(14, 5.35, (px, pz, a) => painted(new THREE.BoxGeometry(0.16, 2.7, 0.22), pale, px, 35.8, pz, a)),
    ...around(28, 5.65, (px, pz, a) => painted(new THREE.BoxGeometry(0.06, 1.15, 0.06), steel, px, 38.2, pz, a)),
    painted(new THREE.TorusGeometry(5.65, 0.05, 5, 40).rotateX(Math.PI / 2), steel, 0, 38.75, 0),
    // Dishes and the aerial.
    ...[[0.4, 24], [2.3, 27], [4.1, 21.5]].map(([a, y]) =>
      painted(new THREE.CylinderGeometry(1, 0.8, 0.5, 18).rotateX(Math.PI / 2), white, Math.sin(a) * 3.6, y, Math.cos(a) * 3.6, a)),
    ...Array.from({ length: 6 }, (_, i) => drum(0.34 - i * 0.045, 0.38 - i * 0.045, 3, 41 + i * 3, i % 2 ? white : red)),
  ];
  const tower = new THREE.Mesh(merge(body), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }));
  const gallery = new THREE.Mesh(
    painted(new THREE.CylinderGeometry(5.3, 5.3, 2.6, 28, 1, true), glass, 0, 35.8),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.14, metalness: 0.2 }),
  );
  const lamps = new THREE.Mesh(
    merge([
      painted(new THREE.SphereGeometry(0.42, 10, 8), red, 0, 59.3),
      ...around(3, 5.9, (px, pz) => painted(new THREE.SphereGeometry(0.24, 8, 6), red, px, 37.4, pz)),
    ]),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }),
  );
  // The gallery and the warning lamps are lit with the village windows.
  for (const [mesh, light] of [[gallery, new THREE.Color(0.42, 0.29, 0.16)], [lamps, new THREE.Color(9, 0.35, 0.18)]])
    mesh.material.onBeforeCompile = (shader) => {
      shader.uniforms.uLit = weather.windows;
      shader.uniforms.uGlow = { value: light };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uLit; uniform vec3 uGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * uLit;');
    };
  for (const mesh of [tower, gallery, lamps]) {
    mesh.position.set(x, base, z);
    mesh.userData.range = 1600;
    c.root.add(mesh);
  }
  c.reservations.push({ x, z, sx: 9, sz: 9 });
  c.skylight.cover(x, z, 4, 4, base + 34);
}
