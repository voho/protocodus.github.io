// node tests/texture-check.mjs [--shot]     (from fun/steil, dev server on :8790)
//
// Loads tests/pages/texture-array.html in headless Chromium, where
// js/texture-array.js builds the ground and surface arrays, and compares what
// the GPU holds with the numbers tools/textures/fetch_polyhaven.py computed
// from the source maps. --shot also saves the page as tests/pages/texture-array.jpg.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const expected = JSON.parse(readFileSync(here('./pages/texture-array.json'), 'utf8'));
const ground = JSON.parse(readFileSync(here('../assets/textures/ground/ground.json'), 'utf8'));
const surface = JSON.parse(readFileSync(here('../assets/textures/surface/surface.json'), 'utf8'));

// Lossy WebP moves a layer's mean by under two byte levels (most where
// roughness sits against 255 and its overshoot is clipped) and the colour
// under low alpha by under three (it smooths the dark crevices that lie
// there); a premultiplied, flipped or misplaced layer moves them by tens.
const MEAN = 3 / 255, LOW = 8 / 255, COARSE = 4 / 255;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let checks = 0;
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  await page.route(/googletagmanager|google-analytics/, (route) => route.abort());
  const warnings = [], errors = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));

  await page.goto('http://127.0.0.1:8790/fun/steil/tests/pages/texture-array.html');
  await page.waitForFunction(() => window.__probe, null, { timeout: 60_000 });
  await page.evaluate(() => window.__probe.ready);
  const got = await page.evaluate(() => window.__probe.measure());

  const near = (actual, wanted, tolerance, what) => actual.forEach((value, channel) => {
    assert.ok(Math.abs(value - wanted[channel]) <= tolerance,
      `${what} channel ${channel}: ${value.toFixed(4)}, expected ${wanted[channel].toFixed(4)}`);
    checks++;
  });
  const distance = (a, b) => a.reduce((sum, value, channel) => sum + Math.abs(value - b[channel]), 0);

  for (const [folder, size, meta] of [['ground', 1024, ground.layers], ['surface', 512, surface.sets]]) {
    assert.deepEqual(meta.map((entry) => entry.name), expected[folder].map((entry) => entry.name));
    for (const kind of ['a', 'n']) {
      const layers = got[`${folder}-${kind}`];
      assert.equal(layers.length, expected[folder].length);
      let upright = 0, flipped = 0;
      layers.forEach((layer, index) => {
        const want = expected[folder][index][kind];
        const what = `${folder}/${expected[folder][index].name}-${kind}`;
        assert.equal(layer.size, size, `${what} size`);
        near(layer.mean, want.mean, MEAN, `${what} mean`);
        near(layer.low, want.low, LOW, `${what} colour under low alpha`);
        // Mipmaps: the last level is the whole layer averaged. The GPU
        // averages an sRGB layer as light, a data layer as stored.
        if (kind === 'a') {
          const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
          near(layer.coarse.slice(0, 3).map(toLinear), layer.linear, COARSE, `${what} last mip`);
          near(layer.linear, meta[index].albedo, MEAN, `${what} albedo in ${folder}.json`);
          near([layer.coarse[3]], [layer.mean[3]], COARSE, `${what} last mip alpha`);
        } else {
          near(layer.coarse, layer.mean, COARSE, `${what} last mip`);
        }
        assert.ok(layer.wrap <= 2, `${what} does not repeat: ${layer.wrap}`);
        const bottom = want.mean.map((value, channel) => 2 * value - want.top[channel]);
        upright += distance(layer.top, want.top);
        flipped += distance(layer.top, bottom);
      });
      // Halves of one tiling photo differ little, so orientation is judged
      // over the whole array rather than layer by layer.
      assert.ok(upright < flipped / 4, `${folder}-${kind} is upside down: ${upright.toFixed(4)} vs ${flipped.toFixed(4)}`);
      checks++;
    }
  }

  // The array with a missing file: the good layer is intact, the other is
  // mid grey at every mip, and the loss was reported.
  const planks = expected.surface.find((set) => set.name === 'planks').a;
  near(got.broken[0].mean, planks.mean, MEAN, 'broken array, good layer');
  near(got.broken[1].mean, [128, 128, 128, 128].map((v) => v / 255), 1e-6, 'broken array, missing layer');
  near(got.broken[1].coarse, [128, 128, 128, 128].map((v) => v / 255), 1 / 255, 'broken array, missing layer last mip');
  assert.equal(warnings.filter((text) => text.includes('missing-a.webp')).length, 1, `warnings: ${warnings.join(' | ')}`);
  // Chromium reports the 404 itself as a console error; nothing else may.
  assert.deepEqual(errors.filter((text) => !text.includes('404')), []);
  assert.equal(got.glError, 0, 'GL error');

  // After a lost context the arrays are empty until restore() refills them.
  const again = await page.evaluate(() => window.__probe.restore());
  assert.deepEqual(again, got, 'arrays differ after context loss and restore()');
  checks++;

  if (process.argv.includes('--shot')) {
    await page.locator('#sheet').screenshot({ path: here('./pages/texture-array.jpg'), type: 'jpeg', quality: 80 });
  }
} finally {
  await browser.close();
}
console.log(`texture-check: ok, ${checks} comparisons on 5 arrays`);
