/* The six worlds round the puzzle table: a painted ground that moves (water,
   lava, conveyor belts), props standing on it and a few creatures passing
   by. Everything is made here from code; nothing is downloaded.

   Distances are in table units: the board always covers 3 either way,
   whatever its number of cells, and the stage scales the world to match. */
import * as THREE from 'three';
import { createRng } from './rng.js';
import { createKit, clayMaterial, leaf, stones } from './kit.js';

/* ---------- ground ---------- */

/* Tileable noise for every ground: broad clouds, fine clouds, distance to
   the nearest of scattered points, and that point's own random value. */
let noise = null;
function noiseTexture() {
  if (noise) return noise;
  const size = 256, data = new Uint8Array(size * size * 4), rng = createRng('ground');
  const lattice = (cells) => {
    const values = Array.from({ length: cells * cells }, () => rng.next());
    return (x, y) => {
      const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v);
      const s = u - i, t = v - j, a = s * s * (3 - 2 * s), b = t * t * (3 - 2 * t);
      const at = (p, q) => values[((q % cells) + cells) % cells * cells + ((p % cells) + cells) % cells];
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    };
  };
  const broad = [4, 8, 16].map(lattice), fine = [16, 32, 64].map(lattice);
  const cells = 8, cell = size / cells;
  const points = Array.from({ length: cells * cells }, () => [rng.next(), rng.next(), rng.next()]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let near = 9, value = 0;
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    for (let q = cj - 1; q <= cj + 1; q++) for (let p = ci - 1; p <= ci + 1; p++) {
      const spot = points[((q + cells) % cells) * cells + (p + cells) % cells];
      const distance = Math.hypot(x / cell - p - spot[0], y / cell - q - spot[1]);
      if (distance < near) { near = distance; value = spot[2]; }
    }
    const sum = (layers) => layers.reduce((total, layer, k) => total + layer(x, y) * [0.55, 0.3, 0.15][k], 0);
    data.set([sum(broad) * 255, sum(fine) * 255, Math.min(1, near) * 255, value * 255], (y * size + x) * 4);
  }
  noise = new THREE.DataTexture(data, size, size);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  return noise;
}

const GROUND_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/* `PAINT` is the world's own colour at `p`; what every ground shares
   follows it: baked shadows, light from the last move, dark far corners. */
const GROUND_FRAGMENT = /* glsl */ `
uniform sampler2D uNoise, uShadow;
uniform float uTime, uPulse;
uniform vec3 uPulseColour;
uniform vec2 uPulseAt;
varying vec2 vAt;
vec4 n(vec2 p) { return texture2D(uNoise, p); }
float band(float value, float width) { return 1.0 - smoothstep(0.0, width, abs(value)); }
vec3 hex(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }
PAINT
void main() {
  vec2 p = vAt;
  // Distance from the edge of the board.
  vec2 q = abs(p) - 2.7;
  float away = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.3;
  vec3 colour = paint(p, away);
  vec2 shade = texture2D(uShadow, p / 24.0 + 0.5).rg;
  colour *= mix(vec3(1.0), SHADOW_TINT, shade.r) * (1.0 - 0.5 * shade.g);
  colour *= 0.62 + 0.38 * smoothstep(0.0, 0.9, away);
  vec2 d = p - uPulseAt;
  colour += uPulseColour * uPulse * exp(-dot(d, d) * 0.1) * 0.7;
  colour *= 1.0 - 0.62 * smoothstep(5.0, 12.5, length(p * vec2(0.92, 1.0)));
  gl_FragColor = vec4(colour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const PAINTS = {
  jungle: { shadow: 'vec3(0.22, 0.34, 0.34)', paint: /* glsl */ `
vec3 paint(vec2 p, float away) {
  vec4 a = n(p * 0.035), b = n(p * 0.21 + 0.3), c = n(p * 0.9);
  vec3 grass = mix(hex(45.0, 124.0, 48.0), hex(132.0, 196.0, 62.0), smoothstep(0.3, 0.72, a.r * 0.7 + b.g * 0.35));
  grass *= 0.82 + 0.36 * c.g;
  // Trodden earth round the board, with a ragged edge.
  float earth = 1.0 - smoothstep(0.2, 0.62, away + (b.g - 0.5) * 1.1);
  vec3 soil = mix(hex(120.0, 78.0, 44.0), hex(176.0, 124.0, 72.0), c.g);
  vec3 colour = mix(grass, soil, earth);
  // A brook on the right, a pool at its foot.
  float bend = p.x - 6.3 - sin(p.y * 0.55) * 0.8 - (b.r - 0.5) * 0.5;
  float brook = min(abs(bend) - 0.62, length(p - vec2(6.0, 4.6)) - 1.5);
  float bank = 1.0 - smoothstep(0.0, 0.3, brook);
  colour = mix(colour, hex(214.0, 190.0, 120.0), bank * 0.8);
  float water = 1.0 - smoothstep(-0.06, 0.02, brook);
  float ripple = n(vec2(p.x * 0.35, p.y * 0.16 - uTime * 0.035)).g + n(vec2(p.x * 0.5 + 0.4, p.y * 0.22 - uTime * 0.06)).g;
  vec3 wet = mix(hex(24.0, 132.0, 150.0), hex(94.0, 214.0, 208.0), smoothstep(-0.7, 0.0, brook));
  wet += vec3(0.55) * smoothstep(1.18, 1.32, ripple) + vec3(0.3) * band(brook + 0.05, 0.05);
  return mix(colour, wet, water);
}` },
  ocean: { shadow: 'vec3(0.16, 0.36, 0.52)', paint: /* glsl */ `
vec3 paint(vec2 p, float away) {
  vec4 a = n(p * 0.04), b = n(p * 0.3);
  vec3 sand = mix(hex(236.0, 204.0, 140.0), hex(255.0, 234.0, 184.0), b.g);
  sand *= 0.9 + 0.1 * sin(p.y * 9.0 + sin(p.x * 1.7 + a.r * 9.0) * 2.2);
  float deep = smoothstep(0.1, 3.6, away + (a.r - 0.5) * 4.0);
  vec3 colour = sand * mix(vec3(0.42, 0.86, 0.9), vec3(0.01, 0.24, 0.5), deep);
  // Light bent by the waves overhead: two drifting nets of cell borders.
  float t = uTime * 0.014;
  float net = n(p * 0.075 + vec2(t, t * 0.6) + (b.r - 0.5) * 0.02).b + n(p * 0.09 + vec2(-t * 0.8, t) + 0.37).b;
  colour += vec3(0.42, 0.72, 0.66) * smoothstep(1.1, 1.65, net) * (0.75 - 0.5 * deep);
  return colour;
}` },
  arctic: { shadow: 'vec3(0.42, 0.56, 0.86)', paint: /* glsl */ `
vec3 paint(vec2 p, float away) {
  vec4 a = n(p * 0.04 + 0.2), b = n(p * 0.24), c = n(p * 1.3);
  vec3 snow = mix(hex(176.0, 208.0, 240.0), hex(246.0, 251.0, 255.0), smoothstep(0.25, 0.7, a.r * 0.6 + b.g * 0.4));
  snow *= 0.78 + 0.05 * b.g;
  snow += vec3(0.8) * smoothstep(0.86, 0.93, c.g) * (0.5 + 0.5 * sin(uTime * 1.6 + c.a * 40.0));
  // The shelf breaks up into floes away from the board.
  float edge = n(p * 0.055).b + (b.g - 0.5) * 0.1;
  float shelf = smoothstep(1.3, 2.7, away + (a.g - 0.5) * 2.6);
  float gap = smoothstep(0.62 - shelf * 0.12, 0.7 - shelf * 0.12, edge) * shelf;
  float lip = smoothstep(0.5 - shelf * 0.12, 0.62 - shelf * 0.12, edge) * shelf;
  vec3 sea = mix(hex(10.0, 74.0, 132.0), hex(36.0, 148.0, 190.0), n(p * 0.12 + uTime * 0.006).g);
  sea += vec3(0.35) * smoothstep(0.62, 0.7, n(p * 0.32 + vec2(uTime * 0.012, 0.0)).g);
  vec3 colour = mix(snow, hex(120.0, 206.0, 236.0), lip * 0.8);
  return mix(colour, sea, gap);
}` },
  industrial: { shadow: 'vec3(0.24, 0.26, 0.4)', paint: /* glsl */ `
vec3 paint(vec2 p, float away) {
  vec4 a = n(p * 0.05), b = n(p * 0.5);
  // A toy factory: painted floor plates with seams and rivets.
  vec2 plate = p / 1.5, cell = fract(plate) - 0.5;
  float checker = mod(floor(plate.x) + floor(plate.y), 2.0);
  vec3 colour = mix(hex(74.0, 104.0, 140.0), hex(92.0, 126.0, 162.0), checker);
  colour *= 0.86 + 0.28 * a.r + 0.1 * (b.g - 0.5);
  float seam = max(abs(cell.x), abs(cell.y));
  colour *= 1.0 - 0.45 * smoothstep(0.478, 0.49, seam);
  colour *= 1.0 + 0.22 * band(seam - 0.468, 0.01);
  vec2 rivet = abs(cell) - 0.42;
  colour *= 1.0 + 0.5 * (1.0 - smoothstep(0.018, 0.03, length(rivet))) - 0.3 * (1.0 - smoothstep(0.03, 0.045, length(rivet - 0.012)));
  // A striped safety border hugs the board.
  float border = 1.0 - smoothstep(0.012, 0.03, abs(away - 0.42) - 0.13);
  float stripe = smoothstep(0.46, 0.54, abs(fract((p.x + p.y) * 1.25) - 0.5) * 2.0);
  colour = mix(colour, mix(hex(40.0, 38.0, 46.0), hex(255.0, 196.0, 30.0), stripe), border * (0.82 + 0.18 * b.g));
  // Conveyor belts run up the left and down the right.
  float side = sign(p.x), lane = abs(p.x) - 5.7;
  float belt = 1.0 - smoothstep(0.62, 0.64, abs(lane));
  float chevron = fract(p.y * 0.9 + side * uTime * 0.28 - abs(lane) * side * 0.8);
  vec3 rubber = mix(hex(38.0, 40.0, 52.0), hex(62.0, 66.0, 84.0), smoothstep(0.4, 0.46, chevron) * (1.0 - smoothstep(0.62, 0.68, chevron)));
  colour = mix(colour, rubber, belt);
  return mix(colour, hex(240.0, 120.0, 60.0), (1.0 - smoothstep(0.05, 0.07, abs(abs(lane) - 0.68))));
}` },
  volcano: { shadow: 'vec3(0.2, 0.14, 0.2)', paint: /* glsl */ `
vec3 paint(vec2 p, float away) {
  vec4 a = n(p * 0.045 + 0.6), b = n(p * 0.26), c = n(p * 0.8);
  vec3 rock = mix(hex(74.0, 42.0, 52.0), hex(140.0, 82.0, 78.0), smoothstep(0.25, 0.75, b.g * 0.6 + a.r * 0.5));
  rock *= 0.72 + 0.5 * c.g;
  // Lava between the plates of a broken crust, wider away from the board.
  float crust = n(p * 0.05 + (b.g - 0.5) * 0.035).b;
  float open = 0.76 - 0.2 * smoothstep(0.3, 4.5, away) - a.g * 0.08;
  float heat = smoothstep(open, open + 0.12, crust) * smoothstep(0.35, 0.8, away);
  float flow = n(p * 0.11 + vec2(uTime * 0.008, -uTime * 0.011)).g;
  vec3 lava = mix(hex(255.0, 66.0, 12.0), hex(255.0, 208.0, 74.0), smoothstep(0.35, 0.68, flow)) * (1.25 + 0.35 * sin(uTime * 0.8 + a.r * 14.0));
  rock += hex(255.0, 72.0, 16.0) * smoothstep(open - 0.2, open + 0.02, crust) * 0.55 * smoothstep(0.2, 1.0, away);
  return mix(rock, lava, heat);
}` },
  moon: { shadow: 'vec3(0.14, 0.14, 0.3)', paint: /* glsl */ `
float crater(vec2 p, vec2 at, float size, inout vec3 colour) {
  vec2 d = (p - at) / size;
  float r = length(d);
  float bowl = 1.0 - smoothstep(0.75, 0.95, r);
  float slope = dot(d / max(r, 0.001), vec2(-0.6, 0.6));
  colour *= 1.0 - bowl * (0.3 - 0.35 * slope * r);
  colour *= 1.0 + band(r - 0.98, 0.16) * (0.28 - 0.3 * slope);
  return bowl;
}
vec3 paint(vec2 p, float away) {
  vec4 a = n(p * 0.045), b = n(p * 0.28), c = n(p * 1.1);
  vec3 dust = mix(hex(128.0, 124.0, 168.0), hex(208.0, 202.0, 232.0), smoothstep(0.25, 0.72, a.r * 0.6 + b.g * 0.42));
  dust *= 0.72 + 0.22 * c.g;
  crater(p, vec2(-5.2, -2.6), 1.25, dust);
  crater(p, vec2(5.4, 3.1), 1.0, dust);
  crater(p, vec2(-4.4, 3.9), 0.7, dust);
  crater(p, vec2(0.8, 5.2), 0.9, dust);
  crater(p, vec2(-1.6, -4.7), 0.8, dust);
  crater(p, vec2(4.6, -3.9), 0.62, dust);
  // Small ones everywhere, from the scattered points.
  vec4 pits = n(p * 0.11);
  dust *= 1.0 - 0.22 * (1.0 - smoothstep(0.12, 0.2, pits.b)) * step(0.45, pits.a);
  // The little moon ends in open space.
  float rim = away - 4.0 - (a.g - 0.5) * 2.2 - (b.g - 0.5) * 0.5;
  vec3 space = mix(hex(16.0, 14.0, 48.0), hex(72.0, 34.0, 112.0), smoothstep(0.35, 0.75, n(p * 0.03 + uTime * 0.0006).r));
  space += hex(40.0, 120.0, 170.0) * smoothstep(0.55, 0.8, n(p * 0.024 + 0.5).r);
  vec4 star = n(p * 0.16 + 0.13);
  space += vec3(1.6) * (1.0 - smoothstep(0.02, 0.07, star.b)) * step(0.4, star.a) * (0.6 + 0.4 * sin(uTime * 1.3 + star.a * 50.0));
  dust *= 1.0 - 0.6 * smoothstep(-0.9, 0.0, rim);
  dust += hex(130.0, 120.0, 255.0) * band(rim + 0.05, 0.12) * 0.7;
  return mix(dust, space, smoothstep(-0.02, 0.03, rim));
}` },
};

/* ---------- props ---------- */

const TAU = Math.PI * 2;
const around = (count, place) => { for (let i = 0; i < count; i++) place(i / count * TAU, i); };

const PROPS = {
  palm: (rng) => (k) => {
    const lean = 0.16 + rng.next() * 0.16;
    for (let i = 0; i < 5; i++) k.put('taper', i % 2 ? '#9a6a3c' : '#b07d49', [lean * (i / 4) ** 2 * 1.4, i * 0.3, 0], [0.13 - i * 0.012, 0.34, 0.13 - i * 0.012], [0, 0, -lean * i * 0.22], { sway: 0.15 });
    const x = lean * 1.5, greens = ['#3fae49', '#57c750', '#2f9443'];
    around(9, (angle, i) => k.put(leaf(0.24, 1.0, 0.4), greens[i % 3], [x, 1.52, 0], [1, 1, 1.05 + rng.next() * 0.3], [0, angle + rng.next() * 0.3, 0], { sway: 0.5 }));
    for (const [dx, dz] of [[0.1, 0.08], [-0.09, 0.06], [0.02, -0.12]]) k.put('bead', '#7a4a26', [x + dx, 1.46, dz], 0.085, [0, 0, 0], { sway: 0.4 });
  },
  tree: (rng) => (k) => {
    k.put('taper', '#8a5a34', [0, 0, 0], [0.15, 0.8, 0.15]);
    const greens = rng.pick([['#3f9e3e', '#5fc04a', '#86d957'], ['#2f8f5b', '#45b06d', '#74d28a'], ['#7fae2f', '#a4cc3d', '#c9e65a']]);
    k.put('ball', greens[0], [0, 0.95, 0], [0.62, 0.5, 0.62], [0, 0, 0], { sway: 0.16 });
    around(5, (angle, i) => k.put('ball', greens[i % 2], [Math.cos(angle) * 0.42, 1.0 + rng.next() * 0.14, Math.sin(angle) * 0.42], 0.32 + rng.next() * 0.1, [0, 0, 0], { sway: 0.16 }));
    k.put('ball', greens[2], [0.04, 1.32, 0.04], [0.38, 0.32, 0.38], [0, 0, 0], { sway: 0.18 });
    if (rng.chance(0.5)) around(4, (angle) => k.put('bead', '#ff5d5d', [Math.cos(angle + 0.5) * 0.5, 1.25, Math.sin(angle + 0.5) * 0.5], 0.085, [0, 0, 0], { sway: 0.17 }));
  },
  bush: (rng) => (k) => {
    const greens = rng.pick([['#3c9a45', '#55b84f'], ['#6aa832', '#8ccb45'], ['#2c8a62', '#46ad7d']]);
    around(5, (angle, i) => k.put('ball', greens[i % 2], [Math.cos(angle) * 0.3, 0.2, Math.sin(angle) * 0.3], 0.24 + rng.next() * 0.08, [0, 0, 0], { sway: 0.12 }));
    k.put('ball', greens[1], [0, 0.38, 0], 0.28, [0, 0, 0], { sway: 0.12 });
    const petals = rng.pick(['#ff86c0', '#ffe066', '#ffffff']);
    around(5, (angle) => k.put('bead', petals, [Math.cos(angle) * 0.26, 0.5 + rng.next() * 0.1, Math.sin(angle) * 0.26], 0.05, [0, 0, 0], { sway: 0.13 }));
  },
  fern: (rng) => (k) => around(8, (angle, i) => k.put(leaf(0.16, 0.9, 0.55), i % 2 ? '#4fc25a' : '#36a24d', [0, 0.02, 0], [0.7, 0.7, 0.62 + rng.next() * 0.2], [0, angle + rng.next() * 0.4, 0], { sway: 0.5 })),
  bigleaf: (rng) => (k) => around(5, (angle, i) => k.put(leaf(0.4, 0.7, 0.6), i % 2 ? '#2fa36b' : '#48bf7d', [0, 0.02, 0], [0.9, 0.9, 0.85], [0, angle + rng.next() * 0.5, 0], { sway: 0.35 })),
  mushroom: (rng) => (k) => {
    const cap = rng.pick(['#ff5147', '#ff8a3c', '#b56bff']);
    k.put('taper', '#fff1dc', [0, 0, 0], [0.12, 0.3, 0.12]);
    k.put('dome', cap, [0, 0.26, 0], [0.3, 0.24, 0.3]);
    around(5, (angle) => k.put('bead', '#ffffff', [Math.cos(angle) * 0.18, 0.44, Math.sin(angle) * 0.18], [0.045, 0.025, 0.045]));
    k.put('bead', '#ffffff', [0, 0.5, 0], [0.055, 0.025, 0.055]);
  },
  flower: (rng) => (k) => {
    const petals = rng.pick(['#ff7ab8', '#ffd23f', '#ff8c42', '#c58bff', '#ffffff']);
    k.put('tube', '#3f9e3e', [0, 0, 0], [0.025, 0.3, 0.025], [0, 0, 0], { sway: 0.6 });
    around(6, (angle) => k.put('bead', petals, [Math.cos(angle) * 0.12, 0.31, Math.sin(angle) * 0.12], [0.085, 0.035, 0.085], [0, 0, 0], { sway: 0.6 }));
    k.put('bead', petals === '#ffd23f' ? '#c26a1d' : '#ffcf3a', [0, 0.335, 0], [0.065, 0.05, 0.065], [0, 0, 0], { sway: 0.6 });
  },
  stone: (rng, [a, b] = ['#8f9a94', '#76837f']) => (k) => {
    const turn = rng.next() * TAU;
    k.put(rng.pick(stones), a, [0, 0.14, 0], [0.36, 0.26, 0.32], [0, turn, 0]);
    k.put(rng.pick(stones), b, [0.3, 0.07, 0.12], [0.16, 0.13, 0.16], [0, turn + 1, 0]);
  },
  log: () => (k) => {
    k.put('tube', '#8a5a34', [-0.6, 0.17, 0], [0.17, 1.2, 0.17], [0, 0, -Math.PI / 2]);
    k.put('tube', '#e0b27a', [0.59, 0.17, 0], [0.145, 0.02, 0.145], [0, 0, -Math.PI / 2]);
    k.put('ball', '#6cbf4b', [-0.1, 0.3, 0.02], [0.3, 0.08, 0.15]);
    k.put('dome', '#ff8a3c', [0.24, 0.32, 0.05], [0.09, 0.08, 0.09]);
  },

  coral: (rng) => (k) => {
    const colour = rng.pick(['#ff6f7d', '#ff9a4d', '#ff7ed0', '#b98bff', '#ffd05c']);
    const branch = (x, y, z, length, thick, tilt, turn, depth) => {
      const dx = Math.sin(tilt) * Math.sin(turn), dy = Math.cos(tilt), dz = Math.sin(tilt) * Math.cos(turn);
      k.put('twig', colour, [x, y, z], [thick, length, thick], [tilt, turn, 0], { sway: 0.03 });
      const ex = x + dx * length, ey = y + dy * length, ez = z + dz * length;
      k.put('bead', depth ? colour : '#fff0e0', [ex, ey, ez], thick * (depth ? 1 : 1.25), [0, 0, 0], { sway: 0.03, glow: depth ? 0 : 0.15 });
      if (depth) for (let i = 0; i < 3; i++) branch(ex, ey, ez, length * 0.72, thick * 0.76, tilt + 0.35 + rng.next() * 0.3, turn + (i - 1) * 1.5 + rng.next(), depth - 1);
    };
    around(3, (angle) => branch(0, 0, 0, 0.36, 0.085, 0.3, angle, 2));
  },
  brain: (rng) => (k) => {
    const [a, b] = rng.pick([['#ff8fb1', '#ffc2d4'], ['#7ee0a8', '#c0f5d4'], ['#ffb45c', '#ffe0a8']]);
    k.put('dome', a, [0, 0, 0], [0.42, 0.34, 0.42]);
    for (let i = 0; i < 4; i++) k.put('hoop', b, [0, 0.06 + i * 0.08, 0], [0.42 * Math.cos(i * 0.27), 0.42, 0.42 * Math.cos(i * 0.27)], [0, 0, 0]);
  },
  anemone: (rng) => (k) => {
    const [a, b] = rng.pick([['#ff6fae', '#ffe1f0'], ['#8d7bff', '#e6dcff'], ['#3fd6c0', '#e0fff8']]);
    k.put('taper', a, [0, 0, 0], [0.26, 0.16, 0.26]);
    around(12, (angle, i) => {
      const r = i % 2 ? 0.2 : 0.1, tilt = i % 2 ? 0.65 : 0.25;
      k.put('twig', a, [Math.cos(angle) * r * 0.7, 0.13, Math.sin(angle) * r * 0.7], [0.034, 0.34, 0.034], [Math.sin(angle) * tilt, 0, -Math.cos(angle) * tilt], { sway: 0.5 });
      k.put('bead', b, [Math.cos(angle) * (r * 0.7 + Math.sin(tilt) * 0.34), 0.13 + Math.cos(tilt) * 0.34, Math.sin(angle) * (r * 0.7 + Math.sin(tilt) * 0.34)], 0.048, [0, 0, 0], { sway: 0.5, glow: 0.35 });
    });
  },
  weed: (rng) => (k) => around(7, (angle, i) => k.put(leaf(0.1, -0.5, 0.5), i % 2 ? '#2fae7d' : '#5fd08a', [Math.cos(angle) * 0.1, 0, Math.sin(angle) * 0.1], [1, 1, 0.55 + rng.next() * 0.4], [-0.5, angle, 0], { sway: 0.85 })),
  starfish: (rng) => (k) => {
    const colour = rng.pick(['#ff7043', '#ffca3a', '#ff6fae']);
    k.put('bead', colour, [0, 0.05, 0], [0.13, 0.07, 0.13], [0, 0, 0], { shade: false });
    around(5, (angle) => k.put('cone', colour, [0, 0.045, 0], [0.09, 0.34, 0.06], [Math.PI / 2, angle, 0], { shade: false }));
  },
  shell: () => (k) => {
    k.put('bead', '#ffd9c2', [0, 0.08, 0], [0.15, 0.1, 0.13]);
    for (let i = 0; i < 4; i++) k.put('hoop', '#f29a86', [0.03 * i, 0.09 + i * 0.012, 0], [0.13 - i * 0.03, 0.12, 0.12 - i * 0.026], [0, 0, -0.5]);
  },
  chest: () => (k) => {
    k.put('box', '#9a5b2c', [0, 0, 0], [0.7, 0.32, 0.46]);
    k.put('tube', '#ad6a35', [-0.35, 0.36, -0.2], [0.24, 0.7, 0.24], [0, 0, -Math.PI / 2]);
    for (const x of [-0.27, 0, 0.27]) k.put('box', '#ffc940', [x - 0.03, 0, 0], [0.06, 0.34, 0.49]);
    k.put('ball', '#ffd65a', [0, 0.33, 0.06], [0.3, 0.12, 0.17], [0, 0, 0], { glow: 0.45 });
    k.put('bead', '#ff5d7a', [0.12, 0.45, 0.08], 0.06, [0, 0, 0], { glow: 0.3 });
    k.put('bead', '#59e0ff', [-0.1, 0.45, 0.1], 0.055, [0, 0, 0], { glow: 0.3 });
  },

  pine: (rng) => (k) => {
    k.put('taper', '#7a5138', [0, 0, 0], [0.1, 0.3, 0.1]);
    const green = rng.pick(['#2f7f78', '#3b8f86', '#2d6f86']);
    for (let i = 0; i < 4; i++) {
      const r = 0.52 - i * 0.115;
      k.put('cone', green, [0, 0.22 + i * 0.27, 0], [r, 0.46, r], [0, i, 0], { sway: 0.07 });
      k.put('cone', '#f7fcff', [0, 0.37 + i * 0.27, 0], [r * 0.76, 0.35, r * 0.76], [0, i, 0], { sway: 0.07, shade: false });
    }
  },
  ice: (rng) => (k) => {
    const blues = ['#9fe3ff', '#c9f2ff', '#7accf5'];
    around(6, (angle, i) => {
      const height = i ? 0.35 + rng.next() * 0.5 : 1.1;
      k.put('shard', blues[i % 3], i ? [Math.cos(angle) * 0.24, 0, Math.sin(angle) * 0.24] : [0, 0, 0], [0.16, height, 0.16], [Math.sin(angle) * (i ? 0.35 : 0.05), rng.next() * 3, -Math.cos(angle) * (i ? 0.35 : 0.05)], { glow: 0.16 });
    });
  },
  igloo: () => (k) => {
    k.put('dome', '#e8f6ff', [0, 0, 0], [0.82, 0.72, 0.82]);
    for (let i = 1; i < 4; i++) k.put('hoop', '#a9d4ee', [0, i * 0.19, 0], [0.83 * Math.cos(i * 0.27), 0.3, 0.83 * Math.cos(i * 0.27)]);
    k.put('dome', '#dff1fc', [0, 0, 0.78], [0.36, 0.42, 0.34]);
    k.put('dome', '#24507e', [0, 0, 0.92], [0.25, 0.32, 0.24], [0, 0, 0], { shade: false });
  },
  snowman: () => (k) => {
    k.put('ball', '#f7fbff', [0, 0.28, 0], 0.34);
    k.put('ball', '#ffffff', [0, 0.74, 0], 0.25);
    k.put('ball', '#ffffff', [0, 1.1, 0], 0.19);
    k.put('cone', '#ff8a2b', [0, 1.1, 0.16], [0.045, 0.24, 0.045], [Math.PI / 2, 0, 0]);
    for (const x of [-0.07, 0.07]) k.put('bead', '#1c2430', [x, 1.17, 0.16], 0.028);
    k.put('ring', '#ff5470', [0, 0.93, 0], [0.18, 0.24, 0.18]);
    k.put('tube', '#2c3550', [0, 1.24, 0], [0.24, 0.03, 0.24]);
    k.put('tube', '#2c3550', [0, 1.26, 0], [0.15, 0.2, 0.15]);
    for (const s of [-1, 1]) k.put('tube', '#7a5138', [s * 0.2, 0.78, 0], [0.02, 0.4, 0.02], [0, 0, -s * 1.1]);
  },
  drift: (rng) => (k) => {
    k.put('ball', '#f3f9ff', [0, 0, 0], [0.6, 0.2 + rng.next() * 0.1, 0.44]);
    k.put('ball', '#ffffff', [0.36, 0, 0.12], [0.36, 0.16, 0.3]);
  },

  crate: (rng) => (k) => {
    const box = (x, y, z, s, turn) => {
      k.put('box', '#d99a52', [x, y, z], s, [0, turn, 0]);
      k.put('box', '#b87434', [x, y + s * 0.08, z], [s * 1.03, s * 0.1, s * 1.03], [0, turn, 0]);
      k.put('box', '#f0b970', [x, y + s * 0.92, z], [s * 1.04, s * 0.1, s * 1.04], [0, turn, 0]);
      k.put('box', '#b87434', [x, y + s * 0.985, z], [s * 0.18, s * 0.05, s * 1.0], [0, turn + 0.78, 0]);
    };
    box(0, 0, 0, 0.56, 0.1);
    if (rng.chance(0.6)) box(0.04, 0.56, 0, 0.44, 0.5);
    box(0.62, 0, 0.1, 0.42, -0.3);
  },
  barrel: (rng) => (k) => {
    const colours = ['#e8503a', '#2fa3d9', '#58b84c', '#ffb52e'];
    const barrel = (x, z) => {
      const colour = rng.pick(colours);
      k.put('tube', colour, [x, 0, z], [0.22, 0.56, 0.22]);
      for (const y of [0.1, 0.44]) k.put('hoop', '#f4f1e6', [x, y, z], [0.22, 0.3, 0.22]);
      k.put('tube', '#dfe5ea', [x, 0.56, z], [0.17, 0.02, 0.17]);
      k.put('bead', '#59636e', [x + 0.09, 0.585, z], [0.035, 0.02, 0.035]);
    };
    barrel(0, 0); barrel(0.46, 0.14); if (rng.chance(0.5)) barrel(0.16, 0.44);
  },
  pipes: (rng) => (k) => {
    const colour = rng.pick(['#4cb8c4', '#f0704a', '#8a78e0']);
    k.put('tube', colour, [-0.7, 0.24, 0], [0.13, 1.4, 0.13], [0, 0, -Math.PI / 2]);
    k.put('ball', colour, [0.7, 0.24, 0], 0.15);
    k.put('tube', colour, [0.7, 0.24, 0], [0.13, 0.7, 0.13], [Math.PI / 2, 0, 0]);
    for (const x of [-0.68, -0.05, 0.52]) k.put('tube', '#f4f1e6', [x, 0.24, 0], [0.18, 0.09, 0.18], [0, 0, -Math.PI / 2]);
    k.put('ring', '#ff4f4f', [-0.35, 0.48, 0], [0.15, 0.16, 0.15]);
    k.put('tube', '#5a6472', [-0.35, 0.3, 0], [0.035, 0.2, 0.035]);
  },
  lamp: () => (k) => {
    k.put('tube', '#3b4354', [0, 0, 0], [0.2, 0.08, 0.2]);
    k.put('tube', '#4a5468', [0, 0, 0], [0.05, 1.1, 0.05]);
    k.put('ball', '#ffdf8a', [0, 1.18, 0], 0.16, [0, 0, 0], { glow: 1.3, shade: false });
    k.put('hoop', '#3b4354', [0, 1.18, 0], [0.17, 0.4, 0.17]);
  },
  cog: (rng) => (k) => {
    const colour = rng.pick(['#ffb52e', '#e8503a', '#6fc3d8']);
    k.put('tube', colour, [0, 0, 0], [0.5, 0.18, 0.5]);
    around(10, (angle) => k.put('box', colour, [Math.cos(angle) * 0.54, 0, Math.sin(angle) * 0.54], [0.2, 0.18, 0.15], [0, -angle, 0]));
    k.put('ring', '#ffffff', [0, 0.18, 0], [0.32, 0.16, 0.32]);
    k.put('tube', '#4a5468', [0, 0, 0], [0.13, 0.28, 0.13]);
  },
  pylon: () => (k) => {
    k.put('box', '#ff7a2b', [0, 0, 0], [0.34, 0.05, 0.34]);
    k.put('cone', '#ff7a2b', [0, 0.04, 0], [0.14, 0.44, 0.14]);
    k.put('taper', '#ffffff', [0, 0.16, 0], [0.11, 0.1, 0.11]);
  },

  spire: (rng) => (k) => around(5, (angle, i) => {
    const height = i ? 0.4 + rng.next() * 0.5 : 1.15;
    k.put('shard', i % 2 ? '#5a3c4c' : '#73495a', i ? [Math.cos(angle) * 0.3, -0.02, Math.sin(angle) * 0.3] : [0, -0.02, 0], [0.24, height, 0.24], [Math.sin(angle) * 0.18, rng.next() * 3, -Math.cos(angle) * 0.18]);
  }),
  cinder: () => (k) => {
    k.put(new THREE.CylinderGeometry(0.36, 1.15, 1.0, 14, 3, true).translate(0, 0.5, 0), '#6d4450', [0, 0, 0], 1);
    k.put('ring', '#8d5860', [0, 0.98, 0], [0.36, 0.42, 0.36]);
    k.put('disc', '#ffb13a', [0, 0.9, 0], 0.36, [0, 0, 0], { glow: 2, shade: false });
    around(4, (angle, i) => k.put(leaf(0.1, 0.95, 0.04), '#ff6a1f', [Math.cos(angle) * 0.34, 1.02, Math.sin(angle) * 0.34], [1, 1.02, 0.75 + (i % 2) * 0.14], [0, Math.PI / 2 - angle, 0], { glow: 1.6, shade: false }));
  },
  ember: (rng) => (k) => {
    const [a, b] = rng.pick([['#ff7a2b', '#ffd05c'], ['#ff4f6d', '#ff9ac0'], ['#c05cff', '#ecb8ff']]);
    around(6, (angle, i) => {
      const height = i ? 0.24 + rng.next() * 0.36 : 0.75;
      k.put('shard', i % 2 ? a : b, i ? [Math.cos(angle) * 0.17, 0, Math.sin(angle) * 0.17] : [0, 0, 0], [0.11, height, 0.11], [Math.sin(angle) * (i ? 0.45 : 0), rng.next() * 3, -Math.cos(angle) * (i ? 0.45 : 0)], { glow: 0.7 });
    });
  },
  snag: (rng) => (k) => {
    k.put('taper', '#4a3038', [0, 0, 0], [0.14, 0.95, 0.14]);
    around(5, (angle, i) => k.put('taper', '#5c3c44', [0, 0.45 + i * 0.1, 0], [0.05, 0.6 - i * 0.05, 0.05], [Math.sin(angle) * 0.9, 0, -Math.cos(angle) * 0.9]));
    around(6, () => k.put('bead', '#ff9a3c', [(rng.next() - 0.5) * 0.9, 0.7 + rng.next() * 0.35, (rng.next() - 0.5) * 0.9], 0.04, [0, 0, 0], { glow: 1.4, sway: 0.2 }));
  },

  crystal: (rng) => (k) => {
    const [a, b] = rng.pick([['#6ff0ff', '#c8fbff'], ['#b48bff', '#e9dcff'], ['#ff8be0', '#ffd8f5']]);
    around(6, (angle, i) => {
      const height = i ? 0.3 + rng.next() * 0.4 : 0.95;
      k.put('shard', i % 2 ? a : b, i ? [Math.cos(angle) * 0.2, 0, Math.sin(angle) * 0.2] : [0, 0, 0], [0.13, height, 0.13], [Math.sin(angle) * (i ? 0.4 : 0), rng.next() * 3, -Math.cos(angle) * (i ? 0.4 : 0)], { glow: 0.5 });
    });
  },
  rocket: () => (k) => {
    around(3, (angle) => k.put('box', '#ff5d5d', [Math.cos(angle) * 0.3, 0, Math.sin(angle) * 0.3], [0.32, 0.42, 0.07], [0, -angle, 0]));
    k.put('taper', '#8d96b4', [0, 0.05, 0], [0.22, 0.18, 0.22]);
    k.put('ball', '#f5f7ff', [0, 0.82, 0], [0.33, 0.7, 0.33]);
    k.put('cone', '#ff5d5d', [0, 1.22, 0], [0.225, 0.46, 0.225]);
    k.put('ball', '#5fd8ff', [0, 0.98, 0.25], [0.12, 0.12, 0.08], [0, 0, 0], { glow: 0.4 });
    k.put('ring', '#ffc940', [0, 0.98, 0.27], [0.12, 0.12, 0.12], [Math.PI / 2, 0, 0]);
  },
  base: () => (k) => {
    k.put('dome', '#eef1ff', [0, 0, 0], [0.7, 0.6, 0.7]);
    around(6, (angle) => k.put('ball', '#ffdf7a', [Math.cos(angle) * 0.6, 0.27, Math.sin(angle) * 0.6], 0.09, [0, 0, 0], { glow: 1 }));
    k.put('hoop', '#7f8cc8', [0, 0.02, 0], [0.74, 0.8, 0.74]);
    k.put('hoop', '#7f8cc8', [0, 0.45, 0], [0.49, 0.5, 0.49]);
    k.put('tube', '#8d96b4', [0, 0.58, 0], [0.025, 0.36, 0.025]);
    k.put('bead', '#ff5d5d', [0, 0.96, 0], 0.06, [0, 0, 0], { glow: 1.4 });
  },
  flag: () => (k) => {
    k.put('tube', '#e8ecff', [0, 0, 0], [0.025, 0.95, 0.025]);
    k.put('box', '#ff7ab8', [0.24, 0.62, 0], [0.44, 0.28, 0.02], [0, 0, 0], { sway: 0.06 });
    k.put('bead', '#fff3b0', [0.24, 0.76, 0], [0.09, 0.09, 0.03], [0, 0, 0], { sway: 0.06, glow: 0.4 });
  },
  planet: (rng, [a, b, ring]) => (k) => {
    k.put('ball', a, [0, 0, 0], 0.9, [0.3, 0, 0.4], { shade: false });
    for (const t of [-0.45, 0.1, 0.5]) k.put('hoop', b, [Math.sin(0.4) * -t * 0.9, t * 0.9 * Math.cos(0.4), 0], [0.9 * Math.sqrt(1 - t * t), 1.3, 0.9 * Math.sqrt(1 - t * t)], [0, 0, 0.4], { shade: false });
    if (ring) k.put('ring', ring, [0, 0, 0], [1.45, 0.14, 1.45], [0.35, 0, 0.4], { shade: false, glow: 0.12 });
  },
};

/* ---------- creatures passing by ---------- */

/* Each faces +z. */
const CRITTERS = {
  butterfly: (k, colour) => {
    k.put('bead', '#3a2b3f', [0, 0, 0], [0.03, 0.03, 0.12], [0, 0, 0], { shade: false });
    for (const s of [-1, 1]) {
      k.put('bead', colour, [s * 0.13, 0, 0.05], [0.13, 0.012, 0.11], [0, s * 0.3, 0], { flap: 0.7, shade: false });
      k.put('bead', colour, [s * 0.1, 0, -0.09], [0.09, 0.012, 0.08], [0, -s * 0.3, 0], { flap: 0.7, shade: false });
      k.put('bead', '#ffffff', [s * 0.17, 0.012, 0.06], [0.035, 0.008, 0.035], [0, 0, 0], { flap: 0.7, shade: false });
    }
  },
  fish: (k, colour) => {
    k.put('ball', colour, [0, 0, 0], [0.13, 0.15, 0.25], [0, 0, 0], { shade: false });
    k.put('hoop', '#ffffff', [0, 0, 0.05], [0.135, 0.8, 0.15], [Math.PI / 2, 0, 0], { shade: false });
    k.put('cone', colour, [0, 0, -0.38], [0.16, 0.2, 0.04], [Math.PI / 2, 0, Math.PI / 2], { shade: false });
    for (const s of [-1, 1]) {
      k.put('bead', '#ffffff', [s * 0.09, 0.07, 0.14], 0.045, [0, 0, 0], { shade: false });
      k.put('bead', '#14202c', [s * 0.105, 0.085, 0.16], 0.026, [0, 0, 0], { shade: false });
      k.put('bead', colour, [s * 0.15, -0.02, 0.0], [0.09, 0.015, 0.05], [0, 0, s * -0.3], { flap: 0.25, shade: false });
    }
  },
  penguin: (k) => {
    k.put('ball', '#26324a', [0, 0.22, 0], [0.16, 0.22, 0.15]);
    k.put('ball', '#ffffff', [0, 0.2, 0.05], [0.115, 0.17, 0.12], [0, 0, 0], { shade: false });
    k.put('ball', '#26324a', [0, 0.46, 0], 0.13);
    for (const s of [-1, 1]) {
      k.put('bead', '#ffffff', [s * 0.05, 0.49, 0.1], 0.036, [0, 0, 0], { shade: false });
      k.put('bead', '#10151f', [s * 0.05, 0.495, 0.128], 0.018, [0, 0, 0], { shade: false });
      k.put('ball', '#26324a', [s * 0.17, 0.25, 0], [0.03, 0.13, 0.07], [0, 0, s * 0.35]);
      k.put('bead', '#ff9a2b', [s * 0.07, 0.02, 0.06], [0.06, 0.025, 0.09], [0, 0, 0], { shade: false });
    }
    k.put('cone', '#ff9a2b', [0, 0.45, 0.1], [0.035, 0.11, 0.03], [Math.PI / 2, 0, 0], { shade: false });
  },
  cart: (k, colour) => {
    k.put('box', colour, [0, 0.06, 0], [0.62, 0.3, 0.5], [0, 0, 0], { shade: false });
    k.put('box', '#fff6e0', [0, 0.36, 0], [0.66, 0.05, 0.54], [0, 0, 0], { shade: false });
    k.put('box', '#ff5d7a', [0, 0.06, 0], [0.1, 0.36, 0.52], [0, 0, 0], { shade: false });
    k.put('ball', '#ff5d7a', [-0.09, 0.45, 0], [0.12, 0.06, 0.08], [0, 0, 0.5], { shade: false });
    k.put('ball', '#ff5d7a', [0.09, 0.45, 0], [0.12, 0.06, 0.08], [0, 0, -0.5], { shade: false });
  },
  phoenix: (k, colour) => {
    k.put('bead', colour, [0, 0, 0], [0.06, 0.06, 0.16], [0, 0, 0], { glow: 0.7, shade: false });
    for (const s of [-1, 1]) k.put(leaf(0.3, 0.1, 0.05), colour, [0, 0, 0.03], [0.32, 0.4, 0.34], [0, s * 1.75, 0], { flap: 0.6, glow: 0.8, shade: false });
    for (const x of [-0.05, 0, 0.05]) k.put(leaf(0.12, 0, 0), '#ffd05c', [x, 0, -0.1], [0.3, 0.3, 0.34], [0, Math.PI + x * 6, 0], { glow: 1.1, shade: false });
  },
  ufo: (k, colour) => {
    k.put('ball', '#c9d2f0', [0, 0, 0], [0.32, 0.08, 0.32], [0, 0, 0], { shade: false });
    k.put('dome', colour, [0, 0.03, 0], [0.16, 0.17, 0.16], [0, 0, 0], { glow: 0.5, shade: false });
    around(8, (angle, i) => k.put('bead', i % 2 ? '#ffdf7a' : '#ff7ab8', [Math.cos(angle) * 0.25, 0.05, Math.sin(angle) * 0.25], 0.032, [0, 0, 0], { glow: 1.5, shade: false }));
  },
};

/* What stands where. `edge` props keep near the board and stay low, `far`
   ones fill the rest; `set` pieces have a place of their own. `gang` is the
   passing creature: its colours, height, how it travels and how fast. */
const WORLDS = {
  jungle: {
    edge: ['flower', 'flower', 'mushroom', 'fern', 'stone', 'flower'], far: ['palm', 'tree', 'bush', 'fern', 'bigleaf', 'tree', 'bush', 'palm', 'flower', 'mushroom'],
    set: [['log', -5.3, 1.7, 1, 0.5]], wet: (x, z) => Math.abs(x - 6.3 - Math.sin(z * 0.55) * 0.8) < 1.15 || Math.hypot(x - 6, z - 4.6) < 1.9,
    gang: { kind: 'butterfly', colours: ['#ffb02e', '#ff6fb5', '#6fd6ff'], count: 9, height: 1.3, size: 1.25, speed: 0.16, path: 'flutter' },
  },
  ocean: {
    edge: ['starfish', 'shell', 'anemone', 'weed', 'starfish'], far: ['coral', 'weed', 'brain', 'anemone', 'coral', 'weed', 'stone'], stone: ['#7d8fb0', '#647a9c'],
    set: [['chest', -4.9, 2.1, 1.1, 0.5]],
    gang: { kind: 'fish', colours: ['#ff9a3c', '#ffd23f', '#5fe0ff', '#ff6f9d'], count: 14, height: 1.0, size: 1.15, speed: 0.13, path: 'school' },
  },
  arctic: {
    edge: ['drift', 'ice', 'stone', 'drift'], far: ['pine', 'pine', 'ice', 'drift', 'pine'], stone: ['#a9bccf', '#dcebf7'],
    set: [['igloo', -5.4, -1.0, 1.1, 0.7], ['snowman', 4.9, -1.7, 1, -0.4]],
    gang: { kind: 'penguin', colours: ['#ffffff'], count: 6, height: 0, size: 1.05, speed: 0.05, path: 'march' },
  },
  industrial: {
    edge: ['pylon', 'pylon', 'barrel'], far: ['crate', 'barrel', 'pipes', 'lamp', 'cog', 'crate', 'cog'],
    set: [], wet: (x) => Math.abs(Math.abs(x) - 5.7) < 1.25,
    gang: { kind: 'cart', colours: ['#59c3ff', '#ffc940', '#8fe36b', '#ff9ad0'], count: 12, height: 0.05, size: 1, speed: 0.31, path: 'belt' },
  },
  volcano: {
    edge: ['ember', 'stone', 'stone', 'ember'], far: ['spire', 'ember', 'snag', 'spire', 'stone'], stone: ['#7a4c58', '#5d3a48'],
    set: [['cinder', -5.6, -2.3, 1.35, 0], ['cinder', 6.1, -2.4, 1, 1]],
    gang: { kind: 'phoenix', colours: ['#ff7a2b', '#ff4f5e'], count: 6, height: 1.7, size: 1.2, speed: 0.12, path: 'flutter' },
  },
  moon: {
    edge: ['crystal', 'stone', 'stone'], far: ['crystal', 'stone', 'crystal', 'stone', 'flag'], stone: ['#a7a3c8', '#8985ad'], reach: 6.6,
    set: [['rocket', 5.1, -1.8, 1.15, -0.3], ['base', -5.0, 0.9, 1.05, 0.4], ['planet', -9.4, -4.6, 1.5, 0, ['#ff9a5c', '#ffd09a', '#ffe3b0']], ['planet', 9.2, 3.6, 1.1, 0, ['#4fc3ff', '#8ff0c8', null]]],
    gang: { kind: 'ufo', colours: ['#7dffb0', '#ff8be0', '#6ff0ff'], count: 4, height: 1.9, size: 1.1, speed: 0.1, path: 'flutter' },
  },
};

function furnish(kit, name, rng, sparse) {
  const world = WORLDS[name];
  // Room for the buddy, who stands on the right or behind the board.
  const taken = [[4.1, 1.2, 1.35], [2.2, -3.9, 0.75]];
  const stand = (kind, x, z, scale, turn, options) => {
    const height = { palm: 1.6, tree: 1.4, pine: 1.3, ice: 1, spire: 1, cinder: 1, rocket: 1.5, snowman: 1.2, lamp: 1.1, crate: 0.8 }[kind] || 0.45;
    kit.stand(x, z, scale, turn, height, PROPS[kind](rng, options));
  };
  for (const [kind, x, z, scale, turn, options] of world.set) { stand(kind, x, z, scale, turn, options); taken.push([x, z, 1.15 * scale]); }
  const settle = (x, z, room) => {
    if (world.wet?.(x, z)) return false;
    for (const [tx, tz, r] of taken) if (Math.hypot(tx - x, tz - z) < r + room) return false;
    taken.push([x, z, room]);
    return true;
  };
  const gap = (x, z) => Math.hypot(Math.max(0, Math.abs(x) - 3), Math.max(0, Math.abs(z) - 3));
  const spread = (kinds, tries, near, far, room, size) => {
    let next = rng.int(kinds.length);
    for (let i = 0; i < tries; i++) {
      const x = (rng.next() * 2 - 1) * 10.5, z = (rng.next() * 2 - 1) * 8.5, away = gap(x, z);
      if (z > 3 && Math.abs(x) < 4.6 && away < 2 && near > 1) continue; // it would lean over the board
      if (away < near || away > far || (world.reach && Math.max(Math.abs(x), Math.abs(z)) > world.reach)) continue;
      const scale = size[0] + rng.next() * (size[1] - size[0]);
      if (!settle(x, z, room * scale)) continue;
      const kind = kinds[next++ % kinds.length];
      stand(kind, x, z, scale, rng.next() * TAU, kind === 'stone' ? world.stone : undefined);
    }
  };
  spread(world.far, sparse ? 220 : 420, 1.05, 7, 0.52, [0.8, 1.3]);
  spread(world.edge, sparse ? 160 : 320, 0.42, 6, 0.24, [0.6, 0.95]);
}

/* What stands on a missing cell of a board, low enough to see past. */
const OBSTACLES = {
  jungle: ['bush', 'mushroom', 'bush', 'stone'], ocean: ['coral', 'brain', 'anemone', 'coral'], arctic: ['ice', 'snowman', 'drift', 'ice'],
  industrial: ['cog', 'barrel', 'pylon', 'cog'], volcano: ['ember', 'spire', 'ember', 'stone'], moon: ['crystal', 'crystal', 'stone', 'crystal'],
};
const OBSTACLE_SIZE = { bush: 0.75, mushroom: 1.05, stone: 0.95, coral: 0.5, brain: 0.9, anemone: 0.85, ice: 0.62, snowman: 0.62, drift: 0.5, cog: 0.62, barrel: 0.62, pylon: 1.1, ember: 0.8, spire: 0.6, crystal: 0.72 };
export function obstacleGeometry(world, places) {
  const kit = createKit(), rng = createRng(`obstacles:${world}`);
  places.forEach(([x, z], i) => {
    const kinds = OBSTACLES[world], kind = kinds[i % kinds.length];
    kit.stand(x, z, OBSTACLE_SIZE[kind], kind === 'snowman' ? 0 : rng.next() * TAU, 0.6, PROPS[kind](rng, kind === 'stone' ? WORLDS[world].stone : undefined));
  });
  return kit.geometry();
}

/* Where the `i`th creature is at `time`; writes position and heading. */
function travel(gang, i, time, out) {
  const own = i * 2.399, t = time * gang.speed;
  if (gang.path === 'belt') {
    const side = i % 2 ? 1 : -1, lane = Math.floor(i / 2) * (18 / (gang.count / 2));
    out.set(side * 5.7, gang.height, side * ((((lane + time * gang.speed) % 18) + 18) % 18 - 9), side > 0 ? 0 : Math.PI);
  } else if (gang.path === 'march') {
    const a = t + i * 0.13, r = 1 + Math.sin(a * 3) * 0.05;
    const at = (u) => [Math.cos(u) * 6.3 * r, Math.sin(u) * 4.6 * r];
    const [x, z] = at(a), [x2, z2] = at(a + 0.01);
    out.set(x, Math.abs(Math.sin(time * 5 + own)) * 0.05, z, Math.atan2(x2 - x, z2 - z));
  } else if (gang.path === 'school') {
    const group = i % 3, direction = group === 1 ? -1 : 1, a = direction * (t + group * 2.1) + Math.floor(i / 3) * 0.16 * direction;
    const rx = 5.4 + group * 0.8 + Math.sin(own) * 0.35, rz = 4.3 + group * 0.5 + Math.cos(own) * 0.3;
    out.set(Math.cos(a) * rx, gang.height + Math.sin(time * 0.7 + own) * 0.25, Math.sin(a) * rz, Math.atan2(-Math.sin(a) * rx * direction, Math.cos(a) * rz * direction));
  } else {
    // A wandering loop round the table that never crosses the board.
    const at = (u) => {
      const a = u + own, r = 1 + Math.sin(u * 2.7 + own * 3) * 0.16;
      return [Math.cos(a) * 5.7 * r, Math.sin(a) * 4.7 * r];
    };
    const [x, z] = at(t), [x2, z2] = at(t + 0.02);
    out.set(x, gang.height + Math.sin(time * 1.3 + own) * 0.3, z, Math.atan2(x2 - x, z2 - z));
  }
}

/* The shadows of the props, drawn once from above into a texture that the
   ground reads. They never move, so they never cost anything again. Red is
   the shadow in the sunlight, green the dimness close round a prop. */
function bakeShadows(renderer, geometry, light) {
  const sharp = new THREE.WebGLRenderTarget(1024, 1024, { samples: 4, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const target = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const flat = { depthTest: false, depthWrite: false, toneMapped: false };
  // Every point slides down the light onto the ground, or straight down.
  const cast = (slope, colour) => new THREE.ShaderMaterial({
    uniforms: { uSlope: { value: slope } },
    vertexShader: 'uniform vec2 uSlope;\nvarying float vHigh;\nvoid main() { vHigh = position.y; vec2 at = position.xz - uSlope * max(0.0, position.y); gl_Position = vec4(at / 12.0, 0.0, 1.0); }',
    fragmentShader: `varying float vHigh;\nvoid main() { gl_FragColor = vec4(${colour}, 0.0, 1.0); }`,
    side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, ...flat,
  });
  const soften = new THREE.ShaderMaterial({
    uniforms: { uSharp: { value: sharp.texture } },
    vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
uniform sampler2D uSharp;
varying vec2 vUv;
void main() {
  float shadow = 0.0, dim = 0.0, weight = 0.0;
  for (int i = 0; i < 24; i++) {
    float r = sqrt((float(i) + 0.5) / 24.0), a = float(i) * 2.399963, w = exp(-r * r * 2.0);
    vec2 to = vec2(cos(a), sin(a)) * r;
    shadow += w * textureLod(uSharp, vUv + to * 0.0035, 0.0).r;
    dim += w * textureLod(uSharp, vUv + to * 0.02, 3.0).g;
    weight += w;
  }
  gl_FragColor = vec4(shadow / weight, dim / weight, 0.0, 1.0);
}`,
    ...flat,
  });
  const materials = [cast(new THREE.Vector2(light.x / light.y, light.z / light.y), '1.0, 0.0'), cast(new THREE.Vector2(), '0.0, clamp(1.2 - vHigh, 0.0, 1.0)'), soften];
  const quad = new THREE.PlaneGeometry(2, 2);
  const props = new THREE.Scene(), screen = new THREE.Scene(), camera = new THREE.Camera();
  for (const material of materials) {
    const mesh = new THREE.Mesh(material === soften ? quad : geometry, material);
    mesh.frustumCulled = false;
    (material === soften ? screen : props).add(mesh);
  }
  const before = renderer.getRenderTarget();
  const colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  const shadows = renderer.shadowMap.needsUpdate;
  renderer.setClearColor('#000000', 1);
  for (const [to, scene] of [[sharp, props], [target, screen]]) {
    renderer.setRenderTarget(to);
    renderer.clear();
    renderer.render(scene, camera);
  }
  renderer.setRenderTarget(before);
  renderer.setClearColor(colour, alpha);
  renderer.shadowMap.needsUpdate = shadows;
  for (const material of materials) material.dispose();
  quad.dispose();
  sharp.dispose();
  return target;
}

const FRIGHT = 1.6;

/* Build one world. `group` belongs on the table with y = 0 at the ground. */
export function createScenery(renderer, name, { light, sparse = false, reduced = false }) {
  const world = WORLDS[name], ground = PAINTS[name], rng = createRng(`world:${name}`);
  const group = new THREE.Group();
  const time = { value: 0 };
  const clay = clayMaterial(time);

  const kit = createKit({ fine: !sparse });
  furnish(kit, name, rng, sparse);
  const props = new THREE.Mesh(kit.geometry(), clay);
  props.name = 'props';
  props.frustumCulled = false;
  group.add(props);
  const shadows = bakeShadows(renderer, props.geometry, light);

  const paint = new THREE.ShaderMaterial({
    vertexShader: GROUND_VERTEX,
    fragmentShader: GROUND_FRAGMENT.replace('PAINT', () => ground.paint).replace('SHADOW_TINT', ground.shadow),
    uniforms: {
      uNoise: { value: noiseTexture() }, uShadow: { value: shadows.texture }, uTime: time,
      uPulse: { value: 0 }, uPulseColour: { value: new THREE.Color() }, uPulseAt: { value: new THREE.Vector2() },
    },
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 70).rotateX(-Math.PI / 2), paint);
  floor.name = 'ground';
  // After the board, so the depth test spares the shader what the board covers.
  floor.renderOrder = 10;
  group.add(floor);

  // One instanced mesh for each colour of the passing creatures.
  const { gang } = world, count = sparse ? Math.ceil(gang.count * 0.7) : gang.count;
  const flocks = gang.colours.map((colour, k) => {
    const members = Array.from({ length: count }, (_, i) => i).filter((i) => i % gang.colours.length === k);
    const body = createKit();
    CRITTERS[gang.kind](body, colour);
    const mesh = new THREE.InstancedMesh(body.geometry(), clay, members.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return { mesh, members };
  });
  const dummy = new THREE.Object3D(), place = new THREE.Vector4();
  // When each creature last took fright, and which way it ran.
  const frights = Array.from({ length: count }, () => ({ at: -9, x: 0, z: 0 }));
  /* Where a creature is, running away included. */
  function locate(member, now) {
    travel(gang, member, now, place);
    const fright = frights[member], p = (now - fright.at) / FRIGHT;
    if (p >= 1) return;
    const away = Math.sin(p * Math.PI) * 1.4;
    place.x += fright.x * away;
    place.z += fright.z * away;
    place.y += Math.abs(Math.sin(p * Math.PI * 3)) * (1 - p) * 0.6;
    place.w += Math.sin(p * Math.PI) * 2.4;
  }
  function update(now) {
    time.value = now;
    for (const { mesh, members } of flocks) {
      members.forEach((member, slot) => {
        locate(member, now);
        dummy.position.set(place.x, place.y, place.z);
        dummy.rotation.set(0, place.w, gang.path === 'march' ? Math.sin(now * 5 + member * 2.4) * 0.12 : 0);
        dummy.scale.setScalar(gang.size);
        dummy.updateMatrix();
        mesh.setMatrixAt(slot, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  update(reduced ? 4 : 0);

  return {
    group, update,
    /* The height the creatures move at. */
    height: gang.height,
    /* A tap on the ground: the creatures near it scatter. True when it was
       right on one of them. */
    scare(x, z) {
      let hit = false;
      for (let i = 0; i < count; i++) {
        locate(i, time.value);
        const dx = place.x - x, dz = place.z - z, distance = Math.hypot(dx, dz);
        hit ||= distance < 0.7;
        if (distance > 1.7 || time.value - frights[i].at < FRIGHT) continue;
        Object.assign(frights[i], { at: time.value, x: dx / (distance || 1), z: dz / (distance || 1) });
      }
      return hit;
    },
    pulse(x, z, colour) { paint.uniforms.uPulseAt.value.set(x, z); paint.uniforms.uPulseColour.value.copy(colour); },
    set glow(value) { paint.uniforms.uPulse.value = value; },
    dispose() {
      shadows.dispose();
      paint.dispose();
      clay.dispose();
      floor.geometry.dispose();
      props.geometry.dispose();
      for (const { mesh } of flocks) { mesh.geometry.dispose(); mesh.dispose(); }
    },
  };
}
