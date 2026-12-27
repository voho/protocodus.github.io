import { CORN } from '../../geology/surface.js';
import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { plantRows } from '../../rows.js';
import { bankTrees } from '../ireland/banks.js';
import { createPlanting, verges, woods } from '../dressing.js';
import { models } from '../crops.js';

// Oaks and maritime pines behind the dunes, nothing taller than gorse out on the cape.
export function* planting(c) {
  const plants = createPlanting(c);
  yield* plantRows(c, models, { [CORN]: 1.1 });
  yield 0.4;
  yield* woods(c, plants, [['pine', 0.45, 10], ['oak', 0.4, 9], ['hazel', 0.15, 4]], { shrub: 'hazel' });
  yield 0.7;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.6, 0.9, 0xe0d2a0], ['flora/bilberry', 0.4, 1.5, 0xc98ab8], ['flora/oxeye', 0.45, 0.8, 0xf6f0dc],
      ['flora/yarrow', 0.5, 0.8, 0xf2df7a], ['flora/bilberry', 0.42, 1.5, 0xb87aa8], ['flora/knapweed', 0.5, 0.7, 0xd99ad0],
    ],
    bush: 'hazel', bushes: 0.02, stones: 0.25, stone: 0xd9c0b2, scrub: 0.4,
  });
  yield* bankTrees(c, plants);
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
}
