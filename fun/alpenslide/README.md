# Alpenslide

Skeleton racing, head first, down the Olympia Bob Run from St. Moritz to Celerina: 1,722 metres of ice that drop 130 metres through bends with their real names, on the ground the run really lies on.

## Runs and weather

The menu offers three runs and four kinds of weather; each choice is a link, and the page it opens is that run in that weather from its first frame (`?run=igls&weather=snow`). `js/weather.js` holds both tables.

| Run | What it is | The pilot's time |
| --- | --- | --- |
| St. Moritz | The Olympia Bob Run, natural ice, 1,722 m | 1:04.45 |
| Innsbruck-Igls | The Olympia Eiskanal: 14 bends and the Kreisel, 1,358 m | 52.75 |
| Lake Placid | Mount Van Hoevenberg's 1932 and 1980 run, with Shady, its hairpin, 1,699 m | 59.23 |

Igls and Lake Placid are laid on the same map and height data as St. Moritz (`tools/venues.py` says where each lies), their bends numbered from the top as built runs number theirs. Each has its own medal times, set from its pilot's run in the proportion St. Moritz's are, and its own best run and ghost. A built run wears what the photographs of such runs show: a roof on steel posts over each high wall, and masts of lamps, which are lit when the day is dark.

| Weather | What changes |
| --- | --- |
| Clear morning | The game as it was: cold sun, a little diamond dust |
| Snowfall | A closed sky, flat light, thick snow in the air, the far hills gone |
| Ice fog | The next bend comes out of nothing |
| Gale | Gusts along the valley that drive the snow flat, shake the camera, and push or hold the sled |

The weather is written into the shaders as they are built (`js/light.js`: the sky, the air and the sun), so it costs nothing while sliding. The wind (`windAt` in `js/weather.js`) gusts; `js/physics.js` meets the air at the sled's speed through it, so a wind in the face is slower and one behind is quicker, and the HUD says which it is. The medal times allow for it: as the page loads, the pilot slides the run once in still air and once in the day's steady wind, and the difference, to the half second, is added to each medal (`track.handicap`, read by `courseOf` in `js/run.js`).

Serve the repository root with any static HTTP server and open `/fun/alpenslide/`. The game is static ES modules on the site's own three.js, with no build step. The best run and its ghost are kept in the browser's local storage.

## Playing

Sprint from the block by pressing left and right in turn, then steer with small touches. Dragging the toes turns the sled harder and costs speed. A bend taken too high or too fast throws the slider out of the run, and the run goes on from a little further up, slower. The title screen has three levels, Easy, Medium and Hard (keys 1, 2, 3): on Medium and Hard a hard knock from a wall, a hard landing or a sled gone sideways at speed puts the slider off the sled in the run as well, and on Hard the slider no longer keeps their own balance. A slider who never steers reaches the finish on the sled on Easy, is thrown off at least once on Medium and at least twice on Hard, on every run; one who steers well comes down clean on all three. Each level keeps its own best time.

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

`js/run.js` and `js/physics.js` are the game itself and draw nothing, which is how `tests/physics-check.mjs` slides whole runs through them. The sled is a point on the ice surface of `js/track.js`, stepped 240 times a second: it can leave the ice over the lip, fly, land in the snow and tumble. The slider lies on the saddle as a mass on a spring: a wall that turns the sled throws the body across it, a body off the middle leans on that runner and steers, and thrown far enough it is off (`LEVELS` in `js/physics.js` says how far on each level). A slider who has come off is `js/ragdoll.js`: thirteen joints and the sled's four corners as masses held at their distances, with the limits a body's joints have, meeting the ice, the walls, the bank and the land each with its own friction. The forest's trunks stand in the way too (`forest.trunks`). `js/rider.js` lays the figure over the joints, and the run keeps them on its tape for the replay and for the ghost of a best run. The slider leans against a slide across the ice without being told, so a run nobody steers stays in the run and wins nothing, but a body that is not braced by a press, now or in the last few seconds, is thrown further by a wall (`slack`), and that is what has such a slider off the sled on Medium and Hard; a sled with no speed left is paddled along by hand, because the run climbs to its finish.

The slider's own movement is `js/gait.js` and `js/loose.js`. Running, each foot stands still on the ice while it is down and is pulled through under the hip between contacts, at a cadence that starts quick and lengthens (`cadence`); the legs are bent to those points, the hips stay high, one hand holds the saddle and the other arm drives. Getting on passes through three poses: gathered with both hands on the sled, over it chest first with the heels up, down on the chest. Lying, the head, trunk, hips and each leg are masses on springs pushed by what the sled just did (a change in its speed across the ice, its turning, its load, a landing) and by rough ice, and they read only what a run's tape holds, so a replay and a ghost move the same way. The start is filmed from the runner's shoulder; a fall is followed close, and slowly for its first moment.

The sled's pan is lacquered carbon cloth, its saddle pad foam under grip tape, and clamps and a
ballast bar hold the frame together; these are shaders and a few boxes in `js/rider.js`, not new
meshes. A slider who is thrown starts as the ragdoll from the joints they were drawn with, on the
ice's own lean, so nothing jumps. In the helmet the view takes a fraction of the neck's slow
movement from `js/loose.js`: a nod, a swing and a tip of a few degrees at most.

The ice is a mirror at a low angle: `js/ice.js` looks up the reflected ray in the last frame, which `js/post.js` keeps. `js/pilot.js` drives the title screen and sets the time the medals are measured against, and `tools/line.mjs` writes its line to `data/line.json`. `js/guide.js` paints that line on the ice ahead of a slider who has no medal yet. A slider with no run of their own chases the pilot's, slowed to the bronze time. A medal run is met with paper in the air over the run-out (`js/confetti.js`).

`js/world.js` loads the files and stands the place up from `js/ground.js`, `js/ice.js`, `js/forest.js`, `js/undergrowth.js` and `js/village.js`. `js/light.js` is the sky and the shared shading, `js/post.js` the motion blur, glow, sun flare, the television cameras' focus, the visor and the film curve, and `js/main.js` the screens and the loop. `js/camera.js` follows the slider, and films the title screen and the replay from a camera every forty metres, hung over the inside lip of the bend it is in so that nothing stands between it and the slider.

`js/audio.js` makes every sound as it is needed, from noise and a few tones, and none of it is music. The runners are a strip of rough ice played back at the speed the sled passes over it, under the drone of the frame; round them are the wind and the breath in the helmet, a wall rubbed along, toes dragged, the snow beside the run, cowbells, shouts, horns and a commentator at the loudspeakers, an echo under the railway bridge, and the runners of the sled being chased when it is close. The title screen and the replay hear the sled from their cameras: far off, going by with a drop in pitch, gone. `js/main.js` tells it each frame what the sled is doing (`listen`), and where the day has weather (`ice.wind`, `window.alpenslide.weather.fall`) the wind howls, meets the slider in the face or the back, and snow ticks on the visor. A slider knocked off the sled in the run is heard going down the ice on their suit.

The menu and the HUD are the Alpen games' shared sheet, `fun/shared/alpine-ui.css`; `alpenslide.css` holds only what is this game's own. Trees, plants, boulders, clouds, the close-up snow, powder and frame pacing are Alpen's, loaded from `fun/alpen/`. [CREDITS.md](CREDITS.md) lists every source and licence.

## Checks

```sh
npm run test:alpenslide
```

slides whole runs (the pilot, nobody steering, someone pressed up every wall, a fall after the finish, the worst of hands, who fights every wall a quarter of a second late, and a slider who throws the sled from side to side on Easy and on Hard) and checks the times, speeds, loads, crashes, what each level lets throw a slider, that a fallen slider's body holds together and comes to rest, and that every run ends. `tests/venues-check.mjs` then slides the other runs: the pilot clean and inside gold, nobody steering, and a wind in the face and behind.

## Listening without playing

```sh
node fun/alpenslide/tools/sound.mjs /tmp/sound
```

slides runs through the game's own run and sound code and writes what they sound like to WAV files, faster than they would be heard: `run.wav` (the pilot, heard from behind the sled), `helmet.wav` (from inside the helmet), `crash.wav` (up every wall until one throws the slider off) and `film.wav` (from cameras beside the run) and `gale.wav` (the helmet in a gale with snow). Needs playwright.

## Rebuilding the data

The map and the heights are fetched, then baked into `data/`. From `fun/alpenslide/`, with the files going to a `geo` directory beside it:

```sh
python -m venv v && v/bin/pip install numpy scipy shapely pillow pyarrow
v/bin/python -I tools/fetch.py geo     # OpenStreetMap from Overture Maps, and Terrain Tiles (certifi's SSL_CERT_FILE, where Python has no certificates)
v/bin/python -I tools/track.py geo     # data/track.json: the run
v/bin/python -I tools/world.py geo     # data/near.*, far.*, trees.bin, world.json: the country round it
node tools/line.mjs                    # data/line.json: the pilot's line
```

Another run takes its key from `tools/venues.py` as a second argument, and a `geo` directory of its own; its files go to `data/<key>/`:

```sh
v/bin/python -I tools/fetch.py geo-igls igls && v/bin/python -I tools/track.py geo-igls igls
v/bin/python -I tools/world.py geo-igls igls && node tools/line.mjs igls
```

`track.py` prints the drop the height tiles give beside the venue's own figure. The tiles smooth a built run's raised start away (Igls: 71 m against the operator's 100 m), so such a run takes the middle of the two. Lake Placid's old run has only the tiles: 134 m. `line.mjs` also finds where a run is too quick for any line to keep the slider on the sled, and writes those metres to `line.json` as `brake`: the pilot drags a shoe there (Lake Placid: the second half of Shady). A new run also needs a line in `RUNS` (`js/weather.js`) and its signs in `js/layout.js`, which places the crowd, boards, cameras, roofs and masts from the bends.

The models have their own steps in [CREDITS.md](CREDITS.md).

## Pictures

The loading screen's art and the card on the games page are taken in the game:

```sh
node fun/alpenslide/tools/stills.mjs http://localhost:8000/fun/alpenslide/ /tmp/stills
```

They ship as WebP: `alpenslide-art.webp` at 1920×1080, `alpenslide-art-tall.webp` at 900×1500 and `alpenslide-card.webp` at 880×495. The card's `?v=` in the pages that show it is the first ten characters of its SHA-256.
