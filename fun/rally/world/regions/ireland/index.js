import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CLOVER, HAY } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [0.8, 1.8], lake: 0.2 }),
  name: 'Slea Head · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/ireland/ortho',
  reach: 6400,
  meadow: {
    ...meadowPalette({
      hay: 0x8c8a5c, clover: 0x72834c, turf: 0x64763f, damp: 0x506638, regrowth: 0x6f8347, sedge: 0x5a6440,
      sorrel: 0x86764e, earth: 0x5e5040, rock: 0x7c7c78,
    }),
    crops: meadowPalette({ [CLOVER]: 0x63793f, [HAY]: 0x8a8c55 }),
  },
  soil: [[0.24, 0.2, 0.15], [0.12, 0.105, 0.085], [1.9, 1.75, 1.5]],
  road: { centreLine: '0.', sideLine: '0.', tint: 'vec3(1.06,1.07,1.08)' },
  wild: 0.45,
  sward: 0.7,
  clarity: 0.7,
  landmarks,
  planting,
};
