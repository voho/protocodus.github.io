import * as THREE from 'three';
import { groundWear, hash, noise, pastureRelief, smooth } from './geology/surface.js';

// Drainage follows the same hollows as the hillside mesh. Local variation
// breaks up the boundary between drying grass and the thicker, damp growth.
export function meadowMoisture(x, z) {
  const small = noise(x * 0.147, z * 0.105, 295);
  return smooth(-1.65, 1.65, -pastureRelief(x, z) + (small - 0.5) * 0.87);
}

const hay = new THREE.Color(0xb19e70);
const warmClover = new THREE.Color(0x8a8c55);
const turf = new THREE.Color(0x78874f);
const damp = new THREE.Color(0x5e7842);
const regrowth = new THREE.Color(0x8c9c45);
const sedge = new THREE.Color(0x4f673c);
const sorrel = new THREE.Color(0xa3894f);
const earth = new THREE.Color(0x76593f);

// Some of the open land is farmed, in plots with straight edges: ripe wheat,
// flowering mustard and ploughed soil. `rim` is the distance from the road and
// `cover` how wooded the place is.
export const WHEAT = 1, MUSTARD = 2, PLOUGHED = 3;
const plot = { along: 96, across: 58 };
const crops = { [WHEAT]: new THREE.Color(0xcdb073), [MUSTARD]: new THREE.Color(0xada13e), [PLOUGHED]: new THREE.Color(0x6f523a) };
export function cropAt(x, z, rim, cover, out = {}) {
  const u = (x * 0.94 + z * 0.342) / plot.along, v = (z * 0.94 - x * 0.342) / plot.across;
  const i = Math.floor(u), j = Math.floor(v), pick = hash(i, j, 517);
  out.kind = pick < 0.2 ? WHEAT : pick < 0.33 ? MUSTARD : pick < 0.45 ? PLOUGHED : 0;
  out.weight = 0;
  if (!out.kind) return out;
  // A grass balk is left between the plots and along the road.
  const edge = Math.min(Math.min(u - i, 1 - u + i) * plot.along, Math.min(v - j, 1 - v + j) * plot.across);
  out.weight = smooth(0.8, 2, edge) * smooth(4.5, 6.5, rim) * (1 - smooth(110, 150, rim)) * (1 - smooth(0.16, 0.3, cover));
  return out;
}

// Linear diffuse albedo shared by the terrain material and the base of every
// blade. Lighting and canopy shade are applied by their respective materials.
export function meadowAlbedo(x, z, out, crop, moisture = meadowMoisture(x, z)) {
  const swatch = noise(x * 0.031, z * 0.029, 711);
  if (moisture < 0.48) {
    out.copy(hay).lerp(warmClover, smooth(0.32, 0.72, swatch) * 0.65);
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
  if (crop.weight > 0) out.lerp(crops[crop.kind], crop.weight * (0.86 + 0.14 * mottle));
  return out;
}
