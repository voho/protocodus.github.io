# Notes for agents

Before adding 3D models, textures or other assets to a game under `fun/`, read
[docs/game-dev-tools.md](docs/game-dev-tools.md): it lists the approved asset
sources and tools, their licenses, and when to use each.

## Product pages and the Reason Shop

The site's job is to send visitors to the Reason Shop to buy or try the
devices (owner, 2026-12-22).

- Device pages follow one layout and one way of writing:
  [docs/product-pages.md](docs/product-pages.md). Read it before you add or
  edit one. `npm run test:static` fails on a page that departs from it.
- Every band of a product page in the Shop ends with a Buy and a Try it free
  button to its Shop page; the hero carries the official Shop badge with
  the same two buttons beside it. `scripts/shop-cta.mjs` writes them from
  `product/STORE_SNAPSHOT.json` (a `"price": "free"` listing gets one Get it
  free button), `scripts/render-media.mjs` writes the one in the media band,
  and `npm run test:static` fails on a page or band without one. Run both
  scripts after adding a band or publishing a page.
- The home page's "Latest in the Reason Shop" strip shows the newest Shop
  releases and updates with Buy and Try it free buttons; refresh it with each
  Shop sync.
- samplibro is not a Shop product: the site offers its free download everywhere it
  appears, in every band of its page and on the home page. Premium is bought from
  inside the app, so no page links to Gumroad (owner, 2026-12-23).
- A device that is not in the Shop has no Shop page, so it gets no Buy or Try
  button.
- Prices, sales and trials are the Shop's: do not print a price that can go
  stale, and do not invent reviews, user numbers or urgency.

## News

The pages under `/news/` and the home page's News section are rendered from
`news/YYYY/MM/DD/index.md`. Read [docs/news.md](docs/news.md) before writing news: it has
the daily steps and what must stay private.

## Audio web apps

Before editing `product/podcare/`, `product/samplay/`, `product/stemmer/`, or
`assets/js/audio-*.js`, read [docs/audio-web-apps.md](docs/audio-web-apps.md):
it lists the shared primitives to reuse (keyboard guards, waveform scrubbing,
EOF scrub resume, job queues/runners, disposables), the 6-point checklist, and
how to run `npm run typecheck` and `tests/helpers/dsp-invariants.mjs`.
