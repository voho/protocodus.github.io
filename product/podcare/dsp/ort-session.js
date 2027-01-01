// @ts-check
// Both Studio models share one local, single-threaded CPU runtime per worker.
import { createJobQueue } from '../../../assets/js/audio-tools.js';
import * as ort from '../vendor/transcript/ort.wasm.bundle.min.mjs';
import { modelAsset } from './model-assets.js';

export { ort };

const queue = createJobQueue();
/**
 * Serialize concurrent ONNX session.run() calls against the single WASM runtime.
 * @template T
 * @param {() => T | PromiseLike<T>} fn
 * @returns {Promise<T>}
 */
export function runSerialized(fn) {
  return queue.enqueue(fn);
}

/** @param {{ dispose?: () => void } | null | undefined} tensor */
export function disposeTensor(tensor) {
  tensor?.dispose?.();
}

/**
 * @param {Record<string, { dispose?: () => void } | null | undefined> | null | undefined} outputs
 * @param {Iterable<{ dispose?: () => void } | null | undefined> | null} [keep]
 */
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

/** @type {Promise<void> | null} */
let ready = null;
/** @param {string | Uint8Array | ArrayBuffer} model */
export async function speechSession(model) {
  ready ||= modelAsset(new URL('../vendor/transcript/ort-wasm-simd-threaded.wasm', import.meta.url),
    undefined, 14848852).then(wasm => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = wasm;
  }).catch((err) => { ready = null; throw err; });
  await ready;
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
}
