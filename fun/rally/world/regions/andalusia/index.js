import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { OLIVE, PLOUGHED, STUBBLE, WHEAT } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [3, 4.6] }),
  name: 'Sierra de Grazalema · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/andalusia/ortho',
  reach: 3900,
  meadow: {
    ...meadowPalette({
      hay: 0xb9a478, clover: 0x9c9363, turf: 0x9a9360, damp: 0x7b8150, regrowth: 0x8c8c58, sedge: 0x7a7a4d,
      sorrel: 0xa98b62, earth: 0x9c7a55, rock: 0xa9a196,
    }),
    crops: meadowPalette({ [OLIVE]: 0xa58a5f, [PLOUGHED]: 0x8a6442, [STUBBLE]: 0xc4ab78, [WHEAT]: 0xccb17a }),
  },
  soil: [[0.41, 0.3, 0.195], [0.25, 0.18, 0.115], [3.0, 2.35, 1.7]],
  road: { centreLine: '1.', sideLine: '1.', tint: 'vec3(1.2,1.17,1.12)' },
  wild: 0.5,
  sward: 0.62,
  clarity: 0.6,
  flora: southern,
  landmarks,
  planting,
};
