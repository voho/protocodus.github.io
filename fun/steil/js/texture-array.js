/* Photo layers for a `sampler2DArray`.

   The ground and surface sets keep data in alpha (height beside the albedo,
   occlusion beside the normal), so a layer must reach the GPU with its colour
   exactly as stored. A 2D canvas cannot do that: it holds premultiplied
   pixels, and reading them back divides by alpha again, which leaves the
   albedo in the low places of a height map with a handful of levels. So each
   file is decoded by `createImageBitmap` with premultiplication and colour
   conversion switched off, and handed to `copyTextureToTexture`, which for a
   source three has never uploaded is a plain `texSubImage3D` of the bitmap
   into one layer.

   The bitmap is flipped at decode (WebGL ignores UNPACK_FLIP_Y for bitmaps),
   so v runs up the photograph and a normal map's green is +v.

   The texture is usable at once as a 1×1 mid-grey stack: flat normal, half
   height, half rough. Array storage cannot be resized, so when the photos
   arrive it is dropped and allocated again at their size (once: a later
   `restore` finds the size right and only refills it); a layer that failed
   to load stays grey. */
const GREY = 128;

export function loadTextureArray(THREE, renderer, urls, { colorSpace = THREE.NoColorSpace, anisotropy = 1 } = {}) {
  const depth = urls.length;
  const texture = new THREE.DataArrayTexture(new Uint8Array(depth * 4).fill(GREY), 1, 1, depth);
  texture.colorSpace = colorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;

  async function decode(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return createImageBitmap(await response.blob(), {
      premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'flipY',
    });
  }

  async function fill() {
    const bitmaps = await Promise.all(urls.map((url) => decode(url).catch((error) => {
      console.warn(`[steil] texture layer ${url} failed, left grey:`, error);
      return null;
    })));
    const first = bitmaps.find(Boolean);
    if (!first) return;
    const { width, height } = first;

    if (texture.image.width !== width || texture.image.height !== height) {
      texture.dispose();
      texture.image = { data: null, width, height, depth };
      // Storage only: there is no pixel block to upload, each layer is copied in below.
      texture.source.dataReady = false;
      texture.needsUpdate = true;
    }
    renderer.initTexture(texture);

    const at = new THREE.Vector3();
    let grey = null;
    bitmaps.forEach((bitmap, layer) => {
      if (!bitmap) grey ??= new THREE.DataTexture(new Uint8Array(width * height * 4).fill(GREY), width, height);
      // copyTextureToTexture rebuilds the whole mip chain after every copy
      // while this flag is set; once, after the last layer, is enough.
      texture.generateMipmaps = layer === depth - 1;
      renderer.copyTextureToTexture(bitmap ? new THREE.Texture(bitmap) : grey, texture, null, at.set(0, 0, layer));
      bitmap?.close();
    });
  }

  const load = () => fill().catch((error) => console.warn('[steil] texture array failed:', error));

  // `restore` is for after `webglcontextrestored`: the layers live only on
  // the GPU, so they are fetched (from the HTTP cache) and uploaded again.
  return { texture, ready: load(), restore: load };
}
