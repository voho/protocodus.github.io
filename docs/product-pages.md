# Device pages

Every Rack Extension page under `product/` has the same five parts in the same
order (owner, 2027-01-01). Its job is to send visitors to the Reason Shop, so it
leads with what sells: a bold claim, screenshots and audio demos. It informs in few
words. Podcare, Stemmer, Samplay and samplibro are not devices and have their own pages.

| Part | Section | Holds |
| --- | --- | --- |
| 1. Can I get it? | `#top` | Name, the claim, then the Shop badge with Buy and Try it free, or "In development · not in the Reason Shop yet". The version, the front panel, a description of one to three sentences and three facts. |
| 2. See and hear it | `#rack`, then `#listen`, `#watch`, `#demo`, `#presets` | The back panel with what it connects, the specifications, then every video, playlist and preset demo. |
| 3. What is it? | `#details` | Five answers in this order, then "What you can control": four to eight short list items. |
| 4. What changed? | `#versions` | The version history, newest first. |
| 5. Support | `#support` | The contact address. |

The five answers, 60 words each at most:

- **What it models** the real thing and its parts. An effect that models nothing
  uses **What it does**.
- **How it works** the method, in words a musician follows.
- **Why it's good** what that gives the player that a sample library, a plain
  crossfade or a static EQ does not.
- **How it sounds** the range of tone, in words for sound.
- **In your songs** two or three concrete uses in an arrangement.

## The claim

One line under the name, at most 65 characters, as bold as the facts allow: "Five
pianos. Five microphones. Zero samples." It must be true of the version in the Shop,
or of the latest version for a device in development. No "best", "first" or "only"
without proof, no invented reviews, users or prices, and no claim that would suit
another product as well.

## Writing

- Say a thing once. Cut introductions, repeated promises and instructions to the reader.
- Everything above the version history describes the version in the Shop. What
  only a newer build has belongs under "Next update".
- Take facts from the device's README, changelog and Shop copy. Comparisons are
  with a kind of tool, never with another maker's product.

## Version history

Write what a player hears, sees or can do now, as list items of one sentence or two.

- A device in the Shop starts with one **Next update** entry that folds in everything newer
  than the Shop's version: its newest version and date, its changes, and the new
  panels. Add to that entry instead of adding a new one. Compare with the Shop's version, not
  with the previous build: a fault that only existed between two builds is not news.
- Then the Shop's version, marked "In the Reason Shop now", and earlier Shop releases.
  When an update reaches the Shop, its entry becomes that one.
- A device in development starts with its latest version, then groups older ones by what
  they brought.
- Say so when an update changes the sound of existing songs or needs more CPU.
- Leave out refactoring, library versions, tests, build status, file names, and
  versions with nothing a player notices. Git keeps them.

## Building a page

Copy the page of the closest device and replace its content. Then run
`node scripts/render-media.mjs` (videos and playlists from `product/MEDIA.json`),
`node scripts/shop-cta.mjs` (Buy and Try buttons) and `npm run test:static`, where
`tests/product-layout-check.mjs` checks the order, the limits and the panels.
Look at the page at desktop and phone width.
