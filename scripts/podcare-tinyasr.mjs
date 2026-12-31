// Package the TinyASR recognizer. Clone the revision named in
// product/podcare/vendor/THIRD_PARTY_NOTICES.md and run
// node scripts/podcare-tinyasr.mjs CLONE. The models are already gzipped,
// so they are only split: Cloudflare serves files of at most 25 MiB.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const PART = 20 * 1024 * 1024 - 1;
const from = process.argv[2];
const to = fileURLToPath(new URL('../product/podcare/vendor/transcript/tinyasr/', import.meta.url));

await mkdir(to, { recursive: true });
for (const [name, file] of [
  ['vad', 'silero_vad.onnx.gz'],
  ...['pl-cs-sk', 'fr-de', 'en-es-it-pt', 'en-ru-uk'].map(pack => [pack, pack + '.tzf.gz']),
]) {
  const packed = await readFile(join(from, 'models', file));
  for (let at = 0, part = 1; at < packed.length; at += PART, part++) {
    await writeFile(join(to, `${name}.gz.${part}`), packed.subarray(at, at + PART));
  }
  console.log(name, { packed: packed.length, size: gunzipSync(packed).length }, createHash('sha256').update(packed).digest('hex'));
}
for (const file of ['tinyasr.wasm', 'tinyasr-relaxed.wasm']) {
  await copyFile(join(from, 'web', file), join(to, file));
  const data = await readFile(join(to, file));
  console.log(file, data.length, createHash('sha256').update(data).digest('hex'));
}
