import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CLOVER, PLOUGHED, STUBBLE, WHEAT } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { southern } from '../../flora/southern/index.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

export const land = {
  ...openSurvey(survey, { headland: [1.8, 3.2] }),
  name: 'Crete Senesi · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/tuscany/ortho',
  reach: 3000,
  meadow: {
    ...meadowPalette({
      hay: 0xb0a274, clover: 0x949361, turf: 0x85905a, damp: 0x6c8049, regrowth: 0x8b9a58, sedge: 0x657446,
      sorrel: 0xa58d66, earth: 0x9d8a70, rock: 0xb3a792,
    }),
    crops: meadowPalette({ [WHEAT]: 0xc9b26f, [CLOVER]: 0x76924c, [STUBBLE]: 0xc8b283, [PLOUGHED]: 0x9a8268 }),
  },
  soil: [[0.38, 0.31, 0.235], [0.22, 0.175, 0.13], [3.0, 2.6, 2.1]],
  road: { dust: 'vec3(.60,.55,.455)', shadedDust: 'vec3(.38,.345,.285)', stone: 'vec3(1.75,1.66,1.48)' },
  wild: 0.22,
  sward: 0.85,
  clarity: 0.75,
  flora: southern,
  landmarks,
  planting,
};
