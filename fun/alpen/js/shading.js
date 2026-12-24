/* Shared material enhancements for the Alpine world.

   Three's own light loop remains authoritative. This module adds crystalline
   snow response and direction-aware atmospheric fog while sharing the sky,
   sun and weather uniforms across terrain, vegetation, structures and rider.
   Geometry stays at its exact projected position and diffuse lighting remains
   continuous; the former fixed-grid vertex snap and stepped light bands have
   intentionally been retired. */

import { RENDER, MIST, TERRAIN, HUT_LIGHT } from './config.js';
import { RIDER_SHADOW_SIZE } from './riderShadow.js';

// The height the shade field's second layer sits at — see `FRAG_SHADE`.
// The torus is 5 tiles across the run and 6 along it (the extra one
// resident downhill), so the page — and everything derived from it — is
// per-axis now. See terrain.js for the residency story.
const SHADE_RAISE = TERRAIN.shade.raise;
const SHADE_DIRECTIONS = TERRAIN.shade.directions;
const SHADE_SPACING = (2 * TERRAIN.shade.half) / TERRAIN.shade.size;
const SHADE_TILE_SPAN = TERRAIN.shade.tileSamples * SHADE_SPACING;
const SHADE_PAGE_SAMPLES_X = TERRAIN.shade.tileSamples * TERRAIN.shade.tileGrid;
const SHADE_PAGE_SAMPLES_Z = TERRAIN.shade.tileSamples
  * (TERRAIN.shade.tileGrid + TERRAIN.shade.tileGridAhead);
const SHADE_PAGE_SPAN_X = SHADE_PAGE_SAMPLES_X * SHADE_SPACING;
const SHADE_PAGE_SPAN_Z = SHADE_PAGE_SAMPLES_Z * SHADE_SPACING;
const SHADE_LAYER_SAMPLES_X = SHADE_PAGE_SAMPLES_X + 2;
const SHADE_LAYER_SAMPLES_Z = SHADE_PAGE_SAMPLES_Z + 2;
const SHADE_DIRECTION_COLS = TERRAIN.shade.directionGrid[0];
const SHADE_DIRECTION_ROWS = TERRAIN.shade.directionGrid[1];
const SHADE_ATLAS_WIDTH = SHADE_LAYER_SAMPLES_X * SHADE_DIRECTION_COLS;
const SHADE_ATLAS_HEIGHT = SHADE_LAYER_SAMPLES_Z * SHADE_DIRECTION_ROWS;
const SHADE_SOFTNESS = TERRAIN.shade.angularSoftness;
const SHADE_GRADE = TERRAIN.grade.base;
/* The visible reach of the baked shade must sit INSIDE the torus's
   residency guarantee — two whole tiles from wherever the rider stands in
   the centre tile — or a slot swap lands inside the fade and a 96 m square
   of slope visibly changes its shadow. `shade.half` (216) was outside that
   guarantee (192); the derived value keeps the invariant if any of the
   tile numbers move. */
const SHADE_RADIUS = Math.min(TERRAIN.shade.half, 2 * SHADE_TILE_SPAN - 6);

/* Snow is a rough dielectric, not white paint. A GGX microfacet response
   carries the sun, Schlick Fresnel replaces the body colour with reflected sky
   at grazing angles, and a small wrapped term models light travelling through
   the upper centimetres of a ridge. The snowpack supplies a broad smoothness
   field: powder stays rough, while wind slab and compacted piste tighten the
   lobe. Falling snow and distance roughen it again before an undersampled
   highlight can shimmer. */
export const SHEEN = {
  /* Dielectric snow/ice microfacets. Fresh powder is very rough, while wind
     slab and compacted piste tighten the same GGX response without becoming a
     polished mirror. F0 is close to real ice at normal incidence; the gains
     account for a snow surface being a volume of many crystal interfaces. */
  f0: 0.018,
  roughFresh: 0.68,
  roughIce: 0.30,
  // Snow that melted and froze again: as near a mirror as a slope gets
  roughGlaze: 0.17,
  envGlaze: 0.95,
  sunGain: 0.65,
  envFresh: 0.14,
  envIce: 0.48,
  wrap: 0.5,
  wrapGain: 0.1,
};

/* Rec. 709, and it is used for three different jobs below — how bright the
   albedo is, how much light arrived, and how bright the lamp is. All three
   are ratios against each other, so the only thing that matters is that they
   are all measured with the same ruler. */
const LUMA = 'vec3(0.2126, 0.7152, 0.0722)';

/* Where a material stops being snow. The two stops are luminances of the
   albedo, and they sit either side of the gap between this mountain's rock
   and its snow: glacial shade is about 0.48 in linear light, sunlit rock
   about 0.21. Using brightness as the test for "is this snow" looks like a
   hack and is not quite one — the terrain has exactly two materials in it,
   they are separated by a factor of four, and they are already blended into
   each other per vertex, so the sheen fades out across the same gradient the
   rock fades in on instead of stopping at an edge that does not exist. */
const SNOW_LO = 0.22;
const SNOW_HI = 0.42;

// Baking a JS constant into the shader source rather than sending it as a
// uniform: these never change at runtime, and a literal is one less uniform
// for every material in the world to carry
const asFloat = (n) => n.toFixed(4);

/* A seamless, low-frequency cloud-density plate.

   The sky's deck is analytic because it has to preserve perspective on a
   dome. Its shadow has the opposite requirement: it must stay fixed to the
   mountain while the camera moves, and it only needs broad density. Baking
   three periodic value-noise octaves into a 16 KiB source plate once gives
   every lit material the same answer for one filtered texture read per
   fragment. */
function createCloudShadowTexture(THREE) {
  const size = 128;
  const data = new Uint8Array(size * size);

  const hash = (x, y, seed) => {
    let h = Math.imul(x + seed * 17, 374761393)
      + Math.imul(y + seed * 29, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const fade = (t) => t * t * (3 - 2 * t);
  const octave = (u, v, cells, seed) => {
    const x = u * cells;
    const y = v * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = (x0 + 1) % cells;
    const y1 = (y0 + 1) % cells;
    const tx = fade(x - x0);
    const ty = fade(y - y0);
    const a = hash(x0 % cells, y0 % cells, seed);
    const b = hash(x1, y0 % cells, seed);
    const c = hash(x0 % cells, y1, seed);
    const d = hash(x1, y1, seed);
    const lo = a + (b - a) * tx;
    const hi = c + (d - c) * tx;
    return lo + (hi - lo) * ty;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const n = octave(u, v, 4, 11) * 0.56
        + octave(u, v, 8, 37) * 0.29
        + octave(u, v, 16, 71) * 0.15;
      data[y * size + x] = Math.round(Math.max(0, Math.min(1, n)) * 255);
    }
  }

  const texture = new THREE.DataTexture(
    data, size, size, THREE.RedFormat, THREE.UnsignedByteType,
  );
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const VERT_PARS = `
varying vec3 vN64View;
varying float vN64Ice;
varying float vN64Sheen;`;

// Keep the view-space position for snow reflections and radial atmosphere.
// Projected geometry is left untouched so motion remains sub-pixel smooth.
// `vN64Sheen` lets a material carve the snow response out of parts of
// itself per vertex — a grown tree is snow loads over matte timber, and a
// luminance mask alone cannot tell pale dead larch from the drift on it.
const VERT_VIEW = `
  vN64View = mvPosition.xyz;
  vN64Ice = 0.0;
  vN64Sheen = 1.0;`;

/* THE CLOUD DECK, and the reason it lives in this file rather than in the one
   that draws the sky.

   The dome was a vertical gradient and one dot product of sun. That is a
   defensible sky at dawn, when the gradient itself is the event, and it is an
   empty one at noon: the chase framing puts roughly thirty degrees of sky
   across the top of the frame, and in daylight every pixel of it was a smooth
   ramp from one blue to another. Nothing up there had a scale, so nothing up
   there gave the mountain one either.

   What fixes that is not a texture on the dome. A texture on a sphere is
   painted at a constant angular size, so it has no perspective: the "clouds"
   at the zenith and the ones near the horizon are the same size, which is
   precisely the tell that a skybox is a box. A real deck is a *layer at a
   height*, and everything convincing about it comes from that one fact —
   overhead you look through it almost perpendicularly and see individual
   cells; towards the horizon the same line of sight crosses tens of times as
   much of it, so the cells crowd together, foreshorten, and finally merge into
   the haze. So this intersects the view ray with a plane, which is four
   instructions, and reads its noise field at the hit point.

   IT IS DEFINED HERE because both files include it: the dome draws the deck,
   and the hash and noise under it are this file's too — the glints, the far
   drift patches, the flora's breakup. The fog itself no longer evaluates the
   deck: `n64Sky` reads the dome as drawn, through sky.js's probe.

   It is written to keep every operand small enough that `mediump` is honest,
   because half the devices that will run this declare exactly that. */
export const SKY_GLSL = `
/* THE LIGHT ROUND THE SUN. Low down, its light comes through so much air that
   a whole quarter of the sky is warm with it. High up there is little to
   catch it: a small white blaze and a faint brightening round that. The wide
   warm one, laid over the blue of a midday sky, only made grey of it. */
vec3 n64Aureole(float lobe, float sunUp, vec3 glow) {
  float low = pow(lobe, 7.0) * 0.85 + pow(lobe, 2.0) * 0.14;
  float high = pow(lobe, 3.0) * 0.08 + pow(lobe, 14.0) * 0.26
    + pow(lobe, 90.0) * 0.50 + pow(lobe, 700.0) * 1.1;
  vec3 white = dot(glow, vec3(0.30, 0.55, 0.15)) * vec3(1.02, 1.0, 0.98);
  return mix(glow * low, mix(glow, white, 0.75) * high, smoothstep(0.30, 0.46, sunUp));
}
float n64Hash(vec2 p) {
  // The field wraps at 64 cells, which is both a tiling that nobody will find
  // in a sky and the thing that keeps every operand below in single or double
  // digits — see the note on mediump above.
  vec3 q = fract(vec3(mod(p, 64.0).xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float n64Noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(n64Hash(i), n64Hash(i + vec2(1.0, 0.0)), f.x),
    mix(n64Hash(i + vec2(0.0, 1.0)), n64Hash(i + vec2(1.0, 1.0)), f.x),
    f.y);
}

/* Coverage and thickness of the deck along this view direction.

   x is how much of the sky this pixel's cloud hides, y is how deep into it the
   ray went — which is what decides whether it is lit top or shaded base.

   The floor under dir.y is doing two jobs. It stops the intersection running
   away to infinity at the horizon, and it is where the deck stops being
   resolvable: past it the cells are smaller than a pixel and any honest
   evaluation is aliasing, so the coverage is faded out over the last few
   degrees and the haze takes over. */
vec2 n64Deck(vec3 dir, vec2 drift, float amount) {
  if (amount <= 0.002 || dir.y <= 0.04) return vec2(0.0);
  vec2 p = dir.xz * (0.62 / max(dir.y, 0.075)) + drift;
  /* Integer lacunarity, and it is not a style choice: the hash tiles at 64
     and the drift arrives wrapped to that period (weather.js's wrap64). The
     base octave crosses the wrap seamlessly, but an octave at ×2.3 saw the
     64-cell jump as a 19.2-cell one — every wrap of the wind reshuffled the
     fine structure of every cloud in the sky, and of the deck inside every
     fogged material, in a single frame. ×2 and ×5 carry the wrap exactly;
     the offsets keep the octaves decorrelated. */
  float n = n64Noise(p) * 0.58
          + n64Noise(p * 2.0 + 7.7) * 0.28
          + n64Noise(p * 5.0 + 19.3) * 0.14;
  // A cut that opens with the amount, so a clear day has a few isolated cells
  // and an overcast one has a lid with holes in it rather than more of the
  // same cloud.
  float cover = smoothstep(0.62 - amount * 0.34, 0.80 - amount * 0.18, n);
  cover *= smoothstep(0.04, 0.19, dir.y);
  return vec2(cover * amount, smoothstep(0.5, 0.95, n));
}

/* What the deck is made of. Cloud is not white — it is the brightest thing in
   the sky and the least saturated, which is the same rule the snow is under —
   so the base is the haze the whole world dissolves into and the top is that
   opened towards the horizon stop with the sun's own glow laid over it. A deck
   lit from a low sun is orange on top and blue underneath, and neither of
   those is a colour anybody has to choose here: both fall out of the stops the
   weather is already handing over. */
vec3 n64DeckShade(float thick, float lobe, vec3 haze, vec3 horizon, vec3 glow) {
  vec3 c = mix(haze * 0.86, horizon, thick * 0.85 + 0.15);
  return c + glow * (pow(lobe, 3.0) * 0.34 + 0.05) * thick;
}
`;

/* `n64Sky` is the sky a fogged surface dissolves into, and it is no longer a
   transcription of anything: it reads `sky.js`'s own DOME_FRAG, drawn each
   frame into a small panorama (`renderProbe` there), so the plate, the
   cirrus and the deck a ridge stands in front of are the ones it fades into.
   The transcribed gradient knew nothing of the plates, and a far wall went
   into deep blue against the pale photographed sky behind it. Below the
   skyline the probe keeps the haze stop rather than the horizon, because
   there the backdrop is the curtain and not the sky.

   `n64SkyReflect` is still a transcription — of the gradient and sun lobe
   only, which is all a rough snow reflection can resolve. */
/* The haze over distance, as one function, because more than this file
   draws fog: the chimney smoke has its own shader, and when it kept its own
   linear ramp a plume three hundred metres off was a third dissolved while
   the chimney under it was barely hazed at all.

   CLEAR AIR IS CLEAR. The curtain has to close by the far edge of the
   ground, but between the two edges a plain smoothstep put a third of the
   haze on a face three hundred metres off and two thirds at four hundred —
   the walls along the run dissolved into the same blue-white as their own
   snow while the painted massifs kilometres behind them stood out crisp,
   which is aerial perspective backwards. Raised to a power on a clear day
   the curve still starts at 0 and still ends at exactly 1 at the same two
   ranges — the fully fogged early exit and the seam against the massifs are
   untouched — but the middle distance keeps its form: 16% at three hundred
   metres, about half at four hundred. Falling snow fills the air evenly, so
   the storm dial takes the clearing away again. */
export const FOG_CURVE_GLSL = `
float n64ClearAir(float snowFresh) {
  return 1.0 - smoothstep(0.15, 0.65, snowFresh);
}
float n64FogCurve(float d, float near, float far, float clear) {
  return pow(smoothstep(near, far, d), 1.0 + 0.8 * clear);
}`;

const FRAG_PARS = `
varying vec3 vN64View;
varying float vN64Ice;
varying float vN64Sheen;
uniform vec3 uFocusView;
uniform sampler2D uRiderShadowMap;
uniform mat4 uRiderShadowMatrix;
uniform float uRiderShadowLevel;
uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyHaze;
uniform vec3 uSkyGlow;
uniform vec3 uSunDir;
uniform vec3 uSunView;
uniform vec3 uSunTint;
uniform float uSunLevel;
uniform float uGlowStrength;
uniform float uFogNear;
uniform float uFogFar;
uniform float uMistFloor;
uniform float uMistLevel;
uniform float uSheen;
uniform float uFogPull;
uniform float uSnowFresh;
uniform float uCloud;
uniform sampler2D uCloudShadowMap;
uniform vec2 uCloudShadowOffset;
uniform sampler2D uShadeMap;
uniform sampler2D uShadeHeightMap;
uniform float uShadeSlice;
uniform float uShadeLevel;
uniform vec2 uCamWrap;
uniform sampler2D uCanopyMap;
uniform vec4 uCanopyWin;
uniform vec2 uStreamEdge;
uniform sampler2D uSkyProbe;
uniform vec4 uProbeWindow;

${SKY_GLSL}
${FOG_CURVE_GLSL}

/* The probe is equirectangular in the dome sphere's own layout: u is the
   azimuth from -x towards +z over a full turn, v the elevation from the
   nadir. It is read at its one level, so neither the atan's jump behind the
   viewer nor the fog's non-uniform branches can upset a derivative; the
   repeat wrap closes the ring under the bilinear filter. */
vec3 n64Sky(vec3 dir) {
  // the part of that panorama the probe holds just now: see sky.js
  float turn = atan(dir.z, -dir.x) * 0.15915494 - uProbeWindow.x;
  float rise = asin(clamp(dir.y, -1.0, 1.0)) * 0.31830989 + 0.5;
  vec2 uv = vec2((turn - floor(turn + 0.5)) * uProbeWindow.y + 0.5,
    (rise - uProbeWindow.z) * uProbeWindow.w);
  return texture2DLodEXT(uSkyProbe, uv, 0.0).rgb;
}

/* A rough snow reflection cannot resolve the cloud deck's cells, so sampling
   all three procedural cloud octaves a second time for every terrain pixel is
   both physically wrong and expensive. This is the same atmospheric dome and
   sun lobe, analytically prefiltered to its cloud-free low frequencies. */
vec3 n64SkyReflect(vec3 dir) {
  float up = dir.y;
  vec3 low = mix(uSkyHaze, uSkyHorizon, smoothstep(0.0, 0.10, up));
  vec3 c = mix(
    mix(low, uSkyMid, smoothstep(-0.05, 0.14, up)),
    uSkyZenith,
    smoothstep(0.10, 0.52, up)
  );
  float lobe = max(0.0, dot(dir, uSunDir));
  c += n64Aureole(lobe, uSunDir.y, uSkyGlow)
    * uGlowStrength * (1.0 - smoothstep(0.1, 0.75, up) * 0.55);
  return c;
}`;

/* Both things that happen after the light loop share one opening, because
   both of them start from the same question — where is the sun, from here?

   `normal` is Three's own shading normal, in view space, and `uSunView` is the
   key light's direction pushed through the same view matrix on the CPU. The
   signed value is kept as well as the clamped one because the forward-scatter
   term exists precisely for surfaces where it is negative. */
const FRAG_SUN = `
  {
    float n64NL = dot(normal, uSunView);
    float n64Lit = clamp(n64NL, 0.0, 1.0);`;

/* Recovering the shadow here avoids a second PCF shadow-map lookup for every
   snow pixel.

   One directional light means `directDiffuse` is exactly
   `albedo · dotNL · sunRadiance · shadow / π`, and every term in that but the
   shadow is either in scope or in a uniform. So divide it out. The luminances
   are three separate dots against the same weights, which is the only thing
   that makes the ratio meaningful — it is a brightness measured against a
   brightness, not a colour against a colour, so a blue albedo under an amber
   sun does not read as half in shadow. */
const FRAG_RECOVER = `
    vec3 n64Sun = uSunTint * uSunLevel;
    float n64Alb = max(dot(diffuseColor.rgb, ${LUMA}), 1e-3);
    float n64Open = clamp(
      dot(reflectedLight.directDiffuse, ${LUMA})
        / max(n64Alb * n64Lit * dot(n64Sun, ${LUMA}) * RECIPROCAL_PI, 1e-5),
      0.0, 1.0);`;

/* The snow's three specular terms, all of them added to the direct diffuse
   for the plainest of reasons: `MeshLambertMaterial`'s outgoing light in
   three r185 is `directDiffuse + indirectDiffuse + emissive` and nothing
   else, so anything written into `reflectedLight.directSpecular` — which is
   the slot that ought to have it, and where this was put first — is summed by
   nobody and thrown away. Adding is adding. The slot is a label.

   `n64V` is the direction back to the eye, built from this file's own view
   varying rather than from three's `geometryViewDir`, which is in scope right
   here and would be free. That is not an oversight. `geometryViewDir` was
   `geometry.viewDir` until r165 and is an internal name in a chunk this file
   is deliberately not editing; `vN64View` is ours and cannot be renamed out
   from under us.

   The three terms, in the order the eye notices them:

   THE LOBE, which is the sun in a rough dielectric mirror. GGX supplies the
   crystal-facet distribution, Schlick-Smith the visibility and Schlick the
   Fresnel colour. It carries `n64Open`, so a cast shadow removes the reflected
   sun without removing the reflected sky.

   THE FORWARD SCATTER, which is the sun coming *through* the snow. Snow is
   translucent for a few centimetres, so the wrap lights the shoulder of a
   ridge the sun is behind — but only when you are looking towards the sun,
   which is what `n64Fwd` is for. Cubed, so it is a rim on the one ridge
   between you and the light rather than a wash over everything.

   THE SKY, strongest at grazing angles. Fresnel is the only one of the three that
   ignores the sun entirely, and it should: a grazing surface is showing you a
   reflection of the dome, so it is `n64SkyReflect` in the mirror direction and it
   stays in palette by construction — navy where the dome is navy, amber only
   where the sun already is. It is also the only term that survives into
   shadow, which is right. Snow in shade does go bright at the edge.

   It is a mix and not an addition, and that is the correction that mattered
   most. Written as `+= sky · F` it was a flat lift over the whole picture,
   because a mountain seen down its own fall line is grazing nearly
   everywhere, and at midday — when the snow is already at the top of the
   scale and the dome is at its brightest — it did nothing but push another
   six per cent of the frame past the point where there is any shape left.
   What a mirror does is show you the sky *instead of* the ground, so the
   two are interpolated: `body + (sky − body)·F`. It cannot exceed the
   brighter of the two, so it cannot blow anything out; and where the sky is
   the darker one, at dusk, grazing snow now goes *down* towards it, which is
   both what a real reflection does and a nice thing to be able to say about
   this mountain — the ground starts turning into sky slightly before the fog
   gets round to it.

   `n64Body` has to include the indirect term for that to be true, and it can:
   `lights_fragment_end` is where three calls `RE_IndirectDiffuse`, so by the
   time this runs the hemisphere fill is already in the accumulator.

   And `n64Snow` takes all three away again on anything that is not snow, so
   a cliff face keeps the matte read that makes it look like rock. */
// These derivatives run before clipping/material/fog exits. The expensive
// facet hashes and lighting still run only on nearby, lit snow.
/* THE CRYSTAL GRID IS ADDRESSED FROM A WRAPPED CAMERA, never from the world
   coordinate itself. `cameraPosition + offset` is the obvious way to find
   where a fragment is, and it is the trap `terrain.js` explains beside its
   own vLocal: the run goes to twenty-six kilometres, a float32 holding that
   has an ulp of two millimetres, and the glint cells are three centimetres —
   so far down a run every cell edge stair-stepped across a fifteenth of its
   own width and the sparkles swam as the camera moved. The modulo is linear,
   so wrapping the camera on the CPU in double precision first and adding the
   small view offset afterwards addresses exactly the same cells, and no
   operand here grows with the length of the run. */
const FRAG_SHEEN_GRADIENTS = `
    float n64GDist = length(vN64View);
    vec2 n64GOffset = (vN64View * mat3(viewMatrix)).xz;
    vec2 n64GPos = mod(uCamWrap + n64GOffset, 64.0);
    vec2 n64CrystalUV = n64GPos * 64.0;
    // Differentiate the continuous offset, not its wrapped address. A quad
    // crossing 64 m otherwise sees a jump of 4096 cells and erases its glints.
    // Rotation already preserves length; no normalize-and-rescale is needed.
    vec2 n64CrystalLinear = n64GOffset * 64.0;
    vec2 n64CrystalDx = dFdx(n64CrystalLinear);
    vec2 n64CrystalDy = dFdy(n64CrystalLinear);
    float n64CrystalArea = n64CrystalDx.x * n64CrystalDy.y - n64CrystalDx.y * n64CrystalDy.x;
`;

/* Snow that has been lit as a whole (snowpack.js) brings the answer with it:
   how bright this point is under this sun, and under the open sky, against
   flat snow. Light that had to go through snow to get here has lost its red. */
const FRAG_PACK = `
    #ifdef N64_SNOWPACK
      reflectedLight.directDiffuse *= n64PackLit
        * mix(vec3(0.80, 0.93, 1.12), vec3(1.0), smoothstep(0.25, 0.95, n64PackLit));
      reflectedLight.indirectDiffuse *= n64PackSky;
    #endif`;

const FRAG_SHEEN = `
    float n64Snow = smoothstep(${asFloat(SNOW_LO)}, ${asFloat(SNOW_HI)}, n64Alb)
      * uSheen * vN64Sheen;
    // Rock, and every material that never asked, leave before the expensive
    // half of this — which is the second sky evaluation, and that function is
    // two pow instructions. The snow/rock mask avoids that work on cliffs.
    // (No back-ticks in here: this comment is inside a template literal.)
    if (n64Snow > 0.002) {
      vec3 n64V = normalize(-vN64View);
      // What mirrors: the ground itself, and on the snowpack its ripples too
      vec3 n64Gloss = normal;
      #ifdef N64_SNOWPACK
        n64Gloss = normalize(normal - mat3(viewMatrix) * vec3(n64PackTilt.x, 0.0, n64PackTilt.y));
      #endif
      // Keep Fresnel's pow(1 - dot, 5) in its defined, nonnegative domain
      // when normalization rounds a dot product slightly above one.
      float n64NoV = clamp(dot(n64Gloss, n64V), 0.04, 1.0);
      float n64NoL = n64Lit;
      vec3 n64HalfSum = uSunView + n64V;
      vec3 n64H = n64HalfSum * inversesqrt(max(dot(n64HalfSum, n64HalfSum), 1e-6));
      float n64NoH = clamp(dot(n64Gloss, n64H), 0.0, 1.0);
      float n64VoH = clamp(dot(n64V, n64H), 0.0, 1.0);

      // The snowpack field controls roughness, then weather and distance push
      // it back towards powder. This is the reflection LOD: no sharp lobe is
      // allowed to survive into a footprint too small to resolve it.
      #ifdef N64_SNOWPACK
        float n64Smooth = n64PackGloss * (1.0 - 0.6 * smoothstep(90.0, 240.0, n64GDist));
        float n64Rough = mix(${asFloat(SHEEN.roughFresh)}, ${asFloat(SHEEN.roughGlaze)}, n64Smooth);
        float n64Hoar = n64PackHoar;
      #else
        float n64Smooth = clamp(vN64Ice, 0.0, 1.0);
        n64Smooth *= 1.0 - uSnowFresh * 0.72;
        n64Smooth *= 1.0 - smoothstep(90.0, 180.0, n64GDist);
        float n64Rough = mix(${asFloat(SHEEN.roughFresh)}, ${asFloat(SHEEN.roughIce)}, n64Smooth);
        float n64Hoar = 0.6;
      #endif

      // GGX/Trowbridge-Reitz distribution with Schlick-Smith visibility and
      // Schlick Fresnel. Continuous normals plus analytic filtering keep this
      // physically shaped highlight stable where stochastic glints would alias.
      float n64A = n64Rough * n64Rough;
      float n64A2 = n64A * n64A;
      float n64Den = n64NoH * n64NoH * (n64A2 - 1.0) + 1.0;
      float n64D = n64A2 / (PI * n64Den * n64Den + 1e-5);
      float n64K = n64Rough + 1.0;
      n64K = n64K * n64K * 0.125;
      float n64Gv = n64NoV / (n64NoV * (1.0 - n64K) + n64K);
      float n64Gl = n64NoL / (n64NoL * (1.0 - n64K) + n64K);
      vec3 n64Fs = mix(vec3(${asFloat(SHEEN.f0)}), vec3(1.0),
        pow(1.0 - n64VoH, 5.0));
      vec3 n64Add = n64Sun * n64Fs
        * (n64D * n64Gv * n64Gl / max(4.0 * n64NoV * max(n64NoL, 0.001), 1e-4))
        * n64NoL * n64Open * ${asFloat(SHEEN.sunGain)};
      float n64Back = clamp((n64NL + ${asFloat(SHEEN.wrap)})
        / ${asFloat(1 + SHEEN.wrap)}, 0.0, 1.0) - n64Lit;
      float n64Fwd = clamp(-dot(uSunView, n64V), 0.0, 1.0);
      n64Add += n64Sun * (RECIPROCAL_PI * ${asFloat(SHEEN.wrapGain)}
        * n64Back * n64Fwd * n64Fwd * n64Fwd);
      float n64Velvet = pow(1.0 - n64NoV, 3.0) * n64NoL * n64Open * (1.0 - n64Smooth * 0.65);
      n64Add += n64Sun * diffuseColor.rgb * (RECIPROCAL_PI * 0.14 * n64Velvet);

      /* THE LIGHT THAT GOES INTO THE SNOW AND COMES BACK OUT BLUE.

         The forward scatter above is the rim on a ridge seen against the sun.
         This is the other half of the same physics, and the half that is
         visible from every direction: sunlight enters the top few centimetres
         of the pack, scatters between grains, and leaves again somewhere
         else — a little further round the curve of the slope than Lambert
         says light can reach, and bluer than it went in, because ice absorbs
         the red end of the spectrum over exactly those path lengths. A
         snowfield's terminator is therefore never the hard grey line a
         cosine draws; it is a soft band that goes cyan as it goes dark, and
         the edge of a cast shadow on snow carries a thin blue fringe for the
         same reason. Both are among the first things that say "snow" in a
         photograph and neither was here.

         The band is wrap lighting minus the Lambert the light loop already
         paid for, so it adds only what a cosine could not reach — zero on a
         fully lit face, zero a long way round the back, a peak at the
         terminator. It cannot use the recovered shadow: on the far side of
         the terminator the light loop contributed nothing to recover it
         from, which is where this term lives. So the one depth-map lookup it
         needs is taken here, inside the band only, together with the
         horizon and cloud terms the shade patch left in n64SunVis — a slope
         in the wall's shadow does not glow blue at its terminator either.

         The fringe is the penumbra's share: where the recovered openness is
         neither 0 nor 1, the lit side of a shadow edge takes a little extra
         of the same blue. Both terms are tinted by the snow's own albedo and
         weighted towards blue, so they stay in whatever palette the hour has
         put the snow in. */
      {
        float n64SssWrap = clamp((n64NL + 0.48) / 1.48, 0.0, 1.0);
        float n64Sss = max(n64SssWrap * n64SssWrap - n64Lit, 0.0);
        float n64Pen = 4.0 * n64Open * (1.0 - n64Open)
          * smoothstep(0.05, 0.30, n64Lit);
        float n64SssAmt = 0.50 * n64Sss + 0.12 * n64Pen * n64Lit;
        if (n64SssAmt > 0.002) {
          float n64SssVis = 1.0;
          #ifdef N64_SUN_VIS
            n64SssVis = n64SunVis;
          #endif
          #if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 )
            if (n64Sss > 0.002 && receiveShadow) {
              n64SssVis *= getShadow( directionalShadowMap[ 0 ],
                directionalLightShadows[ 0 ].shadowMapSize,
                directionalLightShadows[ 0 ].shadowIntensity,
                directionalLightShadows[ 0 ].shadowBias,
                directionalLightShadows[ 0 ].shadowRadius,
                vDirectionalShadowCoord[ 0 ] );
            }
          #endif
          n64Add += n64Sun * diffuseColor.rgb * vec3(0.48, 0.78, 1.0)
            * (RECIPROCAL_PI * (0.50 * n64Sss * n64SssVis
              + 0.12 * n64Pen * n64Lit));
        }
      }

      /* GLINTS — the sun caught in individual surface crystals.

         The GGX lobe above is the statistical answer, and statistics is why
         snow near the board still looked airbrushed: real snow resolves into
         discrete facets at this distance, a few of which happen to mirror
         the sun straight at you and outshine everything around them.

         They are not drawn at random. The ground is tiled into cells, each
         holding one crystal with a place and a tilt of its own, and it
         flashes while the half-vector sweeps across that tilt, which is
         precisely the on and off a moving eye sees on real snow. A cell is
         always about five pixels: one and a half centimetres beside the
         board, and twice the size each time the distance asks for it, the
         two sizes either side of the right one faded across each other. So
         they neither crowd into shimmer far out nor thin to nothing, and a
         whole sunlit slope glitters the way one does. (The cells are counted
         from a camera wrapped at 64 m, a whole number of every size, so the
         hashes stay honest at any depth of run.)

         Powder is all facets, slab has some, glare ice none. A few split the
         light, as frost on a cold morning does. */
      if (n64GDist < 90.0 && n64Lit > 0.015 && n64Hoar > 0.01 && abs(n64CrystalArea) > 1e-7) {
        vec3 n64HW = (n64H - normal) * mat3(viewMatrix);
        float n64Octave = max(0.0, 0.5 * log2(abs(n64CrystalArea) * 24.0));
        float n64Between = fract(n64Octave);
        vec3 n64Flash = vec3(0.0);
        for (int i = 0; i < 2; i++) {
          float n64Size = exp2(floor(n64Octave) + float(i));
          vec2 n64At = n64CrystalUV / n64Size;
          vec2 n64GCell = floor(n64At);
          // n64Hash repeats every 64; salted by the block they are in, they do not
          vec2 n64GTile = floor(n64GCell / 64.0);
          n64GCell += floor(vec2(n64Hash(n64GTile), n64Hash(n64GTile.yx + 3.0)) * 64.0) + n64Size;
          vec2 n64Tilt = vec2(n64Hash(n64GCell + 7.0), n64Hash(n64GCell + 13.0)) - 0.5;
          float n64Reach = mix(0.05, 0.17, n64Hoar);
          float n64Aim = 1.0 - length(n64Tilt * 1.7 - n64HW.xz) / n64Reach;
          if (n64Aim > 0.0) {
            // A point of light is round to the eye however the ground lies,
            // so its distance is taken in pixels
            vec2 n64Off = (n64At - floor(n64At) - 0.5 - 0.5 * n64Tilt.yx) * n64Size;
            vec2 n64Px = vec2(n64Off.x * n64CrystalDy.y - n64Off.y * n64CrystalDy.x,
              n64Off.y * n64CrystalDx.x - n64Off.x * n64CrystalDx.y) / n64CrystalArea;
            float n64Facet = exp(-dot(n64Px, n64Px) * 1.3);
            float n64Hue = n64Hash(n64GCell + 29.0);
            vec3 n64Split = mix(vec3(1.0),
              clamp(abs(fract(n64Hue * 7.0 + vec3(0.0, 0.67, 0.33)) * 6.0 - 3.0) - 1.0, 0.0, 1.0),
              0.55 * step(0.6, n64Hue));
            n64Flash += n64Split * (n64Aim * n64Facet * (i == 0 ? 1.0 - n64Between : n64Between));
          }
        }
        n64Add += n64Sun * n64Flash * (n64Open * n64Lit * 2.4 * (1.0 - smoothstep(45.0, 90.0, n64GDist)));
      }

      float n64Fenv = ${asFloat(SHEEN.f0)}
        + (1.0 - ${asFloat(SHEEN.f0)}) * pow(1.0 - n64NoV, 5.0);
      vec3 n64R = normalize(reflect(-n64V, n64Gloss) * mat3(viewMatrix));
      vec3 n64Env = n64SkyReflect(n64R);
      // A rough reflection sees the average dome rather than a sharp patch.
      n64Env = mix(uSkyMid, n64Env, mix(0.42, 0.92, n64Smooth));
      vec3 n64Body = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
      #ifdef N64_SNOWPACK
        float n64EnvMost = ${asFloat(SHEEN.envGlaze)};
      #else
        float n64EnvMost = ${asFloat(SHEEN.envIce)};
      #endif
      n64Add += (n64Env - n64Body) * (n64Fenv
        * mix(${asFloat(SHEEN.envFresh)}, n64EnvMost, n64Smooth));

      reflectedLight.directDiffuse += n64Add * n64Snow;
    }`;

const FRAG_SUN_END = `
  }`;

/* SHADE IS BLUE, and a little darker than the fill beside it.

   Everything that takes the sun off a surface — the depth map, the mountain's
   own horizon, the cloud deck — has been folded into `n64Open` by the time
   this runs, and what is left in `indirectDiffuse` is one hemisphere fill
   that knows nothing about any of them. Real shade is not that fill dimmed:
   the ground bouncing light into a sunlit patch is itself sunlit snow, warm
   and bright, and in a cast shadow that bounce is gone and the blue dome is
   most of what remains. So the fill goes towards the sky's own mid stop and
   down a little, by exactly the amount the sun was taken away. Scaled by the
   key's strength, because the effect is the *difference* between a sunlit
   bounce and a shaded one, and under a moon there is no difference to speak
   of. One mix per fragment, no fetch. */
const FRAG_SHADE_TINT = `
    {
      vec3 n64ShadeSky = clamp(uSkyMid / max(dot(uSkyMid, ${LUMA}), 0.05),
        vec3(0.6), vec3(1.4));
      float n64ShadeAmt = (1.0 - n64Open) * smoothstep(0.3, 1.5, uSunLevel);
      reflectedLight.indirectDiffuse *= mix(vec3(1.0),
        mix(vec3(1.0), n64ShadeSky, 0.42) * 0.88, n64ShadeAmt);
    }`;

/* THE SKY THE FOREST TAKES AWAY — see canopy.js for the field and why it
   exists. Only the ground asks for it (`opts.canopy`): a crown does not
   occlude itself, and a rider or a rock standing in a wood already has the
   depth map for the one light that matters to a figure.

   It runs first after the light loop, ahead of the snow response, so the
   recovered shadow that response divides out of the direct light already
   includes it — the sun's lobe and glints go down under a crown in exactly
   the proportion the diffuse did. The fetch is at a fixed mip level because
   the terrain's fog exit has already happened by this point, and the window
   fades out over its last eight per cent so its edge is never a line. */
const FRAG_VIEW_CACHE = `
    vec3 n64WorldOff = vN64View * mat3(viewMatrix);
    float n64ViewDist = length(vN64View);
`;

const FRAG_CANOPY = `
  {
    vec3 n64CanW = cameraPosition + n64WorldOff;
    vec2 n64CanUv = (n64CanW.xz - uCanopyWin.xy) * uCanopyWin.z;
    vec2 n64CanEdge = min(n64CanUv, 1.0 - n64CanUv);
    float n64CanIn = smoothstep(0.0, 0.08, min(n64CanEdge.x, n64CanEdge.y));
    if (n64CanIn > 0.0) {
      float n64Can = texture2DLodEXT(uCanopyMap, n64CanUv, 0.0).r * n64CanIn;
      reflectedLight.indirectDiffuse *= 1.0 - n64Can;
      reflectedLight.directDiffuse *= 1.0 - n64Can * uCanopyWin.w;
    }
  }`;

/* THE HUTS' OWN LIGHT: the room's lamp through the glass and the lantern
   on the terrace rail, for each hut standing. The model and its numbers are
   `HUT_LIGHT` in config.js; the uniforms belong to huts.js, which writes
   where each hut stands and which way it faces, and the lamps' colour
   already scaled by the night, so by day the colour is zero and nothing
   below runs.

   It is evaluated per pixel in the material, in the hut's own frame,
   rather than drawn on top. What it replaces was a painted gradient on an
   eighteen-metre quad laid flat at one point of a curved bank: on the convex
   lip a hut stands on, its rim hovered up to a few metres off the snow and
   the glow read as an orange slab across the terrace stilts. In here the
   light lies on whatever surface is drawn, at any range and on any lattice,
   and falls off the way light does, with distance and with the angle it
   arrives at, so it rakes across the snow's relief as well as its slope.

   The windows are apertures. The line from a receiver to the room's lamp
   crosses the glass plane at one point; the lamp's disc, seen from the
   receiver, covers a patch of that plane that grows with the receiver's
   distance, and how much of that patch falls inside the pane is how much of
   the lamp the receiver sees. That one ratio is the penumbra: crisp on the
   terrace boards, soft out on the slope, with nothing blurred. The terrace
   floor and the building's front are the same test against an occluder
   instead of an opening. */
const hutVec3 = (a) => `vec3(${a.map(asFloat).join(', ')})`;
const hutPanes = (list) => list.map((p) => {
  const rect = [p.at[0] - p.size[0] / 2, p.at[1] - p.size[1] / 2,
    p.at[0] + p.size[0] / 2, p.at[1] + p.size[1] / 2];
  // A pane without bars puts its crossing far outside itself
  const bars = p.bars ? p.at : [-99, -99];
  return `n64HutGlass(n64C, n64H, vec4(${rect.map(asFloat).join(', ')}), `
    + `vec2(${bars.map(asFloat).join(', ')}))`;
}).join('\n          + ');
const HUT_RANGE2 = asFloat(HUT_LIGHT.range ** 2);

/* Exported because the snow in the air takes the same light: a flake has no
   face to turn, so a shader that defines N64_HUT_ISO is lit by whatever
   reaches it from either lamp, whichever way it came. */
export const HUT_LIGHT_GLSL = `
uniform vec4 uHutAt[3];
uniform vec2 uHutAxis[3];
uniform vec3 uHutWarm;
// The share of [a - h, a + h] that lies inside [lo, hi]
float n64HutSpan(float a, float h, float lo, float hi) {
  return clamp((min(a + h, hi) - max(a - h, lo)) / (2.0 * h), 0.0, 1.0);
}
float n64HutGlass(vec2 c, float h, vec4 pane, vec2 bars) {
  return n64HutSpan(c.x, h, pane.x, pane.z) * n64HutSpan(c.y, h, pane.y, pane.w)
    * (1.0 - n64HutSpan(c.x, h, bars.x - ${asFloat(HUT_LIGHT.bar / 2)}, bars.x + ${asFloat(HUT_LIGHT.bar / 2)}))
    * (1.0 - n64HutSpan(c.y, h, bars.y - ${asFloat(HUT_LIGHT.bar / 2)}, bars.y + ${asFloat(HUT_LIGHT.bar / 2)}));
}
// How much of a lamp the terrace floor leaves a receiver underneath it
float n64HutTerrace(vec3 p, vec3 lamp, float r) {
  if (p.y > ${asFloat(HUT_LIGHT.terrace.top - 0.03)}) return 1.0;
  float t = (${asFloat(HUT_LIGHT.terrace.top)} - p.y) / (lamp.y - p.y);
  vec2 c = mix(p.xz, lamp.xz, t);
  float h = max(r * t, 0.002);
  return 1.0
    - n64HutSpan(c.x, h, ${asFloat(HUT_LIGHT.terrace.x[0])}, ${asFloat(HUT_LIGHT.terrace.x[1])})
    * n64HutSpan(c.y, h, ${asFloat(HUT_LIGHT.terrace.z[0])}, ${asFloat(HUT_LIGHT.terrace.z[1])});
}
// The irradiance on a receiver at cameraPosition + viewWorld, facing nW
vec3 n64HutLightAt(vec3 viewWorld, vec3 nW) {
  const vec3 room = ${hutVec3(HUT_LIGHT.room.at)};
  const vec3 lantern = ${hutVec3(HUT_LIGHT.lantern.at)};
  float e = 0.0;
  for (int i = 0; i < 3; i++) {
    if (uHutAt[i].w <= 0.0) continue;
    vec3 d = (cameraPosition - uHutAt[i].xyz) + viewWorld;
    float r2 = dot(d.xz, d.xz);
    if (r2 > ${HUT_RANGE2}) continue;
    vec2 ax = uHutAxis[i];
    vec3 p = vec3(ax.x * d.x - ax.y * d.z, d.y, ax.y * d.x + ax.x * d.z);
    vec3 n = vec3(ax.x * nW.x - ax.y * nW.z, nW.y, ax.y * nW.x + ax.x * nW.z);
    float fade = r2 / ${HUT_RANGE2};
    fade = 1.0 - fade * fade;
    fade *= fade;

    vec3 toRoom = room - p;
#ifdef N64_HUT_ISO
    float roomNL = length(toRoom);
#else
    float roomNL = dot(n, toRoom);
#endif
    if (roomNL > 0.0) {
      float glass = 0.0;
      float dp = ${asFloat(HUT_LIGHT.front)} - p.z;
      if (dp > 0.0) {
        float t = dp / (dp + ${asFloat(HUT_LIGHT.room.at[2] - HUT_LIGHT.front)});
        vec2 n64C = mix(p.xy, room.xy, t);
        float n64H = max(${asFloat(HUT_LIGHT.room.radius)} * t, 0.002);
        glass += ${hutPanes(HUT_LIGHT.glass.front)};
      }
      float ds = p.x - ${asFloat(HUT_LIGHT.side)};
      if (ds > 0.0) {
        float t = ds / (ds + ${asFloat(HUT_LIGHT.side - HUT_LIGHT.room.at[0])});
        vec2 n64C = mix(p.zy, room.zy, t);
        float n64H = max(${asFloat(HUT_LIGHT.room.radius)} * t, 0.002);
        glass += ${hutPanes(HUT_LIGHT.glass.side)};
      }
      if (glass > 0.0) {
        float d2 = dot(toRoom, toRoom);
        e += ${asFloat(HUT_LIGHT.room.intensity)} * glass
          * n64HutTerrace(p, room, ${asFloat(HUT_LIGHT.room.radius)})
          * roomNL * inversesqrt(d2) / d2 * fade;
      }
    }

    vec3 toLamp = lantern - p;
#ifdef N64_HUT_ISO
    float lampNL = length(toLamp);
#else
    float lampNL = dot(n, toLamp);
#endif
    if (lampNL > 0.0) {
      float vis = n64HutTerrace(p, lantern, ${asFloat(HUT_LIGHT.lantern.radius)});
      float dz = p.z - ${asFloat(HUT_LIGHT.body.front)};
      if (dz > 0.0) {
        float t = dz / (dz + ${asFloat(HUT_LIGHT.body.front - HUT_LIGHT.lantern.at[2])});
        vis *= 1.0 - n64HutSpan(mix(p.x, lantern.x, t),
          max(${asFloat(HUT_LIGHT.lantern.radius)} * t, 0.002),
          ${asFloat(HUT_LIGHT.body.x[0])}, ${asFloat(HUT_LIGHT.body.x[1])});
      }
      float d2 = max(dot(toLamp, toLamp), 0.04);
      e += ${asFloat(HUT_LIGHT.lantern.intensity)} * vis
        * lampNL * inversesqrt(d2) / d2 * fade;
    }
  }
  return e * uHutWarm;
}
vec3 n64HutLight(vec3 viewWorld, vec3 nW) { return n64HutLightAt(viewWorld, nW); }
vec3 n64HutLight(vec3 view, vec3 nW, vec3 viewWorld) { return n64HutLightAt(viewWorld, nW); }
`;

const FRAG_HUT_LIGHT = `
  if (uHutWarm.r > 0.0) {
    reflectedLight.directDiffuse += diffuseColor.rgb * RECIPROCAL_PI
      * n64HutLight(vN64View, inverseTransformDirection(normal, viewMatrix), n64WorldOff);
  }`;

/* Recover the light-loop shadow before adding the snow response. */
function lightPatch(sheen) {
  return FRAG_SUN
    + (sheen ? FRAG_RECOVER : '')
    + (sheen ? FRAG_SHADE_TINT : '')
    + (sheen ? FRAG_PACK : '')
    + (sheen ? FRAG_SHEEN : '')
    + FRAG_SUN_END;
}

/* The view-space position multiplied on the *right* by the view rotation,
   which is the transpose and therefore the inverse — the world direction the
   camera is looking along to reach this fragment. Done this way rather than
   by carrying a world position because a world position has to know about
   instancing, batching and skinning, and a view position does not: three has
   already applied all three by the time `mvPosition` exists. */
/* …and `uFogPull`, which is the one thing in this block that is a correction
   rather than a model.

   Aerial perspective is `mix(surface, sky, f)` with one `f` for everything at
   a range, and that is what this does. It is also why a snowfield and a
   conifer at the same four hundred metres do not vanish together. Snow is
   already the colour of the haze, so it stops being distinguishable from the
   sky at about f = 0.5; a dark crown needs f near 0.95 before it does. The
   result was a mountain whose ground had dissolved out from under a forest
   that had not, and a stand on a bank two hundred metres off read as trees
   hanging in mid-air. It was measured before it was fixed — the trees are on
   the drawn surface to within a metre at every range — so this was never a
   placement bug and no amount of moving geometry was going to help.

   The correction is one number per material: how much further away this
   surface should pretend to be when it asks the curtain how faded it is.
   Multiplying the *distance* rather than the fog factor matters, because it
   slides the curtain nearer without changing its shape — a tree at two
   hundred and fifty metres is then fogged exactly as the ground at four
   hundred and fifty is, and the treeline goes into the weather with the hill
   it is standing on instead of surviving it. Everything defaults to 1 and is
   therefore untouched. */
const FRAG_FOG = `
  {
    float n64Dist = n64ViewDist;
    // See FOG_CURVE_GLSL for the shape, and for why it is shared.
    float n64Clear = n64ClearAir(uSnowFresh);
    float n64Fog = n64FogCurve(n64Dist * uFogPull, uFogNear, uFogFar, n64Clear);
    /* Valley mist: the fog's height term. The radial curtain treats a hollow
       and a crest at the same range identically, which discards the one
       depth cue this terrain is actually made of. The mist is a bank with a
       floor: density falls exponentially with height above it, so gullies
       and the corridor's dish fill with haze while every knoll and ridge
       crest punches clear. The distance ramp is what keeps it out of the
       rider's own snow — mist two metres of path away is no mist at all. */
    vec3 n64Dir = n64WorldOff * (1.0 / max(n64Dist, 1e-4));
    // n64:stream
    if (uMistLevel > 0.002) {
      float n64H = max(cameraPosition.y + n64Dir.y * n64Dist - uMistFloor, 0.0);
      float n64Mist = uMistLevel * exp(n64H * -${asFloat(MIST.scale)})
        * smoothstep(30.0, 150.0, n64Dist);
      /* Mist is water, not sky: it blends towards the flat haze stop, never
         the directional gradient. Routed through the sun's amber lobe it
         painted every shaded mid-field slope mud-brown at golden hour. The
         (1 − fog) keeps the two curtains from double-counting where the
         radial one has already taken over. */
      gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyHaze, n64Mist * (1.0 - n64Fog));
    }
    /* Most of the frame is snow well inside the curtain, and it was paying
       for the full sky evaluation — gradient, sun lobe and three octaves of
       cloud deck — to be multiplied by zero. Fog is monotonic in depth, so
       the branch is coherent across a warp and near fragments simply leave. */
    /* THE AIR IS BLUE BEFORE IT IS WHITE.

       One fog factor for all three channels is a grey scattering medium,
       which is what a storm is and what clear mountain air is not. Clear air
       scatters short wavelengths several times more strongly than long ones,
       so a dark forest or a rock band two hundred metres off does not simply
       pale towards the haze — it goes blue first, and only then dissolves.
       That shift is the oldest depth cue a landscape painter has, and the
       single mix made every distant tree the same milky grey whatever the
       sky was doing.

       So in clear weather the blue channel is given a head start on the
       curtain and the red channel a late one: the same smoothstep, raised to
       slightly different powers per channel. Every channel is still exactly
       0 at the near edge and exactly 1 at the far one, which is the property
       everything else depends on — the terrain's fully fogged early exit,
       the seam against the painted massifs, and the sky it all ends in are
       untouched. Falling snow scatters every wavelength alike, so the storm
       dial takes the whole effect away; a whiteout is grey on purpose.
       Snow is already nearly the colour of the haze, so almost all of the
       change lands where it belongs: on dark things at range.

       Lightly, though: conifers are close to black, so the head start is all
       the colour they have out there, and at more than twice this the far
       stands were violet against neutral snow and rock.

       The branch tests the blue factor, the largest of the three, or the
       nearest band of it would switch on with a step. */
    float n64Air = 0.12 * n64Clear;
    vec3 n64FogRgb = pow(vec3(n64Fog),
      vec3(1.0 + n64Air, 1.0 + n64Air * 0.25, 1.0 - n64Air));
    if (n64FogRgb.b > 0.003) {
      gl_FragColor.rgb = mix(gl_FragColor.rgb, n64Sky(n64Dir), n64FogRgb);
    }
  }`;

/* THE FAR EDGE OF THE FOREST IS NEVER SEEN ARRIVING.

   Everything standing on the mountain is streamed in forty-metre bands, and
   a band is placed whole: thirty-odd trees, their saplings, rocks and deadwood
   appear in one frame at the far edge of the window. On a clear day that edge
   is inside the visible range — the curtain is only four-fifths of the way in
   there — so every band boundary the rider crossed put a new strip of forest
   on the horizon in a single frame, which is the definition of a pop.

   So every streamed prop is dissolved into the backdrop over the last stretch
   before the edge, exactly as the fog would dissolve it, and is completely
   gone by the edge itself. `uStreamEdge.x` is the world z at which the fade is
   complete and `.y` is how long it is; `props.js` moves the edge continuously
   with the rider rather than a band at a time, so the fade itself never steps
   either. Only props ask for it (`opts.streamFade`): the ground and the huts
   are generated past the curtain already. */
const FRAG_STREAM = `
    {
      float n64StreamZ = cameraPosition.z + n64Dir.z * n64Dist;
      n64Fog = max(n64Fog,
        1.0 - smoothstep(0.0, uStreamEdge.y, n64StreamZ - uStreamEdge.x));
    }`;

/* Camera collision can put the lens inside a conifer even after the boom has
   shortened as far as composition allows. Fade only the geometry inside a
   small sphere around the lens, and whatever stands on the line of sight to
   the rider; AlphaHash turns fractional coverage into stable, depth-writing
   screen-door transparency without the sorting errors blended instanced
   trees would introduce.

   The sphere used to be the whole rule, and 6.5 m across, which is further
   than the rider stands from the lens (about 5.5 m on the chase boom). So
   everything beside the rider was being dissolved: a knee-high juniper four
   metres off, which the camera looks over, drew as a patch of static, and so
   did the trunks along the run's edge. Without a temporal filter to average
   it, a screen door half open is noise. Now the sphere is three metres, the
   lens's own space, and the rider is kept clear by a capsule round the
   sightline (`uFocusView`, the rider's chest in view space): anything on it
   short of the rider dissolves, and anything more than 1.7 m off it is
   left alone. The capsule lets go over the last stretch before the rider, so
   nothing at the rider's own depth is cut.

   The fade is taken in the hash test itself, not into the alpha before it.
   It used to be multiplied in at the alpha map, ahead of the alpha test, and
   the foliage materials run that test as alpha-to-coverage, which sharpens
   alpha to nothing or everything at `alphaTest` before the hash ever sees
   it. So on every spruce and sapling there was no screen door: the fade was
   a hard clip where it crossed 0.36, a sphere about four metres round the
   lens that cut boughs and trunks off in one frame as the camera came
   through a crown, which is the pop the dither exists to prevent. The alpha
   test now judges the texture's coverage alone and the hash dithers the
   fade on top of it.

   And the hash that fade is paid for only runs where the fade exists.

   `alphaHash` is switched on for every prop material that asks for the
   camera fade, which is all five of them — the forest, the low flora, the
   stone, the alpine timber and the spruce cards, i.e. the highest-overdraw
   surfaces in the scene. Three's chunk is not cheap: eight sines, screen
   derivatives of a vec3, two lengths and a handful of log2/exp2 per
   fragment. And outside the sphere and the capsule it cannot do anything at
   all — the fade is exactly 1.0 there, so an opaque prop's faded alpha is
   1.0 and the threshold, which lives below 1, can never cut it.

   The guard is on the fade rather than on alpha because it has to be
   quad-coherent: `getAlphaHashThreshold` takes derivatives, and branching
   on a per-pixel alpha would leave them undefined on exactly the spruce
   cards this most needs to be correct on. At the boundary itself the fade
   has already reached 1, so a quad that straddles it discards nothing
   either way.

   One honest consequence beyond the saving: the alpha-tested cards stop
   being stochastically dithered at range. Where the fade acts the screen
   door is unchanged, which is what stops the documented hard pop; elsewhere
   their partial-coverage edges now resolve against `alphaTest` alone —
   the same rule their depth material already uses — so distant foliage
   holds still instead of shimmering. */
const FRAG_ALPHA_HASH = `
#ifdef USE_ALPHAHASH
  {
    float n64Along = dot( vN64View, uFocusView )
      / max( dot( uFocusView, uFocusView ), 1e-4 );
    float n64Off = length( vN64View - uFocusView * clamp( n64Along, 0.0, 1.0 ) );
    float n64Keep = min( smoothstep( 1.0, 3.0, length( vN64View ) ),
      mix( smoothstep( 0.7, 1.7, n64Off ), 1.0, smoothstep( 0.75, 0.92, n64Along ) ) );
    if ( n64Keep < 1.0
      && diffuseColor.a * n64Keep < getAlphaHashThreshold( vPosition ) ) discard;
  }
#endif`;

/* THE MOUNTAIN'S SHADOW, on everything that is standing in it.

   `terrain.js` marches the sun's horizon over the height field and keeps the
   answer. Until this existed the ground was the only thing that could read it
   — nothing else has a vertex of the mountain to hang it off — and so nothing
   else was shadowed by the mountain at all: the depth map holds only the
   things that genuinely move through the light, so a tree at the foot of the
   containment wall stood in full sun inside the bar the wall was laying
   across the piste. Two things in the same picture disagreeing about whether
   the sun is out is a worse artifact than either of them being wrong alone.

   The field is a world-aligned torus, not a camera-aligned window. World XZ
   modulo 480 m is its complete address; `terrain.js` keeps the five-by-five
   tile slots surrounding the rider populated and replaces a slot only while
   that world tile is still beyond the 156 m live radius. Re-anchoring the
   render mesh changes no coordinate and no visible texel, so there is no
   shadow-cascade ring to fade or background publication to disguise.

   The ground reads this too, and no longer its own per-vertex copy. That copy
   was free and it was wrong: it was fixed at the moment the field was
   committed while the vertices carrying it were still gliding through the
   morph that follows a re-anchor, so the shading and the surface slid at
   different speeds and a soft edge swept over the piste every few seconds.
   Anchored in world space and sampled per fragment, it stays put.

   AND IT IS NOT A FLAT LOOKUP. The field is a fact about the *snow*, and the
   thing reading it may be twenty metres above the snow: a spruce crown or a
   rider at the top of a jump can see over the knoll that is shadowing the
   ground they are standing on, which is the one thing the depth map got right
   for free by testing each receiver where it actually was. So the field is
   measured twice — R is the horizon slope on the snow and G the horizon
   fourteen metres over it. A separate one-channel plate carries ground height,
   so a fragment can work out how far above it stands and read between the two.
   On the ground that is exactly R, so the snow and the spruce rooted in it are
   reading one number and not two.

   It multiplies the direct light only. The sky fill still reaches a shaded
   hollow, which is what makes snow in shade blue rather than black, and it
   is the same split a real cast shadow makes. And it sits at
   `lights_fragment_maps` — between the direct accumulation and the indirect
   one — so the snow response's recovered shadow term downstream sees it and
   takes the reflected sun out of the same shade.

   The world position is rebuilt from the view varying rather than carried as
   a second one, for the reason given beside the fog: a view position has
   already been through instancing, batching and skinning and a world one has
   not. */
// Cloud mip selection also needs the neighbours that terrain fog can skip.
/* `n64SunVis` is declared here, at the top of main, because two kinds of
   light arrive *after* the light loop and both of them used to ignore the
   mountain's shadow entirely: the rider's lacquer and fabric highlights and
   the sun leaking through a spruce crown. Both are the sun, so both have to
   go out when the wall or a cloud takes the sun off the ground they are on.
   FRAG_SHADE below writes the product of the horizon and cloud terms into it
   as it applies them; a material without the shade patch keeps the 1.0 and
   is exactly what it was. The define is how a material's own hook can ask
   whether the value exists without having to know how it was compiled. */
const FRAG_SHADE_GRADIENTS = `
    #define N64_SUN_VIS
    float n64SunVis = 1.0;
    vec3 n64ShadeW = cameraPosition + n64WorldOff;
    vec2 n64CloudWorld = n64ShadeW.xz
      + uSunDir.xz * (95.0 / max(uSunDir.y, 0.16));
    vec2 n64CloudUv = n64CloudWorld * (1.0 / 560.0) - uCloudShadowOffset;
    vec2 n64CloudDx = dFdx(n64CloudUv);
    vec2 n64CloudDy = dFdy(n64CloudUv);
`;

const FRAG_SHADE = `#include <lights_fragment_maps>
  if (uShadeLevel > 0.002) {
    float n64ShadeIn = 1.0 - smoothstep(
      ${asFloat(SHADE_RADIUS * 0.82)}, ${asFloat(SHADE_RADIUS)},
      length(n64ShadeW.xz - cameraPosition.xz));
    // The horizon field has no influence beyond its resident radius. Keep
    // cloud shade global, but avoid three atlas reads once this fade is zero.
    if (n64ShadeIn > 0.0) {
      /* World modulo is the torus address. It has no camera/anchor uniform and
         therefore cannot slide when the render mesh re-centres. A one-texel
         gutter around each direction layer makes the spatial seam filter into
         its own opposite edge instead of into the neighbouring bearing. */
      vec2 n64ShadeUv = fract(n64ShadeW.xz
        / vec2(${asFloat(SHADE_PAGE_SPAN_X)}, ${asFloat(SHADE_PAGE_SPAN_Z)}));
      float n64ShadeLo = floor(uShadeSlice);
      float n64ShadeHi = min(n64ShadeLo + 1.0, ${asFloat(SHADE_DIRECTIONS - 1)});
      /* Smoothed, because what the two slices hold is a max-slope horizon,
         not a shadow mask: blended linearly the result is continuous but its
         derivative kinks at every slice boundary, and with the sun crossing
         one slice in a couple of game minutes the terrain shadow edge
         ratcheted with a visible hitch at each crossing. */
      float n64ShadeBearing = fract(uShadeSlice);
      n64ShadeBearing = n64ShadeBearing * n64ShadeBearing * (3.0 - 2.0 * n64ShadeBearing);
      vec2 n64ShadeLayerLo = vec2(
        mod(n64ShadeLo, ${asFloat(SHADE_DIRECTION_COLS)}),
        floor(n64ShadeLo / ${asFloat(SHADE_DIRECTION_COLS)}));
      vec2 n64ShadeLayerHi = vec2(
        mod(n64ShadeHi, ${asFloat(SHADE_DIRECTION_COLS)}),
        floor(n64ShadeHi / ${asFloat(SHADE_DIRECTION_COLS)}));
      vec2 n64ShadeLayerSize = vec2(
        ${asFloat(SHADE_LAYER_SAMPLES_X)}, ${asFloat(SHADE_LAYER_SAMPLES_Z)});
      vec2 n64ShadePage = vec2(
        ${asFloat(SHADE_PAGE_SAMPLES_X)}, ${asFloat(SHADE_PAGE_SAMPLES_Z)});
      vec2 n64ShadeAtlasLo = (
        n64ShadeLayerLo * n64ShadeLayerSize
        + vec2(1.0) + n64ShadeUv * n64ShadePage)
        / vec2(${asFloat(SHADE_ATLAS_WIDTH)}, ${asFloat(SHADE_ATLAS_HEIGHT)});
      vec2 n64ShadeAtlasHi = (
        n64ShadeLayerHi * n64ShadeLayerSize
        + vec2(1.0) + n64ShadeUv * n64ShadePage)
        / vec2(${asFloat(SHADE_ATLAS_WIDTH)}, ${asFloat(SHADE_ATLAS_HEIGHT)});
      // The horizon and height atlases have one mip level; keep their linear
      // filtering without asking skipped fragments for implicit derivatives.
      vec2 n64ShadeH = mix(
        texture2DLodEXT(uShadeMap, n64ShadeAtlasLo, 0.0).rg,
        texture2DLodEXT(uShadeMap, n64ShadeAtlasHi, 0.0).rg, n64ShadeBearing);
      float n64ShadeGround = n64ShadeW.z * ${asFloat(SHADE_GRADE)}
        + texture2DLodEXT(uShadeHeightMap, n64ShadeUv, 0.0).r;
      float n64SunSlope = uSunDir.y / max(length(uSunDir.xz), 0.001);

      float n64ShadeUp = clamp(
        (n64ShadeW.y - n64ShadeGround) * ${asFloat(1 / SHADE_RAISE)},
        0.0, 1.0);
      /* A real penumbra belongs to the sun's angular disc, not to whichever
         blocker happened to win one sampled bearing. Constant angular width
         avoids invented wide edges when the winner changes between directions. */
      float n64ShadeGroundLit = smoothstep(
        n64ShadeH.x - ${asFloat(SHADE_SOFTNESS)},
        n64ShadeH.x + ${asFloat(SHADE_SOFTNESS)}, n64SunSlope);
      float n64ShadeRaisedLit = smoothstep(
        n64ShadeH.y - ${asFloat(SHADE_SOFTNESS)},
        n64ShadeH.y + ${asFloat(SHADE_SOFTNESS)}, n64SunSlope);
      float n64ShadeAmount = 1.0 - mix(
        n64ShadeGroundLit, n64ShadeRaisedLit, n64ShadeUp);
      reflectedLight.directDiffuse *= 1.0
        - n64ShadeAmount * n64ShadeIn * uShadeLevel;
      n64SunVis = 1.0 - n64ShadeAmount * n64ShadeIn * uShadeLevel;
    }

    /* CLOUD SHADOWS, projected over the mountain rather than painted into the
       sky. The deck already has an amount and a wind; this is its consequence
       on the snow. One pre-baked, seamless low-frequency field keeps the cost
       to a single filtered texture read on lit fragments, while the broad
       threshold makes hundred-metre pools of shade with cloud-soft edges.

       The field moves downwind in world space. The lookup walks from each
       receiver towards the sun to find the cloud cell on that ray, so a low
       key casts its pool farther across the slope. Direct light alone is
       modulated: the blue sky fill still reaches the ground, which is why a
       cloud shadow on snow is blue rather than grey-black. */
    if (uCloud > 0.035 && uSunLevel > 0.035) {
      float n64CloudField = texture2DGradEXT(uCloudShadowMap, n64CloudUv,
        n64CloudDx, n64CloudDy).r;
      float n64CloudCover = smoothstep(
        0.52 - uCloud * 0.18,
        0.72 - uCloud * 0.14,
        n64CloudField);
      float n64CloudShade = n64CloudCover * uCloud
        * mix(0.18, 0.50, uCloud) * uShadeLevel;
      reflectedLight.directDiffuse *= 1.0 - n64CloudShade;
      n64SunVis *= 1.0 - n64CloudShade;
    }
  }
  /* THE RIDER'S OWN SHADOW, redrawn every frame in a small map of its own —
     see riderShadow.js. Looked up from the fragment's offset from the camera
     (the matrix carries the camera's position), pushed a centimetre and a
     half off the surface along its normal against acne, and filtered over
     nine taps a texel and a half apart, which is a penumbra of about two
     centimetres: what the sun's half degree gives a body a metre over the
     snow. Taken off the direct light like the sun's own map, and off the
     sun's visibility so the snow's reflected sun goes with it. */
  if (uRiderShadowLevel > 0.001) {
    vec3 n64FocusDelta = vN64View - uFocusView;
    if (dot(uFocusView, uFocusView) >= 1e6 || dot(n64FocusDelta, n64FocusDelta) < 3600.0) {
      vec3 n64RiderS = (uRiderShadowMatrix * vec4(n64WorldOff
        + inverseTransformDirection(normal, viewMatrix) * 0.015, 1.0)).xyz;
      if (n64RiderS.x > 0.0 && n64RiderS.x < 1.0
        && n64RiderS.y > 0.0 && n64RiderS.y < 1.0 && n64RiderS.z < 1.0) {
        float n64RiderLit = 0.0;
        for (int i = -1; i <= 1; i++) {
          for (int j = -1; j <= 1; j++) {
            n64RiderLit += step(n64RiderS.z - 0.00015, texture2DLodEXT(uRiderShadowMap,
              n64RiderS.xy + vec2(float(i), float(j)) * ${asFloat(1.5 / RIDER_SHADOW_SIZE)}, 0.0).r);
          }
        }
        float n64RiderK = 1.0 - (1.0 - n64RiderLit / 9.0) * uRiderShadowLevel;
        reflectedLight.directDiffuse *= n64RiderK;
        n64SunVis *= n64RiderK;
      }
    }
  }`;

const SHADE_ANCHOR = '#include <lights_fragment_maps>';
const LIGHT_ANCHOR = '#include <lights_fragment_end>';
// The line after the light loop's last include, in every lit material
const HUT_ANCHOR = '#include <aomap_fragment>';
const GRADIENT_ANCHOR = '#include <clipping_planes_fragment>';
const FOG_ANCHOR = '#include <fog_fragment>';
const HASH_ANCHOR = '#include <alphahash_fragment>';

export function createShading(THREE) {
  /* The shared block. Every patched material is handed *these* objects rather
     than copies of them, so one write per frame in `update` moves the fog, the
     sky and the sun on the whole mountain at once — terrain, trees, animals,
     huts, the lift and the rider, in six modules that know nothing about
     each other. It is the only reason a day/night cycle over this many
     materials costs nothing. */
  const sunDir = new THREE.Vector3(0, 0.4, -1).normalize();
  const neutralShade = new THREE.DataTexture(
    new Uint8Array([0, 0]), 1, 1, THREE.RGFormat,
    THREE.UnsignedByteType,
  );
  neutralShade.colorSpace = THREE.NoColorSpace;
  neutralShade.needsUpdate = true;
  const neutralShadeHeight = new THREE.DataTexture(
    new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType,
  );
  neutralShadeHeight.colorSpace = THREE.NoColorSpace;
  neutralShadeHeight.needsUpdate = true;
  const neutralCanopy = new THREE.DataTexture(
    new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType,
  );
  neutralCanopy.colorSpace = THREE.NoColorSpace;
  neutralCanopy.needsUpdate = true;
  const uniforms = {
    uSkyZenith: { value: new THREE.Color('#07297a') },
    uSkyMid: { value: new THREE.Color('#2f79d6') },
    uSkyHorizon: { value: new THREE.Color('#e4eefb') },
    uSkyHaze: { value: new THREE.Color('#e3ecf6') },
    uSkyGlow: { value: new THREE.Color('#ffeccc') },
    uSunDir: { value: sunDir },
    uSunView: { value: new THREE.Vector3(0, 0.4, -1).normalize() },
    /* The key light, split into a hue and a level, with the split made at the
       *brightest channel* rather than at the luminance. Multiplied back
       together they are exactly what three hands its own light loop —
       `key.color · key.intensity` — so the sheen is lit by the same lamp the
       diffuse is. Splitting at the luminance would have been the obvious
       move and is a trap: an amber key normalised that way comes out with a
       red channel above two, which makes a dusk reflection turn scarlet.
       Capped
       at the brightest channel, the tint is a colour in the ordinary sense —
       nothing in it is over one, and it is safe anywhere. */
    uSunTint: { value: new THREE.Color('#ffffff') },
    uSunLevel: { value: 1 },
    uGlowStrength: { value: 1 },
    uFogNear: { value: RENDER.fogNear },
    uFogFar: { value: RENDER.fogFar },
    uMistFloor: { value: -1e5 },
    uMistLevel: { value: 0 },
    uSnowFresh: { value: 0 },
    // How much of the sky the deck covers, which the cloud shadow follows.
    uCloud: { value: 0 },
    // The dome as drawn, which `n64Sky` reads; main.js hands over sky.js's.
    uSkyProbe: { value: null },
    uProbeWindow: { value: new THREE.Vector4(0.5, 1, 0, 1) },
    uCloudShadowMap: { value: createCloudShadowTexture(THREE) },
    uCloudShadowOffset: { value: new THREE.Vector2() },
    /* The mountain's own shadow — see `FRAG_SHADE`. `terrain.js` owns one
       world-fixed toroidal horizon atlas, its ground-height plate and the
       continuously interpolated bearing. Neutral one-pixel inputs keep
       materials compiled before the opening precompute safely unshadowed. */
    uShadeMap: { value: neutralShade },
    uShadeHeightMap: { value: neutralShadeHeight },
    uShadeSlice: { value: 0 },
    uShadeLevel: { value: 0 },
    // The camera's XZ modulo the glint period — see FRAG_SHEEN_GRADIENTS.
    uCamWrap: { value: new THREE.Vector2() },
    /* The forest's occlusion of the sky over the snow — canopy.js owns both.
       The neutral pixel is zero occlusion, so the ground is exactly what it
       was until the first field is drawn. */
    uCanopyMap: { value: neutralCanopy },
    uCanopyWin: { value: new THREE.Vector4(0, 0, 1 / 256, 0) },
    /* Where streamed props finish dissolving (world z) and over how many
       metres — see FRAG_STREAM. Parked far downhill until `props.js` writes
       it, so nothing is faded before the forest exists. */
    uStreamEdge: { value: new THREE.Vector2(-1e7, 100) },
    // The rider's chest in view space, for the camera fade's sightline. Far
    // down the lens until the first frame says otherwise.
    uFocusView: { value: new THREE.Vector3(0, 0, -1e4) },
    /* The rider's own shadow — see riderShadow.js, which owns all three.
       Off until it has drawn one. */
    uRiderShadowMap: { value: neutralCanopy },
    uRiderShadowMatrix: { value: new THREE.Matrix4() },
    uRiderShadowLevel: { value: 0 },
    /* The huts' light — see FRAG_HUT_LIGHT. `huts.js` owns all three: each
       standing hut's place (w is 1 while the slot holds a hut; one slot
       for each of the HUTS.live it keeps standing) and the cosine and sine
       of its yaw, and the lamps' colour scaled by the night. Black until
       then, so nothing is lit by a hut by day. */
    uHutAt: { value: [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0, 0)) },
    uHutAxis: { value: [0, 1, 2].map(() => new THREE.Vector2(1, 0)) },
    uHutWarm: { value: new THREE.Color(0, 0, 0) },
  };

  const viewInv = new THREE.Matrix4();
  const flashWhite = new THREE.Color(1, 1, 1);

  /* Patch one material.

     `opts.sheen` controls how much crystalline snow response this surface
     gets, `opts.fog` is false for additive surfaces, `opts.cameraFade`
     reserves a clear bubble around the lens for instanced vegetation, and
     `opts.hutLight` lets the huts' lamps light it.

     `sheen` defaults to nothing, and that is the whole of the policy. Only
     the terrain asks for it. A spruce is not shiny, a hut wall is not shiny,
     and the rider is a matte jacket over a matte pair of trousers — turning
     it on globally would have been one line and would have put a highlight on
     every surface instead of describing the material it belongs to.

     Two things here are less obvious than they look.

     Any `onBeforeCompile` the material already had is called first and its
     edits are kept, which is what lets the terrain retain its generated macro
     albedo and smooth height-field normal before this shared light pass is
     installed.

     And `customProgramCacheKey` is not decoration. Three caches compiled
     programs across materials on a key that, by default, is the *text* of
     `onBeforeCompile` — and every material patched here shares one closure
     with identical text, so without a key of our own the terrain's shader and
     the trees' shader would collide and one of them would silently get the
     other's program. The key carries whatever made this material's source
     different: the patches asked for, and the text of whatever the material
     was already doing to itself. */
  function apply(material, opts = {}) {
    if (material.userData.alpenShading) return material;

    const sheen = opts.sheen === undefined ? 0 : opts.sheen;
    const wantFog = opts.fog !== false;
    const cameraFade = opts.cameraFade === true;
    const canopy = opts.canopy === true;
    const streamFade = opts.streamFade === true;
    const hutLight = opts.hutLight === true;
    // Only the ground opts out, because the ground already has this per
    // vertex. Everything else that has a light loop to patch gets it.
    const wantShade = opts.shade !== false;
    // Keep the snow response live-tunable without recompiling a material.
    // Per-material, and both are live-tunable without a recompile: the value
    // is read every frame and only the *presence* of the patch is in the key.
    const own = {
      uSheen: { value: sheen },
      uFogPull: { value: opts.fogPull === undefined ? 1 : opts.fogPull },
    };

    const prev = material.onBeforeCompile;
    const hadPrev = prev && prev !== THREE.Material.prototype.onBeforeCompile;

    material.onBeforeCompile = (shader, renderer) => {
      if (hadPrev) prev.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms, own);

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${VERT_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>${VERT_VIEW}`);

      let frag = shader.fragmentShader
        .replace('#include <common>',
          `#include <common>${FRAG_PARS}${hutLight ? HUT_LIGHT_GLSL : ''}`);
      if (cameraFade && frag.indexOf(HASH_ANCHOR) !== -1) {
        frag = frag.replace(HASH_ANCHOR, FRAG_ALPHA_HASH);
      }
      const hasClip = frag.indexOf(GRADIENT_ANCHOR) !== -1;
      const useShade = wantShade && frag.indexOf(SHADE_ANCHOR) !== -1;
      const useSheen = sheen > 0 && frag.indexOf(LIGHT_ANCHOR) !== -1;
      const useCanopy = canopy && frag.indexOf(LIGHT_ANCHOR) !== -1;
      const useHut = hutLight && frag.indexOf(HUT_ANCHOR) !== -1;
      const useFog = wantFog && frag.indexOf(FOG_ANCHOR) !== -1;
      if (hasClip && (useShade || useSheen || useCanopy || useHut || useFog)) {
        frag = frag.replace(GRADIENT_ANCHOR,
          `${FRAG_VIEW_CACHE}${useShade ? FRAG_SHADE_GRADIENTS : ''}${useSheen ? FRAG_SHEEN_GRADIENTS : ''}${GRADIENT_ANCHOR}`);
      }
      if (useShade) frag = frag.replace(SHADE_ANCHOR, FRAG_SHADE);
      // After everything that hangs off the end of the light loop: the snow
      // response below, and a material's own patch there, like the rider's
      // rig light. Each of those divides the sun's own shadow back out of the
      // direct light, and a lamp added ahead of them reads as the sun coming
      // out. Spliced in at the loop's end it landed ahead of the rider's.
      if (useHut) {
        frag = frag.replace(HUT_ANCHOR, `${FRAG_HUT_LIGHT}\n${HUT_ANCHOR}`);
      }
      // Only a lit material exposes the light-loop anchor used by the snow
      // response. The custom fog owns Three's fog slot on opaque surfaces.
      if (useSheen) {
        frag = frag.replace(LIGHT_ANCHOR, `${LIGHT_ANCHOR}${lightPatch(true)}`);
      }
      // Inserted second so that it lands first, directly under the anchor
      // and ahead of the snow response — see FRAG_CANOPY for why.
      if (useCanopy) {
        frag = frag.replace(LIGHT_ANCHOR, `${LIGHT_ANCHOR}${FRAG_CANOPY}`);
      }
      if (useFog) {
        frag = frag.replace(FOG_ANCHOR, FRAG_FOG
          .replace('// n64:stream', streamFade ? FRAG_STREAM : ''));
      }
      shader.fragmentShader = frag;
    };

    const key = `alpen|${sheen > 0 ? 'p' : ''}|${wantFog ? 'f' : ''}`
      + `|${cameraFade ? 'c' : ''}|${wantShade ? 's' : ''}|${canopy ? 'o' : ''}|${streamFade ? 'e' : ''}|${hutLight ? 'h' : ''}`
      + `|${hadPrev ? prev.toString() : ''}`;
    material.customProgramCacheKey = () => key;

    // Three contributes nothing to the fog now; the include it would have
    // filled is where ours goes instead, and the varying it would have added
    // is one this does not need
    material.fog = false;
    if (cameraFade) material.alphaHash = true;
    material.userData.alpenShading = own;
    material.needsUpdate = true;
    return material;
  }

  /* Once a frame, after the camera has been moved and before anything is
     drawn with it.

     The sun is rebuilt from the weather's two angles rather than borrowed
     from `sky.js`, which looks like duplication and is not: both are pure
     functions of `azimuth` and `elevation`, so there is nothing for them to
     drift apart on. Borrowing would have meant this module holding a
     reference to the sky, and the sky is the one thing on the mountain that
     is drawn without any of this.

     `uSunView` is the only thing here that needs the camera. The snow response
     compares the sun against Three's own view-space normal, so it remains in
     agreement with each material's diffuse lighting and shadowing. */
  let mistFloor = Number.NaN;

  function update(w, camera, dt = 0, groundY = Number.NaN, focus = null) {
    uniforms.uSkyZenith.value.copy(w.zenith);
    uniforms.uSkyMid.value.copy(w.mid);
    uniforms.uSkyHorizon.value.copy(w.horizon);
    uniforms.uSkyHaze.value.copy(w.haze);
    uniforms.uSkyGlow.value.copy(w.glow);
    /* A lightning flash lights the dome, and the world's fog dissolves into
       that dome — so every stop the dome whitens has to whiten here too.
       This used to touch only the horizon and the haze, and the difference
       was visible exactly where the two skies meet: the strike whitened the
       dome's zenith, mid stop and sun lobe while the fogged ridges kept the
       old colours in theirs, drawing a bright seam along the fog line for
       the length of every strike. Same stops, same 0.8, as `sky.js`. */
    if (w.flash > 0.003) {
      const flashMix = Math.min(1, w.flash) * 0.8;
      uniforms.uSkyZenith.value.lerp(flashWhite, flashMix);
      uniforms.uSkyMid.value.lerp(flashWhite, flashMix);
      uniforms.uSkyHorizon.value.lerp(flashWhite, flashMix);
      uniforms.uSkyHaze.value.lerp(flashWhite, flashMix);
      uniforms.uSkyGlow.value.lerp(flashWhite, flashMix);
    }
    uniforms.uGlowStrength.value = 1 - w.storm * 0.8;
    uniforms.uFogNear.value = w.fogNear;
    uniforms.uFogFar.value = w.fogFar;
    uniforms.uSnowFresh.value = w.storm;
    uniforms.uCloud.value = w.cloud;
    /* The shadow plate's first octave has four cells, while the visible deck
       measures its phase in one-cell units. Deriving the offset from that
       shared phase keeps direction, speed and wrap exact instead of running a
       second wind integrator that can drift away over a long descent. */
    const cloudShadow = uniforms.uCloudShadowOffset.value;
    cloudShadow.x = (-w.cloudX * 0.25) % 1;
    cloudShadow.y = (-w.cloudZ * 0.25) % 1;
    if (cloudShadow.x < 0) cloudShadow.x += 1;
    if (cloudShadow.y < 0) cloudShadow.y += 1;

    /* The mist bank's floor rides a fixed drop under the ground at the
       rider, eased rather than pinned — pinned, it would leap up under a
       jump and drain every hollow the moment the camera rose. Eased, the
       bank keeps sinking with the run and a launch sails out over it. */
    if (Number.isFinite(groundY)) {
      const target = groundY - MIST.drop;
      mistFloor = Number.isNaN(mistFloor) ? target
        : mistFloor + (target - mistFloor) * (1 - Math.exp(-dt * MIST.floorRate));
      uniforms.uMistFloor.value = mistFloor;
    }
    uniforms.uMistLevel.value = (w.mist || 0) * MIST.max;

    /* The lamp, taken apart. `sky.js` sets `key.color` to `w.key` and
       `key.intensity` to `w.keyI` and three multiplies them into one uniform,
       so reading the same two numbers here is not a second opinion about the
       light — it is the same light, arrived at without this module having to
       hold a reference to the sky. The storm is already inside `keyI`, so a
       blizzard takes the sheen down with everything else and no line here has
       to know that a blizzard exists. */
    const peak = Math.max(w.key.r, w.key.g, w.key.b, 1e-4);
    uniforms.uSunTint.value.copy(w.key).multiplyScalar(1 / peak);
    uniforms.uSunLevel.value = w.keyI * peak;

    sunDir.set(
      Math.sin(w.azimuth) * Math.cos(w.elevation),
      Math.sin(w.elevation),
      -Math.cos(w.azimuth) * Math.cos(w.elevation),
    ).normalize();

    // The renderer will do this itself in a moment, but only in a moment, and
    // a sun a frame behind the camera is a whole mountain lit for where the
    // rider used to be
    camera.updateMatrixWorld();
    viewInv.copy(camera.matrixWorld).invert();
    uniforms.uSunView.value.copy(sunDir).transformDirection(viewInv);
    if (focus) {
      uniforms.uFocusView.value.set(focus.x, focus.y + 0.9, focus.z).applyMatrix4(viewInv);
    }
    // Wrapped here, in doubles, so the shader never forms the big number.
    const cam = camera.matrixWorld.elements;
    const wrap64 = (v) => v - Math.floor(v / 64) * 64;
    uniforms.uCamWrap.value.set(wrap64(cam[12]), wrap64(cam[14]));
  }

  function reset() {
    mistFloor = Number.NaN;
  }

  return { uniforms, apply, update, reset };
}
