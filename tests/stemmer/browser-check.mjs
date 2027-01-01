// End-to-end browser check of /product/stemmer/. Test machines have no graphics card that could run
// the networks, so the worker keeps everything but them: every stem comes back as a quarter of the song.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { checkBatch, checkDownloadAlignment, checkFileButtons, checkPressedButtons, toolEvents } from '../helpers/audio-tools.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputDir = resolve(root, 'test-results/stemmer');
await mkdir(outputDir, { recursive: true });
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.mp3': 'audio/mpeg',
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
  assert.match(source, pattern, 'the worker still has the part this check stands in for');
  return source.replace(pattern, value);
};
let worker = await readFile(resolve(root, 'product/stemmer/engine/worker.js'), 'utf8');
worker = replace(worker, /async function start\(\) \{[\s\S]*?\n\}\n/, `async function start() {
  for (let step = 0; step <= 10; step++) {
    postMessage({ type: 'download', loaded: step * DOWNLOAD / 10, total: DOWNLOAD });
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  postMessage({ type: 'preparing' });
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  return {};
}\n`);
worker = replace(worker, /async function runModel\([\s\S]*?\n\}\n/, `async function runModel(_, _mel, specData) {
  return new Float32Array(4 * specData.length).fill(0.25, 0, 2 * specData.length);
}\n`);

/** Ten seconds of stereo as a 16-bit WAV. */
function song() {
  const frames = 10 * 44100;
  const bytes = Buffer.alloc(44 + frames * 4);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(44100, 24); bytes.writeUInt32LE(44100 * 4, 28); bytes.writeUInt16LE(4, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    bytes.writeInt16LE(Math.round(20000 * Math.sin(i * 0.05)), 44 + i * 4);
    bytes.writeInt16LE(Math.round(10000 * Math.sin(i * 0.03)), 46 + i * 4);
  }
  return bytes;
}

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required'],
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
async function open(gpu, device = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...device });
  await context.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  await context.route((url) => url.origin !== origin, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await context.route('**/product/stemmer/engine/worker.js', (route) => route.fulfill({ body: worker, contentType: 'text/javascript' }));
  await context.addInitScript((value) => Object.defineProperty(navigator, 'gpu', { value }), gpu);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.addInitScript(() => {
    window.addEventListener('unhandledrejection', (event) => {
      console.error('unhandledrejection:', event.reason?.message || event.reason);
    });
  });
  await page.goto(`${origin}/product/stemmer/`);
  return { page, problems };
}

/** Crashes the page and opens Stemmer again in the same browser. */
async function crash(page) {
  const cdp = await page.context().newCDPSession(page);
  cdp.send('Page.crash').catch(() => {});
  await page.waitForEvent('crash');
  const again = await page.context().newPage();
  await page.close();
  await again.goto(`${origin}/product/stemmer/`);
  return again;
}

try {
  const { page, problems } = await open({});
  assert.match(await page.getAttribute('meta[name="viewport"]', 'content') || '', /viewport-fit=cover/, 'viewport includes viewport-fit=cover');
  const split = page.locator('#split');
  // Wave 8–9: local video accept attribute + collapsible YouTube yt-dlp helper (safe, keyboard, ARIA, 375px mobile).
  const acceptAttr = await page.getAttribute('#file', 'accept');
  assert.match(acceptAttr || '', /video\/\*/);
  assert.match(acceptAttr || '', /\.mp4.*\.webm/);
  assert.match(await page.textContent('#song-note'), /MP4 or WebM/);
  assert.equal(await page.evaluate(() => document.getElementById('youtube-helper').open), false, 'YouTube helper collapsed by default');
  assert.equal(await page.getAttribute('#youtube-url', 'aria-describedby'), 'youtube-status', '#youtube-url links to status');
  assert.ok(parseFloat(await page.locator('#youtube-url').evaluate((el) => getComputedStyle(el).fontSize)) >= 16, '#youtube-url font-size >= 16px to prevent iOS zoom');
  assert.equal(await page.getAttribute('#youtube-status', 'role'), 'status', '#youtube-status is role=status');
  assert.equal(await page.getAttribute('#youtube-status', 'aria-live'), 'polite', '#youtube-status is aria-live=polite');
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'zero horizontal overflow at 375px with YouTube helper collapsed');
  const ytSummary = page.locator('#youtube-helper > summary');
  assert.ok((await ytSummary.boundingBox()).height >= 44, '#youtube-helper summary is >=44px tall');
  await ytSummary.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#youtube-helper[open]');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.getElementById('youtube-helper').open);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#youtube-helper[open]');
  assert.match(await page.textContent('.youtube-warning'), /responsibility/i, 'YouTube helper shows user responsibility warning');
  assert.ok(await page.locator('#youtube-copy').isDisabled(), 'Copy command disabled before valid URL');
  await page.fill('#youtube-url', 'https://evil.com/watch?v=dQw4w9WgXcQ;rm -rf /');
  assert.ok(await page.locator('#youtube-copy').isDisabled(), 'Copy command stays disabled on unsafe/non-YouTube URL');
  assert.ok(await page.locator('#youtube-cmd').isHidden(), 'command hidden for invalid URL');
  assert.match(await page.textContent('#youtube-status'), /valid YouTube link/i);
  await page.fill('#youtube-url', 'https://youtu.be/dQw4w9WgXcQ?si=test123');
  assert.equal(await page.textContent('#youtube-cmd'), 'yt-dlp -x --audio-format wav -- "https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
  assert.ok(await page.locator('#youtube-copy').isEnabled(), 'Copy command enables on valid YouTube URL');
  assert.ok((await page.locator('#youtube-copy').boundingBox()).height >= 44, '#youtube-copy is >=44px tall');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'zero horizontal overflow at 375px with YouTube helper expanded and command populated');
  await page.click('#youtube-copy');
  await page.waitForFunction(() => document.getElementById('youtube-status').textContent.length > 0);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('#youtube-helper').evaluate((el) => getComputedStyle(el).display), 'none', 'YouTube helper hidden in print');
  await page.emulateMedia({ media: 'screen' });
  await page.click('#youtube-helper > summary');
  await page.setViewportSize({ width: 1280, height: 900 });
  // All three public domain sample buttons are visible and load real MP3 audio.
  const sampleButtons = page.locator('#samples .sample-chip');
  assert.equal(await sampleButtons.count(), 3, 'three sample song buttons are shown');
  for (const key of ['acoustic', 'edm', 'pop']) {
    const res = await page.request.get(`${origin}/product/stemmer/sample/${key}.mp3`);
    assert.equal(res.status(), 200, `${key}.mp3 is served`);
    const buf = await res.body();
    assert.ok(buf.length > 50000, `${key}.mp3 is non-trivial audio`);
    assert.ok(buf.subarray(0, 3).toString('latin1') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0), `${key}.mp3 has valid MP3 header`);
  }
  await page.click('.sample-chip[data-sample="acoustic"]');
  await page.waitForFunction(() => /Acoustic sample\.mp3/.test(document.getElementById('song-name').textContent));
  assert.equal(await page.getAttribute('.sample-chip[data-sample="acoustic"]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('.row').count(), 1, 'sample song renders its waveform');

  // A song can be chosen while the model loads, and the page says what Split waits for.
  await page.setInputFiles('#file', { name: 'My song.wav', mimeType: 'audio/wav', buffer: song() });
  await page.waitForFunction(() => /Waiting for the model/.test(document.getElementById('split-note').textContent));
  assert.equal(await page.textContent('#model-title'), 'Loading the model');
  assert.ok((await page.locator('#model-bar').boundingBox()).height >= 14);
  assert.match(await page.textContent('#model-note'), /\d+ of \d+ MB/);
  assert.ok(await split.isDisabled(), 'Split waits for the model');
  await page.waitForFunction(() => !document.getElementById('split').disabled);
  assert.equal(await page.textContent('#model-title'), 'Model ready');
  assert.equal(await page.textContent('#split-note'), '0:10 · 4 stems');
  const percent = await page.locator('#duration-scale').evaluate(el => parseFloat(el.style.getPropertyValue('--extent')));
  assert.ok(Math.abs(percent - 100 * 10 / 900) < 0.01, 'scale shows the song length against the 15 minute limit');

  await split.click();
  await page.waitForFunction(() => /part 2 of/.test(document.getElementById('work-stage').textContent));
  await page.click('#cancel');
  assert.ok(await split.isEnabled(), 'a cancelled song can be split again');
  assert.equal(await page.locator('.row').count(), 1, 'cancelling brings the song back');

  await split.click();
  await page.waitForSelector('#save-all:not([hidden])');
  assert.equal(await page.locator('.row').count(), 4);
  await page.locator('.row-paper').first().click({ position: { x: 200, y: 20 } });
  await page.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Pause');
  assert.doesNotMatch(await page.textContent('#time'), /^0:00/, 'a click in a waveform plays from there');
  await page.locator('.row >> text=Solo').first().click();
  const quiet = () => page.evaluate(() => [...document.querySelectorAll('.row')].map((row) => row.classList.contains('is-quiet')));
  assert.deepEqual(await quiet(), [false, true, true, true], 'solo silences the others');
  await page.locator('.row >> text=Solo').first().click();
  await page.locator('.row >> text=Mute').nth(1).click();
  assert.deepEqual(await quiet(), [false, true, false, false]);
  await checkPressedButtons(page);
  await checkDownloadAlignment(page, '.row', '.row-paper', '.row-switches');
  assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.mixer .transport')).top) >= document.querySelector('.site-header').getBoundingClientRect().height), 'desktop sticky transport clears sticky header');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: resolve(outputDir, 'desktop.png'), fullPage: true });

  assert.equal(await page.locator('#format').count(), 0);
  assert.equal(await page.locator('#save-all .file-download').count(), 6);
  assert.equal(await page.locator('#save-mix .file-download').count(), 6);
  assert.equal(await page.locator('.row .file-download').count(), 24);
  const magic = { wav_16: ['wav', 'RIFF'], wav_24: ['wav', 'RIFF'], wav_32: ['wav', 'RIFF'], flac_16: ['flac', 'fLaC'], mp3_320: ['mp3', 'ID3'], mp3_160: ['mp3', 'ID3'] };
  for (const [format, [extension, start]] of Object.entries(magic)) {
    const save = page.locator(`.row [data-format="${format}"]`).first();
    assert.equal(await save.locator('strong').innerText(), extension.toUpperCase());
    if (format === 'wav_24') assert.match(await page.innerText('#save-all [data-format="wav_24"]'), /10.6\sMB/);
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    assert.ok(download.suggestedFilename().startsWith('My song') && download.suggestedFilename().endsWith(`.${extension}`));
    const bytes = await readFile(await download.path());
    const measured = bytes.length >= 1e6 ? (bytes.length / 1e6).toFixed(1) : String(Math.round(bytes.length / 1000));
    assert.ok((await save.locator('.format-size').innerText()).startsWith(measured), 'export shows the measured size');
    assert.equal(bytes.toString('latin1', 0, start.length), start, `${format} has its header`);
    if (extension === 'wav') assert.equal(bytes.readUInt16LE(34), Number(format.split('_')[1]));
    if (extension === 'flac') {
      assert.equal(bytes[4] & 0x80, 0, 'STREAMINFO last-block bit cleared');
      assert.equal(bytes[42] & 0x7f, 4, 'VORBIS_COMMENT block inserted after STREAMINFO');
      const vcLen = (bytes[43] << 16) | (bytes[44] << 8) | bytes[45];
      const vcText = bytes.subarray(46, 46 + vcLen).toString('utf8');
      assert.ok(vcText.includes('TITLE=My song - Vocals') && vcText.includes('ENCODER=Protocodus Stemmer'), 'FLAC carries TITLE and ENCODER comments');
    }
    if (extension === 'mp3') {
      assert.equal(bytes[3], 4, `${format} uses ID3v2.4`);
      const tagSize = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
      assert.equal(bytes.toString('latin1', 10 + tagSize, 12 + tagSize), '\xff\xfb', `${format} MP3 sync word follows ID3v2.4 tag`);
      const tagText = bytes.subarray(10, 10 + tagSize).toString('utf8');
      assert.ok(tagText.includes('TIT2') && tagText.includes('My song - Vocals') && tagText.includes('TSSE') && tagText.includes('Protocodus Stemmer'), `${format} ID3v2.4 tag carries title and software`);
    }
    if (format === 'wav_24') {
      // Exact 10 s stereo 24-bit data chunk, followed by RIFF LIST/INFO metadata chunk.
      const dataSize = bytes.readUInt32LE(40);
      assert.equal(dataSize, 10 * 44100 * 6, 'wav_24 data chunk matches 10 s stereo 24-bit');
      assert.equal(bytes.readUInt32LE(4), bytes.length - 8, 'RIFF size matches total bytes including LIST/INFO');
      const listStart = 44 + dataSize;
      assert.equal(bytes.toString('ascii', listStart, listStart + 4), 'LIST', 'LIST chunk follows data');
      assert.equal(bytes.toString('ascii', listStart + 8, listStart + 12), 'INFO', 'LIST chunk is INFO');
      const infoText = bytes.subarray(listStart + 12).toString('utf8');
      assert.ok(infoText.includes('My song - Vocals') && infoText.includes('Protocodus Stemmer'), 'INFO chunk carries song/stem title and software');
      let peak = 0;
      for (let at = 44 + 4 * 44100 * 6; at < 44 + 5 * 44100 * 6; at += 6) peak = Math.max(peak, Math.abs(bytes.readIntLE(at, 3)));
      assert.ok(Math.abs(peak / 2 ** 23 - 20000 / 32768 / 4) < 0.002, 'the stem has its level');
    }
    await page.waitForSelector('#save-all .file-download:enabled');
  }

  const counted = await toolEvents(page, 'stemmer');
  const names = counted.map(([name]) => name).filter((name) => name !== 'ui_action');
  assert.deepEqual(names, ['stemmer_start', 'stemmer_start', 'stemmer_model', 'stemmer_split_start', 'stemmer_split', 'stemmer_split_start',
    'stemmer_split', ...Object.keys(magic).map(() => 'stemmer_download')], 'the visit is counted step by step');
  const clicks = counted.filter(([name]) => name === 'ui_action').map(([, { cta_id: id }]) => id);
  for (const id of ['stemmer_sample_acoustic', 'stemmer_split', 'stemmer_cancel', 'stemmer_seek', 'stemmer_solo_vocals', 'stemmer_mute_drums', 'stemmer_download_vocals_wav_24']) assert.ok(clicks.includes(id), `${id} is counted`);
  assert.doesNotMatch(JSON.stringify(counted), /My song/, 'the song name is not counted');

  await checkBatch(page, 'stemmer', 16);
  // Confirm batch export reused a single worker across all 4 stems (only 1 worker constructed per batch).
  await page.evaluate(() => {
    window.__exportWorkers = 0;
    const Orig = window.Worker;
    window.Worker = class extends Orig {
      constructor(url, opts) {
        if (String(url).includes('export.js')) window.__exportWorkers++;
        super(url, opts);
      }
    };
  });
  const mp3Batch = [];
  await Promise.all([
    page.waitForEvent('download', (file) => mp3Batch.push(file) === 4),
    page.click('#save-all [data-format="mp3_160"]'),
  ]);
  await page.waitForSelector('#save-all [data-format="mp3_160"]:enabled');
  assert.equal(mp3Batch.length, 4);
  assert.equal(await page.evaluate(() => window.__exportWorkers), 1, 'batch export reuses one export Worker');
  // 1-click zero-copy ZIP stems pack (keeps #save-all .file-download = 6 intact, tracks 'zip').
  assert.ok(await page.locator('#zip-format, #save-zip').evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height >= 44)), 'ZIP controls are >=44px tall');
  await page.selectOption('#zip-format', 'wav_16');
  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-zip'),
  ]);
  assert.equal(zipDownload.suggestedFilename(), 'My song - stems.zip');
  const zipBytes = await readFile(await zipDownload.path());
  assert.equal(zipBytes.readUInt32LE(0), 0x04034b50, 'ZIP starts with local file header');
  const zipText = zipBytes.toString('utf8');
  for (const stem of ['Vocals', 'Drums', 'Bass', 'Other']) {
    assert.ok(zipText.includes(`My song - ${stem}.wav`), `ZIP contains ${stem}.wav`);
  }
  await page.waitForSelector('#save-zip:enabled');
  const zipEvents = (await toolEvents(page, 'stemmer')).filter(([n, p]) => n === 'stemmer_download' && p.file_extension === 'zip');
  assert.equal(zipEvents.length, 1, 'ZIP download is tracked once with file_extension=zip');
  // Cancel mid-export terminates runner immediately, clears busy state, and shows no error banner.
  await page.evaluate(() => {
    window.__origWorkerForCancel = window.Worker;
    window.__cancelledExportTerminated = 0;
    window.Worker = class {
      postMessage() {}
      terminate() { window.__cancelledExportTerminated++; }
    };
  });
  await page.click('#save-zip');
  await page.waitForSelector('#cancel-export:not([hidden])');
  assert.ok((await page.locator('#cancel-export').boundingBox()).height >= 44, 'Cancel export button is >=44px tall');
  await page.click('#cancel-export');
  await page.waitForFunction(() => /Export cancelled/.test(document.getElementById('mixer-note').textContent));
  assert.ok(await page.locator('#cancel-export').isHidden(), 'Cancel export hides after cancellation');
  assert.ok(await page.locator('#error').isHidden(), 'Cancelling export does not show an error');
  assert.ok(await page.locator('#save-zip').isEnabled(), 'Download controls re-enable after cancelling export');
  assert.ok(await page.evaluate(() => window.__cancelledExportTerminated >= 1), 'export Worker is terminated on cancel');
  await page.evaluate(() => { window.Worker = window.__origWorkerForCancel; });
  await checkFileButtons(page);
  await page.screenshot({ path: resolve(outputDir, 'phone.png'), fullPage: true });
  // Custom mixdown: Mute Vocals -> Instrumental export; mute all -> disabled.
  await page.locator('.row >> text=Mute').nth(1).click(); // unmute Drums
  await page.locator('.row >> text=Mute').nth(0).click(); // mute Vocals
  await page.waitForFunction(() => /Instrumental/.test(document.getElementById('mix-summary').textContent));
  const [mixDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-mix [data-format="wav_24"]'),
  ]);
  assert.equal(mixDownload.suggestedFilename(), 'My song - Instrumental.wav');
  const mixBytes = await readFile(await mixDownload.path());
  assert.equal(mixBytes.toString('latin1', 0, 4), 'RIFF');
  assert.equal(mixBytes.readUInt16LE(34), 24);
  await page.waitForSelector('#save-mix .file-download:enabled');
  for (let i = 1; i < 4; i++) await page.locator('.row >> text=Mute').nth(i).click();
  await page.waitForFunction(() => /All stems are muted/.test(document.getElementById('mix-summary').textContent));
  assert.equal(await page.locator('#save-mix .file-download:disabled').count(), 6, 'mixdown disables when all stems muted');
  assert.equal(await page.getAttribute('#mix-summary', 'role'), null, '#mix-summary does not flood screen readers on slider drags');
  // Wave 12: Space on <summary> toggles #youtube-helper even when mixer is visible; non-file drag does not highlight dropzone.
  await page.locator('#youtube-helper > summary').focus();
  const wasOpen = await page.evaluate(() => document.getElementById('youtube-helper').open);
  await page.keyboard.press('Space');
  await page.waitForFunction((prev) => document.getElementById('youtube-helper').open === !prev, wasOpen);
  await page.keyboard.press('Space');
  await page.waitForFunction((prev) => document.getElementById('youtube-helper').open === prev, wasOpen);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'https://youtu.be/dQw4w9WgXcQ');
    document.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  assert.equal(await page.evaluate(() => document.getElementById('dropzone').classList.contains('is-over')), false, 'text drag does not trigger file dropzone highlight');
  // Per-stem gain & pan sliders (>=44px touch targets) and one-click Reset mix.
  assert.equal(await page.locator('.row-level input[type="range"]').count(), 4);
  assert.equal(await page.locator('.row-pan input[type="range"]').count(), 4);
  assert.ok(await page.locator('.row-level input[type="range"], .row-pan input[type="range"]').evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height >= 44)), 'gain and pan sliders are >=44px tall');
  await page.click('#reset-mix');
  await page.waitForFunction(() => document.getElementById('reset-mix').disabled && /All 4 stems/.test(document.getElementById('mix-summary').textContent));
  // 1-click mix preset pills (>=44px, live aria-pressed sync with Mute/Solo).
  assert.ok(await page.locator('#mix-presets button').evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height >= 44)), 'mix presets are >=44px tall');
  await page.click('#mix-presets [data-mix-preset="instrumental"]');
  await page.waitForFunction(() => /Instrumental/.test(document.getElementById('mix-summary').textContent)
    && document.querySelector('[data-mix-preset="instrumental"]').getAttribute('aria-pressed') === 'true');
  await checkPressedButtons(page);
  await page.click('#mix-presets [data-mix-preset="acapella"]');
  await page.waitForFunction(() => /Acapella/.test(document.getElementById('mix-summary').textContent)
    && document.querySelector('[data-mix-preset="acapella"]').getAttribute('aria-pressed') === 'true');
  await page.click('#mix-presets [data-mix-preset="full"]');
  await page.waitForFunction(() => /All 4 stems/.test(document.getElementById('mix-summary').textContent)
    && document.querySelector('[data-mix-preset="full"]').getAttribute('aria-pressed') === 'true');
  await page.locator('.row-level input[type="range"]').first().fill('50');
  await page.waitForFunction(() => /Vocals 50%/.test(document.getElementById('mix-summary').textContent));
  await page.locator('.row-level input[type="range"]').first().dblclick();
  await page.waitForFunction(() => document.querySelector('.row-level input[type="range"]').value === '100');
  await page.locator('.row-level input[type="range"]').first().fill('50');
  await page.waitForFunction(() => /Vocals 50%/.test(document.getElementById('mix-summary').textContent));
  await page.locator('.row-pan input[type="range"]').first().fill('-50');
  await page.waitForFunction(() => /Vocals 50% L50/.test(document.getElementById('mix-summary').textContent));
  assert.equal(await page.locator('#reset-mix').isDisabled(), false, 'Reset mix enables after gain/pan change');
  await page.locator('.row-pan input[type="range"]').first().dblclick();
  await page.waitForFunction(() => document.querySelector('.row-pan input[type="range"]').value === '0');
  await page.locator('.row-pan input[type="range"]').first().fill('40');
  await page.waitForFunction(() => /Vocals 50% R40/.test(document.getElementById('mix-summary').textContent));
  await page.locator('.row-pan input[type="range"]').first().focus();
  await page.keyboard.press('0');
  await page.waitForFunction(() => document.querySelector('.row-pan input[type="range"]').value === '0');
  await page.locator('.row-pan input[type="range"]').first().fill('40');
  await page.waitForFunction(() => /Vocals 50% R40/.test(document.getElementById('mix-summary').textContent));
  await page.click('#reset-mix');
  await page.waitForFunction(() => document.getElementById('reset-mix').disabled);
  assert.equal(await page.locator('.row-level input[type="range"]').first().inputValue(), '100', 'Reset mix restores gain to 100%');
  assert.equal(await page.locator('.row-pan input[type="range"]').first().inputValue(), '0', 'Reset mix restores pan to center');
  // Sticky transport bar, pointer-drag waveform scrubbing, and global keyboard shortcuts.
  const stickyState = await page.locator('.mixer .transport').evaluate((el) => {
    const s = getComputedStyle(el);
    return { position: s.position, top: parseFloat(s.top) };
  });
  assert.equal(stickyState.position, 'sticky');
  assert.equal(stickyState.top, 0, 'mobile sticky transport sits at top: 0 when header is static');
  await page.locator('.row-paper').first().scrollIntoViewIfNeeded();
  const paperBox = await page.locator('.row-paper').first().boundingBox();
  await page.mouse.move(paperBox.x + paperBox.width * 0.1, paperBox.y + paperBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(paperBox.x + paperBox.width * 0.6, paperBox.y + paperBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => Number(document.querySelector('.row-paper').getAttribute('aria-valuenow')) >= 5);
  await page.evaluate(() => document.activeElement?.blur?.());
  if (await page.getAttribute('#play', 'aria-label') === 'Pause') {
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Play');
  }
  await page.keyboard.press('0');
  await page.waitForFunction(() => document.querySelector('.row-paper').getAttribute('aria-valuenow') === '0');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => Number(document.querySelector('.row-paper').getAttribute('aria-valuenow')) === 5);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.waitForFunction(() => Number(document.querySelector('.row-paper').getAttribute('aria-valuenow')) === 4);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Pause');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Play');
  // Loop toggle & A/B section practice markers (keyboard + button controls + waveform highlight band).
  assert.ok(await page.locator('#loop, #loop-in, #loop-out').evaluateAll((els) => els.every((el) => el.getBoundingClientRect().height >= 44)), 'loop controls are >=44px tall');
  await page.keyboard.press('l');
  await page.waitForFunction(() => document.getElementById('loop').getAttribute('aria-pressed') === 'true');
  await page.keyboard.press('0');
  await page.waitForFunction(() => document.querySelector('.row-paper').getAttribute('aria-valuenow') === '0');
  await page.keyboard.press('[');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => Number(document.querySelector('.row-paper').getAttribute('aria-valuenow')) === 5);
  await page.keyboard.press(']');
  await page.waitForFunction(() => !document.getElementById('loop-clear').hidden && !document.querySelector('.row-loop').hidden);
  const bandStyle = await page.locator('.row-loop').first().evaluate((el) => ({ left: el.style.left, width: el.style.width }));
  assert.equal(bandStyle.left, '0%');
  assert.ok(Math.abs(parseFloat(bandStyle.width) - 50) < 1, `loop band spans ~50% (got ${bandStyle.width})`);
  await checkPressedButtons(page);
  // A–B section export toggle appears when markers are set, slices exported WAV to exact section length, and hides when cleared.
  assert.ok(await page.locator('#ab-export-wrap').isVisible(), 'A–B export toggle shows when markers are set');
  assert.ok((await page.locator('#ab-export-wrap').boundingBox()).height >= 44, 'A–B export toggle is >=44px tall');
  await page.check('#ab-export');
  await page.waitForFunction(() => /A–B 0:00–0:05/.test(document.getElementById('mix-summary').textContent));
  assert.match(await page.innerText('#save-all [data-format="wav_24"]'), /5.3\sMB/, 'A–B toggle updates all-stems size preview to 5 s');
  assert.match(await page.innerText('#save-mix [data-format="wav_24"]'), /1.3\sMB/, 'A–B toggle updates mixdown size preview to 5 s');
  const [abMixDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-mix [data-format="wav_24"]'),
  ]);
  assert.equal(abMixDownload.suggestedFilename(), 'My song - Mix (0m00-0m05).wav');
  const abBytes = await readFile(await abMixDownload.path());
  assert.equal(abBytes.readUInt32LE(40), 5 * 44100 * 6, 'A–B WAV export has exact 5 s stereo 24-bit data chunk');
  await page.click('#loop-clear');
  await page.waitForFunction(() => document.getElementById('loop-clear').hidden && document.getElementById('loop').getAttribute('aria-pressed') === 'false' && document.getElementById('ab-export-wrap').hidden);
  // Quick musician keyboard shortcuts: 1-4 Solo, Shift+1-4 Mute, R Reset, and calm #work-live region.
  assert.equal(await page.getAttribute('#work-stage', 'role'), null, '#work-stage stays non-live');
  assert.equal(await page.getAttribute('#work-live', 'role'), 'status', '#work-live announces stage transitions only');
  await page.locator('#play').focus();
  await page.keyboard.press('1');
  await page.waitForFunction(() => document.querySelectorAll('.row')[0].querySelector('[aria-label^="Solo"]').getAttribute('aria-pressed') === 'true');
  await page.keyboard.press('Shift+Digit2');
  await page.waitForFunction(() => document.querySelectorAll('.row')[1].querySelector('[aria-label^="Mute"]').getAttribute('aria-pressed') === 'true');
  await page.keyboard.press('r');
  await page.waitForFunction(() => document.getElementById('reset-mix').disabled);
  await page.keyboard.press('m');
  await page.waitForFunction(() => document.getElementById('mono').getAttribute('aria-pressed') === 'true');
  await page.keyboard.press('m');
  await page.waitForFunction(() => document.getElementById('mono').getAttribute('aria-pressed') === 'false');
  // Playback speed selector (>=44px touch target) and Mono audition check (shortcut M).
  assert.ok(await page.locator('#speed').evaluate((el) => el.getBoundingClientRect().height >= 44), 'speed control is >=44px tall');
  await page.selectOption('#speed', '0.75');
  assert.equal(await page.locator('#speed').inputValue(), '0.75');
  await page.selectOption('#speed', '1');
  assert.ok(await page.locator('#mono').evaluate((el) => el.getBoundingClientRect().height >= 44), 'mono button is >=44px tall');
  assert.equal(await page.getAttribute('#mono', 'aria-pressed'), 'false');
  await page.keyboard.press('m');
  await page.waitForFunction(() => document.getElementById('mono').getAttribute('aria-pressed') === 'true');
  await checkPressedButtons(page);
  await page.click('#mono');
  await page.waitForFunction(() => document.getElementById('mono').getAttribute('aria-pressed') === 'false');
  // Keyboard shortcuts legend dialog (>=44px button, ? hotkey, Escape close, focus restore, same row at 1280px).
  await page.setViewportSize({ width: 1280, height: 900 });
  const scBtn = page.locator('#shortcuts-btn');
  const [scBox, playBox] = await Promise.all([scBtn.boundingBox(), page.locator('#play').boundingBox()]);
  assert.ok(scBox.width >= 44 && scBox.height >= 44, 'shortcuts button is >=44x44px');
  assert.ok(Math.abs(scBox.y + scBox.height / 2 - (playBox.y + playBox.height / 2)) <= 8, 'shortcuts button sits on the same transport row at 1280px');
  await page.keyboard.press('?');
  await page.waitForSelector('#shortcuts-dialog[open]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('shortcuts-dialog').open);
  await scBtn.click();
  await page.waitForSelector('#shortcuts-dialog[open]');
  await page.setViewportSize({ width: 667, height: 375 });
  const dlgMetrics = await page.locator('#shortcuts-dialog').evaluate((el) => ({
    overflowY: getComputedStyle(el).overflowY,
    bottom: el.getBoundingClientRect().bottom,
    vh: window.innerHeight,
  }));
  assert.equal(dlgMetrics.overflowY, 'auto', 'shortcuts dialog scrolls when taller than landscape phone viewport');
  assert.ok(dlgMetrics.bottom <= dlgMetrics.vh, 'shortcuts dialog fits within landscape phone viewport');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('shortcuts-dialog').open && document.activeElement?.id === 'shortcuts-btn');
  // Wave 4 print check: #shortcuts-dialog is hidden under @media print even when open.
  await scBtn.click();
  await page.waitForSelector('#shortcuts-dialog[open]');
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('#shortcuts-dialog').evaluate((el) => getComputedStyle(el).display), 'none', 'shortcuts dialog hidden in print media');
  await page.emulateMedia({ media: 'screen' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('shortcuts-dialog').open);
  await page.setViewportSize({ width: 320, height: 568 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'zero horizontal overflow at 320px with Mono and Shortcuts buttons');
  await page.setViewportSize({ width: 390, height: 844 });
  // Tiny (< 0.05 s) audio is rejected cleanly instead of hanging #work forever, and #error-dismiss clears it.
  const tiny = Buffer.alloc(44 + 400);
  tiny.write('RIFF', 0); tiny.writeUInt32LE(tiny.length - 8, 4); tiny.write('WAVEfmt ', 8);
  tiny.writeUInt32LE(16, 16); tiny.writeUInt16LE(1, 20); tiny.writeUInt16LE(2, 22);
  tiny.writeUInt32LE(44100, 24); tiny.writeUInt32LE(44100 * 4, 28); tiny.writeUInt16LE(4, 32); tiny.writeUInt16LE(16, 34);
  tiny.write('data', 36); tiny.writeUInt32LE(400, 40);
  await page.setInputFiles('#file', { name: 'Tiny.wav', mimeType: 'audio/wav', buffer: tiny });
  await page.waitForSelector('#error:not([hidden])');
  assert.match(await page.textContent('#error'), /too short/i, 'very short audio is rejected with a clear message');
  assert.ok((await page.locator('#error-dismiss').boundingBox()).height >= 44, '#error-dismiss button is >=44px tall');
  await page.click('#error-dismiss');
  await page.waitForFunction(() => document.getElementById('error').hidden && document.getElementById('error-text').textContent === '');
  // Wave 4/5: nasty filename is sanitized via sanitizeFilename on song switch + export.
  await page.setInputFiles('#file', { name: 'Track: 1? *test*.wav', mimeType: 'audio/wav', buffer: song() });
  await page.waitForFunction(() => !document.getElementById('split').disabled);
  await page.click('#split');
  await page.waitForSelector('#save-all:not([hidden])');
  const [sanitizedDl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('.row [data-format="wav_16"]'),
  ]);
  assert.doesNotMatch(sanitizedDl.suggestedFilename(), /[:?*]/, 'exported filename strips Windows-illegal characters');
  assert.match(sanitizedDl.suggestedFilename(), /^Track- 1- -test- - Vocals\.wav$/);
  await page.waitForSelector('#save-all .file-download:enabled');
  // Wave 12b: 300-char Czech/emoji song ZIP retains all 4 distinct stem suffixes within 255 UTF-8 bytes.
  const longSongName = `${'Píseň🎵řžš'.repeat(35)}.wav`;
  await page.setInputFiles('#file', { name: longSongName, mimeType: 'audio/wav', buffer: song() });
  await page.waitForFunction(() => !document.getElementById('split').disabled);
  await page.click('#split');
  await page.waitForSelector('#save-all:not([hidden])');
  await page.selectOption('#zip-format', 'wav_16');
  const [longZipDl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#save-zip'),
  ]);
  assert.ok(longZipDl.suggestedFilename().endsWith(' - stems.zip'), `ZIP filename preserves suffix: ${longZipDl.suggestedFilename()}`);
  assert.ok(Buffer.byteLength(longZipDl.suggestedFilename(), 'utf8') <= 255, 'ZIP filename fits 255 UTF-8 bytes');
  const longZipBytes = await readFile(await longZipDl.path());
  const longEntryNames = [];
  for (let off = 0; off + 30 <= longZipBytes.length;) {
    const sig = longZipBytes.readUInt32LE(off);
    if (sig !== 0x04034b50) break;
    const compSize = longZipBytes.readUInt32LE(off + 18);
    const nameLen = longZipBytes.readUInt16LE(off + 26);
    const extraLen = longZipBytes.readUInt16LE(off + 28);
    longEntryNames.push(longZipBytes.subarray(off + 30, off + 30 + nameLen).toString('utf8'));
    off += 30 + nameLen + extraLen + compSize;
  }
  assert.equal(longEntryNames.length, 4, 'long-name ZIP contains all 4 local file entries');
  assert.equal(new Set(longEntryNames).size, 4, 'all 4 long-name ZIP entries are distinct');
  for (const stem of ['Vocals', 'Drums', 'Bass', 'Other']) {
    const match = longEntryNames.find((n) => n.endsWith(` - ${stem}.wav`));
    assert.ok(match, `long-name ZIP retains suffix - ${stem}.wav`);
    assert.ok(Buffer.byteLength(match, 'utf8') <= 255, `long-name ZIP entry <= 255 UTF-8 bytes: ${stem}`);
  }
  await page.waitForSelector('#save-zip:enabled');
  assert.deepEqual(problems, []);

  const without = await open(undefined);
  await without.page.waitForSelector('#error:not([hidden])');
  assert.match(await without.page.textContent('#error'), /WebGPU/, 'a browser without WebGPU is told so');
  assert.deepEqual(await toolEvents(without.page, 'stemmer'), [['stemmer_model', { page_type: 'product', page_path: '/product/stemmer/', product_id: 'stemmer', result: 'error', error_code: 'no_webgpu' }]]);

  // iOS kills a page that needs too much memory. The next visit says so and does not load the model by itself.
  const facebook = {
    ...devices['iPhone 15'],
    userAgent: `${devices['iPhone 15'].userAgent} [FBAN/FBIOS;FBAV/540.0.0;FBDV/iPhone16,2]`,
  };
  delete facebook.defaultBrowserType;
  const phone = await open({}, facebook);
  await phone.page.waitForSelector('#in-app:not([hidden])');
  assert.match(await phone.page.textContent('#in-app'), /Safari/);
  assert.match(await phone.page.textContent('#song-note'), /Up to 5 minutes/);
  await phone.page.screenshot({ path: resolve(outputDir, 'in-app.png') });
  await phone.page.click('#model-load');
  await phone.page.setInputFiles('#file', { name: 'My song.wav', mimeType: 'audio/wav', buffer: song() });
  await phone.page.waitForFunction(() => !document.getElementById('split').disabled);
  await phone.page.click('#split');
  await phone.page.waitForFunction(() => localStorage.getItem('stemmer-working') === 'split');
  const again = await crash(phone.page);
  await again.waitForSelector('#error:not([hidden])');
  assert.match(await again.textContent('#error'), /stopped while splitting.*shorter song.*Safari/);
  assert.ok(await again.locator('#in-app').isHidden(), 'one notice at a time');
  await again.screenshot({ path: resolve(outputDir, 'after-crash.png') });
  const [, report] = (await toolEvents(again, 'stemmer')).find(([name]) => name === 'stemmer_split');
  assert.deepEqual([report.result, report.error_code], ['error', 'crash']);
  await again.reload();
  await again.waitForSelector('#in-app:not([hidden])');
  assert.ok(await again.locator('#error').isHidden(), 'a crash is reported once');

  // A computer loads the model by itself, but not right after a crash.
  const computer = await open({});
  await computer.page.waitForFunction(() => localStorage.getItem('stemmer-working') === 'downloading');
  const reopened = await crash(computer.page);
  await reopened.waitForSelector('#error:not([hidden])');
  assert.match(await reopened.textContent('#error'), /stopped while loading the model/);
  assert.equal(await reopened.getAttribute('#model', 'data-state'), 'waiting');
  console.log('Stemmer browser checks passed.');
} finally {
  await browser.close();
  server.close();
}
