## ground/*.webp, surface/*.webp — the photo PBR sets (Poly Haven, CC0)

Downloaded, not generated: every set is a photogrammetry scan from
[Poly Haven](https://polyhaven.com), released under
[CC0](https://polyhaven.com/license) (no attribution required; the authors
are credited here anyway). `tools/textures/fetch_polyhaven.py` fetches the 1k
maps and packs them, from the repository root (about fifteen seconds once the
80 MB of sources are in `work/polyhaven/`, which is git-ignored; no GPU):

    blender --background --factory-startup \
        --python fun/steil/tools/textures/fetch_polyhaven.py

(`-- --out DIR` writes the textures somewhere else. Any Python that can
`import bpy` runs it too; Blender is only there for its image codecs.)

Six ground layers at 1024², in the order the terrain's texture arrays hold
them, and three surface sets at 512² for models. 8.66 MB in all.

| file pair | Poly Haven asset | author | one repeat | changed |
|---|---|---|---|---|
| `ground/meadow` (layer 0) | [grass_ground](https://polyhaven.com/a/grass_ground) | Charlotte Baglioni | 2.51 m | linear gain 0.70, 1.10, 0.70 |
| `ground/hardpack` (1) | [dirt](https://polyhaven.com/a/dirt) | Charlotte Baglioni | 2.0 m | gain 1.8 |
| `ground/loose` (2) | [rocky_trail](https://polyhaven.com/a/rocky_trail) | Amal Kumar | 2.0 m | — |
| `ground/duff` (3) | [forrest_ground_03](https://polyhaven.com/a/forrest_ground_03) | Rob Tuytel | 2.0 m | gain 0.7 |
| `ground/granite` (4) | [rock_boulder_dry](https://polyhaven.com/a/rock_boulder_dry) | Dimitrios Savva (photography), Rico Cilliers (processing) | 1.8 m | gain 0.9, saturation 0.6 |
| `ground/scree` (5) | [gray_rocks](https://polyhaven.com/a/gray_rocks) | Dimitrios Savva | 1.8 m | gain 1.35, saturation 0.8 |
| `surface/bark` | [pine_bark](https://polyhaven.com/a/pine_bark) | Dimitrios Savva | 2.0 m | — |
| `surface/planks` | [old_planks_02](https://polyhaven.com/a/old_planks_02) | Rob Tuytel | 2.0 m | — |
| `surface/roof` | [roof_slates_02](https://polyhaven.com/a/roof_slates_02) | Rob Tuytel | 3.0 m | — |

The scans were chosen flat-lit and seamless, and for what stands on a
south-facing slope between 1650 and 2050 m in summer: short pasture turf, the
dry compacted tread of a trail, the same tread where it has broken up into
pebbles, larch and spruce needle litter, a weathered pale slab with lichen
stains, and angular grey rubble. They were not shot under one sky, so the
albedo of five of them is regraded in linear light until the six sit together:
the trail is lifted to the brightness of dry ground, the needle litter and
the slab are pulled down, the slab and its scree are cooled toward the same
grey, and the turf — a dry lowland lawn in the scan — is turned green. The
bark is a pine's, red-brown and plated, which is close to both the larch and
the spruce; the planks are weathered grey-brown boards for bridges, ramps,
fences and chalet walls; the roof is weathered wooden shingles.

Each set is two files:

| file | RGB | A |
|---|---|---|
| `<name>-a.webp` (sRGB, quality 88) | albedo | height, 64 levels from 3/255 (low) to 1 (high) |
| `<name>-n.webp` (data, quality 92) | R, G: tangent normal x, y (OpenGL, 0.5 = flat); B: roughness | ambient occlusion, 64 levels from 3/255 |

What the script does to the source maps (`diff` and `rough` and `ao` as JPEG,
`nor_gl` and `disp` as PNG, because the last two are data that would otherwise
be lossily compressed twice):

- the surface sets are box-filtered to 512², albedo in linear light, normals
  as vectors;
- the displacement is stretched between its 0.5 and 99.5 percentiles, so one
  deep crack does not squeeze the layer into a few grey levels;
- each normal map has its mean tilt removed (the needle litter leaned 5°) and
  is renormalised; only x and y are stored, z is `sqrt(1 − x² − y²)`;
- height and occlusion are blurred by 1.5 texels (wrapping, so they still
  tile) and stepped to 64 levels. WebP keeps alpha lossless whatever the
  quality, and at full detail the two alpha planes were over half of 13.7 MB;
- alpha never reaches 0, because a lossy WebP encoder discards the colour
  under a fully transparent pixel;
- every file is read back after writing: alpha must be bit-exact and the
  colour under the lowest alpha must not have darkened (no premultiplication).

The colour of `-n.webp` is 4:2:0 like any lossy WebP, so its finest octave of
normal detail is soft (mean error at full size 4–17/255 depending on the set,
2–8/255 one mip down); lossless files would have been three times the size.

`ground/ground.json` lists the layers in array order with the Poly Haven id,
the real-world size of one repeat in metres and the mean linear albedo, which
the terrain and grass shaders tint with; `surface/surface.json` is the same
for the three surface sets.

In the game the ground files become two `sampler2DArray`s through
`js/texture-array.js#loadTextureArray` (`-a` as `SRGBColorSpace`, `-n` as
`NoColorSpace`). It decodes with `createImageBitmap` and no premultiplication,
never through a 2D canvas, flips each bitmap so that v runs up the photograph
(a normal's green is then +v, red +u), and returns a 1×1 mid-grey array that
is replaced when the files arrive; a file that fails to load leaves its layer
grey. `restore()` on the returned object refills the array after a lost WebGL
context. In a shader:

    vec4 a = texture(uGroundA, vec3(uv, layer));   // a.rgb albedo (linear), a.a height
    vec4 n = texture(uGroundN, vec3(uv, layer));
    vec3 normal = vec3(n.xy * 2.0 - 1.0, 0.0);
    normal.z = sqrt(max(1.0 - dot(normal.xy, normal.xy), 0.0));
    float roughness = n.b, occlusion = n.a;

The packing is not three's own (`normalMap` expects z in blue, `roughnessMap`
reads green, `aoMap` red), so a stock `MeshStandardMaterial` cannot take a
`-n.webp` as it is: sample it in the material's patch as above.

`node tests/texture-check.mjs` (from `fun/steil`, dev server running) loads
`tests/pages/texture-array.html` in headless Chromium and compares every
layer on the GPU with `tests/pages/texture-array.json`, which the build script
writes from the source maps: mean colour and alpha, the colour under low
alpha, the top half against the bottom, the last mip level, the repeat, a
missing file, and a lost context. Rebuilding the textures rewrites that file.
