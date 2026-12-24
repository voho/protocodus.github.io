// The atlas stores surrounding opaque surfaces under uniform diffuse light.
// Its transparent directions use the current scene environment and exposure.
import * as THREE from 'three';

import { weather } from '../world/daylight.js';
import { sampleRoadside, roadsideEnvironment } from '../world/roadside-probes.js';

function roadside(shared) {
  const sampler = { value: shared ?? null },
    mix = { value: new THREE.Vector4() };
  let x = Infinity,
    z = Infinity,
    disposed = false;
  const ready = shared ? Promise.resolve() : new THREE.TextureLoader()
    .loadAsync(new URL('./roadside-reflections.webp', import.meta.url).href)
    .then((texture) => {
      if (disposed) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      sampler.value = texture;
    });
  // A route can be driven in either direction. Project onto the adjoining
  // probe stations in world coordinates so reversing never flips reflections.
  function update(position) {
    if ((position.x - x) ** 2 + (position.z - z) ** 2 < 2.25) return;
    x = position.x;
    z = position.z;
    sampleRoadside(x, z, mix.value);
  }
  return {
    sampler,
    mix,
    ready,
    update,
    dispose() {
      disposed = true;
      if (!shared) sampler.value?.dispose();
    },
  };
}

// Crumples each end and side of the car by how hard it has been hit. The glass,
// lamps and trim follow the panels, because all of them read the same function.
const dentedBody = `
uniform vec4 uDents;
vec3 dentedBy(vec3 p) {
  float fold = 0.5 + 0.5 * sin(p.x * 8.7 + sin(p.z * 9.9) * 1.4) * sin(p.y * 11.9 + p.x * 3.7);
  float front = (1.0 - smoothstep(-1.95, -0.95, p.z)) * uDents.x, rear = smoothstep(0.95, 1.95, p.z) * uDents.y;
  float flank = smoothstep(0.62, 0.86, abs(p.x)) * (1.0 - smoothstep(0.75, 1.0, p.y)) * (p.x < 0.0 ? uDents.z : uDents.w)
    * (0.5 + 0.5 * sin(p.z * 3.1 + 0.8));
  return vec3(-sign(p.x) * flank * (0.02 + 0.09 * fold), (front - 0.5 * rear) * 0.045 * (fold - 0.35),
    front * (0.05 + 0.15 * fold) - rear * (0.04 + 0.17 * fold));
}
vec3 dentedNormal(vec3 p, vec3 n) {
  if (dot(uDents, uDents) == 0.0) return n;
  vec3 d = dentedBy(p);
  const float e = 0.02;
  return normalize(n - vec3(dot(dentedBy(p + vec3(e, 0.0, 0.0)) - d, n), dot(dentedBy(p + vec3(0.0, e, 0.0)) - d, n),
    dot(dentedBy(p + vec3(0.0, 0.0, e)) - d, n)) / e);
}`;

export function carFinishes(car, atlas, studioMap, stageReflections) {
  const probes = studioMap ? null : roadside(stageReflections);
  const dirt = { value: 0 };
  const dents = { value: new THREE.Vector4() };
  const skylight = { value: new THREE.Vector2(1, 1) };
  const base = { vertexColors: true, envMap: studioMap };
  const standard = (options) => new THREE.MeshStandardMaterial({ ...base, ...options });
  const physical = (options) => new THREE.MeshPhysicalMaterial({ ...base, ...options });
  const coat = {
    metalness: car.id === 'subaru' ? 0.42 : 0.045,
    roughness: car.id === 'subaru' ? 0.30 : 0.38,
    ior: 1.48,
    clearcoat: 0.96,
    clearcoatRoughness: 0.105,
  };
  const materials = {
    paint: physical(coat),
    flank: physical({ ...coat, map: atlas }),
    trim: standard({ metalness: 0.015, roughness: 0.77 }),
    rubber: standard({ metalness: 0, roughness: 0.84 }),
    metal: standard({ metalness: 0.83, roughness: 0.32 }),
    rotor: standard({ metalness: 0.72, roughness: 0.42, emissive: 0xff3b08, emissiveIntensity: 0 }),
    lens: physical({ metalness: 0.12, roughness: 0.15, ior: 1.53, clearcoat: 0.57, clearcoatRoughness: 0.1 }),
    optic: physical({
      map: atlas,
      metalness: 0.26,
      roughness: 0.27,
      ior: 1.52,
      clearcoat: 0.88,
      clearcoatRoughness: 0.095,
    }),
    headlamp: physical({
      map: atlas,
      metalness: 0.26,
      roughness: 0.22,
      ior: 1.52,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      emissive: 0xffe7b8,
      emissiveMap: atlas,
      emissiveIntensity: 2.4,
    }),
    glass: physical({
      metalness: 0,
      roughness: 0.06,
      ior: 1.52,
      transparent: true,
      depthWrite: false,
      opacity: 1,
    }),
    decal: standard({ metalness: 0.035, roughness: 0.4, map: atlas, alphaTest: 0.2 }),
    brake: physical({
      map: atlas,
      metalness: 0.13,
      roughness: 0.24,
      clearcoat: 0.75,
      clearcoatRoughness: 0.1,
      emissive: 0xff2b12,
      emissiveMap: atlas,
      emissiveIntensity: 0.14,
    }),
    reverse: physical({
      map: atlas,
      metalness: 0.13,
      roughness: 0.24,
      clearcoat: 0.75,
      clearcoatRoughness: 0.1,
      emissive: 0xf7f5e8,
      emissiveMap: atlas,
      emissiveIntensity: 0,
    }),
  };
  const dirtKinds = new Set(['paint', 'flank', 'trim', 'rubber', 'glass']);
  for (const [kind, mat] of Object.entries(materials)) {
    mat.name = 'Rally ' + kind;
    const reflective = probes && !['trim', 'rubber', 'rotor'].includes(kind);
    const hasDirt = dirtKinds.has(kind);
    mat.onBeforeCompile = (shader) => {
      if (hasDirt) shader.uniforms.carDirt = dirt;
      shader.uniforms.uDents = dents;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec2 surfaceFinish; varying vec2 vSurfaceFinish; varying vec3 vBodyPos;' + dentedBody,
        )
        .replace(
          '#include <beginnormal_vertex>',
          '#include <beginnormal_vertex>\nobjectNormal = dentedNormal(position, objectNormal);',
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvSurfaceFinish=surfaceFinish; vBodyPos=position; transformed+=dentedBy(position);',
        );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vSurfaceFinish; varying vec3 vBodyPos;' +
          (hasDirt ? '\nuniform float carDirt;' : '') +
          (probes ? '\n#define STAGE_CAR\nuniform vec4 roadsideBlend; uniform vec2 carSky;' : ''),
      );
      if (probes) {
        shader.uniforms.roadsideBlend = probes.mix;
        shader.uniforms.carSky = skylight;
      }
      if (reflective) {
        shader.uniforms.roadsideAtlas = probes.sampler;
        shader.uniforms.uAir = weather.air;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <envmap_physical_pars_fragment>',
          roadsideEnvironment('roadsideBlend.xyz'),
        );
      }
      if (hasDirt) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float _grime = 0.0;
          if (carDirt > 0.005) {
            float _dn = sin(vBodyPos.x * 13.7 + vBodyPos.z * 9.3) * cos(vBodyPos.y * 17.1 - vBodyPos.x * 8.4);
            float _fs = sin(vBodyPos.x * 43.0 + vBodyPos.y * 37.0) * cos(vBodyPos.z * 41.0);
            float _low = 1.0 - smoothstep(0.16, 0.76, vBodyPos.y);
            float _rear = smoothstep(-0.15, 1.85, vBodyPos.z) * (1.0 - smoothstep(0.32, 1.08, vBodyPos.y));
            float _wheel = exp(-pow((abs(vBodyPos.z) - 1.25) * 1.4, 2.0)) * (1.0 - smoothstep(0.2, 0.65, vBodyPos.y));
            float _splat = clamp((_low * 0.85 + _rear * 0.72 + _wheel * 0.65) * (0.68 + 0.32 * _dn + 0.18 * _fs), 0.0, 1.0);
            _grime = smoothstep(0.12, 0.88, carDirt * (0.45 + 0.95 * _splat));
            ${
              kind === 'glass'
                ? 'float _wiper = smoothstep(0.42, 0.82, abs(vBodyPos.x)) + smoothstep(-0.25, 0.85, vBodyPos.z); _grime *= 0.36 * clamp(_wiper, 0.0, 1.0);'
                : 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.28, 0.24, 0.17), _grime * 0.78);'
            }
          }`,
        );
      }
      if (kind === 'rotor') {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float _rr = length(vBodyPos.yz);
          float _ring = smoothstep(0.082, 0.118, _rr) * (1.0 - 0.28 * smoothstep(0.152, 0.170, _rr));
          float _emMag = length(totalEmissiveRadiance);
          vec3 _thermal = mix(vec3(1.0, 0.18, 0.03), vec3(1.45, 0.85, 0.30), clamp(_emMag * 0.48 - 0.30, 0.0, 1.0));
          totalEmissiveRadiance = _thermal * (_emMag * 0.92) * _ring;`,
        );
      }
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= pow(max(0.001, vSurfaceFinish.x), 1.15);
        reflectedLight.indirectSpecular *= mix(.38,1.,vSurfaceFinish.x);
        #ifdef STAGE_CAR
          // Keep the windows, paint and cockpit in the same patch of shade.
          // The probe atlas supplies the surroundings, the local horizon
          // controls how much of the bright sky reaches this body panel.
          reflectedLight.indirectDiffuse *= mix(vec3(.69,.78,.9),vec3(1.24,1.2,1.18),carSky.x);
          reflectedLight.indirectSpecular *= mix(.86,1.38,carSky.x);
        #endif`,
      );
      if (kind === 'rubber' || kind === 'paint' || kind === 'flank' || kind === 'trim') {
        const isMetallic = car.id === 'subaru';
        const change =
          kind === 'rubber'
            ? 'roughnessFactor=mix(.90,.59,vSurfaceFinish.y); roughnessFactor=mix(roughnessFactor,.95,_grime*.85);'
            : kind === 'trim'
              ? 'roughnessFactor=mix(roughnessFactor,.94,_grime*.8);'
              : `float _flk = fract(sin(dot(floor(vBodyPos * 420.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
              float _flkBoost = smoothstep(0.58, 0.99, _flk) * (1.0 - _grime);
              roughnessFactor = clamp(roughnessFactor + .115 * vSurfaceFinish.y - _flkBoost * ${isMetallic ? '0.095' : '0.032'}, 0.09, 0.95);
              roughnessFactor = mix(roughnessFactor, .94, _grime * .85);`;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n' + change,
        );
        if (kind === 'paint' || kind === 'flank')
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_physical_fragment>',
            `#include <lights_physical_fragment>
            float _nvCoat = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
            float _rimCoat = pow(1.0 - _nvCoat, 3.0);
            material.clearcoatRoughness = mix(max(0.04, material.clearcoatRoughness + .078 * vSurfaceFinish.y - ${isMetallic ? '0.018' : '0.006'} * (1.0 - _nvCoat)), .65, _grime);
            material.clearcoat = clamp(material.clearcoat * (1. - .20 * vSurfaceFinish.y) + _rimCoat * ${isMetallic ? '0.08' : '0.05'}, 0.0, 1.0) * (1. - .82 * _grime);`,
          );
      }
      if (kind === 'glass')
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        float angle=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        float fresnel=.043+.957*pow(1.-angle,5.);
        float absorption=1.-exp(-.125/max(.22,angle));
        diffuseColor.a=clamp(fresnel+(1.-fresnel)*absorption+_grime*.65,0.,1.);
        vec3 reflected=reflectedLight.directSpecular+reflectedLight.indirectSpecular;
        vec3 tint=(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)*absorption*.26;
        vec3 dustTint=(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)*vec3(.28,.24,.17)*_grime*.75;
        outgoingLight=(mix(reflected+tint,dustTint,_grime))/max(.04,diffuseColor.a);
        #include <opaque_fragment>`,
        );
    };
    mat.customProgramCacheKey = () => 'rally-surface-' + kind + (probes ? '-stage' : '-studio');
  }
  return { materials, probes, dirt, dents, skylight };
}
