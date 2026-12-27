import { OLIVE, ORCHARD, VINE } from '../../geology/surface.js';
import { dressWoodlandEdgeSteps } from '../../flora/woodland-edge.js';
import { plantRows } from '../../rows.js';
import { avenues, createPlanting, orchards, verges, woods } from '../dressing.js';
import { gardens } from './borghi.js';
import { fieldEdges } from './crete.js';
import { cypresses } from './poderi.js';
import { models } from '../crops.js';

// Bare clay hills after the harvest. Trees keep to the gullies and to the farms.
export function* planting(c) {
  const plants = createPlanting(c);
  avenues(c, plants);
  cypresses(c, plants);
  gardens(c, plants);
  yield* fieldEdges(c, plants);
  yield* orchards(c, plants, { [OLIVE]: { species: 'olive', spacing: 6.4, height: 4.2, tints: [0xc6cbb0, 0xb6bf9e, 0xd2d4bd] }, [ORCHARD]: { species: 'oak', spacing: 6, height: 4, tints: [0xa9c07c] } });
  yield 0.25;
  yield* plantRows(c, models, { [VINE]: 2.3 });
  yield 0.5;
  yield* woods(c, plants, [['oak', 0.6, 9], ['holm', 0.25, 7.5], ['cypress', 0.15, 11]], { shrub: 'hazel' });
  yield 0.75;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.7, 0.8, 0xeadca6], ['flora/yarrow', 0.65, 0.75, 0xf3e59a], ['flora/knapweed', 0.6, 0.6, 0xe0c8e6],
      ['flora/seedhead', 0.55, 0.9, 0xd9cb92], ['flora/oxeye', 0.5, 0.8, 0xf4efd8],
    ],
    bush: 'hazel', bushes: 0.06, stones: 0.1, stone: 0xddd0b6, scrub: 0.4, tints: [0xb8b680, 0xa9b27c, 0xc9c28c],
  });
  yield* dressWoodlandEdgeSteps(c, plants.groundCard);
}
