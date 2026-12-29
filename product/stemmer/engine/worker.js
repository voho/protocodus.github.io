// Loads Stem Fission as soon as it starts, then separates songs on the graphics card, chunk by chunk.
import * as ort from '../vendor/ort.webgpu.bundle.min.mjs';
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART } from './files.js';
import {
  BINS, FRAMES, MELS, MEL_FRAMES, Joiner, STEMS, applyMasks, melSpectrogram, readChunk, spectrogram,
} from './signal.js';

const RESIDUALS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'];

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

async function open(name, wide, onBytes, options) {
  const [graph, weights] = await Promise.all([
    load(FILES[wide ? `${name}Wide` : name], onBytes),
    load(FILES[`${name}Weights`], onBytes),
  ]);
  return () => ort.InferenceSession.create(graph, {
    externalData: [{ path: `${name}.data`, data: weights }],
    // Other cache modes hold on to every buffer size they meet, 10.8 GB in the 32-bit form against 6.7 GB.
    // Sums in 32 bits keep loud passages from overflowing a 16-bit float.
    executionProviders: [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease', enableMatmulFp32Accumulation: true }],
    ...options,
  });
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no-gpu');
  const wide = !adapter.features.has('shader-f16');

  let loaded = 0;
  const onBytes = (count) => postMessage({ type: 'download', loaded: (loaded += count), total: DOWNLOAD });
  const [runtime, openEncoder, openSeparator] = await Promise.all([
    load(FILES.runtime, onBytes),
    open('encoder', wide, onBytes, { preferredOutputLocation: Object.fromEntries(RESIDUALS.map((name) => [name, 'gpu-buffer'])) }),
    open('separator', wide, onBytes),
  ]);
  postMessage({ type: 'preparing' });
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await unzip(runtime);
  ort.env.webgpu.powerPreference = 'high-performance';
  return { encoder: await openEncoder(), separator: await openSeparator() };
}

async function separate({ encoder, separator }, channels) {
  const spectrum = spectrogram(channels);
  const mel = new ort.Tensor('float32', melSpectrogram(channels), [1, 1, MEL_FRAMES, MELS]);
  const heard = await encoder.run({ mel });
  const { masks } = await separator.run({ spectrum: new ort.Tensor('float32', spectrum, [1, 4, FRAMES, BINS]), ...heard });
  for (const name of RESIDUALS) heard[name].dispose();
  return applyMasks(masks.data, spectrum);
}

const isSilent = (channels) => channels.every((channel) => channel.every((v) => Math.abs(v) < 1e-7));

// The page may cancel or replace a song while a chunk is being worked on. The loop looks between chunks.
let job;
let engine;
const loading = () => (engine ||= start().then((sessions) => {
  postMessage({ type: 'ready' });
  return sessions;
}));

onmessage = async ({ data }) => {
  job = data.id;
  if (data.type !== 'split') return;
  const { id, channels } = data;
  try {
    const sessions = await loading();
    const joiner = new Joiner(channels[0].length);
    for (let index = 0; index < joiner.count; index++) {
      const chunk = readChunk(channels, index);
      const { from, stems } = joiner.add(isSilent(chunk) ? STEMS.map(() => chunk) : await separate(sessions, chunk));
      await new Promise((resolve) => { setTimeout(resolve); });
      if (job !== id) return;
      postMessage({ type: 'chunk', id, done: index + 1, count: joiner.count, from, stems },
        stems.flat().map((channel) => channel.buffer));
    }
  } catch (error) {
    postMessage({ type: 'error', message: error?.message || String(error) });
  }
};

loading().catch((error) => postMessage({ type: 'error', loading: true, message: error?.message || String(error) }));
