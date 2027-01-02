import { openSurvey } from '../survey.js';
import { survey } from './survey.js';
import { RICE, smooth } from '../../geology/surface.js';
import { meadowPalette } from '../../meadow.js';
import { landmarks } from './landmarks.js';
import { planting } from './planting.js';
import { terraceBanks } from './banks.js';
import { people as faces } from './faces.js';

const STEP = 2.2; // metres from one terrace to the next

const hills = openSurvey(survey, { gullies: { swell: 1.2 } });
// The slope of the hill over 48 m, kept for each square of 16 m.
const slopes = new Map();
function slope(x, z) {
  const i = Math.round(x / 16), j = Math.round(z / 16), key = i * 65536 + j;
  if (!slopes.has(key)) {
    const cx = i * 16, cz = j * 16;
    slopes.set(key, Math.hypot(hills.height(cx + 24, cz) - hills.height(cx - 24, cz), hills.height(cx, cz + 24) - hills.height(cx, cz - 24)) / 48);
  }
  return slopes.get(key);
}
// Rice grows wherever the forest was cleared and the hill is not too steep to dig.
const paddy = (x, z) => (1 - smooth(0.3, 0.5, hills.trees(x, z))) * (1 - smooth(0.55, 0.7, slope(x, z)));

export const land = {
  ...hills,
  // Level treads with an earth bank between them.
  height(x, z) {
    const h = hills.height(x, z), share = paddy(x, z);
    if (!share) return h;
    const rise = h / STEP - Math.floor(h / STEP);
    return h + (smooth(0.7, 1, rise) - rise) * STEP * share;
  },
  crop(x, z, rim, cover, out = {}) {
    const rise = hills.height(x, z) / STEP;
    out.kind = RICE;
    out.parcel = null;
    // The banks between the terraces stay green.
    out.weight = paddy(x, z) * smooth(1.4, 2.6, rim) * (1 - smooth(0.58, 0.68, rise - Math.floor(rise)));
    if (out.weight < 0.05) out.kind = out.weight = 0;
    return out;
  },
  name: 'Mù Cang Chải · Copernicus GLO-30',
  datumName: 'm a.s.l.',
  photo: 'regions/vietnam/ortho',
  reach: 4400,
  terraces: STEP,
  paddy, terraceBanks,
  meadow: {
    ...meadowPalette({
      hay: 0x8f8f52, clover: 0x74863f, turf: 0x587a30, damp: 0x426a2a, regrowth: 0x6d9238, sedge: 0x4c662e,
      sorrel: 0x8f7a4a, earth: 0x8a5c3a, rock: 0x7d7466,
    }),
    crops: meadowPalette({ [RICE]: 0xbda44a }),
  },
  soil: [[0.4, 0.24, 0.13], [0.24, 0.135, 0.07], [2.9, 2.1, 1.4]],
  road: {
    dust: 'vec3(.44,.238,.116)', shadedDust: 'vec3(.28,.136,.07)', stone: 'vec3(1.43,1.04,.74)',
    fines: .61, crownGrass: .32, shoulder: 'vec3(1.36,.91,.62)',
  },
  wild: 0.4,
  sward: 1.1,
  clarity: 1.1,
  // The subtropical hillside stays green as the rice ripens.
  leafFall: .36,
  landmarks,
  planting,
  faces,
};
