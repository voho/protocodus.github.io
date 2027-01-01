import { scatteredTexture, hillside, headland } from './geology/variation.js';
import { cropSurface, distantCrop, fieldEdge, fieldPigment } from './geology/fields.js';
import { terraces } from './regions/terraces.js';
import { terrainIndices, terrainSteps } from './sight.js';
import { weather } from './daylight.js';
import { pavementDistance, pavementOffset, pavementMoisture, runoutLength } from '../road-surface.js';
import { sampleRoadside, roadsideEnvironment } from './roadside-probes.js';
import * as THREE from 'three';
import { finishSteps } from './construction.js';
import { fieldMargins } from './grass-surface.js';
import { drained, meadowAlbedo } from './meadow.js';
import { groundWear, noise, tilth } from './geology/surface.js';
import { placeRoadDebrisSteps } from './geology/debris.js';

function geometry(positions, uvs, indices, colors) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// A distant tile shares a draw with its neighbours. Copy only vertices
// referenced by its last index buffer, in their final morphed positions.
function distantTile(group, indices, changes, pos, uv, col, land, meadow, plots, margins) {
  const mapped = new Int32Array(pos.length / 3).fill(-1);
  for (const i of indices) {
    if (mapped[i] < 0) {
      const k = i * 3, j = i * 4;
      mapped[i] = group.pos.length / 3;
      group.pos.push(pos[k], pos[k + 1] + changes[k] + changes[k + 1] + changes[k + 2], pos[k + 2]);
      group.uv.push(uv[i * 2], uv[i * 2 + 1]);
      group.col.push(col[k], col[k + 1], col[k + 2]);
      group.plots.push(plots[j], plots[j + 1], plots[j + 2], plots[j + 3]);
      group.meadow.push(meadow[j], meadow[j + 1], meadow[j + 2], meadow[j + 3]);
      group.margins.push(margins[j], margins[j + 1], margins[j + 2], margins[j + 3]);
      group.land.push(land[j], land[j + 1], land[j + 2], land[j + 3]);
    }
    group.idx.push(mapped[i]);
  }
}

const fieldColor = new THREE.Color(), fieldCrop = {};
function terrainColor(ctx, x, z, p, offset, land, colors, meadow, plots) {
  const { land: country } = ctx.route,
    shade = ctx.shadeAt(x, z),
    t = ctx.route.character(p.distance);
  const lateral = (x - p.x) * Math.cos(p.heading) + (z - p.z) * Math.sin(p.heading);
  const habitat = country.habitat(t, lateral, x, z, shade);
  const cover = Math.min(0.94, habitat.cover * 0.79 + shade * 0.23);
  const ortho = country.uv(x, z);
  land.push(ortho.u, ortho.v, cover, THREE.MathUtils.smoothstep(offset, 135, 268));
  const crop = fieldEdge(country.crop(x, z, offset - p.width / 2, habitat.cover, fieldCrop), x, z, ctx.baled);
  if (country.paddy) plots.push(country.paddy(x, z), 0, 0, 0);
  else cropSurface(ctx.cropRows, crop, x, z, plots);
  meadowAlbedo(x, z, fieldColor, crop, country.meadow);
  const spur = country.spur(x, z) * THREE.MathUtils.smoothstep(offset, 14, 52);
  drained(fieldColor, spur, country.meadow, 1 - crop.weight * .6);
  // The soil washes off the spurs first and leaves the rock showing.
  if (country.bare) fieldColor.lerp(country.meadow.rock, Math.min(1, country.bare(x, z) * (1 + .6 * spur)) * (1 - crop.weight));
  const damp = THREE.MathUtils.clamp(habitat.wet - .35 * spur, 0, 1);
  const wet = offset < 268 ? fieldPigment(crop, fieldColor, damp, country.height, x, z) : damp;
  meadow.push(fieldColor.r, fieldColor.g, fieldColor.b, wet);
  // The photograph of the far slopes is too coarse to show their gullies.
  const tone = spur * THREE.MathUtils.smoothstep(offset, 110, 230);
  colors.push((1 - shade * 0.75) * (1 + tone * .24), (1 - shade * 0.68) * (1 + tone * .16), (1 - shade * 0.51) * (1 + tone * .1));
  // Tilled land is bare or closed, never patchy like a pasture. Wear above 1 draws furrows.
  const wear = Math.max(groundWear(x, z), .9 * THREE.MathUtils.smoothstep(Math.abs(spur), .62, 1));
  return THREE.MathUtils.lerp(wear, tilth[crop.kind] ?? 0, crop.weight);
}

export function buildGround(ctx) {
  return finishSteps(buildGroundSteps(ctx));
}

// A shader may read only 16 textures on many graphics cards, all Macs among
// them. With a 17th the ground is not drawn at all. So the ground works out how
// it reflects its surroundings, which three.js looks up in a texture (dfgLUT).
// The fit over roughness and N.V is from Karis, "Physically Based Shading on Mobile".
const reflectanceFit = `
vec4 reflectanceFit(vec2 at) {
  vec4 r = at.x * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04);
  float a = min(r.x * r.x, exp2(-9.28 * at.y)) * r.x + r.y;
  return vec4(vec2(-1.04, 1.04) * a + r.zw, 0., 0.);
}
`;
const fittedPhysics = THREE.ShaderChunk.lights_physical_pars_fragment
  .replace('uniform sampler2D dfgLUT;', reflectanceFit)
  .replaceAll('texture2D( dfgLUT,', 'reflectanceFit(');

// Single stones lying on the ground, near enough to the camera to be seen as
// such: `amount` of the squares of a grid hold one each. It shades the colour of
// the ground and adds to the slope of its surface.
const looseStones = `
void scatterStones(vec2 m, float amount, float near, inout vec3 colour, inout vec2 slope) {
  for (int k = 0; k < 2; k++) {
    vec2 at = m * (k == 0 ? 6. : 12.7) + float(k) * 3.7, id = floor(at);
    vec4 r = fract(sin(vec4(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)), dot(id, vec2(419.2, 371.9)), dot(id, vec2(97.3, 157.1)))) * 43758.5453);
    if (r.x >= amount) continue;
    float c = cos(r.w * 40.), s = sin(r.w * 40.), size = .07 + .22 * r.w * r.w * r.w;
    // Anywhere in the square that keeps the stone and its shade inside.
    vec2 d = fract(at) - .5 - (r.yz * 2. - 1.) * (.5 - 1.4 * size);
    vec2 e = vec2(c * d.x + s * d.y, (c * d.y - s * d.x) * (1.25 + .6 * r.y));
    // Broken stone has corners.
    float q = (max(abs(e.x), abs(e.y)) * .55 + dot(abs(e), vec2(.42))) / size, on = near * (1. - smoothstep(.85, 1., q));
    vec3 stone = mix(mix(vec3(.15, .14, .125), vec3(.36, .335, .29), r.z), colour * 1.35, .55);
    colour = mix(colour * (1. - .4 * near * (1. - smoothstep(.9, 1.6, q))), stone, on);
    slope += d / size * on * .9;
  }
}`;

// Joints split a bedded face into blocks. Returns how near the joint is, a tone
// for the block and the way it leans. `p` runs along the face and up it.
const blocks = `
vec4 jointed(vec2 p) {
  vec2 cell = floor(p), at = p - cell;
  float first = 9., second = 9.;
  vec3 kind = vec3(0.);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(i, j), id = cell + o;
    vec3 r = fract(sin(vec3(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)), dot(id, vec2(419.2, 371.9)))) * 43758.5453);
    vec2 d = abs(o + .12 + .76 * r.xy - at);
    float far = max(d.x, d.y) * .7 + (d.x + d.y) * .3;
    if (far < first) { second = first; first = far; kind = r; } else second = min(second, far);
  }
  return vec4(second - first, kind);
}`;

export function* buildGroundSteps(ctx) {
  const { route, root, texture } = ctx;
  const advanced = Boolean(ctx.caps?.advanced);
  const yards = fieldMargins(ctx);
  const ground = advanced
    ? new THREE.MeshStandardMaterial({ map: texture('leafy_grass'), vertexColors: true, roughness: 0.92, metalness: 0.0 })
    : new THREE.MeshLambertMaterial({ map: texture('leafy_grass'), vertexColors: true });
  ctx.groundMaterial = ground;
  ctx.surfaceReliefRange ??= { value: 72 };
  ground.normalMap = texture('geology/sward-normal');
  const soilRelief = texture('geology/soil-relief');
  soilRelief.colorSpace = ground.normalMap.colorSpace = THREE.NoColorSpace;
  const gravel = texture('gravel_road');
  const bankFace = texture(route.site.region ? 'rock_face' : 'geology/moss-rock');
  const variationMap = texture('geology/terrain-variation');
  variationMap.colorSpace = THREE.NoColorSpace;
  const sediment = texture('geology/sand-grit');
  const lowMeadow = texture('geology/meadow-green'),
    dryPasture = texture('geology/dry-pasture');
  const woods = texture('forest_floor'),
    aerial = texture(route.land.photo, true);
  ground.onBeforeCompile = (shader) => {
    shader.uniforms.groundRange = ctx.groundRange;
    shader.uniforms.plantRange = ctx.plantRange;
    shader.uniforms.surfaceRange = ctx.surfaceReliefRange;
    shader.uniforms.uCarWake = ctx.carWake;
    shader.uniforms.uTrample = ctx.trample.uniform;
    shader.uniforms.uWindTime = ctx.windTime;
    shader.uniforms.soilReliefMap = { value: soilRelief };
    shader.uniforms.woodsMap = { value: woods };
    shader.uniforms.orthoMap = { value: aerial };
    shader.uniforms.gravelMap = { value: gravel };
    shader.uniforms.rockFloor = { value: bankFace };
    shader.uniforms.sedimentMap = { value: sediment };
    shader.uniforms.groundMixMap = { value: variationMap };
    shader.uniforms.lowMeadowMap = { value: lowMeadow };
    shader.uniforms.dryPastureMap = { value: dryPasture };
    shader.uniforms.uEarth = { value: route.land.soil.map((rgb) => new THREE.Vector3(...rgb)) };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 levelStep; uniform vec3 groundRange; attribute vec4 margin; attribute vec4 landData; attribute vec4 meadowBase; attribute vec4 fieldPlot; varying vec4 vPlot; varying vec4 vMeadow; varying float vMargin; varying float vWear; varying float vPlinth; varying float vRockFoot; varying vec4 vLandData; varying float vSlope; varying vec3 vWorldPos;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // Finish moving onto the next grid before switching index buffers.
        float away = length(cameraPosition.xz - position.xz);
        vec3 change = smoothstep(.72 * groundRange, groundRange, vec3(away));
        transformed.y += dot(change, levelStep);
        vPlot=fieldPlot; vLandData = landData; vMeadow=meadowBase; vMargin=margin.x; vPlinth=margin.y; vRockFoot=margin.z;
        vWear=margin.w; vSlope=1.-abs(normal.y); vWorldPos=(modelMatrix*vec4(transformed,1.)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec4 plantRange; varying vec4 vPlot;\n' + scatteredTexture + hillside + (route.land.ocean ? headland : '') + distantCrop + looseStones + (route.land.strata ? blocks : '') + (route.land.terraces ? terraces(route.land.terraces) : '') + '\nuniform float surfaceRange, uWindTime; uniform vec3 uEarth[3]; uniform sampler2D soilReliefMap, woodsMap, orthoMap, sedimentMap, groundMixMap, lowMeadowMap, dryPastureMap, gravelMap, rockFloor; varying float vWear; varying vec4 vMeadow; varying float vMargin; varying float vPlinth; varying float vRockFoot; varying vec4 vLandData; varying float vSlope; varying vec3 vWorldPos;\nuniform vec4 uCarWake;\n' + ctx.trample.glsl,
      )
      .replace(
        '#include <map_fragment>',
        `
      vec3 field=vec3(0.), field2=vec3(0.), fine=vec3(0.);
      vec2 furrow=vec2(0.), furrowAxis=vec2(0.), stoneSlope=vec2(0.);
      float wooded=0., bare=0., duff=0., outcrop=0., drip=0., rockSkirt=0., swept=0., damp=0., moisture=0., soilCover=0.;
      float cloudDapple = 0.94 + 0.06 * sin(vWorldPos.x * 0.011 + vWorldPos.z * 0.008 + uWindTime * 0.14);
      vec3 distant=vec3(0.);
      if (vLandData.w>.001) {
        distant=hillsideTint(groundMixMap,vWorldPos,texture2D(orthoMap,vLandData.xy).rgb,
                             textureLod(orthoMap,vLandData.xy,2.1).rgb);
        ${route.land.ocean ? 'distant=seaCliff(groundMixMap,rockFloor,vWorldPos,vSlope,distant);' : ''}
      }
      if (vLandData.w >= 0.995) {
        diffuseColor.rgb *= distant * cloudDapple;
      } else {
        field=texture2D(groundMixMap,mat2(.8,.6,-.6,.8)*vMapUv*.017).rgb;
        field2=texture2D(groundMixMap,vec2(-vMapUv.y,vMapUv.x)*.068+.37+field.br*.044).rgb;
        fine=texture2D(groundMixMap,vMapUv*.31+field.rg*.032+field2.bg*.071).rgb;
        vec3 grassTexel=brokenGrain(map,vMapUv*1.43+field.rb*.065+field2.rg*.14,vec3(.201,.204,.067));
        vec3 leaves=texture2D(woodsMap,vWorldPos.xz*.73).rgb*1.3;
        vec2 soilUv=vec2(vMapUv.y,-vMapUv.x)*1.26+field2.rb*.118;
        vec3 soil=brokenGrain(sedimentMap,soilUv,vec3(.085,.074,.057))*vec3(1.6,1.5,1.4);
        wooded=clamp(vLandData.z*(.80+.36*field.g+.20*(fine.b-.50)),0.,.98);
        bare=smoothstep(.41,.88,.48*field.b+.26*fine.g+.18*field2.r+vSlope*.64);
        float swath=snowNoise(mat2(.029,-.007,.014,.074)*vWorldPos.xz + field.gb*1.36);

        vec3 rested=brokenGrain(lowMeadowMap,vMapUv*.92+field.gb*.11,vec3(.149,.191,.086));
        vec3 straw=brokenGrain(dryPastureMap,vec2(-vMapUv.y,vMapUv.x)*1.35+fine.rb*.08,vec3(.253,.246,.109));
        moisture=smoothstep(.26,.72,field.g*.54+field2.g*.24+fine.r*.18+field.b*.14);
        float hay=smoothstep(.44,.78,field.b*.48+field2.b*.22+(.98-field.g)*.24+swath*.14+fine.g*.10);
        // Remove each scan's average pigment. Its granular detail sits on the
        // same measured field tint as the blade roots growing out of this mesh.
        vec3 detail=mix(grassTexel/vec3(.201,.204,.067),rested/vec3(.149,.191,.086),moisture*.78);
        detail=mix(detail,straw/vec3(.253,.246,.109),hay*.64);
        vec3 grain=mix(vec3(dot(detail,vec3(.26,.62,.12))),detail,.34);
        vec3 grass=vMeadow.rgb*clamp(mix(vec3(1.),grain,.95),vec3(.32),vec3(2.18));
        float cloverWarm = smoothstep(.56,.86,field2.r*.65+field.r*.35)*(1.-wooded);
        grass *= mix(vec3(1.), vec3(1.12, 1.03, 0.80), cloverWarm * .45);
        // The sward shades its own floor; far away the floor stands for the sward.
        float floorShade=(1.-smoothstep(18.,80.,vViewPosition.z))*mix(.24,1.,smoothstep(23.,77.,surfaceRange));
        floorShade*=1.-.57*max(0.,vPlot.z);
        grass*=mix(1.,.34+.42*grain.g,floorShade);
        duff=smoothstep(.29,.84,field.g*.62+field2.b*.22+fine.r*.26);
        vec3 litter=mix(leaves*mix(vec3(1.02,.93,.83),vec3(.82,.88,.81),field.r),
                        soil*vec3(.73,.65,.51),duff*.39);
        damp=smoothstep(.40,.78,vMeadow.w+(.5-field.b)*.20);
        litter*=mix(vec3(1.10,1.02,.93),vec3(.65,.77,.71),damp);
        ${route.land.sand ? '' : `// Black humus shows between drifts of fresh leaves, and moss and low
        // ivy spread over the damper half of the floor.
        float drifts=smoothstep(.36,.64,field2.b*.5+fine.r*.3+field.g*.2);
        litter*=mix(vec3(.50,.47,.45),vec3(1.34,1.22,1.02),drifts);
        float moss=smoothstep(.47,.60,field2.g*.42+field.b*.26+fine.b*.32+.10*(damp-.5))*(1.-.35*drifts);
        litter=mix(litter,vec3(.088,.122,.036)*(.45+1.5*fine.g)*(.6+2.4*leaves.g),moss*.82);`}
        vec3 covered=mix(mix(grass,soil*.93,bare*mix(.06,.66,wooded)),litter,wooded);
        float tilled=clamp(vWear-1.,0.,1.);
        // Broken turf: the texture grain tears the edge of each patch.
        float worn=smoothstep(.6,.95,vWear+(fine.g-.5)*.5+(field2.r-.5)*.5)*(1.-wooded)*.86;
        // Grass yellows and thins in a ring before the soil shows through.
        float fringe=smoothstep(.36,.78,vWear+(fine.r-.5)*.4+(field2.r-.5)*.4)*(1.-wooded);
        covered=mix(covered,covered*vec3(1.42,1.20,.72),fringe*.55);
        // The grit scan is far darker than dry earth; keep its grain only.
        vec3 earth=soil/vec3(.136,.111,.08)*mix(uEarth[0],uEarth[1],damp);
        covered=mix(covered,mix(earth,texture2D(gravelMap,vMapUv*1.9+field.rb*.1).rgb*.8,fine.b*fine.b*.5*(1.-tilled)),worn);
        // Rows of turned earth along the plot; they blur out before they alias.
        vec2 plough=clamp(vPlot.xy/max(.1,-vPlot.w),vec2(-9.),vec2(9.))*step(.15,-vPlot.w);
        furrowAxis=plough*inversesqrt(max(.01,dot(plough,plough)));
        float row=dot(vWorldPos.xz,plough)+(field2.g-.5)*1.54+(fine.b-.5)*.62;
        tilled*=smoothstep(.46,.93,-vPlot.w)*(1.-smoothstep(.9,2.4,fwidth(row)));
        // The plough follows the measured bearing. Old furrows later
        // close up in the wetter pockets and survive in drier patches.
        float clods=smoothstep(.27,.75,field.b*.26+fine.r*.21+swath*.53-.20*damp);
        tilled*=.28+.67*clods;
        furrow=vec2(sin(row),cos(row))*tilled*worn;
        covered*=1.+.32*furrow.x;
        // Mix bare stone and the turf in the cracks. Project on all
        // three axes, weighted by the smooth hillside normal, so the
        // triangular grid never becomes a pattern across a cutting.
        vec3 dx=dFdx(vWorldPos), dy=dFdy(vWorldPos);
        vec3 bankNormal=abs(inverseTransformDirection(normalize(vNormal),viewMatrix));
        float steepness=1.-bankNormal.y;
        float tear=(field.r-.5)*.084+(field2.g-.5)*.076+(fine.b-.5)*.058;
        ${route.land.strata && !route.land.sand ? `// Rock breaks through the thin soil of the spurs first.
        tear+=.13*(1.-smoothstep(0.,.17,vMeadow.w))*(1.-smoothstep(.1,.4,abs(vPlot.w)))*smoothstep(.015,.06,steepness);` : ''}
        outcrop=smoothstep(.105,.32,steepness+tear)*smoothstep(.35,2.4,vMargin);
        ${route.land.sand ? `// Floods leave pale grit in the washes and a pavement of dark,
        // varnished stones on the ground between them.
        float wash=smoothstep(.34,.66,vMeadow.w+(field2.g-.5)*.34+(fine.r-.5)*.14);
        float pavement=smoothstep(.45,.57,field.b*.5+field2.r*.35+fine.b*.15)*(1.-wash);
        covered=mix(covered,covered*vec3(1.30,1.36,1.42)+vec3(.035,.032,.03),wash*.75);
        covered=mix(covered,covered*vec3(.60,.55,.56),pavement*(.45+.4*fine.g));
        // The wind draws ripples across the loose sand between them.
        float ripple=dot(vWorldPos.xz,vec2(23.,9.))+(field2.b-.5)*26.+(fine.g-.5)*5.;
        float loose=(1.-pavement)*(1.-smoothstep(.06,.2,steepness))*(1.-smoothstep(.5,2.,fwidth(ripple)))*smoothstep(3.,7.,vMargin);
        covered*=1.+.2*loose*sin(ripple);` : `// Stock walk a steep pasture along its contours and wear it into
        // narrow steps, which join, part and fade out.
        float ledge=vWorldPos.y/.7+(field.g-.5)*7.+(field2.r-.5)*2.6+(fine.b-.5)*.9, blur=fwidth(ledge);
        float walked=smoothstep(.04,.12,steepness)*(1.-smoothstep(.22,.34,steepness))*(1.-wooded)*(1.-smoothstep(.1,.4,abs(vPlot.w)))
          *smoothstep(.38,.62,field.b*.4+field2.g*.35+fine.r*.25)*smoothstep(3.,9.,vMargin)*(1.-smoothstep(.22,.75,blur));
        float stepped=fract(ledge);
        covered*=mix(vec3(1.),mix(vec3(.68,.62,.54),vec3(1.11,1.09,1.02),smoothstep(.16,.52,stepped)*(1.-smoothstep(.88,1.,stepped))),walked*.8);`}
        if(outcrop>.001){
          vec3 weights=bankNormal*bankNormal*bankNormal;
          weights/=max(dot(weights,vec3(1.)),1e-16);
          vec3 drift=(field.grb-.5)*.35 + (field2.rbg-.5)*.17;
          vec3 sand=vWorldPos*.37+drift+(fine.gbr-.5)*.12;
          vec3 bankGrain=textureGrad(sedimentMap,sand.zy,.37*dx.zy,.37*dy.zy).rgb*weights.x
            + textureGrad(sedimentMap,sand.xz,.37*dx.xz,.37*dy.xz).rgb*weights.y
            + textureGrad(sedimentMap,sand.xy,.37*dx.xy,.37*dy.xy).rgb*weights.z;
          vec3 bedrock=vWorldPos*.071+drift*.55;
          bedrock.y+=vWorldPos.x*.009-vWorldPos.z*.007;
          vec3 veins=textureGrad(rockFloor,bedrock.zy,.071*dx.zy,.071*dy.zy).rgb*weights.x
            + textureGrad(rockFloor,bedrock.xz,.071*dx.xz,.071*dy.xz).rgb*weights.y
            + textureGrad(rockFloor,bedrock.xy,.071*dx.xy,.071*dy.xy).rgb*weights.z;
          float ratio=dot(veins,vec3(.29,.57,.14))/max(.01,dot(textureLod(rockFloor,vec2(.5),12.).rgb,vec3(.29,.57,.14)));
          float crack=clamp(ratio,.27,1.93);
          float mass=smoothstep(.30,.69,.52*field.r+.28*field2.g+.20*fine.r);
          vec3 exposed=mix(bankGrain*uEarth[2],litter,wooded*.37);
          ${route.land.strata ? `// Folded beds and grit seen between the larger outcrops.
          float level=vWorldPos.y*.045+vWorldPos.x*.004-vWorldPos.z*.003+field.r*.09+field2.g*.03;
          vec2 bed=vec2(level,dot(vWorldPos.xz,vec2(.0031,.0043)));
          float layer=texture2D(groundMixMap,bed).g*.6+texture2D(groundMixMap,bed*vec2(4.3,3.)+.4).b*.4;
          exposed=${route.land.strata}*(.34+1.24*layer)*(.74+.52*fine.g);
          exposed*=mix(.53+.47*crack,crack,mass);
          exposed*=.79+.21*clamp(bankGrain.g/.111,.35,1.75);
          float along=weights.x>weights.z?vWorldPos.z:vWorldPos.x;
          vec2 face=vec2(along,vWorldPos.y+.07*along)+(field.rg-.5)*3.6+(field2.gb-.5)*1.5+(fine.rg-.5)*.9+(bankGrain.rg-.11)*1.6;
          float clear=1.-smoothstep(.10,.45,fwidth(face.y));
          vec4 slab=jointed(face*vec2(.17,.31)), stone=jointed(face*vec2(.52,1.15)+slab.yz*3.);
          float joint=max(1.-smoothstep(.01,.10,slab.x),(.35+.6*slab.w)*(1.-smoothstep(.02,.13,stone.x))*clear);
          exposed*=(.74+.52*slab.y)*mix(1.,.72+.56*stone.y,clear)*(1.-.62*joint*smoothstep(.25,.7,field2.r*.6+fine.b*.4));
          stoneSlope+=((slab.zw-.5)*.9+(stone.zw-.5)*.8*clear)*outcrop;
          // Turf roots on the ledges that hold some soil.
          outcrop*=1.-.9*smoothstep(.50,.62,.45*slab.w+.3*field2.g+.25*fine.g+.28*(.3-steepness));` : `
          float grit=smoothstep(.08,.42,steepness)*(.54+.45*mass);
          exposed*=mix(1.,crack,grit)*(.75+.46*field2.r+.22*(fine.g-.5));
          exposed*=mix(vec3(1.),vec3(.75,.82,.67),mass);`}
          covered=mix(covered,exposed,outcrop*(.65+.25*field.b));
        }
        if (vViewPosition.z < 145.0) {
          if (vPlinth < 1.62) {
            // Gravel and sandy earth beneath the eaves feather into the sward.
            drip = 1.-smoothstep(.12,.67+fine.g*.63+field.r*.20,vPlinth);
            vec3 pebbles = texture2D(gravelMap,vMapUv*2.17+field.rb*.12).rgb;
            vec3 bed = mix(soil*vec3(.76,.69,.61),pebbles*.77,.22+.55*fine.b);
            covered=mix(covered,bed*(.70+.30*smoothstep(0.,.52,vPlinth)),drip*(.84+.15*fine.g));
          }
          rockSkirt = (1.-smoothstep(.1,4.7+2.3*field.r, vRockFoot)) * smoothstep(.4,2.5,vMargin);
          if (rockSkirt>0.) {
            vec3 floorMoss=texture2D(rockFloor,vMapUv*1.49+field.rg*.13).rgb;
            float cushion=smoothstep(.21,.72,fine.g*.57+field.g*.29+floorMoss.g*.44);
            vec3 apron=mix(mix(soil*.72,litter,.49),floorMoss*vec3(.68,.76,.52),cushion);
            covered=mix(covered,apron,rockSkirt*(.66+.27*fine.b));
          }
          if(vMargin<2.4) {
            float bankWidth=.12+field2.r*fine.g*2.6+fine.b*.45;
            swept=1.-smoothstep(bankWidth-.23,bankWidth+.28,vMargin+(fine.r-.5)*.42);
            vec3 chips=texture2D(gravelMap,vMapUv*2.14+field.rg*.12).rgb;
            // Weeds and grass take the shoulder back in patches.
            // They hold in tufts, with the bed still showing between them.
            float tuft=texture2D(groundMixMap,vWorldPos.zx*.71).g+(grain.g-1.)*.5;
            float taken=smoothstep(.45,.68,field2.g*.6+fine.r*.4)*smoothstep(-.3,.5,vMargin);
            taken=smoothstep(0.,.14,taken*.75-1.+tuft);
            swept*=1.-.9*taken;
            vec3 verge=mix(soil*1.15,chips*1.45,.42+.51*fine.g);
            verge*=${route.land.road.shoulder ?? 'vec3(1.)'};
            verge=mix(verge,leaves*(.68+.32*field.r),wooded*wooded);
            covered=mix(covered,verge,swept);
            float closeUp=(1.-smoothstep(12.,26.,vViewPosition.z))*(1.-.6*wooded);
            if(closeUp*swept>.1) scatterStones(vWorldPos.xz,.45*swept,closeUp,covered,stoneSlope);
          } else if (vViewPosition.z < 30.) {
            // Stones lie where the turf is broken and below the rocks.
            float strewn=.28*worn+.3*rockSkirt+.3*outcrop+${route.land.strata ? '.08' : '.02'}*smoothstep(.5,.7,field2.r)${route.land.sand ? '+.4*pavement+.25*wash' : ''};
            if(strewn>.02) scatterStones(vWorldPos.xz,strewn*(1.-.7*wooded),1.-smoothstep(16.,30.,vViewPosition.z),covered,stoneSlope);
          }
        }
        soilCover=max(max(max(wooded*(.69+.28*duff),worn),outcrop),max(max(bare*.47,swept),max(drip,rockSkirt*.76)));
        // Wheels bruise the turf and press soil up between the blades.
        covered=mix(covered,covered*vec3(.52,.44,.36),trampled(vWorldPos.xz));
        // Break up the long plain strips seen beyond the grass cards.
        covered*=1.+(.25*(field.g-.5)+.22*(field2.b-.5)+.17*(fine.r-.5))
          *smoothstep(24.,117.,vViewPosition.z)*(1.-.6*wooded);
        covered=plantedField(covered,vMeadow.rgb,vPlot,vWorldPos.xz,length(cameraPosition.xz-vWorldPos.xz),vMargin,field2);
        diffuseColor.rgb*=mix(covered,distant,smoothstep(.001,1.,vLandData.w)) * cloudDapple;
      }${route.land.terraces ? 'diffuseColor.rgb=terraced(diffuseColor.rgb,vWorldPos,mix(vPlot.x,1.,vLandData.w)*(1.-smoothstep(.2,.45,vLandData.z))*smoothstep(3.,8.,vMargin),smoothstep(30.,134.,vMargin),groundMixMap);' : ''}
      diffuseColor.rgb=autumnCover(diffuseColor.rgb,vWorldPos.xz);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        float groundOcclusion=1.;
        float proximity=1.-smoothstep(surfaceRange*.44,surfaceRange,vViewPosition.z);
        if(proximity>0. && vLandData.w < 0.995){
          vec2 swardSlope=vec2(0.),soilSlope=vec2(0.);
          if(soilCover<.995){
            vec3 grassNormal=brokenGrain(normalMap,vMapUv*.92+field.gb*.11,vec3(.5,.5,.94))*2.-1.;
            swardSlope=grassNormal.xy/max(.38,grassNormal.z);
          }
          if(soilCover>.005){
            // The soil scan is rotated a quarter turn in the diffuse layer.
            vec3 packedSoil=brokenGrain(soilReliefMap,vec2(vMapUv.y,-vMapUv.x)*1.26+field2.rb*.118,vec3(.5,.5,.94));
            vec2 soilXY=packedSoil.rg*2.-1.;
            soilSlope=vec2(-soilXY.y,soilXY.x)*inversesqrt(max(.16,1.-dot(soilXY,soilXY)));
            groundOcclusion=mix(1.,min(1.,packedSoil.b*packedSoil.b),soilCover*proximity);
          }
          // Sub-centimetre scan relief should roughen the verge without
          // casting furrow-like highlights in grazing light.
          vec2 slope=mix(swardSlope*.71,soilSlope*.54,soilCover)-furrowAxis*vec2(1.,-1.)*furrow.y*.5+stoneSlope;
          normal=normalize(tbn*vec3(slope*proximity,1.));
        }
        // The small and broad ripples overlap instead of snapping from a
        // completely flat normal to full strength at the relief boundary.
        if (proximity < 1. && vViewPosition.z < 330. && vLandData.w < 0.995 && soilCover < 0.85) {
          float farMix = (1. - smoothstep(surfaceRange, 330., vViewPosition.z)) * (1. - soilCover);
          vec3 farNormal = brokenGrain(normalMap,vMapUv*.24+field.rg*.08,vec3(.5,.5,.94))*2.-1.;
          vec2 farSlope = (farNormal.xy / max(.42, farNormal.z)) * .78 * farMix;
          normal = normalize(mix(tbn * normalize(vec3(farSlope, 1.)), normal, proximity));
        }`,
      )
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= groundOcclusion;',
      );
    if (advanced) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>', fittedPhysics)
        .replace(
          '#include <roughnessmap_fragment>',
          'float roughnessFactor = mix(0.97, 0.72, damp * 0.55 + moisture * 0.25 + rockSkirt * 0.20);',
        )
        .replace(
          '#include <lights_physical_fragment>',
          `#include <lights_physical_fragment>
          float _velvet = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.8) * (1.0 - soilCover) * (1.0 - vLandData.w * 0.82);
          material.specularColor = vec3(0.018 + 0.042 * damp + 0.038 * _velvet * cloudDapple);
          material.specularColorBlended = material.specularColor;
          // Loose earth shades itself, so a low sun or the lamps never turn it into a mirror.
          material.specularF90 = 0.12 + 0.5 * uWet;`,
        );
    }
  };
  ctx.carOcclusion.apply(ground);
  const bounds = route.bounds,
    tile = 128,
    groups = new Map();
  // Recess only the underlying terrain. The road, the shoulders and the banks of
  // the brook have ribbons of their exact shape, independent of grid resolution.
  const recessAt = (x, z, p, dist) => Math.max(0.4 * (1 - THREE.MathUtils.smoothstep(dist, 1.3, 5.4)), route.brook.recess(x, z, p));
  const fine = new THREE.BufferAttribute(terrainIndices(64), 1);
  const outer = new THREE.BufferAttribute(terrainIndices(16), 1);
  const remote = terrainIndices(16, 2);
  for (let x0 = Math.floor((bounds.minX - 215) / tile) * tile; x0 < bounds.maxX + 215; x0 += tile) {
    for (let z0 = Math.floor((bounds.minZ - 210) / tile) * tile; z0 < bounds.maxZ + 210; z0 += tile) {
      yield (x0 - Math.floor((bounds.minX - 215) / tile) * tile) / (bounds.maxX - bounds.minX + 430);
      const centerDistance = route.project(x0 + tile / 2, z0 + tile / 2).offset;
      const cells = centerDistance < 108 ? 64 : 16;
      const pos = [],
        uv = [],
        col = [],
        land = [],
        meadow = [],
        plots = [],
        margins = [];
      for (let j = 0; j <= cells; j++) {
        if (!(j % 8)) yield;
        for (let i = 0; i <= cells; i++) {
          const x = x0 + (i * tile) / cells,
            z = z0 + (j * tile) / cells;
          const p = route.project(x, z),
            dist = pavementDistance(x, z, p, route.length) - p.width / 2;
          const recess = recessAt(x, z, p, dist);
          let y = yards.cutBank(x, z, dist, route.heightAtProjection(x, z, p)) - recess;
          // Two detailed tiles retain the same 2 m edge vertices beside
          // the lane, at every LOD. Flattening those to the 8 m grid cuts
          // across paths and can lift a bank through the middle of steps.
          const fineEdge = dist < 14.5 && p.offset < 34;
          if (cells === 64 && !fineEdge && (i === 0 || i === cells || j === 0 || j === cells)) {
            const ux = Math.floor(x / 8) * 8,
              uz = Math.floor(z / 8) * 8;
            const horizontal = j === 0 || j === cells,
              dx = horizontal ? 8 : 0,
              dz = horizontal ? 0 : 8;
            const t = horizontal ? (x - ux) / 8 : (z - uz) / 8;
            const edgeHeight = (ex, ez) => {
              const q = route.project(ex, ez);
              const edge = pavementDistance(ex, ez, q, route.length) - q.width / 2;
              return yards.cutBank(ex, ez, edge, route.heightAtProjection(ex, ez, q)) - recessAt(ex, ez, q, edge);
            };
            y = THREE.MathUtils.lerp(edgeHeight(ux, uz), edgeHeight(ux + dx, uz + dz), t);
          }
          ctx.skylight.terrain(x, y + recess, z);
          pos.push(x, y, z);
          uv.push(x / 5.3, z / 5.3);
          const wear = terrainColor(ctx, x, z, p, p.offset, land, col, meadow, plots);
          // Irrigated terraces build raised rims from the crop weight.
          // Don't grow a rice-bank across the submerged floor of a pond.
          if (dist > 5.4 && recess > 0) plots[plots.length - 4] = 0;
          margins.push(dist, yards.cottageDistance(x, z), yards.rockDistance(x, z), wear);
        }
      }
      const terrain = geometry(pos, uv, cells === 64 ? fine : outer, col);
      const changes = terrainSteps(pos, cells);
      // The road cuts a narrow bench into the hillside. Retain two-metre
      // samples along the shoulder even across a valley. Each fade ends
      // just inside the strip where terrainIndices keeps that resolution.
      for (let k = 0; k < pos.length / 3; k++) {
        const edge = margins[k * 4];
        changes[k * 3] *= THREE.MathUtils.smoothstep(edge, 6, 12);
        changes[k * 3 + 1] *= THREE.MathUtils.smoothstep(edge, 19, 28);
        changes[k * 3 + 2] *= THREE.MathUtils.smoothstep(edge, 58, 126);
      }
      terrain.setAttribute('levelStep', new THREE.BufferAttribute(changes, 3));
      terrain.setAttribute('fieldPlot', new THREE.Float32BufferAttribute(plots, 4));
      terrain.setAttribute('meadowBase', new THREE.Float32BufferAttribute(meadow, 4));
      terrain.setAttribute('margin', new THREE.Float32BufferAttribute(margins, 4));
      terrain.setAttribute('landData', new THREE.Float32BufferAttribute(land, 4));
      const mesh = new THREE.Mesh(terrain, ground);
      if (cells === 64) {
        mesh.userData.levels = [
          fine,
          new THREE.BufferAttribute(terrainIndices(cells, 2, margins), 1),
          new THREE.BufferAttribute(terrainIndices(cells, 4, margins), 1),
        ];
        route.land.terraceBanks?.(ctx, terrain);
      }
      mesh.castShadow = true; // Back slopes of the cuttings.
      mesh.userData.terrain = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      const key = Math.floor(x0 / 512) + '/' + Math.floor(z0 / 512);
      if (!groups.has(key))
        groups.set(key, { tiles: [], pos: [], uv: [], col: [], land: [], meadow: [], plots: [], margins: [], idx: [] });
      const group = groups.get(key);
      group.tiles.push(mesh);
      const indices = cells === 64 ? mesh.userData.levels[2].array : centerDistance < 230 ? outer.array : remote;
      distantTile(group, indices, changes, pos, uv, col, land, meadow, plots, margins);
    }
  }
  // At long distance sixteen fine tiles share a draw, including the same
  // road cutting profile and the same orthophoto coordinates.
  ctx.groundGroups = [];
  for (const g of groups.values()) {
    yield;
    const geom = geometry(g.pos, g.uv, g.idx, g.col);
    geom.setAttribute('levelStep', new THREE.BufferAttribute(new Float32Array(g.pos.length), 3));
    geom.setAttribute('fieldPlot', new THREE.Float32BufferAttribute(g.plots, 4));
    geom.setAttribute('meadowBase', new THREE.Float32BufferAttribute(g.meadow, 4));
    geom.setAttribute('margin', new THREE.Float32BufferAttribute(g.margins, 4));
    geom.setAttribute('landData', new THREE.Float32BufferAttribute(g.land, 4));
    const coarse = new THREE.Mesh(geom, ground);
    coarse.userData.terrain = true;
    coarse.visible = false;
    root.add(coarse);
    ctx.groundGroups.push({ tiles: g.tiles, coarse, b: geom.boundingSphere });
  }
}

// The timing area extends beyond the clock at both ends so the road remains
// continuous while approaching either gate and after crossing the line.
function continued(route, d) {
  const p = route.sample(d),
    rest = d - p.distance;
  p.x += Math.sin(p.heading) * rest;
  p.z -= Math.cos(p.heading) * rest;
  p.y += p.grade * rest;
  return p;
}

function* strip(ctx, material, start, end, cross, spacing, surface) {
  const { root, route } = ctx;
  const pos = [],
    uv = [],
    colors = [],
    indices = [],
    land = [],
    meadow = [],
    plots = [],
    margins = [],
    roadData = [], roadCondition = [],
    probe = new THREE.Vector4(),
    n = Math.ceil((end - start) / spacing);
  for (let i = 0; i <= n; i++) {
    if (!(i % 32)) yield;
    const d = THREE.MathUtils.lerp(start, end, i / n),
      p = continued(route, d);
    const cs = Math.cos(p.heading),
      sn = Math.sin(p.heading),
      half = p.width * 0.5;
    // Sample the verge on each side so litter follows the actual woods,
    // even where only one bank is forested or a clearing opens up.
    const treeCover = (l) => route.land.habitat(route.character(d), l, p.x + cs * l, p.z + sn * l).cover;
    const left = surface === 'lane' ? treeCover(-half - 5) : 0;
    const right = surface === 'lane' ? treeCover(half + 5) : 0;
    for (let j = 0; j < cross.length; j++) {
      const [lateral, lum, bias] = cross[j];
      const l = lateral(half, d),
        x = p.x + cs * l,
        z = p.z + sn * l;
      let y = p.y + pavementOffset(p, l);
      if (surface === 'lane') {
        if (!j) sampleRoadside(p.x, p.z, probe);
        roadData.push(half, route.character(d), p.drivingLine, probe.x + probe.z);
        roadCondition.push(pavementMoisture(p, l), THREE.MathUtils.lerp(left, right, .5 + l / (2 * half)));
      } else if (Math.abs(l) > half && d >= 0 && d <= route.length) {
        y = fieldMargins(ctx).cutBank(x, z, Math.abs(l) - half, route.heightAt(x, z, p.distance));
      }
      pos.push(x, y + bias, z);
      if (surface === 'verge') {
        uv.push(x / 5.3, z / 5.3);
        terrainColor(ctx, x, z, p, Math.abs(l), land, colors, meadow, plots);
        const marginsAt = fieldMargins(ctx);
        margins.push(Math.abs(l) - half, marginsAt.cottageDistance(x, z), marginsAt.rockDistance(x, z), groundWear(x, z));
      } else {
        uv.push(l / 4, d / 4);
        const mottling = 0.98 + 0.025 * Math.sin(d * 0.24 + l * 0.2) + 0.014 * Math.sin(d * 0.57 + l * 0.1);
        colors.push(lum * mottling, lum * mottling, lum * mottling);
      }
      if (i && j) {
        const a = i * cross.length + j;
        indices.push(a - cross.length - 1, a - cross.length, a - 1, a - cross.length, a, a - 1);
      }
    }
  }
  const geo = geometry(pos, uv, indices, colors);
  if (surface === 'lane') {
    geo.setAttribute('roadData', new THREE.Float32BufferAttribute(roadData, 4));
    geo.setAttribute('roadCondition', new THREE.Float32BufferAttribute(roadCondition, 2));
  }
  if (surface === 'verge') {
    geo.setAttribute('levelStep', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    geo.setAttribute('fieldPlot', new THREE.Float32BufferAttribute(plots, 4));
    geo.setAttribute('meadowBase', new THREE.Float32BufferAttribute(meadow, 4));
    geo.setAttribute('landData', new THREE.Float32BufferAttribute(land, 4));
    geo.setAttribute('margin', new THREE.Float32BufferAttribute(margins, 4));
  }
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.contactRibbon = true;
  mesh.userData.range = 800;
  mesh.userData.road = true;
  mesh.userData.layer = 'road';
  mesh.receiveShadow = true;
  root.add(mesh);
}

// The course of the road, drawn in metres `m` across and along the lane. Both
// kinds hand the same terms on to the water, roughness and relief below them.
const tarmacCourse = ({ centreLine, sideLine, tint, doubleYellow, solidEdges }) => `
  vec3 grain=texture2D(map,baseUv).rgb;
  vec3 coarse=texture2D(map,vec2(-baseUv.y,baseUv.x)*.69+.42).rgb;
  vec3 pavement=mix(grain,coarse,.14+.42*macro.g)*${tint};
  // Each longitudinal cell can contain a slanted saw-cut or a weathered
  // asphalt repair of a different width/length. Discard some entire cells.
  float id=floor((m.y+9.)/18.);
  vec4 job=texture2D(roadMixMap,vec2(id*.137+.38,id*.319+.41)).rgba;
  vec2 centre=vec2((job.r-.5)*6.3,id*18.-9.+6.+job.b*5.);
  vec2 local=m-centre;
  local.x+=local.y*(job.g-.53)*.35;
  vec2 shell=abs(local)-vec2(.48+1.19*job.b,1.0+3.35*job.r);
  float edge=max(shell.x,shell.y)+(fine.g-.5)*.11;
  float pixel=max(fwidth(m.x),fwidth(m.y));
  float repair=(1.-smoothstep(-.019-pixel*.35,.027+pixel*.35,edge))*smoothstep(.59,.69,job.g);
  vec3 overlay=coarse*mix(vec3(.49,.52,.55),vec3(.77,.78,.78),fine.b);
  pavement=mix(pavement,overlay,repair*.85);
  float joint=(1.-smoothstep(.012,.045,abs(edge)))*smoothstep(.57,.67,job.g);
  pavement*=1.-joint*.43;
  // Local fracture fans are masked into the course, so a scan's long
  // crack cannot repeat uninterrupted as a road marking.
  float age=smoothstep(.41,.72,macro.g*.6+fine.r*.27+job.r*.18);
  float fissure=0.;
  // Without a kerb to hold it the outer half metre crazes first.
  age=max(age,.95*(1.-smoothstep(.35,1.25,vRoadData.x-abs(m.x)+(macro.g-.5)*1.1)));
  age *= .36 + .64 * edgeWear;
  if(repair < .99 && age > .001){
    vec2 damagedUv=vec2(m.x*.31+macro.r*.67+job.r,m.y*.29+macro.b*.38);
    vec3 fractures=texture2D(wornMap,damagedUv).rgb;
    fissure=(1.-smoothstep(.015,.065,dot(fractures,vec3(.27,.62,.11))));
    pavement*=1.-fissure*age*(1.-repair)*.71;
  }
  float woodland=smoothstep(.12,.78,vWoodland);
  // Regular traffic polishes two pairs of paths. Rally tyres also cut
  // across them near an apex, leaving a narrower, darker sweep.
  float lane=abs(abs(m.x)-vRoadData.x*.48);
  float traffic=exp(-pow((lane-.72)/.34,2.));
  float rubber=exp(-pow((abs(m.x-vRoadData.z)-.75)/.25,2.));
  float bend=smoothstep(.20,.94,abs(vRoadData.z));
  float track=max(traffic*.73,rubber*bend);
  pavement*=1.03-.16*traffic*(.36+.64*macro.r)-rubber*bend*(.12+.10*fine.b);
  float into=vRoadData.x-abs(m.x);
  float margin=.04+.23*macro.b+.25*fine.g+.21*woodland*macro.r;
  // The edge of old tarmac is never a ruled line. Verge soil washes
  // across it in long tongues and the lip crumbles away in bites.
  vec3 ragged=texture2D(roadMixMap,vec2(m.y*.0093+.31,m.x*.021)).rgb;
  margin+=smoothstep(.46,.78,ragged.g)*(.35+.75*fine.b)+smoothstep(.62,.8,fine.r)*.3
    +.07*sin(m.y*1.9+ragged.r*14.);
  margin *= edgeWear;
  float stone=1.-smoothstep(margin-.11,margin+.06,into+(grain.g-.12)*.26);
  if(stone > .001){
    vec3 grit=texture2D(sandMap,baseUv*2.7).rgb;
    vec3 fall=texture2D(litterMap,vRoadWorld.xz*.73).rgb;
    pavement=mix(pavement,mix(grit*.90,fall*.83,woodland*.90),stone*.90);
  }
  // Mineral aggregate breaks through the thin paint film. The same
  // sun, cast shadows, repairs and fissures now apply across the stripe.
  float centreSection=${centreLine};
  float sideSection=${sideLine};
  float stripeAA=max(fwidth(m.x)*.56,.002);
  float longAA=max(fwidth(m.y)*.55,.009);
  float phase=mod(m.y+26.,12.3);
  float irregular=(fine.r-.5)*.024+(grain.r-.12)*.018;
  float across=${doubleYellow ? 'abs(abs(m.x+irregular)-.116)' : 'abs(m.x+irregular)'};
  float middle=(1.-smoothstep(.055-stripeAA,.055+stripeAA,across))*centreSection;
  float side=(1.-smoothstep(.045-stripeAA,.045+stripeAA,abs(into-.34+irregular)))*sideSection;
  float dCentre=abs(mod(phase-1.45+6.15,12.3)-6.15);
  float dSide=abs(mod(phase-4.05+6.15,12.3)-6.15);
  // Let broken lines approach their average coverage at grazing angles.
  float farPaint=smoothstep(1.,5.,longAA);
  float mask=middle*${doubleYellow ? '1.' : 'mix(1.-smoothstep(1.45-longAA,1.45+longAA,dCentre),.236,farPaint)'}
            +side*${solidEdges ? '1.' : 'mix(1.-smoothstep(4.05-longAA,4.05+longAA,dSide),.659,farPaint)'};
  vec3 aggregate=texture2D(map,vec2(m.x*.88,m.y*.90)+macro.br*.24).rgb;
  float mineral=dot(aggregate,vec3(.27,.62,.11));
  float wear=clamp(.97-.31*edgeWear+(fine.g-.5)*.57+(macro.r-.5)*.34, .27,.96);
  float flecks=smoothstep(.012,.091,mineral);
  float paint=clamp(mask,0.,1.)*(1.-stone)*wear*(.35+.65*flecks)*(1.-repair*.93)*(1.-fissure*age*.89);
  vec3 pigment=${doubleYellow ? 'mix(vec3(.69,.66,.58),vec3(.93,.51,.023),step(side,middle))' : 'vec3(.65,.63,.54)'};
  pavement=mix(pavement,pigment*(.78+mineral*.8),paint);`;

// Traffic packs two pale tracks and throws the loose stone to the crown and
// the verges. Grass survives on the crown where nobody cuts the bend.
const gravelCourse = ({ dust, shadedDust, stone, fines = .2, crownGrass = .7 }) => `
  vec3 grain=texture2D(map,baseUv*2.3).rgb;
  vec3 coarse=texture2D(map,vec2(-baseUv.y,baseUv.x)*1.4+.42).rgb;
  float bend=smoothstep(.20,.94,abs(vRoadData.z));
  float wander=(macro.g-.5)*.7+.16*sin(m.y*.11);
  float traffic=exp(-pow((abs(m.x-wander)-.86)/.44,2.));
  float rubber=exp(-pow((abs(m.x-vRoadData.z*1.15)-.75)/.42,2.));
  float track=clamp(max(traffic*(1.-.45*bend),rubber*bend)*(.72+.6*macro.r),0.,1.);
  float woodland=smoothstep(.12,.78,vWoodland);
  float into=vRoadData.x-abs(m.x);
  vec3 stones=mix(grain,coarse,smoothstep(.35,.65,fine.g));
  float pebble=dot(stones,vec3(.3,.58,.12));
  vec3 dust=mix(${dust},${shadedDust},woodland*.8)*(.82+.36*macro.b);
  vec3 pavement=mix(stones*${stone}*(.62+2.4*pebble),dust*(.84+1.1*pebble),.22+.66*track)*(.89+.31*track);
  // Stone swept off the tracks lies in long windrows.
  float windrow=(1.-track)*smoothstep(.42,.7,fine.r*.55+macro.r*.5);
  pavement*=1.+windrow*.5*(pebble-.10)*9.;
  float hole=smoothstep(.66,.79,texture2D(roadMixMap,m*vec2(.17,.11)+.23).g+.10*track-.06);
  pavement*=1.-.34*hole;
  float crown=(1.-smoothstep(.12,.42,abs(m.x-wander)+(fine.b-.5)*.5))*(1.-bend)*smoothstep(.47,.62,macro.g+.12*fine.r);
  vec3 fall=texture2D(litterMap,vRoadWorld.xz*.73).rgb;
  vec3 tuft=mix(vec3(.105,.125,.040),fall*.8,woodland*.6)*(.55+1.1*fine.b);
  vec3 ragged=texture2D(roadMixMap,vec2(m.y*.0093+.31,m.x*.021)).rgb;
  float margin=.16+.42*macro.b+smoothstep(.42,.78,ragged.g)*(.35+.75*fine.b)+.08*sin(m.y*1.9+ragged.r*14.);
  float stone=1.-smoothstep(margin-.25,margin+.12,into+(grain.g-.12)*.5);
  vec3 grit=texture2D(sandMap,baseUv*2.7).rgb;
  // The finest local soil coats the loose aggregate and settles in ruts.
  pavement=mix(pavement,dust*(.7+2.6*pebble)*(.88+.25*track),${fines.toFixed(2)});
  pavement=mix(pavement,tuft,crown*${crownGrass.toFixed(2)});
  pavement=mix(pavement,mix(grit*1.15,fall*.83,woodland*.90),stone*.6);
  float repair=0.,joint=0.,fissure=0.,age=0.;`;

export function buildRoad(ctx) {
  return finishSteps(buildRoadSteps(ctx));
}

export function* buildRoadSteps(ctx) {
  const { route, texture } = ctx;
  const loose = ctx.stage.surface === 'Gravel';
  const normal = texture(loose ? 'geology/soil-relief' : 'geology/asphalt-relief');
  normal.colorSpace = THREE.NoColorSpace;
  const road = new THREE.MeshStandardMaterial({
    map: texture(loose ? 'gravel_road' : 'geology/road-base'),
    normalMap: normal,
    roughness: 0.92,
    metalness: 0,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const macro = texture('geology/terrain-variation');
  macro.colorSpace = THREE.NoColorSpace;
  const dirt = texture('geology/sand-grit'),
    leaves = texture('forest_floor');
  const cracked = loose ? null : texture('asphalt_02');
  const advanced = Boolean(ctx.caps?.advanced);
  road.onBeforeCompile = (shader) => {
    shader.uniforms.surfaceRange = ctx.surfaceReliefRange;
    shader.uniforms.uWindTime = ctx.windTime;
    shader.uniforms.wornMap = { value: cracked };
    shader.uniforms.sandMap = { value: dirt };
    shader.uniforms.litterMap = { value: leaves };
    shader.uniforms.roadMixMap = { value: macro };
    shader.uniforms.roadsideAtlas = { value: ctx.roadsideReflections };
    shader.uniforms.uAir = weather.air;
    shader.uniforms.uRain = weather.rain;
    shader.uniforms.mirror = ctx.mirror;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 roadData; attribute vec2 roadCondition; varying vec4 vRoadData; varying float vWet, vWoodland; varying vec3 vRoadWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadData=roadData; vWet=roadCondition.x; vWoodland=roadCondition.y; vRoadWorld=(modelMatrix*vec4(position,1.)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
#define STAGE_LANE
uniform float surfaceRange, uWindTime, mirror, uRain; uniform sampler2D wornMap,sandMap,litterMap,roadMixMap; varying vec4 vRoadData; varying float vWet, vWoodland; varying vec3 vRoadWorld;
${looseStones}
        // Rings from single drops: one drop per cell, each on its own clock.
        vec2 rainRipple(vec2 p, float time) {
          vec2 cell=floor(p), slope=vec2(0.);
          for(int k=0;k<2;k++){
            vec2 id=cell+float(k)*vec2(37.,17.);
            vec3 r=fract(sin(vec3(dot(id,vec2(127.1,311.7)),dot(id,vec2(269.5,183.3)),dot(id,vec2(419.2,371.9))))*43758.5453);
            float age=fract(time*(.9+r.z*.5)+r.x*7.);
            vec2 d=p-cell-.3-.4*r.xy; float l=length(d), ring=l-age*.55;
            slope+=d/max(l,.02)*sin(ring*42.)*exp(-ring*ring*260.)*(1.-age)*(1.-age);
            p=p*1.37+.5; cell=floor(p);
          }
          return slope;
        }`,
      )
      .replace('#include <envmap_physical_pars_fragment>', roadsideEnvironment(
        'vec3(floor(vRoadData.w),min(floor(vRoadData.w)+1.,15.),fract(vRoadData.w))', 'vWet > .035 || uWet > .1',
      ))
      .replace(
        '#include <map_fragment>',
        `
        vec2 m=vMapUv*4.;
        vec3 macro=texture2D(roadMixMap,vec2(m.x*.023,m.y*.016)).rgb;
        vec3 fine=texture2D(roadMixMap,vec2(m.x*.39,m.y*.22)+macro.gr*.24).rgb;
        vec2 baseUv=vec2(m.x*.32,m.y*.32)+macro.br*.17;
        ${advanced ? `
        if (vViewPosition.z < 22.0) {
          vec3 _vRay = normalize(vViewPosition);
          float _h0 = texture2D(normalMap, baseUv).b - 0.5;
          float _pAmt = 0.012 * (1.0 - smoothstep(6.0, 22.0, vViewPosition.z));
          vec2 _uv1 = baseUv + _vRay.xy * (_h0 * _pAmt);
          float _h1 = texture2D(normalMap, _uv1).b - 0.5;
          baseUv = baseUv + _vRay.xy * ((_h0 + _h1) * 0.5 * _pAmt);
        }` : ''}
        float edgeWear=${(route.land.road.edgeWear ?? 1).toFixed(2)};
        ${(loose ? gravelCourse : tarmacCourse)(route.land.road)}
        // The lip has broken away in bites, down to the bed the verge carries under it.
        vec3 broken=texture2D(roadMixMap,vec2(m.y*.057+.13,m.x*.031+.4)).rgb;
        float bite=.38*smoothstep(.46,.78,ragged.g)+.30*smoothstep(.46,.72,broken.g)+.09*smoothstep(.35,.75,fine.g)+.35*(grain.g-.12)-.02;
        bite*=edgeWear;
        if(into<bite) discard;
        ${loose ? '' : 'pavement*=1.-.45*(1.-smoothstep(.0,.07,into-bite));'}
        float closeUp=1.-smoothstep(12.,26.,vViewPosition.z);
        vec2 stoneSlope=vec2(0.);
        if(closeUp>0.) scatterStones(m,${loose ? '.05+.6*(1.-track)*(.35+.65*smoothstep(.36,.62,fine.r*.55+macro.r*.5))*(1.-crown)' : '.5*smoothstep(.5,1.,stone)'},closeUp,pavement,stoneSlope);
        // Rain runs along the wheel tracks and stands in the hollows.
        float water=max(vWet,uWet*(.62+.62*(macro.g-.3)+.22*track+.16*smoothstep(1.4,.2,into)));
        ${loose ? 'water=max(water*.8,hole*(.55*vWet+uWet*1.1));' : ''}
        float damp=smoothstep(.035,.57,water*(.78+.56*macro.g)+(fine.g-.52)*.40);
        damp*=smoothstep(.01,.18,water);
        float film=smoothstep(.41,.80,water+(macro.g-.5)*.49+(fine.r-.50)*.38)
                  *(.60+.40*(1.-track));
        // In dry weather the shaded hollows stay damp, but hold no open water.
        film*=mix(.3,1.,max(uSnow,smoothstep(0.,.25,uWet)));
        pavement*=1.-.39*damp-.12*film;
        diffuseColor.rgb*=pavement;
        // Aggregate normals and roughness come from the same registered scan.
        vec3 roadRelief=texture2D(normalMap,baseUv${loose ? '*2.3' : ''}).rgb;
        float polished=track*(.38+.62*macro.r)*(1.-stone);
        float roughRoad=${loose ? '.97-.09*polished' : `clamp(.60+.37*roadRelief.b*roadRelief.b-.16*polished-.085*repair
          +.09*stone+.06*joint+.04*fissure*age,.60,.99)`};
        roughRoad=mix(roughRoad,.68,joint*.40);
        roughRoad=mix(roughRoad,${loose ? '.68' : '.46'},damp*.74);
        roughRoad=mix(roughRoad,.09+.09*fine.b,film*.92);
        // With the reflection pass running, standing water mirrors the
        // screen instead of the sky probe. Alpha above one tells that pass
        // how much.
        float mirrored=mirror*clamp(.9*film+.24*damp,0.,1.)*(1.-stone);`,
      )
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular*=1.-mirrored;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a=1.+mirrored;')
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor=roughRoad;',
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        float _sparkle = smoothstep(0.76, 0.96, roadRelief.b) * (1.0 - film) * (1.0 - damp * 0.7);
        float _f0 = mix(0.036 + 0.030 * _sparkle, 0.072, max(film, damp * 0.38));
        material.specularColor = vec3(_f0);
        material.specularColorBlended = vec3(_f0);
        material.specularF90 = mix(${loose ? '.15' : '.4'}, 1., max(film, damp * ${loose ? '.25' : '.6'}));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 gritSlope=(roadRelief.rg*2.-1.)*(${loose ? '1.5-.7*track' : '2.80-.75*polished-1.10*repair'})+stoneSlope;
        ${loose ? `// The wheels have pressed two shallow ruts.
        gritSlope.x-=.07*traffic*(abs(m.x-wander)-.86)/.097*sign(m.x-wander);` : ''}
        ${advanced ? `
        if (film > 0.05) {
          float _rWave = sin(vRoadWorld.x * 7.3 + vRoadWorld.z * 5.1 + uWindTime * 2.4) * 0.028 * film;
          gritSlope += vec2(_rWave, cos(vRoadWorld.z * 8.1 - uWindTime * 2.0) * 0.025 * film);
          if (uRain > 0. && vViewPosition.z < 26.) gritSlope += rainRipple(vRoadWorld.xz * 4.6, uWindTime) * film * .8 * (1. - vViewPosition.z / 26.);
        }` : ''}
        float proximity=1.-smoothstep(surfaceRange*.55,surfaceRange*1.4,vViewPosition.z);
        normal=normalize(tbn*vec3(gritSlope*proximity*(1.-.70*film),1.));`,
      );
  };
  ctx.carOcclusion.apply(road);
  const fractions = [-1, -0.9, -0.65, -0.42, -0.14, 0, 0.14, 0.42, 0.65, 0.9, 1];
  const brightness = [0.83, 0.97, 0.94, 0.95, 0.97, 0.98, 0.97, 0.95, 0.94, 0.97, 0.83];
  // Split long ribbons so the GPU can cull distant sectors on hairpins.
  for (let a = -runoutLength; a < route.length + runoutLength; a += 185) {
    yield .82 * Math.max(0, a) / route.length;
    const b = Math.min(a + 185, route.length + runoutLength);
    yield* strip(
      ctx,
      road,
      a,
      b,
      fractions.map((f, i) => [(h) => h * f, brightness[i], 0.05]),
      1.7,
      'lane',
    );
    for (const sign of [-1, 1]) {
      const edge = (d) => 0.44 + 0.92 * noise(d * 0.08, sign * 3, 24) + 0.2 * noise(d * 0.51, sign * 3, 49);
      yield* strip(
        ctx,
        ctx.groundMaterial,
        a,
        b,
        [
          [(h, d) => sign * (h + edge(d) + 5.7), 1, -0.035],
          [(h, d) => sign * (h + edge(d) + 3.8), 1, 0.025],
          [(h, d) => sign * (h + edge(d) + 2.3), 1, 0.025],
          [(h, d) => sign * (h + edge(d) + 1.2), 1, 0.025],
          [(h, d) => sign * (h + edge(d) + 0.55), 1, 0.028],
          [(h, d) => sign * (h + edge(d)), 1, 0.03],
          [(h) => sign * (h + 0.12), 1, 0.034],
          [(h) => sign * (h - 0.2), 1, 0.022],
          // The bed that shows where the lip of the road has broken off.
          [(h) => sign * (h - 1), 1, 0.004],
        ].sort((u, v) => u[0](3, 0) - v[0](3, 0)),
        1.3,
        'verge',
      );
    }
  }
  yield* placeRoadDebrisSteps(ctx);
}
