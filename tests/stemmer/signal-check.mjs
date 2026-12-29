// Run with: node tests/stemmer/signal-check.mjs
// Holds Stemmer's signal steps to Stem Fission's own code, and the packaged model to its file list.
import assert from 'node:assert/strict';
import { stat, readFile } from 'node:fs/promises';
import {
  CHUNK, HOP, Joiner, STEMS, applyMasks, chunkCount, melSpectrogram, readChunk, spectrogram,
} from '../../product/stemmer/engine/signal.js';
import { DOWNLOAD, FILES, PART } from '../../product/stemmer/engine/files.js';

// Every tensor is compared at 40 evenly spaced places with what PyTorch gives for the same signal and
// masks. reference.py beside this file writes reference.json.
const reference = JSON.parse(await readFile(new URL('./reference.json', import.meta.url)));
const sweep = [
  Float32Array.from({ length: CHUNK }, (_, i) => 0.4 * Math.sin(3e-6 * i * i)),
  Float32Array.from({ length: CHUNK }, (_, i) => 0.3 * Math.sin(0.02 * i) + 0.1 * Math.sin(2e-6 * i * i)),
];
function compare(name, actual, decibels) {
  let signal = 0;
  let error = 0;
  reference[name].forEach((expected, i) => {
    const value = actual[Math.floor(((i + 0.5) * actual.length) / reference[name].length)];
    signal += expected ** 2;
    error += (value - expected) ** 2;
  });
  const reached = 10 * Math.log10(signal / error);
  assert.ok(reached > decibels, `${name} is ${reached.toFixed(1)} dB from Stem Fission's, not ${decibels}`);
}

compare('mel', melSpectrogram(sweep), 80);
const spectrum = spectrogram(sweep);
compare('spectrum', spectrum, 100);
const plane = spectrum.length / 4;
const masks = new Float32Array(16 * plane);
for (let row = 0; row < 16; row++) masks.fill(0.05 * (row + 1) * (row % 3 ? 1 : -1), row * plane, (row + 1) * plane);
compare('stems', Float32Array.from(applyMasks(masks, spectrum).flat().flatMap((channel) => [...channel.filter((_, i) => i % 7 === 0)])), 100);

// Chunks that come back unchanged have to join into the same song, whatever its length.
for (const length of [1, 1000, HOP, HOP + 1, CHUNK, 3 * HOP + 12345]) {
  const song = [0, 1].map((c) => Float32Array.from({ length }, (_, i) => Math.sin(i * 0.013 + c)));
  const joiner = new Joiner(length);
  assert.equal(joiner.count, chunkCount(length));
  const joined = song.map(() => new Float32Array(length));
  let end = 0;
  for (let index = 0; index < joiner.count; index++) {
    const chunk = readChunk(song, index);
    const { from, stems } = joiner.add(STEMS.map(() => chunk));
    if (stems[0][0].length) assert.equal(from, end, 'stretches follow each other');
    stems[3].forEach((channel, c) => joined[c].set(channel, from));
    end += stems[0][0].length;
  }
  assert.equal(end, length, `all ${length} samples come back`);
  joined.forEach((channel, c) => channel.forEach((v, i) => {
    if (!(Math.abs(v - song[c][i]) < 1e-5)) assert.fail(`sample ${i} of ${length} is ${v}, not ${song[c][i]}`);
  }));
}

// Cloudflare refuses files over 25 MiB, and a wrong size would stop the loading bar short.
const product = new URL('../../product/stemmer/', import.meta.url);
for (const { path, parts = 1, size } of Object.values(FILES)) {
  let total = 0;
  for (let part = 1; part <= parts; part++) {
    const bytes = (await stat(new URL(parts > 1 ? `${path}.${part}` : path, product))).size;
    assert.ok(bytes <= 25 * 1024 * 1024, `${path} is small enough for Cloudflare`);
    if (part < parts) assert.equal(bytes, PART);
    total += bytes;
  }
  assert.equal(total, size, `${path} has the listed size`);
}
assert.ok(DOWNLOAD < 300e6);
console.log('Stemmer signal and model file checks passed.');
