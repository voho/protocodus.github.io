import { architecture } from './masonry.js';
import { gradeLane, stairLane } from './hillside.js';
import { plantBorderSteps } from './garden-border.js';
import { cottage, frontBays } from './buildings.js';
import { cottageGrade } from '../grass-surface.js';
import { doorstep, household } from '../regions/czech/yards.js';

const zinc = 0x9a9d92;
function worldSign(f, x, h, z, w, height, slot, range = 300) {
  const l = x - w / 2,
    r = x + w / 2,
    b = h - height / 2,
    t = h + height / 2;
  const u0 = (slot % 2) * 0.5 + 0.001,
    u1 = u0 + 0.497,
    v1 = 1 - Math.floor(slot / 2) * 0.25 - 0.004,
    v0 = v1 - 0.242;
  f.surface(
    'signs',
    0xffffff,
    [
      [l, b, z],
      [r, b, z],
      [r, t, z],
      [l, t, z],
    ],
    [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ],
    range,
  );
}
export function roadName(c, d, offset, slot = 0) {
  const p = c.at(d, offset),
    f = architecture(c).frame(p.x, p.y, p.z, p.angle, 460);
  f.rod('metal', zinc, [0, -0.25, 0], [0, 2.27, 0], 0.049, 0.048, 10);
  f.box('metal', 0x889183, 0, 1.91, 0, 2.19, 0.57, 0.065);
  worldSign(f, 0, 1.91, 0.04, 2.19, 0.57, slot);
  const back = f.at(0, 0, -0.042, Math.PI);
  worldSign(back, 0, 1.91, 0, 2.19, 0.57, slot + 1);
}
function stake(f, x, z, top, variant = 0) {
  const base = f.ground(x, z),
    shift = 0.025 * Math.sin((x + z) * 11),
    c = variant % 2 ? 0xc5b798 : 0x9d9076;
  f.box('boards', c, x, base + top / 2 - 0.06, z, 0.113, top + 0.13, 0.105, 240);
  f.rod('boards', c, [x, base + top - 0.04, z], [x + shift, base + top + 0.079, z], 0.078, 0.013, 4, 120);
}
function laneFence(c, f, left, right, z, gateCenter, pickets) {
  const posts = [];
  for (let u = left; u < right; u += 2.28) posts.push(u);
  posts.push(right);
  const gap = 1.3;
  for (const edge of [gateCenter - gap, gateCenter + gap]) {
    for (let i = posts.length - 1; i >= 0; i--)
      if (Math.abs(posts[i] - edge) < 0.74 || Math.abs(posts[i] - gateCenter) < gap) posts.splice(i, 1);
    posts.push(edge);
  }
  posts.sort((a, b) => a - b);
  for (let i = 0; i < posts.length; i++) {
    const x = posts[i];
    stake(f, x, z, 1.04 + 0.045 * Math.sin(i * 8), i);
    if (!i || Math.abs((x + posts[i - 1]) / 2 - gateCenter) < gap * 0.94) continue;
    const prev = posts[i - 1],
      by = f.ground(x, z),
      ay = f.ground(prev, z);
    c.fences.push({ a: f.map([prev, 0, z]), b: f.map([x, 0, z]) });
    for (const y of [0.34, 0.78])
      f.rod('boards', 0xb3a38d, [prev, ay + y, z], [x, by + y, z], 0.056, 0.056, 5, 205);
    if (pickets)
      for (let u = prev + 0.23; u < x - 0.1; u += 0.29) {
        const soil = f.ground(u, z),
          h = 0.84 + 0.065 * Math.sin(u * 0.45);
        f.box('boards', i % 3 ? 0xc9be9f : 0xaab09c, u, soil + h * 0.53, z + 0.032, 0.115, h, 0.052, 155);
      }
  }
  // Each leaf is hinged to the post. One is half open onto the private yard.
  for (const sign of [-1, 1]) {
    const hinge = gateCenter + sign * gap,
      ground = f.ground(hinge, z);
    const leaf = f.at(hinge, ground, z - 0.026, sign < 0 ? 0.83 : Math.PI - 1.17, 155);
    for (const y of [0.23, 0.78]) leaf.box('boards', 0xa9a787, gap * 0.47, y, 0, gap * 0.94, 0.083, 0.072);
    for (let i = 0; i < 5; i++) {
      const x = 0.09 + i * 0.239;
      leaf.box('boards', 0xbebaa0, x, 0.53, 0.025, 0.125, 0.88 - 0.063 * Math.cos((i / 4) * Math.PI), 0.073);
    }
    leaf.rod('boards', 0x9a9476, [0.02, 0.18, -0.047], [gap * 0.91, 0.83, -0.047], 0.045, 0.045, 4);
    for (const y of [0.25, 0.76]) leaf.box('metal', 0x5d6258, 0.164, y, 0.079, 0.34, 0.042, 0.018);
  }
}
function woodpile(f, x, z, length) {
  const y = f.ground(x, z),
    stack = f.at(x, y, z, 0, 128);
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < Math.floor(length / 0.225) - j; i++) {
      const r = 0.11 + 0.017 * Math.cos(i * 14 + j * 3),
        u = i * 0.224 + j * 0.107 - length / 2;
      stack.rod(
        'boards',
        0xa38d70,
        [u, 0.14 + j * 0.19, -0.34],
        [u, 0.15 + j * 0.19, 0.37 + 0.07 * Math.sin(i + j)],
        r,
        r * 0.92,
        7,
        128,
        i % 4 ? 0xc4a272 : 0xab865e,
      );
    }
  stack.quad(
    'boards',
    0xc7b399,
    [-length * 0.54, 0.76, 0.47],
    [length * 0.54, 0.76, 0.47],
    [length * 0.54, 0.94, -0.5],
    [-length * 0.54, 0.94, -0.5],
    length / 2,
    0.6,
  );
}
function waterButt(f, x, z) {
  const y = f.ground(x, z);
  f.rod('metal', 0x647b6c, [x, y + 0.02, z], [x, y + 0.79, z], 0.29, 0.335, 12, 115);
  for (const h of [0.16, 0.63, 0.8])
    f.rod(
      'metal',
      0x485651,
      [x, y + h - 0.014, z],
      [x, y + h + 0.014, z],
      h > 0.5 ? 0.337 : 0.316,
      h > 0.5 ? 0.337 : 0.316,
      12,
      115,
    );
}
function planter(f, x, y, z, w) {
  f.box('boards', 0xb77e5e, x, y, z, w, 0.18, 0.27, 115);
  f.box('plain', 0x443f31, x, y + 0.09, z, w - 0.06, 0.05, 0.19, 115);
  for (let i = 0; i < 7; i++) {
    const u = x + (i / 6 - 0.5) * (w - 0.11),
      h = 0.15 + 0.06 * Math.sin(i * 123 + z);
    f.rod('plain', 0x576246, [u, y + 0.09, z], [u + 0.031, y + h + 0.09, z], 0.064, 0.085, 5, 92);
    const tone = [0xa65d50, 0xb76e65, 0xc88f80][i % 3];
    f.rod(
      'plain',
      tone,
      [u + 0.035, y + h + 0.075, z + 0.032],
      [u + 0.04, y + h + 0.135, z + 0.033],
      0.043,
      0.021,
      6,
      92,
    );
  }
}
function woodshed(f, x, z, w, depth) {
  const floor = f.ground(x, z),
    s = f.at(x, floor, z, -0.09, 320);
  for (const u of [-w / 2, w / 2])
    for (const v of [-depth / 2, depth / 2]) s.box('boards', 0xc9a988, u, 1.1, v, 0.155, 2.4, 0.14);
  s.box('boards', 0xe0c4a7, 0, 1.1, -depth / 2, w, 2.27, 0.09);
  for (const sign of [-1, 1]) s.box('boards', 0xd3b79b, (sign * w) / 2, 1.07, 0, 0.09, 2.22, depth);
  s.quad(
    'slate',
    0xa4aaa0,
    [-w / 2 - 0.24, 2.37, depth / 2 + 0.27],
    [w / 2 + 0.24, 2.37, depth / 2 + 0.27],
    [w / 2 + 0.24, 2.83, -depth / 2 - 0.23],
    [-w / 2 - 0.24, 2.83, -depth / 2 - 0.23],
    w / 2,
    depth / 2,
  );
  s.box('boards', 0xb69b78, 0, 2.25, depth / 2, w + 0.14, 0.2, 0.14);
  woodpile(s, -0.21, depth / 2 - 0.7, w * 0.71);
  s.reserve(0, 0, w / 2 + 0.07, depth / 2 + 0.09, true);
}
function garden(c, f, w, d, variant, home) {
  const front = d / 2 + 3.7,
    center = 0;
  const gatePos = f.map([center, 0, front]);
  if (!home.shop && c.route.project(gatePos.x, gatePos.z).offset > 5.75) {
    laneFence(c, f, -w / 2 - 1.35, w / 2 + 1.7, front, center, variant % 3 !== 1);
    // Garden hazel follows one side of the fence. Keep the walk to the
    // front door open, including on the narrowest village plots.
    const side = home.hedge;
    for (let along = 3.5; side && along < w / 2 + 0.8; along += 1.55) {
      const u = center + side * along, v = front - .64 - .11 * Math.sin(along + variant);
      const p = f.map([u, f.ground(u, v), v]);
      const road = c.route.project(p.x, p.z);
      if (road.offset > road.width / 2 + 2 && c.free(p.x, p.z, 0.32))
        (c.gardenPlants ??= []).push({
          x: p.x, z: p.z, soil: p.y, kind: 'hazel', h: 1.58 + 0.42 * Math.cos(along * 1.4 + variant),
        });
    }
  }
  if (variant % 2 === 0) woodpile(f, -w * 0.32, -d / 2 - 0.65, 2.6);
  if (!home.shop) waterButt(f, w / 2 - 0.48, d / 2 + 0.41);
  if (variant % 3 !== 2 && !home.shop)
    for (const direction of [-1, 1]) {
      const count = frontBays(w),
        i = direction < 0 ? 0 : count - 1;
      const x = ((i + 0.5) * w) / count - w / 2;
      planter(f, x, 0.67, d / 2 + 0.23, 0.92);
    }
  const post = f.at(-1.06, 0, d / 2 + 0.07, 0, 150);
  post.box('metal', 0x9c9690, 0, 1.69, 0, 0.35, 0.22, 0.035);
  worldSign(post, 0, 1.69, 0.024, 0.35, 0.22, 4 + (variant % 4), 128);

  // Benches sit alongside the façade on level supports cut to the slope.
  if (home.bench !== undefined) {
    const x = w * 0.28,
      z = d / 2 + 0.97,
      y = f.ground(x, z);
    for (const u of [-0.59, 0.59])
      for (const v of [-0.15, 0.15]) f.box('metal', 0x545d51, x + u, y + 0.21, z + v, 0.063, 0.43, 0.06, 118);
    for (let i = 0; i < 3; i++)
      f.box('boards', 0xb09c7a, x, y + 0.46, z - 0.14 + i * 0.13, 1.48, 0.073, 0.106, 118);
    f.box('boards', 0xac9973, x, y + 0.77, z - 0.2, 1.48, 0.23, 0.07, 118);
  }
  const back = f.map([w * .4, f.ground(w * .4, -d / 2 - 4.15), -d / 2 - 4.15]);
  if (c.route.project(back.x, back.z).offset > 12 && c.free(back.x, back.z, 1))
    (c.gardenPlants ??= []).push({
      x: back.x,
      z: back.z,
      soil: back.y,
      kind: variant % 2 ? 'beech' : 'oak',
      h: 5.2 + (variant % 4),
    });
  if (variant % 3 === 0) woodshed(f, -w * 0.22, -d / 2 - 4.9, 4.5, 2.8);
  f.reserve(0, d / 2 + 1.23, w / 2, 1.29).lawn = true;
  return f.map([center, 0, front]);
}
export function* propertySteps(c, d, offset, w, depth, h, variant, turn, driveway, address) {
  const p = c.at(d, offset),
    a = p.angle - (Math.sign(offset) * Math.PI) / 2 + turn;
  const level = architecture(c).frame(p.x, 0, p.z, a);
  // Reject any footprint clipped by another hairpin or an earlier property.
  const safe = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
    [0, 0],
  ].every(([sx, sz]) => {
    const q = level.map([(sx * w) / 2, 0, (sz * depth) / 2]),
      near = c.route.project(q.x, q.z);
    return near.offset > near.width / 2 + 1.55 && c.free(q.x, q.z, 0.15);
  });
  if (!safe) return;
  // Measure here, rather than at the ridge beam. In the last village the
  // difference between natural grade at the gate and ridge exceeds 2 m.
  const plot = level.reserve(0, 0, w / 2 + .32, depth / 2 + .32, true);
  plot.cottage = true;
  const front = depth / 2 + .74;
  plot.padHeight = (level.ground(-w * .31, front) + level.ground(w * .31, front)
    + level.ground(0, front) + level.ground(0, depth / 2 + 3.7)) / 4;
  const heightAt = (x, z) => {
    const q = c.route.project(x, z);
    return cottageGrade(plot, x, z, q.offset - q.width * .5, c.route.heightAtProjection(x, z, q));
  };
  const f = architecture(c).frame(p.x, plot.padHeight + .18, p.z, a, 680, heightAt);
  cottage(c, f, w, depth, h, variant, plot);
  yield;
  const home = household(address);
  const gate = garden(c, f, w, depth, variant, home);
  doorstep(c, f.at(0, 0, depth / 2, 0, 175), w, h, home, heightAt);
  yield* plantBorderSteps(c, f, w, depth, variant);
  const door = f.map([0, 0, depth / 2 + 0.75]);
  const lane = driveway(c, d, offset, [door.x, door.z], gate);
  if (!lane) return;
  const [mouth] = lane, rise = plot.padHeight - mouth.y;
  const run = Math.hypot(gate.x - mouth.x, gate.z - mouth.z);
  if (run < 5.5) return;
  const landing = { ...gate, y: plot.padHeight };
  if (rise > .29 * run && !home.car)
    stairLane(c, mouth, landing, { start: 2.06, inset: .39, width: 1.43, timber: Boolean(home.churn) });
  else if (Math.abs(rise) > .8)
    gradeLane(c, mouth, landing, 1.38);
}
