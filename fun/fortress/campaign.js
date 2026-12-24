// The Iron March: twenty-five fixed sieges across the five realms. This module
// holds the roster, the rules for stars and spoils, and the saved progress. It
// touches no page, so the whole campaign can be checked from Node.
import { AMMO } from './simulation.js';

export const REALMS = [
  { theme: 0, name: 'Bramblewatch', line: 'The orcs came over the pass at harvest. Take back the valley.' },
  { theme: 1, name: 'Moonfen', line: 'Something chants in the fen after dark. Their shamans have woken the wards.' },
  { theme: 2, name: 'Cinderstone', line: 'The forges are theirs. Break the walls before the forges arm the horde.' },
  { theme: 3, name: 'Frostpeak', line: 'The high road is shut by snow, steel and glass.' },
  { theme: 4, name: 'Crownfall', line: 'The Warlord sits in the king’s own hall. End the march here.' },
];

// The crew learns each shot at a siege that suits it, and keeps it from then on.
const lessons = { 1: ['small-stone', 'big-stone'], 2: ['small-bomb'], 4: ['fireball'], 6: ['big-bomb'],
  8: ['scatter-shot'], 11: ['frost-orb'], 14: ['siege-bomb'], 18: ['magic-bomb'] };
const foeLessons = { 3: 'shield', 5: 'bomber', 7: 'shaman', 9: 'balloon', 10: 'warlord', 12: 'sapper', 15: 'ogre' };

export const FOES = {
  shield: { name: 'Shieldbearer', tip: 'His shield soaks up the first blow. Hit him twice, or drop the roof on him and hit him again.' },
  bomber: { name: 'Bombardier', tip: 'He lobs fire pots at your catapults. Lose both and the siege is lost. Take him first, or shoot the pots down.' },
  shaman: { name: 'Shaman', tip: 'His ward burns up three small stones before it breaks. Frost shatters it, a falling floor ignores it, and it dies with his last warrior.' },
  sapper: { name: 'Sapper', tip: 'He runs at your catapult with a lit keg worth two pots. Lead your shot, or blow him up beside his own walls.' },
  ogre: { name: 'Ogre', tip: 'He must fall too. Every hit wears him down, frost doubles it, and a blow in mid-throw makes him drop his boulder.' },
  balloon: { name: 'Powder balloon', tip: 'Two kegs hang under its basket. Hole the cloth while it drifts over the roofs, and the delivery is yours.' },
  warlord: { name: 'Warlord', tip: 'Two layers of plate, and his sentries reload faster while he stands.' },
};

const roster = [
  // Bramblewatch
  ['Harvest Gate', 'small', 'gatehouse', 'day', 'clear', 9, 'wood', {}, 'Timber and thatch. Knock out a post and let the weight do the work.'],
  ['The Toll House', 'small', 'curtain-keep', 'day', 'clear', -11, 'mixed', {}, 'Red barrels hold powder. One spark clears a floor.'],
  ['Miller’s Bridge', 'small', 'linked-towers', 'dawn', 'clear', 13, 'stone', { shield: 1 }, 'Two towers lean on one gallery.'],
  ['Thornwall', 'small', 'pillar-hall', 'dusk', 'clear', -8, 'wood', { shield: 1 }, 'Dry oak from cellar to roof. Bring fire.'],
  ['Bramble Keep', 'medium', 'citadel', 'day', 'clear', 10, 'mixed', { shield: 1, bomber: 1 }, 'The captain of the valley throws back what you send him.'],
  // Moonfen
  ['Fenwatch', 'small', 'spire', 'night', 'clear', -14, 'stone', { bomber: 1 }, 'A single tall tower over black water.'],
  ['The Chanting House', 'small', 'stair-tower', 'night', 'clear', 8, 'wood', { shaman: 1 }, 'Violet light behind the shutters. That is a ward.'],
  ['Willow Locks', 'medium', 'linked-towers', 'dusk', 'rain', 12, 'mixed', { shaman: 1, shield: 1 }, 'Rain drowns fires in the open. Roofs keep them alive.'],
  ['Drowned Abbey', 'medium', 'pillar-hall', 'night', 'rain', -16, 'stone', { shaman: 1, bomber: 1, balloon: 1 }, 'Tall columns, heavy lintels, and a delivery due from above.'],
  ['Moonfen Hold', 'medium', 'gatehouse', 'night', 'clear', 9, 'mixed', { warlord: 1, shaman: 1, shield: 1 }, 'The first of the warlords has seen your fires.'],
  // Cinderstone
  ['Slag Row', 'medium', 'curtain-keep', 'dusk', 'clear', 15, 'steel', { shield: 2 }, 'Steel bends before it breaks. Freeze it and it does neither.'],
  ['The Bellows', 'medium', 'stair-tower', 'dawn', 'clear', -10, 'wood', { bomber: 1, sapper: 1 }, 'One stair, a great deal of powder, and someone willing to carry it to you.'],
  ['Ember Bridge', 'medium', 'linked-towers', 'night', 'clear', 18, 'steel', { shaman: 1, shield: 2 }, 'Steel legs, stone feet.'],
  ['Basalt Crown', 'medium', 'spire', 'dusk', 'clear', -20, 'stone', { shaman: 1, bomber: 1, shield: 1 }, 'Heavy work. The dwarves have sent you a heavier charge.'],
  ['Cinderstone Forge', 'large', 'citadel', 'dusk', 'clear', 11, 'mixed', { warlord: 1, shield: 2, bomber: 1, ogre: 1 }, 'The forge itself. Bring down the hall and the fires go with it.'],
  // Frostpeak
  ['Icefall Post', 'medium', 'gatehouse', 'dawn', 'snow', -13, 'glass', { shield: 1, bomber: 1 }, 'Glass walls, thin air.'],
  ['The Mirror Stair', 'medium', 'stair-tower', 'day', 'snow', 17, 'glass', { shaman: 2, balloon: 1 }, 'Two wards overlap on the stair.'],
  ['Avalanche Gate', 'large', 'curtain-keep', 'day', 'clear', -9, 'mixed', { bomber: 1, shield: 2, sapper: 2 }, 'A long wall and a short temper behind it.'],
  ['Whiteout', 'medium', 'pillar-hall', 'night', 'snow', 21, 'stone', { shaman: 1, shield: 2, bomber: 1 }, 'Mind the wind. It has opinions tonight.'],
  ['Frostpeak Bastion', 'large', 'gatehouse', 'dawn', 'snow', -15, 'mixed', { warlord: 1, shaman: 1, shield: 2, ogre: 1 }, 'Nobody has taken the Bastion from below. Start from below.'],
  // Crownfall
  ['Aqueduct Ward', 'large', 'linked-towers', 'day', 'clear', 12, 'stone', { shield: 3, bomber: 1, sapper: 2 }, 'The last road into the kingdom runs under these arches.'],
  ['Goldleaf Court', 'large', 'curtain-keep', 'dusk', 'rain', -18, 'glass', { shaman: 2, shield: 2, balloon: 1 }, 'A pleasure palace. Not for much longer.'],
  ['Stormspire', 'large', 'spire', 'night', 'storm', 14, 'mixed', { shaman: 1, bomber: 2, shield: 2 }, 'Gusts will take a high shot and put it where they please.'],
  ['King’s Stair', 'large', 'stair-tower', 'dawn', 'clear', -12, 'steel', { warlord: 1, shaman: 2, bomber: 1, shield: 2, sapper: 2 }, 'One more door between you and the throne.'],
  ['Crownfall Citadel', 'large', 'citadel', 'dusk', 'storm', 16, 'mixed', { warlord: 2, shaman: 2, bomber: 1, shield: 3, sapper: 1, ogre: 1 }, 'All of them. All at once. Bring the house down.'],
];

// [seed, gold for three stars, gold for two stars, gold in the chest], measured
// by playing every siege many times over with tests/campaign-balance.mjs.
const balance = [
  [7919, 70, 110, 250],
  [15838, 110, 190, 250],
  [23757, 90, 110, 250],
  [31676, 150, 195, 350],
  [39595, 190, 280, 500],
  [47514, 50, 80, 250],
  [55433, 60, 90, 250],
  [63352, 160, 250, 480],
  [176000, 280, 400, 1090],
  [183919, 440, 700, 1200],
  [87109, 210, 330, 660],
  [95028, 185, 240, 470],
  [102947, 410, 500, 890],
  [110866, 290, 450, 1090],
  [328243, 590, 840, 1570],
  [126704, 245, 340, 730],
  [134623, 145, 270, 590],
  [142542, 415, 530, 970],
  [255190, 415, 505, 1270],
  [158380, 650, 780, 1730],
  [166299, 335, 560, 1310],
  [278947, 235, 475, 1480],
  [182137, 420, 650, 1500],
  [608972, 650, 840, 1640],
  [197975, 650, 1050, 1750],
];

// An oath is an extra way to win a siege, for honor and a seal on the map.
const won = (sim) => sim.orders.filter((order) => order.ammo && order.time <= sim.wonAt);
const OATHS = {
  stones: { text: () => 'win with stones alone', kept: (sim) => won(sim).every(({ ammo }) => ammo.endsWith('stone')) },
  bombless: { text: () => 'win without a single bomb', kept: (sim) => won(sim).every(({ ammo }) => !ammo.endsWith('bomb')) },
  shots: { text: (n) => `win with ${n} shots or fewer`, kept: (sim, n) => won(sim).length <= n },
  quick: { text: (n) => `win within ${n} seconds of your first shot`, kept: (sim, n) => sim.wonAt <= n },
  crew: { text: (side) => `win with the ${side} catapult alone`, kept: (sim, side) => won(sim).every((order) => order.side === side) },
  whole: { text: () => 'win without a scratch on either catapult', kept: (sim) => Object.values(sim.engines).every(({ hull, full }) => hull === full) },
  loot: { text: () => 'break every strongbox before the last orc falls', kept: (sim) => !sim.strongboxesLeft },
};
const oaths = [
  ['shots', 4], ['stones'], ['quick', 25], ['crew', 'left'], ['whole'],
  ['stones'], ['quick', 30], ['loot'], ['bombless'], ['shots', 10],
  ['stones'], ['whole'], ['crew', 'right'], ['shots', 11], ['loot'],
  ['bombless'], ['shots', 7], ['whole'], ['quick', 60], ['crew', 'right'],
  ['loot'], ['shots', 12], ['bombless'], ['whole'], ['quick', 90],
];

export const SIEGES = roster.map(([name, size, style, phase, weather, wind, profile, garrison, brief], index) => {
  const number = index + 1, realm = Math.floor(index / 5);
  const ammo = Object.entries(lessons).flatMap(([at, ids]) => (at <= number ? ids : []));
  const [seed, three, two, chest] = balance[index];
  return { number, realm, name, size, style, seed, brief, ammo, newAmmo: lessons[number] ?? [], newFoe: foeLessons[number],
    stars: [chest, two, three], chest, oath: oaths[index],
    rules: { theme: REALMS[realm].theme, phase, weather, wind, profile, garrison, par: two } };
});

export const UPGRADES = [
  { id: 'purse', name: 'Quartermaster', effect: '+10% gold in every war chest', costs: [3, 5, 7] },
  { id: 'stone', name: 'Iron-bound stones', effect: '+12% weight for stones and Scatter shot', costs: [3, 5, 8] },
  { id: 'powder', name: 'Dwarven powder', effect: '+6% blast radius for every bomb', costs: [4, 6, 9] },
  { id: 'frame', name: 'Braced frames', effect: '+1 hull for both catapults', costs: [3, 6] },
];

export const starsFor = (siege, spent) => siege.stars.filter((limit) => spent <= limit).length || 1;

export const oathText = ({ oath: [kind, limit] }) => OATHS[kind].text(limit);
export const oathKept = ({ oath: [kind, limit] }, sim) => OATHS[kind].kept(sim, limit);

export function cleanProgress(saved) {
  const progress = { stars: {}, best: {}, bought: {}, oaths: {} };
  if (!saved || typeof saved !== 'object') return progress;
  for (const { number } of SIEGES) {
    const stars = saved.stars?.[number], best = saved.best?.[number];
    if (Number.isInteger(stars) && stars >= 1 && stars <= 3) progress.stars[number] = stars;
    if (Number.isInteger(best) && best > 0) progress.best[number] = best;
    if (saved.oaths?.[number] === true && progress.stars[number]) progress.oaths[number] = true;
  }
  for (const { id, costs } of UPGRADES) {
    const level = saved.bought?.[id];
    if (Number.isInteger(level) && level > 0) progress.bought[id] = Math.min(level, costs.length);
  }
  // A save edited or merged past what its stars can pay for starts the shop over.
  if (starsLeft(progress) < 0) progress.bought = {};
  return progress;
}

export const starsWon = (progress) => Object.values(progress.stars).reduce((sum, n) => sum + n, 0);
export function starsLeft(progress) {
  return starsWon(progress) - UPGRADES.reduce((sum, { id, costs }) =>
    sum + costs.slice(0, progress.bought[id] || 0).reduce((a, b) => a + b, 0), 0);
}
export const isOpen = (progress, number) => number === 1 || Boolean(progress.stars[number - 1]);
export const nextSiege = (progress) => SIEGES.find(({ number }) => !progress.stars[number]) ?? SIEGES.at(-1);

export function buy(progress, id) {
  const upgrade = UPGRADES.find((u) => u.id === id), level = progress.bought[id] || 0;
  const cost = upgrade?.costs[level];
  if (!cost || starsLeft(progress) < cost) return false;
  progress.bought[id] = level + 1;
  return true;
}

export function recordWin(progress, siege, spent, oath = false) {
  const stars = starsFor(siege, spent), before = progress.stars[siege.number] || 0;
  progress.stars[siege.number] = Math.max(stars, before);
  const best = progress.best[siege.number], sealed = oath && !progress.oaths[siege.number];
  if (oath) progress.oaths[siege.number] = true;
  progress.best[siege.number] = Math.min(best ?? Infinity, spent);
  return { stars, gained: Math.max(0, stars - before), record: best === undefined || spent < best, oath, sealed };
}

// The arguments a simulation needs to stage a siege with the crew's upgrades.
export function siegeRules(siege, progress = cleanProgress()) {
  const { purse = 0, stone = 0, powder = 0, frame = 0 } = progress.bought;
  return { ...siege.rules, march: siege.number, ammo: siege.ammo, chest: 5 * Math.round(siege.chest * (1 + 0.1 * purse) / 5),
    boost: { stone: 1 + 0.12 * stone, blast: 1 + 0.06 * powder, hull: frame } };
}

export const ammoOf = (id) => AMMO.find((ammo) => ammo.id === id);
