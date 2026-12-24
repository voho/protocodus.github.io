// The trades of the garrison: shields, wards, fire pots and plate, and the two
// shots made to answer them.
import assert from 'node:assert/strict';
import { FortressSimulation, generateLevel } from '../simulation.js';
import { WARD_RADIUS } from '../garrison.js';

const field = (garrison, rules = {}) => new FortressSimulation('medium', 5, 4, 'gatehouse',
  { phase: 'day', weather: 'clear', wind: 0, garrison, ...rules });
const find = (sim, role) => Array.from(sim.guards).find((guard) => guard.role === role);
function run(sim, seconds, until = () => false) {
  const events = [];
  for (let i = 0; i < seconds * 60 && !until(events); i++) {
    sim.update(1 / 60);
    events.push(...sim.drainEvents());
  }
  return events;
}
const seen = (events, type) => events.filter((e) => e.type === type).length;

// Old links keep their old garrison.
for (const version of [1, 2, 3]) {
  const old = new FortressSimulation('large', 9, version);
  assert.ok(Array.from(old.guards).every((guard) => !guard.role), 'Plans before the fourth have sentries only');
}
assert.ok(Array.from(new FortressSimulation('large', 9, 4).guards).some((guard) => guard.role === 'warlord'));

// One blow for the shield, the next for the orc.
const shields = field({ shield: 1 });
const bearer = find(shields, 'shield');
shields.faint(bearer);
assert.ok(!bearer.fainted && bearer.armor === 0);
shields.faint(bearer);
assert.ok(bearer.fainted);
assert.deepEqual(shields.drainEvents().map((e) => e.type).filter((t) => t !== 'feat'), ['armor-break', 'faint']);

// A ward burns up light stones until it breaks, returns later, and dies when
// only shamans are left.
const wards = field({ shaman: 1 });
const shaman = find(wards, 'shaman');
assert.ok(shaman.ward.up);
const { x, y } = shaman.body.position;
assert.equal(wards.garrison.wardOver({ x, y }, { x: x - 400, y }), shaman);
assert.equal(wards.garrison.wardOver({ x, y }, { x: x - 10, y }), undefined, 'A blast inside the dome meets no ward');
wards.fire('small-stone', 40, 10);
run(wards, 0.1);
wards.freezeAt({ x: x + WARD_RADIUS + 60, y }, 104);
assert.equal(shaman.ward.up, false, 'Frost reaches through a wall and shatters a ward');
run(wards, 26, () => shaman.ward.up);
assert.ok(shaman.fainted || shaman.ward.up, 'A living shaman raises his ward again');
for (const guard of Array.from(wards.guards)) if (guard !== shaman) wards.faint(guard, true);
run(wards, 0.2);
assert.ok(shaman.fainted || !shaman.ward.up, 'A ward dies with the last warrior');

// A bombardier wrecks an idle crew's engine, the other crew takes over, and
// losing both ends the siege.
const raid = field({ bomber: 3 });
raid.fire('small-stone', 40, 10);
const before = raid.engines.left.full;
let events = run(raid, 90, () => raid.engines.left.hull < before);
assert.ok(seen(events, 'pot-windup') && seen(events, 'pot-throw') && seen(events, 'engine-hit'), 'Pots are announced, thrown and land');
while (raid.engines.left.hull) raid.damageEngine('left');
run(raid, 0.1);
assert.equal(raid.side, 'right');
assert.equal(raid.selectSide('left'), false, 'Nobody can aim a wreck');
while (raid.engines.right.hull) raid.damageEngine('right');
assert.equal(raid.lost, 'engines');
assert.equal(raid.fire('small-stone', 40, 60), false);

// Frost pins a guard, then the wall around him breaks more easily.
const cold = field({ warlord: 1 });
const lord = find(cold, 'warlord');
cold.fire('small-stone', 40, 10);
run(cold, 0.1);
cold.freezeAt({ x: lord.body.position.x, y: lord.body.position.y }, 104);
assert.ok(cold.isFrozen(lord));
assert.ok(Array.from(cold.entities.values()).some((e) => e.kind === 'block' && cold.isFrozen(e)));
run(cold, 12);
assert.ok(lord.fainted || !cold.isFrozen(lord), 'The thaw comes');

// The net opens into seven stones, once, for the price of one shot.
const net = field({});
assert.ok(net.fire('scatter-shot', 55, 70));
const spent = net.spent;
run(net, 0.5);
assert.ok(net.detonateRemote());
assert.equal(Array.from(net.projectiles).length, 7);
assert.equal(net.spent, spent);
assert.equal(net.detonateRemote(), false);

// A strongbox pays back part of what was spent, once, and never after the fort falls.
for (const [size, count] of [['small', 1], ['medium', 1], ['large', 2]])
  for (const seed of [3, 11, 77]) {
    const { sections: [keep] } = generateLevel(size, seed);
    assert.equal(keep.strongboxes.length, count);
    for (const [bay, row] of keep.strongboxes)
      assert.ok(![...keep.orcs, ...keep.barrels].some(([c, r]) => c === bay && r === row), 'Each strongbox has a room of its own');
  }
assert.equal(generateLevel('large', 11, { version: 3 }).sections[0].strongboxes.length, 0);
const vault = new FortressSimulation('small', 11);
const boxes = () => vault.bodies.filter((e) => e.kind === 'strongbox');
assert.ok(vault.fire('small-bomb', 45, 60));
const paid = vault.spent;
const [box] = boxes();
vault.explode(vault.add('barrel', 'barrel', box.x - 26, box.y, 16, 20, 'powder'));
const looted = run(vault, 0.1).filter((e) => e.type === 'loot');
assert.equal(boxes().length, 0);
assert.deepEqual(looted.map((e) => e.gold), [Math.min(20, paid)]);
assert.equal(vault.spent, paid - looted[0].gold);

// A sapper who arrives costs the engine two hull; one shot down pays a bounty.
const runner = (rules) => {
  const sim = field({ sapper: 1 }, rules);
  assert.ok(sim.fire('small-stone', 80, 25));
  run(sim, 12, () => sim.sappers.length > 0);
  assert.equal(sim.sappers.length, 1);
  return sim;
};
const slow = runner();
const { left: engine } = slow.engines;
const guards = slow.orcsTotal;
run(slow, 25, () => !slow.sappers.length);
assert.equal(engine.hull, engine.full - 2);
assert.equal(slow.orcsTotal, guards, 'A sapper is never one of the orcs to beat');
run(slow, 30);
assert.equal(engine.hull, engine.full - 2, 'One sapper runs once');

const quick = runner();
run(quick, 4);
const [sapper] = quick.sappers, halted = sapper.x;
quick.freezeAt({ x: sapper.x, y: sapper.y }, 60);
run(quick, 1);
assert.equal(sapper.x, halted, 'Frost stops him in his tracks');
quick.spent = 50;
quick.garrison.absorbBlast({ x: sapper.x, y: sapper.y }, 40);
const blown = run(quick, 0.1);
assert.equal(quick.sappers.length, 0);
assert.equal(quick.spent, 40);
assert.ok(blown.some((e) => e.type === 'explosion' && e.material === 'barrel'), 'His keg goes off where he falls');
assert.equal(quick.engines.left.hull, quick.engines.left.full);

// The ogre counts among the orcs to beat, throws at an engine, and wears down.
const lair = (rules) => {
  const sim = field({ ogre: 1 }, rules);
  assert.equal(sim.orcsTotal, sim.guards.size + 1);
  assert.ok(sim.fire('small-stone', 80, 25));
  return sim;
};
const calm = lair(), giant = calm.ogre;
const start = giant.x;
run(calm, 12);
assert.ok((giant.x - start) * giant.dir > 10, 'He trudges toward the catapult');
assert.ok(giant.threwAt > 0 && Object.values(calm.engines).some(({ hull, full }) => hull < full) || calm.firePots.some((pot) => pot.boulder),
  'His boulders reach the engine');

const duel = lair(), foe = duel.ogre;
run(duel, 4, () => foe.windupAt !== undefined);
run(duel, 5, () => foe.windupAt !== undefined);
assert.notEqual(foe.windupAt, undefined);
foe.blast({ x: foe.x + 20, y: foe.y - 30 }, 60);
assert.equal(foe.health, foe.full - 2);
assert.equal(foe.windupAt, undefined, 'A blow costs him the boulder');
const standing = duel.orcsRemaining;
duel.freezeAt({ x: foe.x, y: foe.y }, 60);
foe.blast({ x: foe.x + 20, y: foe.y - 30 }, 60);
assert.equal(foe.health, foe.full - 6, 'Frost doubles the blow');
assert.equal(duel.orcsRemaining, standing - 1);
foe.blast({ x: foe.x, y: foe.y - 30 }, 60);
assert.equal(duel.orcsRemaining, standing - 1, 'He falls once');
assert.ok(run(duel, 0.1).some((e) => e.type === 'faint' && e.role === 'ogre'));

const stoned = lair(), target = stoned.ogre;
run(stoned, 0.5);
stoned.selectSide(target.side);
const throwAt = stoned.aimForPoint('big-stone', target.x, target.y - 30);
assert.ok(stoned.fire('big-stone', throwAt.angle, throwAt.power));
run(stoned, 4, () => target.health < target.full);
assert.equal(target.health, target.full - 2, 'A big stone lands two blows');

// Both of them come out on the side of the catapult they are after.
for (const seed of [5, 6]) {
  const rules = { phase: 'day', weather: 'clear', wind: 0, garrison: { ogre: 1, sapper: 1 } };
  const sim = new FortressSimulation('medium', seed, 4, 'gatehouse', rules);
  const [keep] = sim.level.sections;
  const { ogre } = sim;
  assert.ok(ogre.side === 'left' ? ogre.x < keep.left : ogre.x > keep.right);
  if (seed === 6) sim.selectSide('right');
  assert.ok(sim.fire('small-stone', 80, 25));
  run(sim, 12, () => sim.sappers.length > 0);
  run(sim, 2);
  const [runner] = sim.sappers;
  assert.equal(runner.side, seed === 6 ? 'right' : 'left');
  assert.ok(seed === 6 ? runner.x > keep.right : runner.x < keep.left);
}

// In a ruined fort the last orc gives up, and he is not felled a second time.
const ruin = field({ shield: 1 }), [survivor] = ruin.guards;
assert.ok(ruin.fire('small-stone', 40, 10));
for (const guard of Array.from(ruin.guards)) if (guard !== survivor) ruin.faint(guard, true);
assert.equal(seen(run(ruin, 8), 'yield'), 0, 'He stands his ground while the walls do');
ruin.lostWeight = ruin.totalWeight * 0.7;
assert.equal(seen(run(ruin, 8), 'yield'), 1);
assert.equal(ruin.orcsRemaining, 0);
ruin.faint(survivor);
assert.ok(!survivor.fainted && ruin.orcsRemaining === 0 && ruin.winningCost > 0);
const proud = field({ warlord: 1 });
assert.ok(proud.fire('small-stone', 40, 10));
for (const guard of Array.from(proud.guards)) if (guard.role !== 'warlord') proud.faint(guard, true);
proud.lostWeight = proud.totalWeight * 0.7;
assert.equal(seen(run(proud, 8), 'yield'), 0, 'A warlord never gives up');

// The balloon drops its kegs where it is hit, once, and leaves the headcount alone.
const sky = field({ balloon: 1 }), { balloon } = sky, [below] = sky.level.sections;
assert.equal(sky.orcsTotal, sky.guards.size);
assert.ok(balloon.x < below.left || balloon.x > below.right, 'It starts clear of the roofs');
assert.ok(sky.fire('small-stone', 80, 25));
run(sky, 20, () => Math.abs(balloon.x - below.center) < 20);
const powder = () => sky.bodies.filter((e) => e.kind === 'barrel').length, kegs = powder(), tall = sky.level.sections[0].skyline;
assert.ok(balloon.y - 62 > tall, 'The view leaves room for it');
balloon.blast({ x: balloon.x, y: balloon.y - 62 }, 60);
balloon.blast({ x: balloon.x, y: balloon.y - 62 }, 60);
assert.equal(powder(), kegs + 2);
const drop = run(sky, 3);
assert.equal(drop.filter((e) => e.type === 'balloon-pop').length, 1);
assert.ok(drop.filter((e) => e.type === 'explosion').length >= 2, 'Both kegs go off');
const pierced = field({ balloon: 1 });
assert.ok(pierced.fire('small-stone', 80, 25));
run(pierced, 0.5);
const mark = pierced.balloon, near = mark.x < pierced.level.sections[0].center ? 'left' : 'right';
pierced.selectSide(near);
const shotAt = pierced.aimForPoint('small-stone', mark.x + mark.vx, mark.y - 62);
assert.ok(pierced.fire('small-stone', shotAt.angle, shotAt.power));
run(pierced, 4, () => mark.poppedAt !== undefined);
assert.notEqual(mark.poppedAt, undefined, 'A stone holes the cloth');
console.log('Fortress garrison checks passed: shields, wards, fire pots, frost, Scatter shot, strongboxes, sappers, the ogre and the balloon.');
