import { Vector4 } from 'three';

// Evaluate the occluded sky on the receiving surface. The verge, sloped
// tarmac and gravel drives can all pass underneath different wheels.
export function carOcclusion() {
  const pose = new Vector4(), shell = new Vector4(), axles = new Vector4(), contact = new Vector4();
  const uniforms = {
    carPose: { value: pose }, carShell: { value: shell },
    carAxles: { value: axles }, tyreContact: { value: contact },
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
          uniform vec4 carShell,carAxles,tyreContact;`)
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
          }`);
    };
    material.customProgramCacheKey = () => key + '/vehicle-ground-occlusion';
  }
  function update(s, car, detail) {
    pose.set(s.x, s.z, Math.cos(s.heading), Math.sin(s.heading));
    shell.set(car.width / 2, car.length / 2, Math.max(-0.11, s.bodyHeave) * 1.7, detail ? 0.68 : 0.12);
    axles.set(car.track / 2, car.frontZ, car.frontZ + car.wheelbase / 2, car.frontZ + car.wheelbase);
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
