// @ts-check
// WebGPU adapter selection, adaptive batching, and FP16->FP32 DiT fallback helpers.

const DEVICE_LOST_RE = /device.*lost|lost.*device|instance reference/i;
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

/** Returns true for mobile/tablet browsers including iPadOS 13+ desktop-spoofed Macintosh UAs. */
function isMobileOrIpad(userAgent = '', maxTouchPoints = 0) {
  const ua = String(userAgent);
  return MOBILE_RE.test(ua) || (Number(maxTouchPoints) > 1 && /Macintosh/i.test(ua));
}

/**
 * Chooses sequential batch=1 DiT on low-RAM/mobile/iPadOS GPUs to avoid multiplying activations 4x.
 * @param {{ deviceMemory?: number, maxBufferSize?: number, userAgent?: string, maxTouchPoints?: number }} [env]
 */
export function shouldBatchDit({ deviceMemory, maxBufferSize, userAgent = '', maxTouchPoints = 0 } = {}) {
  if (Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 4) return false;
  if (Number.isFinite(maxBufferSize) && maxBufferSize > 0 && maxBufferSize < MIN_BATCH_BUFFER_BYTES) return false;
  if (isMobileOrIpad(userAgent, maxTouchPoints)) return false;
  return true;
}

/** Detects permanent WebGPU device loss (unlike OOM, sequential retries cannot recover it). */
export function isDeviceLostError(error) {
  return DEVICE_LOST_RE.test(error?.message || String(error || ''));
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

/** Returns true for transient network/5xx/408/429/incomplete download errors; false for AbortError or 4xx client errors. */
export function isRetryableDownloadError(error) {
  if (error?.name === 'AbortError') return false;
  const msg = error?.message || String(error || '');
  const http = msg.match(/\bHTTP\s+(\d{3})\b/i);
  if (http) {
    const code = Number(http[1]);
    return code === 408 || code === 429 || code >= 500;
  }
  return true;
}

function abortReason(signal) {
  return signal?.reason ?? new DOMException('Aborted', 'AbortError');
}

function abortableDelay(ms, signal) {
  if (!signal) return new Promise((r) => setTimeout(r, ms));
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * Retries transient model asset download failures with backoff without skipping 4xx or AbortError.
 * `fn` receives `(attempt)` where attempt is 0..delays.length.
 * @template T
 * @param {(attempt: number) => Promise<T>} fn
 * @param {{ delays?: number[], sleep?: (ms: number) => Promise<void>, signal?: AbortSignal | null }} [options]
 * @returns {Promise<T>}
 */
export async function loadWithRetry(fn, { delays = DEFAULT_RETRY_DELAYS, sleep, signal } = {}) {
  const wait = sleep || ((ms) => abortableDelay(ms, signal));
  let lastError;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (signal?.aborted) throw abortReason(signal);
    try {
      return await fn(attempt);
    } catch (error) {
      if (signal?.aborted) throw abortReason(signal);
      lastError = error;
      if (attempt >= delays.length || !isRetryableDownloadError(error)) throw error;
      await wait(delays[attempt]);
    }
  }
  throw lastError;
}

/** Chooses download prefetch concurrency: higher on desktop, bounded to 3 on mobile/low-RAM. */
export function prefetchConcurrency({ batched = true, light = false } = {}) {
  return !light && batched ? 6 : 3;
}

/**
 * Fetches indexed chunks out-of-order with bounded memory and feeds them strictly in order
 * to `writePart` without blocking new HTTP fetches behind `writePart` inflation/backpressure.
 */
export async function streamOrderedParts({
  parts,
  concurrency = 3,
  maxBuffered = concurrency,
  fetchPart,
  writePart,
  signal = null,
}) {
  if (!Number.isInteger(parts) || parts <= 0) return;
  const maxFlight = Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : 1;
  const capBuffer = Number.isFinite(maxBuffered) ? Math.max(maxFlight, Math.floor(maxBuffered)) : maxFlight;
  const localAbort = typeof AbortController === 'function' ? new AbortController() : null;
  let failed = null;
  let wake = null;
  const ready = new Map();
  let nextFetch = 0;
  let nextWrite = 0;
  let inFlight = 0;

  const notify = () => {
    if (wake) {
      const fn = wake;
      wake = null;
      fn();
    }
  };
  const wait = () => new Promise((resolve) => { wake = resolve; });

  const fail = (err) => {
    if (failed) return;
    failed = err || new Error('streamOrderedParts failed');
    localAbort?.abort(failed);
    ready.clear();
    notify();
  };
  const onExternalAbort = () => fail(signal.reason || new DOMException('Aborted', 'AbortError'));
  signal?.addEventListener?.('abort', onExternalAbort, { once: true });

  const pump = () => {
    while (!failed && !localAbort?.signal?.aborted && nextFetch < parts && inFlight < maxFlight && (inFlight + ready.size) < capBuffer) {
      const index = nextFetch++;
      inFlight += 1;
      Promise.resolve().then(() => fetchPart(index, localAbort?.signal)).then(
        (chunk) => {
          inFlight -= 1;
          if (failed) return;
          ready.set(index, chunk);
          pump();
          if (index === nextWrite) notify();
        },
        (err) => {
          inFlight -= 1;
          fail(err);
        },
      );
    }
  };

  try {
    if (signal?.aborted) fail(signal.reason || new DOMException('Aborted', 'AbortError'));
    pump();
    while (nextWrite < parts) {
      if (failed) throw failed;
      if (!ready.has(nextWrite)) {
        await wait();
        continue;
      }
      const chunk = ready.get(nextWrite);
      ready.delete(nextWrite);
      nextWrite += 1;
      // Refill the freed slot BEFORE awaiting writePart so HTTP downloads never stall on decompression.
      pump();
      try {
        const writePromise = Promise.resolve().then(() => writePart(chunk, nextWrite - 1));
        if (localAbort?.signal) {
          let onAbort;
          await Promise.race([
            writePromise,
            new Promise((_, reject) => {
              if (localAbort.signal.aborted) {
                reject(abortReason(localAbort.signal));
                return;
              }
              onAbort = () => reject(abortReason(localAbort.signal));
              localAbort.signal.addEventListener?.('abort', onAbort, { once: true });
            }),
          ]).finally(() => {
            if (onAbort) localAbort.signal.removeEventListener?.('abort', onAbort);
          });
        } else {
          await writePromise;
        }
      } catch (err) {
        fail(err);
        throw failed;
      }
    }
    if (failed) throw failed;
  } finally {
    ready.clear();
    signal?.removeEventListener?.('abort', onExternalAbort);
  }
}

/** Safely releases ORT InferenceSessions so partial initialization failures do not leak VRAM. */
export async function releaseSessions(...sessions) {
  for (const session of sessions) {
    if (!session || typeof session.release !== 'function') continue;
    try { await session.release(); } catch {}
  }
}

/**
 * Creates the DiT ORT session, falling back from FP16 (dit.onnx) to FP32 (dit.fp32.onnx)
 * if the GPU driver fails to compile or initialize the shader-f16 graph.
 * Accepts an optional pre-fetched `initialGraph` to avoid downloading the graph after weights.
 */
export async function createDitSession(ort, { wide, initialGraph = null, loadGraph, ditData, webgpuEp, extra, files }) {
  const attempts = wide ? [{ meta: files.ditWide, wide: true, preloaded: initialGraph }] : [
    { meta: files.dit, wide: false, preloaded: initialGraph },
    { meta: files.ditWide, wide: true, preloaded: null },
  ];
  let lastError;
  for (const attempt of attempts) {
    let graph = null;
    try {
      graph = attempt.preloaded || await loadGraph(attempt.meta);
      const session = await ort.InferenceSession.create(graph, {
        externalData: [{ path: 'dit.data', data: ditData }],
        executionProviders: webgpuEp,
        ...(extra ? { extra } : {}),
      });
      return { session, wide: attempt.wide };
    } catch (error) {
      lastError = error;
      if (
        !attempt.wide && (
          error?.name === 'AbortError'
          || isDeviceLostError(error)
          || /out of memory|\boom\b|allocat/i.test(error?.message || '')
          || /\b(?:HTTP\s*\d+|fetch|network|load failed)\b/i.test(error?.message || '')
        )
      ) {
        break;
      }
    } finally {
      attempt.preloaded = null;
      graph = null;
    }
  }
  throw lastError;
}
