/* Static colliders: tree trunks, rocks, posts, poles and buildings, as
   upright cylinders and yawed boxes, each with a floor and a top.

   A query is a sphere: every solid it overlaps answers with the horizontal
   push-out normal (from the solid toward the sphere's centre), how deep the
   sphere is in, the solid's kind and its top, so a caller can tell a wall
   from something a wheel might clear. Solids sit in a uniform grid of cells
   keyed by integer pair; a solid is listed in every cell its footprint
   touches, and a query visits the cells under its own footprint, so neither
   side ever scans the whole set.

   Yaw is three.js `rotation.y`: a box's local +x is (cos yaw, 0, −sin yaw)
   in the world and its local +z is (sin yaw, 0, cos yaw). */
import { TERRAIN } from './config.js';
import { PROP_KINDS } from './scatter.js';

export const SOLID = { tree: 0, rock: 1, building: 2, post: 3, pole: 4 };

/* What registerSolids makes of each scattered set, at instance scale 1,
   taken from the asset notes (assets/models/*.md). A cylinder entry is
   { r, h }; a building is a list of boxes [x, z, hx, hz, h] in the prop's
   own frame (+z down the trail at yaw 0). Trees collide on the trunk at
   head height, not the crown. Rocks bring their own radius from scatter;
   their height is per kind. Fence rails are a thin box from each post to
   the next in its run. */
export const SOLID_SIZES = {
  trees: [{ r: 0.3, h: 22 }, { r: 0.3, h: 24 }],
  rocks: TERRAIN.rocks.map(([h]) => ({ h })),
  fencePosts: { r: 0.08, h: 1.2, rail: 0.05 },
  tapePoles: { r: 0.03, h: 1.2 },
  props: {
    // The walls behind the start line; the deck in front is ridden.
    startHut: [[0, -2.5, 1.6, 1.5, 4.4]],
    // The two legs of the arch, 3.3 m either side of the line.
    finishArch: [[3.3, 0, 0.3, 0.6, 4.55], [-3.3, 0, 0.3, 0.6, 4.55]],
    chalet: [[0, 0, 4.5, 3.5, 7.3]],
    hayBarn: [[0, 0, 2.0, 2.5, 4.3]],
    sign: [[0, 0, 0.05, 0.05, 2.4]],
  },
};

export function createSolids(cell = 8) {
  const inverse = 1 / cell;
  // Per solid: type (0 cylinder, 1 box), x, z, r or hx, hz, cos, sin, y0, y1, kind.
  const data = [];
  const STRIDE = 10;
  const cells = new Map();
  // Stamp per solid of the last query that tested it, so one listed in two
  // cells under the query is answered once.
  let stamps = new Uint32Array(64);
  let stamp = 0;

  const key = (ix, iz) => (ix + 32768) * 65536 + (iz + 32768);

  function insert(id, minX, minZ, maxX, maxZ) {
    for (let ix = Math.floor(minX * inverse); ix <= Math.floor(maxX * inverse); ix++) {
      for (let iz = Math.floor(minZ * inverse); iz <= Math.floor(maxZ * inverse); iz++) {
        const k = key(ix, iz);
        let list = cells.get(k);
        if (!list) cells.set(k, list = []);
        list.push(id);
      }
    }
    if (id >= stamps.length) {
      const grown = new Uint32Array(stamps.length * 2);
      grown.set(stamps);
      stamps = grown;
    }
  }

  function addCylinder(x, z, r, y0, y1, kind) {
    const id = data.length / STRIDE;
    data.push(0, x, z, r, 0, 1, 0, y0, y1, kind);
    insert(id, x - r, z - r, x + r, z + r);
    return id;
  }

  function addBox(x, z, hx, hz, yaw, y0, y1, kind) {
    const id = data.length / STRIDE;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    data.push(1, x, z, hx, hz, c, s, y0, y1, kind);
    const ex = Math.abs(c) * hx + Math.abs(s) * hz;
    const ez = Math.abs(s) * hx + Math.abs(c) * hz;
    insert(id, x - ex, z - ez, x + ex, z + ez);
    return id;
  }

  /* Writes up to out.length / 5 hits. A sphere whose centre is inside a box
     is pushed out through the nearest face. */
  function query(x, y, z, r, out) {
    const max = Math.floor(out.length / 5);
    if (++stamp === 0xffffffff) { stamps.fill(0); stamp = 1; }
    let n = 0;
    const x0 = Math.floor((x - r) * inverse), x1 = Math.floor((x + r) * inverse);
    const z0 = Math.floor((z - r) * inverse), z1 = Math.floor((z + r) * inverse);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const list = cells.get(key(ix, iz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const id = list[k];
          if (stamps[id] === stamp) continue;
          stamps[id] = stamp;
          const o = id * STRIDE;
          if (y + r <= data[o + 7] || y - r >= data[o + 8]) continue;
          const dx = x - data[o + 1], dz = z - data[o + 2];
          let nx, nz, depth;
          if (data[o] === 0) {
            const dist = Math.sqrt(dx * dx + dz * dz);
            depth = r + data[o + 3] - dist;
            if (depth <= 0) continue;
            if (dist > 1e-9) { nx = dx / dist; nz = dz / dist; } else { nx = 1; nz = 0; }
          } else {
            const hx = data[o + 3], hz = data[o + 4], c = data[o + 5], s = data[o + 6];
            // Into the box's frame: u along its local x, v along its local z.
            const u = dx * c - dz * s, v = dx * s + dz * c;
            const cu = u < -hx ? -hx : u > hx ? hx : u;
            const cv = v < -hz ? -hz : v > hz ? hz : v;
            let nu, nv;
            if (cu !== u || cv !== v) {
              const du = u - cu, dv = v - cv;
              const dist = Math.sqrt(du * du + dv * dv);
              depth = r - dist;
              if (depth <= 0) continue;
              nu = du / dist; nv = dv / dist;
            } else if (hx - Math.abs(u) < hz - Math.abs(v)) {
              depth = r + hx - Math.abs(u);
              nu = u < 0 ? -1 : 1; nv = 0;
            } else {
              depth = r + hz - Math.abs(v);
              nu = 0; nv = v < 0 ? -1 : 1;
            }
            nx = nu * c + nv * s;
            nz = -nu * s + nv * c;
          }
          const w = n * 5;
          out[w] = nx;
          out[w + 1] = nz;
          out[w + 2] = depth;
          out[w + 3] = data[o + 9];
          out[w + 4] = data[o + 8];
          if (++n === max) return n;
        }
      }
    }
    return n;
  }

  return {
    addCylinder, addBox, query,
    get count() { return data.length / STRIDE; },
  };
}

/* Every collider of the course, from the scatter sets. Each solid reaches
   half a metre into the ground, so a wheel in a dip beside a rock still
   meets it. */
export function registerSolids(solids, scattered, sizes = SOLID_SIZES) {
  const { trees, rocks, fencePosts, tapePoles, props } = scattered;
  const footing = 0.5;

  for (let i = 0; i < trees.count; i++) {
    const size = sizes.trees[trees.kind[i]];
    const scale = trees.scale[i];
    solids.addCylinder(trees.x[i], trees.z[i], size.r * scale, trees.y[i] - footing, trees.y[i] + size.h * scale, SOLID.tree);
  }
  for (let i = 0; i < rocks.count; i++) {
    const h = sizes.rocks[rocks.kind[i]].h * rocks.scale[i];
    solids.addCylinder(rocks.x[i], rocks.z[i], rocks.r[i], rocks.y[i] - footing, rocks.y[i] + h, SOLID.rock);
  }

  const post = sizes.fencePosts;
  for (let i = 0; i < fencePosts.count; i++) {
    const x = fencePosts.x[i], y = fencePosts.y[i], z = fencePosts.z[i];
    solids.addCylinder(x, z, post.r, y - footing, y + post.h, SOLID.post);
    if (i + 1 < fencePosts.count && fencePosts.run[i + 1] === fencePosts.run[i]) {
      const nx = fencePosts.x[i + 1], nz = fencePosts.z[i + 1];
      const top = Math.max(y, fencePosts.y[i + 1]) + post.h;
      solids.addBox(0.5 * (x + nx), 0.5 * (z + nz), 0.5 * Math.hypot(nx - x, nz - z), post.rail,
        Math.atan2(z - nz, nx - x), Math.min(y, fencePosts.y[i + 1]) - footing, top, SOLID.post);
    }
  }

  const pole = sizes.tapePoles;
  for (let i = 0; i < tapePoles.count; i++) {
    solids.addCylinder(tapePoles.x[i], tapePoles.z[i], pole.r, tapePoles.y[i] - footing, tapePoles.y[i] + pole.h, SOLID.pole);
  }

  for (let i = 0; i < props.count; i++) {
    const boxes = sizes.props[PROP_KINDS[props.kind[i]]];
    if (!boxes) continue;
    const yaw = props.yaw[i], c = Math.cos(yaw), s = Math.sin(yaw);
    for (const [bx, bz, hx, hz, h] of boxes) {
      // The box centre from the prop's frame into the world, by the same yaw.
      const x = props.x[i] + bx * c + bz * s;
      const z = props.z[i] - bx * s + bz * c;
      solids.addBox(x, z, hx, hz, yaw, props.y[i] - footing, props.y[i] + h, SOLID.building);
    }
  }
  return solids;
}
