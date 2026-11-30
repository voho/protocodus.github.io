/* The centre line of the course, and where anything is relative to it.

   A course is authored as a list of segments (course.js). buildTrack turns
   them into a line sampled every half metre, and answers the two questions
   every other module asks: "what is the trail like at arc length s?"
   (frameAt) and "where along the trail, and how far to the side, is this
   point?" (locate).

   Conventions. Y is up, +X east, +Z south. Heading θ has the plan tangent
   t = (sin θ, 0, cos θ), so θ = 0 points south, and the left of travel is
   l = (cos θ, 0, −sin θ). Everything signed is positive to the left: offset
   d, curvature κ = dθ/ds, and a bank that rises toward +d. `s` is distance
   in plan, not along the slope, measured from the first sample; grade is
   positive downhill (dy/ds = −grade). Headings are not wrapped: they keep
   counting through a full turn, so they can be blended.

   What is built around the authored segments. The line starts `course.lead`
   metres before the start line (a straight at the first segment's grade and
   width, where the bike waits) and carries on 80 m past the finish line (a
   straight at the last segment's grade, to stop in). The start line
   is at s = startS and is the world origin in plan. Beyond the first and
   last sample the line continues as a straight ray, so s may be negative or
   greater than `length`.

   Features and props are authored with s measured from the start line and
   come out measured from the first sample (+startS), like everything else
   on the track. A feature's s0..s1 is the whole stretch over which it moves
   the ground; for the three whose length follows from their shape, s1 and
   the points in between are filled in here:

     tabletop  s0 → lip, an arc that leaves at lipAngle to the trail and
                    rises lipH over lipLen = lipH / tan(shear / 2), where
                    shear is that angle as a rise above the falling trail
                    (lipAngle itself on level ground)
               → top, lipH above the trail and parallel to it for `top`
               → landing, back down over landLen → s1
     stepdown  s0 → the approach is built up to `drop` above the trail over
                    4 + 4·drop metres → `edge`
               → the landing ramp falls back over landLen → s1
     drop      as stepdown, but from `edge` the ground falls straight back
               to the trail over a face of 3·drop → s1

   Sections run from the start line to the finish line. checkpoints[i] is
   where sections[i] begins and names it in `section`; the last checkpoint
   is the finish line, where no section begins, and has section −1. */
import { SURFACE_ID } from './surfaces.js';

const STEP = 0.5;
/* The plan is integrated ten times finer than it is stored, which keeps the
   far end of a two kilometre course within nanometres of the exact curve. */
const FINE = 10;
/* How far into a segment its curvature, grade, width and bank finish easing
   from the previous segment's. Long enough that a rider at 15 m/s gets most
   of a second to roll into a corner. */
const EASE = 12;
const RUNOUT = 80;
const REACH_MAX = 12;
/* Reach is this share of the distance at which a point stops belonging to
   its stretch of trail. At the full distance the nearest point is about to
   jump elsewhere and its position is infinitely sensitive; at 0.8 the
   sensitivity is five to one at worst. */
const REACH_SHARE = 0.8;
/* A drop's approach deck: long enough that it lies roughly level on a
   15% trail instead of kicking the rider upward. */
const approachLen = (drop) => 4 + 4 * drop;
/* The run of a drop's face. Over 0.25 m a 0.5 m drop left a hollow 3 cm
   across at its foot, and a rider rolling in at 3 m/s or less fell there;
   three times the drop keeps the face near 25° to the trail and the hollow
   wider than a wheel. */
const dropFace = (drop) => 3 * drop;
/* A hint further than this from the answer (a respawn, a teleport) is not
   walked from; the whole line is searched instead. */
const WALK = 40 / STEP;
const LEAF = 8;

const mix = (a, b, w) => a + (b - a) * w;

export function buildTrack(course) {
  const authored = course.segments;
  const startS = course.lead;
  const finishS = startS + authored.reduce((sum, segment) => sum + segment.len, 0);
  const spans = [
    { ...authored[0], len: course.lead, k: 0 },
    ...authored,
    { ...authored[authored.length - 1], len: RUNOUT, k: 0 },
  ];
  const begin = [0];
  for (const span of spans) begin.push(begin[begin.length - 1] + span.len);

  const count = Math.floor((finishS + RUNOUT) / STEP) + 1;
  const last = count - 1;
  const length = last * STEP;

  const x = new Float64Array(count), y = new Float64Array(count), z = new Float64Array(count);
  const heading = new Float64Array(count), curvature = new Float64Array(count);
  const grade = new Float64Array(count);
  // Unit tangent per sample, so no query needs a sine.
  const tX = new Float64Array(count), tZ = new Float64Array(count);
  const halfWidth = new Float32Array(count), bank = new Float32Array(count);
  const reachL = new Float32Array(count), reachR = new Float32Array(count);
  const surface = new Uint8Array(count);

  /* -------------------------------------------------------------------------
     The authored profile at distance u from the first sample. Each segment
     names the values it ends on and eases to them from its predecessor's
     with a raised cosine, which starts and ends flat: curvature and grade
     have no kinks, so heading is twice differentiable and so is height.
     Called with increasing u only.
     ---------------------------------------------------------------------- */
  let cursor = 0;
  function profile(u, out) {
    while (cursor < spans.length - 1 && u >= begin[cursor + 1]) cursor++;
    const span = spans[cursor];
    const from = spans[Math.max(0, cursor - 1)];
    const ramp = Math.min(span.len, EASE);
    const into = u - begin[cursor];
    const w = into < ramp ? 0.5 - 0.5 * Math.cos(Math.PI * into / ramp) : 1;
    out.k = mix(from.k, span.k, w);
    out.grade = mix(from.grade, span.grade, w);
    out.halfWidth = mix(from.halfWidth, span.halfWidth, w);
    out.bank = mix(from.bank, span.bank, w);
    return out;
  }

  // Simpson's rule over each fine step, with the heading at the middle of
  // the step taken from the quadratic through the three curvature values.
  const h = STEP / FINE;
  let a = profile(0, {}), mid = {}, b = {};
  let theta = course.start.heading, px = 0, py = 0, pz = 0;
  for (let i = 0; i < count; i++) {
    x[i] = px; y[i] = py; z[i] = pz;
    heading[i] = theta; curvature[i] = a.k; grade[i] = a.grade;
    tX[i] = Math.sin(theta); tZ[i] = Math.cos(theta);
    halfWidth[i] = a.halfWidth; bank[i] = a.bank;
    surface[i] = SURFACE_ID[spans[cursor].surface];
    for (let n = 0; n < FINE && i < last; n++) {
      // Distances are formed from whole step counts so that a segment which
      // begins on a sample is entered at that sample, not one step late.
      const k = i * FINE + n;
      profile((k + 0.5) * STEP / FINE, mid);
      profile((k + 1) * STEP / FINE, b);
      const thetaMid = theta + h * (5 * a.k + 8 * mid.k - b.k) / 24;
      const thetaEnd = theta + h * (a.k + 4 * mid.k + b.k) / 6;
      px += h * (Math.sin(theta) + 4 * Math.sin(thetaMid) + Math.sin(thetaEnd)) / 6;
      pz += h * (Math.cos(theta) + 4 * Math.cos(thetaMid) + Math.cos(thetaEnd)) / 6;
      py -= h * (a.grade + 4 * mid.grade + b.grade) / 6;
      theta = thetaEnd;
      [a, b] = [b, a];
    }
  }

  const sections = [];
  let segmentStart = startS;
  for (const segment of authored) {
    if (segment.section) {
      if (sections.length) sections[sections.length - 1].s1 = segmentStart;
      sections.push({ ...segment.section, s0: segmentStart, s1: finishS });
    }
    segmentStart += segment.len;
  }
  const sectionEnd = Float64Array.from(sections, (section) => section.s1);

  /* -------------------------------------------------------------------------
     frameAt. Between samples the line is a cubic through both samples'
     positions and tangents, so it has no corners at the samples. Height and
     heading are interpolated the same way from grade and curvature, and the
     grade and curvature returned are the derivatives of those cubics: what
     frameAt reports is exactly the slope and bend of the curve it describes.
     The tangent is the derivative of the position cubic for the same reason;
     it agrees with `heading` to a few hundred-thousandths of a radian.
     ---------------------------------------------------------------------- */
  function frameAt(s, out = {}) {
    out.s = s;
    if (s <= 0 || s >= length) {
      const e = s <= 0 ? 0 : last;
      const beyond = s - e * STEP;
      out.x = x[e] + beyond * tX[e];
      out.y = y[e] - beyond * grade[e];
      out.z = z[e] + beyond * tZ[e];
      out.heading = heading[e];
      out.tx = tX[e]; out.tz = tZ[e];
      out.lx = tZ[e]; out.lz = -tX[e];
      out.curvature = curvature[e];
      out.grade = grade[e];
      out.halfWidth = halfWidth[e];
      out.bank = bank[e];
      out.surface = surface[e];
      out.reachL = reachL[e];
      out.reachR = reachR[e];
    } else {
      const i = Math.floor(s / STEP), j = i + 1;
      const u = s / STEP - i;
      const u2 = u * u, u3 = u2 * u;
      // Cubic Hermite weights and their derivatives. The first sample's
      // value weight is 1 − toNext, folded into the expressions below.
      const toNext = 3 * u2 - 2 * u3, slope0 = u3 - 2 * u2 + u, slope1 = u3 - u2;
      const dToNext = (6 * u - 6 * u2) / STEP, dSlope0 = 3 * u2 - 4 * u + 1, dSlope1 = 3 * u2 - 2 * u;
      const dx = dToNext * (x[j] - x[i]) + dSlope0 * tX[i] + dSlope1 * tX[j];
      const dz = dToNext * (z[j] - z[i]) + dSlope0 * tZ[i] + dSlope1 * tZ[j];
      const unit = 1 / Math.sqrt(dx * dx + dz * dz);
      out.x = x[i] + toNext * (x[j] - x[i]) + STEP * (slope0 * tX[i] + slope1 * tX[j]);
      out.y = y[i] + toNext * (y[j] - y[i]) - STEP * (slope0 * grade[i] + slope1 * grade[j]);
      out.z = z[i] + toNext * (z[j] - z[i]) + STEP * (slope0 * tZ[i] + slope1 * tZ[j]);
      out.heading = heading[i] + toNext * (heading[j] - heading[i])
        + STEP * (slope0 * curvature[i] + slope1 * curvature[j]);
      out.tx = dx * unit; out.tz = dz * unit;
      out.lx = dz * unit; out.lz = -dx * unit;
      out.curvature = dToNext * (heading[j] - heading[i]) + dSlope0 * curvature[i] + dSlope1 * curvature[j];
      out.grade = dSlope0 * grade[i] + dSlope1 * grade[j] - dToNext * (y[j] - y[i]);
      out.halfWidth = mix(halfWidth[i], halfWidth[j], u);
      out.bank = mix(bank[i], bank[j], u);
      out.surface = surface[i];
      out.reachL = mix(reachL[i], reachL[j], u);
      out.reachR = mix(reachR[i], reachR[j], u);
    }
    let section = 0;
    while (section < sectionEnd.length - 1 && s >= sectionEnd[section]) section++;
    out.section = section;
    return out;
  }

  // Put the start line on the world origin, at the authored altitude.
  const origin = frameAt(startS);
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < count; i++) {
    x[i] -= origin.x;
    y[i] += course.start.y - origin.y;
    z[i] -= origin.z;
    bounds.minX = Math.min(bounds.minX, x[i]);
    bounds.maxX = Math.max(bounds.maxX, x[i]);
    bounds.minZ = Math.min(bounds.minZ, z[i]);
    bounds.maxZ = Math.max(bounds.maxZ, z[i]);
  }

  /* -------------------------------------------------------------------------
     Reach. Stand on the line at a sample and walk sideways: for a while the
     sample you left is still the nearest point of the line, and then some
     other point is nearer (the far side of the corner you are inside, or
     another leg of the course). That distance is where the largest circle
     touching the line at the sample, and enclosing none of it, has its
     centre; for any other point w away, with `side` of that to the left, the
     circle through both has radius |w|² / (2·side). The smallest over the
     whole line is the answer, and for the neighbouring samples of a bend it
     is the radius of the bend. The rays past both ends are line as well.
     ---------------------------------------------------------------------- */
  const farthest = REACH_MAX / REACH_SHARE;
  // Nothing further from a sample than this can touch a circle that small.
  const span = 2 * farthest;
  let left = 0, right = 0;
  /* Shrinks the two circles at sample i until neither encloses the point at
     offset (wx, wz) from it, and says how many samples on the line may be
     skipped: they are half a metre apart, so it cannot come back within
     `span` any sooner. */
  function exclude(i, wx, wz) {
    const w2 = wx * wx + wz * wz;
    if (w2 > span * span) return Math.max(1, Math.floor((Math.sqrt(w2) - span) / STEP));
    const side = wx * tZ[i] - wz * tX[i];
    if (side > 0) left = Math.min(left, w2 / (2 * side));
    else if (side < 0) right = Math.min(right, w2 / (-2 * side));
    return 1;
  }
  for (let i = 0; i < count; i++) {
    left = curvature[i] > 0 ? Math.min(farthest, 1 / curvature[i]) : farthest;
    right = curvature[i] < 0 ? Math.min(farthest, -1 / curvature[i]) : farthest;
    for (let j = 0; j < count;) j += exclude(i, x[j] - x[i], z[j] - z[i]);
    for (const e of [0, last]) {
      const ux = e ? tX[e] : -tX[e], uz = e ? tZ[e] : -tZ[e];
      for (let j = 1; ;) {
        const wx = x[e] + j * STEP * ux - x[i], wz = z[e] + j * STEP * uz - z[i];
        const skip = exclude(i, wx, wz);
        // Out of range and heading away: the rest of the ray is further still.
        if (skip > 1 && wx * ux + wz * uz > 0) break;
        j += skip;
      }
    }
    reachL[i] = REACH_SHARE * left;
    reachR[i] = REACH_SHARE * right;
  }

  /* -------------------------------------------------------------------------
     The nearest sample to a point, anywhere. The samples are in order along
     the line, so the index is a binary tree over runs of consecutive
     samples. Each node keeps the chord from its first sample to its last and
     how far its samples stray from that chord; no sample of the run can be
     nearer to a point than the chord is, less that stray.

     A box around each run would be the obvious bound, but a straight run has
     no stray at all, so here the bound is exact for it: from 300 m away, where
     a hundred metres of trail are within a metre of being equally near, the
     search still descends one path instead of opening every box that pokes
     past the best distance. Ties go to the lower index, so the answer never
     depends on the order of the search.
     ---------------------------------------------------------------------- */
  // Leaves hold between LEAF / 2 and LEAF samples, and a binary tree has
  // fewer inner nodes than leaves.
  const capacity = Math.ceil(4 * count / LEAF);
  const runFrom = new Int32Array(capacity), runTo = new Int32Array(capacity);
  // A node's first child is the next node; this is its second, or 0 on a leaf.
  const secondChild = new Int32Array(capacity);
  // Per node: chord start x, z; chord vector x, z; 1 / |chord|²; stray.
  const chords = new Float64Array(capacity * 6);
  let nodes = 0;

  function chordDistance2(n, px, pz) {
    const c = n * 6;
    const wx = px - chords[c], wz = pz - chords[c + 1];
    const ex = chords[c + 2], ez = chords[c + 3];
    const t = Math.max(0, Math.min(1, (wx * ex + wz * ez) * chords[c + 4]));
    const rx = wx - t * ex, rz = wz - t * ez;
    return rx * rx + rz * rz;
  }

  function grow(from, to) {
    const n = nodes++;
    const ex = x[to] - x[from], ez = z[to] - z[from];
    runFrom[n] = from;
    runTo[n] = to;
    chords.set([x[from], z[from], ex, ez, to > from ? 1 / (ex * ex + ez * ez) : 0], n * 6);
    let stray = 0;
    for (let i = from; i <= to; i++) stray = Math.max(stray, chordDistance2(n, x[i], z[i]));
    // Padded by more than rounding can cost, so a run is never ruled out by
    // the last bit of a sum: that could hide one of two equally near samples.
    chords[n * 6 + 5] = Math.sqrt(stray) * (1 + 1e-9) + 1e-9;
    if (to - from >= LEAF) {
      const mid = (from + to) >> 1;
      grow(from, mid);
      secondChild[n] = nodes;
      grow(mid + 1, to);
    }
  }
  grow(0, last);

  function distance2(i, px, pz) {
    const ex = px - x[i], ez = pz - z[i];
    return ex * ex + ez * ez;
  }

  const stackNode = new Int32Array(64), stackNear = new Float64Array(64);
  /* `seed` is a sample already known to be close, or −1. It only prunes. */
  function nearest(px, pz, seed) {
    let best = Infinity, bestRoot = Infinity, bestI = seed;
    if (seed >= 0) {
      best = distance2(seed, px, pz);
      bestRoot = Math.sqrt(best);
    }
    let depth = 1;
    stackNode[0] = 0;
    stackNear[0] = 0;
    while (depth > 0) {
      const n = stackNode[--depth];
      const within = bestRoot + chords[n * 6 + 5];
      if (stackNear[depth] > within * within) continue;
      const second = secondChild[n];
      if (second === 0) {
        for (let i = runFrom[n]; i <= runTo[n]; i++) {
          const d2 = distance2(i, px, pz);
          if (d2 < best || (d2 === best && i < bestI)) {
            best = d2;
            bestRoot = Math.sqrt(d2);
            bestI = i;
          }
        }
        continue;
      }
      // The nearer child goes on top of the stack, so it is searched first
      // and the other is usually ruled out when its turn comes.
      const first = n + 1;
      const nearFirst = chordDistance2(first, px, pz), nearSecond = chordDistance2(second, px, pz);
      const firstOnTop = nearFirst <= nearSecond;
      stackNode[depth] = firstOnTop ? second : first;
      stackNear[depth++] = firstOnTop ? nearSecond : nearFirst;
      stackNode[depth] = firstOnTop ? first : second;
      stackNear[depth++] = firstOnTop ? nearFirst : nearSecond;
    }
    // A point beside one of the rays can be nearer to it than to any sample.
    // The end sample then stands for its ray, which is how refine reads it.
    let ex = px - x[0], ez = pz - z[0];
    if (ex * tX[0] + ez * tZ[0] < 0) {
      const d = ex * tZ[0] - ez * tX[0];
      if (d * d < best) {
        best = d * d;
        bestI = 0;
      }
    }
    ex = px - x[last];
    ez = pz - z[last];
    if (ex * tX[last] + ez * tZ[last] > 0) {
      const d = ex * tZ[last] - ez * tX[last];
      if (d * d < best) bestI = last;
    }
    return bestI;
  }

  /* -------------------------------------------------------------------------
     From the nearest sample to the nearest point of the curve. A point d to
     the side of a line that bends at κ, and `along` ahead of the foot of its
     perpendicular, is along / (1 − κ·d) of arc ahead: the trail fans in
     toward a point on the inside of a bend, so a short distance beside it
     spans a long stretch of trail. Two such steps from the nearest sample
     leave an error far below a millimetre.

     The result depends only on the starting sample, which is how a hinted
     and an unhinted locate return the same bits.
     ---------------------------------------------------------------------- */
  /* How far the point lies ahead of the curve's point at s; its offset to
     the left and the curvature there go to foot[0] and foot[1]. (A typed
     array because a number written to a plain captured variable is boxed
     on the heap every time.) */
  const foot = new Float64Array(2);
  function ahead(s, px, pz) {
    const i = Math.min(Math.floor(s / STEP), last - 1), j = i + 1;
    const u = s / STEP - i;
    const u2 = u * u, u3 = u2 * u;
    const toNext = 3 * u2 - 2 * u3, slope0 = u3 - 2 * u2 + u, slope1 = u3 - u2;
    const dToNext = (6 * u - 6 * u2) / STEP, dSlope0 = 3 * u2 - 4 * u + 1, dSlope1 = 3 * u2 - 2 * u;
    const dx = dToNext * (x[j] - x[i]) + dSlope0 * tX[i] + dSlope1 * tX[j];
    const dz = dToNext * (z[j] - z[i]) + dSlope0 * tZ[i] + dSlope1 * tZ[j];
    const unit = 1 / Math.sqrt(dx * dx + dz * dz);
    const ex = px - (x[i] + toNext * (x[j] - x[i]) + STEP * (slope0 * tX[i] + slope1 * tX[j]));
    const ez = pz - (z[i] + toNext * (z[j] - z[i]) + STEP * (slope0 * tZ[i] + slope1 * tZ[j]));
    foot[0] = (ex * dz - ez * dx) * unit;
    foot[1] = dToNext * (heading[j] - heading[i]) + dSlope0 * curvature[i] + dSlope1 * curvature[j];
    return (ex * dx + ez * dz) * unit;
  }

  /* Past the centre of a bend the divisor reaches zero and then changes
     sign; such a point has no single nearest stretch of trail, so the step
     is only kept bounded there. No point within reach comes near either
     limit. */
  function advance(s, along, d, k) {
    const step = along / Math.max(1 - k * d, 0.1);
    return Math.max(0, Math.min(length, s + Math.max(-STEP, Math.min(STEP, step))));
  }

  function refine(i, px, pz, out) {
    const ex = px - x[i], ez = pz - z[i];
    const along = ex * tX[i] + ez * tZ[i];
    const d = ex * tZ[i] - ez * tX[i];
    if ((i === 0 && along < 0) || (i === last && along > 0)) {
      // Off either end the line is a straight ray, and this is exact.
      out.s = i * STEP + along;
      out.d = d;
    } else {
      let s = advance(i * STEP, along, d, curvature[i]);
      s = advance(s, ahead(s, px, pz), foot[0], foot[1]);
      ahead(s, px, pz);
      out.s = s;
      out.d = foot[0];
    }
    out.dist = Math.abs(out.d);
    return out;
  }

  /* -------------------------------------------------------------------------
     locate. With a hint the search walks downhill in distance from the
     hinted sample, which for a wheel that moved a few centimetres since its
     last query is two or three samples. The sample it stops on is only a
     local minimum, so the result is kept only when the point is within
     reach there: reach is defined as the offset inside which the trail
     underfoot is the nearest trail there is, so no other stretch can hold a
     nearer sample. Otherwise the whole line is searched, exactly as it is
     without a hint. Either way the same sample is refined, so a hint changes
     the cost of a query and never its result.

     Reach is measured at the samples and says nothing about a point that
     is out along a ray, so those are always searched in full.
     ---------------------------------------------------------------------- */
  function locate(px, pz, hint, out = {}) {
    let i = -1;
    if (hint) {
      i = Math.max(0, Math.min(last, Math.round(hint.s / STEP)));
      let best = distance2(i, px, pz);
      const toward = i > 0 && distance2(i - 1, px, pz) <= best ? -1 : 1;
      let walked = 0;
      for (; walked < WALK; walked++) {
        const next = i + toward;
        if (next < 0 || next > last) break;
        const d2 = distance2(next, px, pz);
        // Equal distances settle on the lower index, as the full search does.
        if (toward < 0 ? d2 > best : d2 >= best) break;
        best = d2;
        i = next;
      }
      // Nothing further than this from its nearest sample is within reach.
      if (walked < WALK && best < (REACH_MAX + STEP) * (REACH_MAX + STEP)) {
        refine(i, px, pz, out);
        const s = out.s;
        if (s >= 0 && s <= length) {
          const below = Math.min(Math.floor(s / STEP), last - 1);
          const reach = out.d > 0 ? reachL : reachR;
          if (out.dist <= Math.min(reach[below], reach[below + 1])) {
            hint.s = s;
            return out;
          }
        }
      }
    }
    refine(nearest(px, pz, i), px, pz, out);
    if (hint) hint.s = out.s;
    return out;
  }

  /* ------------------------------------------------------------------------- */
  const frame = {};
  const features = course.features.map((source) => {
    const feature = { id: '', ...source, s0: source.s0 + startS };
    if (feature.type === 'tabletop') {
      /* The lip is height added to a trail that falls at `grade`, so it
         stands at less to the trail than the slope of that height says.
         Measured at the end of the lip, where the bike leaves. */
      const fall = Math.atan(frameAt(feature.s0 + feature.lipH / Math.tan(feature.lipAngle / 2), frame).grade);
      const shear = Math.atan(Math.tan(feature.lipAngle - fall) + Math.tan(fall));
      feature.lipLen = feature.lipH / Math.tan(shear / 2);
      feature.s1 = feature.s0 + feature.lipLen + feature.top + feature.landLen;
    } else if (feature.type === 'stepdown') {
      feature.edge = feature.s0 + approachLen(feature.drop);
      feature.s1 = feature.edge + feature.landLen;
    } else if (feature.type === 'drop') {
      feature.edge = feature.s0 + approachLen(feature.drop);
      feature.s1 = feature.edge + dropFace(feature.drop);
    } else {
      feature.s1 = source.s1 + startS;
    }
    return feature;
  }).sort((p, q) => p.s0 - q.s0);
  features.forEach((feature, i) => { feature.id = `${feature.type}-${i}`; });

  const props = course.props.map(({ kind, s, d, yaw }) => {
    frameAt(s + startS, frame);
    return {
      kind, s: frame.s, d, yaw,
      x: frame.x + d * frame.lx,
      // The height of the centre line beside it; the ground under a prop is
      // for ground.js to say.
      y: frame.y,
      z: frame.z + d * frame.lz,
      heading: frame.heading + yaw,
    };
  });

  const checkpoint = (s, section) => {
    frameAt(s, frame);
    return { s, x: frame.x, y: frame.y, z: frame.z, heading: frame.heading, section };
  };
  const checkpoints = [
    ...sections.map((section, i) => checkpoint(section.s0, i)),
    checkpoint(finishS, -1),
  ];

  return {
    id: course.id, name: course.name,
    length, step: STEP, count,
    startS, finishS,
    x, y, z, heading, curvature, grade,
    halfWidth, bank, reachL, reachR,
    surface,
    sections, features, props, checkpoints,
    frameAt, locate,
    bounds,
  };
}
