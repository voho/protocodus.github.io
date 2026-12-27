import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CORN, HAY, SOY } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [5.5, 7] }),
  name: 'Madison County · 3DEP',
  datumName: 'm · NAVD 88',
  photo: 'regions/iowa/ortho',
  reach: 2300,
  meadow: {
    ...meadowPalette({
      hay: 0x9d9263, clover: 0x7e8a55, turf: 0x5f7a42, damp: 0x4c6a3a, regrowth: 0x6f8f49, sedge: 0x46603a,
      sorrel: 0x93805a, earth: 0x4a3a2c, rock: 0x8f8a78,
    }),
    crops: meadowPalette({ [CORN]: 0x4c6b2e, [SOY]: 0x628a3c, [HAY]: 0xa29a5c }),
  },
  soil: [[0.17, 0.125, 0.085], [0.07, 0.052, 0.038], [1.7, 1.3, 0.95]],
  road: {
    dust: 'vec3(.50,.455,.375)', shadedDust: 'vec3(.30,.275,.225)', stone: 'vec3(1.5,1.42,1.28)',
    fines: .22, crownGrass: .55, shoulder: 'vec3(1.13,1.08,.96)',
  },
  wild: 0.3,
  sward: 1.25,
  clarity: 1.1,
  landmarks,
  planting,
};
