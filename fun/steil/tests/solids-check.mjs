// Run from fun/steil: node tests/solids-check.mjs
import assert from 'node:assert/strict';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { createGround } from '../js/ground.js';
import { flatDem } from '../js/dem.js';
import { scatterAll } from '../js/scatter.js';
import { createSolids, registerSolids, SOLID, SOLID_SIZES } from '../js/solids.js';

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} / ${expected}`);
const out = new Float32Array(5 * 16);

/* ------------------------------------------------------------ cylinders */
{
  const solids = createSolids();
  solids.addCylinder(10, 20, 0.5, 100, 110, SOLID.tree);
  // A sphere 0.3 m in radius, its centre 0.6 m east of the axis: 0.2 m deep, pushed east.
  assert.equal(solids.query(10.6, 105, 20, 0.3, out), 1);
  near(out[0], 1, 1e-6, 'nx');
  near(out[1], 0, 1e-6, 'nz');
  near(out[2], 0.2, 1e-6, 'depth');
  assert.equal(out[3], SOLID.tree);
  assert.equal(out[4], 110);
  // North-west of it, on the diagonal.
  assert.equal(solids.query(10 - 0.4, 105, 20 - 0.4, 0.3, out), 1);
  near(out[0], -Math.SQRT1_2, 1e-6, 'nx diagonal');
  near(out[1], -Math.SQRT1_2, 1e-6, 'nz diagonal');
  near(out[2], 0.8 - Math.hypot(0.4, 0.4), 1e-6, 'depth diagonal');
  assert.equal(solids.query(10.81, 105, 20, 0.3, out), 0, 'clear of it');
  assert.equal(solids.query(10.6, 110.31, 20, 0.3, out), 0, 'over its top');
  assert.equal(solids.query(10.6, 99.69, 20, 0.3, out), 0, 'under its floor');
  assert.equal(solids.query(10.6, 110.2, 20, 0.3, out), 1, 'grazing its top');
}

/* ------------------------------------------------------------ boxes with yaw */
{
  const solids = createSolids();
  const yaw = 0.5;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Local +x is (cos, −sin) in the world, local +z is (sin, cos).
  const world = (u, v) => [u * c + v * s, -u * s + v * c];
  solids.addBox(50, -30, 2, 1, yaw, 0, 3, SOLID.building);
  // 0.1 m beyond the +x face, sphere 0.3: 0.2 deep, pushed along local +x.
  let [x, z] = world(2.1, 0.3);
  assert.equal(solids.query(50 + x, 1, -30 + z, 0.3, out), 1);
  near(out[0], c, 1e-6, 'box nx +x face');
  near(out[1], -s, 1e-6, 'box nz +x face');
  near(out[2], 0.2, 1e-6, 'box depth +x face');
  assert.equal(out[3], SOLID.building);
  assert.equal(out[4], 3);
  // Inside near the −z face: out through it.
  [x, z] = world(0.5, -0.9);
  assert.equal(solids.query(50 + x, 1, -30 + z, 0.3, out), 1);
  near(out[0], -s, 1e-6, 'box nx inside');
  near(out[1], -c, 1e-6, 'box nz inside');
  near(out[2], 0.3 + 0.1, 1e-6, 'box depth inside');
  // Off a corner, along the diagonal.
  [x, z] = world(2.1, 1.1);
  assert.equal(solids.query(50 + x, 1, -30 + z, 0.3, out), 1);
  const [ex, ez] = world(Math.SQRT1_2, Math.SQRT1_2);
  near(out[0], ex, 1e-6, 'corner nx');
  near(out[1], ez, 1e-6, 'corner nz');
  near(out[2], 0.3 - Math.hypot(0.1, 0.1), 1e-6, 'corner depth');
  [x, z] = world(2.4, 0);
  assert.equal(solids.query(50 + x, 1, -30 + z, 0.3, out), 0, 'clear of the box');
}

/* ------------------------------------------------------------ the grid */
{
  // A box across many cells is met once; the output never overflows.
  const solids = createSolids(4);
  solids.addBox(0, 0, 30, 0.5, 0, 0, 2, SOLID.post);
  assert.equal(solids.query(5, 1, 0.6, 0.3, out), 1);
  for (let k = 0; k < 10; k++) solids.addCylinder(100 + 0.01 * k, 0, 1, 0, 2, SOLID.rock);
  const small = new Float32Array(15);
  assert.equal(solids.query(100, 1, 0.5, 0.3, small), 3);
  assert.equal(solids.query(100, 1, 0.5, 0.3, out), 10);
}

/* ------------------------------------------------------------ the course */
const track = buildTrack(COURSE);
const ground = createGround(track, flatDem({}));
const scattered = scatterAll(ground, track);
const solids = registerSolids(createSolids(), scattered);
{
  const { trees, rocks, fencePosts, tapePoles, props } = scattered;
  let rails = 0;
  for (let i = 0; i + 1 < fencePosts.count; i++) if (fencePosts.run[i] === fencePosts.run[i + 1]) rails++;
  let boxes = 0;
  const names = ['startHut', 'finishArch', 'chalet', 'sign', 'bridge', 'hayBarn'];
  for (let i = 0; i < props.count; i++) boxes += SOLID_SIZES.props[names[props.kind[i]]]?.length ?? 0;
  assert.equal(solids.count, trees.count + rocks.count + fencePosts.count + rails + tapePoles.count + boxes);

  // Every tree answers at its own trunk, as a tree, with its top.
  for (let i = 0; i < trees.count; i += 7) {
    const n = solids.query(trees.x[i] + 0.1, trees.y[i] + 1, trees.z[i], 0.3, out);
    let found = false;
    for (let k = 0; k < n; k++) {
      if (out[k * 5 + 3] === SOLID.tree && Math.abs(out[k * 5 + 4] - (trees.y[i] + SOLID_SIZES.trees[trees.kind[i]].h * trees.scale[i])) < 1e-3) found = true;
    }
    assert.ok(found, `tree ${i} is a solid`);
  }
  // Rocks collide at their own radius.
  for (let i = 0; i < rocks.count; i++) {
    const n = solids.query(rocks.x[i] + rocks.r[i] + 0.29, rocks.y[i] + 0.2, rocks.z[i], 0.3, out);
    assert.ok([...Array(n).keys()].some((k) => out[k * 5 + 3] === SOLID.rock), `rock ${i}`);
  }
}

// The grid answers exactly what testing every solid would.
{
  const brute = createSolids(1e6);
  registerSolids(brute, scattered);
  const random = seeded(5);
  const b = track.bounds;
  const a = new Float32Array(5 * 64), c = new Float32Array(5 * 64);
  let hits = 0;
  for (let k = 0; k < 20000; k++) {
    const x = b.minX - 50 + random() * (b.maxX - b.minX + 100), z = b.minZ - 50 + random() * (b.maxZ - b.minZ + 100);
    const y = ground.height(x, z, null) + 0.5;
    const r = 0.2 + 2 * random();
    const n = solids.query(x, y, z, r, a), m = brute.query(x, y, z, r, c);
    assert.equal(n, m, `hit count at ${x}, ${z}`);
    const key = (o, i) => [o[i], o[i + 1], o[i + 2], o[i + 3], o[i + 4]].map((v) => v.toFixed(5)).join();
    const sa = [...Array(n).keys()].map((i) => key(a, i * 5)).sort(), sc = [...Array(m).keys()].map((i) => key(c, i * 5)).sort();
    assert.deepEqual(sa, sc);
    hits += n;
  }
  assert.ok(hits > 100, `${hits} hits in the random queries`);
}

// Cost: the bike asks a handful of times per step.
const t0 = performance.now();
let sum = 0;
const random = seeded(9);
const frame = {};
for (let k = 0; k < 200000; k++) {
  track.frameAt(random() * track.length, frame);
  sum += solids.query(frame.x + 4 * (random() - 0.5), frame.y + 1, frame.z, 0.3, out);
}
const ns = (performance.now() - t0) * 1e6 / 200000;
assert.ok(ns < 5000, `a query takes ${ns} ns`);
console.log(`solids-check ok: ${solids.count} solids from the course, ${sum} hits in 200k queries along the trail at ${ns.toFixed(0)} ns each`);
