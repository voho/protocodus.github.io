// Package the TinyASR recognizer. Clone the revision named in
// product/podcare/vendor/THIRD_PARTY_NOTICES.md and run
// node scripts/podcare-tinyasr.mjs CLONE. The models are already gzipped,
// so they are only split: Cloudflare serves files of at most 25 MiB.
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const PART = 20 * 1024 * 1024 - 1;
const LIMIT = 25 * 1024 * 1024;
const from = process.argv[2];
if (!from) {
  console.error('Usage: node scripts/podcare-tinyasr.mjs <clone-dir>');
  process.exit(1);
}
const modelNames = [
  ['vad', 'silero_vad.onnx.gz'],
  ...['pl-cs-sk', 'fr-de', 'en-es-it-pt', 'en-ru-uk'].map(pack => [pack, pack + '.tzf.gz']),
];
const wasmFiles = ['tinyasr.wasm', 'tinyasr-relaxed.wasm'];
const assertLimit = (file, size) => {
  if (size > LIMIT) throw new Error(`${file} exceeds 25 MiB limit (${size} bytes)`);
};
for (const input of [
  ...modelNames.map(([, file]) => join(from, 'models', file)),
  ...wasmFiles.map(file => join(from, 'web', file)),
]) {
  if (!existsSync(input)) {
    console.error(`Missing required input: ${input}`);
    process.exit(1);
  }
}
// Validate WASM asset sizes before writing any split model parts.
for (const file of wasmFiles) {
  assertLimit(file, statSync(join(from, 'web', file)).size);
}
const to = fileURLToPath(new URL('../product/podcare/vendor/transcript/tinyasr/', import.meta.url));

await mkdir(to, { recursive: true });
for (const [name, file] of modelNames) {
  const packed = await readFile(join(from, 'models', file));
  for (let at = 0, part = 1; at < packed.length; at += PART, part++) {
    const slice = packed.subarray(at, at + PART);
    assertLimit(`${name}.gz.${part}`, slice.length);
    await writeFile(join(to, `${name}.gz.${part}`), slice);
  }
  console.log(name, { packed: packed.length, size: gunzipSync(packed).length }, createHash('sha256').update(packed).digest('hex'));
}
for (const file of wasmFiles) {
  const data = await readFile(join(from, 'web', file));
  assertLimit(file, data.length);
  await copyFile(join(from, 'web', file), join(to, file));
  console.log(file, data.length, createHash('sha256').update(data).digest('hex'));
}
