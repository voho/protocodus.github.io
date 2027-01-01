/* The yeti: after dark, and rarely, something large stands beside the piste,
   lets the rider come level, and goes after them. It is there to frighten:
   it howls before it can be seen, its eyes are the first of it to show, and
   the ground shakes under it. Getting away is the easy part.

   The lens looks down the hill, so a hunter who chased from behind would
   never be seen. This one runs out in front and to one side, where both of
   them are in the picture, winds up with a roar, and leaps at the place the
   rider is heading for. That place is fixed as it leaves the ground: a rider
   who holds their line is there to be caught, and one who turns, brakes or
   jumps is not. After a few misses it has had enough.

   Where one stands is a pure function of the seed, like every feature here;
   what it does afterwards answers the rider. */

import { compose } from './geom.js';
import { hash2, stream } from './noise.js';
import { AVALANCHE, slideIn } from './avalanche.js';
import { builtIn } from './bigair.js';
import { rivalAt, RIVAL } from './rivals.js';
import { corridorHalfAt, guideAt, heightAt } from './terrain.js';

export const YETI = {
  seed: 9127,
  first: 3000,          // metres down the hill before there can be one
  every: 6500,
  jitter: 2500,
  night: 0.6,           // how far into the night it has to be, of 1
  howl: 170,            // metres above it the rider first hears it
  room: 430,            // metres of hill a hunt may take
  beside: 5,            // metres off the groomed edge it stands
  sees: 60,             // metres before the rider is level with it
  aside: 6.5,           // where it runs: metres to one side of the rider,
  ahead: 8.5,           // and in front of them
  closer: 0.8,          // that much of `aside` is left when it leaps
  stalk: [1.5, 2.6],    // seconds of running before it winds up
  windup: 0.95,         // seconds of warning
  leap: 0.74,           // seconds in the air
  leapHigh: 2.1,
  reach: 1.35,          // metres from where it lands that it can grab
  over: 1.4,            // a rider this high over the snow goes past its hands
  sprawl: 0.85,         // seconds face down after a miss
  leaps: 2,
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/* Whether something else is after the rider, or racing them, between z and
   the end of a hunt that starts there. */
function busy(z) {
  const end = z - YETI.room;
  for (let k = Math.max(0, Math.floor((-z - RIVAL.course) / RIVAL.every) - 1); ; k++) {
    const rival = rivalAt(k);
    if (rival.from < end) break;
    if (rival.to < z) return true;
  }
  const chase = AVALANCHE.run + 200;
  for (let k = Math.floor((-z - chase) / AVALANCHE.every) - 1; k <= -end / AVALANCHE.every; k++) {
    const slide = slideIn(k);
    if (slide && slide.z > end && slide.z - chase < z) return true;
  }
  // Nor among the crowd of a kicker or a halfpipe
  return builtIn(z - 120, z + 90);
}

/* The k-th place one could stand, or null where nobody does. */
export function yetiAt(k) {
  const Y = YETI;
  let z = -(Y.first + k * Y.every + hash2(k, Y.seed, 2) * Y.jitter);
  const last = -(Y.first + (k + 1) * Y.every) + 300;
  while (busy(z)) {
    z -= 40;
    if (z < last) return null;
  }
  const side = hash2(k, Y.seed, 3) < 0.5 ? -1 : 1;
  return { k, z, side, x: guideAt(z) + side * (corridorHalfAt(z) + Y.beside) };
}

/* The rules, with nothing drawn. */
export function createHunt(on = {}) {
  const Y = YETI;
  const s = {
    phase: 'idle',      // idle | waiting | stalking | windup | leaping | sprawled | done
    slot: null,
    clock: 0,
    x: 0, y: 0, z: 0,   // its feet
    side: 1,
    leaps: 0,
    outcome: '',        // lost | caught | bored, once it is done
    speed: 0,
    face: 0,            // which way it looks, 0 down the hill
    from: { x: 0, z: 0 },
    to: { x: 0, z: 0 },
  };
  let k = 0;
  let stalk = 0;

  function next() {
    do s.slot = yetiAt(k++); while (!s.slot);
    s.phase = 'waiting';
    s.clock = 0;
    s.leaps = 0;
    s.outcome = '';
    s.x = s.slot.x;
    s.z = s.slot.z;
    s.side = s.slot.side;
    s.speed = 0;
  }

  function enter(phase) {
    s.phase = phase;
    s.clock = 0;
  }

  /* `wide` is how much of its place to the side the picture has room for: an
     upright phone sees half of it, and the yeti runs further out instead. */
  function update(dt, rider, ready = true, wide = 1) {
    if (s.phase === 'idle') next();
    const p = rider.pos;
    const was = { x: s.x, z: s.z };
    s.clock += dt;
    if (s.phase === 'waiting') {
      s.face = Math.atan2(p.x - s.x, -(p.z - s.z));
      if (p.z > s.slot.z + Y.sees) { /* still coming */ } else if (p.z < s.slot.z - 20) next();
      else if (ready && rider.state !== 'fall') {
        stalk = Y.stalk[0];
        enter('stalking');
        on.start?.(s);
      }
    } else if (s.phase === 'stalking' || s.phase === 'windup') {
      const close = s.phase === 'windup' ? lerp(1, Y.closer, clamp01(s.clock / Y.windup)) : 1;
      // Held in the rider's own frame, so it keeps up with whatever they do
      const k2 = 1 - Math.exp(-2.4 * dt);
      const wantX = p.x + s.side * Y.aside * wide * close;
      const wantZ = p.z - Y.ahead / Math.sqrt(wide);
      s.x += rider.vel.x * dt;
      s.z += rider.vel.z * dt;
      s.x += (wantX - s.x) * k2;
      s.z += (wantZ - s.z) * k2;
      if (rider.state === 'fall' || !ready) {
        s.outcome = 'bored';
        enter('done');
      } else if (s.phase === 'stalking') {
        if (s.clock > stalk && Math.hypot(s.x - wantX, s.z - wantZ) < 5) {
          enter('windup');
          on.windup?.(s);
        }
      } else if (s.clock >= Y.windup) {
        s.from.x = s.x;
        s.from.z = s.z;
        s.to.x = p.x + rider.vel.x * Y.leap;
        s.to.z = p.z + rider.vel.z * Y.leap;
        enter('leaping');
        on.leap?.(s);
      }
    } else if (s.phase === 'leaping') {
      const t = clamp01(s.clock / Y.leap);
      s.x = lerp(s.from.x, s.to.x, t);
      s.z = lerp(s.from.z, s.to.z, t);
      if (t >= 1) {
        const off = Math.hypot(p.x - s.x, (p.z - s.z) * 0.7);
        const high = p.y - heightAt(p.x, p.z);
        s.leaps += 1;
        if (off < Y.reach && high < Y.over && rider.state !== 'fall') {
          s.outcome = 'caught';
          enter('done');
          on.caught?.(s);
        } else if (s.leaps >= Y.leaps) {
          s.outcome = 'lost';
          enter('done');
          on.lost?.(s);
        } else {
          enter('sprawled');
          on.miss?.(s);
        }
      }
    } else if (s.phase === 'sprawled') {
      const slide = Math.exp(-3.2 * s.clock);
      s.x += (s.to.x - s.from.x) / Y.leap * slide * dt;
      s.z += (s.to.z - s.from.z) / Y.leap * slide * dt;
      if (s.clock >= Y.sprawl) {
        // Back up on whichever side the rider has left it
        s.side = s.x < p.x ? -1 : 1;
        stalk = lerp(Y.stalk[0], Y.stalk[1], hash2(s.slot.k, Y.seed, 10 + s.leaps));
        enter('stalking');
      }
    } else if (s.phase === 'done') {
      const slide = Math.exp(-2.6 * s.clock) * (s.outcome === 'lost' ? 1 : 0.35);
      if (s.outcome !== 'bored') {
        s.x += (s.to.x - s.from.x) / Y.leap * slide * dt;
        s.z += (s.to.z - s.from.z) / Y.leap * slide * dt;
      }
      s.face = Math.atan2(p.x - s.x, -(p.z - s.z));
      if (s.z - p.z > 70 || p.z - s.z > 200) next();
    }
    s.y = heightAt(s.x, s.z);
    if (s.phase === 'leaping') {
      const t = clamp01(s.clock / Y.leap);
      s.y += 4 * Y.leapHigh * t * (1 - t);
    }
    if (dt > 0 && s.phase !== 'waiting' && s.phase !== 'done') {
      const dx = s.x - was.x;
      const dz = s.z - was.z;
      s.speed = Math.hypot(dx, dz) / dt;
      // It looks where it is going, and at the rider when it means it
      if (s.phase === 'windup' || s.phase === 'leaping') s.face = Math.atan2(p.x - s.x, -(p.z - s.z));
      else if (s.speed > 1) s.face = Math.atan2(dx, -dz);
    } else s.speed = 0;
    return s;
  }

  function reset(z = 0) {
    k = 0;
    for (;; k++) {
      const here = yetiAt(k);
      if (here && here.z < z - 5) break;
    }
    next();
  }

  return { state: s, update, reset };
}

/* ==========================================================================
   What it looks like
   ========================================================================== */

/* Dark, because it is only met at night: a shape blacker than the moonlit
   snow behind it, and nearly twice a rider's height. */
const FUR = ['#3d4653', '#4a5563', '#5b6675', '#2f3742', '#6c7786'];
const UNDER = '#232a33';      // what shows between the locks
const SIZE = 1.85;
const SKIN = '#3a4454';
const SKIN_DARK = '#1b212b';
const HORN = '#c9b891';

/* Built in joints rather than as one skin: eleven pieces, each one draw call,
   with the coat hiding every seam. It faces down the hill, along -z. */
function buildYeti(THREE, material, glow) {
  const rnd = stream('yeti');
  const ball = new THREE.IcosahedronGeometry(1, 2);
  const lock = new THREE.ConeGeometry(1, 1, 3, 1, true);
  lock.translate(0, 0.5, 0);
  const cone = new THREE.ConeGeometry(1, 1, 7);
  cone.translate(0, 0.5, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const turned = (x, y, z) => {
    e.setFromQuaternion(q.setFromUnitVectors(up, v.set(x, y, z).normalize()));
    return [e.x, e.y, e.z];
  };

  /* A shaggy ellipsoid: the shape, then locks laid over it from the bottom of
     the coat up, combed down and a little outward. `bald` leaves a face. */
  function shag(parts, [cx, cy, cz], [rx, ry, rz], count, long, bald = null) {
    parts.push({ geo: ball, color: UNDER, pos: [cx, cy, cz], scale: [rx, ry, rz] });
    for (let i = 0; i < count; i++) {
      const y = 1 - 2 * (i + 0.5) / count;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.39996 + rnd() * 0.5;
      const nx = Math.cos(a) * r;
      const nz = Math.sin(a) * r;
      if (bald && bald(nx, y, nz)) continue;
      const len = long * (0.7 + rnd() * 0.6);
      parts.push({
        geo: lock, color: FUR[Math.floor(rnd() * FUR.length)],
        pos: [cx + nx * rx * 0.93, cy + y * ry * 0.95, cz + nz * rz * 0.93],
        rot: turned(nx * 0.42 + (rnd() - 0.5) * 0.3, y * 0.3 - 0.95, nz * 0.42 + (rnd() - 0.5) * 0.3),
        scale: [len * 0.15, len * 1.1, len * 0.10],
      });
    }
  }
  function piece(parts, parent, x, y, z) {
    const mesh = new THREE.Mesh(compose(THREE, parts), material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  const root = new THREE.Group();
  root.name = 'yeti';
  root.scale.setScalar(SIZE);
  const body = new THREE.Group();     // leans and drops as one, about the hips
  body.position.y = 1.3;
  root.add(body);

  const trunk = [];
  shag(trunk, [0, 0.12, 0.02], [0.50, 0.44, 0.40], 189, 0.34);
  shag(trunk, [0, 0.70, -0.04], [0.68, 0.62, 0.50], 399, 0.36);
  shag(trunk, [0, 1.08, 0.06], [0.74, 0.36, 0.42], 231, 0.34);
  piece(trunk, body, 0, 0, 0);

  const skull = [];
  shag(skull, [0, 0.16, 0.02], [0.36, 0.38, 0.36], 273, 0.27,
    (x, y, z) => z < -0.45 && Math.abs(x) < 0.62 && y < 0.62);
  skull.push({ geo: ball, color: SKIN, pos: [0, 0.12, -0.20], scale: [0.27, 0.29, 0.20] });
  skull.push({ geo: ball, color: SKIN, pos: [0, 0.00, -0.33], scale: [0.21, 0.17, 0.15] });
  skull.push({ geo: ball, color: SKIN_DARK, pos: [0, 0.29, -0.34], rot: [0.35, 0, 0], scale: [0.21, 0.06, 0.07] });
  skull.push({ geo: ball, color: SKIN_DARK, pos: [0, 0.09, -0.46], scale: [0.07, 0.045, 0.05] });
  for (const side of [-1, 1]) {
    skull.push({ geo: cone, color: HORN, pos: [side * 0.27, 0.40, -0.02], rot: turned(side * 0.9, 0.7, -0.1), scale: [0.085, 0.30, 0.085] });
    skull.push({ geo: cone, color: HORN, pos: [side * 0.40, 0.47, -0.03], rot: turned(side * 0.25, 1, -0.2), scale: [0.055, 0.28, 0.055] });
  }
  const head = piece(skull, body, 0, 1.36, -0.30);
  const jawParts = [
    { geo: ball, color: SKIN_DARK, pos: [0, -0.02, -0.12], scale: [0.17, 0.07, 0.15] },
    { geo: ball, color: '#7a2f38', pos: [0, 0.025, -0.12], scale: [0.13, 0.045, 0.12] },
  ];
  for (const side of [-1, 1]) {
    jawParts.push({ geo: cone, color: '#f4efe0', pos: [side * 0.10, 0.02, -0.22], scale: [0.026, 0.11, 0.026] });
  }
  const jaw = piece(jawParts, head, 0, -0.12, -0.24);
  const eyes = new THREE.Mesh(compose(THREE, [-1, 1].map((side) => (
    { geo: ball, color: '#ffffff', pos: [side * 0.105, 0.205, -0.385], scale: [0.062, 0.046, 0.04] }))), glow);
  head.add(eyes);

  const arms = [];
  const legs = [];
  for (const side of [-1, 1]) {
    const upper = [];
    shag(upper, [0, -0.36, 0], [0.24, 0.50, 0.24], 189, 0.32);
    const shoulder = piece(upper, body, side * 0.74, 1.08, 0);
    const lower = [];
    shag(lower, [0, -0.32, 0], [0.21, 0.44, 0.22], 189, 0.32);
    lower.push({ geo: ball, color: SKIN, pos: [0, -0.80, -0.02], scale: [0.17, 0.19, 0.14] });
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.085;
      lower.push({ geo: ball, color: SKIN, pos: [x, -0.98, -0.06], rot: [0.35, 0, 0], scale: [0.045, 0.13, 0.05] });
      lower.push({ geo: cone, color: SKIN_DARK, pos: [x, -1.07, -0.10], rot: turned(0, -1, -0.5), scale: [0.03, 0.09, 0.03] });
    }
    const elbow = piece(lower, shoulder, 0, -0.74, 0);
    arms.push({ shoulder, elbow, side });

    const thigh = [];
    shag(thigh, [0, -0.28, 0], [0.29, 0.42, 0.30], 189, 0.32);
    const hip = piece(thigh, root, side * 0.29, 1.28, 0.02);
    const shin = [];
    shag(shin, [0, -0.26, 0], [0.22, 0.36, 0.23], 168, 0.30);
    shin.push({ geo: ball, color: SKIN, pos: [0, -0.60, -0.14], scale: [0.18, 0.09, 0.30] });
    const knee = piece(shin, hip, 0, -0.60, 0);
    legs.push({ hip, knee, side });
  }
  for (const g of [ball, lock, cone]) g.dispose();
  return { root, body, head, jaw, arms, legs };
}

export function createYeti(THREE, shading, spray, on) {
  const hunt = createHunt(on);
  const s = hunt.state;
  const fur = shading.apply(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { sheen: 0.12 });
  const glow = shading.apply(new THREE.MeshLambertMaterial({ color: '#ff5a3c', emissive: '#ff2408', emissiveIntensity: 3 }));
  const rig = buildYeti(THREE, fur, glow);
  const { root, body, head, jaw, arms, legs } = rig;
  root.visible = false;

  /* The pose is a handful of numbers, each eased towards what the phase
     wants, so no phase has to know which one it came from. */
  const pose = { lean: 0, drop: 0, raise: 0, reach: 0, run: 0, jaw: 0, flat: 0, beat: 0 };
  const WANT = {
    waiting: { lean: 0.12, raise: 0, reach: 0, run: 0, jaw: 0, flat: 0, beat: 0, drop: 0.05 },
    stalking: { lean: 0.62, raise: 0, reach: 0, run: 1, jaw: 0.15, flat: 0, beat: 0, drop: 0.12 },
    windup: { lean: 0.15, raise: 1, reach: 0, run: 0.8, jaw: 1, flat: 0, beat: 0, drop: 0.16 },
    leaping: { lean: 0.95, raise: 0, reach: 1, run: 0, jaw: 0.8, flat: 0, beat: 0, drop: 0 },
    sprawled: { lean: 1.35, raise: 0, reach: 1, run: 0, jaw: 0.2, flat: 1, beat: 0, drop: 0.78 },
    caught: { lean: -0.05, raise: 0, reach: 0, run: 0, jaw: 1, flat: 0, beat: 1, drop: 0.05 },
    lost: { lean: 0.35, raise: 0, reach: 0, run: 0, jaw: 0.1, flat: 0, beat: 0, drop: 0.75 },
  };
  let stride = 0;
  let time = 0;
  let step = 0;
  let turn = 0;
  let howled = null;    // the slot whose howl has been heard

  function update(dt, rider, night, ready, aspect) {
    // By day nobody is standing there, and the rider goes by an empty verge
    const dark = night > YETI.night;
    const hunting = s.phase !== 'idle' && s.phase !== 'waiting';
    hunt.update(dt, rider, ready && (dark || hunting), Math.max(0.5, Math.min(1, aspect / 1.3)));
    const near = s.phase !== 'idle' && Math.abs(s.z - rider.pos.z) < 320 && (dark || hunting);
    const above = rider.pos.z - s.z;
    if (near && ready && s.phase === 'waiting' && howled !== s.slot && above > 0 && above < YETI.howl) {
      howled = s.slot;
      on.howl?.(s);
    }
    root.visible = near;
    if (!near) return s;
    time += dt;
    const phase = s.phase === 'done' ? (s.outcome === 'caught' ? 'caught' : s.outcome === 'lost' && s.clock > 0.9 ? 'lost'
      : s.outcome === 'lost' ? 'sprawled' : 'waiting') : s.phase;
    // Roaring as the rider comes into sight
    const roar = phase === 'waiting' && s.z < rider.pos.z && rider.pos.z - s.z < 120;
    const want = WANT[phase];
    const quick = 1 - Math.exp(-(phase === 'leaping' || phase === 'windup' ? 14 : 7) * dt);
    for (const key in pose) {
      const target = roar && (key === 'raise' || key === 'jaw') ? 1 : want[key];
      pose[key] += (target - pose[key]) * quick;
    }
    let dTurn = s.face - turn;
    dTurn -= Math.round(dTurn / (Math.PI * 2)) * Math.PI * 2;
    turn += dTurn * (1 - Math.exp(-8 * dt));

    // Two bounds a second at most, however fast the hill goes by under it
    stride += dt * Math.min(15, 5 + s.speed * 0.36) * (pose.run > 0.05 ? 1 : 0);
    const swing = Math.sin(stride);
    const bound = Math.abs(Math.cos(stride)) * pose.run;
    root.position.set(s.x, s.y + bound * 0.34 - pose.drop, s.z);
    root.rotation.set(0, -turn, 0);
    const breath = Math.sin(time * 2.1) * 0.02;
    body.rotation.set(-pose.lean + breath + swing * 0.07 * pose.run, swing * 0.16 * pose.run, 0);
    // The face stays on the rider's level whatever the back is doing
    const toRider = Math.atan2(rider.pos.x - s.x, -(rider.pos.z - s.z)) - turn;
    const look = Math.max(-1.1, Math.min(1.1, Math.atan2(Math.sin(toRider), Math.cos(toRider))));
    head.rotation.set(pose.lean * 0.75 + pose.raise * 0.2 - pose.flat * 0.2, -look, 0, 'YXZ');
    jaw.rotation.x = -0.55 * pose.jaw;
    const pound = Math.max(0, Math.sin(time * 15));
    for (const { shoulder, elbow, side } of arms) {
      const mine = Math.sin(stride + (side > 0 ? Math.PI : 0));
      const beat = pose.beat * (side > 0 ? pound : 1 - pound);
      shoulder.rotation.set(
        pose.lean * 0.7 * pose.run + mine * 1.15 * pose.run + pose.raise * 2.65 + pose.reach * 2.35 + pose.beat * 0.75,
        0, side * (0.16 + pose.raise * 0.42 + pose.reach * 0.12 + breath) - side * pose.beat * 0.35);
      elbow.rotation.set(0.3 + 0.55 * pose.run - pose.raise * 0.15 + pose.beat * 1.35 + beat * 0.45, 0,
        -side * pose.beat * 0.7);
    }
    for (const { hip, knee, side } of legs) {
      const mine = Math.sin(stride + (side > 0 ? 0 : Math.PI));
      const squat = pose.drop * (1 - pose.flat);
      hip.rotation.set(mine * 1.0 * pose.run + squat * 1.9 - pose.reach * 0.8 * (1 - pose.flat) - pose.flat * 1.4, 0,
        side * (0.06 + squat * 0.35));
      knee.rotation.x = -(0.15 + Math.max(0, -Math.cos(stride + (side > 0 ? 0 : Math.PI))) * 1.2 * pose.run
        + squat * 2.3);
    }
    // The eyes flare as it winds up
    glow.emissiveIntensity = 3 + 5 * pose.raise;

    // Snow off its feet, and a great deal of it when it lands on its face
    const foot = Math.floor(stride / Math.PI);
    if (foot !== step && pose.run > 0.5) {
      step = foot;
      spray.burst(root.position, 0, rider.vel.z * 0.2, 6, 0.7);
      on.step?.(s);
    }
    if (phase === 'sprawled' && s.clock < 0.3 && dt > 0) {
      spray.burst(root.position, rider.vel.x * 0.4, rider.vel.z * 0.4, 9, 1.6);
    }
    return s;
  }

  function reset(z) {
    hunt.reset(z);
    howled = null;
    root.visible = false;
    for (const key in pose) pose[key] = WANT.waiting[key];
  }

  return { group: root, state: s, update, reset };
}
