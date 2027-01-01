import { sample, sampleSmooth } from '../relief.js';
import { carveGullies } from '../geology/erosion.js';
import { HEATH, YARD, noise, smooth } from '../geology/surface.js';

// A region's surveyed land. Its grids run north-up in the metres of the stage,
// so east is +x and north is -z. Heights are relative to the region's datum.
// `yards` are parcels of our own, which lie over the surveyed fields. A survey
// from the air sees water as level ground: below `lake` metres it is dug out.
export function openSurvey({ near, far, cover, photo, location, datum, fields }, { headland = [4.5, 6.5], yards = [], lake = -Infinity, gullies } = {}) {
  const [latitude, longitude, perLatitude, perLongitude] = location;
  const at = (grid, x, z) => sample(grid, (x - grid.x) / grid.step, (grid.north + z) / grid.step);
  for (const grid of [near, far, cover]) Object.assign(grid, { col: 0, row: 0, stride: 1 });

  const { height, spur } = carveGullies(ground, { calm: lake, ...gullies, hold: farmed });
  const inner = {};
  function ground(x, z, out) {
    const col = (x - near.x) / near.step, row = (near.north + z) / near.step;
    const edge = Math.min(col, row, near.width - 1 - col, near.height - 1 - row);
    survey(edge >= 4 ? near : far, x, z, out);
    if (edge > 0 && edge < 4) {
      survey(near, x, z, inner);
      for (const key in out) out[key] += (inner[key] - out[key]) * smooth(0, 4, edge);
    }
    if (out.h < lake + 0.8) out.h -= 4 * (1 - smooth(lake - 0.2, lake + 0.8, out.h));
  }
  function survey(grid, x, z, out) {
    sampleSmooth(grid, (x - grid.x) / grid.step, (grid.north + z) / grid.step, out);
    out.dx /= grid.step;
    out.dz /= grid.step;
  }
  // The plough has filled in most of the gullies of a field.
  const plot = {};
  function farmed(x, z) {
    crop(x, z, 1e3, 0, plot);
    return 1 - plot.weight * (plot.kind === YARD ? 0.9 : plot.kind === HEATH ? 0.2 : 0.45);
  }

  // One byte per cell: trees in the high half, bare rock or scree in the low half.
  let woods, rocks;
  function split() {
    sample(cover, 0, 0);
    woods = { ...cover, heights: cover.heights.map((v) => (v >> 4) * 4) };
    rocks = { ...cover, heights: cover.heights.map((v) => (v & 15) * 4) };
  }
  const trees = (x, z) => (woods ?? split(), at(woods, x, z) / 15);
  const bare = (x, z) => (rocks ?? split(), at(rocks, x, z) / 15);

  const parcels = [...yards, ...fields].map(([kind, angle, tone, ...ring]) => {
    const xs = ring.filter((_, i) => i % 2 === 0), zs = ring.filter((_, i) => i % 2).map((north) => -north);
    const turn = (angle * Math.PI) / 180;
    return {
      kind, tone: tone / 9, xs, zs,
      // Unit vector along the rows.
      along: { x: Math.cos(turn), z: -Math.sin(turn) },
      minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
    };
  });
  const size = 48, index = new Map(), key = (i, j) => i * 65536 + j;
  for (const parcel of parcels)
    for (let i = Math.floor(parcel.minX / size); i <= Math.floor(parcel.maxX / size); i++)
      for (let j = Math.floor(parcel.minZ / size); j <= Math.floor(parcel.maxZ / size); j++) {
        if (!index.has(key(i, j))) index.set(key(i, j), []);
        index.get(key(i, j)).push(parcel);
      }

  // How far a point lies inside a parcel, in metres. Below zero it is outside.
  function depth({ xs, zs }, x, z) {
    let inside = false, nearest = Infinity;
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
      const dx = xs[i] - xs[j], dz = zs[i] - zs[j];
      if (zs[i] > z !== zs[j] > z && x < (dx * (z - zs[j])) / dz + xs[j]) inside = !inside;
      const t = Math.min(1, Math.max(0, ((x - xs[j]) * dx + (z - zs[j]) * dz) / (dx * dx + dz * dz)));
      nearest = Math.min(nearest, (x - xs[j] - dx * t) ** 2 + (z - zs[j] - dz * t) ** 2);
    }
    return inside ? Math.sqrt(nearest) : -Math.sqrt(nearest);
  }

  function crop(x, z, rim, cover, out = {}) {
    out.kind = out.weight = 0;
    out.parcel = null;
    for (const parcel of index.get(key(Math.floor(x / size), Math.floor(z / size))) ?? []) {
      if (x < parcel.minX || x > parcel.maxX || z < parcel.minZ || z > parcel.maxZ) continue;
      const edge = depth(parcel, x, z);
      if (edge <= 0) continue;
      out.kind = parcel.kind;
      out.parcel = parcel;
      out.weight = smooth(0.2, 1.4, edge) * (parcel.kind === YARD ? smooth(0, 1, rim) : smooth(...headland, rim));
      break;
    }
    return out;
  }

  function habitat(fraction, lateral, x, z, shade = 0) {
    const stand = noise(x / 42, z / 42, 836), ragged = noise(x / 11, z / 11, 419);
    const cover = Math.min(1, smooth(0.3, 0.72, trees(x, z) + (ragged - 0.5) * 0.36) * (0.8 + 0.2 * stand) + shade * 0.6);
    return { cover, wet: Math.min(1, noise(x / 28, z / 28, 160) * 0.58 + shade * 0.15) };
  }

  const surveyUV = (x, z) => ({
    u: (x - photo.x + photo.half) / (2 * photo.half),
    v: (-z - photo.north + photo.half) / (2 * photo.half),
  });
  return {
    // Mist fills the valleys and the peaks rise from it. Its edge is soft, or
    // it would lie below a mountain road like a sea.
    mistTop: 40, mistLayer: [-60, 140],
    datum, height, spur, lake, trees, bare, parcels, depth, crop, habitat, surveyUV,
    // Outside the survey the interpolator repeats the last texel. Do not
    // stretch a thin belt of trees over the far hills or across a bay.
    surveyed: (x, z) => x >= cover.x && x <= cover.x + (cover.width - 1) * cover.step
      && z >= -cover.north && z <= (cover.height - 1) * cover.step - cover.north,
    uv(x, z) {
      const { u, v } = surveyUV(x, z);
      return { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) };
    },
    local: (lat, lon) => ({ x: (lon - longitude) * perLongitude, z: (latitude - lat) * perLatitude }),
    location: (x, z) => ({ latitude: latitude - z / perLatitude, longitude: longitude + x / perLongitude }),
  };
}
