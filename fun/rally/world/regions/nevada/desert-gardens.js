import * as THREE from 'three';
import { hash } from '../../geology/surface.js';
import { models } from './models.js';

// Turn the head occasionally. The feet and heavy tail stay planted on
// the horizontal crown of the slab. Cold or wet, they stay in crevices.
function chuckwallas(c) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.name = 'Chuckwalla';
  Object.assign(mat.userData, { range: 62, cellSize: 64 });
  mat.onBeforeCompile = shader => {
    shader.uniforms.baskingTime = c.windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float baskingTime;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float t = baskingTime + instanceMatrix[3].x * .27;
        float lift = smoothstep(.62, .92, sin(t * 1.49));
        float neck = smoothstep(.036, .081, position.z);
        float a = neck * lift * (.39 * sin(.76 * t));
        mat2 head = mat2(cos(a), sin(a), -sin(a), cos(a));
        objectNormal.xz = head * objectNormal.xz;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.xz = head * (transformed.xz - vec2(0., .036)) + vec2(0., .036);
        transformed.y += .011 * neck * lift;`);
  };
  c.animations.push((time, camera, sky) => { mat.visible = sky === 'day' || sky === 'dusk'; });
  return (x, y, z, angle, scale) => {
    for (const { geometry } of models.chuckwalla)
      c.instance(geometry, mat, x, y, z, scale, scale, scale, angle);
  };
}

// A few exposed ledges on the inside of the washes. Colonies of fallen
// cholla joints grow around the same stony pockets, with open sand between.
export function* desertGardens(c, set) {
  const slab = set.repeated('baskingRock', 230), cobble = set.repeated('cobble', 200);
  const cholla = set.repeated('cholla', 170, true), cactus = set.repeated('cactus', 170, true);
  const bask = chuckwallas(c), { route } = c;
  const clear = ({ x, z }, d, r) => {
    const p = route.project(x, z, d);
    return p.offset > p.width / 2 + 1.72 + r && c.free(x, z, r)
      && !route.obstacles.some(o => (o.x - x) ** 2 + (o.z - z) ** 2 < (o.radius + r) ** 2);
  };
  // Signed metres along the stage, positive on the right.
  for (const spot of [121, -227, 348, -474, -731, 819, -982, 1107, -1196, 1432, 1640, -1806, -1876,
    2045, 2113, -2226, -2457, 2538, 2783, -2944, 3091, -3204, 3337, -3551, -3656, 3831, -3979,
    4077, -4264, 4342, -4531, 4660, -4801, 4919, 5018, -5211, 5320]) {
    const side = Math.sign(spot), seed = Math.abs(spot);
    const rand = k => hash(seed, k, 716);
    const size = .84 + rand(0) * .5;
    for (const shift of [0, -2.7, 3.8, -6.2]) {
      const d = seed + shift, p = route.sample(d);
      const l = side * (p.width / 2 + 2.98 + rand(1) * 1.54);
      const { x, y, z } = c.at(d, l);
      if (!clear({ x, z }, d, .86 * size)) continue;
      if (Math.abs(c.at(d, l + .8).y - c.at(d, l - .8).y) > .54) continue;
      const yaw = Math.PI / 2 - p.heading + (rand(2) - .5) * 1.42;
      const tint = d > 4300 ? 0xfff3e7 : rand(3) > .5 ? 0xffd0af : 0xf6e6db;
      slab(x, y, z, yaw, { scale: size, tint });
      route.obstacles.push({ x, z, radius: .66 * size });
      c.reservations.push({ x, z, sx: .87 * size, sz: .87 * size });
      if (rand(4) < .53) {
        const facing = yaw + (rand(5) < .5 ? 1 : -1) * 1.57 + (rand(6) - .5) * .42;
        bask(x + Math.sin(facing) * .069, y + .68 * size, z + Math.cos(facing) * .069, facing, .91 + .21 * rand(7));
      }
      break;
    }
    const count = 6 + rand(8) * 14;
    for (let i = 0; i < count; i++) {
      const n = 9 + i * 6, d = seed + (rand(n) - .5) * 22;
      const l = side * (route.sample(d).width / 2 + 2.5 + rand(n + 1) ** 2 * 9.5);
      const { x, y, z } = c.at(d, l);
      const kind = rand(n + 2), pebble = kind < .54;
      const scale = pebble ? .073 + .2 * rand(n + 3) : .59 + .73 * rand(n + 3);
      const r = (pebble ? 1.5 : .41) * scale;
      if (!clear({ x, z }, d, r)) continue;
      const add = pebble ? cobble : kind < .87 ? cholla : cactus;
      add(x, y - .045, z, rand(n + 4) * 6.28, { scale, tint: rand(n + 5) > .48 ? 0xffebce : 0xffffff });
      if (!pebble) c.reservations.push({ x, z, sx: r, sz: r });
    }
    yield;
  }
}
