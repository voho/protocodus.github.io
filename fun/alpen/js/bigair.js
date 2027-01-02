/* Big air: everything that stands around a built kicker, and around a halfpipe.

   The kicker itself is ground, and terrain.js owns it (`kickerIn`). A lip a
   rider meets at a hundred and thirty kilometres an hour has to be seen three
   hundred metres before that, so this is the dressing that does it: an
   inflatable arch over the run-in, dye across the lip, flags, boards that
   count the landing off, floodlights for the dark, and a crowd that leans in
   when a rider lines up and goes up with them when they fly.

   Nothing here is solid. The arch is wider than the ramp, the boards and the
   crowd stand outside it, and anybody a rider does aim at hops out of the
   way. */

import { compose, unbuilt } from './geom.js';
import { hash2, getWorldSeed } from './noise.js';
import { heightAt, guideAt, sideHitsIn, pipesIn, PIPE_LIP } from './terrain.js';
import { RENDER, TERRAIN } from './config.js';
import { spectators, spectatorGeometry } from './spectators.js';

const LIVE = 4;             // kickers and halfpipes that can be in view at once
const PEOPLE = 26;          // round each
const STEP = 90;            // metres of riding between rebuilds
const BEHIND = 130;         // kept behind the rider: a landing looks back
const ARCH = { up: 13, half: 8.6, height: 8.2, tube: 0.72 };
const BOARDS = [30, 50, 70, 90];
const MASTS = 8;            // the most one of them has: a halfpipe's
const FLAGS = 24;
const DYE = { step: 0.75, lift: 0.045 };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

const hits = [];
export function kickersIn(zLo, zHi, out = []) {
  out.length = 0;
  for (const hit of sideHitsIn(zLo, zHi, hits)) if (hit.shape === 'kicker') out.push(hit);
  return out;
}

const near = [];
/** Whether anything built, a kicker or a halfpipe, is in [zLo, zHi). */
export const builtIn = (zLo, zHi) => kickersIn(zLo, zHi, near).length > 0
  || pipesIn(zLo, zHi, near).length > 0;

/* The arch: one inflated tube, squarer than a half circle, standing on the
   snow with its feet sunk in, plus the panel hung across the top of it. */
export function archGeometry(THREE) {
  const points = [];
  for (let i = 0; i <= 28; i++) {
    const a = Math.PI * i / 28;
    const c = Math.cos(a);
    const s = Math.sin(a);
    points.push(new THREE.Vector3(
      Math.sign(c) * Math.abs(c) ** 0.55 * ARCH.half,
      s ** 0.6 * ARCH.height - 0.7, 0));
  }
  const curve = new THREE.CatmullRomCurve3(points);
  const g = new THREE.TubeGeometry(curve, 72, ARCH.tube, 14);
  // Seams: every inflatable is sewn from bands, and the bands are its paint
  const colour = new Float32Array(g.attributes.position.count * 3);
  const orange = new THREE.Color('#ff5a2b');
  const cream = new THREE.Color('#fff3e2');
  for (let ring = 0; ring <= 72; ring++) {
    const band = Math.floor(ring / 6) % 2 ? cream : orange;
    for (let j = 0; j <= 14; j++) {
      const i = ring * 15 + j;
      band.toArray(colour, i * 3);
      // …pinched where they join
      const pinch = 1 - 0.09 * (ring % 6 === 0 ? 1 : 0);
      const c = curve.getPointAt(ring / 72);
      const p = g.attributes.position;
      p.setXYZ(i, c.x + (p.getX(i) - c.x) * pinch, c.y + (p.getY(i) - c.y) * pinch,
        c.z + (p.getZ(i) - c.z) * pinch);
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  g.computeVertexNormals();
  return g;
}

export function bannerTexture(THREE, text = 'ALPEN  BIG  AIR') {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const c = canvas.getContext('2d');
  c.fillStyle = '#14202e';
  c.fillRect(0, 0, 1024, 128);
  c.fillStyle = '#ff5a2b';
  c.fillRect(0, 0, 1024, 7);
  c.fillRect(0, 121, 1024, 7);
  c.fillStyle = '#fff3e2';
  c.font = '800 84px "Avenir Next", "Segoe UI", system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, 512, 68, 900);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* The distance boards share one sheet: a row for each number. */
function boardTexture(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128 * BOARDS.length;
  const c = canvas.getContext('2d');
  BOARDS.forEach((metres, i) => {
    c.fillStyle = '#fff3e2';
    c.fillRect(0, i * 128, 256, 128);
    c.fillStyle = '#ff5a2b';
    c.fillRect(0, i * 128, 22, 128);
    c.fillRect(234, i * 128, 22, 128);
    c.fillStyle = '#14202e';
    c.font = '800 96px "Avenir Next", "Segoe UI", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(metres), 128, i * 128 + 68);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Jacket, its yoke and hood, trousers, hat
const JACKETS = [
  ['#c92f49', '#7e1c33', '#23303f', '#f2b632'], ['#1f7fb5', '#e8e2d4', '#33303c', '#f4efe6'],
  ['#e8962a', '#2f3d49', '#27343a', '#c2374a'], ['#3a8f66', '#1f4f43', '#2b2a38', '#f07b3a'],
  ['#6d4aa3', '#d9b8e8', '#2a2c33', '#3fb6b0'], ['#2c3442', '#e0c23c', '#5b5346', '#e8e4da'],
];
const LOOKS = JACKETS.length;

/* What each look does with their hands: elbow and mitten on the right, then on
   the left. Up, clapping, one waving, pocketed, filming, and one fist up. */
const HANDS = [
  [[0.40, 1.62, 0.04], [0.36, 1.92, 0.08], [-0.41, 1.60, 0.02], [-0.42, 1.90, 0.05]],
  [[0.31, 1.17, 0.10], [0.06, 1.32, 0.32], [-0.31, 1.17, 0.10], [-0.06, 1.30, 0.32]],
  [[0.42, 1.54, 0.03], [0.48, 1.84, 0.06], [-0.29, 1.13, -0.04], [-0.24, 0.91, 0.12]],
  [[0.33, 1.14, -0.06], [0.22, 0.95, 0.12], [-0.33, 1.14, -0.06], [-0.22, 0.95, 0.12]],
  [[0.27, 1.20, 0.18], [0.09, 1.52, 0.34], [-0.27, 1.20, 0.18], [-0.09, 1.52, 0.34]],
  [[0.38, 1.60, 0.10], [0.24, 1.90, 0.16], [-0.31, 1.14, 0.02], [-0.25, 1.02, 0.22]],
];

/* Somebody in a puffer jacket, 1.8 m in their boots, facing +Z. */
function personGeometry(THREE, look) {
  const [jacket, yoke, trousers, hat] = JACKETS[look];
  const ball = new THREE.SphereGeometry(1, 10, 7);
  const limb = new THREE.CapsuleGeometry(1, 1, 3, 8);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const along = new THREE.Vector3();
  const turn = new THREE.Euler();
  const q = new THREE.Quaternion();
  const bone = (color, a, b, r, depth = r) => {
    along.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const length = along.length();
    turn.setFromQuaternion(q.setFromUnitVectors(up, along.normalize()));
    return { geo: limb, color, pos: a.map((v, k) => (v + b[k]) / 2), rot: [turn.x, turn.y, turn.z],
      scale: [r, (length + 2 * r) / 3, depth] };
  };
  const parts = [
    { geo: ball, color: trousers, pos: [0, 0.90, 0], scale: [0.175, 0.13, 0.135] },
    // The jacket: a hem, a waist and a chest, so it hangs instead of bulging
    bone(jacket, [0, 0.96, 0], [0, 1.08, 0], 0.185, 0.145),
    bone(jacket, [0, 1.10, 0], [0, 1.26, 0.005], 0.180, 0.140),
    bone(yoke, [-0.115, 1.385, 0], [0.115, 1.385, 0], 0.092, 0.115),
    { geo: box, color: yoke, pos: [0, 1.14, 0.143], scale: [0.018, 0.40, 0.012] },
    { geo: ball, color: yoke, pos: [0, 1.45, -0.095], scale: [0.125, 0.085, 0.085] },
    bone('#d9a282', [0, 1.44, 0.005], [0, 1.52, 0.012], 0.055),
    { geo: ball, color: '#e2ae8d', pos: [0, 1.605, 0.018], scale: [0.082, 0.112, 0.098] },
    { geo: ball, color: '#d9a282', pos: [0, 1.592, 0.118], scale: [0.014, 0.020, 0.018] },
    { geo: ball, color: hat, pos: [0, 1.672, -0.002], scale: [0.098, 0.088, 0.110] },
    bone(hat, [-0.02, 1.648, 0.002], [0.02, 1.648, 0.002], 0.094, 0.108),
    look % 2 ? { geo: ball, color: yoke, pos: [0, 1.775, -0.01], scale: [0.036, 0.034, 0.036] }
      : { geo: ball, color: '#15181d', pos: [0, 1.675, 0.092], scale: [0.070, 0.032, 0.030] },
  ];
  for (const s of [-1, 1]) {
    const hip = [s * 0.085, 0.88, 0];
    const knee = [s * 0.115, 0.50, 0.035];
    const ankle = [s * 0.125, 0.15, -0.01];
    const [elbow, hand] = HANDS[look].slice(s > 0 ? 0 : 2);
    parts.push(
      bone(trousers, hip, knee, 0.082, 0.090),
      bone(trousers, knee, ankle, 0.072, 0.080),
      { geo: ball, color: '#1c1f25', pos: [s * 0.13, 0.085, 0.045], scale: [0.066, 0.085, 0.150] },
      bone(jacket, [s * 0.185, 1.37, 0], elbow, 0.062),
      bone(jacket, elbow, hand, 0.053),
      { geo: ball, color: '#23262c', pos: hand.map((v, k) => v + (v - elbow[k]) * 0.16), scale: [0.052, 0.058, 0.052] },
    );
  }
  if (look === 4) parts.push({ geo: box, color: '#0e1013', pos: [0, 1.61, 0.37], scale: [0.16, 0.085, 0.012] });
  const g = compose(THREE, parts);
  for (const geo of [ball, limb, box]) geo.dispose();
  return g;
}

export function createBigAir(THREE, shading) {
  const group = new THREE.Group();
  group.name = 'big-air';

  const cloth = shading.apply(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const inflated = shading.apply(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.55,
  }));
  const printed = shading.apply(new THREE.MeshLambertMaterial({
    map: bannerTexture(THREE), side: THREE.DoubleSide,
  }));
  const numbers = shading.apply(new THREE.MeshLambertMaterial({
    map: boardTexture(THREE),
  }));
  const pipePrinted = printed.clone();
  pipePrinted.map = bannerTexture(THREE, 'HALFPIPE');
  const dyeMat = shading.apply(new THREE.MeshLambertMaterial({
    color: '#1766c9', transparent: true, opacity: 0.72, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  // What the floodlights put on the snow: light, so it is added to it
  const poolMat = shading.apply(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  }), { fog: false });
  const lampMat = shading.apply(new THREE.MeshBasicMaterial({ color: '#000000' }));
  const flashMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 5, 5) });

  const pool = (geometry, material, count, name, shadow = true) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    group.add(mesh);
    return mesh;
  };

  const arches = pool(archGeometry(THREE), inflated, LIVE, 'big-air-arch');
  const banner = new THREE.PlaneGeometry(10.4, 1.3, 20, 1);
  const banners = pool(banner, printed, LIVE, 'big-air-banner', false);
  const pipeBanners = pool(banner, pipePrinted, LIVE, 'halfpipe-banner', false);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const boards = BOARDS.map((metres, row) => {
    const g = new THREE.PlaneGeometry(2.2, 1.1);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setY(i, 1 - (row + 1 - uv.getY(i)) / BOARDS.length);
    }
    return pool(g, numbers, LIVE * 2, `big-air-${metres}`, false);
  });
  const posts = pool(compose(THREE, [
    { geo: box, color: '#39414b', pos: [-0.9, -0.1, -0.05], scale: [0.07, 2.4, 0.07] },
    { geo: box, color: '#39414b', pos: [0.9, -0.1, -0.05], scale: [0.07, 2.4, 0.07] },
    { geo: box, color: '#39414b', pos: [0, 0, -0.04], scale: [2.24, 1.14, 0.05] },
  ]), cloth, LIVE * BOARDS.length * 2, 'big-air-posts');
  const masts = pool(compose(THREE, [
    { geo: box, color: '#566070', pos: [0, 4.4, 0], scale: [0.16, 9.4, 0.16] },
    { geo: box, color: '#566070', pos: [0, 9.0, 0], scale: [1.9, 0.12, 0.12] },
    { geo: box, color: '#2a2f37', pos: [-0.62, 9.0, 0.1], scale: [0.62, 0.5, 0.3] },
    { geo: box, color: '#2a2f37', pos: [0.62, 9.0, 0.1], scale: [0.62, 0.5, 0.3] },
  ]), cloth, LIVE * MASTS, 'big-air-masts');
  const lamps = pool(compose(THREE, [
    { geo: box, color: '#ffffff', pos: [-0.62, 9.0, 0.27], scale: [0.52, 0.4, 0.04] },
    { geo: box, color: '#ffffff', pos: [0.62, 9.0, 0.27], scale: [0.52, 0.4, 0.04] },
  ]), lampMat, LIVE * MASTS, 'big-air-lamps', false);
  // Feather flags down the decks of a halfpipe
  const flags = pool(compose(THREE, [
    { geo: box, color: '#39414b', pos: [0, 1.3, 0], scale: [0.05, 3.2, 0.05] },
    { geo: box, color: '#ff5a2b', pos: [0, 2.05, 0.27], scale: [0.02, 1.7, 0.5] },
    { geo: box, color: '#fff3e2', pos: [0, 1.5, 0.27], scale: [0.026, 0.22, 0.5] },
  ]), cloth, LIVE * FLAGS, 'halfpipe-flags');
  // Snow fence in front of the crowd
  const fence = pool(compose(THREE, [
    { geo: box, color: '#ff5a2b', pos: [0, 0.72, 0], scale: [2.02, 0.10, 0.03] },
    { geo: box, color: '#ff8a52', pos: [0, 0.42, 0], scale: [2.02, 0.34, 0.02] },
    { geo: box, color: '#39414b', pos: [-1, 0.4, 0], scale: [0.05, 1.3, 0.05] },
  ]), cloth, LIVE * 12, 'big-air-fence');
  let crowd = JACKETS.map((_, look) => pool(personGeometry(THREE, look), cloth,
    LIVE * Math.ceil(PEOPLE / LOOKS), `big-air-crowd-${look}`));

  /* The modelled spectators (spectators.js) take the stand-ins' place when
     their file lands, pose for look; if it never comes, the stand-ins stay. */
  spectators().then((poses) => {
    if (!poses) return;
    const names = Object.keys(poses);
    const modelled = names.map((name, k) => pool(spectatorGeometry(THREE, poses[name], k), cloth,
      LIVE * Math.ceil(PEOPLE / names.length), `big-air-crowd-${name}`));
    for (const mesh of crowd) {
      group.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    }
    crowd = modelled;
  });
  const flashes = pool(new THREE.SphereGeometry(0.13, 6, 4), flashMat, 8, 'big-air-flash', false);
  box.dispose();

  // The dye lies on the snow it was sprayed on, so it is built from it
  const dye = Array.from({ length: LIVE }, () => {
    const mesh = new THREE.Mesh(unbuilt(THREE, { normal: 3 }), dyeMat);
    mesh.name = 'big-air-dye';
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  });

  const floodlit = Array.from({ length: LIVE }, () => {
    const mesh = new THREE.Mesh(unbuilt(THREE, { color: 3 }), poolMat);
    mesh.name = 'big-air-floodlight';
    mesh.renderOrder = 2;
    group.add(mesh);
    return mesh;
  });

  const live = [];
  const pipes = [];
  const topOf = (it) => it.z ?? it.z0;
  const people = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const Y = new THREE.Vector3(0, 1, 0);
  const along = new THREE.Vector3();
  const across = new THREE.Vector3(1, 0, 0);
  const lampWhite = new THREE.Color('#fff1d6');
  let builtAt = Infinity;
  let builtSeed = NaN;
  let clock = 0;
  let cheer = 0;

  function put(mesh, x, y, z, yaw) {
    m.compose(at.set(x, y, z), q.setFromAxisAngle(Y, yaw), scale);
    mesh.setMatrixAt(mesh.count++, m);
  }

  // A strip of dye: `across` metres either side of the ramp's middle
  function layDye(mesh, hit) {
    const pos = [];
    const index = [];
    const strip = (x0, x1, s0, s1) => {
      const nx = Math.max(1, Math.round((x1 - x0) / DYE.step));
      const nz = Math.max(1, Math.round((s1 - s0) / DYE.step));
      const base = pos.length / 3;
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const x = hit.x + x0 + (x1 - x0) * i / nx;
          const z = hit.z - (s0 + (s1 - s0) * j / nz);
          pos.push(x, heightAt(x, z) + DYE.lift, z);
          if (i < nx && j < nz) {
            const a = base + j * (nx + 1) + i;
            index.push(a, a + 1, a + nx + 2, a, a + nx + 2, a + nx + 1);
          }
        }
      }
    };
    const w = hit.halfWidth * 0.62;
    strip(-w, w, -2.2, 0);                                // the lip itself
    for (const s of [-1, 1]) {
      strip(s * w - 0.2, s * w + 0.2, -hit.face - 6, -2.2);   // the run-in's edges
      strip(s * w - 0.2, s * w + 0.2, hit.lee + 12, hit.lee + 70);
    }
    // Rungs down the landing, one for every ten metres flown
    for (let d = 20; d <= 70; d += 10) strip(-w, w, d - 0.2, d + 0.2);
    paint(mesh, pos, index);
  }

  function paint(mesh, pos, index) {
    mesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    mesh.geometry = g;
  }

  /* A line down each lip, and one up each wall every twenty metres: what a
     rider in the pipe reads the lip and the speed by. */
  function* layPipeDye(mesh, pipe) {
    const pos = [];
    const index = [];
    const line = (n, at) => {
      for (let i = 0; i <= n; i++) {
        for (const p of at(i / n)) pos.push(p[0], heightAt(p[0], p[1]) + DYE.lift, p[1]);
        if (i < n) {
          const a = pos.length / 3 - 2;
          index.push(a, a + 1, a + 3, a, a + 3, a + 2);
        }
      }
    };
    const from = pipe.z0 - 6;
    const length = from - pipe.z1 - 4;
    for (const s of [-1, 1]) {
      line(Math.round(length / DYE.step), (t) => {
        const z = from - length * t;
        const x = guideAt(z) + s * PIPE_LIP;
        return s < 0 ? [[x - 0.45, z], [x - 0.1, z]] : [[x + 0.1, z], [x + 0.45, z]];
      });
      yield;
      for (let d = 26; d < length - 12; d += 20) {
        if (d % 60 === 26) yield;
        const z = from - d;
        const x = guideAt(z);
        const across = (t) => x + s * (PIPE_LIP - 5 + 5 * t);
        line(14, (t) => (s < 0 ? [[across(t), z], [across(t), z - 0.35]]
          : [[across(t), z - 0.35], [across(t), z]]));
      }
    }
    paint(mesh, pos, index);
  }

  /* The lamps' light, on a sheet of the same snow `half` metres either side of
     `middle(z)`. Each lamp makes a pool that fades over `reach` metres and
     with the slant of the snow under it, so a lit wall is still a wall; one
     even, yellow sheet turned a halfpipe into a sand dune. */
  function* layLight(mesh, middle, half, zFrom, zTo, bulbs, reach) {
    const length = zFrom - zTo;
    const nx = 2 * half;
    const nz = Math.round(length);
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const col = new Float32Array(pos.length);
    const index = [];
    const row = (nx + 1) * 3;
    for (let j = 0, o = 0; j <= nz; j++) {
      if (j % 12 === 11) yield;
      const z = zFrom - length * j / nz;
      const x0 = middle(z);
      for (let i = 0; i <= nx; i++, o += 3) {
        const x = x0 + (i - half);
        pos[o] = x;
        pos[o + 1] = heightAt(x, z) + 0.09;
        pos[o + 2] = z;
        if (i < nx && j < nz) {
          const a = j * (nx + 1) + i;
          index.push(a, a + 1, a + nx + 2, a, a + nx + 2, a + nx + 1);
        }
      }
    }
    for (let j = 0, o = 0; j <= nz; j++) {
      if (j % 24 === 0) yield;
      const s = length * j / nz;
      const along = clamp01(s / 12) * clamp01((length - s) / 26);
      for (let i = 0; i <= nx; i++, o += 3) {
        const u = -1 + 2 * i / nx;
        const l = i ? o - 3 : o;
        const r = i < nx ? o + 3 : o;
        const b = j ? o - row : o;
        const f = j < nz ? o + row : o;
        const gx = (pos[r + 1] - pos[l + 1]) / (pos[r] - pos[l]);
        const gz = (pos[f + 1] - pos[b + 1]) / (pos[f + 2] - pos[b + 2]);
        const up = 1 / Math.hypot(gx, 1, gz);
        let e = 0;
        for (const [bx, by, bz] of bulbs) {
          const dx = bx - pos[o];
          const dy = by - pos[o + 1];
          const dz = bz - pos[o + 2];
          const d = Math.hypot(dx, dy, dz);
          const facing = Math.max(0, (dy - gx * dx - gz * dz) * up / d);
          e += facing / (1 + (d / reach) ** 2);
        }
        e = e / (0.55 + e) * 1.2 * along * (1 - u ** 4);
        col[o] = e;
        col[o + 1] = e * 0.95;
        col[o + 2] = e * 0.88;
      }
    }
    mesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(index);
    mesh.geometry = g;
  }

  function placePipe(pipe, slot) {
    const zArch = pipe.z0 + 2;
    const mid = guideAt(zArch);
    const y = Math.min(heightAt(mid - ARCH.half, zArch), heightAt(mid + ARCH.half, zArch));
    put(arches, mid, y, zArch, 0);
    put(pipeBanners, mid, y + ARCH.height - 2.05, zArch + 0.1, 0);
    const from = pipe.z0 - TERRAIN.pipe.rampIn;
    const length = from - pipe.z1 - TERRAIN.pipe.rampOut;
    const deck = (s, z, off) => guideAt(z) + s * (PIPE_LIP + off);
    const bulbs = [];
    const perSide = Math.min(FLAGS / 2, Math.floor(length / 11) + 1);
    for (const s of [-1, 1]) {
      for (let i = 0; i < perSide; i++) {
        const z = from - length * i / (perSide - 1);
        const x = deck(s, z, 1.9);
        put(flags, x, heightAt(x, z), z, 0);
      }
      for (let i = 0; i < MASTS / 2; i++) {
        const z = from - length * (i + 0.5) / (MASTS / 2);
        const x = deck(s, z, 4.2);
        put(masts, x, heightAt(x, z), z, -s * Math.PI / 2);
        put(lamps, x, heightAt(x, z), z, -s * Math.PI / 2);
        bulbs.push([x, heightAt(x, z) + 9, z]);
      }
    }
    for (let i = 0; i < PEOPLE; i++) {
      const h = (n) => hash2(pipe.k * 64 + i, 8317, n);
      const s = i % 2 ? 1 : -1;
      const z = from - length * (0.12 + 0.76 * (i + h(2)) / PEOPLE);
      person(deck(s, z, 1.5 + h(1) * 1.1), z, s, slot, i, h);
    }
    lay(slot, pipe, function* () {
      yield* layPipeDye(dye[slot], pipe);
      yield* layLight(floodlit[slot], guideAt, 16, pipe.z0, pipe.z1, bulbs, 7);
    });
  }

  // Somebody watching, turned towards what is on the inner side of them
  function person(x, z, out, slot, i, h) {
    people.push({
      x, z, y: heightAt(x, z) - 0.03, out, slot,
      yaw: -out * (Math.PI / 2 - 0.35 + h(3) * 0.7),
      phase: h(4) * 6.28, pace: 7 + h(5) * 4, size: 0.92 + h(6) * 0.14,
      look: i, lean: 0, aside: 0,
    });
  }

  function place(hit, slot) {
    const zArch = hit.z + hit.face + ARCH.up;
    const y = Math.min(heightAt(hit.x - ARCH.half, zArch), heightAt(hit.x + ARCH.half, zArch));
    put(arches, hit.x, y, zArch, 0);
    put(banners, hit.x, y + ARCH.height - 2.05, zArch + 0.1, 0);
    const out = hit.side;
    const bulbs = [];
    for (const s of [-1, 1]) {
      const x = hit.x + s * (hit.halfWidth + 2.4);
      const z = hit.z + 5;
      put(masts, x, heightAt(x, z), z, 0.5 * -s);
      put(lamps, x, heightAt(x, z), z, 0.5 * -s);
      bulbs.push([x, heightAt(x, z) + 9, z]);
      BOARDS.forEach((metres, row) => {
        const bx = hit.x + s * (hit.halfWidth + 1.6);
        const bz = hit.z - metres;
        const by = heightAt(bx, bz) + 1.5;
        put(boards[row], bx, by, bz, -s * 0.35);
        put(posts, bx, by, bz, -s * 0.35);
      });
    }
    // The crowd stands behind a fence on the outer side, two deep
    const edge = hit.halfWidth + 3.4;
    for (let i = 0; i < 12; i++) {
      const z = hit.z + 6 - i * 2;
      const x = hit.x + out * edge;
      // Each panel runs from the snow at one end to the snow at the other,
      // sheared rather than turned so its post stays upright: level panels
      // stepped down a steep run-in like a row of separate boards
      const up = heightAt(x, z + 1);
      const down = heightAt(x, z - 1);
      m.makeBasis(along.set(0, (down - up) / 2, -1), Y, across).setPosition(x, (up + down) / 2, z);
      fence.setMatrixAt(fence.count++, m);
    }
    for (let i = 0; i < PEOPLE; i++) {
      const h = (n) => hash2(hit.k * 64 + i, 8317, n);
      const x = hit.x + out * (edge + 0.7 + (i % 2) * 1.05 + h(1) * 0.7);
      const z = hit.z + 6.6 - (i / PEOPLE) * 23 + h(2) * 0.8;
      person(x, z, out, slot, i, h);
    }
    lay(slot, hit, function* () {
      layDye(dye[slot], hit);
      yield* layLight(floodlit[slot], () => hit.x, 17, hit.z + hit.face + 8, hit.z - hit.lee - 34,
        bulbs, 26);
    });
  }

  /* The dye and the lamplight are sheets of thousands of height samples, and a
     feature is three hundred metres off when it first comes up. So each is
     laid once, a few rows a frame, and kept for as long as its feature is in
     range: laying all of them again at every rebuild was the longest frame of
     the ride. */
  const laid = Array.from({ length: LIVE }, () => ({ id: '', work: null, z: 0 }));
  const idOf = (it) => `${getWorldSeed()}:${it.z0 === undefined ? 'air' : 'pipe'}:${it.k}`;
  function lay(slot, it, sheets) {
    const at = laid[slot];
    if (at.id === idOf(it)) return;
    at.id = idOf(it);
    at.z = topOf(it);
    at.work = sheets();
  }
  function layMore(z) {
    for (const at of laid) {
      if (!at.work) continue;
      // Dropped beside it by a restart, it has to be there now
      const soon = z - at.z < 250;
      do if (at.work.next().done) at.work = null; while (at.work && soon);
      if (!soon) return;
    }
  }

  const still = [arches, banners, pipeBanners, posts, masts, lamps, flags, fence, ...boards];

  function rebuild(z) {
    builtAt = z;
    builtSeed = getWorldSeed();
    kickersIn(z - RENDER.fogFar - STEP, z + BEHIND, live);
    pipesIn(z - RENDER.fogFar - STEP, z + BEHIND, pipes);
    // Nearest first, and no further than there are slots for
    const both = [...live, ...pipes].sort((a, b) => topOf(b) - topOf(a)).slice(0, LIVE);
    for (const mesh of still) mesh.count = 0;
    people.length = 0;
    const ids = both.map(idOf);
    for (const at of laid) if (!ids.includes(at.id)) { at.id = ''; at.work = null; }
    both.forEach((it, i) => {
      const own = laid.findIndex((at) => at.id === ids[i]);
      (pipes.includes(it) ? placePipe : place)(it, own < 0 ? laid.findIndex((at) => !at.id) : own);
    });
    for (const mesh of still) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = mesh.count > 0;
    }
  }

  function update(dt, rider, night, excited) {
    const p = rider.pos;
    if (Math.abs(p.z - builtAt) > STEP || builtSeed !== getWorldSeed()) rebuild(p.z);
    clock += dt;
    cheer = Math.max(cheer - dt * 0.3, excited ? 1 : 0);
    const lit = clamp01(night * 2.5);
    lampMat.color.copy(lampWhite).multiplyScalar(0.25 + lit * 4.5);

    poolMat.opacity = lit * 0.5;
    layMore(p.z);
    for (let i = 0; i < LIVE; i++) {
      dye[i].visible = !!laid[i].id && !laid[i].work;
      floodlit[i].visible = lit > 0.01 && dye[i].visible;
    }

    for (const mesh of crowd) mesh.count = 0;
    flashes.count = 0;
    for (const who of people) {
      const far = Math.abs(who.z - p.z);
      if (far > 260) continue;
      const near = clamp01(1 - (far - 30) / 90);
      const joy = Math.max(cheer * clamp01(2 - far / 90), near * 0.45);
      const hop = Math.abs(Math.sin(clock * who.pace * 0.55 + who.phase)) * 0.34 * joy;
      // Out of the way, and back to the fence afterwards
      const dx = who.x + who.aside - p.x;
      const close = Math.abs(dx) < 2.6 && who.z - p.z < 3 && p.z - who.z < 14;
      who.aside += ((close ? (dx < 0 ? -3 : 3) : 0) - who.aside) * Math.min(1, dt * (close ? 9 : 1.5));
      const sway = Math.sin(clock * who.pace * 0.31 + who.phase) * (0.05 + 0.18 * joy);
      m.compose(at.set(who.x + who.aside, who.y + hop, who.z),
        q.setFromAxisAngle(Y, who.yaw + sway), scale.setScalar(who.size));
      const mesh = crowd[who.look % crowd.length];
      mesh.setMatrixAt(mesh.count++, m);
      // Somebody's camera, for one frame
      if (joy > 0.4 && flashes.count < 8 && Math.random() < dt * 0.5 * joy) {
        m.compose(at.set(who.x - who.out * 0.35, who.y + 1.5, who.z), q, scale.setScalar(1));
        flashes.setMatrixAt(flashes.count++, m);
      }
    }
    scale.setScalar(1);
    for (const mesh of [...crowd, flashes]) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* The kicker whose ramp is under (x, z), or null. */
  function kickerAt(x, z) {
    for (const hit of live) {
      if (Math.abs(x - hit.x) < hit.halfWidth && z < hit.z + hit.face && z > hit.z - hit.lee) return hit;
    }
    return null;
  }

  function reset() { builtAt = Infinity; cheer = 0; }

  return { group, live, update, kickerAt, reset };
}
