## terrain/ — the mountain (generated, no outside data)

Three files, all made by `tools/terrain/build_dem.py` from nothing but the
course: no survey data, scans or downloads went into them, so there is no
licence to carry. The place is invented but modelled on the north side of
the Valais above the Rhône (Riederalp looking south to the Weisshorn and
the Mischabel): the course comes down a sunny alp under the ridge it is
named after, onto a terrace, above the forested wall of a deep east–west
valley; across that valley side valleys run south into a glaciated range.

| file | bytes | what |
|---|---|---|
| `dem.bin` | 2 097 152 | heights, 1024² little-endian Uint16 |
| `dem.json` | 129 | how to read them |
| `far-cover.webp` | 2 568 346 | what the ground is wearing and how much sun it gets, 2048² RGBA, lossless |

### Rebuilding

Whenever `js/course.js` changes, from the repository root:

    node fun/steil/tools/terrain/export-track.mjs
    blender --background --factory-startup \
        --python fun/steil/tools/terrain/build_dem.py -- [--out DIR] [--preview DIR]

then `node tests/dem-check.mjs`, `node tests/course-check.mjs` and
`node tests/terrain-build-check.mjs` from `fun/steil` (the last two use the
baked DEM whenever it exists). Any Python with numpy that can `import bpy`
runs the build too; Blender is only there to write the WebP (there is no
PIL here). About 90 s on four cores, no GPU. The output is byte-for-byte
the same every run. `--preview DIR` also writes `dem-map.png`, the shaded
relief under the cover, north up.

### dem.bin and dem.json

`{ size: 1024, cell: 20, originX: -10000, originZ: -7000, base: 825, scale: 0.05, sunDir }`

- Node `(ix, iz)` stands at world `(originX + ix·cell, originZ + iz·cell)`
  and its height is `base + scale·u16[iz·size + ix]` metres above sea
  level: 825 m to 4101.75 m in 5 cm steps. The nodes cover x −10 000 …
  10 460 and z −7 000 … 13 460 (+x east, +z south, the start line at the
  origin, 2050 m).
- Read it only through `dem.at(x, z)` from `js/dem.js`. That is a cubic
  B-spline through the nodes, smooth to the second derivative. It does not
  pass through the stored heights, and the build fits that surface, not the
  nodes.
- `sunDir` is a copy of `SKY.sunDir` (`js/config/sky.js`). `build_dem.py`
  holds the literal, and `dem-check` and `terrain-build-check` assert they
  are equal. If the sun ever moves, change both and rebuild: the cover's
  shadows are baked for it.

The landscape, for anyone placing things in it:

- **The course:** `dem.at` lies within 9.0 m of the centre line from end to
  end (DESIGN 3.2 allows 10). `ground.js` takes up the rest. The miss is
  deliberately not driven lower. In the hairpins at 1000 and 1100 m, a DEM
  pulled hard onto the line is steep exactly where each flat hairpin needs
  fill. `ground.js` spreads that fill into the inside of the bend, where it
  hides the exit, and `course-check`'s sight lines fail. So the fit is a
  least-squares correction, stiff around the bends (`SMOOTH`, `BEND` in the
  script). Between 160 and 260 both checks pass; it is set at 180.
- **The alp:** within about 700 m of the course the ground is the plane the
  course fits (26.6 % to the south), bent broadly toward the line. Eroded
  relief fades in from 150 m out, and beyond 1.7 km the mountain is its own.
- **The trough:** its floor falls west, 1010 m to 880 m. The axis runs at
  z ≈ 3.1–3.5 km, 1.5 km beyond the finish and 700 m below it. The floor is
  flat and 650 m wide, the walls are forested.
- **The side valleys:** one opens straight across from the course (x ≈ 0,
  heading south to z ≈ 9 km), one at x ≈ −6.5 km, one at x ≈ +6.2 km. Two
  tributaries come off the ridge behind the course, at x ≈ −3.7 km and
  +4.6 km.
- **The range:** its summits are 4086 m at (−0.9, 9.9) km, 4081 m at
  (−6.6, 10.3), 4045 m at (7.2, 10.0) and 4035 m at (3.1, 9.9), with
  glaciers in the cirques below them. Behind the start the ridge rises to
  3563 m at (3.3, −2.3) km.

### far-cover.webp

2048² texels of 10 m over x `originX … originX + 20 480`, z `originZ … originZ + 20 480`.
**Row 0, the top of the image, is the north edge (z = originZ).** Column 0
is the west edge. Load it as data: `flipY = false`, no premultiplication,
no colour-space conversion (`createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })`,
or a texture with `colorSpace = NoColorSpace`). Sample it at
`uv = ((x − originX) / 20480, (z − originZ) / 20480)`.

| channel | meaning (0..1) |
|---|---|
| R | snow and ice: glaciers wherever the build laid ice, and summer snow above about 2900 m on north faces and 3200 m on south faces, but not on rock steeper than about 45° |
| G | bare ground, on the lines of `TERRAIN.cover`: 0 soil (meadow, forest floor), 0.5 scree (fans below cliffs, rubble above about 2500 m), 1 rock (slopes over about 37–43°, and steep ground above about 2800 m) |
| B | forest density, larch and spruce. The treeline is about 1950 m, up to 70 m higher on sunny faces and lower on shady ones, and ragged. The forest stays off the valley floor (meadows), rock, scree and snow, and avalanche chutes are cut down the steep slopes |
| A | sun visibility × ambient occlusion for `sunDir`. Visibility comes from a horizon march across the DEM out to 9 km, its edge softened over ±1.7°. Occlusion comes from how far a point lies below the mean ground around it, at 40, 150 and 500 m |

How the channels are stored:

- Every channel is classified on the ground smoothed over about 30 m.
- R, G and B hold 32 levels each and A holds 64. Sampled with filtering
  the steps don't show, and this keeps the file under 3 MB. Plain lossless
  was 6.2 MB.
- Lossy WebP is never used. Its colour transform and chroma subsampling
  bleed the four unrelated channels into each other: 14/255 on forest at
  quality 95.
- A is never below 1/255, because the WebP coder throws away the colour of
  a texel whose alpha is 0.
- The build writes the file, reads it back through Blender, and fails if any
  channel moved.
- Inside `ground.near`, `ground.js`'s own biome takes over from the cover.
  The two share the treeline and the slope thresholds, not the exact
  boundaries.
