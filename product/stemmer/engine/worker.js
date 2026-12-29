// Loads Stem Fission v2 as soon as it starts, then separates songs on the graphics card, chunk by chunk.
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART, SEP_STAGES } from './files.js';
import {
  BINS, CHUNK, FRAMES, MELS, MEL_FRAMES, Joiner, STEMS, applyMasks, melSpectrogram, readChunk, spectrogram,
} from './signal.js';

const RESIDUALS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'];
const SEG = 32;
const SEG_PAD = SEG + 2;
const N_SEGS = Math.ceil(FRAMES / SEG); // 26
const BANDS = 128;
const SPEC_DIM = 128;
const DIM = 384;
const TIME_SLICE = 32; // 4 slices along BANDS=128
const TIME_SLICES = BANDS / TIME_SLICE;
const BAND_SLICE = 101; // 8 slices along padded 808 frames
const BAND_SLICES = 8;
const PLANE = FRAMES * BINS;

// ORT 1.31.1 maps 'float16' tensors to Float16Array when available, else Uint16Array.
const F16Array = typeof Float16Array === 'function' ? Float16Array : Uint16Array;

async function loadOrt(useJspi) {
  return import(useJspi ? '../vendor/ort.jspi.bundle.min.mjs' : '../vendor/ort.webgpu.bundle.min.mjs');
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

/** Downloads compressed external weights with 3-way prefetch and streams straight into a single raw Uint8Array. */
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

function sessionOptions(options) {
  return {
    // lazyRelease keeps exact-size buffer pooling lean; FP32 matmul accumulation avoids f16 overflow.
    // Disabling DQ->MatMulNBits fusion keeps INT4/INT8 weights on the faster FP16 MatMul kernel.
    executionProviders: [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease', enableMatmulFp32Accumulation: true }],
    extra: { session: { enable_dq_matmulnbits_fusion: '0' } },
    ...options,
  };
}

function makeSepScratch(wide) {
  const Arr = wide ? Float32Array : F16Array;
  return {
    wide,
    type: wide ? 'float32' : 'float16',
    Arr,
    specSeg: new Float32Array(4 * SEG_PAD * BINS),
    bandsAll: new Arr(SPEC_DIM * FRAMES * BANDS),
    tSlice: new Arr(TIME_SLICE * FRAMES * DIM),
    bSlice: new Arr(BAND_SLICE * BANDS * DIM),
    hSeg: new Arr(SPEC_DIM * SEG_PAD * BANDS),
    masks: [new Arr(16 * PLANE), new Arr(16 * PLANE)],
  };
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no-gpu');
  const wide = !adapter.features.has('shader-f16');
  const useJspi = typeof WebAssembly.Suspending === 'function' && Boolean(FILES.runtime);
  const runtimeMeta = useJspi ? FILES.runtime : FILES.runtimeFallback;

  let loaded = 0;
  const totalDownload = DOWNLOAD - FILES.runtime.size + runtimeMeta.size;
  const onBytes = (count) => postMessage({ type: 'download', loaded: (loaded += count), total: totalDownload });

  // Download runtime + encoder first, then overlap separator downloads with encoder shader compile
  // while still freeing encoder's ~211 MB raw JS buffer before creating the separator sessions.
  const ortPromise = loadOrt(useJspi);
  let [ort, runtime, encoderGraph, encoderWeights] = await Promise.all([
    ortPromise,
    load(runtimeMeta, onBytes),
    load(FILES[wide ? 'encoderWide' : 'encoder'], onBytes),
    loadWeights(FILES.encoderWeights, onBytes),
  ]);
  const wasmBinary = await unzip(runtime);
  runtime = null;

  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasmBinary;
  ort.env.webgpu.powerPreference = 'high-performance';

  const sepLoad = Promise.all([
    Promise.all(SEP_STAGES.map((name) => load(FILES[wide ? `${name}Wide` : name], onBytes))),
    loadWeights(FILES.separatorWeights, onBytes),
  ]);
  sepLoad.catch(() => {});

  const encoder = await ort.InferenceSession.create(
    encoderGraph,
    sessionOptions({
      externalData: [{ path: 'encoder.data', data: encoderWeights }],
      preferredOutputLocation: Object.fromEntries(RESIDUALS.map((name) => [name, 'gpu-buffer'])),
    }),
  );
  encoderGraph = null;
  encoderWeights = null;

  let [sepGraphs, separatorWeights] = await sepLoad;
  postMessage({ type: 'preparing' });

  const GPU_OUTPUTS = {
    core_l1: { skip0: 'gpu-buffer', x1: 'gpu-buffer' },
    core_l2: { skip1: 'gpu-buffer', x2: 'gpu-buffer' },
    core_l34: { y4: 'gpu-buffer' },
    core_l5: { y5: 'gpu-buffer' },
  };
  const sep = {};
  for (let i = 0; i < SEP_STAGES.length; i++) {
    const name = SEP_STAGES[i];
    sep[name] = await ort.InferenceSession.create(
      sepGraphs[i],
      sessionOptions({
        externalData: [{ path: 'separator.data', data: separatorWeights }],
        ...(GPU_OUTPUTS[name] ? { preferredOutputLocation: GPU_OUTPUTS[name] } : {}),
      }),
    );
    sepGraphs[i] = null;
  }
  sepGraphs = null;
  separatorWeights = null;

  return { ort, encoder, sep, scratch: makeSepScratch(wide) };
}

/** Bit-exact row copy using Uint32Array views (safe for float16 NaN/Inf/subnormals, zero subarray churn). */
function copyBandRowsGather(xArr, tArr, b0) {
  const rowU32 = (DIM * xArr.BYTES_PER_ELEMENT) >> 2;
  const xU32 = new Uint32Array(xArr.buffer, xArr.byteOffset, xArr.byteLength >> 2);
  const tU32 = new Uint32Array(tArr.buffer, tArr.byteOffset, tArr.byteLength >> 2);
  const frameStride = BANDS * rowU32;
  const timeStride = FRAMES * rowU32;
  for (let f = 0; f < FRAMES; f++) {
    const xFrame = f * frameStride + b0 * rowU32;
    const tFrame = f * rowU32;
    for (let b = 0; b < TIME_SLICE; b++) {
      const src = xFrame + b * rowU32;
      const dst = b * timeStride + tFrame;
      for (let d = 0; d < rowU32; d++) tU32[dst + d] = xU32[src + d];
    }
  }
}

function copyBandRowsScatter(yArr, xArr, b0) {
  const rowU32 = (DIM * xArr.BYTES_PER_ELEMENT) >> 2;
  const yU32 = new Uint32Array(yArr.buffer, yArr.byteOffset, yArr.byteLength >> 2);
  const xU32 = new Uint32Array(xArr.buffer, xArr.byteOffset, xArr.byteLength >> 2);
  const frameStride = BANDS * rowU32;
  const timeStride = FRAMES * rowU32;
  for (let f = 0; f < FRAMES; f++) {
    const xFrame = f * frameStride + b0 * rowU32;
    const yFrame = f * rowU32;
    for (let b = 0; b < TIME_SLICE; b++) {
      const src = b * timeStride + yFrame;
      const dst = xFrame + b * rowU32;
      for (let d = 0; d < rowU32; d++) xU32[dst + d] = yU32[src + d];
    }
  }
}

async function runAxialLayer(ort, timeSess, bandSess, xData, scratch) {
  const { type, tSlice, bSlice } = scratch;
  // 1. Time attention in 4 slices along bands, transposed in/out in-place on xData.
  for (let s = 0; s < TIME_SLICES; s++) {
    const b0 = s * TIME_SLICE;
    copyBandRowsGather(xData, tSlice, b0);
    const xT = new ort.Tensor(type, tSlice, [TIME_SLICE, FRAMES, DIM]);
    let yT;
    try {
      ({ y: yT } = await timeSess.run({ x: xT }));
      copyBandRowsScatter(yT.data, xData, b0);
    } finally {
      xT.dispose();
      yT?.dispose();
    }
  }
  // 2. Band attention in 8 contiguous frame slices (801 padded to 808).
  const frameElems = BANDS * DIM;
  for (let s = 0; s < BAND_SLICES; s++) {
    const f0 = s * BAND_SLICE;
    const valid = Math.min(BAND_SLICE, FRAMES - f0);
    const copyLen = valid * frameElems;
    bSlice.set(xData.subarray(f0 * frameElems, f0 * frameElems + copyLen), 0);
    if (valid < BAND_SLICE) bSlice.fill(0, copyLen);
    const xT = new ort.Tensor(type, bSlice, [BAND_SLICE, BANDS, DIM]);
    let yT;
    try {
      ({ y: yT } = await bandSess.run({ x: xT }));
      xData.set(yT.data.subarray(0, copyLen), f0 * frameElems);
    } finally {
      xT.dispose();
      yT?.dispose();
    }
  }
}

async function runModel({ ort, encoder, sep, scratch }, melData, specData, outSlot) {
  const { type, specSeg, bandsAll, hSeg } = scratch;
  const masksOut = scratch.masks[outSlot];
  const mel = new ort.Tensor('float32', melData, [1, 1, MEL_FRAMES, MELS]);
  let heard;
  const toDispose = [];
  const track = (t) => { if (t) toDispose.push(t); return t; };

  try {
    heard = await encoder.run({ mel });
    mel.dispose();

    // 1. spec_enc: 26 segments of 32 frames with ±1 zero halo -> bandsAll [1, 128, 801, 128]
    const segFrameStride = SEG * BANDS;
    const allFrameStride = FRAMES * BANDS;
    for (let s = 0; s < N_SEGS; s++) {
      const f0 = s * SEG;
      const valid = Math.min(SEG, FRAMES - f0);
      const srcStart = Math.max(0, f0 - 1);
      const srcEnd = Math.min(FRAMES, f0 + SEG + 1);
      const dstFrame = srcStart - (f0 - 1);
      const segLen = (srcEnd - srcStart) * BINS;
      for (let c = 0; c < 4; c++) {
        const dstOff = c * SEG_PAD * BINS;
        specSeg.fill(0, dstOff, dstOff + SEG_PAD * BINS);
        specSeg.set(specData.subarray(c * PLANE + srcStart * BINS, c * PLANE + srcStart * BINS + segLen), dstOff + dstFrame * BINS);
      }
      const spT = new ort.Tensor('float32', specSeg, [1, 4, SEG_PAD, BINS]);
      let bT;
      try {
        ({ bands: bT } = await sep.spec_enc.run({ spectrum: spT }));
        const bData = bT.data;
        const copyElems = valid * BANDS;
        for (let c = 0; c < SPEC_DIM; c++) {
          const srcOff = c * segFrameStride;
          bandsAll.set(bData.subarray(srcOff, srcOff + copyElems), c * allFrameStride + f0 * BANDS);
        }
      } finally {
        spT.dispose();
        bT?.dispose();
      }
    }

    // 2. core_pre -> x0 [801, 128, 384]
    const bandsT = new ort.Tensor(type, bandsAll, [1, SPEC_DIM, FRAMES, BANDS]);
    let x0T;
    try {
      ({ x0: x0T } = await sep.core_pre.run({ bands: bandsT, r0: heard.r0 }));
    } finally {
      bandsT.dispose();
      heard.r0?.dispose();
      heard.r0 = null;
    }

    // 3. l0_time (4x) + l0_band (8x) in-place on x0T.data
    await runAxialLayer(ort, sep.l0_time, sep.l0_band, x0T.data, scratch);

    // 4. core_l1 -> core_l2 -> core_l34 -> core_l5 -> core_l6 (noflush gpu-buffer intermediates)
    const x0Gpu = track(new ort.Tensor(type, x0T.data, [FRAMES, BANDS, DIM]));
    let skip0; let x1;
    try {
      ({ skip0, x1 } = await sep.core_l1.run({ x0: x0Gpu, r1: heard.r1, r2: heard.r2 }));
      track(skip0); track(x1);
    } finally {
      x0Gpu.dispose();
      x0T.dispose();
      heard.r1?.dispose(); heard.r1 = null;
      heard.r2?.dispose(); heard.r2 = null;
    }

    let skip1; let x2;
    try {
      ({ skip1, x2 } = await sep.core_l2.run({ x1, r3: heard.r3 }));
      track(skip1); track(x2);
    } finally {
      x1.dispose();
      heard.r3?.dispose(); heard.r3 = null;
    }

    let y4;
    try {
      ({ y4 } = await sep.core_l34.run({ x2, r4: heard.r4, r5: heard.r5 }));
      track(y4);
    } finally {
      x2.dispose();
      heard.r4?.dispose(); heard.r4 = null;
      heard.r5?.dispose(); heard.r5 = null;
    }

    let y5;
    try {
      ({ y5 } = await sep.core_l5.run({ y4, skip1, r6: heard.r6 }));
      track(y5);
    } finally {
      y4.dispose();
      skip1.dispose();
      heard.r6?.dispose(); heard.r6 = null;
    }

    let y7T;
    try {
      ({ y7: y7T } = await sep.core_l6.run({ y5, skip0, r7: heard.r7 }));
    } finally {
      y5.dispose();
      skip0.dispose();
      heard.r7?.dispose(); heard.r7 = null;
    }

    // 5. l7_time (4x) + l7_band (8x) in-place on y7T.data
    await runAxialLayer(ort, sep.l7_time, sep.l7_band, y7T.data, scratch);

    // 6. core_post -> hidden [1, 128, 801, 128]
    const x7T = new ort.Tensor(type, y7T.data, [FRAMES, BANDS, DIM]);
    let hiddenT;
    try {
      ({ hidden: hiddenT } = await sep.core_post.run({ x7: x7T, r8: heard.r8 }));
    } finally {
      x7T.dispose();
      y7T.dispose();
      heard.r8?.dispose(); heard.r8 = null;
    }

    // 7. spec_dec: 26 segments of 32 frames with ±1 zero halo -> masksOut [1, 16, 801, 1025]
    try {
      const hData = hiddenT.data;
      const segMaskStride = SEG * BINS;
      for (let s = 0; s < N_SEGS; s++) {
        const f0 = s * SEG;
        const valid = Math.min(SEG, FRAMES - f0);
        const srcStart = Math.max(0, f0 - 1);
        const srcEnd = Math.min(FRAMES, f0 + SEG + 1);
        const dstFrame = srcStart - (f0 - 1);
        const segLen = (srcEnd - srcStart) * BANDS;
        for (let c = 0; c < SPEC_DIM; c++) {
          const dstOff = c * SEG_PAD * BANDS;
          hSeg.fill(0, dstOff, dstOff + SEG_PAD * BANDS);
          hSeg.set(hData.subarray(c * allFrameStride + srcStart * BANDS, c * allFrameStride + srcStart * BANDS + segLen), dstOff + dstFrame * BANDS);
        }
        const hT = new ort.Tensor(type, hSeg, [1, SPEC_DIM, SEG_PAD, BANDS]);
        let mT;
        try {
          ({ masks: mT } = await sep.spec_dec.run({ hidden: hT }));
          const mData = mT.data;
          const copyElems = valid * BINS;
          for (let c = 0; c < 16; c++) {
            const srcOff = c * segMaskStride;
            masksOut.set(mData.subarray(srcOff, srcOff + copyElems), c * PLANE + f0 * BINS);
          }
        } finally {
          hT.dispose();
          mT?.dispose();
        }
      }
    } finally {
      hiddenT.dispose();
    }

    return masksOut;
  } finally {
    // Safety net for any early throw. (Already-disposed tensors are skipped via nulling above or idempotent dispose.)
    if (heard) {
      for (const name of RESIDUALS) {
        if (heard[name]) { try { heard[name].dispose(); } catch {} }
      }
    }
    for (const t of toDispose) {
      try { t.dispose(); } catch {}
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
      const slotId = index & 1;
      const slot = slots[slotId];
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
      return { index, slotId, slot, silent, scale, masks: null };
    };

    const flush = (item) => {
      let stemsIn;
      if (item.silent) {
        stemsIn = STEMS.map(() => item.slot.chunk);
      } else {
        stemsIn = applyMasks(item.masks, item.slot.spec, stemBuf);
        item.masks = null;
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
        gpuPromise = runModel(sessions, curr.slot.mel, curr.slot.spec, curr.slotId);
        inFlight = gpuPromise.then(() => {}, () => {});
      }

      if (prev) {
        try {
          flush(prev);
        } catch (err) {
          prev = null;
          if (gpuPromise) await gpuPromise.catch(() => null);
          throw err;
        }
        prev = null;
      }

      await yieldLoop();
      if (job !== id) return;

      let next = null;
      if (index + 1 < joiner.count) {
        next = prepare(index + 1);
      }

      if (gpuPromise) {
        curr.masks = await gpuPromise;
      }
      if (job !== id) {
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
