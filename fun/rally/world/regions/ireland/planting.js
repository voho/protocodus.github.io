import { scree } from './outcrops.js';
import { exposures } from './exposures.js';
import { rills } from './rills.js';
import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { bankTrees } from './banks.js';
import { createPlanting, verges, woods } from '../dressing.js';

// Salt wind keeps the trees down to a few willows and hawthorns. Gorse and fuchsia line the walls.
export function* planting(c) {
  const plants = createPlanting(c);
  yield* woods(c, plants, [['willow', 0.6, 4.5], ['hazel', 0.4, 3.5]], { tints: [0x9cb376, 0x8ea975, 0xa9b878] });
  yield 0.5;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.5, 0.9, 0xc9c08e], ['flora/oxeye', 0.45, 0.8, 0xf4efd8], ['flora/fireweed', 0.75, 0.5, 0xf08a4a],
      ['flora/bilberry', 0.4, 1.5, 0x9fb878], ['flora/knapweed', 0.5, 0.7, 0xd9a6d6], ['flora/yarrow', 0.45, 0.8, 0xf2e27a],
    ],
    bush: 'hazel', bushes: 0.02, stones: 0.3, stone: 0xc4c6c4, scrub: 0.45, tints: [0x86a06c, 0x9cb376, 0x7f9a5c],
  });
  yield* bankTrees(c, plants);
  yield* rills(c, plants);
  yield* scree(c, plants, exposures);
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
}
