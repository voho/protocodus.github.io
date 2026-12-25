import * as THREE from 'three';
import { MUSTARD, PLOUGHED, WHEAT, groundWear, noise, pastureRelief, smooth } from './geology/surface.js';

// Drainage follows the same hollows as the hillside mesh. Local variation
// breaks up the boundary between drying grass and the thicker, damp growth.
export function meadowMoisture(x, z) {
  const small = noise(x * 0.147, z * 0.105, 295);
  return smooth(-1.65, 1.65, -pastureRelief(x, z) + (small - 0.5) * 0.87);
}

// Pigments sit close to the measured foliage patch of a colour chart, #576c43:
// sunlit turf is an olive green of modest saturation, never lime.
export const meadowPalette = (pigments) =>
  Object.fromEntries(Object.entries(pigments).map(([name, hex]) => [name, new THREE.Color(hex)]));
export const bohemianMeadow = {
  ...meadowPalette({
    hay: 0xa39a75, clover: 0x838866, turf: 0x6f7f55, damp: 0x5c714b, regrowth: 0x7f8f58, sedge: 0x4f6243,
    sorrel: 0x9a8862, earth: 0x76593f,
  }),
  crops: meadowPalette({ [WHEAT]: 0xc6b182, [MUSTARD]: 0xaba250, [PLOUGHED]: 0x6f523a }),
};

// Grass under trees never dries to straw: it stays a dull, dark green.
export const woodrush = new THREE.Color(0x4a5530);

// Linear diffuse albedo shared by the terrain material and the base of every
// blade. Lighting and canopy shade are applied by their respective materials.
export function meadowAlbedo(x, z, out, crop, palette, moisture = meadowMoisture(x, z)) {
  const { hay, clover, turf, damp, regrowth, sedge, sorrel, earth, crops } = palette;
  const swatch = noise(x * 0.031, z * 0.029, 711);
  if (moisture < 0.48) {
    out.copy(hay).lerp(clover, smooth(0.32, 0.72, swatch) * 0.65);
    out.lerp(turf, moisture / 0.48);
  } else {
    out.copy(turf).lerp(damp, (moisture - 0.48) / 0.52);
  }
  // A real field is a patchwork: fresh regrowth, dark sedge in the wet, rusty
  // sorrel and seeding grass on the dry rises, bare earth where turf is broken.
  const patch = noise(x * 0.043 + 9, z * 0.051, 388),
    kind = noise(x * 0.019, z * 0.023 + 4, 126);
  const strength = smooth(0.52, 0.8, patch) * 0.75;
  out.lerp(kind < 0.34 ? sedge : kind < 0.62 ? regrowth : sorrel, strength);
  const mottle = 0.8 + 0.4 * noise(x * 0.12, z * 0.085, 503);
  out.multiplyScalar(mottle).lerp(earth, groundWear(x, z) * 0.3);
  if (crop.weight > 0) {
    out.lerp(crops[crop.kind], crop.weight * (0.86 + 0.14 * mottle));
    // Neighbours sow and cut at different times, so no two parcels match.
    if (crop.parcel) out.multiplyScalar(1 + crop.weight * (0.3 * crop.parcel.tone - 0.15));
  }
  return out;
}
