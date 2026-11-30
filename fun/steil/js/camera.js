/* The chase camera: the one view of the game, filmed as a follow rider would
   film it from five metres back.

   It trails the direction the bike is travelling, not the way the frame
   points, so a skid or a whip is seen from behind the motion and reads as
   one. It looks at the ground some metres ahead of the rider, on the trail,
   so a corner or a landing is on screen before the bike reaches it. And it
   stands on the hill itself: its height is taken from the ground under it,
   which is what tips the view down a steep pitch and holds it steady while
   the bike works over rollers.

   Everything that moves is a critically damped spring, damped against a
   smoothed copy of its target's own speed. Such a spring follows a steady
   descent with no lag at all, yet takes a sudden change of speed (a landing,
   a dead stop against a tree) as a gentle one. The springs are stepped in
   slices of at most CAMERA.substep with their targets interpolated across the
   frame, which is what makes a 30 Hz frame and a 120 Hz frame film the same
   shot; nothing in `createChase` knows three.js, so tests/camera-check.mjs
   runs it in Node. */
import { CAMERA, RENDER } from './config.js';

const TAU = Math.PI * 2;
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => a + (b - a) * t;
const wrap = (a) => a - TAU * Math.round(a / TAU);
// Two sines that never line up: smooth, bounded by one, and repeatable.
const wobble = (p) => 0.6 * Math.sin(p) + 0.4 * Math.sin(2.31 * p + 1.7);

// Seconds over which the speed that sets the boom length and the lens is smoothed.
const SPEED_TIME = 0.5;
/* And its rate of change: about as long as the springs take to build up the
   lag that rate is used to cancel, so a sudden stop does not jerk the boom. */
const SURGE_TIME = 0.3;

/* world = { height(x, z) → y, trail?(s, out) → { x, z, tx, tz, lx, lz, halfWidth },
             solids?: { query(x, y, z, r, out) → n } }
   The returned pose is one reused object: where the lens is (x, y, z), what
   it looks at (tx, ty, tz), `roll` about the view axis (positive tips the top
   of the frame left), `widen` in degrees to add to the lens, three small
   shake angles, the spot on the ground ahead that it keeps in sight (look*)
   and the distance to the rider. */
export function createChase(C, world) {
  const pose = {
    x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, roll: 0, widen: 0,
    shakeX: 0, shakeY: 0, shakeZ: 0, lookX: 0, lookY: 0, lookZ: 0, distance: 0,
  };
  // Six sprung axes: the lens x, y, z, then the aim x, y, z.
  const at = new Float64Array(6);
  const rate = new Float64Array(6);
  const feed = new Float64Array(6);
  const goal = new Float64Array(6);
  const was = new Float64Array(6);
  const pull = new Float64Array(6);
  const stiff = new Float64Array(6);
  const here = {};
  const ahead = {};
  const hits = new Float32Array(8 * 5);

  let epoch = -1;
  let yaw = 0, yawRate = 0;      // the heading the boom trails behind
  let course = 0;                // the heading the bike is travelling on
  let orbit = 1;                 // which way a crash is circled
  let speed = 0;
  let surge = 0;                 // how fast `speed` is changing (m/s²)
  let crash = 0;                 // 0 riding … 1 watching the rider fall
  let lift = 0, need = 0;        // metres the lens is raised to see over the ground, and wants to be
  let roll = 0;
  let trauma = 0;
  let clock = 0;
  let shot = 0;                  // 0 chase; ±1 the title screen's side-on shot, left or right
  let nextSide = 1;
  let shotClock = 0;
  let airborne = false;
  let fallX = 0, fallY = 0, fallZ = 0;
  let sx = 0, sy = 0, sz = 0;    // what is being filmed: the bike, or in a crash the rider

  /* How far a lens at `a` must rise to see `b` over the ground between them.
     Five samples, two to three metres apart, find a crest, a berm or the lip
     of a drop; the one nearest `b` is a sixth of the way back because closer
     than that a few centimetres of ground would ask for metres of lift. */
  function rise(ax, ay, az, bx, by, bz) {
    let most = 0;
    for (let i = 1; i <= 5; i++) {
      const t = i / 6;
      const over = world.height(mix(ax, bx, t), mix(az, bz, t)) + C.sightMargin - mix(ay, by, t);
      if (over > most * (1 - t)) most = over / (1 - t);
    }
    return most;
  }

  /* Where the lens and the aim should be for this snapshot, written to `goal`. */
  function goals(snap) {
    const c = crash * crash * (3 - 2 * crash);
    /* Until the ragdoll is wired in, a crashed snapshot carries no bodies
       (every quaternion zero); the tumbling bike is then all there is to film. */
    const body = snap.ragdoll;
    const thrown = c > 0 && (body[10] !== 0 || body[11] !== 0 || body[12] !== 0 || body[13] !== 0);
    sx = thrown ? mix(snap.px, body[7], c) : snap.px;
    sy = thrown ? mix(snap.py, body[8], c) : snap.py;
    sz = thrown ? mix(snap.pz, body[9], c) : snap.pz;

    /* A spring damped against a lagging copy of its target's speed trails a
       braking bike by surge·(1 + 2·follow·feedTime)/follow², and would close
       in on the rider and then back off once the bike stood still; the boom
       is lengthened by as much as it will lose, so the framing holds. */
    const lag = Math.max(-C.lagMax, Math.min(C.lagMax, -surge * (1 + 2 * C.follow * C.feedTime) / (C.follow * C.follow)));
    let back = mix(C.back + C.backPull * sat(speed / C.speedRef) + lag, C.crash.back, c)
      * (1 - C.closeIn * sat(lift / C.liftMax));
    let side = 0;
    let height = mix(C.height, C.crash.height, c);
    let look = Math.min(C.lookMax, C.lookBase + C.lookTime * speed) * (1 - c);
    if (shot !== 0) {
      back = -C.attract.ahead;
      side = shot * C.attract.side;
      height = C.attract.height;
      look = C.attract.look;
    }

    // Behind along the lagging heading; left of it is (cos, −sin).
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    let gx = sx - sin * back + cos * side;
    let gz = sz - cos * back - sin * side;
    if (world.solids) {
      /* The target is steered round a trunk or a wall as it is now and as it
         will be solidLead seconds on, so the spring has that long to carry the
         lens past instead of into it. */
      for (let lead = 0; lead <= 1; lead++) {
        const n = world.solids.query(gx + feed[0] * C.solidLead * lead, sy + height,
          gz + feed[2] * C.solidLead * lead, C.solidRadius, hits);
        for (let i = 0; i < n; i++) {
          gx += hits[i * 5] * hits[i * 5 + 2];
          gz += hits[i * 5 + 1] * hits[i * 5 + 2];
        }
      }
    }
    let gy = world.height(gx, gz) + height;
    if (shot === 0) {
      gy = Math.max(gy, sy + C.riderAbove, world.height(at[0], at[2]) + C.softClearance);
    }

    /* The look point: where the rider will be in a moment, on the ground.
       Along the velocity, bent toward the trail's own line. */
    const hx = Math.sin(course), hz = Math.cos(course);
    let lx = sx + hx * look, lz = sz + hz * look;
    if (shot === 0 && c < 1 && world.trail) {
      world.trail(snap.s, here);
      // Only a rider on the trail and riding down it is going where it goes.
      const share = C.trailShare * sat((hx * here.tx + hz * here.tz - 0.3) / 0.4)
        * sat(1 - (Math.abs(snap.d) - here.halfWidth) / C.trailReach);
      if (share > 0) {
        world.trail(snap.s + look, ahead);
        const d = Math.max(-ahead.halfWidth, Math.min(ahead.halfWidth, snap.d));
        lx += (ahead.x + ahead.lx * d - lx) * share;
        lz += (ahead.z + ahead.lz * d - lz) * share;
      }
    }
    const ly = world.height(lx, lz) + C.aimHeight;
    /* The lens is pointed past the rider along the boom, at the look point's
       height, and only aimTurn of the way round toward the look point itself:
       pointed straight at it, the frame would lead the bike through a corner
       and push it to the outside. The side-on shot looks at the rider. */
    let ax = mix(sx + sin * look, lx, C.aimTurn), az = mix(sz + cos * look, lz, C.aimTurn);
    let ay = shot !== 0 ? sy + C.aimHeight : ly;
    if (thrown) {
      /* Part of the way toward the bike, so a bike lying near the rider shares
         the frame, but never by more than bikeShare × bikeReach: the rider is
         the story, and a bike that cartwheels off down the hill, or is left
         behind as the rider is thrown, is let go rather than followed. */
      const bx = snap.px - body[7], by = snap.py - body[8], bz = snap.pz - body[9];
      const gap = Math.sqrt(bx * bx + by * by + bz * bz);
      const share = C.crash.bikeShare * Math.min(1, C.crash.bikeReach / Math.max(gap, 1e-6));
      ax = mix(ax, sx + bx * share, c);
      ay = mix(ay, sy + by * share, c);
      az = mix(az, sz + bz * share, c);
    }

    /* Taken from the target, not from where the lens is: a lift measured
       from the lens would fall away as the lens rose, and hunt. */
    need = rise(gx, gy, gz, sx, sy + C.sightUp, sz);
    if (shot === 0) need = Math.max(need, rise(gx, gy, gz, lx, ly, lz));
    need = Math.min(C.liftMax, need);

    goal[0] = gx; goal[1] = gy + lift; goal[2] = gz;
    goal[3] = ax; goal[4] = ay; goal[5] = az;
    pose.lookX = lx; pose.lookY = ly; pose.lookZ = lz;
  }

  /* Puts the camera on its target at once, moving with the bike: a respawn
     or a cut, where easing in from the old place would sweep across the hill. */
  function place(snap) {
    yaw = course;
    yawRate = 0;
    surge = 0;
    lift = need = 0;
    // Its own soft floor is measured where the lens will be, not where it was.
    at[0] = snap.px - Math.sin(yaw) * C.back;
    at[2] = snap.pz - Math.cos(yaw) * C.back;
    goals(snap);
    lift = need;
    goal[1] += lift;
    for (let i = 0; i < 6; i++) {
      at[i] = was[i] = goal[i];
      rate[i] = feed[i] = i % 3 === 0 ? snap.vx : i % 3 === 1 ? snap.vy : snap.vz;
    }
    settle();
    expose(snap, false);
  }

  /* The heading to trail: the way the bike is travelling, giving way below
     headingSpeed to the way it points, as the velocity's direction turns to
     noise (a bike standing in the gate has only a nose). On the ground a bike
     moving more than a right angle off its nose is rolling backwards, not
     riding that way, and is still filmed from behind; in the air a 180 is not
     a reason to swing round. */
  function heading(snap) {
    const facing = Math.atan2(2 * (snap.qx * snap.qz + snap.qw * snap.qy), 1 - 2 * (snap.qx * snap.qx + snap.qy * snap.qy));
    const ground = Math.hypot(snap.vx, snap.vz);
    if (ground === 0) return facing;
    const off = wrap(Math.atan2(snap.vx, snap.vz) - facing);
    let share = sat(ground / C.headingSpeed);
    if (snap.mode === 0) share *= sat((Math.cos(off) + 0.1) / 0.4);
    return facing + off * share;
  }

  function reset(snap) {
    epoch = snap.epoch;
    course = heading(snap);
    orbit = snap.d < 0 ? -1 : 1;
    speed = snap.speed;
    crash = snap.mode === 2 ? 1 : 0;
    roll = 0;
    trauma = 0;
    shot = 0;
    shotClock = 0;
    airborne = false;
    place(snap);
  }

  /* The two things the springs may not do, whatever they were asked. */
  function settle() {
    if (world.solids) {
      const n = world.solids.query(at[0], at[1], at[2], C.solidRadius * 0.5, hits);
      for (let i = 0; i < n; i++) {
        const nx = hits[i * 5], nz = hits[i * 5 + 1];
        at[0] += nx * hits[i * 5 + 2];
        at[2] += nz * hits[i * 5 + 2];
        const into = rate[0] * nx + rate[2] * nz;
        if (into < 0) {
          rate[0] -= into * nx;
          rate[2] -= into * nz;
        }
      }
    }
    const floor = world.height(at[0], at[2]) + C.clearance;
    if (at[1] < floor) {
      at[1] = floor;
      if (rate[1] < 0) rate[1] = 0;
    }
  }

  function limit(i) {
    const size = Math.sqrt(pull[i] * pull[i] + pull[i + 1] * pull[i + 1] + pull[i + 2] * pull[i + 2]);
    if (size > C.maxAccel) {
      const scale = C.maxAccel / size;
      pull[i] *= scale;
      pull[i + 1] *= scale;
      pull[i + 2] *= scale;
    }
  }

  function advance(snap, dt, mode, reducedMotion) {
    clock += dt;
    if (mode === 'attract') {
      shotClock += dt;
      if (shotClock >= C.attract.period) {
        shotClock = 0;
        shot = shot === 0 ? nextSide : 0;
        if (shot !== 0) nextSide = -nextSide;
        place(snap);
      }
    } else if (shot !== 0) {
      shot = 0;
      shotClock = 0;
      place(snap);
    }

    crash = sat(crash + (snap.mode === 2 ? dt : -dt) / C.crash.blend);
    const change = (snap.speed - speed) * (1 - Math.exp(-dt / SPEED_TIME));
    speed += change;
    // A tumbling bike's speed says nothing about how the boom lags.
    surge += ((snap.mode === 2 ? 0 : change / dt) - surge) * (1 - Math.exp(-dt / SURGE_TIME));

    const courseWas = course;
    if (snap.mode === 2) {
      /* A tumbling bike has no heading worth trailing; drift round the fall
         instead, unless less motion was asked for. */
      if (!reducedMotion) course += orbit * C.crash.orbit * dt;
    } else {
      course = courseWas + wrap(heading(snap) - courseWas);
      // Circling toward the trail's centre keeps the lens out of the trees beside it.
      orbit = snap.d < 0 ? -1 : 1;
    }
    const turn = wrap(course - courseWas);

    const n = Math.ceil(dt / C.substep - 1e-9);
    const h = dt / n;
    for (let k = 1; k <= n; k++) {
      const error = wrap(yaw - (courseWas + turn * k / n));
      yawRate += (-C.yawFollow * C.yawFollow * error - 2 * C.yawFollow * yawRate) * h;
      yaw += yawRate * h;
    }

    /* The sight line is lost in a step, as the look point passes a lip; the
       lift it asks for is eased in so the camera cranes up rather than jumps. */
    lift += (need - lift) * (1 - Math.exp(-C.liftRate * dt));
    was.set(goal);
    goals(snap);
    const c = crash * crash * (3 - 2 * crash);
    stiff[0] = stiff[2] = mix(C.follow, C.crash.follow, c);
    stiff[1] = C.followV;
    stiff[3] = stiff[5] = C.aimFollow;
    stiff[4] = C.aimFollowV;
    const feedH = 1 - Math.exp(-h / C.feedTime);
    const feedV = 1 - Math.exp(-h / C.feedTimeV);
    for (let k = 1; k <= n; k++) {
      for (let i = 0; i < 6; i++) {
        const step = goal[i] - was[i];
        feed[i] += (step / dt - feed[i]) * (i % 3 === 1 ? feedV : feedH);
        pull[i] = -stiff[i] * stiff[i] * (at[i] - was[i] - step * k / n) - 2 * stiff[i] * (rate[i] - feed[i]);
      }
      limit(0);
      limit(3);
      for (let i = 0; i < 6; i++) {
        rate[i] += pull[i] * h;
        at[i] += rate[i] * h;
      }
    }
    settle();

    /* A landing shakes the frame by how fast the bike met the ground: its
       velocity from the last frame in the air against the normal it landed on. */
    if (snap.mode === 1) {
      airborne = snap.airTime > C.shake.minAir;
      fallX = snap.vx; fallY = snap.vy; fallZ = snap.vz;
    } else {
      if (airborne && snap.mode === 0) {
        shake(-(fallX * snap.nx + fallY * snap.ny + fallZ * snap.nz) / C.shake.landSpeed);
      }
      airborne = false;
    }
    trauma = Math.max(0, trauma - C.shake.decay * dt);

    const lean = Math.max(-C.rollMax, Math.min(C.rollMax, snap.lean * C.rollShare)) * (1 - c);
    roll += (lean - roll) * (1 - Math.exp(-C.rollRate * dt));
  }

  function expose(snap, reducedMotion) {
    pose.x = at[0]; pose.y = at[1]; pose.z = at[2];
    pose.tx = at[3]; pose.ty = at[4]; pose.tz = at[5];
    // Someone who asked for less motion gets a level horizon, a still frame and a steady lens.
    const still = reducedMotion ? 0 : 1;
    pose.widen = shot !== 0 ? 0 : still * C.fovGain * sat(speed / C.speedRef);
    pose.distance = Math.hypot(at[0] - sx, at[1] - sy, at[2] - sz);
    const jolt = still * trauma * trauma * C.shake.angle;
    const buzz = snap.mode !== 0 ? 0
      : still * C.vibration * C.rough[snap.surfaceF] * sat(snap.speed / C.speedRef) * snap.contactF;
    const p = clock * C.shake.rate;
    pose.roll = still * roll;
    pose.shakeX = jolt * wobble(p) + buzz * wobble(p * 2.9 + 40);
    pose.shakeY = 0.6 * jolt * wobble(p * 1.13 + 17) + 0.5 * buzz * wobble(p * 3.3 + 9);
    pose.shakeZ = 0.8 * jolt * wobble(p * 0.87 + 31);
    return pose;
  }

  /* mode is main's game mode; only 'attract' changes anything here. A frame
     with dt = 0 (paused, or a still for the tests) moves nothing. */
  function update(snap, dt, mode, reducedMotion) {
    /* Every spring feeds on its own past, so one bad number would leave the
       camera NaN until the next respawn; such a frame holds the last shot. */
    const r = snap.ragdoll;
    if (!Number.isFinite(snap.px + snap.py + snap.pz + snap.vx + snap.vy + snap.vz + snap.speed
      + snap.qx + snap.qy + snap.qz + snap.qw + snap.lean + snap.s + snap.d + snap.airTime
      + snap.nx + snap.ny + snap.nz + snap.contactF + r[7] + r[8] + r[9])) return pose;
    if (snap.epoch !== epoch) reset(snap);
    if (dt > 0) advance(snap, dt, mode, reducedMotion);
    return expose(snap, reducedMotion);
  }

  function shake(amount) {
    if (amount > 0) trauma = Math.min(1, trauma + amount);
  }

  return { reset, update, shake, pose };
}

export function createCamera(THREE, ctx, { solids } = {}) {
  const { camera, track, ground } = ctx;
  // One hint for every height the camera asks for: they are all within a few metres of the bike.
  const hint = { s: 0 };
  const chase = createChase(CAMERA, {
    height: (x, z) => ground.height(x, z, hint),
    trail: track.frameAt,
    solids,
  });

  function apply(pose) {
    camera.position.set(pose.x, pose.y, pose.z);
    camera.lookAt(pose.tx, pose.ty, pose.tz);
    camera.rotateZ(pose.roll + pose.shakeZ);
    camera.rotateX(pose.shakeX);
    camera.rotateY(pose.shakeY);
    const fov = RENDER.fov + pose.widen;
    if (Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    // The modules after this one in the frame cull and fog against the lens.
    camera.updateMatrixWorld();
  }

  function update(frame) {
    hint.s = frame.snap.s;
    apply(chase.update(frame.snap, frame.dt, frame.mode, frame.reducedMotion));
  }

  function reset(snap) {
    hint.s = snap.s;
    chase.reset(snap);
    apply(chase.pose);
  }

  /* `distance` is from the lens to what it films (the rider's torso in a
     crash), for post.setFocus. */
  return {
    ready: Promise.resolve(), update, reset, shake: chase.shake,
    get distance() { return chase.pose.distance; },
  };
}
