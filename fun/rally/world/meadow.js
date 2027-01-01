import * as THREE from 'three';
import { CORN, HAY, MUSTARD, PLOUGHED, RICE, SOY, WHEAT, YARD, groundWear, noise, pastureRelief, smooth } from './geology/surface.js';
import { ripeness } from './geology/fields.js';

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

// Water and soil gather in the gullies, where the growth is rank and dark. The
// spurs between them are thin, dry ground. `spur` comes from geology/erosion.js.
export function drained(pigment, spur, { hay, damp, earth }, share) {
  if (spur > 0) return pigment.lerp(hay, 0.75 * spur * share).lerp(earth, 0.6 * smooth(0.55, 1, spur) * share);
  return pigment.lerp(damp, -0.6 * spur * share).multiplyScalar(1 + 0.36 * spur * share);
}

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
    if (crop.kind === RICE) {
      // The flooded low plots green up in patches before the higher
      // terraces ripen. Apply the same pigment to the stalks and roots.
      const wet = smooth(.43, .81, .73 * noise(x / 76, z / 64, 194) + .27 * swatch);
      out.r *= 1 - crop.weight * wet * .53;
      out.g *= 1 - crop.weight * wet * .12;
      out.b *= 1 - crop.weight * wet * .31;
      out.multiplyScalar(1 + .21 * (kind - .5) + .18 * (patch - .5));
    }
    if (crop.parcel) {
      // Moisture and exposure vary within one field. Long patches follow
      // the pass of the harvester and smaller ones follow the drainage.
      const { along, tone } = crop.parcel;
      out.multiplyScalar(1 + crop.weight * (.3 * tone - .15));
      if (crop.kind !== YARD) {
        const u = x * along.x + z * along.z, v = z * along.x - x * along.z;
        const rowCrop = crop.kind === CORN || crop.kind === SOY;
        const dry = rowCrop ? ripeness(u, v, x, z)
          : (noise(u / 54, v / 18 + .04 * u, 173) - .5) * .78 + (swatch - .5) * .58;
        const patch = noise(u / 19, v / 6.7, 507) - .5;
        out.multiplyScalar(1 + crop.weight * (.25 * dry + .20 * patch));
        out.r *= 1 + crop.weight * (rowCrop ? .95 : .28) * dry;
        out.b *= 1 - crop.weight * .23 * dry;
        if (crop.kind === HAY) {
          // Recesses stay greener for longer as the upper ground ripens.
          const wet = .57 * moisture + .43 * noise(u / 23, v / 8.5, 245) - .16 * dry;
          const cut = crop.cut ?? 0;
          out.lerp(regrowth, .71 * crop.weight * smooth(.48, .85, wet + .17 * cut));
          out.lerp(hay, .32 * crop.weight * cut);
          out.multiplyScalar(1 - crop.weight * cut * .065);
        }
      }
    }
  }
  return out;
}
