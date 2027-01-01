// @ts-check
// Loads Stem Fission v2 as soon as it starts, then separates songs on the graphics card, chunk by chunk.
import { modelAsset } from '../../podcare/dsp/model-assets.js';
import { DOWNLOAD, FILES, PART, SEP_STAGES } from './files.js';
import {
  BINS, CHUNK, FRAMES, MELS, MEL_FRAMES, Joiner, STEMS, applyMasks, melSpectrogram, readChunk, spectrogram,
} from './signal.js';

const RESIDUALS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'];
const SEG = 64;
const SEG_PAD = SEG + 2;
const N_SEGS = Math.ceil(FRAMES / SEG); // 13
const BANDS = 128;
const SPEC_DIM = 128;
const PLANE = FRAMES * BINS;

// ORT 1.31.1 maps 'float16' tensors to Float16Array when available, else Uint16Array.
const F16Array = typeof globalThis.Float16Array === 'function' ? globalThis.Float16Array : Uint16Array;

async function loadOrt(useJspi) {
  return import(useJspi ? '../vendor/ort.jspi.bundle.min.mjs' : '../vendor/ort.webgpu.bundle.min.mjs');
}

const DOWNLOAD_RETRIES = 2;
const RETRY_DELAYS_MS = [500, 1500];
export const STALL_TIMEOUT_MS = 30_000;

export function isRetryableDownloadError(error) {
  if (!error || error.name === 'AbortError') return false;
  const msg = String(error.message || error);
  const http = msg.match(/HTTP\s+(\d{3})/i);
  if (http) {
    const code = Number(http[1]);
    return code >= 500 || code === 408 || code === 429;
  }
  return /fetch|network|incomplete|timeout|stalled|reset|econn|load failed|input stream/i.test(msg);
}

function abortableSleep(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
    /** @type {{ unref?: () => void }} */ (/** @type {unknown} */ (timer))?.unref?.();
  });
}

/**
 * @param {(onBytes?: (delta: number) => void) => Promise<any>} fn
 * @param {{ onBytes?: (delta: number) => void, signal?: AbortSignal, retries?: number, delays?: number[] }} [opts]
 */
export async function retryDownload(fn, { onBytes, signal, retries = DOWNLOAD_RETRIES, delays = RETRY_DELAYS_MS } = {}) {
  for (let attempt = 0; ; attempt++) {
    let seen = 0;
    const count = onBytes ? (delta) => { seen += delta; onBytes(delta); } : undefined;
    try {
      return await fn(count);
    } catch (error) {
      // Roll back partial progress from failed attempts so the loading bar never inflates past total.
      if (seen > 0 && onBytes) onBytes(-seen);
      if (signal?.aborted || attempt >= retries || !isRetryableDownloadError(error)) throw error;
      await abortableSleep(delays[Math.min(attempt, delays.length - 1)] ?? 500, signal);
    }
  }
}

export async function fetchAssetOnce(url, onBytes, expectedSize, signal, { stallMs = STALL_TIMEOUT_MS } = {}) {
  const localAbort = new AbortController();
  const onExternalAbort = () => localAbort.abort(signal.reason || new DOMException('Aborted', 'AbortError'));
  if (signal?.aborted) onExternalAbort();
  else signal?.addEventListener?.('abort', onExternalAbort, { once: true });
  let stallTimer = null;
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    if (!(stallMs > 0)) return;
    stallTimer = setTimeout(() => {
      stallTimer = null;
      localAbort.abort(new Error(`Download stalled — no progress for ${Math.round(stallMs / 1000)} s.`));
    }, stallMs);
  };
  const wrappedOnBytes = onBytes || stallMs > 0
    ? (delta) => {
      if (delta > 0) armStall();
      onBytes?.(delta);
    }
    : undefined;
  armStall();
  try {
    return await modelAsset(url, wrappedOnBytes, expectedSize, { signal: localAbort.signal });
  } catch (error) {
    // Re-throw stall errors as retryable Errors (not AbortError) unless the caller aborted.
    if (!signal?.aborted && localAbort.signal.aborted && /stalled/i.test(String(localAbort.signal.reason?.message || localAbort.signal.reason || ''))) {
      throw localAbort.signal.reason instanceof Error ? localAbort.signal.reason : new Error(String(localAbort.signal.reason));
    }
    throw error;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    signal?.removeEventListener?.('abort', onExternalAbort);
  }
}

export function prefetchConcurrency(nav = globalThis.navigator, workerName = /** @type {{ name?: string }} */ (globalThis).name) {
  if (workerName === 'low-ram') return 3;
  if (nav?.connection?.saveData) return 3;
  if (Number.isFinite(nav?.deviceMemory) && nav.deviceMemory <= 4) return 3;
  if (/iPhone|iPad|iPod|Mobile|Android/i.test(nav?.userAgent || '')) return 3;
  return 5;
}

async function loadAsset(url, onBytes, expectedSize, signal) {
  return retryDownload((count) => fetchAssetOnce(url, count, expectedSize, signal), { onBytes, signal });
}

async function load({ path, parts = 1, size }, onBytes, signal, concurrency = prefetchConcurrency()) {
  const url = (part) => new URL(`../${path}${parts > 1 ? `.${part + 1}` : ''}`, import.meta.url);
  if (parts === 1) return loadAsset(url(0), onBytes, size, signal);
  const bytes = new Uint8Array(size);
  const workers = Math.max(1, Math.min(parts, concurrency));
  let next = 0;
  const fetchParts = async () => {
    while (next < parts) {
      signal?.throwIfAborted?.();
      const part = next++;
      bytes.set(await loadAsset(url(part), onBytes, Math.min(PART, size - part * PART), signal), part * PART);
    }
  };
  await Promise.all(Array.from({ length: workers }, () => fetchParts()));
  return bytes;
}

/** Downloads compressed external weights with a decoupled sliding-window fetch pool and streams into one Uint8Array. */
export async function loadWeights(meta, onBytes, signal, { concurrency = prefetchConcurrency(), partSize = PART } = {}) {
  const { path, parts = 1, size, rawSize, encoding } = meta;
  if (!encoding) return load(meta, onBytes, signal, concurrency);
  if (!Number.isFinite(rawSize) || rawSize < 0) throw new Error('Invalid weights size.');
  signal?.throwIfAborted?.();
  const url = (part) => new URL(`../${path}${parts > 1 ? `.${part + 1}` : ''}`, import.meta.url);
  const out = new Uint8Array(rawSize);
  let writeAt = 0;

  const inflator = new DecompressionStream(encoding);
  const writer = inflator.writable.getWriter();
  const reader = inflator.readable.getReader();

  let pumpError = null;
  const pumpOut = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (writeAt + value.byteLength > rawSize) {
          throw new Error(`Model weights exceed expected size (${writeAt + value.byteLength} > ${rawSize} bytes).`);
        }
        out.set(value, writeAt);
        writeAt += value.byteLength;
      }
    } catch (err) {
      pumpError = err;
      await reader.cancel(err).catch(() => {});
      throw err;
    }
  })();

  const localAbort = new AbortController();
  const onExternalAbort = () => localAbort.abort(signal.reason || new DOMException('Aborted', 'AbortError'));
  signal?.addEventListener?.('abort', onExternalAbort, { once: true });

  const windowSize = Math.max(1, Math.min(parts, concurrency));
  const ready = new Array(parts).fill(null);
  let nextFetch = 0;
  let nextWrite = 0;
  let active = 0;
  let failed = null;
  let wakeFn = null;
  const wake = () => {
    if (wakeFn) {
      const fn = wakeFn;
      wakeFn = null;
      fn();
    }
  };
  const wait = () => new Promise((resolve) => { wakeFn = resolve; });
  pumpOut.catch((err) => {
    if (!failed) {
      failed = err;
      localAbort.abort(err);
    }
    wake();
  });

  const fill = () => {
    while (
      !failed
      && !localAbort.signal.aborted
      && active < windowSize
      && nextFetch < nextWrite + windowSize
      && nextFetch < parts
    ) {
      const p = nextFetch++;
      active++;
      loadAsset(url(p), onBytes, Math.min(partSize, size - p * partSize), localAbort.signal).then(
        (bytes) => {
          active--;
          if (failed || localAbort.signal.aborted) {
            wake();
            return;
          }
          ready[p] = bytes;
          fill();
          wake();
        },
        (err) => {
          active--;
          if (!failed) {
            failed = err;
            localAbort.abort(err);
          }
          wake();
        },
      );
    }
  };

  try {
    fill();
    while (nextWrite < parts) {
      while (!ready[nextWrite] && !failed && !localAbort.signal.aborted) await wait();
      localAbort.signal.throwIfAborted?.();
      if (failed) throw failed;
      const bytes = ready[nextWrite];
      ready[nextWrite] = null;
      nextWrite++;
      // Advance the sliding window before awaiting inflation so network fetches stay decoupled from writer.write().
      fill();
      await writer.write(bytes);
    }
    await writer.close();
    await pumpOut;
  } catch (err) {
    failed ||= err;
    localAbort.abort(err);
    ready.fill(null);
    await writer.abort(err).catch(() => {});
    await reader.cancel(err).catch(() => {});
    await pumpOut.catch(() => {});
    throw pumpError || err;
  } finally {
    signal?.removeEventListener?.('abort', onExternalAbort);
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

// Single masks buffer: flush(prev) finishes applyMasks synchronously before runModel(curr)
// advances past its first await (encoder.run), saving 26 MB (fp16) / 53 MB (fp32) peak RAM.
export function makeSepScratch(wide) {
  const Arr = wide ? Float32Array : F16Array;
  return {
    wide,
    type: wide ? 'float32' : 'float16',
    specSeg: new Float32Array(4 * SEG_PAD * BINS),
    bandsAll: new Arr(SPEC_DIM * FRAMES * BANDS),
    hSeg: new Arr(SPEC_DIM * SEG_PAD * BANDS),
    masks: new Arr(16 * PLANE),
  };
}

const GPU_OUTPUTS = {
  core_pre: { x0: 'gpu-buffer' },
  core_l0: { skip0: 'gpu-buffer' },
  core_l1: { x1: 'gpu-buffer' },
  core_l2: { skip1: 'gpu-buffer', x2: 'gpu-buffer' },
  core_l34: { y4: 'gpu-buffer' },
  core_l5: { y5: 'gpu-buffer' },
  core_l6: { y7: 'gpu-buffer' },
  core_l7: { x7: 'gpu-buffer' },
};

/** Returns true when an error belongs to a cancelled or superseded split job. */
export function isStaleJobError(activeJob, errorJobId) {
  return errorJobId !== undefined && errorJobId !== activeJob;
}

/** Hooks WebGPU device.lost (ignoring intentional destruction) so resets surface cleanly. */
export function bindDeviceLost(device, onLost) {
  if (!device?.lost || typeof device.lost.then !== 'function') return;
  device.lost.then((info) => {
    if (info?.reason === 'destroyed') return;
    onLost(`GPU device lost: ${info?.message || info?.reason || 'unknown reason'}`);
  });
}

/** Minimum storage buffer binding size required by the largest separator tensor. */
export function requiredStorageBufferBytes(wide) {
  return 16 * PLANE * (wide ? 4 : 2);
}

/** Rejects WebGPU adapters whose maxStorageBufferBindingSize cannot hold separator tensors. */
export function checkAdapterLimits(adapter, wide) {
  const limit = adapter?.limits?.maxStorageBufferBindingSize;
  const needed = requiredStorageBufferBytes(wide);
  if (Number.isFinite(limit) && limit > 0 && limit < needed) {
    throw new Error(`GPU buffer limit too small (${Math.round(limit / 1e6)} MB available, ${Math.ceil(needed / 1e6)} MB needed).`);
  }
}

/** Safely releases ONNX Runtime sessions so partial init failures do not leak VRAM. */
export async function releaseSessions(...sessions) {
  for (const session of sessions) {
    if (!session || typeof session.release !== 'function') continue;
    try { await session.release(); } catch {}
  }
}

async function start() {
  let adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter && navigator.gpu?.requestAdapter) adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('no-gpu');
  const wide = !adapter.features.has('shader-f16');
  checkAdapterLimits(adapter, wide);
  const useJspi = typeof WebAssembly.Suspending === 'function' && Boolean(FILES.runtime);
  const runtimeMeta = useJspi ? FILES.runtime : FILES.runtimeFallback;

  let loaded = 0;
  const totalDownload = DOWNLOAD - FILES.runtime.size + runtimeMeta.size;
  const onBytes = (count) => postMessage({ type: 'download', loaded: (loaded += count), total: totalDownload });

  // Start unzipping the WASM runtime as soon as it finishes so decompression overlaps with encoderWeights.
  // Desktop devices overlap separator downloads immediately; mobile/low-RAM devices start sepLoad as soon
  // as encoderWeights completes (overlapping encoder shader compilation, never blocked behind unzip).
  const loadAbort = new AbortController();
  const sepAbort = new AbortController();
  const concurrency = prefetchConcurrency();
  const startSepLoad = () => {
    const p = Promise.all([
      Promise.all(SEP_STAGES.map((name) => load(FILES[wide ? `${name}Wide` : name], onBytes, sepAbort.signal, concurrency))),
      loadWeights(FILES.separatorWeights, onBytes, sepAbort.signal, { concurrency }),
    ]);
    p.catch((err) => sepAbort.abort(err));
    return p;
  };
  let sepLoad = concurrency > 3 ? startSepLoad() : null;

  const ortPromise = loadOrt(useJspi);
  const wasmPromise = load(runtimeMeta, onBytes, loadAbort.signal, concurrency).then(unzip);
  const encoderGraphPromise = load(FILES[wide ? 'encoderWide' : 'encoder'], onBytes, loadAbort.signal, concurrency);
  const encoderWeightsPromise = loadWeights(FILES.encoderWeights, onBytes, loadAbort.signal, { concurrency })
    .then((bytes) => {
      sepLoad ||= startSepLoad();
      return bytes;
    });

  let [ort, wasmBinary, encoderGraph, encoderWeights] = await Promise.all([
    ortPromise,
    wasmPromise,
    encoderGraphPromise,
    encoderWeightsPromise,
  ]).catch((err) => {
    loadAbort.abort(err);
    sepAbort.abort(err);
    throw err;
  });

  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasmBinary;
  ort.env.webgpu.powerPreference = 'high-performance';

  sepLoad ||= startSepLoad();

  let encoder;
  try {
    encoder = await ort.InferenceSession.create(
      encoderGraph,
      sessionOptions({
        externalData: [{ path: 'encoder.data', data: encoderWeights }],
        preferredOutputLocation: Object.fromEntries(RESIDUALS.map((name) => [name, 'gpu-buffer'])),
      }),
    );
  } catch (err) {
    sepAbort.abort(err);
    throw err;
  }
  encoderGraph = null;
  encoderWeights = null;

  const sep = {};
  let deviceLost = false;
  bindDeviceLost(ort.env?.webgpu?.device, (message) => {
    deviceLost = true;
    engine = null;
    sepAbort.abort(new Error(message));
    releaseSessions(encoder, ...Object.values(sep)).catch(() => {});
    if (typeof postMessage === 'function') {
      postMessage({ type: 'error', loading: !job, id: job, message });
    }
  });

  let sepGraphs;
  let separatorWeights;
  try {
    [sepGraphs, separatorWeights] = await sepLoad;
  } catch (err) {
    sepAbort.abort(err);
    await releaseSessions(encoder);
    throw err;
  }
  postMessage({ type: 'preparing' });

  try {
    for (let i = 0; i < SEP_STAGES.length; i++) {
      if (deviceLost) throw new Error('GPU device lost during initialization.');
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
  } catch (err) {
    await releaseSessions(encoder, ...Object.values(sep));
    throw err;
  }
  sepGraphs = null;
  separatorWeights = null;

  return { ort, encoder, sep, wide };
}

async function runModel({ ort, encoder, sep }, melData, specData, scratch) {
  const { type, specSeg, bandsAll, hSeg, masks: masksOut } = scratch;
  const mel = new ort.Tensor('float32', melData, [1, 1, MEL_FRAMES, MELS]);
  const flushGpu = () => ort.env.webgpu.device?.queue?.onSubmittedWorkDone?.();
  let heard;
  const toDispose = new Set();
  const track = (t) => { if (t) toDispose.add(t); return t; };
  const release = (t) => {
    if (!t) return;
    toDispose.delete(t);
    try { t.dispose(); } catch {}
  };
  track(mel);

  try {
    heard = await encoder.run({ mel });
    release(mel);

    // 1. spec_enc: 13 segments of 64 frames with ±1 zero halo -> bandsAll [1, 128, 801, 128]
    const segFrameStride = SEG * BANDS;
    const allFrameStride = FRAMES * BANDS;
    for (let s = 0; s < N_SEGS; s++) {
      const f0 = s * SEG;
      const valid = Math.min(SEG, FRAMES - f0);
      const srcStart = Math.max(0, f0 - 1);
      const srcEnd = Math.min(FRAMES, f0 + SEG + 1);
      const dstFrame = srcStart - (f0 - 1);
      const segFrames = srcEnd - srcStart;
      const segLen = segFrames * BINS;
      const copyOff = dstFrame * BINS;
      for (let c = 0; c < 4; c++) {
        const dstOff = c * SEG_PAD * BINS;
        // Zero only the unfilled halo frames instead of clearing all 66 frames before overwriting.
        if (copyOff > 0) specSeg.fill(0, dstOff, dstOff + copyOff);
        if (copyOff + segLen < SEG_PAD * BINS) specSeg.fill(0, dstOff + copyOff + segLen, dstOff + SEG_PAD * BINS);
        specSeg.set(specData.subarray(c * PLANE + srcStart * BINS, c * PLANE + srcStart * BINS + segLen), dstOff + copyOff);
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

    // 2. Full core chain kept 100% in VRAM (gpu-buffer intermediates, flushed between stages so
    // Metal releases transient CommandBuffer scratch immediately instead of queuing all layers).
    const bandsT = new ort.Tensor(type, bandsAll, [1, SPEC_DIM, FRAMES, BANDS]);
    let x0;
    try {
      ({ x0 } = await sep.core_pre.run({ bands: bandsT, r0: heard.r0 }));
      track(x0);
      await flushGpu();
    } finally {
      bandsT.dispose();
      heard.r0?.dispose(); heard.r0 = null;
    }

    let skip0;
    try {
      ({ skip0 } = await sep.core_l0.run({ x0, r1: heard.r1 }));
      track(skip0);
      await flushGpu();
    } finally {
      release(x0);
      heard.r1?.dispose(); heard.r1 = null;
    }

    let x1;
    try {
      ({ x1 } = await sep.core_l1.run({ skip0, r2: heard.r2 }));
      track(x1);
      await flushGpu();
    } finally {
      heard.r2?.dispose(); heard.r2 = null;
    }

    let skip1; let x2;
    try {
      ({ skip1, x2 } = await sep.core_l2.run({ x1, r3: heard.r3 }));
      track(skip1); track(x2);
      await flushGpu();
    } finally {
      release(x1);
      heard.r3?.dispose(); heard.r3 = null;
    }

    let y4;
    try {
      ({ y4 } = await sep.core_l34.run({ x2, r4: heard.r4, r5: heard.r5 }));
      track(y4);
      await flushGpu();
    } finally {
      release(x2);
      heard.r4?.dispose(); heard.r4 = null;
      heard.r5?.dispose(); heard.r5 = null;
    }

    let y5;
    try {
      ({ y5 } = await sep.core_l5.run({ y4, skip1, r6: heard.r6 }));
      track(y5);
      await flushGpu();
    } finally {
      release(y4);
      release(skip1);
      heard.r6?.dispose(); heard.r6 = null;
    }

    let y7;
    try {
      ({ y7 } = await sep.core_l6.run({ y5, skip0, r7: heard.r7 }));
      track(y7);
      await flushGpu();
    } finally {
      release(y5);
      release(skip0);
      heard.r7?.dispose(); heard.r7 = null;
    }

    let x7;
    try {
      ({ x7 } = await sep.core_l7.run({ y7, r8: heard.r8 }));
      track(x7);
      await flushGpu();
    } finally {
      release(y7);
      heard.r8?.dispose(); heard.r8 = null;
    }

    let hiddenT;
    try {
      ({ hidden: hiddenT } = await sep.core_post.run({ x7 }));
    } finally {
      release(x7);
    }

    // 3. spec_dec: 13 segments of 64 frames with ±1 zero halo -> masksOut [1, 16, 801, 1025]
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
        const copyOff = dstFrame * BANDS;
        for (let c = 0; c < SPEC_DIM; c++) {
          const dstOff = c * SEG_PAD * BANDS;
          if (copyOff > 0) hSeg.fill(0, dstOff, dstOff + copyOff);
          if (copyOff + segLen < SEG_PAD * BANDS) hSeg.fill(0, dstOff + copyOff + segLen, dstOff + SEG_PAD * BANDS);
          hSeg.set(hData.subarray(c * allFrameStride + srcStart * BANDS, c * allFrameStride + srcStart * BANDS + segLen), dstOff + copyOff);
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
    if (heard) {
      for (const name of RESIDUALS) {
        if (heard[name]) { try { heard[name].dispose(); } catch {} }
      }
    }
    for (const t of toDispose) {
      try { t.dispose(); } catch {}
    }
    toDispose.clear();
  }
}

export function analyzeChunk(channels) {
  let peak = 0;
  let sumSq = 0;
  let total = 0;
  let nonFinite = 0;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    const len = ch.length;
    total += len;
    for (let i = 0; i < len; i++) {
      const v = ch[i];
      if (!Number.isFinite(v)) { nonFinite++; continue; }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sumSq += v * v;
    }
  }
  const count = total - nonFinite;
  const dirty = nonFinite > 0;
  if (!count || peak < 1e-7) return { silent: true, scale: 1, dirty };
  const rms = Number.isFinite(sumSq) ? Math.sqrt(sumSq / count) : peak;
  // Keep chunks in the encoder's healthy range (avoids log-mel 1e-5 floor collapse on quiet audio
  // and bounds peak to avoid FP16 overflow on hot audio).
  const raw = Math.max(rms / 0.1, peak / 0.8);
  const scale = Number.isFinite(raw) && Math.abs(raw - 1) > 0.05 ? Math.max(raw, 1e-3) : 1;
  return { silent: false, scale, dirty };
}

function sanitizeChannels(channels) {
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i++) {
      if (!Number.isFinite(ch[i])) ch[i] = 0;
    }
  }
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
}, (error) => {
  engine = null;
  throw error;
}));

function makeBuffers() {
  return {
    chunk: [new Float32Array(CHUNK), new Float32Array(CHUNK)],
    mel: new Float32Array(MEL_FRAMES * MELS),
    spec: new Float32Array(4 * FRAMES * BINS),
  };
}

// CPU/GPU pipeline: while chunk N executes on the GPU, finish post-processing chunk N-1
// (synchronously before chunk N leaves its first await) and prepare chunk N+1.
export async function runPipeline({ count, prepare, startGpu, flush, yieldLoop, isCancelled }) {
  if (count === 0) return;
  let curr = prepare(0);
  let prev = null;
  for (let index = 0; index < count; index++) {
    const gpuPromise = startGpu(curr);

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

    let next;
    try {
      await yieldLoop();
      if (isCancelled()) {
        if (gpuPromise) await gpuPromise.catch(() => null);
        return;
      }
      next = index + 1 < count ? prepare(index + 1) : null;
    } catch (err) {
      if (gpuPromise) await gpuPromise.catch(() => null);
      throw err;
    }

    if (gpuPromise) {
      curr.masks = await gpuPromise;
    }
    if (isCancelled()) {
      curr.masks = null;
      return;
    }

    prev = curr;
    curr = next;
  }

  if (prev && !isCancelled()) {
    flush(prev);
    prev = null;
  }
}

if (typeof postMessage === 'function') {
  onmessage = async ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'cancel') {
      if (data.id === undefined || job === data.id) job = undefined;
      return;
    }
    if (data.type !== 'split') return;
    job = data.id;
    const { id } = data;
    let channels = Array.isArray(data.channels) ? data.channels : null;
    // Support mono songs sent as a single channel without doubling full-song RAM.
    const mono = channels?.length === 1;
    let scratch = null;
    try {
      const sessions = await loading();
      // Never overlap two GPU runs on the same sessions after a fast cancel + re-split.
      await inFlight;
      if (job !== id) return;

      const length = channels?.[0]?.length || 0;
      if (!channels || !length) {
        if (!isStaleJobError(job, id)) {
          postMessage({ type: 'error', id, message: 'Audio is empty.' });
        }
        return;
      }
      if (channels.length > 2) channels = [channels[0], channels[1]];
      const joiner = new Joiner(length);
      const slots = [makeBuffers(), makeBuffers()];
      const stemBuf = STEMS.map(() => [new Float32Array(CHUNK), new Float32Array(CHUNK)]);
      // Allocate per-split scratch on demand and release in finally (frees 56–110 MB idle RAM).
      scratch = sessions.wide === undefined ? null : makeSepScratch(sessions.wide);

      const prepare = (index) => {
        const slot = slots[index & 1];
        const readTargets = mono ? [slot.chunk[0]] : slot.chunk;
        readChunk(channels, index, readTargets);
        const { silent, scale, dirty } = analyzeChunk(readTargets);
        if (dirty) sanitizeChannels(readTargets);
        if (!silent) {
          if (scale !== 1) scaleChannels(readTargets, 1 / scale);
          if (mono) slot.chunk[1].set(slot.chunk[0]);
          melSpectrogram(/** @type {[Float32Array, Float32Array]} */ (slot.chunk), slot.mel);
          spectrogram(/** @type {[Float32Array, Float32Array]} */ (slot.chunk), slot.spec);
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
          stemsIn = applyMasks(item.masks, item.slot.spec, stemBuf);
          item.masks = null;
          if (item.scale !== 1) {
            for (let s = 0; s < stemsIn.length; s++) scaleChannels(stemsIn[s], item.scale);
          }
        }
        const { from, stems } = joiner.add(stemsIn);
        postMessage(
          { type: 'chunk', id, done: item.index + 1, count: joiner.count, from, stems },
          { transfer: stems.flat().map((channel) => channel.buffer) },
        );
      };

      await runPipeline({
        count: joiner.count,
        prepare,
        startGpu(item) {
          if (item.silent) return null;
          const gpuPromise = runModel(sessions, item.slot.mel, item.slot.spec, scratch);
          inFlight = gpuPromise.then(() => {}, () => {});
          return gpuPromise;
        },
        flush,
        yieldLoop,
        isCancelled: () => job !== id,
      });
    } catch (error) {
      if (!isStaleJobError(job, id)) {
        postMessage({ type: 'error', id, message: error?.message || String(error) });
      }
    } finally {
      if (job === id) job = undefined;
      scratch = null;
      channels = null;
    }
  };

  loading().catch((error) => postMessage({ type: 'error', loading: true, message: error?.message || String(error) }));
}
