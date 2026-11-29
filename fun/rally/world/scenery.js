import * as THREE from 'three';
import { buildCzechReliefSteps } from './relief.js';
import { buildGroundSteps, buildRoadSteps } from './landscape.js';
import { placeGrasslandSteps } from './grassland.js';
import { placeBrookSteps } from './brook.js';
import { placeLandmarksSteps } from './structures.js';
import { plantStageSteps } from './vegetation.js';
import { finishSteps, phase, runSteps, waitForAssets } from './construction.js';
import { carOcclusion } from './car-occlusion.js';
import { stageTextureLoader } from './stage-textures.js';
import { loadDaylight, sunDirection } from './daylight.js';

function randomGenerator(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function worldTask(scene, stage, route, fail) {
  const root = new THREE.Group();
  root.name = stage.name;
  scene.add(root);
  const textures = new Map(),
    resources = new Set(),
    batches = new Map(),
    reservations = [];
  const manager = new THREE.LoadingManager();
  // Hold the manager open while yielded construction schedules more images.
  // Otherwise a quick image load between phases could resolve world.ready.
  const constructionItem = 'stage construction';
  manager.itemStart(constructionItem);
  const ready = new Promise((resolve, reject) => {
    manager.onLoad = resolve;
    manager.onError = (url) => {
      const error = new Error('Could not load the stage asset ' + url.split('/').at(-1));
      reject(error);
      fail?.(error);
    };
  });
  ready.catch(() => {}); // The caller may still be building when an image fails.
  const loader = stageTextureLoader(manager),
    random = randomGenerator(stage.seed),
    color = new THREE.Color();
  let disposed = false;
  const url = (name) => new URL(name + '.webp', import.meta.url).href;
  const texture = (name, clamp = false) => {
    if (textures.has(name)) return textures.get(name);
    const t = loader.load(url(name));
    t.name = name;
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.anisotropy = 4;
    textures.set(name, t);
    return t;
  };
  const previous = {
    background: scene.background,
    environment: scene.environment,
    fog: scene.fog,
    skyIntensity: scene.backgroundIntensity,
    environmentIntensity: scene.environmentIntensity,
  };
  const fallback = new THREE.Color(0xb7cedc);
  scene.background = fallback;
  let sky, reflections;
  const stopDaylight = loadDaylight(manager, (radiance, environment) => {
    if (disposed) {
      radiance.dispose();
      return;
    }
    if (environment) {
      reflections = scene.environment = radiance;
      textures.set('afternoon-reflections', radiance);
    } else {
      sky = scene.background = radiance;
      textures.set('afternoon-radiance', radiance);
    }
  });
  scene.backgroundIntensity = 1.0;
  scene.environmentIntensity = 0.52;
  const fog = new THREE.FogExp2(0xb2c8d8, 0.00072);
  scene.fog = fog;
  const hemi = new THREE.HemisphereLight(0xaecdf0, 0x6b6048, 0.86);
  const sun = new THREE.DirectionalLight(0xffdfa8, 3.55);
  sun.position.copy(sunDirection).multiplyScalar(100);
  root.add(hemi, sun, sun.target);
  const shadeCells = new Map();
  const ctx = {
    root,
    stage,
    carOcclusion: carOcclusion(),
    route: { ...route, obstacles: [] },
    random,
    texture,
    reservations,
    ownTexture(t) {
      textures.set(t.uuid, t);
      return t;
    },
    fences: [],
    drives: [],
    eye: new THREE.Vector3(),
    windTime: { value: 0 },
    sun,
    sunDirection,
  };
  ctx.route.heightAtProjection ??= (x, z, p) => route.heightAt(x, z, p.distance);
  ctx.shade = (x, z, radius, strength) => {
    const d = { x, z, radius, strength };
    for (let i = Math.floor((x - radius) / 20); i <= Math.floor((x + radius) / 20); i++)
      for (let j = Math.floor((z - radius) / 20); j <= Math.floor((z + radius) / 20); j++) {
        const key = i + '/' + j;
        if (!shadeCells.has(key)) shadeCells.set(key, []);
        shadeCells.get(key).push(d);
      }
  };
  ctx.shadeAt = (x, z) => {
    const cell = shadeCells.get(Math.floor(x / 20) + '/' + Math.floor(z / 20));
    let shade = 0;
    if (cell)
      for (const b of cell) {
        const k = Math.max(0, 1 - ((x - b.x) ** 2 + (z - b.z) ** 2) / b.radius ** 2);
        shade = Math.max(shade, b.strength * k);
      }
    return shade;
  };
  const box = new THREE.BoxGeometry(1, 1, 1),
    pole = new THREE.CylinderGeometry(0.5, 0.51, 1, 8),
    boulder = new THREE.IcosahedronGeometry(1, 1);
  const rockPos = boulder.getAttribute('position');
  for (let i = 0; i < rockPos.count; i++) {
    const x = rockPos.getX(i),
      y = rockPos.getY(i),
      z = rockPos.getZ(i);
    const n = 1 + 0.14 * Math.sin(x * 8 + y * 12 + z * 7) + 0.07 * Math.cos(x * 15 - z * 11);
    rockPos.setXYZ(i, x * n, Math.max(-0.66, y * n), z * n);
  }
  boulder.computeVertexNormals();
  const masonry = new THREE.MeshLambertMaterial({ map: texture('old_stone_wall') });
  const tile = new THREE.MeshLambertMaterial({ map: texture('clay_roof_tiles') });
  const stone = new THREE.MeshLambertMaterial({ map: texture('rock_face') });
  const wood = new THREE.MeshLambertMaterial({ map: texture('weathered_brown_planks') });
  const plaster = new THREE.MeshLambertMaterial({ map: texture('plastered_wall_04') });
  const plain = new THREE.MeshLambertMaterial();
  ctx.geos = { box, pole, boulder };
  ctx.mats = { plain, masonry, tile, stone, wood, plaster };
  for (const resource of [box, pole, boulder, masonry, tile, stone, wood, plaster, plain])
    resources.add(resource);
  const temp = new THREE.Object3D();
  // Write transforms and colours directly in GPU layout. Thousands of small
  // Matrix4, Color and tuple objects would all become garbage on the same frame.
  function storeInstance(geo, mat, x, z, cell, tint) {
    const key = [geo.id, mat.id, Math.floor(x / cell), Math.floor(z / cell)].join('/');
    let batch = batches.get(key);
    if (!batch) {
      batch = { geo, mat, count: 0, matrices: new Float32Array(64), colors: new Float32Array(12) };
      batches.set(key, batch);
    }
    if (batch.count * 16 >= batch.matrices.length) {
      const matrices = new Float32Array(batch.matrices.length * 2);
      const colors = new Float32Array(batch.colors.length * 2);
      matrices.set(batch.matrices);
      colors.set(batch.colors);
      batch.matrices = matrices;
      batch.colors = colors;
    }
    temp.updateMatrix();
    temp.matrix.toArray(batch.matrices, batch.count * 16);
    color.set(tint).toArray(batch.colors, batch.count * 3);
    batch.count++;
  }
  ctx.instance = (geo, mat, x, y, z, sx, sy, sz, angle = 0, tint = 0xffffff, rx = 0, rz = 0) => {
    const cell = mat.userData.cellSize ?? (mat.userData.range === 130 ? 96 : 220);
    temp.position.set(x, y, z);
    temp.rotation.set(rx, angle, rz, 'YXZ');
    temp.scale.set(sx, sy, sz);
    storeInstance(geo, mat, x, z, cell, tint);
  };
  const direction = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0);
  ctx.beam = (ax, ay, az, bx, by, bz, thick, mat = plain, tint = 0x776847) => {
    direction.set(bx - ax, by - ay, bz - az);
    const len = direction.length();
    temp.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    temp.quaternion.setFromUnitVectors(up, direction.divideScalar(len));
    temp.scale.set(thick, len, thick);
    storeInstance(pole, mat, ax, az, 220, tint);
  };
  ctx.at = (distance, lateral) => {
    const p = route.sample(distance);
    const x = p.x + Math.cos(p.heading) * lateral,
      z = p.z + Math.sin(p.heading) * lateral;
    return { x, z, y: route.heightAt(x, z, p.distance), angle: -p.heading };
  };
  const occupied = new Map();
  let indexed = 0;
  // Landmarks append reservations as they are built. Index each once,
  // so every fern does not have to test the opposite end of the route.
  ctx.free = (x, z, pad = 0) => {
    const size = 24;
    while (indexed < reservations.length) {
      const r = reservations[indexed++];
      for (let i = Math.floor((r.x - r.sx) / size); i <= Math.floor((r.x + r.sx) / size); i++)
        for (let j = Math.floor((r.z - r.sz) / size); j <= Math.floor((r.z + r.sz) / size); j++) {
          const key = i * 65536 + j;
          if (!occupied.has(key)) occupied.set(key, []);
          occupied.get(key).push(r);
        }
    }
    for (let i = Math.floor((x - pad) / size); i <= Math.floor((x + pad) / size); i++)
      for (let j = Math.floor((z - pad) / size); j <= Math.floor((z + pad) / size); j++) {
        const near = occupied.get(i * 65536 + j);
        if (near?.some((r) => Math.abs(x - r.x) < r.sx + pad && Math.abs(z - r.z) < r.sz + pad)) return false;
      }
    return true;
  };
  let updateGrass;
  const renderCells = [];
  function* construct() {
    yield* phase(placeLandmarksSteps(ctx), 0.01, 0.25, 'Building villages and rock formations');
    yield* placeBrookSteps(ctx);
    yield* phase(plantStageSteps(ctx), 0.25, 0.46, 'Planting forest and roadside vegetation');
    yield* phase(buildGroundSteps(ctx), 0.46, 0.73, 'Shaping the stage terrain');
    yield* phase(buildCzechReliefSteps(ctx), 0.73, 0.75, 'Building distant hills');
    yield* phase(buildRoadSteps(ctx), 0.75, 0.81, 'Laying the road and shoulders');
    updateGrass = yield* phase(placeGrasslandSteps(ctx), 0.81, 0.95, 'Growing meadow grass');
    yield [0.95, 'Preparing scenery'];
    shadeCells.clear();
    occupied.clear();
    let batchIndex = 0;
    for (const { geo, mat, count, matrices, colors } of batches.values()) {
      if (!(batchIndex++ % 32)) yield;
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.instanceMatrix.array.set(matrices.subarray(0, count * 16));
      mesh.instanceColor = new THREE.InstancedBufferAttribute(colors.slice(0, count * 3), 3);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.range = mat.userData.range ?? 520;
      if (mat.userData.treeDepth) mesh.customDepthMaterial = mat.userData.treeDepth;
      mesh.castShadow =
        Boolean(mat.userData.treeDepth) || (!mat.isMeshBasicMaterial && !mat.userData.understory);
      mesh.receiveShadow = !mat.isMeshBasicMaterial;
      root.add(mesh);
    }
    batches.clear();
    const register = (node) => {
      if (!node.isMesh && !node.isLineSegments) return;
      if (node.name === 'Hruboskalsko · DMR 5G') return;
      const geom = node.geometry;
      if (!geom.boundingSphere) geom.computeBoundingSphere();
      const b = (node.boundingSphere ?? geom.boundingSphere).clone().applyMatrix4(node.matrixWorld);
      const range = node.userData.terrain ? Infinity : (node.userData.range ?? 630);
      if (
        !node.isInstancedMesh &&
        node.isMesh &&
        !node.userData.terrain &&
        !node.userData.road &&
        !node.userData.grass &&
        !node.material.isMeshBasicMaterial &&
        !node.material.transparent
      ) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
      renderCells.push({ node, b, range });
    };
    root.updateWorldMatrix(true, false);
    for (let i = 0; i < root.children.length; i++) {
      if (!(i % 96)) yield;
      const child = root.children[i];
      child.updateWorldMatrix(false, true);
      child.traverse(register);
    }
    manager.itemEnd(constructionItem);
  }
  let lastX = Infinity,
    lastZ = Infinity,
    lastFwdX = 0,
    lastFwdZ = -1,
    lastBroadActive = true;
  const _camDir = new THREE.Vector3();
  const world = {
    updateCarOcclusion: ctx.carOcclusion.update,
    get roadsideReflections() { return ctx.roadsideReflections; },
    get textures() {
      return textures.values();
    },
    ready,
    sun,
    update(camera, detail = 0, broadShadowActive = true) {
      ctx.eye.copy(camera.position);
      ctx.windTime.value = performance.now() * 0.001;
      const x = camera.position.x,
        z = camera.position.z;
      camera.getWorldDirection(_camDir);
      const fwdLen = Math.hypot(_camDir.x, _camDir.z) || 1;
      const fwdX = _camDir.x / fwdLen,
        fwdZ = _camDir.z / fwdLen;
      const travelled = (x - lastX) ** 2 + (z - lastZ) ** 2;
      const turned = Math.abs(fwdX - lastFwdX) + Math.abs(fwdZ - lastFwdZ);
      if (
        detail === ctx.lastDetail &&
        broadShadowActive === lastBroadActive &&
        travelled < (detail ? 4 : 25) &&
        turned < 0.25
      )
        return;
      ctx.lastDetail = detail;
      lastBroadActive = broadShadowActive;
      if (ctx.surfaceReliefRange) ctx.surfaceReliefRange.value = detail === 2 ? 23 : detail === 1 ? 41 : 72;
      lastX = x;
      lastZ = z;
      lastFwdX = fwdX;
      lastFwdZ = fwdZ;
      for (const { node, b, range } of renderCells) {
        const dx = b.center.x - x,
          dz = b.center.z - z;
        const distSq = dx * dx + dz * dz;
        const understory =
          node.isInstancedMesh &&
          range <= 130 &&
          (node.material.isMeshBasicMaterial || node.material.userData.understory);
        const visibleRange = detail && understory ? range * (detail === 1 ? 0.79 : 0.6) : range;
        const rLimit = visibleRange + b.radius;
        let vis = distSq < rLimit * rLimit;
        if (vis && understory && dx * fwdX + dz * fwdZ < -(b.radius + 14)) vis = false;
        if (vis && !node.userData.terrain && distSq > 95 * 95 && dx * fwdX + dz * fwdZ < -(b.radius + 30)) {
          vis = false;
        }
        node.visible = vis;
        if (node.customDepthMaterial) {
          const sRange = detail === 2 ? 75 : detail === 1 ? (broadShadowActive ? 150 : 88) : (broadShadowActive ? 235 : 88);
          const sLimit = sRange + b.radius;
          node.castShadow = vis && distSq < sLimit * sLimit;
        }
        if (node.userData.terrain) {
          const tRange = detail === 2 ? 75 : (broadShadowActive ? 225 : 88);
          const tLimit = tRange + b.radius;
          node.castShadow = distSq < tLimit * tLimit;
        }
        if (node.userData.levels) {
          const l0 = 75 + b.radius,
            l1 = 285 + b.radius;
          const lod = distSq < l0 * l0 ? 0 : distSq < l1 * l1 ? 1 : 2;
          const index = node.userData.levels[lod];
          if (node.geometry.index !== index) node.geometry.setIndex(index);
        }
      }
      for (const { tiles, coarse, b } of ctx.groundGroups) {
        const dx = b.center.x - x,
          dz = b.center.z - z;
        const dLimit = 290 + b.radius;
        const distant = dx * dx + dz * dz > dLimit * dLimit;
        coarse.visible = distant;
        for (const tile of tiles) tile.visible = !distant;
      }
      updateGrass(camera, detail);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (route.contactAt === ctx.drivingGround) delete route.contactAt;
      loader.abort();
      stopDaylight();
      for (const { geo, mat } of batches.values()) {
        resources.add(geo);
        resources.add(mat);
      }
      batches.clear();
      scene.remove(root);
      if (scene.background === sky || scene.background === fallback) {
        scene.background = previous.background;
        scene.backgroundIntensity = previous.skyIntensity;
      }
      if (scene.environment === reflections) scene.environment = previous.environment;
      if (scene.fog === fog) {
        scene.environmentIntensity = previous.environmentIntensity;
        scene.fog = previous.fog;
      }
      root.traverse((m) => {
        if (m.userData.levels) {
          for (const index of m.userData.levels) {
            m.geometry.setIndex(index);
            m.geometry.dispose();
          }
        } else if (m.geometry) resources.add(m.geometry);
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat) resources.add(mat);
        if (m.isInstancedMesh) m.dispose();
      });
      resources.forEach((r) => r.dispose());
      for (const texture of textures.values()) {
        texture.dispose();
        texture.image?.close?.();
      }
      root.clear();
    },
  };
  return {
    world,
    manager,
    steps: construct(),
    publish() {
      route.contactAt = ctx.drivingGround;
      route.obstacles.splice(0, route.obstacles.length, ...ctx.route.obstacles);
    },
  };
}

export function populateWorld(scene, stage, route) {
  const task = worldTask(scene, stage, route);
  try {
    finishSteps(task.steps);
    task.publish();
    return task.world;
  } catch (error) {
    task.world.dispose();
    throw error;
  }
}

export async function populateWorldAsync(scene, stage, route, { signal, onProgress } = {}) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  const task = worldTask(scene, stage, route, (error) => controller.abort(error));
  let building = true,
    loaded = 0,
    total = 0;
  function imageProgress() {
    if (building || controller.signal.aborted) return;
    // Construction itself holds one manager slot. The other entries are
    // the actual downloads and HDR decodes that the start grid requires.
    const images = Math.max(0, total - 1),
      done = Math.max(0, loaded - 1);
    const fraction = images ? done / images : 1;
    onProgress?.(0.82 + 0.17 * fraction, 'Loading stage textures · ' + done + '/' + images);
  }
  task.manager.onProgress = (_url, finished, requested) => {
    loaded = finished;
    total = requested;
    try {
      imageProgress();
    } catch (error) {
      controller.abort(error);
    }
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await runSteps(task.steps, controller.signal, (fraction, label) => onProgress?.(fraction * 0.85, label));
    building = false;
    imageProgress();
    await waitForAssets(task.world.ready, controller.signal);
    onProgress?.(1, 'Stage scenery ready');
    controller.signal.throwIfAborted();
    task.publish();
    return task.world;
  } catch (error) {
    task.world.dispose();
    throw error;
  } finally {
    task.manager.onProgress = undefined;
    signal?.removeEventListener('abort', abort);
  }
}
