/* From the lit scene to the screen: speed smear, glow, and the film's curve.

   The smear is the camera's own movement: each pixel is put back where it was
   a frame ago, from its depth, and averaged along the way. The slider and sled
   travel with the camera, so they mark themselves (alpha 0) and stay sharp. */
import * as THREE from 'three';
import { mirror, sun } from './light.js';
import { weather } from './weather.js';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const SMEAR = `
varying vec2 vUv;
uniform sampler2D tScene, tDepth;
uniform mat4 uBack;      // this frame's clip space to the last one's
uniform float uAmount, uGrain;
void main() {
  vec4 here = texture2D(tScene, vUv);
  vec4 was = uBack * vec4(vec3(vUv, texture2D(tDepth, vUv).r) * 2.0 - 1.0, 1.0);
  vec2 trail = (vUv - (was.xy / was.w * 0.5 + 0.5)) * uAmount;
  float size = length(trail);
  if (size > 0.055) trail *= 0.055 / size;
  if (here.a < 0.5 || size < 0.0006) { gl_FragColor = vec4(here.rgb, 1.0); return; }
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uGrain) - 0.5;
  vec3 sum = here.rgb; float n = 1.0;
  // A long trail drags each frost glint into a row of dots, so the brighter the smear the less a single glint may weigh.
  vec3 cap = vec3(mix(14.0, 2.5, smoothstep(0.006, 0.03, size)));
  sum = min(sum, cap);
  for (int i = 0; i < 13; i++) {
    vec4 tap = texture2D(tScene, vUv + trail * ((float(i) + 0.5 + jitter) / 13.0 - 0.5));
    float keep = step(0.5, tap.a);
    sum += min(tap.rgb, cap) * keep; n += keep;
  }
  gl_FragColor = vec4(sum / n, 1.0);
}`;

const DOWN = `
varying vec2 vUv; uniform sampler2D tIn; uniform vec2 uTexel; uniform float uFirst;
vec3 tap(vec2 o) { vec3 c = min(texture2D(tIn, vUv + o * uTexel).rgb, vec3(40.0)); return c; }
void main() {
  vec3 c = tap(vec2(0.0)) * 0.25 + (tap(vec2(-1.2)) + tap(vec2(1.2)) + tap(vec2(1.2, -1.2)) + tap(vec2(-1.2, 1.2))) * 0.1875;
  if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.15, 3.2, l); }
  gl_FragColor = vec4(c, 1.0);
}`;
const UP = `
varying vec2 vUv; uniform sampler2D tIn; uniform vec2 uTexel; uniform float uGain;
void main() {
  vec3 c = vec3(0.0);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    c += texture2D(tIn, vUv + vec2(float(x), float(y)) * uTexel).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
  gl_FragColor = vec4(c / 16.0 * uGain, 1.0);
}`;

const FILM = `
varying vec2 vUv;
uniform sampler2D tScene, tGlow, tDepth;
uniform float uSpeed, uPress, uGrain, uAspect, uExposure, uHelmet, uShafts, uLens, uWet;
const float FALL = ${weather.fall.toFixed(3)};
uniform vec3 uSunAt;     // where the sun is on the picture, and how far in front of the lens (0 behind it)
uniform vec4 uFocus;     // metres to what the lens is focused on (0: on everything), how wide it is open, the camera's near and far
float away(vec2 uv) { return uFocus.z * uFocus.w / (uFocus.w - texture2D(tDepth, uv).r * (uFocus.w - uFocus.z)); }
float soft(float z) { return min(0.011, uFocus.y * abs(z - uFocus.x) / z); }
/* Where things meet, less of the sky reaches: the foot of a wall, under a barrier, between the people of a crowd.
   Depth is straight along a flat surface once it is turned into 1/z, so two points either side of this one,
   nearer than their middle would be on a plane, mean this one lies in a hollow. */
float hollow(vec2 uv) {
  if (uShafts <= 0.0 || texture2D(tDepth, uv).r > 0.99999) return 1.0;
  float z = away(uv), r = min(0.04, 0.3 * uLens / z);
  if (r < 0.002) return 1.0;
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 3.1416, dark = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = turn + float(i) * 0.5236;
    vec2 o = vec2(cos(a) / uAspect, sin(a)) * r * (0.4 + 0.6 * fract(float(i) * 0.618 + turn));
    float za = away(uv + o), zb = away(uv - o);
    float sunk = (0.5 * (1.0 / za + 1.0 / zb) - 1.0 / z) * z * z;       // metres below the plane through its neighbours
    dark += smoothstep(0.004, 0.09, sunk) * step(abs(za - z), 1.0) * step(abs(zb - z), 1.0);
  }
  return 1.0 - 0.5 * dark / 6.0;
}
/* A long lens holds one distance sharp. What is behind spreads as far as its own blur; what is in front spreads over what is sharp. */
vec3 focused(vec3 here) {
  float mine = away(vUv), own = soft(mine), turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uGrain) * 43758.5453) * 6.2832;
  vec3 sum = here; float n = 1.0;
  for (int i = 0; i < 18; i++) {
    float a = float(i) * 2.39996 + turn, r = sqrt((float(i) + 0.5) / 18.0) * 0.011;
    vec2 at = vUv + vec2(cos(a) / uAspect, sin(a)) * r;
    float z = away(at), w = smoothstep(r - 0.002, r, z > mine ? min(own, soft(z)) : soft(z));
    sum += min(texture2D(tScene, at).rgb, vec3(20.0)) * w; n += w;
  }
  return sum / n;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cloudy(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}
/* The sun's light in the cold air, cut into shafts by whatever stands between it and the eye: each pixel looks
   toward the sun across the picture and counts how much open sky lies on the way. */
vec3 shafts(vec2 uv) {
  if (uSunAt.z * uShafts <= 0.0) return vec3(0.0);
  vec2 to = uSunAt.xy - uv;
  float reach = 1.0 - smoothstep(0.2, 0.9, length(to * vec2(uAspect, 1.0)));
  if (reach <= 0.0) return vec3(0.0);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uGrain);
  float open = 0.0, weight = 1.0, all = 0.0;
  for (int i = 0; i < 14; i++) {
    vec2 at = uv + to * ((float(i) + jitter) / 14.0);
    float inside = step(abs(at.x - 0.5), 0.5) * step(abs(at.y - 0.5), 0.5);
    open += weight * mix(1.0, step(0.99999, texture2D(tDepth, at).r), inside);
    all += weight; weight *= 0.93;
  }
  open /= all;
  return vec3(1.0, 0.84, 0.60) * open * open * reach * reach * 0.42 * uSunAt.z;
}
/* The sun in the lens: a veil round it, a star, and its ghosts on the far side of the middle. */
vec3 flare(vec2 uv) {
  if (uSunAt.z <= 0.0) return vec3(0.0);
  float open = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472;
    open += step(0.99999, texture2D(tDepth, uSunAt.xy + vec2(cos(a), sin(a) * uAspect) * 0.004).r);
  }
  open = open / 6.0 * uSunAt.z;
  if (open <= 0.0) return vec3(0.0);
  vec2 wide = vec2(uAspect, 1.0), to = (uv - uSunAt.xy) * wide;
  float far = length(to), turn = atan(to.y, to.x);
  vec3 c = vec3(1.0, 0.86, 0.66) * (0.10 / (1.0 + far * far * 28.0) + 0.05 * pow(max(0.0, 1.0 - far * 2.2), 3.0) * (0.55 + 0.45 * sin(turn * 6.0 + 0.7) * sin(turn * 11.0)));
  c += vec3(1.0, 0.9, 0.8) * 0.05 * exp(-abs(to.y) * 90.0) * exp(-abs(to.x) * 2.2);
  vec2 axis = (vec2(0.5) - uSunAt.xy) * wide, mid = (uv - 0.5) * wide;
  for (int i = 0; i < 4; i++) {
    float k = 0.35 + float(i) * 0.42, size = 0.035 + 0.03 * float(i == 2 ? 3 : i);
    float d = length(mid - axis * k) / size;
    vec3 tint = i == 0 ? vec3(0.5, 0.8, 1.0) : i == 1 ? vec3(1.0, 0.7, 0.4) : i == 2 ? vec3(0.45, 0.9, 0.7) : vec3(0.9, 0.6, 1.0);
    c += tint * 0.016 * smoothstep(1.0, 0.8, d) * (0.45 + 0.55 * d * d);
  }
  return c * open;
}
// AgX (Troy Sobotka), in the polynomial fit by Benjamin Wrensch, MIT.
vec3 agx(vec3 v) {
  v = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * v;
  v = clamp((log2(max(v, 1e-8)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 a = v * v, b = a * a;
  v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = l + (pow(max(v, 0.0), vec3(1.36)) * 1.10 - l) * 1.38;
  v = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * v;
  return pow(clamp(v, 0.0, 1.0), vec3(2.2));
}
void main() {
  vec2 d = vUv - 0.5;
  float r2 = dot(d * vec2(uAspect, 1.0), d * vec2(uAspect, 1.0)) / (0.25 + 0.25 * uAspect * uAspect);
  vec2 split = d * r2 * 0.0035 * uSpeed;
  vec3 c = vec3(texture2D(tScene, vUv + split).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv - split).b);
  if (uFocus.x > 0.0) c = focused(c);
  c *= mix(hollow(vUv), 1.0, uSpeed * 0.5);
  c += texture2D(tGlow, vUv).rgb * 0.11;
  c += flare(vUv) * 3.0 + shafts(vUv);
  c *= 1.0 - r2 * (0.30 + 0.16 * uSpeed) - smoothstep(0.35, 1.1, r2) * uPress * 0.75;
  if (uHelmet > 0.0) {
    // Inside the helmet: the visor's opening, out of focus at the edge of sight, and the rime that grows round it at speed.
    vec2 v = d * 2.0;
    float hole = pow(abs(v.x) / 1.16, 3.4) + pow(abs(v.y + 0.05) / 0.98, 3.4);
    vec2 w = vUv * vec2(uAspect, 1.0);
    float rime = cloudy(w * 9.0) * 0.5 + cloudy(w * 23.0) * 0.3 + cloudy(w * 61.0) * 0.2;
    float frost = smoothstep(0.55, 1.0, hole) * (0.3 + 0.7 * uSpeed) * smoothstep(0.38, 0.72, rime);
    c = mix(c, c * 0.85 + vec3(0.26, 0.29, 0.33), frost * 0.42 * uHelmet);
    if (FALL > 0.5) {
      // Snow in the air lands on the visor: each flake a soft white smudge that melts and runs off with the wind of the ride.
      for (int k = 0; k < 2; k++) {
        vec2 g = w * (k == 0 ? 6.0 : 11.0) + float(k) * 17.3, cell = floor(g);
        float born = hash(cell) * 9.0, age = fract(uWet * (0.16 + 0.1 * hash(cell + 3.1)) + born), turn = floor(uWet * (0.16 + 0.1 * hash(cell + 3.1)) + born);
        float there = step(0.62, hash(cell + turn * 7.7));
        vec2 at = cell + 0.25 + 0.5 * vec2(hash(cell + turn + 1.3), hash(cell + turn + 2.9)) + normalize(d + 0.001) * age * age * 0.35 * uSpeed;
        vec2 off = (g - at) * vec2(1.0, 1.0 - 0.45 * age);
        float blob = smoothstep(0.16 + 0.1 * hash(cell + 5.5), 0.02, length(off)) * smoothstep(0.0, 0.04, age) * (1.0 - age) * there;
        c = mix(c, c * 0.8 + vec3(0.42, 0.45, 0.49), blob * 0.5 * uHelmet);
      }
    }
    c *= 1.0 + 0.10 * uHelmet * smoothstep(0.9, 0.2, hole) * (v.y + 0.5);
    c = mix(c, vec3(0.004, 0.005, 0.007) + c * 0.02, smoothstep(0.80, 1.12, hole) * uHelmet);
  }
  c = agx(c * uExposure);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float grain = fract(sin(dot(gl_FragCoord.xy + uGrain * 91.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  gl_FragColor = vec4(c + grain * 0.014, 1.0);
}`;

export function createPost(renderer) {
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const stage = new THREE.Scene().add(quad), eye = new THREE.Camera();
  const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false,
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
  });
  const half = { type: THREE.HalfFloatType, depthBuffer: false };
  const scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
  const smeared = new THREE.WebGLRenderTarget(4, 4, half);
  const steps = Array.from({ length: 6 }, () => new THREE.WebGLRenderTarget(4, 4, half));
  const smear = pass(SMEAR, { tScene: scene.texture, tDepth: scene.depthTexture, uBack: new THREE.Matrix4(), uAmount: 0, uGrain: 0 });
  const down = pass(DOWN, { tIn: null, uTexel: new THREE.Vector2(), uFirst: 0 });
  const up = pass(UP, { tIn: null, uTexel: new THREE.Vector2(), uGain: 1 });
  up.blending = THREE.CustomBlending; up.blendSrc = up.blendDst = THREE.OneFactor;
  const film = pass(FILM, { tScene: smeared.texture, tGlow: steps[0].texture, uSpeed: 0, uPress: 0, uGrain: 0, uAspect: 1, uExposure: 1.5,
    tDepth: scene.depthTexture, uHelmet: 0, uWet: 0, uShafts: 1, uLens: 1, uSunAt: new THREE.Vector3(), uFocus: new THREE.Vector4() });
  const draw = (material, target) => { quad.material = material; renderer.setRenderTarget(target); renderer.render(stage, eye); };
  const now = new THREE.Matrix4(), last = new THREE.Matrix4(), sunAt = new THREE.Vector3(), ahead = new THREE.Vector3();
  mirror.map.value = smeared.texture;
  let fresh = true;

  return {
    size(width, height) {
      scene.setSize(width, height); smeared.setSize(width, height);
      steps.forEach((s, i) => s.setSize(Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1))));
      film.uniforms.uAspect.value = width / height;
    },
    /* For a slow machine: the ice stops mirroring, the air holds no shafts and hollows are not shaded, which are the dearest things drawn. */
    lean() { mirror.on.value = 0; film.uniforms.uShafts.value = 0; },
    /* After a cut there is no last frame to smear from. */
    cut() { fresh = true; },
    render(world, camera, dt, speed, press, helmet = 0, focus = 0) {
      renderer.setRenderTarget(scene);
      renderer.clear();
      renderer.render(world, camera);
      now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      // What the ice will mirror next frame is this one.
      mirror.view.value.copy(now);
      const facing = camera.getWorldDirection(ahead).dot(sun.value);
      sunAt.copy(camera.position).addScaledVector(sun.value, 1000).project(camera);
      film.uniforms.uSunAt.value.set(sunAt.x * 0.5 + 0.5, sunAt.y * 0.5 + 0.5,
        facing > 0 ? Math.max(0, 1 - Math.max(0, Math.max(Math.abs(sunAt.x), Math.abs(sunAt.y)) - 0.9) / 0.5) * (1 - weather.gloom) ** 2 : 0);
      film.uniforms.uHelmet.value = helmet;
      film.uniforms.uWet.value = (film.uniforms.uWet.value + dt) % 600;
      film.uniforms.uLens.value = 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      film.uniforms.uFocus.value.set(focus, 0.006 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), camera.near, camera.far);
      if (fresh) last.copy(now);
      smear.uniforms.uBack.value.copy(now).invert().premultiply(last);
      last.copy(now);
      fresh = false;
      const grain = Math.random();
      // A shutter open for a hundredth of a second, whatever the frame rate.
      smear.uniforms.uAmount.value = Math.min(1, 0.0105 / Math.max(dt, 0.004));
      smear.uniforms.uGrain.value = film.uniforms.uGrain.value = grain;
      draw(smear, smeared);
      let from = smeared;
      steps.forEach((to, i) => {
        down.uniforms.tIn.value = from.texture;
        down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
        down.uniforms.uFirst.value = i ? 0 : 1;
        draw(down, to);
        from = to;
      });
      renderer.autoClear = false;
      for (let i = steps.length - 1; i > 0; i--) {
        up.uniforms.tIn.value = steps[i].texture;
        up.uniforms.uTexel.value.set(1 / steps[i].width, 1 / steps[i].height);
        draw(up, steps[i - 1]);
      }
      film.uniforms.uSpeed.value = speed;
      film.uniforms.uPress.value = press;
      draw(film, null);
      renderer.autoClear = true;
    },
  };
}
