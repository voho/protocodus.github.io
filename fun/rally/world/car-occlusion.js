import { Vector4 } from 'three';

// Evaluate the occluded sky on the receiving surface. The verge, sloped
// tarmac and gravel drives can all pass underneath different wheels.
export function carOcclusion() {
  const pose = new Vector4(), shell = new Vector4(), axles = new Vector4(), contact = new Vector4(), glow = new Vector4();
  const uniforms = {
    carPose: { value: pose }, carShell: { value: shell },
    carAxles: { value: axles }, tyreContact: { value: contact },
    carGlow: { value: glow },
  };
  function apply(material) {
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 carPose; varying vec2 vCarLocal;')
        .replace('#include <project_vertex>', `
          #include <project_vertex>
          vec2 deltaCar=(modelMatrix*vec4(transformed,1.)).xz-carPose.xy;
          vCarLocal=vec2(dot(deltaCar,carPose.zw),dot(deltaCar,vec2(-carPose.w,carPose.z)));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vCarLocal;
          uniform vec4 carShell,carAxles,tyreContact,carGlow;`)
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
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
            float lampX = exp(-pow((abs(vCarLocal.x) - carShell.x * 0.68) / 0.42, 2.));
            float wideX = exp(-pow(vCarLocal.x / (carShell.x + 0.35), 2.));
            vec3 spill = vec3(0.20, 0.018, 0.006) * carGlow.x * (0.35 * wideX + 0.65 * lampX);
            spill += vec3(0.22, 0.21, 0.19) * carGlow.y * wideX;
            float exhaustGlow = exp(-pow((vCarLocal.x + 0.54) / 0.45, 2.)) * exp(-max(0., behind) * 1.5);
            spill += vec3(0.95, 0.42, 0.08) * carGlow.w * exhaustGlow;
            reflectedLight.directDiffuse += spill * falloff;
            reflectedLight.directSpecular += spill * falloff * 0.55;
          }
          if (vCarLocal.y < -carShell.y * 0.78 && vCarLocal.y > -carShell.y - 9.5 && abs(vCarLocal.x) < 3.4) {
            float ahead = -vCarLocal.y - carShell.y;
            float reach = exp(-max(0., ahead) * 0.28) * smoothstep(-0.25, 0.45, ahead);
            float beam = exp(-pow((abs(vCarLocal.x) - (0.58 + max(0., ahead) * 0.14)) / (0.65 + max(0., ahead) * 0.16), 2.));
            vec3 headSpill = vec3(0.24, 0.20, 0.14) * carGlow.z * reach * beam;
            reflectedLight.directDiffuse += headSpill;
            reflectedLight.directSpecular += headSpill * 0.4;
          }`);
    };
    material.customProgramCacheKey = () => key + '/vehicle-ground-occlusion-v2';
  }
  function update(s, car, detail, openness = 1) {
    pose.set(s.x, s.z, Math.cos(s.heading), Math.sin(s.heading));
    shell.set(car.width / 2, car.length / 2, Math.max(-0.11, s.bodyHeave) * 1.7, detail ? 0.68 : 0.12);
    axles.set(car.track / 2, car.frontZ, car.frontZ + car.wheelbase / 2, car.frontZ + car.wheelbase);
    const shadeBoost = 0.55 + 0.45 * (1 - (s.openness ?? openness));
    const brakeGlow = (0.06 + Math.min(1, s.braking || 0) * 0.94) * shadeBoost;
    const revGlow = (s.gear < 0 ? 0.85 : 0) * shadeBoost;
    const headGlow = 0.45 + 0.55 * (1 - (s.openness ?? openness));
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
