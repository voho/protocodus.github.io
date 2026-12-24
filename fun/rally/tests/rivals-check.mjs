// The target times, rival crews and ghosts must stay true to the driving model.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => id === 'three' ? { url: three, shortCircuit: true } : next(id, context) });
const [{ CARS }, { CONDITIONS, conditionById }, { driveCrew }, { createGhost, decodeTrace, encodeTrace, TRACE }, rivals, { driveRoute }, { createRoute, STAGES }] =
  await Promise.all(['garage', 'conditions', 'crew', 'ghost', 'rivals', 'run', 'stages'].map(name => import(`../${name}.js`)));
const { CREWS, crewLegTime, LEGS, LEVELS, medalFor, medalTimes, newEvent, paceTime, skillFor, standings, validEvent } = rivals;
const stage = STAGES[0], base = createRoute(stage);

for (const reverse of [false, true]) for (const { id } of CONDITIONS) for (const car of CARS) {
  const [gold, silver, bronze] = medalTimes(stage.id, reverse, id, car.id);
  assert.ok(gold.time > 120 && gold.time < silver.time && silver.time < bronze.time, `${id} ${car.id} medals are in order`);
  assert.equal(medalFor(silver.time, [gold, silver, bronze]).id, 'silver');
  assert.equal(medalFor(bronze.time + 1, [gold, silver, bronze]), undefined);
}
assert.ok(paceTime(stage.id, false, 'rain', 'lancia', 0.7) > paceTime(stage.id, false, 'day', 'lancia', 0.7) + 5, 'rain costs time');

// A change to the physics or the road needs a new pace table.
for (const [id, reverse, carId] of [['dusk', false, 'lancia'], ['rain', true, 'subaru']]) {
  const target = medalTimes(stage.id, reverse, id, carId)[1].time;
  const car = CARS.find(c => c.id === carId), route = driveRoute(base, reverse);
  const run = driveCrew({ car, stage, route, condition: conditionById(id), skill: skillFor(stage.id, reverse, id, carId, target) });
  let step;
  do step = run.next(); while (!step.done);
  const { time, trace, finished, recoveries, splits } = step.value;
  assert.ok(finished && !recoveries && splits.length === 3, 'the crew stays on the road');
  assert.ok(Math.abs(time - target) < 3, `rebuild pace-table.js: ${time.toFixed(1)} s against ${target.toFixed(1)} s`);

  const saved = encodeTrace(trace);
  assert.ok(saved.length < 80000, 'a ghost fits in local storage');
  const ghost = createGhost({ trace: decodeTrace(saved), time });
  let last = 0;
  for (let d = 50; d < route.length; d += 50) {
    const t = ghost.timeAt(d);
    assert.ok(t > last, 'the ghost moves forward');
    assert.ok(Math.abs(ghost.at(t).distance - d) < 1, 'time and distance agree');
    last = t;
  }
  assert.ok(ghost.at(time).finished && !ghost.at(time - 1).finished);
}
const jump = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 0, 0, 3, 0, 0, 0, 0, 10]);
assert.equal(jump.length, 2 * TRACE.length);
assert.equal(createGhost({ trace: jump, time: 0.1 }).at(0.02).x, 0, 'a recovered ghost jumps and does not slide');
assert.throws(() => decodeTrace('AAAA'));

const event = newEvent('lancia', 'national', 7);
assert.equal(standings(event, stage.id).length, CREWS.length + 1);
event.times = LEGS.map((_, leg) => Math.min(...CREWS.map((_, crew) => crewLegTime(event, stage.id, crew, leg))) - 1);
assert.ok(standings(event, stage.id)[0].you, 'winning every leg wins the rally');
event.times = event.times.map(time => time + 100);
assert.ok(standings(event, stage.id).at(-1).you);
const totals = LEVELS.map(({ id }) => standings({ ...event, level: id }, stage.id)[0].total);
assert.ok(totals[0] > totals[1] && totals[1] > totals[2], 'each level is faster than the last');
assert.ok(validEvent(event) && !validEvent(null) && !validEvent({ ...event, times: ['x'] }) && !validEvent({ ...event, level: 'none' }));
console.log('Rally rivals checks passed: medals, crews, ghosts and standings.');
