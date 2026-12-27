import * as THREE from 'three';

export function rockMaterial(c) {
  c.surfaceReliefRange ??= { value: 72 };
  const normal = c.texture('geology/tower-normal');
  const moss = c.texture('geology/moss-rock');
  const deposit = c.texture('geology/terrain-variation');
  const pores = c.texture('geology/erosion');
  const bedding = c.texture('geology/bedding');
  const unbedded = c.texture('rock_face');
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
    shader.uniforms.unbedded = { value: unbedded };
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
      uniform sampler2D rockMoss, stoneDeposit, erosionMap, bedding, unbedded;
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
      // The strata continue through neighbouring pillars, but change dip
      // and thickness across the formation. Some lenses pinch out entirely.
      vec3 formation=textureLod(stoneDeposit,vStone.xz*.008+vec2(.13,.61),4.).rgb;
      float level=vStone.y+.046*vStone.x-.031*vStone.z+.72*(formation.r-.5)
                  +1.2*sin(vStone.y*.18+vStone.x*.021-vStone.z*.018);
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
      float massive=smoothstep(.25,.76,formation.g*.45+stain.r*.34+vWeather.y*.18+formation.b*.16);
      float beddingExposure=wall*(1.-.7*massive);
      float softBand = layer.g * beddingExposure;
      float iron = smoothstep(.49,.85,stain.r+.21*stain.b)*(.13+.87*layer.b)*wall;
      float crust = clamp(vWeather.y*(.36+1.53*smoothstep(.31,.71,stain.g+.12*stain.b))
                          + .58*softBand,0.,.96);
      // Silvery exposed grain, cool carbon crust under lips and pockets of ochre.
      vec3 face = mix(grit, vec3(dot(grit,vec3(.26,.55,.19))),.65);
      vec2 faceUV=vec2((vStone.x*.66-vStone.z*.75)*.24, vStone.y*.22);
      vec3 stoneGrain=texture2D(unbedded,faceUV+formation.rb*.18).rgb;
      float matrixGrain=clamp(dot(stoneGrain,vec3(.26,.55,.19))/.075,.44,1.8);
      face=mix(face,vec3(.32,.297,.26)*matrixGrain,(.12+.80*massive)*wall);
      // A rain-washed face can cross several bedding planes. Keep dark
      // mineral runs on sheltered flanks and pale quartz on exposed walls.
      float runoff=smoothstep(.38,.73,stain.g+.14*stain.r)*wall;
      face=mix(face,vec3(.46,.445,.415),.36*runoff);
      face *= vec3(1.12,1.12,1.10)*(1.+.11*weight.y);
      face *= mix(vec3(1.),vec3(.31,.32,.33),crust*(1.-.47*runoff));
      face *= mix(vec3(1.),vec3(1.1,.93,.8),smoothstep(.14,.77,iron));
      // Black lichen runs down from the rim in long, uneven curtains.
      float along3 = abs(surface.x) > abs(surface.z) ? vStone.z : vStone.x;
      vec3 curtain = texture2D(stoneDeposit, vec2(along3*.13+vStone.y*.004, vStone.y*.011+.37)).rgb;
      float patina = smoothstep(.44,.78,curtain.g*.62+vWeather.y*.42+.2*(matrixGrain-1.))*wall;
      face *= mix(vec3(1.), vec3(.33,.335,.32), patina*.86);
      // Beds part along thin open joints that come and go. Fewer, longer
      // cracks cross them. The grain of the stone frays both.
      float fray = .05*(matrixGrain-1.)+.10*(texture2D(stoneDeposit, vec2(along3, vStone.y)*.31).r-.5);
      float bedLevel = level*.58+.3*sin(level*1.3+2.)+fray, bedId = floor(bedLevel);
      float bedOpen = smoothstep(.40,.72,texture2D(stoneDeposit, vec2(along3*.047, bedId*.173)).g);
      float parting = (1.-smoothstep(.004,.03*bedOpen+.005,abs(fract(bedLevel)-.04)))*bedOpen;
      float jointLine = along3*.21+1.1*(texture2D(stoneDeposit, vec2(floor(along3*.21)*.31, vStone.y*.013)).r-.5)+fray*.4+.35*fract(sin(floor(bedId*.5)*17.3)*97.);
      float jointOpen = smoothstep(.45,.75,texture2D(stoneDeposit, vec2(floor(jointLine)*.37, vStone.y*.031)).g);
      float cracked = max(parting,(1.-smoothstep(.0,.014*jointOpen+.001,abs(fract(jointLine)-.5)))*jointOpen)*wall;
      // The bed above a joint juts out a little and shades it.
      float under = (1.-smoothstep(.0,.22,abs(fract(bedLevel)+.10-.04-step(.94,fract(bedLevel)))))*bedOpen*wall;
      face *= 1.-.22*under;
      face *= 1.-.62*cracked;
      vec2 grainUV = vec2(vStone.x*.29 - vStone.z*.24, level*.35);
      vec3 pits = texture2D(erosionMap,grainUV+stain.rg*.05).rgb;
      float eroded = smoothstep(.56,.85,stain.b+.20*vWeather.y)*wall*.7;
      float socket=pits.g*eroded, lip=pits.b*eroded;
      face *= 1.-.49*socket+.15*lip;
      float seepage = smoothstep(.52, .88, layer.g) * smoothstep(.40, .82, stain.b) * beddingExposure;
      face *= 1.0 - 0.18 * seepage;
      vec3 moss = texture2D(rockMoss, vStone.xz*.27+vec2(level*.15,level*.23)).rgb;
      float shelf = smoothstep(-.08,.7,surface.y);
      // Moist joints and the shaded sides of ledges collect lichen. Vary
      // its reach across the wall so bare sunlit ribs still read as stone.
      float seep = smoothstep(.26,.64,curtain.g*.68+stain.r*.32) * (.4+.6*shelf);
      float damp = clamp(vWeather.x*(.62+1.2*stain.r)+shelf*stain.g*.32
                         +seep*(.19+.45*softBand+.25*shelf),0.,1.);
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
      float grainStrength=mix(.82,.22,massive*wall);
      if (weight.x > .01) {
        vec3 nx = texture2D(normalMap,sideX).xyz*2.-1.;
        detail += getTangentFrame(-vViewPosition,nonPerturbedNormal,sideX)*vec3(nx.xy*grainStrength,nx.z)*weight.x;
      }
      if (weight.z > .01) {
        vec3 nz = texture2D(normalMap,sideZ).xyz*2.-1.;
        detail += getTangentFrame(-vViewPosition,nonPerturbedNormal,sideZ)*vec3(nz.xy*grainStrength,nz.z)*weight.z;
      }
      if (weight.y > .01) {
        vec3 ny = texture2D(normalMap,roof).xyz*2.-1.;
        detail += getTangentFrame(-vViewPosition,nonPerturbedNormal,roof)*vec3(ny.xy*.75,ny.z)*weight.y;
      }
      normal = normalize(detail);
      float relief=(layer.r-.52)*.16*beddingExposure + (matrixGrain-1.)*.006*wall - .034*socket + .010*lip - .05*cracked + .05*smoothstep(0.,.5,fract(bedLevel))*bedOpen*wall;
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
        '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= (1.-.46*socket-.34*softBand-.14*seepage)*(1.-.6*cracked);',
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
  material.customProgramCacheKey = () => advanced ? 'bohemian-rock-adv-3' : 'bohemian-rock-base-3';
  return material;
}
