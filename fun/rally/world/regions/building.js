import * as THREE from 'three';
import { architecture } from '../architecture/masonry.js';

// In the order in which they stand in regions/signs.webp.
const places = ['Gletsch', 'Furkapass', 'Riquewihr', 'Hunawihr', 'Zahara de la Sierra', 'Gordes', 'Sénanque', 'San Martino', 'Torre a Castello', 'Covered bridge',
  'Fahan', 'Slea Head', 'Coumeenoole', 'White Domes', 'Pléhérel', 'Cap Fréhel', 'Lìm Mông', 'Khau Phạ'];

const facing = (dx, dz) => Math.atan2(dx, dz);

// Sets down the models of scripts/rally/models. Their front is +z and the ground
// lies at y = 0, with some wall below it for a slope.
export function builder(c, models) {
  const kit = architecture(c), { route } = c, boxes = new Map(), surfaces = new Map();
  // Keep the actual front of each building. Households, windows and
  // shopfronts share its footing, including along the inside of a bend.
  const houses = [];

  // The size without the joinery that is only drawn up close.
  function box(name) {
    if (!boxes.has(name)) {
      const total = new THREE.Box3();
      for (const { geometry, reach } of models[name]) {
        geometry.computeBoundingBox();
        if (reach !== 'near') total.union(geometry.boundingBox);
      }
      boxes.set(name, total);
    }
    return boxes.get(name);
  }

  // Posts along the outside of a plan of half sizes `hu` and `hv`, where a car can get to it.
  function solid(f, u, v, hu, hv) {
    const r = Math.min(0.9, hu, hv), sides = [];
    for (const [half, other, along] of [[hu, hv, true], [hv, hu, false]]) {
      const count = Math.max(1, Math.ceil((2 * (half - r)) / 1.5));
      for (let i = 0; i <= count; i++)
        for (const side of [-1, 1]) {
          const a = (half - r) * ((2 * i) / count - 1), b = side * (other - r);
          sides.push(along ? [a, b] : [b, a]);
        }
    }
    for (const [a, b] of sides) {
      const { x, z } = f.map([u + a, 0, v + b]), near = route.project(x, z);
      if (near.offset < 40 && near.offset > near.width / 2 + r + 0.2) route.obstacles.push({ x, z, radius: r });
    }
  }

  // Looks towards `angle`: the front of the model points along (sin, cos) of it.
  // `plan` lists the solid parts as [u, v, half width, half depth], `eaves` is how
  // far the roof stands out over them.
  function place(name, x, z, angle, { paint, scale = 1, y, sink = 0, eaves = 0.45, plan, cutBank = false, footing = 0xc9bda6 } = {}) {
    const b = box(name), level = kit.frame(x, 0, z, angle);
    const u0 = b.min.x * scale + eaves, u1 = b.max.x * scale - eaves, v0 = b.min.z * scale + eaves, v1 = b.max.z * scale - eaves;
    const middle = (u0 + u1) / 2, centre = (v0 + v1) / 2;
    if (y === undefined) y = Math.max(level.ground(middle, v1 + 0.6), level.ground(middle, centre) - 2.2) + 0.06 - sink;
    const f = kit.frame(x, y, z, angle);
    f.model(models[name], paint, scale);
    houses.push({ name, f, scale, paint, box: b });
    const parts = plan ?? [[middle, centre, (u1 - u0) / 2, (v1 - v0) / 2]];
    let top = y + b.max.y * scale;
    for (const [u, v, hu, hv] of parts) {
      const low = Math.min(...[[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1]].map(([i, j]) => f.ground(u + i * hu, v + j * hv)));
      const base = b.min.y * scale;
      if (low < base + 0.1) f.box('rubble', footing, u, (low - 0.4 + base + 0.3) / 2, v, 2 * hu + 0.16, base + 0.7 - low, 2 * hv + 0.16, 620);
      const footprint = f.reserve(u, v, hu + 0.5, hv + 0.5);
      if (cutBank) footprint.cutHeight = y - 0.06;
      const { sx, sz } = footprint;
      const at = f.map([u, 0, v]);
      c.skylight.cover(at.x, at.z, sx * 1.15, sz * 1.15, y + (top - y) * 0.8);
      solid(f, u, v, hu, hv);
    }
    return f;
  }

  // Beside the road, with the front to it. `side` is 1 on the right, and
  // `setback` runs from the edge of the road to the front of the model.
  function beside(name, distance, side, setback, { turn = 0, ...options } = {}) {
    const p = route.sample(distance), b = box(name), scale = options.scale ?? 1;
    const at = c.at(distance, side * (p.width / 2 + setback + b.max.z * scale));
    const f = place(name, at.x, at.z, facing(-side * Math.cos(p.heading), -side * Math.sin(p.heading)) + turn, options);
    Object.assign(houses.at(-1), { distance, side, setback });
    return f;
  }

  // A row of houses, each next to the one before, however the road bends.
  // `each(i)` returns { name, setback, gap, ...options } or nothing for a gap of 6 m.
  function street(from, to, side, each) {
    let last = null;
    const spot = (d, setback, depth) => c.at(d, side * (route.sample(d).width / 2 + setback + depth));
    for (let d = from, i = 0; d < to; i++) {
      const house = each(i);
      if (!house) {
        d += 6;
        last = null;
        continue;
      }
      const { name, setback = 1.5, gap = 0, ...options } = house, b = box(name), scale = options.scale ?? 1;
      const half = ((b.max.x - b.min.x) / 2 - (options.eaves ?? 0.45)) * scale, depth = b.max.z * scale;
      if (last) for (; d < to; d += 0.2) {
        // Neighbours meet at the front on the inside of a bend, and at the front too on the outside.
        const here = spot(d, setback, 0);
        if (Math.hypot(here.x - last.x, here.z - last.z) >= last.half + half + gap) break;
      }
      else d += half;
      if (d >= to) return;
      beside(name, d, side, setback, options);
      last = { ...spot(d, setback, 0), half, depth };
    }
  }

  // For what stands in many places, such as posts, kerbs and lengths of wall.
  // Returns a function that puts one down. `range` is how far away it is seen, and
  // `leafy` is for plants, whose leaves have no thickness.
  function repeated(name, range, leafy = false) {
    const parts = models[name].map(({ finish, geometry }) => {
      const key = (leafy ? 'leaf' : finish) + '/' + range;
      if (!surfaces.has(key)) {
        const source = leafy ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }) : kit.material(finish);
        const material = source.clone();
        if (leafy) material.defines = { STAGE_COVER: '' };
        material.onBeforeCompile = source.onBeforeCompile;
        material.customProgramCacheKey = source.customProgramCacheKey;
        Object.assign(material.userData, { range, cellSize: range <= 140 ? 64 : 160 });
        surfaces.set(key, material);
      }
      return { geometry, material: surfaces.get(key) };
    });
    return (x, y, z, angle, { scale = 1, stretch = 1, tint = 0xffffff, pitch = 0, roll = 0 } = {}) => {
      for (const { geometry, material } of parts) c.instance(geometry, material, x, y, z, scale * stretch, scale, scale, angle, tint, pitch, roll);
    };
  }

  // Lays pieces of `length` metres end to end, `lateral(d)` metres to the right of the road.
  function* along(from, to, length, lateral, put) {
    const at = (d) => c.at(d, lateral(d));
    let a = at(from);
    for (let d = from, i = 0; d < to; i++) {
      let e = d + length, b = at(e);
      // The outside of a bend is longer than the road and the inside is shorter.
      for (let k = 0; k < 4; k++) {
        const reached = Math.hypot(b.x - a.x, b.z - a.z);
        e = d + Math.min((e - d) * (length / Math.max(reached, 0.1)), length * 3);
        b = at(e);
      }
      if (e > to + length / 2) return;
      const dx = b.x - a.x, dz = b.z - a.z, run = Math.hypot(dx, dz);
      put({ a, b, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, along: Math.atan2(-dz, dx), run, slope: Math.atan2(b.y - a.y, run), distance: (d + e) / 2, i });
      a = b;
      d = e;
      if (!(i % 24)) yield;
    }
  }

  // The name of a place, painted by scripts/rally/models/paint-signs.py. It is read
  // by those who drive the stage from its start, or by the others when `reverse` is set.
  function sign(name, distance, side, { width = 2.1, setback = 1.7, reverse = false } = {}) {
    const p = route.sample(distance), at = c.at(distance, side * (p.width / 2 + setback)), index = places.indexOf(name);
    const heading = p.heading + (reverse ? Math.PI : 0), f = kit.frame(at.x, at.y, at.z, facing(-Math.sin(heading), Math.cos(heading)));
    const half = width / 2, low = 1.5, high = low + width / 4, u = (index % 2) / 2, v = 1 - (3 + Math.floor(index / 2)) / 16;
    f.surface('signage', 0xffffff, [[-half, low, 0.03], [half, low, 0.03], [half, high, 0.03], [-half, high, 0.03]],
      [[u, v - 1 / 16], [u + 0.5, v - 1 / 16], [u + 0.5, v], [u, v]], 300);
    f.quad('metal', 0x8d9294, [half, low, 0.02], [-half, low, 0.02], [-half, high, 0.02], [half, high, 0.02], 1, 1, 300);
    for (const post of [-0.72, 0.72]) {
      f.rod('metal', 0x9a9fa0, [post * half, -0.5, 0], [post * half, high + 0.04, 0], 0.035, 0.035, 6, 300);
      const { x, z } = f.map([post * half, 0, 0]);
      route.obstacles.push({ x, z, radius: 0.12 });
    }
  }

  return { ...kit, place, beside, solid, street, repeated, along, box, sign, houses };
}

// Outcrops of the living rock: blocks half buried in the slope, close together.
// They lie from `near` to `far` metres off the road and are `size` metres from the middle to the edge.
export function crags(c, spots, tint) {
  const { route, random } = c, color = new THREE.Color();
  for (const [from, to, side, near, far, size, share = 1] of spots)
    for (let d = from; d < to; d += size * 1.3) {
      if (random() > share) continue;
      const p = route.sample(d), lateral = side * (p.width / 2 + near + random() * (far - near)), { x, z } = c.at(d, lateral);
      const wide = size * (1 + 0.9 * random()), high = size * (0.62 + 0.4 * random()), deep = size * (0.6 + 0.4 * random()), q = route.project(x, z, d);
      if (q.offset - q.width / 2 < deep + 1 || !c.free(x, z, deep * 0.5)) continue;
      // The lower side of a slope decides how deep a block sits in it.
      const ground = (l) => route.heightAt(x + Math.cos(p.heading) * l, z + Math.sin(p.heading) * l, q.distance);
      const y = Math.min(ground(-deep * 0.7), ground(deep * 0.7)) + high * 0.12;
      c.instance(random() < 0.5 ? c.geos.sculptedBoulderA : c.geos.sculptedBoulderB, c.mats.stone, x, y, z, wide, high, deep,
        Math.PI / 2 - p.heading + (random() - 0.5) * 0.4 + (random() < 0.5 ? Math.PI : 0), color.set(tint).multiplyScalar(0.84 + 0.26 * random()), (random() - 0.5) * 0.2, (random() - 0.5) * 0.2);
      c.reservations.push({ x, z, sx: deep, sz: deep });
      if (q.offset > 40) continue;
      for (const l of [-0.5, 0, 0.5]) route.obstacles.push({ x: x + Math.sin(p.heading) * wide * l, z: z - Math.cos(p.heading) * wide * l, radius: deep * 0.75 });
    }
}

// Round bales on the fields of the given kinds.
export function bales(c, kinds, spacing = 46) {
  const { route, random } = c, { land } = route;
  for (const parcel of land.parcels) {
    if (!kinds.includes(parcel.kind)) continue;
    for (let x = parcel.minX; x < parcel.maxX; x += spacing)
      for (let z = parcel.minZ; z < parcel.maxZ; z += spacing) {
        const px = x + random() * spacing, pz = z + random() * spacing, turn = random() * Math.PI, size = 0.95 + random() * 0.16;
        if (land.depth(parcel, px, pz) < 5) continue;
        const p = route.project(px, pz), rim = p.offset - p.width / 2;
        if (rim < 7 || rim > 230 || !c.free(px, pz, 1.5) || land.trees(px, pz) > 0.4) continue;
        (c.baled ??= new Set()).add(parcel);
        c.reservations.push({ x: px, z: pz, sx: 1.5, sz: 1.5 });
        const put = () => c.instance(c.geos.hayBale, c.mats.hayProp, px, route.heightAt(px, pz, p.distance) - 0.04, pz, size, size, size, turn);
        if (rim < 34) c.knockable({ x: px, z: pz, radius: 0.7, mass: 240 }, put);
        else put();
      }
  }
}
