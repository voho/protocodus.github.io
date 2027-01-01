import * as THREE from 'three';
import { imageElement } from './stage-textures.js';

// Every material, shadow map and effect reads this one vector, so changing the
// time of day only has to move it. It starts at the dusk stage's sun.
export const sunDirection = new THREE.Vector3(-0.419, 0.127, -0.899).normalize();
// The headlamp pair shares one lighting evaluation in view space.
export const headlamp = {
  position: { value: new THREE.Vector3() },
  direction: { value: new THREE.Vector3(0, 0, -1) },
  right: { value: new THREE.Vector3(1, 0, 0) },
};
const lightRight = new THREE.Vector3(sunDirection.z, 0, -sunDirection.x).normalize();
const lightUp = new THREE.Vector3().crossVectors(sunDirection, lightRight);
// Live values shared by the stage, car and particle shaders.
export const weather = {
  // The baked reflections light what the materials of three.js do not.
  reflections: { value: null },
  environment: { value: 0 },
  wet: { value: 0 },
  autumn: { value: 0 },
  rain: { value: 0 },
  snow: { value: 0 },
  // Strength of the lamps, the distance in metres where they give out, and
  // how much of the wide rally lamp pod is lit.
  lamps: { value: new THREE.Vector3(1, 80, 0) },
  // Uniform haze, extra haze in the valley, the most it may cover and how high
  // above the eye it reaches.
  haze: { value: new THREE.Vector4(0.00095, 0.0026, 0.94, 1e5) },
  // Heights at which the haze of the valley begins to thin and where it ends.
  mistLayer: { value: new THREE.Vector2(4, 24) },
  // Ambient light on unlit particles, and on the captured roadside probes.
  air: { value: new THREE.Color(1, 1, 1) },
  windows: { value: 0 },
  // How much sun a passing cloud takes, and the time that moves the clouds.
  clouds: { value: new THREE.Vector2() },
};
// Moves the dither of every see-through surface from frame to frame, so that the
// frames average to an even blend. Below zero while no frames are averaged.
export const ditherPhase = { value: -1 };
// Half-height of the two stage shadow maps and how far the car may move along
// it before a redraw. A low sun stretches the same map over much more road.
export const shadowReach = { near: 18, nearStep: 4, broad: 66, broadStep: 18 };

// `clarity` thins the haze where the air is drier or higher than in Bohemia.
export function setDaylight(condition, { clarity, mistTop, mistLayer, leafFall = 1 }) {
  sunDirection.fromArray(condition.sun).normalize();
  lightRight.set(sunDirection.z, 0, -sunDirection.x).normalize();
  lightUp.crossVectors(sunDirection, lightRight);
  const steep = THREE.MathUtils.smoothstep(sunDirection.y, 0.13, 0.6);
  shadowReach.near = 18 + 16 * steep;
  shadowReach.nearStep = 4 + 4 * steep;
  shadowReach.broad = 66 + 54 * steep;
  shadowReach.broadStep = 18 + 20 * steep;
  weather.wet.value = condition.wet;
  weather.autumn.value = (condition.autumn ?? 0) * leafFall;
  weather.rain.value = condition.rain;
  weather.snow.value = condition.snow;
  weather.lamps.value.fromArray(condition.lamps);
  weather.haze.value.set(...condition.haze, condition.mist ? mistTop : 1e5);
  weather.mistLayer.value.fromArray(mistLayer);
  weather.haze.value.x *= clarity;
  weather.haze.value.y *= clarity;
  weather.air.value.setRGB(...condition.air);
  weather.windows.value = condition.windows;
  weather.clouds.value.x = condition.clouds ?? 0;
  [fogSkyColor, fogSunColor, fogMistColor].forEach((color, i) => color.set(condition.hazeColors[i]));
}

// A logarithmic WebP retains the bright sky in a small browser download. Decode
// to linear half-floats before Three filters it for the sky, paint and water.
async function decodeOnPage(url, table, signal) {
  const image = await imageElement(url, signal);
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const rgba = ctx.getImageData(0, 0, image.width, image.height).data;
  const half = new Uint16Array(rgba.length);
  for (let start = 0; start < rgba.length; start += 131072) {
    signal.throwIfAborted();
    const end = Math.min(start + 131072, rgba.length);
    for (let i = start; i < end; i += 4) {
      half[i] = table[rgba[i]];
      half[i + 1] = table[rgba[i + 1]];
      half[i + 2] = table[rgba[i + 2]];
      half[i + 3] = 0x3c00;
    }
    if (end < rgba.length) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { width: image.width, height: image.height, half };
}

function decodeOffThread(url, table, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./radiance-worker.js', import.meta.url));
    const clean = () => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => {
      clean();
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => {
      event.preventDefault();
      clean();
      reject(new Error(event.message));
    };
    worker.onmessage = ({ data }) => {
      clean();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.postMessage({ url, table });
  });
}

async function loadSkyTexture(name, peak, environment, signal) {
  const table = Uint16Array.from({ length: 256 }, (_, i) =>
    THREE.DataUtils.toHalfFloat(Math.expm1((i / 255) * Math.log1p(32 * peak)) / 32),
  );
  const url = new URL(name + '.webp', import.meta.url).href;
  let pixels;
  if (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap !== 'undefined'
  ) {
    try {
      pixels = await decodeOffThread(url, table, signal);
    } catch {
      signal.throwIfAborted();
    }
  }
  pixels ??= await decodeOnPage(url, table, signal);
  signal.throwIfAborted();
  const texture = new THREE.DataTexture(
    pixels.half,
    pixels.width,
    pixels.height,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  texture.name = name;
  if (environment) texture.mapping = THREE.CubeUVReflectionMapping;
  else texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  // The prefiltered GL atlas starts with the bottom cube row. Its packed
  // roughness levels replace both hardware mipmaps and a runtime PMREM pass.
  texture.flipY = !environment;
  texture.generateMipmaps = false;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export async function loadSky({ id, look = id, skyPeak }, signal) {
  const [radiance, reflections] = await Promise.all([
    loadSkyTexture(look + '-radiance', skyPeak, false, signal),
    loadSkyTexture(look + '-reflections', skyPeak, true, signal),
  ]);
  return { radiance, reflections };
}

// The panorama reaches from the zenith to as far down as its height allows.
export const skyLookup = `
vec2 skyUv(sampler2D sky, vec3 direction) {
  vec2 size = vec2(textureSize(sky, 0));
  float down = 0.5 - asin(clamp(direction.y, -1., 1.)) * 0.31830989;
  return vec2(atan(direction.z, direction.x) * 0.15915494 + 0.5, 1. - down * size.x / (2. * size.y));
}`;

// Drawn last of the solid scenery, so that only visible sky costs anything.
export function skyDome() {
  const dome = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.ShaderMaterial({
    name: 'Sky',
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...stageUniforms, tSky: { value: null }, uLight: { value: 1 }, uPhase: ditherPhase },
    vertexShader: `varying vec3 vDirection;
void main() {
  vDirection = position;
  gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.)).xyww;
}`,
    // A spread of one texel, averaged over the frames, hides the steps of the
    // eight bit file.
    fragmentShader: `uniform sampler2D tSky;
uniform float uLight, uPhase;
varying vec3 vDirection;
${skyLookup}
${stageAir}
void main() {
  vec3 direction = normalize(vDirection);
  vec2 noise = fract(uPhase * vec2(1., 7.) + 52.9829189 * fract(vec2(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)), dot(gl_FragCoord.xy, vec2(0.00583715, 0.06711056)))));
  vec2 spot = skyUv(tSky, direction) + (uPhase < 0. ? vec2(0.) : noise - 0.5) / vec2(textureSize(tSky, 0));
  vec3 light = textureLod(tSky, spot, 0.).rgb * uLight;
  // The haze that swallows the distant hills also stands before the sky above
  // them, some 40 m deep. It never dims the glow around the sun.
  float veil = 1. - exp(-40. * uHaze.x / max(direction.y, .002));
  gl_FragColor = vec4(mix(light, max(light, airTowards(direction * 2000., 14.).rgb), veil), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  }));
  dome.name = 'Sky';
  dome.frustumCulled = false;
  dome.renderOrder = 1000;
  dome.visible = false;
  return dome;
}

// What the air between the camera and the scene scatters, for the light shafts
// in postprocess.js.
const scattered = {
  uSunDirection: sunDirection,
  uSunColor: new THREE.Color(),
  uLampPosition: headlamp.position.value,
  uLampDirection: headlamp.direction.value,
  uLampRight: headlamp.right.value,
  uLamps: weather.lamps.value,
  uLampColor: new THREE.Color(),
};
export function airLight(condition, near, far) {
  scattered.tNear = near.shadow.map.depthTexture;
  scattered.tFar = far.shadow.map.depthTexture;
  scattered.uNear = near.shadow.matrix;
  scattered.uFar = far.shadow.matrix;
  scattered.uSunColor.set(condition.sunColor).multiplyScalar(condition.sunPower * condition.shafts);
  scattered.uLampColor.setRGB(1, 0.86, 0.65).multiplyScalar(condition.lamps[0] * condition.beam * 0.06);
  return scattered;
}

// Quantize only the light-plane coordinates. Snapping on world X/Z still
// slides static shadows across texels on bends and on vertical crests.
export function positionShadow(light, centre, range) {
  const { camera, mapSize } = light.shadow;
  const stepX = (2 * camera.right) / mapSize.x, stepY = (2 * camera.top) / mapSize.y;
  const x = lightRight.dot(centre),
    y = lightUp.dot(centre);
  light.target.position
    .copy(centre)
    .addScaledVector(lightRight, Math.round(x / stepX) * stepX - x)
    .addScaledVector(lightUp, Math.round(y / stepY) * stepY - y);
  light.position.copy(light.target.position).addScaledVector(sunDirection, range);
  light.target.updateWorldMatrix(true, false);
  light.updateWorldMatrix(true, false);
}

// Travelling towards the sun changes depth but barely shifts the footprint.
// Keep extra depth on both sides of the road so a bend, not forward motion
// along the light rays, determines when we have to redraw the map.
const shift = new THREE.Vector3();
export function outsideShadowCache(light, centre, broad = false) {
  shift.subVectors(centre, light.target.position);
  return Math.abs(lightRight.dot(shift)) >= (broad ? 44 : 8) ||
    Math.abs(lightUp.dot(shift)) >= (broad ? shadowReach.broadStep : shadowReach.nearStep) ||
    Math.abs(sunDirection.dot(shift)) >= (broad ? 65 : 16);
}

export function distantShadow(scene, size) {
  // This collinear light supplies depth only. The material evaluates one sun.
  const light = new THREE.DirectionalLight(0xffffff, 0);
  light.name = 'Distant sunlight shadow';
  light.castShadow = true;
  light.shadow.autoUpdate = false;
  light.shadow.needsUpdate = true;
  light.shadow.mapSize.setScalar(Math.min(1024, size));
  Object.assign(light.shadow.camera, { left: -136, right: 136, top: shadowReach.broad, bottom: -shadowReach.broad, near: 4, far: 530 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.085;
  light.shadow.bias = -0.00042;
  light.shadow.intensity = 0.92;
  scene.add(light, light.target);
  return light;
}

export function carShadow(scene, world, broadSun, getCar) {
  // A small depth map that follows the car and is the only one redrawn every
  // frame. The two stage maps then keep their static contents between moves.
  const light = new THREE.DirectionalLight(0xffffff, 0);
  light.name = 'Car shadow';
  light.castShadow = true;
  light.shadow.autoUpdate = false;
  light.shadow.mapSize.setScalar(512);
  Object.assign(light.shadow.camera, { left: -3.4, right: 3.4, top: 3.4, bottom: -3.4, near: 1, far: 26 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.02;
  light.shadow.bias = -0.0004;
  light.shadow.intensity = 0.96;
  // Three has collected the colour list before it visits the shadow casters.
  // Switch entire groups at the start of each pass instead of zeroing draw
  // ranges on every individual piece of the car (some share geometry).
  const marker = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  marker.geometry.setAttribute('position', new THREE.Float32BufferAttribute(9, 3));
  marker.name = 'Car shadow pass marker';
  marker.castShadow = true;
  marker.frustumCulled = false;
  let carVisible;
  marker.onBeforeShadow = (_renderer, _mesh, _camera, shadowCamera) => {
    const car = getCar();
    carVisible ??= car.visible;
    const vehiclePass = shadowCamera === light.shadow.camera;
    car.visible = vehiclePass && carVisible;
    world.shadowPass(vehiclePass, shadowCamera === broadSun.shadow.camera);
  };
  scene.onAfterRender = () => {
    if (carVisible === undefined) return;
    getCar().visible = carVisible;
    carVisible = undefined;
    world.endShadows();
  };
  light.userData.disposeMarker = () => {
    marker.geometry.dispose();
    marker.material.dispose();
    marker.removeFromParent();
  };
  scene.add(light, light.target);
  scene.children.unshift(marker);
  marker.parent = scene;
  return light;
}

// A separable tent over a 3x3 neighbourhood, using the comparison sampler's
// bilinear interpolation to gather four pairs of taps. The weights move with
// the receiver in light space, so there is no screen-space noise on the road.
const shadowFilter = `
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && NUM_DIR_LIGHT_SHADOWS == 3
  float stageShadow(sampler2DShadow map, DirectionalLightShadow light, vec3 coord) {
    vec2 size = light.shadowMapSize;
    vec2 texel = coord.xy * size;
    vec2 centre = floor(texel + .5);
    vec2 f = texel + .5 - centre;
    vec2 a = 3. - 2. * f, b = 1. + 2. * f;
    vec2 lo = (centre - 1.5 + (2. - f) / a) / size;
    vec2 hi = (centre + .5 + f / b) / size;
    float z = coord.z + light.shadowBias;
    float sun = a.y * (a.x * texture(map, vec3(lo, z)) + b.x * texture(map, vec3(hi.x, lo.y, z)))
              + b.y * (a.x * texture(map, vec3(lo.x, hi.y, z)) + b.x * texture(map, vec3(hi, z)));
    return mix(1., sun * .0625, light.shadowIntensity);
  }
#endif`;

// Blend the two stage maps, then multiply by the car's own map. The two
// extra lights only supply depth, so skip their shading.
function sunShadowLighting() {
  // Water fills the pores of soil, bark and stone: they darken and turn glossy.
  return `
  #if !defined(STAGE_CAR) && !defined(STAGE_WATER)
    #if defined(STAGE_COVER) && defined(USE_FOG)
      material.diffuseColor = autumnCover(material.diffuseColor, cameraPosition.xz + vAtmoData.xz);
    #endif
    #define SOAK(c) (mix(c, vec3(dot(c, vec3(.3, .6, .1))), .3 * uWet) * (1. - .34 * uWet))
    material.diffuseColor = SOAK(material.diffuseColor);
    #ifdef STANDARD
      material.diffuseContribution = SOAK(material.diffuseContribution);
      material.roughness = mix(material.roughness, max(.4, material.roughness * .72), uWet * .8);
    #endif
    if (uSnow > 0.) {
      // Snow lies where a surface faces the sky, and thins out in patches.
      #ifdef USE_FOG
        vec3 spot = cameraPosition + vAtmoData.xyz;
      #else
        vec3 spot = vec3(0.);
      #endif
      float drift = snowNoise(spot.xz * .55) * .6 + snowNoise(spot.xz * 2.3 + spot.y) * .4;
      float lying = smoothstep(.3, .62, dot(normal, uSkyward) + (drift - .5) * .55);
      #ifdef STAGE_CROWN
        // The branches of a tree carry it in shelves, with bare ones under each.
        float shelf = snowNoise(vec2(spot.x + spot.z * .7, spot.y * 2.6) * 1.1) * .6 + snowNoise(vec2(spot.z - spot.x * .6, spot.y * 1.8) * 2.7) * .4;
        #ifdef PROJECTED_TREE
          // A projection flattens the gaps between sprays of needles.
          // Break up a continuous shelf on the branches and integrate the
          // finer flecks as the combined crown shrinks to a few pixels.
          float flecks = snowNoise(treeUV * vec2(46.,68.) + 31. * vTreeSeed);
          shelf = .56 * shelf + .44 * mix(flecks, .5, smoothstep(.5, 2.5, mip));
          // Leave upright bark bare, as on the nearby trunk mesh.
          lying = mix(.9 * smoothstep(.49, .69, shelf + .2 * dot(normal, uSkyward)), lying, wood);
        #else
          lying = .9 * smoothstep(.48, .7, shelf + .2 * dot(normal, uSkyward));
        #endif
      #endif
      vec3 snowColor = mix(vec3(.70, .76, .85), vec3(.86, .88, .90), drift);
      #ifdef STAGE_LANE
        // Studs pack the snow to grey ice in the wheel tracks and reach the tarmac here and there.
        float packed = smoothstep(.12, .75, track + (fine.g - .5) * .5) * smoothstep(0., .7, into);
        lying = 1. - packed * (.30 + .52 * smoothstep(.42, .75, macro.g * .6 + fine.r * .4));
        snowColor = mix(snowColor, vec3(.50, .56, .64), packed * .75);
        float ice = smoothstep(.2, .6, vWet);
        lying *= 1. - .8 * ice;
      #endif
      // The leaves that are still up have turned; the darker conifers stay green.
      vec3 leaf = material.diffuseColor;
      float shine = dot(leaf, vec3(.3, .6, .1));
      float turned = .7 * smoothstep(1.04, 1.35, leaf.g / max(leaf.r, .001)) * smoothstep(.03, .09, shine);
      #ifdef STAGE_PEOPLE
        // People and animals move and are warm: no snow settles on them.
        turned = 0.;
        lying = 0.;
      #endif
      #ifdef STAGE_CROWN
        // Blossom has withered.
        turned = max(turned, smoothstep(1.05, 1.3, leaf.b / max(leaf.g, .001)));
      #endif
      #define FROST(c) mix(mix(c, dot(c, vec3(.3, .6, .1)) * vec3(1.5, .86, .4), turned), snowColor, lying * uSnow)
      material.diffuseColor = FROST(material.diffuseColor);
      #ifdef STANDARD
        material.diffuseContribution = FROST(material.diffuseContribution);
        material.roughness = mix(material.roughness, .82, lying * uSnow);
      #endif
    }
  #endif
  float cloudShade = 1.;
  #ifdef USE_FOG
    cloudShade = cloudSun(cameraPosition.xz + vAtmoData.xz);
  #endif
  ` + THREE.ShaderChunk.lights_fragment_begin.replace(
    /(directLight\.color \*= [^;]*getShadow\( directionalShadowMap\[ i \][^;]+;)(\s*#endif\s*)(RE_Direct\([^;]+;)/,
    (match, standard, endif, shade) => `
    #if NUM_DIR_LIGHT_SHADOWS == 3 && defined(SHADOWMAP_TYPE_PCF) && UNROLLED_LOOP_INDEX == 0
      if (receiveShadow && directLight.visible) {
        // Orthographic coordinates already have w = 1.
        vec3 nearCoord = vDirectionalShadowCoord[0].xyz;
        vec2 edge = abs(nearCoord.xy * 2.0 - 1.0);
        float blend = smoothstep(.73, .97, max(edge.x, edge.y));
        blend = max(blend, smoothstep(.83, .98, nearCoord.z));
        float closeLight = 1.0, farLight = 1.0;
        if (blend < 1.0 && nearCoord.z > 0.) closeLight = stageShadow(directionalShadowMap[0], directionalLightShadows[0], nearCoord);
        if (blend > 0.0) {
          vec3 farCoord = vDirectionalShadowCoord[1].xyz;
          vec3 farEdge = abs(farCoord * 2.0 - 1.0);
          float extent = max(farEdge.z, max(farEdge.x, farEdge.y));
          if (extent < .99) {
            farLight = stageShadow(directionalShadowMap[1], directionalLightShadows[1], farCoord);
            farLight = mix(farLight, 1., smoothstep(.78, .99, extent));
          }
        }
        directLight.color *= mix(closeLight, farLight, blend);
        vec3 carCoord = abs(vDirectionalShadowCoord[2].xyz * 2.0 - 1.0);
        if (directionalLightShadows[2].shadowIntensity > 0. && max(carCoord.x, max(carCoord.y, carCoord.z)) < .98)
          directLight.color *= stageShadow(directionalShadowMap[2], directionalLightShadows[2], vDirectionalShadowCoord[2].xyz);
      }
    #elif NUM_DIR_LIGHT_SHADOWS != 3 || !defined(SHADOWMAP_TYPE_PCF)
      ${standard}
    #endif${endif}
    #if defined(ROAD_RECEIVER) && UNROLLED_LOOP_INDEX == 0
      directLight.color *= vehicleSun() * vStageSky.y;
    #elif defined(STAGE_CAR) && !defined(USE_SHADOWMAP)
      directLight.color *= carSky.y;
    #endif
    #if NUM_DIR_LIGHT_SHADOWS != 3 || UNROLLED_LOOP_INDEX == 0
      directLight.color *= cloudShade;
      ${shade}
    #endif`,
  ) + `
  {
    IncidentLight directLight;
    directLight.color = lampLight(geometryPosition, directLight.direction);
    directLight.visible = directLight.color.r > .001;
    if (directLight.visible)
      RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }`;
}
// What the light does everywhere on the stage. The grass uses it per blade, in
// its vertex shader, and everything else per pixel.
export const stageLight = `
uniform vec3 uLampPosition, uLampDirection, uLampRight, uLamps;
uniform float uWet, uSnow, uAutumn;
uniform vec2 uClouds;
float snowHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float snowNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(snowHash(i), snowHash(i + vec2(1., 0.)), f.x), mix(snowHash(i + vec2(0., 1.)), snowHash(i + 1.), f.x), f.y);
}
// Match the roadside blades, crops and hedges to the ground and the aerial
// image underneath. Restrict the change to plant greens so exposed soil,
// rock, white blossom and the purple lavender heads keep their pigments.
vec3 autumnCover(vec3 c, vec2 at) {
  if (uAutumn <= 0.) return c;
  float green = smoothstep(.025, .34, (c.g - max(c.b, .80*c.r)) / max(.001, c.g));
  float swatch = snowNoise(at * .041);
  float dry = smoothstep(.17, .9, swatch + uAutumn - .94);
  vec3 straw = mix(vec3(1.90, 1.18, .35), vec3(1.60, .75, .26), dry);
  float value = dot(c, vec3(.26, .65, .09));
  return mix(c, value * straw, uAutumn * green * (.33 + .68 * swatch));
}
// The sun that passing clouds let through at a place on the map.
float cloudSun(vec2 at) {
  if (uClouds.x <= 0.) return 1.;
  vec2 under = at + uClouds.y * vec2(5.5, 2.4);
  return 1. - uClouds.x * smoothstep(.54, .7, snowNoise(under * .0068) * .72 + snowNoise(under * .023 + 7.) * .28);
}
// The headlamps at a point in view space, and the direction they shine from.
// Their pools overlap down the road, so one light stands for the pair.
vec3 lampLight(vec3 point, out vec3 from) {
  vec3 toLamp = uLampPosition - point;
  float ahead = dot(-toLamp, uLampDirection);
  from = vec3(0., 0., 1.);
  if (ahead <= .05 || ahead >= uLamps.y) return vec3(0.);
  float x = dot(-toLamp, uLampRight);
  float y = dot(-toLamp, cross(uLampRight, uLampDirection));
  float side = abs(abs(x) - (.6 + .055 * ahead));
  float beam = 1. - smoothstep(.10, .45 + .5 * uLamps.z, side / (ahead + 1.));
  beam *= 1. - smoothstep(.035, .12 + .34 * uLamps.z, y / (ahead + .25));
  beam *= smoothstep(.2, 2.8, ahead) * (1. - smoothstep(uLamps.y * .55, uLamps.y, ahead));
  from = normalize(toLamp + uLampRight * (.58 * clamp(x * 2., -1., 1.)));
  return vec3(1., .86, .65) * beam * uLamps.x * (320. / (dot(toLamp, toLamp) / (1. + .035 * uLamps.z * ahead) + 10. + 80. * uLamps.z));
}`;
const cascadeLighting = sunShadowLighting();

const fogSkyColor = new THREE.Color(0xa3b2c8);
const fogSunColor = new THREE.Color(0xffc487);
const fogMistColor = new THREE.Color(0xc6cdd6);

// The colour of the air towards a point, and how much of the point it hides.
export const stageAir = `
uniform vec3 uSunDir, uFogSkyColor, uFogSunColor, uFogMistColor;
uniform vec4 uHaze;
uniform vec2 uMistLayer;
vec4 airTowards(vec3 offset, float height) {
  float far = length(offset);
  vec3 direction = offset / max(far, 0.001);
  far = min(far, uHaze.w / max(direction.y, 0.002));
  // A ridge can be in clear air while the view from the car crosses mist.
  // Sample the air halfway along the ray as well as over the destination.
  vec2 low = 1. - smoothstep(vec2(uMistLayer.x), vec2(uMistLayer.y), vec2(height, height - .5 * offset.y));
  float lowHeight = mix(low.x, low.y, .38);
  float valleyMist = 1. - exp(-far * (uHaze.y * (.19 + lowHeight)) * smoothstep(28., 250., far));
  float sunDot = max(dot(direction, uSunDir), 0.0);
  float mie = pow(sunDot, 5.5) * 0.66 + pow(sunDot, 22.0) * 0.50;
  vec3 horizonColor = mix(uFogSkyColor, uFogMistColor, lowHeight * 0.55);
  // Reduce the overlap between the uniform haze and the valley mist.
  // Approach the weather limit smoothly so the last hills stay distinct.
  float veil = 1. - exp(-far * uHaze.x);
  float combined = veil + valleyMist * (.5 - .28 * veil);
  float shoulder = mix(.20, .04, smoothstep(.925, .985, uHaze.z));
  float edge = max(0., 1. - abs(combined - uHaze.z) / shoulder);
  float opacity = min(combined, uHaze.z) - .25 * shoulder * edge * edge;
  return vec4(mix(horizonColor, uFogSunColor, clamp(mie, 0.0, 1.0)), opacity);
}`;
const atmoFogFragment = `
#ifdef USE_FOG
  {
    vec4 air = airTowards(vAtmoData.xyz, vAtmoData.w);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, air.rgb, air.a);
  }
#endif
`;

export const stageUniforms = {
  uSunDir: { value: sunDirection },
  uFogSkyColor: { value: fogSkyColor },
  uFogSunColor: { value: fogSunColor },
  uFogMistColor: { value: fogMistColor },
  uHaze: weather.haze,
  uMistLayer: weather.mistLayer,
  uLampPosition: headlamp.position,
  uLampDirection: headlamp.direction,
  uLampRight: headlamp.right,
  uLamps: weather.lamps,
  uWet: weather.wet,
  uAutumn: weather.autumn,
  uSnow: weather.snow,
  uClouds: weather.clouds,
};

export function applyStageLighting(scene) {
  const materials = new Set();
  scene.traverse((node) => {
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
      if (
        mat &&
        !mat.userData._bohemianSunApplied &&
        (mat.isMeshLambertMaterial ||
          mat.isMeshStandardMaterial ||
          mat.isMeshPhongMaterial ||
          mat.isMeshBasicMaterial ||
          mat.isLineBasicMaterial)
      )
        materials.add(mat);
    }
  });
  for (const material of materials) {
    material.userData._bohemianSunApplied = true;
    const compile = material.onBeforeCompile,
      originalKey = material.customProgramCacheKey();
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, stageUniforms);
      if (!material.isMeshBasicMaterial && !material.isLineBasicMaterial) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n#define uSkyward viewMatrix[1].xyz\n' + stageLight)
          .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n' + shadowFilter)
          .replace('#include <lights_fragment_begin>', cascadeLighting);
      }
      if (material.fog !== false) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec4 vAtmoData;')
          .replace(
            '#include <fog_vertex>',
            `#include <fog_vertex>
            #ifdef USE_FOG
              vec3 _atmoOffset = transpose(mat3(viewMatrix)) * mvPosition.xyz;
              vAtmoData = vec4(_atmoOffset, cameraPosition.y + _atmoOffset.y);
            #endif`,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            '#include <common>\nvarying vec4 vAtmoData;' + stageAir,
          )
          .replace('#include <tonemapping_fragment>', atmoFogFragment + '\n#include <tonemapping_fragment>')
          .replace('#include <fog_fragment>', '');
      }
    };
    material.customProgramCacheKey = () => originalKey + '/bohemian-sun-v10';
    material.needsUpdate = true;
  }
}
