# alpine-boulders.glb, alpine-crags.glb — the rocks (from Alpen)

Both files are copies, byte for byte, of the ones Alpen ships
(`fun/alpen/assets/models/nature/`). The scripts that build them are copied
beside Steil's other Blender scripts so the rocks can be rebuilt or changed
here: `tools/blender/rocks.py` and `tools/blender/fieldkit.py`, the latter
with the few helpers Alpen imports from its other scripts written into it.
From the repository root (about eight minutes on the CPU, most of it the
bake; no GPU needed):

    blender --background --factory-startup \
        --python fun/steil/tools/blender/rocks.py -- --out fun/steil/assets/models

(`--preview DIR` renders each rock; `--only boulders|crags` builds one file;
`--atlas 1024 --samples 8` is a quick draft.) The bake projects Alpen's
granite and slate photographs, which the copy reads from
`fun/alpen/assets/textures/rock/` rather than keeping a second set — so the
rebuild needs Alpen checked out beside Steil, and the previews stand the
rocks on Alpen's snow, not on grass.

Each rock is a signed distance field written the way the stone was made — a
body cut by its joint planes, its edges weathered back, chipped, split along
its cleavage — meshed, decimated to a closed low surface, and textured by a
Cycles bake from the full-detail surface: albedo with the occlusion
multiplied in, lichen and drip stains on the faces that see the sky.
Alpen's `assets/models/MODELS.md` tells it in full.

| file | node | rock | tris | size (m, x × y × z) | `aspect` | `sink` |
|---|---|---|---|---|---|---|
| `alpine-boulders.glb` | `boulder_slate` | slate, plates on edge | 2450 | 2.4 × 1.28 × 2.8 | 0.90 | 0.16 |
| | `boulder_iron` | schist slab | 2450 | 2.7 × 0.68 × 3.0 | 0.45 | 0.16 |
| | `boulder_granite_a` | granite, low | 2450 | 3.1 × 1.12 × 3.2 | 0.70 | 0.14 |
| | `boulder_granite_b` | granite, tall | 2450 | 2.8 × 1.87 × 2.5 | 1.34 | 0.14 |
| | `boulder_granite_c` | granite, long | 2450 | 3.2 × 1.93 × 2.2 | 1.20 | 0.14 |
| `alpine-crags.glb` | `crag_face` | bedded gneiss face | 4882 | 20.8 × 15.0 × 13.3 | 1.44 | 0.2 |
| | `crag_buttress` | jointed buttress | 4890 | 15.4 × 15.9 × 12.1 | 2.06 | 0.2 |
| | `crag_block` | granite tor | 4898 | 21.6 × 11.9 × 15.8 | 1.10 | 0.2 |

## The frame

Every node stands on y = 0, centred on its own origin in x and z, with no
transform; metres, +Y up. The meshes are closed, so a rock can be turned any
way about Y and scaled. The crags are made to be looked at down +z
(`faces: "+z"` in their extras): the back has a fraction of the texels.

Extras on every node: `rock` (its kind), `aspect` (height over the
half-width a round collider should assume: radius = height / aspect) and
`sink` (the fraction of its height meant to stand below the ground — the
foot is baked dark and soiled up to there, so bury it that far).

## Material and atlas

One primitive per node, `POSITION`, `NORMAL`, `TEXCOORD_0`; no `_AO` (it is
in the texture). One material per file (`alpineBoulders`, `alpineCrags`) and
one embedded image: a 2048² WebP atlas (`EXT_texture_webp`), sRGB base
colour, shared by every node in the file, UVs in 0 .. 1.

`js/glb.js#glbImages(buffer)` hands the image out as
`[{ mimeType, bytes }]`; `parseGlb` reads the nodes. In the browser:

    const [{ mimeType, bytes }] = glbImages(buffer);
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }));
    const map = new THREE.Texture(bitmap);
    map.flipY = false;                    // glTF's v runs down from the image's top
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;

`tests/pages/props.html` draws them this way, and `tests/props-check.mjs`
holds both files to the table above.
