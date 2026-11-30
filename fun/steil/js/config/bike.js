/* The bike and its rider as a machine: masses, springs, tyres, drivetrain,
   brakes, and the reflexes a skilled rider has without thinking. Read by
   bike.js; `geom` is also read by rig.js and copied by tools/blender/bike.py. */
export const BIKE = {
  /* The stiffest thing in the model is the 10 kg frame on two 100 kN/m
     tyres (141 rad/s). At 240 Hz that is 0.6 rad per step, which the
     implicit springs take without ringing; at 120 Hz it does not settle. */
  dt: 1 / 240,
  gravity: 9.81,

  /* A 20-inch race BMX, in frame space: origin at the bottom bracket, +x
     left, +y up, +z forward. FORK space has its origin at the lower headset
     point and +y up the steering axis. The physics, the rider's inverse
     kinematics and tools/blender/bike.py (which holds a copy and writes it
     into the model) all read these numbers, so the wheels the simulation
     rolls are the wheels that are drawn. */
  geom: {
    wheelRadius: 0.255,
    bbHeight: 0.295,
    // 375 mm chainstays put the rear axle 40 mm below the bottom bracket.
    rearAxle: [-0.040, -0.373],
    // Wheelbase 0.985 m, 74 degree head angle, 30 mm fork offset.
    headset: [0.274, 0.491],
    headAngle: 0.2793,
    forkAxle: [-0.335, 0.030],
    // Left grip of 740 mm bars with an 8 inch rise.
    grip: [0.33, 0.355, 0.02],
    crankL: 0.175,
    pedalQ: 0.13,
    seat: [0.36, -0.20],
  },

  mass: {
    frame: 10,
    rider: 75,
    /* [y, z] of the frame's centre of mass. It sits under the rider on
       purpose: a leg push then lifts both wheels together and does not pitch
       the bike. 0.0309 m ahead of the bottom bracket is where 41% of the
       weight rests on the front wheel. */
    frameCom: [0.20, 0.0309],
    /* Pitch, yaw, roll (kg·m²) about the frame's centre of mass. They include
       the rider's own rotational inertia: the rider is a point, but a body
       that turns with the bike. */
    inertia: [12, 3.5, 9],
    wheelInertia: 0.06,
  },

  rider: {
    /* [y, z] of the rider's centre of mass in the attack position. With the
       frame this puts the combined centre of mass 0.97 m above the ground. */
    neutral: [0.74, 0.0309],
    // Legs and arms as three springs in frame space: stiffness (N/m), damping (N·s/m).
    up: { k: 14000, compress: 1250, rebound: 1900 },
    fore: { k: 20000, c: 1700 },
    side: { k: 60000, c: 2500 },
    /* How far the hips can sink below the attack position before the legs
       are folded flat (knees to the chest), and how hard that stop is. */
    travel: 0.35,
    stop: 40000,
    /* A rider on flat pedals can lift the bike with the bars and by scooping
       the pedals, but only by about their own weight. */
    pull: 1.0,
    // How far and how fast the hips move for the shift control.
    shift: 0.12,
    shiftRate: 1.0,
  },

  tyre: {
    k: 100000,
    c: 400,
    /* Deflection at which the rim meets the ground. Past it there is no more
       spring, and at `project` the wheel is simply held out of the ground. */
    rim: 0.045,
    project: 0.08,
    // 8 g on the whole 85 kg, per wheel.
    maxLoad: 8 * 85 * 9.81,
    relaxation: 0.12,
    /* Side force per radian the wheel leans against the ground, as a share
       of load. Measured tyres give 0.43–0.86; at 0.8, a third of a deep
       lean's side force is camber, and a front tyre near its limit then has
       too little slip angle left for the rider to feel it go. */
    camber: 0.5,
    /* Slip (in units of mu/ca) where the tyre starts and finishes letting go
       toward its sliding friction. */
    slide: [2.5, 5],
    /* Half-angle between neighbouring ground probes on the lower arc of a
       wheel. Five probes then cover ±56°, enough to meet a ledge with the
       front of the tyre instead of its bottom. */
    arcStep: 0.49,
    /* Pitch (rad) of the frame-down direction away from straight down past
       which the arc turns toward straight down: 30° keeps a 40% slope's
       contact on frame-down and a wheel on a ledge's edge inside the arc. */
    arcFollow: 0.52,
  },

  aero: {
    // Air at 2000 m.
    rho: 1.007,
    // Drag area in the attack crouch, and sat up on the brakes.
    cda: 0.40,
    cdaBraking: 0.55,
  },

  drive: {
    ratio: 44 / 16,
    torque: 160,
    /* Cadence where the legs give no more torque (rad/s): 187 rpm, which on
       this gear and wheel is 13.7 m/s. */
    cadenceMax: 19.54,
    // Past this lean against the ground the inside pedal would strike it.
    strikeLean: 0.44,
    // How quickly idle cranks catch the freewheel, and coast down (rad/s²).
    catchUp: 60,
    coastDown: 12,
  },

  brake: {
    /* Full brake asks for this share of the force that would lift the rear
       wheel, split between the wheels by the load each carries. */
    pitchLimit: 0.85,
    // Share of the brake force the front wheel may take: 0 leaves a rear brake only.
    front: 1,
    /* Assisted keeps each tyre this far inside its friction circle, cornering
       first. */
    circle: 0.9,
    /* ... and never lets brake or chain take more than this share of a
       tyre's grip, so that a side force it did not see coming still has
       half the tyre to work with. Holding on a 40% chute of scree
       (mu 0.5) needs 0.8 of its grip. */
    along: 0.85,
    /* Assisted slides the hips back by up to this much, in proportion to
       brake × slope, which is what lets full brake hold on a 40% chute. */
    shiftBack: 0.15,
    shiftSlope: 0.30,
    // Seconds for a hand to close the lever fully.
    squeeze: 0.12,
    /* Share of the rear's grip Assisted lets a corner and the brakes share
       between them; the rest is held back for a lean that runs on. At 0.9
       a 15° lean braked on a 30% grass slope washes out. */
    corner: 0.75,
    // Share of the brakes Assisted keeps at full lean.
    leaned: 0.1,
  },

  lean: {
    /* Share of the front tyre's grip a full steer input asks for. Sim asks
       for all of it, so holding a key at speed lets go. */
    grip: { assisted: 0.8, sim: 1.0 },
    // Tightest turn a full input asks for at low speed (m).
    minRadius: 3,
    /* The lean target closes on the input at `follow` (1/s), never faster
       than these rates (rad/s) at 8 and 20 m/s. */
    follow: 5,
    rate: [1.6, 0.9],
    /* Tilting the bike means driving the tyre line sideways under it, on a
       path tighter (or wider) than the corner. These are the shares of the
       grip the target may use for that: to start a lean from upright, and,
       of what the corner leaves spare, to stop a lean or lift the bike out
       of one; and the least stopping (rad/s²) however little is spare. */
    startShare: 0.5,
    stopShare: 0.8,
    stopMin: 0.6,
    usable: 0.9,
    leash: 0.3,
    startRatio: 1.5,
    settle: 20,
    /* Stiffness (1/s²), damping (1/s) and slow correction (1/s³, up to
       trimMax rad/s²) of the steering that holds the target. */
    kp: 30,
    kd: 10,
    ki: 20,
    trimMax: 4,
    /* Bar limits: angle (rad), rate (rad/s), and the margin over the angle a
       grip-limited corner needs, as a factor plus a share of the slip angle
       mu/ca. */
    steerMax: 0.61,
    steerRate: 3,
    steerMargin: 1.3,
    steerSlack: 0.3,
  },

  low: {
    /* Below `dab` m/s a foot is down and holds the bike upright; by `ride`
       m/s balance comes from steering alone. */
    dab: 1.5,
    ride: 4,
    /* Three times the 834 N·m/rad with which bike and rider topple, and
       about critical damping for their 89 kg·m² about the tyre line. */
    stiffness: 2500,
    damping: 900,
    // No controller divides by a speed below this.
    minSpeed: 2.5,
  },

  hop: {
    // Hips drop this far while the button is held, and rise this far on release (m).
    crouch: 0.15,
    extend: 0.18,
    crouchRate: 1.5,
    pushRate: 6,
    /* How fast (m/s²) Assisted lets the hips start sinking when leaned
       further than `gentleLean` (rad): at 2.5 the tyres lose a fifth of
       their load at most, which a turn at Assisted's lean share survives. */
    crouchAccel: 2.5,
    gentleLean: 0.2,
    // Share of the lean target's grip Assisted keeps while a hop is held or pushed.
    leanShare: 0.75,
    /* A hold shorter than `tap` (s) is a pump instead: the hips rise at
       `pressRate` (m/s) with at most `press` body weights. */
    tap: 0.2,
    pressRate: 1,
    press: 1.8,
    // Seconds of hold for a full-strength hop.
    full: 0.35,
    // Peak leg force of a full hop, in body weights.
    push: 2.5,
    /* How far (m) and how fast (m/s) the bike is pulled up under the rider
       once it is off the ground: knees to the chest. */
    tuck: 0.35,
    tuckRate: 3,
    // Seconds after the push with the wheels still down that make it a pump, and how fast the legs relax after one (m/s).
    pumpTime: 0.15,
    relaxRate: 0.6,
  },

  air: {
    // What a rider can do to the bike's attitude in the air: rad/s², and rad per flight.
    accel: 1.5,
    budget: 0.3,
    /* Assisted steers the attitude toward the landing with the same means,
       and lets go of the lip once the bike is turning nose-down as fast as
       its flight path will. */
    reflexSpeed: 4,
    // How far (rad) a held shift tilts the attitude Assisted aims for in the air.
    style: 0.15,
    limp: 0.1,
    margin: 0.1,
    /* How far (m) the flight path must rise clear of the ground ahead
       before a front wheel in the air counts as off a lip: a rock skipped
       at 7 m/s lifts it 4 cm at most, a 20° table at 9 m/s 3 cm in its first 40 ms. */
    lift: 0.03,
    // Seconds off the ground before it counts as a jump.
    launch: 0.08,
  },

  crash: {
    // Landing speed into the ground (m/s): clean below, heavy, bottom-out, crash above.
    land: [2.5, 4.5, 6.5],
    // A bottom-out is survived inside these pitch, yaw and roll errors (rad).
    landPitch: 0.26,
    landYaw: 0.35,
    landRoll: 0.26,
    // Front tyre saturated this long (s) while the lean runs away by `washLean`; or `washMax` at any time.
    washTime: 0.15,
    washLean: 0.21,
    washMax: 0.44,
    // Angle between heading and travel past which a slide cannot be caught.
    slide: 0.61,
    // Nose-down with the front wheel on the ground, nose-up with the rear.
    overBars: 0.96,
    loopOut: 1.31,
    // Lean against the ground at which the rider is lying on it.
    down: 1.13,
    // Nothing below this speed counts as a washout or a slide.
    minSpeed: 2,
    // Speed into a tree or rock that cannot be shrugged off.
    solid: 3,
  },

  tumble: {
    friction: 0.6,
    restitution: 0.2,
  },
};
