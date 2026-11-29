import * as THREE from 'three';

export function rockMaterial(c) {
  c.surfaceReliefRange ??= { value: 72 };
  const normal = c.texture('geology/tower-normal');
  const moss = c.texture('geology/moss-rock');
  const deposit = c.texture('geology/terrain-variation');
  const pores = c.texture('geology/erosion');
  const bedding = c.texture('geology/bedding');
  normal.colorSpace = deposit.colorSpace = pores.colorSpace = bedding.colorSpace = THREE.NoColorSpace;
  const material = new THREE.MeshStandardMaterial({
    map: c.texture('geology/tower-face'),
    normalMap: normal,
    roughness: 0.97,
    vertexColors: true,
  });
  const advanced = Boolean(c.caps?.advanced);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.surfaceRange = c.surfaceReliefRange;
    shader.uniforms.rockMoss = { value: moss };
    shader.uniforms.stoneDeposit = { value: deposit };
    shader.uniforms.erosionMap = { value: pores };
    shader.uniforms.bedding = { value: bedding };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 weather; varying vec2 vWeather; varying vec3 vStone, vStoneNormal;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWeather=weather; vStone=position; vStoneNormal=normal;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      uniform float surfaceRange;
      uniform sampler2D rockMoss, stoneDeposit, erosionMap, bedding;
      varying vec2 vWeather;
      varying vec3 vStone, vStoneNormal;
    `,
      )
      .replace(
        '#include <map_fragment>',
        `
      // All projections share a metre scale. The roof, joint returns and flat
      // faces have independent texture axes and continuous relief at their edges.
      vec3 surface = normalize(vStoneNormal);
      vec3 weight = pow(abs(surface),vec3(3.));
      weight /= max(.001, weight.x+weight.y+weight.z);
      float level = vStone.y + .046*vStone.x - .031*vStone.z;
      vec2 sideX = vec2(-vStone.z*.19, level*.212);
      vec2 sideZ = vec2(vStone.x*.19+.28, level*.212);
      vec2 roof = vStone.xz*vec2(.205,-.205);
      vec3 grit = vec3(0.);
      if (weight.x > .01) grit += texture2D(map,sideX).rgb*weight.x;
      if (weight.z > .01) grit += texture2D(map,sideZ).rgb*weight.z;
      if (weight.y > .01) grit += texture2D(map,roof).rgb*weight.y;
      vec2 stratX = vec2(-vStone.z + .17*vStone.x, level) / 16.;
      vec2 stratZ = vec2(vStone.x + .21*vStone.z, level) / 16.;
      vec3 layer = vec3(0.);
      if (weight.x > .01) layer += texture2D(bedding,stratX).rgb*weight.x;
      if (weight.z > .01) layer += texture2D(bedding,stratZ).rgb*weight.z;
      layer /= max(.001,weight.x+weight.z);
      float wall = 1.-smoothstep(.52,.90,abs(surface.y));
      vec2 country = vec2(vStone.x*.029+vStone.z*.037+vStone.y*.002,vStone.y*.008+vStone.z*.0025);
      vec3 stain = texture2D(stoneDeposit,country).rgb;
      float softBand = layer.g * wall;
      float iron = smoothstep(.49,.85,stain.r+.21*stain.b)*(.13+.87*layer.b)*wall;
      float crust = clamp(vWeather.y*(.36+1.53*smoothstep(.31,.71,stain.g+.12*stain.b))
                          + .58*softBand,0.,.96);
      // Silvery exposed grain, cool carbon crust under lips and pockets of ochre.
      vec3 face = mix(grit, vec3(dot(grit,vec3(.26,.55,.19))),.44);
      face *= vec3(1.06,1.085,1.11)*(1.+.15*weight.y);
      face *= mix(vec3(1.),vec3(.25,.29,.33),crust);
      face *= mix(vec3(1.),vec3(1.26,.83,.62),smoothstep(.14,.77,iron));
      vec2 grainUV = vec2(vStone.x*.29 - vStone.z*.24, level*.35);
      vec3 pits = texture2D(erosionMap,grainUV+stain.rg*.05).rgb;
      float eroded = smoothstep(.46,.77,stain.b+.20*vWeather.y)*wall;
      float socket=pits.g*eroded, lip=pits.b*eroded;
      face *= 1.-.49*socket+.15*lip;
      float seepage = smoothstep(.52, .88, layer.g) * smoothstep(.40, .82, stain.b) * wall;
      face *= 1.0 - 0.18 * seepage;
      vec3 moss = texture2D(rockMoss, vStone.xz*.27+vec2(level*.15,level*.23)).rgb;
      float shelf = smoothstep(-.08,.7,surface.y);
      float damp = clamp(vWeather.x*(.44+1.1*stain.r)+shelf*stain.g*.17,0.,1.);
      float lichen = clamp((damp-.105)*1.38*(.69+.90*moss.g),0.,.74);
      face=mix(face,moss*vec3(.62,.65,.53),lichen);
      diffuseColor.rgb *= face;
    `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor=clamp(.93-.13*crust-.10*lip+.05*socket-.07*lichen-.12*seepage,.66,.99);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
      vec3 detail = vec3(0.);
      if (weight.x > .01) {
        vec3 nx = texture2D(normalMap,sideX).xyz*2.-1.;
        detail += getTangentFrame(-vViewPosition,nonPerturbedNormal,sideX)*vec3(nx.xy*.82,nx.z)*weight.x;
      }
      if (weight.z > .01) {
        vec3 nz = texture2D(normalMap,sideZ).xyz*2.-1.;
        detail += getTangentFrame(-vViewPosition,nonPerturbedNormal,sideZ)*vec3(nz.xy*.82,nz.z)*weight.z;
      }
      if (weight.y > .01) {
        vec3 ny = texture2D(normalMap,roof).xyz*2.-1.;
        detail += getTangentFrame(-vViewPosition,nonPerturbedNormal,roof)*vec3(ny.xy*.75,ny.z)*weight.y;
      }
      normal = normalize(detail);
      float relief=(layer.r-.52)*.23*wall - .044*socket + .013*lip;
      vec3 dx=dFdx(-vViewPosition), dy=dFdy(-vViewPosition);
      vec3 across=cross(dy,nonPerturbedNormal), along=cross(nonPerturbedNormal,dx);
      float det=dot(dx,across);
      vec3 gradient=dFdx(relief)*across+dFdy(relief)*along;
      float fade=1.-smoothstep(surfaceRange*.40,surfaceRange,vViewPosition.z);
      normal=normalize(normal-gradient*sign(det)*fade/max(.0000001,abs(det)));
    `,
      )
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= 1.-.46*socket-.34*softBand-.14*seepage;',
      );
    if (advanced) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        float _quartz = smoothstep(0.68, 0.94, lip + grit.g * 0.45) * (1.0 - lichen) * (1.0 - seepage);
        material.specularColor = mix(material.specularColor, vec3(0.058), _quartz * 0.6);`,
      );
    }
  };
  material.customProgramCacheKey = () => advanced ? 'bohemian-rock-adv' : 'bohemian-rock-base';
  return material;
}
