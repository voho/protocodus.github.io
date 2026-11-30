/* The crash: what the rider's body and the riderless bike are made of once
   they part company. Read by ragdoll.js. Masses and joint ranges are those of
   a person, so the tumble looks like one. */
export const RAGDOLL = {
  gravity: 9.81,

  /* Body mass, and the share of it in each segment (de Leva 1996, male). His
     trunk is split at the waist joint: the pelvis body takes the lower trunk
     and a third of the abdomen, the torso the rest. Limb shares are for one
     limb. The helmet rides on the head. */
  mass: 75,
  helmet: 1.2,
  share: {
    pelvis: 0.161, torso: 0.274, head: 0.0694,
    upperArm: 0.0271, foreArm: 0.0162, hand: 0.0061,
    thigh: 0.1416, shin: 0.0433, foot: 0.0137,
  },
  /* Where along a limb its centre of mass sits, from the joint nearer the
     trunk (de Leva 1996). */
  balance: { upperArm: 0.577, foreArm: 0.457, thigh: 0.41, shin: 0.446 },

  /* Flesh, as collision radii (m) around the skeleton; the head is the
     helmet shell. These also size the inertia of each segment. */
  radius: {
    pelvis: 0.115, torso: 0.125, head: 0.135,
    upperArm: 0.048, foreArm: 0.04, hand: 0.045,
    thigh: 0.075, shin: 0.052, foot: 0.045,
  },
  // [y, z] of the helmet's centre above the neck joint, in head space.
  headCentre: [0.11, 0.02],
  // Heel behind the ankle and toe ahead of the ball of the foot (m).
  heel: 0.05,
  toe: 0.05,

  /* How far each joint moves (rad). A ball joint swings inside an ellipse
     around its reference direction (see JOINTS in ragdoll.js) and twists
     about the bone; a hinge has one range.

       waist     reference 25° forward: 75° of flexion, 25° of extension,
                 35° to either side, 35° of twist
       neck      60° of nodding either way (a rider in the crouch already
                 has the head tipped back 50° to look ahead), 45° to the
                 side, 70° of twist
       shoulder  100° around a line forward, outward and a little down, which
                 stops the arm 30° behind the back and 10° short of straight
                 up; 80° of twist
       elbow     straight to 145° of flexion, never backwards
       wrist     60° any way; 80° of twist stands in for the forearm's
       hip       reference 55° of flexion and 12° of abduction: 10° of
                 extension to 120° of flexion, 26° inward to 50° outward;
                 40° of twist
       knee      straight to 150° of flexion, never backwards
       ankle     25° toes-up to 45° toes-down; its axis may tip 20° out of
                 line, which is the foot rolling in or out and the shin
                 turning above it (a rider's knees point a little outward of
                 feet that sit square on the pedals) */
  joints: {
    waist: { swing: [0.87, 0.61], twist: [-0.61, 0.61], tone: 200, damping: 25 },
    neck: { swing: [1.05, 0.79], twist: [-1.22, 1.22], tone: 25, damping: 25 },
    shoulder: { swing: [1.75, 1.75], twist: [-1.40, 1.40] },
    elbow: { hinge: [-2.53, 0] },
    wrist: { swing: [1.05, 1.05], twist: [-1.40, 1.40] },
    hip: { swing: [0.66, 1.13], twist: [-0.70, 0.70] },
    knee: { hinge: [-2.62, 0] },
    ankle: { hinge: [-0.44, 0.79], slop: 0.35 },
  },

  /* Muscles. Relative rotation at every joint dies away at `damping` (1/s),
     so limbs swing once and settle instead of whipping; a joint's own
     `damping` above overrides it. The trunk and neck also keep a lasting
     `tone` (N·m/rad) toward the middle of their range, as even a limp body
     does: without it a waist or neck is a free hinge that folds at 50 rad/s
     into its stop and reads as a rag. For the first `tenseTime` seconds the
     rider is still braced: a spring of `tense` N·m/rad holds each joint
     toward the pose it left the bike in, fading linearly to nothing. */
  damping: 7,
  tense: 90,
  tenseTime: 0.4,
  /* The riding pose comes from inverse kinematics and may leave joints a few
     millimetres apart or a little past a limit. That error is taken out over
     this long, not in one step, which would be a visible twitch. */
  settleTime: 0.1,

  /* No segment turns more easily about any axis than a body whose mass sat
     `gyration` metres from it. A forearm about its own length is ten times
     lighter than that, and the joints, which cannot stop it spinning there,
     would otherwise wring it at hundreds of rad/s. */
  gyration: 0.08,
  /* A step is cut into pieces (at most `maxPieces`) so that nothing closes
     on the ground or a solid by more than `stride` metres, and no limb turns
     more than `turn` radians, in one piece: one pass of the solver cannot
     take back more than that without bending a joint past its limit. In the
     air and lying down one piece is all there is. */
  stride: 0.008,
  turn: 0.06,
  maxPieces: 16,

  /* Ground contact. Friction is the surface's own (surfaces.js): `mu` to
     start sliding, `muSlide` while sliding. A body bounces a little off a
     hard hit and not at all below `bounceSpeed`, which is what stops a
     lying body from chattering. */
  restitution: 0.1,
  bounceSpeed: 1.0,
  // Trees, rocks and walls have no surface entry.
  solidMu: 0.6,
  // A collider found already inside the ground is eased out at this speed (m/s).
  pushSpeed: 2,
  /* A body is soft and does not roll like a ball: turning in contact with
     the ground decays at `roll` (1/s). Below `creepSpeed` what is left of a
     slide decays at `creep` (1/s); 0.15 m/s × 4/s is far less than the
     1.4 m/s² with which a body slides on 60% scree, so that one keeps going. */
  roll: 4,
  creep: 4,
  creepSpeed: 0.15,

  // Everything slower than this (m/s, rad/s) for `restTime` seconds is lying still.
  restSpeed: 0.15,
  restSpin: 1.2,
  restTime: 0.4,

  // A first touch faster than this (m/s) is reported, at most once per `impactGap` seconds per body.
  impactSpeed: 1.5,
  impactGap: 0.12,

  bike: {
    mass: 10,
    /* [y, z] of the bare bike's centre of mass in frame space and its pitch,
       yaw and roll inertia about it (kg·m²), from the parts as point masses:
       two wheels of 1.7 and 1.5 kg, frame 2.3, fork 0.9, bars and stem 1.2,
       cranks and pedals 1.6, seat 0.5, chain 0.3. (BIKE.mass describes the
       bike with a rider's inertia lumped in, which is not this body.) */
    com: [0.125, 0.12],
    inertia: [1.8, 1.35, 0.57],
    wheelInertia: 0.06,
    // Half the tyre's width: the rim's collision points are spheres this big.
    tyre: 0.025,
    // Points around each rim.
    rimPoints: 12,
    /* A free wheel loses `spinDrag` of its speed per second to its bearings
       plus `spinStop` rad/s², so it runs for about ten seconds and then
       actually stops. */
    spinDrag: 0.15,
    spinStop: 1.2,
    // Friction of cloth and skin on metal and rubber.
    riderMu: 0.4,
  },
};
