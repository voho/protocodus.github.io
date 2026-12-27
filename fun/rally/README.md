# Rally Atlas

Serve the repository root with any static HTTP server and open `/fun/rally/`. The game uses the site's local Three.js distribution. It downloads its driving assets when a run starts. Best times, ghosts, the rally and the last choices are stored on the current device.

The hub initially loads the route layout and garage specifications. Starting a run loads the 3D engine and detailed scenery. The loading screen follows terrain construction, texture uploads, lighting compilation and the first rendered frame. The countdown starts once that frame reaches the GPU. Cancel returns to the hub and a failed load offers a retry. The hub retains the finished stage for 90 seconds. When switching direction or car, a compact progress panel keeps the hub visible until the next grid is ready. If the graphics context is interrupted during a run, the clock pauses while the restore indicator tracks texture uploads, shader compilation and the return of the driving view.

## Bohemian Pass

A 3.78 km fictional closed special stage in the landscape between Valdštejn and Hrubá Skála. The regional and contour maps guided the progression through the ridge. The nearby hiking paths and public roads are geographic references. The stage has an original road alignment.

| Sector | Driving design | Main scenery |
| --- | --- | --- |
| Valdštejn Meadows | An open approach leads into climbing sweeps and a meadow S. | Hay grass, flowering verges, red-roofed timber homes, garden gates and painted trail markers |
| Janova vyhlídka | Linked bends with different entry and exit radii thread the rock formations. | Split sandstone towers, eroded shelves, fallen blocks and pines overlooking the valley |
| Bukovina Woods | A ridge crest changes the sightline before a descent and tight returns. | A mixed canopy, fern banks, roadside leaf litter and a brook crossing below a stone culvert |
| Hrubá Skála | An exposed approach and a cliff bend give way to village lanes. | A château and arched causeway above the road, a church and cottages near the timing line |

Survey stations define the road's horizontal and vertical curves. The centre of the lane is crowned on the straights, and the crossfall changes as the road bends. The tyres follow the triangles of the tarmac, gravel shoulders, drives and culvert apron. At a steep verge the suspension checks the width and curvature of the tread. Worn edge paint receives tree shadows, and shaded seepage near Janova and the Bukovina brook reflects the canopy and slightly reduces grip. The near field adds authored landmarks, groups vegetation by sector, and places collidable trunks, stone and buildings. The far field uses Czech national elevation and orthophotography. See the [terrain source notes](world/relief-credits.txt).

The pasture surface and its grass share a color field that ranges from dry hay to damp green. The grass follows the rendered ground, including the shoulder ribbons. The mown strip follows the road edge. Longer stems grow along actual fence spans, with breaks at gates and drives. The forest margin introduces bilberry, nettles, ferns and young trees as the ground gives way to leaf litter. Grass density falls gradually with viewing distance. Ground, foliage and architecture sources are listed in the [environment credits](world/asset-credits.txt).

The villages include patterned timber gables and covered galleries on selected farmsteads. Recessed cottage windows project four furnished room panoramas behind separate curtains, and their glass and the rally cars share nearby scenery reflections. Gravel drives follow the actual ground and shoulder triangles through the garden gates. Soil under the eaves and hollyhocks along selected walls tie the buildings into the meadow. See the [architecture credits](world/architecture/credits.txt).

Sixteen sculpted banks and hollows shape the pasture, rock cuttings and woodland floor. Their elevation feeds both the terrain mesh and tyre contact. At Janova vyhlídka, split crowns and stepped shelves cast their own shadows. Sandstone beds continue across neighbouring faces, with iron stains on the walls and moss around the foot of the rock. Fallen blocks collect below the exposed faces. Pine and scrub take root on the exposed triangles of the shelves, while the road bends between pockets of beech, spruce and hazel.

In the golden hour a low dusk sky supplies the reflections and the direction of the sun. `node scripts/rally/bake-sky.mjs <local site address> <sky.hdr> dusk 3 -115` rebuilds its two textures from the Poly Haven sky `table_mountain_2_puresky` (CC0). During stage construction the game samples the horizon in twelve directions on a two-metre grid. The terrain, sandstone, buildings and tree crowns determine how much sky reaches the road. Road vertices, car paint and camera exposure share that light field. The headlamps follow the pitch and roll of the sprung body. At full detail, wet tarmac near springs reflects the scene on screen. Distant wet patches and lower settings use the baked roadside probes.

Two overlapping shadow maps cover the stage. Their centres snap to the sun’s texel grid. A map is reused until movement in light space takes the car close to its margin. The distant map uses crown silhouettes, and trees outside the camera view can still shade the lane. At full detail the car casts into a third, smaller map every frame. Lower settings project the hull and cabin onto the road and verge. Software renderers also precompute direct sunlight at ground level during stage construction.

The grass (`world/grassland.js`) is a field of small cards. Each shows a painted tuft of some thirty blades, turns half way towards the eye and leans back when seen from above, so few cards cover the ground. Curved modelled blades stand among them within 18 m at full detail, where a blade is wider than a pixel. Sun, shadow, sky, lamps and haze are worked out once for each corner of a card, because grass covers its own pixels many times over. Tufts thin out with distance while the others grow wider, and a prefix of the list always covers the whole field, so a lower level of detail only draws fewer of them. `python3 scripts/rally/paint-grass.py` paints the tufts. The wheels press the grass down and it stays down for the run (`world/trample.js`). Open land carries plots of wheat, mustard and ploughed soil. `cropAt` in `world/geology/surface.js` decides where they lie, for the ground colour, the plants and the physics alike. The pigments in `world/meadow.js` sit close to the foliage patch of a photographic colour chart, and the grade in `postprocess.js` takes back the saturation that the film curve adds, so keep both modest. The lip of the road breaks away in bites down to the gravel bed under it (`buildRoadSteps` in `world/landscape.js`).

The trees (`world/flora/trees.js`) use branch meshes near the road and baked silhouettes further away. At full detail each crown changes over the last 24 m of its 88 m range, one clump at a time. On surveyed wooded slopes a second belt of silhouettes fills in the skyline. These distant trees and the small verge plants add no shadow casters. `paint-sprays.py` paints their leaves and needles and `paint-bark.py` their bark, both in `scripts/rally`. After a change to either, or to the models, draw the cards again with `bake-crowns.mjs <local site address>` and then `pack-canopies.py`.

A baked table for each stage (`world/visibility-<stage>.bin`) lists visible scenery for every ten metres of road. The renderer groups the surviving grass patches by distance and reuses their instance buffers. Rerun `node scripts/rally/bake-visibility.mjs <local site address> <stage>` after changing the scenery layout, grass heights included. The game ignores a table whose cells no longer match. Both this script and `shoot-conditions.mjs` accept an optional `RALLY_ANGLE` override such as `metal` on macOS.

The loader prepares the scenery and shadows before the countdown. The stationary grid only redraws when its camera or viewport changes. The game measures the browser’s idle frame interval in the hub and on the grid. If the frame time consistently exceeds the budget, the game reduces resolution on dense displays, then vegetation and shadow detail, then post-processing. It steps back up after a steady spell. A steady 30 Hz battery-saving display can retain full scenery detail. Open the game with `?stats` to see the frame rate, the current step and the two tree distances in metres.

`world/sight.js` eases the viewing distances between performance steps. Moving down is quicker than moving up. The original shadow budgets are independent of this ramp. Terrain vertices blend towards the next coarser triangle before the index buffer changes. Plants fade individually before an entire group can disappear. The values below are outer limits. Hills, fog, available survey data and the field boundaries still determine what the driver sees.

| Detail | Lowest step | Highest step |
| --- | ---: | ---: |
| Near tree branches | 26 m | 88 m |
| Tree silhouettes and roads | 680 m and 800 m | 1,280 m |
| Major landmarks | 1,080 m | 1,500 m |
| Crop rows | 102 m | 256 m |
| Herbs and flowers | 66 m | 170 m |
| Meadow tufts and sparse grass | 56 m and 105 m | 130 m and 380 m |

The foliage transitions use the [per-instance fade technique described by Epic](https://dev.epicgames.com/documentation/unreal-engine/foliage-mode-in-unreal-engine?lang=en-US). The terrain transitions follow the principle of [blending adjacent levels on the GPU](https://hhoppe.com/proj/gpugcm/). The existing square tiles and road contact mesh stay in place.

The reverse run uses the same physical world. The directed route in `run.js` reverses the heading, longitudinal grade, lateral sign, sector order and corner calls. The stage briefing displays 10 m contours and the road elevation profile, which ranges from 358 to 391 m above the Baltic datum. The HUD draws the angle and direction of each corner call and shows the distance to turn-in. The route map marks the sector splits, finish and current heading. An isolated browser stall resumes with one frame of driving time so the car and stopwatch stay together. Each direction has its own clock record. Ordered control lines block shortcuts and place a recovered car at its last verified section.

## Stages

`sites.js` holds everything that differs between the stages: the survey points, sectors, banks, springs, buildings and landmarks. Its `character` table tells the planting and terrain code which kind of country each part of the road runs through. To add a stage, add an entry there and in `STAGES` (`route.js`), and its sector texts in `sector-notes.js`. Then rebuild the pace table, the co-driver, the visibility table and the hub pictures.

Jumps are humps listed as `jumps` in `sites.js`. They throw a fast car into the air in either direction. The co-driver calls them, spectators gather there, and the replay films each one from where the cars land. Where two legs of a road run close together, `stacked` makes the ground between them meet halfway (`measureRoom` in `route.js`). On gravel the tyres slide further before they let go, throw stones and raise dust that hangs behind the car, and traffic leaves two packed tracks with loose stone between them.

## The stages abroad

Ten stages follow real roads in other countries, traced from maps and standing on their real terrain. The game widens the roads, smooths them for a rally car and moves some landmarks closer to them.

| Stage | Road | Length | Climb and fall | Character |
| --- | --- | --- | --- | --- |
| Cedar Bridge | Gravel, Madison County, Iowa | 4.60 km | 85 m up, 90 m down | Blind brows between corn and soybeans, a red covered bridge at the bottom of a dive, square corners on the survey grid |
| Furka Pass | Tarmac, Valais | 5.73 km | 289 m up, 37 m down | A fast valley floor beside the young Rhone and the steam railway, stacked hairpins, the Belvédère hotel inside one of them, a bare high traverse |
| Riquewihr Vineyards | Tarmac, Alsace | 4.58 km | 83 m up, 275 m down | A steep dark forest, the gate of Riquewihr, open vineyard crests, the walled church and the half-timbered lanes of Hunawihr |
| Zahara Climb | Tarmac, Andalusia | 4.94 km | 233 m up, 86 m down | Sweeps above a turquoise reservoir, one long climb, a white village under its Moorish tower, olive terraces |
| Sénanque Valley | Tarmac, Provence | 4.96 km | 220 m up, 76 m down | Dry-stone walls, a narrow cliff road, the abbey in its lavender, hairpins through the oaks, an open lavender plateau |
| Crete Senesi | White gravel, Tuscany | 4.65 km | 186 m up, 85 m down | A ridge road like a roller coaster, lonely farms with cypress rows, bare clay gullies, two hairpins up to a tower |
| Slea Head | Tarmac, Dingle Peninsula, Ireland | 5.28 km | 123 m up, 130 m down | A narrow road between stone walls, a hairpin over the stream at Glenfahan, beehive huts, a corniche on the cliff above the Atlantic |
| Valley of Fire | Tarmac, Nevada | 5.58 km | 128 m up, 148 m down | Walls of red sandstone, a long straight over three crests, striped rock, then the pale White Domes |
| Cap Fréhel | Tarmac, Brittany | 5.67 km | 97 m up, 72 m down | Granite houses behind garden walls, fast bends past the dunes, purple heath above the sea, the lighthouse at the end |
| Lìm Mông Terraces | Earth, Yên Bái, Vietnam | 4.89 km | 170 m up, 186 m down | Golden rice terraces, a stream with water wheels, stilt houses, tight bends up to the pass |

`world/land.js` describes what a landscape needs to tell the game: heights, photograph, woods, crops, climate and planting. Bohemia is built in. The land of every other stage is a folder in `world/regions`, which `loadLand` downloads only when the stage is shown on the map or driven:

- `index.js` puts the land together from the files below.
- `survey.js` and `ortho.webp` hold the measured relief, the land cover, the parcels and the satellite photograph. `python scripts/rally/build-region.py <stage>` makes them from open data, listed with their licences in `world/regions/credits.txt`.
- `planting.js` chooses the trees, crops, stones and flowers for each kind of country, and `landmarks.js` places the buildings.
- `models.js` holds the buildings, rocks and props. `python scripts/rally/models/build.py <region>` models them in Blender and packs them with their baked shade. `build.py flora` grows the olive, holm oak, stone pine and cypress, and `build.py crops` the vines, lavender, maize, soy and sunflowers. `paint-sprays.py` paints their leaves, `bake-crops.mjs` and `pack-crops.py` draw the crops for the distance, and `bake-crowns.mjs` with `pack-canopies.py` do the same for the trees.

A landscape can ask for more: `terraces` cuts its fields into steps of that height and draws their banks on the far hills (`regions/terraces.js`), and `strata` paints steep ground as beds of bare rock in that colour. The sea is a lake (`regions/lake.js`) with a wider grid.

`python scripts/rally/models/build.py wayside` rebuilds the twelve small Blender plants in `world/flora/wayside.js`. The stage rules in `world/flora/verges.js` place patches on the rendered soil according to woodland cover, slope and crop. They check road margins, paths and building footprints. A separate seed keeps the collidable scenery stable when planting changes.

`world/rows.js` sets the crops in rows along the parcels. A row near the road is modelled, a farther one is a strip of its picture, and beyond that the ground carries the colour of the crop. In the mist the valleys fill up to a height set by the land, so the peaks of a mountain stage stand clear above them.

## Conditions, rivals and the rally

`conditions.js` lists six conditions: golden hour, clear day, morning mist, autumn rain, a night stage and first snow. Each sets the sun or moon, haze, sky, exposure, lamps, water and grip. `world/daylight.js` applies the light to one built stage, so a change of weather only loads two sky textures. Rain and mist wet the whole road in the physics as well as on screen. Snow is laid by the shared material code on whatever faces the sky, and the physics swaps the road for packed snow, with ice where the springs cross it. `node scripts/rally/paint-sky.mjs <id> <out.hdr>` paints every sky but the golden hour's, and `bake-sky.mjs` turns them into the shipped textures. Its last arguments are the exposure and the direction of the light: `day 1 35 44`, `snow 1 -40 17`, `night 8 -62 21`, `rain 1 -60 52` and `mist 1 -72 15`. It prints the `skyPeak` for `conditions.js`. The painted skies are 4096 pixels wide and stop just below the horizon. The dome mixes the haze of the condition over the strip above it, so that distant trees fade into the sky behind them. `node scripts/rally/shoot-conditions.mjs <local site address> <stage>` prints the hub pictures from the playable stage.

`crew.js` drives a car along a planned line at a planned pace, through the same pedals, steering and physics as the player. `node scripts/rally/build-pace-table.mjs` runs it at six levels of skill in every stage, car, direction and condition, and writes `pace-table.js`. Medal times and the seven fictional rival crews in `rivals.js` read that table. Rebuild it after a change to the physics or the road.

The finish report shows the top speed, the longest jump, the time spent sideways and off the road, and a chart of the gap to the ghost along the stage (`telemetry.js`). It names the sector that cost the most. One button then practises that sector on its own: the car starts 110 m before it, the clock and the ghost start at its first metre, and the time does not count for the records. The sector briefings in the hub start the same practice.

The driving guide has three modes. The HUD shows the one in use, and P, a tap on it or the controls dialog changes it, also during a run.

- *Normal* leaves the wheel and the pedals to the player.
- *Easy* (`controls.js`) turns the wheel a little with the road, more so near its edge, and slows the car to the pace of a planned crew before a corner. It is on from the start. The rivals check drives with slow, clumsy keys under it and fails if the car strays from the road.
- *Autopilot* (`autopilot.js`) drives as fast as it can while the player watches. A run it had any part in sets no record, medal, ghost or rally time.

All of them only move the wheel and the pedals, so the replays treat every run alike. The autopilot follows a planned line like the rival crews, but `autopilot-table.js` tells it how hard to push on every 60 metres. `node scripts/rally/build-autopilot-table.mjs <local site address> [stage...]` finds those numbers: it drives each stage dozens of times in the game's own page, a little clear of the walls and trees, and keeps every change that saves time without leaving the road. Rebuild the table after a change to the physics, the road or the scenery beside it.

A ghost is a ten-per-second trace of a run (`ghost.js`). The next medal is driven by a simulated crew while the stage loads, and a personal best is stored in the browser. The HUD shows the live gap to it. The rally is six legs over six stages, from Bohemia to the Furka pass, each in its own condition, against the crews at one of three levels. Its progress is saved after every leg.

A crash dents the bodywork (`cars/finishes.js` crumples the panels in the shader). In a rally it also costs power, pulls the steering to one side and stays with the car for the next leg. The crew can repair it at the roadside for a time penalty, or carry on to the service park before the third and fifth legs. In a time trial damage only shows. A badly damaged car steams.

The stage of the day picks a car, road and weather from the date, the same for everyone. It keeps its own best time, ghost and streak.

*Challenge a friend* packs the last run into the end of a link (`duel.js`, about 2.5 KB). Whoever opens it drives the same stage against that ghost.

On open stretches listed as `birdSpots` in `sites.js`, rooks (`birds.js`) leave the verge as it comes near.

Medals add up to points, three for gold and one for bronze, which unlock liveries in the garage. `garage.js` lists the liveries, and `showroom.js` draws the turntable in the light of a photo studio (`studioLight` in `cars/mesh.js`).

The replay (`replay.js`) feeds the recorded pedals back into the physics, so it repeats the run exactly. Its director places roadside cameras where the ground and the trunks leave the car in view, and cuts to moving shots in between. The film slows down while the car is in the air. *Take a picture* stops it and hands the camera to the player, who can go around the car, blur the background and save the frame.

`run.js` grades each corner from 1 to 6 by its tightest radius, and notes whether it tightens, opens or runs long. The co-driver has a recording of every note that `run.js` can write, so a new road needs no new ones. After a change to the wording, rebuild them with `node scripts/rally/list-calls.mjs | python3 scripts/rally/build-codriver.py <kokoro.onnx> <af_heart.bin>`. The checks fail if a note has no recording.

## Driving systems

- `stages.js` and `world/` define the route, terrain, landmarks and textures.
- `cars.js` and `cars/` contain original drivable models of the Delta HF Integrale Evoluzione, Impreza 22B-STi and Sport quattro. Each has its own bodywork, wheels, lighting and spoiler, plus a modeled cockpit and crew. Every panel is cut from the surfaces in `cars/shell.js`, and `cars/occupants.js` seats the two people. The wing mirrors draw the road behind from the place on the glass alone. The garage images are renders of these same models, printed by `node scripts/rally/shoot-cars.mjs <local site address>`. The garage uses road-homologation power and mass figures. Driving setups are approximations.
- `physics.js` advances the car in fixed 1/120 s steps. It can shift gears itself or leave them to the driver. The view draws a blend of the last two steps, so the car stays steady against the camera at any display refresh rate. Four contact patches set suspension travel and chassis clearance. Each tyre’s suspension load, road surface and moisture determine cornering grip and braking force. ABS modulates each wheel independently, so braking with one side on gravel can turn the car. Suspension rates and obstacle bins are prepared before the start. Speed-sensitive steering and yaw assistance make keyboard corrections more forgiving, and the handbrake lets the driver rotate the car deliberately.
- Things beside the road give way. An obstacle with a `mass` comes loose when the hit is harder than it `holds`, and `world/knocked.js` throws or topples its instances. A bush has `drag` instead. Marker posts, signs, tape, hay bales, fences and young trees can be knocked down; grown trees, rock and buildings stand. Off the road the ground is rough, crops slow the car a little and ploughed soil slows it a lot.
- `view.js` renders the chase, cockpit, bonnet and bumper cameras, car articulation, contact shadows, tyre marks, and dust or smoke at the rear contact patches. `cars/cockpit.js` holds the interior: a moulded dashboard, instruments with a live trip meter, the driver's hands and the wipers. `postprocess.js` draws raindrops on the windscreen, which each wiper pass clears, and adds depth-based ambient obscurance, bloom, sun glare, tone mapping, grading and film grain. It averages the frames as they come (temporal anti-aliasing): each one is drawn a fraction of a pixel off the last, which smooths leaves and grass and lets the scene be drawn smaller than the picture. It also marches through the shadow maps for the light that the air scatters between the trees and in front of the lamps. `audio.js` mixes the engine with stereo loops of tyres, weather, animals and spectators, synthesized surface and impact layers, an environment reverb and the menu cues. It loads only the loops and pace notes that the stage needs. `scripts/rally/build-loops.py` makes the loops. `engine-voice.js` computes the engine on the audio thread: it follows the gas of each cylinder through its header pipe, the turbine and the silencer to the tailpipe. The pipes detune as they cool, a lift burns late before the fuel stops cylinder by cylinder, and the rev limiter drops single sparks. It adds the valves, the intake, the turbo and the gears that the driver hears from the bay.
- `race.js` handles the clock, pace notes, inputs, pause, recovery and finish. `main.js` handles the race hub, garage, conditions, rally and records.

Run `npm run test:rally` for lighting, shadow caching, timing, rivals, handling and complete forward/reverse driving checks. Run `npm run test:rally:browser` for the garage, timing, records, keyboard and touch flows in Chromium with SwiftShader, and to check that no shader reads more than the 16 textures a Mac allows. Set `RALLY_ANGLE` to an available hardware backend (for example `metal` on macOS) to exercise the GPU shadows and post-processing passes.
