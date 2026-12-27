import { HAY, MUSTARD, STUBBLE, WHEAT, YARD, noise, smooth } from './surface.js';

const cereal = (kind) => kind === WHEAT || kind === MUSTARD || kind === STUBBLE || kind === HAY;

// A headland is usually less uniform than the planted rows inside it. Vary
// its width on the visual surfaces only. The surveyed footprint still decides
// field access, row placement and tyre contact.
export function fieldEdge(crop, x, z) {
  if (crop.weight > 0 && crop.kind !== YARD && crop.parcel) {
    const rim = (noise(x * .077, z * .089, 3881) - .5) * 1.85
      + (noise(x * .42, z * .38, 8095) - .5) * .68;
    crop.weight = smooth(-.08, 1.08, crop.weight + rim * crop.weight * (1 - crop.weight));
  }
  return crop;
}

// A pair of narrow tramlines in the grain. Store the equation of the
// direction across the field once per square. Its phase belongs to the
// parcel, so the marks continue over neighbouring terrain and grass tiles.
export function tramlines(crop, target) {
  const { parcel, kind, weight } = crop;
  if (!parcel || !cereal(kind) || weight < .58) return target.push(0, 0, 0);
  const a = parcel.along, width = 24 + Math.round(3 * parcel.tone) * 4;
  target.push(-a.z / width, a.x / width, parcel.tone + .37);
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
  const u = x * a.x + z * a.z, v = z * a.x - x * a.z;
  if (plan) return target.push(u, v - plan.low, -weight, plan.gap);
  if (!cereal(kind)) return target.push(0, 0, 0, 0);
  const width = 24 + Math.round(3 * parcel.tone) * 4;
  target.push(u, v + (parcel.tone + .37) * width, weight, width);
}

// The filters use the footprint of a fragment on the field. Narrow rows
// lose contrast before they could shimmer or turn into moiré bands.
export const distantCrop = `
vec3 plantedField(vec3 base, vec3 pigment, vec4 plot, float away, float verge, vec3 weathering) {
  float weight = abs(plot.z), span = max(.5, plot.w);
  float across = plot.y / span;
  float footprint = fwidth(across);
  float group = plot.y / 8.3 + .09 * weathering.g;
  float swath = sin(group) * (1. - smoothstep(.5, 2., fwidth(group)));
  float rows = cos(across * 6.2831853) * (1. - smoothstep(.24, .72, footprint));
  float track = abs(abs(fract(across + .5) - .5) * span - .94);
  float blur = span * footprint;
  float wheel = (1. - smoothstep(.13, .32 + .5 * blur, track)) * (1. - smoothstep(.22, 1.8, blur));
  float worn = smoothstep(.28, .56, weathering.r * .6 + weathering.b * .4);
  float crop = max(0., -plot.z);
  float replace = max(smoothstep(.72, 1., away / plantRange.z), smoothstep(128., 179., verge));
  // Clean earth between nearby plants. As the models thin out the crop
  // covers more of it, retaining the dark strips between the rows.
  vec3 stand = pigment * (1.03 - .30 * rows + .11 * (weathering.b - .5));
  base = mix(base, stand, crop * (.10 + .83 * replace));
  base *= 1. - .10 * crop * rows;
  base *= 1. + weight * (.052 * swath + .16 * (weathering.r - .5));
  return base * (1. - .35 * max(0., plot.z) * wheel * (.38 + .62 * worn));
}
`;
