/* What people have put beside the run: houses, the railway and its bridges,
   the start and the finish, sun sails, flags, and the crowd. */
import * as THREE from 'three';
import { lipOf } from './track.js';
import { dress, clock } from './light.js';
import { snowMaterial } from './ground.js';
import { layoutFor } from './layout.js';
import { venue as place } from './weather.js';

const UP = new THREE.Vector3(0, 1, 0);

/* Collects coloured triangles; everything static here ends up in a few meshes. */
function builder() {
  const position = [], color = [], uv = [], index = [];
  const c = new THREE.Color(), e = new THREE.Vector3();
  const api = {
    quad(a, b, d, f, tint, uvs) {
      const o = position.length / 3;
      c.set(tint);
      for (const p of [a, b, d, f]) { position.push(p.x, p.y, p.z); color.push(c.r, c.g, c.b); }
      uv.push(...(uvs || [0, 0, 1, 0, 1, 1, 0, 1]));
      index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    },
    tri(a, b, d, tint) {
      const o = position.length / 3;
      c.set(tint);
      for (const p of [a, b, d]) { position.push(p.x, p.y, p.z); color.push(c.r, c.g, c.b); uv.push(0, 0); }
      index.push(o, o + 1, o + 2);
    },
    /* A box given by its middle, half sizes and a matrix. */
    box(m, x, y, z, hx, hy, hz, tint, wall) {
      const at = (a, b, d) => new THREE.Vector3(x + a * hx, y + b * hy, z + d * hz).applyMatrix4(m);
      const face = (p, q, r, s, w, h) => api.quad(p, q, r, s, tint, wall ? [0, 0, w, 0, w, h, 0, h] : null);
      face(at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1), hx * 2, hy * 2);
      face(at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1), hx * 2, hy * 2);
      face(at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), hz * 2, hy * 2);
      face(at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1), hz * 2, hy * 2);
      if (!wall) {
        face(at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1));
        face(at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1));
      }
    },
    /* A beam between two points. */
    beam(a, b, width, tint) {
      const length = a.distanceTo(b);
      const turn = new THREE.Quaternion().setFromUnitVectors(UP, e.subVectors(b, a).normalize());
      const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), turn, new THREE.Vector3(1, 1, 1));
      api.box(m, 0, 0, 0, width / 2, length / 2, width / 2, tint);
    },
    mesh(material) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      const mesh = new THREE.Mesh(flat, material);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    },
  };
  return api;
}

/* One bay of an Engadine front: thick plaster, a deep small window, shutters. */
function frontMap() {
  const S = 512, canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, S, S);
  for (let i = 0; i < 5000; i++) {
    c.fillStyle = `rgba(${Math.random() < 0.5 ? '90,80,70' : '255,255,255'},0.035)`;
    c.fillRect(Math.random() * S, Math.random() * S, 3 + Math.random() * 14, 2 + Math.random() * 5);
  }
  for (const [x, y, shut] of [[0, 0, 1], [256, 0, 0], [0, 256, 0], [256, 256, 1]]) {
    const w = 76, h = 104, l = x + 128 - w / 2, t = y + 70;
    const splay = c.createLinearGradient(0, t - 22, 0, t + h + 22);
    splay.addColorStop(0, '#8d857b'); splay.addColorStop(1, '#f4f1ea');
    c.fillStyle = splay;
    c.beginPath(); c.moveTo(l - 20, t - 18); c.lineTo(l + w + 20, t - 18); c.lineTo(l + w + 12, t + h + 16); c.lineTo(l - 12, t + h + 16); c.fill();
    c.fillStyle = '#5b4431'; c.fillRect(l - 4, t - 4, w + 8, h + 8);
    const glass = c.createLinearGradient(0, t, 0, t + h);
    glass.addColorStop(0, '#5d7796'); glass.addColorStop(0.55, '#26303c'); glass.addColorStop(1, '#171c22');
    c.fillStyle = glass; c.fillRect(l, t, w, h);
    c.fillStyle = '#6d5440'; c.fillRect(l + w / 2 - 3, t, 6, h); c.fillRect(l, t + h * 0.38, w, 5);
    c.fillStyle = '#eef2f7'; c.fillRect(l - 14, t + h + 10, w + 28, 7);
    if (shut) { c.fillStyle = '#4c5a46'; c.fillRect(l - 50, t - 4, 30, h + 8); c.fillRect(l + w + 20, t - 4, 30, h + 8); }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1 / 5.6, 1 / 5.8);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

const PLASTER = ['#e9e0cf', '#efe9dc', '#e2d2b4', '#d9c3a0', '#e6d9c9', '#dcb99a', '#f0ece4', '#cfd0c8'];

function buildHouses(houses, ground) {
  const walls = builder(), roofs = builder(), trim = builder();
  const m = new THREE.Matrix4();
  houses.forEach(([x, z, long, wide, angle, high], i) => {
    const l = long / 2, w = wide / 2;
    const ends = [[-l, -w], [l, -w], [l, w], [-l, w]];
    const a = (angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const floor = Math.min(...ends.map(([p, q]) => ground(x + ca * p - sa * q, z + sa * p + ca * q)));
    m.makeRotationY(-a).setPosition(x, floor, z);
    const tint = PLASTER[(i * 7) % PLASTER.length];
    const flat = wide > 17;
    const rise = flat ? 0.5 : w * (0.42 + ((i * 13) % 7) * 0.03);
    const eaves = flat ? high : Math.max(2.4, high - rise * 0.6);
    walls.box(m, 0, eaves / 2 - 1, 0, l, eaves / 2 + 1, w, tint, true);
    const at = (p, y, q) => new THREE.Vector3(p, y, q).applyMatrix4(m);
    if (flat) {
      roofs.box(m, 0, eaves + 0.32, 0, l + 0.15, 0.32, w + 0.15, '#ffffff');
      return;
    }
    const over = 0.9, drop = (rise / w) * over, thick = 0.5;
    for (const side of [-1, 1]) {
      walls.tri(...(side > 0
        ? [at(l, eaves, w), at(l, eaves, -w), at(l, eaves + rise, 0)]
        : [at(-l, eaves, -w), at(-l, eaves, w), at(-l, eaves + rise, 0)]), tint);
      // the roof boards, then half a metre of snow on them
      const q = side * (w + over), lo = eaves - drop, hi = eaves + rise;
      const L = l + over;
      const put = (b, y0, y1, tint2) => {
        const A = at(-L, y0, q), B = at(L, y0, q), C = at(L, hi + y0 - lo, 0), D = at(-L, hi + y0 - lo, 0);
        const E = at(-L, y1, q), F = at(L, y1, q), G = at(L, hi + y1 - lo, 0), H = at(-L, hi + y1 - lo, 0);
        const f = (p, r, s, t) => (side > 0 ? b.quad(p, r, s, t, tint2) : b.quad(r, p, t, s, tint2));
        f(E, F, G, H); f(B, A, D, C); f(A, B, F, E); f(B, C, G, F); f(D, A, E, H);
      };
      put(trim, lo, lo + 0.18, '#4a3526');
      put(roofs, lo + 0.18, lo + 0.18 + thick, '#ffffff');
    }
    if (long > 8) {
      const cx = l * (((i * 31) % 10) / 10 - 0.5), cz = w * 0.35;
      trim.box(m, cx, eaves + rise * 0.65 + 1.0, cz, 0.45, 1.3, 0.45, '#b9ab98');
      roofs.box(m, cx, eaves + rise * 0.65 + 2.45, cz, 0.55, 0.18, 0.55, '#ffffff');
    }
  });
  const group = new THREE.Group();
  const plain = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  group.add(
    walls.mesh(dress(new THREE.MeshStandardMaterial({ vertexColors: true, map: frontMap(), roughness: 0.9 }))),
    trim.mesh(plain),
    roofs.mesh(snowMaterial({ key: 'bank' })),
  );
  return group;
}

/* The Rhaetian Railway: rails, masts, two stone bridges, and a red train. */
function buildRailway(rails, bridges, track) {
  if (!rails.length) return { group: new THREE.Group(), move() {} };      // not every run has a railway beside it
  const group = new THREE.Group(), b = builder(), m = new THREE.Matrix4();
  const V = (p, dy = 0) => new THREE.Vector3(p[0], p[1] + dy, p[2]);
  for (const line of rails) {
    for (let i = 0; i + 2 < line.length; i += 2) {
      const a = V(line[i]), c = V(line[i + 2]);
      if (Math.max(Math.abs(a.x), Math.abs(a.z)) > 660) continue;
      const out = new THREE.Vector3().subVectors(c, a).cross(UP).normalize();
      for (const k of [-0.5, 0.5]) b.beam(a.clone().addScaledVector(out, k), c.clone().addScaledVector(out, k), 0.11, '#6b5a4e');
      if (i % 10 === 0) {
        const foot = a.clone().addScaledVector(out, 2.4);
        b.beam(foot.clone().setY(a.y - 1.5), foot.clone().setY(a.y + 6.6), 0.2, '#5c6468');
        b.beam(foot.clone().setY(a.y + 6.2), a.clone().setY(a.y + 5.9), 0.1, '#5c6468');
      }
      if (i % 10 === 0 && i + 10 < line.length) b.beam(a.clone().setY(a.y + 5.6), V(line[i + 10], 5.6), 0.035, '#33373a');
    }
  }
  for (const [x, y, z, s] of bridges) {
    // Stone abutments either side of the run, and the deck across.
    const line = rails.find((r) => r.some((p) => Math.hypot(p[0] - x, p[2] - z) < 5));
    const i = line.findIndex((p) => Math.hypot(p[0] - x, p[2] - z) < 5);
    const a = V(line[Math.max(0, i - 2)]), c = V(line[i + 2]);
    const along = new THREE.Vector3().subVectors(c, a).normalize();
    const mid = track.centre(s);
    const cross = Math.max(0.5, Math.abs(along.x * -mid.fz + along.z * mid.fx));
    const gap = 5.4 / cross;
    m.makeRotationY(Math.atan2(along.x, along.z)).setPosition(x, y, z);
    b.box(m, 0, -0.75, 0, 2.3, 0.5, gap + 3, '#8d877d');
    b.box(m, -2.3, 0.05, 0, 0.18, 0.5, gap + 3, '#979187');
    b.box(m, 2.3, 0.05, 0, 0.18, 0.5, gap + 3, '#979187');
    for (const k of [-1, 1]) b.box(m, 0, -5, k * (gap + 1.6), 2.2, 4, 1.6, '#857e73');
  }
  const stone = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  group.add(b.mesh(stone));

  const t = builder(), I = new THREE.Matrix4();
  t.box(I, 0, 2.15, 0, 1.33, 1.35, 8.4, '#b5121b');
  t.box(I, 0, 2.75, 0, 1.345, 0.42, 7.6, '#1b2026');
  t.box(I, 0, 0.55, 0, 1.15, 0.35, 7.4, '#2a2c2e');
  t.box(I, 0, 3.62, 0, 1.2, 0.14, 8.3, '#dfe4ea');
  t.box(I, 0, 1.35, 0, 1.345, 0.05, 8.4, '#e9e4da');
  const coach = t.mesh(dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 })));
  const train = Array.from({ length: 6 }, () => { const c = coach.clone(); c.frustumCulled = true; group.add(c); return c; });
  const line = rails[0];
  const spot = (d, o) => {
    const k = Math.min(Math.max(d / 4, 0), line.length - 1.01), i = Math.floor(k), f = k - i;
    return o.set(line[i][0] + (line[i + 1][0] - line[i][0]) * f, line[i][1] + (line[i + 1][1] - line[i][1]) * f, line[i][2] + (line[i + 1][2] - line[i][2]) * f);
  };
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  const total = line.length * 4;
  return {
    group,
    move(time) {
      const head = ((time * 13 + 260) % (total + 260)) - 120;
      train.forEach((c, i) => {
        const d = head - i * 17.6;
        c.visible = d > 12 && d < total - 12;
        if (!c.visible) return;
        spot(d + 6, p); spot(d - 6, q);
        c.position.addVectors(p, q).multiplyScalar(0.5);
        c.lookAt(p);
      });
    },
  };
}

function words(text, { width = 1024, height = 128, ink = '#fff', paper = '#b3152b', font = '700 92px' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const c = canvas.getContext('2d');
  c.fillStyle = paper; c.fillRect(0, 0, width, height);
  c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `${font} "Barlow Condensed", "Arial Narrow", sans-serif`;
  c.fillText(text, width / 2, height / 2 + 5);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

function sailMap() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 256;
  const c = canvas.getContext('2d');
  c.fillStyle = '#e9e1cf'; c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${i % 2 ? '120,100,70' : '255,250,235'},0.04)`; c.fillRect(Math.random() * 512, Math.random() * 256, 30 * Math.random() + 4, 60 * Math.random() + 4); }
  c.fillStyle = 'rgba(95,80,55,0.55)';
  for (let x = 102; x < 512; x += 102) c.fillRect(x, 0, 2, 256);
  c.fillRect(0, 9, 512, 2); c.fillRect(0, 245, 512, 2); c.fillRect(7, 0, 2, 256); c.fillRect(503, 0, 2, 256);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/* What tools/models/venue.py builds, stood beside the run: the start house,
   the finish gantry, crowd barriers, television cameras and loudspeakers. */
function buildVenue(track, ground, venue, crowdLines, lay) {
  const group = new THREE.Group();
  const material = dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShade; varying float vShade; varying vec3 vAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = aShade; vAt = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade; varying vec3 vAt; uniform sampler2D uNoise;')
      // grey paint is bare metal; the rest is timber, with a grain
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        float spread = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
        float metal = (1.0 - smoothstep(0.02, 0.05, spread)) * step(0.3, vColor.g);
        float timber = step(0.06, spread) * step(vColor.b, 0.3);
        metalnessFactor = metal; roughnessFactor = mix(roughnessFactor, 0.38, metal);
        float grain = texture2D(uNoise, vec2(vAt.x + vAt.z, vAt.y * 0.11) * 2.3).r * texture2D(uNoise, vec2(vAt.x - vAt.z, vAt.y * 0.07) * 7.0).g;
        diffuseColor.rgb *= mix(1.0, 0.55 + 1.5 * grain, timber);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vShade; reflectedLight.indirectSpecular *= vShade; reflectedLight.directDiffuse *= 0.5 + 0.5 * vShade;`);
  }, 'venue');
  const shapes = {};
  for (const [name, node] of Object.entries(venue)) {
    const { attributes: a, index } = node.prims[0], g = shapes[name] = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.POSITION, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.NORMAL, 3));
    g.setAttribute('color', new THREE.BufferAttribute(a._COLOR, 3));
    g.setAttribute('aShade', new THREE.BufferAttribute(a._AO, 1));
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  // where along the run, how far to its right, and turned how far from facing down it
  const at = (s, off = 0, turn = 0, sink = 0) => {
    const mid = track.centre(s), x = mid.x - mid.fz * off, z = mid.z + mid.fx * off;
    return new THREE.Matrix4().makeRotationY(Math.atan2(mid.fx, mid.fz) + turn).setPosition(x, (off ? ground(x, z) : mid.y) - sink, z);
  };
  const stand = (name, m) => {
    const mesh = new THREE.Mesh(shapes[name], material);
    mesh.applyMatrix4(m);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return m;
  };
  const board = (m, x, y, z, wide, high, text, paper) => {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(wide, high, 0.06), dress(new THREE.MeshStandardMaterial({ map: words(text, { paper }), roughness: 0.6 })));
    sign.applyMatrix4(m);
    sign.translateX(x).translateY(y).translateZ(z);
    sign.castShadow = true;
    group.add(sign);
  };
  board(stand('start', at(0.85)), 0, 2.58, 2.4, 6.0, 0.86, lay.start, '#173a63');
  board(stand('finish', at(track.finish)), 0, 4.68, 0, 3.0, 0.72, lay.finish, '#b3152b');

  const outside = (s, side, out) => { const mid = track.centre(s); return side * (lipOf(side < 0 ? mid.left : mid.right) * 0.9 + out); };
  for (const [s, side] of lay.cameras) stand('camera', at(s, outside(s, side, 2.0), side * -1.9, 0.12));
  for (const [s, side] of lay.speakers) stand('speaker', at(s, outside(s, side, 2.4), 0));

  // A built run numbers its curves: a small white sign on a post at the way into each, on the low side, facing the slider.
  if (!place.natural) {
    const post = new THREE.BoxGeometry(0.07, 1.5, 0.07), plate = new THREE.BoxGeometry(1.5, 0.62, 0.04);
    const steel = dress(new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.5, metalness: 0.6 }));
    for (const bend of track.bends) {
      const s = Math.max(6, bend.from - 4), mid = track.centre(s), side = lipOf(mid.left) < lipOf(mid.right) ? -1 : 1;
      if (crowdLines.some(([a, b, where]) => where === side && s > a - 4 && s < b + 4)) continue;
      const off = outside(s, side, 1.6), number = bend.name.match(/\d+$/);
      const leg = new THREE.Mesh(post, steel), sign = new THREE.Mesh(plate, dress(new THREE.MeshStandardMaterial({ map: words(number ? number[0] : bend.name.toUpperCase(), { paper: '#f4f2ec', ink: '#14233a', width: 256, font: number ? '800 112px' : '700 64px' }), roughness: 0.6 })));
      leg.applyMatrix4(at(s, off, 0, -0.75)); sign.applyMatrix4(at(s, off, 0, -1.75));
      leg.castShadow = sign.castShadow = true;
      group.add(leg, sign);
    }
  }

  // Boards along the straights, where the walls are low and a slider sees over them: they are what goes by.
  const BOARDS = lay.boards;
  const slab = new THREE.BoxGeometry(3.4, 0.82, 0.05), stood = BOARDS.map(() => []);
  let nth = 0;
  for (const [from, to, side] of lay.boardRuns) {
    for (let s = from; s + 3.6 <= to; s += 3.62) {
      if (crowdLines.some(([a, b, where]) => where === side && s > a - 4 && s < b + 4)) continue;
      stood[nth++ % BOARDS.length].push(at(s + 1.8, outside(s + 1.8, side, 2.7), Math.PI / 2, -0.62));
    }
  }
  BOARDS.forEach(([text, paper, ink], i) => {
    if (!stood[i].length) return;
    const row = new THREE.InstancedMesh(slab, dress(new THREE.MeshStandardMaterial({ map: words(text, { paper, ink, width: 512, font: '700 84px' }), roughness: 0.55 })), stood[i].length);
    stood[i].forEach((matrix, n) => row.setMatrixAt(n, matrix));
    row.castShadow = row.receiveShadow = true;
    row.computeBoundingSphere();
    group.add(row);
  });

  /* The board past the finish, in lamps: the clock as it runs, then the time that stands. */
  const lamps = document.createElement('canvas');
  lamps.width = 512; lamps.height = 256;
  const lit = new THREE.CanvasTexture(lamps), pen = lamps.getContext('2d');
  lit.colorSpace = THREE.SRGBColorSpace;
  let shown = '';
  group.userData.score = (head, big, foot) => {
    if (shown === head + big + foot) return;
    shown = head + big + foot;
    pen.fillStyle = '#050607'; pen.fillRect(0, 0, 512, 256);
    pen.textAlign = 'center'; pen.textBaseline = 'middle';
    pen.fillStyle = '#ff9a2e'; pen.font = '700 44px "Barlow Condensed", "Arial Narrow", sans-serif'; pen.fillText(head, 256, 44);
    pen.fillStyle = '#ffd9a0'; pen.font = '700 124px "Barlow Condensed", "Arial Narrow", sans-serif'; pen.fillText(big, 256, 134);
    pen.fillStyle = '#ff9a2e'; pen.font = '700 44px "Barlow Condensed", "Arial Narrow", sans-serif'; pen.fillText(foot, 256, 222);
    // the lamps themselves: a grid of dark between them
    pen.fillStyle = 'rgba(0,0,0,0.38)';
    for (let x = 0; x < 512; x += 4) pen.fillRect(x, 0, 1, 256);
    for (let y = 0; y < 256; y += 4) pen.fillRect(0, y, 512, 1);
    lit.needsUpdate = true;
  };
  group.userData.score(place.board, '0:00.00', 'ALPENSLIDE');
  const face = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.6, 0.18), [0, 1, 2, 3, 4, 5].map((k) => dress(new THREE.MeshStandardMaterial(k === 4
    ? { color: 0x000000, emissive: 0xffffff, emissiveMap: lit, emissiveIntensity: 2.6, roughness: 0.4 } : { color: 0x14161a, roughness: 0.6 }))));
  const past = track.finish + 26, stand0 = at(past, outside(past, 1, 5.5), -2.5, -3.4);
  face.applyMatrix4(stand0);
  face.castShadow = true;
  group.add(face);
  for (const x of [-1.9, 1.9]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.2, 0.16), face.material[0]);
    leg.applyMatrix4(stand0); leg.translateX(x).translateY(-2.6);
    leg.castShadow = true;
    group.add(leg);
  }

  // A line of barriers between each stretch of crowd and the run.
  const m = new THREE.Matrix4();
  for (const [from, to, side] of crowdLines) {
    const count = Math.ceil((to - from) / 2.36), fence = new THREE.InstancedMesh(shapes.barrier, material, count);
    for (let i = 0; i < count; i++) fence.setMatrixAt(i, m.copy(at(from + i * 2.36, outside(from + i * 2.36, side, 2.25), 0)));
    fence.castShadow = fence.receiveShadow = true;
    fence.computeBoundingSphere();
    group.add(fence);
  }
  return group;
}

/* The spectators: sixteen people from tools/models/crowd.py, each in a pose.
   The crowd is drawn a few metres of it at a time, so only the people in view
   are drawn, and those across the run in their plainer "-far" form. */
const CROWD_BAY = 16, CROWD_NEAR = 28;

function buildCrowd(track, ground, people, lay) {
  const poses = Object.keys(people).filter((name) => !name.endsWith('-far'));
  const coats = ['#b3152b', '#1d3f73', '#e0a021', '#2c6e5a', '#22262b', '#c9542c', '#7c8fa6', '#5a2a5c', '#ece7dd', '#3f86b5'];
  const spots = [], places = [], lines = [];
  const line = (from, to, side, every, rows = 1) => {
    let place;
    lines.push([from, to, side]);
    for (let s = from; s < to; s += every) for (let r = 0; r < rows; r++) {
      if (!r && Math.floor((s - from) / CROWD_BAY) !== Math.floor((s - every - from) / CROWD_BAY)) places.push(place = []);
      const at = s + ((spots.length * 37) % 10) / 10 * every * 0.8, mid = track.centre(at);
      const back = (side < 0 ? lipOf(mid.left) : lipOf(mid.right)) * 0.9 + 3.3 + r * 0.95 + ((spots.length * 13) % 7) * 0.12;
      const x = mid.x - mid.fz * side * back, z = mid.z + mid.fx * side * back;
      spots.push([x, ground(x, z), z, Math.atan2(mid.x - x, mid.z - z), spots.length]);
      place.push(spots.at(-1));
    }
  };
  for (const [from, to, side, every, rows] of lay.crowd) line(from, to, side, every, rows);
  const cloth = dress(new THREE.MeshStandardMaterial({ roughness: 0.85 }), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aPart; attribute vec4 aWho; varying vec3 vCloth; varying vec3 vWorn; uniform float uClock;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // aPart.x: 0 jacket, 1 trousers, 2 boots, 3 skin, 4 hat, 5 gloves, 6 scarf, 7 hair, 8 sunglasses, 9 bobble, 10 brass, 11 black, 12 white
        float part = aPart.x, id = aWho.w;
        vec4 dice = fract(id * vec4(0.137, 0.53, 0.29, 0.71));
        vec3 hat = mix(vec3(0.03), fract(aWho.zxy * 2.7 + dice.x) * 0.45, step(0.4, dice.y));
        vec3 legs = dice.z > 0.72 ? vec3(0.045, 0.085, 0.16) : vec3(0.022, 0.026, 0.036) + 0.05 * fract(id * 0.37) * vec3(1.0, 0.9, 0.8);
        vec3 face = mix(vec3(0.60, 0.36, 0.26), vec3(0.24, 0.12, 0.075), step(0.8, dice.z));
        vec3 hair = dice.x < 0.35 ? vec3(0.50, 0.33, 0.13) : dice.x < 0.8 ? vec3(0.10, 0.05, 0.025) : vec3(0.015);
        vec3 scarf = 0.06 + 0.5 * fract(aWho.yzx * 3.1 + dice.w);
        vCloth = part < 0.5 ? aWho.rgb : part < 1.5 ? legs : part < 2.5 ? vec3(0.05, 0.035, 0.025) : part < 3.5 ? face : part < 4.5 ? hat
          : part < 5.5 ? vec3(0.02) : part < 6.5 ? scarf : part < 7.5 ? hair : part < 8.5 ? vec3(0.008) : part < 9.5 ? mix(hat, vec3(0.8), step(0.5, dice.x))
          : part < 10.5 ? vec3(0.55, 0.38, 0.12) : part < 11.5 ? vec3(0.012) : vec3(0.8);
        // x: open to the sky; y: a quilted jacket's seams, for some
        vWorn = vec3(aPart.y, part < 0.5 && dice.w > 0.45 ? 1.0 : 0.0, position.y);
        // not everyone has a scarf, sunglasses or a bobble: theirs shrink to nothing
        if ((abs(part - 6.0) < 0.5 && dice.y < 0.45) || (abs(part - 8.0) < 0.5 && dice.z < 0.55) || (abs(part - 9.0) < 0.5 && dice.w < 0.6)) transformed = vec3(0.0, 1.3, 0.0);
        float beat = uClock * (4.5 + dice.w * 3.0) + id, high = smoothstep(1.0, 1.9, position.y);
        transformed.y += max(0.0, sin(beat)) * 0.05 * step(0.6, fract(id * 0.618));
        transformed.x += sin(uClock * 1.3 + id) * 0.02 * position.y + sin(beat * 1.3) * 0.07 * high * high;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCloth; varying vec3 vWorn;')
      .replace('#include <map_fragment>', 'diffuseColor.rgb = vCloth * (1.0 - 0.3 * vWorn.y * smoothstep(0.80, 0.98, abs(sin(vWorn.z * 36.0))));')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vWorn.x; reflectedLight.indirectSpecular *= vWorn.x; reflectedLight.directDiffuse *= 0.55 + 0.45 * vWorn.x;`);
  }, 'people');
  const group = new THREE.Group(), tint = new THREE.Color(), m = new THREE.Matrix4(), turn = new THREE.Quaternion();
  const shapes = {};
  for (const pose of Object.keys(people)) {
    const { attributes: from, index } = people[pose].prims[0], g = shapes[pose] = new THREE.BufferGeometry();
    const part = new Float32Array(from._PART.length * 2);
    for (let i = 0; i < from._PART.length; i++) part.set([from._PART[i], from._AO[i]], i * 2);
    g.setAttribute('position', new THREE.BufferAttribute(from.POSITION, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(from.NORMAL, 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
  }
  const bays = [];
  for (const place of places) for (const pose of poses) {
    const here = place.filter((spot) => poses[(spot[4] * 7 + (spot[4] >> 2)) % poses.length] === pose);
    if (!here.length) continue;
    const who = new THREE.InstancedBufferAttribute(new Float32Array(here.length * 4), 4);
    const [near, far] = [pose, `${pose}-far`].map((shape) => {
      const g = new THREE.BufferGeometry();          // the same buffers for every bay; only who stands there differs
      for (const name of ['position', 'normal', 'aPart']) g.setAttribute(name, shapes[shape].getAttribute(name));
      g.setIndex(shapes[shape].getIndex());
      g.setAttribute('aWho', who);
      const mesh = new THREE.InstancedMesh(g, cloth, here.length);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    });
    here.forEach(([x, y, z, facing, i], n) => {
      turn.setFromAxisAngle(UP, facing + (((i * 17) % 9) - 4) * 0.09);
      m.compose(new THREE.Vector3(x, y, z), turn, new THREE.Vector3().setScalar(0.95 + ((i * 29) % 10) * 0.011));
      near.setMatrixAt(n, m); far.setMatrixAt(n, m);
      tint.set(coats[(i * 7 + (i >> 3)) % coats.length]).toArray(who.array, n * 4);
      who.array[n * 4 + 3] = i;
    });
    near.computeBoundingSphere(); far.computeBoundingSphere();
    bays.push({ near, far, mid: near.boundingSphere.center });
  }
  const look = (eye) => {
    for (const { near, far, mid } of bays) far.visible = !(near.visible = mid.distanceToSquared(eye) < CROWD_NEAR * CROWD_NEAR);
  };
  return { group, spots, lines, look };
}

function buildFlags(track, ground, lay) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d');
  c.fillStyle = '#d3131f'; c.fillRect(0, 0, 128, 128);
  if (lay.flag === 'at') { c.fillStyle = '#fff'; c.fillRect(0, 43, 128, 42); }
  else if (lay.flag === 'us') {
    c.fillStyle = '#fff'; for (let i = 1; i < 13; i += 2) c.fillRect(0, i * 128 / 13, 128, 128 / 13);
    c.fillStyle = '#1f2f66'; c.fillRect(0, 0, 56, 128 * 7 / 13);
    c.fillStyle = '#fff'; for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) c.fillRect(6 + x * 10, 6 + y * 13, 3, 3);
  } else { c.fillStyle = '#fff'; c.fillRect(52, 24, 24, 80); c.fillRect(24, 52, 80, 24); }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const cloth = new THREE.PlaneGeometry(1.5, 1.5, 12, 6).translate(0.75, 0, 0);
  const spots = lay.flags;
  const wood = builder(), I = new THREE.Matrix4();
  const mesh = new THREE.InstancedMesh(cloth, dress(new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 0.8 }), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uClock;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float w = uv.x, ph = uClock * 5.0 + float(gl_InstanceID) * 1.9;
        transformed.z += w * (sin(ph - w * 6.0) * 0.17 + sin(ph * 1.7 - w * 9.0 + uv.y * 2.0) * 0.06);
        transformed.y -= w * w * 0.22;`);
  }, 'flag'), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([s, off], i) => {
    const mid = track.centre(s), x = mid.x - mid.fz * off, z = mid.z + mid.fx * off, y = ground(x, z);
    wood.beam(new THREE.Vector3(x, y - 0.5, z), new THREE.Vector3(x, y + 7.2, z), 0.09, '#d8dce0');
    mesh.setMatrixAt(i, m.makeRotationY(0.5 + i * 0.07).setPosition(x, y + 6.3, z));
  });
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  return [mesh, wood];
}

export function buildVillage(data, track, ground, people, venue) {
  const group = new THREE.Group();
  group.add(buildHouses(data.houses, ground));
  const railway = buildRailway(data.rails, data.bridges, track);
  group.add(railway.group);

  const lay = layoutFor(track);
  const [flags, wood] = buildFlags(track, ground, lay);
  group.add(flags);

  // Canvas sails on poles keep the sun off the ice where it falls on a wall.
  const sails = builder();
  for (const [from, to, k] of lay.sails) {
    for (let s = from; s < to; s += 7.5) {
      const corner = (at, out, high) => {
        const mid = track.centre(at), r = k * (lipOf(mid.right) * 0.82 + out);
        const x = mid.x - mid.fz * r, z = mid.z + mid.fx * r;
        return new THREE.Vector3(x, ground(x, z) + high, z);
      };
      // Tied at the corners, so each one bellies out and sags.
      const at = (u, v) => corner(s + u * 7.2, 2.5 - v * 0.5 - Math.sin(u * Math.PI) * 0.3 * (1 - v * 0.5), 1.5 + v * 2.9 - Math.sin(u * Math.PI) * 0.28);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
        const u0 = i / 6, u1 = (i + 1) / 6, v0 = j / 3, v1 = (j + 1) / 3;
        sails.quad(at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1), '#ffffff', [u0, v0, u1, v0, u1, v1, u0, v1]);
      }
      wood.beam(corner(s - 0.15, 2.2, -0.6), corner(s - 0.15, 2.0, 4.7), 0.11, '#6d5440');
    }
  }
  const canvas = sails.mesh(dress(new THREE.MeshStandardMaterial({ map: sailMap(), side: THREE.DoubleSide, roughness: 0.9 }), (shader) => {
    // Sunlight comes through the cloth.
    shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
      vec3 sunView = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
      reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.86, 0.66) * max(dot(-sunView, normal), 0.0) * 0.55;`);
  }, 'sail'));
  group.add(canvas, wood.mesh(dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }))));

  /* A built run: a roof on steel posts over each high wall, to keep the sun off
     the ice, and masts of lamps along it, which are lit when the day is dark. */
  const steel = builder(), lamps = [], spot = [0, 0, 0];
  const lipAt = (s, k, out = 0, up = 0) => {
    const mid = track.centre(s), q = k * track.lip(s, k);
    track.point(s, q, spot);
    return new THREE.Vector3(spot[0] - mid.fz * k * out, spot[1] + up, spot[2] + mid.fx * k * out);
  };
  for (const [from, to, k] of lay.roofs) {
    const bays = Math.max(1, Math.round((to - from) / 6)), step = (to - from) / bays;
    for (let i = 0; i <= bays; i++) {
      const s = from + i * step, foot = lipAt(s, k, 1.1, 0), top = lipAt(s, k, 1.1, 2.3);
      foot.y = Math.min(foot.y, ground(foot.x, foot.z)) - 0.4;
      steel.beam(foot, top, 0.16, '#6f777c');
      steel.beam(top, lipAt(s, k, -3.4, 2.75), 0.12, '#6f777c');
      if (i === bays) break;
      const a = lipAt(s, k, 1.5, 2.32), b = lipAt(s + step, k, 1.5, 2.32), c = lipAt(s + step, k, -3.5, 2.86), d = lipAt(s, k, -3.5, 2.86);
      steel.quad(a, b, c, d, '#dfe3e6'); steel.quad(d, c, b, a, '#c9ced2');
    }
  }
  for (const [s, k] of lay.masts) {
    const mid = track.centre(s), out = k * (lipOf(k < 0 ? mid.left : mid.right) * 0.9 + 5.5);
    const x = mid.x - mid.fz * out, z = mid.z + mid.fx * out, y = ground(x, z);
    const foot = new THREE.Vector3(x, y - 0.5, z), head = new THREE.Vector3(x, Math.max(y, mid.y) + 11.5, z);
    steel.beam(foot, head, 0.22, '#7b8388');
    const arm = new THREE.Vector3(-mid.fz * -k, 0, mid.fx * -k);
    steel.beam(head.clone().addScaledVector(arm, -0.3), head.clone().addScaledVector(arm, 2.2).setY(head.y + 0.25), 0.12, '#7b8388');
    for (const r of [0.7, 1.4, 2.1]) {
      const lamp = head.clone().addScaledVector(arm, r).setY(head.y - 0.05 + r * 0.11);
      steel.box(new THREE.Matrix4().makeRotationY(Math.atan2(mid.fx, mid.fz)).setPosition(lamp), 0, 0, 0, 0.3, 0.1, 0.22, '#eef1f4');
      lamps.push(lamp.x, lamp.y - 0.14, lamp.z);
    }
  }
  if (lay.roofs.length || lay.masts.length) group.add(steel.mesh(dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 }))));
  if (lamps.length && place.lit) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lamps, 3));
    const glow = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uScale: { value: 700 } },
      vertexShader: `uniform float uScale; varying float vNear;
        void main() {
          vec4 seen = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * seen;
          vNear = 1.0 / (1.0 + max(0.0, -seen.z) * 0.006);
          gl_PointSize = clamp(2.6 * uScale / max(1.0, -seen.z), 3.0, 90.0);
        }`,
      fragmentShader: `varying float vNear;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0, core = max(0.0, 1.0 - d);
          gl_FragColor = vec4(vec3(1.0, 0.93, 0.78) * (pow(core, 6.0) * 9.0 + pow(core, 2.0) * 0.55) * vNear, 1.0);
        }`,
    }));
    glow.frustumCulled = false;
    glow.renderOrder = 6;
    group.add(glow);
  }

  /* Cameras in the crowd: a flash here and there, and many as the slider goes by. */
  function buildFlashes(spots) {
    const held = spots.filter((spot) => spot[4] % 3 === 0), at = new Float32Array(held.length * 3), who = new Float32Array(held.length);
    // held out in front of the face, toward the run
    held.forEach(([x, y, z, facing, i], n) => { at.set([x + Math.sin(facing) * 0.42, y + 1.52 + (i % 5) * 0.04, z + Math.cos(facing) * 0.42], n * 3); who[n] = i; });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(at, 3));
    g.setAttribute('aWho', new THREE.BufferAttribute(who, 1));
    const slider = { value: new THREE.Vector3() };
    const points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uClock: clock, uSlider: slider, uScale: { value: 700 } },
      vertexShader: `attribute float aWho; uniform float uClock; uniform vec3 uSlider; uniform float uScale; varying float vLit;
        void main() {
          // twelve moments a second, and in each a camera fires or does not: rarely, unless the slider is close
          float moment = floor(uClock * 12.0), close = smoothstep(55.0, 12.0, distance(position, uSlider));
          float dice = fract(sin(aWho * 91.7 + moment * 17.3) * 43758.5453);
          vLit = step(1.0 - 0.004 - 0.05 * close, dice);
          vec4 seen = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * seen;
          gl_PointSize = vLit * clamp(0.5 * uScale / max(1.0, -seen.z), 2.0, 46.0);
        }`,
      fragmentShader: `varying float vLit;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float core = max(0.0, 1.0 - length(d) * 2.0), star = max(0.0, 1.0 - abs(d.x) * 14.0) * core + max(0.0, 1.0 - abs(d.y) * 14.0) * core;
          gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * (pow(core, 3.0) * 14.0 + star * 5.0) * vLit, 1.0);
        }`,
    }));
    points.frustumCulled = false;
    points.renderOrder = 6;
    return { points, slider: slider.value };
  }

  const crowd = buildCrowd(track, ground, people, lay), venueGroup = buildVenue(track, ground, venue, crowd.lines, lay);
  const flashes = buildFlashes(crowd.spots);
  group.add(crowd.group, venueGroup, flashes.points);
  return { group, crowd: crowd.spots, lines: crowd.lines, speakers: lay.speakers, bridges: (data.bridges || []).map((bridge) => bridge[3]), score: venueGroup.userData.score, update: (eye, slider) => { railway.move(clock.value); crowd.look(eye); if (slider) flashes.slider.copy(slider); } };
}
