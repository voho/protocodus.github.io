// Unit checks for Batch 4 platform improvements:
// assets/js/samplibro.js, scripts/samplay-model.mjs, scripts/stemmer-model.mjs,
// assets/css/premium.css, and assets/css/home.css.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

function makeRow() {
  const classes = new Set();
  const count = { textContent: '' };
  return {
    count,
    classList: {
      toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)),
      has: (n) => classes.has(n),
    },
    querySelector: (s) => (s === 'span' ? count : null),
  };
}

function runSamplibro({
  hasBuy = true,
  hasDownloadGrid = true,
  hasAbortTimeout = true,
  fetchImpl,
}) {
  const rows = [makeRow(), makeRow(), makeRow()];
  const buy = hasBuy ? { href: 'https://protocodus.gumroad.com/l/samplibro', textContent: '' } : null;
  const status = { textContent: '' };
  const downloadGrid = hasDownloadGrid ? { hidden: true } : null;
  const osDownload = { hidden: true };
  const freeReleases = { hidden: false };
  const docListeners = new Map();
  const winListeners = new Map();
  let intervalId = 0;
  let cleared = 0;
  let fetchCount = 0;

  const doc = {
    hidden: false,
    querySelectorAll: (sel) => (sel === '.launch-prices li' ? rows : []),
    querySelector: (sel) => ({
      '[data-analytics-cta="editions_buy"]': buy,
      '#sale-status': status,
      '.samplibro-download-grid': downloadGrid,
      '[data-os-download]': osDownload,
      '[data-analytics-cta="free_releases"]': freeReleases,
    }[sel] ?? null),
    addEventListener: (t, fn) => docListeners.set(t, [...(docListeners.get(t) || []), fn]),
  };
  const win = {
    addEventListener: (t, fn) => winListeners.set(t, [...(winListeners.get(t) || []), fn]),
  };
  const fakeAbortSignal = hasAbortTimeout ? { timeout: () => undefined } : {};
  const fakeFetch = (...args) => {
    fetchCount++;
    return fetchImpl(...args);
  };
  const srcPromise = readFile(new URL('../assets/js/samplibro.js', import.meta.url), 'utf8');
  return srcPromise.then((src) => {
    runInNewContext(src, {
      document: doc,
      window: win,
      URL,
      fetch: fakeFetch,
      AbortSignal: fakeAbortSignal,
      AbortController,
      setInterval: () => ++intervalId,
      clearInterval: () => cleared++,
      setTimeout,
      clearTimeout,
    });
    return {
      rows, buy, status, downloadGrid, osDownload, freeReleases,
      doc, win, docListeners, winListeners,
      get fetchCount() { return fetchCount; },
      get intervalId() { return intervalId; },
      get cleared() { return cleared; },
    };
  });
}

// 1. Unlimited tier (left: null) renders "Available", never "null left", and is selected when launch tiers sell out.
{
  const app = await runSamplibro({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        downloads: true,
        inventory: {
          published: true,
          offers: [
            { id: 'o29', price: 29, left: 0 },
            { id: 'o59', price: 59, left: 0 },
            { id: 'o79', price: 79, left: null },
          ],
        },
      }),
    }),
  });
  await new Promise(r => setImmediate(r));
  assert.equal(app.rows[0].count.textContent, 'Sold out');
  assert.equal(app.rows[0].classList.has('sold-out'), true);
  assert.equal(app.rows[1].count.textContent, 'Sold out');
  assert.equal(app.rows[2].count.textContent, 'Available', 'unlimited tier never prints "null left"');
  assert.equal(app.rows[2].classList.has('current-price'), true);
  assert.equal(app.buy.textContent, 'Buy Premium · $79 ↗');
  assert.equal(new URL(app.buy.href).searchParams.get('option'), 'o79');
  assert.equal(app.downloadGrid.hidden, false);
  assert.equal(app.osDownload.hidden, false);
  assert.equal(app.freeReleases.hidden, true);

  // pagehide clears polling interval; normal pageshow (persisted=false) does NOT duplicate fetch;
  // bfcache pageshow (persisted=true) refreshes and restarts polling.
  for (const fn of app.winListeners.get('pagehide') || []) fn();
  assert.equal(app.cleared, 1, 'pagehide clears polling timer');
  const beforePageShow = app.fetchCount;
  for (const fn of app.winListeners.get('pageshow') || []) fn({ persisted: false });
  await new Promise(r => setImmediate(r));
  assert.equal(app.fetchCount, beforePageShow, 'non-persisted pageshow does not duplicate fetch');
  assert.equal(app.intervalId, 2, 'pageshow restarts polling timer');
  for (const fn of app.winListeners.get('pageshow') || []) fn({ persisted: true });
  await new Promise(r => setImmediate(r));
  assert.equal(app.fetchCount, beforePageShow + 1, 'bfcache pageshow refreshes');
}

// 2. Missing download grid must NOT overwrite valid inventory back to null.
{
  const app = await runSamplibro({
    hasDownloadGrid: false,
    hasAbortTimeout: false, // also exercises Safari <16 AbortController fallback
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        downloads: false,
        inventory: {
          published: false,
          offers: [
            { id: 'o29', price: 29, left: 5 },
            { id: 'o59', price: 59, left: 90 },
            { id: 'o79', price: 79, left: null },
          ],
        },
      }),
    }),
  });
  await new Promise(r => setImmediate(r));
  assert.equal(app.rows[0].count.textContent, '5 left');
  assert.equal(app.status.textContent, 'Sales haven’t opened yet.');
  assert.equal(app.osDownload.hidden, true);
  assert.equal(app.freeReleases.hidden, false);
}

// 3. Missing buy button exits cleanly without throwing or fetching.
{
  const app = await runSamplibro({ hasBuy: false, fetchImpl: async () => { throw new Error('must not fetch'); } });
  assert.equal(app.fetchCount, 0);
}

// 4. Overlapping visibilitychange while fetch is in flight is deduplicated.
{
  let resolveFetch;
  const app = await runSamplibro({
    fetchImpl: () => new Promise(r => { resolveFetch = r; }),
  });
  assert.equal(app.fetchCount, 1);
  for (const fn of app.docListeners.get('visibilitychange') || []) fn();
  assert.equal(app.fetchCount, 1, 'in-flight guard blocks duplicate overlapping fetch');
  resolveFetch({ ok: false });
  await new Promise(r => setImmediate(r));
  assert.equal(app.status.textContent, 'Check Gumroad for current availability.');
}

// 4b. Stalled response.json() body times out and clears inFlight so later refresh works.
{
  let call = 0;
  let abortTimerFn = null;
  let clearedTimers = 0;
  const savedSetTimeout = globalThis.setTimeout;
  const savedClearTimeout = globalThis.clearTimeout;
  let app;
  const doc = {
    hidden: false,
    querySelectorAll: () => [makeRow(), makeRow(), makeRow()],
    querySelector: (sel) => ({
      '[data-analytics-cta="editions_buy"]': { href: 'https://protocodus.gumroad.com/l/samplibro', textContent: '' },
      '#sale-status': { textContent: '' },
      '.samplibro-download-grid': { hidden: true },
      '[data-os-download]': { hidden: true },
      '[data-analytics-cta="free_releases"]': { hidden: false },
    }[sel] ?? null),
    addEventListener: (t, fn) => { if (t === 'visibilitychange') app.onVis = fn; },
  };
  const src = await readFile(new URL('../assets/js/samplibro.js', import.meta.url), 'utf8');
  app = { onVis: null };
  runInNewContext(src, {
    document: doc,
    window: { addEventListener() {} },
    URL,
    AbortController,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn) => { abortTimerFn = fn; return 99; },
    clearTimeout: (id) => { if (id === 99) clearedTimers++; },
    fetch: (_url, { signal }) => {
      call++;
      if (call === 1) {
        return Promise.resolve({
          ok: true,
          json: () => new Promise((_res, rej) => {
            signal.addEventListener('abort', () => rej(new Error('aborted body')));
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ downloads: true, inventory: { published: true, offers: [] } }),
      });
    },
  });
  await new Promise(r => setImmediate(r));
  assert.equal(clearedTimers, 0, 'timeout remains active during response.json() body read');
  abortTimerFn();
  await new Promise(r => setImmediate(r));
  assert.equal(clearedTimers, 1, 'timeout cleared after body abort settles');
  app.onVis();
  await new Promise(r => setImmediate(r));
  assert.equal(call, 2, 'inFlight cleared after stalled body timeout so next refresh runs');
  globalThis.setTimeout = savedSetTimeout;
  globalThis.clearTimeout = savedClearTimeout;
}

// 5. Model packaging scripts validate CLI args & inputs (stderr verified) before touching model dirs.
{
  const scriptChecks = [
    ['../scripts/samplay-model.mjs', [], /Usage:/],
    ['../scripts/samplay-model.mjs', ['/nonexistent-export-dir', '/nonexistent-tok.json'], /Missing required input:/],
    ['../scripts/stemmer-model.mjs', [], /Usage:/],
    ['../scripts/stemmer-model.mjs', ['/nonexistent-export-dir', '/nonexistent-ort-dir'], /Missing required input:/],
  ];
  for (const [rel, args, expectedErr] of scriptChecks) {
    const absScript = fileURLToPath(new URL(rel, import.meta.url));
    let stderr = '';
    let failed = false;
    try {
      execFileSync(process.execPath, [absScript, ...args], { stdio: 'pipe', encoding: 'utf8' });
    } catch (err) {
      failed = err.status !== 0;
      stderr = String(err.stderr || '');
    }
    assert.ok(failed, `${rel} ${args.join(' ')} must exit non-zero`);
    assert.match(stderr, expectedErr, `${rel} stderr must match ${expectedErr}`);
  }
}

// 6. CSS invariants: balanced braces, hover media guards, containment.
{
  for (const cssPath of ['../assets/css/premium.css', '../assets/css/home.css']) {
    const css = await readFile(new URL(cssPath, import.meta.url), 'utf8');
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      assert.ok(depth >= 0, `${cssPath} balanced braces`);
    }
    assert.equal(depth, 0, `${cssPath} balanced braces at EOF`);
    assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/, `${cssPath} guards hover for touch`);
  }
}

console.log('platform-samplibro-check: ALL PASS');
