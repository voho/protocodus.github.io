/* The post stack: everything between the scene and the glass.

   The scene is drawn once into a linear half-float target with its own MSAA
   and a depth texture. From there, per tier:

     high    depth -> half-res GTAO -> blur -> AO + motion blur -> bloom -> composite
     medium                                    motion blur      -> bloom -> composite
     low                                                           bloom -> composite + FXAA

   The composite is the only thing that reaches the canvas: exposure, AgX,
   the grade, grain, dither and the one sRGB encode. A resolution governor
   shrinks the offscreen targets, never the canvas, when the GPU cannot hold
   the frame rate. Adapted from Alpen's retro.js. */

const VERT = /* glsl */`
  in vec3 position;
  out vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Samplers default to lowp, which a phone applies to float depth and colour.
const HEAD = /* glsl */`
  precision highp float;
  precision highp sampler2D;
  in vec2 vUv;
  out vec4 fragColor;
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
`;

/* One NaN or Inf texel in the scene would be spread by the bloom kernels
   into a rectangle and by the motion blur into a streak, so every read of
   scene radiance goes through this. */
const SCENE = /* glsl */`
  uniform sampler2D tColor;
  vec3 sceneColor(vec2 uv) {
    vec3 c = texture(tColor, uv).rgb;
    return any(isnan(c)) || any(isinf(c)) ? vec3(0.0) : max(c, 0.0);
  }
`;

/* Metres along the view axis from a depth-buffer value. uDepth is
   (near, 1 - near / far): written this way the far end loses no more
   precision than the buffer itself has. */
const VIEW_Z = /* glsl */`
  uniform vec2 uDepth;
  float viewZ(float d) { return uDepth.x / (1.0 - d * uDepth.y); }
`;

// Interleaved gradient noise (Jimenez): every 3x3 block holds nine spread-out values.
const IGN = /* glsl */`
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

/* Where a static point of the world was on screen one frame ago, from its
   depth alone: uReproject takes this frame's clip space to the last one's.
   Returns the screen travel in UV, shuttered, eased in outside the rider's
   disc and clamped to the longest streak eight taps can cover.

   The disc is on screen, not in depth: a third of the chase view is ground
   nearer than the rider, and it is that ground, under and beside the bike,
   that streaks hardest in footage at speed. uRider is the disc's centre in
   UV and its radius in UV heights; sharp() is 0 inside it, 1 well clear. */
const VELOCITY = /* glsl */`
  uniform mat4 uReproject;
  uniform float uBlur;
  uniform float uMaxBlur;
  uniform float uAspect;
  uniform vec4 uRider;   // centre (uv), radius, radius where the blur is whole
  float clear(vec2 uv) {
    return smoothstep(uRider.z, uRider.w, length((uv - uRider.xy) * vec2(uAspect, 1.0)));
  }
  vec2 velocity(vec2 uv, float d) {
    vec4 prev = uReproject * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    // Behind last frame's camera: a turn too sharp to mean anything.
    if (prev.w <= 0.0) return vec2(0.0);
    vec2 v = (uv - (prev.xy / prev.w * 0.5 + 0.5)) * uBlur * clear(uv);
    return v * min(1.0, uMaxBlur / max(length(v * vec2(uAspect, 1.0)), 1e-6));
  }
`;

/* Half-resolution view depth for the AO. The farthest of the four, so a
   blade of grass or a spoke a pixel wide is skipped rather than turned into
   a wall that shadows everything behind it. */
const DEPTH_FRAG = HEAD + VIEW_Z + /* glsl */`
  uniform sampler2D tDepth;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy) * 2;
    float d = max(
      max(texelFetch(tDepth, p, 0).r, texelFetch(tDepth, p + ivec2(1, 0), 0).r),
      max(texelFetch(tDepth, p + ivec2(0, 1), 0).r, texelFetch(tDepth, p + ivec2(1, 1), 0).r));
    fragColor = vec4(viewZ(d), 0.0, 0.0, 1.0);
  }
`;

/* Ground-truth ambient occlusion (Jimenez et al. 2016, in the arrangement
   of Intel's XeGTAO): for a few slices through the view vector, find the
   horizon on either side and integrate the visible arc of the cosine lobe
   around the normal. Two slices of four steps a side, rotated per pixel;
   the blur that follows is what makes that few enough.
   Writes (visibility, view depth) so the blur and the upsample read one
   texture. */
const GTAO_FRAG = HEAD + IGN + /* glsl */`
  uniform sampler2D tZ;
  uniform vec2 uSize;
  uniform vec2 uTan;
  uniform vec3 uAo;   // radius (m), power, range (m)

  const float HALF_PI = 1.5707963;

  vec3 viewPos(vec2 px) {
    ivec2 t = clamp(ivec2(px), ivec2(0), ivec2(uSize) - 1);
    float z = texelFetch(tZ, t, 0).r;
    return vec3(((vec2(t) + 0.5) / uSize * 2.0 - 1.0) * uTan * z, -z);
  }

  /* The cosine of one tap's horizon, d being its offset from the pixel.
     Occluders fade out over the outer 61.5% of the radius (XeGTAO's fit),
     and only what stands above the surface's own plane counts: taps are
     snapped to texels, a little off the slice's line, and on ground tilted
     across that line the ground itself would read as a rise. */
  float horizon(vec3 d, vec3 V, vec3 N, float low) {
    float len = max(length(d), 1e-4);
    float w = clamp((uAo.x - len) / (0.615 * uAo.x), 0.0, 1.0)
      * clamp((dot(d, N) / len - 0.02) * 20.0, 0.0, 1.0);
    return mix(low, dot(d, V) / len, w);
  }

  void main() {
    vec2 px = gl_FragCoord.xy;
    vec3 P = viewPos(px);
    float z = -P.z;
    // The radius in pixels of this target.
    float radius = uAo.x * uSize.y / (2.0 * uTan.y * z);
    // Sky, and ground too far for a metre to span two pixels.
    if (z > uAo.z || radius < 2.0) {
      fragColor = vec4(1.0, z, 0.0, 1.0);
      return;
    }
    // Against the lens a metre is half the screen: taps that far apart miss
    // the cache on every fetch and find nothing the near ones did not.
    radius = min(radius, 48.0);

    // The normal from depth, each axis from whichever neighbour lies on the
    // same surface, or a silhouette bends it toward the background.
    vec3 l = viewPos(px - vec2(1.0, 0.0)), r = viewPos(px + vec2(1.0, 0.0));
    vec3 d = viewPos(px - vec2(0.0, 1.0)), u = viewPos(px + vec2(0.0, 1.0));
    // (At the picture's edge the missing neighbour reads as the pixel itself.)
    bool right = px.x < 1.0 || (px.x < uSize.x - 1.0 && abs(r.z - P.z) < abs(P.z - l.z));
    bool up = px.y < 1.0 || (px.y < uSize.y - 1.0 && abs(u.z - P.z) < abs(P.z - d.z));
    vec3 dx = right ? r - P : P - l;
    vec3 dy = up ? u - P : P - d;
    vec3 N = normalize(cross(dx, dy));
    vec3 V = normalize(-P);

    float turn = ign(px);
    float jitter = ign(px.yx + 17.0);
    float visibility = 0.0;
    float open = 0.0;
    for (int slice = 0; slice < 2; slice++) {
      float phi = (float(slice) + turn) * HALF_PI;
      vec2 dir = vec2(cos(phi), sin(phi));
      vec3 ortho = vec3(dir, 0.0) - dot(dir, V.xy) * V;
      vec3 axis = normalize(cross(ortho, V));
      vec3 projN = N - axis * dot(N, axis);
      float projLen = length(projN);
      float cosN = clamp(dot(projN, V) / projLen, 0.0, 1.0);
      float n = sign(dot(ortho, projN)) * acos(cosN);
      // The tangent plane: the lowest either horizon can be.
      float low0 = cos(n + HALF_PI), low1 = cos(n - HALF_PI);
      float hor0 = low0, hor1 = low1;
      for (int i = 0; i < 4; i++) {
        float s = (float(i) + jitter) * 0.25;
        // Quadratic spacing puts the taps where occlusion is strongest;
        // never the pixel itself or the one a previous step read.
        vec2 o = dir * max(s * s * radius, float(i) + 1.0);
        hor0 = max(hor0, horizon(viewPos(px + o) - P, V, N, low0));
        hor1 = max(hor1, horizon(viewPos(px - o) - P, V, N, low1));
      }
      float h0 = n + clamp(-acos(hor1) - n, -HALF_PI, HALF_PI);
      float h1 = n + clamp(acos(hor0) - n, -HALF_PI, HALF_PI);
      visibility += projLen * 0.25 * (2.0 * cosN + 2.0 * (h0 + h1) * sin(n)
        - cos(2.0 * h0 - n) - cos(2.0 * h1 - n));
      open += projLen * (cosN + n * sin(n));
    }
    /* Divided by what the same slices give with nothing in the way, not by
       their number. Two slices sample the cosine lobe of a tilted surface
       unevenly, and open ground seen at a grazing angle, which is most of
       this game, came out anywhere from 0.86 to 1.1 with the rotation. */
    float ao = pow(clamp(visibility / open, 0.0, 1.0), uAo.y);
    fragColor = vec4(mix(ao, 1.0, smoothstep(0.6 * uAo.z, uAo.z, z)), z, 0.0, 1.0);
  }
`;

/* One axis of the blur that hides the AO's per-pixel rotation. A tap counts
   by how close its depth is to where the centre's surface would be at that
   offset, the slope taken from the nearer-lying neighbour: a plain depth
   difference would refuse to blur the trail seen at a grazing angle, which
   is most of the picture. */
const AO_BLUR_FRAG = HEAD + /* glsl */`
  uniform sampler2D tAo;
  uniform vec2 uStep;
  uniform float uRange;

  vec2 weigh(vec2 s, float i, float w, vec2 c, float slope) {
    float tolerance = 0.015 * c.g + 0.5 * abs(slope);
    return vec2(s.r, 1.0) * w * max(0.0, 1.0 - abs(s.g - c.g - slope * i) / tolerance);
  }

  void main() {
    vec2 c = texture(tAo, vUv).rg;
    if (c.g > uRange) {
      fragColor = vec4(c, 0.0, 1.0);
      return;
    }
    vec2 a = texture(tAo, vUv - uStep).rg, b = texture(tAo, vUv + uStep).rg;
    float slope = abs(b.g - c.g) < abs(c.g - a.g) ? b.g - c.g : c.g - a.g;
    vec2 sum = vec2(c.r, 1.0) + weigh(a, -1.0, 0.8, c, slope) + weigh(b, 1.0, 0.8, c, slope);
    sum += weigh(texture(tAo, vUv - 2.0 * uStep).rg, -2.0, 0.41, c, slope);
    sum += weigh(texture(tAo, vUv + 2.0 * uStep).rg, 2.0, 0.41, c, slope);
    sum += weigh(texture(tAo, vUv - 3.0 * uStep).rg, -3.0, 0.135, c, slope);
    sum += weigh(texture(tAo, vUv + 3.0 * uStep).rg, 3.0, 0.135, c, slope);
    fragColor = vec4(sum.x / sum.y, c.g, 0.0, 1.0);
  }
`;

/* The one full-resolution pass between the scene and the composite:
   camera motion blur, then occlusion.

   Blur: eight taps centred on the pixel along its screen velocity. Nothing
   inside the rider's disc is blurred, and taps landing in it count only as
   far as they are clear of it, so the bike and rider stay sharp and never
   smear into the ground around them, without a mask channel.

   Occlusion multiplies the blurred colour by the centre pixel's AO: over
   the length of a streak AO barely changes, and applying it first would
   need a second full-resolution target. */
const APPLY_FRAG = HEAD + SCENE + VIEW_Z + IGN + VELOCITY + /* glsl */`
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  #ifdef AO
    uniform sampler2D tAo;
    uniform vec2 uHalf;
    uniform float uExposure;
    uniform vec4 uAoLight;   // shade luma, sunlit luma, share kept in sunlight, range (m)
  #endif

  void main() {
    float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
    float z = viewZ(d);
    vec3 color = sceneColor(vUv);

    vec2 v = velocity(vUv, d);
    // Under half a pixel of travel the taps would all be this pixel.
    if (length(v * vec2(uAspect, 1.0)) > 0.5 * uTexel.y) {
      float jitter = ign(gl_FragCoord.xy);
      float total = 1.0;
      for (int i = 0; i < 8; i++) {
        vec2 uv = vUv + v * ((float(i) + jitter) / 8.0 - 0.5);
        float w = clear(uv);
        color += sceneColor(uv) * w;
        total += w;
      }
      color /= total;
    }

    #ifdef AO
      if (z < uAoLight.w) {
        vec2 a = texture(tAo, vUv).rg;
        // Where the filtered depth is not this pixel's, the filter has
        // mixed two surfaces: take the half-res texel nearest in depth.
        if (abs(a.g - z) > 0.04 * z) {
          ivec2 base = ivec2(floor(vUv * uHalf - 0.5));
          float best = 1e9;
          for (int i = 0; i < 4; i++) {
            ivec2 t = clamp(base + ivec2(i & 1, i >> 1), ivec2(0), ivec2(uHalf) - 1);
            vec2 s = texelFetch(tAo, t, 0).rg;
            if (abs(s.g - z) < best) {
              best = abs(s.g - z);
              a.r = s.r;
            }
          }
        }
        /* Light bounces out of a crease in the colour of the crease, so a
           bright surface is occluded less than a dark one (Jimenez's
           multi-bounce fit). Albedo is not known here; the pixel's hue at a
           meadow's reflectance stands in for it. */
        float luma = dot(color, LUMA);
        vec3 albedo = clamp(color * (0.3 / max(luma, 1e-4)), 0.0, 1.0);
        vec3 bounced = max(vec3(a.r), ((a.r * (2.0404 * albedo - 0.3324)
          + (0.6417 - 4.7951 * albedo)) * a.r + (2.7552 * albedo + 0.6903)) * a.r);
        // Occlusion is of the sky, not the sun: see RENDER.post.ao.direct.
        float sunlit = smoothstep(uAoLight.x, uAoLight.y, luma * uExposure);
        color *= mix(bounced, vec3(1.0), sunlit * (1.0 - uAoLight.z));
      }
    #endif
    fragColor = vec4(color, 1.0);
  }
`;

/* Bloom, downward: Jimenez's 13-tap filter (five overlapping 2x2 boxes),
   which neither shimmers nor pulses the way a 4-tap box does as a bright
   texel crosses a pixel boundary. There is no threshold: the whole picture
   goes down the chain and comes back as a blur that is mixed in lightly.

   On the first octave each box is weighted by 1 / (1 + luma) (Karis), so a
   single glinting texel is outvoted by its neighbours instead of lighting
   a disc that flickers as the glint comes and goes. */
const BLOOM_DOWN_FRAG = HEAD + SCENE + /* glsl */`
  uniform vec2 uTexel;

  #ifdef KARIS
    vec4 box(vec3 a, vec3 b, vec3 c, vec3 d, float w) {
      vec3 mean = (a + b + c + d) * 0.25;
      return vec4(mean, 1.0) * (w / (1.0 + dot(mean, LUMA)));
    }
  #endif

  void main() {
    vec3 a = sceneColor(vUv + uTexel * vec2(-2.0, 2.0));
    vec3 b = sceneColor(vUv + uTexel * vec2(0.0, 2.0));
    vec3 c = sceneColor(vUv + uTexel * vec2(2.0, 2.0));
    vec3 d = sceneColor(vUv + uTexel * vec2(-2.0, 0.0));
    vec3 e = sceneColor(vUv);
    vec3 f = sceneColor(vUv + uTexel * vec2(2.0, 0.0));
    vec3 g = sceneColor(vUv + uTexel * vec2(-2.0, -2.0));
    vec3 h = sceneColor(vUv + uTexel * vec2(0.0, -2.0));
    vec3 i = sceneColor(vUv + uTexel * vec2(2.0, -2.0));
    vec3 j = sceneColor(vUv + uTexel * vec2(-1.0, 1.0));
    vec3 k = sceneColor(vUv + uTexel * vec2(1.0, 1.0));
    vec3 l = sceneColor(vUv + uTexel * vec2(-1.0, -1.0));
    vec3 m = sceneColor(vUv + uTexel * vec2(1.0, -1.0));
    #ifdef KARIS
      vec4 sum = box(a, b, d, e, 0.125) + box(b, c, e, f, 0.125) + box(d, e, g, h, 0.125)
        + box(e, f, h, i, 0.125) + box(j, k, l, m, 0.5);
      fragColor = vec4(sum.rgb / sum.a, 1.0);
    #else
      fragColor = vec4(e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625
        + (j + k + l + m) * 0.125, 1.0);
    #endif
  }
`;

/* Bloom, upward: a 3x3 tent of the smaller octave, blended over the larger
   by uSpread. A mix, not a sum, so the finished chain holds exactly the
   energy of the picture it was made from. */
const BLOOM_UP_FRAG = HEAD + /* glsl */`
  uniform sampler2D tColor;
  uniform vec2 uTexel;
  uniform float uSpread;
  void main() {
    vec3 c = texture(tColor, vUv).rgb * 4.0;
    c += (texture(tColor, vUv + uTexel * vec2(-1.0, 0.0)).rgb + texture(tColor, vUv + uTexel * vec2(1.0, 0.0)).rgb
      + texture(tColor, vUv + uTexel * vec2(0.0, -1.0)).rgb + texture(tColor, vUv + uTexel * vec2(0.0, 1.0)).rgb) * 2.0;
    c += texture(tColor, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture(tColor, vUv + uTexel * vec2(1.0, -1.0)).rgb
      + texture(tColor, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture(tColor, vUv + uTexel * vec2(1.0, 1.0)).rgb;
    fragColor = vec4(c / 16.0, uSpread);
  }
`;

/* To the canvas. Linear scene radiance in, display sRGB out, encoded here
   and nowhere else: a RawShaderMaterial gets none of three's output chunks,
   so renderer.outputColorSpace cannot encode it a second time.

   AgX as Blender and Filament define it, with three's constants: into a
   Rec.2020-based working space, the inset matrix that pulls saturated
   colours toward grey before they clip, log2 over 16.5 stops around middle
   grey, the sigmoid (the sixth-order fit of the base contrast), then the
   outset and back to linear sRGB.

   AgX alone is flat at both ends: sunlit white paper leaves at 202 and a
   shaded spruce at 1. The grade, where AgX puts a look, lifts both ends on
   luma alone, so a saturated red rises with its luma instead of clipping in
   one channel, and holds AgX's mid grey where it was. Saturation is added in
   the mid tones and highlights only: added in the toe it turns shaded grass
   to neon on black. After the outset, sky blue is turned toward blue and
   saturated, which AgX's inset had pulled to slate.

   Low has no MSAA, so it runs FXAA here: on colours compressed by
   c / (1 + luma) and expanded afterwards, or one glint would own every
   edge it touches. */
const COMPOSITE_FRAG = HEAD + SCENE + /* glsl */`
  uniform sampler2D tBloom;
  uniform vec2 uTexel;
  uniform float uBloom;
  uniform float uExposure;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uFade;
  uniform float uSeed;
  uniform vec3 uGrade;   // toe lift, shoulder lift, saturation
  uniform vec2 uSky;     // saturation, turn toward blue (rad)

  // AgX's sigmoid at 18% grey: the pivot the grade leaves in place.
  const float PIVOT = 0.4967;

  const mat3 SRGB_TO_REC2020 = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956);
  const mat3 REC2020_TO_SRGB = mat3(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
  const mat3 AGX_INSET = mat3(
    0.856627153315983, 0.137318972929847, 0.11189821299995,
    0.0951212405381588, 0.761241990602591, 0.0767994186031903,
    0.0482516061458583, 0.101439036467562, 0.811302368396859);
  const mat3 AGX_OUTSET = mat3(
    1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
    -0.11060664309660323, 1.157823702216272, -0.11060664309660294,
    -0.016493938717834573, -0.016493938717834257, 1.2519364065950405);

  /* Hue is the angle in linear sRGB's opponent plane, where a clear sky
     sits near -144 degrees. Within 15 degrees of that, fading out by 35,
     and only as bright and as grey as sky, the chroma is turned and scaled,
     then the luma put back. Shade under a blue sky has the same hue at a
     third of the luma and keeps its own cast; a blue jersey in the sun is
     already far more saturated and would turn electric. */
  vec3 sky(vec3 c) {
    float y = dot(c, LUMA);
    float saturation = 1.0 - min(c.r, min(c.g, c.b)) / max(max(c.r, max(c.g, c.b)), 1e-6);
    vec2 o = vec2(2.0 * c.r - c.g - c.b, 1.7320508 * (c.g - c.b));
    float w = (1.0 - smoothstep(0.26, 0.61, abs(atan(o.y, o.x) + 2.513)))
      * smoothstep(0.04, 0.08, y) * (1.0 - smoothstep(0.8, 0.95, saturation));
    if (w <= 0.0) return c;
    float t = uSky.y * w;
    o = mat2(cos(t), sin(t), -sin(t), cos(t)) * o * (1.0 + (uSky.x - 1.0) * w);
    vec3 r = (c.r + c.g + c.b) / 3.0 + vec3(o.x / 3.0, o.y / 3.4641016 - o.x / 6.0, -o.y / 3.4641016 - o.x / 6.0);
    return r * (y / max(dot(r, LUMA), 1e-6));
  }

  vec3 agx(vec3 c) {
    c = AGX_INSET * (SRGB_TO_REC2020 * c);
    // log2(0.18) - 10 stops up to log2(0.18) + 6.5.
    c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
    vec3 c2 = c * c, c4 = c2 * c2;
    c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2 + 0.1191 * c - 0.00232;

    c = clamp(c, 0.0, 1.0);
    /* Two bumps on the identity, each flat where it meets the pivot, so the
       curve stays smooth through the mid tones; the shoulder's is also flat
       at white, so the curve never passes 1. */
    float l = max(dot(c, LUMA), 1e-4);
    float below = max(PIVOT - l, 0.0), above = max(l - PIVOT, 0.0);
    float lifted = l + uGrade.x * l * below * below / (PIVOT * PIVOT * PIVOT)
      + uGrade.y * above * above * (1.0 - l) * (1.0 - l) / pow(1.0 - PIVOT, 4.0);
    c *= lifted / l;
    c = lifted + (c - lifted) * mix(1.0, uGrade.z, smoothstep(0.15, 0.5, lifted));

    c = AGX_OUTSET * c;
    c = sky(REC2020_TO_SRGB * pow(max(c, 0.0), vec3(2.2)));
    /* A bright saturated colour leaves sRGB in one channel first. That
       channel is eased toward 1 and the chroma shrunk to match, luma kept,
       so a red highlight goes on whitening instead of flattening at 255. */
    float peak = max(c.r, max(c.g, c.b));
    if (peak > 0.9) {
      float y = dot(c, LUMA);
      float eased = 1.0 - 0.1 * exp((0.9 - peak) * 10.0);
      c = y + (c - y) * max(eased - y, 0.0) / max(peak - y, 1e-4);
    }
    return clamp(c, 0.0, 1.0);
  }

  #ifdef FXAA
    vec3 tap(vec2 uv) {
      vec3 c = sceneColor(uv);
      return c / (1.0 + dot(c, LUMA));
    }
    // Edges are judged the way the eye will see them, roughly: by root luma.
    float edge(vec3 c) { return sqrt(dot(c, LUMA)); }

    /* Lottes' FXAA in its short form: four corners find the edge's
       direction, two then four taps along it replace the pixel. Pixels with
       no edge worth the name are left alone, which keeps the ground's
       texture and saves them the four taps; the reach is half the usual
       eight texels, which rounds the corners of small things less. */
    vec3 antialiased(vec2 uv) {
      vec3 centre = tap(uv);
      float nw = edge(tap(uv + uTexel * vec2(-1.0, -1.0)));
      float ne = edge(tap(uv + uTexel * vec2(1.0, -1.0)));
      float sw = edge(tap(uv + uTexel * vec2(-1.0, 1.0)));
      float se = edge(tap(uv + uTexel * vec2(1.0, 1.0)));
      float mid = edge(centre);
      float lo = min(mid, min(min(nw, ne), min(sw, se)));
      float hi = max(mid, max(max(nw, ne), max(sw, se)));
      vec3 c = centre;
      if (hi - lo > max(0.03, hi * 0.125)) {
        vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
        float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078125);
        dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -4.0, 4.0) * uTexel;
        vec3 two = 0.5 * (tap(uv - dir / 6.0) + tap(uv + dir / 6.0));
        vec3 four = 0.5 * two + 0.25 * (tap(uv - dir * 0.5) + tap(uv + dir * 0.5));
        float l = edge(four);
        c = l < lo || l > hi ? two : four;
      }
      return c / max(1.0 - dot(c, LUMA), 1e-3);
    }
  #endif

  // Three uniform values per pixel (Hoskins' hash32).
  vec3 hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yzz) * q.zyx);
  }

  void main() {
    #ifdef FXAA
      vec3 c = antialiased(vUv);
    #else
      vec3 c = sceneColor(vUv);
    #endif
    c = mix(c, texture(tBloom, vUv).rgb, uBloom);
    // Lens falloff is lost light, so it goes in ahead of the tone map.
    vec2 q = vUv * 2.0 - 1.0;
    c = agx(c * uExposure * (1.0 - 0.5 * uVignette * dot(q, q))) * uFade;
    c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));

    // Uniform to triangular, +-1: dither of that shape leaves no pattern
    // and no brightness-dependent noise in the 8-bit result.
    vec3 n = hash(gl_FragCoord.xy + uSeed * vec2(37.0, 17.0)) * 2.0 - 1.0;
    n = sign(n) * (1.0 - sqrt(1.0 - abs(n)));
    float l = dot(c, LUMA);
    fragColor = vec4(c + n.x * uGrain * 4.0 * l * (1.0 - l) + n / 255.0, 1.0);
  }
`;

/* post.debug views, each straight to the canvas with no tone map:
   depth     view depth, black at the lens to white at 50 m and beyond
   ao        the blurred half-res visibility (white on tiers without AO)
   bloom     the finished bloom chain
   velocity  screen travel per shutter: red/green around mid grey, full
             scale at the clamp */
const DEBUG_FRAG = HEAD + VIEW_Z + VELOCITY + /* glsl */`
  uniform int uMode;
  uniform sampler2D tDepth;
  uniform sampler2D tAo;
  uniform sampler2D tBloom;
  uniform float uExposure;
  void main() {
    float d = texture(tDepth, vUv).r;
    vec3 c;
    if (uMode == 0) {
      c = vec3(viewZ(d) / 50.0);
    } else if (uMode == 1) {
      #ifdef AO
        c = vec3(texture(tAo, vUv).r);
      #else
        // A tier without AO occludes nothing.
        c = vec3(1.0);
      #endif
    } else if (uMode == 2) {
      c = texture(tBloom, vUv).rgb * uExposure;
      c = pow(c / (1.0 + c), vec3(1.0 / 2.2));
    } else {
      c = vec3(0.5 + 0.5 * velocity(vUv, d) * vec2(uAspect, 1.0) / uMaxBlur, 0.5);
    }
    fragColor = vec4(c, 1.0);
  }
`;

const DEBUG_MODES = ['depth', 'ao', 'bloom', 'velocity'];

export function createPost(THREE, ctx) {
  const { renderer, tier } = ctx;
  const { RENDER } = ctx.config;
  const POST = RENDER.post;
  const gl = renderer.getContext();
  const canvas = renderer.domElement;
  // Live: the OS preference can change under a running page.
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* Half-float colour is universal on WebGL2 hardware but not guaranteed;
     without it the scene clips at white and everything still draws. The AO
     also needs a 32-bit float depth copy (half-float steps of 1.6 cm at 20 m
     band the reconstructed normals), which is the stricter extension. */
  const floatTargets = renderer.extensions.has('EXT_color_buffer_float');
  const hdr = floatTargets || renderer.extensions.has('EXT_color_buffer_half_float');
  const colorType = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const ao = tier === 'high' && floatTargets;
  const blurs = tier !== 'low';

  /* Four samples on an ordinary panel, two on a dense one, where an edge is
     already half the size and 4x at 2 MP is most of an integrated GPU's fill
     budget. Asked of the actual format: multisampled RGBA16F is a per-GPU
     fact. Fixed for the page load, like the tier. */
  const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, hdr ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES);
  const wanted = tier === 'high' ? (window.devicePixelRatio > 1.4 ? 2 : 4) : tier === 'medium' ? 2 : 0;
  const samples = Math.min(wanted, supported?.[0] ?? 0);

  const target = (options) => new THREE.WebGLRenderTarget(2, 2, {
    type: colorType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    ...options,
  });
  /* The depth texture's type is also the multisampled depth buffer's, and
     three blits both colour and depth into the single-sample textures at the
     end of every render into this target: the reason the scene is drawn by
     exactly one render call. */
  const sceneTarget = target({
    // Linear: the composite makes the one conversion to sRGB.
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(2, 2, THREE.FloatType),
    samples,
  });
  const litTarget = blurs ? target() : null;
  const bloomLevels = Array.from({ length: tier === 'low' ? 3 : 5 }, () => target());
  const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const halfDepth = ao ? target({ type: THREE.FloatType, format: THREE.RedFormat, ...nearest }) : null;
  const aoTarget = ao ? target({ type: THREE.HalfFloatType, format: THREE.RGFormat }) : null;
  const aoScratch = ao ? target({ type: THREE.HalfFloatType, format: THREE.RGFormat }) : null;

  const pass = (fragmentShader, uniforms, options) => new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    ...options,
  });

  // Shared by reference between the passes that read them.
  const uDepth = { value: new THREE.Vector2() };
  const uReproject = { value: new THREE.Matrix4() };
  const uBlur = { value: 0 };
  const uMaxBlur = { value: POST.motionBlur.max };
  // No rider: a disc of negative size, which nothing is inside.
  const uRider = { value: new THREE.Vector4(0, 0, -2, -1) };
  const uAspect = { value: 1 };
  const uExposure = { value: POST.exposure };
  const tDepth = { value: sceneTarget.depthTexture };
  const tAo = { value: aoTarget?.texture ?? null };
  const tBloom = { value: bloomLevels[0].texture };
  const motion = { uReproject, uBlur, uMaxBlur, uRider, uAspect };

  const depthMat = ao && pass(DEPTH_FRAG, { tDepth, uDepth });
  const gtaoMat = ao && pass(GTAO_FRAG, {
    tZ: { value: halfDepth.texture },
    uSize: { value: new THREE.Vector2() },
    uTan: { value: new THREE.Vector2() },
    uAo: { value: new THREE.Vector3(POST.ao.radius, POST.ao.power, POST.ao.range) },
  });
  const aoBlurMat = ao && pass(AO_BLUR_FRAG, {
    tAo: { value: null },
    uStep: { value: new THREE.Vector2() },
    uRange: { value: POST.ao.range },
  });
  const applyMat = blurs && pass(APPLY_FRAG, {
    tColor: { value: sceneTarget.texture },
    tDepth,
    uDepth,
    uTexel: { value: new THREE.Vector2() },
    ...motion,
    tAo,
    uHalf: { value: new THREE.Vector2() },
    uExposure,
    uAoLight: { value: new THREE.Vector4(...POST.ao.direct, POST.ao.sunlit, POST.ao.range) },
  }, { defines: ao ? { AO: 1 } : {} });
  const bloomDown = [{ KARIS: 1 }, {}].map((defines) => pass(BLOOM_DOWN_FRAG, {
    tColor: { value: null },
    uTexel: { value: new THREE.Vector2() },
  }, { defines }));
  const bloomUp = pass(BLOOM_UP_FRAG, {
    tColor: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uSpread: { value: POST.bloom.spread },
  }, {
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const compositeMat = pass(COMPOSITE_FRAG, {
    tColor: { value: sceneTarget.texture },
    tBloom,
    uTexel: { value: new THREE.Vector2() },
    uBloom: { value: POST.bloom.amount },
    uExposure,
    uVignette: { value: POST.vignette },
    uGrain: { value: POST.grain },
    uFade: { value: 1 },
    uSeed: { value: 0 },
    uGrade: { value: new THREE.Vector3(POST.grade.toe, POST.grade.shoulder, POST.grade.saturation) },
    uSky: { value: new THREE.Vector2(POST.grade.sky.saturation, POST.grade.sky.turn * Math.PI / 180) },
  }, { defines: tier === 'low' ? { FXAA: 1 } : {} });
  // Compiled on first use: no player ever pays for it.
  let debugMat = null;
  let debug = null;

  // One covering triangle: a quad's diagonal shades its pixels twice.
  const triangle = new THREE.Mesh(new THREE.BufferGeometry(), compositeMat);
  triangle.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  triangle.frustumCulled = false;
  const passScene = new THREE.Scene();
  passScene.add(triangle);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /* Every pass covers its target, and every pass still clears it first
     (renderer.autoClear): on a tile-based GPU a clear is what says the old
     contents need not be loaded back into tile memory. */
  function draw(material, to) {
    triangle.material = material;
    renderer.setRenderTarget(to);
    renderer.render(passScene, flat);
  }

  const stats = {
    frameMs: 1000 / 60, gpuMs: null, calls: 0, triangles: 0, width: 2, height: 2, samples,
  };
  let displayWidth = 0;
  let displayHeight = 0;
  let scale = 1;
  let frozen = false;
  let fadeTarget = 1;
  let compositeReady = false;
  // The last scene and camera, for counts().
  let drawnScene = null;
  let drawnCamera = null;
  let lit = sceneTarget;      // what the bloom and composite last read

  /* ---- motion history ---- */

  const prevProjection = new THREE.Matrix4();
  const prevView = new THREE.Matrix4();
  const prevPosition = new THREE.Vector3();
  const position = new THREE.Vector3();
  const rider = new THREE.Vector3();
  const riderView = new THREE.Vector3();
  let hasRider = false;
  // No previous frame to reproject to: the first, and any after a resize.
  let cut = true;

  // The rider's disc for this frame's camera; see VELOCITY.
  function placeRider(camera) {
    const { sharp, ease } = POST.motionBlur;
    const p = riderView.copy(rider).applyMatrix4(camera.matrixWorldInverse);
    if (!hasRider || -p.z < camera.near) {
      uRider.value.set(0, 0, -2, -1);
      return;
    }
    const radius = sharp * camera.projectionMatrix.elements[5] / (-2 * p.z);
    p.applyMatrix4(camera.projectionMatrix);
    uRider.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, radius, radius * ease);
  }

  /* Called after the scene render, which is what brings the camera's
     matrices up to date. The product is formed here in doubles, through
     camera space, so the 2 km world offsets cancel before the GPU sees a
     float. */
  function trackCamera(camera) {
    uDepth.value.set(camera.near, 1 - camera.near / camera.far);
    placeRider(camera);
    position.setFromMatrixPosition(camera.matrixWorld);
    /* A respawn or a teleport is a cut, not motion, and would otherwise be
       one frame of everything streaked to the clamp. No camera travels 4 m
       in a frame: the bike tops out near 1.3 m even at 20 fps. */
    if (cut || frozen || position.distanceToSquared(prevPosition) > 16) {
      prevProjection.copy(camera.projectionMatrix);
      prevView.copy(camera.matrixWorldInverse);
    }
    uReproject.value.copy(prevProjection).multiply(prevView)
      .multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    prevProjection.copy(camera.projectionMatrix);
    prevView.copy(camera.matrixWorldInverse);
    prevPosition.copy(position);
    cut = false;
  }

  /* ---- GPU time ---- */

  /* The frame clock includes vsync, so it cannot tell a slow GPU from a
     50 Hz panel or a busy CPU. Where the timer-query extension exists, one
     frame in thirteen is timed on the GPU itself, asynchronously; the odd
     cadence samples both phases of a shadow map refreshed every other frame. */
  let timer = null;
  let query = null;
  let timing = false;
  let pending = false;
  let tick = 0;
  // While bench() runs, every frame the queue allows is timed and kept here.
  let benchGpu = null;

  // Also the context-loss handler: three restores its own resources, a raw
  // query object and the targets' contents are ours to forget.
  function resetGpuTimer() {
    compositeReady = false;
    cut = true;
    const lost = gl.isContextLost();
    if (query && !lost) gl.deleteQuery(query);
    timer = !lost && renderer.extensions.has('EXT_disjoint_timer_query_webgl2')
      ? renderer.extensions.get('EXT_disjoint_timer_query_webgl2') : null;
    query = timer ? gl.createQuery() : null;
    timing = pending = false;
    tick = 0;
    stats.gpuMs = null;
  }
  resetGpuTimer();
  canvas.addEventListener('webglcontextlost', resetGpuTimer);
  canvas.addEventListener('webglcontextrestored', resetGpuTimer);

  function beginGpuFrame() {
    if (!query || timing || (!benchGpu && ++tick % 13 !== 0)) return;
    if (gl.isContextLost()) {
      resetGpuTimer();
      return;
    }
    // Disjoint voids a result that has not arrived yet, and the old estimate.
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
      pending = false;
      stats.gpuMs = null;
      return;
    }
    if (pending) {
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
      stats.gpuMs = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      benchGpu?.push(stats.gpuMs);
      pending = false;
    }
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    timing = true;
  }

  function endGpuFrame() {
    if (!timing) return;
    timing = false;
    if (gl.isContextLost()) {
      resetGpuTimer();
      return;
    }
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    pending = !gl.getParameter(timer.GPU_DISJOINT_EXT);
    if (!pending) stats.gpuMs = null;
  }

  /* ---- size ---- */

  // An area budget alone can still ask a wide, short window for more
  // columns than the GPU has.
  const limit = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));

  function resizeTargets() {
    compositeReady = false;
    cut = true;
    const width = Math.max(2, Math.round(displayWidth * scale));
    const height = Math.max(2, Math.round(displayHeight * scale));
    stats.width = width;
    stats.height = height;
    sceneTarget.setSize(width, height);
    litTarget?.setSize(width, height);
    let w = width;
    let h = height;
    for (const level of bloomLevels) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      level.setSize(w, h);
    }
    uAspect.value = width / height;
    compositeMat.uniforms.uTexel.value.set(1 / width, 1 / height);
    if (blurs) applyMat.uniforms.uTexel.value.set(1 / width, 1 / height);
    if (ao) {
      const hw = width >> 1;
      const hh = height >> 1;
      for (const half of [halfDepth, aoTarget, aoScratch]) half.setSize(hw, hh);
      gtaoMat.uniforms.uSize.value.set(hw, hh);
      applyMat.uniforms.uHalf.value.set(hw, hh);
    }
  }

  /* The canvas is cssW x cssH x dpr, where main has already capped dpr to
     the pixel budget. It is only touched when that changes: assigning a
     canvas its size clears it, and the governor resizes the offscreen
     targets on the very frame it has just judged slow. */
  function setSize(cssW, cssH, dpr) {
    const fit = Math.min(dpr, limit / cssW, limit / cssH);
    const w = Math.max(2, Math.round(cssW * fit));
    const h = Math.max(2, Math.round(cssH * fit));
    if (w === displayWidth && h === displayHeight) return;
    displayWidth = w;
    displayHeight = h;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    resizeTargets();
  }

  /* ---- the resolution governor (Alpen's, unchanged in behaviour) ---- */

  let averageFrame = 1 / 60;
  let slowFor = 0;
  let fastFor = 0;
  let stallRun = 0;       // consecutive frames past a quarter second
  let descentFrom = 0;    // where the current walk down began…
  let descentFrame = 0;   // …and the slowest frame it has seen
  let capped = false;     // the last walk to the floor bought nothing…
  let cappedFrame = 0;    // …and the frame time it found there
  let failedScale = 0;    // the scale that last proved too slow…
  let retryAfter = 6;     // …and the comfortable seconds owed before retrying it

  /* `frameDt` is the unclamped time since the last drawn frame; main passes
     0 while a QA freeze holds the picture. It is also the only clock this
     module is given, so the fade toward black advances here, paused or not. */
  function updatePerformance(frameDt, running = true) {
    const fade = compositeMat.uniforms.uFade;
    fade.value = frameDt > 0 ? fade.value + (fadeTarget - fade.value) * (1 - Math.exp(-13 * frameDt)) : fadeTarget;
    if (Math.abs(fadeTarget - fade.value) < 0.001) fade.value = fadeTarget;

    let dt = frameDt;
    if (frozen || benchGpu || !running || dt <= 0) return;
    /* One quarter-second frame is a tab switch or a GC pause and is ignored.
       A run of them is the machine's honest speed: from the third the time
       is fed in, capped, or a GPU sustainedly below 4 fps would never be
       helped. */
    if (dt > 0.25) {
      stallRun += 1;
      if (stallRun < 3) return;
      dt = 0.25;
    } else {
      stallRun = 0;
    }
    averageFrame += (dt - averageFrame) * (1 - Math.exp(-dt * 2.5));
    stats.frameMs = averageFrame * 1000;

    // A persistent 50 fps is already uneven on a 60 Hz panel; the band
    // between the two thresholds is the hysteresis.
    if (averageFrame > 1 / 55) {
      // Bounded: only its crossing of 1.6 s is read, and a minute banked
      // under a cap would walk the scale down the moment the cap lifted.
      slowFor = Math.min(3, slowFor + dt);
      fastFor = Math.max(0, fastFor - dt * 2);
    } else if (averageFrame < 1 / 57) {
      fastFor += dt;
      slowFor = Math.max(0, slowFor - dt);
      descentFrom = 0;
      // A sustained real frame rate means whatever was capping it has gone.
      if (fastFor > 2) capped = false;
    } else {
      slowFor = Math.max(0, slowFor - dt * 0.5);
      fastFor = Math.max(0, fastFor - dt * 0.5);
    }

    /* A slow frame clock is not always a slow GPU: a 50 Hz panel, a power
       saver's 30 fps cap and a busy CPU read exactly like one. Where the
       GPU's own time is known, a mostly idle GPU vetoes the walk down.
       Where it is not, the walk is judged at the floor: no faster than where
       it began means resolution was never the problem, so the scale goes
       back up and stays until the frame rate is free again, or until the
       frame gets clearly faster than the one the cap was found at. */
    if (capped && averageFrame < cappedFrame * 0.85) {
      capped = false;
      slowFor = 0;
    }
    const gpuBound = stats.gpuMs === null || stats.gpuMs / 1000 > averageFrame * 0.6;
    let next = scale;
    if (slowFor > 1.6 && gpuBound && !capped) {
      if (scale > RENDER.minScale) {
        if (!descentFrom) {
          descentFrom = scale;
          descentFrame = 0;
        }
        descentFrame = Math.max(descentFrame, averageFrame);
        // A scale that fails again waits twice as long before its next try.
        retryAfter = Math.abs(scale - failedScale) < 0.01 ? Math.min(120, retryAfter * 2) : 6;
        failedScale = scale;
        next = Math.max(RENDER.minScale, Math.round((scale - 0.1) * 20) / 20);
      } else if (descentFrom && averageFrame > descentFrame * 0.92) {
        next = descentFrom;
        capped = true;
        cappedFrame = averageFrame;
        descentFrom = 0;
        failedScale = 0;
      }
    } else if (scale < 1) {
      const up = Math.min(1, Math.round((scale + 0.05) * 20) / 20);
      if (fastFor > (up > failedScale - 0.01 ? retryAfter : 6)) next = up;
    }
    if (next === scale) return;
    scale = next;
    slowFor = 0;
    fastFor = 0;
    resizeTargets();
  }

  /* ---- the frame ---- */

  function bloom(source) {
    let from = source;
    for (let i = 0; i < bloomLevels.length; i++) {
      const down = bloomDown[Math.min(i, 1)];
      down.uniforms.tColor.value = from.texture;
      down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
      draw(down, bloomLevels[i]);
      from = bloomLevels[i];
    }
    // Each octave is blended over the one below, which must survive.
    renderer.autoClear = false;
    for (let i = bloomLevels.length - 1; i > 0; i--) {
      bloomUp.uniforms.tColor.value = bloomLevels[i].texture;
      bloomUp.uniforms.uTexel.value.set(1 / bloomLevels[i].width, 1 / bloomLevels[i].height);
      draw(bloomUp, bloomLevels[i - 1]);
    }
    renderer.autoClear = true;
  }

  function present() {
    if (debug === null) {
      compositeMat.uniforms.tColor.value = lit.texture;
      draw(compositeMat, null);
      return;
    }
    debugMat ??= pass(DEBUG_FRAG, {
      uMode: { value: 0 }, tDepth, tAo, tBloom, uDepth, uExposure, ...motion,
    }, { defines: ao ? { AO: 1 } : {} });
    debugMat.uniforms.uMode.value = DEBUG_MODES.indexOf(debug);
    draw(debugMat, null);
  }

  function render(scene, camera) {
    compositeReady = false;
    drawnScene = scene;
    drawnCamera = camera;
    const occluding = ao && !skip.ao;
    const blurring = blurs && !skip.blur && uBlur.value > 0;
    /* Resolving multisampled depth is a second full-size blit, and on
       Apple's GPUs the slow half of the resolve. Skipped whenever nothing
       will read it. */
    sceneTarget.resolveDepthBuffer = occluding || blurring || debug !== null;
    const autoClear = renderer.autoClear;
    renderer.autoClear = true;
    try {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      // Three's own shadow passes are counted in with the scene's draws.
      stats.calls = renderer.info.render.calls;
      stats.triangles = renderer.info.render.triangles;
      trackCamera(camera);

      if (occluding) {
        draw(depthMat, halfDepth);
        gtaoMat.uniforms.uTan.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
        draw(gtaoMat, aoTarget);
        aoBlurMat.uniforms.tAo.value = aoTarget.texture;
        aoBlurMat.uniforms.uStep.value.set(1 / aoTarget.width, 0);
        draw(aoBlurMat, aoScratch);
        aoBlurMat.uniforms.tAo.value = aoScratch.texture;
        aoBlurMat.uniforms.uStep.value.set(0, 1 / aoTarget.height);
        draw(aoBlurMat, aoTarget);
      }
      // Medium at a standstill has nothing to apply and skips the pass.
      lit = sceneTarget;
      if (occluding || blurring) {
        draw(applyMat, litTarget);
        lit = litTarget;
      }
      bloom(lit);
      // The grain moves every frame; a frozen picture is one that repeats.
      compositeMat.uniforms.uSeed.value = frozen ? 0 : (compositeMat.uniforms.uSeed.value + 1) % 64;
      present();
      compositeReady = true;
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    }
  }

  /* A paused world does not change while the picture dims behind the menu:
     only the composite is drawn again, from the targets of the last frame.
     False when there is no such frame (the first, or after a resize or a
     lost context) and the caller has to draw the world. */
  function renderComposite() {
    if (!compositeReady) return false;
    const autoClear = renderer.autoClear;
    renderer.autoClear = true;
    try {
      present();
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    }
    return true;
  }

  /* ---- inputs ---- */

  // 1 is the whole picture, 0 is black. Eased in updatePerformance.
  function fade(a) {
    fadeTarget = Math.min(1, Math.max(0, a));
  }

  function setSpeed(mps) {
    const { shutter, from, full } = POST.motionBlur;
    const t = Math.min(1, Math.max(0, (mps - from) / (full - from)));
    uBlur.value = calm.matches ? 0 : shutter * t * t * (3 - 2 * t);
  }

  // The middle of bike and rider, in world metres.
  function setRider(x, y, z) {
    rider.set(x, y, z);
    hasRider = true;
  }

  /* For captures that must repeat: the governor returns to full scale and
     stays there, the grain stops, and every frame is its own previous frame,
     so nothing is blurred by how the camera got there. */
  function freeze(on) {
    frozen = !!on;
    if (frozen && scale !== 1) {
      scale = 1;
      resizeTargets();
    }
  }

  /* ---- measurement ---- */

  /* qa.bench, for the one run on a real GPU that software GL cannot stand
     in for: at each station, the frame and GPU time with everything on, then
     with each optional piece off in turn. It measures the running loop's
     own frames, so it is asynchronous, and holds the governor at full scale
     meanwhile. `stations` are functions that put the rider somewhere;
     `grass(on)` switches the one piece post does not own. Medians, in ms;
     gpuMs is null without the timer extension (Safari). */
  const skip = { ao: false, blur: false, msaa: false };

  async function bench(stations, grass, frames = 120) {
    const frame = () => new Promise(requestAnimationFrame);
    const median = (list) => (list.length ? list.sort((a, b) => a - b)[list.length >> 1] : null);
    const rows = [];
    benchGpu = [];
    if (scale !== 1) {
      scale = 1;
      resizeTargets();
    }
    const multisample = (on) => {
      if (sceneTarget.samples === (on ? samples : 0)) return;
      // Reallocated on its next use.
      sceneTarget.samples = on ? samples : 0;
      sceneTarget.dispose();
      compositeReady = false;
    };
    try {
      for (let i = 0; i < stations.length; i++) {
        stations[i]();
        for (const off of ['none', 'ao', 'blur', 'msaa', 'grass']) {
          skip.ao = off === 'ao';
          skip.blur = off === 'blur';
          if (ao) applyMat.uniforms.uAoLight.value.w = skip.ao ? 0 : POST.ao.range;
          multisample(off !== 'msaa');
          grass(off !== 'grass');
          // Long enough for a new target, the shadow maps and the timer's queue.
          for (let n = 0; n < 15; n++) await frame();
          benchGpu.length = 0;
          const times = [];
          let last = await frame();
          for (let n = 0; n < frames; n++) {
            const now = await frame();
            times.push(now - last);
            last = now;
          }
          rows.push({ station: i, off, frameMs: median(times), gpuMs: median(benchGpu) });
        }
      }
    } finally {
      skip.ao = skip.blur = false;
      if (ao) applyMat.uniforms.uAoLight.value.w = POST.ao.range;
      multisample(true);
      grass(true);
      benchGpu = null;
    }
    return rows;
  }

  /* What the last frame costs to draw, split the way the budgets are.
     renderer.info counts three's shadow passes in with the scene that
     triggered them, so the scene is drawn twice here: once with the shadow
     maps forced to refresh and once with them held. The difference, plus
     whatever atmosphere draws for itself, is the shadow cost. */
  function counts() {
    const { info, shadowMap } = renderer;
    const read = () => ({ calls: info.render.calls, triangles: info.render.triangles });
    const result = {
      scene: { calls: 0, triangles: 0 },
      shadow: { calls: 0, triangles: 0 },
      textures: 0,
      geometries: 0,
      programs: info.programs.length,
      maxSamplers: 0,
    };
    if (drawnScene) {
      const { autoReset } = info;
      const { autoUpdate, needsUpdate } = shadowMap;
      const sun = ctx.atmosphere?.sun;
      info.autoReset = false;
      try {
        info.reset();
        ctx.atmosphere?.renderShadows?.();
        const own = read();

        shadowMap.autoUpdate = false;
        shadowMap.needsUpdate = true;
        if (sun?.shadow) sun.shadow.needsUpdate = true;
        renderer.setRenderTarget(sceneTarget);
        info.reset();
        renderer.render(drawnScene, drawnCamera);
        const all = read();

        // Three clears needsUpdate itself; with autoUpdate off this render
        // draws no shadow at all.
        info.reset();
        renderer.render(drawnScene, drawnCamera);
        result.scene = read();
        result.shadow.calls = own.calls + all.calls - result.scene.calls;
        result.shadow.triangles = own.triangles + all.triangles - result.scene.triangles;
      } finally {
        renderer.setRenderTarget(null);
        info.autoReset = autoReset;
        shadowMap.autoUpdate = autoUpdate;
        shadowMap.needsUpdate = needsUpdate;
      }
    }
    result.textures = info.memory.textures;
    result.geometries = info.memory.geometries;

    // Every sampler takes a texture unit, an array of them one per element.
    const samplers = new Set([
      gl.SAMPLER_2D, gl.SAMPLER_3D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_ARRAY,
      gl.SAMPLER_2D_SHADOW, gl.SAMPLER_CUBE_SHADOW, gl.SAMPLER_2D_ARRAY_SHADOW,
      gl.INT_SAMPLER_2D, gl.INT_SAMPLER_3D, gl.INT_SAMPLER_CUBE, gl.INT_SAMPLER_2D_ARRAY,
      gl.UNSIGNED_INT_SAMPLER_2D, gl.UNSIGNED_INT_SAMPLER_3D, gl.UNSIGNED_INT_SAMPLER_CUBE,
      gl.UNSIGNED_INT_SAMPLER_2D_ARRAY,
    ]);
    for (const { program } of info.programs) {
      let units = 0;
      for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
        const uniform = gl.getActiveUniform(program, i);
        if (samplers.has(uniform.type)) units += uniform.size;
      }
      result.maxSamplers = Math.max(result.maxSamplers, units);
    }
    return result;
  }

  return {
    render,
    renderComposite,
    setSize,
    updatePerformance,
    beginGpuFrame,
    endGpuFrame,
    fade,
    setSpeed,
    setRider,
    freeze,
    counts,
    bench,
    stats,
    get scale() { return scale; },
    // 'depth' | 'ao' | 'bloom' | 'velocity' | null: see DEBUG_FRAG.
    get debug() { return debug; },
    set debug(view) {
      debug = DEBUG_MODES.includes(view) ? view : null;
    },
  };
}
