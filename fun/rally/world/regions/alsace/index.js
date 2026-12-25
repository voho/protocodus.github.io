import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { VINE } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [1.6, 2.8] }),
  name: 'Alsace · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/alsace/ortho',
  reach: 3000,
  meadow: {
    ...meadowPalette({
      hay: 0xa09768, clover: 0x808a5c, turf: 0x68804a, damp: 0x567142, regrowth: 0x7a934f, sedge: 0x4c633d,
      sorrel: 0x94815c, earth: 0x7a5e44, rock: 0x9a8876,
    }),
    crops: meadowPalette({ [VINE]: 0x77804a }),
  },
  soil: [[0.28, 0.205, 0.135], [0.14, 0.1, 0.07], [2.5, 1.85, 1.35]],
  road: { centreLine: 'step(.86,vRoadData.y)', sideLine: '0.', tint: '1.' },
  wild: 0.3,
  sward: 0.85,
  clarity: 0.9,
  landmarks,
  planting,
};
