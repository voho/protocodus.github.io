# Alpenslide

Skeleton racing, head first, down the Olympia Bob Run from St. Moritz to Celerina: 1,722 metres of ice that drop 130 metres through bends with their real names, on the ground the run really lies on.

Serve the repository root with any static HTTP server and open `/fun/alpenslide/`. The game is static ES modules on the site's own three.js, with no build step. The best run and its ghost are kept in the browser's local storage.

## Playing

Sprint from the block by pressing left and right in turn, then steer with small touches. Dragging the toes turns the sled harder and costs speed. A bend taken too high or too fast throws the slider out of the run, and the run goes on from a little further up, slower.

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

`js/run.js` and `js/physics.js` are the game itself and draw nothing, which is how `tests/physics-check.mjs` slides whole runs through them. The sled is a point on the ice surface of `js/track.js`, stepped 240 times a second: it can leave the ice over the lip, fly, land in the snow and tumble. The slider leans against a slide across the ice without being told, so a run nobody steers stays on the ice and wins nothing; a sled with no speed left is paddled along by hand, because the run climbs to its finish.

The ice is a mirror at a low angle: `js/ice.js` looks up the reflected ray in the last frame, which `js/post.js` keeps. `js/pilot.js` drives the title screen and sets the time the medals are measured against, and `tools/line.mjs` writes its line to `data/line.json`. `js/guide.js` paints that line on the ice ahead of a slider who has no medal yet. A slider with no run of their own chases the pilot's, slowed to the bronze time. A medal run is met with paper in the air over the run-out (`js/confetti.js`).

`js/world.js` loads the files and stands the place up from `js/ground.js`, `js/ice.js`, `js/forest.js`, `js/undergrowth.js` and `js/village.js`. `js/light.js` is the sky and the shared shading, `js/post.js` the motion blur, glow, sun flare, the television cameras' focus, the visor and the film curve, and `js/main.js` the screens and the loop. `js/camera.js` follows the slider, and films the title screen and the replay from a camera every forty metres, hung over the inside lip of the bend it is in so that nothing stands between it and the slider.

`js/audio.js` makes every sound as it is needed, from noise and a few tones, and none of it is music. The runners are a strip of rough ice played back at the speed the sled passes over it, under the drone of the frame; round them are the wind and the breath in the helmet, a wall rubbed along, toes dragged, the snow beside the run, cowbells, shouts, horns and a commentator at the loudspeakers, an echo under the railway bridge, and the runners of the sled being chased when it is close. The title screen and the replay hear the sled from their cameras: far off, going by with a drop in pitch, gone. `js/main.js` tells it each frame what the sled is doing (`listen`), and where the day has weather (`ice.wind`, `window.alpenslide.weather.fall`) the wind howls, meets the slider in the face or the back, and snow ticks on the visor. A slider knocked off the sled in the run is heard going down the ice on their suit.

The menu and the HUD are the Alpen games' shared sheet, `fun/shared/alpine-ui.css`; `alpenslide.css` holds only what is this game's own. Trees, plants, boulders, clouds, the close-up snow, powder and frame pacing are Alpen's, loaded from `fun/alpen/`. [CREDITS.md](CREDITS.md) lists every source and licence.

## Checks

```sh
npm run test:alpenslide
```

slides five whole runs (the pilot, nobody steering, someone pressed up every wall, a fall after the finish, and the worst of hands, who fights every wall a quarter of a second late) and checks the times, speeds, loads, crashes and that every run ends.

## Listening without playing

```sh
node fun/alpenslide/tools/sound.mjs /tmp/sound
```

slides runs through the game's own run and sound code and writes what they sound like to WAV files, faster than they would be heard: `run.wav` (the pilot, heard from behind the sled), `helmet.wav` (from inside the helmet), `crash.wav` (up every wall until one throws the slider off) and `film.wav` (from cameras beside the run) and `gale.wav` (the helmet in a gale with snow). Needs playwright.

## Rebuilding the data

The map and the heights are fetched, then baked into `data/`. From `fun/alpenslide/`, with the files going to a `geo` directory beside it:

```sh
python -m venv v && v/bin/pip install numpy scipy shapely pillow pyarrow
v/bin/python -I tools/fetch.py geo     # OpenStreetMap from Overture Maps, and Terrain Tiles
v/bin/python -I tools/track.py geo     # data/track.json: the run
v/bin/python -I tools/world.py geo     # data/near.*, far.*, trees.bin, world.json: the country round it
node tools/line.mjs                    # data/line.json: the pilot's line
```

The models have their own steps in [CREDITS.md](CREDITS.md).

## Pictures

The loading screen's art and the card on the games page are taken in the game:

```sh
node fun/alpenslide/tools/stills.mjs http://localhost:8000/fun/alpenslide/ /tmp/stills
```

They ship as WebP: `alpenslide-art.webp` at 1920×1080, `alpenslide-art-tall.webp` at 900×1500 and `alpenslide-card.webp` at 880×495. The card's `?v=` in the pages that show it is the first ten characters of its SHA-256.
