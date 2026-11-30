/* The bike and rider models are what the rest of the game takes them for.

   bike.glb and rider.glb are read through js/glb.js, as the game reads
   them: the contracted nodes and no others, inside their triangle budgets,
   built from the same BIKE.geom and RIDER.skeleton the physics and the rig
   use, carrying the mount points the rig stands the rider on, every
   material role given a look, the wheels round and on their axles. Then
   js/bike-model.js builds the drawn model with three in Node, once from the
   files and once from its stand-ins alone: few draw calls, every material
   through the atmosphere, mirrored limbs still facing out.

     node tests/models-check.mjs        (from fun/steil) */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { parseGlb } from '../js/glb.js';
import { SEGMENTS } from '../js/rig.js';
import { createSnapshot } from '../js/snapshot.js';
import { createBikeModel } from '../js/bike-model.js';
import * as config from '../js/config.js';

const { BIKE, RIDER } = config;
const g = BIKE.geom, sk = RIDER.skeleton;

function read(name) {
  const bytes = readFileSync(new URL(`../assets/models/${name}`, import.meta.url));
  return parseGlb(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}
const near = (a, b, tolerance, label) => {
  if (Array.isArray(b)) {
    assert.ok(Array.isArray(a) && a.length === b.length, `${label}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
    b.forEach((value, i) => near(a[i], value, tolerance, label));
    return;
  }
  assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
};

/* ---- the files ---- */

const FILES = {
  'bike.glb': { budget: 9000, nodes: ['bike_frame', 'bike_fork', 'bike_wheel_f', 'bike_wheel_r', 'bike_crank', 'bike_pedal'] },
  'rider.glb': {
    budget: 12000,
    nodes: ['rider_pelvis', 'rider_torso', 'rider_head', 'rider_upperArm', 'rider_foreArm', 'rider_hand', 'rider_thigh', 'rider_shin', 'rider_foot'],
  },
};
const nodes = {};
const used = new Set();
const triangles = {};
for (const [file, { budget, nodes: names }] of Object.entries(FILES)) {
  const parsed = read(file);
  assert.deepEqual(Object.keys(parsed).sort(), names.slice().sort(), `${file}: the nodes are exactly ${names.join(', ')}`);
  let count = 0;
  for (const [name, node] of Object.entries(parsed)) {
    for (const { role, attributes, index } of node.prims) {
      const { POSITION: position, NORMAL: normal } = attributes;
      assert.ok(position && normal, `${name}: POSITION and NORMAL`);
      assert.equal(position.length, normal.length, `${name}: one normal per vertex`);
      assert.ok(role in RIDER.looks, `${name}: role "${role}" has no look in RIDER.looks`);
      used.add(role);
      assert.equal(index.length % 3, 0, `${name}/${role}: whole triangles`);
      const vertices = position.length / 3;
      for (let i = 0; i < index.length; i++) assert.ok(index[i] < vertices, `${name}/${role}: index out of range`);
      for (let i = 0; i < position.length; i += 3) {
        assert.ok(Number.isFinite(position[i] + position[i + 1] + position[i + 2]), `${name}/${role}: position not finite`);
        assert.ok(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-3, `${name}/${role}: normal not unit`);
      }
      count += index.length / 3;
    }
    triangles[name] = node.prims.reduce((n, p) => n + p.index.length / 3, 0);
  }
  assert.ok(count <= budget, `${file}: ${count} triangles, budget ${budget}`);
  triangles[file] = count;
  Object.assign(nodes, parsed);
}
for (const role of Object.keys(RIDER.looks)) assert.ok(used.has(role), `RIDER.looks.${role} is on nothing in the models`);
for (const [role, [colour, roughness, metalness]] of Object.entries(RIDER.looks)) {
  assert.match(colour, /^#[0-9a-f]{6}$/, `RIDER.looks.${role} colour`);
  assert.ok(roughness >= 0 && roughness <= 1 && metalness >= 0 && metalness <= 1, `RIDER.looks.${role} roughness and metalness`);
}

/* ---- the numbers the models were built from ---- */

const extras = (name) => nodes[name].extras;
assert.deepEqual(Object.keys(extras('bike_frame').geom).sort(), Object.keys(g).sort(), 'bike_frame.geom has the keys of BIKE.geom');
for (const [key, value] of Object.entries(g)) near(extras('bike_frame').geom[key], value, 1e-4, `bike_frame.geom.${key}`);
near(extras('bike_fork').gripAxis, RIDER.pose.gripAxis, 1e-4, 'bike_fork.gripAxis is RIDER.pose.gripAxis');
near(Math.hypot(...RIDER.pose.gripAxis), 1, 1e-4, 'RIDER.pose.gripAxis is a direction');
near(extras('bike_pedal').top, RIDER.pose.pedalTop, 1e-4, 'bike_pedal.top is RIDER.pose.pedalTop');
const SKELETON = {
  rider_pelvis: { hip: 'hip', waist: 'waist' },
  rider_torso: { shoulder: 'shoulder', neck: 'neck' },
  rider_upperArm: { len: 'upperArm' },
  rider_foreArm: { len: 'foreArm' },
  rider_hand: { palm: 'palm' },
  rider_thigh: { len: 'thigh' },
  rider_shin: { len: 'shin' },
  rider_foot: { sole: 'sole' },
};
const carried = new Set();
for (const [name, keys] of Object.entries(SKELETON)) {
  for (const [extra, key] of Object.entries(keys)) {
    near(extras(name)[extra], sk[key], 1e-4, `${name}.${extra} is RIDER.skeleton.${key}`);
    carried.add(key);
  }
}
assert.deepEqual([...carried].sort(), Object.keys(sk).sort(), 'every RIDER.skeleton number is carried by rider.glb');

/* ---- the shapes agree with those numbers ---- */

function bounds(name, keep = () => true) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const { role, attributes: { POSITION: p } } of nodes[name].prims) {
    for (let i = 0; i < p.length; i += 3) {
      if (!keep(role, p[i], p[i + 1], p[i + 2])) continue;
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
    }
  }
  return { lo, hi };
}

/* Wheels: the tread's outermost points, in every 15° of the circle, lie on
   geom.wheelRadius about the node's origin, which is the axle. */
let roundness = 0;
for (const name of ['bike_wheel_f', 'bike_wheel_r']) {
  const rim = new Float64Array(24);
  for (const { role, attributes: { POSITION: p } } of nodes[name].prims) {
    if (role !== 'tyre') continue;
    for (let i = 0; i < p.length; i += 3) {
      const angle = Math.atan2(p[i + 1], p[i + 2]) + Math.PI;
      const bin = Math.min(23, Math.floor(angle / (Math.PI / 12)));
      rim[bin] = Math.max(rim[bin], Math.hypot(p[i + 1], p[i + 2]));
    }
  }
  for (const r of rim) {
    roundness = Math.max(roundness, Math.abs(r - g.wheelRadius));
    assert.ok(Math.abs(r - g.wheelRadius) < 0.002, `${name}: the tread is ${(r * 1000).toFixed(1)} mm from the axle, not ${g.wheelRadius * 1000}`);
  }
  const { lo, hi } = bounds(name, (role) => role === 'tyre');
  for (const k of [1, 2]) assert.ok(Math.abs(lo[k] + hi[k]) < 0.002, `${name}: the tyre is centred on its axle`);
  assert.ok(Math.abs(lo[0] + hi[0]) < 0.002, `${name}: the tyre is centred on the wheel's plane`);
}
// The grip's middle is inside the left grip; the pedal's pins end at `top`; the sole is flat at sole[0].
{
  const { lo, hi } = bounds('bike_fork', (role, x) => role === 'grip' && x > 0);
  g.grip.forEach((v, k) => assert.ok(v > lo[k] && v < hi[k], `geom.grip is inside the left grip (axis ${k})`));
  near(bounds('bike_pedal').hi[1], RIDER.pose.pedalTop, 5e-4, 'the pedal pins end at top');
  near(bounds('bike_pedal').lo[1], -RIDER.pose.pedalTop, 5e-4, 'the pedal is the same upside down');
  near(bounds('rider_foot', (role) => role === 'sole').lo[1], sk.sole[0], 1e-3, 'the sole is at sole[0]');
  // geom.seat is the saddle's top where it is widest, a little below its kicked-up nose and tail.
  const seat = bounds('bike_frame', (role, x, y, z) => role === 'seat' && Math.abs(z - g.seat[1]) < 0.01);
  near(seat.hi[1], g.seat[0], 0.005, 'the saddle top at geom.seat');
}

/* ---- the drawn model ---- */

/* bike-model.js fetches the files by URL; Node's fetch does not read file:
   URLs, so this one does, or fails on demand. */
let refuse = false;
const nodeFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (!String(url).startsWith('file:')) return nodeFetch(url);
  if (refuse) throw new Error('refused');
  return new Response(readFileSync(new URL(url)));
};
const warnings = [];
const consoleWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));

const applied = [];
const atmosphere = {
  apply(material, opts = {}) {
    material.userData.steil = true;
    applied.push({ material, opts });
    return material;
  },
};
function build() {
  const scene = new THREE.Scene();
  const model = createBikeModel(THREE, { scene, atmosphere, config, tier: 'low', mobile: false });
  return { scene, model };
}
function meshes(root) {
  const list = [];
  root.traverse((o) => { if (o.isMesh) list.push(o); });
  return list;
}
/* Share of triangles whose winding (counter-clockwise is the front) faces
   the way their vertex normals do: a mirrored mesh with its index order
   left alone would score about zero. */
function outward(geometry) {
  const p = geometry.attributes.position.array, n = geometry.attributes.normal.array, index = geometry.index.array;
  let good = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * (n[a] + n[b] + n[c]) + fy * (n[a + 1] + n[b + 1] + n[c + 1]) + fz * (n[a + 2] + n[b + 2] + n[c + 2]) > 0) good++;
  }
  return good / (index.length / 3);
}
function checkDrawn(model, label) {
  const list = meshes(model.root);
  assert.ok(list.length <= 24, `${label}: ${list.length} draw calls for bike and rider`);
  const pieces = model.root.children.map((child) => child.name);
  assert.deepEqual(pieces, SEGMENTS, `${label}: one group per rig segment, in SEGMENTS order`);
  let worst = 1;
  for (const mesh of list) {
    assert.ok(mesh.castShadow, `${label}: ${mesh.name} casts a shadow`);
    assert.ok(mesh.material.isMeshStandardMaterial && mesh.material.userData.steil, `${label}: ${mesh.name} is a MeshStandardMaterial through atmosphere.apply`);
    const share = outward(mesh.geometry);
    worst = Math.min(worst, share);
    assert.ok(share > 0.97, `${label}: ${mesh.name} has ${(100 * (1 - share)).toFixed(1)}% of its faces turned inside out`);
  }
  // A right limb is its left limb in a mirror: the same points with x negated.
  for (const limb of ['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot']) {
    const [left, right] = ['l', 'r'].map((side) => model.root.getObjectByName(`rider_${limb}_${side}`).children[0].geometry.attributes.position.array);
    assert.equal(left.length, right.length, `${label}: ${limb} twins`);
    for (let i = 0; i < left.length; i += 3) {
      assert.ok(left[i] === -right[i] && left[i + 1] === right[i + 1] && left[i + 2] === right[i + 2], `${label}: rider_${limb}_r mirrors rider_${limb}_l`);
    }
  }
  // The model follows a snapshot: the root at the frame's pose, every piece where the rig put it.
  const snap = Object.assign(createSnapshot(), { px: 3, py: 2000, pz: -4, qx: 0, qy: Math.sin(0.4), qz: 0, qw: Math.cos(0.4), speed: 8, vz: 8 });
  model.update({ snap, dt: 1 / 60, time: 0, mode: 'playing', reducedMotion: false });
  assert.deepEqual(model.root.position.toArray(), [3, 2000, -4], `${label}: root at the frame`);
  model.root.children.forEach((group, i) => {
    assert.ok(group.position.toArray().every((v, k) => Math.abs(v - model.pose[i * 7 + k]) < 1e-6), `${label}: ${group.name} placed by the rig`);
  });
  return { list, worst };
}

const loaded = build();
const standIn = checkDrawn(loaded.model, 'stand-ins');
await loaded.model.ready;
assert.deepEqual(warnings, [], 'the models load without a warning');
const drawn = checkDrawn(loaded.model, 'models');
const drawnTriangles = drawn.list.reduce((n, mesh) => n + mesh.geometry.index.count / 3, 0);
const node = (segment) => (segment.startsWith('bike_pedal') ? 'bike_pedal' : segment.startsWith('rider_') ? segment.replace(/_[lr]$/, '') : segment);
const expected = SEGMENTS.reduce((n, segment) => n + triangles[node(segment)], 0);
assert.equal(drawnTriangles, expected, 'the drawn pieces are the files\' nodes, the pedal and the limbs twice');
assert.ok(new Set(drawn.list.map((mesh) => mesh.material)).size <= 2, 'one material, and its twin for the thin parts');
// The thin parts take no shadow from the rider's map; three's own flag means nothing once atmosphere.apply has the light loop.
for (const mesh of drawn.list) {
  const opts = applied.find((a) => a.material === mesh.material).opts;
  assert.equal(opts.riderShadow !== false, mesh.receiveShadow, `${mesh.name}: receiveShadow agrees with the material`);
}

// A failed load keeps the stand-ins, warns, and still resolves.
refuse = true;
const failed = build();
const before = meshes(failed.model.root).map((mesh) => mesh.geometry);
await failed.model.ready;
assert.equal(warnings.length, 1, 'a failed load warns once');
assert.deepEqual(meshes(failed.model.root).map((mesh) => mesh.geometry), before, 'a failed load keeps the stand-ins');
console.warn = consoleWarn;
globalThis.fetch = nodeFetch;

/* ---- assets/ in all (DESIGN §5: at most 20 MB, no file over 4 MB) ---- */

const assets = fileURLToPath(new URL('../assets/', import.meta.url));
let total = 0, biggest = ['', 0];
(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { walk(path); continue; }
    const { size } = statSync(path);
    total += size;
    if (size > biggest[1]) biggest = [path.slice(assets.length), size];
  }
})(assets);
assert.ok(total <= 20 * 2 ** 20, `assets/ holds ${(total / 2 ** 20).toFixed(2)} MB`);
assert.ok(biggest[1] <= 4 * 2 ** 20, `${biggest[0]} is ${(biggest[1] / 2 ** 20).toFixed(2)} MB`);

const MB = (n) => (n / 2 ** 20).toFixed(2);
console.log(`models-check ok: bike.glb ${triangles['bike.glb']} and rider.glb ${triangles['rider.glb']} triangles, extras match BIKE.geom and RIDER.skeleton, `
  + `tread round within ${(roundness * 1000).toFixed(2)} mm; drawn as ${drawn.list.length} meshes (${drawnTriangles} triangles), stand-ins ${standIn.list.length}, `
  + `faces outward ≥ ${(100 * Math.min(drawn.worst, standIn.worst)).toFixed(1)}%; assets/ ${MB(total)} MB, largest ${biggest[0]} ${MB(biggest[1])} MB`);
