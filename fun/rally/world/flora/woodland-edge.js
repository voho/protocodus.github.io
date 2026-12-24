import * as THREE from 'three';
import { finishSteps } from '../construction.js';
import { noise, smooth } from '../geology/surface.js';
import { herbAspect } from './impostors.js';
import { woodlandHabitat } from './habitat.js';
import { regrowthPlants } from './regrowth.js';

const fern = ['bracken0', 'bracken1'],
  nettle = ['nettles0', 'nettles1'];
const forbs = ['forbs0', 'forbs1', 'periwinkle0', 'periwinkle1'];
const greens = [0xb1c398, 0xc3c79b, 0xcbd19d, 0xb1c79a, 0xd5c295, 0xb6c0a1];
const yellowed = [0xc6ae7c, 0xc6b886, 0xcfc299, 0xb7b88a];
const choose = (r, list) => list[Math.floor(r() * list.length)];

// Fallen leaves have a raised midrib. Litter collects downslope in pockets,
// where the open soil is visible between the brush and the grass verge.
function woodlandLitter(c) {
  const cells = new Map(),
    color = new THREE.Color();
  const leaves = [0x8a6d43, 0x6d583c, 0xa28a5b, 0x8b7354, 0x78513c, 0xa99b76];
  const stems = [0x6a5848, 0x766a50, 0x8a7c68];
  function drift(x, z, ground, angle, count, random, d) {
    const key = Math.floor(x / 36) + ',' + Math.floor(z / 36);
    if (!cells.has(key)) cells.set(key, { positions: [], colors: [] });
    const g = cells.get(key);
    const dx = (c.route.heightAt(x + 0.38, z, d) - ground) / 0.38,
      dz = (c.route.heightAt(x, z + 0.38, d) - ground) / 0.38;
    function vertex(ox, oz, h, tone, k) {
      g.positions.push(x + ox, ground + dx * ox + dz * oz + h, z + oz);
      color.setHex(tone).multiplyScalar(k);
      g.colors.push(color.r, color.g, color.b);
    }
    for (let i = 0; i < count; i++) {
      const a = angle + (random() - 0.5) * 2.6,
        s = Math.sin(a),
        k = Math.cos(a);
      const rx = random() - 0.5,
        rz = random() - 0.5,
        bias = 0.038 + random() * 0.032,
        tone = choose(random, leaves);
      const length = 0.065 + random() * 0.082,
        width = length * (0.24 + random() * 0.16);
      const vert = (lateral, along, rise, lum) =>
        vertex(rx + k * lateral + s * along, rz - s * lateral + k * along, bias + rise, tone, lum);
      vert(0, -length * 0.57, 0, 0.81);
      vert(-width, 0, 0.006, 0.85);
      vert(0, length * 0.42, 0.012, 1);
      vert(0, -length * 0.57, 0, 0.81);
      vert(0, length * 0.42, 0.012, 1);
      vert(width * 0.85, -length * 0.1, 0.003, 0.73);
      if (i !== 0 || random() > 0.48) continue;
      const tint = choose(random, stems),
        long = 0.21 + random() * 0.37,
        thick = 0.009 + random() * 0.013;
      const branch = (f, l, h) => vertex(rx + s * f + k * l, rz + k * f - s * l, bias + h, tint, 1);
      branch(-long, thick, 0);
      branch(long * 0.12, -thick, 0.023);
      branch(-long, -thick, 0);
      branch(-long, thick, 0);
      branch(long * 0.12, thick, 0.023);
      branch(long * 0.12, -thick, 0.023);
      branch(long * 0.12, thick, 0.023);
      branch(long * 0.96, -long * 0.2, 0.061);
      branch(long * 0.12, -thick, 0.023);
      branch(long * 0.02, 0, 0.018);
      branch(long * 0.54, long * 0.24, 0.056);
      branch(-long * 0.07, 0, 0.02);
    }
  }
  function* finish() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    for (const { positions, colors } of cells.values()) {
      yield;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'Woodland leaf and twig drift';
      mesh.receiveShadow = true;
      mesh.userData.road = true;
      mesh.userData.range = 39;
      c.root.add(mesh);
    }
  }
  return { drift, finish };
}

export function dressWoodlandEdge(c, card) {
  return finishSteps(dressWoodlandEdgeSteps(c, card));
}

export function* dressWoodlandEdgeSteps(c, card) {
  const sapling = regrowthPlants(c),
    litter = woodlandLitter(c),
    route = c.route;
  let seed = (c.stage.seed ^ 0x932f1ab) >>> 0;
  const rng = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  // Jittered cells locate colonies rather than individual stems. An irregular
  // centre and a feathered fringe allow neighbouring colonies to overlap.
  for (const side of [-1, 1]) {
    for (let d = 2; d < route.length - 2; d += 3.7 + rng() * 4.6) {
      yield 0.35 + (0.6 * ((side < 0 ? 0 : 1) + d / route.length)) / 2;
      const p = route.sample(d),
        t = route.character(d),
        half = p.width * 0.5;
      for (let layer = 0; layer < 3; layer++) {
        const clearance =
          layer === 0 ? 1.45 + rng() * 3.5 : layer === 1 ? 4.3 + rng() * 7.2 : 10.4 + rng() * 14;
        const lateral = side * (clearance + half),
          x = p.x + Math.cos(p.heading) * lateral,
          z = p.z + Math.sin(p.heading) * lateral;
        const shading = c.shadeAt(x, z),
          { cover, wet } = woodlandHabitat(t, lateral, x, z, shading);
        const room = smooth(0.025, 0.66, cover);
        if (!room || !c.free(x, z, 0.3)) continue;
        const gap = noise(x / 11, z / 11, 942);
        if (rng() > (0.14 + room * 0.86) * (0.51 + gap * 0.57) * (layer === 2 ? 0.69 : 1)) continue;
        const substrate = noise(x / 14, z / 14, 37),
          vigour = 0.49 + 0.46 * gap + 0.3 * wet;
        const toss = rng(),
          species = toss < 0.2 + 0.48 * wet ? fern : toss < 0.57 + 0.18 * wet ? nettle : forbs;
        const direction = p.heading + (rng() - 0.5) * 1.95;
        const long = 2.3 + rng() * 4.9,
          depth = 1.25 + rng() * 2.8;
        const localPalette = substrate < 0.28 && wet < 0.54 ? yellowed : greens;
        const common = choose(rng, species);
        const shoots = Math.floor((5 + room * 14 + rng() * 11) * vigour);
        for (let n = 0; n < shoots; n++) {
          const a = rng() * Math.PI * 2,
            radius = Math.sqrt(rng()),
            along = Math.cos(a) * radius * long,
            across = Math.sin(a) * radius * depth;
          const xx = x + Math.sin(direction) * along + Math.cos(direction) * across,
            zz = z - Math.cos(direction) * along + Math.sin(direction) * across;
          const q = route.project(xx, zz, d),
            margin = q.offset - q.width * 0.5;
          if (margin < 1.02 || !c.free(xx, zz, 0.14)) continue;
          const tall = (0.37 + 0.79 * vigour) * (0.49 + 0.55 * rng()) * (1.14 - radius ** 2 * 0.38);
          const kind = 'flora/' + (rng() < 0.73 ? common : choose(rng, species));
          const wide = tall * herbAspect[kind] * (0.79 + 0.55 * rng());
          if (wide * 0.5 + 0.32 > margin) continue;
          const y = route.heightAtProjection(xx, zz, q);
          card(kind, xx, y - 0.045, zz, tall, wide, choose(rng, localPalette));
        }
        // Bilberry spreads by rhizomes into low irregular mats between the
        // taller stems. Keep gaps and occasional runners beyond the colony.
        const bilberryCover = noise(x / 17, z / 17, 481) * room * (1.14 - wet * 0.34);
        if (bilberryCover > 0.19 && clearance > 2.45) {
          const count = Math.ceil(9 + 31 * bilberryCover);
          for (let k = 0; k < count; k++) {
            const radius = Math.sqrt(rng()),
              theta = rng() * Math.PI * 2;
            const along = long * radius * Math.cos(theta),
              across = depth * radius * Math.sin(theta);
            const xx = x + Math.sin(direction) * along + Math.cos(direction) * across;
            const zz = z - Math.cos(direction) * along + Math.sin(direction) * across;
            const q = route.project(xx, zz, d),
              margin = q.offset - q.width * 0.5;
            if (margin < 1.35 || !c.free(xx, zz, 0.25)) continue;
            const height = (0.24 + rng() * 0.38) * (0.74 + room * 0.3) * (1.17 - 0.44 * radius * radius);
            const spread = height * (2.2 + 0.83 * rng());
            card(
              'flora/bilberry',
              xx,
              route.heightAtProjection(xx, zz, q) - height * 0.15,
              zz,
              height,
              spread,
              choose(rng, greens),
            );
          }
        }
        if (layer > 0 && rng() < (0.26 + 0.24 * gap) * room && clearance > 5) {
          const group = rng() < 0.42 ? 1 : 2 + Math.floor(rng() * 4);
          for (let i = 0; i < group; i++) {
            const xx = x + (rng() - 0.5) * 5.8,
              zz = z + (rng() - 0.5) * 5.8;
            const q = route.project(xx, zz, d);
            if (q.offset < q.width * 0.5 + 3.1 || !c.free(xx, zz, 0.74)) continue;
            const kind = wet > 0.71 ? 2 : substrate < 0.36 ? 1 : rng() < 0.55 ? 0 : 2;
            const h =
              (kind === 0 ? 0.89 : kind === 1 ? 1.05 : 0.7) + rng() ** 1.5 * (kind === 2 ? 1.88 : 2.7);
            sapling(
              kind,
              xx,
              route.heightAtProjection(xx, zz, q) - 0.037,
              zz,
              h,
              0.73 + rng() * 0.43,
              rng() * 6.283,
              choose(rng, greens),
              (rng() - 0.5) * 0.27,
            );
          }
        }
        if (layer < 2 && rng() < 0.38 + 0.38 * room && shading + room > 0.65) {
          const sprouts = 3 + Math.floor(rng() * 6);
          for (let j = 0; j < sprouts; j++) {
            const xx = x + (rng() - 0.5) * 3.3,
              zz = z + (rng() - 0.5) * 2.6;
            const q = route.project(xx, zz, d);
            if (q.offset < q.width * 0.5 + 1.4 || !c.free(xx, zz, 0.55)) continue;
            litter.drift(
              xx,
              zz,
              route.heightAtProjection(xx, zz, q),
              rng() * 6.283,
              3 + Math.floor(rng() * 11),
              rng,
              q.distance,
            );
          }
        }
      }
    }
  }
  yield* litter.finish();
}
