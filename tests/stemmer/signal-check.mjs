// Run with: node tests/stemmer/signal-check.mjs
// Holds Stemmer's signal steps to Stem Fission's own code, and the packaged model to its file list.
import assert from 'node:assert/strict';
import { stat, readFile } from 'node:fs/promises';
import {
  CHUNK, HOP, Joiner, STEMS, applyMasks, chunkCount, melSpectrogram, readChunk, spectrogram,
} from '../../product/stemmer/engine/signal.js';
import { DOWNLOAD, FILES, PART } from '../../product/stemmer/engine/files.js';
import { effectiveGain, encodeStem, mp3ScaleForBitrate } from '../../product/stemmer/engine/export.js';
import { encodeMp3 } from '../../product/podcare/dsp/master-codec.js';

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

// MP3 exports compensate for master-codec's lameScale boost and keep lossy headroom; WAV/FLAC stay exact.
assert.equal(mp3ScaleForBitrate(160), 0.95);
assert.equal(mp3ScaleForBitrate(192), 0.97);
assert.ok(mp3ScaleForBitrate(320) < 0.98 && mp3ScaleForBitrate(320) > 0.97);
assert.equal(effectiveGain('wav_16', 1), 1);
assert.equal(effectiveGain('wav_24', 0.8), 0.8);
assert.equal(effectiveGain('wav_32', 1), 1);
assert.equal(effectiveGain('flac_16', 0.75), 0.75);
assert.equal(effectiveGain('mp3_160', 1), 0.95);
assert.equal(effectiveGain('mp3_192', 0.5), 0.5 * 0.97);
assert.equal(effectiveGain('mp3_320', 1), mp3ScaleForBitrate(320));
{
  const sr = 44100;
  const n = 4410;
  const tone = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / sr));
  const input = [tone.slice(), tone.slice()];
  const mp3160 = await encodeStem(input, sr, 'mp3_160', 1);
  const mp3160Uncomp = await encodeMp3(input, sr, 160, 1);
  assert.equal(mp3160[0], 0xff);
  assert.equal(mp3160[1] & 0xe0, 0xe0);
  assert.ok(!Buffer.from(mp3160).equals(mp3160Uncomp), 'mp3_160 applies lameScale headroom compensation');
  assert.deepEqual(input[0], tone, 'MP3 export does not mutate caller channel buffers');

  const mp3320 = await encodeStem(input, sr, 'mp3_320', 1);
  const mp3320Uncomp = await encodeMp3(input, sr, 320, 1);
  assert.ok(!Buffer.from(mp3320).equals(mp3320Uncomp), 'mp3_320 applies -0.2 dB headroom');

  const wav24 = await encodeStem([tone.slice(), tone.slice()], sr, 'wav_24', 1);
  assert.equal(Buffer.from(wav24.subarray(0, 4)).toString('latin1'), 'RIFF');
  let wavPeak = 0;
  for (let off = 44; off < wav24.length; off += 3) {
    const val = wav24[off] | (wav24[off + 1] << 8) | ((wav24[off + 2] << 24) >> 8);
    if (Math.abs(val) > wavPeak) wavPeak = Math.abs(val);
  }
  assert.ok(wavPeak / 8388607 > 0.999, 'WAV 24-bit export stays unattenuated');
}
console.log('Stemmer signal and model file checks passed.');
