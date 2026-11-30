# props.glb — course furniture and buildings (built in Blender)

Not downloaded: `tools/blender/props.py` builds it, from the repository root
(a few seconds; nothing is rendered):

    blender --background --factory-startup \
        --python fun/steil/tools/blender/props.py -- --out fun/steil/assets/models

`--preview DIR` adds two Cycles (CPU) renders of every prop under the game's
sun; `--only chalet,fence` builds some of them. `tools/blender/propkit.py`
holds the method, which is Alpen's `hut.py`: a thing made of boards, beams
and stones is modelled as boards, beams and stones.
`node tests/props-check.mjs` holds the file to everything below, and
`tests/pages/props.html` shows it under the game's sun beside a 1.8 m figure
(`?slope=0.2` tilts the meadow, `?backs=1` paints back faces magenta).

## The frame

Every node sits at its own origin with no transform, metres, +Y up. +Z is
the direction of travel through the start gate and the finish arch, and the
front of the chalet, the barn and the bench; +X is the rider's left. y = 0
is the ground line at the origin. A prop planted on a slope carries its
footing on below that by `below` metres, so its downhill side never floats —
place the origin on the ground and do not tilt the prop.

## What each one is

| node | what, at its real size | tris | extras |
|---|---|---|---|
| `prop_start_hut` | A timber start hut on a plank platform 3 m wide, 4 m long and 1 m off the ground, open to the front and with a 1.9 m doorway behind; the platform runs out under the start gate (two posts, a beam, the START board, the timing wand at shin height on the rider's right) and drops down a 15° plank ramp. A second, 18° ramp behind is the way up. Ridge 4.4 m. The **origin is on the start line**: the platform is z −4 .. 0, the ramp toe z 4.44, the access toe z −7.79. | 1210 | `line: [y, z]` of the start line (`[1, 0]`); `ramp: [[z, y], …]` the riding surface from the platform's back edge to the ramp toe, `access: [[z, y], …]` from the rear toe up to the platform — both the exact deck profile, crest and toe rounded so the slope is continuous; `rampShape`, `accessShape: { angle (rad), crestRadius, toeRadius }`; `halfWidth: 1.5` of the deck; `gate: { clearWidth: 3.04, clearHeight: 2.55 }`; `doorway: { width: 1.9, height: 2.23, z: −3.94 }`; `below: 0.5` |
| `prop_finish_arch` | A 30 cm aluminium box-truss arch, 6.6 m over the legs and 4.55 m high, ZIEL banners on both faces, scrims on the legs, ballast on the base plates; a photocell tripod and the timekeeper's yellow case at the +x foot, the reflector at the other. | 1296 | `clearWidth: 6.0`, `clearHeight: 3.75` (nothing of the arch is inside that opening), `line: 0` (z of the timing beam), `below: 0.4` |
| `prop_chalet` | A Bernese chalet, 9 × 7 m: stone plinth, whitewashed ground storey to 2.55 m, a Blockbau storey of eight 30 cm logs above it with the log ends crossing at every corner, a balcony of sawn balusters with four boxes of geraniums, shuttered windows, door and stone steps, a bench, a flag; a 25° shingle roof overhanging 1.4 m, held down by poles and stones; chimney. | 5839 | `footprint: [4.5, 3.5]` half-extents of the walls in x, z; `height: 7.275` (ridge); `eave: [5.91, 4.32]` half-width and height of the eave line; `roof: [5.91, −4.56, 5.31]` half-width, back verge z, front verge z; `chimney: [x, y, z]` of its top; `below: 1.5` |
| `prop_hay_barn` | A Stadel: a 4 × 5 m log hay barn of eight 26 cm courses on stone posts capped with flat mouse stones, floor 0.93 m up, 27° roof, plank door and stone steps on the front. | 1066 | `footprint: [2.0, 2.5]`, `height: 4.271`, `floor: 0.93`, `below: 1.0` |
| `prop_fence` | One bay of post-and-rail pasture fence: a 1.2 m post **at the origin** and three split rails reaching +x to the next post. | 76 | `bay: 2.5` spacing of posts along x; `height: 1.2`; `below: 0.45` |
| `prop_tape_pole` | A fibreglass course stake with a wrap of tape and a clip where the ribbon ties on. | 39 | `clip: 0.9` height the tape ribbon meets it; `height: 1.2`; `below: 0.3` |
| `prop_sign` | A Swiss hiking signpost: a 2.4 m galvanised pole, three yellow blades with white-red-white tips and black lettering bars, the white place plate. | 198 | `height: 2.4`, `below: 0.5` |
| `prop_marker` | A white-red-white trail blaze on a 1 m post. | 44 | `height: 1.0`, `below: 0.4` |
| `prop_bridge` | One metre of bridge: five planks across three stringers, a kerb each side. z 0 .. 1, **the deck's top is y = 0**, the structure hangs below it. Instance it end to end along the trail. | 146 | `length: 1.0` (the instancing pitch), `halfWidth: 1.2`, `deck: 0.0`, `kerb: 0.17` (top of the kerbs), `below: 0.3` |
| `prop_bench` | A timber bench 1.8 m long, facing +z. | 108 | `seat: 0.465`, `halfLength: 0.9`, `below: 0.27` |

10,022 triangles in all (budget 14,000).

## Materials are roles

Each primitive's material name is a role; the game owns the look.

| role | on | suggested base colour |
|---|---|---|
| `timber` | structural wood: posts, beams, logs, rails | `#8a6a48` |
| `timberDark` | sun-browned wood: the chalet's Blockbau storey and purlins, the barn's logs, the bridge's stringers | `#4b3524` |
| `planks` | weathered grey boards: decks, ramps, doors | `#8d8576` |
| `roof` | shingles | `#6e6860` |
| `stone` | plinths, posts, steps, roof stones | `#8b8a84` |
| `plaster` | the chalet's ground storey, chimney | `#e9e4d8` |
| `metal` | truss, sign pole, tripod | `#b4b8bc` |
| `steelDark` | ballast, the photocell and its tripod, door latches, the stake's clip | `#2b2d31` |
| `bannerRed`, `bannerWhite` | banners, lettering, blazes, the flag | `#d3222a`, `#f3f3ee` |
| `signYellow`, `signBlack` | sign blades, the timing case | `#f2c200`, `#17171b` |
| `markerRed` | trail blazes, blade tips, the timing wand | `#d21f26` |
| `glass` | window panes, photocell lens | `#1b2630` |
| `flowerRed`, `leafGreen` | geraniums | `#d1202c`, `#3f6b2a` |
| `fibreglass`, `tape` | the course stake and its wrap of tape | `#e9e3d0`, `#e03a2c` |

Lettering (START, ZIEL) is geometry in `bannerWhite`, on both faces.

## Vertex attributes

`POSITION`, `NORMAL`, `TEXCOORD_0`, and two float scalars, `_AO` and `_TONE`.

* `TEXCOORD_0` is **in metres** on `timber`, `timberDark`, `planks`, `roof`,
  `stone` and `plaster`: divide by the size of the ground a tiling photograph
  covers (`metres` in `assets/textures/surface/surface.json`). Wood has u
  across the grain and v along it, which is how `planks-a.webp`'s boards run;
  every member has its own random offset. Roofs have u along the eave and v
  up the slope. Stone and plaster are planar, v up. The other roles carry
  (0, 0).
* `_AO` is baked sky occlusion, 0.4 (buried in a corner) .. 1 (open),
  including the ground the prop stands on. Multiply it into the ambient
  term; the test page also puts half of it on the direct term.
* `_TONE` is the board's own brightness, constant over a piece: about
  0.8 .. 1.15 on anything weathered, 1 on paint and metal, 0.5 on the dark
  inside of the barn. Multiply the base colour by it, or every wall is one
  flat brown.

No textures are embedded and none were baked.
