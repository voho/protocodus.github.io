import * as THREE from 'three';

// The solar disc in the local radiance panorama is 38° above the horizon
// and 159° clockwise from +X towards -Z.
export const sunDirection = new THREE.Vector3(-0.735, 0.616, -0.281).normalize();
const lightRight = new THREE.Vector3(sunDirection.z, 0, -sunDirection.x).normalize();
const lightUp = new THREE.Vector3().crossVectors(sunDirection, lightRight);

// A logarithmic WebP retains the bright sky in a small browser download. Decode
// to linear half-floats before Three filters it for the sky, paint and water.
async function decodeOnPage(url, table, signal) {
  const image = await new THREE.ImageLoader().loadAsync(url);
  signal.throwIfAborted();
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

export function loadDaylight(manager, onLoad) {
  const controller = new AbortController();
  const { signal } = controller;
  const table = new Uint16Array(256);
  for (let i = 0; i < table.length; i++)
    table[i] = THREE.DataUtils.toHalfFloat(Math.expm1((i / 255) * Math.log1p(32 * 24)) / 32);

  async function load(name, environment) {
    const url = new URL(name + '.webp', import.meta.url).href;
    manager.itemStart(url);
    try {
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
      texture.name = environment ? 'Bohemian afternoon reflections' : 'Bohemian afternoon radiance';
      texture.mapping = environment ? THREE.CubeUVReflectionMapping : THREE.EquirectangularReflectionMapping;
      texture.colorSpace = THREE.LinearSRGBColorSpace;
      // The prefiltered GL atlas starts with the bottom cube row. Its packed
      // roughness levels replace both hardware mipmaps and a runtime PMREM pass.
      texture.flipY = !environment;
      texture.generateMipmaps = false;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      onLoad(texture, environment);
    } catch {
      if (!signal.aborted) manager.itemError(url);
    } finally {
      manager.itemEnd(url);
    }
  }
  load('afternoon-radiance', false);
  load('afternoon-reflections', true);
  return () => controller.abort();
}

// Quantize only the light-plane coordinates. Snapping on world X/Z still
// slides static shadows across texels on bends and on vertical crests.
export function positionShadow(light, centre, range) {
  const step = (light.shadow.camera.right * 2) / light.shadow.mapSize.x;
  const x = lightRight.dot(centre),
    y = lightUp.dot(centre);
  light.target.position
    .copy(centre)
    .addScaledVector(lightRight, Math.round(x / step) * step - x)
    .addScaledVector(lightUp, Math.round(y / step) * step - y);
  light.position.copy(light.target.position).addScaledVector(sunDirection, range);
  light.target.updateWorldMatrix(true, false);
  light.updateWorldMatrix(true, false);
}

export function distantShadow(scene, size) {
  // This collinear light supplies depth only. The material evaluates one sun.
  const light = new THREE.DirectionalLight(0xffffff, 0);
  light.name = 'Distant sunlight shadow';
  light.castShadow = true;
  light.shadow.autoUpdate = false;
  light.shadow.needsUpdate = true;
  light.shadow.mapSize.setScalar(Math.min(1536, size));
  Object.assign(light.shadow.camera, { left: -153, right: 153, top: 153, bottom: -153, near: 4, far: 480 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.13;
  light.shadow.bias = -0.00042;
  light.shadow.radius = 1.6;
  light.shadow.intensity = 0.92;
  scene.add(light, light.target);
  return light;
}

const cascadeLightingSoft = THREE.ShaderChunk.lights_fragment_begin.replace(
  /directLight\.color \*= [^;]*getShadow\( directionalShadowMap\[ i \][^;]+;/,
  (standard) => `
    #if NUM_DIR_LIGHT_SHADOWS == 2 && UNROLLED_LOOP_INDEX == 0
      if (receiveShadow && directLight.visible) {
        vec3 nearCoord = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
        vec2 edge = abs(nearCoord.xy * 2.0 - 1.0);
        float blend = smoothstep(.73, .97, max(edge.x, edge.y));
        if (nearCoord.z < .005 || nearCoord.z > .995) blend = 1.0;
        float closeLight = 1.0, farLight = 1.0;
        if (blend < 1.0) {
          float ang = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
          float cs = cos(ang), sn = sin(ang);
          mat2 rot = mat2(cs, -sn, sn, cs);
          vec2 texel = 1.55 / directionalLightShadows[0].shadowMapSize;
          float acc = 0.0;
          vec4 sc = vDirectionalShadowCoord[0];
          vec2 o0 = rot * vec2(-0.62, 0.31) * texel * sc.w;
          vec2 o1 = rot * vec2(0.45, -0.58) * texel * sc.w;
          vec2 o2 = rot * vec2(0.74, 0.42) * texel * sc.w;
          vec2 o3 = rot * vec2(-0.34, -0.78) * texel * sc.w;
          acc += getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize,
            directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias,
            directionalLightShadows[0].shadowRadius, vec4(sc.xy + o0, sc.z, sc.w));
          acc += getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize,
            directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias,
            directionalLightShadows[0].shadowRadius, vec4(sc.xy + o1, sc.z, sc.w));
          acc += getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize,
            directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias,
            directionalLightShadows[0].shadowRadius, vec4(sc.xy + o2, sc.z, sc.w));
          acc += getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize,
            directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias,
            directionalLightShadows[0].shadowRadius, vec4(sc.xy + o3, sc.z, sc.w));
          closeLight = acc * 0.25;
        }
        if (blend > 0.0) {
          farLight = getShadow(directionalShadowMap[1], directionalLightShadows[1].shadowMapSize,
            directionalLightShadows[1].shadowIntensity, directionalLightShadows[1].shadowBias,
            directionalLightShadows[1].shadowRadius, vDirectionalShadowCoord[1]);
          vec2 farEdge = abs(vDirectionalShadowCoord[1].xy * 2.0 - 1.0);
          farLight = mix(farLight, 1.0, smoothstep(.77, .99, max(farEdge.x, farEdge.y)));
        }
        directLight.color *= mix(closeLight, farLight, blend);
      }
    #elif NUM_DIR_LIGHT_SHADOWS != 2
      ${standard}
    #endif`,
);

const cascadeLighting = THREE.ShaderChunk.lights_fragment_begin.replace(
  /directLight\.color \*= [^;]*getShadow\( directionalShadowMap\[ i \][^;]+;/,
  (standard) => `
    #if NUM_DIR_LIGHT_SHADOWS == 2 && UNROLLED_LOOP_INDEX == 0
      if (receiveShadow && directLight.visible) {
        vec3 nearCoord = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
        vec2 edge = abs(nearCoord.xy * 2.0 - 1.0);
        float blend = smoothstep(.73, .97, max(edge.x, edge.y));
        if (nearCoord.z < .005 || nearCoord.z > .995) blend = 1.0;
        float closeLight = 1.0, farLight = 1.0;
        if (blend < 1.0) closeLight = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize,
          directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias,
          directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
        if (blend > 0.0) {
          farLight = getShadow(directionalShadowMap[1], directionalLightShadows[1].shadowMapSize,
            directionalLightShadows[1].shadowIntensity, directionalLightShadows[1].shadowBias,
            directionalLightShadows[1].shadowRadius, vDirectionalShadowCoord[1]);
          vec2 farEdge = abs(vDirectionalShadowCoord[1].xy * 2.0 - 1.0);
          farLight = mix(farLight, 1.0, smoothstep(.77, .99, max(farEdge.x, farEdge.y)));
        }
        directLight.color *= mix(closeLight, farLight, blend);
      }
    #elif NUM_DIR_LIGHT_SHADOWS != 2
      ${standard}
    #endif`,
);

const fogSkyColor = new THREE.Color(0x9ebcd8);
const fogSunColor = new THREE.Color(0xffd9a3);
const fogMistColor = new THREE.Color(0xcad6dc);

const atmoFogFragment = `
#ifdef USE_FOG
  {
    float atmoDist = length(vAtmoData.xyz);
    vec3 atmoDir = vAtmoData.xyz / max(atmoDist, 0.001);
    float worldY = vAtmoData.w;
    float lowHeight = smoothstep(24.0, 4.0, worldY);
    float valleyMist = 1.0 - exp(-atmoDist * (0.00050 + 0.0020 * lowHeight) * smoothstep(28.0, 250.0, atmoDist));
    float atmoFactor = clamp(1.0 - exp(-atmoDist * 0.00072) + valleyMist * 0.40, 0.0, 0.94);
    float sunDot = max(dot(atmoDir, uSunDir), 0.0);
    float mie = pow(sunDot, 5.5) * 0.72 + pow(sunDot, 22.0) * 0.45;
    vec3 horizonColor = mix(uFogSkyColor, uFogMistColor, lowHeight * 0.55);
    vec3 scatterColor = mix(horizonColor, uFogSunColor, clamp(mie, 0.0, 1.0));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, scatterColor, atmoFactor);
  }
#endif
`;

export function applyStageLighting(scene, caps) {
  const softPCF = Boolean(caps?.pcfSoftShadows);
  const materials = new Set();
  scene.traverse((node) => {
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
      if (
        mat &&
        !mat.userData._bohemianSunApplied &&
        (mat.isMeshLambertMaterial ||
          mat.isMeshStandardMaterial ||
          mat.isMeshPhongMaterial ||
          mat.isMeshBasicMaterial)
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
      shader.uniforms.uSunDir = { value: sunDirection };
      shader.uniforms.uFogSkyColor = { value: fogSkyColor };
      shader.uniforms.uFogSunColor = { value: fogSunColor };
      shader.uniforms.uFogMistColor = { value: fogMistColor };
      if (!material.isMeshBasicMaterial) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_begin>',
          softPCF ? cascadeLightingSoft : cascadeLighting,
        );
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
            '#include <common>\nvarying vec4 vAtmoData;\nuniform vec3 uSunDir, uFogSkyColor, uFogSunColor, uFogMistColor;',
          )
          .replace('#include <tonemapping_fragment>', atmoFogFragment + '\n#include <tonemapping_fragment>')
          .replace('#include <fog_fragment>', '');
      }
    };
    material.customProgramCacheKey = () => originalKey + (softPCF ? '/bohemian-sun-pcf4' : '/bohemian-sun-v2');
    material.needsUpdate = true;
  }
}
