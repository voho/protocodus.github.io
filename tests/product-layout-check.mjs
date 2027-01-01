// Every device page follows docs/product-pages.md (owner, 2027-01-01).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const shop = new Map(JSON.parse(read('product/STORE_SNAPSHOT.json')).products.map(entry => [entry.product, entry]));
const demos = JSON.parse(read('product/DEMOS.json'));
// The audio tools are not devices: their pages are the tool itself or its own landing page.
const tools = ['podcare', 'stemmer', 'samplay', 'samplibro'];
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, '&').replace(/\s+/g, ' ').trim();
const words = html => text(html).split(' ').length;

let checked = 0;
for (const { name: slug } of readdirSync(new URL('product/', root), { withFileTypes: true }).filter(entry => entry.isDirectory())) {
  if (tools.includes(slug) || !existsSync(new URL(`product/${slug}/index.html`, root))) continue;
  const html = read(`product/${slug}/index.html`);
  const sections = new Map([...html.matchAll(/<section\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)].map(match => [match[1], match[2]]));
  assert.match([...sections.keys()].join(' '), /^top rack listen( watch)?( demo)? details versions support$/, `${slug}: sections follow the page order`);

  // Recordings are the site's own files: every device has them, and none comes from an outside player.
  const tracks = demos[slug]?.tracks || [];
  assert.ok(tracks.length >= 2, `${slug}: at least two recordings in product/DEMOS.json`);
  assert.deepEqual([...sections.get('listen').matchAll(/<audio [^>]*src="audio\/([^"]+)"/g)].map(match => match[1]), tracks.map(track => track.file), `${slug}: the page plays its recordings`);
  for (const track of tracks) {
    const file = readFileSync(new URL(`product/${slug}/audio/${track.file}`, root));
    assert.equal(createHash('sha256').update(file).digest('hex'), track.sha256, `${slug}: ${track.file} is the recording in product/DEMOS.json`);
  }
  assert.deepEqual(readdirSync(new URL(`product/${slug}/audio/`, root)).sort(), tracks.map(track => track.file).sort(), `${slug}: no unused recordings`);
  assert.doesNotMatch(html, /w\.soundcloud\.com/, `${slug}: no SoundCloud player`);
  assert.match(html, /<body class="[^"]*\bdevice-page\b/, `${slug}: uses the shared device layout`);
  assert.equal(html.match(/<nav class="product-bar"/g)?.length, 1, `${slug}: has the product bar`);

  const hero = sections.get('top');
  const claim = hero.match(/<p class="hero-claim">([^<]+)<\/p>/)?.[1];
  assert.ok(claim && claim.length <= 65, `${slug}: the hero has a claim of at most 65 characters`);
  const status = shop.has(slug) ? 'class="shop-badge' : 'In development · not in the Reason Shop yet';
  assert.ok(hero.includes(status), `${slug}: the hero says whether the device is available`);
  assert.ok(hero.indexOf(status) < hero.indexOf('class="hero-sub"'), `${slug}: availability comes before the description`);
  if (shop.has(slug)) assert.match(hero, /hero_shop_(buy|get)/, `${slug}: the hero has a Shop button`);
  assert.ok(words(hero.match(/<p class="hero-sub">([\s\S]*?)<\/p>/)[1]) <= 50, `${slug}: the description has at most 50 words`);
  assert.match(hero, /data-analytics-cta="front_panel"/, `${slug}: the hero shows the front panel`);
  assert.match(sections.get('rack'), /data-analytics-cta="rear_panel"/, `${slug}: the back panel follows`);

  const details = sections.get('details');
  const answers = [...details.match(/<ul class="answers">([\s\S]*?)<\/ul>/)[1].matchAll(/<h3>([^<]+)<\/h3><p>([\s\S]*?)<\/p>/g)];
  assert.match(answers.map(answer => answer[1]).join('|'), /^What it (models|does)\|How it works\|Why it’s good\|How it sounds\|In your songs$/, `${slug}: the five answers`);
  for (const [, question, answer] of answers) assert.ok(words(answer) <= 60, `${slug}: "${question}" has at most 60 words`);
  const features = details.match(/<ul class="key-features">([\s\S]*?)<\/ul>/)[1].match(/<li>/g).length;
  assert.ok(features >= 4 && features <= 8, `${slug}: four to eight features, not ${features}`);

  const history = [...sections.get('versions').matchAll(/<article data-(development|release)-version="([^"]+)">([\s\S]*?)<\/article>/g)];
  assert.ok(history.length, `${slug}: the version history has entries`);
  for (const [, , version, entry] of history) {
    assert.match(entry, /<ul>\s*<li>/, `${slug} ${version}: changes are list items`);
    assert.doesNotMatch(text(entry), /ProtocodusDSP|source only|bit-identical|Canonical|Rack main/i, `${slug} ${version}: written for players`);
  }
  if (shop.has(slug)) {
    const release = history.findIndex(entry => entry[1] === 'release');
    assert.ok(release <= 1, `${slug}: one Next update entry at most`);
    assert.equal(history[release][2], shop.get(slug).version, `${slug}: the Shop version leads the releases`);
    assert.match(history[release][3], /In the Reason Shop now/);
  }
  checked++;
}
assert.ok(checked >= 31, 'Check every device page');
console.log(`Product layout checks passed: ${checked} device pages.`);
