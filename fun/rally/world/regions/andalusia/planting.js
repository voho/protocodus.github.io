import { OLIVE, ORCHARD } from '../../geology/surface.js';
import { plantRows } from '../../rows.js';
import { createPlanting, orchards, verges, woods } from '../dressing.js';
import { models } from '../crops.js';

const silver = [0xc6cbb0, 0xb6bf9e, 0xd2d4bd];

// Olive groves on bare red soil, holm oaks and wild olives on the slopes that are too steep for them.
export function* planting(c) {
  const plants = createPlanting(c);
  yield* orchards(c, plants, { [OLIVE]: { species: 'olive', spacing: 7.6, height: 4.5, tints: silver }, [ORCHARD]: { species: 'olive', spacing: 6, height: 3.6, tints: [0xa9c07c, 0x9cb376] } });
  yield 0.3;
  yield* plantRows(c, models);
  yield 0.55;
  yield* woods(c, plants, [['holm', 0.5, 7.5], ['olive', 0.3, 4], ['stonePine', 0.2, 11]], { tints: [0xb2ba8c, 0xa3b07e, 0xc0c59a], shrub: 'olive' });
  yield 0.8;
  yield* verges(c, plants, {
    drifts: [
      ['flora/seedhead', 0.8, 0.8, 0xead79a], ['flora/yarrow', 0.75, 0.75, 0xf3dc78], ['flora/seedhead', 0.55, 0.9, 0xf0deaa],
      ['flora/fireweed', 0.9, 0.5, 0xf3c6cf], ['flora/knapweed', 0.7, 0.6, 0xd8c49a],
    ],
    bush: 'olive', bushes: 0.12, stones: 0.4, stone: 0xe0d2b4, scrub: 0.6, tints: [0xc9c28c, 0xb8b680, 0xd8cc98],
  });
}
