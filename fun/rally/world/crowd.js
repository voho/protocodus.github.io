// People behind the tape at the start, the finish and the sharp corners. One
// low-polygon figure is posed, dressed and animated in the vertex shader, so a
// whole group is a single draw.
import * as THREE from 'three';
import { makePaceNotes } from '../run.js';
import { applyStageLighting, weather } from './daylight.js';
import { hash } from './geology/surface.js';

const BODY = 0, LEFT = 1, RIGHT = 2, HEAD = 3, CAMERA = 4, FLAG = 5, UMBRELLA = 6, WORN = 7;
const JACKET = 0, TROUSERS = 1, SKIN = 2, HAIR = 3, SHOE = 4, WHITE = 5, RED = 6, BLUE = 7, GREEN = 8, YELLOW = 9, ORANGE = 10;
// The flags people bring along, as coloured parts of the cloth. A part is given
// by its four corners, from 0 at the pole and the top to 1.
const bar = (tint, left, top, right, bottom) => [tint, [[left, top], [right, top], [right, bottom], [left, bottom]]];
const upright = (...tints) => tints.map((tint, i) => bar(tint, i / 3, 0, (i + 1) / 3, 1));
const starsAndStripes = [bar(BLUE, 0, 0, 0.42, 7 / 13), ...Array.from({ length: 13 }, (_, i) => bar(i % 2 ? WHITE : RED, i < 7 ? 0.42 : 0, i / 13, 1, (i + 1) / 13))];
// The gold star of Vietnam, and the red that fills the cloth around its ten corners.
const goldStar = Array.from({ length: 10 }, (_, i) => {
  const ray = (k) => [Math.sin((k * Math.PI) / 5) / 1.5, -Math.cos((k * Math.PI) / 5)];
  const tip = (k, r = k % 2 ? 0.12 : 0.31) => ray(k).map((v) => Math.round((0.5 + v * r) * 1e6) / 1e6), rim = (k) => tip(k, 0.5 / Math.max(...ray(k).map(Math.abs)));
  const [a, b] = [rim(i), rim(i + 1)], corner = [a, b].map(([x]) => x).find((x) => x === 0 || x === 1);
  // Where the edge turns between two rays, the red reaches into the corner.
  const bend = a[0] !== b[0] && a[1] !== b[1] ? [corner, [a, b].map(([, y]) => y).find((y) => y === 0 || y === 1)] : b;
  return [[YELLOW, [[0.5, 0.5], tip(i), tip(i + 1), [0.5, 0.5]]], [RED, [tip(i), a, bend, tip(i + 1)]], [RED, [tip(i + 1), bend, b, tip(i + 1)]]];
}).flat();
const flags = {
  bohemia: [
    [WHITE, [[0, 0], [1, 0], [1, 0.5], [0.42, 0.5]]],
    [RED, [[0.42, 0.5], [1, 0.5], [1, 1], [0, 1]]],
    [BLUE, [[0, 0], [0.42, 0.5], [0, 1], [0, 0.5]]],
  ],
  iowa: starsAndStripes,
  nevada: starsAndStripes,
  furka: [
    bar(RED, 0, 0, 0.67, 0.19), bar(RED, 0, 0.19, 0.27, 0.4), bar(WHITE, 0.27, 0.19, 0.4, 0.4), bar(RED, 0.4, 0.19, 0.67, 0.4),
    bar(RED, 0, 0.4, 0.13, 0.6), bar(WHITE, 0.13, 0.4, 0.54, 0.6), bar(RED, 0.54, 0.4, 0.67, 0.6),
    bar(RED, 0, 0.6, 0.27, 0.81), bar(WHITE, 0.27, 0.6, 0.4, 0.81), bar(RED, 0.4, 0.6, 0.67, 0.81), bar(RED, 0, 0.81, 0.67, 1),
  ],
  alsace: upright(BLUE, WHITE, RED),
  provence: upright(BLUE, WHITE, RED),
  andalusia: [bar(RED, 0, 0, 1, 0.25), bar(YELLOW, 0, 0.25, 1, 0.75), bar(RED, 0, 0.75, 1, 1)],
  tuscany: upright(GREEN, WHITE, RED),
  ireland: upright(GREEN, WHITE, ORANGE),
  bretagne: upright(BLUE, WHITE, RED),
  vietnam: goldStar,
};
// The arms hang straight down in the model: where they turn, and the two bones.
const shoulder = [0.17, 1.405, -0.006], elbow = 1.142, wrist = 0.888;

// Reads a table of [at, ...values] rows as a smooth curve.
const profile = (rows) => (at) => {
  let i = 1;
  while (i < rows.length - 1 && rows[i][0] < at) i++;
  const [a, b] = [rows[i - 1], rows[i]], t = THREE.MathUtils.clamp((at - a[0]) / (b[0] - a[0]), 0, 1), f = t * t * (3 - 2 * t);
  return a.slice(1).map((value, k) => value + (b[k + 1] - value) * f);
};
// A head from the chin up: half the width, and how far the face and the back of it reach.
const skull = profile([[1.538, 0.018, 0.03, 0.0], [1.546, 0.034, 0.066, 0.012], [1.562, 0.044, 0.084, 0.034], [1.585, 0.055, 0.086, 0.056], [1.612, 0.0625, 0.087, 0.074], [1.645, 0.0685, 0.087, 0.09],
  [1.672, 0.071, 0.087, 0.098], [1.7, 0.0735, 0.0905, 0.102], [1.73, 0.0725, 0.085, 0.1], [1.757, 0.0625, 0.067, 0.086], [1.776, 0.044, 0.043, 0.06], [1.788, 0.012, 0.012, 0.016]]);
const bump = (at, middle, width) => Math.exp(-(((at - middle) / width) ** 2));
function onHead(az, y, add = 0) {
  const [w, front, back] = skull(y), c = Math.cos(az), s = Math.sin(az), x = Math.abs(s) * w;
  const square = (value, power) => Math.sign(value) * Math.abs(value) ** power;
  let z = square(c, 0.86) * ((c > 0 ? front : back) + add);
  if (c > 0) {
    const nose = THREE.MathUtils.smoothstep(1.683 - y, 0, 0.044) * THREE.MathUtils.smoothstep(y, 1.622, 1.634);
    z += 0.024 * nose * bump(x, 0, 0.0085 + 0.006 * nose) + 0.0045 * bump(y, 1.603, 0.011) * bump(x, 0, 0.024) + 0.004 * bump(y, 1.562, 0.012) * bump(x, 0, 0.02);
    z += 0.0035 * bump(y, 1.697, 0.008) * bump(x, 0.03, 0.022) - 0.0085 * bump(y, 1.673, 0.0115) * bump(x, 0.031, 0.0165) - 0.0025 * bump(y, 1.616, 0.006) * bump(x, 0, 0.03);
  }
  return [square(s, 0.92) * (w + add), y, z];
}

function figure(far, flag) {
  const positions = [], roles = [], indices = [];
  // `role` is the moving part, the colour and how far below the elbow a point
  // sits. Past 1 it runs along the fingers.
  function vertex(x, y, z, part, tint, bend = 0) {
    positions.push(x, y, z);
    roles.push(part, tint, bend);
    return positions.length / 3 - 1;
  }
  const fewer = (n, least) => (far ? Math.max(least, Math.round(n * 0.5)) : n);
  // Rings of [y, x, z, half-width, half-depth], from the bottom up. `square`
  // flattens the sides.
  function loft(rings, sides, part, tint, bend = () => 0, square = 1) {
    sides = fewer(sides, 3);
    if (far) rings = rings.filter((_, i) => i % 2 === 0 || i === rings.length - 1);
    const first = positions.length / 3, power = (value) => Math.sign(value) * Math.abs(value) ** square;
    for (const [y, x, z, rx, rz] of rings)
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) * 2 * Math.PI) / sides;
        vertex(x + power(Math.cos(a)) * rx, y, z + power(Math.sin(a)) * rz, part, tint, bend(y));
      }
    for (let r = 0; r < rings.length - 1; r++)
      for (let i = 0; i < sides; i++) {
        const a = first + r * sides + i, b = first + r * sides + ((i + 1) % sides);
        indices.push(a, a + sides, b, b, a + sides, b + sides);
      }
    for (const [ring, flip] of [[0, 0], [rings.length - 1, 1]]) {
      const centre = vertex(rings[ring][1], rings[ring][0], rings[ring][2], part, tint, bend(rings[ring][0]));
      for (let i = 0; i < sides; i++) {
        const a = first + ring * sides + i, b = first + ring * sides + ((i + 1) % sides);
        indices.push(...(flip ? [centre, b, a] : [centre, a, b]));
      }
    }
  }
  // A closed sleeve of `point(az, t)` around the vertical, from the top at t = 0.
  function shell(columns, rows, point, part, tint, bend = 0) {
    const first = positions.length / 3;
    for (let r = 0; r <= rows; r++)
      for (let i = 0; i < columns; i++) vertex(...point(((i + 0.5) / columns - 0.5) * 2 * Math.PI, r / rows), part, tint, bend);
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < columns; i++) {
        const a = first + r * columns + i, b = first + r * columns + ((i + 1) % columns);
        indices.push(a, a + columns, b, b, a + columns, b + columns);
      }
  }
  const { lerp, smoothstep } = THREE.MathUtils;

  for (const side of [-1, 1]) {
    // Straight trousers that break over the shoe.
    loft([[0.035, side * 0.098, -0.014, 0.053, 0.066], [0.06, side * 0.098, -0.012, 0.057, 0.068], [0.11, side * 0.098, -0.014, 0.054, 0.062], [0.2, side * 0.098, -0.021, 0.056, 0.063], [0.33, side * 0.097, -0.026, 0.063, 0.071],
      [0.42, side * 0.095, -0.012, 0.06, 0.067], [0.48, side * 0.094, 0.002, 0.0605, 0.066], [0.54, side * 0.093, 0.006, 0.066, 0.072], [0.66, side * 0.091, 0.004, 0.077, 0.087], [0.76, side * 0.087, -0.002, 0.083, 0.098], [0.82, side * 0.08, -0.005, 0.078, 0.098], [0.88, side * 0.07, -0.006, 0.066, 0.086]], 12, BODY, TROUSERS);
    loft([[0, side * 0.1, 0.042, 0.043, 0.13], [0.012, side * 0.1, 0.042, 0.048, 0.137], [0.03, side * 0.1, 0.041, 0.0475, 0.134], [0.05, side * 0.1, 0.034, 0.045, 0.12], [0.072, side * 0.099, 0.016, 0.042, 0.094], [0.1, side * 0.098, -0.008, 0.04, 0.062]], 14, BODY, SHOE, undefined, 0.85);
    const arm = side < 0 ? LEFT : RIGHT, [sx, sy] = shoulder, x = side * sx, below = (y) => 1 - smoothstep(y, elbow - 0.045, elbow + 0.045);
    loft([[0.885, x, 0.002, 0.03, 0.034], [0.888, x, 0.002, 0.037, 0.041], [0.91, x, 0.001, 0.0385, 0.043], [0.98, x, 0, 0.0435, 0.047], [1.06, x, -0.002, 0.049, 0.053], [1.105, x, -0.003, 0.05, 0.055], [elbow, x, -0.004, 0.051, 0.056], [1.18, x, -0.004, 0.052, 0.057],
      [1.26, x, -0.003, 0.055, 0.062], [1.34, x, -0.004, 0.058, 0.066], [1.375, x * 0.985, -0.005, 0.057, 0.066], [1.405, x * 0.94, -0.006, 0.051, 0.06], [1.427, x * 0.86, -0.007, 0.038, 0.046], [1.437, x * 0.76, -0.008, 0.014, 0.02]], 11, arm, JACKET, below);
    // The palm faces the thigh and the thumb points ahead.
    loft([[0.792, x, 0.004, 0.0105, 0.036], [0.805, x, 0.004, 0.0135, 0.041], [0.835, x, 0.004, 0.0155, 0.0405], [0.862, x, 0.002, 0.0165, 0.034], [0.885, x, 0, 0.0185, 0.0265], [0.92, x, 0, 0.021, 0.0265]], 9, arm, SKIN, below, 0.8);
    const fingers = far ? [[0.004, 0.036, 0.072]] : [[-0.0285, 0.0078, 0.058], [-0.0075, 0.0086, 0.074], [0.0135, 0.0088, 0.08], [0.034, 0.0086, 0.072]];
    for (const [z, r, long] of fingers)
      loft([1, 0.93, 0.66, 0.33, 0].map((t) => [0.8 - long * t, x, z + 0.004, (far ? 0.0095 : r) * (t === 1 ? 0.45 : 1 - 0.18 * t), r * (t === 1 ? 0.5 : 1 - 0.16 * t)]), 6, arm, SKIN, (y) => 1 + (0.8 - y) / 0.08);
    loft([[0.772, x - side * 0.006, 0.076, 0.005, 0.006], [0.782, x - side * 0.005, 0.071, 0.0085, 0.0105], [0.81, x - side * 0.003, 0.057, 0.0095, 0.0125], [0.845, x, 0.034, 0.0125, 0.017], [0.87, x, 0.02, 0.012, 0.015]], 6, arm, SKIN, below);
    // The rim of an ear stands off the head.
    loft([[1.632, side * 0.0715, -0.004, 0.004, 0.006], [1.642, side * 0.0745, -0.005, 0.0055, 0.011], [1.66, side * 0.078, -0.009, 0.0065, 0.0145], [1.678, side * 0.0795, -0.012, 0.0065, 0.0165], [1.69, side * 0.078, -0.012, 0.005, 0.012], [1.695, side * 0.076, -0.011, 0.002, 0.005]], 7, HEAD, SKIN);
  }
  loft([[0.785, 0, 0, 0.158, 0.126], [0.79, 0, 0, 0.182, 0.146], [0.815, 0, 0, 0.187, 0.15], [0.9, 0, 0.001, 0.181, 0.142], [1.0, 0, 0.005, 0.17, 0.131], [1.1, 0, 0.009, 0.17, 0.131], [1.2, 0, 0.011, 0.179, 0.137], [1.29, 0, 0.009, 0.188, 0.138], [1.35, 0, 0.003, 0.196, 0.128],
    [1.39, 0, -0.003, 0.196, 0.113], [1.42, 0, -0.007, 0.182, 0.098], [1.444, 0, -0.01, 0.152, 0.086], [1.468, 0, -0.012, 0.108, 0.076], [1.49, 0, -0.01, 0.075, 0.07], [1.52, 0, -0.005, 0.066, 0.068], [1.527, 0, -0.004, 0.063, 0.065], [1.522, 0, -0.004, 0.056, 0.058]], 20, BODY, JACKET, undefined, 0.88);
  loft([[1.46, 0, -0.012, 0.055, 0.056], [1.5, 0, -0.01, 0.05, 0.052], [1.54, 0, -0.004, 0.0485, 0.052], [1.58, 0, 0, 0.049, 0.055]], 10, HEAD, SKIN);
  shell(far ? 10 : 26, far ? 7 : 22, (az, t) => onHead(az, lerp(1.788, 1.538, t)), HEAD, SKIN);
  // Hair: down to the forehead, the temples and the nape, with a parting.
  const hairline = (az) => {
    const a = Math.abs(az);
    return lerp(lerp(1.742, 1.662, smoothstep(a, 0.75, 1.32)), 1.6, smoothstep(a, 1.55, 2.1)) + 0.025 * bump(a, 1.62, 0.16);
  };
  shell(far ? 10 : 24, far ? 5 : 10, (az, t) => {
    const y = lerp(1.7875, hairline(az), t ** 0.75), edge = 1 - smoothstep(t, 0.55, 1);
    const [x, , z] = onHead(az, y, 0.003 + 0.011 * edge);
    return [x, y + 0.013 * (1 - t) * edge, z];
  }, HEAD, HAIR);
  // The peak of a cap, long hair, a hood on the back, a rucksack and the
  // turned-up brim of a knitted hat. Most people wear one or two of them.
  const worn = (n) => () => n;
  loft([[1.722, 0, 0.098, 0.056, 0.05], [1.725, 0, 0.1, 0.064, 0.066], [1.733, 0, 0.094, 0.064, 0.062], [1.74, 0, 0.08, 0.055, 0.046]], 14, WORN, HAIR, worn(1));
  loft([[1.4, 0, -0.112, 0.05, 0.014], [1.43, 0, -0.106, 0.07, 0.026], [1.5, 0, -0.083, 0.08, 0.043], [1.57, 0, -0.042, 0.088, 0.066], [1.64, 0, -0.024, 0.0885, 0.082], [1.7, 0, -0.019, 0.087, 0.088], [1.75, 0, -0.018, 0.074, 0.082], [1.785, 0, -0.014, 0.04, 0.05]], 14, WORN, HAIR, worn(2));
  loft([[1.34, 0, -0.128, 0.05, 0.02], [1.375, 0, -0.142, 0.1, 0.036], [1.425, 0, -0.135, 0.122, 0.05], [1.47, 0, -0.108, 0.118, 0.06], [1.505, 0, -0.078, 0.095, 0.054], [1.52, 0, -0.06, 0.07, 0.04]], 14, WORN, JACKET, worn(3));
  loft([[0.98, 0, -0.2, 0.1, 0.05], [1.0, 0, -0.205, 0.13, 0.074], [1.08, 0, -0.214, 0.136, 0.088], [1.2, 0, -0.208, 0.138, 0.084], [1.34, 0, -0.192, 0.13, 0.072], [1.41, 0, -0.176, 0.105, 0.055], [1.435, 0, -0.165, 0.06, 0.03]], 14, WORN, TROUSERS, worn(4), 0.75);
  shell(far ? 9 : 22, far ? 2 : 4, (az, t) => {
    const y = 1.728 - 0.036 * smoothstep(Math.abs(az), 1, 2.4) + 0.046 * (0.5 - t), puff = Math.sin(Math.PI * lerp(0.08, 0.92, t));
    return onHead(az, y, 0.013 + 0.008 * puff);
  }, WORN, HAIR, 5);
  // A telephone held up on its side, and a camera with a lens.
  loft([[1.622, 0, 0.36, 0.077, 0.0045], [1.625, 0, 0.36, 0.08, 0.0048], [1.697, 0, 0.36, 0.08, 0.0048], [1.7, 0, 0.36, 0.077, 0.0045]], 8, CAMERA, SHOE, worn(1), 0.35);
  loft([[1.633, 0, 0.155, 0.066, 0.026], [1.638, 0, 0.155, 0.07, 0.03], [1.7, 0, 0.155, 0.07, 0.03], [1.71, 0, 0.155, 0.04, 0.026], [1.728, 0, 0.155, 0.022, 0.022]], 8, CAMERA, SHOE, worn(2), 0.5);
  const lens = (az, t) => {
    const r = [0.033, 0.036, 0.036, 0.038, 0.034, 0.001][Math.round(t * 5)], z = [0.18, 0.185, 0.23, 0.265, 0.268, 0.262][Math.round(t * 5)];
    return [Math.sin(az) * r, 1.668 + Math.cos(az) * r, z];
  };
  shell(far ? 6 : 12, 5, lens, CAMERA, SHOE, 2);
  // The flag and the umbrella stand in the raised right hand.
  loft([[1.72, 0.3, 0.12, 0.009, 0.009], [2.95, 0.3, 0.12, 0.007, 0.007]], 4, FLAG, WHITE);
  const cloth = (u, v) => [0.3 + u * 0.78, 2.93 - v * 0.52, 0.12];
  for (const [tint, corners] of flag) {
    const n = far ? 3 : 5, first = positions.length / 3;
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const s = i / n, t = j / n, mix = (k) =>
          (corners[0][k] * (1 - s) + corners[1][k] * s) * (1 - t) + (corners[3][k] * (1 - s) + corners[2][k] * s) * t;
        vertex(...cloth(mix(0), mix(1)), FLAG, tint, mix(0));
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = first + j * (n + 1) + i;
        indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
      }
  }
  loft([[1.12, 0.17, 0.2, 0.011, 0.011], [1.2, 0.165, 0.19, 0.009, 0.009], [2.12, 0.1, 0.1, 0.006, 0.006]], 5, UMBRELLA, SHOE);
  // Eight panels that sag between the ribs.
  shell(far ? 8 : 24, far ? 3 : 6, (az, t) => {
    const rib = 1 - 0.07 * Math.abs(Math.sin(az * 4)) * t, r = 0.56 * t * rib + 0.004;
    return [0.1 + Math.sin(az) * r, 2.115 - 0.27 * t ** 2.2 - 0.02 * (1 - rib) * 8 * t, 0.08 + Math.cos(az) * r];
  }, UMBRELLA, HAIR);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('role', new THREE.Float32BufferAttribute(roles, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// `look`: skin tone, what the car makes them do (0 watch, 1 clap, 2 arms up,
// 3 take a picture, 4 point, 5 wave, 6 sit, 7 watch from a window, 8 and
// 9 sit to either side of a café table), phase, and what is carried (1 a
// flag, 2 an umbrella when it rains) plus a quarter for a hat.
// `build`: girth, 1 for a woman, the size of the head, and the outfit (0 rain
// jacket, 1 quilted, 2 pullover, 3 open jacket, 4 short sleeves, 5 waistcoat,
// 6 marshal).
const deform = `
  attribute vec3 role, jacket, trousers, hair;
  attribute vec4 look, build;
  attribute float daylight;
  uniform float uTime, uRain;
  uniform vec4 uCar;
  varying vec3 vDress, vSpot;
  varying vec4 vWho, vBuild;
  varying float vShout;
  vec3 turnX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
  vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x); }
  vec3 turnZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
  // Where a hand is, where its elbow points, how far the forearm is turned and
  // the fingers are closed.
  struct Reach { vec3 hand, aim; float twist, curl; };
  Reach between(Reach a, Reach b, float t) { return Reach(mix(a.hand, b.hand, t), mix(a.aim, b.aim, t), mix(a.twist, b.twist, t), mix(a.curl, b.curl, t)); }
  Reach waiting(float habit, float side, float phase) {
    Reach loose = Reach(vec3(side * .232, .925, .05 + .03 * sin(uTime * .7 + phase * 9.)), vec3(side * .35, 0., -1.), -.35, .5);
    Reach pocket = Reach(vec3(side * .168, .965, .12), vec3(side * .8, 0., -1.), .2, .5);
    if (habit < .24) return pocket;
    if (habit < .44) return Reach(vec3(side * -.045, 1.17 + side * .022, .172 + side * .014), vec3(side * .8, -.62, .3), 1.35, .75);
    if (habit < .6 && side < 0.) return pocket;
    if (habit > .6 && habit < .72 && side > 0.) return Reach(vec3(.2, 1.02, .045), vec3(1., 0., -.7), 1.1, .5);
    if (habit > .72 && habit < .82) return Reach(vec3(side * .062, 1.12, .24), vec3(side * .7, -1., -.3), .35, .9);
    return loose;
  }
  // How much the moving car stirs this person. Some start early and stop late.
  float thrillOf(vec3 foot) {
    float eager = fract(look.z * 19.7);
    return smoothstep(60. + 35. * eager, 30. + 15. * eager, distance(uCar.xz, foot.xz)) * smoothstep(.04, .2, uCar.w);
  }
  Reach pumping(float side, float beat) { return Reach(vec3(side * .25, 1.7 + .19 * sin(beat * 1.4), .2 - .1 * sin(beat * 1.4)), vec3(side, -.5, .2), .3, 1.25); }
  // The ways to cheer: 0 claps, 1 claps overhead, 2 shakes both arms in the air,
  // 3 pumps a fist, 4 waves both arms.
  Reach cheer(float way, float side, float beat, Reach idle) {
    if (way < .5) return Reach(vec3(side * (.028 + .085 * abs(sin(beat * .9))), 1.23, .285), vec3(side, -.9, -.2), -.12, .08);
    if (way < 1.5) return Reach(vec3(side * (.03 + .13 * abs(sin(beat * .9))), 1.85, .13), vec3(side, -.2, .3), 0., .08);
    if (way < 2.5) return Reach(vec3(side * (.27 + .05 * sin(beat * 1.6 + side)), 1.84 + .05 * sin(beat * 1.6), .08), vec3(side, -.3, .4), .5, fract(look.z * 3.1) > .5 ? 1.25 : .1);
    if (way < 3.5) { if (side * (fract(look.z * 3.1) - .3) > 0.) return pumping(side, beat); return idle; }
    return Reach(vec3(side * (.33 + .17 * sin(beat * .9)), 1.8 - .06 * sin(beat * .9), .1), vec3(side, -.4, .2), .7, .1);
  }
  void pose(inout vec3 p, inout vec3 n) {
    vec3 foot = instanceMatrix[3].xyz;
    vec3 toCar = uCar.xyz - foot;
    float away = length(toCar.xz), beat = uTime * (7. + look.z) + look.z * 6.28;
    vec3 ahead = transpose(mat3(instanceMatrix)) * toCar;
    float thrill = thrillOf(foot);
    bool sheltering = look.w > 1.5 && uRain > .01, flying = look.w > .5 && look.w < 1.5;
    int part = int(role.x + .5);
    bool filming = look.y > 2.5 && look.y < 3.5;
    float kind = look.y, gaze = clamp(atan(ahead.x, ahead.z), -1.3, 1.3) * smoothstep(120., 60., away);
    // At a table, some carry on talking while others turn as the car
    // arrives. The hip remains anchored to the chair in both cases.
    bool atTable = kind >= 8., seated = kind == 6. || atTable, atWindow = kind == 7.;
    float inward = kind == 8. ? 1. : -1.;
    if (atTable) {
      float talking = inward * .38 + .096 * sin(uTime * 1.34 + look.z * 19.);
      gaze = mix(talking, gaze, thrill * (.19 + .81 * fract(look.z * 5.94)));
    } else if (seated || atWindow) gaze *= .36 + .64 * thrill;
    float habit = fract(look.z * 13.37), stance = fract(look.z * 5.3) < .5 ? -1. : 1., outfit = build.w;
    float lean = 0.;
    if (atWindow || seated)
      lean = (atWindow ? .19 : .021 + .13 * habit) + .019 * sin(uTime * .76 + look.z * 18.);
    float wide = mix(1., .9, build.y), girth = build.x;
    if (part == 1 || part == 2) {
      float side = part == 1 ? -1. : 1.;
      vec3 s0 = vec3(side * ${shoulder[0]}, ${shoulder[1]}, ${shoulder[2]}), joint = s0 * vec3(wide * mix(1., girth, .45), 1., 1.);
      Reach r = waiting(habit, side, look.z), go = r;
      if (atWindow || seated) {
        float reach = atWindow ? .31 : .236 + .064 * habit;
        r = Reach(vec3(side * .14, atWindow ? 1.17 : 1.005, reach), vec3(side * .55, -1., -.22), .45, .35);
        // The wrist rests on the table, just to the side of the glass.
        if (atTable && side == inward && habit < .77)
          r = Reach(vec3(side * .244, 1.135 + .40 * lean, .381), vec3(side, -.91, -.44), 1.08, .3);
        go = r;
        if (side == stance && habit < .28) go = Reach(vec3(.235 * side, 1.58, .295), vec3(side, -1., .07), .3, .15);
      }
      else if (kind > 3.5 && kind < 4.5) { if (side > 0.) go = Reach(joint + normalize(vec3(ahead.x, .03 * away, max(ahead.z, .35 * away))) * .5, vec3(.6, -1., 0.), .6, .55); }
      else if (filming) {
        go = Reach(vec3(side * .1, 1.545, .285), vec3(side * .75, -1., -.1), .3, .85);
        if (fract(look.z * 7.31) > .7) go = Reach(vec3(side * .1, 1.55, .15 + side * .05), vec3(side * .7, -1., 0.), .5, 1.);
      }
      else if (kind > .5) {
        // Everybody has two or three ways to cheer and changes between them.
        float turn = uTime * (.3 + .15 * look.z) + look.z * 40.;
        vec3 ways = kind > 4.5 ? vec3(4., 3., 1.) : kind > 1.5 ? vec3(2., 3., 1.) : vec3(0., 1., 0.);
        // With a flag or an umbrella in the right hand, the left one does the cheering.
        if (flying || sheltering) go = pumping(side, beat);
        else go = between(cheer(ways[int(mod(turn, 3.))], side, beat, r), cheer(ways[int(mod(turn + 1., 3.))], side, beat, r), smoothstep(.86, 1., fract(turn)));
      }
      r = between(r, go, thrill);
      if (flying && side > 0.) r = Reach(vec3(.3 + .03 * sin(beat * .5), 1.66, .115), vec3(1., -.8, 0.), 1.2, 1.35);
      if (sheltering && side > 0.) r = Reach(vec3(.185, 1.07, .165), vec3(.9, -.9, -.4), .1, 1.35);

      // Two bones between the shoulder and the hand.
      const float upper = ${(shoulder[1] - elbow).toFixed(3)}, fore = ${(elbow - wrist).toFixed(3)};
      vec3 reach = r.hand - joint;
      float far = clamp(length(reach), .12, (upper + fore) * .985);
      reach = normalize(reach);
      float along = (upper * upper - fore * fore + far * far) / (2. * far);
      vec3 out_ = normalize(r.aim - reach * dot(r.aim, reach));
      vec3 bend = joint + reach * along + out_ * sqrt(max(0., upper * upper - along * along));
      vec3 a = normalize(bend - joint), b = normalize(joint + reach * far - bend), hinge = -normalize(cross(a, b));
      mat3 first = mat3(hinge, -a, cross(hinge, -a)), second = mat3(hinge, -b, cross(hinge, -b));
      vec3 local = p - s0;
      // Bare arms are thinner than sleeves.
      if (outfit > 3.5 && outfit < 4.5 && role.y < .5) local.xz *= mix(1., .7, smoothstep(1.27, 1.2, p.y));
      local.xz *= role.y < .5 ? mix(1., girth, .6) * mix(1., .9, build.y) : mix(1., .88, build.y);
      vec3 hand = local + vec3(0., ${(shoulder[1] - elbow).toFixed(3)}, 0.), m = n;
      if (role.z > 1.) {
        // Fingers close towards the palm.
        float turn = side * r.curl * (role.z - 1.) * 1.5;
        vec3 knuckle = vec3(0., ${(0.8 - elbow).toFixed(3)}, 0.);
        hand = knuckle + turnZ(hand - knuckle, -turn);
        m = turnZ(m, -turn);
      }
      float roll = -side * r.twist * smoothstep(0., -.2, hand.y);
      hand = turnY(hand, roll);
      m = turnY(m, roll);
      float w = min(role.z, 1.);
      // The top of the sleeve takes the slope of the shoulder.
      n = mix(n, vec3(side * .5, .8, 0.), .75 * smoothstep(1.35, 1.42, p.y));
      p = mix(joint + first * local, bend + second * hand, w);
      n = normalize(mix(first * n, second * m, w));
    } else if (part == 0) {
      // Weight on one leg, the other a little ahead with a soft knee.
      float leg = sign(p.x), lower = smoothstep(.9, .78, p.y);
      if (role.y > .5) {
        if (atWindow) { p = vec3(0., 0., -.19); return; }
        if (seated) {
          // A knee in front of the hip, feet flat on the terrace.
          float thigh = smoothstep(.39, .55, p.y);
          vec3 high = turnX(p - vec3(0., .87, 0.), -1.40) + vec3(0., .536, 0.);
          p.z += .403 + (.05 * leg * stance - .033) * smoothstep(.46, 0., p.y);
          p = mix(p, high, thigh);
          n = turnX(n, -1.40 * thigh);
          return;
        }
        float easy = leg == stance ? 1. : 0., drop = clamp((.88 - p.y) / .88, 0., 1.), turn = leg * (.12 + .3 * fract(look.z * 9.7)) * drop;
        vec3 axis = vec3(leg * .098, 0., -.012);
        p.xz = (p.xz - axis.xz) * mix(1., girth, .55 * smoothstep(0., .8, p.y)) * mix(1., .93, build.y) + axis.xz;
        p = axis + turnY(p - axis, turn);
        n = turnY(n, turn);
        p.x += leg * drop * (.01 + .065 * fract(look.z * 3.7));
        p.z += easy * (.12 * drop + .045 * sin(3.14 * clamp(p.y / .88, 0., 1.))) - (1. - easy) * .03 * drop;
      } else {
        float waist = smoothstep(.18, 0., abs(p.y - 1.08)), chest = smoothstep(.1, 0., abs(p.y - 1.27)) * smoothstep(.02, .1, p.z) * smoothstep(.15, .06, abs(abs(p.x) - .075));
        p.x *= mix(1., wide, smoothstep(.95, 1.3, p.y) * smoothstep(1.52, 1.42, p.y));
        p.xz *= 1. + (girth - 1.) * smoothstep(1.5, 1.38, p.y) - build.y * .09 * waist + build.y * .03 * smoothstep(1., .85, p.y);
        p.z += (girth - 1.) * .24 * smoothstep(.22, 0., abs(p.y - 1.02)) * smoothstep(0., .1, p.z) + build.y * .022 * chest;
        if (outfit > 1.5 && outfit < 4.5) {
          // No collar.
          float neckline = outfit > 3.5 ? 1.458 : 1.47;
          if (outfit < 2.5 || outfit > 3.5) p.xz *= .965;
          p.y = min(p.y, mix(neckline, p.y, .3));
        }
      }
    } else if (part == 3 || part == 7) {
      if (part == 7) {
        float who = fract(look.z * 7.31);
        bool hat = fract(look.w) > .1, knitted = hat && who < .4;
        bool worn = role.z < 1.5 ? hat && !knitted : role.z < 2.5 ? build.y > .5 && who < .75 && !(sheltering && who < .2) : role.z < 3.5 ? outfit < .5 || outfit > 1.5 && outfit < 2.5 : role.z < 4.5 ? who > .84 && outfit < 5.5 : knitted;
        if (!worn) { p = vec3(0., 1.2, 0.); return; }
        if (role.z > 2.5 && role.z < 4.5) p.xz *= girth;
      } else if (role.y > 2.5) {
        // Under a hat the hair lies flat and the hat stands off it. Some have hardly any.
        float hat = step(.1, fract(look.w)), top = smoothstep(1.7, 1.74, p.y);
        p.xz *= 1. + hat * .05 * top;
        p.y += hat * .012 * top * step(fract(look.z * 7.31), .4);
        if (build.y < .5 && fract(look.z * 17.3) > .72 && hat < .5) p = vec3(0., 1.67, 0.) + (p - vec3(0., 1.67, 0.)) * .945;
      }
      if (part == 3 || role.z < 2.5 || role.z > 4.5) {
        // No two heads are alike.
        float jaw = smoothstep(1.66, 1.57, p.y), long_ = fract(look.z * 71.3) - .5;
        p.x *= 1. + .09 * (fract(look.z * 43.1) - .5) + jaw * (build.y > .5 ? -.07 : .13 * (fract(look.z * 29.7) - .35));
        p.y += long_ * .014 * smoothstep(1.7, 1.55, p.y) * smoothstep(1.5, 1.55, p.y);
        if (part == 3 && role.y > 1.5 && role.y < 2.5) p.z += max(0., p.z - .092) * 1.1 * (fract(look.z * 61.9) - .55);
        vec3 neck = vec3(0., 1.53, -.01);
        float size = build.z, nod = habit > .72 && habit < .82 ? .55 * (1. - thrill) : .06 * sin(look.z * 40.), tilt = .09 * sin(look.z * 23.), free = smoothstep(1.47, 1.56, p.y);
        p = neck + (p - neck) * mix(1., size, free);
        p = neck + turnY(turnZ(turnX(p - neck, nod * free), tilt * free), gaze * .7 * free);
        n = turnY(turnZ(turnX(n, nod * free), tilt * free), gaze * .7 * free);
      }
    } else if (part == 4) {
      bool camera = fract(look.z * 7.31) > .7, reading = habit > .72 && habit < .82;
      if (seated || atWindow || !filming && !reading || camera != role.z > 1.5) { p = vec3(0., 1., 0.); return; }
      // Held up to film, or low to read.
      vec3 low = vec3(0., 1.165, .325) + turnX(p.yxz - vec3(1.661, 0., .36), -.9);
      if (camera) { low = p - vec3(0., .42, -.02); }
      p = mix(low, p, filming ? thrill : 0.);
      // The telephone goes back into the pocket, or away when there is a car to cheer.
      if (!camera && (reading && !filming ? thrill > .2 : !reading && thrill < .15)) p = vec3(0., 1., 0.);
    } else if (part == 5) {
      if (!flying) { p = vec3(0., 1., 0.); return; }
      float wave = sin(role.z * 7. - uTime * 8. + look.z * 9.) * role.z * .11;
      p.z += wave;
      p.y += wave * .3 - role.z * role.z * .07;
      p.x += (.03 + mix(.1, .3, thrill) * (p.y - 1.7)) * sin(beat * .5);
    } else if (part == 6 && !sheltering) { p = vec3(0., 1., 0.); return; }

    // The trunk carries all above the hips: it leans to the standing leg, bends
    // towards the road and turns after the car.
    float carried = part == 0 ? smoothstep(.86, 1.25, p.y) * step(role.y, .5) : 1.;
    vec3 hip = vec3(0., .95, 0.);
    float side = -stance * .035, bow = .05 * sin(look.z * 31.) + .07 * thrill + (habit > .24 && habit < .44 ? -.03 : 0.);
    if (seated || atWindow) {
      if (seated) p.y += .14 * (fract(look.z * 27.1) - .5) * smoothstep(1.13, 1.49, p.y);
      p = hip + turnX(p - hip, lean * carried);
      n = turnX(n, lean * carried);
      if (atWindow) {
        p.y -= 1.074;
        p.z -= .169 * (1. - smoothstep(-.044, .43, p.y));
        // A thin wall can have an opening or a recessed front. Clip
        // jacket hems and loose sleeves to the top of the sill itself.
        p.y = max(.001, p.y);
      } else p.y -= .334;
      return;
    }
    p = hip + turnY(turnZ(turnX(p - hip, bow * carried), side * carried), gaze * .3 * carried);
    n = turnY(turnZ(turnX(n, bow * carried), side * carried), gaze * .3 * carried);
    p.x += stance * .03 * smoothstep(.1, .9, p.y);
    // Shift the weight, and jump for joy with a dip of the knees before each jump.
    p.x += .016 * sin(uTime * .9 + look.z * 20.) * p.y;
    float spring = thrill * step(1.5, kind) * (1. - step(2.5, kind)) * step(.3, fract(look.z * 11.3)) * sin(beat);
    p.y += .13 * max(0., spring) - .06 * max(0., -spring) * smoothstep(0., .8, p.y);
    p.z += .09 * max(0., -spring) * smoothstep(0., .45, p.y) * smoothstep(.95, .45, p.y);
    // Everyone stays put when the car goes by. Only one that comes through the
    // tape makes them step aside, so that it does not drive through them.
    float room = max(0., 2.2 - away);
    vec3 retreat = vec3(-toCar.xz / max(away, .3), 0.).xzy * room;
    p += transpose(mat3(instanceMatrix)) * retreat;
  }`;

// Faces, seams and prints are painted on by where a point sits on the body.
const dress = `
  vec3 at = vSpot;
  int part = int(vWho.x + .5), dye = int(vWho.y + .5), outfit = int(vBuild.w + .5);
  float who = fract(vWho.z * 7.31), other = fract(vWho.z * 17.3), lit = vBuild.z, cloth = 0., shine = 0.;
  bool woman = vBuild.y > .5, sleeve = part == 1 || part == 2;
  {
    float front = step(0., at.z), soft = clamp(length(fwidth(at)) * 1.2, .0012, .05);
    #define BAND(v, middle, half_) (1. - smoothstep(half_ - soft * .5, half_ + soft * .5, abs(v - (middle))))
    #define ABOVE(v, edge) smoothstep(edge - soft * .5, edge + soft * .5, v)
    vec3 skin = mix(vec3(.47, .285, .205), vec3(.20, .10, .062), vBuild.x);
    if (dye < 2 && part != 7) {
      // Cloth hangs in long folds and bunches at the elbows, the waist, the
      // knees and over the shoes.
      float turn = atan(at.x - (sleeve || dye == 1 ? sign(at.x) * (sleeve ? .17 : .095) : 0.), at.z);
      float drape = lump(vec3(turn * (sleeve || dye == 1 ? 1.1 : 2.3) + who * 30., at.y * 3.2 + turn * .7, who * 50.));
      float bunch = sleeve ? smoothstep(.13, .01, abs(at.y - 1.14)) + .7 * smoothstep(.1, 0., at.y - .9)
        : dye == 0 ? smoothstep(.2, .02, abs(at.y - 1.02)) * .8 + .5 * smoothstep(.12, 0., abs(at.x)) * smoothstep(.15, .02, abs(at.y - 1.38))
        : smoothstep(.12, .01, abs(at.y - .47)) + 1.1 * smoothstep(.22, .05, at.y) + .8 * smoothstep(.62, .78, at.y);
      float fold = lump(vec3(turn * 1.6 + who * 20., at.y * 21. + sin(turn * 2. + who * 40.) * 1.6, who * 9.));
      float crease = 1. - abs(2. * fold - 1.);
      float weight = outfit == 1 && dye == 0 ? .35 : 1.;
      cloth = weight * (.012 * drape + (sleeve ? .005 : .0085) * crease * bunch);
      diffuseColor.rgb *= 1. + weight * (.16 * (drape - .5) + .22 * (crease - .6) * bunch);
    }
    if (dye == 0 && part != 7) {
      float hem = BAND(at.y, .812, .004), zip = BAND(at.x, 0., .0045) * front * step(at.y, 1.53);
      float pocket = front * BAND(abs(at.x) - (at.y - 1.) * .32, .112, .004) * step(.925, at.y) * step(at.y, 1.055);
      if (outfit == 6) {
        // A bright waistcoat with reflective tape over a dark jacket.
        float vest = sleeve ? 0. : step(at.y, 1.47) * ABOVE(at.y, .83), tape = max(max(BAND(at.y, .98, .024), BAND(at.y, 1.12, .024)), BAND(abs(at.x), .105, .022) * step(1.12, at.y));
        diffuseColor.rgb = mix(vec3(.018, .022, .035) * lit, mix(diffuseColor.rgb, vec3(.6, .62, .6) * lit, tape), vest);
        diffuseColor.rgb *= 1. - .5 * zip;
      } else if (outfit == 1) {
        // Quilted in tubes, filled with down.
        float tube = abs(fract(at.y * (sleeve ? 15. : 13.)) - .5) * 2.;
        cloth += .011 * sqrt(max(0., 1. - pow(tube, 2.4)));
        diffuseColor.rgb *= 1. - .3 * smoothstep(.82, 1., tube) - .4 * zip;
        shine = .25;
      } else if (outfit == 2) {
        // A pullover: ribbed cuffs and hem, and a print or a pouch.
        float rib = max(step(at.y, sleeve ? .925 : .845), step(1.49, at.y));
        cloth += .0012 * rib * sin((atan(at.x, at.z) * 60.));
        float pouch = front * BAND(at.y, .95, .055) * BAND(at.x, 0., .1);
        if (!sleeve) cloth += .004 * pouch;
        if (other < .4 && !sleeve) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.38, .36, .33) * lit, front * BAND(at.y, 1.27, .035) * BAND(at.x, 0., .085) * step(.45, lump(vec3(at.x * 90., at.y * 34., who * 9.))));
        else if (other > .75) diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.36, .34, .31), vec3(.02, .025, .04), step(.88, other)) * lit, step(.5, fract(at.y * 11.)) * step(1.05, at.y));
      } else if (outfit == 3) {
        // The jacket hangs open over a shirt.
        float gap = front * BAND(at.x, .004, .035 + .03 * smoothstep(1.35, .85, at.y)) * (sleeve ? 0. : 1.);
        vec3 shirt = mix(vec3(.42, .41, .38), other < .5 ? vec3(.09, .02, .02) : vec3(.03, .05, .1), step(.35, other)) * lit;
        if (other > .35) shirt *= .55 + .45 * step(.5, fract(at.y * 17.)) + .3 * step(.5, fract(at.x * 19.));
        diffuseColor.rgb = mix(diffuseColor.rgb, shirt, gap);
        cloth -= .012 * gap;
        diffuseColor.rgb *= 1. - .35 * pocket;
      } else if (outfit == 4) {
        // Short sleeves, and a print on the chest.
        if (sleeve) {
          float bare = 1. - ABOVE(at.y, 1.235);
          diffuseColor.rgb = mix(diffuseColor.rgb * (1. - .3 * BAND(at.y, 1.247, .004)), skin * lit, bare);
          cloth *= 1. - bare;
        } else {
          float throat = smoothstep(1.455, 1.468, at.y + .28 * front * max(0., .1 - abs(at.x)) * step(0., at.z));
          diffuseColor.rgb = mix(diffuseColor.rgb, skin * lit, throat);
          if (other < .5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42) * lit, front * BAND(at.y, 1.29, .05) * BAND(at.x, 0., .07) * step(.5, lump(vec3(at.x * 60., at.y * 40., who * 9.))));
        }
      } else if (outfit == 5) {
        // A padded waistcoat over a jersey.
        if (sleeve) diffuseColor.rgb = mix(vec3(.05, .05, .055), vec3(.34, .33, .3), step(.5, other)) * lit;
        else cloth += .010 * sqrt(max(0., 1. - pow(abs(fract(at.y * 9.) - .5) * 2., 2.)));
      } else {
        if (who < .34) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .3 + .02 * lit, ABOVE(at.y, 1.3));
        else if (who < .5) diffuseColor.rgb = mix(diffuseColor.rgb, vDress.bgr * .7 + .04 * lit, BAND(at.y, 1.25, .02));
        shine = .12;
      }
      if (!sleeve && outfit != 4) {
        if (outfit < 2 || outfit == 5) {
          diffuseColor.rgb *= 1. - .55 * zip - .4 * pocket;
          cloth -= .005 * (zip + pocket);
          // A small badge on the left of the chest.
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55) * lit, .8 * front * BAND(at.x, .085, .018) * BAND(at.y, 1.315, .006));
        }
        cloth -= .004 * hem;
        diffuseColor.rgb *= 1. - .3 * hem;
      } else if (outfit != 4) {
        diffuseColor.rgb *= 1. - .35 * BAND(at.y, .925, .004);
      }
      // Straps of a rucksack.
      if (who > .84 && outfit < 6 && !sleeve) {
        float strap = BAND(abs(at.x), .118 - .1 * max(0., at.y - 1.3), .02) * step(1.06, at.y) * front;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.025) * lit, strap);
        cloth += .005 * strap;
      }
      // Little light gets under the arms and the chin.
      if (sleeve) diffuseColor.rgb *= 1. - .3 * smoothstep(-.02, -.06, (abs(at.x) - .17)) * step(1., at.y);
    } else if (dye == 1 && part != 7) {
      bool jeans = other < .55;
      float leg = abs(at.x) - .095, seam = BAND(at.z, -.01, .003) * step(0., leg);
      diffuseColor.rgb *= 1. - .3 * seam;
      if (jeans) {
        // Worn pale over the thighs and the knees, with whiskers at the hip.
        float worn = front * smoothstep(.3, .5, at.y) * smoothstep(.92, .6, at.y) * smoothstep(.07, .02, abs(leg));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.075, .115, .19) * lit, .55);
        diffuseColor.rgb *= .75 + .75 * worn + .12 * lump(at * vec3(260., 90., 260.));
      }
      // Dark under the jacket and between the legs.
      diffuseColor.rgb *= (1. - .45 * smoothstep(.72, .8, at.y)) * (1. - .4 * smoothstep(-.02, -.075, leg) * smoothstep(.3, .7, at.y));
    } else if (dye == 2 && part == 3) {
      float x = abs(at.x), ahead = smoothstep(.03, .06, at.z), y = at.y;
      vec3 base = diffuseColor.rgb;
      // Blood under the skin: cheeks, nose, ears.
      float flush_ = ahead * (smoothstep(.026, .006, length(vec2(x - .042, y - 1.642))) + .8 * smoothstep(.016, .005, length(vec2(x, y - 1.638)))) + .7 * smoothstep(.068, .078, x) * step(at.z, .02);
      diffuseColor.rgb = mix(base, base * vec3(1.04, .87, .84), clamp(flush_, 0., 1.));
      diffuseColor.rgb *= .94 + .1 * lump(at * 210.);
      // Shade in the sockets, beside the nose, under the lip and the jaw.
      float socket = 1. - smoothstep(.5, 1.6, length(vec2(x - .03, y - 1.676) / vec2(.018, .0115)));
      float shade = .3 * socket + .2 * smoothstep(.007, .002, abs(x - .0165 + (y - 1.63) * .3)) * smoothstep(1.625, 1.632, y) * smoothstep(1.665, 1.64, y)
        + .22 * BAND(y, 1.588, .004) * smoothstep(.022, .008, x) + .28 * (1. - smoothstep(.002, .0065, length(vec2(x - .0075, y - 1.627))));
      diffuseColor.rgb *= 1. - ahead * shade;
      diffuseColor.rgb *= 1. - .42 * smoothstep(1.556, 1.535, y);
      // Eyes: the white, the iris, the lids and lashes.
      vec2 lid = vec2(x - .0308, y - 1.6735);
      float open_ = .0044 * sqrt(max(0., 1. - pow(lid.x / .0142, 2.)));
      float white = ahead * (1. - smoothstep(-soft * .5, soft * .5, abs(lid.y) - open_)) * step(abs(lid.x), .0142);
      float iris = 1. - smoothstep(.0052 - soft * .4, .0052 + soft * .4, length(lid - vec2(0., .0004)));
      vec3 eye = mix(vec3(.5, .47, .44), mix(vec3(.06, .032, .015), vec3(.07, .12, .15), step(.6, other)), iris) * lit;
      eye *= .55 + .45 * smoothstep(open_, open_ - .0035, lid.y);
      eye = mix(eye, vec3(.004), 1. - smoothstep(.0022, .003 + soft * .3, length(lid - vec2(0., .0004))));
      diffuseColor.rgb = mix(diffuseColor.rgb, eye, white);
      float lash = ahead * BAND(lid.y, open_ + .0008, woman ? .0014 : .0009) * step(abs(lid.x), .0155);
      float brow = ahead * BAND(y, 1.6925 + .003 * sin((x - .014) * 95.), (woman ? .0018 : .0032) * smoothstep(.052, .03, x)) * step(.0115, x) * step(x, .05);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .02, .014), max(lash * .85, brow * (.55 + .3 * lump(at * 700.))));
      // Lips, parted by a dark line.
      float smile = 1.6035 + x * x * (3. + 7. * who), full_ = sqrt(max(0., 1. - pow(x / .0245, 2.)));
      float lips = ahead * (1. - smoothstep(-soft * .5, soft * .5, y > smile ? y - smile - .0048 * full_ : smile - y - .0062 * full_)) * step(x, .0245);
      diffuseColor.rgb = mix(diffuseColor.rgb, base * (woman ? vec3(.95, .42, .4) : vec3(.84, .58, .54)), lips * .8);
      diffuseColor.rgb *= 1. - .62 * ahead * BAND(y, smile, .0009) * step(x, .025);
      // A mouth wide open, with the upper teeth showing.
      float gape = ahead * smoothstep(.1, .3, vShout) * (1. - smoothstep(1. - soft * 40., 1. + soft * 40., length(vec2(x / .0175, (y - 1.5985) / (.004 + .0095 * vShout)))));
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.045, .008, .008), vec3(.5, .47, .42), ABOVE(y, 1.6045) * step(x, .0135)) * lit, gape);
      // Stubble or a beard.
      if (!woman) {
        float jaw = smoothstep(1.638 - .5 * max(0., .05 - x) * step(.024, x), 1.618, y) * smoothstep(-.005, .02, at.z);
        jaw = max(jaw, ahead * BAND(y, 1.6135, .005) * step(x, .03)) * (1. - lips);
        float growth = (1. - gape) * (who > .62 ? .82 : .22 * step(.25, other));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.045, .03, .02) * lit * (.6 + .8 * lump(at * 420.)), jaw * growth);
        cloth += .002 * jaw * step(.62, who) * lump(at * 300.);
      }
      // Glasses, some of them dark.
      if (other > .5 && other < .78) {
        vec2 lens = (vec2(x - .0325, y - 1.672)) / vec2(.0215, .0155);
        float r = length(pow(abs(lens), vec2(2.6))), pane = 1. - smoothstep(.85, .85 + soft * 40., r);
        float rim = (1. - smoothstep(.06, .12 + soft * 14., abs(pow(r, .4) - .97))) + BAND(y, 1.677, .0016) * step(x, .012);
        rim = max(rim * step(.045, at.z), BAND(y, 1.679, .0018) * step(at.z, .06) * step(0., at.z) * step(.05, x));
        if (other < .64) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.008, .009, .011), pane * step(.045, at.z)); shine = pane; }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.015), clamp(rim, 0., 1.) * .9);
      }
    } else if (dye == 2) {
      // Knuckles and nails catch the shade.
      diffuseColor.rgb *= .93 + .1 * lump(at * 190.);
      diffuseColor.rgb *= 1. - .18 * smoothstep(.012, .002, abs(at.y - .802)) - .25 * smoothstep(.9, .87, at.y) * smoothstep(.862, .885, at.y);
    } else if (dye == 3 && part != 6) {
      float turn = atan(at.x, at.z), crown = smoothstep(1.7, 1.79, at.y);
      float strand = lump(vec3(turn * mix(34., 12., crown), at.y * 13., who * 9.)) * .6 + .4 * lump(vec3(turn * 80., at.y * 20., who * 5.));
      bool hat = vWho.w > .5;
      vec3 locks = hat ? vec3(.045, .028, .018) * lit : vDress;
      float knit = who < .4 ? 1. : 0., edge = 1.712 - .026 * smoothstep(.02, -.07, at.z);
      if (hat && (part == 7 && (vWho.w < 1.5 || vWho.w > 4.5) || part == 3 && at.y > edge)) {
        // A knitted hat, or a cap sewn from six panels.
        float ribs = sin(turn * 46.), seams = 1. - smoothstep(.0, .05, abs(fract(turn * .955 + .5) - .5) * 2.);
        diffuseColor.rgb = vDress * (knit > .5 ? .86 + .16 * ribs * (.6 + .4 * sin(at.y * 520.)) : 1. - .25 * seams * crown);
        cloth = knit > .5 ? .0016 * ribs : -.001 * seams;
        if (knit < .5 && part == 3) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5) * lit, BAND(at.x, 0., .017) * BAND(at.y, 1.745, .011) * front);
      } else {
        diffuseColor.rgb = locks * (.45 + .95 * strand);
        cloth = .004 * strand;
        shine = .22;
        // Cropped hair lets the scalp through.
        if (!woman && other > .72 && part == 3) diffuseColor.rgb = mix(diffuseColor.rgb, skin * lit, .35);
      }
    } else if (dye == 4 && part == 0) {
      // Trainers or boots on a paler sole.
      vec3 upper = other < .3 ? vec3(.42, .41, .39) : other < .6 ? vec3(.03, .03, .034) : vec3(.10, .055, .03);
      float sole = 1. - ABOVE(at.y, .022), lace = front * BAND(abs(at.x) - .1, 0., .017) * step(.055, at.y) * step(.5, fract(at.z * 62.));
      diffuseColor.rgb = mix(upper * (1. + .5 * lace), other < .6 ? vec3(.36, .35, .33) : vec3(.02), sole) * lit;
    } else if (dye == 4 && part == 4) {
      shine = .6;
      if (vWho.w < 1.5 && at.z < .36) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.16, .22, .26), BAND(at.x, 0., .072) * BAND(at.y, 1.661, .034));
    }
  }`;

function crowdMaterial(caps, uniforms) {
  const material = new THREE[caps.advanced ? 'MeshStandardMaterial' : 'MeshLambertMaterial']({ side: THREE.DoubleSide });
  if (caps.advanced) material.roughness = 0.88;
  material.name = 'Spectators';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 posed = position;
        pose(posed, objectNormal);
        int dye = int(role.y + .5), part = int(role.x + .5);
        vDress = dye == 0 ? jacket : dye == 1 ? trousers : dye == 2 ? mix(vec3(.47, .285, .205), vec3(.20, .10, .062), look.x)
          : dye == 3 ? hair : dye == 4 ? vec3(.035) : dye == 5 ? vec3(.72) : dye == 6 ? vec3(.55, .03, .03) : dye == 7 ? vec3(.03, .09, .32) : dye == 8 ? vec3(.02, .22, .06) : dye == 9 ? vec3(.72, .42, .02) : vec3(.80, .20, .02);
        vSpot = position;
        // What is worn, or otherwise whether there is a hat.
        vWho = vec4(role.xy, look.z, part > 3 ? role.z : step(.1, fract(look.w)));
        vBuild = vec4(look.x, build.y, daylight, build.w);
        // Those who cheer shout as well, in bursts.
        vShout = look.y > .5 && (look.y < 2.5 || look.y > 4.5 && look.y < 5.5) ? thrillOf(instanceMatrix[3].xyz) * smoothstep(-.5, .3, sin(uTime * 2.6 + look.z * 50.)) : 0.;
        // Feet and shaded banks see less of the sky.
        vBuild.z *= mix(.62, 1., smoothstep(0., 1.1, position.y));
        vDress *= vBuild.z;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #define STAGE_PEOPLE
        varying vec3 vDress, vSpot;
        varying vec4 vWho, vBuild;
        varying float vShout;
        float grain(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float lump(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          f = f * f * (3. - 2. * f);
          vec2 o = vec2(1., 0.);
          return mix(mix(mix(grain(i), grain(i + o.xyy), f.x), mix(grain(i + o.yxy), grain(i + o.xxy), f.x), f.y),
            mix(mix(grain(i + o.yyx), grain(i + o.xyx), f.x), mix(grain(i + o.yxx), grain(i + o.xxx), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vDress;' + dress)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .3, shine);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition), across = cross(dy, normal), along = cross(normal, dx);
          float det = dot(dx, across);
          vec3 slope = (dFdx(cloth) * across + dFdy(cloth) * along) * sign(det) / max(1e-9, abs(det));
          // A hard edge is no cliff.
          slope *= min(1., .8 / max(length(slope), 1e-4));
          normal = normalize(normal - slope * smoothstep(34., 12., vViewPosition.z));
        }`)
  };
  material.customProgramCacheKey = () => 'rally-crowd-v5';
  return material;
}

function crowdDepth(uniforms) {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform)
      .replace('#include <begin_vertex>', 'vec3 transformed = position, unused = vec3(0.);\npose(transformed, unused);\nvDress = vSpot = vec3(0.);\nvWho = vBuild = vec4(0.);\nvShout = 0.;');
  };
  material.customProgramCacheKey = () => 'rally-crowd-depth-v5';
  return material;
}

const jackets = [0x8f2f2a, 0x2c4a75, 0xb98d35, 0x3c5c45, 0x23272e, 0xc9c5b8, 0x4b4552, 0xa85a2e, 0x4a676c, 0x6a3a34, 0x4a4f3a, 0x93a5b2, 0x35373d, 0x66604f];
const lowers = [0x26324a, 0x1d1f24, 0x5a4a36, 0x3c4652, 0x6f6a5c, 0x2c3a2f];
const hairs = [0x20150e, 0x3d2616, 0x6d4a26, 0x9a7a4c, 0x15151a, 0x8f8b84];
const hats = [0x752c27, 0x2f4259, 0xb4afa4, 0x23262b, 0x4d5138, 0x96703a];
const vest = 0xff5a0a;
// Girth, sex, head and outfit, all drawn from one number.
function dressPerson(build, i, phase, { steward, child, warm }) {
  const pick = (k) => (phase * k) % 1, woman = pick(91.7) < 0.42 ? 1 : 0;
  const outfits = warm ? [0, 1, 2, 2, 3, 3, 4, 4, 4, 5] : [0, 0, 0, 1, 1, 1, 1, 2, 3, 5];
  build.set([child ? 0.94 : 0.92 + 0.3 * pick(53.3) ** 2.2, child ? 0 : woman, child ? 1.2 : 1, steward ? 6 : outfits[Math.floor(pick(37.9) * 10)]], i * 4);
}

// Where to stand: [middle of the group, half-length, sides].
function zones(route) {
  const list = [[15, 24, [-1, 1]], [route.length - 16, 26, [-1, 1]]];
  for (const jump of route.jumps) list.push([jump.distance + 14, 20, [-1, 1]]);
  for (const note of makePaceNotes(route)) {
    if (note.label !== 'Hairpin' && note.label !== 'Tight') continue;
    const inside = note.right ? 1 : -1;
    list.push([note.distance + 8, 9, [inside]], [note.end - 6, 13, [-inside, inside]]);
  }
  return list.filter(([d], i) => list.findIndex(([other]) => Math.abs(other - d) < 34) === i);
}

export function* gatherCrowd(c) {
  const { route, random, caps } = c;
  const group = new THREE.Group();
  group.name = 'Spectators';
  const uniforms = { uTime: c.windTime, uRain: weather.rain, uCar: c.carWake };
  const material = crowdMaterial(caps, uniforms), depth = crowdDepth(uniforms);
  const flag = flags[route.site.region ?? 'bohemia'], shape = figure(false, flag), farShape = figure(true, flag);
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color(), place = new THREE.Vector3(), size = new THREE.Vector3();
  const pick = (list) => list[Math.floor(random() * list.length)];
  const owned = [depth, shape, farShape];
  // Few come in short sleeves unless the sun is out.
  const warm = !weather.snow.value && !weather.rain.value && !weather.lamps.value.z;
  const flashes = [], tape = { positions: [], uvs: [], indices: [], points: [] };

  // Clear, fairly level ground with a view of the road.
  function stand(d, side, off) {
    const road = route.sample(d), a = c.at(d, side * (road.width / 2 + off));
    const rise = a.y - road.y;
    if (rise < -0.75 || rise > 3.4 || !c.free(a.x, a.z, 0.3)) return null;
    const lean = Math.abs(c.at(d, side * (road.width / 2 + off + 0.5)).y - a.y);
    if (lean > 0.42) return null;
    // Trunks and stones are listed in the order they were built, across the whole stage.
    if (c.route.obstacles.some((o) => (o.x - a.x) ** 2 + (o.z - a.z) ** 2 < (o.radius + 0.55) ** 2)) return null;
    // A hairpin can bring another piece of the road close by.
    const nearest = route.project(a.x, a.z);
    if (nearest.offset < nearest.width / 2 + 2.6) return null;
    // The survey precedes earthworks. Stand on the final triangles after
    // terraces, paved shoulders and house entrances have been cut in.
    if (c.drivingGround) a.y = c.drivingGround(a.x, a.z, nearest);
    return a;
  }
  function tapeLine(d0, d1, side) {
    let last = null;
    for (let d = d0; d <= d1; d += 2) {
      const road = route.sample(d), a = stand(d, side, 2.75);
      if (!a) {
        last = null;
        continue;
      }
      const base = tape.positions.length / 3, low = a.y + 0.82, sag = Math.round((d - d0) / 2) % 2 ? 0.05 : 0;
      tape.positions.push(a.x, low - sag, a.z, a.x, low + 0.075 - sag, a.z);
      tape.uvs.push(d / 0.9, 0, d / 0.9, 0);
      if (last !== null) tape.indices.push(last, base, last + 1, last + 1, base, base + 1);
      last = base;
      tape.points.push({ x: a.x, y: a.y, z: a.z, base, post: sag ? null : base + 2 });
      if (sag) continue;
      const post = tape.positions.length / 3;
      for (const y of [-0.1, 0.92])
        for (const [dx, dz] of [[-0.02, -0.02], [0.02, -0.02], [0, 0.025]]) {
          tape.positions.push(a.x + dx, a.y + y, a.z + dz);
          tape.uvs.push(0.25, 1);
        }
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        tape.indices.push(post + i, post + i + 3, post + j, post + j, post + i + 3, post + j + 3);
      }
    }
  }

  // Spectators already behind a viewing rail need no barrier tape. Add
  // them after the roadside groups so their poses keep the same seed.
  const groups = zones(route);
  for (const { distance, visitors } of c.viewpoints ?? []) groups.push([distance, 0, [], visitors]);
  for (const residents of c.residents?.values() ?? []) groups.push([0, 0, [], residents]);
  for (const [middle, half, sides, visitors] of groups) {
    yield;
    const people = visitors?.map(a => ({ a, d: middle })) ?? [];
    for (const side of sides) {
      const from = Math.max(1, middle - half), to = Math.min(route.length - 1, middle + half);
      let marshal = false;
      tapeLine(from, to, side);
      for (let d = from; d < to; d += (caps.software ? 2.6 : 1.15) + random() * 0.9)
        for (const row of [0, 1]) {
          if (random() < (row ? 0.55 : 0.22)) continue;
          const at = d + row * 0.5, a = stand(at, side, 3.35 + row * 1.15 + random() * 0.5);
          if (!a) continue;
          const steward = !marshal && !row;
          marshal ||= steward;
          people.push({ a, d: at, side, steward });
        }
    }
    if (!people.length) continue;
    const n = people.length, near = groupGeometry(shape), far = groupGeometry(farShape);
    const mesh = new THREE.InstancedMesh(near, material, n);
    const data = { build: new Float32Array(n * 4), jacket: new Float32Array(n * 3), trousers: new Float32Array(n * 3), hair: new Float32Array(n * 3), look: new Float32Array(n * 4), daylight: new Float32Array(n) };
    people.forEach(({ a, d, side, steward }, i) => {
      if (a.pose) {
        // These decisions must be independent of the order of the crowd
        // and of the random sequence used for the rest of the scenery.
        const seed = (k) => hash(Math.round(a.x * 37), Math.round(a.z * 37), k + Math.round(a.y * 19));
        const phase = seed(a.tableSide > 0 ? 13 : 2), hat = a.pose === 'stand' && seed(3) < .22;
        const pose = a.tableSide ? (a.tableSide < 0 ? 8 : 9) : a.pose === 'sit' ? 6
          : a.pose === 'window' ? 7 : seed(4) < .64 ? 0 : seed(4) < .83 ? 1 : 5;
        const tall = a.pose === 'sit' ? 1 : .91 + .14 * seed(5);
        // The garden is cut into the hillside after the houses are
        // placed. A step, chair or window keeps its authored height.
        if (a.onSoil) a.y = c.drivingGround(a.x, a.z) - .012;
        matrix.compose(place.copy(a), turn.setFromAxisAngle(up, a.facing), size.setScalar(tall));
        mesh.setMatrixAt(i, matrix);
        const sample = (list, k) => list[Math.floor(seed(k) * list.length)];
        color.set(a.shirt ?? sample(jackets, 6)).toArray(data.jacket, i * 3);
        color.set(sample(lowers, 7)).toArray(data.trousers, i * 3);
        color.set(sample(hat ? hats : hairs, a.tableSide > 0 ? 15 : 8)).toArray(data.hair, i * 3);
        data.look.set([seed(9) ** 2, pose, phase, hat ? .25 : 0], i * 4);
        dressPerson(data.build, i, phase, { warm });
        data.daylight[i] = .53 + .47 * c.skylight.sample(a.x, a.z);
        return;
      }
      const road = route.sample(d), tall = 0.9 + random() * 0.17, child = !steward && random() < 0.08 ? 0.72 : 1;
      // Everyone faces the lane, turned a little towards the arriving cars.
      const facing = Math.atan2(road.x - a.x, road.z - a.z) + (random() - 0.5) * 0.7;
      matrix.compose(place.set(a.x, a.y - 0.02, a.z), turn.setFromAxisAngle(up, facing), size.setScalar(tall * child));
      mesh.setMatrixAt(i, matrix);
      const carried = random(), mood = random();
      color.set(steward ? vest : pick(jackets)).toArray(data.jacket, i * 3);
      color.set(pick(lowers)).toArray(data.trousers, i * 3);
      const hat = random() < 0.42;
      color.set(pick(hat ? hats : hairs)).toArray(data.hair, i * 3);
      const pose = steward ? 0 : [0.08, 0.3, 0.55, 0.68, 0.76, 1].findIndex((limit) => mood < limit), phase = random();
      data.look.set([random() ** 3, pose, phase, (steward ? 0 : carried < 0.09 ? 1 : carried > 0.55 ? 2 : 0) + (hat ? 0.25 : 0)], i * 4);
      dressPerson(data.build, i, phase, { steward, child: child < 1, warm });
      data.daylight[i] = 0.5 + 0.5 * c.skylight.sample(a.x, a.z);
      if (pose === 3) flashes.push(a.x + Math.sin(facing) * 0.25, a.y + 1.6 * tall * child, a.z + Math.cos(facing) * 0.25, random());
    });
    for (const [name, values] of Object.entries(data)) {
      const attribute = new THREE.InstancedBufferAttribute(values, values.length / n);
      near.setAttribute(name, attribute);
      far.setAttribute(name, attribute);
    }
    mesh.userData = { near, far, residential: Boolean(visitors?.[0]?.pose) };
    owned.push(near, far);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += 2.5;
    group.add(mesh);
  }

  const line = new THREE.BufferGeometry();
  line.setAttribute('position', new THREE.Float32BufferAttribute(tape.positions, 3));
  line.setAttribute('uv', new THREE.Float32BufferAttribute(tape.uvs, 2));
  line.setIndex(tape.indices);
  line.computeVertexNormals();
  const stripes = c.ownTexture(new THREE.DataTexture(new Uint8Array([200, 24, 20, 255, 236, 232, 222, 255]), 2, 1));
  stripes.colorSpace = THREE.SRGBColorSpace;
  stripes.wrapS = THREE.RepeatWrapping;
  stripes.needsUpdate = true;
  const tapes = new THREE.Mesh(line, new THREE[caps.advanced ? 'MeshStandardMaterial' : 'MeshLambertMaterial']({ map: stripes, side: THREE.DoubleSide }));
  tapes.name = 'Barrier tape';
  tapes.receiveShadow = true;
  group.add(tapes);
  // The car carries the tape off its posts. Each point drops with the post under it.
  const standing = line.attributes.position.array.slice();
  for (const { x, y, z, base, post } of tape.points) {
    const { position } = line.attributes, loose = [base, base + 1];
    if (post !== null) loose.push(post + 3, post + 4, post + 5);
    c.route.obstacles.push({
      x, z, radius: 0.1, mass: 1.5,
      fall(t, dx, dz) {
        for (const i of loose) {
          const [ax, ay, az] = standing.subarray(i * 3, i * 3 + 3);
          const height = ay - y, swing = t * Math.PI / 2;
          position.setXYZ(i, ax + dx * height * Math.sin(swing), y + 0.03 + height * Math.cos(swing), az + dz * height * Math.sin(swing));
        }
        position.needsUpdate = true;
      },
    });
  }

  // Camera flashes after dark.
  const sparks = new THREE.BufferGeometry();
  sparks.setAttribute('position', new THREE.Float32BufferAttribute(flashes.filter((_, i) => i % 4 < 3), 3));
  sparks.setAttribute('phase', new THREE.Float32BufferAttribute(flashes.filter((_, i) => i % 4 === 3), 1));
  const flash = new THREE.Points(sparks, new THREE.ShaderMaterial({
    uniforms: { uTime: c.windTime, uCar: c.carWake },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `attribute float phase;
      uniform float uTime;
      uniform vec4 uCar;
      varying float vGlow;
      float hash(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        float near = smoothstep(75., 20., distance(position.xz, uCar.xz)) * smoothstep(.04, .2, uCar.w);
        float t = uTime * 1.6 + phase * 40., tick = floor(t);
        float fires = step(hash(tick * 1.31 + phase * 91.), .34 * near);
        vGlow = fires * exp(-fract(t) * 11.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_PointSize = vGlow > .02 ? clamp(900. / gl_Position.w, 5., 90.) * sqrt(vGlow) : 0.;
        if (vGlow <= .02) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: `varying float vGlow;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r = length(p), core = exp(-r * r * 26.) * 9. + exp(-r * 5.) * .8 * (1. - r);
        gl_FragColor = vec4(vec3(.86, .93, 1.) * max(core, 0.) * vGlow, 1.);
      }`,
  }));
  flash.name = 'Camera flashes';
  flash.frustumCulled = false;
  group.add(flash);
  applyStageLighting(group);

  // How loud the nearest spectators are at the camera, and on which side.
  const heard = { crowd: 0, crowdSide: 0 };
  return {
    group,
    // What a walk over the scene would not find to dispose of.
    owned,
    heard,
    update({ position: { x, z }, matrixWorld: { elements } }, detail, modelled) {
      heard.crowd = 0;
      flash.visible = weather.lamps.value.z > 0.5;
      const range = detail === 2 ? 110 : detail === 1 ? 170 : 260;
      for (const mesh of group.children)
        if (mesh.isInstancedMesh) {
          const { center, radius } = mesh.boundingSphere;
          const dx = center.x - x, dz = center.z - z, away = Math.max(0, Math.hypot(dx, dz) - radius * 0.6);
          mesh.visible = away < range;
          mesh.geometry = away < modelled && detail === 0 ? mesh.userData.near : mesh.userData.far;
          if (mesh.userData.residential) continue;
          const loud = Math.max(0, 1 - away / 85) ** 2;
          if (loud > heard.crowd) {
            heard.crowd = loud;
            heard.crowdSide = (dx * elements[0] + dz * elements[2]) / (Math.hypot(dx, dz) + 8);
          }
        }
    },
  };
}

// Each small group needs its own instance data only. Reuse the immutable
// figure and garment buffers across every turn, terrace and street.
function groupGeometry(figure) {
  const g = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(figure.attributes)) g.setAttribute(name, attr);
  g.setIndex(figure.index);
  return g;
}
