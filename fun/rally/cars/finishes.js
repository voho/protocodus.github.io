// The atlas stores surrounding opaque surfaces under uniform diffuse light.
// Its transparent directions use the current scene environment and exposure.
import * as THREE from 'three';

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
export function carFinishes(car, atlas, studioMap, stageReflections) {
  const probes = studioMap ? null : roadside(stageReflections);
  const base = { vertexColors: true, envMap: studioMap };
  const standard = (options) => new THREE.MeshStandardMaterial({ ...base, ...options });
  const physical = (options) => new THREE.MeshPhysicalMaterial({ ...base, ...options });
  const coat = {
    metalness: car.id === 'subaru' ? 0.42 : 0.045,
    roughness: car.id === 'subaru' ? 0.32 : 0.4,
    ior: 1.48,
    clearcoat: 0.95,
    clearcoatRoughness: 0.125,
  };
  const materials = {
    paint: physical(coat),
    flank: physical({ ...coat, map: atlas }),
    trim: standard({ metalness: 0.015, roughness: 0.77 }),
    rubber: standard({ metalness: 0, roughness: 0.84 }),
    metal: standard({ metalness: 0.83, roughness: 0.32 }),
    lens: physical({ metalness: 0.12, roughness: 0.15, ior: 1.53, clearcoat: 0.57, clearcoatRoughness: 0.1 }),
    optic: physical({
      map: atlas,
      metalness: 0.26,
      roughness: 0.27,
      ior: 1.52,
      clearcoat: 0.88,
      clearcoatRoughness: 0.095,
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
      emissiveIntensity: 0.11,
    }),
  };
  for (const [kind, mat] of Object.entries(materials)) {
    mat.name = 'Rally ' + kind;
    const reflective = probes && !['trim', 'rubber'].includes(kind);
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec2 surfaceFinish; varying vec2 vSurfaceFinish;',
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurfaceFinish=surfaceFinish;');
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vSurfaceFinish;' + (probes ? '\nuniform vec4 roadsideBlend;' : ''),
      );
      if (probes) shader.uniforms.roadsideBlend = probes.mix;
      if (reflective) {
        shader.uniforms.roadsideAtlas = probes.sampler;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <envmap_physical_pars_fragment>', roadsideEnvironment('roadsideBlend.xyz'),
        );
      }
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vSurfaceFinish.x ${probes ? '* mix(.47,1.,roadsideBlend.w)' : ''};
        reflectedLight.indirectSpecular *= mix(.38,1.,vSurfaceFinish.x);`,
      );
      if (kind === 'rubber' || kind === 'paint' || kind === 'flank') {
        const change =
          kind === 'rubber'
            ? 'roughnessFactor=mix(.90,.59,vSurfaceFinish.y);'
            : 'roughnessFactor+=.115*vSurfaceFinish.y;';
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n' + change,
        );
        if (kind !== 'rubber')
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_physical_fragment>',
            '#include <lights_physical_fragment>\nmaterial.clearcoatRoughness+=.078*vSurfaceFinish.y; material.clearcoat*=1.-.20*vSurfaceFinish.y;',
          );
      }
      if (kind === 'glass')
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        float angle=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        float fresnel=.043+.957*pow(1.-angle,5.);
        float absorption=1.-exp(-.125/max(.22,angle));
        diffuseColor.a=fresnel+(1.-fresnel)*absorption;
        vec3 reflected=reflectedLight.directSpecular+reflectedLight.indirectSpecular;
        vec3 tint=(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)*absorption*.26;
        outgoingLight=(reflected+tint)/max(.04,diffuseColor.a);
        #include <opaque_fragment>`,
        );
    };
    mat.customProgramCacheKey = () => 'rally-surface-' + kind + (probes ? '-stage' : '-studio');
  }
  return { materials, probes };
}
