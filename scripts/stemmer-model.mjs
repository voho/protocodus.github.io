// Packages the networks and the runtime of /product/stemmer/.
// Usage: node scripts/stemmer-model.mjs <folder made by stemmer-export.py> <onnxruntime-web folder>
// Cloudflare serves files of at most 25 MiB, so the weights are split and the runtime is gzipped;
// engine/worker.js puts them together again. Browsers keep the files by address, so new weights
// need a new version folder.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const VERSION = 'v1';
const PART = 20 * 1024 * 1024;
const [from, runtime] = process.argv.slice(2);
const root = fileURLToPath(new URL('../product/stemmer/', import.meta.url));
const model = join(root, 'model', VERSION);
await rm(model, { recursive: true, force: true });
await mkdir(model, { recursive: true });

const files = {};
for (const name of ['encoder', 'separator']) {
  for (const [key, file] of [[name, `${name}.onnx`], [`${name}Wide`, `${name}.fp32.onnx`]]) {
    const bytes = await readFile(join(from, file));
    await writeFile(join(model, file), bytes);
    files[key] = { path: `model/${VERSION}/${file}`, size: bytes.length };
  }
  const weights = await readFile(join(from, `${name}.data`));
  const parts = Math.ceil(weights.length / PART);
  for (let part = 0; part < parts; part++) {
    await writeFile(join(model, `${name}.data.${part + 1}`), weights.subarray(part * PART, (part + 1) * PART));
  }
  files[`${name}Weights`] = { path: `model/${VERSION}/${name}.data`, parts, size: weights.length };
}
const wasm = gzipSync(await readFile(join(runtime, 'dist/ort-wasm-simd-threaded.asyncify.wasm')), { level: 9 });
await writeFile(join(root, 'vendor/ort-asyncify.wasm.gz'), wasm);
files.runtime = { path: 'vendor/ort-asyncify.wasm.gz', size: wasm.length };

const rows = Object.entries(files).map(([key, { path, parts, size }]) =>
  `  ${key}: { path: '${path}', ${parts ? `parts: ${parts}, ` : ''}size: ${size} },`);
await writeFile(join(root, 'engine/files.js'), `// Written by scripts/stemmer-model.mjs.
export const PART = ${PART};
export const FILES = {
${rows.join('\n')}
};

/** Bytes a first visit loads. The graphs for cards with and without 16-bit shaders differ by a few kB. */
export const DOWNLOAD = ['runtime', 'encoder', 'encoderWeights', 'separator', 'separatorWeights']
  .reduce((sum, name) => sum + FILES[name].size, 0);
`);
