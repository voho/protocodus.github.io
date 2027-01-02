import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { CLOVER, CORN, HAY, SOY, noise } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';

const terrain = openSurvey(survey, { headland: [5.5, 7], gullies: { swell: 2.6 } });
// Lawns in front of the homes and the little church. Leave the working
// side of each yard as hard-packed earth and the surveyed headlands intact.
const lawns = [
  [90, 29, 21, 21], [2005, -767, 20, 17], [2216, -808, 30, 21],
  [2770, -374, 23, 18], [3352, -717, 18, 19],
];
export const land = {
  ...terrain,
  crop(x, z, rim, cover, out) {
    const field = terrain.crop(x, z, rim, cover, out);
    if ((field.kind === CORN || field.kind === SOY) && field.weight > 0) {
      for (let i = 0; i < lawns.length; i++) {
        const [cx, cz, rx, rz] = lawns[i];
        if (Math.abs(x - cx) > rx || Math.abs(z - cz) > rz) continue;
        if (((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2 < 0.81 + 0.2 * noise(x / 8, z / 9, 429)) field.kind = CLOVER;
      }
    }
    return field;
  },
  name: 'Madison County · 3DEP',
  datumName: 'm · NAVD 88',
  photo: 'regions/iowa/ortho',
  reach: 2300,
  meadow: {
    ...meadowPalette({
      hay: 0x9d9263, clover: 0x7e8a55, turf: 0x5f7a42, damp: 0x4c6a3a, regrowth: 0x6f8f49, sedge: 0x46603a,
      sorrel: 0x93805a, earth: 0x4a3a2c, rock: 0x8f8a78,
    }),
    crops: meadowPalette({ [CORN]: 0x4c6b2e, [SOY]: 0x628a3c, [HAY]: 0xa29a5c, [CLOVER]: 0x688444 }),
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
