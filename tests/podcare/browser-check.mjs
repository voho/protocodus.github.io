// End-to-end browser check of /product/podcare/ and its card on the home page.
// Serves protocodus.github.io locally on an ephemeral port and stubs external requests.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { chromium, devices } from 'playwright';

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

async function waitForDownloadBytes(page, triggerFn, timeout = 20000) {
  const downloadPromise = page.waitForEvent('download', { timeout });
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
  await page.addInitScript(() => {
    window.pressed = 0;
    addEventListener('click', e => { if (e.target.closest('button, [role="slider"], [data-word]')) window.pressed++; }, true);
    addEventListener('change', () => { window.pressed++; }, true);
  });
  page.on('pageerror', err => issues.push(`${current}: pageerror: ${err.message}`));
  await page.addInitScript(() => {
    window.addEventListener('unhandledrejection', e => {
      console.error(`unhandledrejection: ${e.reason?.message || String(e.reason)}`);
    });
  });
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

/** Every press and changed setting so far reached Google Tag Manager once, under a fixed name. */
async function checkControlsCounted(page) {
  const [pressed, sent] = await page.evaluate(() => [
    window.pressed,
    window.dataLayer.filter(e => e.event === 'protocodus.ui_action' && e.analytics.cta_id.startsWith('podcare_')).map(e => e.analytics),
  ]);
  check(pressed > 0 && pressed === sent.length, `${pressed} presses and changes, but ${sent.length} events`);
  for (const { cta_id, cta_location, action, product_id } of sent) {
    check(/^podcare_[a-z0-9]+(_[a-z0-9]+)*$/.test(cta_id) && !/undefined|private|track_\d/.test(cta_id)
      && /^(header|wizard-step-[1-3])$/.test(cta_location) && /^(click|change|on|off)$/.test(action) && product_id === 'podcare',
    `unexpected event: ${JSON.stringify([cta_id, cta_location, action])}`);
  }
  return sent.map(e => e.cta_id);
}

/** The folds below the downloads are details, so only everything down to the downloads has to fit. */
async function checkFits(page, last = 'main') {
  const past = await page.evaluate(last => document.querySelector(last).getBoundingClientRect().bottom + scrollY
    - innerHeight, last);
  check(past < (last === 'main' ? 60 : 0), `${Math.round(past)}px do not fit on the screen`);
}

/** Step controls stay reachable while scrolling. Footer links are reachable at the end. */
async function checkWayOn(page, selectors, footerLinks = []) {
  for (const end of ['top', 'bottom']) {
    await page.evaluate(end => window.scrollTo(0, end === 'top' ? 0 : document.body.scrollHeight), end);
    for (const selector of end === 'bottom' ? [...selectors, ...footerLinks] : selectors) {
      const seen = await page.locator(selector).evaluate(el => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
      check(seen, `${selector} is out of sight at the ${end} of the page`);
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function downloadReport(page) {
  await page.locator('#audio-checks summary').click();
  await page.locator('#download-qc').click();
}

async function checkDownloadActions(page) {
  await checkWayOn(page, ['#wizard-back'], ['footer #coffee']);
  const [after, downloads, best] = await page.evaluate(() => ['[data-key="final"]', '#downloads', '#downloads .is-best']
    .map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()));
  check(best.height >= 40 && downloads.top >= after.bottom && downloads.top < after.bottom + 40, 'the downloads are right below After');
  const support = page.locator('#coffee');
  check(await support.getAttribute('target') === '_blank' && await support.getAttribute('href') === 'https://buymeacoffee.com/protocodus', 'support opens separately without losing audio');
}

async function checkLayout(page, name) {
  const report = await collectLayoutReport(page);
  check(report.overflow <= 1, `horizontal overflow ${report.overflow}px: ${report.overflowEls.join(', ')}`);
  for (const p of report.imageProblems) check(false, p);
  // Sticky headings should be captured at the top even if the last interaction scrolled down.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: resolve(outputDir, `${name}.png`), fullPage: true });
}

/** Clicks a play button and checks that its row says so and that time passes. */
async function checkPlays(page, selector) {
  await page.locator(selector).click();
  await page.locator(`.strip.is-playing ${selector.slice(selector.lastIndexOf(' '))}[aria-label^="Pause"]`).waitFor();
  check(await page.locator('.strip.is-playing').count() === 1, 'one sound plays at a time');
  const time = () => page.locator('.is-active .strip-head').first().evaluate(head => head.style.left);
  const before = await time();
  await page.waitForTimeout(400);
  check(await time() !== before, `${selector} is not moving`);
}

/** Where the active sound is, in seconds. */
const position = page => page.locator('.is-active .strip-paper').getAttribute('aria-valuenow').then(Number);

async function loadSample(page) {
  await page.locator('#load-sample').click();
  await page.waitForFunction(() => document.querySelectorAll('#track-list .strip:not([inert])').length === 2);
}

async function cleanUp(page) {
  await page.locator('#wizard-next').click();
  await page.locator('#downloads').waitFor({ timeout: 120000 });
}

async function checkOpeningActions(page, selectors = ['#browse-tracks', '#load-sample']) {
  for (const selector of selectors) {
    const reachable = await page.locator(selector).evaluate(el => {
      const box = el.getBoundingClientRect();
      const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return box.bottom <= innerHeight && el.contains(at);
    });
    check(reachable, `${selector} is off the first screen or covered`);
  }
}

/** Writes the transcript of the sample. Loading 100 MB and writing 47 seconds takes about 10 s. */
async function writeTranscript(page) {
  if (!await page.locator('#transcript').evaluate(details => details.open)) await page.locator('#transcript summary').click();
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

const inked = selector => {
  const canvases = [...document.querySelectorAll(selector)];
  return canvases.length > 0 && canvases.every(canvas => {
    // Hidden strips have no bitmap until ResizeObserver runs on the next frame.
    if (!canvas.width || !canvas.height) return false;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return data.some((v, i) => i % 4 === 3 && v > 100);
  });
};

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
  check(!/in your browser|never leaves|private|runs locally/i.test(intro), 'keep the privacy explanation in the footer');
  const privacy = page.locator('footer #privacy summary');
  check(await privacy.isVisible() && (await privacy.innerText()).includes('stay in your browser'), 'the privacy note is visible with the details closed');
  check(await page.locator('footer .support').getByText('Free, with no account.').isVisible(), 'the footer states that Podcare is free');
  check(await page.locator('footer #coffee').getAttribute('target') === '_blank', 'the coffee link must not replace the page, which would lose the audio');
  await page.waitForFunction(inked, '#demo-before canvas, #demo-after canvas');
  const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute('content');
  check(/viewport-fit=cover/.test(viewportMeta || ''), 'viewport meta includes viewport-fit=cover for notched phones');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stoppedAnim = await page.evaluate(() => {
    const play = document.querySelector('#demo-before .strip-play');
    const host = document.querySelector('#demo-before');
    host.classList.add('is-loading');
    const name = getComputedStyle(play).animationName;
    host.classList.remove('is-loading');
    return name;
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  check(stoppedAnim === 'none', `prefers-reduced-motion disables animations (got ${stoppedAnim})`);
  await checkOpeningActions(page);
  await checkLayout(page, 'desktop-1-opening');
  await checkFits(page);
  await checkPlays(page, '#demo-before .strip-play');
  await checkPlays(page, '#demo-after .strip-play');
  check(await page.evaluate(() => window.dataLayer.filter(e => e.event === 'protocodus.podcare_demo')
    .map(e => e.analytics.method).join() === 'before,after'), 'count listening to each demo once');

  const sample = await waitForDownloadBytes(page, () => page.locator('#demo-after .strip-actions button').click());
  check(sample.filename === 'podcare-sample.mp3', 'Download beside After saves the cleaned sample');
  check((await checkControlsCounted(page)).includes('podcare_download_sample'), 'the download of the sample is counted');

  current = 'recordings';
  check(await page.locator('#wizard-next').isHidden(), 'there is no next step before a recording is added');
  await page.route('**/sample/*.flac', route => route.fulfill({ status: 503 }));
  await page.locator('#load-sample').click();
  await page.locator('#error-banner').waitFor();
  check(await page.locator('#intro').isVisible() && await page.locator('#load-sample').isEnabled(), 'a sample that does not load can be tried again');
  await page.unroute('**/sample/*.flac');
  issues.splice(0, issues.length, ...issues.filter(issue => !issue.includes('503'))); // this check's own
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/sample/*.flac', async route => { await held; await route.continue(); });
  await page.locator('#load-sample').click();
  check(await page.locator('.is-playing').count() === 0, 'the sample stops when its rows are gone');
  check(await page.locator('#track-list .strip[inert]').count() === 2 && await page.locator('#wizard-next').isDisabled(),
    'the rows of the sample are there while it downloads');
  const rowTops = () => page.locator('#track-list .strip-paper').evaluateAll(papers => papers.map(paper => paper.getBoundingClientRect().top).join());
  const waiting = await rowTops();
  release();
  await page.waitForFunction(() => document.querySelectorAll('#track-list .strip:not([inert])').length === 2);
  check(await rowTops() === waiting, 'nothing moves when the sound arrives');
  await page.unroute('**/sample/*.flac');
  check(await page.locator('#load-sample').isHidden(), 'a sample cannot replace a session in progress');
  check(await page.evaluate(inked, '#track-list canvas'), 'every recording has a print');
  await checkPlays(page, '#track-list li:first-child .strip-play');
  await checkPlays(page, '#track-list li:last-child .strip-play');
  check(/^0:0\d \/ 0:47$/.test(await page.locator('#track-list li:last-child .strip-note').innerText()), 'the row that plays shows the time');
  await page.locator('#track-file-input').setInputFiles({ name: 'notes.txt.wav', mimeType: 'audio/wav', buffer: Buffer.from('not audio') });
  await page.locator('#error-banner').waitFor();
  check(/notes\.txt\.wav/.test(await page.locator('#error-text').innerText()), 'an unreadable file is named');
  await page.locator('#error-dismiss').click();
  await checkLayout(page, 'desktop-2-recordings');
  await checkFits(page);

  current = 'settings';
  await page.locator('#wizard-next').click();
  check(await page.locator('.is-playing').count() === 0, 'a recording stops when its row is gone');
  check(await page.locator('#protect-clear').isChecked(), 'clean recordings are protected by default');

  current = 'live preview';
  await page.locator('[name="engine"][value="spectral"]').check();
  await page.waitForFunction(inked, '#live-before canvas, #live-after canvas', { timeout: 60000 });
  check(await page.locator('#live-after.is-playing').count() === 0, 'the preview gets ready by itself, but does not play by itself');
  await checkPlays(page, '#live-after .strip-play');
  const print = () => page.locator('#live-after canvas').evaluate(c => c.toDataURL());
  const settled = () => page.waitForFunction(() => !document.querySelector('#live-after.is-updating'), null, { timeout: 60000 });
  const strong = await print();
  await page.locator('#strength').fill('10');
  await page.locator('#live-after.is-updating').waitFor();
  await page.locator('#strength').fill('0');
  check((await page.locator('#strength-hint').innerText()).includes('pause cuts off'), 'zero strength explains the bypass');
  await page.locator('#live-after.is-updating').waitFor();
  await settled();
  const weak = await print();
  check(weak !== strong, 'the preview follows the strength');
  check(await page.locator('#live-after.is-playing').count() === 1, 'the preview keeps playing through a change');
  await checkPlays(page, '#live-before .strip-play');
  const place = await page.locator('#live-after .strip-note').innerText();
  const whole = await page.locator('#live-before .strip-paper').boundingBox();
  await page.locator('#live-before .strip-paper').click({ position: { x: whole.width * 0.3, y: whole.height / 2 } });
  await page.locator('#live-after.is-updating').waitFor();
  await settled();
  check(await print() !== weak, 'a click on Before moves the preview to another passage');
  const moved = await page.locator('#live-after .strip-note').innerText();
  check(/^5 seconds from \d+:\d\d$/.test(moved) && moved !== place, 'the preview says where it starts');
  const [piece, part] = await Promise.all(['#live-after .strip-paper', '#live-before .strip-part'].map(css => page.locator(css).boundingBox()));
  check(Math.abs(piece.x - part.x) < 1 && Math.abs(piece.width - part.width) < 1 && piece.width < whole.width / 4 && piece.x > whole.x,
    'the preview is a small piece right under its place in the recording');
  await page.locator('#live-before .strip-paper').press('ArrowRight');
  await page.waitForFunction(old => !document.querySelector('#live-after.is-updating') && document.querySelector('#live-after .strip-note').textContent !== old, moved);
  await page.locator('#live-before .strip-play').click();
  const quiet = await print();
  await page.locator('#strength').fill('80');
  await page.locator('#live-after.is-updating').waitFor();
  await settled();
  check(await print() !== quiet, 'the preview follows the settings while nothing plays');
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
  await page.locator('[data-focus="move-up"]').press('Enter');
  check((await order())[0] === 'dropouts' && await page.evaluate(() => document.activeElement.dataset.focus) === 'dropouts-open',
    'moving to the first position leaves the step focused instead of a disabled button');
  await page.locator('[data-focus="move-down"]').press('Enter');
  await page.locator('#reset-order-btn').click();
  check((await order()).join() === factoryOrder.join(), 'the order can be reset');
  await page.locator('[data-focus="denoise-open"]').click();
  check(await page.locator('#param-denoise-restoreDetail').isChecked(), 'voice detail recovery is on by default');
  await page.locator('#param-denoise-restoreDetail').uncheck();
  check(!await page.locator('#param-denoise-restoreDetail').isChecked(), 'detail recovery can be turned off');
  await page.locator('#param-denoise-restoreDetail').check();
  await page.locator('#param-denoise-denoiseEngine').selectOption('spectral');
  check(/12[.,]3\d? dB/.test(await page.locator('#strength-hint').innerText()), 'the strength hint follows the Classic ceiling');
  await page.locator('#mode-simple').click();
  check(await page.locator('[name="engine"][value="spectral"]').isChecked(), 'both views show the same noise removal');
  check(/\(changed\)/.test(await page.locator('#preset-select option:checked').innerText()), 'the preset menu shows that settings changed');

  current = 'presets';
  await page.locator('#preset-save').click();
  check(await page.evaluate(() => document.activeElement.id) === 'preset-dialog-input',
    'opening preset dialog focuses the name input immediately');
  await page.keyboard.press('Escape');
  check(await page.locator('#preset-dialog').isHidden() && await page.evaluate(() => document.activeElement.id) === 'preset-save',
    'Escape closes preset dialog and restores focus to its trigger');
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
  check(await page.locator('#preset-select option').count() === 8, 'there are eight presets to start with');

  // State saved by an older version: a preset and steps that no longer exist.
  await page.evaluate(() => {
    const key = 'podcare_studio_state_v1';
    const state = JSON.parse(localStorage.getItem(key));
    state.activePresetId = 'video-sync';
    state.config.outSr = 44100;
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
  check(await page.locator('#wizard-next-name').innerText() === 'Cleanup', 'the button says that it starts the cleanup');
  await page.locator('#wizard-next').click();
  await page.locator('[data-key="original"] .strip-play').waitFor();
  check(await page.locator('#downloads').isHidden() && await page.locator('[data-stage="master"]').innerText() === 'After',
    'After waits at the end of the list, without a download');
  check(await page.locator('#process-cancel').isVisible() && await page.locator('#process-cancel').evaluate(b => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().width >= 44),
    'the cleanup cancel button is visible and at least 44px');
  await page.locator('#process-cancel').click();
  check(await page.locator('#wizard-step-2').isVisible() && await page.locator('#wizard-next').isEnabled(), 'cancelling returns to settings with recordings intact');
  check(await page.locator('#step-tab-3').isDisabled(), 'a cancelled cleanup leaves no steps behind');
  await page.locator('#wizard-next').click();
  await page.locator('[data-key="original"] .strip-play').waitFor();
  await page.locator('#wizard-back').click();
  check(await page.locator('#wizard-step-2').isVisible() && await page.locator('#wizard-next').isEnabled(), 'going back cancels the cleanup, which can start again');
  check(await page.locator('#step-tab-3').isDisabled(), 'a cancelled cleanup leaves no steps behind');

  current = 'cleanup';
  await page.locator('#wizard-next').click();
  await page.locator('[data-key="stage:dehum"] .strip-play').waitFor();
  await checkPlays(page, '[data-key="stage:dehum"] .strip-play');
  check(await page.locator('#downloads').isHidden(), 'a step plays while the cleanup is still running');
  await page.locator('#downloads').waitFor({ timeout: 120000 });

  current = 'result';
  check(await page.locator('#process-cancel').isHidden(), 'the cleanup cancel button hides once processing finishes');
  check(await page.locator('[data-key="stage:dehum"].is-playing').count() === 1, 'the end of the cleanup does not interrupt listening');
  check(await page.locator('#ledger-list .strip').count() === 18, 'the list goes from Before through 16 steps to After, which the last step makes');
  check(await page.evaluate(inked, '#wizard-step-3 canvas'), 'every sound has a print');
  const heights = await page.locator('#ledger-list .strip:not(.is-whole)').evaluateAll(rows => rows.map(row => Math.round(row.offsetHeight)));
  check(new Set(heights).size === 1, `the steps have rows of different heights: ${heights}`);
  await page.locator('[data-stage="denoise"] .diff').click();
  await page.locator('.diff.is-on').waitFor();
  check(await page.locator('[data-stage="denoise"] .diff').getAttribute('aria-pressed') === 'true',
    'active diff audition button reports aria-pressed=true');
  check(await page.locator('.strip.is-active').getAttribute('data-stage') === 'denoise', 'the row that plays is marked');
  await checkLayout(page, 'desktop-4-cleanup');
  await checkDownloadActions(page);
  await checkFits(page, '#downloads');
  check((await page.locator('#wizard-step-3 > .progress').innerText()).includes('100%'), 'the cleanup says that it is done');
  // Late in the recording, where the shortened pauses make the two clocks differ.
  const original = page.locator('[data-key="original"] .strip-paper');
  const { width } = await original.boundingBox();
  await original.click({ position: { x: width * 0.8, y: 20 } });
  await page.locator('[data-key="original"] .strip-play').click();
  const rawTime = await position(page);
  await page.locator('[data-key="final"] .strip-play').click();
  await page.locator('[data-key="final"] .strip-play').click();
  const shift = rawTime - await position(page);
  check(shift >= 1 && shift <= 4, `switching to the finished version keeps the place, but moved by ${shift} s`);
  const heads = await page.locator('.is-whole .strip-head').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().left));
  check(heads.length === 2 && Math.abs(heads[0] - heads[1]) < 1, `one playhead runs through Before and After: ${heads}`);
  const { x, width: across } = await original.boundingBox();
  check(Math.abs(heads[0] - x - across * 0.8) < 0.03 * across, 'the same moment stays at the same place in both versions');
  check(!await page.locator('.qc').isVisible(), 'the numbers show only in the open Audio checks');
  await page.locator('#audio-checks summary').click();
  const qc = await page.locator('.qc').innerText();
  for (const unit of [/\d LUFS/, /\d dBTP/]) check(unit.test(qc), `delivery check without ${unit}`);
  const report = JSON.parse((await waitForDownloadBytes(page, () => page.locator('#download-qc').click())).bytes);
  check(report.outputSr === 44100, 'a saved delivery rate survives a reload and a change of factory sound');
  const denoise = report.stageLogs.find(entry => entry.stageId === 'denoise');
  check(Object.values(denoise.metrics).every(m => m.engine === 'neural' && !m.fallback), `the neural network did not run: ${JSON.stringify(denoise)}`);
  const supports = await page.locator('#coffee').evaluate(link => {
    link.addEventListener('click', event => event.preventDefault(), { once: true });
    link.click();
    return window.dataLayer.filter(e => e.event === 'protocodus.outbound_click' && e.analytics.cta_id === 'player_buy_me_a_coffee').length;
  });
  check(supports === 1, 'the support click is counted once');
  await checkFits(page, '#downloads');

  current = 'transcript';
  check(await page.locator('#transcript-write').isHidden(), 'the transcript is folded until it is opened');
  await page.locator('#transcript summary').click();
  check(await page.locator('#transcript-language').inputValue() === 'en', 'the bundled English demo uses the fast recognizer');
  await page.locator('#transcript-write').click();
  await page.locator('#transcript-cancel').click();
  check(await page.locator('#transcript-write').isVisible() && await page.locator('#transcript-text').isHidden(), 'a transcript can be cancelled');
  await writeTranscript(page);
  const txt = await waitForDownloadBytes(page, () => page.locator('#transcript-txt').click());
  check(txt.filename === 'Host-microphone-podcare.txt' && /^welcome back to the show/i.test(txt.bytes.toString().trim()), 'the transcript exports text without timestamps or UI');
  const srt = await waitForDownloadBytes(page, () => page.locator('#transcript-srt').click());
  const cues = srt.bytes.toString().trim().split('\n\n');
  check(srt.filename === 'Host-microphone-podcare.srt' && cues.length > 4, 'the transcript exports subtitle cues');
  const stamp = text => text.split(/[:,]/).map(Number).reduce((t, v, i) => t * (i === 3 ? 1000 : 60) + v, 0);
  let end = 0;
  for (const [i, cue] of cues.entries()) {
    const [n, timing, ...lines] = cue.split('\n');
    const [a, b] = timing.split(' --> ').map(stamp);
    check(Number(n) === i + 1 && a >= end && b > a && b <= Math.round(1000 * report.outputDurationS), `subtitle timing error in ${cue}`);
    check(lines.length > 0 && lines.length <= 2 && lines.every(line => line.length <= 42), `subtitle line break error in ${cue}`);
    end = b;
  }
  check(cues.flatMap(cue => cue.split('\n').slice(2)).join(' ') === txt.bytes.toString().trim().replace(/\s+/g, ' '), 'all the words appear in the subtitles');
  const vtt = await waitForDownloadBytes(page, () => page.locator('#transcript-vtt').click());
  check(vtt.filename === 'Host-microphone-podcare.vtt' && vtt.bytes.toString().startsWith('WEBVTT\n\n'), 'the transcript exports WebVTT subtitles');
  const vttCues = vtt.bytes.toString().trim().split('\n\n').slice(1);
  check(vttCues.length === cues.length, 'WebVTT and SRT export the same cue count');
  // Verify inline word editing preserves timestamps/search/exports, then restore original word.
  const word = text => page.locator('#transcript-text [data-word]', { hasText: text }).first();
  await page.locator('#transcript-edit').click();
  check(await page.locator('#transcript-edit').getAttribute('aria-pressed') === 'true', 'edit mode toggles on');
  await word(/^kitchen/).click();
  const editInput = page.locator('#transcript-text input.transcript-edit-input');
  await editInput.fill('kitchenette');
  await editInput.press('Enter');
  check(await word(/^kitchenette/).count() === 1, 'edited word updates in place');
  await page.locator('#transcript-query').fill('kitchenette');
  check(await page.locator('#transcript-count').innerText() === '1 of 1', 'search index updates after editing a word');
  await page.locator('#transcript-query').fill('');
  await word(/^kitchenette/).click();
  await page.locator('#transcript-text input.transcript-edit-input').fill('kitchen');
  await page.locator('#transcript-text input.transcript-edit-input').press('Enter');
  await page.locator('#transcript-edit').click();
  check(await page.locator('#transcript-edit').getAttribute('aria-pressed') === 'false', 'edit mode toggles off');
  // Verify Copy transcript button uses clipboard fallback/API and updates live label without exporting.
  await page.evaluate(() => {
    window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__copied = text; } },
    });
  });
  await page.locator('#transcript-copy').click();
  await page.waitForFunction(() => document.querySelector('#transcript-copy').textContent === 'Copied');
  const copiedText = await page.evaluate(() => window.__copied);
  check(copiedText === txt.bytes.toString(), 'Copy text writes the plain transcript to the clipboard');
  check(await page.evaluate(() => document.querySelector('#transcript-copy').getBoundingClientRect().height >= 44), 'Copy text is >=44px tall');
  await word(/^kitchen/).click();
  await page.waitForFunction(() => /^kitchen/.test(document.querySelector('#transcript-text .is-spoken')?.textContent));
  check(await page.locator('[data-key="final"].is-playing').count() === 1 && await page.locator('#transcript-play').getAttribute('aria-label') === 'Pause After', 'a click on a word plays the finished version');
  const kitchen = await position(page);
  check(kitchen >= 10 && kitchen <= 13, `“kitchen” is said at 0:11, not at ${kitchen} s`);
  await page.waitForFunction(() => !/^kitchen/.test(document.querySelector('#transcript-text .is-spoken').textContent));
  // The step's own sound runs on the clock of the recording, without the cuts.
  await page.locator('[data-key="stage:dehum"] .strip-play').click();
  check(await page.locator('#transcript-text .is-spoken').count() === 1, 'the word is marked while another version plays');
  await page.locator('#transcript-play').click();
  check(await page.locator('[data-key="final"].is-playing').count() === 1, 'the finished version plays from the transcript');
  await page.locator('#transcript-play').evaluate(el => el.blur());
  await page.keyboard.press('KeyB');
  check(await page.locator('[data-key="original"].is-playing').count() === 1, 'B switches playback to Before');
  await page.keyboard.press('KeyB');
  check(await page.locator('[data-key="final"].is-playing').count() === 1, 'B switches playback back to After');
  await page.locator('#transcript-play').click();
  const paused = await position(page);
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
  check(await page.locator('.is-playing').count() === 0 && await position(page) === paused, 'the search does not play');
  check(await page.locator('#transcript-text [tabindex]').count() === 1, 'the words are one tab stop');
  await page.locator('#transcript-text [tabindex]').press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#transcript-text .is-spoken')?.dataset.word === '1');
  await page.locator('#transcript-play').click();
  await checkLayout(page, 'desktop-5-transcript');

  current = 'download, with the internet switched off';
  await page.context().setOffline(true);
  const sizes = {};
  for (const [format, ending] of [['mp3_320', '-320k.mp3'], ['mp3_160', '-160k.mp3'], ['wav16', '.wav'], ['wav24', '.wav'], ['wav32', '.wav'], ['flac16', '.flac']]) {
    const { filename, bytes } = await waitForDownloadBytes(page, () => page.locator(`[data-format="${format}"]`).click());
    check(filename === `Host-microphone-podcare${ending}`, `unexpected file name ${filename}`);
    const info = await decodeDownloadedBytesInPage(page, bytes, format);
    check(Math.abs(info.duration - report.outputDurationS) < 0.2, `${format} lasts ${info.duration} s`);
    const button = page.locator(`[data-format="${format}"]`);
    const meta = await button.locator('.format-size').innerText();
    check(!meta.includes('≈'), `${format} shows its measured size`);
    sizes[format] = bytes.length;
  }
  const saved = JSON.parse((await waitForDownloadBytes(page, () => page.locator('#download-qc').click())).bytes);
  for (const [format, bytes] of Object.entries(sizes)) {
    const file = saved.downloads[format];
    check(file.sizeBytes === bytes && file.qc.verified, `${format} was measured offline`);
    check(Math.abs(file.qc.durationS - saved.outputDurationS) < 1 / file.sampleRate, `${format} reported the exact length`);
    check(file.qc.truePeakDb <= file.qc.targetTruePeakDb, `${format} exceeded the peak target`);
  }

  current = 'analytics';
  const sent = await page.evaluate(() => window.dataLayer.filter((e) => e.event?.startsWith('protocodus.podcare_')).map((e) => [e.event.slice(11), e.analytics]));
  for (const name of ['podcare_start', 'podcare_cleanup', 'podcare_transcript', 'podcare_download']) {
    const event = sent.find(([event]) => event === name)?.[1];
    check(event?.action === 'sample' && event.product_id === 'podcare', `${name} is not counted: ${JSON.stringify(event)}`);
  }
  const events = (name) => sent.filter(([event]) => event === name).map(([, params]) => params);
  check(events('podcare_start').length === 1, 'one start per episode');
  check(events('podcare_cleanup_start').length === 3, 'both cancels and retry count as three attempts');
  check(events('podcare_cleanup').map(p => p.result).join() === 'cancelled,cancelled,complete', 'podcare_cleanup has exactly one outcome per attempt');
  check(events('podcare_transcript').map(p => p.result).join() === 'cancelled,complete', 'podcare_transcript has exactly one outcome per attempt');
  check(events('podcare_download').map(p => p.file_extension).join() === 'mp3,mp3,wav,wav,wav,flac', 'only finished audio exports count as downloads');
  check(events('podcare_transcript_export').map(p => p.file_extension).join() === 'txt,srt,vtt', 'transcript files have a separate event');
  check(!/Host.microphone|kitchen|leaves your|Welcome back/i.test(JSON.stringify(sent)), 'private text never enters the event payload');
  const controls = await checkControlsCounted(page);
  for (const id of ['load_sample', 'play_final', 'diff_denoise', 'process_cancel', 'transcript_word', 'transcript_play', 'wizard_next', 'download_mp3_320', 'download_flac16', 'transcript_write']) {
    check(controls.includes(`podcare_${id}`), `${id} is not counted: ${[...new Set(controls)].join()}`);
  }
  const direct = await page.evaluate(() => window.dataLayer.filter(e => e[0] === 'event' && e[1].startsWith('podcare_')).map(e => e[1]));
  check(direct.join() === sent.map(([name]) => name).join(), 'the GTM and direct delivery paths agree, without duplicate events');
  check(Math.abs(sizes.mp3_320 / sizes.mp3_160 - 2) < 0.1, 'MP3 at 320 kbps is twice the size of 160');

  current = 'changed settings';
  await page.locator('[data-format="mp3_320"]').click(); // still running when the next cleanup starts
  await page.locator('#step-tab-2').click();
  check(await page.locator('#step-tab-3').isDisabled(), 'going back to Settings drops the cleanup');
  check(await page.locator('#live-after').isVisible() && await page.locator('#downloads').isHidden(), 'Settings shows only a preview, which is not to be downloaded');
  await page.locator('[name="engine"][value="spectral"]').check();
  await cleanUp(page); // still offline
  check(await page.locator('.format:enabled').count() === 6, 'leaving during an export does not block the next one');
  check(await page.locator('#transcript-text').isHidden(), 'a new cleanup drops the old transcript');
  await writeTranscript(page);
  await page.locator('#wizard-start-over').click();
  check(await page.locator('#intro').isVisible(), 'starting over goes back to the opening');
  await page.waitForFunction(inked, '#demo-before canvas, #demo-after canvas');
  check(await page.locator('#coffee img').evaluate(img => img.complete && img.naturalWidth > 0),
    'the coffee icon stays available when switching steps offline');
  await page.context().close();

  current = 'mobile 390x844';
  const phone = await openPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  await checkOpeningActions(phone);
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
  await cleanUp(phone);
  await checkPlays(phone, '[data-key="final"] .strip-play');
  await checkLayout(phone, 'mobile-4-download');
  await checkDownloadActions(phone);
  await writeTranscript(phone);
  await phone.locator('#transcript-query').fill('the');
  await checkLayout(phone, 'mobile-5-transcript');
  await phone.context().close();

  current = 'small screen';
  const narrow = await openPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const secondModel = [];
  const transcriptFiles = [];
  narrow.context().on('request', (r) => { if (r.url().includes('dpdfnet8-')) secondModel.push(r.url()); });
  narrow.context().on('request', r => {
    if (/\/transcript\/(whisper|omni|tinyasr|model\.gz)/.test(r.url())) transcriptFiles.push(r.url());
  });
  await narrow.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  await narrow.evaluate(() => document.fonts.ready);
  await checkOpeningActions(narrow);
  await checkLayout(narrow, 'small-1-opening');
  await loadSample(narrow);
  await checkOpeningActions(narrow, ['#wizard-next']);
  const bookendSizes = await narrow.evaluate(() => {
    const fold = document.querySelector('#bookends');
    const wasOpen = fold.open;
    fold.open = true;
    const heights = ['#intro-pick', '#outro-pick'].map((sel) => Math.round(document.querySelector(sel).getBoundingClientRect().height));
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    fold.open = wasOpen;
    return { heights, overflow };
  });
  check(bookendSizes.heights.every((h) => h >= 44) && !bookendSizes.overflow,
    `bookend pick buttons must be >=44px without 320px overflow (got ${JSON.stringify(bookendSizes)})`);
  const smallWav = await narrow.evaluate(async () => {
    const { encodeWav } = await import('./dsp/master-codec.js');
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const mic = await ctx.decodeAudioData(await (await fetch('./sample/host-mic.flac')).arrayBuffer());
    const bytes = new Uint8Array(encodeWav(mic.getChannelData(0).subarray(0, 48000 * 5 + 117), 48000, 16));
    let raw = '';
    for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(raw);
  });
  const file = { name: 'my-private-episode.wav', mimeType: 'audio/wav', buffer: Buffer.from(smallWav, 'base64') };
  await narrow.locator('#track-file-input').setInputFiles({ ...file, buffer: Buffer.from('not audio') });
  await narrow.locator('#error-banner').waitFor();
  check(await narrow.locator('#track-list .strip').count() === 2, 'an unreadable file does not discard the sample');
  await narrow.locator('#track-file-input').setInputFiles(file);
  await narrow.getByText(file.name, { exact: true }).first().waitFor();
  check(await narrow.locator('#track-list .strip').count() === 1, 'a real recording replaces both demo microphones');
  check(await narrow.locator('#load-sample').isHidden(), 'the sample cannot overwrite a real episode');
  await checkLayout(narrow, 'small-2-recording');
  await narrow.locator('#wizard-next').click();
  await narrow.locator('#nocut').check();
  await narrow.locator('#preset-select').selectOption('gentle');
  check(await narrow.locator('#nocut').isChecked() && await narrow.locator('#group-pace').isDisabled(), 'choosing a sound preserves video sync');
  check(!secondModel.length, 'the optional model should not load while choosing settings');
  await narrow.locator('[name="engine"][value="studio"]').check();
  await narrow.locator('#step-tab-1').click();
  await narrow.locator('#wizard-next').click();
  check(await narrow.locator('[name="engine"][value="studio"]').isChecked(), 'going back to the files keeps the settings');
  await cleanUp(narrow);
  await checkLayout(narrow, 'small-3-download');
  await checkDownloadActions(narrow);
  const receipt = JSON.parse((await waitForDownloadBytes(narrow, () => downloadReport(narrow))).bytes);
  check(receipt.outputSr === 48000 && Math.round(receipt.outputDurationS * receipt.outputSr) === 48000 * 5 + 117,
    'the cleanup keeps every sample at the native rate with video sync');
  const noise = receipt.stageLogs.find(s => s.stageId === 'denoise').metrics[file.name];
  check(noise?.engine === 'studio' && noise.secondPass && secondModel.length === 2, 'Studio should run both models locally');
  const guarded = await narrow.evaluate(async () => {
    const { tightenTrack, tightenWithSpeechCheck } = await import('./dsp/stages-polish.js');
    const sr = 48000;
    const ctx = new OfflineAudioContext(1, 1, sr);
    const source = (await ctx.decodeAudioData(await (await fetch('./sample/host-mic.flac')).arrayBuffer())).getChannelData(0);
    const audio = new Float32Array(sr * 9);
    for (let i = 0; i < sr * 1.5; i++) {
      audio[i] = audio[sr * 7.5 + i] = 0.35 * Math.sin(i * 0.03);
      audio[sr * 3.5 + i] = 0.001 * source[sr / 2 + i];
    }
    const cfg = { denoiseEngine: 'studio' };
    const proposed = tightenTrack({ audio }, cfg);
    const checked = await tightenWithSpeechCheck({ audio }, cfg);
    audio.fill(0, sr * 3.5, sr * 5);
    const empty = await tightenWithSpeechCheck({ audio }, cfg);
    return [proposed.metrics.pauseCount, checked.metrics.protectedPauses, checked.metrics.pauseCount, empty.metrics.pauseCount];
  });
  check(String(guarded) === '1,1,0,1', `the extra speech check should keep the quiet word but remove the empty pause: ${guarded}`);
  check(Math.abs(receipt.inputDurationS - receipt.outputDurationS) < 1 / receipt.outputSr, 'video sync keeps the exact length');
  check(await narrow.locator('.is-best').getAttribute('data-format') === 'wav16' && (await narrow.locator('#export-status').innerText()).includes('video sync'), 'WAV comes first when the length has to stay exact');
  await waitForDownloadBytes(narrow, () => narrow.locator('.is-best').click());
  const started = await narrow.evaluate(() => window.dataLayer.filter(e => e.event === 'protocodus.podcare_start').map(e => e.analytics.action));
  check(started.join() === 'sample,own_recording', 'an unsuccessful import never counts as a new episode');
  const converted = await narrow.evaluate(() => window.dataLayer.filter(e => e.event === 'protocodus.podcare_download').map(e => e.analytics));
  check(converted.length === 1 && converted[0].action === 'own_recording', 'exports retain their origin');
  check(await narrow.evaluate(() => !JSON.stringify([localStorage, window.dataLayer]).includes('my-private-episode')), 'filenames stay out of analytics and saved settings');

  current = 'automatic transcript on a personal recording';
  const picker = narrow.locator('#transcript-language');
  await narrow.locator('#transcript summary').click();
  check(await picker.inputValue() === 'auto', 'personal recordings start with automatic detection');
  const options = await picker.locator('option').evaluateAll(nodes => nodes.map(n => n.value));
  check(options.length === 101 && ['en', 'auto', 'cs', 'hi', 'ar', 'ja', 'omni'].every(v => options.includes(v)),
    'the language menu offers manual selection and both automatic modes');
  await picker.selectOption('omni');
  check((await narrow.locator('#transcript-note').innerText()).includes('256 MB'), 'the larger download is disclosed before starting');
  await picker.selectOption('auto');
  check(!transcriptFiles.length, 'the picker, cleanup and audio downloads never load transcription weights');
  await narrow.locator('#transcript-write').click();
  check(await narrow.locator('#transcript-cancel').evaluate(button => {
    const r = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'the transcript progress and Cancel button stay visible on a short phone screen');
  await narrow.locator('#transcript-progress').waitFor({ state: 'hidden', timeout: 90000 });
  check(await narrow.locator('#transcript-error').isHidden(), 'automatic recognition runs locally');
  const text = await narrow.locator('#transcript-text').innerText();
  const detection = await narrow.locator('#transcript-note').innerText();
  check(/welcome back/i.test(text) && /Detected English/.test(detection),
    `automatic detection should write English for the sample clip: ${text}`);
  check(detection.includes('choose the spoken language'), 'a possible recognition mistake can be corrected by selecting the language');
  check(transcriptFiles.length > 0 && transcriptFiles.every(url => url.includes('/whisper/')), 'only the requested model loaded');
  check(await narrow.locator('#transcript-text [data-word]').first().evaluate(word => {
    const r = word.getBoundingClientRect();
    return word.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'the transcript starts above the player on a short phone screen');
  await narrow.locator('#transcript-query').fill('back');
  check(await narrow.locator('#transcript-next').isVisible(), 'searching reveals match navigation on small screens');
  await narrow.locator('#transcript-query').clear();
  await checkLayout(narrow, 'small-4-transcript');
  await picker.selectOption('cs');
  check((await narrow.locator('#transcript-note').innerText()).includes('35 MB'), 'a named language discloses its smaller download');
  // The clip is English, so only the run itself can be checked here.
  await picker.selectOption('es');
  transcriptFiles.length = 0;
  await narrow.locator('#transcript-write').click();
  await narrow.locator('#transcript-progress').waitFor({ state: 'hidden', timeout: 90000 });
  check(await narrow.locator('#transcript-error').isHidden() && await narrow.locator('#transcript-txt').isVisible(), 'TinyASR runs locally');
  check(transcriptFiles.length > 0 && transcriptFiles.every(url => url.includes('/tinyasr/')), 'TinyASR loads nothing else');
  await picker.selectOption('auto');
  await narrow.locator('#transcript-write').click();
  await narrow.locator('#transcript-progress').waitFor({ state: 'hidden', timeout: 90000 });
  await picker.selectOption('nl');
  await narrow.locator('#transcript-write').click();
  await narrow.locator('#transcript-cancel').click();
  check(await narrow.locator('#transcript-text').innerText() === text, 'cancelling a language change restores the last transcript');
  // Lose connectivity as the idle worker is being replaced. The working
  // copy must stay usable until its successor has loaded all its imports.
  const workerUrl = '**/dsp/transcribe-worker.js';
  await narrow.context().route('**/omni-v2/tokens.txt', async route => {
    await narrow.context().route(workerUrl, next => next.abort());
    await route.fulfill({ status: 200, body: 'incomplete' });
  });
  await picker.selectOption('omni');
  const interrupted = narrow.context().waitForEvent('requestfailed', r => r.url().endsWith('/dsp/transcribe-worker.js'));
  await narrow.locator('#transcript-write').click();
  await narrow.locator('#transcript-error').waitFor({ timeout: 30000 });
  check((await narrow.locator('#transcript-error').innerText()).includes('previous transcript') &&
    await narrow.locator('#transcript-text').innerText() === text && await narrow.locator('#transcript-txt').isVisible(),
    'a broken model download keeps the last transcript available');
  await interrupted;
  await narrow.context().setOffline(true);
  await narrow.waitForFunction(() => !navigator.onLine);
  await picker.selectOption('nl');
  await narrow.locator('#transcript-write').click();
  await narrow.locator('#transcript-progress').waitFor({ state: 'hidden', timeout: 90000 });
  check(await narrow.locator('#transcript-error').isHidden() && await narrow.locator('#transcript-txt').isVisible(),
    'a cached language still works offline after the next worker fails to start');
  check((await checkControlsCounted(narrow)).includes('podcare_engine_studio'), 'a changed setting is counted');
  check(await narrow.evaluate(() => !/welcome back|my-private-episode/i.test(JSON.stringify([localStorage, window.dataLayer]))),
    'speech and file names stay private');
  await narrow.context().close();

  current = 'Studio available offline except for the second model';
  const limited = await openPage({ acceptDownloads: true });
  await limited.context().route('**/dpdfnet8-48k.onnx', route => route.fulfill({ status: 200, body: 'incomplete' }));
  await limited.goto(origin + '/product/podcare/');
  await limited.evaluate(() => window.protocodusAnalytics.setEnabled(false));
  await limited.locator('#track-file-input').setInputFiles(file);
  await limited.locator('#wizard-next').click();
  await limited.locator('[name="engine"][value="studio"]').check();
  await cleanUp(limited);
  const fallback = JSON.parse((await waitForDownloadBytes(limited, () => downloadReport(limited))).bytes);
  check(fallback.qc.warnings.some(w => w.includes('Studio')), 'Studio fallback should be explained');
  const applied = fallback.stageLogs.find(s => s.stageId === 'denoise').metrics[file.name];
  check(applied?.engine === 'neural' && applied.studioFallback, 'a missing Studio file must leave the primary network active');
  check(await limited.evaluate(() => !window.dataLayer.some(e => e.event?.startsWith('protocodus.podcare_'))), 'disabled analytics do not interrupt cleanup');
  await limited.context().close();

  current = 'Czech, Slovak and English';
  const czech = await openPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'cs-CZ' });
  await czech.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  check(await czech.locator('html').getAttribute('lang') === 'cs' && (await czech.locator('h1').first().innerText()).includes('Vyčistěte si podcast'),
    'a Czech browser gets the page in Czech');
  await checkOpeningActions(czech);
  await checkLayout(czech, 'czech-1-opening');
  await czech.locator('#track-file-input').setInputFiles(file);
  await czech.locator('#language-sk').click();
  check(await czech.locator('#step1-heading').innerText() === 'Vaše nahrávky' && await czech.locator('#track-list .strip').count() === 1,
    'changing the language keeps the recordings');
  await czech.reload({ waitUntil: 'load' });
  check(await czech.locator('html').getAttribute('lang') === 'sk', 'the chosen language is remembered');
  await czech.locator('#track-file-input').setInputFiles(file);
  await czech.locator('#wizard-next').click();
  check(await czech.locator('#strength').evaluate(el => el.getBoundingClientRect().height >= 44),
    'strength slider is at least 44px tall on touch devices');
  await czech.locator('#language-cs').click();
  await czech.locator('#language-sk').click();
  check(await czech.locator('#live-before .strip-name').innerText() === 'Vstup' && await czech.locator('#live-before .strip-part').count() === 1, 'changing the language on Settings keeps the preview');
  await cleanUp(czech);
  await czech.locator('#transcript summary').click();
  check(await czech.locator('#transcript-language').inputValue() === 'sk', 'the transcript follows the language of the page');
  check(await czech.locator('#transcript-language option[value="de"]').innerText() === 'nemčina', 'language names are translated');
  await checkLayout(czech, 'czech-2-download');
  await czech.locator('#language-en').click();
  check(await czech.locator('#step3-heading').innerText() === 'Cleanup'
    && (await czech.locator('#wizard-step-3 > .progress').textContent()).includes('Done')
    && await czech.locator('#ledger [data-stage="denoise"] .strip-name').innerText() === '6 Remove noise'
    && await czech.locator('[data-key="final"] .strip-name').innerText() === 'After'
    && await czech.locator('.is-best').innerText().then(text => /^\s*MP3 320 kbps\s+≈[\d.]+\s[KM]B$/.test(text)), 'the result can be read in another language');
  check(await czech.locator('#transcript-language').inputValue() === 'en', 'choosing English also chooses it for the transcript');
  await checkPlays(czech, '[data-key="final"] .strip-play');
  await checkControlsCounted(czech);
  await czech.context().close();

  current = 'after a crash';
  // iOS kills a page that needs too much memory. The next visit says so in the language of the page.
  const facebook = {
    ...devices['iPhone 15'],
    userAgent: `${devices['iPhone 15'].userAgent} [FBAN/FBIOS;FBAV/540.0.0;FBDV/iPhone16,2]`,
  };
  delete facebook.defaultBrowserType;
  const iphone = await openPage(facebook);
  await iphone.goto(origin + '/product/podcare/');
  await iphone.locator('#in-app').waitFor();
  check((await iphone.locator('#in-app').innerText()).includes('Safari'), 'an app’s own browser is told to use Safari');
  await iphone.screenshot({ path: resolve(outputDir, 'in-app.png') });
  await iphone.locator('#language-cs').click();
  check((await iphone.locator('#in-app').innerText()).startsWith('Prohlížeči v této aplikaci'), 'the notice follows the language');
  await iphone.locator('#track-file-input').setInputFiles(file);
  await iphone.locator('#wizard-next').click();
  await iphone.locator('#wizard-next').click();
  await iphone.waitForFunction(() => localStorage.getItem('podcare-working') === 'cleanup own_recording');
  const cdp = await iphone.context().newCDPSession(iphone);
  cdp.send('Page.crash').catch(() => {});
  await iphone.waitForEvent('crash');
  const again = await iphone.context().newPage();
  await iphone.close();
  await again.goto(origin + '/product/podcare/');
  await again.locator('#error-banner').waitFor();
  check((await again.locator('#error-text').innerText()).startsWith('Stránka se zastavila během čištění'), 'the crash is explained in Czech');
  check(await again.locator('#in-app').isHidden(), 'one notice at a time');
  await again.screenshot({ path: resolve(outputDir, 'after-crash.png') });
  const crashReport = await again.evaluate(() => window.dataLayer.find(e => e.event === 'protocodus.podcare_cleanup')?.analytics);
  check(crashReport?.result === 'error' && crashReport.error_code === 'crash' && crashReport.action === 'own_recording', 'the crash is counted');
  await again.reload();
  await again.locator('#in-app').waitFor();
  check(await again.locator('#error-banner').isHidden(), 'a crash is reported once');
  await again.context().close();

  current = 'Wave 3-5 robustness checks';
  const w5 = await openPage({ forcedColors: 'active' });
  await w5.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  // 1. forced-colors rule targets [aria-selected='true'] on .mode-switch
  await w5.locator('#track-file-input').setInputFiles(file);
  await w5.locator('#wizard-next').click();
  const fcCheck = await w5.evaluate(() => {
    const activeTab = document.querySelector('.mode-switch button[aria-selected="true"]');
    const hasRule = [...document.styleSheets].some(sheet => {
      try {
        return [...sheet.cssRules].some(rule =>
          rule.conditionText?.includes('forced-colors') &&
          [...(rule.cssRules || [])].some(r => r.selectorText?.includes('[aria-selected'))
        );
      } catch { return false; }
    });
    return { hasTab: Boolean(activeTab), hasRule };
  });
  check(fcCheck.hasTab && fcCheck.hasRule, `forced-colors aria-selected rule mismatch: ${JSON.stringify(fcCheck)}`);
  // 2. strips.js scrub() rAF coalescing, pointerup flush, and pointercancel abort in real Chromium
  const scrubCheck = await w5.evaluate(async () => {
    const { scrub } = await import('./strips.js');
    const paper = document.createElement('div');
    paper.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:40px;';
    document.body.appendChild(paper);
    const moves = [];
    const origRaf = window.requestAnimationFrame;
    const origCaf = window.cancelAnimationFrame;
    const q = new Map();
    let id = 1;
    window.requestAnimationFrame = cb => { const k = id++; q.set(k, cb); return k; };
    window.cancelAnimationFrame = k => { q.delete(k); };
    try {
      const cancel = scrub(paper, () => {}, x => moves.push(Math.round(x * 100)));
      paper.setPointerCapture = () => {};
      paper.hasPointerCapture = () => true;
      paper.releasePointerCapture = () => {};
      paper.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 20 }));
      paper.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 60 }));
      paper.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 120 }));
      const queuedBefore = q.size;
      const beforeFlush = moves.length;
      for (const [k, cb] of [...q]) { q.delete(k); cb(); }
      paper.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 160 }));
      paper.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', pointerId: 1, clientX: 160 }));
      const afterUp = [...moves];
      paper.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', pointerId: 2, button: 0, clientX: 20 }));
      paper.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', pointerId: 2, clientX: 180 }));
      cancel();
      const queuedAfterCancel = q.size;
      return { queuedBefore, beforeFlush, afterUp, queuedAfterCancel, finalLen: moves.length };
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCaf;
      paper.remove();
    }
  });
  check(
    scrubCheck.queuedBefore === 1 &&
    scrubCheck.beforeFlush === 0 &&
    String(scrubCheck.afterUp) === '60,80' &&
    scrubCheck.queuedAfterCancel === 0 &&
    scrubCheck.finalLen === 2,
    `scrub rAF coalescing failed: ${JSON.stringify(scrubCheck)}`,
  );
  // 3. pagehide persisted=true keeps UI alive; persisted=false tears down without errors
  const pagehideCheck = await w5.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    const aliveAfterPersisted = Boolean(document.querySelector('#live-before .strip-play'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    return { aliveAfterPersisted };
  });
  check(pagehideCheck.aliveAfterPersisted, 'persisted pagehide must keep live UI intact');
  await w5.context().close();

  current = 'Wave 9 mobile 375px, touch targets, keyboard & high-contrast';
  const mob = await openPage({ viewport: { width: 375, height: 812 } });
  await mob.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  const checkNoOverflow = async (label) => {
    const info = await mob.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    check(info.scrollW <= info.innerW + 1, `375px overflow at ${label}: ${info.scrollW} > ${info.innerW}`);
  };
  await checkNoOverflow('initial');
  // Error banner with long unbroken filename + #error-dismiss touch target >=44px
  await mob.evaluate(() => {
    const b = document.getElementById('error-banner');
    document.getElementById('error-text').textContent = 'super_long_unbroken_podcast_recording_name_2027_01_01_final_v999.wav';
    b.hidden = false;
  });
  await checkNoOverflow('error-banner');
  const dismissBox = await mob.locator('#error-dismiss').boundingBox();
  check(dismissBox && dismissBox.height >= 44 && dismissBox.width >= 44, `#error-dismiss touch target <44px: ${JSON.stringify(dismissBox)}`);
  await mob.locator('#error-dismiss').click();
  check(await mob.locator('#error-banner').isHidden(), '#error-dismiss hides error banner');
  // Keyboard toggle on #bookends <summary> & touch target >=44px
  const bookendsSum = mob.locator('#bookends > summary');
  const sumBox = await bookendsSum.boundingBox();
  check(sumBox && sumBox.height >= 44, `#bookends summary touch target <44px: ${JSON.stringify(sumBox)}`);
  await bookendsSum.focus();
  await mob.keyboard.press('Enter');
  check(await mob.locator('#bookends').evaluate(el => el.open), 'Enter opens #bookends disclosure');
  await checkNoOverflow('bookends-open');
  // Load file -> Settings -> keyboard ArrowRight switches Simple/Every step tab
  await mob.locator('#track-file-input').setInputFiles(file);
  await mob.locator('#wizard-next').click();
  await checkNoOverflow('settings-simple');
  const simpleBox = await mob.locator('#mode-simple').boundingBox();
  check(simpleBox && simpleBox.height >= 44, `#mode-simple touch target <44px: ${JSON.stringify(simpleBox)}`);
  await mob.locator('#mode-simple').focus();
  await mob.keyboard.press('ArrowRight');
  check(await mob.locator('#mode-advanced').getAttribute('aria-selected') === 'true', 'ArrowRight switches to Every step tab');
  await checkNoOverflow('settings-advanced');
  // Verify #transcript-stage role="status", prefers-contrast rule, and #error-dismiss in @media print
  const a11yCss = await mob.evaluate(() => {
    const tStageRole = document.getElementById('transcript-stage')?.getAttribute('role');
    let hasContrast = false;
    let hasPrintDismiss = false;
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules) {
        if (r.conditionText?.includes('prefers-contrast')) hasContrast = true;
        if (r.media?.mediaText?.includes('print')) {
          for (const ir of r.cssRules || []) {
            if (ir.selectorText?.includes('#error-dismiss')) hasPrintDismiss = true;
          }
        }
      }
    }
    return { tStageRole, hasContrast, hasPrintDismiss };
  });
  check(a11yCss.tStageRole === 'status', `#transcript-stage should have role="status", got ${a11yCss.tStageRole}`);
  check(a11yCss.hasContrast, 'missing @media (prefers-contrast: more) rule');
  check(a11yCss.hasPrintDismiss, 'missing #error-dismiss in @media print');
  await mob.context().close();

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
