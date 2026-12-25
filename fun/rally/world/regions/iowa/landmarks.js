import { stageFurniture } from '../dressing.js';

export function* landmarks(c) {
  yield* stageFurniture(c);
}
