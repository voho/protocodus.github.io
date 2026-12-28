import * as THREE from 'three';
import { treeLodShader } from './trees.js';
import { cutLeaves, fadePlants, thinLeafLighting } from './lighting.js';
import { treeWind } from './wind.js';

// Each view was drawn from the actual mesh without sunlight or sky. Interpolate
// two neighbouring angles around the planted tree, including across north.
// Keep the original shadow material and its own atlas coordinates.
export function projectedCrown(ctx, { folder, views, crowns }, depth) {
  const shape = ctx.texture(folder + 'tree-shape', true);
  const viewsMap = ctx.texture(folder + 'tree-views', true);
  shape.colorSpace = THREE.NoColorSpace;
  const mat = new THREE.MeshLambertMaterial({
    // Three copies this map to customDepthMaterial for every shadow draw.
    // The colour pass reads its own eight-angle texture instead.
    map: depth.map,
    alphaTest: .34, alphaToCoverage: true, side: THREE.DoubleSide,
  });
  mat.defines = { STAGE_CROWN: '', PROJECTED_TREE: '' };
  Object.assign(mat.userData, { layer: 'crowns', cellSize: 144, canopyCard: true, treeDepth: depth });
  const { columns, rows, views: count, border, tile, spans } = views;
  const names = Object.keys(spans);
  const frames = crowns.map(([key]) => new THREE.Vector3(
    names.indexOf(key) * count, spans[key] ?? 1, /pine|spruce|cypress/i.test(key) ? .57 : 1,
  ));
  const varying = `
    varying vec4 vTreeTiles, vTreeTurns;
    varying vec4 vTreeView;
    varying vec3 vTreeFacing;
    varying vec2 vTreeUV;
    const vec2 treeGrid=vec2(${columns}.,${rows}.);
    const float treeBorder=${border}./${tile}.;
    const vec2 treeSpan=(1.-2.*treeBorder)/treeGrid;`;
  mat.onBeforeCompile = shader => {
    treeLodShader(shader, ctx.eye, true);
    fadePlants(shader, ctx, 'plantRange.x');
    shader.uniforms.treeShape = { value: shape };
    shader.uniforms.treeViews = { value: viewsMap };
    shader.uniforms.treeFrames = { value: frames };
    shader.uniforms.windTime = ctx.windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${varying}
        ${treeWind}
        uniform vec3 treeFrames[${frames.length}];
        vec2 treeTile(float index){
          vec2 pos=vec2(mod(index,treeGrid.x),treeGrid.y-1.-floor(index/treeGrid.x));
          return (pos+treeBorder)/treeGrid;
        }`)
      .replace('#include <defaultnormal_vertex>', `
        vec3 root=(modelMatrix*instanceMatrix)[3].xyz;
        float code=atan(instanceMatrix[2].x,instanceMatrix[2].z);
        int species=int(mod(floor(code*${(frames.length / Math.PI).toFixed(9)}+.5),${frames.length}.));
        vec3 frame=treeFrames[species];
        float width=length(instanceMatrix[0].xyz)*frame.y;
        float height=length(instanceMatrix[1].xyz);
        root.y+=.008*height;
        vec2 front=normalize(cameraPosition.xz-root.xz+vec2(.000001)), right=vec2(front.y,-front.x);
        float metres=max(1.,length(cameraPosition.xz-root.xz));
        // Same turn as treeYaw in trees.js.
        float heading=atan(front.x,front.y)-dot(root.xz,vec2(.37,.51));
        const float turn=6.28318530718/${count}.;
        float sector=mod(heading/turn,${count}.), blend=fract(sector);
        vTreeTiles=vec4(treeTile(frame.x+floor(sector)),treeTile(frame.x+mod(floor(sector)+1.,${count}.)));
        vec2 delta=vec2(blend,blend-1.)*turn;
        vTreeTurns=vec4(cos(delta),sin(delta));
        vTreeFacing=vec3(front,frame.z);
        vTreeView=vec4(smoothstep(0.,1.,blend),width/metres,(cameraPosition.y-root.y)/height,1.);
        // Perspective can open up the tips above or beside an orthographic
        // bake. Leave a small margin around its projection for that movement.
        vTreeUV=vec2(.5+position.x*1.08,position.y*1.08);
        vec2 placed=right*((vTreeUV.x-.5)*width)+treeSway(root.xz,vTreeUV.y*height);
        vec3 crownWorld=root+vec3(placed.x,vTreeUV.y*height,placed.y);
        // Wrap the projection round the crown, away from the trunk plane.
        // Move along the eye ray to preserve the outline, compensating
        // for perspective interpolation of the orthographic projections.
        vec2 face=vec2(1.94*position.x,1.98*(position.y-.60));
        float shell=sqrt(max(0.,1.-dot(face,face)))*smoothstep(.10,.39,position.y);
        float extent=min(.4,width*.35*shell/metres);
        crownWorld=mix(crownWorld,cameraPosition,extent);
        vTreeView.w=1.-extent;
        vTreeUV*=vTreeView.w;
        vec3 transformedNormal=mat3(viewMatrix)*vec3(front.x,0.,front.y);`)
      .replace('#include <project_vertex>', `
        vec4 mvPosition=viewMatrix*vec4(crownWorld,1.);
        gl_Position=projectionMatrix*mvPosition;
        if(vTreeLod<=.001)gl_Position=vec4(2.,2.,2.,1.);`)
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(crownWorld,1.);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${varying}
        uniform sampler2D treeShape, treeViews;
        float leafFraction;`)
      .replace('#include <map_fragment>', `
        // Reproject from the plane at the root to the visible surface.
        // Nearby twigs move further across the sky than the trunk. Sample
        // the size of the original footprint, independent of depth edges.
        vec2 treeUV=vTreeUV/vTreeView.w;
        vec2 texel=treeUV*${tile - border * 2}.;
        vec2 pixelSize=vec2(length(dFdx(texel)),length(dFdy(texel)));
        float mip=clamp(log2(max(.01,max(pixelSize.x,pixelSize.y)))-.33,0.,4.);
        vec3 litNormal=vec3(0.);
        vec4 painted=vec4(0.);
        for(int i=0;i<2;++i){
          vec2 base=i==0?vTreeTiles.xy:vTreeTiles.zw;
          float cosine=vTreeTurns[i], sine=vTreeTurns[i+2];
          vec2 safeUV=clamp(treeUV,0.,1.);
          vec4 surface=textureLod(treeShape,base+safeUV*treeSpan,max(0.,mip-1.));
          float depth=clamp(surface.a-.5,-.13,.36);
          vec2 shift=vec2(.31*sine,0.)-.61*vTreeView.y*(treeUV-vec2(.5,vTreeView.z));
          vec2 p=treeUV+depth*shift;
          vec4 sampleView=textureLod(treeViews,base+clamp(p,vec2(-.024),vec2(1.024))*treeSpan,mip);
          float fraction=sampleView.a*(i==0 ? 1.-vTreeView.x : vTreeView.x);
          painted+=vec4(sampleView.rgb,1.)*fraction;
          vec3 n=surface.rgb*2.-1.;
          litNormal+=vec3(cosine*n.x-sine*n.z,n.y,sine*n.x+cosine*n.z)*fraction;
        }
        // Weight by coverage before interpolating. Sky between leaves
        // contributes neither a dark fringe nor a fictitious normal.
        vec3 leafColour=painted.rgb/max(.001,painted.a);
        float wood=1.-smoothstep(.93,1.14,leafColour.g/max(.001,leafColour.r));
        leafFraction=1.-wood;
        diffuseColor*=vec4(leafColour*mix(vec3(1.),.86/max(vec3(.20),vColor.rgb),wood),painted.a);`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        vec2 right=vec2(vTreeFacing.y,-vTreeFacing.x);
        vec2 lateral=right*litNormal.x+vTreeFacing.xy*(litNormal.z+.00001);
        normal=normalize(mat3(viewMatrix)*vec3(lateral.x,litNormal.y,lateral.y));`);
    // Bark is opaque to transmitted light, including on a backlit pine.
    thinLeafLighting(shader, .70,
      'vTreeFacing.z*(uAutumn>0. ? leafFraction : smoothstep(.94,1.17,surface.diffuseColor.g/max(.001,surface.diffuseColor.r)))',
      .09, folder === 'flora/' ? 'vTreeFacing.z>.9 ? vTreeSeed : -1.' : '-1.');
    // Use the physical size of the projected texel and keep the coverage
    // pattern tied to this crown as the camera crosses an atlas sector.
    cutLeaves(shader, { footprint: 'pixelSize', phase: 'vTreeSeed + dot(treeUV,vec2(4.1,10.7))' });
  };
  mat.customProgramCacheKey = () => 'projected-crown-' + frames.length;
  return mat;
}
