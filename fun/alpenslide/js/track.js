/* The ice channel as a surface.

   The run is a set of uniform cubic B-splines (data/track.json, written by
   tools/track.py): the centreline, and how far the wall on each side has
   risen from a straight's low kerb (0) to a full bend (1).

   A point on the ice is (s, q): metres along the centreline, and metres
   across the ice from it, measured along the surface, right positive. Across
   the channel the ice is a flat floor, an arc up into the wall, and the wall
   itself, so q follows the sled up a bend without ever running out. */

const ARC_STRAIGHT = 0.42, ARC_BEND = 2.3;
const FLOOR_STRAIGHT = 0.62, FLOOR_BEND = 0.34;
const WALL_STRAIGHT = 0.36, WALL_BEND = 2.3;
const LEAN_STRAIGHT = 1.38, LEAN_BEND = 1.53;

const mix = (a, b, t) => a + (b - a) * t;

/* Across one side: the distance out, the height and the tilt at q >= 0. */
function across(q, rise, out) {
  const floor = mix(FLOOR_STRAIGHT, FLOOR_BEND, rise);
  const arc = mix(ARC_STRAIGHT, ARC_BEND, rise);
  const lean = mix(LEAN_STRAIGHT, LEAN_BEND, rise);
  if (q <= floor) { out.a = q; out.h = 0; out.tilt = 0; return out; }
  const tilt = Math.min((q - floor) / arc, lean);
  const over = Math.max(0, q - floor - arc * lean);
  out.a = floor + arc * Math.sin(tilt) + over * Math.cos(tilt);
  out.h = arc * (1 - Math.cos(tilt)) + over * Math.sin(tilt);
  out.tilt = tilt;
  return out;
}

export function lipOf(rise) {
  return mix(FLOOR_STRAIGHT, FLOOR_BEND, rise)
    + mix(ARC_STRAIGHT, ARC_BEND, rise) * mix(LEAN_STRAIGHT, LEAN_BEND, rise)
    + mix(WALL_STRAIGHT, WALL_BEND, rise);
}

export const floorOf = (rise) => mix(FLOOR_STRAIGHT, FLOOR_BEND, rise);

/* Outside the lip the dug-out snow is banked against the wall and slopes away
   to the land: 0 at the wall's own height, 1 on the land, `out` metres from
   the lip of a wall `top` metres high. */
export function bankFall(top, out) {
  const t = Math.min(1, Math.max(0, (out - 0.45) / (1.15 + top * 1.7)));
  return t * t * (3 - 2 * t);
}

export function createTrack(data) {
  const scale = (list) => Float64Array.from(list, (v) => v / 1000);
  const X = scale(data.x), Y = scale(data.y), Z = scale(data.z);
  const L = scale(data.wallLeft), R = scale(data.wallRight);
  const last = X.length - 4;
  const length = data.length;

  /* The centreline at s: position, unit heading on the flat, both walls. */
  function centre(s, o = {}) {
    const t = Math.min(Math.max(s / data.step, 0), last + 0.999999);
    const i = Math.floor(t), f = t - i, f2 = f * f, f3 = f2 * f;
    const a = (1 - 3 * f + 3 * f2 - f3) / 6, b = (3 * f3 - 6 * f2 + 4) / 6;
    const c = (-3 * f3 + 3 * f2 + 3 * f + 1) / 6, d = f3 / 6;
    o.x = a * X[i] + b * X[i + 1] + c * X[i + 2] + d * X[i + 3];
    o.y = a * Y[i] + b * Y[i + 1] + c * Y[i + 2] + d * Y[i + 3];
    o.z = a * Z[i] + b * Z[i + 1] + c * Z[i + 2] + d * Z[i + 3];
    o.left = a * L[i] + b * L[i + 1] + c * L[i + 2] + d * L[i + 3];
    o.right = a * R[i] + b * R[i + 1] + c * R[i + 2] + d * R[i + 3];
    const da = -(1 - f) * (1 - f) / 2, db = (3 * f2 - 4 * f) / 2, dc = (-3 * f2 + 2 * f + 1) / 2, dd = f2 / 2;
    const dx = da * X[i] + db * X[i + 1] + dc * X[i + 2] + dd * X[i + 3];
    const dz = da * Z[i] + db * Z[i + 1] + dc * Z[i + 2] + dd * Z[i + 3];
    const k = 1 / Math.hypot(dx, dz);
    o.fx = dx * k; o.fz = dz * k;
    return o;
  }

  const mid = {}, side = {};
  /* A point of the ice, written to p as [x, y, z]. */
  function point(s, q, p) {
    centre(s, mid);
    across(Math.abs(q), q < 0 ? mid.left : mid.right, side);
    const a = q < 0 ? -side.a : side.a;
    p[0] = mid.x - mid.fz * a;
    p[1] = mid.y + side.h;
    p[2] = mid.z + mid.fx * a;
    return p;
  }

  function lip(s, q) {
    centre(s, mid);
    return lipOf(q < 0 ? mid.left : mid.right);
  }

  /* Signed bend at s, 1/radius, right positive. */
  function bend(s) {
    const a = centre(s - 1, {}), b = centre(s + 1, {});
    return Math.asin(a.fx * b.fz - a.fz * b.fx) / 2;
  }

  return {
    length, finish: data.finish, low: data.low, bends: data.bends, splits: data.splits,
    centre, point, across, lip, bend,
  };
}
