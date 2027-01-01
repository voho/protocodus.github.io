// Render the news pages, the home page's latest news, and the news lines of
// sitemap.xml and llms.txt from the Markdown in news/YYYY/MM/DD/index.md.
// Run with --check in CI or without it to regenerate.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// The Markdown the news uses: ## headings, paragraphs, bullet lists, **bold** and [links](/path/).
const SAFE_HREF = /^(?:\/(?![/\\])|https?:\/\/|mailto:|#)/i;
export const inline = text => escape(text)
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, href) => (
    SAFE_HREF.test(href) ? `<a href="${href}">${label}</a>` : label
  ))
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

export function parse(path, source) {
  const normalized = String(source ?? '').replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const [, head, body] = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) || [];
  if (!head) throw new Error(`${path}: start with title and summary between --- lines`);
  const field = name => head.match(new RegExp(`^${name}: *(.+)$`, 'm'))?.[1].replace(/^"(.*)"$/, '$1');
  const title = field('title'), summary = field('summary');
  // Search results show 35 to 68 characters of "<title> | Protocodus" (tests/site-content-check.mjs).
  if (!title || title.length < 22 || title.length > 55) throw new Error(`${path}: the title needs 22 to 55 characters`);
  if (!summary || summary.length < 50 || summary.length > 160) throw new Error(`${path}: the summary needs 50 to 160 characters`);
  const sections = [];
  for (const line of body.split('\n').map(l => l.trim()).filter(Boolean)) {
    if (line.startsWith('## ')) sections.push({ title: line.slice(3), notes: [], items: [] });
    else if (!sections.length) throw new Error(`${path}: start with a ## heading`);
    else if (line.startsWith('- ')) sections.at(-1).items.push(line.slice(2));
    else sections.at(-1).notes.push(line);
  }
  if (!sections.length) throw new Error(`${path}: no news`);
  return { title, summary, sections };
}

// Newest first.
function loadNews() {
  const list = path => existsSync(new URL(path, root))
    ? readdirSync(new URL(path, root), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort().reverse() : [];
  return list('news/').flatMap(y => list(`news/${y}/`).flatMap(m => list(`news/${y}/${m}/`).map(d => {
    const path = `news/${y}/${m}/${d}/`, date = `${y}-${m}-${d}`;
    if (new Date(date + 'T00:00Z').toJSON()?.slice(0, 10) !== date) throw new Error(`${path}: not a date`);
    const link = read(path + 'index.md').match(/\]\((\/[^)]+)\)/)?.[1];
    return { path, date, year: y, month: m, day: d, link, ...parse(path, read(path + 'index.md')) };
  })));
}

const monthName = entry => `${months[entry.month - 1]} ${entry.year}`;
const dateName = entry => `${+entry.day} ${monthName(entry)}`;
const time = (entry, text = dateName(entry)) => `<time datetime="${entry.date}">${text}</time>`;
const unique = (entries, key) => [...new Map(entries.map(e => [e[key] && key === 'month' ? e.year + e.month : e[key], e])).values()];

// A page shares the picture of the first product, tool or game it links to.
function socialImage(entry) {
  if (!entry.link) throw new Error(`${entry.path}: add at least one internal link for its social image`);
  const html = read(entry.link.slice(1) + 'index.html');
  return ['', ':width', ':height', ':alt'].map(key => {
    const value = html.match(new RegExp(`property="og:image${key}" content="([^"]+)"`))?.[1];
    if (!value) throw new Error(`${entry.path}: missing og:image${key} on ${entry.link}`);
    return value;
  });
}

function calendar(entries, year, month, current) {
  const days = new Map(entries.filter(e => e.year === year && e.month === month).map(e => [+e.day, e]));
  const first = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7, count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [...Array(first).fill(''), ...Array.from({ length: count }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push('');
  const cell = day => {
    const entry = days.get(day);
    return `<td>${entry ? `<a href="/${entry.path}"${entry === current ? ' aria-current="page"' : ''} aria-label="${dateName(entry)}">${day}</a>` : day}</td>`;
  };
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => `<tr>${cells.slice(i * 7, i * 7 + 7).map(cell).join('')}</tr>`);
  const name = `${months[month - 1]} ${year}`;
  return `<table class="news-calendar">
            <caption>${current !== undefined ? `<a href="/news/${year}/${month}/">${name}</a>` : name}</caption>
            <thead><tr>${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<th scope="col" abbr="${d}">${d[0]}</th>`).join('')}</tr></thead>
            <tbody>${rows.join('')}</tbody>
          </table>`;
}

const crumbs = parts => `<nav class="news-crumbs" aria-label="Breadcrumb">${parts.map(([text, href]) => href ? `<a href="${href}">${text}</a>` : `<span aria-current="page">${text}</span>`).join('<span aria-hidden="true">/</span>')}</nav>`;

// Older on the left, newer on the right, at every level.
const walk = (older, newer, label) => !older && !newer ? '' : `<nav class="news-walk" aria-label="${label}">
          ${older ? `<a rel="prev" href="${older[0]}"><small>← Previous</small>${older[1]}</a>` : '<span></span>'}
          ${newer ? `<a rel="next" href="${newer[0]}"><small>Next →</small>${newer[1]}</a>` : '<span></span>'}
        </nav>`;

const list = entries => `<ol class="news-list" reversed>
${entries.map(e => `            <li>${time(e)}<h2><a href="/${e.path}">${escape(e.title)}</a></h2><p>${escape(e.summary)}</p></li>`).join('\n')}
          </ol>`;

const sections = entry => entry.sections.map(s => `<section>
            <h2>${escape(s.title)}</h2>
${s.notes.map(n => `            <p class="news-note">${inline(n)}</p>\n`).join('')}            <ul>
${s.items.map(i => `              <li>${inline(i)}</li>`).join('\n')}
            </ul>
          </section>`).join('\n          ');

const layout = (main, side) => `<div class="news-layout">
        <div>
          ${main}
        </div>
        <aside class="news-side" aria-label="News calendar">
          ${side}
        </aside>
      </div>`;

function views(entries) {
  if (!entries.length) throw new Error('No news entries found under news/.');
  const years = unique(entries, 'year').map(e => e.year), monthsWithNews = unique(entries, 'month');
  const pages = [];
  const monthLinks = `<h2>Browse</h2>
          <ul class="news-months">${monthsWithNews.map(e => `<li><a href="/news/${e.year}/${e.month}/">${monthName(e)}</a></li>`).join('')}</ul>
          <ul class="news-months">${years.map(y => `<li><a href="/news/${y}/">All of ${y}</a></li>`).join('')}</ul>`;
  const latest = entries[0];
  pages.push({
    path: 'news/', title: 'News: Audio Tools, Rack Devices and Games | Protocodus', image: latest,
    description: 'What is new in Protocodus audio tools, Reason Rack Extensions and browser games, day by day.',
    body: `<h1>News</h1>
      <p class="news-lede">What is new in our audio tools, Rack Extensions and games.</p>
      ${layout(list(entries.slice(0, 10)), calendar(entries, latest.year, latest.month, null) + '\n          ' + monthLinks)}`,
  });
  years.forEach((year, i) => {
    const own = entries.filter(e => e.year === year);
    const to = y => y && [`/news/${y}/`, y];
    pages.push({
      path: `news/${year}/`, title: `${year} in Audio Tools, Devices and Games | Protocodus`, image: own[0],
      description: `Protocodus news of ${year}: audio tools, Reason Rack Extensions and browser games, month by month.`,
      body: `${crumbs([['News', '/news/'], [year]])}
      <h1>${year}</h1>
      <div class="news-year">${unique(own, 'month').map(e => calendar(entries, year, e.month, null)).join('\n          ')}</div>
      ${walk(to(years[i + 1]), to(years[i - 1]), 'Years')}`,
    });
  });
  monthsWithNews.forEach((m, i) => {
    const own = entries.filter(e => e.year === m.year && e.month === m.month);
    const to = e => e && [`/news/${e.year}/${e.month}/`, monthName(e)];
    pages.push({
      path: `news/${m.year}/${m.month}/`, title: `${monthName(m)} News: Audio and Games | Protocodus`, image: own[0],
      description: `Protocodus news of ${monthName(m)}: audio tools, Reason Rack Extensions and browser games, day by day.`,
      body: `${crumbs([['News', '/news/'], [m.year, `/news/${m.year}/`], [months[m.month - 1]]])}
      <h1>${monthName(m)}</h1>
      ${layout(list(own), calendar(entries, m.year, m.month))}
      ${walk(to(monthsWithNews[i + 1]), to(monthsWithNews[i - 1]), 'Months')}`,
    });
  });
  entries.forEach((e, i) => {
    const to = d => d && [`/${d.path}`, `${time(d)}<span>${escape(d.title)}</span>`];
    pages.push({
      path: e.path, title: `${escape(e.title)} | Protocodus`, description: escape(e.summary), image: e, entry: e,
      body: `${crumbs([['News', '/news/'], [e.year, `/news/${e.year}/`], [months[e.month - 1], `/news/${e.year}/${e.month}/`], [+e.day]])}
      ${layout(`<article class="news-entry">
          ${time(e)}
          <h1>${escape(e.title)}</h1>
          <p class="news-lede">${escape(e.summary)}</p>
          ${sections(e)}
          </article>`, calendar(entries, e.year, e.month, e))}
      ${walk(to(entries[i + 1]), to(entries[i - 1]), 'Days')}`,
    });
  });
  return pages;
}

const nav = [['tools', 'Audio tools', '/#software'], ['products', 'Rack Extensions', '/#products'], ['games', 'Fun', '/#fun'], ['news', 'News', '/news/'], ['contact', 'Contact', '/#contact']];
const links = (kind, id) => nav.map(([key, text, href]) => `<a href="${href}" class="${kind}-link${key === 'news' ? ' current" aria-current="true' : ''}" data-analytics-cta="${id}_${key}" data-analytics-action="navigate_section">${text}</a>`).join('\n        ');

function shell({ path, title, description, image, entry, body }) {
  const url = `https://protocodus.cz/${path}`, [src, width, height, alt] = socialImage(image);
  const schema = entry
    ? { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: entry.title, description: entry.summary, url, datePublished: entry.date, image: src, author: { '@id': 'https://protocodus.cz/#organization' }, publisher: { '@id': 'https://protocodus.cz/#organization' } }
    : { '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description, url, isPartOf: { '@id': 'https://protocodus.cz/#website' } };
  return `<!DOCTYPE html>
<html lang="en">

<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="theme-color" content="#0d0e12">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:type" content="${entry ? 'article' : 'website'}">
  <meta property="og:site_name" content="Protocodus">
  <meta property="og:locale" content="en_US">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${src}">
  <meta property="og:image:width" content="${width}">
  <meta property="og:image:height" content="${height}">
  <meta property="og:image:alt" content="${alt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${src}">
  <meta name="twitter:image:alt" content="${alt}">
  <link rel="canonical" href="${url}">
  <link rel="icon" type="image/svg+xml" href="/assets/images/favicon.svg?v=20260911">
  <link rel="preload" href="/assets/fonts/space-grotesk-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/assets/css/style.css?v=20261229a">
  <link rel="stylesheet" href="/assets/css/news.css?v=20261231">
  <script type="application/ld+json">
  ${JSON.stringify(schema).replaceAll('<', '\\u003c')}
  </script>
  <script defer src="/assets/js/analytics.js"></script>
</head>

<body>
  <!-- Google Tag Manager (noscript) -->
  <noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-TZZVDH4B" height="0" width="0" style="display:none;visibility:hidden" title="Google Tag Manager"></iframe></noscript>

  <a class="skip-link" href="#main" data-analytics-cta="skip_to_content" data-analytics-action="skip_navigation">Skip to content</a>

  <header class="site-header">
    <div class="wrap header-inner">
      <a href="/" class="brand" aria-label="Protocodus home" data-analytics-cta="header_brand" data-analytics-action="navigate_home">
        <img src="/assets/images/logo.svg?v=20260911" alt="" class="brand-mark">
        <span class="brand-name">Protocodus</span>
      </a>
      <nav class="nav" aria-label="Main navigation">
        ${links('nav', 'nav')}
      </nav>
      <div class="header-actions">
        <button class="menu-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="mobile-menu" data-analytics-cta="mobile_menu_toggle" data-analytics-action="menu_toggle">
          <span></span><span></span>
        </button>
      </div>
    </div>
  </header>

  <div class="mobile-menu" id="mobile-menu" hidden>
    <nav class="mobile-nav" aria-label="Mobile navigation">
        ${links('mobile', 'mobile_nav')}
    </nav>
    <div class="mobile-foot">
      <a href="mailto:protocodus@proton.me" class="mobile-mail" data-analytics-cta="mobile_support" data-analytics-action="contact_support">protocodus@proton.me</a>
    </div>
  </div>

  <main class="news-page" id="main">
    <div class="wrap">
      ${body}
    </div>
  </main>

  <footer class="footer" id="footer">
    <div class="wrap">
      <div class="footer-top">
        <a href="/" class="brand" aria-label="Protocodus home" data-analytics-cta="footer_brand" data-analytics-action="navigate_home">
          <img src="/assets/images/logo.svg?v=20260911" alt="" class="brand-mark">
          <span class="brand-name">Protocodus</span>
        </a>
        <a href="https://buymeacoffee.com/protocodus" class="coffee-link" data-analytics-cta="footer_buy_me_a_coffee" data-analytics-action="open_support"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/images/buymeacoffee.svg#icon"/></svg> Buy me a coffee</a>
      </div>
      <div class="footer-bottom">
        <p class="footer-meta">© <span id="year">2026</span> Protocodus s.r.o.</p>
        <p class="footer-meta"><a href="/#company" data-analytics-cta="footer_company" data-analytics-action="navigate_section">Company details</a></p>
      </div>
    </div>
  </footer>
  <script src="/assets/js/main.js?v=20261229-tools"></script>
</body>

</html>
`;
}

const home = entries => `    <section class="band home-news" id="news" aria-labelledby="news-title">
      <div class="wrap">
        <div class="news-head">
          <h2 class="title" id="news-title">News</h2>
          <a class="text-link" href="/news/" data-analytics-cta="news_all" data-analytics-action="navigate_section">All news <span aria-hidden="true">→</span></a>
        </div>
        <ol class="news-latest" reversed>
${entries.slice(0, 3).map((e, i) => `          <li>${time(e)}<h3><a href="/${e.path}" data-analytics-cta="news_latest_${i + 1}" data-analytics-action="navigate_section">${escape(e.title)}</a></h3><p>${escape(e.summary)}</p></li>`).join('\n')}
        </ol>
      </div>
    </section>
`;

const between = (text, start, end, content) => {
  const from = text.indexOf(start), to = text.indexOf(end);
  if (from < 0 || to < from) throw new Error(`Missing ${start}`);
  return text.slice(0, from + start.length) + '\n' + content + text.slice(text.lastIndexOf('\n', to) + 1);
};

const build = entries => {
  const pages = views(entries), files = new Map(pages.map(p => [p.path + 'index.html', shell(p)]));
  files.set('index.html', between(read('index.html'), '<!-- news:start -->', '<!-- news:end -->', home(entries)));
  files.set('sitemap.xml', between(read('sitemap.xml'), '<!-- news:start -->', '<!-- news:end -->',
    pages.map(p => `  <url><loc>https://protocodus.cz/${p.path}</loc><lastmod>${p.image.date}</lastmod></url>\n`).join('')));
  files.set('llms.txt', between(read('llms.txt'), '## News\n', '## Browser Audio Tools',
    pages.map(p => `- [${p.entry ? `${dateName(p.entry)}: ${p.entry.title}` : p.title.split(' | ')[0]}](https://protocodus.cz/${p.path})\n`).join('') + '\n'));
  return files;
};

if (process.argv[1] && (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
})()) {
  const check = process.argv.includes('--check'), entries = loadNews();
  let stale = 0;
  for (const [path, content] of build(entries)) {
    const file = new URL(path, root);
    if (existsSync(file) && readFileSync(file, 'utf8') === content) continue;
    stale++;
    if (!check) {
      mkdirSync(dirname(fileURLToPath(file)), { recursive: true });
      writeFileSync(file, content);
    }
  }
  if (stale && check) throw new Error(`${stale} news files are stale. Run node scripts/render-news.mjs.`);
  console.log(`News ${check ? 'check' : 'render'} passed: ${entries.length} days.`);
}
