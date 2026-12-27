import { CLOVER, CORN, HAY, MUSTARD, PLOUGHED, RICE, SOY, STUBBLE, WHEAT, YARD, hash, noise, smooth } from './surface.js';

const cereal = (kind) => kind === WHEAT || kind === MUSTARD || kind === STUBBLE || kind === HAY;

// Keep a linear RGB sample at each corner without adding three extra
// vec4 attributes per patch. Each component occupies eight bits of the
// exact integer range of a float. Use finer steps for the darker greens.
export function packPigment({ r, g, b }) {
  const channel = (v) => Math.round(Math.sqrt(Math.min(1, Math.max(0, v))) * 255);
  return channel(r) * 65536 + channel(g) * 256 + channel(b);
}

// The same irregular areas of high and low growth continue under the
// thinning cards. Their physical size is independent of the grass LOD.
export const swardPattern = `
float swardPatch(vec2 at) {
  float drift = snowNoise(mat2(.13,-.04,.026,.072) * at);
  return snowNoise(mat2(.53,.37,-.29,.71) * at + drift * vec2(1.7,-1.3)) - .5;
}
`;

// Each progressive prefix of a patch is drawn separately at some distance.
// Choose successive roots in open spaces without laying a regular lattice
// across the slope. The patch can wrap at either edge when it is translated.
export function tuftRoots(count) {
  const roots = [];
  for (let i = 0; i < count; i++) {
    let best, space = -1;
    for (let j = 0; j < 7; j++) {
      const x = hash(i, j, 2321), z = hash(i, j, 6221);
      let nearest = 1;
      for (const [u, v] of roots) {
        const dx = Math.abs(x - u), dz = Math.abs(z - v);
        nearest = Math.min(nearest, Math.min(dx, 1 - dx) ** 2 + Math.min(dz, 1 - dz) ** 2);
      }
      if (nearest > space) {
        best = [x, z];
        space = nearest;
      }
    }
    roots.push(best);
  }
  return roots;
}

// A headland is usually less uniform than the planted rows inside it. Vary
// its width on the visual surfaces only. The surveyed footprint still decides
// field access, row placement and tyre contact.
export function fieldEdge(crop, x, z, baled) {
  crop.cut = 0;
  if (crop.weight > 0 && crop.kind !== YARD && crop.parcel) {
    const rim = (noise(x * .077, z * .089, 3881) - .5) * 1.85
      + (noise(x * .42, z * .38, 8095) - .5) * .68;
    crop.weight = smooth(-.08, 1.08, crop.weight + rim * crop.weight * (1 - crop.weight));
    if (crop.kind === HAY && baled?.has(crop.parcel)) {
      // Only a field that actually received bales has been cut. Varying
      // amounts of straw remain in broken swaths along the direction of
      // work. Their bends persist as grass gives way to the distant soil.
      const { along } = crop.parcel;
      const u = x * along.x + z * along.z, v = z * along.x - x * along.z;
      const slope = noise(u / 59, v / 31, 1261);
      const cut = noise(u / 29, v / 5.3 + .85 * slope, 1237);
      crop.cut = .21 + .79 * smooth(.28, .76, .64 * cut + .36 * slope);
    }
  }
  return crop;
}

// Compare a stand with its surroundings at the scale of a shallow swale.
// The four survey samples straddle the slope so even a steep but planar
// field stays neutral. Limit the effect where the relief is very rugged.
function exposure(height, x, z) {
  const east = height(x + 37, z + 19), west = height(x - 37, z - 19);
  const south = height(x - 19, z + 37), north = height(x + 19, z - 37);
  const rise = height(x, z) - .25 * (east + west + north + south);
  return rise / Math.sqrt(.67 + rise * rise + .013 * ((east - west) ** 2 + (north - south) ** 2));
}

const rowExposure = .25;

// Keep the same ripening patches on the painted ground, the long strips
// and the individual maize and soybean plants. Work follows the rows but
// a drier rise can run across an entire parcel.
export function ripeness(u, v, x, z, height) {
  const rise = noise((u + .21 * v) / 51, (v - .16 * u) / 27, 77);
  const strip = noise(u / 36, v / 5.2 + rise * .57, 395);
  const patch = .46 * rise + .36 * strip + .18 * noise(x / 8, z / 5, 283) - .5;
  // The models receive the survey term here, the terrain in fieldPigment.
  // Leave the ripest and greenest plants at the ends of the same palette.
  return height ? patch + rowExposure * exposure(height, x, z) * (1 - 4 * patch * patch) : patch;
}

// Only the colours change. Damp hollows keep their green longer, or show
// the darker soil of a freshly turned field. Crops on a rise dry first.
export function fieldPigment(crop, pigment, wet, height, x, z) {
  const { kind, weight, parcel } = crop;
  if (!weight || !parcel || kind !== parcel.kind || kind === YARD || kind === RICE) return wet;
  const dry = weight * exposure(height, x, z);
  if (kind === PLOUGHED) return Math.max(0, Math.min(1, wet + .17 * weight - .38 * dry));
  const rows = kind === CORN || kind === SOY;
  const strength = rows ? rowExposure : cereal(kind) || kind === CLOVER ? .22 : .12;
  pigment.r *= 1 + dry * strength * 1.2;
  pigment.g *= 1 + dry * strength * (rows ? .26 : .55);
  pigment.b *= 1 - dry * strength * .14;
  return wet;
}

// A pair of narrow tramlines in the grain. Store the equation of the
// direction across the field once per square. Its phase belongs to the
// parcel, so the marks continue over neighbouring terrain and grass tiles.
// The final component selects tall seed heads (+) or a loose sward (-).
// The sign of the track phase marks a baled plot. Keep its absolute
// value so the grass and the ground still agree on the wheel positions.
export function tramlines(crop, target, baled) {
  const { parcel, kind, weight } = crop;
  const stand = kind === WHEAT || kind === MUSTARD || kind === RICE ? weight
    : kind === HAY || kind === STUBBLE || kind === CLOVER ? -weight : 0;
  if (!parcel || !cereal(kind) || weight < .58) return target.push(0, 0, 0, stand);
  const a = parcel.along, width = 24 + Math.round(3 * parcel.tone) * 4;
  const phase = parcel.tone + .37;
  target.push(-a.z / width, a.x / width, stand < 0 && baled?.has(parcel) ? -phase : phase, stand);
}

// A negative strength marks plants that have a near model and a painted
// row. Their distant trace uses the same spacing and direction as the models.
// Other plots carry the colour of the crop right up to the field boundary.
export function cropSurface(plans, crop, x, z, target) {
  const { parcel, kind, weight } = crop;
  if (!parcel || weight <= 0 || kind === YARD) return target.push(0, 0, 0, 0);
  // Hand-planted lawns can occupy a corner of a surveyed cornfield.
  const plan = parcel.kind === kind ? plans.get(parcel) : null;
  const a = plan?.along ?? parcel.along;
  // A negative width carries the normal of a ploughed field. Interpolate
  // the direction instead of the large phase across the plot boundary.
  if (kind === PLOUGHED) {
    const pitch = 6.9 + 1.94 * parcel.tone;
    return target.push(-a.z * pitch, a.x * pitch, 0, -1);
  }
  const u = x * a.x + z * a.z, v = z * a.x - x * a.z;
  if (plan) return target.push(u, v - plan.low, -weight, plan.gap);
  if (!cereal(kind)) return target.push(0, 0, 0, 0);
  const width = 24 + Math.round(3 * parcel.tone) * 4;
  target.push(u, v + (parcel.tone + .37) * width, weight, width);
}

// The filters use the footprint of a fragment on the field. Narrow rows
// lose contrast before they could shimmer or turn into moiré bands.
export const distantCrop = swardPattern + `
vec3 plantedField(vec3 base, vec3 pigment, vec4 plot, vec2 at, float away, float verge, vec3 weathering) {
  float weight = abs(plot.z), span = max(.5, plot.w);
  float across = plot.y / span;
  float footprint = fwidth(across);
  // Irregular, elongated patches. Fade the interpolation across adjoining
  // parcels when a triangle straddles two unrelated planting directions.
  vec2 bed = plot.xy * vec2(.027,.182);
  float edge = 1. - smoothstep(.18, .98, length(fwidth(bed)));
  if (weight <= 0.) return base;
  float swath = (snowNoise(bed + weathering.gb * .62) - .5) * edge;
  float rows = cos(across * 6.2831853) * (1. - smoothstep(.24, .72, footprint));
  float track = abs(abs(fract(across + .5) - .5) * span - .94);
  float blur = span * footprint;
  float wheel = (1. - smoothstep(.13, .32 + .5 * blur, track)) * (1. - smoothstep(.22, 1.8, blur));
  float worn = smoothstep(.28, .56, weathering.r * .6 + weathering.b * .4);
  float crop = max(0., -plot.z);
  float replace = max(smoothstep(.72, 1., away / plantRange.z), smoothstep(128., 179., verge));
  // Clean earth between nearby plants. As the models thin out the crop
  // covers more of it, retaining the dark strips between the rows.
  float tuft = swardPatch(at) * (1. - smoothstep(128., 254., away));
  float fullness = smoothstep(.15,.83,weathering.r + .24 * tuft + .34 * swath);
  vec3 stand = pigment * (1.01 - (.09 + .12 * fullness) * rows + .21 * (weathering.b - .5));
  base = mix(base, stand, crop * (.10 + .83 * replace));
  base *= 1. - .066 * crop * rows;
  // Stubble dries in broken runs along the harvest. Let warm straw
  // alternate with greener remnants across a harvested plot.
  base *= 1. + weight * (.21 * (weathering.r - .5) + .21 * tuft);
  base *= 1. + swath * (crop * .23 + max(0., plot.z) * vec3(.54,.32,.05));
  return base * (1. - .35 * max(0., plot.z) * wheel * (.38 + .62 * worn));
}
`;
