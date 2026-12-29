// Loads Stem Fission as soon as it starts, then separates songs on the graphics card, chunk by chunk.
import * as ort from '../vendor/ort.webgpu.bundle.min.mjs';
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART } from './files.js';
import {
  BINS, CHUNK, FRAMES, MELS, MEL_FRAMES, Joiner, STEMS, applyMasks, melSpectrogram, readChunk, spectrogram,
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

function sessionOptions(options) {
  return {
    // Other cache modes hold on to every buffer size they meet, 10.8 GB in the 32-bit form against 6.7 GB.
    // Sums in 32 bits keep loud passages from overflowing a 16-bit float.
    executionProviders: [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease', enableMatmulFp32Accumulation: true }],
    ...options,
  };
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no-gpu');
  const wide = !adapter.features.has('shader-f16');

  let loaded = 0;
  const onBytes = (count) => postMessage({ type: 'download', loaded: (loaded += count), total: DOWNLOAD });

  // Download and initialize encoder first, releasing its ~237 MB JS weight buffer before
  // allocating separator's ~40 MB JS buffer to lower peak CPU RAM during startup.
  let [runtime, encoderGraph, encoderWeights] = await Promise.all([
    load(FILES.runtime, onBytes),
    load(FILES[wide ? 'encoderWide' : 'encoder'], onBytes),
    load(FILES.encoderWeights, onBytes),
  ]);
  const wasmBinary = await unzip(runtime);
  runtime = null;

  // Download separator weights only after encoder creation releases its JS buffer?
  // Wait: show 'preparing' once downloads finish, so load separator right after encoder creation.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasmBinary;
  ort.env.webgpu.powerPreference = 'high-performance';

  // Overlap separator fetch with encoder shader compilation while still releasing encoder's
  // ~237 MB JS weight buffer before creating the separator session.
  const separatorLoad = Promise.all([
    load(FILES[wide ? 'separatorWide' : 'separator'], onBytes),
    load(FILES.separatorWeights, onBytes),
  ]);
  separatorLoad.catch(() => {});

  const encoder = await ort.InferenceSession.create(
    encoderGraph,
    sessionOptions({
      externalData: [{ path: 'encoder.data', data: encoderWeights }],
      preferredOutputLocation: Object.fromEntries(RESIDUALS.map((name) => [name, 'gpu-buffer'])),
    }),
  );
  encoderGraph = null;
  encoderWeights = null;

  let [separatorGraph, separatorWeights] = await separatorLoad;
  postMessage({ type: 'preparing' });

  const separator = await ort.InferenceSession.create(
    separatorGraph,
    sessionOptions({ externalData: [{ path: 'separator.data', data: separatorWeights }] }),
  );
  separatorGraph = null;
  separatorWeights = null;

  return { encoder, separator };
}

async function runModel({ encoder, separator }, melData, specData) {
  const mel = new ort.Tensor('float32', melData, [1, 1, MEL_FRAMES, MELS]);
  let heard;
  let specTensor;
  try {
    heard = await encoder.run({ mel });
    specTensor = new ort.Tensor('float32', specData, [1, 4, FRAMES, BINS]);
    const { masks } = await separator.run({ spectrum: specTensor, ...heard });
    return masks;
  } finally {
    mel.dispose();
    specTensor?.dispose();
    if (heard) {
      for (const name of RESIDUALS) heard[name]?.dispose();
    }
  }
}

function analyzeChunk(channels) {
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    const len = ch.length;
    count += len;
    for (let i = 0; i < len; i++) {
      const v = ch[i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sumSq += v * v;
    }
  }
  if (peak < 1e-7) return { silent: true, scale: 1 };
  const rms = Math.sqrt(sumSq / count);
  // Keep chunks in the encoder's healthy range (avoids log-mel 1e-5 floor collapse on quiet audio
  // and bounds peak to avoid FP16 overflow on hot audio).
  const raw = Math.max(rms / 0.1, peak / 0.8);
  const scale = Math.abs(raw - 1) > 0.05 ? Math.max(raw, 1e-3) : 1;
  return { silent: false, scale };
}

function scaleChannels(channels, factor) {
  if (factor === 1) return;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i++) ch[i] *= factor;
  }
}

const yieldLoop = () => new Promise((resolve) => { setTimeout(resolve); });

// The page may cancel or replace a song while a chunk is being worked on.
let job;
let engine;
let inFlight = Promise.resolve();
const loading = () => (engine ||= start().then((sessions) => {
  postMessage({ type: 'ready' });
  return sessions;
}));

function makeBuffers() {
  return {
    chunk: [new Float32Array(CHUNK), new Float32Array(CHUNK)],
    mel: new Float32Array(MEL_FRAMES * MELS),
    spec: new Float32Array(4 * FRAMES * BINS),
  };
}

onmessage = async ({ data }) => {
  job = data.id;
  if (data.type !== 'split') return;
  const { id } = data;
  let { channels } = data;
  // Support mono songs sent as a single channel without doubling full-song RAM.
  const mono = channels.length === 1;
  try {
    const sessions = await loading();
    // Never overlap two GPU runs on the same sessions after a fast cancel + re-split.
    await inFlight;
    if (job !== id) return;

    const length = channels[0].length;
    const joiner = new Joiner(length);
    const slots = [makeBuffers(), makeBuffers()];
    const stemBuf = STEMS.map(() => [new Float32Array(CHUNK), new Float32Array(CHUNK)]);

    const prepare = (index) => {
      const slot = slots[index & 1];
      const readTargets = mono ? [slot.chunk[0]] : slot.chunk;
      readChunk(channels, index, readTargets);
      const { silent, scale } = analyzeChunk(readTargets);
      if (!silent) {
        if (scale !== 1) scaleChannels(readTargets, 1 / scale);
        if (mono) slot.chunk[1].set(slot.chunk[0]);
        melSpectrogram(slot.chunk, slot.mel);
        spectrogram(slot.chunk, slot.spec);
      } else if (mono) {
        slot.chunk[1].set(slot.chunk[0]);
      }
      return { index, slot, silent, scale, masks: null };
    };

    const flush = (item) => {
      let stemsIn;
      if (item.silent) {
        stemsIn = STEMS.map(() => item.slot.chunk);
      } else {
        try {
          stemsIn = applyMasks(item.masks.data, item.slot.spec, stemBuf);
        } finally {
          item.masks.dispose();
          item.masks = null;
        }
        if (item.scale !== 1) {
          for (let s = 0; s < stemsIn.length; s++) scaleChannels(stemsIn[s], item.scale);
        }
      }
      const { from, stems } = joiner.add(stemsIn);
      postMessage(
        { type: 'chunk', id, done: item.index + 1, count: joiner.count, from, stems },
        stems.flat().map((channel) => channel.buffer),
      );
    };

    if (joiner.count === 0) return;

    // CPU/GPU pipeline: while chunk N executes on the GPU, finish post-processing chunk N-1
    // (applyMasks + Joiner.add + postMessage) and prepare chunk N+1 (readChunk + mel + spectrogram).
    let curr = prepare(0);
    let prev = null;
    for (let index = 0; index < joiner.count; index++) {
      let gpuPromise = null;
      if (!curr.silent) {
        gpuPromise = runModel(sessions, curr.slot.mel, curr.slot.spec);
        inFlight = gpuPromise.then(
          (masks) => { if (job !== id) masks?.dispose(); },
          () => {},
        );
      }

      if (prev) {
        try {
          flush(prev);
        } catch (err) {
          prev.masks?.dispose();
          prev = null;
          if (gpuPromise) {
            const m = await gpuPromise.catch(() => null);
            m?.dispose();
          }
          throw err;
        }
        prev = null;
      }

      await yieldLoop();
      if (job !== id) {
        // Let inFlight dispose the GPU output once it resolves.
        return;
      }

      let next = null;
      if (index + 1 < joiner.count) {
        next = prepare(index + 1);
      }

      if (gpuPromise) {
        curr.masks = await gpuPromise;
      }
      if (job !== id) {
        curr.masks?.dispose();
        curr.masks = null;
        return;
      }

      prev = curr;
      curr = next;
    }

    if (prev && job === id) {
      flush(prev);
      prev = null;
    }
  } catch (error) {
    postMessage({ type: 'error', message: error?.message || String(error) });
  } finally {
    channels = null;
  }
};

loading().catch((error) => postMessage({ type: 'error', loading: true, message: error?.message || String(error) }));
