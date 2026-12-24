// Surveyed Baltic-datum heights for Hruboskalsko. The local approach to
// Valdštejn is the origin. The route faces southeast along -Z.
import * as THREE from '../../../assets/vendor/three/three.core.min.js';
import { finishSteps } from './construction.js';
import { district, rockTown } from './relief-samples.js';

const originLat = 50.5615,
  originLon = 15.1662;
const metersPerLat = 111244,
  metersPerLon = 70855;
const bearing = (130 * Math.PI) / 180;
const sin = Math.sin(bearing),
  cos = Math.cos(bearing);
const west = 15.1,
  east = 15.248,
  south = 50.502,
  north = 50.596;
const clamp = THREE.MathUtils.clamp;

export function reliefLocal(latitude, longitude) {
  const e = (longitude - originLon) * metersPerLon;
  const n = (latitude - originLat) * metersPerLat;
  return { x: e * cos - n * sin, z: -e * sin - n * cos };
}

export function reliefLocation(x, z) {
  return {
    latitude: originLat + (-x * sin - z * cos) / metersPerLat,
    longitude: originLon + (x * cos - z * sin) / metersPerLon
  };
}

function surveyUV(x, z) {
  const { latitude, longitude } = reliefLocation(x, z);
  return { u: (longitude - west) / (east - west), v: (latitude - south) / (north - south) };
}

// Past its edge the survey is mirrored, so that the land goes on.
const fold = (t) => 1 - Math.abs(1 - Math.abs(t));
export function reliefUV(x, z) {
  const { u, v } = surveyUV(x, z);
  return { u: fold(u), v: fold(v) };
}

// Decode on the first Czech stage query. The close survey covers the whole
// ridge. The surrounding 10.5 km district uses a coarser subset of the same grid.
function unpack(field) {
  if (field.heights) return field.heights;
  const bytes = atob(field.packed);
  const heights = new Int16Array(field.width * field.height);
  let i = 0;
  for (let y = 0; y < field.height; y++) {
    let previous = 0;
    for (let x = 0; x < field.width; x++) {
      let value = 0,
        shift = 0,
        byte;
      do {
        byte = bytes.charCodeAt(i++);
        value |= (byte & 127) << shift;
        shift += 7;
      } while (byte & 128);
      previous += (value >>> 1) ^ -(value & 1);
      heights[y * field.width + x] = previous;
    }
  }
  field.heights = heights;
  return heights;
}

function sample(field, col, row) {
  const heights = unpack(field);
  const u = clamp((col - field.col) / field.stride, 0, field.width - 1);
  const v = clamp((row - field.row) / field.stride, 0, field.height - 1);
  const x = Math.min(field.width - 2, Math.floor(u)),
    y = Math.min(field.height - 2, Math.floor(v));
  const i = y * field.width + x;
  const top = THREE.MathUtils.lerp(heights[i], heights[i + 1], u - x);
  const bottom = THREE.MathUtils.lerp(heights[i + field.width], heights[i + field.width + 1], u - x);
  return THREE.MathUtils.lerp(top, bottom, v - y) * 0.25;
}

export function reliefHeight(x, z) {
  const { u, v } = reliefUV(x, z);
  const col = 641 * u - 0.5,
    row = 641 * (1 - v) - 0.5;
  const edge = Math.min(
    col - rockTown.col,
    row - rockTown.row,
    rockTown.col + rockTown.width - 1 - col,
    rockTown.row + rockTown.height - 1 - row
  );
  if (edge >= 4) return sample(rockTown, col, row);
  const background = sample(district, col, row);
  if (edge <= 0) return background;
  return THREE.MathUtils.lerp(background, sample(rockTown, col, row), THREE.MathUtils.smoothstep(edge, 0, 4));
}

export function buildCzechRelief(ctx, groundBounds) {
  return finishSteps(buildCzechReliefSteps(ctx, groundBounds));
}

export function* buildCzechReliefSteps(ctx, groundBounds) {
  const { root, route, texture } = ctx;
  const bounds = groundBounds ?? {
    minX: Math.floor((route.bounds.minX - 215) / 128) * 128,
    maxX: Math.ceil((route.bounds.maxX + 215) / 128) * 128,
    minZ: Math.floor((route.bounds.minZ - 210) / 128) * 128,
    maxZ: Math.ceil((route.bounds.maxZ + 210) / 128) * 128
  };
  const { minX, maxX, minZ, maxZ } = bounds;
  const material = new THREE.MeshLambertMaterial({ map: texture('relief-ortho', true) });
  const corners = [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ]
  ];
  const outward = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ];
  // A stage that reaches over the edge of the survey still needs hills behind it.
  const atEdge = corners.some(([x, z]) => {
    const { u, v } = surveyUV(x, z);
    return Math.min(u, v) < 0 || Math.max(u, v) > 1;
  });
  const rings = [0];
  while (rings.at(-1) < 2350) {
    const prev = rings.at(-1);
    rings.push(Math.min(2350, prev + clamp(prev * 0.055, 12, 60)));
  }
  for (let side = 0; side < 4; side++) {
    const next = (side + 1) % 4;
    const [ax, az] = corners[side],
      [bx, bz] = corners[next];
    // Match every 8 m vertex along the inner grid. Separate spans allow far
    // slopes behind the chase camera to be culled without submitting the ring.
    const cells = Math.ceil(Math.hypot(ax - bx, az - bz) / 8);
    for (let first = 0; first < cells; first += 64) {
      yield;
      const steps = Math.min(64, cells - first),
        columns = steps + 1;
      const positions = [],
        uv = [],
        indices = [];
      // Clip the far ends of rays to the photographed area. This matters at
      // the diagonal corners because the survey is north-up and the road is rotated.
      const rays = [];
      for (let j = 0; j < columns; j++) {
        const t = (first + j) / cells;
        const x = THREE.MathUtils.lerp(ax, bx, t),
          z = THREE.MathUtils.lerp(az, bz, t);
        const dx = THREE.MathUtils.lerp(outward[side][0], outward[next][0], t);
        const dz = THREE.MathUtils.lerp(outward[side][1], outward[next][1], t);
        const start = surveyUV(x, z),
          end = surveyUV(x + dx * 2350, z + dz * 2350);
        let reach = 1;
        for (const key of ['u', 'v']) {
          if (end[key] < 0) reach = Math.min(reach, (start[key] - 0.00001) / (start[key] - end[key]));
          if (end[key] > 1) reach = Math.min(reach, (0.99999 - start[key]) / (end[key] - start[key]));
        }
        if (atEdge) reach = Math.max(reach, 0.4);
        rays.push({ x, z, dx: dx * reach, dz: dz * reach });
      }
      let previous = [];
      for (let ring = 0; ring < rings.length; ring++) {
        const r = rings[ring],
          current = [];
        const spacing = (Math.hypot(bx - ax, bz - az) + 2 * r) / cells;
        const targetSpacing = clamp(8 + r * 0.13, 8, 72);
        const stride = 4 * spacing <= targetSpacing ? 4 : 2 * spacing <= targetSpacing ? 2 : 1;
        for (let j = 0; ; j = Math.min(steps, j + stride)) {
          const ray = rays[j];
          const x = ray.x + ray.dx * r,
            z = ray.z + ray.dz * r;
          // The far rim sinks below the horizon, where its cut edge would show.
          const y = ring === 0 ? route.heightAt(x, z) : reliefHeight(x, z) - 130 * THREE.MathUtils.smoothstep(r, 1500, 2350);
          const image = reliefUV(x, z);
          current.push({ column: j, index: positions.length / 3 });
          positions.push(x, y, z);
          uv.push(image.u, image.v);
          if (j === steps) break;
        }
        // Stitch the two rows one triangle at a time so that every fine
        // boundary vertex also belongs to the adjacent, coarser row.
        if (previous.length) {
          let a = 0,
            b = 0;
          while (a < previous.length - 1 || b < current.length - 1) {
            const prevNext = previous[a + 1],
              currNext = current[b + 1];
            if (prevNext && (!currNext || prevNext.column <= currNext.column)) {
              indices.push(previous[a].index, prevNext.index, current[b].index);
              a++;
            } else {
              indices.push(previous[a].index, currNext.index, current[b].index);
              b++;
            }
          }
        }
        previous = current;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'Hruboskalsko · DMR 5G';
      root.add(mesh);
    }
  }
}
