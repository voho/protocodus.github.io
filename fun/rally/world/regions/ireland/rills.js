import * as THREE from 'three';
import { weather } from '../../daylight.js';
import { hash, smooth } from '../../geology/surface.js';

// Keep the banks in register with the carved stream. On Mount Eagle it is
// the steep feeder above the ford, at Gletsch the wider infant Rhône.
export function* rills(c, plants) {
  for (const w of c.route.brook.channels)
    if (!w.pond) yield* dressRill(c, plants, w);
}

function* dressRill(c, plants, { stations, distance, parapet }) {
  const { route } = c;
  const alpine = c.stage.id === 'furka';
  const pos = [], uv = [], froth = [], indices = [];
  let previous = -1;
  for (let i = 1; i < stations.length - 1; i++) {
    if (!(i % 12)) yield;
    const q = stations[i], a = stations[i - 1], b = stations[i + 1];
    if (Math.abs(q.l) < 6.8 || q.fade < 0.1) {
      previous = -1;
      continue;
    }
    const len = b.arc - a.arc, dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
    const flow = smooth(0.025, 0.25, (a.y - b.y) / len) * q.fade;
    // White water winds between rock steps on the steeper reaches. Leave
    // the whole width of the bed visible through the quieter pools.
    const start = pos.length / 3;
    const centre = 0.23 * Math.sin(q.arc * 0.49), width = 0.42 + 0.2 * hash(i, 9);
    for (const side of [-1, 0, 1]) {
      const across = (centre + side * width) * q.width;
      pos.push(q.x - dz * across, q.y + 0.032 + flow * (0.03 + 0.13 * hash(i, side, 7)), q.z + dx * across);
      uv.push(across, q.arc);
      froth.push(side ? 0 : flow);
    }
    if (previous !== -1) for (let k = 0; k < 2; k++) {
      const p = previous + k, j = start + k;
      indices.push(p, p + 1, j, j, p + 1, j + 1);
    }
    previous = start;
    const count = Math.ceil((b.arc - q.arc) / (alpine ? 3.2 : 1.65));
    for (let n = 0; n < count; n++) for (const side of [-1, 1]) {
      const pick = (j) => hash(i, side * (n + 1), j);
      const t = (n + pick(1)) / count, centreX = q.x + (b.x - q.x) * t, centreZ = q.z + (b.z - q.z) * t;
      const stone = pick(2) < (alpine ? 0.65 : 0.86) && (!parapet || pick(11) > .46);
      const across = side * (q.width + (stone ? -0.5 + 2.15 * pick(3) : 1.25 + 2.5 * pick(3)));
      const x = centreX - dz * across, z = centreZ + dx * across;
      const p = route.project(x, z, distance + q.s);
      if (p.offset < p.width / 2 + 4.65) continue;
      const y = route.heightAt(x, z, p.distance);
      if (stone) {
        const size = ((alpine ? 0.39 : 0.3) + pick(4) ** 2 * 0.93 + flow * 0.3) * (parapet ? .7 : 1);
        const tint = Math.abs(across) < q.width + 0.2 ? 0x72787e : alpine ? 0xbcc4cc : 0x8e959c;
        c.instance(pick(5) < 0.5 ? c.geos.boulder : c.geos.sculptedBoulderB, c.mats.stone, x, y - 0.09, z,
          size * 1.33, size * (0.71 + pick(6) * 0.6), size, Math.atan2(-dz, dx) + pick(7) - 0.5, tint);
      } else if (p.offset > 16 && pick(5) < 0.31 && c.free(x, z, 0.7)) {
        plants.tree(x, z, alpine ? 'hazel' : 'willow', 2.2 + 2 * pick(6), 1.3, 0x98b080, p);
      }
      const offset = side * (q.width + 1.19 + pick(8) * 1.13), h = (stone ? 0.62 : 0.91) + pick(9) * 0.69;
      const u = centreX - dz * offset, v = centreZ + dx * offset;
      plants.card(pick(10) < 0.54 ? 'scrub0' : 'scrub1', u, route.heightAt(u, v, p.distance) - 0.08, v, h, h * 1.72, 0xa2b573);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('froth', new THREE.Float32BufferAttribute(froth, 1));
  geo.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({ map: c.texture('geology/terrain-variation'), transparent: true, depthWrite: false });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.seconds = c.windTime;
    shader.uniforms.foamLight = weather.air;
    shader.vertexShader = 'attribute float froth; varying float rush;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n rush = froth;');
    shader.fragmentShader = 'uniform vec3 foamLight; uniform float seconds; varying float rush;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      vec2 uv = vMapUv * vec2(.37, .1);
      float streak = texture2D(map, uv - vec2(.01, .16) * seconds).r;
      float crest = texture2D(map, uv * vec2(.53, 2.6) - vec2(-.02, .44) * seconds).g;
      diffuseColor = vec4(foamLight * 1.7, rush * smoothstep(.7, 1.28, streak + crest));
    `);
  };
  mat.customProgramCacheKey = () => 'upland-riffles';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 1.6;
  mesh.userData.range = 580;
  c.root.add(mesh);
}
