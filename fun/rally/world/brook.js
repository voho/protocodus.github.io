import * as THREE from 'three';
import { pavementOffset } from '../road-surface.js';
import { finishSteps } from './construction.js';

// Stations describe the stream in road coordinates (metres along the stage,
// offset to the right, surface level relative to the crossing, half-width).
// The upper reach follows the wooded verge, turns into a culvert below the road,
// then opens into a shallow pool on the downhill side.
const reach = [
  [-124, 23, 1.74, 0.42],
  [-106, 18, 1.46, 1.12],
  [-88, 12.8, 1.19, 1.35],
  [-74, 13.5, 0.92, 1.55],
  [-59, 10.2, 0.59, 1.32],
  [-45, 9.1, 0.26, 1.67],
  [-33, 11.3, -0.1, 1.78],
  [-20, 8.8, -0.48, 1.49],
  [-11, 7.2, -0.83, 1.12],
  [-3.6, 5.2, -1.14, 0.91],
  [-1.6, 3.1, -1.17, 0.9],
  [0, 0, -1.19, 0.88],
  [1.4, -3.4, -1.21, 0.94],
  [2.4, -5.8, -1.25, 1.08],
  [7, -10.1, -1.42, 1.43],
  [16, -13.2, -1.72, 2.2],
  [25, -17.7, -1.96, 2.85],
  [32, -23.8, -2.42, 2.18],
  [42, -27.5, -2.95, 1.66],
  [51, -38, -3.8, 1.4],
  [62, -48, -4.65, 0.8],
  [70, -58, -5.66, 0.39],
];

export function createBrookProfile(length, sample) {
  const distance = length * 0.678;
  const base = sample(distance);
  const curve = new THREE.CatmullRomCurve3(reach.map(([s, l, h]) => new THREE.Vector3(s, l, h)));
  const stations = [];
  let arc = 0;
  for (let i = 0; i <= 128; i++) {
    const t = i / 128,
      v = curve.getPoint(t);
    const i0 = Math.min(reach.length - 2, Math.floor(t * (reach.length - 1)));
    const width = THREE.MathUtils.lerp(reach[i0][3], reach[i0 + 1][3], t * (reach.length - 1) - i0);
    const road = sample(distance + v.x),
      x = road.x + Math.cos(road.heading) * v.y,
      z = road.z + Math.sin(road.heading) * v.y;
    if (i) arc += Math.hypot(x - stations[i - 1].x, z - stations[i - 1].z);
    // Hide the head and tail of the water below the surrounding land.
    const fade = THREE.MathUtils.smoothstep(t, 0, 0.04) * (1 - THREE.MathUtils.smoothstep(t, 0.95, 1));
    stations.push({ s: v.x, l: v.y, y: base.y + v.z, x, z, width, arc, fade });
  }
  function carve(p, ground) {
    const along = p.distance - distance;
    if (along < -133 || along > 80 || p.lateral < -66 || p.lateral > 30) return ground;
    const edge = Math.abs(p.lateral) - p.width / 2;
    if (edge <= 0) return ground;
    let best = Infinity,
      at = 0,
      blend = 0;
    for (let i = 1; i < stations.length; i++) {
      const a = stations[i - 1],
        b = stations[i];
      if (along < a.s - 8 || along > b.s + 8) continue;
      const dx = b.s - a.s,
        dz = b.l - a.l;
      const x = along - a.s,
        z = p.lateral - a.l;
      const t = THREE.MathUtils.clamp((dx * x + dz * z) / (dx * dx + dz * dz), 0, 1);
      const sq = (x - dx * t) ** 2 + (z - dz * t) ** 2;
      if (sq < best) {
        best = sq;
        at = i;
        blend = t;
      }
    }
    if (!at) return ground;
    const a = stations[at - 1],
      b = stations[at];
    const width = THREE.MathUtils.lerp(a.width, b.width, blend);
    const water = THREE.MathUtils.lerp(a.y, b.y, blend);
    const fade = THREE.MathUtils.lerp(a.fade, b.fade, blend);
    const gap = Math.sqrt(best) - width;
    if (gap > 3.25) return ground;
    // A bank must rise through the waterline even where the natural hillside
    // falls away. Bring both ends of this cross-section back to the surveyed slope.
    const bed = water + THREE.MathUtils.clamp(gap * 0.62, -0.55, 0.6);
    return THREE.MathUtils.lerp(
      ground,
      bed,
      (1 - THREE.MathUtils.smoothstep(gap, 0.66, 3.25)) * fade * THREE.MathUtils.smoothstep(edge, 0, 1.52),
    );
  }
  return { distance, stations, carve };
}

function rippleTexture() {
  const size = 128,
    data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const a = (x / size) * 2 * Math.PI,
        b = (y / size) * 2 * Math.PI;
      const dx = 0.19 * Math.sin(4 * a + 2 * b + 0.8 * Math.sin(3 * b)) + 0.1 * Math.cos(9 * a - 3 * b);
      const dy = 0.31 * Math.sin(11 * b + 2 * a + Math.cos(4 * a)) + 0.14 * Math.cos(5 * b - 2 * a);
      const n = 1 / Math.hypot(dx, dy, 1),
        i = (y * size + x) * 4;
      data[i] = (dx * n + 1) * 127.5;
      data[i + 1] = (dy * n + 1) * 127.5;
      data[i + 2] = (n + 1) * 127.5;
      data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function headwall(c, d, l, surface) {
  const p = c.at(d, l),
    road = c.route.sample(d),
    angle = road.heading;
  const f = new THREE.Vector3(Math.sin(angle), 0, -Math.cos(angle)),
    right = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
  const basis = new THREE.Matrix4()
    .makeBasis(f, new THREE.Vector3(0, 1, 0), right)
    .setPosition(p.x, surface, p.z);
  const height = road.y + 0.4 - surface,
    half = 2.35,
    radius = 0.87,
    spring = 0.17;
  const stoneNorm = c.caps?.advanced ? c.texture('geology/tower-normal') : null;
  if (stoneNorm) stoneNorm.colorSpace = THREE.NoColorSpace;
  const masonry = new THREE.MeshStandardMaterial({
    map: c.texture('old_stone_wall'),
    normalMap: stoneNorm,
    normalScale: stoneNorm ? new THREE.Vector2(0.62, 0.62) : undefined,
    color: 0xaaa99b,
    roughness: 0.92,
  });
  const shape = new THREE.Shape();
  shape.moveTo(-half, -0.75);
  shape.lineTo(-radius, -0.75);
  shape.lineTo(-radius, spring);
  shape.absarc(0, spring, radius, Math.PI, 0, true);
  shape.lineTo(radius, -0.75);
  shape.lineTo(half, -0.75);
  shape.lineTo(half, height);
  shape.lineTo(-half, height);
  shape.closePath();
  const wall = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth: 0.37, bevelEnabled: false, curveSegments: 16 }),
    masonry,
  );
  wall.applyMatrix4(basis);
  wall.receiveShadow = wall.castShadow = true;
  c.root.add(wall);
  const stones = [],
    stoneUVs = [];
  for (let i = 0; i < 11; i++) {
    const a = (i * Math.PI) / 11 + 0.012,
      b = ((i + 1) * Math.PI) / 11 - 0.012;
    const face = (r, t) => [Math.cos(t) * r, spring + Math.sin(t) * r];
    const block = new THREE.Shape();
    block.moveTo(...face(radius, a));
    block.lineTo(...face(radius + 0.22, a));
    block.lineTo(...face(radius + 0.22, b));
    block.lineTo(...face(radius, b));
    block.closePath();
    const g = new THREE.ExtrudeGeometry(block, { depth: 0.44, bevelEnabled: false });
    g.translate(0, 0, -0.035);
    const localAttr = g.getAttribute('position');
    for (let k = 0; k < localAttr.count; k++) {
      stoneUVs.push((localAttr.getX(k) + localAttr.getZ(k)) * 0.72, localAttr.getY(k) * 0.72);
    }
    g.applyMatrix4(basis);
    const attr = g.getAttribute('position');
    for (let k = 0; k < attr.count; k++) stones.push(attr.getX(k), attr.getY(k), attr.getZ(k));
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(stones, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(stoneUVs, 2));
  g.computeVertexNormals();
  const surround = new THREE.Mesh(
    g,
    c.caps?.advanced
      ? new THREE.MeshStandardMaterial({
          map: c.texture('architecture/sandstone-blocks'),
          normalMap: stoneNorm,
          normalScale: new THREE.Vector2(0.58, 0.58),
          color: 0xc2baa2,
          roughness: 0.90,
          metalness: 0.02,
        })
      : new THREE.MeshLambertMaterial({ color: 0x958f79 }),
  );
  surround.castShadow = surround.receiveShadow = true;
  c.root.add(surround);
  // The embankment carries the road up to the inside of the parapet. The
  // vaulted opening is exposed on the stream side, below the road deck.
  const deck = [],
    deckUV = [],
    deckIndex = [];
  const side = Math.sign(l);
  for (let j = 0; j <= 12; j++) {
    const offset = (j - 6) * 0.67,
      s = c.route.sample(d + offset),
      xdir = Math.cos(s.heading),
      zdir = Math.sin(s.heading);
    const inner = s.width * 0.5 - 0.03,
      inside = Math.abs(l) + (side < 0 ? -0.32 : 0.12);
    for (let k = 0; k < 3; k++) {
      const across = THREE.MathUtils.lerp(inner, inside, k / 2) * side,
        x = s.x + xdir * across,
        z = s.z + zdir * across;
      const contact = c.route.heightAt(x, z, s.distance) + 0.028;
      const top = s.y + pavementOffset(s, inner * side) + 0.043 - (0.045 * k) / 2;
      deck.push(
        x,
        THREE.MathUtils.lerp(top, contact, THREE.MathUtils.smoothstep(Math.abs(offset), 2.21, 4.02)),
        z,
      );
      deckUV.push(x * 0.82, z * 0.82);
      if (j && k) {
        const a = j * 3 + k;
        deckIndex.push(a - 4, a - 3, a - 1, a - 3, a, a - 1);
      }
    }
  }
  if (side < 0) deckIndex.reverse();
  const fill = new THREE.BufferGeometry();
  fill.setAttribute('position', new THREE.Float32BufferAttribute(deck, 3));
  fill.setAttribute('uv', new THREE.Float32BufferAttribute(deckUV, 2));
  fill.setIndex(deckIndex);
  fill.computeVertexNormals();
  const soilNorm = c.caps?.advanced ? c.texture('geology/soil-relief') : null;
  if (soilNorm) soilNorm.colorSpace = THREE.NoColorSpace;
  const shoulder = new THREE.Mesh(
    fill,
    c.caps?.advanced
      ? new THREE.MeshStandardMaterial({
          map: c.texture('gravel_road'),
          normalMap: soilNorm,
          normalScale: new THREE.Vector2(0.42, 0.42),
          color: 0xb3aca1,
          roughness: 0.93,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshLambertMaterial({ map: c.texture('gravel_road'), color: 0xb3aca1, side: THREE.DoubleSide }),
  );
  c.carOcclusion.apply(shoulder.material);
  shoulder.userData.contactRibbon = true;
  shoulder.userData.road = true;
  shoulder.receiveShadow = true;
  c.root.add(shoulder);
  for (let k = -3; k <= 3; k++) {
    const ds = k * 0.65,
      xx = p.x + f.x * ds + right.x * 0.18,
      zz = p.z + f.z * ds + right.z * 0.18;
    if (c.geos.copingStone) {
      c.instance(
        c.geos.copingStone,
        c.mats.stoneProp,
        xx,
        road.y + 0.46,
        zz,
        1,
        1,
        1,
        p.angle,
        k % 2 ? 0xf2eee3 : 0xdad5c7,
      );
    } else {
      c.instance(
        c.geos.box,
        c.mats.stoneProp,
        xx,
        road.y + 0.46,
        zz,
        0.49,
        0.15,
        0.635,
        p.angle,
        k % 2 ? 0xc4bfae : 0xa6a394,
      );
    }
    c.route.obstacles.push({ x: xx, z: zz, radius: 0.32 });
  }
}

export function placeBrook(c) {
  return finishSteps(placeBrookSteps(c));
}

export function* placeBrookSteps(c) {
  const { distance, stations } = c.route.brook;
  const pos = [],
    colors = [],
    uv = [],
    indices = [];
  const damp = new THREE.Color(0x4d5140),
    water = new THREE.Color(0x394f49);
  const bankPos = [],
    bankUV = [],
    bankColors = [],
    bankIndices = [];
  const rib = [-1.25, -0.96, -0.72, 0, 0.72, 0.96, 1.25];
  const sections = [-1.45, -1.16, -0.94, -0.66, -0.35, 0, 0.35, 0.66, 0.94, 1.16, 1.45];
  for (let i = 0; i < stations.length; i++) {
    if (!(i % 16)) yield;
    const q = stations[i],
      prev = stations[Math.max(0, i - 1)],
      next = stations[Math.min(stations.length - 1, i + 1)];
    const dx = next.x - prev.x,
      dz = next.z - prev.z,
      len = Math.hypot(dx, dz),
      nx = -dz / len,
      nz = dx / len;
    for (let j = 0; j < rib.length; j++) {
      const s = rib[j],
        x = q.x + s * q.width * nx,
        z = q.z + s * q.width * nz;
      pos.push(x, q.y, z);
      uv.push(s * q.width * 0.47, q.arc * 0.28);
      const color = water.clone().lerp(damp, Math.abs(s) ** 2);
      colors.push(
        color.r,
        color.g,
        color.b,
        (1 - THREE.MathUtils.smoothstep(Math.abs(s), 0.69, 1.25) * 0.92) * q.fade,
      );
      if (i && j) {
        const a = i * rib.length + j;
        indices.push(a - rib.length - 1, a - rib.length, a - 1, a - rib.length, a, a - 1);
      }
    }
    for (let j = 0; j < sections.length; j++) {
      const s = sections[j],
        x = q.x + s * q.width * nx,
        z = q.z + s * q.width * nz;
      const outer = THREE.MathUtils.smoothstep(Math.abs(s), 0.92, 1.45);
      const y = c.route.heightAt(x, z, distance + q.s);
      // Fine silt and gravel resolve a bank narrower than the main terrain grid,
      // tapering smoothly below the adjacent meadow soil so no hard seam appears.
      const bias = THREE.MathUtils.lerp(0.03, -0.34, outer);
      bankPos.push(x, y + bias, z);
      bankUV.push(x * 0.63, z * 0.63);
      const light = 0.82 + 0.28 * outer + 0.06 * Math.sin(q.arc * 0.32 + s);
      bankColors.push(light * 0.96, light * 0.96, light * 0.86);
      if (i && j && Math.abs(q.l) > 4.8) {
        const k = i * sections.length + j,
          n = sections.length;
        bankIndices.push(k - n - 1, k - n, k - 1, k - n, k, k - 1);
      }
    }
    if (i % 2 === 0) {
      c.reservations.push({ x: q.x, z: q.z, sx: q.width + 0.2, sz: q.width + 0.2 });
      c.shade(q.x, q.z, q.width + 2.3, 0.34);
    }
    // Small cobbles interrupt the shallows. Keep the drivable surface above the culvert clear.
    if (Math.abs(q.l) > 5.5 && i % 3 === 0) {
      const size = 0.12 + (1 + Math.sin(i * 14.13)) * 0.16;
      const s = (0.6 + 0.23 * Math.sin(i * 0.4)) * (i % 2 ? 1 : -1);
      c.instance(
        i % 2 ? c.geos.boulder : (c.geos.sculptedBoulderB ?? c.geos.boulder),
        c.mats.stone,
        q.x + nx * q.width * s,
        q.y - size * 0.24,
        q.z + nz * q.width * s,
        size * 1.8,
        size * 0.78,
        size,
        i * 0.37,
        0xd2d1c4,
      );
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  yield;
  const normal = c.ownTexture(rippleTexture());
  const material = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.54, 0.54),
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.45,
    clearcoatRoughness: 0.16,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = c.windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWaterAlpha;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvWaterAlpha = color.a;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWaterTime;\nvarying float vWaterAlpha;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float _depth = smoothstep(0.18, 0.95, vWaterAlpha);
        float _bankFoam = smoothstep(0.60, 0.14, vWaterAlpha) * smoothstep(0.02, 0.14, vWaterAlpha);
        float _rippleBand = 0.5 + 0.5 * sin(vNormalMapUv.y * 26.0 + vNormalMapUv.x * 9.0 - uWaterTime * 3.2);
        float _caustic = 0.5 + 0.5 * sin(vNormalMapUv.x * 19.0 + uWaterTime * 2.1) * cos(vNormalMapUv.y * 23.0 - uWaterTime * 2.7);
        vec3 _shallowCol = vec3(0.42, 0.47, 0.38) + vec3(0.10, 0.12, 0.08) * _caustic * _caustic;
        vec3 _deepCol = vec3(0.16, 0.27, 0.26);
        diffuseColor.rgb = mix(_shallowCol, _deepCol, _depth);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.64), _bankFoam * (0.28 + 0.26 * _rippleBand));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 _wUv1 = vNormalMapUv + vec2(0.0, uWaterTime * 0.032);
        vec2 _wUv2 = vNormalMapUv * vec2(1.35, 1.15) + vec2(uWaterTime * 0.011, uWaterTime * 0.046);
        vec3 _m1 = texture2D(normalMap, _wUv1).xyz * 2.0 - 1.0;
        vec3 _m2 = texture2D(normalMap, _wUv2).xyz * 2.0 - 1.0;
        vec3 _mN = normalize(vec3((_m1.xy + _m2.xy * 0.85) * normalScale, _m1.z + _m2.z));
        normal = normalize(tbn * _mN);`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        float _wGrazing = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
        material.clearcoat = mix(0.28, 0.96, _wGrazing);
        material.roughness = mix(0.14, 0.34, _bankFoam);`,
      );
  };
  material.customProgramCacheKey = () => 'bohemian-brook-water-v1';
  const stream = new THREE.Mesh(geometry, material);
  stream.receiveShadow = true;
  stream.renderOrder = 1.5;
  c.root.add(stream);
  const bed = new THREE.BufferGeometry();
  bed.setAttribute('position', new THREE.Float32BufferAttribute(bankPos, 3));
  bed.setAttribute('uv', new THREE.Float32BufferAttribute(bankUV, 2));
  bed.setAttribute('color', new THREE.Float32BufferAttribute(bankColors, 3));
  bed.setIndex(bankIndices);
  bed.computeVertexNormals();
  const bankSoilNorm = c.caps?.advanced ? c.texture('geology/soil-relief') : null;
  if (bankSoilNorm) bankSoilNorm.colorSpace = THREE.NoColorSpace;
  const bank = new THREE.Mesh(
    bed,
    c.caps?.advanced
      ? new THREE.MeshStandardMaterial({
          map: c.texture('geology/sand-grit'),
          normalMap: bankSoilNorm,
          normalScale: new THREE.Vector2(0.42, 0.42),
          roughness: 0.94,
          vertexColors: true,
        })
      : new THREE.MeshLambertMaterial({ map: c.texture('geology/sand-grit'), vertexColors: true }),
  );
  bank.receiveShadow = true;
  bank.userData.road = true;
  c.root.add(bank);
  const road = c.route.sample(distance);
  headwall(c, distance - 3.0, road.width / 2 + 1.0, road.y - 1.15);
  headwall(c, distance + 1.85, -road.width / 2 - 1.27, road.y - 1.23);
}
