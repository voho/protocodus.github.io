// @ts-check
// Only static files are cached. Recordings, transcripts and results stay in memory.
function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/** @param {URL} url @param {((bytes: number) => void) | null | undefined} onBytes @param {number | undefined} expectedSize @param {{ signal?: AbortSignal }} [opts] */
export async function modelAsset(url, onBytes, expectedSize, { signal } = {}) {
  const checkAbort = () => { if (signal?.aborted) throw abortError(signal); };
  checkAbort();
  const valid = (bytes) => bytes.length > 0 && (!expectedSize || bytes.length === expectedSize);
  // Skip the Node file: fast path when an AbortSignal is supplied so fetch-abort tests exercise fetch().
  if (url.protocol === 'file:' && globalThis.process?.versions?.node && !signal) {
    const { readFile } = await import('node:fs/promises');
    const bytes = new Uint8Array(await readFile(url));
    checkAbort();
    if (!valid(bytes)) throw new Error('Incomplete model file');
    onBytes?.(bytes.length);
    return bytes;
  }
  // Storage can be full or disabled in a private window. In either case
  // the model can still run in memory for this visit.
  let cache;
  try {
    cache = await globalThis.caches?.open('podcare-models-v1');
    const hit = await cache?.match(url.href);
    checkAbort();
    if (hit?.ok) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      checkAbort();
      if (valid(bytes)) {
        onBytes?.(bytes.length);
        return bytes;
      }
    }
  } catch {
    checkAbort();
    cache = null;
  }
  checkAbort();
  const response = await fetch(url, signal ? { signal } : undefined);
  if (signal?.aborted) {
    await response.body?.cancel?.().catch(() => {});
    throw abortError(signal);
  }
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new Error(`${url.pathname.split('/').pop()}: HTTP ${response.status}`);
  }
  const hasExpectedSize = Number.isInteger(expectedSize) && expectedSize > 0;
  let bytes;
  if (response.body && typeof response.body.getReader === 'function' && hasExpectedSize) {
    // Stream directly into the final buffer to avoid TransformStream + 20 MB double-copy.
    const out = new Uint8Array(expectedSize);
    const reader = response.body.getReader();
    let offset = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        checkAbort();
        if (done) break;
        const len = value.byteLength;
        if (len === 0) continue;
        if (offset + len > expectedSize) {
          throw new Error('Incomplete model file');
        }
        out.set(value, offset);
        offset += len;
        onBytes?.(len);
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    } finally {
      reader.releaseLock?.();
    }
    if (offset !== expectedSize) throw new Error('Incomplete model file');
    bytes = out;
  } else if (response.body && typeof response.body.getReader === 'function' && onBytes) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        checkAbort();
        if (done) break;
        const len = value.byteLength;
        if (len === 0) continue;
        chunks.push(value);
        total += len;
        onBytes(len);
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    } finally {
      reader.releaseLock?.();
    }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (!valid(bytes)) throw new Error('Incomplete model file');
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
    checkAbort();
    if (!valid(bytes)) throw new Error('Incomplete model file');
    onBytes?.(bytes.length);
  }
  // Persist to Cache API off the critical return path.
  if (!signal?.aborted) {
    try {
      cache?.put(url.href, new Response(bytes))?.catch?.(() => {});
    } catch {
      // Ignore sync storage failures (quota/private mode).
    }
  }
  return bytes;
}
