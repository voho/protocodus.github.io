import { hash } from '../../geology/surface.js';

// Reuse the crossfall at the foot of a cafe chair or bicycle.
export function pavingLevel(c, f, u, v) {
  const pos = f.map([u, 0, v]);
  const p = c.route.project(pos.x, pos.z), offset = p.offset - p.width / 2;
  if (offset > 2.5) return f.ground(u, v);
  const at = (x) => c.at(p.distance, Math.sign(p.lateral) * (p.width / 2 + x));
  const top = at(.005).y + .12, rear = at(2.5).y + .084;
  return top - pos.y + Math.min(.16, Math.max(0, rear - top)) * Math.max(0, (offset - .24) / 2.26);
}

// Each street drops as it bends. Reuse an entire cross section, including
// the curb, at the end of one length and the start of the next.
function* pavement(c, set, start, end, side) {
  function section(d) {
    const rim = c.route.sample(d).width / 2;
    const at = (u) => c.at(d, side * (rim + u)), a = at(0.005), b = at(0.24), back = at(2.5);
    const raised = Math.max(0, Math.min(1, (d - start) / 3, (end - d) / 3));
    const top = a.y + 0.035 + 0.085 * raised;
    return [
      [a.x, top - 0.34, a.z], [a.x, top - 0.02, a.z], [b.x, top, b.z],
      [back.x, Math.min(top + 0.16, Math.max(top, back.y + 0.084)), back.z], [back.x, back.y - 0.23, back.z],
    ];
  }
  let a = section(start);
  for (let d = start, i = 0; d < end; i++) {
    const stop = Math.min(d + 2.2, end);
    const b = section(stop), [x, y, z] = a[1], f = set.frame(x, y, z, 0, 330);
    const local = ([u, h, v]) => [u - x, h - y, v - z];
    for (let j = 0; j < 4; j++) {
      const strip = [a[j], a[j + 1], b[j + 1], b[j]];
      const tint = j === 2 ? 0xf2e5d6 : i % 3 === 1 ? 0xd7bba3 : 0xe9c9ad;
      const uv = [[0, d / 2], [j === 2 ? 1 : 0.16, d / 2], [j === 2 ? 1 : 0.16, stop / 2], [0, stop / 2]];
      if (side < 0) { strip.reverse(); uv.reverse(); }
      f.surface(j === 2 ? 'paving' : 'stone', tint, strip.map(local), uv);
    }
    if (d === start || stop === end) {
      const cap = d === start ? a : b;
      f.quad('stone', 0xe9c9ad, local(cap[0]), local(cap[4]), local(cap[3]), local(cap[1]), 1.5, 0.21);
    }
    a = b;
    d = stop;
    if (i % 16 === 0) yield;
  }
}

// The cellar holds up the garden between the two levels of the street.
// Only cut the bank at the doorsill. The rear stays buried in the hill.
const ground = (c) => c.at(1314, 5.3).y + 0.08;

export function cellar(c, set) {
  const y = ground(c), f = set.beside('cellier', 1314, 1, 6.84, { y, eaves: 0.12 });
  f.reserve(0, 0.58, 8.67, 0.48).cutHeight = y - 0.09;
  f.box('bank', 0xb7bd84, 0, 4.015, -2.91, 17.68, 0.17, 4.95);
  for (const [u, w, h] of [[-7.9, 1.3, 3.93], [-3.23, 0.82, 2.85], [4.1, 1.72, 1.51], [7, 1.6, 3.36]]) {
    f.quad('ivy', 0xdde8bd, [u - w, -0.29, 0.14], [u + w, -0.29, 0.14], [u + w, h, 0.12], [u - w, h, 0.12], 1, 1, 210);
  }
}

function churchSite(c) {
  const centre = c.at(3084, -28.5);
  return { x: centre.x, z: centre.z, y: centre.y + 2.4, angle: Math.PI / 2 - c.route.sample(3098).heading };
}

export function churchyard(c, set) {
  const { x, y, z, angle } = churchSite(c);
  // The six projecting bastions and the entrance steps are well outside
  // the nave. A single rectangle here would block the open verge at the bend.
  const side = 10 * Math.sqrt(3);
  const yard = set.place('church', x, z, angle, {
    y, eaves: 0, plan: [[1, 0, 12.5, side], [-15.1, 0, 4.36, 6.57], [16.4, 0, 3.28, 4.76]],
  });
  const bastion = (u, v) => {
    const point = yard.map([u, 0, v]);
    yard.reserve(u, v, 3.35, 3.35);
    if (c.route.project(point.x, point.z).offset < 40)
      c.route.obstacles.push({ x: point.x, z: point.z, radius: 3.23 });
  };
  for (const end of [-1, 1]) {
    bastion(1 + end * 25, 0);
    for (const s of [-1, 1]) {
      bastion(1 + end * 12.5, s * side);
      const turn = Math.atan2(s * side, end * 12.5);
      const wall = yard.at(1 + end * 18.75, 0, s * side / 2, turn);
      wall.reserve(0, 0, Math.hypot(12.5, side) / 2, 0.44, true);
    }
  }
  // A low outer wall on either side of the steps, in front of the bastions.
  for (const s of [-1, 1]) {
    const u = 1 + s * 5.84, h = s === 1 ? -1.99 : -1.59;
    yard.box('rubble', 0xffe6d3, u, h - 1.15, 22.44, 8.19, 2.3, 0.6);
    yard.box('stone', 0xf2bc9e, u, h + 0.09, 22.44, 8.28, 0.18, 0.74);
    yard.reserve(u, 22.44, 4.18, 0.31, true);
    for (const step of [2.4, 8.2]) {
      const centre = 1 + s * step;
      yard.box('stone', 0xefbd9c, centre, h - 0.96, 22.48, 0.72, 2.33, 0.76);
      yard.box('stone', 0xf6c7a6, centre, h + 0.26, 22.48, 0.83, 0.16, 0.84);
    }
  }
  yard.reserve(1, 22.03, 1.76, 0.84, true);
  for (const [u, w, top] of [[-7.3, 1.9, 3.42], [-3, 1.16, 1.28], [5.21, 1.6, 2.31], [9.15, 0.9, 3.28]])
    yard.quad('ivy', 0xdddab1, [u - w, -3, 17.39], [u + w, -3, 17.39],
      [u + w, top, 17.37], [u - w, top, 17.37], 1, 1, 224);
  const roses = set.repeated('rosier', 126, true);
  for (const u of [-7.3, -6.66, -1.09, 3.19, 3.88, 8.21, 9.02, 9.58]) {
    const spot = yard.map([u, yard.ground(u, 23.31), 23.31]);
    roses(spot.x, spot.y - 0.16, spot.z, u, { scale: 0.72, tint: u > 6 ? 0xffdfd0 : 0xfab8c0 });
  }
}

export function washhouse(c, set) {
  const basin = set.beside('lavoir', 3126, 1, 3.2, {
    y: 8.165, turn: 0.06, cutBank: true,
    plan: [[0, 0, 3.74, 3.74], [5.93, 0.42, 1.86, 1.89]],
  });
  const put = set.repeated('rosier', 126, true);
  for (const turn of [0, Math.PI / 2, -Math.PI / 2]) {
    const rail = basin.at(0, 1.41, 0, turn);
    for (let i = 0; i < 7; i++) {
      const { x, y, z } = rail.map([-3.19 + i * 0.474, -0.124, 3.71]);
      put(x, y, z, turn + i, { scale: 0.66 + hash(i, turn) * 0.24, tint: i % 3 ? 0xffc7b1 : 0xfec5ed });
    }
  }
}

export function garden(c, { tree, card }) {
  for (const [d, lateral, species, h] of [
    [3116, 16.4, 'beech', 9.5], [3129, 17.7, 'oak', 11.6], [3135, 12.72, 'hazel', 4.68],
    [3107, -9.32, 'beech', 8.2], [3063, -11.8, 'hazel', 3.98],
  ]) {
    const { x, z } = c.at(d, lateral);
    if (!c.free(x, z, 0.74)) continue;
    tree(x, z, species, h, 0.92, 0xc3ca94, c.route.project(x, z));
    c.reservations.push({ x, z, sx: 1.1, sz: 1.1 });
  }

  // The high spruce rises out of the inner cemetery, above street level.
  const site = churchSite(c), co = Math.cos(site.angle), si = Math.sin(site.angle);
  for (const [u, v, h] of [[-19.25, 0.42, 11.9], [-8.9, 11.32, 18.1], [6.36, 10.77, 7.38], [15.12, -6.8, 13.42]]) {
    const x = site.x + co * u + si * v, z = site.z - si * u + co * v;
    tree(x, z, 'spruce', h, 0.79, 0x9daf89, c.route.project(x, z), site.y - 0.22);
  }
  for (let u = -7.5; u < 11.2; u += 0.88) {
    if (Math.abs(u - 1) < 2.6 || hash(u, 19) < 0.2) continue;
    const v = 20.86 + hash(u, 2), x = site.x + co * u + si * v, z = site.z - si * u + co * v;
    const h = 1.41 + hash(u, 5);
    card('scrub0', x, c.route.heightAt(x, z) - 0.16, z, h, h * 1.56, 0xb5c387);
  }

  const y = ground(c) + 4.07;
  for (const [d, kind, height] of [[1307.5, 'hazel', 3.3], [1311, 'beech', 9.5], [1317, 'hazel', 3.6], [1320, 'hazel', 4.5]]) {
    const { x, z } = c.at(d, 12.22);
    tree(x, z, kind, height, 0.97, 0xbbc386, c.route.project(x, z), y);
  }
  for (let d = 1306; d <= 1321; d += 0.91) {
    const { x, z } = c.at(d, 11.25 + 0.48 * hash(d, 25));
    const h = 0.76 + hash(d, 88) * 0.91;
    card(d % 1 > 0.5 ? 'scrub0' : 'scrub1', x, y - 0.09, z, h, h * 1.52, 0xafc18b);
  }
}

export function* streets(c, set) {
  for (const [from, to, side] of [
    [1060, 1143, -1], [1194, 1318, -1], [1210, 1334, 1],
    [4518, 4586, 1], [4536, 4586, -1],
    [2951, 3054, 1], [2965, 3044, -1], [3072, 3099, -1], [3063, 3189, 1],
  ]) yield* pavement(c, set, from, to, side);

  // The retired oak barrels along the wine street are planted up in summer.
  const barrel = set.repeated('tonneau', 168);
  for (const [d, side] of [
    [1073, -1], [1127, -1], [1206, -1], [1226, 1], [1243, -1], [1248, -1], [1266, 1], [1288, -1],
    [1303, 1], [1317, 1], [1326, 1], [2962, 1], [2974, -1], [2993, 1], [3024, -1], [3072, 1], [3115, 1], [3136, 1], [3159, 1],
  ]) {
    const { x, y, z, angle } = c.at(d, side * (c.route.sample(d).width / 2 + 0.92));
    if (!c.free(x, z, 0.38)) continue;
    const scale = 0.82 + hash(d, 1) * 0.22;
    c.knockable({ x, z, radius: 0.34, mass: 61 }, () => barrel(x, y + 0.1, z, angle, { scale }));
    c.shade(x, z, 0.47, 0.52);
  }
}
