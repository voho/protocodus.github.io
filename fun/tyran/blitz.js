/* The blitz run: one ship, three waves a sector and a free modification after
 * each. Every run draws its own ship and guns. The farthest sector counts. */
import { FRAMES } from './frames.js';
import { PRIMARIES, SECONDARIES } from './sim.js';

/** A launch loadout for createCampaign; the salt decides ship, guns and encounters. */
export function blitzFlight(salt) {
  const pick = (list, shift) => list[(salt >>> shift) % list.length].id;
  const primary = pick(PRIMARIES, 3), secondary = pick(SECONDARIES, 9), frame = pick(FRAMES, 15);
  return { blitz: true, salt, primary, secondary, frame, owned: [primary, secondary, frame], players: [{ power: 1, drones: 1, bombs: 2 }] };
}

/** The better of the stored best and this run: farther first, then the higher score. */
export function betterBlitz(best, run) {
  const valid = Number.isSafeInteger(best?.sector) && Number.isFinite(best.score);
  return !valid || run.sector > best.sector || (run.sector === best.sector && run.score > best.score) ? run : best;
}
