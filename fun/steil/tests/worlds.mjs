/* Analytic grounds for the physics tests: each is a formula for the height,
   so what the bike should do on it can be worked out on paper.

   They have the interface of the real ground (js/ground.js): `height` and
   `sample`, with the normal taken by central differences over the same
   0.12 m, so a wheel meets an edge here exactly as it will on the course.
   `calls` counts height-equivalent evaluations (a sample is five) for the
   bike's per-step budget.

   All of them are ridden heading south: s = z, d = x, and left is +x. */
import { SURFACE_ID } from '../js/surfaces.js';

const EPS = 0.12;

/* `surface` and `rough` are numbers or functions of (x, z); `locate` writes
   the track coordinates s and d of a point into `out`. */
export function createWorld(heightAt, { surface = SURFACE_ID.hardpack, rough = 0, locate = null } = {}) {
  const world = {
    calls: 0,
    heightAt,
    height(x, z) {
      world.calls++;
      return heightAt(x, z);
    },
    sample(x, z, hint, out) {
      world.calls += 5;
      const dx = (heightAt(x + EPS, z) - heightAt(x - EPS, z)) / (2 * EPS);
      const dz = (heightAt(x, z + EPS) - heightAt(x, z - EPS)) / (2 * EPS);
      const scale = 1 / Math.hypot(dx, 1, dz);
      out.y = heightAt(x, z);
      out.nx = -dx * scale;
      out.ny = scale;
      out.nz = -dz * scale;
      out.surface = typeof surface === 'function' ? surface(x, z) : surface;
      out.rough = typeof rough === 'function' ? rough(x, z) : rough;
      out.trail = 1;
      if (locate) {
        locate(x, z, out);
      } else {
        out.s = z;
        out.d = x;
      }
      if (hint) hint.s = out.s;
      return out;
    },
  };
  return world;
}

export function flat({ surface } = {}) {
  return createWorld(() => 0, { surface });
}

/* A plane falling toward +z by `grade` (0.15 = 15%) and rising to the left by
   `camber` radians. */
export function incline({ grade = 0, camber = 0, surface } = {}) {
  const cross = Math.tan(camber);
  return createWorld((x, z) => -grade * z + cross * x, { surface });
}

/* A height profile along z built from pieces that join smoothly, starting
   level at height 0 at z = 0 and running level after the last piece:
     { line: length }                 straight on at the current slope
     { arc: radius, to: angle }       circular arc until the slope angle is `to` (rad, + uphill)
     { drop: height, run: length }    a ledge: down by `height` over `run`, level either side */
export function profile(pieces) {
  const built = [];
  let z = 0, y = 0, angle = 0;
  for (const piece of pieces) {
    if (piece.line !== undefined) {
      built.push({ z0: z, z1: z + piece.line, y0: y, slope: Math.tan(angle) });
      y += piece.line * Math.tan(angle);
      z += piece.line;
    } else if (piece.arc !== undefined) {
      const sign = piece.to > angle ? 1 : -1;
      const zc = z - sign * piece.arc * Math.sin(angle);
      const yc = y + sign * piece.arc * Math.cos(angle);
      const z1 = zc + sign * piece.arc * Math.sin(piece.to);
      built.push({ z0: z, z1, zc, yc, radius: sign * piece.arc });
      y = yc - sign * piece.arc * Math.cos(piece.to);
      z = z1;
      angle = piece.to;
    } else {
      built.push({ z0: z, z1: z + piece.run, y0: y, drop: piece.drop });
      y -= piece.drop;
      z += piece.run;
    }
  }
  const endZ = z, endY = y;
  const at = (zq) => {
    if (zq <= 0) return 0;
    if (zq >= endZ) return endY;
    for (const p of built) {
      if (zq > p.z1) continue;
      if (p.radius !== undefined) {
        const sine = (zq - p.zc) / p.radius;
        return p.yc - p.radius * Math.sqrt(1 - sine * sine);
      }
      const u = zq - p.z0;
      if (p.drop !== undefined) {
        const t = u / (p.z1 - p.z0);
        return p.y0 - p.drop * t * t * (3 - 2 * t);
      }
      return p.y0 + u * p.slope;
    }
    return endY;
  };
  at.end = endZ;
  at.endY = endY;
  return at;
}

/* A profile along z, laid on a plane of the given grade. */
export function strip(profileAt, { grade = 0, surface, rough } = {}) {
  return createWorld((x, z) => profileAt(z) - grade * z, { surface, rough });
}

/* Rollers: `count` sine humps of `height` crest-to-trough, starting at
   z = `start`. */
export function rollers({ height = 0.5, wavelength = 5, count = 5, start = 10, grade = 0, surface } = {}) {
  const end = start + count * wavelength;
  return createWorld((x, z) => (z > start && z < end
    ? 0.5 * height * (1 - Math.cos(2 * Math.PI * (z - start) / wavelength))
    : 0) - grade * z, { surface });
}

/* A tabletop: a circular-arc lip rising to `lipAngle` and `lipH`, a level
   deck `top` long, and a straight landing at `landAngle` back to the ground.
   The lip's edge and the knuckle are rounded, as authored edges are. */
export function tabletop({ start = 20, lipH = 1.0, lipAngle = 0.35, top = 4, landAngle = lipAngle, grade = 0, surface } = {}) {
  const radius = lipH / (1 - Math.cos(lipAngle));
  const deck = lipH + 0.3 * (1 - Math.cos(lipAngle));
  const knuckle = 1.5, runOut = 8;
  // Straight part of the landing: what is left of the descent after the two arcs.
  const arcs = (knuckle + runOut) * (1 - Math.cos(landAngle));
  const slope = Math.max(0, (deck - arcs) / Math.sin(landAngle));
  const at = profile([
    { line: start },
    { arc: radius, to: lipAngle },
    { arc: 0.3, to: 0 },
    { line: top },
    { arc: knuckle, to: -landAngle },
    { line: slope },
    { arc: runOut, to: 0 },
  ]);
  const world = strip(at, { grade, surface });
  world.lipRadius = radius;
  world.lipEnd = start + radius * Math.sin(lipAngle);
  world.deckEnd = world.lipEnd + 0.3 * Math.sin(lipAngle) + top;
  // The straight part of the landing, between the knuckle and the run-out.
  world.landStart = world.deckEnd + knuckle * Math.sin(landAngle);
  world.landEnd = world.landStart + slope * Math.cos(landAngle);
  world.end = at.end;
  return world;
}

/* A kicker: a circular transition into a straight ramp at `angle`, ending in
   a ledge back down to the ground. The straight part is long enough for both
   wheels, so the bike leaves it without turning. `landing` adds a straight
   down-ramp to come down on: its top is `height` above the ground and `gap`
   past the edge, and it falls at `angle`. */
export function kicker({ start = 20, angle = 0.35, radius = 8, ramp = 2.5, landing = null, surface } = {}) {
  const height = radius * (1 - Math.cos(angle)) + ramp * Math.sin(angle);
  const at = profile([
    { line: start },
    { arc: radius, to: angle },
    { line: ramp * Math.cos(angle) },
  ]);
  const edge = at.end;
  // Past the edge the ground is level again, at the height the ramp started from.
  const world = createWorld((x, z) => {
    if (z < edge) return at(z);
    const ledge = height * Math.max(0, 1 - (z - edge) / 0.2);
    if (!landing || z < edge + landing.gap) return ledge;
    return Math.max(ledge, landing.height - (z - edge - landing.gap) * Math.tan(landing.angle), 0);
  }, { surface });
  world.edge = edge;
  world.height0 = height;
  return world;
}

/* A drop: level ground, a ledge of `height`, level ground. */
export function drop({ start = 20, height = 1, run = 0.2, surface } = {}) {
  const world = strip(profile([{ line: start }, { drop: height, run }, { line: 1 }]), { surface });
  world.edge = start;
  return world;
}

/* A rock garden between `start` and `end`: two crossed sine waves of
   `amp` in total, never shorter than a metre, fading in and out over a
   metre. The rise over any 0.1 m stays under the tread limit of 0.035 m. */
export function rockGarden({ start = 15, end = 55, amp = 0.07, grade = 0, surface = SURFACE_ID.rock } = {}) {
  const a = amp * 4 / 7, b = amp * 3 / 7;
  return createWorld((x, z) => {
    const fade = Math.min(1, Math.max(0, z - start), Math.max(0, end - z));
    return fade * (a * Math.sin(2 * Math.PI * z / 1.6 + 0.7 * x) + b * Math.sin(2 * Math.PI * z / 1.0 - 1.3 * x + 1))
      - grade * z;
  }, { surface, rough: (x, z) => (z > start && z < end ? 0.6 : 0) });
}

/* A left-hand berm of `radius` at its riding line, entered from a straight
   along +z through the origin. As on the course, the corner tightens over
   the first `lead` metres (curvature easing in as a raised cosine) and the
   berm wall grows with it. The cross-section is a bowl: level on the
   inside, steepening linearly to `bank` at the riding line and on up to the
   lip, so a rider running wide finds more bank and one cutting in finds
   less. The riding line itself stays at the height of the entry. The corner
   runs on for a full turn.

   s is distance along the riding line, d the distance inside it. */
export function berm({ radius = 8, bank = 0.7, inner = 2.5, outer = 1.5, lead = 6, surface = SURFACE_ID.berm } = {}) {
  const steep = Math.tan(bank);
  const bowl = (out) => {
    const u = Math.min(Math.max(out + inner, 0), inner + outer);
    return 0.5 * steep * u * u / inner + Math.max(0, out - outer) * steep * (inner + outer) / inner;
  };
  // The riding line as a polyline: 40 m of straight, then the corner.
  const STEP = 0.05, BEFORE = 40;
  const n = Math.ceil((BEFORE + lead + 2 * Math.PI * radius) / STEP) + 1;
  const X = new Float64Array(n), Z = new Float64Array(n), H = new Float64Array(n), K = new Float64Array(n);
  let x = 0, z = -BEFORE, heading = 0;
  const share = (s) => (s <= 0 ? 0 : s >= lead ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * s / lead));
  for (let i = 0; i < n; i++) {
    const s = i * STEP - BEFORE;
    X[i] = x; Z[i] = z; H[i] = heading; K[i] = share(s);
    // Midpoint rule on the heading, so the line closes on itself to well under a millimetre.
    const turn = (share(s) + share(s + STEP)) / 2 * STEP / radius;
    x += Math.sin(heading + turn / 2) * STEP;
    z += Math.cos(heading + turn / 2) * STEP;
    heading += turn;
  }
  let last = 0;
  const coords = (px, pz, out) => {
    const nearest = (from, to) => {
      let best = from, dist = Infinity;
      for (let i = from; i <= to; i++) {
        const q = (px - X[i]) ** 2 + (pz - Z[i]) ** 2;
        if (q < dist) { dist = q; best = i; }
      }
      return best;
    };
    let i = nearest(Math.max(0, last - 60), Math.min(n - 1, last + 60));
    if (i === Math.max(0, last - 60) || i === Math.min(n - 1, last + 60)) i = nearest(0, n - 1);
    last = i;
    const tx = Math.sin(H[i]), tz = Math.cos(H[i]);
    const along = (px - X[i]) * tx + (pz - Z[i]) * tz;
    out.s = i * STEP - BEFORE + along;
    // Left of travel is (cos h, -sin h).
    out.d = (px - X[i]) * tz - (pz - Z[i]) * tx;
    out.share = K[i];
  };
  const point = { s: 0, d: 0, share: 0 };
  const world = createWorld((px, pz) => {
    coords(px, pz, point);
    return (bowl(-point.d) - bowl(0)) * point.share;
  }, { surface, locate: coords });
  world.radius = radius;
  world.bank = bank;
  return world;
}
