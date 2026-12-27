import { footpath } from '../../architecture/driveways.js';
import { resident } from '../../architecture/neighbours.js';
import { runoutLength } from '../../../road-surface.js';

// Shared gravel aprons run behind the paddock fences. The narrower spurs
// serve the wind pumps. Keep the primary gravel strips clear of machinery.
export function serviceTracks(c, set, tower) {
  const { route } = c;
  // A pump and a bin can share a chainage on opposite sides of the road.
  const fronts = { barn: 9.46, silo: 3.26, windPump: 1.27, bins: 5 };
  const door = (name, d) => set.houses.find(h => h.name === name && h.distance === d).f.map([0, 0, fronts[name]]);
  const lane = (index, t) => {
    const [, a, b] = c.farmLanes[index];
    return { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) };
  };
  const path = (width, ...points) => footpath(c, points.map(p => Array.isArray(p) ? c.at(...p) : p), width);

  // The homestead at the start has grain storage across the lane.
  path(3.65, lane(0, .76), [79, 27], [83, 30], door('barn', 86));
  path(3.21, [83, 30], [101, 29], [112, 33], door('silo', 112));
  path(1.48, lane(0, 1), [67, 39], door('windPump', 66));
  path(3.15, [44, -route.sample(45).width / 2 - 6], [46, -12], [53, -25], [66, -33], door('bins', 66));
  // One entrance for the farmhouse, red barn and pair of silos.
  path(3.81, lane(1, .84), [1890, 30], [1908, 31], door('barn', 1908));
  path(3.02, [1908, 31], [1929, 33], door('silo', 1934));
  path(1.45, lane(1, 1), [1880, 42], door('windPump', 1880));
  path(3.27, lane(2, 1), [2384, 28.5], [2379, 29.5], door('bins', 2378));
  path(3.5, lane(2, .92), [2400, 23], [2406, 14.1], [2414, 12.8], door('barn', 2416));
  // The lakeside lane branches well short of the milk chute.
  path(3.45, lane(4, .71), [3391, 20], [3407, 18], [3419, 15], door('barn', 3420));
  path(3.08, lane(4, 1), [3391, 26], door('silo', 3392));
  path(1.41, lane(4, .45), [3365, 16], [3334, 19], [3330, 30], door('windPump', 3330));
  path(3.46, lane(5, .76), [4100, -21], [4077, -22], [4070, -25], door('barn', 4070));
  path(3.1, [4100, -21], door('bins', 4100));
  path(3.32, [4548, -3.52], [4548, -10], [4556, -18], door('bins', 4556));

  // Winterset's water tower is on the skyline, beyond the timed run.
  // Extend the section road along the ridge and turn in to the ladder.
  const end = route.sample(route.length);
  const ahead = d => ({ x: end.x + d * Math.sin(end.heading), z: end.z - d * Math.cos(end.heading) });
  const start = ahead(runoutLength - .18), goal = tower.map([0, 0, 6.32]);
  const access = [start, ahead(62)];
  for (let t = .1; t < .99; t += .1)
    access.push({ x: start.x + t * (goal.x - start.x), z: start.z + t * (goal.z - start.z) });
  footpath(c, [...access, goal], 4.3);
}

// A small timber fishing dock. The landward boards sit just above the
// bank, with the posts and the footway located from the actual waterline.
export function fishingDock(c, set) {
  const { stations } = c.route.brook.channels.find(w => w.pond);
  const i = stations.findIndex(q => q.s > -27);
  const a = stations[i - 1], q = stations[i], b = stations[i + 1];
  const yaw = Math.atan2(b.z - a.z, a.x - b.x);
  const dock = set.frame(q.x - Math.sin(yaw) * q.width, q.y + .47, q.z - Math.cos(yaw) * q.width, yaw, 300);
  const join = dock.map([0, 0, -1.68]), mouth = 3397;
  footpath(c, [c.at(mouth, -c.route.sample(mouth).width / 2), c.at(mouth + .45, -5.7), join], 1.58);
  dock.reserve(0, 1.58, 1.48, 3.79);
  for (const s of [-1, 1]) {
    dock.box('boards', 0x756145, s * .83, -.164, 1.57, .15, .16, 6.69);
    for (const z of [-1.22, 1.61, 4.56]) {
      dock.rod('boards', 0x835e3b, [s * 1.02, -1.86, z], [s * 1.02, .38, z], .104, .091, 8);
      dock.rod('metal', 0x58514b, [s * 1.02, .26, z], [s * 1.02, .32, z], .097, .097, 8);
    }
  }
  for (let j = 0; j < 31; j++) {
    const lumber = [0xceaa7e, 0x9f8460, 0xaf967b, 0xb19a7b, 0xb39973];
    dock.box('boards', lumber[j % 5], 0, -.048, j * .216 - 1.67, 1.84, .096, .207);
  }
  // Worn bench, bait tin, thermos and a rod resting on a fork by the tip.
  for (const x of [-.61, .61]) dock.box('boards', 0x6a5139, x, .214, 3.82, .104, .435, .35);
  dock.box('boards', 0xb0976d, 0, .431, 3.82, 1.57, .068, .43);
  resident(c, dock.at(-.34, 0, 3.82, -.12), 'sit', { shirt: 0xb84830 });
  dock.rod('metal', 0xa2aba3, [.54, 0, 4.38], [.54, .31, 4.38], .112, .155, 9);
  dock.rod('metal', 0x446552, [.61, .465, 3.89], [.61, .698, 3.89], .05, .049, 7);
  dock.rod('metal', 0xe7e2c9, [.61, .698, 3.89], [.61, .764, 3.89], .055, .055, 7);
  dock.rod('metal', 0x5e4932, [-.78, .02, 4.71], [-.78, .87, 4.71], .023, .017, 6);
  dock.rod('metal', 0x53432e, [-.65, .71, 4.04], [-1.35, 1.61, 7.72], .023, .008, 6);
  dock.rod('metal', 0xb4babe, [-1.35, 1.61, 7.72], [-1.46, -.45, 8.44], .003, .002, 4, 58);
  dock.rod('plain', 0xc13e28, [-1.46, -.5, 8.44], [-1.46, -.373, 8.44], .037, .024, 6);
}
