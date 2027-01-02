import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CLOVER, HEATH, OLIVE, PLOUGHED, STUBBLE, SUNFLOWER, WHEAT, YARD } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

// The gravel between the houses and one strip of clay too steep to cultivate.
const yards = [
  [HEATH, 84, 5, 2273, 2662, 2271, 2671, 2276, 2685, 2276, 2695, 2276, 2708, 2277, 2725,
    2276, 2740, 2283, 2745, 2283, 2756, 2282, 2765, 2282, 2772, 2290, 2779, 2297, 2772,
    2303, 2766, 2299, 2760, 2304, 2749, 2310, 2721, 2308, 2688, 2299, 2668, 2283, 2651],
  [YARD, 3, 5, 1519, 1844, 1545, 1847, 1549, 1809, 1532, 1807, 1520, 1815],
  [YARD, 6, 6, 2310, 2626, 2345, 2630, 2350, 2583, 2331, 2581, 2325, 2601, 2313, 2610],
  [YARD, 1, 5, 29, 2, 44, 1, 59, 1, 74, 2, 89, 3, 92, -23, 76, -24, 59, -25, 42, -25, 27, -23],
  [YARD, 68, 6, 283, 307, 288, 319, 293, 331, 298, 344, 303, 356, 308, 369, 313, 381, 318, 394, 323, 406, 327, 419, 330, 432, 350, 430, 346, 413, 341, 399, 337, 387, 332, 374, 327, 361, 322, 349, 317, 336, 312, 324, 307, 312, 302, 299],
  [YARD, 68, 6, 279, 330, 285, 344, 290, 358, 296, 372, 301, 386, 306, 400, 319, 396, 313, 381, 308, 367, 302, 353, 297, 339, 291, 325],
  [YARD, 14, 6, 2478, 2858, 2481, 2858, 2480, 2857, 2501, 2833, 2489, 2827, 2475, 2826],
  [YARD, 77, 6, 2513, 2868, 2513, 2881, 2511, 2895, 2510, 2909, 2510, 2923, 2512, 2936, 2516, 2949, 2520, 2963, 2524, 2976, 2528, 2989, 2532, 3002, 2553, 2996, 2549, 2983, 2545, 2970, 2541, 2956, 2537, 2943, 2533, 2931, 2532, 2921, 2532, 2910, 2533, 2898, 2535, 2883, 2535, 2868],
  [YARD, 73, 6, 2497, 2903, 2497, 2918, 2498, 2934, 2502, 2949, 2506, 2963, 2510, 2975, 2514, 2989, 2518, 3002, 2530, 2998, 2526, 2985, 2523, 2972, 2519, 2959, 2514, 2945, 2511, 2932, 2510, 2918, 2510, 2904],
];

const hills = openSurvey(survey, { headland: [1.8, 3.2], yards, gullies: { strength: 1.5, swell: 2.6 } });
// Whole fields turn at different times in the harvest. Each point identifies
// one existing parcel, so the stubble and fallow follow its exact headlands.
for (const [kind, fields] of [
  [STUBBLE, [[225, -10], [475, -205], [585, -595], [625, -1240], [1135, -1610], [1340, -1905], [1555, -2105], [1910, -2625], [2450, -2775]]],
  [CLOVER, [[330, -275], [735, -805], [1045, -1700], [1450, -1710], [1860, -2225], [2035, -2345], [2210, -2695], [2620, -2845]]],
  [PLOUGHED, [[1140, -1805], [1555, -1980], [2155, -2555], [2420, -2945]]],
  [OLIVE, [[750, -970], [1110, -1755]]],
  [SUNFLOWER, [[285, -450], [2355, -2675]]],
]) for (const [x, z] of fields) {
  const { parcel } = hills.crop(x, z, 20);
  if (parcel && parcel.kind !== YARD) parcel.kind = kind;
}

export const land = {
  ...hills,
  name: 'Crete Senesi · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/tuscany/ortho',
  reach: 3000,
  meadow: {
    ...meadowPalette({
      hay: 0xb0a274, clover: 0x949361, turf: 0x85905a, damp: 0x6c8049, regrowth: 0x8b9a58, sedge: 0x657446,
      sorrel: 0xa58d66, earth: 0x9d8a70, rock: 0xb3a792,
    }),
    crops: meadowPalette({
      [WHEAT]: 0xc9b26f, [CLOVER]: 0x829557, [STUBBLE]: 0xbda577, [PLOUGHED]: 0x997d65, [YARD]: 0xb8a88c, [HEATH]: 0xa39a67,
      [OLIVE]: 0x9f9367, [SUNFLOWER]: 0x96944e,
    }),
  },
  soil: [[0.38, 0.31, 0.235], [0.22, 0.175, 0.13], [3.0, 2.6, 2.1]],
  road: {
    dust: 'vec3(.63,.59,.53)', shadedDust: 'vec3(.38,.345,.285)', stone: 'vec3(1.75,1.66,1.48)',
    fines: .45, crownGrass: .14, shoulder: 'vec3(1.54,1.44,1.28)',
  },
  wild: 0.22,
  sward: 0.85,
  clarity: 0.75,
  flora: southern,
  landmarks,
  planting,
};
