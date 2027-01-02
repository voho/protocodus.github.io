// Writes the header every browser instrument shares, styled by
// fun/shared/instrument-header.css, into each player's page.
// Run with --check in CI or without it to regenerate.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { listing, shopUrl } from './shop-cta.mjs';

const root = new URL('../', import.meta.url);
const instruments = {
  keyra: ['Keyra', 'Physically modelled acoustic piano'],
  oregana: ['Oregana', 'Physically modelled church organ'],
  streng: ['Streng', 'Bowed string engine'],
  youknow: ['YouKnow', 'Circuit-modelled 1984 polysynth'],
};

function header(id) {
  const [name, tagline] = instruments[id];
  const entry = listing(id);
  // A device that is not in the Shop gets no Buy button.
  const buy = entry ? `
    <a class="player-buy" href="${shopUrl(entry, 'player_header_shop_buy')}" data-analytics-cta="player_header_shop_buy" data-analytics-action="open_shop">Buy ${name}<span class="player-wide">for Reason</span><span class="player-arrow" aria-hidden="true">↗</span></a>` : '';
  return `  <!-- instrument-header:start -->
  <header class="player-header">
    <a class="player-brand" href="/" data-analytics-cta="player_header_brand" data-analytics-action="navigate_home"><img src="/assets/images/logo.svg" width="26" height="26" alt="">Protocodus</a>
    <div class="player-title"><h1>${name}</h1><p>${tagline}</p></div>
    <nav class="player-links" aria-label="Site navigation">
      <a href="/#instruments" data-analytics-cta="player_header_instruments" data-analytics-action="browse_instruments">All instruments</a>
      <a href="/product/${id}/" data-analytics-cta="player_header_product" data-analytics-action="select_product">About ${name}</a>
      <a href="https://buymeacoffee.com/protocodus" data-analytics-cta="player_header_buy_me_a_coffee" data-analytics-action="open_support"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/images/buymeacoffee.svg#icon"/></svg>Buy me a coffee</a>
    </nav>${buy}
  </header>
  <!-- instrument-header:end -->
`;
}

const check = process.argv.includes('--check');
const players = readdirSync(new URL('fun/', root)).filter(id => existsSync(new URL(`fun/${id}/dsp/SOURCE.txt`, root)));
const stale = [];
for (const id of players) {
  if (!instruments[id]) throw new Error(`${id}: add its name and tagline to scripts/instrument-header.mjs`);
  const path = new URL(`fun/${id}/index.html`, root);
  const html = readFileSync(path, 'utf8');
  if (!html.includes('href="/fun/shared/instrument-header.css"')) throw new Error(`${id}: link /fun/shared/instrument-header.css`);
  const block = /  <!-- instrument-header:start -->[\s\S]*?<!-- instrument-header:end -->\n/;
  if (!block.test(html)) throw new Error(`${id}: missing the instrument-header markers`);
  const next = html.replace(block, () => header(id));
  if (next === html) continue;
  stale.push(id);
  if (!check) writeFileSync(path, next);
}
if (check && stale.length) throw new Error(`Stale instrument header: ${stale.join(', ')}. Run node scripts/instrument-header.mjs.`);
console.log(`Instrument header ${check ? 'check' : 'render'} passed: ${players.length} players.`);
