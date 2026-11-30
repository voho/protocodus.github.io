// Run from fun/steil: node tests/track-check.mjs
import assert from 'node:assert/strict';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { SURFACES, SURFACE_ID } from '../js/surfaces.js';
import { decodeDem, flatDem } from '../js/dem.js';

// mulberry32: the checks must fail the same way twice.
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
const sameBits = (a, b, message) => {
  assert.ok(Object.is(a.s, b.s) && Object.is(a.d, b.d) && Object.is(a.dist, b.dist),
    `${message}: ${JSON.stringify(a)} / ${JSON.stringify(b)}`);
};

const track = buildTrack(COURSE);
const { step, count, length, startS, finishS } = track;
const { x, y, z, heading, curvature, grade, halfWidth, bank, reachL, reachR, surface } = track;
const last = count - 1;
const authoredLength = COURSE.segments.reduce((sum, segment) => sum + segment.len, 0);

/* ===========================================================================
   Shape of the built track
   ======================================================================== */
assert.equal(track.id, COURSE.id);
assert.equal(track.name, COURSE.name);
assert.equal(step, 0.5);
assert.equal(length, last * step);
assert.equal(startS, COURSE.lead);
assert.equal(finishS, startS + authoredLength);
assert.ok(length >= finishS + 60, 'the line runs on at least 60 m past the finish');
for (const [name, array, type] of [
  ['x', x, Float64Array], ['y', y, Float64Array], ['z', z, Float64Array],
  ['heading', heading, Float64Array], ['curvature', curvature, Float64Array], ['grade', grade, Float64Array],
  ['halfWidth', halfWidth, Float32Array], ['bank', bank, Float32Array],
  ['reachL', reachL, Float32Array], ['reachR', reachR, Float32Array], ['surface', surface, Uint8Array],
]) {
  assert.ok(array instanceof type, `${name} is a ${type.name}`);
  assert.equal(array.length, count, `${name} has one entry per sample`);
  assert.ok(array.every(Number.isFinite), `${name} is finite`);
}

const origin = track.frameAt(startS);
near(origin.x, 0, 1e-9, 'start line x');
near(origin.z, 0, 1e-9, 'start line z');
near(origin.y, COURSE.start.y, 1e-9, 'start line altitude');
near(origin.heading, COURSE.start.heading, 1e-12, 'start line heading');

for (const segment of COURSE.segments) {
  assert.ok(segment.surface in SURFACE_ID, `segment surface "${segment.surface}" exists`);
  assert.ok(Math.abs(segment.bank) <= 12 * Math.PI / 180 + 1e-12, 'tread camber stays gentle');
}
assert.ok(surface.every((id) => id < SURFACES.length));
assert.deepEqual(track.bounds, {
  minX: Math.min(...x), maxX: Math.max(...x), minZ: Math.min(...z), maxZ: Math.max(...z),
});

// Sections tile the timed course, and a checkpoint stands where each begins.
const { sections, checkpoints } = track;
assert.ok(sections.length >= 1);
assert.equal(sections[0].s0, startS);
assert.equal(sections[sections.length - 1].s1, finishS);
sections.forEach((section, i) => {
  for (const key of ['id', 'name', 'biome']) assert.equal(typeof section[key], 'string');
  assert.ok(section.s1 > section.s0);
  if (i) assert.equal(section.s0, sections[i - 1].s1);
  assert.equal(track.frameAt(section.s0).section, i);
  assert.equal(track.frameAt(section.s1 - 1e-6).section, i);
});
assert.equal(new Set(sections.map((section) => section.id)).size, sections.length);
assert.equal(track.frameAt(-5).section, 0);
assert.equal(track.frameAt(length + 5).section, sections.length - 1);
assert.equal(checkpoints.length, sections.length + 1);
checkpoints.forEach((checkpoint, i) => {
  const finish = i === sections.length;
  assert.equal(checkpoint.s, finish ? finishS : sections[i].s0);
  assert.equal(checkpoint.section, finish ? -1 : i);
  const frame = track.frameAt(checkpoint.s);
  for (const key of ['x', 'y', 'z', 'heading']) assert.equal(checkpoint[key], frame[key]);
});

// Features come out in track s, in order, with their extent filled in.
const authoredFeatures = [...COURSE.features].sort((p, q) => p.s0 - q.s0);
assert.equal(track.features.length, authoredFeatures.length);
assert.equal(new Set(track.features.map((feature) => feature.id)).size, track.features.length);
track.features.forEach((feature, i) => {
  const source = authoredFeatures[i];
  assert.equal(feature.type, source.type);
  assert.equal(feature.s0, source.s0 + startS);
  assert.ok(feature.s1 > feature.s0 && feature.s0 >= 0 && feature.s1 <= length, `${feature.id} lies on the line`);
  if (i) assert.ok(feature.s0 >= track.features[i - 1].s0);
  for (const key of Object.keys(source)) {
    if (key !== 's0' && key !== 's1') assert.equal(feature[key], source[key], `${feature.id} keeps ${key}`);
  }
  if (feature.type === 'tabletop') {
    // An arc to lipAngle against the trail, which falls away under it.
    const fall = Math.atan(track.frameAt(feature.s0 + feature.lipLen).grade);
    const shear = 2 * Math.atan(feature.lipH / feature.lipLen);
    near(Math.atan(Math.tan(shear) - Math.tan(fall)) + fall, feature.lipAngle, 1e-3, 'lip run');
    near(feature.s1, feature.s0 + feature.lipLen + feature.top + feature.landLen, 1e-12, 'tabletop extent');
  } else if (feature.type === 'stepdown') {
    assert.ok(feature.edge > feature.s0);
    near(feature.s1, feature.edge + feature.landLen, 1e-12, 'step-down extent');
  } else if (feature.type === 'drop') {
    assert.ok(feature.edge > feature.s0);
    near(feature.s1, feature.edge + 3 * feature.drop, 1e-12, 'a drop face runs three times its height');
  } else {
    assert.equal(feature.s1, source.s1 + startS);
  }
});

assert.equal(track.props.length, COURSE.props.length);
track.props.forEach((prop, i) => {
  const source = COURSE.props[i];
  const frame = track.frameAt(source.s + startS);
  assert.equal(prop.kind, source.kind);
  assert.equal(prop.s, source.s + startS);
  assert.equal(prop.d, source.d);
  assert.equal(prop.yaw, source.yaw);
  near(prop.x, frame.x + source.d * frame.lx, 1e-12, 'prop x');
  near(prop.z, frame.z + source.d * frame.lz, 1e-12, 'prop z');
  assert.equal(prop.y, frame.y);
  assert.equal(prop.heading, frame.heading + source.yaw);
});
const { medals } = COURSE;
assert.ok(medals.gold <= medals.pilot && medals.gold < medals.silver && medals.silver < medals.bronze);

/* ===========================================================================
   Course geometry rules
   ======================================================================== */
let tightest = Infinity;
for (let i = 0; i < count; i++) tightest = Math.min(tightest, 1 / Math.abs(curvature[i]));
assert.ok(tightest >= 4.5, `minimum radius ${tightest.toFixed(2)} m is at least 4.5 m`);

// Parts of the line 60 m or more apart along it are never within 24 m.
let closest = Infinity;
for (let i = 0; i < count; i++) {
  for (let j = i + 60 / step; j < count;) {
    const gap = Math.hypot(x[i] - x[j], z[i] - z[j]);
    closest = Math.min(closest, gap);
    // Samples are half a metre apart, so nothing nearer than 24 m is skipped.
    j += Math.max(1, Math.floor((gap - 24) / step));
  }
}
assert.ok(closest >= 24, `legs come within ${closest.toFixed(1)} m of each other`);

for (let i = 0; i < count; i++) {
  const s = i * step;
  assert.ok(reachL[i] >= halfWidth[i] + 0.5 && reachR[i] >= halfWidth[i] + 0.5,
    `reach ${reachL[i].toFixed(2)} / ${reachR[i].toFixed(2)} covers the ${halfWidth[i]} m tread at s = ${s}`);
  assert.ok(reachL[i] <= 12 && reachR[i] <= 12, 'reach is capped at 12 m');
  const inside = curvature[i] > 0 ? reachL[i] : reachR[i];
  assert.ok(inside * Math.abs(curvature[i]) <= 0.8 + 1e-6, `reach stays inside the bend at s = ${s}`);
}

// A hillside can exist under the line: no two points of it are further apart
// in height than a 39 degree slope between them would allow.
let steepest = -Infinity;
for (let i = 0; i < count; i += 2 / step) {
  for (let j = i; j < count; j += 2 / step) {
    steepest = Math.max(steepest, Math.abs(y[i] - y[j]) - 0.8 * Math.hypot(x[i] - x[j], z[i] - z[j]));
  }
}
assert.ok(steepest <= 0.5, `hillside feasibility exceeded by ${steepest.toFixed(2)} m`);

/* ===========================================================================
   Continuity
   ======================================================================== */
for (let i = 1; i < count; i++) {
  const s = i * step;
  // An eased change moves a little every sample; a break in the profile would
  // move by a whole segment's difference in one.
  assert.ok(Math.abs(heading[i] - heading[i - 1]) <= step / 4.5 + 1e-9, `heading is continuous at s = ${s}`);
  assert.ok(Math.abs(curvature[i] - curvature[i - 1]) <= 0.03, `curvature is continuous at s = ${s}`);
  assert.ok(Math.abs(grade[i] - grade[i - 1]) <= 0.02, `grade is continuous at s = ${s}`);
  assert.ok(Math.abs(halfWidth[i] - halfWidth[i - 1]) <= 0.2, `width is continuous at s = ${s}`);
  assert.ok(Math.abs(bank[i] - bank[i - 1]) <= 0.03, `bank is continuous at s = ${s}`);
  // The samples really are the integral of heading and grade. The chord of
  // an easing bend points up to a milliradian off its mean heading.
  const meanHeading = (heading[i] + heading[i - 1]) / 2;
  near(x[i] - x[i - 1], step * Math.sin(meanHeading), 5e-4, `x follows the heading at s = ${s}`);
  near(z[i] - z[i - 1], step * Math.cos(meanHeading), 5e-4, `z follows the heading at s = ${s}`);
  near(y[i] - y[i - 1], -step * (grade[i] + grade[i - 1]) / 2, 1e-4, `y follows the grade at s = ${s}`);
  near(heading[i] - heading[i - 1], step * (curvature[i] + curvature[i - 1]) / 2, 5e-4,
    `heading follows the curvature at s = ${s}`);
}

// frameAt returns the samples at the samples, and between them a curve whose
// reported tangent, grade and curvature are its own derivatives.
const SMOOTH = ['x', 'y', 'z', 'heading', 'tx', 'tz', 'lx', 'lz', 'curvature', 'grade', 'halfWidth', 'bank', 'reachL', 'reachR'];
for (let i = 1; i < last; i++) {
  const s = i * step;
  const at = track.frameAt(s);
  assert.equal(at.s, s);
  assert.equal(at.x, x[i]);
  assert.equal(at.y, y[i]);
  assert.equal(at.z, z[i]);
  assert.equal(at.heading, heading[i]);
  assert.equal(at.curvature, curvature[i]);
  assert.equal(at.grade, grade[i]);
  assert.equal(at.halfWidth, halfWidth[i]);
  assert.equal(at.bank, bank[i]);
  assert.equal(at.surface, surface[i]);
  assert.equal(at.reachL, reachL[i]);
  assert.equal(at.reachR, reachR[i]);
  const before = track.frameAt(s - 1e-9);
  for (const key of SMOOTH) near(before[key], at[key], 1e-7, `${key} has no step at s = ${s}`);
}
const random = seeded(20261126);
for (let n = 0; n < 4000; n++) {
  const s = 1 + random() * (length - 2);
  const e = 1e-4;
  const at = track.frameAt(s), fore = track.frameAt(s + e), aft = track.frameAt(s - e);
  near(Math.hypot(at.tx, at.tz), 1, 1e-12, 'unit tangent');
  near(at.lx, at.tz, 0, 'left is the tangent turned a quarter left');
  near(at.lz, -at.tx, 0, 'left is the tangent turned a quarter left');
  // The cubic between two samples is a few parts per million longer or
  // shorter than the half metre of arc it stands for.
  near((fore.x - aft.x) / (2 * e), at.tx, 1e-5, `dx/ds at s = ${s}`);
  near((fore.z - aft.z) / (2 * e), at.tz, 1e-5, `dz/ds at s = ${s}`);
  near((fore.y - aft.y) / (2 * e), -at.grade, 1e-6, `dy/ds at s = ${s}`);
  near((fore.heading - aft.heading) / (2 * e), at.curvature, 1e-6, `dθ/ds at s = ${s}`);
  near(Math.sin(at.heading), at.tx, 5e-5, 'heading and tangent agree');
  near(Math.cos(at.heading), at.tz, 5e-5, 'heading and tangent agree');
}
const reused = {};
assert.equal(track.frameAt(33.3, reused), reused, 'frameAt fills and returns the caller\'s object');

/* ===========================================================================
   Beyond both ends the line is a straight ray
   ======================================================================== */
for (const [end, sign] of [[0, -1], [last, 1]]) {
  const sEnd = end * step;
  const edge = track.frameAt(sEnd);
  for (const key of SMOOTH) {
    near(track.frameAt(sEnd + sign * 1e-9)[key], edge[key], 1e-7, `${key} is continuous off the end`);
    near(track.frameAt(sEnd - sign * 1e-9)[key], edge[key], 1e-7, `${key} is continuous onto the end`);
  }
  for (const beyond of [0.3, 7, 55, 400]) {
    const s = sEnd + sign * beyond;
    const ray = track.frameAt(s);
    assert.equal(ray.s, s);
    near(ray.x, x[end] + sign * beyond * edge.tx, 1e-9, 'ray x');
    near(ray.z, z[end] + sign * beyond * edge.tz, 1e-9, 'ray z');
    near(ray.y, y[end] - sign * beyond * grade[end], 1e-9, 'ray keeps the end grade');
    assert.equal(ray.heading, heading[end]);
    assert.equal(ray.curvature, 0);
    assert.equal(ray.halfWidth, halfWidth[end]);

    for (const d of [0, 2.5, -6]) {
      const px = ray.x + d * ray.lx, pz = ray.z + d * ray.lz;
      const free = track.locate(px, pz, null);
      near(free.s, s, 1e-9, `locate returns s = ${s} off the end`);
      near(free.d, d, 1e-9, 'locate returns d off the end');
      assert.equal(free.dist, Math.abs(free.d));
      // A hint that is right, one on the last sample, and one far up the hill.
      for (const hintS of [s, sEnd, length / 2]) {
        const hint = { s: hintS };
        sameBits(track.locate(px, pz, hint), free, 'a hint changes nothing off the end');
        assert.equal(hint.s, free.s);
      }
    }
  }
}

/* ===========================================================================
   locate
   ======================================================================== */
/* Round trips, hints and nearness on any track. Returns the worst round-trip
   error in metres. */
function checkLocate(line) {
  const frame = {}, free = {}, hinted = {};
  const carried = { s: 0 };
  // A hint changes the cost of a query and nothing else, to the bit; and
  // locate writes its answer back into the hint.
  const hintsAgree = (px, pz, hints) => {
    line.locate(px, pz, null, free);
    for (const hint of hints) {
      assert.equal(line.locate(px, pz, hint, hinted), hinted);
      sameBits(hinted, free, `hinted locate differs at (${px}, ${pz})`);
      assert.equal(hint.s, free.s, 'locate writes the answer back into the hint');
    }
  };
  const anywhere = () => ({ s: -40 + random() * (line.length + 80) });

  // A point d to the side of frameAt(s) locates back to (s, d), out to the
  // full reach on both sides. The contract allows 2 cm; the two refinement
  // steps leave well under a millimetre, and one step would not.
  let worst = 0;
  for (let n = 0; n < 20000; n++) {
    // Every fourth point sits exactly at the limit.
    const share = n % 4 ? random() * 2 - 1 : n % 8 ? 1 : -1;
    const s = random() * line.length;
    line.frameAt(s, frame);
    const d = share * (share > 0 ? frame.reachL : frame.reachR);
    const px = frame.x + d * frame.lx, pz = frame.z + d * frame.lz;
    // A hint that is nearly right, one that is anywhere, and one carried
    // from the previous point.
    hintsAgree(px, pz, [{ s: s + (random() - 0.5) * 3 }, anywhere(), carried]);
    worst = Math.max(worst, Math.abs(free.s - s), Math.abs(free.d - d));
    assert.ok(Math.abs(free.s - s) <= 1e-3 && Math.abs(free.d - d) <= 1e-3,
      `(${s}, ${d}) locates back as (${free.s}, ${free.d})`);
    assert.equal(free.dist, Math.abs(free.d));
  }

  // Anywhere on the map the answer is the nearest point there is: compare
  // against every sample.
  const { minX, maxX, minZ, maxZ } = line.bounds;
  for (let n = 0; n < 20000; n++) {
    const margin = n % 2 ? 30 : 400;
    const px = minX - margin + random() * (maxX - minX + 2 * margin);
    const pz = minZ - margin + random() * (maxZ - minZ + 2 * margin);
    hintsAgree(px, pz, [anywhere(), carried]);
    let nearestSample = Infinity;
    for (let i = 0; i < line.count; i++) {
      nearestSample = Math.min(nearestSample, Math.hypot(px - line.x[i], pz - line.z[i]));
    }
    line.frameAt(free.s, frame);
    const found = Math.hypot(px - frame.x, pz - frame.z);
    assert.ok(found <= nearestSample + 1e-9, `locate found ${found} m at (${px}, ${pz}), a sample is at ${nearestSample} m`);
    // |d| is the plan distance wherever a foot of the perpendicular exists.
    // Only around the centre of a bend, far outside reach, may it fall short.
    assert.ok(free.dist <= found + 1e-9 && free.dist > found - 0.3, `dist ${free.dist} for a point ${found} m away`);
  }

  // Beside both rays, with hints that sit on the end of the line.
  for (const end of [0, line.count - 1]) {
    const sEnd = end * line.step;
    line.frameAt(sEnd, frame);
    const outward = end ? 1 : -1;
    for (let n = 0; n < 2000; n++) {
      const along = outward * random() * 14, d = (random() * 2 - 1) * 14;
      hintsAgree(frame.x + along * frame.tx + d * frame.lx, frame.z + along * frame.tz + d * frame.lz,
        [{ s: sEnd }, { s: sEnd + along }, { s: sEnd - outward * 3 }]);
    }
  }
  return worst;
}
const worstRoundTrip = checkLocate(track);

/* A course no rule would pass: hairpins near the minimum radius with their
   legs a dozen metres apart, the second leg running back past the start
   alongside the ray. Wherever a point is nearly as close to the next leg as
   to its own, a hint must still change nothing. */
const leg = (len, k) => ({ len, k, grade: 0.1, halfWidth: 1.5, bank: 0, surface: 'hardpack' });
const crowded = buildTrack({
  ...COURSE,
  features: [],
  props: [],
  segments: [
    { ...leg(20, 0), section: COURSE.segments[0].section },
    leg(14.2, 1 / 4.6), leg(70, 0), leg(14.2, -1 / 4.6), leg(60, 0), leg(15.8, 1 / 5), leg(40, 0),
  ],
});
// It is only a test if the legs really do crowd: reach on the straight lead
// is cut short by the leg beside it.
assert.ok(crowded.reachL[0] < 8 && crowded.curvature[0] === 0, `lead reach ${crowded.reachL[0]}`);
checkLocate(crowded);

/* Reach is 0.8 of where a point stops locating back to its own sample, and
   not just somewhere between the tread and that: within 5 cm, on COURSE and
   on switchbacks whose legs are close enough to cut it short. The course
   obeys every rule above. */
const DEG = Math.PI / 180;
const piece = (len, k, grade, halfWidth, bank = 0) => ({ len, k, grade, halfWidth, bank, surface: 'hardpack' });
const switchbacks = buildTrack({
  ...COURSE,
  features: [],
  props: [],
  segments: [
    { ...piece(40, 0, 0.2, 2), section: COURSE.segments[0].section },
    piece(11.3, 1 / 4.8, 0.1, 2, -6 * DEG), piece(80, 0, 0.22, 2), piece(11.3, -1 / 4.8, 0.1, 2, 6 * DEG),
    piece(80, 0, 0.22, 1.6), piece(11.3, 1 / 4.8, 0.1, 2.4, -6 * DEG), piece(80, 0, 0.2, 2), piece(30, 0, 0.05, 3),
  ],
});
for (let i = 0; i < switchbacks.count; i++) {
  assert.ok(Math.abs(switchbacks.curvature[i]) <= 1 / 4.5, 'switchbacks: radius under 4.5 m');
  assert.ok(Math.min(switchbacks.reachL[i], switchbacks.reachR[i]) >= switchbacks.halfWidth[i] + 0.5, 'switchbacks: reach short of the tread');
  for (let j = i + 60 / step; j < switchbacks.count; j++) {
    assert.ok(Math.hypot(switchbacks.x[i] - switchbacks.x[j], switchbacks.z[i] - switchbacks.z[j]) >= 24, 'switchbacks: legs within 24 m');
  }
}
function checkReach(line, every, name) {
  const frame = {}, found = {}, hint = { s: 0 };
  let worst = 0, cut = 0;
  for (let i = 0; i < line.count; i += every) {
    const s = i * line.step;
    line.frameAt(s, frame);
    for (const side of [1, -1]) {
      let kept = 0;
      for (let d = 0.02; d <= 12 / 0.8 + 0.02; d += 0.02) {
        hint.s = s;
        line.locate(frame.x + side * d * frame.lx, frame.z + side * d * frame.lz, hint, found);
        if (Math.abs(found.s - s) > 0.02 || Math.abs(found.d - side * d) > 0.02) break;
        kept = d;
      }
      const reach = side > 0 ? line.reachL[i] : line.reachR[i];
      const expected = Math.min(12, 0.8 * kept);
      worst = Math.max(worst, Math.abs(reach - expected));
      assert.ok(Math.abs(reach - expected) <= 0.05, `${name}: reach ${reach} at s = ${s}, side ${side}: 0.8 × ${kept} m`);
      if (reach < frame.halfWidth + 3) cut++;
    }
  }
  return { worst, cut };
}
const reachMiss = checkReach(track, 2, 'COURSE').worst;
assert.ok(checkReach(switchbacks, 1, 'switchbacks').cut > 50, 'the switchbacks cut the 3 m blend short');

// locate runs twenty-odd times per physics step, 240 steps a second, and a
// million times in a terrain build. The target for a hinted call is well
// under 500 ns; the ceilings are several times the measured cost, because
// this machine is shared with renders.
function nsPerCall(calls, body) {
  const begun = performance.now();
  for (let n = 0; n < calls; n++) body(n);
  return (performance.now() - begun) * 1e6 / calls;
}
const free = {}, hinted = {};
const { minX, maxX, minZ, maxZ } = track.bounds;
const ride = { s: 0 };
const riding = (n) => {
  const s = (n * 0.05) % length;
  const i = Math.floor(s / step);
  const d = Math.sin(n * 0.013) * halfWidth[i];
  track.locate(x[i] + d * Math.cos(heading[i]), z[i] - d * Math.sin(heading[i]), ride, hinted);
};
nsPerCall(200000, riding);
const hintedNs = nsPerCall(1000000, riding);
const roaming = (n) => {
  const u = (n * 0.6180339887) % 1, v = (n * 0.7548776662) % 1;
  track.locate(minX - 300 + u * (maxX - minX + 600), minZ - 300 + v * (maxZ - minZ + 600), null, free);
};
nsPerCall(50000, roaming);
const freeNs = nsPerCall(200000, roaming);
assert.ok(hintedNs < 1500, `hinted locate takes ${hintedNs.toFixed(0)} ns`);
assert.ok(freeNs < 5000, `unhinted locate takes ${freeNs.toFixed(0)} ns`);

/* ===========================================================================
   surfaces.js and dem.js have no check of their own
   ======================================================================== */
assert.deepEqual(SURFACES.map((entry) => entry.key),
  ['hardpack', 'loose', 'berm', 'grass', 'duff', 'rock', 'wood', 'scree', 'tarmac']);
SURFACES.forEach((entry, id) => {
  assert.equal(entry.id, id);
  assert.equal(SURFACE_ID[entry.key], id);
  assert.ok(entry.mu > 0.3 && entry.mu < 1.1 && entry.muSlide > 0.5 * entry.mu && entry.muSlide < entry.mu);
  assert.ok(entry.crr > 0 && entry.crr < 0.1 && entry.ca >= 5 && entry.ca <= 20);
  assert.ok(entry.dust.length === 3 && entry.dust.every((channel) => channel >= 0 && channel <= 1));
  assert.equal(typeof entry.sound, 'string');
});

const plane = flatDem();
assert.equal(plane.at(123, 0), 2050);
near(plane.at(-40, 100), 2050 - 17, 1e-12, 'the default plane falls 17% toward +Z');
near(flatDem({ slope: 0.3, y0: 1000 }).at(7, -10), 1003, 1e-12, 'slope and y0 are options');
assert.equal(plane.heights, null);
assert.equal(plane.sunDir, undefined);
for (const key of ['size', 'cell', 'originX', 'originZ', 'base', 'scale']) assert.equal(typeof plane[key], 'number');

const json = { size: 24, cell: 20, originX: -130, originZ: 45, base: 900, scale: 0.05, sunDir: [-0.6134, 0.6157, 0.4947] };
const encode = (heightAt) => {
  const view = new DataView(new ArrayBuffer(json.size * json.size * 2));
  for (let iz = 0; iz < json.size; iz++) {
    for (let ix = 0; ix < json.size; ix++) {
      view.setUint16((iz * json.size + ix) * 2, Math.round((heightAt(ix, iz) - json.base) / json.scale), true);
    }
  }
  return view.buffer;
};
// A tilted plane survives exactly: the spline blends neighbours, and the
// neighbours of a point on a plane average to the plane.
const tilted = decodeDem(json, encode((ix, iz) => 1200 + 3 * ix - 7 * iz));
assert.deepEqual(tilted.sunDir, json.sunDir);
assert.ok(tilted.heights instanceof Float32Array && tilted.heights.length === json.size ** 2);
near(tilted.heights[5 * json.size + 3], 1200 + 9 - 35, 1e-4, 'row-major, x first, little-endian');
for (let n = 0; n < 500; n++) {
  const gx = 1 + random() * (json.size - 3), gz = 1 + random() * (json.size - 3);
  near(tilted.at(json.originX + gx * json.cell, json.originZ + gz * json.cell), 1200 + 3 * gx - 7 * gz, 1e-3, 'plane reproduced');
}
// Rough ground: value, slope and curvature all cross cell edges unbroken, and
// a node's height is the one-sixth, four-sixths, one-sixth blend.
const bumps = seeded(7);
const table = Array.from({ length: json.size ** 2 }, () => 1000 + Math.round(bumps() * 1200) * json.scale);
const rough = decodeDem(json, encode((ix, iz) => table[iz * json.size + ix]));
const blend = [1 / 6, 4 / 6, 1 / 6];
let expected = 0;
for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) expected += blend[a] * blend[b] * table[(9 + a) * json.size + 6 + b];
near(rough.at(json.originX + 7 * json.cell, json.originZ + 10 * json.cell), expected, 1e-3, 'node blend');
for (let n = 0; n < 200; n++) {
  const alongX = n % 2 === 0;
  const edge = (3 + Math.floor(random() * (json.size - 6))) * json.cell;
  const other = (3 + random() * (json.size - 6)) * json.cell;
  const sample = (t) => (alongX
    ? rough.at(json.originX + edge + t, json.originZ + other)
    : rough.at(json.originX + other, json.originZ + edge + t));
  const slope = (t, e) => (sample(t + e) - sample(t - e)) / (2 * e);
  const bend = (t, e) => (sample(t + e) - 2 * sample(t) + sample(t - e)) / (e * e);
  near(sample(-1e-6), sample(1e-6), 1e-5, 'height is continuous across a cell edge');
  // Each estimate stays on its own side of the edge. This grid's slopes are
  // of order 1 and its curvature of order 0.1 per metre, which is what a
  // surface that was only continuous, or only C1, would jump by here.
  near(slope(-2e-3, 1e-3), slope(2e-3, 1e-3), 2e-3, 'slope is continuous across a cell edge');
  near(bend(-0.3, 0.25), bend(0.3, 0.25), 0.01, 'curvature is continuous across a cell edge');
}
// Past the border the surface runs out level.
const borderZ = json.originZ + 9.3 * json.cell;
near(rough.at(json.originX - 500, borderZ), rough.at(json.originX - 5000, borderZ), 1e-9, 'level beyond the west border');
near(rough.at(json.originX + 1e5, borderZ), rough.at(json.originX + 1e4, borderZ), 1e-9, 'level beyond the east border');
assert.ok(Number.isFinite(rough.at(1e7, -1e7)));
assert.throws(() => decodeDem(json, new ArrayBuffer(10)), /dem\.bin/);

console.log(`track-check ok: ${count} samples, ${(finishS - startS).toFixed(0)} m timed, `
  + `${(y[startS / step] - track.frameAt(finishS).y).toFixed(1)} m of descent, minimum radius ${tightest.toFixed(1)} m, `
  + `round trip within ${(worstRoundTrip * 1e6).toFixed(0)} µm, reach within ${(reachMiss * 100).toFixed(1)} cm of 0.8 × its limit, `
  + `locate ${hintedNs.toFixed(0)} ns hinted / ${freeNs.toFixed(0)} ns unhinted`);
