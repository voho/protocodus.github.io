// Run with npm run test:rally. The driving controller exercises the public input,
// vehicle, stage projection and timing APIs at the same cadence as the game.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pavementDistance, pavementMoisture, pavementOffset, runoutLength } from '../road-surface.js';
import { blendVehicle, createVehicle, resetVehicle, steeringLimit, stepVehicle } from '../physics.js';

const three = new URL('../../../assets/vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({ resolve: (id, context, next) => id === 'three' ? { url: three, shortCircuit: true } : next(id, context) });
const { CARS } = await import('../cars.js');
const { BufferGeometry, Float32BufferAttribute, Group, MeshBasicMaterial, Vector3 } = await import('three');
const { makeSuspension } = await import('../cars/suspension.js');
const { grassSurface } = await import('../world/grass-surface.js');
const { finishSteps } = await import('../world/construction.js');
const { STAGES, createRoute, loadLand } = await import('../stages.js');
const { createRouteLayout } = await import('../route.js');
const { driveRoute, createTiming, makePaceNotes, noteWords, readNotes } = await import('../run.js');
const { lineFile } = await import('../audio.js');

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const signedAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) < tolerance, label + ' (' + a + ' versus ' + b + ')');
const dt = 1 / 60;

function straight(surface, grade = 0, width = 7) {
  const length = 5000;
  function sample(d) {
    const distance = clamp(d, 0, length);
    return { x: 0, y: grade * distance, z: -distance, distance, grade, width, surface, heading: 0 };
  }
  return {
    length, sample, obstacles: [],
    project: (x, z) => ({ ...sample(-z), lateral: x }),
    heightAt: (x, z) => -z * grade
  };
}

function advance(state, input, seconds, car, stage, route, timestep = dt) {
  for (let i = 0; i < Math.round(seconds / timestep); i++) {
    stepVehicle(state, input, timestep, car, stage, route);
  }
}

function checkDynamics() {
  const subaru = CARS.find(car => car.id === 'subaru');
  const bohemia = STAGES.find(stage => stage.id === 'czech');
  const asphalt = straight('asphalt', 0, 5000);
  const stoppingDistance = {};
  for (const car of CARS) {
    const distances = {};
    for (const surface of ['asphalt', 'broken tarmac', 'gravel']) {
      const route = straight(surface);
      const state = createVehicle(car, bohemia, route);
      let elapsed = 0;
      while (state.speed < 100 / 3.6 && elapsed < 14) {
        stepVehicle(state, { throttle: 1 }, dt, car, bohemia, route);
        elapsed += dt;
      }
      assert.ok(elapsed > 3 && elapsed < 10 && state.gear >= 2, car.name + ' reaches 100 km/h and upshifts');
      const from = state.distance;
      advance(state, { brake: 1 }, 5, car, bohemia, route);
      assert.ok(state.gear === -1 && state.speed < -1, 'holding the brake after stopping engages reverse');
      advance(state, { throttle: 1 }, 5, car, bohemia, route);
      assert.ok(state.speed > 3 && state.gear > 0, 'applying throttle while reversing brakes and re-engages forward drive');
      const brakeState = createVehicle(car, bohemia, route);
      resetVehicle(brakeState, route, from);
      brakeState.speed = 100 / 3.6;
      brakeState.gear = 3;
      brakeState.rpm = 5000;
      for (let n = 0; n < 360 && brakeState.speed > 0.25; n++) {
        stepVehicle(brakeState, { brake: 1 }, dt, car, bohemia, route);
      }
      assert.ok(brakeState.speed <= 0.25);
      distances[surface] = brakeState.distance - from;
    }
    stoppingDistance[car.id] = distances;
    assert.ok(distances.asphalt < distances['broken tarmac'] && distances['broken tarmac'] < distances.gravel, 'braking distances reflect the three road surfaces');
  }
  assert.ok(stoppingDistance.subaru.asphalt > 28 && stoppingDistance.subaru.gravel < 55);

  function steeringRun(handbrake) {
    const state = createVehicle(subaru, bohemia, asphalt);
    advance(state, { throttle: 1 }, 3, subaru, bohemia, asphalt);
    advance(state, { steer: 0.65, handbrake }, 0.65, subaru, bohemia, asphalt);
    return state;
  }
  const grip = steeringRun(false), slide = steeringRun(true);
  assert.ok(grip.heading > 0.1 && slide.heading > grip.heading + 0.15 && slide.slip > grip.slip);
  const endAtRate = timestep => {
    const state = createVehicle(subaru, bohemia, asphalt);
    advance(state, { throttle: 1 }, 4, subaru, bohemia, asphalt, timestep);
    advance(state, { steer: 0.3 }, 0.5, subaru, bohemia, asphalt, timestep);
    return state;
  };
  const at60 = endAtRate(1 / 60), at120 = endAtRate(1 / 120);
  for (const key of ['x', 'z', 'speed', 'heading', 'distance', 'brakeHeat', 'tyreTemp', 'frontWheelSpin', 'rearWheelSpin', 'driftAngle', 'roll', 'pitch', 'bodyHeave', 'sprungY'])
    near(at60[key], at120[key], 1e-6, '60/120 Hz ' + key);
  for (let i = 0; i < 4; i++) {
    near(at60.wheelLoad[i], at120.wheelLoad[i], 1e-6, '60/120 Hz wheelLoad[' + i + ']');
    near(at60.wheelOmega[i], at120.wheelOmega[i], 1e-6, '60/120 Hz wheelOmega[' + i + ']');
    near(at60.wheelSpinAngle[i], at120.wheelSpinAngle[i], 1e-6, '60/120 Hz wheelSpinAngle[' + i + ']');
  }

  const slope = straight('asphalt', 0.12);
  const hillStart = createVehicle(subaru, bohemia, slope);
  advance(hillStart, {}, 2, subaru, bohemia, slope);
  assert.equal(hillStart.speed, 0);
  advance(hillStart, { throttle: 1 }, 4, subaru, bohemia, slope);
  assert.ok(hillStart.distance > 20 && hillStart.speed > 10, 'the driveline can launch uphill');
  resetVehicle(hillStart, slope, 200);
  assert.ok(hillStart.speed === 0 && hillStart.y === 24 && hillStart.distance === 200);

  const barrier = straight('asphalt');
  barrier.obstacles.push({ x: 0, z: -30, radius: 1 });
  const impact = createVehicle(subaru, bohemia, barrier);
  let peakImpact = 0;
  for (let i = 0; i < 340; i++) {
    stepVehicle(impact, { throttle: 1 }, dt, subaru, bohemia, barrier);
    peakImpact = Math.max(peakImpact, impact.impact);
  }
  assert.ok(peakImpact > 0.65 && impact.distance < 28, 'collision dissipates energy and prevents tunnelling');
  impact.x = 45;
  stepVehicle(impact, {}, dt, subaru, bohemia, barrier);
  assert.ok(impact.recoveries === 1 && impact.lateral === 0 && impact.speed === 0);
}

// Posts and thin trunks give way and stay down, a rail holds until it is hit
// hard enough, and a bush only slows the car.
function checkRoadside() {
  const car = CARS[0], stage = STAGES[0];
  const hit = (speed, ...obstacles) => {
    const course = straight('asphalt');
    course.obstacles.push(...obstacles);
    const s = createVehicle(car, stage, course);
    s.speed = speed;
    s.gear = 3;
    advance(s, {}, 3, car, stage, course);
    return { s, course };
  };
  const free = hit(20).s;
  const post = { x: 0.4, z: -20, radius: 0.07, mass: 4 };
  const { s: past, course } = hit(20, post);
  assert.ok(past.knocked.has(post) && past.distance > 40, 'a marker post does not stop a car');
  assert.ok(free.speed - past.speed > 0.01 && free.speed - past.speed < 1 && past.damage === 0);
  resetVehicle(past, course, 0);
  assert.ok(past.knocked.has(post), 'what is down stays down after a recovery');
  assert.equal(createVehicle(car, stage, course).knocked.size, 0, 'a new run finds it standing');

  const rail = () => {
    const a = { x: 0, z: -20, radius: 0.3, mass: 45, holds: 7 }, b = { x: 3, z: -20, radius: 0.3, mass: 45, holds: 7, joined: a };
    a.joined = b;
    return [a, b];
  };
  const slow = hit(5, ...rail()).s, fast = hit(20, ...rail()).s;
  assert.ok(slow.knocked.size === 0 && slow.distance < 20, 'a fence holds a slow car');
  assert.ok(fast.knocked.size === 2 && fast.distance > 25 && fast.damage > 0, 'a hard hit takes post and rail out together');

  const bush = hit(20, { x: 0, z: -20, radius: 0.8, drag: 1.1 }).s;
  assert.ok(bush.speed < free.speed - 0.5 && bush.distance > 35 && bush.damage === 0 && bush.knocked.size === 0, 'a bush holds the car back');

  const across = (kind) => {
    const course = straight('asphalt');
    course.fieldAt = () => ({ kind, weight: kind ? 1 : 0 });
    const s = createVehicle(car, stage, course);
    s.x = 15;
    s.lateral = 15;
    advance(s, { throttle: 1 }, 6, car, stage, course);
    return s;
  };
  const grass = across(0), wheat = across(1), ploughed = across(3);
  assert.ok(wheat.speed < grass.speed && wheat.brush > 0.3, 'a car wades through wheat');
  assert.ok(ploughed.speed < wheat.speed && ploughed.speed > 5, 'ploughed soil is slow, but no trap');
}

function checkControlRecovery() {
  const car = CARS[0], stage = STAGES[0], course = straight('broken tarmac', 0, 200);
  const spawn = (speed) => {
    const s = createVehicle(car, stage, course);
    resetVehicle(s, course, 140);
    s.speed = speed;
    s.gear = 3;
    return s;
  };
  const tap = spawn(25);
  advance(tap, {steer: 1}, .17, car, stage, course);
  advance(tap, {}, .53, car, stage, course);
  assert.ok(tap.x > .45 && tap.x < 1.05 && Math.abs(tap.yawRate) < .045, 'a short highway-speed steering tap settles within one lane');
  const corner = spawn(24);
  let peak = 0;
  for(let i = 0; i < 48; i++) {
    stepVehicle(corner, {steer: .42, brake: .70}, dt, car, stage, course);
    peak = Math.max(peak, Math.abs(Math.atan2(corner.sideSpeed, corner.speed)));
  }
  assert.ok(corner.heading > .065 && corner.speed < 20 && peak < .21, 'progressive braking retains cornering authority');
  const catchable = spawn(22);
  catchable.sideSpeed = -5;
  catchable.yawRate = .75;
  advance(catchable, {}, .75, car, stage, course);
  assert.ok(Math.abs(Math.atan2(catchable.sideSpeed,catchable.speed)) < .065, 'the released rack catches a moderate slide');
}

function checkIndividualBrakeGrip() {
  const stage = STAGES[0];
  for (const car of CARS) {
    function brakeRun(seep, pedal = 1) {
      const course = straight('asphalt', 0, 6.6);
      const sample = course.sample;
      course.sample = d => ({ ...sample(d), seep });
      const state = createVehicle(car, stage, course);
      state.speed = 30;
      state.gear = 4;
      let left = 0, right = 0;
      for (let i = 0; i < 120; i++) {
        stepVehicle(state, { brake: pedal }, 1 / 120, car, stage, course);
        left = Math.max(left, state.wheelLock[0]);
        right = Math.max(right, state.wheelLock[1]);
      }
      return { left, right, speed: state.speed, heading: state.heading };
    }
    const dry = brakeRun(0), wetRight = brakeRun(1), wetLeft = brakeRun(-1);
    near(dry.heading, 0, 1e-8, 'symmetric braking holds a straight line');
    assert.ok(wetRight.speed > dry.speed + .5, 'water reduces braking grip');
    assert.ok(wetRight.right > wetRight.left + .02, 'ABS relieves the wet tyre more than its dry partner');
    assert.ok(wetRight.heading < -.01 && wetRight.heading > -.10, 'hard braking pulls gently toward the dry side');
    near(wetRight.heading, -wetLeft.heading, 1e-7, 'mirroring the seep reverses the brake moment');
    near(wetRight.right, wetLeft.left, 1e-7, 'the pressure-limited wheel follows the wet patch');
    const gentle = brakeRun(1, .25);
    near(gentle.heading, 0, 1e-8, 'braking below both traction limits creates no yaw');
    assert.equal(gentle.right, 0);

    // Isolate the instant of zero load over a crest, before suspension
    // integration establishes the normal loads for the next step.
    const course = straight('asphalt');
    const airborne = createVehicle(car, stage, course);
    airborne.speed = 22;
    airborne.steer = .2;
    airborne.wheelLoad.fill(0);
    stepVehicle(airborne, { steer: 1, brake: 1 }, 1 / 120, car, stage, course);
    near(airborne.sideSpeed, 0, 1e-8, 'unloaded tyres cannot corner');
    near(airborne.yawRate, 0, 1e-8, 'unloaded tyres cannot rotate the body');
    assert.ok(airborne.speed > 21.995 && airborne.speed < 22, 'only aerodynamic drag remains');
  }
}

function checkBodyFootprint() {
  for (const car of CARS) {
    const cases = [
      { name: 'bumper corner', x: car.width*.5+.02, z: -196, radius: .20, forward: 27 },
      { name: 'rock on sill', x: 1.17, z: -184, radius: .64, side: 7 },
      { name: 'high-speed reverse', x: 0, z: -169, radius: .26, forward: -37 },
    ];
    for (const o of cases) {
      const course = straight('asphalt', 0, 120), s = createVehicle(car, STAGES[0], course);
      course.obstacles.push(o);
      resetVehicle(s, course, 184);
      s.speed = o.forward ?? 0; s.sideSpeed = o.side ?? 0;
      if (s.speed < 0) s.gear = -1;
      let hit = false;
      for (let i = 0; i < 90; i++) {
        stepVehicle(s, {}, dt, car, STAGES[0], course);
        hit ||= s.impact > .20;
        const x = o.x - s.x, z = o.z - s.z, sin = Math.sin(s.heading), cos = Math.cos(s.heading);
        const across = Math.abs(x*cos + z*sin) - car.width*.5 + .24;
        const along = Math.abs(x*sin - z*cos) - car.length*.5 + .24;
        const signedGap = Math.hypot(Math.max(0,across),Math.max(0,along)) + Math.min(0,Math.max(across,along)) - .24 - o.radius;
        assert.ok(signedGap > -1e-5, car.name + ' ' + o.name + ' body clearance');
      }
      assert.ok(hit, car.name + ' registers ' + o.name);
      if (o.forward < 0) assert.ok(s.speed >= 0 && s.distance > -o.z + car.length*.5, 'the rear bumper stops against the post');
    }
  }
}

function checkSuspension() {
  const car = CARS[0], stage = STAGES[0];
  const surfaces = [
    ['crest', (x,z) => 2.1 * Math.exp(-(((z+63)/5.5)**2))],
    ['slope break', (x,z) => .32 * Math.max(0,-z-63)],
    ['single wheel', (x,z) => .23 * Math.exp(-(((x+.73)/.43)**2) - ((z+63)/1.14)**2)],
  ];
  for (const [name, heightAt] of surfaces) {
    const course = straight('broken tarmac');
    const flatStation = course.sample;
    const station = (d) => ({...flatStation(d), y: heightAt(0,-d),
      grade: (heightAt(0,-d-.05)-heightAt(0,-d+.05))/.1});
    course.sample = station;
    course.heightAt = heightAt;
    course.project = (x,z) => ({...station(-z), lateral: x});
    const s = createVehicle(car, stage, course);
    resetVehicle(s, course, 40);
    s.speed = 15; s.gear = 2;
    let lowLoad = 1, maxTravel = 0, minimumFloor = Infinity;
    for(let i = 0; i < 420; i++) {
      stepVehicle(s, {throttle:.22}, dt, car, stage, course);
      const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
      const ground = (f,r) => heightAt(s.x+sin*f+cos*r,s.z-cos*f+sin*r);
      let corner = 0;
      for(const f of [-car.frontZ,-car.frontZ-car.wheelbase]) for(const r of [-car.track/2,car.track/2]) {
        const travel = s.wheelTravel[corner++];
        const wheel = s.supportY + Math.tan(s.groundPitch)*f + Math.tan(s.groundRoll)*r/Math.cos(s.groundPitch)
          + travel*Math.cos(s.groundRoll)*Math.cos(s.groundPitch);
        assert.ok(wheel >= ground(f,r)-.006, name + ' keeps each tyre above the contact patch');
        maxTravel = Math.max(maxTravel, Math.abs(travel));
      }
      for(const f of [-car.length*.43,0,car.length*.43]) for(const r of [-car.width*.4,0,car.width*.4]) {
        const floor = s.supportY + s.bodyHeave + .184 + Math.tan(s.pitch)*f + r*Math.tan(s.roll)/Math.cos(s.pitch);
        minimumFloor = Math.min(minimumFloor, floor - ground(f,r));
      }
      lowLoad = Math.min(lowLoad, s.normalLoad);
    }
    assert.ok(minimumFloor > .025 && lowLoad < .91, name + ' unloads the suspension without burying the chassis');
    if(name === 'single wheel') assert.ok(maxTravel > .035, 'an isolated wheel bump articulates the axles');
  }
}

function checkContactGrid() {
  function patch(x, z, width, y) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([
      x, y, z, x + width, y, z,
      x, y, z + width, x + width, y, z + width,
    ], 3));
    geometry.setIndex([0, 1, 3, 0, 3, 2]);
    return { geometry, userData: { contactRibbon: true } };
  }
  const ground = grassSurface({
    groundGroups: [{ tiles: [patch(-4, 0, 4, 0), patch(0, 0, 4, 1)] }],
    root: { children: [patch(-1, 1, 2, 2)] },
    route: { heightAt: () => -1 },
  });
  // Cross a tile edge and return on a road running over both tiles.
  for (const x of [-.01, 0, .01, -.01]) {
    assert.equal(ground(x, .5), x < 0 ? 0 : 1);
    assert.equal(ground(x, 2), 2);
  }
  assert.equal(ground(4, 2), -1, 'sampling outside the terrain uses the route fallback');
  finishSteps(ground.addRibbon(patch(-.5, 1.5, 1, 3)));
  assert.equal(ground(0, 2), 3, 'a later drive wins at the shared diagonal of overlapping ribbons');
  assert.equal(ground(.75, 2), 2, 'the road remains exposed next to the drive');
}

function checkTreadOnBank() {
  for (const car of CARS) {
    const group = new Group(), body = new Group(), wheels = [];
    group.add(body);
    for (const front of [true, false]) for (const side of [-1, 1]) {
      const pivot = new Group(), disc = new Group();
      pivot.position.set(side * car.track / 2, car.wheelRadius, car.frontZ + (front ? 0 : car.wheelbase));
      group.add(pivot);
      pivot.add(disc);
      wheels.push({ pivot, disc, front, side, contact: wheels.length });
    }
    const material = new MeshBasicMaterial();
    const suspension = makeSuspension(car, wheels, { metal: material }, body, group);
    // A short gravel lip sits outside the wheel centre but inside its tread.
    const ground = (x, z) => Math.abs(z - car.frontZ) < 0.45
      ? Math.max(0, Math.min(0.12, (x - car.track / 2 - 0.012) * 1.4)) : 0;
    suspension.update(0, 0, 0, 0, 0, [0, 0, 0, 0], ground, 0);
    const corner = wheels[1].pivot;
    const edge = corner.localToWorld(new Vector3(0.067, -car.wheelRadius, 0));
    assert.ok(edge.y >= ground(edge.x, edge.z) - 0.003, car.name + ' clears the bank with its outer tread');
    assert.ok(corner.position.y > car.wheelRadius + 0.05, 'loaded wheel compresses independently');
    near(wheels[0].pivot.position.y, car.wheelRadius, 0.005, 'opposite tyre remains grounded');
    suspension.dispose();
    material.dispose();
  }
}

// Aim through the next bend and brake for curvature within the braking distance.
function driveInput(state, route, car) {
  const speed = Math.max(0, state.speed);
  const lookAhead = 6 + speed * 0.49;
  const target = route.sample(state.distance + lookAhead);
  const bearing = Math.atan2(target.x - state.x, state.z - target.z);
  const error = signedAngle(bearing - state.heading);
  const wheelAngle = Math.atan(2 * car.wheelbase * Math.sin(error) / lookAhead);
  const steerLimit = steeringLimit(speed);
  const cornerAccel = state.surface === 'gravel' ? 2.7 : 3.5;
  let targetSpeed = 31;
  for (let ahead = 0; ahead <= 50; ahead += 10) {
    const entry = route.sample(state.distance + ahead);
    const exit = route.sample(state.distance + ahead + 5);
    const curvature = Math.abs(signedAngle(entry.heading - exit.heading)) / 5;
    const cornerSpeed = Math.min(31, Math.sqrt(cornerAccel / Math.max(0.001, curvature)));
    targetSpeed = Math.min(targetSpeed, Math.sqrt(cornerSpeed ** 2 + 8 * Math.max(0, ahead - 10)));
  }
  return {
    steer: clamp(1.42 * wheelAngle / steerLimit, -1, 1),
    throttle: clamp((targetSpeed - speed) * 0.7, 0, 1),
    brake: clamp((speed - targetSpeed) * 0.35, 0, 0.8)
  };
}

function checkDirection(base, route, reverse) {
  near(base.length, route.length, 1e-7, 'route length');
  const sounds = base.brook.channels.filter(w => !w.pond)
    .map(w => reverse ? route.length - w.distance : w.distance).sort((a, b) => a - b);
  assert.deepEqual(route.brook.crossings, sounds, 'stream sounds follow the driving direction and skip still water');
  const gate = route.sample(route.length);
  for (const along of [runoutLength / 2, runoutLength + 4]) {
    const x = gate.x + Math.sin(gate.heading) * along + Math.cos(gate.heading) * 3;
    const z = gate.z - Math.cos(gate.heading) * along + Math.sin(gate.heading) * 3;
    const projection = base.project(x, z, reverse ? 0 : base.length);
    near(pavementDistance(x, z, projection, base.length), Math.hypot(3, Math.max(0, along - runoutLength)), .05,
      'the paved run-out continues to its physical end in both directions');
  }
  for (let d = 5; d < route.length - 5; d += 23.5) {
    const p = route.sample(d);
    const original = base.sample(reverse ? route.length - d : d);
    near(p.distance, d, 1e-5, 'directed sample distance');
    for (const axis of ['x', 'y', 'z']) near(p[axis], original[axis], 1e-6, axis);
    near(signedAngle(p.heading - original.heading - (reverse ? Math.PI : 0)), 0, 1e-6, 'heading');
    near(p.grade, (reverse ? -1 : 1) * original.grade, 1e-6, 'grade sign');
    const offset = 1.4, x = p.x + Math.cos(p.heading) * offset, z = p.z + Math.sin(p.heading) * offset;
    const projected = route.project(x, z, d);
    near(projected.distance, d, 0.4, 'distance after lateral offset');
    near(projected.lateral, offset, 0.12, 'right-hand offset');
    const ground = route.heightAt(x, z, d);
    near(ground, base.heightAt(x, z, original.distance), 1e-8, 'both directions use the same ground');
    near(ground, p.y + pavementOffset(p, offset), 0.021, 'tyre contact follows bank and crown');
    near(pavementMoisture(p, offset), pavementMoisture(original, reverse ? -offset : offset), 1e-7, 'damp verge in world coordinates');
  }
}

function checkPassTerrain(stage, route) {
  const car = CARS[0];
  let low = Infinity, high = -Infinity, steepUp = 0, steepDown = 0, crossSlope = 0;
  for (let distance = 35; distance < route.length - 35; distance += 32) {
    const station = route.sample(distance);
    low = Math.min(low, station.y);
    high = Math.max(high, station.y);
    steepUp = Math.max(steepUp, station.grade);
    steepDown = Math.min(steepDown, station.grade);
    for (const side of [-1, 1]) {
      const state = createVehicle(car, stage, route);
      resetVehicle(state, route, distance);
      const shoulder = side * (station.width / 2 + 5);
      state.x += Math.cos(state.heading) * shoulder;
      state.z += Math.sin(state.heading) * shoulder;
      stepVehicle(state, {}, dt, car, stage, route);
      near(state.y, route.heightAt(state.x, state.z, distance), 0.03, 'vehicle rests on the terrain beyond the shoulder');
      assert.ok(Number.isFinite(state.groundPitch) && Number.isFinite(state.groundRoll));
      crossSlope = Math.max(crossSlope, Math.abs(state.groundRoll));
    }
  }
  assert.ok(high - low > 25 && steepUp > 0.04 && steepDown < -0.04, 'the pass includes substantial climbing and descending grades');
  assert.ok(crossSlope > 0.10, 'outside the road, the chassis follows the hillside across its wheel track');
}

function checkBrook(route, { stations, distance, pond }) {
  const crossing = route.sample(distance);
  for (const l of [-.42, 0, .42]) {
    const offset = crossing.width * l;
    const x = crossing.x + Math.cos(crossing.heading) * offset;
    const z = crossing.z + Math.sin(crossing.heading) * offset;
    near(route.heightAt(x, z, distance), crossing.y + pavementOffset(crossing, offset), .021, 'preserve the cambered road deck');
  }
  assert.ok(stations.length > 2);
  for (const [i, q] of stations.entries()) {
    assert.ok(Number.isFinite(q.x + q.y + q.z + q.width) && q.width > 0);
    if (i) {
      assert.ok(q.arc > stations[i - 1].arc, 'successive sections have distinct positions');
      assert.ok(q.y <= stations[i - 1].y + 1e-7, 'even a cascade cannot run uphill');
    }
    if (pond) near(q.y, stations[0].y, 1e-7, 'pond surface stays level on sloping land');
    if (i === 0 || i === stations.length - 1 || q.fade < 1 || Math.abs(q.l) < 10) continue;
    const dx = stations[i+1].x - stations[i-1].x, dz = stations[i+1].z - stations[i-1].z;
    const span = Math.hypot(dx,dz);
    assert.ok(span > 1e-5, 'section has a well defined bank normal');
    assert.ok(route.heightAt(q.x,q.z) < q.y - 0.1, 'water has a submerged streambed');
    for (const side of [-1,1]) {
      const offset = side * (q.width + .70);
      const x = q.x - dz / span * offset, z = q.z + dx / span * offset;
      assert.ok(route.heightAt(x, z) > q.y, 'banks rise above the water');
      if (pond) {
        const p = route.project(x, z);
        assert.ok(p.offset > p.width / 2 + 3, 'a pond stays beyond the road and shoulders');
      }
    }
  }
}

function checkMarshalLines(stage, route) {
  const timing = createTiming(route);
  const car = createVehicle(CARS[0], stage, route);
  resetVehicle(car, route, route.length);
  timing.advance(car);
  assert.equal(timing.finished, false, 'jumping to the finish cannot certify a time');
  near(timing.recoverDistance(), 0, 5, 'recovery after skipping all intermediate gates');

  const firstGate = timing.nextGate;
  resetVehicle(car, route, firstGate);
  car.lateral = route.sample(firstGate).width + 5;
  timing.advance(car);
  assert.equal(timing.nextGate, firstGate, 'crossing well outside the stage does not clear a gate');
  car.lateral = 0;
  timing.advance(car);
  assert.ok(timing.nextGate > firstGate);
  assert.ok(timing.recoverDistance() > 0 && timing.recoverDistance() <= firstGate);
  resetVehicle(car, route, firstGate - 4);
  car.speed = -6;
  assert.equal(timing.wrongWay(car), false, 'a brief reversing manoeuvre does not interrupt pace notes');
  resetVehicle(car, route, firstGate - 18);
  car.speed = -6;
  assert.equal(timing.wrongWay(car), true, 'backtracking down the stage triggers the warning');
  car.speed = 6;
  assert.equal(timing.wrongWay(car), false, 'heading towards the finish clears the warning immediately');
  car.heading += Math.PI;
  assert.equal(timing.wrongWay(car), true, 'forward gear can also take the car the wrong way');
  const notes = makePaceNotes(route);
  assert.ok(notes.length > 8 && notes.some(note => note.right) && notes.some(note => !note.right));
  for (const note of readNotes(route)) assert.ok(existsSync(new URL('../audio/' + lineFile(noteWords(note)), import.meta.url)), 'the co-driver has recorded "' + noteWords(note) + '"');
  assert.ok(notes.every((note, i) => note.end >= note.distance && (!i || note.distance > notes[i - 1].distance)));
}

function completeRun(car, stage, route) {
  const timing = createTiming(route);
  const state = createVehicle(car, stage, route);
  let elapsed = 0, peakSpeed = 0, maxOffset = 0;
  while (!timing.finished && elapsed < route.length / 9 + 10) {
    stepVehicle(state, driveInput(state, route, car), dt, car, stage, route);
    elapsed += dt;
    timing.advance(state);
    maxOffset = Math.max(maxOffset, Math.abs(state.lateral));
    peakSpeed = Math.max(peakSpeed, state.speed);
  }
  assert.ok(timing.finished && state.distance > route.length - 8, stage.name + ' certified finish in ' + car.name);
  assert.equal(state.recoveries, 0, 'stage completed without automatic recovery');
  assert.ok(maxOffset < 8 && peakSpeed > 21,
    `${stage.name} / ${car.name}: offset ${maxOffset.toFixed(2)} m, peak speed ${peakSpeed.toFixed(1)} m/s`);
}

function checkRallyDynamicsUpgrade() {
  const audi = CARS.find(c => c.id === 'audi');
  const stage = STAGES[0];
  // 1. Split-mu verge drag
  const narrow = straight('broken tarmac', 0, 6.2);
  const split = createVehicle(audi, stage, narrow);
  resetVehicle(split, narrow, 100);
  split.x = 3.25;
  split.lateral = 3.25;
  split.speed = 25;
  split.gear = 3;
  advance(split, { throttle: 0.4 }, 0.3, audi, stage, narrow);
  assert.ok(split.wheelOff[1] > split.wheelOff[0] + 0.3 && split.wheelOff[3] > split.wheelOff[2] + 0.3,
    'split-mu detects off-road right wheels independently');
  assert.ok(split.heading > 0.005, 'verge drag pulls gently toward the grassy verge');

  // 2. Handbrake rear wheel lockup
  const wide = straight('asphalt', 0, 120);
  const lock = createVehicle(audi, stage, wide);
  resetVehicle(lock, wide, 100);
  lock.speed = 20;
  lock.gear = 3;
  advance(lock, { handbrake: 1 }, 0.1, audi, stage, wide);
  const frontBefore = lock.frontWheelSpin, rearBefore = lock.rearWheelSpin;
  advance(lock, { handbrake: 1 }, 0.1, audi, stage, wide);
  assert.ok(lock.wheelLock[2] > 0.8 && lock.wheelLock[3] > 0.8, 'handbrake locks both rear wheels');
  assert.ok(lock.rearWheelSpin - rearBefore < 0.05 && lock.frontWheelSpin - frontBefore > 0.4,
    'locked rear wheels stop spinning while fronts keep rolling');

  // 3. Brake thermal model
  const heat = createVehicle(audi, stage, wide);
  resetVehicle(heat, wide, 100);
  heat.speed = 100 / 3.6;
  heat.gear = 3;
  advance(heat, { brake: 1 }, 1.5, audi, stage, wide);
  const peakHeat = heat.brakeHeat;
  assert.ok(peakHeat > 0.15, 'heavy braking builds brake rotor heat (' + peakHeat + ')');
  heat.speed = 25;
  advance(heat, {}, 3, audi, stage, wide);
  assert.ok(heat.brakeHeat < peakHeat, 'airflow cools brake rotors when coasting');

  // 4. Turbo backfire and blowoff telemetry
  const boostCar = createVehicle(audi, stage, wide);
  let peakBackfire = 0, peakBlowoff = 0;
  for (let i = 0; i < 300; i++) {
    stepVehicle(boostCar, { throttle: 1 }, dt, audi, stage, wide);
    peakBackfire = Math.max(peakBackfire, boostCar.backfire);
    peakBlowoff = Math.max(peakBlowoff, boostCar.turboBlowoff);
  }
  for (let i = 0; i < 20; i++) {
    stepVehicle(boostCar, {}, dt, audi, stage, wide);
    peakBackfire = Math.max(peakBackfire, boostCar.backfire);
    peakBlowoff = Math.max(peakBlowoff, boostCar.turboBlowoff);
  }
  assert.ok(peakBackfire > 0.3 && peakBlowoff > 0.2,
    `upshift/lift triggers exhaust backfire (${peakBackfire.toFixed(2)}) and turbo blowoff (${peakBlowoff.toFixed(2)})`);
}

function checkChassisStabilityAndWeight() {
  const stage = STAGES[0];
  for (const car of CARS) {
    for (const surface of ['broken tarmac', 'gravel']) {
      const road = straight(surface, 0, 200);
      const s = createVehicle(car, stage, road);
      resetVehicle(s, road, 100);
      s.speed = 28;
      s.gear = 4;
      // Hold gentle throttle to maintain steady highway cruise without pitch transients
      for (let i = 0; i < 90; i++) stepVehicle(s, { throttle: 0.08 }, dt, car, stage, road);
      assert.ok(Math.abs(s.roll) < 0.004 && Math.abs(s.rollRate) < 0.02, `${car.id}/${surface} steady cruise has no spurious roll shake`);
      assert.ok(Math.abs(s.pitch) < 0.004 && Math.abs(s.pitchRate) < 0.02, `${car.id}/${surface} steady cruise has no spurious pitch shake`);
      assert.ok(Math.abs(s.bodyHeave) < 0.005, `${car.id}/${surface} steady cruise has no spurious heave shake`);
    }
  }
  const subaru = CARS[0];
  const wide = straight('asphalt', 0, 200);
  // Hard acceleration squats rear and shifts weight to rear wheels
  const accel = createVehicle(subaru, stage, wide);
  const staticRear = accel.wheelLoad[2] + accel.wheelLoad[3];
  advance(accel, { throttle: 1 }, 0.6, subaru, stage, wide);
  assert.ok(accel.wheelLoad[2] + accel.wheelLoad[3] > staticRear + 0.04, 'hard acceleration transfers real load to rear axle');
  assert.ok(accel.pitch > accel.groundPitch + 0.006, 'hard acceleration squats rear / lifts nose');

  // Hard braking dives nose and transfers weight to front wheels
  const brake = createVehicle(subaru, stage, wide);
  resetVehicle(brake, wide, 100);
  brake.speed = 28;
  brake.gear = 4;
  const staticFront = brake.wheelLoad[0] + brake.wheelLoad[1];
  advance(brake, { brake: 1 }, 0.4, subaru, stage, wide);
  assert.ok(brake.wheelLoad[0] + brake.wheelLoad[1] > staticFront + 0.08, 'hard braking transfers real load to front axle');
  assert.ok(brake.pitch < brake.groundPitch - 0.012, 'hard braking pitches the nose downward');

  // Sustained cornering rolls solid chassis and transfers load to outside tyres
  const turn = createVehicle(subaru, stage, wide);
  resetVehicle(turn, wide, 100);
  turn.speed = 24;
  turn.gear = 3;
  advance(turn, { steer: 0.75 }, 0.45, subaru, stage, wide);
  const leftLoad = turn.wheelLoad[0] + turn.wheelLoad[2];
  const rightLoad = turn.wheelLoad[1] + turn.wheelLoad[3];
  assert.ok(leftLoad > rightLoad + 0.12, 'right turn transfers real vertical load onto outside left tyres');
  assert.ok(turn.roll - turn.groundRoll > 0.012, 'right turn rolls the rigid chassis outward cleanly');
}

function checkAdvancedDrivingPhysics() {
  const stage = STAGES[0];
  const subaru = CARS[0];
  const route = createRoute(stage);

  // 1. Real stage undulations: zero chatter / high-frequency roll & pitch shake
  const cruise = createVehicle(subaru, stage, route);
  resetVehicle(cruise, route, 250);
  let sumPitchRateSq = 0, sumRollRateSq = 0, n = 0;
  for (let i = 0; i < 120; i++) {
    stepVehicle(cruise, driveInput(cruise, route, subaru), dt, subaru, stage, route);
    if (i >= 30) {
      sumPitchRateSq += cruise.pitchRate ** 2;
      sumRollRateSq += cruise.rollRate ** 2;
      n++;
    }
  }
  const rmsPitchRate = Math.sqrt(sumPitchRateSq / n);
  const rmsRollRate = Math.sqrt(sumRollRateSq / n);
  assert.ok(rmsPitchRate < 0.14 && rmsRollRate < 0.14,
    `real stage chassis remains composed without bounce/chatter (rmsPitch=${rmsPitchRate.toFixed(3)}, rmsRoll=${rmsRollRate.toFixed(3)})`);

  // 2. Engine braking: lifting in 2nd gear decelerates noticeably stronger than 5th gear
  const road = straight('asphalt', 0, 12);
  const gear2 = createVehicle(subaru, stage, road);
  resetVehicle(gear2, road, 100);
  gear2.speed = 24; gear2.gear = 2;
  advance(gear2, {}, 1.2, subaru, stage, road);
  const gear5 = createVehicle(subaru, stage, road);
  resetVehicle(gear5, road, 100);
  gear5.speed = 24; gear5.gear = 5;
  advance(gear5, {}, 1.2, subaru, stage, road);
  assert.ok(gear2.speed < gear5.speed - 0.6,
    `low gear engine braking slows more (${gear2.speed.toFixed(2)} vs ${gear5.speed.toFixed(2)} m/s)`);

  // 3. Aero downforce increases total tyre normal load cleanly at motorway speed
  const aero = createVehicle(subaru, stage, road);
  resetVehicle(aero, road, 100);
  aero.speed = 44; aero.gear = 5;
  advance(aero, { throttle: 0.35 }, 0.3, subaru, stage, road);
  const totalWl = aero.wheelLoad[0] + aero.wheelLoad[1] + aero.wheelLoad[2] + aero.wheelLoad[3];
  assert.ok(totalWl > 1.03 && aero.aeroDownforce > 400,
    `high-speed aero downforce loads the suspension (totalWl=${totalWl.toFixed(3)}, df=${aero.aeroDownforce.toFixed(0)} N)`);

  // 4. Independent 4-wheel spin, LSD differential & rear handbrake lockup
  const spinCar = createVehicle(subaru, stage, road);
  resetVehicle(spinCar, road, 100);
  spinCar.speed = 20; spinCar.gear = 3;
  advance(spinCar, { steer: 0.6, handbrake: 1 }, 0.25, subaru, stage, road);
  assert.ok(spinCar.wheelOmega[0] > 15 && spinCar.wheelOmega[2] < 2,
    `handbrake locks rear wheels while fronts continue rolling (FL=${spinCar.wheelOmega[0].toFixed(1)}, RL=${spinCar.wheelOmega[2].toFixed(1)})`);
  assert.ok(spinCar.wheelSpinAngle[0] > spinCar.wheelSpinAngle[2] + 1.0,
    'front wheel rotation angle advances independently of locked rear wheels');

  // 5. Verge drag vs tarmac & wet speed penalty
  const offCar = createVehicle(subaru, stage, straight('asphalt', 0, 7));
  resetVehicle(offCar, road, 100);
  offCar.x = 6.2; offCar.lateral = 6.2;
  offCar.speed = 22; offCar.gear = 4;
  advance(offCar, {}, 1.5, subaru, stage, straight('asphalt', 0, 7));
  assert.ok(offCar.offRoad > 0.8 && offCar.speed < gear5.speed - 0.5,
    `off-road verge adds rolling drag and resistance (off=${offCar.offRoad.toFixed(2)}, v=${offCar.speed.toFixed(2)})`);

  // 6. Glancing wall scrape restitution + tangential friction
  const wallRoad = straight('asphalt', 0, 12);
  wallRoad.obstacles = [{ x: 2.45, z: -105, radius: 0.9 }];
  const wallCar = createVehicle(subaru, stage, wallRoad);
  resetVehicle(wallCar, wallRoad, 100);
  wallCar.x = 1.35; wallCar.speed = 22; wallCar.gear = 3;
  let peakImpact = 0;
  for (let i = 0; i < 21; i++) {
    stepVehicle(wallCar, { steer: 0.04 }, dt, subaru, stage, wallRoad);
    peakImpact = Math.max(peakImpact, wallCar.impact);
  }
  assert.ok(peakImpact > 0.05 && wallCar.speed < 21.4 && Number.isFinite(wallCar.rollRate),
    `barrier contact bleeds speed via wall friction and shocks chassis (v=${wallCar.speed.toFixed(2)}, peakImpact=${peakImpact.toFixed(2)})`);
}

function checkFrameBlend() {
  const car = CARS[0], stage = STAGES[0], road = straight('asphalt', 0, 200);
  const state = createVehicle(car, stage, road);
  advance(state, { throttle: 1, steer: 0.2 }, 2, car, stage, road);
  const before = blendVehicle({}, state, state, 1);
  stepVehicle(state, { throttle: 1, steer: 0.2 }, 1 / 120, car, stage, road);
  const half = blendVehicle({}, before, state, 0.5);
  near(half.z, (before.z + state.z) / 2, 1e-9, 'a drawn frame lies between two physics steps');
  near(half.wheelSpinAngle[0], (before.wheelSpinAngle[0] + state.wheelSpinAngle[0]) / 2, 1e-9, 'wheel rotation is blended');
  assert.ok(half.wheelSpinAngle !== state.wheelSpinAngle && half.surface === state.surface && half.setup === state.setup);
  assert.notEqual(before.z, state.z);
}

checkDynamics();
checkFrameBlend();
checkContactGrid();
checkTreadOnBank();
checkRoadside();
checkControlRecovery();
checkIndividualBrakeGrip();
checkBodyFootprint();
checkSuspension();
checkRallyDynamicsUpgrade();
checkChassisStabilityAndWeight();
checkAdvancedDrivingPhysics();
for (const stage of STAGES) {
  await loadLand(createRouteLayout(stage));
  const base = createRoute(stage);
  if (stage.id === 'nevada') assert.equal(base.brook.channels.length, 0, 'keep the desert washes dry');
  for (const channel of base.brook.channels) checkBrook(base, channel);
  for (const reverse of [false, true]) {
    const route = driveRoute(base, reverse);
    checkDirection(base, route, reverse);
    if (stage.id === 'czech') checkPassTerrain(stage, route);
    checkMarshalLines(stage, route);
    for (const car of CARS) completeRun(car, stage, route);
  }
}
console.log('Rally dynamics, both route directions and all timed car/stage runs passed.');
