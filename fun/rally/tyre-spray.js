import * as THREE from 'three';

// Recycle a single batch of soft particles at the rear contact patches. Grass
// and loose shoulders kick up earth. Sustained slip on tarmac gives pale smoke.
export function makeTyreSpray(scene, car) {
  const count = 96;
  const particles = Array.from({ length: count }, () => ({ age: 0, life: 0 }));
  const points = new Float32Array(count * 3);
  const shades = new Float32Array(count * 3);
  const radii = new Float32Array(count);
  const opacity = new Float32Array(count);
  const geometry = new THREE.BufferGeometry();
  for (const [name, array, size] of [
    ['position', points, 3],
    ['color', shades, 3],
    ['diameter', radii, 1],
    ['density', opacity, 1],
  ]) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
  }
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    uniforms: { focalPixels: { value: 650 } },
    vertexShader: `
      attribute float diameter, density;
      uniform float focalPixels;
      varying vec3 tint;
      varying float alpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(diameter * focalPixels / max(0.1,-mv.z),1.,220.);
        tint = color;
        alpha = density;
      }`,
    fragmentShader: `
      varying vec3 tint;
      varying float alpha;
      void main() {
        vec2 p=gl_PointCoord*2.-1.;
        float r=dot(p,p);
        if(r>=1. || alpha<.001) discard;
        float wisps=.88+.12*sin(p.x*9.+sin(p.y*6.))*cos(p.y*8.);
        gl_FragColor=vec4(tint,(1.-smoothstep(.02,1.,r))*alpha*wisps);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
  const dust = new THREE.Color(0xa58d6e),
    smoke = new THREE.Color(0xb1b4ad);
  let head = 0,
    budget = 0;
  function update(state, dt, height, fov) {
    const speed = Math.abs(state.speed);
    const onDirt = state.offRoad > 0.12;
    const rate = onDirt
      ? Math.min(38, state.offRoad * 10 + speed * 0.85)
      : Math.max(0, state.slip - 0.57) * 28 * (1 - state.wetness * 0.9);
    budget += speed > 4 ? rate * dt : 0;
    const sn = Math.sin(state.heading),
      cs = Math.cos(state.heading);
    while (budget >= 1) {
      budget -= 1;
      const i = head,
        p = particles[i],
        side = i % 2 ? 1 : -1;
      head = (head + 1) % count;
      const back = car.frontZ + car.wheelbase,
        lateral = side * car.track * 0.5;
      points[i * 3] = state.x - sn * back + cs * lateral;
      points[i * 3 + 1] = state.contactHeight[side < 0 ? 2 : 3] + 0.12;
      points[i * 3 + 2] = state.z + cs * back + sn * lateral;
      p.age = 0;
      p.life = 0.55 + Math.random() * 0.55;
      p.size = 0.17 + Math.random() * 0.13;
      p.vx = sn * state.speed * 0.16 + side * cs * 0.62;
      p.vz = -cs * state.speed * 0.16 + side * sn * 0.62;
      p.vy = 0.32 + Math.random() * 0.45;
      p.strength = onDirt ? 0.32 : 0.17;
      p.seed = Math.random() * 6;
      (onDirt ? dust : smoke).toArray(shades, i * 3);
    }
    let alive = false;
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      if (p.age >= p.life) {
        opacity[i] = 0;
        continue;
      }
      alive = true;
      p.age += dt;
      const t = p.age / p.life;
      points[i * 3] += (p.vx * (1 - t) + Math.sin(p.seed + p.age) * 0.36) * dt;
      points[i * 3 + 1] += p.vy * dt;
      points[i * 3 + 2] += p.vz * (1 - t) * dt;
      radii[i] = p.size + p.age * 0.9;
      opacity[i] = p.strength * Math.min(1, t * 14) * Math.max(0, 1 - t) ** 1.8;
    }
    mesh.visible = alive;
    if (alive) {
      material.uniforms.focalPixels.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
      for (const attr of Object.values(geometry.attributes)) attr.needsUpdate = true;
    }
  }
  function reset() {
    for (const p of particles) p.life = 0;
    budget = 0;
    mesh.visible = false;
  }
  reset();
  return {
    update,
    reset,
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
