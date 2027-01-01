// Packages the networks and the runtime of /product/stemmer/.
// Usage: node scripts/stemmer-model.mjs <folder made by stemmer-export.py> <onnxruntime-web folder>
// Cloudflare serves files of at most 25 MiB, so compressed weights are split and runtimes gzipped;
// engine/worker.js inflates and joins them. Browsers keep files by address, so new weights use a
// new version folder (v2).
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, gzipSync } from 'node:zlib';

const VERSION = 'v2';
const PART = 20 * 1024 * 1024;
const LIMIT = 25 * 1024 * 1024;
const SEP_STAGES = [
  'spec_enc', 'core_pre', 'core_l0',
  'core_l1', 'core_l2', 'core_l34', 'core_l5', 'core_l6',
  'core_l7', 'core_post', 'spec_dec',
];
const [from, runtime] = process.argv.slice(2);
if (!from || !runtime) {
  console.error('Usage: node scripts/stemmer-model.mjs <export-dir> <onnxruntime-web-dir>');
  process.exit(1);
}
// Validate required inputs before touching the active model bundle.
const requiredInputs = [
  join(from, 'encoder.onnx'),
  join(from, 'encoder.fp32.onnx'),
  join(from, 'encoder.data'),
  ...SEP_STAGES.flatMap(stage => [join(from, `${stage}.onnx`), join(from, `${stage}.fp32.onnx`)]),
  join(from, 'separator.data'),
  join(runtime, 'dist/ort.jspi.bundle.min.mjs'),
  join(runtime, 'dist/ort-wasm-simd-threaded.jspi.wasm'),
  join(runtime, 'dist/ort-wasm-simd-threaded.asyncify.wasm'),
];
for (const input of requiredInputs) {
  if (!existsSync(input)) {
    console.error(`Missing required input: ${input}`);
    process.exit(1);
  }
}
const root = fileURLToPath(new URL('../product/stemmer/', import.meta.url));
const modelRoot = join(root, 'model');
const stagingRoot = `${modelRoot}.tmp`;
const backupRoot = `${modelRoot}.old`;
const model = join(stagingRoot, VERSION);
// Stage into a sibling directory and swap with rollback so failures never wipe modelRoot.
await rm(stagingRoot, { recursive: true, force: true });
await rm(backupRoot, { recursive: true, force: true });
await mkdir(model, { recursive: true });

const assertLimit = (file, size) => {
  if (size > LIMIT) throw new Error(`${file} exceeds 25 MiB limit (${size} bytes)`);
};

const files = {};
let movedAside = false;
try {
  const addGraph = async (key, file) => {
    const bytes = await readFile(join(from, file));
    assertLimit(file, bytes.length);
    await writeFile(join(model, file), bytes);
    files[key] = { path: `model/${VERSION}/${file}`, size: bytes.length };
  };
  const addWeights = async (key, file) => {
    const raw = await readFile(join(from, file));
    const compressed = deflateRawSync(raw, { level: 9 });
    const parts = Math.ceil(compressed.length / PART);
    const outName = `${file}.z`;
    for (let part = 0; part < parts; part++) {
      const slice = compressed.subarray(part * PART, (part + 1) * PART);
      assertLimit(`${outName}.${part + 1}`, slice.length);
      await writeFile(join(model, parts > 1 ? `${outName}.${part + 1}` : outName), slice);
    }
    files[key] = {
      path: `model/${VERSION}/${outName}`,
      ...(parts > 1 ? { parts } : {}),
      size: compressed.length,
      rawSize: raw.length,
      encoding: 'deflate-raw',
    };
  };

  await addGraph('encoder', 'encoder.onnx');
  await addGraph('encoderWide', 'encoder.fp32.onnx');
  await addWeights('encoderWeights', 'encoder.data');
  for (const stage of SEP_STAGES) {
    await addGraph(stage, `${stage}.onnx`);
    await addGraph(`${stage}Wide`, `${stage}.fp32.onnx`);
  }
  await addWeights('separatorWeights', 'separator.data');

  // Modern browsers (Chrome 137+, Firefox 153+, Safari 27+) support JSPI (~2.7 MB smaller WASM).
  // Keep asyncify as a feature-detected fallback for older browsers (e.g. Safari 26).
  const jspiJs = await readFile(join(runtime, 'dist/ort.jspi.bundle.min.mjs'));
  const jspiWasm = gzipSync(await readFile(join(runtime, 'dist/ort-wasm-simd-threaded.jspi.wasm')), { level: 9 });
  assertLimit('ort-jspi.wasm.gz', jspiWasm.length);
  const asyncWasm = gzipSync(await readFile(join(runtime, 'dist/ort-wasm-simd-threaded.asyncify.wasm')), { level: 9 });
  assertLimit('ort-asyncify.wasm.gz', asyncWasm.length);

  if (existsSync(modelRoot)) {
    await rename(modelRoot, backupRoot);
    movedAside = true;
  }
  await rename(stagingRoot, modelRoot);
  if (movedAside) await rm(backupRoot, { recursive: true, force: true });

  await writeFile(join(root, 'vendor/ort.jspi.bundle.min.mjs'), jspiJs);
  await writeFile(join(root, 'vendor/ort-jspi.wasm.gz'), jspiWasm);
  files.runtime = { path: 'vendor/ort-jspi.wasm.gz', size: jspiWasm.length };
  await writeFile(join(root, 'vendor/ort-asyncify.wasm.gz'), asyncWasm);
  files.runtimeFallback = { path: 'vendor/ort-asyncify.wasm.gz', size: asyncWasm.length };
} catch (err) {
  if (movedAside && !existsSync(modelRoot) && existsSync(backupRoot)) {
    await rename(backupRoot, modelRoot);
  }
  await rm(stagingRoot, { recursive: true, force: true });
  throw err;
}

const rows = Object.entries(files).map(([key, entry]) => {
  const fields = [`path: '${entry.path}'`];
  if (entry.parts) fields.push(`parts: ${entry.parts}`);
  fields.push(`size: ${entry.size}`);
  if (entry.rawSize) fields.push(`rawSize: ${entry.rawSize}`);
  if (entry.encoding) fields.push(`encoding: '${entry.encoding}'`);
  return `  ${key}: { ${fields.join(', ')} },`;
});
const downloadKeys = ['runtime', 'encoder', 'encoderWeights', ...SEP_STAGES, 'separatorWeights'];
await writeFile(join(root, 'engine/files.js'), `// Written by scripts/stemmer-model.mjs.
export const PART = ${PART};
export const SEP_STAGES = ${JSON.stringify(SEP_STAGES)};
export const FILES = {
${rows.join('\n')}
};

/** Bytes a first visit loads on JSPI-capable browsers. Wide (fp32) graphs differ by a few kB. */
export const DOWNLOAD = ${JSON.stringify(downloadKeys)}
  .reduce((sum, name) => sum + FILES[name].size, 0);
`);
console.log(`Packaged ${VERSION}: ${Object.keys(files).length} entries`);
