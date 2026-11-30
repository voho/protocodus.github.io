/* The ground: one height for every point of the map, and what it is made of.

   Three things are laid over each other.

   The mountain is the DEM plus the swells its 20 m cells cannot hold, bent
   so that it passes through the centre line of the trail (`macro`). The DEM
   knows nothing of the course and misses it by metres; the correction is
   how far the trail sits above the mountain, spread sideways from the trail
   and faded out with distance.

   The trail is built on that: at a point `d` to the side of the centre line
   at arc length `s`, the tread is the centre line's height, plus the camber,
   plus every built feature there (`featureHeight`). On the tread the ground
   is exactly this profile; beside it the profile gives way to the hillside
   over a few metres.

   Away from the trail the hillside gets small lumps (`detail`), which grow
   from nothing at the tread edge.

   Outside the near field (the track's bounding box plus GROUND.near) the
   ground is the DEM alone, and everything above has faded to nothing by the
   border, so there is no step there.

   Every answer is a pure function of position, the track and the DEM: the
   physics on the page and the terrain mesh built in a worker ask separately
   and must hear the same. So the noise here ignores the world seed, which
   is for what is scattered over the ground. */
import { GROUND } from './config.js';
import { noise2, snoise2Smooth } from './noise.js';
import { SURFACE_ID } from './surfaces.js';

const F = GROUND.feature;
// Central-difference step for normals: about the length of a tyre's contact patch.
const EPS = 0.12;
// Passed to the noise in place of the world seed (see the top of the file).
const WORLD = 0;
const BIOMES = ['meadow', 'forest', 'rock', 'scree', 'snow', 'village'];

const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t) => t * t * (3 - 2 * t);
const smoothstep = (a, b, x) => smooth(clamp01((x - a) / (b - a)));

/* A ramp from 0 at t = 0 to 1 at t = 1 with no corners: the slope builds
   evenly over the first `a` of the way, holds, and eases off evenly over the
   last `b`. Every built edge is one of these, which is what keeps a tyre
   from ever meeting a crease. */
function ease(t, a, b) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const slope = 1 / (1 - 0.5 * (a + b));
  if (t < a) return 0.5 * slope * t * t / a;
  if (t > 1 - b) return 1 - 0.5 * slope * (1 - t) * (1 - t) / b;
  return slope * (t - 0.5 * a);
}

// 1 along a stretch of length `len`, growing from 0 over `fade` at each end.
const ends = (u, len, fade) => ease(u / fade, 0.5, 0.5) * ease((len - u) / fade, 0.5, 0.5);

/* A per-sample track value at g = s / step, through a Catmull-Rom cubic so
   that it has no corners at the samples: the tread is shaped by width and
   camber, and a straight-line blend of them would crease it every half metre. */
function cubicAt(values, last, g) {
  if (g <= 0) return values[0];
  if (g >= last) return values[last];
  const i = Math.floor(g), u = g - i;
  const p0 = values[i > 0 ? i - 1 : 0], p1 = values[i], p2 = values[i + 1];
  const p3 = values[i + 2 > last ? last : i + 2];
  return p1 + 0.5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)));
}

/* ===========================================================================
   Built features, as height above the trail's own surface.
   ======================================================================== */

/* 1 inside the feature's lateral window (the tread, unless it names d0..d1),
   falling to 0 over F.side beyond it: the shoulders of the dirt. */
function across(feature, d, halfWidth) {
  const lo = feature.d0 === undefined ? -halfWidth : feature.d0;
  const hi = feature.d1 === undefined ? halfWidth : feature.d1;
  const beyond = d < lo ? lo - d : d - hi;
  if (beyond <= 0) return 1;
  return beyond >= F.side ? 0 : 1 - smooth(beyond / F.side);
}

/* The lip is an arc of a circle that leaves the trail level with it and
   reaches lipAngle; the last F.round of it rolls over onto the deck, because
   a bike that is rolled over the jump must not meet a corner there. A bike at
   any speed leaves the ground where the roll-over begins, at lipAngle. */
function tabletop(feature, u) {
  // tan(lipAngle / 2), which is how track.js derived lipLen.
  const half = feature.lipH / feature.lipLen;
  const tan = 2 * half / (1 - half * half), sin = 2 * half / (1 + half * half);
  const round = Math.min(F.round, 0.5 * feature.lipLen);
  const run = feature.lipLen - round;
  /* The arc rises run·tan(angle / 2) and the roll-over half of round·tan(angle):
     within millimetres of lipH, and scaled to be exact. */
  const top = run * half + 0.5 * round * tan;
  let h;
  if (u < run) {
    const radius = run / sin;
    h = u * u / (radius + Math.sqrt(radius * radius - u * u));
  } else if (u < feature.lipLen) {
    const v = u - run;
    h = run * half + tan * v * (1 - 0.5 * v / round);
  } else if (u < feature.lipLen + feature.top) {
    h = top;
  } else {
    h = top * (1 - ease((u - feature.lipLen - feature.top) / feature.landLen, F.tabletop.knuckle, F.tabletop.runout));
  }
  return h * feature.lipH / top;
}

/* Step-down and drop: the trail is built up to `drop` above itself, ending
   parallel to it at the edge. A drop then falls the whole way down one
   face. A step-down falls part of the way down such a face and the rest down
   its landing, so it can be rolled as well as jumped. */
function step(feature, s) {
  if (s < feature.edge) return feature.drop * ease((s - feature.s0) / (feature.edge - feature.s0), 0.5, 0.5);
  const v = s - feature.edge;
  if (feature.type === 'drop') return feature.drop * (1 - ease(v / (feature.s1 - feature.edge), F.face, F.face));
  const S = F.stepdown;
  const stepped = Math.min(S.step, 0.5 * feature.drop);
  return stepped * (1 - ease(v / Math.min(S.run, 0.5 * feature.landLen), F.face, F.face))
    + (feature.drop - stepped) * (1 - ease(v / feature.landLen, S.knuckle, S.runout));
}

/* A berm stands on the outside edge of the corner. Its wall is a parabola
   rising toward that edge, so every speed has a line on it where the wall is
   as steep as the lean that speed needs; the top is rounded off and reaches
   `height` at the tread edge. Behind the crest the ground falls away with
   the blend from trail to hillside. */
function berm(feature, s, d, halfWidth) {
  const B = F.berm;
  const crest = feature.side > 0
    ? (feature.d1 === undefined ? halfWidth : feature.d1)
    : (feature.d0 === undefined ? halfWidth : -feature.d0);
  // The wall is as wide as it takes to reach B.slope under the cap.
  const wall = Math.max(B.cap, 2 * feature.height / B.slope - B.cap);
  const u = feature.side * d - (crest - B.cap - wall);
  if (u <= 0) return 0;
  const a = feature.height / (wall * (wall + B.cap));
  let h = feature.height;
  if (u < wall) {
    h = a * u * u;
  } else if (u < wall + B.cap) {
    const v = u - wall;
    h = a * wall * (wall + 2 * v - v * v / B.cap);
  }
  const length = feature.s1 - feature.s0;
  return h * ends(s - feature.s0, length, Math.min(B.fade, length / 3));
}

function shape(feature, s, d, halfWidth) {
  const u = s - feature.s0;
  if (u <= 0 || s >= feature.s1) return 0;
  const length = feature.s1 - feature.s0;
  switch (feature.type) {
    case 'berm':
      return berm(feature, s, d, halfWidth);
    case 'bridge': {
      // The deck is the trail itself. What makes it a bridge is the cut it
      // spans: beside the deck the ground drops into the stream bed. A deck
      // authored narrower than the tread still never has the cut in the tread.
      const beyond = Math.abs(d) - Math.max(0.5 * feature.width, halfWidth);
      if (beyond <= 0) return 0;
      return -F.bridge.ditch * ease(beyond / F.bridge.bank, 0.5, 0.5) * ends(u, length, F.bridge.abutment);
    }
  }
  const side = across(feature, d, halfWidth);
  if (side === 0) return 0;
  switch (feature.type) {
    case 'roller':
      // Half a cosine wave, so a row of rollers is one unbroken wave.
      return side * feature.height * (0.5 - 0.5 * Math.cos(2 * Math.PI * u / length));
    case 'tabletop':
      return side * tabletop(feature, u);
    case 'stepdown':
    case 'drop':
      return side * step(feature, s);
    case 'rockGarden': {
      const R = F.rocks;
      const v = R.mix * noise2(s / R.cells[0], d / R.cells[0], 211, WORLD)
        + (1 - R.mix) * noise2(s / R.cells[1], d / R.cells[1], 212, WORLD);
      // Squared, so most of the tread stays low and the rocks stand out of it.
      return side * feature.amp * v * v * ends(u, length, R.fade);
    }
    case 'roots': {
      const R = F.roots;
      const v = noise2((s + R.skew * d) / R.along, d / R.across, 213, WORLD);
      return side * feature.amp * v * v * ends(u, length, R.fade);
    }
  }
  throw new Error(`ground: unknown feature type "${feature.type}"`);
}

/* Height of one feature (an entry of track.features) above the trail's own
   surface at track coordinates (s, d). Zero outside the feature. */
export function featureHeight(feature, s, d, track) {
  return shape(feature, s, d, cubicAt(track.halfWidth, track.count - 1, s / track.step));
}

/* Layers of noise, each [size of a lump (m), height either way (m)]. The
   noise is the quintic kind, whose curvature has no jumps: the cubic kind
   shows its lattice as ruled lines in the lighting of a smooth hillside. */
function lumps(layers, seed, x, z) {
  let h = 0;
  for (let k = 0; k < layers.length; k++) {
    const layer = layers[k];
    h += layer[1] * snoise2Smooth(x / layer[0], z / layer[0], seed + k, WORLD);
  }
  return h;
}

/* ===========================================================================
   The ground.
   ======================================================================== */
export function createGround(track, dem) {
  const { step, count, length } = track;
  const last = count - 1;
  const { y, grade, halfWidth, reachL, reachR } = track;
  const camber = Float64Array.from(track.bank, Math.tan);

  const near = {
    minX: track.bounds.minX - GROUND.near, maxX: track.bounds.maxX + GROUND.near,
    minZ: track.bounds.minZ - GROUND.near, maxZ: track.bounds.maxZ + GROUND.near,
  };
  const inside = (x, z) => x >= near.minX && x <= near.maxX && z >= near.minZ && z <= near.maxZ;
  /* 1 in the near field, falling to 0 over `width` before its border: what
     multiplies everything the DEM does not have. A product of one fade per
     axis, because a fade of the distance to the nearest edge would crease
     along the diagonal of every corner. */
  function inward(x, z, width) {
    const ex = Math.min(x - near.minX, near.maxX - x), ez = Math.min(z - near.minZ, near.maxZ - z);
    return (ex < width ? smooth(ex / width) : 1) * (ez < width ? smooth(ez / width) : 1);
  }
  const relief = (x, z) => inward(x, z, GROUND.border) * lumps(GROUND.relief, 101, x, z);

  /* How far a located point is from the sampled line. locate measures to the
     rays that carry the line on past both ends; nothing is built along those. */
  function distance(s, d) {
    const past = s < 0 ? -s : s > length ? s - length : 0;
    return past === 0 ? Math.abs(d) : Math.hypot(d, past);
  }

  // The features that touch each half-metre of trail, so a query looks at one or two.
  const none = [];
  const touching = new Array(count).fill(none);
  for (const feature of track.features) {
    const from = Math.max(0, Math.floor(feature.s0 / step));
    const to = Math.min(last, Math.floor(feature.s1 / step));
    for (let i = from; i <= to; i++) touching[i] = [...touching[i], feature];
  }
  const featuresAt = (g) => (g >= 0 && g <= last ? touching[Math.floor(g)] : none);

  /* -------------------------------------------------------------------------
     Conformance: how much to raise the mountain (DEM plus relief) so that
     it passes through the trail. At a grid node it is the average of
     (trail − mountain) over the nearby centre line, each sample weighted by
     1 / (r² + soft²).

     Two grids hold it. A coarse one covers the near field. Close to the
     trail a fine one holds what the coarse grid gets wrong there, and that
     difference is tapered to nothing before the fine grid ends, so adding
     the two never leaves a seam and a query needs no distance to the trail.
     Both are read through a Catmull-Rom patch, which passes through the node
     values and has a continuous slope.
     ---------------------------------------------------------------------- */
  const C = GROUND.conform;
  const fineInCoarse = C.coarse / C.fine;
  // One spare node before the near field and two after, for the 4 × 4 patch.
  const gridX = near.minX - C.coarse, gridZ = near.minZ - C.coarse;
  const coarseW = Math.ceil((near.maxX - near.minX) / C.coarse) + 4;
  const coarseH = Math.ceil((near.maxZ - near.minZ) / C.coarse) + 4;
  const fineW = (coarseW - 1) * fineInCoarse + 1;
  const fineH = (coarseH - 1) * fineInCoarse + 1;
  const coarse = new Float32Array(coarseW * coarseH);
  const fine = new Float32Array(fineW * fineH);
  // Per coarse cell: whether any fine value reaches into it.
  const hasFine = new Uint8Array(coarseW * coarseH);

  function patch(values, width, gx, gz) {
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const u = gx - ix, v = gz - iz;
    const u2 = u * u, u3 = u2 * u, v2 = v * v, v3 = v2 * v;
    const a0 = -0.5 * u3 + u2 - 0.5 * u, a1 = 1.5 * u3 - 2.5 * u2 + 1;
    const a2 = -1.5 * u3 + 2 * u2 + 0.5 * u, a3 = 0.5 * u3 - 0.5 * u2;
    const b0 = -0.5 * v3 + v2 - 0.5 * v, b1 = 1.5 * v3 - 2.5 * v2 + 1;
    const b2 = -1.5 * v3 + 2 * v2 + 0.5 * v, b3 = 0.5 * v3 - 0.5 * v2;
    const r0 = (iz - 1) * width + ix - 1, r1 = r0 + width, r2 = r1 + width, r3 = r2 + width;
    return b0 * (a0 * values[r0] + a1 * values[r0 + 1] + a2 * values[r0 + 2] + a3 * values[r0 + 3])
      + b1 * (a0 * values[r1] + a1 * values[r1 + 1] + a2 * values[r1 + 2] + a3 * values[r1 + 3])
      + b2 * (a0 * values[r2] + a1 * values[r2 + 1] + a2 * values[r2 + 2] + a3 * values[r2 + 3])
      + b3 * (a0 * values[r3] + a1 * values[r3 + 1] + a2 * values[r3 + 2] + a3 * values[r3 + 3]);
  }

  const spot = { s: 0, d: 0, dist: 0 };
  const frame = {};
  {
    /* The line the mountain is bent to. A few metres of the ray past each
       end are part of it: an average that stopped dead at the last sample
       would be one-sided there, and miss the line by the slope of the lift
       times a metre. */
    const ghosts = Math.ceil(C.window * C.soft / step);
    const points = count + 2 * ghosts;
    const px = new Float64Array(points), pz = new Float64Array(points), lift = new Float64Array(points);
    for (let i = 0; i < points; i++) {
      track.frameAt((i - ghosts) * step, frame);
      px[i] = frame.x;
      pz[i] = frame.z;
      lift[i] = frame.y - dem.at(frame.x, frame.z) - relief(frame.x, frame.z);
    }
    // Runs of the line with a circle around each, so an average can pass over
    // the runs that are too far away to weigh anything.
    const RUN = 64;
    const runs = Math.ceil((points - 1) / RUN);
    const runX = new Float64Array(runs), runZ = new Float64Array(runs), runRadius = new Float64Array(runs);
    for (let r = 0; r < runs; r++) {
      const from = r * RUN, to = Math.min(points - 1, from + RUN);
      runX[r] = 0.5 * (px[from] + px[to]);
      runZ[r] = 0.5 * (pz[from] + pz[to]);
      for (let i = from; i <= to; i++) runRadius[r] = Math.max(runRadius[r], Math.hypot(px[i] - runX[r], pz[i] - runZ[r]));
    }
    const soft2 = C.soft * C.soft;

    function average(x, z, away) {
      const width = Math.max(away, C.soft);
      const cut = C.window * width;
      const floor = 1 / (cut * cut + soft2);
      /* The weights change over a distance of `width`, so samples a quarter
         of that apart add up to the same average as all of them. It is a
         trapezoid sum, which ends exactly on the ends of the line whatever
         the stride: neighbouring nodes use different strides, and must not
         disagree about where the line stops. */
      let stride = 1;
      while (stride < RUN && 2 * stride * step <= width / 4) stride *= 2;
      let sum = 0, weight = 0;
      for (let r = 0; r < runs; r++) {
        const reach = cut + runRadius[r];
        const rx = runX[r] - x, rz = runZ[r] - z;
        if (rx * rx + rz * rz > reach * reach) continue;
        const to = Math.min(points - 1, (r + 1) * RUN);
        let i = r * RUN;
        let ex = px[i] - x, ez = pz[i] - z;
        let w = Math.max(0, 1 / (ex * ex + ez * ez + soft2) - floor);
        while (i < to) {
          const j = Math.min(i + stride, to);
          ex = px[j] - x;
          ez = pz[j] - z;
          const next = Math.max(0, 1 / (ex * ex + ez * ez + soft2) - floor);
          sum += (j - i) * (w * lift[i] + next * lift[j]);
          weight += (j - i) * (w + next);
          i = j;
          w = next;
        }
      }
      return sum / weight;
    }

    const away = new Float32Array(coarseW * coarseH);
    for (let iz = 0; iz < coarseH; iz++) {
      for (let ix = 0; ix < coarseW; ix++) {
        const x = gridX + ix * C.coarse, z = gridZ + iz * C.coarse;
        track.locate(x, z, null, spot);
        const far = distance(spot.s, spot.d);
        away[iz * coarseW + ix] = far;
        if (far < C.fadeTo) coarse[iz * coarseW + ix] = average(x, z, far) * (1 - smoothstep(C.fadeFrom, C.fadeTo, far));
      }
    }

    const fineEnd = C.fineReach + C.fineFade;
    // No point of a coarse cell is nearer the trail than its corners, less the cell's diagonal.
    const within = fineEnd + C.coarse * Math.SQRT2;
    for (let cz = 1; cz < coarseH - 2; cz++) {
      for (let cx = 1; cx < coarseW - 2; cx++) {
        const corner = cz * coarseW + cx;
        if (Math.min(away[corner], away[corner + 1], away[corner + coarseW], away[corner + coarseW + 1]) > within) continue;
        for (let n = 0; n < fineInCoarse * fineInCoarse; n++) {
          const fx = cx * fineInCoarse + n % fineInCoarse, fz = cz * fineInCoarse + Math.floor(n / fineInCoarse);
          const x = gridX + fx * C.fine, z = gridZ + fz * C.fine;
          track.locate(x, z, null, spot);
          const far = distance(spot.s, spot.d);
          if (far >= fineEnd) continue;
          fine[fz * fineW + fx] = (average(x, z, far) - patch(coarse, coarseW, fx / fineInCoarse, fz / fineInCoarse))
            * (1 - smoothstep(C.fineReach, fineEnd, far));
          // The patch around a point reaches one fine node back and two on.
          for (let mz = Math.floor((fz - 2) / fineInCoarse); mz <= Math.floor((fz + 1) / fineInCoarse); mz++) {
            for (let mx = Math.floor((fx - 2) / fineInCoarse); mx <= Math.floor((fx + 1) / fineInCoarse); mx++) {
              hasFine[mz * coarseW + mx] = 1;
            }
          }
        }
      }
    }
  }

  /* The mountain at a point of the near field. The correction is faded out
     before the border as well as with distance from the trail: a patch
     through node values that have reached zero still ripples a little. */
  function macroIn(x, z) {
    const gx = (x - gridX) / C.coarse, gz = (z - gridZ) / C.coarse;
    let lift = patch(coarse, coarseW, gx, gz) * inward(x, z, C.edge);
    if (hasFine[Math.floor(gz) * coarseW + Math.floor(gx)]) {
      lift += patch(fine, fineW, gx * fineInCoarse, gz * fineInCoarse);
    }
    return dem.at(x, z) + relief(x, z) + lift;
  }

  function macro(x, z) {
    return inside(x, z) ? macroIn(x, z) : dem.at(x, z);
  }

  /* -------------------------------------------------------------------------
     The trail.
     ---------------------------------------------------------------------- */
  /* Height of the centre line. The same cubic as track.frameAt, so the
     tread is the line frameAt describes to the last bit. */
  function datum(s) {
    if (s <= 0) return y[0] - s * grade[0];
    if (s >= length) return y[last] - (s - last * step) * grade[last];
    const i = Math.floor(s / step), j = i + 1;
    const u = s / step - i;
    const u2 = u * u, u3 = u2 * u;
    const toNext = 3 * u2 - 2 * u3, slope0 = u3 - 2 * u2 + u, slope1 = u3 - u2;
    return y[i] + toNext * (y[j] - y[i]) - step * (slope0 * grade[i] + slope1 * grade[j]);
  }

  function profile(s, d, g, width) {
    let h = datum(s) + d * cubicAt(camber, last, g);
    const features = featuresAt(g);
    for (let k = 0; k < features.length; k++) h += shape(features[k], s, d, width);
    return h;
  }

  /* 1 on the tread, 0 where the trail has no more say: GROUND.blend beyond
     the tread edge, or sooner where the trail's reach ends, because past
     its reach a point belongs to some other stretch of trail. The tread
     also ends within GROUND.blend of the last sample at either end: locate
     carries the line on as a ray for ever, and a trail built along that
     would climb out of the hillside.
     Where reach takes over from the blend, a plain min would crease the
     hillside along s, and so would reach blended in straight lines between
     samples: hence the cubic and the rounded min. */
  const knee = GROUND.blendKnee;
  function trailWeight(d, g, width) {
    const past = g < 0 ? -g * step : g > last ? (g - last) * step : 0;
    if (past >= GROUND.blend) return 0;
    const off = d < 0 ? -d : d;
    let weight = 1;
    if (off > width) {
      const reach = cubicAt(d > 0 ? reachL : reachR, last, g);
      const wide = width + GROUND.blend;
      const apart = knee - Math.abs(wide - reach);
      const limit = apart > 0 ? Math.min(wide, reach) - apart * apart / (4 * knee) : Math.min(wide, reach);
      if (off >= limit) return 0;
      weight = 1 - smooth((off - width) / (limit - width));
    }
    return past === 0 ? weight : weight * (1 - smooth(past / GROUND.blend));
  }

  /* The trail weight of the last heightAt, for sample. (A typed array because
     a number written to a plain captured variable is boxed on the heap.) */
  const lastTrail = new Float64Array(1);

  /* The height at a point of the near field whose track coordinates are
     already known. */
  function heightAt(x, z, s, d) {
    const g = s / step;
    const width = cubicAt(halfWidth, last, g);
    const trail = trailWeight(d, g, width);
    lastTrail[0] = trail;
    if (trail === 1) return profile(s, d, g, width);
    const hill = macroIn(x, z) + (1 - trail) * inward(x, z, GROUND.border) * lumps(GROUND.detail, 111, x, z);
    return trail === 0 ? hill : hill + (profile(s, d, g, width) - hill) * trail;
  }

  function height(x, z, hint) {
    if (!inside(x, z)) return dem.at(x, z);
    track.locate(x, z, hint, spot);
    return heightAt(x, z, spot.s, spot.d);
  }

  /* -------------------------------------------------------------------------
     Cover: what the ground is at a point, as weights that add up to one,
     and how densely trees and grass stand on it.

     Far from the trail it follows from altitude and slope, as on a real
     mountain: forest in a belt, meadow above and below it, scree and then
     bare rock as the slope steepens, snow on top. Beside the trail the
     course's sections decide, so a forest section is forest whatever the
     altitude says; around a chalet the ground is village.
     ---------------------------------------------------------------------- */
  const B = GROUND.biome;
  const sectionBiome = track.sections.map((section) => {
    const index = BIOMES.indexOf(section.biome);
    if (index < 0) throw new Error(`ground: section "${section.id}" has unknown biome "${section.biome}"`);
    return index;
  });
  const chalets = track.props.filter((prop) => prop.kind === 'chalet');
  const bridges = track.features.filter((feature) => feature.type === 'bridge');
  const weights = new Float64Array(BIOMES.length);
  const wanted = new Float64Array(BIOMES.length);

  /* The sections' say at s, into `wanted`: the section there, cross-faded
     with its neighbour around each boundary so the forest does not start on
     a line across the trail. */
  function sectionCover(s) {
    wanted.fill(0);
    const sections = track.sections;
    let k = 0;
    while (k < sections.length - 1 && s >= sections[k].s1) k++;
    const half = 0.5 * B.section.along;
    const next = k < sections.length - 1 ? smoothstep(sections[k].s1 - half, sections[k].s1 + half, s) : 0;
    const previous = k > 0 ? 1 - smoothstep(sections[k].s0 - half, sections[k].s0 + half, s) : 0;
    if (next > 0) wanted[sectionBiome[k + 1]] += next;
    if (previous > 0) wanted[sectionBiome[k - 1]] += previous;
    wanted[sectionBiome[k]] += Math.max(0, 1 - next - previous);
  }

  function cover(x, z, s, d, out) {
    const altitude = macro(x, z);
    const e = B.slopeSpan;
    const slope = Math.hypot(macro(x + e, z) - macro(x - e, z), macro(x, z + e) - macro(x, z - e)) / (2 * e);
    const broad = noise2(x / B.patch, z / B.patch, 301, WORLD);
    const clump = noise2(x / B.clump, z / B.clump, 302, WORLD);
    const line = altitude + (broad - 0.5) * 2 * B.wander;

    const snow = smoothstep(B.snowLine - B.blur, B.snowLine + B.blur, line);
    const rock = smoothstep(B.rockSlope[0], B.rockSlope[1], slope);
    const scree = smoothstep(B.screeSlope[0], B.screeSlope[1], slope);
    const forest = smoothstep(B.forestFloor - B.blur, B.forestFloor + B.blur, line)
      * (1 - smoothstep(B.treeLine - B.blur, B.treeLine + B.blur, line))
      * (1 - smoothstep(B.forestSlope[0], B.forestSlope[1], slope))
      * smoothstep(B.clearing - 0.1, B.clearing + 0.1, 0.7 * broad + 0.3 * clump);
    // Each takes its share of what the ones before it left.
    let rest = 1 - snow;
    weights[4] = snow;
    weights[2] = rest * rock;
    rest *= 1 - rock;
    weights[3] = rest * scree;
    rest *= 1 - scree;
    weights[1] = rest * forest;
    weights[0] = rest * (1 - forest);
    weights[5] = 0;

    const far = distance(s, d);
    const pull = B.section.pull * (1 - smoothstep(B.section.near, B.section.far, far));
    if (pull > 0) {
      sectionCover(s);
      for (let k = 0; k < weights.length; k++) weights[k] += (wanted[k] - weights[k]) * pull;
    }

    let village = 0;
    for (const chalet of chalets) {
      village = Math.max(village, 1 - smoothstep(B.village[0], B.village[1], Math.hypot(x - chalet.x, z - chalet.z)));
    }
    if (village > 0) {
      for (let k = 0; k < weights.length; k++) weights[k] *= 1 - village;
      weights[5] += village;
    }

    out.meadow = weights[0];
    out.forest = weights[1];
    out.rock = weights[2];
    out.scree = weights[3];
    out.snow = weights[4];
    out.village = weights[5];

    // Nothing grows on the tread, except that a grass tread is still grass, ridden short.
    const g = s / step;
    const trail = inside(x, z) ? trailWeight(d, g, cubicAt(halfWidth, last, g)) : 0;
    const tread = track.surface[g <= 0 ? 0 : g >= last ? last : Math.floor(g)];
    const lowland = 1 - smoothstep(B.treeLine, B.treeLine + 4 * B.blur, line);
    out.trees = (1 - trail) * (out.forest * (0.55 + 0.45 * clump)
      + out.meadow * B.strays * lowland * smoothstep(0.6, 0.9, clump));
    out.grass = (1 - trail * (tread === SURFACE_ID.grass ? 0.5 : 1))
      * (out.meadow * (0.75 + 0.25 * clump) + 0.25 * out.forest + 0.9 * out.village);

    let wet = smoothstep(1 - B.bog - 0.08, 1 - B.bog + 0.08, noise2(x / (1.4 * B.patch), z / (1.4 * B.patch), 303, WORLD))
      * (out.meadow + out.forest);
    for (const bridge of bridges) {
      const along = s < bridge.s0 ? bridge.s0 - s : s > bridge.s1 ? s - bridge.s1 : 0;
      wet = Math.max(wet, 1 - smoothstep(0.4 * B.stream, B.stream, Math.hypot(along, far)));
    }
    out.wet = wet;
    return out;
  }

  function biomeAt(x, z, out = {}) {
    track.locate(x, z, null, spot);
    return cover(x, z, spot.s, spot.d, out);
  }

  /* -------------------------------------------------------------------------
     sample: height, normal and what the tyre is on.
     ---------------------------------------------------------------------- */
  const R = GROUND.rough;
  const roughOf = Object.keys(SURFACE_ID).map((key) => R[key]);
  const land = {};

  /* The normal comes from four more heights 12 cm away. Their track
     coordinates are stepped from the centre point's along the trail's own
     frame, which costs no further search and keeps all five on the same
     stretch of trail. Near the border some of them fall outside the near
     field, where the grids have no nodes and the ground is the DEM. */
  const around = (x, z, s, d) => (inside(x, z) ? heightAt(x, z, s, d) : dem.at(x, z));
  function sample(x, z, hint, out = {}) {
    track.locate(x, z, hint, spot);
    const s = spot.s, d = spot.d;
    let trail = 0, rise, run;
    if (inside(x, z)) {
      track.frameAt(s, frame);
      // Inside a bend a step sideways of the trail spans more of it; bounded as in locate.
      const fan = 1 / Math.max(1 - frame.curvature * d, 0.1);
      const sx = EPS * frame.tx * fan, dx = EPS * frame.lx;
      const sz = EPS * frame.tz * fan, dz = EPS * frame.lz;
      rise = around(x + EPS, z, s + sx, d + dx) - around(x - EPS, z, s - sx, d - dx);
      run = around(x, z + EPS, s + sz, d + dz) - around(x, z - EPS, s - sz, d - dz);
      out.y = heightAt(x, z, s, d);
      trail = lastTrail[0];
    } else {
      rise = dem.at(x + EPS, z) - dem.at(x - EPS, z);
      run = dem.at(x, z + EPS) - dem.at(x, z - EPS);
      out.y = dem.at(x, z);
    }
    rise /= 2 * EPS;
    run /= 2 * EPS;
    const scale = 1 / Math.sqrt(rise * rise + 1 + run * run);
    out.nx = -rise * scale;
    out.ny = scale;
    out.nz = -run * scale;
    out.s = s;
    out.d = d;
    out.trail = trail;

    const g = s / step;
    let surface = track.surface[g <= 0 ? 0 : g >= last ? last : Math.floor(g)];
    let bumps = 0;
    // Beside a bridge deck is the stream bank, whatever the tread is made of.
    let beside = false;
    if (trail > 0) {
      const width = cubicAt(halfWidth, last, g);
      const features = featuresAt(g);
      for (let k = 0; k < features.length; k++) {
        const feature = features[k];
        if (s <= feature.s0 || s >= feature.s1) continue;
        if (feature.type === 'bridge') {
          if (Math.abs(d) <= Math.max(0.5 * feature.width, width)) surface = SURFACE_ID.wood;
          else beside = true;
        } else if (feature.type === 'berm') {
          if (shape(feature, s, d, width) > 0.02) surface = SURFACE_ID.berm;
        } else if (feature.type === 'rockGarden' || feature.type === 'roots') {
          const side = across(feature, d, width);
          if (side > 0.5 && feature.type === 'rockGarden') surface = SURFACE_ID.rock;
          bumps = Math.max(bumps, side * R[feature.type]);
        }
      }
    }
    let rough = Math.max(roughOf[surface], bumps);
    if (trail < 1 || beside) {
      cover(x, z, s, d, land);
      let off = SURFACE_ID.grass, most = land.meadow + land.village;
      if (land.forest > most) { off = SURFACE_ID.duff; most = land.forest; }
      if (land.scree + land.snow > most) { off = SURFACE_ID.scree; most = land.scree + land.snow; }
      if (land.rock > most) off = SURFACE_ID.rock;
      rough = beside ? roughOf[off] : roughOf[off] + (rough - roughOf[off]) * trail;
      if (trail < 0.5 || beside) surface = off;
    }
    out.surface = surface;
    out.rough = rough;
    return out;
  }

  return { height, sample, macro, biomeAt, near, dem, track };
}
