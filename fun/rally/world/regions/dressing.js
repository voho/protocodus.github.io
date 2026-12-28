import { cornerBoards, delineators, gates, gateTape, marshalTents, milestones } from '../structures.js';
import { YARD, noise } from '../geology/surface.js';

export { createPlanting } from '../vegetation.js';

// What the scenery of the stages abroad is put together from. Each region
// module places its own landmarks and then calls these.

// `posts` are the kilometre stones and the reflector posts of a European road.
export function* stageFurniture(c, { posts = true } = {}) {
  gates(c);
  yield;
  marshalTents(c);
  cornerBoards(c);
  yield;
  gateTape(c);
  if (!posts) return;
  milestones(c);
  delineators(c, (x, z, distance) => {
    const { kind, weight } = c.route.fieldAt(x, z, distance);
    return kind !== YARD || weight < 0.5;
  });
}

const choose = (random, list) => list[Math.floor(random() * list.length)];

// Trees stand where the survey found them. `mix` lists [species, share, height],
// or is a function of the place that returns such a list.
export function* woods(c, { tree, horizon }, mix, { cell = 11, tints = [0x9cb376, 0xb3c490, 0x8ea975, 0xc0c589], reach = 214, shrub } = {}) {
  const { route, random } = c, { land } = route, b = route.bounds;
  yield* horizon(mix, reach);
  let n = 0;
  for (let xx = b.minX - reach; xx < b.maxX + reach; xx += cell)
    for (let zz = b.minZ - reach; zz < b.maxZ + reach; zz += cell) {
      if (!(n++ % 32)) yield;
      const x = xx + (random() - 0.5) * cell * 0.96, z = zz + (random() - 0.5) * cell * 0.96, pick = random(), size = random();
      const p = route.project(x, z);
      if (p.offset > reach || p.offset < p.width / 2 + 2.6) continue;
      const { cover } = land.habitat(0, p.lateral, x, z);
      if (random() > cover || !c.free(x, z, 1.8)) continue;
      const kinds = typeof mix === 'function' ? mix(p, x, z) : mix;
      let i = 0, share = pick;
      while (i < kinds.length - 1 && share > kinds[i][1]) share -= kinds[i++][1];
      const [species, , height] = kinds[i];
      tree(x, z, species, height * (0.62 + 0.62 * size), 0.85 + 0.35 * random(), choose(random, tints), p);
      if (!shrub || p.offset > 40 || random() > 0.6) continue;
      const a = random() * 6.28, sx = x + Math.cos(a) * 2.6, sz = z + Math.sin(a) * 2.6, q = route.project(sx, sz);
      if (q.offset > q.width / 2 + 2.4 && c.free(sx, sz, 0.7)) tree(sx, sz, shrub, 1.2 + 1.9 * random(), 1, choose(random, tints), q);
    }
}

// Olives and fruit trees keep to a square grid along the rows of their parcel.
// `kinds` maps a crop to its { species, spacing, height, tints }.
export function* orchards(c, { tree }, kinds, reach = 170) {
  const { route, random } = c, { land, bounds: b } = route;
  let n = 0;
  for (const parcel of land.parcels) {
    const kind = kinds[parcel.kind];
    if (!kind || parcel.maxX < b.minX - reach || parcel.minX > b.maxX + reach || parcel.maxZ < b.minZ - reach || parcel.minZ > b.maxZ + reach) continue;
    const { species, spacing, height, tints } = kind, { along } = parcel;
    const us = parcel.xs.map((x, i) => x * along.x + parcel.zs[i] * along.z), vs = parcel.xs.map((x, i) => parcel.zs[i] * along.x - x * along.z);
    for (let v = Math.min(...vs) + spacing / 2; v < Math.max(...vs); v += spacing)
      for (let u = Math.min(...us) + spacing / 2; u < Math.max(...us); u += spacing) {
        if (!(n++ % 48)) yield;
        const x = u * along.x - v * along.z + (random() - 0.5) * 0.7, z = u * along.z + v * along.x + (random() - 0.5) * 0.7;
        if (random() < 0.04 || land.depth(parcel, x, z) < 2) continue;
        const p = route.project(x, z);
        if (p.offset > reach || p.offset < p.width / 2 + 3.2 || !c.free(x, z, 1.6)) continue;
        tree(x, z, species, height * (0.78 + 0.4 * random()), 0.9 + 0.25 * random(), choose(random, tints), p);
      }
  }
}

// Two rows of trees along each lane that leads to a farm.
export function avenues(c, { tree }, { species = 'cypress', gap = 5.2, height = 10.5, tint = 0xaebf9a } = {}) {
  for (const [, gate, door] of c.farmLanes ?? []) {
    const dx = door.x - gate.x, dz = door.z - gate.z, run = Math.hypot(dx, dz);
    for (let d = 1; d < run - 1; d += gap)
      for (const side of [-3.1, 3.1]) {
        const x = gate.x + (dx * d - dz * side) / run, z = gate.z + (dz * d + dx * side) / run, p = c.route.project(x, z);
        if (c.free(x, z, 0.4) && p.offset - p.width / 2 > 3) tree(x, z, species, height * (0.84 + 0.3 * c.random()), 0.95 + 0.2 * c.random(), tint, p);
      }
  }
}

// Flowers, dry stalks, bushes and loose stones along the road. `drifts` lists
// [plant, height, width, tint] in the order in which they follow each other.
export function* verges(c, { card, tree }, { drifts, bush = 'hazel', bushes = 0.1, stones = 0.2, stone = 0xd1ceba, scrub = 0.5, tints = [0xb3c490, 0x9cb376, 0xc0c589] }) {
  const { route, random } = c;
  let n = 0;
  for (let d = 3; d < route.length; d += 1.7 + random() * 2.4) {
    if (!(n++ % 6)) yield;
    const p = route.sample(d), side = random() < 0.5 ? -1 : 1;
    const at = c.at(d, side * (p.width / 2 + 1.5 + random() ** 1.7 * 15));
    const { weight } = route.fieldAt(at.x, at.z, d);
    if (weight > 0.5 || !c.free(at.x, at.z, 0.4)) continue;
    const spread = 1.2 + random() * 2.6;
    const patch = noise(at.x / 34, at.z / 34, 518) * drifts.length * 0.999;
    const [plant, height, width, tint] = drifts[Math.floor(patch)];
    for (let i = 0, count = 3 + Math.floor(random() * 8); i < count; i++) {
      const a = random() * 6.28, r = Math.sqrt(random()) * spread;
      const x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r, q = route.project(x, z, d), rim = q.offset - q.width / 2;
      if (rim < 1.05 || !c.free(x, z, 0.2)) continue;
      const h = height * (0.62 + 0.62 * random());
      card(plant, x, route.heightAt(x, z, q.distance) - 0.05 - 0.2 * (1 - Math.min(1, rim / 2.9)), z, h, h * width * (0.8 + 0.4 * random()), tint);
    }
    if (random() < scrub * 0.3) {
      const h = 0.35 + 0.9 * random() ** 2;
      card(random() < 0.5 ? 'scrub0' : 'scrub1', at.x, at.y - 0.09, at.z, h, h * (0.9 + 0.4 * random()), choose(random, tints));
    }
    if (random() < stones) {
      const size = 0.12 + random() ** 3 * 0.8;
      c.instance(random() < 0.5 ? c.geos.boulder : c.geos.sculptedBoulderB, c.mats.stone, at.x, at.y - size * 0.1, at.z, size * 1.4, size * 0.8, size * 1.1, random() * 6.28, stone);
    }
    if (random() < bushes) {
      const x = at.x + (random() - 0.5) * 6, z = at.z + (random() - 0.5) * 6, q = route.project(x, z, d), h = 1 + 1.9 * random();
      if (q.offset > q.width / 2 + 2 + h * 0.5 && c.free(x, z, h * 0.5) && route.fieldAt(x, z, d).weight < 0.3) tree(x, z, bush, h, 0.9 + 0.4 * random(), choose(random, tints), q);
    }
  }
}
