/* Meteora — where a Survival run is flown.

   The waves are the same everywhere; what surrounds them is not. A sector
   gives Survival its belt, its sky (environments.js) and the thing about
   the place that can kill you or save you. */

import { defineMission } from './mission.js';
import { belt } from './missions/belt.js';

const HOLE = [0, 0, 0], RIM = [0, 900, 9500];

export const SECTORS = {
  belt: { name: 'Sector Seven', text: 'The home belt: cover everywhere, and rocks to skim.', mission: {} },
  storm: {
    name: 'Storm front', text: 'A charged cloud. Lightning gathers in plain sight, then strikes whoever is near it: keep clear, or bring the Harrow to it.',
    mission: { location: 'The Kalavryta front', env: 'front', field: belt({ density: 0.4, landmarks: 5 }), fieldSeed: 4242, storm: true },
  },
  deep: {
    name: 'The Deep', text: 'Close, dark and full of rock. Whoever flies fastest here hits something first.',
    mission: { location: 'Kalavryta Deep', env: 'kalavryta', field: belt({ density: 1.25, sizes: [1, 1, 1.3, 1.5, 1.3], landmarks: 8 }), fieldSeed: 777 },
  },
  well: {
    name: 'The Well', text: 'The rim of a black hole, and not a rock to hide behind. Everything falls; what falls too far does not come back.',
    mission: {
      location: 'The Well, Pindus\'s dead companion', env: 'well', field: belt({ spawn: RIM, density: 0, landmarks: 0 }), fieldSeed: 1111, soundtrack: 'gravity',
      well: { pos: HOLE, rs: 1500, gm: 2.4e8, disk: { normal: [0.2, 1, 0.1], inner: 3, outer: 14, gain: 2.2 } },
      area: { centre: HOLE, radius: 22000 },
      start: { pos: RIM, forward: [1, 0, 0], speed: 120 },
    },
  },
};

/* Survival, or a run of it, as flown in a sector. */
export const inSector = (run, key) => defineMission({ ...run, ...(SECTORS[key] ?? SECTORS.belt).mission });
