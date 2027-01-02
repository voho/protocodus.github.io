/* A slider who has come off the sled, and the sled without them.

   Thirteen joints of a body and the four corners of a sled are masses, held
   at their distances from one another: the trunk is a stiff frame of
   shoulders and hips, the limbs hang from it by the upper arm, forearm,
   thigh and shin, and the neck gives a little. Joints only fold as far as a
   body's do, which is said as the nearest two of them may come. Every mass
   meets the ice of the channel, its walls, the bank and the land beyond with
   its own friction, so a body thrown over a wall lands on a shoulder, folds,
   rolls down the bank and comes to rest, and one that falls off in the run
   slides on down the ice on its suit with the sled ahead of it.

   Nothing here draws. js/rider.js lays the figure over the joints. */
import { lipOf, bankFall } from './track.js';

const G = 9.81;
const AIR = 1.06;

// The joints of a standing slider, metres, as data/rider.glb has them: x to their left, y up, z the way they face.
export const JOINTS = ['head', 'shL', 'shR', 'hipL', 'hipR', 'elbL', 'elbR', 'handL', 'handR', 'kneeL', 'kneeR', 'footL', 'footR'];
export const STAND = [
  [0, 1.600, 0.012], [0.1865, 1.3863, 0.0178], [-0.1865, 1.3863, 0.0178], [0.1085, 0.9259, -0.0076], [-0.1085, 0.9259, -0.0076],
  [0.3161, 1.1702, 0.0178], [-0.3161, 1.1702, 0.0178], [0.4741, 0.8749, 0.0552], [-0.4741, 0.8749, 0.0552],
  [0.1168, 0.5085, 0.0007], [-0.1168, 0.5085, 0.0007], [0.1203, 0.0727, -0.0189], [-0.1203, 0.0727, -0.0189],
];
// Lying on the sled, in its frame: x to the slider's left, y off the ice, z ahead.
const PRONE = [
  [0, 0.27, 0.66], [0.19, 0.25, 0.44], [-0.19, 0.25, 0.44], [0.11, 0.22, -0.02], [-0.11, 0.22, -0.02],
  [0.27, 0.22, 0.20], [-0.27, 0.22, 0.20], [0.22, 0.16, -0.12], [-0.22, 0.16, -0.12],
  [0.11, 0.20, -0.44], [-0.11, 0.20, -0.44], [0.11, 0.20, -0.87], [-0.11, 0.20, -0.87],
];
// The sled's corners in the same frame: front left, front right, back left, back right.
export const SLED = [[0.19, 0.06, 0.36], [-0.19, 0.06, 0.36], [0.19, 0.06, -0.50], [-0.19, 0.06, -0.50]];
const BODY = JOINTS.length;
export const COUNT = BODY + SLED.length;

//             head  shoulders   hips        elbows    hands     knees     feet      sled
const MASS = [5.5, 13, 13, 12.5, 12.5, 2.4, 2.4, 1.4, 1.4, 6.5, 6.5, 3.2, 3.2, 8.5, 8.5, 8.5, 8.5];
const SIZE = [0.12, 0.10, 0.10, 0.11, 0.11, 0.05, 0.05, 0.045, 0.045, 0.065, 0.065, 0.05, 0.05, 0.03, 0.03, 0.03, 0.03];

const [HEAD, SHL, SHR, HIPL, HIPR, ELBL, ELBR, HANDL, HANDR, KNEEL, KNEER, FOOTL, FOOTR] = JOINTS.map((_, i) => i);
// Held at their standing distance.
const BONES = [
  [SHL, SHR], [HIPL, HIPR], [SHL, HIPL], [SHR, HIPR], [SHL, HIPR], [SHR, HIPL],
  [HEAD, SHL], [HEAD, SHR],
  [SHL, ELBL], [ELBL, HANDL], [SHR, ELBR], [ELBR, HANDR],
  [HIPL, KNEEL], [KNEEL, FOOTL], [HIPR, KNEER], [KNEER, FOOTR],
  [13, 14], [15, 16], [13, 15], [14, 16], [13, 16], [14, 15],
];
// What a joint lets two masses do: no nearer than `min` and no further than `max` of their standing distance.
const LIMITS = [
  [HEAD, HIPL, 0.80, 1.03], [HEAD, HIPR, 0.80, 1.03],        // the neck nods and no more
  [SHL, HANDL, 0.32, 2], [SHR, HANDR, 0.32, 2],              // an elbow folds most of the way
  [HIPL, FOOTL, 0.42, 2], [HIPR, FOOTR, 0.42, 2],            // a knee rather less
  [SHL, KNEEL, 0.50, 1.02], [SHR, KNEER, 0.50, 1.02],        // a hip folds forward, and barely back
  [HIPR, KNEEL, 0.78, 1.35], [HIPL, KNEER, 0.78, 1.35],      // the legs part so far
  [ELBL, SHR, 0.82, 1.55], [ELBR, SHL, 0.82, 1.55],          // an arm does not go through the chest
  [ELBL, HIPL, 0.35, 3], [ELBR, HIPR, 0.35, 3],
  [KNEEL, KNEER, 0.55, 5], [FOOTL, FOOTR, 0.45, 5.5],
  [HANDL, HEAD, 0.2, 2], [HANDR, HEAD, 0.2, 2],
];
// A slider is not a sack: the arms are pulled in and the legs held long, weakly.
const BRACE = [[HANDL, HIPL, 0.55], [HANDR, HIPR, 0.55], [FOOTL, SHL, 0.97], [FOOTR, SHR, 0.97], [KNEEL, KNEER, 1.3]];

const ICE_SUIT = 0.11, ICE_STEEL = 0.02, SNOW = 0.75, SNOW_SLED = 0.5, BARK = 0.7;
const ROUNDS = 5;
const TOP = 55;                         // m/s: nothing of a slider goes faster than the sled ever does

export function createRagdoll(track) {
  const n = COUNT;
  const x = new Float64Array(n * 3), was = new Float64Array(n * 3), v = new Float64Array(n * 3), start = new Float64Array(n * 3);
  const seedS = new Float64Array(n), seedQ = new Float64Array(n), touch = new Uint8Array(n), normal = new Float64Array(n * 3), trunk = new Float64Array(n * 2);
  const inv = MASS.map((m) => 1 / m);
  const far = (a, b) => Math.hypot(STAND_ALL[a][0] - STAND_ALL[b][0], STAND_ALL[a][1] - STAND_ALL[b][1], STAND_ALL[a][2] - STAND_ALL[b][2]);
  const STAND_ALL = [...STAND, ...SLED];
  const links = [];                       // [a, b, least, most, stiffness]
  for (const [a, b] of BONES) { const d = far(a, b); links.push([a, b, d, d, 1]); }
  for (const [a, b, min, max] of LIMITS) { const d = far(a, b); links.push([a, b, d * min, d * max, 1]); }
  const braces = BRACE.map(([a, b, k]) => { const d = far(a, b) * k; return [a, b, d, d, 0]; });
  links.push(...braces);

  const doll = {
    live: false,
    points: x,                            // [x, y, z] for each of JOINTS, then the sled's corners
    centre: [0, 0, 0],                    // the middle of the body
    speed: 0,                             // m/s of the body as a whole
    hit: 0,                               // 0..1: how hard something of the body struck this step
    plough: 0,                            // m/s through snow, 0 on ice and in the air
    quiet: 0,                             // seconds the body has lain nearly still
    age: 0,
    limp: 1,                              // 0 braced .. 1 slack
    cling: 0,                             // seconds the hands keep hold of the sled's rails after the body has left it
  };
  const mid = {}, cut = {}, edge = {};

  /* How far a point is off whatever is under it there, along that surface's normal (written to `normal`). Returns the
     friction of it: negative for ice. */
  function under(i) {
    const k = i * 3, px = x[k], py = x[k + 1], pz = x[k + 2];
    let s = seedS[i];
    for (let j = 0; j < 2; j++) {
      track.centre(s, mid);
      s += (px - mid.x) * mid.fx + (pz - mid.z) * mid.fz;
    }
    s = Math.max(0, Math.min(track.length, s));
    track.centre(s, mid);
    seedS[i] = s;
    const a = (pz - mid.z) * mid.fx - (px - mid.x) * mid.fz, y = py - mid.y;
    const side = a < 0 ? -1 : 1, rise = a < 0 ? mid.left : mid.right, A = Math.abs(a), lip = lipOf(rise);
    track.across(lip, rise, edge);
    if (A > edge.a) {
      // Past the lip: the snow banked against the wall, then the land.
      const out = A - edge.a, land = track.ground ? track.ground(px, pz) : mid.y - 0.4, fall = bankFall(edge.h, out);
      const floor = (mid.y + edge.h) * (1 - fall) + land * fall;
      // The bank's own slope, away from the run.
      const lean = Math.min(1.2, Math.max(0, (bankFall(edge.h, out + 0.1) - fall) * (mid.y + edge.h - land) / 0.1));
      const c = 1 / Math.hypot(1, lean);
      normal[k] = -mid.fz * side * lean * c; normal[k + 1] = c; normal[k + 2] = mid.fx * side * lean * c;
      surface = (py - floor) * c;
      return SNOW;
    }
    let q = Math.min(seedQ[i] || A, lip);
    for (let j = 0; j < 4; j++) {
      track.across(q, rise, cut);
      q = Math.max(0, Math.min(lip, q + (A - cut.a) * Math.cos(cut.tilt) + (y - cut.h) * Math.sin(cut.tilt)));
    }
    track.across(q, rise, cut);
    seedQ[i] = q;
    const c = Math.cos(cut.tilt), t = Math.sin(cut.tilt);
    surface = (y - cut.h) * c - (A - cut.a) * t;
    const past = q >= lip - 1e-6 && (A - cut.a) * c + (y - cut.h) * t > 0.05;
    // The run falls away ahead, and the ice leans with it.
    const slope = (track.centre(s + 1, edge).y - mid.y);
    normal[k] = mid.fz * side * t - mid.fx * slope * c; normal[k + 1] = c; normal[k + 2] = -mid.fx * side * t - mid.fz * slope * c;
    const len = 1 / Math.hypot(normal[k], normal[k + 1], normal[k + 2]);
    normal[k] *= len; normal[k + 1] *= len; normal[k + 2] *= len;
    // Over the top of a wall there is nothing to meet until the bank.
    if (past) surface = 1;
    return -1;
  }
  let surface = 0;

  // A hand on its rail: the back corner of the sled on that side, at arm's reach of it.
  const RAILS = [[HANDL, BODY + 2], [HANDR, BODY + 3]], REACH = 0.22;
  function hold(rounds) {
    const gripped = doll.age < doll.cling;
    for (let r = 0; r < rounds; r++) {
      if (gripped) for (const [a, b] of RAILS) {
        const i = a * 3, j = b * 3, dx = x[j] - x[i], dy = x[j + 1] - x[i + 1], dz = x[j + 2] - x[i + 2], d = Math.hypot(dx, dy, dz) || 1e-9;
        if (d <= REACH) continue;
        // Pulled further than a hand can hold, it lets go, and the other follows.
        if (d > REACH + 0.5) { doll.cling = 0; break; }
        const wa = inv[a] * 0.25, wb = inv[b], pull = (d - REACH) / d / (wa + wb) * 0.6;
        x[i] += dx * pull * wa; x[i + 1] += dy * pull * wa; x[i + 2] += dz * pull * wa;
        x[j] -= dx * pull * wb; x[j + 1] -= dy * pull * wb; x[j + 2] -= dz * pull * wb;
      }
      for (const [a, b, least, most, soft] of links) {
        const i = a * 3, j = b * 3;
        const dx = x[j] - x[i], dy = x[j + 1] - x[i + 1], dz = x[j + 2] - x[i + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-9;
        const want = d < least ? least : d > most ? most : d;
        if (want === d) continue;
        const stiff = soft === 0 ? 0.012 * (1 - doll.limp) : soft;
        if (stiff === 0) continue;
        const wa = inv[a], wb = inv[b], pull = (d - want) / d / (wa + wb) * stiff;
        x[i] += dx * pull * wa; x[i + 1] += dy * pull * wa; x[i + 2] += dz * pull * wa;
        x[j] -= dx * pull * wb; x[j + 1] -= dy * pull * wb; x[j + 2] -= dz * pull * wb;
      }
    }
  }

  /* Put the slider and the sled where a sled is, lying on it, and send them off.
     at, dir, up: the sled. bodyVel, sledVel: m/s. spin: rad/s the body turns with, about its own middle.
     s, q: where on the run that is. */
  function spawn({ at, dir, up, bodyVel, sledVel, spin = [0, 0, 0], s = 0, q = 0, limp = 0.6, cling = 0, lie = null }) {
    const rx = up[1] * dir[2] - up[2] * dir[1], ry = up[2] * dir[0] - up[0] * dir[2], rz = up[0] * dir[1] - up[1] * dir[0];
    const lay = (p, k) => {
      x[k] = at[0] + rx * p[0] + up[0] * p[1] + dir[0] * p[2];
      x[k + 1] = at[1] + ry * p[0] + up[1] * p[1] + dir[1] * p[2];
      x[k + 2] = at[2] + rz * p[0] + up[2] * p[1] + dir[2] * p[2];
    };
    // `lie`: where the slider's joints were on the sled at that moment, in its frame, if whoever draws them said;
    // the body then leaves the sled from the pose it was seen in.
    PRONE.forEach((p, i) => lay(lie ? [lie[i * 3], lie[i * 3 + 1], lie[i * 3 + 2]] : p, i * 3));
    SLED.forEach((p, i) => lay(p, (BODY + i) * 3));
    seedS.fill(s); seedQ.fill(Math.abs(q));
    doll.limp = 1; doll.cling = 0; doll.age = 0;
    hold(30);                             // the lying pose is only near enough; the bones make it exact
    doll.limp = limp;
    let cx = 0, cy = 0, cz = 0, m = 0;
    for (let i = 0; i < BODY; i++) { cx += x[i * 3] * MASS[i]; cy += x[i * 3 + 1] * MASS[i]; cz += x[i * 3 + 2] * MASS[i]; m += MASS[i]; }
    cx /= m; cy /= m; cz /= m;
    for (let i = 0; i < n; i++) {
      const k = i * 3, body = i < BODY, from = body ? bodyVel : sledVel;
      const ax = x[k] - cx, ay = x[k + 1] - cy, az = x[k + 2] - cz;
      v[k] = from[0] + (body ? spin[1] * az - spin[2] * ay : 0);
      v[k + 1] = from[1] + (body ? spin[2] * ax - spin[0] * az : 0);
      v[k + 2] = from[2] + (body ? spin[0] * ay - spin[1] * ax : 0);
    }
    was.set(x);
    Object.assign(doll, { live: true, age: 0, quiet: 0, hit: 0, plough: 0, cling });
    measure();
  }

  function measure() {
    let cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0, m = 0;
    for (let i = 0; i < BODY; i++) {
      const k = i * 3, w = MASS[i];
      cx += x[k] * w; cy += x[k + 1] * w; cz += x[k + 2] * w; vx += v[k] * w; vy += v[k + 1] * w; vz += v[k + 2] * w; m += w;
    }
    doll.centre[0] = cx / m; doll.centre[1] = cy / m; doll.centre[2] = cz / m;
    doll.speed = Math.hypot(vx, vy, vz) / m;
  }

  function step(dt) {
    if (!doll.live) return;
    // A body in the air is all arms and legs, and the air takes hold of it.
    for (let i = 0; i < n; i++) {
      const k = i * 3, speed = Math.hypot(v[k], v[k + 1], v[k + 2]);
      const drag = 0.5 * AIR * (i < BODY ? 0.32 / BODY : 0.02) * speed * inv[i] * dt;
      v[k] -= v[k] * drag; v[k + 1] -= (v[k + 1] * drag + G * dt); v[k + 2] -= v[k + 2] * drag;
      was[k] = x[k]; was[k + 1] = x[k + 1]; was[k + 2] = x[k + 2];
      x[k] += v[k] * dt; x[k + 1] += v[k + 1] * dt; x[k + 2] += v[k + 2] * dt;
    }
    hold(ROUNDS);
    let hit = 0, snow = 0, snowed = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 3, rough = under(i);
      touch[i] = 0;
      if (surface >= SIZE[i]) continue;
      // A mass found deep in a bank comes out of it over a few steps, not in one.
      const deep = Math.min(SIZE[i] - surface, 0.03);
      x[k] += normal[k] * deep; x[k + 1] += normal[k + 1] * deep; x[k + 2] += normal[k + 2] * deep;
      touch[i] = rough < 0 ? 1 : 2;
    }
    // A tree does not move. Its trunk is met a square at a time, and the squares next to it where the mass is near their edge.
    if (track.trunks) {
      for (let i = 0; i < n; i++) {
        const k = i * 3, px = x[k], pz = x[k + 2];
        trunk[i * 2] = trunk[i * 2 + 1] = 0;
        for (let c = 0; c < 4; c++) {
          const list = track.trunks(px + (c & 1 ? 0.6 : -0.6), pz + (c & 2 ? 0.6 : -0.6));
          for (let t = 0; t < list.length; t++) {
            const tree = list[t], dx = x[k] - tree.x, dz = x[k + 2] - tree.z, reach = tree.r + SIZE[i], d2 = dx * dx + dz * dz;
            if (d2 >= reach * reach || d2 === 0) continue;
            const d = Math.sqrt(d2), out = Math.min(reach - d, 0.06);
            x[k] += dx / d * out; x[k + 2] += dz / d * out;
            trunk[i * 2] = dx / d; trunk[i * 2 + 1] = dz / d;
          }
        }
      }
    }
    hold(2);
    for (let i = 0; i < n; i++) {
      const k = i * 3, body = i < BODY;
      // What the mass was doing before the ground stopped it says how hard it struck.
      const into = touch[i] ? -(v[k] * normal[k] + v[k + 1] * normal[k + 1] + v[k + 2] * normal[k + 2]) : 0;
      start[k] = v[k]; start[k + 1] = v[k + 1]; start[k + 2] = v[k + 2];
      v[k] = (x[k] - was[k]) / dt; v[k + 1] = (x[k + 1] - was[k + 1]) / dt; v[k + 2] = (x[k + 2] - was[k + 2]) / dt;
      const quick = Math.hypot(v[k], v[k + 1], v[k + 2]);
      if (quick > TOP) { v[k] *= TOP / quick; v[k + 1] *= TOP / quick; v[k + 2] *= TOP / quick; }
      const tx0 = trunk[i * 2], tz0 = trunk[i * 2 + 1];
      if (tx0 || tz0) {
        // Against a trunk: what the mass came at it with is gone but for a little, and the bark holds what slides along it.
        const came = -(start[k] * tx0 + start[k + 2] * tz0), now = v[k] * tx0 + v[k + 2] * tz0;
        const away = came > 0 ? came * 0.12 : Math.max(0, Math.min(now, -came));
        v[k] += tx0 * (away - now); v[k + 2] += tz0 * (away - now);
        const keep = Math.max(0, 1 - BARK * Math.max(0, came) / (Math.hypot(v[k], v[k + 1], v[k + 2]) || 1));
        v[k] *= keep; v[k + 1] *= keep; v[k + 2] *= keep;
        if (came > 1.2 && body) hit = Math.max(hit, Math.min(1, came / 9) * (MASS[i] > 5 ? 1 : 0.45));
      }
      if (!touch[i]) continue;
      const nx = normal[k], ny = normal[k + 1], nz = normal[k + 2];
      let vn = v[k] * nx + v[k + 1] * ny + v[k + 2] * nz;
      const ice = touch[i] === 1;
      // Ice gives a little back. Snow takes it all. What only lifted the mass out of the ground is not speed.
      const off = into > 1.2 ? into * (ice ? 0.22 : 0.05) : Math.max(0, Math.min(vn, -into));
      v[k] += nx * (off - vn); v[k + 1] += ny * (off - vn); v[k + 2] += nz * (off - vn);
      vn = off;
      if (into > 1.2 && body) hit = Math.max(hit, Math.min(1, into / 9) * (MASS[i] > 5 ? 1 : 0.45));
      const tx = v[k] - nx * vn, ty = v[k + 1] - ny * vn, tz = v[k + 2] - nz * vn, slide = Math.hypot(tx, ty, tz);
      if (slide > 1e-6) {
        const mu = ice ? (body ? ICE_SUIT : ICE_STEEL) : body ? SNOW : SNOW_SLED;
        // Snow also has to be pushed out of the way, the more the faster.
        const lose = Math.min(slide, mu * (Math.max(0, into) + G * dt * Math.max(0.2, ny)) + (ice ? 0 : slide * 2.2 * dt)) / slide;
        v[k] -= tx * lose; v[k + 1] -= ty * lose; v[k + 2] -= tz * lose;
        if (!ice && body) { snow += slide; snowed++; }
      }
    }
    // Gravity is the only thing that gives a falling body speed, and it has had its turn above: whatever the ground,
    // a trunk or a joint did in this step, the body and the sled do not come out of it with more than they went in with.
    let before = 0, after = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      before += MASS[i] * (start[k] * start[k] + start[k + 1] * start[k + 1] + start[k + 2] * start[k + 2]);
      after += MASS[i] * (v[k] * v[k] + v[k + 1] * v[k + 1] + v[k + 2] * v[k + 2]);
    }
    if (after > before && after > 0) { const less = Math.sqrt(before / after); for (let k = 0; k < n * 3; k++) v[k] *= less; }
    doll.hit = hit;
    doll.plough = snowed ? snow / snowed : 0;
    doll.age += dt;
    measure();
    // Whatever hold the slider had on themselves as they came off is gone in a moment: a thrown body is limp,
    // and stays limp until it is put back on the sled.
    doll.limp = Math.min(1, doll.limp + dt * 1.6);
    doll.quiet = doll.speed < 1.1 ? doll.quiet + dt : 0;
  }

  return Object.assign(doll, { spawn, step, stop() { doll.live = false; } });
}
