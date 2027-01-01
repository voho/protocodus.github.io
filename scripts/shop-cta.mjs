// Owner rule (2026-12-22): every section of a product page in the Reason Shop
// ends with a call to buy or try it there. Pages without a Shop listing get none.
// Run with --check in CI or without it to regenerate.
import { realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const store = JSON.parse(await readFile(new URL('product/STORE_SNAPSHOT.json', root), 'utf8'));
const listings = new Map(store.products.map(entry => [entry.product, entry]));
const listing = product => listings.get(product);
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

// The block that closes a section; place is the section id, which keeps each CTA id unique on the page.
export function shopCta(product, name, place) {
  const entry = listing(product);
  if (!entry) return '';
  const id = place.replaceAll('-', '_');
  const buy = free(entry)
    ? `<a class="btn btn-primary" href="${shopUrl(entry, `${id}_shop_get`)}" data-analytics-cta="${id}_shop_get" data-analytics-action="open_shop">Get ${name} free <span aria-hidden="true">↗</span></a>`
    : `<a class="btn btn-primary" href="${shopUrl(entry, `${id}_shop_buy`)}" data-analytics-cta="${id}_shop_buy" data-analytics-action="open_shop">Buy ${name} <span aria-hidden="true">↗</span></a>
          <a class="btn btn-secondary" href="${shopUrl(entry, `${id}_shop_try`)}" data-analytics-cta="${id}_shop_try" data-analytics-action="open_shop">Try it free <span aria-hidden="true">↗</span></a>`;
  return `        <!-- shop-cta:start -->
        <div class="shop-cta">
          ${buy}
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
    // The hero's official badge buys; a trial link beside it serves visitors who want to try first.
    next = next.replace(/\n              <a class="detail-link" href="[^"]*utm_content=hero_shop_try"[^\n]*/g, '');
    if (!free(entry)) {
      const badge = /(<a class="shop-badge[^\n]*data-analytics-cta="hero_shop"[^\n]*<\/a>)/;
      if (!badge.test(next)) throw new Error(`${entry.product}: missing hero Shop badge`);
      next = next.replace(badge, `$1\n              <a class="detail-link" href="${shopUrl(entry, 'hero_shop_try')}" data-analytics-cta="hero_shop_try" data-analytics-action="open_shop">Try it free <span aria-hidden="true">↗</span></a>`);
    }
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
