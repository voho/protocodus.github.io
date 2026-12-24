import * as THREE from 'three';
import { pavementOffset } from '../../road-surface.js';
import { finishSteps } from '../construction.js';
import { hash } from './surface.js';

// Each drift follows one road margin. Material and density change between
// the open meadow, rocky cutting, and damp forest. Close-only spatial batches.
export function placeRoadDebris(ctx) {
  return finishSteps(placeRoadDebrisSteps(ctx));
}

export function* placeRoadDebrisSteps(ctx) {
  const { route, root } = ctx,
    cells = new Map();
  const surface = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  function patch(cell) {
    const id = Math.floor(cell / 60);
    if (!cells.has(id)) cells.set(id, { pos: [], col: [] });
    return cells.get(id);
  }
  const color = new THREE.Color();
  function triangle(batch, a, b, c, hex, shade = 1) {
    batch.pos.push(...a, ...b, ...c);
    color.setHex(hex);
    for (const f of [0.95, 1, 0.87])
      batch.col.push(color.r * shade * f, color.g * shade * f, color.b * shade * f);
  }
  function point(d, l) {
    const p = route.sample(d),
      cs = Math.cos(p.heading),
      sn = Math.sin(p.heading);
    const x = p.x + cs * l,
      z = p.z + sn * l;
    const h = Math.abs(l) <= p.width / 2 ? p.y + pavementOffset(p, l) + 0.061 : route.heightAt(x, z, p.distance) + 0.043;
    return [x, h, z];
  }
  const chips = [0x9e9e8d, 0xbdb39b, 0x89887c, 0x666969, 0xaca89c, 0x82837b];
  const litter = [0x987b4d, 0xb09d64, 0x776544, 0x635c40, 0x8c7147, 0x846037];
  for (let k = 0; k < Math.ceil(route.length / 4); k++) {
    if (!(k % 40)) yield;
    const d0 = k * 4,
      side = hash(k, 0, 104) > 0.5 ? 1 : -1;
    const sector = route.character(d0),
      wooded = sector > 0.145 && sector < 0.83;
    if (hash(k, 1, 104) > (wooded ? 0.66 : 0.37)) continue;
    const p = route.sample(d0);
    const spread = 0.23 + hash(k, 2, 104) * 0.96;
    const lane = side * (p.width / 2 + 0.08 + hash(k, 4, 104) * 1.37);
    const count = 4 + Math.floor(hash(k, 3, 104) * 18);
    const batch = patch(d0);
    for (let i = 0; i < count; i++) {
      const dist = d0 + (hash(k, i, 5) - 0.5) * 6.1;
      const lateral = lane + (hash(k, i, 6) - 0.5) * spread;
      const [x, y, z] = point(dist, lateral);
      const tau = hash(k, i, 25) * Math.PI * 2,
        ca = Math.cos(tau),
        sa = Math.sin(tau);
      const vertex = (u, h, v) => [x + u * ca - v * sa, y + h, z + u * sa + v * ca];
      const kind = hash(k, i, 29),
        size = hash(k, i, 9);
      if (wooded && kind > 0.48) {
        const w = 0.024 + size * 0.032,
          len = w * (2.7 + hash(k, i, 22));
        const ridge = vertex(0, w * 0.38, 0),
          a = vertex(-w, 0, -len * 0.12),
          b = vertex(0, w * 0.23, -len * 0.55);
        const c = vertex(w, w * 0.09, len * 0.06),
          e = vertex(0, w * 0.19, len * 0.56);
        const tone = litter[Math.floor(hash(k, i, 23) * litter.length)];
        triangle(batch, a, b, ridge, tone);
        triangle(batch, b, c, ridge, tone, 0.86);
        triangle(batch, c, e, ridge, tone, 0.88);
        triangle(batch, e, a, ridge, tone);
      } else if (wooded && kind < 0.09) {
        const w = 0.006 + size * 0.01,
          len = 0.16 + size * 0.38;
        const a = vertex(-w, 0.013, -len / 2),
          b = vertex(w, 0.013, -len / 2),
          c = vertex(w + 0.035, 0.023, len / 2);
        triangle(batch, a, b, c, 0x635546);
        triangle(batch, c, vertex(0.034 - w, 0.024, len / 2), a, 0x6c5d4c);
        triangle(
          batch,
          vertex(0.016, 0.023, 0),
          vertex(0.03, 0.025, 0.04),
          vertex(0.12, 0.018, 0.15),
          0x675645,
        );
      } else {
        const w = 0.018 + size ** 2 * 0.064,
          l = w * (0.71 + hash(k, i, 14) * 0.84);
        const a = vertex(-w, 0, -l * 0.7),
          b = vertex(w * 0.8, 0, -l),
          c = vertex(w, 0, l * 0.28);
        const e = vertex(-w * 0.73, 0, l),
          tip = vertex(w * 0.17, w * 0.61, -l * 0.11);
        const tone = chips[Math.floor(hash(k, i, 17) * chips.length)];
        triangle(batch, b, a, tip, tone);
        triangle(batch, c, b, tip, tone, 0.89);
        triangle(batch, e, c, tip, tone, 0.93);
        triangle(batch, a, e, tip, tone);
      }
    }
  }
  for (const { pos, col } of cells.values()) {
    if (!pos.length) continue;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    const mesh = new THREE.Mesh(geom, surface);
    mesh.receiveShadow = true;
    mesh.userData.road = true;
    mesh.userData.range = 43;
    root.add(mesh);
  }
}
