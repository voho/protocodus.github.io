import * as THREE from 'three';
import { weather } from './world/daylight.js';

// Stage visual effects: HDR exhaust backfire flame, ballistic gravel/leaf/spark
// debris, and sunlit floating atmospheric dust motes.
export function createStageEffects(scene, car) {
  // 1. HDR Exhaust Backfire Flame Cone
  const exitX = car.id === 'lancia' ? -0.56 : car.id === 'audi' ? -0.61 : -0.544;
  const exitY = 0.217;
  const exitZ = car.length * 0.5 - 0.02;
  const flameGeo = new THREE.BufferGeometry();
  const len = 0.58;
  const hw = 0.082;
  // Two crossed tapered fins extending along +Z behind the tailpipe
  const flamePos = new Float32Array([
    0, -hw * 0.45, 0,   0, hw * 0.45, 0,   0, 0, len,
    -hw * 0.45, 0, 0,   hw * 0.45, 0, 0,   0, 0, len,
  ]);
  const flameUv = new Float32Array([
    0, 0,  0, 1,  1, 0.5,
    0, 0,  0, 1,  1, 0.5,
  ]);
  flameGeo.setAttribute('position', new THREE.BufferAttribute(flamePos, 3));
  flameGeo.setAttribute('uv', new THREE.BufferAttribute(flameUv, 2));
  const flameMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uIntensity: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float x = clamp(vUv.x, 0.0, 1.0);
        float across = abs(vUv.y - 0.5) * 2.0;
        float rim = max(0.0, 1.0 - clamp(across / max(0.08, 1.0 - x * 0.82), 0.0, 1.0));
        float envelope = (1.0 - smoothstep(0.0, 1.0, x)) * rim * sqrt(max(0.0001, rim));
        float flicker = 0.78 + 0.22 * sin(x * 38.0 - uTime * 95.0) * cos(uTime * 61.0);
        float core = exp(-x * 5.2) * (1.0 - smoothstep(0.0, 0.55, across));
        vec3 outerCol = vec3(4.5, 1.45, 0.22);
        vec3 innerCol = vec3(1.8, 2.5, 5.2);
        vec3 col = mix(outerCol, innerCol, core) * envelope * flicker * uIntensity * 2.2;
        float alpha = clamp(envelope * uIntensity * 1.4, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const flamePivot = new THREE.Group();
  const flameMesh = new THREE.Mesh(flameGeo, flameMat);
  flameMesh.position.set(exitX, exitY, exitZ);
  flameMesh.frustumCulled = false;
  flameMesh.renderOrder = 4;
  flamePivot.add(flameMesh);
  flamePivot.visible = false;
  scene.add(flamePivot);

  // 2. Ballistic Gravel Stones, Dirt Clods, Leaves & Collision Sparks
  const debrisCount = 220;
  const debris = Array.from({ length: debrisCount }, () => ({
    age: 0,
    life: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    groundY: 0,
    bounced: false,
    size: 0.05,
    kind: 0,
  }));
  const dPos = new Float32Array(debrisCount * 3);
  const dCol = new Float32Array(debrisCount * 3);
  const dSize = new Float32Array(debrisCount);
  const dAlpha = new Float32Array(debrisCount);
  const dKind = new Float32Array(debrisCount);
  const debrisGeo = new THREE.BufferGeometry();
  debrisGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3).setUsage(THREE.DynamicDrawUsage));
  debrisGeo.setAttribute('color', new THREE.BufferAttribute(dCol, 3).setUsage(THREE.DynamicDrawUsage));
  debrisGeo.setAttribute('size', new THREE.BufferAttribute(dSize, 1).setUsage(THREE.DynamicDrawUsage));
  debrisGeo.setAttribute('alpha', new THREE.BufferAttribute(dAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  debrisGeo.setAttribute('kind', new THREE.BufferAttribute(dKind, 1).setUsage(THREE.DynamicDrawUsage));

  const debrisMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    uniforms: { focalPixels: { value: 650 }, uAir: weather.air },
    vertexShader: `
      attribute float size, alpha, kind;
      uniform float focalPixels;
      varying vec3 vColor;
      varying float vAlpha, vKind;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(size * focalPixels / max(0.1, -mv.z), 1.5, 42.0);
        vColor = color;
        vAlpha = alpha;
        vKind = kind;
      }`,
    fragmentShader: `
      uniform vec3 uAir;
      varying vec3 vColor;
      varying float vAlpha, vKind;
      void main() {
        if (vAlpha < 0.01) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r = dot(p, p);
        if (vKind > 0.5) {
          // Bright HDR collision spark streak
          float streak = exp(-r * 3.8);
          if (streak < 0.02) discard;
          gl_FragColor = vec4(vColor, streak * vAlpha);
        } else {
          // Crisp angular gravel stone or forest leaf shard
          float edge = abs(p.x * 0.85 + p.y * 0.45) + abs(p.y * 0.85 - p.x * 0.35);
          if (r > 0.92 || edge > 1.12) discard;
          float shade = clamp(0.72 + 0.35 * (-p.y), 0.5, 1.15);
          gl_FragColor = vec4(vColor * shade * uAir, vAlpha);
        }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const debrisMesh = new THREE.Points(debrisGeo, debrisMat);
  debrisMesh.frustumCulled = false;
  debrisMesh.renderOrder = 3.5;
  scene.add(debrisMesh);

  // 3. Sunlit Atmospheric Dust / Pollen Motes (toroidal GPU wrap around camera)
  const moteCount = 64;
  const motePos = new Float32Array(moteCount * 3);
  const moteSeed = new Float32Array(moteCount);
  let seed = 918273;
  const rng = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = rng();
    motePos[i * 3 + 1] = rng();
    motePos[i * 3 + 2] = rng();
    moteSeed[i] = rng() * 6.283;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('seed', new THREE.BufferAttribute(moteSeed, 1));
  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      focalPixels: { value: 650 },
      uAir: weather.air,
    },
    vertexShader: `
      attribute float seed;
      uniform float uTime, focalPixels;
      varying float vFade;
      void main() {
        vec3 box = vec3(28.0, 10.0, 28.0);
        vec3 drift = vec3(
          uTime * 0.42 + sin(uTime * 0.7 + seed) * 0.4,
          uTime * 0.14 + cos(uTime * 0.9 + seed) * 0.25,
          uTime * 0.18
        );
        vec3 worldP = mod(position * box - cameraPosition + drift, box) - box * 0.5 + cameraPosition;
        vec4 mv = modelViewMatrix * vec4(worldP, 1.0);
        float dist = -mv.z;
        vFade = smoothstep(1.8, 3.6, dist) * (1.0 - smoothstep(9.5, 13.8, dist));
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(0.055 * focalPixels / max(0.2, dist), 1.5, 7.0);
      }`,
    fragmentShader: `
      uniform vec3 uAir;
      varying float vFade;
      void main() {
        if (vFade < 0.01) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r = dot(p, p);
        if (r >= 1.0) discard;
        float a = (1.0 - smoothstep(0.0, 1.0, r)) * 0.26 * vFade;
        gl_FragColor = vec4(vec3(1.0, 0.92, 0.76) * uAir, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const moteMesh = new THREE.Points(moteGeo, moteMat);
  moteMesh.frustumCulled = false;
  moteMesh.renderOrder = 2.5;
  scene.add(moteMesh);

  // Leaves drifting down between the trees, in a box that wraps around the camera
  const leafCount = 130;
  const leafGeo = new THREE.BufferGeometry();
  leafGeo.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from({ length: leafCount * 3 }, rng), 3));
  leafGeo.setAttribute('seed', new THREE.Float32BufferAttribute(Float32Array.from({ length: leafCount }, rng), 1));
  const leafMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: moteMat.uniforms.uTime,
      focalPixels: moteMat.uniforms.focalPixels,
      uAir: weather.air,
      uWoods: { value: 0 },
    },
    vertexShader: `
      attribute float seed;
      uniform float uTime, focalPixels, uWoods;
      varying float vSeed;
      varying vec3 vTurn;
      void main() {
        vec3 box = vec3(38., 13., 38.);
        float t = uTime * (.8 + .5 * seed), swing = t * 1.7 + seed * 40.;
        vec3 drift = vec3(uTime * .55 + sin(swing) * .7, -t * .85 + .16 * cos(swing * 2.), uTime * .2 + cos(swing * .8) * .6);
        vec3 p = mod(position * box + drift - cameraPosition, box) - box * .5 + cameraPosition;
        vec4 mv = viewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mv;
        float away = -mv.z;
        float grown = smoothstep(2.6, 4., away) * (1. - smoothstep(14., 18.5, away)) * step(seed, uWoods);
        gl_PointSize = grown * clamp((.07 + .05 * fract(seed * 17.)) * focalPixels / max(.2, away), 0., 40.);
        if (gl_PointSize < 1.) gl_Position = vec4(2., 2., 2., 1.);
        vSeed = fract(seed * 91.7);
        vTurn = vec3(cos(swing * 1.3), sin(swing * 1.3), .25 + .75 * abs(sin(swing * .9)));
      }`,
    fragmentShader: `
      uniform vec3 uAir;
      varying float vSeed;
      varying vec3 vTurn;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        p = vec2(p.x * vTurn.x - p.y * vTurn.y, p.x * vTurn.y + p.y * vTurn.x);
        p.y /= vTurn.z;
        // Two arcs make a leaf, with its rib down the middle.
        if (abs(p.y) > .52 * (1. - p.x * p.x)) discard;
        vec3 leaf = vSeed < .4 ? vec3(.44, .30, .05) : vSeed < .75 ? vec3(.30, .34, .06) : vec3(.36, .13, .04);
        gl_FragColor = vec4(leaf * (.75 + .4 * vTurn.z) * (abs(p.y) < .05 ? .7 : 1.) * uAir, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const leafMesh = new THREE.Points(leafGeo, leafMat);
  leafMesh.frustumCulled = false;
  scene.add(leafMesh);

  // 4. Shaded-forest volumetric headlight cones
  const beamGeo = new THREE.BufferGeometry();
  const bLen = 6.8,
    bNear = 0.12,
    bFar = 1.15;
  const beamPos = new Float32Array([
    -bNear, 0, 0,   bNear, 0, 0,   bFar, 0, -bLen,
    -bNear, 0, 0,   bFar, 0, -bLen,  -bFar, 0, -bLen,
    0, -bNear * 0.65, 0,  0, bNear * 0.65, 0,  0, bFar * 0.65, -bLen,
    0, -bNear * 0.65, 0,  0, bFar * 0.65, -bLen,  0, -bFar * 0.65, -bLen,
  ]);
  const beamUv = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  beamGeo.setAttribute('position', new THREE.BufferAttribute(beamPos, 3));
  beamGeo.setAttribute('uv', new THREE.BufferAttribute(beamUv, 2));
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uIntensity: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        float across = clamp(abs(vUv.x - 0.5) * 2.0, 0.0, 1.0);
        float along = clamp(vUv.y, 0.0, 1.0);
        float base = 1.0 - across;
        float alpha = base * base * smoothstep(0.0, 0.12, along) * (1.0 - smoothstep(0.15, 1.0, along)) * uIntensity;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(vec3(1.15, 0.96, 0.68) * alpha, alpha);
      }`,
  });
  const beamPivot = new THREE.Group();
  const beamX = car.width * 0.34;
  const beamY = 0.61;
  const beamZ = -car.length * 0.47;
  for (const side of [-1, 1]) {
    const cone = new THREE.Mesh(beamGeo, beamMat);
    cone.position.set(side * beamX, beamY, beamZ);
    cone.rotation.x = -0.04;
    cone.frustumCulled = false;
    cone.renderOrder = 3.2;
    beamPivot.add(cone);
  }
  beamPivot.visible = false;
  scene.add(beamPivot);

  // 5. Rain and snow. The drops hang in a box that wraps around the camera, and each
  // streak points the way the drop moves relative to it.
  const dropCount = 4200;
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  rainGeo.setIndex([0, 1, 2, 0, 2, 3]);
  rainGeo.setAttribute(
    'drop',
    new THREE.InstancedBufferAttribute(Float32Array.from({ length: dropCount * 4 }, rng), 4),
  );
  rainGeo.instanceCount = dropCount;
  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: moteMat.uniforms.uTime,
      uAir: weather.air,
      uInside: { value: 0 },
      uTravel: { value: new THREE.Vector3() },
      uPixel: { value: 0.001 },
      uSnow: weather.snow,
    },
    vertexShader: `
      attribute vec4 drop;
      uniform vec3 uTravel;
      uniform float uTime, uPixel, uSnow, uInside;
      varying float vAlpha;
      varying vec2 vShape;
      void main() {
        vec3 box = vec3(26.0, 15.0, 26.0);
        vec3 fall = mix(vec3(1.1, -8.6 - 2.4 * drop.w, 0.5), vec3(0.9, -1.1 - 0.7 * drop.w, 0.4), uSnow);
        vec3 sway = uSnow * 0.35 * vec3(sin(uTime * 1.3 + drop.w * 40.0), 0.0, cos(uTime * 1.1 + drop.w * 70.0));
        vec3 p = mod(drop.xyz * box + fall * uTime + sway - cameraPosition, box) - box * 0.5 + cameraPosition;
        vec4 head = viewMatrix * vec4(p, 1.0);
        vec4 tail = viewMatrix * vec4(p - (fall - uTravel) * mix(0.021, 0.007, uSnow), 1.0);
        vec2 across = normalize(vec2(head.y * tail.z - tail.y * head.z, tail.x * head.z - head.x * tail.z) + 1e-5);
        vec4 mv = mix(head, tail, position.y);
        float size = mix(0.0035, 0.008 + 0.012 * drop.w, uSnow);
        float width = max(size, -mv.z * uPixel * 0.7);
        mv.xy += across * position.x * width;
        // A flake is as tall as it is wide, however slowly it passes.
        mv.xy += vec2(across.y, -across.x) * (position.y * 2.0 - 1.0) * size * uSnow;
        gl_Position = projectionMatrix * mv;
        float reach = -head.z;
        // None of it falls inside the car.
        vAlpha = smoothstep(0.5 + uInside, 1.8 + uInside, reach) * (1.0 - smoothstep(8.0, 13.0, reach)) * min(1.0, size / width + 0.3);
        vShape = position.xy;
      }`,
    fragmentShader: `
      uniform vec3 uAir;
      uniform float uSnow;
      varying float vAlpha;
      varying vec2 vShape;
      void main() {
        vec2 flake = vec2(vShape.x, vShape.y * 2.0 - 1.0);
        float a = uSnow > 0.0 ? vAlpha * 0.85 * (1.0 - smoothstep(0.3, 1.0, dot(flake, flake))) : vAlpha * 0.42 * (1.0 - vShape.x * vShape.x) * smoothstep(0.0, 0.25, vShape.y) * (1.0 - vShape.y * 0.7);
        gl_FragColor = vec4(uAir * vec3(1.02, 1.08, 1.16), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const rainMesh = new THREE.Mesh(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 5;
  rainMesh.visible = false;
  scene.add(rainMesh);

  const wheelLocalZ = [car.frontZ, car.frontZ, car.frontZ + car.wheelbase, car.frontZ + car.wheelbase];
  const wheelSide = [-1, 1, -1, 1];
  const gravelBudgets = new Float32Array(4);
  let knocked, knocks = 0, leaves = 0;
  let debrisHead = 0;
  let sparkCooldown = 0;
  let emberCooldown = 0;
  let time = 0;

  function spawnDebris(x, y, z, vx, vy, vz, groundY, r, g, b, size, life, kind) {
    const idx = debrisHead;
    debrisHead = (debrisHead + 1) % debrisCount;
    const p = debris[idx];
    p.age = 0;
    p.life = life;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.groundY = groundY;
    p.bounced = false;
    p.size = size;
    p.kind = kind;
    dPos[idx * 3] = x;
    dPos[idx * 3 + 1] = y;
    dPos[idx * 3 + 2] = z;
    dCol[idx * 3] = r;
    dCol[idx * 3 + 1] = g;
    dCol[idx * 3 + 2] = b;
    dSize[idx] = size;
    dKind[idx] = kind;
    dAlpha[idx] = 1;
  }

  function update(state, dt, _camera, height, fov, detail = 0, country = 0, seated = false) {
    time += dt;
    const speed = Math.abs(state.speed || 0);
    const sn = Math.sin(state.heading);
    const cs = Math.cos(state.heading);
    const halfTrack = car.track * 0.5;
    const focalPixels = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));

    // 1. Exhaust backfire flame + glowing ember sparks
    const bf = state.backfire || 0;
    emberCooldown = Math.max(0, emberCooldown - dt);
    flamePivot.visible = bf > 0.06;
    if (flamePivot.visible) {
      const baseY = (state.supportY ?? state.y) + (state.bodyHeave || 0);
      flamePivot.position.set(state.x, baseY, state.z);
      flamePivot.rotation.set(state.pitch || 0, -state.heading, state.roll || 0, 'YXZ');
      const s = 0.65 + 0.55 * bf;
      flameMesh.scale.set(s, s, 0.7 + 0.6 * bf);
      flamePivot.updateMatrixWorld(true);
      flameMat.uniforms.uIntensity.value = bf;
      flameMat.uniforms.uTime.value = time;

      if (bf > 0.45 && emberCooldown === 0) {
        emberCooldown = 0.045;
        const exX = state.x + cs * exitX - sn * exitZ;
        const exZ = state.z + sn * exitX + cs * exitZ;
        const exY = baseY + exitY;
        const count = 4 + Math.floor(Math.random() * 3);
        const carSpd = state.speed || 0;
        for (let k = 0; k < count; k++) {
          const back = -(5.5 + Math.random() * 6.5);
          const lat = (Math.random() - 0.5) * 1.9;
          const vx = sn * (back + carSpd * 0.45) + cs * lat;
          const vz = -cs * (back + carSpd * 0.45) + sn * lat;
          const vy = 0.45 + Math.random() * 1.5;
          spawnDebris(
            exX,
            exY,
            exZ,
            vx,
            vy,
            vz,
            baseY + 0.03,
            4.8,
            2.2 + Math.random() * 0.85,
            0.55 + Math.random() * 0.35,
            0.036 + Math.random() * 0.016,
            0.24 + Math.random() * 0.2,
            1,
          );
        }
      }
    }

    // 2. Gravel stones, dirt clods, and forest leaves
    const inWoods = country > 0.5 && country < 0.8;
    const loose = state.surface === 'gravel';
    for (let i = 0; i < 4; i++) {
      const wOff = state.wheelOff ? state.wheelOff[i] : i < 2 ? state.frontOff || 0 : state.rearOff || 0;
      const wSlip = state.wheelSlip ? state.wheelSlip[i] : state.slip || 0;
      if ((loose || wOff > 0.14 || wSlip > 0.45) && speed > 5 && !(state.air > 0.03)) {
        gravelBudgets[i] += (1 + 1.5 * (state.tilled || 0)) * Math.min(24, wOff * 16 + wSlip * 14 + (loose ? speed * 0.12 : 0)) * dt;
      }
      if (gravelBudgets[i] >= 1) {
        const wx = state.x - sn * wheelLocalZ[i] + cs * (wheelSide[i] * halfTrack);
        const wz = state.z + cs * wheelLocalZ[i] + sn * (wheelSide[i] * halfTrack);
        const wy = state.contactHeight?.[i] ?? state.y;
        while (gravelBudgets[i] >= 1) {
          gravelBudgets[i] -= 1;
          const out = wheelSide[i] * (0.4 + Math.random() * 1.4);
          const back = -(2.4 + speed * 0.28 + Math.random() * 2.2);
          const vx = sn * back + cs * out;
          const vz = -cs * back + sn * out;
          const vy = 1.6 + Math.random() * 2.4 + speed * 0.05;
          if (weather.snow.value) {
            spawnDebris(wx, wy + 0.06, wz, vx, vy, vz, wy + 0.02, 0.8, 0.84, 0.9, 0.05 + Math.random() * 0.07, 0.65, 0);
            continue;
          }
          const isLeaf = inWoods && Math.random() < 0.36;
          if (isLeaf) {
            spawnDebris(wx, wy + 0.08, wz, vx * 0.6, vy * 0.8, vz * 0.6, wy + 0.02, 0.52, 0.45, 0.18, 0.065, 0.85, 0);
          } else {
            const c = 0.14 + Math.random() * 0.14;
            spawnDebris(wx, wy + 0.06, wz, vx, vy, vz, wy + 0.02, c * 1.12, c, c * 0.82, 0.045 + Math.random() * 0.03, 0.65, 0);
          }
        }
      }
    }

    // Splinters, plastic and torn leaves from whatever the car has just run down
    sparkCooldown = Math.max(0, sparkCooldown - dt);
    const shed = (green, r, g, b) => {
      const ang = Math.random() * Math.PI * 2, out = Math.random() * (green ? 2.4 : 3.6), carry = (state.speed || 0) * (0.25 + Math.random() * 0.45);
      const ahead = car.length * 0.42 * (Math.random() < 0.8 ? 1 : 0), wide = (Math.random() - 0.5) * car.width;
      const shade = 0.7 + Math.random() * 0.6, y = state.supportY ?? state.y;
      spawnDebris(
        state.x + sn * ahead + cs * wide, y + 0.3 + Math.random() * 0.9, state.z - cs * ahead + sn * wide,
        Math.cos(ang) * out + sn * carry, 1.2 + Math.random() * 3.4, Math.sin(ang) * out - cs * carry,
        y + 0.02, r * shade, g * shade, b * shade, 0.04 + Math.random() * 0.06, 0.6 + Math.random() * 0.6, 0,
      );
    };
    if (state.knocked !== knocked) {
      knocked = state.knocked;
      knocks = knocked?.size ?? 0;
    }
    if (knocked?.size > knocks) {
      const o = [...knocked.keys()].at(-1);
      knocks = knocked.size;
      sparkCooldown = 0.35;
      for (let k = 0; k < 26; k++)
        if (o.topples) shed(true, 0.16, 0.26, 0.05);
        else if (o.holds || o.mass > 100) shed(false, 0.42, 0.31, 0.17);
        else shed(false, 0.6, 0.6, 0.57);
    }
    leaves += (state.brush || 0) * 60 * dt;
    for (; leaves >= 1; leaves--) if (state.crop) shed(true, 0.55, 0.42, 0.16); else shed(true, 0.16, 0.26, 0.05);

    // Collision sparks
    if ((state.impact || 0) > 0.14 && sparkCooldown === 0) {
      sparkCooldown = 0.06;
      const burst = Math.round(14 + (state.impact || 0) * 10);
      for (let k = 0; k < burst; k++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 3.2 + Math.random() * 5.8;
        spawnDebris(
          state.x + Math.cos(ang) * 0.7,
          (state.supportY ?? state.y) + 0.38,
          state.z + Math.sin(ang) * 0.7,
          Math.cos(ang) * spd + sn * (state.speed || 0) * 0.3,
          2.2 + Math.random() * 3.8,
          Math.sin(ang) * spd - cs * (state.speed || 0) * 0.3,
          (state.supportY ?? state.y) + 0.03,
          4.4,
          2.1 + Math.random() * 0.8,
          0.55,
          0.06,
          0.42 + Math.random() * 0.25,
          1,
        );
      }
    }

    let anyDebris = false;
    for (let i = 0; i < debrisCount; i++) {
      const p = debris[i];
      if (p.age >= p.life) {
        dAlpha[i] = 0;
        continue;
      }
      anyDebris = true;
      p.age += dt;
      p.vy -= 9.81 * dt;
      dPos[i * 3] += p.vx * dt;
      dPos[i * 3 + 1] += p.vy * dt;
      dPos[i * 3 + 2] += p.vz * dt;
      if (dPos[i * 3 + 1] <= p.groundY && p.vy < 0) {
        dPos[i * 3 + 1] = p.groundY;
        if (!p.bounced) {
          p.bounced = true;
          p.vy = -p.vy * 0.38;
          p.vx *= 0.65;
          p.vz *= 0.65;
        } else {
          p.vy = 0;
          p.vx *= 0.85;
          p.vz *= 0.85;
        }
      }
      const t = p.age / p.life;
      dAlpha[i] = Math.max(0, 1 - t * t);
    }
    debrisMesh.visible = anyDebris;
    if (anyDebris) {
      debrisMat.uniforms.focalPixels.value = focalPixels;
      debrisGeo.attributes.position.needsUpdate = true;
      debrisGeo.attributes.color.needsUpdate = true;
      debrisGeo.attributes.size.needsUpdate = true;
      debrisGeo.attributes.alpha.needsUpdate = true;
      debrisGeo.attributes.kind.needsUpdate = true;
    }

    // 3. Atmospheric pollen / dust motes
    moteMesh.visible = detail < 2 && !weather.rain.value && !weather.snow.value;
    moteMat.uniforms.uTime.value = time;
    if (moteMesh.visible) {
      moteMat.uniforms.focalPixels.value = focalPixels;
    }

    const woods = THREE.MathUtils.smoothstep(country, 0.16, 0.24) * (1 - THREE.MathUtils.smoothstep(country, 0.72, 0.8));
    leafMat.uniforms.uWoods.value = woods;
    leafMesh.visible = woods > 0 && detail < 2 && !weather.snow.value;
    if (leafMesh.visible) moteMat.uniforms.focalPixels.value = focalPixels;

    const falling = weather.rain.value + 0.5 * weather.snow.value;
    rainMesh.visible = falling > 0;
    if (rainMesh.visible) {
      const forward = state.speed || 0, side = state.sideSpeed || 0;
      rainMat.uniforms.uTravel.value.set(sn * forward + cs * side, 0, -cs * forward + sn * side);
      rainMat.uniforms.uInside.value = seated ? 1.2 : 0;
      rainMat.uniforms.uPixel.value = 1 / focalPixels;
      rainGeo.instanceCount = Math.round(dropCount * falling * (detail === 2 ? 0.35 : detail === 1 ? 0.65 : 1));
    }

    // 4. Shaded-forest volumetric headlight cones
    const shade = Math.max(0, 1 - (state.openness ?? 1) - 0.18) / 0.82;
    beamPivot.visible = detail < 2;
    if (beamPivot.visible) {
      beamPivot.position.set(state.x, (state.supportY ?? state.y) + (state.bodyHeave || 0), state.z);
      beamPivot.rotation.set(state.pitch || 0, -state.heading, state.roll || 0, 'YXZ');
      beamPivot.updateMatrixWorld(true);
      beamMat.uniforms.uIntensity.value = Math.min(0.16, 0.05 + shade * 0.14) * weather.beam.value;
    }
  }

  function reset() {
    flamePivot.visible = false;
    beamPivot.visible = false;
    for (const p of debris) p.life = 0;
    gravelBudgets.fill(0);
    leaves = 0;
    sparkCooldown = 0;
    emberCooldown = 0;
    debrisMesh.visible = false;
  }

  return {
    update,
    reset,
    dispose() {
      flamePivot.removeFromParent();
      flameGeo.dispose();
      flameMat.dispose();
      beamPivot.removeFromParent();
      beamGeo.dispose();
      beamMat.dispose();
      debrisMesh.removeFromParent();
      debrisGeo.dispose();
      debrisMat.dispose();
      moteMesh.removeFromParent();
      moteGeo.dispose();
      moteMat.dispose();
      leafMesh.removeFromParent();
      leafGeo.dispose();
      leafMat.dispose();
      rainMesh.removeFromParent();
      rainGeo.dispose();
      rainMat.dispose();
    },
  };
}
