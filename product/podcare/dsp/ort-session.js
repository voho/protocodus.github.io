// Both Studio models share one local, single-threaded CPU runtime per worker.
import * as ort from '../vendor/transcript/ort.wasm.bundle.min.mjs';
import { modelAsset } from './model-assets.js';

export { ort };

let ready;
export async function speechSession(model) {
  ready ||= modelAsset(new URL('../vendor/transcript/ort-wasm-simd-threaded.wasm', import.meta.url),
    undefined, 14848852).then(wasm => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = wasm;
  }).catch((err) => { ready = null; throw err; });
  await ready;
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
}
