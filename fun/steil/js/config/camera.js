/* Camera: the follow rider with a camera on their helmet, five metres back.
   Read by camera.js. Distances in metres, rates in 1/s, angles in radians
   unless a name says degrees. */
export const CAMERA = {
  /* The boom. Five metres shows the whole bike with the trail around it; the
     extra metre at speed is what a follow rider gives away when the leader
     lets go of the brakes. `speedRef` (60 km/h) is where both the pull-back
     and the lens widening are complete. */
  back: 5.0,
  backPull: 1.0,
  speedRef: 16.7,
  /* The lens stands this far above the ground it is over, not above the bike:
     on a steep pitch the ground behind the rider is higher than the rider,
     and a height taken from the bike would put the camera in the hill. 2.1 m
     is 1.8 m above the bottom bracket. */
  height: 2.1,
  /* In the air the lens stays at least this far above the bottom bracket, so
     a hop of under a metre never moves the camera and a real jump lifts it
     enough to look down at the landing. */
  riderAbove: 0.9,
  // Degrees added to RENDER.fov at speedRef: speed read from the edges of the frame.
  fovGain: 8,

  /* The look point: a spot on the ground this far ahead of the rider, further
     at speed (lookTime seconds of travel). The camera keeps it in sight and
     pitches to its height, so the next corner or landing is on screen for
     about a second before the bike reaches it. */
  lookBase: 6,
  lookTime: 0.4,
  lookMax: 14,
  aimHeight: 0.5,
  /* How much of that spot is taken from the trail's centre line and how much
     from where the bike is heading: a rider drifting wide is still going
     where the trail goes. */
  trailShare: 0.8,
  /* How far the lens turns from straight along the boom toward the look
     point. More shows more of a corner's exit and pushes the bike toward the
     outside of the frame. */
  aimTurn: 0.1,
  // Beyond this far outside the tread the trail is no guide to where the rider is going.
  trailReach: 6,

  /* Spring rates (rad/s), all critically damped. Sideways and fore-aft the
     camera keeps up closely; up and down it is half as stiff, so the bike can
     work over rollers and landings inside a steady frame. */
  follow: 4.5,
  followV: 3.5,
  aimFollow: 4.5,
  aimFollowV: 3,
  /* The springs are damped against a smoothed copy of their target's speed,
     so a steady descent leaves no lag. These are that copy's time constants:
     short along the ground, long vertically, where a landing stops the bike's
     fall in one step and the camera should take half a second over it. */
  feedTime: 0.15,
  feedTimeV: 0.4,
  /* The heading the boom trails behind turns after the bike's with this rate.
     Damped against its own turning, not the bike's, so through a corner it
     runs about 2·(v/r)/yawFollow behind and the bike swings toward the inside
     of the frame. */
  yawFollow: 6,
  /* Below this the boom turns from the velocity's direction, which is noise
     at walking pace, toward the way the bike points. */
  headingSpeed: 2,
  /* Whatever the bike does, the camera is never asked to accelerate harder
     than this (m/s²): a bike that stops dead against a tree gets a camera
     that brakes over two and a half metres, not one that stops with it. */
  maxAccel: 45,
  /* The most the boom is lengthened (or shortened) to make up for the
     springs' lag while the bike brakes (or speeds up): enough for the
     hardest braking a tyre gives; a dead stop is left to maxAccel. */
  lagMax: 1,
  // Springs are stepped at least this often, so 30 Hz and 120 Hz frames film the same shot.
  substep: 1 / 120,

  /* Ground. `clearance` is absolute; `softClearance` is where the spring
     starts lifting the camera, so the hard limit is met gently if at all. */
  clearance: 0.6,
  softClearance: 1.1,
  /* A sight line must pass this far above the ground between the lens and
     what it is looking at; the camera rises until it does, by at most
     liftMax, and comes closeIn of the way toward the rider as it rises. */
  sightMargin: 0.3,
  sightUp: 0.9,
  liftMax: 1.8,
  liftRate: 3,
  closeIn: 0.3,
  /* Trees, boulders and buildings: the target position keeps this far from
     them (m), the lens itself half of it, which is the near plane's distance.
     The target also avoids what it will reach in solidLead seconds. */
  solidRadius: 1.0,
  solidLead: 0.3,

  /* The frame tips with the bike's lean by this share, to at most rollMax
     (3 degrees): enough to feel a berm, too little to lose the horizon. */
  rollShare: 0.1,
  rollMax: 0.052,
  rollRate: 3,

  /* A crash: over `blend` seconds the camera turns from the bike to the
     rider's torso, comes in and down to watch the fall, and drifts round it
     at `orbit` rad/s. `bikeShare` of the way toward the bike keeps both in
     frame while they are within `bikeReach` of each other. */
  crash: {
    blend: 0.4,
    back: 4.6,
    height: 1.5,
    follow: 4,
    orbit: 0.25,
    bikeShare: 0.3,
    bikeReach: 5,
  },

  /* The title screen alternates the chase with a low shot from beside the
     trail, cutting every `period` seconds. */
  attract: {
    period: 8,
    side: 8,
    ahead: 2.5,
    height: 1.1,
    look: 1.5,
  },

  /* Impacts add "trauma" (0..1), which drains at `decay` per second; the
     frame turns by up to `angle` × trauma². Squaring is what makes a small
     knock invisible and a big one sharp. A landing at `landSpeed` (m/s into
     the ground) or harder is full trauma. */
  shake: {
    decay: 1.6,
    angle: 0.018,
    rate: 52,
    landSpeed: 7,
    minAir: 0.18,
  },
  /* Tyre buzz: the frame trembles by up to this angle at speedRef on the
     roughest surface. Per SURFACES id: hardpack, loose, berm, grass, duff,
     rock, wood, scree, tarmac. */
  vibration: 0.0022,
  rough: [0.25, 0.6, 0.15, 0.4, 0.3, 0.9, 0.5, 1, 0.05],
};
