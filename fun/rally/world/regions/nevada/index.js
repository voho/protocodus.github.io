import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { gullies: { strength: 1.7, swell: 3.2 } }),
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
  strata: 'mix(vec3(.48,.16,.085),vec3(.26,.067,.028),smoothstep(.24,.76,field2.r))*(.74+1.6*bankGrain.r)',
  road: {
    // White Domes Road carries two yellow lines and an unpainted gravel edge.
    centreLine: '1.', sideLine: '0.', tint: 'vec3(.90,.90,.93)',
    edgeWear: .18, doubleYellow: true, solidEdges: true, shoulder: 'vec3(1.72,.87,.55)',
  },
  wild: 0.4,
  sward: 0.3,
  clarity: 0.45,
  leafFall: .48,
  cattle: false,
  sand: true,
  landmarks,
  planting,
};
