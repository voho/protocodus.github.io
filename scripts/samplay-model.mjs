// Packages the quantized ONNX networks and tokenizer of /product/samplay/.
// Usage: node scripts/samplay-model.mjs <folder made by samplay-export.py> <tokenizer.json path>
// Cloudflare serves files of at most 25 MiB, so gzipped external weight files are split into
// 20 MiB parts and tokenizer.json is gzipped; engine/worker.js streams and inflates them on load.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const VERSION = 'v2';
const PART = 20 * 1024 * 1024;
const [from, tokenizerPath] = process.argv.slice(2);
if (!from || !tokenizerPath) {
  console.error('Usage: node scripts/samplay-model.mjs <export-dir> <tokenizer.json>');
  process.exit(1);
}

const root = fileURLToPath(new URL('../product/samplay/', import.meta.url));
const modelRoot = join(root, 'model');
const model = join(modelRoot, VERSION);

// Remove previous versions so only the active bundle stays in git.
await rm(modelRoot, { recursive: true, force: true });
await mkdir(model, { recursive: true });

const files = {};
const copyGraph = async (key, filename) => {
  const src = join(from, filename);
  if (!existsSync(src)) return;
  const bytes = await readFile(src);
  await writeFile(join(model, filename), bytes);
  files[key] = { path: `model/${VERSION}/${filename}`, size: bytes.length };
};

for (const name of ['cond', 'dit', 'dec']) {
  await copyGraph(name, `${name}.onnx`);
  await copyGraph(`${name}Wide`, `${name}.fp32.onnx`);

  const rawWeights = await readFile(join(from, `${name}.data`));
  const gzWeights = gzipSync(rawWeights, { level: 9 });
  const parts = Math.ceil(gzWeights.length / PART);
  for (let part = 0; part < parts; part++) {
    await writeFile(
      join(model, `${name}.data.gz.${part + 1}`),
      gzWeights.subarray(part * PART, (part + 1) * PART),
    );
  }
  files[`${name}Weights`] = {
    path: `model/${VERSION}/${name}.data.gz`,
    parts,
    size: gzWeights.length,
    rawSize: rawWeights.length,
    encoding: 'gzip',
  };
  console.log(`  ${name}.data: raw ${(rawWeights.length / 1e6).toFixed(2)} MB -> gz ${(gzWeights.length / 1e6).toFixed(2)} MB (${parts} parts)`);
}

const tokenizerGz = gzipSync(await readFile(tokenizerPath), { level: 9 });
await writeFile(join(model, 'tokenizer.json.gz'), tokenizerGz);
files.tokenizer = { path: `model/${VERSION}/tokenizer.json.gz`, size: tokenizerGz.length };

const jspiPath = fileURLToPath(new URL('../product/stemmer/vendor/ort-jspi.wasm.gz', import.meta.url));
const asyncifyPath = fileURLToPath(new URL('../product/stemmer/vendor/ort-asyncify.wasm.gz', import.meta.url));
files.runtimeJspi = { path: '../stemmer/vendor/ort-jspi.wasm.gz', size: (await stat(jspiPath)).size };
files.runtimeAsyncify = { path: '../stemmer/vendor/ort-asyncify.wasm.gz', size: (await stat(asyncifyPath)).size };

const rows = Object.entries(files).map(([key, meta]) => {
  const fields = [
    `path: '${meta.path}'`,
    meta.parts ? `parts: ${meta.parts}` : '',
    `size: ${meta.size}`,
    meta.rawSize ? `rawSize: ${meta.rawSize}` : '',
    meta.encoding ? `encoding: '${meta.encoding}'` : '',
  ].filter(Boolean).join(', ');
  return `  ${key}: { ${fields} },`;
});

const downloadKeys = ['runtimeJspi', 'tokenizer', 'cond', 'condWeights', 'dit', 'ditWeights', 'dec', 'decWeights'];
const totalBytes = downloadKeys.reduce((sum, key) => sum + files[key].size, 0);

await writeFile(join(root, 'engine/files.js'), `// Written by scripts/samplay-model.mjs.
export const PART = ${PART};
export const FILES = {
${rows.join('\n')}
};

/** Bytes loaded on a first visit (JSPI runtime + FP16 fast graphs + gzipped weights). */
export const DOWNLOAD = ${JSON.stringify(downloadKeys)}
  .reduce((sum, name) => sum + FILES[name].size, 0);
`);

console.log(`Packaged Samplay ${VERSION}: ${(totalBytes / 1e6).toFixed(1)} MB first download (raw weights ${(Object.values(files).reduce((s, f) => s + (f.rawSize || 0), 0) / 1e6).toFixed(1)} MB)`);
