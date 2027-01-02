<img src="assets/images/logo.svg" alt="Protocodus" width="120">

# Protocodus

[protocodus.cz](https://protocodus.cz/)

## Website checks and catalog updates

For game, gallery or browser instrument work in Codex, ask for the
[`games_website` agent](.codex/agents/games_website.toml). For example,
“Use games_website to playtest Bridger and refresh its gallery screenshot.”

The homepage leads with Podcare, Stemmer, Samplay and samplibro, followed by
Reason instruments and effects, and games. Released versions and current Shop artwork are recorded in
[`product/STORE_SNAPSHOT.json`](product/STORE_SNAPSHOT.json); development
candidates are identified separately. All channel videos are recorded in
[`product/MEDIA.json`](product/MEDIA.json) and every device's own recordings in
[`product/DEMOS.json`](product/DEMOS.json). Run `node scripts/import-demos.mjs` after
changing a recording and `node scripts/render-media.mjs` after changing either file.

The [browser instruments](/fun/) play the native models for [Keyra](scripts/keyra/README.md),
[Oregana](scripts/oregana/README.md), [Streng](scripts/streng/README.md) and
[YouKnow](scripts/youknow/README.md). To check them against the product library,
fetch its main branch and run `node tests/player-sources.mjs /path/to/dsp-product-lib`.
Each player records both DSP revisions in its own `dsp/SOURCE.txt`.
They share one header: its markup is in `scripts/instrument-header.mjs`, its look in
`fun/shared/instrument-header.css`. Run `node scripts/instrument-header.mjs` after changing it,
adding a player or syncing the Shop; a player gets its Buy button once its device is in the Shop.
`bash scripts/update-players.sh` rebuilds the players whose engine changed on the product
library's main branch and compares each with a native build. The daily website update runs it.

The [6 November release audit](docs/reason-shop-status.md) records accepted
device versions, public Shop pages and the remaining publication blockers.

```sh
npm ci
npx playwright install chromium
npm test
```

The static checks need only Node.js. Browser checks use bundled Chromium,
stub third-party traffic, and save responsive screenshots to
`test-results/site-qa/`. Set `CHROMIUM_PATH` only to override that browser.
`Website QA` runs on pull requests and main. The weekly/manual `Public catalog freshness`
workflow checks public store versions and imagery, new YouTube uploads,
and playlist embeds. Run it locally with
`node scripts/catalog-live-check.mjs`; it reports drift without editing content.

## Analytics

Shared GA4 and Google Tag Manager tracking covers every public page, product
interest, shop/contact/download clicks, demos, games and Web Vitals. See
[analytics setup, event coverage and verification](docs/analytics.md).

## Tyran

[Play Tyran](fun/tyran/index.html) is a ten-sector scrolling top-down shooter with solo and two-player flight. Each sector has a dedicated terrain palette and destructible scenery, plus a ship palette reserved for enemies so hostile craft stay readable against the ground.

- Seeded terrain tiles, rocks, vegetation and structures share one ground plane, with clouds or dust scrolling above them.
- Enemy rounds scale with hull class: small ships fire compact, low-damage spectrum rounds while heavier craft use larger, brighter shapes. A cap keeps hostile fire from overwhelming the frame rate.
- Every fighter uses one fixed hull sprite, with separate shadows, engine light and restrained animation.
- Single-player flight uses WASD to move, Space for primary fire and Q for secondary fire. Primary pulse is unlimited; stronger secondary plasma consumes regenerating energy. Formations, boss weak points and timed armor windows reward different tactics.
- Every sector sets two salted objectives and grades the flight from S to D; a mid-sector checkpoint lets a lost flight resume halfway. Weapon classes meet enemy barriers differently, and the pilot's shield collapses with a clearing pulse.
- Positional stereo effects from public-domain (CC0) recordings at full 44.1 kHz quality, layered explosions and a critical-hull alarm sit under the unchanged soundtrack. The soundtrack streams, so music starts within moments even on a slow connection.
- Campaign progress saves automatically in the browser, including fire energy; the shop offers shared equipment upgrades after each sector.
- The interface uses normal-case labels and locally served Chakra Petch for a consistent space-console feel.

## Meteora

[Play Meteora](fun/meteora/index.html) is a space-combat campaign in the spirit of FreeSpace, set around a red dwarf. Ten missions in three acts follow the Belt Watch's Lantern Wing from a missing ore tug through a siege to the evacuation of the whole belt, with briefings, a hangar, debriefs, medals, ranks and four difficulties. Patrols, dense-rock recon and convoy lanes alternate with open orbital demolition, exposed station defense and fleet actions beneath distinct nebulae.

- The missions vary: patrol and first contact, convoy escort through a rockslide, stealth recon past sensor Eyes, destroying seeded asteroids, holding a station during an evacuation, guarding the carrier *Perpetua* under an eclipse, cutting an enemy supply line in open space, a fleet assault on a Mother-class capital ship, a convoy with a traitor, and a last battle around a colony ark until it jumps — plus a special operation, a rescue from a convoy falling into a black hole (drawn with real gravitational lensing). Every place has its own sky, light and dust, and the story is uncovered clue by clue in a case file. Flight training teaches the basics first.
- Choose an interceptor, a fighter or a bomber, a gun, missiles or torpedoes and a reactor; every mission recommends a loadout and says why, and the hangar warns when a choice will not do the job.
- Steer with the mouse or a gamepad (adjustable sensitivity, self-centring or stick-like steering, rebindable keys). Quadrant shields, a low-hull alarm and a repair drone on R keep you flying; the nearest hostile is targeted by itself and pictured in a target panel; wing orders, subsystem targeting and torpedo interception are a key away. Rocks collide by their real shapes.
- The ships, stations and capital ships are built by committed Blender scripts with baked textures, and their turrets, bays, subsystems and lights come from the models.
- Synthesised 3D sound, live generated music and a voiced radio (the browser's own speech synthesis reads the radio, the briefings and the debriefs); every mission opens and closes on a camera shot, and the big moments get cutaways. Survival mode keeps the old endless waves.
- See the [game guide](fun/meteora/README.md) for the controls, the campaign, the armoury, the model pipeline and the checks.
- Tactical choices change the fight: a silenced relay cancels reinforcements, an early cargo scan seals an infiltrator's launch doors, and a protected repair crew restores the carrier's engines. Wingmen acknowledge orders, split threats, regroup and disengage when badly hurt; designated wing kills earn command assists. Personal debrief notes remember the people and ships you brought home.

## Puzzle Box

[Play Puzzle Box](fun/puzzles/index.html) holds four logic puzzles in one game for young players: Zipper, Patcher, Nester and Slider. Picture tabs at the top switch between them (`?game=zipper`, `?game=patcher`, `?game=nester` or `?game=slider`; the last pick is remembered), and every action is a large picture button with a short label. The how-to-play guide is four small pictures per puzzle, with the keyboard notes folded away for grown-ups. The old `/fun/zipper/` and `/fun/patcher/` addresses redirect here through `_redirects`. Each puzzle keeps its own code, stars, best times and analytics name under `fun/zipper/`, `fun/patcher/`, `fun/nester/` and `fun/slider/`; what they share is in `fun/shared/`.

The lightning button starts a rush in any of them: as many boards as three minutes hold, easy ones first. The clock starts with the first move, a hint costs 15 seconds, and the record is kept per puzzle. A rush does not change the address, so the board from before it returns afterwards. Buddies doze off after 40 seconds without a move, and earn hats for stars collected in their world, and the first board of all shows a hand that makes the first move.

- **Adventure.** Each puzzle has 80 fixed boards, nine and a golden one in each of eight worlds (jungle, ocean, arctic, industrial, volcano, moon, candy, spooky), picked from a map. A world brings a new idea in and the later ones mix them. Six solved boards open the next world, and two unsolved boards are open at a time, so one hard board never blocks the way. Three stars are for a solve without hints. The golden board (`#ocean-10`) opens once the other nine are solved, is a hard one, and its stars are extra. The address names the board (`#ocean-4`).
- **Free play.** The stars at the top open an endless supply of boards in three sizes, and the calendar button opens the same board for everybody that day. A seed in the address (`#medium-k7x2ab`) reopens a board.
- An unfinished board comes back as it was left, with its clock and hints. Everything is kept in the browser (`fun/shared/journey.js`, `fun/shared/shell.js`).
- **Worlds.** The board lies in a living 3D scene seen from above: swaying plants, water, lava or snow on the ground, passing animals, weather, and a buddy who watches the moves, jumps for joy and shakes its head. A tap on the buddy makes it spin, flip or giggle in its own voice, and passing animals scatter from a finger. All of it is modelled in code from a kit of clay-like pieces (`kit.js`, `scenery.js`, `creatures.js`), merged into one geometry and one draw call per world, with its shadows baked once into a texture. In free play the table moves on to the next world every two minutes, waiting for a pause in play; `T` skips ahead, and reduced motion keeps one world.
- **Sound.** Each world has an instrument, a key and quiet music made up as it plays, and the moves are played on the same instrument in the same key (`sound.js`). An instrument is worked out once as a short recording and a note is that recording at another speed, so a note costs next to nothing. The sound button goes from music and effects to effects alone to silence. The music stops two minutes after the last move and while the page is hidden.
- **Performance.** Tiles share one GPU draw call; weather and plants move in vertex shaders without buffer uploads. Shadows redraw only when something on the board moves, bloom runs at reduced resolution, and a pixel budget limits large-screen rendering cost. Input wakes smooth animation immediately; idle scenery runs at a low frame rate, and background tabs stop drawing. Reduced motion sleeps completely once a move settles. A replaced board frees its GPU memory after the next one has drawn.
- **Surprises.** The banner on top of the map gives endless new boards (`#mix-…`) that follow the rules of a board from any world; `mixOf` in `fun/shared/journey.js` picks it from the seed. In Slider it is the crowd of an adventure board in another muddle.
- **Calendar.** The calendar button shows the daily boards of a month, with a dot for each puzzle solved on a day. Days gone by can still be played, but only today's board counts for the days in a row (`fun/shared/calendar.js`).
- **Challenge.** The win card sends the board to a friend with the time to beat at the end of the link (`…#ocean-7~42`). Only a solve without hints beats it.
- **Touch.** Whatever stands round the board hops when it is tapped and plays a note, low on the left and high on the right. A landing board and a win send the same nudge outward (`nudge` in `scenery.js`, done in the clay shader).
- **Hours.** The nine boards of a world go from the morning through the evening into the night. Every hour has scenery of its own (another seed in `createScenery`), a tint for the ground and the props (`HOURS`), lanterns that light the ground at night, and calmer music. In some it rains in the evening or stars fall at night (`fallAt` in `themes.js`, drawn by `weather.js`).
- **Build.** The pencil on the map opens a workshop in every puzzle: a line, patches, six animals or a crowd of pieces drawn by the player becomes a board, with only one answer in Zipper, Patcher and Nester. The board is in its link (`#own-…`), so it can be sent to a friend; `encodeOwn`, `decodeOwn` and `puzzleFromOwn` in each `puzzle.js` do the work.
- **Stickers.** The album, opened from the map, holds 42 stickers shared by the puzzles: a tapped creature, solved boards and stars of each world, daily puzzles, rushes and more (`fun/shared/album.js`). `fun/puzzles/stickers.webp` is a sheet of pictures of the game's own models, six to a row in the order of `STICKERS`.
- **Sticker pictures.** From the album a player can put earned stickers on a scene of each world, then move, turn, resize and flip them and save the picture as an image (`fun/shared/pictures.js`). The scenes (`fun/puzzles/scenes/`) are screenshots of the worlds without a board.
- The pictures on the map (`fun/puzzles/worlds/`) are screenshots of the buddies in the game.
- Shared checks are listed in [fun/shared/tests/README.md](fun/shared/tests/README.md).

## Zipper

Zipper is a 3D logic puzzle: draw one unbroken line through every cell of the board, passing the numbers in order and never crossing a glowing wall. The line is a creature of the world that grows with every number it eats. Free-play boards are 5×5, 6×6 and 7×7, and every board has exactly one solution.

- Each board starts as a random path through every cell; the numbers and walls are drawn from that path, and the solver adds a number or a wall wherever a second path still fits, so the puzzle is both solvable and unique by construction.
- Adventure boards add obstacles the line goes round, portals that swallow the line and let it out elsewhere, arrows that may only be left the way they point, locks that open once the line has fetched the key of their colour, and secret numbers that show a question mark until the line reaches them.
- Draw by dragging, tapping neighbouring cells or using the arrow keys. Fast swipes fill skipped cells, retracing erases, and Undo or Backspace takes one step back. Rings mark the head and the next number; a coverage meter shows progress. Hints highlight a wrong turn or the route to the next number without making the move for you.
- Check: `node fun/zipper/tests/puzzle-check.mjs` (unique seeded boards, legal stepping, hints).

## Patcher

Patcher is a 3D logic puzzle in the Shikaku family: cut the whole board into rectangular patches, one clue in each. The icon is the patch's shape (a square, a wide bar or a tall bar) and a number, when there is one, its cell count. Easy, medium and hard boards (5×5, 7×7 and 9×9), generated on request or after a solve, each with exactly one solution. Every patch covers at least two cells, so there are no free single-square moves. Placed patches are pieces of printed cloth, and wake up when the board is done. Adventure boards add obstacles no patch may cover, fences no patch may cross, bows that tie two cells into one patch, and clues that give only a number, or nothing but a question mark.

- A board starts as a random tiling, each patch given a clue; while a second cutting fits, a differing clue is strengthened (a number added or the clue moved) until only the intended one remains. A cell index speeds up that search while preserving seeded boards and solution order. A deduction pass grades each board so that easy ones always have a forced patch and hard ones need a look ahead.
- Padded satin keys sit in a wider tray. Tall clues put the number beside the icon; wide and square clues put it below. Measured glyph bounds keep digits centred and clear of the icons, including two-digit clues and fallback fonts; placed icons use the same dark ink as the numbers. Gentle landings and restrained highlights give the patches shallow relief.
- Drag between opposite corners, or tap one corner then the other, to draw a patch. The rectangle can grow or shrink, with an outline and live size/validation feedback; tap the selected corner or press Escape to cancel. A rectangle may be drawn over any cells, placed patches included: if it holds exactly one clue and fits it, it lands and replaces the patches it covers (one Undo brings them back). Patches land quickly with colour, a soft bounce and dust; tap to lift, or Undo to recover a move. Keyboard controls: arrows move, Enter starts and places, X lifts. Hints highlight a patch to draw or reconsider without changing the board.
- Checks: `node fun/patcher/tests/puzzle-check.mjs` (unique seeded cuttings, graded deduction, rejections, hints), `node fun/patcher/tests/board-render-check.mjs` (tile batching, padding, settled buffers and shadows, clue relief, patch landing/lifting and cleanup), and `node fun/patcher/tests/clue-layout-check.mjs` (icon/number separation, measured glyph alignment, safe margins and patch ink contrast).

## Nester

Nester is a 3D logic puzzle in the Queens and Star Battle family: find every animal a nest. Every row, every column and every coloured nest gets one animal, and no two animals may touch, not even at a corner. Free-play boards are 5×5, 6×6 and 8×8; adventure boards go from 4×4 to 9×9 and add obstacles, biscuits with the number of animals that live around them, and animals that are home from the start.

- A board starts from a placement that keeps the rule, and a nest grows round each animal. While a second placement fits, one of its cells moves to a neighbouring nest. A deduction pass grades each board, so every one can be solved without guessing.
- Tap a cell to move an animal in or out. Cells it rules out go dark by themselves, a blocked cell shakes together with the animal in its way, and the game says when a row, column or nest has no room left. Drag, or use the right mouse button, to mark cells with pebbles. The first hint shows the row, column or nest to look at, the second one the cell.
- Checks: `node fun/nester/tests/puzzle-check.mjs` (unique boards, graded deduction, hints), `node fun/nester/tests/interaction-check.mjs` and `node fun/nester/tests/board-render-check.mjs`.

## Slider

Slider is a 3D sliding-block puzzle in the Rush Hour family: a little one in a cart has to drive out through the gate, and long things of the world stand in the way (logs, boats, sledges, wagons, rocks, bits of a space station, chocolate, mummies). Each slides along its own length. Free-play boards are 5×5 and 6×6; adventure boards go from 4×4 to 7×7 and add things that never move, ice on which a piece stops only when something is in its way, round pieces that slide all four ways, and pieces roped together that move as one.

- A board starts as a random crowd with the cart at the gate. Every position that can be reached from there is worked out with its distance from the gate, and the game begins at one as far as the difficulty allows. Crowds that take many moves are rare, so medium and hard boards begin with one of 120 found ahead of time. So every board can be solved, and the fewest moves are known and shown.
- The 80 adventure boards are picked by `fun/slider/tools/make-levels.mjs`, which keeps the ones whose way out moves the most pieces, and stored as small maps in `fun/slider/js/levels.js`.
- Drag a piece, or tap one end to send it that way as far as it goes. On a keyboard, arrows pick a piece, Enter takes hold and lets go. The first hint shows which piece to move, the second one where to.
- The workshop of Slider is `fun/slider/js/workshop.js`: the board is drawn piece by piece, the fewest moves are worked out after every stroke, and a board without a way out cannot be played.
- Checks: `node fun/slider/tests/puzzle-check.mjs` (every board solved in the moves it says), `node fun/slider/tests/interaction-check.mjs`, `node fun/slider/tests/workshop-check.mjs` and `node fun/slider/tests/board-render-check.mjs`.
