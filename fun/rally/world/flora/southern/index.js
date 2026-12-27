import { crown } from '../trees.js';
import { crowns, pageSizes } from './crown-atlas.js';
import { views } from './tree-views.js';
import { models } from './models.js';

const BRIGHT = { olive: 1.75, holm: 2, stonePine: 1.75, cypress: 2 };

// Olives, holm oaks, stone pines and cypresses. A region that lists them as its
// `flora` can plant them next to the northern trees.
export const southern = {
  species: ['olive', 'holm', 'stonePine', 'cypress'],
  sprays: 'flora/southern/sprays',
  prototype(species, variation) {
    // The module survives a stage change. Tint a fresh pair for this run.
    const [wood, leaves] = models[species + '-' + variation].map(({ geometry }) => geometry.clone());
    // The packed tones stop at 1, where the northern leaves go on to 1.9.
    for (const { color } of [wood.attributes, leaves.attributes]) color.array.forEach((tone, i) => { color.array[i] = tone * BRIGHT[species]; });
    return crown(wood, leaves);
  },
  atlas: { crowns, pageSizes, columns: 4, rows: 2, folder: 'flora/southern/', views },
};
