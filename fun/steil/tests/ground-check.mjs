// Run from fun/steil: node tests/ground-check.mjs
import assert from 'node:assert/strict';
import { COURSE } from '../js/course.js';
import { buildTrack } from '../js/track.js';
import { flatDem } from '../js/dem.js';
import { SURFACES, SURFACE_ID } from '../js/surfaces.js';
import { GROUND } from '../js/config.js';
import { createGround, featureHeight } from '../js/ground.js';
import { setWorldSeed } from '../js/noise.js';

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

/* The mountain for the checks: the plane falling toward +Z that fits the
   centre line best, raised by `lift`. The real DEM is built to pass within
   10 m of the line; flatDem's own 17% misses a long course by a hundred
   metres, and the correction then shapes the hill as no real one would. */
function fittedDem(line, lift = 0) {
  let sz = 0, sy = 0, szz = 0, szy = 0;
  for (let i = 0; i < line.count; i++) {
    sz += line.z[i];
    sy += line.y[i];
    szz += line.z[i] * line.z[i];
    szy += line.z[i] * line.y[i];
  }
  const n = line.count, slope = (sz * sy - n * szy) / (n * szz - sz * sz);
  return flatDem({ slope, y0: (sy + slope * sz) / n + lift });
}

const track = buildTrack(COURSE);
const dem = fittedDem(track);
const buildStart = performance.now();
const ground = createGround(track, dem);
const buildMs = performance.now() - buildStart;
const { length, startS, finishS } = track;

const frame = {};
/* The world point at track coordinates (s, d), as [x, z]. */
function point(s, d) {
  track.frameAt(s, frame);
  return [frame.x + d * frame.lx, frame.z + d * frame.lz];
}
const heightAt = (s, d, hint = null) => {
  const [x, z] = point(s, d);
  return ground.height(x, z, hint);
};
const featuresOver = (s) => track.features.filter((feature) => s > feature.s0 && s < feature.s1);
const built = (s, d) => featuresOver(s).reduce((sum, feature) => sum + featureHeight(feature, s, d, track), 0);

/* ===========================================================================
   Shape of the object
   ======================================================================== */
assert.equal(ground.track, track);
assert.equal(ground.dem, dem);
for (const [key, sign] of [['minX', -1], ['maxX', 1], ['minZ', -1], ['maxZ', 1]]) {
  assert.equal(ground.near[key], track.bounds[key] + sign * 320, `near.${key} is the track's bounds plus 320 m`);
}

/* ===========================================================================
   The tread is the centre line plus camber plus the features, and nothing
   else: no hillside and no lumps reach onto it.
   ======================================================================== */
for (let s = 0; s <= length; s += 0.37) {
  track.frameAt(s, frame);
  const { y, halfWidth, bank } = frame;
  near(heightAt(s, 0), y + built(s, 0), 1e-6, `centre line height at s = ${s}`);
  for (const share of [-1, -0.6, 0.6, 1]) {
    const d = share * halfWidth * 0.999;
    // ground.js runs width and camber through a cubic where frameAt blends
    // them in straight lines; they part by well under a millimetre.
    near(heightAt(s, d), y + d * Math.tan(bank) + built(s, d), 1e-3, `tread height at s = ${s}, d = ${d}`);
  }
}

/* ===========================================================================
   Tread geometry: every tread scanned at 2 cm along three lines.
   ======================================================================== */
const SCAN = 0.02;
/* Heights along a line at 2 cm, checked for creases. The slope may change
   quickly (a drop face rounds over in 9 cm) but not at a point: wherever it
   changes by more than `looks` between neighbouring steps, the same stretch
   is rescanned ten times finer. Curvature then shows a tenth of the change;
   a crease shows all of it. Returns the heights and how many stretches it
   had to look into. */
function scan(line, from, to, label, looks = 0.01) {
  const count = Math.floor((to - from) / SCAN);
  const h = new Float64Array(count + 1);
  for (let i = 0; i <= count; i++) h[i] = line(from + i * SCAN);
  const bend = (i) => Math.abs(h[i + 1] - 2 * h[i] + h[i - 1]) / SCAN;
  let looked = 0;
  for (let i = 2; i < count - 1; i++) {
    if (bend(i) <= looks) continue;
    looked++;
    const around = Math.max(bend(i - 1), bend(i), bend(i + 1));
    const fineStep = SCAN / 10;
    const start = from + (i - 1) * SCAN;
    let before = line(start), here = line(start + fineStep);
    for (let n = 2; n <= 20; n++) {
      const after = line(start + n * fineStep);
      const fineBend = Math.abs(after - 2 * here + before) / fineStep;
      assert.ok(fineBend <= 0.5 * around, `crease of ${fineBend} at ${start + (n - 1) * fineStep} ${label}`);
      before = here;
      here = after;
    }
  }
  return { h, looked };
}

let steepestRise = 0, edgesAlong = 0, edgesAcross = 0;
for (const share of [-0.6, 0, 0.6]) {
  const hint = { s: 0 };
  const { h, looked } = scan((s) => {
    track.frameAt(s, frame);
    const d = share * frame.halfWidth;
    return ground.height(frame.x + d * frame.lx, frame.z + d * frame.lz, hint);
  }, 0, length, `along the tread at d = ${share}·halfWidth`);
  edgesAlong += looked;

  // Nothing kicks up at the wheel: at most 3.5 cm of climb in any 10 cm.
  // (A drop or step-down edge only falls, so it needs no exemption.)
  for (let i = 0; i + 5 < h.length; i++) {
    const rise = h[i + 5] - h[i];
    steepestRise = Math.max(steepestRise, rise);
    assert.ok(rise <= 0.035, `rise of ${rise} m over 10 cm at s = ${i * SCAN}, d = ${share}·halfWidth`);
  }
}
/* The same across the trail, from the hillside on one side to the hillside
   on the other: over the shoulders of features, berm walls, the tread edge
   and the blend into the mountain. */
for (let s = 1; s < length; s += 2.31) {
  track.frameAt(s, frame);
  const { x, z, lx, lz } = frame;
  const side = frame.halfWidth + GROUND.blend + 2;
  edgesAcross += scan((d) => ground.height(x + d * lx, z + d * lz, null), -side, side, `across the trail at s = ${s}`).looked;
}
assert.ok(edgesAlong > 0 && edgesAcross > 0, 'the crease check found the feature edges to look at');

/* ===========================================================================
   Features, one by one. The table is for the eye; the limits are asserted.
   ======================================================================== */
/* The stretches of s over which a feature climbs or falls on the tread, each
   an authored edge that must take at least 0.20 m of run. */
function edgesOf(feature) {
  const { s0, s1 } = feature;
  switch (feature.type) {
    case 'roller': return [[s0, 0.5 * (s0 + s1)], [0.5 * (s0 + s1), s1]];
    case 'tabletop': return [[s0, s0 + feature.lipLen], [s0 + feature.lipLen + feature.top, s1]];
    case 'drop': return [[s0, feature.edge], [feature.edge, s1]];
    case 'stepdown': {
      const face = feature.edge + Math.min(GROUND.feature.stepdown.run, 0.5 * feature.landLen);
      return [[s0, feature.edge], [feature.edge, face], [face, s1]];
    }
    case 'berm': {
      const fade = Math.min(GROUND.feature.berm.fade, (s1 - s0) / 3);
      return [[s0, s0 + fade], [s1 - fade, s1]];
    }
  }
  return [];
}

function checkFeatures(track, ground) {
  const frame = {}, sampled = {}, rows = [];
  const H = (s, d) => {
    track.frameAt(s, frame);
    return ground.height(frame.x + d * frame.lx, frame.z + d * frame.lz, null);
  };
  for (const feature of track.features) {
    const span = feature.s1 - feature.s0;
    let top = 0, bottom = 0, steepestAlong = 0, sharpest = 0, steepestGround = 0;
    for (let s = feature.s0 - 0.5; s <= feature.s1 + 0.5; s += 0.005) {
      track.frameAt(s, frame);
      const halfWidth = frame.halfWidth;
      for (const share of [-1, -0.6, -0.3, 0, 0.3, 0.6, 1]) {
        const d = share * halfWidth;
        const h = featureHeight(feature, s, d, track);
        const ahead = featureHeight(feature, s + 0.005, d, track);
        const behind = featureHeight(feature, s - 0.005, d, track);
        top = Math.max(top, h);
        bottom = Math.min(bottom, h);
        steepestAlong = Math.max(steepestAlong, Math.abs(ahead - h) / 0.005);
        sharpest = Math.max(sharpest, Math.abs(ahead - 2 * h + behind) / 0.005 ** 2);
      }
    }
    assert.equal(featureHeight(feature, feature.s0 - 0.01, 0, track), 0, `${feature.id} is nothing before s0`);
    assert.equal(featureHeight(feature, feature.s1 + 0.01, 0, track), 0, `${feature.id} is nothing after s1`);
    for (let s = feature.s0; s <= feature.s1; s += 0.1) {
      track.frameAt(s, frame);
      for (let share = -1; share <= 1; share += 0.125) {
        const d = share * frame.halfWidth * 0.999;
        ground.sample(frame.x + d * frame.lx, frame.z + d * frame.lz, null, sampled);
        steepestGround = Math.max(steepestGround, Math.acos(sampled.ny));
      }
    }

    /* Each edge climbs or falls over at least 0.20 m of run: 1.5 × its rise
       / 0.20 is the steepest point of the gentlest such ramp. */
    for (const [from, to] of edgesOf(feature)) {
      assert.ok(to - from >= 0.2, `${feature.id}: edge ${from}–${to} is shorter than 0.20 m`);
      let rise = 0, steepest = 0;
      for (const share of [-1, -0.6, -0.3, 0, 0.3, 0.6, 1]) {
        const d = (s) => share * track.frameAt(s, frame).halfWidth;
        rise = Math.max(rise, Math.abs(featureHeight(feature, to, d(to), track) - featureHeight(feature, from, d(from), track)));
        for (let s = from; s < to; s += 0.005) {
          const next = Math.min(s + 0.005, to);
          steepest = Math.max(steepest, Math.abs(featureHeight(feature, next, d(next), track) - featureHeight(feature, s, d(s), track)) / (next - s));
        }
      }
      assert.ok(steepest <= 1.5 * rise / 0.20 + 1e-6,
        `${feature.id}: slope ${steepest} on the ${rise.toFixed(3)} m edge at ${from.toFixed(2)}–${to.toFixed(2)} is a run shorter than 0.20 m`);
    }

    if (feature.type === 'rockGarden' || feature.type === 'roots') {
      // Smooth bumps no taller than 7 cm and no shorter than a 1 m wave of that height.
      assert.ok(feature.amp <= 0.07, `${feature.id}: amp ${feature.amp} is over 7 cm`);
      assert.ok(top <= feature.amp && bottom >= 0, `${feature.id}: bumps stay within its amp`);
      assert.ok(top > 0.5 * feature.amp, `${feature.id}: has bumps`);
      assert.ok(steepestAlong <= 2 * Math.PI * feature.amp, `${feature.id}: bump slope ${steepestAlong} is a wave shorter than 1 m`);
      assert.ok(sharpest <= (2 * Math.PI) ** 2 * feature.amp, `${feature.id}: bump curvature ${sharpest} is a wave shorter than 1 m`);
    }
    if (feature.type === 'bridge') {
      const { ditch, bank } = GROUND.feature.bridge;
      // The deck has no joints to speak of: planks are in `rough`, not in the
      // geometry. Nor does the cut beside it ever reach into the tread, however
      // narrow the deck is authored, and its bank starts gently.
      let steepestBank = 0;
      for (let s = feature.s0; s <= feature.s1; s += 0.01) {
        track.frameAt(s, frame);
        const edge = frame.halfWidth;
        // (0.999: ground.js runs the width through a cubic, frameAt in straight lines.)
        for (let share = -1; share <= 1; share += 0.05) {
          assert.equal(featureHeight(feature, s, 0.999 * share * edge, track), 0, `${feature.id}: the ditch cuts the tread at s = ${s}`);
        }
        for (const side of [-1, 1]) {
          for (let off = edge; off < edge + 0.3; off += 0.01) {
            steepestBank = Math.max(steepestBank, Math.abs(H(s, side * (off + 0.01)) - H(s, side * off)) / 0.01);
          }
        }
      }
      assert.ok(steepestBank <= 1.2, `${feature.id}: the ditch bank slopes ${steepestBank} within 0.3 m of the tread`);
      const middle = feature.s0 + 0.5 * span;
      const beside = Math.max(0.5 * feature.width, track.frameAt(middle).halfWidth) + bank;
      near(featureHeight(feature, middle, beside, track), -ditch, 1e-9, `${feature.id}: spans its ditch`);
    }
    if (feature.type === 'roller') near(top, feature.height, 1e-3, `${feature.id}: height`);
    if (feature.type === 'tabletop') {
      near(top, feature.lipH, 1e-9, `${feature.id}: deck height`);
      /* The lip leaves at lipAngle to the trail where its roll-over begins.
         The trail falls at `grade` and the lip is built on it, so that is
         the angle between the two surfaces, not the slope of the lip's height. */
      const launch = feature.s0 + feature.lipLen - GROUND.feature.round;
      const rise = (featureHeight(feature, launch, 0, track) - featureHeight(feature, launch - 1e-4, 0, track)) / 1e-4;
      const fall = track.frameAt(launch).grade;
      near(Math.atan(rise - fall) + Math.atan(fall), feature.lipAngle, 0.002, `${feature.id}: lip angle to the trail`);
      near(featureHeight(feature, feature.s0 + feature.lipLen + 0.5 * feature.top, 0, track), feature.lipH, 1e-9,
        `${feature.id}: the deck is level with the trail`);
    }
    if (feature.type === 'stepdown' || feature.type === 'drop') {
      near(featureHeight(feature, feature.edge, 0, track), feature.drop, 1e-9, `${feature.id}: height at its edge`);
      for (let s = feature.edge; s < feature.s1; s += 0.01) {
        assert.ok(featureHeight(feature, s + 0.01, 0, track) <= featureHeight(feature, s, 0, track) + 1e-12,
          `${feature.id}: only falls after its edge`);
      }
      /* No feature may need speed: rolled at walking pace, a face steeper
         than 35° to the trail or a hollow at its foot tighter than a wheel
         (0.255 m) pitches the rider into the ground. Measured on the tread
         as ridden, along three lines. */
      for (const share of [-0.6, 0, 0.6]) {
        const e = 0.005;
        let tightest = Infinity, steepestFace = 0;
        for (let s = feature.s0 - 0.5; s <= feature.s1 + 0.5; s += e) {
          const d = share * track.frameAt(s, frame).halfWidth;
          const a = H(s - e, d), b = H(s, d), c = H(s + e, d);
          const slope = (c - a) / (2 * e), bend = (c - 2 * b + a) / (e * e);
          if (bend > 0) tightest = Math.min(tightest, (1 + slope * slope) ** 1.5 / bend);
          steepestFace = Math.max(steepestFace, Math.atan(-track.frameAt(s, frame).grade) - Math.atan(slope));
        }
        assert.ok(tightest >= 0.30, `${feature.id}: a hollow of ${tightest.toFixed(3)} m radius at d = ${share}·halfWidth`);
        assert.ok(steepestFace <= 35 * Math.PI / 180,
          `${feature.id}: a face ${(steepestFace * 180 / Math.PI).toFixed(1)}° to the trail at d = ${share}·halfWidth`);
      }
    }
    if (feature.type === 'berm') {
      const mid = feature.s0 + 0.5 * span;
      track.frameAt(mid, frame);
      const crest = featureHeight(feature, mid, feature.side * frame.halfWidth, track);
      near(crest, feature.height, 1e-3, `${feature.id}: crest height at the tread edge`);
      assert.equal(featureHeight(feature, mid, -feature.side * frame.halfWidth, track), 0, `${feature.id}: the inside edge is flat`);
      // It stands on the outside of the corner: the trail turns away from it.
      assert.ok(feature.side * frame.curvature < 0, `${feature.id}: is on the outside of its corner`);
      let previous = 0, steepestWall = 0;
      for (let u = -1; u <= 1; u += 0.01) {
        const h = featureHeight(feature, mid, feature.side * u * frame.halfWidth, track);
        assert.ok(h >= previous - 1e-12, `${feature.id}: rises toward its crest`);
        steepestWall = Math.max(steepestWall, (h - previous) / (0.01 * frame.halfWidth));
        previous = h;
      }
      assert.ok(steepestWall <= GROUND.feature.berm.slope + 1e-6, `${feature.id}: wall of ${steepestWall} is steeper than its limit`);
      assert.ok(steepestWall > 0.5 * GROUND.feature.berm.slope, `${feature.id}: has a wall worth the name`);
    }

    const tall = Math.max(top, -bottom);
    rows.push([
      feature.id, `${(feature.s0 - track.startS).toFixed(1)}–${(feature.s1 - track.startS).toFixed(1)}`,
      (tall === top ? top : bottom).toFixed(2), steepestAlong.toFixed(2),
      (steepestGround * 180 / Math.PI).toFixed(1),
    ]);
  }
  return rows;
}
const table = checkFeatures(track, ground);
const sampled = {};

/* ===========================================================================
   A hint changes the cost of a query, never its answer.
   ======================================================================== */
{
  const random = seeded(7);
  const hint = { s: 0 };
  const plain = {}, hinted = {};
  for (let n = 0; n < 10000; n++) {
    const s = random() * length;
    track.frameAt(s, frame);
    const reach = Math.min(30, random() < 0.5 ? frame.reachL : -frame.reachR);
    const d = reach * random() * (random() < 0.3 ? 0.999 : 0.5);
    const x = frame.x + d * frame.lx, z = frame.z + d * frame.lz;
    // A hint that is right, one that is a few metres off, and one left behind by a respawn.
    const kind = n % 3;
    hint.s = kind === 0 ? s : kind === 1 ? s + (random() - 0.5) * 12 : random() * length;
    const expected = ground.height(x, z, null);
    assert.ok(Object.is(ground.height(x, z, hint), expected), `hinted height differs at (${x}, ${z})`);
    hint.s = kind === 0 ? s : random() * length;
    ground.sample(x, z, null, plain);
    ground.sample(x, z, hint, hinted);
    assert.deepEqual(hinted, plain, `hinted sample differs at (${x}, ${z})`);
    assert.ok(Object.is(plain.y, expected), 'sample.y is height');
  }
}

/* ===========================================================================
   The mountain under the trail
   ======================================================================== */
let worstMiss = 0;
for (let s = 0; s <= length; s += 2) {
  track.frameAt(s, frame);
  const miss = Math.abs(ground.macro(frame.x, frame.z) - frame.y);
  worstMiss = Math.max(worstMiss, miss);
  assert.ok(miss <= 0.3, `the mountain misses the centre line by ${miss} m at s = ${s}`);
}

let steepestHill = 0;
{
  const spot = {};
  for (let x = track.bounds.minX - 60; x <= track.bounds.maxX + 60; x += 1.3) {
    for (let z = track.bounds.minZ - 60; z <= track.bounds.maxZ + 60; z += 1.3) {
      track.locate(x, z, null, spot);
      if (spot.dist > 60) continue;
      const slope = Math.hypot(ground.macro(x + 0.5, z) - ground.macro(x - 0.5, z),
        ground.macro(x, z + 0.5) - ground.macro(x, z - 0.5));
      steepestHill = Math.max(steepestHill, slope);
      assert.ok(slope <= 1.0, `the hillside slopes ${slope} at (${x}, ${z})`);
    }
  }
}

/* It has no steps or creases either. `walk` follows a straight line over the
   mountain and returns the largest change of slope from one step to the
   next (`bend`): curvature gives a little, in proportion to the step; a
   seam of height h gives h / step. Where that passes `looks`, the stretch is
   walked again ten times finer, which shows a tenth of the change if it was
   curvature and all of it if it was a crease (`crease`: the largest change
   that survives). Between the legs of a steep switchback the mountain
   curves hard, and only a crease is a fault. */
function walk(x, z, angle, stride, steps, looks) {
  const { minX, maxX, minZ, maxZ } = ground.near;
  const ux = Math.cos(angle), uz = Math.sin(angle);
  const bendAt = (px, pz, h) => Math.abs(ground.macro(px + h * ux, pz + h * uz) - 2 * ground.macro(px, pz) + ground.macro(px - h * ux, pz - h * uz)) / h;
  let before = NaN, here = NaN, bend = 0, crease = 0;
  for (let k = 0; k < steps; k++) {
    x += stride * ux;
    z += stride * uz;
    if (x < minX || x > maxX || z < minZ || z > maxZ) break;
    const after = ground.macro(x, z);
    if (k >= 2) {
      const change = Math.abs(after - 2 * here + before) / stride;
      bend = Math.max(bend, change);
      if (change <= looks) {
        crease = Math.max(crease, change);
      } else {
        for (let f = -10; f <= 0; f++) crease = Math.max(crease, bendAt(x + f * 0.1 * stride * ux, z + f * 0.1 * stride * uz, 0.1 * stride));
      }
    }
    before = here;
    here = after;
  }
  return { bend, crease };
}
let sharpestHill = 0;
{
  const random = seeded(17);
  const { minX, maxX, minZ, maxZ } = ground.near;
  // Anywhere in the near field, corners and borders included, at 5 cm.
  for (let n = 0; n < 80; n++) {
    let x = minX + random() * (maxX - minX), z = minZ + random() * (maxZ - minZ);
    if (n % 2) [x, z] = point(random() * length, (random() - 0.5) * 300);
    const { bend, crease } = walk(x, z, random() * 2 * Math.PI, 0.05, 10000, 0.004);
    sharpestHill = Math.max(sharpestHill, bend);
    assert.ok(crease <= 0.004, `crease in the mountain on the line from (${x}, ${z}): slope changes by ${crease}`);
  }
  // Out from the trail through where the fine grid ends, at 5 mm: a seam of 10 µm would show.
  const C = GROUND.conform;
  for (let n = 0; n < 60; n++) {
    const s = random() * length;
    const side = random() < 0.5 ? -1 : 1;
    const [x, z] = point(s, side * (C.fineReach - 15));
    const { crease } = walk(x, z, Math.atan2(side * frame.lz, side * frame.lx), 0.005, (C.fineFade + 45) / 0.005, 0.002);
    assert.ok(crease <= 0.002, `seam in the mountain out from s = ${s}: slope changes by ${crease}`);
  }
}

// Away from the trail the ground has small lumps the mountain does not, and
// the mountain has swells the DEM does not.
{
  const random = seeded(11);
  let lumps = 0, swell = 0;
  for (let n = 0; n < 3000; n++) {
    const x = track.bounds.minX - 150 + random() * (track.bounds.maxX - track.bounds.minX + 300);
    const z = track.bounds.minZ - 150 + random() * (track.bounds.maxZ - track.bounds.minZ + 300);
    if (ground.sample(x, z, null, sampled).trail === 0) lumps = Math.max(lumps, Math.abs(sampled.y - ground.macro(x, z)));
    swell = Math.max(swell, Math.abs(ground.macro(x + 400, z) - dem.at(x + 400, z)));
  }
  const sum = (layers) => layers.reduce((total, layer) => total + layer[1], 0);
  assert.ok(lumps > 0.4 * sum(GROUND.detail) && lumps <= sum(GROUND.detail), `off-trail lumps of ${lumps} m`);
  assert.ok(swell > 0.4 * sum(GROUND.relief), `relief of ${swell} m`);
}

/* ===========================================================================
   The near border: the shaped ground meets the bare DEM with no step.
   ======================================================================== */
{
  const { minX, maxX, minZ, maxZ } = ground.near;
  const random = seeded(3);
  for (let n = 0; n < 2000; n++) {
    const t = random();
    const edge = n % 4;
    // A point on the border, and the direction into the near field.
    const x = edge === 0 ? minX : edge === 1 ? maxX : minX + t * (maxX - minX);
    const z = edge === 2 ? minZ : edge === 3 ? maxZ : minZ + t * (maxZ - minZ);
    const inX = edge === 0 ? 1 : edge === 1 ? -1 : 0, inZ = edge === 2 ? 1 : edge === 3 ? -1 : 0;
    assert.equal(ground.height(x - inX, z - inZ, null), dem.at(x - inX, z - inZ), 'outside the near field the ground is the DEM');
    assert.equal(ground.macro(x - inX, z - inZ), dem.at(x - inX, z - inZ));
    near(ground.height(x, z, null), dem.at(x, z), 1e-9, 'height on the near border');
    near(ground.height(x + 1e-3 * inX, z + 1e-3 * inZ, null), dem.at(x + 1e-3 * inX, z + 1e-3 * inZ), 1e-6, 'height just inside the near border');
    near(ground.height(x + inX, z + inZ, null), dem.at(x + inX, z + inZ), 0.01, 'height a metre inside the near border');
    near(ground.macro(x + inX, z + inZ), dem.at(x + inX, z + inZ), 0.01, 'macro a metre inside the near border');
  }
}

/* sample's normal takes heights 12 cm to either side. Across the border
   they come from the DEM where they fall outside, never from past the last
   row or column of a grid: finite, and changing smoothly from 0.3 m outside
   to 0.3 m inside, on all four sides and at the corners. */
{
  const { minX, maxX, minZ, maxZ } = ground.near;
  const offsets = [-0.3, -0.12, -0.1199, -0.06, -1e-3, 0, 1e-3, 0.06, 0.1199, 0.12, 0.1201, 0.3];
  const at = {};
  for (let edge = 0; edge < 4; edge++) {
    for (let n = 0; n <= 500; n++) {
      const t = n / 500;
      const x = edge === 0 ? minX : edge === 1 ? maxX : minX + t * (maxX - minX);
      const z = edge === 2 ? minZ : edge === 3 ? maxZ : minZ + t * (maxZ - minZ);
      const inX = edge === 0 ? 1 : edge === 1 ? -1 : 0, inZ = edge === 2 ? 1 : edge === 3 ? -1 : 0;
      let before = null;
      for (const offset of offsets) {
        const px = x + offset * inX, pz = z + offset * inZ;
        ground.sample(px, pz, null, at);
        for (const key of ['y', 'nx', 'ny', 'nz', 'trail', 'rough']) {
          assert.ok(Number.isFinite(at[key]), `sample.${key} = ${at[key]} at (${px}, ${pz}), ${offset} m inside the border`);
        }
        assert.ok(Object.is(at.y, ground.height(px, pz, null)), 'sample.y is height on the border');
        if (before) {
          const turn = Math.hypot(at.nx - before.nx, at.ny - before.ny, at.nz - before.nz);
          assert.ok(turn <= 1e-3, `the normal turns by ${turn} at (${px}, ${pz}), ${offset} m inside the border`);
        }
        before = { nx: at.nx, ny: at.ny, nz: at.nz };
      }
    }
  }
}

/* The centre line runs on past both ends as a ray, but the trail does not:
   it ends at its last sample, and out along the ray the ground is the
   hillside and then the bare DEM, with no step on the way. */
for (const end of [0, length]) {
  const outward = end === 0 ? -1 : 1;
  let previous = heightAt(end, 0);
  for (let past = 0.05; past < 500; past += 0.05) {
    const [x, z] = point(end + outward * past, 0);
    const h = ground.height(x, z, null);
    assert.ok(Math.abs(h - previous) < 0.05, `step of ${h - previous} m, ${past} m past the ${end === 0 ? 'first' : 'last'} sample`);
    if (past > 2 * GROUND.blend && past < 100) near(h, ground.macro(x, z), 4, 'past its end the trail gives way to the hillside');
    if (x < ground.near.minX || x > ground.near.maxX || z < ground.near.minZ || z > ground.near.maxZ) assert.equal(h, dem.at(x, z));
    previous = h;
  }
}

/* ===========================================================================
   sample: normal, coordinates, surface
   ======================================================================== */
const out = {};
function sampleAt(s, d) {
  const [x, z] = point(s, d);
  return ground.sample(x, z, null, out);
}
{
  const random = seeded(5);
  for (let n = 0; n < 4000; n++) {
    const s = random() * length;
    track.frameAt(s, frame);
    const reach = random() < 0.5 ? frame.reachL : -frame.reachR;
    const d = reach * random();
    const x = frame.x + d * frame.lx, z = frame.z + d * frame.lz;
    ground.sample(x, z, null, out);
    near(out.s, s, 1e-3, 'sample.s');
    near(out.d, d, 1e-3, 'sample.d');
    near(Math.hypot(out.nx, out.ny, out.nz), 1, 1e-12, 'the normal is a unit vector');
    assert.ok(out.ny > 0.2, 'the normal points up');
    assert.ok(out.trail >= 0 && out.trail <= 1 && out.rough >= 0 && out.rough <= 1);
    assert.ok(Number.isInteger(out.surface) && out.surface >= 0 && out.surface < SURFACES.length);
    if (Math.abs(d) < frame.halfWidth - 1e-3) assert.equal(out.trail, 1, 'trail is 1 on the tread');
    if (Math.abs(d) > frame.halfWidth + 1e-3) assert.ok(out.trail < 1, 'trail is below 1 off the tread');
    // The normal agrees with heights found by four searches of their own.
    const e = 0.12;
    const nx = -(ground.height(x + e, z, null) - ground.height(x - e, z, null)) / (2 * e);
    const nz = -(ground.height(x, z + e, null) - ground.height(x, z - e, null)) / (2 * e);
    near(out.nx / out.ny, nx, 2e-3, `normal x at s = ${s}, d = ${d}`);
    near(out.nz / out.ny, nz, 2e-3, `normal z at s = ${s}, d = ${d}`);
  }
}
// Outside the near field a sample is the DEM: its height, its slope, no trail.
{
  const x = ground.near.maxX + 500, z = ground.near.maxZ + 500;
  ground.sample(x, z, null, out);
  assert.equal(out.y, dem.at(x, z));
  assert.equal(out.trail, 0);
  near(-out.nz / out.ny, (dem.at(x, z + 1) - dem.at(x, z - 1)) / 2, 1e-9, 'normal of the bare DEM');
  near(out.nx, 0, 1e-9, 'normal of the bare DEM');
}
for (let s = 2; s < length; s += 1.7) {
  track.frameAt(s, frame);
  const tread = frame.surface;
  const over = featuresOver(s).filter((feature) => ['bridge', 'rockGarden', 'berm'].includes(feature.type));
  if (over.length === 0) assert.equal(sampleAt(s, 0).surface, tread, `tread surface at s = ${s}`);
}
const featureOf = (type) => track.features.find((feature) => feature.type === type);
{
  const bridge = featureOf('bridge'), rocks = featureOf('rockGarden'), roots = featureOf('roots'), wall = featureOf('berm');
  const middle = (feature) => 0.5 * (feature.s0 + feature.s1);
  assert.equal(sampleAt(middle(bridge), 0).surface, SURFACE_ID.wood, 'a bridge deck is wood');
  assert.notEqual(sampleAt(middle(bridge), 0.5 * bridge.width + 0.3).surface, SURFACE_ID.wood, 'the bank beside the deck is not');
  assert.equal(sampleAt(middle(rocks), 0).surface, SURFACE_ID.rock, 'a rock garden is rock');
  near(out.rough, GROUND.rough.rockGarden, 1e-12, 'a rock garden is rough');
  track.frameAt(middle(wall), frame);
  assert.equal(sampleAt(middle(wall), 0.9 * wall.side * frame.halfWidth).surface, SURFACE_ID.berm, 'a berm wall is berm');
  // Roots keep the tread's surface, and are rough only where they lie.
  near(sampleAt(middle(roots), 0.5 * (roots.d0 + roots.d1)).rough, GROUND.rough.roots, 1e-12, 'roots are rough');
  assert.ok(sampleAt(middle(roots), roots.d1 + 1.1).rough < GROUND.rough.roots, 'the line beside the roots is smoother');
}

/* ===========================================================================
   Cover
   ======================================================================== */
{
  const random = seeded(9);
  const biome = {};
  const keys = ['meadow', 'forest', 'rock', 'scree', 'snow', 'village', 'trees', 'grass', 'wet'];
  for (let n = 0; n < 4000; n++) {
    const x = ground.near.minX - 50 + random() * (ground.near.maxX - ground.near.minX + 100);
    const z = ground.near.minZ - 50 + random() * (ground.near.maxZ - ground.near.minZ + 100);
    assert.equal(ground.biomeAt(x, z, biome), biome);
    assert.deepEqual(Object.keys(biome), keys);
    for (const key of keys) assert.ok(biome[key] >= 0 && biome[key] <= 1, `biome.${key} = ${biome[key]} at (${x}, ${z})`);
    near(biome.meadow + biome.forest + biome.rock + biome.scree + biome.snow + biome.village, 1, 1e-9, 'cover adds up to one');
  }
  // Beside the trail the section decides, and the off-trail surface follows.
  for (const section of track.sections) {
    const s = 0.5 * (section.s0 + section.s1);
    track.frameAt(s, frame);
    const d = frame.reachL > 11 ? 11 : -11;
    const [x, z] = point(s, d);
    ground.biomeAt(x, z, biome);
    assert.ok(biome[section.biome] > 0.8, `${section.id}: ${section.biome} is ${biome[section.biome]} beside the trail`);
    const expected = { meadow: 'grass', forest: 'duff', rock: 'rock', scree: 'scree' }[section.biome];
    if (expected) assert.equal(ground.sample(x, z, null, out).surface, SURFACE_ID[expected], `${section.id}: off-trail surface`);
    ground.biomeAt(...point(s, 0), biome);
    assert.equal(biome.trees, 0, 'no trees on the tread');
  }
  for (const chalet of track.props.filter((prop) => prop.kind === 'chalet')) {
    assert.ok(ground.biomeAt(chalet.x, chalet.z, biome).village > 0.99, 'a chalet stands on village ground');
    assert.ok(biome.trees < 0.01, 'no forest at a chalet');
  }
  // On a hillside far from any section: forest in its belt, meadow above, snow on top.
  const hill = (altitude) => {
    const far = buildTrack({ ...COURSE, start: { ...COURSE.start, y: altitude } });
    const other = createGround(far, fittedDem(far));
    const sum = { meadow: 0, forest: 0, rock: 0, scree: 0, snow: 0, village: 0 };
    for (let n = 0; n < 400; n++) {
      other.biomeAt(far.bounds.maxX + 200 + 30 * (n % 20), 10 * Math.floor(n / 20), biome);
      for (const key in sum) sum[key] += biome[key] / 400;
    }
    return sum;
  };
  assert.ok(hill(1750).forest > 0.6, 'forest between 1500 and 1950 m');
  assert.ok(hill(2400).meadow > 0.95, 'meadow above the tree line');
  assert.ok(hill(3300).snow > 0.95, 'snow above 2900 m');
  // In a corner of the near field, further from the trail than its pull on the mountain reaches.
  const cornerX = track.bounds.maxX + 315, cornerZ = track.bounds.minZ - 315;
  const cliff = createGround(track, flatDem({ slope: 1.4 })).biomeAt(cornerX, cornerZ, biome);
  assert.ok(cliff.rock > 0.95, 'rock where the mountain is steeper than 45 degrees');
  const talus = createGround(track, flatDem({ slope: 0.82 })).biomeAt(cornerX, cornerZ, biome);
  assert.ok(talus.scree > 0.9, 'scree below the rock');
}

/* ===========================================================================
   Determinism: a second ground from a second track says the same, bit for bit.
   ======================================================================== */
{
  const again = createGround(buildTrack(COURSE), fittedDem(track));
  const random = seeded(13);
  const a = {}, b = {};
  for (let n = 0; n < 3000; n++) {
    const x = ground.near.minX + random() * (ground.near.maxX - ground.near.minX);
    const z = ground.near.minZ + random() * (ground.near.maxZ - ground.near.minZ);
    assert.ok(Object.is(again.height(x, z, null), ground.height(x, z, null)), 'height is deterministic');
    assert.ok(Object.is(again.macro(x, z), ground.macro(x, z)), 'macro is deterministic');
    assert.deepEqual(again.sample(x, z, null, a), ground.sample(x, z, null, b), 'sample is deterministic');
    assert.deepEqual(again.biomeAt(x, z, a), ground.biomeAt(x, z, b), 'cover is deterministic');
  }
}

/* ===========================================================================
   The world seed is for what is scattered over the ground. The ground is a
   function of the track and the DEM alone, whenever the seed is set.
   ======================================================================== */
{
  const random = seeded(23);
  const points = [];
  for (let n = 0; n < 2000; n++) {
    points.push(n % 2 ? point(random() * length, (random() - 0.5) * 30)
      : [ground.near.minX + random() * (ground.near.maxX - ground.near.minX), ground.near.minZ + random() * (ground.near.maxZ - ground.near.minZ)]);
  }
  const rocks = track.features.filter((feature) => feature.type === 'rockGarden' || feature.type === 'roots');
  // Every number the ground gives at the points, in one list.
  const record = (of) => points.flatMap(([x, z]) => [
    of.height(x, z, null), of.macro(x, z),
    ...Object.values(of.sample(x, z, null, {})), ...Object.values(of.biomeAt(x, z, {})),
    ...rocks.map((feature) => featureHeight(feature, 0.5 * (feature.s0 + feature.s1) + x % 1, z % 1, track)),
  ]);
  const same = (values, expected, message) => {
    const at = values.findIndex((value, i) => !Object.is(value, expected[i]));
    assert.ok(at < 0, `${message}: ${values[at]} / ${expected[at]}`);
  };
  const before = record(ground);
  setWorldSeed(12345);
  try {
    same(record(ground), before, 'setting the world seed moves the ground');
    same(record(createGround(track, dem)), before, 'a ground built under another world seed differs');
  } finally {
    setWorldSeed(0);
  }
}

/* ===========================================================================
   Where the trail ends: trail weight is 1 on the tread and 0 from 3 m
   beyond it or the reach on that side, whichever is nearer.
   ======================================================================== */
function checkBlend(track, ground) {
  const frame = {}, at = {};
  let cut = 0;
  // On the samples, where frameAt's straight-line reach is ground.js's cubic one.
  for (let s = 3; s < track.length - 3; s += track.step) {
    track.frameAt(s, frame);
    for (const side of [1, -1]) {
      const reach = side > 0 ? frame.reachL : frame.reachR;
      const limit = Math.min(frame.halfWidth + 3, reach);
      if (reach < frame.halfWidth + 3) cut++;
      const trail = (d) => ground.sample(frame.x + side * d * frame.lx, frame.z + side * d * frame.lz, null, at).trail;
      assert.equal(trail(0.999 * frame.halfWidth), 1, `trail weight on the tread edge at s = ${s}`);
      // The corner where reach takes over is rounded by GROUND.blendKnee / 4 at most.
      assert.ok(trail(limit - GROUND.blendKnee / 4 - 0.05) > 0, `trail weight gone early at s = ${s}, side ${side}`);
      assert.equal(trail(limit + 0.01), 0, `trail weight beyond min(halfWidth + blend, reach) at s = ${s}, side ${side}`);
    }
  }
  return cut;
}
checkBlend(track, ground);

/* ===========================================================================
   The mountain's correction is in full within 220 m of the trail and gone
   by 320 m: raise the DEM and the mountain follows it only out there.
   ======================================================================== */
{
  const lift = 5, fadeFrom = 220, fadeTo = 320;
  const raised = createGround(track, fittedDem(track, lift));
  const random = seeded(29);
  const seen = { full: 0, fading: 0, gone: 0 };
  const { minX, maxX, minZ, maxZ } = ground.near;
  for (let n = 0; n < 10000; n++) {
    const x = minX + random() * (maxX - minX), z = minZ + random() * (maxZ - minZ);
    let far = Infinity;
    for (let i = 0; i < track.count; i++) far = Math.min(far, Math.hypot(x - track.x[i], z - track.z[i]));
    const followed = raised.macro(x, z) - ground.macro(x, z);
    const inside = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
    // The grid's patch reaches two 16 m nodes either way: up to 45 m off.
    // (1e-4: the grids are float32.)
    if (far < fadeFrom - 50) {
      seen.full++;
      near(followed, 0, 1e-4, `the mountain is not held to the trail ${far.toFixed(0)} m from it`);
    } else if (far > fadeTo + 50) {
      seen.gone++;
      near(followed, lift, 1e-4, `the trail still bends the mountain ${far.toFixed(0)} m from it`);
    } else if (far > fadeFrom + 45 && far < fadeTo - 45 && inside > GROUND.conform.edge) {
      /* In between it has faded at least as far as the nearest node says.
         (Not at most: past the ends of the line the grid measures to the
         end, which can be further than to the trail.) */
      seen.fading++;
      const share = (far - 45 - fadeFrom) / (fadeTo - fadeFrom);
      assert.ok(followed >= lift * share * share * (3 - 2 * share) - 0.01 && followed <= lift + 0.01,
        `the correction ${far.toFixed(0)} m from the trail: ${followed}`);
    }
  }
  assert.ok(seen.full > 100 && seen.fading > 100 && seen.gone > 100, `fade checked at ${JSON.stringify(seen)} points`);
}

/* ===========================================================================
   Switchbacks: hairpins at 4.8 m radius with their legs 27 m apart, so that
   for long stretches reach and not the blend ends the trail. The course
   obeys every rule track-check asserts; its features sit where the
   geometry is hardest, and its bridge deck is narrower than the tread.
   ======================================================================== */
{
  const DEG = Math.PI / 180;
  const leg = (len, k, grade, halfWidth, bank = 0, surface = 'hardpack') => ({ len, k, grade, halfWidth, bank, surface });
  const R = 4.8;
  const segments = [
    { ...leg(40, 0, 0.2, 2), section: { id: 'a', name: 'A', biome: 'meadow' } },
    leg(11.3, 1 / R, 0.1, 2, -6 * DEG, 'berm'),
    leg(80, 0, 0.22, 2),
    { ...leg(11.3, -1 / R, 0.1, 2, 6 * DEG, 'berm'), section: { id: 'b', name: 'B', biome: 'forest' } },
    leg(80, 0, 0.22, 1.6, 0, 'loose'),
    leg(11.3, 1 / R, 0.1, 2.4, -6 * DEG, 'berm'),
    leg(80, 0, 0.2, 2),
    leg(30, 0, 0.05, 3, 0, 'grass'),
  ];
  const at = [];
  segments.reduce((s, segment) => { at.push(s); return s + segment.len; }, 0);
  const switchbacks = buildTrack({
    ...COURSE,
    segments,
    props: [],
    features: [
      { type: 'berm', s0: at[1] - 2, s1: at[2] + 14, side: -1, height: 1.0 },
      { type: 'roller', s0: at[2] + 15, s1: at[2] + 20, height: 0.4 },
      { type: 'tabletop', s0: at[2] + 26, lipH: 0.9, lipAngle: 20 * DEG, top: 4, landLen: 6 },
      { type: 'stepdown', s0: at[3] - 18, drop: 1.0, landLen: 6 },
      { type: 'berm', s0: at[3] - 2, s1: at[4] + 14, side: 1, height: 1.2 },
      { type: 'rockGarden', s0: at[4] + 16, s1: at[4] + 36, amp: 0.06 },
      { type: 'roots', s0: at[4] + 40, s1: at[4] + 52, amp: 0.05, d0: -1.6, d1: 0.4 },
      { type: 'berm', s0: at[5] - 2, s1: at[6] + 14, side: -1, height: 0.8 },
      { type: 'bridge', s0: at[6] + 24, s1: at[6] + 36, width: 3 },
      { type: 'drop', s0: at[7] - 12, drop: 0.5 },
    ],
  });
  const { count, step, x, z, curvature, halfWidth, reachL, reachR } = switchbacks;
  for (let i = 0; i < count; i++) {
    assert.ok(Math.abs(curvature[i]) <= 1 / 4.5, 'switchbacks: radius under 4.5 m');
    assert.ok(Math.min(reachL[i], reachR[i]) >= halfWidth[i] + 0.5, 'switchbacks: reach short of the tread');
    for (let j = i + 60 / step; j < count; j++) assert.ok(Math.hypot(x[i] - x[j], z[i] - z[j]) >= 24, 'switchbacks: legs within 24 m');
  }
  const bent = createGround(switchbacks, fittedDem(switchbacks));
  checkFeatures(switchbacks, bent);
  assert.ok(checkBlend(switchbacks, bent) > 50, 'switchbacks: reach cuts the blend somewhere');

  /* No creases off the tread where reach cuts the blend, nor where it
     takes over from it: lines along the trail at fixed offsets through
     that band, and lines across it, looked into from a slope change of
     0.004 (0.23°) per 2 cm. */
  const frame = {};
  const H = (s, d) => {
    switchbacks.frameAt(s, frame);
    return bent.height(frame.x + d * frame.lx, frame.z + d * frame.lz, null);
  };
  let bands = 0;
  for (const [side, reach] of [[1, reachL], [-1, reachR]]) {
    for (let i = 0; i < count; i++) {
      if (reach[i] >= halfWidth[i] + GROUND.blend + GROUND.blendKnee) continue;
      let j = i;
      while (j + 1 < count && reach[j + 1] < halfWidth[j + 1] + GROUND.blend + GROUND.blendKnee) j++;
      const from = Math.max(1, (i - 6) * step), to = Math.min(switchbacks.length - 1, (j + 6) * step);
      const edge = Math.min(...halfWidth.subarray(i, j + 1));
      for (let off = edge + 0.25; off <= edge + GROUND.blend + 0.5; off += 0.25) {
        scan((s) => H(s, side * off), from, to, `switchbacks: along s at d = ${side * off}`, 0.004);
      }
      for (let s = from; s <= to; s += 0.37) {
        switchbacks.frameAt(s, frame);
        const wide = frame.halfWidth + GROUND.blend + 1;
        scan((d) => H(s, d), -wide, wide, `switchbacks: across at s = ${s}`, 0.004);
      }
      bands++;
      i = j;
    }
  }
  assert.ok(bands >= 3, `switchbacks: ${bands} stretches where reach cuts the blend`);
}

/* ===========================================================================
   Cost
   ======================================================================== */
function time(points, hinted, call) {
  const hint = hinted ? { s: 0 } : null;
  const count = points.length / 2;
  let best = Infinity;
  for (let round = 0; round < 5; round++) {
    const start = performance.now();
    for (let n = 0; n < 200000; n++) {
      const i = n % count;
      call(points[2 * i], points[2 * i + 1], hint);
    }
    best = Math.min(best, (performance.now() - start) / 200000 * 1e6);
  }
  return best;
}
const along = (offset) => {
  const points = [];
  for (let s = startS; s < finishS; s += 0.21) {
    track.frameAt(s, frame);
    const d = offset(frame);
    points.push(frame.x + d * frame.lx, frame.z + d * frame.lz);
  }
  return points;
};
let sink = 0;
const callHeight = (x, z, hint) => { sink += ground.height(x, z, hint); };
const treadNs = time(along((f) => 0.5 * f.halfWidth), true, callHeight);
const unhintedNs = time(along((f) => 0.5 * f.halfWidth), false, callHeight);
const vergeNs = time(along((f) => f.halfWidth + 1), true, callHeight);
const sampleNs = time(along((f) => 0.5 * f.halfWidth), true, (x, z, hint) => { sink += ground.sample(x, z, hint, out).y; });
assert.ok(Number.isFinite(sink));
assert.ok(treadNs < 4000, `a hinted height on the tread takes ${treadNs} ns`);
assert.ok(vergeNs < 4000, `a hinted height beside the tread takes ${vergeNs} ns`);

const widths = table[0].map((_, column) => Math.max(...table.map((cells) => cells[column].length), 11));
const row = (cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join('  ');
console.log(row(['feature', 'course s', 'height m', 'slope along', 'steepest °']));
for (const cells of table) console.log(row(cells));
console.log(`ground-check ok: ${track.features.length} features, tread rise ≤ ${(steepestRise * 1000).toFixed(0)} mm per 10 cm, `
  + `mountain within ${(worstMiss * 100).toFixed(0)} cm of the line and no steeper than ${steepestHill.toFixed(2)} (slope changes ≤ ${sharpestHill.toFixed(4)} per 5 cm), `
  + `built in ${buildMs.toFixed(0)} ms, height ${treadNs.toFixed(0)} ns hinted on the tread / ${vergeNs.toFixed(0)} ns beside it / `
  + `${unhintedNs.toFixed(0)} ns unhinted, sample ${sampleNs.toFixed(0)} ns`);
