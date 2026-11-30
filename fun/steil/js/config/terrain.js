/* Terrain: how the ground is cut into meshes, what the far-shadow mask and
   the scattered objects are made of. Read by terrain-build.js and
   scatter.js, which run in a worker as well as on the page and therefore
   never read RENDER: everything that shapes a buffer is here. Metres. */
export const TERRAIN = {
  /* The near quadtree. Every tile is `cells` × `cells`; a tile is cut to the
     next finer level while any of it is within `reach` of the centre line
     of that finer level. The coarsest level is the 512 m root grid, aligned
     to the world origin. */
  cells: 64,
  levels: [
    { cell: 1, reach: 64 },
    { cell: 2, reach: 192 },
    { cell: 4, reach: 448 },
    { cell: 8 },
  ],
  /* Skirt depth per level. The worst gap at a level change is the coarse
     edge's chord against the fine edge's midpoints, which terrain-build-check
     measures: about 0.2 m off the trail, and up to a drop's height where a
     jump crosses a 1 m tile's edge between its two LODs. */
  skirt: [2, 2, 4, 8],
  // Shading normals are the slope of the ground over this span either side, at every level.
  normalSpan: 2,

  /* The trail ribbon: rows `along` apart, `tread` the widest spacing across
     the tread, and `verge` columns (as shares of the blend) out to where the
     trail stops shaping the ground. A segment is about `segment` long. The
     low LOD keeps every `lowRows`-th row and every `lowCols`-th tread column. */
  ribbon: {
    along: 0.33,
    tread: 0.25,
    // Close at the tread edge, where a feature's side falls away over GROUND.feature.side.
    verge: [0.08, 0.17, 0.27, 0.38, 0.52, 0.7, 1],
    segment: 45,
    lowRows: 3,
    lowCols: 2,
    // Drop of the skirt below the ribbon's edge, before the shader's sink.
    skirt: 0.3,
  },

  /* The far mesh: square rings around the near tiles out to the DEM's edge,
     [cell, half-size of the ring's outer square about the course's middle],
     each cut into square chunks `chunk` cells on a side, which the renderer
     culls one by one. Low (phones and software GL) gets a quarter of the
     vertices. */
  far: {
    rings: { high: [[20, 2000], [40, 6000], [80, Infinity]], low: [[40, 2000], [80, 6000], [160, Infinity]] },
    chunk: 16,
    skirt: 30,
  },

  /* Lines of the far cover, the same semantics as far-cover.webp:
     R snow/ice, G bare ground (0 soil, 0.5 scree, 1 rock), B forest
     density, A baked sun visibility × occlusion. */
  cover: { glacier: 3300, snowSlope: 1.2 },

  /* The far-shadow mask: `size`² texels over the near field (square texels),
     the terrain horizon marched on a `grid` m lattice of ground.macro out
     to `reach`, with the edge of the shadow softened over `soft` (radians of
     sun elevation; the sun's disc is 0.0093). */
  farShadow: { size: 2048, grid: 4, reach: 1500, soft: 0.03 },
  /* Caster blobs for the mask's G channel: [height, crown radius, opacity]
     at scale 1, an ellipse down-sun from the base. */
  casters: {
    trees: [[22, 2.6, 0.75], [24, 3.2, 0.6]],
    chalet: [7.3, 5, 0.95],
    hayBarn: [4.3, 2.6, 0.95],
    startHut: [4.4, 2.5, 0.9],
    rockOpacity: 0.9,
  },

  // The grid the nearField heights sit on, and the coarser one its cover is computed on.
  nearCell: 2,
  coverCell: 8,

  /* Mean linear albedo of the six ground layers (assets/textures/ground/ground.json),
     which tint the grass: meadow, hardpack, loose, duff, granite, scree. */
  albedo: [
    [0.1107, 0.131, 0.0345], [0.2269, 0.1544, 0.0886], [0.2988, 0.2235, 0.1512],
    [0.2444, 0.1592, 0.0988], [0.3409, 0.308, 0.272], [0.2614, 0.2357, 0.196],
  ],

  /* Placement. Spacings are jittered grids, densities multiply ground.biomeAt. */
  scatter: {
    // Near trees: one per `spacing`² where trees = 1, within `band` of the line.
    trees: { spacing: 5, band: 120, clear: 1.2, runoff: 3, scale: [0.65, 1.1] },
    // Impostor-only forest for the rest of the near field.
    farTrees: { spacing: 6, scale: [0.6, 1.1] },
    /* Boulders within `band`, chance per `spacing`² cell = base + rock·rock
       + scree·scree; crags only on rock beyond `cragFrom`. */
    rocks: { spacing: 14, band: 260, base: 0.015, rock: 0.5, scree: 0.25, clear: 1.5, scale: [0.6, 1.3], cragFrom: 80, crag: 0.08 },
    // Meadow flowers, within `band`, in patches.
    flowers: { spacing: 1.6, band: 60, patch: 9 },
    /* Tape poles `spacing` apart (jittered within it), `offset` outside the
       tread edge, where the course is open, plus the first and last stretch. */
    tape: { spacing: [6, 8], offset: 0.6, start: 40, finish: 60 },
    /* Pasture fence: runs of `run` metres with `gap` between them,
       `offset` outside the tread edge, posts one bay apart. */
    fence: { bay: 2.5, offset: 4, run: [30, 70], gap: [15, 40] },
  },

  /* The boulders and crags scatter places (rocks.md): height and the round
     collider's aspect (radius = height / aspect) at scale 1, kinds 0..7 in
     file order: boulder_slate, _iron, _granite_a, _b, _c, crag_face,
     crag_buttress, crag_block. */
  rocks: [
    [1.28, 0.9], [0.68, 0.45], [1.12, 0.7], [1.87, 1.34], [1.93, 1.2],
    [15, 1.44], [15.9, 2.06], [11.9, 1.1],
  ],
};
