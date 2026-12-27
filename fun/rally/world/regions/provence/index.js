import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { LAVENDER, OLIVE, ORCHARD, STUBBLE, VINE, WHEAT, YARD } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

// The last street of Gordes and a farmyard.
const yards = [
  [YARD, 193, 7, -64, -21, -80, -25, -101, -26, -98, -12, -83, -12, -68, -8],
  [YARD, 115, 7, -76, -10, -90, -13, -103, -9, -112, 2, -118, 15, -123, 28, -128, 42, -132, 56, -119, 59, -115, 46, -111, 33, -106, 20, -100, 8, -95, 1, -91, 0, -80, 3],
  [YARD, 108, 7, -135, 13, -141, 29, -145, 45, -130, 50, -125, 34, -120, 19],
  [YARD, 88, 6, -569, 2126, -570, 2140, -570, 2154, -568, 2168, -547, 2165, -549, 2152, -549, 2140, -549, 2128],
];

export const land = {
  ...openSurvey(survey, { headland: [2.6, 4], yards }),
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
      [LAVENDER]: 0x918099, [OLIVE]: 0xa6946c, [ORCHARD]: 0x9a9562, [STUBBLE]: 0xc4b083, [VINE]: 0x9a8f62, [WHEAT]: 0xcdb679, [YARD]: 0xbfb196,
    }),
  },
  soil: [[0.44, 0.36, 0.27], [0.27, 0.215, 0.16], [3.2, 2.85, 2.35]],
  road: {
    centreLine: '0.', sideLine: '0.', tint: 'vec3(1.32,1.28,1.2)',
    edgeWear: .65, shoulder: 'vec3(1.39,1.32,1.18)',
  },
  wild: 0.55,
  sward: 0.6,
  clarity: 0.8,
  flora: southern,
  landmarks,
  planting,
};
