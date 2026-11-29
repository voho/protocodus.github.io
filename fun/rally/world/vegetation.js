import * as THREE from 'three';
import { finishSteps } from './construction.js';
import { treePrototype, treeMaterials, treeLodShader } from './flora/trees.js';
import { dressFenceMarginsSteps, dressUnderstorySteps } from './flora/understory.js';
import { crownDimensions } from './flora/impostors.js';
import { canopyCards } from './flora/canopies.js';
import { bendBranchMesh } from './flora/wind.js';
import { thinLeafLighting } from './flora/lighting.js';
import { plantCragWoodland } from './flora/crag-woodland.js';
import { groundCards } from './flora/ground-cards.js';
import { dressWoodlandEdgeSteps } from './flora/woodland-edge.js';

const aspect = {
  broadleaf0: 0.639,
  'silver-fir0': 0.344,
  'silver-fir1': 0.399,
  'young-fir0': 0.564,
  scrub0: 0.772,
  scrub1: 0.744,
  'ridge-pine': 0.54,
};
const conifer = [0x94ab94, 0x849c89, 0xafbc91, 0xb8be91, 0x95af7c, 0xc0c399];
const leafColors = [0xb5c694, 0xa2b77a, 0xd4cf89, 0xc1c78e];
const choose = (random, list) => list[Math.floor(random() * list.length)];

function forestSpecies(c, p) {
  const rng = c.random,
    r = rng(),
    fraction = p.distance / c.route.length;
  if (r < (fraction > 0.75 || fraction < 0.16 ? 0.71 : 0.23)) return 'broadleaf0';
  return r < 0.42 ? 'silver-fir0' : r < 0.72 ? 'silver-fir1' : 'young-fir0';
}

export function plantStage(c) {
  return finishSteps(plantStageSteps(c));
}

export function* plantStageSteps(c) {
  const { route, random } = c,
    L = route.length;
  const crowns = new Map();
  const nearMaterials = treeMaterials(c.texture);
  const sunDirection =
    c.sunDirection ?? c.root.getObjectByProperty('isDirectionalLight', true).position.clone().normalize();
  for (const mat of [nearMaterials.bark, nearMaterials.foliage]) {
    mat.userData.range = 84;
    mat.userData.cellSize = 38;
    const leaves = mat === nearMaterials.foliage;
    mat.onBeforeCompile = (shader) => {
      treeLodShader(shader, c.eye, false);
      bendBranchMesh(shader, c.windTime);
      if (leaves) thinLeafLighting(shader, 0.7, '(0.57+0.43*step(.5,vMapUv.y))');
    };
    const depth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: leaves ? mat.map : null,
      alphaTest: leaves ? mat.alphaTest : 0,
      side: THREE.DoubleSide,
    });
    depth.onBeforeCompile = (shader) => {
      treeLodShader(shader, c.eye, false);
      bendBranchMesh(shader, c.windTime);
    };
    mat.userData.treeDepth = depth;
    mat.addEventListener('dispose', () => depth.dispose());
  }
  const groundCard = groundCards(c);
  const canopy = canopyCards(c, sunDirection);
  function card(kind, x, y, z, h, w, color, distant = false) {
    if (groundCard(kind, x, y, z, h, w, color)) return;
    canopy(kind, x, y, z, h, w, color, distant);
  }
  function tree(x, z, kind, h, widthScale, tint, p, summitY) {
    const y = summitY ?? route.heightAt(x, z, p.distance);
    let w = h * (aspect[kind] ?? 0.78) * widthScale;
    // Broad crowns frequent the clearings; spruce, Scots pine and beech
    // interleave in the forest. Patch membership is stable in world space.
    const noise = Math.abs(Math.sin(x * 65.13 + z * 9.37) * 328.81) % 1;
    const v = noise < 0.5 ? 0 : 1;
    let species;
    if (['oak', 'beech', 'pine', 'spruce', 'hazel', 'willow'].includes(kind)) species = kind;
    else if (kind === 'broadleaf0' && (p.offset < 35 || noise > 0.55))
      species = noise > 0.69 ? 'oak' : 'beech';
    else if (kind === 'young-fir0' && noise > 0.56) species = 'spruce';
    else if (kind.startsWith('silver-fir') && (noise > 0.7 || p.offset < 27))
      species = noise > 0.59 ? 'pine' : 'spruce';
    else if (kind === 'ridge-pine' && noise > 0.27) species = 'pine';
    if (species) {
      const name = species + '-' + v,
        [protoWidth, protoHeight] = crownDimensions[name];
      const scale = h / protoHeight,
        shape = (species === 'oak' ? 0.87 : 0.98) * widthScale;
      w = scale * protoWidth * shape;
      const near =
        (p.offset < 41 || summitY !== undefined) &&
        ((species !== 'hazel' && species !== 'willow') || noise > 0.44);
      const groundY = y - 0.006 * h;
      if (near) {
        if (!crowns.has(name)) crowns.set(name, treePrototype(species, v));
        const g = crowns.get(name);
        const tinting = new THREE.Color(tint).lerp(new THREE.Color(0xf0eee2), 0.39);
        const yaw = (x * 0.37 + z * 0.51) % (Math.PI * 2);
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
        new THREE.Color(tint).lerp(new THREE.Color(0xe8ecde), 0.41),
        near,
      );
    } else card(kind, x, y - 0.1, z, h, w, tint);
    if (summitY === undefined) {
      c.shade(x, z, w * 0.73, 0.77);
      c.shade(x + h * 0.17, z - h * 0.12, w * 0.66, 0.6);
    }
    if (p.offset < 15 && summitY === undefined)
      route.obstacles.push({ x, z, radius: Math.max(0.2, h * 0.021) });
  }
  function clearing(p) {
    const t = p.distance / L,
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
  // Dense contiguous stands in forest sections, then pockets of young growth
  // between the terrain, clearings and canopy. Nearby positions get finer spacing.
  const b = route.bounds,
    cell = 11;
  let forestCell = 0;
  for (let xx = b.minX - 198; xx < b.maxX + 198; xx += cell)
    for (let zz = b.minZ - 170; zz < b.maxZ + 170; zz += cell) {
      if (!(forestCell++ % 16)) yield;
      const x = xx + (random() - 0.5) * cell,
        z = zz + (random() - 0.5) * cell,
        p = route.project(x, z);
      const dist = p.offset,
        fraction = p.distance / L;
      if (dist < Math.max(p.width / 2 + 3.1, 7) || dist > 220 || !c.free(x, z, 2.5)) continue;
      if (c.chateau && Math.hypot(x - c.chateau.x, z - c.chateau.z) < 48) continue;
      if (clearing(p) && random() > 0.018) continue;
      if (fraction > 0.261 && fraction < 0.335 && dist < 24) continue;
      const cluster = Math.sin(x * 0.046 + z * 0.021) * 0.5 + Math.sin(z * 0.062 - x * 0.041) * 0.25;
      if (random() > 0.88 + cluster * 0.25) continue;
      const kind = forestSpecies(c, p),
        broad = kind === 'broadleaf0';
      const size = (broad ? 8 : 13) + (broad ? 8 : 13) * random();
      const shade = choose(random, broad ? leafColors : conifer);
      tree(x, z, kind, size, 0.85 + random() * 0.43, shade, p);
      if (!broad && dist < 88 && random() < 0.48 && fraction < 0.95) {
        const xx = x + 2 + random() * 3,
          zz = z + 2 + random() * 3,
          second = route.project(xx, zz);
        if (second.offset > second.width / 2 + 2.7 && c.free(xx, zz, 1))
          tree(xx, zz, 'young-fir0', 3 + random() * 6, 1.05, shade, second);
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
    if (random() < 0.12) {
      const size = 0.24 + random() * 0.47;
      c.instance(
        c.geos.boulder,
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
  }
  yield 0.22;
  yield* dressUnderstorySteps(c, card, tree);
  for (let d = L * 0.493; d < L * 0.727; d += 10 + random() * 8) {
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
    tree(item.x, item.z, item.kind, item.h, 1, 0xc9ca9b, near);
  }
  for (const patch of c.cragThicket ?? []) {
    const k = patch.h > 3.2 ? 'young-fir0' : 'scrub0';
    card(k, patch.x, patch.y - 0.12, patch.z, patch.h, patch.h * (k === 'scrub0' ? 1.36 : 0.78), 0xb2c293);
  }
  for (const root of c.ledgePlants ?? []) {
    const p = route.project(root.x, root.z);
    const species = root.pine ? 'pine' : root.species;
    if (species) tree(root.x, root.z, species, root.h, 1.10, 0xb5c49d, p, root.grounded ? undefined : root.y-.085);
    else card(root.herb ?? 'scrub1',root.x,root.y-.055,root.z,root.h,root.h*1.18,0xaebc91);
  }
  yield* plantCragWoodland(c, tree, card);
  yield 0.35;
  yield* dressWoodlandEdgeSteps(c, groundCard);
  yield 0.96;
  yield* dressFenceMarginsSteps(c, groundCard);
}
