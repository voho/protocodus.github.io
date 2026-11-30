/* Particles: what the tyres and a falling rider throw up. Read by
   particles.js. Sizes and distances in metres, speeds in m/s, rates in
   particles per second at full strength. */
export const PARTICLES = {
  /* Slots in the ring, by render tier. A long skid on loose ground keeps
     about 250 alive and a crash adds 80, so even the low tier never
     overwrites a particle that is still visible. */
  capacity: { high: 2048, medium: 1024, low: 1024 },

  /* Per SURFACES id (hardpack, loose, berm, grass, duff, rock, wood, scree,
     tarmac): how much of each thing the surface gives up, 0..1.
       dust   fine dry soil that hangs in the air
       clods  lumps of dirt or stones thrown by a sliding tyre
       bits   grass blades, needles and bark: light, they flutter down
       chips  pale gravel struck off rock, small and fast */
  surfaces: [
    { dust: 0.8, clods: 0.6, bits: 0, chips: 0 },
    { dust: 1, clods: 1, bits: 0, chips: 0.2 },
    { dust: 0.7, clods: 0.5, bits: 0, chips: 0 },
    { dust: 0.12, clods: 0.15, bits: 1, chips: 0 },
    { dust: 0.3, clods: 0.2, bits: 1, chips: 0 },
    { dust: 0.15, clods: 0, bits: 0, chips: 0.5 },
    { dust: 0.05, clods: 0, bits: 0, chips: 0 },
    { dust: 0.6, clods: 0.8, bits: 0, chips: 1 },
    { dust: 0.03, clods: 0, bits: 0, chips: 0 },
  ],

  /* Dust in the air is paler and greyer than the ground it came from: the
     finest, driest fraction is what lifts. Each puff is its surface's dust
     colour moved this far toward `pale`. */
  pale: [0.62, 0.57, 0.5],
  paleShare: 0.45,
  /* Light on a particle. `skyLight` is the radiance of a white card in open
     shade under this sky (the sun's own share comes from the atmosphere's
     uniforms); `sunShare` is how much of the direct sun a puff's lit side
     returns to the lens, `forward` how much brighter dust is when the sun
     is behind it: thin dust scatters forward. */
  skyLight: [0.15, 0.18, 0.24],
  sunShare: 0.8,
  forward: 0.9,
  // The breeze that carries dust off the trail, x (east), y, z (south).
  wind: [0.9, 0.12, 0.4],
  /* Air drag on a puff (1/s): it stops within a third of a metre of where
     the tyre left it, then only drifts and swells. */
  dustDrag: 3.2,
  /* A puff is a flat card, and where it meets the hill the cut would show.
     It fades out toward the height of the ground it was born on, over this
     fraction of its own size. */
  floorFade: 0.35,
  /* Puffs between these distances from the lens fade toward it: the follow
     camera rides through the dust it films, and a card at arm's length would
     be a grey wall, not a cloud. */
  lensFade: [0.8, 2.5],

  /* The haze a rolling tyre lifts off dry ground: a thin trail, there to
     say "dry" and to show speed, never to hide the trail. Full rate by
     `speed`. */
  roll: { rate: 9, speed: 11, alpha: 0.14, life: [0.9, 1.5], size: [0.16, 0.95], rise: [0.2, 0.7] },
  /* A sliding tyre. Lateral slip between slip[0] and slip[1] m/s, or the
     rear wheel's lock-up, scales everything below. `rise` is the puff's
     upward speed off the tyre (m/s): against dustDrag it climbs a quarter to
     three quarters of a metre, knee to hip height, where the sun catches it. */
  slip: [0.5, 3],
  skid: { rate: 34, alpha: 0.6, life: [1.2, 1.8], size: [0.3, 2], rise: [0.8, 2.4] },
  /* Clods leave at up[0]..up[1] upward and `spread` every way; a 4 cm lump
     is the largest that reads as dirt and not as debris. */
  clods: { rate: 60, size: [0.018, 0.045], life: 0.8, up: [1.2, 3.4], spread: 1.3, drag: 0.5 },
  bits: { rate: 40, size: [0.02, 0.05], life: 1.1, up: [1.2, 2.8], spread: 1.1, drag: 2.4, fall: 5 },
  chips: { rate: 16, size: [0.012, 0.026], life: 0.45, up: [1.5, 4], spread: 2.4, drag: 0.3 },
  // Chips are fresh-broken stone: lighter than the weathered face they came off.
  chipTint: 1.5,

  /* A landing: at `speed` into the ground or harder, this many puffs roll
     outward from the two tyres at `burst` and this many clods jump. */
  land: { speed: 6, minAir: 0.15, puffs: 16, clods: 14, burst: 2.2 },
  /* A body hitting the ground, as forwarded by main: puffs and clods at full
     strength. Struck higher than `reach` above the ground, it hit a solid,
     not soil. Blows within merge[0] s and merge[1] m of the last one raise
     no more dust, and a whole crash raises at most `budget` puffs: about ten
     body parts land within half a second, and skid-sized dust from each hid
     the rider for over a second. So a crash's puffs are small, thin and
     short-lived (`cloud`), and most of what it throws is clods. */
  impact: {
    puffs: 4, clods: 8, burst: 1.2, reach: 0.5, merge: [0.15, 1], budget: 12,
    cloud: { alpha: 0.3, life: [0.6, 1.1], size: [0.2, 0.8] },
  },
};
