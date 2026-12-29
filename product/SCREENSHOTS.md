# Product media and claim sources

## Fluxor 1.6.3f1 · 29 December 2026

The [Fluxor page](fluxor/) uses the front and back panels of the [Rack candidate](https://github.com/protocodus/reason-rack-extensions/commit/b5525d5a344e12e889892531d176c6e84d9f4562). Only the version on the back changed. The [asset record](fluxor/ASSET_PROVENANCE.json) lists the sources and hashes. The video shows an earlier version.

## Fluxor 1.6.2f1 · 29 December 2026

The [Fluxor page](fluxor/) uses the front and back panels of the [Rack candidate](https://github.com/protocodus/reason-rack-extensions/commit/8a1ef43bd17111077feec810d17342fed5b045c8). The front and cover are unchanged. The back shows 1.6.2f1. The [asset record](fluxor/ASSET_PROVENANCE.json) lists the sources and hashes. The video shows an earlier version.

## Fluxor 1.6.1f1 · 28 December 2026

The [Fluxor page](fluxor/) uses the front and back of the [Rack candidate](https://github.com/protocodus/reason-rack-extensions/commit/bb3a896dce7ffe6ec2dd83dddeab040c2813c9c7). The [asset record](fluxor/ASSET_PROVENANCE.json) includes the original and WebP hashes. The catalogue card and social previews use the matching Magnetic Poles cover. The video demonstrates an earlier build.

## Rack main builds · 24 December 2026

Development panels of Acukoto 1.0.6f1, Aculele 1.0.5f1, Aculyre 1.0.6f1, Acustra 1.9.98f1, Basstra 3.12.15f1, Electry 3.12.22f1, Fluxor 1.5.3f1, Press78 1.0.9f1, Reform 1.0.0f9, Trancera 1.1.0f7 and Unrest 1.0.0f9 come from `dist/` on Rack main (`12772a52`), converted to WebP at quality 92 (method 6) with Pillow 13.0.0. Unrest's build is 1.0.0f11; the panel picture in `dist/` still prints 1.0.0f9. The Basstra, Electry, Fluxor and Unrest covers are copied unchanged from the same revision. Copy and version history follow the Rack `CHANGELOG.md` files and Shop texts at that revision.

Two YouTube uploads of 23 December join the media bands: `aglMxTcjKU0` on Fluxor and `qRNfpWMG9Ww` on Keyra.

## Fluxor 1.1.1f1 · 23 December 2026

The [preview](fluxor/) uses Rack main at `e8ea3201f`. The [asset record](fluxor/ASSET_PROVENANCE.json) covers the two 1508 × 690 panels and the unchanged cover. Both controls show the new 2× default. The release candidate has no Shop listing.

## Fluxor 1.1.0d1 · 23 December 2026

The [Fluxor page](fluxor/) and effects card use the local Rack Extension build on Rack main at `55c562dcf`. The [asset record](fluxor/ASSET_PROVENANCE.json) lists the original files, hashes and copy sources. The front and rear are the 1508 × 690 panel previews converted to WebP with cwebp 1.6.0 at quality 92, method 6. The 800 × 800 cover is unchanged. Fluxor is in development and has no Shop listing.

## Remit 0.7.1f1 · 23 December 2026

The Remit page names 0.7.1f1 as the latest build on Rack main, from `Examples/Remit/CHANGELOG.md` and `Docs/validation/published-build-comparison-2026-12-23.md`. The Shop still has 0.5.2, so the page keeps its Shop panels, cover, version, five machines and 20 patches. The copy said that machine and program changes crossfade. In 0.5.2 as well, the reverb fades out, the tank is cleared and the new machine fades in.

## Recut 1.1.1f1 · 23 December 2026

The Recut page names 1.1.1f1 as the latest build on Rack main, from `Examples/Recut/CHANGELOG.md` and `README.md`. The Shop still has 1.0.0, so the page keeps its Shop panels, cover and version. The copy promised cuts of up to 30 dB in each band. That is a limit inside the filters: with Tilt at zero, a loud key at full Amount cuts about 18 dB, in 1.0.0 as well.

## Shop updates · 22 December 2026

Bloomer, Keyra, Remix and Oregana take their live Shop galleries and covers, converted to WebP at quality 92 (method 6) with Pillow 13.0.0; each cover PNG is copied byte for byte. Bloomer's Shop files are its 1.0.0f6 development panels and cover, unchanged, so those files are renamed. Keyra's 3.7.2f4 Shop gallery is the build on Rack main, so its separate development panels are removed. Version history and copy follow the live Shop pages and the Rack `CHANGELOG.md` files on main (`2e867df2`).

## Public demos · 21 December 2026

The [Keyra piano performance](https://www.youtube.com/watch?v=-Sgp_-GPXSE)
and [Bloomer reverb demo](https://www.youtube.com/watch?v=IPE1eJqQpMU)
appear in the Videos tab on the Protocodus channel. The YouTube embed
metadata confirms both titles and the channel. Bloomer's existing Listen
link still opens its audio clips. The video follows them in a separate
section. No release or Shop status changed.

## Bloomer added — 18 December 2026

- **New page**: Bloomer `1.0.0f1`, a nonlinear reverb (the device once called Rebloom), from Rack `origin/main` `fde9ec515`: `Examples/Bloomer/README.md`, `CHANGELOG.md` and `SHOP.md`. Its front and rear are `dist/Bloomer_Front.png` and `dist/Bloomer_Back.png` (the panel renderer's 2x previews, 1508 × 828), converted to WebP quality 92, method 6; the cover is `dist/Bloomer_Thumbnail_800.png`, copied byte for byte. Listed with the effects as in development, before Unrest; not in the Reason Shop yet.

## Current verification — 18 December 2026

Checked every product page against Rack `origin/main` `515a5674b`, the live Reason Shop (`node scripts/catalog-live-check.mjs`) and the YouTube and SoundCloud media each Shop page embeds:

- **Live Shop (21 public listings)**: Reelism `1.0.0` (`1.0.0f5`, Shop date 18 December) moves to the published layout with its Shop gallery, cover and UTM-tagged Shop links; its development panels and cover are dropped, as the Shop files are the same bytes. Its SoundCloud set, Reelism sound demo v1 (7 tracks), is added to `product/MEDIA.json` (47 videos, 12 playlists).
- **Development builds**: panels refreshed from `dist/` for Acukoto `1.0.0f3` (rear), Aculele `1.0.0f2` (rear; `dist/` now holds it at 754 × 621), Aculyre `1.0.0f3`, Acustra `1.9.81f3`, Ceres `1.1.14f3` (rear), Press78 `1.0.8f3` (rear) and Keyra `3.5.1f1` (rear), with their version histories. Source-only notes: Basstra `3.12.2f1`, Electry `3.12.8f1`, Keyra `3.5.2d1`, Maremba `1.6.13f1` and Trancera `1.0.1f1`, whose `dist/` packages and panels are older.
- **Not shown**: Bloomer `1.0.0f1`, a nonlinear reverb added to Rack main on 17 December, has no U45, Shop copy, changelog or rear render in `dist/` yet.
- Panels converted to WebP quality 92, method 6, at full size with Pillow 13.0.0; covers copied byte for byte.

## Current verification — 16 December 2026

Checked every product page against Rack `origin/main` `0675b16`, the live Reason Shop (`node scripts/catalog-live-check.mjs`) and the YouTube and SoundCloud media each Shop page embeds:

- **Live Shop (20 public listings)**: Reboot `1.1.4` (`1.1.4f9`) and Remix `2.0.0` (`2.0.0f5`), both with Shop date 16 December, move to the published layout with their Shop galleries, covers and UTM-tagged Shop links; Binaurel moves to `1.0.0` (`1.0.0f1`, 8U panels and a new cover). Their separate development panels and thumbnails are removed. The homepage gains a "Browse extensions" link to the Protocodus catalog on the Shop.
- **Media**: two new YouTube uploads (`vpeZY7IjIXE` on Reboot, `_Lp1B12YdmY` on Reelism) and the SoundCloud playlists Reboot sound demos v1 and Binaurel sound demos v2 are added to `product/MEDIA.json` (47 videos, 11 playlists) and rendered; Reelism gets its media section.
- **Development builds**: panels refreshed from `dist/` for Acukoto and Aculele (rear), Aculyre, Acustra, Basstra, Ceres, Electry, Keyra, Oregana, Press78, Reelism, Reform, Trancera, Unrest and YouKnow. Basstra `3.12.1f1` (P-style and J-style, Play/Amp/Cab pages, recording outputs, 18 patches) and Electry `3.12.0f1` (S-style and T-style, string mic, seven recording outputs, 19 patches) are rewritten; their `dist/` panels print `3.11.0f3`, so the captions say so. Version notes for the other in-development devices follow their newest `dist/` build.
- **samplibro**: six screenshots recaptured from main `f4dd849` (0.5.0), see `product/samplibro/ASSET_PROVENANCE.json`; the similar and closeup captures are kept, as the test bridge cannot rank by similarity. Copy covers 0.4 and 0.5 (resizable side panels, grouped details, the tag dialog, the instant preview). The comparison table was rechecked for Sononym 1.6.17, AudioCortex 2.5.4, XO and Atlas: AudioCortex now lists chords, loudness and stereo width, and does not offer search by description yet.
- Panels converted to WebP quality 92, method 6, at full size with Pillow 13.0.0; covers copied byte for byte.

## Current verification — 11 December 2026

Checked every product page against Rack `origin/main` `43f324203`, the live Reason Shop (`node scripts/catalog-live-check.mjs`) and the YouTube and SoundCloud media each Shop page embeds:

- **Live Shop (18 public listings)**: Recut `1.0.0` (`1.0.0f8`, Shop date 8 December) is newly public and moves to the published layout with its Shop gallery, cover and UTM-tagged Shop links; its separate development panels and cover are dropped, as the Shop files are the same bytes.
- **Media**: two new YouTube uploads (`edFmBFvEYIE` on Keyra, `unP3KNizCMs` on Remix) and the three SoundCloud playlists the Shop pages embed but the site lacked (Acukoto, Aculele and Oregana sound demos v1) are added to `product/MEDIA.json` (45 videos, 9 playlists) and rendered. Every Shop page's YouTube and SoundCloud embeds now appear on the matching product page.
- **New page**: Reelism `1.0.0f1`, an open-reel tape machine, from `dist/` and `dist/Reelism-SHOP.md`, listed first among the effects (in development).
- **Development builds**: Remix `2.0.0f5` (5U redesign: six mixing algorithms, five curves, trims, phase invert, four CV inputs and two CV outputs; new cover; the page drops "Free", since the Shop copy prices it); Reboot `1.1.2f1` (the Computer as a third machine, fifteen sounds, 9U panel, 12 patches); Keyra `3.3.0f1` panels and copy (Resonator input, Mechanics output, Pitch, Mod and six trimmed CV inputs); Basstra `3.2.0f1` panels and cover from `dist/` (10U, six studio mics, 16 patches; source only, the newest U45 is `3.0.2f1`).
- **Source notes**: Electry `3.4.0d1` built and `3.6.0d1` in source (its `dist/` panels are still `3.0.0f3`'s, so the page keeps them and says so); Retra `1.0.1f1` (RIAA fix) in source.
- **Not shown**: the `info.lua` bumps of Ceres `1.1.10f1`, Maremba `1.6.7f1`, Oregana `0.15.8d1`, Trancera `0.9.11f1` and YouKnow `1.4.13f1` from the 8 December recalibration commit have no changelog entry or build, so their pages keep their last built versions.
- Panels converted to WebP quality 92, method 6, at full size with Pillow 13.0.0; covers copied byte for byte.

## Convretor removed — 8 December 2026

The owner dropped Convretor ("deprecating the project ... there is a better tool in the shop already"). Its page `product/convretor/`, homepage card, `llms.txt` line, sitemap entry and analytics/CTA slug are removed. It was never published on the Shop. Older entries below still mention it as it was then.

## Current verification — 8 December 2026

Checked every product page against Rack `origin/main` `d17b453a5`, the live Reason Studios Shop (`node scripts/catalog-live-check.mjs`), and YouTube uploads:

- **Live Shop (17 public listings)**: Churech `1.0.0` (`1.0.0f3`, Shop date 7 December) and Reform `0.2.0` (`0.2.0f3`, Shop date 7 December) are newly public and promoted to published layouts with their Shop galleries and UTM-tagged Shop links. Retra updated on Shop to `1.0.0` (`1.0.0f4`, new rear gallery image with 8 slot outputs and 35 CV inputs), and Respira updated on Shop to `0.10.0` (`0.10.0f1`, 6U `1508 × 828` panels with four accordion types and 14 patches).
- **Media**: Added two new YouTube uploads (`c4Ebr2bW9Ak` on Retra and `f_8pQ5OUjaU` on Recut) to `product/MEDIA.json` (`43` videos and `6` playlists in total) and rendered via `node scripts/render-media.mjs`.
- **Rack `main` (`d17b453a5`) development updates**: Synced recalibrated `ProtocodusDSP v0.25.0` builds (`Aculele 0.4.75f1`, `Acukoto 0.25.28f1`, `Aculyre 0.13.21f1`, `Acustra 1.9.76f1`, `Electry 3.0.0f3`, `Basstra 3.0.2f1`, plus `Keyra 3.0.1f1` / source `3.0.3f1` and `Reboot 0.11.0f1` / source `0.11.1f1`), updated `Electry` and `Basstra` thumbnails and 9U panels with trademark-clean copy, and refreshed rear/4U development panels.
- Panels converted to WebP quality 92, method 6, at full size with Pillow 13.0.0 (libwebp 1.6.0); covers copied byte for byte.

## Cover refresh — 3 December 2026

Replaced the older front-panel-screenshot covers for **Recut** and **Convretor** with 800 × 800 flat schematic covers in the `Tools/shop_covers/build_shop_covers.py` style matching Retra, Remit, Unrest, Remix and Reform, each centered vertically between the top edge and the wordmark at golden-ratio height (`art_h / title_top ≈ 0.618`):

- **Recut**: new five-layer flat schematic cover (`Frequency Carver`), showing a carved mint spectrum, sky-blue key/filter limits and an amber gain-reduction curve above the `RECUT` wordmark (`RE` dimmed) and Protocodus mark.
- **Convretor**: re-composed flat schematic cover (`Audio to CV`) from `Tools/shop_covers/cover_art.py:convretor()` on Rack `origin/main` (`63af6dbb8`), showing a teal audio burst traced by a gold peak envelope fanning into four true-circle CV outputs, in place of the 28 November panel-screenshot cover (`edc8016beedf`).

## Current verification — 2 December 2026

Checked every product page against Rack `origin/main` `cf5f4fe49` and the live Reason Shop (`node scripts/catalog-live-check.mjs`):

- **Live Shop**: 15 public listings. Retra 0.8.0 (`0.8.0f5`, Shop date 1 December) is now public and promoted to the published layout with its Shop gallery; Remit updated to 0.5.2 (`0.5.2f1`, Shop cover `Remit-Phosphor-Borderless.png`), matching its `dist/` panels.
- **New page**: Basstra 0.5.0f1, a modelled four-string electric bass with split-coil pickup, built-in bass amp, three cabinets and dual room microphones, added first under Acoustic &amp; modelled instruments from `dist/` and `dist/Basstra-SHOP.md`.
- **Updated development builds**: Electry 3.0.1f1 (adds built-in valve amp, three cabinets, dual mics and room ambience on the 9U Amp page, replacing the 2.10.0f1/2.11.2d1 previews and direct-only copy); Reform 1.0.0f2 (adds Smooth, anti-wash refinements, 9 trimmed CV inputs + 2 nested Freeze Gate CV inputs, and 20 symmetric patches); Retra 1.0.0f1 rear panel (8 per-slot stereo outputs and 35 trimmed CV inputs); Acustra 1.9.71f1 source note.
- Panels converted to WebP quality 92, method 6, at full size with Pillow 13.0.0 (libwebp 1.6.0).

## Current verification — 1 December 2026

Checked every product page against Rack `origin/main` `1ff2a003`: since `2370d406` only Keyra (already on the site), Reboot, Recut, Reform and Trancera changed their `info.lua`, `dist/` panels or Shop files. The live Shop is unchanged (`node scripts/catalog-live-check.mjs`: 14 listings, no drift); it reported three new YouTube uploads.

- **Versions**: Reboot 0.10.0f4, Reform 0.2.0f3 and Trancera 0.9.9f2 are each the newest build in `dist/`, so their pages drop the source-only previews and show the `dist/` panels as development builds. Trancera's 10U panels are 1457 × 1200 in `dist/`.
- **New page**: Recut 1.0.0f8, a frequency carver, from `dist/` with its Shop thumbnail as cover, listed first among the effects.
- **Covers**: Reform's card and social preview take the new `dist/Reform_Thumbnail_800.png`, copied byte for byte, in place of the front panel.
- **Copy**: Trancera's two parts (Single, Dual, Split), direct Part A and B outputs, 10U and 180 patches in nine folders; Reform's four Morph modes, Formant, Freeze A and B, seven CV inputs, two CV outputs and 16 patches; Reboot's new panel and Remote and automation; Recut from its README and `dist/Recut-SHOP.md`.
- **Media**: Reboot, Reform and Churech videos added to `product/MEDIA.json` (41 videos). The Churech video's title names 0.15.3, which is not on Rack main; the page stays at 0.15.2d6.
- Panels converted to WebP quality 92, method 6, at full size with Pillow 13.0.0 (libwebp 1.6.0).

## Current verification — 28 November 2026, second pass

Checked every product page against Rack `origin/main` `2370d406`: each device's `info.lua` version, `CHANGELOG.md`, `dist/<Name>-SHOP.md`, `dist/` panels and covers, and the Shop gallery panels for the version that is live. `dist/` panels are unchanged since `615582935`.

- **Versions**: Reboot 0.10.0f3, Trancera 0.9.6f6 and Reform 0.1.0d12 are source on main with their builds pending; their pages show the panel renderer's previews from `Examples/<Name>/Design/previews/`, captioned as previews. Electry 2.11.2d1 and Acustra 1.9.69f1 are labelled source, since their newest U45s are 2.10.0f1 and 1.9.65f1.
- **Covers**: Reboot, Electry, Retra and Convretor take the current `dist/<Name>_Thumbnail_800.png`, copied byte for byte. Published products keep their Shop covers.
- **Copy**: feature lists, rack and requirements copy, meta descriptions, home cards and `llms.txt` lines rewritten from the Shop copy and the panels wherever they described controls, inputs, patches or rack heights the devices do not have. Claims about a newer build than the Shop's are marked with that build (for example Respira's four types in 0.10.0 builds, Remit's CV in 0.5 builds). Corrected among others: Acustra and Aculele are 9U; Respira 0.1.27 is 5U with Note and Gate CV and no Bellows CV; Lamer has no CV inputs; Unrest has no CV inputs; Convretor has one mono input and a gate output; YouKnow ships 128 patches and its CV inputs are Note, Gate, Cutoff, Resonance, Volume, Amp, Sub and Noise.

## Current verification — 28 November 2026

Verified the live Reason Shop (`node scripts/catalog-live-check.mjs`, then every listing and gallery original), YouTube uploads and Rack `origin/main` `615582935`:

- **Live Shop**: 14 listings. Keyra 2.24.0 and Oregana 0.12.3 are new and move to the published layout with their Shop galleries; Acukoto 0.25.23, Aculele 0.4.70, Acustra 1.9.41 and YouKnow 1.4.11 replace their earlier versions, and Maremba's gallery is replaced at 1.6.5. Gallery originals are converted to WebP quality 92, method 6 (Pillow 11.0.0); covers are copied byte for byte.
- **Media**: seven new YouTube uploads added to `product/MEDIA.json` (Acustra, Acukoto, Aculele, Remit, Respira, and YouKnow with one Short); 38 videos and 6 playlists in all.
- **Development panels** from `dist/` on Rack main: Acustra 1.9.65f1, Aculyre 0.13.17f1, Convretor 0.2.0f7, Electry 2.10.0f1, Oregana 0.14.0f1, Reboot 0.10.0f1, Remit 0.5.2f1, Respira 0.10.0f1 and Retra 0.8.0f5. Acukoto, Aculele and Maremba drop their separate development panels, as the Shop build is the latest build on main.
- **New pages**: Churech 0.15.2d6 and Trancera (0.9.6f4 panels, source 0.9.6f5) from `dist/`, and Reform 0.1.0d3 from `Examples/Reform/Design/previews/` (no cover yet, so its card shows the front panel). Fires stays off the site.

## Current verification — 22 November 2026

Verified live Reason Shop (`node scripts/catalog-live-check.mjs`), YouTube uploads, and committed repository snapshots (`reason-rack-extension` `origin/main` `487a12e5b`, `protocodus/riffle` (then under its earlier name) `origin/main` `04de60f`, `protocodus/virtual-instrument-youknow` `origin/main` v1.4.11; Fires omitted per `origin/main` removal `2b8f1b03f`):

- **Live Shop & Media**: All 12 published Reason Shop listings (`acukoto`, `aculele`, `aculyre`, `acustra`, `binaurel`, `ceres`, `lamer`, `maremba`, `press78`, `remit`, `respira`, `youknow`) and 6 SoundCloud playlists showed zero drift (`verified_at: 2026-11-22`). Added five newly published YouTube demos (`JEvOyQ_5Q2E`, `TxTU_i6M1JE`, `wVjUOdJ9s8E` Short, `PaVVmDOACO4`, `SHkkdnzm5TQ`) to `product/MEDIA.json` (total 31 videos, 6 playlists across 15 product pages). Noted all five `nightly.link` Riffle artifact URLs returned HTTP 404 due to recent Riffle CI failures.
- **Rack Extension Panels & Covers**: Updated `unrest-rack-front/rear.webp` (`1.0.0f2`), `oregana-rack-front/rear.webp` (`0.12.5f1`), `respira-rack-rear.webp` (`0.8.0f2`), `retra-rack-front/rear.webp` (`0.7.1f2`), `lamer-rack-front/rear.webp` (`1.0.1f3` from `Design/previews/`), and `Electry_Thumbnail_800.png` (`2.5.1d2`). Documented source-only Remote updates for `Acustra` (`1.9.63f5`) and `YouKnow` (`1.4.11f5`), and native YouKnow core `1.4.11`.
- **Riffle Screenshots**: Updated all nine existing `riffle-r1-*.webp` panel screenshots and added `riffle-r1-strip.webp` (`1015x567`, R1 Strip) from Riffle `04de60f` (`18` screenshots in JSON-LD matching `ASSET_PROVENANCE.json`).
- **Catalog Organization & Page Consistency**: Reorganized `index.html` and `llms.txt` with Riffle flagship first, followed by Acoustic & modelled instruments, Synthesizers, Effects & utilities, and Tools (Podcare last), sorted most recent first within each category. Unified navigation (`Fun`), shared stylesheets, hero/section structure, and reduced text length across every product page.

## Current verification — 20 November 2026

At the owner's request (the site shows the latest snapshot in each product
repository, Fires left out), the live Shop and Rack `main` `1928031` were
checked again. `catalog-live-check.mjs` found two new public listings: Remit
0.4.0 (Shop date 20 November) and Respira 0.1.27 (18 November). Both moved into
`products` in `STORE_SNAPSHOT.json` with their Shop galleries, converted at full
size to WebP quality 92 with Pillow (libwebp 1.4.0, method 6), each cover PNG
copied byte for byte; their accepted builds, 0.4.0f18 and 0.1.27f1, are the ones
printed on the Shop rears. Both pages now use the published layout with buy
links, and Respira leaves `unpublished`. The catalog holds twelve Shop products.

Every page moved to the newest version on Rack `main`: Acukoto 0.25.22f2,
Binaurel 0.1.0f4, Electry 2.5.1d2, Keyra 2.24.4f1, Oregana 0.12.3f1, Reboot
0.5.2d1, Remit 0.4.2f3, Respira 0.7.2f1, Unrest 0.4.0d1 and YouKnow 1.4.11f4,
each built to a U45 there. Their panels come from `dist/` (Reboot's from
`Examples/Reboot/Design/previews/`, its new Broadcast Desk panel); images that
convert byte-identically to the ones shown are kept. Retra's newest version,
0.7.1d1, is source only: its page names it and keeps the 0.7.0f6 panels. Unrest's
copy follows its 8U panel (Linear, Normal or Ahead; Iron, Tube or Opto; 16
factory patches and Init), and Reboot's follows the Broadcast Desk layout.
Fires is not added.

## Earlier verification — 18 November 2026

The public Reason Shop is authoritative for availability, published versions and
the artwork presented on released product pages. Local Rack candidates remain
separately labelled. The complete URLs, dimensions and SHA-256 hashes are in
[`STORE_SNAPSHOT.json`](STORE_SNAPSHOT.json) and each product’s
`ASSET_PROVENANCE.json` under `current_shop_gallery`.

| Product | Published version | Current panel dimensions |
| --- | --- | --- |
| Acukoto Modelled Koto | 0.25.16 | 1508 × 828 |
| Aculele Modelled Ukulele | 0.4.64 | 1508 × 1104 |
| Aculyre Modelled Lyre | 0.13.5 | 1508 × 828 |
| Acustra Acoustic Guitar | 1.9.0 | 1457 × 1200 |
| Binaurel Advanced Panner | 0.1.0 | 1508 × 552 |
| Ceres Circuit-Modelled Synth | 1.1.4 | 754 × 552 |
| Lamer Degrader | 1.0.0 | 1600 × 293 |
| Maremba | 1.6.5 | 1600 × 1171 |
| Press78 FM Synth | 1.0.4 | 754 × 552 |
| YouKnow Circuit-Modelled Synth | 1.3.5 | 1600 × 1171 |

The `shop-front.webp` and `shop-rear.webp` images retain full original dimensions
and aspect ratio (WebP quality 92). Their full-size links point to the same
verified images. Every released product has the current 800 × 800 Shop cover
in WebP and an unchanged PNG for social sharing. Binaurel’s official banner is
also retained. Older files and receipts remain for historical provenance.

Acustra and Maremba retain the newer website covers recorded under
`shop_cover_refresh` on 5 November. Their homepage, social and structured-data
images use those covers; their device panels still follow the public Shop.

Ceres 1.1.4 and Press78 1.0.4 Shop pages were published on 5 November. The Shop
“Released” field still shows their original product date, 2 November; it is not
the publication date of these updates.

As checked on 6 November: Acukoto 0.18.0d1 is accepted, with its Shop page awaiting approval and automatic
publication enabled. Aculele 0.4.39d1 is accepted; Shop page 34606 contains both
YouTube demos and is awaiting approval with automatic publication enabled. It
replaced older queued page 34535. Aculyre 0.7.9d1 is
accepted, but the Shop editor only offers the older 0.7.4 article; its draft
remains unsubmitted. Respira 0.1.16d1 is awaiting device acceptance, with no Shop
page yet. All four checked public URLs return HTTP 404. Their website pages
have no purchase links. Respira's panel previews retain their actual 0.1.14d1
source labels. See the [release audit](../docs/reason-shop-status.md).

On 11 November, at the owner's request for every instrument and effect, the
catalog added Retra (0.7.0f2), and Electry (2.4.6d1) as in-development
pages, reversing Electry's earlier exclusion. Every Rack page
now shows the latest committed development panels from Rack `main`
`d8e18ad` (`dist/`, and Press78's `GUI2D` previews, which print 1.0.6f1 where
`dist/` still held 1.0.3f1); published products keep their Shop gallery in the
hero and show those panels beside their version history. Each product's
`ASSET_PROVENANCE.json` records them under `development_panels`. Lamer has no
newer render than its Shop panels. Six new YouTube uploads (Retra, Aculyre,
Respira and three Respira Shorts) were added to `MEDIA.json`. Shop
publication states were rechecked with `catalog-live-check.mjs` and are
unchanged.

On 13 November, at the owner's request, the catalog added Oregana (0.5.0d2,
panels from the Rack development branch `claude/project-thread-utg2o6`, which
is not yet on `main`; its cover is composed for the website from the rear
panel, as the device has no Shop thumbnail) and moved every product to its
latest development version on Rack `main` `06c5cb7`: Acustra
1.9.47f1, YouKnow 1.4.7f1, Retra 0.7.0f4, Keyra 2.11.0f1 and Remix 1.2.0d1,
the last two source that has not been built. Keyra's page was rewritten for
its physical model from `dist/Keyra-SHOP.md`. Every build that is not in the
Reason Shop now says "Unreleased" on its card, its page and its version
history. The Shop snapshot of 6 November was not rechecked.

Later on 13 November Keyra moved to 2.13.1f1, the candidate for its first
release, on Rack `main` `86eba58` (built at `47f095b`). Its panels are
the ones the Universal 45 packaged, rendered on macOS by the build. Recon
created the build that evening (Rack `d81faad`, the receipt under the device's
`Docs/validation/`); nobody has played it in Reason yet, and the page says so. `Keyra_Front.png` and `Keyra_Back.png` in its folder are the 0.4.14d1
files no page uses; they are left as they were.

On 15 November, at the owner's request, every Rack page moved to the newest
Universal 45 in Rack `main` `a78ae28`'s `dist/`: Binaurel 0.1.0f2, Convretor
0.1.0f2, Electry 2.4.6f1, Lamer 1.0.1f1, Maremba 1.6.5f1, Remix 1.2.0f2 and
Respira 0.1.27f2 (the final rebuilds of 10 November, committed on 14
November), Keyra 2.14.0f1 (panel C, 5U), Oregana 0.8.0f1 and YouKnow
1.4.9f1. Acukoto 0.25.18d1, Aculele 0.4.67d1, Aculyre 0.13.7d1 and Acustra
1.9.50d1 come from the Rack branch `claude/carbon-u45-2026-11-15`
(`520dcfd`, on top of `a78ae28`), built on 15 November and waiting for their
Recon check before they reach `main`; only their rear panels changed (they
passed it and reached `main` the same night). Later on 15 November Electry
moved to 2.4.9d1, built and created in Recon, with its Shop set regenerated
(the front now shows Player Feel). Newer source on `main` with no U45
(Oregana 0.9.0d1) is not shown. None of these builds
is uploaded or accepted, and every page labels them Unreleased; the Shop
versions in `STORE_SNAPSHOT.json` are unchanged and were not rechecked.
New panels were converted from `dist/` with `cwebp -q 92 -m 6`, which
reproduces the earlier files byte for byte. Where `dist/` still held the
earlier build's images (Electry, Maremba, Respira, and the fronts of Acukoto,
Aculele, Aculyre, Acustra, Binaurel, Convretor and YouKnow) the files are
kept: the rebuilds changed only the rear's printed version, so those rear
captions say which label the picture shows. Oregana's panels are the previews at `bb5f40c`,
the 0.8.0f1 build's source, because `dist/` still holds 0.6.2 images, and its
cover is now the Shop thumbnail in `dist/` in place of the one composed for
the website.

On 18 November, at the owner's request ("do the pages according to current dev
status, only do not add extension icon if not in the store and put (in
development)"), the live Shop was checked again (`catalog-live-check.mjs` and
the product pages themselves). Acukoto 0.25.16 (Shop date 12 November), Aculele
0.4.64 and Aculyre 0.13.5 (both 17 November) are published, and Maremba is
1.6.5; Respira's Shop URL still returns 404. The four moved into `products` in
`STORE_SNAPSHOT.json` with their Shop galleries, converted at full size to WebP
quality 92 with Pillow (libwebp 1.3.2, method 6), as `cwebp` is not installed in
this session; each cover PNG is copied byte for byte. The Shop shows only the
public version: Aculele's accepted 0.4.64f2 is the build its Shop copy names,
Maremba's 1.6.5f1 is printed on its Shop rear, and Acukoto's 0.25.16f1 and
Aculyre's 0.13.5f1 are inferred as the last build of each version in Rack
`dist/` (their Shop galleries still print 0.18.0d1 and 0.7.9d1). The ten Shop
products carry the Rack Extension mark on the homepage; every other product
says "Rack Extension (in development)" on its card and page, and the version
lines no longer repeat "Unreleased". Every Rack page moved to the newest build
on Rack `main` `8e7b324`, each created in Recon on 17 November: Acukoto
0.25.21f4, Aculele 0.4.70f3, Aculyre 0.13.15f3, Acustra 1.9.63f4, Ceres
1.1.8f5, Convretor 0.1.0f4, Electry 2.4.9f2, Keyra 2.24.0f3, Lamer 1.0.1f3,
Maremba 1.6.5f3, Oregana 0.9.0f4, Press78 1.0.6f4, Remix 1.2.0f4, Respira
0.1.27f4, Retra 0.7.0f6 and YouKnow 1.4.11f2. Their panels come from `dist/`
there; where an image is byte-identical to the one shown it is kept. Ceres's
`dist/` panels are still 1.1.8f2's and Lamer has none newer than its Shop
panels, so both keep what they showed; YouKnow's rear prints 1.4.11f1.
Binaurel's newest build is still 0.1.0f2.

Later on 18 November, at the owner's request ("add Reboot, Remit and Unrest,
do not add fires yet. and yes show rack extension icon"), the homepage shows the
Rack Extension mark on the ten Shop cards again (a 7 November rule had hidden
it), and the catalog added three in-development pages from Rack `main`
`ebbfa1b`. Remit's latest build is 0.4.1f1 (18 November, Rack `main` `b05547b9`, not
uploaded); its `dist/` panels print it. Unrest's latest build is 0.1.0f2 (16 November, created in
Recon), and its `dist/` panels print it. Reboot is shown at 0.4.0d2,
the version on Rack `main`, which rebuilds it around two machines and is not
yet built (the latest build is 0.2.3f1, 17 November, created in Recon); its page describes 0.4.0d2, shows that version's panel renders
from `Examples/Reboot/Design/previews/`, and uses only the device's generic
machine names. Remit and Unrest use their `dist/` Shop thumbnails; Reboot has
none, so its cover was composed for the website with a working copy of the
Rack cover builder and the two machines from its panel kit. Panels were
converted with Pillow (libwebp 1.6.0, method 6, quality 92). Fires is not
added.

Podcare retains its existing illustration.

## Video and audio inventory

[`MEDIA.json`](MEDIA.json) records all 20 public Protocodus YouTube uploads and
six SoundCloud playlists, containing 17 demos, verified on 6 November 2026.
The two Aculele performances are also included in submitted Reason Shop page 34606.
The pages embed playlists only, never standalone SoundCloud tracks. Prototype
videos and older YouKnow V1 recordings are labelled. Run
`node scripts/render-media.mjs` to regenerate the crawlable HTML.

`scripts/catalog-live-check.mjs` checks public availability, published versions,
gallery changes, new YouTube uploads, and playlist embeds.
It runs weekly and on demand, reports confirmed drift separately from network
failures, and never updates content automatically.

The older notes below document their original revisions; they do not override
the current verified publication state above.

## Historical claim research (revision-specific)

The following notes retain the earlier model research and candidate claim
boundaries; candidate-only features are not evidence of Shop publication.
The Rack READMEs, exposed properties and active DSP paths establish the described
features. The relevant source is under `Examples/<Product>` in the
[Reason Rack Extensions repository](https://github.com/protocodus/reason-rack-extensions).

- YouKnow: nonlinear oscillator/filter/amplifier/chorus path, persistent voice
  states, 100 independently authored Rack patches (99 sounds plus Init), up to
  16 voices (six by default), eight CV inputs and 43 automatable custom controls
  in the 1.3.5 Shop release. Default processing is 1x/Poly/Cubic/Normal solver/
  Normal Circuit Rate; Aging starts at 50% and Sync LFO off. Native Original
  timing, its 144-preset bank, SysEx and output menus are identified separately.
- Acustra: coupled strings, bridge/body response, hand contact, microphones and
  piezo electronics, with 1.9.0's per-contact pitch variation and player contact
  on the body. Four body choices, two active woods, four tunings and eight
  Rack patches follow the exposed edition. Desktop-only features are omitted.
- Maremba: bar/tine modes, nonlinear contact, resonators, sympathetic coupling,
  membranes, Close/Room/Piezo paths, seven audio outputs and 20 Rack patches.
  Drive affects Main; direct captures retain their independent calibration.
- Ceres: 1.0.3f1 circuit-modelled Rack candidate for Reason 14 or later,
  with 1–16 voices per layer, Mono/Double layering, mixed saw/pulse/sine/noise
  sources, resonant high-/low-pass filters, filter and amplifier envelopes,
  PWM, SUB and ring modulation, velocity response and Sustain I/II. Front
  BRILLIANCE/RESONANCE levers and rear EXT IN support tonal control and external
  audio modulation; no CV inputs are claimed. The 6RU edition has 23 accepted
  patches: 13 labelled Classic Estimates, nine modern basses/plucks/pads and
  Init, all with 1.8-cent drift and 0.5-cent voice spread, and output trims
  lowered where loud chords drove the peak guard. Classic patches project the original table through the available Rack
  controls; no measured hardware-equivalence claim is made. Voice count and
  1x/2x/4x quality are saved with the patch; Init uses four voices, Mono and 1x.
  Stereo-linked final sample-peak protection has a −1 dBFS ceiling, immediate
  attack and 50 ms recovery, without added latency or makeup gain. Native
  timing results do not establish a Reason CPU-meter improvement. The page
  labels this as a forthcoming candidate: Reason Shop acceptance and publication
  are pending, with no public U45 download. Feature authority is recorded in
  `ceres/ASSET_PROVENANCE.json`, including the release player guide, parameter
  manifest, accepted bank comparison and output-protection source.
- Press78: two-operator FM, per-operator envelopes, LFO, chorus and output
  circuit, the rear Preamp/AUX/Phones stage with Ideal, low-battery and AC
  power, Double's two units with spread and detune, front pitch and modulation
  wheels, twelve voices, Note/Gate/FM/Level CV and stereo outputs, from its
  `SHOP.md` and README at 0.1.13b9. The factory bank is not described: commercial
  redistribution of the imported bank has not been cleared (Press78 README).
- Aculele: soprano, concert and tenor bodies; spruce, mahogany or maple; nylon
  or fluorocarbon strings in standard (re-entrant), Low G or D tuning; finger,
  pick, thumb and strum playing, the strum down with the nail and up with the
  pad (the thumb's upstroke on its nail), with keyswitched strokes and a held
  F0 chuck that also stops sustained strings; upper body resonances spread at
  the density counted on a measured ukulele top; chord-book shapes, open
  strings only in first position; stereo mic, mono mic and piezo capture; a
  direct piezo output; every patch at -9 VU with bodies, woods, techniques and
  captures within 1.5 dB, behind the shared output limiter; Note/Gate CV; rear
  oversampling and piezo blend polarity; seven factory patches; from the Rack
  README at 0.4.13d1 and the canonical README. Body dimensions are described as
  published, not measured; no other manufacturer's name appears on the page.
- Respira: the mod wheel as the hand on the bellows, no reed sounding without
  air, simulated steel reeds in their own chambers, eight registers over five
  ranks, Assist, Air, aftertouch as a half-pressed key, the bass box, the
  split keyboard's bass and chord buttons, pitch bend, the mechanism's knocks
  with or without air (the owner's 2026-10-28 exception), Momentum, Mechanics
  and oversampling on the rear, a dry stereo output and eight register patches
  plus Init, from the Rack README at 0.1.0d7 and the canonical README.
- Aculyre: one bridge bar on a modal soundbox so idle strings ring in sympathy,
  a 16-string steel or nylon lyre harp and a six-string gut lyre with a 20 ms
  crossfade between them, finger/nail/pick, pluck position and angle, release,
  mute, sympathy, sharping levers, the live string display, hand tuning and
  pluck scatter, a piezo under the bridge bar blended with the microphones,
  every patch at -9 VU through either, Width and oversampling on the rear,
  Note/Gate CV, stereo outputs and nine factory patches, from the Rack README
  at 0.5.0d1 and the canonical README. Aculyre 0.6.0, not yet merged, is not
  described.
- None of the three has been built with the Jukebox SDK or loaded in Reason.
  Their pages name no Reason version, no CPU figure and no sound claim beyond
  what the models do; requirements and banks are confirmed at release.
- Lamer: genuine MP3/Vorbis encoding and decoding, spectral bit allocation,
  quantization, repeated generations, prefilters and latency-aligned dry/wet.
  Bitrate is a coding target. Encoder changes and Bitrate Crossfade remain
  manual preferences, rather than sequencer-automatable controls.

## Store and demo verification

The [Protocodus Reason Shop catalog](https://www.reasonstudios.com/shop/browse/?developer=Protocodus)
lists four published products: [YouKnow](https://www.reasonstudios.com/shop/rack-extension/youknow-circuit-modelled-synth/),
[Maremba](https://www.reasonstudios.com/shop/rack-extension/maremba/),
[Acustra](https://www.reasonstudios.com/shop/rack-extension/acustra-acoustic-guitar/)
and [Lamer Degrader](https://www.reasonstudios.com/shop/rack-extension/lamer-degrader/).
Ceres and Press78 retain their upcoming-product status; Aculele, Respira
and Aculyre join them as coming soon.

The following [SoundCloud sets page](https://soundcloud.com/protocodus/sets)
observations are retained from the 16 October review; audio and video were not
refreshed or reverified in this image update:

| Product | Playlist | Public tracks at review |
| --- | --- | --- |
| YouKnow | [2299308180](https://soundcloud.com/protocodus/sets/youknow-sound-demos-v1) | 7 |
| Maremba | [2308692153](https://soundcloud.com/protocodus/sets/maremba-sound-demos-v1) | 5 |
| Acustra | [2307313401](https://soundcloud.com/protocodus/sets/acustra-sound-demos-v1) | 0; empty player omitted |

Both playable embeds share the original YouKnow dark treatment in the shared
stylesheet: source accent `#03422e`, artwork hidden, nonvisual player, inversion
filter and a forced-colors override. Lamer's existing local video is retained.

## Validation history

### Coming-soon refresh — 28 October 2026

Aculele, Respira and Aculyre pages and media follow Rack main `88c0d09e`:
Aculele 0.4.13d1, Respira 0.1.0d7 and Aculyre 0.5.0d1. The panels were
re-rendered by each device's own renderer and converted as before; Respira's
front is byte-identical to its 0.1.0d1 WebP, so only its rear and thumbnail
change. Each `ASSET_PROVENANCE.json` keeps the 27 October records under
`earlier_reviews`. Work that is only on branches (Aculyre 0.6.0, Keyra's
upright mode) is not described. None of the three has been built with the
Jukebox SDK.

The other coming-soon pages follow the same revision. Ceres moves from the
1.0.0f1 candidate to the built 1.0.3f1 first-release candidate: its rear panel
and player guide are the Rack repository's `dist/` copies, and the front and
thumbnail are byte-identical. Press78 (0.1.13b9) shows
their current panels, whose fronts add pitch and modulation wheels, Double on
Press78; its page describes those.
Newer Ceres source (1.0.5f1, CPU work) was built for Recon on 27 October but
has no release materials, so the page stays on 1.0.3f1.

### Aculele, Respira and Aculyre coming soon — 27 October 2026

Three coming-soon catalog cards, product pages and availability rows are added.
Their panels are 2x development previews rendered by each device's own panel
renderer from the revisions in its `ASSET_PROVENANCE.json`, converted to WebP at
quality 90 and method 6 without cropping. Each 800 × 800 thumbnail follows the
Shop thumbnail layout (the front panel on the Protocodus background, the name in
the panel's lettering with its RE pair at half opacity, a one-line description,
the Protocodus logo at the bottom); the thumbnails also serve as the pages'
social images. The panels were rendered while each instrument's first pass was
still under way; they are replaced once each first pass is done.
Respira's images and thumbnail were refreshed twice the same day: from its
redesigned panel (darker oxblood finish, the gauge over Air and Keyboard), then
from the red panel the owner chose, whose wordmark is solid white with no
dimmed RE pair; its thumbnail's wordmark follows the panel.
Aculele's rear image was refreshed from its 0.3.0d1 panels, which add the F0
chuck keyswitch; its front and thumbnail are byte-identical to the first ones.
Aculyre's merged panels are byte-identical to the ones first published.

### Public Shop media review — 27 October 2026

Current public Shop HTML supplies the front/rear gallery and thumbnail URLs.
Exact downloaded PNG hashes, dimensions and source URLs are recorded in the four
released products' `ASSET_PROVENANCE.json` files. YouKnow, Maremba and Acustra
panels and their proportional aliases now follow those public images. Lamer's
existing PNGs and thumbnail already match the current Shop originals and retain
their bytes. Existing PDF, audio and video files are outside this refresh.

The sections below describe their dated revisions, including superseded media;
they are historical records rather than claims about the current image files.

### Ceres first-release candidate — 23 October 2026

Only Ceres's catalog card, product page, availability row and matching media
change. Version 1.0.0f1 remains a candidate pending Reason Shop acceptance and
publication. The source handoff is `Examples/Ceres/Release/1.0.0f1/` in the Rack
repository; all source paths and the engine revision are recorded in
[`ceres/ASSET_PROVENANCE.json`](ceres/ASSET_PROVENANCE.json).

The three PNGs and player-guide PDF are exact release-material copies. Front
and back panels show Init in Mono, four voices per layer and 1x quality; the rear
prints 1.0.0f1. Both WebPs preserve the complete 754 × 414 panels, converted at
quality 90 and method 6. The thumbnail is 800 × 800. The accepted 23-patch bank
retains all 1,518 saved control values, including its output trims; earlier
calibration on the 0.6.1 engine is not a current-level claim.

| Ceres web asset | Verified SHA-256 |
| --- | --- |
| [`Ceres_Front.png`](ceres/Ceres_Front.png) | `c8269ea6b55d8463b1f5194280663363ce6f99c8f8d54cabb42b53599b470f91` |
| [`Ceres_Back.png`](ceres/Ceres_Back.png) | `f31f550b09afc9625d15f8a2359fd2cb680b6fe6e716cd1f7fa26c85974a0c75` |
| [`Ceres_Thumbnail_800.png`](ceres/Ceres_Thumbnail_800.png) | `299dca08001bfb8b162894a2b19543bee66889f5b363424ae46b85e792b570e1` |
| [`Ceres_User_Guide.pdf`](ceres/Ceres_User_Guide.pdf) | `8b32fb060d4b761aefee65bd955ce5b4bd7abfd1c6c3e255380f34cdd4b0aa16` |
| [`ceres-rack-front.webp`](ceres/ceres-rack-front.webp) | `6674d8bbc13b775a70a040918a3be0306e3c25c71a6081469fe7e954d0757b26` |
| [`ceres-rack-rear.webp`](ceres/ceres-rack-rear.webp) | `1cc3872409f11162a5ca1af6ef3323beb3a3f5afe33748989af6e1f33910371e` |

The scoped `ceres/.gitattributes` marks PDFs as binary. A fresh Git checkout
with `core.autocrlf=true` preserves the guide's exact bytes and valid xref
offsets. Local references and fragments, all asset hashes, desktop/mobile
layout, navigation/background checks and `git diff --check` pass. Public U45
artifacts are not distributed by this site.

### YouKnow refresh — 18 October 2026

Only YouKnow's homepage card/social image, product copy, release history and
media are refreshed in this change. The public Reason Shop still lists 1.3.0,
released 13 October 2026; the page labels 1.3.2 as an unreleased Rack candidate.
The 16 October Circuit Rate and VCA calibration changes are identified as later
candidate work rather than features of the 13 October Shop publication.
Native 1.3.2 source and development-package availability remain separate from
Rack acceptance. Native timing gains are not presented as Reason CPU results.
The existing V1 SoundCloud recordings are explicitly labelled as earlier demos.

Raw PNGs and the PDF are copied byte-for-byte from the fresh Rack handoff;
WebPs use Pillow 11.0.0, quality 90 and method 6. Proportional variants use
Lanczos resizing. The square thumbnail keeps the company background, front panel and large
product name, with the official Protocodus logo at the bottom.
The subsequent panel refresh refines control-group centering, label alignment
and padding without changing the controls or sound settings. Separate media
cache keys identify the refreshed source panels. The latest display refresh leaves
both free LFO numeric readouts (RATE and DLY) blank, retains synced note
divisions and descriptive control tooltips, and changes no physical control
law, timing or audio. The front slider spacing update adds a common gap above
slider labels and an even margin below visible sliders, retaining the same
controls and sound settings.
`youknow/ASSET_PROVENANCE.json` retains the older published-media receipt and
records all new input/output hashes, sizes, dimensions and source identity.

### Earlier catalog review — 16 October 2026

The catalog, seven instrument details and availability page were checked at
1440, 768 and 390 pixels wide. Local links/fragments, unique IDs, image paths
and declared image ratios were checked. Existing navigation/background checks
and `git diff --check` pass. The historical development manifest remains at
`../docs/history/development-2026-10-06.json`. The separate public releases page
and its archive were removed on 5 November 2026; product pages retain their own version notes.
