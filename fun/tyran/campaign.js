// A campaign keeps its absolute sector number while the ten environments repeat.
export const ENVIRONMENT_COUNT = 10;
export const normalizeLevel = level => Number.isSafeInteger(level) && level >= 0 ? level : 0;
export const environmentIndex = level => normalizeLevel(level) % ENVIRONMENT_COUNT;
export const campaignCycle = level => Math.floor(normalizeLevel(level) / ENVIRONMENT_COUNT);

// Tier growth stops after the first circuit; tactics add bounded variation.
// Later circuits increase power and salvage, never unbounded actor counts.
export const combatTier = level => Math.min(normalizeLevel(level), ENVIRONMENT_COUNT - 1);
export const cycleScale = (level, rate) => 1 + rate * Math.log2(campaignCycle(level) + 1);

/** Some sectors turn to night, chosen by the campaign's salt: about one in three, then every other one in later circuits. Space has no night. */
export function nightSector(level, salt = 0) {
  if (!normalizeLevel(level) || [4, 9].includes(environmentIndex(level))) return false;
  const roll = Math.imul((salt >>> 0) ^ Math.imul(level + 1, 0x9e3779b1), 0x2c1b3c6d) >>> 12;
  return roll % (campaignCycle(level) ? 2 : 3) === 0;
}
