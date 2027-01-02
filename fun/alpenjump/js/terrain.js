/* The mountain the hill is built on: a wall rising on the jumper's left, a
   gorge falling away on the right, and the valley with its village far below
   the outrun. All of it is made here from noise, so there is nothing to load. */
import * as THREE from 'three';
import { hillY, hillHalf, HILL } from './model.js';
import { snowMaterial } from './snow.js';
import { dress } from './light.js';

const clamp = (v) => Math.min(1, Math.max(0, v));
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function value(i, j, seed) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, z, seed) {
  const i = Math.floor(x), j = Math.floor(z);
  let u = x - i, v = z - j;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  return (value(i, j, seed) * (1 - u) + value(i + 1, j, seed) * u) * (1 - v) + (value(i, j + 1, seed) * (1 - u) + value(i + 1, j + 1, seed) * u) * v;
}
function fbm(x, z, octaves, seed, ridged) {
  let sum = 0, weight = 0, k = 1;
  for (let o = 0; o < octaves; o++) {
    const n = noise(x / k + o * 17.3, z / k - o * 9.1, seed + o);
    sum += (ridged ? 1 - Math.abs(n * 2 - 1) : n) * k; weight += k; k *= 0.5;
  }
  return sum / weight;
}

/* The ground along the hill's own line: up behind the tower, down the
   landing hill, and on down into the valley past the stands. */
function axis(x) {
  if (x < 0) return -HILL.drop - 0.36 * x - 2.4 * (1 - Math.exp(x / 10));
  if (x <= HILL.end) return hillY(x);
  return hillY(HILL.end) + 0.05 * Math.min(x - HILL.end, 70) - 260 * smooth(HILL.end + 70, 1500, x);
}
const laneHalf = (x) => (x > -8 && x < HILL.end + 40 ? hillHalf(Math.min(x, HILL.end)) + 7 : 9);

/* The land as it lies, before anything is dug for the hill. */
export function natural(x, z) {
  const s = Math.max(0, Math.abs(z) - laneHalf(x));
  const t = smooth(0, 120, s);
  const flank = z < 0 ? 240 * (1 - Math.exp(-s / 700)) : 26 * (1 - Math.exp(-s / 60)) - 330 * (1 - Math.exp(-s / 900));
  const rough = t * ((fbm(x / 420, z / 420, 4, 1) - 0.5) * 110 + (fbm(x / 90, z / 90, 3, 7) - 0.5) * 16);
  const away = Math.hypot(x - 500, z);
  const peaks = smooth(1300, 4300, away) * (220 + 1750 * fbm(x / 2900, z / 2900, 5, 3, true) ** 1.7);
  return axis(x) + flank + rough + peaks;
}
// The snow of the landing hill is laid on its own; the land under it is cut 2.5 m down.
const cut = (x, z) => (x > -9 && x < HILL.end + 6 ? 2.5 * (1 - smooth(hillHalf(x) + 2, hillHalf(x) + 18, Math.abs(z))) : 0);

const TREES = { x: 300, halfX: 1080, halfZ: 980, line: 235 };
/* How thick the forest stands, 0 to 1. */
function wooded(x, z, y, up, least = 0.2) {
  if (x > -140 * HILL.scale && x < HILL.end + 90 && Math.abs(z) < laneHalf(x) + (x > 380 * HILL.scale ? 42 : 12)) return 0;
  const band = smooth(TREES.line + 40, TREES.line - 70, y), flat = smooth(0.74, 0.86, up);
  return band * flat * (least + (1 - least) * smooth(0.36, 0.6, fbm(x / 260, z / 260, 3, 21)));
}
// Where the forest is only painted it is painted whole, thinning towards the tree line:
// seen from across the valley a forest is one dark coat, not islands of trees.
const painted = (x, z, y, up, edge) => wooded(x, z, y, up, 0.2 + 0.5 * edge);
const slopeUp = (x, z, e) => {
  const gx = (natural(x - e, z) - natural(x + e, z)) / (2 * e), gz = (natural(x, z - e) - natural(x, z + e)) / (2 * e);
  const k = 1 / Math.hypot(gx, 1, gz);
  return [gx * k, k, gz * k];
};

function landMaterial() {
  return snowMaterial({
    key: 'land',
    pars: 'attribute vec2 aCover; varying vec2 vCover; varying vec3 vUp;',
    vertex: 'vCover = aCover; vUp = normal;',
    head: 'varying vec2 vCover; varying vec3 vUp; vec2 gCrag;',
    colour: `
      // Above the trees the mesh is too coarse for rock: the ridges come from the noise.
      float high = smoothstep(120.0, 520.0, vWorld.y) * smoothstep(250.0, 1400.0, far);
      vec2 e1 = vec2(0.006, 0.0), p1 = vWorld.xz * 0.0011, p2 = vWorld.zx * 0.0043;
      gCrag = vec2(texture2D(uNoise, p1 - e1.xy).b - texture2D(uNoise, p1 + e1.xy).b, texture2D(uNoise, p1 - e1.yx).b - texture2D(uNoise, p1 + e1.yx).b) * 5.5
        + vec2(texture2D(uNoise, p2 - e1.yx).b - texture2D(uNoise, p2 + e1.yx).b, texture2D(uNoise, p2 - e1.xy).b - texture2D(uNoise, p2 + e1.xy).b) * 2.2;
      gCrag *= high;
      float steep = 1.0 - normalize(vec3(vUp.x + gCrag.x, vUp.y, vUp.z + gCrag.y)).y;
      float n1 = texture2D(uNoise, vWorld.xz * 0.013).r, n2 = texture2D(uNoise, vWorld.xz * 0.0031).b;
      float strata = texture2D(uNoise, vec2(vWorld.y * 0.011 + n2 * 0.3, dot(vWorld.xz, vec2(0.0007)))).r;
      float bare = smoothstep(0.22, 0.34, steep + (strata - 0.5) * 0.18 + (n1 - 0.5) * 0.12);
      vec3 rock = mix(vec3(0.17, 0.155, 0.15), vec3(0.34, 0.30, 0.27), strata);
      diffuseColor.rgb = mix(diffuseColor.rgb, rock, bare * 0.9);
      // Where no tree stands as a tree, the forest is painted: broken at its edges, and snow between the crowns.
      // The noise repeats every few dozen metres; bent and turned it does not show as rows of dots.
      vec2 bent = vWorld.xz + (texture2D(uNoise, vWorld.zx * 0.0019).rg - 0.5) * 90.0;
      float breakup = texture2D(uNoise, vWorld.xz * 0.0031).r * 0.40 + texture2D(uNoise, bent * 0.0113).g * 0.30 + texture2D(uNoise, bent.yx * 0.037).r * 0.30;
      float crowns = texture2D(uNoise, mat2(0.8, 0.6, -0.6, 0.8) * bent * 0.021).g * 0.55 + texture2D(uNoise, bent * 0.0063).r * 0.25 + (n2 - 0.5) * 0.5 + 0.1;
      float wood = smoothstep(0.40, 0.58, min(1.0, vCover.x * 1.5) * 0.8 + breakup * 0.55 - 0.12) * (1.0 - bare) * mix(0.10, 1.0, vCover.y);
      float gaps = smoothstep(0.30, 0.52, crowns) * (0.75 + 0.25 * smoothstep(3000.0, 800.0, far)) + 0.22 * smoothstep(800.0, 3000.0, far);
      vec3 needles = mix(vec3(0.030, 0.048, 0.040), vec3(0.085, 0.115, 0.095), texture2D(uNoise, vWorld.xz * 0.05).r);
      diffuseColor.rgb = mix(diffuseColor.rgb, needles, wood * min(1.0, gaps));
      wood *= min(1.0, gaps);
      snowy = (1.0 - bare) * (1.0 - wood);`,
    relief: 'slope += gCrag;',
  });
}

function grid(nx, nz, at, flip) {
  const position = new Float32Array(nx * nz * 3), normal = new Float32Array(nx * nz * 3), cover = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const o = j * nx + i, v = at(i, j);
    position.set(v.p, o * 3); normal.set(v.n, o * 3); cover.set(v.c, o * 2);
  }
  const index = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let w = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i;
    const b = flip ? 1 : nx, c = flip ? nx : 1;
    index[w++] = a; index[w++] = a + b; index[w++] = a + c;
    index[w++] = a + c; index[w++] = a + b; index[w++] = a + nx + 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('aCover', new THREE.BufferAttribute(cover, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

export function createTerrain() {
  const group = new THREE.Group(), material = landMaterial();
  const inside = (x, z) => Math.max(Math.abs(x - TREES.x) / TREES.halfX, Math.abs(z) / TREES.halfZ);

  // Round the hill, a fine square of ground; its rim is turned down to hide the join.
  const CELL = 8, x0 = -780, z0 = -1000, nx = 271, nz = 251;
  const near = grid(nx, nz, (i, j) => {
    const x = x0 + i * CELL, z = z0 + j * CELL, rim = i === 0 || j === 0 || i === nx - 1 || j === nz - 1;
    const y = natural(x, z), n = slopeUp(x, z, 4);
    const edge = smooth(0.86, 1, inside(x, z));
    return { p: [x, y - cut(x, z) - (rim ? 25 : 0), z], n, c: [painted(x, z, y, n[1], edge), edge] };
  });
  const nearMesh = new THREE.Mesh(near, material);
  nearMesh.receiveShadow = true;
  group.add(nearMesh);

  // Beyond it, rings that widen with distance out to the far peaks.
  const AROUND = 240, RINGS = 84, FROM = 860, TO = 17000;
  const far = grid(AROUND + 1, RINGS, (i, j) => {
    const r = FROM * (TO / FROM) ** (j / (RINGS - 1)), a = (i / AROUND) * Math.PI * 2;
    const x = 300 + Math.sin(a) * r, z = -Math.cos(a) * r, y = natural(x, z), n = slopeUp(x, z, Math.max(6, r * 0.012));
    return { p: [x, y - 8 * (1 - smooth(1000, 1500, r)), z], n, c: [painted(x, z, y, n[1], 1), 1] };
  }, true);
  const farMesh = new THREE.Mesh(far, material);
  farMesh.frustumCulled = false;
  group.add(farMesh);

  /* Where each tree stands, in the list buildForest reads:
     x, y, z in tenths of a metre, then kind and size packed into one number. */
  const list = [];
  const SPACE = 8.5;
  for (let j = 0; j < (2 * TREES.halfZ) / SPACE; j++) for (let i = 0; i < (2 * TREES.halfX) / SPACE; i++) {
    const x = TREES.x - TREES.halfX + (i + value(i, j, 51)) * SPACE, z = -TREES.halfZ + (j + value(i, j, 52)) * SPACE;
    const y = natural(x, z), n = slopeUp(x, z, 3);
    if (value(i, j, 53) > wooded(x, z, y, n[1]) * 0.8) continue;
    list.push(x * 10, y * 10, z * 10, (Math.floor(value(i, j, 54) * 127) << 8) | Math.floor(125 + value(i, j, 55) * 120));
  }

  return { group, trees: Int16Array.from(list) };
}

/* The village on the valley floor, a kilometre and a half away and six
   hundred metres down: it is there to be looked down on. */
export function buildVillage() {
  const walls = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const roof = new THREE.CylinderGeometry(0.02, 0.86, 0.55, 4, 1).rotateY(Math.PI / 4).translate(0, 1.27, 0);
  const COUNT = 170;
  const paint = ['#cfc3ab', '#8b6a4c', '#6e5440', '#b9a689', '#5b4431', '#7a5c40'];
  const house = new THREE.InstancedMesh(walls, dress(new THREE.MeshStandardMaterial({ roughness: 0.9 })), COUNT);
  const top = new THREE.InstancedMesh(roof, snowMaterial({ key: 'roof' }), COUNT);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
  let placed = 0;
  for (let i = 0; placed < COUNT && i < 4000; i++) {
    // Along a street that follows the valley, thick at the church and thin at the ends.
    const along = (value(i, 1, 61) - 0.5) * 2, off = (value(i, 2, 62) - 0.5) * (260 - 150 * Math.abs(along));
    const x = 1560 + along * 420 + off * 0.5, z = 640 + along * 330 - off;
    const n = slopeUp(x, z, 12);
    if (n[1] < 0.93) continue;
    const w = 9 + value(i, 3, 63) * 7, d = 8 + value(i, 4, 64) * 6, h = 5.5 + value(i, 5, 65) * 4;
    q.setFromAxisAngle(up, 0.66 + (value(i, 6, 66) - 0.5) * 0.5);
    m.compose(new THREE.Vector3(x, natural(x, z) - 0.5, z), q, new THREE.Vector3(w, h, d));
    house.setMatrixAt(placed, m); top.setMatrixAt(placed, m);
    house.setColorAt(placed, tint.set(paint[i % paint.length]));
    placed++;
  }
  house.count = top.count = placed;
  house.frustumCulled = top.frustumCulled = false;
  const group = new THREE.Group().add(house, top);
  // At night the windows are lit; from up here a house is one warm point.
  group.userData.light = (hour) => house.material.emissive.setRGB(1, 0.55, 0.2).multiplyScalar(hour.indoors > 1 ? hour.indoors * 0.6 : 0);
  // The church: a nave, and a tower with a spire.
  const stone = dress(new THREE.MeshStandardMaterial({ color: '#e6dfd2', roughness: 0.9 }));
  const cx = 1575, cz = 655, cy = natural(cx, cz);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(7, 30, 7).translate(0, 15, 0), stone);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(5.4, 17, 4).rotateY(Math.PI / 4).translate(0, 38.5, 0), dress(new THREE.MeshStandardMaterial({ color: '#3a4a44', roughness: 0.6 })));
  const nave = new THREE.Mesh(new THREE.BoxGeometry(11, 12, 26).translate(0, 6, 17), stone);
  for (const part of [tower, spire, nave]) { part.position.set(cx, cy - 1, cz); part.rotation.y = 0.66; group.add(part); }
  return group;
}
