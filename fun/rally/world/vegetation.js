import * as THREE from 'three';
import { finishSteps } from './construction.js';
import { speciesNames, treePrototype, treeMaterials, stillDither, treeLodShader, treeYaw } from './flora/trees.js';
import { WHEAT, groundWear, hash, noise } from './geology/surface.js';
import { dressFenceMarginsSteps, dressUnderstorySteps } from './flora/understory.js';
import { crownDimensions } from './flora/impostors.js';
import { canopyCards } from './flora/canopies.js';
import { bendBranchMesh } from './flora/wind.js';
import { cutLeaves, thinLeafLighting } from './flora/lighting.js';
import { plantCragWoodland } from './flora/crag-woodland.js';
import { groundCards } from './flora/ground-cards.js';
import { dressWoodlandEdgeSteps } from './flora/woodland-edge.js';
import { pavementDistance } from '../road-surface.js';
import { bankProfile } from './grass-surface.js';

const aspect = {
  broadleaf0: 0.639,
  'silver-fir0': 0.344,
  'silver-fir1': 0.399,
  'young-fir0': 0.564,
  scrub0: 0.772,
  scrub1: 0.744,
  'ridge-pine': 0.54,
};
const conifer = [0x88a18b, 0x7c9681, 0xa8b88a, 0xb2ba8c, 0x8ea975, 0xb9be92];
const leafColors = [0xb3c490, 0x9cb376, 0xd4cc82, 0xc0c589, 0xd4b674, 0xc49c68];
const choose = (random, list) => list[Math.floor(random() * list.length)];

function forestSpecies(c, p, x, z) {
  const rng = c.random,
    r = rng(),
    fraction = c.route.character(p.distance);
  const rockyZone = fraction > 0.20 && fraction < 0.38;
  const wetBrook = fraction > 0.63 && fraction < 0.72;
  if (wetBrook && r < 0.35) return 'broadleaf0';
  if (rockyZone && r < 0.56) return r < 0.34 ? 'ridge-pine' : 'silver-fir1';
  if (r < (fraction > 0.75 || fraction < 0.16 ? 0.74 : 0.26)) return 'broadleaf0';
  const patchBias = Math.sin(x * 0.029 - z * 0.033);
  if (patchBias > 0.25) return r < 0.52 ? 'silver-fir0' : 'silver-fir1';
  return r < 0.40 ? 'silver-fir0' : r < 0.70 ? 'silver-fir1' : 'young-fir0';
}

export function plantStage(c) {
  return finishSteps(plantStageSteps(c));
}

// The bark and leaves of the trees that are modelled branch by branch.
function branchMaterials(c, sprays) {
  const nearMaterials = treeMaterials(c.texture, sprays);
  nearMaterials.foliage.defines = { STAGE_CROWN: '' };
  // The Mediterranean spray atlas also has broad evergreen leaves.
  nearMaterials.foliage.customProgramCacheKey = () => 'branch-sprays-' + (sprays ?? 'northern');
  for (const mat of [nearMaterials.bark, nearMaterials.foliage]) {
    mat.userData.layer = 'branches';
    mat.userData.branchMesh = true;
    mat.userData.cellSize = 54;
    const leaves = mat === nearMaterials.foliage;
    mat.onBeforeCompile = (shader) => {
      treeLodShader(shader, c.eye, false);
      bendBranchMesh(shader, c.windTime);
      if (leaves) {
        thinLeafLighting(shader, .7, '(0.57+0.43*step(.5,vMapUv.y))', 0,
          sprays ? '-1.' : 'vMapUv.y > .5 ? vTreeSeed : -1.');
        cutLeaves(shader);
        // The normals already point out of the crown on both sides of a leaf.
        shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
      }
    };
    const depth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: leaves ? mat.map : null,
      alphaTest: leaves ? mat.alphaTest : 0,
      side: THREE.DoubleSide,
    });
    depth.onBeforeCompile = (shader) => {
      treeLodShader(shader, c.shadowEye, false, 'true', stillDither);
      bendBranchMesh(shader, c.windTime);
    };
    mat.userData.treeDepth = depth;
    mat.addEventListener('dispose', () => depth.dispose());
  }
  return nearMaterials;
}

// The materials and models of the plants, and how one of them is put down.
export function createPlanting(c) {
  const { route } = c,
    L = route.length;
  const { flora } = route.land;
  const cutBank = bankProfile(c);
  const crowns = new Map();
  const localWood = branchMaterials(c), southernWood = flora && branchMaterials(c, flora.sprays);
  const sunDirection =
    c.sunDirection ?? c.root.getObjectByProperty('isDirectionalLight', true).position.clone().normalize();
  const groundCard = groundCards(c);
  const canopy = canopyCards(c, sunDirection);
  function card(kind, x, y, z, h, w, color, distant = false) {
    if (c.glades?.some(g => g.contains(x, z, .28))) return;
    if (groundCard(kind, x, y, z, h, w, color)) return;
    canopy(kind, x, y, z, h, w, color, distant);
  }
  // Within reach of a car a bush gives way, a young tree snaps and a grown one stands.
  function tree(x, z, kind, h, widthScale, tint, p, summitY) {
    if (c.glades?.some(g => g.contains(x, z, 1.1))) return;
    const grown = (snaps) => grow(x, z, kind, h, widthScale, tint, p, summitY, snaps);
    if (p.offset >= 15 || summitY !== undefined || pavementDistance(x, z, p, L) - p.width / 2 < 0.8) return grown();
    if (h > 2.6 && h < 4.8)
      return c.knockable({ x, z, radius: 0.2, mass: 12 * h, holds: 1.2 * h, topples: true }, () => grown(true));
    grown();
    route.obstacles.push(h <= 2.6 ? { x, z, radius: h * 0.3, drag: 1.1 } : { x, z, radius: Math.max(0.2, h * 0.021) });
  }
  function grow(x, z, kind, h, widthScale, tint, p, summitY, snaps) {
    // Soil fitted to a garden still carries a solid tree or yielding
    // hedge. Only an elevated planting on a crag bypasses road contact.
    const verge = pavementDistance(x, z, p, L) - p.width / 2;
    if (summitY === undefined && verge < 0.8) return;
    const y = summitY ?? p.soil ?? cutBank(x, z, verge, route.heightAt(x, z, p.distance));
    let w = h * (aspect[kind] ?? 0.78) * widthScale;
    // Broad crowns frequent the clearings; spruce, Scots pine and beech
    // interleave in the forest. Patch membership is stable in world space.
    const noise = Math.abs(Math.sin(x * 65.13 + z * 9.37) * 328.81) % 1;
    let species;
    const southern = flora?.species.includes(kind);
    if (southern || ['oak', 'beech', 'pine', 'spruce', 'hazel', 'willow'].includes(kind)) species = kind;
    else if (kind === 'broadleaf0' && (p.offset < 35 || noise > 0.55))
      species = noise > 0.69 ? 'oak' : 'beech';
    else if (kind === 'young-fir0' && noise > 0.56) species = 'spruce';
    else if (kind.startsWith('silver-fir') && (noise > 0.7 || p.offset < 27))
      species = noise > 0.59 ? 'pine' : 'spruce';
    else if (kind === 'ridge-pine' && noise > 0.27) species = 'pine';
    // A tree that can fall needs a real trunk and branches, not only a painting.
    else if (snaps) species = 'spruce';
    // Low skirts need clearance for cars. Use the same width for the near
    // branches, distant silhouette, shadow and baked ground shade.
    const lowCrown = species === 'spruce' || species === 'willow' || species === 'hazel' || species === 'cypress' || !species;
    const maxWidth = lowCrown && summitY === undefined ? Math.max(1, verge - 0.45) * 1.8 : Infinity;
    if (species) {
      // Keep growth form independent of the species roll. An oak selected
      // in the upper tail of that roll should still use every oak model.
      const variants = speciesNames.includes(species) ? 3 : 2;
      const v = Math.floor(hash(Math.floor(x * 8), Math.floor(z * 8), 604) * variants);
      const name = species + '-' + v,
        [protoWidth, protoHeight] = crownDimensions[name];
      const scale = h / protoHeight;
      w = Math.min(maxWidth, scale * protoWidth * (species === 'oak' ? 0.87 : 0.98) * widthScale);
      const shape = w / (scale * protoWidth);
      const near =
        (p.offset < 34 || summitY !== undefined) &&
        ((species !== 'hazel' && species !== 'willow') || noise > 0.44 || snaps);
      const groundY = y - 0.006 * h;
      const tinting = near
        ? new THREE.Color(tint).lerp(new THREE.Color(0xf0eee2), 0.39)
        : new THREE.Color(tint).lerp(new THREE.Color(0xe8ecde), 0.41);
      if (near) {
        if (!crowns.has(name)) {
          const model = (southern ? flora.prototype : treePrototype)(species, v);
          // The same mesh can stand at many different scales. Both halves
          // of the tree need the height of the whole unscaled prototype.
          // One float serves every instance in a cell or a road batch.
          const size = new THREE.InstancedBufferAttribute(new Float32Array([protoHeight]), 1, false, 0xffff);
          for (const part of [model.wood, model.leaves]) part.setAttribute('treeHeight', size);
          crowns.set(name, model);
        }
        const g = crowns.get(name), nearMaterials = southern ? southernWood : localWood;
        const yaw = treeYaw(x, z);
        c.instance(
          g.wood,
          nearMaterials.bark,
          x,
          groundY,
          z,
          scale * shape,
          scale,
          scale * shape,
          yaw,
          0xffffff,
        );
        c.instance(
          g.leaves,
          nearMaterials.foliage,
          x,
          groundY,
          z,
          scale * shape,
          scale,
          scale * shape,
          yaw,
          tinting,
        );
      }
      card(
        'flora/' + name,
        x,
        groundY - 0.008 * h,
        z,
        h,
        w,
        tinting,
        near,
      );
    } else {
      w = Math.min(w, maxWidth);
      card(kind, x, y - 0.1, z, h, w, tint);
    }
    if (h > 2) c.skylight.cover(x, z, w * .46, w * .46, y + h, y + h * (lowCrown ? .16 : .36));
    if (summitY === undefined) {
      c.shade(x, z, w * 0.73, 0.77);
      c.shade(x + h * 0.17, z - h * 0.12, w * 0.66, 0.6);
    }
  }
  // Defer the wooded skyline until we know the actual triangles of the
  // relief. Shorter thickets also grow up through the near forest.
  function* horizon(mix, start = 214, { cell, end, thickets = false } = {}) {
    const { land, bounds } = route;
    if (!thickets) {
      if (land.woodland) c.skyline = { mix, start, canopy };
      return;
    }
    const tint = new THREE.Color();
    for (let i = Math.floor((bounds.minX - end) / cell); i * cell < bounds.maxX + end; i++) {
      yield;
      for (let j = Math.floor((bounds.minZ - end) / cell); j * cell < bounds.maxZ + end; j++) {
        const x = (i + hash(i, j, 431)) * cell, z = (j + hash(i, j, 432)) * cell;
        if (land.surveyed && (!land.surveyed(x, z) || land.trees(x, z) < .24)) continue;
        const p = route.project(x, z);
        if (p.offset < start || p.offset > end) continue;
        const { cover } = land.habitat(route.character(p.distance), p.lateral, x, z);
        const stand = noise(x / 43, z / 48, 226);
        const density = cover * THREE.MathUtils.smoothstep(stand, .18, .56);
        if (hash(i, j, 433) > density * (1 - THREE.MathUtils.smoothstep(p.offset, end - 155, end))) continue;
        const y = p.offset < 95 ? route.heightAtProjection(x, z, p) : land.height(x, z);
        if (y < land.lake + 2 || !c.free(x, z, 2)) continue;
        const kinds = typeof mix === 'function' ? mix(p, x, z) : mix;
        let pick = hash(i, j, 434), k = 0;
        while (k < kinds.length - 1 && pick > kinds[k][1]) pick -= kinds[k++][1];
        const [species, , height] = kinds[k];
        const name = species + '-' + Math.floor(hash(i, j, 435) * (speciesNames.includes(species) ? 3 : 2));
        const [w, h] = crownDimensions[name];
        const size = height * (.86 + .52 * hash(i, j, 436)) * (.65 + .73 * stand);
        tint.setHex(0x94b479).multiplyScalar(.77 + .28 * hash(i, j, 437));
        canopy('flora/' + name, x, y - .12 * size, z, size, size * w / h, tint, false, true);
      }
    }
  }
  return { tree, card, groundCard, horizon };
}

export function* plantStageSteps(c) {
  const { route, random } = c,
    L = route.length;
  const { tree, card, groundCard, horizon } = createPlanting(c);
  yield* horizon([['spruce', .5, 17], ['pine', .24, 16], ['beech', .26, 13]], 220);
  function clearing(p) {
    const t = route.character(p.distance),
      l = p.lateral,
      offset = p.offset;
    return (
      (t < 0.15 &&
        offset <
          (l < 0 ? 68 : 51) +
            20 * Math.sin(9 * t * Math.PI + Math.sign(l)) +
            12 * Math.cos(t * 62 - l * 0.011)) ||
      (t > 0.393 && t < 0.461 && l < 0 && offset < 120) ||
      (t > 0.74 && offset < (l < 0 ? 69 : 47) + 19 * Math.sin(t * 36 + l * 0.012))
    );
  }
  // Dense contiguous stands in forest sections, then organic multi-scale groves
  // and glades between terrain, clearings, and open hillside heritage oaks.
  const b = route.bounds,
    cell = 11;
  let forestCell = 0;
  for (let xx = b.minX - 198; xx < b.maxX + 198; xx += cell)
    for (let zz = b.minZ - 170; zz < b.maxZ + 170; zz += cell) {
      if (!(forestCell++ % 16)) yield;
      const wx = xx + 3.2 * Math.sin(zz * 0.025),
        wz = zz + 3.2 * Math.cos(xx * 0.023);
      const x = xx + (random() - 0.5) * cell * 0.96,
        z = zz + (random() - 0.5) * cell * 0.96,
        p = route.project(x, z);
      const dist = p.offset,
        fraction = route.character(p.distance);
      if (dist < Math.max(p.width / 2 + 3.1, 7) || dist > 220 || !c.free(x, z, 2.5)) continue;
      if (c.chateau && Math.hypot(x - c.chateau.x, z - c.chateau.z) < 48) continue;
      const openClearing = clearing(p);
      if (openClearing) {
        // Scatter isolated heritage field oaks/beeches with shrub skirts on open meadow hillsides
        if (dist > 18 && dist < 96 && random() < 0.042 && c.free(x, z, 4.0)) {
          const hScale = 7.5 + random() * 6.5;
          const tint = choose(random, leafColors);
          tree(x, z, 'broadleaf0', hScale, 1.05 + random() * 0.35, tint, p);
          for (let s = 0; s < 2; s++) {
            const sa = random() * Math.PI * 2, sr = 1.8 + random() * 2.4;
            const sx = x + Math.cos(sa) * sr, sz = z + Math.sin(sa) * sr;
            const sp = route.project(sx, sz);
            if (sp.offset > sp.width * 0.5 + 2.5 && c.free(sx, sz, 0.8)) {
              tree(sx, sz, 'hazel', 1.5 + random() * 1.9, 0.9 + random() * 0.4, tint, sp);
            }
          }
        }
        continue;
      }
      if (fraction > 0.261 && fraction < 0.335 && dist < 24) continue;
      const groveA = Math.sin(wx * 0.041 + wz * 0.019) * 0.52 + Math.sin(wz * 0.058 - wx * 0.037) * 0.28;
      const groveB = Math.cos(wx * 0.017 - wz * 0.022) * 0.26;
      const cluster = groveA + groveB;
      if (random() > 0.85 + cluster * 0.28) continue;
      const kind = forestSpecies(c, p, x, z),
        broad = kind === 'broadleaf0';
      const heightVar = 0.72 + random() * 0.73;
      const size = (broad ? 10.5 : 17.5) * heightVar;
      const shade = choose(random, broad ? leafColors : conifer);
      tree(x, z, kind, size, 0.82 + random() * 0.48, shade, p);
      if (dist < 32 && random() < 0.46) {
        const ang = random() * Math.PI * 2, rad = 1.4 + random() * 2.1;
        const sx = x + Math.cos(ang) * rad, sz = z + Math.sin(ang) * rad;
        const sr = route.project(sx, sz);
        if (sr.offset > sr.width * 0.5 + 2.2 && c.free(sx, sz, 0.7)) {
          tree(sx, sz, broad || random() < 0.55 ? 'hazel' : 'young-fir0', 1.3 + random() * 1.9, 1.0, shade, sr);
        }
      }
      if (!broad && dist < 88 && random() < 0.52 && fraction < 0.95) {
        const x2 = x + (random() < 0.5 ? -1 : 1) * (2.0 + random() * 3.0),
          z2 = z + (random() < 0.5 ? -1 : 1) * (2.0 + random() * 3.0),
          second = route.project(x2, z2);
        if (second.offset > second.width / 2 + 2.7 && c.free(x2, z2, 1))
          tree(x2, z2, 'young-fir0', 3 + random() * 6, 1.05, shade, second);
      }
    }
  // Keep road margins continuously dressed between the larger forest stands.
  for (let d = 4; d < L; d += 2.1 + random() * 3.0) {
    yield;
    const p = route.sample(d),
      side = random() < 0.5 ? -1 : 1;
    const lateral = side * (p.width / 2 + 1.7 + random() * 6.0),
      spot = c.at(d, lateral);
    if (!c.free(spot.x, spot.z, 0.25)) continue;
    const dense = !clearing({ ...p, lateral, offset: Math.abs(lateral) });
    const count = dense ? 3 : 2;
    for (let j = 0; j < count; j++) {
      const x = spot.x + (random() - 0.5) * 1.4,
        z = spot.z + (random() - 0.5) * 1.4;
      const kind = random() < 0.5 ? 'scrub0' : 'scrub1',
        h = (dense ? 0.49 : 0.31) + random() * (dense ? 1.35 : 0.61);
      card(
        kind,
        x,
        route.heightAt(x, z, d) - 0.09,
        z,
        h,
        h * (0.84 + random() * 0.36),
        choose(random, leafColors),
      );
    }
    if (random() < 0.14) {
      const size = 0.24 + random() * 0.47;
      const rockGeo = (random() < 0.5 || !c.geos.sculptedBoulderB) ? c.geos.boulder : c.geos.sculptedBoulderB;
      c.instance(
        rockGeo,
        c.mats.stone,
        spot.x,
        spot.y,
        spot.z,
        size * 1.5,
        size * 0.75,
        size * 1.2,
        random() * 5,
        0xd1ceba,
      );
    }
    if (dense && random() < 0.045 && Math.abs(lateral) > p.width / 2 + 3.0 && c.free(spot.x, spot.z, 1.3)) {
      const propGeo = random() < 0.55 ? c.geos.mossyStump : c.geos.fallenLog;
      if (propGeo) {
        const s = 0.78 + random() * 0.45;
        c.instance(
          propGeo,
          c.mats.woodProp ?? c.mats.prop,
          spot.x,
          spot.y - 0.04,
          spot.z,
          s,
          s * (0.88 + random() * 0.24),
          s,
          random() * Math.PI * 2,
          0xffffff,
        );
      }
    }
  }
  // Loose stones collect where the turf is broken. Hashes keep this pass from
  // shifting the random sequence that places everything after it.
  const pebble = c.mats.stone.clone();
  Object.assign(pebble.userData, { range: 130, cellSize: 96, understory: true });
  for (let i = 0, d = 6; d < L; i++, d += 1.1 + hash(i, 1, 908) * 1.6) {
    if (!(i % 24)) yield;
    const p = route.sample(d),
      side = hash(i, 2, 908) < 0.5 ? -1 : 1;
    const spot = c.at(d, side * (p.width / 2 + 1.2 + hash(i, 3, 908) ** 1.5 * 24));
    if (groundWear(spot.x, spot.z) < 0.5 || !c.free(spot.x, spot.z, 0.3)) continue;
    for (let j = 0, n = 1 + Math.floor(hash(i, 4, 908) * 4); j < n; j++) {
      const x = spot.x + (hash(i, j, 911) - 0.5) * 1.8,
        z = spot.z + (hash(i, j, 912) - 0.5) * 1.8,
        size = 0.07 + hash(i, j, 913) ** 2 * 0.3;
      c.instance(
        c.geos.boulder,
        pebble,
        x,
        route.heightAt(x, z, d) - size * 0.25,
        z,
        size * 1.4,
        size * 0.8,
        size * 1.1,
        hash(i, j, 914) * 6.3,
        0xc9c2ad,
      );
    }
  }
  // Poppies and cornflowers grow in drifts through the wheat, thickest along its edges.
  const poppy = new THREE.Color(1.7, 0.2, 0.1), cornflower = new THREE.Color(0.42, 0.62, 1.7);
  for (let i = 0, d = 4; d < L; i++, d += 0.34) {
    if (!(i % 60)) yield;
    const p = route.sample(d),
      spot = c.at(d, (hash(i, 1, 733) < 0.5 ? -1 : 1) * (p.width / 2 + 5 + hash(i, 2, 733) ** 1.6 * 24));
    const field = route.fieldAt(spot.x, spot.z, d);
    if (field.kind !== WHEAT || field.weight < 0.15) continue;
    const drift = noise(spot.x / 7, spot.z / 7, 734) + (field.weight < 0.95 ? 0.3 : 0);
    if (drift < 0.62 || !c.free(spot.x, spot.z, 0.3)) continue;
    const h = 0.6 + hash(i, 3, 733) * 0.22;
    card('flora/knapweed', spot.x, route.heightAt(spot.x, spot.z, d) - 0.04, spot.z, h, h * 0.8, hash(i, 4, 733) < 0.78 ? poppy : cornflower);
  }
  yield 0.22;
  yield* dressUnderstorySteps(c, card, tree);
  for (const [from, to] of route.site.thickets) for (let d = L * from; d < L * to; d += 10 + random() * 8) {
    const side = random() < 0.5 ? -1 : 1;
    for (let j = 0; j < 6; j++) {
      const p = c.at(d + random() * 14, side * (7.8 + random() * 28)),
        pr = route.project(p.x, p.z, d);
      if (!c.free(p.x, p.z, 1.3)) continue;
      tree(
        p.x,
        p.z,
        j % 3 === 0 ? 'broadleaf0' : 'young-fir0',
        3.4 + random() * 8.7,
        1.2,
        choose(random, conifer),
        pr,
      );
    }
  }
  for (const anchor of [
    [0.007, -1, 8],
    [0.018, 1, 11],
    [0.043, -1, 15],
    [0.057, -1, 12],
    [0.086, 1, 16],
    [0.196, 1, 12],
    [0.909, -1, 13],
    [0.954, 1, 15],
    [0.987, -1, 10],
  ]) {
    const d = L * anchor[0],
      p = c.at(d, anchor[1] * anchor[2]);
    if (c.free(p.x, p.z, 2))
      tree(p.x, p.z, 'broadleaf0', 7 + random() * 3.2, 1.4, 0xcaca9f, route.project(p.x, p.z, d));
  }
  for (const item of c.gardenPlants ?? []) {
    const near = route.project(item.x, item.z);
    tree(item.x, item.z, item.kind, item.h, 1, 0xc9ca9b, { ...near, soil: item.soil });
  }
  for (const patch of c.cragThicket ?? []) {
    if (!c.free(patch.x, patch.z, 0.4)) continue;
    const p = route.project(patch.x, patch.z);
    if (patch.h > 2.6) {
      const species = patch.h > 3.6 ? 'pine' : 'beech';
      tree(patch.x, patch.z, species, patch.h * 2.35, 0.89, 0xb2c293, p);
    } else {
      card('scrub0', patch.x, patch.y - 0.12, patch.z, patch.h, patch.h * 1.36, 0xb2c293);
    }
  }
  for (const root of c.ledgePlants ?? []) {
    const p = route.project(root.x, root.z);
    const species = root.pine ? 'pine' : root.species;
    if (species) tree(root.x, root.z, species, root.h, 1.10, 0xb5c49d, p, root.grounded ? undefined : root.y-.085);
    else card(root.herb ?? 'scrub1',root.x,root.y-.055,root.z,root.h,root.h*1.18,0xaebc91);
  }
  for (const glade of c.glades ?? []) glade.reserve();
  yield* plantCragWoodland(c, tree, card);
  yield 0.35;
  yield* dressWoodlandEdgeSteps(c, groundCard);
  yield 0.96;
  yield* dressFenceMarginsSteps(c, groundCard);
}
