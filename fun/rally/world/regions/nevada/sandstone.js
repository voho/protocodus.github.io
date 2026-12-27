import * as THREE from 'three';
import { hash, noise } from '../../geology/surface.js';

// The same beds pass through several neighbouring rocks. Lay the grain down
// in world space so it keeps its scale across an arch, vertical wall or dome.
export function sandstone(c, material) {
  const patina = c.texture('geology/terrain-variation');
  patina.colorSpace = THREE.NoColorSpace;
  material.normalScale?.setScalar(0.72);
  material.customProgramCacheKey = () => 'nevada-sandstone';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.patina = { value: patina };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D patina;')
      .replace('#include <map_fragment>', `
        vec3 cliffPoint = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
        vec3 slope = cross(dFdx(cliffPoint), dFdy(cliffPoint));
        vec3 weights = slope * slope;
        weights /= max(dot(weights, vec3(1.)), 1.e-16);

        // Independent, oblique washes of iron and chalk. Bend the grain
        // through them so repeats cannot run up the face of a large dome.
        vec2 face = vec2(dot(cliffPoint, vec3(.81, .38, -.53)),
                         dot(cliffPoint, vec3(.27, -.75, -.61)));
        vec3 wash = texture2D(patina, face * .026).rgb;
        float bed = cliffPoint.y + .12 * cliffPoint.x - .08 * cliffPoint.z
                  + .42 * sin(.31 * cliffPoint.x + .17 * cliffPoint.z)
                  + .46 * (wash.g - .5);
        vec3 stone = vec3(cliffPoint.x, bed, cliffPoint.z) * .23 + (wash - .5) * .27;
        float pale = smoothstep(.28, 1.05, diffuseColor.g);
        diffuseColor.rgb *= texture2D(map, stone.zy).rgb * weights.x
                          + texture2D(map, stone.xz).rgb * weights.y
                          + texture2D(map, stone.xy).rgb * weights.z;
        vec3 chips = texture2D(patina, vec2(stone.x + stone.z, bed * .41) + wash.br * .19).rgb;
        float stain = smoothstep(.4, .75, .53 * wash.r + .47 * chips.b);
        float chalk = smoothstep(.56, .8, chips.g * .75 + wash.g * .25);
        vec3 iron = mix(vec3(.94, .53, .36), vec3(.97, .75, .61), pale);
        diffuseColor.rgb *= mix(vec3(1.), iron, stain) * (.90 + .19 * wash.b + .21 * chalk);

        // Thin, wind-cut laminae dissolve before they can shimmer.
        float resolved = 1. - smoothstep(.024, .12, fwidth(bed));
        float ripple = sin(bed * 21. + .8 * sin(bed * 9.)) + .55 * sin(bed * 36.);
        diffuseColor.rgb *= 1. + .087 * ripple * resolved;`);
  };
}

// A second, higher tier of rock joins the road cut to the crest. Each bench
// starts on the lower shoulder of the surveyed bank. The open desert between
// outcrops and the deep side of the road stay clear.
export function* escarpments(c, set) {
  const { route } = c;
  const wall = set.repeated('domeA', 1400), fin = set.repeated('fin', 1400), alcove = set.repeated('domeB', 1400);
  for (const [from, to, side, offset, spacing] of [
    [149, 540, -1, 25, 22], [167, 468, -1, 44, 33], [574, 776, 1, 32, 29],
    [702, 934, -1, 41, 28], [1145, 1270, 1, 45, 28], [1642, 1770, -1, 34, 29], [1770, 1932, -1, 48, 36],
    [2030, 2258, -1, 39, 31], [2150, 2225, 1, 49, 30], [2069, 2180, 1, 81, 32],
  ]) {
    for (let d = from; d < to; d += spacing) {
      const k = hash(d, side, 214), at = d + 6 * k, p = route.sample(at);
      const off = offset + 5 * hash(d, side, 215), spot = c.at(at, side * off);
      if (spot.y < p.y + 4) continue;
      const [put, wide, deep] = k < 0.41 ? [fin, 11, 3.6] : k < 0.68 ? [alcove, 12, 7.5] : [wall, 9, 6.5];
      const size = Math.min((off - 12) / deep, (1.7 + 1.7 * hash(d, side, 216)) * (offset < 30 ? 1 : 1.27));
      const angle = Math.PI / 2 - p.heading + (k < 0.5 ? Math.PI : 0) + 0.16 * (hash(d, side, 217) - 0.5);
      const stretch = 0.82 + 0.38 * hash(d, side, 218);
      // The bank wraps round tight turns. Check both ends of a long slab.
      const reach = 1.1 * deep * size + 8;
      if ([-1, 0, 1].some((i) => {
        const shift = i * size * wide * stretch;
        return route.project(spot.x + Math.cos(angle) * shift, spot.z - Math.sin(angle) * shift, d).offset < reach;
      })) continue;
      const floor = c.at(at, side * (off - deep * size * 0.82)).y;
      const tint = new THREE.Color(1.63, 1.49, 1.35).multiplyScalar(0.82 + 0.35 * hash(d, side, 219));
      put(spot.x, Math.min(spot.y, floor) - 1.4, spot.z, angle, { scale: size, stretch, tint });
    }
    yield;
  }
}

// The folded front of the ridge seen over the CCC cabins at the entrance.
// Positions follow the contour rather than the road around the tight bend.
// [rock, east, south, yaw, size, stretch along the ridge, embedment]
const entrance = [
  ['fin', 142, -43, 1.12, 2.71, 1.46, 3], ['domeB', 172, -66, 0.97, 3.16, 1.39, 2],
  ['domeA', 157, 113, 1.49, 3.14, 1.17, 5], ['domeB', 191, 131, 0.95, 4.12, 1.38, 6],
  ['domeB', -154, -18, 0.53, 1.48, 0.87, 2], ['fin', -171, -32, 0.36, 2.45, 0.92, 7],
  ['domeA', -193, -20, 2.74, 1.74, 1.35, 4], ['domeB', -207, -41, 1.25, 3.47, 1.16, 11],
  ['fin', -179, -57, 1.22, 3.13, 1.17, 9], ['domeA', -161, -64, 1.84, 2.66, 0.94, 10],
  ['fin', -232, -61, 0.55, 3.75, 1.19, 16], ['domeB', -203, -79, 1.64, 3.78, 1.08, 12],
  ['fin', -191, -92, 1.11, 3.51, 0.86, 13], ['domeA', -222, -108, 0.65, 3.34, 1.45, 14],
];

export function* headlands(c, set) {
  const put = {};
  for (const [name, x, z, angle, scale, stretch, depth] of entrance) {
    const tint = new THREE.Color(1.65, 1.45, 1.28).multiplyScalar(0.82 + 0.44 * hash(x, z, 220));
    (put[name] ??= set.repeated(name, 1400))(x, c.route.heightAt(x, z) - depth, z, angle, { scale, stretch, tint });
  }
  yield;
  // Silica Dome lies east of Rainbow Vista. The white slot walls frame the
  // final picnic area, leaving a gap toward the distant Muddy Mountains.
  for (const [name, x, z, angle, scale, stretch, depth] of [
    ['silica', 402, -2718, 2.45, 4.25, 1.27, 8], ['stripedA', 322, -2684, 0.61, 3.14, 1.24, 4],
    ['domeB', 437, -2640, 2.95, 3.68, 1.28, 5], ['stripedB', 360, -2617, 0.41, 3.56, 1.58, 4],
    ['slotFin', -40, -3202, 2.02, 1.71, 1.27, 4], ['slotFin', -24, -3180, 2.1, 2.13, 1.31, 5],
    ['slotFin', -433, -3711, 1.63, 2.16, 1.51, 4], ['slotFin', -451, -3724, 1.72, 2.94, 1.39, 6],
    ['kaolin', -431, -3690, 1.58, 1.63, 1.23, 3],
    ['slotFin', -578, -4163, 1.86, 2.47, 1.42, 4], ['slotFin', -563, -4172, 1.79, 2.9, 1.45, 5],
    ['slotFin', -776, -4338, 1.2, 2.37, 1.05, 4], ['kaolin', -792, -4358, 0.97, 2.7, 1.44, 3],
    ['slotFin', -762, -4536, 1.31, 1.91, 1.35, 3], ['whiteDome', -793, -4555, 1.12, 2.74, 1.28, 4],
    ['slotFin', -859, -4754, 1.84, 2.55, 1.26, 4], ['kaolin', -906, -4779, 1.68, 3.26, 1.35, 3],
    ['slotFin', -898, -4720, 1.71, 2.98, 1.18, 3], ['whiteDome', -882, -4707, 2.18, 2.04, 1.51, 3],
    ['kaolin', -714, -4743, 0.36, 2.55, 1.25, 4], ['slotFin', -736, -4794, 1.2, 2.34, 1.49, 4],
    ['whiteDome', -701, -4746, 0.94, 3.47, 1.22, 3],
  ]) {
    const tint = new THREE.Color(1.95, 1.84, 1.65).multiplyScalar(0.86 + 0.25 * hash(x, z, 224));
    (put[name] ??= set.repeated(name, 1400))(x, c.route.heightAt(x, z) - depth, z, angle, { scale, stretch, tint });
  }
  yield;
  // Lower, banded sandstone ribs fan out beyond Rainbow Vista. Keep the
  // foreground open so their profiles move against the limestone skyline.
  for (const [d, lateral, angle, scale] of [
    [2685, 144, 0.3, 3.1], [2938, -121, 1.42, 3.45], [3130, 170, 1.74, 2.36],
    [3330, 78, 1.14, 4.12], [3520, -152, 1.55, 3.76], [3950, 134, 1.96, 3.08],
    [4480, -122, 1.28, 2.9], [4710, 145, 1.48, 3.95], [5330, 95, 1.33, 2.84],
  ]) {
    const origin = c.at(d, lateral);
    for (let i = -2; i <= 2; i++) {
      const along = i * 7.6 * scale, across = i * i * scale * 1.12;
      const x = origin.x + Math.cos(angle) * along + Math.sin(angle) * across;
      const z = origin.z - Math.sin(angle) * along + Math.cos(angle) * across;
      if (c.route.project(x, z).offset < 54) continue;
      const t = hash(i, d, 221), white = d > 4280 && i < 1;
      const name = white ? (t > 0.54 ? 'kaolin' : 'whiteDome') : t > 0.72 ? 'domeB' : i % 2 ? 'stripedB' : 'stripedA';
      const tint = new THREE.Color(1.96, 1.78, 1.51).multiplyScalar(0.76 + 0.41 * t);
      (put[name] ??= set.repeated(name, 1400))(x, c.route.land.height(x, z) - scale, z, angle + i * 0.23, {
        scale: scale * (1.14 - 0.18 * Math.abs(i)), stretch: 1.41, tint,
      });
    }
    yield;
  }
}

// A broken apron of sharp fragments and small shrubs under the outcrops.
// Use the local grade to bed the patches, and leave the washes between them
// clear. These loose fragments are smaller than the solid roadside cobbles.
export function* fans(c, set) {
  const scree = set.repeated('talus', 185), shrub = set.repeated('creosote', 260, true), silver = set.repeated('brittlebush', 170, true);
  for (let d = 14; d < c.route.length; d += 5) {
    if (d % 80 < 5) yield;
    const p = c.route.sample(d);
    for (const side of [-1, 1]) {
      const off = side * (p.width / 2 + 2.2 + 13 * hash(d, side, 226) ** 2);
      const { x, y, z, angle } = c.at(d, off), patch = noise(x / 28, z / 31, 227);
      if (patch < 0.39 || c.route.project(x, z, d).offset < p.width / 2 + 2) continue;
      if (hash(d, side, 228) < patch) {
        const height = (u, v) => c.route.heightAt(x + Math.cos(angle) * u + Math.sin(angle) * v, z - Math.sin(angle) * u + Math.cos(angle) * v, d);
        const pitch = Math.atan2(height(0, -1) - height(0, 1), 2), roll = Math.atan2(height(1, 0) - height(-1, 0), 2);
        if (Math.abs(roll) < 0.78) scree(x, y, z, angle, { pitch, roll, scale: 0.64 + 0.67 * hash(d, side, 229), tint: d < 2450 ? 0xf3c3a7 : 0xfff0d7 });
      }
      if (patch < 0.61 || !c.free(x, z, 0.76)) continue;
      const small = hash(d, side, 230) < 0.64;
      (small ? silver : shrub)(x, y - 0.06, z, hash(d, side, 231) * 6.28, {
        scale: 0.55 + 0.63 * hash(d, side, 232), tint: small ? 0xf1edd4 : 0xf6e6c6,
      });
    }
  }
}

// Shattered shelves just below the bedrock. Their long axis follows the
// contour, leaving the level sand of the gullies open between them.
export function* shelves(c, set) {
  const put = set.repeated('ledge', 450), { route } = c;
  for (const [from, to] of [[152, 1085], [1480, 2480], [2610, 3070], [3520, 3870], [4130, 5240]]) {
    for (let d = from; d < to; d += 7) {
      if ((d - from) % 70 === 0) yield;
      for (const side of [-1, 1]) {
        const offset = 19 + 79 * hash(d, side, 261) ** 1.65;
        const { x, y, z } = c.at(d, side * offset);
        if (noise(x / 33, z / 48, 262) < 0.39 || !c.free(x, z, 0.2) || route.project(x, z).offset < 19) continue;
        const h = (a, b) => route.heightAt(x + a, z + b, d);
        const dx = (h(2, 0) - h(-2, 0)) / 4, dz = (h(0, 2) - h(0, -2)) / 4;
        const grade = Math.hypot(dx, dz);
        if (grade < 0.18 || grade > 1.2) continue;
        const scale = 0.75 + 1.35 * hash(d, side, 263);
        put(x, y - 0.44 * scale, z, Math.atan2(dx, dz) + (hash(d, side, 264) - 0.5) * 0.42, {
          scale, stretch: 1.36, pitch: -Math.atan(grade) * 0.77,
          tint: new THREE.Color(1.34, 1.17, 1.14).multiplyScalar(0.82 + 0.41 * hash(d, side, 265)),
        });
      }
    }
  }
}
