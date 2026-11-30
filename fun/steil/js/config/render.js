/* Render: the camera's lens, the internal resolution budget and the pacing
   of drawn frames. Read by main.js and post.js; terrain-build.js never reads
   this file, so a worker and the page cannot disagree about it. */

/* A phone or tablet. Decided once: the tier is fixed for the page load, and a
   pointer that changes mid-ride (a mouse plugged into a tablet) must not move
   the pixel budget under a running frame. `typeof` because the barrel is also
   loaded by Node tests and by the terrain worker. */
export const MOBILE_RENDER = typeof window !== 'undefined'
  && !!window.matchMedia?.('(pointer: coarse)').matches;

export const RENDER = {
  fov: 62,
  /* Half a metre keeps the front tyre out of the near plane when the chase
     camera is pushed in against a bank; 30 km reaches the glaciated range to
     the south. A plain 24-bit depth buffer still resolves ~2 cm at 30 m with
     this pair, so no logarithmic or reversed depth is needed. */
  near: 0.5,
  far: 30000,
  /* The longest a drawn frame may be asked to last on a panel that could show
     more: frame-pacer.js draws every n-th refresh while n refreshes fit in
     this. A shade over a 60 Hz frame, so 120 Hz halves to an even sixty. */
  frameMs: 17.2,
  /* Internal resolution is min(devicePixelRatio, sqrt(maxPixels / cssArea)).
     2.2 MP is what an M1 holds at 60 fps with the full post stack; a phone
     gets under half of it. */
  maxPixels: 2.2e6,
  mobileMaxPixels: 1.0e6,
  /* The governor's floor. Below 0.6 the trail texture visibly swims, so a
     machine that needs less than this gets a lower tier instead (see
     floorPatience). */
  minScale: 0.6,
  /* Seconds the governor may sit on its floor before the high tier is given
     up for medium. Long enough that a background tab waking up, or one heavy
     corner, never costs a reload. */
  floorPatience: 10,
  /* Fixed steps a drawn frame may run before the backlog is dropped: 12 steps
     of 1/240 s is a 20 fps frame, and a machine slower than that cannot be
     caught up by simulating more. */
  maxSteps: 12,
  /* How long the paused picture keeps being composited after a pause, so the
     dim-down in post.fade() can finish before the loop stops drawing. */
  fadeSettle: 0.5,
  /* A stalled asset request fires neither load nor error. After this the
     boot stops waiting and the stand-ins stay. */
  assetPatienceMs: 20000,

  /* The post stack (post.js). Scene radiance is linear; `exposure` scales it
     so that a sunlit 18% grey card reads 0.18 going into the tone map, and
     every threshold below is in those exposed units. */
  post: {
    exposure: 1,
    ao: {
      /* Metres. Wide enough to seat a wheel, a boulder or a tree foot on the
         ground; wider only greys out the whole meadow between the tufts. */
      radius: 1.2,
      power: 1.5,
      /* Past this a metre is a couple of half-resolution pixels and the fog
         has taken the contrast AO would darken. Fades out over the last 40%. */
      range: 90,
      /* A forward renderer cannot tell sunlight from skylight after the fact,
         and occlusion belongs to the skylight. Pixels brighter than the
         second number are taken as sunlit and keep only `sunlit` of it;
         pixels darker than the first are shade and take it whole. */
      direct: [0.1, 0.5],
      sunlit: 0.35,
    },
    motionBlur: {
      // Half the frame: a 180 degree shutter.
      shutter: 0.5,
      /* m/s. Nothing below walking the bike; all of it by a fast roll. */
      from: 5,
      full: 14,
      /* The longest streak, as a fraction of the picture's height: eight
         taps along more than this stop reading as blur and start as copies. */
      max: 0.025,
      /* Metres: the radius around the middle of bike and rider that stays
         sharp on screen, and the multiple of it at which the blur is whole.
         1.1 m reaches the wheels and the helmet from any side. */
      sharp: 1.1,
      ease: 1.5,
    },
    bloom: {
      /* The picture is mixed toward its own blur by this much, so only what
         is many times brighter than its surroundings shows a glow. */
      amount: 0.05,
      // Each wider octave's share of the one below it: higher is a wider halo.
      spread: 0.6,
    },
    /* On top of AgX's base look, which is flat by design; none of it moves
       a neutral mid grey. `toe` and `shoulder` lift the two ends of the
       curve: with these, sunlit white paper reads 232 where AgX alone gives
       202, and a shaded spruce (linear green 0.007) 21 where it gives 9.
       Above 2.6 the shoulder would turn the curve back down before white.
       Saturation rises from none in the shade to this in the mid tones. */
    grade: {
      toe: 0.35,
      shoulder: 2.0,
      saturation: 1.3,
      // Clear sky: chroma scaled, and its hue turned in degrees toward blue.
      sky: { saturation: 1.6, turn: 10 },
    },
    // Light lost in the corners, as a fraction.
    vignette: 0.18,
    // Peak film grain at mid grey, in display units; none at black or white.
    grain: 0.012,
  },
};
