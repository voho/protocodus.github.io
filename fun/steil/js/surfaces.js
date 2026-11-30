/* What the tyres can stand on. A surface id is the index into this table; the
   track stores one per centre-line sample and the ground hands one back with
   every contact.

     mu       peak friction coefficient
     muSlide  friction once the tyre is sliding (a coefficient, not a ratio)
     crr      rolling resistance coefficient
     ca       cornering stiffness per radian of slip, normalised by load
     dust     colour of what the tyre throws up, linear RGB 0..1
     sound    which tyre noise to play

   Hardpack, berm clay, loose dirt, dry grass, rock and wood are the values
   of the physics research; duff, scree and tarmac had no source and are
   placed between them by feel: duff rides like damp loose dirt, scree is the
   loosest and slowest thing on the hill, tarmac the grippiest and fastest. */
export const SURFACES = [
  { id: 0, key: 'hardpack', mu: 0.85, muSlide: 0.765, crr: 0.020, ca: 12, dust: [0.36, 0.25, 0.15], sound: 'dirt' },
  { id: 1, key: 'loose', mu: 0.60, muSlide: 0.48, crr: 0.035, ca: 7, dust: [0.42, 0.31, 0.19], sound: 'gravel' },
  { id: 2, key: 'berm', mu: 0.95, muSlide: 0.855, crr: 0.018, ca: 13, dust: [0.33, 0.21, 0.12], sound: 'dirt' },
  { id: 3, key: 'grass', mu: 0.55, muSlide: 0.44, crr: 0.060, ca: 7, dust: [0.20, 0.24, 0.08], sound: 'grass' },
  { id: 4, key: 'duff', mu: 0.65, muSlide: 0.52, crr: 0.045, ca: 8, dust: [0.17, 0.11, 0.06], sound: 'duff' },
  { id: 5, key: 'rock', mu: 0.75, muSlide: 0.6375, crr: 0.030, ca: 12, dust: [0.45, 0.44, 0.42], sound: 'rock' },
  { id: 6, key: 'wood', mu: 0.70, muSlide: 0.56, crr: 0.012, ca: 12, dust: [0.40, 0.31, 0.20], sound: 'wood' },
  { id: 7, key: 'scree', mu: 0.50, muSlide: 0.375, crr: 0.070, ca: 6, dust: [0.50, 0.48, 0.45], sound: 'gravel' },
  { id: 8, key: 'tarmac', mu: 0.90, muSlide: 0.72, crr: 0.008, ca: 14, dust: [0.22, 0.22, 0.23], sound: 'tarmac' },
];

/* { hardpack: 0, loose: 1, … } for code that names a surface. */
export const SURFACE_ID = Object.fromEntries(SURFACES.map((surface) => [surface.key, surface.id]));
