// Owner rule (2026-12-22): every section of a product page in the Reason Shop
// ends with a call to buy or try it there. Pages without a Shop listing get none.
// Run with --check in CI or without it to regenerate.
import { realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const store = JSON.parse(await readFile(new URL('product/STORE_SNAPSHOT.json', root), 'utf8'));
const listings = new Map(store.products.map(entry => [entry.product, entry]));
export const listing = product => listings.get(product);
export const shopUrl = (entry, content) => {
  const url = new URL(entry.url);
  if (url.protocol !== 'https:') throw new Error(`${entry.product}: non-HTTPS Shop URL`);
  url.searchParams.set('utm_source', 'protocodus.cz');
  url.searchParams.set('utm_medium', 'website');
  url.searchParams.set('utm_campaign', 'rack_extensions');
  url.searchParams.set('utm_content', content);
  return url.href.replaceAll('&', '&amp;');
};
const free = entry => entry.price === 'free';

// Buy and Try, or Get for a free listing.
export function shopLinks(entry, name, id, indent) {
  const link = (kind, style, label) => `${indent}<a class="btn ${style}" href="${shopUrl(entry, `${id}_shop_${kind}`)}" data-analytics-cta="${id}_shop_${kind}" data-analytics-action="open_shop">${label} <span aria-hidden="true">↗</span></a>`;
  return free(entry)
    ? link('get', 'btn-primary', `Get ${name} free`)
    : `${link('buy', 'btn-primary', `Buy ${name}`)}\n${link('try', 'btn-secondary', 'Try it free')}`;
}

// The block that closes a section; place is the section id, which keeps each CTA id unique on the page.
export function shopCta(product, name, place) {
  const entry = listing(product);
  if (!entry) return '';
  return `        <!-- shop-cta:start -->
        <div class="shop-cta">
${shopLinks(entry, name, place.replaceAll('-', '_'), '          ')}
          <span class="shop-cta-note">${free(entry) ? 'Free in the Reason Shop' : 'Reason Shop · free trial download'}</span>
        </div>
        <!-- shop-cta:end -->
`;
}

async function render(check) {
  let changed = 0;
  for (const entry of store.products) {
    const path = new URL(`product/${entry.product}/index.html`, root);
    const html = await readFile(path, 'utf8');
    const name = html.match(/<h1 class="hero-title">([^<]+)<\/h1>/)?.[1];
    if (!name) throw new Error(`${entry.product}: missing hero title`);
    let next = html.replace(/        <!-- shop-cta:start -->[\s\S]*?<!-- shop-cta:end -->\n/g, '');
    // Every band after the hero, whatever its id; the hero carries the Shop badge.
    next = next.replace(/(<section\b[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?)(      <\/div>\n    <\/section>)/g,
      (match, body, place, end) => place === 'top' ? match : body + shopCta(entry.product, name, place) + end);
    // The hero opens with the official badge, which says the device is on sale, and the same calls beside it.
    next = next.replace(/\n              <a class="[^"]*" href="[^"]*utm_content=hero_shop_(?:buy|try|get)"[^\n]*/g, '');
    const badge = /(<a class="shop-badge[^\n]*data-analytics-cta="hero_shop"[^\n]*<\/a>)/;
    if (!badge.test(next)) throw new Error(`${entry.product}: missing hero Shop badge`);
    next = next.replace(badge, `$1\n${shopLinks(entry, name, 'hero', '              ')}`);
    const sections = [...next.matchAll(/<section\b[^>]*\bid="([^"]+)"/g)].map(m => m[1]).filter(id => id !== 'top');
    const ctas = (next.match(/<!-- shop-cta:start -->/g) || []).length;
    if (ctas !== sections.length) throw new Error(`${entry.product}: ${ctas} Shop calls for ${sections.length} sections`);
    if (next !== html) {
      changed++;
      if (!check) await writeFile(path, next);
    }
  }
  if (changed && check) throw new Error(`${changed} product pages have stale Shop calls. Run node scripts/shop-cta.mjs.`);
  console.log(`Shop call ${check ? 'check' : 'render'} passed: ${store.products.length} product pages.`);
}

if (process.argv[1] && (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})()) await render(process.argv.includes('--check'));
