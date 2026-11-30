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
// prettier-ignore
const banks = [
  // station, side, extent along road, first break from pavement, depth, rise
  [.109, 1, 65, 9.5, 8.4, 1.10], [.153, -1, 86, 6.0, 10.0, 1.55],
  [.206, -1, 40, 5.2, 5.5, 1.80], [.241, 1, 78, 4.1, 6.5, 2.36],
  [.282, -1, 65, 3.9, 7.0, 2.55], [.331, 1, 78, 3.6, 6.8, 2.84],
  [.380, -1, 64, 4.2, 5.5, 2.30], [.438, 1, 72, 4.8, 7.2, 1.96],
  [.509, -1, 70, 5.2, 5.1, 1.24], [.557, 1, 80, 3.9, 7.4, 1.78],
  [.601, -1, 62, 5.1, 8.9, -.98], [.637, 1, 63, 5.8, 9.2, -.82],
  [.740, 1, 68, 4.7, 6.7, 1.54], [.788, -1, 80, 5.4, 9.2, 1.68],
  [.838, 1, 72, 5.6, 10.0, 1.36], [.895, -1, 61, 6.1, 9.5, 1.21],
];

export function roadsideRelief(x, z, distance, lateral, outside, length) {
  if (outside <= 0 || outside >= 95) return 0;
  const side = Math.sign(lateral);
  const drainage = noise(distance / 41, side * 4, 93);
  const width = 1.25 + drainage * 2.3;
  const channel = Math.sin(Math.PI * Math.min(outside / width, 1)) ** 2;
  const bank = smooth(width * 0.63, width + 1.5, outside) * (1 - smooth(width + 1.5, width + 5, outside));
  const hollow = -(0.09 + drainage * 0.46) * channel + bank * (0.04 + drainage * 0.29);
  const hummocks =
    (noise(x * 0.065, z * 0.065, 15) - 0.5) * 1.31 + (noise(x * 0.19, z * 0.19, 42) - 0.5) * 0.48;
  const t = distance / length;
  const field = Math.max(1 - smooth(.14, .20, t), smooth(.74, .81, t),
    side < 0 ? smooth(.38, .405, t) * (1 - smooth(.45, .48, t)) : 0);
  const pasture = field > 0 && outside > 2 ? pastureRelief(x, z) * field * smooth(2, 11, outside) : 0;
  const crag = smooth(0.205, 0.23, t) * (1 - smooth(0.4, 0.48, t));
  const exposed = smooth(0.44, 0.76, noise(distance / 57, side * 5, 201));
  const shelf = crag * exposed * (smooth(2.8, 6.4, outside) * 1.28 + smooth(7.2, 9.1, outside) * 0.73);
  let local = 0;
  for (const [station, flank, extent, edge, breadth, rise] of banks) {
    const along = distance - station * length;
    if (flank !== side || Math.abs(along) >= extent) continue;
    const blend = 1 - smooth(extent * 0.4, extent, Math.abs(along));
    const shift = (noise(distance / 24, side * 15, 273) - 0.5) * 3.6;
    const u = outside - edge - shift - along * 0.031;
    const cross = smooth(-1.6, crag > 0.4 ? 0.7 : 2.5, u) * (1 - smooth(breadth, breadth + 8.4, u));
    const crown = smooth(1.2, 5.1, u) * (1 - smooth(breadth - 1.6, breadth + 7, u));
    local += blend * rise * (cross * 0.79 + crown * 0.21);
  }
  return (hollow + smooth(1.5, 7.5, outside) * (hummocks + roughGround(x, z)) + pasture + shelf + local) * (1 - smooth(44, 95, outside));
}
