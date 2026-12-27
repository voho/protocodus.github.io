import { ORCHARD, VINE } from '../../geology/surface.js';
import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { plantRows } from '../../rows.js';
import { createPlanting, orchards, verges, woods } from '../dressing.js';
import { bank, shadeTrees } from './vignes.js';
import { garden } from './pavements.js';
import { models } from '../crops.js';

// Vines right up to the first trees of the Vosges.
export function* planting(c) {
  const plants = createPlanting(c);
  shadeTrees(c, plants);
  garden(c, plants);
  yield* bank(c, plants);
  yield* orchards(c, plants, { [ORCHARD]: { species: 'oak', spacing: 7.2, height: 4.7, tints: [0xa6bc75, 0xb4cd91, 0x9bb379] } });
  yield* plantRows(c, models, { [VINE]: 1.8 });
  yield 0.5;
  yield* woods(c, plants, [['beech', 0.42, 15], ['oak', 0.26, 13], ['spruce', 0.2, 17], ['pine', 0.12, 15]], { cell: 8.6, shrub: 'hazel' });
  yield 0.75;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.6, 0.8, 0xe3daa8], ['flora/oxeye', 0.55, 0.8, 0xf4efd8], ['flora/knapweed', 0.6, 0.6, 0xe8dfbd],
      ['flora/yarrow', 0.55, 0.75, 0xf2ecd6], ['flora/forbs1', 0.6, 2.4, 0xc9d79a],
    ],
    bushes: 0.07, stones: 0.12,
  });
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
}
