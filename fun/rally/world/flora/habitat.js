import { noise, smooth } from '../geology/surface.js';

// Clearings, damp hollows and the canopy edge continue across sector boundaries.
// Lateral is in metres, positive on the right of the forward stage.
export function woodlandHabitat(fraction, lateral, x, z, shade = 0) {
  const stand = noise(x / 42, z / 42, 836);
  const side = lateral < 0 ? -1 : 1;
  const shifted = fraction + (stand - 0.5) * 0.022 + side * 0.005;
  const woodland = smooth(0.128, 0.207, shifted) * (1 - smooth(0.715, 0.804, shifted));
  const overlook = side < 0 ? smooth(0.367, 0.408, shifted) * (1 - smooth(0.442, 0.489, shifted)) : 0;
  const cover = Math.min(1, woodland * (0.73 + stand * 0.27) * (1 - overlook * 0.9) + shade * 0.69);
  const brook = smooth(0.634, 0.67, shifted) * (1 - smooth(0.69, 0.718, shifted));
  const wet = Math.min(1, noise(x / 28, z / 28, 160) * 0.58 + brook * 0.5 + shade * 0.15);
  return { cover, wet };
}
