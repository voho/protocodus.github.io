import { roadsideEnvironment } from '../roadside-probes.js';
import { weather } from '../daylight.js';

// The four interiors were lit and rendered from their centres in Blender.
// Intersect the sightline with the room walls first, then sample the panorama
// along that hit point. Curtains hang on a separate plane behind the sash.
export function cottageGlazing(material, reflections) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.roadsideAtlas = { value: reflections };
    shader.uniforms.uAir = weather.air;
    shader.uniforms.uWindows = weather.windows;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPaneEye, vPaneProbe; attribute vec3 paneProbe;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 eye = cameraPosition - (modelMatrix * vec4(position, 1.)).xyz;
        vec3 front = normalize(mat3(modelMatrix) * normal);
        vPaneProbe = paneProbe;
        vPaneEye = vec3(dot(eye, cross(vec3(0., 1., 0.), front)), eye.y, dot(eye, front));`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWindows; varying vec3 vPaneEye, vPaneProbe;')
      .replace('#include <envmap_physical_pars_fragment>', roadsideEnvironment('vPaneProbe'))
      .replace(
        '#include <map_fragment>',
        `
        float roomIndex = floor(vMapUv.x * 4.);
        vec2 pane = vec2(fract(vMapUv.x * 4.), vMapUv.y);
        vec2 slope = -vPaneEye.xy / max(.001, vPaneEye.z);
        // World metres. The opening is narrower than the room behind it.
        vec3 start = vec3((pane.x-.5)*1.04, (pane.y-.5)*1.29+.16, -1.9);
        vec3 ray = vec3(slope, 1.);
        vec3 extent = vec3(1.68, 1.25, 1.9);
        vec3 travel = (extent - sign(ray)*start) / max(abs(ray), vec3(.00001));
        vec3 hit = normalize(start + ray * min(travel.z, min(travel.x, travel.y)));
        vec2 panorama = vec2(.5 + atan(hit.x,hit.z)/6.2831853, .5 + asin(clamp(hit.y,-1.,1.))/3.14159265);
        vec2 roomTile = vec2(mod(roomIndex,2.)*640., 576.-floor(roomIndex*.5)*320.);
        vec3 room = texture2D(map, (roomTile + vec2(1.) + panorama*vec2(638.,318.))/vec2(1280.,896.)).rgb;
        vec2 linenUV = pane + slope * vec2(.105,.085);
        vec4 linen = texture2D(map, (vec2(roomIndex*320.+1.,1.) + clamp(linenUV,0.,1.)*vec2(318.,254.))/vec2(1280.,896.));
        float inFrame = step(0.,min(linenUV.x,linenUV.y))*step(max(linenUV.x,linenUV.y),1.);
        vec3 inside = mix(room*.17, linen.rgb*.38, linen.a*inFrame);
        diffuseColor.rgb = vec3(.003);
      `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
        float facing = clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
        float transmission = .95 * (1. - pow(1.-facing, 5.));
        // After dark most of the rooms have a lamp on.
        float lit = uWindows * step(.3, fract(roomIndex * .37 + floor(vPaneProbe.z * 9.) * .61));
        outgoingLight += inside * transmission * mix(vec3(uAir), vec3(1., .62, .27) * uWindows, step(.01, lit));
        #include <opaque_fragment>`,
      );
  };
}

// The height samples come from the two ends of this wall at its actual site.
// Rain splash follows the slope and weak runs start at the ends of the sills.
export function wallWeather(material, variation, timber) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wallVariation = { value: variation };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 wallClimate; varying vec4 vClimate; varying vec2 vWallSite;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvClimate=wallClimate; vWallSite=position.xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D wallVariation; varying vec4 vClimate; varying vec2 vWallSite;',
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 grain = texture2D(wallVariation, (vWallSite + vec2(vMapUv.y*1.8,-vMapUv.y*2.3))*.14).rgb;
        float grit = texture2D(wallVariation,vMapUv*vec2(3.6,2.2)).b;
        float splash = 1.-smoothstep(.015,.30+.44*grain.g+.12*grit, vClimate.x);
        float belowSill = fract(vClimate.w);
        float edge = abs(fract(vClimate.z)-.5);
        float track = (1.-smoothstep(.012,.076,abs(edge-.17+(grain.b-.5)*.052))) *
                      (1.-smoothstep(.01,.32,belowSill));
        float eave = 1.-smoothstep(.02,.51, vClimate.y);
        float wear = clamp(splash*(.48+.37*grit)+track*(.21+.21*grain.r),0.,1.);
        diffuseColor.rgb *= mix(vec3(1.),vec3(${timber ? '.60,.64,.59' : '.62,.65,.55'}),wear);
        diffuseColor.rgb *= 1. + (grain.r-.5)*${timber ? '.15' : '.18'};
      `,
      )
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= 1.-.26*eave-.13*splash;',
      );
  };
  material.customProgramCacheKey = () => (timber ? 'weathered-log-wall' : 'weathered-plaster-wall');
}

// Long runs of field wall repeat the same stone courses. Sample across the
// joins in world metres, including on the distant versions of the same walls.
export function stoneWeather(material, variation, stageId) {
  const damp = ['ireland', 'bretagne', 'vietnam', 'czech'].includes(stageId);
  const mineral = stageId === 'nevada' ? [.96, .55, .38] : damp ? [.61, .70, .48] : [.83, .74, .62];
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wallVariation = { value: variation };
    shader.uniforms.wallMineral = { value: mineral };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D wallVariation; uniform vec3 wallMineral;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 wallPoint = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
        // A ground projection collapses into stripes on vertical gables.
        // Project each face along its strongest normal component instead.
        vec3 axis = abs(cross(dFdx(wallPoint), dFdy(wallPoint)));
        vec2 face = axis.y > max(axis.x, axis.z) ? wallPoint.xz :
                    axis.x > axis.z ? wallPoint.zy : wallPoint.xy;
        vec3 washes = texture2D(wallVariation, face / 11.).rgb;
        vec3 chips = texture2D(wallVariation, face / 1.83).rgb;
        float stain = smoothstep(.47, .74, washes.r * .66 + chips.b * .34);
        float chalk = smoothstep(.55, .78, chips.g * .75 + washes.g * .25);
        diffuseColor.rgb *= mix(vec3(1.), wallMineral, stain)
                         * (.92 + .16 * washes.b + .21 * chalk);`);
  };
}

// A little dust collects at the curb. Feet keep a softer, polished strip
// clear between shop fronts and the gutter. Only the mottling reaches yards.
export function pavingWeather(material, variation) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pavingVariation = { value: variation };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float curb; varying vec4 vPaving;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPaving = vec4(position.xz,curb/32.,smoothstep(.73,.96,abs(normal.y)));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vPaving; uniform sampler2D pavingVariation;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 stain = texture2D(pavingVariation,vPaving.xy*.129).rgb-.5;
        float setback = vPaving.z+.21*stain.g;
        float gutter = 1.-smoothstep(.22,.62,setback);
        float swept = 1.-smoothstep(.12,1.08,abs(setback-1.29+.52*stain.r));
        float wear = vPaving.w*swept*(.88+.24*stain.b);
        diffuseColor.rgb *= 1.+vPaving.w*(.24*stain.b+.12*stain.r-gutter*vec3(.26,.30,.35));
        diffuseColor.rgb *= 1.+wear*vec3(.29,.31,.34);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor -= wear*.16;`);
  };
}
