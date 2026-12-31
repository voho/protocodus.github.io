// WebGPU adapter selection, adaptive batching, and FP16->FP32 DiT fallback helpers.

const OOM_RE = /memory|allocat|oom|buffer|device.*lost|lost.*device|instance reference/i;
const MOBILE_RE = /iPhone|iPad|iPod|Android|Mobile/i;
const MIN_BATCH_BUFFER_BYTES = 512 * 1024 * 1024;

/** Retries bare requestAdapter() if high-performance preference returns null or rejects. */
export async function requestWebGpuAdapter(gpu) {
  if (!gpu?.requestAdapter) return null;
  try {
    const preferred = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (preferred) return preferred;
  } catch {
    // Fall through to bare requestAdapter().
  }
  try {
    return (await gpu.requestAdapter()) || null;
  } catch {
    return null;
  }
}

/** Chooses sequential batch=1 DiT on low-RAM/mobile GPUs to avoid multiplying activations 4x. */
export function shouldBatchDit({ deviceMemory, maxBufferSize, userAgent = '' } = {}) {
  if (Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 4) return false;
  if (Number.isFinite(maxBufferSize) && maxBufferSize > 0 && maxBufferSize < MIN_BATCH_BUFFER_BYTES) return false;
  if (MOBILE_RE.test(String(userAgent))) return false;
  return true;
}

/** Detects allocation/OOM/GPU-loss failures eligible for batch=1 fallback or graphics error copy. */
export function isOomError(error) {
  return OOM_RE.test(error?.message || String(error || ''));
}

/** Pauses automatic ~306 MB model download when Data Saver or a 2G connection is reported. */
export function shouldAutoLoadModel(connection) {
  if (!connection) return true;
  if (connection.saveData) return false;
  return connection.effectiveType !== '2g' && connection.effectiveType !== 'slow-2g';
}

/** Subscribes to WebGPU device.lost, ignoring intentional 'destroyed' teardowns. */
export function bindDeviceLost(device, onLost) {
  const lost = device?.lost;
  if (!lost || typeof lost.then !== 'function' || typeof onLost !== 'function') return false;
  lost.then((info) => {
    if (info?.reason === 'destroyed') return;
    onLost(info?.message || 'WebGPU device lost');
  }).catch(() => {});
  return true;
}

const DEFAULT_RETRY_DELAYS = [500, 1500];

/** Returns true for transient network/5xx/408/429/incomplete download errors; false for 4xx client errors. */
export function isRetryableDownloadError(error) {
  const msg = error?.message || String(error || '');
  const http = msg.match(/\bHTTP\s+(\d{3})\b/i);
  if (http) {
    const code = Number(http[1]);
    return code === 408 || code === 429 || code >= 500;
  }
  return true;
}

/**
 * Retries transient model asset download failures with backoff without skipping 4xx errors.
 * `fn` receives `(attempt)` where attempt is 0..delays.length.
 */
export async function loadWithRetry(fn, { delays = DEFAULT_RETRY_DELAYS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= delays.length || !isRetryableDownloadError(error)) throw error;
      await sleep(delays[attempt]);
    }
  }
  throw lastError;
}

/**
 * Creates the DiT ORT session, falling back from FP16 (dit.onnx) to FP32 (dit.fp32.onnx)
 * if the GPU driver fails to compile or initialize the shader-f16 graph.
 */
export async function createDitSession(ort, { wide, loadGraph, ditData, webgpuEp, extra, files }) {
  const attempts = wide ? [{ meta: files.ditWide, wide: true }] : [
    { meta: files.dit, wide: false },
    { meta: files.ditWide, wide: true },
  ];
  let lastError;
  for (const attempt of attempts) {
    let graph = null;
    try {
      graph = await loadGraph(attempt.meta);
      const session = await ort.InferenceSession.create(graph, {
        externalData: [{ path: 'dit.data', data: ditData }],
        executionProviders: webgpuEp,
        ...(extra ? { extra } : {}),
      });
      return { session, wide: attempt.wide };
    } catch (error) {
      lastError = error;
    } finally {
      graph = null;
    }
  }
  throw lastError;
}
