import * as THREE from 'three';
import { noise, smooth } from './geology/surface.js';

// All distances are in metres. Long bands of fresher growth follow the field,
// with smaller variations from dry knolls and damp hollows inside each band.
export function meadowMoisture(x, z) {
  const drift = noise(x * 0.013, z * 0.013, 177) * 11;
  const long = noise((x + z * 0.35 + drift) / 48, (z - x * 0.35) / 93, 57);
  const local = noise((x + drift) / 14, z / 19, 612);
  const small = noise(x * 0.147, z * 0.105, 295);
  return 0.09 + 0.82 * smooth(0.2, 0.83, long * 0.5 + local * 0.34 + small * 0.16);
}

const hay = new THREE.Color(0xa69658);
const warmClover = new THREE.Color(0x96914d);
const turf = new THREE.Color(0x748449);
const damp = new THREE.Color(0x567349);

// Linear diffuse albedo shared by the terrain material and the base of every
// blade. Lighting and canopy shade are applied by their respective materials.
export function meadowAlbedo(x, z, out, moisture = meadowMoisture(x, z)) {
  const swatch = noise(x * 0.031, z * 0.029, 711);
  if (moisture < 0.48) {
    out.copy(hay).lerp(warmClover, smooth(0.32, 0.72, swatch) * 0.65);
    out.lerp(turf, moisture / 0.48);
  } else {
    out.copy(turf).lerp(damp, (moisture - 0.48) / 0.52);
  }
  const mottle = 0.87 + 0.23 * noise(x * 0.12, z * 0.085, 503);
  return out.multiplyScalar(mottle);
}
