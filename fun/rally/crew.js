// Rival crews drive the same car model as the player. A crew plans a line and
// a speed for the whole stage, then follows them through the pedals and the
// steering wheel, so its time responds to the car, the weather and the road.
import { recordTrace } from './ghost.js';
import { createVehicle, steeringLimit, stepVehicle } from './physics.js';
import { createTiming } from './run.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Metres between two points of a planned line.
export const planSpacing = 3;
const spacing = planSpacing;

// Straighten the path between the verges: repeatedly move every station
// towards the chord of its neighbours, as far as the road allows.
export function racingLine(route, margin = 1.35) {
  const count = Math.floor(route.length / spacing) + 1;
  const road = Array.from({ length: count }, (_, i) => route.sample(i * spacing));
  const nx = road.map((p) => Math.cos(p.heading)), nz = road.map((p) => Math.sin(p.heading));
  const room = road.map((p) => Math.max(0, p.width / 2 - margin));
  const lateral = new Float64Array(count);
  for (const reach of [16, 8, 4, 2, 1])
    for (let pass = 0; pass < 260; pass++)
      for (let i = 1; i < count - 1; i++) {
        const a = Math.max(0, i - reach), b = Math.min(count - 1, i + reach), t = (i - a) / (b - a);
        const x = (road[a].x + nx[a] * lateral[a]) * (1 - t) + (road[b].x + nx[b] * lateral[b]) * t;
        const z = (road[a].z + nz[a] * lateral[a]) * (1 - t) + (road[b].z + nz[b] * lateral[b]) * t;
        const wanted = (x - road[i].x) * nx[i] + (z - road[i].z) * nz[i];
        lateral[i] += (clamp(wanted, -room[i], room[i]) - lateral[i]) * 0.5;
      }
  const x = Float64Array.from(road, (p, i) => p.x + nx[i] * lateral[i]);
  const z = Float64Array.from(road, (p, i) => p.z + nz[i] * lateral[i]);
  const curvature = new Float64Array(count);
  for (let i = 3; i < count - 3; i++) {
    const before = Math.atan2(x[i] - x[i - 3], z[i - 3] - z[i]), after = Math.atan2(x[i + 3] - x[i], z[i] - z[i + 3]);
    curvature[i] = wrap(after - before) / (3 * spacing);
  }
  // The speed at which the car would just lose touch with each hump.
  const lift = new Float64Array(count).fill(Infinity);
  for (const { distance, height, reach } of route.jumps ?? [])
    for (let i = Math.floor((distance - reach) / spacing); i * spacing < distance; i++)
      if (i >= 0) lift[i] = (reach / Math.PI) * Math.sqrt(19.6 / height);
  return { count, x, z, curvature, lift, grade: road.map((p) => p.grade) };
}

// `push` scales the grip that the plan counts on at each point of the line.
export function planPace(line, { corner, brake, top }, push) {
  const grip = (i) => corner * (push?.[i] ?? 1);
  // Good crews fly, but not so far that they land in the next corner.
  const daring = (i) => 0.75 + grip(i) * 0.045;
  const speed = Float64Array.from(line.curvature, (k, i) =>
    Math.min(top, line.lift[i] * daring(i), Math.sqrt(grip(i) / Math.max(1e-4, Math.abs(k)))));
  // A tyre that corners hard has little left for the brakes or the engine.
  const spare = (i, v) => Math.sqrt(Math.max(0.03, 1 - ((v * v * Math.abs(line.curvature[i])) / grip(i)) ** 2));
  for (let i = line.count - 2; i >= 0; i--) {
    const slowing = Math.max(1, brake * (push?.[i] ?? 1) * spare(i, speed[i + 1]) + 9.8 * line.grade[i]);
    speed[i] = Math.min(speed[i], Math.sqrt(speed[i + 1] ** 2 + 2 * slowing * spacing));
  }
  // With a measured `push` the tyres alone limit the way out of a corner.
  for (let i = 1; !push && i < line.count; i++)
    speed[i] = Math.min(speed[i], Math.sqrt(speed[i - 1] ** 2 + 2 * Math.max(0.8, 0.8 * brake * spare(i, speed[i - 1])) * spacing));
  return speed;
}

// `bite` is the share of the steering lock at which the crew starts to lift.
export function crewInput(state, car, line, pace, out, bite = 0.62) {
  const speed = Math.max(0, state.speed), at = state.distance / spacing;
  const pick = (values, i) => {
    i = clamp(i, 0, line.count - 1.001);
    const k = Math.floor(i);
    return values[k] + (values[k + 1] - values[k]) * (i - k);
  };
  const reach = 5 + speed * 0.36, ahead = at + reach / spacing;
  // Far off the line, aim as far beyond it, or a fast bend carries the car out.
  const offX = state.x - pick(line.x, at), offZ = state.z - pick(line.z, at), off = Math.hypot(offX, offZ);
  const beyond = off > 1.4 ? Math.min(1.8 * (off - 1.4), 5) / off : 0;
  const bearing = Math.atan2(pick(line.x, ahead) - offX * beyond - state.x, state.z - pick(line.z, ahead) + offZ * beyond);
  const slide = Math.atan2(state.sideSpeed, Math.max(6, speed));
  const error = wrap(bearing - state.heading);
  const wheel = Math.atan((2 * car.wheelbase * Math.sin(error)) / reach) * (1 + speed * 0.026) + slide * 0.35;
  const target = pick(pace, at + (speed * 0.12) / spacing);
  out.steer = clamp(wheel / steeringLimit(speed), -1, 1);
  // Lift when the front runs wide.
  const wide = clamp((Math.abs(out.steer) - bite) / 0.3, 0, 1);
  out.throttle = clamp((target - speed) * 0.8 + 0.25, 0, 1) * (1 - wide) * (Math.abs(slide) > 0.3 ? 0.4 : 1);
  out.brake = clamp((speed - target) * 0.42, 0, 1);
  out.handbrake = 0;
  return out;
}

// How hard a crew leans on the tyres. The water costs them grip as well.
export function paceFor(skill, condition, car, stage) {
  // The shortest car snaps round first, so its crew keeps more in hand.
  if (car.wheelbase < 2.4) skill *= 0.95;
  // Where a slip ends in a wall or down the mountain, everyone does.
  if (stage.exposed) skill *= 0.92;
  // Loose stone drains well, so rain takes less away than on tarmac.
  const gravel = stage.surface === 'Gravel';
  const grip = condition.grip * (1 - (gravel ? 0.18 : 0.27) * condition.wet) * (condition.snow ? 0.6 : gravel ? 0.75 : 1);
  const sight = condition.id === 'night' ? 0.96 : condition.id === 'mist' ? 0.97 : 1;
  return { corner: 10.1 * grip * skill * sight, brake: 8.6 * grip * skill * sight, top: 60 * sight };
}

// Yields now and then so that the loading screen can keep painting.
export function* driveCrew({ car, stage, route, condition, skill }) {
  const line = racingLine(route, stage.exposed && condition.snow ? 1.75 : undefined);
  yield;
  const pace = planPace(line, paceFor(skill, condition, car, stage));
  const state = createVehicle(car, stage, route, condition), timing = createTiming(route);
  const input = {}, trace = [], splits = [], dt = 1 / 120;
  let elapsed = 0, step = 0, widest = 0;
  while (!timing.finished && elapsed < 420) {
    if (step % 12 === 0) recordTrace(trace, state);
    if (step % 480 === 479) yield;
    crewInput(state, car, line, pace, input);
    stepVehicle(state, input, dt, car, stage, route);
    elapsed += dt;
    step++;
    timing.advance(state);
    widest = Math.max(widest, Math.abs(state.lateral));
    const sector = route.sectors[splits.length];
    if (splits.length < route.sectors.length - 1 && timing.recoverDistance() >= sector.end) splits.push(elapsed);
  }
  recordTrace(trace, state);
  return { time: elapsed, splits, trace: Float32Array.from(trace), widest, recoveries: state.recoveries, finished: timing.finished };
}
