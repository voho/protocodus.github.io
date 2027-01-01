// Both Studio models share one local, single-threaded CPU runtime per worker.
import * as ort from '../vendor/transcript/ort.wasm.bundle.min.mjs';
import { modelAsset } from './model-assets.js';

export { ort };

let runQueue = Promise.resolve();
/** Serialize concurrent ONNX session.run() calls against the single WASM runtime. */
export function runSerialized(fn) {
  const next = runQueue.then(fn, fn);
  runQueue = next.then(() => {}, () => {});
  return next;
}

export function disposeTensor(tensor) {
  tensor?.dispose?.();
}

export function disposeOutputs(outputs, keep = null) {
  if (!outputs) return;
  const seen = new Set(keep);
  for (const tensor of Object.values(outputs)) {
    if (tensor && !seen.has(tensor)) {
      seen.add(tensor);
      tensor.dispose?.();
    }
  }
}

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
