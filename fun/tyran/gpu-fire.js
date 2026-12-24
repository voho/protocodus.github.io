/**
 * Procedural fireballs and spark streaks for the WebGL2 effects path. Every
 * burst is one quad whose shader churns noise through a cooling fire ramp, so
 * no two explosions match and none needs a frame-by-frame sprite. All bursts
 * share one instanced draw call, and all sparks share another.
 */
const BURST_FLOATS = 11, SPARK_FLOATS = 9, MAX_BURSTS = 96, MAX_SPARKS = 700;

const CORNER = 'vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.;';
const BURST_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 aPlace;layout(location=1) in vec4 aShape;layout(location=2) in vec3 aTint;
uniform vec4 uTransform;uniform vec2 uSize;
out vec2 vAt;flat out vec4 vShape;flat out vec3 vTint;
void main(){
 ${CORNER}
 vAt=corner*1.25;vShape=vec4(aPlace.w,aShape.xyz);vTint=aTint;
 vec2 p=(aPlace.xy+corner*1.25*aPlace.z)*uTransform.xy+uTransform.zw;
 gl_Position=vec4(p.x/uSize.x*2.-1.,1.-p.y/uSize.y*2.,0.,1.);
}`;
// vShape: progress 0..1, seed, smokiness, brightness.
const BURST_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uNoise;
in vec2 vAt;flat in vec4 vShape;flat in vec3 vTint;out vec4 outputColor;
void main(){
 float t=vShape.x,r=length(vAt);if(r>1.24)discard;
 float grown=.34+.66*(1.-pow(1.-t,3.2)),turn=vShape.y*6.283;
 vec2 p=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*vAt;
 vec2 seed=vec2(vShape.y*7.31,vShape.y*3.77),out_=p/max(r,.001);
 // Gas rolls outward: coarse lobes carry the outline, fine ones the surface.
 vec2 warp=texture(uNoise,p*.16+seed).xy-.5;
 float lobes=texture(uNoise,p*.20/grown+seed*1.7+warp*.22-out_*t*.05).w;
 float curl=texture(uNoise,p*.46/grown-seed+warp*.45-out_*t*.10).w;
 float body=1.-r/grown+(lobes-.5)*1.15+(curl-.5)*.55;
 // The cloud tears open from thin places as it cools.
 float density=smoothstep(.02,.30,body-t*t*(.35+.9*curl)),haze=smoothstep(.0,.55,body+.12-t*t*.45*curl);
 if(max(density,haze)<=.003)discard;
 // Fine folds keep a guardian-sized cloud from reading as one flat sheet.
 float fold=texture(uNoise,p*1.3/grown+seed.yx+warp*.6-out_*t*.16).w-.5;
 float heat=body*.95+(curl-.5)*1.25+fold*1.05+.40-t*(1.75-vShape.z*.25);
 vec3 ember=vec3(.62,.13,.02),flame=vec3(1.45,.66,.10),core=vec3(2.5,2.1,1.05);
 vec3 fire=mix(mix(ember,flame,smoothstep(.20,.70,heat)),core,smoothstep(.80,1.55,heat))*smoothstep(.0,.36,heat)*(.78+fold*1.1);
 // Weapon blasts keep the ramp's brightness but burn in the weapon's colour.
 float peak=max(fire.r,max(fire.g,fire.b)),tinted=1.-min(vTint.r,min(vTint.g,vTint.b));
 fire=mix(fire,vTint*peak+max(peak-1.4,0.)*.5,tinted)*vShape.w;
 // Smoke is lit from the top left and by the fire still inside it.
 vec2 relief=texture(uNoise,(p+vec2(.10,.12))*.46/grown-seed+warp*.45-out_*t*.10).ww-curl;
 vec3 smoke=mix(vec3(.055,.052,.058),vec3(.21,.175,.14),vShape.z)*(1.+relief.x*4.)+ember*.10*(1.-t);
 float cover=haze*mix(.80,.62,vShape.z)*smoothstep(.0,.2,t)*(1.-smoothstep(.40,1.,t));
 outputColor=vec4(smoke*cover+fire*density,cover);
}`;
const SPARK_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 aPlace;layout(location=1) in vec2 aSize;layout(location=2) in vec3 aTint;
uniform vec4 uTransform;uniform vec2 uSize;
out vec2 vAt;flat out vec3 vTint;
void main(){
 ${CORNER}
 vec2 along=aPlace.zw,side=vec2(-along.y,along.x);vAt=corner;vTint=aTint;
 vec2 p=(aPlace.xy+along*(corner.x*aSize.x)+side*(corner.y*aSize.y))*uTransform.xy+uTransform.zw;
 gl_Position=vec4(p.x/uSize.x*2.-1.,1.-p.y/uSize.y*2.,0.,1.);
}`;
const SPARK_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;flat in vec3 vTint;out vec4 outputColor;
void main(){float head=.5+.5*vAt.x,body=max(0.,1.-dot(vAt,vAt));outputColor=vec4(vTint*body*body*(.35+.65*head)*2.4,0.);}`;

export class GpuFire {
  constructor(gpu) { this.gpu = gpu; this.generation = -1; this.bursts = new Float32Array(MAX_BURSTS * BURST_FLOATS); this.sparks = new Float32Array(MAX_SPARKS * SPARK_FLOATS); }
  prepare() {
    const gpu = this.gpu, gl = gpu.gl;
    if (this.generation === gpu.generation) return;
    this.generation = gpu.generation;
    this.burstProgram = gpu.createProgram(BURST_VERTEX, BURST_FRAGMENT); this.sparkProgram = gpu.createProgram(SPARK_VERTEX, SPARK_FRAGMENT);
    const layout = (sizes, stride) => gpu.external(() => {
      const vao = gl.createVertexArray(), buffer = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      let offset = 0;
      sizes.forEach((size, index) => { gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride * 4, offset * 4); gl.vertexAttribDivisor(index, 1); offset += size; });
      gl.bindVertexArray(null);
      return { vao, buffer };
    });
    this.burstLayout = layout([4, 4, 3], BURST_FLOATS); this.sparkLayout = layout([4, 2, 3], SPARK_FLOATS);
  }
  _draw(program, { vao, buffer }, data, count, floats, transform) {
    const gpu = this.gpu, gl = gpu.gl, at = program.at;
    gpu.external(() => {
      gl.useProgram(program.program); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * floats), gl.STREAM_DRAW);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform4f(at.uTransform, transform.a, transform.d, transform.e, transform.f); gl.uniform2f(at.uSize, gpu.canvas.width, gpu.canvas.height);
      if (at.uNoise) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gpu.ground.noise); gl.uniform1i(at.uNoise, 0); }
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    });
  }
  /** Bursts: { x, y, radius, age, life, seed, smoke, power, tint: [r,g,b] }. */
  drawBursts(bursts, transform) {
    this.prepare();
    const count = Math.min(MAX_BURSTS, bursts.length), data = this.bursts;
    if (!count) return;
    for (let i = 0; i < count; i++) {
      const b = bursts[i];
      data.set([b.x, b.y, b.radius, b.age / b.life, b.seed, b.smoke, b.power, 0, ...b.tint], i * BURST_FLOATS);
    }
    this._draw(this.burstProgram, this.burstLayout, data, count, BURST_FLOATS, transform);
  }
  /** Particles as streaks along their motion; smoke puffs are left to the caller. */
  drawSparks(particles, transform, rgb) {
    this.prepare();
    const data = this.sparks; let count = 0;
    for (const p of particles) {
      if (p.smoke || p.age >= p.life || count >= MAX_SPARKS) continue;
      const left = 1 - p.age / p.life, speed = Math.hypot(p.vx, p.vy), radius = Math.max(.5, p.radius * left), at = count++ * SPARK_FLOATS;
      const [r, g, b] = rgb(p.color), hot = Math.max(0, 1 - p.age / .1) * .6;
      data[at] = p.x; data[at + 1] = p.y; data[at + 2] = speed ? p.vx / speed : 1; data[at + 3] = speed ? p.vy / speed : 0;
      data[at + 4] = radius * 1.5 + speed * .028; data[at + 5] = radius * 1.35;
      data[at + 6] = (r + hot) * left; data[at + 7] = (g + hot) * left; data[at + 8] = (b + hot) * left;
    }
    if (count) this._draw(this.sparkProgram, this.sparkLayout, data, count, SPARK_FLOATS, transform);
  }
}
