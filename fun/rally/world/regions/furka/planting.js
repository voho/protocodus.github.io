import { scree } from '../ireland/outcrops.js';
import { exposures } from './exposures.js';
import { rills } from '../ireland/rills.js';
import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { createPlanting, verges, woods } from '../dressing.js';

// Larch and spruce end soon after Gletsch. Above them are alpenrose, bilberry and stones.
export function* planting(c) {
  const plants = createPlanting(c);
  yield* woods(c, plants, [['spruce', 0.6, 12], ['pine', 0.4, 9]], { tints: [0x8ea975, 0x7c9681, 0xb2ba8c, 0x9cb376] });
  yield 0.5;
  yield* verges(c, plants, {
    drifts: [
      ['flora/bilberry', 0.42, 1.5, 0x9fb878], ['flora/fireweed', 0.7, 0.5, 0xf0c2dc], ['flora/oxeye', 0.35, 0.8, 0xf4efd8],
      ['flora/bilberry', 0.36, 1.6, 0xc99a8c], ['flora/yarrow', 0.36, 0.75, 0xf2ecd6], ['flora/seedhead', 0.4, 0.8, 0xc9bf94],
    ],
    bushes: 0, stones: 0.75, stone: 0xd9dcdc, scrub: 0.3, tints: [0x86a06c, 0x9cb376, 0xb98d7c],
  });
  yield* rills(c, plants);
  yield* scree(c, plants, exposures);
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
}
