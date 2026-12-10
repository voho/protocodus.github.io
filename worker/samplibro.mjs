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
  const offers = [[29, 10], [59, 90], [99, null]].map(([price, limit]) => {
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
  return ['macos.dmg', 'windows-setup.exe', 'windows.msi', 'linux.AppImage', 'linux.deb', 'linux.rpm']
    .every(file => assets.some(asset => asset.name === 'samplibro-' + file));
}

// Serve one canonical origin: www and plain-http requests move to https://protocodus.cz.
// Local previews (localhost, workers.dev) are left alone.
export function canonicalRedirect(url) {
  if (!url.hostname.endsWith('protocodus.cz')) return null;
  if (url.hostname === 'protocodus.cz' && url.protocol === 'https:') return null;
  return 'https://protocodus.cz' + url.pathname + url.search;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = canonicalRedirect(url);
    if (target) return Response.redirect(target, 301);
    if (url.pathname !== '/api/samplibro') return env.ASSETS.fetch(request);
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    const [inventory, downloads] = await Promise.all([
      get(store, 30).then(r => r.text()).then(readOffers).catch(() => null),
      installersReady().catch(() => false),
    ]);
    return Response.json({ inventory, downloads }, { headers: { 'Cache-Control': 'public, max-age=30' } });
  },
};
