/* A lit table for a small puzzle, seen at a gentle, fixed tilt: renderer,
   camera, lights, reflections, the world round the table (scenery.js),
   bloom, weather and the frame loop, shared by every puzzle. A board adds its own
   meshes to `scene` and asks the stage to frame them. */
import * as THREE from 'three';
import { createBloom, canRenderHalfFloat } from './bloom.js';
import { createBursts } from './particles.js';
import { createScenery } from './scenery.js';
import { createFall } from './weather.js';
import { fallAt } from './themes.js';
import { createBuddy } from './creatures.js';

// The table stays aligned with the controls; only the camera leans back.
const TILT = THREE.MathUtils.degToRad(20);
// The board's tray stands on the ground of the world.
const GROUND = -0.36;
// What the hour makes of the sunlight: morning, evening, night, and the gold of the golden boards.
const SUN = ['#ffffff', '#ffc9a0', '#b9c4f5', '#ffe2a0'].map((colour) => new THREE.Color(colour));
const GLITTER = { count: 90, colours: ['#ffd54a', '#fff3b0', '#ffb52e'], size: 0.17, floor: 0.3, ceiling: 4, rise: 0.12, sway: 0.5, twinkle: 3.2 };
const FIREFLIES = { count: 50, colours: ['#fff0a0', '#d8ff8a'], size: 0.2, floor: 0.3, ceiling: 3, rise: 0.03, sway: 0.4, twinkle: 2.2 };
/* A new board falls from this high (in table units) for this many seconds. */
// Windows that hide the table. The win card lets the fireworks show.
const COVERING = 'dialog[open]:not([data-dialog="win"])';
const LAND_FROM = 3, LAND_FALL = 0.36;
const CAMERA_UP = Math.cos(TILT), CAMERA_BACK = Math.sin(TILT);

/* Weather moves analytically in the vertex shader. Its buffers are uploaded
   once, rather than rewritten by JavaScript every frame. */
const WEATHER_VERTEX = /* glsl */ `
attribute vec3 color;
attribute vec2 motion;
uniform float uTime, uSize, uScale, uRise, uSway, uLow, uHigh, uTwinkle;
uniform vec2 uBoard;
varying vec3 vColour;
void main() {
  float phase = motion.x, pace = motion.y;
  vec3 p = position;
  p.y = uLow + mod(p.y - uLow + uTime * uRise * pace, uHigh - uLow);
  p.x += (sin(uTime * 0.5 + phase) - sin(phase)) * uSway * 2.0;
  p.z += (cos(uTime * 0.4 + phase * 1.7) - cos(phase * 1.7)) * uSway * 2.5;
  float bright = uTwinkle > 0.0 ? 0.3 + 0.7 * (0.5 + 0.5 * sin(uTime * uTwinkle * pace + phase)) : 1.0;
  vColour = color * bright;
  // Keep the weather round the table, clear of the clues.
  float edge = max(abs(p.x) / uBoard.x, abs(p.z) / uBoard.y);
  vColour *= smoothstep(0.96, 1.3, edge);
  vec4 viewPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * viewPosition;
  gl_PointSize = uSize * uScale / max(1.0, -viewPosition.z);
}`;
const WEATHER_FRAGMENT = /* glsl */ `
uniform sampler2D uDot;
uniform float uOpacity;
varying vec3 vColour;
void main() {
  vec4 dotColour = texture2D(uDot, gl_PointCoord);
  gl_FragColor = vec4(vColour * dotColour.rgb, dotColour.a * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/* A soft shade under the board: a rounded rectangle, faded by distance. */
const CONTACT_SHADOW_VERTEX = /* glsl */ `
varying vec2 vPlace;
void main() {
  vPlace = (modelMatrix * vec4(position, 1.0)).xz;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;
const CONTACT_SHADOW_FRAGMENT = /* glsl */ `
uniform vec2 uHalf, uCentre;
uniform float uSoft, uOpacity;
varying vec2 vPlace;
void main() {
  vec2 q = abs(vPlace - uCentre) - uHalf + 0.4;
  float distance = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.4;
  float shade = 1.0 - smoothstep(-uSoft, uSoft * 1.8, distance);
  gl_FragColor = vec4(0.0, 0.0, 0.0, shade * shade * uOpacity);
}`;

/* Reflections come from a small lit room rendered into a PMREM: a
   dim glow overhead, a cool and a warm panel at the sides, a strip in the
   accent behind and two glints in the theme's colours low at the sides.
   The flat tops mostly mirror the ceiling, so the ceiling stays soft
   and the colour comes in on the bevels. The room and the generator live
   as long as the stage: a change of theme only recolours three panels,
   where a new generator would compile its blur shaders again. */
function createStudio(renderer) {
  const room = new THREE.Scene();
  const add = (geometry, colour, intensity, position, rotation, side = THREE.DoubleSide) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(intensity), side });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    room.add(mesh);
    return material.color;
  };
  add(new THREE.BoxGeometry(24, 24, 24), '#0a0c10', 1, [0, 0, 0], [0, 0, 0], THREE.BackSide);
  add(new THREE.PlaneGeometry(10, 10), '#ffffff', 1.4, [0, 11.9, 0], [Math.PI / 2, 0, 0]);
  add(new THREE.PlaneGeometry(4, 9), '#cfe0ff', 3, [-11.9, 2, 0], [0, Math.PI / 2, 0]);
  add(new THREE.PlaneGeometry(4, 9), '#ffe2c4', 2, [11.9, 2, -3], [0, -Math.PI / 2, 0]);
  const strip = add(new THREE.PlaneGeometry(14, 1.2), '#ffffff', 1, [0, 5, -11.9], [0, 0, 0]);
  const glintA = add(new THREE.PlaneGeometry(6, 2), '#ffffff', 1, [-8, -2, 9], [0, Math.PI * 0.8, 0]);
  const glintB = add(new THREE.PlaneGeometry(6, 2), '#ffffff', 1, [8, -1, 9], [0, -Math.PI * 0.8, 0]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  return (accent, secondary) => {
    strip.set(accent).multiplyScalar(4);
    glintA.set(accent).multiplyScalar(2.5);
    glintB.set(secondary).multiplyScalar(2.5);
    return pmrem.fromScene(room, 0.04);
  };
}

/* A soft round dot for the weather. */
function dotTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.4, 'rgba(255,255,255,0.5)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/* `null` when the browser has no WebGL 2; the page says so itself. */
export function createStage(canvas, { theme, exposure = 1.1, onPoke }) {
  let probe = null;
  try { probe = document.createElement('canvas').getContext('webgl2'); } catch { probe = null; }
  if (!probe) return null;
  const hdr = canRenderHalfFloat(probe);
  probe.getExtension('WEBGL_lose_context')?.loseContext();

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A touch screen is almost always a phone or a tablet: fewer pixels, a
  // smaller shadow map and a lower idle frame rate keep it cool.
  const mobile = window.matchMedia('(any-pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, powerPreference: 'low-power',
    // In HDR the path, the numbers and the walls keep their real brightness
    // until the tone mapping, and the bloom can let the brightest bleed.
    outputBufferType: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
  });
  // Asking a shader for its errors makes the page wait for the compiler, so
  // that is left to a developer's own machine.
  renderer.debug.checkShaderErrors = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  // A device that proved too slow for the finest picture is not asked again
  // while the tab is open: every switch of puzzle loads the page anew.
  let known = Infinity;
  try { known = Number(sessionStorage.getItem('puzzle-quality')) || Infinity; } catch { /* private mode */ }
  let qualityRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.75 : 1.5, known);
  let pixelRatio = qualityRatio;
  const pixelBudget = mobile ? 1400000 : 2400000;
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.setClearColor(0x000000, 1);

  const scene = new THREE.Scene();
  // A long lens and a slight fixed lean show the bevels and slab depth
  // while keeping the grid easy to read. There is no orbit or board spin.
  const camera = new THREE.PerspectiveCamera(24, 1, 0.5, 200);
  camera.up.set(0, 0, -1);
  scene.add(camera);

  scene.environmentIntensity = 0.6;
  const hemisphere = new THREE.HemisphereLight('#ffffff', '#000000', 0.5);
  scene.add(hemisphere);
  // The low key light and the camera's tilt reveal the shallow relief.
  const key = new THREE.DirectionalLight('#ffffff', 2.6);
  key.position.set(-6, 8, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(mobile ? 768 : 1024, mobile ? 768 : 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  // Filtered edges for the shadows patches and lines cast on the tiles.
  key.shadow.radius = 3;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 40;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#ffffff', 1.5);
  rim.position.set(4, 5, -8);
  scene.add(rim);
  const rimAccent = new THREE.Color(), rimSecondary = new THREE.Color();
  const flashLight = new THREE.PointLight('#ffffff', 0, 14, 1.4);
  flashLight.position.set(0, 2.5, 0);
  scene.add(flashLight);

  // The board floats over a soft pool of shade rather than a hard-edged
  // shadow-map rectangle: a rounded box blurred analytically, sized to the
  // board in `frame` and nudged away from the key light.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    vertexShader: CONTACT_SHADOW_VERTEX, fragmentShader: CONTACT_SHADOW_FRAGMENT,
    uniforms: { uHalf: { value: new THREE.Vector2(3, 3) }, uCentre: { value: new THREE.Vector2(0.25, -0.2) }, uSoft: { value: 0.9 }, uOpacity: { value: 0.5 } },
    transparent: true, depthWrite: false, toneMapped: false,
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = GROUND + 0.02;
  floor.renderOrder = -1; // among the transparent things, which all follow the ground
  scene.add(floor);

  const bloom = hdr ? createBloom({ strength: 0.32, threshold: 1, knee: 0.5, spread: 1.15, levels: mobile ? 3 : 4, resolutionScale: 0.5 }) : null;
  renderer.setEffects(bloom ? [bloom] : []);
  const dot = dotTexture();
  const studio = createStudio(renderer);

  // The camera descends to its resting height over the table.
  const rig = { distance: 60, target: { distance: 30 }, center: new THREE.Vector3() };
  let halfW = 3, halfD = 3, width = 1, height = 1;
  const listeners = new Set();
  const afterRender = [];
  let running = false, last = 0, time = 0, flash = 0;
  let pendingFrame = 0, pendingTimer = 0;
  // A move lands: a pulse of light on the ground and a nudge of the camera.
  let pulse = 0, punch = 0;
  /* Frames are drawn on every so many ticks of the screen, so that their
     pace is always even: about 60 a second while something happens and 30
     for the living scenery. Only a table nobody has touched for a while
     sleeps on a timer in between. Reduced motion sleeps completely once a
     move settles, and nothing is drawn behind an open window. */
  let activeUntil = 0;
  const DOZE_GAP = 1000 / 12, DOZE_AFTER = 90000;
  let tick = 1000 / 60, ticked = 0, waited = 0;
  let wiped = false;
  const size = new THREE.Vector2();
  let slowFrames = 0, qualityCooldown = 0, previousActive = false;
  // What a theme dresses: its world, the buddy, its reflections and its
  // weather. One table unit is a third of the board's half width.
  let scenery = null, buddy = null, unit = 1;
  const pulseColour = new THREE.Color();
  let landing = null;
  let environment = null, dressed = null;
  const weather = [];

  /* Whether the board's corners all land inside `limits` (in clip space)
     from `distance` above the table. */
  const fitCamera = new THREE.PerspectiveCamera();
  const corner = new THREE.Vector3(), poked = new THREE.Vector3();
  function fits(distance, limits) {
    fitCamera.fov = camera.fov; fitCamera.aspect = camera.aspect; fitCamera.near = camera.near; fitCamera.far = camera.far;
    if (camera.view?.enabled) fitCamera.setViewOffset(width, height, camera.view.offsetX, camera.view.offsetY, width, height);
    else fitCamera.updateProjectionMatrix();
    fitCamera.up.copy(camera.up);
    fitCamera.position.set(rig.center.x, rig.center.y + distance * CAMERA_UP, rig.center.z + distance * CAMERA_BACK);
    fitCamera.lookAt(rig.center);
    fitCamera.updateMatrixWorld();
    for (const x of [-halfW, halfW]) for (const z of [-halfD, halfD]) for (const y of [-0.4, 0.9]) {
      corner.set(x, y, z).project(fitCamera);
      if (corner.x < limits.left || corner.x > limits.right || corner.y > limits.top || corner.y < -limits.bottom) return false;
    }
    return true;
  }
  /* The nearest the camera can stand with the whole board clear of the
     panels at the top and bottom of the window. */
  function refit() {
    const pad = height < 500 ? 8 : 14;
    // A panel that is missing or hidden has no size; the board then takes
    // the whole window rather than squeezing against its edge.
    const panel = (selector) => { const rect = document.querySelector(selector)?.getBoundingClientRect(); return rect?.height > 0 ? rect : null; };
    const before = panel('.hud-top'), after = panel('.hud-bottom');
    // On a phone held sideways the controls stand left and right of the board.
    const side = Boolean(before && after && before.right < after.left);
    const topBar = side ? 0 : before?.bottom ?? 0, bottomTop = side ? height : after?.top ?? height;
    const leftEnd = side ? before.right : 0, rightStart = side ? after.left : width;
    // Shift the optical centre into the free space between the controls.
    // A centered frustum wastes much of a phone's asymmetric play area.
    const centreX = (leftEnd + rightStart) / 2, centreY = (topBar + bottomTop) / 2, margin = 0.08 * (rightStart - leftEnd) / 2;
    camera.setViewOffset(width, height, width / 2 - centreX, height / 2 - centreY, width, height);
    const limits = { left: 2 * (leftEnd + margin) / width - 1, right: 2 * (rightStart - margin) / width - 1, top: 1 - 2 * (topBar + pad) / height, bottom: 2 * (bottomTop - pad) / height - 1 };
    let near = 2, far = 150;
    for (let i = 0; i < 26; i++) {
      const middle = (near + far) / 2;
      if (fits(middle, limits)) far = middle; else near = middle;
    }
    rig.target.distance = far;
    // The buddy takes the roomier side: right of the board, or behind it on a
    // tall screen.
    const beside = (rightStart - leftEnd) / Math.max(1, bottomTop - topBar) > 1.3;
    const scale = unit * (beside ? 1.3 : 0.95);
    buddy.group.scale.setScalar(scale);
    buddy.group.position.set(halfW + (beside ? 0.95 : -0.85) * unit, GROUND, beside ? halfD - 1.5 * unit : -halfD - 0.62 * unit);
    buddy.group.rotation.y = beside ? -0.35 : 0;
  }
  function placeCamera() {
    // A punch dips the camera towards the table and lets it spring back.
    const distance = rig.distance * (1 - 0.018 * punch * punch);
    camera.position.set(rig.center.x, rig.center.y + distance * CAMERA_UP, rig.center.z + distance * CAMERA_BACK);
    camera.lookAt(rig.center);
    camera.updateMatrixWorld();
  }
  function resize() {
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    pixelRatio = Math.min(qualityRatio, Math.sqrt(pixelBudget / (width * height)));
    // Setting the size wipes the picture, even when it stays the same.
    const drawn = renderer.getSize(size);
    if (drawn.x !== width || drawn.y !== height || renderer.getPixelRatio() !== pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      wiped = true;
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // In a window of a new size a camera at rest moves straight to the new
    // height. It glides there when only a panel has grown.
    const before = rig.target.distance;
    refit();
    if (wiped && Math.abs(rig.distance - before) < 0.05) rig.distance = rig.target.distance;
    placeCamera();
    // Drawn anew at once, or the page would show an empty table for a moment.
    if (wiped && running) renderer.render(scene, camera);
    wiped = false;
  }

  function isActive(now) {
    return now < activeUntil || Math.abs(rig.target.distance - rig.distance) >= 0.003 || flash > 0 || pulse > 0 || punch > 0;
  }
  function schedule() {
    if (!running || pendingFrame || pendingTimer) return;
    const now = performance.now();
    if (!isActive(now) && (reduced || document.querySelector(COVERING))) return;
    if (now - activeUntil < DOZE_AFTER) pendingFrame = requestAnimationFrame(frame);
    else pendingTimer = setTimeout(() => {
      pendingTimer = 0;
      if (running) pendingFrame = requestAnimationFrame(frame);
    }, DOZE_GAP);
  }
  function frame(now) {
    pendingFrame = 0;
    if (!running) return;
    const settled = Math.abs(rig.target.distance - rig.distance) < 0.003;
    const active = isActive(now);
    // Screens tick 60 to 144 times a second. Long gaps are pauses, not ticks.
    if (now - ticked < 25) tick += (now - ticked - tick) * 0.05;
    ticked = now;
    if (now - activeUntil < DOZE_AFTER && ++waited < Math.floor((active ? 17.5 : 35) / tick)) { schedule(); return; }
    waited = 0;
    // Exponential easing is stable for any step, so a slow device keeps the
    // same pace in real time rather than slowing every motion down.
    const frameGap = now - last;
    // Reduce resolution only after sustained slow active frames; idle throttling
    // and returning from a background tab must never lower the quality.
    if (active && previousActive && now > qualityCooldown) {
      slowFrames = frameGap > 28 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
      if (slowFrames >= 75 && pixelRatio > 0.8) {
        qualityRatio = pixelRatio = Math.max(0.8, pixelRatio * 0.78);
        try { sessionStorage.setItem('puzzle-quality', String(qualityRatio)); } catch { /* private mode */ }
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(width, height, false);
        if (pixelRatio <= 1) renderer.setEffects([]);
        qualityCooldown = now + 4000;
        slowFrames = 0;
      }
    }
    previousActive = active;
    const dt = Math.min(active ? 0.1 : 0.25, Math.max(0, frameGap / 1000));
    last = now;
    time += dt;
    if (!settled || punch > 0) {
      rig.distance += (rig.target.distance - rig.distance) * (1 - Math.exp(-dt * 5));
      punch = Math.max(0, punch - dt * 4.5);
      placeCamera();
    }
    flash = Math.max(0, flash - dt * 2.2);
    flashLight.intensity = flash * flash * 60;
    pulse = Math.max(0, pulse - dt * 1.8);
    const sceneryTime = reduced ? 4 : time;
    scenery.glow = pulse * pulse;
    scenery.update(sceneryTime);
    buddy.update(dt, time);
    if (buddy.busy) { stage.invalidateShadows(); stage.wake(0.2); }
    if (landing) {
      const { group } = landing, before = landing.t;
      landing.t += dt;
      if (landing.t >= LAND_FALL && before < LAND_FALL) { stage.kick(1); scenery.nudge(0, 0, 3.2); landing.onLand?.(); }
      const u = landing.t / LAND_FALL, since = landing.t - LAND_FALL;
      group.position.y = unit * (u < 1 ? LAND_FROM * (1 - u * u) : Math.abs(Math.sin(since * 13)) * 0.16 * Math.exp(-since * 9));
      floor.material.uniforms.uOpacity.value = 0.5 / (1 + group.position.y / unit);
      if (since > 0.7) { group.position.y = 0; landing = null; }
      stage.invalidateShadows();
      stage.wake(0.2);
    }
    // The rim light wanders between the two accents, so highlights never sit still.
    rim.color.copy(rimAccent).lerp(rimSecondary, 0.5 + 0.5 * Math.sin(sceneryTime * 0.23));
    for (const listener of listeners) listener(dt, time);
    renderer.render(scene, camera);
    if (afterRender.length) for (const job of afterRender.splice(0)) job();
    schedule();
  }

  /* One upload per cloud; only time and projected size change per frame. */
  function pointsCloud({ count = 80, colours = ['#ffffff'], size = 0.12, extent = 7, floor: low = -1, ceiling = 4, rise = 0, sway = 0.2, twinkle = 0, opacity = 0.6 }) {
    const n = Math.max(4, Math.round(count * (mobile ? 0.5 : 1)));
    const positions = new Float32Array(n * 3), coloursData = new Float32Array(n * 3);
    const motion = new Float32Array(n * 2);
    const tint = new THREE.Color();
    for (let i = 0; i < n; i++) {
      positions[i * 3] = (Math.random() * 2 - 1) * extent;
      positions[i * 3 + 1] = low + Math.random() * (ceiling - low);
      positions[i * 3 + 2] = (Math.random() * 2 - 1) * extent;
      tint.set(colours[i % colours.length]);
      tint.toArray(coloursData, i * 3);
      motion[i * 2] = Math.random() * Math.PI * 2;
      motion[i * 2 + 1] = 0.6 + Math.random() * 0.8;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(coloursData, 3));
    geometry.setAttribute('motion', new THREE.BufferAttribute(motion, 2));
    const material = new THREE.ShaderMaterial({
      vertexShader: WEATHER_VERTEX, fragmentShader: WEATHER_FRAGMENT,
      uniforms: {
        uDot: { value: dot }, uTime: { value: 0 }, uSize: { value: size },
        uScale: { value: 1 }, uOpacity: { value: opacity },
        uBoard: { value: new THREE.Vector2(halfW, halfD) },
        uRise: { value: rise }, uSway: { value: sway },
        uLow: { value: low }, uHigh: { value: ceiling },
        uTwinkle: { value: twinkle },
      },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    scene.add(points);
    const stop = stage.onFrame((dt, t) => {
      material.uniforms.uTime.value = reduced ? 0 : t;
      material.uniforms.uScale.value = height * pixelRatio * 0.5 * rig.distance / 30;
      material.uniforms.uBoard.value.set(halfW, halfD);
    });
    return { dispose() { stop(); scene.remove(points); stage.afterRender(() => { geometry.dispose(); material.dispose(); }); } };
  }

  /* Now and then, a spray of sparks from somewhere round the table,
     thrown inward and up. */
  function sparkShower({ colours = ['#ffd27a', '#ffffff'], every = [0.8, 2] }) {
    const bursts = createBursts(scene, { max: 160, additive: true });
    let next = time + 0.5;
    const stop = stage.onFrame((dt, t) => {
      if (!reduced && t >= next) {
        next = t + every[0] + Math.random() * (every[1] - every[0]);
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.max(halfW, halfD) + 0.6 + Math.random() * 1.5;
        bursts.burst({
          origin: new THREE.Vector3(Math.cos(angle) * radius, 0.2, Math.sin(angle) * radius), count: 6 + Math.floor(Math.random() * 8), colours,
          direction: new THREE.Vector3(-Math.cos(angle), 1.2, -Math.sin(angle)), speed: [1.5, 4], spread: 0.7,
          gravityPull: 5, airDrag: 1.2, lifespan: [0.3, 0.8], size: [0.12, 0.03], spinRate: 2,
        });
      }
      bursts.update(dt);
    });
    return { dispose() { stop(); scene.remove(bursts.mesh); stage.afterRender(() => { bursts.mesh.geometry.dispose(); bursts.mesh.material.dispose(); }); } };
  }

  /* Rain or shooting stars; a player who asked for less motion gets none. */
  function fall(spec) {
    const falling = createFall(scene, spec, { ground: GROUND + 0.05, sparse: mobile });
    const stop = stage.onFrame((dt, t) => falling.update(t, unit, halfW, halfD));
    return { dispose() { stop(); falling.remove(); stage.afterRender(falling.dispose); } };
  }

  /* Fireworks round the board, for a board solved at night and a golden one. */
  const rockets = [];
  let sky = null;
  function fireworks(colours) {
    if (!sky) {
      sky = createBursts(scene, { max: 500, additive: true });
      stage.onFrame((dt, t) => {
        while (rockets.length && t >= rockets[0].at) {
          const { origin, colour } = rockets.shift(), of = { origin, direction: new THREE.Vector3(0, 1, 0), spread: Math.PI, spinRate: 3, airDrag: 2.6 };
          sky.burst({ ...of, count: 56, colours: [colour], speed: [3.4 * unit, 4.2 * unit], gravityPull: 1.2, lifespan: [0.7, 1.3], size: [0.27 * unit, 0] });
          sky.burst({ ...of, count: 14, colours: ['#ffffff'], speed: [1.2 * unit, 2 * unit], gravityPull: 0.8, lifespan: [0.5, 0.9], size: [0.2 * unit, 0] });
          stage.pulse(origin, colour, 0.8);
        }
        sky.update(dt);
        if (rockets.length || sky.alive) stage.wake(0.3);
      });
    }
    for (let i = 0; i < 7; i++) {
      // By turns left, right and behind, never in front of the board.
      const side = [-1, 1, 0][i % 3];
      rockets.push({
        at: time + 0.25 + i * 0.34, colour: colours[i % colours.length],
        origin: new THREE.Vector3(side * (halfW + (0.6 + Math.random()) * unit), 1.6 * unit, side ? (Math.random() - 0.5) * 2 * halfD : -halfD - 0.8 * unit),
      });
    }
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();

  const stage = {
    renderer, scene, camera, key, rim, hdr, reduced,
    get time() { return time; },
    get width() { return width; },
    get height() { return height; },
    /* The board's half extents on the table, so the camera and the shadow
       map cover it. */
    frame(w, d) {
      halfW = w; halfD = d;
      const reach = Math.max(w, d) * 1.55;
      Object.assign(key.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach });
      unit = Math.max(w, d) / 3;
      scenery.group.scale.setScalar(unit);
      floor.material.uniforms.uHalf.value.set(w, d);
      floor.scale.set(2 * w + 6, 2 * d + 6, 1);
      key.shadow.camera.updateProjectionMatrix();
      stage.invalidateShadows();
      refit();
      stage.wake(1);
    },
    /* The point on the plane y = `planeY` under a pointer, or null. */
    pick(clientX, clientY, planeY = 0) {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      plane.constant = -planeY;
      return raycaster.ray.intersectPlane(plane, hit) ? hit : null;
    },
    /* A tap beside the board, on the buddy, a passing creature or the ground.
       Says which, or null for the board itself. */
    poke(clientX, clientY) {
      const { x, y, z } = buddy.group.position, tall = buddy.group.scale.x * 1.2;
      const feet = stage.project(poked.set(x, y, z)), top = stage.project(poked.set(x, y + tall, z));
      const size = Math.hypot(top.x - feet.x, top.y - feet.y);
      if (Math.hypot(clientX - (feet.x + top.x) / 2, clientY - (feet.y + top.y) / 2) < size * 0.75) {
        buddy.poke();
        stage.wake(1);
        return { what: 'buddy' };
      }
      const board = stage.pick(clientX, clientY);
      if (!board || (Math.abs(board.x) < halfW && Math.abs(board.z) < halfD)) return null;
      const spot = stage.pick(clientX, clientY, GROUND + scenery.height * unit);
      if (!spot) return null;
      const hit = scenery.scare(spot.x / unit, spot.z / unit);
      stage.pulse(spot, dressed.accent, 0.7);
      if (!reduced) scenery.nudge(spot.x / unit, spot.z / unit, 1.8);
      stage.wake(1.7);
      return { what: hit ? 'creature' : 'ground', place: spot.x / unit };
    },
    /* Where a point on the table is on the page, in client pixels. */
    project(point) {
      const rect = canvas.getBoundingClientRect();
      corner.copy(point).project(camera);
      return { x: rect.left + (corner.x + 1) / 2 * rect.width, y: rect.top + (1 - corner.y) / 2 * rect.height };
    },
    /* How the buddy takes the last move: it looks where it landed, and may
       cheer or frown. */
    react(mood, point) {
      if (reduced) return;
      if (point) buddy.look(point.x, point.z);
      if (mood === 'cheer') buddy.cheer();
      else if (mood === 'party') { buddy.cheer(6); scenery.nudge(0, 0, 9); if (dressed.hour >= 2) fireworks(dressed.palette); }
      else if (mood === 'frown') buddy.frown();
      stage.wake();
    },
    /* The buddy's hat: 1, 2, 3 or 0 for none. */
    wear(hat) { if (buddy.wear(hat)) { stage.invalidateShadows(); stage.wake(); } },
    /* A new board drops onto the table; `onLand` runs as it hits. */
    land(group, onLand) {
      if (reduced) return;
      landing = { group, onLand, t: 0 };
      group.position.y = LAND_FROM * unit;
      stage.wake(1);
    },
    onFrame(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /* Run `job` once the next frame is drawn. three frees a shader program
       with its last material, so a board or a weather that disposed of its
       materials at once made its successor compile the same programs again:
       a stall on every new puzzle. Releasing after the successor has drawn
       keeps them. */
    afterRender(job) { afterRender.push(job); stage.wake(); },
    /* Something moved: draw every frame for the next `seconds`. */
    wake(seconds = 0.8) {
      activeUntil = Math.max(activeUntil, performance.now() + seconds * 1000);
      clearTimeout(pendingTimer);
      pendingTimer = 0;
      schedule();
    },
    /* Board animation explicitly marks its shadows dirty; ambient light and
       weather reuse the last map. This does not prolong an animation. */
    invalidateShadows() { renderer.shadowMap.needsUpdate = true; },
    /* The table takes a knock: a number reached, a patch landed, a board solved. */
    kick(strength = 1) { if (reduced) return; punch = Math.max(punch, Math.min(1.5, strength)); stage.wake(); },
    flash(colour, strength = 1) { if (reduced) return; flashLight.color.set(colour); flash = Math.max(flash, strength); stage.wake(); },
    /* A glossy material: a clear coat on a desktop GPU, plain shading on a
       phone, where the second specular lobe is not worth the heat. */
    material({ clearcoat = 1, clearcoatRoughness = 0.12, ...rest }) {
      return mobile ? new THREE.MeshStandardMaterial(rest) : new THREE.MeshPhysicalMaterial({ clearcoat, clearcoatRoughness, ...rest });
    },
    /* Light spreads over the ground from a point on the table. */
    pulse(point, colour, strength = 1) {
      if (reduced) return;
      buddy.look(point.x, point.z);
      scenery.pulse(point.x / unit, point.z / unit, pulseColour.set(colour));
      pulse = Math.max(pulse, Math.min(1.4, strength));
      stage.wake(1);
    },
    /* Dress the table in a theme: its world, its light, its reflections and
       its weather. The boards redress themselves. */
    setTheme(theme) {
      dressed = theme;
      const { light } = theme;
      const former = scenery;
      if (former) {
        scene.remove(former.group);
        stage.afterRender(() => former.dispose());
      }
      scenery = createScenery(renderer, theme.world, { light: key.position, hour: theme.hour, sparse: mobile, reduced });
      scenery.group.position.y = GROUND;
      scenery.group.scale.setScalar(unit);
      scene.add(scenery.group);
      const friend = buddy;
      if (friend) {
        scene.remove(friend.group);
        stage.afterRender(() => friend.dispose());
      }
      buddy = createBuddy(theme.world, { reduced });
      scene.add(buddy.group);
      hemisphere.color.set(light.sky);
      hemisphere.groundColor.set(light.ground);
      key.color.set(light.key).multiply(SUN[theme.hour || 0]);
      stage.invalidateShadows();
      rimAccent.set(theme.accent);
      rimSecondary.set(theme.secondary);
      environment?.dispose();
      environment = studio(theme.accent, theme.secondary);
      scene.environment = environment.texture;
      for (const item of weather) item.dispose();
      weather.length = 0;
      // Fireflies come out at night, whatever the world.
      for (const spec of [...theme.ambient, ...(theme.hour === 2 ? [FIREFLIES] : theme.hour === 3 ? [GLITTER] : [])]) {
        weather.push(spec.kind === 'sparks' ? sparkShower(spec) : pointsCloud(spec));
      }
      const falling = !reduced && fallAt(theme.world, theme.hour);
      if (falling) weather.push(fall(falling));
      stage.wake(1);
    },
    /* Compile the shaders in the background, while the page still shows that
       it is loading; the first frame would otherwise wait for them. */
    warm() {
      // The scene is drawn into a buffer first, and shaders depend on that.
      const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
      renderer.setRenderTarget(hdr ? buffer : null);
      const done = renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(null);
      buffer.dispose();
      return done;
    },
    start() {
      if (running || document.hidden) return;
      running = true;
      last = performance.now();
      previousActive = false; slowFrames = 0;
      stage.wake(1);
    },
    stop() {
      running = false;
      cancelAnimationFrame(pendingFrame);
      clearTimeout(pendingTimer);
      pendingFrame = pendingTimer = 0;
    },
  };

  window.addEventListener('resize', () => { resize(); stage.wake(1); });
  window.visualViewport?.addEventListener('resize', () => { resize(); stage.wake(1); });
  const controlsObserver = new ResizeObserver(() => { resize(); stage.wake(1); });
  for (const panel of document.querySelectorAll('.hud-top, .hud-bottom')) controlsObserver.observe(panel);
  // A lost context (a tab in the background too long, a driver reset)
  // comes back by itself; three re-uploads what it needs.
  canvas.addEventListener('pointerdown', (event) => {
    if (reduced || event.button > 0 || event.isPrimary === false) return;
    const touched = stage.pick(event.clientX, event.clientY);
    if (touched) buddy.look(touched.x, touched.z);
    const poke = stage.poke(event.clientX, event.clientY);
    if (poke) onPoke?.(poke);
  });
  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); stage.stop(); });
  // The baked shadows and reflections were drawn, not uploaded: draw them again.
  canvas.addEventListener('webglcontextrestored', () => { stage.setTheme(dressed); if (!document.hidden) stage.start(); });
  // `close` does not bubble.
  document.addEventListener('close', () => stage.wake(), true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stage.stop(); else stage.start(); });
  stage.setTheme(theme);
  resize();
  rig.distance = rig.target.distance * (reduced ? 1 : 1.6);
  placeCamera();
  return stage;
}
