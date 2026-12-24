// From keys and thumbs to the pedals and the steering wheel, with the help the
// player has asked for. It only turns the wheel and presses the pedals, so the
// car, the ghosts and the replays know nothing about it.
import { paceFor, planPace, planSpacing, racingLine } from './crew.js';
import { steeringLimit } from './physics.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// `follow` is the share of the road's own bend that the wheel takes by itself.
// `pace` is the skill of the crew whose braking points the car keeps to.
const HELP = {
  full: { follow: 0.9, pace: 0.62, foot: 0.4 },
  some: { follow: 0.68, pace: 0.7, foot: 0.35 },
};

// A key is either down or up. The wheel takes a moment to follow it, longer at
// speed, so that a tap is a correction and not a swerve.
export function turnWheel(wheel, wanted, speed, dt) {
  const releasing = wanted === 0 || wheel * wanted < 0;
  const rate = releasing ? 18 : 10 - 4 * clamp((Math.abs(speed) - 6) / 20, 0, 1);
  wheel += (wanted - wheel) * -Math.expm1(-rate * Math.min(dt, 0.1));
  return Math.abs(wheel) < 0.002 && !wanted ? 0 : wheel;
}

export function driverHelp(level, { car, stage, route, condition }) {
  const help = HELP[level];
  if (!help) return null;
  const pace = planPace(racingLine(route), paceFor(help.pace, condition, car, stage));
  const road = {}, ahead = {};
  return (state, input) => {
    if (state.speed < 4 || input.handbrake) return;
    route.sampleInto(state.distance, road);
    const astray = state.heading - road.heading;
    // Facing the other way the player is turning around on purpose.
    const facing = clamp(Math.cos(astray) * 2 - 0.6, 0, 1);
    if (!facing) return;

    // Aim down the road at the car's own place in it. Off the road that place
    // is its edge, so the wheel leads back.
    const reach = 5 + state.speed * 0.36, room = Math.max(0, road.width / 2 - 1.5);
    route.sampleInto(Math.min(route.length, state.distance + reach), ahead);
    const place = clamp(state.lateral, -room, room);
    const x = ahead.x + Math.cos(ahead.heading) * place, z = ahead.z + Math.sin(ahead.heading) * place;
    const error = Math.atan2(x - state.x, state.z - z) - state.heading;
    const slide = Math.atan2(state.sideSpeed, Math.max(6, state.speed));
    const wheel = Math.atan((2 * car.wheelbase * Math.sin(error)) / reach) * (1 + state.speed * 0.026) + slide * 0.35;
    // Towards the edge the help grows stronger and the player's own turn
    // counts for less if it leads off the road.
    const edge = clamp((Math.abs(state.lateral + state.speed * Math.sin(astray) * 0.35) - room) / 1.5, 0, 1);
    const own = input.steer * state.lateral > 0 ? input.steer * (1 - 0.75 * edge) : input.steer;
    const share = (help.follow + (1 - help.follow) * edge) * facing * clamp((state.speed - 4) / 6, 0, 1);
    input.steer = clamp(own + share * clamp(wheel / steeringLimit(state.speed), -1, 1), -1, 1);
    if (Math.abs(state.lateral) > room + 1 && state.speed > 9) input.throttle *= 0.6;

    const at = clamp((state.distance + state.speed * 0.15) / planSpacing, 0, pace.length - 1);
    const over = state.speed - pace[Math.floor(at)];
    if (over < 0) return;
    input.throttle = Math.min(input.throttle, clamp(1 - over, 0, 1));
    input.brake = Math.max(input.brake, clamp(over * help.foot, 0, 1));
  };
}
