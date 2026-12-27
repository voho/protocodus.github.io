import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CLOVER, CORN, HAY, HEATH, PLOUGHED, STUBBLE, WHEAT, YARD, noise, smooth } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

const coast = openSurvey(survey, { headland: [1.8, 3.2], lake: 0.2 });

export const land = {
  ...coast,
  // Heather grows in drifts, with grass between them.
  crop(x, z, rim, cover, out = {}) {
    coast.crop(x, z, rim, cover, out);
    if (out.kind === HEATH) out.weight *= 0.85 * smooth(0.3, 0.6, noise(x / 19, z / 23, 61));
    // Marram grass holds the sand of the dunes in tufts.
    if (out.kind === YARD) out.weight *= smooth(0.25, 0.5, noise(x / 7, z / 8, 33));
    return out;
  },
  name: 'Cap Fréhel · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/bretagne/ortho',
  ocean: true,
  reach: 3400,
  meadow: {
    ...meadowPalette({
      hay: 0x9d9164, clover: 0x838152, turf: 0x6f7c46, damp: 0x566a3a, regrowth: 0x7c8a4c, sedge: 0x646844,
      sorrel: 0x8d7258, earth: 0x7a6a54, rock: 0xa48f82,
    }),
    crops: meadowPalette({ [WHEAT]: 0xc4ab6c, [STUBBLE]: 0xc2ab78, [PLOUGHED]: 0x7e6248, [CORN]: 0x4c6b2e, [CLOVER]: 0x5f8238, [HAY]: 0x94944f, [HEATH]: 0x845575, [YARD]: 0xcdbb98 }),
  },
  soil: [[0.34, 0.27, 0.2], [0.19, 0.15, 0.11], [2.5, 2.15, 1.75]],
  road: {
    centreLine: '1.', sideLine: '0.', tint: 'vec3(1.1,1.1,1.1)',
    edgeWear: .47, shoulder: 'vec3(1.1,1.06,1.03)',
  },
  wild: 0.5,
  sward: 0.75,
  clarity: 0.8,
  leafFall: .80,
  landmarks,
  planting,
};
