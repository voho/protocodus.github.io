/* The ground as drawn: the near quadtree, the trail ribbon and the far
   rings, all built off the page by terrain-build.js, and the one material
   that dresses them in photographs.

   Draw calls. The near field is ~270 tiles, the ribbon ~50 segments and
   the far rings ~270 chunks, and from the top of the course most of them
   are in view. So each set is one BatchedMesh: one multi-draw, culled and
   sorted per piece by three.
   Every tile also carries coarser copies of itself (every 2nd, 4th, 8th
   vertex, with their own skirts), and update() picks one by distance, which
   is what holds the triangle count; shading normals come from the ground
   at every vertex, so a switch changes the silhouette by centimetres and
   the lighting not at all.

   The material. Six photo layers (assets/textures/ground, in ground.json
   order: meadow, hardpack, loose, duff, granite, scree) in two arrays.
   Per fragment the weights of all six are worked out from the vertex
   material (aMat), the trail coordinates (aTrail), the slope and a macro
   noise; only the two strongest are fetched, each minus the third so a
   change of pair is seamless, and blended by their height maps. Near scale
   within 120 m, a coarser rotated scale beyond 60 m.

   Texture coordinates. Positions are tile-local and every mesh origin is a
   whole metre, passed flat; a layer's uv is local / period plus
   fract(origin / period). The fract is a constant per tile, so the large
   number never reaches a derivative (DESIGN §0: Alpen's lesson). */
import { loadTextureArray } from './texture-array.js';

const asset = (path) => new URL(`../assets/${path}`, import.meta.url).href;

/* Cell size wanted at a distance: 1 m out to `lod`, then doubling every
   doubling of distance. That keeps a cell under ~8 px at 2 MP; the ground
   off the trail is a 20 m spline plus gentle noise, which 8 m cells at a
   kilometre still follow to a few centimetres. */
const LOD = 160;
const STRIDES = [1, 2, 4, 8];
// A tile switches only once it is this factor past a threshold, so a
// camera parked on one does not flicker between two.
const HYSTERESIS = 1.08;
// Share of the full sink (aSink 1 = 255) left on a sunk vertex at the ribbon's edge.
const SINK_EDGE = 10;
/* Ribbon: full rows (0.33 m) where a wheel's worth of shape shows, every
   3rd row and 2nd tread column beyond, and 3 m rows of only the lines that
   carry the trail's profile from `ribbonFar` on. */
const RIBBON_LOW = 50;
const RIBBON_FAR = 250;
const RIBBON_FAR_ROWS = 9;
/* The coarse scale: this many times the photograph's own repeat, turned
   so the two grids never line up, and the distances over which the near
   scale hands over to it. */
const NEAR_FADE = [20, 60];
const FAR_SCALE = 7.7;
const FAR_TURN = 0.62;

/* GLSL shared by both materials. The noise is an integer hash: sin() of a
   trail position in the thousands loses its bits on mobile GPUs. */
const common = /* glsl */`
  uniform sampler2DArray uGroundA;
  uniform sampler2DArray uGroundN;
  uniform float uLayerScale[6];
  uniform vec3 uLayerMean[6];
  uniform float uPhotos;
  uniform sampler2D uFarCover;
  uniform vec4 uCoverRect;
  uniform float uCoverReady;
  varying vec4 vMat;
  varying vec4 vTex;
  flat varying vec2 vOrigin;

  float tHash(ivec2 p) {
    uint h = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u;
    h = (h ^ (h >> 16)) * 2246822519u;
    return float(h >> 8) / 16777216.0;
  }
  float tNoise(vec2 p) {
    vec2 i = floor(p), f = p - i;
    vec2 u = f * f * (3.0 - 2.0 * f);
    ivec2 c = ivec2(i);
    return mix(mix(tHash(c), tHash(c + ivec2(1, 0)), u.x), mix(tHash(c + ivec2(0, 1)), tHash(c + ivec2(1, 1)), u.x), u.y);
  }

  /* One layer at one scale: albedo + height, and the normal + occlusion
     only when asked. g = (dx, dy) of the scaled coordinate. */
  /* The slab and the scree were shot in hard light and come out pale as
     snow on a sunny slope; weathered granite with its lichen is darker. */
  const float tGain[6] = float[6](1.0, 1.0, 1.0, 1.0, 0.72, 0.75);
  vec3 tMean(int layer) {
    return uLayerMean[layer] * tGain[layer];
  }
  vec4 tAlbedo(int layer, vec2 uv, vec4 g) {
    vec4 a = textureGrad(uGroundA, vec3(uv, float(layer)), g.xy, g.zw);
    return mix(vec4(uLayerMean[layer], 0.5), a, uPhotos) * vec4(vec3(tGain[layer]), 1.0);
  }
  vec4 tNormal(int layer, vec2 uv, vec4 g) {
    vec4 n = textureGrad(uGroundN, vec3(uv, float(layer)), g.xy, g.zw);
    return mix(vec4(0.5, 0.5, 0.5, 1.0), n, uPhotos);
  }

  /* Picks the two strongest of six weights. Each keeps what it has over the
     third strongest, so where the third overtakes the second the second
     has already faded to nothing. */
  void tPick(float w[6], out int i0, out int i1, out float w0, out float w1) {
    i0 = 0;
    for (int i = 1; i < 6; i++) if (w[i] > w[i0]) i0 = i;
    i1 = i0 == 0 ? 1 : 0;
    for (int i = 0; i < 6; i++) if (i != i0 && w[i] > w[i1]) i1 = i;
    float third = 0.0;
    for (int i = 0; i < 6; i++) if (i != i0 && i != i1) third = max(third, w[i]);
    w0 = w[i0] - third;
    w1 = w[i1] - third;
    float sum = max(w0 + w1, 1e-5);
    w0 /= sum;
    w1 /= sum;
  }

  /* Height blend: the weights decide, the height maps settle the boundary,
     so pebbles poke through dust and grass fills the dips. The heights
     count half as much as the weights, which keeps a zero weight at zero. */
  float tHeightBlend(float w0, float h0, float w1, float h1) {
    float p0 = w0 + 0.5 * h0, p1 = w1 + 0.5 * h1;
    float m = max(p0, p1) - 0.2;
    float b0 = max(p0 - m, 0.0), b1 = max(p1 - m, 0.0);
    return b0 / max(b0 + b1, 1e-5);
  }

  // A tangent-space normal (x along +u, y along +v) onto the ground at n.
  vec3 tToWorld(vec4 map, vec3 n, vec3 u, vec3 v) {
    vec2 xy = map.xy * 2.0 - 1.0;
    vec3 t = normalize(u - n * dot(u, n)), b = normalize(v - n * dot(v, n));
    return t * xy.x + b * xy.y + n * sqrt(max(1.0 - dot(xy, xy), 0.0));
  }
`;

/* Fetches the chosen pair at the near and the far scale, as the distance
   asks, into tA (albedo, and the blended height in .a), tNw (the world
   normal) and tAo (occlusion), which the prelude declares. Needs i0, i1,
   w0, w1 in scope. */
const fetchPair = /* glsl */`
  /* Albedo crosses from the near scale to the far over NEAR_FADE: a 2 m
     photograph seen from 40 m is a lattice of ten-pixel cells, whatever is
     done to it. The near normals are gone before the far ones start, so no
     fragment fetches more than eight times. */
  float tNear = 1.0 - smoothstep(${NEAR_FADE[0].toFixed(1)}, ${NEAR_FADE[1].toFixed(1)}, tDist);
  float tNearN = 1.0 - smoothstep(${(NEAR_FADE[0] * 0.7).toFixed(1)}, ${NEAR_FADE[0].toFixed(1)}, tDist);
  float tFarN = smoothstep(${NEAR_FADE[0].toFixed(1)}, ${NEAR_FADE[1].toFixed(1)}, tDist);
  float s0 = uLayerScale[i0], s1 = uLayerScale[i1];
  // A slow warp, so the coarse scale never lines up into a lattice across a slope.
  vec2 tWarp = tMacro.gb - 0.5;
  vec2 uvN0 = tP * s0 + fract(vOrigin * s0), uvN1 = tP * s1 + fract(vOrigin * s1);
  vec2 uvF0 = tTurn * (tP * (s0 / ${FAR_SCALE.toFixed(2)})) + fract(tTurn * (vOrigin * (s0 / ${FAR_SCALE.toFixed(2)}))) + tWarp;
  vec2 uvF1 = tTurn * (tP * (s1 / ${FAR_SCALE.toFixed(2)})) + fract(tTurn * (vOrigin * (s1 / ${FAR_SCALE.toFixed(2)}))) + tWarp;
  vec4 gN0 = tG * s0, gN1 = tG * s1, gF0 = tGTurn * (s0 / ${FAR_SCALE.toFixed(2)}), gF1 = tGTurn * (s1 / ${FAR_SCALE.toFixed(2)});
  vec4 a0 = vec4(0.0), a1 = vec4(0.0);
  if (tNear > 0.0) {
    a0 += tNear * mix(tAlbedo(i0, uvN0 + tOffA, gN0), tAlbedo(i0, uvN0 + tOffB, gN0), tVar);
    if (w1 > 0.0) a1 += tNear * mix(tAlbedo(i1, uvN1 + tOffA, gN1), tAlbedo(i1, uvN1 + tOffB, gN1), tVar);
  }
  if (tNear < 1.0) {
    a0 += (1.0 - tNear) * tAlbedo(i0, uvF0, gF0);
    if (w1 > 0.0) a1 += (1.0 - tNear) * tAlbedo(i1, uvF1, gF1);
  }
  float f0 = w1 > 0.0 ? tHeightBlend(w0, a0.a, w1, a1.a) : 1.0;
  tA = vec4(mix(a1.rgb, a0.rgb, f0), mix(a1.a, a0.a, f0));
  /* Seen from afar, any photograph that repeats becomes a pattern of its
     own; its contrast goes with distance, the macro variation stays. */
  float tFlat = smoothstep(40.0, 400.0, tDist) * 0.7;
  tA.rgb = mix(tA.rgb, mix(tMean(i1), tMean(i0), f0), tFlat);
  vec3 uN = vec3(1.0, 0.0, 0.0), vN = vec3(0.0, 0.0, -1.0);
  vec3 uF = vec3(tTurn[0][0], 0.0, tTurn[0][1]), vF = vec3(tTurn[0][1], 0.0, -tTurn[0][0]);
  vec3 nSum = vec3(0.0);
  float aoSum = 0.0;
  for (int k = 0; k < 2; k++) {
    float wk = k == 0 ? f0 : 1.0 - f0;
    if (wk < 0.02) continue;
    int layer = k == 0 ? i0 : i1;
    if (tNearN > 0.0) {
      vec2 uv = k == 0 ? uvN0 : uvN1;
      vec4 g = k == 0 ? gN0 : gN1;
      vec4 n = mix(tNormal(layer, uv + tOffA, g), tNormal(layer, uv + tOffB, g), tVar);
      nSum += wk * tNearN * tToWorld(n, tN, uN, vN);
      aoSum += wk * tNearN * n.a;
    }
    if (tFarN > 0.0) {
      vec4 n = tNormal(layer, k == 0 ? uvF0 : uvF1, k == 0 ? gF0 : gF1);
      nSum += wk * tFarN * tToWorld(n, tN, uF, vF);
      aoSum += wk * tFarN * n.a;
    }
    // Between the two, the smooth ground.
    nSum += wk * (1.0 - tNearN - tFarN) * tN;
    aoSum += wk * (1.0 - tNearN - tFarN);
  }
  float kept = f0 < 0.02 ? 1.0 - f0 : f0 > 0.98 ? f0 : 1.0;
  tNw = normalize(mix(nSum, tN * kept, tFlat) + tN * 1e-4);
  tAo = aoSum / kept;
`;

/* Everything a fragment needs before the first branch: the scaled
   coordinate and its derivatives, the distance, the smooth world normal and
   the macro noise (the atmosphere's cloud plate: G 16 m billows, B a slow
   128 m field at this scale). */
const prelude = /* glsl */`
  vec2 tP = vTex.xy;
  vec4 tG = vec4(dFdx(tP), dFdy(tP));
  /* A skirt is vertical: the photograph projected straight down onto it
     would run in streaks, so it reads the photograph as if from 2 m off. */
  vec3 tFace = cross(dFdx(vWorldPos), dFdy(vWorldPos));
  tG += (1.0 - smoothstep(0.1, 0.3, abs(tFace.y) / max(length(tFace), 1e-9))) * vec4(2.0, 0.0, 0.0, 2.0);
  mat2 tTurn = mat2(${Math.cos(FAR_TURN).toFixed(6)}, ${Math.sin(FAR_TURN).toFixed(6)}, ${(-Math.sin(FAR_TURN)).toFixed(6)}, ${Math.cos(FAR_TURN).toFixed(6)});
  vec4 tGTurn = vec4(tTurn * tG.xy, tTurn * tG.zw);
  float tDist = distance(vWorldPos, cameraPosition);
  vec3 tN = inverseTransformDirection(normalize(vNormal), viewMatrix);
  vec4 tMacro = texture(uCloud, tP * (1.0 / 256.0) + fract(vOrigin * (1.0 / 256.0)));
  /* Repetition, broken after Quilez: the near photograph is read at two
     offsets that change from patch to patch of the slow field, and the
     two cross-fade at the patch edges. */
  float tVarK = tMacro.b * 10.0;
  vec2 tOffA = sin(vec2(3.0, 7.0) * floor(tVarK)), tOffB = sin(vec2(3.0, 7.0) * (floor(tVarK) + 1.0));
  float tVar = smoothstep(0.25, 0.75, fract(tVarK));
  vec4 tA = vec4(0.0);
  vec3 tNw = tN;
  float tAo = 1.0;
`;

// Lighting hooks shared by both: the photo normal, and its occlusion on the skylight.
function patchLighting(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(tNw, 0.0)).xyz);')
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      reflectedLight.indirectDiffuse *= tAo;
      reflectedLight.directDiffuse *= mix(1.0, tAo, 0.35);`);
}

const vertexCommon = /* glsl */`
  varying vec4 vMat;
  varying vec4 vTex;
  flat varying vec2 vOrigin;
`;

// The mesh origin as (x, -z): v runs north, so a photograph seen from above is not mirrored.
const vertexOrigin = /* glsl */`
  #ifdef USE_BATCHING
    // The batches sit at the world origin; each tile's own origin is its matrix.
    vOrigin = vec2(batchingMatrix[3].x, -batchingMatrix[3].z);
  #else
    vOrigin = vec2(modelMatrix[3].x, -modelMatrix[3].z);
  #endif
  vTex.xy = vec2(position.x, -position.z);
`;

function patchNear(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      ${vertexCommon}
      attribute vec4 aMat;
      attribute vec2 aTrail;
      attribute float aSink;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      ${vertexOrigin}
      vMat = aMat;
      vTex.zw = aTrail;
      /* Under the ribbon the tile steps aside, by more than its coarsest
         cell's chord can rise (half a cell; the cell doubles every 160 m)
         and more than the depth buffer resolves (0.002 per metre). */
      vec4 tWorld = vec4(transformed, 1.0);
      #ifdef USE_BATCHING
        tWorld = batchingMatrix * tWorld;
      #endif
      transformed.y -= aSink * max(0.5, distance((modelMatrix * tWorld).xyz, cameraPosition) * ${(1 / LOD).toFixed(6)});`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${common}`)
    .replace('#include <map_fragment>', `
      ${prelude}
      float wear = vMat.x, stone = vMat.y, duff = vMat.z, wet = vMat.w;
      float tx = vTex.z, ts = vTex.w;
      float ax = abs(tx);
      /* Trail-space noise, metres along by roughly metres across. Faded
         out by 80 m, where the tread is a few pixels and noise would only
         sparkle. */
      float near80 = 1.0 - smoothstep(40.0, 80.0, tDist);
      float n1 = mix(0.5, tNoise(vec2(ts * 1.1, tx * 2.6)), near80);
      float n2 = mix(0.5, tNoise(vec2(ts * 0.23 + 17.0, tx * 0.9)), near80);

      /* The tread is where the ground is worn, which reaches a little past
         the built edge; grass creeps over that edge in tufts, except on
         rock. Only near the edge: inside a hairpin the whole bend is worn. */
      float hard = smoothstep(0.7, 1.0, stone);
      float rim = smoothstep(0.7, 1.0, ax) * (1.0 - smoothstep(1.0, 1.4, ax));
      float tread = smoothstep(0.72, 0.95, wear - rim * 0.4 * n1 + (n2 - 0.5) * 0.25);
      tread = mix(tread, wear, hard);
      /* A grass tread is turf ridden short, which terrain-build marks as
         half worn: only the line the wheels take is worn through. */
      float turfTread = smoothstep(0.3, 0.42, wear) * (1.0 - smoothstep(0.58, 0.7, wear)) * (1.0 - smoothstep(0.9, 1.15, ax));
      float wheel = 1.0 - smoothstep(0.1, 0.3, abs(tx - (n2 - 0.5) * 0.6) + (n1 - 0.5) * 0.15);
      tread = max(tread, turfTread * wheel);
      float off = 1.0 - tread;
      /* Steep ground is rock: granite where steepest, scree below, the 16 m
         billows breaking the split up. Beside the trail it is the cut bank,
         bare soil and stones. */
      float steep = smoothstep(0.85, 0.72, tN.y);
      float bank = 1.0 - smoothstep(1.5, 3.5, ax);
      /* Rocky ground is outcrops in turf, not a gravel sheet: the biome's
         share sets how much, the billows where. Outcrops are slab, with
         scree lying below and between. */
      float rocky = stone * (1.0 - wear * (1.0 - hard));
      float outcrop = smoothstep(0.45, 0.75, rocky * 0.85 + (tMacro.g - 0.5));
      float bare = max(outcrop, steep * (1.0 - bank));
      float slab = clamp(0.35 + steep * 1.5 + (tMacro.g - 0.5) * 1.2, 0.0, 1.0);
      /* The ribbon's verge carries tread and cover mixed by how much trail
         there is (terrain-build), so the cover beside the trail is that
         share divided back out; a tile's vertex in view has no wear and
         keeps its own. A forest floor is needles in patches of grass and
         moss. */
      float forest = clamp(duff / max(1.0 - wear, 0.1), 0.0, 1.0);
      /* On the tread itself that share is gone; the far cover's forest
         stands in for it there (the two agree on the treeline, if not on
         every clearing). */
      float coverForest = smoothstep(0.1, 0.45, texture(uFarCover, (vWorldPos.xz - uCoverRect.xy) * uCoverRect.zw).b);
      forest = mix(forest, mix(0.5, coverForest, uCoverReady), smoothstep(0.6, 0.95, wear));
      float litter = forest * (0.5 + 0.5 * smoothstep(0.35, 0.65, tMacro.g + (n2 - 0.5) * 0.3));
      // On the tread: rock gardens are slab, stony treads loose, the rest packed; pebbles gather along the edges.
      float edge = smoothstep(0.6, 0.95, ax) * (1.0 - smoothstep(1.05, 1.4, ax));
      float loose = clamp(1.0 - abs(2.0 * stone - 1.0) + edge * 0.45 + (n2 - 0.5) * 0.35, 0.0, 1.0) * (1.0 - hard);
      float cut = off * steep * bank;
      float ground = (off - cut) * (1.0 - bare);
      // Stones break through the turf here and there.
      float rubble = ground * smoothstep(0.72, 0.9, tMacro.g) * 0.6;
      float w[6];
      w[0] = (ground - rubble) * (1.0 - litter);
      // A rocky tread is slab with packed dirt in its joints.
      w[1] = tread * (1.0 - loose) * (1.0 - hard) * (1.0 - 0.5 * duff) + cut * 0.7 + tread * hard * 0.35;
      w[2] = tread * loose + cut * 0.3;
      w[3] = (ground - rubble) * litter + tread * (1.0 - loose) * (1.0 - hard) * 0.5 * duff;
      w[4] = (off - cut) * bare * slab + tread * hard * 0.5;
      w[5] = (off - cut) * bare * (1.0 - slab) + tread * hard * 0.15 + rubble;
      int i0, i1;
      float w0, w1;
      tPick(w, i0, i1, w0, w1);
      ${fetchPair}
      vec3 albedo = tA.rgb;

      /* Patches: brighter and darker over 16 m, lush and dry meadow in
         blotches of 50 m and 128 m; stronger where the photograph's own
         contrast has been taken out with distance. */
      float macroAmp = 1.0 + 0.8 * smoothstep(40.0, 400.0, tDist);
      albedo *= 1.0 + (tMacro.g - 0.5) * 0.3 * macroAmp;
      float meadow = w[0] / max(w[0] + w[1] + w[2] + w[3] + w[4] + w[5], 1e-4);
      float dryness = smoothstep(0.3, 0.7, 0.6 * tMacro.b + 0.4 * tMacro.r);
      vec3 hue = mix(vec3(0.78, 0.97, 0.82), vec3(1.32, 1.12, 0.6), dryness);
      albedo = mix(albedo, albedo * hue, meadow * min(1.0, 0.75 * macroAmp));
      // Trampled turf on a grass tread: flattened, paler.
      albedo *= mix(vec3(1.0), vec3(1.15, 1.06, 0.82), turfTread * (1.0 - wheel) * 0.7);
      albedo *= mix(1.0, 0.78, wet * off);

      /* The tread. One line is ridden more than the rest: packed darker
         and smoother, wandering across. It holds water where the ground is
         wet and the photograph is low. Steep tread is a berm face, and its
         top is dust. */
      float line = (1.0 - smoothstep(0.12, 0.42, abs(tx - (n2 - 0.5) * 0.6))) * tread * (1.0 - hard);
      albedo *= 1.0 - 0.16 * line;
      float damp = line * smoothstep(0.55, 0.85, n1 * 0.5 + wet * 0.7 + (1.0 - tA.a) * 0.45);
      albedo *= 1.0 - 0.38 * damp;
      float berm = tread * (1.0 - smoothstep(0.9, 1.1, ax)) * smoothstep(0.94, 0.82, tN.y) * (1.0 - hard);
      float grey = dot(albedo, vec3(0.3, 0.6, 0.1));
      albedo = mix(albedo, vec3(grey) * vec3(1.25, 1.15, 1.0) + 0.01, berm * 0.45);
      tNw = normalize(mix(tNw, tN, 0.6 * line + 0.4 * damp));

      diffuseColor.rgb = albedo;`);
  patchLighting(shader);
}

/* The far rings: what far-cover.webp says the ground wears (snow, rock,
   scree, forest, soil), in the same photographs at the coarse scale out to
   3 km and their mean colours beyond, lit by the baked sun and occlusion
   in place of the shadow maps it lies outside of. */
function patchFar(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      ${vertexCommon}
      attribute vec4 aCover;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      ${vertexOrigin}
      vMat = aCover;
      vTex.zw = vec2(0.0);`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      ${common}`)
    .replace('#include <map_fragment>', `
      ${prelude}
      vec4 cover = mix(vMat, texture(uFarCover, (vWorldPos.xz - uCoverRect.xy) * uCoverRect.zw), uCoverReady);
      /* A snow line is sharp; the cover's 10 m texels are not. Pulled to a
         narrow edge, wobbled by the billows so it does not trace texels. */
      float snow = smoothstep(0.42, 0.58, cover.r + (tMacro.g - 0.5) * 0.3);
      float rock = smoothstep(0.55, 0.9, cover.g), scree = smoothstep(0.15, 0.5, cover.g) * (1.0 - rock);
      float forest = smoothstep(0.1, 0.6, cover.b) * (1.0 - rock);
      float w[6];
      w[0] = (1.0 - rock - scree) * (1.0 - forest);
      w[1] = 0.0;
      w[2] = 0.0;
      w[3] = (1.0 - rock - scree) * forest;
      w[4] = rock;
      w[5] = scree;
      int i0, i1;
      float w0, w1;
      tPick(w, i0, i1, w0, w1);
      vec3 albedo;
      if (tDist < 3000.0) {
        ${fetchPair}
        albedo = mix(tA.rgb, mix(tMean(i1), tMean(i0), w0), smoothstep(1500.0, 3000.0, tDist));
      } else {
        albedo = mix(tMean(i1), tMean(i0), w0);
      }
      // High pasture is olive and brown, not lowland green.
      float alpine = smoothstep(2150.0, 2700.0, vWorldPos.y) * w[0];
      albedo = mix(albedo, albedo * vec3(1.35, 1.0, 1.1), alpine * 0.6);
      // A canopy from above: dark, in clumps.
      vec3 canopy = vec3(0.022, 0.036, 0.018) * (0.7 + 0.6 * tMacro.g);
      albedo = mix(albedo, canopy, forest * 0.9);
      albedo *= 0.86 + 0.28 * tMacro.g;
      albedo = mix(albedo, vec3(0.78, 0.8, 0.84) * (0.92 + 0.12 * tMacro.g), snow);
      tNw = normalize(mix(tNw, tN, max(snow, forest) * 0.7));
      float tSun = cover.a;
      diffuseColor.rgb = albedo;`)
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      // Baked: the shadow of every ridge out to 9 km and the occlusion of the hollows.
      reflectedLight.directDiffuse *= tSun;
      reflectedLight.indirectDiffuse *= 0.7 + 0.3 * tSun;`);
  patchLighting(shader);
}

/* ---------------------------------------------------------------- geometry */

function geometryOf(THREE, part, cover = false) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(part.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(part.normal, 3));
  if (cover) {
    g.setAttribute('aCover', new THREE.BufferAttribute(part.aCover, 4, true));
  } else {
    g.setAttribute('aMat', new THREE.BufferAttribute(part.aMat, 4, true));
    g.setAttribute('aTrail', new THREE.BufferAttribute(part.aTrail, 2));
    g.setAttribute('aSink', new THREE.BufferAttribute(part.aSink, 1, true));
  }
  g.setIndex(new THREE.BufferAttribute(part.index, 1));
  return g;
}

// Only the vertices `index` uses, renumbered: a coarse copy costs its own size, not the tile's.
function compact(part, index) {
  const count = part.position.length / 3;
  const map = new Int32Array(count).fill(-1);
  const order = [];
  const out = new Uint32Array(index.length);
  for (let k = 0; k < index.length; k++) {
    const v = index[k];
    if (map[v] < 0) { map[v] = order.length; order.push(v); }
    out[k] = map[v];
  }
  const n = order.length;
  const result = {
    position: new Float32Array(n * 3), normal: new Float32Array(n * 3),
    aMat: new Uint8Array(n * 4), aTrail: new Float32Array(n * 2), aSink: new Uint8Array(n),
    index: n > 65535 ? out : Uint16Array.from(out),
  };
  order.forEach((v, k) => {
    result.position.set(part.position.subarray(v * 3, v * 3 + 3), k * 3);
    result.normal.set(part.normal.subarray(v * 3, v * 3 + 3), k * 3);
    result.aMat.set(part.aMat.subarray(v * 4, v * 4 + 4), k * 4);
    result.aTrail.set(part.aTrail.subarray(v * 2, v * 2 + 2), k * 2);
    result.aSink[k] = part.aSink[v];
  });
  return result;
}

/* A sunk vertex on a triangle that also has an unsunk one barely sinks:
   that triangle crosses the ribbon's edge, and the part of it outside
   would otherwise dip into a visible trench beside the ribbon. */
function softenSink(part) {
  const { aSink, index } = part;
  const edge = new Uint8Array(aSink.length);
  for (let k = 0; k < index.length; k += 3) {
    const a = aSink[index[k]], b = aSink[index[k + 1]], c = aSink[index[k + 2]];
    if ((a || b || c) && !(a && b && c)) edge[index[k]] = edge[index[k + 1]] = edge[index[k + 2]] = 1;
  }
  for (let v = 0; v < aSink.length; v++) if (edge[v] && aSink[v]) aSink[v] = SINK_EDGE;
  return part;
}

/* A skirt strip between edge vertices e[k] and their lowered copies s[k],
   wound to face away from the mesh (terrain-build.js's own rule). */
function pushSkirt(out, e, s, position, outX, outZ) {
  const ax = position[e[1] * 3] - position[e[0] * 3], ay = position[e[1] * 3 + 1] - position[e[0] * 3 + 1];
  const az = position[e[1] * 3 + 2] - position[e[0] * 3 + 2];
  const bx = position[s[0] * 3] - position[e[0] * 3], by = position[s[0] * 3 + 1] - position[e[0] * 3 + 1];
  const bz = position[s[0] * 3 + 2] - position[e[0] * 3 + 2];
  const nx = ay * bz - az * by, nz = ax * by - ay * bx;
  const forward = nx * outX + nz * outZ > 0;
  for (let k = 0; k + 1 < e.length; k++) {
    if (forward) out.push(e[k], e[k + 1], s[k], e[k + 1], s[k + 1], s[k]);
    else out.push(e[k], s[k], e[k + 1], e[k + 1], s[k], s[k + 1]);
  }
}

/* A tile's grid at every `step`-th vertex, with its skirts, in the layout
   terrain-build writes: SIDE² grid vertices row by row, then each edge's
   SIDE lowered copies, edges in order round the tile. The tread's hole is
   not cut: at these distances the sunk vertices are under the ribbon. */
function tileIndex(N, step, position) {
  const SIDE = N + 1;
  const out = [];
  for (let j = 0; j < N; j += step) {
    for (let i = 0; i < N; i += step) {
      const a = j * SIDE + i, b = a + step, c = a + step * SIDE, d = c + step;
      if (((i + j) / step) % 2 === 1) out.push(a, c, d, a, d, b);
      else out.push(a, c, b, b, c, d);
    }
  }
  const edges = [
    [(k) => k, 0, -1], [(k) => k * SIDE + N, 1, 0], [(k) => N * SIDE + N - k, 0, 1], [(k) => (N - k) * SIDE, -1, 0],
  ];
  edges.forEach(([at, ox, oz], e) => {
    const top = [], low = [];
    for (let k = 0; k < SIDE; k += step) { top.push(at(k)); low.push(SIDE * SIDE + e * SIDE + k); }
    pushSkirt(out, top, low, position, ox, oz);
  });
  return out;
}

/* The ribbon's far copy: every RIBBON_FAR_ROWS-th row, and only the
   columns that carry its profile (both outer edges, both tread edges, the
   middle of the tread and of each verge), with the skirts on those. The
   layout is terrain-build's: R1 rows of W columns right to left, then the
   two side skirts, then the end skirts of the first and last segment. */
function ribbonFarIndex(seg, first, last) {
  const { position, aTrail } = seg;
  let W = 1;
  while (aTrail[W * 2 + 1] === aTrail[1]) W++;
  const ends = (first ? 1 : 0) + (last ? 1 : 0);
  const R1 = (position.length / 3 - ends * W) / (W + 2);
  const mid = (W - 1) / 2;
  let nT = 0;
  while (Math.abs(aTrail[(mid + nT + 1) * 2]) <= 1 + 1e-5) nT++;
  const verge = mid - nT;
  const keepC = [...new Set([0, mid - nT - Math.ceil(verge / 2), mid - nT, mid, mid + nT, mid + nT + Math.ceil(verge / 2), W - 1])]
    .filter((c) => c >= 0 && c < W).sort((a, b) => a - b);
  const keepR = [];
  for (let r = 0; r < R1; r += RIBBON_FAR_ROWS) keepR.push(r);
  if (keepR[keepR.length - 1] !== R1 - 1) keepR.push(R1 - 1);

  const out = [];
  for (let r = 0; r + 1 < keepR.length; r++) {
    for (let c = 0; c + 1 < keepC.length; c++) {
      const a = keepR[r] * W + keepC[c], b = keepR[r] * W + keepC[c + 1];
      const e = keepR[r + 1] * W + keepC[c], f = keepR[r + 1] * W + keepC[c + 1];
      out.push(a, e, b, b, e, f);
    }
  }
  const centre = Math.floor(R1 / 2) * W + mid;
  const skirt = (pairs) => {
    const top = pairs.map((p) => p[0]), low = pairs.map((p) => p[1]);
    const m = top[Math.floor(top.length / 2)];
    pushSkirt(out, top, low, position, position[m * 3] - position[centre * 3], position[m * 3 + 2] - position[centre * 3 + 2]);
  };
  const base = R1 * W;
  skirt(keepR.map((r) => [r * W, base + r]));
  skirt([...keepR].reverse().map((r) => [r * W + W - 1, base + R1 + (R1 - 1 - r)]));
  let next = base + 2 * R1;
  if (first) {
    skirt([...keepC].reverse().map((c) => [c, next + (W - 1 - c)]));
    next += W;
  }
  if (last) skirt(keepC.map((c) => [(R1 - 1) * W + c, next + c]));
  return out;
}

// Closest distance from p to the box.
function boxDistance(box, p) {
  const dx = Math.max(box[0] - p.x, 0, p.x - box[3]);
  const dy = Math.max(box[1] - p.y, 0, p.y - box[4]);
  const dz = Math.max(box[2] - p.z, 0, p.z - box[5]);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function worldBox(part) {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const p = part.position;
  for (let k = 0; k < p.length; k += 3) {
    box[0] = Math.min(box[0], p[k] + part.ox); box[3] = Math.max(box[3], p[k] + part.ox);
    box[1] = Math.min(box[1], p[k + 1]); box[4] = Math.max(box[4], p[k + 1]);
    box[2] = Math.min(box[2], p[k + 2] + part.oz); box[5] = Math.max(box[5], p[k + 2] + part.oz);
  }
  return box;
}

/* ---------------------------------------------------------------- module */

export function createTerrain(THREE, ctx, buildPromise) {
  const { renderer, scene, camera, atmosphere, ground } = ctx;
  const { TERRAIN } = ctx.config;
  const group = new THREE.Group();
  group.name = 'terrain';
  scene.add(group);

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  // A 1×1 grey stack, so the samplers are arrays from the first program on.
  const greyArray = () => {
    const t = new THREE.DataArrayTexture(new Uint8Array(6 * 4).fill(128), 1, 1, 6);
    t.needsUpdate = true;
    return t;
  };
  const coverBlank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  coverBlank.needsUpdate = true;
  const { dem } = ground;
  // far-cover.webp: 2048 texels of 10 m from the DEM's corner (terrain.md).
  const span = 20480;
  const uniforms = {
    uGroundA: { value: greyArray() },
    uGroundN: { value: greyArray() },
    uLayerScale: { value: [2.51, 2, 2, 2, 1.8, 1.8].map((m) => 1 / m) },
    uLayerMean: { value: TERRAIN.albedo.map((c) => new THREE.Vector3(...c)) },
    uPhotos: { value: 0 },
    uFarCover: { value: coverBlank },
    uCoverRect: { value: new THREE.Vector4(dem.originX, dem.originZ, 1 / span, 1 / span) },
    uCoverReady: { value: 0 },
  };
  const nearMaterial = atmosphere.apply(new THREE.MeshLambertMaterial(), { key: 'terrain', patch: patchNear, uniforms });
  const farMaterial = atmosphere.apply(new THREE.MeshLambertMaterial(), {
    key: 'terrain-far', patch: patchFar, uniforms, farShadow: false, sunShadow: false, riderShadow: false,
  });

  /* --- photographs ---------------------------------------------------------- */

  let arrays = [];
  const photos = fetch(asset('textures/ground/ground.json'))
    .then((r) => {
      if (!r.ok) throw new Error(`ground.json: HTTP ${r.status}`);
      return r.json();
    })
    .then(({ layers }) => {
      uniforms.uLayerScale.value = layers.map((l) => 1 / l.metres);
      uniforms.uLayerMean.value = layers.map((l) => new THREE.Vector3(...l.albedo));
      const urls = (suffix) => layers.map((l) => asset(`textures/ground/${l.name}-${suffix}.webp`));
      arrays = [
        loadTextureArray(THREE, renderer, urls('a'), { colorSpace: THREE.SRGBColorSpace, anisotropy: Math.min(8, maxAniso) }),
        loadTextureArray(THREE, renderer, urls('n'), { anisotropy: Math.min(4, maxAniso) }),
      ];
      uniforms.uGroundA.value = arrays[0].texture;
      uniforms.uGroundN.value = arrays[1].texture;
      return Promise.all(arrays.map((a) => a.ready));
    })
    .then(() => { uniforms.uPhotos.value = 1; })
    .catch((err) => console.warn('[steil] ground photographs failed, mean colours stay:', err));

  // Read as data: no flip (row 0 is north, at v = 0), no premultiplication, no colour conversion.
  const cover = fetch(asset('terrain/far-cover.webp'))
    .then((r) => {
      if (!r.ok) throw new Error(`far-cover.webp: HTTP ${r.status}`);
      return r.blob();
    })
    .then((blob) => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
    .then((bitmap) => {
      const t = new THREE.Texture(bitmap);
      t.flipY = false;
      t.premultiplyAlpha = false;
      t.colorSpace = THREE.NoColorSpace;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.anisotropy = Math.min(4, maxAniso);
      t.needsUpdate = true;
      uniforms.uFarCover.value = t;
      uniforms.uCoverReady.value = 1;
    })
    .catch((err) => console.warn('[steil] far cover failed, the far mesh keeps its vertex cover:', err));

  /* --- meshes from the build -------------------------------------------- */

  const lods = [];       // { mesh, instance, box, ids, cell, current, far }
  const api = { ready: null, update, tileData: null, restore, group };

  function batch(name, parts, material, cover = false) {
    let vertices = 0, indices = 0;
    for (const part of parts) {
      for (const v of part.variants) { vertices += v.position.length / 3; indices += v.index.length; }
    }
    const mesh = new THREE.BatchedMesh(parts.length, vertices, indices, material);
    mesh.name = name;
    const matrix = new THREE.Matrix4();
    for (const part of parts) {
      const ids = part.variants.map((v) => mesh.addGeometry(geometryOf(THREE, v, cover)));
      const instance = mesh.addInstance(ids[0]);
      mesh.setMatrixAt(instance, matrix.makeTranslation(part.ox, 0, part.oz));
      if (ids.length > 1) lods.push({ mesh, instance, ids, box: worldBox(part), current: 0, pick: part.pick });
    }
    group.add(mesh);
    return mesh;
  }

  function build(result) {
    const N = TERRAIN.cells;
    const cellOf = TERRAIN.levels.map((l) => l.cell);
    const tiles = result.tiles.map((tile) => {
      const variants = [tile];
      for (const step of STRIDES.slice(1)) {
        variants.push(compact(tile, step === 2 && tile.index2 ? tile.index2 : tileIndex(N, step, tile.position)));
      }
      variants.forEach(softenSink);
      const cell = cellOf[tile.level];
      // Index into STRIDES for the cell wanted at distance D.
      const pick = (D) => {
        const want = D < LOD ? 1 : 2 ** Math.floor(Math.log2(D / LOD) + 1);
        return Math.min(STRIDES.length - 1, Math.max(0, Math.round(Math.log2(want / cell))));
      };
      return { ox: tile.ox, oz: tile.oz, position: tile.position, variants, pick };
    });
    batch('terrain-near', tiles, nearMaterial);

    const ribbonPick = (D) => (D < RIBBON_LOW ? 0 : D < RIBBON_FAR ? 1 : 2);
    const segments = result.ribbon.map((seg, g) => ({
      ox: seg.ox, oz: seg.oz, position: seg.position, pick: ribbonPick,
      variants: [seg, compact(seg, seg.indexLow), compact(seg, ribbonFarIndex(seg, g === 0, g === result.ribbon.length - 1))],
    }));
    const ribbon = batch('terrain-ribbon', segments, nearMaterial);
    // Its back faces go into the sun's map, so lips and berms shade the tread.
    ribbon.castShadow = true;

    const far = batch('terrain-far', result.far.map((chunk) => ({ ...chunk, variants: [chunk] })), farMaterial, true);
    // After everything nearer, which hides most of it.
    far.renderOrder = 1;

    atmosphere.setFarShadow(result.farShadow, result.farRect);

    // Grass reads these in its vertex shader with texelFetch: no filtering.
    const td = result.tileData;
    const layerTexture = (data, type) => {
      const t = new THREE.DataArrayTexture(data, td.size, td.size, td.layers);
      t.type = type;
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.needsUpdate = true;
      return t;
    };
    api.tileData = {
      height: layerTexture(td.height, THREE.FloatType),
      tint: layerTexture(td.tint, THREE.UnsignedByteType),
      size: td.size, layers: td.layers, index: td.index,
    };
  }

  const meshes = buildPromise.then(build).catch((err) => console.warn('[steil] terrain build failed:', err));
  // A stalled request fires nothing, so the photographs are waited for only so long.
  const patience = new Promise((settle) => setTimeout(settle, ctx.config.RENDER.assetPatienceMs));
  api.ready = Promise.all([meshes, Promise.race([Promise.all([photos, cover]), patience])]);

  /* --- per frame -------------------------------------------------------- */

  function update() {
    const eye = camera.position;
    for (const lod of lods) {
      const D = boxDistance(lod.box, eye);
      const coarse = lod.pick(D / HYSTERESIS), fine = lod.pick(D * HYSTERESIS);
      const next = lod.current < coarse ? coarse : lod.current > fine ? fine : lod.current;
      if (next !== lod.current) {
        lod.current = next;
        lod.mesh.setGeometryIdAt(lod.instance, lod.ids[next]);
      }
    }
  }

  // The arrays live only on the GPU; everything else re-uploads from its own copy.
  function restore() {
    for (const a of arrays) a.restore();
  }

  return api;
}
