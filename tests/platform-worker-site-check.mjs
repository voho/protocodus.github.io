// Unit and benchmark checks for Batch 2 platform improvements:
// worker/samplibro.mjs, assets/js/main.js, assets/js/analytics.js,
// product/bloomer/demos.{js,css}, assets/css/{style,news,samplibro}.css,
// and image dimensions on home/bloomer/samplibro pages.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { runInNewContext } from 'node:vm';

import worker, { canonicalRedirect, readOffers } from '../worker/samplibro.mjs';

// 1. canonicalRedirect rejects lookalike suffix domains while preserving valid redirects.
{
  const cases = [
    ['https://protocodus.cz/product/?a=1', null],
    ['http://protocodus.cz/product/?a=1', 'https://protocodus.cz/product/?a=1'],
    ['https://www.protocodus.cz/fun/', 'https://protocodus.cz/fun/'],
    ['http://sub.protocodus.cz/news/?p=1', 'https://protocodus.cz/news/?p=1'],
    ['https://evilprotocodus.cz/', null],
    ['http://not-protocodus.cz/foo', null],
    ['http://protocodus.cz.evil.example/', null],
    ['http://localhost:8787/', null],
    ['https://preview.workers.dev/', null],
  ];
  for (const [from, expected] of cases) {
    assert.equal(canonicalRedirect(new URL(from)), expected, from);
  }
}

// 2. readOffers single-pass HTML entity decoding and malformed input guards.
{
  const baseProduct = (options, extra = {}) => ({
    long_url: 'https://protocodus.gumroad.com/l/samplibro',
    currency_code: 'usd',
    price_cents: 0,
    is_published: true,
    name: "samplibro & 'friends' <alpha> &quot;raw&quot;",
    options,
    ...extra,
  });
  const encodeAttr = (obj) => JSON.stringify({ props: { product: obj } })
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  const opts = [
    { id: 'a', name: 'Premium', price_difference_cents: 2900, quantity_left: 5 },
    { id: 'b', name: 'Premium', price_difference_cents: 5900, quantity_left: 90 },
    { id: 'c', name: 'Premium', price_difference_cents: 7900, quantity_left: null },
  ];
  const html = `<div data-page="${encodeAttr(baseProduct(opts))}"></div>`;
  assert.deepEqual(readOffers(html), {
    published: true,
    offers: [
      { id: 'a', price: 29, left: 5 },
      { id: 'b', price: 59, left: 90 },
      { id: 'c', price: 79, left: null },
    ],
  });
  // Non-string / missing props / non-array options must throw cleanly.
  assert.throws(() => readOffers(null));
  assert.throws(() => readOffers('<div data-page="{}"></div>'));
  assert.throws(() => readOffers(`<div data-page="${encodeAttr(baseProduct('bad'))}"></div>`));
  // Single-pass decoding must NOT turn "&amp;quot;" into unescaped quote inside JSON string.
  const doubleEncoded = `<div data-page="${encodeAttr({ ...baseProduct(opts), note: '&quot;' })}"></div>`;
  assert.equal(readOffers(doubleEncoded).offers.length, 3);
}

// 3. demoAudio: HEAD support, RFC 9110 weak ETag rejection in If-Range, bounds & empty files.
{
  const demoUrl = 'https://protocodus.cz/product/bloomer/audio/night-garden.mp3';
  const mkEnv = (body, extraHeaders = {}) => ({
    ASSETS: {
      fetch: () => new Response(body, {
        headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(body.length), ...extraHeaders },
      }),
    },
  });

  // Strong ETag matches If-Range -> 206; weak ETag MUST NOT match If-Range -> 200.
  const strongEnv = mkEnv('0123456789', { ETag: '"strong-1"' });
  const rStrong = await worker.fetch(new Request(demoUrl, {
    headers: { Range: 'bytes=2-5', 'If-Range': '"strong-1"' },
  }), strongEnv);
  assert.equal(rStrong.status, 206);
  assert.equal(await rStrong.text(), '2345');

  const weakEnv = mkEnv('0123456789', { ETag: 'W/"weak-1"' });
  const rWeak = await worker.fetch(new Request(demoUrl, {
    headers: { Range: 'bytes=2-5', 'If-Range': 'W/"weak-1"' },
  }), weakEnv);
  assert.equal(rWeak.status, 200, 'weak ETag must not satisfy If-Range');
  assert.equal(rWeak.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(await rWeak.text(), '0123456789');

  // RFC 9110 §14.2: HEAD ignores Range and returns 200 with full representation metadata.
  const headEnv = {
    ASSETS: {
      fetch: () => new Response(null, {
        headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '10', ETag: '"strong-1"' },
      }),
    },
  };
  const rHeadWithRange = await worker.fetch(new Request(demoUrl, {
    method: 'HEAD',
    headers: { Range: 'bytes=3-6' },
  }), headEnv);
  assert.equal(rHeadWithRange.status, 200);
  assert.equal(rHeadWithRange.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(rHeadWithRange.headers.get('Content-Length'), '10');
  assert.equal(rHeadWithRange.headers.get('Content-Range'), null);
  assert.equal(await rHeadWithRange.text(), '');

  const rHead200 = await worker.fetch(new Request(demoUrl, { method: 'HEAD' }), headEnv);
  assert.equal(rHead200.status, 200);
  assert.equal(rHead200.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(await rHead200.text(), '');

  // RFC 9110 §14.1.2: huge end and huge suffix clamp to full representation (206).
  for (const clampRange of ['bytes=0-9223372036854775807', 'bytes=-99999999999999999999']) {
    const r = await worker.fetch(new Request(demoUrl, { headers: { Range: clampRange } }), strongEnv);
    assert.equal(r.status, 206, `expected 206 clamp for ${clampRange}`);
    assert.equal(r.headers.get('Content-Range'), 'bytes 0-9/10');
    assert.equal(r.headers.get('Content-Length'), '10');
    assert.equal(await r.text(), '0123456789');
  }

  // Suffix 0, empty file, inverted range, and huge integer offset -> 416 with Accept-Ranges + ETag.
  for (const badRange of ['bytes=-0', 'bytes=6-3', 'bytes=999999999999999999999999-']) {
    const r = await worker.fetch(new Request(demoUrl, { headers: { Range: badRange } }), strongEnv);
    assert.equal(r.status, 416, `expected 416 for ${badRange}`);
    assert.equal(r.headers.get('Content-Range'), 'bytes */10');
    assert.equal(r.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(r.headers.get('ETag'), '"strong-1"');
  }
  const emptyRes = await worker.fetch(new Request(demoUrl, { headers: { Range: 'bytes=0-' } }), mkEnv(''));
  assert.equal(emptyRes.status, 416);
  assert.equal(emptyRes.headers.get('Content-Range'), 'bytes */0');

  // Malformed Range header returns full 200 with Accept-Ranges.
  const badSyntax = await worker.fetch(new Request(demoUrl, { headers: { Range: 'bytes=abc' } }), strongEnv);
  assert.equal(badSyntax.status, 200);
  assert.equal(badSyntax.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(await badSyntax.text(), '0123456789');

  // /api/samplibro: Allow header on 405, HEAD support, degraded vs healthy Cache-Control, non-array assets.
  const savedFetch = globalThis.fetch;
  try {
    const apiUrl = 'https://protocodus.cz/api/samplibro';
    const postRes = await worker.fetch(new Request(apiUrl, { method: 'POST' }), strongEnv);
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers.get('Allow'), 'GET, HEAD');

    globalThis.fetch = async (url) => {
      if (String(url).includes('api.github.com')) return new Response(JSON.stringify({ assets: 'not-array' }));
      return new Response('<html></html>');
    };
    const degraded = await worker.fetch(new Request(apiUrl), strongEnv);
    assert.equal(degraded.status, 200);
    assert.equal(degraded.headers.get('Cache-Control'), 'public, max-age=5');
    assert.deepEqual(await degraded.json(), { inventory: null, downloads: false });

    const headApi = await worker.fetch(new Request(apiUrl, { method: 'HEAD' }), strongEnv);
    assert.equal(headApi.status, 200);
    assert.equal(headApi.headers.get('Cache-Control'), 'public, max-age=5');
    assert.equal(headApi.headers.get('Content-Type'), 'application/json');
    assert.equal(await headApi.text(), '');

    const validOffersHtml = `<div data-page="${JSON.stringify({
      props: {
        product: {
          long_url: 'https://protocodus.gumroad.com/l/samplibro',
          currency_code: 'usd',
          price_cents: 0,
          is_published: true,
          options: [
            { id: 'a', name: 'Premium', price_difference_cents: 2900, quantity_left: 2 },
            { id: 'b', name: 'Premium', price_difference_cents: 5900, quantity_left: 50 },
            { id: 'c', name: 'Premium', price_difference_cents: 7900, quantity_left: null },
          ],
        },
      },
    }).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"></div>`;
    const allFiles = ['macos.dmg', 'windows-setup.exe', 'linux.AppImage', 'linux.deb', 'linux.rpm']
      .map(f => ({ name: 'samplibro-' + f }));
    globalThis.fetch = async (url) => {
      if (String(url).includes('api.github.com')) return new Response(JSON.stringify({ assets: allFiles }));
      return new Response(validOffersHtml);
    };
    const healthy = await worker.fetch(new Request(apiUrl), strongEnv);
    assert.equal(healthy.headers.get('Cache-Control'), 'public, max-age=30, stale-while-revalidate=60');
    const json = await healthy.json();
    assert.equal(json.downloads, true);
    assert.equal(json.inventory.offers.length, 3);
  } finally {
    globalThis.fetch = savedFetch;
  }
}

// 4. main.js: horizontal resize does NOT rebuild nav spy; Life pauses off-screen + benchmark.
{
  const src = await readFile(new URL('../assets/js/main.js', import.meta.url), 'utf8');
  // Test 4a: nav spy resize behavior.
  const section = Object.assign(new EventTarget(), {
    classList: { add() {}, toggle() {}, contains: () => false },
    getAttribute: () => null,
    setAttribute() {},
    hasAttribute: () => false,
    removeAttribute() {},
  });
  const link = Object.assign(new EventTarget(), {
    classList: { add() {}, toggle() {}, contains: () => false },
    getAttribute: (n) => (n === 'href' ? '#top' : null),
    setAttribute() {},
    removeAttribute() {},
  });
  const navObservers = [];
  class NavIO {
    constructor(cb, opts) { this.cb = cb; this.opts = opts; this.disconnected = false; navObservers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  const navWin = Object.assign(new EventTarget(), {
    innerWidth: 1200,
    innerHeight: 800,
    IntersectionObserver: NavIO,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  });
  const navDoc = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { classList: { add() {} }, style: {} },
    body: { classList: { contains: () => false }, style: {} },
    getElementById: () => null,
    querySelector: (s) => (s === '#top' ? section : null),
    querySelectorAll: (s) => (s.includes('.nav-link') ? [link] : []),
  });
  runInNewContext(src, {
    window: navWin,
    document: navDoc,
    IntersectionObserver: NavIO,
    requestAnimationFrame: (cb) => cb(),
  });
  assert.equal(navObservers.length, 1);
  navWin.innerWidth = 1000; // horizontal-only resize
  navWin.dispatchEvent(new Event('resize'));
  assert.equal(navObservers.length, 1, 'horizontal resize reuses IntersectionObserver');
  assert.equal(navObservers[0].disconnected, false);
  navWin.innerHeight = 950; // vertical resize
  navWin.dispatchEvent(new Event('resize'));
  assert.equal(navObservers.length, 2, 'vertical resize rebuilds IntersectionObserver');
  assert.equal(navObservers[0].disconnected, true);

  // Test 4c: ChromeOS (CrOS) keeps generic release page instead of Linux AppImage;
  // mobile-menu Tab trap from outside focus lands cleanly on first/last control.
  const dlLink = {
    href: 'https://github.com/protocodus/samplibro-public/releases/latest',
    span: { textContent: 'Download free' },
    querySelector() { return this.span; },
  };
  const crosWin = Object.assign(new EventTarget(), {
    innerWidth: 1280,
    innerHeight: 800,
    navigator: { platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)', maxTouchPoints: 0 },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  });
  const menuLinkA = Object.assign(new EventTarget(), { getAttribute: () => '#a', focus() { crosDoc.activeElement = this; } });
  const menuLinkB = Object.assign(new EventTarget(), { getAttribute: () => '#b', focus() { crosDoc.activeElement = this; } });
  const menuToggle = Object.assign(new EventTarget(), { setAttribute() {}, focus() { crosDoc.activeElement = this; } });
  const menuEl = Object.assign(new EventTarget(), {
    hidden: false,
    contains: (el) => el === menuLinkA || el === menuLinkB,
    querySelectorAll: () => [menuLinkA, menuLinkB],
  });
  const crosDoc = Object.assign(new EventTarget(), {
    hidden: false,
    activeElement: { id: 'outside' },
    documentElement: { classList: { add() {} }, style: {} },
    body: { classList: { contains: () => false }, style: {} },
    getElementById: (id) => (id === 'mobile-menu' ? menuEl : null),
    querySelector: (s) => (s === '.menu-toggle' ? menuToggle : null),
    querySelectorAll: (s) => (s === 'a[data-os-download]' ? [dlLink] : []),
  });
  runInNewContext(src, { window: crosWin, document: crosDoc, requestAnimationFrame: (cb) => cb() });
  assert.equal(dlLink.href, 'https://github.com/protocodus/samplibro-public/releases/latest', 'ChromeOS keeps release page');
  assert.equal(dlLink.span.textContent, 'Download free');
  const shiftTab = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey: true });
  crosDoc.dispatchEvent(shiftTab);
  assert.equal(crosDoc.activeElement, menuLinkB, 'Shift+Tab from outside lands on last menu link');
  crosDoc.activeElement = { id: 'outside' };
  const fwdTab = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey: false });
  crosDoc.dispatchEvent(fwdTab);
  assert.equal(crosDoc.activeElement, menuToggle, 'Tab from outside lands on toggle');

  // Test 4b: Life pauses when scrolled out of view + step/draw benchmark.
  let rafCb = null;
  let rafQueued = 0;
  let drawCalls = 0;
  let lifeIO = null;
  class LifeIO {
    constructor(cb) { this.cb = cb; lifeIO = this; }
    observe() {}
  }
  class ResizeObserver {
    constructor(cb) { this.cb = cb; }
    observe() {}
  }
  const lifeWin = Object.assign(new EventTarget(), {
    innerWidth: 1440,
    innerHeight: 540,
    devicePixelRatio: 2,
    ResizeObserver,
    IntersectionObserver: LifeIO,
    requestIdleCallback: (cb) => cb(),
    matchMedia: () => ({ matches: false }),
  });
  const lifeCtx = {
    scale() {}, translate() {}, strokeRect() {}, fillRect() {}, setTransform() {},
    save() {}, restore() {}, clearRect() {},
    drawImage() { drawCalls++; },
  };
  const lifeDoc = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { classList: { add() {} } },
    body: { classList: { contains: (n) => n === 'studio-page' }, prepend() {} },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      width: 300, height: 150, clientWidth: 1440, clientHeight: 540,
      setAttribute() {}, getContext: () => lifeCtx,
    }),
  });
  runInNewContext(src, {
    window: lifeWin,
    document: lifeDoc,
    ResizeObserver,
    IntersectionObserver: LifeIO,
    requestIdleCallback: (cb) => cb(),
    requestAnimationFrame: (cb) => { rafCb = cb; rafQueued++; },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  });
  assert.ok(lifeIO, 'Life attaches viewport IntersectionObserver');
  let now = 1000;
  for (let i = 0; i < 10; i++) { now += 700; rafCb(now); }
  const s0 = performance.now();
  for (let i = 0; i < 40; i++) { now += 700; rafCb(now); }
  const s1 = performance.now();
  drawCalls = 0;
  const d0 = performance.now();
  for (let i = 0; i < 200; i++) { now += 16; rafCb(now); }
  const d1 = performance.now();

  const beforeOffscreen = rafQueued;
  lifeIO.cb([{ isIntersecting: false }]);
  rafCb(now + 16);
  assert.equal(rafQueued, beforeOffscreen, 'off-screen Life stops scheduling rAF');
  // Queued entries [false, true] must use the latest record (true) and wake rAF.
  lifeIO.cb([{ isIntersecting: false }, { isIntersecting: true }]);
  assert.equal(rafQueued, beforeOffscreen + 1, 'latest IO entry wakes rAF');

  console.log(
    `Life bench: 40x step+draw=${(s1 - s0).toFixed(2)} ms | 200x draw=${(d1 - d0).toFixed(2)} ms | draws=${drawCalls}`,
  );
}

// 5. analytics.js: scroll listener removed at 100%, engagement timer cleared after 600s.
{
  const src = await readFile(new URL('../assets/js/analytics.js', import.meta.url), 'utf8');
  let intervalFn = null;
  let clearedIntervals = 0;
  let scrollRemoved = 0;
  let fakeNow = 0;
  const rafQueue = [];
  const winListeners = new Map();
  const docListeners = new Map();
  let observerDisconnected = 0;
  let ioCallback = null;
  const badCard = {
    matches: (s) => s === 'a' || s === '.product-card',
    href: 'http://[invalid',
    className: '',
    closest: () => null,
    querySelector: () => null,
  };
  const secondCard = {
    matches: (s) => s === 'section[id], footer[id]',
    id: 'contact',
    closest: () => null,
    querySelector: () => null,
  };
  const win = {
    location: { href: 'https://protocodus.cz/', hostname: 'protocodus.cz', protocol: 'https:', pathname: '/', origin: 'https://protocodus.cz' },
    innerHeight: 500,
    scrollY: 0,
    dataLayer: [],
    performance: { now: () => fakeNow },
    IntersectionObserver: class IO {
      constructor(cb) { ioCallback = cb; }
      observe() {}
      unobserve() {}
      disconnect() { observerDisconnected++; }
    },
    requestAnimationFrame: (cb) => rafQueue.push(cb),
    setInterval: (fn) => { intervalFn = fn; return 42; },
    clearInterval: (id) => { if (id === 42) clearedIntervals++; },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'scroll') scrollRemoved++;
      const list = winListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent() {},
    CustomEvent: class CustomEvent { constructor(t) { this.type = t; } },
  };
  const doc = {
    hidden: false,
    title: 'Protocodus',
    referrer: '',
    currentScript: { src: 'https://protocodus.cz/assets/js/analytics.js' },
    head: { appendChild() {} },
    documentElement: { scrollHeight: 1500 },
    createElement: () => ({ addEventListener() {}, set src(v) { this._src = v; }, async: false }),
    querySelector: () => null,
    querySelectorAll: (s) => (s.includes('.product-card') ? [badCard, secondCard] : []),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };
  runInNewContext(src, {
    window: win,
    document: doc,
    location: win.location,
    performance: win.performance,
    IntersectionObserver: win.IntersectionObserver,
    URL,
    CustomEvent: win.CustomEvent,
    navigator: {},
  });
  // Multiple scroll events inside one frame coalesce to a single rAF check.
  win.scrollY = 1000;
  for (const fn of winListeners.get('scroll') || []) { fn(); fn(); fn(); }
  assert.equal(rafQueue.length, 1, 'scroll events coalesced into 1 rAF');
  rafQueue.shift()();
  assert.equal(scrollRemoved, 1, 'scroll listener removed after reaching 100%');
  assert.equal(clearedIntervals, 0);
  fakeNow = 601_000;
  intervalFn();
  assert.equal(clearedIntervals, 1, 'engagement interval cleared after 600s milestone');

  // Malformed card href in IntersectionObserver must not throw, and observer disconnects only after ALL targets are seen.
  assert.doesNotThrow(() => ioCallback([{ isIntersecting: true, target: badCard }]));
  assert.equal(observerDisconnected, 0, 'IO stays active while second target remains unobserved');
  ioCallback([{ isIntersecting: true, target: secondCard }]);
  assert.equal(observerDisconnected, 1, 'IO disconnects once all observed targets are seen');

  // aria-disabled button & change control ignored; non-Element text-node target handled cleanly.
  const eventsBefore = win.dataLayer.length;
  const ariaDisabledBtn = {
    disabled: false,
    dataset: { analyticsCta: 'demo' },
    hasAttribute: (k) => k === 'data-analytics-cta',
    getAttribute: (k) => (k === 'aria-disabled' ? 'true' : null),
    closest: (s) => (s === 'button' ? ariaDisabledBtn : null),
  };
  for (const fn of docListeners.get('click') || []) fn({ target: ariaDisabledBtn, button: 0, type: 'click' });
  assert.equal(win.dataLayer.length, eventsBefore, 'aria-disabled button ignored');
  const ariaDisabledSelect = {
    disabled: false,
    dataset: { analyticsCta: 'mode' },
    hasAttribute: (k) => k === 'data-analytics-cta',
    getAttribute: (k) => (k === 'aria-disabled' ? 'true' : null),
    closest: (s) => (s.includes('select') ? ariaDisabledSelect : null),
  };
  for (const fn of docListeners.get('change') || []) fn({ target: ariaDisabledSelect });
  assert.equal(win.dataLayer.length, eventsBefore, 'aria-disabled change control ignored');
  const activeBtn = {
    disabled: false,
    dataset: { analyticsCta: 'hero_open' },
    classList: { contains: () => false },
    hasAttribute: (k) => k === 'data-analytics-cta',
    getAttribute: () => null,
    closest: (s) => (s === 'button' ? activeBtn : null),
  };
  for (const fn of docListeners.get('click') || []) fn({ target: { parentElement: activeBtn }, button: 0, type: 'click' });
  assert.ok(win.dataLayer.length > eventsBefore, 'text-node target resolves parentElement button');
}

// 6. Bloomer demos, CSS invariants, and HTML intrinsic image dimensions.
{
  const demosJs = await readFile(new URL('../product/bloomer/demos.js', import.meta.url), 'utf8');
  assert.match(demosJs, /Number\.isFinite\(audio\.duration\)/, 'guards non-finite duration');
  assert.match(demosJs, /audio\.addEventListener\('ended'/, 'resets progress on ended');

  const demosCss = await readFile(new URL('../product/bloomer/demos.css', import.meta.url), 'utf8');
  assert.match(demosCss, /transform:\s*scaleX\(var\(--progress,\s*0\)\)/, 'GPU-composited progress bar');
  assert.match(demosCss, /@media \(hover: hover\) and \(pointer: fine\)/, 'touch-safe hover guard');

  for (const cssPath of [
    '../assets/css/style.css',
    '../assets/css/news.css',
    '../assets/css/samplibro.css',
    '../product/bloomer/demos.css',
  ]) {
    const css = await readFile(new URL(cssPath, import.meta.url), 'utf8');
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      assert.ok(depth >= 0, `${cssPath} balanced braces`);
    }
    assert.equal(depth, 0, `${cssPath} balanced braces at EOF`);
    if (['../assets/css/style.css', '../assets/css/news.css', '../assets/css/samplibro.css'].includes(cssPath)) {
      assert.match(css, /@media \(forced-colors:\s*active\)/, `${cssPath} includes forced-colors rules`);
      assert.match(css, /@media print/, `${cssPath} includes print rules`);
    }
  }

  for (const htmlPath of ['../index.html', '../product/bloomer/index.html', '../product/samplibro/index.html']) {
    const html = await readFile(new URL(htmlPath, import.meta.url), 'utf8');
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map(m => m[0]);
    const missing = imgs.filter(t => !/\bwidth=/.test(t) || !/\bheight=/.test(t));
    assert.deepEqual(missing, [], `${htmlPath} all images declare width and height`);
    assert.match(html, /fetchpriority="high"/, `${htmlPath} marks hero/LCP image with fetchpriority="high"`);
    if (htmlPath === '../index.html') {
      assert.match(html, /<img\b[^>]*podcare-card\.webp[^>]*fetchpriority="high"/, 'home first hero card carries fetchpriority="high"');
    }
  }
}

console.log('platform-worker-site-check: ALL PASS');
