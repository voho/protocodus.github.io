import * as THREE from 'three';
import { weather } from '../daylight.js';
import { roadsideEnvironment } from '../roadside-probes.js';
import { models } from './vehicles.js';

// Half-width, half-length, half-track, half-wheelbase in metres.
const chassis = {
  hatch: [.91, 2.025, .764, 1.275],
  estate: [.94, 2.325, .788, 1.397],
  pickup: [1.025, 2.625, .855, 1.591],
};

function finish(c, slot, near) {
  const finishes = c.carFinishes ??= new Map();
  const key = slot + (near ? '/detail' : '');
  if (!finishes.has(key)) {
    const [roughness, metalness] = slot === 'paint' ? [.31, .29] : slot === 'glass' ? [.13, .32] : [.55, .19];
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness });
    if (slot === 'paint' || slot === 'glass') {
      // Use the car's surroundings for the horizon in the glass and clear
      // coat. Sample adjacent probes smoothly, once per vertex for the
      // blend, so the cars can still share materials and instance batches.
      c.roadsideReflections ??= c.texture('../cars/roadside-reflections', true);
      m.envMapIntensity = slot === 'glass' ? 1.24 : .93;
      m.onBeforeCompile = shader => {
        shader.uniforms.uAir = weather.air;
        shader.uniforms.roadsideAtlas = { value: c.roadsideReflections };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vProbe;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            float cell = clamp(-instanceMatrix[3].z / 180., 0., 14.999);
            vProbe = vec3(floor(cell), floor(cell)+1., fract(cell));`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vProbe;')
          .replace('#include <envmap_physical_pars_fragment>', roadsideEnvironment('vProbe'));
      };
    }
    Object.assign(m.userData, { range: near ? 98 : 265, cellSize: 128 });
    finishes.set(key, m);
  }
  return finishes.get(key);
}

// Face +z in the parking space. A paved terrace may already have a
// level surface, a gravel pull-off usually needs four contact samples.
export function parkCar(c, f, { model = 'hatch', colour = 0x44597e, level = false, heightAt } = {}) {
  const [w, l, a, b] = chassis[model];
  const { x, y, z } = f.map([0, 0, 0]);
  for (const u of [-w, w]) {
    for (const v of [-l, 0, l]) {
      const point = f.map([u, 0, v]);
      const road = c.route.project(point.x, point.z);
      if (road.offset < road.width / 2 + .7) return false;
    }
  }
  function contact(u, v) {
    if (level) return y;
    const point = f.map([u, 0, v]);
    return (heightAt ?? c.route.heightAt)(point.x, point.z);
  }
  const lf = contact(-a, b), rf = contact(a, b), lr = contact(-a, -b), rr = contact(a, -b);
  const slope = (lf + rf - lr - rr) / (4 * b), cross = (rf + rr - lf - lr) / (4 * a);
  const twist = Math.abs(lf + rr - lr - rf) / 4;
  if (Math.hypot(slope, cross) > .25 || twist > .09) return false;
  const h = (lf + rf + lr + rr) / 4 - .014 - twist * .55;
  for (const { geometry, slot, reach } of models[model]) {
    c.instance(geometry, finish(c, slot, reach === 'near'), x, h, z, 1, 1, 1, f.angle,
      slot === 'paint' ? colour : 0xffffff, -Math.atan(slope), Math.atan(cross));
  }
  const space = f.reserve(0, 0, w + .29, l + .21);
  space.lawn = true;
  c.skylight.cover(x, z, space.sx, space.sz, h + 1.22);
  for (const v of [-l + w, 0, l - w]) {
    const p = f.map([0, 0, v]);
    c.route.obstacles.push({ x: p.x, z: p.z, radius: w });
  }
  return true;
}
