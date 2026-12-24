// The Long Raid: what carries over from fort to fort, and what a saved run may hold.
import assert from 'node:assert/strict';
import { FortressSimulation, ENGINE_HULL } from '../simulation.js';
import { BOONS, advance, cleanRaid, offer, raidOrders, spoilsOf, startRaid, take } from '../raid.js';

const stage = (run) => {
  const { size, seed, version, style, siege } = raidOrders(run);
  return new FortressSimulation(size, seed, version, style, siege);
};
const first = startRaid(4242);
const sizes = [];
for (let run = first; run.fort < 13; run = advance(run, { chest: 100, spoils: 100, engines: { left: { hull: 1 }, right: { hull: 4 } } })) {
  const orders = raidOrders(run);
  assert.deepEqual(orders, raidOrders(structuredClone(run)), 'A raid can be put down and picked up');
  sizes.push(orders.size);
  assert.equal(new Set(offer(run)).size, 3);
  assert.deepEqual(offer(run), offer(run));
}
assert.deepEqual(sizes.slice(0, 5), ['small', 'small', 'medium', 'medium', 'medium']);
assert.ok(sizes.slice(8).every((size) => size === 'large'));

// Gold and damage carry over; the crews mend one point of hull on the road.
const second = advance(first, { chest: 120, spoils: 85, engines: { left: { hull: 0 }, right: { hull: ENGINE_HULL } } });
assert.deepEqual([second.fort, second.gold, second.hull], [2, 205, { left: 1, right: ENGINE_HULL }]);
const sim = stage(second);
assert.equal(sim.stats.chest, 205);
assert.deepEqual([sim.engines.left.hull, sim.engines.left.full, sim.engines.right.hull], [1, ENGINE_HULL, ENGINE_HULL]);

for (const { id } of BOONS) assert.equal(take(second, id).boons[id], 1);
assert.equal(take(second, 'gold').gold, second.gold + 80);
assert.deepEqual(take(second, 'frame').hull, { left: ENGINE_HULL + 1, right: ENGINE_HULL + 1 });
assert.ok(spoilsOf(take(second, 'spoils'), 150) > spoilsOf(second, 150));
assert.ok(spoilsOf({ ...second, fort: 12 }, 150) < spoilsOf(second, 150));
const armed = stage(take(take(second, 'stone'), 'bounty'));
assert.equal(armed.boost.stone, 1.15);
armed.spent = 100;
assert.equal(armed.refund(20), 32);

assert.deepEqual(cleanRaid({ best: 7, run: second }), { best: 7, run: second });
for (const bad of [null, 'x', { best: -1, run: {} }, { run: { ...second, gold: 1e9 } }, { run: { ...second, hull: { left: 9, right: 1 } } }, { run: { ...second, boons: {} } }])
  assert.deepEqual(cleanRaid(bad), { best: 0, run: null });
console.log('Fortress raid checks passed: escalation, carried gold and hull, boons, spoils and saved runs.');
