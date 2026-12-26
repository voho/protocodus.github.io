// Prepares the speech recognition model for the transcript in /product/podcare/.
// Usage: node scripts/podcare-transcript-model.mjs <unpacked release folder>
// The release is named in product/podcare/vendor/THIRD_PARTY_NOTICES.md. Cloudflare serves files of
// at most 25 MiB, so the model is gzipped and split; dsp/transcribe-worker.js joins it again.
import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const PART = 20 * 1024 * 1024 - 1;
const from = process.argv[2];
const to = fileURLToPath(new URL('../product/podcare/vendor/transcript/', import.meta.url));

const model = await readFile(join(from, 'model.int8.onnx'));
const packed = gzipSync(model, { level: 9 });
let parts = 0;
for (let at = 0; at < packed.length; at += PART) {
  await writeFile(join(to, `model.gz.${++parts}`), packed.subarray(at, at + PART));
}
await copyFile(join(from, 'tokens.txt'), join(to, 'tokens.txt'));
console.log(`sha256 ${createHash('sha256').update(model).digest('hex')}`);
console.log(`const MODEL = { parts: ${parts}, packed: ${packed.length}, size: ${model.length} };`);
