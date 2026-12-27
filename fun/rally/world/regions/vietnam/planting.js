import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { createPlanting, verges, woods } from '../dressing.js';

// Dark forest on the tops, bamboo and bananas (landmarks.js) wherever people live.
export function* planting(c) {
  const plants = createPlanting(c);
  // From across the valley, overlapping layers of lower canopy fill in
  // between the taller trees. The clearings follow the rice terraces.
  yield* plants.horizon([['beech', .58, 11], ['oak', .33, 10], ['willow', .09, 8]], 44,
    { cell: 5.9, end: 440, thickets: true });
  yield* woods(c, plants, [['beech', 0.55, 13], ['oak', 0.25, 11], ['willow', 0.2, 6]], { tints: [0x9fc06a, 0x8bb05c, 0xb4cc78, 0x7fa656], shrub: 'hazel' });
  yield 0.6;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.9, 0.8, 0xe6dcae], ['flora/forbs1', 0.7, 2.2, 0xb8dc7a], ['flora/yarrow', 0.5, 0.8, 0xf4e98a],
      ['flora/bilberry', 0.5, 1.5, 0xa8d070], ['flora/fireweed', 0.8, 0.5, 0xf0c8dc],
    ],
    bush: 'hazel', bushes: 0.09, stones: 0.12, stone: 0xc9ac8c, scrub: 0.6, tints: [0xa3c46c, 0x8fb45c, 0xb8cc80],
  });
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
}
