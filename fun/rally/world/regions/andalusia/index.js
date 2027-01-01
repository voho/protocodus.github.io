import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { OLIVE, PLOUGHED, STUBBLE, WHEAT, YARD } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

// The streets of Zahara and the yards of the farms.
const yards = [
  [YARD, 108, 8, -938, 365, -928, 375, -926, 389, -930, 403, -932, 417, -929, 430, -912, 416, -910, 418, -909, 410, -904, 391, -908, 366, -928, 346],
  [YARD, -3, 8, -926, 433, -913, 438, -899, 438, -885, 438, -871, 436, -862, 426, -849, 421, -835, 419, -821, 419, -807, 419, -793, 422, -779, 424, -765, 427, -751, 426, -738, 422, -724, 419, -725, 407, -741, 410, -755, 414, -764, 415, -777, 413, -790, 410, -806, 407, -821, 407, -836, 407, -851, 409, -869, 417, -876, 425, -885, 426, -900, 426, -912, 426, -918, 424],
  [YARD, -9, 8, -924, 449, -904, 451, -891, 451, -874, 450, -854, 438, -849, 435, -837, 433, -824, 432, -811, 432, -798, 434, -783, 437, -769, 439, -767, 427, -781, 424, -795, 421, -810, 419, -824, 419, -838, 420, -853, 422, -865, 430, -876, 437, -890, 438, -905, 438, -919, 437],
  [YARD, -53, 8, -880, 428, -873, 425, -854, 412, -857, 400, -883, 417, -881, 416],
  [YARD, 151, 6, -523, 925, -535, 931, -546, 937, -557, 943, -538, 978, -527, 972, -516, 966, -505, 960],
  [YARD, 251, 6, -604, -449, -607, -462, -612, -476, -617, -490, -642, -481, -636, -467, -632, -455, -630, -444],
];

export const land = {
  ...openSurvey(survey, { headland: [3, 4.6], lake: -13.7, yards }),
  name: 'Sierra de Grazalema · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/andalusia/ortho',
  reach: 3900,
  meadow: {
    ...meadowPalette({
      hay: 0xb49867, clover: 0x94894e, turf: 0x9a9360, damp: 0x7b8150, regrowth: 0x8c8c58, sedge: 0x7a7a4d,
      sorrel: 0xa98b62, earth: 0x9c7a55, rock: 0xa9a196,
    }),
    crops: meadowPalette({ [OLIVE]: 0xa58a5f, [PLOUGHED]: 0x8a6442, [STUBBLE]: 0xc4ab78, [WHEAT]: 0xccb17a, [YARD]: 0xb9aa92 }),
  },
  soil: [[0.41, 0.3, 0.195], [0.25, 0.18, 0.115], [3.0, 2.35, 1.7]],
  road: {
    // The lines stop where the mountain road becomes the village street.
    centreLine: 'smoothstep(141.,146.,abs(m.y-3281.))', sideLine: 'centreSection', tint: 'vec3(1.2,1.17,1.12)',
    edgeWear: .31, solidEdges: true, shoulder: 'vec3(1.39,1.09,.84)',
  },
  // Limestone, stained by the red soil.
  strata: 'vec3(.41,.345,.265)',
  wild: 0.5,
  sward: 0.62,
  clarity: 0.6,
  flora: southern,
  landmarks,
  planting,
};
