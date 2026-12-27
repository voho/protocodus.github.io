import { hash } from '../../geology/surface.js';
import { models } from './models.js';

// Three short rows at the edge of the paddy and one on the far bank.
// Keep the broad valley views through the gaps between settlements.
// Entries are metres along the stage, lateral offset and local turn.
const hamlets = [
  [918, -97, .36], [932, -94, -.05], [943, -109, -.42], [962, -88, -.11],
  [1110, 68, -.42], [1127, 61, -.19], [1146, 73, .03], [1154, 56, .09],
  [1182, -57, .33], [1201, -56, .42], [1218, -61, .57], [1234, -78, .57],
  [1282, 51, -.51], [1296, 71, -.34], [1304, 57, -.17], [1323, 52, .03],
  [1343, 64, .19], [1332, 77, .12], [1348, 84, .19],
  [1654, -51, .42], [1672, -63, .55], [1687, -61, .23], [1712, -70, .29],
  [1750, 62, -.34], [1765, 65, -.1], [1783, 57, .02], [1798, 71, .12],
  [2023, 53, -.55], [2042, 57, -.15], [2054, 81, .1], [2073, 74, .1],
];
const tin = [0x995039, 0x7d7e78, 0x666d77, 0x6a8e94, 0x917456, 0x785649];

export function* plantHamlets(c, set) {
  const { route } = c;
  const banana = set.repeated('banana', 260, true), cane = set.repeated('bambooB', 420, true);
  for (const [d, lateral, turn] of hamlets) {
    yield;
    const { x, z, angle } = c.at(d, lateral);
    const p = route.project(x, z);
    if (p.offset < 44 || !c.free(x, z, 7.8)) continue;
    const yaw = angle - Math.sign(lateral) * Math.PI / 2 + turn;
    const level = set.frame(x, 0, z, yaw);
    const heights = [[-4,-3],[4,-3],[-4,3],[4,3],[0,0]].map(([u, v]) => level.ground(u, v));
    const top = Math.max(...heights), base = Math.min(...heights);
    if (top - base > 3.2 || base < route.land.height(x, z) - 2.4) continue;
    const scale = .94 + .24 * hash(d, 1, 142);
    const frame = set.frame(x, top - Math.min(1.05, (top - base) * .55), z, yaw);
    frame.model(models.farmstead, { roof: tin[d % tin.length] }, scale);
    frame.reserve(0, 0, 5.3 * scale, 4.7 * scale);
    c.skylight.cover(x, z, 5.4 * scale, 4.3 * scale, top + 5.4 * scale);
    for (let j = 0; j < 3; j++) {
      const t = frame.map([(8 + 4 * hash(d, j, 4)) * (j ? -1 : 1), 0, (hash(d, j, 6) - .5) * 15]);
      if (!c.free(t.x, t.z, 1)) continue;
      const h = route.heightAt(t.x, t.z);
      (j || d % 2 ? banana : cane)(t.x, h - .18, t.z, hash(d, j, 9) * 6.28, { scale });
    }
  }
  for (const [d, lateral] of [[594, -15], [745, 15], [946, -13], [1146, -14], [1274, 17], [1362, -16],
    [1492, 13], [1638, -12], [1733, -18], [1982, 13], [2041, 12], [2254, -14]]) {
    const { x, z, y, angle } = c.at(d, lateral);
    if (!c.free(x, z, 2.9) || route.fieldAt(x, z, d).weight < .55) continue;
    const f = set.frame(x, y, z, angle + Math.PI / 2 - .26);
    if (Math.max(Math.abs(f.ground(-2, 0)), Math.abs(f.ground(2, 0))) > .59) continue;
    f.model(models.rack);
    f.reserve(0, 0, 2.5, .76);
  }
}

// Roof sheets, awnings and textiles differ between the five shops.
// Park each bike inside the footprint of the raised loading platform.
export function shopFront(f, d) {
  const i = [1236, 1690, 2064, 4040, 4770].indexOf(d);
  f.model(models.market, { trim: [0xcc3924, 0x267451, 0xb02127, 0x3768a9, 0xad4f1d][i],
    fabric: [0xffedda, 0xe7d1f6, 0xfff0ce, 0xd7f2eb, 0xffffff][i] });
  f.at(-1.78, .045, 2.05, i % 2 ? .36 : 2.93).model(models.bike, { bike: [0xad251d, 0x0e498d, 0xb75016, 0x395079, 0xb22520][i] });
}
