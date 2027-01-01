import * as THREE from 'three';
import { weather } from './world/daylight.js';

// Recycle a single batch of sunlit volumetric particles at all four contact patches.
// Loose shoulders kick up tan dust, wet tarmac throws rooster-tail mist, and dry
// slip/lockup emits pale tyre smoke. A broken radiator steams through the bonnet.
export function makeTyreSpray(scene, car) {
  const count = 340;
  const particles = Array.from({ length: count }, () => ({
    age: 0,
    life: 0,
    size: 0.2,
    grow: 0.9,
    vx: 0,
    vy: 0,
    vz: 0,
    drag: 1,
    strength: 0.2,
    seed: 0,
    rotSpeed: 0,
  }));
  const points = new Float32Array(count * 3);
  const shades = new Float32Array(count * 3);
  const radii = new Float32Array(count);
  const opacity = new Float32Array(count);
  const spins = new Float32Array(count);
  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(shades, 3).setUsage(THREE.DynamicDrawUsage);
  const diamAttr = new THREE.BufferAttribute(radii, 1).setUsage(THREE.DynamicDrawUsage);
  const densAttr = new THREE.BufferAttribute(opacity, 1).setUsage(THREE.DynamicDrawUsage);
  const spinAttr = new THREE.BufferAttribute(spins, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('color', colAttr);
  geometry.setAttribute('diameter', diamAttr);
  geometry.setAttribute('density', densAttr);
  geometry.setAttribute('spin', spinAttr);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    uniforms: { focalPixels: { value: 650 }, uAir: weather.air },
    vertexShader: `
      attribute float diameter, density, spin;
      uniform float focalPixels;
      varying vec3 tint;
      varying float alpha, vSpin;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(diameter * focalPixels / max(0.1, -mv.z), 1.0, 240.0);
        tint = color;
        // The plume opens up around a camera that follows the car.
        alpha = density * smoothstep(1.5, 9.0, -mv.z);
        vSpin = spin;
      }`,
    fragmentShader: `
      uniform vec3 uAir;
      varying vec3 tint;
      varying float alpha, vSpin;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r = dot(p, p);
        if (r >= 1.0 || alpha < 0.001) discard;
        float c = cos(vSpin), s = sin(vSpin);
        vec2 rp = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
        float wisp1 = sin(rp.x * 5.2 + sin(rp.y * 4.1)) * cos(rp.y * 4.8);
        float wisp2 = sin(rp.x * 10.5 - rp.y * 8.3);
        float wisps = 0.84 + 0.11 * wisp1 + 0.05 * wisp2;
        float edge = (1.0 - smoothstep(0.04, 1.0, r)) * wisps;
        // Sun-directional volumetric top/bottom shading + warm rim translucency
        float sunHemisphere = clamp(0.5 - p.y * 0.55 - p.x * 0.25, 0.0, 1.0);
        float rimGlow = smoothstep(0.25, 0.92, r) * (0.4 + 0.6 * sunHemisphere);
        vec3 lit = tint * mix(vec3(0.84, 0.87, 0.91), vec3(1.20, 1.14, 1.04), sunHemisphere) + tint * vec3(0.14, 0.11, 0.07) * rimGlow;
        gl_FragColor = vec4(lit * uAir, edge * alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);

  const dustColor = new THREE.Color(0xc5a87a);
  const darkEarthColor = new THREE.Color(0x9d835c);
  const roadDust = new THREE.Color(0xb9a68a);
  const mistColor = new THREE.Color(0xd7e3ec);
  const smokeColor = new THREE.Color(0xd2d4cf);
  const snowColor = new THREE.Color(0xeef3fa);
  const steamColor = new THREE.Color(0xe4e8ea);
  const wheelLocalZ = [car.frontZ, car.frontZ, car.frontZ + car.wheelbase, car.frontZ + car.wheelbase];
  const wheelSide = [-1, 1, -1, 1];
  const budgets = new Float32Array(4);
  const noseZ = car.frontZ - 0.35;
  let steam = 0;
  let head = 0;

  function emit(i, kind, wx, wy, wz, sn, cs, speed, intensity) {
    const idx = head;
    head = (head + 1) % count;
    const p = particles[idx];
    const side = wheelSide[i] ?? 0;
    const jitter = (Math.random() - 0.5) * 0.14;
    points[idx * 3] = wx + cs * jitter;
    points[idx * 3 + 1] = wy + 0.09;
    points[idx * 3 + 2] = wz + sn * jitter;
    p.age = 0;
    p.seed = Math.random() * 6.283;
    p.rotSpeed = (Math.random() - 0.5) * 2.2;
    spins[idx] = Math.random() * 6.283;

    if (kind === 6) {
      // Steam from under the bonnet
      p.life = 0.9 + Math.random() * 0.9;
      p.size = 0.16 + Math.random() * 0.12;
      p.grow = 1.3;
      p.vx = sn * speed * 0.8;
      p.vz = -cs * speed * 0.8;
      p.vy = 1.3 + Math.random() * 0.8;
      p.drag = 0.7;
      p.strength = 0.25 + intensity * 0.35;
      steamColor.toArray(shades, idx * 3);
    } else if (kind === 5) {
      // Dry gravel dust. It rolls up behind the car and hangs over the road.
      p.life = 1.3 + Math.random() * 1.5;
      p.size = 0.3 + Math.random() * 0.25;
      p.grow = 2.5;
      p.vx = sn * speed * 0.24 + side * cs * (0.3 + Math.random() * 0.8);
      p.vz = -cs * speed * 0.24 + side * sn * (0.3 + Math.random() * 0.8);
      p.vy = 0.3 + Math.random() * 0.7 + intensity * 0.4;
      p.drag = 1.0;
      p.strength = 0.14 + Math.min(0.2, intensity * 0.24) + Math.min(0.1, speed * 0.004);
      (Math.random() > 0.4 ? roadDust : dustColor).toArray(shades, idx * 3);
    } else if (kind === 1) {
      // Loose earth & dry shoulder dust
      p.life = 0.74 + Math.random() * 0.70;
      p.size = 0.24 + Math.random() * 0.17;
      p.grow = 1.18;
      p.vx = sn * speed * 0.14 + side * cs * (0.45 + Math.random() * 0.45);
      p.vz = -cs * speed * 0.14 + side * sn * (0.45 + Math.random() * 0.45);
      p.vy = 0.38 + Math.random() * 0.55 + intensity * 0.28;
      p.drag = 1.08;
      p.strength = 0.25 + Math.min(0.15, intensity * 0.15);
      (Math.random() > 0.34 ? dustColor : darkEarthColor).toArray(shades, idx * 3);
    } else if (kind === 2) {
      // Wet rooster-tail mist
      p.life = 0.38 + Math.random() * 0.32;
      p.size = 0.17 + Math.random() * 0.13;
      p.grow = 1.52;
      p.vx = -sn * speed * 0.26 + side * cs * 0.52;
      p.vz = cs * speed * 0.26 + side * sn * 0.52;
      p.vy = 0.58 + Math.random() * 0.68;
      p.drag = 1.55;
      p.strength = 0.18 + Math.min(0.11, intensity * 0.11);
      mistColor.toArray(shades, idx * 3);
    } else if (kind === 4) {
      // Powder that hangs behind the car
      p.life = 0.7 + Math.random() * 0.8;
      p.size = 0.2 + Math.random() * 0.2;
      p.grow = 1.5;
      p.vx = sn * speed * 0.2 + side * cs * (0.4 + Math.random() * 0.6);
      p.vz = -cs * speed * 0.2 + side * sn * (0.4 + Math.random() * 0.6);
      p.vy = 0.35 + Math.random() * 0.6 + intensity * 0.5;
      p.drag = 1.2;
      p.strength = 0.16 + Math.min(0.26, intensity * 0.24);
      snowColor.toArray(shades, idx * 3);
    } else {
      // Dry tarmac tyre smoke
      p.life = 0.60 + Math.random() * 0.55;
      p.size = 0.18 + Math.random() * 0.14;
      p.grow = 1.05;
      p.vx = sn * speed * 0.10 + side * cs * 0.38;
      p.vz = -cs * speed * 0.10 + side * sn * 0.38;
      p.vy = 0.26 + Math.random() * 0.36;
      p.drag = 1.3;
      p.strength = 0.15 + Math.min(0.12, intensity * 0.12);
      smokeColor.toArray(shades, idx * 3);
    }
  }

  function update(state, dt, height, fov, openSky = 1) {
    const speed = Math.abs(state.speed || 0);
    const sn = Math.sin(state.heading);
    const cs = Math.cos(state.heading);
    const halfTrack = car.track * 0.5;
    const landing = state.landingImpact || 0;

    for (let i = 0; i < 4; i++) {
      const wOff = state.wheelOff ? state.wheelOff[i] : i < 2 ? state.frontOff || 0 : state.rearOff || 0;
      // The boards under a roof stay dry.
      const wWet = (state.wheelWet ? state.wheelWet[i] : state.wetness || 0) * openSky;
      const wSlip = state.wheelSlip ? state.wheelSlip[i] : state.slip || 0;
      const wLock = state.wheelLock ? state.wheelLock[i] : 0;

      let kind = 0;
      let rate = 0;
      let intensity = 0;
      if (state.air > 0.03) {
        // Nothing touches the ground.
      } else if (weather.snow.value) {
        kind = 4;
        intensity = Math.max(wOff, wSlip, landing * 0.8);
        rate = speed > 4 ? Math.min(40, speed * 0.7 + intensity * 18) : 0;
      } else if (state.surface === 'gravel' && wOff < 0.5 && wWet < 0.14) {
        kind = 5;
        intensity = Math.max(wSlip, wLock * 0.8, landing * 0.8);
        rate = speed > 4 ? Math.min(48, speed * 0.95 + intensity * 26) * (i >= 2 ? 1 : 0.35) : 0;
      } else if (wOff > 0.12 || landing > 0.35) {
        kind = 1;
        intensity = Math.max(wOff, landing * 0.8);
        rate = speed > 3.5 ? Math.min(34, intensity * 14 + speed * 0.72) : landing > 0.4 ? 18 : 0;
      } else if (wWet > 0.14 && speed > 8) {
        kind = 2;
        intensity = wWet;
        rate = Math.min(28, wWet * 16 + speed * 0.45);
      } else if ((wSlip > 0.32 || wLock > 0.45) && speed > 4.5) {
        kind = 3;
        intensity = Math.max(wSlip - 0.25, wLock * 0.8);
        rate = Math.min(26, intensity * 30 * (i >= 2 ? 1.15 : 0.7));
      }

      budgets[i] += rate * dt;
      if (budgets[i] >= 1) {
        const wx = state.x - sn * wheelLocalZ[i] + cs * (wheelSide[i] * halfTrack);
        const wz = state.z + cs * wheelLocalZ[i] + sn * (wheelSide[i] * halfTrack);
        const wy = state.contactHeight?.[i] ?? state.y;
        while (budgets[i] >= 1) {
          budgets[i] -= 1;
          emit(i, kind, wx, wy, wz, sn, cs, state.speed || 0, intensity);
        }
      }
    }

    if (state.damage > 0.4) {
      steam += (6 + 26 * (state.damage - 0.4)) * dt;
      for (; steam >= 1; steam--) {
        const across = (Math.random() - 0.5) * 0.9;
        emit(4, 6, state.x - sn * noseZ + cs * across, (state.supportY ?? state.y) + 0.72,
          state.z + cs * noseZ + sn * across, sn, cs, state.speed || 0, state.damage);
      }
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
      const damp = Math.exp(-p.drag * p.age);
      points[i * 3] += (p.vx * damp + Math.sin(p.seed + p.age * 1.8) * 0.42) * dt;
      points[i * 3 + 1] += p.vy * (1 - 0.45 * t) * dt;
      points[i * 3 + 2] += (p.vz * damp + Math.cos(p.seed + p.age * 1.5) * 0.32) * dt;
      radii[i] = p.size + p.age * p.grow;
      spins[i] += p.rotSpeed * dt;
      opacity[i] = p.strength * Math.min(1, t * 14) * Math.max(0, 1 - t) ** 1.75;
    }
    mesh.visible = alive;
    if (alive) {
      material.uniforms.focalPixels.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      diamAttr.needsUpdate = true;
      densAttr.needsUpdate = true;
      spinAttr.needsUpdate = true;
    }
  }

  function reset() {
    for (const p of particles) p.life = 0;
    budgets.fill(0);
    steam = 0;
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
