// Thin foliage scatters some incident light through the leaf and around its
// edges. Three has already attenuated directLight.color by the shadow map at
// this point, so transmission also disappears when a trunk blocks the sun.
export function thinLeafLighting(shader, transmission, thickness = '1.', orientationSpread = 0) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <lights_lambert_pars_fragment>',
    `#include <lights_lambert_pars_fragment>
    #undef RE_Direct
    void directLeafLight(const in IncidentLight key, const in vec3 point, const in vec3 N,
                         const in vec3 eyeDir, const in vec3 coat, const in LambertMaterial surface,
                         inout ReflectedLight total) {
      float incidence = dot(N, key.direction);
      float forwardScatter = max(0., dot(eyeDir,-key.direction));
      float rimSSS = pow(forwardScatter, 3.0) * 0.55;
      forwardScatter *= forwardScatter;
      float thin = ${transmission.toFixed(3)} * (${thickness});
      float transmitted = thin * (max(-incidence,0.)*(.56+.44*forwardScatter) +
                                   .18*(1.-abs(incidence)));
      vec3 diffuseSSS = vec3(.94,1.08,.68) * transmitted;
      vec3 rimGlow = vec3(1.06,1.02,.70) * (thin * rimSSS * (.45 + .55 * max(-incidence, .2)));
      vec3 illumination = vec3(max(incidence,0.)) + diffuseSSS + rimGlow;
      // One texel of a distant crown represents many differently tilted leaves.
      illumination = mix(illumination,vec3(.33,.35,.30),${orientationSpread.toFixed(3)});
      // A broad waxy reflection breaks up sun-facing leaves without bright
      // pinpricks on the fine alpha masks. Twigs keep their diffuse response.
      vec3 halfVector = normalize(key.direction + eyeDir + vec3(.00001));
      float wax = pow(max(dot(N,halfVector),0.),18.) * max(incidence,0.) * thin * .026;
      total.directDiffuse += key.color * (BRDF_Lambert(surface.diffuseColor)*illumination + vec3(wax));
    }
    #define RE_Direct directLeafLight`,
  );
}

// Leaves right in front of the camera dissolve, and so do those between it and
// the car, which drives in the middle of the picture about 6 m ahead.
export function partLeaves(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <alphatest_fragment>',
    `#include <alphatest_fragment>
    float clearing = mix(7., 3.5, smoothstep(.15, .5, length(vViewPosition.xy) / vViewPosition.z));
    if (fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))) >= smoothstep(clearing * .6, clearing, length(vViewPosition))) discard;`,
  );
}
