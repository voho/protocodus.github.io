# Rally Atlas

Serve the repository root with any static HTTP server and open `/fun/rally/`. The game uses the site's local Three.js distribution. It downloads its driving assets when a run starts. Best times and the last vehicle and direction are stored on the current device.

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

The pasture surface and its grass share a color field that ranges from dry hay to damp green. Individual curved blades follow the rendered ground, including the shoulder ribbons. The mown strip follows the road edge. Longer stems grow along actual fence spans, with breaks at gates and drives. The forest margin introduces bilberry, nettles, ferns and young trees as the ground gives way to leaf litter. Grass density falls gradually with viewing distance. Ground, foliage and architecture sources are listed in the [environment credits](world/asset-credits.txt).

The villages include patterned timber gables and covered galleries on selected farmsteads. Recessed cottage windows project four furnished room panoramas behind separate curtains, and their glass and the rally cars share nearby scenery reflections. Gravel drives follow the actual ground and shoulder triangles through the garden gates. Soil under the eaves and hollyhocks along selected walls tie the buildings into the meadow. See the [architecture credits](world/architecture/credits.txt).

Sixteen sculpted banks and hollows shape the pasture, rock cuttings and woodland floor. Their elevation feeds both the terrain mesh and tyre contact. At Janova vyhlídka, split crowns and stepped shelves cast their own shadows. Sandstone beds continue across neighbouring faces, with iron stains on the walls and moss around the foot of the rock. Fallen blocks collect below the exposed faces. Pine and scrub take root on the exposed triangles of the shelves, while the road bends between pockets of beech, spruce and hazel.

The afternoon sky supplies the reflections and the direction of the sun. Two shadow maps cover the road ahead. The stage does not move, so they are redrawn only after the camera has travelled a few metres, and the car casts into a small third map every frame. A baked table (`world/visibility-czech.bin`) lists the scenery that can be seen from each ten metres of road, and everything else is skipped. Rerun `node scripts/rally/bake-visibility.mjs <local site address>` after changing the scenery, otherwise the game ignores the stale table. Grazing light reveals the relief of the worn tarmac, exposed earth and sandstone bedding. The loader prepares the scenery and shadows before the countdown. The stationary grid only redraws when its camera or viewport changes. The game measures the browser’s idle frame interval in the hub and on the grid. When the averaged frame time falls below 60 fps, the game steps down a quality ladder: first resolution on dense displays, then vegetation and shadow detail, then post-processing. It steps back up after a steady spell. Open the game with `?stats` to see the frame rate and the current step. A steady 30 Hz battery-saving display can retain the full scenery detail. Software renderers use the baked canopy shading and tyre contact shadows to avoid rasterizing forest shadow maps on the CPU.

The reverse run uses the same physical world. The directed route in `run.js` reverses the heading, longitudinal grade, lateral sign, sector order and corner calls. The stage briefing displays 10 m contours and the road elevation profile, which ranges from 358 to 391 m above the Baltic datum. The HUD draws the angle and direction of each corner call and shows the distance to turn-in. The route map marks the sector splits, finish and current heading. An isolated browser stall resumes with one frame of driving time so the car and stopwatch stay together. Each direction has its own clock record. Ordered control lines block shortcuts and place a recovered car at its last verified section.

## Driving systems

- `stages.js` and `world/` define the route, terrain, landmarks and textures.
- `cars.js` and `cars/` contain original drivable models of the Delta HF Integrale Evoluzione, Impreza 22B-STi and Sport quattro. Each has its own bodywork, wheels, lighting and spoiler, plus a modeled cockpit and crew. The garage images are renders of these same models. The garage uses road-homologation power and mass figures. Driving setups are approximations.
- `physics.js` advances the car in fixed 1/120 s steps. The view draws a blend of the last two steps, so the car stays steady against the camera at any display refresh rate. Four contact patches set suspension travel and chassis clearance. Axle loads govern steering and braking grip. Speed-sensitive steering and yaw assistance make keyboard corrections more forgiving, and the handbrake lets the driver rotate the car deliberately.
- `view.js` renders the chase and bonnet cameras, car articulation, contact shadows, tyre marks, and dust or smoke at the rear contact patches. `postprocess.js` adds depth-based ambient obscurance, bloom, sun glare, tone mapping, grading and film grain. `audio.js` mixes the recorded engine loops with synthesized turbo, tyre, surface and impact layers, an environment reverb and the menu cues.
- `race.js` handles the clock, pace notes, inputs, pause, recovery and finish. `main.js` handles the race hub, garage, direction and records.

Run `npm run test:rally` for the timing, handling and complete forward/reverse driving checks. Run `npm run test:rally:browser` for the garage, timing, records, keyboard and touch flows in Chromium.

## Later stage reference

The Swiss mood board is reserved for a future stage. Its reference sequence is a lower valley railway viaduct, stacked uphill switchbacks, a stone hotel inside a hairpin and an exposed upper pass with retaining walls, granite and snow on the far peaks. France and Canada remain future locations.
