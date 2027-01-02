# Alpenslide: what it is made from

Everything shipped here may be used commercially.

| What | From | Licence | Credit |
|---|---|---|---|
| The runs' centre lines, the houses, the railway and the woods (`track.json`, `world.json`, `trees.bin` in `data/`, `data/igls/` and `data/lakeplacid/`) | OpenStreetMap, read from Overture Maps release 2026-12-16.0 | ODbL 1.0 | © OpenStreetMap contributors, Overture Maps Foundation (shown on the menu) |
| The ground and the mountains (`near.*`, `far.*` in the same three directories) | Terrain Tiles on AWS Open Data (Mapzen) | Open data, attribution asked for | Mapzen Terrain Tiles and the surveys its attribution page lists |
| The slider's, the ski jumper's and the spectators' bodies, skeleton and skin weights (`data/rider.glb`, `data/jumper.glb`, `data/crowd.glb`) | MakeHuman base mesh, macro targets and game-engine rig, taken from the MPFB2 repository at commit `3527e72` (`LICENSE.ASSETS.md`) | CC0 1.0 | MakeHuman community (no credit required) |
| Suit, helmet, sled, shoes and boots, clothes, start house, gantry, barriers, camera, mast (`data/rider.glb`, `data/jumper.glb`, `data/crowd.glb`, `data/venue.glb`) | Built for this game by `tools/models/*.py` with Blender's Python module | The site's own | none needed |
| The loading screen's picture and the card (`alpenslide-art*.webp`, `alpenslide-card.webp`) | Taken in the game itself by `tools/stills.mjs` | The site's own | none needed |
| Trees, dwarf pine, alder scrub, boulders, winter plants | Alpen's own models (`fun/alpen/assets/models/MODELS.md`) | The site's own | none needed |
| Clouds, the close-up relief of lying snow, powder in the air, and the pacing of frames | Alpen's own (`fun/alpen/js/clouds.js` with `assets/textures/clouds/cumulus.webp`, `fun/alpen/js/snowpack.js` with `assets/textures/snow/snowpack.webp`, `fun/alpen/js/powder.js` with `assets/textures/snow/powder-puffs.webp`, `fun/alpen/js/frame-pacer.js`) | The site's own | none needed |
| three.js r185 | `/assets/vendor/three` | MIT | three.js authors |

## Rebuilding the models

    python -m venv v && v/bin/pip install bpy numpy pillow
    git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/mpfb2
    git -C mpfb2 sparse-checkout set --no-cone '/LICENSE*' '/src/mpfb/data/3dobjs/' \
        '/src/mpfb/data/targets/macrodetails/*young*' '/src/mpfb/data/targets/macrodetails/*old*' \
        '/src/mpfb/data/rigs/standard/*game_engine.json'
    v/bin/python -I tools/models/slider.py mpfb2 --preview /tmp/shots
    v/bin/python -I tools/models/crowd.py mpfb2 --preview /tmp/shots
    v/bin/python -I tools/models/venue.py --preview /tmp/shots

`--preview DIR` renders each model with Cycles so it can be looked at before it goes into the game.

`slider.py` also writes `data/jumper.glb`, the same figure as a ski jumper: leaner, fingers straight, in boots to the shin. Alpenslide does not load it; Alpenjump does.
