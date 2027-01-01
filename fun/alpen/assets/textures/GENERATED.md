# Alpen generated texture sources

Generated with built-in image-generation tools for real-time WebGL use.

## Texture Asset Catalog

### 1. Terrain & Snowpack (`assets/textures/snow/`, `assets/textures/rock/`)
- **`snow/snowpack.webp`**: Not generated — heights grown by `tools/textures/snowpack.py`: snow blown into drifts a pinch at a time, a piste skied by twenty-six turns, and close up powder, wind crust, ice and broken snow. One grey atlas; `js/snowpack.js` lights it for the sun of the moment.
- **`snow/powder-puffs.webp`**: Not generated — four clouds of powder ray-marched by `tools/textures/powder.py`, lit from the right, the left and above, which `js/powder.js` mixes for the sun's direction.
- **`snow/groomed-surface.webp`**: Seamless groomed Swiss-piste corduroy ribs.

  It is data, not a picture (lossless WebP, sampled as `NoColorSpace`): R is
  albedo variation and G is height, both centred on one half. B and A carry the
  height's slope, baked offline so the terrain shader reads its relief in one
  fetch instead of differencing three: `B = G(uv) − G(uv + probeX)` and
  `A = G(uv) − G(uv + probeZ)`, encoded as `127.5 + d·127.5`, with probes of
  1.8 cm along +V (world X) and +U (world Z). Rebake with the same probes if the
  height channel ever changes.
- **`rock/rock-granite.jpg`**: High-relief Swiss granite cliff rock.
- **`rock/rock-sandstone.jpg`**: Warm alpine sandstone rock outcropping.
- **`rock/rock-slate.jpg`**: Dark layered Swiss alpine slate rock with fine fissures and frost crystals.

### 2. Player & NPCs (`assets/textures/rider/`)
- **`rider/snowboard-topsheet.webp`**: The high-contrast geometric alpine racing board photograph, cropped to the deck and turned nose-down so its length runs up `v`, the parameterisation `riderModel.js`'s `loft` writes; the deck's own `u` range (0.1125–0.8875) is the print's width, and the margins are bled from its edge columns.
- **`rider/snowboard-retro.jpg`**: 1990s retro alpine freestyle snowboarding graphic with vibrant electric cyan, magenta, and solar yellow geometric angles.
- **`rider/rider-fabric.jpg`**: Technical waterproof micro-ripstop Gore-Tex outerwear fabric with mountain weatherproofing weave.

### 3. Alpine Huts & Architecture (`assets/textures/huts/`)
- **`huts/alpine-wood-planks.jpg`**: Weathered rustic Swiss alpine timber planks with natural grain and snow dust.
- **`huts/shingle-roof-snow.jpg`**: Weathered mountain cabin wooden roof shingles with snow patches and frost dusting.

### 4. Trees & Flora (`assets/textures/tree/`)
- **`tree/spruce-boughs-v2.png`**: Dense green spruce boughs and snow-loaded variants, generated from the original card atlas layout with the built-in image tool. Black background is keyed identically in colour and shadow shaders; bark occupies the left strip. Original atlas is retained. Used by the instanced conifer crowns, with no added mesh triangles.
- **`tree/pine-needles.jpg`**: Alpine conifer evergreen needles.
- **`tree/frosty-conifer-boughs.jpg`**: Dense frost-covered Norway spruce and stone pine conifer needles.
- **`tree/tree-bark.jpg`**: Deep conifer pine bark texture.
- **`tree/weathered-tree-bark.jpg`**: Rugged alpine conifer pine bark with deep vertical furrows and settled snow.
- **`tree/alpine-sprigs.webp`**: Not generated — spruce, fir, stone pine and larch sprigs modelled and rendered in Blender by `tools/blender/sprigs.py`, with their snow-loaded twins and three bark strips. The atlas the Alpine forest's cards point into. See `assets/models/MODELS.md`.
- **`tree/alpine-impostors.webp`**: Not generated — each modelled Alpine tree rendered in Blender by `tools/blender/trees.py` from three bearings, the far forest's crossed cards. See `assets/models/MODELS.md`.
- **`tree/sapling-impostors.webp`**: Not generated — a render of the Poly Haven CC0 fir and pine sapling models, three views each, used as impostor cards for the young forest. See `assets/models/MODELS.md`.

### 5. The mountains round the run (`assets/textures/backdrop/`)
The photographed sky panoramas that used to be here are gone: the horizon is a model now (`assets/models/backdrop/alps.glb`, see `assets/models/MODELS.md`), and the sky over it is drawn by `js/sky.js`.
- **`backdrop/alps-shape.webp`**: Not generated — baked by `tools/blender/backdrop.py` from the same landscape the model is cut from. Data, not colour: the ground's normal (x and z) and its cavity, on the model's own frame (u the bearing, v the log of the distance).
- **`backdrop/alps-cover.webp`**: Not generated — the same, for the snow, forest and glacier cover.

### Loading screen (`assets/ui/`)
- **`ui/loading.webp`**: Not generated — a still of the game itself (seed `1EE9566`, midday, 1440×810), the picture the loading screen shows until the first frame is drawn. Set as `--curtain-art` in `alpen.css` for `fun/shared/alpine-ui.css`.
