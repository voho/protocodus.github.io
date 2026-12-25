import { cornerBoards, delineators, gates, gateTape, marshalTents, milestones } from '../structures.js';
import { createPlanting } from '../vegetation.js';

// What the scenery of the stages abroad is put together from. Each region
// module places its own landmarks and then calls these.

export function* stageFurniture(c) {
  gates(c);
  yield;
  marshalTents(c);
  cornerBoards(c);
  yield;
  milestones(c);
  gateTape(c);
  delineators(c);
}

const choose = (random, list) => list[Math.floor(random() * list.length)];

// Trees stand where the survey found them. `mix` lists [species, share, height].
export function* woods(c, mix, { cell = 11, tints = [0x9cb376, 0xb3c490, 0x8ea975, 0xc0c589], reach = 214 } = {}) {
  const { route, random } = c, { land } = route, b = route.bounds;
  const { tree } = createPlanting(c);
  let n = 0;
  for (let xx = b.minX - reach; xx < b.maxX + reach; xx += cell)
    for (let zz = b.minZ - reach; zz < b.maxZ + reach; zz += cell) {
      if (!(n++ % 32)) yield;
      const x = xx + (random() - 0.5) * cell * 0.96, z = zz + (random() - 0.5) * cell * 0.96, pick = random(), size = random();
      const p = route.project(x, z);
      if (p.offset > reach || p.offset < p.width / 2 + 2.6) continue;
      const { cover } = land.habitat(0, p.lateral, x, z);
      if (random() > cover || !c.free(x, z, 1.8)) continue;
      let i = 0, share = pick;
      while (i < mix.length - 1 && share > mix[i][1]) share -= mix[i++][1];
      const [species, , height] = mix[i];
      tree(x, z, species, height * (0.62 + 0.62 * size), 0.85 + 0.35 * random(), choose(random, tints), p);
    }
}
