// The listening and watching bands and the product bar of every device page, from
// product/DEMOS.json (recordings) and product/MEDIA.json (videos).
// Run with --check in CI or without it to regenerate.
import { realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { listing, shopCta, shopLinks } from './shop-cta.mjs';

const root = new URL('../', import.meta.url);
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '_');
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const clock = seconds => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

const VIDEO_NOTES = {
  youknow: 'Recorded with version 1, an earlier YouKnow.',
  keyra: 'Recorded on development builds, so the sound can differ slightly from the Shop release.',
  oregana: 'Recorded on development builds, so the sound can differ slightly from the Shop release.',
  reelism: 'The video shows a newer build. Its tape echo is not in the Shop release yet.',
  recut: 'The first video shows a newer build. Its panel, Key trace and finer Unmask are not in the Shop release yet.',
  maremba: 'The first video plays a newer build. Its handpan is not in the Shop release yet.',
  remit: 'The first video plays a newer build. Its sixth machine, 2026, is not in the Shop release yet.',
  acustra: 'The first video plays a newer build. The key for its dead strums is not in the Shop release yet.',
  acukoto: 'The first video plays a newer build, so the sound can differ from the Shop release.',
  aculele: 'The first video plays a newer build, so the sound can differ from the Shop release.',
  aculyre: 'The first video plays a newer build, so the sound can differ from the Shop release.',
  binaurel: 'Put on headphones to hear the movement, height and distance.',
};

const band = (id, tag, title, ledes, body, cta) => `    <section class="band${id === 'listen' ? ' band-well' : ''}" id="${id}">
      <div class="wrap">
        <div class="head">
          <span class="tag">${tag}</span>
          <h2 class="title">${title}</h2>
${ledes.filter(Boolean).map(text => `          <p class="lede">${escape(text)}</p>\n`).join('')}        </div>
${body}
${cta}      </div>
    </section>
`;

// Without JavaScript each track keeps the browser's own player; assets/js/demo-player.js adds the button and seeking.
function track(product, name, item, index) {
  const id = `${product}-demo-${String(index + 1).padStart(2, '0')}`;
  const bars = [...item.peaks].map((digit, bar) => {
    const height = Math.max(1, parseInt(digit, 36));
    return `M${2 * bar + 1} ${(36 - height) / 2}v${height}`;
  }).join('');
  // Labels sit under their own moment in the waveform, unless one would run into the next on a phone.
  const tight = (item.segments || []).some(([start, label], part, all) =>
    ((all[part + 1]?.[0] ?? item.seconds) - start) / item.seconds * 280 < 7 * label.length + 16);
  const segments = (item.segments || []).map(([start, label], part) =>
    `<button type="button" hidden data-seek="${start}" style="left:${(100 * start / item.seconds).toFixed(1)}%" data-analytics-cta="${slug(`${id}-part-${part + 1}`)}" data-analytics-action="toggle_demo">${escape(label)}</button>`).join('');
  return `          <li class="track">
            <button type="button" class="track-play" hidden aria-label="Play ${escape(item.title)}" data-analytics-cta="${slug(id)}" data-analytics-action="toggle_demo"></button>
            <div class="track-name"><h3>${escape(item.title)}</h3>${item.note ? `<p>${escape(item.note)}</p>` : ''}</div>
            <div class="track-wave">
              <svg viewBox="0 0 240 36" preserveAspectRatio="none" aria-hidden="true"><mask id="${id}"><path d="${bars}" stroke="#fff"/></mask><g mask="url(#${id})"><rect width="240" height="36"/><rect class="track-played" width="240" height="36"/></g></svg>${segments ? `
              <div class="track-parts${tight ? ' track-parts-row' : ''}">${segments}</div>` : ''}
            </div>
            <time datetime="PT${Math.round(item.seconds)}S">${clock(item.seconds)}</time>
            <audio controls preload="none" data-media-id="${id}" aria-label="${escape(`${name}: ${item.title}`)}" src="audio/${item.file}"></audio>
          </li>`;
}

function listen(product, name, title, demos) {
  const shop = listing(product);
  const origin = shop && shop.version !== demos.engine
    ? `Played by the ${name} ${demos.engine} engine, newer than Shop release ${shop.version}, so the sound can differ.`
    : `Played by the ${name} ${demos.engine} engine.`;
  return band('listen', 'Listen', `Hear ${escape(name)}.`, [demos.intro, [origin, demos.note].filter(Boolean).join(' ')],
    `        <ol class="tracks">\n${demos.tracks.map((item, index) => track(product, name, item, index)).join('\n')}\n        </ol>`, shopCta(product, title, 'listen'));
}

function watch(product, name, title, videos) {
  if (!videos.length) return '';
  return band('watch', 'Watch', `See ${escape(name)} at work.`, [VIDEO_NOTES[product]], `        <div class="video-grid">${videos.map(video => {
    if (!YOUTUBE_ID.test(video.id)) throw new Error(`${product}: invalid YouTube video id "${video.id}"`);
    return `
          <figure class="demo-video">
            <iframe class="youtube-player" data-media-id="${product}-${video.id}" width="560" height="315" loading="lazy" title="${escape(video.title)}" src="https://www.youtube-nocookie.com/embed/${video.id}?enablejsapi=1&amp;origin=https%3A%2F%2Fprotocodus.cz&amp;playsinline=1&amp;rel=0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
            <figcaption><span>${escape(video.title)}</span><a href="${escape(video.url)}" data-analytics-cta="youtube_${slug(video.id)}" data-analytics-action="watch_demo">${video.kind === 'short' ? 'Watch Short' : 'Watch on YouTube'} ↗</a></figcaption>
          </figure>`;
  }).join('')}
        </div>`, shopCta(product, title, 'watch'));
}

// Follows the reader down the page with the section links and the way to the Shop.
function productBar(product, title, hasVideos) {
  const shop = listing(product);
  const links = [['rack', 'Back panel'], ['listen', 'Listen'], ...(hasVideos ? [['watch', 'Watch']] : []), ['details', 'Details'], ['versions', 'Versions']];
  return `    <!-- product-bar:start -->
    <nav class="product-bar" aria-label="${escape(title)} page">
      <div class="wrap">
        <a class="product-bar-name" href="#top" data-analytics-cta="bar_top" data-analytics-action="navigate_section">${escape(title)}</a>
        <div class="product-bar-links">${links.map(([id, label]) => `<a href="#${id}" data-analytics-cta="bar_${id}" data-analytics-action="navigate_section">${label}</a>`).join('')}</div>
${shop ? shopLinks(shop, title, 'bar', '        ') : '        <span class="product-bar-status">In development</span>'}
      </div>
    </nav>
    <!-- product-bar:end -->
`;
}

export async function renderMedia(check = false) {
  const media = JSON.parse(await readFile(new URL('product/MEDIA.json', root), 'utf8'));
  const demos = JSON.parse(await readFile(new URL('product/DEMOS.json', root), 'utf8'));
  for (const video of media.videos) if (!demos[video.product]) throw new Error(`${video.product}: a video without recordings in product/DEMOS.json`);
  let changed = 0;

  for (const [product, entry] of Object.entries(demos)) {
    const videos = media.videos.filter(video => video.product === product);
    const name = { youknow: 'YouKnow', press78: 'Press78' }[product] || product[0].toUpperCase() + product.slice(1);
    const path = new URL(`product/${product}/index.html`, root);
    const html = await readFile(path, 'utf8');
    const title = html.match(/<h1 class="hero-title">([^<]+)<\/h1>/)?.[1];
    if (!title) throw new Error(`${product}: missing hero title`);
    const blocks = {
      'product-media': `    <!-- product-media:start -->\n${[listen(product, name, title, entry), watch(product, name, title, videos)].filter(Boolean).join('\n')}    <!-- product-media:end -->\n`,
      'product-bar': productBar(product, title, videos.length > 0),
    };
    let next = html;
    for (const [block, content] of Object.entries(blocks)) {
      const marker = new RegExp(`    <!-- ${block}:start -->[\\s\\S]*?    <!-- ${block}:end -->\\n`);
      if (!marker.test(next)) throw new Error(`${product}: missing ${block} markers`);
      next = next.replace(marker, () => content);
    }
    if (next !== html) {
      changed++;
      if (!check) await writeFile(path, next);
    }
  }
  if (changed && check) throw new Error(`${changed} product media sections are stale. Run node scripts/render-media.mjs.`);
  console.log(`Media ${check ? 'check' : 'render'} passed: ${Object.values(demos).reduce((total, entry) => total + entry.tracks.length, 0)} recordings, ${media.videos.length} videos.`);
}

if (process.argv[1] && (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})()) {
  await renderMedia(process.argv.includes('--check'));
}
