import * as THREE from 'three';
import { fadePlants, thinLeafLighting } from '../../flora/lighting.js';
import { models } from '../../flora/wayside.js';
import { hash, noise, smooth } from '../../geology/surface.js';

// Jointed rocks on steep cuts. A ledge grows out from the existing slope,
// with a broken foot below it and one or two weathered partings in the face.
// Sections are [start, end, side, lower offset, upper offset, exposure].
export function* outcrops(c, set, sections) {
  const { route } = c, alpine = c.stage.id === 'furka';
  const base = alpine ? [0xc1beb8, 0xadb1ae, 0xb9b6b5, 0xc3bdb0] : [0x9ca29a, 0xaaa19b, 0xb0aaa5, 0x98958e];
  const tint = new THREE.Color();
  for (const [from, to, side, low, high, strength] of sections) {
    const pos = [], uv = [], colours = [], indices = [];
    const amount = Math.ceil((to - from) * (high - low) * 0.048);
    for (let i = 0; i < amount; i++) {
      if (!(i % 24)) yield;
      const pick = (n) => hash(i, from, n), d = from + (to - from) * pick(0);
      const off = low + (high - low) * pick(1), q = c.at(d, side * off);
      const mass = 0.66 * noise(d / 32, off / 15, 221) + 0.34 * noise(d / 11, off / 6, 247);
      if (mass < 0.3 || !c.free(q.x, q.z, 0.48)) continue;
      const depth = (0.94 + 3.43 * pick(2)) * strength, half = depth * (0.68 + 0.93 * pick(3));
      const front = c.at(d, side * (off - depth)), rear = c.at(d, side * (off + depth * 0.94));
      const rise = rear.y - front.y, p = route.project(q.x, q.z, d);
      if (rise < 0.53 || p.offset < p.width / 2 + half + depth + 1.8) continue;
      const bearing = -q.angle + (pick(4) - 0.5) * 0.54, sn = Math.sin(bearing), cs = Math.cos(bearing);
      const vigour = smooth(0, 7, Math.min(d - from, to - d)) * smooth(0.25, 0.65, mass);
      const top = q.y + vigour * (rise * 0.26 + 0.96 * pick(5)), bottom = front.y - depth * 0.75 - 0.7;
      const seam = 0.55 + 0.23 * pick(6), shear = (alpine ? -0.35 : 0.41) * depth;
      const dip = (alpine ? 0.12 : -0.19) + (pick(10) - 0.5) * 0.25;
      const recede = 0.28 + 0.45 * pick(11);
      const slate = base[Math.floor(pick(7) * base.length)], light = 0.82 + 0.24 * pick(8);
      const outline = [[-0.97, -0.26], [-0.71, -0.9], [0.42, -1.02], [1, -0.53], [0.77, 0.94], [-0.81, 0.87]];
      const ring = (t, inset) => outline.map(([a, b], k) => {
        const u = (a + 0.27 * (pick(k + 36) - 0.5)) * half * (1.15 - t * recede * 0.6) + t * shear;
        const v = (b * (0.69 + 0.49 * pick(k + 22)) + inset + recede * (t - 0.58)) * depth;
        const x = q.x + sn * u + side * cs * v, z = q.z - cs * u + side * sn * v;
        const y = bottom + t * (top - bottom) + u * dip + depth * (pick(30 + k) - 0.5) * 0.35;
        const level = low < 0 && t === 0 ? Math.min(y, route.heightAt(x, z, d) - 1.4) : y;
        return [x, level, z, u, v];
      });
      const face = (row, value, cap = false) => {
        const start = pos.length / 3;
        // Project on the dominant plane, including the sides of each rib.
        // A single longitudinal projection stretches the scan into stripes.
        const du = row[1][3] - row[0][3], dv = row[1][4] - row[0][4];
        const turn = Math.abs(dv) > Math.abs(du);
        const angle = dip * 2.3 + (pick(44) - 0.5) * 0.42;
        const sin = Math.sin(angle), cos = Math.cos(angle);
        tint.setHex(slate).multiplyScalar(light * value * (alpine ? 1.16 : 1));
        for (const [x, y, z, u, v] of row) {
          pos.push(x, y, z);
          colours.push(tint.r, tint.g, tint.b);
          const a = !cap && turn ? v : u, b = cap ? v : y;
          uv.push((a * cos + b * sin + q.x) / 5.3, (b * cos - a * sin + q.z) / 5.3);
        }
        // The local axes reverse between uphill sides of a switchback.
        for (let k = 2; k < row.length; k++)
          if (side > 0) indices.push(start, start + k, start + k - 1);
          else indices.push(start, start + k - 1, start + k);
      };
      let previous = ring(0, -0.07);
      const courses = pick(45) < 0.48
        ? [[seam, 0.06, 0.85], [seam + 0.009, 0.017, 0.74], [0.89, 0.08, 1], [1, 0.33, 0.97]]
        : [[seam, -0.05, 0.81], [0.83, 0.03, 1], [1, 0.22, 0.95]];
      for (const [t, inset, light] of courses) {
        const next = ring(t, inset);
        for (let j = 0; j < next.length; j++) {
          const k = (j + 1) % next.length;
          face([previous[j], previous[k], next[k], next[j]], light * (0.94 + 0.09 * pick(j + 14)));
        }
        previous = next;
      }
      face(previous, 0.78, true);
    }
    if (!indices.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, set.material('rock'));
    mesh.userData.road = true;
    mesh.userData.range = 1300;
    mesh.receiveShadow = true;
    c.root.add(mesh);
    yield;
  }
}

// Below a rock face, the scattered stones grade from coarse to fine and
// leave sheltered ledges for low scrub. Keep the drainage strip open.
export function* scree(c, plants, sections) {
  const { route } = c, alpine = c.stage.id === 'furka';
  const foliage = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  Object.assign(foliage.userData, { range: 315, cellSize: 106, understory: true });
  foliage.onBeforeCompile = (shader) => {
    fadePlants(shader, c, 'min(315., plantRange.y * 1.68)');
    thinLeafLighting(shader, 0.53);
  };
  const bloom = models[alpine ? 'alpenrose' : 'broom'][0].geometry;
  for (const [from, to, side, low, high] of sections) {
    if (low < 0) continue;
    const count = Math.ceil((to - from) * 0.67);
    for (let i = 0; i < count; i++) {
      const pick = (n) => hash(i, from, n), d = from + pick(50) * (to - from);
      if (!(i % 36)) yield;
      const drape = noise(d / 14, from, 736);
      const l = Math.min(7.6, low - 3) + pick(51) ** 1.62 * (high - 7);
      const { x, y, z } = c.at(d, side * l), p = route.project(x, z, d);
      if (p.offset < p.width / 2 + 3.1 || !c.free(x, z, 0.4)) continue;
      if (l < 15 && drape < 0.51 && pick(59) < 0.47) {
        const strength = (alpine ? 0.96 : 0.87) + 0.74 * pick(60);
        for (let j = 0; j < 3; j++) {
          const u = x + j * 0.95 * Math.cos(p.heading + d), v = z + j * 0.95 * Math.sin(p.heading + d);
          if (!c.free(u, v, 0.53) || route.project(u, v, d).offset < p.width / 2 + 2.4) continue;
          const h = strength * (0.72 + 0.44 * pick(61 + j));
          const tone = pick(65 + j) < 0.58 ? 0xffe6be : 0xe7f7d8;
          c.instance(bloom, foliage, u, route.heightAt(u, v, d) - 0.08, v, h * 1.33, h, h * 1.27, pick(69 + j) * 6.28, tone);
        }
      } else if (drape > 0.41 && pick(52) < (alpine ? 0.87 : 0.59)) {
        const size = 0.21 + 0.81 * pick(53) ** 2 + 0.34 * smooth(10, 23, l);
        const rock = pick(54) > 0.5 ? c.geos.boulder : c.geos.sculptedBoulderB;
        c.instance(rock, c.mats.stone, x, y - size * 0.22, z, size * 1.14, size * 0.65, size,
          pick(55) * Math.PI, alpine ? 0xadb0b3 : 0x969da0, -0.25, 0.32 * pick(56));
      } else if (drape > 0.21) {
        const height = (alpine ? 0.34 : 0.68) + pick(57) * (alpine ? 0.87 : 1.56);
        plants.card(pick(58) < 0.5 ? 'scrub0' : 'scrub1', x, y - 0.16, z, height, height * 1.65, alpine ? 0xa2ac73 : 0x99ac65);
      }
    }
  }
}
