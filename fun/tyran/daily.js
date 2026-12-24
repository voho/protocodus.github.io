/* The daily flight: one sector, ship and contract a day, the same for every
 * pilot in the world. The best score of the day counts. */
import { CONTRACTS } from './contracts.js';
import { FRAMES } from './frames.js';
import { PERKS } from './perks.js';
import { PRIMARIES, SECONDARIES } from './sim.js';

const DAY = 86_400_000;

/** A launch loadout for the UTC day; pass it to createCampaign with its level. */
export function dailyFlight(now = Date.now()) {
  const day = Math.floor(now / DAY);
  let seed = Math.imul(day, 0x9e3779b1) >>> 0;
  const roll = count => { seed = (Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return ((seed ^ seed >>> 13) >>> 0) % count; };
  const pool = [...PERKS], perks = {};
  for (let i = 0; i < 3; i++) perks[pool.splice(roll(pool.length), 1)[0].id] = 1;
  const primary = PRIMARIES[roll(PRIMARIES.length)].id, secondary = SECONDARIES[roll(SECONDARIES.length)].id;
  const frame = FRAMES[roll(FRAMES.length)].id;
  return {
    daily: day, level: roll(10), contract: CONTRACTS[roll(CONTRACTS.length)].id, difficulty: 'medium', salt: seed,
    primary, secondary, frame, owned: [primary, secondary, frame], perks, lives: 2,
    upgrades: { weapon: 2, fireRate: 1, firePower: 1, shield: 2, hull: 2, recharge: 2 }, players: [{ power: 2, drones: 1, bombs: 3 }],
  };
}

/** Fold a finished flight into the stored record: today's best and the run of days flown. */
export function recordDaily(record, day, score) {
  const valid = Number.isSafeInteger(record?.day) && Number.isFinite(record.best) && Number.isSafeInteger(record.streak);
  if (valid && record.day === day) return { ...record, best: Math.max(record.best, score) };
  return { day, best: score, streak: valid && record.day === day - 1 ? record.streak + 1 : 1 };
}
