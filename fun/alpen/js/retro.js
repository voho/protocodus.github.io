/* The Alpine post stack.

   The world and final composite render at native display resolution, with a
   measured quality governor for GPUs that cannot sustain it. Quarter-
   resolution bright extraction drives soft bloom and crepuscular rays. The
   native composite adds a highlight shoulder, atmospheric colour grade and
   speed-responsive peripheral motion while preserving full colour precision
   and smooth gradients. */

import { RENDER, GRADE, BASE_WIDTH, BASE_HEIGHT, MOBILE_RENDER } from './config.js';

const BASE_W = BASE_WIDTH;
const BASE_H = BASE_HEIGHT;

const VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// One invalid HDR texel otherwise spreads through both bloom kernels into a
// large rectangle. Keep valid radiance unchanged and contain invalid samples
// before filtering or grading. Three's WebGL2 shaders provide isnan/isinf.
// The bright pass's min(tap, 24.0) is no substitute: -Inf can pass it, and
// Karis weighting can generate NaN. Propagation varies across GPU drivers;
// reject nonfinite scene samples before any filtering.
const SCENE_SAMPLE = `
  vec3 sceneColor(vec2 uv) {
    vec3 c = texture2D(tDiffuse, uv).rgb;
    if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
    return c;
  }
`;

/* Pass one of the light: everything above the shoulder, at a quarter size,
   with the sun's own disc allowed through hardest. Four taps a fetch, so the
   downsample is a box filter rather than a point sample — point-sampling a
   bright pass is how you get bloom that crawls.

   AND EACH TAP IS WEIGHTED BY ITS OWN BRIGHTNESS, INVERSELY. A plain box
   lets one texel own the whole quarter-res cell, and the snow is full of
   texels that are allowed to: a crystal glint reaches five or six times the
   sunlit snow around it, the lacquered topsheet flashes as a carve rolls it
   through the sun, and each of those is one or two pixels that come and go
   as the camera moves. Averaged plainly, a single glint lit a quarter-res
   cell, the blur spread it over a dozen full-res pixels, and the bloom
   pulsed with the sparkle — a halo switching on and off beside the board.
   The 1/(1 + luma) weight is Karis's answer from the same problem in
   production engines: a cell that is uniformly bright keeps exactly its
   brightness (every weight is equal), so the sun's disc, a lit ridge and
   the snowfield bloom as they did, and only the isolated firefly is
   out-voted by its three darker neighbours. The clamp is the backstop for
   a value no weighting can tame: half-float reaches 65504 and a sun that
   close to a grazing lacquer lobe has produced numbers in the hundreds. */
const BRIGHT_FRAG = `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel;
  uniform float uThreshold;
  varying vec2 vUv;
  ${SCENE_SAMPLE}

  float karis(vec3 c) {
    return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
  }

  void main() {
    vec3 a = min(sceneColor(vUv + vec2(-uTexel.x, -uTexel.y)), vec3(24.0));
    vec3 b = min(sceneColor(vUv + vec2( uTexel.x, -uTexel.y)), vec3(24.0));
    vec3 d = min(sceneColor(vUv + vec2(-uTexel.x,  uTexel.y)), vec3(24.0));
    vec3 e = min(sceneColor(vUv + vec2( uTexel.x,  uTexel.y)), vec3(24.0));
    float wa = karis(a);
    float wb = karis(b);
    float wd = karis(d);
    float we = karis(e);
    vec3 c = (a * wa + b * wb + d * wd + e * we) / (wa + wb + wd + we);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(c * smoothstep(uThreshold, uThreshold + 0.35, l), 1.0);
  }
`;

/* Pass two: the rays. Sixteen steps from the fragment towards the sun's
   screen position, each one a shade dimmer and a shade closer, accumulating
   whatever the bright buffer had along the way. It is the oldest screen-space
   god-ray in the book and it is still the only one that costs nothing.

   `uSun` is in UV space and `uStrength` is zero whenever the sun is behind
   the camera, under the horizon or smothered by a storm — so the whole pass
   is skipped rather than fading, and there is no frame on which rays appear
   from a sun that is not there. */
const RAY_FRAG = `
  precision mediump float;
  uniform sampler2D tBright;
  uniform vec2 uSun;
  uniform vec3 uSunColor;
  uniform float uStrength;
  uniform float uDecay;
  uniform float uDensity;
  uniform float uAspect;
  varying vec2 vUv;

  void main() {
    if (uStrength <= 0.001) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    vec2 delta = (vUv - uSun) * (uDensity / 16.0);
    /* The march starts a random fraction of one step in. Sixteen fixed steps
       turn every compact bright source into sixteen discrete ghosts of
       itself; a per-pixel offset fills the gaps between the ghosts with the
       neighbours' ghosts, which is what an integral along the shaft would
       have produced. Same interleaved-gradient trick as the composite. */
    float jitter = fract(52.9829189
      * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec2 uv = vUv - delta * jitter;
    float weight = 1.0;
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 16; i++) {
      uv -= delta;
      /* Off-screen samples contribute nothing. Clamping them to the border
         re-reads the edge texel over and over, which accumulated into hard
         spokes anchored to the frame's edge whenever the sun sat near it. */
      float inside = step(abs(uv.x - 0.5), 0.5) * step(abs(uv.y - 0.5), 0.5);
      /* …AND ONLY LIGHT NEAR THE SUN IS A SOURCE. A shaft is the sun's
         light in the air, cut up by whatever stands between it and the eye,
         so what it is made of is the disc and the glowing sky around it.
         The bright buffer does not know that: sunlit snow sits at 0.9–1.2
         and passes the threshold too, so the march used to pick up the
         whole lit snowfield and smear it into streaks rising out of the
         ground towards a sun that was nowhere near it. Weighting each
         sample by its own distance from the sun (measured on a square, so
         the window is round on a wide screen) leaves the sky around the
         disc as the only thing that casts rays, which is what gets a trunk
         or a ridge to cut dark spokes through them. */
      vec2 fromSun = (uv - uSun) * vec2(uAspect, 1.0);
      float source = 1.0 - smoothstep(0.12, 0.42, length(fromSun));
      sum += texture2D(tBright, uv).rgb * (weight * inside * source);
      weight *= uDecay;
    }
    /* Tinted by the sun's own stop: rays are the sun's light in the air, so
       they follow it from white noon to amber dusk instead of carrying
       whatever hue the bright buffer happened to have. */
    gl_FragColor = vec4(sum * uSunColor * (uStrength / 16.0), 1.0);
  }
`;

/* The blur the bright pass never had.

   `BRIGHT_FRAG` is a four-tap box into a quarter-resolution buffer, and that
   is a downsample, not a blur — what came out was the shape of the bright
   parts of the picture with its edges quantised to four-pixel steps, and the
   composite then added it straight back on top of the sharp original. So a
   sunlit ridge did not glow; it wore a staircase. At 288 lines those steps
   were a fifth of a pixel and the whole question was moot, which is why this
   was never noticed: at native resolution they are four.

   Two separable four-fetch passes, run on the quarter-res buffer where they
   cost a sixteenth of what they would at full size. The former five fetches
   produced the seven-texel kernel
   [.067, .0484, .1936, .382, .1936, .0484, .067]. Split the centre between
   its two neighbours and bilinear filtering reproduces that exact kernel
   with four fetches, including clamp-to-edge behaviour.

   It runs before the ray march rather than after it, which is worth a
   sentence because it was the other way round in the first attempt. The
   rays march *through* this same buffer, so blurring first also softens
   them — and a crepuscular ray is a shaft of light through air, which is the
   one thing in the frame that has no business having a hard edge. */
const BLUR_FRAG = `
  precision mediump float;
  uniform sampler2D tBright;
  uniform vec2 uTexel;
  uniform vec2 uDir;
  varying vec2 vUv;
  void main() {
    vec2 d = uDir * uTexel;
    const float innerWeight = 0.3846;
    const float outerWeight = 0.1154;
    const float innerOffset = 0.5033801352054082;
    const float outerOffset = 2.580589254766031;
    vec3 sum = (texture2D(tBright, vUv + d * innerOffset).rgb
              + texture2D(tBright, vUv - d * innerOffset).rgb) * innerWeight;
    sum += (texture2D(tBright, vUv + d * outerOffset).rgb
          + texture2D(tBright, vUv - d * outerOffset).rgb) * outerWeight;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

/* The wide octave's downsample, as a real filter. Reading the quarter-res
   bloom straight into a sixteenth-res target leans on one bilinear fetch —
   a 2×2 tent across a 4×4 block — so three of every four source texels
   never reached the halo and it pulsed as highlights moved. Four taps on
   the block's interior corners average the full 4×4 exactly (each bilinear
   fetch lands on a corner shared by four texels), same trick as the bright
   pass's own box. */
const DOWN_FRAG = `
  precision mediump float;
  uniform sampler2D tBright;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tBright, vUv + vec2(-uTexel.x, -uTexel.y)).rgb
           + texture2D(tBright, vUv + vec2( uTexel.x, -uTexel.y)).rgb
           + texture2D(tBright, vUv + vec2(-uTexel.x,  uTexel.y)).rgb
           + texture2D(tBright, vUv + vec2( uTexel.x,  uTexel.y)).rgb;
    gl_FragColor = vec4(c * 0.25, 1.0);
  }
`;

const FRAG = `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform sampler2D tBright;
  uniform sampler2D tWide;
  uniform sampler2D tRays;
  uniform vec3 uShadow;
  uniform vec3 uHighlight;
  uniform float uTint;
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uVignette;
  uniform float uSpeedVignette;
  uniform float uFade;
  uniform float uBlur;
  uniform float uAberration;
  uniform float uSharpen;
  uniform float uBloom;
  uniform float uBloomWide;
  uniform float uTime;
  uniform float uRays;
  uniform float uShoulder;
  uniform float uFall;
  uniform float uFallSeed;
  uniform vec2 uFocus;
  uniform vec2 uResolution;
  uniform vec2 uFlareSun;
  uniform vec3 uFlareColor;
  uniform float uFlare;
  varying vec2 vUv;
  ${SCENE_SAMPLE}

  /* What the lens does with the sun when it is in the frame: a short
     anamorphic streak through the disc and a string of soft ghosts on the
     line from the sun through the middle of the picture, each the colour of
     the coating that made it. It is measured against the bloom's own bright
     texture at the sun, so a ridge, a tree or a cloud in front of the disc
     puts the flare out exactly as it puts out the glare, and there is no
     flare at all from a sun that is merely near the frame. */
  float flareGhost(vec2 p, vec2 centre, float radius) {
    float d = length(p - centre) / radius;
    // A disc with a slightly brighter rim, as an aperture's image has
    return (1.0 - smoothstep(0.82, 1.0, d)) * (0.55 + 0.45 * d * d);
  }
  vec3 lensFlare(vec2 uv) {
    vec3 glare = texture2D(tBright, uFlareSun).rgb;
    float seen = smoothstep(0.35, 1.6, dot(glare, vec3(0.2126, 0.7152, 0.0722)));
    if (seen <= 0.0) return vec3(0.0);
    vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
    vec2 p = uv * aspect;
    vec2 sun = uFlareSun * aspect;
    vec2 axis = vec2(0.5) * aspect - sun;
    vec3 f = vec3(0.0);
    f += vec3(1.00, 0.72, 0.42) * flareGhost(p, sun + axis * 0.42, 0.020) * 0.50;
    f += vec3(0.50, 0.85, 1.00) * flareGhost(p, sun + axis * 0.78, 0.046) * 0.22;
    f += vec3(0.62, 1.00, 0.70) * flareGhost(p, sun + axis * 1.22, 0.030) * 0.30;
    f += vec3(1.00, 0.60, 0.80) * flareGhost(p, sun + axis * 1.58, 0.082) * 0.13;
    f += vec3(0.55, 0.70, 1.00) * flareGhost(p, sun + axis * 2.05, 0.130) * 0.09;
    vec2 off = p - sun;
    f += vec3(0.70, 0.84, 1.00) * exp(-abs(off.y) * 170.0) * exp(-abs(off.x) * 2.6) * 0.55;
    return f * uFlareColor * (uFlare * seen);
  }

  vec3 linearToSrgb(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }

  float fallHash(float n) {
    return fract(sin(n * 127.1 + uFallSeed * 311.7) * 43758.5453);
  }

  /* A handful of broad, irregular powder marks around the lens edge. Their
     centres are regenerated per fall but held still while they fade; moving
     screen-space snow would read as a UI animation, while real powder sticks
     for the beat after it reaches the glass. The centre stays deliberately
     empty so the rider and the next obstacle remain readable. */
  float lensSnow(vec2 uv) {
    vec2 p = uv - 0.5;
    p.x *= uResolution.x / uResolution.y;
    float snow = 0.0;
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float angle = fallHash(fi + 1.3) * 6.2831853;
      float ring = mix(0.31, 0.64, fallHash(fi + 8.7));
      vec2 centre = vec2(cos(angle), sin(angle)) * ring;
      vec2 q = p - centre;
      float squeeze = mix(0.68, 1.42, fallHash(fi + 19.1));
      q = vec2(q.x * squeeze, q.y / squeeze);
      float radius = mix(0.022, 0.060, fallHash(fi + 31.4));
      float d = length(q);
      float core = 1.0 - smoothstep(radius * 0.24, radius, d);
      float halo = (1.0 - smoothstep(radius, radius * 1.75, d)) * 0.2;
      snow = max(snow, core * 0.82 + halo);
    }
    return clamp(snow, 0.0, 1.0);
  }

  // Interleaved gradient noise decorrelates the motion-blur taps without
  // imposing a visible repeating matrix on the finished image.
  float sampleJitter(vec2 frag) {
    return fract(52.9829189 * fract(dot(frag, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    /* Velocity blur, first and in linear light.

       Six taps along the vector from this fragment to the centre of the
       frame, which is where the run is going — so the middle of the picture,
       where the rider and the next thing to hit both are, stays sharp
       however fast it gets, and everything streaming past the edges smears.
       It is scaled by speed and off entirely below a speed the rider had to
       earn, because a blurred picture standing still is not speed, it is a
       smudge.

       Averaging happens here rather than after the transfer curve because
       linear is the only space where the mean of two colours is the colour
       that is actually between them. */
    /* The jitter drifts with time. A static per-pixel pattern under a moving
       scene reads as a dirty window the world slides behind; re-seeding it
       each frame turns the same decorrelation into invisible noise. */
    float jitter = sampleJitter(gl_FragCoord.xy + vec2(uTime * 61.0, uTime * 83.0));

    vec2 focusDelta = (vUv - uFocus) * vec2(uResolution.x / uResolution.y, 1.0);
    float outsideFocus = smoothstep(0.075, 0.20, length(focusDelta));
    float aberration = uAberration * outsideFocus;
    vec3 center = sceneColor(vUv);
    vec3 lin = center;
    // Split the color once: eight scene reads during blur instead of eighteen.
    if (aberration > 0.00001) {
      vec2 split = (vUv - uFocus) * aberration;
      lin.r += sceneColor(clamp(vUv + split, vec2(0.001), vec2(0.999))).r - center.r;
      lin.b += sceneColor(clamp(vUv - split, vec2(0.001), vec2(0.999))).b - center.b;
      lin = max(lin, vec3(0.0));
    }
    float localBlur = uBlur * outsideFocus;
    if (localBlur > 0.0005) {
      /* The sample ladder is decorrelated per pixel, which is the difference
         between a continuous smear and a row of repeated ghosts.

         Six taps at fixed multiples of one step is six copies of the picture,
         and at full speed the last of them is more than twenty pixels from
         the first — so a tree at the edge of the frame does not blur, it
         arrives six times. Offsetting each tap by a sub-step fraction that
         changes per pixel fills the gaps between the copies with neighbouring
         pixels' copies, which is what an integral along the path would have
         done and what the eye reads as motion. */
      vec2 toFocus = uFocus - vUv;
      for (int i = 1; i < 6; i++) {
        lin += sceneColor(vUv + toFocus * localBlur * (float(i) - 0.5 + jitter));
      }
      lin /= 6.0;
    } else if (uSharpen > 0.001) {
      /* A contrast-adaptive sharpen, on the part of the frame that is not
         being smeared on purpose. The scene target is multisampled and then
         read through one bilinear fetch — at native size that is already a
         quarter-texel softening, and when the governor has stepped the
         world down it is most of a pixel — so the snow's grain and the
         needles' edges arrive a little blurred everywhere. Four neighbours
         and an unsharp mask put the edge back; the weight falls away where
         the local contrast is already high, which is what keeps a dark
         trunk against the sky from wearing a halo. Four fetches, and none
         at all while the velocity blur owns the pixel. */
      vec2 px = 1.0 / uResolution;
      vec3 n = sceneColor(vUv + vec2(0.0, px.y));
      vec3 s = sceneColor(vUv - vec2(0.0, px.y));
      vec3 e = sceneColor(vUv + vec2(px.x, 0.0));
      vec3 w = sceneColor(vUv - vec2(px.x, 0.0));
      vec3 ring = (n + s + e + w) * 0.25;
      float lC = dot(lin, vec3(0.2126, 0.7152, 0.0722));
      float lHi = max(max(dot(n, vec3(0.2126, 0.7152, 0.0722)), dot(s, vec3(0.2126, 0.7152, 0.0722))),
        max(dot(e, vec3(0.2126, 0.7152, 0.0722)), dot(w, vec3(0.2126, 0.7152, 0.0722))));
      float lLo = min(min(dot(n, vec3(0.2126, 0.7152, 0.0722)), dot(s, vec3(0.2126, 0.7152, 0.0722))),
        min(dot(e, vec3(0.2126, 0.7152, 0.0722)), dot(w, vec3(0.2126, 0.7152, 0.0722))));
      float contrast = (max(lHi, lC) - min(lLo, lC)) / (max(lHi, lC) + 0.05);
      float amount = uSharpen * (1.0 - smoothstep(0.18, 0.62, contrast));
      lin = max(lin + (lin - ring) * amount, vec3(0.0));
    }
    lin += texture2D(tBright, vUv).rgb * uBloom;
    /* The second octave: the same light at a sixteenth of the resolution,
       blurred again. The tight pass above rims a bright ridge; this one is
       the wide, dim halo the air itself wears around a low sun — the part of
       a glow that a single small kernel can never reach. */
    lin += texture2D(tWide, vUv).rgb * uBloomWide;
    // The disabled ray target is black; skip its full-resolution fetch.
    if (uRays > 0.0) lin += texture2D(tRays, vUv).rgb * uRays;
    if (uFlare > 0.0) lin += lensFlare(vUv);

    /* The highlight shoulder, applied in linear light where it belongs.

       Snow under a key light of any strength runs straight off the top of
       the scale, and a channel that has clipped is a channel with no shape
       left in it — which on a surface that fills most of the frame means the
       hill loses every fold it had and reads as a sheet of paper. This is
       the film answer: everything under the knee is untouched and the range
       above it is compressed asymptotically towards one, so a lit face keeps
       rolling and never quite arrives. */
    /* …PER CHANNEL FOR THE SNOW, AND BY THE PEAK FOR EVERYTHING WITH A HUE.

       Run on each channel separately the curve is exactly right for a
       near-neutral surface and quietly wrong for a coloured one. Three
       channels of one colour sit at three different heights on the knee, so
       they are compressed by three different amounts: the one that was
       brightest loses the most, and the colour slides towards whichever
       channel was dimmest. An amber sun glow at (2.0, 1.2, 0.6) came out
       yellow, the alpenglow on the far faces went salmon, and the orange
       shell of the one violently coloured human being in the frame lost its
       chroma exactly when the sun was on it — the moments a low sun is for.

       Scaling the whole colour by what the curve does to its brightest
       channel keeps the ratios, and therefore the hue, exactly (the Khronos
       neutral operator's construction). But it is the wrong answer for snow,
       which is where this shoulder does most of its work: sunlit snow is
       (1.8, 1.9, 2.0) and a photograph renders it *white*, not as a
       compressed pale blue. Film gets there because its dyes do compress per
       channel, and the look of this mountain was tuned against that.

       So the two are blended by how saturated the colour is. Snow, cloud and
       haze sit under a saturation of about 0.2 and keep the per-channel
       curve untouched; the jacket, the glow and the dusk sky sit well above
       it and keep their hue. Nothing under the knee is affected by either,
       and both halves share the knee, so the blend cannot move a mid-tone.
       (No back-ticks in here: this comment is inside a template literal.) */
    vec3 knee = min(lin, vec3(uShoulder));
    vec3 over = max(lin - vec3(uShoulder), vec3(0.0));
    float room = 1.0 - uShoulder;
    vec3 perChannel = knee + room * (over / (over + vec3(room)));
    float peak = max(lin.r, max(lin.g, lin.b));
    vec3 byPeak = lin;
    if (peak > uShoulder) {
      float peakOver = peak - uShoulder;
      float newPeak = uShoulder + room * (peakOver / (peakOver + room));
      byPeak = lin * (newPeak / peak);
      /* A colour that is a long way over the top still has to arrive at
         white eventually — a saturated highlight that never desaturates is
         a neon sign, not light. Same rate as the Khronos operator. */
      float toWhite = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
      byPeak = mix(byPeak, vec3(newPeak), toWhite);
    }
    float chroma = (peak - min(lin.r, min(lin.g, lin.b))) / max(peak, 1e-4);
    lin = mix(perChannel, byPeak, smoothstep(0.22, 0.55, chroma));

    vec3 c = linearToSrgb(lin);

    // Grade: split-tone by luminance, then contrast about middle grey, then a
    // little saturation back on top of what the tone took out. Both tints
    // arrive normalised to luminance 1, so this shifts hue and nothing else —
    // a grade that darkens the picture is a bug, not a look.
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    vec3 tint = mix(uShadow, uHighlight, smoothstep(0.25, 0.85, l));
    vec3 tinted = c * tint;
    float tintedLuma = dot(tinted, vec3(0.2126, 0.7152, 0.0722));
    tinted *= l / max(tintedLuma, 0.001);
    c = mix(c, tinted, uTint);
    c = clamp((c - 0.5) * uContrast + 0.5, 0.0, 1.0);
    l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = clamp(mix(vec3(l), c, uSaturation), 0.0, 1.0);

    /* Impact shock and powder on the lens. The wash is intentionally short
       and mostly peripheral; camera motion supplies the violence while this
       supplies the material — cold, bright snow rather than a generic red
       damage flash. */
    float fall = clamp(uFall, 0.0, 1.0);
    if (fall > 0.001) {
      float powder = lensSnow(vUv);
      float mono = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(c, vec3(mono), fall * 0.16);
      c = mix(c, vec3(0.94, 0.975, 1.0), fall * 0.055);
      c = mix(c, vec3(0.91, 0.965, 1.0), powder * fall * 0.72);
    }

    // Vignette, measured on a square so it does not stretch on a wide screen
    vec2 d = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
    float edge = smoothstep(0.26, 0.95, dot(d, d) * 1.6);
    c *= 1.0 - min(0.78, uVignette + uSpeedVignette + fall * 0.1) * edge;
    c *= uFade;

    /* One temporal dither step before the 8-bit panel. Dusk fog, the night
       zenith and the storm's grey are long, nearly flat gradients, and a
       contrast-boosted 8-bit ramp steps visibly across them. Half an LSB of
       time-varying noise is below anything the eye can name and is exactly
       the amount that turns those contour lines back into gradient. */
    c += (jitter - 0.5) * (1.2 / 255.0);

    gl_FragColor = vec4(c, 1.0);
  }
`;

/* A tint that multiplies without dimming: divided through by its own
   luminance, so `c * tint` keeps c's brightness and only moves its hue. */
function normalizeHue(c) {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return l > 0.001 ? c.multiplyScalar(1 / l) : c;
}

function hueOnly(THREE, hex) {
  return normalizeHue(new THREE.Color(hex));
}

export function createRetro(THREE, renderer) {
  /* High dynamic range wherever the hardware allows it.

     An 8-bit scene target clamps the world's light at 1.0 before the post
     stack ever sees it, and that one clamp quietly disabled most of what the
     stack is for: the bright pass's threshold window runs to 1.13, so the
     sun's disc, a specular glint and a merely lit ridge all extracted the
     same; and the highlight shoulder had only 0.68..1.0 of range left to
     compress, so "snow runs off the top of the scale" was a comment, not a
     behaviour. Sixteen-bit float restores the scale's top. The extension is
     universal on real WebGL2 hardware; everything falls back to bytes —
     including MSAA, which some mobile GPUs refuse on float targets, checked
     per-format below rather than assumed. */
  renderer.info.autoReset = false;
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  // Area budgets alone can still exceed a low-limit GPU in a wide viewport.
  const validLimit = value => Number.isFinite(value) && value > 0 ? value : Infinity;
  const renderbufferLimit = validLimit(gl.getParameter?.(gl.MAX_RENDERBUFFER_SIZE));
  const viewportLimit = gl.getParameter?.(gl.MAX_VIEWPORT_DIMS);
  const textureLimit = validLimit(renderer.capabilities.maxTextureSize);
  const rasterWidth = Math.min(textureLimit, renderbufferLimit, validLimit(viewportLimit?.[0]));
  const rasterHeight = Math.min(textureLimit, renderbufferLimit, validLimit(viewportLimit?.[1]));
  const hdr = isWebGL2
    && (renderer.extensions.has('EXT_color_buffer_float')
      || renderer.extensions.has('EXT_color_buffer_half_float'));
  // Sample GPU work asynchronously, without gl.finish/readPixels or a query
  // every frame. The frame clock includes vsync; this reveals real headroom.
  let timer = null;
  let gpuQuery = null;
  let gpuPending = false;
  let gpuFrame = 0;
  let gpuSerial = 0;
  let gpuActive = 0;
  let gpuMs = null;
  let gpuShadowSample = false;
  let gpuFreshShadowMs = null;
  let gpuReusedShadowMs = null;
  let compositeReady = false;
  let compositeHasWide = false;

  function resetGpuTiming() {
    compositeReady = false;
    if (gpuQuery && !gl.isContextLost()) gl.deleteQuery(gpuQuery);
    timer = isWebGL2 && !gl.isContextLost()
      && renderer.extensions.has('EXT_disjoint_timer_query_webgl2')
      ? renderer.extensions.get('EXT_disjoint_timer_query_webgl2') : null;
    gpuQuery = timer ? gl.createQuery() : null;
    gpuPending = false;
    gpuFrame = 0;
    gpuActive = 0;
    gpuMs = gpuFreshShadowMs = gpuReusedShadowMs = null;
  }
  resetGpuTiming();
  // Three restores its own resources; raw WebGL queries need the same care.
  renderer.domElement?.addEventListener('webglcontextlost', resetGpuTiming);
  renderer.domElement?.addEventListener('webglcontextrestored', resetGpuTiming);

  // Main owns the complete frame boundary: its rider shadow and sky probe
  // precede the world/post render below. Boot, debug draws and a cached pause
  // composite have different costs and must never feed the quality governor.
  function beginGpuFrame(shadowUpdate = false) {
    if (!gpuQuery || gpuActive) return 0;
    // An odd cadence samples both phases of the 30 Hz shadow refresh. Keep
    // every WebGL timing call inside it; ordinary frames only advance a counter.
    if (++gpuFrame % 13 !== 0) return 0;
    if (gl.isContextLost()) {
      resetGpuTiming();
      return 0;
    }
    // Disjoint invalidates even a result that is not available yet, as well
    // as the old headroom estimate. Never wait for that result to clear it.
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
      gpuPending = false;
      gpuMs = gpuFreshShadowMs = gpuReusedShadowMs = null;
      return 0;
    }
    if (gpuPending && gl.getQueryParameter(gpuQuery, gl.QUERY_RESULT_AVAILABLE)) {
      const elapsed = gl.getQueryParameter(gpuQuery, gl.QUERY_RESULT) / 1e6;
      if (Number.isFinite(elapsed) && elapsed >= 0) {
        gpuMs = elapsed;
        if (gpuShadowSample) {
          gpuFreshShadowMs = gpuFreshShadowMs === null ? elapsed : gpuFreshShadowMs * 0.75 + elapsed * 0.25;
        } else {
          gpuReusedShadowMs = gpuReusedShadowMs === null ? elapsed : gpuReusedShadowMs * 0.75 + elapsed * 0.25;
        }
      } else {
        gpuMs = gpuFreshShadowMs = gpuReusedShadowMs = null;
      }
      gpuPending = false;
    }
    if (gpuPending || gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return 0;
    gl.beginQuery(timer.TIME_ELAPSED_EXT, gpuQuery);
    gpuShadowSample = shadowUpdate;
    gpuActive = ++gpuSerial;
    return gpuActive;
  }

  function endGpuFrame(token, complete = true) {
    // A skipped or nested scope cannot close someone else's active query.
    // Serial numbers survive resets so an old frame cannot end a new one.
    if (!token || token !== gpuActive) return;
    gpuActive = 0;
    if (gl.isContextLost()) {
      resetGpuTiming();
      return;
    }
    if (gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) !== gpuQuery) return;
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    const disjoint = gl.getParameter(timer.GPU_DISJOINT_EXT);
    gpuPending = complete && !disjoint;
    if (disjoint) gpuMs = gpuFreshShadowMs = gpuReusedShadowMs = null;
  }

  const targetOpts = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
    // Left in linear: the composite below does the one and only conversion,
    // so the grade happens in the space the eye reads and nothing double-
    // encodes on the way out
    colorSpace: THREE.LinearSRGBColorSpace,
  };

  const scene3d = new THREE.WebGLRenderTarget(BASE_W, BASE_H, targetOpts);
  // Depth is needed while drawing the world, but postprocessing only reads
  // colour. Resolving multisampled depth would copy an unused full-size
  // attachment every frame; keeping it transient also helps tiled GPUs.
  scene3d.resolveDepthBuffer = false;
  // The scene renders offscreen, so context antialiasing alone cannot smooth
  // its silhouettes. Use conservative WebGL2 MSAA and fall back cleanly to an
  // ordinary target on WebGL1 or hardware that exposes no samples. The
  // sample count is asked of the actual internal format: RGBA16F multisample
  // support is a per-GPU fact, not a WebGL2 guarantee.
  let maxSamples = 0;
  if (isWebGL2) {
    const fmt = hdr ? gl.RGBA16F : gl.RGBA8;
    const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, fmt, gl.SAMPLES);
    maxSamples = supported && supported.length ? supported[0] : 0;
  }
  /* Four samples on an ordinary panel, two on a dense one. At 2× density a
     geometric edge is already half the visual size, so the second doubling
     of MSAA buys the least visible smoothing in the frame while costing the
     most memory bandwidth — a native-res HDR target at 4× on an integrated
     GPU is most of its fill budget. Decided once at creation: the sample
     count of a live multisampled target cannot be re-picked cheaply, and a
     window dragged between panels is what the resolution governor is for. */
  const dense = (window.devicePixelRatio || 1) > 1.4;
  scene3d.samples = Math.min(MOBILE_RENDER || dense ? 2 : 4, maxSamples);

  const bright = new THREE.WebGLRenderTarget(BASE_W / 4, BASE_H / 4,
    { ...targetOpts, depthBuffer: false });
  const rays = new THREE.WebGLRenderTarget(BASE_W / 4, BASE_H / 4,
    { ...targetOpts, depthBuffer: false });
  // The other half of the ping-pong. A separable blur cannot read and write
  // the same attachment, and this is the cheapest surface in the frame.
  const blurTmp = new THREE.WebGLRenderTarget(BASE_W / 4, BASE_H / 4,
    { ...targetOpts, depthBuffer: false });
  /* The wide bloom octave: a sixteenth of the resolution, so its pixels are
     a 256th of the frame's and the two passes over them are effectively
     free. The tight quarter-res kernel rims a ridge; this is the halo. */
  const wide = new THREE.WebGLRenderTarget(BASE_W / 16, BASE_H / 16,
    { ...targetOpts, depthBuffer: false });
  const wideTmp = new THREE.WebGLRenderTarget(BASE_W / 16, BASE_H / 16,
    { ...targetOpts, depthBuffer: false });

  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: scene3d.texture },
      uTexel: { value: new THREE.Vector2(1 / BASE_W, 1 / BASE_H) },
      uThreshold: { value: GRADE.bloomThreshold },
    },
    vertexShader: VERT,
    fragmentShader: BRIGHT_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      tBright: { value: bright.texture },
      uTexel: { value: new THREE.Vector2(4 / BASE_W, 4 / BASE_H) },
      uDir: { value: new THREE.Vector2(1, 0) },
    },
    vertexShader: VERT,
    fragmentShader: BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const downMat = new THREE.ShaderMaterial({
    uniforms: {
      tBright: { value: bright.texture },
      uTexel: { value: new THREE.Vector2(4 / BASE_W, 4 / BASE_H) },
    },
    vertexShader: VERT,
    fragmentShader: DOWN_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const rayMat = new THREE.ShaderMaterial({
    uniforms: {
      tBright: { value: bright.texture },
      uSun: { value: new THREE.Vector2(0.5, 0.8) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uStrength: { value: 0 },
      uDecay: { value: GRADE.rayDecay },
      uDensity: { value: GRADE.rayDensity },
      uAspect: { value: BASE_W / BASE_H },
    },
    vertexShader: VERT,
    fragmentShader: RAY_FRAG,
    depthTest: false,
    depthWrite: false,
  });

  const material = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: scene3d.texture },
      tBright: { value: bright.texture },
      tWide: { value: wide.texture },
      tRays: { value: rays.texture },
      uShadow: { value: hueOnly(THREE, GRADE.shadowTint) },
      uHighlight: { value: hueOnly(THREE, GRADE.highlightTint) },
      uTint: { value: GRADE.tintStrength },
      uContrast: { value: GRADE.contrast },
      uSaturation: { value: GRADE.saturation },
      uVignette: { value: GRADE.vignette },
      uSpeedVignette: { value: 0 },
      uFade: { value: 1 },
      uBlur: { value: 0 },
      uAberration: { value: 0 },
      uSharpen: { value: GRADE.sharpen },
      uBloom: { value: GRADE.bloom },
      uBloomWide: { value: GRADE.bloomWide },
      uTime: { value: 0 },
      uRays: { value: GRADE.rays },
      uShoulder: { value: GRADE.shoulder },
      uFall: { value: 0 },
      uFallSeed: { value: 0 },
      uFocus: { value: new THREE.Vector2(0.5, 0.32) },
      uResolution: { value: new THREE.Vector2(BASE_W, BASE_H) },
      uFlareSun: { value: new THREE.Vector2(0.5, 0.8) },
      uFlareColor: { value: new THREE.Color(1, 1, 1) },
      uFlare: { value: 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const gradeShadow = new THREE.Color(GRADE.shadowTint);
  const gradeHighlight = new THREE.Color(GRADE.highlightTint);
  const gradeShadowTarget = new THREE.Color();
  const gradeHighlightTarget = new THREE.Color();
  const gradeWhite = new THREE.Color(0xffffff);

  // One covering triangle preserves UVs without the quad's diagonal, where
  // helper fragments otherwise execute these fullscreen shaders twice.
  const fullscreen = new THREE.BufferGeometry();
  fullscreen.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, -1, 0, 3, -1, 0, -1, 3, 0,
  ], 3));
  fullscreen.setAttribute('uv', new THREE.Float32BufferAttribute([
    0, 0, 2, 0, 0, 2,
  ], 2));
  const quad = new THREE.Mesh(fullscreen, material);
  quad.frustumCulled = false;
  const post = new THREE.Scene();
  post.add(quad);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const passQuad = new THREE.Mesh(fullscreen, brightMat);
  passQuad.frustumCulled = false;
  const passScene = new THREE.Scene();
  passScene.add(passQuad);
  let raysLive = false;
  let halo = 1;

  let width = BASE_W;
  let height = BASE_H;
  let displayWidth = BASE_W;
  let displayHeight = BASE_H;
  let dpr = 1;
  let scale = RENDER.maxScale;
  let averageFrame = 1 / 60;
  let slowFor = 0;
  let fastFor = 0;
  let stallRun = 0;   // consecutive frames past the stall threshold
  // Where the current walk down began, and its slowest frame time — see the
  // note on the floor in `updatePerformance`.
  let descentFrom = 0;
  let descentFrame = 0;
  let capped = false;      // the last walk to the floor bought nothing…
  let cappedFrame = 0;     // …and the frame time it found there
  let failedScale = 0;     // the scale that last proved too slow…
  let retryAfter = 6;      // …and the comfortable seconds owed before retrying it
  let sized = false;
  let fallFx = 0;
  let fallHold = 0;
  let fadeTarget = 1;

  // MediaQueryList.matches stays live when the OS preference changes.
  const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  const DIR_H = new THREE.Vector2(1, 0);
  const DIR_V = new THREE.Vector2(0, 1);
  const quarterTexel = new THREE.Vector2();
  const sixteenthTexel = new THREE.Vector2();

  /* Full-window, native-resolution output.

     `displayWidth/Height` are the panel-sized backing store. The world targets
     normally match them exactly; phones start with a smaller world budget.
     On a struggling GPU only the world targets step down further. The canvas
     covers the whole visual viewport and the separate HUD remains sharp.
     A hard 4K pixel budget
     prevents a high-DPI desktop from accidentally asking for an 8K frame. */
  function resizeTargets(touchCanvas) {
    compositeReady = false;
    const worldScale = Math.min(1, RENDER.worldMaxPixelRatio / dpr,
      Math.sqrt(RENDER.worldMaxPixels / (displayWidth * displayHeight)));
    width = Math.max(2, Math.round(displayWidth * worldScale * scale));
    height = Math.max(2, Math.round(displayHeight * worldScale * scale));

    scene3d.setSize(width, height);
    const bw = Math.max(1, Math.floor(width / 4));
    const bh = Math.max(1, Math.floor(height / 4));
    bright.setSize(bw, bh);
    rays.setSize(bw, bh);
    blurTmp.setSize(bw, bh);
    const ww = Math.max(1, Math.floor(width / 16));
    const wh = Math.max(1, Math.floor(height / 16));
    wide.setSize(ww, wh);
    wideTmp.setSize(ww, wh);

    quarterTexel.set(1 / bw, 1 / bh);
    sixteenthTexel.set(1 / ww, 1 / wh);

    material.uniforms.uResolution.value.set(width, height);
    rayMat.uniforms.uAspect.value = width / height;
    brightMat.uniforms.uTexel.value.set(1 / width, 1 / height);
    downMat.uniforms.uTexel.value = quarterTexel;
    blurMat.uniforms.uTexel.value = quarterTexel;

    /* The canvas and final grade stay at the panel's resolution. On a slow
       GPU only the 3D and lighting targets step down, then `tDiffuse` is
       reconstructed once through linear sampling. HUD and final colour remain
       crisp while the governor reduces the part of the frame that is costly.

       The canvas itself is only touched when the display size genuinely
       changed. Three's `setSize` reassigns the backing store unconditionally,
       which clears the drawing buffer — and the governor calls this on the
       exact frame it already judged slow, so a scale step was paying for a
       canvas reallocation it never needed. */
    if (touchCanvas) {
      renderer.setPixelRatio(1);
      renderer.setSize(displayWidth, displayHeight, false);
    }
    renderer.setRenderTarget(rays);
    renderer.clear();
    renderer.setRenderTarget(null);
    raysLive = false;
    RENDER.buffer.width = width;
    RENDER.buffer.height = height;
  }

  function setSize(cssW, cssH) {
    const nextCssW = Math.max(1, cssW);
    const nextCssH = Math.max(1, cssH);
    const rawDpr = Math.min(RENDER.maxPixelRatio, window.devicePixelRatio || 1);
    const pixelBudget = RENDER.maxPixels || 3840 * 2160;
    const budgetDpr = Math.sqrt(pixelBudget / (nextCssW * nextCssH));
    const nextDpr = Math.min(Math.max(0.5, Math.min(rawDpr, budgetDpr)),
      rasterWidth / nextCssW, rasterHeight / nextCssH);
    const nextDisplayW = Math.max(2, Math.round(nextCssW * nextDpr));
    const nextDisplayH = Math.max(2, Math.round(nextCssH * nextDpr));

    if (!sized || nextDisplayW !== displayWidth
      || nextDisplayH !== displayHeight || nextDpr !== dpr) {
      dpr = nextDpr;
      displayWidth = nextDisplayW;
      displayHeight = nextDisplayH;
      resizeTargets(true);
      sized = true;
    }

    return {
      width,
      height,
      displayWidth,
      displayHeight,
      dpr,
      scale,
      pixel: 1,
    };
  }

  /* A conservative dynamic-resolution governor. It reacts to sustained frame
     pressure, never a single terrain refill, and walks in small enough steps
     that the change is not visible through motion. Returning true lets the
     diagnostics know the backing store changed; camera aspect is unchanged. */
  function updatePerformance(dt, active = true) {
    /* This is the one consumer that receives the *unclamped* frame delta —
       `main.js` caps the simulation dt at 0.05, and against that clamp a
       stall guard is unsatisfiable: a genuine stall arrives looking exactly
       like a heavy frame, and rejecting the ceiling instead disables the
       governor for any device sustainedly below 20 fps, which is precisely
       the device it exists for. With the real duration the two are
       distinguishable again: a quarter of a second is a tab switch or a GC
       pause and is ignored; anything under it is honest rendering load and
       feeds the average. */
    if (!active || dt <= 0) return false;
    /* One quarter-second frame is a tab switch or a GC pause and is ignored.
       A *run* of them is not a stall, it is the machine's honest speed — and
       rejecting those too made the governor blind to any GPU sustainedly
       below 4 fps, which is precisely the GPU it exists for. The first two
       long frames are still forgiven; from the third the time is fed in,
       capped, so the average responds without a single real hitch ever
       dragging it. */
    if (dt > 0.25) {
      stallRun += 1;
      if (stallRun < 3) return false;
      dt = 0.25;
    } else {
      stallRun = 0;
    }
    averageFrame += (dt - averageFrame) * (1 - Math.exp(-dt * 2.5));

    // A persistent 50 FPS is already visibly uneven on a 60 Hz display.
    // Keep hysteresis around 60, while still ignoring isolated refill hitches.
    if (averageFrame > 1 / 55) {
      // Bounded: only its crossing of 1.6 s is read, and a capped minute
      // banked here would walk the scale down the moment the cap lifted.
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

    /* A slow frame clock is not always a slow GPU. It includes vsync, so a
       50 Hz panel, a power saver's 30 fps cap or a busy CPU all read exactly
       like an overloaded GPU — and were answered by walking down to the
       minimum scale: a third of the pixels, for no frames at all. Where the
       GPU's own time is known, a GPU that is mostly idle vetoes the walk.
       Where it is not, the walk is judged when it reaches the floor: no
       faster than where it began means resolution was never the problem, so
       it goes back up and stays there until the frame rate is free again. */
    // So does a frame clearly faster than the one the cap was found at: a cap
    // that lifts onto a GPU that cannot hold 57 Hz never reads as fast, and
    // left latched the walk that would now buy frames would never start. The
    // slow time banked under the cap says nothing about what came after it.
    if (capped && averageFrame < cappedFrame * 0.85) {
      capped = false;
      slowFor = 0;
    }
    const gpuBound = gpuMs === null || gpuMs / 1000 > averageFrame * 0.6;
    let next = scale;
    if (slowFor > 1.6 && gpuBound && !capped) {
      if (scale > RENDER.minScale) {
        // The slowest the walk has seen, not where it began: a load that
        // grew on the way down must not read as resolution doing nothing.
        if (!descentFrom) {
          descentFrom = scale;
          descentFrame = 0;
        }
        descentFrame = Math.max(descentFrame, averageFrame);
        // A scale that fails again waits twice as long before its next try,
        // rather than costing a second of dropped frames every few seconds.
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
    } else if (scale < RENDER.maxScale) {
      const up = Math.min(RENDER.maxScale, Math.round((scale + 0.05) * 20) / 20);
      if (fastFor > (up > failedScale - 0.01 ? retryAfter : 6)) next = up;
    }
    if (next === scale) return false;

    scale = next;
    slowFor = 0;
    fastFor = 0;
    resizeTargets(false);
    return true;
  }

  /* The world is drawn into `scene3d`, never straight to the canvas, and a
     program is keyed by where it writes. Compiled against the canvas, every
     warmed shader was the wrong one, and whatever first came into view on the
     run had its own built there and then: a freeze on the snow. */
  function compile(worldScene, worldCamera) {
    renderer.setRenderTarget(scene3d);
    renderer.compile(worldScene, worldCamera);
    renderer.setRenderTarget(null);
  }

  function render(worldScene, worldCamera) {
    compositeReady = false;
    let renderedWide = false;
    // Every post shader covers its target completely. Clear the world once;
    // autoClear otherwise clears it twice and each fullscreen pass again.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.setRenderTarget(scene3d);
      renderer.clear();
      renderer.render(worldScene, worldCamera);

      // Bright pass, blur, then the march. All three stay at quarter resolution
      // while the scene and the final composite remain native.
      passQuad.material = brightMat;
      renderer.setRenderTarget(bright);
      renderer.render(passScene, flat);

      // Across, then down, and back into `bright` so everything downstream —
      // the march and the composite — reads one buffer and neither has to know
      // this happened.
      passQuad.material = blurMat;
      blurMat.uniforms.tBright.value = bright.texture;
      blurMat.uniforms.uTexel.value = quarterTexel;
      blurMat.uniforms.uDir.value = DIR_H;
      renderer.setRenderTarget(blurTmp);
      renderer.render(passScene, flat);

      blurMat.uniforms.tBright.value = blurTmp.texture;
      blurMat.uniforms.uDir.value = DIR_V;
      renderer.setRenderTarget(bright);
      renderer.render(passScene, flat);

      // Fade out the wide halo under sustained GPU pressure, saving three
      // passes while preserving the tight bloom and avoiding a visible switch.
      const wideBloom = halo > 0.002;
      renderedWide = wideBloom;
      material.uniforms.uBloomWide.value = GRADE.bloomWide * halo;
      if (wideBloom) {
        /* The halo octave: a real filtered downsample, then the two blurs. */
        passQuad.material = downMat;
        renderer.setRenderTarget(wide);
        renderer.render(passScene, flat);

        passQuad.material = blurMat;
        blurMat.uniforms.tBright.value = wide.texture;
        blurMat.uniforms.uTexel.value = sixteenthTexel;
        blurMat.uniforms.uDir.value = DIR_H;
        renderer.setRenderTarget(wideTmp);
        renderer.render(passScene, flat);

        blurMat.uniforms.tBright.value = wideTmp.texture;
        blurMat.uniforms.uDir.value = DIR_V;
        renderer.setRenderTarget(wide);
        renderer.render(passScene, flat);
      }

      // Restore the quarter-res texel for next frame's tight pair.
      blurMat.uniforms.uTexel.value = quarterTexel;

      const raysVisible = rayMat.uniforms.uStrength.value > 0.001;
      material.uniforms.uRays.value = raysVisible ? GRADE.rays : 0;
      if (raysVisible) {
        passQuad.material = rayMat;
        renderer.setRenderTarget(rays);
        renderer.render(passScene, flat);
        raysLive = true;
      } else if (raysLive) {
        renderer.setRenderTarget(rays);
        renderer.clear();
        raysLive = false;
      }

      renderer.setRenderTarget(null);
      renderer.render(post, flat);
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    }
    compositeHasWide = renderedWide;
    compositeReady = true;
  }

  // A paused world is unchanged while the menu and lens overlay fade. Reuse
  // its HDR/light targets and redraw only the final composite.
  function renderComposite() {
    if (!compositeReady || (halo > 0.002 && !compositeHasWide)) return false;
    compositeReady = false;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      material.uniforms.uBloomWide.value = GRADE.bloomWide * halo;
      quad.material = material;
      renderer.setRenderTarget(null);
      renderer.render(post, flat);
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
    }
    compositeReady = true;
    return true;
  }

  /* Used to dip the whole picture behind a menu, so the game reads as
     paused rather than as stopped. */
  function fade(v) {
    fadeTarget = Math.min(1, Math.max(0, v));
  }

  /* One impact pulse, weighted by the same 0..1 severity as the crash mix.
     A small floor keeps a slow spill legible; the quick hold catches at least
     a few frames on a fast display before the exponential decay begins. */
  function crash(strength = 1) {
    const s = Math.min(1, Math.max(0, strength));
    const motion = motionPreference?.matches ? 0.62 : 1;
    // Powder already on the glass stays where it landed: re-rolling the seed
    // while the last overlay is still fading teleported all seven marks to
    // new positions mid-fade. A fresh pattern only arrives on a clean lens.
    if (fallFx < 0.06) material.uniforms.uFallSeed.value = Math.random() * 97;
    fallFx = Math.max(fallFx, (0.22 + s * 0.78) * motion);
    fallHold = Math.max(fallHold, 0.055 + s * 0.055);
    material.uniforms.uFall.value = fallFx;
  }

  function clearCrash() {
    // A restart cuts to a fresh rider; pause/resume still lets the existing
    // lens snow decay naturally through updateEffects.
    fallFx = 0;
    fallHold = 0;
    material.uniforms.uFall.value = 0;
  }

  function updateEffects(dt, active = true) {
    if (dt <= 0) return;
    if (motionPreference?.matches) fallFx = Math.min(fallFx, 0.62);
    halo += ((scale > 0.75 ? 1 : 0) - halo) * (1 - Math.exp(-5 * dt));
    /* Menu dimming is part of the picture, not a state switch. It keeps
       advancing while simulation is paused; `main.js` renders those few
       settling frames and then returns to the single frozen pause frame. */
    const fadeNow = material.uniforms.uFade.value;
    const fadeNext = fadeNow + (fadeTarget - fadeNow) * (1 - Math.exp(-13 * dt));
    material.uniforms.uFade.value = Math.abs(fadeTarget - fadeNext) < 0.001
      ? fadeTarget : fadeNext;
    /* The lens snow is a lens fact too, for the same reason as the fade —
       and a wipeout is exactly when a player reaches for Escape. Decayed
       only while active, the full-strength powder wash froze on the glass
       the moment the game paused and sat over the pause menu (and the
       resumed run) indefinitely. */
    if (fallHold > 0) {
      fallHold = Math.max(0, fallHold - dt);
    } else if (fallFx > 0) {
      fallFx *= Math.exp(-2.65 * dt);
      if (fallFx < 0.002) fallFx = 0;
    }
    material.uniforms.uFall.value = fallFx;
    if (!active) return;
    // The dither's clock. Wrapped well inside float precision; the exact
    // period is irrelevant, only that consecutive frames differ.
    material.uniforms.uTime.value = (material.uniforms.uTime.value + dt) % 64;
  }

  /* Where the sun is on screen, in UV, and how much of it is getting through.
     `sky.js` owns that answer because it owns the sun; this only marches
     towards whatever it is told. Strength of zero skips the pass entirely. */
  function setSun(x, y, strength, color) {
    compositeReady = false;
    rayMat.uniforms.uSun.value.set(x, y);
    rayMat.uniforms.uStrength.value = strength;
    // The sun's own stop, straight from the weather — so the shafts follow
    // it from white noon to amber dusk without owning a colour of their own.
    if (color) rayMat.uniforms.uSunColor.value.copy(color);
    // The lens flares only for a sun that is inside the frame
    const inFrame = x > 0 && x < 1 && y > 0 && y < 1;
    // `|| 0`: the detail check runs this against a config from before the flare
    material.uniforms.uFlare.value = inFrame ? (GRADE.flare || 0) * Math.min(1, strength) : 0;
    material.uniforms.uFlareSun.value.set(x, y);
    if (color) material.uniforms.uFlareColor.value.copy(color);
  }

  /* The split tone belongs to the atmosphere it is grading. A fixed cobalt
     multiplier stacked on the lee-side albedo, hemisphere fill and terrain
     shadow, so clear-day walls went navy while dusk painted every surface
     magenta. Derive two quiet hues from the live sky/key and let the strength
     fall at low sun and in weather. The weather itself is continuous, and the
     short exponential here also makes debug/pause time moves glide. */
  function setGrade(w, dt = 1 / 60) {
    gradeShadowTarget.copy(w.mid).lerp(gradeWhite, 0.55);
    gradeHighlightTarget.copy(w.key).lerp(gradeWhite, 0.80);
    normalizeHue(gradeShadowTarget);
    normalizeHue(gradeHighlightTarget);

    const elevationRaw = Math.min(1, Math.max(0, (w.elevation - 0.08) / 0.38));
    const elevation = elevationRaw * elevationRaw * (3 - 2 * elevationRaw);
    const daylight = 0.11 + 0.09 * elevation;
    const clearStrength = daylight + (0.13 - daylight) * w.night;
    const stormRaw = Math.min(1, Math.max(0, w.storm));
    const storm = stormRaw * stormRaw * (3 - 2 * stormRaw);
    const targetStrength = Math.min(
      GRADE.tintStrength,
      clearStrength + (0.06 - clearStrength) * storm,
    );
    const alpha = dt <= 0 ? 1 : 1 - Math.exp(-6 * dt);
    gradeShadow.lerp(gradeShadowTarget, alpha);
    gradeHighlight.lerp(gradeHighlightTarget, alpha);
    material.uniforms.uShadow.value.copy(gradeShadow);
    material.uniforms.uHighlight.value.copy(gradeHighlight);
    material.uniforms.uTint.value += (targetStrength - material.uniforms.uTint.value) * alpha;
  }

  /* Projected centre of the rider. Keeping this dynamic matters in the air,
     where the chase framing opens and the body moves through the lower third
     of the picture rather than sitting at a fixed HUD coordinate. */
  function setFocus(x, y) {
    material.uniforms.uFocus.value.set(
      Math.min(0.95, Math.max(0.05, x)),
      Math.min(0.95, Math.max(0.05, y)),
    );
  }

  /* How fast the run is, so the velocity blur knows whether it has been
     earned. Squared, so it arrives late and then arrives properly rather
     than creeping in across the whole speed range — and never saturating, so
     it keeps answering a rider who is still accelerating. */
  function setSpeed(speed) {
    // Asymptotic rather than clamped — see `GRADE.blurSpan`. One `blurSpan`
    // past `blurFrom` is halfway, and nothing ever finishes arriving.
    const over = Math.max(0, speed - GRADE.blurFrom);
    const t = over / (over + GRADE.blurSpan);
    const eased = t * t * (3 - 2 * t);
    const motion = motionPreference?.matches ? 0 : 1;
    material.uniforms.uBlur.value = eased * eased * GRADE.blurAmount * motion;
    material.uniforms.uAberration.value = Math.pow(eased, 1.35)
      * GRADE.aberration * motion;
    material.uniforms.uSpeedVignette.value = Math.pow(eased, 1.2)
      * GRADE.speedVignette;
  }

  return {
    setSize,
    beginGpuFrame,
    endGpuFrame,
    compile,
    render,
    renderComposite,
    fade,
    crash,
    clearCrash,
    updateEffects,
    setSun,
    setGrade,
    setFocus,
    setSpeed,
    updatePerformance,
    get width() { return width; },
    get height() { return height; },
    get displayWidth() { return displayWidth; },
    get displayHeight() { return displayHeight; },
    get dpr() { return dpr; },
    get scale() { return scale; },
    get samples() { return scene3d.samples; },
    get flare() {
      const u = material.uniforms;
      return { strength: u.uFlare.value, x: u.uFlareSun.value.x, y: u.uFlareSun.value.y };
    },
    get frameMs() { return averageFrame * 1000; },
    get gpuMs() { return gpuMs; },
    get gpuFreshShadowMs() { return gpuFreshShadowMs; },
    get gpuReusedShadowMs() { return gpuReusedShadowMs; },
    get pixel() { return 1; },
    get blur() { return material.uniforms.uBlur.value; },
    get aberration() { return material.uniforms.uAberration.value; },
    get speedVignette() { return material.uniforms.uSpeedVignette.value; },
    get rayStrength() { return rayMat.uniforms.uStrength.value; },
    get fallEffect() { return material.uniforms.uFall.value; },
    get animating() {
      // Both lens facts: the menu dim, and any crash powder still clearing
      // off the glass. `main.js` keeps rendering paused frames while either
      // is moving, then settles on the single frozen pause frame.
      return Math.abs(fadeTarget - material.uniforms.uFade.value) >= 0.001
        || fallFx > 0;
    },
    // Kept for diagnostics compatibility now that AO is a neutral input.
    get aoStrength() { return 0; },
  };
}
