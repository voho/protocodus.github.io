// Run with: node tests/stemmer/signal-check.mjs
// Holds Stemmer's signal steps to Stem Fission's own code, and the packaged model to its file list.
import assert from 'node:assert/strict';
import { stat, readFile } from 'node:fs/promises';
import {
  BINS, CHUNK, FADE_WINDOW, FRAMES, HOP, Joiner, STEMS, applyMasks, chunkCount, melSpectrogram, mirror, readChunk, spectrogram,
} from '../../product/stemmer/engine/signal.js';
import * as filesMod from '../../product/stemmer/engine/files.js';
import { DOWNLOAD, FILES, PART } from '../../product/stemmer/engine/files.js';
import { buildYtDlpCommand, extractYouTubeId } from '../../product/stemmer/engine/youtube.js';
import { MIX_TRUE_PEAK_CEIL, appendWavInfo, buildWavInfoTrailer, crc32Parts, downmixToStereo, effectiveGain, encodeStem, estimateTruePeak, insertFlacVorbisComment, mixStems, mp3ScaleForBitrate, prependId3v24, sliceWithFades, stemsTruePeakGain, stemsTruePeakGainAsync } from '../../product/stemmer/engine/export.js';
import {
  analyzeChunk, bindDeviceLost, checkAdapterLimits, fetchAssetOnce, isRetryableDownloadError, isStaleJobError, loadWeights, makeSepScratch, prefetchConcurrency, releaseSessions, requiredStorageBufferBytes, retryDownload, runPipeline,
} from '../../product/stemmer/engine/worker.js';
import { Mixer } from '../../product/stemmer/mixer.js';
import { WAVE_COLUMNS, Wave, scanPeaksInto } from '../../product/stemmer/wave.js';
import { crc32, createZipBlob, sanitizeFilename } from '../../assets/js/audio-downloads.js';
import { encodeMp3 } from '../../product/podcare/dsp/master-codec.js';
import { checkAudioInvariants, fuzzParser } from '../helpers/dsp-invariants.mjs';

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
// Verify Uint16 binary16 mask fallback matches float32 applyMasks on an exact half-precision mask (0.25 = 0x3400).
{
  const f32Quarter = new Float32Array(16 * plane).fill(0.25);
  const u16Quarter = new Uint16Array(16 * plane).fill(0x3400);
  const a = applyMasks(f32Quarter, spectrum);
  const b = applyMasks(u16Quarter, spectrum);
  for (let s = 0; s < STEMS.length; s++) {
    for (let c = 0; c < 2; c++) {
      assert.deepEqual(b[s][c], a[s][c], `Uint16 mask path matches float32 exactly (stem ${s} ch ${c})`);
    }
  }
  // WebGPU FP16 NaN/Infinity mask guard: corrupting any real/imag bin at start/mid/end frames must not leak NaN/Inf
  // AND post-skip OLA output must stay aligned with the clean render outside [f*441-1024, f*441+1024).
  for (const [planeIdx, frameIdx, bin, badVal] of [
    [0, 0, 0, NaN],
    [0, 400, 0, NaN],
    [1, 400, 500, Infinity],
    [8, 400, 500, NaN],
    [9, 400, 512, -Infinity],
    [0, 400, 1024, NaN],
    [8, 800, 512, Infinity],
  ]) {
    const dirtyF32 = f32Quarter.slice();
    dirtyF32[planeIdx * plane + frameIdx * BINS + bin] = badVal;
    const out = applyMasks(dirtyF32, spectrum);
    const badStart = Math.max(0, frameIdx * 441 - 1024);
    const badEnd = Math.min(CHUNK, frameIdx * 441 + 1024);
    for (let s = 0; s < STEMS.length; s++) {
      for (let c = 0; c < 2; c++) {
        const refCh = a[s][c];
        const gotCh = out[s][c];
        for (let i = 0; i < gotCh.length; i++) {
          if (!Number.isFinite(gotCh[i])) assert.fail(`non-finite leaked for plane=${planeIdx} frame=${frameIdx} bin=${bin} val=${badVal}`);
          if ((i < badStart || i >= badEnd) && gotCh[i] !== refCh[i]) {
            assert.fail(`OLA drift outside skipped frame at i=${i} (frame=${frameIdx}): got ${gotCh[i]} vs ${refCh[i]}`);
          }
        }
      }
    }
  }
  // Uint16 binary16 NaN (0x7e00) and +Inf (0x7c00) also safely skipped and stay OLA-aligned.
  const dirtyU16 = u16Quarter.slice();
  dirtyU16[8 * plane + 400 * BINS + 500] = 0x7e00;
  dirtyU16[1 * plane + 200 * BINS + 300] = 0x7c00;
  const outU16 = applyMasks(dirtyU16, spectrum);
  for (let s = 0; s < STEMS.length; s++) {
    for (let c = 0; c < 2; c++) {
      const refCh = a[s][c];
      const gotCh = outU16[s][c];
      for (let i = 0; i < gotCh.length; i++) {
        if (!Number.isFinite(gotCh[i])) assert.fail('non-finite leaked in Uint16 mask path');
        const inF200 = i >= 200 * 441 - 1024 && i < 200 * 441 + 1024;
        const inF400 = i >= 400 * 441 - 1024 && i < 400 * 441 + 1024;
        if (!inF200 && !inF400 && gotCh[i] !== refCh[i]) {
          assert.fail(`Uint16 OLA drift outside skipped frames at i=${i}: got ${gotCh[i]} vs ${refCh[i]}`);
        }
      }
    }
  }
  // Float64-finite intermediate that overflows Float32 (> 3.4e38) must not leak Infinity into output stems.
  const ovSpec = new Float32Array(4 * plane);
  ovSpec[0] = 1e38;
  const ovMasks = new Float32Array(16 * plane).fill(1e20);
  const ovOut = applyMasks(ovMasks, ovSpec);
  assert.ok(ovOut[0][0].every(Number.isFinite), 'applyMasks guards Float64->Float32 overflow');
  assert.equal(mirror(NaN, 10), 0, 'mirror handles NaN');
  assert.equal(mirror(Infinity, 10), 0, 'mirror handles Infinity');
  assert.equal(mirror(-Infinity, 10), 0, 'mirror handles -Infinity');
  assert.equal(mirror(5, 0), 0, 'mirror handles zero length');
}

// Chunks that come back unchanged have to join into the same song, whatever its length.
for (const length of [1, 1000, HOP - 1, HOP, HOP + 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 3 * HOP + 12345]) {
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

// Raised-cosine Hann fade satisfies exact COLA symmetry and C¹ boundary smoothness.
{
  const n = FADE_WINDOW.length;
  assert.equal(n, CHUNK / 10);
  assert.equal(FADE_WINDOW[0], 0);
  assert.equal(FADE_WINDOW[n - 1], 1);
  let maxColaErr = 0;
  for (let i = 0; i < n; i++) {
    maxColaErr = Math.max(maxColaErr, Math.abs(FADE_WINDOW[i] + FADE_WINDOW[n - 1 - i] - 1));
  }
  assert.ok(maxColaErr < 1e-14, `COLA symmetry error ${maxColaErr} too large`);
  const startSlope = Math.abs(FADE_WINDOW[1] - FADE_WINDOW[0]) * (n - 1);
  const endSlope = Math.abs(FADE_WINDOW[n - 1] - FADE_WINDOW[n - 2]) * (n - 1);
  assert.ok(startSlope < 1e-3 && endSlope < 1e-3, `boundary slope (${startSlope}, ${endSlope}) must be C¹ smooth`);

  // Differing adjacent chunk predictions transition smoothly with zero jump at seam endpoints.
  const len = 3 * HOP;
  const joiner = new Joiner(len);
  const joined = new Float32Array(len);
  for (let idx = 0; idx < joiner.count; idx++) {
    const val = idx === 1 ? 0 : 1;
    const chunk = [new Float32Array(CHUNK).fill(val), new Float32Array(CHUNK).fill(val)];
    const { from, stems } = joiner.add(STEMS.map(() => chunk));
    joined.set(stems[0][0], from);
  }
  const seamStart = HOP;
  const seamSlopeStart = Math.abs(joined[seamStart + 1] - joined[seamStart]) * (n - 1);
  const seamSlopeEnd = Math.abs(joined[seamStart + n - 1] - joined[seamStart + n - 2]) * (n - 1);
  assert.ok(seamSlopeStart < 1e-3 && seamSlopeEnd < 1e-3, `step seam normalized slopes (${seamSlopeStart}, ${seamSlopeEnd}) must be C¹ smooth`);
  assert.ok(Math.abs(joined[seamStart] - 0) < 1e-5 && Math.abs(joined[seamStart + n - 1] - 0.5) < 1e-5, 'seam blend endpoints stay accurate');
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
assert.ok(Math.abs(mp3ScaleForBitrate(160) - 10 ** (-1 / 20)) < 1e-6, 'mp3_160 leaves -1.0 dB overshoot headroom');
assert.equal(mp3ScaleForBitrate(192), 0.97);
assert.ok(Math.abs(mp3ScaleForBitrate(320) - 10 ** (-0.5 / 20)) < 1e-6, 'mp3_320 leaves -0.5 dB overshoot headroom');
assert.equal(effectiveGain('wav_16', 1), 1);
assert.equal(effectiveGain('wav_24', 0.8), 0.8);
assert.equal(effectiveGain('wav_32', 1), 1);
assert.equal(effectiveGain('flac_16', 0.75), 0.75);
assert.equal(effectiveGain('mp3_160', 1), mp3ScaleForBitrate(160));
assert.equal(effectiveGain('mp3_192', 0.5), 0.5 * 0.97);
assert.equal(effectiveGain('mp3_320', 1), mp3ScaleForBitrate(320));
assert.equal(effectiveGain('wav_24', NaN), 1, 'NaN gain falls back to unity 1');
assert.equal(effectiveGain('wav_24', -2), 1, 'negative gain falls back to unity 1');
assert.equal(effectiveGain('wav_24', Infinity), 1, 'Infinity gain falls back to unity 1');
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
  assert.ok(!Buffer.from(mp3320).equals(mp3320Uncomp), 'mp3_320 applies -0.5 dB headroom');

  const wav24 = await encodeStem([tone.slice(), tone.slice()], sr, 'wav_24', 1);
  assert.equal(Buffer.from(wav24.subarray(0, 4)).toString('latin1'), 'RIFF');
  let wavPeak = 0;
  for (let off = 44; off < wav24.length; off += 3) {
    const val = wav24[off] | (wav24[off + 1] << 8) | ((wav24[off + 2] << 24) >> 8);
    if (Math.abs(val) > wavPeak) wavPeak = Math.abs(val);
  }
  assert.ok(wavPeak / 8388607 > 0.999, 'WAV 24-bit export stays unattenuated');
}

// Single-buffer masks scratch sizing & non-overlapping pipelined lifecycle.
{
  const wide = makeSepScratch(true);
  const half = makeSepScratch(false);
  const plane = FRAMES * BINS;
  assert.ok(wide.masks instanceof Float32Array && wide.masks.length === 16 * plane, 'fp32 scratch uses one masks buffer');
  assert.ok(ArrayBuffer.isView(half.masks) && half.masks.length === 16 * plane, 'fp16 scratch uses one masks buffer');
  const bytes = (s) => s.specSeg.byteLength + s.bandsAll.byteLength + s.hSeg.byteLength + s.masks.byteLength;
  assert.equal(bytes(wide), 110447712, 'fp32 per-split scratch drops from 162.99 MB to 110.45 MB');
  assert.equal(bytes(half), 55765056, 'fp16 per-split scratch drops from 82.04 MB to 55.77 MB');

  const sharedMasks = new Float32Array(4);
  const flushed = [];
  let inFlightGpu = 0;
  let overlappedPrepare = false;
  let resolveGpu;
  const finishGpu = () => {
    if (resolveGpu) {
      const done = resolveGpu;
      resolveGpu = null;
      done();
    }
  };
  await runPipeline({
    count: 4,
    prepare(index) {
      if (inFlightGpu > 0) overlappedPrepare = true;
      finishGpu();
      return { index, masks: null };
    },
    async startGpu(item) {
      inFlightGpu++;
      await new Promise((resolve) => { resolveGpu = resolve; });
      sharedMasks.fill(item.index + 10);
      inFlightGpu--;
      return sharedMasks;
    },
    flush(item) {
      flushed.push([item.index, item.masks[0]]);
      item.masks = null;
    },
    yieldLoop: async () => {
      await Promise.resolve();
      // On the last chunk there is no prepare(count) call, so complete the final GPU job here.
      if (flushed.length === 3) finishGpu();
    },
    isCancelled: () => false,
  });
  assert.deepEqual(flushed, [[0, 10], [1, 11], [2, 12], [3, 13]], 'single masks buffer never clobbers pending flush');
  assert.ok(overlappedPrepare, 'prepare(k+1) still overlaps with GPU execution of chunk k');

  // Cancelled run stops cleanly and never flushes stale chunks.
  let cancelled = false;
  const cancelledFlushed = [];
  await runPipeline({
    count: 4,
    prepare: (index) => ({ index, masks: null }),
    startGpu: async (item) => {
      if (item.index === 1) cancelled = true;
      return sharedMasks;
    },
    flush: (item) => cancelledFlushed.push(item.index),
    yieldLoop: () => Promise.resolve(),
    isCancelled: () => cancelled,
  });
  assert.deepEqual(cancelledFlushed, [0], 'cancelled pipeline does not flush cancelled chunk');
}

// loadWeights aborts in-flight fetches and skips subsequent parts when encoder fails.
{
  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const controller = new AbortController();
  const seen = [];
  globalThis.caches = undefined;
  globalThis.fetch = (url, opts) => {
    seen.push({ url: String(url), hasSignal: opts?.signal instanceof AbortSignal && !opts.signal.aborted });
    if (seen.length === 1) controller.abort(new Error('encoder compile failed'));
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(opts.signal.reason);
      if (opts?.signal?.aborted) return onAbort();
      opts?.signal?.addEventListener('abort', onAbort, { once: true });
    });
  };
  try {
    await assert.rejects(
      () => loadWeights({ path: 'model/v2/separator.data.z', parts: 5, size: 5 * PART, rawSize: 100, encoding: 'deflate-raw' }, null, controller.signal),
      /encoder compile failed/,
    );
    assert.ok(seen.length >= 1 && seen.length <= 3, 'abort stops prefetching later parts');
    assert.ok(seen.every((entry) => entry.hasSignal), 'abort signal is forwarded to fetch');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
  }
}

// Non-blocking cache.put, direct getReader() into pre-sized Uint8Array, decoupled sliding-window loadWeights.
{
  assert.equal(prefetchConcurrency({ deviceMemory: 4, userAgent: 'Desktop' }), 3, 'low-RAM devices cap concurrency at 3');
  assert.equal(prefetchConcurrency({ connection: { saveData: true }, deviceMemory: 16, userAgent: 'Desktop' }), 3, 'saveData caps concurrency at 3');
  assert.equal(prefetchConcurrency({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)' }), 3, 'iPhone caps concurrency at 3');
  assert.equal(prefetchConcurrency({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)' }), 3, 'Android caps concurrency at 3');
  assert.equal(prefetchConcurrency({ deviceMemory: 8, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' }, ''), 5, 'desktop uses concurrency 5');
  assert.equal(prefetchConcurrency({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, 'low-ram'), 3, 'iPadOS low-ram worker name caps concurrency at 3');

  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  const origDS = globalThis.DecompressionStream;
  try {
    // 1. fetchAssetOnce does not block on a slow/pending cache.put() and streams directly via getReader().
    let cachePutCalls = 0;
    let resolveCachePut;
    const putPromise = new Promise((resolve) => { resolveCachePut = resolve; });
    globalThis.caches = {
      open: async () => ({
        match: async () => undefined,
        put: () => { cachePutCalls++; return putPromise; },
      }),
    };
    const payload = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    let progress = 0;
    globalThis.fetch = async () => new Response(new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(payload.subarray(0, 3));
        ctrl.enqueue(payload.subarray(3));
        ctrl.close();
      },
    }), { status: 200 });
    const ac = new AbortController();
    const got = await Promise.race([
      fetchAssetOnce(new URL('https://example.test/part.bin'), (n) => { progress += n; }, payload.byteLength, ac.signal),
      new Promise((_, reject) => setTimeout(() => reject(new Error('fetchAssetOnce blocked on cache.put')), 200)),
    ]);
    assert.deepEqual(got, payload, 'fetchAssetOnce streams exact bytes via getReader()');
    assert.equal(progress, payload.byteLength, 'progress callback counts all streamed bytes');
    assert.equal(cachePutCalls, 1, 'cache.put is initiated in background');
    resolveCachePut();

    // Size mismatch throws Incomplete model file.
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    await assert.rejects(
      () => fetchAssetOnce(new URL('https://example.test/short.bin'), null, 8, ac.signal),
      /Incomplete model file/,
    );

    // 2. loadWeights decouples network fetches from writer.write() and reassembles out-of-order parts in order.
    globalThis.caches = undefined;
    const partSize = 4;
    const partCount = 6;
    const partPayloads = Array.from({ length: partCount }, (_, p) => Uint8Array.from([p * 10 + 1, p * 10 + 2, p * 10 + 3, p * 10 + 4]));
    const expectedOut = Uint8Array.from(partPayloads.flatMap((a) => [...a]));
    const startedAt = [];
    const deferred = [];
    let releaseFirstWrite;
    const firstWriteGate = new Promise((resolve) => { releaseFirstWrite = resolve; });
    let writeCount = 0;

    // Mock DecompressionStream whose first write() stays open until we verify part 4 already started fetching.
    globalThis.DecompressionStream = class {
      constructor() {
        const chunks = [];
        let closed = false;
        let wakeRead = null;
        const wake = () => { if (wakeRead) { const fn = wakeRead; wakeRead = null; fn(); } };
        this.writable = {
          getWriter: () => ({
            write: async (chunk) => {
              writeCount++;
              chunks.push(chunk.slice());
              wake();
              if (writeCount === 1) await firstWriteGate;
            },
            close: async () => { closed = true; wake(); },
            abort: async () => { closed = true; wake(); },
          }),
        };
        this.readable = {
          getReader: () => ({
            read: async () => {
              while (!chunks.length && !closed) {
                await new Promise((resolve) => { wakeRead = resolve; });
              }
              if (!chunks.length) return { done: true, value: undefined };
              return { done: false, value: chunks.shift() };
            },
          }),
        };
      }
    };
    globalThis.fetch = (url) => {
      const m = String(url).match(/\.(\d+)$/);
      const idx = Number(m[1]) - 1;
      startedAt.push(idx);
      return new Promise((resolve) => {
        deferred[idx] = () => resolve(new Response(partPayloads[idx], { status: 200 }));
      });
    };

    const meta = { path: 'model/v2/test.data.z', parts: partCount, size: partCount * partSize, rawSize: expectedOut.byteLength, encoding: 'deflate-raw' };
    const weightsPromise = loadWeights(meta, null, undefined, { concurrency: 4, partSize });
    // Wait until initial window (0,1,2,3) has started.
    for (let i = 0; i < 10 && startedAt.length < 4; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(startedAt.slice(0, 4), [0, 1, 2, 3], 'initial window fetches 4 parts in parallel');
    // Resolve parts out of order: 3, 2, 1, then 0. Part 4 must start while part 0's writer.write() is STILL blocked!
    deferred[3](); deferred[2](); deferred[1]();
    await new Promise((r) => setTimeout(r, 15));
    deferred[0]();
    for (let i = 0; i < 20 && !startedAt.includes(4); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(startedAt.includes(4), 'part 4 starts fetching without waiting for writer.write(part 0)');
    assert.ok(!startedAt.includes(5), 'window stays strictly bounded while writer.write(part 0) is blocked');
    // Resolve part 4 and release blocked write so part 5 runs and everything finishes in order.
    deferred[4]?.();
    releaseFirstWrite();
    for (let i = 0; i < 20 && !startedAt.includes(5); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(startedAt.includes(5), 'part 5 starts once the sliding window advances');
    deferred[5]?.();
    const out = await weightsPromise;
    assert.deepEqual(out, expectedOut, 'out-of-order completions still reassemble strictly in order');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.caches = origCaches;
    globalThis.DecompressionStream = origDS;
  }
}

// Stale-job error filtering and WebGPU device.lost handling.
{
  assert.equal(isStaleJobError(undefined, 1), true, 'cancelled job error is stale');
  assert.equal(isStaleJobError(2, 1), true, 'superseded job error is stale');
  assert.equal(isStaleJobError(2, 2), false, 'active job error is surfaced');
  assert.equal(isStaleJobError(undefined, undefined), false, 'untagged loading error is surfaced');
  assert.equal(isStaleJobError(2, undefined), false, 'untagged error is surfaced');

  const lostMessages = [];
  bindDeviceLost({ lost: Promise.resolve({ reason: 'unknown', message: 'driver reset' }) }, (msg) => lostMessages.push(msg));
  bindDeviceLost({ lost: Promise.resolve({ reason: 'destroyed', message: 'manual' }) }, (msg) => lostMessages.push(msg));
  bindDeviceLost({}, (msg) => lostMessages.push(msg));
  await Promise.resolve();
  assert.deepEqual(lostMessages, ['GPU device lost: driver reset'], 'device.lost surfaces resets and ignores intentional destroy');

  // WebGPU storage buffer limit check and partial-session cleanup helper.
  assert.equal(requiredStorageBufferBytes(false), 26272800);
  assert.equal(requiredStorageBufferBytes(true), 52545600);
  checkAdapterLimits({ limits: { maxStorageBufferBindingSize: 128 * 1024 * 1024 } }, true);
  checkAdapterLimits({ limits: {} }, true); // missing limit does not falsely reject
  assert.throws(() => checkAdapterLimits({ limits: { maxStorageBufferBindingSize: 32 * 1024 * 1024 } }, true), /buffer limit too small/i);
  assert.doesNotThrow(() => checkAdapterLimits({ limits: { maxStorageBufferBindingSize: 32 * 1024 * 1024 } }, false));
  const released = [];
  await releaseSessions(
    { release: async () => { released.push('enc'); } },
    { release: async () => { throw new Error('already gone'); } },
    null,
    { release: async () => { released.push('sep0'); } },
  );
  assert.deepEqual(released, ['enc', 'sep0'], 'releaseSessions releases all valid sessions ignoring failures');

  // Exponential-backoff download retry: retries 5xx/network, skips 4xx/AbortError, rolls back partial bytes.
  assert.equal(isRetryableDownloadError(new Error('part: HTTP 503')), true);
  assert.equal(isRetryableDownloadError(new Error('part: HTTP 429')), true);
  assert.equal(isRetryableDownloadError(new Error('part: HTTP 408')), true);
  assert.equal(isRetryableDownloadError(new TypeError('Failed to fetch')), true);
  assert.equal(isRetryableDownloadError(new Error('Incomplete model file')), true);
  assert.equal(isRetryableDownloadError(new Error('part: HTTP 404')), false);
  assert.equal(isRetryableDownloadError(new Error('part: HTTP 403')), false);
  assert.equal(isRetryableDownloadError(new DOMException('Aborted', 'AbortError')), false);

  let totalBytes = 0;
  let attempts = 0;
  const result = await retryDownload(async (count) => {
    attempts++;
    count(40);
    if (attempts === 1) throw new Error('encoder.data.z.1: HTTP 503');
    if (attempts === 2) {
      count(60);
      return 'ok';
    }
    throw new Error('should not retry past success');
  }, { onBytes: (d) => { totalBytes += d; }, delays: [0, 0] });
  assert.equal(result, 'ok');
  assert.equal(attempts, 2);
  assert.equal(totalBytes, 100, 'failed attempt bytes rolled back so total stays exact');

  let badAttempts = 0;
  await assert.rejects(() => retryDownload(async () => {
    badAttempts++;
    throw new Error('missing.onnx: HTTP 404');
  }, { delays: [0, 0] }), /HTTP 404/);
  assert.equal(badAttempts, 1, '404 fails immediately without retry');

  const ac = new AbortController();
  let abortAttempts = 0;
  await assert.rejects(() => retryDownload(async () => {
    abortAttempts++;
    ac.abort(new Error('cancelled'));
    throw new Error('part: HTTP 503');
  }, { signal: ac.signal, delays: [100, 100] }), /cancelled|HTTP 503/);
  assert.equal(abortAttempts, 1, 'aborted signal stops retrying immediately');

  // analyzeChunk() ignores NaN/Infinity samples so a bad sample never collapses scale to Infinity/0.
  const dirtyChunk = [Float32Array.of(NaN, Infinity, -Infinity, 0.8), Float32Array.of(0.0, 0.0, 0.0, 0.0)];
  const dirtyInfo = analyzeChunk(dirtyChunk);
  assert.equal(dirtyInfo.silent, false);
  assert.equal(dirtyInfo.dirty, true);
  assert.ok(Number.isFinite(dirtyInfo.scale) && dirtyInfo.scale > 0 && dirtyInfo.scale < 10, `expected finite scale, got ${dirtyInfo.scale}`);
  assert.ok(Math.abs(dirtyInfo.scale - Math.sqrt((0.8 * 0.8) / 5) / 0.1) < 1e-6, 'dirty chunk matches finite-only RMS scale');

  const allNonFinite = analyzeChunk([Float32Array.of(NaN, Infinity, -Infinity)]);
  assert.deepEqual(allNonFinite, { silent: true, scale: 1, dirty: true });

  const cleanQuiet = analyzeChunk([Float32Array.of(0, 0, 0)]);
  assert.deepEqual(cleanQuiet, { silent: true, scale: 1, dirty: false });

  const extremeFinite = analyzeChunk([Float32Array.of(1e20, -1e20)]);
  assert.equal(extremeFinite.silent, false);
  assert.equal(extremeFinite.dirty, false);
  assert.ok(Number.isFinite(extremeFinite.scale) && extremeFinite.scale > 0, 'overflowing sumSq stays finite via peak fallback');
}

// Mixer iOS Safari recovery: statechange sync, resume rejection, NaN guards, explicit node disconnect.
{
  let latestCtx;
  let resumeBehavior = () => Promise.resolve();
  let disconnects = 0;
  class MockAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.state = 'running';
      this.destination = {};
      this.listeners = new Map();
      this.sources = [];
      latestCtx = this;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.set(type, (this.listeners.get(type) || []).filter((f) => f !== fn));
    }
    emit(type) {
      for (const fn of this.listeners.get(type) || []) fn();
    }
    resume() { return resumeBehavior(); }
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime(v) { this.lastTarget = v; } },
        connect() {},
        disconnect() { disconnects++; },
      };
    }
    createStereoPanner() {
      return {
        pan: { value: 0, setTargetAtTime(v) { this.lastTarget = v; this.value = v; } },
        connect() {},
        disconnect() { disconnects++; },
      };
    }
    createBufferSource() {
      const src = {
        buffer: null,
        onended: null,
        playbackRate: { value: 1, setValueAtTime(v) { this.value = v; } },
        connect() {}, start() {}, stop() {}, disconnect() { disconnects++; },
      };
      this.sources.push(src);
      return src;
    }
  }
  const origSession = Object.getOwnPropertyDescriptor(globalThis.navigator ?? {}, 'audioSession');
  let changes = 0;
  const mixer = new Mixer(() => { changes++; }, MockAudioContext);
  mixer.play(); // 0 tracks: safe no-op
  assert.equal(mixer.playing, false);
  mixer.load([{ duration: 10 }, { duration: 10 }]);
  mixer.seek(NaN);
  assert.equal(mixer.position, 0, 'NaN seek is ignored');
  mixer.seek(-5);
  assert.equal(mixer.position, 0, 'negative seek clamps to 0');
  mixer.seek(25);
  assert.equal(mixer.position, 10, 'overshoot seek clamps to duration');

  mixer.play(NaN);
  assert.equal(mixer.playing, true);
  assert.equal(mixer.position, 0, 'NaN play wraps safely to 0');
  latestCtx.currentTime = 3.03; // 2.0 s elapsed after 0.03 s start offset
  latestCtx.state = 'interrupted';
  latestCtx.emit('statechange');
  assert.equal(mixer.playing, false, 'interrupted state pauses mixer');
  assert.ok(Math.abs(mixer.position - 2.0) < 1e-6, 'interrupted state snapshots exact playhead position');
  assert.ok(disconnects >= 4, 'interrupted state disconnects both source and fade nodes immediately');

  // resume() rejection pauses cleanly without losing playhead.
  const beforeReject = disconnects;
  latestCtx.state = 'running';
  resumeBehavior = () => Promise.reject(new Error('blocked'));
  mixer.play(4.5);
  await Promise.resolve();
  assert.equal(mixer.playing, false, 'rejected resume pauses cleanly');
  assert.equal(mixer.position, 4.5, 'rejected resume keeps requested position');
  assert.ok(disconnects >= beforeReject + 4, 'rejected resume disconnects nodes');

  // Normal onended disconnects nodes and resets position to 0.
  const beforeEnd = disconnects;
  resumeBehavior = () => Promise.resolve();
  mixer.play(1.0);
  const activeSrc = latestCtx.sources.at(-2);
  activeSrc.onended();
  assert.equal(mixer.playing, false);
  assert.equal(mixer.position, 0);
  assert.ok(disconnects >= beforeEnd + 4, 'onended disconnects source and fade nodes');

  // Per-stem gain clamping, mute/solo preservation, hasChanges(), and reset().
  assert.equal(mixer.hasChanges(), false, 'fresh mixer has no changes');
  mixer.setLevel(mixer.tracks[0], 1.8);
  assert.equal(mixer.tracks[0].level, 1.5, 'gain clamps to 150% max');
  assert.equal(mixer.tracks[0].gain.gain.lastTarget, 1.5);
  mixer.setLevel(mixer.tracks[0], -0.5);
  assert.equal(mixer.tracks[0].level, 0, 'gain clamps to 0% min');
  mixer.setLevel(mixer.tracks[0], 0.6);
  mixer.toggle(mixer.tracks[0], 'muted');
  assert.equal(mixer.tracks[0].gain.gain.lastTarget, 0, 'mute overrides level to 0');
  mixer.toggle(mixer.tracks[0], 'muted');
  assert.equal(mixer.tracks[0].gain.gain.lastTarget, 0.6, 'unmute restores custom level');
  assert.equal(mixer.hasChanges(), true, 'custom level marks mixer changed');
  mixer.toggle(mixer.tracks[1], 'solo');
  // Per-stem pan clamping and reset.
  mixer.setPan(mixer.tracks[0], -1.8);
  assert.equal(mixer.tracks[0].pan, -1, 'pan clamps to -1 min');
  assert.equal(mixer.tracks[0].panner.pan.lastTarget, -1);
  mixer.setPan(mixer.tracks[0], 1.8);
  assert.equal(mixer.tracks[0].pan, 1, 'pan clamps to +1 max');
  assert.equal(mixer.tracks[0].panner.pan.lastTarget, 1);
  mixer.setPan(mixer.tracks[0], NaN);
  assert.equal(mixer.tracks[0].pan, 0, 'NaN pan resets to center');
  mixer.setPan(mixer.tracks[0], -0.5);
  assert.equal(mixer.hasChanges(), true, 'off-center pan marks mixer changed');
  mixer.reset();
  assert.equal(mixer.hasChanges(), false, 'reset clears mute, solo, levels, and pan');
  assert.equal(mixer.tracks[0].level, 1);
  assert.equal(mixer.tracks[0].gain.gain.lastTarget, 1);
  assert.equal(mixer.tracks[0].pan, 0);
  assert.equal(mixer.tracks[0].panner.pan.lastTarget, 0);
  assert.equal(mixer.tracks[1].solo, false);

  // Loop toggle and A/B practice section markers with hardware source.loop sync & wrapped time().
  mixer.toggleLoop();
  assert.equal(mixer.loop, true);
  assert.deepEqual(mixer.loopRange(), { start: 0, end: 10 });
  mixer.play(1.0);
  const loopSrc = latestCtx.sources.at(-2);
  assert.equal(loopSrc.loop, true);
  assert.equal(loopSrc.loopStart, 0);
  assert.equal(loopSrc.loopEnd, 10);

  mixer.setLoopIn(2.0);
  mixer.setLoopOut(6.0);
  assert.deepEqual(mixer.loopRange(), { start: 2, end: 6 });
  mixer.play(2.0);
  mixer.startedAt = 1.03;
  latestCtx.currentTime = 6.53; // 5.5 s elapsed from 2.0 -> raw 7.5 wraps inside [2, 6) to 3.5
  assert.ok(Math.abs(mixer.time() - 3.5) < 1e-6, 'looped time() wraps accurately inside [A, B)');
  mixer.setLoopIn(7.0);
  assert.equal(mixer.loopEnd, null, 'setting A past B clears invalid B');
  assert.deepEqual(mixer.loopRange(), { start: 7.0, end: 10 }, 'single-sided A marker loops [A, end]');
  mixer.clearLoop();
  mixer.setLoopOut(4.0);
  assert.deepEqual(mixer.loopRange(), { start: 0, end: 4.0 }, 'single-sided B marker loops [0, B]');
  mixer.setLoopIn(9.9);
  assert.deepEqual(mixer.loopRange(), { start: 0, end: 10 }, 'span < 0.25 s falls back safely to full song');
  mixer.setLoopIn(3.0);
  mixer.setLoopOut(6.0);
  mixer.setLoopIn(NaN);
  mixer.setLoopOut(NaN);
  mixer.setLoopIn(Infinity);
  mixer.setLoopOut(-Infinity);
  assert.deepEqual(mixer.loopRange(), { start: 3, end: 6 }, 'non-finite loop marker updates are ignored');
  mixer.clearLoop();
  assert.equal(mixer.loop, false);
  assert.equal(mixer.loopRange(), null);

  // Playback speed clamping, mid-playback re-anchoring, and rate-scaled time().
  mixer.setRate(0.25);
  assert.equal(mixer.rate, 0.5, 'rate clamps to 0.5x min');
  mixer.setRate(2.5);
  assert.equal(mixer.rate, 1.5, 'rate clamps to 1.5x max');
  mixer.setRate(0.5);
  mixer.play(1.0);
  const speedSrc = latestCtx.sources.at(-2);
  assert.equal(speedSrc.playbackRate.value, 0.5);
  mixer.startedAt = 10.0;
  latestCtx.currentTime = 14.0; // 4s real @ 0.5x = 2s song -> 3.0s
  assert.ok(Math.abs(mixer.time() - 3.0) < 1e-6, 'time() scales by playback rate');
  mixer.setRate(1.5);
  assert.ok(Math.abs(mixer.position - 3.0) < 1e-6, 'mid-playback rate change re-anchors position');
  assert.equal(speedSrc.playbackRate.value, 1.5);
  latestCtx.currentTime = 16.0; // 2s real @ 1.5x = 3s song -> 6.0s
  assert.ok(Math.abs(mixer.time() - 6.0) < 1e-6, 'time() advances at new rate after change');
  mixer.load([{ duration: 10 }, { duration: 10 }]);
  assert.equal(mixer.rate, 1, 'loading a new song resets playback speed to 1x');

  // Mono audition check toggles master bus channelCount 2 <-> 1 without touching exports.
  assert.equal(mixer.mono, false);
  assert.equal(mixer.bus.channelCount, 2);
  assert.equal(mixer.bus.channelCountMode, 'max');
  mixer.toggleMono();
  assert.equal(mixer.mono, true);
  assert.equal(mixer.bus.channelCount, 1);
  assert.equal(mixer.bus.channelCountMode, 'explicit');
  assert.equal(mixer.bus.channelInterpretation, 'speakers');
  mixer.toggleMono();
  assert.equal(mixer.mono, false);
  assert.equal(mixer.bus.channelCount, 2);
  assert.equal(mixer.bus.channelCountMode, 'max');

  mixer.dispose();
  assert.equal(mixer.bus, null, 'dispose releases master bus node');
  assert.equal(mixer.mono, false, 'dispose resets mono check');
  assert.equal(mixer.ctx, null, 'dispose closes and nulls AudioContext');
  assert.ok(changes >= 4);

  // Additional resilience checks: setRate during lookahead, zero-duration play, duplicate setLevel/setPan,
  // suspended resume grace period, reload after dispose, and pending timer cleanup.
  let closed = 0;
  let heldCount = 0;
  let heldFallbackSet = 0;
  class ResilienceCtx extends MockAudioContext {
    close() { closed++; return Promise.resolve(); }
    createGain() {
      return {
        gain: {
          value: 0.7,
          setValueAtTime() { heldFallbackSet++; },
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          cancelAndHoldAtTime() { heldCount++; },
          setTargetAtTime(v) { this.lastTarget = v; this.value = v; },
        },
        connect() {},
        disconnect() { disconnects++; },
      };
    }
  }
  let resChanges = 0;
  const rMixer = new Mixer(() => { resChanges++; }, ResilienceCtx);
  rMixer.load([{ duration: 0 }, { duration: 0 }]);
  rMixer.play(0);
  assert.equal(rMixer.playing, false, 'zero-duration buffer play is a safe no-op');

  rMixer.load([{ duration: 10 }, { duration: 10 }]);
  const c0 = resChanges;
  rMixer.setLevel(rMixer.tracks[0], 1);
  rMixer.setPan(rMixer.tracks[0], 0);
  assert.equal(resChanges, c0, 'duplicate level/pan updates skip redundant onChange');

  // setRate within 30 ms start lookahead must not pull startedAt before scheduled audio start.
  rMixer.play(2.0);
  const scheduledStart = rMixer.startedAt;
  latestCtx.currentTime = scheduledStart - 0.02;
  rMixer.setRate(1.25);
  assert.equal(rMixer.startedAt, scheduledStart, 'setRate preserves pending lookahead startedAt');
  assert.equal(rMixer.position, 2.0, 'setRate during lookahead keeps exact position');

  // pause() cancels future ramps click-free using cancelAndHoldAtTime when available.
  const heldBefore = heldCount;
  rMixer.pause();
  assert.ok(heldCount >= heldBefore + 2, 'pause uses cancelAndHoldAtTime on active fade nodes');

  // Starting while suspended must not abort on an intermediate suspended statechange.
  latestCtx.state = 'suspended';
  rMixer.play(1.5);
  latestCtx.emit('statechange');
  assert.equal(rMixer.playing, true, 'suspended statechange during active resume does not abort playback');
  latestCtx.state = 'interrupted';
  latestCtx.emit('statechange');
  assert.equal(rMixer.playing, false, 'interrupted statechange still pauses playback even while resuming');

  // dispose() closes ctx, clears pending timers, and allows clean reload with a new ctx.
  latestCtx.state = 'running';
  rMixer.play(1.0);
  rMixer.pause(); // schedules pending disconnect timer
  assert.ok(rMixer._pendingTimers.size > 0, 'pause queues pending disconnect timer');
  rMixer.dispose();
  assert.equal(rMixer._pendingTimers.size, 0, 'dispose cancels all pending disconnect timers');
  assert.equal(closed, 1, 'dispose closes AudioContext');
  assert.equal(rMixer.ctx, null);
  rMixer.load([{ duration: 8 }, { duration: 8 }]);
  assert.ok(rMixer.ctx !== null, 'mixer can reload cleanly after dispose');
  rMixer.dispose();
  assert.equal(closed, 2, 'second dispose closes the reloaded AudioContext');
  // Firefox/no-cancelAndHoldAtTime fallback computes ramp height from per-node fadeStart (unaffected by setRate).
  let fallbackVals = [];
  class FallbackCtx extends MockAudioContext {
    close() { closed++; return Promise.resolve(); }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime(v) { fallbackVals.push(v); heldFallbackSet++; },
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime(v) { this.lastTarget = v; },
        },
        connect() {},
        disconnect() { disconnects++; },
      };
    }
  }
  const fMixer = new Mixer(() => {}, FallbackCtx);
  fMixer.load([{ duration: 10 }, { duration: 10 }]);
  fMixer.play(0);
  const fStart = fMixer.startedAt;
  latestCtx.currentTime = fStart + 0.006; // 6 ms into 12 ms fade-in -> 0.5
  fallbackVals = [];
  fMixer.pause();
  assert.equal(fallbackVals.length, 2, 'mid-fade-in fallback fires once per track');
  assert.ok(heldFallbackSet >= 2, 'fallback uses setValueAtTime when cancelAndHoldAtTime is missing');
  assert.ok(fallbackVals.every((v) => Math.abs(v - 0.5) < 1e-6), `mid-fade-in fallback holds 0.5 (got ${fallbackVals})`);
  // After setRate shifts startedAt later, post-fade-in pause must still hold 1.0 (uses node.fadeStart).
  latestCtx.currentTime = 2.0;
  fMixer.play(1.0);
  latestCtx.currentTime = 3.0;
  fMixer.setRate(1.25); // moves fMixer.startedAt to 3.0 while node.fadeStart stays 2.03
  latestCtx.currentTime = 3.002;
  fallbackVals = [];
  fMixer.pause();
  assert.equal(fallbackVals.length, 2, 'post-fade-in fallback fires once per track');
  assert.ok(fallbackVals.every((v) => Math.abs(v - 1.0) < 1e-6), `post-fade-in fallback after setRate holds 1.0 (got ${fallbackVals})`);
  fMixer.dispose();
  // _syncGains() uses cancelAndHoldAtTime when available (and falls back cleanly to cancelScheduledValues).
  let syncHeld = 0;
  class SyncHoldCtx extends MockAudioContext {
    close() { closed++; return Promise.resolve(); }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          cancelAndHoldAtTime() { syncHeld++; },
          setTargetAtTime(v) { this.lastTarget = v; },
        },
        connect() {},
        disconnect() { disconnects++; },
      };
    }
  }
  const sMixer = new Mixer(() => {}, SyncHoldCtx);
  sMixer.load([{ duration: 10 }, { duration: 10 }]);
  sMixer.toggle(null, 'muted');
  sMixer.toggle(sMixer.tracks[0], 'muted');
  assert.equal(syncHeld, 2, '_syncGains calls cancelAndHoldAtTime on every track');
  sMixer.dispose();
  if (origSession) Object.defineProperty(globalThis.navigator, 'audioSession', origSession);
}

// Custom mixdown sums audible stems with per-stem gains and applies headroom on non-float formats.
{
  const a = [Float32Array.of(0.7, -0.7, 0.2), Float32Array.of(0.5, -0.5, 0.1)];
  const b = [Float32Array.of(0.6, -0.6, 0.2), Float32Array.of(0.4, -0.4, 0.1)];
  const pcmMix = mixStems([{ channels: a, gain: 1 }, { channels: b, gain: 1 }], 'wav_24');
  assert.ok(Math.abs(pcmMix.channels[0][0] - 1.3) < 1e-6);
  assert.ok(Math.abs(pcmMix.gain - MIX_TRUE_PEAK_CEIL / 1.3) < 1e-6, 'non-float mixdown normalizes peaks to <= -0.1 dBTP');
  assert.ok(estimateTruePeak([pcmMix.channels[0].map((v) => v * pcmMix.gain), pcmMix.channels[1].map((v) => v * pcmMix.gain)]) <= MIX_TRUE_PEAK_CEIL + 1e-6);

  // Inter-sample peak (4x Catmull-Rom) overshoot is caught even when sample peak <= 1.0.
  const ispTone = Float32Array.from({ length: 256 }, (_, i) => (0.95 / Math.SQRT1_2) * Math.sin(((i + 0.5) * Math.PI) / 2));
  const ispMix = mixStems([{ channels: [ispTone, ispTone], gain: 1 }], 'wav_24');
  assert.ok(ispMix.gain < 1, 'ISP overshoot triggers attenuation even when sample peaks <= 1.0');
  const normIsp = estimateTruePeak([ispTone.map((v) => v * ispMix.gain), ispTone.map((v) => v * ispMix.gain)]);
  assert.ok(normIsp <= MIX_TRUE_PEAK_CEIL + 1e-5, `ISP-limited mix stays <= -0.1 dBTP (got ${normIsp})`);

  const f32Mix = mixStems([{ channels: a, gain: 1 }, { channels: b, gain: 1 }], 'wav_32');
  assert.equal(f32Mix.gain, 1, 'wav_32 mixdown preserves float headroom');

  const weighted = mixStems([{ channels: a, gain: 0.5 }, { channels: b, gain: 0 }], 'wav_24');
  assert.equal(weighted.gain, 1, 'quiet mixdown stays unattenuated');
  assert.ok(Math.abs(weighted.channels[0][0] - 0.35) < 1e-6, 'per-stem gain weighting is exact');

  // Non-finite samples must not silence mixdown or leak NaN/Infinity into output (center and panned paths).
  const dirty = [Float32Array.of(NaN, Infinity, -Infinity, 0.5), Float32Array.of(0.5, NaN, Infinity, -Infinity)];
  assert.equal(estimateTruePeak(dirty), 0.5, 'estimateTruePeak skips non-finite samples and windows');
  const cleanMix = mixStems([{ channels: dirty, gain: 1 }], 'wav_24');
  assert.equal(cleanMix.gain, 1, 'non-finite samples never collapse mixdown gain to 0');
  assert.deepEqual(Array.from(cleanMix.channels[0]), [0, 0, 0, 0.5], 'mixStems sanitizes non-finite samples to 0');
  assert.deepEqual(Array.from(cleanMix.channels[1]), [0.5, 0, 0, 0], 'mixStems sanitizes non-finite right channel to 0');
  const cleanCompanion = [Float32Array.of(0.2, 0.2, 0.2, 0.2), Float32Array.of(0.1, 0.1, 0.1, 0.1)];
  const dirtyPanL = mixStems([
    { channels: cleanCompanion, gain: 1, pan: 0 },
    { channels: dirty, gain: 0.8, pan: -0.5 },
  ], 'wav_32');
  const c45 = Math.SQRT1_2 * 0.8;
  assert.ok(Math.abs(dirtyPanL.channels[0][0] - (0.2 + 0.5 * c45)) < 1e-6, 'dirty fallback preserves clean companion + valid left-pan R->L sample');
  assert.ok(Math.abs(dirtyPanL.channels[1][0] - (0.1 + 0.5 * c45)) < 1e-6, 'dirty fallback preserves clean companion + valid left-pan R sample');
  assert.ok(Math.abs(dirtyPanL.channels[0][3] - (0.2 + 0.5 * 0.8)) < 1e-6, 'dirty fallback preserves clean companion + valid left-pan L sample');
  assert.ok(Math.abs(dirtyPanL.channels[1][3] - 0.1) < 1e-6);
  const dirtyPanR = mixStems([
    { channels: cleanCompanion, gain: 1, pan: 0 },
    { channels: dirty, gain: 0.8, pan: 0.5 },
  ], 'wav_32');
  assert.ok(Math.abs(dirtyPanR.channels[0][3] - (0.2 + 0.5 * c45)) < 1e-6, 'dirty fallback preserves clean companion + valid right-pan L sample');
  assert.ok(Math.abs(dirtyPanR.channels[1][3] - (0.1 + 0.5 * c45)) < 1e-6, 'dirty fallback preserves clean companion + valid right-pan L->R sample');
  assert.ok(Math.abs(dirtyPanR.channels[0][0] - 0.2) < 1e-6);
  assert.ok(Math.abs(dirtyPanR.channels[1][0] - (0.1 + 0.5 * 0.8)) < 1e-6);
  // Mono single-channel buffer uses exact W3C mono-to-stereo equal-power pan law (no +6 dB boost on hard pan).
  const monoStem = [Float32Array.of(0.5, -0.5)];
  const monoPanR = mixStems([{ channels: monoStem, gain: 1, pan: 1 }], 'wav_32');
  assert.ok(Math.abs(monoPanR.channels[0][0]) < 1e-6 && Math.abs(monoPanR.channels[1][0] - 0.5) < 1e-6, 'mono hard-pan right stays at 0.5 (no +6 dB boost)');
  const monoPanL = mixStems([{ channels: monoStem, gain: 1, pan: -1 }], 'wav_32');
  assert.ok(Math.abs(monoPanL.channels[0][0] - 0.5) < 1e-6 && Math.abs(monoPanL.channels[1][0]) < 1e-6, 'mono hard-pan left stays at 0.5');
  // Mismatched stem lengths stop at shorter stem without reading undefined/triggering NaN fallback.
  const mismatchMix = mixStems([
    { channels: [Float32Array.of(0.2, 0.2, 0.2, 0.2), Float32Array.of(0.2, 0.2, 0.2, 0.2)], gain: 1 },
    { channels: [Float32Array.of(0.1, 0.1), Float32Array.of(0.1, 0.1)], gain: 1 },
  ], 'wav_32');
  assert.ok(Math.abs(mismatchMix.channels[0][0] - 0.3) < 1e-6 && Math.abs(mismatchMix.channels[0][3] - 0.2) < 1e-6);

  // Constant-power pan law in mixStems() matches W3C Web Audio StereoPannerNode (stereo->stereo).
  const monoIn = [Float32Array.of(0.4), Float32Array.of(0.2)];
  const pCenter = mixStems([{ channels: monoIn, gain: 1, pan: 0 }], 'wav_32');
  assert.ok(Math.abs(pCenter.channels[0][0] - 0.4) < 1e-6 && Math.abs(pCenter.channels[1][0] - 0.2) < 1e-6, 'pan=0 is exact bypass');
  const pLeft = mixStems([{ channels: monoIn, gain: 1, pan: -1 }], 'wav_32');
  assert.ok(Math.abs(pLeft.channels[0][0] - 0.6) < 1e-6 && Math.abs(pLeft.channels[1][0]) < 1e-6, 'pan=-1 hard-pans L+R to left');
  const pRight = mixStems([{ channels: monoIn, gain: 1, pan: 1 }], 'wav_32');
  assert.ok(Math.abs(pRight.channels[0][0]) < 1e-6 && Math.abs(pRight.channels[1][0] - 0.6) < 1e-6, 'pan=+1 hard-pans L+R to right');
  const pHalfL = mixStems([{ channels: monoIn, gain: 1, pan: -0.5 }], 'wav_32');
  assert.ok(Math.abs(pHalfL.channels[0][0] - (0.4 + 0.2 * Math.SQRT1_2)) < 1e-6);
  assert.ok(Math.abs(pHalfL.channels[1][0] - 0.2 * Math.SQRT1_2) < 1e-6);
  const pHalfR = mixStems([{ channels: monoIn, gain: 1, pan: 0.5 }], 'wav_32');
  assert.ok(Math.abs(pHalfR.channels[0][0] - 0.4 * Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs(pHalfR.channels[1][0] - (0.2 + 0.4 * Math.SQRT1_2)) < 1e-6);

  assert.throws(() => mixStems([], 'wav_24'), /No audible stems/);

  // Shared true-peak headroom across individual/batch/ZIP stem exports (-0.1 dBTP, sum-coherent).
  const quietStem = [Float32Array.of(0.2, -0.3, 0.1), Float32Array.of(0.1, -0.2, 0.05)];
  const hotIspStem = [ispTone, ispTone];
  assert.equal(stemsTruePeakGain([quietStem], 'wav_24'), 1, 'quiet stems stay unattenuated');
  assert.equal(stemsTruePeakGain([hotIspStem], 'wav_32'), 1, 'wav_32 preserves floating-point headroom');
  const sharedGain = stemsTruePeakGain([quietStem, hotIspStem], 'wav_24');
  assert.ok(sharedGain < 1, 'shared gain catches inter-sample peak overshoot on any stem');
  assert.ok(estimateTruePeak([ispTone.map((v) => v * sharedGain), ispTone.map((v) => v * sharedGain)]) <= MIX_TRUE_PEAK_CEIL + 1e-5, 'shared gain caps true peak at <= -0.1 dBTP');

  // Block-skipping estimateTruePeak matches naive 4x polyphase Kaiser-sinc scan including Fs/4 and NaN/Infinity handling.
  const mixedSignal = [
    Float32Array.from({ length: 500 }, (_, i) => (i > 200 && i < 240 ? 0.92 * Math.sin((i + 0.5) * 1.45) : 0.1 * Math.sin(i * 0.1))),
    Float32Array.from({ length: 500 }, (_, i) => 0.15 * Math.cos(i * 0.07)),
  ];
  const tpFast = estimateTruePeak(mixedSignal);
  const besselI0Ref = (x) => {
    let sum = 1, term = 1;
    const y = x * x * 0.25;
    for (let k = 1; k < 25; k++) { term *= y / (k * k); sum += term; if (term < 1e-16 * sum) break; }
    return sum;
  };
  const tpPhases = [1, 2, 3].map((p) => {
    const frac = p / 4, h = new Float64Array(12), i0b = besselI0Ref(6.0);
    let sum = 0;
    for (let k = 0; k < 12; k++) {
      const t = (k - 5) - frac, u = t / 6;
      const w = Math.abs(u) <= 1 ? besselI0Ref(6.0 * Math.sqrt(Math.max(0, 1 - u * u))) / i0b : 0;
      h[k] = (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * w;
      sum += h[k];
    }
    for (let k = 0; k < 12; k++) h[k] /= sum;
    return h;
  });
  let tpRef = 0;
  for (const ch of mixedSignal) {
    const n = ch.length;
    for (let i = 0; i < n; i++) if (Math.abs(ch[i]) > tpRef) tpRef = Math.abs(ch[i]);
    for (let i = 0; i < n; i++) {
      for (const h of tpPhases) {
        let v = 0;
        for (let k = 0; k < 12; k++) {
          const idx = i - 5 + k;
          v += h[k] * ch[idx < 0 ? 0 : idx >= n ? n - 1 : idx];
        }
        if (Math.abs(v) > tpRef) tpRef = Math.abs(v);
      }
    }
  }
  assert.ok(Math.abs(tpFast - tpRef) < 1e-12, `block-skipping true peak matches 4x polyphase reference (${tpFast} vs ${tpRef})`);
  const fs4 = Float32Array.from({ length: 128 }, (_, i) => ((i >> 1) & 1) ? -1 : 1);
  const tpFs4 = estimateTruePeak([fs4]);
  assert.ok(tpFs4 >= 1.40 && tpFs4 <= 1.47, `4x polyphase catches Fs/4 inter-sample peak + edge overshoot (got ${tpFs4})`);
  assert.ok(Math.abs(estimateTruePeak([fs4.subarray(20, 108)]) - Math.SQRT2) < 0.06, 'Fs/4 slice true peak tracks sqrt(2)');
  assert.ok(Math.abs(estimateTruePeak([Float32Array.of(0.5, 0.5, 0.5)]) - 0.5) < 1e-12, 'clamped edge extension preserves exact DC peak');
  assert.equal(estimateTruePeak([Float32Array.of(NaN, Infinity, -Infinity)]), 0, 'all non-finite channels return 0');

  // sliceWithFades slices [startS, endS] with click-free C¹ Hann micro-fades without mutating source.
  const dcSrc = [new Float32Array(44100).fill(0.8), new Float32Array(44100).fill(-0.6)];
  const sliced = sliceWithFades(dcSrc, 44100, 0.25, 0.75, 5);
  assert.equal(sliced[0].length, 22050, '0.5 s slice at 44.1 kHz has exact 22050 samples');
  assert.equal(sliced[0][0], 0, 'fade-in starts at exact 0');
  assert.equal(sliced[0][sliced[0].length - 1], 0, 'fade-out ends at exact 0');
  assert.ok(Math.abs(sliced[0][11025] - 0.8) < 1e-6, 'interior samples stay untouched');
  assert.ok(Math.abs(sliced[1][11025] - (-0.6)) < 1e-6, 'right channel interior stays untouched');
  assert.equal(dcSrc[0][Math.floor(0.25 * 44100)], Math.fround(0.8), 'source channel is not mutated');
  const tinySlice = sliceWithFades([new Float32Array(100).fill(1)], 44100, 0, 100 / 44100, 5);
  assert.equal(tinySlice[0][0], 0, 'tiny slice caps fade length safely');
  assert.equal(tinySlice[0][50], 1, 'tiny slice interior stays untouched');
  const nanSlice = sliceWithFades(dcSrc, 44100, NaN, Infinity, 5);
  assert.equal(nanSlice[0].length, 44100, 'non-finite slice bounds clamp safely to full length');
  const nanFade = sliceWithFades(dcSrc, 44100, 0, 0.1, NaN);
  assert.equal(nanFade[0].length, 4410, 'non-finite fadeMs safely disables fade');
  assert.ok(Math.abs(nanFade[0][0] - 0.8) < 1e-6);

  // RIFF LIST/INFO metadata chunk on WAV exports (even-byte padding, offsets 0..43 untouched).
  const parseRiffChunks = (bytes) => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = {};
    let off = 12;
    while (off + 8 <= bytes.byteLength) {
      const id = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
      const sz = dv.getUint32(off + 4, true);
      out[id] = { off, sz, payload: bytes.subarray(off + 8, off + 8 + sz) };
      off += 8 + sz + (sz & 1);
    }
    return { riffSize: dv.getUint32(4, true), chunks: out };
  };
  const infoWav = await encodeStem([Float32Array.of(0.1, -0.1, 0.2), Float32Array.of(0.1, -0.1, 0.2)], 44100, 'wav_24', 1, { title: 'Test - Vocals' });
  const parsed = parseRiffChunks(infoWav);
  assert.equal(parsed.riffSize, infoWav.byteLength - 8, 'RIFF size reflects appended LIST/INFO chunk');
  assert.equal(parsed.chunks.data.sz, 3 * 6, 'data chunk size stays exact');
  assert.ok(parsed.chunks.LIST, 'LIST chunk appended after data');
  assert.equal(Buffer.from(parsed.chunks.LIST.payload.subarray(0, 4)).toString('ascii'), 'INFO');
  const listText = Buffer.from(parsed.chunks.LIST.payload).toString('utf8');
  assert.ok(listText.includes('INAM') && listText.includes('Test - Vocals'), 'LIST/INFO contains INAM title');
  assert.ok(listText.includes('ISFT') && listText.includes('Protocodus Stemmer'), 'LIST/INFO contains ISFT software');
  // Odd-length base WAV gets 1 pad byte before LIST so chunk offsets remain even.
  const oddBase = new Uint8Array(47);
  oddBase.set(Buffer.from('RIFF\x27\x00\x00\x00WAVE', 'latin1'), 0);
  const oddOut = appendWavInfo(oddBase, { title: 'Odd' });
  assert.equal(oddOut[47], 0, 'odd base WAV padded with 0 before LIST');
  assert.equal(Buffer.from(oddOut.subarray(48, 52)).toString('ascii'), 'LIST', 'LIST starts on even byte offset 48');
  assert.equal(new DataView(oddOut.buffer).getUint32(4, true), oddOut.byteLength - 8);

  // Minimal UTF-8 ID3v2.4 header (TIT2 + TSSE, synchsafe sizes, control chars stripped, intact MP3 frames).
  const readSynchsafe = (b, off) => ((b[off] & 0x7f) << 21) | ((b[off + 1] & 0x7f) << 14) | ((b[off + 2] & 0x7f) << 7) | (b[off + 3] & 0x7f);
  const czTitle = 'Píseň č. 1\u0000\n\t - Vocals';
  const id3Mp3 = await encodeStem([Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin(i * 0.05)), Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin(i * 0.05))], 44100, 'mp3_160', 1, { title: czTitle });
  assert.equal(Buffer.from(id3Mp3.subarray(0, 3)).toString('ascii'), 'ID3', 'MP3 export starts with ID3 header');
  assert.equal(id3Mp3[3], 4, 'ID3 major version is 4 (v2.4)');
  assert.equal(id3Mp3[4], 0);
  const tagSize = readSynchsafe(id3Mp3, 6);
  assert.equal(id3Mp3[10 + tagSize], 0xff, 'MP3 sync word follows ID3v2.4 tag immediately');
  assert.equal(id3Mp3[10 + tagSize + 1] & 0xe0, 0xe0, 'valid MPEG audio frame header intact');
  const frames = {};
  let foff = 10;
  while (foff < 10 + tagSize) {
    const fid = Buffer.from(id3Mp3.subarray(foff, foff + 4)).toString('ascii');
    const fsz = readSynchsafe(id3Mp3, foff + 4);
    assert.equal(id3Mp3[foff + 10], 0x03, `${fid} uses UTF-8 encoding`);
    frames[fid] = Buffer.from(id3Mp3.subarray(foff + 11, foff + 10 + fsz)).toString('utf8');
    foff += 10 + fsz;
  }
  assert.equal(foff, 10 + tagSize, 'ID3v2.4 frame sizes sum exactly to synchsafe tag size');
  assert.equal(frames.TIT2, 'Píseň č. 1 - Vocals', 'TIT2 preserves Czech/Slovak UTF-8 and strips control chars');
  assert.equal(frames.TSSE, 'Protocodus Stemmer', 'TSSE carries software name');
  // Long UTF-8 string caps cleanly on codepoint boundary <= 255 bytes.
  const longTagged = prependId3v24(new Uint8Array([0xff, 0xfb]), { title: 'č'.repeat(200) });
  const longSz = readSynchsafe(longTagged, 6);
  assert.ok(readSynchsafe(longTagged, 14) - 1 <= 255, 'TIT2 capped <= 255 UTF-8 bytes');
  assert.equal(longTagged[10 + longSz], 0xff);

  // Minimal FLAC VORBIS_COMMENT metadata block (type 4: TITLE + ENCODER, STREAMINFO MD5 & audio frames verbatim).
  const flacSignal = [Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin(i * 0.05)), Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin(i * 0.03))];
  const rawFlac = await encodeStem(flacSignal, 44100, 'flac_16', 1);
  const taggedFlac = await encodeStem(flacSignal, 44100, 'flac_16', 1, { title: 'Píseň č. 1 - Vocals' });
  assert.equal(Buffer.from(taggedFlac.subarray(0, 4)).toString('ascii'), 'fLaC');
  assert.equal(taggedFlac[4] & 0x80, 0, 'STREAMINFO last-block bit cleared');
  assert.equal(taggedFlac[4] & 0x7f, 0, 'STREAMINFO remains block type 0');
  assert.deepEqual(taggedFlac.subarray(8, 42), rawFlac.subarray(8, 42), 'STREAMINFO payload including MD5 preserved verbatim');
  assert.equal(taggedFlac[42] & 0x7f, 4, 'inserted block is VORBIS_COMMENT (type 4)');
  assert.equal((taggedFlac[42] & 0x80) !== 0, (rawFlac[4] & 0x80) !== 0, 'VORBIS_COMMENT inherits STREAMINFO last-block bit');
  const vcLen = (taggedFlac[43] << 16) | (taggedFlac[44] << 8) | taggedFlac[45];
  const vcDv = new DataView(taggedFlac.buffer, taggedFlac.byteOffset + 46, vcLen);
  let voff = 0;
  const vendorLen = vcDv.getUint32(voff, true); voff += 4;
  assert.equal(Buffer.from(taggedFlac.subarray(46 + voff, 46 + voff + vendorLen)).toString('utf8'), 'Protocodus Stemmer');
  voff += vendorLen;
  const commentCount = vcDv.getUint32(voff, true); voff += 4;
  assert.equal(commentCount, 2);
  const parsedComments = [];
  for (let i = 0; i < commentCount; i++) {
    const clen = vcDv.getUint32(voff, true); voff += 4;
    parsedComments.push(Buffer.from(taggedFlac.subarray(46 + voff, 46 + voff + clen)).toString('utf8'));
    voff += clen;
  }
  assert.equal(voff, vcLen, 'VORBIS_COMMENT body length matches sum of fields');
  assert.deepEqual(parsedComments, ['TITLE=Píseň č. 1 - Vocals', 'ENCODER=Protocodus Stemmer']);
  assert.deepEqual(taggedFlac.subarray(46 + vcLen), rawFlac.subarray(42), 'FLAC audio frames preserved verbatim');
  // Non-last STREAMINFO flag preserved when another metadata block follows.
  const multiMeta = rawFlac.slice();
  multiMeta[4] = 0x00;
  const multiTagged = insertFlacVorbisComment(multiMeta, { title: 'Test' });
  assert.equal(multiTagged[42], 0x04, 'non-last flag preserved on inserted VORBIS_COMMENT');
}

// Column-slice Wave peak scan matches naive per-sample scan exactly across odd lengths and offsets.
{
  const naive = (peaks, channels, length, from = 0) => {
    const invStep = peaks.length / length;
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      for (let i = 0; i < ch.length; i++) {
        let col = Math.floor((from + i) * invStep);
        if (col >= peaks.length) col = peaks.length - 1;
        else if (col < 0) continue;
        const level = Math.abs(ch[i]);
        if (level > peaks[col]) peaks[col] = level;
      }
    }
  };
  for (const [length, chunkLen, from] of [
    [1, 1, 0],
    [17, 7, 3],
    [1600, 1600, 0],
    [1601, 400, 1201],
    [CHUNK, HOP, HOP],
    [3 * HOP + 12345, HOP, HOP + 777],
  ]) {
    const ch = [
      Float32Array.from({ length: chunkLen }, (_, i) => Math.sin(i * 0.173) * 0.9),
      Float32Array.from({ length: chunkLen }, (_, i) => Math.cos(i * 0.089) * 0.8),
    ];
    const got = new Float32Array(WAVE_COLUMNS);
    const exp = new Float32Array(WAVE_COLUMNS);
    const chunkPeak = scanPeaksInto(got, ch, length, from);
    naive(exp, ch, length, from);
    assert.deepEqual(got, exp, `wave peak scan matches naive for len=${length} chunk=${chunkLen} from=${from}`);
    let expectedPeak = 0;
    for (const c of ch) for (let i = 0; i < c.length; i++) expectedPeak = Math.max(expectedPeak, Math.abs(c[i]));
    assert.equal(chunkPeak, expectedPeak, `scanPeaksInto returns exact chunk peak for len=${length}`);
  }
  // Confirm incremental peak across chunks > 1.0 matches full-buffer headroom scan.
  const peaks = new Float32Array(WAVE_COLUMNS);
  let runPeak = 1;
  runPeak = Math.max(runPeak, scanPeaksInto(peaks, [Float32Array.of(0.4, -0.8), Float32Array.of(0.2, 0.5)], 4, 0));
  runPeak = Math.max(runPeak, scanPeaksInto(peaks, [Float32Array.of(0.1, -1.35), Float32Array.of(0.3, 0.9)], 4, 2));
  assert.ok(Math.abs(1 / runPeak - 1 / 1.35) < 1e-6, 'incremental headroom matches peak > 1.0 exactly');

  // Non-finite samples must not poison scanPeaksInto peak return or column peaks.
  const dirtyPeaks = new Float32Array(WAVE_COLUMNS);
  const dirtyMax = scanPeaksInto(dirtyPeaks, [Float32Array.of(NaN, Infinity, -0.5)], 3, 0);
  assert.equal(dirtyMax, 0.5, 'scanPeaksInto skips NaN and Infinity samples');
  assert.ok(dirtyPeaks.every((v) => Number.isFinite(v) && v <= 0.5), 'scanPeaksInto keeps all column peaks finite');
  assert.equal(Math.max(...dirtyPeaks), 0.5, 'scanPeaksInto preserves valid finite peak alongside non-finite samples');

  // melSpectrogram edge cases: silence stays finite & uniform, impulse stays finite across all frames.
  const silentMel = melSpectrogram([new Float32Array(CHUNK), new Float32Array(CHUNK)]);
  const melFloor = silentMel[0];
  assert.ok(Number.isFinite(melFloor) && silentMel.every((v) => v === melFloor), 'silent melSpectrogram is finite and uniform');
  const impL = new Float32Array(CHUNK);
  impL[1000] = 0.8;
  const impMel = melSpectrogram([impL, new Float32Array(CHUNK)]);
  assert.ok(impMel.every(Number.isFinite), 'impulse melSpectrogram emits only finite values');

  // Wave.draw() handles null 2d context and wide high-DPR canvases (colScale < 1) without gaps.
  const origRO = globalThis.ResizeObserver;
  const origDpr = globalThis.devicePixelRatio;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.devicePixelRatio = 2;
  try {
    const nullCanvas = { clientWidth: 400, clientHeight: 60, width: 0, height: 0, getContext: () => null };
    const nullWave = new Wave(nullCanvas, '#000', 100);
    assert.doesNotThrow(() => nullWave.draw(), 'Wave.draw ignores null 2d context');
    nullWave.remove();

    const rects = [];
    const wideCanvas = {
      clientWidth: 1920, // width = 3840 @ dpr=2, stride = 6 -> colScale < 1
      clientHeight: 60,
      width: 0,
      height: 0,
      getContext: () => ({ clearRect() {}, fillRect(x, y, w, h) { rects.push({ x, y, w, h }); }, fillStyle: '' }),
    };
    const wideWave = new Wave(wideCanvas, '#123', 1600);
    wideWave.peaks.fill(0.25);
    wideWave.draw();
    assert.equal(rects.length, Math.ceil(3840 / 6), 'wide high-DPR Wave.draw draws every bar without skipping');
    assert.ok(rects.every((r) => r.h > 20), 'narrow bars sample at least one peak column (no zero-height gaps)');
    wideWave.remove();
  } finally {
    globalThis.ResizeObserver = origRO;
    globalThis.devicePixelRatio = origDpr;
  }

  // Round 2 Batch 14 regressions:
  // 1. applyMasks() Float32 overflow guard covers R-channel and olaDrainTail frames.
  const hugeMask = new Float32Array(16 * plane).fill(1e20);
  const hugeSpec = new Float32Array(4 * plane);
  hugeSpec[2 * plane + 800 * BINS + 50] = 1e38; // R-channel near tail -> drains via olaDrainTail
  const hugeOut = applyMasks(hugeMask, hugeSpec);
  for (let s = 0; s < STEMS.length; s++) {
    assert.ok(hugeOut[s][1].every(Number.isFinite), `stem ${s} R-channel drainTail stays finite on Float32 overflow`);
  }

  // 2. mixStems() preserves longer L/R channel tail across mismatched channel lengths (center and panned).
  const unevenCenter = mixStems([
    { channels: [new Float32Array(6).fill(0.25), new Float32Array(3).fill(0.5)], gain: 1, pan: 0 },
  ], 'wav_32');
  assert.ok(Math.abs(unevenCenter.channels[0][5] - 0.25) < 1e-6 && unevenCenter.channels[1][5] === 0);
  const unevenPanR = mixStems([
    { channels: [new Float32Array(6).fill(0.25), new Float32Array(3).fill(0.5)], gain: 1, pan: 1 },
  ], 'wav_32');
  assert.ok(Math.abs(unevenPanR.channels[1][5] - 0.25) < 1e-6 && Math.abs(unevenPanR.channels[0][5]) < 1e-6);
  const unevenPanL = mixStems([
    { channels: [new Float32Array(3).fill(0.2), new Float32Array(6).fill(0.4)], gain: 1, pan: -1 },
  ], 'wav_32');
  assert.ok(Math.abs(unevenPanL.channels[0][5] - 0.4) < 1e-6 && Math.abs(unevenPanL.channels[1][5]) < 1e-6);

  // 3. sliceWithFades() fades shorter secondary channel symmetrically to 0 at its end.
  const unevenSlice = sliceWithFades([new Float32Array(1000).fill(0.5), new Float32Array(200).fill(0.5)], 44100, 0, 1, 5);
  assert.equal(unevenSlice[0][999], 0);
  assert.equal(unevenSlice[1][199], 0);

  // 4. scanPeaksInto() guards non-positive length and non-finite from.
  assert.equal(scanPeaksInto(new Float32Array(WAVE_COLUMNS), [Float32Array.of(0.5)], -10, 0), 0);
  assert.equal(scanPeaksInto(new Float32Array(WAVE_COLUMNS), [Float32Array.of(0.5)], 10, NaN), 0);

  // 5. Mixer.play() cleans up already-started tracks if a later track's source.start() throws.
  let starts = 0;
  let stops = 0;
  let disconnects = 0;
  const fakeMixerCtx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    resume: () => Promise.resolve(),
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() { disconnects += 1; },
      };
    },
    createBufferSource() {
      const idx = starts++;
      return {
        buffer: null,
        playbackRate: { value: 1 },
        connect() {},
        start() { if (idx === 1) throw new Error('second track failed'); },
        stop() { stops += 1; },
        disconnect() { disconnects += 1; },
        onended: null,
      };
    },
  };
  const failMixer = new Mixer(() => {}, function FakeCtx() { return fakeMixerCtx; });
  failMixer.load([{ duration: 4 }, { duration: 4 }]);
  failMixer.play(0);
  assert.equal(failMixer.playing, false, 'Mixer.play resets playing=false when a track fails to start');
  assert.equal(stops, 2, 'Mixer.play stops both tracks on partial start failure');
  assert.equal(disconnects, 4, 'Mixer.play disconnects both sources and fade gains on partial start failure');

  // Wave 1 regressions:
  // 1. readChunk() uneven stereo (short and long songs) never leaks stale scratch bytes or NaN.
  const staleOut = [new Float32Array(CHUNK).fill(99), new Float32Array(CHUNK).fill(99)];
  const unevenShort = [new Float32Array(HOP + 100).fill(0.25), new Float32Array(100).fill(0.5)];
  const gotShort = readChunk(unevenShort, 0, staleOut);
  assert.ok(gotShort[1].every(Number.isFinite), 'short uneven readChunk emits only finite values on R');
  assert.equal(gotShort[1][99], 0.5, 'short uneven readChunk preserves valid R samples');
  assert.equal(gotShort[1][100], 0, 'short uneven readChunk zeroes past shorter R (no stale scratch)');
  assert.equal(gotShort[1][CHUNK - 1], 0, 'short uneven readChunk zeroes reflect region past shorter R');

  const staleLong = [new Float32Array(CHUNK).fill(99), new Float32Array(CHUNK).fill(99)];
  const unevenLong = [new Float32Array(CHUNK + 1000).fill(0.25), new Float32Array(1000).fill(0.5)];
  const gotLong = readChunk(unevenLong, 0, staleLong);
  assert.ok(gotLong[1].every(Number.isFinite), 'long uneven readChunk emits only finite values on R');
  assert.equal(gotLong[1][HOP + 999], 0.5, 'long uneven readChunk preserves valid R samples');
  assert.equal(gotLong[1][HOP + 1000], 0, 'long uneven readChunk zeroes past shorter R (no stale scratch)');
  const gotLongTail = readChunk(unevenLong, 2, staleLong);
  assert.ok(gotLongTail[1].every(Number.isFinite), 'long uneven readChunk tail emits only finite values on R');
  assert.equal(gotLongTail[1][0], 0, 'long uneven readChunk tail zeroes past shorter R');

  // 2. melSpectrogram() uneven stereo (R shorter than L) stays finite.
  const unevenMel = melSpectrogram([new Float32Array(CHUNK).fill(0.1), new Float32Array(1000).fill(0.1)]);
  assert.ok(unevenMel.every(Number.isFinite), 'melSpectrogram handles shorter R channel without NaN');

  // 3. mixStems() preserves full length when a later stem is longer than stemList[0].
  const longerLater = mixStems([
    { channels: [new Float32Array(3).fill(0.1), new Float32Array(3).fill(0.1)], gain: 1 },
    { channels: [new Float32Array(6).fill(0.2), new Float32Array(6).fill(0.2)], gain: 1 },
  ], 'wav_32');
  assert.equal(longerLater.channels[0].length, 6, 'mixStems sizes output to longest stem');
  assert.ok(Math.abs(longerLater.channels[0][5] - 0.2) < 1e-6, 'mixStems keeps tail of longer later stem');

  // 4. sliceWithFades() preserves and fades longer secondary channel when channel 0 is shorter.
  const longerRSlice = sliceWithFades([new Float32Array(200).fill(0.5), new Float32Array(1000).fill(0.5)], 44100, 0, 1, 5);
  assert.equal(longerRSlice[0].length, 200, 'shorter primary channel keeps its length');
  assert.equal(longerRSlice[1].length, 1000, 'longer secondary channel is not truncated');
  assert.equal(longerRSlice[0][199], 0, 'shorter primary channel fades to 0 at end');
  assert.equal(longerRSlice[1][999], 0, 'longer secondary channel fades to 0 at end');

  // 5. Mixer.duration guards NaN/negative durations and clearLoop/toggleLoop preserve wrapped playhead.
  let loopCtxTime = 1.0;
  const loopCtx = {
    state: 'running',
    get currentTime() { return loopCtxTime; },
    destination: {},
    addEventListener() {},
    removeEventListener() {},
    resume: () => Promise.resolve(),
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() {},
      };
    },
    createBufferSource() {
      return {
        buffer: null,
        playbackRate: { value: 1, setValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
        disconnect() {},
        onended: null,
      };
    },
  };
  const loopMixer = new Mixer(() => {}, function LoopCtx() { return loopCtx; });
  loopMixer.load([{ duration: NaN }]);
  assert.equal(loopMixer.duration, 0, 'Mixer.duration returns 0 for NaN');
  loopMixer.load([{ duration: -3 }]);
  assert.equal(loopMixer.duration, 0, 'Mixer.duration returns 0 for negative duration');
  loopMixer.load([{ duration: 10 }, { duration: 10 }]);
  loopMixer.setLoopIn(2.0);
  loopMixer.setLoopOut(6.0);
  loopMixer.play(2.0);
  loopMixer.startedAt = 1.03;
  loopCtxTime = 6.53; // raw = 7.5, wrapped inside [2, 6) = 3.5
  loopMixer.clearLoop();
  assert.ok(Math.abs(loopMixer.position - 3.5) < 1e-6, `clearLoop preserves wrapped playhead 3.5 (got ${loopMixer.position})`);
  loopMixer.setLoopIn(2.0);
  loopMixer.setLoopOut(6.0);
  loopMixer.play(2.0);
  loopMixer.startedAt = 1.03;
  loopCtxTime = 6.53; // raw = 7.5, wrapped = 3.5
  loopMixer.toggleLoop(); // OFF
  assert.ok(Math.abs(loopMixer.position - 3.5) < 1e-6, `toggleLoop OFF preserves wrapped playhead 3.5 (got ${loopMixer.position})`);
  loopMixer.dispose();

  // Wave 2 regressions:
  // 1. Fused Joiner matches exact naive weighted overlap-add across multi-chunk differing predictions.
  for (const jLen of [CHUNK + 1, 3 * HOP, 4 * CHUNK + 12345]) {
    const jFast = new Joiner(jLen);
    const outFast = new Float32Array(jLen);
    const refSum = new Float32Array(jLen);
    const refW = new Float32Array(jLen);
    const FADE_N = CHUNK / 10;
    for (let idx = 0; idx < jFast.count; idx++) {
      const val = Math.sin(idx * 1.7 + 0.3);
      const chunkCh = Float32Array.from({ length: CHUNK }, (_, i) => val + 0.2 * Math.cos(i * 0.001 + idx));
      const { from, stems } = jFast.add(STEMS.map(() => [chunkCh, chunkCh]));
      if (stems[0][0].length) outFast.set(stems[0][0], from);
      const start = (idx - 1) * HOP;
      const first = idx === 0;
      const last = idx === jFast.count - 1;
      for (let i = 0; i < CHUNK; i++) {
        const pos = start + i;
        if (pos < 0 || pos >= jLen) continue;
        let w = 1;
        if (!first && i < FADE_N) w = FADE_WINDOW[i];
        else if (!last && i >= CHUNK - FADE_N) w = FADE_WINDOW[CHUNK - 1 - i];
        refSum[pos] += w * chunkCh[i];
        refW[pos] += w;
      }
    }
    let maxErr = 0;
    for (let i = 0; i < jLen; i++) {
      const e = Math.abs(outFast[i] - refSum[i] / refW[i]);
      if (e > maxErr) maxErr = e;
    }
    assert.ok(maxErr < 2e-6, `fused Joiner matches naive WOLA for len=${jLen} (maxErr=${maxErr})`);
  }

  // 2. estimateTruePeak(channels, initialPeak) is bit-exact with full scan across clean/hot/dirty inputs.
  const tpClean = [
    Float32Array.from({ length: 4096 }, (_, i) => 0.45 * Math.sin(0.019 * i)),
    Float32Array.from({ length: 4096 }, (_, i) => 0.65 * Math.cos(0.41 * i)),
  ];
  let tpCleanMax = 0;
  for (const ch of tpClean) for (let i = 0; i < ch.length; i++) tpCleanMax = Math.max(tpCleanMax, Math.abs(ch[i]));
  assert.equal(estimateTruePeak(tpClean, tpCleanMax), estimateTruePeak(tpClean), 'estimateTruePeak with precomputed peak is bit-exact');
  assert.equal(estimateTruePeak(tpClean, 0), 0, 'estimateTruePeak with initialPeak=0 returns 0 immediately');
  const tpDirty = [Float32Array.of(0.4, 0.5, NaN, 0.6, -Infinity, 0.3, 0.7, 0.2)];
  assert.equal(estimateTruePeak(tpDirty, Math.fround(0.7)), estimateTruePeak(tpDirty), 'estimateTruePeak dirty block matches full scan');

  // Wave 3 leak & crash regressions:
  // 1. Mixer releases source.buffer on disconnect/dispose, clears pending timers on load(),
  //    recreates closed AudioContext, and handles non-finite currentTime safely.
  let w3CtxCount = 0;
  let w3LastCtx = null;
  const w3Sources = [];
  class W3Ctx {
    constructor() {
      w3CtxCount++;
      this.state = 'running';
      this.currentTime = NaN; // also exercises non-finite currentTime guard
      this.destination = {};
      this.listeners = new Map();
      w3LastCtx = this;
    }
    addEventListener(t, fn) { this.listeners.set(t, fn); }
    removeEventListener(t) { this.listeners.delete(t); }
    resume() { return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createGain() {
      return {
        gain: { value: 1, setValueAtTime(v) { assert.ok(Number.isFinite(v)); }, linearRampToValueAtTime(v) { assert.ok(Number.isFinite(v)); }, cancelScheduledValues(v) { assert.ok(Number.isFinite(v)); }, setTargetAtTime(v, t) { assert.ok(Number.isFinite(v) && Number.isFinite(t)); } },
        connect() {},
        disconnect() {},
      };
    }
    createStereoPanner() {
      return {
        pan: { value: 0, cancelScheduledValues(v) { assert.ok(Number.isFinite(v)); }, setTargetAtTime(v, t) { assert.ok(Number.isFinite(v) && Number.isFinite(t)); } },
        connect() {},
        disconnect() {},
      };
    }
    createBufferSource() {
      const s = {
        buffer: null,
        playbackRate: { value: 1, setValueAtTime(v) { assert.ok(Number.isFinite(v)); } },
        connect() {},
        start(t) { assert.ok(Number.isFinite(t)); },
        stop() {},
        disconnect() {},
        onended: null,
      };
      w3Sources.push(s);
      return s;
    }
  }
  const w3Mixer = new Mixer(() => {}, W3Ctx);
  const dummyBuf = { duration: 6 };
  w3Mixer.load([dummyBuf, dummyBuf]);
  for (let i = 0; i < 5; i++) {
    w3Mixer.play(i * 0.5);
    w3Mixer.setLevel(w3Mixer.tracks[0], 0.8);
    w3Mixer.setPan(w3Mixer.tracks[0], 0.25);
    w3Mixer.pause();
  }
  assert.ok(w3Mixer._pendingTimers.size > 0, 'pause queues pending disconnect timers');
  w3Mixer.load([dummyBuf, dummyBuf]);
  assert.equal(w3Mixer._pendingTimers.size, 0, 'load() clears pending timers immediately');
  assert.equal(w3Mixer._pendingNodes.size, 0, 'load() clears pending nodes immediately');
  assert.ok(w3Sources.every((s) => s.buffer === null), 'all disconnected sources release buffer references');
  // Closed AudioContext recreated cleanly on next context access / load().
  w3LastCtx.state = 'closed';
  const prevCount = w3CtxCount;
  w3Mixer.load([dummyBuf]);
  assert.equal(w3CtxCount, prevCount + 1, 'closed AudioContext is replaced with a fresh one');
  w3Mixer.setLoopIn(1.0);
  w3Mixer.setRate(1.25);
  w3Mixer.dispose();
  assert.equal(w3Mixer.position, 0, 'dispose resets position');
  assert.equal(w3Mixer.rate, 1, 'dispose resets rate');
  assert.equal(w3Mixer.loop, false, 'dispose resets loop');
  assert.equal(w3Mixer.loopStart, null, 'dispose resets loopStart');
  assert.equal(w3Mixer.loopEnd, null, 'dispose resets loopEnd');

  // 2. Wave caps oversized canvas backing stores, handles missing ResizeObserver, and drops refs on remove().
  const origRO2 = globalThis.ResizeObserver;
  const origDpr2 = globalThis.devicePixelRatio;
  globalThis.ResizeObserver = undefined;
  globalThis.devicePixelRatio = 2;
  try {
    const giantCanvas = {
      clientWidth: 20000,
      clientHeight: 2000,
      width: 0,
      height: 0,
      getContext: () => ({ clearRect() {}, fillRect() {}, fillStyle: '' }),
    };
    const w3Wave = new Wave(giantCanvas, '#000', 100);
    w3Wave.draw();
    assert.ok(giantCanvas.width <= 8192 && giantCanvas.height <= 8192, 'Wave caps canvas dimensions at 8192');
    assert.ok(giantCanvas.width * giantCanvas.height <= 4_000_000, 'Wave caps canvas pixel area at 4M');
    w3Wave.remove();
    assert.equal(w3Wave.canvas, null, 'Wave.remove releases canvas reference');
    assert.doesNotThrow(() => w3Wave.draw(), 'Wave.draw after remove is a safe no-op');
  } finally {
    globalThis.ResizeObserver = origRO2;
    globalThis.devicePixelRatio = origDpr2;
  }

  // 3. loadWeights rejects invalid rawSize and oversized decompressed streams cleanly.
  const origFetch2 = globalThis.fetch;
  const origCaches2 = globalThis.caches;
  const origDS2 = globalThis.DecompressionStream;
  try {
    globalThis.caches = undefined;
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    await assert.rejects(
      () => loadWeights({ path: 'x.z', parts: 1, size: 4, rawSize: -1, encoding: 'deflate-raw' }),
      /Invalid weights size/i,
    );
    let cancelCount = 0;
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      globalThis.DecompressionStream = class {
        constructor() {
          let outChunks = [];
          let closed = false;
          let wake = null;
          this.writable = {
            getWriter: () => ({
              write: async () => {
                outChunks.push(new Uint8Array(10));
                wake?.();
                // Simulate backpressure where writer.write fails after reader.cancel().
                await new Promise((r) => setTimeout(r, 5));
                if (cancelCount > 0) throw new Error('writer aborted by backpressure');
              },
              close: async () => { closed = true; wake?.(); },
              abort: async () => { closed = true; wake?.(); },
            }),
          };
          this.readable = {
            getReader: () => ({
              read: async () => {
                while (!outChunks.length && !closed) await new Promise((r) => { wake = r; });
                return outChunks.length ? { done: false, value: outChunks.shift() } : { done: true, value: undefined };
              },
              cancel: async () => { cancelCount++; closed = true; wake?.(); },
            }),
          };
        }
      };
      await assert.rejects(
        () => loadWeights({ path: 'x.z', parts: 1, size: 4, rawSize: 5, encoding: 'deflate-raw' }, null, undefined, { partSize: 4 }),
        /exceed expected size/i,
      );
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(cancelCount >= 1, 'pumpOut cancels reader immediately on overflow');
      assert.equal(unhandled.length, 0, 'overflowing stream emits no unhandledRejection');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  } finally {
    globalThis.fetch = origFetch2;
    globalThis.caches = origCaches2;
    globalThis.DecompressionStream = origDS2;
  }

  // 4. Rapid runPipeline cancel+restart cycles leak zero stale flushes.
  for (let cycle = 0; cycle < 10; cycle++) {
    let stop = false;
    const seen = [];
    await runPipeline({
      count: 5,
      prepare: (index) => ({ index, masks: new Float32Array(2) }),
      startGpu: async (item) => { if (item.index === 1) stop = true; return item.masks; },
      flush: (item) => seen.push(item.index),
      yieldLoop: () => Promise.resolve(),
      isCancelled: () => stop,
    });
    assert.deepEqual(seen, [0], `cancel cycle ${cycle} flushes only pre-cancel chunk`);
  }

  // Wave 4 regressions: Mixer uses shared bindAudioRecovery/unlockAudioContext/disposeAudioNode
  // and only writes navigator.audioSession.type when !== 'playback'.
  {
    const origNav = globalThis.navigator;
    let sessionWrites = 0;
    let sessionType = 'ambient';
    const fakeNav = {
      audioSession: {
        get type() { return sessionType; },
        set type(v) { sessionWrites++; sessionType = v; },
      },
    };
    Object.defineProperty(globalThis, 'navigator', { value: fakeNav, configurable: true });
    let unlocked = 0;
    let ctxState = 'suspended';
    let removedState = 0;
    const w4Ctx = {
      get state() { return ctxState; },
      currentTime: 0,
      destination: {},
      addEventListener() {},
      removeEventListener(t) { if (t === 'statechange') removedState++; },
      createBuffer: () => ({}),
      createGain: () => ({
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() {},
      }),
      createBufferSource: () => ({
        buffer: null,
        playbackRate: { value: 1 },
        connect() {},
        start() { if (ctxState !== 'running') unlocked++; },
        stop() {},
        disconnect() {},
        onended: null,
      }),
      resume: () => { ctxState = 'running'; return Promise.resolve(); },
    };
    try {
      const m4 = new Mixer(() => {}, function W4Ctx() { return w4Ctx; });
      m4.load([{ duration: 4 }]);
      m4.play(0);
      assert.equal(sessionWrites, 1, 'audioSession.type set once when not playback');
      assert.equal(sessionType, 'playback');
      assert.ok(unlocked >= 1, 'suspended play triggers unlockAudioContext silent kick');
      await Promise.resolve();
      m4.play(0);
      assert.equal(sessionWrites, 1, 'audioSession.type not rewritten when already playback');
      m4.dispose();
      assert.equal(removedState, 1, 'dispose unbinds bindAudioRecovery statechange listener');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true });
    }
  }

  // Wave 5 fuzz & boundary stress tests:
  // 1. Extreme Float64 / subnormal / overflowing-sum inputs stay finite and never collapse to NaN.
  {
    const f64Huge = [Float64Array.of(1e307, 1e307, 1e307, 1e307, 1e307)];
    const tpHuge = estimateTruePeak(f64Huge);
    assert.ok(Number.isFinite(tpHuge) && tpHuge >= 1e307, `extreme Float64 estimateTruePeak stays finite (got ${tpHuge})`);
    const subTp = estimateTruePeak([Float32Array.of(1e-45, -1e-45, 1e-40)]);
    assert.ok(Number.isFinite(subTp) && subTp > 0, 'subnormal estimateTruePeak stays finite');
    const ovSum = mixStems([
      { channels: [Float32Array.of(3e38, 0.5), Float32Array.of(3e38, 0.5)], gain: 1 },
      { channels: [Float32Array.of(3e38, 0.5), Float32Array.of(3e38, 0.5)], gain: 1 },
    ], 'wav_24');
    assert.ok(ovSum.channels[0].every(Number.isFinite) && ovSum.channels[1].every(Number.isFinite), 'overflowing finite mixStems sum scrubbed to finite');
    assert.equal(ovSum.channels[0][0], 0, 'overflowing sample zeroed');
    assert.equal(ovSum.channels[0][1], 1, 'adjacent finite sample preserved');
    assert.equal(mixStems([{ channels: [new Float32Array(0), new Float32Array(0)], gain: 1 }], 'wav_24').channels[0].length, 0);
  }
  // 2. sliceWithFades across extreme sample rates and tiny/prime/odd lengths.
  for (const sr of [0, -1, NaN, Infinity, 8000, 16000, 24000, 44100, 48000, 96000, 192000]) {
    for (const len of [0, 1, 2, 3, 7, 17, 1000]) {
      const out = sliceWithFades([new Float32Array(len).fill(0.5)], sr, 0, 1, 5);
      assert.ok(out[0].every(Number.isFinite), `sliceWithFades finite for sr=${sr} len=${len}`);
    }
  }
  // 3. Malformed/truncated WAV/FLAC/ID3 headers never throw.
  for (const buf of [
    new Uint8Array(0),
    new Uint8Array(1),
    new Uint8Array(12),
    new Uint8Array(43),
    new Uint8Array(44),
    new Uint8Array(45).fill(0xff),
    Uint8Array.from([0x66, 0x4c, 0x61, 0x43, 0x80, 0x00, 0x00, 0x22]),
    Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]),
  ]) {
    assert.doesNotThrow(() => appendWavInfo(buf, { title: 'Test' }));
    assert.doesNotThrow(() => insertFlacVorbisComment(buf, { title: 'Test' }));
    assert.doesNotThrow(() => prependId3v24(buf, { title: 'Test' }));
  }
  // 4. Prime/tiny/denormal lengths for scanPeaksInto, readChunk, Joiner.
  for (const len of [0, 1, 2, 3, 17, 1599, 1600, 1601, 4099]) {
    const p = new Float32Array(WAVE_COLUMNS);
    const mx = scanPeaksInto(p, [Float32Array.from({ length: len }, (_, i) => (i % 2 ? 1e-42 : -0.3))], len, 0);
    assert.ok(Number.isFinite(mx) && p.every(Number.isFinite), `scanPeaksInto finite for len=${len}`);
    if (!len) continue;
    const song = [new Float32Array(len).fill(0.25), new Float32Array(len).fill(-0.25)];
    const j = new Joiner(len);
    const out = [new Float32Array(len), new Float32Array(len)];
    for (let i = 0; i < j.count; i++) {
      const ch = readChunk(song, i);
      assert.ok(ch[0].every(Number.isFinite) && ch[1].every(Number.isFinite), `readChunk finite len=${len}`);
      const { from, stems } = j.add(STEMS.map(() => ch));
      if (stems[0][0].length) {
        out[0].set(stems[0][0], from);
        out[1].set(stems[0][1], from);
      }
    }
    assert.ok(out[0].every(Number.isFinite) && out[1].every(Number.isFinite), `Joiner finite len=${len}`);
  }
  // 5. sanitizeFilename matrix for nasty Windows/POSIX/Unicode names.
  assert.equal(sanitizeFilename('CON.wav'), '_CON.wav');
  assert.equal(sanitizeFilename('a:b?c*.mp3'), 'a-b-c-.mp3');
  assert.equal(sanitizeFilename('../../evil'), '-.-evil');
  assert.equal(sanitizeFilename('Píseň č. 1'), 'Píseň č. 1');
  assert.equal(sanitizeFilename('nul\u0000test'), 'nultest');
  assert.equal(sanitizeFilename('   .  '), 'download');
  assert.ok(sanitizeFilename('x'.repeat(300)).length <= 255, 'sanitizeFilename caps length <= 255 UTF-8 bytes');

  // Wave 6b cross-audit regressions:
  // 1. Mixer closed AudioContext replacement rebuilds track gain/panner on the new ctx
  //    (preserving level/pan/muted/solo) so subsequent play() connects cleanly.
  {
    let nextCtxId = 0;
    const ownerOf = new WeakMap();
    function makeOwnedCtx() {
      const id = ++nextCtxId;
      const ctx = {
        id,
        state: 'running',
        currentTime: 0,
        destination: {},
        addEventListener() {},
        removeEventListener() {},
        resume: () => Promise.resolve(),
        close() { this.state = 'closed'; return Promise.resolve(); },
        createGain() {
          const g = {
            owner: id,
            gain: { value: 1, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } },
            connect(dest) { if (dest && dest !== ctx.destination && dest.owner !== id) throw new Error('InvalidAccessError: cross-context connect'); },
            disconnect() {},
          };
          ownerOf.set(g, id);
          return g;
        },
        createStereoPanner() {
          const p = {
            owner: id,
            pan: { value: 0, setValueAtTime(v) { this.value = v; }, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } },
            connect(dest) { if (dest && dest !== ctx.destination && dest.owner !== id) throw new Error('InvalidAccessError: cross-context connect'); },
            disconnect() {},
          };
          ownerOf.set(p, id);
          return p;
        },
        createBufferSource() {
          return {
            owner: id,
            buffer: null,
            playbackRate: { value: 1 },
            connect(dest) { if (dest && dest.owner !== id) throw new Error('InvalidAccessError: cross-context connect'); },
            start() {},
            stop() {},
            disconnect() {},
            onended: null,
          };
        },
      };
      return ctx;
    };
    const m6 = new Mixer(() => {}, makeOwnedCtx);
    m6.load([{ duration: 5 }, { duration: 5 }]);
    m6.setLevel(m6.tracks[0], 0.6);
    m6.setPan(m6.tracks[0], -0.4);
    m6.toggle(m6.tracks[1], 'muted');
    assert.equal(ownerOf.get(m6.tracks[0].gain), 1);
    m6.ctx.state = 'closed';
    assert.doesNotThrow(() => m6.play(0), 'Mixer.play reconnects cleanly after closed AudioContext rebuild');
    assert.equal(m6.ctx.id, 2);
    assert.equal(ownerOf.get(m6.tracks[0].gain), 2, 'track gain rebuilt on new context');
    assert.equal(ownerOf.get(m6.tracks[0].panner), 2, 'track panner rebuilt on new context');
    assert.equal(m6.tracks[0].gain.gain.value, 0.6, 'custom level preserved across context rebuild');
    assert.equal(m6.tracks[0].panner.pan.value, -0.4, 'custom pan preserved across context rebuild');
    assert.equal(m6.tracks[1].gain.gain.value, 0, 'mute preserved across context rebuild');
    m6.dispose();
  }
  // 2. mixStems / accumulateStem handles empty or missing channel 0 without throwing.
  assert.doesNotThrow(() => mixStems([
    { channels: [], gain: 1 },
    { channels: [undefined, Float32Array.of(0.5)], gain: 1 },
    { channels: [Float32Array.of(0.25), Float32Array.of(0.25)], gain: 1 },
  ], 'wav_24'));

  // Wave 7 deterministic seeded mutation fuzzing (containers, metadata, signal/worker helpers):
  {
    const rng = (() => {
      let s = 20270101 >>> 0;
      return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    })();
    const randInt = (n) => Math.floor(rng() * n);
    const baseWav = await encodeStem([Float32Array.of(0.1, -0.1, 0.2), Float32Array.of(-0.2, 0.1, 0)], 44100, 'wav_16', 1, { title: 'Seed' });
    const baseFlac = await encodeStem([Float32Array.of(0.1, -0.1, 0.2), Float32Array.of(-0.2, 0.1, 0)], 44100, 'flac_16', 1, { title: 'Seed' });
    const baseMp3 = await encodeStem([Float32Array.from({ length: 2048 }, (_, i) => 0.2 * Math.sin(i * 0.1))], 44100, 'mp3_160', 1, { title: 'Seed' });
    const nastyMetas = [
      undefined, null, {}, { title: '', software: '' },
      { title: '\u0000\u0001\u001f\u007f', software: '\n\t\r' },
      { title: 12345, software: {} },
      { title: '\ud800\udc00\ud800lone\udfff', software: 'šřčžýáíéůú日本語' },
      { title: 'a'.repeat(5000), software: 'b'.repeat(5000) },
    ];
    for (let i = 0; i < 300; i++) {
      const src = i % 3 === 0 ? baseWav : i % 3 === 1 ? baseFlac : baseMp3;
      const mut = src.slice();
      for (let f = 0, nf = 1 + randInt(5); f < nf; f++) mut[randInt(mut.length)] ^= 1 << randInt(8);
      const start = randInt(Math.min(16, mut.length));
      const end = start + randInt(mut.length - start + 1);
      const view = mut.subarray(start, end);
      const meta = nastyMetas[randInt(nastyMetas.length)];
      assert.doesNotThrow(() => appendWavInfo(view, meta));
      assert.doesNotThrow(() => insertFlacVorbisComment(view, meta));
      assert.doesNotThrow(() => prependId3v24(view, meta));
    }
    // Non-Uint8Array and detached buffers must return safely without throwing.
    const detached = new Uint8Array(64);
    structuredClone(detached, { transfer: [detached.buffer] });
    for (const bad of [null, undefined, {}, 'RIFF', 42, new ArrayBuffer(50), new Uint16Array(25), detached]) {
      assert.doesNotThrow(() => appendWavInfo(bad, { title: 'x' }));
      assert.doesNotThrow(() => insertFlacVorbisComment(bad, { title: 'x' }));
      assert.doesNotThrow(() => prependId3v24(bad, { title: 'x' }));
    }
    // Unsupported format / invalid export args reject cleanly.
    await assert.rejects(() => encodeStem([Float32Array.of(0.1)], 44100, 'ogg_128'), /Unsupported export format/i);
    await assert.rejects(() => encodeStem([], 44100, 'wav_16'), /Invalid export arguments/i);
    await assert.rejects(() => encodeStem([Float32Array.of(0.1)], 0, 'wav_16'), /Invalid export arguments/i);
    // Odd/malformed gains and bitrates stay finite and non-negative.
    for (const g of [undefined, null, NaN, Infinity, -Infinity, -1, 0, 1e-300, 1e300, '0.5', {}]) {
      const outW = effectiveGain('wav_24', g);
      const outM = effectiveGain('mp3_160', g);
      assert.ok(Number.isFinite(outW) && outW >= 0 && Number.isFinite(outM) && outM >= 0);
    }
    for (const br of [undefined, null, NaN, Infinity, -1, 0, 8, 64, 128, 160, 192, 320, 99999, 'abc']) {
      const s = mp3ScaleForBitrate(br);
      assert.ok(Number.isFinite(s) && s > 0);
    }
    // mirror() always returns an integer strictly inside [0, length - 1] (0 for invalid length/index).
    for (const idx of [-1e15, -1, 0, 1, 1.5, 1e15, 1e308, NaN, Infinity, -Infinity]) {
      for (const len of [-10, -1, 0, 1, 2, 3, 17, 1000, 2.7, NaN, Infinity]) {
        const m = mirror(idx, len);
        assert.ok(Number.isInteger(m), `mirror(${idx}, ${len}) must be integer (got ${m})`);
        if (Number.isFinite(len) && Math.trunc(len) > 0) {
          assert.ok(m >= 0 && m < Math.trunc(len), `mirror(${idx}, ${len}) OOB: ${m}`);
        } else {
          assert.equal(m, 0);
        }
      }
    }
    assert.equal(chunkCount(0), 0);
    assert.equal(chunkCount(-5), 0);
    assert.equal(chunkCount(NaN), 0);
    // worker.js helper fuzz.
    for (const msg of [null, undefined, {}, new Error('HTTP 503'), new Error('HTTP 404'), new Error('HTTP 429'), new Error('HTTP 999')]) {
      assert.doesNotThrow(() => isRetryableDownloadError(msg));
    }
    for (const ch of [[], [new Float32Array(0)], [Float32Array.of(NaN, Infinity, -Infinity, 1e-45, -1e38)]]) {
      const r = analyzeChunk(ch);
      assert.ok(Number.isFinite(r.scale) && r.scale > 0);
    }
  }

  // Wave 8: strict YouTube ID extraction & safe fixed-template yt-dlp command builder.
  {
    const id = 'dQw4w9WgXcQ';
    const expectedCmd = `yt-dlp -x --audio-format wav -- "https://www.youtube.com/watch?v=${id}"`;
    for (const url of [
      `https://www.youtube.com/watch?v=${id}`,
      `https://www.youtube.com/watch?v=${id}&t=42s&list=PL1234`,
      `http://youtube.com/watch?v=${id}`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://music.youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}`,
      `https://youtu.be/${id}?si=abcDEF_123`,
      `youtu.be/${id}`,
      `youtube.com/watch?v=${id}`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube.com/live/${id}`,
      `  https://www.youtube.com/watch?v=${id}  `,
    ]) {
      assert.equal(extractYouTubeId(url), id, `valid YouTube URL: ${url}`);
      assert.equal(buildYtDlpCommand(url), expectedCmd, `safe fixed-template command: ${url}`);
    }
    for (const bad of [
      null, undefined, 123, {}, '', '   ',
      `https://evil.com/watch?v=${id}`,
      `https://www.youtube.com.evil.com/watch?v=${id}`,
      `https://notyoutube.com/watch?v=${id}`,
      `https://user:pass@www.youtube.com/watch?v=${id}`,
      `https://www.youtube.com:8443/watch?v=${id}`,
      `javascript:alert(1)`,
      `data:text/html,<script>alert(1)</script>`,
      `--exec "rm -rf /"`,
      `https://www.youtube.com/watch?v=${id}; rm -rf /`,
      `https://www.youtube.com/watch?v=$(whoami)12`,
      `https://www.youtube.com/watch?v=\`id\`1234567`,
      `https://www.youtube.com/watch?v=${id}&v=other123456`,
      `https://www.youtube.com/watch?v=short`,
      `https://www.youtube.com/watch?v=${id}X`,
      `https://youtu.be/${id}/extra`,
      `https://www.youtube.com/playlist?list=PL1234`,
      `https://www.youtube.com/watch?v=${id}&x=${'a'.repeat(2100)}`,
    ]) {
      assert.equal(extractYouTubeId(bad), null, `rejects invalid/unsafe URL: ${String(bad).slice(0, 60)}`);
      assert.equal(buildYtDlpCommand(bad), null, `returns null command for invalid URL: ${String(bad).slice(0, 60)}`);
    }
  }

  // Wave 10: rapid 20-cycle Mixer solo/mute/loop/rate/seek/play/pause/closed-ctx stress gauntlet.
  {
    let gCtxTime = 0;
    let gCtxCount = 0;
    const gSources = [];
    function GauntletCtx() {
      const id = ++gCtxCount;
      this.id = id;
      this.state = 'running';
      this.destination = {};
      Object.defineProperty(this, 'currentTime', { get: () => gCtxTime });
      this.addEventListener = () => {};
      this.removeEventListener = () => {};
      this.resume = () => Promise.resolve();
      this.close = () => { this.state = 'closed'; return Promise.resolve(); };
      this.createGain = () => ({
        gain: { value: 1, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } },
        connect() {},
        disconnect() {},
      });
      this.createStereoPanner = () => ({
        pan: { value: 0, setValueAtTime(v) { this.value = v; }, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } },
        connect() {},
        disconnect() {},
      });
      this.createBufferSource = () => {
        const s = {
          buffer: null,
          playbackRate: { value: 1, setValueAtTime(v) { this.value = v; } },
          connect() {},
          start() {},
          stop() {},
          disconnect() {},
          onended: null,
        };
        gSources.push(s);
        return s;
      };
    }
    const gm = new Mixer(() => {}, GauntletCtx);
    gm.load([{ duration: 12 }, { duration: 12 }, { duration: 12 }, { duration: 12 }]);
    for (let i = 0; i < 20; i++) {
      gm.play((i * 0.7) % 12);
      gCtxTime += 0.25;
      gm.toggle(gm.tracks[i % 4], i % 2 ? 'solo' : 'muted');
      gm.setLevel(gm.tracks[i % 4], (i % 3) * 0.5);
      gm.setPan(gm.tracks[i % 4], (i % 5 - 2) * 0.4);
      gm.setRate(0.5 + (i % 5) * 0.25);
      if (i % 4 === 0) gm.setLoopIn(1);
      if (i % 4 === 1) gm.setLoopOut(5);
      if (i % 4 === 2) gm.toggleLoop();
      if (i % 4 === 3) gm.clearLoop();
      const t = gm.time();
      assert.ok(Number.isFinite(t) && t >= 0 && t <= 12, `gauntlet time finite at cycle ${i}: ${t}`);
      if (i === 10) {
        gm.ctx.state = 'closed';
        gm.play(2.0);
        assert.equal(gm.ctx.id, 2, 'closed ctx replaced cleanly mid-gauntlet');
      }
      gm.seek((i * 1.3) % 12);
      gm.pause();
    }
    gm.dispose();
    assert.equal(gm._pendingTimers.size, 0, 'gauntlet leaves 0 pending timers');
    assert.equal(gm._pendingNodes.size, 0, 'gauntlet leaves 0 pending nodes');
    assert.equal(gm.tracks.length, 0, 'gauntlet clears tracks');
    assert.ok(gSources.every((s) => s.buffer === null), 'gauntlet releases all source.buffer refs');
  }

  // Wave 12: multichannel (>2ch) downmix preserving center/LFE/surround & zero-copy WAV trailer parity.
  {
    const z = new Float32Array(4);
    const mono = downmixToStereo([Float32Array.of(0.5, -0.5, 0.25, 0)]);
    assert.equal(mono.length, 1, 'mono stays 1ch');
    const stereo = downmixToStereo([Float32Array.of(0.2, 0.3), Float32Array.of(-0.2, -0.3)]);
    assert.equal(stereo.length, 2, 'stereo stays 2ch');
    // 3ch LRC preserves center channel.
    const lrc = downmixToStereo([z, z, Float32Array.of(0.8, -0.8, 0, 0)]);
    assert.ok(Math.abs(lrc[0][0] - 0.8 * Math.SQRT1_2) < 1e-6 && Math.abs(lrc[1][0] - 0.8 * Math.SQRT1_2) < 1e-6, '3ch preserves center');
    // 5.1 preserves center, LFE, and surrounds, and normalizes hot sums to <= 1.0.
    const dm51 = downmixToStereo([
      Float32Array.of(0, 0, 0, 0),
      Float32Array.of(0, 0, 0, 0),
      Float32Array.of(0.6, 0, 0, 0), // C
      Float32Array.of(0, 0.6, 0, 0), // LFE
      Float32Array.of(0, 0, 0.6, 0), // SL
      Float32Array.of(0, 0, 0, 0.6), // SR
    ]);
    assert.ok(Math.abs(dm51[0][0] - 0.6 * Math.SQRT1_2) < 1e-6 && Math.abs(dm51[1][0] - 0.6 * Math.SQRT1_2) < 1e-6, '5.1 preserves center in both L/R');
    assert.ok(Math.abs(dm51[0][1] - 0.3) < 1e-6 && Math.abs(dm51[1][1] - 0.3) < 1e-6, '5.1 preserves LFE at -6 dB in both L/R');
    assert.ok(Math.abs(dm51[0][2] - 0.6 * Math.SQRT1_2) < 1e-6 && dm51[1][2] === 0, '5.1 routes SL to L');
    assert.ok(dm51[0][3] === 0 && Math.abs(dm51[1][3] - 0.6 * Math.SQRT1_2) < 1e-6, '5.1 routes SR to R');
    const hot51 = downmixToStereo([
      Float32Array.of(1), Float32Array.of(1), Float32Array.of(1),
      Float32Array.of(1), Float32Array.of(1), Float32Array.of(1),
    ]);
    assert.ok(Math.abs(hot51[0][0] - 1) < 1e-6 && Math.abs(hot51[1][0] - 1) < 1e-6, 'hot 5.1 sum peak-normalizes to 1.0');
    const dirty51 = downmixToStereo([z, z, Float32Array.of(NaN, 0.5, 0, 0), z, z, z]);
    assert.ok(dirty51[0].every(Number.isFinite) && dirty51[1].every(Number.isFinite), 'downmixToStereo sanitizes NaN');

    // buildWavInfoTrailer matches appendWavInfo byte-for-byte for even and odd base WAV lengths.
    for (const len of [44, 47, 100]) {
      const base = new Uint8Array(len);
      base.set(Buffer.from('RIFF\x24\x00\x00\x00WAVE', 'latin1'), 0);
      const meta = { title: 'Píseň - Vocals' };
      const full = appendWavInfo(base, meta);
      const built = buildWavInfoTrailer(len, meta);
      assert.ok(built, `trailer built for len=${len}`);
      assert.equal(built.riffSize, new DataView(full.buffer).getUint32(4, true), `riffSize matches appendWavInfo for len=${len}`);
      assert.deepEqual(built.trailer, full.subarray(len), `trailer bytes match appendWavInfo for len=${len}`);
    }
    assert.equal(buildWavInfoTrailer(10, { title: 'x' }), null, 'rejects short WAV length');
  }

  // Wave 12b: streaming CRC-32 across split WAV parts + suffix-safe 4-stem ZIP entries (300-char Czech/emoji).
  {
    const head = new Uint8Array(64);
    for (let i = 0; i < head.length; i++) head[i] = (i * 37) & 0xff;
    const tail = new Uint8Array(73);
    for (let i = 0; i < tail.length; i++) tail[i] = (i * 91 + 17) & 0xff;
    const joined = new Uint8Array(head.length + tail.length);
    joined.set(head, 0);
    joined.set(tail, head.length);
    assert.equal(crc32Parts([head]), crc32(head), 'single-part crc32Parts matches crc32');
    assert.equal(crc32Parts([head, tail]), crc32(joined), 'multi-part crc32Parts matches concatenated crc32');
    assert.equal(crc32Parts([]), 0, 'empty crc32Parts returns 0');

    // Also verify real WAV + LIST/INFO trailer CRC parity and streaming Blob ZIP entry assembly.
    const wavHead = await encodeStem([Float32Array.of(0.1, -0.2, 0.3), Float32Array.of(-0.1, 0.2, -0.3)], 44100, 'wav_16', 1, {});
    const built = buildWavInfoTrailer(wavHead.byteLength, { title: 'Píseň - Vocals' });
    const fullWav = appendWavInfo(wavHead, { title: 'Píseň - Vocals' });
    const patchedHead = wavHead.slice();
    new DataView(patchedHead.buffer).setUint32(4, built.riffSize, true);
    const streamCrc = crc32Parts([patchedHead, built.trailer]);
    assert.equal(streamCrc, crc32(fullWav), 'streaming WAV [head, trailer] CRC matches appendWavInfo');

    const longName = `${'Píseň🎵řžš'.repeat(40)}`;
    const stemNames = ['Vocals', 'Drums', 'Bass', 'Other'].map((label) =>
      sanitizeFilename(longName, 'song', { suffix: ` - ${label}.wav` }));
    assert.equal(new Set(stemNames).size, 4, 'all 4 truncated stem ZIP names are distinct');
    const te = new TextEncoder();
    for (const [idx, label] of ['Vocals', 'Drums', 'Bass', 'Other'].entries()) {
      assert.ok(stemNames[idx].endsWith(` - ${label}.wav`), `retains suffix for ${label}: ${stemNames[idx]}`);
      assert.ok(te.encode(stemNames[idx]).byteLength <= 255, `UTF-8 byte length <= 255 for ${label}`);
    }
    const zipEntries = stemNames.map((n) => ({
      name: n,
      blob: new Blob([patchedHead, built.trailer], { type: 'audio/wav' }),
      crc: streamCrc,
      size: fullWav.byteLength,
    }));
    const streamZip = createZipBlob(zipEntries, new Date('2027-01-01T12:00:00Z'));
    const dataZip = createZipBlob(stemNames.map((n) => ({ name: n, data: fullWav })), new Date('2027-01-01T12:00:00Z'));
    assert.deepEqual(
      new Uint8Array(await streamZip.arrayBuffer()),
      new Uint8Array(await dataZip.arrayBuffer()),
      'streaming {blob,crc,size} 4-stem ZIP is byte-exact with {data} ZIP',
    );
  }

  // Wave 13c: YouTube helper moved out of generated files.js, yielding true-peak parity & abort, stalled download timeout/retry.
  {
    assert.equal('extractYouTubeId' in filesMod, false, 'generated files.js stays free of extractYouTubeId');
    assert.equal('buildYtDlpCommand' in filesMod, false, 'generated files.js stays free of buildYtDlpCommand');

    const stemA = [
      Float32Array.from({ length: 4000 }, (_, i) => 0.4 * Math.sin(i * 0.13)),
      Float32Array.from({ length: 4000 }, (_, i) => 0.5 * Math.cos(i * 0.09)),
    ];
    const stemB = [
      Float32Array.from({ length: 4000 }, (_, i) => ((i >> 1) & 1) ? -0.9 : 0.9),
      Float32Array.from({ length: 4000 }, (_, i) => 0.2 * Math.sin(i * 0.21)),
    ];
    const syncGain = stemsTruePeakGain([stemA, stemB], 'wav_24');
    let yields = 0;
    const asyncGain = await stemsTruePeakGainAsync([stemA, stemB], 'wav_24', {
      sliceSamples: 512,
      yieldFn: async () => { yields++; },
    });
    assert.equal(asyncGain, syncGain, 'stemsTruePeakGainAsync matches stemsTruePeakGain bit-for-bit');
    assert.ok(yields > 4, 'stemsTruePeakGainAsync yields between slices');
    // Wave 13e: AudioBuffer copyFromChannel() path never touches getChannelData() (immune to Firefox 157 detach).
    const makeAudioBuf = (channels) => ({
      numberOfChannels: channels.length,
      length: channels[0].length,
      getChannelData() { throw new Error('getChannelData must not be called by stemsTruePeakGainAsync'); },
      copyFromChannel(dst, chIdx, startInChannel = 0) {
        dst.set(channels[chIdx].subarray(startInChannel, startInChannel + dst.length));
      },
    });
    const bufGain = await stemsTruePeakGainAsync([makeAudioBuf(stemA), makeAudioBuf(stemB)], 'wav_24', {
      sliceSamples: 512,
      yieldFn: async () => {},
    });
    assert.equal(bufGain, syncGain, 'copyFromChannel AudioBuffer path matches stemsTruePeakGain bit-for-bit');
    const abSync = stemsTruePeakGain([stemA.map((c) => c.subarray(200, 1500)), stemB.map((c) => c.subarray(200, 1500))], 'wav_24');
    const abBuf = await stemsTruePeakGainAsync([makeAudioBuf(stemA), makeAudioBuf(stemB)], 'wav_24', {
      sliceSamples: 512,
      yieldFn: async () => {},
      range: { startSample: 200, endSample: 1500 },
    });
    assert.equal(abBuf, abSync, 'copyFromChannel A-B range matches sliced subarray true peak bit-for-bit');
    let abortFlag = false;
    await assert.rejects(
      () => stemsTruePeakGainAsync([stemA, stemB], 'wav_24', {
        sliceSamples: 512,
        isAborted: () => abortFlag,
        yieldFn: async () => { abortFlag = true; },
      }),
      (err) => err?.name === 'AbortError',
      'stemsTruePeakGainAsync aborts cleanly mid-scan',
    );
    assert.equal(await stemsTruePeakGainAsync([stemA], 'wav_32'), 1, 'wav_32 skips scan and returns 1');

    // Regression: stemsTruePeakGainAsync matches stemsTruePeakGain bit-for-bit on integer sample peaks
    // (Dirac impulse / 1-sample stem after a quieter stem) and slice boundaries without padding-edge clamping.
    {
      const quiet = [new Float32Array(1000).fill(0.5)];
      const dirac = [new Float32Array(1000)];
      dirac[0][500] = 2.0;
      const syncDirac = stemsTruePeakGain([quiet, dirac], 'wav_24');
      const asyncDirac = await stemsTruePeakGainAsync([quiet, dirac], 'wav_24', { yieldFn: async () => {} });
      assert.equal(asyncDirac, syncDirac, 'stemsTruePeakGainAsync catches integer sample peak after quieter stem');
      assert.ok(2.0 * asyncDirac <= MIX_TRUE_PEAK_CEIL + 1e-6, 'Dirac impulse export stays <= -0.1 dBTP');

      const oneSample = [new Float32Array([2.0])];
      assert.equal(
        await stemsTruePeakGainAsync([quiet, oneSample], 'wav_24', { yieldFn: async () => {} }),
        stemsTruePeakGain([quiet, oneSample], 'wav_24'),
        'stemsTruePeakGainAsync catches 1-sample stem peak after quieter stem',
      );

      const hf = Float32Array.from({ length: 2000 }, (_, i) => 0.9 * Math.sin(Math.PI * 0.7 * i));
      assert.equal(
        await stemsTruePeakGainAsync([[hf]], 'wav_24', { sliceSamples: 300, yieldFn: async () => {} }),
        stemsTruePeakGain([[hf]], 'wav_24'),
        'stemsTruePeakGainAsync does not inflate peak from clamped internal slice padding',
      );

      const tail = new Float32Array(300);
      tail[299] = 2.5;
      const mockQuiet = { numberOfChannels: 1, length: 300, copyFromChannel(dst) { dst.fill(0.5); } };
      const mockHot = { numberOfChannels: 1, length: 300, copyFromChannel(dst, _c, off) { dst.set(tail.subarray(off, off + dst.length)); } };
      assert.equal(
        await stemsTruePeakGainAsync([mockQuiet, mockHot], 'wav_24', { range: { startSample: 299, endSample: 300 }, yieldFn: async () => {} }),
        stemsTruePeakGain([[new Float32Array([0.5])], [new Float32Array([2.5])]], 'wav_24'),
        'stemsTruePeakGainAsync catches 1-sample A-B range peak on AudioBuffer after quieter stem',
      );
    }

    // Regression: mixStems() mono equal-power pan is continuous across pan=0 and pan=±1e-6 (no +3.01 dB jump).
    {
      const monoCenterSrc = [new Float32Array(64).fill(0.5)];
      const m0 = mixStems([{ channels: monoCenterSrc, gain: 1, pan: 0 }], 'wav_32');
      const mTiny = mixStems([{ channels: monoCenterSrc, gain: 1, pan: 1e-6 }], 'wav_32');
      assert.ok(Math.abs(m0.channels[0][0] - 0.5 * Math.SQRT1_2) < 1e-6, 'mono pan=0 L uses equal-power SQRT1_2');
      assert.ok(Math.abs(m0.channels[1][0] - 0.5 * Math.SQRT1_2) < 1e-6, 'mono pan=0 R uses equal-power SQRT1_2');
      assert.ok(Math.abs(m0.channels[0][0] - mTiny.channels[0][0]) < 1e-5, 'mono pan is continuous at center');
      assert.ok(Math.abs(m0.channels[1][0] - mTiny.channels[1][0]) < 1e-5, 'mono pan R is continuous at center');
    }

    // Regression: downmixToStereo() scrubs Float32 overflow from large finite multichannel sums to 0.
    {
      const huge = Float32Array.of(3e38, -3e38, 0.5);
      const dm = downmixToStereo([huge, huge, huge, huge, huge, huge]);
      assert.ok(dm[0].every(Number.isFinite) && dm[1].every(Number.isFinite), 'downmixToStereo scrubs Float32 overflow to finite values');
      assert.equal(dm[0][0], 0);
      assert.equal(dm[0][1], 0);
      assert.ok(dm[0][2] > 0 && dm[0][2] <= 1 + 1e-6, 'downmixToStereo preserves finite normal samples');
    }

    assert.equal(isRetryableDownloadError(new Error('Download stalled — no progress for 30 s.')), true, 'stalled error is retryable');

    // Regression (Round 2): app.js UI/export race guards.
    {
      const appSrc = await readFile(new URL('../../product/stemmer/app.js', import.meta.url), 'utf8');
      assert.match(
        appSrc,
        /const showBand = dur > 0 && hasMarks && bEnd - bStart >= 0\.25;/,
        'app.js hides loop band when span < 0.25 s (matches Mixer.loopRange full-song fallback)',
      );
      const saveFn = appSrc.slice(appSrc.indexOf('async function save(list, format)'));
      assert.match(
        saveFn,
        /encodeBlob\([\s\S]*?if \(runner\.aborted\) throw new DOMException\('Export cancelled', 'AbortError'\);[\s\S]*?triggerDownload\(/,
        'app.js save() aborts before updating sizes or triggering download when cancelled mid-encode',
      );
      const saveMixFn = appSrc.slice(appSrc.indexOf('async function saveMix(format)'), appSrc.indexOf('async function save(list, format)'));
      assert.match(
        saveMixFn,
        /const exportSource = rows\[0\]\?\.buffer;[\s\S]*?const exportMixKey = lastMixKey;[\s\S]*?if \(mixTrackMeta\.source === exportSource && lastMixKey === exportMixKey\)/,
        'app.js saveMix() guards mixTrackMeta.sizes against stale writes when mix/A-B changes mid-export',
      );
      // Regression (Round 4 Slice 4): Safari/Firefox download retries, waveform modifier guard, openSong/openSample restore.
      assert.match(
        appSrc,
        /load failed\|input stream/,
        'app.js FAILURES network regex matches Safari Load failed and Firefox input stream errors',
      );
      assert.match(
        appSrc,
        /paper\.addEventListener\('keydown',\s*\(event\)\s*=>\s*\{\s*if \(state\.job \|\| isComposingKey\(event\) \|\| hasShortcutModifier\(event\)\) return;/,
        'app.js focused waveform keydown ignores IME and Ctrl/Meta/Alt browser shortcuts',
      );
      assert.match(
        appSrc,
        /async function openSong\(file, sampleKey = '', prevSample = state\.sample\)/,
        'app.js openSong/openSample preserve previous sample selection on failed load',
      );
      assert.match(
        appSrc,
        /state\.sample = prevSample;\s*showMemoryWarning\(state\.song\?\.buffer\?\.duration \|\| state\.stems\?\.\[0\]\?\.duration \|\| 0\);/,
        'app.js openSong restores previous sample and memory warning on failure',
      );
      // Regression (Round 4c Slice 3): reading export guards + rows snapshot, repeat/IME/Alt-[/] guards,
      // beginExport clears stale errors, Safari -webkit-user-select, worker clears job on completion.
      assert.match(appSrc, /async function saveZip\(format\)[\s\S]*?state\.reading[\s\S]*?const targetRows = rows\.slice\(\);/, 'saveZip guards state.reading and snapshots rows');
      assert.match(appSrc, /async function saveMix\(format\)[\s\S]*?state\.reading/, 'saveMix guards state.reading');
      assert.match(appSrc, /async function save\(list, format\)[\s\S]*?state\.reading[\s\S]*?const targetList = list\.slice\(\);/, 'save guards state.reading and snapshots list');
      assert.match(appSrc, /const busy = state\.saving \|\| state\.reading;/, 'renderDownloads disables download controls during state.reading');
      assert.match(appSrc, /function beginExport\(runner\)\s*\{\s*showError\(''\);/, 'beginExport clears stale export errors');
      assert.match(appSrc, /isComposingKey\(event\)/, 'document keydown guards IME composition');
      assert.match(appSrc, /hasShortcutModifier\(event, \{ allowAlt: event\.key === '\[' \|\| event\.key === '\]' \}\)/, 'document keydown allows Option+[ / Option+] on Mac layouts');
      assert.match(appSrc, /isEditableTarget\(event\.target\)/, 'document keydown ignores editable controls');
      assert.match(appSrc, /if \(event\.repeat\) return;\s*mixer\.toggleLoop\(\);/, 'L toggle ignores key repeat');
      const cssSrc = await readFile(new URL('../../product/stemmer/style.css', import.meta.url), 'utf8');
      assert.match(cssSrc, /-webkit-user-select:\s*all;\s*user-select:\s*all;/, 'style.css adds -webkit-user-select: all for Safari .youtube-cmd');
      const workerSrc = await readFile(new URL('../../product/stemmer/engine/worker.js', import.meta.url), 'utf8');
      assert.match(workerSrc, /finally\s*\{\s*if \(job === id\) job = undefined;/, 'worker.js clears job ID in finally so later GPU device loss is not dropped');
      // Regression (Round 5a): orphan mouse-drag guard on waveform pointermove + focus restoration for #save-zip / Cancel export.
      assert.match(
        appSrc,
        /bindWaveformScrub\(paper,[\s\S]{0,400}scrubResume\.step\(/,
        'app.js waveform scrubbing delegates to shared bindWaveformScrub with orphan mouse-drag guard',
      );
      assert.match(
        appSrc,
        /exportRestoreFocus = document\.activeElement[\s\S]*?const cancelFocused = document\.activeElement === cancelBtn;[\s\S]*?if \(restore\?\.isConnected && !restore\.disabled && \(document\.activeElement === document\.body \|\| cancelFocused\)\)/,
        'app.js restores focus after export completes or is cancelled via keyboard in Firefox/Safari',
      );
      // Regression (Round 6b): scrub back from right edge resumes playback; renderDownloads leaves hidden groups untouched.
      assert.match(
        appSrc,
        /createScrubResumeTracker\(\{ endGuard: 0\.05 \}\)/,
        'app.js waveform scrub uses shared createScrubResumeTracker for EOF/natural-end resume',
      );
      assert.match(
        appSrc,
        /updateDownloads\(allDownloads, targets, state\.saving\);\s*if \(state\.reading && !state\.saving\) setGroupDisabled\(allDownloads, true\);/,
        'app.js disables download buttons directly during state.reading without setting updateDownloads wasSaving',
      );
      assert.match(
        appSrc,
        /function renderDownloads\(\)\s*\{\s*if \(!state\.stems\) return;/,
        'app.js renderDownloads leaves hidden download groups untouched when !state.stems',
      );
    }
    assert.equal(isRetryableDownloadError(new Error('TypeError: Load failed')), true, 'Safari Load failed is retryable');
    assert.equal(isRetryableDownloadError(new Error('TypeError: Error in input stream')), true, 'Firefox input stream error is retryable');
    // Regression (Round 4 Slice 4): 6.1 (7-ch) downmix routes C, LFE, and BC to both L and R.
    {
      const z7 = new Float32Array(2);
      const c7 = Float32Array.of(0.5, 0);
      const dmC = downmixToStereo([z7, z7, c7, z7, z7, z7, z7]);
      assert.ok(Math.abs(dmC[0][0] - 0.5 * Math.SQRT1_2) < 1e-6 && Math.abs(dmC[1][0] - 0.5 * Math.SQRT1_2) < 1e-6, '6.1 C goes equally to L and R');
      const dmLfe = downmixToStereo([z7, z7, z7, c7, z7, z7, z7]);
      assert.ok(Math.abs(dmLfe[0][0] - 0.25) < 1e-6 && Math.abs(dmLfe[1][0] - 0.25) < 1e-6, '6.1 LFE goes equally to L and R at 0.5');
      const dmBc = downmixToStereo([z7, z7, z7, z7, c7, z7, z7]);
      assert.ok(Math.abs(dmBc[0][0] - 0.5 * Math.SQRT1_2) < 1e-6 && Math.abs(dmBc[1][0] - 0.5 * Math.SQRT1_2) < 1e-6, '6.1 BC goes equally to L and R');
    }
    // Regression (Round 4 Slice 4): Mixer end-seek stops when !loop, fade.gain starts at 0, panner uses explicit stereo upmix.
    {
      let fadeInitValue = null;
      const param = (init = 1, onSet) => ({
        value: init,
        setValueAtTime(v, t) { onSet?.('set', v, t); this.value = v; },
        linearRampToValueAtTime(v, t) { onSet?.('ramp', v, t); this.value = v; },
        setTargetAtTime(v) { this.value = v; },
        cancelScheduledValues() {},
        cancelAndHoldAtTime() {},
      });
      const createdGains = [];
      const createdPanners = [];
      const mockCtx = {
        currentTime: 0, state: 'running', destination: {},
        resume: () => Promise.resolve(), addEventListener() {}, removeEventListener() {},
        createGain: () => {
          const g = {
            gain: param(1, (_op, _v) => { if (fadeInitValue === null && createdGains.length === 1) fadeInitValue = g.gain.value; }),
            connect() {}, disconnect() {}, channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers',
          };
          createdGains.push(g);
          return g;
        },
        createStereoPanner: () => { const p = { pan: param(0), connect() {}, disconnect() {}, channelCount: 2, channelCountMode: 'clamped-max' }; createdPanners.push(p); return p; },
        createBufferSource: () => ({ buffer: null, playbackRate: param(1), loop: false, loopStart: 0, loopEnd: 0, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} }),
      };
      const m4 = new Mixer(() => {}, function () { return mockCtx; });
      m4.load([{ duration: 10 }]);
      assert.equal(createdPanners[0].channelCount, 2, 'panner channelCount is 2');
      assert.equal(createdPanners[0].channelCountMode, 'explicit', 'panner uses explicit stereo mode so mono songs match stereo level');
      createdGains.length = 0;
      fadeInitValue = null;
      m4.play(2);
      assert.equal(fadeInitValue, 0, 'play() fade gain starts at 0 before scheduling ramp (no 30 ms click)');
      m4.seek(10);
      assert.equal(m4.playing, false, 'seek to end stops playback when !loop');
      assert.equal(m4.position, 10, 'seek to end keeps playhead at duration');
      m4.setLoopIn(2);
      m4.setLoopOut(6);
      m4.play(3);
      m4.seek(10);
      assert.equal(m4.playing, true, 'seek while looping stays playing');
      m4.clearLoop();
      m4.play(8);
      assert.equal(m4._ended, false, 'play() clears _ended');
      m4.nodes[0].source.onended();
      assert.equal(m4.playing, false, 'natural end stops playback');
      assert.equal(m4._ended, true, 'natural end sets _ended so active drag can resume');
      m4.play(4);
      assert.equal(m4._ended, false, 'resuming clears _ended');
      m4.pause();
      assert.equal(m4._ended, false, 'manual pause keeps _ended false');
    }
    const origFetch = globalThis.fetch;
    const origCaches = globalThis.caches;
    globalThis.caches = undefined;
    globalThis.fetch = (_url, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(opts.signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
    });
    try {
      await assert.rejects(
        () => fetchAssetOnce('https://example.com/hung.onnx', undefined, 100, undefined, { stallMs: 40 }),
        /stalled/i,
        'fetchAssetOnce aborts hung stream with retryable stalled error',
      );
    } finally {
      globalThis.fetch = origFetch;
      globalThis.caches = origCaches;
    }
  }
}
// Shared DSP invariant matrix across sample rates, channel layouts, and edge buffers.
checkAudioInvariants(
  'stemmer.downmixToStereo',
  ({ channels }) => (channels.length ? downmixToStereo(channels) : []),
  { sampleRates: [44100, 48000], channels: [1, 2, 6], maxAbs: 10, allowNaNInput: false },
);
checkAudioInvariants(
  'stemmer.sliceWithFades',
  ({ channels, sr, length }) => sliceWithFades(channels, sr, 0, length / sr, 5),
  { sampleRates: [16000, 44100, 48000, 96000], channels: [1, 2], maxAbs: 10, allowNaNInput: false },
);
fuzzParser(
  'stemmer.extractYouTubeId',
  (s) => {
    const id = extractYouTubeId(s);
    if (id !== null) assert.match(id, /^[A-Za-z0-9_-]{11}$/);
    const cmd = buildYtDlpCommand(s);
    if (cmd !== null) assert.ok(cmd.startsWith('yt-dlp -x --audio-format wav -- "https://www.youtube.com/watch?v='));
  },
  [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?t=10',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ;rm -rf /',
  ],
  { iterations: 200, allowThrow: false },
);

// Wave 3B regressions: Mixer closed-ctx leak/state, setLoopIn EOF clamp, saveMix snapshot & A-B export lock.
{
  let nodeCount = 0;
  let disposedCount = 0;
  const ctxHandlers = [];
  const makeCtx = () => {
    const c = {
      state: 'running',
      currentTime: 0,
      destination: {},
      resume: () => Promise.resolve(),
      addEventListener: (t, fn) => { if (t === 'statechange') ctxHandlers.push(fn); },
      removeEventListener: () => {},
      createGain: () => {
        nodeCount++;
        return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() { disposedCount++; } };
      },
      createStereoPanner: () => {
        nodeCount++;
        return { pan: { value: 0, setValueAtTime() {}, setTargetAtTime() {} }, connect() {}, disconnect() { disposedCount++; } };
      },
      createBufferSource: () => ({ buffer: null, loop: false, loopStart: 0, loopEnd: 0, playbackRate: { value: 1, setValueAtTime() {} }, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} }),
    };
    return c;
  };
  let ctxIdx = 0;
  const ctxs = [makeCtx(), makeCtx()];
  let changes = 0;
  const m = new Mixer(() => { changes++; }, function () { return ctxs[ctxIdx++]; });
  const buf = { duration: 10, sampleRate: 44100, length: 441000, numberOfChannels: 2, getChannelData: () => new Float32Array(1) };
  m.load([buf]);
  // 1. Existing contract: setLoopIn within 0.25s of EOF falls back to full song in loopRange()
  m.setLoopIn(9.9);
  assert.deepEqual(m.loopRange(), { start: 0, end: 10 }, 'setLoopIn <0.25s from EOF falls back to full song');
  // 2. External AudioContext 'closed' resets playing state & notifies UI
  m.play(1);
  assert.equal(m.playing, true);
  const beforeChanges = changes;
  ctxs[0].state = 'closed';
  m._handleStateChange();
  assert.equal(m.playing, false, '_handleStateChange(closed) clears playing');
  assert.ok(changes > beforeChanges, '_handleStateChange(closed) notifies UI');
  // 3. load() after external close does not rebuild orphaned nodes for old tracks
  ctxs[0] = ctxs[0]; // reuse closed ref pattern
  m.ctx = ctxs[0];
  ctxs[0].state = 'closed';
  const beforeNodes = nodeCount;
  const beforeDisposed = disposedCount;
  m.load([buf]);
  // Only bus(1) + new track gain(1) + panner(1) = 3 created (not +2 rebuilt for old track)
  assert.equal(nodeCount - beforeNodes, 3, `load() after close must not leak rebuilt old track nodes (created ${nodeCount - beforeNodes})`);
  assert.ok(disposedCount >= beforeDisposed + 2, 'old track gain+panner disposed before loading');
  m.dispose();

  const stemAppSrc = await readFile(new URL('../../product/stemmer/app.js', import.meta.url), 'utf8');
  assert.match(stemAppSrc, /const snapshot = list\.map\(\(\{ row, track \}\) => \(\{\s*row,\s*gain: track\.level \?\? 1,\s*pan: track\.pan \?\? 0,\s*\}\)\);/, 'saveMix snapshots gain/pan before yieldToPaint');
  assert.match(stemAppSrc, /const loopBusy = working \|\| state\.saving \|\| !hasTracks;/, 'loop controls disabled during state.saving');
  assert.match(stemAppSrc, /function endJob\([^)]*\) \{\s*if \(!state\.job\) return;/, 'endJob guards null state.job');
  assert.match(stemAppSrc, /function cancel\(\) \{\s*if \(!state\.job\) return;/, 'cancel guards null state.job');
  assert.match(stemAppSrc, /showMemoryWarning\(state\.song\?\.buffer\?\.duration \|\| state\.stems\?\.\[0\]\?\.duration \|\| 0\);/, 'openSong catch falls back to stems duration');
  assert.match(stemAppSrc, /function copyChannelSlice\(buffer, c, i0, i1\)/, 'copyChannelSlice avoids detached getChannelData views');
  const stemWorkerSrc = await readFile(new URL('../../product/stemmer/engine/worker.js', import.meta.url), 'utf8');
  assert.match(stemWorkerSrc, /p\.catch\(\(err\) => sepAbort\.abort\(err\)\);/, 'startSepLoad aborts siblings on failure');
  assert.match(stemWorkerSrc, /deviceLost = true;\s*engine = null;\s*sepAbort\.abort\(new Error\(message\)\);/, 'deviceLost aborts in-flight sepLoad');
  const sharedCss = await readFile(new URL('../../assets/css/audio-tools.css', import.meta.url), 'utf8');
  assert.match(sharedCss, /\.save-zip select \{[\s\S]*?padding: 0\.4rem 2\.4rem 0\.4rem 0\.65rem;/, '.save-zip select reserves chevron clearance');
  const stemCss = await readFile(new URL('../../product/stemmer/style.css', import.meta.url), 'utf8');
  assert.match(stemCss, /\.speed-select \{[\s\S]*?padding: 0\.35rem 2\.4rem 0\.35rem 0\.65rem;/, '.speed-select reserves chevron clearance');
  assert.doesNotMatch(stemAppSrc, /\bextractMixExcerpt\(/, 'no dangling calls to renamed extractMixExcerpt');
  assert.match(stemAppSrc, /row\.mixExcerpt = extractMixExcerptFromBuffer\(row\.buffer, null\);/, 'addChunk pre-caches excerpt via extractMixExcerptFromBuffer');
  assert.match(stemAppSrc, /if \(shortcuts\.isOpen\(\)\) \{\s*if \(event\.key === 'Escape' \|\| event\.key === '\?'\)/, 'shortcuts.isOpen checked before mixer hidden guard');
  assert.match(stemAppSrc, /typeof matchMedia === 'function'/, 'matchMedia guarded');
}

console.log('Stemmer signal and model file checks passed.');
