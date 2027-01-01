// Surveyed Baltic-datum heights for Hruboskalsko. The local approach to
// Valdštejn is the origin. The route faces southeast along -Z.
import * as THREE from '../../../assets/vendor/three/three.core.min.js';
import { district, rockTown } from './relief-samples.js';
import { addFarDetail } from './regions/far-detail.js';
import { carveGullies } from './geology/erosion.js';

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

export function reliefSurveyUV(x, z) {
  const { latitude, longitude } = reliefLocation(x, z);
  return { u: (longitude - west) / (east - west), v: (latitude - south) / (north - south) };
}

// Past its edge the survey is mirrored, so that the land goes on.
const fold = (t) => 1 - Math.abs(1 - Math.abs(t));
export function reliefUV(x, z) {
  const { u, v } = reliefSurveyUV(x, z);
  return { u: fold(u), v: fold(v) };
}

// Decode on the first Czech stage query. The close survey covers the whole
// ridge. The surrounding 10.5 km district uses a coarser subset of the same grid.
export function unpack(field) {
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

// Bilinear height on one of the packed grids, in metres.
export function sample(field, col, row) {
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

// The same grid through a Catmull-Rom surface, with its slope per cell. The
// flat facets between the survey points would otherwise show as creases.
const wx = new Float64Array(4), wz = new Float64Array(4), gx = new Float64Array(4), gz = new Float64Array(4);
function weigh(t, w, g) {
  w[0] = ((2 - t) * t - 1) * t * 0.5;
  w[1] = ((3 * t - 5) * t * t + 2) * 0.5;
  w[2] = ((4 - 3 * t) * t + 1) * t * 0.5;
  w[3] = (t - 1) * t * t * 0.5;
  g[0] = ((4 - 3 * t) * t - 1) * 0.5;
  g[1] = (9 * t - 10) * t * 0.5;
  g[2] = ((8 - 9 * t) * t + 1) * 0.5;
  g[3] = (3 * t - 2) * t * 0.5;
}
export function sampleSmooth(field, col, row, out) {
  const heights = unpack(field), { width, height } = field;
  const u = clamp((col - field.col) / field.stride, 0, width - 1);
  const v = clamp((row - field.row) / field.stride, 0, height - 1);
  const x = Math.min(width - 2, Math.floor(u)), y = Math.min(height - 2, Math.floor(v));
  weigh(u - x, wx, gx);
  weigh(v - y, wz, gz);
  out.h = out.dx = out.dz = 0;
  for (let j = 0; j < 4; j++) {
    const line = clamp(y + j - 1, 0, height - 1) * width;
    let h = 0, d = 0;
    for (let i = 0; i < 4; i++) {
      const value = heights[line + clamp(x + i - 1, 0, width - 1)];
      h += value * wx[i];
      d += value * gx[i];
    }
    out.h += h * wz[j] * 0.25;
    out.dx += d * wz[j] * 0.25 / field.stride;
    out.dz += h * gz[j] * 0.25 / field.stride;
  }
  return out;
}

const inner = {};
function measured(x, z, out) {
  const { u, v } = reliefUV(x, z);
  const col = 641 * u - 0.5,
    row = 641 * (1 - v) - 0.5;
  const edge = Math.min(
    col - rockTown.col,
    row - rockTown.row,
    rockTown.col + rockTown.width - 1 - col,
    rockTown.row + rockTown.height - 1 - row
  );
  sampleSmooth(edge >= 4 ? rockTown : district, col, row, out);
  if (edge > 0 && edge < 4) {
    const t = THREE.MathUtils.smoothstep(edge, 0, 4);
    sampleSmooth(rockTown, col, row, inner);
    for (const key in out) out[key] = THREE.MathUtils.lerp(out[key], inner[key], t);
  }
  // From the axes of the survey to those of the stage, per metre.
  const east16 = out.dx * 641 / (metersPerLon * (east - west)), south16 = out.dz * 641 / (metersPerLat * (north - south));
  out.dx = east16 * cos + south16 * sin;
  out.dz = -east16 * sin + south16 * cos;
  return out;
}
export const { height: reliefHeight, spur: reliefSpur } = carveGullies(measured, { strength: 0.8 });

// The hills beyond the terrain tiles, out to where the haze takes over.
export function* buildFarReliefSteps(ctx) {
  const { root, route, texture } = ctx,
    { land } = route,
    { reach } = land;
  const bounds = {
    minX: Math.floor((route.bounds.minX - 215) / 128) * 128,
    maxX: Math.ceil((route.bounds.maxX + 215) / 128) * 128,
    minZ: Math.floor((route.bounds.minZ - 210) / 128) * 128,
    maxZ: Math.ceil((route.bounds.maxZ + 210) / 128) * 128
  };
  const { minX, maxX, minZ, maxZ } = bounds;
  const material = new THREE.MeshLambertMaterial({ map: texture(land.photo, true), vertexColors: true });
  if (route.site.region) addFarDetail(material, ctx);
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
    const { u, v } = land.surveyUV(x, z);
    return Math.min(u, v) < 0 || Math.max(u, v) > 1;
  });
  const rings = [0];
  while (rings.at(-1) < reach) {
    const prev = rings.at(-1);
    rings.push(Math.min(reach, prev + clamp(prev * 0.055, 12, Math.max(60, reach / 40))));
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
        colors = [],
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
        const start = land.surveyUV(x, z),
          end = land.surveyUV(x + dx * reach, z + dz * reach);
        let shown = 1;
        for (const key of ['u', 'v']) {
          if (end[key] < 0) shown = Math.min(shown, (start[key] - 0.00001) / (start[key] - end[key]));
          if (end[key] > 1) shown = Math.min(shown, (0.99999 - start[key]) / (end[key] - start[key]));
        }
        if (atEdge) shown = Math.max(shown, 0.4);
        rays.push({ x, z, dx: dx * shown, dz: dz * shown });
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
          const y = ring === 0 ? route.heightAt(x, z) : land.height(x, z) - 130 * THREE.MathUtils.smoothstep(r, (reach * 30) / 47, reach);
          const image = land.uv(x, z);
          current.push({ column: j, index: positions.length / 3 });
          positions.push(x, y, z);
          uv.push(image.u, image.v);
          const spur = land.spur(x, z);
          colors.push(1 + spur * .24, 1 + spur * .16, 1 + spur * .1);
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
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = land.name;
      mesh.userData.hill = mesh.userData.relief = true;
      root.add(mesh);
    }
  }
}
