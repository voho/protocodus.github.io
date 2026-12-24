// The target times, rival crews and ghosts must stay true to the driving model.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => id === 'three' ? { url: three, shortCircuit: true } : next(id, context) });
const [{ CARS }, { CONDITIONS, conditionById }, { driveCrew }, { createGhost, decodeTrace, encodeTrace, TRACE }, rivals, { driveRoute }, { createRoute, STAGES }] =
  await Promise.all(['garage', 'conditions', 'crew', 'ghost', 'rivals', 'run', 'stages'].map(name => import(`../${name}.js`)));
const { CREWS, crewLegTime, LEGS, LEVELS, medalFor, medalTimes, newEvent, paceTime, skillFor, standings, validEvent } = rivals;
const bases = new Map(STAGES.map(stage => [stage.id, createRoute(stage)]));

for (const stage of STAGES) for (const reverse of [false, true]) for (const { id } of CONDITIONS) for (const car of CARS) {
  const [gold, silver, bronze] = medalTimes(stage.id, reverse, id, car.id);
  assert.ok(gold.time > 120 && gold.time < silver.time && silver.time < bronze.time, `${id} ${car.id} medals are in order`);
  assert.equal(medalFor(silver.time, [gold, silver, bronze]).id, 'silver');
  assert.equal(medalFor(bronze.time + 1, [gold, silver, bronze]), undefined);
}
for (const { id } of STAGES) {
  assert.ok(paceTime(id, false, 'rain', 'lancia', 0.7) > paceTime(id, false, 'day', 'lancia', 0.7) + 5, 'rain costs time');
  assert.ok(paceTime(id, false, 'snow', 'lancia', 0.7) > paceTime(id, false, 'rain', 'lancia', 0.7), 'snow costs more than rain');
}

// A change to the physics or the road needs a new pace table.
for (const [stageId, id, reverse, carId] of [
  ['czech', 'dusk', false, 'lancia'], ['czech', 'rain', true, 'subaru'], ['czech', 'snow', false, 'audi'],
  ['trosky', 'day', false, 'audi'], ['trosky', 'rain', true, 'lancia'],
]) {
  const stage = STAGES.find(({ id }) => id === stageId), base = bases.get(stageId);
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

assert.ok(LEGS.every(leg => bases.has(leg.stage)), 'every leg has a stage');
const event = newEvent('lancia', 'national', 7);
assert.equal(standings(event).length, CREWS.length + 1);
event.times = LEGS.map((_, leg) => Math.min(...CREWS.map((_, crew) => crewLegTime(event, crew, leg))) - 1);
assert.ok(standings(event)[0].you, 'winning every leg wins the rally');
event.times = event.times.map(time => time + 100);
assert.ok(standings(event).at(-1).you);
const totals = LEVELS.map(({ id }) => standings({ ...event, level: id })[0].total);
assert.ok(totals[0] > totals[1] && totals[1] > totals[2], 'each level is faster than the last');
assert.ok(validEvent(event) && !validEvent(null) && !validEvent({ ...event, times: ['x'] }) && !validEvent({ ...event, level: 'none' }));
// The replay repeats the run from its pedals, including a recovery.
{
  const { createVehicle, resetVehicle, stepVehicle } = await import('../physics.js');
  const { createRecorder, createReplay } = await import('../replay.js');
  const stage = STAGES[0], base = bases.get(stage.id);
  const car = CARS[0], condition = conditionById('rain'), record = createRecorder();
  const state = createVehicle(car, stage, base, condition), input = {};
  for (let i = 0; i < 120 * 14; i++) {
    if (i === 900) {
      record.recover(60);
      resetVehicle(state, base, 60, car.mass);
    }
    Object.assign(input, { steer: Math.sin(i / 70) * 0.4, throttle: i % 400 < 330 ? 0.8 : 0, brake: i % 400 > 350 ? 0.7 : 0, handbrake: i % 700 > 680 ? 1 : 0 });
    record.step(input);
    stepVehicle(state, input, 1 / 120, car, stage, base);
  }
  const replay = createReplay({ record, car, stage, route: base, condition });
  let cuts = new Set(), moves = 0;
  while (!replay.finished) {
    const { shown, moved } = replay.advance(1 / 47);
    const shot = replay.film.frame(shown, 1 / 47);
    assert.ok([shot.eye, shot.target].every(({ x, y, z }) => Number.isFinite(x + y + z)) && shot.fov > 10 && shot.fov < 70);
    assert.ok(shot.eye.y > base.heightAt(shot.eye.x, shot.eye.z, shown.distance) + 0.2, 'the camera stays above the ground');
    cuts.add(shot);
    moves += moved;
  }
  for (const key of ['x', 'z', 'heading', 'speed', 'rpm', 'distance']) assert.equal(replay.state[key], state[key], `replayed ${key}`);
  assert.equal(moves, 1);
  assert.ok(cuts.size > 1, 'the replay cuts between cameras');
}
console.log('Rally rivals checks passed: medals, crews, ghosts, replay and standings.');
