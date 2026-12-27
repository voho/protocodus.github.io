// The finish replay. It feeds the recorded pedals back into the physics, so the
// smoke, spray, lights and sound repeat exactly, and films the run like a
// broadcast: roadside cameras that pan and zoom, with moving shots in between.
import { createVehicle, blendVehicle, resetVehicle, setRoadWeather, stepVehicle } from './physics.js';

const fixed = 1 / 120;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Steering, throttle, brake, handbrake and gear change of one physics step.
const channels = 5;

// `fit` is how the car started, as for createVehicle.
export function createRecorder(fit) {
  const inputs = [], recoveries = [], weather = [];
  return {
    fit,
    inputs,
    recoveries,
    weather,
    step: (input) => inputs.push(input.steer, input.throttle, input.brake, input.handbrake, input.shift || 0),
    recover: (distance) => recoveries.push({ step: inputs.length / channels, distance }),
    changeWeather: (condition) => weather.push({ step: inputs.length / channels, condition }),
  };
}

export function createReplay({ record, car, stage, route, condition }) {
  const state = createVehicle(car, stage, route, condition, record.fit);
  const previous = {}, shown = {}, input = {};
  const steps = record.inputs.length / channels;
  let step = 0, accumulated = 0, recovered = 0, changes = 0;
  blendVehicle(previous, state, state, 1);
  const film = createDirector(route);
  return {
    state,
    input,
    film,
    get condition() {
      return condition;
    },
    get elapsed() {
      return step * fixed + recovered * 3;
    },
    get finished() {
      return step >= steps;
    },
    // Returns the car to draw, and whether it was put back on the road.
    advance(delta) {
      let moved = false;
      accumulated += delta;
      while (accumulated >= fixed && step < steps) {
        accumulated -= fixed;
        // Two changes can share a step while the game is paused.
        while (record.weather[changes]?.step === step) {
          condition = record.weather[changes++].condition;
          setRoadWeather(state, stage, condition);
        }
        if (record.recoveries[recovered]?.step === step) {
          resetVehicle(state, route, record.recoveries[recovered++].distance, car.mass);
          moved = true;
        }
        blendVehicle(previous, state, state, 1);
        [input.steer, input.throttle, input.brake, input.handbrake, input.shift] = record.inputs.slice(step * channels, (step + 1) * channels);
        stepVehicle(state, input, fixed, car, stage, route);
        step++;
        if (moved) blendVehicle(previous, state, state, 1);
      }
      blendVehicle(shown, previous, state, clamp(accumulated / fixed, 0, 1));
      return { shown, moved };
    },
  };
}

const programme = ['side', 'side', 'lead', 'side', 'wheel', 'side', 'crane', 'side', 'side', 'wheel'];

export function createDirector(route) {
  let shot = null, kind, turn = 0, age = 0, post = null;

  // Can a camera at `eye` see the car along the road between these distances?
  function sight(eye, near, from, to) {
    let clear = 0;
    for (let d = from; d <= to; d += 7) {
      const p = route.sample(clamp(d, 0, route.length));
      const dx = p.x - eye.x, dy = p.y + 0.8 - eye.y, dz = p.z - eye.z, length = Math.hypot(dx, dz) || 1;
      let open = true;
      for (let s = 4; open && s < length - 3; s += 4) {
        const t = s / length;
        open = eye.y + dy * t > route.heightAt(eye.x + dx * t, eye.z + dz * t, near) + 0.25;
      }
      for (const o of open ? route.obstacles : []) {
        const along = ((o.x - eye.x) * dx + (o.z - eye.z) * dz) / length;
        if (along < 0 || along > length) continue;
        if (Math.abs((o.x - eye.x) * dz - (o.z - eye.z) * dx) / length < o.radius + 0.7) {
          open = false;
          break;
        }
      }
      clear += open;
    }
    return clear;
  }

  function roadside(car) {
    const lead = clamp(car.speed * 2.1, 26, 70);
    let best = null, most = 0;
    // Nobody films a rally and misses the jump: stand just past where the cars land.
    const jump = route.jumps.find(({ distance }) => distance > car.distance + 12 && distance < car.distance + 110);
    const places = jump ? [jump.distance + 34 - car.distance] : [lead, lead * 0.75, lead * 1.25];
    for (const ahead of places) {
      const at = car.distance + ahead;
      if (at > route.length + 8) continue;
      const p = route.sample(Math.min(route.length, at)), over = Math.max(0, at - route.length);
      for (const side of [-1, 1]) for (const height of [1.1, 2.4]) {
        const off = side * (p.width / 2 + 2.1 + height * 0.5);
        const x = p.x + Math.cos(p.heading) * off + Math.sin(p.heading) * over;
        const z = p.z + Math.sin(p.heading) * off - Math.cos(p.heading) * over;
        const eye = { x, y: Math.max(route.heightAt(x, z, p.distance), p.y - 0.6) + height, z };
        if (route.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < o.radius + 1.1)) continue;
        // Swap sides now and then, or every shot would come from the open bank.
        const score = sight(eye, at, car.distance, at + 25) + (side === (turn % 4 < 2 ? 1 : -1) ? 1.5 : 0);
        if (score > most) {
          most = score;
          best = { eye, at };
        }
      }
    }
    return best;
  }

  function cut(car) {
    kind = programme[turn++ % programme.length];
    if (route.jumps.some(({ distance }) => distance > car.distance + 12 && distance < car.distance + 110)) kind = 'side';
    // A crane needs open sky, and the crown of the road hides a low camera.
    if (kind === 'crane' && (car.openness ?? 1) < 0.72) kind = 'lead';
    post = kind === 'side' ? roadside(car) : null;
    if (kind === 'side' && !post) kind = 'lead';
    age = 0;
    shot = { still: kind === 'side', eye: { x: 0, y: 0, z: 0 }, target: { x: car.x, y: car.supportY + 0.7, z: car.z }, fov: 40 };
  }

  function over(car) {
    if (!shot) return true;
    if (kind !== 'side') return age > (kind === 'crane' ? 6.5 : 4.2);
    const away = Math.hypot(car.x - post.eye.x, car.z - post.eye.z);
    return age > 11 || (car.distance > post.at && away > 14 + car.speed * 0.8);
  }

  return {
    next() {
      shot = null;
    },
    // The shot for this frame. A new object is a cut.
    frame(car, dt) {
      const fresh = over(car);
      if (fresh) cut(car);
      age += dt;
      const { eye, target } = shot;
      const fx = Math.sin(car.heading), fz = -Math.cos(car.heading), y = car.sprungY ?? car.supportY;
      const follow = (point, x, py, z, rate) => {
        const t = fresh ? 1 : 1 - Math.exp(-dt * rate);
        point.x += (x - point.x) * t;
        point.y += (py - point.y) * t;
        point.z += (z - point.z) * t;
      };
      if (kind === 'side') {
        Object.assign(eye, post.eye);
        follow(target, car.x + fx * 0.6, car.supportY + 0.75, car.z + fz * 0.6, 14);
        const away = Math.hypot(car.x - eye.x, car.z - eye.z);
        const zoom = clamp((2 * Math.atan(3.4 / away) * 180) / Math.PI, 13, 56);
        shot.fov = fresh ? zoom : shot.fov + (zoom - shot.fov) * (1 - Math.exp(-dt * 4));
      } else if (kind === 'wheel') {
        const side = turn % 4 < 2 ? 1 : -1;
        Object.assign(eye, { x: car.x - fx * 2.5 - fz * side * 1.45, y: y + 0.55, z: car.z - fz * 2.5 + fx * side * 1.45 });
        Object.assign(target, { x: car.x + fx * 6 - fz * side * 0.9, y: y + 0.42, z: car.z + fz * 6 + fx * side * 0.9 });
        shot.fov = 64;
      } else if (kind === 'lead') {
        const p = route.sample(Math.min(route.length, car.distance + 6.8));
        const ahead = Math.max(0, car.distance + 6.8 - route.length);
        follow(eye, p.x + Math.sin(p.heading) * ahead + Math.cos(p.heading) * 1.3, p.y + 0.75, p.z - Math.cos(p.heading) * ahead + Math.sin(p.heading) * 1.3, 18);
        follow(target, car.x, car.supportY + 0.72, car.z, 20);
        shot.fov = 46;
      } else {
        const swing = 0.7 + age * 0.13;
        follow(eye, car.x - Math.sin(car.heading + swing) * 13, car.supportY + 7.5 - age * 0.35, car.z + Math.cos(car.heading + swing) * 13, 5);
        follow(target, car.x + fx * 2, car.supportY + 0.5, car.z + fz * 2, 10);
        shot.fov = 44;
      }
      if (kind !== 'side') eye.y = Math.max(eye.y, route.heightAt(eye.x, eye.z, car.distance) + 0.4);
      return shot;
    },
  };
}
