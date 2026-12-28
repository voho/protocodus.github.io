import { hillside, headland } from '../geology/variation.js';
import { terraces } from './terraces.js';

// The survey photograph has 12 m to a pixel. Closer hills need the texture of
// real slopes: tufts and scrub, gullies that run downhill, rock where it is
// steep, and in the mountains the snow that lies above `snowline`.
export function addFarDetail(material, { texture, route }) {
  const maps = { farField: { value: texture('geology/terrain-variation') }, farRock: { value: texture('rock_face') } };
  const snowline = route.land.snowline?.toFixed(1);
  const step = route.land.terraces;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, maps);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFar;\nvarying vec3 vFarFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFar = position;\nvFarFace = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D farField, farRock;\nvarying vec3 vFar;\nvarying vec3 vFarFace;' + hillside + (route.land.ocean ? headland : '') + (step ? terraces(step) : ''))
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 face = normalize(vFarFace);
        diffuseColor.rgb=hillsideTint(farField,vFar,diffuseColor.rgb,textureLod(map,vMapUv,2.1).rgb);
        vec3 even = textureLod(farField, vec2(.5), 12.).rgb;
        vec3 broad = texture2D(farField, vFar.xz / 173.).rgb - even;
        vec2 scrub = mat2(.43, -.90, .90, .43) * vFar.zx / 31. + broad.br * .14;
        vec3 tufts = texture2D(farField, scrub + .37).rgb - even;
        float steep = 1. - face.y;
        // Project two vertical washes, then blend on aspect. Rotating the
        // kilometres-long position by each local normal used to bunch the
        // grain into fine streaks whenever a slope changed direction.
        vec2 banks = vFar.xz / 184. + broad.xy * .083;
        float level = vFar.y / 618. + broad.b * .048;
        vec2 channels = vec2(texture2D(farField, vec2(banks.y, level)).g,
                             texture2D(farField, vec2(banks.x + .37, level)).g) - even.g;
        vec3 weights = face * face;
        float gully = dot(weights.xz, channels) / (.018 + weights.x + weights.z);
        float grey = 1. - smoothstep(.06, .26, (max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) - diffuseColor.b) / max(diffuseColor.g, .02));
        float rocky = smoothstep(.2, .34, steep + grey * .16 + broad.g * .5 + gully * .35);
        weights *= weights;
        weights /= weights.x + weights.y + weights.z;
        vec3 rockUv = vFar / 47. + broad.brg * .19 + tufts.gbr * .041;
        vec3 stone = texture2D(farRock, rockUv.zy).rgb * weights.x + texture2D(farRock, rockUv.xz).rgb * weights.y + texture2D(farRock, rockUv.xy).rgb * weights.z;
        stone *= .55 + .45 * texture2D(farRock, (vFar.xy + vFar.zz) / 163.).g / textureLod(farRock, vec2(.5), 12.).g;
        diffuseColor.rgb *= max(vec3(.25), 1. + .72 * broad.g + .76 * tufts.g * (1. - .6 * rocky) + 1.6 * gully * smoothstep(.04, .2, steep));
        float shade = dot(diffuseColor.rgb, vec3(.33));
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(shade) * vec3(1.03, 1., .96), .6) * stone / textureLod(farRock, vec2(.5), 12.).rgb, rocky * .85);
        ${route.land.ocean ? 'diffuseColor.rgb = seaCliff(farField, farRock, vFar, steep, diffuseColor.rgb);' : ''}
        ${snowline ? `// Late snow lingers in the gullies and on north-facing slopes.
        vec3 fields = texture2D(farField, vFar.xz / 910. + .21).rgb - even;
        float cold = vFar.y + 1260. * fields.g + 350. * broad.r + 690. * gully + 90. * tufts.g - 58. * face.z;
        float lies = smoothstep(${snowline}, ${snowline} + 160., cold) * (1. - smoothstep(.34, .52, steep));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .89, .93), lies);` : ''}
        ${step ? 'diffuseColor.rgb = terraced(diffuseColor.rgb, vFar, smoothstep(.074, .2, max(diffuseColor.r, diffuseColor.g)) * (1. - smoothstep(.12, .22, steep)), 1., farField);' : ''}`);
  };
}
