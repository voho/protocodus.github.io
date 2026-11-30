/* The terrain build off the main thread. One message in,
   { course, demJson, demBuffer, tier }; progress messages out, then the
   result with every buffer transferred, or the error. */
import { buildTerrain, transferList } from './terrain-build.js';

self.onmessage = ({ data }) => {
  try {
    const result = buildTerrain({
      ...data,
      onProgress: (stage, fraction) => self.postMessage({ type: 'progress', stage, fraction }),
    });
    self.postMessage({ type: 'done', result }, transferList(result));
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.stack ?? String(err) });
  }
};
