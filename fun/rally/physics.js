// Distances are metres, angles are radians, and positive steering turns right.
// Body-frame velocities are longitudinal (speed) and lateral (sideSpeed).
import { pavementMoisture } from './road-surface.js';
import { PLOUGHED, YARD } from './world/geology/surface.js';

const G = 9.80665;
const _driveOut = { torqueFactor: 0, brake: 0 };
const _roadScratch = {};
const _nearScratch = {};

function sampleWheelGround(state, road, ground, sin, cos, forward, right) {
  return ground
    ? ground(state.x + sin * forward + cos * right, state.z - cos * forward + sin * right, state.distance)
    : road.y + (forward * Math.cos(road.heading - state.heading) + right * Math.sin(road.heading - state.heading)) * (road.grade || 0);
}
const IDLE = 980;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// The race runs at 120 Hz. Cache the integer-rate filters used by all four
// wheels and keep the exact response for variable steering rates or substeps.
const FIXED = 1 / 120;
const stepResponse = Float64Array.from({ length: 59 }, (_, rate) => -Math.expm1(-rate * FIXED));
function approach(v, target, frequency, dt) {
  const gain = dt === FIXED && Number.isInteger(frequency) && frequency >= 0 && frequency < stepResponse.length
    ? stepResponse[frequency] : -Math.expm1(-frequency * dt);
  return v + (target - v) * gain;
}

const SETUPS = {
  subaru: {
    wheelbase: 2.52, frontWeight: 0.57, frontDrive: 0.42, cg: 0.48, inertia: 1.32,
    gears: [3.083, 2.062, 1.545, 1.151, 0.825], final: 4.44, redline: 7650, peak: 6100,
    turboLag: 3.3, antiLag: 0.32, trailRotate: 0.22, heaveFreq: 1.50, arbFront: 0.56, arbRear: 0.44,
    lsdLock: 0.48, antiDive: 0.24, antiSquat: 0.16, cdA: 0.72, clAFront: 0.18, clARear: 0.28, engineBrake: 0.72,
  },
  lancia: {
    wheelbase: 2.48, frontWeight: 0.60, frontDrive: 0.48, cg: 0.53, inertia: 1.24,
    gears: [3.50, 2.18, 1.52, 1.16, 0.93], final: 3.85, redline: 6600, peak: 5750,
    turboLag: 3.1, antiLag: 0.38, trailRotate: 0.19, heaveFreq: 1.58, arbFront: 0.54, arbRear: 0.46,
    lsdLock: 0.42, antiDive: 0.20, antiSquat: 0.18, cdA: 0.76, clAFront: 0.16, clARear: 0.26, engineBrake: 0.68,
  },
  audi: {
    wheelbase: 2.20, frontWeight: 0.61, frontDrive: 0.50, cg: 0.50, inertia: 1.38,
    gears: [3.60, 2.13, 1.46, 1.07, 0.78], final: 4.11, redline: 7250, peak: 6650,
    turboLag: 1.85, antiLag: 0.52, trailRotate: 0.26, heaveFreq: 1.64, arbFront: 0.58, arbRear: 0.48,
    lsdLock: 0.54, antiDive: 0.26, antiSquat: 0.20, cdA: 0.78, clAFront: 0.20, clARear: 0.32, engineBrake: 0.76,
  },
  mitsubishi: {
    wheelbase: 2.51, frontWeight: 0.60, frontDrive: 0.45, cg: 0.50, inertia: 1.30,
    gears: [2.785, 1.95, 1.444, 1.096, 0.825], final: 4.529, redline: 7000, peak: 6500,
    turboLag: 2.9, antiLag: 0.40, trailRotate: 0.25, heaveFreq: 1.55, arbFront: 0.57, arbRear: 0.45,
    lsdLock: 0.52, antiDive: 0.23, antiSquat: 0.17, cdA: 0.74, clAFront: 0.19, clARear: 0.30, engineBrake: 0.72,
  },
  // The engine sits behind the seats: light on the nose, quick to turn.
  peugeot: {
    wheelbase: 2.54, frontWeight: 0.47, frontDrive: 0.36, cg: 0.47, inertia: 1.14,
    gears: [3.18, 1.94, 1.39, 1.06, 0.82], final: 4.43, redline: 7200, peak: 6500,
    turboLag: 2.6, antiLag: 0.42, trailRotate: 0.27, heaveFreq: 1.62, arbFront: 0.55, arbRear: 0.47,
    lsdLock: 0.50, antiDive: 0.22, antiSquat: 0.19, cdA: 0.70, clAFront: 0.16, clARear: 0.27, engineBrake: 0.70,
  },
};

export const redlineOf = (carId) => SETUPS[carId].redline;

function surfaceRoughnessSignal(x, z) {
  const a = Math.sin(x * 1.73 + z * 1.19) * Math.cos(x * 0.89 - z * 1.61);
  const b = Math.sin(x * 4.31 - z * 3.87) * 0.45;
  const c = Math.cos(x * 9.17 + z * 8.53) * 0.22;
  return a + b + c;
}

const SURFACES = {
  asphalt: { grip: 1.24, stiffness: 9.4, rolling: 0.013, roughness: 0.005, peakSlip: 0.16, slideFalloff: 0.12, wetPenalty: 0.16 },
  gravel: { grip: 0.92, stiffness: 6.3, rolling: 0.028, roughness: 0.024, peakSlip: 0.26, slideFalloff: 0.05, wetPenalty: 0.07 },
  // Packed snow on studs. Water that runs over the road has frozen, hence the high penalty.
  snow: { grip: 0.77, stiffness: 5.6, rolling: 0.024, roughness: 0.013, peakSlip: 0.27, slideFalloff: 0.03, wetPenalty: 0.3 },
  'broken tarmac': { grip: 1.09, stiffness: 7.9, rolling: 0.019, roughness: 0.016, peakSlip: 0.20, slideFalloff: 0.08, wetPenalty: 0.12 }
};

// `fit` is how the car starts: `manual` gears, the `damage` it carries, and
// `fragile` if damage slows it down.
export function createVehicle(car, stage, route, condition, fit = {}) {
  const setup = SETUPS[car.id] || SETUPS.subaru;
  const state = {
    carId: car.id, wheelRadius: car.wheelRadius || 0.315,
    setup,
    manual: Boolean(fit.manual), fragile: Boolean(fit.fragile),
    damage: fit.damage?.amount ?? 0, bend: fit.damage?.bend ?? 0,
    // Front, rear, left and right.
    dents: [...(fit.damage?.dents ?? [0, 0, 0, 0])],
    track: car.track || 1.5, frontAxle: -(car.frontZ ?? -((car.wheelbase || 2.52) * .5)),
    wheelbase: car.wheelbase || setup.wheelbase || 2.52,
    length: car.length || 4.2, width: car.width || 1.77,
    wheelTravel: [0, 0, 0, 0], contactHeight: [0, 0, 0, 0],
    wheelContactY: [0, 0, 0, 0], wheelWorldOffset: [0, 0, 0, 0],
    prevContactHeight: [0, 0, 0, 0], wheelGroundVel: [0, 0, 0, 0],
    wheelOmega: [0, 0, 0, 0], wheelSpinAngle: [0, 0, 0, 0],
    wheelLoad: [0, 0, 0, 0],
    wheelOff: [0, 0, 0, 0], wheelWet: [0, 0, 0, 0],
    wheelSlip: [0, 0, 0, 0], wheelLock: [0, 0, 0, 0],
    recoveries: 0,
    // Roadside things this run has knocked down, in order, with the car's velocity at each hit.
    knocked: new Map()
  };
  setRoadWeather(state, stage, condition);
  state.suspension = suspensionRates(state, car.mass || 1250);
  return resetVehicle(state, route, 0, car.mass || 1250);
}

export function setRoadWeather(state, stage, condition) {
  // Rain wets the whole road, on top of the springs along the stage.
  state.stageWet = condition?.wet ?? 0;
  state.stageGrip = condition?.grip ?? 1;
  state.snow = condition?.snow ?? 0;
  state.defaultSurface = condition?.snow ? 'snow' : stage.surface?.toLowerCase() || 'asphalt';
}

export function resetVehicle(state, route, distance = 0, mass = 1250) {
  const position = clamp(distance, 0, route.length);
  const road = route.sample(position);
  // Build the obstacle bins on the grid, before the first timed step.
  contactGrid(route);
  state.wheelOff?.fill(0);
  state.wheelWet?.fill(0);
  state.wheelSlip?.fill(0);
  state.wheelLock?.fill(0);
  state.wheelGroundVel?.fill(0);
  state.wheelWorldOffset?.fill(0);
  state.wheelOmega?.fill(0);
  state.wheelSpinAngle?.fill(0);
  Object.assign(state, {
    x: road.x, y: road.y, z: road.z, heading: road.heading,
    speed: 0, sideSpeed: 0, yawRate: 0, distance: position, lateral: 0, steer: 0,
    rpm: IDLE, gear: 1, reverseHold: 0, shiftTimer: 0, shiftLock: 0,
    roll: 0, pitch: Math.atan(road.grade || 0), groundPitch: Math.atan(road.grade || 0),
    groundRoll: 0, wheelSpin: 0, frontWheelSpin: 0, rearWheelSpin: 0,
    supportY: road.y, sprungY: road.y, bodyHeave: 0,
    verticalSpeed: 0, air: 0, rollRate: 0, pitchRate: 0, frontOff: 0, rearOff: 0, brakePressure: 0, absPhase: 0,
    normalLoad: 1, contactLoad: 1, prevNormalLoad: 1, aeroDownforce: 0, steerTorque: 0,
    slip: 0, wetness: 0, offRoad: 0, accelLong: 0, accelSide: 0, impact: 0, brush: 0, crop: 0, tilled: 0,
    engineLoad: 0, boost: 0, braking: 0, brakeHeat: 0, tyreTemp: 0.25, backfire: 0, turboBlowoff: 0,
    bumpIntensity: 0, landingImpact: 0, air: 0, driftAngle: 0, lateralG: 0, longitudinalG: 0,
    prevLoad: 0, prevBoost: 0, prevGear: 1,
    surface: state.snow ? 'snow' : road.surface || state.defaultSurface
  });
  followTerrain(state, route, road, 0, mass);
  return state;
}

function transmission(state, throttle, brake, shift, dt) {
  const setup = state.setup;
  state.shiftTimer = Math.max(0, state.shiftTimer - dt);
  state.shiftLock = Math.max(0, state.shiftLock - dt);

  if (state.gear > 0) {
    state.reverseHold = brake > 0.22 && throttle < 0.08 && state.speed < 0.25
      ? state.reverseHold + dt : 0;
    if (state.reverseHold > 0.42) {
      state.gear = -1;
      state.shiftLock = 0.24;
    }
  } else if (throttle > 0.12 && state.speed > -0.3) {
    state.gear = 1;
    state.reverseHold = 0;
    state.shiftLock = 0.24;
  }

  const reverse = state.gear === -1;
  const powerPedal = reverse ? brake : throttle;
  const wheelRPM = Math.abs(state.speed) * 60 / (2 * Math.PI * state.wheelRadius);
  let ratio = reverse ? 3.35 : setup.gears[state.gear - 1];
  let coupledRPM = wheelRPM * ratio * setup.final;

  if (!reverse && state.manual) {
    const next = clamp(state.gear + shift, 1, setup.gears.length);
    // The box refuses a lower gear that would over-rev the engine.
    if (next !== state.gear && wheelRPM * setup.gears[next - 1] * setup.final < setup.redline * 1.03) {
      state.gear = next;
      state.shiftTimer = 0.075;
    }
    ratio = setup.gears[state.gear - 1];
    coupledRPM = wheelRPM * ratio * setup.final;
  } else if (!reverse && state.shiftLock === 0) {
    const shiftAt = setup.redline * (0.63 + 0.30 * powerPedal);
    const lowerRPM = wheelRPM * setup.gears[Math.max(0, state.gear - 2)] * setup.final;
    if (coupledRPM > shiftAt && (powerPedal > 0.06 || coupledRPM > setup.redline * 0.94) && state.gear < setup.gears.length) {
      state.gear++;
      state.shiftTimer = 0.105;
      state.shiftLock = 0.48;
    } else if (state.gear > 1 && coupledRPM < setup.peak * (0.32 + 0.12 * powerPedal) && lowerRPM < shiftAt * 0.89) {
      state.gear--;
      state.shiftTimer = 0.08;
      state.shiftLock = 0.36;
    }
    ratio = setup.gears[state.gear - 1];
    coupledRPM = wheelRPM * ratio * setup.final;
  }

  // The clutch slips at launch. With no pedal the engine returns to idle.
  const launchRPM = IDLE + powerPedal * (reverse ? 1100 : 2000);
  const rpmTarget = clamp(Math.max(launchRPM, coupledRPM), IDLE, setup.redline);
  state.rpm = approach(state.rpm, rpmTarget, 12, dt);
  state.engineLoad = powerPedal * (state.shiftTimer > 0 ? 0.12 : 1);
  if ((reverse && state.speed < -11) || coupledRPM > setup.redline) state.engineLoad = 0;

  // Approximate turbo torque delivery with a broad midrange and a falling top end.
  const rpmFraction = state.rpm / setup.peak;
  const spool = 0.54 + 0.46 * clamp((rpmFraction - 0.17) / 0.38, 0, 1);
  const highRPM = 1 - 0.26 * clamp((rpmFraction - 0.77) / 0.42, 0, 1);
  let targetBoost = state.engineLoad * clamp((rpmFraction - 0.17) / 0.38, 0, 1);
  if (state.shiftTimer > 0) {
    targetBoost = Math.max(targetBoost, setup.antiLag * 0.35 * state.prevBoost);
  }
  const response = targetBoost < state.boost ? 7 : setup.turboLag;
  state.boost = approach(state.boost, targetBoost, response, dt);

  state.backfire *= Math.exp(-dt * 14);
  state.turboBlowoff *= Math.exp(-dt * 7);
  if (state.gear > state.prevGear && state.rpm > setup.peak * 0.68 && state.prevBoost > 0.30) {
    state.backfire = Math.max(state.backfire, clamp(0.65 + state.prevBoost * 0.35, 0, 1));
    state.turboBlowoff = Math.max(state.turboBlowoff, state.prevBoost * 0.92);
  } else if (state.prevLoad > 0.52 && state.engineLoad < 0.14 && state.prevBoost > 0.38 && state.rpm > setup.peak * 0.50) {
    state.backfire = Math.max(state.backfire, clamp(0.50 + state.prevBoost * 0.45, 0, 1));
    state.turboBlowoff = Math.max(state.turboBlowoff, state.prevBoost * 0.88);
  } else if (state.gear > 0 && state.gear < state.prevGear && state.rpm > setup.peak * 0.48) {
    state.backfire = Math.max(state.backfire, clamp(0.42 + (state.rpm / setup.redline) * 0.36, 0, 1));
  }
  state.prevGear = state.gear;
  state.prevLoad = approach(state.prevLoad, state.engineLoad, 18, dt);
  state.prevBoost = approach(state.prevBoost, state.boost, 14, dt);

  const torqueFactor = spool * highRPM * (0.60 + 0.40 * state.boost) / 0.858;
  // Engine and gearbox rotational inertia is felt most strongly in first gear.
  const inertiaFactor = 1 / (1.04 + 0.018 * ratio * ratio);
  _driveOut.torqueFactor = torqueFactor * inertiaFactor * state.engineLoad * ratio * setup.final * (reverse ? -1 : 1);
  // Overrun compression braking scales with active gear ratio and engine RPM.
  const overrun = !reverse && powerPedal < 0.08 && coupledRPM > IDLE * 1.1
    ? (setup.engineBrake || 0.72) * ratio * setup.final * (0.35 + 0.65 * clamp(coupledRPM / setup.redline, 0, 1.1))
    : 0;
  _driveOut.engineBrake = overrun;
  _driveOut.brake = reverse ? throttle : brake;
  return _driveOut;
}

function cornerForce(sideVelocity, forwardSpeed, stiffness, forceLimit, peakSlip = 0.22, slideFalloff = 0.08) {
  const slipAngle = Math.atan2(sideVelocity, Math.max(2.6, Math.abs(forwardSpeed)));
  // The tyre reaches peak lateral grip around peakSlip and drops gently toward sliding saturation.
  const falloff = 1 - slideFalloff * clamp((Math.abs(slipAngle) - peakSlip) / 0.52, 0, 1);
  return -forceLimit * Math.tanh(stiffness * slipAngle) * falloff;
}

// The broad phase keeps contact cost independent of total stage length.
const obstacleCache = new WeakMap();
const CELL = 20;
const gridKey = (ix, iz) => ix * 65536 + iz;
function contactGrid(route) {
  const obstacles = route.obstacles;
  if (!obstacles?.length) return null;
  const previous = obstacleCache.get(route);
  if (previous?.source === obstacles && previous.count === obstacles.length) return previous.grid;
  const grid = new Map();
  for (const obstacle of obstacles) {
    const reach = obstacle.radius + 2.6;
    for (let ix = Math.floor((obstacle.x - reach) / CELL); ix <= Math.floor((obstacle.x + reach) / CELL); ix++) {
      for (let iz = Math.floor((obstacle.z - reach) / CELL); iz <= Math.floor((obstacle.z + reach) / CELL); iz++) {
        const key = gridKey(ix, iz);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(obstacle);
      }
    }
  }
  obstacleCache.set(route, { source: obstacles, count: obstacles.length, grid });
  return grid;
}

// A post, board or thin trunk that gives way. It takes some speed with it and
// stays down for the rest of the run, also after a recovery.
function knockDown(state, o, impactSpeed, normalLong, normalSide, arm, mass) {
  const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  state.knocked.set(o, {
    vx: state.speed * sin + state.sideSpeed * cos,
    vz: -state.speed * cos + state.sideSpeed * sin,
  });
  if (o.joined) state.knocked.set(o.joined, state.knocked.get(o));
  const lost = Math.min(impactSpeed, impactSpeed * o.mass / (mass + o.mass) + (o.holds ?? 0) * .3);
  state.speed += lost * normalLong;
  state.sideSpeed += lost * normalSide;
  state.yawRate = clamp(state.yawRate + lost * arm * .5 / state.setup.inertia, -1.55, 1.55);
  state.impact = Math.max(state.impact, clamp(.1 + lost * .11 + impactSpeed * Math.min(o.mass, 12) * .0008, 0, .8));
  const blow = clamp((lost - .6) / 15, 0, 1);
  if (blow > 0) dentBody(state, .7 * blow ** 1.4, blow, normalLong, normalSide);
}

function dentBody(state, harm, blow, normalLong, normalSide) {
  state.damage = Math.min(1, state.damage + harm);
  state.bend = clamp(state.bend + normalSide * harm, -1, 1);
  const [front, rear, left, right] = state.dents, dent = (old, share) => Math.min(1, old + Math.max(0, share) * blow * 1.3);
  state.dents = [dent(front, -normalLong), dent(rear, normalLong), dent(left, normalSide), dent(right, -normalSide)];
}

function resolveContacts(state, route, dt, mass) {
  state.brush = Math.max(0, state.brush - dt * 5);
  const grid = contactGrid(route);
  const nearby = grid?.get(gridKey(Math.floor(state.x / CELL), Math.floor(state.z / CELL)));
  if (!nearby) return;
  const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  for (const o of nearby) {
    if (state.knocked.has(o)) continue;
    // Minkowski sum of a rounded, model-sized body and the roadside post.
    const long = (o.x - state.x) * sin - (o.z - state.z) * cos;
    const side = (o.x - state.x) * cos + (o.z - state.z) * sin;
    const corner = .24, halfLong = state.length * .5 - corner, halfSide = state.width * .5 - corner;
    const lever = clamp(long, -halfLong, halfLong);
    const across = clamp(side, -halfSide, halfSide);
    const dl = lever - long, ds = across - side;
    const separationSq = dl * dl + ds * ds;
    const reach = o.radius + corner;
    if (separationSq >= reach * reach) continue;
    const separation = Math.sqrt(separationSq);
    if (o.drag) {
      // Twigs and leaves hold the car back without stopping it.
      const press = Math.min(1, (reach - separation) / .5);
      const slowed = Math.exp(-o.drag * press * dt);
      state.speed *= slowed;
      state.sideSpeed *= slowed;
      state.brush = Math.max(state.brush, press * Math.min(1, Math.abs(state.speed) / 9));
      continue;
    }
    let depth = reach - separation;
    let normalLong = dl / Math.max(separation, 1e-6), normalSide = ds / Math.max(separation, 1e-6);
    if (separation < 1e-6) {
      // A deep initial overlap can occur after recovery or a severe side hit.
      // Leave via the nearest face with a consistent impulse direction.
      if (halfLong - Math.abs(long) < halfSide - Math.abs(side)) {
        normalLong = long > 0 ? -1 : 1;
        depth += halfLong - Math.abs(long);
      } else {
        normalSide = side > 0 ? -1 : 1;
        depth += halfSide - Math.abs(side);
      }
    }
    const arm = lever * normalSide - across * normalLong;
    const incoming = state.speed * normalLong + state.sideSpeed * normalSide + state.yawRate * arm;
    if (o.mass && -incoming > (o.holds ?? .3)) {
      knockDown(state, o, -incoming, normalLong, normalSide, arm, mass);
      continue;
    }
    state.x += (normalLong * sin + normalSide * cos) * depth;
    state.z += (-normalLong * cos + normalSide * sin) * depth;
    if (incoming >= 0) continue;
    // Speed-dependent restitution (low-speed brush vs hard impact) + tangential scrape friction.
    const impactSpeed = -incoming;
    const restitution = 0.08 + 0.22 * smooth(4, 24, impactSpeed);
    const impulse = -(1 + restitution) * incoming / (1 + arm * arm / state.setup.inertia);
    const tLong = -normalSide, tSide = normalLong;
    const tArm = lever * tSide - across * tLong;
    const vTangential = state.speed * tLong + state.sideSpeed * tSide + state.yawRate * tArm;
    const scrapeLimit = 0.28 * Math.abs(impulse);
    const scrapeImpulse = clamp(-vTangential / (1 + tArm * tArm / state.setup.inertia), -scrapeLimit, scrapeLimit);
    state.speed += impulse * normalLong + scrapeImpulse * tLong;
    state.sideSpeed += impulse * normalSide + scrapeImpulse * tSide;
    state.yawRate = clamp(state.yawRate + (impulse * arm + scrapeImpulse * tArm) * 0.62 / state.setup.inertia, -1.55, 1.55);
    const impactSeverity = Math.min(1, impactSpeed / 13);
    state.impact = Math.max(state.impact, impactSeverity);
    const blow = clamp((impactSpeed - 2.5) / 15, 0, 1);
    if (blow > 0) {
      const harm = 0.7 * blow ** 1.4;
      dentBody(state, harm, blow, normalLong, normalSide);
    }
    // Transfer real physical impact shock into chassis roll and pitch rates.
    state.rollRate = clamp(state.rollRate - normalSide * impactSeverity * 1.15, -2.2, 2.2);
    state.pitchRate = clamp(state.pitchRate - normalLong * impactSeverity * 0.85, -1.8, 1.8);
  }
}

// Geometry, spring rates and critical damping stay fixed across recoveries.
// A slightly faster rear axle helps settle the body after the front hits a bump.
function suspensionRates({ setup, wheelbase, track }, mass) {
  const omega = 2 * Math.PI * setup.heaveFreq;
  const axle = (arm, fraction, frequency, bar) => {
    const m = mass * fraction * .5;
    return {
      arm, staticLoad: fraction * .5, k: m * frequency * frequency, cCrit: 2 * m * frequency,
      antiRoll: mass * omega * omega * bar * .5,
    };
  };
  return {
    front: axle(wheelbase * (1 - setup.frontWeight), setup.frontWeight, omega * .96, setup.arbFront),
    rear: axle(-wheelbase * setup.frontWeight, 1 - setup.frontWeight, omega * 1.07, setup.arbRear),
    iPitch: mass * (wheelbase * .43) ** 2,
    iRoll: mass * (track * .42) ** 2,
  };
}

const _comp = [0, 0, 0, 0];
const _compVel = [0, 0, 0, 0];

// Rigid-chassis 4-corner spring-damper platform fitted above the four tyre
// contact patches. Body heave, pitch, roll, and dynamic corner loads integrate
// from real wheel deflections, anti-roll bars, bump stops, and CG inertia.
// Standing crops brush along the car; a ploughed plot is soft and bogs it down.
function crossField(state, route, dt) {
  const field = state.offRoad > .95 && state.air < .03 && !state.snow && route.fieldAt?.(state.x, state.z, state.distance);
  const weight = field && field.kind !== YARD ? field.weight : 0;
  state.tilled = field?.kind === PLOUGHED ? weight : 0;
  state.crop = weight && !state.tilled ? field.kind : 0;
  if (!weight) return;
  const pull = (state.tilled ? 3.2 : 1.1) * weight * dt, going = Math.hypot(state.speed, state.sideSpeed);
  const slowed = going > pull ? 1 - pull / going : 0;
  state.speed *= slowed;
  state.sideSpeed *= slowed;
  if (state.crop) state.brush = Math.max(state.brush, .7 * weight * Math.min(1, going / 9));
}

function followTerrain(state, route, road, dt, mass = 1250) {
  const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  const front = state.frontAxle, rear = front - state.wheelbase, halfTrack = state.track * .5;
  const ground = route.contactAt ?? route.heightAt;
  state.y = sampleWheelGround(state, road, ground, sin, cos, 0, 0);
  const h = state.contactHeight;
  h[0] = sampleWheelGround(state, road, ground, sin, cos, front, -halfTrack);
  h[1] = sampleWheelGround(state, road, ground, sin, cos, front, halfTrack);
  h[2] = sampleWheelGround(state, road, ground, sin, cos, rear, -halfTrack);
  h[3] = sampleWheelGround(state, road, ground, sin, cos, rear, halfTrack);
  // Tussocks, molehills and old ruts: finer than the ground mesh, and only off the road.
  for (let i = 0; i < 4; i++) {
    const height = (.026 - .01 * state.snow + .03 * state.tilled) * state.wheelOff[i];
    if (!height) continue;
    const forward = i < 2 ? front : rear, right = i & 1 ? halfTrack : -halfTrack;
    h[i] += height * Math.max(0, surfaceRoughnessSignal(state.x + sin * forward + cos * right, state.z - cos * forward + sin * right));
  }
  const frontHeight = (h[0] + h[1]) * .5, rearHeight = (h[2] + h[3]) * .5;
  const incline = (frontHeight - rearHeight) / state.wheelbase;
  const bank = ((h[1] - h[0]) + (h[3] - h[2])) / (2 * state.track);
  state.groundPitch = Math.atan(incline);
  state.groundRoll = Math.atan(bank * Math.cos(state.groundPitch));
  const up = Math.max(.4, Math.cos(state.groundPitch) * Math.cos(state.groundRoll));
  const twist = (h[0] + h[3] - h[1] - h[2]) * .25;
  let support = frontHeight - front * incline;
  // If an axle reaches its bump stop, the high contact takes the body weight;
  // the diagonally opposite tyre can run out of droop and unload.
  const axleLift = Math.max(0, Math.abs(twist) - .103 * up);
  const setup = state.setup;
  const rates = state.suspension;
  let totalAccel = 0;
  const wc = state.wheelContactY;
  if (dt > 0) {
    const absSpeed = Math.abs(state.speed);
    const fwdAir = Math.max(0, state.speed);
    const dynQ = 0.5 * 1.225 * fwdAir * fwdAir;
    const downF = dynQ * (setup.clAFront || 0.18);
    const downR = dynQ * (setup.clARear || 0.28);
    state.aeroDownforce = downF + downR;

    const tanPitch = Math.tan(state.pitch);
    const tanRoll = Math.tan(state.roll) / Math.max(0.4, Math.cos(state.pitch));
    const speedFactor = smooth(2, 18, absSpeed);
    const surfRough = (SURFACES[state.surface || state.defaultSurface]?.roughness ?? 0.025) + 0.03 * state.offRoad;
    let peakVel = 0;
    let sumFn = 0, tauPitch = 0, tauRoll = 0;

    for (let i = 0; i < 4; i++) {
      const fOff = i < 2 ? front : rear;
      const rOff = i & 1 ? halfTrack : -halfTrack;
      // Tire vertical compliance filters high-frequency polygon facet steps before reaching the damper.
      wc[i] = approach(wc[i], h[i], 58, dt);
      const rawVel = clamp((wc[i] - state.prevContactHeight[i]) / dt, -7, 7);
      state.wheelGroundVel[i] = approach(state.wheelGroundVel[i], rawVel, 22, dt);
      state.prevContactHeight[i] = wc[i];

      const cornerHeight = state.sprungY + tanPitch * fOff + tanRoll * rOff;
      const cornerVel = state.verticalSpeed + state.pitchRate * (i < 2 ? rates.front.arm : rates.rear.arm) + state.rollRate * rOff;
      const comp = Math.min(wc[i] - cornerHeight, 0.3);
      const compVel = state.wheelGroundVel[i] - cornerVel;
      _comp[i] = comp;
      _compVel[i] = compVel;
      peakVel = Math.max(peakVel, Math.abs(compVel));
    }

    // Anti-dive under braking and anti-squat under throttle carry a portion of longitudinal couple through wishbone links.
    const geomScale = state.accelLong < 0 ? (setup.antiDive ?? 0.22) : (setup.antiSquat ?? 0.16);
    const geomLongTransfer = 0.5 * geomScale * (-mass * state.accelLong * (setup.cg / state.wheelbase));

    for (let i = 0; i < 4; i++) {
      const { arm, staticLoad, k, cCrit, antiRoll } = i < 2 ? rates.front : rates.rear;
      const comp = _comp[i];
      const compVel = _compVel[i];
      // Digressive damper blow-off valve: high low-speed damping kills wobble, knee softens sharp impacts.
      const absVel = Math.abs(compVel);
      const digVel = absVel <= 0.24 ? compVel : Math.sign(compVel) * (0.24 + (absVel - 0.24) * 0.36);
      const zeta = compVel > 0 ? 0.66 : 1.04;
      // A bank met at speed is a wall, not a spring: past the bump stop the body is carried up below.
      const over = clamp(comp - 0.072, 0, 0.11);
      const stopForce = over > 0 ? k * 3.8 * over * (1 + over * 18) + (compVel > 0 ? cCrit * 0.65 * digVel * Math.min(1, over * 20) : 0) : 0;
      const arbForce = antiRoll * (comp - _comp[i ^ 1]);
      const geomAdd = i < 2 ? geomLongTransfer : -geomLongTransfer;
      const fn = comp <= -0.145
        ? 0
        : Math.max(0, mass * G * staticLoad + k * comp + cCrit * zeta * digVel + stopForce + arbForce + geomAdd);
      state.wheelLoad[i] = fn / (mass * G);
      sumFn += fn;
      tauPitch += fn * arm;
      tauRoll += fn * (i & 1 ? halfTrack : -halfTrack);
    }

    // Include real inertial weight-transfer couples and aerodynamic downforce pitch balance.
    tauPitch += mass * state.accelLong * setup.cg - downF * rates.front.arm - downR * rates.rear.arm;
    tauRoll += mass * state.accelSide * setup.cg;

    totalAccel = (sumFn - mass * G - state.aeroDownforce) / mass;
    state.verticalSpeed += totalAccel * dt;
    state.sprungY += state.verticalSpeed * dt;
    state.pitchRate += (tauPitch / rates.iPitch) * dt;
    state.rollRate += (tauRoll / rates.iRoll) * dt;
    const nextPitch = state.pitch + state.pitchRate * dt;
    const nextRoll = state.roll + state.rollRate * dt;
    // In the air the body turns freely until the ground comes up to meet it.
    const freedom = Math.min(.22, state.air * .6);
    state.pitch = clamp(nextPitch, state.groundPitch - .095 - freedom, state.groundPitch + .095 + freedom);
    state.roll = clamp(nextRoll, state.groundRoll - .22 - freedom, state.groundRoll + .22 + freedom);
    if (state.pitch !== nextPitch) state.pitchRate *= 0.2;
    if (state.roll !== nextRoll) state.rollRate *= 0.2;

    const roughAudio = Math.abs(surfaceRoughnessSignal(state.x, state.z)) * surfRough * 12;
    state.bumpIntensity = approach(state.bumpIntensity, clamp((peakVel * 0.45 + roughAudio) * speedFactor, 0, 1), 14, dt);
    state.normalLoad = approach(state.normalLoad, clamp(sumFn / (mass * G), .32, 1.48), 16, dt);
  } else {
    state.aeroDownforce = 0;
    for (let i = 0; i < 4; i++) {
      wc[i] = h[i];
      state.prevContactHeight[i] = h[i];
      state.wheelGroundVel[i] = 0;
      state.wheelLoad[i] = i < 2 ? rates.front.staticLoad : rates.rear.staticLoad;
    }
    state.roll = state.groundRoll;
    state.pitch = state.groundPitch;
    state.rollRate = 0;
    state.pitchRate = 0;
    state.verticalSpeed = 0;
  }

  // On a sharp ramp a bumper can reach the new grade before either axle.
  // Test the extremities and centre of the suspended floor at its current
  // angles. The clearance margin also covers mesh/raster interpolation.
  let undertray = -Infinity;
  const bodyIncline = Math.tan(state.pitch), bodyBank = Math.tan(state.roll) / Math.cos(state.pitch);
  const f = state.length * .46, r = state.width * .44;
  for (let row = -1; row <= 1; row++) {
    for (let col = -1; col <= 1; col++) {
      const patch = row || col ? sampleWheelGround(state, road, ground, sin, cos, f * row, r * col) : state.y;
      undertray = Math.max(undertray, patch - .128 - support - f * row * bodyIncline - r * col * bodyBank);
    }
  }
  const lift = Math.max(axleLift, undertray - .095);
  support += lift;
  let unloaded = 0;
  for (let i = 0; i < 4; i++) {
    const corner = i === 0 || i === 3 ? twist : -twist;
    const travel = (corner - lift) / up;
    state.wheelTravel[i] = clamp(travel, -.145, .104);
    unloaded += smooth(.11, .23, -travel);
  }
  state.contactLoad = 1 - .10 * unloaded;

  if (dt === 0) {
    state.air = 0;
    settleWheels(state, support);
    state.bodyHeave = Math.max(0, undertray - lift);
    state.sprungY = support + state.bodyHeave;
    return;
  }
  const supportRate = clamp(incline * state.speed + bank * state.sideSpeed, -8, 5.5);
  const minimum = Math.max(-.080, undertray - lift);
  const relative = state.sprungY - support;
  const droop = Math.max(.14, minimum);
  const wasFlying = state.air > .02;
  // Beyond full droop the tyres leave the road and gravity alone brings the car
  // back. The whole car is then drawn above the ground, not only its body.
  state.air = Math.max(0, relative - droop);
  if (state.air > 0) state.contactLoad *= 1 - smooth(0, .05, state.air);
  settleWheels(state, support);
  state.bodyHeave = clamp(relative, minimum, droop);
  state.landingImpact *= Math.exp(-dt * 6);
  if ((state.prevNormalLoad < 0.80 && totalAccel > 7.0) || (relative < minimum - 0.002 && state.verticalSpeed < supportRate - 0.45)) {
    state.landingImpact = Math.max(state.landingImpact, clamp(Math.abs(totalAccel) / 22, 0.2, 1));
  }
  if (wasFlying && state.air <= .02)
    state.landingImpact = Math.max(state.landingImpact, clamp((supportRate - state.verticalSpeed) / 4, .25, 1));
  state.prevNormalLoad = state.normalLoad;
  if (relative < minimum) {
    state.sprungY = support + minimum;
    state.verticalSpeed = Math.max(supportRate, state.verticalSpeed);
  }
}

function settleWheels(state, support) {
  state.supportY = support + state.air;
  const lowest = Math.min(0, state.air * 2 - .34);
  for (let i = 0; i < 4; i++) state.wheelWorldOffset[i] = clamp(state.wheelContactY[i] - state.supportY, lowest, .34);
}

// Calibrated rack lock decreases with speed. Small key presses at motorway
// speed produce a correction, while full lock remains available in hairpins.
export function steeringLimit(speed) {
  return (6.8 + 27.5 / (1 + (Math.abs(speed) / 11.4) ** 1.90)) * Math.PI / 180;
}

function integrate(state, input, dt, car, route) {
  const throttle = clamp(input.throttle || 0, 0, 1), brake = clamp(input.brake || 0, 0, 1);
  const hand = clamp(Number(input.handbrake) || 0, 0, 1);
  const steerInput = clamp(input.steer || 0, -1, 1);
  const speed = state.speed, side = state.sideSpeed, absSpeed = Math.abs(speed);
  const road = route.sampleInto ? route.sampleInto(state.distance, _roadScratch) : route.sample(state.distance);
  const surfaceName = state.snow ? 'snow' : road.surface || state.defaultSurface;
  const surface = SURFACES[surfaceName] || SURFACES.asphalt;
  const yawToRoad = state.heading - road.heading;
  const axleAcross = Math.sin(yawToRoad), rightAcross = Math.cos(yawToRoad) * state.track * .5;
  const halfRoad = road.width * .5;
  const verge = (lateral) => smooth(-.18, .42, Math.abs(lateral) - halfRoad);
  const frontCenter = state.lateral + state.frontAxle * axleAcross;
  const rearCenter = state.lateral + (state.frontAxle - state.wheelbase) * axleAcross;
  const flLat = frontCenter - rightAcross, frLat = frontCenter + rightAcross;
  const rlLat = rearCenter - rightAcross, rrLat = rearCenter + rightAcross;
  state.wheelOff[0] = approach(state.wheelOff[0], verge(flLat), 12, dt);
  state.wheelOff[1] = approach(state.wheelOff[1], verge(frLat), 12, dt);
  state.wheelOff[2] = approach(state.wheelOff[2], verge(rlLat), 12, dt);
  state.wheelOff[3] = approach(state.wheelOff[3], verge(rrLat), 12, dt);
  state.frontOff = (state.wheelOff[0] + state.wheelOff[1]) * 0.5;
  state.rearOff = (state.wheelOff[2] + state.wheelOff[3]) * 0.5;
  const off = (state.frontOff + state.rearOff) * 0.5;
  state.wheelWet[0] = Math.max(state.stageWet, pavementMoisture(road, flLat)) * (1 - state.wheelOff[0]);
  state.wheelWet[1] = Math.max(state.stageWet, pavementMoisture(road, frLat)) * (1 - state.wheelOff[1]);
  state.wheelWet[2] = Math.max(state.stageWet, pavementMoisture(road, rlLat)) * (1 - state.wheelOff[2]);
  state.wheelWet[3] = Math.max(state.stageWet, pavementMoisture(road, rrLat)) * (1 - state.wheelOff[3]);
  state.wetness = (state.wheelWet[0] + state.wheelWet[1] + state.wheelWet[2] + state.wheelWet[3]) * 0.25;
  const dryGrip = surface.grip * state.stageGrip * (0.985 + 0.045 * state.tyreTemp);
  // Only the tyres on standing water suffer the additional high-speed loss.
  const hydro = clamp((absSpeed - 12) / 28, 0, 1) ** 2;
  const vergeGrip = (1 - .17 * state.stageWet) * (1 - .3 * state.snow);
  const frontVerge = .85 * vergeGrip, rearVerge = .89 * vergeGrip;
  const wetLoss = dryGrip * (surface.wetPenalty + hydro * .16);
  const setup = state.setup;
  const mass = car.mass || 1250;
  const frontArm = state.suspension.front.arm;
  const rearArm = -state.suspension.rear.arm;
  const weight = mass * G;
  const wl = state.wheelLoad;
  const dynFront = wl[0] + wl[1];
  const dynRear = wl[2] + wl[3];
  const totalWl = Math.max(0.25, dynFront + dynRear);
  const latTransfer = Math.abs((wl[0] + wl[2]) - (wl[1] + wl[3])) / totalWl;
  const loadEff = 1 - 0.06 * latTransfer * latTransfer;
  const leftOff = wl[0] * state.wheelOff[0] + wl[2] * state.wheelOff[2];
  const rightOff = wl[1] * state.wheelOff[1] + wl[3] * state.wheelOff[3];
  const wetLoad = wl[0] * state.wheelWet[0] + wl[1] * state.wheelWet[1]
    + wl[2] * state.wheelWet[2] + wl[3] * state.wheelWet[3];
  const stiffness = surface.stiffness * (1 - hydro * wetLoad / totalWl * .25)
    + (5.5 - surface.stiffness) * (leftOff + rightOff) / totalWl;
  // Tyre load sensitivity: heavier vertical load raises absolute grip sub-linearly.
  const frontLoadSens = 1 - 0.12 * clamp(dynFront - setup.frontWeight, -0.25, 0.45);
  const rearLoadSens = 1 - 0.12 * clamp(dynRear - (1 - setup.frontWeight), -0.25, 0.45);
  // Apply surface friction at each loaded contact before combining axle
  // forces. An unloaded tyre over the verge cannot dilute its partner's grip.
  const baseLoad = weight * loadEff * state.contactLoad;
  const frontLoad = baseLoad * frontLoadSens * (dynFront > 1.15 ? 1.15 / dynFront : 1);
  const rearLoad = baseLoad * rearLoadSens * (dynRear > 1.15 ? 1.15 / dynRear : 1) * (1 - .40 * hand);
  const flGrip = wl[0] * frontLoad * (dryGrip + (frontVerge - dryGrip) * state.wheelOff[0] - wetLoss * state.wheelWet[0]);
  const frGrip = wl[1] * frontLoad * (dryGrip + (frontVerge - dryGrip) * state.wheelOff[1] - wetLoss * state.wheelWet[1]);
  const rlGrip = wl[2] * rearLoad * (dryGrip + (rearVerge - dryGrip) * state.wheelOff[2] - wetLoss * state.wheelWet[2]);
  const rrGrip = wl[3] * rearLoad * (dryGrip + (rearVerge - dryGrip) * state.wheelOff[3] - wetLoss * state.wheelWet[3]);
  const frontGrip = flGrip + frGrip, rearGrip = rlGrip + rrGrip;

  const rack = steeringLimit(speed);
  const hurt = state.fragile ? state.damage : 0;
  // A bent arm pulls the car to one side.
  const pull = state.fragile ? state.bend * .022 * smooth(3, 15, absSpeed) : 0;
  const demand = rack * steerInput * (.89 + .11 * steerInput * steerInput) + pull;
  // Self-aligning pneumatic trail torque assists return-to-center and subtly loads turn-in at speed.
  const selfAlign = clamp(-state.steer * (0.45 + 0.45 * smooth(4, 24, absSpeed)) + (state.accelSide / G) * 0.18, -1, 1);
  state.steerTorque = selfAlign;
  const unwind = state.steer * (demand - state.steer) < 0;
  const steerResponse = unwind ? 10.5 + 2.2 * smooth(5, 25, absSpeed) : 9.5 - 3.5 * smooth(6, 30, absSpeed);
  state.steer = approach(state.steer, demand, steerResponse, dt);
  const sinSteer = Math.sin(state.steer), cosSteer = Math.cos(state.steer);
  const drive = transmission(state, throttle, brake, input.shift || 0, dt);
  const launchEase = state.gear === 1 && speed >= 0 && speed < 5 ? 0.86 + 0.14 * smooth(0, 5, speed) : 1;
  const peakTorque = (car.powerKW || 200) * 1000 / (setup.peak * Math.PI / 30);
  const driveForce = peakTorque * drive.torqueFactor * launchEase * (0.86 - 0.24 * hurt) / state.wheelRadius;
  const motionSign = clamp(speed / 0.32, -1, 1);
  state.brakePressure = approach(state.brakePressure, drive.brake ** 1.14, drive.brake > state.brakePressure ? 12 + 9 * drive.brake : 19, dt);
  const brakeForce = state.brakePressure * weight * 1.28 * motionSign;
  const frontSideV = (side + state.yawRate * frontArm) * cosSteer - speed * sinSteer;
  const frontLongV = speed * cosSteer + (side + state.yawRate * frontArm) * sinSteer;
  const rearSideV = side - state.yawRate * rearArm;
  // As tyres turn, ABS releases longitudinal demand before the axle runs out
  // of cornering force. Rear pressure is proportioned to the unloaded axle.
  const frontTurn = clamp(2.7 * Math.abs(frontSideV) / Math.max(3, absSpeed), 0, 1);
  const rearTurn = clamp(3.2 * Math.abs(rearSideV) / Math.max(3, absSpeed), 0, 1);
  const brakeBias = clamp(dynFront / totalWl + .045, .60, .80);
  // Equal pressure at each wheel until an individual ABS channel has to
  // release. The imbalance produces a moment toward the higher-grip side.
  const frontLimit = .985 - .24 * frontTurn;
  const rearLimit = .96 - .36 * rearTurn;
  const frontDemand = .5 * brakeForce * brakeBias;
  const rearDemand = .5 * brakeForce * (1 - brakeBias);
  const flBrake = clamp(frontDemand, -flGrip * frontLimit, flGrip * frontLimit);
  const frBrake = clamp(frontDemand, -frGrip * frontLimit, frGrip * frontLimit);
  const rlBrake = clamp(rearDemand, -rlGrip * rearLimit, rlGrip * rearLimit);
  const rrBrake = clamp(rearDemand, -rrGrip * rearLimit, rrGrip * rearLimit);
  const frontBrake = flBrake + frBrake, rearBrake = rlBrake + rrBrake;
  const brakeMoment = .5 * state.track * ((frBrake - flBrake) * cosSteer + rrBrake - rlBrake);
  const drift = Math.atan2(side, Math.max(3, absSpeed));
  const frontDriveEff = clamp(
    setup.frontDrive + 0.08 * clamp((Math.abs(drift) - 0.08) / 0.25, 0, 1) * (1 - hand) * smooth(0.35, 0.85, state.engineLoad),
    0.35,
    0.62,
  );
  const frontLong = clamp(driveForce * frontDriveEff - frontBrake, -frontGrip, frontGrip);
  const rearLong = clamp(driveForce * (1 - frontDriveEff) - rearBrake - hand * weight * .61 * motionSign, -rearGrip, rearGrip);
  // Express the remaining friction circle in newtons so zero normal load
  // gives zero tyre force, including on an axle that lifts over a crest.
  const fBudget = Math.max(.36 * frontGrip, Math.sqrt(Math.max(0, frontGrip ** 2 - frontLong ** 2)));
  const rBudget = Math.max((.32 - .24 * hand) * rearGrip, Math.sqrt(Math.max(0, rearGrip ** 2 - rearLong ** 2)));
  const peakSlip = surface.peakSlip ?? 0.20, slideFalloff = surface.slideFalloff ?? 0.08;
  const frontCorner = cornerForce(frontSideV, frontLongV, stiffness, fBudget, peakSlip, slideFalloff);
  const rearCorner = cornerForce(rearSideV, speed, stiffness + 1.35, rBudget, peakSlip, slideFalloff);
  const frontSide = frontCorner * cosSteer + frontLong * sinSteer;
  const frontForward = frontLong * cosSteer - frontCorner * sinSteer;

  // The verge pulls harder on loaded wheels. Once the wheels lift there
  // is neither rolling resistance nor a pull from a loose shoulder.
  const vergeDrag = (.055 * weight + 1.15 * speed * speed) * motionSign * Math.min(1, 1.15 / totalWl);
  const vergeMoment = .5 * state.track * (rightOff - leftOff) * vergeDrag;
  const rolling = surface.rolling * weight * Math.min(1.15, dynFront + dynRear);
  const engineDrag = drive.engineBrake > 0
    ? mass * Math.min(3.2, drive.engineBrake * 0.21) * smooth(1.2, 6.0, absSpeed)
    : (drive.torqueFactor === 0 && state.gear !== -1 ? mass * Math.min(0.65, absSpeed * 0.035) : 0);
  const aeroDragCoeff = 0.5 * 1.225 * setup.cdA;
  const resistance = motionSign * (rolling + Math.min(engineDrag, frontGrip + rearGrip))
    + (leftOff + rightOff) * vergeDrag + speed * absSpeed * aeroDragCoeff;
  const ax = (frontForward + rearLong - resistance) / mass - G * Math.sin(state.groundPitch);
  const ay = (frontSide + rearCorner) / mass - G * Math.sin(state.groundRoll);
  let yawAccel = (frontSide * frontArm - rearCorner * rearArm + brakeMoment + vergeMoment) / (mass * setup.inertia);
  // A gentle countersteer assist points the nose back into the velocity vector.
  // Releasing it with the handbrake lets the driver deliberately rotate the car.
  const grounded = Math.min(1, dynFront + dynRear);
  const assist = smooth(3, 15, speed) * (1 - hand) * grounded;
  const rateLimit = (frontGrip + rearGrip) / mass / Math.max(4, absSpeed);
  const yawDemand = clamp(speed * Math.tan(state.steer) / (setup.wheelbase + .0038 * speed * speed), -rateLimit, rateLimit);
  const excess = state.yawRate - clamp(state.yawRate, Math.min(0, yawDemand), Math.max(0, yawDemand));
  const trailTurn = setup.trailRotate * state.brakePressure * sinSteer * smooth(5, 22, absSpeed) * (1 - smooth(0.16, 0.42, Math.abs(drift))) * (1 - hand);
  const countersteerHelp = steerInput * drift < 0 ? 1 + 0.35 * smooth(0.05, 0.25, Math.abs(drift)) * Math.abs(steerInput) : 1;
  // Hard cornering needs a few degrees of body slip. While the driver steers
  // into the turn, only the slide beyond the tyres' peak angle is corrected,
  // otherwise the aid cancels the turn that was asked for.
  const wanted = steerInput * drift < 0 ? peakSlip * .8 * Math.abs(steerInput) : 0;
  const slide = Math.sign(drift) * Math.max(0, Math.min(.85, Math.abs(drift)) - wanted);
  yawAccel += assist * (slide * 7.8 * countersteerHelp - excess * (3.1 + 1.8 * state.brakePressure)) + grounded * trailTurn;
  yawAccel -= state.yawRate * (.82 + .46 * off);
  state.speed += (ax + state.yawRate * side) * dt;
  state.sideSpeed += (ay - state.yawRate * speed) * dt;
  state.yawRate = clamp(state.yawRate + yawAccel * dt, -2.5, 2.5);
  if (absSpeed < 0.25 && Math.abs(state.sideSpeed) < 0.22 && (hand || drive.brake > 0.22 || throttle + brake < 0.05)) {
    state.speed = 0;
    state.sideSpeed = 0;
    state.yawRate *= Math.exp(-10 * dt);
  }

  state.heading += state.yawRate * dt;
  const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  state.x += (state.speed * sin + state.sideSpeed * cos) * dt;
  state.z += (-state.speed * cos + state.sideSpeed * sin) * dt;
  state.impact = Math.max(0, state.impact - dt * 3.5);
  resolveContacts(state, route, dt, mass);
  crossField(state, route, dt);

  const near = route.projectInto ? route.projectInto(state.x, state.z, state.distance, _nearScratch) : route.project(state.x, state.z, state.distance);
  state.distance = near.distance;
  state.lateral = near.lateral;
  const nextRoad = Number.isFinite(near.x) && Number.isFinite(near.y) && Number.isFinite(near.z) &&
    Number.isFinite(near.width) && Number.isFinite(near.heading) && Number.isFinite(near.grade)
    ? near : (route.sampleInto ? route.sampleInto(near.distance, _roadScratch) : route.sample(near.distance));
  // Recover beyond the stage corridor, including its open ends.
  if (Math.abs(near.lateral) > 35 || (nextRoad.x - state.x) ** 2 + (nextRoad.z - state.z) ** 2 > 45 ** 2) {
    state.recoveries++;
    resetVehicle(state, route, near.distance, mass);
    return;
  }
  state.surface = surfaceName;
  state.offRoad = off;
  state.braking = Math.max(drive.brake, hand);
  state.accelLong = approach(state.accelLong, ax, 7, dt);
  state.accelSide = approach(state.accelSide, ay, 8, dt);
  const brakeWork = state.brakePressure * absSpeed * 0.014;
  const brakeCool = (0.14 + absSpeed * 0.018) * state.brakeHeat;
  state.brakeHeat = clamp(state.brakeHeat + (brakeWork - brakeCool) * dt, 0, 1);
  const tyreWork = (state.slip * 0.0045 + state.brakePressure * 0.0032) * absSpeed;
  const tyreCool = 0.035 * Math.max(0, (state.tyreTemp ?? 0.25) - 0.18);
  state.tyreTemp = clamp((state.tyreTemp ?? 0.25) + (tyreWork - tyreCool) * dt, 0.15, 1);
  followTerrain(state, route, nextRoad, dt, mass);
  const rearHandLock = hand > 0.35 && absSpeed > 1.2 ? 1 : 0;
  // Keep the 12 Hz pressure pulses independent of speed and travel direction.
  state.absPhase = state.brakePressure > .35 && absSpeed > 3 ? state.absPhase + 12 * 2 * Math.PI * dt : 0;
  const absPulse = state.absPhase ? (.5 + .5 * Math.sin(state.absPhase)) * .55 : 0;
  // Only a pressure-limited wheel approaches lock. Keep the visual slip on
  // that same contact patch for tyre marks, dust and spray.
  const frontPulse = absPulse / Math.max(1, Math.abs(frontDemand));
  const rearPulse = absPulse / Math.max(1, Math.abs(rearDemand));
  state.wheelLock[0] = frontPulse * Math.abs(frontDemand - flBrake);
  state.wheelLock[1] = frontPulse * Math.abs(frontDemand - frBrake);
  state.wheelLock[2] = Math.max(rearHandLock, rearPulse * Math.abs(rearDemand - rlBrake));
  state.wheelLock[3] = Math.max(rearHandLock, rearPulse * Math.abs(rearDemand - rrBrake));

  // Independent 4-wheel angular integration with LSD cross-axle locking, traction spin, and brake lock.
  const halfTrack = state.track * 0.5;
  const wheelR = state.wheelRadius;
  const wo = state.wheelOmega, ws = state.wheelSpinAngle;
  const lsd = setup.lsdLock ?? 0.46;
  const frontMean = (wo[0] + wo[1]) * 0.5, rearMean = (wo[2] + wo[3]) * 0.5;
  const drivePos = drive.torqueFactor > 0 ? state.engineLoad : 0;
  for (let i = 0; i < 4; i++) {
    const isFront = i < 2;
    const across = (i & 1) ? halfTrack : -halfTrack;
    const cornerLin = isFront
      ? (state.speed - state.yawRate * across) * cosSteer + (state.sideSpeed + state.yawRate * frontArm) * sinSteer
      : state.speed - state.yawRate * across;
    const freeOmega = cornerLin / wheelR;
    const axleSplit = isFront ? frontDriveEff : (1 - frontDriveEff);
    const localSlip = clamp(state.wheelOff[i] * 0.8 + state.wheelWet[i] * 0.5, 0, 1);
    const unload = 1 - clamp(wl[i] * 2.1, 0, 0.75);
    const powerSpin = drivePos * axleSplit * (0.24 + 0.48 * localSlip + 0.30 * unload);
    let targetOmega = freeOmega * (1 + (drive.torqueFactor > 0 ? powerSpin : 0)) * (1 - state.wheelLock[i] * (isFront ? 0.68 : 1.0));
    const meanOmega = isFront ? frontMean : rearMean;
    targetOmega += (meanOmega - wo[i]) * lsd * (isFront ? 0.35 : 0.45);
    if (isFront ? false : rearHandLock) targetOmega = 0;
    const coupling = state.wheelLock[i] > 0.5 ? 28 : (drivePos > 0.1 ? 18 : 24);
    wo[i] = clamp(approach(wo[i], targetOmega, coupling, dt), -40 / wheelR, 88 / wheelR);
    ws[i] += wo[i] * dt;
  }
  state.wheelSpin += (state.speed / wheelR) * dt;
  state.frontWheelSpin = (ws[0] + ws[1]) * 0.5;
  state.rearWheelSpin = (ws[2] + ws[3]) * 0.5;
  state.driftAngle = Math.atan2(side, Math.max(2.5, absSpeed));
  state.lateralG = state.accelSide / G;
  state.longitudinalG = state.accelLong / G;
  const slipAngle = Math.abs(drift);
  const scrub = Math.abs(frontSideV) / Math.max(3, absSpeed);
  state.slip = approach(state.slip, clamp(slipAngle * 1.7 + scrub * 0.70 + hand * 0.6, 0, 1) * Math.min(1, absSpeed / 5), 8, dt);
  const speedRamp = Math.min(1, absSpeed / 4);
  const absDrift = Math.abs(state.driftAngle);
  for (let i = 0; i < 4; i++) {
    const cornerFree = (state.speed - state.yawRate * ((i & 1) ? halfTrack : -halfTrack)) / wheelR;
    const longSlip = Math.min(0.45, Math.abs(wo[i] - cornerFree) / Math.max(12, Math.abs(cornerFree)));
    const rawSlip = i < 2
      ? scrub * 0.85 + absDrift * 0.5 + state.wheelLock[i] * 0.7 + state.wheelOff[i] * 0.25 * state.engineLoad + longSlip
      : absDrift * 1.7 + hand * 0.85 + state.wheelLock[i] * 0.6 + state.engineLoad * (1 - setup.frontDrive) * (0.25 + 0.5 * state.wheelOff[i]) * smooth(0.4, 0.9, state.slip) + longSlip;
    state.wheelSlip[i] = approach(state.wheelSlip[i], clamp(rawSlip * speedRamp, 0, 1), 10, dt);
  }
}

// The display rarely refreshes exactly on a physics step. Blend the last
// two steps for rendering. When taking the pre-step snapshot (from === to),
// just copy the scalars and retain separate arrays for the four corners.
export function blendVehicle(out, from, to, t) {
  for (const key in to) {
    const b = to[key];
    if (Array.isArray(b)) {
      const a = from[key], mixed = (out[key] ??= []);
      for (let i = 0; i < b.length; i++) mixed[i] = from === to ? b[i] : a[i] + (b[i] - a[i]) * t;
    } else if (from === to || typeof b !== 'number') out[key] = b;
    else out[key] = from[key] + (b - from[key]) * t;
  }
  return out;
}

// Substeps keep tyre slip stable across the common 60/90/120 Hz game clocks.
export function stepVehicle(state, input, dt, car, stage, route) {
  if (!(dt > 0) || !Number.isFinite(dt)) return state;
  const elapsed = Math.min(dt, 0.125);
  const count = Math.ceil(elapsed / FIXED);
  for (let i = 0; i < count; i++) integrate(state, input, elapsed / count, car, route);
  return state;
}
