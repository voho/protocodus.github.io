// Expand the logarithmic panorama or reflection atlas off the animation thread.
// Transfer the finished RGBA16F buffer directly to the Three texture.
self.onmessage = async ({ data: { url, table } }) => {
  let bitmap;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(response.statusText);
    bitmap = await createImageBitmap(await response.blob());
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const half = new Uint16Array(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      half[i] = table[rgba[i]];
      half[i + 1] = table[rgba[i + 1]];
      half[i + 2] = table[rgba[i + 2]];
      half[i + 3] = 0x3c00;
    }
    self.postMessage({ width, height, half }, [half.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error.message ?? error) });
  } finally {
    bitmap?.close();
  }
};
