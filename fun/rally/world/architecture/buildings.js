// Traditional Bohemian timber courses, limewashed farmhouses and the late Neo-Gothic château.
import { finishSteps } from '../construction.js';
import { architecture } from './masonry.js';
import { bicycle } from './bicycle.js';
import { footpath } from './driveways.js';
import { resident } from './neighbours.js';
import { boardedGable, gallery, rakingTrim } from './carpentry.js';

const oak = 0x7f6650,
  iron = 0x474a43,
  zinc = 0x777e78;
const range = { close: 92, street: 205, palace: 1100 };
const colors = [0xf4e7c9, 0xe8d2ab, 0xe7d4c3, 0xe9dfc8, 0xdbe1cf];
const woodwork = [0x4e6659, 0x536f72, 0x6c4f43, 0x7a6954, 0x676c51];
function roof(f, w, d, h, rise, opts = {}) {
  const eave = opts.eave ?? 0.47,
    half = d / 2 + eave,
    end = w / 2 + eave;
  const hip = Math.min(opts.hip ?? 0, end * 0.65),
    ridge = end - hip;
  const eaveY = h - (rise * eave) / (d / 2),
    apex = h + rise;
  const finish = opts.finish ?? 'tiles',
    tint = opts.tint ?? 0xffefe3;
  const slant = Math.hypot(half, apex - eaveY);
  const pitchU = finish === 'tiles' ? 1.45 : 2.2,
    pitchV = finish === 'tiles' ? 1.42 : 2.25;
  for (const side of [-1, 1]) {
    const v = side * half;
    f.surface(
      finish,
      tint,
      [
        [-end, eaveY, v],
        [end, eaveY, v],
        [ridge, apex, 0],
        [-ridge, apex, 0],
      ],
      [
        [0, 0],
        [(2 * end) / pitchU, 0],
        [(end + ridge) / pitchU, slant / pitchV],
        [(end - ridge) / pitchU, slant / pitchV],
      ],
    );
    f.box('boards', 0x95795a, 0, eaveY - 0.045, v, 2 * end, 0.14, 0.16);
    if (!hip) {
      // Close the eaves under the tiles. The outer edge of the roof sits
      // beyond the end wall, so the rake exposes a real soffit from the lane.
      f.quad(
        'boards',
        0xb8a187,
        [-end, eaveY - 0.09, v],
        [end, eaveY - 0.09, v],
        [end, h - 0.09, (side * d) / 2],
        [-end, h - 0.09, (side * d) / 2],
        w / 2,
        0.27,
      );
      for (const sign of [-1, 1]) {
        const edge = sign * end,
          wall = (sign * w) / 2;
        f.quad(
          'boards',
          0xc1aa91,
          [wall, eaveY - 0.07, v],
          [edge, eaveY - 0.07, v],
          [edge, apex - 0.07, 0],
          [wall, apex - 0.07, 0],
          0.24,
          slant / 1.8,
        );
        f.quad(
          'boards',
          0xc2a687,
          [edge, eaveY - 0.115, v],
          [edge, apex - 0.115, 0],
          [edge, apex + 0.008, 0],
          [edge, eaveY + 0.008, v],
          slant / 1.8,
          0.09,
        );
      }
    }
    f.rod(
      'metal',
      zinc,
      [-end, eaveY - 0.09, v + side * 0.076],
      [end, eaveY - 0.09, v + side * 0.076],
      0.077,
      0.077,
      7,
      range.street,
    );
    if (hip > 0.01) {
      const sx = side * end,
        rx = side * ridge;
      f.surface(
        finish,
        tint,
        [
          [sx, eaveY, -half],
          [rx, apex, 0],
          [sx, eaveY, half],
        ],
        [
          [0, 0],
          [half / pitchU, Math.hypot(hip, apex - eaveY) / pitchV],
          [(2 * half) / pitchU, 0],
        ],
      );
      for (const k of [-1, 1])
        f.rod(finish, tint, [sx, eaveY + 0.055, k * half], [rx, apex + 0.055, 0], 0.105, 0.11, 7);
    }
  }
  f.rod(finish, tint, [-ridge, apex + 0.025, 0], [ridge, apex + 0.025, 0], 0.12, 0.12, 9);
  return { apex, eaveY };
}
function rainpipe(f, u, v, h, side) {
  const points = [
    [u, h, v + side * 0.49],
    [u, h - 0.22, v + side * 0.48],
    [u, h - 0.49, v + side * 0.13],
    [u, 0.38, v + side * 0.13],
    [u, 0.22, v + side * 0.28],
  ];
  for (let i = 1; i < points.length; i++)
    f.rod('metal', zinc, points[i - 1], points[i], 0.059, 0.059, 7, range.street);
  for (let y = 0.62; y < h - 0.7; y += 1.6)
    f.box('metal', iron, u, y, v + side * 0.12, 0.145, 0.038, 0.17, range.close);
}
function chimney(f, x, z, y, castle = false) {
  const width = castle ? 0.9 : 0.61,
    bottom = y - 0.38,
    top = y + (castle ? 2.05 : 1.56);
  f.box('stone', 0x999891, x, y - 0.18, z, width + 0.24, 0.21, width + 0.25);
  f.box('lime', castle ? 0xe4cf9d : 0xcfb5a0, x, (bottom + top) / 2, z, width, top - bottom, width * 0.82);
  for (const [dy, sz] of [
    [-0.24, 0.056],
    [-0.13, 0.13],
    [-0.03, 0.17],
  ])
    f.box('stone', 0xc0a397, x, top + dy, z, width + sz, 0.102, width * 0.82 + sz);
  for (const sx of [-1, 1])
    f.rod(
      'plain',
      0xac7251,
      [x + sx * width * 0.2, top + 0.02, z],
      [x + sx * width * 0.2, top + 0.28, z],
      0.126,
      0.105,
      10,
    );
}
function dormer(f, x, z, y, w, h, style) {
  const fr = f.at(x, y, z, 0);
  fr.box('boards', 0xa6937e, 0, 0.31, -0.38, w, h + 0.3, 0.89);
  fr.surface(
    'boards',
    0xa3927d,
    [
      [-w / 2, h * 0.68, 0.07],
      [w / 2, h * 0.68, 0.07],
      [0, h + 0.43, 0.07],
    ],
    [
      [0, 0],
      [1, 0],
      [0.5, 1],
    ],
  );
  fr.box('plain', 0xdacdb8, 0, h * 0.35, 0.09, w * 0.73, h * 0.65, 0.08);
  fr.box('glass', 0xc0c4bd, 0, h * 0.35, 0.13, w * 0.55, h * 0.54, 0.035);
  fr.box('plain', style, 0, h * 0.35, 0.16, 0.048, h * 0.54, 0.037, range.street);
  for (const side of [-1, 1]) {
    fr.quad(
      'slate',
      0xdedfd8,
      [side * (w * 0.56), h * 0.61, 0.24],
      [side * (w * 0.56), h * 0.61, -0.98],
      [0, h + 0.5, -0.98],
      [0, h + 0.5, 0.24],
      0.75,
      0.68,
    );
    fr.rod(
      'metal',
      0x827d6e,
      [side * w * 0.56, h * 0.61, 0.23],
      [0, h + 0.5, 0.23],
      0.039,
      0.039,
      6,
      range.street,
    );
  }
}
function gable(f, width, top, rise, style) {
  const w = width / 2,
    boarding = style.log || style.variant % 6 === 4,
    tone = boarding ? 0xa58f77 : style.wall;
  f.surface(
    boarding ? 'boards' : 'lime',
    tone,
    [
      [-w, top, 0],
      [w, top, 0],
      [0, top + rise, 0],
    ],
    [
      [0, 0],
      [width / 2.4, 0],
      [w / 2.4, rise / 2.4],
    ],
  );
  if (boarding) {
    boardedGable(f, width, top, rise, style.variant);
    f.box('boards', oak, 0, top - 0.04, 0.073, width + 0.14, 0.17, 0.19);
  } else {
    const trim = style.outer;
    f.box('lime', trim, 0, top - 0.07, 0.06, width + 0.15, 0.17, 0.18);
    f.box('lime', 0xd7c5a6, 0, top + 0.035, 0.088, width + 0.27, 0.07, 0.23);
    f.box('lime', trim, 0, top + 0.11, 0.125, width + 0.34, 0.085, 0.29);
    rakingTrim(f, w - 0.11, top + 0.1, rise - 0.16, 0.17, 0.063, 'lime', trim);
    for (const sign of [-1, 1]) f.box('lime', trim, sign * (w - 0.14), top - 0.33, 0.045, 0.285, 0.43, 0.12);
  }
  if (rise > 1.2) {
    const by = top + rise * 0.36;
    for (const x of boarding && style.variant % 2 ? [-0.62, 0.62] : [0]) {
      f.box(boarding ? 'paintedWood' : 'lime', style.trim, x, by, 0.105, 0.83, 0.94, 0.16);
      f.box('plain', 0x35382f, x, by, 0.184, 0.62, 0.72, 0.026);
      if (style.variant % 3 === 2) {
        for (let i = 0; i < 5; i++)
          f.box('paintedWood', style.shutter, x, by - 0.264 + i * 0.124, 0.22, 0.62, 0.066, 0.077);
      } else {
        f.box('glass', 0xbbccd0, x, by, 0.205, 0.565, 0.65, 0.021);
        f.box('paintedWood', style.trim, x, by, 0.235, 0.052, 0.68, 0.045);
        f.box('paintedWood', style.trim, x, by + 0.06, 0.237, 0.59, 0.054, 0.046);
      }
      f.box(boarding ? 'boards' : 'stone', 0xc5b69d, x, by - 0.47, 0.118, 0.98, 0.092, 0.26);
      if (!boarding) {
        f.box('lime', style.outer, x, by + 0.51, 0.083, 1.09, 0.12, 0.175);
        rakingTrim(f.at(x, by + 0.6, 0.014), 0.52, 0, 0.16, 0.095, 0.12, 'lime', style.outer);
      }
    }
  }
  for (const side of [-1, 1])
    f.rod(
      'boards',
      oak,
      [side * (w + 0.24), top - 0.15, 0.13],
      [0, top + rise + 0.085, 0.13],
      0.089,
      0.102,
      5,
    );
}

function surfaceWall(f, u0, u1, y0, y1, finish, tint, climate) {
  const sx = finish === 'logWall' ? 3.64 : finish === 'boards' ? 1.9 : 3.8;
  const sy = finish === 'logWall' ? 2.82 : finish === 'boards' ? 1.7 : 3.8;
  f.surface(
    finish,
    tint,
    [
      [u0, y0, 0],
      [u1, y0, 0],
      [u1, y1, 0],
      [u0, y1, 0],
    ],
    [
      [u0 / sx, y0 / sy],
      [u1 / sx, y0 / sy],
      [u1 / sx, y1 / sy],
      [u0 / sx, y1 / sy],
    ],
    undefined,
    climate && [climate(u0, y0), climate(u1, y0), climate(u1, y1), climate(u0, y1)],
  );
}
function window(f, x, b, w, h, style, variant) {
  const l = x - w / 2,
    r = x + w / 2,
    t = b + h,
    depth = style.log ? 0.115 : 0.175;
  const back = -depth,
    trim = style.trim;
  const reveal = style.log ? 0xbcaa8b : 0xc7c1aa;
  f.quad('lime', reveal, [l, b, 0], [l, b, back], [l, t, back], [l, t, 0]);
  f.quad('lime', reveal, [r, b, back], [r, b, 0], [r, t, 0], [r, t, back]);
  f.quad('lime', reveal, [l, t, 0], [r, t, 0], [r, t, back], [l, t, back]);
  f.quad('stone', 0xafa998, [l, b, back], [r, b, back], [r, b, 0], [l, b, 0]);
  const island = ((variant % 4) + 4) % 4;
  f.surface(
    style.palace ? 'glass' : 'panes',
    0xf2efe8,
    [
      [l, b, back - 0.011],
      [r, b, back - 0.011],
      [r, t, back - 0.011],
      [l, t, back - 0.011],
    ],
    [
      [(island + 0.003) / 4, 0.002],
      [(island + 0.997) / 4, 0.002],
      [(island + 0.997) / 4, 0.998],
      [(island + 0.003) / 4, 0.998],
    ],
  );
  for (const sx of [l, r]) f.box('plain', trim, sx, (b + t) / 2, back + 0.026, 0.091, h + 0.07, 0.076);
  for (const sy of [b, t]) f.box('plain', trim, x, sy, back + 0.027, w + 0.09, 0.088, 0.078);
  const bar = style.palace ? 0.064 : 0.049;
  f.box('plain', trim, x, (b + t) / 2, back + 0.038, bar, h, 0.071);
  f.box('plain', trim, x, b + h * 0.57, back + 0.041, w, bar, 0.077);
  if (h > 1.64) f.box('plain', trim, x, b + h * 0.3, back + 0.042, w, bar * 0.72, 0.07, range.street);
  f.box('stone', style.log ? 0xa8a38e : 0xd3c6ae, x, b - 0.065, 0.057, w + 0.29, 0.13, 0.33);
  if (style.log || style.palace) {
    for (const sx of [l - 0.04, r + 0.04])
      f.box('plain', style.outer, sx, (b + t) / 2, 0.035, 0.1, h + 0.14, 0.095);
    f.box('plain', style.outer, x, t + 0.054, 0.043, w + 0.3, 0.125, 0.13);
    if (style.palace) f.box('stone', 0xc4b394, x, t + 0.15, 0.104, w + 0.42, 0.092, 0.24);
  } else {
    for (const sx of [l - 0.053, r + 0.053])
      f.box('lime', style.outer, sx, (b + t) / 2, 0.018, 0.11, h + 0.13, 0.087);
    f.box('lime', style.outer, x, t + 0.062, 0.036, w + 0.25, 0.12, 0.11);
    if (style.variant % 2) f.box('stone', 0xdac7ab, x, t + 0.14, 0.075, w + 0.39, 0.072, 0.19);
  }
  if (!style.palace && variant % 3 === 0) {
    for (const sign of [-1, 1]) {
      const sw = w * 0.41,
        cx = x + sign * (w / 2 + sw / 2 + 0.092);
      f.box('paintedWood', style.shutter, cx, b + h * 0.51, 0.055, sw, h * 0.92, 0.075);
      for (const yy of [0.16, 0.78])
        f.box('plain', style.trim, cx, b + h * yy, 0.095, sw + 0.025, 0.041, 0.035, range.street);
    }
  }
}
function door(f, x, b, w, h, style, upper) {
  const t = b + h,
    l = x - w / 2,
    r = x + w / 2,
    tone = style.shutter;
  f.quad('lime', 0xb4ab92, [l, b, 0], [l, b, -0.19], [l, t, -0.19], [l, t, 0]);
  f.quad('lime', 0xb4ab92, [r, b, -0.19], [r, b, 0], [r, t, 0], [r, t, -0.19]);
  f.quad('lime', 0xb4ab92, [l, t, 0], [r, t, 0], [r, t, -0.19], [l, t, -0.19]);
  f.box('paintedWood', tone, x, b + h / 2, -0.21, w, h, 0.08);
  for (const sx of [l - 0.036, r + 0.036])
    f.box('stone', style.outer, sx, b + h / 2, 0.02, 0.15, h + 0.08, 0.19);
  f.box('stone', style.outer, x, t + 0.05, 0.022, w + 0.28, 0.18, 0.22);
  f.box('plain', 0x4d5550, x, b + h * 0.7, -0.14, w * 0.63, h * 0.36, 0.04);
  for (const sx of [-1, 1])
    f.box('boards', tone, x + sx * w * 0.185, b + h * 0.28, -0.14, w * 0.29, h * 0.33, 0.056, range.street);
  f.box('plain', style.trim, x, b + h * 0.7, -0.11, 0.041, h * 0.37, 0.045, range.street);
  f.box('metal', 0xaa9671, x + w * 0.32, b + 0.98, -0.102, 0.102, 0.035, 0.08, range.close);
  if (upper) return;
  const drop = Math.max(0.12, b - f.ground(x, 1.8)),
    count = Math.min(10, Math.max(2, Math.ceil(drop / 0.17)));
  const stepDepth = 0.31;
  for (let j = count - 1; j >= 0; j--) {
    const run = 0.16 + stepDepth * j,
      floor = f.ground(x, run);
    const top = Math.max(floor + 0.04, b - (drop * j) / count + 0.018);
    f.box(
      'stone',
      0xc6bfaf,
      x,
      (floor - 0.25 + top) / 2,
      run,
      w + 0.58 + j * 0.024,
      top - floor + 0.25,
      stepDepth + 0.045,
    );
  }
}
function wall(f, w, h, columns, floors, entry, style, seed) {
  const sill = style.palace ? 0.92 : 0.79,
    holes = [];
  for (let j = 0; j < floors; j++) {
    for (let i = 0; i < columns; i++) {
      const x = ((i + 0.5) * w) / columns - w / 2,
        isDoor = entry && i === Math.floor(columns / 2) && (j === 0 || style.gallery);
      const b = (j * h) / floors + (isDoor ? 0.12 : sill),
        width = isDoor ? 1.12 : style.palace ? 1.15 : 1.04;
      const height = isDoor ? 2.13 : style.palace ? 1.93 : 1.29;
      holes.push({ x, b, w: width, h: height, door: isDoor, upper: j > 0, variant: i + j * 2 + seed });
    }
  }
  const breaks = [...new Set([0, h, ...holes.flatMap((p) => [p.b, p.b + p.h])])].sort((a, b) => a - b);
  const finish = style.log ? 'logWall' : style.boards ? 'boards' : style.palace ? 'lime' : 'plasterWall';
  const tint = style.log ? 0xf1e9dc : style.wall;
  const groundL = f.ground(-w / 2, 0),
    groundR = f.ground(w / 2, 0);
  const climate =
    style.palace || style.boards
      ? undefined
      : (x, y) => {
          const t = x / w + 0.5;
          return [y - (groundL + (groundR - groundL) * t), h - y, t * columns, ((sill - y) * floors) / h];
        };
  for (let j = 1; j < breaks.length; j++) {
    const low = breaks[j - 1],
      high = breaks[j],
      mid = (low + high) / 2;
    const row = holes.filter((o) => o.b < mid && o.b + o.h > mid).sort((a, b) => a.x - b.x);
    let prev = -w / 2;
    for (const o of row) {
      surfaceWall(f, prev, o.x - o.w / 2, low, high, finish, tint, climate);
      prev = o.x + o.w / 2;
    }
    surfaceWall(f, prev, w / 2, low, high, finish, tint, climate);
  }
  for (const o of holes) {
    if (o.door) door(f, o.x, o.b, o.w, o.h, style, o.upper);
    else window(f, o.x, o.b, o.w, o.h, style, o.variant);
  }
}
function stepsFoundation(f, w, d) {
  const ground = [
    f.ground(-w / 2, -d / 2),
    f.ground(w / 2, -d / 2),
    f.ground(-w / 2, d / 2),
    f.ground(w / 2, d / 2),
  ];
  const low = Math.min(-0.5, ...ground) - 0.33;
  f.box('stone', 0xc2b8a4, 0, (low + 0.08) / 2, 0, w + 0.13, 0.08 - low, d + 0.13);
  f.box('stone', 0xafa598, 0, 0.063, 0, w + 0.18, 0.17, d + 0.18);
}
// An odd number of bays keeps the front door on the garden path.
export function frontBays(w) {
  return w >= 12 ? 5 : 3;
}

export function cottage(c, f, w, d, h, variant, footprint) {
  const log = variant % 3 !== 1,
    two = h > 5.35;
  const style = {
    log,
    variant,
    gallery: two && log && variant % 2 === 0,
    wall: colors[variant % colors.length],
    shutter: woodwork[variant % woodwork.length],
    trim: log ? 0xe9e1cb : 0xdfdaca,
    outer: log ? 0xb7bfab : 0xf1e5cc,
  };
  stepsFoundation(f, w, d);
  for (const side of [-1, 1]) {
    wall(
      f.at(0, 0, (side * d) / 2, side > 0 ? 0 : Math.PI),
      w,
      h,
      side === 1 ? frontBays(w) : Math.max(3, Math.round(w / 3.28)),
      two ? 2 : 1,
      side === 1,
      style,
      variant,
    );
    const end = f.at((side * w) / 2, 0, 0, (side * Math.PI) / 2);
    wall(end, d, h, 2, two ? 2 : 1, false, style, variant + 1);
    gable(end, d, h, d * (log ? 0.52 : 0.43), style);
    rainpipe(f, side * (w / 2 - 0.24), (side * d) / 2, h - 0.22, side);
  }
  const rise = d * (log ? 0.52 : 0.43),
    isSlate = variant % 5 === 2;
  roof(f, w, d, h, rise, { finish: isSlate ? 'slate' : 'tiles', tint: isSlate ? 0xb9c1c0 : 0xffecda });
  chimney(f, -w * 0.23, -d * 0.08, h + rise * 0.83);
  if (variant % 3 !== 2) dormer(f, w * 0.14, d * 0.22, h + rise * 0.46, 1.43, 1.18, style.trim);
  for (const sx of [-1, 1])
    for (const vz of [-1, 1]) {
      if (log) {
        for (let j = 0.24; j < h; j += 0.476) {
          f.box(
            'boards',
            0xaf9071,
            sx * (w / 2 + 0.025),
            j,
            vz * (d / 2 - 0.095),
            0.24,
            0.168,
            0.34,
            range.street,
          );
          f.box(
            'boards',
            0xa89073,
            sx * (w / 2 - 0.092),
            j + 0.217,
            vz * (d / 2 + 0.022),
            0.34,
            0.155,
            0.24,
            range.street,
          );
        }
      } else f.box('lime', 0xf3e6c8, sx * (w / 2 - 0.045), h / 2, vz * (d / 2 - 0.048), 0.29, h, 0.29);
    }
  // A covered working porch, with exposed brackets and seats on long façades.
  if (style.gallery) gallery(f, w, d, h, style.shutter);
  else if (variant % 3 === 0) {
    const z = d / 2,
      wing = w * 0.48;
    for (const x of [-wing * 0.44, wing * 0.44]) {
      f.box('boards', oak, x, 1.2, z + 1.34, 0.155, 2.41, 0.16);
      f.rod('boards', oak, [x, 1.9, z + 1.34], [x + Math.sign(-x) * 0.39, 2.35, z + 1.34], 0.062, 0.065, 5);
    }
    f.quad(
      'slate',
      0xcacdc4,
      [-wing / 2, 2.37, z + 1.55],
      [wing / 2, 2.37, z + 1.55],
      [wing / 2, 2.93, z - 0.2],
      [-wing / 2, 2.93, z - 0.2],
      wing / 2,
      1.12,
    );
    f.box('boards', oak, 0, 2.33, z + 1.4, wing + 0.13, 0.16, 0.13);
  }
  c.skylight.cover(footprint.x, footprint.z, footprint.sx, footprint.sz, f.map([0, h + 1.5, 0]).y);
  c.shade(f.origin.x, f.origin.z, Math.max(w, d) * 0.75, 0.76);
}

function palaceWing(f, w, d, h, variant) {
  const style = {
    palace: true,
    wall: variant % 2 ? 0xf3d59e : 0xf0ddba,
    shutter: 0x82908c,
    outer: 0xe9d2ab,
    trim: 0x524b40,
  };
  stepsFoundation(f, w, d);
  for (const sign of [-1, 1]) {
    wall(
      f.at(0, 0, (sign * d) / 2, sign > 0 ? 0 : Math.PI),
      w,
      h,
      Math.max(3, Math.round(w / 3.2)),
      2,
      sign === 1,
      style,
      0,
    );
    wall(
      f.at((sign * w) / 2, 0, 0, (sign * Math.PI) / 2),
      d,
      h,
      Math.max(2, Math.round(d / 3.4)),
      2,
      false,
      style,
      1,
    );
  }
  for (const [y, project, height] of [
    [0.48, 0.24, 0.28],
    [h * 0.5, 0.17, 0.16],
    [h - 0.32, 0.22, 0.22],
    [h - 0.06, 0.45, 0.2],
  ]) {
    f.box('lime', 0xead5af, 0, y, 0, w + project, height, d + project);
  }
  for (const sx of [-1, 1])
    for (const vz of [-1, 1]) {
      for (let y = 0.25; y < h - 0.45; y += 0.66) {
        const odd = Math.round(y / 0.66) % 2 === 1;
        f.box(
          'lime',
          0xe3cc9f,
          sx * (w / 2 - 0.1),
          y + 0.22,
          vz * (d / 2 - 0.1),
          odd ? 0.68 : 0.45,
          0.4,
          odd ? 0.45 : 0.68,
        );
      }
    }
  const rise = d * 0.43;
  roof(f, w, d, h, rise, { finish: variant === 2 ? 'slate' : 'tiles', hip: d * 0.42, eave: 0.38 });
  for (const x of [-w * 0.25, w * 0.24]) {
    chimney(f, x, -0.45, h + rise * 0.85, true);
    if (w > 12) dormer(f, x, d * 0.22, h + rise * 0.42, 1.7, 1.32, style.trim);
  }
  f.reserve(0, 0, w / 2, d / 2);
}
function circularTower(f, x, z, r, h, small = false) {
  const bands = [
    [0, r + 0.26],
    [0.51, r + 0.26],
    [0.58, r],
    [h - 0.89, r],
    [h - 0.77, r + 0.19],
    [h - 0.59, r + 0.19],
    [h - 0.52, r + 0.3],
    [h - 0.27, r + 0.3],
    [h - 0.18, r + 0.13],
    [h, r + 0.14],
  ];
  const n = small ? 14 : 24;
  for (let j = 1; j < bands.length; j++) {
    const [h0, r0] = bands[j - 1],
      [h1, r1] = bands[j];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n,
        b = (2 * Math.PI * (i + 1)) / n;
      f.quad(
        'lime',
        j === 3 ? 0xe3c695 : 0xe7d6ad,
        [x + r0 * Math.cos(a), h0, z + r0 * Math.sin(a)],
        [x + r0 * Math.cos(b), h0, z + r0 * Math.sin(b)],
        [x + r1 * Math.cos(b), h1, z + r1 * Math.sin(b)],
        [x + r1 * Math.cos(a), h1, z + r1 * Math.sin(a)],
        (r * 2 * Math.PI) / n / 3,
        (h1 - h0) / 3,
      );
    }
  }
  for (let i = 0; i < (small ? 4 : 7); i++) {
    const a = (2 * Math.PI * i) / (small ? 4 : 7),
      width = small ? 0.4 : 0.82;
    const win = f.at(x + Math.sin(a) * (r + 0.028), 0, z + Math.cos(a) * (r + 0.028), a);
    win.box('plain', 0xcebb9d, 0, h * 0.74, 0, width + 0.16, small ? 1.27 : 1.87, 0.13);
    win.box('glass', 0xc0c4bb, 0, h * 0.74, 0.082, width, small ? 1.02 : 1.59, 0.04);
    win.box('plain', 0x524b3e, 0, h * 0.75, 0.118, 0.055, small ? 0.94 : 1.53, 0.035);
  }
  const heights = [
    [h - 0.06, r * 1.17],
    [h + 0.2, r * 1.21],
    [h + 0.39, r * 1.12],
    [h + (small ? 2.1 : 3.65), r * 0.62],
    [h + (small ? 3.2 : 6.6), 0.08],
  ];
  for (let j = 1; j < heights.length; j++) {
    const [y0, r0] = heights[j - 1],
      [y1, r1] = heights[j];
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        b = ((i + 1) * 2 * Math.PI) / n;
      f.quad(
        'slate',
        0x8d9c93,
        [x + r0 * Math.cos(a), y0, z + r0 * Math.sin(a)],
        [x + r0 * Math.cos(b), y0, z + r0 * Math.sin(b)],
        [x + r1 * Math.cos(b), y1, z + r1 * Math.sin(b)],
        [x + r1 * Math.cos(a), y1, z + r1 * Math.sin(a)],
        r0 * 0.3,
        Math.hypot(y1 - y0, r1 - r0) / 2,
      );
    }
  }
  f.rod(
    'metal',
    0x635c42,
    [x, heights.at(-1)[0] - 0.1, z],
    [x, heights.at(-1)[0] + 1.27, z],
    0.041,
    0.018,
    8,
  );
}
function portal(f, w, h, depth) {
  // The voussoirs bound a real arch opening, with masonry returns on the inside.
  const outer = w / 2,
    inner = outer - 0.38,
    center = h - outer;
  for (let i = 0; i < 15; i++) {
    const a = (i * Math.PI) / 15,
      b = ((i + 1) * Math.PI) / 15;
    const point = (r, angle, z) => [Math.cos(angle) * r, center + Math.sin(angle) * r, z];
    const tint = i % 3 === 0 ? 0xc2b197 : 0xd9c6a3;
    f.quad(
      'stone',
      tint,
      point(inner, a, depth),
      point(outer, a, depth),
      point(outer, b, depth),
      point(inner, b, depth),
      0.6,
      0.32,
    );
    f.quad(
      'stone',
      tint,
      point(inner, a, -depth),
      point(inner, a, depth),
      point(inner, b, depth),
      point(inner, b, -depth),
      0.64,
      0.24,
    );
    f.quad(
      'stone',
      0xd6c29c,
      point(outer, a, depth),
      point(outer, a, -depth),
      point(outer, b, -depth),
      point(outer, b, depth),
      0.7,
      0.29,
    );
  }
  for (const sign of [-1, 1])
    f.box('stone', 0xd1bfa2, sign * (outer - 0.19), center / 2, 0, 0.38, center, 2 * depth);
}
function bridge(f) {
  const len = 13.9,
    deck = 3.5;
  f.box('stone', 0xbdaf99, 0, -0.39, len / 2, deck + 0.45, 0.82, len);
  f.box('paving', 0xd3c7ae, 0, 0.018, len / 2, deck, 0.105, len);
  for (const sx of [-1, 1]) {
    f.box('stone', 0xcbb897, (sx * deck) / 2, 0.57, len / 2, 0.35, 1.12, len);
    f.box('stone', 0xcbbda9, (sx * deck) / 2, 1.155, len / 2, 0.49, 0.15, len + 0.2);
    for (let z = 0; z <= len; z += len / 4) {
      f.box('stone', 0xcebea4, (sx * deck) / 2, 0.69, z, 0.67, 1.4, 0.79);
      f.box('stone', 0xdfcfb0, (sx * deck) / 2, 1.43, z, 0.82, 0.12, 0.94);
      f.rod('stone', 0xd4c6a9, [(sx * deck) / 2, 1.47, z], [(sx * deck) / 2, 1.89, z], 0.16, 0.09, 10);
    }
  }
  const arches = 2,
    span = len / arches;
  for (let i = 0; i < arches; i++) {
    const center = (i + 0.5) * span;
    for (const sx of [-1, 1]) {
      const af = f.at(sx * (deck / 2 - 0.15), -5.42, center, Math.PI / 2);
      portal(af, span - 0.22, 5.09, 0.34);
      const radius = (span - 0.22) / 2,
        spring = 5.09 - radius;
      for (let j = 0; j < 16; j++) {
        const a = (j * Math.PI) / 16,
          b = ((j + 1) * Math.PI) / 16;
        const x0 = Math.cos(a) * radius,
          x1 = Math.cos(b) * radius;
        const y0 = spring + Math.sin(a) * radius,
          y1 = spring + Math.sin(b) * radius;
        for (const sign of [-1, 1])
          af.quad(
            'stone',
            0xc9bea6,
            [x0, y0, sign * 0.32],
            [x1, y1, sign * 0.32],
            [x1, 5.18, sign * 0.32],
            [x0, 5.18, sign * 0.32],
            (x1 - x0) / 1.6,
            Math.max(0.12, 5.18 - (y0 + y1) / 2) / 1.6,
          );
      }
    }
  }
  for (let i = 0; i <= arches; i++) {
    const z = i * span,
      low = Math.min(-4.3, f.ground(0, z) - 0.45);
    f.box('stone', 0xb7aa93, 0, (low - 3.36) / 2, z, deck + 0.18, -3.36 - low, 0.99);
    f.box('stone', 0xccbea4, 0, -3.49, z, deck + 0.49, 0.38, 1.17);
  }
}
function causeway(c, f) {
  // The raised gate approach turns back along the bluff and descends to the
  // upper village. The sloping banks and retaining courses meet the ground.
  const path = [
    [6.9, 34.4, 0],
    [7.3, 40, -0.47],
    [7.8, 47, -1.76],
    [9.5, 55, -3.46],
    [12.6, 62, -4.97],
    [16.3, 70, -6.66],
    [21.1, 79, -8.32],
    [27.4, 88, -10.15],
    [34.3, 98, -12.28],
    [43.8, 109, -14.31],
    [51.5, 117, -15.96],
    [59.2, 122, -16.99],
    [63.1, 124, null],
  ];
  const rows = [];
  for (let k = 0; k < path.length; k++) {
    const [x, z, requested] = path[k],
      prev = path[Math.max(0, k - 1)],
      next = path[Math.min(path.length - 1, k + 1)];
    const dx = next[0] - prev[0],
      dz = next[1] - prev[1],
      len = Math.hypot(dx, dz),
      nx = dz / len,
      nz = -dx / len;
    const ground = f.ground(x, z),
      y = Math.max(ground + 0.06, requested ?? ground + 0.075),
      points = [];
    const fill = Math.max(0.3, y - ground),
      neck = Math.min(1, 0.22 + 0.24 * k);
    const terrace = 3.55 + Math.min(fill, 18) * 0.28 * neck;
    const spread = terrace + 1.6 + Math.min(14, fill * 0.72) * neck;
    const section = [
      [2.13, y],
      [2.49, y - 0.2],
      [2.69, y - fill * 0.36],
      [terrace, y - fill * 0.38],
      [terrace + 0.49, y - fill * 0.68],
      [spread * 0.49 + (terrace + 0.49) * 0.51, y - fill * 0.75],
      [spread, null],
    ];
    const cross = [...section.map(([off, yy]) => [-off, yy]).reverse(), ...section];
    for (const [off, height] of cross) {
      const naturalSpan = Math.abs(off) > terrace + 1 ? 1 + 0.13 * Math.sin(k * 1.78 + off * 0.37) : 1;
      const xx = x + nx * off * naturalSpan,
        zz = z + nz * off * naturalSpan;
      const p = f.map([xx, 0, zz]),
        road = c.route.project(p.x, p.z);
      const toe = f.ground(xx, zz);
      let yy = height === null ? toe - 0.18 : Math.max(toe + 0.075, height);
      if (road.offset < road.width * 0.5 + 0.45) yy = toe - 0.18;
      points.push([xx, yy, zz]);
    }
    rows.push(points);
    if (k === 0 || k === 2 || k === 4 || k === 7) {
      const side = k === 7 ? -1 : 1;
      const toe = f.map([x + side * nx * (spread + 1.5), 0, z + side * nz * (spread + 1.5)]);
      const near = c.route.project(toe.x, toe.z);
      if (near.offset > near.width / 2 + 7.5)
        (c.gardenPlants ??= []).push({ ...toe, kind: k % 4 ? 'hazel' : 'beech', h: k % 4 ? 5.2 : 8.5 });
    }
    if (k % 3 === 0 && k < path.length - 2) {
      for (const side of [-1, 1]) {
        const u = x + side * nx * 2.45,
          v = z + side * nz * 2.45;
        f.box('stone', 0xcec6b0, u, y + 0.28, v, 0.38, 0.63, 0.45);
      }
    }
  }
  for (let k = 0; k < rows.length - 1; k++)
    for (let j = 0; j < rows[k].length - 1; j++) {
      const a = rows[k][j],
        b = rows[k][j + 1],
        d = rows[k + 1][j + 1],
        e = rows[k + 1][j];
      const band = Math.abs(j - 6);
      const mat = band === 0 ? 'paving' : band === 1 || band === 2 || band === 4 ? 'stone' : 'bank';
      const color =
        mat === 'bank'
          ? [0xfffbdc, 0xfbead8, 0xf8f4db, 0xebecd4][(j + 2 * k) % 4]
          : mat === 'paving'
            ? 0xccc0a5
            : 0xb8ad99;
      const crossSpan = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const wallLength = Math.hypot(e[0] - a[0], e[2] - a[2]);
      if (mat === 'stone') {
        f.surface(
          'stone',
          color,
          [a, b, d, e],
          [
            [0, crossSpan / 1.8],
            [0, 0],
            [wallLength / 1.8, 0],
            [wallLength / 1.8, crossSpan / 1.8],
          ],
        );
        if (k < 9 && (band === 2 || band === 4)) {
          const crest = j < 6 ? b : a,
            nextCrest = j < 6 ? d : e;
          const segments = Math.max(1, Math.round(wallLength / 2.1));
          for (let step = 0; step < segments; step++) {
            const u = (step + 0.5) / segments;
            const cp = crest.map((q, n) => q + (nextCrest[n] - q) * u);
            const turn = Math.atan2(nextCrest[0] - crest[0], nextCrest[2] - crest[2]);
            f.at(cp[0], cp[1] + 0.04, cp[2], turn).box(
              'stone',
              0xd0c1a0,
              0,
              0,
              0,
              0.39,
              0.19,
              wallLength / segments + 0.03,
            );
          }
        }
      } else f.quad(mat, color, a, b, d, e, crossSpan / 2.8, wallLength / 2.7);
      if (mat !== 'bank') continue;
      // Root the estate scrub in the actual banks, above the ground grid
      // under the causeway. Keep both the carriageway and the race lane clear.
      const count = Math.max(1, Math.round(Math.hypot(a[0] - b[0], a[2] - b[2]) * 0.28));
      for (let i = 0; i < count; i++) {
        const rand = (n) => {
          const v = Math.sin((k * 23 + j * 19 + i * 15 + n * 11) * 85.61) * 2851.58;
          return v - Math.floor(v);
        };
        const u = 0.05 + rand(1) * 0.9,
          v = 0.1 + rand(2) * 0.8;
        const point = a.map((value, axis) => value + (b[axis] - value) * u + (d[axis] - b[axis]) * v);
        if (u < v)
          for (let axis = 0; axis < 3; axis++)
            point[axis] = a[axis] * (1 - v) + e[axis] * (v - u) + d[axis] * u;
        const p = f.map(point),
          near = c.route.project(p.x, p.z);
        if (near.offset > near.width * 0.5 + 2.6) c.cragThicket.push({ ...p, h: 0.88 + rand(3) * 2.28 });
      }
    }
}
function ivy(f, x, y, z, w, h, turn = 0, flip = false) {
  const vine = f.at(x, y, z, turn);
  vine.surface(
    'ivy',
    0xf0efcd,
    [
      [-w / 2, 0, 0.035],
      [w / 2, 0, 0.035],
      [w / 2, h, 0.035],
      [-w / 2, h, 0.035],
    ],
    [
      [flip ? 1 : 0, 0],
      [flip ? 0 : 1, 0],
      [flip ? 0 : 1, 1],
      [flip ? 1 : 0, 1],
    ],
  );
}
export function chateau(c, p, forward, platform) {
  return finishSteps(chateauSteps(c, p, forward, platform));
}

export function* chateauSteps(c, p, forward, platform) {
  const f = architecture(c).frame(p.x, platform, p.z, -forward, range.palace);
  // Long habitation wings around two sides of the court, an enclosed
  // gate wing, and a narrow bridge from the forecourt onto the spur.
  f.box('stone', 0xd0bda0, 0, -2.23, 0, 32, 4.48, 44);
  for (const side of [-1, 1]) {
    f.box('stone', 0xc5bba4, side * 15.7, -4.7, 0, 1.42, 5.8, 42.7);
    for (let z = -18; z <= 19; z += 6.1) f.box('stone', 0xf0d5ab, side * 15.93, -2.58, z, 1.43, 5.17, 0.88);
    for (const [z, w, h] of [
      [-15.6, 4.5, 5.7],
      [-9.0, 6.0, 4.5],
      [4.3, 5.8, 5.9],
      [14.6, 5.2, 5.2],
    ])
      ivy(f, side * 16.42, -5.1, z, w, h, (side * Math.PI) / 2, z < 0);
  }
  for (const [x, w, h] of [
    [-12, 4.1, 4.4],
    [-4.4, 6.4, 4],
    [7.3, 4.8, 3.5],
  ])
    ivy(f, x, -4.43, -22.04, w, h, Math.PI, x > 0);
  f.box('paving', 0xe5dbc1, 0, 0.02, 0, 31.8, 0.1, 43.8);
  yield;
  palaceWing(f.at(-8, 0, -0.5, Math.PI / 2), 38.0, 10.3, 10.1, 1);
  yield;
  palaceWing(f.at(1.6, 0, -15.3), 25.5, 9.6, 8.65, 0);
  yield;
  palaceWing(f.at(-2.31, 0, 15.2), 13.1, 8.3, 8.12, 2);
  ivy(f, 14.39, 0.035, -12.4, 3.0, 5.3, Math.PI / 2);
  ivy(f, 1.3, 0.035, -20.14, 3.8, 3.9, Math.PI, true);
  ivy(f, -8.78, 0.035, 19.38, 1.8, 4.4, 0, true);
  yield;
  circularTower(f, -12.4, -17.8, 2.95, 14.15);
  yield;
  circularTower(f, 13.1, -17.0, 1.75, 10.4, true);
  const gate = f.at(6.9, 0, 19.5);
  for (const sx of [-1, 1]) gate.box('lime', 0xe6d1a9, sx * 1.93, 2.93, 0, 0.87, 5.9, 3.3);
  gate.box('lime', 0xe6d1a9, 0, 5.25, 0, 4.55, 1.38, 3.3);
  portal(gate.at(0, 0, 1.45), 3.4, 4.7, 0.25);
  roof(gate, 4.85, 3.8, 5.92, 2.35, { hip: 0, finish: 'slate', eave: 0.23 });
  for (const zz of [-6.7, 10.2]) {
    const length = zz < 0 ? 15.4 : 6.45;
    f.box('stone', 0xcfbc9c, 15, 0.62, zz, 0.52, 1.25, length);
    f.box('stone', 0xe7d5b4, 15, 1.28, zz, 0.72, 0.19, length);
    for (let z = zz - length / 2; z < zz + length / 2; z += 2.4)
      f.box('stone', 0xe4cda5, 15, 1.32, z, 0.67, 0.66, 0.66);
  }
  // A narrower observation tower rises above the main roofs, with a
  // steep pyramidal cap and four stone corner pinnacles.
  const watch = f.at(-4.2, 0, 1.72);
  watch.box('lime', 0xdfc799, 0, 8.26, 0, 5.6, 16.52, 5.4);
  for (const a of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    const face = watch.at(Math.sin(a) * 2.76, 0, Math.cos(a) * 2.76, a);
    for (const x of [-0.74, 0.74]) {
      face.box('plain', 0xc9b696, x, 14.06, 0, 0.96, 2.12, 0.19);
      face.box('glass', 0xbbc3b9, x, 14.07, 0.115, 0.7, 1.83, 0.064);
    }
    face.box('stone', 0xe2cfaa, 0, 15.6, 0.04, 5.75, 0.26, 0.27);
  }
  const ry = 16.57,
    r = 3.22;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2,
      b = a + Math.PI / 2;
    watch.surface(
      'slate',
      0x8e9e92,
      [
        [Math.sin(a) * r * 1.43, ry, Math.cos(a) * r * 1.43],
        [Math.sin(b) * r * 1.43, ry, Math.cos(b) * r * 1.43],
        [0, ry + 7.5, 0],
      ],
      [
        [0, 0],
        [3.15, 0],
        [1.57, 4.2],
      ],
    );
    const sx = Math.sin(a) * 3.72,
      sz = Math.cos(a) * 3.72;
    watch.rod('stone', 0xcabda3, [sx, 15.62, sz], [sx, 17.3, sz], 0.26, 0.2, 6);
  }
  const approach = f.at(6.9, 0, 20.8);
  yield;
  bridge(approach);
  yield;
  causeway(c, f);
  f.reserve(0, 0, 16.8, 22.8);
  c.skylight.cover(p.x, p.z, 17, 22, platform + 11);
  c.shade(p.x, p.z, 30, 0.8);
}

export function church(c, d, offset) {
  const p = c.at(d, offset),
    f = architecture(c).frame(p.x, p.y + 0.35, p.z, p.angle + 0.32, range.palace);
  const w = 7.75,
    length = 16.2,
    h = 6.1;
  stepsFoundation(f, w, length);
  f.box('lime', 0xf0ead6, 0, h / 2, 0, w, h, length);
  f.box('stone', 0xd4c9b5, 0, 0.34, 0, w + 0.22, 0.45, length + 0.22);
  f.box('lime', 0xe4decc, 0, h - 0.16, 0, w + 0.37, 0.2, length + 0.38);
  for (const sign of [-1, 1]) {
    const side = f.at(sign * (w / 2 + 0.006), 0, 0, (sign * Math.PI) / 2);
    for (let j = 0; j < 4; j++) {
      const x = -6.1 + j * 4.05;
      side.box('stone', 0xc7beac, x, 3.21, 0.017, 1.55, 2.46, 0.135);
      side.box('glass', 0x899897, x, 3.21, 0.109, 1.18, 2.17, 0.045);
      side.box('plain', 0x697269, x, 3.22, 0.149, 0.052, 2.21, 0.032);
      side.box('plain', 0x697269, x, 3.4, 0.148, 1.18, 0.058, 0.031);
      const arc = side.at(x, 1.96, 0.115);
      portal(arc, 1.48, 3.1, 0.15);
      side.box('stone', 0xd6ccb9, x, 2.0, 0.075, 1.64, 0.13, 0.27);
      side.box('lime', 0xe9dfc8, x - 1.49, 3.1, -0.01, 0.34, 6.2, 0.24);
    }
  }
  const front = f.at(0, 0, length / 2 + 0.06);
  churchPorch(c, front.at(0, .145, .29, 0, 240), d);
  front.box('stone', 0xd3c7ae, 0, 3.04, 0, w - 0.18, 6.04, 0.22);
  front.box('boards', 0x715f4f, 0, 1.82, 0.121, 2.37, 3.36, 0.13);
  portal(front.at(0, 0, 0.26), 2.84, 4.3, 0.19);
  for (const x of [-0.59, 0.59])
    for (const y of [0.74, 1.79, 2.82]) front.box('boards', 0xa78d72, x, y, 0.225, 0.86, 0.7, 0.11);
  front.surface(
    'lime',
    0xf2e9d8,
    [
      [-w / 2, h, 0.06],
      [w / 2, h, 0.06],
      [0, h + 3.21, 0.06],
    ],
    [
      [0, 0],
      [2.4, 0],
      [1.2, 1],
    ],
  );
  front.rod('stone', 0xdacdb4, [0, h + 0.98, 0.035], [0, h + 0.98, 0.17], 0.68, 0.68, 18);
  front.rod('glass', 0x82958f, [0, h + 0.98, 0.173], [0, h + 0.98, 0.2], 0.5, 0.5, 18);
  front.box('metal', 0x6b7165, 0, h + 0.98, 0.213, 0.085, 1.0, 0.042);
  front.box('metal', 0x6b7165, 0, h + 0.98, 0.215, 1.0, 0.085, 0.044);
  // The slate nave roof runs perpendicular to its street-facing gable.
  roof(f.at(0, 0, 0, Math.PI / 2), length, w, h, 3.21, { finish: 'slate', eave: 0.31 });
  f.box('boards', 0x847d64, 0, 9.61, -2.84, 1.27, 1.92, 1.31);
  for (const side of [-1, 1]) {
    f.box('plain', 0x454d45, side * 0.65, 9.79, -2.84, 0.03, 1.05, 0.79);
    f.box('plain', 0x454d45, 0, 9.79, -2.84 + side * 0.66, 0.79, 1.05, 0.03);
  }
  const cap = f.at(0, 10.55, -2.84);
  cap.rod('metal', 0x888f7c, [0, 0, 0], [0, 0.57, 0], 1.02, 0.65, 8);
  cap.rod('metal', 0x7e8979, [0, 0.55, 0], [0, 2.13, 0], 0.65, 0.055, 8);
  cap.rod('metal', 0x645f4e, [0, 2.08, 0], [0, 2.95, 0], 0.035, 0.031, 8);
  cap.box('metal', 0x736951, 0, 2.68, 0, 0.44, 0.05, 0.051);
  f.reserve(0, 0, w / 2 + 0.7, length / 2 + 0.7, true);
  c.skylight.cover(p.x, p.z, w / 2, length / 2, p.y + 9);
  c.shade(p.x, p.z, 11, 0.81);
}

function churchPorch(c, entry, distance) {
  // The door is on the gable, nine metres before the nave centre. Join
  // the steps to a gate on the near side of the final village bend.
  const mouth = distance - 17.5, lip = c.route.sample(mouth).width / 2;
  const path = c.at(mouth, -7.36);
  footpath(c, [c.at(mouth, -lip), path, c.at(mouth + 2.92, -15.68),
    entry.map([0, 0, 3.92]), entry.map([0, 0, 2.04])], 2.48);
  const gate = architecture(c).frame(path.x, path.y, path.z, path.angle + Math.PI / 2, 230);
  for (const side of [-1, 1]) {
    const u = side * 1.76, y = gate.ground(u, 0);
    gate.box('stone', 0xafa38d, u, y + .44, 0, .66, 1.96, .65);
    gate.box('stone', 0xe7d8bd, u, y + 1.49, 0, .79, .16, .8);
    gate.reserve(u, 0, .35, .35, true);
    entry.rod('metal', iron, [side * 1.45, .91, .54], [side * 1.45, .12, 2.27], .032, .032, 6);
    for (const v of [.55, 1.43, 2.26]) {
      const top = .9 - .456 * (v - .55);
      entry.rod('metal', iron, [side * 1.45, top - .95, v], [side * 1.45, top, v], .028, .028, 6);
    }
  }
  entry.box('paving', 0xd2c3ad, 0, -.62, .28, 6.82, 1.24, .93);
  for (let i = 1; i <= 5; i++) {
    const h = -.162 * i;
    entry.box('stone', 0xdacdba, 0, h - .66, .56 + i * .325, 3.46, 1.32, .33);
  }
  entry.reserve(0, 1.16, 3.47, 1.27);
  bicycle(entry.at(2.42, 0, .37), { paint: 0x39716c, basket: true });
  resident(c, entry.at(-2.21, 0, .41, .41), 'stand', { shirt: 0x94494e });
  resident(c, entry.at(-1.09, 0, .48, -.82), 'stand', { shirt: 0x647d8e });
}
