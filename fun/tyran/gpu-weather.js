/**
 * Weather between the ground and the ships, drawn as one full-screen pass per
 * frame. Every flake, drop and ember lives in a cell of a drifting grid, so
 * nothing is stored or updated on the CPU.
 */
const VERTEX = `#version 300 es
out vec2 vUV;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));vUV=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uNoise;uniform vec2 uView;uniform float uTime;uniform float uScroll;uniform int uBiome;uniform float uNight,uGale;
in vec2 vUV;out vec4 outputColor;
vec3 hash(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yxz+33.33);return fract((q.xxy+q.yzz)*q.zyx);}
// Soft round motes: xy drift in units per second, a cell size and the share of filled cells.
float motes(vec2 at,vec2 drift,float cell,float radius,float share,float layer,out vec3 id){
 vec2 p=(at-drift*uTime-vec2(0.,uScroll*(.6+layer*.3)))/cell;vec2 home=floor(p);id=hash(home+layer*37.);
 vec2 center=.3+.4*id.xy+.12*vec2(sin(uTime*.9+id.z*40.),cos(uTime*.7+id.x*40.));
 float d=length(p-home-center)*cell,r=radius*(.6+.8*id.y);
 return step(1.-share,id.z)*smoothstep(r,r*.25,d);
}
// Long thin streaks along a slanted path.
float streaks(vec2 at,vec2 along,float speed,vec2 cell,float width,float share,float layer){
 vec2 side=vec2(-along.y,along.x),p=vec2(dot(at,side),dot(at,along)-uTime*speed);
 float column=floor(p.x/cell.x);p.y+=hash(vec2(column,layer)).x*cell.y*7.;
 vec2 home=vec2(column,floor(p.y/cell.y));vec3 id=hash(home+layer*53.);
 vec2 f=vec2(p.x/cell.x-column-.2-.6*id.x,fract(p.y/cell.y));
 return step(1.-share,id.y)*smoothstep(width,0.,abs(f.x)*cell.x)*smoothstep(0.,.75,f.y)*smoothstep(1.,.92,f.y);
}
float cloud(vec2 p){return texture(uNoise,p).w*.6+texture(uNoise,p*2.3+.37).w*.4;}
void main(){
 vec2 at=vec2(vUV.x,1.-vUV.y)*uView,ground=at-vec2(0.,uScroll);vec3 light=vec3(0.),id;float cover=0.;vec3 veil=vec3(0.);
 if(uBiome==1){
  for(int i=0;i<4;i++){float k=float(i),near=k*k;
   float m=motes(at,vec2(-26.-k*22.+18.*sin(uTime*.13),34.+near*22.),34.+k*34.,1.7+near*1.15,.66-k*.08,k+1.,id);
   light+=vec3(.86,.95,1.)*m*(.62-.13*k);
  }
  float drift=smoothstep(.52,.80,cloud(ground/vec2(1500.,620.)-vec2(-uTime*.030,uTime*.006)));
  veil=vec3(.80,.90,.98);cover=drift*.17;
 }else if(uBiome==2||uBiome==5){
  vec2 wind=normalize(vec2(1.,uBiome==2?.16:-.12)),q=vec2(dot(ground,wind),dot(ground,vec2(-wind.y,wind.x)));
  float sheet=cloud(vec2(q.x/1900.-uTime*.085,q.y/360.)),fine=cloud(vec2(q.x/700.-uTime*.26,q.y/110.));
  veil=uBiome==2?vec3(.86,.66,.40):vec3(.72,.36,.20);cover=smoothstep(.47,.80,sheet)*(.12+.34*smoothstep(.38,.78,fine));
  light+=veil*(streaks(at,wind,760.,vec2(17.,260.),1.1,.16,1.)*.35+streaks(at,wind,1100.,vec2(31.,420.),1.6,.12,2.)*.30);
 }else if(uBiome==7){
  vec2 fall=normalize(vec2(-.20,1.));
  light+=vec3(.48,.66,.95)*(streaks(at,fall,1150.,vec2(9.,150.),.75,.30,1.)*.22+streaks(at,fall,1500.,vec2(17.,230.),1.1,.26,2.)*.30+streaks(at,fall,2000.,vec2(37.,360.),1.7,.20,3.)*.28);
  // Drops ring where they land, fixed to the street below.
  for(int i=0;i<2;i++){float beat=uTime*1.7+float(i)*.5;vec2 p=ground/46.+float(i)*.5,home=floor(p);id=hash(home+floor(beat+hash(home).z)*17.);
   float t=fract(beat+hash(home).z),d=length(p-home-.25-.5*id.xy)*46.,ring=smoothstep(1.8,0.,abs(d-t*13.));
   light+=vec3(.55,.75,1.)*ring*(1.-t)*(1.-t)*step(.5,id.z)*.26;}
  cover=smoothstep(.50,.82,cloud(ground/vec2(1100.,700.)+uTime*vec2(.008,-.012)))*.16;veil=vec3(.20,.16,.36);
 }else if(uBiome==6){
  for(int i=0;i<3;i++){float k=float(i);
   float m=motes(at,vec2(22.*sin(uTime*.31+k)+14.,-46.-k*52.),52.+k*40.,1.2+k*.9,.42,k+1.,id),flicker=.55+.45*sin(uTime*(5.+id.x*9.)+id.y*40.);
   light+=mix(vec3(2.6,.72,.14),vec3(3.2,1.7,.55),id.x)*m*m*flicker*(1.-k*.18);
  }
  float ash=motes(at,vec2(-16.,26.),38.,1.7,.4,9.,id),smoke=smoothstep(.50,.84,cloud(ground/vec2(1200.,800.)+uTime*vec2(-.012,.016)));
  veil=mix(vec3(.085,.070,.070),vec3(.30,.27,.26),step(.5,ash));cover=max(smoke*.34,ash*.5);
 }else if(uBiome==8){
  for(int i=0;i<3;i++){float k=float(i);
   float m=motes(at,vec2(12.*sin(uTime*.21+k*2.),9.+k*11.),86.+k*60.,3.+k*3.2,.40,k+1.,id),pulse=.5+.5*sin(uTime*(.8+id.x)+id.y*30.);
   light+=mix(vec3(.25,1.25,.80),vec3(.85,.45,1.35),step(.6,id.y))*(m*.35+m*m*m*1.1)*pulse*(.9-k*.2);
  }
  cover=smoothstep(.50,.85,cloud(ground/vec2(1000.,760.)+uTime*vec2(.009,.007)))*.15;veil=vec3(.18,.40,.42);
 }else if(uBiome==4||uBiome==9){
  vec2 down=vec2(0.,1.);
  light+=vec3(.62,.66,.95)*(streaks(at,down,320.,vec2(43.,210.),.7,.16,1.)*.35+streaks(at,down,620.,vec2(97.,330.),1.,.18,2.)*.42);
  if(uBiome==9){cover=smoothstep(.52,.86,cloud(ground/vec2(900.,1300.)+uTime*vec2(.006,-.010)))*.20;veil=vec3(.24,.06,.20);}
 }else{
  // Sunlit pollen over the jungle, sea spray over the islands.
  for(int i=0;i<2;i++){float k=float(i),m=motes(at,vec2(10.+k*9.,7.+k*8.),74.+k*52.,1.5+k*1.3,.42,k+1.,id);
   light+=(uBiome==0?vec3(1.05,.95,.48):vec3(.8,.95,1.))*m*(.35+.3*sin(uTime*.8+id.x*30.));}
  if(uBiome==0){cover=smoothstep(.55,.88,cloud(ground/vec2(1300.,900.)+uTime*vec2(.010,.004)))*.12;veil=vec3(.62,.78,.62);}
 }
 // A gale drives sheets of snow, sand or rain sideways at any hour.
 if(uGale!=0.){
  bool sand=uBiome==2||uBiome==5;float force=abs(uGale);vec2 along=normalize(vec2(sign(uGale),sand?.12:uBiome==1?.45:1.1)),q=vec2(dot(ground,along),dot(ground,vec2(-along.y,along.x)));
  vec3 tone=uBiome==1?vec3(.82,.91,1.):sand?(uBiome==2?vec3(.90,.70,.43):vec3(.78,.42,.25)):vec3(.60,.74,.92);
  float sheet=smoothstep(.40,.78,cloud(vec2(q.x/1300.-uTime*.42,q.y/240.)));
  light+=tone*force*(streaks(at,along,1500.,vec2(9.,190.),.9,.34,11.)*.34+streaks(at,along,1900.,vec2(15.,280.),1.3,.30,12.)*.40+streaks(at,along,2600.,vec2(31.,460.),2.,.22,13.)*.36);
  float haze=force*(sand?sheet*.52+.12:uBiome==1?sheet*.34+.08:sheet*.26+.20);veil=mix(veil,sand||uBiome==1?tone*.86:vec3(.16,.21,.28),haze/max(haze+cover,.001));cover=max(cover,haze);
 }
 // After dark the haze loses its sun, dust streaks fade and jungle pollen turns into fireflies.
 veil*=1.-.78*uNight;if(uBiome==2||uBiome==5)light*=1.-.65*uNight;if(uBiome==0)light*=1.+1.6*uNight;
 outputColor=vec4(light*(1.-cover)+veil*cover,cover);
}`;

export class GpuWeather {
  constructor(gpu) { this.gpu = gpu; this.generation = -1; }
  prepare() {
    if (this.generation === this.gpu.generation) return;
    this.generation = this.gpu.generation; this.program = this.gpu.createProgram(VERTEX, FRAGMENT);
  }
  draw(biome, viewWidth, viewHeight, scroll, time, gale = 0) {
    this.prepare();
    const gpu = this.gpu, { program, at } = this.program;
    gpu.external(gl => {
      gl.useProgram(program); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gpu.ground.noise); gl.uniform1i(at.uNoise, 0);
      // The hashes lose precision far from the origin, so both clocks wrap.
      gl.uniform2f(at.uView, viewWidth, viewHeight); gl.uniform1f(at.uTime, time % 900); gl.uniform1f(at.uScroll, scroll % 36000); gl.uniform1i(at.uBiome, biome); gl.uniform1f(at.uNight, gpu.ground.night[2]); gl.uniform1f(at.uGale, gale);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
  }
}
