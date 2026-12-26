// End-to-end browser check of /product/podcare/ and its card on the home page.
// Serves protocodus.github.io locally on an ephemeral port and stubs external requests.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputDir = resolve(root, 'test-results/podcare');
await mkdir(outputDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
};

const server = createServer(async (req, res) => {
  try {
    let target = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (target !== root && !target.startsWith(root + sep)) throw new Error('path');
    let info = await stat(target);
    if (info.isDirectory()) {
      target = resolve(target, 'index.html');
      info = await stat(target);
    }
    res.setHeader('Content-Type', mime[extname(target)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', info.size);
    createReadStream(target).on('error', () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end('Not Found');
  }
});

await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

const issues = [];
const externalRequests = new Set();
let browser;
let current = 'startup';

const check = (cond, msg) => {
  if (!cond) issues.push(`${current}: ${msg}`);
};

async function collectLayoutReport(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    document.querySelectorAll('img').forEach(img => { img.loading = 'eager'; });
    await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
    const imageProblems = [];
    for (const img of document.images) {
      if (!img.complete || !img.naturalWidth || !img.naturalHeight) {
        imageProblems.push(`${img.getAttribute('src')}: failed to decode`);
      }
      const w = Number(img.getAttribute('width'));
      const h = Number(img.getAttribute('height'));
      if (w && h && img.naturalHeight && Math.abs(w / h / (img.naturalWidth / img.naturalHeight) - 1) > 0.02) {
        imageProblems.push(`${img.getAttribute('src')}: declared ${w}x${h} vs intrinsic ${img.naturalWidth}x${img.naturalHeight}`);
      }
      const st = getComputedStyle(img);
      if (img.getClientRects().length && st.objectFit === 'fill' && img.naturalHeight) {
        const rw = parseFloat(st.width);
        const rh = parseFloat(st.height);
        if (rw > 40 && rh > 40 && Math.abs(rw / rh / (img.naturalWidth / img.naturalHeight) - 1) > 0.03) {
          imageProblems.push(`${img.getAttribute('src')}: rendered distortion ${rw.toFixed(1)}x${rh.toFixed(1)}`);
        }
      }
    }
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const overflowEls = overflow > 1
      ? [...document.querySelectorAll('body *')].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
        }).slice(0, 8).map(el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className).trim().replace(/\s+/g, '.')}`)
      : [];
    return { overflow, overflowEls, imageCount: document.images.length, imageProblems };
  });
}

async function decodeDownloadedBytesInPage(page, bytes, label) {
  const b64 = Buffer.from(bytes).toString('base64');
  const info = await page.evaluate(async ({ base64 }) => {
    const bin = atob(base64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try {
      const audioBuf = await ctx.decodeAudioData(buf.buffer.slice(0));
      return {
        ok: true,
        sampleRate: audioBuf.sampleRate,
        channels: audioBuf.numberOfChannels,
        duration: audioBuf.duration,
        length: audioBuf.length,
      };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    } finally {
      await ctx.close().catch(() => {});
    }
  }, { base64: b64 });
  assert.ok(info.ok, `${label} AudioContext.decodeAudioData failed: ${info.error}`);
  assert.ok(info.length > 0 && info.duration > 0.5, `${label} decoded audio too short: ${info.duration}s`);
  return info;
}

async function waitForDownloadBytes(page, triggerFn) {
  const downloadPromise = page.waitForEvent('download', { timeout: 20000 });
  await triggerFn();
  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  const dlPath = await download.path();
  assert.ok(dlPath, `Download path missing for ${filename}`);
  const bytes = await readFile(dlPath);
  assert.ok(bytes.length > 100, `Downloaded file ${filename} too small (${bytes.length} bytes)`);
  return { filename, bytes };
}

async function openPage(options) {
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', ...options });
  context.setDefaultTimeout(20000);
  await context.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
    externalRequests.add(url.origin);
    const isScript = route.request().resourceType() === 'script';
    return route.fulfill({
      status: 200,
      contentType: isScript ? 'text/javascript' : 'text/html',
      body: isScript ? '' : '<!doctype html><title>stub</title>',
    });
  });
  const page = await context.newPage();
  page.on('pageerror', err => issues.push(`${current}: pageerror: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error' && !/googletagmanager|google-analytics/i.test(msg.text())) {
      issues.push(`${current}: console.error: ${msg.text()}`);
    }
  });
  page.on('request', req => {
    if (req.method() !== 'GET') issues.push(`${current}: the page sent a ${req.method()} to ${req.url()}`);
  });
  page.on('response', res => {
    if (res.url().startsWith(origin + '/') && res.status() >= 400) {
      issues.push(`${current}: HTTP ${res.status()} ${new URL(res.url()).pathname}`);
    }
  });
  return page;
}

async function checkFits(page) {
  const past = await page.evaluate(() => document.querySelector('main').getBoundingClientRect().bottom + scrollY
    - document.querySelector('.deck').getBoundingClientRect().top);
  check(past < 60, `${Math.round(past)}px do not fit on the screen`);
}

/** Back and the blue button on this step can be seen without looking for them, wherever the page is scrolled. */
async function checkWayOn(page, selectors) {
  for (const end of ['top', 'bottom']) {
    await page.evaluate(end => window.scrollTo(0, end === 'top' ? 0 : document.body.scrollHeight), end);
    for (const selector of selectors) {
      const seen = await page.locator(selector).evaluate(el => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
      check(seen, `${selector} is out of sight at the ${end} of the page`);
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function checkLayout(page, name) {
  const report = await collectLayoutReport(page);
  check(report.overflow <= 1, `horizontal overflow ${report.overflow}px: ${report.overflowEls.join(', ')}`);
  for (const p of report.imageProblems) check(false, p);
  await page.screenshot({ path: resolve(outputDir, `${name}.png`), fullPage: true });
}

/** Clicks a control and checks that the player says so and that time passes. */
async function checkPlays(page, selector, label) {
  await page.locator(selector).click();
  await page.waitForFunction(
    text => document.getElementById('now-label').textContent === text
      && document.getElementById('transport-play').getAttribute('aria-label') === 'Pause',
    label,
  );
  const time = () => page.locator('.is-active .strip-head').first().evaluate(head => head.style.left).catch(() => '');
  const before = await time();
  await page.waitForTimeout(400);
  if (before) check(await time() !== before, `“${label}” is not moving`);
}

async function loadSample(page) {
  await page.locator('#load-sample').click();
  await page.waitForFunction(() => document.querySelectorAll('#track-list .strip').length === 2);
}

/** Writes the transcript of the sample. Loading 100 MB and writing 47 seconds takes about 10 s. */
async function writeTranscript(page) {
  await page.locator('#transcript-write').click();
  await page.waitForFunction(() => document.querySelectorAll('#transcript-text [data-word]').length > 0, null, { timeout: 60000 });
  const written = await page.locator('#transcript-text').innerText();
  await page.locator('#transcript-progress').waitFor({ state: 'hidden', timeout: 60000 });
  check(await page.locator('#transcript-error').isHidden(), `the transcript failed: ${await page.locator('#transcript-error').innerText()}`);
  const text = await page.locator('#transcript-text').innerText();
  check(text.length > written.length, 'the words appear while the transcript is being written');
  for (const phrase of [/welcome back to the show/i, /small audio studio/i, /kitchen next to the fridge/i, /nothing leaves your computer/i]) {
    check(phrase.test(text), `the transcript does not have ${phrase}: ${text}`);
  }
}

const inked = selector => [...document.querySelectorAll(selector)].every(canvas => {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return data.some((v, i) => i % 4 === 3 && v > 100);
});

try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });

  const page = await openPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });

  current = 'homepage card';
  await page.goto(origin + '/', { waitUntil: 'load' });
  await page.locator('article.p-podcare a.store-link').click();
  await page.waitForURL(`${origin}/product/podcare/`);
  await page.waitForLoadState('load');

  current = 'opening';
  const intro = await page.locator('#intro').innerText();
  for (const claim of [/free/i, /in your browser/i, /never leaves your computer/i]) check(claim.test(intro), `the opening must say ${claim}`);
  check(await page.locator('.private').getByText('Nothing is uploaded').isVisible(), 'the bar at the bottom says that nothing is uploaded');
  check(await page.locator('.private a').getAttribute('target') === '_blank', 'the coffee link must not replace the page, which would lose the audio');
  await page.waitForFunction(inked, '#demo-before canvas, #demo-after canvas');
  await checkLayout(page, 'desktop-1-opening');
  await checkFits(page);
  await checkPlays(page, '#demo-before .strip-play', 'Sample, before');
  await checkPlays(page, '#demo-after .strip-play', 'Sample, after');

  current = 'recordings';
  check(await page.locator('#wizard-next').isHidden(), 'there is no next step before a recording is added');
  await loadSample(page);
  check(await page.evaluate(inked, '#track-list canvas'), 'every recording has a print');
  await checkPlays(page, '#track-list li:first-child .strip-play', 'Host microphone');
  await checkPlays(page, '#track-list li:last-child .strip-play', 'Guest microphone');
  await page.locator('#transport-play').click();
  await page.locator('#track-file-input').setInputFiles({ name: 'notes.txt.wav', mimeType: 'audio/wav', buffer: Buffer.from('not audio') });
  await page.locator('#error-banner').waitFor();
  check(/notes\.txt\.wav/.test(await page.locator('#error-text').innerText()), 'an unreadable file is named');
  await page.locator('#error-dismiss').click();
  await checkLayout(page, 'desktop-2-recordings');
  await checkFits(page);

  current = 'settings';
  await page.locator('#wizard-next').click();

  current = 'live preview';
  await page.locator('[name="engine"][value="spectral"]').check();
  await page.locator('#live-after .strip-play').click();
  await page.waitForFunction(() => document.getElementById('now-label').textContent === 'Your settings');
  check(await page.locator('#live-after canvas').evaluate(c => c.width > 0), 'the preview has a print');
  const print = () => page.locator('#live-after canvas').evaluate(c => c.toDataURL());
  const settled = () => page.waitForFunction(() => !document.querySelector('#live-after.is-updating'), null, { timeout: 60000 });
  const strong = await print();
  await page.locator('#strength').fill('10');
  await page.locator('#live-after.is-updating').waitFor();
  await page.locator('#strength').fill('0');
  await page.locator('#live-after.is-updating').waitFor();
  await settled();
  const weak = await print();
  check(weak !== strong, 'the preview follows the strength');
  check(await page.locator('#transport-play').getAttribute('aria-label') === 'Pause', 'the preview keeps playing through a change');
  await checkPlays(page, '#live-before .strip-play', 'Before');
  await page.locator('#live-range').fill('20');
  await page.locator('#live-after.is-updating').waitFor();
  await settled();
  check(await print() !== weak, 'the preview moves to another passage');
  await page.locator('#transport-play').click();
  await page.locator('#strength').fill('80');
  await settled();
  await page.locator('[name="engine"][value="neural"]').check();
  current = 'settings';
  await checkLayout(page, 'desktop-3-settings');
  await checkWayOn(page, ['#wizard-back', '#wizard-next']);
  await checkFits(page);
  await page.locator('#mode-advanced').click();
  const order = () => page.locator('[data-stage-id]').evaluateAll(rows => rows.map(row => row.dataset.stageId));
  const factoryOrder = await order();
  check(factoryOrder.length === 17, `expected 17 steps, got ${factoryOrder.length}`);
  await page.locator('[data-focus="dropouts-open"]').click();
  await page.locator('[data-focus="move-down"]').click();
  check((await order())[1] === 'dropouts', 'a step can be moved down');
  check(await page.evaluate(() => document.activeElement.dataset.focus) === 'move-down', 'moving a step keeps the keyboard focus');
  await page.locator('#reset-order-btn').click();
  check((await order()).join() === factoryOrder.join(), 'the order can be reset');
  await page.locator('[data-focus="denoise-open"]').click();
  await page.locator('#param-denoise-denoiseEngine').selectOption('spectral');
  await page.locator('#mode-simple').click();
  check(await page.locator('[name="engine"][value="spectral"]').isChecked(), 'both views show the same noise removal');
  check(/\(changed\)/.test(await page.locator('#preset-select option:checked').innerText()), 'the preset menu shows that settings changed');

  current = 'presets';
  await page.locator('#preset-save').click();
  await page.locator('#preset-dialog-input').fill('Kitchen table');
  await page.locator('#preset-dialog button[type="submit"]').click();
  await page.reload({ waitUntil: 'load' });
  await loadSample(page);
  await page.locator('#wizard-next').click();
  check(await page.locator('#preset-select option:checked').innerText() === 'Kitchen table', 'a saved preset is still chosen after a reload');
  check(await page.locator('[name="engine"][value="spectral"]').isChecked(), 'a saved preset keeps its settings');
  await page.locator('#strength').fill('50');
  await page.locator('#preset-update').click();
  check(await page.locator('#preset-select option:checked').innerText() === 'Kitchen table', 'an edited preset can be saved');
  await page.locator('#preset-delete').click();
  check(await page.locator('#preset-select option:checked').innerText() === 'Balanced', 'a deleted preset gives way to the first one');
  check(await page.locator('#preset-select option').count() === 3, 'there are three presets to start with');

  // State saved by an older version: a preset and steps that no longer exist.
  await page.evaluate(() => {
    const key = 'podcare_studio_state_v1';
    const state = JSON.parse(localStorage.getItem(key));
    state.activePresetId = 'video-sync';
    Object.assign(state.config, { strength: 0.7, plosives: true, clarity: true, levelTargetDbfs: -20, stageOrder: ['plosives', 'clarity', ...state.config.stageOrder] });
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload({ waitUntil: 'load' });
  await loadSample(page);
  await page.locator('#wizard-next').click();
  check(await page.locator('#preset-select option:checked').innerText() === 'Your own settings', 'settings of a preset that is gone are kept as your own');
  check(await page.locator('#strength').inputValue() === '70', 'old saved settings still load');
  await page.locator('#preset-select').selectOption('podcare-standard');

  current = 'cancel';
  await page.locator('#wizard-next').click();
  await page.locator('#process-btn').click();
  await page.locator('[data-key="original"] .strip-play').waitFor();
  await page.locator('#cancel-btn').click();
  check(await page.locator('#process-btn').isEnabled(), 'cleanup can start again after a cancel');
  check(await page.locator('#ledger').isHidden(), 'a cancelled cleanup leaves no steps behind');

  current = 'cleanup';
  await page.locator('#process-btn').click();
  await page.locator('[data-key="stage:dehum"] .strip-play').waitFor();
  await page.locator('#transport-loop').click();
  await checkPlays(page, '[data-key="stage:dehum"] .strip-play', 'Remove mains hum');
  check(await page.locator('#cancel-btn').isVisible(), 'a step plays while the cleanup is still running');
  await page.locator('#wizard-step-4').waitFor({ timeout: 120000 });

  current = 'result';
  check(await page.locator('#now-label').innerText() === 'Remove mains hum', 'the end of the cleanup does not interrupt listening');
  check(await page.locator('#ledger-list .strip').count() === 16, 'every step but the last, which is the result, is listed');
  check(await page.evaluate(inked, '#wizard-step-4 canvas'), 'every sound has a print');
  await checkPlays(page, '[data-stage="denoise"] .removed', 'Removed by “Remove noise”');
  check(/^Step 6 of 17/.test(await page.locator('#now-detail').innerText()), 'the player says which step it plays');
  check(await page.locator('.strip.is-active').getAttribute('data-stage') === 'denoise', 'the row that plays is marked');
  await page.locator('#step-tab-1').click();
  await page.locator('#now').click();
  check(await page.locator('[data-stage="denoise"]').isVisible(), 'the player leads back to what plays');
  // Late in the recording, where the shortened pauses make the two clocks differ.
  const original = page.locator('#result-original .strip-paper');
  const { width } = await original.boundingBox();
  await original.click({ position: { x: width * 0.8, y: 20 } });
  await page.locator('#transport-play').click();
  const seconds = async () => {
    const [m, s] = (await page.locator('#time-current').innerText()).split(':').map(Number);
    return m * 60 + s;
  };
  const rawTime = await seconds();
  await page.locator('#result-final .strip-play').click();
  await page.locator('#transport-play').click();
  const shift = rawTime - await seconds();
  check(shift >= 1 && shift <= 4, `switching to the finished version keeps the place, but moved by ${shift} s`);
  const qc = await page.locator('.qc').innerText();
  for (const unit of [/\d LUFS/, /\d dBTP/]) check(unit.test(qc), `delivery check without ${unit}`);
  const report = JSON.parse((await waitForDownloadBytes(page, () => page.locator('#download-qc').click())).bytes);
  const denoise = report.stageLogs.find(entry => entry.stageId === 'denoise');
  check(Object.values(denoise.metrics).every(m => m.engine === 'neural' && !m.fallback), `the neural network did not run: ${JSON.stringify(denoise)}`);
  await checkLayout(page, 'desktop-4-result');
  await checkWayOn(page, ['#wizard-back', '#download-audio']);
  await checkFits(page);

  current = 'transcript';
  await page.locator('#transcript-write').click();
  await page.locator('#transcript-cancel').click();
  check(await page.locator('#transcript-write').isVisible() && await page.locator('#transcript-text').isHidden(), 'a transcript can be cancelled');
  await writeTranscript(page);
  const word = text => page.locator('#transcript-text [data-word]', { hasText: text }).first();
  await word(/^kitchen/).click();
  await page.waitForFunction(() => /^kitchen/.test(document.querySelector('#transcript-text .is-spoken')?.textContent));
  check(await page.locator('#now-label').innerText() === 'After' && await page.locator('#transport-play').getAttribute('aria-label') === 'Pause', 'a click on a word plays the finished version');
  const kitchen = await seconds();
  check(kitchen >= 10 && kitchen <= 13, `“kitchen” is said at 0:11, not at ${kitchen} s`);
  await page.waitForFunction(() => !/^kitchen/.test(document.querySelector('#transcript-text .is-spoken').textContent));
  // The step's own sound runs on the clock of the recording, without the cuts.
  await page.locator('[data-key="stage:dehum"] .strip-play').click();
  check(await page.locator('#transcript-text .is-spoken').count() === 1, 'the word is marked while another version plays');
  await page.locator('#transport-play').click();
  const paused = await seconds();
  await page.locator('#transcript-query').fill('LÉAVES your');
  check(await page.locator('#transcript-count').innerText() === '1 of 1', 'a phrase is found without its accents and capitals');
  check(await page.locator('#transcript-text .is-current').allInnerTexts().then(t => t.join(' ')) === 'leaves your', 'the match is marked');
  await page.locator('#transcript-query').fill('');
  await page.locator('#transcript-query').fill('the');
  const [, matches] = (await page.locator('#transcript-count').innerText()).split(' of ').map(Number);
  await page.locator('#transcript-query').press('Enter');
  check(matches > 3 && await page.locator('#transcript-count').innerText() === `2 of ${matches}`, 'Enter goes to the next match');
  await page.locator('#transcript-query').press('Shift+Enter');
  await page.locator('#transcript-previous').click();
  check(await page.locator('#transcript-count').innerText() === `${matches} of ${matches}`, 'the search goes round to the last match');
  check(await page.locator('#transport-play').getAttribute('aria-label') === 'Play' && await seconds() === paused, 'the search does not play');
  check(await page.locator('#transcript-text [tabindex]').count() === 1, 'the words are one tab stop');
  await page.locator('#transcript-text [tabindex]').press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#transcript-text .is-spoken')?.dataset.word === '1');
  await page.locator('#transport-play').click();
  await checkLayout(page, 'desktop-5-transcript');

  current = 'download, with the internet switched off';
  await page.context().setOffline(true);
  const sizes = {};
  for (const [format, ending] of [['mp3_320', '-320k.mp3'], ['mp3_160', '-160k.mp3'], ['wav16', '.wav'], ['flac16', '.flac']]) {
    await page.locator('#export-format').selectOption(format);
    const { filename, bytes } = await waitForDownloadBytes(page, () => page.locator('#download-audio').click());
    check(filename === `Host-microphone-podcare${ending}`, `unexpected file name ${filename}`);
    const info = await decodeDownloadedBytesInPage(page, bytes, format);
    check(Math.abs(info.duration - report.outputDurationS) < 0.2, `${format} lasts ${info.duration} s`);
    sizes[format] = bytes.length;
  }

  current = 'analytics';
  const sent = await page.evaluate(() => window.dataLayer.filter((e) => e.event?.startsWith('protocodus.podcare_')).map((e) => [e.event.slice(11), e.analytics]));
  for (const name of ['podcare_start', 'podcare_cleanup', 'podcare_transcript', 'podcare_download']) {
    const event = sent.find(([event]) => event === name)?.[1];
    check(event?.action === 'sample' && event.product_id === 'podcare', `${name} is not counted: ${JSON.stringify(event)}`);
  }
  check(sent.find(([name]) => name === 'podcare_cleanup')?.[1].result === 'complete', 'a finished cleanup counts as complete');
  check(Math.abs(sizes.mp3_320 / sizes.mp3_160 - 2) < 0.1, 'MP3 at 320 kbps is twice the size of 160');
  check(await page.locator('#stale-result-banner').isHidden(), 'choosing a format does not make the result stale');

  current = 'changed settings';
  await page.locator('#wizard-back').click();
  check(await page.locator('#wizard-next').isVisible(), 'the finished version is one step ahead of the cleanup');
  await page.locator('#wizard-back').click();
  await page.locator('[name="engine"][value="spectral"]').check();
  await page.locator('#step-tab-4').click();
  check(await page.locator('#stale-result-banner').isVisible(), 'changing the noise removal marks the result as stale');
  await page.locator('#reprocess-from-step4').click();
  await page.locator('#wizard-step-4').waitFor({ timeout: 120000 });
  check(await page.locator('#stale-result-banner').isHidden(), 'cleaning up again, still offline, brings the result up to date');
  check(await page.locator('#transcript-text').isHidden(), 'a new cleanup drops the old transcript');
  await writeTranscript(page);
  await page.locator('#wizard-start-over').click();
  check(await page.locator('#intro').isVisible(), 'starting over goes back to the opening');
  await page.context().close();

  current = 'mobile 390x844';
  const phone = await openPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  await checkLayout(phone, 'mobile-1-opening');
  await loadSample(phone);
  await checkLayout(phone, 'mobile-2-recordings');
  await phone.locator('#wizard-next').click();
  await phone.locator('#mode-advanced').click();
  await phone.locator('[data-focus="denoise-open"]').click();
  await checkLayout(phone, 'mobile-3-every-step');
  await checkWayOn(phone, ['#wizard-back', '#wizard-next']);
  await phone.locator('#mode-simple').click();
  await phone.locator('[name="engine"][value="spectral"]').check();
  await phone.locator('#wizard-next').click();
  await phone.locator('#process-btn').click();
  await phone.locator('#wizard-step-4').waitFor({ timeout: 120000 });
  await checkPlays(phone, '#result-final .strip-play', 'After');
  await checkLayout(phone, 'mobile-4-result');
  await writeTranscript(phone);
  await phone.locator('#transcript-query').fill('the');
  await checkLayout(phone, 'mobile-5-transcript');

  const unexpected = [...externalRequests].filter(o => !/googletagmanager|google-analytics/i.test(o));
  check(unexpected.length === 0, `unexpected external requests: ${unexpected.join(', ')}`);

  if (issues.length > 0) {
    console.error('Browser check issues:\n- ' + issues.join('\n- '));
    process.exitCode = 1;
  } else {
    console.log('PASS  podcare browser check');
  }
} finally {
  if (browser) await browser.close();
  server.close();
}
