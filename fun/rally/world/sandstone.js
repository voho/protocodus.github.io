import * as THREE from 'three';
import { normalSteps } from './mesh-normals.js';
import { finishSteps } from './construction.js';
import { hash, noise, smooth } from './geology/surface.js';
import { rockShelves } from './geology/rock-shelves.js';
import { dressTalus } from './geology/talus.js';
import { rockMaterial } from './geology/rock-material.js';
import { fieldstones } from './geology/fieldstone.js';

const TAU = 2 * Math.PI;
const arcGap = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function indexSurface(batch, offset, top, columns, rings, level, jump) {
  const index = batch.indices[level],
    stride = columns + 1;
  let previous = 0;
  for (let row = jump; previous < rings; row += jump) {
    const current = Math.min(row, rings);
    for (let i = 0; i < columns; i += jump) {
      const a = offset + previous * stride + i,
        b = offset + current * stride + i;
      index.push(a, b, a + jump, a + jump, b, b + jump);
    }
    previous = current;
  }
  for (let i = 0; i < columns; i += jump)
    index.push(offset + rings * stride + i, top, offset + rings * stride + i + jump);
}

export function sandstone(c) {
  const material = rockMaterial(c);
  const stones = fieldstones(c);
  const lithologies = [
    [1.0, 0.96, 0.89],
    [1.02, 0.89, 0.74],
    [0.83, 0.86, 0.81],
    [1.08, 0.98, 0.82],
    [0.88, 0.86, 0.77],
  ];
  const debris = new THREE.DodecahedronGeometry(1, 0);
  const debrisMat = new THREE.MeshStandardMaterial({ map: c.texture('geology/tower-face'), roughness: 1 });
  debrisMat.userData.range = 130;
  const shelves = rockShelves();
  c.ledgePlants = [];
  c.cragTalus = [];
  const clusters = new Map();

  function place(x, z, base, rx, rz, height, { pines = true, pineHeight, obstacle = true, bench = false, outcrop } = {}) {
    // A fixed set of survey parameters also keeps neighbouring stands stable
    // if a tower is rendered at a different mesh resolution.
    // A hand-placed outcrop has its own survey so it cannot reshuffle
    // the trees, houses or trackside obstacles generated later.
    const plan = Array.from({ length: 26 }, (_, i) => outcrop == null ? c.random() : hash(i, outcrop, 447));
    const seed = (plan[0] * 65535) | 0,
      angle = (plan[1] - 0.5) * 0.88;
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    const transform = (u, v) => [x + u * cs - v * sn, z + u * sn + v * cs];
    const spans = [];
    const split = plan[2] > 0.13 && height > 8;
    const across = plan[3] > 0.42;
    const long = across ? rx : rz;
    const gap = split ? Math.min(long * 0.29, 0.22 + 1.18 * plan[4]) : 0;
    const cut = long * ((plan[5] > 0.5 ? 1 : -1) * (0.08 + plan[6] * 0.38));
    // Prospect rocks carry masonry on a full-width load-bearing bench.
    const form = bench ? 0 : Math.floor(plan[11] * 4);
    if (form === 2 && long > 3.7 && height > 13) {
      const first = -long * (0.33 + 0.13 * plan[4]);
      const second = long * (0.46 + 0.18 * plan[6]);
      spans.push(
        [-long, first - gap * 0.55],
        [first + gap * 0.55, second - gap * 0.5],
        [second + gap * 0.5, long],
      );
    } else if (split && !bench) spans.push([-long, cut - gap / 2], [cut + gap / 2, long]);
    else spans.push([-long, long]);
    const largest = Math.max(...spans.map(([a, b]) => b - a));
    const field = noise(x * 0.021, z * 0.021, 680) * 0.76 + plan[8] * 0.24;
    const stone = lithologies[field < 0.3 ? 2 : field < 0.44 ? 0 : field < 0.59 ? 3 : field < 0.72 ? 1 : 4];
    const key = Math.floor(x / 80) + '/' + Math.floor(z / 80);
    if (!clusters.has(key))
      clusters.set(key, { pos: [], col: [], uv: [], weather: [], seams: [], indices: [[], [], []] });
    const batch = clusters.get(key);
    const beds = [];
    // Differential weathering can expose a thick pair of adjacent beds on
    // one block and leave most of its neighbour as a single sheer face.
    const bedCount = 1 + Math.floor(plan[9] * 4);
    let bedHeight = 0.10 + plan[22] * 0.24;
    for (let i = 0; i < bedCount && bedHeight < 0.88; i++) {
      beds.push({
        y: height * bedHeight,
        depth: 0.12 + plan[12 + i] ** 1.6 * 0.91,
        turn: TAU * plan[17 + i],
        tilt: (plan[(i + 1) % 6] - 0.5) * 0.16,
        width: 0.14 + plan[i + 2] * 0.47,
      });
      bedHeight += 0.09 + 0.31 * plan[7 + i];
    }
    const candidates = [];
    for (let part = 0; part < spans.length; part++) {
      const [lo, hi] = spans[part],
        mid = (lo + hi) * 0.5,
        half = (hi - lo) * 0.5;
      const w = across ? half : rx,
        l = across ? rz : half;
      const cx = across ? mid : 0,
        cz = across ? 0 : mid;
      const main = hi - lo === largest;
      // Narrow fins lose their upper beds faster than the massive blocks.
      // Keep enough of the rib below a joint to support its cap.
      const H = bench ? height : Math.min(height * (main ? 1 : 0.43 + 0.43 * plan[20 + part]), 8 + Math.min(w, l) * 9.5);
      const shoulder = 1 - smooth(1.2, 3.4, Math.min(w, l));
      const direction = TAU * plan[23] + part * 1.36,
        crown = bench ? 0.88 : 0.67 + 0.21 * plan[24];
      const leanX = (plan[14 + part] - 0.5) * w * (bench ? 0.32 : 0.63),
        leanZ = (plan[18 + part] - 0.5) * l * (bench ? 0.32 : 0.63);
      const faceSeam = TAU * plan[10 + part],
        alcove = TAU * plan[6 + part];
      const caveY = H * (0.17 + 0.39 * plan[16 + part]);
      const rings = [
        0, 0.028, 0.07, 0.13, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.75, 0.8, 0.85, 0.89, 0.925, 0.95,
        0.975, 1,
      ].map((t) => t * H);
      for (const bed of beds)
        for (const v of [-1.7, -0.38, 0.38, 1.25]) {
          const level = bed.y + v * bed.width;
          if (level > H * 0.012 && level < H * 0.98) rings.push(level);
        }
      if (!bench) {
        for (const t of [0.18, 0.33, 0.41, 0.48, 0.575, 0.65, 0.73, 0.79, 0.825, 0.87, 0.935, 0.965, 0.987])
          rings.push(t * H);
      }
      rings.sort((a, b) => a - b);
      const n = 48,
        offset = batch.pos.length / 3,
        perimeter = 4 * (w + l) * 0.94;
      const [topX, topZ] = transform(cx + leanX, cz + leanZ);
      const topY = base + H + 0.23;
      // A through-going joint splits the upper block into unequal lobes. The
      // same plane cuts the roof, raised shoulder and nearly vertical faces.
      const jointX = Math.cos(direction + 0.67),
        jointZ = Math.sin(direction + 0.67);
      const jointOffset = (plan[12 + part] - 0.5) * 0.79;
      const splitDepth = bench ? 0 : Math.min(H * 0.11, Math.max(w, l) * (0.27 + plan[4] * 0.26));
      const joint = (u, v, t) => {
        const dist =
          u * jointX + v * jointZ - jointOffset - 0.09 * Math.sin(t * 4 + direction) - 0.11 * (1 - t);
        const width = 0.074 + 0.054 * plan[16];
        return Math.exp(-((dist / width) ** 2));
      };
      const dome = bench ? 0.07 : Math.min(H * 0.082, Math.min(w, l) * (0.32 + 0.3 * plan[2]));
      const terrace = 0.19 + 0.4 * plan[13 + part];
      const broken = !bench && (form === 2 || plan[19] > 0.49);
      const ringsRim = [];
      const startIndex = batch.indices[0].length;
      // Ring samples share each column's bearing, cross-section and eroded
      // bed orientation. Evaluate those landform parameters once per column.
      const roundness = form === 1 ? 4.2 : form === 3 ? 8.2 : 6.0;
      const columns = Array.from({ length: n }, (_, i) => {
        const a = (i / n) * TAU,
          ca = Math.cos(a),
          sa = Math.sin(a);
        const flat = (Math.abs(ca) ** roundness + Math.abs(sa) ** roundness) ** (-1 / roundness);
        const u = ca * flat,
          v = sa * flat,
          wave = Math.sin(2 * a + direction);
        const erosion = beds.map((bed) => ({
          bed,
          tilt: bed.tilt * (u * w + v * l),
          ripple: 0.3 * Math.sin(2 * a + bed.turn),
          exposed: smooth(-0.24, 0.81, Math.cos(a - bed.turn) + 0.32 * wave),
        }));
        return {
          a,
          u,
          v,
          wave,
          erosion,
          capStart: crown + 0.034 * Math.sin(a + direction),
          crestAxis: 0.51 * Math.sin(a + direction) + 0.34 * Math.sin(2 * a - direction),
          cheek: 0.5 + 0.5 * Math.cos(a - direction),
        };
      });
      for (const h of rings) {
        const t = h / H,
          closed = smooth(0.72, 1, t);
        const seam = faceSeam + 0.065 * Math.sin(t * 4 + direction) + t * 0.14;
        const archBearing = alcove + 0.15 * Math.sin(t * 5 + direction);
        for (let i = 0; i <= n; i++) {
          const { a, u, v, wave, erosion, capStart, crestAxis, cheek } = columns[i % n];
          const cap = smooth(capStart, 1, t),
            capRound = bench ? 0.32 : 0.27 + 0.29 * plan[25];
          const splitFace = joint(u, v, t) * smooth(0.24, 0.86, t);
          const crestSplit = splitDepth * splitFace * closed;
          const buttress = 0.5 + 0.5 * Math.cos(a - direction - 0.7);
          const blockAge = noise(u * 1.8 + seed, v * 1.8 + t * 1.35, part) - 0.5;
          const crest = crestAxis * closed * (bench ? 1 : Math.min(3.4, H * 0.14));
          let loss = 0,
            shade = 0;
          for (const { bed, exposed, tilt, ripple } of erosion) {
            const shifted = h - bed.y - tilt - ripple;
            const groove = Math.exp(-((shifted / bed.width) ** 2));
            const ledge = Math.exp(-(((shifted - bed.width * 0.95) / (bed.width * 0.7)) ** 2));
            loss += bed.depth * exposed * (groove - 0.47 * ledge);
            shade += groove * exposed * 0.36;
          }
          const cleftDist = arcGap(a, seam);
          const fissure = Math.exp(-((cleftDist / 0.14) ** 2)) * (0.4 + 0.6 * smooth(0.05, 0.41, t));
          const archX = arcGap(a, archBearing);
          const arch = Math.exp(-((archX / 0.51) ** 2) - ((h - caveY) / (H * 0.105)) ** 2);
          loss += fissure * Math.min(1.05, w * 0.22) + arch * Math.min(1.3, l * 0.35);
          const foot = 1 + 0.075 * (1 - smooth(0.02, 0.18, t));
          const bevel = capRound * cap + 0.055 * smooth(0.62, 0.86, t);
          // Resistant capstone on an undercut neck, slanted rock fin, or a
          // shoulder broken off along a diagonal joint. The same bedding and
          // weather process runs across each of these different silhouettes.
          let outline = 0;
          if (form === 1) {
            const neck = Math.exp(-(((t - 0.67 - cheek * 0.045) / 0.17) ** 2));
            outline = -0.19 * neck + 0.095 * smooth(0.735, 0.83, t) * (1 - cap);
          } else if (form === 2) {
            outline = -(0.095 + 0.23 * cheek) * smooth(0.35, 0.93, t) + 0.095 * (1 - smooth(0.13, 0.42, t));
          } else if (form === 3) {
            outline =
              -0.34 * smooth(0.32 + cheek * 0.18, 0.56 + cheek * 0.19, t) * cheek +
              0.14 * (1 - smooth(0.26, 0.49, t)) * cheek;
          }
          // A broken sandstone slab retreats discontinuously at its bedding
          // plane. The opposite flank retains its mass down to a talus toe.
          if (broken) {
            const ledgeY = terrace + 0.074 * wave + 0.06 * cheek;
            outline -= 0.28 * buttress * smooth(ledgeY - 0.012, ledgeY + 0.055, t);
            outline += 0.12 * buttress * (1 - smooth(0.1, 0.28, t));
          }
          if (!bench) {
            loss += 0.1 * Math.min(w, l) * splitFace;
            const channels = Math.sin(5 * a + direction + 0.17 * Math.sin(t * 5));
            loss += Math.max(0, channels) ** 4 * (0.13 + 0.15 * cheek) * smooth(0.27, 0.66, t);
            // Hard beds stand out as ledges at the same height all around the
            // rock and soft ones weather back. Between two seams the wall is one
            // block, set a little in or out from its neighbours.
            const level = base + h + seed;
            const hard = noise(level * 0.62, seed * 0.13, 91), arc = a * perimeter * 0.16;
            const ledges = smooth(0.4, 0.46, hard) + smooth(0.58, 0.63, hard);
            const beds = level * 0.4 + 0.6 * noise(arc * 0.2, seed, 33), k = Math.floor(beds), within = beds - k;
            const set = (j) => noise(arc * 0.5 + j * 3.7, j * 1.9, seed + 7) - 0.5;
            const block = set(k - 1) + (set(k) - set(k - 1)) * smooth(0, 0.16, within);
            const seamed = Math.exp(-(((within - 0.08) / 0.09) ** 2)) * noise(arc * 0.6, k * 2.3, seed + 3);
            const chips = noise(arc * 1.7, (base + h) * 1.4, seed + 5) - 0.5;
            loss += Math.min(1, Math.min(w, l) * 0.28) * (0.42 * (1 - ledges * 0.5) * (0.5 + 0.5 * noise(arc * 0.4, level * 0.3, 12)) + 0.62 * block + 0.36 * seamed + 0.22 * chips);
          }
          const scale = Math.max(0.46 + .25 * shoulder, foot - bevel + outline) + (bench ? 0.14 : 0.28) * blockAge;
          const xx = cx + u * Math.max(w * 0.27, w * scale - loss) + t * leanX;
          const zz = cz + v * Math.max(l * 0.27, l * scale - loss) + t * leanZ;
          const [wx, wz] = transform(xx, zz);
          const wy = base + h + crest - crestSplit + (t * 0.08 + 0.06) * wave;
          if (h === H) ringsRim.push({ x: wx, y: wy, z: wz, u, v, crease: splitFace });
          batch.pos.push(wx, wy, wz);
          const uvx = (i / n) * Math.max(1, Math.round(perimeter / 5.25)) + plan[2 + part] * 8;
          batch.uv.push(uvx, wy / 4.6 + plan[5 + part] * 12);
          const runnel = smooth(0.34, 0.82, noise(u * 3.8 + t * 0.12 + seed, v * 3.4 + t * 0.38, 17));
          const shadeUnder = shade + arch * 0.21 + fissure * 0.36 + splitFace * 0.42;
          const crust = (0.13 + runnel * 0.95 + arch * 0.29) * (1 - smooth(0.85, 1, t) * 0.9);
          const iron =
            smooth(0.46, 0.82, noise(u * 2.35 + t * 2.0 + seed, v * 1.8 - t * 0.72, 56)) *
            (1 - smooth(0.49, 0.86, t)) *
            (0.4 + 0.6 * arch);
          const damp =
            (1 - smooth(0.04, 0.24, t)) * (0.34 + 0.66 * noise(wx * 0.32, wz * 0.32, seed)) + shade * 0.18;
          const light =
            1.08 + 0.14 * cap - shadeUnder * 0.5 + 0.09 * (noise(wx * 0.29, wz * 0.29 + wy * 0.18, 49) - 0.5);
          batch.col.push(
            stone[0] * light * (1.02 + iron * 0.21),
            stone[1] * light * (1.02 - iron * 0.18),
            stone[2] * light * (1.035 - iron * 0.33),
          );
          batch.weather.push(damp, crust);
        }
      }
      // Concentric rings carry the joint and dome across the roof. A fan
      // from the outer edge would span its cleft and stretch the face texture.
      const capRows = [0.78, 0.55, 0.32, 0.14];
      for (const r of capRows) {
        for (let i = 0; i <= n; i++) {
          const rim = ringsRim[i];
          const cut = joint(r * rim.u, r * rim.v, 1);
          const wx = topX + (rim.x - topX) * r,
            wz = topZ + (rim.z - topZ) * r;
          const wy = topY + (rim.y - topY) * r + dome * (1 - r * r) - splitDepth * (cut - r * rim.crease);
          batch.pos.push(wx, wy, wz);
          batch.uv.push(wx * 0.21, wz * 0.21);
          const tone = 1.09 - 0.18 * cut;
          batch.col.push(stone[0] * tone, stone[1] * tone, stone[2] * (tone + 0.025));
          batch.weather.push(0.06 + 0.29 * cut, 0.075 + 0.34 * cut);
        }
      }
      const top = batch.pos.length / 3;
      const middleCut = joint(0, 0, 1);
      batch.pos.push(topX, topY + dome - splitDepth * middleCut, topZ);
      batch.uv.push(topX * 0.21, topZ * 0.21);
      batch.col.push(stone[0] * 1.08, stone[1] * 1.08, stone[2] * 1.11);
      batch.weather.push(0.06 + 0.29 * middleCut, 0.075 + 0.34 * middleCut);
      const lastRing = rings.length - 1 + capRows.length;
      indexSurface(batch, offset, top, n, lastRing, 0, 1);
      indexSurface(batch, offset, top, n, lastRing, 1, 2);
      indexSurface(batch, offset, top, n, lastRing, 2, 4);
      batch.seams.push({ offset, rings: lastRing + 1, columns: n });
      shelves.addSection(batch, startIndex, batch.indices[0].length, offset);
      if (pines) {
        // Try the shoulders of companion blocks as well as the main crown.
        for (let k = 0; k < 3; k++) {
          const bearing = TAU * hash(part, k, seed),
            radial = 0.31 + hash(k, part, seed + 4) * 0.64;
          const [px, pz] = transform(
            cx + leanX + Math.cos(bearing) * w * radial,
            cz + leanZ + Math.sin(bearing) * l * radial,
          );
          candidates.push({ x: px, z: pz, shrub: k === 1 || (main && spans.length > 1 && plan[2] > 0.34) });
        }
      }
    }
    // Fallen wedges and spalls accumulate under broken faces in small fans.
    for (let k = 0; outcrop == null && k < 8; k++) {
      const phi = TAU * hash(k, 1, seed),
        reach = 1.08 + hash(k, 2, seed) * 0.69;
      const [px, pz] = transform(Math.cos(phi) * rx * reach, Math.sin(phi) * rz * reach);
      const near = c.route.project(px, pz);
      const size = 0.2 + hash(k, 3, seed) ** 2 * 0.96;
      if (near.offset < near.width / 2 + size + 0.8 || near.offset > 32) continue;
      if (size > 0.52 && k % 2 === 0) {
        const scan = k % 4 === 0 ? 1 : 2 + Math.floor(hash(seed, 2, 63) * 7);
        stones.place(scan, px, pz, size * 1.13, size * 0.85, size, phi, seed + k);
        continue;
      }
      const py = c.route.heightAt(px, pz, near.distance);
      c.instance(
        debris,
        debrisMat,
        px,
        py + size * 0.16,
        pz,
        size * (0.78 + hash(k, 4, seed)),
        size * 0.51,
        size * 0.76,
        phi,
        hash(k, 5, seed) > 0.42 ? 0xb6af9a : 0x959583,
        phi * 0.48,
        phi * 0.27,
      );
      if (size > 0.63) c.route.obstacles.push({ x: px, z: pz, radius: size * 0.73 });
    }
    c.skylight.cover(x, z, rx, rz, base + height);
    c.shade(x, z, Math.max(rx, rz) * 1.43, 0.68);
    if (outcrop == null) c.reservations.push({ x, z, sx: rx + 1, sz: rz + 1, bedrock: !bench });
    if (!bench) {
      dressTalus(c, stones, { x, z }, rx, rz, angle, seed);
      const q = c.route.project(x, z);
      const t = c.route.character(q.distance);
      if (t > 0.22 && t < 0.41 && q.offset < 43) shelves.feet.push({ x, z, rx, rz, angle, seed });
    }
    if (obstacle) c.route.obstacles.push({ x, z, radius: Math.max(rx, rz) * 1.1 });
    if (pines) {
      shelves.sites.push({ candidates, base, height, pineHeight: pineHeight ?? 3.6 + c.random() * 4.7 });
    }
    return base + height;
  }
  place.finish = () => finishSteps(place.finishSteps());
  place.finishSteps = function* () {
    yield* stones.borderSteps();
    yield* shelves.plant(c);
    for (const b of clusters.values()) {
      yield;
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geom.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geom.setAttribute('weather', new THREE.Float32BufferAttribute(b.weather, 2));
      const Attr = b.pos.length / 3 > 65535 ? THREE.Uint32BufferAttribute : THREE.Uint16BufferAttribute;
      const levels = b.indices.map((list) => new Attr(list, 1));
      geom.setIndex(levels[0]);
      yield* normalSteps(geom);
      // Cylindrical UVs have duplicated vertices along their meridian. The
      // two copies must share a lighting normal at every level of detail.
      const normals = geom.attributes.normal.array;
      for (const { offset, rings, columns } of b.seams) {
        for (let row = 0; row < rings; row++) {
          const left = 3 * (offset + row * (columns + 1)),
            right = left + 3 * columns;
          const x = normals[left] + normals[right],
            y = normals[left + 1] + normals[right + 1],
            z = normals[left + 2] + normals[right + 2];
          const inv = 1 / (Math.hypot(x, y, z) || 1);
          normals[left] = normals[right] = x * inv;
          normals[left + 1] = normals[right + 1] = y * inv;
          normals[left + 2] = normals[right + 2] = z * inv;
        }
      }
      geom.computeBoundingSphere();
      const mesh = new THREE.Mesh(geom, material);
      mesh.userData.levels = levels;
      mesh.userData.range = 980;
      c.root.add(mesh);
    }
    clusters.clear();
  };
  return place;
}
