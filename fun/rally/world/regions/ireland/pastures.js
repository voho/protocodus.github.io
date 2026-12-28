import * as THREE from 'three';
import { CLOVER, HAY, hash } from '../../geology/surface.js';
import { models } from './models.js';

// Road station, signed setback, number of animals and half-length of the
// group along the contour. The smaller hill sheep fit the higher strips.
// Leave the rock faces and the stream between the farms entirely open.
const fields = [
  [99, 14, 9, 15], [232, 15, 11, 16], [246, 40, 6, 12], [339, 14, 18, 21],
  [448, -14, 8, 19, 'dairy'], [481, 15, 15, 25],
  // Fahan. A second knot of ewes grazes farther uphill behind the byre.
  [1274, 13, 12, 19], [1296, 27, 8, 12], [1344, 49, 10, 15], [1401, -14, 9, 26, 'red'],
  [1474, 13, 11, 13], [1602, 14, 7, 17, 'dairy'], [1670, 15, 16, 23],
  [1733, -14, 6, 20, 'black'], [1862, -13, 14, 21], [1915, 14, 7, 18, 'dairy'],
  [1982, 14, 18, 23], [2112, 11, 8, 13], [2197, 14, 11, 17],
  // The headland ends and the smallholdings return near Coumeenoole.
  [3665, 15, 12, 16], [3709, 13, 8, 12], [3892, -14, 8, 20, 'dairy'],
  [3939, -12, 13, 16], [4021, 16, 9, 15], [4077, 42, 9, 15], [4130, -13, 6, 19, 'red'],
  [4176, 14, 13, 19], [4281, -13, 7, 17, 'black'], [4454, 15, 9, 13],
  [4513, 13, 7, 14], [4613, -13, 8, 18, 'dairy'], [4672, -13, 15, 21],
  [4739, -17, 9, 15], [4998, -14, 14, 22], [5010, 47, 11, 23],
  [5113, -12, 9, 16], [5163, -13, 5, 13, 'red'],
];

// Fit the four feet to the rendered triangles. Reject a spot where an
// abrupt change of slope would leave a hoof hanging above the grass.
function footing(ground, x, z, angle, scale, cow) {
  const a = Math.sin(angle) * scale, b = Math.cos(angle) * scale;
  const foot = (u, v) => ground(x + b * u + a * v, z - a * u + b * v);
  const w = cow ? .2 : .155, front = cow ? .63 : .38, rear = cow ? -.81 : -.33;
  const fl = foot(-w, front), fr = foot(w, front), bl = foot(-w, rear), br = foot(w, rear);
  const rise = (fl + fr - bl - br) / (2 * scale * (front - rear));
  const across = (fr + br - fl - bl) / (4 * scale * w);
  if (Math.hypot(rise, across) > (cow ? .24 : .43) || Math.abs(fl + br - fr - bl) > .09) return;
  const y = (fl + fr) * .5 - rise * front * scale;
  if (Math.abs(y - ground(x, z)) > .07) return;
  const pitch = -Math.atan(rise), roll = Math.atan(across * Math.cos(pitch));
  // Leave the grazing muzzle clear of the uphill face of a bank.
  const muzzle = cow ? 1.3 : .81;
  if (foot(0, muzzle * Math.cos(pitch)) > y - muzzle * scale * Math.sin(pitch) + .038) return;
  return { y, pitch, roll };
}

// The first band of the procedural pattern in cattle.js has Friesian markings.
const coats = { dairy: [0, .62], red: [.62, .23], black: [.85, .15] };

// The two Blender poses share a material. The lowered muzzle sits beyond
// the front feet, while a raised head turns higher up the shoulder. Keep
// each little sweep about the neck, with the same motion in the sun pass.
const browse = `
  uniform float seconds;
  void browse(inout vec3 p, inout vec3 n) {
    float up = smoothstep(.41, .81, p.y);
    float neck = mix(smoothstep(.55, .66, p.z), smoothstep(.39, .59, p.z + .35 * (p.y - .71)), up);
    if (neck <= 0.) return;
    float phase = fract(dot(instanceMatrix[3].xz, vec2(.29, .47)));
    float t = seconds + 37. * phase;
    float lift = neck * (.022 * sin(t * 3.7) + .17 * smoothstep(.56, .93, sin(t * .74)));
    float glance = neck * (.18 + .17 * up) * sin(t * .81 + .47 * sin(t * 1.91));
    vec2 s = sin(vec2(lift, glance)), b = cos(vec2(lift, glance));
    mat2 nod = mat2(b.x, -s.x, s.x, b.x), turn = mat2(b.y, -s.y, s.y, b.y);
    p.yz = vec2(.56, .37) + nod * (p.yz - vec2(.56, .37));
    p.xz = vec2(0., .37) + turn * (p.xz - vec2(0., .37));
    n.yz = nod * n.yz;
    n.xz = turn * n.xz;
  }`;

function sheepMaterial(c, set) {
  const fleece = set.material('leaf').clone();
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  Object.assign(fleece.userData, { range: 285, cellSize: 160, treeDepth: depth });
  fleece.defines = { STAGE_PEOPLE: '' };
  function pose(shader, shadow) {
    shader.uniforms.seconds = c.windTime;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + browse);
    if (!shadow) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 posed = position; browse(posed, objectNormal);')
        .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    } else {
      shader.vertexShader = shader.vertexShader
        .replace('#include <begin_vertex>', 'vec3 transformed = position, unused = vec3(0.); browse(transformed, unused);');
    }
  }
  fleece.onBeforeCompile = shader => pose(shader, false);
  depth.onBeforeCompile = shader => pose(shader, true);
  fleece.customProgramCacheKey = () => 'hill-sheep';
  depth.customProgramCacheKey = () => 'hill-sheep-depth';
  fleece.addEventListener('dispose', () => depth.dispose());
  return fleece;
}

export function pastures(c, set) {
  const fleece = sheepMaterial(c, set);
  const { route } = c, { land } = route;
  // Called with the cattle pass once the terrain, gates, drives and bales
  // are in place, while the two sheep models can still join the batches.
  return function* graze() {
    const groups = new Map();
    for (const [d, lateral, count, spread, breed] of fields) {
      const centre = c.at(d, lateral);
      const { parcel, kind } = route.fieldAt(centre.x, centre.z, d);
      if (!parcel || (kind !== CLOVER && kind !== HAY)) continue;
      const taken = groups.get(parcel) ?? [];
      groups.set(parcel, taken);
      const herd = [], cow = Boolean(breed), turn = hash(d, 1, 839) * Math.PI * 2;
      const a = Math.sin(centre.angle), b = Math.cos(centre.angle);
      for (let i = 0; i < count * 7 && herd.length < count; i++) {
        const pick = (n) => hash(d, i, 966 + n), mother = herd.at(-1);
        const young = Boolean(mother && !mother.young && pick(1) < (cow ? .24 : .33));
        const spacing = (cow ? 3.2 : 1.57) * (1 + pick(2) * .5);
        const along = young ? Math.sin(pick(3) * 6.28) * spacing : (pick(4) + pick(5) - 1) * spread;
        const across = young ? Math.cos(pick(3) * 6.28) * spacing : (pick(6) + pick(7) - 1) * (cow ? 11 : 9);
        const near = young ? mother : centre;
        const x = near.x + b * across - a * along, z = near.z - a * across - b * along;
        const scale = ((young ? .61 : .93) + .16 * pick(8)) * (breed === 'black' ? .92 : 1);
        const reach = scale * (cow ? 1.72 : .85);
        if (land.depth(parcel, x, z) < reach + 1.4 || !c.free(x, z, reach + .32)) continue;
        const p = route.project(x, z, d);
        if (p.offset < p.width / 2 + reach + 4.25 || land.trees(x, z) > .24 || c.shadeAt(x, z) > .13) continue;
        const angle = young ? mother.angle + (pick(9) - .5) * 1.84 : turn + (pick(9) - .5) * (cow ? 2.45 : 4.9);
        const cx = x + Math.sin(angle) * .2 * reach, cz = z + Math.cos(angle) * .2 * reach;
        if (taken.some(q => (q.cx - cx) ** 2 + (q.cz - cz) ** 2 < (q.reach + reach) ** 2)) continue;
        const feet = footing(c.drivingGround, x, z, angle, scale, cow);
        if (!feet || feet.y < land.lake + 4) continue;
        const animal = { x, z, ...feet, angle, scale, young };
        if (cow) {
          const [base, span] = coats[breed];
          animal.coat = base + span * pick(10);
        } else {
          const model = pick(10) < (young ? .74 : .33) ? models.ewe : models.grazer;
          const tint = young ? 0xfffcf4 : pick(11) < .35 ? 0xe7d9c6 : 0xf6f1e8;
          c.instance(model[0].geometry, fleece, x, feet.y, z, scale, scale, scale, angle, tint, feet.pitch, feet.roll);
        }
        herd.push(animal);
        taken.push({ cx, cz, reach });
      }
      if (cow && herd.length) yield { d, herd };
    }
  };
}
