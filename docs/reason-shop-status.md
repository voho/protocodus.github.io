# Reason release audit — 6 November 2026

Checked the signed-in developer version history and Shop page manager against
the public [Protocodus catalog](https://www.reasonstudios.com/shop/browse/?developer=Protocodus)
and each listing. A developer-portal “released” row alone does not establish
that a Shop page is public.

## Public check — 2 January 2027

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover, video or playlist change since 1 January. The site now follows Rack main at `82aac22e`; none of the builds newer than the Shop's is public yet.

- Version histories: built are Fluxor 1.6.6f1, Furry 1.0.3f1 and Lamer 2.0.8f1. Basstra 3.14.9f1 and Electry 3.14.18f1 are source only, so their panels stay those of 3.14.4f1 and 3.14.8f1.
- Furry: the page now has the Sidechain inputs, and says that only expansion is matched in level. Its recordings are from before compression kept its gain.
- Panels: Fluxor's front and rear, and the rears of Furry and Lamer, replaced from `dist/`, with Furry's user guide. The fronts of Furry and Lamer are unchanged.
- Recordings: eight of Basstra's (engine 3.14.12) and Electry's T British Crunch (3.14.19) imported again.
- Maremba: dsp-product-lib replaced the Ambient Cathedral Bloom recording with one of a vibraphone, which no Rack version has yet. The page keeps the old recording until one does.

## Recordings and layout — 1 January 2027

The SoundCloud players are gone (owner, 2027-01-01): all 31 device pages play their own recordings from `product/DEMOS.json`, 225 in all. The instruments' come from dsp-product-lib's committed demos and the effects' from Rack main (`Examples/<Name>/Docs/audio/`). Churech, Fluxor, Reform, Remit and Retra had none and got new ones, dry and then through the device. Furry plays the three drum clips of its 0.2.2d4 update and four new ones (owner, 2027-01-01). Each page names the engine version it plays and says when that is newer than the Shop's. The pages share one grid, one type scale and a bar with the Shop buttons, in `assets/css/device.css`.

## New page layout — 1 January 2027

All 31 device pages now follow [docs/product-pages.md](product-pages.md) (owner, 2027-01-02): availability and a claim, panels and demos, five answers, and a version history for players. Everything newer than the Shop's version is one Next update entry. The notes below on "source only" versions and introductions to the histories describe the pages before this. The original device references were Rack main `2af587fb` and `16c0f912` for Furry, Streng and Perec.

## New pages — 1 January 2027

Furry, Streng and Perec have pages (owner, 2027-01-02), so every device on Rack main (`16c0f912`) now has one. All three are in development. Streng has a browser player. None has a Reason Shop offer.

- Furry 1.0.0f1 is a locally verified release candidate. Its panels and cover come from Rack `35cb827df` in `dist/`. The page includes matched dry, expansion and compression examples and explains automatic level matching and Color CV.
- Streng 0.62.0d1 has a locally verified U45 and no Shop release. Its panel and three-instrument cover come from Rack `adaa0ded5`. The [browser player](/fun/streng/) includes the keyboard and microphone mixer. Its DSP revision is recorded in `fun/streng/dsp/SOURCE.txt`.
- Perec 0.7.8d1 is source only; there is no build yet.
- Perec's cover uses its front panel. Replace it when the device has a cover in `dist/`.

## Public check — 1 January 2027

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover, video or playlist change since 31 December. The site now follows Rack main at `2af587fb`; none of the builds newer than the Shop's is public yet.

- Version histories: built are Basstra 3.14.4f1 and Electry 3.14.8f1. Basstra 3.14.6f1 and Electry 3.14.13f1 are source only and stand in the introductions to their histories. Source only, with an entry each: Acukoto 1.0.28f1, Aculele 1.0.25f1, Aculyre 1.0.31f1, Acustra 1.9.121f1, Ceres 1.2.2f1, Keyra 4.3.6f1, Maremba 1.10.5f1, Oregana 1.0.7f1, Press78 1.2.8f1, Reboot 1.1.10f1, Reika 1.0.2f1 and YouKnow 1.5.15f1.
- No entry: Respira 0.11.5f1 and Trancera 1.1.7f1. They change only how broken MIDI messages and MIDI files are read, which a player in Reason does not meet.
- Panels and covers: Basstra's and Electry's fronts, rears and covers replaced from `dist/`. Bloomer's cover on Rack main was redrawn; the site keeps the Shop's until the listing changes.
- Preset demos: no recording a page plays has changed.

## Public check — 31 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover or playlist change since 30 December. The site now follows Rack main at `ad2e3a9a`; none of the builds newer than the Shop's is public yet.

- Videos: `4ScJwkIMv2o` (Maremba) and `uiUPIpzZo1k` (Remit). They show the handpan and the 2026 machine, which the Shop releases do not have, and a line above the videos says so.
- Version histories: built are Basstra 3.14.3f1, Electry 3.14.3f1, Ceres 1.2.0f7, Press78 1.2.4f2 and YouKnow 1.5.7f1. Basstra and Electry 3.14.3f2 are source only and stand in the introductions to their histories; 3.13.0f1 now has an entry in each.
- Panels and covers: Basstra's and Electry's fronts, rears and covers replaced from `dist/`, and the rears of Ceres, Press78 and YouKnow. Their fronts are unchanged.
- Covers: Rack main has a new cover for Maremba. The site keeps the Shop's until the listing changes.
- Preset demos: no recording a page plays has changed.

## Public check — 30 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover or playlist change since 29 December. The site now follows Rack main at `9a996b57`; none of the builds newer than the Shop's is public yet.

- Videos: seven uploads of 29 December, one each for Recut, Acustra, Aculele, Aculyre, Acukoto, Ceres and Press78. The first five play builds newer than the Shop's (Recut's shows the 1.1 panel; Acustra 1.9.117f1, Aculele 1.0.21f1, Aculyre 1.0.25f1, Acukoto 1.0.23f1), and a line above the videos says so. The descriptions of the Ceres and Press78 videos name no build.
- Version histories: built are Maremba 1.10.3f1 and Remit 1.0.4f2; source only are Acustra 1.9.117f1 and Aculele 1.0.21f1. Fluxor 1.6.3f1 was already on the site.
- Panels: the rears of Maremba 1.10.3f1 and Remit 1.0.4f2 replaced from `dist/`. Their fronts are unchanged.
- Covers: Rack main has new covers for Aculyre, Acustra, Ceres and Press78. The site keeps the Shop's until the listings change.
- Preset demos: no recording a page plays has changed.

## Public check — 29 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover or playlist change since 28 December. The site now follows Rack main at `752d7dc8`; none of the builds newer than the Shop's is public yet.

- Version histories: new entries for eight products. Built: Electry 3.12.42f1 and Bloomer 1.0.2f1. Source only: Keyra 4.3.2f1, Maremba 1.10.3f1, Oregana 1.0.3f1, Reelism 1.3.3f1 and Reform 1.1.3f1. Electry 3.13.0f1 and Basstra 3.13.0f1 are source only and stand in the introductions to their histories, because the first entry must be the build the panels show. Fluxor 1.6.2f1 was already on the site.
- Panels: Electry's rear replaced from `dist/`, and Bloomer's 1.0.2f1 panels added. The rear panels of Keyra, Oregana and Reform in `dist/` already print versions with no U45, so the site keeps those of the last build. Aculele's are the same pictures at a smaller size.
- Videos: `llLsU2rT9nI` replaces Reika's `z0QCIzDNS80`, which is no longer on YouTube. `RT2qBYVwhAs`, a new upload of Reelism's nine-deck comparison, replaces `_Lp1B12YdmY` at the owner's request. The old one is listed under `removed_videos` in `product/MEDIA.json`, so the live check does not ask for it again.
- Preset demos: no recording a page plays has changed.

## Fluxor 1.6.3f1 · 29 December 2026

The [Fluxor preview](../product/fluxor/) shows [Rack 1.6.3f1](https://github.com/protocodus/reason-rack-extensions/commit/b5525d5a344e12e889892531d176c6e84d9f4562). Steps and Latch switch more smoothly on soft notes. The 20 factory patches keep their settings. Fluxor remains in development with no Shop link.

## Fluxor candidate · 29 December 2026

The [Fluxor preview](../product/fluxor/) shows [Rack 1.6.2f1](https://github.com/protocodus/reason-rack-extensions/commit/8a1ef43bd17111077feec810d17342fed5b045c8). It includes five stereo positions in Steps, a longer hold in Latch and 20 factory patches. Fluxor remains in development. Its Shop status has not changed.

## Fluxor candidate · 28 December 2026

After the catalogue check below, the [Fluxor preview](../product/fluxor/) moved to [Rack 1.6.1f1](https://github.com/protocodus/reason-rack-extensions/commit/bb3a896dce7ffe6ec2dd83dddeab040c2813c9c7). Its history now includes 1.5.4f1 as source only and both 1.6.0f1 and 1.6.1f1 as built candidates. The new panels and cover describe the development build. Shop availability is unchanged.

## Public check — 28 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover or playlist change since 27 December. The site now follows Rack main at `527b1f30`; none of the builds newer than the Shop's is public yet.

- Version histories: new entries for twenty-two products. Built: Basstra 3.12.31f1, Ceres 1.2.0f5, Electry 3.12.41f1, Keyra 4.3.1f2, Lamer 2.0.5f1, Oregana 1.0.1f2, Press78 1.2.4f1, Reika 1.0.0f6, Respira 0.11.1f1, Retra 1.0.4f1 and YouKnow 1.5.6f2. Source only: Aculele 1.0.20f1, Aculyre 1.0.25f1, Acustra 1.9.116f1, Bloomer 1.0.2f1, Churech 1.1.2f1, Fluxor 1.5.4f1, Maremba 1.10.2f1, Oregana 1.0.2f1, Recut 1.1.3f1, Reelism 1.3.2f1, Reform 1.1.2f1, Respira 0.11.4f1 and Trancera 1.1.1f1. Fluxor 1.5.4f1 stands in the introduction to its history, because the first entry must be the build its panels show (`tests/catalog-check.mjs`); give it an entry when it is built.
- Panels: development panels replaced from `dist/` for the eleven built products, and added for Retra, whose logo and rear differ from the Shop's. Reika has a new cover.
- Preset demos: Reika (engine 1.0.0, re-rendered on 27 December) and Respira (0.11.3) re-encoded from `dsp-product-lib`. The recordings of the others are unchanged.
- Video: `z0QCIzDNS80`, the first Reika video, is on its page.

## Public check — 27 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery, cover, video or playlist change since 24 December. The site now follows Rack main at `d7785af4`; none of the builds newer than the Shop's is public yet.

- Version histories: every product with a page has a newer build on Rack main since 24 December, and each has a new entry. YouKnow, Maremba and Keyra are now built past their Shop release (1.5.4f1, 1.10.1f1, 4.3.0f1).
- Panels: development panels replaced from `dist/`, and added for Keyra, Maremba, Respira, Recut, Reelism and Remit, whose new panels differ from the Shop's. Captions name the version the panel prints, which can trail the build. Basstra and Electry have new covers.
- Preset demos: Acustra (engine 1.9.115), Maremba (1.10.0), Keyra (4.3.0) and Oregana (0.16.0) re-encoded from `dsp-product-lib`. Maremba's Handpan Fingertip Ring replaces Hard Acrylic Virtuoso, as in the product library.
- New page: Reika 1.0.0f1 (in development, no Shop listing), added at the owner's request with panels and cover from `dist/` and eleven demos from `dsp-product-lib`.

## Public check — 24 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). The same twenty-two products are public, with no version, gallery or cover change since 22 December. The site's version histories now follow Rack main at `12772a52`; none of the builds newer than the Shop's is public yet.

## Public check — 22 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). Twenty-two products are public. Bloomer 1.0.0 (`bloomer-nonlinear-space`, Shop date 22 December; accepted 1.0.0f6, its rear prints 1.0.0f6) is new. Its Shop front, rear and cover are byte for byte `dist/Bloomer_Front.png`, `dist/Bloomer_Back.png` and `dist/Bloomer_Thumbnail_800.png` of 1.0.0f6; Rack main has 1.0.0f9, bit-exact with 1.0.0f6. Three listings updated: Keyra 3.7.2 (rear prints 3.7.2f4, the build on Rack main), Remix 2.0.1 (rear prints 2.0.1f1; Rack main has 2.0.1f2) and Oregana 0.14.0 (rear prints 0.14.0f1; Rack main has 0.15.11d1). Reform 1.0.0f9 is on Rack main but the Shop still lists 0.2.0. The Keyra page now embeds the SoundCloud set `keyra-sound-demos-v3`, and the Remix and Reform videos uploaded on 21 December are on their pages.

## Public check — 18 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). Twenty-one products are public: Reelism 1.0.0 (`reelism-tape-machine`, Shop date 18 December; accepted 1.0.0f5, its rear prints 1.0.0f5) is new. Its Shop front, rear and cover are byte for byte `dist/Reelism_Front.png`, `dist/Reelism_Back.png` and `dist/Reelism_Thumbnail_800.png` on Rack main, and its page embeds the Reelism sound demo v1 SoundCloud set and video `_Lp1B12YdmY`. The other twenty are unchanged since 16 December.

## Public check — 16 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). Twenty products are public: Reboot 1.1.4 (`reboot-sound-chip-synth`, Shop date 16 December, $29; accepted 1.1.4f9) and Remix 2.0.0 (`remix-crossfader`, Shop date 16 December, free; accepted 2.0.0f5) are new, and Binaurel updated to 1.0.0 (accepted 1.0.0f1; Shop date still 4 November). Their Shop gallery originals are byte for byte the panels in Rack `dist/`. The other seventeen are unchanged since 11 December.

## Public check — 11 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). Eighteen products are public: Recut 1.0.0 (`recut-frequency-carver`, Shop date 8 December) is new; its Shop front and rear are byte for byte the 1.0.0f8 panels in Rack `dist/`. The other seventeen are unchanged since 8 December.

## Public check — 8 December 2026

Checked the public listings (`node scripts/catalog-live-check.mjs`). Seventeen products are public: Churech 1.0.0 (`churech-saint-reverb`, Shop date 7 December; rear prints 1.0.0f3) and Reform 0.2.0 (`reform-sound-morpher`, Shop date 7 December; rear prints 0.2.0f3) are newly published, Retra updated to 1.0.0 (rear prints 1.0.0f4, adding `Retra_Shop_Hero.png` and `Retra_Back_1.0.0f4.png`), and Respira updated to 0.10.0 (rear prints 0.10.0f1 with `1508 × 828` 6U panels).

## Public check — 2 December 2026

Checked the public listings only (`node scripts/catalog-live-check.mjs`). Fifteen products are public: Retra 0.8.0 (`retra-retro-processor`, Shop date 1 December; rear prints 0.8.0f5) is new, and Remit updated to 0.5.2 (rear prints `v0.5.2f1`, Shop cover updated to `Remit-Phosphor-Borderless.png`).

## Public check — 1 December 2026

Checked the public listings only (`node scripts/catalog-live-check.mjs`). The
same fourteen products are public at the versions below; nothing changed since
28 November.

## Public check — 28 November 2026

Checked the public listings only. Fourteen products are public. New since
20 November: Keyra 2.24.0 (`keyra-modelled-grand-piano`, Shop date 24
November; its rear prints no build, 2.24.0f3 is inferred from Rack dist/) and
Oregana 0.12.3 (`oregana-church-organ`, Shop date 24 November; the only 0.12.3
build is 0.12.3f1, but the gallery shows the 0.12.5f1 panels). Updated pages:
Acukoto 0.25.23 (rear prints 0.25.23f2), Aculele 0.4.70 (0.4.70f6), Acustra
1.9.41 (1.9.41f2) and YouKnow 1.4.11 (accepted 1.4.11f4). Maremba stays 1.6.5
with a new gallery whose rear prints 1.6.5f4. The Shop Released field keeps each
product's first date, so the date an update went public is not recorded here.

## Public check — 20 November 2026

Checked the public listings only. Twelve products are public: the ten below and
in the 18 November note, plus Remit 0.4.0 (Shop date 20 November, its Shop rear
prints 0.4.0f18) and Respira 0.1.27 (Shop date 18 November, its Shop rear prints
0.1.27f1). Respira's long-pending page is now live at
`respira-bellows-accordion`; Remit's is `remit-digital-reverberator`. Nothing
is pending in `STORE_SNAPSHOT.json`.

## Public check — 18 November 2026

Checked the public listings only, without the developer portal. Ten products
are public: the seven below, with Maremba now at 1.6.5, and Acukoto 0.25.16
(Shop date 12 November), Aculele 0.4.64 and Aculyre 0.13.5 (both 17 November).
Respira's Shop URL still returns 404. The accepted builds recorded for the new
releases are Aculele 0.4.64f2 (from its Shop copy) and Maremba 1.6.5f1 (printed
on its Shop rear); Acukoto 0.25.16f1 and Aculyre 0.13.5f1 are inferred as the
last build of each version in Rack `dist/` and are not read from the portal.
The tables below are the 6 November audit, unchanged.

## Public releases

All seven public products have their latest accepted device version in the Shop.

| Product | Latest accepted device | Public Shop version |
| --- | --- | --- |
| [Acustra](https://www.reasonstudios.com/shop/rack-extension/acustra-acoustic-guitar/) | 1.9.0d2 | 1.9.0 |
| [Binaurel](https://www.reasonstudios.com/shop/rack-extension/binaurel-advanced-panner/) | 0.1.0d26 | 0.1.0 |
| [Ceres](https://www.reasonstudios.com/shop/rack-extension/ceres-circuit-modelled-synth/) | 1.1.4f1 | 1.1.4 |
| [Lamer](https://www.reasonstudios.com/shop/rack-extension/lamer-degrader/) | 1.0.0f10 | 1.0.0 |
| [Maremba](https://www.reasonstudios.com/shop/rack-extension/maremba/) | 1.5.7f5 | 1.5.7 |
| [Press78](https://www.reasonstudios.com/shop/rack-extension/press78-fm-synth/) | 1.0.4f1 | 1.0.4 |
| [YouKnow](https://www.reasonstudios.com/shop/rack-extension/youknow-circuit-modelled-synth/) | 1.3.5f5 | 1.3.5 |

Ceres and Press78 pages were published on 5 November. Their Shop “Released”
fields still show 2 November, the original product date. The snapshot stores
these dates separately. Their website versions, schema, panel images, covers
and release notes now follow the current listings.

Acustra 1.9.19d1 is still testing; it does not supersede the public 1.9.0 release.

## Not yet public

| Product | Device status | Shop page | Next step |
| --- | --- | --- | --- |
| Acukoto | 0.18.0d1 accepted; 0.18.0 release row exists | 0.18.0 waiting for approval | Await Reason's page review; publish on approval is enabled |
| Aculele | 0.4.39d1 accepted; 0.4.39 release row exists | Page 34606, containing both demos, is waiting for approval | Publish on approval is enabled; older queued page 34535 was replaced |
| Aculyre | 0.7.9d1 accepted; latest release row is 0.7.4 | Draft's Article selector only offers 0.7.4 | Reason must make the accepted 0.7.9 article available; then select it and submit the draft |
| Respira | 0.1.16d1 submitted for device acceptance | No Shop page yet | Await device acceptance before Shop submission |

Aculyre's draft copy describes 0.7.9. It was left unsubmitted to avoid publishing
that copy against 0.7.4. Aculele's existing copy, artwork and price were retained
when submitting its page. All four checked public URLs returned HTTP 404 and
none appeared in the public developer catalog.

Aculele's submitted page and website include these two videos:

- [Tarantella napoletana](https://www.youtube.com/watch?v=7rh4ti-U3T4)
- [Aloha ʻOe](https://www.youtube.com/watch?v=m5cxwdFxrjY)

After the demos were added, the owner authorised publication. The latest
accepted device was rechecked as 0.4.39d1, with Shop article 0.4.39. Page 34606
was submitted with publish on approval enabled. Reason's "Save and overwrite"
action replaced older queued page 34535; the manager now shows one Aculele
page waiting for approval. Its public URL still returns HTTP 404, so Shop
publication remains pending Reason's review.

Keyra 0.4.14d1, Convretor 0.1.0d9 and Electry 1.2.8d1 are testing, with no
accepted device versions. Legacy REPAN and YouKnow106 entries are also testing.
Remix has no accepted version in Manage Products; its latest observed build
failed. These are not releases. Electry remains excluded from the site.
Convretor was dropped on 8 December 2026 and its site page removed.

## Website checks

[`STORE_SNAPSHOT.json`](../product/STORE_SNAPSHOT.json) records public versions,
accepted device versions, current artwork hashes and pending publication stages.
Product provenance and visible availability must agree with that snapshot.
Respira's older panel previews remain labelled 0.1.14d1 while its submission
status identifies 0.1.16d1.

The existing weekly/manual public catalog check watches the developer listing,
the four pending page URLs, published versions and artwork. It reports new
publications or drift for review; it does not infer acceptance from a build or
publish a product automatically.
