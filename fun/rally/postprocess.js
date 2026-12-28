import * as THREE from 'three';
import { ditherPhase as uPhase, skyLookup } from './world/daylight.js';

const fullscreenVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const brightFragment = `
uniform sampler2D tScene;
uniform sampler2D tDepth;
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
uniform float uPhase;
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
  float turn = 6.2832 * fract(uPhase + 52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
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
uniform float uPhase;
varying vec2 vUv;
${skyLookup}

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
  float grain = fract(uPhase + 52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float scatter = mix(0.02, 0.004, smoothstep(0.45, 0.95, mirror));
  vec3 up = vec3(sin(world.x * 3.1 + world.z * 1.7) * 0.006 + (grain - 0.5) * scatter, 1.0,
    cos(world.z * 2.6 - world.x * 1.3) * 0.006 + (fract(grain * 7.13) - 0.5) * scatter);
  vec3 n = normalize(up * uViewToWorld);
  vec3 ray = reflect(view, n);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(-view, n), 0.0), 4.0);

  vec3 skyward = uViewToWorld * ray;
  vec3 colour = min(textureLod(tSky, skyUv(tSky, skyward), 0.0).rgb, vec3(12.0)) * uSkyShade;

  // Steps of a slightly different length every frame leave no bands behind.
  float stride = 0.28 + 0.24 * grain, t = 0.0;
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

// Sunlight and lamp light scattered by the air between the camera and the
// scene. The march reads the shadow maps, so the light falls in shafts between
// the trees. A few jittered steps are enough: the frames are averaged later.
const airFragment = `
precision highp sampler2DShadow;
uniform sampler2D tDepth;
uniform sampler2DShadow tNear;
uniform sampler2DShadow tFar;
uniform mat4 uNear;
uniform mat4 uFar;
uniform mat4 uProjection;
uniform mat3 uViewToWorld;
uniform vec3 uCameraPosition;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform vec3 uLampPosition;
uniform vec3 uLampDirection;
uniform vec3 uLampRight;
uniform vec3 uLamps;
uniform vec3 uLampColor;
uniform float uPhase;
varying vec2 vUv;
const float STEPS = 10.0;

float sunAt(vec3 near, vec3 far) {
  vec3 edge = abs(near * 2.0 - 1.0);
  if (max(edge.x, max(edge.y, edge.z)) < 0.97) return texture(tNear, near);
  edge = abs(far * 2.0 - 1.0);
  return max(edge.x, max(edge.y, edge.z)) < 0.97 ? texture(tFar, far) : 1.0;
}

void main() {
  float z = uProjection[3][2] / (texture2D(tDepth, vUv).x * 2.0 - 1.0 + uProjection[2][2]);
  vec3 toScene = vec3((vUv * 2.0 - 1.0) * z / vec2(uProjection[0][0], uProjection[1][1]), -z);
  float reach = min(length(toScene), 110.0);
  vec3 eye = normalize(toScene), ray = uViewToWorld * eye;
  float jitter = fract(uPhase + 52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 near0 = (uNear * vec4(uCameraPosition, 1.0)).xyz, near1 = mat3(uNear) * ray;
  vec3 far0 = (uFar * vec4(uCameraPosition, 1.0)).xyz, far1 = mat3(uFar) * ray;
  float sun = 0.0, lamp = 0.0, before = 0.0;
  for (float i = 0.0; i < STEPS; i++) {
    // The steps lengthen with distance, where a shaft covers fewer pixels.
    float x = (i + 1.0) / STEPS, end = reach * x * sqrt(x), t = mix(before, end, jitter), dt = end - before;
    before = end;
    sun += sunAt(near0 + near1 * t, far0 + far1 * t) * exp(-t * 0.016) * dt;
    if (uLampColor.r > 0.0) {
      vec3 fromLamp = eye * t - uLampPosition;
      float ahead = dot(fromLamp, uLampDirection);
      if (ahead > 0.05 && ahead < uLamps.y) {
        float side = abs(abs(dot(fromLamp, uLampRight)) - (0.6 + 0.055 * ahead));
        float up = dot(fromLamp, cross(uLampRight, uLampDirection));
        float beam = (1.0 - smoothstep(0.05, 0.30 + 0.4 * uLamps.z, side / (ahead + 0.6)))
          * (1.0 - smoothstep(0.02, 0.10 + 0.24 * uLamps.z, abs(up) / (ahead + 0.25)));
        lamp += beam / (6.0 + dot(fromLamp, fromLamp) * 0.22) * dt;
      }
    }
  }
  // Haze scatters forwards, so the shafts are brightest towards the sun.
  float mu = dot(ray, uSunDirection), g = 0.72;
  float phase = 0.35 + 0.65 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
  gl_FragColor = vec4(uSunColor * phase * sun + uLampColor * lamp, 1.0);
}`;

// Puts together what the screen-space passes found, before the frames are
// averaged, so that their grain averages out as well.
const gatherFragment = `
uniform sampler2D tScene;
uniform sampler2D tObscurance;
uniform sampler2D tReflection;
uniform sampler2D tAir;
uniform bool uReflect;
uniform bool uAir;
varying vec2 vUv;
void main() {
  vec3 colour = max(texture2D(tScene, vUv).rgb, vec3(0.0)) * mix(1.0, texture2D(tObscurance, vUv).r, 0.85);
  if (uReflect) colour += texture2D(tReflection, vUv).rgb;
  if (uAir) colour += texture2D(tAir, vUv).rgb;
  gl_FragColor = vec4(colour, 1.0);
}`;

// Every frame is drawn a fraction of a pixel off the last one. This pass finds
// where each point was in the picture so far and blends the new samples into
// it, which smooths leaves and grass that no single frame can resolve. It also
// lets the scene be drawn with fewer pixels than the picture has.
const resolveFragment = `
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tHistory;
uniform mat4 uProjection;
uniform mat4 uReproject;
uniform mat4 uReprojectCar;
uniform mat4 uToCar;
uniform vec3 uCarMin;
uniform vec3 uCarMax;
uniform vec2 uSize;
uniform vec2 uPicture;
uniform vec2 uJitter;
uniform float uStill;
varying vec2 vUv;

// Averages in a compressed range, or one bright sample outvotes the rest.
vec3 squeeze(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 release(vec3 c) { return c / max(0.002, 1.0 - max(c.r, max(c.g, c.b))); }

// Catmull-Rom in five taps: a plain bilinear history blurs a little each frame.
vec3 history(vec2 uv, out float previousInvZ) {
  vec2 at = uv * uPicture, centre = floor(at - 0.5) + 0.5, f = at - centre;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w3 = f * f * (-0.5 + 0.5 * f), w2 = 1.0 - w0 - w1 - w3, w12 = w1 + w2;
  vec2 a = (centre - 1.0) / uPicture, b = (centre + w2 / w12) / uPicture, c = (centre + 2.0) / uPicture;
  // The centre tap carries depth in the spare alpha channel. The negative
  // outer filter weights would ring across silhouettes, so use only this tap.
  vec4 central = texture2D(tHistory, b);
  previousInvZ = central.a;
  vec4 sum = vec4(squeeze(central.rgb), 1.0) * (w12.x * w12.y);
  sum += vec4(squeeze(texture2D(tHistory, vec2(b.x, a.y)).rgb), 1.0) * (w12.x * w0.y);
  sum += vec4(squeeze(texture2D(tHistory, vec2(a.x, b.y)).rgb), 1.0) * (w0.x * w12.y);
  sum += vec4(squeeze(texture2D(tHistory, vec2(c.x, b.y)).rgb), 1.0) * (w3.x * w12.y);
  sum += vec4(squeeze(texture2D(tHistory, vec2(b.x, c.y)).rgb), 1.0) * (w12.x * w3.y);
  return max(sum.rgb / sum.a, vec3(0.0));
}

void main() {
  vec2 at = vUv * uSize + uJitter;
  ivec2 centre = ivec2(floor(at)), last = ivec2(uSize) - 1;
  vec3 sum = vec3(0.0), mean = vec3(0.0), square = vec3(0.0);
  float total = 0.0, closest = 1.0, farthest = 0.0, nearest = 9.0;
  vec2 where = vUv;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 texel = clamp(centre + ivec2(x, y), ivec2(0), last);
      vec3 c = squeeze(max(texelFetch(tScene, texel, 0).rgb, vec3(0.0)));
      vec2 off = vec2(centre + ivec2(x, y)) + 0.5 - at;
      float distance = dot(off, off), weight = exp(-2.4 * distance);
      sum += c * weight;
      total += weight;
      mean += c;
      square += c * c;
      nearest = min(nearest, distance);
      // The edge of the car moves with the car, not with the road behind it.
      float depth = texelFetch(tDepth, texel, 0).r;
      farthest = max(farthest, depth);
      if (depth < closest) {
        closest = depth;
        where = (vec2(texel) + 0.5 - uJitter) / uSize;
      }
    }
  }
  vec3 now = sum / total;
  // Keep the nearest depth across the footprint to protect thin foreground
  // details both in the next frame and in the background filter.
  float z = uProjection[3][2] / (closest * 2.0 - 1.0 + uProjection[2][2]);
  if (uStill == 0.0) {
    gl_FragColor = vec4(release(now), 1. / z);
    return;
  }
  vec4 p = vec4((where * 2.0 - 1.0) * z / vec2(uProjection[0][0], uProjection[1][1]), -z, 1.0);
  vec3 local = (uToCar * p).xyz;
  bool car = all(greaterThan(local, uCarMin)) && all(lessThan(local, uCarMax));
  vec4 before = (car ? uReprojectCar : uReproject) * p;
  vec2 uv = vUv + (before.xy / before.w * 0.5 + 0.5) - where;
  if (before.w <= 0.0 || uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    gl_FragColor = vec4(release(now), 1. / z);
    return;
  }
  float previousInvZ;
  vec3 old = history(uv, previousInvZ);
  float share;
  if (uStill > 0.0) {
    // Nothing moves: a plain average of all the frames is the best picture.
    share = 1.0 / (1.0 + uStill);
  } else {
    // What the new frame could not contain is no longer there.
    mean /= 9.0;
    vec3 spread = sqrt(max(square / 9.0 - mean * mean, vec3(0.0))) * 1.25;
    vec3 off = old - mean, ratio = abs(off) / max(spread, vec3(0.0004));
    old = mean + off / max(1.0, max(ratio.r, max(ratio.g, ratio.b)));
    float travel = length((uv - vUv) * uPicture);
    share = mix(0.07, 0.16, smoothstep(2.0, 40.0, travel)) * mix(0.35, 1.0, exp(-2.4 * nearest));
    // A trunk crossing a hill can uncover a different surface at the same
    // pixel. Compare its previous depth to the one the camera predicted.
    // A pure pan reveals nothing new between the two surfaces.
    vec3 translation = uReproject[3].xyw;
    float moved = smoothstep(.0001, .0036, dot(translation, translation));
    float mismatch = smoothstep(.10, .52, abs(before.w * previousInvZ - 1.));
    float revealed = mismatch * moved * smoothstep(.4, 3.2, travel);
    // Reproject the same ray at the back of the footprint as well. Scaling
    // the translation by 1 - near/far cancels rotation and measures how
    // many pixels the two surfaces moved apart. The car has its own motion.
    float behind = 2. * z * (closest - farthest) / uProjection[3][2];
    vec2 other = (before.xy - translation.xy * behind) / max(.001, before.w - translation.z * behind);
    float gap = length((other - before.xy / before.w) * (.5 * uPicture));
    float edge = car ? 0. : smoothstep(1.25, 7., gap);
    share = mix(share, .74, max(revealed, .81 * edge));
  }
  gl_FragColor = vec4(release(mix(old, now, share)), 1. / z);
}`;

const compositeFragment = `
uniform sampler2D tScene;
uniform bool uMinimal;
uniform sampler2D tGlow;
uniform sampler2D tDepth;
uniform mat4 uProjection;
uniform mat4 uReproject;
uniform vec4 uCar;
uniform float uShutter;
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
uniform vec3 uFocus;
varying vec2 vUv;

// The road, car and braking points are in focus. Beyond them the footprint
// grows with distance, approaching a fixed angle even for the sky. The
// sharp region extends to the subject of a long replay shot.
float backgroundRadius(float invZ) {
  float nearEdge = max(86., uFocus.x * 1.1);
  float softness = max(0., 1. - nearEdge * invZ) / (1. + 165. * invZ);
  return min(2.55, .00222 / uInvRes.y) * (uFocus.z * softness);
}

// Ignore nearer detail in a distant sample. In particular a pole or a
// roof edge must not colour the land behind it. The closest depth carried
// by the temporal resolve also guards the edge of a one-pixel wire.
vec4 landTap(vec4 sampleAt, float invZ) {
  float weight = 1. - smoothstep(.0018, .006, sampleAt.a - invZ);
  return vec4(max(sampleAt.rgb, vec3(0.)) * weight, weight);
}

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
  vec4 centre = texture2D(tScene, vUv);
  if (uMinimal) {
    // At the smallest render size there is no history. Read the original
    // depth and use only the four adjacent texels for the distant layer.
    float invZ = (texture2D(tDepth, vUv).r * 2. - 1. + uProjection[2][2]) / uProjection[3][2];
    float radius = backgroundRadius(invZ);
    vec3 color = centre.rgb;
    if (radius > 0.) {
      // Keep at least half the weight at the centre, or a distant
      // one-pixel checkerboard reappears with reversed contrast.
      vec4 sum = vec4(centre.rgb, 1.) * 4.;
      vec2 axis = vec2(1., 0.);
      for (int i = 0; i < 4; i++) {
        vec2 at = vUv + axis * uInvRes;
        float z = (texture2D(tDepth, at).r * 2. - 1. + uProjection[2][2]) / uProjection[3][2];
        sum += landTap(vec4(texture2D(tScene, at).rgb, z), invZ);
        axis = vec2(-axis.y, axis.x);
      }
      color = mix(color, sum.rgb / sum.a, smoothstep(0., 1.35, radius));
    }
    gl_FragColor = vec4(acesFilmic(color * uExposure), 1.);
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
  float radius = backgroundRadius(centre.a);
  float caAmt = uImpact * smoothstep(0.18, 0.95, r) * 0.008;
  bool blurred = dot(motion / uInvRes, motion / uInvRes) > 2.25;

  if (blurred || caAmt > 0.0002) {
    if (blurred) {
      // Samples two pixels apart need no noise to hide the gaps between them.
      float taps = clamp(ceil(length(motion / uInvRes) * 0.5), 3.0, 12.0);
      if (radius > 0.) {
        // Motion already covers the length of the streak. Spread only
        // across it, keeping a narrow pole out of the distant colour.
        vec2 across = normalize(vec2(-motion.y, motion.x) * uInvRes) * uInvRes * (.55 * radius);
        vec4 acc = vec4(0.);
        for (float i = .5; i < taps; i++) {
          vec2 at = vUv + motion * (i / taps - .5);
          acc += landTap(texture2D(tScene, at + across), centre.a) + landTap(texture2D(tScene, at - across), centre.a);
        }
        sceneCol = acc.a > .001 ? acc.rgb / acc.a : centre.rgb;
      } else {
        vec3 acc = vec3(0.);
        for (float i = .5; i < taps; i++) acc += texture2D(tScene, vUv + motion * (i / taps - .5)).rgb;
        sceneCol = max(acc / taps, vec3(0.));
      }
    } else {
      sceneCol = centre.rgb;
    }
    if (caAmt > 0.0002) {
      vec2 dir = fromCenter / max(length(fromCenter), 0.0001);
      sceneCol.r = mix(sceneCol.r, texture2D(tScene, vUv + dir * caAmt).r, 0.75);
      sceneCol.b = mix(sceneCol.b, texture2D(tScene, vUv - dir * caAmt).b, 0.75);
    }
  } else {
    // Light Contrast-Adaptive Sharpening (CAS-style) 5-tap pass in HDR linear space
    // Applying [q, 1-2q, q] twice gives five weights along each axis.
    // Collapse neighbouring weights into a bilinear fetch on either side.
    // At q <= 1/4 even alternating one-pixel lines fade without reversing.
    float q = .25 * smoothstep(0., 2.22, radius);
    float side = q * (2. - 3. * q);
    vec2 span = uInvRes * (1. + q / (2. - 3. * q));
    vec4 north = texture2D(tScene, vUv + vec2(0., span.y));
    vec4 south = texture2D(tScene, vUv - vec2(0., span.y));
    vec4 west = texture2D(tScene, vUv - vec2(span.x, 0.));
    vec4 east = texture2D(tScene, vUv + vec2(span.x, 0.));
    vec3 cE = max(centre.rgb, vec3(0.));
    vec3 cN = max(north.rgb, vec3(0.)), cS = max(south.rgb, vec3(0.));
    vec3 cW = max(west.rgb, vec3(0.)), cO = max(east.rgb, vec3(0.));
    vec3 mn = min(cE, min(min(cN, cS), min(cW, cO)));
    vec3 mx = max(cE, max(max(cN, cS), max(cW, cO)));
    vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
    // Use those same taps to soften high-contrast cutouts and subpixel
    // highlights. Sharpening them makes the canopy sparkle in motion.
    float detail = dot(amp, vec3(0.2126, 0.7152, 0.0722));
    float w = mix(0.07, -0.125 * detail, smoothstep(0.04, 0.52, detail));
    sceneCol = max((cE + (cN + cS + cW + cO) * w) / max(1.0 + 4.0 * w, 0.25), vec3(0.0));
    if (radius > 0.) {
      // Reuse the five sharpening samples and add four diagonals only
      // for distant scenery. Renormalise after excluding the foreground.
      float mid = 1. - 2. * side;
      vec2 d = vec2(-span.x, span.y);
      vec4 crossTaps = landTap(north, centre.a) + landTap(south, centre.a)
        + landTap(west, centre.a) + landTap(east, centre.a);
      vec4 corners = landTap(texture2D(tScene, vUv + span), centre.a) + landTap(texture2D(tScene, vUv - span), centre.a)
        + landTap(texture2D(tScene, vUv + d), centre.a) + landTap(texture2D(tScene, vUv - d), centre.a);
      vec4 sum = vec4(cE, 1.) * (mid * mid) + crossTaps * (mid * side) + corners * (side * side);
      sceneCol = mix(sceneCol, sum.rgb / sum.a, smoothstep(0., .86, radius));
    }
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
  float grain = hash32(gl_FragCoord.xy + 71.0 * fract(uTime)).x - 0.5;
  mapped += grain * (0.005 + 0.012 * luma * (1.0 - luma));
  gl_FragColor = vec4(mapped, 1.0);
  #include <colorspace_fragment>
}`;

export function createPostProcess(renderer, clarity = 1) {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
    return null;
  }
  const maxSamples = Math.min(2, renderer.capabilities.maxSamples || 0);
  const quadGeo = new THREE.BufferGeometry();
  quadGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  quadGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

  const uSunGain = { value: 0 };
  const uProjection = { value: new THREE.Matrix4() }, uReproject = { value: new THREE.Matrix4() };
  const uViewToWorld = { value: new THREE.Matrix3() }, uCameraPosition = { value: new THREE.Vector3() };
  const tScene = { value: null }, tDepth = { value: null }, tPicture = { value: null };
  const materials = [];
  function pass(fragmentShader, uniforms) {
    const material = new THREE.ShaderMaterial({
      uniforms, vertexShader: fullscreenVertex, fragmentShader, depthTest: false, depthWrite: false,
    });
    materials.push(material);
    return material;
  }

  const obscuranceMat = pass(obscuranceFragment, { tDepth, uProjection, uPhase });
  const obscuranceBlurMat = pass(obscuranceBlurFragment, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const reflectionMat = pass(reflectionFragment, {
    tScene, tDepth, tSky: { value: null }, uProjection, uViewToWorld, uCameraPosition, uSkyShade: { value: 1 }, uPhase,
  });
  const airMat = pass(airFragment, {
    tDepth, uProjection, uViewToWorld, uCameraPosition, uPhase,
    tNear: { value: null },
    tFar: { value: null },
    uNear: { value: null },
    uFar: { value: null },
    uSunDirection: { value: null },
    uSunColor: { value: new THREE.Color() },
    uLampPosition: { value: null },
    uLampDirection: { value: null },
    uLampRight: { value: null },
    uLamps: { value: null },
    uLampColor: { value: new THREE.Color() },
  });
  const gatherMat = pass(gatherFragment, {
    tScene, tObscurance: { value: null }, tReflection: { value: null }, tAir: { value: null },
    uReflect: { value: false }, uAir: { value: false },
  });
  const resolveMat = pass(resolveFragment, {
    tScene: { value: null },
    tDepth,
    tHistory: { value: null },
    uProjection,
    uReproject,
    uReprojectCar: { value: new THREE.Matrix4() },
    uToCar: { value: new THREE.Matrix4() },
    uCarMin: { value: new THREE.Vector3() },
    uCarMax: { value: new THREE.Vector3() },
    uSize: { value: new THREE.Vector2() },
    uPicture: { value: new THREE.Vector2() },
    uJitter: { value: new THREE.Vector2() },
    uStill: { value: 0 },
  });
  const brightMat = pass(brightFragment, {
    tScene: tPicture,
    tDepth,
    uSunGain,
    uTexel: { value: new THREE.Vector2() },
    uThreshold: { value: 0.96 },
    uKnee: { value: 0.48 },
  });
  const blurMat = pass(blurFragment, {
    tInput: { value: null },
    tBright: { value: null },
    uTexelOffset: { value: new THREE.Vector2() },
    uCombine: { value: false },
    uSunGain,
    uSunUV: { value: new THREE.Vector2() },
    uSunRadius: { value: new THREE.Vector2() },
    uSunOpenness: { value: 1.0 },
    uAspect: { value: 16 / 9 },
  });
  const compositeMat = pass(compositeFragment, {
    tScene: tPicture,
    uMinimal: { value: false },
    tGlow: { value: null },
    tDepth,
    uProjection,
    uReproject,
    uCar: { value: new THREE.Vector4() },
    uShutter: { value: 0 },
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
    // The dry air of Furka and Nevada resolves more detail than humid
    // lowlands. Use the same regional factor that scales atmospheric haze.
    uFocus: { value: new THREE.Vector3(0, 0, .44 + .53 * clarity) },
  });

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(quadGeo, brightMat);
  quad.frustumCulled = false;
  postScene.add(quad);
  function run(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(postScene, postCamera);
  }

  let targets = null, size = '', warm = false;
  // The picture so far and the one being made. They change places every frame.
  let history = 0, frames = 0;
  const jitter = new THREE.Vector2();

  function makeTarget(w, h, options = {}) {
    return new THREE.WebGLRenderTarget(Math.max(2, Math.floor(w)), Math.max(2, Math.floor(h)), {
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
    for (const target of Object.values(targets ?? {}).flat()) target.dispose();
    targets = null;
    size = '';
  }

  // The scene is drawn at `w` by `h`, the picture made of it is `pw` by `ph`.
  function ensureSize(w, h, minimal = false, pw = w, ph = h) {
    const wanted = [w, h, minimal, pw, ph].join();
    if (wanted === size) return targets.scene;
    releaseTargets();
    size = wanted;
    // Keep scene programs in linear space at the lowest GPU setting too.
    // Switching every material to screen output requires recompiling them
    // all in the middle of a race, just when the device is struggling.
    if (minimal) {
      targets = { scene: makeTarget(w, h, { depthBuffer: true }) };
    } else {
      targets = {
        scene: makeTarget(w, h, { samples: maxSamples, depthBuffer: true }),
        obscurance: makeTarget(w / 2, h / 2, { type: THREE.UnsignedByteType, format: THREE.RGFormat }),
        obscuranceBlur: makeTarget(w / 2, h / 2, { type: THREE.UnsignedByteType, format: THREE.RedFormat }),
        reflection: makeTarget(w / 2, h / 2),
        air: makeTarget(w / 2, h / 2),
        gathered: makeTarget(w, h),
        pictures: [makeTarget(pw, ph), makeTarget(pw, ph)],
        bright: makeTarget(pw / 4, ph / 4),
        blurA: makeTarget(pw / 4, ph / 4),
        blurB: makeTarget(pw / 4, ph / 4),
      };
    }
    const { width, height } = targets.scene;
    targets.scene.depthTexture = new THREE.DepthTexture(width, height);
    return targets.scene;
  }

  // Where in its pixel the next frame samples the scene (a Halton sequence).
  const halton = (i, base) => {
    let f = 1, r = 0;
    for (; i > 0; i = Math.floor(i / base)) r += (f /= base) * (i % base);
    return r;
  };
  function nextJitter() {
    if (!targets?.pictures) {
      uPhase.value = -1;
      return jitter.set(0, 0);
    }
    const { scene, pictures } = targets, spread = Math.ceil(8 * (pictures[0].width / scene.width) ** 2);
    frames++;
    uPhase.value = (0.61803399 * frames) % 1;
    return jitter.set(halton((frames % spread) + 1, 2) - 0.5, halton((frames % spread) + 1, 3) - 0.5);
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
    detailed,
    air,
    sky,
    skyShade,
    reproject,
    reprojectCar,
    toCar,
    carBox,
    still,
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
    cu.uExposure.value = exposure;
    cu.uMinimal.value = !targets.pictures;
    const { scene } = targets;
    tDepth.value = scene.depthTexture;
    uProjection.value.copy(camera.projectionMatrix);
    cu.uFocus.value.setX(focus).setY(blur);
    if (!targets.pictures) {
      tPicture.value = scene.texture;
      cu.uInvRes.value.set(1 / scene.width, 1 / scene.height);
      cu.tGlow.value = null;
      quad.material = compositeMat;
      renderer.render(postScene, postCamera);
      return;
    }
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    const savedScissorTest = renderer.getScissorTest();
    renderer.setScissorTest(false);

    tScene.value = scene.texture;
    uReproject.value.copy(reproject);
    uViewToWorld.value.setFromMatrix4(camera.matrixWorld);
    uCameraPosition.value.setFromMatrixPosition(camera.matrixWorld);

    let source = scene;
    if (detailed) {
      // Warm the reflection program on the full-detail grid, even when dry.
      // The first wet corner then only switches the pass back on.
      if (sky || !warm) {
        reflectionMat.uniforms.tSky.value = sky;
        reflectionMat.uniforms.uSkyShade.value = skyShade;
        run(reflectionMat, targets.reflection);
        warm = true;
      }
      run(obscuranceMat, targets.obscurance);
      obscuranceBlurMat.uniforms.tInput.value = targets.obscurance.texture;
      obscuranceBlurMat.uniforms.uTexel.value.set(1 / targets.obscurance.width, 1 / targets.obscurance.height);
      run(obscuranceBlurMat, targets.obscuranceBlur);
      if (air) {
        const au = airMat.uniforms;
        for (const key in air) au[key].value = air[key];
        run(airMat, targets.air);
      }
      const gu = gatherMat.uniforms;
      gu.tObscurance.value = targets.obscuranceBlur.texture;
      gu.uReflect.value = Boolean(sky);
      gu.tReflection.value = sky ? targets.reflection.texture : null;
      gu.uAir.value = Boolean(air);
      gu.tAir.value = air ? targets.air.texture : null;
      run(gatherMat, targets.gathered);
      source = targets.gathered;
    }

    const picture = targets.pictures[history ^= 1], ru = resolveMat.uniforms;
    ru.tScene.value = source.texture;
    ru.tHistory.value = targets.pictures[history ^ 1].texture;
    ru.uReprojectCar.value.copy(reprojectCar);
    ru.uToCar.value.copy(toCar);
    ru.uCarMin.value.copy(carBox.min);
    ru.uCarMax.value.copy(carBox.max);
    ru.uSize.value.set(scene.width, scene.height);
    ru.uPicture.value.set(picture.width, picture.height);
    ru.uJitter.value.copy(jitter);
    ru.uStill.value = still;
    run(resolveMat, picture);
    tPicture.value = picture.texture;

    // Fade while the solar disc crosses the frame edge instead of sampling
    // a clamped strip along the side of the image.
    const edge = Math.min(sunScreen.x, 1 - sunScreen.x, sunScreen.y, 1 - sunScreen.y);
    uSunGain.value = THREE.MathUtils.smoothstep(sunScreen.z, 0.15, 0.88) * THREE.MathUtils.smoothstep(edge, -0.035, 0.02) * glare;
    brightMat.uniforms.uTexel.value.set(1 / picture.width, 1 / picture.height);
    run(brightMat, targets.bright);

    // Four diagonal samples on the projected disc. Each UV component is
    // half the angular radius (0.00465 rad) divided by sqrt(2).
    const bu = blurMat.uniforms;
    const radius = 0.00164 / Math.max(0.15, sunScreen.z);
    const projection = camera.projectionMatrix.elements;
    bu.uSunRadius.value.set(radius * projection[0], radius * projection[5]);
    bu.uSunUV.value.set(sunScreen.x, sunScreen.y);
    bu.uSunOpenness.value = sunOpenness;
    bu.uAspect.value = aspect;
    bu.tBright.value = targets.bright.texture;
    bu.tInput.value = targets.bright.texture;
    bu.uCombine.value = false;
    bu.uTexelOffset.value.set(1.5 / targets.blurA.width, 1.5 / targets.blurA.height);
    run(blurMat, targets.blurA);

    bu.tInput.value = targets.blurA.texture;
    bu.uCombine.value = true;
    bu.uTexelOffset.value.set(2.5 / targets.blurA.width, 2.5 / targets.blurA.height);
    run(blurMat, targets.blurB);

    // Final composite to default backbuffer with exact viewport/scissor
    cu.tGlow.value = targets.blurB.texture;
    cu.uInvRes.value.set(1 / picture.width, 1 / picture.height);
    cu.uImpact.value = impact;
    cu.uAspect.value = aspect;
    cu.uShutter.value = shutter;
    cu.uCar.value.copy(carView);
    // Keep the clock small: the drops need fractions of a second in 32 bits.
    cu.uTime.value = screen ? time % (screen.period * 1000) : time % 1000;
    cu.uRain.value = rain;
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

    quad.material = compositeMat;
    renderer.setRenderTarget(null);
    renderer.setViewport(savedViewport);
    renderer.setScissor(savedScissor);
    renderer.setScissorTest(savedScissorTest);
    renderer.render(postScene, postCamera);
  }

  return {
    ensureSize,
    nextJitter,
    renderComposite,
    invalidate() {
      warm = false;
      releaseTargets();
    },
    dispose() {
      releaseTargets();
      quadGeo.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
