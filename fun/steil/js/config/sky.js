/* Sky: the sun, the air it shines through, the clouds and the two shadow
   boxes. Read by atmosphere.js alone; the terrain build holds its own copy
   of sunDir. */
export const SKY = {
  /* Unit vector from the ground to the sun: azimuth 231 degrees (from the
     south-west), elevation 38 degrees. The sun never moves, which is what
     lets the far shadows, the sky and the ambient light be baked once.
     tools/terrain/build_dem.py holds a copy and writes it to dem.json. */
  sunDir: [-0.6134, 0.6157, 0.4947],

  /* Metres above sea level the sky is computed for: the middle of the
     course. The sky is baked once, so the 400 m of descent cannot be in it;
     the fog does follow the camera's height. */
  altitude: 1900,
  /* Rayleigh scattering of clean air at sea level, per metre, at 680, 550
     and 440 nm, and the height over which it thins by 1/e. Physical
     constants, here only so the sky and the fog read the same ones. */
  rayleigh: [5.802e-6, 13.558e-6, 33.1e-6],
  rayleighHeight: 8000,
  /* Summer haze: extinction per metre at 550 nm, at `altitude`. The one
     number that sets how far you can see: at 1.0e-4 the lower slopes of the
     range 10 km south keep under half their contrast, a convective July
     afternoon; 4e-5 is the morning after rain and the range comes forward
     like a cut-out. */
  haze: 1.0e-4,
  /* The haze lives in the boundary layer and thins by 1/e every 800 m, so
     the summits stand in much cleaner air than their feet. It is also what
     keeps the shadows deep: the column of haze above the rider (haze times
     this height) is what brightens the sky, and at 0.08 a shadow on level
     ground is 2.6 stops under the sun; at 1200 m it was 2.3 and grey. */
  hazeHeight: 800,
  /* Fine summer aerosol scatters blue more than red (extinction goes as
     wavelength^-1.4). This, not Rayleigh alone, is why far forest goes blue
     rather than grey. */
  hazeAngstrom: 1.4,
  /* The fraction of light the haze scatters rather than absorbs, and how
     strongly forward (Henyey-Greenstein g). 0.72 is what puts the pale
     glare around the sun and the warmer, brighter haze below it. */
  hazeAlbedo: 0.94,
  hazeG: 0.72,
  /* Mean albedo of the mountain as the sky sees it (meadow, forest, rock):
     the colour of the light that reaches the underside of things, and of
     the second bounce in the air. */
  ground: [0.12, 0.15, 0.07],
  /* Radiance of a white card lying in the sun, in every channel: the sky is
     scaled per colour to make it exactly this, as a camera balanced for
     daylight would. post.js can then set its exposure against a known,
     neutral white, and the sun-to-sky ratio stays whatever the scattering
     says it is. */
  sunlitWhite: 1,

  /* The disc: real angular radius, the usual solar limb darkening, and a
     radiance that is far below the true one (about 15 000 whites). 300 is
     enough to clip through any tone curve and seed the bloom, and still
     small enough that one stray MSAA sample of it does not flood the chain. */
  discRadius: 0.00465,
  discLimb: 0.6,
  discRadiance: 300,
  /* The tight glare the coarse haze particles put round the disc, on top of
     the broad lobe already in the baked sky: peak in whites, 1/e angle in
     radians. */
  aureole: 6,
  aureoleWidth: 0.035,

  cloud: {
    /* Base of the fair-weather cumulus, metres above sea level: above the
       start hut by more than a kilometre, below the summits of the range. */
    height: 3300,
    /* From base to the tops of the thickest: fair-weather cumulus are
       about as deep as they are wide, but the four slices the dome reads
       must stay close enough to join up 10 km out. */
    depth: 300,
    /* Metres one repeat of the noise covers. The coarsest octave has four
       cells across it, so the clouds are 500 to 900 m wide. */
    tile: 8000,
    /* Fraction of the sky covered, and so of the ground shaded: cumulus
       humilis on a good day. The bake finds the threshold that gives exactly
       this. */
    cover: 0.15,
    /* How much of the direct sun a cloud's shadow removes at its centre.
       These are thin clouds; a third still comes through. */
    shade: 0.68,
    /* Drift in m/s toward +x (east) and +z (south): a light north-westerly,
       slow enough that a shadow takes half a minute to cross the trail. */
    wind: [5.5, 2.5],
  },

  shadow: {
    /* Side of the sun's shadow box in metres and of its depth map in
       texels: 3.9 cm a texel on the two upper tiers, 7.8 cm on low. */
    box: 80,
    size: { high: 2048, medium: 2048, low: 1024 },
    /* The box is centred this far ahead of the rider along the velocity,
       because the camera looks that way: 20 m behind and 60 m ahead. Below
       `leadSpeed` m/s the lead shrinks in proportion, so a rider turning on
       the spot does not swing the box round with them. */
    lead: 20,
    leadSpeed: 5,
    /* Over the last 10 m of the box the dynamic shadow gives way to the
       baked blobs of the far mask, so the border is never seen passing. */
    fade: 10,
    /* How far up the sun the light stands from the box centre. The depth
       range is twice this, enough for a 30 m spruce on a 40% slope at
       either end of the box. */
    reach: 150,
    /* Seconds between redraws of the sun's map on the low tier. */
    lowInterval: 1 / 30,
    /* The rider's own box: 4 m and 1024 texels is 3.9 mm a texel, so spokes
       and brake levers survive. `riderReach` is how far along the ray a
       surface can still catch it, which is the highest a jump goes. */
    riderBox: 4,
    riderSize: 1024,
    riderReach: 30,
    /* The receiver is lifted off its own surface by this many texels of the
       map it is reading, scaled by the sine of the sun's angle to the
       normal. 2.5 is the reach of the four-tap filter plus half a texel of
       rasterisation, and exactly cancels the depth a tilted plane gains
       over that reach, at any slope. The price: in the sun's box anything
       shorter than about lift times a texel (7 cm on high, 14 cm on low)
       casts nothing, and a 10 cm stone only a faint stub. Small rocks and
       roots that must shade need a caster blob in the far mask. */
    lift: 2.5,
    /* And by this many metres straight toward the sun, for the residue: the
       depth buffer's own steps and the float32 world position. */
    bias: 0.006,
  },
};
