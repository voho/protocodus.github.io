/* Dust, roost and debris: everything the tyres and a falling rider throw up.

   One instanced quad mesh, one draw call. Each particle is written once,
   when it is born, into a ring of four vec4 attributes (where and when, how
   fast and for how long, its size and how the air treats it, its colour);
   the vertex shader works out where it has got to from its age, so nothing
   is touched on the CPU again and a frame uploads only the slots born in it.

   Puffs of dust and hard lumps share the mesh. The blend is premultiplied,
   so a lump is simply a particle with alpha one and a crisp edge.

   What is emitted is decided here from the snapshot: a thin haze behind a
   rolling tyre on dry ground, dust and clods from a sliding one, grass and
   needles where those are what the ground is made of, gravel chips on
   scree, and a ring of dust at a landing. main forwards only what a snapshot
   cannot show, a body hitting the ground, through `emit`.

   Particles age on simulated time (frame.dt × frame.timeScale), so a clod
   thrown in the crash's slow motion hangs in the air with everything else. */
import { PARTICLES } from './config.js';
import { SURFACES } from './surfaces.js';

const G = 9.81;
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => a + (b - a) * t;
const float = (v) => v.toFixed(4);
const vec3 = (v) => `vec3(${v.map(float).join(', ')})`;

function shaders(pars) {
  const P = PARTICLES;
  const vertexShader = /* glsl */`
    ${pars}
    uniform float uNow;
    attribute vec4 aSpawn;   // where it was born, and when
    attribute vec4 aVel;     // its velocity then, and how long it lives
    attribute vec4 aShape;   // size at birth and at death, air drag (1/s), fall (m/s²)
    attribute vec4 aColor;   // albedo, and a puff's opacity
    varying vec2 vUv;
    varying vec4 vBase;      // skylight on it, through the air; alpha
    varying vec3 vSun;       // sunlight on a face turned to the sun, through the air
    varying vec3 vToSun;     // in view space
    varying vec3 vKind;      // hard?, height above its ground in fade lengths, a random number

    void main() {
      float age = uNow - aSpawn.w;
      // Dead or unborn: outside the clip volume, before any light is looked up.
      if (age < 0.0 || age >= aVel.w) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        return;
      }
      float t = age / aVel.w;
      float drag = aShape.z, fall = aShape.w;
      // Only things heavy enough to fall are solid; dust floats.
      float hard = step(1.0, fall);
      // Motion under linear drag and gravity, in closed form.
      float coast = (1.0 - exp(-drag * age)) / drag;
      vec3 centre = aSpawn.xyz + aVel.xyz * coast - vec3(0.0, fall * (age - coast) / drag, 0.0);
      // A puff swells quickly, then slowly; a lump shrinks to nothing as it dies.
      float size = mix(aShape.x, aShape.y, sqrt(t)) * (1.0 - hard * smoothstep(0.7, 1.0, t));
      /* Dust rides the breeze, and its card is carried up as it grows so
         that most of it stays above the ground it came from. */
      centre += (1.0 - hard) * (${vec3(P.wind)} * age + vec3(0.0, 0.3 * size, 0.0));

      vec4 view = viewMatrix * vec4(centre, 1.0);
      view.xy += position.xy * (0.5 * size);
      /* A puff the lens is passing through would fill the screen with one
         flat grey card; it thins out over the last couple of metres instead. */
      float near = smoothstep(${float(P.lensFade[0])}, ${float(P.lensFade[1])}, -view.z);
      gl_Position = projectionMatrix * view;
      vUv = position.xy;

      // This corner's height over the particle's birthplace, from the camera's axes.
      float above = centre.y - aSpawn.y
        + 0.5 * size * (position.x * viewMatrix[1][0] + position.y * viewMatrix[1][1]);
      vKind = vec3(hard, above / (size * ${float(P.floorFade)}), fract(float(gl_InstanceID) * 0.618034));

      /* Lit once per particle, not per pixel: a puff near the lens covers a
         good part of the screen and its light is one value. */
      float sun = steilSun(centre);
      float toward = max(dot(normalize(centre - cameraPosition), uSunDir), 0.0);
      float glow = ${float(P.sunShare)} + (1.0 - hard) * ${float(P.forward)} * toward * toward * toward * toward;
      vec3 air = steilFog(vec3(0.0), centre);
      vSun = steilFog(aColor.rgb * uSunColor * (sun * glow * 0.3183), centre) - air;
      float alpha = mix(aColor.a * near * smoothstep(0.0, 0.1, t) * (1.0 - t) * sqrt(1.0 - t), 1.0, hard);
      vBase = vec4(steilFog(aColor.rgb * ${vec3(P.skyLight)}, centre), alpha);
      vToSun = mat3(viewMatrix) * uSunDir;
    }
  `;
  const fragmentShader = /* glsl */`
    varying vec2 vUv;
    varying vec4 vBase;
    varying vec3 vSun;
    varying vec3 vToSun;
    varying vec3 vKind;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }
    float lumps(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    void main() {
      float r = length(vUv);
      // The same noise gives a puff its ragged edge and a clod its shape.
      float lump = lumps(vUv * 1.9 + vKind.z * 53.0);
      if (vKind.x > 0.5) {
        if (r + 0.5 * lump > 1.0) discard;
        gl_FragColor = vec4(vBase.rgb + vSun, 1.0);
      } else {
        // The ragged edge, held inside the card so that none of the card's own square shows.
        float body = smoothstep(1.0, 0.2, r + 0.6 * (lump - 0.5)) * smoothstep(1.0, 0.7, r);
        // Shaded as the ball the card stands for: a lit side and a side in its own shade.
        vec3 normal = vec3(vUv, sqrt(max(0.0, 1.0 - r * r)));
        float lit = 0.62 + 0.38 * dot(normal, vToSun);
        gl_FragColor = vec4(vBase.rgb + vSun * lit, vBase.a * body * clamp(vKind.y, 0.0, 1.0));
      }
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <premultiplied_alpha_fragment>
    }
  `;
  return { vertexShader, fragmentShader };
}

export function createParticles(THREE, ctx) {
  const P = PARTICLES;
  const capacity = P.capacity[ctx.tier];

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = capacity;
  const attributes = ['aSpawn', 'aVel', 'aShape', 'aColor'].map((name) => {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
    return attribute;
  });
  const [spawnAt, velocity, shape, color] = attributes.map((attribute) => attribute.array);

  const uniforms = { ...ctx.atmosphere.uniforms, uNow: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    ...shaders(ctx.atmosphere.glsl.pars),
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'particles';
  // Where the particles are is known only to the vertex shader.
  mesh.frustumCulled = false;
  ctx.scene.add(mesh);

  let now = 0;          // seconds of simulated time; what particles age on
  let born = 0;         // the birth time spawn() writes
  let head = 0;         // the next slot of the ring
  let pending = 0;      // slots written since the last upload
  let epoch = -1;
  let airborne = false;
  let fallX = 0, fallY = 0, fallZ = 0;
  // Fractions of a particle owed, per wheel: haze, dust, clods, bits, chips.
  const owed = new Float32Array(10);
  // Where each tyre touched the ground last frame, if it did; NaN if not.
  const trace = new Float64Array(6).fill(NaN);
  let bx = 0, by = 0, bz = 0;   // where along that stretch a particle is born
  const under = {};
  let puffsLeft = P.impact.budget;   // of this crash's impact dust
  let lastHit = -Infinity, hitX = 0, hitZ = 0;

  // Seeded, so a capture of the same ride shows the same dust.
  let seed = 0x2f6e2b1;
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 8) / 16777216;
  }

  function spawn(x, y, z, vx, vy, vz, life, size0, size1, drag, fall, r, g, b, a) {
    const i = head * 4;
    spawnAt[i] = x; spawnAt[i + 1] = y; spawnAt[i + 2] = z; spawnAt[i + 3] = born;
    velocity[i] = vx; velocity[i + 1] = vy; velocity[i + 2] = vz; velocity[i + 3] = life;
    shape[i] = size0; shape[i + 1] = size1; shape[i + 2] = drag; shape[i + 3] = fall;
    color[i] = r; color[i + 1] = g; color[i + 2] = b; color[i + 3] = a;
    head = (head + 1) % capacity;
    pending += 1;
  }

  /* One puff of the dust of `surface`. `look` is PARTICLES.roll, .skid or .impact.cloud. */
  function dust(surface, look, strength, x, y, z, vx, vy, vz) {
    const tint = SURFACES[surface].dust;
    spawn(
      x + (rand() - 0.5) * 0.2, y, z + (rand() - 0.5) * 0.2, vx, vy, vz,
      mix(look.life[0], look.life[1], rand()),
      look.size[0] * (0.8 + 0.4 * rand()), look.size[1] * (0.75 + 0.5 * rand()), P.dustDrag, 0,
      mix(tint[0], P.pale[0], P.paleShare), mix(tint[1], P.pale[1], P.paleShare), mix(tint[2], P.pale[2], P.paleShare),
      look.alpha * strength * (0.7 + 0.6 * rand()),
    );
  }

  /* One solid thing thrown from (x, y, z): `look` is .clods, .bits or .chips. */
  function lump(look, shade, tint, x, y, z, vx, vy, vz) {
    const fall = look.fall ?? G;
    const up = vy + mix(look.up[0], look.up[1], rand());
    // Mostly small ones.
    const size = mix(look.size[0], look.size[1], rand() * rand());
    spawn(
      x, y + 0.03, z,
      vx + (rand() - 0.5) * 2 * look.spread, up, vz + (rand() - 0.5) * 2 * look.spread,
      // Gone by the time it would be back on the ground, so none is seen to sink into it.
      Math.min(look.life * (0.6 + 0.4 * rand()), 2 * up / fall + 0.08),
      size, size, look.drag, fall,
      tint[0] * shade, tint[1] * shade, tint[2] * shade, 1,
    );
  }

  // How hard a tyre is sliding sideways, 0..1.
  const side = (slip) => sat((Math.abs(slip) - P.slip[0]) / (P.slip[1] - P.slip[0]));

  function take(slot, amount) {
    owed[slot] += amount;
    const whole = Math.floor(owed[slot]);
    owed[slot] -= whole;
    return whole;
  }

  /* Births are spread along the stretch the tyre covered in the frame and
     over the frame's time, `u` of the way through it: born all at one point
     and instant, a slow frame rate would leave the dust in beads. */
  function along(which, u, x, y, z, dt) {
    const t = which * 3;
    // A tyre that has only just touched down came from nowhere.
    if (Number.isNaN(trace[t])) {
      bx = x; by = y; bz = z;
      born = now;
      return;
    }
    bx = mix(trace[t], x, u); by = mix(trace[t + 1], y, u); bz = mix(trace[t + 2], z, u);
    born = now - (1 - u) * dt;
  }

  // This frame's share of `rate` lumps a second from one tyre.
  function scatter(which, slot, rate, look, shade, tint, x, y, z, px, pz, dt) {
    const count = take(slot, rate * dt);
    for (let n = count; n > 0; n--) {
      along(which, (n - rand()) / count, x, y, z, dt);
      lump(look, shade, tint, bx, by, bz, px, 0, pz);
    }
  }

  /* What one tyre throws up this frame. `slide` 0..1 is how hard it is
     sliding, `slip` its sideways speed over the ground (+ left). */
  function wheel(which, snap, dt, share, x, y, z, contact, surface, slide, slip) {
    if (contact < 0.5) {
      trace[which * 3] = NaN;
      return;
    }
    const gives = P.surfaces[surface];
    const speed = Math.hypot(snap.vx, snap.vz);
    const slot = which * 5;
    // Left of the direction of travel, on the ground.
    const lx = speed > 0.5 ? snap.vz / speed : 0, lz = speed > 0.5 ? -snap.vx / speed : 0;

    // The rear tyre alone leaves the haze: the front one's would be hidden by the bike.
    if (which === 0) {
      const fast = sat(speed / P.roll.speed);
      const count = take(slot, P.roll.rate * gives.dust * fast * share * dt);
      for (let n = count; n > 0; n--) {
        along(which, (n - rand()) / count, x, y, z, dt);
        dust(surface, P.roll, gives.dust * fast, bx, by, bz,
          snap.vx * 0.12 + (rand() - 0.5) * 0.7, mix(P.roll.rise[0], P.roll.rise[1], rand()), snap.vz * 0.12 + (rand() - 0.5) * 0.7);
      }
    }
    if (slide > 0) {
      // A sliding tyre ploughs dirt the way it slides and drags some along with it.
      const px = snap.vx * 0.2 + lx * slip * 0.5, pz = snap.vz * 0.2 + lz * slip * 0.5;
      const count = take(slot + 1, P.skid.rate * gives.dust * slide * share * dt);
      for (let n = count; n > 0; n--) {
        along(which, (n - rand()) / count, x, y, z, dt);
        dust(surface, P.skid, sat(0.4 + gives.dust),
          bx, by, bz, px + (rand() - 0.5) * 1.4, mix(P.skid.rise[0], P.skid.rise[1], rand()), pz + (rand() - 0.5) * 1.4);
      }
      // Someone who asked for less motion gets the dust, thinned, and nothing that flies.
      if (share === 1) {
        const tint = SURFACES[surface].dust;
        scatter(which, slot + 2, P.clods.rate * gives.clods * slide, P.clods, 0.8, tint, x, y, z, px, pz, dt);
        scatter(which, slot + 3, P.bits.rate * gives.bits * slide, P.bits, 1.3, tint, x, y, z, px, pz, dt);
        scatter(which, slot + 4, P.chips.rate * gives.chips * slide, P.chips, P.chipTint, tint, x, y, z, px, pz, dt);
      }
    }
    trace[which * 3] = x; trace[which * 3 + 1] = y; trace[which * 3 + 2] = z;
  }

  /* A ring of dust rolling outward from a blow to the ground at (x, y, z),
     and the lumps it knocks loose. `look` is PARTICLES.land or .impact, and
     `cloud` the look of its dust; (vx, vz) is what the thing that hit was
     doing along the ground. At most `most` puffs; returns how many it made. */
  function burst(look, cloud, strength, share, surface, x, y, z, vx, vz, most) {
    const gives = P.surfaces[surface];
    born = now;
    const puffs = Math.min(most, Math.round(look.puffs * strength * gives.dust * share));
    for (let n = puffs; n > 0; n--) {
      const angle = rand() * Math.PI * 2;
      const out = look.burst * strength * (0.4 + 0.6 * rand());
      dust(surface, cloud, sat(0.4 + gives.dust), x + Math.sin(angle) * 0.15, y, z + Math.cos(angle) * 0.15,
        vx * 0.15 + Math.sin(angle) * out, 0.3 + rand() * 0.6, vz * 0.15 + Math.cos(angle) * out);
    }
    if (share < 1) return puffs;
    const tint = SURFACES[surface].dust;
    for (let n = Math.round(look.clods * strength * gives.clods); n > 0; n--) lump(P.clods, 0.8, tint, x, y, z, vx * 0.2, 0, vz * 0.2);
    for (let n = Math.round(look.clods * strength * gives.bits); n > 0; n--) lump(P.bits, 1.3, tint, x, y, z, vx * 0.2, 0, vz * 0.2);
    for (let n = Math.round(look.clods * 0.5 * strength * gives.chips); n > 0; n--) lump(P.chips, P.chipTint, tint, x, y, z, vx * 0.2, 0, vz * 0.2);
    return puffs;
  }

  // Hands the slots born since the last frame to the GPU, and no others.
  function flush() {
    if (pending === 0) return;
    const count = Math.min(pending, capacity);
    const first = (head - count + capacity) % capacity;
    const before = Math.min(count, capacity - first);
    for (let i = 0; i < attributes.length; i++) {
      attributes[i].addUpdateRange(first * 4, before * 4);
      // The ring wrapped: the rest are at its start.
      if (before < count) attributes[i].addUpdateRange(0, (count - before) * 4);
      attributes[i].needsUpdate = true;
    }
    pending = 0;
  }

  function update(frame) {
    const { snap } = frame;
    const dt = frame.dt * frame.timeScale;
    // Riding again: the next crash has its own dust to spend.
    if (snap.mode !== 2) puffsLeft = P.impact.budget;
    if (dt > 0) {
      now += dt;
      uniforms.uNow.value = now;
      // A respawn drops the bike onto the trail; that is not a landing, nor a skid from where it was.
      if (snap.epoch !== epoch) {
        epoch = snap.epoch;
        airborne = false;
        trace[0] = trace[3] = NaN;
      }
      const share = frame.reducedMotion ? 0.5 : 1;
      if (snap.mode === 2) {
        trace[0] = trace[3] = NaN;
      } else {
        wheel(0, snap, dt, share, snap.cRx, snap.cRy, snap.cRz, snap.contactR, snap.surfaceR,
          Math.max(snap.skidR, side(snap.slipR)), snap.slipR);
        wheel(1, snap, dt, share, snap.cFx, snap.cFy, snap.cFz, snap.contactF, snap.surfaceF,
          side(snap.slipF), snap.slipF);
      }
      /* A landing, sized by how fast the bike met the ground: its velocity
         from the last frame in the air against the normal it landed on. */
      if (snap.mode === 1) {
        airborne = snap.airTime > P.land.minAir;
        fallX = snap.vx; fallY = snap.vy; fallZ = snap.vz;
      } else {
        if (airborne && snap.mode === 0) {
          const strength = sat(-(fallX * snap.nx + fallY * snap.ny + fallZ * snap.nz) / P.land.speed);
          burst(P.land, P.skid, strength, share, snap.surfaceR, snap.cRx, snap.cRy, snap.cRz, snap.vx, snap.vz, Infinity);
          burst(P.land, P.skid, strength, share, snap.surfaceF, snap.cFx, snap.cFy, snap.cFz, snap.vx, snap.vz, Infinity);
        }
        airborne = false;
      }
    }
    flush();
  }

  /* For what the snapshot cannot show. kind 'impact': a body hit the ground
     at (x, y, z) moving at (vx, vy, vz); amount 0..1 is how hard. */
  function emit(kind, x, y, z, vx, vy, vz, amount) {
    if (kind !== 'impact') return;
    ctx.ground.sample(x, z, null, under);
    // A body that struck a trunk or the top of a boulder raises no dust from the soil below it.
    if (y - under.y > P.impact.reach) return;
    /* A falling rider strikes the ground a dozen times in a heartbeat, most
       of them in one spot: those blows share one cloud, and a whole crash
       spends at most `budget` puffs, so the rider is never lost in it. */
    const merged = now - lastHit < P.impact.merge[0] && Math.hypot(x - hitX, z - hitZ) < P.impact.merge[1];
    if (!merged) {
      lastHit = now;
      hitX = x; hitZ = z;
    }
    puffsLeft -= burst(P.impact, P.impact.cloud, sat(amount), reduced.matches ? 0.5 : 1, under.surface,
      x, under.y, z, vx, vz, merged ? 0 : puffsLeft);
  }

  // `emit` arrives between frames, with no frame to say whether motion is reduced.
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  return { ready: Promise.resolve(), update, emit };
}
