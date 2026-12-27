import { OLIVE, ORCHARD } from '../../geology/surface.js';
import { plantRows } from '../../rows.js';
import { createPlanting, orchards, verges, woods } from '../dressing.js';
import { garrigue } from './restanques.js';
import { models } from '../crops.js';

// Holm oak and Aleppo pine on the limestone, lavender and olives on every scrap of soil.
export function* planting(c) {
  const plants = createPlanting(c);
  yield* garrigue(c, plants);
  yield* orchards(c, plants, { [OLIVE]: { species: 'olive', spacing: 6.6, height: 4.2, tints: [0xc6cbb0, 0xb6bf9e, 0xd2d4bd] }, [ORCHARD]: { species: 'oak', spacing: 6, height: 4.2, tints: [0xa9c07c, 0x9cb376] } });
  yield 0.2;
  yield* plantRows(c, models);
  yield 0.5;
  yield* woods(c, plants, [['holm', 0.55, 6.5], ['pine', 0.25, 10], ['oak', 0.2, 7]], { cell: 8.4, tints: [0xb2ba8c, 0xa3b07e, 0xc0c59a, 0x9cb376], shrub: 'holm' });
  yield 0.8;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.6, 0.8, 0xeadfb0], ['flora/knapweed', 0.5, 0.7, 0xb9a6ea], ['flora/yarrow', 0.6, 0.75, 0xf3dc78],
      ['flora/seedhead', 0.5, 0.9, 0xd9cfa0], ['flora/bilberry', 0.5, 1.4, 0xb9bf96],
    ],
    bush: 'holm', bushes: 0.12, stones: 0.5, stone: 0xf0ebdc, scrub: 0.6, tints: [0xb8b680, 0xa9b27c, 0xc9c28c],
  });
}
