# Alpenslide

Skeleton racing, head first, down the Olympia Bob Run from St. Moritz to Celerina: 1,722 metres of ice that drop 130 metres through bends with their real names, on the ground the run really lies on.

Serve the repository root with any static HTTP server and open `/fun/alpenslide/`. The game is static ES modules on the site's own three.js, with no build step. The best run and its ghost are kept in the browser's local storage.

## Playing

Sprint from the block by pressing left and right in turn, then steer with small touches. Dragging the toes turns the sled harder and costs speed. A bend taken too high or too fast throws the slider out of the run, and the run goes on from a little further up, slower. The title screen has three levels, Easy, Medium and Hard (keys 1, 2, 3): on Medium and Hard a hard knock from a wall, a hard landing or a sled gone sideways at speed puts the slider off the sled in the run as well, and on Hard the slider no longer keeps their own balance. Each level keeps its own best time.

| | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Sprint at the start | ← → or A D in turn | LB RB in turn | ◀ ▶ in turn |
| Steer | ← → or A D | Left stick or d-pad | Hold ◀ or ▶ |
| Drag the toes | ↓ or S | LT | Toes |
| Start, dive on, resume | Space or Enter | A | Tap the menu |
| Pause | Esc or P | Start | Pause button |
| Helmet camera | C | Y | Camera button |
| Back to the start | R | Back | On the pause menu |
| Sound | M | | Sound button |

## How it is put together

`js/run.js` and `js/physics.js` are the game itself and draw nothing, which is how `tests/physics-check.mjs` slides whole runs through them. The sled is a point on the ice surface of `js/track.js`, stepped 240 times a second: it can leave the ice over the lip, fly, land in the snow and tumble. The slider lies on the saddle as a mass on a spring: a wall that turns the sled throws the body across it, a body off the middle leans on that runner and steers, and thrown far enough it is off (`LEVELS` in `js/physics.js` says how far on each level). A slider who has come off is `js/ragdoll.js`: thirteen joints and the sled's four corners as masses held at their distances, with the limits a body's joints have, meeting the ice, the walls, the bank and the land each with its own friction. The forest's trunks stand in the way too (`forest.trunks`). `js/rider.js` lays the figure over the joints, and the run keeps them on its tape for the replay and for the ghost of a best run. The slider leans against a slide across the ice without being told, so a run nobody steers stays on the ice and wins nothing; a sled with no speed left is paddled along by hand, because the run climbs to its finish.

The ice is a mirror at a low angle: `js/ice.js` looks up the reflected ray in the last frame, which `js/post.js` keeps. `js/pilot.js` drives the title screen and sets the time the medals are measured against, and `tools/line.mjs` writes its line to `data/line.json`. `js/guide.js` paints that line on the ice ahead of a slider who has no medal yet. A slider with no run of their own chases the pilot's, slowed to the bronze time. A medal run is met with paper in the air over the run-out (`js/confetti.js`).

`js/world.js` loads the files and stands the place up from `js/ground.js`, `js/ice.js`, `js/forest.js`, `js/undergrowth.js` and `js/village.js`. `js/light.js` is the sky and the shared shading, `js/post.js` the motion blur, glow, sun flare, the television cameras' focus, the visor and the film curve, and `js/main.js` the screens and the loop. `js/camera.js` follows the slider, and films the title screen and the replay from a camera every forty metres, hung over the inside lip of the bend it is in so that nothing stands between it and the slider.

The menu and the HUD are the Alpen games' shared sheet, `fun/shared/alpine-ui.css`; `alpenslide.css` holds only what is this game's own. Trees, plants, boulders, clouds, the close-up snow, powder and frame pacing are Alpen's, loaded from `fun/alpen/`. [CREDITS.md](CREDITS.md) lists every source and licence.

## Checks

```sh
npm run test:alpenslide
```

slides whole runs (the pilot, nobody steering, someone pressed up every wall, a fall after the finish, the worst of hands, who fights every wall a quarter of a second late, and a slider who throws the sled from side to side on Easy and on Hard) and checks the times, speeds, loads, crashes, what each level lets throw a slider, that a fallen slider's body holds together and comes to rest, and that every run ends.

## Rebuilding the data

The map and the heights are fetched, then baked into `data/`. From `fun/alpenslide/`, with the files going to a `geo` directory beside it:

```sh
python -m venv v && v/bin/pip install numpy scipy shapely pillow pyarrow
v/bin/python -I tools/fetch.py geo     # OpenStreetMap from Overture Maps, and Terrain Tiles
v/bin/python -I tools/track.py geo     # data/track.json: the run
v/bin/python -I tools/world.py geo     # data/near.*, far.*, trees.bin, world.json: the country round it
node tools/line.mjs                    # data/line.json: the pilot's line
```

The models have their own steps in [CREDITS.md](CREDITS.md). `data/jumper.glb` is built with them for Alpenjump, which shares this game's people; Alpenslide itself never loads it.

## Pictures

The loading screen's art and the card on the games page are taken in the game:

```sh
node fun/alpenslide/tools/stills.mjs http://localhost:8000/fun/alpenslide/ /tmp/stills
```

They ship as WebP: `alpenslide-art.webp` at 1920×1080, `alpenslide-art-tall.webp` at 900×1500 and `alpenslide-card.webp` at 880×495. The card's `?v=` in the pages that show it is the first ten characters of its SHA-256.
