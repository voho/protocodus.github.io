import { hash, noise, smooth } from '../geology/surface.js';

// The wooded shelves frame alternating views into the cleft. These pockets
// use their own seed so the village, forest and collision layout stay stable.
export function* plantCragWoodland(c, tree, card) {
  if (!c.cragTalus?.length) return;
  const { route } = c;
  const woods = [
    // Centre on the forward stage, side, length, depth, mature tree height.
    [0.246, 1, 29, 26, 11],
    [0.261, -1, 31, 21, 12],
    [0.272, 1, 33, 27, 13],
    [0.281, -1, 29, 24, 10],
    [0.289, 1, 36, 31, 15],
    [0.301, -1, 22, 18, 7],
    [0.31, 1, 35, 29, 14],
    [0.32, -1, 29, 23, 12],
    [0.33, 1, 34, 28, 11],
    [0.343, -1, 37, 27, 13],
  ];
  const planted = (c.ledgePlants ?? [])
    .filter((p) => p.grounded && p.species)
    .map((p) => ({ x: p.x, z: p.z, radius: 0.21 * p.h }));
  const tones = [0xb6c69d, 0x9eaf84, 0xc0ca95, 0x9bb19a, 0xb2be89];
  for (const [index, [center, side, length, depth, canopy]] of woods.entries()) {
    const seed = 91 + index * 19;
    for (let i = 0; i < 136; i++) {
      if (!(i % 12)) yield;
      const u = hash(seed, i, 41) * 2 - 1;
      const v = hash(seed, i, 73);
      const distance = route.length * center + length * u;
      const road = route.sample(distance);
      const shore = 2.7 + v * depth * (0.7 + 0.3 * Math.sqrt(1 - u * u));
      const p = c.at(distance, side * (road.width / 2 + shore));
      const q = route.project(p.x, p.z, distance);
      const verge = q.offset - q.width / 2;
      if (verge < 2.7 || !c.free(p.x, p.z, 0.18)) continue;
      const patch = noise(p.x * 0.11, p.z * 0.11, seed);
      const tone = tones[Math.floor(hash(seed, i, 54) * tones.length)];
      if (i < 65 && patch > 0.19) {
        const mature = i < 32;
        const choice = hash(seed, i, 9);
        const h = mature
          ? canopy * (0.65 + 0.65 * hash(seed, i, 7)) * (0.63 + 0.37 * smooth(3, 10, verge))
          : 1.7 + 3.4 * hash(seed, i, 15);
        const radius = (mature ? 0.18 : 0.25) * h;
        if (verge < radius + 2.4 || !c.free(p.x, p.z, mature ? 0.78 : 0.42)) continue;
        if (c.cragTalus.some((r) => (r.x - p.x) ** 2 + (r.z - p.z) ** 2 < (r.radius + 0.21) ** 2)) continue;
        if (planted.some((t) => (t.x - p.x) ** 2 + (t.z - p.z) ** 2 < (radius + t.radius) ** 2)) continue;
        const species = mature
          ? choice < 0.42
            ? 'pine'
            : choice < 0.74
              ? 'beech'
              : 'spruce'
          : choice < 0.58
            ? 'hazel'
            : choice < 0.83
              ? 'spruce'
              : 'beech';
        tree(p.x, p.z, species, h, 0.83 + 0.32 * hash(seed, i, 14), tone, q);
        planted.push({ x: p.x, z: p.z, radius });
      } else {
        const kind = patch < 0.3 ? 'flora/bilberry' : patch < 0.62 ? 'flora/bracken0' : 'scrub1';
        for (let j = 0; j < 4; j++) {
          const x = p.x + (hash(seed + j, i, 17) - 0.5) * 2.7;
          const z = p.z + (hash(seed + j, i, 28) - 0.5) * 2.7;
          const pr = route.project(x, z, distance);
          if (pr.offset - pr.width / 2 < 1.85 || !c.free(x, z, 0.04)) continue;
          const h = 0.33 + 0.77 * hash(seed + j, i, 45);
          card(kind, x, route.heightAtProjection(x, z, pr) - 0.07, z, h, h * (0.82 + 0.5 * patch), tone);
        }
      }
    }
  }
}
