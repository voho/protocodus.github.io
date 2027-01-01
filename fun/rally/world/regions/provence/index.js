import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { HEATH, LAVENDER, OLIVE, ORCHARD, STUBBLE, VINE, WHEAT, YARD } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

// The last street of Gordes and a farmyard.
const yards = [
  [YARD, -11, 6, -80, -13, -82, -25, -108, -34, -128, -25, -137, -12, -136, 15, -119, 17, -106, -7],
  [YARD, 57, 7, -427, 2992, -411, 3014, -390, 2997, -404, 2979],
  [YARD, -66, 6, -661, 2034, -602, 2058, -585, 2015, -636, 1991],
  [YARD, 193, 7, -64, -21, -80, -25, -101, -26, -98, -12, -83, -12, -68, -8],
  [YARD, 115, 7, -76, -10, -90, -13, -103, -9, -112, 2, -118, 15, -123, 28, -128, 42, -132, 56, -119, 59, -115, 46, -111, 33, -106, 20, -100, 8, -95, 1, -91, 0, -80, 3],
  [YARD, 108, 7, -135, 13, -141, 29, -145, 45, -130, 50, -125, 34, -120, 19],
  [YARD, 88, 6, -569, 2126, -570, 2140, -570, 2154, -568, 2168, -547, 2165, -549, 2152, -549, 2140, -549, 2128],
];

// The lavender follows the lower benches of the fields. Leave the steeper
// faces to garrigue and small olive orchards, split by old terrace walls.
const terraces = [
  [HEATH, 74, 6, -463, 1921, -487, 1947, -491, 1967, -498, 1982, -507, 2007, -522, 2036,
    -533, 2073, -529, 2106, -534, 2130, -533, 2158, -523, 2176, -516, 2204, -496, 2217,
    -481, 2189, -488, 2145, -480, 2112, -481, 2069, -467, 2033, -430, 1973],
  [OLIVE, 102, 4, -461, 2009, -449, 2047, -465, 2085, -481, 2088, -482, 2059, -466, 2021],
  [HEATH, 96, 6, -515, 2190, -511, 2217, -508, 2245, -503, 2271, -473, 2257,
    -470, 2205, -467, 2177, -469, 2160],
  [HEATH, 66, 4, -713, 2124, -700, 2139, -686, 2164, -673, 2190, -668, 2208, -667, 2228,
    -666, 2245, -672, 2260, -682, 2263, -693, 2247, -704, 2219, -705, 2194, -716, 2180,
    -718, 2163, -723, 2145],
  [HEATH, 118, 5, -554, 2616, -555, 2682, -539, 2714, -542, 2752, -531, 2788,
    -506, 2811, -486, 2854, -480, 2894, -496, 2908, -513, 2897, -562, 2818,
    -576, 2781, -589, 2733, -616, 2688, -601, 2649],
  [HEATH, 121, 4, -476, 2913, -472, 2946, -468, 2979, -442, 3019, -425, 3043,
    -419, 3072, -448, 3071, -475, 3046, -487, 3005, -503, 2964, -500, 2928],
  [OLIVE, 119, 5, -508, 2926, -532, 2944, -512, 3001, -491, 3004, -490, 2982, -504, 2959],
  [HEATH, 67, 4, -376, 3133, -370, 3163, -364, 3194, -349, 3221, -340, 3250, -330, 3273,
    -331, 3295, -342, 3284, -362, 3249, -379, 3210, -385, 3168],
  [HEATH, 129, 6, -388, 3108, -396, 3150, -358, 3209, -355, 3263, -373, 3334, -418, 3344,
    -408, 3287, -438, 3197, -452, 3133, -438, 3093],
];
const valley = openSurvey(survey, { headland: [2.6, 4], gullies: { strength: 1.2 }, yards: [...yards, ...terraces] });
// Run the rows in the abbey field downhill to the cloister wall.
const cloisterField = valley.crop(-639, -2090, 20).parcel;
if (cloisterField?.kind === LAVENDER) cloisterField.along = { x: Math.sin(0.24), z: Math.cos(0.24) };
// Leave the steep bank between switchbacks under scrub. Two narrow parcels
// higher up alternate lavender with olive trees and cut grain.
for (const [x, z, kind] of [
  [-615, -2300, HEATH], [-655, -2170, HEATH], [-555, -2070, HEATH],
  [-405, -1856, HEATH], [-520, -2760, OLIVE], [-370, -3215, STUBBLE],
]) {
  const { parcel } = valley.crop(x, z, 20);
  if (parcel?.kind === LAVENDER) parcel.kind = kind;
}

export const land = {
  ...valley,
  name: 'Vaucluse · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/provence/ortho',
  reach: 2800,
  meadow: {
    ...meadowPalette({
      hay: 0xb3a67e, clover: 0x999369, turf: 0x8b8b5e, damp: 0x6f774b, regrowth: 0x828654, sedge: 0x6d724b,
      sorrel: 0xa38c68, earth: 0xa08a6c, rock: 0xb8b0a0,
    }),
    crops: meadowPalette({
      [LAVENDER]: 0x918099, [OLIVE]: 0xa6946c, [ORCHARD]: 0x9a9562, [STUBBLE]: 0xc4b083, [VINE]: 0x9a8f62, [WHEAT]: 0xcdb679, [YARD]: 0xbfb196, [HEATH]: 0x8c885c,
    }),
  },
  soil: [[0.44, 0.36, 0.27], [0.27, 0.215, 0.16], [3.2, 2.85, 2.35]],
  road: {
    centreLine: '0.', sideLine: '0.', tint: 'vec3(1.32,1.28,1.2)',
    edgeWear: .65, shoulder: 'vec3(1.39,1.32,1.18)',
  },
  // Pale limestone under a thin skin of soil.
  strata: 'vec3(.41,.38,.32)',
  wild: 0.55,
  sward: 0.6,
  clarity: 0.8,
  flora: southern,
  landmarks,
  planting,
};
