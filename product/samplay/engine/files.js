// @ts-check
// Written by scripts/samplay-model.mjs.
export const PART = 20971520;
export const FILES = {
  cond: { path: 'model/v2/cond.onnx', size: 348435 },
  condWeights: { path: 'model/v2/cond.data.gz', parts: 3, size: 54858892, rawSize: 60571904, encoding: 'gzip' },
  dit: { path: 'model/v2/dit.onnx', size: 1065054 },
  ditWide: { path: 'model/v2/dit.fp32.onnx', size: 1037138 },
  ditWeights: { path: 'model/v2/dit.data.gz', parts: 9, size: 183381425, rawSize: 199245824, encoding: 'gzip' },
  dec: { path: 'model/v2/dec.onnx', size: 457463 },
  decWide: { path: 'model/v2/dec.fp32.onnx', size: 471123 },
  decWeights: { path: 'model/v2/dec.data.gz', parts: 3, size: 61431064, rawSize: 78053376, encoding: 'gzip' },
  tokenizer: { path: 'model/v2/tokenizer.json.gz', size: 563202 },
  runtimeJspi: { path: '../stemmer/vendor/ort-jspi.wasm.gz', size: 4405492 },
  runtimeAsyncify: { path: '../stemmer/vendor/ort-asyncify.wasm.gz', size: 7101248 },
};

/** Bytes loaded on a first visit (JSPI runtime + FP16 fast graphs + gzipped weights). */
export const DOWNLOAD = ["runtimeJspi","tokenizer","cond","condWeights","dit","ditWeights","dec","decWeights"]
  .reduce((sum, name) => sum + FILES[name].size, 0);
