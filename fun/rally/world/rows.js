import * as THREE from 'three';
import { ditherPhase } from './daylight.js';
import { CORN, LAVENDER, SOY, SUNFLOWER, VINE, hash, noise } from './geology/surface.js';
import { cutLeaves, fadePlants, thinLeafLighting } from './flora/lighting.js';
import { stillDither, treeLodShader } from './flora/trees.js';
import { bendBranchMesh } from './flora/wind.js';

// Crops that grow in rows on the surveyed parcels. Close to the car every plant
// is modelled. Further away a length of row is a few cards with its painting,
// and beyond their reach the ground carries the colour of the crop.

export const LENGTH = 2.4; // of a modelled piece; a painting shows two of them
// Metres of a piece, and where its painting lies in regions/crop-rows.webp, in
// pixels from the top left: the side fills the width, the top view half of it.
export const paintings = {
  width: 1024, height: 2048,
  vine: { high: 2.2, wide: 0.95, side: [8, 408], top: [8, 1688] },
  lavender: { high: 0.8, wide: 1.15, side: [432, 152], top: [520, 1688] },
  maize: { high: 2.75, wide: 1.15, side: [600, 522], top: [8, 1808] },
  soy: { high: 0.86, wide: 1.0, side: [1138, 162], top: [520, 1808] },
  sunflower: { high: 2.0, wide: 1.0, side: [1316, 356], top: [8, 1928] },
  topSize: [496, 112],
};
const crops = {
  // How deep into a field the plants are modelled: those behind a wall of maize never show.
  [VINE]: { name: 'vine', spacing: 2, seen: 60, tint: [1.55, 1.55, 1.55], holds: { mass: 60, holds: 1.2 } },
  [LAVENDER]: { name: 'lavender', spacing: 1.75, seen: 60, tint: [1.78, 1.95, 1.03], holds: { mass: 3, holds: 0.2 } },
  [CORN]: { name: 'maize', spacing: 0.95, seen: 6, tint: [1.5, 1.5, 1.5], holds: { mass: 7, holds: 0.3 } },
  [SOY]: { name: 'soy', spacing: 0.95, seen: 16, tint: [1.5, 1.5, 1.5], holds: { mass: 2, holds: 0.1 } },
  [SUNFLOWER]: { name: 'sunflower', spacing: 1.05, seen: 9, tint: [1.55, 1.55, 1.55], holds: { mass: 6, holds: 0.3 } },
};
const NEAR = 24, FAR = 178;

// Two leaning sides, the top, and cross cuts that show when one looks along the row.
function strip({ high, wide, side, top }, length) {
  const { width, height, topSize } = paintings;
  const p = [], uv = [], n = [], index = [], half = length / 2, span = length / (2 * LENGTH);
  const quad = (points, texels, normals) => {
    const k = p.length / 3;
    points.forEach((q, i) => { p.push(...q); uv.push(texels[i][0] / width, 1 - texels[i][1] / height); n.push(...normals[i]); });
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const [y0, tall] = side, sag = 0.1;
  const upright = (u0, u1, v = 0) => [[u0 * width, y0 + tall], [u1 * width, y0 + tall], [u1 * width, y0 + v], [u0 * width, y0 + v]];
  for (const s of [-1, 1]) {
    const z = s * wide * 0.2, low = [0, 0.35, s], up = [0, 0.9, s * 0.7];
    quad([[-half, -sag, z * 1.3], [half, -sag, z * 1.3], [half, high, z * 0.8], [-half, high, z * 0.8]], upright(0, span), [low, low, up, up]);
  }
  for (let i = 0; i < Math.round(length / LENGTH); i++) {
    const x = -half + (i + 0.5) * LENGTH, share = wide / (2 * LENGTH), a = 0.1 + 0.5 * i;
    quad([[x, -sag, -wide / 2], [x, -sag, wide / 2], [x, high, wide / 2], [x, high, -wide / 2]], upright(a, a + share), [[0, 0.3, -1], [0, 0.3, 1], [0, 1, 0.6], [0, 1, -0.6]]);
  }
  const [tx, ty] = top, [tw, th] = topSize, y = high * 0.74;
  quad([[-half, y, wide / 2], [half, y, wide / 2], [half, y, -wide / 2], [-half, y, -wide / 2]],
    [[tx, ty + th], [tx + tw * span, ty + th], [tx + tw * span, ty], [tx, ty]], Array(4).fill([0, 1, 0]));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

// `stand` is a modelled piece, the painting that takes over from it, or one that is always there.
function rowMaterial(c, stand) {
  const near = stand === 'near', paired = stand === 'paired' ? 'true' : 'false';
  const map = c.texture(near ? 'regions/crops' : 'regions/crop-rows', true);
  const mat = new THREE.MeshLambertMaterial({ map, vertexColors: near, alphaTest: near ? 0.42 : 0.36, alphaToCoverage: true, side: THREE.DoubleSide });
  mat.defines = { STAGE_CROWN: '' };
  Object.assign(mat.userData, near ? { range: 34, layer: 'rowModels', cellSize: 30 } : { range: 140, layer: 'rows', cellSize: 72 });
  const swap = (shader, eye, phase) => {
    treeLodShader(shader, eye, !near, near ? 'true' : paired, phase, true);
    bendBranchMesh(shader, c.windTime);
  };
  mat.onBeforeCompile = (shader) => {
    swap(shader, c.eye, ditherPhase);
    if (!near) fadePlants(shader, c, 'plantRange.z');
    thinLeafLighting(shader, 0.72);
    cutLeaves(shader);
    if (near) {
      // Leaves of a hedge are lit as one body, not each by its own tilt.
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal=normalize(objectNormal*sign(objectNormal.y+.001)*.7+vec3(0.,.8,sign(position.z)*.5));');
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
  };
  mat.customProgramCacheKey = () => 'crop-rows-' + stand;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.4, side: THREE.DoubleSide });
  depth.onBeforeCompile = (shader) => swap(shader, c.shadowEye, stillDither);
  depth.customProgramCacheKey = () => 'sun-crop-rows-' + stand;
  mat.userData.treeDepth = depth;
  mat.addEventListener('dispose', () => depth.dispose());
  return mat;
}

// Where a line across a parcel enters and leaves it, as distances along the rows.
function crossings({ xs, zs }, along, v) {
  const cuts = [];
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    const vi = zs[i] * along.x - xs[i] * along.z, vj = zs[j] * along.x - xs[j] * along.z;
    if (vi > v === vj > v) continue;
    const t = (v - vi) / (vj - vi);
    cuts.push((xs[i] + (xs[j] - xs[i]) * t) * along.x + (zs[i] + (zs[j] - zs[i]) * t) * along.z);
  }
  return cuts.sort((a, b) => a - b);
}

// `models` are the pieces of regions/crops.js, `spacing` replaces the usual distance between the rows of a crop.
export function* plantRows(c, models, spacing = {}) {
  const { route } = c, { land, bounds: b } = route;
  const materials = Object.fromEntries(['near', 'paired', 'solo'].map((stand) => [stand, rowMaterial(c, stand)]));
  const shapes = {};
  const tint = new THREE.Color();
  let work = 0;
  for (const [number, parcel] of land.parcels.entries()) {
    const crop = crops[parcel.kind];
    if (!crop || parcel.maxX < b.minX - FAR || parcel.minX > b.maxX + FAR || parcel.maxZ < b.minZ - FAR || parcel.minZ > b.maxZ + FAR) continue;
    const { name, seen, holds } = crop, gap = spacing[parcel.kind] ?? crop.spacing;
    const shape = (shapes[name] ??= {
      models: [models[name], models[name + 'B'], models[name + 'C']].filter(Boolean).map(parts => parts[0].geometry),
      long: strip(paintings[name], 2 * LENGTH), short: strip(paintings[name], LENGTH),
    });
    let { along } = parcel;
    // Sunflowers look to the east.
    if (parcel.kind === SUNFLOWER && along.x < 0) along = { x: -along.x, z: -along.z };
    const yaw = Math.atan2(-along.z, along.x);
    const vs = parcel.xs.map((x, i) => parcel.zs[i] * along.x - x * along.z), low = Math.min(...vs), high = Math.max(...vs);
    c.cropRows.set(parcel, { along, low, gap });
    const place = (u, v, length) => {
      if (!(work++ % 256)) return true;
      const x = u * along.x - v * along.z, z = u * along.z + v * along.x, p = route.project(x, z);
      const rim = p.offset - p.width / 2;
      if (rim > FAR || rim < 0.5) return;
      const long = length > LENGTH;
      const inside = land.depth(parcel, x, z);
      // Out in the field every other row, twice as wide, looks the same.
      const wide = inside > 14 && gap < 1.2 ? 2 : 1;
      if (wide === 2 && Math.round((v - low) / gap) % 2) return;
      // A yard or access lane can overlay part of a surveyed crop. Only
      // the winning parcel at this spot may carry plants or obstacles.
      const here = land.crop(x, z, rim, 0);
      if (here.parcel !== parcel || here.kind !== parcel.kind || here.weight < .6 ||
          land.trees(x, z) > .45 || !c.free(x, z, .9)) return;
      const reach = length / 2, h0 = route.heightAt(x - along.x * reach, z - along.z * reach, p.distance), h1 = route.heightAt(x + along.x * reach, z + along.z * reach, p.distance);
      const roll = Math.atan2(h1 - h0, 2 * reach), y = (h0 + h1) / 2;
      // Follow the planting direction in irregular patches. A change of
      // height or ripeness on a square world grid leaves a visible quilt.
      const moisture = noise(u / 23, v / 9, 390), individual = hash(Math.round(u * 3), Math.round(v * 3), number);
      const annual = parcel.kind === SUNFLOWER || parcel.kind === CORN || parcel.kind === SOY;
      const vigour = annual ? (.81 + .29 * moisture) * (.89 + .21 * individual) : (.84 + .27 * moisture) * (.93 + .14 * individual);
      const grown = vigour * (annual ? 1 - .16 * Math.max(0, 1 - inside / 4) : 1);
      const wander = annual ? (hash(Math.round(u * 3), Math.round(v * 7), 471) - .5) * .19 : 0;
      const ripe = noise(u / 38, v / 15, 77) - .5;
      tint.setRGB(...crop.tint).multiplyScalar((.89 + .19 * individual + .24 * ripe) * (.93 + .14 * parcel.tone));
      tint.r *= 1 + .26 * ripe;
      tint.b *= 1 - .22 * ripe;
      const modelled = p.offset < NEAR && inside < seen;
      const stand = () => {
        // Turned round now and then, so that no two lengths in sight are the same.
        const flip = parcel.kind !== SUNFLOWER && hash(Math.round(u), Math.round(v * 2), 12) < 0.5;
        // Match neighbouring ends on a slope. Length and the separation
        // of a pair are both measured on the horizontal survey.
        const stretch = 1 / Math.cos(roll);
        const put = (geometry, material, at = 0) =>
          c.instance(geometry, material, x + along.x * at, y + Math.tan(roll) * at, z + along.z * at,
            stretch, grown, wide, yaw + wander + (flip ? Math.PI : 0), tint, 0, flip ? -roll : roll);
        if (modelled) for (const at of long ? [-LENGTH / 2, LENGTH / 2] : [0]) {
          const index = Math.floor(hash(Math.round((u + at) * 2), Math.round(v * 5), 525) * shape.models.length);
          put(shape.models[index], materials.near, at);
        }
        put(long ? shape.long : shape.short, modelled ? materials.paired : materials.solo);
      };
      if (long) stand();
      else c.knockable({ x, z, radius: 0.75, topples: true, ...holds }, stand);
    };
    for (let v = low + gap * 0.5; v < high; v += gap) {
      const cuts = crossings(parcel, along, v);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const end = cuts[i + 1] - 0.8;
        for (let u = cuts[i] + 0.8 + LENGTH; u + LENGTH < end; u += 2 * LENGTH) {
          const x = u * along.x - v * along.z, z = u * along.z + v * along.x;
          if (x < b.minX - FAR || x > b.maxX + FAR || z < b.minZ - FAR || z > b.maxZ + FAR) continue;
          // Within reach of a car the lengths are short, and each can be run over.
          const p = route.project(x, z), short = p.offset - p.width / 2 < 9;
          for (const at of short ? [-LENGTH / 2, LENGTH / 2] : [0]) if (place(u + at, v, short ? LENGTH : 2 * LENGTH)) { yield; place(u + at, v, short ? LENGTH : 2 * LENGTH); }
        }
      }
    }
  }
}
