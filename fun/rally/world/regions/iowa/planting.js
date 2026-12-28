import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { createPlanting, verges, woods } from '../dressing.js';
import { cropRows, shelterbelts } from './field-edges.js';

// Maize and soy to the horizon, with oak, walnut and willow where the plough can't go.
export function* planting(c) {
  const plants = createPlanting(c);
  yield* cropRows(c);
  yield 0.5;
  yield* woods(c, plants, [['oak', 0.55, 14], ['beech', 0.35, 13], ['willow', 0.1, 6]], { shrub: 'hazel' });
  yield 0.75;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.85, 0.8, 0xe3d6a4], ['flora/yarrow', 0.7, 0.75, 0xf0ead0], ['flora/oxeye', 0.6, 0.8, 0xf6d25a],
      ['flora/seedhead', 1.0, 0.8, 0xd2c58e], ['flora/knapweed', 0.75, 0.6, 0xd9b6d6], ['flora/forbs1', 0.7, 2.2, 0xc9d79a],
    ],
    bushes: 0.05, stones: 0.05, scrub: 0.25,
  });
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
  yield* shelterbelts(c, plants);
}
