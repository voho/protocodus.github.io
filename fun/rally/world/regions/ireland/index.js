import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CLOVER, HAY } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [0.8, 1.8], lake: 0.2, gullies: { strength: 1.4, swell: 3 } }),
  name: 'Slea Head · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/ireland/ortho',
  ocean: true,
  reach: 6400,
  meadow: {
    ...meadowPalette({
      hay: 0x819451, clover: 0x698549, turf: 0x567838, damp: 0x42632d, regrowth: 0x6f8347, sedge: 0x5a6440,
      sorrel: 0x86764e, earth: 0x5e5040, rock: 0x7c7c78,
    }),
    crops: meadowPalette({ [CLOVER]: 0x53743c, [HAY]: 0x878d52 }),
  },
  soil: [[0.24, 0.2, 0.15], [0.12, 0.105, 0.085], [1.9, 1.75, 1.5]],
  road: {
    centreLine: '0.', sideLine: '0.', tint: 'vec3(1.06,1.07,1.08)',
    edgeWear: .74, shoulder: 'vec3(.8,.87,.82)',
  },
  // Old red sandstone, grey with lichen.
  strata: 'vec3(.235,.225,.205)',
  wild: 0.45,
  sward: 0.7,
  clarity: 0.7,
  leafFall: .76,
  landmarks,
  planting,
};
