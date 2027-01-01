import * as THREE from 'three';
import { buildFarReliefSteps } from './relief.js';
import { buildGroundSteps, buildRoadSteps } from './landscape.js';
import { plantSkyline } from './flora/skyline.js';
import { plantVerges } from './flora/verges.js';
import { placeGrasslandSteps } from './grassland.js';
import { createKnocked } from './knocked.js';
import { trampledGrass } from './trample.js';
import { placeBrookSteps, reserveWater } from './brook.js';
import { placeLandmarksSteps } from './structures.js';
import { plantStageSteps } from './vegetation.js';
import { plantBatches } from './plant-batches.js';
import { finishSteps, phase, runSteps, waitForAssets } from './construction.js';
import { stageSkylight } from './skylight.js';
import { carOcclusion } from './car-occlusion.js';
import { sightRanges } from './sight.js';
import { stageTextureLoader } from './stage-textures.js';
import { placeCattle } from './cattle.js';
import { gatherCrowd } from './crowd.js';
import { loadSky, setDaylight, skyDome, sunDirection, weather } from './daylight.js';
import { CONDITIONS } from '../conditions.js';
import { unpackBlenderProps } from './blender-props.js';
import { defaultShaderCaps } from './shader-caps.js';

function randomGenerator(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function worldTask(scene, stage, route, fail, caps = defaultShaderCaps(), condition = CONDITIONS[0]) {
  const root = new THREE.Group();
  const plants = plantBatches(root);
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
    t.anisotropy = caps.anisotropy ?? 4;
    textures.set(name, t);
    return t;
  };
  const previous = {
    background: scene.background,
    environment: scene.environment,
    fog: scene.fog,
    environmentIntensity: scene.environmentIntensity,
  };
  const fallback = new THREE.Color(0xb7cedc);
  scene.background = fallback;
  const dome = skyDome();
  let sky, reflections, skyName;
  const hemi = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
  root.add(hemi, sun, sun.target);
  const fog = new THREE.FogExp2(0xa9b6c8, 0.00095);
  scene.fog = fog;
  const skyLoading = new AbortController();
  // Also called on a finished stage, which keeps its scenery between runs, and
  // during a drive. `upload` hands a new sky to the graphics card before it shows.
  async function applyCondition(next, signal, upload) {
    if (skyName !== (next.look ?? next.id)) {
      const loaded = await loadSky(next, signal);
      try {
        for (const texture of upload ? [loaded.radiance, loaded.reflections] : []) await upload(texture);
        signal?.throwIfAborted();
      } catch (error) {
        loaded.radiance.dispose();
        loaded.reflections.dispose();
        throw error;
      }
      sky?.dispose();
      reflections?.dispose();
      sky = dome.material.uniforms.tSky.value = loaded.radiance;
      dome.visible = true;
      reflections = scene.environment = weather.reflections.value = loaded.reflections;
      textures.set('sky-radiance', sky);
      textures.set('sky-reflections', reflections);
      skyName = next.look ?? next.id;
    }
    setDaylight(next, route.land);
    dome.material.uniforms.uLight.value = next.sky;
    scene.environmentIntensity = weather.environment.value = next.environment;
    hemi.color.set(next.hemisphere[0]);
    hemi.groundColor.set(next.hemisphere[1]);
    hemi.intensity = next.hemisphere[2];
    sun.color.set(next.sunColor);
    sun.intensity = next.sunPower;
    sun.position.copy(sunDirection).multiplyScalar(100);
  }
  setDaylight(condition, route.land);
  const skyItem = 'stage sky';
  manager.itemStart(skyItem);
  applyCondition(condition, skyLoading.signal).then(
    () => manager.itemEnd(skyItem),
    () => {
      if (!disposed) manager.itemError((condition.look ?? condition.id) + '-radiance.webp');
      manager.itemEnd(skyItem);
    },
  );
  const shadeCells = new Map();
  const ctx = {
    root,
    stage,
    caps,
    carOcclusion: carOcclusion(),
    skylight: stageSkylight(route.bounds, sunDirection, caps.software),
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
    cropRows: new Map(),
    animations: [],
    moving: new THREE.Group(),
    // xyz is the camera position, w is the end of the branch-to-crown fade.
    eye: new THREE.Vector4(),
    rowEye: new THREE.Vector4(),
    shadowEye: new THREE.Vector4(),
    // Shared by vegetation shaders. xy are crown and herb ranges, zw are
    // crop rows and modelled blades. The meadow uses a separate pair.
    plantRange: { value: new THREE.Vector4() },
    skylineRange: { value: new THREE.Vector2() },
    grassRange: { value: new THREE.Vector2() },
    groundRange: { value: new THREE.Vector3() },
    windTime: { value: 0 },
    mirror: { value: 0 },
    carWake: { value: new THREE.Vector4(0, -1000, 0, 0) },
    trample: trampledGrass(),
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
  const blenderGeos = unpackBlenderProps();
  const box = new THREE.BoxGeometry(1, 1, 1),
    pole = new THREE.CylinderGeometry(0.5, 0.51, 1, 8),
    boulder = blenderGeos.sculptedBoulderA;
  const rockNorm = texture('geology/tower-normal');
  rockNorm.colorSpace = THREE.NoColorSpace;
  const rockFace = texture('geology/tower-face');
  const barkNorm = texture('flora/bark-normal');
  barkNorm.colorSpace = THREE.NoColorSpace;
  const tileNorm = texture('architecture/pantiles-normal');
  tileNorm.colorSpace = THREE.NoColorSpace;
  const soilRelief = texture('geology/soil-relief');
  soilRelief.colorSpace = THREE.NoColorSpace;
  const swardNorm = texture('geology/sward-normal');
  swardNorm.colorSpace = THREE.NoColorSpace;
  const variationMap = texture('geology/terrain-variation');
  variationMap.colorSpace = THREE.NoColorSpace;

  const stoneWallMap = texture('old_stone_wall');
  const sandstoneMap = texture('architecture/sandstone-blocks');
  const planksMap = texture('weathered_brown_planks');
  const plasterMap = texture('plastered_wall_04');
  const tileMap = texture('clay_roof_tiles');
  const hayMap = texture('geology/dry-pasture');

  const masonry = caps.advanced
    ? new THREE.MeshStandardMaterial({
        map: stoneWallMap,
        normalMap: rockNorm,
        normalScale: new THREE.Vector2(0.62, 0.62),
        roughness: 0.92,
        metalness: 0.02,
      })
    : new THREE.MeshLambertMaterial({ map: stoneWallMap });
  const tile = caps.advanced
    ? new THREE.MeshStandardMaterial({
        map: tileMap,
        normalMap: tileNorm,
        normalScale: new THREE.Vector2(0.68, 0.68),
        roughness: 0.84,
        metalness: 0.02,
      })
    : new THREE.MeshLambertMaterial({ map: tileMap });
  const stone = caps.advanced
    ? new THREE.MeshStandardMaterial({
        map: rockFace,
        normalMap: rockNorm,
        normalScale: new THREE.Vector2(0.72, 0.72),
        vertexColors: true,
        roughness: 0.94,
        metalness: 0.02,
      })
    : new THREE.MeshLambertMaterial({ map: rockFace, vertexColors: true });
  // The scan is of a shaded wall; loose field stones lie in the sun.
  stone.color.setScalar(1.9);
  const wood = caps.advanced
    ? new THREE.MeshStandardMaterial({
        map: planksMap,
        normalMap: barkNorm,
        normalScale: new THREE.Vector2(0.48, 0.48),
        roughness: 0.89,
        metalness: 0.02,
      })
    : new THREE.MeshLambertMaterial({ map: planksMap });
  const plaster = caps.advanced
    ? new THREE.MeshStandardMaterial({
        map: plasterMap,
        normalMap: soilRelief,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughness: 0.92,
        metalness: 0.01,
      })
    : new THREE.MeshLambertMaterial({ map: plasterMap });
  const plain = caps.advanced
    ? new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.06 })
    : new THREE.MeshLambertMaterial();

  function applyPropPbrShader(mat, opts) {
    if (!caps.advanced) return mat;
    const {
      mode,
      detailStrength = 0.7,
      avgLum = 0.45,
      varScale = 0.14,
    } = opts;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uPropVar = { value: variationMap };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vPropLocalPos, vPropWorldPos, vPropWorldNormal;',
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          mat4 _propMat = modelMatrix;
          #ifdef USE_INSTANCING
            _propMat = modelMatrix * instanceMatrix;
          #endif
          vPropLocalPos = position;
          vPropWorldPos = (_propMat * vec4(position, 1.0)).xyz;
          vPropWorldNormal = normalize(mat3(_propMat) * objectNormal);`,
        );

      let frag = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D uPropVar;\nvarying vec3 vPropLocalPos, vPropWorldPos, vPropWorldNormal;',
        );

      if (mat.map) {
        frag = frag.replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec3 _texSample = texture2D(map, vMapUv).rgb;
            diffuseColor.rgb *= clamp(mix(vec3(1.0), _texSample / max(0.24, ${avgLum.toFixed(2)}), ${detailStrength.toFixed(2)}), 0.46, 1.54);
          #endif`,
        );
      }

      let colorPost = `
        vec3 _pVar = texture2D(uPropVar, vPropWorldPos.xz * ${varScale.toFixed(2)} + vPropWorldPos.y * 0.03).rgb;
        float _pLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        float _pChroma = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));`;
      let roughPost = '';
      let metalPost = '';

      if (mode === 'wood') {
        colorPost += `
        float _pDamp = 1.0 - smoothstep(-0.02, 0.36, vPropLocalPos.y);
        diffuseColor.rgb *= mix(1.0, 0.62, _pDamp * 0.62);
        diffuseColor.rgb *= 0.88 + 0.24 * _pVar.r;`;
        roughPost = `
        #ifdef USE_MAP
          float _wGrain = dot(texture2D(map, vMapUv).rgb, vec3(0.30, 0.58, 0.12));
          roughnessFactor = clamp(roughnessFactor + (0.38 - _wGrain) * 0.20, 0.55, 0.98);
        #endif
        if (vPropLocalPos.y > 7.46) {
          roughnessFactor = 0.18;
        } else if ((vPropLocalPos.y > 6.40 && vPropLocalPos.y < 7.52 && _pChroma < 0.09) || vPropLocalPos.y > 7.75 || (vPropLocalPos.y > 0.14 && vPropLocalPos.y < 0.62 && _pChroma < 0.08)) {
          roughnessFactor = 0.42;
        }`;
        metalPost = `
        if ((vPropLocalPos.y > 6.40 && vPropLocalPos.y < 7.52 && _pChroma < 0.09) || vPropLocalPos.y > 7.75 || (vPropLocalPos.y > 0.14 && vPropLocalPos.y < 0.62 && _pChroma < 0.08)) {
          metalnessFactor = 0.65;
        }`;
      } else if (mode === 'stone') {
        colorPost += `
        float _sDamp = 1.0 - smoothstep(-0.15, 0.44, vPropLocalPos.y);
        float _sUp = smoothstep(0.42, 0.88, vPropWorldNormal.y);
        float _sMoss = clamp(_sUp * (0.24 + 0.44 * _pVar.g) + _sDamp * 0.40, 0.0, 0.64);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.56, 0.64, 0.40), _sMoss);
        diffuseColor.rgb *= 0.89 + 0.22 * _pVar.r;`;
        roughPost = `
        roughnessFactor = clamp(roughnessFactor + (_pVar.b - 0.5) * 0.14, 0.74, 0.98);`;
      } else if (mode === 'metal') {
        colorPost += `
        float _mFooting = step(vPropLocalPos.y, 0.26) * (1.0 - smoothstep(0.04, 0.10, _pChroma));
        diffuseColor.rgb *= mix(0.92 + 0.16 * _pVar.r, 0.86 + 0.20 * _pVar.g, _mFooting);`;
        roughPost = `
        float _mSign = step(0.18, _pChroma) + step(0.75, _pLuma) * step(0.28, vPropLocalPos.y);
        if (_mFooting > 0.5) {
          roughnessFactor = 0.92;
        } else if (_mSign > 0.5) {
          roughnessFactor = 0.20;
        } else {
          roughnessFactor = clamp(0.32 + _pVar.g * 0.22, 0.26, 0.56);
        }`;
        metalPost = `
        if (_mFooting > 0.5 || _mSign > 0.5) {
          metalnessFactor = _mSign > 0.5 ? 0.08 : 0.02;
        } else {
          metalnessFactor = 0.68;
        }`;
      } else if (mode === 'fabric') {
        colorPost += `
        diffuseColor.rgb *= 0.93 + 0.14 * _pVar.r;`;
        roughPost = `
        float _fMetal = step(vPropLocalPos.y, 2.02) * (1.0 - smoothstep(0.06, 0.14, _pChroma)) * (1.0 - smoothstep(0.68, 0.78, _pLuma));
        roughnessFactor = _fMetal > 0.5 ? 0.48 : clamp(0.72 + _pVar.b * 0.14, 0.66, 0.90);`;
        metalPost = `
        metalnessFactor = _fMetal > 0.5 ? 0.42 : 0.03;`;
      } else if (mode === 'hay') {
        colorPost += `
        float _hStraw = 1.0 - smoothstep(0.0, 0.25, abs(vPropLocalPos.y - 0.12));
        diffuseColor.rgb *= (0.91 + 0.18 * _pVar.r) * mix(1.0, 0.85, _hStraw * 0.35);`;
        roughPost = `
        roughnessFactor = clamp(0.91 + (_pVar.g - 0.5) * 0.10, 0.84, 0.99);`;
      }

      frag = frag.replace('#include <color_fragment>', `#include <color_fragment>\n${colorPost}`);
      if (roughPost) {
        frag = frag.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${roughPost}`);
      }
      if (metalPost) {
        frag = frag.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${metalPost}`);
      }
      shader.fragmentShader = frag;
    };
    mat.customProgramCacheKey = () => `rally-prop-${mode}-v1`;
    return mat;
  }

  const woodProp = applyPropPbrShader(
    caps.advanced
      ? new THREE.MeshStandardMaterial({
          map: planksMap,
          normalMap: barkNorm,
          normalScale: new THREE.Vector2(0.55, 0.55),
          vertexColors: true,
          roughness: 0.88,
          metalness: 0.02,
        })
      : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { mode: 'wood', detailStrength: 0.68, avgLum: 0.34, varScale: 0.14 },
  );
  const stoneProp = applyPropPbrShader(
    caps.advanced
      ? new THREE.MeshStandardMaterial({
          map: sandstoneMap,
          normalMap: rockNorm,
          normalScale: new THREE.Vector2(0.68, 0.68),
          vertexColors: true,
          roughness: 0.91,
          metalness: 0.02,
        })
      : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { mode: 'stone', detailStrength: 0.72, avgLum: 0.58, varScale: 0.11 },
  );
  const metalProp = applyPropPbrShader(
    caps.advanced
      ? new THREE.MeshStandardMaterial({
          normalMap: soilRelief,
          normalScale: new THREE.Vector2(0.14, 0.14),
          vertexColors: true,
          roughness: 0.42,
          metalness: 0.35,
        })
      : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { mode: 'metal', varScale: 0.18 },
  );
  const fabricProp = applyPropPbrShader(
    caps.advanced
      ? new THREE.MeshStandardMaterial({
          normalMap: swardNorm,
          normalScale: new THREE.Vector2(0.18, 0.18),
          vertexColors: true,
          roughness: 0.78,
          metalness: 0.04,
        })
      : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { mode: 'fabric', varScale: 0.22 },
  );
  const hayProp = applyPropPbrShader(
    caps.advanced
      ? new THREE.MeshStandardMaterial({
          map: hayMap,
          normalMap: swardNorm,
          normalScale: new THREE.Vector2(0.85, 0.85),
          vertexColors: true,
          roughness: 0.94,
          metalness: 0.0,
        })
      : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { mode: 'hay', detailStrength: 0.75, avgLum: 0.46, varScale: 0.16 },
  );
  const prop = metalProp;

  metalProp.userData.range = 420;
  metalProp.userData.cellSize = 200;
  woodProp.userData.range = 300;
  woodProp.userData.cellSize = 120;
  stoneProp.userData.range = 620;
  stoneProp.userData.cellSize = 220;
  fabricProp.userData.range = 360;
  fabricProp.userData.cellSize = 180;
  hayProp.userData.range = 360;
  hayProp.userData.cellSize = 180;

  ctx.geos = { box, pole, boulder, ...blenderGeos };
  ctx.mats = {
    plain,
    masonry,
    tile,
    stone,
    wood,
    plaster,
    prop,
    woodProp,
    stoneProp,
    metalProp,
    fabricProp,
    hayProp,
  };
  for (const resource of [
    box,
    pole,
    ...Object.values(blenderGeos),
    masonry,
    tile,
    stone,
    wood,
    plaster,
    plain,
    prop,
    woodProp,
    stoneProp,
    fabricProp,
    hayProp,
  ])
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
    collecting?.push({ batch, index: batch.count });
    batch.count++;
  }
  // Everything `build` places gives way together when a car hits the obstacle.
  let collecting = null;
  ctx.knockable = (obstacle, build) => {
    collecting = obstacle.parts = [];
    build();
    collecting = null;
    ctx.route.obstacles.push(obstacle);
  };
  ctx.instance = (geo, mat, x, y, z, sx, sy, sz, angle = 0, tint = 0xffffff, rx = 0, rz = 0) => {
    const cell = geo.userData.skyline ? 512 : (mat.userData.cellSize ?? (mat.userData.range === 130 ? 96 : 220));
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
  let updateGrass, crowd, cattle;
  const renderCells = [], casters = [];
  function* construct() {
    const { land } = route;
    reserveWater(ctx);
    yield* phase((land.landmarks ?? placeLandmarksSteps)(ctx), 0.01, 0.25, 'Building villages and landmarks');
    yield* placeBrookSteps(ctx);
    yield* phase((land.planting ?? plantStageSteps)(ctx), 0.25, 0.46, 'Planting forest and roadside vegetation');
    yield* phase(buildGroundSteps(ctx), 0.46, 0.71, 'Shaping the stage terrain');
    yield* phase(ctx.skylight.bake(), 0.71, 0.73, 'Baking light through the canopy');
    yield* phase(buildFarReliefSteps(ctx), 0.73, 0.74, 'Building distant hills');
    if (ctx.afterTerrain) yield* ctx.afterTerrain();
    yield* phase(plantSkyline(ctx), 0.74, 0.75, 'Planting the skyline');
    yield* phase(buildRoadSteps(ctx), 0.75, 0.81, 'Laying the road and shoulders');
    updateGrass = yield* phase(placeGrasslandSteps(ctx), 0.81, 0.95, 'Growing meadow grass');
    yield* plantVerges(ctx);
    yield [0.95, 'Preparing scenery'];
    crowd = yield* gatherCrowd(ctx);
    cattle = placeCattle(ctx);
    for (const resource of [...crowd.owned, ...cattle.owned]) resources.add(resource);
    shadeCells.clear();
    occupied.clear();
    let batchIndex = 0;
    for (const batch of batches.values()) {
      const { geo, mat, count, matrices, colors } = batch;
      if (!(batchIndex++ % 32)) yield;
      const mesh = (batch.mesh = new THREE.InstancedMesh(geo, mat, count));
      batch.matrices = batch.colors = null;
      mesh.instanceMatrix.array.set(matrices.subarray(0, count * 16));
      mesh.instanceColor = new THREE.InstancedBufferAttribute(colors.slice(0, count * 3), 3);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.range = mat.userData.range ?? 520;
      if (mat.userData.treeDepth) mesh.customDepthMaterial = mat.userData.treeDepth;
      mesh.castShadow =
        !geo.userData.skyline && (Boolean(mat.userData.treeDepth) || (!mat.isMeshBasicMaterial && !mat.userData.understory));
      mesh.receiveShadow = !geo.userData.skyline && !mat.isMeshBasicMaterial;
      root.add(mesh);
    }
    batches.clear();
    const register = (node) => {
      if (!node.isMesh && !node.isLineSegments) return;
      const isHill = Boolean(node.userData.hill);
      const geom = node.geometry;
      if (!geom.boundingSphere) geom.computeBoundingSphere();
      const b = (node.boundingSphere ?? geom.boundingSphere).clone().applyMatrix4(node.matrixWorld);
      // Road, drives and shoulder triangles are already in world space.
      // Let the rasterizer interpolate the two precomputed lighting channels.
      if (node.material?.userData.roadReceiver) {
        const pos = geom.attributes.position;
        const sky = new Uint8Array(pos.count * 2);
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), z = pos.getZ(i);
          sky[i * 2] = Math.round(255 * ctx.skylight.sample(x, z));
          sky[i * 2 + 1] = caps.software ? Math.round(255 * ctx.skylight.sample(x, z, 1)) : 255;
        }
        geom.setAttribute('stageSky', new THREE.BufferAttribute(sky, 2, true));
      }
      const isTerrain = Boolean(node.userData.terrain || isHill);
      const isRoad = Boolean(node.userData.road);
      const range = isTerrain ? Infinity : (node.userData.range ?? 630);
      if (
        !isHill &&
        !node.isInstancedMesh &&
        node.isMesh &&
        !isTerrain &&
        !isRoad &&
        !node.userData.grass &&
        !node.material.isMeshBasicMaterial &&
        !node.material.transparent
      ) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
      // Near tree meshes fade to the matching crown. Large instance
      // bounds can overlap the camera even when every trunk has faded out.
      const branches = Boolean(node.material?.userData.branchMesh);
      const cell = {
        node,
        cx: b.center.x,
        cy: b.center.y,
        cz: b.center.z,
        r: b.radius,
        range,
        // A non-casting surface can be a driveway, leaf drift, lake or
        // glacier. Only the driving surface follows the road sight range.
        layer: node.userData.layer ?? node.material?.userData.layer,
        isUnderstory: Boolean(
          node.isInstancedMesh &&
          (range <= 130 || node.material.userData.layer === 'herbs') &&
          (node.material.isMeshBasicMaterial || node.material.userData.understory),
        ),
        isTerrain,
        isRoad,
        branches,
        colourVisible: false,
      };
      renderCells.push(cell);
      plants.register(cell);
      if (node.castShadow) casters.push(cell);
    };
    root.updateWorldMatrix(true, false);
    for (let i = 0; i < root.children.length; i++) {
      if (!(i % 96)) yield;
      const child = root.children[i];
      child.updateWorldMatrix(false, true);
      child.traverse(register);
    }
    // Moving scenery can leave the cell it started in. Let Three cull
    // these few objects at their current positions on each frame.
    root.add(crowd.group, cattle.group, ctx.moving, dome);
    manager.itemEnd(constructionItem);
  }
  let lastX = Infinity,
    lastZ = Infinity,
    lastFwdX = 0,
    lastFwdZ = -1,
    lastCone = 0,
    lastVisibility, lastSight = -1, lastBake = false,
    shadowing = false;
  function anyTreeNear(node, x, z, range) {
    const m = node.instanceMatrix.array;
    for (let i = 12; i < m.length; i += 16)
      if ((m[i] - x) ** 2 + (m[i + 2] - z) ** 2 < range * range) return true;
    return false;
  }
  const _camDir = new THREE.Vector3(),
    onRoad = {};
  const world = {
    cells: renderCells,
    // Baked table from visibility.js, set by the view once it has loaded.
    visibility: null,
    updateCarOcclusion: ctx.carOcclusion.update,
    lightAt: ctx.skylight.sample,
    updateKnocked: createKnocked(ctx),
    updateCarWake(state) {
      const s = Math.min(1, Math.hypot(state?.speed || 0, state?.sideSpeed || 0) / 38);
      ctx.carWake.value.set(state?.x || 0, state?.y ?? -1000, state?.z || 0, s);
      if (state) ctx.trample.update(state);
    },
    get crowdHeard() { return crowd.heard; },
    get roadsideReflections() { return ctx.roadsideReflections; },
    mirror: ctx.mirror,
    get sky() { return sky; },
    get textures() {
      return textures.values();
    },
    ready,
    sun,
    setCondition: applyCondition,
    // Visibility from the sun is independent of visibility from the road.
    // In particular a hidden tree on the other side of a bend can throw a
    // long shadow across the lane. Three clips this list to each light.
    shadowPass(vehicle, broad) {
      root.visible = !vehicle;
      if (vehicle) return;
      // Use the baked sun-facing crown silhouettes in the distant map.
      const branchRange = broad ? 0 : ctx.lastDetail === 2 ? 26 : 42;
      ctx.shadowEye.copy(ctx.eye).setW(branchRange);
      for (const cell of casters) {
        const { node, branches } = cell;
        if (!shadowing) cell.colourVisible = node.visible;
        if (branches) node.visible = !broad && anyTreeNear(node, ctx.eye.x, ctx.eye.z, branchRange);
        else if (cell.range <= 240) {
          const reach = cell.r + Math.min(cell.range, broad ? 100 : 65);
          node.visible = (cell.cx - ctx.eye.x) ** 2 + (cell.cz - ctx.eye.z) ** 2 < reach * reach;
        } else node.visible = true;
      }
      shadowing = true;
    },
    endShadows() {
      root.visible = true;
      if (!shadowing) return;
      for (const cell of casters) cell.node.visible = cell.colourVisible;
      shadowing = false;
    },
    update(camera, detail = 0, sight = 1, baking = false, time = performance.now() * .001) {
      const ranges = sightRanges(sight);
      ctx.eye.copy(camera.position).setW(ranges.branches);
      ctx.rowEye.copy(ctx.eye).setW(ranges.rowModels);
      ctx.plantRange.value.set(ranges.crowns, ranges.herbs, ranges.rows, ranges.blades);
      ctx.skylineRange.value.set(ranges.skyline, baking ? 0 : ranges.crowns);
      ctx.grassRange.value.set(ranges.tufts, ranges.grass);
      ctx.groundRange.value.fromArray(ranges.ground);
      if (ctx.surfaceReliefRange) ctx.surfaceReliefRange.value = ranges.relief;
      ctx.windTime.value = time;
      weather.clouds.value.y = time;
      for (const update of ctx.animations) update(time, camera, skyName);
      const x = camera.position.x,
        z = camera.position.z;
      crowd.update(camera, detail, ranges.people);
      cattle.update(camera, detail);
      camera.getWorldDirection(_camDir);
      const fwdLen = Math.hypot(_camDir.x, _camDir.z) || 1;
      const fwdX = _camDir.x / fwdLen,
        fwdZ = _camDir.z / fwdLen;
      const rightX = -fwdZ,
        rightZ = fwdX;
      const halfHorizFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov || 58) * 0.5) * (camera.aspect || 1.77)) + 0.24;
      const sinCone = Math.sin(halfHorizFov),
        cosCone = Math.cos(halfHorizFov);
      const travelled = (x - lastX) ** 2 + (z - lastZ) ** 2;
      const turned = Math.abs(fwdX - lastFwdX) + Math.abs(fwdZ - lastFwdZ);
      if (
        detail === ctx.lastDetail && Math.abs(lastSight - sight) < 0.04 &&
        Math.abs(halfHorizFov - lastCone) < 0.035 &&
        lastVisibility === world.visibility &&
        travelled < (detail ? 4 : 25) &&
        turned < 0.10 && lastBake === baking && !plants.moved()
      )
        return;
      ctx.lastDetail = detail;
      lastCone = halfHorizFov;
      lastVisibility = world.visibility;
      lastBake = baking;
      lastSight = sight;
      lastX = x;
      lastZ = z;
      lastFwdX = fwdX;
      lastFwdZ = fwdZ;
      for (const cell of renderCells) {
        const { node, cx, cz, r, range, isUnderstory, isTerrain, isRoad, branches } = cell;
        const dx = cx - x,
          dz = cz - z;
        const distSq = dx * dx + dz * dz;
        // Include motion (5 m) and the most a fade can advance between
        // culls. For small plants this also bounds the draw cost at low FPS.
        const visibleRange = cell.layer ? ranges[cell.layer] * 1.04 + 8
          : detail && isUnderstory ? range * (detail === 1 ? 0.79 : 0.6) : range;
        const rLimit = visibleRange + r;
        let vis = distSq < rLimit * rLimit;
        const fwd = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * rightX + dz * rightZ);
        const inCone = distSq < (r + 14) ** 2 || (fwd + r > 0 && side * cosCone - fwd * sinCone <= r);
        if (vis && !inCone && (isUnderstory || distSq > (isTerrain || isRoad ? 68 : 45) ** 2)) vis = false;
        if (vis && branches && !anyTreeNear(node, x, z, ctx.eye.w + 8)) vis = false;
        node.visible = vis;
        if (node.userData.levels) {
          const l0 = ranges.ground[0] + r + 10,
            l1 = ranges.ground[1] + r + 10;
          const lod = distSq < l0 * l0 ? 0 : distSq < l1 * l1 ? 1 : 2;
          const index = node.userData.levels[lod];
          if (node.geometry.index !== index) node.geometry.setIndex(index);
        }
      }
      for (const { tiles, coarse, b } of ctx.groundGroups) {
        const dx = b.center.x - x,
          dz = b.center.z - z;
        const dLimit = ranges.ground[2] + b.radius + 10;
        const fwd = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * rightX + dz * rightZ);
        const inCone = fwd + b.radius > -24 && side * cosCone - fwd * sinCone <= b.radius + 24;
        const distant = dx * dx + dz * dz > dLimit * dLimit;
        coarse.visible = distant && inCone;
        for (const tile of tiles) tile.visible = !distant;
      }
      updateGrass(camera);
      const seen = world.visibility;
      if (baking) return plants.clear();
      // The table holds only what the bake saw from the road and its verges.
      if (seen) route.projectInto(x, z, undefined, onRoad);
      if (seen && onRoad.offset <= seen.reach) {
        const row = Math.min(seen.rows - 1, Math.round(onRoad.distance / seen.step)) * seen.width;
        for (let i = 0; i < renderCells.length; i++) {
          const { node, cx, cz, r, isTerrain } = renderCells[i];
          // Keep close scenery where the chase camera can swing lower or
          // wider than the viewpoints used to bake the table.
          if (
            node.visible &&
            !isTerrain &&
            !(seen.bits[row + (i >> 3)] & (1 << (i & 7))) &&
            (cx - x) ** 2 + (cz - z) ** 2 > (r + 70) ** 2
          )
            node.visible = false;
        }
      }
      plants.draw(x, z, fwdX, fwdZ, sinCone, cosCone, ranges);
      updateGrass.batchVisible(camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ctx.trample.dispose();
      if (route.contactAt === ctx.drivingGround) delete route.contactAt;
      loader.abort();
      skyLoading.abort();
      for (const { geo, mat } of batches.values()) {
        resources.add(geo);
        resources.add(mat);
      }
      batches.clear();
      scene.remove(root);
      if (scene.background === fallback) scene.background = previous.background;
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

export function populateWorld(scene, stage, route, caps) {
  const task = worldTask(scene, stage, route, undefined, caps);
  try {
    finishSteps(task.steps);
    task.publish();
    return task.world;
  } catch (error) {
    task.world.dispose();
    throw error;
  }
}

export async function populateWorldAsync(scene, stage, route, { signal, onProgress, caps, condition } = {}) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  const task = worldTask(scene, stage, route, (error) => controller.abort(error), caps, condition);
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
