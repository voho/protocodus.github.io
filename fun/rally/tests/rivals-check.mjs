// The target times, rival crews and ghosts must stay true to the driving model.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => id === 'three' ? { url: three, shortCircuit: true } : next(id, context) });
const [{ CARS }, { CONDITIONS, MIX, conditionById, mixOf, mixWeather }, { driveCrew }, { createGhost, decodeTrace, encodeTrace, TRACE }, rivals, { createTiming, driveRoute }, { createRoute, loadLand, STAGES }, { readDuel, writeDuel }, { createRouteLayout }] =
  await Promise.all(['garage', 'conditions', 'crew', 'ghost', 'rivals', 'run', 'stages', 'duel', 'route'].map(name => import(`../${name}.js`)));
const { CREWS, championship, dayStandings, legField, placesIn, weeklyRally, weekOf, crewLegTime, finished, legsOf, LEVELS, POINTS, RALLIES, rallyOf, medalFor, medalTimes, damageBefore, newEvent, repairCar, repairSeconds, paceTime, skillFor, standings, validEvent } = rivals;
for (const stage of STAGES) await loadLand(createRouteLayout(stage));
const bases = new Map(STAGES.map(stage => [stage.id, createRoute(stage)]));

// Every mix of the four weather choices is timed against one of the six weathers, and is never easier to drive than it.
for (const c of CONDITIONS) assert.equal(mixWeather(mixOf(c.id)), c, `${c.id} is its own mix`);
const everyMix = MIX.reduce((all, { key, values }) => all.flatMap((mix) => values.map(([value]) => ({ ...mix, [key]: value }))), [{}]);
assert.equal(everyMix.length, 54);
for (const mix of everyMix) {
  const c = mixWeather(mix), scored = conditionById(c.id), told = JSON.stringify(mix);
  assert.ok(c.wet >= scored.wet && c.snow === scored.snow && c.grip === scored.grip, `${told} grips no better than ${c.id}`);
  assert.ok(Boolean(c.night) >= Boolean(scored.night) && Boolean(c.mist) >= Boolean(scored.mist), `${told} sees no further than ${c.id}`);
  assert.ok(CONDITIONS.some((sky) => sky.id === (c.look ?? c.id) && sky.skyPeak === c.skyPeak && sky.sun === c.sun), `${told} keeps a baked sky`);
}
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
  ['ireland', 'day', false, 'audi'], ['nevada', 'rain', true, 'lancia'],
  ['bretagne', 'snow', false, 'subaru'], ['vietnam', 'dusk', true, 'audi'],
  ['iowa', 'rain', false, 'audi'], ['furka', 'snow', true, 'lancia'], ['provence', 'day', true, 'subaru'],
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
  const driven = createGhost({ trace, time });
  const away = (other) => {
    let most = 0;
    for (let t = 0.05; t < time; t += 0.37) {
      const a = { ...driven.at(t) }, b = other.at(t);
      most = Math.max(most, Math.hypot(a.x - b.x, a.z - b.z, a.supportY - b.supportY));
    }
    return most;
  };
  assert.ok(away(ghost) < 0.15, 'a saved ghost drives where the car drove');

  const link = await writeDuel({ stage: stageId, reverse, condition: id, car: carId, time, trace });
  assert.ok(link.length < 6000 && !/[^\w.-]/.test(link), `a challenge fits in a link: ${link.length} characters`);
  const duel = await readDuel(link);
  assert.deepEqual([duel.stage, duel.reverse, duel.condition, duel.car], [stageId, reverse, id, carId]);
  assert.ok(away(createGhost(duel)) < 1.5, 'a challenger drives where the car drove');
}
const jump = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 0, 0, 3, 0, 0, 0, 0, 10]);
assert.equal(jump.length, 2 * TRACE.length);
assert.equal(createGhost({ trace: jump, time: 0.1 }).at(0.02).x, 0, 'a recovered ghost jumps and does not slide');
assert.throws(() => decodeTrace('AAAA'));
for (const text of ['', 'czech.f.dusk.lancia.9000', 'czech.f.dusk.lancia.9000.AAAA', 'czech.f.dusk.lancia.x.AAAA']) await assert.rejects(readDuel(text));

assert.deepEqual([...new Set(RALLIES.flatMap(rally => rally.legs.map(leg => leg.stage)))].sort(), [...bases.keys()].sort(), 'the rallies visit every stage');
const won = [];
for (const rally of RALLIES) {
  const event = newEvent('lancia', 'national', 7, rally), LEGS = legsOf(event);
  assert.equal(rallyOf(event), rally);
  assert.equal(standings(event).length, CREWS.length + 1);
  assert.ok(!finished(event));
  event.times = LEGS.map((_, leg) => Math.min(...CREWS.map((_, crew) => crewLegTime(event, crew, leg))) - 1);
  assert.ok(standings(event)[0].you, 'winning every leg wins the rally');
  assert.ok(finished(event));
  won.push(structuredClone(event));
  event.times = event.times.map(time => time + 100);
  assert.ok(standings(event).at(-1).you);
  const totals = LEVELS.map(({ id }) => standings({ ...event, level: id })[0].total);
  assert.ok(totals[0] > totals[1] && totals[1] > totals[2], 'each level is faster than the last');
  assert.ok(validEvent(event) && !validEvent(null) && !validEvent({ ...event, times: ['x'] }) && !validEvent({ ...event, level: 'none' }) && !validEvent({ ...event, itinerary: undefined })
    && !validEvent({ ...event, rally: 'none' }));
}
// A rally saved before the championship is the Atlas Rally.
assert.ok(validEvent({ ...won[0], rally: undefined }) && rallyOf({}) === RALLIES[0]);
assert.ok(!validEvent({ ...won[1], rally: undefined }), 'another itinerary is not the Atlas Rally');
{
  const entry = championship([]);
  assert.ok(entry.length === CREWS.length + 1 && entry.every(row => row.points === 0 && !row.final) && entry[0].driven === 0);
  const one = championship([won[0], null, { ...won[2], times: won[2].times.slice(0, 3) }]);
  assert.ok(one[0].you && one[0].points === POINTS[0] && one[0].driven === 1 && !one[0].final, 'an unfinished rally scores nothing');
  assert.deepEqual(one[0].rounds, [POINTS[0], null, null]);
  assert.equal(one.reduce((sum, row) => sum + row.points, 0), POINTS.reduce((sum, points) => sum + points, 0));
  const all = championship(won);
  assert.ok(all[0].you && all[0].points === 3 * POINTS[0] && all[0].final);
  assert.deepEqual(all.map(row => row.place), [1, 2, 3, 4, 5, 6, 7, 8]);
  const last = championship(won.map(event => ({ ...event, times: event.times.map(time => time + 100) })));
  assert.ok(last.at(-1).you && last.at(-1).points === 3 * POINTS.at(-1));
}
const event = won[0];
{
  // The rally of the week is the same all week and changes on Monday.
  const monday = new Date(2027, 0, 4), week = weekOf(monday);
  assert.equal(weekOf(new Date(2027, 0, 10, 23)), week);
  assert.equal(weekOf(new Date(2027, 0, 3)), week - 1);
  assert.equal(weekOf(new Date(2027, 0, 11)), week + 1);
  const rally = weeklyRally(week);
  assert.equal(weeklyRally(week), rally);
  assert.equal(new Set(rally.legs.map(leg => leg.stage)).size, 6);
  assert.equal(new Set(rally.legs.map(leg => leg.condition)).size, 6);
  assert.ok(rally.legs.every(leg => bases.has(leg.stage)));
  assert.notDeepEqual(weeklyRally(week + 1).legs, rally.legs);
  const ways = new Set(Array.from({ length: 40 }, (_, i) => weeklyRally(week + i).legs[0].stage));
  assert.ok(ways.size > 6, 'the weeks start on different stages');
  const weekly = newEvent('audi', 'club', 3, rally);
  assert.ok(validEvent(weekly) && rallyOf(weekly) === rally && !validEvent({ ...weekly, week: week + 1 }) && !validEvent({ ...weekly, week: undefined }));
  weekly.times = rally.legs.map((_, leg) => crewLegTime(weekly, 0, leg) + 50);
  assert.equal(standings(weekly).length, CREWS.length + 1);
  assert.ok(championship([weekly]).every(row => row.points === 0), 'the rally of the week scores no championship points');

  const leg = { stage: 'czech', condition: 'rain', reverse: true };
  const entry = dayStandings(leg, 'national', 20270101, null);
  assert.equal(entry.length, CREWS.length);
  assert.deepEqual(dayStandings(leg, 'national', 20270101, null), entry);
  assert.notDeepEqual(dayStandings(leg, 'national', 20270102, null).map(row => row.total), entry.map(row => row.total));
  const day = dayStandings(leg, 'national', 20270101, { time: entry[0].total - 1, car: 'audi' });
  assert.ok(day[0].you && day.length === CREWS.length + 1 && day[1].gap === 1);
  assert.ok(dayStandings(leg, 'works', 20270101, null)[0].total < dayStandings(leg, 'club', 20270101, null)[0].total);
}
{
  const field = legField(won[1], 2);
  assert.equal(field.crews.length, CREWS.length);
  assert.equal(field.before, won[1].times[0] + won[1].times[1]);
  assert.deepEqual(placesIn(field, 0.5, 1), { leg: 1, rally: 1 }, 'the leader stays ahead while quicker than every crew');
  assert.deepEqual(placesIn(field, 0.5, 1e4), { leg: 8, rally: 8 });
  // At the finish the places are those of the classification.
  const done = { ...won[1], times: won[1].times.slice(0, 3) };
  done.times[2] = crewLegTime(done, 3, 2) + 0.005;
  assert.equal(placesIn(field, 1, done.times[2]).rally, standings(done).find(row => row.you).place);
}
// The replay repeats the run from its pedals, including a recovery and a change of weather.
{
  const { createVehicle, resetVehicle, setRoadWeather, stepVehicle } = await import('../physics.js');
  const { createRecorder, createReplay } = await import('../replay.js');
  const stage = STAGES[0], base = bases.get(stage.id);
  const car = CARS[0], condition = conditionById('rain'), record = createRecorder({ manual: true, fragile: true, damage: { amount: 0.4, bend: 0.2, dents: [0.5, 0, 0, 0] } });
  const state = createVehicle(car, stage, base, condition, record.fit), input = {};
  for (let i = 0; i < 120 * 14; i++) {
    if (i === 900) {
      record.recover(60);
      resetVehicle(state, base, 60, car.mass);
    }
    if (i === 1200) {
      record.changeWeather(conditionById('snow'));
      setRoadWeather(state, stage, conditionById('snow'));
    }
    Object.assign(input, { steer: Math.sin(i / 70) * 0.4, throttle: i % 400 < 330 ? 0.8 : 0, brake: i % 400 > 350 ? 0.7 : 0, handbrake: i % 700 > 680 ? 1 : 0, shift: i === 260 || i === 420 ? 1 : i === 800 ? -1 : 0 });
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
  for (const key of ['x', 'z', 'heading', 'speed', 'rpm', 'distance', 'gear', 'damage']) assert.equal(replay.state[key], state[key], `replayed ${key}`);
  assert.equal(replay.condition.id, 'snow');
  assert.equal(moves, 1);
  assert.ok(cuts.size > 1, 'the replay cuts between cameras');
}
// Manual gears change only when asked, and never so low that the engine over-revs.
// Hitting a wall dents that end of the car, and only a fragile car loses power.
{
  const { createVehicle, resetVehicle, stepVehicle } = await import('../physics.js');
  const stage = STAGES[0], base = bases.get(stage.id), car = CARS[0], condition = conditionById('dusk');
  const drive = (fit, seconds, shiftAt = {}) => {
    const s = createVehicle(car, stage, base, condition, fit);
    for (let i = 0; i < 120 * seconds; i++) stepVehicle(s, { throttle: 1, shift: shiftAt[i] || 0 }, 1 / 120, car, stage, base);
    return s;
  };
  assert.equal(drive({ manual: true }, 4).gear, 1);
  assert.equal(drive({ manual: true }, 4, { 240: 1 }).gear, 2);
  const fast = drive({ manual: true }, 5, { 200: 1, 400: 1 });
  stepVehicle(fast, { shift: -1 }, 1 / 120, car, stage, base);
  stepVehicle(fast, { shift: -1 }, 1 / 120, car, stage, base);
  assert.ok(fast.gear > 1, 'the box refuses first gear at speed');
  const damage = { amount: 0.8, bend: 0, dents: [0, 0, 0, 0] };
  assert.ok(drive({ fragile: true, damage }, 3).speed < drive({ damage }, 3).speed - 0.5);
  assert.equal(drive({ damage }, 3).speed, drive({}, 3).speed);
  const wall = base.sample(60), blocked = { ...base, obstacles: [{ x: wall.x, y: wall.y, z: wall.z, radius: 0.6 }] };
  const hit = createVehicle(car, stage, blocked, condition);
  resetVehicle(hit, blocked, 54, car.mass);
  hit.speed = 15;
  for (let i = 0; i < 60; i++) stepVehicle(hit, {}, 1 / 120, car, stage, blocked);
  assert.ok(hit.damage > 0.2 && hit.dents[0] > 0.3 && hit.dents[0] > hit.dents[1], 'a frontal hit dents the front');
}
// The humps of a stage throw a fast car into the air, and it lands on its wheels.
{
  const { createVehicle, resetVehicle, stepVehicle } = await import('../physics.js');
  for (const stage of STAGES.filter(({ id }) => ['ireland', 'nevada', 'bretagne', 'vietnam'].includes(id))) for (const reverse of [false, true]) for (const car of CARS) {
    const route = driveRoute(bases.get(stage.id), reverse);
    assert.ok(route.jumps.length >= 3);
    for (const { distance } of route.jumps) {
      const s = createVehicle(car, stage, route, conditionById('day'));
      resetVehicle(s, route, distance - 30, car.mass);
      s.speed = 28;
      s.gear = 3;
      let highest = 0, thump = 0;
      for (let i = 0; i < 300 && !(highest && !s.air); i++) {
        stepVehicle(s, { throttle: 0.5 }, 1 / 120, car, stage, route);
        highest = Math.max(highest, s.air);
        thump = Math.max(thump, s.landingImpact);
      }
      assert.ok(highest > 0.2 && highest < 2 && thump > 0.2, `${stage.id} ${car.id} flies at ${Math.round(distance)} m: ${highest.toFixed(2)} m`);
      assert.ok(s.air === 0 && Math.abs(s.pitch) < 0.4 && Math.abs(s.roll) < 0.4);
    }
  }
}
// Damage follows the car to the next leg, unless it is repaired or serviced.
{
  const wear = { amount: 0.5, bend: 0.1, dents: [1, 0, 0, 0] };
  const rally = { ...newEvent('lancia', 'club', 1), times: [200], damage: [wear] };
  assert.equal(damageBefore(rally, 0), null);
  assert.equal(damageBefore(rally, 1), wear);
  repairCar(rally);
  assert.equal(rally.times[0], 200 + repairSeconds(wear));
  assert.equal(damageBefore(rally, 1), null);
  rally.times.push(200);
  rally.damage.push(wear);
  assert.equal(damageBefore(rally, 2), null, 'the service park comes before the third leg');
}
// The debrief finds the sector where a slower run lost its time.
{
  const { compareRuns } = await import('../telemetry.js');
  const car = CARS[0], stage = STAGES[0], route = driveRoute(bases.get(stage.id), false), condition = conditionById('day');
  const drive = (skill) => { const run = driveCrew({ car, stage, route, condition, skill }); let step; do step = run.next(); while (!step.done); return step.value; };
  const fast = drive(0.74), slow = drive(0.66), { gaps, worst } = compareRuns(slow, createGhost(fast), route);
  assert.equal(gaps[0], 0);
  assert.ok(Math.abs(gaps.at(-1) - (slow.time - fast.time)) < 0.01, 'the gap ends at the difference of the times');
  const losses = route.sectors.map((_, i) => ((slow.splits[i] ?? slow.time) - (slow.splits[i - 1] ?? 0)) - ((fast.splits[i] ?? fast.time) - (fast.splits[i - 1] ?? 0)));
  assert.equal(worst.name, route.sectors[losses.indexOf(Math.max(...losses))].name);
}

// With the easy guide a driver with slow eyes, who taps the keys and never lifts, stays on the road.
const { createVehicle, stepVehicle } = await import('../physics.js');
const { easyGuide, turnWheel } = await import('../controls.js');
for (const [stageId, id, carId] of [['czech', 'day', 'audi'], ['nevada', 'snow', 'lancia'], ['ireland', 'rain', 'subaru'], ['vietnam', 'mist', 'audi'],
  ['iowa', 'dusk', 'peugeot'], ['tuscany', 'rain', 'peugeot'], ['bretagne', 'rain', 'mitsubishi'], ['tuscany', 'night', 'mitsubishi']]) {
  const stage = STAGES.find(s => s.id === stageId), car = CARS.find(c => c.id === carId), condition = conditionById(id);
  const route = driveRoute(bases.get(stageId), false), help = easyGuide({ car, stage, route, condition });
  const state = createVehicle(car, stage, route, condition), timing = createTiming(route), seen = [];
  let time = 0, widest = 0, key = 0, wheel = 0;
  for (let step = 0; !timing.finished && time < 420; step++, time += 1 / 120) {
    seen.push([state.x, state.z, state.heading + state.yawRate * 0.2, state.distance, state.speed]);
    const [x, z, heading, distance, speed] = seen[Math.max(0, step - 24)];
    const p = route.sample(Math.min(route.length + 40, distance + 6 + speed * 0.75));
    const error = Math.atan2(p.x - x, z - p.z) - heading, wanted = 3.2 * Math.atan2(Math.sin(error), Math.cos(error));
    if (step % 12 === 0) key = Math.abs(wanted) > 0.25 ? Math.sign(wanted) : 0;
    wheel = turnWheel(wheel, key, state.speed, 1 / 120);
    const input = { throttle: 1, brake: 0, handbrake: 0, steer: wheel };
    help(state, input);
    stepVehicle(state, input, 1 / 120, car, stage, route);
    timing.advance(state);
    widest = Math.max(widest, Math.abs(state.lateral));
  }
  assert.ok(timing.finished && !state.recoveries && widest < 6, `the easy guide keeps the car on the road (${stageId} ${id}: ${widest.toFixed(1)} m)`);
  assert.ok(medalFor(time, medalTimes(stageId, false, id, carId)));
}

// The autopilot has a line for every run. It beats the gold time and stays on the road.
const { createAutopilot, pushCount, pushKey, readPush } = await import('../autopilot.js');
const { PUSH } = await import('../autopilot-table.js');
for (const stage of STAGES) for (const reverse of [false, true]) for (const condition of CONDITIONS) for (const car of CARS)
  assert.equal(PUSH[pushKey(stage, reverse, condition, car)]?.length, pushCount(bases.get(stage.id)), 'rebuild the autopilot table after a change to the road');
for (const [stageId, id, reverse, carId, manual] of [
  ['czech', 'dusk', false, 'lancia', false], ['nevada', 'day', true, 'audi', true],
  ['furka', 'snow', false, 'subaru', false], ['provence', 'rain', true, 'lancia', false],
  ['provence', 'snow', false, 'peugeot', false], ['vietnam', 'rain', true, 'peugeot', true],
  ['iowa', 'rain', false, 'mitsubishi', true], ['alsace', 'night', true, 'mitsubishi', false],
]) {
  const stage = STAGES.find(s => s.id === stageId), car = CARS.find(c => c.id === carId), condition = conditionById(id), route = driveRoute(bases.get(stageId), reverse);
  const autopilot = createAutopilot({ car, stage, route, condition, push: readPush(PUSH[pushKey(stage, reverse, condition, car)]) });
  const state = createVehicle(car, stage, route, condition, { manual }), timing = createTiming(route), input = {};
  let time = 0, widest = 0;
  for (; !timing.finished && time < 420; time += 1 / 120) {
    autopilot(state, input);
    stepVehicle(state, input, 1 / 120, car, stage, route);
    timing.advance(state);
    widest = Math.max(widest, Math.abs(state.lateral));
  }
  const gold = medalTimes(stageId, reverse, id, carId)[0].time;
  assert.ok(timing.finished && !state.recoveries && widest < 4.5 && time < gold - 5, `the autopilot is fast and safe (${stageId} ${id} ${carId}: ${time.toFixed(1)} s, gold ${gold} s, ${widest.toFixed(1)} m)`);
}

console.log('Rally rivals checks passed: medals, crews, ghosts, replay, gears, damage, driving guides and standings.');
