# trees.glb and textures/tree — the forest (built in Blender)

Not downloaded: `tools/blender/trees.py` (helpers in `treekit.py`) builds the
models and all four atlases from nothing, from the repository root (about two
minutes; Cycles on the CPU renders the sprigs and the impostors):

    blender --background --factory-startup \
        --python fun/steil/tools/blender/trees.py -- --out fun/steil/assets/models

`--stage sprigs,trees,impostors` runs part of it, `--draft` renders at 1x with
few samples, `--preview DIR` writes the atlases as PNGs over a flat colour.
`node tests/trees-check.mjs` holds the files to what is written here, and
`tests/pages/trees.html` is the reference renderer: `?view=stages&tree=larch_a&dist=60`
puts LOD0, LOD1 and the impostor side by side, `?view=forest` is a stand on a
slope seen from the trail with the stages switched by distance.

## The trees

Summer, no snow. Metres, +Y up, no node transforms. The stem crosses y = 0
centred on the origin and carries on 0.6 m below it, so a tree planted on a
slope does not float: put the origin on the ground and do not tilt the tree.

| node | what | tris LOD0 / LOD1 | height | crownRadius | crownBase | trunkRadius | impostor |
|---|---|---|---|---|---|---|---|
| `tree_spruce_a` | Norway spruce, open-grown: green nearly to the ground, whorled limbs that sag and turn up, hanging branchlets | 2646 / 300 | 22 | 3.51 | 0.35 | 0.217 | 0 |
| `tree_spruce_b` | Norway spruce, forest-grown: bare lower stem with dead stubs, narrow crown | 1455 / 280 | 22 | 2.51 | 8.74 | 0.202 | 1 |
| `tree_larch_a` | European larch, open-grown: light, irregular, upswept tips, bright tufted needles, fissured red-grey bark | 2078 / 300 | 24 | 4.16 | 3.90 | 0.232 | 2 |
| `tree_larch_b` | European larch, forest-grown | 1496 / 228 | 24 | 3.55 | 9.72 | 0.212 | 3 |

Each exists as `<node>_lod0` and `<node>_lod1` with the same extras:
`species` (`spruce` | `larch`), `height`, `crownRadius` (98th percentile of
the boughs' reach), `crownBase` (lowest green), `trunkRadius` (at 1.3 m),
`impostor` (row of the impostor atlas, 0 at the top), `impostorLayout` (below)
and `barkTile: [0.5, 4.2333]` (metres one bark strip covers, across and along).

Two primitives a node, named by material role, both sampling the sprig atlas:

- `bark` — stem, root flare, limbs, dead stubs. `POSITION`, `NORMAL`,
  `TEXCOORD_0` (into a bark strip), `TEXCOORD_1` (the same bark unwrapped to
  tile: u in quarter-turns round the stem, v in the same unit up it, for a
  renderer that brings its own tiling bark), `_SWAY`, `_AO`.
- `boughs` — the cards. `POSITION`, `NORMAL`, `TEXCOORD_0`, `_SWAY`, `_AO`.
  Draw two-sided. `NORMAL` is not the card's: it is bent towards crown-outward
  (0.72 outward + 0.42 card face), so a crown shades as a volume. Use it
  unflipped on both faces.

`_SWAY` is 0 at the stem's foot, rising up the stem and out along each limb to
1 at the tips. `_AO` (0.4..1) is ray-cast sky occlusion inside the crown;
multiply albedo by it. UVs are glTF's (v down from the top of the image): with
three.js textures loaded `flipY` use `1 - v`, as the harness does.

LOD1 keeps the stem (five sides) and replaces every bough with one or two
hanging curtains, sized so that its coverage and mean colour at 60 m are
within about 5 % of LOD0's (measured in the harness).

## textures/tree/sprigs-a.webp, sprigs-n.webp — 2048 x 1024

Real sprigs — every needle a spindle of geometry — rendered orthographically:
`-a` is flat albedo times a little baked occlusion (sRGB) with coverage in
alpha, `-n` a tangent-space normal map (linear; green is +v of a `flipY` texture, as three.js expects) over the same
layout. Colour is dilated under the transparent texels, and **alpha is never
0** (the floor is 1/255, because the WebP encoder throws away colour under
alpha 0): cut, do not blend.

Texels, x right, y down from the top; spruce in the top half, larch (+512 in
y) in the bottom half:

| cell | x, y, w, h | metres wide | what |
|---|---|---|---|
| bark, spruce / larch | 0 / 128, 0, 128, 1024 | 0.5 across 120 texels, 4.2333 m long | tiles in v; 4 wrapped gutter texels each side |
| `plate_a`, `plate_b` | 256 / 640, 0, 384, 512 | 1.0 | a side bough seen from above, base at the bottom |
| `curtain_a`, `curtain_b` | 1024, 0 / 256, 512, 256 | 1.6 | hanging branchlets, top edge at the top |
| `tip` | 1536, 0, 256, 512 | 0.9 | the leader |
| `small` | 1792, 0, 256, 512 | 0.8 | a short upper bough |

## textures/tree/impostors-a.webp, impostors-n.webp — 2048 x 2048

Every LOD0 tree from eight bearings, orthographic, 10 degrees above the
horizon. `-a`: albedo times `_AO` only — no sun — with coverage in alpha
(sRGB, same alpha floor). `-n`: the bent normals in the **tree's own frame**
(x, y, z as 0..1; linear), to be turned by the instance's yaw.

`impostorLayout = { cols: 8, rows: 4, cell: [256, 512], metres: [12.8, 25.9949],
origin: [0.5, 0.05], elevation: 10, azimuthStep: 45 }`

- Row = the node's `impostor` extra, row 0 at the top of the image.
- Column c is the view from bearing c x 45 degrees: the camera stands at
  (sin b, cos b) in the tree's (x, z) — column 0 looks north from the south
  (+Z) side — and image-right is (cos b, 0, -sin b).
- A cell is `metres` wide and tall on an upright card; the tree's origin is
  at `origin`: half-way across, 5 % of the cell up from its bottom edge.

## Drawing them (from tests/pages/trees.html)

Lambert, MSAA with alpha-to-coverage, no blending. Stage distances the
calibration was done at: LOD0 to 30 m, LOD1 to 110 m, impostors beyond.

```glsl
// coverage: one pixel of soft edge, whatever the mip
float coverage(float a, float cut) { return clamp((a - cut) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0); }

// LOD0 / LOD1, after map_fragment. atlas = vec2(2048., 1024.); leaf = 1 on boughs, 0 on bark
vec2 dx = dFdx(uv * atlas), dy = dFdy(uv * atlas);
float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
// mips average shoots and gaps into a flat half-cover: jitter the cut per mip texel so cards stay porous
float l0 = floor(lod);
float h = mix(hash(floor(uv * atlas * exp2(-l0))), hash(floor(uv * atlas * exp2(-l0 - 1.0))), lod - l0);
float cut = 0.42 + (h - 0.5) * 0.3 * leaf * min(1.0, lod * 0.5);
// a card seen along its own plane is a line: let it go
vec3 face = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
float edgeOn = mix(1.0, smoothstep(0.055, 0.22, abs(dot(face, normalize(vViewPosition)))), leaf);
diffuseColor.rgb *= vAO;
diffuseColor.a = coverage(texel.a * (1.0 + 0.2 * lod) * edgeOn, cut);   // 0.2 * lod: crowns fill in with distance
if (diffuseColor.a <= 0.0) discard;

// normals: the bent vertex normal on both faces, then the sprig normal map (scale 0.7)
vec3 normal = normalize(vNormal);                      // no gl_FrontFacing flip
normal = normalize(getTangentFrame(-vViewPosition, normal, uv) * mapN);

// translucency, added after the Lambert sun term (sunV = view-space sun direction)
float nl = dot(normal, sunV);
float wrap = clamp((nl + 0.6) / 1.6, 0.0, 1.0) - clamp(nl, 0.0, 1.0);
float through = pow(clamp(dot(-sunV, normalize(vViewPosition)), 0.0, 1.0), 4.0);
directDiffuse += albedo * vec3(0.95, 1.15, 0.6) * sunColor * (wrap * 0.28 + through * 0.45) * leaf / PI;

// impostor: two unit quads a tree (aCard 0 and 1, position.x in -0.5..0.5, position.y in 0..1)
float c = (atan(toCam.x, toCam.z) - yaw) / radians(45.0);
float col = floor(c) + aCard;                           // the two views either side of the eye
float fade = 1.0 - smoothstep(0.4, 0.95, abs(c - col)); // the further one fades out by coverage
float b = col * radians(45.0) + yaw;
vec3 p = foot + vec3(cos(b), 0.0, -sin(b)) * (position.x * 12.8 * scale)
              + vec3(0.0, (position.y - 0.05) * 25.9949 * scale, 0.0);
vec2 uv = vec2((mod(col, 8.0) + position.x + 0.5) / 8.0, 1.0 - (row + 1.0 - position.y) / 4.0);  // flipY texture
// fragment: alpha = coverage(texel.a, 0.36) * fade; normal = rotateY(texture(impostorsN, uv).xyz * 2.0 - 1.0, yaw)
```

Shadows: a depth material with `alphaTest: 0.35` on the same atlas. Wind: move
a vertex by `wind * _SWAY * _SWAY`, plus a small vertical flutter scaled by
`_SWAY`.
