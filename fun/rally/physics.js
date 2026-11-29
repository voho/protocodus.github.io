// Distances are metres, angles are radians, and positive steering turns right.
// Body-frame velocities are longitudinal (speed) and lateral (sideSpeed).
import { pavementMoisture } from './road-surface.js';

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
const approach = (v, target, frequency, dt) => v + (target - v) * -Math.expm1(-frequency * dt);

const SETUPS = {
  subaru: {
    wheelbase: 2.52, frontWeight: 0.57, frontDrive: 0.42, cg: 0.48, inertia: 1.32,
    gears: [3.083, 2.062, 1.545, 1.151, 0.825], final: 4.44, redline: 7650, peak: 6100,
    turboLag: 3.3, antiLag: 0.32, trailRotate: 0.22, heaveFreq: 1.55, arbFront: 0.56, arbRear: 0.44,
  },
  lancia: {
    wheelbase: 2.48, frontWeight: 0.60, frontDrive: 0.48, cg: 0.53, inertia: 1.24,
    gears: [3.50, 2.18, 1.52, 1.16, 0.93], final: 3.85, redline: 6600, peak: 5750,
    turboLag: 3.1, antiLag: 0.38, trailRotate: 0.19, heaveFreq: 1.62, arbFront: 0.54, arbRear: 0.46,
  },
  audi: {
    wheelbase: 2.20, frontWeight: 0.61, frontDrive: 0.50, cg: 0.50, inertia: 1.38,
    gears: [3.60, 2.13, 1.46, 1.07, 0.78], final: 4.11, redline: 7250, peak: 6650,
    turboLag: 1.85, antiLag: 0.52, trailRotate: 0.26, heaveFreq: 1.68, arbFront: 0.58, arbRear: 0.48,
  },
};

function surfaceRoughnessSignal(x, z) {
  const a = Math.sin(x * 1.73 + z * 1.19) * Math.cos(x * 0.89 - z * 1.61);
  const b = Math.sin(x * 4.31 - z * 3.87) * 0.45;
  const c = Math.cos(x * 9.17 + z * 8.53) * 0.22;
  return a + b + c;
}

const SURFACES = {
  asphalt: { grip: 1.18, stiffness: 9.2, rolling: 0.013, roughness: 0.007 },
  gravel: { grip: 0.86, stiffness: 6.4, rolling: 0.027, roughness: 0.030 },
  'broken tarmac': { grip: 1.03, stiffness: 7.9, rolling: 0.019, roughness: 0.021 }
};

export function createVehicle(car, stage, route) {
  const setup = SETUPS[car.id] || SETUPS.subaru;
  const fw = setup.frontWeight * 0.5;
  const rw = (1 - setup.frontWeight) * 0.5;
  const state = {
    carId: car.id, wheelRadius: car.wheelRadius || 0.315,
    setup,
    defaultSurface: stage.surface?.toLowerCase() || 'asphalt',
    track: car.track || 1.5, frontAxle: -(car.frontZ ?? -((car.wheelbase || 2.52) * .5)),
    wheelbase: car.wheelbase || setup.wheelbase || 2.52,
    length: car.length || 4.2, width: car.width || 1.77,
    wheelTravel: [0, 0, 0, 0], contactHeight: [0, 0, 0, 0],
    prevContactHeight: [0, 0, 0, 0], wheelGroundVel: [0, 0, 0, 0],
    wheelLoad: [fw, fw, rw, rw],
    wheelOff: [0, 0, 0, 0], wheelWet: [0, 0, 0, 0],
    wheelSlip: [0, 0, 0, 0], wheelLock: [0, 0, 0, 0],
    recoveries: 0
  };
  return resetVehicle(state, route, 0, car.mass || 1250);
}

export function resetVehicle(state, route, distance = 0, mass = 1250) {
  const position = clamp(distance, 0, route.length);
  const road = route.sample(position);
  const fw = (state.setup?.frontWeight ?? 0.57) * 0.5;
  const rw = 0.5 - fw;
  state.wheelOff?.fill(0);
  state.wheelWet?.fill(0);
  state.wheelSlip?.fill(0);
  state.wheelLock?.fill(0);
  state.wheelGroundVel?.fill(0);
  if (state.wheelLoad) {
    state.wheelLoad[0] = state.wheelLoad[1] = fw;
    state.wheelLoad[2] = state.wheelLoad[3] = rw;
  }
  Object.assign(state, {
    x: road.x, y: road.y, z: road.z, heading: road.heading,
    speed: 0, sideSpeed: 0, yawRate: 0, distance: position, lateral: 0, steer: 0,
    rpm: IDLE, gear: 1, reverseHold: 0, shiftTimer: 0, shiftLock: 0,
    roll: 0, pitch: Math.atan(road.grade || 0), groundPitch: Math.atan(road.grade || 0),
    groundRoll: 0, wheelSpin: 0, frontWheelSpin: 0, rearWheelSpin: 0,
    supportY: road.y, sprungY: road.y, bodyHeave: 0,
    verticalSpeed: 0, rollRate: 0, pitchRate: 0, frontOff: 0, rearOff: 0, brakePressure: 0,
    normalLoad: 1, contactLoad: 1, prevNormalLoad: 1,
    slip: 0, wetness: 0, offRoad: 0, accelLong: 0, accelSide: 0, impact: 0,
    engineLoad: 0, boost: 0, braking: 0, brakeHeat: 0, tyreTemp: 0.25, backfire: 0, turboBlowoff: 0,
    bumpIntensity: 0, landingImpact: 0, driftAngle: 0, lateralG: 0, longitudinalG: 0,
    prevLoad: 0, prevBoost: 0, prevGear: 1,
    surface: road.surface || state.defaultSurface
  });
  followTerrain(state, route, road, 0, mass);
  return state;
}

function transmission(state, throttle, brake, dt) {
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

  if (!reverse && state.shiftLock === 0) {
    const shiftAt = setup.redline * (0.63 + 0.30 * powerPedal);
    const lowerRPM = wheelRPM * setup.gears[Math.max(0, state.gear - 2)] * setup.final;
    if (coupledRPM > shiftAt && state.gear < setup.gears.length) {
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

  const torqueFactor = spool * highRPM * (0.65 + 0.35 * state.boost) / 0.858;
  // Engine and gearbox rotational inertia is felt most strongly in first gear.
  const inertiaFactor = 1 / (1.04 + 0.018 * ratio * ratio);
  _driveOut.torqueFactor = torqueFactor * inertiaFactor * state.engineLoad * ratio * setup.final * (reverse ? -1 : 1);
  _driveOut.brake = reverse ? throttle : brake;
  return _driveOut;
}

function cornerForce(sideVelocity, forwardSpeed, stiffness, forceLimit) {
  const slipAngle = Math.atan2(sideVelocity, Math.max(2.8, Math.abs(forwardSpeed)));
  // The loose-surface tyre still develops sliding force beyond peak slip.
  const falloff = 1 - 0.07 * clamp((Math.abs(slipAngle) - 0.23) / 0.52, 0, 1);
  return -forceLimit * Math.tanh(stiffness * slipAngle) * falloff;
}

// The broad phase keeps contact cost independent of total stage length.
const obstacleCache = new WeakMap();
const CELL = 20;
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
        const key = ix + ',' + iz;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(obstacle);
      }
    }
  }
  obstacleCache.set(route, { source: obstacles, count: obstacles.length, grid });
  return grid;
}

function resolveContacts(state, route) {
  const grid = contactGrid(route);
  const nearby = grid?.get(Math.floor(state.x / CELL) + ',' + Math.floor(state.z / CELL));
  if (!nearby) return;
  const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  for (const o of nearby) {
    // Minkowski sum of a rounded, model-sized body and the roadside post.
    const long = (o.x - state.x) * sin - (o.z - state.z) * cos;
    const side = (o.x - state.x) * cos + (o.z - state.z) * sin;
    const corner = .24, halfLong = state.length * .5 - corner, halfSide = state.width * .5 - corner;
    const lever = clamp(long, -halfLong, halfLong);
    const across = clamp(side, -halfSide, halfSide);
    const dl = lever - long, ds = across - side;
    const separation = Math.hypot(dl, ds);
    let depth = o.radius + corner - separation;
    if (depth <= 0) continue;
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
    state.x += (normalLong * sin + normalSide * cos) * depth;
    state.z += (-normalLong * cos + normalSide * sin) * depth;
    const arm = lever * normalSide - across * normalLong;
    const incoming = state.speed * normalLong + state.sideSpeed * normalSide + state.yawRate * arm;
    if (incoming >= 0) continue;
    const impulse = -1.03 * incoming / (1 + arm * arm / state.setup.inertia);
    state.speed += impulse * normalLong;
    state.sideSpeed += impulse * normalSide;
    state.yawRate = clamp(state.yawRate + impulse * arm * 0.62 / state.setup.inertia, -1.55, 1.55);
    state.impact = Math.max(state.impact, Math.min(1, -incoming / 13));
  }
}

const _armLong = [0, 0, 0, 0];
const _armSide = [0, 0, 0, 0];
const _wStatic = [0, 0, 0, 0];
const _comp = [0, 0, 0, 0];
const _compVel = [0, 0, 0, 0];

// Rigid-chassis 4-corner spring-damper platform fitted above the four tyre
// contact patches. Body heave, pitch, roll, and dynamic corner loads integrate
// from real wheel deflections, anti-roll bars, bump stops, and CG inertia.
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
  const fw = (setup.frontWeight ?? 0.57) * 0.5;
  const rw = 0.5 - fw;
  _wStatic[0] = _wStatic[1] = fw;
  _wStatic[2] = _wStatic[3] = rw;

  let totalAccel = 0;
  if (dt > 0) {
    const absSpeed = Math.abs(state.speed);
    const frontArm = state.wheelbase * (1 - setup.frontWeight);
    const rearArm = state.wheelbase * setup.frontWeight;
    const cgAlong = front - frontArm;
    _armLong[0] = _armLong[1] = frontArm;
    _armLong[2] = _armLong[3] = -rearArm;
    _armSide[0] = _armSide[2] = -halfTrack;
    _armSide[1] = _armSide[3] = halfTrack;

    const omega = 2 * Math.PI * (setup.heaveFreq || 1.6);
    const kTotal = mass * omega * omega;
    const kArbF = kTotal * (setup.arbFront || 0.55) * 0.5;
    const kArbR = kTotal * (setup.arbRear || 0.45) * 0.5;
    const iPitch = mass * (state.wheelbase * 0.43) ** 2;
    const iRoll = mass * (state.track * 0.42) ** 2;

    const tanPitch = Math.tan(state.pitch);
    const tanRoll = Math.tan(state.roll) / Math.max(0.4, Math.cos(state.pitch));
    const speedFactor = smooth(2, 18, absSpeed);
    const surfRough = (SURFACES[state.surface || state.defaultSurface]?.roughness ?? 0.025) + 0.03 * state.offRoad;
    let peakVel = 0;
    let sumFn = 0, tauPitch = 0, tauRoll = 0;

    for (let i = 0; i < 4; i++) {
      const fOff = i < 2 ? front : rear;
      const rOff = i & 1 ? halfTrack : -halfTrack;
      const rawVel = clamp((h[i] - state.prevContactHeight[i]) / dt, -7, 7);
      state.wheelGroundVel[i] = approach(state.wheelGroundVel[i], rawVel, 28, dt);
      state.prevContactHeight[i] = h[i];

      const cornerHeight = state.sprungY + tanPitch * fOff + tanRoll * rOff;
      const cornerVel = state.verticalSpeed + state.pitchRate * (fOff - cgAlong) + state.rollRate * rOff;
      const comp = h[i] - cornerHeight;
      const compVel = state.wheelGroundVel[i] - cornerVel;
      _comp[i] = comp;
      _compVel[i] = compVel;
      peakVel = Math.max(peakVel, Math.abs(compVel));
    }

    for (let i = 0; i < 4; i++) {
      const w = _wStatic[i];
      const k = kTotal * w;
      const cCrit = 2 * mass * w * omega;
      const comp = _comp[i];
      const compVel = _compVel[i];
      const zeta = compVel > 0 ? 0.54 : 0.94;
      const over = Math.max(0, comp - 0.072);
      const stopForce = over > 0 ? k * 3.8 * over * (1 + over * 18) + (compVel > 0 ? cCrit * 0.65 * compVel * Math.min(1, over * 20) : 0) : 0;
      const arbForce = i < 2
        ? kArbF * (comp - _comp[1 - i])
        : kArbR * (comp - _comp[5 - i]);
      const fn = comp <= -0.145
        ? 0
        : Math.max(0, mass * G * w + k * comp + cCrit * zeta * compVel + stopForce + arbForce);
      state.wheelLoad[i] = fn / (mass * G);
      sumFn += fn;
      tauPitch += fn * _armLong[i];
      tauRoll += fn * _armSide[i];
    }

    // Include real inertial weight-transfer couples from horizontal acceleration.
    tauPitch += mass * state.accelLong * setup.cg;
    tauRoll += mass * state.accelSide * setup.cg;

    totalAccel = (sumFn - mass * G) / mass;
    state.verticalSpeed += totalAccel * dt;
    state.sprungY += state.verticalSpeed * dt;
    state.pitchRate += (tauPitch / iPitch) * dt;
    state.rollRate += (tauRoll / iRoll) * dt;
    const nextPitch = state.pitch + state.pitchRate * dt;
    const nextRoll = state.roll + state.rollRate * dt;
    state.pitch = clamp(nextPitch, state.groundPitch - .095, state.groundPitch + .095);
    state.roll = clamp(nextRoll, state.groundRoll - .12, state.groundRoll + .12);
    if (state.pitch !== nextPitch) state.pitchRate *= 0.2;
    if (state.roll !== nextRoll) state.rollRate *= 0.2;

    const roughAudio = Math.abs(surfaceRoughnessSignal(state.x, state.z)) * surfRough * 12;
    state.bumpIntensity = approach(state.bumpIntensity, clamp((peakVel * 0.45 + roughAudio) * speedFactor, 0, 1), 14, dt);
    state.normalLoad = approach(state.normalLoad, clamp(sumFn / (mass * G), .32, 1.38), 16, dt);
  } else {
    for (let i = 0; i < 4; i++) {
      state.prevContactHeight[i] = h[i];
      state.wheelGroundVel[i] = 0;
      state.wheelLoad[i] = _wStatic[i];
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
  state.supportY = support;
  let unloaded = 0;
  for (let i = 0; i < 4; i++) {
    const corner = i === 0 || i === 3 ? twist : -twist;
    const travel = (corner - lift) / up;
    state.wheelTravel[i] = clamp(travel, -.145, .104);
    unloaded += smooth(.11, .23, -travel);
  }
  state.contactLoad = 1 - .10 * unloaded;

  if (dt === 0) {
    state.bodyHeave = Math.max(0, undertray - lift);
    state.sprungY = support + state.bodyHeave;
    return;
  }
  const supportRate = clamp(incline * state.speed + bank * state.sideSpeed, -8, 8);
  const minimum = Math.max(-.080, undertray - lift);
  const relative = state.sprungY - support;
  state.bodyHeave = clamp(relative, minimum, Math.max(.14, minimum));
  state.landingImpact *= Math.exp(-dt * 6);
  if ((state.prevNormalLoad < 0.80 && totalAccel > 7.0) || (relative < minimum - 0.002 && state.verticalSpeed < supportRate - 0.45)) {
    state.landingImpact = Math.max(state.landingImpact, clamp(Math.abs(totalAccel) / 22, 0.2, 1));
  }
  state.prevNormalLoad = state.normalLoad;
  if (state.bodyHeave !== relative) {
    state.sprungY = support + state.bodyHeave;
    state.verticalSpeed = relative < minimum ? Math.max(supportRate, state.verticalSpeed) : Math.min(supportRate, state.verticalSpeed);
  }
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
  const surfaceName = road.surface || state.defaultSurface;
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
  state.wheelWet[0] = pavementMoisture(road, flLat) * (1 - state.wheelOff[0]);
  state.wheelWet[1] = pavementMoisture(road, frLat) * (1 - state.wheelOff[1]);
  state.wheelWet[2] = pavementMoisture(road, rlLat) * (1 - state.wheelOff[2]);
  state.wheelWet[3] = pavementMoisture(road, rrLat) * (1 - state.wheelOff[3]);
  state.wetness = (state.wheelWet[0] + state.wheelWet[1] + state.wheelWet[2] + state.wheelWet[3]) * 0.25;
  const offDelta = ((state.wheelOff[1] + state.wheelOff[3]) - (state.wheelOff[0] + state.wheelOff[2])) * 0.5;
  const wetDelta = ((state.wheelWet[1] + state.wheelWet[3]) - (state.wheelWet[0] + state.wheelWet[2])) * 0.5;
  const tyreGripMul = 0.985 + 0.045 * (state.tyreTemp ?? 0.25);
  const tarmacGrip = surface.grip * tyreGripMul * (1 - state.wetness * 0.085);
  const grip = tarmacGrip + (.74 - tarmacGrip) * off;
  const stiffness = surface.stiffness + (5.8 - surface.stiffness) * off;
  const setup = state.setup;
  const mass = car.mass || 1250;
  const frontArm = setup.wheelbase * (1 - setup.frontWeight);
  const rearArm = setup.wheelbase * setup.frontWeight;
  const weight = mass * G;
  const wl = state.wheelLoad;
  const dynFront = wl[0] + wl[1];
  const dynRear = wl[2] + wl[3];
  const totalWl = Math.max(0.25, dynFront + dynRear);
  const latTransfer = Math.abs((wl[0] + wl[2]) - (wl[1] + wl[3])) / totalWl;
  const loadEff = 1 - 0.06 * latTransfer * latTransfer;
  const frontLoad = clamp(dynFront, 0.16, 1.05) * weight * loadEff;
  const rearLoad = clamp(dynRear, 0.14, 1.05) * weight * loadEff;

  const rack = steeringLimit(speed);
  const demand = rack * steerInput * (.89 + .11 * steerInput * steerInput);
  const unwind = state.steer * (demand - state.steer) < 0;
  const steerResponse = unwind ? 10.5 : 7.2 - 3.0 * smooth(6, 30, absSpeed);
  state.steer = approach(state.steer, demand, steerResponse, dt);
  const sinSteer = Math.sin(state.steer), cosSteer = Math.cos(state.steer);
  const drive = transmission(state, throttle, brake, dt);
  const launchEase = state.gear === 1 && speed >= 0 && speed < 5 ? 0.86 + 0.14 * smooth(0, 5, speed) : 1;
  const peakTorque = (car.powerKW || 200) * 1000 / (setup.peak * Math.PI / 30);
  const driveForce = peakTorque * drive.torqueFactor * launchEase * 0.86 / state.wheelRadius;
  const motionSign = clamp(speed / 0.32, -1, 1);
  state.brakePressure = approach(state.brakePressure, drive.brake ** 1.14, drive.brake > state.brakePressure ? 12 + 9 * drive.brake : 19, dt);
  const brakeForce = state.brakePressure * weight * 1.28 * motionSign;
  const frontGrip = (surface.grip * tyreGripMul + (.74 - surface.grip) * state.frontOff) * frontLoad * state.contactLoad;
  const rearGrip = (surface.grip * tyreGripMul + (.75 - surface.grip) * state.rearOff) * rearLoad * state.contactLoad * (1 - .40 * hand);
  const frontSideV = (side + state.yawRate * frontArm) * cosSteer - speed * sinSteer;
  const frontLongV = speed * cosSteer + (side + state.yawRate * frontArm) * sinSteer;
  const rearSideV = side - state.yawRate * rearArm;
  // As tyres turn, ABS releases longitudinal demand before the axle runs out
  // of cornering force. Rear pressure is proportioned to the unloaded axle.
  const frontTurn = clamp(2.7 * Math.abs(frontSideV) / Math.max(3, absSpeed), 0, 1);
  const rearTurn = clamp(3.2 * Math.abs(rearSideV) / Math.max(3, absSpeed), 0, 1);
  const brakeBias = clamp(dynFront / totalWl + .045, .60, .80);
  const frontLimit = frontGrip * (.985 - .24 * frontTurn);
  const rearLimit = rearGrip * (.96 - .36 * rearTurn);
  const frontBrake = clamp(brakeForce * brakeBias, -frontLimit, frontLimit);
  const rearBrake = clamp(brakeForce * (1 - brakeBias), -rearLimit, rearLimit);
  const drift = Math.atan2(side, Math.max(3, absSpeed));
  const frontDriveEff = clamp(
    setup.frontDrive + 0.08 * clamp((Math.abs(drift) - 0.08) / 0.25, 0, 1) * (1 - hand) * smooth(0.35, 0.85, state.engineLoad),
    0.35,
    0.62,
  );
  const frontLong = clamp(driveForce * frontDriveEff - frontBrake, -frontGrip, frontGrip);
  const rearLong = clamp(driveForce * (1 - frontDriveEff) - rearBrake - hand * weight * .61 * motionSign, -rearGrip, rearGrip);
  const fBudget = Math.max(.36, Math.sqrt(Math.max(0, 1 - (frontLong / frontGrip) ** 2)));
  const rBudget = Math.max(.32 - .24 * hand, Math.sqrt(Math.max(0, 1 - (rearLong / rearGrip) ** 2)));
  const frontCorner = cornerForce(frontSideV, frontLongV, stiffness, frontGrip * fBudget);
  const rearCorner = cornerForce(rearSideV, speed, stiffness + 1.35, rearGrip * rBudget);
  const frontSide = frontCorner * cosSteer + frontLong * sinSteer;
  const frontForward = frontLong * cosSteer - frontCorner * sinSteer;

  const rolling = (surface.rolling + 0.052 * off) * weight;
  const engineDrag = drive.torqueFactor === 0 && state.gear !== -1 ? mass * Math.min(0.80, absSpeed * 0.042) : 0;
  const resistance = motionSign * (rolling + engineDrag) + speed * absSpeed * (0.46 + 1.15 * off);
  const ax = (frontForward + rearLong - resistance) / mass - G * Math.sin(state.groundPitch);
  const ay = (frontSide + rearCorner) / mass - G * Math.sin(state.groundRoll);
  let yawAccel = (frontSide * frontArm - rearCorner * rearArm) / (mass * setup.inertia);
  // A gentle countersteer assist points the nose back into the velocity vector.
  // Releasing it with the handbrake lets the driver deliberately rotate the car.
  const assist = smooth(3, 15, speed) * (1 - hand);
  const rateLimit = grip * G / Math.max(4, absSpeed);
  const yawDemand = clamp(speed * Math.tan(state.steer) / (setup.wheelbase + .0038 * speed * speed), -rateLimit, rateLimit);
  const excess = state.yawRate - clamp(state.yawRate, Math.min(0, yawDemand), Math.max(0, yawDemand));
  const vergeDragYaw = offDelta * (0.018 * absSpeed) * motionSign;
  const splitBrakeYaw = -(offDelta * 0.10 + wetDelta * 0.04) * state.brakePressure * smooth(3, 18, absSpeed) * motionSign;
  const trailTurn = setup.trailRotate * state.brakePressure * Math.sin(state.steer) * smooth(5, 22, absSpeed) * (1 - smooth(0.16, 0.42, Math.abs(drift))) * (1 - hand);
  const countersteerHelp = steerInput * drift < 0 ? 1 + 0.35 * smooth(0.05, 0.25, Math.abs(drift)) * Math.abs(steerInput) : 1;
  yawAccel += assist * (clamp(drift, -.85, .85) * 7.8 * countersteerHelp - excess * (3.1 + 1.8 * state.brakePressure)) + vergeDragYaw + splitBrakeYaw + trailTurn;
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
  resolveContacts(state, route);

  const near = route.projectInto ? route.projectInto(state.x, state.z, state.distance, _nearScratch) : route.project(state.x, state.z, state.distance);
  state.distance = near.distance;
  state.lateral = near.lateral;
  const nextRoad = [near.x, near.y, near.z, near.width, near.heading, near.grade].every(Number.isFinite)
    ? near : (route.sampleInto ? route.sampleInto(near.distance, _roadScratch) : route.sample(near.distance));
  // Recover beyond the stage corridor, including its open ends.
  if (Math.abs(near.lateral) > 35 || Math.hypot(nextRoad.x - state.x, nextRoad.z - state.z) > 45) {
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
  const absPulse = state.brakePressure > 0.72 && absSpeed > 3
    ? (0.45 + 0.55 * Math.sin(state.distance * 14)) * clamp(off + state.wetness * 0.6, 0, 1) * 0.55
    : 0;
  state.wheelLock[0] = state.wheelLock[1] = absPulse;
  state.wheelLock[2] = state.wheelLock[3] = Math.max(rearHandLock, absPulse * 0.8);
  const spinRate = state.speed / state.wheelRadius;
  const driveSpin = 1 + 0.22 * state.engineLoad * clamp(off + state.wetness * 0.4, 0, 1);
  state.wheelSpin += spinRate * dt;
  state.frontWheelSpin += spinRate * (1 - state.wheelLock[0] * 0.7) * (drive.torqueFactor > 0 ? driveSpin : 1) * dt;
  state.rearWheelSpin += spinRate * (1 - state.wheelLock[2]) * (drive.torqueFactor > 0 ? driveSpin : 1) * dt;
  state.driftAngle = Math.atan2(side, Math.max(2.5, absSpeed));
  state.lateralG = state.accelSide / G;
  state.longitudinalG = state.accelLong / G;
  const slipAngle = Math.atan2(Math.abs(side), Math.max(3, absSpeed));
  const scrub = Math.abs(frontSideV) / Math.max(3, absSpeed);
  state.slip = approach(state.slip, clamp(slipAngle * 1.7 + scrub * 0.70 + hand * 0.6, 0, 1) * Math.min(1, absSpeed / 5), 8, dt);
  const speedRamp = Math.min(1, absSpeed / 4);
  const absDrift = Math.abs(state.driftAngle);
  for (let i = 0; i < 4; i++) {
    const rawSlip = i < 2
      ? scrub * 0.85 + absDrift * 0.5 + state.wheelLock[i] * 0.7 + state.wheelOff[i] * 0.25 * state.engineLoad
      : absDrift * 1.7 + hand * 0.85 + state.wheelLock[i] * 0.6 + state.engineLoad * (1 - setup.frontDrive) * (0.25 + 0.5 * state.wheelOff[i]) * smooth(0.4, 0.9, state.slip);
    state.wheelSlip[i] = approach(state.wheelSlip[i], clamp(rawSlip * speedRamp, 0, 1), 10, dt);
  }
}

// Substeps keep tyre slip stable across the common 60/90/120 Hz game clocks.
export function stepVehicle(state, input, dt, car, stage, route) {
  if (!(dt > 0) || !Number.isFinite(dt)) return state;
  const elapsed = Math.min(dt, 0.125);
  const count = Math.ceil(elapsed * 120);
  for (let i = 0; i < count; i++) integrate(state, input, elapsed / count, car, route);
  return state;
}
