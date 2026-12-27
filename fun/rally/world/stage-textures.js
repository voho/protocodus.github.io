import { Box2, Texture, Vector2 } from 'three';

export async function imageElement(url, signal) {
  const image = new Image();
  const abort = () => image.removeAttribute('src');
  signal.addEventListener('abort', abort, { once: true });
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    return image;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// HTMLImageElement.decode() can still leave WebP conversion inside the first
// WebGL upload. Supply decoded, correctly oriented pixels and keep their source
// available to Three if the graphics context has to be restored.
export function stageTextureLoader(manager) {
  const controller = new AbortController();
  const { signal } = controller;
  const options = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' };

  async function decode(url, texture) {
    let image;
    if (typeof createImageBitmap === 'function') {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(response.statusText);
      const blob = await response.blob();
      signal.throwIfAborted();
      try {
        image = await createImageBitmap(blob, options);
        texture.flipY = false;
      } catch {
        // Older browser decoders may support this source through <img> only.
        signal.throwIfAborted();
      }
    }
    image ??= await imageElement(url, signal);
    if (signal.aborted) {
      image.close?.();
      return;
    }
    texture.image = image;
    texture.needsUpdate = true;
  }
  function load(url) {
    const texture = new Texture();
    manager.itemStart(url);
    decode(url, texture)
      .catch(() => {
        if (!signal.aborted) manager.itemError(url);
      })
      .finally(() => manager.itemEnd(url));
    return texture;
  }
  return { load, abort: () => controller.abort() };
}

// WebGL can queue multiple large transfers and block the next texSubImage2D
// when its staging buffer fills. Poll a fence between regions to keep the
// browser thread free while the graphics driver drains its queue.
function waitForTransfer(gl, signal) {
  signal?.throwIfAborted();
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return Promise.reject(new Error('WebGL texture transfer was interrupted.'));
  gl.flush();
  return new Promise((resolve, reject) => {
    let timer;
    function finish(error) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      gl.deleteSync(fence);
      if (error) reject(error);
      else resolve();
    }
    function abort() {
      finish(signal.reason);
    }
    function poll() {
      const result = gl.clientWaitSync(fence, 0, 0);
      if (result === gl.TIMEOUT_EXPIRED) timer = setTimeout(poll, 4);
      else if (result === gl.WAIT_FAILED) finish(new Error('WebGL texture transfer was interrupted.'));
      else finish();
    }
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(poll, 0);
  });
}

export async function uploadStageTexture(renderer, texture, signal, splitLargeImages = true) {
  signal?.throwIfAborted();
  const image = texture.image;
  if (
    !splitLargeImages ||
    typeof ImageBitmap === 'undefined' ||
    !(image instanceof ImageBitmap) ||
    image.width * image.height < 3_000_000 ||
    texture.mipmaps.length
  ) {
    renderer.initTexture(texture);
    return;
  }
  const gl = renderer.getContext();
  const source = new Texture(image);
  const region = new Box2(),
    offset = new Vector2();
  const rows = Math.max(1, Math.floor(524288 / image.width));
  const mipmaps = texture.generateMipmaps;
  try {
    // Three allocates the full mip chain. The bitmap stays available for
    // context restoration; each copy below reads from its original pixels.
    texture.source.dataReady = false;
    renderer.initTexture(texture);
    texture.source.dataReady = true;
    for (let y = 0; y < image.height; y += rows) {
      await waitForTransfer(gl, signal);
      signal?.throwIfAborted();
      const end = Math.min(y + rows, image.height);
      region.min.set(0, y);
      region.max.set(image.width, end);
      offset.set(0, y);
      texture.generateMipmaps = mipmaps && end === image.height;
      renderer.copyTextureToTexture(source, texture, region, offset);
    }
  } catch (error) {
    // A cancelled partial upload can subsequently be retried in this renderer.
    texture.needsUpdate = true;
    throw error;
  } finally {
    texture.source.dataReady = true;
    texture.generateMipmaps = mipmaps;
    source.dispose();
  }
}
