import { farmDrive } from '../../architecture/driveways.js';
import { parkCar, resident, shopSign } from '../../architecture/neighbours.js';
import { fieldMargins } from '../../grass-surface.js';
import { models } from './models.js';

// The shade roofs are open picnic shelters. Leave the CCC rooms and their
// stonework alone and put the interpretation out by the approach instead.
export function* visitors(c, set) {
  // The cut behind each shelter also levels part of the forecourt. Use
  // the same shape for tyre and foot contacts without locking in the grass
  // margins before the rest of the scenery has registered its footprints.
  const cuts = c.reservations.filter(r => r.cutHeight !== undefined);
  const yards = fieldMargins({ reservations: cuts, fences: [], drives: [] });
  const heightAt = (x, z) => {
    const p = c.route.project(x, z);
    return yards.cutBank(x, z, p.offset - p.width / 2, c.route.heightAtProjection(x, z, p));
  };
  for (const { name, f, distance } of set.houses) {
    const { x, y, z } = f.map([0, 0, 0]);
    const spot = set.frame(x, y, z, f.angle, 210, heightAt);
    if (name === 'cabin') cabins(c, set, spot);
    if (name === 'shelter') {
      picnic(c, spot, distance);
      if (distance === 44) {
        turnout(c, spot, heightAt, -4.1, 9.05, -1.36, 49.8, 'pickup', 0xbb6232);
      } else if (distance === 2690) {
        const board = onSand(spot, -6.31, 4.31, 0.32);
        trailhead(c, board, false);
        resident(c, onSand(board, 1.03, 1.03, -2.54), 'stand', { shirt: 0x779692 });
        photographer(c, onSand(spot, 3.31, 4.26, 0.77), 0x8c4436);
      } else if (distance === 5420) {
        const board = onSand(spot, -4.71, 3.47, 0.52);
        trailhead(c, board, true);
        resident(c, onSand(board, -0.56, 1.06, 2.7), 'stand', { shirt: 0x26767b });
        resident(c, onSand(board, 0.33, 1.24, -2.73), 'stand', { shirt: 0xe6bb61 });
      } else if (distance === 5438) {
        turnout(c, spot, heightAt, 5.37, 4.99, 1.32, 5428.3, 'estate', 0x739697);
        photographer(c, onSand(spot, -3.72, 4.36, -1.86), 0x436880);
      }
    }
    yield;
  }
}

function onSand(f, x, z, angle = 0) {
  return f.at(x, f.ground(x, z) - 0.025, z, angle);
}

function turnout(c, f, heightAt, x, z, angle, d, model, colour) {
  const car = onSand(f, x, z, angle);
  // Sink each tyre a little way into the sand, especially at the lip
  // where the rendered triangles span a shallow dip in the survey.
  const rut = (x, z) => heightAt(x, z) - 0.027;
  if (!parkCar(c, car, { model, colour, heightAt: rut })) return;
  const rear = car.map([0, 0, -1.97]), lip = c.route.sample(d).width / 2;
  farmDrive(c, d + 4, lip + 4, [rear.x, rear.z], c.at(d + 0.32, lip + 3.56));
}

function cabins(c, set, f) {
  // The western threshold is over the falling shoulder of the knoll.
  for (let i = 1; i <= 5; i++) {
    const y = 0.02 - i * 0.163, z = 3.09 + i * 0.344;
    f.box('stone', i % 2 ? 0xd89569 : 0xe09b70, -5.76, y - 0.472, z, 1.48 + 0.047 * i, 0.945, 0.36);
  }
  const sign = onSand(f, -7.81, 8.23, -0.32);
  sign.reserve(0, 0, 1.23, 0.52);
  set.solid(sign, 0, 0, 1.03, 0.28);
  sign.box('rubble', 0xba6a46, 0, 0.144, 0, 2.12, 1.12, 0.579);
  sign.box('stone', 0xeeaf83, 0, 0.711, 0, 2.224, 0.127, 0.682);
  sign.box('metal', 0x4d3023, 0, 1.099, 0, 1.97, 0.722, 0.093);
  sign.box('metal', 0x9a744e, 0, 1.099, 0.049, 1.899, 0.656, 0.024);
  const label = { back: 0x463326, ink: 0xffe6b1, rule: false };
  shopSign(c, sign.at(0, 1.227, 0.068), 'THE CABINS', 1.84, 0.348, label);
  shopSign(c, sign.at(0, 0.933, 0.068), 'C.C.C.   1933', 1.84, 0.24, label);
  for (const u of [-0.851, 0.851]) for (const h of [0.87, 1.33])
    sign.rod('metal', 0xd2a864, [u, h, 0.062], [u, h, 0.082], 0.017, 0.015, 6);
  resident(c, sign.at(0.88, sign.ground(0.88, 0.93) + 0.077, 0.93, -2.41), 'stand', { shirt: 0x2d6875 });
  resident(c, onSand(f, 2.63, 3.62, -0.33), 'stand', { shirt: 0xf0d4ad });
  resident(c, onSand(f, -3.84, 4.16, 2.41), 'stand', { shirt: 0x93472d });
  photographer(c, onSand(f, 3.1, 8.82, -2.7), 0xbd6746);
}

function photographer(c, tripod, shirt) {
  tripod.model(models.longLens);
  resident(c, onSand(tripod, -0.104, -0.741, 0.21), 'stand', { shirt });
  const gear = onSand(tripod, 0.83, -0.472, 1.36);
  gear.model(models.dayPack, { pack: 0x637360 });
  c.drives.push({ a: tripod.origin, b: gear.origin, radius: 0.72 });
}

function trailhead(c, f, white) {
  f.model(models.trailPanel);
  f.reserve(0, 0, 1.42, 0.56);
  for (const x of [-1.183, 1.183]) {
    const p = f.map([x, 0, 0]);
    c.route.obstacles.push({ x: p.x, z: p.z, radius: 0.162 });
  }
  const blue = white ? 0x324d52 : 0x62351e;
  shopSign(c, f.at(0, 1.934, 0.134), white ? 'WHITE DOMES' : 'RAINBOW VISTA', 2.057, 0.319,
    { back: blue, ink: 0xfff0cc, style: 'sans', rule: false });
  shopSign(c, f.at(0.668, 0.976, 0.134), 'VALLEY OF FIRE', 0.681, 0.143,
    { back: blue, ink: 0xfff0cc, style: 'sans', rule: false });
  f.at(0.667, 1.414, 0.131).model(models.trailMarker, {}, 0.845);
  // A cut-paper panorama of the local formation, layered like the
  // sandstone. Leave the trail indication to the existing marked pier.
  const x = t => t * 1.318 - 1.031;
  const range = white ? [0x6a8e9a, 0xe6c6a5, 0xffeed3, 0xce916e, 0xae6342] :
    [0x74939a, 0xc07d53, 0xffc674, 0xc8622b, 0x8f4028];
  function ridge(t, i) {
    const dome = (at, span) => Math.sqrt(Math.max(0, 1 - ((t - at) / span) ** 2));
    const hills = white ? Math.max(dome(0.42, 0.27), 0.76 * dome(0.82, 0.18), 0.36 * dome(0.18, 0.22))
      : Math.max(dome(0.23, 0.3), 0.52 * dome(0.74, 0.36)) * (0.78 + 0.17 * Math.cos(46 * t));
    const wave = 0.101 * Math.sin(t * 4.17 + i * 0.24);
    return [1.745, 1.374 + 0.065 * Math.cos(t * 16), 1.182 + hills * 0.453, 1.147 + wave, 1.036 + wave][i];
  }
  for (let j = 0; j < 20; j++) {
    const left = j / 20, right = (j + 1) / 20;
    for (let i = 0; i < range.length; i++) {
      const z = 0.136 + i * 0.003;
      f.quad('plain', range[i], [x(left), 0.812, z], [x(right), 0.812, z],
        [x(right), ridge(right, i), z], [x(left), ridge(left, i), z], 1, 1, 135);
    }
  }
  f.rod('plain', 0xffde87, [white ? -0.887 : 0.064, 1.599, 0.136],
    [white ? -0.887 : 0.064, 1.599, 0.138], 0.092, 0.092, 12, 135);
}

function picnic(c, f, d) {
  const sit = (u, side, shirt) => resident(c, f.at(u, 0.032, side * 0.85, side > 0 ? Math.PI : 0), 'sit', { shirt });
  const chest = (x, z, turn, body) => f.at(x, 0.014, z, turn).model(models.iceChest, { body });
  const pack = (x, z, turn, pack) => f.at(x, 0.016, z, turn).model(models.dayPack, { pack });
  const table = f.at(0, 0.797, 0, 0, 145);
  if (d === 30) {
    sit(-0.41, -1, 0xeccdb1);
    sit(0.22, 1, 0xa05135);
    chest(1.62, -0.94, 0.11, 0x2c8a93);
    lunch(table, 0xb83f34);
    table.at(0.924, 0, 0.039).model(models.sunHat);
  } else if (d === 44) {
    sit(0.64, -1, 0xda9041);
    resident(c, f.at(-1.78, 0.011, -0.057, 1.29), 'stand', { shirt: 0x3f7855 });
    chest(-1.46, -1.225, -0.31, 0xc34727);
    f.at(-0.55, 0.485, 0.821, 0.14).model(models.dayPack, { pack: 0xab7844 });
    fieldMap(table.at(0.42, 0, 0, -0.19));
    flask(table.at(-0.36, 0, -0.184), 0xad3f2a);
  } else if (d === 2690) {
    sit(-0.48, -1, 0x60959e);
    pack(1.78, 0.652, -0.13, 0xc95b23);
    f.at(0.7, 0.485, 0.85).model(models.sunHat);
    fieldMap(table.at(-0.38, 0, 0, 0.095));
    flask(table.at(0.33, 0, 0.099), 0x536d78);
    flask(table.at(0.68, 0, -0.056), 0xcb7737);
  } else if (d === 5420) {
    sit(0.31, -1, 0xefe1c0);
    chest(-1.81, -0.698, 0.52, 0xb34533);
    pack(1.83, -0.37, 0.45, 0x36767e);
    lunch(table, 0x53867e);
  } else if (d === 5438) {
    resident(c, f.at(1.87, 0.012, -0.067, -1.45), 'stand', { shirt: 0xc6853c });
    pack(-1.77, -0.38, 0.34, 0x93714d);
    f.at(-1.634, 0.01, 0.19, 0.1).model(models.dayPack, { pack: 0x4e6378 });
    table.at(0.64, 0, 0.07).model(models.sunHat);
    flask(table.at(-0.32, 0, 0.14), 0x61929e);
    flask(table.at(-0.6, 0, 0), 0xce5d25);
  }
}

function flask(f, colour) {
  f.rod('metal', colour, [0, 0, 0], [0, 0.204, 0], 0.05, 0.054, 8);
  f.rod('metal', colour, [0, 0.204, 0], [0, 0.236, 0], 0.054, 0.032, 8);
  f.rod('metal', 0x373a38, [0, 0.236, 0], [0, 0.27, 0], 0.037, 0.037, 8);
}

function fieldMap(f) {
  // The crease casts a narrow shadow on every other panel.
  for (let i = 0; i < 6; i++) {
    const x = -0.414 + i * 0.138;
    const a = i % 2 ? 0.025 : 0, b = 0.025 - a;
    f.quad('plain', i % 2 ? 0xe2d6ae : 0xf0e3c3, [x, a, 0.244], [x + 0.138, b, 0.244],
      [x + 0.138, b, -0.244], [x, a, -0.244]);
    f.quad('plain', 0x517478, [x, a + 0.003, -0.183], [x + 0.138, b + 0.003, -0.183],
      [x + 0.138, b + 0.003, -0.244], [x, a + 0.003, -0.244]);
  }
}

function lunch(f, colour) {
  for (let i = 0; i < 9; i++) {
    const a = i * 0.154 - 0.693, b = a + 0.154;
    for (let j = 0; j < 7; j++) {
      const left = (j - 3.5) * 0.12;
      const tint = (i + j) % 2 ? 0xf2e5cf : colour;
      f.quad('cloth', tint, [a, 0, left], [a, 0, left + 0.12], [b, 0, left + 0.12], [b, 0, left]);
    }
    for (const side of [-1, 1])
      f.quad('cloth', i % 2 ? colour : 0xf2e5cf, [a, 0, side * 0.42], [b, 0, side * 0.42],
        [b, -0.164, side * 0.459], [a, -0.164, side * 0.459]);
  }
  for (const side of [-1, 1]) {
    const plate = f.at(side * 0.312, 0.003, side * 0.154);
    plate.rod('plain', 0xe8ddbe, [0, 0, 0], [0, 0.022, 0], 0.115, 0.154, 10);
    for (const i of [-1, 1]) plate.box('plain', 0xd09c54, 0, 0.056, i * 0.039, 0.162, 0.061, 0.071);
    flask(f.at(-0.05, 0.003, side * 0.25), side > 0 ? 0xb23920 : 0x445959);
  }
}
