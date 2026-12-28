import * as THREE from 'three';
import { crowns, pageSizes } from './crown-atlas.js';
import { stillDither, treeLodShader } from './trees.js';
import { ditherPhase } from '../daylight.js';
import { cutLeaves, fadePlants, leafSeed, plantNoise, thinLeafLighting } from './lighting.js';
import { treeWind } from './wind.js';
import { views } from './tree-views.js';
import { projectedCrown } from './tree-projection.js';

const northern = { crowns, pageSizes, columns: 6, rows: 4, folder: 'flora/', views };

const cropping = ({ crowns, pageSizes }) => crowns.map(([name, page, x, y, w, h]) => {
  const [width, height] = pageSizes[page];
  // The signs identify photographed crowns and needles without another
  // vertex attribute or assumptions about the order of the atlas pages.
  const scanned = !name.startsWith('flora/'), needle = /pine|spruce|fir|cypress/i.test(name);
  return new THREE.Vector4(x / width, y / height, (scanned ? -w : w) / width, (needle ? -h : h) / height);
});

// A camera-facing crown has no physical yaw. Store species and whether it
// has a near mesh in that component of the existing instanced transform.
function atlasUV(shader, ctx, rects, shadow = false) {
  const count = rects.length;
  shader.uniforms.crownRects = { value: rects };
  shader.uniforms.windTime = ctx.windTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      uniform vec4 crownRects[${count}];
      ${treeWind}
      // An isolated far tree can grow into the clearing on one side. The
      // displacement stays in world space as the view turns or reverses.
      vec2 crownGrowth(vec2 root,float y,float w,float x,vec2 right) {
        vec2 grain=fract(root*vec2(.75488,.56984)+root.yx*.1283)*2.-1.;
        return grain*(w*.16*y*y) + right*(dot(grain,right)*abs(x)*w*.24*smoothstep(.24,.72,y));
      }`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>
      float yaw=atan(instanceMatrix[2].x,instanceMatrix[2].z);
      float variant=mod(floor(yaw*${(count / Math.PI).toFixed(9)}+.5)+${2 * count}.,${2 * count}.);
      int species=int(mod(variant,${count}.));
      vec4 rect=crownRects[species];
      vec2 root=(modelMatrix*instanceMatrix)[3].xz;
      float mirror=variant<${count}. && fract(dot(root,vec2(.313,.179)))>.5 ? -1.:1.;
      vec2 crownTexel=vec2(.5+mirror*(uv.x-.5),uv.y);
      vMapUv=rect.xy+crownTexel*abs(rect.zw);`);
  if (shadow) treeLodShader(shader, ctx.shadowEye, true, `variant>=${count}.`, stillDither);
  else leafSeed(shader, 'rect.w<0.');
}

function canopyMaterial(ctx, { columns, rows, folder }, rects, page, sunDirection) {
  const count = rects.length;
  const mat = new THREE.MeshLambertMaterial({
    map: ctx.texture(folder + 'crowns-' + page, true),
    alphaTest: 0.34, alphaToCoverage: true, side: THREE.DoubleSide,
  });
  mat.defines = { STAGE_CROWN: '' };
  const normals = ctx.texture(folder + 'crown-normals', true);
  normals.colorSpace = THREE.NoColorSpace;
  mat.userData.layer = 'crowns';
  mat.userData.cellSize = 144;
  mat.userData.canopyCard = true;
  const varyings = 'varying vec3 crownFacing; varying vec2 crownType; varying vec4 crownUV;';
  mat.onBeforeCompile = (shader) => {
    atlasUV(shader, ctx, rects);
    fadePlants(shader, ctx, 'plantRange.x');
    shader.uniforms.crownNormals = { value: normals };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + varyings)
      .replace('#include <defaultnormal_vertex>', `
        vec3 origin=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
        vec2 front=normalize(cameraPosition.xz-origin.xz+vec2(.000001));
        vec2 right=vec2(front.y,-front.x);
        float width=length(instanceMatrix[0].xyz), height=length(instanceMatrix[1].xyz);
        float index=float(species);
        vec2 tile=vec2(mod(index,${columns}.),${rows - 1}.-floor(index/${columns}.));
        crownUV=vec4(crownTexel,(tile+(vec2(2.)+crownTexel*188.)/192.)/vec2(${columns}.,${rows}.));
        crownType=vec2(rect.w<0. ? .62:1., rect.z<0. ? 1.:0.);
        crownFacing=vec3(front,mirror);
        vec2 shape=vec2(position.x*1.88,(position.y-.60)*1.66);
        float shell=sqrt(max(0.,1.-dot(shape,shape)));
        vec3 shellN=normalize(vec3(right.x*shape.x+front.x*shell,shape.y+.14,right.y*shape.x+front.y*shell));
        vec3 transformedNormal=mat3(viewMatrix)*shellN;
        float volume=width*.34*shell*smoothstep(.12,.36,position.y);
        vec2 displaced=right*(position.x*width)+front*volume+treeSway(origin.xz,position.y*height);
        if(variant<${count}.)displaced+=crownGrowth(origin.xz,position.y,width,position.x,right);
        vec3 crownWorld=origin+vec3(displaced.x,position.y*height,displaced.y);`)
      .replace('#include <project_vertex>',
        'vec4 mvPosition=viewMatrix*vec4(crownWorld,1.); gl_Position=projectionMatrix*mvPosition;')
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(crownWorld,1.);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + varyings + '\nuniform sampler2D crownNormals;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        vec3 localLeaf=texture2D(crownNormals,crownUV.zw).xyz*2.-1.;
        vec2 crownRight=vec2(crownFacing.y,-crownFacing.x);
        vec2 lateral=crownRight*localLeaf.x*crownFacing.z+crownFacing.xy*localLeaf.z;
        normal=normalize(mat3(viewMatrix)*vec3(lateral.x,localLeaf.y,lateral.y));`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float sourceFill=1.02-.22*(crownUV.x-.5)+.25*(crownUV.y-.5);
        diffuseColor.rgb*=mix(1.,1.19/sourceFill,crownType.y);`);
    thinLeafLighting(shader, .68, 'crownType.x', .48, folder === 'flora/' ? 'vLeafSeed' : '-1.');
    cutLeaves(shader);
  };
  mat.customProgramCacheKey = () => 'canopy-atlas-' + count;
  const depth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: 0.36, side: THREE.DoubleSide,
  });
  depth.onBeforeCompile = (shader) => {
    atlasUV(shader, ctx, rects, true);
    shader.uniforms.stageSunDirection = { value: sunDirection };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 stageSunDirection;')
      .replace('#include <project_vertex>', `
        vec3 origin=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
        vec2 front=normalize(stageSunDirection.xz+vec2(.000001)),right=vec2(front.y,-front.x);
        float w=length(instanceMatrix[0].xyz),h=length(instanceMatrix[1].xyz);
        vec2 horizontal=right*position.x*w+treeSway(origin.xz,position.y*h);
        if(variant<${count}.)horizontal+=crownGrowth(origin.xz,position.y,w,position.x,right);
        vec3 placed=origin+vec3(horizontal.x,h*position.y,horizontal.y);
        vec4 mvPosition=viewMatrix*vec4(placed,1.); gl_Position=projectionMatrix*mvPosition; if(vTreeLod<=0.001)gl_Position=vec4(2.,2.,2.,1.);`);
  };
  depth.customProgramCacheKey = () => 'sun-canopy-atlas-' + count;
  mat.userData.treeDepth = depth;
  return mat;
}

// Two triangles per tree beyond the lit, wind-bent crowns. This pass needs
// only the colour atlas. It has no normal map, depth pass or shadow caster.
// The unused depth scale of a flat card records whether it backs a nearer
// crown, so both kinds can share a single draw for each page on a hillside.
function skylineMaterial(ctx, map, rects, atlas) {
  const count = rects.length;
  const mat = new THREE.MeshLambertMaterial({
    map, alphaTest: .23, alphaToCoverage: true, side: THREE.DoubleSide,
  });
  mat.userData.layer = 'skyline';
  mat.userData.canopyCard = true;
  mat.defines = { STAGE_CROWN: '' };
  mat.onBeforeCompile = (shader) => {
    atlasUV(shader, ctx, rects);
    shader.uniforms.skylineRange = ctx.skylineRange;
    shader.uniforms.fadePhase = ditherPhase;
    const varying = 'varying vec2 vCanopyFade; varying vec2 vCrownUV;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec2 skylineRange;
        ${varying}`)
      .replace('#include <defaultnormal_vertex>', `
        vec3 origin=(modelMatrix*instanceMatrix)[3].xyz;
        vec2 front=normalize(cameraPosition.xz-origin.xz+vec2(.000001));
        vec2 right=vec2(front.y,-front.x);
        float width=length(instanceMatrix[0].xyz), height=length(instanceMatrix[1].xyz);
        vec2 displaced=right*(position.x*width);
        float metres=length(origin.xz-cameraPosition.xz);
        bool paired=length(instanceMatrix[2].xyz)<.75*width;
        // Match the crown tips during their fade. Skip hidden cards, roots
        // and trees whose movement is already smaller than a pixel.
        if (paired && position.y>.5 && height>.016*metres &&
            metres>.72*skylineRange.y && metres<1.32*skylineRange.y)
          displaced+=treeSway(root,height)*(1.-smoothstep(1.,1.32,metres/skylineRange.y));
        if(variant<${count}.)displaced+=crownGrowth(origin.xz,position.y,width,position.x,right);
        vec3 crownWorld=origin+vec3(displaced.x,position.y*height,displaced.y);
        vec2 face=front*.46+right*position.x;
        vec3 transformedNormal=mat3(viewMatrix)*normalize(vec3(face.x,.18+.7*position.y,face.y));
        vCrownUV=crownTexel;
        // The visibility bake must also see the fallback at shorter ranges.
        vCanopyFade.x=paired && skylineRange.y>0. ? smoothstep(.72,1.,metres/skylineRange.y) : 1.;
        vCanopyFade.y=smoothstep(.78,1.,metres/skylineRange.x);`)
      .replace('#include <project_vertex>', `
        vec4 mvPosition=viewMatrix*vec4(crownWorld,1.);
        gl_Position=projectionMatrix*mvPosition;
        if(vCanopyFade.x<=.001 || vCanopyFade.y>=.999)gl_Position=vec4(2.,2.,2.,1.);`)
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(crownWorld,1.);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float fadePhase; ' + varying)
      .replace('#include <map_fragment>', `
        // Keep the crown out of neighbouring atlas tiles at extreme minification.
        vec2 footprint=fwidth(vMapUv*vec2(textureSize(map,0)));
        float mip=clamp(log2(max(.01,max(footprint.x,footprint.y)))-.32,0.,5.);
        vec4 crown=textureLod(map,vMapUv,mip);
        diffuseColor*=crown;
        diffuseColor.rgb*=.79+.31*vCrownUV.y;
        float dither=${plantNoise};
        if(dither>=vCanopyFade.x || dither<vCanopyFade.y)discard;`);
    thinLeafLighting(shader, .44, '1.', .61, atlas === northern ? 'vLeafSeed' : '-1.');
  };
  mat.customProgramCacheKey = () => 'skyline-atlas-' + count;
  return mat;
}

export function canopyCards(ctx, sunDirection) {
  const slots = new Map();
  for (const atlas of [northern, ctx.route.land.flora?.atlas]) {
    if (!atlas) continue;
    const rects = cropping(atlas), count = rects.length;
    const materials = atlas.pageSizes.map((_, page) => canopyMaterial(ctx, atlas, rects, page, sunDirection));
    const turned = materials.map(mat => {
      // Some stages only use one of the two colour materials on a given
      // page. Either one can release their shared depth material.
      let depth = mat.userData.treeDepth, projection;
      const release = () => { depth?.dispose(); depth = null; };
      mat.addEventListener('dispose', release);
      return () => {
        if (!projection) {
          projection = projectedCrown(ctx, atlas, depth);
          projection.addEventListener('dispose', release);
        }
        return projection;
      };
    });
    const flat = materials.map(({ map }) => skylineMaterial(ctx, map, rects, atlas));
    atlas.crowns.forEach(([name, page], i) => slots.set(name, {
      material: materials[page], projection: turned[page], flat: flat[page], i, count,
    }));
  }
  const plane = new THREE.PlaneGeometry(1, 1, 3, 4).translate(0, 0.5, 0);
  const skyline = new THREE.PlaneGeometry(1, 1).translate(0, .5, 0);
  // Camera-facing projections can grow beyond the unit square as the
  // view turns. Include the broadest profile and its wind displacement
  // in the bounds used by the road bake and by Three at the frustum edge.
  for (const card of [plane, skyline]) {
    card.computeBoundingSphere();
    card.boundingSphere.radius = 1.04;
  }
  skyline.userData.skyline = true;
  const tint = new THREE.Color();
  return (kind, x, y, z, h, w, color, paired, far = false) => {
    const { material, projection, flat, i, count } = slots.get(kind);
    const yaw = (i + (paired ? count : 0)) * Math.PI / count;
    tint.set(color);
    if (!paired && (kind === 'flora/spruce-0' || kind === 'flora/spruce-1')) tint.multiplyScalar(1.25);
    if (!far) ctx.instance(plane, paired ? projection() : material, x, y, z, w, h, w, yaw, tint);
    // The recognisable outlines of pollarded olives sit below the
    // normal canopy threshold throughout the southern groves.
    if (far || h >= 4.8 || (h >= 3.4 && kind.startsWith('flora/olive-')))
      ctx.instance(skyline, flat, x, y, z, w, h, far ? w : .5 * w, yaw, tint);
  };
}
