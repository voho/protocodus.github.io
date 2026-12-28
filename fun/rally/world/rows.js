import * as THREE from 'three';
import { ditherPhase } from './daylight.js';
import { CORN, LAVENDER, SOY, SUNFLOWER, VINE, hash, noise } from './geology/surface.js';
import { ripeness } from './geology/fields.js';
import { cutLeaves, fadePlants, thinLeafLighting } from './flora/lighting.js';
import { stillDither, treeLodShader } from './flora/trees.js';
import { bendRows } from './flora/wind.js';

// Crops that grow in rows on the surveyed parcels. Close to the car every plant
// is modelled. Low, spreading crops keep a few leaf sprays per plant at
// distance. Tall hedges use painted sections. Beyond their reach the
// ground carries the colour and planting direction of the crop.

export const LENGTH = 2.4; // of a modelled piece; a painting shows two of them
// Metres of a piece, and where its painting lies in regions/crop-rows.webp, in
// pixels from the top left: the side fills the width, the top view half of it.
export const paintings = {
  width: 1024, height: 1536,
  // Filtered leaf colour, excluding the sky visible through the gaps.
  vine: { high: 2.2, wide: .95, side: [8, 392], top: [8, 1296], mean: [.111,.149,.032] },
  maize: { high: 2.75, wide: 1.15, side: [416, 522], top: [520, 1296], mean: [.093,.137,.029] },
  sunflower: { high: 2, wide: 1, side: [954, 326], top: [8, 1420], mean: [.13,.153,.026] },
  topSize: [496, 108],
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

// The canopy arches across the row. A single flat top makes a staircase on
// hillsides, especially when looking across soy or lavender at a shallow angle.
// Keep the shape continuous at the crest and leave the ends overlapping.
function strip({ high, wide, side, top, mean }, length) {
  const { width, height, topSize } = paintings;
  const p = [], uv = [], n = [], tiles = [], colours = [], index = [];
  const half = length / 2, vine = top === paintings.vine.top;
  const [tx, ty] = top, [tw, th] = topSize, [y0, tall] = side;
  const pieces = Math.round(length / LENGTH), span = length / (2 * LENGTH);
  const x = t => (t - .5) * (length + .126);
  function vertex(point, u, v, normal, crown) {
    p.push(...point);
    uv.push(u / width, 1 - v / height);
    n.push(...normal);
    tiles.push(...(crown ? [tx / width, tw / width] : [0, 1]));
    colours.push(...mean, vine ? 0 : 1);
  }
  function ribbon(steps, section) {
    for (let i = 0; i <= steps; i++) {
      const k = p.length / 3;
      section(i / steps);
      if (i) index.push(k-2, k, k+1, k-2, k+1, k-1);
    }
  }
  for (const s of [-1, 1]) {
    const z = s * wide;
    // Keep a single trellis on the wire instead of duplicating its posts.
    if (!vine || s > 0) ribbon(pieces, t => {
      vertex([x(t), -.081, vine ? 0 : z*.276], t*span*width, y0+tall, [0,.49,s]);
      vertex([x(t), high, vine ? 0 : z*.128], t*span*width, y0, [0,.96,s*.38]);
    });
    ribbon(pieces, t => {
      const u = tx + t * span * tw;
      vertex([x(t), high * .514, z*.5], u, ty + (s+1)*th*.5, [0,.81,s*.43], true);
      vertex([x(t), high * .765, 0], u, ty + th*.5, [0,1,0], true);
    });
  }
  // An oblique section reads as foliage even when looking down the row.
  for (let i = 0; i < pieces; i++) {
    const u = -half + (i + .5) * LENGTH;
    ribbon(1, t => {
      const q = u + (t-.5)*.49, z = (t-.5)*wide;
      const pix = (.1 + .5*i + t*wide/(2*LENGTH)) * width;
      vertex([q,vine ? .68 : -.063,z], pix, vine ? y0+tall*.681 : y0+tall, [0,.48,t*2-1]);
      vertex([q-.067,high,z*.91], pix, y0, [0,1,t-.5]);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('rowTile', new THREE.Float32BufferAttribute(tiles, 2));
  g.setAttribute('rowColour', new THREE.Float32BufferAttribute(colours, 4));
  g.setIndex(index);
  return g;
}

// Start in a different part of the continuous photograph on each length.
// Wrap inside its own atlas slot, with the original derivatives so that a
// wrap never draws a line from a blurrier mip. Both passes bend identically.
function varyRow(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec2 rowTile;
      varying vec2 vRowTile;
      attribute vec4 rowColour;
      varying vec4 vFieldColour;
      vec2 cropSeed(vec2 p) {
        vec3 q = fract(p.xyx * vec3(.1031, .11369, .13787));
        q += dot(q, q.yzx + 19.19);
        return fract((q.xx + q.yz) * q.zy);
      }`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 start = instanceMatrix[3].xz;
      vec2 seed = cropSeed(floor(start * 17.));
      vec2 variation = cropSeed(floor((start + vec2(position.x, position.z)) * 7.));
      vRowTile = rowTile;
      vMapUv.x += rowTile.y * seed.x * rowColour.w;
      float away = length(cameraPosition.xz - start);
      vFieldColour = vec4(rowColour.rgb, smoothstep(59., 167., away) * .79);
      float sprout = max(0., position.y);
      transformed.y += min(1., sprout) * (variation.x - .5) * .278;
      transformed.z += min(1., sprout * 1.8) * (variation.y - .5) * .14 * rowColour.w;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vRowTile; varying vec4 vFieldColour;')
    .replace('#include <map_fragment>', `
      vec2 cropUv = vec2(vRowTile.x + mod(vMapUv.x - vRowTile.x, vRowTile.y), vMapUv.y);
      vec4 growth = textureGrad(map, cropUv, dFdx(vMapUv), dFdy(vMapUv));
      growth.rgb = mix(growth.rgb, vFieldColour.rgb, vFieldColour.a);
      diffuseColor *= growth;`);
}

// `stand` is a modelled piece, the painting that takes over from it, or one that is always there.
function rowMaterial(c, stand, leaves = false, vine = false) {
  const near = stand === 'near', paired = stand === 'paired' ? 'true' : 'false';
  const live = near || leaves;
  // Vines are tied to rigid wires. In the model only the leaf tile (upper
  // left) moves, and on the painted row the central trellis stays fixed.
  const cropFlex = 'min(.035, .045 * height)';
  const flex = near ? `trellis ? .016 * smoothstep(.5, .99, uv.y) : ${cropFlex}` : leaves ? cropFlex
    : `rowColour.w == 0. ? .016 * smoothstep(.02, .18, abs(position.z)) : ${cropFlex}`;
  const map = c.texture(live ? 'regions/crops' : 'regions/crop-rows', true);
  const mat = new THREE.MeshLambertMaterial({ map, vertexColors: live, alphaTest: live ? 0.42 : 0.36, alphaToCoverage: true, side: THREE.DoubleSide });
  mat.defines = { STAGE_CROWN: '' };
  Object.assign(mat.userData, near ? { range: 34, layer: 'rowModels', cellSize: 30 } : { range: 140, layer: 'rows', cellSize: 72 });
  const swap = (shader, eye, phase) => {
    treeLodShader(shader, eye, !near, near ? 'true' : paired, phase, true);
    if (near) {
      shader.uniforms.trellis = { value: vine };
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform bool trellis;');
    }
    bendRows(shader, c.windTime, flex);
    if (!live) varyRow(shader);
  };
  mat.onBeforeCompile = (shader) => {
    swap(shader, c.rowEye, ditherPhase);
    if (!near) fadePlants(shader, c, 'plantRange.z');
    thinLeafLighting(shader, 0.72);
    cutLeaves(shader);
    if (live) {
      // Leaves of a hedge are lit as one body, not each by its own tilt.
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal=normalize(objectNormal*sign(objectNormal.y+.001)*.7+vec3(0.,.8,sign(position.z)*.5));');
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
  };
  mat.customProgramCacheKey = () => 'crop-rows-' + stand + live;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.4, side: THREE.DoubleSide });
  depth.onBeforeCompile = (shader) => swap(shader, c.shadowEye, stillDither);
  depth.customProgramCacheKey = () => 'sun-crop-rows-' + stand + live;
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
  const options = {};
  const shapes = {};
  const tint = new THREE.Color();
  let work = 0;
  for (const [number, parcel] of land.parcels.entries()) {
    const crop = crops[parcel.kind];
    if (!crop || parcel.maxX < b.minX - FAR || parcel.minX > b.maxX + FAR || parcel.maxZ < b.minZ - FAR || parcel.minZ > b.maxZ + FAR) continue;
    const { name, seen, holds } = crop, gap = spacing[parcel.kind] ?? crop.spacing;
    const leaves = parcel.kind === SOY || parcel.kind === LAVENDER;
    const vine = parcel.kind === VINE;
    const near = options[vine ? 'vine' : 'near'] ??= rowMaterial(c, 'near', false, vine);
    const materials = options[leaves ? 'leaf' : 'strip'] ??= {
      paired: rowMaterial(c, 'paired', leaves), solo: rowMaterial(c, 'solo', leaves),
    };
    const shape = (shapes[name] ??= {
      models: [models[name], models[name + 'B'], models[name + 'C']].filter(Boolean).map(parts => parts[0].geometry),
      long: leaves ? models[name + 'Patch'][0].geometry : strip(paintings[name], 2 * LENGTH),
      short: leaves ? models[name + 'End'][0].geometry : strip(paintings[name], LENGTH),
    });
    let { along } = parcel;
    // Sunflowers look to the east.
    if (parcel.kind === SUNFLOWER && along.x < 0) along = { x: -along.x, z: -along.z };
    const yaw = Math.atan2(-along.z, along.x);
    const vs = parcel.xs.map((x, i) => parcel.zs[i] * along.x - x * along.z), low = Math.min(...vs), high = Math.max(...vs);
    c.cropRows.set(parcel, { along, low, gap });
    const place = (u, v, length) => {
      const x = u * along.x - v * along.z, z = u * along.z + v * along.x, p = route.project(x, z);
      const rim = p.offset - p.width / 2;
      if (rim > FAR || rim < 0.5) return;
      const long = length > LENGTH;
      const inside = land.depth(parcel, x, z);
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
      // Retain every planting line. Dropping half just inside a plot
      // exposes a sharp contour when a field rises above the road.
      const wide = .91 + .18 * moisture + .12 * (individual - .5);
      const rowCrop = parcel.kind === CORN || parcel.kind === SOY;
      const ripe = rowCrop ? ripeness(u, v, x, z, land.height) : .67 * noise(u / 38, v / 15, 77) + .33 * noise(x / 8, z / 5, 283) - .5;
      tint.setRGB(...crop.tint).multiplyScalar((.89 + .19 * individual + .24 * ripe) * (.93 + .14 * parcel.tone));
      tint.r *= 1 + (rowCrop ? .95 : annual ? .59 : .34) * ripe;
      tint.b *= 1 - .32 * ripe;
      const modelled = p.offset < NEAR && inside < seen * (.72 + .62 * individual);
      const stand = () => {
        // Turned round now and then, so that no two lengths in sight are the same.
        const flip = parcel.kind !== SUNFLOWER && parcel.kind !== VINE && hash(Math.round(u), Math.round(v * 2), 12) < 0.5;
        // Match neighbouring ends on a slope. Length and the separation
        // of a pair are both measured on the horizontal survey.
        const stretch = 1 / Math.cos(roll);
        const put = (geometry, material, at = 0) =>
          c.instance(geometry, material, x + along.x * at, y + Math.tan(roll) * at, z + along.z * at,
            stretch, grown, wide, yaw + wander + (flip ? Math.PI : 0), tint, 0, flip ? -roll : roll);
        if (modelled) for (const at of long ? [-LENGTH / 2, LENGTH / 2] : [0]) {
          const index = Math.floor(hash(Math.round((u + at) * 2), Math.round(v * 5), 525) * shape.models.length);
          put(shape.models[index], near, at);
        }
        // A broad spray intercepts more light than the individual leaves.
        // Correct for the measured difference in the two representations.
        if (parcel.kind === SOY) {
          tint.r *= .912;
          tint.g *= .857;
          tint.b *= .89;
        } else if (parcel.kind === CORN) tint.multiplyScalar(1.136);
        put(long ? shape.long : shape.short, modelled ? materials.paired : materials.solo);
      };
      if (long) stand();
      else c.knockable({ x, z, radius: 0.75, topples: true, ...holds }, stand);
    };
    for (let v = low + gap * 0.5; v < high; v += gap) {
      const cuts = crossings(parcel, along, v);
      const stagger = gap < 1.3 ? (hash(number, Math.round(v / gap), 518) - .5) * 1.37 : 0;
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const end = cuts[i + 1] - 0.8;
        for (let u = cuts[i] + 0.8 + LENGTH + stagger; u + LENGTH < end; u += 2 * LENGTH) {
          const x = u * along.x - v * along.z, z = u * along.z + v * along.x;
          if (x < b.minX - FAR || x > b.maxX + FAR || z < b.minZ - FAR || z > b.maxZ + FAR) continue;
          // Within reach of a car the lengths are short, and each can be run over.
          const p = route.project(x, z), short = p.offset - p.width / 2 < 9;
          for (const at of short ? [-LENGTH / 2, LENGTH / 2] : [0]) {
            if (!(work++ % 256)) yield;
            place(u + at, v, short ? LENGTH : 2 * LENGTH);
          }
        }
      }
    }
  }
}
