import { ditherPhase } from '../daylight.js';
import { trunkSeed } from './trees.js';

// Cards and saplings without a branch transition need the same stable
// colour choice as the trees with a full mesh.
export function leafSeed(shader, evergreen) {
  const varying = 'varying float vLeafSeed;';
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + varying)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vLeafSeed = ${evergreen} ? -1. : ${trunkSeed('(modelMatrix*instanceMatrix)[3].xz')};`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + varying);
}

// Thin foliage scatters some incident light through the leaf and around its
// edges. Three has already attenuated directLight.color by the shadow map at
// this point, so transmission also disappears when a trunk blocks the sun.
export function thinLeafLighting(shader, transmission, thickness = '1.', orientationSpread = 0, treeSeed = null) {
  // All levels of a deciduous tree use the same seed at the trunk. A
  // negative seed marks an evergreen. The green mask leaves bark alone.
  if (treeSeed === null) {
    shader.fragmentShader = '#define STAGE_COVER\n' + shader.fragmentShader;
  } else {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_lambert_fragment>', `
      if (uAutumn > 0.) {
        float seed = ${treeSeed};
        if (seed >= 0.) {
          vec3 leaf = diffuseColor.rgb;
          float green = smoothstep(.91, 1.15, leaf.g / max(.001, leaf.r));
          // Lighter sprays on the outside catch the light in gold while
          // the shaded layers of a late crown deepen towards copper.
          float value = dot(leaf, vec3(.24, .69, .07));
          float tips = smoothstep(.022, .135, value);
          float late = smoothstep(.39, 1.07, seed + uAutumn - .80 - .34*tips);
          vec3 pigment = mix(vec3(2.55, 1.49, .24), vec3(1.83, .56, .13), late);
          float amount = uAutumn * green * (.19 + .83*smoothstep(.03, .48, seed) + .13*tips);
          diffuseColor.rgb = mix(leaf, value * pigment, min(1., amount));
        }
      }
      #include <lights_lambert_fragment>`);
  }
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

// The near and far forms of a tree test opposite sides of this threshold.
export const plantNoise = 'fract(fadePhase + 52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.00583715, .06711056))))';

// Dissolve individual crowns and rows before whole batches are culled.
// Do this only in the colour pass. A planted row retains its full height
// throughout the fade, so it never looks as if it is sinking into the soil.
export function fadePlants(shader, ctx, range) {
  shader.uniforms.plantRange = ctx.plantRange;
  shader.uniforms.fadePhase = ditherPhase;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform vec4 plantRange; varying float plantFade;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 plantRoot = (modelMatrix * instanceMatrix)[3].xz;
      plantFade = smoothstep(.72, 1., length(plantRoot - cameraPosition.xz) / (${range}));`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float fadePhase; varying float plantFade;')
    .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
      if (plantFade > ${plantNoise}) discard;`);
}

// Which pixels a leaf covers. One that is thinner than a pixel covers a part of
// it: while frames are averaged, each frame keeps or drops the pixel by chance in
// that proportion, and the outline of a distant tree stays as fine as its needles.
// Leaves right in front of the camera dissolve, and so do those between it and
// the car, which drives in the middle of the picture about 6 m ahead.
export function cutLeaves(shader, {
  footprint = 'fwidth(vMapUv * vec2(textureSize(map, 0)))',
  phase = 'dot(vMapUv, vec2(37., 91.))',
} = {}) {
  shader.uniforms.leafPhase = ditherPhase;
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float leafPhase;').replace(
    '#include <alphatest_fragment>',
    `if (leafPhase >= 0.) {
      vec2 texels = ${footprint};
      // Mip filtering mixes transparent sky into the ends of small
      // branches. Ease the threshold as the footprint grows.
      float footprint = max(.001, max(texels.x, texels.y));
      float cutoff = .4 - .072 * smoothstep(2., 9., footprint);
      float edge = (diffuseColor.a - cutoff) * max(1.8, 1.5 / footprint) + .5;
      // The place on the leaf sets each layer of a crown apart, or they would
      // all open at the same pixels and let the sky through.
      if (edge <= fract(leafPhase + ${phase} + 52.9829189 * fract(dot(gl_FragCoord.yx, vec2(.06711056, .00583715))))) discard;
      diffuseColor.a = 1.;
    } else {
      #include <alphatest_fragment>
    }
    float clearing = mix(7., 3.5, smoothstep(.15, .5, length(vViewPosition.xy) / vViewPosition.z));
    if (fract(leafPhase + 52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= smoothstep(clearing * .6, clearing, length(vViewPosition))) discard;`,
  );
}
