/* The riding surface as a shape: how the trail is laid into the mountain, how
   each built feature is formed out of dirt, how rough each surface is, and
   what covers the ground where. Read by ground.js. Metres and radians. */
export const GROUND = {
  /* Everything within this distance of the track's bounding box is the
     near field: shaped ground. Beyond it the mountain is the DEM alone. */
  near: 320,

  /* Beside the tread the ground turns from the built trail into hillside
     over this distance (less where another leg of the trail is close). */
  blend: 3,
  /* Where another leg's reach cuts the blend short, the cut is rounded over
     this much of the difference between the two, so the hillside beside the
     trail takes no crease where one gives way to the other. */
  blendKnee: 1,

  /* The mountain is bent to pass through the centre line: at every point it
     is raised by a blend of how far the trail sits above the DEM along the
     nearby trail. */
  conform: {
    // Grid spacings: fine near the trail, coarse over the rest of the near field.
    fine: 4,
    coarse: 16,
    // The fine grid is in full effect this far from the trail, and gone `fineFade` further out.
    fineReach: 64,
    fineFade: 16,
    // The correction dies away between these distances from the trail.
    fadeFrom: 220,
    fadeTo: 320,
    /* Each centre-line sample pulls with weight 1 / (r² + soft²). Along a
       line that sums to 1 / distance, which between two legs of the trail
       gives a plane from one to the other: the gentlest slope there can be.
       `soft` is the distance inside which the pull stops sharpening; on the
       line itself the trail's height is averaged over about this much of it. */
    soft: 1.5,
    /* Trail further away than this many times a point's own distance has no
       say there. Without the cut the whole course tugs a little at every
       metre of trail, and on the shakedown course the mountain then misses
       the line by 4 m instead of 4 cm. */
    window: 4,
    // The correction is also faded out over this much before the near border.
    edge: 32,
  },

  /* Shape the DEM's 20 m cells are too coarse to hold, as layers of noise:
     [size of a lump (m), height either way (m)].

     `relief` is part of the mountain. The trail is laid over it as over the
     DEM, so a swell is levelled along the trail and comes back with
     distance from it, at the swell's own scale.

     `detail` is what is small enough to stop at the trail's edge: there is
     none on the tread, and it grows across the blend beside it.

     Both fade out over `border` before the near border, where the ground
     has to meet the bare DEM. */
  relief: [[52, 1.5], [19, 0.5]],
  detail: [[7, 0.16], [2.9, 0.05]],
  border: 100,

  feature: {
    /* The shortest run any corner of a feature is rounded over. A tyre
       meeting a sharper edge takes the hit along a near-horizontal normal. */
    round: 0.25,
    // Beyond its lateral window a feature slopes away to nothing over this.
    side: 1,

    /* A landing is a roll-over, a straight ramp and a transition back into
       the trail; these are the shares of its length the first and last take. */
    tabletop: { knuckle: 0.2, runout: 0.45 },

    /* A step-down falls `step` metres (at most half its drop) down a short
       face of `run` metres right at the edge, and the rest down the landing.
       Measured on bike.js with a rider who does nothing: a 0.42 m face is
       rolled at any speed, a 0.48 m one sends the rider over the bars
       between 3.5 and 5 m/s. The run keeps the face under 35° to the trail
       and the hollow at its foot rounder than a wheel. */
    stepdown: { step: 0.35, run: 1, knuckle: 0.1, runout: 0.5 },
    /* How a step or a drop face spends its run: this share rounding over at
       the top, the same easing out at the bottom, straight in between. (A
       drop's run is set in track.js, from its height.) */
    face: 0.35,

    berm: {
      // tan(40°): the steepest the wall gets, just under its rounded top.
      slope: 0.84,
      // Width of the rounded top, which ends at the tread edge.
      cap: 0.5,
      // The wall grows to full height over this much at each end (at most a third of the berm).
      fade: 6,
    },

    bridge: {
      /* What the deck spans: the ground beside it is cut down by this much,
         reached this far out from the deck's edge (or the tread's, if the
         tread is wider). A wheel run off the edge meets a bank no steeper
         than 1 in 1 for the first 0.3 m. */
      ditch: 0.8,
      bank: 1,
      // The cut opens over this much of trail at each end of the deck.
      abutment: 2,
    },

    /* Rock gardens and roots are value noise. The cell sizes keep every
       bump at least a metre long in the riding direction, which a 20-inch
       wheel rolls over instead of hanging up on. */
    rocks: { cells: [0.9, 0.6], mix: 0.6, fade: 1.5 },
    // Roots lie across the trail: long sideways, and skewed so they are met at an angle.
    roots: { along: 0.7, across: 2.4, skew: 0.4, fade: 1.5 },
  },

  /* Roughness 0..1 per surface: the chatter too small to be geometry. Physics
     turns it into rolling loss; sound, vibration and camera shake follow it. */
  rough: {
    hardpack: 0.05, loose: 0.3, berm: 0.04, grass: 0.35, duff: 0.25,
    rock: 0.5, wood: 0.2, scree: 0.7, tarmac: 0,
    rockGarden: 0.75, roots: 0.6,
  },

  biome: {
    // Slope (rise over run) is measured over this distance either way.
    slopeSpan: 4,
    // Lines in metres above sea level, each blurred over `blur` and wandering by `wander`.
    forestFloor: 1500,
    treeLine: 1950,
    snowLine: 2900,
    blur: 50,
    wander: 60,
    // Forest thins out between these slopes; scree and then bare rock take over above.
    forestSlope: [0.55, 0.75],
    screeSlope: [0.6, 0.8],
    rockSlope: [0.85, 1.15],
    // Sizes of the noise that wanders the lines and opens clearings, and of the clumps within a stand.
    patch: 110,
    clump: 26,
    // The share of would-be forest left open as clearings.
    clearing: 0.2,
    /* Beside the trail the section's own biome takes over `pull` of the
       cover within `near` metres, none of it beyond `far`, and is blended
       into the next section's over `along` metres of trail. */
    section: { pull: 0.9, near: 35, far: 120, along: 40 },
    // Around a chalet: village ground out to the first distance, gone by the second.
    village: [25, 70],
    // Lone trees on meadow below the tree line, as a share of forest density.
    strays: 0.05,
    // Wet ground: the share of the hill that is boggy, and how far a bridge's stream soaks.
    bog: 0.18,
    stream: 14,
  },
};
