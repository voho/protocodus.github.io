import { architecture } from '../../architecture/masonry.js';
import { farmDrive } from '../../architecture/driveways.js';
import { bicycle } from '../../architecture/bicycle.js';
import { resident, shopSign } from '../../architecture/neighbours.js';
import { hash } from '../../geology/surface.js';
import { models } from './models.js';
export * as village from '../../architecture/properties.js';

// The spur is compressed to frame the outside of the meadow climb. The path
// crosses the ravine, climbs through the first gate and passes the lodge on
// its way to the chapel. Both the line of the rally and its run-off stay clear.
function* valdstejn(c, rock) {
  const seat = 38.2, f = architecture(c).frame(-72, seat, -404, 0.25, 1080);
  // Two jointed benches, with a deep cleft between them and an outlier below
  // the chapel. Sink the foundations through the uneven crowns of the rocks.
  for (const [i, [u, v, w, d, lip]] of [
    [-3, 0, 5.3, 7.3, 0.8], [-7, -6, 6.6, 6.6, 1.5], [-11, -1, 5.8, 7.3, 1.2],
    [-13, 6.8, 4.1, 4.4, 3.2], [-3.9, 8.6, 4.9, 4.6, 2.8], [-17, -8.3, 5.1, 5.4, 4.3],
    [-21, 1, 6.7, 6.1, -1.6], [-28, 1, 7.6, 7.6, -1.5], [-34, 3.6, 7.4, 5.5, 0.4],
    [-28, -6.5, 6.3, 6.2, 1.9], [-39, -2.8, 6.9, 6.2, 3.2], [-35, 9.8, 4.7, 4.2, 9.4],
    [-48, 2.8, 6.1, 6.9, 6.8], [-46, -3.1, 5.6, 6.1, 7.6], [-55, -0.5, 5.6, 5.9, 10.2],
  ].entries()) {
    const { x, z } = f.map([u, 0, v]), bottom = c.route.heightAt(x, z) - 7;
    rock(x, z, bottom, w, d, seat - bottom - lip, {
      outcrop: i, pines: false, bench: true, obstacle: false,
    });
    yield;
  }
  f.box('stone', 0xddd2bb, -7, -2.23, -0.8, 14.6, 4.47, 14.5);
  f.at(0, 0, 0, Math.PI / 2).model(models.portal);
  f.at(-8, 0, -4.1).model(models.lodge);
  // Visitors pause at the parapet and between the statues on the bridge.
  for (const [u, v, turn] of [[-8.3, 5.34, .42], [-7.51, 5.4, -.52], [-3.6, 4.07, .41],
    [6.36, 1.03, .81], [12.42, 1.07, .53], [13.21, 1.02, -.28], [25.32, .93, -.34]])
    resident(c, f.at(u, .01, v, turn));
  for (let i = 0; i < 4; i++) {
    f.at(3.75 + 7.5 * i, 0, 0).model(models.span);
    for (const side of [-1, 1]) {
      const turn = Math.PI * (side > 0 ? 1 : 0) + hash(i, side, 85) * 0.54 - 0.27;
      f.at(7.5 * (i + 1), 0, side * 1.72, turn).model(models.patron, {}, i % 2 ? 1.02 : 0.96);
    }
    yield;
  }
  // The cut-stone stair lands by the field instead of ending in midair.
  for (let i = 0; i < 28; i++) {
    const u = 30.15 + i * 0.35, y = -0.19 * i;
    f.box('stone', 0xe7dcca, u, (y - 7.3) / 2, 0, 0.351, 7.3 + y, 3.86);
  }
  // The parapets run with the steps. Narrow coping stones follow their rake.
  for (const s of [-1, 1]) {
    const v = 1.84 * s;
    for (const offset of [-0.2, 0.2]) {
      const z = v + offset;
      f.surface('stone', 0xcac1ad, [[30, -7, z], [39.8, -7, z], [39.8, -4.59, z], [30, 0.76, z]],
        [[0, 0], [4, 0], [4, 1], [0, 3.2]]);
    }
    for (const dv of [-0.26, 0.26])
      f.quad('stone', 0xfff1de, [30, 0.73, v + dv], [39.8, -4.62, v + dv],
        [39.8, -4.48, v + dv], [30, 0.87, v + dv], 5, 0.08);
    f.quad('stone', 0xfff1de, [30, 0.87, v - 0.26], [30, 0.87, v + 0.26],
      [39.8, -4.48, v + 0.26], [39.8, -4.48, v - 0.26], 0.27, 5);
    f.box('stone', 0xded4c6, 39.94, -5.68, v, 0.68, 2.74, 0.68);
    f.box('stone', 0xfff1de, 39.94, -4.3, v, 0.79, 0.16, 0.79);
  }
  const landing = f.map([39.9, 0, 0]);
  farmDrive(c, 512, -15, [landing.x, landing.z], c.at(509, -9.4));
  yield;
  // A second, narrower flight and castellated wall stand against the
  // whitewashed church. The gate jambs carry the ironwork above the path.
  f.box('stone', 0xc7bca9, -24.8, -0.84, 0.18, 17.1, 7.9, 12.52);
  f.at(-30.1, 3.1, 0.22, -0.07).model(models.chapel);
  f.at(-18.2, 3.1, 0, Math.PI / 2).model(models.portal);
  for (let i = 0; i < 17; i++)
    f.box('stone', 0xe9ddc9, -12.56 - 0.298 * i, -1.5 + 0.0915 * i, 2.58, 0.301, 3.4 + 0.183 * i, 3.81);
  f.box('stone', 0xccbfae, -6.8, 0.45, 6.19, 13.8, 1.26, 0.8);
  f.box('stone', 0xccbfae, -20.6, 3.58, 6.22, 8.4, 1.47, 0.8);
  // Solitary Scots pines survive on the shallow ledges on either side.
  for (const [u, v, y, h, species] of [
    [-42, -5.2, -8.7, 22, 'spruce'], [-38.4, -1.6, -4.1, 23, 'pine'], [-50, -4, -9.4, 18, 'spruce'],
    [-36, -4, -2.4, 19, 'pine'], [-31, -7, -2.5, 13, 'beech'], [-48, 2, -8.1, 18, 'pine'],
    [-14, 6.1, -4.6, 17, 'pine'], [-12, 7.4, -4.9, 8, 'beech'], [-2, 7.8, -4.1, 11, 'beech'],
    [-17, -8, -5.3, 19, 'spruce'], [-6, -8.8, -3.5, 15, 'pine'], [-33.7, 9.5, -12.6, 10, 'pine'],
  ]) c.ledgePlants.push({ ...f.map([u, y, v]), species, h });
  // Frame the bridge with the wood on the far bank. Let a little light
  // through the arches and leave the foot of the stairs visible.
  for (const [u, v, h, species] of [
    [0, -13, 21, 'pine'], [8, -16, 17, 'beech'], [18, -17, 15, 'spruce'],
    [22, -9, 12, 'beech'], [27, -16, 21, 'pine'], [34, -9, 13, 'oak'],
    [34.1, 4.75, 5, 'hazel'], [32, 4, 2.4, 'hazel'], [36, -4.5, 5, 'hazel'],
    [2, 6, 4, 'hazel'], [8.8, 3.1, 2.9, 'hazel'], [27, 2.4, 1.9, 'hazel'],
    [-6, 13.8, 11, 'beech'], [-11, 12.5, 10.1, 'pine'], [-26, 12.7, 14, 'beech'],
  ]) c.ledgePlants.push({ ...f.map([u, 0, v]), species, h, grounded: true });
}

// A small clearing carved into existing woodland. Test it when a tree or
// shrub is about to be drawn. Excluding candidates from the original survey
// would reshuffle vegetation and collisions elsewhere along the route.
function glade(c, frame, width, back, front, reserve) {
  (c.glades ??= []).push({
    contains(x, z, pad) {
      const dx = x - frame.origin.x, dz = z - frame.origin.z;
      const u = dx * frame.cos - dz * frame.sin, v = dx * frame.sin + dz * frame.cos;
      return Math.abs(u) < width + pad && v > -back - pad && v < front + pad;
    },
    reserve,
  });
}

function bukovina(c) {
  const centre = c.at(1841, 14), level = centre.y + .56;
  const house = architecture(c).frame(centre.x, level, centre.z, centre.angle - .84);
  house.model(models.arboretum);
  house.box('paintedWood', 0x68351f, 0, 3.301, 4.117, 3.33, .455, .139);
  shopSign(c, house.at(0, 3.301, 4.19), 'ARBORETUM BUKOVINA', 3.25, .389, { back: 0x28533f });
  resident(c, house.at(1.48, .29, 3.33, -.43), 'stand', { shirt: 0x78966d });
  resident(c, house.at(2.24, .29, 3.04, -.92));
  bicycle(house.at(-1.88, .29, 2.71, -.09), { paint: 0xd19243, bags: true });
  resident(c, house.at(-1.74, .29, 3.43, .81));
  glade(c, house, 4.3, 4.5, 6.2, () => {
    const parcel = house.reserve(0, 0, 3.08, 3.95, true);
    parcel.cutHeight = level - .12;
    parcel.cottage = true;
  });
  const entrance = house.map([0, 0, 4.83]);
  farmDrive(c, 1842.2, 14, [entrance.x, entrance.z], c.at(1838.4, 6.7));
  // Tall specimens are widely spaced around a glade at the crest.
  for (const [u, v, species, h] of [
    [-6.9, -5.2, 'pine', 23.2], [4.6, -7.3, 'spruce', 21.3], [9.4, -11.2, 'beech', 24.7],
    [-14, -10.6, 'pine', 27.1], [1.73, -13.1, 'beech', 17], [-6.2, -11.3, 'spruce', 22],
  ]) c.ledgePlants.push({ ...house.map([u, 0, v]), species, h, grounded: true });
}

function* janova(c, rock) {
  // A low sandstone neck between the road and the drop, reached by a
  // flight of carved steps. The ends of the rail turn back into the rocks.
  const ledge = c.at(1131, -17.5), top = 34.58;
  const f = architecture(c).frame(ledge.x, top, ledge.z, ledge.angle + .78, 265);
  glade(c, f, 4.8, 3.4, 15.6, () => {
    f.reserve(0, 0, 2.45, 2.24, true);
    f.reserve(.55, 5.32, .86, 3.05, true);
  });
  const pier = (u, v, w, d, cap, key) => {
    const { x, z } = f.map([u, 0, v]), base = c.route.heightAt(x, z) - 5.3;
    rock(x, z, base, w, d, top - base - cap, { bench: true, outcrop: key, pines: false, obstacle: false });
  };
  pier(0, -.2, 4.12, 4.5, .47, 42);
  pier(-2.2, 2.45, 2.82, 2.61, 1.15, 44);
  pier(-1.07, -4.1, 3.65, 3.72, .97, 45);
  pier(1.34, -5.3, 2.63, 2.85, 2.97, 47);
  f.box('stone', 0xbbaf9a, .12, -.51, .1, 4.91, 1, 4.45);
  for (let i = 0; i < 17; i++) {
    const v = 2.48 + i * .373, y = -.16 * (i + 1);
    f.box('stone', i % 3 ? 0xb7ac98 : 0xaaa18f, .55, (y - 6) / 2, v, 1.65, 6 + y, .38);
  }
  const rail = [
    [-.22, -2.72, 8.53], [-.22, -1.36, 5.41], [-.22, 0, 2.22], [-2.26, 0, 2.22],
    [-2.26, 0, 0], [-2.26, 0, -2.03], [.05, 0, -2.03], [2.41, 0, -2.03],
    [2.41, 0, 0], [2.41, 0, 2.22], [1.32, 0, 2.22], [1.32, -1.36, 5.41], [1.32, -2.72, 8.53],
  ];
  for (const [i, [x, y, z]] of rail.entries()) {
    f.rod('metal', 0x414138, [x, y - .21, z], [x, y + 1.06, z], .056, .04);
    if (!i) continue;
    const [u, h, v] = rail[i - 1];
    for (const height of [.49, 1.06]) f.rod('metal', 0x54554b, [x, y + height, z], [u, h + height, v], .036);
  }
  c.viewpoints = [{ distance: 1123, visitors: [[.8, 1.52], [-1.76, 1.83], [-.72, .31], [1.7, -.74]]
    .map(([u, v]) => f.map([u, 0, v])) }];
  yield;
  // Across the ravine, broad capstones stand proud of the canopy.
  for (const [x, z, w, d, crown, seed] of [
    [120, -956, 5.45, 6.52, 48, 75], [128, -959, 5.75, 4.81, 46.5, 76], [135, -956, 5.25, 5.85, 38.3, 86],
    [143, -964, 5.55, 6.35, 44.6, 89], [149, -968, 4.81, 5.61, 46.2, 92], [153, -958, 4.42, 4.7, 37, 88],
  ]) {
    const base = c.route.heightAt(x, z) - 10;
    rock(x, z, base, w, d, crown - base, {
      outcrop: seed, pines: seed % 2 === 0, pineHeight: 4.54 + seed % 3, obstacle: false,
    });
    yield;
  }
}

export function* sandstoneTrail(c, rock) {
  yield* valdstejn(c, rock);
  yield;
  bukovina(c);
  yield* janova(c, rock);
}
