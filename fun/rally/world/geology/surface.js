// Smooth, reproducible variation in metres, shared by the tyre contact surface
// and the terrain mesh. The road centreline retains its surveyed elevation.
export function hash(x, z, seed = 0) {
  let n = Math.imul(x | 0, 1597334677) ^ Math.imul(z | 0, 3812015801) ^ Math.imul(seed | 0, 2246822519);
  n = Math.imul(n ^ (n >>> 16), 2246822519);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
}

export function noise(x, z, seed = 0) {
  const i = Math.floor(x),
    j = Math.floor(z);
  let u = x - i,
    v = z - j;
  u *= u * (3 - 2 * u);
  v *= v * (3 - 2 * v);
  const a = hash(i, j, seed),
    b = hash(i + 1, j, seed);
  const c = hash(i, j + 1, seed),
    d = hash(i + 1, j + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// A field is drained by shallow, wandering swales between broader shoulders.
// Signed height in metres also describes where the sward retains moisture.
export function pastureRelief(x, z) {
  const drift = noise(x / 87, z / 94, 177) * 22;
  const catchment = noise((x + z * 0.32 + drift) / 42, (z - x * 0.23) / 65, 57);
  const hollow = 1 - smooth(0.018, 0.155, Math.abs(catchment - 0.40));
  const shoulder = noise((x - drift) / 22, (z + drift) / 36, 612);
  return (catchment - 0.47) * 3.7 + (shoulder - 0.5) * 1.64 - hollow * 1.05;
}

// Ground left to itself is lumpy. Rounded mounds meet in creases, a few low
// earth scarps wander across the slope, and some stretches stay calm.
function scarp(x, z) {
  return smooth(0.47, 0.53, noise(x / 23 + noise(x / 5, z / 5, 329) * 0.1, z / 27, 903));
}

export function roughGround(x, z) {
  const vigour = 0.3 + 0.7 * smooth(0.25, 0.7, noise(x / 67, z / 59, 811));
  const mound = smooth(0, 1, Math.abs(2 * noise(x / 8.5, z / 7.5, 431) - 1));
  const knob = smooth(0, 1, Math.abs(2 * noise(x / 4.6, z / 5.1, 187) - 1));
  // Only ever rises: the brook is cut to the level of the ground beside it.
  return vigour * Math.max(0, mound * 1.5 + knob * 0.45 + scarp(x, z) * 0.8 - 0.6);
}

// Where the turf is broken: 1 on the face of a scarp and in the creases
// between mounds, where water runs and stock walk.
export function groundWear(x, z) {
  const face = scarp(x, z);
  const crease = 1 - smooth(0.02, 0.2, Math.abs(2 * noise(x / 8.5, z / 7.5, 431) - 1));
  const scuff = smooth(0.7, 0.86, noise(x / 3.1, z / 2.7, 644));
  return Math.max(4 * face * (1 - face), crease * 0.8, scuff * 0.7);
}

// The short banks along the surveyed road have different cross sections. A
// meadow lynchet has a rounded turf lip, while the bedrock cuts break in
// steps and the damp woodlands retain shallow scour hollows. Dimensions are
// in metres; the shoulder, wheels and individual rocks all sample this surface.
export function roadsideRelief(x, z, distance, lateral, outside, route, { wild }) {
  if (outside <= 0 || outside >= 95) return 0;
  const side = Math.sign(lateral);
  const drainage = noise(distance / 41, side * 4, 93);
  // The ditch silts up in one place and its bank has slumped in another.
  const slump = 0.5 + 0.8 * noise(distance / 8.5, side * 7, 1187);
  const width = 1.25 + drainage * 2.3;
  const channel = Math.sin(Math.PI * Math.min(outside / width, 1)) ** 2;
  const bank = smooth(width * 0.63, width + 1.5, outside) * (1 - smooth(width + 1.5, width + 5, outside));
  const hollow = -(0.09 + drainage * 0.42) * slump * channel + bank * (0.08 + drainage * 0.36) * slump;
  const hummocks =
    (noise(x * 0.065, z * 0.065, 15) - 0.5) * 1.31 + (noise(x * 0.19, z * 0.19, 42) - 0.5) * 0.48;
  const t = route.character(distance);
  const field = Math.max(1 - smooth(.14, .20, t), smooth(.74, .81, t),
    side < 0 ? smooth(.38, .405, t) * (1 - smooth(.45, .48, t)) : 0);
  const pasture = field > 0 && outside > 2 ? pastureRelief(x, z) * field * smooth(2, 11, outside) : 0;
  const crag = smooth(0.205, 0.23, t) * (1 - smooth(0.4, 0.48, t));
  const exposed = smooth(0.44, 0.76, noise(distance / 57, side * 5, 201));
  const shelf = crag * exposed * (smooth(2.8, 6.4, outside) * 1.28 + smooth(7.2, 9.1, outside) * 0.73);
  let local = 0;
  for (const [station, flank, extent, edge, breadth, rise] of route.site.banks) {
    const along = distance - station * route.length;
    if (flank !== side || Math.abs(along) >= extent) continue;
    const blend = 1 - smooth(extent * 0.4, extent, Math.abs(along));
    const shift = (noise(distance / 24, side * 15, 273) - 0.5) * 3.6;
    const u = outside - edge - shift - along * 0.031;
    const cross = smooth(-1.6, crag > 0.4 ? 0.7 : 2.5, u) * (1 - smooth(breadth, breadth + 8.4, u));
    const crown = smooth(1.2, 5.1, u) * (1 - smooth(breadth - 1.6, breadth + 7, u));
    local += blend * rise * (cross * 0.79 + crown * 0.21);
  }
  // Even in tidy country a verge is rougher than the hills behind it.
  return (hollow + (smooth(1.5, 7.5, outside) * (hummocks + roughGround(x, z)) + pasture) * wild ** 0.7 + shelf + local) * (1 - smooth(44, 95, outside));
}

// Some of the open land is farmed, in plots with straight edges: ripe wheat,
// flowering mustard and ploughed soil. `rim` is the distance from the road and
// `cover` how wooded the place is.
export const WHEAT = 1, MUSTARD = 2, PLOUGHED = 3;
// These grow only in the stages abroad, on the parcels of world/regions.
export const CORN = 4, SOY = 5, HAY = 6, VINE = 7, LAVENDER = 8, OLIVE = 9, STUBBLE = 10, SUNFLOWER = 11, CLOVER = 12, ORCHARD = 13, RICE = 15, HEATH = 16;
// Trodden or paved ground around houses.
export const YARD = 14;
// How much bare soil shows in a crop: 1 is open ground, 2 ploughed in furrows.
export const tilth = {
  [PLOUGHED]: 2, [CORN]: 1, [SOY]: 0.95, [VINE]: 0.72, [LAVENDER]: 0.73, [OLIVE]: 0.84, [STUBBLE]: 0.5, [SUNFLOWER]: 1, [ORCHARD]: 0.35, [YARD]: 1,
  [RICE]: 0.2, [HEATH]: 0.25,
};
// Height in metres of the crops that are drawn as grass. The others have models of their own.
export const swardHeight = { [WHEAT]: 0.52, [MUSTARD]: 0.62, [HAY]: 0.3, [VINE]: 0.06, [STUBBLE]: 0.1, [CLOVER]: 0.26, [ORCHARD]: 0.16, [OLIVE]: 0.05, [RICE]: 0.46, [HEATH]: 0.3 };
// In the Bohemian meadows common headlands follow shallow bends in the
// hillside. Adjacent strips share their boundary, but their ends seldom
// line up. Keep those shapes deterministic at every sampling resolution.
const bank = j => j * 58 + 24 * (hash(j, 5, 1201) - .5);
const end = (i, j) => i * 96 + 42 * (hash(i, j, 3967) - .5);
export function cropAt(x, z, rim, cover, out = {}) {
  const across = z * .94 - x * .342, along = x * .94 + z * .342;
  const v = across + (noise(along / 134, across / 188, 219) - .5) * 13;
  let j = Math.floor(v / 58);
  if (v < bank(j)) j--;
  else if (v > bank(j + 1)) j++;
  const angle = (hash(j, 7, 1537) - .5) * .37;
  const u = along + 52 * (hash(j, 3, 6012) - .5) + angle * (v - 58 * j);
  let i = Math.floor(u / 96);
  if (u < end(i, j)) i--;
  else if (u > end(i + 1, j)) i++;
  const pick = hash(i, j, 517);
  out.kind = pick < 0.2 ? WHEAT : pick < 0.33 ? MUSTARD : pick < 0.45 ? PLOUGHED : 0;
  out.weight = 0;
  out.parcel = null;
  if (!out.kind) return out;
  // A grass balk is left between the plots and along the road.
  const edge = Math.min(u - end(i, j), end(i + 1, j) - u, v - bank(j), bank(j + 1) - v);
  out.weight = smooth(0.8, 2, edge) * smooth(4.5, 6.5, rim) * (1 - smooth(110, 150, rim)) * (1 - smooth(0.16, 0.3, cover));
  if (out.weight > 0) {
    const turn = .349 + angle + .146 * (hash(i, j, 4092) - .5);
    out.parcel = { kind: out.kind, along: { x: Math.cos(turn), z: Math.sin(turn) }, tone: hash(i, j, 2149) };
  }
  return out;
}
