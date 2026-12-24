/* THE MOUNTAINS ROUND THE RUN, AS MODELLED.

   The horizon used to be photographs: a clear and a storm panorama and three
   hour plates, relit by the dome shader and swapped as the day turned. A
   photograph is a picture of one light, though, and it was being asked to
   stand in for every hour of a fifteen-minute day — the sun crossed the sky
   and the photographed shadows did not move, the alpenglow was painted on
   whether or not the sun was low, and every plate went soft the moment the
   window was wider than the image.

   So the range is a model now, built in Blender by `tools/blender/backdrop.py`
   at its real size — the eye at 2100 m, the main valley eight kilometres
   ahead, a horn of 4350 m at fifteen, ranges out to forty-eight — and then
   made small: every vertex slid along its own line of sight from the eye
   until it stands between R0 and R1 metres away, inside the far plane and
   just behind the game's own ground. The eye cannot tell, because a point
   moved along the ray through it does not move in the picture. The file's
   vertices are those drawn positions; everything else about them is the real
   landscape's.

   The mesh is the shape the eye sees; the detail is in two maps on the frame
   the range was built on — u the bearing, v the log of the distance — where
   a texel is one patch of real ground: its normal and cavity, and its snow,
   forest and ice. It is lit by the sky's own rig — the key from wherever the
   sun or moon is, the hemisphere fill — through those real normals, so a
   face turns from the light as the sun goes round and the snow goes amber
   only when the sun is low. It shades itself too: each vertex carries the
   height of its horizon on eight bearings, and the sun is behind the land
   whenever it is lower than the horizon on its own bearing (interpolated
   between the two either side). Haze is the real distance's, so the far
   ranges are pale and the near ridges are not; the valleys under the eye
   fill with the same air the game's ground goes into at a kilometre, and the
   range stands up out of it.

   The same program draws it into the sky probe the fog reads (`#define
   SKY_PROBE`, an equirectangular projection in the vertex shader), so a ridge
   of the game's own terrain fading out at a kilometre fades into the
   mountains behind it rather than into empty sky. */

import { parseGlb } from './glb.js';
import { getWorldSeed } from './noise.js';

export const BACKDROP_GLB = new URL('../assets/models/backdrop/alps.glb', import.meta.url).href;
export const BACKDROP_SHAPE = new URL('../assets/textures/backdrop/alps-shape.webp', import.meta.url).href;
export const BACKDROP_COVER = new URL('../assets/textures/backdrop/alps-cover.webp', import.meta.url).href;
export const BACKDROP_FACES = new URL('../assets/textures/backdrop/alps-faces.webp', import.meta.url).href;

/* The frame the file was built in. `backdrop.py` writes the same numbers to
   every node's extras and the model check holds the two to each other. */
export const BACKDROP = {
  distance: [2400, 48000],
  radius: [1650, 2800],
  horizons: 8,
  horizonMax: 50,
  turnMax: 50,
};

const TAU = Math.PI * 2;
const LND = Math.log(BACKDROP.distance[1] / BACKDROP.distance[0]);
const RSPAN = BACKDROP.radius[1] - BACKDROP.radius[0];
const SKYLINE_BINS = 720;

/* The seeded relief (see BACKDROP_VERT): three fields' tile sizes in metres
   and weights, where the finest fades out, where the relief fades in past
   the model's foot, and its amplitude near and far. One table, because the
   vertex shader that draws it and the skyline that hides the sun behind it
   must be the same mountain. */
const VARY = {
  tile: [26000, 9000, 4300],
  weight: [1, 0.6, 0.45],
  knollFade: [5000, 12000],
  fadeIn: 2900,
  amp: [420, 1000],
  ampSpan: [3000, 28000],
};
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* What the GPU's `textureLod(uNoise, uv, 0.0)` returns for one channel:
   bilinear, repeating, the canvas's top row at v = 1. */
export function fieldSampler(texture) {
  const cv = texture?.image;
  const data = cv?.getContext?.('2d')?.getImageData?.(0, 0, cv.width, cv.height)?.data;
  if (!data) return null;
  const w = cv.width;
  const h = cv.height;
  const texel = (i, j, c) => data[((h - 1 - ((j % h) + h) % h) * w + ((i % w) + w) % w) * 4 + c] / 255;
  return (u, v, c) => {
    const x = u * w - 0.5;
    const y = v * h - 0.5;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const fx = x - i;
    const fy = y - j;
    return (texel(i, j, c) * (1 - fx) + texel(i + 1, j, c) * fx) * (1 - fy)
      + (texel(i, j + 1, c) * (1 - fx) + texel(i + 1, j + 1, c) * fx) * fy;
  };
}

/* Metres the relief raises the real point (x, z), d away: the vertex
   shader's `lift`, term for term. */
export function backdropLift(sample, vary, x, z, d) {
  const [t0, t1, t2] = VARY.tile;
  const lift = (sample(x / t0 + vary.x, z / t0 + vary.y, 0) - 0.5) * VARY.weight[0]
    + (sample(x / t1 + vary.y * 1.7, z / t1 + vary.x * 1.7, 1) - 0.5) * VARY.weight[1]
    + (sample(x / t2 - vary.x * 2.3, z / t2 - vary.y * 2.3, 2) - 0.5) * VARY.weight[2]
      * (1 - smooth(VARY.knollFade[0], VARY.knollFade[1], d));
  const amp = VARY.amp[0] + (VARY.amp[1] - VARY.amp[0]) * smooth(VARY.ampSpan[0], VARY.ampSpan[1], d);
  return lift * smooth(BACKDROP.distance[0], VARY.fadeIn, d) * amp;
}

/* The real distance a drawn radius stands for. */
export function backdropDistance(r) {
  return BACKDROP.distance[0] * Math.exp((r - BACKDROP.radius[0]) / RSPAN * LND);
}

/* One sector's geometry, from the file's primitive. Positions are drawn
   positions; the horizons are normalised bytes — see backdrop.py. */
export function backdropGeometry(THREE, prim) {
  const a = prim.attributes;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.POSITION, 3));
  g.setAttribute('aHorizonA', new THREE.BufferAttribute(a._HORIZON_A, 4, true));
  g.setAttribute('aHorizonB', new THREE.BufferAttribute(a._HORIZON_B, 4, true));
  g.setIndex(new THREE.BufferAttribute(prim.index, 1));
  g.computeBoundingSphere();
  // the piste's wander moves the near ground by up to a hundred metres in
  // the vertex shader (see uLateral), which the culling has to allow for
  g.boundingSphere.radius += 160;
  return g;
}

/* The skyline, as the elevation of the highest vertex on every half degree
   of bearing (dilated by a bin each way, so the line between two vertices
   is never under the table). Bearings are the sun's: from straight down the
   run (-z) towards +x. Used to set the sun behind the peaks. `lift`, when
   given, is the seeded relief in metres at a real point — without it the
   sun set behind the model's crests rather than the ones drawn. */
export function backdropSkyline(nodes, bins = SKYLINE_BINS, lift = null) {
  const raw = new Float32Array(bins).fill(-Math.PI / 2);
  for (const node of Object.values(nodes)) {
    for (const prim of node.prims) {
      const p = prim.attributes.POSITION;
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i];
        let y = p[i + 1];
        const z = p[i + 2];
        if (lift) {
          const r = Math.hypot(x, z);
          const d = backdropDistance(r);
          y += lift(x * d / r, z * d / r, d) * r / d;
        }
        let b = Math.atan2(x, -z);
        if (b < 0) b += TAU;
        const k = Math.min(bins - 1, Math.floor((b / TAU) * bins));
        const e = Math.atan2(y, Math.hypot(x, z));
        if (e > raw[k]) raw[k] = e;
      }
    }
  }
  const out = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    out[k] = Math.max(raw[(k + bins - 1) % bins], raw[k], raw[(k + 1) % bins]);
  }
  return out;
}

export function skylineAt(table, bearing) {
  const n = table.length;
  let u = (bearing / TAU) * n;
  u -= Math.floor(u / n) * n;
  const i = Math.floor(u);
  const t = u - i;
  return table[i % n] * (1 - t) + table[(i + 1) % n] * t;
}

/* Where the probe's panorama puts a direction: u is the azimuth from -x
   towards +z over a whole turn (shading.js#n64Sky), so a sector is drawn
   near the u of its own middle bearing. */
function probeU(bearing) {
  const x = Math.sin(bearing);
  const z = -Math.cos(bearing);
  const u = Math.atan2(z, -x) / TAU;
  return u - Math.floor(u);
}

const HORIZON_RAD = (BACKDROP.horizonMax * Math.PI) / 180;

const BACKDROP_VERT = `
  attribute vec4 aHorizonA;
  attribute vec4 aHorizonB;
  uniform float uLateral;
  uniform vec2 uLateralAxis;
  uniform float uShear;
  uniform sampler2D uNoise;
  uniform vec2 uVary;
  uniform vec4 uSunA;
  uniform vec4 uSunB;
#ifdef SKY_PROBE
  uniform float uRef;
  uniform vec4 uProbeWindow;
#endif
  varying float vAO;
  varying float vSunHorizon;
  varying highp vec3 vReal;
  varying highp vec3 vDir;
  varying highp float vDist;
  void main() {
    float r = length(position.xz);
    float d = ${BACKDROP.distance[0].toFixed(1)} * exp((r - ${BACKDROP.radius[0].toFixed(1)})
      / ${RSPAN.toFixed(1)} * ${LND.toFixed(6)});
    vec3 p = position;
    vec3 real = position * (d / r);
    /* EVERY MOUNTAIN ITS OWN RANGE. The model is one landscape, and two
       things about it showed: every run looked out at the same peaks, and
       the valley rim facing the piste is a ridge a couple of kilometres
       long with a dead level crest, which reads as a dam. The ground is
       raised and lowered here by three slow fields — massifs three kilometres
       across, shoulders of one and knolls of half that — offset by the run's seed, so a crest
       no longer holds one height along its length and the skyline is a
       different one for every seed. Nothing moves inside the first
       kilometre of the model, where it has to meet the game's own ground,
       and the far ranges move most, since a few hundred metres is what it
       takes to change the outline of a peak twenty kilometres off. The
       baked normals and horizons are left as they are: the slopes this
       adds are a tenth, well inside what the maps' own relief hides. The
       skyline table the sun sets behind does follow it (backdropLift). */
    float lift = (textureLod(uNoise, real.xz / ${VARY.tile[0].toFixed(1)} + uVary, 0.0).r - 0.5)
        * ${VARY.weight[0].toFixed(2)}
      + (textureLod(uNoise, real.xz / ${VARY.tile[1].toFixed(1)} + uVary.yx * 1.7, 0.0).g - 0.5)
        * ${VARY.weight[1].toFixed(2)}
      // knolls and saddles, only where the mesh is fine enough to hold them
      + (textureLod(uNoise, real.xz / ${VARY.tile[2].toFixed(1)} - uVary * 2.3, 0.0).b - 0.5)
        * ${VARY.weight[2].toFixed(2)}
        * (1.0 - smoothstep(${VARY.knollFade[0].toFixed(1)}, ${VARY.knollFade[1].toFixed(1)}, d));
    lift *= smoothstep(${BACKDROP.distance[0].toFixed(1)}, ${VARY.fadeIn.toFixed(1)}, d)
      * mix(${VARY.amp[0].toFixed(1)}, ${VARY.amp[1].toFixed(1)},
        smoothstep(${VARY.ampSpan[0].toFixed(1)}, ${VARY.ampSpan[1].toFixed(1)}, d));
    real.y += lift;
    p.y += lift * r / d;
    /* The piste's wander, as real parallax: a step sideways of L metres
       turns a point d away by L/d, which at the radius it is drawn at is
       L·r/d. The near ridges slide across the far ones. */
    // (along the world's x, which the range's own turn has put elsewhere)
    p.xz -= uLateralAxis * (uLateral * r / d);
    /* And the near ground follows the run down. The model's own shoulder
       falls away at a fixed grade, but the run's pitch changes by the
       chapter; where it is steeper the game's ground drops below the
       shoulder's foot and the eye looked down past its end into nothing
       but haze. So the first few kilometres are swung down (or up) about
       the eye until their foot meets the ground's far edge, easing back to
       the model's true elevations by the valley floor. */
    p.y -= r * uShear * (1.0 - smoothstep(${BACKDROP.distance[0].toFixed(1)}, 9000.0, d));
    vReal = real;
    vDist = d;
    vDir = p;
    // The horizon on the sun's bearing, between the two baked either side,
    // and the sky the eight of them leave open.
    vSunHorizon = (dot(aHorizonA, uSunA) + dot(aHorizonB, uSunB)) * ${HORIZON_RAD.toFixed(6)};
    vec4 sa = sin(aHorizonA * ${HORIZON_RAD.toFixed(6)});
    vec4 sb = sin(aHorizonB * ${HORIZON_RAD.toFixed(6)});
    vAO = 1.0 - dot(sa + sb, vec4(0.125));
#ifdef SKY_PROBE
    // The window of the panorama the fog reads (sky.js): u round the ring
    // from the window's middle, kept within half a turn of this sector's own
    // so no triangle spans the join behind the lens; v the elevation; depth
    // the drawn distance, nearest wins.
    // the probe is the world's panorama, so the range's turn is applied here
    vec3 pw = mat3(modelMatrix) * p;
    float u = atan(pw.z, -pw.x) * 0.15915494 - uProbeWindow.x;
    u -= floor(u - uRef + 0.5);
    float len = length(pw);
    float v = asin(pw.y / len) * 0.31830989 + 0.5;
    gl_Position = vec4(u * uProbeWindow.y * 2.0, (v - uProbeWindow.z) * uProbeWindow.w * 2.0 - 1.0,
      clamp((len - 1400.0) / 1600.0, 0.0, 1.0) * 2.0 - 1.0, 1.0);
#else
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
#endif
  }
`;

const BACKDROP_FRAG = `
  precision highp float;
  uniform vec3 uSunDir;
  uniform vec3 uKeyLight, uSkyFill, uGroundFill, uAlpenglow;
  uniform vec3 uSnow, uRockCool, uRockWarm, uIce, uForest;
  uniform vec3 uHaze, uAir, uGlow;
  uniform float uGlowStrength;
  uniform float uCurtain;
  uniform float uClarity;
  uniform float uValley;
  uniform float uSea;
  uniform float uSeaTop;
  uniform vec2 uSeaDrift;
  uniform float uWhiteout;
  uniform float uLights;
  uniform sampler2D uNoise;
  uniform sampler2D uRockDetail;
  uniform sampler2D uShape;
  uniform sampler2D uCover;
  uniform sampler2D uFaces;
  varying float vAO;
  varying float vSunHorizon;
  varying highp vec3 vReal;
  varying highp vec3 vDir;
  varying highp float vDist;
  // rock-granite.jpg averaged, in the linear light it is read in
  const vec3 ROCK_MEAN = vec3(0.131, 0.130, 0.123);
  vec2 detailOffset(vec2 cell) {
    vec3 p = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.xx + p.yz) * p.zy);
  }
  /* Blend three independently offset patches on a triangular grid. The
     eight-cell noise tile otherwise repeats visibly across forested hills.
     Shared corner offsets and barycentric weights keep the joins continuous,
     without bending the crowns into streaks. Explicit gradients preserve
     mip filtering across the random offsets; the variance correction keeps
     the forest's contrast from fading in the middle of each triangle. */
  vec3 landNoise(vec2 uv, vec2 dx, vec2 dy) {
    vec2 grid = mat2(1.0, 0.0, -0.57735027, 1.15470054) * uv;
    vec2 cell = floor(grid), f = fract(grid);
    vec3 weights;
    vec2 a, b, c;
    if (f.x + f.y < 1.0) {
      weights = vec3(1.0 - f.x - f.y, f.y, f.x);
      a = cell; b = cell + vec2(0.0, 1.0); c = cell + vec2(1.0, 0.0);
    } else {
      weights = vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
      a = cell + 1.0; b = cell + vec2(1.0, 0.0); c = cell + vec2(0.0, 1.0);
    }
    vec3 x = textureGrad(uNoise, uv + detailOffset(a), dx, dy).rgb - 0.5;
    vec3 y = textureGrad(uNoise, uv + detailOffset(b), dx, dy).rgb - 0.5;
    vec3 z = textureGrad(uNoise, uv + detailOffset(c), dx, dy).rgb - 0.5;
    return clamp(0.5 + (weights.x * x + weights.y * y + weights.z * z)
      / sqrt(dot(weights, weights)), 0.0, 1.0);
  }
  void main() {
    vec3 dir = normalize(vDir);
    /* The maps, on the frame the range was built in: u the bearing, v the
       log of the distance. Their gradients are taken with the bearing's
       jump behind the eye removed, so the mip choice never sees it. */
    vec2 mapUv = vec2(atan(vReal.x, -vReal.z) * 0.15915494,
      log(vDist / ${BACKDROP.distance[0].toFixed(1)}) / ${LND.toFixed(6)});
    vec2 gx = dFdx(mapUv);
    vec2 gy = dFdy(mapUv);
    gx.x -= floor(gx.x + 0.5);
    gy.x -= floor(gy.x + 0.5);
    vec3 shape = textureGrad(uShape, mapUv, gx, gy).rgb;
    vec3 cover = textureGrad(uCover, mapUv, gx, gy).rgb;
    vec2 nxz = shape.rg * 2.0 - 1.0;
    vec3 n = vec3(nxz.x, sqrt(max(0.0, 1.0 - dot(nxz, nxz))), nxz.y);
    float cavity = shape.b;

    /* Detail finer than the maps, at the real landscape's scale: a slow
       field for the rock's tone, a fast one and a fine one for grain, and
       the granite strata on the rock, projected three ways so the cliffs
       are not smeared — at two scales turned against each other, because
       one photograph repeating every couple of hundred metres is a pattern
       the eye finds at once on a slope a few kilometres off. */
    vec3 slow = texture2D(uNoise, vReal.xz / 2300.0).rgb;
    vec2 fastUv = vReal.xz / 160.0 + vec2(0.37, 0.11);
    vec2 fineUv = mat2(0.8, -0.6, 0.6, 0.8) * vReal.xz / 47.0
      + vec2(0.71, 0.23);
    vec2 fastDx = dFdx(fastUv), fastDy = dFdy(fastUv);
    vec2 fineDx = dFdx(fineUv), fineDy = dFdy(fineUv);
    vec3 q = vReal / 230.0;
    vec3 r = vec3(0.8 * vReal.x - 0.6 * vReal.z, vReal.y, 0.6 * vReal.x + 0.8 * vReal.z) / 61.0;
    vec3 qDx = dFdx(q), qDy = dFdy(q);
    vec3 rDx = dFdx(r), rDy = dFdy(r);
    /* At distance the crowns and grain become too small to resolve. Fade
       them to their mean, leaving the broad tone carried by the maps.
       Once a fade reaches zero, the texture reads cannot affect the picture.
       Take every gradient above these branches so a neighbouring fragment
       still has valid mip levels where the fade crosses a pixel quad. */
    float near = 1.0 - smoothstep(2600.0, 7000.0, vDist);
    float mid = 1.0 - smoothstep(5000.0, 16000.0, vDist);
    /* And by the pixel as well as by the kilometre. A field's cell is an
       eighth of its tile, and once one covers only a few pixels the crowns
       it draws are dots: one size, one spacing, laid evenly over every
       forested slope in view. That even dotting was the pattern a hillside
       showed two to five kilometres out, and the fine field, its cells under
       two pixels by then, drew diagonal dashes over it. Each now fades to
       its mean before its cells get that small, on any screen, and the fine
       one stops being read once it is gone. */
    float fineSeen = smoothstep(2.0, 6.0,
      0.125 / max(max(length(fineDx), length(fineDy)), 1e-6));
    float fastSeen = smoothstep(2.5, 8.0,
      0.125 / max(max(length(fastDx), length(fastDy)), 1e-6));
    vec3 fast = vec3(0.5);
    float fine = 0.5;
    vec3 strata = vec3(0.42);
    if (near * fineSeen > 0.0) {
      fine = mix(0.5, landNoise(fineUv, fineDx, fineDy).g, near * fineSeen);
    }
    if (mid > 0.0) {
      if (fastSeen > 0.0) {
        fast = mix(vec3(0.5), landNoise(fastUv, fastDx, fastDy), mid * fastSeen);
      }
      // A projection the face is nearly edge on to is left out, not blended in
      vec3 an = max(abs(n) - 0.2, 0.0);
      an /= an.x + an.y + an.z;
      // The smaller scale is its own average once its tile is a dozen pixels
      float closeSeen = 1.0 - smoothstep(0.08, 0.16, max(length(rDx), length(rDy)));
      vec3 broad = vec3(0.0);
      vec3 close = vec3(0.0);
      if (an.x > 0.0) {
        broad += textureGrad(uRockDetail, q.zy, qDx.zy, qDy.zy).rgb * an.x;
        if (closeSeen > 0.0) {
          close += textureGrad(uRockDetail, r.zy + 0.31, rDx.zy, rDy.zy).rgb * an.x;
        }
      }
      if (an.y > 0.0) {
        broad += textureGrad(uRockDetail, q.xz, qDx.xz, qDy.xz).rgb * an.y;
        if (closeSeen > 0.0) {
          close += textureGrad(uRockDetail, r.xz + 0.53, rDx.xz, rDy.xz).rgb * an.y;
        }
      }
      if (an.z > 0.0) {
        broad += textureGrad(uRockDetail, q.xy, qDx.xy, qDy.xy).rgb * an.z;
        if (closeSeen > 0.0) {
          close += textureGrad(uRockDetail, r.xy + 0.17, rDx.xy, rDy.xy).rgb * an.z;
        }
      }
      strata = 0.5 * (broad + mix(ROCK_MEAN, close, closeSeen));
      strata = mix(vec3(0.42), strata, mid);
    }
    float grain = dot(strata, vec3(0.2126, 0.7152, 0.0722));

    /* RIBS AND COULOIRS. The maps give a face its shape down to about ten
       metres of its bearing, and nothing under that, so a wall eight
       kilometres off was a smooth sheet with soft stains on it. This is the
       relief of a slope that water has run down (tools/textures/faces.py):
       laid on the faces with its fall along theirs, once at three
       kilometres and once, closer in, at eight hundred metres. It turns the
       light, and it decides where the snow lies: off the ribs and in the
       gullies, with the edge a real one has. */
    vec2 faceScale = vec2(3100.0, 2300.0);
    vec2 faceXY = vReal.xy / faceScale;
    vec2 faceZY = vReal.zy / faceScale + vec2(0.37, 0.61);
    vec2 faceXYdx = dFdx(faceXY), faceXYdy = dFdy(faceXY);
    vec2 faceZYdx = dFdx(faceZY), faceZYdy = dFdy(faceZY);
    vec2 faceSeen = vec2(
      smoothstep(2.0, 7.0, 0.125 / max(max(length(faceXYdx), length(faceXYdy)), 1e-6)),
      smoothstep(2.0, 7.0, 0.125 / max(max(length(faceZYdx), length(faceZYdy)), 1e-6)));
    // Mostly one projection or the other: two reliefs averaged are neither.
    vec2 faceWeight = abs(n.zx);
    faceWeight *= faceWeight * faceWeight;
    faceWeight /= max(faceWeight.x + faceWeight.y, 1e-5);
    float faceMask = smoothstep(0.001, 0.03, 1.0 - n.y)
      * (1.0 - smoothstep(0.12, 0.90, cover.g))
      * (1.0 - smoothstep(30000.0, 45000.0, vDist))
      * (1.0 - clamp(uWhiteout, 0.0, 1.0));
    float snowPocket = 0.0;
    float gullyShade = 0.0;
    float snowEdge = 0.32;
    float rib = 0.0;
    float treeEdge = 0.32;
    // Wooded slopes have the same bones, which draw the trees' own edges.
    float wooded = smoothstep(0.02, 0.2, cover.g) * dot(faceSeen, faceWeight)
      * (1.0 - clamp(uWhiteout, 0.0, 1.0));
    if (max(faceMask * dot(faceSeen, faceWeight), wooded) > 0.0) {
      float steep = smoothstep(0.02, 0.26, 1.0 - n.y);
      vec2 share = faceWeight * faceSeen;
      vec3 faceA = vec3(0.0);
      vec3 faceB = vec3(0.0);
      float closer = 1.0 - smoothstep(7000.0, 14000.0, vDist);
      // Most of a mountain is one projection alone, and pays for that one.
      if (share.x > 0.02) {
        faceA = textureGrad(uFaces, faceXY, faceXYdx, faceXYdy).rgb - 0.5;
        if (closer > 0.0) faceA += (textureGrad(uFaces, faceXY * 3.7 + 0.19,
          faceXYdx * 3.7, faceXYdy * 3.7).rgb - 0.5) * 0.6 * closer;
        faceA *= share.x;
      }
      if (share.y > 0.02) {
        faceB = textureGrad(uFaces, faceZY, faceZYdx, faceZYdy).rgb - 0.5;
        if (closer > 0.0) faceB += (textureGrad(uFaces, faceZY * 3.7 + 0.19,
          faceZYdx * 3.7, faceZYdy * 3.7).rgb - 0.5) * 0.6 * closer;
        faceB *= share.y;
      }
      float up = faceA.g + faceB.g;
      float stands = faceA.b + faceB.b;
      vec2 outward = n.xz / max(length(n.xz), 1e-5);
      float relief = faceMask * (0.25 + 0.75 * steep);
      n.xz += (outward * up * 0.45 - vec2(faceA.r, faceB.r) * 0.95) * relief;
      snowPocket = -stands * 0.70 * steep * faceMask;
      cavity *= 1.0 + stands * 0.5 * faceMask;
      gullyShade = 0.35 * relief * smoothstep(0.05, 0.40, -stands);
      snowEdge = mix(0.32, 0.17, faceMask * steep);
      // Trees keep to the ribs, and slides keep the gullies between clear.
      rib = stands * wooded;
      treeEdge = mix(0.32, 0.10, wooded);
    }


    /* The cover's edges are cut by those fields at their own scale, not by
       the map's texels: magnified on the near ground a texel of the map is
       ten metres, and a hard threshold on it drew the snow line as a
       staircase. */
    float wob = (fast.r - 0.5) * 0.32 + (fine - 0.5) * 0.36;
    /* CHUTES. The map alone gave the wooded slopes round clearings on an even
       grey, like spots on a hide. Snow comes down a real one in lines: tracks
       swept through the trees and a treeline drawn out into fingers. The
       field is sixty metres across and five hundred down the fall. */
    // They lean with the ground's own slow field, or they stand like a comb.
    float lean = (slow.g - 0.5) * 0.22 + (slow.r - 0.5) * vReal.y / 3600.0;
    vec2 chuteXY = vReal.xy / vec2(520.0, 4200.0) + vec2(0.13 + lean, 0.47);
    vec2 chuteZY = vReal.zy / vec2(520.0, 4200.0) + vec2(0.59 + lean, 0.21);
    vec2 chuteXYdx = dFdx(chuteXY), chuteXYdy = dFdy(chuteXY);
    vec2 chuteZYdx = dFdx(chuteZY), chuteZYdy = dFdy(chuteZY);
    float chuteSeen = smoothstep(1.5, 5.0, 0.125 / max(max(
      max(length(chuteXYdx), length(chuteXYdy)),
      max(length(chuteZYdx), length(chuteZYdy))), 1e-6))
      * smoothstep(0.004, 0.05, 1.0 - n.y);
    float chute = 0.0;
    float fold = 0.0;
    if (chuteSeen > 0.0 && cover.g > 0.02) {
      vec2 lines = textureGrad(uNoise, chuteXY, chuteXYdx, chuteXYdy).rg * faceWeight.x
        + textureGrad(uNoise, chuteZY, chuteZYdx, chuteZYdy).rg * faceWeight.y;
      wob += (lines.r - 0.5) * 0.45 * chuteSeen;
      /* One field has one spacing, and a whole valley side of it was a
         barcode. A broader read decides which stretches slide at all and
         how wide, so tracks come in twos and threes with forest between. */
      vec2 broad = textureGrad(uNoise, chuteXY * 0.31 + 0.27,
          chuteXYdx * 0.31, chuteXYdy * 0.31).rb * faceWeight.x
        + textureGrad(uNoise, chuteZY * 0.31 + 0.27,
          chuteZYdx * 0.31, chuteZYdy * 0.31).rb * faceWeight.y;
      float often = 0.70 - (broad.x - 0.5) * 1.3 + (fast.r - 0.5) * 0.12;
      float cut = lines.g - rib * 0.45;
      chute = smoothstep(often - 0.045, often + 0.045, cut) * chuteSeen
        * (0.55 + 0.45 * smoothstep(0.35, 0.65, broad.y));
      fold = (lines.r - 0.5) * chuteSeen;
    }
    float snow = smoothstep(0.5 - snowEdge, 0.5 + snowEdge, cover.r + wob + snowPocket);
    float forest = smoothstep(0.5 - treeEdge, 0.5 + treeEdge, cover.g - wob + rib * 0.9);
    float ice = smoothstep(0.25, 0.75, cover.b + wob * 0.5);
    snow += forest * chute * 0.85;
    forest *= 1.0 - chute * 0.85;
    float total = snow + forest + ice;
    if (total > 1.0) { snow /= total; forest /= total; ice /= total; }
    float rock = clamp(1.0 - snow - forest - ice, 0.0, 1.0);

    vec3 rockColor = mix(uRockCool, uRockWarm, slow.r) * (0.6 + 0.9 * grain);
    // In January no rock is bare that is not sheer: every ledge has its line
    rockColor = mix(rockColor, uSnow * 0.85, 0.42 * smoothstep(0.30, 0.95,
      n.y + (0.42 - grain) * 0.9 + (fast.b - 0.5) * 0.7 + (cavity - 0.5) * -0.8));
    /* A forest in January: dark crowns, a little snow lying between them.
       A little: snow is forty times brighter than a spruce crown, so a
       third of it was enough to turn a whole forest belt mid-grey. */
    float crowns = smoothstep(0.3, 0.7, fine + (fast.g - 0.5) * 0.5);
    /* Stands. A forest is not one density from valley to treeline: there
       are dense dark stands, open larch with snow showing through, and
       clearings, a few hundred metres each. The slow field and a second
       read of it, turned and at a scale no multiple of the first, so the two
       never line up again in view, decide how open the forest is here. That
       variation is what a distant forested slope still shows once its
       crowns have gone below the pixel. It scales the snow between the
       crowns rather than adding to it, about the amount there was, because
       a little more snow on average turns a whole forest belt grey. */
    float stand = slow.b * 0.55 + texture2D(uNoise,
      mat2(0.6, -0.8, 0.8, 0.6) * vReal.xz / 1370.0 + vec2(0.29, 0.83)).b * 0.45;
    float standOpen = smoothstep(0.30, 0.80, stand);
    float treeCover = forest * snow * (2.05 - 0.95 * standOpen);
    snow = max(0.0, snow - treeCover);
    forest += treeCover;
    vec3 needleTint = mix(uForest, uForest * vec3(0.88, 1.18, 0.92), crowns);
    /* The snow between the crowns lies in their shade, so it is the sky's
       blue rather than the sun's white: taken neutral, a forest belt whose
       crowns are below the pixel averaged to concrete grey. The stands also
       keep a tone of their own, so the belt still has a pattern at a
       distance where nothing finer survives. */
    vec3 forestColor = mix(needleTint, uSnow * vec3(0.50, 0.66, 0.92),
      (0.04 + 0.10 * (1.0 - crowns)) * mix(0.40, 1.45, standOpen))
      * mix(0.62, 1.30, stand) * (1.0 + 2.0 * fold);
    vec3 albedo = uSnow * snow + forestColor * forest + uIce * ice + rockColor * rock;

    // and the strata tilt the light on the rock
    n = normalize(n + vec3(strata.r - 0.5, 0.0, strata.g - 0.5) * 0.25 * rock);
    /* Two reliefs the maps are too coarse for, both from fields already
       read: the canopy rolls stand by stand, and open snow is never a
       smooth dome — the wind lays it in drifts and scoured slabs, which is
       what catches the low sun on a far snowfield. */
    vec3 litN = normalize(n + vec3(fast.g - 0.5, 0.0, fast.b - 0.5) * (0.22 * forest)
      + vec3(slow.g - 0.5, 0.0, slow.r - 0.5) * (0.55 * forest + 0.30 * snow)
      + vec3(fast.b - 0.5, 0.0, fast.r - 0.5) * (0.16 * snow));

    /* The key, and whether the land round this point hides it: the sun's
       elevation against the horizon on its bearing, softened by a degree
       either side for the sun's own size and the table's coarseness. */
    float sunElev = asin(clamp(uSunDir.y, -1.0, 1.0));
    float lit = smoothstep(vSunHorizon - 0.012, vSunHorizon + 0.022, sunElev);
    float direct = max(0.0, dot(litN, uSunDir)) * lit;
    /* The fill is the sky's, blue, with only a little of the snow's bounce:
       a face in shadow a few kilometres off is lit by the sky over it, and
       that is what turns shaded snow blue against sunlit snow. */
    /* Snow in shade at altitude is blue and still bright: the sky over it
       is most of its light. So the occlusion takes only a little away, and
       the fill is the sky's colour pushed a step further towards blue. */
    float open = clamp(vAO * (0.55 + 0.9 * cavity), 0.0, 1.0);
    vec3 fill = mix(uGroundFill * 0.55, uSkyFill, 0.5 + 0.5 * n.y) * (0.52 + 0.4 * open)
      * vec3(0.78, 0.90, 1.14);
    fill *= 1.0 - gullyShade;
    vec3 c = albedo * (fill + uKeyLight * direct * 1.1) * 0.3183099;
    // the alpenglow is light arriving on snow, and it is added
    c += uAlpenglow * direct * (snow + ice);

    /* THE SEA OF CLOUD. On a settled morning the cold air lies in the
       valleys and fills them to a level, and the ridges stand out of it as
       islands — the Nebelmeer, the best view the Alps have. It is a level a
       few hundred metres under the eye, its top heaped into soft rolls by
       the noise field and drifting on the wind, lit like a snowfield from
       above: white where the sun is on it, blue in the hollows between the
       rolls. Anything of the range under that level is under the cloud. */
    float covered = 0.0;
    if (uSea > 0.002) {
      vec2 sp = vReal.xz / 2600.0 + uSeaDrift;
      float roll = texture2D(uNoise, sp).r * 0.65 + texture2D(uNoise, sp * 3.1 + 0.37).g * 0.35;
      float top = uSeaTop + (roll - 0.5) * 140.0;
      float under = smoothstep(top + 25.0, top - 35.0, vReal.y);
      if (under > 0.0) {
        // the rolls' own slope, from the field, lights them like dunes
        float e = 0.012;
        float rx = texture2D(uNoise, sp + vec2(e, 0.0)).r - texture2D(uNoise, sp - vec2(e, 0.0)).r;
        float rz = texture2D(uNoise, sp + vec2(0.0, e)).r - texture2D(uNoise, sp - vec2(0.0, e)).r;
        vec3 cn = normalize(vec3(-rx * 2.2, 1.0, -rz * 2.2));
        float sunOn = max(0.0, dot(cn, uSunDir) + 0.25) / 1.25;
        vec3 cloudLight = uSkyFill * (0.75 + 0.25 * cn.y) + uKeyLight * sunOn * 1.15;
        vec3 cloud = vec3(0.95, 0.96, 0.98) * cloudLight * 0.3183099;
        covered = under * uSea;
        c = mix(c, cloud, covered);
      }
    }

    /* Aerial perspective, at the real distance. The air between is lit by
       the sky, and forward-scatters the sun, so the haze towards the sun is
       bright and warm and the haze away from it is blue. Denser over the
       valley floors than over the summits. */
    float sunward = max(0.0, dot(dir, uSunDir));
    vec3 air = uAir + uGlow * (pow(sunward, 6.0) * 0.42 + pow(sunward, 2.0) * 0.08) * uGlowStrength;
    float thick = exp(-max(0.0, vReal.y + 900.0) / 1800.0) * 0.75 + 0.25;
    float through = exp(-vDist * thick / uClarity);
    c = mix(air, c, through);

#ifndef SKY_PROBE
    /* Villages. After dark the valley floors have people in them: a window or
       a street lamp to a plot, in clusters where the slow field is high and
       the ground is low and gentle. A light is a point, so it is measured in
       pixels, through the ground's own slant to the eye. Not in the sky probe,
       whose few pixels would hand the fog a lamp the size of a hill. */
    vec2 plot = vReal.xz / 75.0;
    vec2 px = dFdx(plot), py = dFdy(plot);
    if (uLights > 0.0) {
      vec2 id = floor(plot);
      vec2 where = (id + 0.5) * 75.0;
      float town = smoothstep(0.56, 0.70, texture2D(uNoise, where / 9000.0 + 0.21).g)
        * smoothstep(-260.0, -420.0, vReal.y) * smoothstep(0.80, 0.92, n.y);
      vec2 h = detailOffset(id);
      // Thick in the middle of a village, and thin where its lanes run out
      float homes = texture2D(uNoise, where / 1300.0 + 0.63).r;
      if (town * smoothstep(0.38, 0.72, homes) * 0.8 > h.x) {
        vec2 d = fract(plot) - (0.15 + 0.7 * detailOffset(id + 57.0));
        float det = px.x * py.y - px.y * py.x;
        vec2 p = vec2(d.x * py.y - d.y * py.x, d.y * px.x - d.x * px.y)
          / (abs(det) < 1e-7 ? 1e-7 : det);
        vec3 lamp = mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.86, 0.62), h.y);
        c += lamp * (0.25 + 2.0 * h.y * h.y * h.y) * exp(-dot(p, p) * 0.9)
          * uLights * sqrt(through) * (1.0 - covered);
      }
    }
#endif

    /* The air in the valleys: denser low down, so the valley floors are
       hazed more than the slopes over them, and the range stands up out of
       it. (The game's own fogged ground beyond a kilometre takes its colour
       from this, through the sky probe, so the two meet without a seam.) */
    c = mix(c, mix(uHaze, air, 0.5), smoothstep(150.0, -950.0, vReal.y) * uValley);

    // and its foot stands on the curtain the game's ground ends in
    float elevation = vDir.y / length(vDir.xz);
    c = mix(uHaze, c, smoothstep(uCurtain - 0.004, uCurtain + 0.05, elevation));
    c = mix(c, uHaze, uWhiteout);
    gl_FragColor = vec4(c, 1.0);
  }
`;

/* The model in the scene: `group` for the frame, `probeGroup` for the sky
   probe's scene, both empty until the file arrives. `ready` settles either
   way; `loaded` says which. `skyline(bearing)` is the elevation of the
   ridge on a bearing, or -π/2 before (or without) the model. */
export function createBackdrop(THREE, { sunDir, noise, rockDetail, probeWindow }) {
  const group = new THREE.Group();
  group.name = 'backdrop';
  const probeGroup = new THREE.Group();
  const uniforms = {
    uLateral: { value: 0 },
    uLateralAxis: { value: new THREE.Vector2(1, 0) },
    uVary: { value: new THREE.Vector2() },
    uSunA: { value: new THREE.Vector4() },
    uSunB: { value: new THREE.Vector4() },
    // in the range's own frame, like every direction its shader handles
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uKeyLight: { value: new THREE.Color(0, 0, 0) },
    uSkyFill: { value: new THREE.Color(0.4, 0.45, 0.5) },
    uGroundFill: { value: new THREE.Color(0.4, 0.45, 0.5) },
    uAlpenglow: { value: new THREE.Color(0, 0, 0) },
    // Albedos, not lit colours: the light arrives in the three above.
    uSnow: { value: new THREE.Color('#e9eff7') },
    uRockCool: { value: new THREE.Color('#3d3f45') },
    uRockWarm: { value: new THREE.Color('#4f4844') },
    uIce: { value: new THREE.Color('#c9dbe8') },
    uForest: { value: new THREE.Color('#0f211b') },
    uHaze: { value: new THREE.Color('#d7e2ec') },
    uAir: { value: new THREE.Color('#c9d8ea') },
    uGlow: { value: new THREE.Color('#ffeccc') },
    uGlowStrength: { value: 1 },
    uCurtain: { value: -0.2 },
    uClarity: { value: 26000 },
    uValley: { value: 0.5 },
    uSea: { value: 0 },
    uSeaTop: { value: -560 },
    uSeaDrift: { value: new THREE.Vector2() },
    uShear: { value: 0 },
    uWhiteout: { value: 0 },
    uLights: { value: 0 },
    uNoise: { value: noise },
    uRockDetail: rockDetail,
    uShape: { value: null },
    uCover: { value: null },
    uFaces: { value: null },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: BACKDROP_VERT,
    fragmentShader: BACKDROP_FRAG,
    side: THREE.FrontSide,
    depthWrite: true,
    depthTest: true,
    fog: false,
  });
  let table = null;
  let loaded = false;
  let settle = null;
  const ready = new Promise((resolve) => { settle = resolve; });

  /* WHICH WAY THE RANGE FACES. The model is a whole panorama and a run
     looks at a quarter of it, so the same horn stood over every piste. Each
     seed now turns the model up to fifty degrees either way and may mirror
     it: the peaks ahead are other peaks, or the same ones on the other
     hand. No further than fifty, because the model's open valley is what
     the run descends into and has to stay ahead of it. A world bearing b is
     the model's `side * (b - turn)`; the shader works in the model's frame
     throughout, so only what comes in from the world is converted — the
     sun, the piste's sideways wander, and the probe's panorama. */
  let turn = 0;
  let side = 1;
  const modelBearing = (bearing) => side * (bearing - turn);

  function adopt(nodes) {
    const seed = getWorldSeed();
    turn = (((seed * 0.5698402910) % 1) * 2 - 1) * BACKDROP.turnMax * Math.PI / 180;
    side = (seed * 0.4142135624) % 1 < 0.5 ? 1 : -1;
    for (const g of [group, probeGroup]) {
      g.rotation.y = -turn;
      g.scale.x = side;
    }
    uniforms.uLateralAxis.value.set(side * Math.cos(turn), -Math.sin(turn));
    const names = Object.keys(nodes).filter((n) => n.startsWith('range_')).sort();
    if (!names.length) throw new Error('backdrop: no range in the file');
    for (const name of names) {
      const node = nodes[name];
      const geometry = backdropGeometry(THREE, node.prims[0]);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'backdrop-range';
      /* After the terrain (0), before the cone (0.7) and the dome (1): the
         depth buffer is already full of mountain where the ground is near,
         and the haze cone and the dome are then spared every pixel this
         covers. */
      mesh.renderOrder = 0.5;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
      const [from, to] = node.extras.bearing;
      const probeMaterial = new THREE.ShaderMaterial({
        uniforms: { ...uniforms, uRef: { value: 0 }, uProbeWindow: { value: probeWindow } },
        defines: { SKY_PROBE: '' },
        vertexShader: BACKDROP_VERT,
        fragmentShader: BACKDROP_FRAG,
        side: THREE.DoubleSide,
        depthWrite: true,
        depthTest: true,
      });
      const probeMesh = new THREE.Mesh(geometry, probeMaterial);
      probeMesh.frustumCulled = false;
      probeMesh.renderOrder = 1;
      probeMesh.userData.middle = probeU(side * ((from + to) / 2) * Math.PI / 180 + turn);
      probeMesh.userData.half = (to - from) / 720;
      probeGroup.add(probeMesh);
    }
    /* Where in the fields this run's ranges are cut: two golden-ratio
       hashes of the seed, which is fixed for the life of the page. */
    const vary = uniforms.uVary.value.set((seed * 0.6180339887) % 1, (seed * 0.7548776662) % 1);
    const sample = fieldSampler(noise);
    table = backdropSkyline(nodes, SKYLINE_BINS,
      sample && ((x, z, d) => backdropLift(sample, vary, x, z, d)));
    loaded = true;
  }

  /* The probe's window has turned to `heading` (in turns): where each sector
     stands from its middle, and whether any of it is inside. */
  function aimProbe(heading) {
    for (const mesh of probeGroup.children) {
      const off = mesh.userData.middle - heading;
      const ref = off - Math.round(off);
      mesh.material.uniforms.uRef.value = ref;
      // the piste's wander shifts a near ridge by a few degrees more
      mesh.visible = Math.abs(ref) < 0.5 / probeWindow.y + mesh.userData.half + 0.02;
    }
  }

  /* The maps are data — normals and fractions — so no colour space, and
     mipmapped and anisotropic, because the far ranges are nothing but
     minification. */
  const map = (url, wrapT = THREE.ClampToEdgeWrapping) => new Promise((resolve, reject) => new THREE.TextureLoader().load(url, (t) => {
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = wrapT;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    resolve(t);
  }, undefined, reject));

  /* All the files or none: the model without its maps would be drawn
     with no normals at all. */
  function load(fetcher = globalThis.fetch) {
    if (typeof fetcher !== 'function') {
      settle(false);
      return ready;
    }
    Promise.all([
      fetcher(BACKDROP_GLB)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`backdrop: ${res.status}`))))
        .then(parseGlb),
      map(BACKDROP_SHAPE),
      map(BACKDROP_COVER),
      map(BACKDROP_FACES, THREE.RepeatWrapping),
    ]).then(([nodes, shape, cover, faces]) => {
      uniforms.uShape.value = shape;
      uniforms.uCover.value = cover;
      // Laid down the slopes it is on, so it is never seen edge-on
      faces.anisotropy = 1;
      uniforms.uFaces.value = faces;
      adopt(nodes);
      settle(true);
    }).catch((err) => {
      console.warn('Alpen: keeping the procedural ranges —', err ?? 'a map did not load');
      settle(false);
    });
    return ready;
  }

  /* The eight horizons' weights for a sun on `bearing`: the two either side
     of it, shared linearly. Called every frame, so the scratch is kept. */
  const sunWeights = new Float32Array(8);
  function setSun(bearing) {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    uniforms.uSunDir.value.set(
      side * (sunDir.x * c + sunDir.z * s), sunDir.y, -sunDir.x * s + sunDir.z * c);
    const n = BACKDROP.horizons;
    let f = (modelBearing(bearing) / TAU) * n;
    f -= Math.floor(f / n) * n;
    const i = Math.floor(f) % n;
    const t = f - Math.floor(f);
    const w = sunWeights.fill(0);
    w[i] = 1 - t;
    w[(i + 1) % n] += t;
    uniforms.uSunA.value.set(w[0], w[1], w[2], w[3]);
    uniforms.uSunB.value.set(w[4], w[5], w[6], w[7]);
  }

  return {
    group,
    probeGroup,
    uniforms,
    ready,
    load,
    adopt,
    aimProbe,
    setSun,
    get loaded() { return loaded; },
    skyline: (bearing) => (table ? skylineAt(table, modelBearing(bearing)) : -Math.PI / 2),
  };
}
