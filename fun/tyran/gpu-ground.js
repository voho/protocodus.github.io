/**
 * Shader terrain for the WebGL2 renderer. Each 800-unit strip is baked once
 * into its own texture: a height pass evaluates the same seeded field as
 * tile-map.js, a material pass blends, lights and shades the ground from it,
 * and the usual scenery sprites are then drawn on top. RGB holds the lit
 * ground; alpha holds the depth of open water, lava or void, so the per-frame
 * pass can animate it and light the ground around explosions.
 *
 * Canvas 2D and software renderers keep the tile-based strips in worlds.js.
 */
import { unit } from './tile-map.js';
import { spriteCell, spriteRevision } from './sprite-assets.js';

export const MAX_GROUND_LIGHTS = 8;
const HEIGHT_SCALE = .5; // Height texels per world unit.
const HEIGHT_PAD = 64; // World units of height kept around a bake for shadows and normals.
const MATERIAL_SIZE = 256;

const FULLSCREEN = `#version 300 es
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}`;

// A port of tile-map.js. Both must produce the same field: props, collisions
// and the Canvas 2D strips are placed from the JavaScript version.
const HEIGHT_FIELD = `
uniform highp uint uSeed;
uniform int uBiome;
uint mixBits(uint n){n=(n^(n>>16))*0x21f0aaadu;n=(n^(n>>15))*0x735a2d97u;return n^(n>>15);}
float unit(uint seed,int x,int y){return float(mixBits(seed^(uint(x)*0x9e3779b1u)^(uint(y)*0x85ebca77u)))/4294967296.;}
float vnoise(uint seed,vec2 p){
 vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);int x=int(i.x),y=int(i.y);
 return mix(mix(unit(seed,x,y),unit(seed,x+1,y),f.x),mix(unit(seed,x,y+1),unit(seed,x+1,y+1),f.x),f.y);
}
float along(uint seed,float y){float r=floor(y),f=y-r;return mix(unit(seed,0,int(r)),unit(seed,0,int(r)+1),f*f*(3.-2.*f));}
float river(uint seed,vec2 p){
 return abs(p.x-(6.+(along(seed^0x4a31u,p.y/18.)-.5)*10.+(along(seed^0x7e29u,p.y/49.)-.5)*5.));
}
float bodies(uint seed,vec2 p,bool asteroid){
 vec2 cell=asteroid?vec2(7.,8.):vec2(8.,10.);ivec2 c=ivec2(floor(p/cell));float height=0.;
 for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++){
  ivec2 g=c+ivec2(dx,dy);
  if(unit(seed^0x9701u,g.x,g.y)<(asteroid?.23:.12))continue;
  vec2 at=(vec2(g)+.25+vec2(unit(seed^0x187du,g.x,g.y),unit(seed^0x905bu,g.x,g.y))*.5)*cell;
  float rx=(asteroid?1.5:2.2)+unit(seed^0x278fu,g.x,g.y)*1.8,ry=rx*(.85+unit(seed^0x9121u,g.x,g.y)*.5);
  height=max(height,.91-length((p-at)/vec2(rx,ry))*.61);
 }
 return height+(vnoise(seed^0x2713u,p/1.8)-.5)*.12;
}
float city(uint seed,vec2 p){
 vec2 s=vec2(unit(seed,0,0)*6.,unit(seed,1,0)*8.);
 float road=min(abs(mod(p.x+s.x,6.)-3.),abs(mod(p.y+s.y,8.)-4.)),canal=abs(mod(p.x+s.x,18.)-3.);
 if(canal<.48)return .16+canal*.2;
 return min(.78,.31+road*.43)+(vnoise(seed^0x9147u,p/vec2(4.,5.))-.5)*.08;
}
float fortress(uint seed,vec2 p){
 ivec2 g=ivec2(floor(p/vec2(8.,9.)));vec2 at=(vec2(g)+.5)*vec2(8.,9.);
 vec2 r=2.1+vec2(unit(seed^0x3157u,g.x,g.y)*1.4,unit(seed^0x1379u,g.x,g.y)*1.5),d=abs(p-at);
 return max(.95-max(d.x/r.x,d.y/r.y)*.51,.54-min(d.x,d.y)*.48);
}
float heightAt(vec2 p){
 uint seed=uSeed;
 if(uBiome==3||uBiome==4)return bodies(seed,p,uBiome==4);
 if(uBiome==7)return city(seed,p);
 if(uBiome==9)return fortress(seed,p);
 float broad=vnoise(seed^0x1217u,p/vec2(5.7,8.3))-.5,detail=vnoise(seed^0x417du,p/vec2(1.9,2.7))-.5,r=river(seed,p);
 if(uBiome==0)return min(.62+broad*.40+detail*.15,.15+r*.25);
 if(uBiome==1)return min(.72+broad*.40+detail*.10,.15+r*.23);
 if(uBiome==2)return min(.51+abs(vnoise(seed^0x2591u,p/vec2(2.3,10.))-.5)*.63+broad*.20,.20+r*.38);
 if(uBiome==5)return min(.68+(vnoise(seed^0x4793u,p/vec2(2.6,12.))-.5)*.45+broad*.18,.12+r*.28);
 if(uBiome==6)return min(.70+broad*.42+detail*.13,.14+min(r,river(seed^0x7953u,p+vec2(3.,23.)))*.43);
 return min(.58+broad*.72+detail*.20,.20+r*.32);
}
float fbm(uint seed,vec2 p){
 float sum=0.,gain=.5;
 for(int i=0;i<4;i++){sum+=(vnoise(seed+uint(i)*977u,p)-.5)*gain;p=mat2(1.6,1.2,-1.2,1.6)*p;gain*=.5;}
 return sum;
}`;

// R: the warped height field. G: terrace elevation in world units, used for
// slopes and cast shadows.
const HEIGHT_FRAGMENT = `#version 300 es
precision highp float;precision highp int;
uniform vec2 uOrigin;uniform float uTexel;uniform float uRows;
out vec4 outputColor;
${HEIGHT_FIELD}
// Bowls with a raised rim, at most one to a cell and never across its border.
float craters(vec2 p){
 ivec2 cell=ivec2(floor(p));
 if(unit(uSeed^0x44d1u,cell.x,cell.y)>.62)return 0.;
 float reach=.12+.33*pow(unit(uSeed^0x2ab7u,cell.x,cell.y),1.6);
 vec2 at=reach*1.35+(1.-reach*2.7)*vec2(unit(uSeed^0x1e05u,cell.x,cell.y),unit(uSeed^0x70f3u,cell.x,cell.y));
 float d=length(fract(p)-at)/reach;
 return (smoothstep(.35,.95,d)-1.)*1.25+exp(-(d-1.)*(d-1.)*38.)*.62*(1.-smoothstep(1.2,1.35,d));
}
void main(){
 vec2 world=uOrigin+vec2(gl_FragCoord.x,uRows-gl_FragCoord.y)*uTexel,p=world/100.;
 bool built=uBiome==7||uBiome==9;
 // Domain warping turns straight field contours into natural banks; built
 // ground keeps its surveyed edges.
 vec2 warp=built?vec2(0.):vec2(fbm(uSeed^0x6a11u,p*1.15),fbm(uSeed^0x3c57u,p*1.15+17.))*1.35;
 float h=heightAt(p+warp);
 h+=built?fbm(uSeed^0x1b2fu,p*3.)*.012:fbm(uSeed^0x5d23u,p*3.4)*.115;
 float lip=built?.012:.03;
 float e=h*20.+4.*smoothstep(.28-lip,.28+lip,h)+(built?9.:6.)*smoothstep(.44-lip,.44+lip,h)+(built?17.:15.)*smoothstep(.68-lip,.68+lip,h);
 if(uBiome==4)e+=smoothstep(.24,.32,h)*14.;
 if(uBiome==5){vec2 worn=p+vec2(fbm(uSeed^0x3355u,p*1.3),fbm(uSeed^0x5533u,p*1.3))*.22;e+=(craters(worn/3.4)*25.+craters(worn/1.25+7.)*8.)*smoothstep(.30,.40,h);}
 e+=fbm(uSeed^0x7717u,p*5.)*(built?1.:7.);
 outputColor=vec4(h,e,0.,1.);
}`;

const BAKE_FRAGMENT = `#version 300 es
precision highp float;precision highp int;precision highp sampler2DArray;
uniform vec2 uOrigin;uniform float uTexel;uniform float uRows;
uniform sampler2D uHeight;uniform vec2 uHeightOrigin;uniform vec2 uHeightSpan;
uniform sampler2DArray uMaterials;
uniform vec3 uTint[4];uniform vec3 uMean[4];uniform vec3 uShore;uniform vec3 uLow;uniform vec3 uHigh;
out vec4 outputColor;
${HEIGHT_FIELD}
vec2 field(vec2 world){vec2 uv=(world-uHeightOrigin)/uHeightSpan;return texture(uHeight,vec2(uv.x,1.-uv.y)).rg;}
// Stochastic hexagonal tiling: three randomly offset (and, for isotropic
// ground, rotated) copies hide the repetition of a small material sample.
vec3 hexSample(vec2 st,int layer,bool turn,float span){
 vec2 dx=vec2(uTexel/span,0.),dy=vec2(0.,-uTexel/span);
 vec2 skew=mat2(1.,0.,-.57735027,1.15470054)*(st*1.55);
 vec2 base=floor(skew),f=fract(skew);float third=1.-f.x-f.y;
 vec3 w;ivec2 a,b,c;ivec2 i=ivec2(base);
 if(third>0.){w=vec3(third,f.y,f.x);a=i;b=i+ivec2(0,1);c=i+ivec2(1,0);}
 else{w=vec3(-third,1.-f.y,1.-f.x);a=i+ivec2(1,1);b=i+ivec2(1,0);c=i+ivec2(0,1);}
 vec3 sum=vec3(0.);float total=0.;ivec2 v[3];v[0]=a;v[1]=b;v[2]=c;
 for(int k=0;k<3;k++){
  vec2 offset=vec2(unit(0x91u+uint(layer),v[k].x,v[k].y),unit(0x53u+uint(layer),v[k].x,v[k].y));
  float angle=turn?unit(0x37u,v[k].x,v[k].y)*6.2831853:0.;mat2 r=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
  vec3 s=textureGrad(uMaterials,vec3(r*st+offset,float(layer)),r*dx,r*dy).rgb;
  // Favour the brightest detail at a border so it crossfades along features.
  float weight=pow(w[k],5.)*(.35+dot(s,vec3(.3,.6,.1)));sum+=s*weight;total+=weight;
 }
 return sum/max(total,.00001);
}
vec3 plateSample(vec2 st,int layer,float span){
 ivec2 cell=ivec2(floor(st));float pick=unit(0x2bu,cell.x,cell.y);
 vec2 f=fract(st);if(pick>.5)f=1.-f;
 vec2 dx=vec2(uTexel/span,0.),dy=vec2(0.,-uTexel/span);
 return textureGrad(uMaterials,vec3(clamp(f,.004,.996),float(layer)),dx,dy).rgb*(.86+unit(0x71u,cell.x,cell.y)*.28);
}
vec3 material(int layer,vec2 world){
 bool built=uBiome==7||uBiome==9,directional=uBiome==2||uBiome==5;
 float plate=layer==3?100.:layer==2?133.333:200.,span=layer==0?210.:155.;
 vec3 s=built&&layer>0?plateSample(world/plate,layer,plate):hexSample(world/span,layer,!directional,span);
 // Keep the painted detail, but move its average onto the biome's palette.
 vec3 graded=s/uMean[layer]*uTint[layer];
 return mix(graded,s,.3);
}
void main(){
 vec2 world=uOrigin+vec2(gl_FragCoord.x,uRows-gl_FragCoord.y)*uTexel,p=world/100.;
 bool built=uBiome==7||uBiome==9,space=uBiome==4||uBiome==9;
 vec2 f=field(world);float h=f.r,e=f.g,reach=2.;
 vec2 slope=vec2(field(world+vec2(reach,0.)).g-field(world-vec2(reach,0.)).g,field(world+vec2(0.,reach)).g-field(world-vec2(0.,reach)).g)/(2.*reach);
 // Most ground shows one or two materials; skip the ones that cannot reach here.
 vec3 m0=h<.33?material(0,world):vec3(0.),m1=h<.56?material(1,world):vec3(0.);
 vec3 m2=h>.32&&h<.80?material(2,world):m1,m3=h>.56?material(3,world):m2;
 if(h>=.56)m1=m2;
 // Height-aware blending: grit and grass invade the neighbouring surface
 // along their own detail instead of fading through a soft band.
 float edge=built?.008:.03;
 float d1=dot(m1-m2,vec3(.33))*.10,d2=dot(m2-m3,vec3(.33))*.10;
 float w1=smoothstep(.28-edge*.5,.28+edge*.5,h);
 float w2=smoothstep(.44-edge,.44+edge,h-(built?0.:d1)),w3=smoothstep(.68-edge*.7,.68+edge*.7,h-(built?0.:d2));
 vec3 land=mix(mix(m1,m2,w2),m3,w3);
 // Broad tonal drift keeps large fields from reading as one flat colour.
 float drift=fbm(uSeed^0x2f0bu,p*.42),patches=fbm(uSeed^0x4e91u,p*1.7);
 land*=1.+drift*(built?.35:.75)+patches*(built?.12:.35);
 land=mix(land,land*uHigh/max(uTint[2],vec3(.04)),clamp(drift*1.1,0.,.35)*(built?.3:1.));
 // Sun from the upper left, matching every sprite's baked shadow.
 vec3 normal=normalize(vec3(-slope*1.05,1.)),sun=normalize(vec3(-.55,-.62,.72));
 float lambert=max(dot(normal,sun),0.)/sun.z,shade=1.;
 for(int i=1;i<=10;i++){
  float along=float(i)*float(i)*.45+float(i)*1.6;
  float rise=field(world+normalize(sun.xy)*along).g-e-along*.62;
  shade=min(shade,1.-clamp(rise*.16,0.,1.));
 }
 float occlusion=0.;
 for(int i=0;i<6;i++){float a=float(i)*1.0472;occlusion+=clamp((field(world+vec2(cos(a),sin(a))*11.).g-e)*.06,0.,1.);}
 float light=mix(.42,1.,shade)*(.36+.68*lambert)*(1.-occlusion*.07);
 vec3 color=land*light*vec3(1.03,1.,.95);
 color+=land*vec3(.05,.09,.16)*(1.-shade);
 // A damp, darker margin where the ground meets open water.
 float wet=(1.-smoothstep(.28,.345,h));
 float depth=clamp((.28-h)/(uBiome==3?.36:.16),0.,1.);
 float mask=0.;
 if(uBiome==6){
  // Molten channels light their own banks.
  color*=mix(1.,.55,wet);
  color+=vec3(1.,.27,.05)*pow(1.-smoothstep(.28,.43,h),2.2)*.55;
  // Fresh rock splits, and the fire below shows through the seams.
  float seam=abs(fbm(uSeed^0x6b0du,p*1.05)),hot=smoothstep(.0,.22,fbm(uSeed^0x1f77u,p*.4)+.04);
  color+=(vec3(1.5,.42,.07)*exp(-seam*seam*42000.)+vec3(.75,.13,.02)*exp(-seam*34.)*.42)*hot;
  color=mix(m0,color,w1);mask=(1.-w1)*(.35+.65*depth);
 }else if(uBiome==2||uBiome==5){
  if(uBiome==2){
   // Pale dunes: the wind combs ripples into the open sand and leaves the rock bare.
   float comb=fbm(uSeed^0x3a19u,p*.8)*9.+p.y*8.5+p.x*2.6,ridge=.5+.5*sin(comb*2.4);
   float sand=(1.-smoothstep(-.08,.12,fbm(uSeed^0x61d7u,p*.55)))*(1.-smoothstep(.25,.9,length(slope)));
   color*=1.+(pow(ridge,2.2)-.42)*.5*sand;
   color=mix(color,dot(color,vec3(.33))*vec3(1.42,1.08,.66),.55);
  }
  color=mix(m0*light*.86,color,w1);
 }else if(space){
  color=mix(vec3(0.),color*mix(.55,1.,smoothstep(.28,.40,h)),w1);mask=1.-w1;
 }else{
  color*=mix(vec3(1.),vec3(.62,.70,.72),wet);
  vec3 bed=mix(m1*uShore/max(uTint[1],vec3(.05))*.62,uTint[0]*.8,smoothstep(0.,.5,depth));
  vec3 water=mix(bed,m0*mix(1.,.62,depth),smoothstep(0.,.35,depth)*.85+.1);
  // The bank's shadow continues over the water.
  water*=mix(.6,1.,shade);
  color=mix(water,color,w1);mask=(1.-w1)*(.12+.88*depth);
 }
 if(uBiome==7){
  // Rain-dark concrete keeps the light for the neon.
  float slab=smoothstep(.45,.50,h);
  color=mix(color,dot(color,vec3(.33))*vec3(.40,.58,.98),slab*.72)*mix(1.,.80,slab);
  // Rows of lit skylights, a roof section at a time.
  ivec2 roof=ivec2(floor(world/184.)),pane=ivec2(floor(world/23.));vec2 at=abs(fract(world/23.)-.5);
  float roofPick=unit(uSeed^0x77a1u,roof.x,roof.y),lit=step(roofPick,.42)*step(unit(uSeed^0x19c3u,pane.x,pane.y),.38);
  vec3 lamp=roofPick<.16?vec3(1.,.68,.32):roofPick<.3?vec3(.25,.85,1.):vec3(.95,.35,.85);
  float glass=(1.-smoothstep(.20,.24,at.x))*(1.-smoothstep(.08,.12,at.y)),halo=exp(-dot(at,at)*14.);
  color+=lamp*lit*(glass*(.16+.30*unit(uSeed^0x5511u,pane.x,pane.y))+halo*.07)*smoothstep(.50,.54,h);
  // Neon tubes trim the edges of some city blocks and light the paving beside them.
  vec2 s=vec2(unit(uSeed,0,0)*6.,unit(uSeed,1,0)*8.);ivec2 block=ivec2(floor((p+s-vec2(3.,4.))/vec2(6.,8.)));
  float pick=unit(uSeed^0x5e01u,block.x,block.y),off=abs(h-.63);
  vec3 tube=pick<.32?vec3(.05,.85,1.):pick<.6?vec3(1.,.14,.72):vec3(1.,.55,.12);
  color+=tube*(exp(-off*off*30000.)*.8+exp(-off*20.)*.3)*step(pick,.78);
  // Painted lane marks down every street.
  vec2 road=vec2(abs(mod(p.x+s.x,6.)-3.),abs(mod(p.y+s.y,8.)-4.));
  float marks=max(step(road.x,.014)*step(.5,fract(p.y*1.6)),step(road.y,.014)*step(.5,fract(p.x*1.6)));
  color+=vec3(.55,.62,.75)*marks*(1.-mask)*step(.5,road.x+road.y);
 }else if(uBiome==9){
  // Something burns under the plating: cracks glow through it.
  float crack=abs(fbm(uSeed^0x6b0du,p*.9)),heat=smoothstep(.02,.2,fbm(uSeed^0x1f77u,p*.33)+.1);
  color+=(vec3(.72,.05,.14)*exp(-crack*crack*52000.)+vec3(.5,.03,.12)*exp(-crack*30.)*.36)*heat*(1.-mask);
 }
 float grain=unit(0x77u,int(gl_FragCoord.x),int(floor(world.y/uTexel)))-.5;
 outputColor=vec4(max(color*(1.+grain*.05),0.),mask);
}`;

const DISPLAY_VERTEX = `#version 300 es
uniform vec4 uRect;uniform vec4 uSource;uniform vec2 uSize;uniform vec4 uWorldRect;
out vec2 vUV;out vec2 vWorld;out vec2 vScreen;
void main(){
 vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
 vec2 p=uRect.xy+uRect.zw*q;vScreen=p;vWorld=uWorldRect.xy+uWorldRect.zw*q;vUV=mix(uSource.xy,uSource.zw,q);
 gl_Position=vec4(p.x/uSize.x*2.-1.,1.-p.y/uSize.y*2.,0.,1.);
}`;
const DISPLAY_FRAGMENT = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uStrip;uniform sampler2D uNoise;uniform sampler2D uSky;
uniform int uBiome;uniform float uTime;uniform vec2 uTexelUV;uniform float uScroll;
uniform vec3 uAccent;uniform vec3 uWater;uniform vec2 uStreet;uniform vec3 uNight;uniform float uWarm;
uniform int uLightCount;uniform vec4 uLightAt[${MAX_GROUND_LIGHTS}];uniform vec3 uLightColor[${MAX_GROUND_LIGHTS}];
in vec2 vUV;in vec2 vWorld;in vec2 vScreen;
out vec4 outputColor;
vec3 water(vec4 base){
 float depth=base.a;
 vec2 flow=uBiome==3?vec2(.012,.02):vec2(0.,.055);
 vec2 n=texture(uNoise,vWorld/310.+vec2(.031,.019)*uTime*.6+flow*uTime).xy+texture(uNoise,vWorld.yx/187.-vec2(.023,.037)*uTime*.6+flow.yx*uTime).xy-1.;
 // The ship's downwash drags a wake across the surface, and blasts send rings through it.
 vec2 trail=vScreen-uNight.xy;float back=trail.y-14.,crest=0.;
 if(back>0.&&back<460.){
  float arm=abs(trail.x)-8.-back*.22,fade=(1.-back/460.)*smoothstep(0.,30.,back);
  crest=(exp(-arm*arm*.018)+.55*exp(-(arm+22.)*(arm+22.)*.02)+.4*exp(-trail.x*trail.x*.012)*(1.-smoothstep(60.,200.,back)))*sqrt(fade)*(.68+.32*sin(back*.13+arm*.09-uTime*13.));
  n+=vec2(sign(trail.x)*crest,crest*.4)*1.3;
 }
 for(int i=0;i<${MAX_GROUND_LIGHTS};i++){
  if(i>=uLightCount)break;
  vec2 to=vScreen-uLightAt[i].xy;float d=length(to),reach=uLightAt[i].z*.9;
  if(d<reach)n+=to/max(d,1.)*sin(d*.17-uTime*24.)*(1.-d/reach)*1.1;
 }
 vec2 bend=vUV+n*uTexelUV*(3.+16.*depth);vec4 under=texture(uStrip,bend);
 vec3 color=under.a>.03?under.rgb:base.rgb;
 float ripple=texture(uNoise,vWorld/132.+n*.10+flow*uTime*1.6).z*texture(uNoise,vWorld/171.-n*.08+vec2(.02,.03)*uTime).z;
 float shallow=1.-smoothstep(.12,.75,depth);
 color+=uAccent*ripple*(uBiome==1?.16:.34)*(.25+shallow*.75)*(uBiome==7?.5:1.);
 vec3 normal=normalize(vec3(n*1.35,1.));
 float glint=pow(max(dot(normal,normalize(vec3(-.36,-.44,1.))),0.),90.);
 color+=vec3(1.,.96,.86)*glint*(uBiome==7?.18:uBiome==8?.35:.55)*smoothstep(.14,.35,depth);
 color+=vec3(.55,.80,.82)*crest*(.18+.7*texture(uNoise,vWorld/64.+n*.05).w)*.72*smoothstep(.12,.3,depth);
 if(uBiome==7){float band=texture(uNoise,vec2(vWorld.x/70.,vWorld.y/900.+n.y*.05)).z;color+=mix(vec3(.05,.55,.75),vec3(.75,.12,.6),step(.5,fract(vWorld.y/700.)))*band*band*.55;}
 if(uBiome==8)color+=vec3(.10,.95,.72)*ripple*.55;
 // Foam laps in and out along the bank.
 float lap=.5+.5*sin(uTime*.9+n.x*5.+vWorld.x*.012);
 float shore=1.-smoothstep(.13,.20+.10*lap,depth);
 float foam=shore*smoothstep(.34,.62,texture(uNoise,vWorld/88.+n*.12).w+.28*shore);
 return mix(color,vec3(.80,.92,.92),foam*(uBiome==1?.35:uBiome==7||uBiome==8?.12:.62)*smoothstep(.10,.14,depth));
}
vec3 lava(vec4 base){
 vec2 drift=vec2(.004,.028)*uTime;
 vec2 n=texture(uNoise,vWorld/420.+drift).xy+texture(uNoise,vWorld/260.-drift.yx*.7).xy-1.;
 float crust=texture(uNoise,vWorld/230.+n*.16+drift*.8).w*.62+texture(uNoise,vWorld/96.+n*.10+drift*1.3).w*.38;
 float heat=smoothstep(.62,.32,crust)*(.72+.28*sin(uTime*1.3+n.x*7.+vWorld.y*.01))+.18*(1.-base.a);
 vec3 glow=mix(vec3(.10,.018,.012),vec3(1.05,.20,.03),smoothstep(.04,.5,heat));
 return mix(glow,vec3(2.3,1.25,.34),smoothstep(.55,1.05,heat));
}
vec3 space(){
 vec2 p=vec2(vWorld.x,vWorld.y-uScroll*.0)-vec2(0.);
 // Distant sky scrolls at a fraction of the ground's speed.
 vec2 far=vec2(vScreen.x,vScreen.y-uScroll*.16),near=vec2(vScreen.x,vScreen.y-uScroll*.34);
 vec3 cloud=texture(uSky,far/1500.).rgb,star=texture(uSky,near/620.+.37).aaa;
 float bright=texture(uSky,far/980.).a;
 vec3 tint=uBiome==4?mix(vec3(.10,.13,.36),vec3(.42,.20,.55),cloud.g):mix(vec3(.20,.05,.17),vec3(.62,.20,.30),cloud.g);
 vec3 color=tint*cloud.r*cloud.r*1.15+vec3(.006,.008,.02);
 color+=vec3(.80,.88,1.)*bright*(1.1+.5*sin(uTime*2.+far.x))+vec3(1.,.9,.8)*star*.6;
 return color;
}
// One stream of hovering traffic: "across" is the distance from its lane, "along" the way it flies.
vec3 stream(float across,float along,float id,vec3 tone){
 float cell=floor(along/130.),pick=fract(sin(cell*127.1+id*311.7)*43758.5453);
 if(pick<.42)return vec3(0.);
 float d=along-(cell+.5+(pick-.7)*.5)*130.;
 float tail=smoothstep(-34.,2.,d)*step(d,3.);
 return tone*(tail*tail*exp(-across*across*.4)*.5+exp(-(across*across+d*d)*.014)*.3+exp(-(across*across+d*d)*.6)*.7);
}
vec3 traffic(){
 vec2 p=vWorld+uStreet*100.;vec3 light=vec3(0.);
 float x=mod(p.x,600.)-300.,y=mod(p.y,800.)-400.,avenue=floor(p.x/600.),street=floor(p.y/800.);
 vec3 head=vec3(.75,.92,1.),rear=vec3(1.,.42,.1);
 if(abs(x)<34.&&mod(avenue,3.)>.5)light+=stream(x-13.,p.y-uTime*150.,avenue,rear)+stream(x+13.,-p.y-uTime*170.,avenue+.4,head);
 if(abs(y)<34.)light+=stream(y-13.,p.x-uTime*160.,street+.7,head)+stream(y+13.,-p.x-uTime*140.,street+.2,rear);
 return light;
}
void main(){
 vec4 base=texture(uStrip,vUV);vec3 color=base.rgb;
 bool open=uBiome==4||uBiome==9;
 if(base.a>.004){
  if(open)color=base.rgb+space()*base.a;
  else if(uBiome==6)color=mix(base.rgb,lava(base),smoothstep(.02,.3,base.a));
  else color=mix(base.rgb,water(base),smoothstep(.02,.12,base.a));
 }
 if(uBiome==7){
  // Puddles hold the signs' colours, broken up by the rain.
  float wet=smoothstep(.50,.66,texture(uNoise,vWorld/640.).w)*(1.-smoothstep(.02,.12,base.a));
  float shake=texture(uNoise,vWorld/120.+vec2(0.,uTime*.05)).x-.5;
  float streak=texture(uNoise,vec2(vWorld.x/52.+shake*.25,vWorld.y/760.)).z;
  color=mix(color,color*.62,wet)+mix(vec3(.04,.50,.72),vec3(.78,.10,.58),smoothstep(.35,.65,texture(uNoise,vWorld/1100.).y))*streak*streak*wet*.62;
  color+=traffic();
 }
 // The alien ground is alive: slow waves of light run through its veins.
 if(uBiome==8){
  float n=texture(uNoise,vWorld/540.).w,hue=max(color.r,max(color.g,color.b))-min(color.r,min(color.g,color.b));
  float wave=pow(.5+.5*sin(vWorld.y*.009+vWorld.x*.004+n*9.-uTime*1.15),5.);
  color+=(color*1.5+vec3(.10,.02,.16))*wave*smoothstep(.10,.34,hue)*(1.-base.a*.6);
 }
 // Mist hangs over the jungle's low ground and slides along the river.
 if(uBiome==0){
  float bank=texture(uNoise,vWorld/760.+vec2(.006,.011)*uTime).w*.6+texture(uNoise,vWorld/310.-vec2(.012,.004)*uTime).w*.4;
  color=mix(color,vec3(.52,.66,.60),smoothstep(.50,.78,bank)*.34);
 }
 // Snow glitters as it passes under the sun, crystal by crystal.
 if(uBiome==1&&base.a<.02){
  vec2 grid=floor(vWorld/5.);float spark=fract(sin(dot(grid,vec2(12.9898,78.233)))*43758.5453);
  vec2 off=fract(vWorld/5.)-.5;
  color+=vec3(.9,.97,1.)*step(.985,spark)*pow(max(0.,sin(vScreen.y*.021+vScreen.x*.013+spark*900.)),14.)*exp(-dot(off,off)*26.)*smoothstep(.35,.7,dot(base.rgb,vec3(.33)));
 }
 // A low sun gilds what faces it and leaves the shade blue.
 if(uWarm>0.){float sun=dot(color,vec3(.3,.6,.1));vec3 gild=uBiome==1?vec3(1.20,.90,.86):uBiome==2||uBiome==5?vec3(1.12,.80,.74):vec3(1.42,.98,.60);color*=mix(vec3(1.),mix(vec3(.60,.56,.88),gild,smoothstep(.06,.42,sun)),uWarm*(1.-uNight.z*.6));}
 if(uNight.z>0.){
  // Moonlight, except on what glows by itself. The searchlight opens ahead of the ship.
  float hue=max(color.r,max(color.g,color.b))-min(color.r,min(color.g,color.b));
  float own=uBiome==7?smoothstep(.19,.40,hue):smoothstep(.62,1.05,hue);
  if(uBiome==8)own=max(own,max(smoothstep(.05,.3,base.a),smoothstep(.24,.5,hue)*.6));
  vec2 to=vScreen-uNight.xy;float ahead=-to.y,spread=30.+max(ahead,0.)*.34;
  float cone=smoothstep(1.,.35,abs(to.x)/spread)*smoothstep(-20.,60.,ahead)*(1.-smoothstep(260.,620.,ahead));
  float pool=1.-smoothstep(20.,170.,length(to));
  vec3 moon=mix(vec3(.15,.21,.38),vec3(1.),own)+vec3(.95,.92,.78)*max(cone*.85,pool*.5);
  color*=mix(vec3(1.),min(moon,vec3(1.1)),uNight.z);
 }
 if(uLightCount>0){
  // The baked picture doubles as a height hint, so relief facing a blast
  // catches its light.
  float luma=dot(base.rgb,vec3(.3,.6,.1));vec2 bump=vec2(dFdx(luma),-dFdy(luma))*-3.;
  vec3 lit=vec3(0.);
  for(int i=0;i<${MAX_GROUND_LIGHTS};i++){
   if(i>=uLightCount)break;
   vec2 to=uLightAt[i].xy-vScreen;float d=length(to)/uLightAt[i].z;
   if(d>=1.)continue;
   float fall=(1.-d*d);fall*=fall;
   lit+=uLightColor[i]*fall*(.8+clamp(dot(bump,to/max(length(to),1.))*2.2,-.6,1.6));
  }
  // Overlapping blasts add up softly instead of whitening the ground.
  lit/=1.+max(lit.r,max(lit.g,lit.b))*.55;
  color+=(base.rgb*1.6+.02+base.a*.05)*lit*(1.+uNight.z*.2);
 }
 outputColor=vec4(color,1.);
}`;

const hex = color => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255);

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

/** Periodic value noise on a unit torus, for textures that must tile. */
function tilingNoise(seed, size, cells) {
  const random = seededRandom(seed), lattice = Float32Array.from({ length: cells * cells }, random), out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size * cells, v = y / size * cells, ix = Math.floor(u), iy = Math.floor(v);
    const fx = u - ix, fy = v - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), jx = (ix + 1) % cells, jy = (iy + 1) % cells;
    const top = lattice[iy * cells + ix] * (1 - sx) + lattice[iy * cells + jx] * sx, bottom = lattice[jy * cells + ix] * (1 - sx) + lattice[jy * cells + jx] * sx;
    out[y * size + x] = top * (1 - sy) + bottom * sy;
  }
  return out;
}
function tilingFbm(seed, size, cells, octaves) {
  const out = new Float32Array(size * size);
  for (let i = 0, gain = .5; i < octaves; i++, gain *= .5) { const layer = tilingNoise(seed + i * 101, size, cells << i); for (let k = 0; k < out.length; k++) out[k] += layer[k] * gain; }
  const top = 1 - .5 ** octaves;
  for (let k = 0; k < out.length; k++) out[k] /= top;
  return out;
}
const byte = value => Math.max(0, Math.min(255, Math.round(value * 255)));

/** XY: ripple slopes. Z: caustic web. W: soft noise for foam and crust. */
function noisePixels(size) {
  const swell = tilingFbm(4127, size, 8, 4), soft = tilingFbm(9311, size, 8, 4), warpX = tilingFbm(611, size, 6, 3), warpY = tilingFbm(1777, size, 6, 3);
  const pixels = new Uint8Array(size * size * 4), random = seededRandom(20231), cells = 9;
  const points = Array.from({ length: cells * cells }, () => [random(), random()]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x, right = y * size + (x + 1) % size, down = ((y + 1) % size) * size + x;
    // Distance between the two nearest feature points draws the bright web.
    const u = (x / size + (warpX[k] - .5) * .16) * cells, v = (y / size + (warpY[k] - .5) * .16) * cells, cx = Math.floor(u), cy = Math.floor(v);
    let first = 9, second = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const point = points[((cy + j + cells * 2) % cells) * cells + (cx + i + cells * 2) % cells], d = Math.hypot(cx + i + point[0] - u, cy + j + point[1] - v);
      if (d < first) { second = first; first = d; } else if (d < second) second = d;
    }
    const web = Math.max(0, 1 - (second - first) * 2.6);
    pixels[k * 4] = byte(.5 + (swell[k] - swell[right]) * 9); pixels[k * 4 + 1] = byte(.5 + (swell[k] - swell[down]) * 9);
    pixels[k * 4 + 2] = byte(web * web); pixels[k * 4 + 3] = byte(soft[k]);
  }
  return pixels;
}
/** R: nebula density. G: hue variation. A: stars. */
function skyPixels(size) {
  const density = tilingFbm(7401, size, 3, 6), hue = tilingFbm(3313, size, 3, 4), pixels = new Uint8Array(size * size * 4), random = seededRandom(5501);
  for (let k = 0; k < size * size; k++) { pixels[k * 4] = byte(Math.max(0, density[k] * 2.1 - .62)); pixels[k * 4 + 1] = byte(hue[k]); }
  for (let i = 0; i < size * 1.1; i++) {
    const x = Math.floor(random() * size), y = Math.floor(random() * size), power = random() ** 5;
    const add = (dx, dy, value) => { const at = (((y + dy + size) % size) * size + (x + dx + size) % size) * 4 + 3; pixels[at] = Math.max(pixels[at], byte(value)); };
    add(0, 0, .18 + power * .82);
    if (power > .35) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) add(dx, dy, power * .42);
  }
  return pixels;
}

function surface(size) {
  const out = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(size, size);
  out.width = out.height = size;
  return out;
}
/** One material sample made seamless: a half-shifted copy shows at the borders
 * and the original covers its seams through a feathered mask. */
function seamlessMaterial(source) {
  const size = MATERIAL_SIZE, out = surface(size), c = out.getContext('2d', { willReadFrequently: true }), inset = 5;
  const sw = source.width - inset * 2, sh = source.height - inset * 2;
  for (const dx of [-size / 2, size / 2]) for (const dy of [-size / 2, size / 2]) c.drawImage(source, inset, inset, sw, sh, dx, dy, size, size);
  const top = surface(size), t = top.getContext('2d', { willReadFrequently: true });
  t.drawImage(source, inset, inset, sw, sh, 0, 0, size, size);
  const pixels = t.getImageData(0, 0, size, size), data = pixels.data, under = c.getImageData(0, 0, size, size), result = under.data;
  const mean = [0, 0, 0];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = (y * size + x) * 4, edge = Math.min(x, y, size - 1 - x, size - 1 - y) / (size * .14), mask = Math.min(1, edge) ** 2 * (3 - 2 * Math.min(1, edge));
    for (let channel = 0; channel < 3; channel++) { result[k + channel] += (data[k + channel] - result[k + channel]) * mask; mean[channel] += result[k + channel]; }
    result[k + 3] = 255;
  }
  return { pixels: new Uint8Array(result.buffer), mean: mean.map(value => Math.max(.03, value / (size * size * 255))) };
}

export class GpuGround {
  constructor(gpu) {
    this.gpu = gpu; this.lights = []; this.generation = -1; this.materialKey = ''; this.bakes = 0;
    this.night = [0, 0, 0]; this.warm = 0;
    this.lightAt = new Float32Array(MAX_GROUND_LIGHTS * 4); this.lightColor = new Float32Array(MAX_GROUND_LIGHTS * 3);
  }
  /** Programs and shared textures, rebuilt after a restored context. */
  prepare() {
    const gpu = this.gpu;
    if (this.generation === gpu.generation) return;
    this.generation = gpu.generation; this.materialKey = ''; this.height = null;
    this.heightProgram = gpu.createProgram(FULLSCREEN, HEIGHT_FRAGMENT);
    this.bakeProgram = gpu.createProgram(FULLSCREEN, BAKE_FRAGMENT);
    this.displayProgram = gpu.createProgram(DISPLAY_VERTEX, DISPLAY_FRAGMENT);
    this.noise = this.tilingTexture(256, noisePixels); this.sky = this.tilingTexture(512, skyPixels);
  }
  tilingTexture(size, paint) {
    const gl = this.gpu.gl, texture = gl.createTexture();
    this.gpu.external(() => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, paint(size));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    });
    return texture;
  }
  /** Load a biome's four material samples and palette. */
  setBiome(index, palette, colors, hash) {
    this.prepare();
    this.seed = (hash ^ Math.imul(index + 1, 0x632be5ab)) >>> 0; this.biome = index;
    this.street = [unit(this.seed, 0, 0) * 6, unit(this.seed, 1, 0) * 8];
    const key = `${index}:${spriteRevision}`;
    if (key === this.materialKey) return;
    this.materialKey = key;
    const gl = this.gpu.gl, tint = colors.map(hex);
    const samples = colors.map((color, layer) => {
      const cell = spriteCell('materials', index * 4 + layer);
      if (cell) return seamlessMaterial(cell);
      const pixels = new Uint8Array(MATERIAL_SIZE * MATERIAL_SIZE * 4).fill(128);
      return { pixels, mean: [.5, .5, .5] };
    });
    this.tints = new Float32Array(tint.flat()); this.means = new Float32Array(samples.flatMap(sample => sample.mean));
    this.shore = hex(palette.shore); this.low = hex(palette.low); this.high = hex(palette.high); this.water = tint[0];
    this.gpu.external(() => {
      this.materials ||= gl.createTexture();
      if (this.materialGeneration !== this.generation) { this.materials = gl.createTexture(); this.materialGeneration = this.generation; }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.materials);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, MATERIAL_SIZE, MATERIAL_SIZE, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      samples.forEach((sample, layer) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, MATERIAL_SIZE, MATERIAL_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample.pixels));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    });
  }
  createStrip(width, height) {
    const target = this.gpu.createTarget(width, height, 'rgba8');
    return target && { ...target, ground: this, generation: this.generation, release: () => { if (this.generation === this.gpu.generation) this.gpu.deleteTarget(target); } };
  }
  /** Bake lit ground for a world rectangle of a strip whose top-left world corner is (left, top). */
  bake(strip, left, top, scale, x, y, width, height) {
    const gpu = this.gpu, gl = gpu.gl, spanX = width + HEIGHT_PAD * 2, spanY = height + HEIGHT_PAD * 2;
    const columns = Math.ceil(spanX * HEIGHT_SCALE), rows = Math.ceil(spanY * HEIGHT_SCALE);
    if (!this.height || this.height.width < columns || this.height.height < rows) {
      if (this.height) gpu.deleteTarget(this.height);
      this.height = gpu.createTarget(Math.max(columns, this.height?.width || 0), Math.max(rows, this.height?.height || 0), 'rg16f');
    }
    if (!this.height) return false;
    this.bakes++;
    const field = this.height, originX = left + x - HEIGHT_PAD, originY = top + y - HEIGHT_PAD, texel = 1 / HEIGHT_SCALE;
    gpu.external(() => {
      gl.disable(gl.BLEND);
      const shared = program => { gl.uniform1ui(program.at.uSeed, this.seed); gl.uniform1i(program.at.uBiome, this.biome); };
      gl.bindFramebuffer(gl.FRAMEBUFFER, field.framebuffer); gl.viewport(0, 0, field.width, field.height);
      gl.enable(gl.SCISSOR_TEST); gl.scissor(0, field.height - rows, columns, rows);
      gl.useProgram(this.heightProgram.program); shared(this.heightProgram);
      gl.uniform2f(this.heightProgram.at.uOrigin, originX, originY); gl.uniform1f(this.heightProgram.at.uTexel, texel); gl.uniform1f(this.heightProgram.at.uRows, field.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const bake = this.bakeProgram, at = bake.at;
      gl.bindFramebuffer(gl.FRAMEBUFFER, strip.framebuffer); gl.viewport(0, 0, strip.width, strip.height);
      gl.scissor(Math.floor(x * scale), strip.height - Math.ceil((y + height) * scale), Math.ceil(width * scale), Math.ceil(height * scale));
      gl.useProgram(bake.program); shared(bake);
      gl.uniform2f(at.uOrigin, left, top); gl.uniform1f(at.uTexel, 1 / scale); gl.uniform1f(at.uRows, strip.height);
      gl.uniform2f(at.uHeightOrigin, originX, originY); gl.uniform2f(at.uHeightSpan, field.width * texel, field.height * texel);
      gl.uniform3fv(at.uTint, this.tints); gl.uniform3fv(at.uMean, this.means);
      gl.uniform3fv(at.uShore, this.shore); gl.uniform3fv(at.uLow, this.low); gl.uniform3fv(at.uHigh, this.high);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, field.texture); gl.uniform1i(at.uHeight, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.materials); gl.uniform1i(at.uMaterials, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
    });
    return true;
  }
  /** Screen-space lights for the next frame: { x, y, radius, color: [r,g,b] }, already scaled by intensity. */
  setLights(lights) { this.lights = lights; }
  /** How dark and how sunset-warm the sky is, 0 to 1, and where the pilot's searchlight starts. */
  setSky(night, warm, x = 0, y = 0) { this.night[0] = x; this.night[1] = y; this.night[2] = night; this.warm = warm; }
  /** Draw strips: entries are { strip, y } with y the strip's top in arena units. */
  draw(strips, { x, left, width, stripHeight, viewWidth, viewHeight, time, scroll, shiftX, shiftY, accent, scale }) {
    if (!strips.length) return;
    const gpu = this.gpu, gl = gpu.gl, program = this.displayProgram, at = program.at;
    const count = Math.min(MAX_GROUND_LIGHTS, this.lights.length);
    for (let i = 0; i < count; i++) {
      const light = this.lights[i];
      this.lightAt[i * 4] = light.x + shiftX; this.lightAt[i * 4 + 1] = light.y + shiftY; this.lightAt[i * 4 + 2] = light.radius;
      this.lightColor[i * 3] = light.color[0]; this.lightColor[i * 3 + 1] = light.color[1]; this.lightColor[i * 3 + 2] = light.color[2];
    }
    gpu.external(() => {
      gl.disable(gl.BLEND); gl.useProgram(program.program);
      gl.uniform2f(at.uSize, viewWidth, viewHeight); gl.uniform1i(at.uBiome, this.biome); gl.uniform1f(at.uTime, time % 3600); gl.uniform1f(at.uScroll, scroll);
      gl.uniform3fv(at.uAccent, hex(accent)); gl.uniform1i(at.uLightCount, count); gl.uniform2fv(at.uStreet, this.street);
      gl.uniform1f(at.uWarm, this.warm); gl.uniform3f(at.uNight, this.night[0] + shiftX, this.night[1] + shiftY, this.night[2]);
      if (count) { gl.uniform4fv(at.uLightAt, this.lightAt); gl.uniform3fv(at.uLightColor, this.lightColor); }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.noise); gl.uniform1i(at.uNoise, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.sky); gl.uniform1i(at.uSky, 2);
      gl.activeTexture(gl.TEXTURE0); gl.uniform1i(at.uStrip, 0);
      for (const { strip, y, row } of strips) {
        gl.bindTexture(gl.TEXTURE_2D, strip.texture);
        gl.uniform2f(at.uTexelUV, scale / strip.width, scale / strip.height);
        gl.uniform4f(at.uRect, x + shiftX, y + shiftY, width, stripHeight + .5); gl.uniform4f(at.uSource, 0, 1, 1, -.5 / stripHeight);
        gl.uniform4f(at.uWorldRect, left, row * stripHeight, width, stripHeight + .5);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    });
  }
}
