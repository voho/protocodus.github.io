// Turns an equirectangular Radiance .hdr sky into the two textures the rally stage loads:
// node scripts/rally/bake-sky.mjs http://localhost:8000 sky.hdr dusk [exposure] [azimuth of the sun in degrees] [elevation]
// Pass the elevation for a painted sky (paint-sky.mjs), whose light sits at the centre column.
// Prints the direction of the sun and the peak to paste into fun/rally/conditions.js.
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [origin, source, name, exposure = '1', azimuth = '-159', painted] = process.argv.slice(2);
if (!origin || !source || !name) throw new Error('Pass the address of the local site, the .hdr file and a name.');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(error));
  const hdr = await readFile(source);
  await page.route('**/sky.hdr', (route) => route.fulfill({ body: hdr, contentType: 'application/octet-stream' }));
  await page.goto(new URL('/fun/rally/', origin).href);
  const baked = await page.evaluate(async ({ exposure, azimuth, painted }) => {
    const THREE = await import('three');
    const bytes = new Uint8Array(await (await fetch('/sky.hdr')).arrayBuffer());

    // Radiance RGBE with run-length coded scanlines, as Poly Haven ships it.
    let at = 0;
    const line = () => {
      let text = '';
      while (bytes[at] !== 10) text += String.fromCharCode(bytes[at++]);
      at++;
      return text;
    };
    while (line() !== '');
    const [, height, width] = line().match(/-Y (\d+) \+X (\d+)/).map(Number);
    const sky = new Float32Array(width * height * 3);
    const scan = new Uint8Array(width * 4);
    for (let y = 0; y < height; y++) {
      if (bytes[at] !== 2 || bytes[at + 1] !== 2) throw new Error('Unsupported .hdr coding.');
      at += 4;
      for (let channel = 0; channel < 4; channel++)
        for (let x = 0; x < width; ) {
          let count = bytes[at++];
          if (count > 128) {
            const value = bytes[at++];
            for (count -= 128; count--; ) scan[x++ * 4 + channel] = value;
          } else while (count--) scan[x++ * 4 + channel] = bytes[at++];
        }
      for (let x = 0; x < width; x++) {
        const scale = scan[x * 4 + 3] ? exposure * 2 ** (scan[x * 4 + 3] - 136) : 0;
        for (let c = 0; c < 3; c++) sky[(y * width + x) * 3 + c] = scan[x * 4 + c] * scale;
      }
    }

    // The sun is the centre of the brightest light in the panorama.
    let peak = 0;
    for (let i = 0; i < sky.length; i += 3) peak = Math.max(peak, sky[i] + sky[i + 1] + sky[i + 2]);
    let sx = 0,
      sy = 0,
      weight = 0;
    const light = [0, 0, 0];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 3,
          sum = sky[i] + sky[i + 1] + sky[i + 2];
        if (sum < peak * 0.2) continue;
        sx += x * sum;
        sy += y * sum;
        weight += sum;
        const solid = Math.cos((0.5 - (y + 0.5) / height) * Math.PI) * (Math.PI / height) ** 2 * 2;
        for (let c = 0; c < 3; c++) light[c] += sky[i + c] * solid;
      }
    const elevation = painted === null ? (0.5 - (sy / weight + 0.5) / height) * Math.PI : (painted * Math.PI) / 180;
    const turn = (azimuth * Math.PI) / 180;
    // Three reads the panorama with u = atan2(z, x) / 2π + 0.5.
    const shift = Math.round((turn / (2 * Math.PI) + 0.5) * width - (painted === null ? sx / weight : width / 2));
    const direction = [Math.cos(elevation) * Math.cos(turn), Math.sin(elevation), Math.cos(elevation) * Math.sin(turn)];

    // The textures hold radiance as a logarithm in eight bits, up to the
    // brightest light. A dull sky without a sun gets finer steps that way.
    const limit = Math.min(24, Math.ceil(sky.reduce((a, b) => Math.max(a, b)) * 20) / 20),
      code = (v) => Math.round((Math.log1p(32 * Math.min(v, limit)) / Math.log1p(32 * limit)) * 255);
    const column = (x) => (((x - shift) % width) + width) % width;
    const webp = async (w, h, fill) => {
      const canvas = new OffscreenCanvas(w, h),
        ctx = canvas.getContext('2d'),
        image = ctx.createImageData(w, h);
      fill(image.data);
      ctx.putImageData(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.95 });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    };
    // Nothing further than 11 degrees below the horizon is ever seen.
    const rows = (width * 9) / 32;
    const radiance = await webp(width, rows, (out) => {
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < width; x++) {
          const from = (y * width + column(x)) * 3,
            to = (y * width + x) * 4;
          for (let c = 0; c < 3; c++) out[to + c] = code(sky[from + c]);
          out[to + 3] = 255;
        }
    });

    // Reflections are filtered by roughness from a sky 1024 pixels wide, which
    // gives the 256 pixel cube faces that the stage expects.
    const w = 1024,
      h = 512,
      step = width / w,
      half = new Uint16Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 4; c++) {
          let v = 1;
          if (c < 3) {
            v = 0;
            // GL textures start with the bottom row.
            for (let dy = 0; dy < step; dy++)
              for (let dx = 0; dx < step; dx++)
                v += Math.min(limit, sky[((height - 1 - (y * step + dy)) * width + column(x * step + dx)) * 3 + c]) / step ** 2;
          }
          half[(y * w + x) * 4 + c] = THREE.DataUtils.toHalfFloat(v);
        }
    const texture = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(16, 16) });
    const target = new THREE.PMREMGenerator(renderer).fromEquirectangular(texture);
    const atlas = new Uint16Array(target.width * target.height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, atlas);
    const reflections = await webp(target.width, target.height, (out) => {
      for (let i = 0; i < out.length; i++) out[i] = i % 4 === 3 ? 255 : code(THREE.DataUtils.fromHalfFloat(atlas[i]));
    });
    return { radiance, reflections, direction, elevation: (elevation * 180) / Math.PI, light, limit, size: [width, rows, target.width, target.height] };
  }, { exposure: Number(exposure), azimuth: Number(azimuth), painted: painted === undefined ? null : Number(painted) });
  for (const part of ['radiance', 'reflections'])
    await writeFile(new URL(`../../fun/rally/world/${name}-${part}.webp`, import.meta.url), Uint8Array.from(baked[part]));
  console.log(`Sky ${baked.size.slice(0, 2).join('×')}, reflections ${baked.size.slice(2).join('×')}.`);
  console.log(`Sun ${baked.elevation.toFixed(1)}° above the horizon, direction ${baked.direction.map((v) => v.toFixed(3)).join(', ')}.`);
  console.log(`Brightest light (skyPeak): ${baked.limit}.`);
  console.log(`Sunlight (linear red, green, blue): ${baked.light.map((v) => v.toFixed(3)).join(', ')}.`);
} finally {
  await browser.close();
}
