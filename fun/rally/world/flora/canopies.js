import * as THREE from 'three';
import { crowns, pageSizes } from './crown-atlas.js';
import { treeLodShader } from './trees.js';
import { thinLeafLighting } from './lighting.js';
import { treeWind } from './wind.js';

const count = crowns.length;
const slots = new Map(crowns.map(([name, page], i) => [name, { page, i }]));
const rects = { value: crowns.map(([, page, x, y, w, h]) => {
  const [width, height] = pageSizes[page];
  return new THREE.Vector4(x / width, y / height, w / width, h / height);
}) };

// A camera-facing crown has no physical yaw. Store species and whether it
// has a near mesh in that component of the existing instanced transform.
function atlasUV(shader, ctx) {
  shader.uniforms.crownRects = rects;
  shader.uniforms.windTime = ctx.windTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      uniform vec4 crownRects[${count}];
      ${treeWind}`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>
      float yaw=atan(instanceMatrix[2].x,instanceMatrix[2].z);
      float variant=mod(floor(yaw*${(count / Math.PI).toFixed(9)}+.5)+${2 * count}.,${2 * count}.);
      int species=int(mod(variant,${count}.));
      vec4 rect=crownRects[species];
      vMapUv=rect.xy+uv*rect.zw;`);
  treeLodShader(shader, ctx.eye, true, `variant>=${count}.`);
}

function canopyMaterial(ctx, page, sunDirection) {
  const mat = new THREE.MeshLambertMaterial({
    map: ctx.texture('flora/crowns-' + page, true),
    alphaTest: 0.34, alphaToCoverage: true, side: THREE.DoubleSide,
  });
  const normals = ctx.texture('flora/crown-normals', true);
  normals.colorSpace = THREE.NoColorSpace;
  mat.userData.range = 790;
  mat.userData.cellSize = 144;
  const varyings = 'varying vec2 crownFacing, crownType; varying vec4 crownUV;';
  mat.onBeforeCompile = (shader) => {
    atlasUV(shader, ctx);
    shader.uniforms.crownNormals = { value: normals };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + varyings)
      .replace('#include <defaultnormal_vertex>', `
        vec3 origin=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
        vec2 front=normalize(cameraPosition.xz-origin.xz+vec2(.000001));
        vec2 right=vec2(front.y,-front.x);
        float width=length(instanceMatrix[0].xyz), height=length(instanceMatrix[1].xyz);
        float index=float(species);
        vec2 tile=vec2(mod(index,5.),3.-floor(index/5.));
        crownUV=vec4(uv,(tile+(vec2(2.)+uv*188.)/192.)/vec2(5.,4.));
        crownType=vec2((species>=4 && species<8) || species>=13 ? .62:1., species>=12 ? 1.:0.);
        crownFacing=front;
        vec2 shape=vec2(position.x*1.88,(position.y-.60)*1.66);
        float shell=sqrt(max(0.,1.-dot(shape,shape)));
        vec3 shellN=normalize(vec3(right.x*shape.x+front.x*shell,shape.y+.14,right.y*shape.x+front.y*shell));
        vec3 transformedNormal=mat3(viewMatrix)*shellN;
        float volume=width*.34*shell*smoothstep(.12,.36,position.y);
        vec2 displaced=right*(position.x*width)+front*volume+treeSway(origin.xz,position.y*height);
        vec3 crownWorld=origin+vec3(displaced.x,position.y*height,displaced.y);`)
      .replace('#include <project_vertex>',
        'vec4 mvPosition=viewMatrix*vec4(crownWorld,1.); gl_Position=projectionMatrix*mvPosition; if(vTreeLod<=0.001)gl_Position=vec4(2.,2.,2.,1.);')
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition=vec4(crownWorld,1.);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + varyings + '\nuniform sampler2D crownNormals;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        vec3 localLeaf=texture2D(crownNormals,crownUV.zw).xyz*2.-1.;
        vec2 crownRight=vec2(crownFacing.y,-crownFacing.x);
        vec2 lateral=crownRight*localLeaf.x+crownFacing*localLeaf.z;
        normal=normalize(mat3(viewMatrix)*vec3(lateral.x,localLeaf.y,lateral.y));`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float sourceFill=1.02-.22*(crownUV.x-.5)+.25*(crownUV.y-.5);
        diffuseColor.rgb*=mix(1.,1.19/sourceFill,crownType.y);`);
    thinLeafLighting(shader, 0.68, 'crownType.x', 0.48);
  };
  mat.customProgramCacheKey = () => 'canopy-atlas';
  const depth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: 0.36, side: THREE.DoubleSide,
  });
  depth.onBeforeCompile = (shader) => {
    atlasUV(shader, ctx);
    shader.uniforms.stageSunDirection = { value: sunDirection };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 stageSunDirection;')
      .replace('#include <project_vertex>', `
        vec3 origin=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
        vec2 front=normalize(stageSunDirection.xz+vec2(.000001)),right=vec2(front.y,-front.x);
        float w=length(instanceMatrix[0].xyz),h=length(instanceMatrix[1].xyz);
        vec2 horizontal=right*position.x*w+treeSway(origin.xz,position.y*h);
        vec3 placed=origin+vec3(horizontal.x,h*position.y,horizontal.y);
        vec4 mvPosition=viewMatrix*vec4(placed,1.); gl_Position=projectionMatrix*mvPosition; if(vTreeLod<=0.001)gl_Position=vec4(2.,2.,2.,1.);`);
  };
  depth.customProgramCacheKey = () => 'sun-canopy-atlas';
  mat.userData.treeDepth = depth;
  mat.addEventListener('dispose', () => depth.dispose());
  return mat;
}

export function canopyCards(ctx, sunDirection) {
  const materials = pageSizes.map((_, page) => canopyMaterial(ctx, page, sunDirection));
  const plane = new THREE.PlaneGeometry(1, 1, 3, 4).translate(0, 0.5, 0);
  const tint = new THREE.Color();
  return (kind, x, y, z, h, w, color, paired) => {
    const { page, i } = slots.get(kind);
    const yaw = (i + (paired ? count : 0)) * Math.PI / count;
    tint.set(color);
    if (i === 6 || i === 7) tint.multiplyScalar(1.25);
    ctx.instance(plane, materials[page], x, y, z, w, h, w, yaw, tint);
  };
}
