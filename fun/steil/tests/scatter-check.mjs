// Run from fun/steil: node tests/scatter-check.mjs
import assert from 'node:assert/strict';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { createGround } from '../js/ground.js';
import { flatDem } from '../js/dem.js';
import { TERRAIN } from '../js/config.js';
import { scatterAll, PROP_KINDS } from '../js/scatter.js';

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const S = TERRAIN.scatter;
const track = buildTrack(COURSE);
const ground = createGround(track, flatDem({}));
const t0 = performance.now();
const sets = scatterAll(ground, track);
const ms = performance.now() - t0;

// Same course, same ground: the same bytes.
const again = scatterAll(ground, track);
for (const [name, set] of Object.entries(sets)) {
  for (const [column, values] of Object.entries(set)) {
    if (column === 'count') continue;
    assert.deepEqual(again[name][column], values, `${name}.${column} is deterministic`);
  }
}

// Shapes.
const base = { x: Float32Array, y: Float32Array, z: Float32Array, yaw: Float32Array, scale: Float32Array, kind: Uint8Array };
const extra = { rocks: { r: Float32Array }, tapePoles: { s: Float32Array, side: Int8Array }, fencePosts: { run: Uint16Array } };
for (const name of ['trees', 'farTrees', 'rocks', 'flowers', 'fencePosts', 'tapePoles', 'props']) {
  const set = sets[name];
  assert.ok(set, name);
  for (const [column, Type] of Object.entries({ ...base, ...extra[name] })) {
    assert.ok(set[column] instanceof Type, `${name}.${column} is a ${Type.name}`);
    assert.equal(set[column].length, set.count, `${name}.${column} length`);
  }
}
for (const name of ['trees', 'farTrees', 'rocks', 'flowers', 'tapePoles', 'props']) assert.ok(sets[name].count > 0, `some ${name}`);

// Every base is on the ground.
const random = seeded(1);
for (const set of Object.values(sets)) {
  for (let k = 0; k < 200 && set.count; k++) {
    const i = Math.floor(random() * set.count);
    assert.ok(Math.abs(set.y[i] - Math.fround(ground.height(set.x[i], set.z[i], null))) < 1e-3);
  }
}

/* ---------------------------------------------------------- exclusions */
const spot = { s: 0, d: 0, dist: 0 };
const frame = {};
const berms = track.features.filter((f) => f.type === 'berm');
function trailGap(x, z) {
  track.locate(x, z, null, spot);
  if (spot.s < 0 || spot.s > track.length) return { gap: Infinity };
  track.frameAt(spot.s, frame);
  return { gap: Math.abs(spot.d) - frame.halfWidth, s: spot.s, d: spot.d };
}
for (const name of ['trees', 'farTrees']) {
  const set = sets[name];
  for (let i = 0; i < set.count; i++) {
    const { gap, s, d } = trailGap(set.x[i], set.z[i]);
    assert.ok(gap >= S.trees.clear - 1e-3, `${name} ${i} stands ${gap.toFixed(2)} m from the tread`);
    for (const berm of berms) {
      if (s > berm.s0 && s < berm.s1 && berm.side * d > 0) assert.ok(gap >= S.trees.runoff, `${name} ${i} in a berm's run-off`);
    }
  }
}
for (let i = 0; i < sets.rocks.count; i++) {
  const { gap } = trailGap(sets.rocks.x[i], sets.rocks.z[i]);
  assert.ok(gap - sets.rocks.r[i] >= S.rocks.clear - 1e-3, `rock ${i} reaches within ${(gap - sets.rocks.r[i]).toFixed(2)} m of the tread`);
  const [height, aspect] = TERRAIN.rocks[sets.rocks.kind[i]];
  assert.ok(Math.abs(sets.rocks.r[i] - sets.rocks.scale[i] * height / aspect) < 1e-4, 'a rock carries its collision radius');
}
for (let i = 0; i < sets.flowers.count; i++) assert.ok(trailGap(sets.flowers.x[i], sets.flowers.z[i]).gap > 0, 'no flowers on the tread');
// Near trees keep clear of rocks.
for (let i = 0; i < sets.trees.count; i++) {
  for (let k = 0; k < sets.rocks.count; k++) {
    const dx = sets.trees.x[i] - sets.rocks.x[k], dz = sets.trees.z[i] - sets.rocks.z[k];
    assert.ok(dx * dx + dz * dz >= sets.rocks.r[k] ** 2, `tree ${i} grows out of rock ${k}`);
  }
}

/* ---------------------------------------------------------- densities */
/* Trees per area against biomeAt().trees, in discs within the near band and
   beyond it, away from the trail (whose clearance thins the count). */
function density(set, inBand, spacing) {
  const cell = 16;
  const grid = new Map();
  for (let i = 0; i < set.count; i++) {
    const key = `${Math.floor(set.x[i] / cell)},${Math.floor(set.z[i] / cell)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  }
  const radius = 18;
  const pick = seeded(inBand ? 2 : 3);
  const n = ground.near;
  const cover = {};
  let expected = 0, found = 0, discs = 0;
  for (let k = 0; k < 6000 && discs < 300; k++) {
    const x = n.minX + radius + pick() * (n.maxX - n.minX - 2 * radius);
    const z = n.minZ + radius + pick() * (n.maxZ - n.minZ - 2 * radius);
    track.locate(x, z, null, spot);
    const dist = Math.abs(spot.d);
    if (inBand ? dist < 30 || dist > S.trees.band - radius : dist < S.trees.band + radius) continue;
    // The mean cover over the disc, from a few points.
    let mean = 0;
    for (let p = 0; p < 9; p++) {
      const a = p * 2.4, rr = radius * Math.sqrt((p + 0.5) / 9);
      mean += ground.biomeAt(x + rr * Math.cos(a), z + rr * Math.sin(a), cover).trees / 9;
    }
    if (mean < 0.3) continue;
    discs++;
    expected += mean * Math.PI * radius * radius / (spacing * spacing);
    for (let gx = Math.floor((x - radius) / cell); gx <= Math.floor((x + radius) / cell); gx++) {
      for (let gz = Math.floor((z - radius) / cell); gz <= Math.floor((z + radius) / cell); gz++) {
        for (const i of grid.get(`${gx},${gz}`) ?? []) if ((set.x[i] - x) ** 2 + (set.z[i] - z) ** 2 < radius * radius) found++;
      }
    }
  }
  assert.ok(discs >= 20, `only ${discs} forest discs to measure`);
  return found / expected;
}
const nearRatio = density(sets.trees, true, S.trees.spacing);
const farRatio = density(sets.farTrees, false, S.farTrees.spacing);
// Rocks inside the band take a little of it.
assert.ok(nearRatio > 0.8 && nearRatio < 1.15, `near trees at ${nearRatio.toFixed(2)} of the forest density`);
assert.ok(farRatio > 0.8 && farRatio < 1.15, `far trees at ${farRatio.toFixed(2)} of their density`);
// Near trees only within the band, far trees only beyond it.
for (let i = 0; i < sets.trees.count; i++) assert.ok(Math.hypot(...nearest(sets.trees.x[i], sets.trees.z[i])) <= S.trees.band + 1e-3);
for (let i = 0; i < sets.farTrees.count; i += 5) assert.ok(Math.hypot(...nearest(sets.farTrees.x[i], sets.farTrees.z[i])) > S.trees.band - 1e-3);
function nearest(x, z) {
  track.locate(x, z, null, spot);
  const past = spot.s < 0 ? -spot.s : spot.s > track.length ? spot.s - track.length : 0;
  return [past, spot.d];
}
for (const set of [sets.trees, sets.farTrees]) assert.ok(set.kind.every((k) => k === 0 || k === 1), 'spruce or larch');
const larch = sets.trees.kind.reduce((a, k) => a + k, 0) / sets.trees.count;
assert.ok(larch > 0.1 && larch < 0.9, `larch share ${larch}`);

/* ---------------------------------------------------------- tape and fences */
{
  const { count, s, side, x, z } = sets.tapePoles;
  for (let i = 1; i < count; i++) {
    if (side[i] !== side[i - 1]) continue;
    assert.ok(s[i] > s[i - 1], 'tape poles run in order of s on each side');
    const step = s[i] - s[i - 1];
    // Within a run the step is the spacing; a longer one is a gap in the tape.
    assert.ok(step >= S.tape.spacing[0] - 1e-3, `tape pole step ${step}`);
  }
  assert.ok(side.every((v) => v === 1 || v === -1));
  assert.ok(side.includes(1) && side.includes(-1), 'tape on both sides');
  // Each pole stands off its own side of the tread.
  for (let i = 0; i < count; i++) {
    track.frameAt(s[i], frame);
    const d = (x[i] - frame.x) * frame.lx + (z[i] - frame.z) * frame.lz;
    assert.ok(Math.abs(d - side[i] * (frame.halfWidth + S.tape.offset)) < 1e-3, `tape pole ${i} at d ${d}`);
  }
}
{
  const { count, run, x, z, yaw } = sets.fencePosts;
  for (let i = 1; i < count; i++) {
    assert.ok(run[i] >= run[i - 1], 'fence runs in order');
    if (run[i] !== run[i - 1]) continue;
    const bay = Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
    assert.ok(Math.abs(bay - S.fence.bay) < 0.3, `fence bay ${bay}`);
    // Rails reach the post's local +x, (cos yaw, −sin yaw), to the next post.
    assert.ok(Math.abs(Math.cos(yaw[i - 1]) * (x[i] - x[i - 1]) - Math.sin(yaw[i - 1]) * (z[i] - z[i - 1]) - bay) < 1e-3, 'fence yaw');
  }
  for (let i = 0; i < count; i++) assert.ok(trailGap(x[i], z[i]).gap > S.fence.offset - 0.1);
}

/* ---------------------------------------------------------- props */
assert.equal(sets.props.count, track.props.length);
track.props.forEach((prop, i) => {
  assert.equal(PROP_KINDS[sets.props.kind[i]], prop.kind);
  assert.ok(Math.abs(sets.props.yaw[i] - Math.fround(prop.heading)) < 1e-5, 'a prop faces its heading plus its turn');
});

const counts = Object.entries(sets).map(([name, set]) => `${set.count} ${name}`).join(', ');
console.log(`scatter-check ok: ${counts} in ${ms.toFixed(0)} ms; near trees at ${nearRatio.toFixed(2)} and far trees at ${farRatio.toFixed(2)} `
  + `of the forest density, larch ${(larch * 100).toFixed(0)}%, deterministic`);
