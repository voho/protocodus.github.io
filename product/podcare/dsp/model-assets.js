// Only static files are cached. Recordings, transcripts and results stay in memory.
export async function modelAsset(url, onBytes, expectedSize) {
  const valid = (bytes) => bytes.length > 0 && (!expectedSize || bytes.length === expectedSize);
  if (url.protocol === 'file:' && globalThis.process?.versions?.node) {
    const { readFile } = await import('node:fs/promises');
    const bytes = new Uint8Array(await readFile(url));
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
    if (hit?.ok) {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      if (valid(bytes)) {
        onBytes?.(bytes.length);
        return bytes;
      }
    }
  } catch {
    cache = null;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.pathname.split('/').pop()}: HTTP ${response.status}`);
  const counted = onBytes && response.body ? new Response(response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      onBytes(chunk.length);
      controller.enqueue(chunk);
    },
  }))) : response;
  const bytes = new Uint8Array(await counted.arrayBuffer());
  if (!valid(bytes)) throw new Error('Incomplete model file');
  await cache?.put(url.href, new Response(bytes)).catch(() => {});
  return bytes;
}
