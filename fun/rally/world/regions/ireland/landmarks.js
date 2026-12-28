import { farmDrive, footpath } from '../../architecture/driveways.js';
import { gradeLane, stairLane } from '../../architecture/hillside.js';
import { hash, HAY, noise } from '../../geology/surface.js';
import { bankProfile } from '../../grass-surface.js';
import { bales, builder, crags } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { layLake } from '../lake.js';
import { cliffs, cuttings } from './coast.js';
import { blaskets } from './blaskets.js';
import { hedgebank } from './banks.js';
import { outcrops } from './outcrops.js';
import { exposures } from './exposures.js';
import { seabirds } from './seabirds.js';
import { openDrives, steps } from './yard.js';
import { boatCrew, households } from './homes.js';
import { models } from './models.js';
import { pastures } from './pastures.js';

const STONE = 0xf2f6fa; // grey sandstone, with lichen
const walls = [0xffffff, 0xf4d98a, 0xffffff, 0xe9b7a0, 0xbfd6da, 0xffffff], doors = [0xb33227, 0x27628b, 0x337365, 0xc98d36];

// The west's red-oxide corrugated roofs weather to brown. One farm has
// replaced the iron, leaving the old green doors and pale stone in place.
const byres = {
  200: { door: 0x9d342c, tin: 0xb14a3e },
  1230: { door: 0x31564a, tin: 0x946254 },
  1728: { door: 0x923c32, tin: 0xb65a47 },
  3872: { door: 0x33594e, tin: 0x899497 },
  4430: { door: 0x5b4637, tin: 0x9d4c3a },
};

export function* landmarks(c) {
  yield* stageFurniture(c);
  layLake(c, { x: -3000, z: 1400, reach: 6400, cell: 80, shallow: 0x3f8f8c, deep: 0x123a4c });
  yield* blaskets(c);
  const set = builder(c, models), { route } = c;
  const flowers = set.repeated('fuchsia', 190, true), stairs = new Map();
  for (const [name, distance, side, setback, turn, i] of houses) {
    const paint = byres[distance] ?? {
      wall: walls[i % 6], door: distance === 3840 ? 0x174838 : doors[i % 4], thatch: i % 2 ? 0xe0cfa6 : 0xffffff,
    };
    const f = set.beside(name, distance, side, setback, { turn, cutBank: true, paint });
    if (name === 'byre') {
      // The cart track meets the wider of the two openings.
      const threshold = f.map([1.9, 0, 2.45]), p = route.project(threshold.x, threshold.z, distance);
      const gate = c.at(p.distance, side * (p.width / 2 + 3));
      farmDrive(c, p.distance + 4, side * setback, [threshold.x, threshold.z], gate);
      if (distance === 1728) gradeLane(c, gate, { ...threshold, y: threshold.y - .1 });
      continue;
    }
    const cottage = name === 'cottage';
    const turnAtDoor = { 168: -2.4, 520: -1.59, 1543: -2.57, 1838: -1.58, 1880: -2.12, 3735: 1.84 }[distance];
    const door = f.map([turnAtDoor ?? (cottage ? .4 : 0), 0, (cottage ? 2.71 : 4.82) + (turnAtDoor ? .56 : 0)]), p = route.sample(distance);
    const gate = c.at(distance + 1, side * (p.width / 2 + 3));
    farmDrive(c, distance + 5, side * setback, [door.x, door.z], gate);
    const stair = { 520: [2.4, .39], 1838: [3.6, .3], 1880: [4.5, .47], 3735: [2.9, .37] }[distance];
    if (stair) {
      stairs.set(distance, { gate, door });
      stairLane(c, gate, { ...door, y: door.y - stair[1] }, {
        start: stair[0], width: cottage ? 1.38 : 1.63, timber: cottage || distance === 1838,
      });
    } else if ([300, 1543, 4056].includes(distance))
      gradeLane(c, gate, { ...door, y: door.y - (distance === 1543 ? .71 : .19) });
    // Fuchsia against the sheltered gables, smaller plants under the windows.
    // The topsoil behind the threshold is trimmed down to the house base.
    for (const s of [-1, 1]) {
      if (distance === 3840 || distance === 4210 || (s > 0 && [124, 3790, 3995, 4485].includes(distance))) continue;
      const u = s * (cottage ? 4.78 : distance === 1543 || distance === 520 ? 4.18 : 3.64), v = cottage ? 3.24 : 3.92, a = f.map([u, 0, v]);
      flowers(a.x, a.y + Math.min(0, f.ground(u, v)), a.z, f.angle, { scale: 0.58 + 0.34 * hash(distance, s, 91) });
    }
    if ([124, 1204, 3840, 4210].includes(distance)) continue; // painted gables
    const x = side * (cottage ? 5.63 : 5.04), top = cottage ? 2.38 : 3.52;
    if (hash(distance, 73, 411) < 0.52)
      f.quad('ivy', 0xddd8a5, [x, -0.5, -2.35], [x, -0.5, 2.26], [x, top, 2.26], [x, top, -2.35], 1, 1, 200);
    const b = f.map([x + side * 0.82, 0, 1.15]);
    flowers(b.x, b.y + Math.min(0.06, f.ground(x + side * 0.82, 1.15)), b.z, f.angle + Math.PI / 2, { scale: 1.04 + hash(distance, 1, 4) * 0.4 });
    yield;
  }
  yield* households(c, set);
  openDrives(c, set);
  oldPaths(c, set);
  for (const [distance, side, setback, turn] of [[372, 1, 5, 1.3], [4030, 1, 6, 1.2], [4490, -1, 9, 1.8], [4500, -1, 9.5, 1.5]]) {
    const boat = set.beside('currach', distance, side, setback, { turn, eaves: 0.2 });
    if (distance === 4490) boatCrew(c, boat.at(0, 0, 0, 0, 210));
  }
  set.sign('Fahan', 96, 1);
  set.sign('Slea Head', 2560, 1, { width: 2.6 });
  set.sign('Coumeenoole', 3860, 1, { width: 2.6 });
  yield;
  yield* roadWalls(c, set);
  yield* fieldWalls(c, set);
  yield* hedges(c, set);
  crags(c, ledges, 0xb9bcbd);
  bales(c, [HAY], 40);
  c.graze = pastures(c, set);
  yield* enclosures(c, set, stairs, flowers);
  // Small fishing vessels outside the coves and in Blasket Sound.
  for (const [x, z, turn, hull] of [[-1110, 488, -1.2, 0x116794], [-2440, 821, 1.5, 0x9b3730], [-3020, 91, -0.5, 0x176577], [-3630, -690, 0.9, 0x225d91]])
    set.frame(x, route.land.lake, z, turn).model(models.trawler, { hull });
  seabirds(c);
  yield* cliffs(c, set, headlands);
  yield* cuttings(c, set, rockFaces);
  yield* outcrops(c, set, exposures);
  yield* set.finishSteps();
}

// Distance, depth from the lane centre, radii, and hut positions in
// metres from the courtyard centre (along, uphill, scale, turn).
const fahan = [
  [1158, 18.8, 15, 11, [[-8.2, -1.3, 1, -.18], [0, 1.8, .85, .05], [8, -1, 1.1, .2]]],
  [1411, 18.6, 12.5, 10.1, [[-4.6, -.9, 1, -.24], [4.3, 1.1, .9, .18]]],
  [2245, 17.9, 11.5, 9.7, [[-4, -.6, 1.05, -.13], [4.4, .94, .8, .25]]],
];

// The enclosure of each group follows the hillside. Leave a low opening
// toward the sea, with occasional gaps in the older uphill stonework.
function* enclosures(c, set, stairs, flowers) {
  const { route } = c, wall = set.repeated('dryWallFar', 1080), near = set.repeated('dryWall', 89);
  const gorse = set.repeated('gorse', 190, true);
  const cutBank = bankProfile(c);
  const soil = (x, z) => {
    const p = route.project(x, z);
    return cutBank(x, z, p.offset - p.width / 2, route.heightAtProjection(x, z, p));
  };
  // Sheltered pockets of fuchsia climb one or both sides of the house
  // steps, with the breaks between shrubs falling at different heights.
  for (const [j, [d, side, from, to]] of [[520, 1, .12, .65], [520, -1, .69, .93],
    [1838, -1, .19, .45], [1880, 1, .43, .83], [3735, -1, .53, .86]].entries()) {
    const { gate, door } = stairs.get(d);
    const dx = door.x - gate.x, dz = door.z - gate.z, run = Math.hypot(dx, dz);
    for (let t = from; t < to; t += 1.21 / run) {
      const gap = side * (1.51 + hash(t, j, 53) * .35) / run;
      const x = gate.x + t * dx + gap * dz, z = gate.z + t * dz - gap * dx;
      flowers(x, soil(x, z) - .12, z, hash(t, j, 37) * 6.28, { scale: .58 + hash(t, j, 9) * .44 });
    }
  }
  for (const [d, off, radius, depth] of fahan) {
    const centre = c.at(d, off), u = Math.cos(centre.angle), v = -Math.sin(centre.angle);
    const count = Math.ceil(Math.PI * (radius + depth) / 2.45);
    let a;
    for (let i = 0; i <= count; i++) {
      const t = 0.1 + (Math.PI * 2 - 0.2) * i / count;
      const along = Math.sin(t) * radius + 0.3 * Math.sin(t * 3);
      const side = -Math.cos(t) * depth + Math.sin(t * 4) * 0.32;
      const x = centre.x + v * along + u * side, z = centre.z - u * along + v * side;
      const b = { x, z, y: soil(x, z) };
      if (a) {
        const dx = x - a.x, dz = z - a.z, run = Math.hypot(dx, dz), dy = b.y - a.y;
        const mx = (x + a.x) * 0.5, mz = (z + a.z) * 0.5, y = (b.y + a.y) * 0.5;
        // The uphill returns of the cashel end at the cut bank. Don't
        // stretch a wall across the cliff or leave a segment over a hollow.
        const ground = soil(mx, mz);
        if (side < 4.5 && Math.abs(dy) < .64 * run && y - ground < .16 &&
            (side < 0 || hash(d, i, 25) > 0.15) && c.free(mx, mz, 0.18)) {
          const angle = Math.atan2(-dz, dx), roll = Math.atan2(dy, run), extent = Math.hypot(dy, run) + 0.13;
          const scale = 0.77 + hash(d, i, 20) * 0.34;
          wall(mx, y - 0.1, mz, angle, { roll, scale, stretch: extent / (3 * scale), tint: STONE });
          if (side < 2) near(mx, y - 0.09, mz, angle, { roll, scale: scale * 1.06, stretch: extent / (3.18 * scale), tint: STONE });
        }
      }
      a = b;
    }
    // Keep the high bank ragged, with exposed stone in the middle and
    // whin among the lower, broken blocks around the sides.
    for (let i = 0; i < 43; i++) {
      const pick = k => hash(i, d, k);
      const along = (2 * pick(37) - 1) * (radius - 1.1), side = 5.36 + pick(32) * 7.36;
      const x = centre.x + v * along + u * side, z = centre.z - u * along + v * side;
      const y = soil(x, z), size = .38 + .93 * pick(36);
      if (pick(35) < .62) {
        gorse(x, y - .23, z, pick(7) * 6.28, { scale: .9 + pick(8) * 1.18 });
      } else {
        const geo = i % 2 ? c.geos.sculptedBoulderA : c.geos.sculptedBoulderB;
        c.instance(geo, c.mats.stone, x, y - size * .7, z, size * 1.97, size, size * .79,
          centre.angle + Math.PI / 2 + (pick(3) - .5) * .49, i % 3 ? 0x888d84 : 0x98958e, .46, pick(4) * .42 - .21);
      }
    }
    yield;
  }
}

// Every field has its dry-stone wall, up to where the hill begins. A side that two fields share is built once.
function* fieldWalls(c, set) {
  const { route } = c, { land } = route, wall = set.repeated('dryWallFar', 1080), thorn = hedgebank(c, set), built = new Set();
  for (const { xs, zs } of land.parcels) {
    for (let i = 0; i < xs.length; i++) {
      const j = (i + 1) % xs.length, dx = xs[j] - xs[i], dz = zs[j] - zs[i], length = Math.hypot(dx, dz), count = Math.max(1, Math.round(length / 3));
      const key = Math.round((xs[i] + xs[j]) / 4) + ',' + Math.round((zs[i] + zs[j]) / 4);
      if (built.has(key)) continue;
      built.add(key);
      for (let k = 0; k < count; k++) {
        const [ax, az, bx, bz] = [k, k + 1].flatMap((n) => [xs[i] + (dx * n) / count, zs[i] + (dz * n) / count]), x = (ax + bx) / 2, z = (az + bz) / 2, p = route.project(x, z);
        // Fallen stones leave gaps, and the wall beside the road is one of its own.
        if (p.offset < p.width / 2 + 3 || p.offset > 240 || c.random() < 0.05 || !c.free(x, z, 0.8)) continue;
        if (p.lateral > 0 && fahan.some(([d, off, radius, depth]) =>
          Math.abs(p.distance - d) < radius + 3 && Math.abs(p.lateral - off) < depth + 2)) continue;
        const a = route.heightAt(ax, az, p.distance), b = route.heightAt(bx, bz, p.distance), run = length / count;
        wall(x, (a + b) / 2 - 0.12, z, Math.atan2(-dz, dx), { roll: Math.atan2(b - a, run), scale: 0.92, stretch: run / 3 / 0.92, tint: STONE });
        // Some banks have been overtaken by furze. Keep the low seaward
        // walls open and the shoulder free for the line through a bend.
        if (p.offset > 10 && p.offset < 160 && p.lateral > -22 && noise(x / 19, z / 16, 317) > 0.73) {
          const n = (hash(x, z, 32) < 0.5 ? -1 : 1) * 1.28 / length;
          thorn(x - dz * n, z + dx * n, Math.atan2(-dz, dx), run, 0.87 + 0.55 * hash(x, z, 52), p.distance < 1960 || p.distance > 3650);
        }
        c.reservations.push({ x, z, sx: 0.9, sz: 0.9 });
        if (p.offset < 34) for (const t of [0.25, 0.75]) route.obstacles.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, radius: 0.42 });
      }
      yield;
    }
  }
}

// One entrance for each group at Fahan. Walks split below the huts,
// reaching the actual lintels and steps, clear of the corbelled walls.
function oldPaths(c, set) {
  const edge = (d, side) => c.at(d, side * c.route.sample(d).width / 2);
  for (const [d, off, radius, , huts] of fahan) {
    // Set the group on one terrace. Separate deep cuts for uphill and
    // downhill huts can excavate the ground beneath the next doorway.
    const p = c.at(d, off), floor = c.at(d, off - 4.65).y;
    const yard = set.frame(p.x, floor, p.z, p.angle);
    const plot = yard.reserve(0, 0, 3.8, radius - 4.6);
    plot.padHeight = floor;
    plot.apron = 10.1;
    const branch = c.at(d, 11.6);
    footpath(c, [edge(d, 1), c.at(d, 6.6), branch], 1.63);
    for (const [along, uphill, scale, turn] of huts) {
      const name = along > 0 && huts.length === 2 ? 'cashel' : 'clochan';
      const { x, z } = yard.map([uphill, 0, -along]);
      const f = set.place(name, x, z, p.angle - Math.PI / 2 + turn, { scale, eaves: .1, y: floor + .035, footing: 0xa7a699 });
      const door = f.at(0, .06 * scale, 3.26 * scale);
      footpath(c, [branch, door.map([0, 0, 1.24]), door.origin], 1.22);
    }
  }
  // The seaward knoll falls away on all sides behind the plinth.
  const top = c.at(2883, -10);
  const cross = set.place('cross', top.x, top.z, top.angle + Math.PI / 2 + .17, { eaves: .1, y: top.y });
  const landing = cross.at(0, .81, 1.02);
  steps(landing, 1.86, 8);
  footpath(c, [edge(2885, -1), c.at(2885, -5.8), landing.map([0, 0, 2.45]), landing.origin], 1.56);
}

function* roadWalls(c, set) {
  const { route } = c, near = set.repeated('dryWall', 89), far = set.repeated('dryWallFar', 1080), gate = set.repeated('gate', 260);
  const openings = c.farmLanes.map(([mouth]) => [mouth, 3.8]);
  for (const { line: [mouth, bend] } of c.footpaths) {
    const p = route.project(mouth.x, mouth.z);
    if (p.offset > p.width / 2 + .4) continue;
    openings.push([{ x: (mouth.x + bend.x) / 2, z: (mouth.z + bend.z) / 2 }, 2.28]);
  }
  for (const [from, to, side, height] of roadside)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + 1.5 + 0.25 * Math.sin(d / 17)), ({ a, b, x, y, z, along, slope, run, distance, i }) => {
      if (route.brook.crossings.some(d => Math.abs(distance - d) < 3.8)) return;
      // A whitewashed pier at either end of each break in the stone wall.
      // Keep the anchors vertically plumb even where the lane crosses a bank.
      for (const [mouth, radius] of openings) {
        if (Math.abs(mouth.x - x) > 7 || Math.abs(mouth.z - z) > 7) continue;
        if (Math.hypot(mouth.x - x, mouth.z - z) < radius) return;
        for (const [end, sign] of [[a, -1], [b, 1]]) {
          const d = Math.hypot(mouth.x - (2 * end.x - x), mouth.z - (2 * end.z - z));
          if (d >= radius) continue;
          const inset = -sign * 0.24, pier = set.frame(end.x, end.y, end.z, along);
          pier.box('lime', 0xe9e5d9, inset, 0.49, 0, 0.58, 1.7, 0.58, 290);
          pier.box('stone', 0x9b9b91, inset, 1.38, 0, 0.68, 0.12, 0.68, 205);
        }
      }
      const solid = () => {
        for (const t of [0.25, 0.75]) route.obstacles.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, radius: 0.42 });
        c.reservations.push({ x, z, sx: 1.3, sz: 1.3 });
      };
      if (height > 0.8 && i % 29 === 14) {
        gate(x, y, z, along + (side > 0 ? 0 : Math.PI), { roll: side > 0 ? slope : -slope, scale: 0.78 });
        return solid();
      }
      const angle = along + (i % 2 ? Math.PI : 0), roll = i % 2 ? -slope : slope, scale = height * (0.96 + 0.08 * Math.sin(i * 2.3));
      near(x, y - 0.1, z, angle, { roll, scale, stretch: run / 3 / scale, tint: STONE });
      far(x, y - 0.12, z, angle, { roll, scale: scale * 0.94, stretch: run / 3 / scale / 0.94, tint: STONE });
      solid();
    });
}

function* hedges(c, set) {
  const { route, random } = c, gorse = set.repeated('gorse', 190, true), fuchsia = set.repeated('fuchsia', 190, true);
  for (let d = 20; d < route.length - 10; d += 2.6) {
    if (d % 60 < 3) yield;
    const side = random() < 0.62 ? 1 : -1, off = 3.2 + random() ** 2 * 26, p = route.sample(d), { x, y, z } = c.at(d, side * (p.width / 2 + off));
    // Fuchsia grows by the houses and gorse out on the hill.
    const sheltered = houses.some(([, at]) => Math.abs(at - d) < 130), size = 0.75 + 0.75 * random();
    if (random() > (sheltered ? 0.5 : 0.42) || route.fieldAt(x, z, d).weight > 0.4 || !c.free(x, z, size * 0.7) || route.project(x, z, d).offset < p.width / 2 + 2.2 + size * 0.6) continue;
    (sheltered && random() < 0.7 ? fuchsia : gorse)(x, y - 0.08, z, random() * 6.28, { scale: size });
    c.reservations.push({ x, z, sx: size * 0.8, sz: size * 0.8 });
  }
}

// Headlands visible across the coves. Leave the beaches between them open.
const headlands = [
  [[-763, 201, 2, 14], [-800, 215, 8, 24], [-822, 251, 16, 36], [-870, 292, 12, 36], [-918, 323, 2, 22]],
  [[-1877, 443, 2, 16], [-1935, 463, 14, 33], [-1978, 479, 9, 28], [-2022, 478, 19, 34], [-2094, 480, 4, 26]],
  [[-2330, 529, 3, 21], [-2384, 519, 18, 30], [-2439, 489, 16, 33], [-2497, 489, 27, 38], [-2548, 459, 35, 40],
    [-2563, 410, 18, 33], [-2608, 351, 28, 36], [-2605, 314, 35, 42], [-2596, 259, 22, 38], [-2607, 203, 30, 42],
    [-2602, 155, 22, 37], [-2624, 109, 13, 35], [-2638, 51, 2, 18]],
  [[-2656, -161, 3, 18], [-2661, -211, 13, 27], [-2653, -246, 8, 30], [-2658, -288, 18, 38], [-2620, -343, 4, 26]],
  [[-2804, -665, 4, 22], [-2865, -697, 10, 26], [-2913, -709, 15, 30], [-2951, -751, 5, 22]],
];

const rockFaces = [
  // The other side of the inlet looking across to Fahan.
  [1031, 1087, -29, 4.1, 12], [1068, 1127, -29, 5.6, 12], [1119, 1160, -24, 4.8, 10], [1154, 1195, -31, 4.2, 14],
  [853, 911, 7.3, 2.8, 9], [921, 955, 6.5, 3.6, 8], [992, 1040, 6.8, 2.3, 7],
  [2274, 2303, 10, 1.8, 8], [2450, 2516, 8, 2.7, 7], [2598, 2650, 7.4, 3.7, 11],
  [2720, 2803, 6.5, 4.8, 12], [2839, 2875, 7.8, 2.7, 10], [2891, 2954, 11, 5.2, 13],
  [2968, 3049, 6.4, 5.2, 10], [3072, 3166, 7.2, 6.7, 11], [3191, 3298, 6.6, 5.4, 11],
  [3335, 3376, 7.4, 3.5, 10], [3459, 3497, 9.2, 3.2, 11], [4658, 4716, 9, 1.7, 7],
];

// [model, distance, side, setback, turn, paint]
const houses = [
  ['cottage', 124, 1, 7, 0.1, 0], ['farmhouse', 168, 1, 15, -0.1, 0], ['byre', 200, 1, 12, 0.4, 0], ['cottage', 300, 1, 20, 0.15, 1], ['farmhouse', 520, 1, 24, 0, 1],
  ['cottage', 1204, 1, 14, 0, 2], ['byre', 1230, 1, 16, 0.2, 0], ['farmhouse', 1543, 1, 16, 0.1, 3], ['cottage', 1700, 1, 15, -0.1, 0], ['byre', 1728, 1, 20, 0.3, 0], ['farmhouse', 1838, 1, 24, 0, 4], ['cottage', 1880, 1, 18, 0.1, 3],
  ['farmhouse', 3735, 1, 22, 0.1, 0], ['cottage', 3790, 1, 11, 0, 5], ['farmhouse', 3840, 1, 9, 0, 1], ['byre', 3872, 1, 10, 0.2, 0], ['cottage', 3926, 1, 14, 0.2, 2], ['farmhouse', 3995, -1, 14, 0, 3], ['cottage', 4056, 1, 16, 0, 0],
  ['cottage', 4210, 1, 8, 0.1, 1], ['farmhouse', 4256, 1, 14, -0.1, 0], ['cottage', 4401, 1, 14, 0, 5], ['byre', 4430, 1, 15, 0.2, 0], ['cottage', 4485, 1, 9, 0.1, 2], ['farmhouse', 4612, 1, 18, 0, 4],
];
// [from, to, side, height]
const roadside = [
  [44, 760, -1, 0.95], [60, 880, 1, 1], [1040, 1390, 1, 0.95], [1060, 1980, -1, 0.9], [1430, 2220, 1, 1], [2010, 2560, -1, 0.72], [2270, 2620, 1, 0.9],
  // Only a low wall keeps the cars from the sea around the head.
  [2600, 3420, -1, 0.62], [3440, 4300, -1, 0.85], [3560, 4520, 1, 0.95], [4330, 5180, -1, 0.7], [4560, 5190, 1, 0.9],
];
const ledges = [[2580, 2880, 1, 4, 12, 1.9], [2930, 3420, 1, 4, 14, 2.6], [2960, 3400, 1, 14, 40, 3.6], [2620, 3380, -1, 7, 24, 2.6, 0.6], [4560, 5200, 1, 6, 30, 1.8, 0.5], [860, 960, 1, 5, 20, 1.6], [1010, 1080, 1, 5, 20, 1.6]];
