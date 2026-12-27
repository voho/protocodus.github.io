import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey),
  name: 'Valley of Fire · 3DEP',
  datumName: 'm · NAVD 88',
  photo: 'regions/nevada/ortho',
  reach: 4000,
  // Bare sand, redder in the hollows, with a few tufts of dry grass.
  meadow: {
    ...meadowPalette({
      hay: 0xbf9270, clover: 0xb8835f, turf: 0xb27c58, damp: 0xa56c4b, regrowth: 0xc49c78, sedge: 0xac7a59,
      sorrel: 0xd0ae8c, earth: 0xa8694a, rock: 0xb8795a,
    }),
    crops: {},
  },
  soil: [[0.45, 0.265, 0.165], [0.33, 0.18, 0.11], [2.8, 2.0, 1.5]],
  strata: 'vec3(.5,.17,.075)',
  road: {
    centreLine: '1.', sideLine: '1.', tint: 'vec3(.94,.88,.84)',
    edgeWear: .18, doubleYellow: true, solidEdges: true, shoulder: 'vec3(1.72,.87,.55)',
  },
  wild: 0.4,
  sward: 0.3,
  clarity: 0.45,
  cattle: false,
  landmarks,
  planting,
};
