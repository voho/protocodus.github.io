/**
 * Final image pass for the WebGL2 renderer. The flight is drawn into a
 * high-range target, so overlapping fire keeps its colour instead of clipping
 * to white. This pass adds bloom, bends the picture around shockwaves and heat,
 * grades each sector and folds the bright range back onto the display.
 */
export const MAX_SHOCKS = 6;
const LEVELS = 5;

const VERTEX = `#version 300 es
out vec2 vUV;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));vUV=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;

const PREFILTER = `#version 300 es
precision highp float;
uniform sampler2D uImage;uniform vec2 uTexel;uniform float uKnee;
in vec2 vUV;out vec4 outputColor;
vec3 bright(vec2 uv){
 vec3 c=min(texture(uImage,uv).rgb,vec3(12.));float m=max(c.r,max(c.g,c.b));
 return c*max(m-uKnee,0.)/max(m,.0001)/(1.+m*.12);
}
void main(){outputColor=vec4((bright(vUV+uTexel*vec2(-1.,-1.))+bright(vUV+uTexel*vec2(1.,-1.))+bright(vUV+uTexel*vec2(-1.,1.))+bright(vUV+uTexel*vec2(1.,1.)))*.25,1.);}`;

const DOWN = `#version 300 es
precision highp float;
uniform sampler2D uImage;uniform vec2 uTexel;in vec2 vUV;out vec4 outputColor;
void main(){
 vec3 c=texture(uImage,vUV).rgb*4.;
 c+=texture(uImage,vUV+uTexel*vec2(-1.,-1.)).rgb+texture(uImage,vUV+uTexel*vec2(1.,-1.)).rgb+texture(uImage,vUV+uTexel*vec2(-1.,1.)).rgb+texture(uImage,vUV+uTexel).rgb;
 outputColor=vec4(c*.125,1.);
}`;

const UP = `#version 300 es
precision highp float;
uniform sampler2D uImage;uniform vec2 uTexel;uniform float uGain;in vec2 vUV;out vec4 outputColor;
void main(){
 vec2 t=uTexel;
 vec3 c=texture(uImage,vUV+vec2(-2.*t.x,0.)).rgb+texture(uImage,vUV+vec2(2.*t.x,0.)).rgb+texture(uImage,vUV+vec2(0.,2.*t.y)).rgb+texture(uImage,vUV+vec2(0.,-2.*t.y)).rgb;
 c+=2.*(texture(uImage,vUV+vec2(-t.x,t.y)).rgb+texture(uImage,vUV+t).rgb+texture(uImage,vUV+vec2(t.x,-t.y)).rgb+texture(uImage,vUV-t).rgb);
 outputColor=vec4(c/12.*uGain,1.);
}`;

const COMPOSITE = `#version 300 es
precision highp float;
uniform sampler2D uImage;uniform sampler2D uBloom;uniform sampler2D uSoft;
uniform vec2 uView;uniform float uTime;
uniform int uShockCount;uniform vec4 uShocks[${MAX_SHOCKS}];
uniform float uBloomGain;uniform float uDefocus;uniform float uDesaturate;uniform float uSplit;uniform float uHaze;uniform float uVignette;
uniform vec3 uLift;uniform vec3 uGain;uniform float uSaturation;uniform float uContrast;uniform vec3 uTintEdge;uniform float uEdge;
in vec2 vUV;out vec4 outputColor;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){
 vec2 at=vec2(vUV.x,1.-vUV.y)*uView,push=vec2(0.);float ringLight=0.;
 for(int i=0;i<${MAX_SHOCKS};i++){
  if(i>=uShockCount)break;
  vec4 s=uShocks[i];vec2 to=at-s.xy;float d=length(to),width=16.+s.z*.12,x=(d-s.z)/width;
  float ring=exp(-x*x)*s.w;push-=to/max(d,1.)*ring*x*1.4+to/max(d,1.)*ring*.5;ringLight+=ring*.012;
 }
 if(uHaze>0.)push+=vec2(sin(at.y*.045+uTime*3.1)+sin(at.y*.021-uTime*1.9),cos(at.x*.03+uTime*2.3))*uHaze;
 vec2 uv=vUV+vec2(push.x,-push.y)/uView;
 vec3 color=texture(uImage,uv).rgb;
 float split=uSplit+clamp(length(push)*.0011,0.,.006);
 if(split>.0004){vec2 away=(vUV-.5)*split;color.r=texture(uImage,uv+away).r;color.b=texture(uImage,uv-away).b;}
 vec3 bloom=texture(uBloom,uv).rgb;
 if(uDefocus>0.)color=mix(color,texture(uSoft,uv).rgb,uDefocus);
 color+=bloom*uBloomGain+ringLight;
 // Sector grade on the display range.
 float luma=dot(color,vec3(.2126,.7152,.0722));
 color=mix(vec3(luma),color,uSaturation*(1.-uDesaturate));
 color=max((color-.18)*uContrast+.18,0.)*uGain+uLift*(1.-clamp(luma*3.,0.,1.));
 vec2 c=(vUV-.5)*vec2(min(1.25,uView.x/uView.y*.72),1.);float corner=smoothstep(.34,.92,length(c));
 color*=1.-corner*uVignette;
 color+=uTintEdge*uEdge*smoothstep(.30,.75,length(vUV-.5));
 // Leave ordinary tones alone and roll only highlights off, keeping hue: a
 // hot core turns pale while its rim stays saturated.
 float peak=max(color.r,max(color.g,color.b));
 if(peak>.72){float folded=.72+.28*(1.-exp(-(peak-.72)/.62));color*=folded/peak;color=mix(color,vec3(folded),smoothstep(2.,8.,peak)*.6);}
 outputColor=vec4(color+(hash(gl_FragCoord.xy+fract(uTime)*61.)-.5)*.008,1.);
}`;

/** Lift, gain, saturation, contrast and bloom knee for the ten environments. */
const GRADES = [
  { lift: [.000, .010, .012], gain: [1.10, 1.13, 1.00], saturation: 1.16, contrast: 1.10, knee: .86 },
  { lift: [.000, .006, .020], gain: [.97, 1.00, 1.06], saturation: 1.10, contrast: 1.12, knee: 1.02 },
  { lift: [.014, .004, .008], gain: [1.10, 1.02, .93], saturation: 1.10, contrast: 1.10, knee: .95 },
  { lift: [.000, .010, .016], gain: [1.05, 1.06, 1.03], saturation: 1.12, contrast: 1.08, knee: .95 },
  { lift: [.004, .002, .016], gain: [1.10, 1.06, 1.16], saturation: 1.15, contrast: 1.08, knee: .74 },
  { lift: [.014, .000, .010], gain: [1.13, 1.02, .96], saturation: 1.10, contrast: 1.12, knee: .92 },
  { lift: [.014, .002, .008], gain: [1.10, 1.04, 1.02], saturation: 1.10, contrast: 1.10, knee: .84 },
  { lift: [.006, .002, .022], gain: [1.08, 1.07, 1.18], saturation: 1.20, contrast: 1.10, knee: .72 },
  { lift: [.008, .002, .020], gain: [1.12, 1.10, 1.17], saturation: 1.22, contrast: 1.08, knee: .74 },
  { lift: [.010, .000, .012], gain: [1.17, 1.08, 1.11], saturation: 1.14, contrast: 1.10, knee: .74 },
];

export class PostProcess {
  constructor(gpu) {
    this.gpu = gpu; this.generation = -1; this.scene = null; this.levels = [];
    this.shockData = new Float32Array(MAX_SHOCKS * 4);
    this.look = { world: 0, time: 0, viewWidth: 1, viewHeight: 1, shocks: [], defocus: 0, desaturate: 0, split: 0, haze: 0, edge: 0, edgeColor: [1, .1, .06], bloom: 1 };
  }
  prepare() {
    const gpu = this.gpu;
    if (this.generation === gpu.generation) return;
    this.generation = gpu.generation; this.scene = null; this.levels = [];
    this.programs = { prefilter: gpu.createProgram(VERTEX, PREFILTER), down: gpu.createProgram(VERTEX, DOWN), up: gpu.createProgram(VERTEX, UP), composite: gpu.createProgram(VERTEX, COMPOSITE) };
  }
  /** The render target for this frame, resized with the canvas; null falls back to direct drawing. */
  target() {
    this.prepare();
    const gpu = this.gpu, width = gpu.canvas.width, height = gpu.canvas.height;
    if (this.scene?.width === width && this.scene.height === height) return this.scene;
    for (const old of [this.scene, ...this.levels]) if (old) gpu.deleteTarget(old);
    this.scene = gpu.createTarget(width, height, 'hdr'); this.levels = [];
    for (let i = 0, w = width, h = height; i < LEVELS; i++) {
      w = Math.max(2, w >> (i ? 1 : 2)); h = Math.max(2, h >> (i ? 1 : 2));
      this.levels.push(gpu.createTarget(w, h, 'glow'));
    }
    if (!this.scene || this.levels.some(level => !level)) { this.scene = null; return null; }
    return this.scene;
  }
  present() {
    const gpu = this.gpu, gl = gpu.gl, { scene, levels, programs, look } = this, grade = GRADES[look.world] || GRADES[0];
    gpu.external(() => {
      gl.disable(gl.BLEND);
      const pass = (program, source, target, extra) => {
        const at = program.at;
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null); gl.viewport(0, 0, target ? target.width : gpu.canvas.width, target ? target.height : gpu.canvas.height);
        gl.useProgram(program.program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source.texture); gl.uniform1i(at.uImage, 0);
        if (at.uTexel) gl.uniform2f(at.uTexel, 1 / source.width, 1 / source.height);
        extra?.(at); gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      pass(programs.prefilter, scene, levels[0], at => gl.uniform1f(at.uKnee, grade.knee));
      for (let i = 1; i < levels.length; i++) pass(programs.down, levels[i - 1], levels[i]);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = levels.length - 1; i > 0; i--) pass(programs.up, levels[i], levels[i - 1], at => gl.uniform1f(at.uGain, .82));
      gl.disable(gl.BLEND);
      // A quarter-size copy stands in for the old CSS blur, only when needed.
      const soft = look.defocus > .01 ? levels[1] : levels[0];
      if (soft === levels[1]) pass(programs.down, scene, soft);
      const count = Math.min(MAX_SHOCKS, look.shocks.length);
      for (let i = 0; i < count; i++) { const shock = look.shocks[i]; this.shockData.set([shock.x, shock.y, shock.radius, shock.strength], i * 4); }
      pass(programs.composite, scene, null, at => {
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, levels[0].texture); gl.uniform1i(at.uBloom, 1);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, soft.texture); gl.uniform1i(at.uSoft, 2);
        gl.uniform2f(at.uView, look.viewWidth, look.viewHeight); gl.uniform1f(at.uTime, look.time % 600);
        gl.uniform1i(at.uShockCount, count); if (count) gl.uniform4fv(at.uShocks, this.shockData);
        gl.uniform1f(at.uBloomGain, .55 * look.bloom); gl.uniform1f(at.uDefocus, look.defocus > .01 ? Math.min(.75, look.defocus) : 0); gl.uniform1f(at.uDesaturate, look.desaturate);
        gl.uniform1f(at.uSplit, look.split); gl.uniform1f(at.uHaze, look.haze); gl.uniform1f(at.uVignette, .52);
        gl.uniform3fv(at.uLift, grade.lift); gl.uniform3fv(at.uGain, grade.gain); gl.uniform1f(at.uSaturation, grade.saturation); gl.uniform1f(at.uContrast, grade.contrast);
        gl.uniform3fv(at.uTintEdge, look.edgeColor); gl.uniform1f(at.uEdge, look.edge);
      });
    });
  }
}
