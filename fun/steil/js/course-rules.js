/* What a course has to satisfy before anyone rides it, with no bike in it.

   designSpeed is the speed a skilled rider would carry at each sample of the
   centre line: as fast as the corners allow, slow enough to brake for the
   next one, and no faster than gravity and the legs can bring the bike from
   a standstill at the start line. The pilot brakes to it, respawns are given
   it, and the checks below hold the course's features to it.

   The checks are what tests/course-check.mjs asserts before a pilot exists:
   braking zones, sight lines, jumps flown at 0.85, 1.0 and 1.15 of design
   speed, every jump rolled at 3 m/s, and the steep stretches. They return
   measurements; the limits are asserted by the test. */
import { BIKE } from './config.js';
import { SURFACES } from './surfaces.js';

const G = BIKE.gravity;
const MASS = BIKE.mass.frame + BIKE.mass.rider;
/* Lines across the tread a rider can hold through a corner, as shares of
   the half width: the outer 40% is where a wheel would drop off the edge. */
const LINES = [-0.6, -0.3, 0, 0.3, 0.6];
// Of the friction a tyre has, the share a rider uses for cornering at speed.
const CORNER_GRIP = 0.6;
/* Full braking: 85% of the deceleration that lifts the rear wheel (0.57 is
   the rear wheel's lever over the centre of mass height), or 80% of the
   tyres' grip, whichever is less. A braking zone uses at most 80% of what
   is left of that after gravity. */
const PITCH_LIMIT = 0.85 * 0.57;
const GRIP_LIMIT = 0.8;
const BRAKE_SHARE = 0.8;
/* What a strong rider holds out of the saddle for the few seconds a sprint
   lasts, until the cranks spin out at the gear's top speed. */
const PEDAL_POWER = 500;
const PEDAL_TOP = BIKE.drive.cadenceMax * BIKE.drive.ratio * BIKE.geom.wheelRadius;
const DRAG = 0.5 * BIKE.aero.rho * BIKE.aero.cda / MASS;
/* Sight lines: a standing rider's eyes, and the height of what must be
   seen ahead (a rider's knees, a rock in the line). */
const EYE = 1.4;
const TARGET = 0.5;
/* Trees are kept this far outside the tread (DESIGN §3.5), and out of the
   clearing on the inside of every tight bend (cornerClearing). Past that,
   forest ground is taken to block the view. */
const TREE_CLEAR = 1.2;
const FOREST = 0.3;
/* A trail builder clears the inside of a tight corner so that its exit can
   be seen from its entry: bends tighter than CLEARING, from 12 m before them
   (where they begin to tighten) to 12 m after. */
const CLEARING = 12;
const CLEARING_ALONG = 12;
// What can be built so that it hides the trail beyond: lips, decks, drops.
const BUILT = new Set(['tabletop', 'stepdown', 'drop', 'roller']);
const FLIGHT_DT = 1 / 480;

const brakeDecel = (grade, mu) => {
  const cos = 1 / Math.sqrt(1 + grade * grade);
  return Math.min(PITCH_LIMIT, GRIP_LIMIT * mu) * G * cos - G * grade * cos;
};

/* Fastest speed through each sample's bend: the best of the lines across
   the tread, each with its own radius, cross slope (camber or berm wall)
   and surface. Infinity on a straight. */
export function cornerLimit(track, ground) {
  const { count, step, curvature } = track;
  const limit = new Float32Array(count);
  const frame = {}, spot = {}, hint = { s: 0 };
  for (let i = 0; i < count; i++) {
    const k = curvature[i];
    if (Math.abs(k) < 1e-4) {
      limit[i] = Infinity;
      continue;
    }
    track.frameAt(i * step, frame);
    const inside = Math.sign(k);
    let best = 0;
    for (const share of LINES) {
      const d = share * frame.halfWidth;
      hint.s = i * step;
      ground.sample(frame.x + d * frame.lx, frame.z + d * frame.lz, hint, spot);
      // The ground's rise toward the outside of the bend, per metre across.
      const tan = inside * (spot.nx * frame.lx + spot.nz * frame.lz) / spot.ny;
      const mu = CORNER_GRIP * SURFACES[spot.surface].mu;
      const r = 1 / Math.abs(k) - inside * d;
      const over = 1 - mu * tan;
      const v = over <= 0 ? Infinity : Math.sqrt(Math.max(0, G * r * (tan + mu) / over));
      best = Math.max(best, v);
    }
    limit[i] = best;
  }
  return limit;
}

/* Net deceleration available at each sample with full brakes, after gravity. */
export function brakeLimit(track) {
  const { count, grade, surface } = track;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = brakeDecel(grade[i], SURFACES[surface[i]].mu);
  return out;
}

export function designSpeed(track, ground) {
  const { count, step, grade, surface } = track;
  const corner = cornerLimit(track, ground);
  const brake = brakeLimit(track);
  const v = new Float64Array(count);
  v[count - 1] = corner[count - 1];
  for (let i = count - 2; i >= 0; i--) {
    v[i] = Math.min(corner[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * step * BRAKE_SHARE * brake[i]));
  }
  // From rest on the start line; nothing rides the lead.
  const start = Math.round(track.startS / step);
  for (let i = 0; i <= start; i++) v[i] = 0;
  for (let i = start; i < count - 1; i++) {
    const g = 0.5 * (grade[i] + grade[i + 1]);
    const cos = 1 / Math.sqrt(1 + g * g);
    const pedal = v[i] < PEDAL_TOP ? PEDAL_POWER / (MASS * Math.max(v[i], 1)) : 0;
    const a = G * cos * (g - SURFACES[surface[i]].crr) - DRAG * v[i] * v[i] + pedal;
    v[i + 1] = Math.min(v[i + 1], Math.sqrt(Math.max(0, v[i] * v[i] + 2 * step * a)));
  }
  return Float32Array.from(v);
}

/* Stretches where the design speed falls, and the largest share of the
   available deceleration (brakeLimit) any step of them asks for. */
export function brakingZones(track, speed) {
  const { count, step, startS, finishS } = track;
  const brake = brakeLimit(track);
  const zones = [];
  let zone = null;
  for (let i = Math.round(startS / step); i < count - 1 && i * step < finishS; i++) {
    const asked = (speed[i] * speed[i] - speed[i + 1] * speed[i + 1]) / (2 * step);
    if (asked > 1e-6) {
      if (!zone) zones.push(zone = { s0: i * step, s1: 0, from: speed[i], to: 0, share: 0 });
      zone.s1 = (i + 1) * step;
      zone.to = speed[i + 1];
      zone.share = Math.max(zone.share, brake[i] > 0 ? asked / brake[i] : Infinity);
    } else {
      zone = null;
    }
  }
  return zones;
}

/* The clearing on the inside of tight bends, per sample: how far from the
   centre line trees are kept on the inside (signed: positive to the left),
   1.5 times the bend's tightest radius but at most CLEARING; 0 elsewhere.
   scatter.js keeps trees out of it, and sightLines sees through it. */
export function cornerClearing(track) {
  const { count, step, curvature } = track;
  const out = new Float32Array(count);
  const along = Math.round(CLEARING_ALONG / step);
  for (let i = 0; i < count; i++) {
    let k = 0;
    for (let j = Math.max(0, i - along); j <= Math.min(count - 1, i + along); j++) {
      if (Math.abs(curvature[j]) > Math.abs(k)) k = curvature[j];
    }
    if (Math.abs(k) > 1 / CLEARING) out[i] = Math.sign(k) * Math.min(CLEARING, 1.5 / Math.abs(k));
  }
  return out;
}

/* How far ahead a rider at design speed can see, every `every` metres of
   the timed course: { s, v, need (1.5 s of travel), seen }. `seen` is the
   furthest of the quarter points of `need` that is visible with all the
   nearer ones. A sight line is blocked by ground above it, unless what is
   in the way is a built feature (a lip or a deck hides its own landing,
   which the tape poles mark), or by forest outside the cleared verge. */
export function sightLines(track, ground, speed, every = 1) {
  const { step, startS, finishS, features } = track;
  const eye = {}, target = {}, spot = {}, under = {}, cover = {}, hint = { s: 0 };
  const built = features.filter((feature) => BUILT.has(feature.type));
  const clearing = cornerClearing(track);
  const blocked = (s0, s1) => {
    track.frameAt(s0, eye);
    track.frameAt(s1, target);
    hint.s = s0;
    const ey = ground.height(eye.x, eye.z, hint) + EYE;
    hint.s = s1;
    const ty = ground.height(target.x, target.z, hint) + TARGET;
    const run = Math.hypot(target.x - eye.x, target.z - eye.z);
    const n = Math.ceil(run / 0.5);
    hint.s = s0;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const x = eye.x + t * (target.x - eye.x), z = eye.z + t * (target.z - eye.z);
      track.locate(x, z, hint, spot);
      const { halfWidth, curvature } = track.frameAt(spot.s, under);
      if (ground.height(x, z, hint) > ey + t * (ty - ey)
        && !(spot.dist <= halfWidth && built.some((f) => spot.s > f.s0 && spot.s < f.s1))) return true;
      const clear = clearing[Math.max(0, Math.min(track.count - 1, Math.round(spot.s / step)))];
      const cleared = clear * spot.d > 0 && spot.dist < Math.abs(clear);
      if (spot.dist > halfWidth + TREE_CLEAR && !cleared && ground.biomeAt(x, z, cover).trees > FOREST) return true;
    }
    return false;
  };
  const out = [];
  for (let s = startS; s < finishS; s += every) {
    const v = speed[Math.round(s / step)];
    const need = 1.5 * v;
    let seen = 0;
    for (const share of [0.25, 0.5, 0.75, 1]) {
      if (need === 0 || blocked(s, s + share * need)) break;
      seen = share * need;
    }
    out.push({ s, v, need, seen });
  }
  return out;
}

/* A point rolling and flying over the centre-line profile at lateral
   offset d, frictionless, from s0 at speed v0 until s1: the path of a
   rider's centre of mass who neither pumps nor pops. It leaves the ground
   wherever the ground falls away faster than a free flight would. Returns
   the hardest landing (normal speed after an airborne spell), where it
   was, and the longest time in the air. */
function fly(track, ground, d, s0, s1, v0) {
  const frame = {}, hint = { s: s0 };
  const height = (s) => {
    track.frameAt(s, frame);
    return ground.height(frame.x + d * frame.lx, frame.z + d * frame.lz, hint);
  };
  const slope = (s) => (height(s + 0.02) - height(s - 0.02)) / 0.04;
  let s = s0, y = height(s0);
  const p0 = slope(s0);
  let vs = v0 / Math.sqrt(1 + p0 * p0), vy = vs * p0;
  let air = 0, longest = 0, vn = 0, touchdown = s0;
  while (s < s1 && vs > 0.1) {
    vy -= G * FLIGHT_DT;
    s += vs * FLIGHT_DT;
    y += vy * FLIGHT_DT;
    const h = height(s);
    if (y > h) {
      air += FLIGHT_DT;
      continue;
    }
    const p = slope(s), c = 1 / Math.sqrt(1 + p * p);
    const into = c * (p * vs - vy);
    // A step that only grazed the ground is rolling, not a landing.
    if (air > 2 * FLIGHT_DT && into > vn) {
      vn = into;
      touchdown = s;
    }
    longest = Math.max(longest, air);
    if (into > 0) {
      vs -= into * c * p;
      vy += into * c;
    }
    y = h;
    air = 0;
  }
  return { vn, touchdown, air: longest, stalled: vs <= 0.1 };
}

const across = (feature) => (feature.d0 === undefined ? 0 : 0.5 * (feature.d0 + feature.d1));
// Where a rider is on top of the feature and about to go off it.
function launchOf(feature) {
  if (feature.type === 'tabletop') return feature.s0 + feature.lipLen - 0.25;
  if (feature.type === 'roller') return 0.5 * (feature.s0 + feature.s1);
  return feature.edge - 0.3;
}

/* Every jump (tabletops, step-downs, drops and rollers) entered at each
   share of the design speed: { id, type, scale, v, vn, touchdown, air,
   clears (landed past a tabletop's deck), bend (tightest curvature within
   0.5 s before and 0.7 s after it) }. */
export function jumpLandings(track, ground, speed, scales = [0.85, 1, 1.15]) {
  const out = [];
  for (const feature of track.features) {
    if (!BUILT.has(feature.type)) continue;
    const v = speed[Math.round(feature.s0 / track.step)];
    let bend = 0;
    for (let s = feature.s0 - 0.5 * v; s <= feature.s1 + 0.7 * v; s += track.step) {
      bend = Math.max(bend, Math.abs(track.frameAt(s).curvature));
    }
    for (const scale of scales) {
      const flight = fly(track, ground, across(feature), feature.s0, feature.s1 + 12, scale * v);
      const deckEnd = feature.type === 'tabletop' ? feature.s0 + feature.lipLen + feature.top : feature.s0;
      out.push({ id: feature.id, type: feature.type, scale, v: scale * v, ...flight, clears: flight.touchdown >= deckEnd, bend });
    }
  }
  return out;
}

/* Every jump rolled off its top at `v`: { id, vn, air }. */
export function rollThrough(track, ground, v = 3) {
  return track.features.filter((feature) => BUILT.has(feature.type)).map((feature) => ({
    id: feature.id, ...fly(track, ground, across(feature), launchOf(feature), feature.s1 + 12, v),
  }));
}

/* Stretches of the timed course steeper than `sustained`: { s0, s1, max,
   tight (radius of the tightest bend from the chute's start to `after`
   metres past its end) }. */
export function chutes(track, sustained = 0.28, after = 35) {
  const { count, step, grade, curvature, startS, finishS } = track;
  const out = [];
  let chute = null;
  for (let i = Math.round(startS / step); i < count && i * step <= finishS; i++) {
    if (grade[i] > sustained) {
      if (!chute) out.push(chute = { s0: i * step, s1: i * step, max: 0, tight: Infinity });
      chute.s1 = i * step;
      chute.max = Math.max(chute.max, grade[i]);
    } else {
      chute = null;
    }
  }
  for (const c of out) {
    for (let i = Math.round(c.s0 / step); i < count && i * step <= c.s1 + after; i++) {
      c.tight = Math.min(c.tight, 1 / Math.abs(curvature[i]));
    }
  }
  return out;
}
