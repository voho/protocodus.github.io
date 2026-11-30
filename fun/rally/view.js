import * as THREE from 'three';
import { buildCarAsync } from './cars.js';
import { buildWorldAsync } from './stages.js';
import { displayFrameSeconds, measureDisplayCadence, nextPaint } from './loading.js';
import { waitForAssets } from './world/construction.js';
import { uploadStageTexture } from './world/stage-textures.js';
import { tyreMarks } from './tyre-marks.js';
import { makeTyreSpray } from './tyre-spray.js';
import { createStageEffects } from './effects.js';
import { applyStageLighting, carShadow, distantShadow, headlamp, positionShadow, sunDirection } from './world/daylight.js';
import { createPostProcess } from './postprocess.js';
import { detectShaderCaps } from './world/shader-caps.js';
import { bakeVisibility, loadVisibility } from './world/visibility.js';

export async function createView(canvas, stage, base, route, car, options = {}) {
  measureDisplayCadence(true);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    throw new Error('WebGL 2 is unavailable.');
  }
  const gl = renderer.getContext();
  const caps = detectShaderCaps(renderer);
  const software = caps.software;
  // CPU rasterizers spend seconds building a distant forest depth map.
  // Retain the baked canopy shading and receiver contact shadows on them.
  renderer.shadowMap.enabled = !software;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  const post = caps.hdrPost ? createPostProcess(renderer) : null;
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(58, 1, 0.12, 5500);
  let world, model, marks, spray, effects, sun, broadSun, carSun;
  const shadowCenter = new THREE.Vector3();
  const carCasters = [];
  const fullShadowSize = matchMedia('(pointer: coarse)').matches ? 1024 : 1536;
  let disposed = false,
    carId;
  let contextVersion = 0;
  function discardContextAllocations() {
    // After a loss Three builds a new WebGL cache. Detach the old cache's
    // dispose listeners while its handles are already invalid, keeping the
    // geometry arrays and decoded images available to the replacement cache.
    contextVersion++;
    post?.invalidate();
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set(world?.textures);
    for (const texture of model?.textures ?? []) textures.add(texture);
    scene.traverse((node) => {
      if (node.geometry) geometries.add(node.geometry);
      if (Array.isArray(node.material)) {
        for (const material of node.material) materials.add(material);
      } else if (node.material) materials.add(node.material);
      if (node.customDepthMaterial) materials.add(node.customDepthMaterial);
      if (node.isInstancedMesh) node.dispose();
      if (node.shadow?.map) {
        node.shadow.dispose();
        node.shadow.map = node.shadow.mapPass = null;
      }
    });
    for (const material of materials) {
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      material.dispose();
    }
    for (const geometry of geometries) geometry.dispose();
    for (const texture of textures) texture.dispose();
  }
  canvas.addEventListener('webglcontextlost', discardContextAllocations);
  function hideFromStageShadows(_renderer, _mesh, _camera, shadowCamera, geometry) {
    if (shadowCamera !== carSun.shadow.camera) geometry.setDrawRange(0, 0);
  }
  function restoreAfterShadow(_renderer, _mesh, _camera, _shadowCamera, geometry) {
    geometry.setDrawRange(0, Infinity);
  }
  function releaseCar() {
    effects?.dispose();
    spray?.dispose();
    marks?.dispose();
    model?.dispose();
    model = marks = spray = effects = null;
    carCasters.length = 0;
    carId = undefined;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', discardContextAllocations);
    releaseCar();
    post?.dispose();
    world?.dispose();
    sun?.shadow.dispose();
    sun?.target.removeFromParent();
    broadSun?.shadow.dispose();
    broadSun?.target.removeFromParent();
    broadSun?.removeFromParent();
    carSun?.shadow.dispose();
    carSun?.target.removeFromParent();
    carSun?.removeFromParent();
    renderer.dispose();
    canvas.style.transform = '';
    const gl = renderer.getContext();
    if (!gl.isContextLost()) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
  }
  try {
    world = await buildWorldAsync(scene, stage, base, {
      signal: options.signal,
      onProgress: (fraction, label) => options.onProgress?.(0.03 + fraction * 0.52, label),
      caps,
    });
    world.visibility = await loadVisibility(new URL('./world/visibility-' + stage.id + '.bin', import.meta.url), world.cells, options.signal);
    sun = world.sun || scene.getObjectByProperty('isDirectionalLight', true);
    if (sun) {
      sun.castShadow = true;
      sun.shadow.mapSize.setScalar(fullShadowSize);
      Object.assign(sun.shadow.camera, { left: -43, right: 43, top: 43, bottom: -43, near: 10, far: 165 });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.normalBias = 0.03;
      sun.shadow.bias = -0.00013;
      sun.shadow.radius = 1.45;
      sun.shadow.intensity = 0.96;
      scene.add(sun.target);
      if (!software) {
        sun.shadow.autoUpdate = false;
        broadSun = distantShadow(scene, fullShadowSize);
        carSun = carShadow(scene, scene.children[0]);
      }
    }
    applyStageLighting(scene, caps);
    // Terrain and roadside props have their final world transforms. The car
    // articulates in draw(), and positionShadow moves the two light rigs.
    scene.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;
  } catch (error) {
    dispose();
    throw error;
  }
  const target = new THREE.Vector3(),
    eye = new THREE.Vector3(),
    look = new THREE.Vector3(),
    sunWorld = new THREE.Vector3(),
    sunNDC = new THREE.Vector3(),
    camFwd = new THREE.Vector3(),
    carView = new THREE.Vector4(),
    viewProjection = new THREE.Matrix4(),
    reproject = new THREE.Matrix4(),
    roadAhead = {},
    sunScreen = new THREE.Vector3();
  const fullScale = Math.min(devicePixelRatio, 1.5);
  const bufferScale = software ? Math.min(fullScale, 0.58) : fullScale;
  let mode = 0,
    yaw = 0,
    snapped = true,
    w = 0,
    h = 0,
    scale = bufferScale,
    renderedHeight = 0,
    renderedPixels = 0;
  // Each step down gives up the least visible quality first: resolution on
  // dense displays, then vegetation and shadow detail, then post-processing.
  const ladder = [[0, 1.5], [0, 1.25], [0, 1], [1, 1], [1, 0.8], [2, 0.58]]
    .map(([detail, size]) => ({ detail, scale: Math.min(fullScale, size) }))
    .filter((step, i, steps) => !i || step.detail !== steps[i - 1].detail || step.scale !== steps[i - 1].scale);
  let level = software ? ladder.length - 1 : 0,
    detail = ladder[level].detail,
    renderedLevel = -1;
  let frameTime = 1 / 60,
    overBudget = 0,
    steady = 0,
    sinceRaise = Infinity,
    patience = 8;
  let exposure = 1.04,
    visualBrakeHeat = 0,
    visualDirt = 0;
  const lastSceneStats = { calls: 0, triangles: 0 };

  let worldWarm = false, sectorsWarm = false;
  async function configure(nextRoute, nextCar, { signal, onProgress, preserveCamera = false } = {}) {
    signal?.throwIfAborted();
    route = nextRoute;
    car = nextCar;
    const changed = carId !== car.id;
    if (changed) {
      onProgress?.(0.57, 'Preparing ' + car.make);
      await nextPaint(signal);
      releaseCar();
      await assembleCar(signal);
      signal?.throwIfAborted();
    } else {
      marks.reset();
      spray.reset();
      effects?.reset();
    }
    if (!worldWarm) {
      // Upload the locally decoded assets before the driver takes control.
      const textures = [...world.textures];
      let slice = performance.now();
      onProgress?.(0.6, 'Uploading surfaces');
      await nextPaint(signal);
      for (const [i, texture] of textures.entries()) {
        await uploadStageTexture(renderer, texture, signal);
        if (performance.now() - slice > 6) {
          onProgress?.(0.6 + (0.14 * (i + 1)) / textures.length, 'Uploading surfaces');
          await nextPaint(signal);
          slice = performance.now();
        }
      }
    }
    if (changed || !worldWarm) {
      onProgress?.(0.75, 'Compiling lighting');
      await nextPaint(signal);
      const usePostTarget = Boolean(post && detail < 2);
      renderer.toneMapping = usePostTarget ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      if (usePostTarget) renderer.setRenderTarget(post.ensureSize(48, 27));
      try {
        await warmPrograms(worldWarm ? model.group : scene, signal, onProgress);
      } finally {
        if (usePostTarget) renderer.setRenderTarget(null);
      }
      worldWarm = true;
    }
    if (!preserveCamera) mode = 0;
    renderedLevel = -1;
    snapped = true;
  }

  async function assembleCar(signal) {
    const assembled = await buildCarAsync(car, { signal, stageReflections: world.roadsideReflections });
    if (disposed || signal?.aborted) {
      assembled.dispose();
      throw signal?.reason ?? new DOMException('View disposed', 'AbortError');
    }
    model = assembled;
    scene.add(model.group);
    model.group.traverse((m) => {
      if (m.isMesh) {
        m.castShadow = !m.material.transparent;
        if (m.castShadow) {
          carCasters.push(m);
          // The stage shadow maps are kept while the car moves on, so the
          // car is drawn only into its own map.
          m.onBeforeShadow = hideFromStageShadows;
          m.onAfterShadow = restoreAfterShadow;
        }
        m.receiveShadow = true;
      }
    });
    marks = tyreMarks(scene, car);
    spray = makeTyreSpray(scene, car);
    effects = createStageEffects(scene, car);
    await waitForAssets(model.ready, signal);
    carId = car.id;
    applyStageLighting(model.group, caps);
  }

  async function warmPrograms(root, signal, onProgress) {
    // Compile each distinct material/mesh layout once, including sections
    // that cannot be seen from the starting grid. Keep scene ownership intact.
    const variants = new Map();
    root.traverse((mesh) => {
      if (!mesh.material || !mesh.geometry) return;
      const attr = mesh.geometry.attributes;
      const key = [
        mesh.material.id,
        mesh.type,
        !!mesh.isInstancedMesh,
        !!mesh.instanceColor,
        attr.color?.itemSize,
        !!attr.tangent,
        !!attr.normal,
      ].join('/');
      if (!variants.has(key)) variants.set(key, mesh);
    });
    const samples = [...variants.values()];
    const inspected = new Set();
    const version = contextVersion;
    let slice = performance.now();
    for (let i = 0; i < samples.length; i += 6) {
      signal?.throwIfAborted();
      const selection = new THREE.Group();
      selection.children = samples.slice(i, i + 6);
      renderer.compile(selection, camera, scene);
      const pending = renderer.info.programs.filter((program) => !inspected.has(program));
      // Let the driver finish links already submitted before disposing them
      // on cancellation. The hub can reopen immediately. Losing the context
      // discards those links outright, without polling their old handles.
      while (pending.some((program) => !program.isReady())) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (version !== contextVersion || gl.isContextLost())
          throw new Error('WebGL graphics were interrupted.');
      }
      signal?.throwIfAborted();
      // Three resolves active uniforms and checks driver diagnostics on first
      // use. Spread that work across paints before the real grid is rendered.
      for (const program of pending) {
        program.getUniforms();
        inspected.add(program);
        if (performance.now() - slice > 6) {
          await nextPaint(signal);
          slice = performance.now();
        }
      }
      onProgress?.(0.75 + 0.18 * Math.min(1, (i + 6) / samples.length), 'Compiling lighting');
      if (performance.now() - slice >= 6) {
        await nextPaint(signal);
        slice = performance.now();
      }
    }
  }

  function sampleFrame(dt) {
    // Hold 60 fps, or the display's own rate when the browser paces it lower.
    // An averaged frame time notices a steady 45 fps; a brief hitch decays
    // before the half second is up.
    const target = displayFrameSeconds();
    frameTime += (Math.min(dt, 0.1) - frameTime) * 0.08;
    // A CPU rasterizer stays on the last step: nothing above it can reach the target.
    if (software) return;
    overBudget = frameTime > target * 1.15 ? overBudget + dt : 0;
    steady += dt;
    sinceRaise += dt;
    let next = level;
    if (overBudget > 0.5 && level < ladder.length - 1) {
      next = level + 1;
      // The display hides spare capacity, so raising is a trial. Wait longer
      // after each trial that fails.
      if (sinceRaise < 5) patience = Math.min(120, patience * 2);
    } else if (frameTime < target * 1.06 && steady > patience && level > 0) {
      next = level - 1;
      sinceRaise = 0;
    }
    if (next !== level) {
      level = next;
      detail = ladder[level].detail;
      frameTime = target;
      overBudget = steady = 0;
    }
  }

  function draw(s, dt, measure = true) {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (measure && dt > 0) sampleFrame(dt);
    const activeDetail = detail;
    const qualityChanged = level !== renderedLevel;
    if (qualityChanged) {
      renderedLevel = level;
      scale = Math.min(bufferScale, ladder[level].scale);
      // At reduced detail the shadow atlas contains the static stage. The
      // car's own moving contact shadow remains directly beneath its wheels.
      for (const mesh of carCasters) mesh.castShadow = activeDetail === 0;
      renderer.shadowMap.autoUpdate = false;
      if (carSun) carSun.shadow.intensity = activeDetail === 0 ? 0.96 : 0;
      if (broadSun) {
        const size = Math.min(
          fullShadowSize,
          activeDetail === 0 ? fullShadowSize : activeDetail === 1 ? 1024 : 512,
        );
        for (const light of [sun, broadSun]) {
          const resolution = light === sun ? size : Math.min(1024, size);
          if (resolution !== light.shadow.mapSize.x) {
            light.shadow.mapSize.setScalar(resolution);
            light.shadow.map?.dispose();
            light.shadow.map = null;
            light.shadow.needsUpdate = true;
          }
        }
      }
    }
    const resized = width !== w || height !== h;
    if (resized) {
      w = width;
      h = height;
      renderer.setDrawingBufferSize(w, h, bufferScale);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    }
    if (resized || qualityChanged) {
      // Reallocating a busy default framebuffer can block the main thread.
      // Render into its lower-left region and let the compositor fit that
      // region to the screen. Only real viewport changes resize the buffer.
      renderedPixels = Math.max(1, Math.min(canvas.width, Math.round(w * scale)));
      renderedHeight = Math.max(1, Math.min(canvas.height, Math.round(h * scale)));
      const cropped = renderedPixels < canvas.width || renderedHeight < canvas.height;
      renderer.setViewport(0, 0, renderedPixels / bufferScale, renderedHeight / bufferScale);
      renderer.setScissor(0, 0, renderedPixels / bufferScale, renderedHeight / bufferScale);
      renderer.setScissorTest(cropped);
      canvas.style.transform = cropped ? `scale(${canvas.width / renderedPixels},${canvas.height / renderedHeight})` : '';
    }
    if (dt > 0) {
      const absSpeed = Math.abs(s.speed || 0);
      visualDirt = Math.min(
        0.85,
        visualDirt + dt * absSpeed * (0.00018 + 0.0022 * (s.offRoad || 0) + 0.0009 * (s.wetness || 0)),
      );
      if ((s.braking || 0) > 0.12 && absSpeed > 4) {
        visualBrakeHeat = Math.min(1, visualBrakeHeat + dt * s.braking * Math.min(1, absSpeed / 25) * 0.65);
      } else {
        visualBrakeHeat *= Math.exp(-dt * 0.45);
      }
    }
    const openness = model.roadsideOpenness ?? 1;
    s.openness = openness;
    world.updateCarOcclusion(s, car, activeDetail, openness);
    model.group.position.set(s.x, s.supportY ?? s.y, s.z);
    // Keep the root group yaw-only so terrain facet slopes never jitter the rigid body;
    // sprung pitch/roll and per-wheel contact offsets come directly from integrated physics.
    model.group.rotation.set(0, -s.heading, 0, 'YXZ');
    model.update({
      steer: s.steer,
      wheelSpin: s.frontWheelSpin ?? s.wheelSpin,
      rearWheelSpin: s.rearWheelSpin ?? s.wheelSpin,
      wheelSpinAngles: s.wheelSpinAngle,
      roll: s.roll ?? s.groundRoll,
      pitch: s.pitch ?? s.groundPitch,
      brake: (s.braking || 0) > 0.12 ? Math.min(1, Math.max(0.45, s.braking)) : 0,
      reverse: s.gear < 0,
      brakeHeat: s.brakeHeat ?? visualBrakeHeat,
      dirt: s.dirt ?? visualDirt,
      heave: s.bodyHeave,
      wheelTravel: s.wheelWorldOffset ?? s.wheelTravel,
      groundAt: s.offRoad > 0.01 || Math.abs(s.groundRoll) > 0.11
        ? route.contactAt : undefined,
      distance: s.distance,
    });
    model.group.updateMatrixWorld();
    const driftBias = mode === 0 ? THREE.MathUtils.clamp(s.driftAngle || 0, -0.45, 0.45) * 0.4 : 0;
    const aheadHeading = route.sampleInto(Math.min(route.length, (s.distance || 0) + 18), roadAhead).heading;
    const roadAheadBias = mode === 0
      ? Math.atan2(Math.sin(aheadHeading - s.heading), Math.cos(aheadHeading - s.heading)) * 0.25
      : 0;
    const targetYaw = s.heading + driftBias + roadAheadBias;
    const gap = Math.atan2(Math.sin(targetYaw - yaw), Math.cos(targetYaw - yaw));
    yaw = snapped || mode !== 0 ? targetYaw : yaw + gap * (1 - Math.exp(-dt * 7));
    const fx = Math.sin(yaw),
      fz = -Math.cos(yaw),
      cs = Math.cos(yaw);
    const speed = Math.min(Math.abs(s.speed), 55);
    const bodyY = s.sprungY ?? s.y;
    if (mode === 0) {
      const longG = THREE.MathUtils.clamp(s.longitudinalG || 0, -0.8, 0.8);
      const trail = 5.85 + speed * 0.022 + longG * 0.30;
      const driftSwing = THREE.MathUtils.clamp(s.driftAngle || 0, -0.42, 0.42) * 0.85;
      const aheadGrade = route.sampleInto(Math.min(route.length, (s.distance || 0) + 12), roadAhead).grade;
      const lookPitch = (s.pitch ?? s.groundPitch ?? 0) * 0.72 + Math.atan(aheadGrade || 0) * 0.28;
      eye.set(
        s.x - fx * trail + cs * driftSwing,
        bodyY + 2.38 + speed * 0.010 - Math.sin(s.pitch ?? s.groundPitch ?? 0) * trail,
        s.z - fz * trail + fx * driftSwing,
      );
      eye.y = Math.max(eye.y, route.heightAt(eye.x, eye.z, s.distance) + 0.8);
      target.set(s.x + fx * 7.5, bodyY + 1.05 + Math.sin(lookPitch) * 7.5, s.z + fz * 7.5);
    } else if (mode === 1) {
      eye.set(s.x + fx * 0.25, bodyY + car.height + 0.1, s.z + fz * 0.25);
      const bodyPitch = (s.groundPitch || 0) * 0.45 + (s.pitch || 0) * 0.55;
      target.set(s.x + fx * 25, eye.y + Math.sin(bodyPitch) * 25 - 0.62, s.z + fz * 25);
    } else {
      const noseFwd = car.length * 0.48;
      eye.set(s.x + fx * noseFwd, bodyY + 0.68, s.z + fz * noseFwd);
      const bodyPitch = (s.groundPitch || 0) * 0.45 + (s.pitch || 0) * 0.55;
      target.set(s.x + fx * (noseFwd + 25), eye.y + Math.sin(bodyPitch) * 25 - 0.12, s.z + fz * (noseFwd + 25));
    }
    if (snapped || mode !== 0) {
      camera.position.copy(eye);
      look.copy(target);
    } else {
      camera.position.lerp(eye, 1 - Math.exp(-dt * 12));
      look.lerp(target, 1 - Math.exp(-dt * 14));
    }
    const speedFovN = THREE.MathUtils.clamp((speed - 10) / 38, 0, 1);
    const speedFovT = speedFovN * speedFovN * (3 - 2 * speedFovN);
    const baseFov = mode === 0 ? 58 : mode === 1 ? 62 : 66;
    const addFov = mode === 0 ? 9.0 : mode === 1 ? 7.5 : 8.0;
    const targetFov = baseFov + speedFovT * addFov + Math.max(0, s.longitudinalG || 0) * (mode === 0 ? 1.5 : 1.0);
    const nextFov = snapped || dt <= 0 ? targetFov : camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-dt * 6));
    if (Math.abs(camera.fov - nextFov) > 0.02) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(look);
    let broadUpdated = false;
    if (broadSun) {
      shadowCenter.set(s.x + fx * 14, s.y, s.z + fz * 14);
      // A cached shadow texture keeps its original projection until rebuilt.
      // Turns, recovery and camera changes all move or invalidate that window.
      const shift = activeDetail === 1 ? 2.5 : 6;
      const jumped = snapped || qualityChanged;
      if (jumped || shadowCenter.distanceToSquared(sun.target.position) >= shift * shift) {
        positionShadow(sun, shadowCenter, 108);
        sun.shadow.needsUpdate = true;
      }
      shadowCenter.set(s.x + fx * 46, s.y, s.z + fz * 46);
      // Redraw at most one stage map per frame, so neither refresh lands on
      // top of the other and costs a frame.
      if (
        jumped ||
        (!sun.shadow.needsUpdate && shadowCenter.distanceToSquared(broadSun.target.position) > 26 * 26)
      ) {
        positionShadow(broadSun, shadowCenter, 240);
        broadSun.shadow.needsUpdate = true;
        broadUpdated = true;
      }
    }
    // Across a camera cut the previous frame says nothing about motion.
    const cut = snapped || dt <= 0;
    snapped = false;
    camera.updateMatrixWorld();
    const ahead = Math.sin(s.heading) * car.length * 0.45,
      north = -Math.cos(s.heading) * car.length * 0.45;
    headlamp.position.value.set(s.x + ahead, (s.supportY ?? s.y) + 1, s.z + north).applyMatrix4(camera.matrixWorldInverse);
    headlamp.direction.value.set(ahead, -0.1, north).normalize().transformDirection(camera.matrixWorldInverse);
    world.updateCarWake?.(s);
    world.update?.(camera, activeDetail, broadUpdated, sun?.target?.position);
    if (carSun && activeDetail === 0) {
      positionShadow(carSun, shadowCenter.set(s.x, s.y, s.z), 12);
      carSun.shadow.needsUpdate = true;
    }
    if (broadSun) renderer.shadowMap.needsUpdate = true;
    spray.update(s, dt, renderedHeight, camera.fov);
    effects?.update(s, dt, camera, renderedHeight, camera.fov, activeDetail);
    marks.update(s, route);
    const mirrors = Boolean(post && activeDetail === 0 && world.sky);
    world.mirror.value = mirrors ? 1 : 0;
    if (post && activeDetail < 2) {
      camera.getWorldDirection(camFwd);
      const sunDot = camFwd.dot(sunDirection);
      // The eye stops down when it looks into the low sun.
      const targetExposure = (1.03 + 0.11 * (1 - openness)) * (1 - 0.2 * THREE.MathUtils.smoothstep(sunDot, 0.5, 0.95));
      exposure = dt > 0 ? exposure + (targetExposure - exposure) * (1 - Math.exp(-dt * 2.4)) : targetExposure;
      sunWorld.copy(camera.position).addScaledVector(sunDirection, 1000);
      sunNDC.copy(sunWorld).project(camera);
      sunScreen.set(sunNDC.x * 0.5 + 0.5, sunNDC.y * 0.5 + 0.5, sunDot);
      const cropped = renderedPixels < canvas.width || renderedHeight < canvas.height;
      const savedScissorTest = renderer.getScissorTest();
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(post.ensureSize(renderedPixels, renderedHeight));
      renderer.render(scene, camera);
      lastSceneStats.calls = renderer.info.render.calls;
      lastSceneStats.triangles = renderer.info.render.triangles;
      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, renderedPixels / bufferScale, renderedHeight / bufferScale);
      renderer.setScissor(0, 0, renderedPixels / bufferScale, renderedHeight / bufferScale);
      renderer.setScissorTest(savedScissorTest && cropped);
      post.renderComposite({
        exposure,
        sunScreen,
        sunOpenness: openness,
        impact: s.impact || 0,
        aspect: camera.aspect,
        camera,
        obscurance: activeDetail === 0,
        sky: mirrors ? world.sky : null,
        // Under trees the sky a ray would find off screen is mostly hidden.
        skyShade: 0.35 + 0.65 * openness,
        reproject: reproject.multiplyMatrices(viewProjection, camera.matrixWorld),
        // A quarter of the frame is exposed. A film camera's half smears the
        // verges too much to read the road.
        shutter: cut ? 0 : 0.25,
        carView: carView.set(s.x, (s.supportY ?? s.y) + 0.7, s.z, 1).applyMatrix4(camera.matrixWorldInverse).setW(2.4),
        time: performance.now() / 1000,
      });
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    } else {
      renderer.setRenderTarget(null);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.render(scene, camera);
      lastSceneStats.calls = renderer.info.render.calls;
      lastSceneStats.triangles = renderer.info.render.triangles;
    }
  }
  async function prepareSectorViews(signal, onProgress) {
    // compile() covers colour programs. The shadow renderer selects its own
    // depth variants from the casters actually visible at each landscape.
    const probe = new THREE.PerspectiveCamera(54, 16 / 9, camera.near, camera.far);
    const viewport = renderer.getViewport(new THREE.Vector4());
    const scissor = renderer.getScissor(new THREE.Vector4());
    const scissorTest = renderer.getScissorTest();
    const usePostTarget = Boolean(post && detail < 2);
    try {
      model.group.visible = false;
      renderer.toneMapping = usePostTarget ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      if (usePostTarget) {
        renderer.setRenderTarget(post.ensureSize(48, 27));
      } else {
        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, 48, 27);
        renderer.setScissor(0, 0, 48, 27);
        renderer.setScissorTest(true);
      }
      for (const [i, sector] of base.sectors.entries()) {
        onProgress?.(0.93 + 0.04 * i / base.sectors.length, 'Preparing ' + sector.name);
        await nextPaint(signal);
        const p = base.sample(sector.viewpoint ?? (sector.start + sector.end) / 2);
        const fx = Math.sin(p.heading), fz = -Math.cos(p.heading);
        probe.position.set(p.x, p.y + 2.7, p.z);
        probe.lookAt(p.x + fx * 25, p.y + 1.8 + p.grade * 25, p.z + fz * 25);
        if (sun) {
          shadowCenter.set(p.x + fx * 14, p.y, p.z + fz * 14);
          positionShadow(sun, shadowCenter, 108);
          shadowCenter.set(p.x + fx * 46, p.y, p.z + fz * 46);
          positionShadow(broadSun, shadowCenter, 240);
          sun.shadow.needsUpdate = broadSun.shadow.needsUpdate = renderer.shadowMap.needsUpdate = true;
        }
        world.update(probe, detail, true);
        renderer.render(scene, probe);
      }
      sectorsWarm = true;
    } finally {
      model.group.visible = true;
      renderer.setRenderTarget(null);
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
      snapped = true;
    }
  }
  async function startingGrid(state, { signal, onProgress } = {}) {
    if (!sectorsWarm && !software) await prepareSectorViews(signal, onProgress);
    onProgress?.(0.97, 'Rendering the starting grid');
    await nextPaint(signal);
    draw(state, 0, false);
    // Wait for the actual first frame (including shadow pipelines and mesh
    // uploads) to reach the GPU before starting the countdown.
    const gl = renderer.getContext();
    const version = contextVersion;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error('WebGL could not prepare the starting grid.');
    gl.flush();
    try {
      let result;
      while ((result = gl.clientWaitSync(fence, 0, 0)) === gl.TIMEOUT_EXPIRED) {
        await nextPaint(signal);
        if (version !== contextVersion) throw new Error('WebGL graphics were interrupted.');
      }
      if (result === gl.WAIT_FAILED || gl.isContextLost())
        throw new Error('WebGL graphics were interrupted.');
    } finally {
      if (version === contextVersion) gl.deleteSync(fence);
    }
    signal?.throwIfAborted();
    onProgress?.(1, 'Starting grid ready');
  }
  try {
    await configure(route, car, options);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    draw,
    drawGrid(state) {
      // The car sits still during the countdown. Keep the prepared frame
      // until the camera or canvas changes, leaving these refreshes idle.
      if (snapped || w !== canvas.clientWidth || h !== canvas.clientHeight) draw(state, 0, false);
    },
    startingGrid,
    configure,
    // Entry point of scripts/rally/bake-visibility.mjs.
    async bakeVisibility(options) {
      model.group.visible = false;
      const table = world.visibility;
      world.visibility = null;
      renderer.toneMapping = post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      // The scenery materials sample all three shadow maps, which exist only once drawn.
      for (const light of [sun, broadSun, carSun]) if (light) light.shadow.needsUpdate = true;
      renderer.shadowMap.needsUpdate = true;
      try {
        return { cells: world.cells, bits: await bakeVisibility(renderer, scene, world, base, options) };
      } finally {
        model.group.visible = true;
        world.visibility = table;
        snapped = true;
      }
    },
    dispose,
    invalidate() {
      worldWarm = false;
      sectorsWarm = false;
      renderedLevel = -1;
      snapped = true;
    },
    reset() {
      marks.reset();
      spray.reset();
      effects?.reset();
      visualBrakeHeat = 0;
      visualDirt = 0;
      snapped = true;
    },
    snap() {
      marks.breakContact();
      spray.reset();
      effects?.reset();
      snapped = true;
    },
    changeCamera() {
      mode = (mode + 1) % 3;
      snapped = true;
      return ['Chase cam', 'Bonnet cam', 'Bumper cam'][mode];
    },
    getStats() {
      return {
        fps: Math.round(1 / frameTime),
        detail,
        scale,
        calls: lastSceneStats.calls,
        triangles: lastSceneStats.triangles,
        programs: renderer.info.programs.length,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
    },
  };
}
