import { Vector4 } from 'three';
import { sunDirection } from './daylight.js';

// Evaluate the occluded sky on the receiving surface. The verge, sloped
// tarmac and gravel drives can all pass underneath different wheels.
export function carOcclusion() {
  const pose = new Vector4(), shell = new Vector4(), axles = new Vector4(), contact = new Vector4(), glow = new Vector4();
  const projection = new Vector4();
  const uniforms = {
    carPose: { value: pose }, carShell: { value: shell },
    carAxles: { value: axles }, tyreContact: { value: contact },
    carGlow: { value: glow }, carProjection: { value: projection },
  };
  function apply(material) {
    material.userData.roadReceiver = true;
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 carPose, carProjection; attribute vec2 stageSky; varying vec2 vCarLocal, vStageSky; varying float vReceiverY;')
        .replace('#include <project_vertex>', `
          #include <project_vertex>
          vStageSky=stageSky;
          vec3 receiver=(modelMatrix*vec4(transformed,1.)).xyz;
          vReceiverY=receiver.y-carProjection.z;
          vec2 deltaCar=receiver.xz-carPose.xy;
          vCarLocal=vec2(dot(deltaCar,carPose.zw),dot(deltaCar,vec2(-carPose.w,carPose.z)));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          #define ROAD_RECEIVER
          varying vec2 vCarLocal, vStageSky;
          varying float vReceiverY;
          uniform vec4 carShell,carAxles,tyreContact,carGlow,carProjection;
          float lampFalloff(float x) { return exp(-x * x); }
          // Project the hull and greenhouse towards the receiving triangle.
          // Their swept rectangles have three separating axes, including
          // the one perpendicular to the low sun. Only used without a
          // dedicated moving shadow map.
          float sweptEdge(vec2 p, vec2 extent, float height, vec2 across) {
            vec2 sweep = carProjection.xy * max(0., height - vReceiverY) * .5;
            vec2 d = abs(p + sweep) - abs(sweep) - extent;
            return max(max(d.x, d.y), abs(dot(p, across)) - dot(extent, abs(across)));
          }
          float vehicleSun() {
            if (carProjection.w <= 0. || dot(vCarLocal, vCarLocal) > 324.) return 1.;
            vec2 across = normalize(vec2(-carProjection.y, carProjection.x));
            float hull = sweptEdge(vCarLocal, carShell.xy - vec2(.05,.12), .76, across);
            float cabin = sweptEdge(vCarLocal - vec2(0.,.21), carShell.xy * vec2(.78,.46), carProjection.w, across);
            float edge = min(hull, cabin);
            float penumbra = .085 + .013 * length(vCarLocal);
            return mix(.08, 1., smoothstep(-penumbra, penumbra, edge));
          }`)
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          // Skylight is cool under the canopy, with warm bounce on open ground.
          reflectedLight.indirectDiffuse *= mix(vec3(.48,.59,.72),vec3(1.05,1.,.98),vStageSky.x);
          reflectedLight.indirectSpecular *= .55+.45*vStageSky.x;
          if (abs(vCarLocal.x)<carShell.x+.95 && abs(vCarLocal.y)<carShell.y+1.) {
            vec2 box=abs(vCarLocal)-carShell.xy+vec2(.31,.36);
            float edge=length(max(box,0.))+min(max(box.x,box.y),0.)-.21;
            float bodyOcclusion=1.-smoothstep(-.52,.50+carShell.z,edge);
            float axleZ=vCarLocal.y<carAxles.z?carAxles.y:carAxles.w;
            vec2 tread=vec2(abs(vCarLocal.x)-carAxles.x,vCarLocal.y-axleZ);
            float load=vCarLocal.y<carAxles.z
              ? (vCarLocal.x<0.?tyreContact.x:tyreContact.y)
              : (vCarLocal.x<0.?tyreContact.z:tyreContact.w);
            float tyre=(1.-smoothstep(.22,1.,length(tread/vec2(.27,.39))))*load;
            float visibility=(1.-bodyOcclusion*.83)*(1.-tyre*.92);
            reflectedLight.indirectDiffuse*=visibility;
            reflectedLight.indirectSpecular*=mix(.18,1.,visibility);
            float beam=(1.-tyre*.63)*(1.-bodyOcclusion*carShell.w);
            reflectedLight.directDiffuse*=beam;
            reflectedLight.directSpecular*=beam;
          }
          if (vCarLocal.y > carShell.y * 0.72 && vCarLocal.y < carShell.y + 2.6 && abs(vCarLocal.x) < carShell.x + 1.2) {
            float behind = vCarLocal.y - carShell.y;
            float falloff = exp(-max(0., behind) * 1.45) * smoothstep(-0.35, 0.22, behind);
            float lampX = lampFalloff((abs(vCarLocal.x) - carShell.x * 0.68) / 0.42);
            float wideX = lampFalloff(vCarLocal.x / (carShell.x + 0.35));
            vec3 spill = vec3(0.20, 0.018, 0.006) * carGlow.x * (0.35 * wideX + 0.65 * lampX);
            spill += vec3(0.22, 0.21, 0.19) * carGlow.y * wideX;
            float exhaustGlow = lampFalloff((vCarLocal.x + 0.54) / 0.45) * exp(-max(0., behind) * 1.5);
            spill += vec3(0.95, 0.42, 0.08) * carGlow.w * exhaustGlow;
            reflectedLight.directDiffuse += spill * falloff;
            reflectedLight.directSpecular += spill * falloff * 0.55;
          }
          if (vCarLocal.y < -carShell.y * 0.78 && vCarLocal.y > -carShell.y - 9.5 && abs(vCarLocal.x) < 3.4) {
            float ahead = -vCarLocal.y - carShell.y;
            float reach = exp(-max(0., ahead) * 0.28) * smoothstep(-0.25, 0.45, ahead);
            float beam = lampFalloff((abs(vCarLocal.x) - (0.58 + max(0., ahead) * 0.14)) / (0.65 + max(0., ahead) * 0.16));
            vec3 headSpill = vec3(0.24, 0.20, 0.14) * carGlow.z * reach * beam;
            reflectedLight.directDiffuse += headSpill;
            reflectedLight.directSpecular += headSpill * 0.4;
          }`);
    };
    material.customProgramCacheKey = () => key + '/vehicle-ground-occlusion-v3';
  }
  function update(s, car, detail, openness = 1) {
    pose.set(s.x, s.z, Math.cos(s.heading), Math.sin(s.heading));
    projection.set(
      (sunDirection.x * pose.z + sunDirection.z * pose.w) / sunDirection.y,
      (sunDirection.z * pose.z - sunDirection.x * pose.w) / sunDirection.y,
      s.supportY + s.bodyHeave,
      detail ? car.height : 0,
    );
    shell.set(car.width / 2, car.length / 2, Math.max(-0.11, s.bodyHeave) * 1.7, detail ? 0.68 : 0.12);
    axles.set(car.track / 2, car.frontZ, car.frontZ + car.wheelbase / 2, car.frontZ + car.wheelbase);
    const shadeBoost = 1 - .45 * openness;
    const brakeGlow = (0.06 + Math.min(1, s.braking || 0) * 0.94) * shadeBoost;
    const revGlow = (s.gear < 0 ? 0.85 : 0) * shadeBoost;
    const headGlow = 1 - .55 * openness;
    const popGlow = s.backfire || 0;
    glow.set(brakeGlow, revGlow, headGlow, popGlow);
    const pitch = Math.tan(s.groundPitch);
    const bank = Math.tan(s.groundRoll) / Math.cos(s.groundPitch);
    const up = Math.cos(s.groundPitch) * Math.cos(s.groundRoll);
    for (let i = 0; i < 4; i++) {
      const x = (i % 2 ? 1 : -1) * axles.x, z = i < 2 ? axles.y : axles.w;
      const sole = s.supportY - z * pitch + x * bank + s.wheelTravel[i] * up;
      const gap = Math.max(0, sole - s.contactHeight[i]);
      contact.setComponent(i, 1 / (1 + 14 * gap));
    }
  }
  return { apply, update };
}
