import * as THREE from 'three';
import { grassSurfaceSteps } from '../../grass-surface.js';
import { hash, smooth } from '../../geology/surface.js';
import { models } from './models.js';

// The customs path comes in from the cliff at a few of the roadside
// access points. Low chestnut stakes protect the more fragile heath.
const trail = [
  [[3120,-46],[3178,-22],[3210,-16],[3241,-7.2],[3269,-8.8],[3297,-18],[3335,-51]],
  [[3418,-44],[3440,-22],[3473,-14],[3506,-8.1],[3559,-7.6],[3592,-17],[3620,-28],[3650,-47]],
  [[3750,-49],[3810,-22],[3850,-13],[3886,-6.8],[3907,-9.6],[3933,-23],[3996,-61]],
  [[4210,-51],[4280,-24],[4308,-13],[4335,-7.6],[4375,-8.8],[4396,-14],[4422,-46]],
  [[4616,-45],[4665,-23],[4700,-19],[4739,-8.1],[4770,-7.8],[4807,-22],[4830,-42]],
  [[5184,-52],[5210,-26],[5240,-16],[5276,-12],[5330,-9.4],[5382,-18],[5404,-45]],
  [[5414,-49],[5482,-20],[5515,-13],[5537,-8.5],[5576,-8.2],[5614,-12],[5642,-26],[5668,-43]],
];

export function* sentier(c, set) {
  const { route } = c, stake = set.repeated('stake', 320), sign = set.repeated('waymark', 270);
  const routes = [];
  for (const [j, chain] of trail.entries()) {
    const curve = new THREE.CatmullRomCurve3(chain.map(([d, l]) => {
      const p = c.at(d, l);
      return new THREE.Vector3(p.x, 0, p.z);
    }));
    const length = curve.getLength(), n = Math.round(length / 3.2);
    const points = curve.getSpacedPoints(n * 5);
    routes.push(points);
    let last, rope = false;
    for (let i = 0; i <= n; i++) {
      const p = points[i * 5], tangent = curve.getTangentAt(i / n), where = route.project(p.x, p.z);
      const x = p.x - tangent.z * 1.12, z = p.z + tangent.x * 1.12;
      const y = route.heightAt(x, z, where.distance);
      if (last) {
        c.drives.push({ a: points[i * 5 - 5], b: p, radius: 0.83 });
        const fenced = where.offset < (j % 2 ? 11 : 9.7) && where.offset > 6.2;
        if (fenced) {
          const dx = x - last.x, dz = z - last.z, dy = y - last.y, run = Math.hypot(dx, dz);
          stake((last.x + x) / 2, (last.y + y) / 2, (last.z + z) / 2, Math.atan2(-dz, dx),
            { roll: Math.atan2(dy, run), stretch: Math.hypot(run, dy) / 3.2 });
        } else if (rope) {
          // A run has one more post than lengths of rope.
          set.frame(last.x, last.y, last.z).rod('paintedWood', 0x8e8266, [0, -0.5, 0], [0, 0.84, 0], 0.062, 0.048, 6, 320);
        }
        rope = fenced;
      }
      last = { x, y, z };
    }
    const [d, off] = chain[3], marker = c.at(d, off - 1.14);
    sign(marker.x, marker.y, marker.z, marker.angle + 0.31);
    yield;
  }

  // Register at the same time as the other paths. Drape the narrow strip on
  // actual terrain triangles as soon as the coast and its relief are ready.
  const coastline = c.afterTerrain;
  c.afterTerrain = function* () {
    if (coastline) yield* coastline();
    const ground = yield* grassSurfaceSteps(c);
    const material = new THREE.MeshLambertMaterial({
      map: c.texture('geology/sand-grit'), vertexColors: true, transparent: true,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    for (const steps of routes) {
      const pos = [], uv = [], colours = [], indices = [];
      for (let i = 0; i < steps.length; i++) {
        const a = steps[Math.max(0, i - 1)], b = steps[Math.min(steps.length - 1, i + 1)], p = steps[i];
        const dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz);
        const width = 0.79 + 0.17 * hash(i, 2, 0), fade = smooth(0, 21, Math.min(i, steps.length - 1 - i));
        for (let j = -2; j <= 2; j++) {
          const across = j * width * 0.5;
          const x = p.x - dz * across / run, z = p.z + dx * across / run;
          pos.push(x, ground(x, z) + 0.027, z);
          uv.push(x * 0.42, z * 0.42);
          colours.push(4.2, 3.2, 2.64, (Math.abs(j) === 2 ? 0 : 0.95) * fade);
          if (i && j > -2) {
            const k = pos.length / 3 - 1;
            indices.push(k - 6, k - 5, k, k - 6, k, k - 1);
          }
        }
        if (!(i % 80)) yield;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 4));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      mesh.userData.road = true;
      mesh.userData.range = 360;
      c.root.add(mesh);
    }
  };

  // Low remnants of the wartime aerial stations, half buried in the moor.
  for (const [name, d, offset, turn] of [['watchHouse', 3994, 22, 0.62], ['footing', 5090, -19, 0.38]]) {
    const p = c.at(d, offset);
    const f = set.frame(p.x, p.y, p.z, p.angle - Math.sign(offset) * Math.PI / 2 + turn);
    f.model(models[name]);
    f.reserve(0, 0, name === 'watchHouse' ? 3.75 : 1.84, 2.4);
    if (name === 'watchHouse') {
      f.quad('ivy', 0xe7dcb1, [-3.8, -0.4, 2.61], [-1.76, -0.4, 2.61], [-1.76, 1.74, 2.61], [-3.8, 1.74, 2.61], 1, 1, 210);
    }
  }
  // Pink sandstone shelves at exposed points, low enough to leave the view
  // through a bend clear. Their common dip distinguishes them from erratics.
  const stone = set.repeated('granite', 420);
  for (const [d, side, count] of [[3156,1,7],[3370,-1,6],[3504,1,5],[3712,1,9],[4036,-1,8],[4200,1,9],
    [4388,-1,6],[4542,1,5],[4633,-1,9],[4848,1,8],[5026,-1,6],[5194,1,9],[5290,1,5],[5481,-1,8]]) {
    for (let i = 0; i < count; i++) {
      const pick = (n) => hash(d, i, n);
      const p = c.at(d + (pick(1) - 0.5) * 23, side * (11.4 + 8.6 * pick(2)));
      if (!c.free(p.x, p.z, 1.23)) continue;
      const scale = 0.61 + 0.72 * pick(3);
      stone(p.x, p.y - scale * 0.61, p.z, p.angle + 0.85 + 0.32 * pick(4), {
        scale, stretch: 1.1 + 0.78 * pick(5), roll: 0.12 + 0.1 * pick(6), tint: pick(7) < 0.55 ? 0xe0c6b8 : 0xc3b7c8,
      });
    }
    yield;
  }
}
