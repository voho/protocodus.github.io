/* POWDER IN THE AIR: the plume a board throws, as cloud rather than as grains.

   The spray's points (`particles.js`) are the snow one can see the pieces of.
   What hangs behind a hard turn is not pieces, it is dust, and dust is a
   volume: it has a sunny side and a shaded side, it billows, and it goes
   ragged before it goes. Points that soft and that large read as bubbles,
   which is why theirs are capped at a few pixels.

   So these are photographs of dust. Four puffs were torn out of noise and lit
   offline (`tools/textures/powder.py`) from the right, from the left and from
   overhead, and each one drawn adds those up in the shares its own turn and
   the sun's place give them. One wears away from its thinnest parts inwards
   as it ages, so it leaves as wisps and never as a fading disc.

   A puff is written once, when it is thrown. Where it is after that — drag,
   the wind, what little it weighs — has a closed form, and the vertex shader
   has it, so the only cost a frame is the drawing. */

export const PUFFS_URL = new URL('../assets/textures/snow/powder-puffs.webp', import.meta.url).href;

const COUNT = 200;
const DRAG = 1.9;              // 1/s: dust stops where it is thrown
const WEIGHT = 2.6;            // m/s²

let puffs = null;
export function puffTexture(THREE) {
  puffs ??= new THREE.TextureLoader().load(PUFFS_URL);
  return puffs;
}

/* A puff's light, shared with the snow guns' plumes: `t` is its texel and
   `sun` the sun's direction in the picture's own frame, z towards the eye. */
export const PUFF_LIGHT = `
  float puffLight(vec4 t, vec3 sun) {
    vec3 s = sun * sun;
    float from = sun.x > 0.0 ? t.r : t.g;
    float over = sun.y > 0.0 ? t.b : (t.r + t.g) * 0.35;
    // From behind the eye it is all lit; from behind the puff only what is
    // thin enough to see through is, and that burns.
    float along = sun.z > 0.0 ? 0.85 : 0.75 + 0.9 * (1.0 - t.a) * smoothstep(0.0, 0.7, t.a);
    return from * s.x + over * s.y + along * s.z;
  }`;

/* `sun` is the spray's own uniforms, which hold the shading module's sun by
   reference. */
export function createPowder(THREE, sun) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const slots = (name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  };
  const from = slots('aFrom');       // where, and when
  const thrown = slots('aThrown');   // how fast, and for how long
  const look = slots('aLook');       // size, growth, seed, cover
  const uniforms = {
    uPuffs: { value: puffTexture(THREE) },
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uFog: { value: new THREE.Color() },
    uNear: { value: 1 },
    uFar: { value: 1 },
    uSunView: sun.uSunView,
    uSunTint: sun.uSunTint,
    uSunLevel: sun.uSunLevel,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute vec4 aFrom; attribute vec4 aThrown; attribute vec4 aLook;
      uniform float uTime; uniform vec2 uWind; uniform vec3 uUp; uniform vec3 uSunView;
      uniform float uNear; uniform float uFar;
      varying vec2 vUv; varying vec3 vSun; varying float vCover; varying float vWear; varying float vLift; varying float vFog;
      void main() {
        float age = uTime - aFrom.w;
        float t = age / max(aThrown.w, 0.01);
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (t < 0.0 || t >= 1.0) return;
        float gone = (1.0 - exp(-${DRAG.toFixed(1)} * age)) / ${DRAG.toFixed(1)};
        vec3 wind = vec3(uWind.x, 0.0, uWind.y);
        vec3 moved = (aThrown.xyz - wind) * gone + wind * age;
        moved.y -= ${WEIGHT.toFixed(1)} * (age - gone) / ${DRAG.toFixed(1)};
        vec4 mv = modelViewMatrix * vec4(aFrom.xyz + moved, 1.0);
        float size = aLook.x * (1.0 + aLook.y * (1.0 - exp(-2.6 * age)));
        float far = length(mv.xyz);
        // Gone before it can fill the lens, as the camera rides through these,
        // and not all there until the rider is clear of it
        vCover = aLook.w * smoothstep(-0.05, 0.22, age) * smoothstep(1.6, 4.5, far / size);
        if (vCover < 0.004) return;
        float a = aLook.z * 6.2832 + (fract(aLook.z * 7.0) - 0.5) * age;
        mat2 spin = mat2(cos(a), sin(a), -sin(a), cos(a));
        mv.xy += spin * position.xy * size;
        vSun = vec3(uSunView.xy * spin, uSunView.z);
        vec2 q = mix(vec2(0.008), vec2(0.992), position.xy * 0.5 + 0.5);
        float tile = floor(fract(aLook.z * 13.0) * 4.0);
        vUv = (vec2(mod(tile, 2.0), floor(tile * 0.5)) + q) * 0.5;
        vWear = t;
        // A flat card cuts into the hill in a straight line; it thins out there
        vLift = dot(moved, uUp) + dot(mat3(viewMatrix) * uUp, vec3(spin * position.xy * size, 0.0));
        vFog = smoothstep(uNear, uFar, far);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D uPuffs; uniform vec3 uSunTint; uniform vec3 uFog; uniform float uSunLevel;
      varying vec2 vUv; varying vec3 vSun; varying float vCover; varying float vWear; varying float vLift; varying float vFog;
      ${PUFF_LIGHT}
      void main() {
        vec4 t = texture2D(uPuffs, vUv);
        float edge = 0.05 + vWear * 0.75;
        float a = smoothstep(edge, edge + 0.7, t.a) * vCover * (1.0 - vWear * vWear) * smoothstep(-0.12, 0.30, vLift);
        a *= 1.0 - vFog;
        if (a < 0.004) discard;
        // Under open sky, over sunlit snow, both of which light it from every
        // side: darker than what it hangs over, a plume is a cloud of sand
        vec3 c = uFog * vec3(0.50, 0.55, 0.64) * (0.80 + 0.40 * t.b) + uSunTint * (min(uSunLevel, 1.6) * (0.21 + 0.33 * puffLight(t, vSun)));
        gl_FragColor = vec4(c, a);
      }`,
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'powder';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 2;

  let head = 0;
  let last = 0;                // when the youngest one will be gone
  let time = 0;

  /* One puff, at a point in the frame of the mesh. */
  function throwPuff(x, y, z, vx, vy, vz, life, size, growth, cover) {
    from.setXYZW(head, x, y, z, time);
    thrown.setXYZW(head, vx, vy, vz, life);
    look.setXYZW(head, size, growth, Math.random(), cover);
    for (const a of [from, thrown, look]) {
      a.addUpdateRange(head * 4, 4);
      a.needsUpdate = true;
    }
    head = (head + 1) % COUNT;
    last = Math.max(last, time + life);
    mesh.visible = true;
  }

  /* The frame the puffs are kept in has moved by (dx, dy, dz). */
  function rebase(dx, dy, dz) {
    for (let i = 0; i < COUNT; i++) {
      from.setXYZ(i, from.getX(i) - dx, from.getY(i) - dy, from.getZ(i) - dz);
    }
    from.clearUpdateRanges();
    from.needsUpdate = true;
  }

  function update(dt, wx, wz) {
    time += dt;
    if (time > last) {
      // nothing in the air: a good moment to keep the clock short
      mesh.visible = false;
      if (time > 600) clear();
      return;
    }
    uniforms.uTime.value = time;
    uniforms.uWind.value.set(wx, wz);
  }

  function clear() {
    thrown.array.fill(0);
    thrown.clearUpdateRanges();
    thrown.needsUpdate = true;
    time = last = 0;
    mesh.visible = false;
  }

  return { mesh, up: uniforms.uUp.value, throwPuff, rebase, update, clear };
}
