import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { LAVENDER, OLIVE, ORCHARD, STUBBLE, VINE, WHEAT } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [2.6, 4] }),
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
      [LAVENDER]: 0xa8957a, [OLIVE]: 0xa6946c, [ORCHARD]: 0x9a9562, [STUBBLE]: 0xc4b083, [VINE]: 0x9a8f62, [WHEAT]: 0xcdb679,
    }),
  },
  soil: [[0.44, 0.36, 0.27], [0.27, 0.215, 0.16], [3.2, 2.85, 2.35]],
  road: { centreLine: '0.', sideLine: '0.', tint: 'vec3(1.32,1.28,1.2)' },
  wild: 0.55,
  sward: 0.6,
  clarity: 0.8,
  flora: southern,
  landmarks,
  planting,
};
