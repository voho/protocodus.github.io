/* From the lit scene to the screen: speed smear, glow, and the film's curve.

   The smear is the camera's own movement: each pixel is put back where it was
   a frame ago, from its depth, and averaged along the way. The slider and sled
   travel with the camera, so they mark themselves (alpha 0) and stay sharp. */
import * as THREE from 'three';
import { sun, air } from './light.js';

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
  for (int i = 0; i < 9; i++) {
    vec4 tap = texture2D(tScene, vUv + trail * ((float(i) + 0.5 + jitter) / 9.0 - 0.5));
    float keep = step(0.5, tap.a);
    sum += min(tap.rgb, vec3(14.0)) * keep; n += keep;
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
uniform float uSpeed, uPress, uGrain, uAspect, uExposure;
uniform vec3 uSunAt, uSunTint;   // where the sun is on the screen and how much of it is in the picture; its colour
uniform vec4 uFocus;             // a long lens: the distance held sharp, how fast the rest softens (0: all sharp), the camera's near and far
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
  if (uFocus.y > 0.0) {
    // Television's long lenses hold the jumper and let the mountain behind go soft.
    float far = uFocus.z * uFocus.w / (uFocus.w - texture2D(tDepth, vUv).r * (uFocus.w - uFocus.z));
    float soft = min(1.0, abs(far - uFocus.x) / far * uFocus.y) * 0.011;
    if (soft > 0.0008) {
      float turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
      for (int i = 0; i < 10; i++) {
        float a = turn + float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 10.0) * soft;
        c += min(texture2D(tScene, vUv + vec2(cos(a) / uAspect, sin(a)) * r).rgb, vec3(12.0));
      }
      c /= 11.0;
    }
  }
  c += texture2D(tGlow, vUv).rgb * 0.11;
  if (uSunAt.z > 0.0) {
    // The sun in the lens: a veil round it, a streak across it, and its ghosts on the far side of the middle.
    float clear = 0.0;
    for (int i = 0; i < 5; i++) clear += step(0.99999, texture2D(tDepth, uSunAt.xy + vec2(float(i - 2) * 0.006, float(i == 1 || i == 3 ? 1 : 0) * 0.008 - 0.004)).r) * 0.2;
    vec2 wide = vec2(uAspect, 1.0), off = (vUv - uSunAt.xy) * wide;
    float far = length(off);
    vec3 lens = uSunTint * (exp(-far * 4.5) * 0.30 + exp(-abs(off.y) * 70.0 - abs(off.x) * 2.2) * 0.22);
    vec2 axis = vec2(0.5) - uSunAt.xy;
    lens += vec3(0.35, 0.6, 1.0) * smoothstep(0.045, 0.02, length((vUv - uSunAt.xy - axis * 1.3) * wide)) * 0.035;
    lens += vec3(1.0, 0.55, 0.25) * smoothstep(0.10, 0.07, length((vUv - uSunAt.xy - axis * 1.75) * wide)) * 0.022;
    lens += vec3(0.5, 1.0, 0.6) * smoothstep(0.03, 0.01, length((vUv - uSunAt.xy - axis * 2.3) * wide)) * 0.04;
    c += lens * uSunAt.z * clear * 2.2;
  }
  c *= 1.0 - r2 * (0.30 + 0.16 * uSpeed) - smoothstep(0.35, 1.1, r2) * uPress * 0.75;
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
  const film = pass(FILM, { tScene: smeared.texture, tGlow: steps[0].texture, uSpeed: 0, uPress: 0, uGrain: 0, uAspect: 1, uExposure: 1.12,
    tDepth: scene.depthTexture, uSunAt: new THREE.Vector3(), uSunTint: air.uSunGlow.value, uFocus: new THREE.Vector4() });
  const sunAt = new THREE.Vector3(), ahead = new THREE.Vector3();
  const draw = (material, target) => { quad.material = material; renderer.setRenderTarget(target); renderer.render(stage, eye); };
  const now = new THREE.Matrix4(), last = new THREE.Matrix4();
  let fresh = true;

  return {
    size(width, height) {
      scene.setSize(width, height); smeared.setSize(width, height);
      steps.forEach((s, i) => s.setSize(Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1))));
      film.uniforms.uAspect.value = width / height;
    },
    /* After a cut there is no last frame to smear from. */
    cut() { fresh = true; },
    expose(value) { film.uniforms.uExposure.value = value; },
    /* Hold what is `distance` metres away sharp and soften the rest, as a long lens does; 0 for everything sharp. */
    focus(distance) { film.uniforms.uFocus.value.x = distance; },
    render(world, camera, dt, speed, press) {
      renderer.setRenderTarget(scene);
      renderer.clear();
      renderer.render(world, camera);
      now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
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
      // Where the sun stands in the picture, fading out as it leaves by an edge.
      sunAt.copy(camera.position).addScaledVector(sun.value, 1e4).project(camera);
      const inFront = camera.getWorldDirection(ahead).dot(sun.value) > 0.05, edge = Math.max(Math.abs(sunAt.x), Math.abs(sunAt.y));
      film.uniforms.uSunAt.value.set(sunAt.x * 0.5 + 0.5, sunAt.y * 0.5 + 0.5, inFront ? Math.min(1, Math.max(0, (1.25 - edge) / 0.4)) : 0);
      // The longer the lens, the shallower what it holds.
      film.uniforms.uFocus.value.set(film.uniforms.uFocus.value.x, film.uniforms.uFocus.value.x > 0 ? 0.55 / Math.tan(camera.fov * Math.PI / 360) : 0, camera.near, camera.far);
      film.uniforms.uSpeed.value = speed;
      film.uniforms.uPress.value = press;
      draw(film, null);
      renderer.autoClear = true;
    },
  };
}
