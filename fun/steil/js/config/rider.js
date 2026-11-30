/* The rider's body. `skeleton` is read by rig.js and copied by
   tools/blender/rider.py, which writes the same numbers into rider.glb. */
export const RIDER = {
  /* Joint centres and bone lengths of a 1.78 m rider, in metres (flat shoes
     add 0.02 m and the helmet 0.03 m to that). The segments of rider.glb
     were modelled on these, so the bones the inverse kinematics solves end
     where the meshes' joint balls are. Everything is the LEFT side; the
     right is its mirror in x. */
  skeleton: {
    /* Left hip joint in pelvis space: origin midway between the hip joints,
       +x left, +y up the spine, +z ahead. 180 mm between the two joints. */
    hip: [0.090, 0, 0],
    /* [y, z] of the waist pivot in pelvis space, where the torso hinges on
       the pelvis: the middle of the lumbar spine, a little behind the hips. */
    waist: [0.105, -0.010],
    /* Left shoulder joint in torso space (origin at the waist pivot, same
       axes): 370 mm between the joints, 1.47 m above the sole standing. */
    shoulder: [0.185, 0.400, 0.010],
    /* [y, z] of the neck pivot in torso space, where the head turns: the
       base of the neck, 1.54 m above the sole standing. */
    neck: [0.470, 0.020],
    // Shoulder to elbow and elbow to wrist: 18.0% and 14.6% of stature.
    upperArm: 0.320,
    foreArm: 0.260,
    // Hip to knee and knee to ankle: 24.4% of stature each.
    thigh: 0.435,
    shin: 0.435,
    /* The centre of the grip in hand space: origin at the wrist, +x along
       the grip towards the little finger of the left hand, -y to the
       knuckles, +z out of the back of the hand. The palm lies on a 30 mm
       grip 68 mm ahead of the wrist. */
    palm: [0, -0.068, -0.035],
    /* [y, z] in foot space (origin at the ankle, +y up the shin, +z to the
       toes) of the point of the sole that stands over the pedal axle: 95 mm
       under the ankle with the shoe on, 100 mm ahead of it, just behind the
       ball of the foot. */
    sole: [-0.095, 0.100],
  },

  /* How that body rides: the numbers rig.js turns a snapshot into a pose
     with. Lengths in metres, angles in radians, frame space (origin at the
     bottom bracket, +x left, +y up, +z forward). */
  pose: {
    /* Two numbers of bike.glb the rig stands the rider on: the outboard
       direction of the left grip in FORK space (`bike_fork` extras), and
       how far above its axle a pedal's pins end (`bike_pedal` extras).
       tests/models-check.mjs holds them to the file. */
    gripAxis: [0.98033, 0.05138, -0.19056],
    pedalTop: 0.011,

    /* [y, z] of the pelvis (midway between the hip joints) in the attack
       position, which is where the physics' rider offset is zero: standing
       on level pedals, knees bent 45-55 degrees, elbows about 60, hips back
       over the saddle and well clear of it. Its centre of mass, [0.855,
       0.021] (rider.md), is 0.11 m above BIKE.rider.neutral's. */
    hips: [0.86, -0.17],
    /* Metres the hips move per metre the centre of mass does (left, up,
       forward). Hands and feet stay put, so the middle of the body has to
       travel further than the average of it; and the physics' full travel
       (BIKE.rider.travel) has to bring these hips down onto the saddle. */
    follow: [1.0, 1.5, 1.2],
    /* How far from there the hips can be: half-width sideways, [down, up]
       and [back, forward]. Down is onto the saddle, up is legs nearly
       straight, back is over the rear axle, forward is knees at the bars.
       The torso's lean against the bike stops at `lean`. */
    hipsX: 0.12,
    hipsY: [-0.38, 0.12],
    hipsZ: [-0.22, 0.14],
    lean: 0.32,
    // The pelvis never comes nearer the saddle's top than this.
    seatClear: 0.11,
    // Extra drop while the hop is being loaded; the springs do the rest.
    preloadDrop: 0.03,
    // Hips back under braking, on top of what the physics already shifts.
    brakeBack: 0.05,
    /* In the air the rider lets the bike hang: hips up, arms longer, over
       the first `airTime` seconds of the flight. */
    airRise: 0.04,
    airTime: 0.25,

    /* The torso's bend over the pelvis: a rounded lower back. It rounds
       further, by up to `curl`, when a thigh would otherwise fold up
       against the pelvis past `hipFlex`; past that the hips rise, `unfold`
       metres per radian still to lose. */
    back: 0.42,
    curl: 0.50,
    hipFlex: 1.9,
    unfold: 0.3,
    /* How bent the elbows are at rest, which with the hips fixes how far
       forward the back is pitched; deeper while loading a hop, straighter
       when bracing against the brakes or hanging in the air. */
    elbowRest: 1.35,
    elbowPreload: 0.35,
    elbowBrake: 0.30,
    elbowAir: 0.25,
    // The line from hips to shoulders stays between these pitches forward of upright.
    pitch: [0.25, 1.35],
    // The wrist sits this far short of the grip, seen from the side.
    palmReach: 0.06,
    // The pelvis takes this share of the torso's lean; the waist takes the rest.
    pelvisRoll: 0.4,
    /* The shoulders turn this far with the bars, per radian of steer. When
       one hand has further to reach than its arm is long they turn and lean
       toward it, never further about the spine than `twist` nor further
       over than `sway`. */
    shoulderSteer: 0.35,
    twist: 0.60,
    sway: 0.35,
    // Wrists dropped below the line of the forearm.
    wristCock: -0.26,
    /* How far a wrist bends sideways, toward the thumb and toward the little
       finger (elbow inboard and outboard of the hand). Past it the elbow
       comes round instead. */
    wrist: [0.40, 0.62],

    /* Joint bends [least, most] the hips are placed to respect, then the
       [least, most] a limb will go to before it lets go of its target. The
       gap between the two is what lets hands and feet stay exactly on the
       bike while the hips are only nearly where they should be. A straight
       limb is 0; 2.6 is the 150 degrees a knee folds to. */
    elbow: [0.38, 2.30, 0.14, 2.60],
    knee: [0.38, 2.30, 0.14, 2.60],
    /* How many times the trunk is corrected against the limbs, and then
       how many times the hips are moved to suit all four of them. */
    passes: 5,
    settle: 6,
    /* Which way the joints point, for a left limb. Elbows out along the
       grip (the first number), and a little down and back in frame space;
       knees forward and a little out. */
    elbowPole: [1.0, -0.30, -0.35],
    kneePole: [0.22, 0.20, 1.0],
    /* The ankle's range, toes up to toes down from square to the shin.
       Past it the foot tips on the pedal instead. */
    ankle: [-0.40, 0.75],

    // Heels below the pedal axle, and how far the toes dip round the bottom of a pedal stroke.
    heelDrop: 0.12,
    ankling: 0.45,
    /* Below this cadence (rad/s) the drawn cranks ease to level, except
       within `crankBand` of vertical where neither level is the nearer. */
    crankSettle: 2.0,
    crankBand: 0.20,

    /* A foot down: where its sole meets the ground [x out, z ahead of the
       bottom bracket], toes turned out, lifted this high on the way; the
       rider sits at `seated` [y, z] with the hips this far toward the foot. */
    dabFoot: [0.34, 0.06],
    dabToe: 0.35,
    dabLift: 0.05,
    dabSide: 0.03,
    seated: [0.50, -0.17],

    /* The head: looks along the velocity once moving (between these
       speeds, m/s), a little into the turn per radian of steer and down at
       the trail; stays this level while the bike leans; and turns no
       further than `neck` from the line of the back. */
    lookSpeed: [1.0, 4.0],
    lookSteer: 0.5,
    lookDown: 0.18,
    headLevel: 0.85,
    neck: 1.05,
  },

  /* What every material role of bike.glb and rider.glb looks like:
     [sRGB colour, roughness, metalness]. A Swiss race kit — red jersey,
     white trim, white helmet — on a cobalt frame with polished parts. Paint
     and the helmet shell are smooth dielectrics, which is as near to a
     clear coat as roughness alone gets. */
  looks: {
    jersey: ['#d4202b', 0.82, 0],
    jerseyTrim: ['#f3f1ea', 0.80, 0],
    pants: ['#15171b', 0.86, 0],
    pad: ['#3a3d43', 0.60, 0],
    glove: ['#1b1c1f', 0.75, 0],
    shoe: ['#232529', 0.70, 0],
    sole: ['#b08a55', 0.90, 0],
    helmet: ['#f4f3ee', 0.16, 0],
    helmetTrim: ['#141518', 0.45, 0],
    visor: ['#d4202b', 0.22, 0],
    goggleLens: ['#3a2a1c', 0.06, 0.9],
    goggleStrap: ['#111214', 0.80, 0],
    skin: ['#c58e6c', 0.65, 0],

    framePaint: ['#0c4bd8', 0.20, 0],
    forkPaint: ['#121418', 0.22, 0],
    steel: ['#d3d6da', 0.20, 1],
    alloy: ['#aeb2b8', 0.38, 1],
    rubber: ['#0d0d0e', 0.85, 0],
    tyre: ['#161617', 0.92, 0],
    rim: ['#1b1d21', 0.40, 0.8],
    spoke: ['#c4c7cc', 0.30, 1],
    grip: ['#101113', 0.90, 0],
    seat: ['#141416', 0.70, 0],
    plate: ['#f1efe8', 0.50, 0],
    plateNumber: ['#111214', 0.55, 0],
    chain: ['#8d8f94', 0.45, 1],
    pedal: ['#1d1f23', 0.50, 0.6],
  },
};
