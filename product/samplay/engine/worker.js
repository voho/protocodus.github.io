// Loads Stable Audio Open Small v2 (streaming gzip + JSPI when supported), runs conditioning once
// on WebGPU (cached for instant re-rolls), denoises all 4 samples together with batched DiT, and
// decodes each finished sample progressively with the high-precision FP32-compute INT8 decoder.
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART } from './files.js';
import { condCacheKey, createCondCache, createJobQueue } from './jobs.js';
import { bindDeviceLost, createDitSession, isOomError, loadWithRetry, prefetchConcurrency, releaseSessions, requestWebGpuAdapter, shouldBatchDit, streamOrderedParts } from './runtime.js';
import {
  addNoise,
  DOWNSAMPLING_RATIO,
  LATENT_CHANNELS,
  LATENT_STEPS,
  SR,
  createRng,
  decodePieces,
  latentLengthForSeconds,
  pingpongSchedule,
  pingpongStep,
  postprocessWithLoop,
  randn,
  resolveSimilarStep,
  sliceLatent,
} from './sampler.js';
import { createTokenizer } from './tokenizer.js';

const STEPS = 8;
// The page asks for 'light' after a crash or graphics error, and 'ipad' for iPadOS 13+ (desktop UA, no maxTouchPoints in workers).
const LIGHT = self.name === 'light';
const IPAD = self.name === 'ipad';
const LATENT_SIZE = LATENT_CHANNELS * LATENT_STEPS;

async function loadOrt(useJspi) {
  return import(useJspi
    ? '../../stemmer/vendor/ort.jspi.bundle.min.mjs'
    : '../../stemmer/vendor/ort.webgpu.bundle.min.mjs');
}

/** Streams an asset with AbortSignal support so abandoned downloads cancel immediately. */
async function fetchAssetWithSignal(url, onBytes, expectedSize, signal) {
  if (!signal) return modelAsset(url, onBytes, expectedSize);
  const checkAbort = () => {
    if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  };
  checkAbort();
  const valid = (bytes) => bytes.length > 0 && (!expectedSize || bytes.length === expectedSize);
  let cache;
  try {
    cache = await globalThis.caches?.open('podcare-models-v1');
    const hit = await cache?.match(url.href);
    if (hit?.ok) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      checkAbort();
      if (valid(bytes)) {
        onBytes?.(bytes.length);
        return bytes;
      }
    }
  } catch (err) {
    if (signal.aborted) throw signal.reason ?? err;
    cache = null;
  }
  checkAbort();
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url.pathname.split('/').pop()}: HTTP ${response.status}`);
  const hasExpectedSize = Number.isInteger(expectedSize) && expectedSize > 0;
  let bytes;
  if (response.body && typeof response.body.getReader === 'function' && hasExpectedSize) {
    const out = new Uint8Array(expectedSize);
    const reader = response.body.getReader();
    let offset = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        checkAbort();
        const len = value.byteLength;
        if (!len) continue;
        if (offset + len > expectedSize) throw new Error('Incomplete model file');
        out.set(value, offset);
        offset += len;
        onBytes?.(len);
      }
    } catch (err) {
      reader.cancel(err).catch(() => {});
      throw err;
    } finally {
      reader.releaseLock?.();
    }
    if (offset !== expectedSize) throw new Error('Incomplete model file');
    bytes = out;
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
    checkAbort();
    if (!valid(bytes)) throw new Error('Incomplete model file');
    onBytes?.(bytes.length);
  }
  if (!signal.aborted) {
    try { cache?.put(url.href, new Response(bytes))?.catch?.(() => {}); } catch {}
  }
  return bytes;
}

/** Wraps fetchAssetWithSignal with retry backoff, rolling back reported byte deltas on failed attempts. */
function fetchAsset(url, onBytes, expectedSize, signal) {
  return loadWithRetry(async () => {
    let attemptBytes = 0;
    try {
      return await fetchAssetWithSignal(url, (n) => {
        attemptBytes += n;
        onBytes?.(n);
      }, expectedSize, signal);
    } catch (err) {
      if (attemptBytes > 0) onBytes?.(-attemptBytes);
      throw err;
    }
  }, { signal });
}

async function load({ path, parts = 1, size }, onBytes, signal) {
  const url = (part) => new URL(`../${path}${parts > 1 ? `.${part + 1}` : ''}`, import.meta.url);
  if (parts === 1) return fetchAsset(url(0), onBytes, size, signal);
  const bytes = new Uint8Array(size);
  let next = 0;
  const fetchParts = async () => {
    while (next < parts) {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const part = next++;
      bytes.set(await fetchAsset(url(part), onBytes, Math.min(PART, size - part * PART), signal), part * PART);
    }
  };
  await Promise.all([fetchParts(), fetchParts(), fetchParts()]);
  return bytes;
}

/** Downloads gzipped external weights without head-of-line blocking and inflates straight into one Uint8Array. */
async function loadWeights(meta, onBytes, concurrency = 3, signal = null) {
  const { path, parts = 1, size, rawSize, encoding } = meta;
  if (!encoding) return load(meta, onBytes, signal);
  const url = (part) => new URL(`../${path}${parts > 1 ? `.${part + 1}` : ''}`, import.meta.url);
  const out = new Uint8Array(rawSize);
  let writeAt = 0;

  const inflator = new DecompressionStream(encoding);
  const writer = inflator.writable.getWriter();
  const reader = inflator.readable.getReader();

  const pumpOut = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      out.set(value, writeAt);
      writeAt += value.byteLength;
    }
  })();

  try {
    await streamOrderedParts({
      parts,
      concurrency,
      maxBuffered: concurrency,
      signal,
      fetchPart: (p, partSignal) => fetchAsset(url(p), onBytes, Math.min(PART, size - p * PART), partSignal),
      writePart: (bytes) => writer.write(bytes),
    });
    await writer.close();
    await pumpOut;
  } catch (err) {
    await writer.abort(err).catch(() => {});
    await pumpOut.catch(() => {});
    throw err;
  }
  if (writeAt !== rawSize) throw new Error(`Incomplete weights: got ${writeAt} of ${rawSize} bytes`);
  return out;
}

async function unzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function start() {
  const adapter = await requestWebGpuAdapter(navigator.gpu);
  if (!adapter) throw new Error('no-gpu');

  const wide = !adapter.features.has('shader-f16');
  const useJspi = typeof WebAssembly.Suspending === 'function';
  const runtimeMeta = useJspi ? FILES.runtimeJspi : FILES.runtimeAsyncify;
  const total = DOWNLOAD - FILES.runtimeJspi.size + runtimeMeta.size;
  const batched = shouldBatchDit({
    deviceMemory: navigator.deviceMemory,
    maxBufferSize: adapter.limits?.maxBufferSize,
    userAgent: navigator.userAgent,
    maxTouchPoints: IPAD ? 5 : 0,
  });
  const useBatched = !LIGHT && batched;
  const concurrency = prefetchConcurrency({ batched: useBatched, light: LIGHT });
  const suppressEarlyReject = (promise) => {
    promise.catch(() => {});
    return promise;
  };

  let loaded = 0;
  let preparingSent = false;
  const markPreparing = () => {
    if (!preparingSent) {
      preparingSent = true;
      postMessage({ type: 'preparing' });
    }
  };
  const loadAbort = new AbortController();
  const onBytes = (count) => {
    if (loadAbort.signal.aborted) return;
    loaded += count;
    postMessage({ type: 'download', loaded, total });
    if (loaded >= total) markPreparing();
  };

  // Freed buffers are only reused after a submit, so submitting every 4 dispatches instead of 16 halves the peak.
  const webgpuEp = [{
    name: 'webgpu',
    storageBufferCacheMode: 'lazyRelease',
    defaultBufferCacheMode: 'lazyRelease',
    enableMatmulFp32Accumulation: true,
  }];
  const extra = { ep: { webgpuexecutionprovider: { maxNumPendingDispatches: '4' } } };

  const loadCondAssets = () => suppressEarlyReject(Promise.all([
    load(FILES.cond, onBytes, loadAbort.signal),
    loadWeights(FILES.condWeights, onBytes, concurrency, loadAbort.signal),
  ]));
  const loadDitAssets = () => suppressEarlyReject(Promise.all([
    load(wide ? FILES.ditWide : FILES.dit, onBytes, loadAbort.signal),
    loadWeights(FILES.ditWeights, onBytes, concurrency, loadAbort.signal),
  ]));
  const loadDecAssets = () => suppressEarlyReject(Promise.all([
    load(FILES.decWide, onBytes, loadAbort.signal),
    loadWeights(FILES.decWeights, onBytes, concurrency, loadAbort.signal),
  ]));

  // Start cond alongside runtime + tokenizer so its download does not wait behind unzip().
  let cond = null;
  let dit = null;
  let dec = null;
  let tokenize;
  let ort;
  try {
    const condPromise = loadCondAssets();
    let [loadedOrt, runtimeGz, tokenizerGz] = await Promise.all([
      loadOrt(useJspi),
      load(runtimeMeta, onBytes, loadAbort.signal),
      load(FILES.tokenizer, onBytes, loadAbort.signal),
    ]);
    ort = loadedOrt;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = await unzip(runtimeGz);
    runtimeGz = null;
    ort.env.webgpu.powerPreference = 'high-performance';

    const tokenizerJson = JSON.parse(new TextDecoder().decode(await unzip(tokenizerGz)));
    tokenizerGz = null;
    tokenize = createTokenizer(tokenizerJson);

    // Drop raw JS weight buffers right after InferenceSession.create() to minimize peak mobile/low-RAM memory.
    // On desktop (useBatched), overlap the next model's download with WebGPU shader compilation.
    let [condGraph, condData] = await condPromise;
    const ditPromise = useBatched ? loadDitAssets() : null;
    // Benchmarked on WebGPU: cond runs ~25x faster than WASM (17 ms vs 420 ms) with exact 1.000 cosine.
    // Its graph is FP16 only, so a graphics card without shader-f16 has to take the WASM one.
    cond = await ort.InferenceSession.create(condGraph, {
      externalData: [{ path: 'cond.data', data: condData }],
      executionProviders: wide ? ['wasm'] : webgpuEp,
      extra,
    });
    condGraph = null;
    condData = null;

    let [ditGraph, ditData] = await (ditPromise || loadDitAssets());
    const decPromise = useBatched ? loadDecAssets() : null;
    ({ session: dit } = await createDitSession(ort, {
      wide,
      initialGraph: ditGraph,
      loadGraph: (meta) => load(meta, onBytes, loadAbort.signal),
      ditData,
      webgpuEp,
      extra,
      files: FILES,
    }));
    ditGraph = null;
    ditData = null;

    // Keep the Oobleck VAE decoder on FP32 compute: FP16 ConvTranspose drifts in phase across
    // the 2048x upsampling stack on WebGPU (measured cos=0.71 vs FP32's 1.00).
    let [decGraph, decData] = await (decPromise || loadDecAssets());
    markPreparing();
    dec = await ort.InferenceSession.create(decGraph, {
      externalData: [{ path: 'dec.data', data: decData }],
      executionProviders: webgpuEp,
      extra,
    });
    decGraph = null;
    decData = null;
  } catch (err) {
    loadAbort.abort(err);
    await releaseSessions(cond, dit, dec);
    throw err;
  }
  bindDeviceLost(ort.env?.webgpu?.device, (msg) => {
    engine = null;
    modelReady = false;
    condCache.clear();
    postMessage({ type: 'error', loading: false, message: `WebGPU device lost: ${msg}` });
  });

  return { ort, cond, dit, dec, tokenize, batched: useBatched, piece: LIGHT ? 32 : 52 };
}

let activeJob = 0;
let engine;
let modelReady = false;
const condCache = createCondCache(8);
const jobQueue = createJobQueue();

const loading = () => (engine ||= start().then((sessions) => {
  modelReady = true;
  postMessage({ type: 'ready' });
  return sessions;
}, (error) => {
  engine = null;
  throw error;
}));

async function getConditioning({ ort, cond, tokenize }, promptText, seconds, baseText, tagsText) {
  const key = condCacheKey({ promptText, baseText, tagsText, seconds });
  const cached = condCache.get(key);
  if (cached) return cached;
  const { inputIds, attentionMask } = tokenize.withTags && baseText !== undefined
    ? tokenize.withTags(baseText, tagsText)
    : tokenize(promptText);
  const idsTensor = new ort.Tensor('int64', inputIds, [1, 64]);
  const maskTensor = new ort.Tensor('int64', attentionMask, [1, 64]);
  const secTensor = new ort.Tensor('float32', new Float32Array([seconds]), [1]);
  let condOut;
  try {
    condOut = await cond.run({
      input_ids: idsTensor,
      attention_mask: maskTensor,
      seconds_total: secTensor,
    });
    const entry = { cross: condOut.cross.data.slice(), global: condOut.global.data.slice() };
    condCache.set(key, entry);
    return entry;
  } finally {
    idsTensor.dispose();
    maskTensor.dispose();
    secTensor.dispose();
    condOut?.cross?.dispose();
    condOut?.global?.dispose();
  }
}

/** With `from`, a sample's latent, generates variations of it: they start from it mixed with `noise` (0-1) instead of from noise alone. */
async function generateSamples({ id, promptText, baseText, tagsText, seconds, targetFrames, channelsMode, seeds, from, noise: level, similarStrength = 'balanced' }) {
  const ctx = await loading();
  if (activeJob !== id) return;
  const { ort, dit, dec, batched, piece } = ctx;
  const schedule = pingpongSchedule(STEPS);
  const tt = from
    ? (typeof level === 'number' ? [level, ...schedule.filter((t) => t < level)] : schedule.slice(resolveSimilarStep(similarStrength)))
    : schedule;
  const totalSteps = tt.length - 1;
  const initial = (rng) => {
    const noise = randn(LATENT_SIZE, rng);
    return from ? addNoise(from, noise, tt[0]) : noise;
  };
  const totalSamples = seeds.length;
  const latlen = latentLengthForSeconds(seconds);

  const { cross, global } = await getConditioning(ctx, promptText, seconds, baseText, tagsText);
  if (activeJob !== id) return;

  const latents = new Array(totalSamples);
  const denoiseBatched = async () => {
    // Run all samples together through the DiT (4 are 34% faster on WebGPU than 4 sequential runs).
    const crossBatch = new Float32Array(totalSamples * cross.length);
    const globalBatch = new Float32Array(totalSamples * global.length);
    const rngs = seeds.map((seed) => createRng(seed));
    let xBatch = new Float32Array(totalSamples * LATENT_SIZE);
    for (let i = 0; i < totalSamples; i++) {
      crossBatch.set(cross, i * cross.length);
      globalBatch.set(global, i * global.length);
      xBatch.set(initial(rngs[i]), i * LATENT_SIZE);
    }

    const crossTensor = new ort.Tensor('float32', crossBatch, [totalSamples, 65, 768]);
    const globalTensor = new ort.Tensor('float32', globalBatch, [totalSamples, 768]);
    try {
      for (let step = 0; step < totalSteps; step++) {
        if (activeJob !== id) return false;
        postMessage({ type: 'progress', id, sample: 0, totalSamples, step: step + 1, totalSteps, stage: 'diffuse' });

        const tCurr = tt[step];
        const tNext = tt[step + 1];
        const xTensor = new ort.Tensor('float32', xBatch, [totalSamples, LATENT_CHANNELS, LATENT_STEPS]);
        const tTensor = new ort.Tensor('float32', new Float32Array(totalSamples).fill(tCurr), [totalSamples]);

        let ditOut;
        try {
          ditOut = await dit.run({ x: xTensor, t: tTensor, cross: crossTensor, global: globalTensor });
          let noiseBatch = null;
          if (tNext > 0) {
            noiseBatch = new Float32Array(totalSamples * LATENT_SIZE);
            for (let i = 0; i < totalSamples; i++) {
              noiseBatch.set(randn(LATENT_SIZE, rngs[i]), i * LATENT_SIZE);
            }
          }
          xBatch = pingpongStep(xBatch, ditOut.v.data, tCurr, tNext, noiseBatch);
        } finally {
          xTensor.dispose();
          tTensor.dispose();
          ditOut?.v?.dispose();
        }
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
    } finally {
      crossTensor.dispose();
      globalTensor.dispose();
    }

    for (let i = 0; i < totalSamples; i++) {
      latents[i] = xBatch.subarray(i * LATENT_SIZE, (i + 1) * LATENT_SIZE);
    }
    return true;
  };

  const denoiseSequential = async () => {
    const crossTensor = new ort.Tensor('float32', cross, [1, 65, 768]);
    const globalTensor = new ort.Tensor('float32', global, [1, 768]);
    try {
      for (let i = 0; i < totalSamples; i++) {
        if (activeJob !== id) return false;
        const rng = createRng(seeds[i]);
        let x = initial(rng);
        for (let step = 0; step < totalSteps; step++) {
          if (activeJob !== id) return false;
          postMessage({ type: 'progress', id, sample: i + 1, totalSamples, step: step + 1, totalSteps, stage: 'diffuse' });
          const tCurr = tt[step];
          const tNext = tt[step + 1];
          const xTensor = new ort.Tensor('float32', x, [1, LATENT_CHANNELS, LATENT_STEPS]);
          const tTensor = new ort.Tensor('float32', new Float32Array([tCurr]), [1]);
          let ditOut;
          try {
            ditOut = await dit.run({ x: xTensor, t: tTensor, cross: crossTensor, global: globalTensor });
            const noise = tNext > 0 ? randn(LATENT_SIZE, rng) : null;
            x = pingpongStep(x, ditOut.v.data, tCurr, tNext, noise);
          } finally {
            xTensor.dispose();
            tTensor.dispose();
            ditOut?.v?.dispose();
          }
          await new Promise((resolve) => { setTimeout(resolve, 0); });
        }
        latents[i] = x;
      }
    } finally {
      crossTensor.dispose();
      globalTensor.dispose();
    }
    return true;
  };

  if (batched && totalSamples > 1) {
    let ok = false;
    try {
      ok = await denoiseBatched();
    } catch (error) {
      if (activeJob !== id || !isOomError(error)) throw error;
      ctx.batched = false;
      latents.fill(undefined);
      ok = await denoiseSequential();
    }
    if (!ok) return;
  } else if (!(await denoiseSequential())) {
    return;
  }

  // Decode each sample progressively so variation 1 plays immediately while 2–4 finish decoding.
  for (let sampleIdx = 0; sampleIdx < totalSamples; sampleIdx++) {
    if (activeJob !== id) return;
    postMessage({ type: 'progress', id, sample: sampleIdx + 1, totalSamples, step: totalSteps, totalSteps, stage: 'decode' });

    const frames = latlen * DOWNSAMPLING_RATIO;
    const audio = new Float32Array(2 * frames);
    for (const { first, length, start, end } of decodePieces(latlen, piece)) {
      const zTensor = new ort.Tensor('float32', sliceLatent(latents[sampleIdx], length, first), [1, LATENT_CHANNELS, length]);
      let decOut;
      try {
        decOut = await dec.run({ z: zTensor });
        for (let c = 0; c < 2; c++) {
          const at = c * length * DOWNSAMPLING_RATIO;
          audio.set(decOut.audio.data.subarray(at + (start - first) * DOWNSAMPLING_RATIO, at + (end - first) * DOWNSAMPLING_RATIO), c * frames + start * DOWNSAMPLING_RATIO);
        }
      } finally {
        zTensor.dispose();
        decOut?.audio?.dispose();
      }
      if (activeJob !== id) return;
    }
    const { channels, loopPatch } = postprocessWithLoop(audio, targetFrames, channelsMode, SR);
    const latent = latents[sampleIdx].slice();
    latents[sampleIdx] = null;
    const transfer = [latent.buffer, ...channels.map((ch) => ch.buffer)];
    if (loopPatch) {
      transfer.push(...loopPatch.wrapHead.map((ch) => ch.buffer), ...loopPatch.unFadedEnd.map((ch) => ch.buffer));
    }
    postMessage(
      { type: 'sample', id, index: sampleIdx, seed: seeds[sampleIdx], channels, loopPatch, sr: SR, latent },
      transfer,
    );
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }

  if (activeJob === id) postMessage({ type: 'done', id });
}

onmessage = ({ data }) => {
  if (data.type === 'cancel') {
    if (!data.id || activeJob === data.id) activeJob = 0;
    return;
  }
  if (data.type !== 'generate') return;
  const { id } = data;
  activeJob = id;
  jobQueue.enqueue(async () => {
    if (activeJob !== id) return;
    try {
      await generateSamples(data);
    } catch (error) {
      if (activeJob === id || !modelReady) {
        postMessage({ type: 'error', id, loading: !modelReady, message: error?.message || String(error) });
      }
    }
  });
};

loading().catch((error) => postMessage({ type: 'error', loading: true, message: error?.message || String(error) }));
