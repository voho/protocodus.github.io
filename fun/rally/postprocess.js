import * as THREE from 'three';

const fullscreenVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const brightFragment = `
uniform sampler2D tScene;
uniform vec2 uHalfTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
void main() {
  vec3 c = (
    max(texture2D(tScene, vUv + vec2(-uHalfTexel.x, -uHalfTexel.y)).rgb, vec3(0.0)) +
    max(texture2D(tScene, vUv + vec2( uHalfTexel.x, -uHalfTexel.y)).rgb, vec3(0.0)) +
    max(texture2D(tScene, vUv + vec2(-uHalfTexel.x,  uHalfTexel.y)).rgb, vec3(0.0)) +
    max(texture2D(tScene, vUv + vec2( uHalfTexel.x,  uHalfTexel.y)).rgb, vec3(0.0))
  ) * 0.25;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp(luma - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = (soft * soft) / max(4.0 * uKnee, 0.0001);
  float contrib = max(soft, luma - uThreshold) / max(luma, 0.0001);
  vec3 outColor = c * max(contrib, 0.0);
  float maxLuma = max(outColor.r, max(outColor.g, outColor.b));
  if (maxLuma > 6.0) outColor *= 6.0 / maxLuma;
  gl_FragColor = vec4(outColor, 1.0);
}`;

const blurFragment = `
uniform sampler2D tInput;
uniform vec2 uTexelOffset;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
  vec2 o1 = uTexelOffset * 1.384615;
  vec2 o2 = uTexelOffset * 3.230769;
  sum += (texture2D(tInput, vUv + o1).rgb + texture2D(tInput, vUv - o1).rgb) * 0.316216;
  sum += (texture2D(tInput, vUv + o2).rgb + texture2D(tInput, vUv - o2).rgb) * 0.070270;
  gl_FragColor = vec4(sum, 1.0);
}`;

// Ambient obscurance estimated from the depth buffer alone (after McGuire's
// scalable ambient obscurance). It darkens creases and contact areas that the
// sun shadow maps and the sky light cannot resolve: under the car, at the foot
// of walls, fences and trunks, and between grass tufts.
const obscuranceFragment = `
uniform sampler2D tDepth;
uniform mat4 uProjection;
varying vec2 vUv;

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
  // Beyond this range the haze hides contact shading, and the sky has none.
  if (distance > 150.0) {
    gl_FragColor = vec4(1.0, 1.0, 0.0, 1.0);
    return;
  }
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 reach = 0.5 * 0.85 * vec2(uProjection[0][0], uProjection[1][1]) / distance;
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float t = (float(i) + 0.5) / 8.0;
    float angle = turn + float(i) * 2.399963;
    vec3 v = viewPosition(vUv + vec2(cos(angle), sin(angle)) * reach * sqrt(t)) - p;
    sum += max(0.0, dot(v, n) - 0.012 * distance) / (dot(v, v) + 0.02) * step(dot(v, v), 2.2);
  }
  float open = clamp(1.0 - 0.34 * sum, 0.0, 1.0);
  gl_FragColor = vec4(mix(open, 1.0, smoothstep(90.0, 150.0, distance)), distance / 150.0, 0.0, 1.0);
}`;

// The rotated sample pattern leaves grain. Average neighbours at a similar
// depth, so the shade does not bleed across the outline of the car.
const obscuranceBlurFragment = `
uniform sampler2D tInput;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 centre = texture2D(tInput, vUv).rg;
  float sum = 0.0, weight = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec2 tap = texture2D(tInput, vUv + vec2(float(x), float(y)) * uTexel).rg;
      float w = max(0.0, 1.0 - abs(tap.g - centre.g) * 600.0 / (1.0 + centre.g * 150.0));
      sum += tap.r * w;
      weight += w;
    }
  }
  gl_FragColor = vec4(weight > 0.0 ? sum / weight : centre.r, centre.g, 0.0, 1.0);
}`;

const compositeFragment = `
uniform sampler2D tScene;
uniform sampler2D tBloomTight;
uniform sampler2D tBloomWide;
uniform sampler2D tObscurance;
uniform float uObscurance;
uniform float uTime;
uniform vec2 uInvRes;
uniform float uExposure;
uniform vec3 uSunScreen;
uniform float uSunOpenness;
uniform float uSpeedNorm;
uniform float uImpact;
uniform float uBloomStrength;
uniform float uVignette;
uniform float uAspect;
varying vec2 vUv;

vec3 acesFilmic(vec3 x) {
  // Stephen Hill RRT+ODT fit (sRGB primaries)
  vec3 a = x * (x + 0.0245786) - 0.000090537;
  vec3 b = x * (0.983729 * x + 0.4329510) + 0.238081;
  return clamp(a / b, 0.0, 1.0);
}

void main() {
  vec2 fromCenter = vUv - vec2(0.5, 0.46);
  float r = length(vec2(fromCenter.x * uAspect, fromCenter.y));
  vec3 sceneCol;

  // Peripheral speed radial blur & subtle impact chromatic aberration
  float blurAmt = max(0.0, uSpeedNorm - 0.58) * smoothstep(0.58, 1.15, r) * 0.015;
  float caAmt = uImpact * smoothstep(0.18, 0.95, r) * 0.008;

  if (blurAmt > 0.0002 || caAmt > 0.0002) {
    vec2 dir = fromCenter / max(length(fromCenter), 0.0001);
    if (blurAmt > 0.0002) {
      vec3 acc = texture2D(tScene, vUv).rgb * 0.34;
      acc += texture2D(tScene, vUv - dir * blurAmt * 0.35).rgb * 0.24;
      acc += texture2D(tScene, vUv - dir * blurAmt * 0.70).rgb * 0.18;
      acc += texture2D(tScene, vUv - dir * blurAmt * 1.05).rgb * 0.14;
      acc += texture2D(tScene, vUv - dir * blurAmt * 1.40).rgb * 0.10;
      sceneCol = acc;
    } else {
      sceneCol = texture2D(tScene, vUv).rgb;
    }
    if (caAmt > 0.0002) {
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
    float w = -0.125 * dot(amp, vec3(0.2126, 0.7152, 0.0722));
    sceneCol = max((cE + (cN + cS + cW + cO) * w) / max(1.0 + 4.0 * w, 0.25), vec3(0.0));
  }

  if (uObscurance > 0.0) sceneCol *= mix(1.0, texture2D(tObscurance, vUv).r, uObscurance);

  vec3 bloomTight = texture2D(tBloomTight, vUv).rgb;
  vec3 bloomWide = texture2D(tBloomWide, vUv).rgb;
  vec3 hdr = sceneCol + (bloomTight * 0.45 + bloomWide * 0.75) * uBloomStrength;

  // Warm golden sun glare / veil + crepuscular sun shafts attenuated by roadside canopy openness
  if (uSunScreen.z > 0.15) {
    vec2 sunDelta = vUv - uSunScreen.xy;
    sunDelta.x *= uAspect;
    float sunDist = length(sunDelta);
    float forward = smoothstep(0.15, 0.88, uSunScreen.z);
    float halo = exp(-sunDist * 3.4) * 0.17 + exp(-sunDist * 11.0) * 0.24;
    float streak = exp(-abs(vUv.y - uSunScreen.y) * 26.0) * exp(-abs(sunDelta.x) * 2.1) * 0.07;
    hdr += vec3(1.0, 0.80, 0.48) * (halo + streak) * forward * uSunOpenness;

    vec2 rayStep = (clamp(uSunScreen.xy, vec2(-0.4), vec2(1.4)) - vUv) * 0.12;
    vec3 shafts = vec3(0.0);
    shafts += texture2D(tBloomWide, clamp(vUv + rayStep * 1.0, 0.0, 1.0)).rgb * 0.40;
    shafts += texture2D(tBloomWide, clamp(vUv + rayStep * 2.0, 0.0, 1.0)).rgb * 0.28;
    shafts += texture2D(tBloomWide, clamp(vUv + rayStep * 3.0, 0.0, 1.0)).rgb * 0.19;
    shafts += texture2D(tBloomWide, clamp(vUv + rayStep * 4.0, 0.0, 1.0)).rgb * 0.13;
    float shaftMask = exp(-sunDist * 1.35) * forward * (0.35 + 0.65 * uSunOpenness);
    hdr += shafts * vec3(1.06, 0.90, 0.68) * shaftMask * 0.30;
  }

  vec3 mapped = acesFilmic(hdr * uExposure);

  // Gentle micro-contrast S-curve and subtle warm-highlight / cool-shadow split tone
  mapped = mix(mapped, mapped * mapped * (3.0 - 2.0 * mapped), 0.22);
  float luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
  mapped = mix(vec3(luma), mapped, 1.12);
  vec3 splitTint = mix(vec3(0.985, 0.996, 1.018), vec3(1.018, 1.000, 0.972), smoothstep(0.18, 0.82, luma));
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

  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      uHalfTexel: { value: new THREE.Vector2(0.5 / 1280, 0.5 / 720) },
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
      uTexelOffset: { value: new THREE.Vector2() },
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

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tBloomTight: { value: null },
      tBloomWide: { value: null },
      tObscurance: { value: null },
      uObscurance: { value: 0 },
      uTime: { value: 0 },
      uInvRes: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uExposure: { value: 1.04 },
      uSunScreen: { value: new THREE.Vector3(0.5, 0.5, 0) },
      uSunOpenness: { value: 1.0 },
      uSpeedNorm: { value: 0 },
      uImpact: { value: 0 },
      uBloomStrength: { value: 0.30 },
      uVignette: { value: 0.19 },
      uAspect: { value: 16 / 9 },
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
  let curW = 0,
    curH = 0;

  function makeTarget(w, h, samples = 0, depthBuffer = false, type = THREE.HalfFloatType) {
    return new THREE.WebGLRenderTarget(w, h, {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer,
      stencilBuffer: false,
      samples,
    });
  }

  function releaseTargets() {
    sceneTarget?.dispose();
    brightTarget?.dispose();
    blurTargetA?.dispose();
    blurTargetB?.dispose();
    obscuranceTarget?.dispose();
    obscuranceBlurTarget?.dispose();
    sceneTarget = brightTarget = blurTargetA = blurTargetB = obscuranceTarget = obscuranceBlurTarget = null;
    curW = curH = 0;
  }

  function ensureSize(width, height) {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    if (sceneTarget && w === curW && h === curH) return sceneTarget;
    releaseTargets();
    curW = w;
    curH = h;
    const qw = Math.max(2, Math.floor(w / 4));
    const qh = Math.max(2, Math.floor(h / 4));
    sceneTarget = makeTarget(w, h, maxSamples, true);
    sceneTarget.depthTexture = new THREE.DepthTexture(w, h);
    const hw = Math.max(2, Math.floor(w / 2));
    const hh = Math.max(2, Math.floor(h / 2));
    obscuranceTarget = makeTarget(hw, hh, 0, false, THREE.UnsignedByteType);
    obscuranceBlurTarget = makeTarget(hw, hh, 0, false, THREE.UnsignedByteType);
    brightTarget = makeTarget(qw, qh, 0, false);
    blurTargetA = makeTarget(qw, qh, 0, false);
    blurTargetB = makeTarget(qw, qh, 0, false);
    return sceneTarget;
  }

  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  function renderComposite({
    exposure,
    sunScreen,
    sunOpenness,
    speedNorm,
    impact,
    aspect,
    camera,
    obscurance,
    time,
  }) {
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    const savedScissorTest = renderer.getScissorTest();
    renderer.setScissorTest(false);

    // Pass 1: Bright extraction + 4-tap downsample directly at quarter-res
    quad.material = brightMat;
    brightMat.uniforms.tScene.value = sceneTarget.texture;
    brightMat.uniforms.uHalfTexel.value.set(0.5 / curW, 0.5 / curH);
    renderer.setRenderTarget(brightTarget);
    renderer.render(postScene, postCamera);

    // Pass 2: Single wide 9-tap separable Gaussian blur (quarter-res)
    quad.material = blurMat;
    const qw = blurTargetA.width;
    const qh = blurTargetA.height;

    blurMat.uniforms.tInput.value = brightTarget.texture;
    blurMat.uniforms.uTexelOffset.value.set(1.45 / qw, 0);
    renderer.setRenderTarget(blurTargetA);
    renderer.render(postScene, postCamera);

    blurMat.uniforms.tInput.value = blurTargetA.texture;
    blurMat.uniforms.uTexelOffset.value.set(0, 1.45 / qh);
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

    // Pass 3: Final composite to default backbuffer with exact viewport/scissor
    quad.material = compositeMat;
    const cu = compositeMat.uniforms;
    cu.tScene.value = sceneTarget.texture;
    cu.tBloomTight.value = brightTarget.texture;
    cu.tBloomWide.value = blurTargetB.texture;
    cu.uInvRes.value.set(1 / curW, 1 / curH);
    cu.uExposure.value = exposure;
    cu.uSunScreen.value.copy(sunScreen);
    cu.uSunOpenness.value = sunOpenness;
    cu.uSpeedNorm.value = speedNorm;
    cu.uImpact.value = impact;
    cu.uAspect.value = aspect;
    cu.tObscurance.value = obscuranceBlurTarget.texture;
    cu.uObscurance.value = obscurance ? 0.85 : 0;
    cu.uTime.value = time;

    renderer.setRenderTarget(null);
    renderer.setViewport(savedViewport);
    renderer.setScissor(savedScissor);
    renderer.setScissorTest(savedScissorTest);
    renderer.render(postScene, postCamera);
  }

  return {
    ensureSize,
    renderComposite,
    invalidate: releaseTargets,
    dispose() {
      releaseTargets();
      quadGeo.dispose();
      brightMat.dispose();
      blurMat.dispose();
      obscuranceMat.dispose();
      obscuranceBlurMat.dispose();
      compositeMat.dispose();
    },
  };
}
