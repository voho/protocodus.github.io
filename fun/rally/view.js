import * as THREE from 'three';
import { buildCarAsync } from './cars.js';
import { buildWorldAsync } from './stages.js';
import { displayFrameSeconds, measureDisplayCadence, nextPaint } from './loading.js';
import { waitForAssets } from './world/construction.js';
import { uploadStageTexture } from './world/stage-textures.js';
import { tyreMarks } from './tyre-marks.js';
import { makeTyreSpray } from './tyre-spray.js';
import { createStageEffects } from './effects.js';
import { approachSight, sightRanges } from './world/sight.js';
import { makeBirds } from './birds.js';
import { makeGhostCar } from './ghost-car.js';
import { airLight, applyStageLighting, carShadow, distantShadow, headlamp, outsideShadowCache, positionShadow, shadowReach, sunDirection, weather } from './world/daylight.js';
import { CONDITIONS } from './conditions.js';
import { createPostProcess } from './postprocess.js';
import { createGovernor, qualitySteps } from './quality.js';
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
  const post = caps.hdrPost ? createPostProcess(renderer, base.land.clarity) : null;
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(58, 1, 0.12, 5500);
  let world, model, marks, spray, effects, birds, sun, broadSun, carSun;
  let ghost, ghostCar, ghostPose, shot;
  const shadowCenter = new THREE.Vector3();

  const fullShadowSize = matchMedia('(pointer: coarse)').matches ? 1024 : 1536;
  let disposed = false,
    condition = options.condition ?? CONDITIONS[0],
    carId;
  let contextVersion = 0;
  const inFlight = [];
  // Where the browser can time the graphics card, spare capacity shows before a
  // better picture is tried.
  let timer = null,
    timing = null,
    gpuTime = 0;
  function discardContextAllocations() {
    // After a loss Three builds a new WebGL cache. Detach the old cache's
    // dispose listeners while its handles are already invalid, keeping the
    // geometry arrays and decoded images available to the replacement cache.
    contextVersion++;
    inFlight.length = 0;
    timer = timing = null;
    gpuTime = 0;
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
  function releaseCar() {
    effects?.dispose();
    spray?.dispose();
    marks?.dispose();
    model?.dispose();
    model = marks = spray = effects = null;
    carId = undefined;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', discardContextAllocations);
    releaseCar();
    ghost?.dispose();
    post?.dispose();
    world?.dispose();
    sun?.shadow.dispose();
    sun?.target.removeFromParent();
    birds?.dispose();
    broadSun?.shadow.dispose();
    broadSun?.target.removeFromParent();
    broadSun?.removeFromParent();
    carSun?.userData.disposeMarker();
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
      condition,
    });
    world.visibility = await loadVisibility(new URL('./world/visibility-' + stage.id + '.bin', import.meta.url), world.cells, options.signal);
    sun = world.sun || scene.getObjectByProperty('isDirectionalLight', true);
    if (sun) {
      sun.castShadow = true;
      sun.shadow.mapSize.setScalar(fullShadowSize);
      sun.shadow.normalBias = 0.022;
      sun.shadow.bias = -0.00008;
      sun.shadow.intensity = 0.96;
      scene.add(sun.target);
      if (!software) {
        sun.shadow.autoUpdate = false;
        broadSun = distantShadow(scene, fullShadowSize);
        carSun = carShadow(scene, world, broadSun, () => model.group);
      }
      fitShadows();
    }
    if (!software) birds = makeBirds(scene, base);
    applyStageLighting(scene);
    // Terrain and roadside props have their final world transforms. The car
    // articulates in draw(), and positionShadow moves the shadow cameras.
    scene.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;
  } catch (error) {
    dispose();
    throw error;
  }
  // The maps cover the same stretch of road for a low sun and a high one.
  function fitShadows() {
    for (const [light, width, height, near, far] of [[sun, 34, shadowReach.near, 3, 258], [broadSun, 136, shadowReach.broad, 4, 530]]) {
      if (!light) continue;
      Object.assign(light.shadow.camera, { left: -width, right: width, top: height, bottom: -height, near, far });
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.needsUpdate = true;
    }
    if (sun) sun.shadow.intensity = 0.96 * condition.shadow;
    if (broadSun) broadSun.shadow.intensity = 0.92 * condition.shadow;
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
    reprojectCar = new THREE.Matrix4(),
    toCar = new THREE.Matrix4(),
    bodyBefore = new THREE.Matrix4(),
    carBox = new THREE.Box3(),
    roadAhead = {},
    head = new THREE.Vector3(),
    seat = new THREE.Quaternion(),
    glance = new THREE.Quaternion(),
    turned = new THREE.Euler(),
    sunScreen = new THREE.Vector3();
  // The six springs are fixed in the world. Check the camera against their
  // survey points, including neighbouring sections across a hairpin.
  const wetPoints = base.points.filter(p => p.seep);
  function nearWater(position) {
    for (const p of wetPoints)
      if ((position.x - p.x) ** 2 + (position.z - p.z) ** 2 < 165 ** 2) return true;
    return false;
  }
  const fullScale = Math.min(devicePixelRatio, 1.5);
  const bufferScale = software ? Math.min(fullScale, 0.58) : fullScale;
  let mode = 0,
    yaw = 0,
    gaze = 0,
    snapped = true,
    w = 0,
    h = 0,
    scale = bufferScale,
    renderedHeight = 0,
    renderedPixels = 0,
    sceneWidth = 0,
    sceneHeight = 0,
    still = 0,
    sceneTime = performance.now() / 1000;
  const ladder = qualitySteps(fullScale),
    governor = createGovernor(ladder);
  // A CPU rasterizer stays on the last step: nothing above it can reach the target.
  let level = software ? ladder.length - 1 : governor.level,
    detail = ladder[level].detail,
    renderedLevel = -1;
  const targetSight = () => 1 - level / (ladder.length - 1);
  let sight = targetSight();
  let exposure = 1.04,
    visualBrakeHeat = 0,
    visualDirt = 0,
    // How hard the camera is being shaken, and how open the sky is above it.
    jolt = 0,
    openSky = 1;
  const steady = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lastSceneStats = { calls: 0, triangles: 0 };

  let worldWarm = false, sectorsWarm = false;
  // The old weather stays on screen until the new sky is ready.
  async function setCondition(next, signal) {
    await world.setCondition(next, signal, (texture) => uploadStageTexture(renderer, texture, signal));
    condition = next;
    fitShadows();
    if (condition.id === 'night') birds?.hide();
    // The shadow of the car takes its strength when the level is applied.
    renderedLevel = -1;
    snapped = true;
  }
  async function configure(nextRoute, nextCar, { signal, onProgress, condition: nextCondition = condition, ghostCar: nextGhost = ghostCar } = {}) {
    signal?.throwIfAborted();
    // A restored context has lost its extensions.
    timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (nextCondition !== condition) {
      onProgress?.(0.56, 'Changing the weather');
      await setCondition(nextCondition, signal);
    }
    route = nextRoute;
    car = nextCar;
    const changed = carId !== car.id + car.livery;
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
    const newGhost = nextGhost !== ghostCar;
    if (newGhost) {
      ghost?.dispose();
      ghost = ghostCar = undefined;
      if (nextGhost) ghost = await makeGhostCar(scene, nextGhost, signal);
      ghostCar = nextGhost;
    }
    ghostPose = null;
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
    if (changed || newGhost || !worldWarm) {
      onProgress?.(0.75, 'Compiling lighting');
      await nextPaint(signal);
      renderer.toneMapping = post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      if (post) renderer.setRenderTarget(post.ensureSize(48, 27, detail === 2));
      try {
        await warmPrograms(worldWarm && !newGhost ? model.group : scene, signal, onProgress);
      } finally {
        if (post) renderer.setRenderTarget(null);
      }
      worldWarm = true;
    }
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
        m.receiveShadow = true;
      }
    });
    marks = tyreMarks(scene, car);
    spray = makeTyreSpray(scene, car);
    effects = createStageEffects(scene, car);
    await waitForAssets(model.ready, signal);
    carId = car.id + car.livery;
    applyStageLighting(model.group);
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

  function readTiming() {
    if (!timing || !gl.getQueryParameter(timing, gl.QUERY_RESULT_AVAILABLE)) return;
    const seconds = gl.getQueryParameter(timing, gl.QUERY_RESULT) / 1e9;
    if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuTime = gpuTime ? gpuTime + (seconds - gpuTime) * 0.08 : seconds;
    gl.deleteQuery(timing);
    timing = null;
  }

  function sampleFrame(dt) {
    readTiming();
    // Hold 60 fps, or the display's own rate when the browser paces it lower.
    if (!governor.sample(dt, displayFrameSeconds(), gpuTime) || software) return;
    level = governor.level;
    detail = ladder[level].detail;
    gpuTime = 0;
  }

  function updateStageShadows(position, fx, fz, force = false) {
    const { x, y, z } = position;
    shadowCenter.set(x + fx * 10, y, z + fz * 10);
    if (force || sun.shadow.needsUpdate || outsideShadowCache(sun, shadowCenter)) {
      positionShadow(sun, shadowCenter, 174);
      sun.shadow.needsUpdate = true;
    }
    // Stagger the two updates by a frame during driving. On a camera cut
    // both maps must cover the new position immediately.
    shadowCenter.set(x + fx * 40, y, z + fz * 40);
    if (force || broadSun.shadow.needsUpdate ||
        ((!sun.shadow.needsUpdate || snapped) && outsideShadowCache(broadSun, shadowCenter, true))) {
      positionShadow(broadSun, shadowCenter, 270);
      broadSun.shadow.needsUpdate = true;
    }
  }

  function draw(s, dt, measure = true) {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (measure && dt > 0) sampleFrame(dt);
    const timed = measure && timer && !timing && level > 0;
    if (timed) gl.beginQuery(timer.TIME_ELAPSED_EXT, (timing = gl.createQuery()));
    const activeDetail = detail, { reach } = ladder[level];
    const qualityChanged = level !== renderedLevel;
    if (qualityChanged) {
      renderedLevel = level;
      scale = Math.min(bufferScale, ladder[level].scale);
      // At reduced detail the shadow atlas contains the static stage. The
      // car's own moving contact shadow remains directly beneath its wheels.
      renderer.shadowMap.autoUpdate = false;
      if (carSun) carSun.shadow.intensity = activeDetail === 0 ? 0.96 * condition.shadow : 0;
      if (broadSun) {
        const size = Math.min(
          fullShadowSize,
          activeDetail === 0 ? fullShadowSize : activeDetail === 1 ? 1024 : 512,
        );
        for (const light of [sun, broadSun]) {
          const resolution = reach > 1 ? fullShadowSize + 512 : light === sun ? size : Math.min(1024, size);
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
      const drawn = post ? ladder[level].drawn / ladder[level].scale : 1;
      sceneWidth = Math.max(1, Math.round(renderedPixels * drawn));
      sceneHeight = Math.max(1, Math.round(renderedHeight * drawn));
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
        visualDirt + dt * absSpeed * ((s.surface === 'gravel' ? 0.00032 : 0.00018) + 0.0022 * (s.offRoad || 0) + 0.0009 * (s.wetness || 0) + (condition.snow ? 0.0005 : 0)),
      );
      if ((s.braking || 0) > 0.12 && absSpeed > 4) {
        visualBrakeHeat = Math.min(1, visualBrakeHeat + dt * s.braking * Math.min(1, absSpeed / 25) * 0.65);
      } else {
        visualBrakeHeat *= Math.exp(-dt * 0.45);
      }
    }
    // All the samples of one photo must see the same waves, leaves and
    // wipers. Resume from that instant even after a long pause.
    sceneTime += dt;
    const seated = mode === 1 && !shot;
    const sky = world.lightAt(s.x, s.z);
    model.group.position.set(s.x, s.supportY ?? s.y, s.z);
    // Keep the root group yaw-only so terrain facet slopes never jitter the rigid body;
    // sprung pitch/roll and per-wheel contact offsets come directly from integrated physics.
    model.group.rotation.set(0, -s.heading, 0, 'YXZ');
    model.update({
      sky,
      sunlight: software ? world.lightAt(s.x, s.z, 1) : 1,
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
      crumple: s.dents,
      wheelTravel: s.wheelWorldOffset ?? s.wheelTravel,
      groundAt: s.offRoad > 0.01 || Math.abs(s.groundRoll) > 0.11
        ? route.contactAt : undefined,
      distance: s.distance,
      lampPod: condition.lamps[2] > 0,
      headlights: condition.beam > 0,
      wiping: condition.rain || condition.snow ? sceneTime : null,
      inside: seated ? s : null,
    });
    model.group.updateMatrixWorld();
    const openness = .68 * sky + .32 * model.roadsideOpenness;
    s.openness = openness;
    world.updateCarOcclusion(s, car, activeDetail, openness);
    const driftBias = mode === 0 ? THREE.MathUtils.clamp(s.driftAngle || 0, -0.45, 0.45) * 0.4 : 0;
    const aheadHeading = route.sampleInto(Math.min(route.length, (s.distance || 0) + 18), roadAhead).heading;
    const roadAheadBias = mode < 2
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
        // Hang back a little in the air, so that the car is seen to rise.
        bodyY - (s.air || 0) * 0.5 + 2.38 + speed * 0.010 - Math.sin(s.pitch ?? s.groundPitch ?? 0) * trail,
        s.z - fz * trail + fx * driftSwing,
      );
      eye.y = Math.max(eye.y, route.heightAt(eye.x, eye.z, s.distance) + 0.8);
      target.set(s.x + fx * 7.5, bodyY + 1.05 + Math.sin(lookPitch) * 7.5, s.z + fz * 7.5);
    } else if (mode === 1) {
      // The head leans with the forces on it and turns to where the road goes.
      const settle = snapped ? 1 : 1 - Math.exp(-dt * 6);
      const lean = THREE.MathUtils.clamp(s.lateralG || 0, -1.2, 1.2), nod = THREE.MathUtils.clamp(s.longitudinalG || 0, -1.2, 1.2);
      head.x += (-lean * 0.03 - head.x) * settle;
      head.y += (-(s.landingImpact || 0) * 0.05 - head.y) * settle;
      head.z += (nod * 0.035 - head.z) * settle;
      gaze += (THREE.MathUtils.clamp(roadAheadBias * 2.2, -0.42, 0.42) - gaze) * (snapped ? 1 : 1 - Math.exp(-dt * 4));
      eye.copy(head).add(model.eye).applyMatrix4(model.body.matrixWorld);
      seat.setFromRotationMatrix(model.body.matrixWorld).multiply(glance.setFromEuler(turned.set(-0.075, -gaze, 0, 'YXZ')));
      target.set(0, 0, -20).applyQuaternion(seat).add(eye);
    } else if (mode === 2) {
      eye.set(s.x + fx * 0.25, bodyY + car.height + 0.1, s.z + fz * 0.25);
      const bodyPitch = (s.groundPitch || 0) * 0.45 + (s.pitch || 0) * 0.55;
      target.set(s.x + fx * 25, eye.y + Math.sin(bodyPitch) * 25 - 0.62, s.z + fz * 25);
    } else {
      const noseFwd = car.length * 0.48;
      eye.set(s.x + fx * noseFwd, bodyY + 0.68, s.z + fz * noseFwd);
      const bodyPitch = (s.groundPitch || 0) * 0.45 + (s.pitch || 0) * 0.55;
      target.set(s.x + fx * (noseFwd + 25), eye.y + Math.sin(bodyPitch) * 25 - 0.12, s.z + fz * (noseFwd + 25));
    }
    if (shot) {
      eye.copy(shot.eye);
      target.copy(shot.target);
    }
    // Photo mode updates one shot in place while the simulation is stopped.
    // Detect a new framing before overwriting the previous camera pose.
    const reframed = dt === 0 && shot && (!camera.position.equals(eye) || !look.equals(target) ||
      Math.abs(camera.fov - shot.fov) > .02);
    if (snapped || mode !== 0 || shot) {
      camera.position.copy(eye);
      look.copy(target);
    } else {
      camera.position.lerp(eye, 1 - Math.exp(-dt * 12));
      look.lerp(target, 1 - Math.exp(-dt * 14));
    }
    const speedFovN = THREE.MathUtils.clamp((speed - 10) / 38, 0, 1);
    const speedFovT = speedFovN * speedFovN * (3 - 2 * speedFovN);
    const baseFov = [58, 60, 62, 66][mode], addFov = [9, 4, 7.5, 8][mode];
    const targetFov = baseFov + speedFovT * addFov + Math.max(0, s.longitudinalG || 0) * (mode === 0 ? 1.5 : 1.0);
    const nextFov = shot ? shot.fov : snapped || dt <= 0 ? targetFov : camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-dt * 6));
    if (Math.abs(camera.fov - nextFov) > 0.02) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(look);
    // A camera fixed to the car or following it feels the road: a kick on a
    // landing or a knock, and a tremble on rough ground. The head in the
    // cockpit has its own movement and a film camera stands on a tripod.
    if (dt > 0 && !shot && mode !== 1 && !steady) {
      jolt = Math.max(jolt * Math.exp(-dt * 7), 0.9 * (s.landingImpact || 0), 1.1 * (s.impact || 0));
      const rough = (s.bumpIntensity || 0) * Math.min(1, Math.abs(s.speed) / 30);
      const kick = jolt * 0.011 + rough * 0.0024, t = sceneTime;
      camera.rotateX(kick * (Math.sin(t * 61) * 0.6 + Math.sin(t * 97 + 1.3) * 0.4));
      camera.rotateZ(kick * 0.6 * (Math.sin(t * 53 + 0.7) * 0.6 + Math.sin(t * 83) * 0.4));
    }
    if (seated) camera.quaternion.copy(seat);
    if (broadSun) updateStageShadows(s, fx, fz);
    // Across a camera cut the previous frame says nothing about motion.
    const cut = snapped || dt <= 0;
    // While nothing moves, count the frames that make up the picture.
    still = snapped || reframed || resized || qualityChanged ? 0 : dt > 0 ? -1 : Math.max(0, still) + 1;
    snapped = false;
    camera.updateMatrixWorld();
    // Aim the lamps with the sprung chassis. Both the lens height and the
    // cut-off should follow braking dive, cambers and the crest of a hill.
    headlamp.position.value.set(0, .66 - s.setup.cg, -car.length * .46).applyMatrix4(model.body.matrixWorld)
      .applyMatrix4(camera.matrixWorldInverse);
    headlamp.direction.value.set(0, -.045, -1).transformDirection(model.body.matrixWorld)
      .transformDirection(camera.matrixWorldInverse);
    headlamp.right.value.set(1, 0, 0).transformDirection(model.body.matrixWorld)
      .transformDirection(camera.matrixWorldInverse);
    world.updateCarWake?.(s);
    world.updateKnocked(s, dt);
    if (dt > 0) sight = approachSight(sight, targetSight(), dt);
    world.update(camera, activeDetail, sight, false, sceneTime);
    if (ghost) {
      if (ghostPose) ghost.place(ghostPose, s);
      else ghost.group.visible = false;
    }
    if (carSun && activeDetail === 0) {
      positionShadow(carSun, shadowCenter.set(s.x, s.y, s.z), 12);
      carSun.shadow.needsUpdate = true;
    }
    if (broadSun)
      renderer.shadowMap.needsUpdate = sun.shadow.needsUpdate || broadSun.shadow.needsUpdate || carSun.shadow.needsUpdate;
    // Nothing falls under a roof: the sky is closed inside a covered bridge
    // and half open in a wood.
    const above = THREE.MathUtils.smoothstep(world.lightAt(camera.position.x, camera.position.z), 0.27, 0.45);
    openSky = dt <= 0 ? above : openSky + (above - openSky) * (1 - Math.exp(-dt * 6));
    spray.update(s, dt, sceneHeight, camera.fov, openSky);
    effects?.update(s, dt, camera, sceneHeight, camera.fov, activeDetail, route.character(s.distance), seated, shot?.still, openSky);
    marks.update(s, route);
    const onward = route === base ? 1 : -1, along = onward > 0 ? s.distance : base.length - s.distance;
    if (condition.id !== 'night') birds?.update(s, dt, along, onward);
    const mirrors = Boolean(post && activeDetail === 0 && world.sky && (condition.wet > 0.2 || (condition.snow && nearWater(camera.position))));
    world.mirror.value = mirrors ? 1 : 0;
    if (post) {
      camera.getWorldDirection(camFwd);
      const sunDot = camFwd.dot(sunDirection);
      // The eye stops down when it looks into the low sun.
      const targetExposure = (1.06 + 1.05 * (1 - openness)) *
        condition.exposure * (1 - 0.19 * condition.glare * openness * THREE.MathUtils.smoothstep(sunDot, 0.5, 0.95));
      exposure = dt > 0 ? exposure + (targetExposure - exposure) * (1 - Math.exp(-dt * 2.4)) : targetExposure;
      sunWorld.copy(camera.position).addScaledVector(sunDirection, 1000);
      sunNDC.copy(sunWorld).project(camera);
      sunScreen.set(sunNDC.x * 0.5 + 0.5, sunNDC.y * 0.5 + 0.5, sunDot);
      const cropped = renderedPixels < canvas.width || renderedHeight < canvas.height;
      const savedScissorTest = renderer.getScissorTest();
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(post.ensureSize(sceneWidth, sceneHeight, activeDetail === 2, renderedPixels, renderedHeight));
      const lens = camera.projectionMatrix.elements, offset = post.nextJitter();
      const [shiftX, shiftY] = [lens[8], lens[9]];
      lens[8] -= (2 * offset.x) / sceneWidth;
      lens[9] -= (2 * offset.y) / sceneHeight;
      renderer.render(scene, camera);
      lens[8] = shiftX;
      lens[9] = shiftY;
      lastSceneStats.calls = renderer.info.render.calls;
      lastSceneStats.triangles = renderer.info.render.triangles;
      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, renderedPixels / bufferScale, renderedHeight / bufferScale);
      renderer.setScissor(0, 0, renderedPixels / bufferScale, renderedHeight / bufferScale);
      renderer.setScissorTest(savedScissorTest && cropped);
      // From just above the road to the top of the wing, measured from the sprung body.
      const side = car.width / 2 + 0.12, end = car.length / 2 + 0.2;
      carBox.min.set(-side, 0.05 - s.setup.cg, -end);
      carBox.max.set(side, car.height + 0.3 - s.setup.cg, end);
      post.renderComposite({
        exposure,
        sunScreen,
        sunOpenness: openness,
        glare: condition.glare,
        impact: s.impact || 0,
        aspect: camera.aspect,
        camera,
        detailed: activeDetail === 0,
        air: activeDetail === 0 && broadSun ? airLight(condition, sun, broadSun) : null,
        sky: mirrors ? world.sky : null,
        // Under trees the sky a ray would find off screen is mostly hidden.
        skyShade: condition.sky * (0.35 + 0.65 * openness),
        reproject: reproject.multiplyMatrices(viewProjection, camera.matrixWorld),
        // The car takes its own way from frame to frame.
        toCar: toCar.copy(model.body.matrixWorld).invert().multiply(camera.matrixWorld),
        reprojectCar: reprojectCar.multiplyMatrices(viewProjection, bodyBefore).multiply(toCar),
        carBox,
        still,
        // A quarter of the frame is exposed. A film camera's half smears the
        // verges too much to read the road.
        shutter: cut ? 0 : 0.25,
        carView: carView.set(s.x, (s.supportY ?? s.y) + 0.7, s.z, 1).applyMatrix4(camera.matrixWorldInverse).setW(2.4),
        time: sceneTime,
        // Drops gather on the windscreen, or on the lens of a camera outside it.
        rain: mode && !shot ? condition.rain : 0,
        screen: seated ? model.screen : null,
        body: model.body.matrixWorld,
        focus: eye.distanceTo(target),
        blur: shot?.blur ?? 0,
      });
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      bodyBefore.copy(model.body.matrixWorld);
    } else {
      renderer.setRenderTarget(null);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06 * condition.exposure;
      renderer.render(scene, camera);
      lastSceneStats.calls = renderer.info.render.calls;
      lastSceneStats.triangles = renderer.info.render.triangles;
    }
    const fence = inFlight.length < 3 && gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) inFlight.push(fence);
    if (timed) gl.endQuery(timer.TIME_ELAPSED_EXT);
  }
  // Three frames may wait for the graphics card. Not every browser stops a slow
  // one from collecting more, and then the car answers the wheel seconds late.
  function busy() {
    while (inFlight.length && gl.clientWaitSync(inFlight[0], 0, 0) !== gl.TIMEOUT_EXPIRED) gl.deleteSync(inFlight.shift());
    return inFlight.length > 2;
  }
  async function prepareSectorViews(signal, onProgress) {
    // compile() covers colour programs. The shadow renderer selects its own
    // depth variants from the casters actually visible at each landscape.
    const probe = new THREE.PerspectiveCamera(54, 16 / 9, camera.near, camera.far);
    const viewport = renderer.getViewport(new THREE.Vector4());
    const scissor = renderer.getScissor(new THREE.Vector4());
    const scissorTest = renderer.getScissorTest();
    try {
      model.group.visible = false;
      renderer.toneMapping = post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      if (post) {
        renderer.setRenderTarget(post.ensureSize(48, 27, detail === 2));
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
        if (broadSun) {
          updateStageShadows(p, fx, fz, true);
          // The colour shaders bind all three comparison samplers, even
          // when the car is hidden. Give the third one a cleared depth map.
          if (!carSun.shadow.map) {
            positionShadow(carSun, shadowCenter.set(p.x, p.y, p.z), 12);
            carSun.shadow.needsUpdate = true;
          }
          renderer.shadowMap.needsUpdate = true;
        }
        world.update(probe, detail, sight);
        renderer.render(scene, probe);
      }
      // The first real view needs the correct shadow LOD and car position.
      sun.shadow.needsUpdate = broadSun.shadow.needsUpdate = true;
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
    busy,
    drawGrid(state) {
      // The car sits still during the countdown. Keep the prepared frame
      // until the camera or canvas changes, leaving these refreshes idle.
      // It takes a few frames to become smooth.
      if (snapped || (post && still < 16) || w !== canvas.clientWidth || h !== canvas.clientHeight) draw(state, 0, false);
    },
    startingGrid,
    configure,
    setCondition,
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
    // The recorded car to draw ahead or behind, or null for an empty road.
    chase(pose) {
      ghostPose = pose;
    },
    // What the camera hears: the crowd and, from the roadside, the moving car.
    hear(s) {
      const { crowd, crowdSide } = world.crowdHeard;
      if (!shot) {
        const inside = mode === 1;
        // The blades turn fastest halfway across the glass.
        const wiper = inside && (condition.rain || condition.snow)
          ? Math.abs(Math.sin((2 * Math.PI * sceneTime) / model.screen.period)) : 0;
        return { crowd, crowdSide, rain: condition.rain, night: condition.id === 'night', inside, wiper };
      }
      const x = s.x - camera.position.x, z = s.z - camera.position.z, far = Math.hypot(x, z);
      const vx = Math.sin(s.heading) * s.speed, vz = -Math.cos(s.heading) * s.speed;
      // A camera that travels with the car hears no change of pitch.
      const closing = !shot.still ? 0 : -(vx * x + vz * z) / far;
      return { crowd, crowdSide, rain: condition.rain, night: condition.id === 'night', far: Math.max(0, far - 6), closing };
    },
    // Film from a fixed place: `eye` and `target` vectors, a field of view and
    // the `blur` of what is out of focus, as a fraction of the picture height.
    // A new shot is a cut. Pass null to give the camera back to the driver.
    film(next) {
      if (next !== shot) snapped = true;
      shot = next;
    },
    // The scene in the best quality this device can draw, as a JPEG file.
    picture(s) {
      const kept = level, previousSight = sight;
      if (!software) level = 0;
      sight = targetSight();
      detail = ladder[level].detail;
      // Many slightly shifted frames make one clean print.
      for (let i = 0; i < (post ? 24 : 1); i++) draw(s, 0, false);
      const file = new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94));
      level = kept;
      sight = previousSight;
      detail = ladder[level].detail;
      return file;
    },
    changeCamera() {
      mode = (mode + 1) % 4;
      snapped = true;
      return ['Chase cam', 'Cockpit cam', 'Bonnet cam', 'Bumper cam'][mode];
    },
    getStats() {
      return {
        fps: Math.round(1 / governor.frameTime),
        sight: sightRanges(sight),
        detail,
        scale,
        drawn: ladder[level].drawn,
        reach: ladder[level].reach,
        gpu: gpuTime * 1000,
        calls: lastSceneStats.calls,
        triangles: lastSceneStats.triangles,
        programs: renderer.info.programs.length,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
    },
  };
}
