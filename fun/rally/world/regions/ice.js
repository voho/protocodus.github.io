import * as THREE from 'three';
import { noise } from '../geology/surface.js';

function surface(positions, colors, indices, roughness) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness }));
}

// Old snow that lasts into the summer in hollows of the slope. A drift is thin
// at its melting edge and dirty on top. `spots` are [distance, lateral, length, width].
export function* snowDrifts(c, spots) {
  const { route } = c, rings = 7, spokes = 26, reach = 700, groups = new Map();
  for (const [distance, lateral, length, width] of spots) {
    const key = Math.floor(distance / reach), at = c.at(distance, lateral), heading = route.sample(distance).heading;
    if (!groups.has(key)) groups.set(key, { positions: [], colors: [], indices: [] });
    const { positions, colors, indices } = groups.get(key), first = positions.length / 3;
    for (let r = 0; r <= rings; r++)
      for (let s = 0; s < spokes; s++) {
        const a = (s / spokes) * 2 * Math.PI, out = r / rings;
        const edge = out * (0.72 + 0.56 * noise(Math.cos(a) * 2.1 + distance, Math.sin(a) * 2.1 + lateral, 88));
        const u = Math.cos(a) * edge * length / 2, v = Math.sin(a) * edge * width / 2;
        const x = at.x + Math.sin(heading) * u + Math.cos(heading) * v, z = at.z - Math.cos(heading) * u + Math.sin(heading) * v;
        const p = route.project(x, z, distance), clear = THREE.MathUtils.smoothstep(p.offset - p.width / 2, 0.8, 2.4);
        const depth = (0.16 + 0.035 * width) * (1 - out ** 2.4) * (0.8 + 0.4 * noise(x / 3, z / 3, 17));
        positions.push(x, route.heightAt(x, z, p.distance) - 0.22 + (depth + 0.1) * clear, z);
        const dirt = 0.8 + 0.2 * noise(x / 1.7, z / 2.3, 45) - 0.16 * out ** 4;
        colors.push(0.93 * dirt, 0.955 * dirt, dirt);
      }
    for (let r = 0; r < rings; r++)
      for (let s = 0; s < spokes; s++) {
        const a = first + r * spokes + s, b = first + r * spokes + ((s + 1) % spokes);
        indices.push(a, b, a + spokes, b, b + spokes, a + spokes);
      }
    yield;
  }
  for (const { positions, colors, indices } of groups.values()) {
    const mesh = surface(positions, colors, indices, 0.82);
    mesh.name = 'Old snow';
    mesh.receiveShadow = true;
    mesh.userData.road = true;
    mesh.userData.range = 1500;
    c.root.add(mesh);
  }
}

// A glacier along `path`, a list of [x, z, width, height of the ice] from its tongue upwards.
export function glacier(c, path) {
  const { land } = c.route, across = 56, along = 240;
  const line = new THREE.CatmullRomCurve3(path.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const size = new THREE.CatmullRomCurve3(path.map(([, , width, height], i) => new THREE.Vector3(width, height, i)));
  const positions = [], colors = [], indices = [], snow = new THREE.Color(0xf4f7f9), ice = new THREE.Color(0x6fa9c9), grit = new THREE.Color(0x868a88), color = new THREE.Color();
  for (let i = 0; i <= along; i++) {
    // Closer rows at the broken tongue, which is what the road looks at.
    const t = (i / along) ** 1.6, p = line.getPoint(t), way = line.getTangent(t), { x: width, y: top } = size.getPoint(t), s = t * line.getLength();
    for (let j = 0; j <= across; j++) {
      const v = (2 * j) / across - 1, u = v * width / 2, wander = (noise(s / 60, v * 3, 5) - 0.5) * 24;
      const x = p.x - way.z * u + way.x * wander, z = p.z + way.x * u + way.z * wander;
      const body = (1 - Math.abs(v) ** 5) * THREE.MathUtils.smoothstep(t, 0, 0.012), broken = 1 - 0.75 * THREE.MathUtils.smoothstep(t, 0.1, 0.4);
      // Crevasses open across the flow, wider and closer on the steep fall.
      const crack = Math.abs(2 * noise(u / 42 + 9, s / 21 + (u / 90) ** 2, 303) - 1), step = noise(u / 34, s / 27, 71);
      const y = THREE.MathUtils.lerp(land.height(x, z) - 6, top, body);
      positions.push(x, y + ((step - 0.5) * 15 - 13 * (1 - THREE.MathUtils.smoothstep(crack, 0.02, 0.45))) * body * broken, z);
      color.copy(ice).lerp(snow, THREE.MathUtils.smoothstep(crack + 0.5 * t, 0.12, 0.6));
      color.lerp(grit, 0.8 * THREE.MathUtils.smoothstep(Math.abs(v) + (step - 0.5) * 0.12, 0.8, 0.97) + 0.35 * THREE.MathUtils.smoothstep(noise(u / 23, s / 160, 12), 0.62, 0.8));
      colors.push(color.r, color.g, color.b);
      if (!i || !j) continue;
      const a = i * (across + 1) + j;
      indices.push(a, a - 1, a - across - 1, a - 1, a - across - 2, a - across - 1);
    }
  }
  const mesh = surface(positions, colors, indices, 0.6);
  mesh.material.flatShading = true;
  mesh.name = 'Glacier';
  mesh.userData.road = true;
  mesh.userData.range = 6000;
  c.root.add(mesh);
}
