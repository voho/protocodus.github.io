import { createPlanting, verges } from '../dressing.js';

// Creosote and brittlebush stand far apart, each with the water of its own patch of sand.
export function* planting(c) {
  yield* verges(c, createPlanting(c), {
    drifts: [
      ['flora/seedhead', 0.42, 0.9, 0xeed3a0], ['flora/yarrow', 0.36, 0.8, 0xf3cf62], ['flora/seedhead', 0.34, 1, 0xe2c08c],
    ],
    bushes: 0, stones: 0.7, stone: 0xd98a62, scrub: 0.12, tints: [0xc9b98c, 0xb8a878],
  });
}
