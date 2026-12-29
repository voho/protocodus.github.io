// Packages the quantized ONNX networks and tokenizer of /product/samplay/.
// Usage: node scripts/samplay-model.mjs <folder made by samplay-export.py> <tokenizer.json path>
// Cloudflare serves files of at most 25 MiB, so external weight files are split into 20 MiB parts
// and tokenizer.json is gzipped; engine/worker.js reassembles them in memory/cache.
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const VERSION = 'v1';
const PART = 20 * 1024 * 1024;
const [from, tokenizerPath] = process.argv.slice(2);
if (!from || !tokenizerPath) {
  console.error('Usage: node scripts/samplay-model.mjs <export-dir> <tokenizer.json>');
  process.exit(1);
}

const root = fileURLToPath(new URL('../product/samplay/', import.meta.url));
const stemmerRuntimePath = fileURLToPath(new URL('../product/stemmer/vendor/ort-asyncify.wasm.gz', import.meta.url));
const model = join(root, 'model', VERSION);
await rm(model, { recursive: true, force: true });
await mkdir(model, { recursive: true });

const files = {};
for (const name of ['cond', 'dit', 'dec']) {
  const graph = await readFile(join(from, `${name}.onnx`));
  await writeFile(join(model, `${name}.onnx`), graph);
  files[name] = { path: `model/${VERSION}/${name}.onnx`, size: graph.length };

  const weights = await readFile(join(from, `${name}.data`));
  const parts = Math.ceil(weights.length / PART);
  for (let part = 0; part < parts; part++) {
    await writeFile(
      join(model, `${name}.data.${part + 1}`),
      weights.subarray(part * PART, (part + 1) * PART),
    );
  }
  files[`${name}Weights`] = { path: `model/${VERSION}/${name}.data`, parts, size: weights.length };
}

const tokenizerGz = gzipSync(await readFile(tokenizerPath), { level: 9 });
await writeFile(join(model, 'tokenizer.json.gz'), tokenizerGz);
files.tokenizer = { path: `model/${VERSION}/tokenizer.json.gz`, size: tokenizerGz.length };

const runtimeSize = (await stat(stemmerRuntimePath)).size;
files.runtime = { path: '../stemmer/vendor/ort-asyncify.wasm.gz', size: runtimeSize };

const rows = Object.entries(files).map(([key, { path, parts, size }]) =>
  `  ${key}: { path: '${path}', ${parts ? `parts: ${parts}, ` : ''}size: ${size} },`);

await writeFile(join(root, 'engine/files.js'), `// Written by scripts/samplay-model.mjs.
export const PART = ${PART};
export const FILES = {
${rows.join('\n')}
};

/** Total bytes loaded on first visit. */
export const DOWNLOAD = Object.values(FILES).reduce((sum, file) => sum + file.size, 0);
`);

const totalBytes = Object.values(files).reduce((sum, file) => sum + file.size, 0);
console.log(`Packaged Samplay ${VERSION}: ${(totalBytes / 1e6).toFixed(1)} MB total`);
