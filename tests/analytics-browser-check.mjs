// Run: node tests/analytics-browser-check.mjs
// All third-party requests are stubbed: this test never sends QA events to Google.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    let path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!path.startsWith(root + sep) && path !== root) throw new Error('path');
    let info = await stat(path);
    if (info.isDirectory()) { path = resolve(path, 'index.html'); info = await stat(path); }
    res.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream');
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      const start = +range[1], end = range[2] ? Math.min(+range[2], info.size - 1) : info.size - 1;
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${info.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      createReadStream(path, { start, end }).pipe(res);
    } else { res.setHeader('Content-Length', info.size); createReadStream(path).pipe(res); }
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), headless: true });
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => { window.protocodusAnalyticsConfig = { debug: true }; });
  const requests = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    requests.push(url.href);
    return route.fulfill({ status: 200, contentType: url.pathname.endsWith('.js') || url.pathname === '/gtag/js' ? 'text/javascript' : 'text/html', body: '' });
  });
  const page = await context.newPage();
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  const events = () => page.evaluate(() => window.dataLayer.filter(row => row.event?.startsWith('protocodus.')));
  await page.goto(origin + '/?email=private%40example.com&utm_source=browser-check#private-seed');
  await page.waitForFunction(() => window.protocodusAnalytics?.isEnabled());
  let rows = await events();
  assert.equal(rows.filter(row => row.event === 'protocodus.page_view').length, 1);
  assert.equal(rows[0].analytics.page_location, origin + '/?utm_source=browser-check');
  assert.ok(requests.includes('https://www.googletagmanager.com/gtm.js?id=GTM-TZZVDH4B'));
  assert.ok(requests.includes('https://www.googletagmanager.com/gtag/js?id=G-0TEFG3XSN5'));
  assert.equal(await page.locator('script[src*="analytics-media.js"]').count(), 0, 'The homepage needs no demo module');
  await page.waitForFunction(() => window.dataLayer.some(row => row.event === 'protocodus.web_vital'));
  await page.evaluate(() => document.addEventListener('click', event => { if (event.target.closest('a')) event.preventDefault(); }));
  await page.locator('.p-maremba .store-link').click();
  rows = await events();
  assert.equal(rows.filter(row => row.event === 'protocodus.shop_click').length, 1);
  assert.equal(rows.find(row => row.event === 'protocodus.shop_click').analytics.product_id, 'maremba');
  assert.equal(rows.find(row => row.event === 'protocodus.shop_click').analytics.cta_id, 'product_maremba_shop');
  assert.equal(rows.find(row => row.event === 'protocodus.shop_click').analytics.cta_location, 'products');
  assert.equal(rows.find(row => row.event === 'protocodus.shop_click').analytics.action, 'open_shop');
  await page.waitForFunction(() => window.dataLayer.some(row => row.event === 'protocodus.view_item_list'));

  await page.goto(origin + '/product/maremba/?token=secret');
  await page.waitForFunction(() => window.protocodusAnalytics?.isEnabled());
  rows = await events();
  assert.equal(rows.filter(row => row.event === 'protocodus.view_item').length, 1);
  assert.equal(rows.find(row => row.event === 'protocodus.view_item').analytics.items[0].item_id, 'maremba');
  assert.ok(!JSON.stringify(rows).includes('secret'));
  await page.locator('a[href="#listen"]').first().click();
  rows = await events();
  assert.equal(rows.filter(row => row.event === 'protocodus.select_item').length, 0);
  assert.ok(rows.some(row => row.event === 'protocodus.navigation_click'));
  const listen = rows.find(row => row.event === 'protocodus.navigation_click').analytics;
  assert.equal(listen.cta_id, 'hero_listen');
  assert.equal(listen.cta_location, 'top', 'CTA placement records its source rather than the destination');
  assert.equal(listen.section_id, 'listen');
  await page.evaluate(() => document.addEventListener('click', event => { if (event.target.closest('a')) event.preventDefault(); }));
  await page.locator('[data-analytics-cta="support_email"]').click();
  rows = await events();
  const support = rows.filter(row => row.event === 'protocodus.contact_click');
  assert.equal(support.length, 1);
  assert.equal(support[0].analytics.cta_id, 'support_email');
  assert.equal(support[0].analytics.cta_location, 'support');
  assert.doesNotMatch(JSON.stringify(support), /@|mailto:|subject=/);

  await page.goto(origin + '/product/lamer/');
  await page.waitForFunction(() => window.protocodusAnalytics?.status().scripts.media === 'loaded');
  await page.locator('#lamer-video').evaluate(async video => { video.muted = true; await video.play(); });
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.3);
  await page.locator('#lamer-video').evaluate(video => video.pause());
  rows = await events();
  assert.equal(rows.filter(row => row.event === 'protocodus.video_start').length, 1);
  assert.equal(rows.filter(row => row.event === 'protocodus.video_pause').length, 1);
  assert.ok(rows.find(row => row.event === 'protocodus.video_pause').analytics.watched_seconds > 0, 'Pause reports actual watched duration');
  await page.locator('#lamer-video').evaluate(video => { video.currentTime = 72; });
  await page.waitForFunction(() => window.dataLayer.some(row => row.event === 'protocodus.video_seek'));
  assert.equal((await events()).filter(row => row.event === 'protocodus.video_progress').length, 0);
  for (const start of [0, 24, 48, 72]) await page.locator(`.lamer-chapters button[data-start="${start}"]`).click();
  await page.locator('.lamer-chapters button[data-start="24"]').focus();
  await page.keyboard.press('Enter');
  rows = await events();
  const chapters = rows.filter(row => row.event === 'protocodus.ui_action' && row.analytics.action === 'play_chapter');
  assert.equal(chapters.length, 5, 'Each pointer or keyboard chapter activation emits one CTA event');
  assert.deepEqual(chapters.map(row => row.analytics.chapter_seconds), [0, 24, 48, 72, 24]);
  assert.ok(chapters.every(row => row.analytics.product_id === 'lamer' && row.analytics.cta_location === 'demo'));

  const instruments = ['keyra', 'oregana', 'youknow', 'streng'];
  // Measure the route to a player separately from actually playing its first note.
  for (const from of ['/', '/fun/', ...instruments.map(id => '/product/' + id + '/')]) {
    await page.goto(origin + from);
    await page.waitForFunction(() => window.protocodusAnalytics?.isEnabled());
    await page.evaluate(() => document.addEventListener('click', event => {
      if (event.target.closest('a')) event.preventDefault();
    }));
    for (const id of instruments) {
      if (from.startsWith('/product/') && !from.endsWith('/' + id + '/')) continue;
      const placements = from === '/' ? ['product_' + id + '_play']
        : from === '/fun/' ? ['instrument_' + id] : ['hero_play', 'availability_play'];
      for (const cta of placements) {
        const link = page.locator('a[href="/fun/' + id + '/"][data-analytics-cta="' + cta + '"]');
        await link.click();
        const entry = (await events()).filter(row => row.analytics.action === 'play_instrument'
          && row.analytics.product_id === id && row.analytics.cta_id === cta);
        assert.equal(entry.length, 1, from + ' opens ' + id + ' via ' + cta);
        assert.equal(entry[0].event, 'protocodus.navigation_click');
      }
    }
    assert.ok(!(await events()).some(row => row.event === 'protocodus.instrument_play'));
  }
  for (const id of instruments) {
    await page.goto(origin + '/fun/' + id + '/');
    await page.waitForSelector(id === 'streng' ? '#piano [data-note]' : '#keyboard [data-note]');
    if (id === 'oregana') {
      await page.click('#audio-start');
      await page.waitForSelector('#audio-start[aria-pressed="true"]');
    }
    assert.ok(!(await events()).some(row => row.event === 'protocodus.instrument_play'), 'powering up is not playing');
    await page.keyboard.press(id === 'streng' ? 'KeyA' : 'KeyZ');
    await page.waitForFunction(() => window.protocodusAnalytics.status().events.instrument_play);
    await page.keyboard.press(id === 'streng' ? 'KeyS' : 'KeyX');
    const plays = (await events()).filter(row => row.event === 'protocodus.instrument_play');
    assert.deepEqual(plays.map(row => row.analytics), [{ page_type: 'instrument', page_path: '/fun/' + id + '/', product_id: id }]);
    assert.equal(await page.evaluate(() => window.dataLayer.filter(row => row[0] === 'event' && row[1] === 'instrument_play').length), 1);
  }

  // Hearing the recording by itself must not count as playing the synthesizer.
  await page.goto(origin + '/fun/streng/#mic-cellos-live');
  // A fragment change alone preserves the previous performance and its data layer.
  await page.reload();
  await page.waitForSelector('#rack[data-ready="true"]');
  await page.click('#real');
  await page.click('#play');
  await page.waitForFunction(() => parseFloat(document.querySelector('#time').innerText) >= 0.4);
  assert.ok(!(await events()).some(row => row.event === 'protocodus.instrument_play'));
  await page.click('#model');
  await page.waitForFunction(() => window.protocodusAnalytics.status().events.instrument_play);
  await page.click('#play');
  await page.evaluate(() => document.addEventListener('click', event => {
    if (event.target.closest('a[download]')) event.preventDefault();
  }));
  await page.locator('#downloads summary').click();
  for (const id of ['instrument_take', 'instrument_performances']) {
    await page.locator('[data-analytics-cta="' + id + '"]').click();
    const downloads = (await events()).filter(row => row.analytics.cta_id === id);
    assert.equal(downloads.length, 1, id);
    assert.equal(downloads[0].event, 'protocodus.file_download');
    assert.equal(downloads[0].analytics.product_id, 'streng');
    assert.equal(downloads[0].analytics.file_extension, 'zip');
  }
  assert.equal((await events()).filter(row => row.event === 'protocodus.instrument_play').length, 1);

  await page.goto(origin + '/fun/puzzles/?game=zipper#medium-analytics-private-seed');
  await page.waitForFunction(() => window.protocodusAnalytics?.isEnabled());
  // Finish this game's imports before installing the empty script routes below.
  await page.waitForFunction(() => {
    const ready = document.body.classList.contains('ready') &&
      typeof document.querySelector('#stage')?.puzzleTest?.cellPoint === 'function';
    const unavailable = document.querySelector('[data-loading].failed [data-loading-text]');
    return ready || unavailable?.textContent ===
      'Zipper needs WebGL 2, which this browser or device does not provide.';
  }, null, { timeout: 60000 });
  rows = await events();
  assert.equal(rows.find(row => row.event === 'protocodus.page_view').analytics.game_name, 'zipper');
  assert.ok(!JSON.stringify(rows).includes('analytics-private-seed'));
  assert.equal(rows.filter(row => row.event === 'protocodus.game_start').length, 0, 'Opening the game is not an attempt');
  if (await page.locator('body.ready').count()) {
    if (await page.locator('[data-dialog="help"][open]').count()) await page.keyboard.press('Escape');
    for (const arrow of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) await page.locator('#stage').press(arrow);
    const starts = (await events()).filter(row => row.event === 'protocodus.game_start');
    assert.deepEqual(starts.map(row => row.analytics.game_name), ['zipper']);
    assert.doesNotMatch(JSON.stringify(starts), /analytics-private-seed/);
  }

  // Verify direct entry into every public HTML page, including future pages.
  // Their game engines have independent lifecycle tests; this loop isolates the
  // shared analytics boot sequence from expensive terrain/model loading.
  await page.route(url => url.pathname.startsWith('/fun/') && url.pathname.endsWith('.js'),
    route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  const files = await readdir(root, { recursive: true });
  const pages = files.filter(file => file.endsWith('.html') && !file.split(sep).some(part =>
    part.startsWith('.') || ['assets', 'tests', 'docs', 'tools', 'node_modules', 'work'].includes(part)));
  assert.ok(pages.length >= 18);
  for (const file of pages) {
    await page.goto(origin + '/' + file.replaceAll(sep, '/'));
    await page.waitForFunction(() => {
      const status = window.protocodusAnalytics?.status();
      return status?.scripts.ga4 === 'loaded' && status.scripts.gtm === 'loaded' && status.scripts.performance === 'loaded';
    });
    const status = await page.evaluate(() => window.protocodusAnalytics.status());
    assert.equal(status.enabled, true, file);
    assert.equal(status.events.page_view, 1, `${file}: exactly one page view`);
    assert.equal(status.measurementId, 'G-0TEFG3XSN5', file);
    assert.equal(status.tagManagerId, 'GTM-TZZVDH4B', file);
    const activity = /^fun\/([^/]+)\/index\.html$/.exec(file.replaceAll(sep, '/'))?.[1];
    if (activity && !instruments.includes(activity)) {
      assert.equal(status.page.page_type, 'game', file);
      assert.equal(status.page.game_name, activity === 'puzzles' ? 'zipper' : activity, file);
      assert.equal(status.events.game_start, undefined, 'opening a game is not a play attempt');
      if (activity === 'rally') {
        await page.locator('[data-mode="daily"]').click();
        const daily = (await events()).filter(row => row.analytics.cta_id === 'hud_mode_daily');
        assert.equal(daily.length, 1);
        assert.equal(daily[0].analytics.game_name, 'rally');
        assert.equal(daily[0].event, 'protocodus.ui_action');
      }
    }
    const tools = ['podcare', 'stemmer', 'samplay', 'samplibro'];
    const tool = status.page.product_id;
    if (tools.includes(tool)) {
      assert.equal(status.events.view_item, 1, tool);
      await page.evaluate(() => document.addEventListener('click', event => {
        if (event.target.closest('a')) event.preventDefault();
      }));
      const bar = page.locator('footer .tool-bar');
      const related = bar.getByRole('navigation', { name: 'Try also' });
      const coffee = bar.locator('[data-analytics-action="open_support"]');
      const [button, nav] = await Promise.all([coffee.boundingBox(), related.boundingBox()]);
      assert.ok(button.y + button.height <= nav.y, `${tool} shows related tools below the coffee link`);
      await coffee.click();
      const support = (await events()).filter(row => row.analytics.action === 'open_support');
      assert.equal(support.length, 1, tool);
      assert.equal(support[0].event, 'protocodus.outbound_click');
      assert.equal(support[0].analytics.cta_location, 'footer');
      assert.equal(support[0].analytics.product_id, tool);
      const links = related.locator('a');
      assert.equal(await links.count(), 3);
      for (const target of tools.filter(id => id !== tool)) {
        const cta = 'try_' + target;
        await related.locator('[data-analytics-cta="' + cta + '"]').click();
        const matches = (await events()).filter(row => row.analytics.cta_id === cta);
        assert.equal(matches.length, 1, cta);
        assert.equal(matches[0].event, 'protocodus.select_item');
        assert.equal(matches[0].analytics.product_id, target);
        assert.equal(matches[0].analytics.cta_location, 'footer');
      }
      if (tool === 'samplibro') {
        for (const extension of ['appimage', 'deb', 'rpm']) {
          const cta = 'download_linux_' + extension;
          await page.locator('[data-analytics-cta="' + cta + '"]').click();
          const matches = (await events()).filter(row => row.analytics.cta_id === cta);
          assert.equal(matches.length, 1, cta);
          assert.equal(matches[0].event, 'protocodus.file_download');
          assert.equal(matches[0].analytics.file_extension, extension);
        }
      }
    }
    const demos = await page.locator('video, audio, iframe.youtube-player').count();
    if (demos) {
      await page.waitForFunction(() => window.protocodusAnalytics.status().scripts.media === 'loaded');
    } else assert.equal(status.scripts.media, undefined, `${file}: no unnecessary media module`);
    assert.equal(await page.locator('script[src*="/assets/js/analytics.js"]').count(), 1, file);
    assert.equal(await page.locator('script[src*="analytics-performance.js"]').count(), 1, file);
  }
  assert.deepEqual(failures, []);
  console.log(`Browser analytics passed: all ${pages.length} public pages, centralized/conditional loaders, diagnostics, Web Vitals, product/shop/navigation events, native playback/seek/coverage and game-page privacy.`);
} finally { await browser?.close(); await new Promise(done => server.close(done)); }
