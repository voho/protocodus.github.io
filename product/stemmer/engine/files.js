// Written by scripts/stemmer-model.mjs.
export const PART = 20971520;
export const FILES = {
  encoder: { path: 'model/v1/encoder.onnx', size: 197292 },
  encoderWide: { path: 'model/v1/encoder.fp32.onnx', size: 270372 },
  encoderWeights: { path: 'model/v1/encoder.data', parts: 12, size: 237304704 },
  separator: { path: 'model/v1/separator.onnx', size: 224980 },
  separatorWide: { path: 'model/v1/separator.fp32.onnx', size: 269231 },
  separatorWeights: { path: 'model/v1/separator.data', parts: 2, size: 39817568 },
  runtime: { path: 'vendor/ort-asyncify.wasm.gz', size: 7131690 },
};

/** Bytes a first visit loads. The graphs for cards with and without 16-bit shaders differ by a few kB. */
export const DOWNLOAD = ['runtime', 'encoder', 'encoderWeights', 'separator', 'separatorWeights']
  .reduce((sum, name) => sum + FILES[name].size, 0);
