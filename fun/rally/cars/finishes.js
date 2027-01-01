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
// Sheet metal gives way in flat facets with a sharp crease between them, and
// further on the corner that took the blow.
vec3 dentedBy(vec3 p) {
  float fold = .5 * abs(sin(p.x * 4.1 + p.y * 2.6 + p.z * .9 + .5)) + .3 * abs(sin(p.x * 2.3 - p.y * 6.7 + p.z * 3.4 + 1.9)) + .2 * abs(sin(p.x * 9.1 + p.y * 7.3 - p.z * 8.2));
  float corner = 0.72 + 0.28 * sin(p.x * 1.9 + 0.7);
  float front = (1.0 - smoothstep(-1.95, -1.05, p.z)) * uDents.x * corner, rear = smoothstep(1.05, 1.95, p.z) * uDents.y * (1.44 - corner);
  float flank = smoothstep(0.62, 0.86, abs(p.x)) * (1.0 - smoothstep(0.75, 1.0, p.y)) * (p.x < 0.0 ? uDents.z : uDents.w)
    * (0.5 + 0.5 * sin(p.z * 3.1 + 0.8));
  return vec3(-sign(p.x) * flank * (0.015 + 0.08 * fold), (front - 0.6 * rear) * 0.05 * (fold - 0.55),
    front * (0.06 + 0.15 * fold) - rear * (0.05 + 0.15 * fold));
}
vec3 dentedNormal(vec3 p, vec3 n) {
  if (dot(uDents, uDents) == 0.0) return n;
  vec3 d = dentedBy(p);
  const float e = 0.02;
  return normalize(n - vec3(dot(dentedBy(p + vec3(e, 0.0, 0.0)) - d, n), dot(dentedBy(p + vec3(0.0, e, 0.0)) - d, n),
    dot(dentedBy(p + vec3(0.0, 0.0, e)) - d, n)) / e);
}`;

// The nap of the dashboard and the wheel, and the quilted cotton of the overalls:
// height in metres at a place in the car.
const fabrics = {
  flock: 'return .0011 * grimeNoise(p * 620.) + .0012 * grimeNoise(p * 170.);',
  suede: 'return .0010 * grimeNoise(p * 480.) + .0016 * grimeNoise(p * 95.);',
  cloth: `vec2 q = vec2(p.x + p.y * .6 + p.z * .5, p.z * .8 - p.y * .8 - p.x * .3) * 62.;
    vec2 seam = abs(fract(q) - .5);
    return .0016 * smoothstep(0., .22, .5 - max(seam.x, seam.y)) + .0034 * grimeNoise(p * 62.) + .0010 * grimeNoise(p * 330.);`,
};

const grimeNoise = `
float grimeHash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float grimeNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(grimeHash(i), grimeHash(i + vec3(1., 0., 0.)), f.x), mix(grimeHash(i + vec3(0., 1., 0.)), grimeHash(i + vec3(1., 1., 0.)), f.x), f.y),
    mix(mix(grimeHash(i + vec3(0., 0., 1.)), grimeHash(i + vec3(1., 0., 1.)), f.x), mix(grimeHash(i + vec3(0., 1., 1.)), grimeHash(i + 1.), f.x), f.y), f.z);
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
    // No paint reflects more than about four fifths of the light.
    color: 0xe4e4e4,
    metalness: car.id === 'subaru' ? 0.42 : 0.045,
    roughness: car.id === 'subaru' ? 0.30 : 0.38,
    ior: 1.48,
    clearcoat: 0.96,
    clearcoatRoughness: 0.105,
  };
  // Strips and stickers lie so close to the panels that they need a hand up.
  const raised = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
  const materials = {
    paint: physical(coat),
    flank: physical({ ...coat, map: atlas }),
    trim: standard({ metalness: 0.015, roughness: 0.77 }),
    mirror: standard({ metalness: 1, roughness: 0.03 }),
    // Only the driver's place, seen from up close, has these.
    flock: standard({ metalness: 0, roughness: 0.97 }),
    suede: standard({ metalness: 0, roughness: 0.93 }),
    cloth: standard({ metalness: 0, roughness: 0.9 }),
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
    headlamp: standard({ metalness: 0.83, roughness: 0.32, emissive: 0xffe7b8, emissiveIntensity: 0 }),
    glass: physical({
      metalness: 0,
      roughness: 0.06,
      ior: 1.52,
      transparent: true,
      depthWrite: false,
      opacity: 1,
    }),
    gap: standard({ metalness: 0, roughness: 1, ...raised }),
    decal: standard({ metalness: 0.035, roughness: 0.4, map: atlas, transparent: true, depthWrite: false, ...raised }),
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
    const reflective = probes && !['trim', 'rubber', 'rotor', 'flock', 'suede', 'cloth', 'mirror'].includes(kind);
    const hasDirt = dirtKinds.has(kind);
    mat.onBeforeCompile = (shader) => {
      if (hasDirt) {
        shader.uniforms.carDirt = dirt;
        shader.uniforms.carSnow = weather.snow;
      }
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
          (hasDirt ? '\nuniform float carDirt, carSnow;' + grimeNoise : '') +
          (fabrics[kind] ? grimeNoise + `\nfloat fabric(vec3 p) { ${fabrics[kind]} }` : '') +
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
        // After the car's own colour, which would otherwise tint the dust.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float _grime = 0.0;
          if (carDirt > 0.005) {
            // Dust settles on what faces up, and spray sticks behind the wheels.
            float _cloud = grimeNoise(vBodyPos * 3.1) * .55 + grimeNoise(vBodyPos * 9.7) * .3 + grimeNoise(vBodyPos * 41.) * .15;
            float _low = 1.0 - smoothstep(0.12, 0.85, vBodyPos.y + (_cloud - .5) * .4);
            float _rear = smoothstep(1.3, 1.85, vBodyPos.z) * (1.0 - smoothstep(0.4, 1.25, vBodyPos.y));
            float _behind = min(abs(vBodyPos.z + 0.72), abs(vBodyPos.z - 1.72));
            float _wheel = exp(-_behind * _behind * 9.) * (1.0 - smoothstep(0.25, 0.8, vBodyPos.y));
            float _speck = smoothstep(.62, .78, grimeNoise(vBodyPos * 95.)) * (_wheel + _rear);
            float _splat = clamp((_low * 0.8 + _rear * 0.75 + _wheel * 0.7) * (.35 + 1.3 * _cloud) + _speck * .5, 0.0, 1.0);
            _grime = smoothstep(0.1, 0.95, carDirt * (0.3 + 1.15 * _splat));
            // Falling snow settles on the roof, the bonnet and the boot lid.
            vec3 _face = normalize(cross(dFdx(vBodyPos), dFdy(vBodyPos)));
            _grime = max(_grime, carSnow * smoothstep(.8, .97, abs(_face.y)) * step(.45, vBodyPos.y) * smoothstep(.25, .75, carDirt * (.6 + 1.2 * _cloud)));
            ${
              kind === 'glass'
                ? 'float _wiper = smoothstep(0.42, 0.82, abs(vBodyPos.x)) + smoothstep(-0.25, 0.85, vBodyPos.z); _grime *= 0.36 * clamp(_wiper, 0.0, 1.0);'
                : // On a snowy road it is slush that packs behind the wheels.
                  `diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.27, 0.225, 0.165), vec3(0.74, 0.78, 0.83), carSnow), _grime * ${kind === 'rubber' ? 0.5 : 0.8});`
            }
          }`,
        );
      }
      if (fabrics[kind]) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            float at = fabric(vBodyPos);
            const vec2 e = vec2(.0009, 0.);
            vec3 slope = (vec3(fabric(vBodyPos + e.xyy), fabric(vBodyPos + e.yxy), fabric(vBodyPos + e.yyx)) - at) / e.x;
            // Into view space along the derivatives of the place in the car.
            vec3 along = dFdx(vBodyPos), down = dFdy(vBodyPos), sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
            vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
            float area = dot(sx, r1);
            normal = normalize(abs(area) * normal - .55 * sign(area) * (dot(slope, along) * r1 + dot(slope, down) * r2));
          }`,
        );
      }
      if (kind === 'headlamp') {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vAhead;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvAhead = (modelViewMatrix * vec4(0., 0., -1., 0.)).xyz;');
        // Seen from the side a lit lamp is far dimmer than from within its beam.
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vAhead;')
          .replace('#include <emissivemap_fragment>', `
            vec3 seen = normalize(vViewPosition);
            totalEmissiveRadiance *= (.25 + 1.75 * pow(max(0., dot(seen, normalize(vAhead))), 5.)) * (.5 + .5 * abs(dot(normal, seen)));`);
      }
      if (kind === 'mirror' && probes) {
        shader.uniforms.mirrorSnow = weather.snow;
        shader.uniforms.mirrorHaze = weather.haze;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vPane; varying vec3 vAt, vAstern;')
          .replace('#include <project_vertex>', `#include <project_vertex>
            vPane = uv * 2. - 1.;
            vAt = (modelMatrix * vec4(transformed, 1.)).xyz;
            vAstern = (modelMatrix * vec4(0., 0., 1., 0.)).xyz;`);
        // The road behind, drawn from nothing but the place on the glass: too
        // small to be worth a second look at the scene. The vertices carry the
        // colour of the car, whose own flank shows along the inner edge.
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vPane; varying vec3 vAt, vAstern;\nuniform float mirrorSnow; uniform vec4 mirrorHaze;' + grimeNoise)
          .replace('#include <opaque_fragment>', `{
            vec3 astern = normalize(vAstern), abeam = normalize(cross(vec3(0., 1., 0.), astern));
            float wing = smoothstep(.5, .6, abs(vBodyPos.x)) * sign(vBodyPos.x);
            vec3 back = normalize(astern + abeam * (vPane.x * .3 + wing * .12) + vec3(0., vPane.y * .16 - .03, 0.));
            vec3 day = (irradiance + iblIrradiance) * RECIPROCAL_PI * (1. + 1.5 * carSky.y);
            float far = 1.1 / max(-back.y, .004), across = vBodyPos.x + dot(back, abeam) * far;
            vec2 ground = (vAt + back * far).xz;
            float grain = grimeNoise(vec3(ground * 1.6, 0.)) * .6 + grimeNoise(vec3(ground * .35, 3.)) * .4;
            vec3 land = mix(vec3(.28, .25, .2), vec3(.075, .09, .03), smoothstep(2.4, 3.4, abs(across) + grain)) * (.6 + .8 * grain);
            // Snow lies on the road and the fields behind as it does ahead.
            land = mix(land, vec3(.5, .54, .6) * (.8 + .3 * grain), mirrorSnow);
            float course = atan(back.x, back.z), crowns = grimeNoise(vec3(course * 9., vAt.xz * .02)) * .5 + grimeNoise(vec3(course * 31., vAt.xz * .05)) * .3 + grimeNoise(vec3(course * 97., vAt.xz * .1)) * .2;
            // Open over the road, wooded to both sides.
            float skyline = .01 + (.03 + .13 * smoothstep(.03, .3, abs(dot(back, abeam)))) * crowns;
            vec3 scene = mix(vec3(.045, .058, .026) * (.6 + .8 * crowns), land, smoothstep(.0, -.02, back.y)) * day;
            scene = mix(scene, getIBLRadiance(-back, back, .2) * .8, smoothstep(skyline - .006, skyline + .006, back.y));
            // The land behind fades into the same haze as the land ahead.
            vec3 level = normalize(vec3(back.x, .03, back.z));
            float veil = min(mirrorHaze.z, 1. - exp(-min(far, 400.) * (mirrorHaze.x + .5 * mirrorHaze.y)));
            scene = mix(scene, getIBLRadiance(-level, level, .6) * .8, veil * (1. - smoothstep(skyline - .006, skyline + .03, back.y)));
            scene = mix(scene, vColor.rgb * day * .55, smoothstep(.72, .74, -vPane.x * wing + .1 * vPane.y));
            outgoingLight = scene * .85;
          }
          #include <opaque_fragment>`);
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
        // Both faces of a pane reflect, and the tinted glass between them absorbs.
        float fresnel=.08+.92*pow(1.-angle,5.);
        float absorption=1.-exp(-.36/max(.22,angle));
        diffuseColor.a=clamp(fresnel+(1.-fresnel)*absorption+_grime*.65,0.,1.);
        vec3 reflected=reflectedLight.directSpecular+reflectedLight.indirectSpecular*mix(1.9,1.,pow(1.-angle,3.));
        vec3 tint=(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)*absorption*.1;
        vec3 dustTint=(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)*vec3(.28,.24,.17)*_grime*.75;
        outgoingLight=(mix(reflected+tint,dustTint,_grime))/max(.04,diffuseColor.a);
        #include <opaque_fragment>`,
        );
    };
    mat.customProgramCacheKey = () => 'rally-surface-' + kind + (probes ? '-stage' : '-studio');
  }
  return { materials, probes, dirt, dents, skylight };
}
