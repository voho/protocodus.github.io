// End-to-end browser check for /product/samplay/. Test machines have no GPU capable of running
// the neural networks, so only the ONNX sessions inside worker.js are stubbed; the real page,
// prompt composer, musical controls, tokenizer, sampler math, playback, and WAV/FLAC encoders run.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { checkBatch, checkContrast, checkDownloadAlignment, checkFileButtons, checkPressedButtons, toolEvents } from '../helpers/audio-tools.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputDir = resolve(root, 'test-results/samplay');
await mkdir(outputDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8',
};
const server = createServer(async (req, res) => {
  try {
    let target = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!target.startsWith(root + sep)) throw new Error('path');
    if ((await stat(target)).isDirectory()) target = resolve(target, 'index.html');
    res.setHeader('Content-Type', mime[extname(target)] || 'application/octet-stream');
    createReadStream(target).on('error', () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end('Not Found');
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

const replace = (source, pattern, value) => {
  assert.match(source, pattern, `expected worker pattern ${pattern}`);
  return source.replace(pattern, value);
};

// Stub only the ONNX Runtime sessions and asset downloads inside worker.js.
let worker = await readFile(resolve(root, 'product/samplay/engine/worker.js'), 'utf8');
worker = replace(worker, /import \{ DOWNLOAD, FILES, PART \} from '\.\/files\.js';\n/, 'const DOWNLOAD = 306000000;\n');
worker = replace(worker, /async function start\(\) \{[\s\S]*?\n\}\n/, `async function start() {
  if (!navigator.gpu?.requestAdapter || !(await navigator.gpu.requestAdapter())) throw new Error('no-gpu');
  const ort = {
    Tensor: class Tensor {
      constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; }
      dispose() {}
    },
  };
  for (let step = 0; step <= 8; step++) {
    postMessage({ type: 'download', loaded: (step * DOWNLOAD) / 8, total: DOWNLOAD });
    await new Promise((resolve) => { setTimeout(resolve, 180); });
  }
  postMessage({ type: 'preparing' });
  await new Promise((resolve) => { setTimeout(resolve, 250); });
  const tokenize = () => ({ inputIds: new BigInt64Array(64), attentionMask: new BigInt64Array(64) });
  const cond = {
    async run() {
      return {
        cross: new ort.Tensor('float32', new Float32Array(65 * 768), [1, 65, 768]),
        global: new ort.Tensor('float32', new Float32Array(768), [1, 768]),
      };
    },
  };
  const dit = {
    async run({ x }) {
      await new Promise((resolve) => { setTimeout(resolve, 25); });
      return { v: new ort.Tensor('float32', new Float32Array(x.data.length), x.dims) };
    },
  };
  const dec = {
    async run({ z }) {
      const latlen = z.dims[2];
      const frames = latlen * 2048;
      const out = new Float32Array(2 * frames);
      const seedOffset = Math.abs(z.data[0]);
      const freq = 220 + (seedOffset % 1) * 330;
      for (let i = 0; i < frames; i++) {
        const env = Math.exp(-i / (frames * 0.45)) * (0.65 + 0.35 * Math.sin(i * 0.0005));
        out[i] = 0.65 * env * Math.sin((2 * Math.PI * freq * i) / 44100);
        out[frames + i] = 0.65 * env * Math.sin((2 * Math.PI * (freq * 1.005) * i) / 44100 + 0.3);
      }
      return { audio: new ort.Tensor('float32', out, [1, 2, frames]) };
    },
  };
  return { ort, cond, dit, dec, tokenize, batched: !LIGHT, piece: LIGHT ? 32 : 52 };
}\n`);

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required'],
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

async function open(hasGpu, device = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...device });
  const body = hasGpu
    ? worker.replace('if (!navigator.gpu?.requestAdapter || !(await navigator.gpu.requestAdapter()))', 'if (false)')
    : worker.replace('if (!navigator.gpu?.requestAdapter || !(await navigator.gpu.requestAdapter()))', 'if (true)');
  await context.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  await context.route((url) => url.origin !== origin, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await context.route('**/product/samplay/engine/worker.js', (route) => route.fulfill({ body, contentType: 'text/javascript' }));
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(`${origin}/product/samplay/`);
  return { page, problems };
}

try {
  const { page, problems } = await open(true);

  // Opens with a random sample prompt already filled in; Random picks a different one.
  const initialPrompt = await page.inputValue('#prompt');
  assert.ok(initialPrompt.trim().length > 5, 'initial prompt is pre-filled with a random sample');
  await page.click('#random-prompt');
  const nextPrompt = await page.inputValue('#prompt');
  assert.ok(nextPrompt.trim().length > 5 && nextPrompt !== initialPrompt, 'Random button switches prompt');

  // Quick prompt chip populates textarea while model loads.
  await page.click('.chip >> text=Guitar solo');
  assert.match(await page.inputValue('#prompt'), /guitar solo/i);
  assert.equal(await page.textContent('#presets [aria-pressed="true"]'), 'Guitar solo');
  await page.waitForFunction(() => /Waiting for the model/.test(document.getElementById('gen-note').textContent));
  assert.ok(await page.locator('#generate').isDisabled(), 'Generate waits for the model');
  assert.equal(await page.innerText('#generate'), 'Generate (waiting for model)');
  assert.ok((await page.locator('#model-bar').boundingBox()).height >= 14);
  assert.match(await page.getAttribute('#generate use', 'href'), /#wand$/);
  await page.screenshot({ path: resolve(outputDir, 'loading.png') });

  // Musical controls: 1 bar at 120 BPM in G minor, note G2.
  await page.click('#ch-stereo');
  await page.fill('#bpm', ''); // The random prompt may have set 120, and an unchanged value is not counted.
  await page.locator('#bpm').blur();
  await page.fill('#bpm', '120');
  await page.selectOption('#key', 'G minor');
  await page.selectOption('#note', 'G2');
  await page.click('#mode-bars');
  await page.selectOption('#bars', '4');
  await page.fill('#bpm', '40');
  assert.ok(await page.locator('#duration-scale').isHidden(), 'invalid duration has no scale');
  await page.fill('#bpm', '120');
  await page.selectOption('#bars', '1');
  assert.match(await page.textContent('#prompt-summary'), /1 bar at 120 BPM \(2\.00 s\) · G min · note G2 · stereo/);
  assert.ok(await page.locator('#duration-scale').isVisible());
  const percent = await page.locator('#duration-scale').evaluate(el => parseFloat(el.style.getPropertyValue('--extent')));
  assert.ok(Math.abs(percent - 100 * 2 / 11) < 0.01, 'scale converts bars and tempo to seconds');

  await page.waitForFunction(() => !document.getElementById('generate').disabled);
  assert.equal(await page.textContent('#model-title'), 'Model ready');
  assert.equal(await page.innerText('#generate'), 'Generate 4 samples');

  // Start generation, verify progress, cancel, then re-run.
  await page.click('#generate');
  await page.waitForFunction(() => /Generating 4 samples|Sample 1 of 4/.test(document.getElementById('work-stage').textContent));
  await page.click('#cancel');
  assert.ok(await page.locator('#generate').isEnabled(), 'cancelled generation can run again');

  // Generate 4 stereo samples. The rows stay where they are as samples arrive and the batch finishes.
  await page.click('#generate');
  const rowTops = () => page.locator('.sample-row').evaluateAll(rows => rows.map(row => Math.round(row.getBoundingClientRect().top + scrollY)));
  const topsBefore = await rowTops();
  await page.waitForSelector('#save-all .file-download:enabled');
  assert.deepEqual(await rowTops(), topsBefore, 'finishing does not move the samples');
  assert.equal(await page.locator('.sample-row').count(), 4);

  assert.equal(await page.locator('#wav-depth, [data-format^="mp3"]').count(), 0);
  assert.equal(await page.locator('#save-all .file-download').count(), 4);
  assert.equal(await page.locator('.sample-row .file-download').count(), 16);
  const first = format => page.locator(`.sample-row [data-format="${format}"]`).first();
  const wav = first('wav_24');
  assert.match(await wav.innerText(), /529\sKB$/);
  assert.match(await page.innerText('#save-all [data-format="wav_24"]'), /2.1\sMB$/);
  assert.match(await first('wav_32').innerText(), /706\sKB$/);
  assert.match(await first('wav_16').innerText(), /353\sKB$/);
  assert.match(await page.innerText('#save-all [data-format="flac_16"]'), /≈.*[KM]B$/);

  // Playback, loop toggle, and a waveform click that plays the whole sample from its start.
  assert.ok(await page.locator('#width').isEnabled(), 'stereo width enabled for stereo samples');
  await page.click('#loop');
  assert.equal(await page.getAttribute('#loop', 'aria-pressed'), 'true');
  await checkPressedButtons(page);
  await checkDownloadAlignment(page, '.sample-row', '.sample-paper', '.strip-play');
  await page.locator('.sample-paper').first().click({ position: { x: 300, y: 20 } });
  await page.waitForFunction(() => document.querySelector('.sample-row').classList.contains('is-playing'));
  assert.ok(Number(await page.getAttribute('.sample-paper', 'aria-valuenow')) < 0.6, 'a waveform click starts at the beginning, not where it landed');
  // Horizontal pointer drag > 8 px scrubs cleanly without triggering a click restart at 0.
  const paperBox = await page.locator('.sample-paper').first().boundingBox();
  await page.mouse.move(paperBox.x + paperBox.width * 0.2, paperBox.y + paperBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(paperBox.x + paperBox.width * 0.75, paperBox.y + paperBox.height / 2, { steps: 6 });
  await page.mouse.up();
  const scrubbedPos = Number(await page.getAttribute('.sample-paper', 'aria-valuenow'));
  assert.ok(scrubbedPos >= 1.2 && scrubbedPos <= 1.8, `horizontal drag scrubs playhead (got ${scrubbedPos})`);
  await page.screenshot({ path: resolve(outputDir, 'desktop.png'), fullPage: true });
  await page.locator('.sample-row .strip-play').first().click();

  // Download stereo WAV (24-bit) — verify RIFF header, 2 channels, exact 88,200 frames (1 bar @ 120 BPM).
  const [wavStereo] = await Promise.all([
    page.waitForEvent('download'),
    wav.click(),
  ]);
  assert.match(wavStereo.suggestedFilename(), /120bpm-gmin-g2-1bar-stereo-1\.wav$/);
  const wavStereoBytes = await readFile(await wavStereo.path());
  assert.equal(wavStereoBytes.toString('latin1', 0, 4), 'RIFF');
  assert.equal(wavStereoBytes.readUInt16LE(22), 2, 'stereo WAV has 2 channels');
  assert.equal(wavStereoBytes.readUInt32LE(24), 44100, 'WAV is 44.1 kHz');
  assert.equal(wavStereoBytes.readUInt32LE(40), 88200 * 2 * 3, 'exact 1 bar @ 120 BPM (88,200 frames) 24-bit stereo');

  await page.waitForSelector('#save-all .file-download:enabled');

  // Download stereo FLAC — verify fLaC magic header.
  const [flacStereo] = await Promise.all([
    page.waitForEvent('download'),
    first('flac_16').click(),
  ]);
  assert.match(flacStereo.suggestedFilename(), /stereo-1\.flac$/);
  const flacStereoBytes = await readFile(await flacStereo.path());
  assert.equal(flacStereoBytes.toString('latin1', 0, 4), 'fLaC');

  await page.waitForSelector('#save-all .file-download:enabled');

  // Switch to Mono and verify exact 1-channel WAV and FLAC exports.
  await page.click('#ch-mono');
  assert.match(await page.textContent('#prompt-summary'), /mono$/);
  await page.click('#generate');
  await page.waitForSelector('#save-all .file-download:enabled');
  assert.ok(await page.locator('#width').isDisabled(), 'stereo width disabled for mono samples');

  const [wavMono] = await Promise.all([
    page.waitForEvent('download'),
    wav.click(),
  ]);
  assert.match(wavMono.suggestedFilename(), /mono-1\.wav$/);
  const wavMonoBytes = await readFile(await wavMono.path());
  assert.equal(wavMonoBytes.readUInt16LE(22), 1, 'mono WAV has 1 channel');
  assert.equal(wavMonoBytes.readUInt32LE(40), 88200 * 1 * 3, 'exact 1 bar @ 120 BPM 24-bit mono');

  await page.waitForSelector('#save-all .file-download:enabled');

  const [flacMono] = await Promise.all([
    page.waitForEvent('download'),
    first('flac_16').click(),
  ]);
  const flacMonoBytes = await readFile(await flacMono.path());
  assert.equal(flacMonoBytes.toString('latin1', 0, 4), 'fLaC');
  // FLAC STREAMINFO byte 12+13 stores sample rate (20 bits) + (channels - 1) (3 bits) + bps-1 (5 bits).
  const flacChannelsMinus1 = (flacMonoBytes[20] >> 1) & 0x7;
  assert.equal(flacChannelsMinus1, 0, 'mono FLAC STREAMINFO reports 1 channel');

  // Similar and Vary: the chosen sample stays, also after a cancel, and only the other rows are filled again.
  const similar = page.locator('.sample-row [data-cta="similar"]');
  const vary = page.locator('.sample-row [data-cta="vary"]');
  const subs = () => page.locator('.sample-row .sample-sub').allTextContents();
  const before = await subs();
  const topsSimilar = await rowTops();
  await similar.nth(1).click();
  await page.waitForFunction(() => /Generating 3 samples · step \d of 3$/.test(document.getElementById('work-stage').textContent));
  assert.equal(await page.locator('.variations button:enabled').count(), 0, 'one batch at a time');
  assert.equal(await page.locator('.sample-row.is-pending').count(), 3);
  await page.click('#cancel');
  assert.deepEqual(await subs(), ['', before[1], '', '']);
  assert.equal(await page.locator('.variations button:enabled').count(), 2, 'only a finished sample can be varied');
  await vary.nth(1).click();
  await page.waitForFunction(() => /step \d of 4$/.test(document.getElementById('work-stage').textContent));
  await page.waitForSelector('#save-all .file-download:enabled');
  const after = await subs();
  assert.equal(after[1], before[1]);
  assert.equal(new Set([...before, ...after]).size, 7, 'three new samples beside the chosen one');
  assert.deepEqual(await rowTops(), topsSimilar, 'the samples do not move');

  // Previous take cycles through all 3 kept completed batches (mono before, stereo initial, mono after) without trapping the oldest.
  await page.click('#undo-take');
  assert.deepEqual(await subs(), before, 'Previous take restores prior mono batch');
  await page.click('#undo-take');
  const oldestSubs = await subs();
  assert.ok(oldestSubs.every((s) => s.startsWith('stereo ')), `Second Undo reaches oldest stereo take (got ${oldestSubs.join(', ')})`);
  await page.click('#undo-take');
  assert.deepEqual(await subs(), after, 'Third Undo cycles to the latest batch');
  await page.click('#undo-take');
  assert.deepEqual(await subs(), before, 'Fourth Undo returns to prior mono batch');
  await page.locator('h1').click();
  const loopWas = await page.getAttribute('#loop', 'aria-pressed');
  await page.keyboard.press('l');
  assert.notEqual(await page.getAttribute('#loop', 'aria-pressed'), loopWas, 'L toggles loop');
  await page.keyboard.press('l');
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.querySelectorAll('.sample-row')[1].classList.contains('is-playing'));
  assert.match(await page.locator('.sample-paper').nth(1).getAttribute('aria-valuetext'), / of \d+\.\d+ seconds$/);
  // Seeking row 0 while row 1 plays stops row 1 cleanly instead of leaving playheads desynced.
  await page.locator('.sample-paper').nth(0).focus();
  await page.keyboard.press('End');
  await page.waitForFunction(() => !document.querySelectorAll('.sample-row')[1].classList.contains('is-playing'));
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.querySelectorAll('.sample-row')[1].classList.contains('is-playing'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelectorAll('.sample-row')[1].classList.contains('is-playing'));
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelectorAll('.sample-row')[1].classList.contains('is-playing'));
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.querySelectorAll('.sample-row')[1].classList.contains('is-playing'));

  const counted = await toolEvents(page, 'samplay');
  const clicks = counted.filter(([name]) => name === 'ui_action').map(([, p]) => p.cta_id);
  for (const id of ['preset', 'random_prompt', 'bpm', 'generate', 'cancel', 'play', 'loop', 'seek', 'similar', 'vary', 'download_wav_24', 'download_flac_16']) {
    assert.ok(clicks.includes('samplay_' + id), id + ' is counted');
  }
  const lifecycle = counted.filter(([name]) => name !== 'ui_action');
  assert.deepEqual(lifecycle.map(([name]) => name), [
    'samplay_model', 'samplay_generate_start', 'samplay_generate', 'samplay_generate_start', 'samplay_generate',
    'samplay_download', 'samplay_download', 'samplay_generate_start', 'samplay_generate', 'samplay_download', 'samplay_download',
    'samplay_generate_start', 'samplay_generate', 'samplay_generate_start', 'samplay_generate',
  ]);
  assert.deepEqual(lifecycle.filter(([name]) => name === 'samplay_generate').map(([, p]) => p.result), ['cancelled', 'complete', 'complete', 'cancelled', 'complete']);
  assert.doesNotMatch(JSON.stringify(counted), /guitar|overdrive|reverb|\.wav|\.flac/i);

  await checkBatch(page, 'samplay', 16);
  await checkBatch(page, 'samplay', 32);

  // One-click ZIP export packs all 4 samples, shows Packing progress, and restores label cleanly.
  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-zip'),
  ]);
  assert.match(zipDownload.suggestedFilename(), /-samples\.zip$/);
  const zipBytes = await readFile(await zipDownload.path());
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50, 'ZIP local file header magic');
  await page.waitForSelector('#save-zip:enabled');
  assert.equal(await page.textContent('#save-zip-label'), 'Download all as ZIP');
  const zipEvents = (await toolEvents(page, 'samplay')).filter(([name, p]) => name === 'samplay_download' && p.file_extension === 'zip');
  assert.equal(zipEvents.length, 1, 'ZIP download is tracked in analytics');

  // Pinning a favorite keeps it across fresh re-rolls and refills only unpinned slots.
  const subsBeforePin = await subs();
  await page.locator('.sample-row .pin-btn').first().click();
  assert.equal(await page.getAttribute('.sample-row .pin-btn >> nth=0', 'aria-pressed'), 'true');
  await checkContrast(page, ['.pin-btn']);
  await checkPressedButtons(page);
  assert.equal(await page.innerText('#generate'), 'Generate 3 samples');
  await page.click('#generate');
  await page.waitForSelector('#save-all .file-download:enabled');
  // Pointer-started generation does not steal focus to #generate (prevents scroll jumps and accidental Space re-roll).
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'generate', 'mouse generate does not steal focus to #generate');
  const subsAfterPin = await subs();
  assert.equal(subsAfterPin[0], subsBeforePin[0], 'pinned sample stays intact across re-roll');
  assert.notEqual(subsAfterPin[1], subsBeforePin[1], 'unpinned sample gets a fresh variation');
  // Keyboard-started generation restores focus to non-button #results-heading without jumping scroll.
  await page.locator('#generate').focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const scrollDuringGen = await page.evaluate(() => window.scrollY);
  await page.waitForSelector('#save-all .file-download:enabled');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'results-heading', 'keyboard generate restores focus to #results-heading');
  const scrollAfterGen = await page.evaluate(() => window.scrollY);
  assert.ok(Math.abs(scrollAfterGen - scrollDuringGen) < 5, `keyboard generate does not jump scroll (${scrollDuringGen} -> ${scrollAfterGen})`);
  await page.locator('.sample-row .pin-btn').first().click();
  assert.equal(await page.innerText('#generate'), 'Generate 4 samples');

  // 3-pinned Similar/Vary exits cleanly with a note without clobbering the undo take.
  const subsBefore3Pin = await subs();
  for (let p = 0; p < 3; p++) await page.locator('.sample-row .pin-btn').nth(p).click();
  await page.locator('.sample-row [data-cta="similar"]').nth(3).click();
  assert.match(await page.textContent('#gen-note'), /Unpin a sample to generate variations\./, '3-pinned Similar shows inline note');
  assert.deepEqual(await subs(), subsBefore3Pin, '3-pinned Similar leaves all samples intact');
  assert.ok(await page.locator('#undo-take').isVisible(), '3-pinned Similar preserves undo take');
  for (let p = 0; p < 3; p++) await page.locator('.sample-row .pin-btn').nth(p).click();

  // Pitched FLAC size estimate stays numeric (not '—').
  await page.locator('#pitch').fill('5');
  await page.locator('#pitch').dispatchEvent('input');
  const pitchedFlacSize = await page.locator('.sample-row .formats [data-format="flac_16"] .format-size').first().textContent();
  assert.match(pitchedFlacSize || '', /\d+(?:\.\d+)?\s*(?:B|KB|MB)$/, `pitched FLAC estimate is numeric (got "${pitchedFlacSize}")`);
  await page.click('#pitch-reset');

  // Keyboard shortcut legend dialog opens via button, closes on Escape, and restores focus.
  await page.click('#shortcuts-btn');
  assert.ok(await page.locator('#shortcuts-dialog').evaluate((d) => d.open), 'shortcuts dialog opens');
  await page.keyboard.press('Escape');
  assert.ok(!(await page.locator('#shortcuts-dialog').evaluate((d) => d.open)), 'Escape closes shortcuts dialog');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'shortcuts-btn', 'focus returns to trigger');

  // Seed quick-clear button appears when locked, clears cleanly, and restores focus to #seed.
  assert.ok(await page.locator('#seed-clear').isHidden(), 'Clear seed hidden when blank');
  await page.locator('.sample-row .seed-btn').first().click();
  assert.ok(await page.locator('#seed-clear').isVisible(), 'Clear seed appears after locking seed');
  assert.ok((await page.inputValue('#seed')).length > 0, 'seed input filled');
  await page.click('#seed-clear');
  assert.equal(await page.inputValue('#seed'), '', 'Clear seed empties seed input');
  assert.ok(await page.locator('#seed-clear').isHidden(), 'Clear seed hides again');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'seed', 'focus returns to #seed');

  // Pitch/Width sliders expose descriptive aria-valuetext and waveform slider supports Home/End/Shift+Arrow.
  assert.equal(await page.getAttribute('#pitch', 'aria-valuetext'), '0 semitones (original)');
  assert.equal(await page.getAttribute('#width', 'aria-valuetext'), '100% (original stereo)');
  const firstPaper = page.locator('.sample-paper').first();
  await firstPaper.focus();
  await page.keyboard.press('End');
  assert.ok(Number(await firstPaper.getAttribute('aria-valuenow')) >= 1.9, 'End seeks to end of waveform');
  // Paused trim-start clamps position and keeps playhead inside [0%, 100%].
  await page.click('#trim-start');
  const trimmedNow = Number(await firstPaper.getAttribute('aria-valuenow'));
  const trimmedMax = Number(await firstPaper.getAttribute('aria-valuemax'));
  assert.ok(trimmedNow <= trimmedMax + 0.05, `paused trim-start clamps position (${trimmedNow} <= ${trimmedMax})`);
  const headLeft = await page.locator('.sample-row .sample-head').first().evaluate((el) => parseFloat(el.style.left) || 0);
  assert.ok(headLeft <= 100.1, `paused trim-start keeps playhead <= 100% (${headLeft}%)`);
  await page.click('#trim-start');
  await firstPaper.focus();
  await page.keyboard.press('Home');
  assert.equal(Number(await firstPaper.getAttribute('aria-valuenow')), 0, 'Home seeks to start of waveform');

  // ? key toggles shortcuts dialog and backdrop click closes cleanly.
  await page.locator('h1').click();
  await page.keyboard.press('?');
  assert.ok(await page.locator('#shortcuts-dialog').evaluate((d) => d.open), '? opens shortcuts dialog');
  await page.keyboard.press('?');
  assert.ok(!(await page.locator('#shortcuts-dialog').evaluate((d) => d.open)), '? closes shortcuts dialog');

  // Responsive phone check.
  await checkFileButtons(page);
  await page.screenshot({ path: resolve(outputDir, 'phone.png'), fullPage: true });
  assert.deepEqual(problems, []);

  // 375x812 mobile portrait: zero horizontal overflow, >=44px touch targets, and keyboard-only dialog toggle.
  await page.setViewportSize({ width: 375, height: 812 });
  const checkNoOverflow = async (label) => {
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(metrics.scrollWidth <= metrics.innerWidth, `${label}: no horizontal overflow (${metrics.scrollWidth} <= ${metrics.innerWidth})`);
  };
  await checkNoOverflow('375px populated rows');
  for (const sel of ['#generate', '#shortcuts-btn', '#loop', '#trim-start', '#pitch-reset', '#width-reset', '.sample-row .strip-play', '.sample-row .pin-btn', '.sample-row .variations button']) {
    const box = await page.locator(sel).first().boundingBox();
    assert.ok(box && box.height >= 43.5, `${sel} touch height >= 44px (got ${box?.height})`);
  }
  const shortcutsBox = await page.locator('#shortcuts-btn').boundingBox();
  assert.ok(shortcutsBox && shortcutsBox.width >= 43.5, `#shortcuts-btn touch width >= 44px (got ${shortcutsBox?.width})`);
  // Keyboard-only Enter toggle on #shortcuts-btn + Escape focus restore.
  await page.locator('#shortcuts-btn').focus();
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('#shortcuts-dialog').evaluate((d) => d.open), 'Enter opens shortcuts dialog on mobile');
  await checkNoOverflow('375px shortcuts dialog open');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'shortcuts-btn', 'Escape restores focus to #shortcuts-btn');
  // Long unbreakable error text wraps cleanly without overflowing 375px viewport, and #error-dismiss is >=44px.
  await page.evaluate(() => {
    const err = document.getElementById('error');
    const txt = document.getElementById('error-text');
    txt.textContent = 'WebGPU_device_lost_' + '0123456789abcdef'.repeat(8);
    err.hidden = false;
  });
  await checkNoOverflow('375px long error banner');
  const dismissBox = await page.locator('#error-dismiss').boundingBox();
  assert.ok(dismissBox && dismissBox.height >= 43.5, `#error-dismiss touch height >= 44px (got ${dismissBox?.height})`);
  await page.click('#error-dismiss');
  assert.ok(await page.locator('#error').isHidden(), '#error-dismiss clears error on mobile');

  // Missing WebGPU notice & #error-dismiss button.
  const without = await open(false);
  await without.page.waitForSelector('#error:not([hidden])');
  assert.match(await without.page.textContent('#error'), /WebGPU/, 'a browser without WebGPU is told so');
  await without.page.click('#error-dismiss');
  assert.ok(await without.page.locator('#error').isHidden(), '#error-dismiss hides error banner');

  // Mid-generation worker error clears stuck .is-pending rows and shows dismissible error.
  const errCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const errWorker = worker
    .replace('if (!navigator.gpu?.requestAdapter || !(await navigator.gpu.requestAdapter()))', 'if (false)')
    .replace("return { v: new ort.Tensor('float32', new Float32Array(x.data.length), x.dims) };", "throw new Error('simulated graphics memory error');");
  await errCtx.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  await errCtx.route((url) => url.origin !== origin, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await errCtx.route('**/product/samplay/engine/worker.js', (route) => route.fulfill({ body: errWorker, contentType: 'text/javascript' }));
  const errPage = await errCtx.newPage();
  const errProblems = [];
  errPage.on('pageerror', (error) => errProblems.push(error.message));
  await errPage.goto(`${origin}/product/samplay/`);
  await errPage.waitForSelector('#model[data-state="ready"]');
  await errPage.click('#generate');
  await errPage.waitForSelector('#error:not([hidden])');
  assert.equal(await errPage.locator('.sample-row.is-pending').count(), 0, 'mid-generation error clears .is-pending rows');
  assert.match(await errPage.textContent('#error'), /out of memory|stopped/i, 'shows readable graphics error');
  await errPage.click('#error-dismiss');
  assert.ok(await errPage.locator('#error').isHidden(), '#error-dismiss hides generation error');
  assert.deepEqual(errProblems, [], 'no uncaught pageerror on mid-generation worker failure');
  await errCtx.close();

  // iOS kills a page that needs too much memory. The next visit says so, waits to be asked, and generates one by one.
  const facebook = {
    ...devices['iPhone 15'],
    userAgent: `${devices['iPhone 15'].userAgent} [FBAN/FBIOS;FBAV/540.0.0;FBDV/iPhone16,2]`,
  };
  delete facebook.defaultBrowserType;
  const phone = await open(true, facebook);
  assert.match(await phone.page.textContent('#in-app'), /Safari/);
  assert.equal(await phone.page.textContent('#gen-note'), 'Load the model to generate samples.');
  await phone.page.screenshot({ path: resolve(outputDir, 'in-app.png') });
  await phone.page.click('#model-load');
  await phone.page.click('#generate');
  await phone.page.waitForFunction(() => /Generating 4 samples/.test(document.getElementById('work-stage').textContent));
  const cdp = await phone.page.context().newCDPSession(phone.page);
  cdp.send('Page.crash').catch(() => {});
  await phone.page.waitForEvent('crash');
  const again = await phone.page.context().newPage();
  await phone.page.close();
  await again.goto(`${origin}/product/samplay/`);
  await again.waitForSelector('#error:not([hidden])');
  assert.match(await again.textContent('#error'), /stopped while generating.*lighter.*open this page in Safari/);
  assert.ok(await again.locator('#in-app').isHidden(), 'one notice at a time');
  assert.ok(await again.locator('#model-load').isVisible(), 'the model does not load by itself after a crash');
  await again.screenshot({ path: resolve(outputDir, 'after-crash.png') });
  const [, report] = (await toolEvents(again, 'samplay')).find(([name]) => name === 'samplay_generate');
  assert.deepEqual([report.result, report.error_code, report.action], ['error', 'crash', 'diffuse']);
  await again.click('#model-load');
  await again.click('#generate');
  await again.waitForFunction(() => /^Sample 1 of 4/.test(document.getElementById('work-stage').textContent));
  await again.waitForSelector('#save-all .file-download:enabled');
  assert.ok(await again.locator('#error').isHidden());
  await again.reload();
  await again.waitForFunction(() => document.getElementById('model-note').textContent);
  assert.ok(await again.locator('#error').isHidden(), 'a crash is reported once');

  // Leaving while the model loads is not a crash.
  const left = await open(true);
  await left.page.waitForFunction(() => document.getElementById('model').dataset.state === 'downloading');
  await left.page.reload();
  await left.page.waitForFunction(() => document.getElementById('model').dataset.state === 'downloading');
  assert.ok(await left.page.locator('#error').isHidden());

  // An export crash keeps its recovery banner visible while auto-loading the model (does not lock light mode).
  const expCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const expWorker = worker.replace('if (!navigator.gpu?.requestAdapter || !(await navigator.gpu.requestAdapter()))', 'if (false)');
  await expCtx.addInitScript(() => {
    window.protocodusAnalyticsConfig = { debug: true };
    if (!sessionStorage.getItem('seeded-export-crash')) {
      sessionStorage.setItem('seeded-export-crash', '1');
      localStorage.setItem('samplay-working', 'export:wav');
    }
  });
  await expCtx.route((url) => url.origin !== origin, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await expCtx.route('**/product/samplay/engine/worker.js', (route) => route.fulfill({ body: expWorker, contentType: 'text/javascript' }));
  const expPage = await expCtx.newPage();
  const expProblems = [];
  expPage.on('pageerror', (error) => expProblems.push(error.message));
  await expPage.goto(`${origin}/product/samplay/`);
  await expPage.waitForSelector('#model[data-state="ready"]');
  assert.ok(await expPage.locator('#error').isVisible(), 'export crash banner stays visible after auto-load');
  assert.match(await expPage.textContent('#error'), /stopped while exporting/i, 'shows dedicated export crash copy');
  assert.equal(await expPage.evaluate(() => localStorage.getItem('samplay-light')), null, 'export crash does not persist light mode');
  const [, expReport] = (await toolEvents(expPage, 'samplay')).find(([name]) => name === 'samplay_export_error') || [];
  assert.deepEqual(expReport, { file_extension: 'wav' }, 'export crash logs schema-valid samplay_export_error');
  assert.deepEqual(expProblems, [], 'no uncaught pageerror on export crash recovery');
  await expCtx.close();

  console.log('Samplay browser checks passed.');
} finally {
  await browser.close();
  server.close();
}
