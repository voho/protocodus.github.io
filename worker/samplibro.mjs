// Only public storefront data is needed. Never forward buyer headers or return
// the raw Gumroad page, which also contains unrelated session and profile data.
const store = 'https://protocodus.gumroad.com/l/samplibro';
const releases = 'https://api.github.com/repos/protocodus/samplibro-public/releases/latest';

export function readOffers(html) {
  const page = html.match(/\bdata-page="([^"]+)"/)?.[1];
  if (!page) throw new Error('No storefront data');
  const { product, discount_code } = JSON.parse(page.replaceAll('&quot;', '"').replaceAll('&amp;', '&')).props;
  if (product.long_url !== store || product.currency_code !== 'usd' || product.price_cents !== 0 || discount_code)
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
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Protocodus-Samplibro' },
    signal: AbortSignal.timeout(5000),
    cf: { cacheEverything: true, cacheTtl: ttl },
  });
  if (!response.ok) throw new Error('Unavailable');
  return response;
}

async function installersReady() {
  const { assets } = await (await get(releases, 600)).json();
  return ['macos.dmg', 'windows-setup.exe', 'linux.AppImage', 'linux.deb', 'linux.rpm']
    .every(file => assets.some(asset => asset.name === 'samplibro-' + file));
}

// Serve one canonical origin: www and plain-http requests move to https://protocodus.cz.
// Local previews (localhost, workers.dev) are left alone.
export function canonicalRedirect(url) {
  if (!url.hostname.endsWith('protocodus.cz')) return null;
  if (url.hostname === 'protocodus.cz' && url.protocol === 'https:') return null;
  return 'https://protocodus.cz' + url.pathname + url.search;
}

// The static binding can return the whole MP3 for a byte range. Chromium
// then plays the file but cannot seek. Limit buffering to these small demos.
async function demoAudio(request, assets) {
  const response = await assets.fetch(request);
  if (response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('audio/mpeg')) return response;

  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '');
  const validator = request.headers.get('If-Range');
  if (!range || !(range[1] || range[2]) ||
      (validator && validator !== headers.get('ETag') && validator !== headers.get('Last-Modified'))) {
    return new Response(response.body, { headers });
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const size = bytes.length;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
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
    if (request.method === 'GET' && /^\/product\/bloomer\/audio\/[a-z-]+\.mp3$/.test(url.pathname)) {
      return demoAudio(request, env.ASSETS);
    }
    if (url.pathname !== '/api/samplibro') return env.ASSETS.fetch(request);
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const [inventory, downloads] = await Promise.all([
      get(store, 30).then(r => r.text()).then(readOffers).catch(() => null),
      installersReady().catch(() => false),
    ]);
    return Response.json({ inventory, downloads }, { headers: { 'Cache-Control': 'public, max-age=30' } });
  },
};
