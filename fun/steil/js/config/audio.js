/* Audio: every level, frequency and rate of the synthesised sound. Read by
   audio.js only. Gains are linear and sit in front of the master; the noise
   they scale is normalised to −12 dBFS RMS, so a voice gain of 1 through a
   wide filter is already loud. Speeds are m/s. */
export const AUDIO = {
  /* The limiter that follows adds its own make-up gain (about 6 dB with
     these settings, measured) and flattens out near −4 dBFS however hard it
     is driven. The master sits below unity so that the riding bed, near
     −20 dBFS, is in the straight part of the curve and only the hits reach
     the bend. */
  master: 0.4,
  limiter: { threshold: -15, knee: 10, ratio: 12, attack: 0.002, release: 0.18 },
  /* Every one-shot goes through one gain on its way to the master, so the
     events can be set against the bed with one number: a clean landing peaks
     near −9 dBFS over a bed whose own peaks are near −10. */
  shots: 2.5,
  // Voices fade out over this long on a pause, and the context parks after it.
  parkAfter: 0.35,

  /* Air past the ears. Its level goes with the square of speed, which is why
     it overtakes the tyres at about 40 km/h and is most of what is heard at
     60. `ref` is the speed at which the level reaches `gain`. */
  wind: {
    gain: 0.4,
    ref: 14,
    max: 1.4,
    // Low-pass corner of the rush: Hz at rest, and Hz added per m/s.
    hz: [220, 62],
    // A wind held level is a fan. Depth of the slow gusting, 0..1.
    gust: 0.2,
    /* The rush alone is nearly all below 300 Hz, which a phone or a laptop
       does not reproduce. The hiss of air over the helmet sits above it from
       `airFrom` m/s, reaching `air` at `airFrom + airSpan`, and is what those
       speakers play as speed. */
    airFrom: 4,
    airSpan: 16,
    air: 0.7,
    airHz: [700, 1700],
  },

  tyre: {
    /* Speed at which a surface's rolling gains are reached. The level stops
       rising a little above it, at 40 km/h, where the wind takes over. */
    ref: 10,
    max: 1.1,
    /* How much of the level a barely loaded tyre keeps, and the load (in
       static loads) past which a compression stops adding to it. */
    loadFloor: 0.45,
    loadMax: 2,
    // A loaded tyre spreads and brightens: share of the frequency per static load.
    loadBright: 0.12,
    /* Knob spacing of the tread (m). Speed over this is the pitch of the buzz
       a knobbly tyre makes on anything hard. */
    knobPitch: 0.012,
  },

  /* One row per SURFACES[].sound. `roll` is the low body of the tyre on that
     ground (gain, [Hz at rest, Hz per m/s], Q), `hiss` the top end (gain, Hz
     or 0 for the knob buzz, Q), `crunch` the grains thrown and crushed (gain,
     Hz, Q, grains-per-metre scale), `skid` a sliding tyre (gain, Hz) and
     `thud` what a body sounds like hitting it (Hz of the thump, 0..1 of
     crack on top). */
  surfaces: {
    dirt: { roll: 0.38, rollHz: [150, 24], rollQ: 0.7, hiss: 0.45, hissHz: 0, hissQ: 2.2, crunch: 0.2, crunchHz: 2200, crunchQ: 0.8, grains: 0.7, skid: 1.6, skidHz: 900, planks: 0, thud: 92, crack: 0.25 },
    gravel: { roll: 0.28, rollHz: [170, 26], rollQ: 0.7, hiss: 0.1, hissHz: 3400, hissQ: 0.7, crunch: 0.95, crunchHz: 2200, crunchQ: 0.6, grains: 1.2, skid: 1.4, skidHz: 1500, planks: 0, thud: 110, crack: 0.6 },
    grass: { roll: 0.2, rollHz: [120, 16], rollQ: 0.6, hiss: 0.24, hissHz: 4600, hissQ: 0.5, crunch: 0, crunchHz: 2000, crunchQ: 0.7, grains: 0.5, skid: 0.9, skidHz: 2600, planks: 0, thud: 74, crack: 0.05 },
    duff: { roll: 0.27, rollHz: [110, 14], rollQ: 0.6, hiss: 0.08, hissHz: 2600, hissQ: 0.6, crunch: 0.25, crunchHz: 1500, crunchQ: 0.9, grains: 0.5, skid: 1, skidHz: 700, planks: 0, thud: 68, crack: 0.1 },
    rock: { roll: 0.32, rollHz: [240, 30], rollQ: 0.9, hiss: 0.4, hissHz: 0, hissQ: 2.6, crunch: 0.95, crunchHz: 1350, crunchQ: 2.4, grains: 0.45, skid: 1.5, skidHz: 1900, planks: 0, thud: 150, crack: 0.8 },
    wood: { roll: 0.58, rollHz: [128, 5], rollQ: 3.2, hiss: 0.2, hissHz: 0, hissQ: 2, crunch: 0, crunchHz: 2000, crunchQ: 0.7, grains: 0.5, skid: 1.4, skidHz: 2300, planks: 1, thud: 132, crack: 0.5 },
    tarmac: { roll: 0.23, rollHz: [200, 30], rollQ: 0.7, hiss: 1, hissHz: 0, hissQ: 3, crunch: 0, crunchHz: 2000, crunchQ: 0.7, grains: 0.5, skid: 2, skidHz: 2700, planks: 0, thud: 140, crack: 0.7 },
  },

  /* A bridge deck: every board is a tick, so their rate is speed over the
     board width (m). `hz` is the hollow note the deck answers with. */
  planks: { spacing: 0.14, gain: 0.45, hz: 410, q: 4 },

  /* A sliding tyre. Slip below `dead` m/s is ordinary cornering and silent;
     `ref` m/s of slide is full level. Sliding also throws grains, by
     `crunch` times the surface's own crunch gain. */
  skid: { dead: 0.7, ref: 6, hzPerSpeed: 55, q: 1.1, crunch: 1 },

  /* Pads on a rim: a scrub whose pitch follows the wheel, narrowing into a
     squeal as the bike comes to a stop under a hard pull. */
  brake: { gain: 0.6, fullAt: 3, hz: [1500, 95], q: [2.5, 16], squealBelow: 5 },

  /* The freewheel. A pawl clicks once for every engagement point the wheel
     overruns the cog by, so the rate is the wheel's own speed: about 310
     clicks a second at 50 km/h. `jitter` keeps the buzz from being a pure
     tone; no two pawl springs agree. The level stops rising with the rate at
     `levelHz` clicks a second. */
  freehub: { points: 36, gain: 0.28, fadeHz: 6, levelHz: 90, jitter: 0.035, hz: [2900, 5200], q: [2.4, 2] },
  // The chain meeting the chainring, one tick per tooth.
  chain: { teeth: 44, gain: 0.11, fadeCadence: 3, hz: 1150, q: 1.4 },

  /* What is left when the bike stands still: air in the trees, water where a
     bridge crosses it, and bells from a herd that is never seen. Kept far
     under the riding bed. */
  bed: {
    trees: 0.063,
    treesHz: 1700,
    stream: 0.1,
    streamHz: 1500,
    // Metres of track either side of a bridge over which its stream is heard.
    streamReach: 70,
    // Bells and birds fade out toward this speed: nobody hears them past it.
    calmBelow: 9,
    bell: 0.03,
    // Seconds between bells, least and most.
    bellGap: [7, 24],
    // Fundamentals of the herd's bells (Hz), and their partials as [ratio, level, seconds].
    bells: [523, 587, 698, 784],
    bellPartials: [[1, 1, 1.1], [1.504, 0.55, 0.8], [2.09, 0.4, 0.55], [2.76, 0.22, 0.4], [3.94, 0.1, 0.25]],
    bird: 0.005,
    birdGap: [9, 30],
  },

  /* Landings. `vn` is the speed into the ground (m/s); the frame's thud and
     the tyre's slap grow with it up to `landRef`. */
  landRef: 7,
  // What a body hitting a tree, a boulder or a wall sounds like (surface −1).
  solid: { thud: 120, crack: 0.6 },
  // Body hits closer together than this are one hit (s).
  impactGap: 0.07,
  // A body hit at this speed (m/s) is as loud as one gets.
  impactRef: 9,
};
