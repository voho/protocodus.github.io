// A campaign keeps its absolute sector number while the ten environments repeat.
export const ENVIRONMENT_COUNT = 10;
export const normalizeLevel = level => Number.isSafeInteger(level) && level >= 0 ? level : 0;
export const environmentIndex = level => normalizeLevel(level) % ENVIRONMENT_COUNT;
export const campaignCycle = level => Math.floor(normalizeLevel(level) / ENVIRONMENT_COUNT);

// Tier growth stops after the first circuit; tactics add bounded variation.
// Later circuits increase power and salvage, never unbounded actor counts.
export const combatTier = level => Math.min(normalizeLevel(level), ENVIRONMENT_COUNT - 1);
export const cycleScale = (level, rate) => 1 + rate * Math.log2(campaignCycle(level) + 1);

const SKIES = ['day', 'night', 'dusk', 'dawn', 'day', 'night', 'dusk', 'day'];
/** The light over a sector, chosen by the campaign's salt. The first sector and open space always keep the day. */
export function sectorSky(level, salt = 0) {
  if (!normalizeLevel(level) || [4, 9].includes(environmentIndex(level))) return 'day';
  return SKIES[Math.imul((salt >>> 0) ^ Math.imul(level + 1, 0x9e3779b1), 0x2c1b3c6d) >>> 12 & 7];
}
const ramp = (from, to, value) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };
/** How dark and how sunset-warm the light is. Night falls soon after launch; dusk and dawn take the whole flight. */
export function skyLight(sky, time, duration) {
  const flown = time / duration;
  if (sky === 'night') { const night = ramp(4, 20, time); return { night, warm: night * (1 - night) * 2.8 }; }
  if (sky === 'dusk') return { night: ramp(.62, 1.05, flown) * .9, warm: ramp(.06, .55, flown) * (1 - ramp(.75, 1.1, flown) * .8) };
  if (sky === 'dawn') return { night: 1 - ramp(.1, .55, flown), warm: ramp(.06, .4, flown) * (1 - ramp(.55, .95, flown)) };
  return { night: 0, warm: 0 };
}
