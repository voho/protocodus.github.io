import * as THREE from 'three';
import { noise, pastureRelief, smooth } from './geology/surface.js';

// Drainage follows the same hollows as the hillside mesh. Local variation
// breaks up the boundary between drying grass and the thicker, damp growth.
export function meadowMoisture(x, z) {
  const small = noise(x * 0.147, z * 0.105, 295);
  return smooth(-1.65, 1.65, -pastureRelief(x, z) + (small - 0.5) * 0.87);
}

const hay = new THREE.Color(0xb19e70);
const warmClover = new THREE.Color(0x8a8c55);
const turf = new THREE.Color(0x657a4b);
const damp = new THREE.Color(0x486638);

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
