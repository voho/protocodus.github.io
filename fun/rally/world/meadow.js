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

const hay = new THREE.Color(0x9a9460);
const turf = new THREE.Color(0x79854e);
const damp = new THREE.Color(0x617a4e);

// Linear diffuse albedo shared by the terrain material and the base of every
// blade. Lighting and canopy shade are applied by their respective materials.
export function meadowAlbedo(x, z, out, moisture = meadowMoisture(x, z)) {
  if (moisture < 0.52) out.copy(hay).lerp(turf, moisture / 0.52);
  else out.copy(turf).lerp(damp, (moisture - 0.52) / 0.48);
  return out.multiplyScalar(0.91 + 0.18 * noise(x * 0.12, z * 0.085, 503));
}
