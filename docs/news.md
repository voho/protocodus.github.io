# Daily news

Each day has one Markdown file, `news/YYYY/MM/DD/index.md`, about what changed
that day (Prague time). `scripts/render-news.mjs` turns the files into the pages
under `/news/`, the three latest on the home page, and the news lines of
`sitemap.xml` and `llms.txt`. Never edit those by hand.

## Each morning

1. Fetch `origin/main` of this repository and of the checkouts beside it:
   `reason-rack-extensions` and `dsp-product-lib`. The commits in these three are the
   only source of news (owner, 2026-12-31). A shallow clone must reach back past the
   commits in `docs/news-state.json`.
2. Run `node scripts/news-changes.mjs`. It lists every finished day since the last
   run, however many were missed, and commits that arrived late.
3. Write one file for each day that has news for users. A day without any gets no
   file. Late commits join the first new day.
   If a file already exists for a day, add to it.
4. Run `node scripts/news-changes.mjs --done`, `node scripts/render-news.mjs` and
   `npm run test:static`, then commit the Markdown, the pages and the state together.
5. Push to `main`. The daily news goes live without asking (owner, 2026-12-31).

## What to write

For musicians and players, not developers: new products, features, fixes they would
notice, new and changed games and tools, and instruments in progress. Every item
needs a commit of that day. A changelog helps with the wording, but its dates can
differ from the commits.

- Be brief: at most ten items a day, one or two sentences each. Leave out small
  fixes on a full day.
- `title` (22 to 55 characters) names the biggest news, `summary` (50 to 160) says it
  in one sentence. The renderer enforces both.
- Sections, in the order that puts the biggest news first: New, Audio tools, Games,
  In the Reason Shop, In development (no Shop listing yet), Next Rack updates
  (newer than the Shop's version, with the note that they are not there yet), Videos.
- Start an item with the product: `- **[Podcare](/product/podcare/)** What changed.`
- "In the Reason Shop" is only for versions in `product/STORE_SNAPSHOT.json`.

## What stays private

This repository and the site are public; two of the sources are not.

- Name a product only if it has a page on this site. Any other work is left out,
  without a hint.
- No release dates or promises, prices, sales or visitor numbers.
- Nothing about security problems, infrastructure, tests, tools we use to build,
  private repositories, commit hashes, or other makers' products that the product's
  own page does not name.
- Say what a user hears or sees, not how the code or the model does it.
