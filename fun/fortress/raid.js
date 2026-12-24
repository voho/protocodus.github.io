// The Long Raid: one war chest and two catapults against fort after fort. The
// gold and the damage carry over, and each fallen fort offers a choice of
// boons. Like the campaign rules, this module touches no page.
import { ENGINE_HULL, LAYOUT_VERSION, seededRandom } from './simulation.js';
import { rollGarrison } from './garrison.js';

export const BOONS = [
  { id: 'gold', name: 'Tithe wagon', effect: '80 gold for the chest, now', icon: 'coin' },
  { id: 'frame', name: 'Master wright', effect: 'Both catapults repaired, and +1 hull', icon: 'hammer' },
  { id: 'stone', name: 'Denser quarry', effect: '+15% weight for stones and Scatter shot', icon: 'weight' },
  { id: 'powder', name: 'Black powder', effect: '+8% blast radius for every bomb', icon: 'launch' },
  { id: 'spoils', name: 'Tax collector', effect: '+15% gold from every fallen fort', icon: 'trophy' },
  { id: 'bounty', name: 'Looters', effect: 'Strongboxes, streaks and sappers pay 60% more', icon: 'star' },
];
const START_GOLD = 320;
const blank = () => Object.fromEntries(BOONS.map(({ id }) => [id, 0]));
const five = (n) => 5 * Math.round(n / 5);
const fullHull = (run) => ENGINE_HULL + run.boons.frame;

export const startRaid = (seed) => ({ seed, fort: 1, gold: START_GOLD, hull: { left: ENGINE_HULL, right: ENGINE_HULL }, boons: blank() });

export function cleanRaid(saved) {
  const raid = { best: Number.isInteger(saved?.best) && saved.best > 0 ? saved.best : 0, run: null };
  const run = saved?.run, whole = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
  if (run && whole(run.seed, 1, 0xffffffff) && whole(run.fort, 1, 999) && whole(run.gold, 0, 99999) &&
      BOONS.every(({ id }) => whole(run.boons?.[id], 0, 999)) &&
      ['left', 'right'].every((side) => whole(run.hull?.[side], 1, fullHull(run)))) raid.run = run;
  return raid;
}

// Forts grow for eight rounds. After that only their garrisons do.
export function raidOrders(run) {
  const { fort, boons } = run;
  const seed = (Math.imul(run.seed ^ Math.imul(fort, 0x9e3779b1), 0x85ebca6b) >>> 0) || 1;
  const random = seededRandom(seed ^ 0x51afd7ed);
  const size = fort < 3 ? 'small' : fort < 6 ? 'medium' : fort < 9 && random() < 0.5 ? 'medium' : 'large';
  const garrison = fort === 1 ? { shield: 1 } : rollGarrison(size, random);
  for (let extra = Math.floor((fort - 5) / 3); extra > 0; extra--) {
    const role = ['shield', 'bomber', 'shaman', 'sapper'][Math.floor(random() * 4)];
    garrison[role] = (garrison[role] || 0) + 1;
  }
  return { size, seed, version: LAYOUT_VERSION, style: 'random', siege: { raid: fort, chest: run.gold, hull: { ...run.hull }, garrison,
    boost: { stone: 1 + 0.15 * boons.stone, blast: 1 + 0.08 * boons.powder, hull: boons.frame, bounty: 1 + 0.6 * boons.bounty } } };
}

// What a fallen fort is worth. The lords who pay for the raid grow stingier.
export const spoilsOf = (run, par) => five(par * Math.max(0.5, 1.02 - 0.045 * run.fort) * (1 + 0.15 * run.boons.spoils));

export function advance(run, { chest, spoils, engines }) {
  const mend = (side) => Math.min(fullHull(run), engines[side].hull + 1);
  return { ...run, fort: run.fort + 1, gold: chest + spoils, hull: { left: mend('left'), right: mend('right') } };
}

// Three different boons, the same three for the same fort of the same raid.
export function offer(run) {
  const random = seededRandom(run.seed ^ Math.imul(run.fort, 0x2545f491)), left = BOONS.slice();
  return Array.from({ length: 3 }, () => left.splice(Math.floor(random() * left.length), 1)[0]);
}

export function take(run, id) {
  const next = { ...run, boons: { ...run.boons, [id]: run.boons[id] + 1 } };
  if (id === 'gold') next.gold += 80;
  if (id === 'frame') next.hull = { left: fullHull(next), right: fullHull(next) };
  return next;
}
