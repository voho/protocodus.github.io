import * as THREE from 'three';
import { pavementDistance } from '../../road-surface.js';
import { fieldMargins } from '../grass-surface.js';
import { CLOVER, HAY, HEATH, OLIVE, RICE, STUBBLE, VINE, WHEAT, YARD, hash, noise } from '../geology/surface.js';
import { fadePlants, thinLeafLighting } from './lighting.js';
import { models } from './wayside.js';

// Colonies, not a row of isolated plants at a fixed setback. Each rule
// chooses a species for one patch. Individual roots still have to pass the
// ground, crop, road and access checks below.
const habitats = {
  czech: {
    choose: ({ cover, wet }, p) => cover > .45 || wet > .72 ? 'bracken' : p.offset < 13 ? 'oxeyes' : null,
    scale: 1.18,
  },
  iowa: {
    choose: ({ cover }, p, roll) => cover > .5 ? 'bracken' : roll < .62 ? 'rudbeckia' : 'oxeyes',
    scale: 1.22,
  },
  furka: {
    choose: (_, p, roll) => roll < .58 ? 'alpenrose' : 'oxeyes',
    scale: .88,
    width: 23,
  },
  alsace: {
    choose: ({ cover }, p, roll) => cover > .45 ? 'bracken' : roll < .42 ? 'poppies' : 'oxeyes',
    allow: (crop) => crop.kind === VINE && crop.weight < .7,
  },
  andalusia: {
    choose: (_, p, roll) => roll < .35 ? 'broom' : roll < .66 ? 'rockrose' : 'needlegrass',
    allow: (crop) => crop.kind === OLIVE && crop.weight < .6,
    width: 29,
    scale: 1.28,
    spacing: 2.4,
  },
  provence: {
    choose: ({ cover }, p, roll) => cover > .56 ? null : roll < .48 ? 'rockrose' : roll < .78 ? 'needlegrass' : 'broom',
    scale: 1.17,
    spacing: 2.7,
  },
  tuscany: {
    choose: (_, p, roll) => roll < .34 ? 'poppies' : 'needlegrass',
    allow: (crop) => (crop.kind === WHEAT || crop.kind === STUBBLE) && crop.weight < .86,
    scale: 1.24,
  },
  ireland: {
    // Tall flowers in the lee of the inland walls, lower plants towards the sea.
    choose: (_, p, roll) => p.lateral > 0 && roll < .64 ? 'broom' : roll < .74 ? 'heath' : 'oxeyes',
    allow: (crop, rim) => rim < 6 && (crop.kind === HAY || crop.kind === CLOVER),
    width: 9,
    spacing: 2.2,
    scale: 1.32,
  },
  nevada: {
    choose: (_, p, roll) => roll < .52 ? 'sage' : 'needlegrass',
    width: 42,
    spacing: 2.1,
    scale: 1.14,
  },
  bretagne: {
    choose: (_, p, roll) => p.distance < 2300 ? 'oxeyes' : p.distance < 2980 || roll < .18 ? 'marram' : 'heath',
    allow: (crop, rim, p) => crop.kind === HEATH || (p.distance > 2300 && crop.kind === YARD),
    spacing: 2.2,
    width: 23,
    scale: 1.19,
  },
  vietnam: {
    choose: ({ cover }) => cover > .52 ? 'bracken' : 'rice',
    allow: (crop) => crop.kind === RICE,
    spacing: 1.9,
    scale: 1.13,
  },
};

function plantMaterial(ctx) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  Object.assign(mat.userData, { layer: 'herbs', cellSize: 64, understory: true });
  mat.onBeforeCompile = (shader) => {
    fadePlants(shader, ctx, 'plantRange.y');
    thinLeafLighting(shader, .55);
    shader.uniforms.gustTime = ctx.windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float gustTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float gust = sin(dot(instanceMatrix[3].xz, vec2(.14,.063)) + gustTime * 1.56);
        transformed.xz += vec2(.04, .017) * gust * position.y * position.y;`);
  };
  return mat;
}

// Use a separate deterministic seed so changing a flower never moves a
// collision, a spectator or a tree. Roots sit on the rendered triangles.
export function* plantVerges(ctx) {
  const { stage, route, drivingGround } = ctx;
  const { land } = route, rule = habitats[stage.id];
  if (!rule) return;
  const mat = plantMaterial(ctx), tint = new THREE.Color(), margins = fieldMargins(ctx);
  const { spacing = 3.6, scale = 1, width = 15 } = rule;
  for (let i = 0, d = 14; d < route.length - 14; i++, d += spacing) {
    if (!(i % 12)) yield;
    const random = (n) => hash(i, n, stage.seed + 763);
    const side = random(0) < .5 ? -1 : 1;
    const offset = route.sample(d).width / 2 + 1.65 + width * random(1) ** 2;
    const centre = ctx.at(d + spacing * random(2), side * offset);
    const at = route.project(centre.x, centre.z, d);
    const patch = noise(centre.x / 25, centre.z / 25, 704);
    if (patch < .26 || random(3) > .3 + patch) continue;
    const habitat = land.habitat(route.character(at.distance), at.lateral, centre.x, centre.z);
    const name = rule.choose(habitat, at, random(4));
    if (!name) continue;
    const size = scale * (.74 + .51 * random(5));
    const spread = name === 'rice' ? 1.6 : 1.4 + random(6) * 2.7;
    const count = 4 + Math.floor(9 * random(7));
    const tone = .86 + .24 * random(8);
    for (let j = 0; j < count; j++) {
      const a = random(10 + j) * 6.283, r = Math.sqrt(random(30 + j)) * spread;
      const x = centre.x + Math.cos(a) * r, z = centre.z + Math.sin(a) * r;
      const p = route.project(x, z, d), rim = pavementDistance(x, z, p, route.length) - p.width / 2;
      if (rim < 1.25 || margins.clearance(x, z) < .45 || !ctx.free(x, z, .4)) continue;
      const crop = land.crop(x, z, rim, habitat.cover);
      if (crop.weight > .24 && !rule.allow?.(crop, rim, p)) continue;
      if (name === 'rice' && (crop.kind !== RICE || crop.weight < .76)) continue;
      const y = drivingGround(x, z, p);
      if (y <= land.lake || Math.abs(drivingGround(x + .4, z, p) - y) > .31 || Math.abs(drivingGround(x, z + .4, p) - y) > .31) continue;
      const s = size * (.66 + .52 * random(50 + j)) * Math.min(1, .52 + .18 * rim);
      const warmth = random(70 + j) - .5;
      tint.setRGB(1 + .26 * warmth, 1, 1 - .3 * warmth).multiplyScalar(tone * (1.2 - .23 * ctx.shadeAt(x, z)));
      ctx.instance(models[name][0].geometry, mat, x, y - .025, z, s, s, s, a, tint);
    }
  }
}
