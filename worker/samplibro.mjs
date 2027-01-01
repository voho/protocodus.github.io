// @ts-check
// Only public storefront data is needed. Never forward buyer headers or return
// the raw Gumroad page, which also contains unrelated session and profile data.
const store = 'https://protocodus.gumroad.com/l/samplibro';
const releases = 'https://api.github.com/repos/protocodus/samplibro-public/releases/latest';

const HTML_ENTITIES = {
  quot: '"',
  '#34': '"',
  '#x22': '"',
  apos: "'",
  '#39': "'",
  '#x27': "'",
  lt: '<',
  gt: '>',
  amp: '&',
};

function decodeEntities(text) {
  // Single-pass decode prevents double-unescaping (e.g. "&amp;quot;" stays "&quot;").
  return text.replace(/&(?:(quot|apos|lt|gt|amp|#34|#39)|#(x22|x27));/gi, (full, named, hex) => (
    HTML_ENTITIES[(named || '#' + hex).toLowerCase()] ?? full
  ));
}

export function readOffers(html) {
  const page = typeof html === 'string' && html.match(/\bdata-page="([^"]+)"/)?.[1];
  if (!page) throw new Error('No storefront data');
  const { product, discount_code } = JSON.parse(decodeEntities(page)).props ?? {};
  if (!product || !Array.isArray(product.options) ||
      product.long_url !== store || product.currency_code !== 'usd' || product.price_cents !== 0 || discount_code)
    throw new Error('Unexpected store pricing');

  // Sold-out versions stay visible on Gumroad. Missing versions or changed
  // prices must not be mistaken for sold-out offers.
  const offers = [[29, 10], [59, 90], [79, null]].map(([price, limit]) => {
    const matches = product.options.filter(o => o.name === 'Premium' && o.price_difference_cents === price * 100);
    const { id, quantity_left: left } = matches[0] ?? {};
    if (matches.length !== 1 || !id || (limit === null ? left !== null :
        !Number.isInteger(left) || left < 0 || left > limit)) throw new Error('Unknown offer');
    return { id, price, left };
  });
  return { offers, published: product.is_published === true };
}

async function get(url, ttl) {
  const response = await fetch(url, /** @type {RequestInit} */ ({
    headers: { 'User-Agent': 'Protocodus-Samplibro' },
    signal: AbortSignal.timeout(5000),
    cf: { cacheEverything: true, cacheTtl: ttl },
  }));
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new Error('Unavailable');
  }
  return response;
}

async function installersReady() {
  const { assets } = await (await get(releases, 600)).json();
  if (!Array.isArray(assets)) return false;
  return ['macos.dmg', 'windows-setup.exe', 'linux.AppImage', 'linux.deb', 'linux.rpm']
    .every(file => assets.some(asset => asset.name === 'samplibro-' + file));
}

// Serve one canonical origin: www and plain-http requests move to https://protocodus.cz.
// Local previews (localhost, workers.dev) and lookalike suffixes are left alone.
export function canonicalRedirect(url) {
  const host = url.hostname.toLowerCase();
  if (host !== 'protocodus.cz' && !host.endsWith('.protocodus.cz')) return null;
  if (host === 'protocodus.cz' && url.protocol === 'https:') return null;
  return 'https://protocodus.cz' + url.pathname + url.search;
}

// The static binding can return the whole MP3 for a byte range. Chromium
// then plays the file but cannot seek. Limit buffering to these small demos.
async function demoAudio(request, assets) {
  const isHead = request.method === 'HEAD';
  const response = await assets.fetch(request);
  if (response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('audio/mpeg')) return response;

  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  // RFC 9110 §14.2: Range applies only to GET; HEAD returns 200 with full representation metadata.
  if (isHead) return new Response(null, { headers });
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '');
  const validator = request.headers.get('If-Range');
  const etag = headers.get('ETag');
  // RFC 9110 §13.1.5: weak ETags must never match If-Range.
  const strongEtag = etag && !etag.startsWith('W/') ? etag : null;
  if (!range || !(range[1] || range[2]) ||
      (validator && validator !== strongEtag && validator !== headers.get('Last-Modified'))) {
    return new Response(response.body, { headers });
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const size = bytes.length;
  // RFC 9110 §14.1.2: oversized end or suffix values clamp to the full representation (206).
  // Oversized start still fails start > end below (416).
  const rawStart = range[1] ? Number(range[1]) : null;
  const rawEnd = range[2] ? Number(range[2]) : null;
  const start = rawStart !== null ? rawStart : Math.max(0, size - rawEnd);
  const end = rawStart !== null && rawEnd !== null ? Math.min(rawEnd, size - 1) : size - 1;
  if (size === 0 || start > end || (rawStart === null && rawEnd === 0)) {
    const r416 = new Headers({ 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` });
    if (etag) r416.set('ETag', etag);
    return new Response(null, { status: 416, headers: r416 });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(bytes.subarray(start, end + 1), { status: 206, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = canonicalRedirect(url);
    if (target) return Response.redirect(target, 301);
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (isRead && /^\/product\/[a-z0-9-]+\/audio\/[a-z0-9-]+\.mp3$/.test(url.pathname)) {
      return demoAudio(request, env.ASSETS);
    }
    if (url.pathname !== '/api/samplibro') return env.ASSETS.fetch(request);
    if (!isRead) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    const [inventory, downloads] = await Promise.all([
      get(store, 30).then(r => r.text()).then(readOffers).catch(() => null),
      installersReady().catch(() => false),
    ]);
    const cache = inventory !== null && downloads
      ? 'public, max-age=30, stale-while-revalidate=60'
      : 'public, max-age=5';
    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'Cache-Control': cache, 'Content-Type': 'application/json' } });
    }
    return Response.json({ inventory, downloads }, { headers: { 'Cache-Control': cache } });
  },
};
