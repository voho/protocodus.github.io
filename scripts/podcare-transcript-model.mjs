// Prepares the fast English recognizer for /product/podcare/.
// Usage: node scripts/podcare-transcript-model.mjs <unpacked release folder>
// The release is named in product/podcare/vendor/THIRD_PARTY_NOTICES.md. Cloudflare serves files of
// at most 25 MiB, so the model is gzipped and split; dsp/transcribe-worker.js joins it again.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const PART = 20 * 1024 * 1024 - 1;
const LIMIT = 25 * 1024 * 1024;
const from = process.argv[2];
if (!from) {
  console.error('Usage: node scripts/podcare-transcript-model.mjs <export-dir>');
  process.exit(1);
}
for (const input of [join(from, 'model.int8.onnx'), join(from, 'tokens.txt')]) {
  if (!existsSync(input)) {
    console.error(`Missing required input: ${input}`);
    process.exit(1);
  }
}
const to = fileURLToPath(new URL('../product/podcare/vendor/transcript/', import.meta.url));
await mkdir(to, { recursive: true });

const model = await readFile(join(from, 'model.int8.onnx'));
const packed = gzipSync(model, { level: 9 });
let parts = 0;
for (let at = 0; at < packed.length; at += PART) {
  const slice = packed.subarray(at, at + PART);
  if (slice.length > LIMIT) throw new Error(`model.gz.${parts + 1} exceeds 25 MiB limit (${slice.length} bytes)`);
  await writeFile(join(to, `model.gz.${++parts}`), slice);
}
await copyFile(join(from, 'tokens.txt'), join(to, 'tokens.txt'));
console.log(`sha256 ${createHash('sha256').update(model).digest('hex')}`);
console.log(`const MODEL = { parts: ${parts}, packed: ${packed.length}, size: ${model.length} };`);
