// End-to-end browser verification for /product/podcare/ and homepage Podcare card.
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

try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });

  // -------------------------------------------------------------------------
  // Context 1: Desktop 1440x900 full flow
  // -------------------------------------------------------------------------
  const desktopCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  desktopCtx.setDefaultTimeout(20000);
  await desktopCtx.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  await desktopCtx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.protocol === 'blob:' || url.protocol === 'data:') {
      return route.continue();
    }
    externalRequests.add(url.origin);
    const isScript = route.request().resourceType() === 'script';
    return route.fulfill({
      status: 200,
      contentType: isScript ? 'text/javascript' : 'text/html',
      body: isScript ? '' : '<!doctype html><title>stub</title>',
    });
  });

  const page = await desktopCtx.newPage();
  page.on('pageerror', err => issues.push(`${current}: pageerror: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore only intentionally stubbed analytics network warnings if any
      if (!/googletagmanager|google-analytics/i.test(text)) {
        issues.push(`${current}: console.error: ${text}`);
      }
    }
  });
  page.on('response', res => {
    if (res.url().startsWith(origin + '/') && res.status() >= 400) {
      issues.push(`${current}: HTTP ${res.status()} ${new URL(res.url()).pathname}`);
    }
  });

  // 1) Verify homepage Podcare card links to /product/podcare/
  current = 'homepage 1440x900';
  await page.goto(origin + '/', { waitUntil: 'load' });
  const podcareCard = page.locator('article.product-card.p-podcare');
  check(await podcareCard.count() === 1, 'homepage must contain .product-card.p-podcare');
  const podcareLinks = podcareCard.locator('a[href="/product/podcare/"]');
  check(await podcareLinks.count() >= 1, 'Podcare card must link to /product/podcare/');
  const openLink = podcareCard.locator('a.store-link[href="/product/podcare/"]');
  check(await openLink.isVisible(), 'Podcare card Open studio link should be visible');

  // Navigate to studio via card link
  await openLink.click();
  await page.waitForURL(`${origin}/product/podcare/`);
  await page.waitForLoadState('load');

  current = 'podcare desktop initial 1440x900';
  await page.waitForTimeout(300);
  const initDesktop = await collectLayoutReport(page);
  check(initDesktop.overflow <= 1, `horizontal overflow ${initDesktop.overflow}px: ${initDesktop.overflowEls.join(', ')}`);
  for (const p of initDesktop.imageProblems) check(false, p);

  // Back link exists
  const backLink = page.locator('header a[href="/"]').first();
  check(await backLink.count() === 1 && await backLink.isVisible(), 'Protocodus back-link (href="/") visible in header');

  await page.screenshot({ path: resolve(outputDir, 'desktop-1440-initial.png'), fullPage: true });

  // 2) Step 1: Verify Next is disabled before loading tracks, then click "Try sample podcast"
  current = 'podcare desktop sample load';
  const nextBtn = page.locator('#wizard-next');
  const prevBtn = page.locator('#wizard-prev');
  check(await nextBtn.isDisabled(), 'Next button must be disabled on Step 1 before loading tracks');
  await page.getByRole('button', { name: /try sample podcast/i }).click();
  await page.waitForFunction(() => {
    const canvases = [...document.querySelectorAll('#wizard-step-1 canvas')];
    return canvases.length >= 2 && document.body.innerText.match(/host|guest/i);
  }, { timeout: 15000 });
  const waveCheck = await page.evaluate(() => {
    const trackCanvases = [...document.querySelectorAll('#wizard-step-1 canvas')].filter(c => {
      const r = c.getBoundingClientRect();
      return r.width > 80 && r.height > 20;
    });
    return { count: trackCanvases.length };
  });
  check(waveCheck.count >= 2, `expected >= 2 rendered track waveform canvases, got ${waveCheck.count}`);
  check(await nextBtn.isEnabled(), 'Next button must enable after sample tracks load');
  await page.screenshot({ path: resolve(outputDir, 'desktop-1440-step1-loaded.png'), fullPage: true });

  // Advance to Step 2 via Next button
  await nextBtn.click();
  await page.waitForSelector('#wizard-step-2:not([hidden])');
  await page.waitForTimeout(200);
  check(await prevBtn.isEnabled(), 'Previous button must be enabled on Step 2');
  await page.screenshot({ path: resolve(outputDir, 'desktop-1440-step2-simple.png'), fullPage: true });

  // Test Previous button round-trip preserves tracks
  await prevBtn.click();
  await page.waitForSelector('#wizard-step-1:not([hidden])');
  check(await page.locator('#track-list .track-card').count() === 2, 'Previous must preserve loaded tracks');
  await nextBtn.click();
  await page.waitForSelector('#wizard-step-2:not([hidden])');

  // 3) Switch Simple <-> Advanced mode -> toggle stage, reorder stage, customize param
  current = 'podcare desktop advanced mode';
  const advBtn = page.getByRole('tab', { name: /advanced/i }).or(page.getByRole('button', { name: /^advanced/i })).first();
  await advBtn.click();
  await page.waitForTimeout(200);

  // Verify stage rack renders (all 19 stages or stage items)
  const stageCount = await page.evaluate(() => {
    return document.querySelectorAll('[data-stage-id]').length;
  });
  check(stageCount >= 18, `expected full stage rack in Advanced mode (>=18 [data-stage-id]), got ${stageCount}`);

  // Toggle a stage (dehum)
  const dehumCard = page.locator('[data-stage-id="dehum"]').first();
  const dehumToggle = dehumCard.locator('input[type="checkbox"], button[role="switch"]').first();
  if (await dehumToggle.count() > 0) {
    const isCheckedBefore = await dehumToggle.evaluate(el => el.tagName === 'INPUT' ? el.checked : el.getAttribute('aria-checked') === 'true');
    await dehumToggle.click();
    const isCheckedAfter = await dehumToggle.evaluate(el => el.tagName === 'INPUT' ? el.checked : el.getAttribute('aria-checked') === 'true');
    check(isCheckedAfter !== isCheckedBefore, 'toggling dehum stage switch should flip state');
    await dehumToggle.click();
  } else {
    check(false, 'could not locate toggle switch inside [data-stage-id="dehum"]');
  }

  // Reorder a stage using Move Down button
  const preOrderBefore = await page.evaluate(() =>
    [...document.querySelectorAll('[data-stage-id]')].map(el => el.getAttribute('data-stage-id')),
  );
  const firstMoveDown = page.locator('[data-stage-id="dropouts"] button[aria-label*="down" i], [data-stage-id="dropouts"] button[title*="down" i], [data-stage-id="dropouts"] button:has-text("↓"), [data-stage-id="dropouts"] button:has-text("Down")').first();
  if (await firstMoveDown.count() > 0) {
    await firstMoveDown.click();
    await page.waitForTimeout(150);
    const preOrderAfter = await page.evaluate(() =>
      [...document.querySelectorAll('[data-stage-id]')].map(el => el.getAttribute('data-stage-id')),
    );
    check(preOrderAfter.join(',') !== preOrderBefore.join(','), 'reordering stage should update DOM stage order');
  } else {
    check(false, 'could not locate move-down reorder button on dropouts stage');
  }

  // Expand a stage parameter drawer and customize a parameter
  const gateCard = page.locator('[data-stage-id="gate"]').first();
  const expandBtn = gateCard.locator('button[aria-expanded], summary, button:has-text("Params"), button:has-text("Tune"), button:has-text("Parameters"), button:has-text("Settings")').first();
  if (await expandBtn.count() > 0) {
    await expandBtn.click();
    await page.waitForTimeout(150);
  }
  const paramInput = gateCard.locator('input[type="number"], input[type="range"]').first();
  if (await paramInput.count() > 0) {
    await paramInput.fill('10');
    await paramInput.dispatchEvent('input');
    await paramInput.dispatchEvent('change');
  } else {
    check(false, 'could not locate customizable parameter input inside [data-stage-id="gate"]');
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await page.screenshot({ path: resolve(outputDir, 'desktop-1440-advanced.png'), fullPage: true });

  // 4) Save a custom user preset -> reload page -> verify persistence & clean load
  current = 'podcare desktop presets persistence';
  const presetName = 'QA Studio Test';
  const dialogHandler = async dialog => {
    if (dialog.type() === 'prompt') await dialog.accept(presetName);
    else await dialog.accept();
  };
  page.on('dialog', dialogHandler);
  const savePresetBtn = page.locator('#preset-save').or(page.getByRole('button', { name: /save new|save preset|^save$/i })).first();
  check(await savePresetBtn.count() > 0, 'Save preset button must exist');
  await savePresetBtn.click();
  await page.waitForTimeout(150);
  const inlineInput = page.locator('#preset-dialog-input');
  if (await inlineInput.count() > 0 && await inlineInput.isVisible()) {
    await inlineInput.fill(presetName);
    await page.locator('#preset-dialog button[type="submit"]').click();
    await page.waitForTimeout(200);
  }
  page.off('dialog', dialogHandler);

  const storedPresets = await page.evaluate(() => localStorage.getItem('podcare_studio_presets_v1') || '');
  check(storedPresets.includes(presetName), `preset "${presetName}" must persist in localStorage.podcare_studio_presets_v1`);

  // Reload lands cleanly on Step 1 and retains saved preset
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(250);
  check(await page.locator('#wizard-step-1').isVisible(), 'reload should open wizard at Step 1');
  const hasPresetAfterReload = await page.evaluate(name => {
    const selText = [...document.querySelectorAll('select option')].map(o => o.textContent || '').join(' | ');
    return selText.includes(name);
  }, presetName);
  check(hasPresetAfterReload, `preset "${presetName}" must appear after reload`);

  // 5) Full Wizard Walkthrough: Step 1 (sample) -> Step 2 (select preset & Simple) -> Step 3 (Process) -> Step 4 (auto-advance!)
  current = 'podcare desktop process';
  await page.getByRole('button', { name: /try sample podcast/i }).click();
  await page.waitForTimeout(300);
  await page.locator('#wizard-next').click();
  await page.waitForSelector('#wizard-step-2:not([hidden])');

  const presetSelect = page.locator('#preset-select');
  const optVal = await presetSelect.locator(`option:has-text("${presetName}")`).first().getAttribute('value');
  if (optVal) await presetSelect.selectOption(optVal);

  const simpleBtn = page.getByRole('tab', { name: /simple/i }).first();
  if (await simpleBtn.count() > 0) await simpleBtn.click();
  await page.waitForTimeout(150);

  // Advance to Step 3: Process
  await page.locator('#wizard-next').click();
  await page.waitForSelector('#wizard-step-3:not([hidden])');
  await page.waitForTimeout(200);
  check(/2 tracks/i.test(await page.locator('#sum-tracks').innerText()), 'Step 3 summary should show 2 tracks');
  check(/DeepFilterNet3/i.test(await page.locator('#sum-denoise').innerText()), 'Step 3 summary should show DeepFilterNet3');
  await page.screenshot({ path: resolve(outputDir, 'desktop-1440-step3-process.png'), fullPage: true });

  const processBtn = page.getByRole('button', { name: /process podcast/i }).first();
  check(await processBtn.isEnabled(), 'Process Podcast button should be enabled on Step 3');
  await processBtn.click();

  // Wait for auto-advance to Step 4 upon Web Worker completion
  await page.waitForSelector('#wizard-step-4:not([hidden])', { timeout: 60000 });
  const downloadBtn = page.getByRole('button', { name: /download audio/i }).first();
  await downloadBtn.waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForFunction(() => {
    const btn = document.getElementById('download-audio');
    return btn && !btn.disabled;
  }, { timeout: 30000 });
  await page.waitForTimeout(400);

  const qcText = await page.locator('#wizard-step-4').innerText();
  check(/-?\d+(\.\d+)?\s*LUFS/.test(qcText), 'QC should render numeric LUFS value');
  check(/-?\d+(\.\d+)?\s*dBTP/.test(qcText), 'QC should render numeric dBTP value');
  check(/\d+(\.\d+)?\s*LU/.test(qcText), 'QC should render numeric LRA value');

  // Verify A/B Original/Processed toggle works
  const abOrig = page.getByRole('button', { name: /original/i }).first();
  const abProc = page.getByRole('button', { name: /processed/i }).first();
  if (await abOrig.count() > 0 && await abProc.count() > 0) {
    await abOrig.click();
    await page.waitForTimeout(100);
    await abProc.click();
    await page.waitForTimeout(100);
  } else {
    check(false, 'Original / Processed A/B buttons not found');
  }

  // Post-process Step 4 screenshot
  const postDesktop = await collectLayoutReport(page);
  check(postDesktop.overflow <= 1, `post-process horizontal overflow ${postDesktop.overflow}px: ${postDesktop.overflowEls.join(', ')}`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await page.screenshot({ path: resolve(outputDir, 'desktop-1440-processed.png'), fullPage: true });

  // Verify real DeepFilterNet3 neural denoise ran in the browser Web Worker without fallback
  const logSummary = page.locator('#log-details summary');
  if (await logSummary.count() > 0) {
    await logSummary.click();
    await page.waitForTimeout(150);
    const logText = await page.locator('#stage-log-list').innerText();
    check(/DeepFilterNet3/i.test(logText) && !/fallback/i.test(logText), `Expected DeepFilterNet3 neural WASM log without fallback, got: ${logText.slice(0, 600)}`);
    await logSummary.click();
  }

  // Verify WAV download decodes cleanly inside AudioContext
  current = 'podcare desktop WAV, FLAC & MP3 download';
  const wavDl = await waitForDownloadBytes(page, () => downloadBtn.click());
  check(wavDl.filename.toLowerCase().endsWith('.wav'), `expected .wav download, got ${wavDl.filename}`);
  const wavInfo = await decodeDownloadedBytesInPage(page, wavDl.bytes, 'WAV');
  console.log(`Decoded WAV: ${wavDl.filename} (${wavDl.bytes.length} B, ${wavInfo.sampleRate} Hz, ${wavInfo.duration.toFixed(2)}s)`);

  // Switch output format to FLAC and verify FLAC download decodes cleanly inside AudioContext
  const formatSelect = page.locator('#export-format');
  check(await formatSelect.count() > 0, 'Export format <select> must exist');
  await formatSelect.selectOption('flac16');
  await page.waitForFunction(() => /READY\s*·\s*FLAC/i.test(document.getElementById('export-status')?.textContent || ''), { timeout: 20000 });
  const flacDl = await waitForDownloadBytes(page, () => downloadBtn.click());
  check(flacDl.filename.toLowerCase().endsWith('.flac'), `expected .flac download, got ${flacDl.filename}`);
  const flacInfo = await decodeDownloadedBytesInPage(page, flacDl.bytes, 'FLAC');
  console.log(`Decoded FLAC: ${flacDl.filename} (${flacDl.bytes.length} B, ${flacInfo.sampleRate} Hz, ${flacInfo.duration.toFixed(2)}s)`);

  // Switch output format to MP3 320 kbps and verify download decodes cleanly in Chromium
  await formatSelect.selectOption('mp3_320');
  await page.waitForFunction(() => /READY\s*·\s*MP3\s*320K/i.test(document.getElementById('export-status')?.textContent || ''), { timeout: 20000 });
  const mp3_320Dl = await waitForDownloadBytes(page, () => downloadBtn.click());
  check(mp3_320Dl.filename.toLowerCase().endsWith('-320k.mp3'), `expected -320k.mp3 download, got ${mp3_320Dl.filename}`);
  const mp3_320Info = await decodeDownloadedBytesInPage(page, mp3_320Dl.bytes, 'MP3 320k');
  console.log(`Decoded MP3 320k: ${mp3_320Dl.filename} (${mp3_320Dl.bytes.length} B, ${mp3_320Info.sampleRate} Hz, ${mp3_320Info.duration.toFixed(2)}s)`);

  // Switch output format to MP3 160 kbps and verify download decodes cleanly in Chromium
  await formatSelect.selectOption('mp3_160');
  await page.waitForFunction(() => /READY\s*·\s*MP3\s*160K/i.test(document.getElementById('export-status')?.textContent || ''), { timeout: 20000 });
  const mp3_160Dl = await waitForDownloadBytes(page, () => downloadBtn.click());
  check(mp3_160Dl.filename.toLowerCase().endsWith('-160k.mp3'), `expected -160k.mp3 download, got ${mp3_160Dl.filename}`);
  const mp3_160Info = await decodeDownloadedBytesInPage(page, mp3_160Dl.bytes, 'MP3 160k');
  console.log(`Decoded MP3 160k: ${mp3_160Dl.filename} (${mp3_160Dl.bytes.length} B, ${mp3_160Info.sampleRate} Hz, ${mp3_160Info.duration.toFixed(2)}s)`);

  const mp3Ratio = mp3_320Dl.bytes.length / mp3_160Dl.bytes.length;
  check(mp3Ratio > 1.9 && mp3Ratio < 2.1, `MP3 320k/160k ratio ${mp3Ratio.toFixed(2)} out of range`);

  // Switching export format should NOT trigger stale-result banner
  check(await page.locator('#stale-result-banner').isHidden(), 'changing export format must not mark audio render stale');

  // Verify changing a config setting in Step 2 flags Step 4 stale banner
  await page.locator('#step-tab-2').click();
  await page.waitForSelector('#wizard-step-2:not([hidden])');
  await page.locator('#simple-strength').fill('65');
  await page.locator('#simple-strength').dispatchEvent('input');
  await page.locator('#step-tab-4').click();
  await page.waitForSelector('#wizard-step-4:not([hidden])');
  check(await page.locator('#stale-result-banner').isVisible(), 'changing strength after processing should show stale-result banner on Step 4');

  // Verify Protocodus back-link navigation works
  current = 'podcare back-link';
  await backLink.click();
  await page.waitForURL(`${origin}/`);

  await desktopCtx.close();

  // -------------------------------------------------------------------------
  // Context 2: Mobile 390x844 initial & post-process screenshots
  // -------------------------------------------------------------------------
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    isMobile: true,
    hasTouch: true,
  });
  mobileCtx.setDefaultTimeout(20000);
  await mobileCtx.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  await mobileCtx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.protocol === 'blob:' || url.protocol === 'data:') {
      return route.continue();
    }
    externalRequests.add(url.origin);
    const isScript = route.request().resourceType() === 'script';
    return route.fulfill({
      status: 200,
      contentType: isScript ? 'text/javascript' : 'text/html',
      body: isScript ? '' : '<!doctype html><title>stub</title>',
    });
  });

  const mPage = await mobileCtx.newPage();
  mPage.on('pageerror', err => issues.push(`${current}: pageerror: ${err.message}`));
  mPage.on('console', msg => {
    if (msg.type() === 'error' && !/googletagmanager|google-analytics/i.test(msg.text())) {
      issues.push(`${current}: console.error: ${msg.text()}`);
    }
  });
  mPage.on('response', res => {
    if (res.url().startsWith(origin + '/') && res.status() >= 400) {
      issues.push(`${current}: HTTP ${res.status()} ${new URL(res.url()).pathname}`);
    }
  });

  current = 'podcare mobile initial 390x844';
  await mPage.goto(origin + '/product/podcare/', { waitUntil: 'load' });
  await mPage.waitForTimeout(300);
  const initMobile = await collectLayoutReport(mPage);
  check(initMobile.overflow <= 1, `mobile horizontal overflow ${initMobile.overflow}px: ${initMobile.overflowEls.join(', ')}`);
  for (const p of initMobile.imageProblems) check(false, p);
  await mPage.screenshot({ path: resolve(outputDir, 'mobile-390-initial.png'), fullPage: true });

  current = 'podcare mobile process 390x844';
  await mPage.getByRole('button', { name: /try sample podcast/i }).click();
  await mPage.waitForTimeout(300);
  await mPage.locator('#wizard-next').click();
  await mPage.waitForSelector('#wizard-step-2:not([hidden])');
  await mPage.waitForTimeout(150);
  const mStep2 = await collectLayoutReport(mPage);
  check(mStep2.overflow <= 1, `mobile step 2 horizontal overflow ${mStep2.overflow}px: ${mStep2.overflowEls.join(', ')}`);
  await mPage.screenshot({ path: resolve(outputDir, 'mobile-390-step2.png'), fullPage: true });

  await mPage.locator('#wizard-next').click();
  await mPage.waitForSelector('#wizard-step-3:not([hidden])');
  await mPage.waitForTimeout(150);
  await mPage.getByRole('button', { name: /process podcast/i }).first().click();
  await mPage.waitForSelector('#wizard-step-4:not([hidden])', { timeout: 60000 });
  await mPage.waitForFunction(() => {
    const btn = document.getElementById('download-audio');
    return btn && !btn.disabled;
  }, { timeout: 60000 });
  await mPage.waitForTimeout(400);
  const postMobile = await collectLayoutReport(mPage);
  check(postMobile.overflow <= 1, `mobile post-process horizontal overflow ${postMobile.overflow}px: ${postMobile.overflowEls.join(', ')}`);
  await mPage.evaluate(() => window.scrollTo(0, 0));
  await mPage.waitForTimeout(100);
  await mPage.screenshot({ path: resolve(outputDir, 'mobile-390-processed.png'), fullPage: true });

  await mobileCtx.close();

  // Report unexpected external requests (stubbed GTM is expected if analytics.js loads)
  const nonAnalyticsExternal = [...externalRequests].filter(o => !/googletagmanager|google-analytics/i.test(o));
  check(nonAnalyticsExternal.length === 0, `unexpected external requests: ${nonAnalyticsExternal.join(', ')}`);

  if (issues.length > 0) {
    console.error('Browser check issues:\n- ' + issues.join('\n- '));
    process.exit(1);
  }
  console.log('PASS  podcare browser-check.mjs (desktop 1440x900 + mobile 390x844 + WAV/FLAC decode + presets + A/B)');
} finally {
  if (browser) await browser.close();
  server.close();
}
