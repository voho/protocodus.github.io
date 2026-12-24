/* Ice tunnels: a hole through a wall of old glacier ice, standing across the
   groomed piste with the racing line running through the middle of it.

   Each stands in one gap between two gates, clear of the kickers and pipes
   (a rail gives way to it: see rails.js), and leaves room inside the groomed edge to go round. The
   light in it is painted once when it is built: blue where the ice is thick,
   pale towards the mouths and under the holes in the roof, and warm at night
   round a string of lanterns. */

import { TERRAIN, RENDER } from './config.js';
import { getWorldSeed, hash2, noise2 } from './noise.js';
import { corridorHalfAt, gateSlotsIn, guideAt, heightAt, sideHitsIn } from './terrain.js';
import { builtIn } from './bigair.js';
import { compose, unbuilt } from './geom.js';

export const TUNNEL = {
  first: 1250,        // metres down the hill the first stretch that may hold one starts
  every: 2400,
  length: [62, 92],
  half: 7,            // inside, at the snow
  height: 7.4,        // inside, over the middle
  outer: 9.6,         // half-width of the whole thing
  thick: 1.5,         // of its roof
  body: 0.55,         // how near a rider's middle gets to the ice
  head: 1.9,
  behind: 110,
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

const slots = [];
const found = [];
const cache = new Map();
let cacheSeed = NaN;

// A natural kicker is all right a few metres off, and not under the ice
function besideHit(z0, z1) {
  sideHitsIn(z1 - 20, z0 + 60, found);
  return found.some((hit) => Math.abs(hit.x - guideAt(hit.z)) < TUNNEL.outer + hit.halfWidth);
}

function gapFor(k) {
  const gates = TERRAIN.guide.every;
  const from = Math.ceil((TUNNEL.first + k * TUNNEL.every) / gates);
  const tries = 12;
  const start = Math.floor(hash2(k, 911, 1) * tries);
  for (let i = 0; i < tries; i++) {
    const g = from + (start + i) % tries;
    gateSlotsIn(-(g + 2) * gates, -g * gates, slots);
    if (slots.length < 2) continue;
    const room = slots[0].z - slots[1].z - 24;
    const length = Math.min(room, lerp(...TUNNEL.length, hash2(k, 911, 2)));
    if (length < TUNNEL.length[0]) continue;
    const z0 = slots[0].z - 12 - (room - length) / 2;
    const z1 = z0 - length;
    // Nobody lands on it, and nothing else stands in it
    if (builtIn(z1 - 40, z0 + 150) || besideHit(z0, z1)) continue;
    let fits = true;
    for (let z = z0; z >= z1; z -= 10) {
      // …and there is a way round, inside the groomed edge
      if (corridorHalfAt(z) < TUNNEL.outer + 5) fits = false;
    }
    if (fits) return { k, z0, z1, length };
  }
  return null;
}

export function tunnelIn(k) {
  if (k < 0) return null;
  if (cacheSeed !== getWorldSeed()) {
    cache.clear();
    cacheSeed = getWorldSeed();
  }
  if (!cache.has(k)) cache.set(k, gapFor(k));
  return cache.get(k);
}

/* The tunnel any part of which lies inside [zLo, zHi), or null. */
export function tunnelNear(zLo, zHi) {
  const k = Math.floor((-zHi - TUNNEL.first) / TUNNEL.every);
  for (let i = k; i <= (-zLo - TUNNEL.first) / TUNNEL.every; i++) {
    const t = tunnelIn(i);
    if (t && t.z1 < zHi && t.z0 >= zLo) return t;
  }
  return null;
}

// The inside, as a height over the snow at `dx` from the middle and back
export const roofAt = (dx) => TUNNEL.height * Math.max(0, 1 - Math.abs(dx / TUNNEL.half) ** 2.6) ** 0.6;
export const wallAt = (h) => TUNNEL.half * Math.max(0, 1 - clamp01(h / TUNNEL.height) ** (1 / 0.6)) ** (1 / 2.6);

/* Keeping the rider and the lens on their own side of the ice. No drawing. */
export function createTunnelRule(on) {
  let side = null;           // 'in', 'out' or 'over' while alongside one
  let hall = null;
  let whole = false;
  let touching = false;

  function reset() { side = null; hall = null; touching = false; }

  function step(prev, rider) {
    const { pos, vel } = rider;
    const t = tunnelNear(pos.z - 0.01, pos.z + 0.01);
    if (!t) {
      if (side === 'in' && whole && hall && pos.z <= hall.z1 && rider.state !== 'fall') on.through(hall);
      if (side) reset();
      return;
    }
    const centre = guideAt(pos.z);
    const dx = pos.x - centre;
    const ground = heightAt(pos.x, pos.z);
    const h = pos.y - ground;
    if (!side) {
      hall = t;
      whole = prev.z >= t.z0;
      if (h > TUNNEL.height + TUNNEL.thick - 0.5) side = 'over';
      else if (Math.abs(dx) < TUNNEL.half - 0.35) side = 'in';
      else if (Math.abs(dx) > TUNNEL.outer) side = 'out';
      else {
        // Square into the end of the wall
        side = Math.abs(dx) < (TUNNEL.half + TUNNEL.outer) / 2 ? 'in' : 'out';
        whole = false;
        if (prev.z >= t.z0 && rider.state !== 'fall' && !(rider.grace > 0)) on.mouth(rider);
      }
      if (side === 'in' && whole) on.enter(t);
    }
    if (side === 'over') {
      // Coming down on it, they come down through it
      if (h < TUNNEL.height) side = Math.abs(dx) < TUNNEL.half ? 'in' : 'out';
      return;
    }
    const away = Math.sign(dx) || 1;
    // The wall follows the line, so only the speed across the line is its own
    const drift = vel.x - (guideAt(pos.z - 1) - centre) * -vel.z;
    let hit = 0;
    if (side === 'in') {
      const limit = Math.max(1, wallAt(h + TUNNEL.head * 0.6) - TUNNEL.body);
      if (Math.abs(dx) > limit) {
        pos.x = centre + away * limit;
        if (drift * away > 0) { hit = drift * away; vel.x -= drift * 1.2; }
      }
      const roof = Math.max(0.2, roofAt(pos.x - centre) - TUNNEL.head);
      if (h > roof) {
        pos.y = ground + roof;
        vel.y = Math.min(vel.y, 0);
      }
    } else if (Math.abs(dx) < TUNNEL.outer + TUNNEL.body) {
      pos.x = centre + away * (TUNNEL.outer + TUNNEL.body);
      if (drift * away < 0) { hit = -drift * away; vel.x -= drift * 1.2; }
    }
    if (hit > 1.5 && !touching) on.wall(rider, side === 'in' ? away : -away, hit);
    touching = hit > 0;
  }

  /* The lens follows the rider through, not through the ice. */
  function frame(eye) {
    if (side !== 'in' && side !== 'out') return;
    if (!tunnelNear(eye.z - 0.01, eye.z + 0.01)) return;
    const centre = guideAt(eye.z);
    const dx = eye.x - centre;
    const away = Math.sign(dx) || 1;
    if (side === 'in') {
      if (Math.abs(dx) > TUNNEL.half - 1.5) eye.x = centre + away * (TUNNEL.half - 1.5);
      eye.y = Math.min(eye.y, heightAt(eye.x, eye.z) + roofAt(eye.x - centre) - 0.8);
    } else if (Math.abs(dx) < TUNNEL.outer + 0.8) eye.x = centre + away * (TUNNEL.outer + 0.8);
  }

  return { step, frame, reset, get side() { return side; } };
}

/* Scalloped ice: the dimples melting air leaves, each a soft bowl with the
   light caught along its upper edge, and air trapped deeper in. */
function iceTexture(THREE) {
  const N = 256;
  const bowls = (cells, seed) => {
    const points = [];
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        points.push([i + 0.1 + 0.8 * hash2(i, j, seed), j + 0.1 + 0.8 * hash2(i, j, seed + 1), hash2(i, j, seed + 2)]);
      }
    }
    // How high on the rim (x, y) is, and how far it faces up, summed softly
    // over the bowls round it so that no edge is a line
    return (x, y) => {
      let sum = 0;
      let near = 0;
      let face = 0;
      let tone = 0;
      for (const [px, py, t] of points) {
        let dx = px - x * cells;
        let dy = py - y * cells;
        if (dx > cells / 2) dx -= cells; else if (dx < -cells / 2) dx += cells;
        if (dy > cells / 2) dy -= cells; else if (dy < -cells / 2) dy += cells;
        const d = Math.hypot(dx, dy * 1.3);
        const w = Math.exp(-7 * d);
        sum += w;
        near += w * d;
        face += w * dy;
        tone += w * t;
      }
      return [near / sum, face / sum, tone / sum];
    };
  };
  const wide = bowls(5, 71);
  const fine = bowls(13, 81);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = N;
  const c = canvas.getContext('2d');
  const img = c.createImageData(N, N);
  const wave = Math.PI * 2 / N;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = (x / N + 0.018 * Math.sin(y * wave * 3) + 1) % 1;
      const v = (y / N + 0.018 * Math.sin(x * wave * 2) + 1) % 1;
      const [a, up, tone] = wide(u, v);
      const [b, lift] = fine(u, v);
      const rim = clamp01((a - 0.30) / 0.38);
      const k = 0.62 + 0.10 * (tone - 0.5) - up * 0.26 + rim ** 2 * 0.17
        - lift * 0.14 + clamp01((b - 0.36) / 0.3) ** 2 * 0.07
        + (hash2(x, y, 91) > 0.997 ? 0.16 : 0);
      const o = (y * N + x) * 4;
      img.data[o] = 255 * clamp01(k * 0.95);
      img.data[o + 1] = 255 * clamp01(k);
      img.data[o + 2] = 255 * clamp01(k * 1.03);
      img.data[o + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

const AROUND = 40;           // faces from one foot over the roof to the other
const SKY = [0.36, 0.70];    // where along it the holes in the roof are

/* Everything about one tunnel, worked out from its place on the hill. It and
   `build` are taken a slice a frame: in one go they cost a dropped frame. */
function* shape(t) {
  const rings = Math.round(t.length);
  const row = AROUND + 1;
  const inner = new Float32Array((rings + 1) * row * 3);
  const outer = new Float32Array(inner.length);
  const uv = new Float32Array((rings + 1) * row * 2);
  const holes = SKY.map((s, i) => ({
    j: Math.round(rings * s), i: AROUND / 2 + (i ? -3 : 3), dj: 3, di: 3,
  }));
  const open = (i, j) => holes.some((o) => i >= o.i - o.di && i < o.i + o.di && j >= o.j - o.dj && j < o.j + o.dj);
  for (let j = 0, o = 0, p = 0; j <= rings; j++) {
    if (j % 10 === 9) yield;
    for (let i = 0; i <= AROUND; i++, o += 3, p += 2) {
      let ii = i;
      let jj = j;
      for (const h of holes) {
        // The square of missing faces, drawn in to a round hole
        const a = (i - h.i) / h.di;
        const b = (j - h.j) / h.dj;
        if (Math.max(Math.abs(a), Math.abs(b)) !== 1) continue;
        const r = Math.hypot(a, b);
        ii = h.i + a / r * h.di;
        jj = h.j + b / r * h.dj;
      }
      const z = t.z0 - jj * t.length / rings;
      const x0 = guideAt(z);
      const a = Math.PI * ii / AROUND;
      const c = -Math.cos(a);
      const s = Math.sin(a);
      const across = Math.sign(c) * Math.abs(c) ** 0.72;
      const lump = noise2(ii * 0.32, jj * 0.22, 31) - 0.5;
      const big = noise2(ii * 0.14 + 9, jj * 0.09, 32) - 0.5;
      const x = across * TUNNEL.half + c * lump * 0.7;
      inner[o] = x0 + x;
      inner[o + 1] = heightAt(x0 + x, z) + roofAt(across * TUNNEL.half) + s * lump * 0.7 - 0.5 * (1 - s) ** 4;
      inner[o + 2] = z;
      // Its ends lean back, and it swells between them
      const end = Math.min(jj, rings - jj);
      const swell = smooth(clamp01(end / 9));
      const lean = (1 - swell) * 1.1 * s * (jj < rings / 2 ? -1 : 1);
      const ox = across * (TUNNEL.outer - 0.7 + swell * 0.7) + c * big * 1.3;
      outer[o] = x0 + ox;
      outer[o + 1] = heightAt(x0 + ox, z) + s ** 0.74 * (TUNNEL.height + TUNNEL.thick * (0.55 + 0.45 * swell) + big * 2.2)
        - 0.9 * (1 - s) ** 6;
      outer[o + 2] = z + lean;
      uv[p] = ii * 0.13;
      uv[p + 1] = jj * 0.25;
    }
  }
  const inFaces = [];
  const outFaces = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < AROUND; i++) {
      if (open(i, j)) continue;
      const a = j * row + i;
      inFaces.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
      outFaces.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  }
  return { rings, row, inner, outer, uv, holes, inFaces, outFaces };
}

export function createIceTunnel(THREE, shading, on) {
  const group = new THREE.Group();
  group.name = 'ice-tunnel';
  const rule = createTunnelRule(on);

  const ice = shading.apply(new THREE.MeshBasicMaterial({
    vertexColors: true, map: iceTexture(THREE), side: THREE.DoubleSide,
  }));
  const clear = shading.apply(new THREE.MeshBasicMaterial({ vertexColors: true }));
  // An open shell: its one face has to cast, whichever way it looks
  const snow = shading.apply(new THREE.MeshLambertMaterial({ vertexColors: true, shadowSide: THREE.DoubleSide }));
  const light = (opts) => shading.apply(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, ...opts,
  }), { fog: false });
  const added = {
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  };
  const warm = light({ ...added, side: THREE.DoubleSide });
  // A shaft is brightest through its middle, so it has no outline
  const beam = new THREE.ShaderMaterial({
    uniforms: { uDay: { value: 0 } },
    vertexShader: `
      attribute vec3 color; varying vec3 vC; varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal; vV = -mv.xyz; vC = color;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uDay; varying vec3 vC; varying vec3 vN; varying vec3 vV;
      void main() {
        float face = abs(dot(normalize(vN), normalize(vV)));
        gl_FragColor = vec4(vC * uDay * face * face * face * smoothstep(1.0, 6.0, length(vV)), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const tint = light({ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const bulb = new THREE.MeshBasicMaterial({ color: '#000000' });

  const mesh = (name, material, order = 0) => {
    const m = new THREE.Mesh(unbuilt(THREE, { normal: 3, color: name === 'floor' ? 4 : 3 }), material);
    m.name = `ice-tunnel-${name}`;
    m.renderOrder = order;
    group.add(m);
    return m;
  };
  const inside = mesh('inside', ice);
  const outside = mesh('outside', snow);
  const spikes = mesh('icicles', clear);
  const floor = mesh('floor', tint, 1);
  const glow = mesh('glow', warm, 2);
  const beams = mesh('beams', beam, 3);
  const lanterns = mesh('lanterns', bulb);
  outside.castShadow = outside.receiveShadow = true;
  group.visible = false;

  const spike = new THREE.ConeGeometry(1, 1, 5, 1, true);
  spike.rotateX(Math.PI);
  spike.translate(0, -0.5, 0);
  const lamp = new THREE.SphereGeometry(0.11, 6, 5);
  let here = null;           // the one in range
  let work = null;           // …and what is left of building it
  const daylight = new THREE.Color();
  const moonlight = new THREE.Color('#5f86c4');

  function fill(target, positions, colours, index, uv = null, size = 3) {
    target.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colours, size));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    target.geometry = g;
  }

  function* build(t) {
    const s = yield* shape(t);
    yield;
    const { rings, row, inner, outer, holes } = s;
    const n = (rings + 1) * row;
    const tops = holes.map((h) => {
      const o = (h.j * row + h.i) * 3;
      return [inner[o], inner[o + 1], inner[o + 2]];
    });
    const bulbs = [];
    for (let j = 5; j < rings - 2; j += 8) {
      for (const i of [5, AROUND - 5]) {
        const o = (j * row + i) * 3;
        const x0 = guideAt(inner[o + 2]);
        bulbs.push([x0 + (inner[o] - x0) * 0.95, inner[o + 1], inner[o + 2]]);
      }
    }
    // Daylight that has got this far in, by the mouths and by the holes
    const lit = (x, y, z) => {
      const end = Math.min(t.z0 - z, z - t.z1);
      let l = 0.10 + 0.75 * Math.exp(-Math.max(0, end) / 7);
      for (const p of tops) l += 0.75 * Math.exp(-Math.hypot(x - p[0], (y - p[1]) * 0.55, z - p[2]) / 3.6);
      return l;
    };
    const lampAt = (x, y, z) => {
      let l = 0;
      for (const b of bulbs) l += 1 / (1 + ((x - b[0]) ** 2 + (y - b[1]) ** 2 + (z - b[2]) ** 2) * 1.3);
      return Math.min(1, l);
    };
    const hue = (l, out) => {
      const k = clamp01(l);
      out.push(lerp(0.012, 0.72, k ** 1.7), lerp(0.13, 0.95, k ** 1.05), lerp(0.34, 1.08, k ** 0.75));
    };

    const colour = [];
    const lamps = [];
    const white = [];
    for (let v = 0; v < n; v++) {
      if (v % 1000 === 999) yield;
      const [x, y, z] = [inner[v * 3], inner[v * 3 + 1], inner[v * 3 + 2]];
      const band = 0.72 + 0.56 * noise2(v % row * 0.09, Math.floor(v / row) * 0.16, 33);
      hue(lit(x, y, z) * band, colour);
      const w = lampAt(x, y, z);
      lamps.push(w * 0.95, w * 0.50, w * 0.17);
      // Snow on top; bare ice where it is steep, and round the mouths
      const i = v % row;
      const j = Math.floor(v / row);
      const top = Math.sin(Math.PI * i / AROUND);
      const edge = Math.min(j, rings - j);
      const bare = clamp01((1 - clamp01(edge / 3.5)) * 1.1 + (0.62 - top) * 1.2
        + (noise2(i * 0.35, j * 0.18, 34) - 0.55) * 1.4) * (1 - clamp01((0.22 - top) * 8));
      white.push(lerp(0.93, 0.34, bare), lerp(0.96, 0.66, bare), lerp(1, 0.86, bare));
    }
    yield;
    // The thickness of the ice, seen at the mouths and round the holes
    const at = [...inner, ...outer];
    const both = [...colour];
    const uv = [...s.uv, ...s.uv.map((v, i) => v + (i % 2) * 0.4)];
    yield;
    for (let v = 0; v < n; v++) {
      const top = Math.sin(Math.PI * (v % row) / AROUND) ** 3;
      both.push(lerp(0.34, 0.90, top), lerp(0.70, 1.02, top), lerp(0.92, 1.12, top));
    }
    yield;
    const faces = [...s.inFaces];
    const join = (a, b) => faces.push(a, b, a + n, b, b + n, a + n);
    for (let i = 0; i < AROUND; i++) {
      join(i, i + 1);
      join(rings * row + i, rings * row + i + 1);
    }
    for (const h of holes) {
      for (let i = h.i - h.di; i < h.i + h.di; i++) {
        for (const j of [h.j - h.dj, h.j + h.dj]) join(j * row + i, j * row + i + 1);
      }
      for (let j = h.j - h.dj; j < h.j + h.dj; j++) {
        for (const i of [h.i - h.di, h.i + h.di]) join(j * row + i, (j + 1) * row + i);
      }
    }
    yield;
    fill(inside, at, both, faces, uv);
    yield;
    fill(outside, outer, white, s.outFaces);

    yield;

    // Icicles: along both lips, and round the holes
    const parts = [];
    const hang = (v, long, k) => {
      const o = v * 3;
      const r = 0.05 + 0.07 * hash2(k, 5, 76);
      parts.push({ geo: spike, color: '#bfeaff',
        pos: [inner[o] + (hash2(k, 1, 74) - 0.5) * 0.4, inner[o + 1] + 0.12, inner[o + 2] + (hash2(k, 2, 74) - 0.5) * 0.5],
        scale: [r, long * (0.35 + 1.3 * hash2(k, 3, 75) ** 2), r] });
    };
    for (let i = 6; i <= AROUND - 6; i++) {
      for (let c = 0; c < 3; c++) {
        hang((c > 1 ? 1 : 0) * row + i, 1.5 * Math.sin(Math.PI * i / AROUND), i * 8 + c);
        hang((rings - (c > 1 ? 1 : 0)) * row + i, 1.5 * Math.sin(Math.PI * i / AROUND), i * 8 + c + 400);
      }
    }
    holes.forEach((h, q) => {
      for (let i = -h.di; i <= h.di; i++) {
        hang((h.j - h.dj) * row + h.i + i, 0.9, 900 + q * 40 + i);
        hang((h.j + h.dj) * row + h.i + i, 0.9, 1100 + q * 40 + i);
      }
    });
    yield;
    spikes.geometry.dispose();
    spikes.geometry = compose(THREE, parts);
    // Unlit, like the ice they hang from, so their roundness is painted on
    const { color, normal } = spikes.geometry.attributes;
    for (let v = 0; v < color.count; v++) {
      const k = 0.66 + 0.34 * normal.getX(v) + 0.22 * Math.max(0, normal.getZ(v));
      color.setXYZ(v, color.getX(v) * k * k, color.getY(v) * k, color.getZ(v) * lerp(k, 1, 0.4));
    }

    yield;

    // The snow in there: blue, with the holes' light lying on it
    const pos = [];
    const rgba = [];
    const warmth = [];
    const index = [];
    const across = 14;
    for (let j = 0; j <= rings; j++) {
      if (j % 30 === 29) yield;
      const z = t.z0 - j * t.length / rings;
      const foot = inner[j * row * 3];
      const wide = inner[(j * row + AROUND) * 3] - foot;
      for (let i = 0; i <= across; i++) {
        const x = foot + wide * i / across;
        const y = heightAt(x, z) + 0.06;
        pos.push(x, y, z);
        const l = clamp01((lit(x, y, z) - 0.1) * 1.3);
        rgba.push(0.05, 0.26, 0.50, 0.48 * (1 - l));
        const w = lampAt(x, y, z) * 0.7;
        warmth.push(w * 0.95, w * 0.55, w * 0.22);
        if (i < across && j < rings) {
          const a = j * (across + 1) + i;
          index.push(a, a + 1, a + across + 2, a, a + across + 2, a + across + 1);
        }
      }
    }
    yield;
    fill(floor, pos, rgba, index, null, 4);
    yield;
    const base = inner.length / 3;
    fill(glow, [...inner, ...pos], [...lamps, ...warmth],
      [...s.inFaces, ...index.map((v) => v + base)]);

    yield;

    // Shafts of day down through the holes
    const sp = [];
    const sc = [];
    const si = [];
    for (const [x, y, z] of tops) {
      const ground = heightAt(x, z);
      const sides = 20;
      for (const [r, strength] of [[1.7, 0.42], [0.9, 0.36]]) {
        const from = sp.length / 3;
        for (let q = 0; q <= sides; q++) {
          const a = q / sides * Math.PI * 2;
          for (const end of [0, 1]) {
            sp.push(x + Math.cos(a) * r * (1 + end * 0.35), end ? ground : y + 0.4, z + Math.sin(a) * r * 1.4 * (1 + end * 0.35));
            const c = strength * (end ? 0.10 : 1);
            sc.push(c * 0.72, c * 0.9, c);
          }
          if (q < sides) si.push(from + q * 2, from + q * 2 + 1, from + q * 2 + 2, from + q * 2 + 1, from + q * 2 + 3, from + q * 2 + 2);
        }
      }
    }
    fill(beams, sp, sc, si);
    yield;
    lanterns.geometry.dispose();
    lanterns.geometry = compose(THREE, bulbs.map((p) => ({ geo: lamp, color: '#ffffff', pos: p })));
  }

  function update(rider, eye, w) {
    const z = rider.pos.z;
    const t = tunnelNear(z - RENDER.fogFar, z + TUNNEL.behind);
    if (t !== here) {
      here = t;
      work = t && build(t);
    }
    if (work) {
      // Dropped beside it by a restart, it has to be there now
      const soon = z - here.z0 < 250;
      do if (work.next().done) work = null; while (work && soon);
    }
    group.visible = !!here && !work;
    if (!group.visible) return;
    rule.frame(eye);
    const day = 1 - w.night;
    daylight.setRGB(1, 1, 1).lerp(moonlight, w.night).multiplyScalar(lerp(0.26, 1.12, day) * (1 - w.storm * 0.25));
    ice.color.copy(daylight);
    clear.color.copy(daylight);
    tint.opacity = 0.5 + 0.5 * day;
    beam.uniforms.uDay.value = day * day * (1 - w.storm * 0.7) + w.night * 0.12;
    warm.opacity = clamp01(w.night * 2) * 0.62;
    glow.visible = warm.opacity > 0.01;
    bulb.color.setRGB(1, 0.72, 0.38).multiplyScalar(0.8 + clamp01(w.night * 2) * 3.6);
  }

  function reset() { rule.reset(); here = null; }

  return { group, rule, step: rule.step, update, reset, get here() { return here; } };
}
