import * as THREE from 'three';

const fullscreenVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const brightFragment = `
uniform sampler2D tScene;
uniform sampler2D tReflection;
uniform sampler2D tDepth;
uniform bool uReflect;
uniform float uSunGain;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
void main() {
  // Four bilinear samples cover the entire 4x4 source footprint.
  vec3 c = (
    texture2D(tScene, vUv - uTexel).rgb +
    texture2D(tScene, vUv + vec2(uTexel.x, -uTexel.y)).rgb +
    texture2D(tScene, vUv + vec2(-uTexel.x, uTexel.y)).rgb +
    texture2D(tScene, vUv + uTexel).rgb
  ) * 0.25;
  c = max(c, vec3(0.0));
  if (uReflect) c += texture2D(tReflection, vUv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp(luma - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = (soft * soft) / max(4.0 * uKnee, 0.0001);
  float contrib = max(soft, luma - uThreshold) / max(luma, 0.0001);
  vec3 outColor = c * max(contrib, 0.0);
  float maxLuma = max(outColor.r, max(outColor.g, outColor.b));
  if (maxLuma > 6.0) outColor *= 6.0 / maxLuma;
  // Carry fractional sky coverage in bloom's spare channel. Bright surfaces
  // still bloom, but only gaps between the trees can produce sun shafts.
  float sky = 0.0;
  if (uSunGain > 0.0) {
    vec4 depth = vec4(
      texture2D(tDepth, vUv - uTexel).r,
      texture2D(tDepth, vUv + vec2(uTexel.x, -uTexel.y)).r,
      texture2D(tDepth, vUv + vec2(-uTexel.x, uTexel.y)).r,
      texture2D(tDepth, vUv + uTexel).r
    );
    sky = dot(step(0.999999, depth), vec4(0.25));
  }
  gl_FragColor = vec4(outColor, sky);
}`;

const blurFragment = `
uniform sampler2D tInput;
uniform sampler2D tBright;
uniform vec2 uTexelOffset;
uniform bool uCombine;
uniform float uSunGain;
uniform vec2 uSunUV;
uniform float uSunOpenness;
uniform float uAspect;
uniform vec2 uSunRadius;
varying vec2 vUv;
void main() {
  // Two Kawase blur passes. The first already filters the sky mask on
  // both axes, including the thin gaps along the horizon.
  vec2 diagonal = vec2(uTexelOffset.x, -uTexelOffset.y);
  vec4 sum = texture2D(tInput, vUv) * 0.25;
  sum += (texture2D(tInput, vUv + uTexelOffset) + texture2D(tInput, vUv - uTexelOffset)
        + texture2D(tInput, vUv + diagonal) + texture2D(tInput, vUv - diagonal)) * 0.1875;
  if (!uCombine) {
    gl_FragColor = sum;
    return;
  }

  // Finish all low-frequency lighting in the second blur. The full-size
  // composite only needs one filtered sample, even looking into the sun.
  vec3 glow = (texture2D(tBright, vUv).rgb * 0.45 + sum.rgb * 0.75) * 0.30;
  if (uSunGain > 0.0) {
    // Estimate how much of the disc is visible, including partial coverage
    // of the four filtered samples around the centre.
    float visibility = 0.25 * (
      texture2D(tBright, uSunUV - uSunRadius).a +
      texture2D(tBright, uSunUV + vec2(uSunRadius.x, -uSunRadius.y)).a +
      texture2D(tBright, uSunUV + vec2(-uSunRadius.x, uSunRadius.y)).a +
      texture2D(tBright, uSunUV + uSunRadius).a
    );
    vec2 delta = (vUv - uSunUV) * vec2(uAspect, 1.0);
    float d = length(delta);
    float halo = exp(-d * 3.4) * 0.10 + exp(-d * 11.0) * 0.20;
    float streak = exp(-abs(delta.y) * 26.0 - abs(delta.x) * 2.1) * 0.07;
    glow += vec3(1.0, 0.80, 0.48) * (halo + streak) * uSunGain * visibility * uSunOpenness;

    // Sample toward the sun through the filtered sky mask. Keep scattered
    // light from nearby openings when a branch crosses the disc itself.
    vec2 ray = (uSunUV - vUv) * 0.06;
    vec3 shafts = vec3(0.0);
    for (int i = 1; i <= 8; i++) {
      vec4 tap = texture2D(tInput, vUv + ray * float(i));
      shafts += tap.rgb * tap.a * (0.25 - 0.028 * float(i));
    }
    float scatter = uSunGain * exp(-d * 1.35) * (0.35 + 0.65 * uSunOpenness);
    glow += shafts * vec3(1.06, 0.90, 0.68) * scatter * (0.12 + 0.18 * visibility);
  }
  gl_FragColor = vec4(glow, 1.0);
}`;

// Precompute the spiral once. Each fragment rotates all eight offsets by
// the same angle, so the kernel only needs a single sine and cosine pair.
const spiral = Array.from({ length: 8 }, (_, i) => {
  const radius = Math.sqrt((i + 0.5) / 8), angle = i * 2.399963;
  return `vec2(${(radius * Math.cos(angle)).toFixed(7)}, ${(radius * Math.sin(angle)).toFixed(7)})`;
}).join(',\n  ');

// Ambient obscurance estimated from the depth buffer alone (after McGuire's
// scalable ambient obscurance). It darkens creases and contact areas that the
// sun shadow maps and the sky light cannot resolve: under the car, at the foot
// of walls, fences and trunks, and between grass tufts.
const obscuranceFragment = `
uniform sampler2D tDepth;
uniform mat4 uProjection;
varying vec2 vUv;
const vec2 spiral[8] = vec2[8](${spiral});

// A half-resolution pixel centre sits on the corner of four depth texels, and
// which one a nearest lookup returns flips with rounding, leaving stripes on
// the road. Pick the texel explicitly and rebuild the position at its centre.
vec3 viewPosition(vec2 uv) {
  vec2 size = vec2(textureSize(tDepth, 0));
  vec2 texel = clamp(floor(uv * size + 0.25), vec2(0.0), size - 1.0);
  float z = uProjection[3][2] / (texelFetch(tDepth, ivec2(texel), 0).x * 2.0 - 1.0 + uProjection[2][2]);
  return vec3(((texel + 0.5) / size * 2.0 - 1.0) * z / vec2(uProjection[0][0], uProjection[1][1]), -z);
}

void main() {
  vec3 p = viewPosition(vUv);
  float distance = -p.z;
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  // Beyond this range the haze hides contact shading, and the sky has none.
  if (distance > 150.0) {
    gl_FragColor = vec4(1.0, 1.0, 0.0, 1.0);
    return;
  }
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 reach = 0.5 * 0.85 * vec2(uProjection[0][0], uProjection[1][1]) / distance;
  mat2 rotate = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    vec3 v = viewPosition(vUv + rotate * spiral[i] * reach) - p;
    sum += max(0.0, dot(v, n) - 0.012 * distance) / (dot(v, v) + 0.02) * step(dot(v, v), 2.2);
  }
  // The eight samples spread too far apart over the dashboard to mean anything.
  float open = mix(1.0, clamp(1.0 - 0.34 * sum, 0.0, 1.0), smoothstep(1.0, 1.7, distance));
  // Log depth gives the nearby contact shadows more of the eight bits.
  float depth = log2(1.0 + distance) / log2(151.0);
  gl_FragColor = vec4(mix(open, 1.0, smoothstep(90.0, 150.0, distance)), depth, 0.0, 1.0);
}`;

// The rotated sample pattern leaves grain. Average neighbours at a similar
// depth, so the shade does not bleed across the outline of the car.
const obscuranceBlurFragment = `
uniform sampler2D tInput;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 centre = texture2D(tInput, vUv).rg;
  if (centre.g == 1.0) {
    gl_FragColor = vec4(1.0);
    return;
  }
  float sum = centre.r, weight = 1.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      if (x == 0 && y == 0) continue;
      vec2 tap = texture2D(tInput, vUv + vec2(float(x), float(y)) * uTexel).rg;
      float w = max(0.0, 1.0 - abs(tap.g - centre.g) * 32.0);
      sum += tap.r * w;
      weight += w;
    }
  }
  gl_FragColor = vec4(sum / weight, 0.0, 0.0, 1.0);
}`;

// Wet tarmac mirrors what is on screen. The road writes how much of a mirror
// each pixel is into the alpha of the scene, above the 1.0 of everything else
// (leaves write less than 1.0), and this pass follows the
// reflected ray through the depth buffer. A ray that leaves the screen or
// reaches the sky takes its colour from the sky panorama instead.
const reflectionFragment = `
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tSky;
uniform mat4 uProjection;
uniform mat3 uViewToWorld;
uniform vec3 uCameraPosition;
uniform float uSkyShade;
varying vec2 vUv;

float sceneDistance(vec2 uv) {
  return uProjection[3][2] / (texture2D(tDepth, uv).x * 2.0 - 1.0 + uProjection[2][2]);
}

void main() {
  float mirror = texture2D(tScene, vUv).a - 1.0;
  if (mirror < 0.02) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float z = sceneDistance(vUv);
  vec3 p = vec3((vUv * 2.0 - 1.0) * z / vec2(uProjection[0][0], uProjection[1][1]), -z);
  vec3 view = normalize(p);
  vec3 world = uCameraPosition + uViewToWorld * p;
  // Standing water is a clean mirror. A damp film scatters, which shows as
  // grain here and softens when the half-size result is enlarged.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float scatter = mix(0.02, 0.004, smoothstep(0.45, 0.95, mirror));
  vec3 up = vec3(sin(world.x * 3.1 + world.z * 1.7) * 0.006 + (grain - 0.5) * scatter, 1.0,
    cos(world.z * 2.6 - world.x * 1.3) * 0.006 + (fract(grain * 7.13) - 0.5) * scatter);
  vec3 n = normalize(up * uViewToWorld);
  vec3 ray = reflect(view, n);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(-view, n), 0.0), 4.0);

  vec3 skyward = uViewToWorld * ray;
  vec2 skyUv = vec2(atan(skyward.z, skyward.x) * 0.15915494 + 0.5, asin(clamp(skyward.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  vec3 colour = min(textureLod(tSky, skyUv, 0.0).rgb, vec3(12.0)) * uSkyShade;

  float stride = 0.4, t = 0.0;
  for (int i = 0; i < 20; i++) {
    t += stride;
    vec3 q = p + ray * t;
    if (q.z > -0.2) break;
    vec4 clip = uProjection * vec4(q, 1.0);
    vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float behind = -q.z - sceneDistance(uv);
    // Something far in front of the ray, like the car, is not in its way.
    if (behind > 0.0 && behind < stride * 1.5 + 1.0) {
      float near = t - stride, far = t;
      for (int k = 0; k < 4; k++) {
        float middle = (near + far) * 0.5;
        q = p + ray * middle;
        clip = uProjection * vec4(q, 1.0);
        uv = clip.xy / clip.w * 0.5 + 0.5;
        if (-q.z > sceneDistance(uv)) far = middle; else near = middle;
      }
      float inside = smoothstep(0.0, 0.08, min(uv.x, 1.0 - uv.x)) * smoothstep(0.0, 0.1, 1.0 - uv.y);
      colour = mix(colour, min(texture2D(tScene, uv).rgb, vec3(12.0)), inside);
      break;
    }
    stride *= 1.3;
  }
  gl_FragColor = vec4(colour * fresnel * mirror, 1.0);
}`;

const compositeFragment = `
uniform sampler2D tScene;
uniform bool uMinimal;
uniform sampler2D tGlow;
uniform bool uReflect;
uniform sampler2D tObscurance;
uniform sampler2D tReflection;
uniform sampler2D tDepth;
uniform mat4 uProjection;
uniform mat4 uReproject;
uniform vec4 uCar;
uniform float uShutter;
uniform float uObscurance;
uniform float uTime;
uniform vec2 uInvRes;
uniform float uExposure;
uniform float uImpact;
uniform float uVignette;
uniform float uAspect;
uniform float uRain;
uniform float uGlassLength;
uniform vec3 uGlassOrigin;
uniform vec3 uGlassRight;
uniform vec3 uGlassUp;
uniform vec2 uGlassHalves;
uniform vec4 uPivots;
uniform vec2 uReach;
uniform vec2 uSweep;
uniform vec2 uFocus;
varying vec2 vUv;

// How far out of focus this pixel is, in screen heights, and its distance.
// Everything within a car's length of the sharp plane stays sharp.
vec2 defocus(vec2 uv) {
  float z = uProjection[3][2] / (texture2D(tDepth, uv).x * 2.0 - 1.0 + uProjection[2][2]);
  return vec2(uFocus.y * clamp((abs(1.0 - uFocus.x / z) - 0.3) * 1.6, 0.0, 1.0), z);
}

// One gathering pass over a spiral (after Dennis Gustafsson). Only a picture
// frozen in the replay uses it, so it can afford the samples.
vec3 lensBlur(vec2 uv) {
  vec2 here = defocus(uv);
  vec3 sum = max(texture2D(tScene, uv).rgb, vec3(0.0));
  float total = 1.0;
  for (int i = 0; i < 96; i++) {
    float reach = sqrt((float(i) + 0.5) / 96.0) * uFocus.y, angle = float(i) * 2.399963;
    vec2 at = uv + vec2(cos(angle) / uAspect, sin(angle)) * reach;
    vec2 there = defocus(at);
    float size = there.y > here.y ? min(there.x, here.x * 2.0) : there.x;
    vec3 tap = min(max(texture2D(tScene, at).rgb, vec3(0.0)), vec3(9.0));
    sum += mix(sum / total, tap, smoothstep(reach - 0.0008, reach + 0.0008, size));
    total += 1.0;
  }
  return sum / total;
}

vec3 hash32(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}

// One grid of drops, each with its own life. A drop that was there before the
// blade last came past, 'since' seconds ago, is gone.
vec3 dropLayer(vec2 p, float cells, float density, float since) {
  vec2 g = p * cells, id = floor(g);
  vec3 seed = hash32(id);
  float pace = 0.16 + 0.2 * seed.z, life = uTime * pace + seed.x * 9.0, age = fract(life) / pace;
  vec3 h = hash32(id + floor(life) * 17.31);
  if (h.x > density || age > since) return vec3(0.0);
  float radius = mix(0.13, 0.36, h.y * h.y) * smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.82, 1.0, fract(life)));
  vec2 d = (fract(g) - 0.5 - (vec2(h.z, fract(h.z * 7.3)) - 0.5) * (1.0 - 2.0 * radius)) / max(radius, 0.001);
  d.y *= 0.86;
  float r = dot(d, d);
  return r < 1.0 ? vec3(d, 1.0 - r * r * r * r) : vec3(0.0);
}

// Seconds since a wiper turning about 'pivot' crossed this point of the glass.
float sinceWiped(vec2 p, vec2 pivot) {
  vec2 d = p - pivot;
  float r = length(d), angle = atan(d.y, d.x);
  if (r < uReach.x || r > uReach.y || angle < 0.0 || angle > uSweep.x) return 100.0;
  float now = fract(uTime / uSweep.y), cross = acos(1.0 - 2.0 * angle / uSweep.x) / 6.2831853;
  return min(fract(now - cross), fract(now + cross)) * uSweep.y;
}

// Raindrops on the glass in front of the camera: the direction each pixel is
// bent in, and how much of a drop covers it.
vec3 raindrops() {
  if (uGlassLength == 0.0) {
    vec2 p = vUv * vec2(uAspect, 1.0);
    return dropLayer(p, 9.0, 0.16 * uRain, 100.0);
  }
  vec3 ray = vec3((vUv * 2.0 - 1.0) / vec2(uProjection[0][0], uProjection[1][1]), -1.0);
  vec3 normal = cross(uGlassRight, uGlassUp);
  float t = dot(uGlassOrigin, normal) / dot(ray, normal);
  float z = uProjection[3][2] / (texture2D(tDepth, vUv).x * 2.0 - 1.0 + uProjection[2][2]);
  if (t < 0.0 || z < t + 0.02) return vec3(0.0);
  vec3 q = ray * t - uGlassOrigin;
  vec2 p = vec2(dot(q, uGlassRight), dot(q, uGlassUp));
  if (p.y < 0.0 || p.y > uGlassLength || abs(p.x) > mix(uGlassHalves.x, uGlassHalves.y, p.y / uGlassLength)) return vec3(0.0);
  float since = min(sinceWiped(p, uPivots.xy), sinceWiped(p, uPivots.zw));
  vec3 large = dropLayer(p, 52.0, 0.6 * uRain, since), small = dropLayer(p + 3.7, 118.0, 0.7 * uRain, since);
  return large.z > small.z ? large : small;
}

vec3 acesFilmic(vec3 x) {
  // Stephen Hill RRT+ODT fit (sRGB primaries)
  vec3 a = x * (x + 0.0245786) - 0.000090537;
  vec3 b = x * (0.983729 * x + 0.4329510) + 0.238081;
  return clamp(a / b, 0.0, 1.0);
}

void main() {
  if (uMinimal) {
    gl_FragColor = vec4(acesFilmic(texture2D(tScene, vUv).rgb * uExposure), 1.);
    #include <colorspace_fragment>
    return;
  }
  vec2 fromCenter = vUv - vec2(0.5, 0.46);
  float r = length(vec2(fromCenter.x * uAspect, fromCenter.y));
  vec3 sceneCol;

  // Motion blur: where each pixel was on screen in the previous frame follows
  // from its depth and the two camera poses. The car travels with the camera,
  // so it and the road under it stay sharp.
  vec2 motion = vec2(0.0);
  if (uShutter > 0.0) {
    float z = uProjection[3][2] / (texture2D(tDepth, vUv).x * 2.0 - 1.0 + uProjection[2][2]);
    vec3 p = vec3((vUv * 2.0 - 1.0) * z / vec2(uProjection[0][0], uProjection[1][1]), -z);
    vec4 before = uReproject * vec4(p, 1.0);
    if (before.w > 0.0) {
      motion = (vUv - (before.xy / before.w * 0.5 + 0.5)) * uShutter;
      motion *= smoothstep(uCar.w, uCar.w * 1.7, distance(p, uCar.xyz));
      motion *= min(1.0, 0.012 / max(length(motion), 0.00001));
    }
  }
  float caAmt = uImpact * smoothstep(0.18, 0.95, r) * 0.008;
  bool blurred = dot(motion / uInvRes, motion / uInvRes) > 2.25;

  if (blurred || caAmt > 0.0002) {
    if (blurred) {
      float offset = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 7; i++) acc += texture2D(tScene, vUv + motion * ((float(i) + offset) / 6.0 - 0.5)).rgb;
      sceneCol = max(acc / 7.0, vec3(0.0));
    } else {
      sceneCol = texture2D(tScene, vUv).rgb;
    }
    if (caAmt > 0.0002) {
      vec2 dir = fromCenter / max(length(fromCenter), 0.0001);
      sceneCol.r = mix(sceneCol.r, texture2D(tScene, vUv + dir * caAmt).r, 0.75);
      sceneCol.b = mix(sceneCol.b, texture2D(tScene, vUv - dir * caAmt).b, 0.75);
    }
  } else {
    // Light Contrast-Adaptive Sharpening (CAS-style) 5-tap pass in HDR linear space
    vec3 cE = max(texture2D(tScene, vUv).rgb, vec3(0.0));
    vec3 cN = max(texture2D(tScene, vUv + vec2(0.0, uInvRes.y)).rgb, vec3(0.0));
    vec3 cS = max(texture2D(tScene, vUv - vec2(0.0, uInvRes.y)).rgb, vec3(0.0));
    vec3 cW = max(texture2D(tScene, vUv - vec2(uInvRes.x, 0.0)).rgb, vec3(0.0));
    vec3 cO = max(texture2D(tScene, vUv + vec2(uInvRes.x, 0.0)).rgb, vec3(0.0));
    vec3 mn = min(cE, min(min(cN, cS), min(cW, cO)));
    vec3 mx = max(cE, max(max(cN, cS), max(cW, cO)));
    vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
    // Use those same taps to soften high-contrast cutouts and subpixel
    // highlights. Sharpening them makes the canopy sparkle in motion.
    float detail = dot(amp, vec3(0.2126, 0.7152, 0.0722));
    float w = mix(0.07, -0.125 * detail, smoothstep(0.04, 0.52, detail));
    sceneCol = max((cE + (cN + cS + cW + cO) * w) / max(1.0 + 4.0 * w, 0.25), vec3(0.0));
  }

  if (uFocus.y > 0.0) sceneCol = lensBlur(vUv);
  if (uRain > 0.0) {
    // A drop is a small lens: it shows the view behind it upside down.
    vec3 drop = raindrops();
    if (drop.z > 0.0) {
      vec3 bent = max(texture2D(tScene, clamp(vUv - drop.xy * vec2(0.05, 0.09), 0.002, 0.998)).rgb, vec3(0.0));
      float edge = dot(drop.xy, drop.xy);
      sceneCol = mix(sceneCol, bent * (1.12 - 0.62 * edge * edge), drop.z);
    }
  }
  if (uObscurance > 0.0) sceneCol *= mix(1.0, texture2D(tObscurance, vUv).r, uObscurance);
  if (uReflect) sceneCol += texture2D(tReflection, vUv).rgb;
  vec3 hdr = sceneCol + texture2D(tGlow, vUv).rgb;
  vec3 mapped = acesFilmic(hdr * uExposure);

  // Gentle micro-contrast S-curve and subtle warm-highlight / cool-shadow split
  // tone. The per-channel film curve above adds colour of its own, so take some back.
  mapped = mix(mapped, mapped * mapped * (3.0 - 2.0 * mapped), 0.14);
  float luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
  mapped = mix(vec3(luma), mapped, 0.9);
  vec3 splitTint = mix(vec3(0.98, 0.995, 1.020), vec3(1.015, 1.000, 0.980), smoothstep(0.18, 0.82, luma));
  mapped = clamp(mapped * splitTint, 0.0, 1.0);

  // Subtle optical lens vignette
  float vig = 1.0 - uVignette * dot(fromCenter * vec2(uAspect * 0.62, 1.0), fromCenter * vec2(uAspect * 0.62, 1.0));
  mapped *= max(vig, 0.62);
  // Fine film grain, strongest in the midtones. It also dithers the sky and
  // haze gradients, which otherwise band in an 8-bit frame.
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 71.0 * fract(uTime), vec2(0.06711056, 0.00583715)))) - 0.5;
  mapped += grain * (0.006 + 0.022 * luma * (1.0 - luma));
  gl_FragColor = vec4(mapped, 1.0);
  #include <colorspace_fragment>
}`;

export function createPostProcess(renderer) {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
    return null;
  }
  const maxSamples = Math.min(2, renderer.capabilities.maxSamples || 0);
  const quadGeo = new THREE.BufferGeometry();
  quadGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  quadGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

  const uReflect = { value: false };
  const uSunGain = { value: 0 };
  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tReflection: { value: null },
      tDepth: { value: null },
      uReflect,
      uSunGain,
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 0.96 },
      uKnee: { value: 0.48 },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: brightFragment,
    depthTest: false,
    depthWrite: false,
  });

  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      tBright: { value: null },
      uTexelOffset: { value: new THREE.Vector2() },
      uCombine: { value: false },
      uSunGain,
      uSunUV: { value: new THREE.Vector2() },
      uSunRadius: { value: new THREE.Vector2() },
      uSunOpenness: { value: 1.0 },
      uAspect: { value: 16 / 9 },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: blurFragment,
    depthTest: false,
    depthWrite: false,
  });

  const obscuranceMat = new THREE.ShaderMaterial({
    uniforms: {
      tDepth: { value: null },
      uProjection: { value: new THREE.Matrix4() },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: obscuranceFragment,
    depthTest: false,
    depthWrite: false,
  });

  const obscuranceBlurMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      uTexel: { value: new THREE.Vector2() },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: obscuranceBlurFragment,
    depthTest: false,
    depthWrite: false,
  });

  const reflectionMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tDepth: { value: null },
      tSky: { value: null },
      uProjection: { value: new THREE.Matrix4() },
      uViewToWorld: { value: new THREE.Matrix3() },
      uCameraPosition: { value: new THREE.Vector3() },
      uSkyShade: { value: 1 },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: reflectionFragment,
    depthTest: false,
    depthWrite: false,
  });

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      uMinimal: { value: false },
      tReflection: { value: null },
      uReflect,
      tGlow: { value: null },
      tObscurance: { value: null },
      tDepth: { value: null },
      uProjection: { value: new THREE.Matrix4() },
      uReproject: { value: new THREE.Matrix4() },
      uCar: { value: new THREE.Vector4() },
      uShutter: { value: 0 },
      uObscurance: { value: 0 },
      uTime: { value: 0 },
      uInvRes: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uExposure: { value: 1.04 },
      uImpact: { value: 0 },
      uVignette: { value: 0.19 },
      uAspect: { value: 16 / 9 },
      uRain: { value: 0 },
      uGlassLength: { value: 0 },
      uGlassOrigin: { value: new THREE.Vector3() },
      uGlassRight: { value: new THREE.Vector3() },
      uGlassUp: { value: new THREE.Vector3() },
      uGlassHalves: { value: new THREE.Vector2() },
      uPivots: { value: new THREE.Vector4() },
      uReach: { value: new THREE.Vector2() },
      uSweep: { value: new THREE.Vector2() },
      uFocus: { value: new THREE.Vector2() },
    },
    vertexShader: fullscreenVertex,
    fragmentShader: compositeFragment,
    depthTest: false,
    depthWrite: false,
  });

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(quadGeo, brightMat);
  quad.frustumCulled = false;
  postScene.add(quad);

  let sceneTarget = null;
  let brightTarget = null;
  let blurTargetA = null;
  let blurTargetB = null;
  let obscuranceTarget = null;
  let obscuranceBlurTarget = null;
  let reflectionTarget = null;
  let reflectionReady = false;
  let curW = 0,
    curH = 0;

  function makeTarget(w, h, options = {}) {
    return new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      ...options,
    });
  }

  function releaseTargets() {
    sceneTarget?.dispose();
    brightTarget?.dispose();
    blurTargetA?.dispose();
    blurTargetB?.dispose();
    obscuranceTarget?.dispose();
    obscuranceBlurTarget?.dispose();
    reflectionTarget?.dispose();
    sceneTarget = brightTarget = blurTargetA = blurTargetB = obscuranceTarget = obscuranceBlurTarget = null;
    reflectionTarget = null;
    curW = curH = 0;
  }

  function ensureSize(width, height, minimal = false) {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    if (sceneTarget && w === curW && h === curH && minimal === !brightTarget) return sceneTarget;
    releaseTargets();
    curW = w;
    curH = h;
    // Keep scene programs in linear space at the lowest GPU setting too.
    // Switching every material to screen output requires recompiling them
    // all in the middle of a race, just when the device is struggling.
    if (minimal) {
      sceneTarget = makeTarget(w, h, { depthBuffer: true });
      return sceneTarget;
    }
    const qw = Math.max(2, Math.floor(w / 4));
    const qh = Math.max(2, Math.floor(h / 4));
    sceneTarget = makeTarget(w, h, { samples: maxSamples, depthBuffer: true });
    sceneTarget.depthTexture = new THREE.DepthTexture(w, h);
    const hw = Math.max(2, Math.floor(w / 2));
    const hh = Math.max(2, Math.floor(h / 2));
    obscuranceTarget = makeTarget(hw, hh, { type: THREE.UnsignedByteType, format: THREE.RGFormat });
    obscuranceBlurTarget = makeTarget(hw, hh, { type: THREE.UnsignedByteType, format: THREE.RedFormat });
    reflectionTarget = makeTarget(hw, hh);
    brightTarget = makeTarget(qw, qh);
    blurTargetA = makeTarget(qw, qh);
    blurTargetB = makeTarget(qw, qh);
    return sceneTarget;
  }

  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  function renderComposite({
    exposure,
    sunScreen,
    sunOpenness,
    glare,
    impact,
    aspect,
    camera,
    obscurance,
    sky,
    skyShade,
    reproject,
    shutter,
    carView,
    time,
    rain,
    screen,
    body,
    focus,
    blur,
  }) {
    const cu = compositeMat.uniforms;
    cu.tScene.value = sceneTarget.texture;
    cu.uExposure.value = exposure;
    cu.uMinimal.value = !brightTarget;
    if (!brightTarget) {
      cu.tReflection.value = cu.tGlow.value = cu.tObscurance.value = cu.tDepth.value = null;
      quad.material = compositeMat;
      renderer.render(postScene, postCamera);
      return;
    }
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    const savedScissorTest = renderer.getScissorTest();
    renderer.setScissorTest(false);

    uReflect.value = Boolean(sky);
    const reflection = sky ? reflectionTarget.texture : null;
    // Warm the reflection program on the full-detail grid, even when dry.
    // The first wet corner then only switches the pass back on.
    if (sky || (obscurance && !reflectionReady)) {
      quad.material = reflectionMat;
      const ru = reflectionMat.uniforms;
      ru.tScene.value = sceneTarget.texture;
      ru.tDepth.value = sceneTarget.depthTexture;
      ru.tSky.value = sky;
      ru.uProjection.value.copy(camera.projectionMatrix);
      ru.uViewToWorld.value.setFromMatrix4(camera.matrixWorld);
      ru.uCameraPosition.value.setFromMatrixPosition(camera.matrixWorld);
      ru.uSkyShade.value = skyShade;
      renderer.setRenderTarget(reflectionTarget);
      renderer.render(postScene, postCamera);
      reflectionReady = true;
    }

    // Fade while the solar disc crosses the frame edge instead of sampling
    // a clamped strip along the side of the image.
    const edge = Math.min(sunScreen.x, 1 - sunScreen.x, sunScreen.y, 1 - sunScreen.y);
    uSunGain.value = THREE.MathUtils.smoothstep(sunScreen.z, 0.15, 0.88) * THREE.MathUtils.smoothstep(edge, -0.035, 0.02) * glare;
    quad.material = brightMat;
    brightMat.uniforms.tScene.value = sceneTarget.texture;
    brightMat.uniforms.tReflection.value = reflection;
    brightMat.uniforms.tDepth.value = sceneTarget.depthTexture;
    brightMat.uniforms.uTexel.value.set(1 / curW, 1 / curH);
    renderer.setRenderTarget(brightTarget);
    renderer.render(postScene, postCamera);

    // Four diagonal samples on the projected disc. Each UV component is
    // half the angular radius (0.00465 rad) divided by sqrt(2).
    quad.material = blurMat;
    const bu = blurMat.uniforms;
    const radius = 0.00164 / Math.max(0.15, sunScreen.z);
    const projection = camera.projectionMatrix.elements;
    bu.uSunRadius.value.set(radius * projection[0], radius * projection[5]);
    bu.uSunUV.value.set(sunScreen.x, sunScreen.y);
    bu.uSunOpenness.value = sunOpenness;
    bu.uAspect.value = aspect;
    bu.tBright.value = brightTarget.texture;
    bu.tInput.value = brightTarget.texture;
    bu.uCombine.value = false;
    bu.uTexelOffset.value.set(1.5 / blurTargetA.width, 1.5 / blurTargetA.height);
    renderer.setRenderTarget(blurTargetA);
    renderer.render(postScene, postCamera);

    bu.tInput.value = blurTargetA.texture;
    bu.uCombine.value = true;
    bu.uTexelOffset.value.set(2.5 / blurTargetA.width, 2.5 / blurTargetA.height);
    renderer.setRenderTarget(blurTargetB);
    renderer.render(postScene, postCamera);

    if (obscurance) {
      quad.material = obscuranceMat;
      obscuranceMat.uniforms.tDepth.value = sceneTarget.depthTexture;
      obscuranceMat.uniforms.uProjection.value.copy(camera.projectionMatrix);
      renderer.setRenderTarget(obscuranceTarget);
      renderer.render(postScene, postCamera);

      quad.material = obscuranceBlurMat;
      obscuranceBlurMat.uniforms.tInput.value = obscuranceTarget.texture;
      obscuranceBlurMat.uniforms.uTexel.value.set(1 / obscuranceTarget.width, 1 / obscuranceTarget.height);
      renderer.setRenderTarget(obscuranceBlurTarget);
      renderer.render(postScene, postCamera);
    }

    // Final composite to default backbuffer with exact viewport/scissor
    quad.material = compositeMat;
    cu.tGlow.value = blurTargetB.texture;
    cu.uInvRes.value.set(1 / curW, 1 / curH);
    cu.uImpact.value = impact;
    cu.uAspect.value = aspect;
    cu.tObscurance.value = obscurance ? obscuranceBlurTarget.texture : null;
    cu.uObscurance.value = obscurance ? 0.85 : 0;
    cu.tReflection.value = reflection;
    cu.tDepth.value = sceneTarget.depthTexture;
    cu.uProjection.value.copy(camera.projectionMatrix);
    cu.uReproject.value.copy(reproject);
    cu.uShutter.value = shutter;
    cu.uCar.value.copy(carView);
    // Keep the clock small: the drops need fractions of a second in 32 bits.
    cu.uTime.value = screen ? time % (screen.period * 1000) : time % 1000;
    cu.uRain.value = rain;
    cu.uFocus.value.set(focus, blur);
    cu.uGlassLength.value = screen ? screen.length : 0;
    if (rain && screen) {
      cu.uGlassOrigin.value.copy(screen.origin).applyMatrix4(body).applyMatrix4(camera.matrixWorldInverse);
      cu.uGlassRight.value.copy(screen.right).transformDirection(body).transformDirection(camera.matrixWorldInverse);
      cu.uGlassUp.value.copy(screen.up).transformDirection(body).transformDirection(camera.matrixWorldInverse);
      cu.uGlassHalves.value.fromArray(screen.halves);
      cu.uPivots.value.fromArray(screen.pivots.flat());
      cu.uReach.value.fromArray(screen.reach);
      cu.uSweep.value.set(screen.sweep, screen.period);
    }

    renderer.setRenderTarget(null);
    renderer.setViewport(savedViewport);
    renderer.setScissor(savedScissor);
    renderer.setScissorTest(savedScissorTest);
    renderer.render(postScene, postCamera);
  }

  return {
    ensureSize,
    renderComposite,
    invalidate() {
      reflectionReady = false;
      releaseTargets();
    },
    dispose() {
      releaseTargets();
      quadGeo.dispose();
      brightMat.dispose();
      blurMat.dispose();
      obscuranceMat.dispose();
      obscuranceBlurMat.dispose();
      reflectionMat.dispose();
      compositeMat.dispose();
    },
  };
}
