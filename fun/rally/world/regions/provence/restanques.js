import { hash, HEATH, noise } from '../../geology/surface.js';

// Along the old bank above the abbey and two higher terraces. The front
// of a restanque, unlike the enclosure walls, slopes back towards the field.
export function* terraces(c, set) {
  const put = set.repeated('restanque', 445);
  for (const [from, to, side, setback, rise] of [
    [2723, 2764, 1, 21, 1.18], [2772, 2811, 1, 21, 1.05],
    [3014, 3072, 1, 6, 1.04], [3083, 3114, 1, 4.7, 1.35], [3119, 3166, 1, 5.2, 1.18],
    [3041, 3086, 1, 13.4, 1.33], [3092, 3134, 1, 12.2, 1.17], [3144, 3166, 1, 11.6, 1.23],
    [4204, 4247, -1, 20.7, 1.24], [4306, 4338, -1, 22.4, 1.05],
    [4398, 4442, -1, 21.6, 1.14], [4462, 4504, -1, 24.7, 1.35],
  ]) {
    const bank = (d) => side * (c.route.sample(d).width / 2 + setback + Math.sin(d / 17) * 0.62);
    yield* set.along(from, to, 4, bank, ({ x, y, z, along, slope, run, i }) => {
      if (!c.free(x, z, 0.5)) return;
      const scale = rise * (0.94 + 0.11 * hash(i, from)), angle = along + (side > 0 ? Math.PI : 0);
      const tint = hash(from, i, 26) > 0.63 ? 0xf0f0ef : 0xfff9f1;
      put(x, y - 0.12, z, angle, { scale, roll: -side * slope, stretch: run / Math.cos(slope) / (4 * scale), tint });
      set.frame(x, y, z, along).reserve(0, 0, run * 0.5, 0.47, true);
    });
  }
}

export function* enclosures(c, set) {
  const put = set.repeated('restanque', 445);
  // Return the walls towards the farm gates and the group of bories.
  for (const [d, side, setback, run, iron] of [
    [214, 1, 2.8, 7.6], [391, 1, 2.5, 6.9], [468, 1, 3.4, 7.4],
    [536, -1, 3.7, 7.9, 0x779897], [600, 1, 3.6, 7.2], [742, -1, 4.8, 11.5],
    [958, -1, 4.1, 11.4, 0xb5b292], [4586, -1, 2.9, 10.1, 0x729091],
  ]) {
    const { x, y, z, angle } = c.at(d, side * (c.route.sample(d).width / 2 + setback));
    const gate = set.frame(x, y, z, angle - side * Math.PI / 2);
    if (iron) {
      set.place('portail', x, z, gate.angle, {
        paint: { iron }, y: y + 0.14, plan: [[-2.49, 0, 0.48, 0.48], [2.49, 0, 0.48, 0.48]],
      });
    }
    for (const s of [-1, 1]) {
      const along = Math.hypot(run - 2.5, setback - 1.35);
      const yaw = gate.angle - s * Math.atan2(setback - 1.35, run - 2.5);
      const n = Math.ceil(along / 4.3);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, u = s * (2.5 + t * (run - 2.5)), v = t * (setback - 1.35);
        const point = gate.map([u, gate.ground(u, v), v]), scale = iron ? 1.1 : 0.85;
        put(point.x, point.y - 0.1, point.z, yaw, { scale, stretch: along / (4 * n * scale) });
        set.frame(point.x, point.y, point.z, yaw).reserve(0, 0, along / (2 * n), 0.38, true);
      }
    }
    yield;
  }
}

export function* garrigue(c, { tree, card }) {
  // Relics of the orchard above the terraced slope and the cypresses
  // bracketing the abbey's garden. Keep the centre of the field open.
  for (const [x, z, species, h] of [
    [-98, 21, 'cypress', 10.1], [-103, 23, 'cypress', 12], [-97, 5, 'stonePine', 8.7], [-125, 8, 'stonePine', 10.8],
    [-133, -9, 'beech', 10.1], [-138, -16, 'beech', 10.9], [-116, -41, 'cypress', 9], [-115, -45, 'cypress', 11.2],
    [-414, -2975, 'cypress', 10.4], [-410, -2976, 'cypress', 9.6], [-394, -2994, 'stonePine', 13.4],
    [-600, -2056, 'cypress', 12.2], [-596, -2052, 'cypress', 10.1], [-592, -2055, 'holm', 7.3],
    [-659, -2034, 'cypress', 10.6], [-662, -2030, 'cypress', 13.2], [-659, -2021, 'holm', 8.2],
    [-646, -2042, 'cypress', 9.2], [-634, -2045, 'cypress', 8.3], [-628, -2048, 'cypress', 7.3],
  ]) {
    const p = c.route.project(x, z);
    if (p.offset > p.width / 2 + 2.4 && c.free(x, z, 0.5)) tree(x, z, species, h, 0.91, 0xb1bc90, p);
  }

  // A pair of cypresses signals the gate of a mas. The smallholdings are
  // shaded by one evergreen oak or pine and a few older olive trees.
  for (const [kind, locations] of [
    ['cypress', [
      [201, 26, 9.4], [228, 15, 11.6], [386, 12.5, 11.3],
      [532, -11.2, 10.7], [540, -11.4, 12.1], [543, -12.8, 10.2],
      [604, 15.6, 11.4], [595, 14.7, 9.6], [606, 27.1, 13.6],
      [738, -16.6, 10.3], [746, -17.5, 12.6], [736, -30.4, 11.4],
      [954, -15.4, 9.9], [962, -15.9, 12.5], [2878, -11.6, 10.2],
      [4230, -11.3, 10.8], [4582, -11.7, 11.6], [4590, -12.3, 10.6],
    ]],
    ['stonePine', [[195, 21, 12], [412, -17.6, 12.2], [475, 15.4, 10.9], [576, 26.4, 11.9],
      [709, -21.6, 13.8], [802, -24.4, 12.6], [1326, 21.3, 11.8], [4556, -23.2, 12.2]]],
    ['olive', [[203, 11, 4.4], [225, 9.9, 4.9], [235, 27, 4.8], [375, 12, 4.6],
      [458, 12, 5.2], [481, 9.7, 4.9], [722, -10.6, 5.1], [795, -12, 4.4],
      [1338, 10.4, 4.3], [1357, 14.3, 4.9], [1553, 12.7, 4.3], [4340, -21.3, 4.9]]],
  ]) for (const [d, lateral, h] of locations) {
    const { x, z } = c.at(d, lateral);
    if (!c.free(x, z, 0.62)) continue;
    tree(x, z, kind, h, 0.96, kind === 'olive' ? 0xced1a5 : 0xb9c18c, c.route.project(x, z));
    c.reservations.push({ x, z, sx: 1.06, sz: 1.06 });
  }

  // Thin tongues of scrub follow the soil trapped behind the limestone.
  // Leave the bare patches between them, especially below the olive trees.
  for (const [d, lateral, radius] of [
    [3046, 12.3, 5.53], [3058, 11.4, 3.8], [3087, 9.84, 5.3], [3101, 13.41, 5.1],
    [3117, 9.4, 3.3], [3129, 10.74, 6.7], [3139, 13.32, 6.2], [3145, 9.81, 3.45],
    [3156, 11.8, 5.3], [3162, 14.8, 2.8], [3175, 21.3, 7.4],
  ]) {
    for (let i = 0; i < 17; i++) {
      const along = (hash(i, d, 19) * 2 - 1) * radius;
      const offset = lateral + along * 0.21 + 3.1 * (hash(i, d, 22) - 0.5);
      const { x, y, z } = c.at(d + along, offset);
      if (!c.free(x, z, 0.24)) continue;
      const h = 0.68 + 1.16 * hash(i, d, 73) - 0.28 * Math.abs(along / radius);
      if (i < 9) {
        card(i % 3 ? 'scrub1' : 'scrub0', x, y - 0.24 * h, z, h, h * 1.61, i % 2 ? 0xb7bd82 : 0x929f6b);
      } else {
        const bloom = i % 3 === 0;
        card(bloom ? 'flora/yarrow' : 'flora/bilberry', x, y - 0.09, z, h * 0.56, h * 0.83, bloom ? 0xf3da91 : 0x9ca679);
      }
    }
  }
  yield;

  // On the steep faces the upper and lower roads sometimes come close.
  // Test the nearest projection as well as the intended shelf.
  for (const [from, to, side, near, groups, step] of [
    [1948, 2085, 1, 9, 4, 5.6], [2190, 2560, 1, 10, 5, 6.4],
    [2594, 2957, 1, 11, 8, 5.2], [3007, 3197, 1, 6.2, 5, 3.2],
    [3025, 3060, 1, 22.7, 4, 4.8], [3425, 3582, -1, 10.5, 7, 4.8],
    [4090, 4206, -1, 17, 7, 7.7], [4230, 4580, -1, 19, 6, 6.2], [4640, 4882, -1, 29, 5, 7.7],
  ]) for (let d = from, i = 0; d < to; d += step, i++) {
    if (i % 5 === 0) yield;
    for (let j = 0; j < groups; j++) {
      const along = d + hash(d, j, 2) * step;
      const offset = side * (near + (j + hash(d, j, 4)) * step);
      const { x, y, z } = c.at(along, offset);
      const p = c.route.project(x, z), crop = c.route.fieldAt(x, z, p.distance);
      if (p.offset < p.width / 2 + 2.4 || !c.free(x, z, 0.42)) continue;
      if (crop.weight > 0.38 && crop.kind !== HEATH) continue;
      const thicket = noise(x / 16, z / 19, 118), size = hash(d, j, 5);
      if (from === 3007 && j === 3 && size < 0.37) {
        tree(x, z, 'olive', 3.6 + hash(d, j, 13) * 1.6, 1.16, 0xd2cda7, p);
      } else if (thicket > 0.44 && size > 0.63) {
        const h = 2.2 + 3.5 * (thicket - 0.48) + (size > 0.91 ? 2.3 : 0);
        tree(x, z, size > 0.96 ? 'pine' : 'holm', h, 1.16, 0xb2bb90, p);
      } else if (thicket < 0.36 && size > 0.68 && j < 4) {
        const s = 0.69 + 2.7 * (size - 0.68);
        c.instance(j % 2 ? c.geos.sculptedBoulderA : c.geos.sculptedBoulderB, c.mats.stone, x, y - s * 0.46, z,
          1.6 * s, s, s, along, 0xeadcbd, -0.07);
      } else if (thicket > 0.37 || size < 0.35) {
        const h = 0.68 + 1.35 * thicket;
        card(size > 0.34 ? 'scrub1' : 'scrub0', x, y - 0.19, z, h, 1.55 * h, size > 0.32 ? 0xb6b882 : 0x9ca86f);
      }
    }
  }
}
