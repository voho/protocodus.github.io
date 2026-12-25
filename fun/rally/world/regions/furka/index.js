import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey),
  name: 'Furka · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/furka/ortho',
  reach: 6800,
  meadow: {
    ...meadowPalette({
      hay: 0x9a9468, clover: 0x7f8a5a, turf: 0x68794a, damp: 0x53693f, regrowth: 0x75864f, sedge: 0x5b6a45,
      sorrel: 0x8d7a5a, earth: 0x6b5f50, rock: 0x8d8b85,
    }),
    crops: {},
  },
  soil: [[0.25, 0.225, 0.19], [0.13, 0.12, 0.105], [1.9, 1.85, 1.75]],
  road: { centreLine: '1.', sideLine: '0.', tint: 'vec3(1.12,1.13,1.15)' },
  wild: 0.75,
  sward: 0.5,
  clarity: 0.42,
  snowline: 560,
  landmarks,
  planting,
};
