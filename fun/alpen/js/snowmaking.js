/* What the snow guns make: a plume each, thrown out over the edge of the run,
   swelling as it slows and settling on it. One instanced draw for the whole
   hill, moved entirely in the vertex shader. */

import { hash2 } from './noise.js';
import { PUFF_LIGHT, puffTexture } from './powder.js';

const PUFFS = 16;          // in one gun's plume
const IDLE = 0.35;         // the share of guns standing switched off

export function createSnowmaking(THREE, guns) {
  const count = guns.length * PUFFS;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const from = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const aim = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const seed = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
  for (let i = 0; i < count; i++) seed.setXY(i, (i % PUFFS) / PUFFS + Math.floor(i / PUFFS) * 0.37, (i * 0.618) % 1);
  geo.setAttribute('aFrom', from);
  geo.setAttribute('aAim', aim);
  geo.setAttribute('aSeed', seed);

  const uniforms = {
    uPuffs: { value: puffTexture(THREE) },
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uSun: { value: new THREE.Vector3() },
    uSunView: { value: new THREE.Vector3() },
    uKey: { value: new THREE.Color() },
    uShade: { value: new THREE.Color() },
    uLamp: { value: 0 },
    uFog: { value: new THREE.Color() },
    uNear: { value: 1 },
    uFar: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute vec3 aFrom; attribute vec3 aAim; attribute vec2 aSeed;
      uniform float uTime; uniform vec2 uWind; uniform vec3 uSun; uniform vec3 uSunView; uniform float uNear; uniform float uFar;
      varying vec2 vUv; varying vec3 vLit; varying float vAlpha; varying float vAge; varying float vGlow; varying float vFog;
      void main() {
        float turn = uTime * 0.21 + aSeed.x;
        float age = fract(turn);
        // Another puff every time round, or the plume is a loop
        float seed = fract(aSeed.y + floor(turn) * 0.7548);
        float go = 28.0 * (1.0 - exp(-1.1 * age));
        vec3 at = aFrom + aAim * go;
        at.y += 1.4 * age - 6.5 * age * age + (seed - 0.5) * 2.4 * age;
        at.xz += uWind * age * age * 0.8 + (vec2(seed, fract(seed * 7.3)) - 0.5) * 4.0 * age;
        vec4 mv = viewMatrix * vec4(at, 1.0);
        float d = length(mv.xyz);
        float size = 0.6 + 4.6 * pow(age, 0.7);
        // Let go before it can fill the lens: by the view it takes up, not by
        // the metre, or the big old puffs stand over the run as cotton balls
        vAlpha = smoothstep(0.0, 0.012, age) * pow(1.0 - age, 1.2) * (1.0 + 0.6 * exp(-age * 9.0)) * smoothstep(2.2, 6.0, d / size);
        vFog = smoothstep(uNear, uFar, d);
        vAge = age;
        vGlow = pow(max(dot(normalize(at - cameraPosition), uSun), 0.0), 7.0);
        float a = seed * 6.283 + age * 1.4;
        mat2 spin = mat2(cos(a), sin(a), -sin(a), cos(a));
        if (vAlpha * (1.0 - vFog) > 0.01) mv.xy += spin * position.xy * size;
        vLit = vec3(uSunView.xy * spin, uSunView.z);
        float tile = floor(fract(seed * 13.0) * 4.0);
        vUv = (vec2(mod(tile, 2.0), floor(tile * 0.5)) + mix(vec2(0.008), vec2(0.992), position.xy * 0.5 + 0.5)) * 0.5;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D uPuffs; uniform vec3 uKey; uniform vec3 uShade; uniform vec3 uFog; uniform float uLamp;
      varying vec2 vUv; varying vec3 vLit; varying float vAlpha; varying float vAge; varying float vGlow; varying float vFog;
      ${PUFF_LIGHT}
      void main() {
        vec4 t = texture2D(uPuffs, vUv);
        float edge = vAge * 0.35;
        float a = min(0.92, smoothstep(edge, edge + 0.6, t.a) * vAlpha);
        if (a < 0.004) discard;
        vec3 c = uShade * (0.75 + 0.35 * t.b) + uKey * (0.75 * puffLight(t, vLit) + 1.1 * vGlow * (1.0 - t.a * 0.4));
        // The gun's own work light, on what has only just left it
        c += vec3(1.0, 0.86, 0.62) * uLamp * exp(-vAge * 7.0);
        gl_FragColor = vec4(mix(c, uFog, vFog), a * (1.0 - vFog));
      }`,
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'snowmaking';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  /* `nozzle` and `barrel` are in the gun's own frame, barrel down +z, and
     change once when the modelled gun arrives. */
  function update(dt, w, sunDir, camera, nozzle, barrel) {
    uniforms.uTime.value = (uniforms.uTime.value + dt) % 4000;
    uniforms.uWind.value.set(w.windX, w.windZ);
    uniforms.uSun.value.copy(sunDir);
    uniforms.uSunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    uniforms.uKey.value.copy(w.key).multiplyScalar(1 - w.storm * 0.75);
    uniforms.uShade.value.copy(w.haze).lerp(w.mid, 0.25);
    uniforms.uLamp.value = w.night * 0.8;
    let i = 0;
    for (const gun of guns) {
      const c = Math.cos(gun.yaw);
      const s = Math.sin(gun.yaw);
      // One that is off, or was never built, blows far under the snow
      const y = gun.hidden || hash2(Math.round(gun.z), 7411, 2) < IDLE ? -1e5 : gun.y + nozzle.y;
      for (let k = 0; k < PUFFS; k++, i++) {
        from.setXYZ(i, gun.x + nozzle.x * c + nozzle.z * s, y, gun.z + nozzle.z * c - nozzle.x * s);
        aim.setXYZ(i, barrel.x * c + barrel.z * s, barrel.y, barrel.z * c - barrel.x * s);
      }
    }
    from.needsUpdate = aim.needsUpdate = true;
  }

  return { mesh, update };
}
