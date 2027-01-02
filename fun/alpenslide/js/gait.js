/* How a slider runs beside the sled and gets on it, as numbers: where each foot is in a
   stride, and the poses the dive goes through. Nothing here draws; js/rider.js bends the
   figure to it.

   A sprint is short contacts and long flights. The foot on the ice stands still on it, so in
   the runner's own frame it goes back at the speed of the run; the other is pulled up under
   the hip, driven forward knee first and put down again already moving back. The steps
   come quickly from the first one, and grow longer as the run does. */

/* Strides a second (one stride is a left and a right step) at a speed in m/s. */
export const cadence = (speed) => 1.45 + 0.085 * Math.min(speed, 12.5);

const ANKLE = 0.068, BALL = 0.10;       // the ankle over the sole, and the ball of the foot ahead of it
const REACH = 0.86;                     // metres of ice a leg can stay on in one contact

/* Where one ankle is, `phase` (0..1) through its stride at `speed`: z metres ahead of the hip,
   y over the ice, and how far the toe points down, radians. `down` is 1 while the foot is on the ice. */
export function footAt(phase, speed, out = {}) {
  const f = cadence(speed), pace = Math.min(1, speed / 11);
  const contact = Math.max(0.2, Math.min(0.5, REACH * f / Math.max(speed, 0.01)));
  const travel = speed * contact / f;
  // Driving out of the block the foot lands under the hip and pushes back; at speed it lands a little ahead.
  const mid = -0.16 + 0.10 * pace, front = mid + travel / 2, back = mid - travel / 2;
  const p = phase - Math.floor(phase);
  let z, lift, toe;
  if (p < contact) {
    const u = p / contact;
    z = front - travel * u;
    lift = 0;
    toe = 0.12 + 0.80 * u * u;          // down on the ball, and off the toe
    out.down = 1;
  } else {
    const u = (p - contact) / (1 - contact), m = -travel / contact * (1 - contact);
    const u2 = u * u, u3 = u2 * u;
    z = (2 * u3 - 3 * u2 + 1) * back + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * front + (u3 - u2) * m;
    // the heel comes up to the seat early in the swing, the more the faster
    lift = (0.07 + 0.36 * pace) * Math.sin(Math.PI * u ** 0.78) ** 1.15;
    const k = Math.min(1, u / 0.85), s = k * k * (3 - 2 * k), e = Math.max(0, (u - 0.85) / 0.15);
    toe = 0.92 + (-0.12 - 0.92) * s + 0.24 * e * e * (3 - 2 * e);
    out.down = 0;
  }
  out.z = z;
  out.toe = toe;
  out.y = ANKLE * Math.cos(toe) + BALL * Math.max(0, Math.sin(toe)) + lift;
  out.contact = contact;
  return out;
}

/* The dive, as poses `on` passes through (0 still running, 1 lying on the sled):
   root is the pelvis [x to the slider's left, y, z ahead, pitch], the rest joint angles [x, y, z].
   Gathered for the last step with both hands on the sled; in the air over it, chest first and
   the legs trailing with the heels up; down on the chest with the legs still high; lying. */
export const DIVE_AT = [0, 0.46, 0.80, 1];
export const DIVE = [
  { root: [0.40, 0.85, -0.52, 1.82], chest: [0.0, 0, 0.06], head: [-1.25, 0, 0],
    thighL: [-1.30, 0, 0], shinL: [0.30, 0, 0], footL: [0.75, 0, 0], thighR: [-2.05, 0, 0], shinR: [1.15, 0, 0], footR: [0.2, 0, 0] },
  { root: [0.15, 0.66, -0.30, 1.80], chest: [0.02, 0, 0.03], head: [-0.98, 0, 0],
    thighL: [-0.58, 0, -0.05], shinL: [0.85, 0, 0], footL: [0.7, 0, 0], thighR: [-0.80, 0, 0.05], shinR: [1.10, 0, 0], footR: [0.7, 0, 0] },
  { root: [0.015, 0.275, -0.085, 1.60], chest: [-0.13, 0, 0], head: [-0.90, 0, 0],
    thighL: [-0.06, 0, -0.04], shinL: [0.50, 0, 0], footL: [0.9, 0, 0], thighR: [-0.12, 0, 0.04], shinR: [0.66, 0, 0], footR: [0.9, 0, 0] },
  null,                                 // lying: js/rider.js's own PRONE
];

/* Catmull-Rom through evenly or unevenly timed keys: the weights of the four keys round `t`. */
export function through(times, t, out) {
  const n = times.length;
  let i = 0;
  while (i < n - 2 && t > times[i + 1]) i++;
  const t0 = times[i], t1 = times[i + 1], u = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  const u2 = u * u, u3 = u2 * u;
  // tangents by finite differences, none past the ends
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  const dt = t1 - t0;
  out.fill(0);
  // m_i = (p_{i+1} - p_{i-1}) / (t_{i+1} - t_{i-1}), one-sided at the ends
  const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 2);
  const k0 = dt / (times[i + 1] - times[a]), k1 = dt / (times[b] - times[i]);
  out[i] += h00; out[i + 1] += h01;
  out[i + 1] += h10 * k0; out[a] -= h10 * k0;
  out[b] += h11 * k1; out[i] -= h11 * k1;
  return out;
}
