// The Iron March: every siege can be staged as written, stars and spending add
// up, and a damaged save never breaks the campaign.
import assert from 'node:assert/strict';
import { AMMO, FortressSimulation } from '../simulation.js';
import { REALMS, SIEGES, UPGRADES, buy, cleanProgress, isOpen, nextSiege, oathKept, oathText, recordWin, siegeRules, starsFor, starsLeft, starsWon } from '../campaign.js';

assert.equal(SIEGES.length, 25);
for (const siege of SIEGES) {
  const rules = siegeRules(siege);
  const sim = stage(siege, rules), again = stage(siege, rules);
  assert.deepEqual([...sim.guards].map(({ x, role }) => [x, role]), [...again.guards].map(({ x, role }) => [x, role]));
  assert.equal(sim.level.phase, siege.rules.phase);
  assert.equal(sim.level.weather, siege.rules.weather);
  assert.equal(sim.level.wind, siege.rules.wind);
  assert.equal(sim.themeIndex, REALMS[siege.realm].theme);
  const posted = {};
  for (const { role } of sim.guards) if (role) posted[role] = (posted[role] ?? 0) + 1;
  // Sappers wait inside the gate, an ogre stands on his own feet, and a balloon has none.
  const { sapper, ogre, balloon, ...garrison } = siege.rules.garrison;
  assert.equal(Boolean(sim.ogre), Boolean(ogre));
  assert.deepEqual(posted, garrison, siege.name + ' posts the garrison its card shows');
  assert.ok(sim.bodies.every((e) => e.kind !== 'block' || Math.abs(e.angle) < 0.06), siege.name + ' stands upright before the first shot');
  const [chest, two, three] = siege.stars;
  assert.ok(three < two && two < chest, siege.name + ' has star limits in order');
  assert.ok(chest >= 5 * AMMO[1].cost);
}
function stage({ size, seed, style }, rules) { return new FortressSimulation(size, seed, 4, style, rules); }

// A big keep takes more than one lucky stone. This one shook apart on a false
// overload once a chip off its outer wall tipped the pillars.
const aqueduct = SIEGES[20], keep = stage(aqueduct, siegeRules(aqueduct));
const pebble = keep.aimForPoint('small-stone', 662, 300);
assert.ok(keep.fire('small-stone', pebble.angle, pebble.power));
for (let i = 0; i < 6 * 30; i++) keep.update(1 / 30);
assert.ok(keep.orcsRemaining > keep.orcsTotal - 4, 'A small stone does not topple the whole keep');

// Only the shots a siege has taught can be bought, and only while gold lasts.
const [gate] = SIEGES;
const siege = stage(gate, { ...siegeRules(gate), chest: 25 });
assert.ok(siege.fire('small-stone', 40, 60));
siege.update(0.125); siege.update(0.125); siege.update(0.125);
assert.equal(siege.fire('big-stone', 40, 60), false, 'The chest holds 15 gold, a big stone costs 22');
assert.ok(siege.fire('small-stone', 40, 10));
for (let i = 0; i < 40 * 30 && !siege.lost; i++) siege.update(1 / 30);
assert.equal(siege.lost, 'chest', 'An empty chest ends the siege once the last shot has played out');

const progress = cleanProgress();
assert.ok(isOpen(progress, 1) && !isOpen(progress, 2));
assert.equal(nextSiege(progress), gate);
assert.deepEqual(recordWin(progress, gate, gate.stars[1]), { stars: 2, gained: 2, record: true, oath: false, sealed: false });
assert.deepEqual(recordWin(progress, gate, gate.stars[0]), { stars: 1, gained: 0, record: false, oath: false, sealed: false }, 'A worse win takes nothing away');
assert.deepEqual(recordWin(progress, gate, gate.stars[2]), { stars: 3, gained: 1, record: true, oath: false, sealed: false });
assert.deepEqual(recordWin(progress, gate, 200, true), { stars: 1, gained: 0, record: false, oath: true, sealed: true }, 'An oath can be kept in a costly win');
assert.equal(recordWin(progress, gate, 200).sealed, false);
assert.deepEqual(cleanProgress({ ...progress, oaths: { 1: true, 2: true } }).oaths, { 1: true }, 'No oath without a win');

// Each kind of oath looks at what the crews did up to the last orc.
const deed = (over = {}) => ({ orders: [{ ammo: 'big-stone', side: 'left', time: 0 }, { ammo: 'small-bomb', side: 'left', time: 5 }, { detonate: true },
  { ammo: 'fireball', side: 'right', time: 40 }], wonAt: 20, engines: { left: { hull: 4, full: 4 }, right: { hull: 3, full: 4 } }, strongboxesLeft: 0, ...over });
const swear = (oath, over) => oathKept({ oath }, deed(over));
assert.ok(!swear(['stones']) && swear(['stones'], { wonAt: 4 }), 'Shots after the last orc do not count');
assert.ok(!swear(['bombless']) && swear(['bombless'], { wonAt: 4 }));
assert.ok(swear(['shots', 2]) && !swear(['shots', 1]));
assert.ok(swear(['quick', 20]) && !swear(['quick', 19]));
assert.ok(swear(['crew', 'left']) && !swear(['crew', 'right']) && !swear(['crew', 'left'], { wonAt: 50 }));
assert.ok(!swear(['whole']) && swear(['whole'], { engines: { left: { hull: 5, full: 5 }, right: { hull: 5, full: 5 } } }));
assert.ok(swear(['loot']) && !swear(['loot'], { strongboxesLeft: 1 }));
for (const siege of SIEGES) assert.match(oathText(siege), /^(win|break) .+[a-z]$/);

assert.equal(starsWon(progress), 3);
assert.equal(nextSiege(progress).number, 2);
assert.equal(starsFor(gate, 1e6), 1, 'Bounties can stretch a chest, and a win is still a win');
assert.ok(buy(progress, 'purse'));
assert.equal(starsLeft(progress), 0);
assert.equal(buy(progress, 'stone'), false);
assert.ok(siegeRules(gate, progress).chest > gate.chest);

for (const broken of [null, 'x', 7, [], { stars: null, bought: 3 }, { stars: { 1: 9, 2: 'a', 99: 3 }, best: { 1: -4 } }]) {
  assert.deepEqual(cleanProgress(broken), { stars: {}, best: {}, bought: {}, oaths: {} });
}
assert.deepEqual(cleanProgress({ stars: { 1: 3 }, bought: { frame: 2 } }).bought, {}, 'Upgrades nobody paid for are returned');
const everything = cleanProgress({ stars: Object.fromEntries(SIEGES.map(({ number }) => [number, 3])),
  bought: Object.fromEntries(UPGRADES.map(({ id }) => [id, 99])) });
assert.ok(starsLeft(everything) >= 0, 'A perfect march pays for the whole workshop');
console.log('Fortress campaign checks passed: 25 sieges, stars, chest, workshop and saved progress.');
