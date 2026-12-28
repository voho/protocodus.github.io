import * as THREE from 'three';
import { pavementOffset } from '../road-surface.js';
import { finishSteps } from './construction.js';
import { plantBanks } from './shore.js';

// Stations describe the stream in road coordinates (metres along the stage,
// offset to the right, surface level relative to the crossing, half-width).
// The upper reach follows the wooded verge, turns into a culvert below the road,
// then opens into a shallow pool on the downhill side.
const culvertReach = [
  [-124, 23, 1.74, 0.42],
  [-106, 18, 1.46, 1.12],
  [-88, 12.8, 1.19, 1.35],
  [-74, 13.5, 0.92, 1.55],
  [-59, 10.2, 0.59, 1.32],
  [-45, 9.1, 0.26, 1.67],
  [-33, 11.3, -0.1, 1.78],
  [-20, 8.8, -0.48, 1.49],
  [-11, 7.2, -0.83, 1.12],
  [-3.6, 5.2, -1.14, 0.91],
  [-1.6, 3.1, -1.17, 0.9],
  [0, 0, -1.19, 0.88],
  [1.4, -3.4, -1.21, 0.94],
  [2.4, -5.8, -1.25, 1.08],
  [7, -10.1, -1.42, 1.43],
  [16, -13.2, -1.72, 2.2],
  [25, -17.7, -1.96, 2.85],
  [32, -23.8, -2.42, 2.18],
  [42, -27.5, -2.95, 1.66],
  [51, -38, -3.8, 1.4],
  [62, -48, -4.65, 0.8],
  [70, -58, -5.66, 0.39],
];

const dry = { distance: Infinity, stations: [], carve: (x, z, p, ground) => ground, recess: () => 0 };

// Existing bridges and mills refer to the first channel by its stations.
// Combine just the terrain queries. The sheets of water stay separate so
// their current, colour, banks and visibility bounds are independent.
export function createWaterways(site, length, sample) {
  const channels = (site.waterways ?? []).map(w => createBrookProfile(w, length, sample));
  if (site.brook !== undefined) channels.unshift(createBrookProfile(site.brook, length, sample));
  const flowing = channels.filter(w => !w.pond);
  const primary = flowing[0] ?? channels[0] ?? dry;
  const crossings = flowing.map(w => w.distance).sort((a, b) => a - b);
  if (channels.length < 2) return { ...primary, channels, crossings };
  return {
    ...primary, channels, crossings,
    carve(x, z, p, ground) {
      for (const w of channels) ground = w.carve(x, z, p, ground);
      return ground;
    },
    recess(x, z, p) {
      let cut = 0;
      for (const w of channels) cut = Math.max(cut, w.recess(x, z, p));
      return cut;
    },
  };
}

// `brook` is where the stream meets the road, as a fraction of the stage. A
// stream of its own shape, colour, or one under a bridge, is
// { at, reach, bridge, water, soil }.
export function createBrookProfile(brook, length, sample) {
  if (brook === undefined) return dry;
  const {
    at, distance = at * length, reach = culvertReach, bridge = false, pond = false, parapet,
    water = [0.078, 0.072, 0.04], soil = [0.96, 0.92, 0.78],
  } = typeof brook === 'object' ? brook : { at: brook };
  const base = sample(distance);
  const curve = new THREE.CatmullRomCurve3(reach.map(([s, l, h, w]) => new THREE.Vector3(s, l, pond ? w : h)));
  const stations = [];
  let arc = 0;
  for (let i = 0; i <= 128; i++) {
    const t = i / 128,
      v = curve.getPoint(t);
    const i0 = Math.min(reach.length - 2, Math.floor(t * (reach.length - 1)));
    const fraction = t * (reach.length - 1) - i0;
    const width = pond
      ? v.z + Math.min(v.z * .16, 1) * (.31 * Math.sin(v.x * .91) + .43 * Math.sin(.47 * v.x + distance))
      : THREE.MathUtils.lerp(reach[i0][3], reach[i0 + 1][3], fraction);
    // Spline overshoot at the lip of a cascade can run water uphill.
    const level = THREE.MathUtils.lerp(reach[i0][2], reach[i0 + 1][2], fraction);
    // Broad ponds use a fixed tangent. Following a tight bend would fold
    // the inside bank over itself and give the water a pinched seam.
    const road = pond ? base : sample(distance + v.x), forward = pond ? v.x : 0;
    const x = road.x + Math.cos(road.heading) * v.y + Math.sin(road.heading) * forward;
    const z = road.z + Math.sin(road.heading) * v.y - Math.cos(road.heading) * forward;
    if (i) arc += Math.hypot(x - stations[i - 1].x, z - stations[i - 1].z);
    // Hide the head and tail of the water below the surrounding land.
    const fade = pond ? 1 : THREE.MathUtils.smoothstep(t, 0, 0.04) * (1 - THREE.MathUtils.smoothstep(t, 0.95, 1));
    stations.push({ s: v.x, l: v.y, y: base.y + level, x, z, width, arc, fade });
  }
  const [minX, minZ] = ['x', 'z'].map((k) => Math.min(...stations.map((q) => q[k] - q.width)) - 3.25);
  const [maxX, maxZ] = ['x', 'z'].map((k) => Math.max(...stations.map((q) => q[k] + q.width)) + 3.25);
  // The closest reach of the stream, or nothing on the road and far away. Measured
  // on the ground: along the road, a bend stretches everything on its outside.
  function locate(x, z, p) {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return null;
    const edge = Math.abs(p.lateral) - p.width / 2;
    if (edge <= 0) return null;
    let best = Infinity,
      nearest = 0,
      blend = 0;
    for (let i = 1; i < stations.length; i++) {
      const a = stations[i - 1],
        b = stations[i];
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const t = THREE.MathUtils.clamp((dx * (x - a.x) + dz * (z - a.z)) / (dx * dx + dz * dz), 0, 1);
      const sq = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2;
      if (sq < best) {
        best = sq;
        nearest = i;
        blend = t;
      }
    }
    const a = stations[nearest - 1],
      b = stations[nearest];
    const width = THREE.MathUtils.lerp(a.width, b.width, blend);
    const water = THREE.MathUtils.lerp(a.y, b.y, blend);
    const fade = THREE.MathUtils.lerp(a.fade, b.fade, blend);
    const gap = Math.sqrt(best) - width;
    return gap > 3.25 ? null : { gap, water, fade: fade * THREE.MathUtils.smoothstep(edge, 0, 1.52) };
  }
  function carve(x, z, p, ground) {
    const near = locate(x, z, p);
    if (!near) return ground;
    const { gap, water, fade } = near;
    // A bank must rise through the waterline even where the natural hillside
    // falls away. Bring both ends of this cross-section back to the surveyed slope.
    const bed = water + (pond
      ? THREE.MathUtils.clamp(gap * .42, -.85, .29)
      : THREE.MathUtils.clamp(gap * .62, -.55, .6));
    return THREE.MathUtils.lerp(
      ground,
      bed,
      (1 - THREE.MathUtils.smoothstep(gap, 0.66, 3.25)) * fade,
    );
  }
  // The terrain grid is too coarse for the cut. It drops below the bank, which
  // is drawn to the exact shape.
  function recess(x, z, p) {
    const near = locate(x, z, p);
    return near ? 0.32 * near.fade * (1 - THREE.MathUtils.smoothstep(near.gap, 1.1, 2.2)) : 0;
  }
  return { distance, stations, bridge, parapet, pond, water, soil, carve, recess };
}

// Slopes of a wrinkled surface that repeats every tile, with its height in alpha.
export function rippleTexture() {
  const size = 128,
    data = new Uint8Array(size * size * 4),
    height = new Float32Array(size * size);
  const lattice = (x, y, n) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    const at = (a, b) => {
      const h = Math.sin(((a + n) % n) * 127.1 + ((b + n) % n) * 311.7 + n * 7.3) * 43758.5453;
      return h - Math.floor(h);
    };
    const fu = u * u * (3 - 2 * u), fv = v * v * (3 - 2 * v);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(at(i, j), at(i + 1, j), fu),
      THREE.MathUtils.lerp(at(i, j + 1), at(i + 1, j + 1), fu),
      fv,
    );
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let sum = 0;
      // Folded noise has the sharp crests and round troughs of small waves.
      for (const [n, weight] of [[5, 0.42], [11, 0.3], [23, 0.18], [43, 0.1]])
        sum += weight * (1 - Math.abs(2 * lattice((x / size) * n, (y / size) * n, n) - 1));
      height[y * size + x] = sum;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at = (i, j) => height[((y + j) % size) * size + ((x + i) % size)];
      const dx = (at(size - 1, 0) - at(1, 0)) * 4, dy = (at(0, size - 1) - at(0, 1)) * 4;
      const n = 1 / Math.hypot(dx, dy, 1),
        i = (y * size + x) * 4;
      data[i] = (dx * n + 1) * 127.5;
      data[i + 1] = (dy * n + 1) * 127.5;
      data[i + 2] = (n + 1) * 127.5;
      data[i + 3] = height[y * size + x] * 255;
    }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const parapets = {
  granite: { face: 0xb9bec1, cap: 0xd1d1cb, rail: 0x5f686a, thickness: .072 },
  sandstone: { face: 0xca9582, cap: 0xf0c7a8, rail: 0x433f37, thickness: .053 },
  slate: { face: 0x8c9185, cap: 0xc3bba4, rail: 0x59412c, thickness: .114 },
};

function headwall(c, d, l, surface, parapet) {
  const finish = parapets[parapet];
  const p = c.at(d, l),
    road = c.route.sample(d),
    angle = road.heading;
  const f = new THREE.Vector3(Math.sin(angle), 0, -Math.cos(angle)),
    right = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
  const basis = new THREE.Matrix4()
    .makeBasis(f, new THREE.Vector3(0, 1, 0), right)
    .setPosition(p.x, surface, p.z);
  const height = road.y + 0.4 - surface,
    half = finish ? 2.93 : 2.35,
    radius = 0.87,
    spring = 0.17;
  const stoneNorm = c.caps?.advanced ? c.texture('geology/tower-normal') : null;
  if (stoneNorm) stoneNorm.colorSpace = THREE.NoColorSpace;
  const masonry = new THREE.MeshStandardMaterial({
    map: c.texture('old_stone_wall'),
    normalMap: stoneNorm,
    normalScale: new THREE.Vector2(0.62, 0.62),
    color: finish?.face ?? 0xaaa99b,
    roughness: 0.92,
  });
  const shape = new THREE.Shape();
  shape.moveTo(-half, -0.75);
  shape.lineTo(-radius, -0.75);
  shape.lineTo(-radius, spring);
  shape.absarc(0, spring, radius, Math.PI, 0, true);
  shape.lineTo(radius, -0.75);
  shape.lineTo(half, -0.75);
  shape.lineTo(half, height);
  shape.lineTo(-half, height);
  shape.closePath();
  const wall = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth: 0.37, bevelEnabled: false, curveSegments: 16 }),
    masonry,
  );
  wall.applyMatrix4(basis);
  wall.receiveShadow = wall.castShadow = true;
  c.root.add(wall);
  const stones = [],
    stoneUVs = [];
  for (let i = 0; i < 11; i++) {
    const a = (i * Math.PI) / 11 + 0.012,
      b = ((i + 1) * Math.PI) / 11 - 0.012;
    const face = (r, t) => [Math.cos(t) * r, spring + Math.sin(t) * r];
    const block = new THREE.Shape();
    block.moveTo(...face(radius, a));
    block.lineTo(...face(radius + 0.22, a));
    block.lineTo(...face(radius + 0.22, b));
    block.lineTo(...face(radius, b));
    block.closePath();
    const g = new THREE.ExtrudeGeometry(block, { depth: 0.44, bevelEnabled: false });
    g.translate(0, 0, -0.035);
    const localAttr = g.getAttribute('position');
    for (let k = 0; k < localAttr.count; k++) {
      stoneUVs.push((localAttr.getX(k) + localAttr.getZ(k)) * 0.72, localAttr.getY(k) * 0.72);
    }
    g.applyMatrix4(basis);
    const attr = g.getAttribute('position');
    for (let k = 0; k < attr.count; k++) stones.push(attr.getX(k), attr.getY(k), attr.getZ(k));
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(stones, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(stoneUVs, 2));
  g.computeVertexNormals();
  const surround = new THREE.Mesh(
    g,
    c.caps?.advanced
      ? new THREE.MeshStandardMaterial({
          map: c.texture('architecture/sandstone-blocks'),
          normalMap: stoneNorm,
          normalScale: new THREE.Vector2(0.58, 0.58),
          color: finish?.cap ?? 0xc2baa2,
          roughness: 0.90,
          metalness: 0.02,
        })
      : new THREE.MeshLambertMaterial({ color: 0x958f79 }),
  );
  surround.castShadow = surround.receiveShadow = true;
  c.root.add(surround);
  // The embankment carries the road up to the inside of the parapet. The
  // vaulted opening is exposed on the stream side, below the road deck.
  const deck = [],
    deckUV = [],
    deckIndex = [];
  const side = Math.sign(l);
  for (let j = 0; j <= 12; j++) {
    const offset = (j - 6) * 0.67,
      s = c.route.sample(d + offset),
      xdir = Math.cos(s.heading),
      zdir = Math.sin(s.heading);
    const inner = s.width * 0.5 - 0.03,
      inside = Math.abs(l) + (side < 0 ? -0.32 : 0.12);
    for (let k = 0; k < 3; k++) {
      const across = THREE.MathUtils.lerp(inner, inside, k / 2) * side,
        x = s.x + xdir * across,
        z = s.z + zdir * across;
      const contact = c.route.heightAt(x, z, s.distance) + 0.028;
      const top = s.y + pavementOffset(s, inner * side) + 0.043 - (0.045 * k) / 2;
      deck.push(
        x,
        THREE.MathUtils.lerp(top, contact, THREE.MathUtils.smoothstep(Math.abs(offset), 2.21, 4.02)),
        z,
      );
      deckUV.push(x * 0.82, z * 0.82);
      if (j && k) {
        const a = j * 3 + k;
        deckIndex.push(a - 4, a - 3, a - 1, a - 3, a, a - 1);
      }
    }
  }
  if (side < 0) deckIndex.reverse();
  const fill = new THREE.BufferGeometry();
  fill.setAttribute('position', new THREE.Float32BufferAttribute(deck, 3));
  fill.setAttribute('uv', new THREE.Float32BufferAttribute(deckUV, 2));
  fill.setIndex(deckIndex);
  fill.computeVertexNormals();
  const soilNorm = c.caps?.advanced ? c.texture('geology/soil-relief') : null;
  if (soilNorm) soilNorm.colorSpace = THREE.NoColorSpace;
  const shoulder = new THREE.Mesh(
    fill,
    c.caps?.advanced
      ? new THREE.MeshStandardMaterial({
          map: c.texture('gravel_road'),
          normalMap: soilNorm,
          normalScale: new THREE.Vector2(0.42, 0.42),
          color: 0xb3aca1,
          roughness: 0.93,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshLambertMaterial({ map: c.texture('gravel_road'), color: 0xb3aca1, side: THREE.DoubleSide }),
  );
  c.carOcclusion.apply(shoulder.material);
  shoulder.userData.contactRibbon = true;
  shoulder.userData.road = true;
  shoulder.receiveShadow = true;
  c.root.add(shoulder);
  const count = finish ? 4 : 3;
  for (let k = -count; k <= count; k++) {
    const ds = k * 0.65,
      xx = p.x + f.x * ds + right.x * 0.18,
      zz = p.z + f.z * ds + right.z * 0.18;
    if (c.geos.copingStone) {
      c.instance(
        c.geos.copingStone,
        c.mats.stoneProp,
        xx,
        road.y + 0.46,
        zz,
        1,
        1,
        1,
        p.angle,
        finish?.cap ?? (k % 2 ? 0xf2eee3 : 0xdad5c7),
      );
    } else {
      c.instance(
        c.geos.box,
        c.mats.stoneProp,
        xx,
        road.y + 0.46,
        zz,
        0.49,
        0.15,
        0.635,
        p.angle,
        k % 2 ? 0xc4bfae : 0xa6a394,
      );
    }
    c.route.obstacles.push({ x: xx, z: zz, radius: 0.32 });
    if (!finish || k % 2) continue;
    // Solid piers at the ends. Iron stanchions with a second low bar on
    // the alpine and vineyard bridges, one heavy timber rail in Ireland.
    const pier = Math.abs(k) === count, top = road.y + .94;
    if (pier) {
      c.instance(c.geos.box, c.mats.masonry, xx, top - .24, zz, .48, .62, .44, p.angle, finish.face);
      c.instance(c.geos.box, c.mats.plaster, xx, top + .09, zz, .57, .11, .53, p.angle, finish.cap);
    } else {
      c.beam(xx, road.y + .45, zz, xx, top, zz, finish.thickness, c.mats.plain, finish.rail);
    }
    if (k === count) continue;
    for (const y of parapet === 'slate' ? [top] : [top - .23, top]) {
      c.beam(xx, y, zz, xx + f.x * 1.3, y, zz + f.z * 1.3, finish.thickness, c.mats.plain, finish.rail);
    }
  }
}

export function placeBrook(c) {
  return finishSteps(placeBrookSteps(c));
}

// Reserve water before placing walls, field rows, wandering livestock or
// roadside poles. Keep the existing detailed banks independent of the grid.
export function reserveWater(c) {
  for (const { stations, parapet, distance } of c.route.brook.channels) {
    for (let i = 0; i < stations.length; i += 2) {
      const { x, z, width } = stations[i];
      c.reservations.push({ x, z, sx: width + .28, sz: width + .28 });
    }
    if (parapet) for (const side of [-1, 1]) {
      const { x, z } = c.at(distance, side * (c.route.sample(distance).width / 2 + 1.2));
      c.reservations.push({ x, z, sx: 3.5, sz: 3.5 });
    }
  }
}

export function* placeBrookSteps(c) {
  const { channels } = c.route.brook;
  if (!channels.length) return;
  const ripples = c.ownTexture(rippleTexture());
  for (const channel of channels) {
    yield* placeWater(c, channel, ripples);
    plantBanks(c, channel);
  }
}

function* placeWater(c, { distance, stations, bridge, parapet, pond, water, soil }, ripples) {
  const pos = [],
    colors = [],
    uv = [],
    indices = [];
  const bankPos = [],
    bankUV = [],
    bankColors = [],
    bankIndices = [];
  const rib = [-1.25, -0.96, -0.72, 0, 0.72, 0.96, 1.25];
  // Metres beyond the waterline, and how far the bank lies above the ground.
  const margin = [[2.5, -0.4], [1.7, -0.06], [1.05, 0.03], [0.55, 0.03], [0.15, 0.03]];
  const sections = [...margin.map(([gap, bias]) => [-1, gap, bias]), [-0.6, 0, 0.03], [0, 0, 0.03], [0.6, 0, 0.03],
    ...margin.map(([gap, bias]) => [1, gap, bias]).reverse()];
  for (let i = 0; i < stations.length; i++) {
    if (!(i % 16)) yield;
    const q = stations[i],
      prev = stations[Math.max(0, i - 1)],
      next = stations[Math.min(stations.length - 1, i + 1)];
    const dx = next.x - prev.x,
      dz = next.z - prev.z,
      len = Math.hypot(dx, dz),
      nx = -dz / len,
      nz = dx / len;
    // Steep reaches break into riffles, level ones lie still.
    const rush = pond ? 0 : THREE.MathUtils.smoothstep((prev.y - next.y) / len + 0.012 * Math.sin(q.arc * 0.41), 0.016, 0.07);
    // Keep the shallows a metre across even on a broad pond. The last
    // pair of vertices should just disappear under the edge of the bank.
    const shallows = pond ? Math.min(.95, q.width * .42) : 0;
    for (let j = 0; j < rib.length; j++) {
      const s = rib[j];
      const across = pond && s !== 0
        ? Math.sign(s) * (q.width + (Math.abs(j - 3) - 2) * shallows)
        : s * q.width;
      const x = q.x + across * nx, z = q.z + across * nz;
      pos.push(x, q.y, z);
      if (pond) uv.push(x, z);
      else uv.push(across, q.arc);
      // Depth follows the bank that `carve` cut, and falls below zero ashore.
      colors.push(Math.min(0.55, (q.width - Math.abs(across)) * 0.62), rush, pond ? 1 : 0, q.fade);
      if (i && j) {
        const a = i * rib.length + j;
        indices.push(a - rib.length - 1, a - rib.length, a - 1, a - rib.length, a, a - 1);
      }
    }
    for (let j = 0; j < sections.length; j++) {
      const [part, gap, lift] = sections[j],
        ragged = 1 + 0.35 * Math.sin(q.arc * 1.7 + j) * Math.sin(q.arc * 0.63 + j * 2),
        across = pond && Math.abs(part) === .6
          ? Math.sign(part) * (q.width - shallows)
          : part * q.width + Math.sign(part) * gap * ragged,
        x = q.x + across * nx,
        z = q.z + across * nz;
      const y = c.route.heightAt(x, z, distance + q.s);
      const bias = lift + (gap > 1 ? 0.07 * Math.sin(q.arc * 1.13 + j * 1.9) : 0);
      bankPos.push(x, y + bias, z);
      bankUV.push(x * 0.63, z * 0.63);
      // Silt under the water is dark, and the margin stays wet a hand above it.
      const light = (0.9 + 0.08 * Math.sin(q.arc * 0.32 + across)) * THREE.MathUtils.lerp(0.5, 1, THREE.MathUtils.smoothstep(gap, 0.1, 0.8));
      // By the road the bank takes on the colour of the gravel verge that ends there.
      const verge = 1 - THREE.MathUtils.smoothstep(Math.abs(q.l), 5.6, 11);
      bankColors.push(...[2.5, 2.1, 1.5].map((gravel, k) => light * soil[k] * THREE.MathUtils.lerp(1, gravel, verge)));
      if (i && j && Math.abs(q.l) > 4.8) {
        const k = i * sections.length + j,
          n = sections.length;
        bankIndices.push(k - n - 1, k - n, k - 1, k - n, k, k - 1);
      }
    }
    if (!pond && i % 2 === 0) c.shade(q.x, q.z, q.width + 2.3, 0.34);
    // Small cobbles interrupt the shallows. Keep the drivable surface above the culvert clear.
    if (!pond && Math.abs(q.l) > 5.5 && i % 3 === 0) {
      const size = 0.12 + (1 + Math.sin(i * 14.13)) * 0.16;
      const s = (0.6 + 0.23 * Math.sin(i * 0.4)) * (i % 2 ? 1 : -1);
      c.instance(
        i % 2 ? c.geos.boulder : (c.geos.sculptedBoulderB ?? c.geos.boulder),
        c.mats.stone,
        q.x + nx * q.width * s,
        q.y - size * 0.24,
        q.z + nz * q.width * s,
        size * 1.8,
        size * 0.78,
        size,
        i * 0.37,
        0xd2d1c4,
      );
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  yield;
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    normalMap: ripples,
    roughness: 0.3,
    transparent: true,
    depthWrite: false,
  });
  // A low-resolution height map captures the real far bank, including
  // crowns, farm buildings and terrain. A reflected ray samples it only
  // where the pond is drawn. No mirrored scene or second frame buffer.
  const reflectShore = pond && c.caps?.advanced;
  const shoreUniforms = {};
  if (reflectShore) {
    const q = stations[stations.length >> 1], size = 128;
    const { data, left, top } = c.skylight.shoreline(q.x, q.y, q.z, size);
    const map = c.ownTexture(new THREE.DataTexture(data, size, size, THREE.RedFormat));
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    shoreUniforms.uShore = { value: map };
    shoreUniforms.uShoreBounds = { value: new THREE.Vector3(left, top, .5 / size) };
    material.defines = { ...material.defines, REFLECT_SHORE: '' };
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shoreUniforms);
    shader.uniforms.uWaterTime = c.windTime;
    shader.uniforms.uWaterColor = { value: water };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #define STAGE_WATER
        uniform float uWaterTime;
        uniform vec3 uWaterColor;
        #ifdef REFLECT_SHORE
          uniform sampler2D uShore;
          uniform vec3 uShoreBounds;
        #endif`)
      .replace(
        '#include <color_fragment>',
        `float depth = vColor.r, rush = vColor.g, still = vColor.b;
        float current = uWaterTime * mix(1., .18, still);
        vec2 slow = vNormalMapUv * vec2(.52, .23) - vec2(0., current * .13);
        vec2 quick = vNormalMapUv * vec2(1.37, .47) + vec2(current * .02, -current * .52);
        vec4 swell = texture2D(normalMap, slow), chop = texture2D(normalMap, quick);
        // The waterline wanders between the stones.
        depth += (swell.a - .62) * .09;
        float crest = swell.a * .45 + chop.a * .55;
        float foam = .7 * rush * smoothstep(.68, .9, crest) * smoothstep(.0, .06, depth);
        diffuseColor.rgb = mix(uWaterColor, vec3(.40, .41, .38), foam);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 wrinkle = (swell.xy * 2. - 1.) * .16 + (chop.xy * 2. - 1.) * (.12 + .42 * rush);
        #ifdef REFLECT_SHORE
          // The fine ripples filter out at grazing angles. Keep a second,
          // broader set of wind waves moving across the open water.
          vec2 bend = mat2(.8, -.6, .6, .8) * vNormalMapUv;
          vec2 waves = texture2D(normalMap, bend * vec2(.091, .037) + vec2(current * .013, 0.)).xy * 2. - 1.;
          wrinkle += mat2(.8, .6, -.6, .8) * waves * .114;
        #endif
        normal = normalize(tbn * vec3(wrinkle * mix(1., .42, still), 1.));`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // A brook lies in a cut. At the flat angle seen from the road it shows the
        // far bank and the trees, and the sky only where a wave leans back.
        float facing = saturate(dot(normal, geometryViewDir));
        float fresnel = .02 + mix(.6, .84, still) * pow(1. - facing, 4.);
        vec3 ray = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
        float above = ray.y;
        float skyline = mix(mix(.85, .3, vStageSky.x), .04, still);
        float openSky = smoothstep(skyline - .2, skyline + .3 - still * .14, above) * vStageSky.x;
        vec3 bank = (irradiance + iblIrradiance) * RECIPROCAL_PI * vec3(.13, .135, .07);
        #ifdef REFLECT_SHORE
          vec2 origin = (vNormalMapUv - uShoreBounds.xy) * uShoreBounds.z;
          float block = 0.;
          for(int i = 0; i < 12; ++i) {
            float t = float(i) + 1.;
            float d = t * (1.3 + .32 * t);
            vec2 tap = origin + ray.xz * (d * uShoreBounds.z);
            // The footprint widens with distance. This keeps individual grid
            // corners from cutting serrations into reflected silhouettes.
            float h = textureLod(uShore, tap, smoothstep(5., 43., d) * 1.45).r * 31.875 - 2.;
            block = max(block, (h - .14) / d);
          }
          float width = .065 + .30 * min(block, .5);
          openSky = smoothstep(block - width, block + width + .01, above);
          // Upward-facing wavelets pick up lighter leaves near the crown.
          float crown = smoothstep(-.03, max(.1, block), above);
          bank *= mix(1.16, .45, smoothstep(.08, .52, block)) * (.78 + .65 * crown);
        #endif
        reflectedLight.indirectSpecular = fresnel * mix(bank, radiance, openSky);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `// Shallow water is clear, so the bed shows through it.
        float body = max(1. - exp(-max(depth, 0.) * 3.4 / max(facing, .4)), foam);
        float cover = 1. - (1. - body) * (1. - fresnel);
        outgoingLight = (totalDiffuse * body * (1. - still * fresnel * .61) + totalSpecular) / cover;
        diffuseColor.a = cover * smoothstep(0., .03, depth) * vColor.a;
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => reflectShore ? 'stage-pond-v6' : 'stage-water-v5';
  c.carOcclusion.apply(material);
  const stream = new THREE.Mesh(geometry, material);
  stream.name = pond ? 'Pond' : 'Stream';
  stream.receiveShadow = true;
  stream.renderOrder = 1.5;
  c.root.add(stream);
  const bed = new THREE.BufferGeometry();
  bed.setAttribute('position', new THREE.Float32BufferAttribute(bankPos, 3));
  bed.setAttribute('uv', new THREE.Float32BufferAttribute(bankUV, 2));
  bed.setAttribute('color', new THREE.Float32BufferAttribute(bankColors, 3));
  bed.setIndex(bankIndices);
  bed.computeVertexNormals();
  const bankSoilNorm = c.caps?.advanced ? c.texture('geology/soil-relief') : null;
  if (bankSoilNorm) bankSoilNorm.colorSpace = THREE.NoColorSpace;
  const bank = new THREE.Mesh(
    bed,
    c.caps?.advanced
      ? new THREE.MeshStandardMaterial({
          map: c.texture('geology/sand-grit'),
          normalMap: bankSoilNorm,
          normalScale: new THREE.Vector2(0.42, 0.42),
          roughness: 0.94,
          vertexColors: true,
        })
      : new THREE.MeshLambertMaterial({ map: c.texture('geology/sand-grit'), vertexColors: true }),
  );
  bank.receiveShadow = true;
  bank.name = pond ? 'Shore' : 'Stream bank';
  bank.userData.road = true;
  c.root.add(bank);
  if (bridge || pond) return;
  const road = c.route.sample(distance);
  if (parapet) {
    headwall(c, distance, road.width / 2 + 1, road.y - 1.31, parapet);
    headwall(c, distance, -road.width / 2 - 1.36, road.y - 1.31, parapet);
    return;
  }
  headwall(c, distance - 3.0, road.width / 2 + 1.0, road.y - 1.15);
  headwall(c, distance + 1.85, -road.width / 2 - 1.27, road.y - 1.23);
}
