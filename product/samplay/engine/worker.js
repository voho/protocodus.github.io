// Loads Stable Audio Open Small once on startup, then generates four 44.1 kHz samples per prompt.
import * as ort from '../../stemmer/vendor/ort.webgpu.bundle.min.mjs';
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART } from './files.js';
import {
  LATENT_CHANNELS,
  LATENT_STEPS,
  SR,
  createRng,
  latentLengthForSeconds,
  pingpongSchedule,
  pingpongStep,
  postprocessAudio,
  randn,
  sliceLatent,
} from './sampler.js';
import { createTokenizer } from './tokenizer.js';

const STEPS = 8;
const LATENT_SIZE = LATENT_CHANNELS * LATENT_STEPS;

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

async function unzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no-gpu');

  let loaded = 0;
  const onBytes = (count) => postMessage({ type: 'download', loaded: (loaded += count), total: DOWNLOAD });

  const [runtimeGz, tokenizerGz, condGraph, condData, ditGraph, ditData, decGraph, decData] = await Promise.all([
    load(FILES.runtime, onBytes),
    load(FILES.tokenizer, onBytes),
    load(FILES.cond, onBytes),
    load(FILES.condWeights, onBytes),
    load(FILES.dit, onBytes),
    load(FILES.ditWeights, onBytes),
    load(FILES.dec, onBytes),
    load(FILES.decWeights, onBytes),
  ]);

  postMessage({ type: 'preparing' });
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await unzip(runtimeGz);
  ort.env.webgpu.powerPreference = 'high-performance';

  const tokenizerJson = JSON.parse(new TextDecoder().decode(await unzip(tokenizerGz)));
  const tokenize = createTokenizer(tokenizerJson);

  // cond runs once per prompt; WASM keeps GPU launch latency and VRAM down.
  const cond = await ort.InferenceSession.create(condGraph, {
    externalData: [{ path: 'cond.data', data: condData }],
    executionProviders: ['wasm'],
  });

  const webgpuEp = [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease', enableMatmulFp32Accumulation: true }];
  const dit = await ort.InferenceSession.create(ditGraph, {
    externalData: [{ path: 'dit.data', data: ditData }],
    executionProviders: webgpuEp,
  });
  const dec = await ort.InferenceSession.create(decGraph, {
    externalData: [{ path: 'dec.data', data: decData }],
    executionProviders: webgpuEp,
  });

  return { cond, dit, dec, tokenize };
}

let activeJob = 0;
let engine;
const loading = () => (engine ||= start().then((sessions) => {
  postMessage({ type: 'ready' });
  return sessions;
}));

async function generateSamples({ id, promptText, seconds, targetFrames, channelsMode, seeds }) {
  const { cond, dit, dec, tokenize } = await loading();
  const tt = pingpongSchedule(STEPS);
  const { inputIds, attentionMask } = tokenize(promptText);

  const idsTensor = new ort.Tensor('int64', inputIds, [1, 64]);
  const maskTensor = new ort.Tensor('int64', attentionMask, [1, 64]);
  const secTensor = new ort.Tensor('float32', new Float32Array([seconds]), [1]);

  let condOut;
  let crossTensor;
  let globalTensor;
  try {
    condOut = await cond.run({
      input_ids: idsTensor,
      attention_mask: maskTensor,
      seconds_total: secTensor,
    });
    crossTensor = new ort.Tensor('float32', condOut.cross.data.slice(), condOut.cross.dims);
    globalTensor = new ort.Tensor('float32', condOut.global.data.slice(), condOut.global.dims);
  } finally {
    idsTensor.dispose();
    maskTensor.dispose();
    secTensor.dispose();
    condOut?.cross?.dispose();
    condOut?.global?.dispose();
  }

  const latlen = latentLengthForSeconds(seconds);
  const totalSamples = seeds.length;

  try {
    for (let sampleIdx = 0; sampleIdx < totalSamples; sampleIdx++) {
      if (activeJob !== id) return;
      const seed = seeds[sampleIdx];
      const rng = createRng(seed);
      let x = randn(LATENT_SIZE, rng);

      for (let step = 0; step < STEPS; step++) {
        if (activeJob !== id) return;
        postMessage({ type: 'progress', id, sample: sampleIdx + 1, totalSamples, step: step + 1, totalSteps: STEPS, stage: 'diffuse' });

        const tCurr = tt[step];
        const tNext = tt[step + 1];
        const xTensor = new ort.Tensor('float32', x, [1, LATENT_CHANNELS, LATENT_STEPS]);
        const tTensor = new ort.Tensor('float32', new Float32Array([tCurr]), [1]);

        let ditOut;
        try {
          ditOut = await dit.run({
            x: xTensor,
            t: tTensor,
            cross: crossTensor,
            global: globalTensor,
          });
          const noise = tNext > 0 ? randn(LATENT_SIZE, rng) : null;
          x = pingpongStep(x, ditOut.v.data, tCurr, tNext, noise);
        } finally {
          xTensor.dispose();
          tTensor.dispose();
          ditOut?.v?.dispose();
        }
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }

      if (activeJob !== id) return;
      postMessage({ type: 'progress', id, sample: sampleIdx + 1, totalSamples, step: STEPS, totalSteps: STEPS, stage: 'decode' });

      const zSliced = sliceLatent(x, latlen);
      const zTensor = new ort.Tensor('float32', zSliced, [1, LATENT_CHANNELS, latlen]);
      let decOut;
      let channels;
      try {
        decOut = await dec.run({ z: zTensor });
        channels = postprocessAudio(decOut.audio.data, targetFrames, channelsMode, SR);
      } finally {
        zTensor.dispose();
        decOut?.audio?.dispose();
      }

      if (activeJob !== id) return;
      postMessage(
        { type: 'sample', id, index: sampleIdx, seed, channels, sr: SR },
        channels.map((ch) => ch.buffer),
      );
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    }

    if (activeJob === id) postMessage({ type: 'done', id });
  } finally {
    crossTensor.dispose();
    globalTensor.dispose();
  }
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
