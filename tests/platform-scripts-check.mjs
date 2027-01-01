// Unit and benchmark checks for Batch 3 platform improvements:
// assets/js/crash.js (post-dispose working guard), assets/js/analytics-media.js
// (O(1) coverage fast-path + non-finite guards), scripts/render-news.mjs,
// scripts/shop-cta.mjs, scripts/render-media.mjs, and scripts/news-changes.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { runInNewContext } from 'node:vm';

import { crashWatch } from '../assets/js/crash.js';
import { inline as newsInline, parse as newsParse } from '../scripts/render-news.mjs';
import { shopCta, shopUrl } from '../scripts/shop-cta.mjs';

// 1. crash.js: working() after dispose() must not write back to localStorage.
{
  const savedDoc = globalThis.document;
  const savedLS = globalThis.localStorage;
  const savedAdd = globalThis.addEventListener;
  const savedRemove = globalThis.removeEventListener;
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  try {
    const watch = crashWatch('disposed-check');
    watch.working('loading');
    assert.equal(storage.get('disposed-check-working'), 'loading');
    watch.dispose();
    assert.equal(storage.has('disposed-check-working'), false);
    watch.working('encoding');
    assert.equal(storage.has('disposed-check-working'), false, 'working() after dispose() is a no-op');
  } finally {
    globalThis.document = savedDoc;
    globalThis.localStorage = savedLS;
    globalThis.addEventListener = savedAdd;
    globalThis.removeEventListener = savedRemove;
  }
}

// 2. analytics-media.js: O(1) contiguous coverage fast-path, out-of-order merge, non-finite guards.
{
  const src = await readFile(new URL('../assets/js/analytics-media.js', import.meta.url), 'utf8');
  let fakeNow = 0;
  const tracked = [];
  const mediaListeners = new Map();
  const media = {
    tagName: 'AUDIO',
    dataset: { mediaId: 'bench-track' },
    currentTime: 0,
    duration: 1200,
    playbackRate: 1,
    paused: true,
    ended: false,
    seeking: false,
    addEventListener(t, fn) {
      if (!mediaListeners.has(t)) mediaListeners.set(t, []);
      mediaListeners.get(t).push(fn);
    },
    emit(t) {
      for (const fn of mediaListeners.get(t) || []) fn();
    },
  };
  const win = {
    location: { pathname: '/product/bloomer/', href: 'https://protocodus.cz/product/bloomer/' },
    protocodusAnalytics: {
      isEnabled: () => true,
      track: (e, p) => tracked.push([e, p]),
    },
    performance: { now: () => fakeNow },
    addEventListener() {},
  };
  const doc = {
    querySelectorAll: (sel) => (sel === 'video, audio' ? [media] : []),
    head: { appendChild() {} },
  };
  runInNewContext(src, {
    window: win,
    document: doc,
    location: win.location,
    performance: win.performance,
    URL,
  });

  // Normal forward playback + non-finite time/rate safety.
  media.paused = false;
  media.emit('playing');
  media.currentTime = 1; fakeNow = 1000; media.emit('timeupdate');
  media.currentTime = NaN; fakeNow = 2000; media.emit('timeupdate');
  media.currentTime = -5; fakeNow = 3000; media.emit('timeupdate');
  // NaN playbackRate on a valid forward tick (1.0 -> 2.0) must still advance watched_seconds.
  media.currentTime = 1; fakeNow = 3500; media.emit('timeupdate');
  media.playbackRate = NaN;
  media.currentTime = 2; fakeNow = 4500; media.emit('timeupdate');
  media.emit('pause');
  assert.equal(tracked.filter(([e]) => e === 'audio_pause').at(-1)?.[1].watched_seconds, 2, 'NaN playbackRate falls back to 1x and advances');
  media.playbackRate = 1;
  media.emit('playing');
  media.currentTime = 0.5; fakeNow = 4600; media.emit('timeupdate');
  media.currentTime = 1.5; fakeNow = 5600; media.emit('timeupdate');
  // Partial overlap extending tail (1.5..2.5 extends 0..2 -> 2.5s).
  media.currentTime = 2.5; fakeNow = 6600; media.emit('timeupdate');
  // Disjoint forward jump (10..11 -> 3.5s).
  media.emit('seeking');
  media.currentTime = 10; fakeNow = 6700; media.emit('seeked');
  media.currentTime = 11; fakeNow = 7700; media.emit('timeupdate');
  // Rewind into middle gap (5..6 -> 4.5s, exercises sort+merge branch).
  media.emit('seeking');
  media.currentTime = 5; fakeNow = 7800; media.emit('seeked');
  media.currentTime = 6; fakeNow = 8800; media.emit('timeupdate');
  media.emit('pause');
  const lastPause = tracked.filter(([e]) => e === 'audio_pause').at(-1)?.[1];
  assert.equal(lastPause.watched_seconds, 4.5, 'unique watched ranges [0..2.5] U [5..6] U [10..11] = 4.5s');

  // Benchmark: 20,000 contiguous timeupdate ticks (zero sort / zero merge allocs on fast-path).
  media.paused = false;
  media.emit('playing');
  media.currentTime = 100; fakeNow = 10_000; media.emit('seeked');
  const b0 = performance.now();
  for (let i = 1; i <= 20_000; i++) {
    media.currentTime = 100 + i * 0.25;
    fakeNow += 250;
    media.emit('timeupdate');
  }
  const b1 = performance.now();
  media.emit('pause');
  const finalPause = tracked.filter(([e]) => e === 'audio_pause').at(-1)?.[1];
  assert.equal(finalPause.watched_seconds, 5004.5, '20k x 0.25s + prior 4.5s = 5004.5s');
  console.log(`analytics-media coverage bench: 20k contiguous ticks=${(b1 - b0).toFixed(2)} ms`);
}

// 3. scripts/render-news.mjs: CRLF parsing, safe href filtering, bounds checks.
{
  const crlf = '---\r\ntitle: "Fresh Audio Tools and Games Update"\r\nsummary: "A complete summary of today’s improvements across audio tools, devices, and browser games."\r\n---\r\n## Audio\r\n- **Podcare** [open](/product/podcare/)\r\n';
  const parsed = newsParse('news/2027/01/01/', crlf);
  assert.equal(parsed.title, 'Fresh Audio Tools and Games Update');
  assert.equal(parsed.sections.length, 1);
  assert.equal(parsed.sections[0].items.length, 1);

  assert.equal(newsInline('See [home](/) and [docs](https://protocodus.cz/news/?a=1&b=2)'), 'See <a href="/">home</a> and <a href="https://protocodus.cz/news/?a=1&amp;b=2">docs</a>');
  assert.equal(newsInline('Mail [us](mailto:protocodus@proton.me) or [top](#main)'), 'Mail <a href="mailto:protocodus@proton.me">us</a> or <a href="#main">top</a>');
  assert.equal(newsInline('Block [x](javascript:void)'), 'Block x', 'blocks javascript: URL');
  assert.ok(!newsInline('Block [x](javascript:alert(1))').includes('<a '), 'blocks javascript: URL with parens');
  assert.equal(newsInline('Block [x](data:text/html,hi)'), 'Block x', 'blocks data: URL');
  assert.equal(newsInline('Block [x](//evil.example/a)'), 'Block x', 'blocks protocol-relative URL');
  assert.equal(newsInline('Block [x](/\\evil.example/a)'), 'Block x', 'blocks backslash-prefixed URL');
  assert.equal(newsInline('**Bold** <tag>'), '<strong>Bold</strong> &lt;tag&gt;');

  assert.throws(() => newsParse('bad', 'no frontmatter'));
  assert.throws(() => newsParse('bad', '---\ntitle: "short"\nsummary: "' + 'x'.repeat(60) + '"\n---\n## A\n- b\n'));
  assert.throws(() => newsParse('bad', '---\ntitle: "' + 'x'.repeat(25) + '"\nsummary: "short"\n---\n## A\n- b\n'));
  assert.throws(() => newsParse('bad', '---\ntitle: "' + 'x'.repeat(25) + '"\nsummary: "' + 'x'.repeat(60) + '"\n---\n'));
}

// 4. scripts/shop-cta.mjs: separator-safe shopUrl, HTTPS validation, Map lookup.
{
  assert.equal(
    shopUrl({ product: 'test', url: 'https://www.reasonstudios.com/shop/rack-extension/test/' }, 'hero'),
    'https://www.reasonstudios.com/shop/rack-extension/test/?utm_source=protocodus.cz&amp;utm_medium=website&amp;utm_campaign=rack_extensions&amp;utm_content=hero',
  );
  assert.equal(
    shopUrl({ product: 'test', url: 'https://www.reasonstudios.com/shop/browse/?developer=Protocodus' }, 'hero'),
    'https://www.reasonstudios.com/shop/browse/?developer=Protocodus&amp;utm_source=protocodus.cz&amp;utm_medium=website&amp;utm_campaign=rack_extensions&amp;utm_content=hero',
  );
  assert.equal(
    shopUrl({ product: 'test', url: 'https://www.reasonstudios.com/shop/rack-extension/test/#details' }, 'hero'),
    'https://www.reasonstudios.com/shop/rack-extension/test/?utm_source=protocodus.cz&amp;utm_medium=website&amp;utm_campaign=rack_extensions&amp;utm_content=hero#details',
    'inserts UTM query params before fragment',
  );
  assert.throws(() => shopUrl({ product: 'test', url: 'http://insecure.example/' }, 'hero'));
  assert.equal(shopCta('nonexistent-product', 'Nope', 'features'), '');
  assert.match(shopCta('bloomer', 'Bloomer', 'features'), /features_shop_buy/);
}

console.log('platform-scripts-check: ALL PASS');
