// Written by scripts/samplay-model.mjs.
export const PART = 20971520;
export const FILES = {
  cond: { path: 'model/v1/cond.onnx', size: 358078 },
  condWeights: { path: 'model/v1/cond.data', parts: 4, size: 74236160 },
  dit: { path: 'model/v1/dit.onnx', size: 1052286 },
  ditWeights: { path: 'model/v1/dit.data', parts: 10, size: 199084032 },
  dec: { path: 'model/v1/dec.onnx', size: 471087 },
  decWeights: { path: 'model/v1/dec.data', parts: 4, size: 78053376 },
  tokenizer: { path: 'model/v1/tokenizer.json.gz', size: 563202 },
  runtime: { path: '../stemmer/vendor/ort-asyncify.wasm.gz', size: 7131690 },
};

/** Total bytes loaded on first visit. */
export const DOWNLOAD = Object.values(FILES).reduce((sum, file) => sum + file.size, 0);
