import * as THREE from 'three';
import { weather } from '../../daylight.js';
import { farmDrive, footpath } from '../../architecture/driveways.js';
import { runoutLength } from '../../../road-surface.js';
import { hash, HAY, noise, STUBBLE } from '../../geology/surface.js';
import { bales, builder } from '../building.js';
import { stageFurniture } from '../dressing.js';
import { layLake } from '../lake.js';
import { cliffs } from '../ireland/coast.js';
import { hedgebank } from '../ireland/banks.js';
import { sentier } from './sentier.js';
import { dunes } from './dunes.js';
import { seabirds } from '../ireland/seabirds.js';
import { openDrives } from '../ireland/yard.js';
import { village } from './village.js';
import { models } from './models.js';

// Shutters and doors are blue, grey, green or red over the same pink granite.
const shutters = [0x38698e, 0x8297a3, 0x41786f, 0x2d5c7e, 0x863a39], stones = [0xffffff, 0xf4ece6, 0xfff4ea];

export function* landmarks(c) {
  yield* stageFurniture(c);
  layLake(c, { x: 900, z: -2600, reach: 5200, cell: 80, shallow: 0x55b8a8, deep: 0x1b5a68 });
  yield;
  const set = builder(c, models), { route } = c;
  const dress = (i) => ({ wall: stones[i % 3], shutter: shutters[(i * 3) % 5], door: shutters[(i * 2) % 5] });
  const letters = set.repeated('letterbox', 220), flowers = set.repeated('hydrangea', 170, true);
  for (const [name, distance, side, setback, turn] of houses) {
    const i = Math.round(distance), f = set.beside(name, distance, side, setback, { turn, cutBank: true, paint: dress(i), eaves: 0.25 });
    const facade = set.box(name), front = facade.max.z;
    // On a longère the main door is in the second bay, not at the centre.
    const u = name === 'longere' ? -3.6 : name === 'neobretonne' ? -0.6 : 0;
    const threshold = f.map([u, 0, front + 0.13]), at = route.project(threshold.x, threshold.z, distance);
    const mouth = at.distance + 1.24 * Math.sin(distance);
    const gate = c.at(at.distance, side * (at.width / 2 + Math.min(3.2, 0.5 * setback)));
    farmDrive(c, mouth + 4, side * setback, [threshold.x, threshold.z], gate);
    if (distance === 266 || distance === 398) continue; // open shop terraces
    if (setback < 15) {
      const pier = c.at(mouth - 2.26, side * (at.width / 2 + 1.87));
      letters(pier.x, pier.y, pier.z, pier.angle - side * Math.PI / 2);
    }
    if (distance === 1604 || distance === 2470) continue;
    // Hydrangeas flank the doors. Ivy is common on the blank gables.
    const spread = name === 'maison' ? 3.48 : name === 'longere' ? 6.32 : 4.38;
    for (const s of [-1, 1]) {
      if (s > 0 ? [416, 556].includes(distance) : [1308, 1552].includes(distance)) continue;
      const x = spread * s, v = front + 0.52, p = f.map([x, 0, v]);
      if (route.project(p.x, p.z, distance).offset > 5.2)
        flowers(p.x, p.y + Math.min(0.06, f.ground(x, v)), p.z, f.angle, { scale: 0.98 + 0.33 * hash(i, s, 9) });
    }
    if (name !== 'neobretonne' && hash(i, 2, 6) > 0.24) {
      const x = side * (name === 'maison' ? 4.54 : 8.04), top = name === 'maison' ? 4.8 : 2.56;
      f.quad('ivy', 0xced492, [x, -0.4, -2.94], [x, -0.4, 1.56], [x, top, 1.56], [x, top, -2.94], 1, 1, 210);
    }
    yield;
  }
  set.sign('Pléhérel', 240, 1);
  const chapel = set.beside('chapel', 1254, -1, 7, { turn: 0.2, eaves: 0.2 });
  const porch = chapel.map([0, 0, 6.1]);
  farmDrive(c, 1256, -7, [porch.x, porch.z], c.at(1253, -6.13));
  // Measured ridge crests. The Calvary shares the chapel's side of the
  // road and the stones stand clear against the sky, above the hedges.
  for (const [d, l, scale, walk] of [[913, 17, 1, 7], [1234, -12, 1, 6], [2216, 12, .78, -8],
    [2260, 14, 1.12, -6], [3310, 15, 1.2, 8], [4709, 16, .97, -9]]) {
    const side = Math.sign(l), top = c.at(d, l), chapelCross = l < 0;
    const angle = top.angle - side * Math.PI / 2 + (chapelCross ? 0 : d * .48);
    set.place(chapelCross ? 'calvary' : 'menhir', top.x, top.z, angle, { y: top.y - .06, scale, eaves: .1 });
    const mouth = d + walk;
    footpath(c, [c.at(mouth, side * route.sample(mouth).width / 2), c.at(mouth, side * 6.5),
      c.at(d + walk * .37, l * .71), c.at(d, l - side * .54)], chapelCross ? 1.5 : 1.14);
  }
  set.sign('Cap Fréhel', 2960, 1, { width: 2.6 });
  // The lighthouse stands just beyond the line, nearer to it than in life, with the tower of 1701 beside it.
  const end = route.sample(route.length), ahead = (along, lateral) => [end.x + Math.sin(end.heading) * along + Math.cos(end.heading) * lateral, end.z - Math.cos(end.heading) * along + Math.sin(end.heading) * lateral];
  const tower = set.place('lighthouse', ...ahead(150, 16), -end.heading, { eaves: 0.3, cutBank: true });
  const old = set.place('vauban', ...ahead(142, -26), -end.heading, { eaves: 0.2 });
  const beyond = (s, l) => {
    const [x, z] = ahead(s, l);
    return { x, z };
  };
  const fork = beyond(108, -2);
  footpath(c, [beyond(runoutLength - .26, 0), beyond(51, 0), beyond(78, -4.7), fork,
    beyond(125, 8), beyond(133, 16), tower.map([0, 0, 8.13])], 3.46);
  footpath(c, [fork, beyond(121, -17), beyond(131, -25), old.map([0, 0, 3.52])], 1.86);
  beacon(c, tower.map([0, 29.35, 0]));
  yield;
  yield* village(c, set);
  openDrives(c, set);
  yield* gardens(c, set);
  yield* dunes(c, set);
  yield* heath(c, set);
  yield* sentier(c, set);
  bales(c, [STUBBLE, HAY], 44);
  // Gaff cutters, some still with ochre canvas, off the beach and the cape.
  for (const [x, z, turn, hull, canvas] of [
    [1210, -1005, 1.1, 0x244864, 0xffffff], [1098, -1190, 1.3, 0x274742, 0xd27553],
    [1780, -1528, -1, 0x344354, 0xfff8ec], [2164, -1880, 1.7, 0x802831, 0xf8ead7],
    [2589, -2004, 1.4, 0x162f40, 0xbe6349], [2763, -2464, 0.9, 0x294e5f, 0xffffff],
  ]) set.frame(x, route.land.lake, z, turn).model(models.cutter, { hull, canvas });
  yield* bocage(c, set);
  seabirds(c);
  yield* cliffs(c, set, headlands);
  yield* set.finishSteps();
}

// The rotating optic of Cap Fréhel gives two white flashes every ten seconds.
// Keep the glint on the lens, in front of its panes but behind any intervening
// terrain. Only the small halo grows with distance, to keep the light legible.
function beacon(c, { x, y, z }) {
  const optic = new THREE.ShaderMaterial({
    uniforms: { seconds: c.windTime, lit: weather.windows, haze: weather.haze },
    // Wet-road reflections use the HDR alpha channel. Add the lens only
    // to RGB, otherwise even the clear part of the quad reflects the sky.
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `
      varying vec2 offset;
      varying float range;
      void main() {
        vec4 p = modelViewMatrix[3];
        range = -p.z;
        offset = position.xy;
        p.xy += offset * max(1., range / 340.);
        p.z += 2.;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying vec2 offset;
      varying float range;
      uniform float seconds, lit;
      uniform vec4 haze;
      void main() {
        float t = abs(mod(seconds, 10.) - 5.) - .85;
        float flash = exp(-t*t*32.);
        float night = smoothstep(0., 1., lit);
        float air = exp(-.72 * range * haze.x);
        float r2 = dot(offset, offset);
        float core = exp(-.64*r2);
        float halo = .22*exp(-.060*r2) + .036*exp(-.009*r2);
        float energy = (.12 + .8*night) * core + (.07 + 3.4*night) * flash * (core + halo);
        if (energy * air < .00014) discard;
        gl_FragColor = vec4(vec3(1.,.945,.84)*energy*air, 0.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const lamp = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), optic);
  lamp.position.set(x, y, z);
  lamp.userData.range = 2600;
  c.root.add(lamp);
}

// The old bocage encloses smaller strips within the broad cropped parcels.
// Rows end short of houses and of the openings for farm machinery.
function* bocage(c, set) {
  const hedge = hedgebank(c, set);
  for (const row of boundaries) {
    for (let j = 1; j < row.length; j++) {
      const a = c.at(...row[j - 1]), b = c.at(...row[j]), dx = b.x - a.x, dz = b.z - a.z;
      const length = Math.hypot(dx, dz), n = Math.ceil(length / 3.65);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, off = (noise(k / 4, a.x, 23) - 0.5) * 1.6 / length;
        const x = a.x + dx * t - dz * off, z = a.z + dz * t + dx * off;
        if (noise(x / 20, z / 24, 641) < 0.2 || hash(x, z, 52) < 0.07) continue;
        const scale = 0.8 + 0.64 * noise(x / 26, z / 30, 30) + 0.3 * hash(x, z, 48);
        hedge(x, z, Math.atan2(-dz, dx), length / n, scale, true);
      }
      yield;
    }
  }
}

const boundaries = [
  [[83, 30], [173, 27], [254, 31]], [[140, 27], [158, 118]],
  [[314, -56], [413, -43], [532, -52]], [[723, 40], [824, 35], [917, 60]],
  [[884, -174], [894, -63], [913, -16]], [[959, 17], [994, 67], [1020, 159]],
  [[1091, -115], [1126, -52], [1154, -26]], [[1222, 67], [1294, 56], [1380, 71]],
  [[1492, 84], [1589, 55], [1660, 64]], [[1660, 64], [1647, 174]],
  [[1764, 29], [1830, 14]], [[1868, 176], [1915, 88], [1922, 14]],
  [[1937, 12], [1982, 10], [2045, 14]], [[1998, 14], [2000, 142], [1978, 233]],
  [[2049, -15], [2039, -49], [2027, -114]], [[2067, 138], [2133, 92], [2205, 87]],
  [[2128, 17], [2164, 59], [2205, 87], [2221, 202]], [[2170, -184], [2192, -69], [2211, -12]],
  [[2222, -13], [2254, -11], [2296, -17]], [[2272, 17], [2300, 81], [2313, 176]],
  [[2370, -16], [2362, -103], [2324, -229]], [[2400, 49], [2440, 35], [2470, 46]],
  [[2480, -214], [2498, -84], [2519, -28]],
];

// Garden walls along the village streets, with hydrangeas that look over them.
function* gardens(c, set) {
  const { route, random } = c, near = set.repeated('dryWall', 89), far = set.repeated('dryWallFar', 1080), hydrangea = set.repeated('hydrangea', 170, true);
  for (const [from, to, side] of walls)
    yield* set.along(from, to, 3, (d) => side * (route.sample(d).width / 2 + 1.7), ({ a, b, x, y, z, along, slope, run, i, distance }) => {
      if (c.farmLanes.some(([mouth]) => Math.hypot(mouth.x - x, mouth.z - z) < 3.6) || !c.free(x, z, 0.4)) return;
      const angle = along + (i % 2 ? Math.PI : 0), roll = i % 2 ? -slope : slope, tint = 0xe6e4ec;
      near(x, y - 0.1, z, angle, { roll, scale: 0.92, stretch: run / 3 / 0.92, tint });
      far(x, y - 0.12, z, angle, { roll, scale: 0.87, stretch: run / 3 / 0.87, tint });
      for (const t of [0.25, 0.75]) route.obstacles.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, radius: 0.42 });
      c.reservations.push({ x, z, sx: 1.2, sz: 1.2 });
      const h = c.at(distance, side * (route.sample(distance).width / 2 + 3.4));
      if (random() < 0.5 && c.free(h.x, h.z, 0.8)) {
        hydrangea(h.x, h.y, h.z, random() * 6.28, { scale: 1 + 0.5 * random() });
        c.reservations.push({ x: h.x, z: h.z, sx: 0.8, sz: 0.8 });
      }
    });
}

// Gorse in the lanes. Out on the cape heather and gorse cover the ground between blocks of granite.
function* heath(c, set) {
  const { route, random } = c, gorse = set.repeated('gorse', 200, true), heather = set.repeated('heather', 150, true), granite = set.repeated('granite', 420);
  for (let d = 12; d < route.length + 40; d += d > 2980 ? 0.7 : 1.4) {
    if (d % 40 < 1.4) yield;
    const cape = d > 2980, p = route.sample(d), side = random() < 0.5 ? -1 : 1, { x, y, z } = c.at(d, side * (p.width / 2 + 1.9 + random() ** 1.7 * (cape ? 42 : 16)));
    if (random() > (cape ? 1 : 0.2) || (!cape && route.fieldAt(x, z, d).weight > 0.3) || c.route.land.trees(x, z) > 0.4 || y < 3) continue;
    const pick = random(), size = 0.7 + 0.75 * random();
    if (!c.free(x, z, size * 0.5) || route.project(x, z, d).offset < p.width / 2 + 1.3 + size * 0.6) continue;
    if (cape && pick < 0.045) {
      granite(x, y - 0.25, z, random() * 6.28, { scale: size * 0.8 });
      route.obstacles.push({ x, z, radius: size * 1.4 });
      c.reservations.push({ x, z, sx: size * 1.5, sz: size * 1.5 });
    } else {
      (cape && pick < 0.72 ? heather : gorse)(x, y - 0.06, z, random() * 6.28, { scale: size });
      c.reservations.push({ x, z, sx: size * 0.55, sz: size * 0.55 });
    }
  }
}

// Raised noses of pink sandstone, separated by the beach and small inlets.
const headlands = [
  [[1465, -835, 2, 18], [1486, -894, 8, 29], [1494, -952, 12, 37], [1523, -1015, 18, 43],
    [1564, -1029, 14, 38], [1604, -1019, 10, 32], [1645, -994, 3, 22]],
  [[1792, -1052, 2, 22], [1827, -1103, 11, 30], [1851, -1152, 14, 33], [1849, -1224, 21, 48],
    [1871, -1268, 26, 54], [1912, -1334, 15, 46], [1936, -1365, 9, 34], [1976, -1373, 3, 25]],
  [[2034, -1437, 2, 27], [2112, -1491, 14, 42], [2163, -1508, 18, 46], [2205, -1521, 12, 40], [2234, -1514, 4, 23]],
  [[2347, -1531, 2, 26], [2391, -1594, 17, 44], [2440, -1653, 24, 55], [2498, -1666, 21, 50],
    [2539, -1690, 13, 43], [2589, -1689, 5, 38], [2640, -1693, 3, 23]],
  [[2716, -1724, 5, 26], [2746, -1777, 20, 54], [2794, -1821, 24, 57], [2830, -1831, 12, 46],
    [2857, -1877, 19, 52], [2909, -1909, 8, 42], [2947, -1937, 4, 26]],
  [[2971, -1967, 4, 28], [2983, -2021, 22, 54], [2974, -2066, 30, 60], [2990, -2141, 23, 58],
    [2970, -2202, 39, 68], [2981, -2237, 28, 53], [2981, -2293, 31, 56], [3023, -2381, 20, 48],
    [3083, -2463, 35, 66], [3160, -2504, 16, 50], [3195, -2491, 5, 24]],
];

// [model, distance, side, setback, turn]
const houses = [
  ['maison', 266, 1, 5, 0], ['longere', 299, 1, 6, 0.05], ['neobretonne', 334, -1, 12, 0.1], ['maison', 361, 1, 14, -0.1], ['longere', 398, 1, 5, 0], ['maison', 416, -1, 6, 0.1], ['longere', 440, 1, 4, 0], ['neobretonne', 462, 1, 13, 0],
  ['neobretonne', 487, -1, 14, 0.1], ['maison', 506, 1, 4, 0], ['longere', 532, 1, 3.4, 0], ['maison', 556, -1, 5, 0], ['longere', 586, 1, 4, 0.05], ['neobretonne', 612, 1, 13, -0.1], ['longere', 676, 1, 24, 0.2], ['neobretonne', 734, 1, 22, 0],
  ['longere', 1279, 1, 5, 0], ['maison', 1308, 1, 9, 0.1], ['longere', 1552, 1, 16, 0.1], ['maison', 1577, 1, 9, 0], ['longere', 1604, 1, 13, 0], ['neobretonne', 1700, -1, 26, 0], ['longere', 2068, -1, 30, 0.2], ['neobretonne', 2470, 1, 18, 0],
];
const walls = [[250, 420, -1], [276, 640, 1], [430, 640, -1], [1180, 1330, -1], [1260, 1330, 1], [1520, 1640, 1], [1560, 1660, -1]];
