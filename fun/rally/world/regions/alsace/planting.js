import { woods } from '../dressing.js';

export function* planting(c) {
  yield* woods(c, [['oak', 1, 11]]);
}
