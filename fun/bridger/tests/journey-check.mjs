// Run with: node fun/bridger/tests/journey-check.mjs
// Every Journey level can be won with all three stars, and the mirror and
// move tools only ever produce legal bridges.
import assert from 'node:assert/strict';
import { VEHICLES, MATERIALS, bridgeCost, createSim, key } from '../js/physics.js';
import { buildCost, memberProblem, pairKey, roadDeck, startMembers } from '../js/mission.js';
import { LEVELS, REGIONS, levelMission, starsFor } from '../js/journey.js';
import { award, badgeState } from '../js/badges.js';
import { recordResult, unlocked } from '../js/progress.js';
import { wildMission } from '../js/wild.js';
import { CHOICES, fits, isWorkshop, parseWorkshop, prepareWorkshop, spanLimits, workshopMission, workshopSeed } from '../js/workshop.js';
import { mirrorMember, moveJoint } from '../js/edit.js';

assert.equal(LEVELS.length, 48);
assert.equal(new Set(LEVELS.map((l) => l.name)).size, 48, 'every level has its own name');
for (const id of Object.keys(VEHICLES)) assert.ok(LEVELS.some((l) => l.vehicle === id), `${id} appears in the Journey`);
for (const mat of ['wood', 'steel', 'cable', 'stone']) assert.ok(LEVELS.some((l) => l.materials.includes(mat)));

const legal = (mission, members) => members.every((m, i) => !memberProblem(mission, members.slice(0, i), m));
for (const level of LEVELS) {
  const mission = levelMission(level.index), name = `${level.index + 1} ${level.name}`;
  assert.ok(level.region < REGIONS.length);
  assert.equal(mission.vehicle, level.vehicle);
  const earned = [false, false, false];
  for (const { kind, members } of mission.pool) {
    assert.ok(legal(mission, members), `${name}: ${kind} follows the building rules`);
    assert.ok(buildCost(mission, members) <= mission.budget, `${name}: ${kind} is within budget`);
    const sim = createSim(mission, members);
    assert.ok(sim.run(), `${name}: ${kind} carries the ${level.vehicle}, not ${sim.result}`);
    starsFor(mission, members, sim).forEach((s, i) => { earned[i] ||= s; });
  }
  assert.deepEqual(earned, [true, true, true], `${name}: each star has a proven design`);
  const bare = createSim(mission, startMembers(mission));
  assert.ok(!bare.run(), `${name}: what stands at the start is not enough`);
  assert.equal(buildCost(mission, startMembers(mission)), mission.span * 60, `${name}: only the road is paid for at the start`);
}

// Wild rivers: every hint wins within the budget it is offered for.
const kinds = new Set();
for (let i = 0; i < 80; i++) {
  const seed = `v4-check${i}`, wild = wildMission(['easy', 'medium', 'hard'][i % 3], seed);
  kinds.add(wild.vehicle).add(wild.hazard?.kind ?? 'calm').add(wild.lift ? 'drawbridge' : 'fixed');
  assert.ok(wild.pool.length > 0, `${seed}: has a hint`);
  for (const { kind, members } of wild.pool) {
    assert.ok(bridgeCost(members) <= wild.budget && legal(wild, members), `${seed}: ${kind} is allowed`);
    assert.ok(createSim(wild, members).run(), `${seed}: ${kind} works`);
  }
}
assert.ok(kinds.size >= 12 && kinds.has('drawbridge'), 'wild rivers mix vehicles, weather and drawbridges');

// Old beams on a repair job stay free in pieces, but not once moved or replaced.
const repair = levelMission(30), beam = repair.old[0], half = [(beam.a[0] + beam.b[0]) / 2, (beam.a[1] + beam.b[1]) / 2];
assert.equal(buildCost(repair, [{ ...beam, b: half }, { ...beam, a: half }]), 0);
assert.ok(buildCost(repair, [{ ...beam, mat: 'steel' }]) > 0);
assert.ok(buildCost(repair, [{ ...beam, b: [beam.b[0], beam.b[1] - 1] }]) > 0);

// A drawbridge: closed supports block the ship, and its piston has no use elsewhere.
const harbour = levelMission(36), blocked = createSim(harbour, roadDeck(harbour).concat(harbour.reference.filter((m) => m.mat !== 'road' && m.mat !== 'piston'), { a: [0, -2], b: [1, 0], mat: 'steel' }));
blocked.run();
assert.equal(blocked.result, 'ship', 'a bridge that stays shut stops the ship');
assert.ok(harbour.pool.every((d) => d.members.some((m) => m.mat === 'piston')));
assert.equal(memberProblem(levelMission(8), [], { a: [0, 0], b: [1, 1], mat: 'piston' }), 'material');

// Mirroring twice gives the same member back.
const mission = levelMission(1), truss = mission.pool[0].members;
for (const m of truss) assert.equal(pairKey(mirrorMember(mission, mirrorMember(mission, m))), pairKey(m));

// Moving a joint keeps every member attached to it, or changes nothing.
const joints = new Map(truss.flatMap((m) => [[key(m.a), m.a], [key(m.b), m.b]]));
let moves = 0;
for (const from of joints.values()) {
  for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0], [0, 6]]) {
    const to = [from[0] + dx, from[1] + dy], result = moveJoint(mission, truss, from, to);
    if (result.problem) { assert.equal(result.members, undefined); continue; }
    moves++;
    assert.equal(result.members.length, truss.length);
    assert.ok(legal(mission, result.members), 'a moved joint leaves a legal bridge');
    assert.ok(result.members.every((m, i) => m.mat === truss[i].mat), 'materials and paint order are kept');
  }
  if (from[1] === 0) assert.equal(moveJoint(mission, truss, from, [from[0], 1]).problem, 'deck', 'the road stays put');
}
assert.ok(moves > 0, 'some joints can move');
assert.equal(memberProblem({ ...mission, materials: ['wood'] }, [], { a: [0, 0], b: [1, 1], mat: 'steel' }), 'material');
assert.ok(MATERIALS.stone.tension < MATERIALS.stone.strength, 'stone is weak in tension');
// Boulders: they fall before the traffic, burst on what they hit, and a load
// test on the bridge that survived does not repeat them.
{
  const mission = levelMission(42), { members } = mission.pool[0], sim = createSim(mission, members);
  let bursts = 0;
  while (!sim.result) { sim.step(); bursts += sim.events.filter((e) => e === 'rock').length; if (sim.car.state === 'waiting') assert.ok(sim.time <= sim.start + 0.1); }
  assert.deepEqual([sim.result, bursts, sim.rocks[0].state], ['win', 1, 'burst']);
  const calm = createSim({ ...mission, hazard: null }, members);
  calm.run();
  assert.ok(sim.peakUsage() > calm.peakUsage(), 'the blow is felt');
  assert.equal(createSim(mission, members, mission.vehicle, { load: 2 }).rocks.length, 0);
  assert.notEqual(createSim({ ...mission, hazard: { ...mission.hazard, mass: 2000 } }, members).run(), true, 'a huge rock wrecks it');
}

// Badges: every goal can be met by a bridge that is known to work.
const reached = new Set();
for (const level of LEVELS) {
  const mission = levelMission(level.index);
  for (const { members } of mission.pool) {
    const sim = createSim(mission, members);
    sim.run();
    for (const { id } of award({ mission, members, cost: bridgeCost(members), peak: sim.peakUsage(), own: false, met: [mission.vehicle, ...(mission.hazard ? [mission.hazard.kind] : [])] })) reached.add(id);
  }
}
assert.deepEqual([...reached].sort(), ['arch', 'calm', 'drivers', 'few', 'strings', 'thrift', 'trees', 'weather']);
const extra = { mission: levelMission(0), members: [], cost: Infinity, peak: 1 };
assert.deepEqual(award({ ...extra, days: 2 }), []);
assert.deepEqual([award({ ...extra, days: 3 }), award({ ...extra, own: true }), award({ ...extra, load: 5 }), award({ ...extra, load: 9 })].map((l) => l.map((b) => b.id)), [['streak'], ['maker'], ['strong'], []]);
assert.equal(badgeState().filter((b) => b.earned).length, 11);

for (const [i, vehicle] of CHOICES.vehicle.entries()) {
  const middle = CHOICES.middle[i % 4], weather = [CHOICES.weather[(i + 1) % CHOICES.weather.length], 'calm'].find((w) => fits({ vehicle, middle, weather: w }));
  const river = { vehicle, middle, weather, span: spanLimits({ vehicle, middle })[1], theme: i }, seed = workshopSeed(river, 'abc');
  assert.ok(isWorkshop(seed));
  assert.deepEqual(parseWorkshop(seed), river, `${seed}: the link holds the choices`);
  const own = workshopMission(prepareWorkshop(seed), 'hard');
  assert.equal(own.lift != null, middle === 'ship');
  assert.ok(own.pool.length > 0 && own.pool.every(({ members }) => legal(own, members) && createSim(own, members).run()), `${seed}: every hint works`);
}
for (const seed of ['v5-z60000abc', 'v5-660300abc', 'v5-1z0000abc', 'v5-1']) assert.equal(parseWorkshop(seed), null, `${seed} is no river`);

// A link can lead past the open levels. A river crossed that way stays open.
assert.ok(!unlocked(LEVELS, 40));
recordResult(LEVELS[40].seed, [true, false, false], null);
assert.ok(unlocked(LEVELS, 40) && !unlocked(LEVELS, 39));

console.log('Bridger Journey checks passed: 48 levels, each with proof for all three stars, and 80 wild rivers.');
