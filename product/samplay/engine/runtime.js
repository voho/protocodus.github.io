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

/**
 * Creates the DiT ORT session, falling back from FP16 (dit.onnx) to FP32 (dit.fp32.onnx)
 * if the GPU driver fails to compile or initialize the shader-f16 graph.
 */
export async function createDitSession(ort, { wide, loadGraph, ditData, webgpuEp, files }) {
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
