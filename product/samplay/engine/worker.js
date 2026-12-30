// Loads Stable Audio Open Small v2 (streaming gzip + JSPI when supported), runs conditioning once
// on WebGPU (cached for instant re-rolls), denoises all 4 samples together with batched DiT, and
// decodes each finished sample progressively with the high-precision FP32-compute INT8 decoder.
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART } from './files.js';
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
  postprocessAudio,
  randn,
  sliceLatent,
} from './sampler.js';
import { createTokenizer } from './tokenizer.js';

const STEPS = 8;
// The page asks for this after a crash or a graphics error: one sample at a time, decoded in smaller pieces.
const LIGHT = self.name === 'light';
const LATENT_SIZE = LATENT_CHANNELS * LATENT_STEPS;

async function loadOrt(useJspi) {
  return import(useJspi
    ? '../../stemmer/vendor/ort.jspi.bundle.min.mjs'
    : '../../stemmer/vendor/ort.webgpu.bundle.min.mjs');
}

async function load({ path, parts = 1, size }, onBytes) {
  const url = (part) => new URL(`../${path}${parts > 1 ? `.${part + 1}` : ''}`, import.meta.url);
  if (parts === 1) return modelAsset(url(0), onBytes, size);
  const bytes = new Uint8Array(size);
  let next = 0;
  const fetchParts = async () => {
    while (next < parts) {
      const part = next++;
      bytes.set(await modelAsset(url(part), onBytes, Math.min(PART, size - part * PART)), part * PART);
    }
  };
  await Promise.all([fetchParts(), fetchParts(), fetchParts()]);
  return bytes;
}

/** Downloads gzipped external weights with 3-way prefetch and inflates straight into one Uint8Array. */
async function loadWeights(meta, onBytes) {
  const { path, parts = 1, size, rawSize, encoding } = meta;
  if (!encoding) return load(meta, onBytes);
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

  const prefetch = new Array(parts);
  const startFetch = (p) => modelAsset(url(p), onBytes, Math.min(PART, size - p * PART));
  for (let p = 0; p < Math.min(3, parts); p++) prefetch[p] = startFetch(p);
  try {
    for (let p = 0; p < parts; p++) {
      const bytes = await prefetch[p];
      prefetch[p] = null;
      if (p + 3 < parts) prefetch[p + 3] = startFetch(p + 3);
      await writer.write(bytes);
    }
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
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no-gpu');

  const wide = !adapter.features.has('shader-f16');
  const useJspi = typeof WebAssembly.Suspending === 'function';
  const runtimeMeta = useJspi ? FILES.runtimeJspi : FILES.runtimeAsyncify;
  const total = DOWNLOAD - FILES.runtimeJspi.size + runtimeMeta.size;

  let loaded = 0;
  const onBytes = (count) => postMessage({ type: 'download', loaded: (loaded += count), total });

  const [ort, runtimeGz, tokenizerGz] = await Promise.all([
    loadOrt(useJspi),
    load(runtimeMeta, onBytes),
    load(FILES.tokenizer, onBytes),
  ]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await unzip(runtimeGz);
  ort.env.webgpu.powerPreference = 'high-performance';

  const tokenizerJson = JSON.parse(new TextDecoder().decode(await unzip(tokenizerGz)));
  const tokenize = createTokenizer(tokenizerJson);

  // Freed buffers are only reused after a submit, so submitting every 4 dispatches instead of 16 halves the peak.
  const webgpuEp = [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease', enableMatmulFp32Accumulation: true }];
  const extra = { ep: { webgpuexecutionprovider: { maxNumPendingDispatches: '4' } } };
  // One model at a time: each one's weights leave memory before the next one's arrive.
  const session = async (graphFile, weightsFile, dataPath, executionProviders = webgpuEp) => {
    const [graph, data] = await Promise.all([load(graphFile, onBytes), loadWeights(weightsFile, onBytes)]);
    if (loaded >= total) postMessage({ type: 'preparing' });
    return ort.InferenceSession.create(graph, { externalData: [{ path: dataPath, data }], executionProviders, extra });
  };
  // Benchmarked on WebGPU: cond runs ~25x faster than WASM (17 ms vs 420 ms) with exact 1.000 cosine.
  // Its graph is FP16 only, so a graphics card without shader-f16 has to take the WASM one.
  const cond = await session(FILES.cond, FILES.condWeights, 'cond.data', wide ? ['wasm'] : webgpuEp);
  const dit = await session(wide ? FILES.ditWide : FILES.dit, FILES.ditWeights, 'dit.data');
  // Keep the Oobleck VAE decoder on FP32 compute: FP16 ConvTranspose drifts in phase across
  // the 2048x upsampling stack on WebGPU (measured cos=0.71 vs FP32's 1.00).
  const dec = await session(FILES.decWide, FILES.decWeights, 'dec.data');

  return { ort, cond, dit, dec, tokenize, batched: !LIGHT, piece: LIGHT ? 32 : 52 };
}

let activeJob = 0;
let engine;
let condCache = { key: '', cross: null, global: null };

const loading = () => (engine ||= start().then((sessions) => {
  postMessage({ type: 'ready' });
  return sessions;
}));

async function getConditioning({ ort, cond, tokenize }, promptText, seconds) {
  const key = `${promptText}|${seconds.toFixed(4)}`;
  if (condCache.key === key && condCache.cross && condCache.global) {
    return { cross: condCache.cross, global: condCache.global };
  }
  const { inputIds, attentionMask } = tokenize(promptText);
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
    const cross = condOut.cross.data.slice();
    const global = condOut.global.data.slice();
    condCache = { key, cross, global };
    return { cross, global };
  } finally {
    idsTensor.dispose();
    maskTensor.dispose();
    secTensor.dispose();
    condOut?.cross?.dispose();
    condOut?.global?.dispose();
  }
}

/** With `from`, a sample's latent, generates variations of it: they start from it mixed with `noise` (0-1) instead of from noise alone. */
async function generateSamples({ id, promptText, seconds, targetFrames, channelsMode, seeds, from, noise: level }) {
  const ctx = await loading();
  const { ort, dit, dec, batched, piece } = ctx;
  const schedule = pingpongSchedule(STEPS);
  const tt = from ? [level, ...schedule.filter((t) => t < level)] : schedule;
  const totalSteps = tt.length - 1;
  const initial = (rng) => {
    const noise = randn(LATENT_SIZE, rng);
    return from ? addNoise(from, noise, tt[0]) : noise;
  };
  const totalSamples = seeds.length;
  const latlen = latentLengthForSeconds(seconds);

  const { cross, global } = await getConditioning(ctx, promptText, seconds);
  if (activeJob !== id) return;

  const latents = new Array(totalSamples);
  if (batched && totalSamples > 1) {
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
        if (activeJob !== id) return;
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
  } else {
    const crossTensor = new ort.Tensor('float32', cross, [1, 65, 768]);
    const globalTensor = new ort.Tensor('float32', global, [1, 768]);
    try {
      for (let i = 0; i < totalSamples; i++) {
        if (activeJob !== id) return;
        const rng = createRng(seeds[i]);
        let x = initial(rng);
        for (let step = 0; step < totalSteps; step++) {
          if (activeJob !== id) return;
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
    const channels = postprocessAudio(audio, targetFrames, channelsMode, SR);
    const latent = latents[sampleIdx].slice();
    postMessage(
      { type: 'sample', id, index: sampleIdx, seed: seeds[sampleIdx], channels, sr: SR, latent },
      [latent.buffer, ...channels.map((ch) => ch.buffer)],
    );
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  }

  if (activeJob === id) postMessage({ type: 'done', id });
}

onmessage = async ({ data }) => {
  if (data.type === 'cancel') {
    if (!data.id || activeJob === data.id) activeJob = 0;
    return;
  }
  if (data.type !== 'generate') return;
  activeJob = data.id;
  try {
    await generateSamples(data);
  } catch (error) {
    postMessage({ type: 'error', message: error?.message || String(error) });
  }
};

loading().catch((error) => postMessage({ type: 'error', loading: true, message: error?.message || String(error) }));
