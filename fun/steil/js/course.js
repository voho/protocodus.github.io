/* Gratweg, as authored. track.js turns this into the centre line and
   ground.js into the surface; nothing here is computed.

   A segment gives the values the trail has reached by its END. Curvature
   `k` (1/m, positive turns left), downhill `grade`, `halfWidth` (m) and
   `bank` (rad, positive rises to the left) ease there from the previous
   segment's over its first 12 m, or over its whole length if shorter. A
   corner therefore turns by k·len in total: it is still unwinding over the
   first 12 m of the segment that follows. `section` on a segment opens a
   new section at its start.

   Features and props are placed by `s`, metres past the start line, and `d`,
   metres left of the centre line; a feature's optional d0..d1 confines it
   to part of the tread. A berm's `side` is the edge it stands on (+1 left),
   which is the outside of the corner. A prop's `yaw` is relative to the
   direction of travel: 0 faces down the trail, π/2 faces left across it.

   Headings in the comments are degrees from the fall line (south, +Z),
   positive toward the east. */
const DEG = Math.PI / 180;

export const COURSE = {
  id: 'swiss-alps',
  name: 'Gratweg',
  start: { y: 2050, heading: 0 },
  lead: 20,
  segments: [
    // 1 Start Meadow. Off the ramp, a sprint down the fall line, then across the shoulder.
    { len: 6, k: 0, grade: 0.1, halfWidth: 1.5, bank: 0, surface: 'hardpack',
      section: { id: 'start-meadow', name: 'Start Meadow', biome: 'meadow' } }, //     6
    { len: 30, k: 0, grade: 0.21, halfWidth: 3, bank: 0, surface: 'hardpack' }, //    36
    { len: 25, k: 1 / 22, grade: 0.16, halfWidth: 3, bank: -6 * DEG, surface: 'hardpack' }, //    61 → 65°
    { len: 60, k: 0, grade: 0.15, halfWidth: 3, bank: 0, surface: 'hardpack' }, //   121
    { len: 15.5, k: -1 / 18, grade: 0.14, halfWidth: 3, bank: 6 * DEG, surface: 'hardpack' }, //   136 → 16°
    { len: 34, k: 0, grade: 0.19, halfWidth: 3, bank: 0, surface: 'hardpack' }, //   170

    // 2 Meadow Flow: berms either way across the open bowl.
    { len: 10.5, k: 1 / 12, grade: 0.13, halfWidth: 2.5, bank: 0, surface: 'hardpack',
      section: { id: 'meadow-flow', name: 'Meadow Flow', biome: 'meadow' } }, //   181 → 66°
    { len: 62, k: 0, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   243
    { len: 15, k: -1 / 12, grade: 0.13, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   258 → -6°
    { len: 40, k: 0, grade: 0.2, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   298
    { len: 15, k: 1 / 12, grade: 0.13, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   313 → 66°
    { len: 62, k: 0, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   375
    { len: 15, k: -1 / 12, grade: 0.13, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   390 → -6°
    { len: 40, k: 0, grade: 0.2, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   430
    { len: 13.5, k: 1 / 14, grade: 0.14, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   444 → 50°
    { len: 50, k: 0, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   494

    // 3 Ridge Straight: fast down the spur, a step-down, a rise to check speed.
    { len: 25.5, k: -1 / 60, grade: 0.2, halfWidth: 2.5, bank: 0, surface: 'hardpack',
      section: { id: 'ridge-straight', name: 'Ridge Straight', biome: 'meadow' } }, //   519 → 25°
    { len: 115, k: 0, grade: 0.19, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //   634
    { len: 31, k: 1 / 60, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'loose' }, //   665 → 55°
    { len: 25, k: 0, grade: -0.03, halfWidth: 2.2, bank: 0, surface: 'loose' }, //   690
    { len: 40, k: 0, grade: 0.14, halfWidth: 2, bank: 0, surface: 'loose' }, //   730

    // 4 Treeline Granite: flat rocky turns, slabs, a rock garden, an off-camber traverse.
    { len: 15.5, k: -1 / 9, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'loose',
      section: { id: 'treeline-granite', name: 'Treeline Granite', biome: 'rock' } }, //   746 → -44°
    { len: 45, k: 0, grade: 0.225, halfWidth: 1.8, bank: 0, surface: 'rock' }, //   790
    { len: 15, k: 1 / 8, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'loose' }, //   806 → 64°
    { len: 50, k: 0, grade: 0.175, halfWidth: 1.8, bank: 10 * DEG, surface: 'rock' }, //   856
    { len: 17, k: -1 / 9, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'loose' }, //   872 → -45°
    { len: 40, k: 0, grade: 0.235, halfWidth: 1.8, bank: 0, surface: 'scree' }, //   912
    { len: 17, k: 1 / 9, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'loose' }, //   930 → 64°
    { len: 25, k: 0, grade: 0.175, halfWidth: 1.6, bank: 0, surface: 'hardpack' }, //   954

    // 5 Larch Switchbacks: four hairpins down the steep face, roots, a chute.
    { len: 28, k: 0, grade: 0.27, halfWidth: 1.5, bank: 0, surface: 'duff',
      section: { id: 'larch-switchbacks', name: 'Larch Switchbacks', biome: 'forest' } }, //   982
    { len: 13, k: -1 / 5.5, grade: 0.12, halfWidth: 1.5, bank: 0, surface: 'duff' }, //   996 → -72°
    { len: 45, k: 0, grade: 0.27, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1040
    { len: 13.5, k: 1 / 5.5, grade: 0.12, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1054 → 69°
    { len: 45, k: 0, grade: 0.27, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1099
    { len: 13.5, k: -1 / 5.5, grade: 0.12, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1112 → -72°
    { len: 45, k: 0, grade: 0.27, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1158
    { len: 13.5, k: 1 / 5.5, grade: 0.12, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1171 → 69°
    { len: 16, k: 0, grade: 0.22, halfWidth: 1.5, bank: 0, surface: 'duff' }, //  1187
    { len: 24, k: 0, grade: 0.38, halfWidth: 1.5, bank: 0, surface: 'loose' }, //  1211
    { len: 40, k: 0, grade: 0.1, halfWidth: 1.8, bank: 0, surface: 'duff' }, //  1251

    // 6 Forest Jump Line: tables, a train of berms, the bridge.
    { len: 24.5, k: -1 / 11, grade: 0.1, halfWidth: 1.8, bank: 0, surface: 'hardpack',
      section: { id: 'forest-jump-line', name: 'Forest Jump Line', biome: 'forest' } }, //  1276 → -59°
    { len: 70, k: 0, grade: 0.2, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1346
    { len: 5.5, k: 1 / 9, grade: 0.15, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1351 → -24°
    { len: 14, k: 0, grade: 0.2, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1365
    { len: 8, k: -1 / 9, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1373 → -75°
    { len: 14, k: 0, grade: 0.18, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1387
    { len: 8, k: 1 / 9, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1395 → -24°
    { len: 14, k: 0, grade: 0.2, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1409
    { len: 8, k: -1 / 9, grade: 0.12, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1417 → -75°
    { len: 24, k: 0, grade: 0.08, halfWidth: 1.2, bank: 0, surface: 'duff' }, //  1441
    { len: 30, k: 0, grade: 0.05, halfWidth: 1.2, bank: 0, surface: 'duff' }, //  1471
    { len: 18, k: 0, grade: 0.2, halfWidth: 1.8, bank: 0, surface: 'duff' }, //  1489
    { len: 14, k: 1 / 20, grade: 0.14, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1503 → -35°
    { len: 56, k: 0, grade: 0.22, halfWidth: 1.8, bank: 0, surface: 'hardpack' }, //  1559

    // 7 Forest Road: a step-down onto the road, along it, off it down a chute.
    { len: 7.5, k: -1 / 12, grade: 0.14, halfWidth: 1.6, bank: 0, surface: 'duff',
      section: { id: 'forest-road', name: 'Forest Road', biome: 'forest' } }, //  1566 → -70°
    { len: 24, k: 0, grade: 0.23, halfWidth: 1.6, bank: 0, surface: 'duff' }, //  1590
    { len: 10, k: -1 / 40, grade: 0.06, halfWidth: 2.5, bank: 0, surface: 'loose' }, //  1600 → -85°
    { len: 48, k: 0, grade: 0.07, halfWidth: 2.5, bank: 0, surface: 'loose' }, //  1648
    { len: 14, k: 1 / 10, grade: 0.12, halfWidth: 1.6, bank: 0, surface: 'hardpack' }, //  1662 → -5°
    { len: 18, k: 0, grade: 0.23, halfWidth: 1.6, bank: 0, surface: 'hardpack' }, //  1680
    { len: 30, k: 0, grade: 0.38, halfWidth: 1.6, bank: 0, surface: 'loose' }, //  1710

    // 8 Lower Pasture: grass, an off-camber, rollers, a step-down off a bank.
    { len: 30, k: 0, grade: 0.11, halfWidth: 2.5, bank: 0, surface: 'grass',
      section: { id: 'lower-pasture', name: 'Lower Pasture', biome: 'meadow' } }, //  1740
    { len: 14.5, k: -1 / 18, grade: 0.13, halfWidth: 2.5, bank: 0, surface: 'grass' }, //  1755 → -51°
    { len: 50, k: 0, grade: 0.19, halfWidth: 2.5, bank: -8 * DEG, surface: 'grass' }, //  1805
    { len: 16, k: 1 / 14, grade: 0.11, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  1821 → 15°
    { len: 55, k: 0, grade: 0.19, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  1876
    { len: 15.5, k: -1 / 16, grade: 0.11, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  1892 → -41°
    { len: 45, k: 0, grade: 0.2, halfWidth: 2.5, bank: 0, surface: 'grass' }, //  1936
    { len: 18, k: 1 / 25, grade: 0.12, halfWidth: 2.5, bank: 0, surface: 'grass' }, //  1954 → 0°

    // 9 Village Approach: between the chalets on the shelf above the village.
    { len: 35, k: 0, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'hardpack',
      section: { id: 'village-approach', name: 'Village Approach', biome: 'village' } }, //  1990
    { len: 8, k: -1 / 10, grade: 0.1, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  1998 → -45°
    { len: 66, k: 0, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  2064
    { len: 13, k: 1 / 10, grade: 0.1, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  2076 → 29°
    { len: 40, k: 0, grade: 0.17, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  2116
    { len: 15, k: -1 / 16, grade: 0.1, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  2132 → -25°
    { len: 55, k: 0, grade: 0.15, halfWidth: 2.5, bank: 0, surface: 'hardpack' }, //  2186

    // 10 Finish: one last table into the arch.
    { len: 17, k: 1 / 40, grade: 0.09, halfWidth: 3, bank: 0, surface: 'hardpack',
      section: { id: 'finish', name: 'Finish', biome: 'village' } }, //  2204 → -0°
    { len: 70, k: 0, grade: 0.11, halfWidth: 3, bank: 0, surface: 'hardpack' }, //  2274
    { len: 26.5, k: 0, grade: 0.07, halfWidth: 3, bank: 0, surface: 'hardpack' }, //  2300
  ],
  features: [
    // 1 Start Meadow
    { type: 'berm', s0: 34, s1: 73, side: -1, height: 0.8 },
    { type: 'tabletop', s0: 82, lipH: 0.8, lipAngle: 12 * DEG, top: 7, landLen: 16 },
    { type: 'roller', s0: 145, s1: 156, height: 0.4 },
    { type: 'roller', s0: 156, s1: 167, height: 0.4 },
    { type: 'roller', s0: 167, s1: 178, height: 0.4 },
    // 2 Meadow Flow
    { type: 'berm', s0: 168, s1: 193, side: -1, height: 0.9 },
    { type: 'tabletop', s0: 201, lipH: 0.8, lipAngle: 12 * DEG, top: 7, landLen: 18 },
    { type: 'berm', s0: 241, s1: 270, side: 1, height: 1.0 },
    { type: 'roller', s0: 270, s1: 286, height: 0.4 },
    { type: 'roller', s0: 286, s1: 302, height: 0.4 },
    { type: 'berm', s0: 296, s1: 325, side: -1, height: 1.0 },
    { type: 'stepdown', s0: 333, drop: 0.6, landLen: 20 },
    { type: 'berm', s0: 373, s1: 402, side: 1, height: 1.0 },
    { type: 'roller', s0: 402, s1: 417, height: 0.4 },
    { type: 'roller', s0: 417, s1: 432, height: 0.4 },
    { type: 'berm', s0: 428, s1: 456, side: -1, height: 0.8 },
    { type: 'tabletop', s0: 464, lipH: 0.8, lipAngle: 10 * DEG, top: 7, landLen: 14 },
    // 3 Ridge Straight
    { type: 'roller', s0: 560, s1: 582, height: 0.4 },
    { type: 'roller', s0: 582, s1: 604, height: 0.4 },
    { type: 'stepdown', s0: 692, drop: 0.5, landLen: 14 },
    // 4 Treeline Granite
    { type: 'rockGarden', s0: 760, s1: 788, amp: 0.06 },
    { type: 'drop', s0: 822, drop: 0.35 },
    { type: 'rockGarden', s0: 885, s1: 905, amp: 0.05 },
    // 5 Larch Switchbacks
    { type: 'roots', s0: 956, s1: 978, amp: 0.05, d0: -1.5, d1: 0.5 },
    { type: 'berm', s0: 979, s1: 1008, side: 1, height: 1.0 },
    { type: 'roots', s0: 1012, s1: 1032, amp: 0.05, d0: -0.5, d1: 1.5 },
    { type: 'berm', s0: 1037, s1: 1066, side: -1, height: 1.0 },
    { type: 'roots', s0: 1070, s1: 1090, amp: 0.05, d0: -1.5, d1: 0.5 },
    { type: 'berm', s0: 1096, s1: 1124, side: 1, height: 1.0 },
    { type: 'roots', s0: 1128, s1: 1150, amp: 0.05, d0: -0.5, d1: 1.5 },
    { type: 'berm', s0: 1155, s1: 1183, side: -1, height: 1.0 },
    // 6 Forest Jump Line
    { type: 'berm', s0: 1248, s1: 1288, side: 1, height: 1.0 },
    { type: 'tabletop', s0: 1297, lipH: 0.8, lipAngle: 10 * DEG, top: 7, landLen: 16 },
    { type: 'berm', s0: 1344, s1: 1362, side: -1, height: 0.9 },
    { type: 'berm', s0: 1363, s1: 1384, side: 1, height: 0.9 },
    { type: 'berm', s0: 1385, s1: 1406, side: -1, height: 0.9 },
    { type: 'berm', s0: 1407, s1: 1428, side: 1, height: 0.9 },
    { type: 'bridge', s0: 1431, s1: 1447, width: 2.4 },
    { type: 'tabletop', s0: 1520, lipH: 1.2, lipAngle: 14 * DEG, top: 7, landLen: 14 },
    // 7 Forest Road
    { type: 'stepdown', s0: 1583, drop: 2.0, landLen: 16 },
    { type: 'berm', s0: 1645, s1: 1674, side: -1, height: 0.8 },
    // 8 Lower Pasture
    { type: 'roller', s0: 1833, s1: 1844, height: 0.4 },
    { type: 'roller', s0: 1844, s1: 1855, height: 0.4 },
    { type: 'roller', s0: 1855, s1: 1866, height: 0.4 },
    { type: 'roller', s0: 1866, s1: 1877, height: 0.4 },
    { type: 'stepdown', s0: 1909, drop: 1.2, landLen: 12 },
    // 9 Village Approach
    { type: 'berm', s0: 1987, s1: 2010, side: 1, height: 0.8 },
    { type: 'tabletop', s0: 2017, lipH: 1.2, lipAngle: 12 * DEG, top: 7, landLen: 14 },
    { type: 'berm', s0: 2061, s1: 2088, side: -1, height: 0.9 },
    { type: 'berm', s0: 2113, s1: 2144, side: 1, height: 0.8 },
    // 10 Finish
    { type: 'tabletop', s0: 2232, lipH: 1.0, lipAngle: 12 * DEG, top: 7, landLen: 16 },
  ],
  props: [
    // The hut's origin is the start line; the building stands behind it.
    { kind: 'startHut', s: 0, d: 0, yaw: 0 },
    { kind: 'sign', s: 728, d: 3.5, yaw: Math.PI },
    { kind: 'bridge', s: 1431, d: 0, yaw: 0 },
    { kind: 'sign', s: 1625, d: -4, yaw: Math.PI },
    { kind: 'hayBarn', s: 1905, d: 16, yaw: -Math.PI / 2 },
    { kind: 'sign', s: 1956, d: 4, yaw: Math.PI },
    { kind: 'chalet', s: 1985, d: -18, yaw: Math.PI / 2 },
    { kind: 'chalet', s: 2255, d: 22, yaw: -Math.PI / 2 },
    { kind: 'finishArch', s: 2300, d: 0, yaw: 0 },
  ],
  /* Seconds. PLACEHOLDERS until the pilot has ridden the course: the pilot's
     time comes from the Node run, gold is 0.97 of it, silver 1.08, bronze 1.25.
     At design speed the course takes 174 s; a pilot that holds back from
     the limits as a rider does should take about 200. */
  medals: { pilot: 200, gold: 194, silver: 216, bronze: 250 },
};
