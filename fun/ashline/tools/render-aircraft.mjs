// Renders tools/aircraft-models.js: aircraft into the eight-view source sheets that prepare-unit-atlases.mjs bakes, and
// the shield projectors into their structure sheet.
// Requires Playwright + Chrome, cwebp and three (npm i three in any folder; ASHLINE_THREE names its package folder).
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const three = process.env.ASHLINE_THREE;
if (!three) throw new Error('Set ASHLINE_THREE to an installed three package folder');
const root = fileURLToPath(new URL('../', import.meta.url)), temporary = await mkdtemp(join(tmpdir(), 'ashline-aircraft-'));
const page = '<!doctype html><title>Aircraft sheets</title><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>';
const server = createServer(async (request, response) => {
  const path = normalize(new URL(request.url, 'http://localhost').pathname);
  try {
    if (path === '/') { response.setHeader('Content-Type', 'text/html'); response.end(page); return; }
    const data = await readFile(path.startsWith('/three/') ? join(three, path.slice(7)) : join(root, path));
    response.setHeader('Content-Type', 'text/javascript'); response.end(data);
  } catch { response.statusCode = 404; response.end(); }
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { chromium } = await import(process.env.ASHLINE_PLAYWRIGHT || 'playwright');
  browser = await chromium.launch({ channel: process.env.ASHLINE_BROWSER || 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const tab = await browser.newPage();
  await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  const { UNIT_ROTORS } = await import('../assets.js');
  // Both shield projectors share one sheet, on the magenta key the structure loader removes.
  if (process.argv.length === 2 || process.argv.includes('aegis')) {
    const png = await tab.evaluate(async () => {
      const { STRUCTURES, render } = await import('./tools/aircraft-models.js');
      const sheet = document.createElement('canvas'); sheet.width = 1024; sheet.height = 512;
      const ctx = sheet.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.fillStyle = '#ff00ff'; ctx.fillRect(0, 0, 1024, 512);
      for (const [i, model] of Object.values(STRUCTURES).entries()) {
        const image = new Image(); [image.src] = render(model(), { cell: 1024, elevation: .92, extent: 1.75, count: 1 }); await image.decode();
        ctx.drawImage(image, i * 512, 0, 512, 512);
      }
      return sheet.toDataURL('image/png').split(',')[1];
    });
    const file = join(temporary, 'aegis.png');
    await writeFile(file, Buffer.from(png, 'base64'));
    execFileSync(process.env.CWEBP || 'cwebp', ['-quiet', '-q', '95', '-m', '6', file, '-o', join(root, 'assets/generated/aegis.webp')]);
    console.log('aegis');
  }
  // Name types to render only those; every aircraft and the projectors otherwise.
  for (const type of process.argv.length > 2 ? process.argv.slice(2).filter(type => type !== 'aegis') : Object.keys(UNIT_ROTORS)) {
    const png = await tab.evaluate(async type => {
      const { UNIT_ROTORS } = await import('./assets.js'), { MODELS, render } = await import('./tools/aircraft-models.js');
      const views = render(MODELS[type](), { cell: 887, ...UNIT_ROTORS[type] });
      const sheet = document.createElement('canvas'); sheet.width = 1774; sheet.height = 887;
      const ctx = sheet.getContext('2d'); ctx.imageSmoothingQuality = 'high';
      for (let i = 0; i < 8; i++) {
        const image = new Image(); image.src = views[i]; await image.decode();
        ctx.drawImage(image, i % 4 * 443.5, Math.floor(i / 4) * 443.5, 443.5, 443.5);
      }
      return sheet.toDataURL('image/png').split(',')[1];
    }, type);
    const file = join(temporary, `${type}.png`);
    await writeFile(file, Buffer.from(png, 'base64'));
    execFileSync(process.env.CWEBP || 'cwebp', ['-quiet', '-q', '95', '-m', '6', file, '-o', join(root, `assets/generated/directions/${type}.webp`)]);
    console.log(type);
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
