// Prepare the optional local recognizers. See vendor/THIRD_PARTY_NOTICES.md
// for the exact upstream revisions. Put the files (including both Whisper
// .onnx files) in one directory and run node scripts/podcare-languages.mjs DIR.
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const from = process.argv[2];
const to = fileURLToPath(new URL('../product/podcare/vendor/transcript/', import.meta.url));
const PART = 20 * 1024 * 1024 - 1;

async function verified(file, hash) {
  const data = await readFile(join(from, file));
  if (createHash('sha256').update(data).digest('hex') !== hash) throw new Error('Unexpected revision of ' + file);
  return data;
}

async function pack(name, data) {
  const packed = gzipSync(data, { level: 9 });
  let parts = 0;
  for (let at = 0; at < packed.length; at += PART) {
    await writeFile(join(to, name + '.gz.' + ++parts), packed.subarray(at, at + PART));
  }
  console.log(name, { packed: packed.length, size: data.length });
}

// Invert ByteLevel at build time. Store length-prefixed raw bytes, not
// Unicode strings. A single code point often spans multiple model tokens.
function vocabulary(tokenizer) {
  const bytes = new Map();
  let extra = 256;
  for (let i = 0; i < 256; i++) {
    const visible = (i >= 33 && i <= 126) || (i >= 161 && i <= 172) || i >= 174;
    bytes.set(String.fromCodePoint(visible ? i : extra++), i);
  }
  const entries = [];
  for (const [key, id] of Object.entries(tokenizer.model.vocab)) {
    if (id >= 50257) continue;
    const token = Array.from(key, ch => bytes.get(ch));
    if (token.includes(undefined) || token.length > 255) throw new Error('Bad token ' + id);
    entries[id] = Buffer.from([token.length, ...token]);
  }
  return Buffer.concat(entries);
}

await mkdir(join(to, 'whisper'), { recursive: true });
const tokenizer = JSON.parse(await verified('tokenizer.json', '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'));
await pack('whisper/vocabulary', vocabulary(tokenizer));
await pack('whisper/encoder', await verified('encoder_model_quantized.onnx', '2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f'));
await pack('whisper/decoder', await verified('decoder_model_merged_quantized.onnx', 'cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db'));
const config = await verified('generation_config.json', '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0');
await writeFile(join(to, 'whisper/generation_config.json'), config);

await mkdir(join(to, 'omni'), { recursive: true });
await writeFile(join(to, 'omni/tokens.txt'), await verified('tokens.txt', 'a7a044c52cb29cbe8b0dc1953e92cefd4ca16b0ed968177b6beab21f9a7d0b31'));
await pack('omni/model', await verified('model.int8.onnx', 'e7c4e54ee4c4c47829cc6667d5d00ed8ea7bef1dcfeef0fce766f77752a2726c'));
