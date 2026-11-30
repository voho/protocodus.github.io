/* THE AIR, THE SUN AND WHAT THEY DO TO EVERY SURFACE.

   The sun never moves, so everything about the sky is worked out once at
   boot from one small scattering model: the picture of the sky, the light
   it sheds (a PMREM of that picture), the sun's colour after its trip
   through the air, and the constants of the fog. All four come from the
   same numbers, which is why a ridge fades into exactly the haze that is
   drawn behind it.

   Per frame there are two shadow maps. The sun's box (80 m, three's own
   DirectionalLight shadow, so `castShadow`, `shadowSide`,
   `customDepthMaterial` and alpha-tested depth all work as usual, and the
   pass runs inside post's one scene render) and the rider's (4 m, drawn in
   renderShadows() from the RIDER_CASTER layer, every frame). `apply()` is
   the one place a material meets any of it. */
import { hash2 } from './noise.js';

/* Meshes on this layer are drawn into the rider's shadow map, and should
   not also set `castShadow` (that would put them in the sun's box as a
   second, blurred copy):  mesh.layers.enable(RIDER_CASTER). */
export const RIDER_CASTER = 3;

// The three wavelengths the scattering constants are quoted for, in nm.
const WAVELENGTH = [680, 550, 440];
const EARTH = 6360e3;
// Above 60 km there is e^-7.5 of the air left; the march stops there.
const AIR_TOP = 60e3;
const MARCH_STEPS = 96;

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* Single scattering in air whose two constituents thin exponentially with
   height, plus one more bounce taken as uniform. Because the sun is high
   (its own path through the air can be treated as plane-parallel), the
   integral along a view ray splits into three numbers per colour that
   depend on the ray's elevation alone; the azimuth only enters through the
   two phase functions. That is what makes a 512x256 bake cost milliseconds.

   Returns radiances in units where a white card lying in the sun is
   SKY.sunlitWhite. */
export function createSkyModel(SKY, rows = 128) {
  const sun = SKY.sunDir;
  const HR = SKY.rayleighHeight, HM = SKY.hazeHeight, g = SKY.hazeG;
  // Per metre at SKY.altitude, which is height zero from here on.
  const betaR = SKY.rayleigh.map((b) => b * Math.exp(-SKY.altitude / HR));
  const betaM = WAVELENGTH.map((nm) => SKY.haze * (550 / nm) ** SKY.hazeAngstrom);
  const phaseR = (mu) => 3 / (16 * Math.PI) * (1 + mu * mu);
  const phaseM = (mu) => SKY.hazeAlbedo * (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * mu) ** 1.5);

  /* For a ray leaving at elevation asin(sinEl), per colour:
     [0..2] ∫ T·ρR·Tsun   [3..5] ∫ T·ρM·Tsun   [6..8] ∫ T·(scattering coefficient).
     Steps grow quadratically (90 m at the eye, tens of km at the top), and
     each step is integrated exactly for a constant medium, so the first
     optically thick kilometres of a horizontal ray are not undersampled. */
  function march(sinEl, out) {
    const r0 = EARTH + SKY.altitude, top = EARTH + AIR_TOP;
    const reach = -r0 * sinEl + Math.sqrt(r0 * r0 * sinEl * sinEl + top * top - r0 * r0);
    const T = [1, 1, 1];
    let t0 = 0;
    for (let i = 1; i <= MARCH_STEPS; i++) {
      const t1 = reach * (i / MARCH_STEPS) ** 2, dt = t1 - t0, t = 0.5 * (t0 + t1);
      const y = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * sinEl) - r0;
      const dR = Math.exp(-y / HR), dM = Math.exp(-y / HM);
      for (let c = 0; c < 3; c++) {
        const ext = betaR[c] * dR + betaM[c] * dM;
        const fade = Math.exp(-ext * dt);
        const seen = T[c] * (1 - fade) / ext;
        // The column of air between this point and the sun.
        const lit = Math.exp(-(betaR[c] * HR * dR + betaM[c] * HM * dM) / sun[1]);
        out[c] += seen * dR * lit;
        out[3 + c] += seen * dM * lit;
        out[6 + c] += seen * (betaR[c] * dR + SKY.hazeAlbedo * betaM[c] * dM);
        T[c] *= fade;
      }
      t0 = t1;
    }
  }
  const table = new Float64Array((rows + 1) * 9);
  for (let k = 0; k <= rows; k++) march(Math.sin(k / rows * Math.PI / 2), table.subarray(k * 9, k * 9 + 9));

  // Sunlight left after the air above SKY.altitude, for unit sunlight above it.
  const sunIrradiance = betaR.map((b, c) => Math.exp(-(b * HR + betaM[c] * HM) / sun[1]));
  const ambient = [0, 0, 0];
  const unit = [1, 1, 1];

  // Radiance of the sky in a unit direction with y >= 0.
  function radiance(x, y, z, out) {
    const mu = x * sun[0] + y * sun[1] + z * sun[2];
    const pR = phaseR(mu), pM = phaseM(mu);
    const f = Math.asin(Math.min(1, Math.max(0, y))) / (Math.PI / 2) * rows;
    const k = Math.min(rows - 1, Math.floor(f)), w = f - k;
    for (let c = 0; c < 3; c++) {
      const a = k * 9 + c, b = a + 9;
      const iR = table[a] + (table[b] - table[a]) * w;
      const iM = table[a + 3] + (table[b + 3] - table[a + 3]) * w;
      const iA = table[a + 6] + (table[b + 6] - table[a + 6]) * w;
      out[c] = unit[c] * (betaR[c] * pR * iR + betaM[c] * pM * iM) + ambient[c] * iA;
    }
    return out;
  }

  /* The sky's irradiance on level ground, and its radiance averaged over
     the whole sphere with the lower half left black. */
  function gather() {
    const irradiance = [0, 0, 0], mean = [0, 0, 0], L = [0, 0, 0];
    const NE = 24, NA = 48;
    for (let i = 0; i < NE; i++) {
      const el = (i + 0.5) / NE * Math.PI / 2, ce = Math.cos(el), se = Math.sin(el);
      const solid = ce * (Math.PI / 2 / NE) * (2 * Math.PI / NA);
      for (let j = 0; j < NA; j++) {
        const az = (j + 0.5) / NA * 2 * Math.PI;
        radiance(ce * Math.cos(az), se, ce * Math.sin(az), L);
        for (let c = 0; c < 3; c++) {
          irradiance[c] += L[c] * se * solid;
          mean[c] += L[c] * solid / (4 * Math.PI);
        }
      }
    }
    return { irradiance, mean };
  }
  const groundFrom = (sky) => SKY.ground.map((a, c) => a / Math.PI * (sunIrradiance[c] * sun[1] + sky[c]));

  /* The second bounce: light already scattered once, from the sky above and
     the mountain below, scattered again on its way to the eye. Without it
     the haze away from the sun is too dark and too saturated. The ground's
     share goes in as grey: a mountain is a patchwork, not the uniform green
     plate this averages it to, and taken in colour it turned every distant
     slope teal instead of blue. */
  const once = gather();
  const groundOnce = groundFrom(once.irradiance);
  const groundGrey = 0.2126 * groundOnce[0] + 0.7152 * groundOnce[1] + 0.0722 * groundOnce[2];
  for (let c = 0; c < 3; c++) ambient[c] = once.mean[c] + 0.5 * groundGrey;
  const skyIrradiance = gather().irradiance;

  /* Scaled per colour so that a white card lying in the sun comes out
     neutral: the white balance a photographer sets for daylight. The sun
     alone is then slightly warm and the sky's share slightly blue, which is
     where the colour of a shadow comes from. */
  for (let c = 0; c < 3; c++) {
    unit[c] = Math.PI * SKY.sunlitWhite / (sunIrradiance[c] * sun[1] + skyIrradiance[c]);
    ambient[c] *= unit[c];
    sunIrradiance[c] *= unit[c];
    skyIrradiance[c] *= unit[c];
  }
  return {
    radiance, sunIrradiance, skyIrradiance, ambient, betaR, betaM,
    // What the sky sees looking down: the mountain in sun and skylight.
    ground: groundFrom(skyIrradiance),
  };
}

/* The model as an equirectangular picture, RGBA float, row 0 at the nadir,
   laid out as three's equirectUv() reads it. Below the horizon it is the
   ground, seen through more and more haze toward the horizon: that half is
   what lights the underside of things. No sun disc: the DirectionalLight is
   the sun, and a disc in here would be counted twice. */
export function bakeSky(model, width = 512, height = 256) {
  const data = new Float32Array(width * height * 4);
  const L = [0, 0, 0];
  for (let j = 0; j < height; j++) {
    const el = ((j + 0.5) / height - 0.5) * Math.PI;
    const up = Math.max(el, 0), ce = Math.cos(up), se = Math.sin(up);
    // Haze alone for the first three degrees: that is distant land.
    const below = smoothstep(-0.05, -0.35, el);
    for (let i = 0; i < width; i++) {
      const az = ((i + 0.5) / width - 0.5) * 2 * Math.PI;
      model.radiance(ce * Math.cos(az), se, ce * Math.sin(az), L);
      const o = (j * width + i) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = L[c] + (model.ground[c] - L[c]) * below;
      data[o + 3] = 1;
    }
  }
  return data;
}

function tiledNoise(x, y, period, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = ix % period, x1 = (ix + 1) % period, y0 = iy % period, y1 = (iy + 1) % period;
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a + (a - b - c + d) * u) * v;
}

function tiledFbm(u, v, period, octaves, seed) {
  let sum = 0, amp = 0.5, total = 0;
  for (let o = 0; o < octaves; o++, period *= 2, amp *= 0.5) {
    sum += amp * tiledNoise(u * period, v * period, period, seed + o);
    total += amp;
  }
  return sum / total;
}

/* The tiling noise plate, RGBA8.
   R: cloud cover, remapped so that exactly `cover` of the plate is above
      0.5 with a soft ramp either side (the dome and the ground shadow both
      threshold it there, so they agree).
   G: fine billows, sixteen cells across. B: a slow field, two cells across.
   G and B are plain fBm centred on 0.5 for anyone who needs tiling noise;
   the terrain reads its macro variation from this plate. */
export function bakeCloud(size, cover) {
  const data = new Uint8Array(size * size * 4);
  const shape = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / size, v = j / size, o = (j * size + i) * 4;
      shape[j * size + i] = tiledFbm(u, v, 4, 5, 11);
      data[o + 1] = Math.round(255 * tiledFbm(u, v, 16, 4, 23));
      data[o + 2] = Math.round(255 * tiledFbm(u, v, 2, 6, 37));
      data[o + 3] = 255;
    }
  }
  const sorted = Float32Array.from(shape).sort();
  const threshold = sorted[Math.floor((1 - cover) * (sorted.length - 1))];
  // 4 puts the ramp's ends about 100 m either side of a cloud's edge.
  for (let k = 0; k < shape.length; k++) {
    data[k * 4] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (shape[k] - threshold) * 4)));
  }
  return data;
}

// A GLSL float or vec3 literal.
function glsl(value) {
  if (Array.isArray(value)) return `vec3(${value.map(glsl).join(', ')})`;
  const text = Number(value).toPrecision(8);
  return /[.e]/.test(text) ? text : `${text}.0`;
}

export function createAtmosphere(THREE, ctx) {
  const { renderer, scene, camera, tier } = ctx;
  const { SKY } = ctx.config;
  const { cloud: CLOUD, shadow: SHADOW } = SKY;
  const sunDir = new THREE.Vector3(...SKY.sunDir);
  const model = createSkyModel(SKY);

  /* --- the sky as a texture, and the light it sheds ---------------------- */

  const skyTexture = new THREE.DataTexture(
    Uint16Array.from(bakeSky(model), THREE.DataUtils.toHalfFloat), 512, 256, THREE.RGBAFormat, THREE.HalfFloatType,
  );
  skyTexture.mapping = THREE.EquirectangularReflectionMapping;
  // The seam at due west is filtered across, not clamped.
  skyTexture.wrapS = THREE.RepeatWrapping;
  skyTexture.minFilter = skyTexture.magFilter = THREE.LinearFilter;
  skyTexture.needsUpdate = true;

  let environment = null;
  function bakeEnvironment() {
    const pmrem = new THREE.PMREMGenerator(renderer);
    environment = pmrem.fromEquirectangular(skyTexture);
    pmrem.dispose();
    scene.environment = environment.texture;
  }
  bakeEnvironment();

  const cloudTexture = new THREE.DataTexture(bakeCloud(256, CLOUD.cover), 256, 256);
  cloudTexture.wrapS = cloudTexture.wrapT = THREE.RepeatWrapping;
  cloudTexture.magFilter = THREE.LinearFilter;
  cloudTexture.minFilter = THREE.LinearMipmapLinearFilter;
  cloudTexture.generateMipmaps = true;
  cloudTexture.needsUpdate = true;

  // Until terrain-build delivers the far mask: lit everywhere.
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;

  /* The terrain build's far mask (RG8, R = terrain shadow, G = caster blobs)
     and the world rectangle [minX, minZ, w, h] it covers. Beyond the
     rectangle the edge texels repeat, which is why the far mesh passes
     `farShadow: false` and relies on its own baked shadow. Mipmapped: from
     the trail the mask is seen at grazing angles, and its blobs would
     shimmer as the camera moves. */
  function setFarShadow(data, [minX, minZ, w, h]) {
    const size = Math.round(Math.sqrt(data.length / 2));
    const texture = new THREE.DataTexture(data, size, size, THREE.RGFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    if (uniforms.uFarShadow.value !== white) uniforms.uFarShadow.value.dispose();
    uniforms.uFarShadow.value = texture;
    uniforms.uFarRect.value.set(minX, minZ, 1 / w, 1 / h);
  }

  /* --- the sun and its two boxes ----------------------------------------- */

  /* A depth map read through a comparing, filtering sampler, built the way
     three builds a PCF shadow map, but with an R8 colour buffer rather than
     the default RGBA8: nothing reads the colour, and a tiled GPU still has
     to store it every time the map is drawn. */
  function depthMap(size) {
    const target = new THREE.WebGLRenderTarget(size, size, { format: THREE.RedFormat });
    target.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    target.depthTexture.compareFunction = THREE.LessEqualCompare;
    target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.LinearFilter;
    return target;
  }

  const peak = Math.max(...model.sunIrradiance);
  const sun = new THREE.DirectionalLight(new THREE.Color(...model.sunIrradiance.map((v) => v / peak)), peak);
  const sunSize = SHADOW.size[tier];
  sun.castShadow = true;
  sun.shadow.mapSize.set(sunSize, sunSize);
  /* Three would make this map itself on its first shadow pass. Made here
     instead, so that uSunShadow is a shadow texture from the first program
     on: a shadow sampler with any other texture bound fails the draw. */
  sun.shadow.map = depthMap(sunSize);
  const sunCamera = sun.shadow.camera;
  sunCamera.left = sunCamera.bottom = -SHADOW.box / 2;
  sunCamera.right = sunCamera.top = SHADOW.box / 2;
  sunCamera.near = 1;
  sunCamera.far = 2 * SHADOW.reach;
  sunCamera.updateProjectionMatrix();
  scene.add(sun, sun.target);
  /* Seen by the rider's camera too, so its pass and the main one set up the
     same lights: otherwise three's light state changes twice a frame and
     every lit material has its program looked up afresh. renderShadows()
     disarms the sun's map before that pass, so the sun casts nothing in it. */
  sun.layers.enable(RIDER_CASTER);
  // The redraw cadence is decided here, per tier, in update().
  renderer.shadowMap.autoUpdate = false;

  /* The axes three's lookAt gives a camera looking down the sun with world
     up: the texel grid of the sun's map lies along these two. */
  const lightX = new THREE.Vector3(0, 1, 0).cross(sunDir).normalize();
  const lightY = new THREE.Vector3().crossVectors(sunDir, lightX);
  const focus = new THREE.Vector3();

  /* Centres the sun's box ahead of the rider, in whole texels of its own
     map: a box that slid by fractions of a texel would make every shadow
     edge crawl as the rider moves. */
  function aimSun(snap) {
    const lead = SHADOW.lead * Math.min(1, snap.speed / SHADOW.leadSpeed) / Math.max(snap.speed, 1e-6);
    focus.set(snap.px + snap.vx * lead, snap.py + snap.vy * lead, snap.pz + snap.vz * lead);
    const texel = SHADOW.box / sunSize;
    const x = Math.round(focus.dot(lightX) / texel) * texel;
    const y = Math.round(focus.dot(lightY) / texel) * texel;
    const z = focus.dot(sunDir);
    focus.set(0, 0, 0).addScaledVector(lightX, x).addScaledVector(lightY, y).addScaledVector(sunDir, z);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(sunDir, SHADOW.reach);
  }

  const riderTarget = depthMap(SHADOW.riderSize);
  const riderHalf = SHADOW.riderBox / 2;
  const riderCamera = new THREE.OrthographicCamera(-riderHalf, riderHalf, riderHalf, -riderHalf, 1, 2 * SHADOW.riderReach);
  riderCamera.layers.set(RIDER_CASTER);
  /* Both faces: the rider is made of mirrored halves and thin parts, and a
     map of front faces alone would lose whichever were wound the other way. */
  const riderDepth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false });
  // NDC to texture space, as three builds its own shadow matrices.
  const toTexture = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const frameUp = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();

  function aimRider(snap) {
    const bodies = snap.ragdoll;
    if (snap.mode === 2 && (bodies[7] !== 0 || bodies[9] !== 0)) {
      /* Crashed, the rider has left the bike and the camera follows the
         torso (body 1 of the ragdoll), so the box does too. The bike keeps
         its shadow only while it lies within two metres. */
      focus.set(bodies[7], bodies[8], bodies[9]);
    } else {
      // The middle of bike plus rider is about 0.55 m above the bottom
      // bracket, along the frame's own up: it leans and flips with them.
      frameUp.set(0, 0.55, 0).applyQuaternion(quaternion.set(snap.qx, snap.qy, snap.qz, snap.qw));
      focus.set(snap.px, snap.py, snap.pz).add(frameUp);
    }
    riderCamera.position.copy(focus).addScaledVector(sunDir, SHADOW.riderReach);
    riderCamera.lookAt(focus);
    riderCamera.updateMatrixWorld();
    uniforms.uRiderShadowMatrix.value.copy(toTexture)
      .multiply(riderCamera.projectionMatrix).multiply(riderCamera.matrixWorldInverse);
  }

  /* --- what every shader shares ------------------------------------------ */

  /* One object, handed to every program by reference. The first twelve
     names are frozen (DESIGN 4.2); the sun's map and matrix are the same
     kind of pair as the rider's. uSunColor is the sun's irradiance (colour
     times intensity), uFogParams.xy the density of clean air and of haze at
     the camera relative to SKY.altitude. */
  const uniforms = {
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(...model.sunIrradiance) },
    uSkyEq: { value: skyTexture },
    uFogParams: { value: new THREE.Vector4(1, 1, 0, 0) },
    uFarShadow: { value: white },
    uFarRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    uCloud: { value: cloudTexture },
    uCloudOffset: { value: new THREE.Vector2() },
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uRiderShadow: { value: riderTarget.depthTexture },
    uRiderShadowMatrix: { value: new THREE.Matrix4() },
    uSunShadow: { value: sun.shadow.map.depthTexture },
    uSunShadowMatrix: { value: sun.shadow.matrix },
  };

  const declarations = /* glsl */`
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform sampler2D uSkyEq;
    uniform vec4 uFogParams;
    uniform sampler2D uFarShadow;
    uniform vec4 uFarRect;
    uniform sampler2D uCloud;
    uniform vec2 uCloudOffset;
    uniform float uTime;
    uniform vec3 uCamPos;
    uniform highp sampler2DShadow uRiderShadow;
    uniform mat4 uRiderShadowMatrix;
    uniform highp sampler2DShadow uSunShadow;
    uniform mat4 uSunShadowMatrix;

    // (1 - exp(-x)) / x, the mean density along a ray that climbs x scale heights.
    float steilColumn(float x) {
      return abs(x) < 1e-3 ? 1.0 : (1.0 - exp(-x)) / x;
    }

    /* What the air between the camera and worldPos does to a radiance: some
       is lost, and sunlight and skylight scattered into the ray are added.
       The same two media as the baked sky, so at the end of a long ray the
       result is the sky's own horizon colour in that direction: blue where
       clean air does the scattering, paler and warmer toward the sun where
       the haze does. No texture is read. */
    vec3 steilFog(vec3 color, vec3 worldPos) {
      vec3 ray = worldPos - uCamPos;
      float dist = length(ray);
      vec3 tauR = ${glsl(model.betaR)} * (dist * uFogParams.x * steilColumn(ray.y * ${glsl(1 / SKY.rayleighHeight)}));
      vec3 tauM = ${glsl(model.betaM)} * (dist * uFogParams.y * steilColumn(ray.y * ${glsl(1 / SKY.hazeHeight)}));
      vec3 tau = tauR + tauM;
      float mu = dot(ray, uSunDir) / max(dist, 1e-4);
      float pR = 0.0596831 * (1.0 + mu * mu);
      float lobe = ${glsl(1 + SKY.hazeG ** 2)} - ${glsl(2 * SKY.hazeG)} * mu;
      float pM = ${glsl(SKY.hazeAlbedo * (1 - SKY.hazeG ** 2) / (4 * Math.PI))} / (lobe * sqrt(lobe));
      vec3 ambient = ${glsl(model.ambient)};
      vec3 glow = (tauR * (uSunColor * pR + ambient) + tauM * (uSunColor * pM + ${glsl(SKY.hazeAlbedo)} * ambient))
        / max(tau, vec3(1e-9));
      vec3 through = exp(-tau);
      return color * through + glow * (1.0 - through);
    }

    /* A 3x3-texel tent in four taps, each a hardware 2x2 comparison: smooth
       without the per-pixel noise of a rotated disc, which nothing here
       would average away (there is no temporal pass). */
    float steilPcf(highp sampler2DShadow map, vec3 c, float size) {
      vec2 uv = c.xy * size;
      vec2 base = floor(uv + 0.5);
      vec2 st = uv + 0.5 - base;
      base -= 0.5;
      vec2 w0 = 3.0 - 2.0 * st, w1 = 1.0 + 2.0 * st;
      vec2 o0 = (2.0 - st) / w0 - 1.0, o1 = st / w1 + 1.0;
      // textureLod: these sit inside the callers' branches, and the maps have one level.
      return (
        w0.x * w0.y * textureLod(map, vec3((base + vec2(o0.x, o0.y)) / size, c.z), 0.0)
        + w1.x * w0.y * textureLod(map, vec3((base + vec2(o1.x, o0.y)) / size, c.z), 0.0)
        + w0.x * w1.y * textureLod(map, vec3((base + vec2(o0.x, o1.y)) / size, c.z), 0.0)
        + w1.x * w1.y * textureLod(map, vec3((base + vec2(o1.x, o1.y)) / size, c.z), 0.0)
      ) / 16.0;
    }
  `;

  /* The fraction of direct sun that reaches worldPos: 0 in shadow, 1 in the
     open. `normal` is the receiver's world normal, or zero when there is
     none (a particle in the air).

     Bias: the lookup is lifted off the receiver along its normal by a few
     texels of the map being read, times sin(angle to the sun). On a plane
     tilted any amount that buys exactly the depth the filter's reach needs,
     so a 40% slope facing away from the sun does not acne and a tyre on
     level ground does not float: at 3.9 mm a texel the rider's lift is a
     centimetre. */
  function sunFunction({ sunShadow, farShadow, blob, cloud, riderShadow }) {
    const sunLift = SHADOW.lift * SHADOW.box / sunSize;
    const riderLift = SHADOW.lift * SHADOW.riderBox / SHADOW.riderSize;
    return /* glsl */`
    float steilSun(vec3 worldPos, vec3 normal) {
      float ndl = dot(normal, uSunDir);
      vec3 lift = normal * (sign(ndl) * sqrt(max(0.0, 1.0 - ndl * ndl)));
      vec3 toSun = uSunDir * ${glsl(SHADOW.bias)};
      ${farShadow
    ? 'vec2 mask = texture(uFarShadow, (worldPos.xz - uFarRect.xy) * uFarRect.zw).rg;'
    : 'vec2 mask = vec2(1.0);'}
      float casters = ${blob ? 'mask.g' : '1.0'};
      ${sunShadow ? /* glsl */`
      vec3 c = (uSunShadowMatrix * vec4(worldPos + lift * ${glsl(sunLift)} + toSun, 1.0)).xyz;
      vec2 edge = min(c.xy, 1.0 - c.xy);
      float inBox = clamp(min(edge.x, edge.y) * ${glsl(SHADOW.box / SHADOW.fade)}, 0.0, 1.0);
      if (inBox > 0.0 && c.z < 1.0) casters = mix(casters, steilPcf(uSunShadow, c, ${glsl(sunSize)}), inBox);` : ''}
      float sun = mask.r * casters;
      ${cloud ? /* glsl */`
      // The cloud deck where the ray to the sun crosses it.
      vec2 deck = worldPos.xz + uSunDir.xz * ((${glsl(CLOUD.height)} - worldPos.y) / uSunDir.y);
      sun *= 1.0 - ${glsl(CLOUD.shade)} * smoothstep(0.35, 0.65, texture(uCloud, deck * ${glsl(1 / CLOUD.tile)} + uCloudOffset).r);` : ''}
      ${riderShadow ? /* glsl */`
      vec3 r = (uRiderShadowMatrix * vec4(worldPos + lift * ${glsl(riderLift)} + toSun, 1.0)).xyz;
      if (all(lessThan(abs(r - 0.5), vec3(0.5)))) sun *= steilPcf(uRiderShadow, r, ${glsl(SHADOW.riderSize)});` : ''}
      return sun;
    }
    float steilSun(vec3 worldPos) {
      return steilSun(worldPos, vec3(0.0));
    }
  `;
  }

  /* Three's light loop with the sun's own shadow lookup taken out and ours
     put in its place. The original is conditional on USE_SHADOWMAP and on
     the mesh's receiveShadow; ours is neither, so `receiveShadow` no longer
     means anything on an applied material. */
  const lightsChunk = (() => {
    const chunk = THREE.ShaderChunk.lights_fragment_begin;
    const from = chunk.indexOf('#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )');
    const to = chunk.indexOf('#endif', from) + '#endif'.length;
    if (from < 0) throw new Error('atmosphere: lights_fragment_begin is not the r185 chunk this patch was written for');
    return `float steilSunlight = steilSun(vWorldPos, transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix));
      ${chunk.slice(0, from)}directLight.color *= steilSunlight;${chunk.slice(to)}`;
  })();

  /* Which materials apply() has patched. Not userData.steil, which clone()
     copies while leaving the patch behind. */
  const patched = new WeakSet();

  /* Mandatory for every lit Mesh or Points material (DESIGN 4.2).
     opts = { key, patch(shader), uniforms, fog, sunShadow, farShadow, blob,
     cloud, riderShadow }, the six flags default true:
       sunShadow    the dynamic 80 m box
       farShadow    the baked far mask at all (R, terrain shadow)
       blob         its G channel, the baked caster blobs, outside the box;
                    false for anything tall (trees, buildings), which would
                    stand in its own blob
       cloud        drifting cloud shadows
       riderShadow  the rider's 4 m box
     The far mesh passes farShadow: false (its cover texture carries its own
     baked shadow, and it lies outside the mask). A material with no light
     loop (MeshBasicMaterial, PointsMaterial) gets the fog and vWorldPos
     only. */
  function apply(material, opts = {}) {
    if (patched.has(material)) return material;
    if (opts.patch && opts.key === undefined) throw new Error('atmosphere.apply: a patch needs a key');
    patched.add(material);
    material.userData.steil = true;
    const {
      fog = true, sunShadow = true, farShadow = true, blob = true, cloud = true, riderShadow = true,
    } = opts;
    const pars = declarations + sunFunction({ sunShadow, farShadow, blob, cloud, riderShadow });
    const earlier = material.onBeforeCompile;
    // Read before onBeforeCompile is replaced: for a stock material it is that function's text.
    const earlierKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, usedBy) => {
      earlier.call(material, shader, usedBy);
      Object.assign(shader.uniforms, uniforms, opts.uniforms);
      /* From the finished view-space position rather than modelMatrix:
         instancing, batching, skinning and any displacement a patch made
         are already in it. */
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
        .replace('#include <project_vertex>',
          '#include <project_vertex>\nvWorldPos = cameraPosition + mvPosition.xyz * mat3( viewMatrix );');
      let fragment = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWorldPos;\n${pars}`)
        .replace('#include <lights_fragment_begin>', lightsChunk);
      // Before the tone map and the output transfer, where three's own fog
      // comes after both: this fog is light, and adds in linear radiance.
      if (fog) {
        fragment = fragment.replace('#include <tonemapping_fragment>',
          'gl_FragColor.rgb = steilFog( gl_FragColor.rgb, vWorldPos );\n#include <tonemapping_fragment>');
      }
      shader.fragmentShader = fragment;
      opts.patch?.(shader);
    };
    /* Every applied material shares one onBeforeCompile text, which is what
       three keys its program cache on by default, so the key has to say
       what differs: the patch, the flags, and whatever the material's own
       key was (an earlier onBeforeCompile's text) before it was replaced. */
    const flags = [fog, sunShadow, farShadow, blob, cloud, riderShadow].map(Number).join('');
    material.customProgramCacheKey = () => `steil:${opts.key ?? ''}:${flags}:${earlierKey}`;
    // Three's own fog chunks would only compute a depth nobody reads.
    material.fog = false;
    material.needsUpdate = true;
    return material;
  }

  const pars = declarations
    + sunFunction({ sunShadow: true, farShadow: true, blob: true, cloud: true, riderShadow: true });

  /* --- the dome ----------------------------------------------------------- */

  const litCloud = model.sunIrradiance.map((e, c) => 0.85 * (e + model.skyIrradiance[c]) / Math.PI);
  /* A cumulus base is lit by the sky, the mountain below it (grey, for the
     reason the second bounce is) and what leaks through from above. */
  const groundGrey = 0.2126 * model.ground[0] + 0.7152 * model.ground[1] + 0.0722 * model.ground[2];
  const darkCloud = model.sunIrradiance.map(
    (e, c) => 0.85 * (0.22 * e + model.skyIrradiance[c] + Math.PI * groundGrey) / Math.PI,
  );
  /* One triangle over the whole view at the far plane, drawn after the
     opaques so that only the pixels left as sky pay for it. */
  const dome = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)),
    new THREE.ShaderMaterial({
      uniforms,
      depthWrite: false,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          gl_Position = vec4(position.xy, 1.0, 1.0);
          // Unprojected but not divided by w: only the direction is wanted,
          // and w at the far plane is a difference of two numbers near one.
          vDir = (inverse(projectionMatrix) * gl_Position).xyz * mat3(viewMatrix);
        }
      `,
      fragmentShader: /* glsl */`
        #include <common>
        ${pars}
        varying vec3 vDir;
        void main() {
          vec3 dir = normalize(vDir);
          vec3 color = texture(uSkyEq, equirectUv(dir)).rgb;

          // The chord to the sun's centre, which is the angle while it is small.
          float angle = length(dir - uSunDir);
          float r = angle * ${glsl(1 / SKY.discRadius)};
          float disc = (1.0 - ${glsl(SKY.discLimb)} * (1.0 - sqrt(max(0.0, 1.0 - r * r)))) * (1.0 - smoothstep(0.9, 1.0, r));
          vec3 sunlight = uSunColor * ${glsl(1 / Math.max(...model.sunIrradiance))};
          color += sunlight * (${glsl(SKY.discRadiance)} * disc + ${glsl(SKY.aureole)} * exp(-angle * ${glsl(1 / SKY.aureoleWidth)}));

          /* The cloud deck is four slices from its base up, each reading the
             plate a little thinner, so only the thick cores reach the top.
             Overhead the slices line up and show the base; toward the
             horizon a ray crosses them at a slant, and a cloud stands up as
             a heap over its darker base instead of lying flat as a streak.
             Read below the horizon too (clamped), so the lookups have
             derivatives everywhere, and faded out over the last three
             degrees. */
          float rise = max(dir.y, 0.02);
          vec3 hit = uCamPos + dir * ((${glsl(CLOUD.height)} - uCamPos.y) / rise);
          vec2 uv = hit.xz * ${glsl(1 / CLOUD.tile)} + uCloudOffset;
          vec2 slice = dir.xz * (${glsl(CLOUD.depth / 3 / CLOUD.tile)} / rise);
          float billow = texture(uCloud, uv * 5.0).g - 0.5;
          // Thinner toward the sun means this is the sunlit side.
          float sunward = texture(uCloud, uv + uSunDir.xz * ${glsl(260 / CLOUD.tile)}).r;
          float cover = 0.0;
          vec3 cloud = vec3(0.0);
          for (int k = 0; k < 4; k++) {
            float shape = texture(uCloud, uv + slice * float(k)).r - 0.06 * float(k);
            float c = smoothstep(0.42, 0.7, shape + billow * 0.35) * (1.0 - cover);
            float lit = clamp(0.5 + 0.15 * float(k) + (shape - sunward) * 2.2 - (shape - 0.5) * 0.9 + billow * 0.5, 0.0, 1.0);
            cloud += c * mix(${glsl(darkCloud)}, ${glsl(litCloud)}, lit);
            cover += c;
          }
          cloud /= max(cover, 1e-4);
          color = mix(color, steilFog(cloud, hit), cover * smoothstep(0.0, 0.05, dir.y));

          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  dome.name = 'sky';
  dome.frustumCulled = false;
  // After every opaque: three sorts opaques by renderOrder first.
  dome.renderOrder = 1000;
  scene.add(dome);

  /* --- per frame ---------------------------------------------------------- */

  const wrap = (v) => v - Math.floor(v);
  let frames = 0;
  let sinceSun = 0;
  let sunDue = true;

  function update(frame) {
    const { snap, dt, time } = frame;
    uniforms.uTime.value = time;
    uniforms.uCamPos.value.copy(camera.position);
    // Wrapped here in doubles; the pattern moves with the wind.
    uniforms.uCloudOffset.value.set(wrap(-CLOUD.wind[0] * time / CLOUD.tile), wrap(-CLOUD.wind[1] * time / CLOUD.tile));
    const height = camera.position.y - SKY.altitude;
    uniforms.uFogParams.value.set(Math.exp(-height / SKY.rayleighHeight), Math.exp(-height / SKY.hazeHeight), 0, 0);

    /* The sun's map: every frame on high, every second on medium, 30 Hz on
       low. The light only moves when its map is about to be redrawn (three
       recomputes the shadow matrix in that same pass), so between redraws
       the shadows stay where they were drawn. A frame with no time in it is
       a still (paused, or frozen by qa) and is always drawn fresh.
       On low the interval is measured in time, for 60 and 120 Hz panels
       alike, with a tenth of slack: two 60 Hz frames add up to 33.3 ms,
       a hair under 1/30 s, and a strict test would draw on every third. */
    frames += 1;
    sinceSun += dt;
    let due = dt === 0 || tier === 'high' || (tier === 'medium' && frames % 2 === 0);
    if (tier === 'low' && sinceSun >= 0.9 * SHADOW.lowInterval) {
      due = true;
      sinceSun = Math.max(0, sinceSun - SHADOW.lowInterval);
    }
    if (due) {
      aimSun(snap);
      sunDue = true;
    }
    aimRider(snap);
  }

  /* Called by main between update() and post.render(). Draws the rider's
     map here; the sun's is drawn by three itself at the head of the next
     scene render, when armed, inside that one renderer.render() call. To
     count the two apart: after this call, clear renderer.shadowMap.needsUpdate
     for a scene render with no sun pass in it. */
  function renderShadows() {
    const { shadowMap } = renderer;
    const target = renderer.getRenderTarget();
    // Not in this pass: a pending redraw of the sun's map would be spent
    // on a camera that sees only the rider.
    shadowMap.needsUpdate = false;
    scene.overrideMaterial = riderDepth;
    renderer.setRenderTarget(riderTarget);
    renderer.clear();
    renderer.render(scene, riderCamera);
    scene.overrideMaterial = null;
    renderer.setRenderTarget(target);

    shadowMap.needsUpdate = sunDue;
    sunDue = false;
  }

  /* After webglcontextrestored: textures re-upload themselves, but the
     contents of render targets are gone. The old PMREM target is dropped,
     not disposed: its GL objects died with the old context, and disposing
     it would hand them to the new one (INVALID_OPERATION). */
  function restore() {
    bakeEnvironment();
    sunDue = true;
  }

  return {
    ready: Promise.resolve(), uniforms, apply, glsl: { pars }, sun, update, renderShadows, restore, setFarShadow,
  };
}
