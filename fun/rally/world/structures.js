import * as THREE from 'three';
import { finishSteps } from './construction.js';
import { sandstone } from './sandstone.js';
import { architecture } from './architecture/masonry.js';
import { chateauSteps, church } from './architecture/buildings.js';
import { propertySteps, roadName } from './architecture/properties.js';
import { farmDrive } from './architecture/driveways.js';
import { makePaceNotes } from '../run.js';
import { runoutLength } from '../road-surface.js';
import { noise } from './geology/surface.js';

function railTimber(c) {
  const map = c.texture('weathered_brown_planks');
  let wood;
  if (c.caps?.advanced) {
    const normalMap = c.texture('flora/bark-normal');
    normalMap.colorSpace = THREE.NoColorSpace;
    wood = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.52, 0.52),
      roughness: 0.88,
      metalness: 0.02,
    });
  } else {
    wood = new THREE.MeshLambertMaterial({ map });
  }
  wood.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float woodStrip; varying float endFace;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 origin = position;
        #ifdef USE_INSTANCING
          origin = instanceMatrix[3].xyz;
        #endif
        woodStrip = fract(origin.x * .051 + origin.z * .117) * .69;
        endFace = abs(objectNormal.y);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float woodStrip; varying float endFace;')
      .replace(
        '#include <map_fragment>',
        `
        vec2 woodUV = vec2(vMapUv.y * 1.45 + woodStrip, woodStrip + .041 * vMapUv.x);
        vec3 grain = texture2D(map, woodUV).rgb;
        float light = dot(grain, vec3(.3, .58, .12));
        vec3 oak = mix(vec3(.24, .16, .10), vec3(.43, .32, .21), woodStrip);
        float rings = cos(length(vMapUv - .5) * 83. + light * 3.8);
        diffuseColor.rgb *= oak * clamp(.44 + 6.1 * light, .50, 1.55) * mix(1., 1.25 + .16 * rings, endFace);`,
      );
  };
  wood.customProgramCacheKey = () => 'bohemian-rail-timber-pbr-v1';
  return wood;
}

function wall(c, start, end, side, offset, timber) {
  const ds = timber ? 3.8 : 3.3,
    count = Math.ceil((end - start) / ds);
  for (let i = 0; i < count; i++) {
    const d0 = start + ((end - start) * i) / count,
      d1 = start + ((end - start) * (i + 1)) / count;
    const f = (d) => c.at(d, side * (c.route.sample(d).width / 2 + offset));
    const a = f(d0),
      b = f(d1),
      dx = b.x - a.x,
      dz = b.z - a.z;
    const angle = Math.atan2(dx, dz),
      len = Math.hypot(dx, dz) + 0.05;
    if (timber) {
      c.fences.push({ a, b });
      const h = 0.78 + 0.035 * Math.sin(d0 * 1.28),
        endH = 0.78 + 0.035 * Math.sin(d1 * 1.28);
      if (c.geos.guardrailPost) {
        c.instance(c.geos.guardrailPost, c.mats.woodProp, a.x, a.y, a.z, 1, h / 0.78, 1, angle, 0xffffff);
        if (i === count - 1)
          c.instance(c.geos.guardrailPost, c.mats.woodProp, b.x, b.y, b.z, 1, endH / 0.78, 1, angle, 0xffffff);
      } else {
        c.instance(c.geos.pole, timber, a.x, a.y + 0.39, a.z, 0.17, h + 0.16, 0.17, angle, 0xcab79d);
        if (i === count - 1)
          c.instance(c.geos.pole, timber, b.x, b.y + 0.39, b.z, 0.17, endH + 0.16, 0.17, angle, 0xc9b79f);
      }
      c.beam(a.x, a.y + h, a.z, b.x, b.y + endH, b.z, 0.155, timber, i % 4 === 1 ? 0xd9c5a9 : 0xd2baa1);
    } else if (c.geos.stoneWallSeg) {
      c.instance(
        c.geos.stoneWallSeg,
        c.mats.stoneProp,
        (a.x + b.x) / 2,
        (a.y + b.y) / 2,
        (a.z + b.z) / 2,
        1,
        1,
        len,
        angle,
        0xffffff,
      );
    } else {
      c.instance(
        c.geos.box,
        c.mats.masonry,
        (a.x + b.x) / 2,
        (a.y + b.y) / 2 + 0.22,
        (a.z + b.z) / 2,
        0.76,
        1.32,
        len,
        angle,
        0xe2d5b0,
      );
      c.instance(
        c.geos.box,
        c.mats.plain,
        (a.x + b.x) / 2,
        (a.y + b.y) / 2 + 0.91,
        (a.z + b.z) / 2,
        0.86,
        0.14,
        len,
        angle,
        0xb4ab92,
      );
    }
    c.route.obstacles.push(
      { x: a.x, z: a.z, radius: timber ? 0.3 : 0.63 },
      { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, radius: timber ? 0.3 : 0.63 },
    );
  }
}

function gates(c) {
  for (const d of [0, c.route.length]) {
    const p = c.route.sample(d);
    const span = p.width + 2.9;
    // A staggered marshal lane gives the paved run-out a visible destination
    // when approaching either clock. Keep the centre open behind the line.
    if (c.geos.rallyTape) {
      const out = d === 0 ? -1 : 1;
      for (const side of [-1, 1]) {
        const lateral = side * (p.width / 2 - 0.45);
        const along = out * (runoutLength - (side === out ? 12 : 8));
        const x = p.x + Math.sin(p.heading) * along + Math.cos(p.heading) * lateral;
        const z = p.z - Math.cos(p.heading) * along + Math.sin(p.heading) * lateral;
        c.instance(c.geos.rallyTape, c.mats.fabricProp, x, c.route.heightAt(x, z, d) + 0.05, z,
          1, 1, 1, -p.heading + side * 0.16);
      }
    }
    if (c.geos.gantryTower && c.geos.gantryBeam) {
      c.instance(c.geos.gantryBeam, c.mats.metalProp, p.x, p.y + 4.55, p.z, span, 1, 1, -p.heading, 0xffffff);
    }
    for (const side of [-1, 1]) {
      const spot = c.at(d, side * (p.width / 2 + 1.45)),
        a = spot.angle;
      if (c.geos.gantryTower) {
        c.instance(c.geos.gantryTower, c.mats.metalProp, spot.x, spot.y, spot.z, 1, 1, 1, a, 0xffffff);
        c.route.obstacles.push({ x: spot.x, z: spot.z, radius: 0.34 });
      } else {
        c.instance(c.geos.pole, c.mats.plain, spot.x, spot.y + 1.6, spot.z, 0.085, 3.2, 0.085, a, 0x706956);
      }
      if (c.geos.gantryFlag) {
        c.instance(
          c.geos.gantryFlag,
          c.mats.fabricProp,
          spot.x,
          spot.y,
          spot.z,
          1,
          1,
          1,
          side > 0 ? a : a + Math.PI,
          0xffffff,
        );
      } else {
        const nx = Math.cos(p.heading) * side,
          nz = Math.sin(p.heading) * side;
        for (let i = 0; i < 5; i++)
          for (let j = 0; j < 3; j++) {
            c.instance(
              c.geos.box,
              c.mats.plain,
              spot.x + nx * (0.1 + i * 0.17),
              spot.y + 3.04 - j * 0.18,
              spot.z + nz * (0.1 + i * 0.17),
              0.177,
              0.184,
              0.038,
              a,
              (i + j) % 2 ? 0x292d2e : 0xefead9,
            );
          }
      }
    }
  }
}

function trailMarker(c, d, offset) {
  const p = c.at(d, offset),
    a = p.angle - 0.11;
  if (c.geos.trailPostRoof) {
    c.instance(c.geos.trailPostRoof, c.mats.woodProp, p.x, p.y, p.z, 1, 1, 1, a, 0xffffff);
  } else {
    c.instance(c.geos.box, c.mats.plain, p.x, p.y + 1.84, p.z, 0.16, 3.68, 0.16, a, 0x77543b);
    for (const side of [-1, 1])
      c.instance(
        c.geos.box,
        c.mats.tile,
        p.x,
        p.y + 3.55,
        p.z + side * 0.21,
        0.99,
        0.12,
        0.55,
        a,
        0x9f755e,
        side * 0.57,
      );
  }
  const labels = [
    ['JANOVA VYHLÍDKA', '#af3833'],
    ['HRUBÁ SKÁLA', '#338449'],
    ['BUKOVINA', '#3679a2'],
  ];
  for (let i = 0; i < labels.length; i++) {
    const [name, tint] = labels[i],
      dir = i === 1 ? -1 : 1,
      cn = document.createElement('canvas');
    cn.width = 340;
    cn.height = 64;
    const g = cn.getContext('2d');
    g.fillStyle = '#ebe8d3';
    g.fillRect(0, 0, 340, 64);
    g.strokeStyle = '#363b36';
    g.lineWidth = 3;
    g.strokeRect(2, 2, 336, 60);
    g.fillStyle = tint;
    g.fillRect(dir < 0 ? 319 : 7, 9, 14, 46);
    g.font = 'bold 24px sans-serif';
    g.fillStyle = '#303630';
    g.fillText(name, dir < 0 ? 48 : 34, 41);
    const t = c.ownTexture(new THREE.CanvasTexture(cn));
    t.colorSpace = THREE.SRGBColorSpace;
    const m = c.caps?.advanced
      ? new THREE.MeshStandardMaterial({ map: t, roughness: 0.32, metalness: 0.14 })
      : new THREE.MeshLambertMaterial({ map: t });
    const shape = new THREE.Shape();
    if (dir < 0) {
      shape.moveTo(0.57, -0.115);
      shape.lineTo(-0.435, -0.115);
      shape.lineTo(-0.57, 0);
      shape.lineTo(-0.435, 0.115);
      shape.lineTo(0.57, 0.115);
    } else {
      shape.moveTo(-0.57, -0.115);
      shape.lineTo(0.435, -0.115);
      shape.lineTo(0.57, 0);
      shape.lineTo(0.435, 0.115);
      shape.lineTo(-0.57, 0.115);
    }
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.018,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 1,
    });
    geom.translate(0, 0, -0.009);
    const posAttr = geom.getAttribute('position');
    const uvAttr = geom.getAttribute('uv');
    for (let k = 0; k < posAttr.count; k++) {
      uvAttr.setXY(
        k,
        THREE.MathUtils.clamp((posAttr.getX(k) + 0.57) / 1.14, 0.002, 0.998),
        THREE.MathUtils.clamp((posAttr.getY(k) + 0.115) / 0.23, 0.002, 0.998),
      );
    }
    uvAttr.needsUpdate = true;
    const board = new THREE.Mesh(geom, m);
    board.rotation.y = a;
    board.position.set(
      p.x + dir * 0.44 * Math.cos(a),
      p.y + (c.geos.trailPostRoof ? 2.74 - i * 0.34 : 3.05 - i * 0.38),
      p.z - dir * 0.44 * Math.sin(a) + 0.1,
    );
    c.root.add(board);
  }
  if (c.geos.trailBench) {
    const bench = c.at(d - 2.2, offset + Math.sign(offset) * 0.8);
    if (c.free(bench.x, bench.z, 1.2)) {
      c.reservations.push({ x: bench.x, z: bench.z, sx: 1.4, sz: 1.4 });
      c.instance(
        c.geos.trailBench,
        c.mats.woodProp,
        bench.x,
        bench.y,
        bench.z,
        1,
        1,
        1,
        bench.angle + (offset > 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
        0xffffff,
      );
    }
  }
}

function villageFence(c, start, end, offset) {
  let prev = null;
  for (let d = start; d <= end; d += 2.8) {
    const p = c.at(d, offset);
    if (c.geos.fencePost) {
      c.instance(c.geos.fencePost, c.mats.woodProp, p.x, p.y, p.z, 1, 1, 1, p.angle, 0xffffff);
    } else {
      c.instance(c.geos.box, c.mats.wood, p.x, p.y + 0.55, p.z, 0.14, 1.18, 0.14, p.angle, 0xd7b38b);
    }
    if (prev) {
      c.fences.push({ a: prev, b: p });
      for (const h of [0.43, 0.9])
        c.beam(prev.x, prev.y + h, prev.z, p.x, p.y + h, p.z, 0.112, c.mats.wood, 0xc6a37d);
    }
    prev = p;
  }
}

function overheadLines(c, stations, side) {
  let prev = null;
  for (const d of stations) {
    const a = c.at(d, side * (c.route.sample(d).width / 2 + 4.7)),
      h = 7.7;
    if (c.geos.utilityPole) {
      c.instance(c.geos.utilityPole, c.mats.woodProp, a.x, a.y, a.z, 1, 1, 1, a.angle, 0xffffff);
    } else {
      c.instance(c.geos.pole, c.mats.wood, a.x, a.y + h / 2, a.z, 0.26, h, 0.26, a.angle, 0xa18f79);
      c.instance(c.geos.box, c.mats.wood, a.x, a.y + h - 0.38, a.z, 1.85, 0.14, 0.16, a.angle, 0xaf9a80);
    }
    const endpoints = [];
    for (const sSide of [-1, 1]) {
      const x = a.x + sSide * 0.7 * Math.cos(a.angle),
        z = a.z - sSide * 0.7 * Math.sin(a.angle),
        y = a.y + h - 0.12;
      if (!c.geos.utilityPole) c.instance(c.geos.pole, c.mats.plain, x, y, z, 0.11, 0.28, 0.11, a.angle, 0x57655c);
      endpoints.push([x, y + 0.13, z]);
    }
    if (prev) {
      const pos = [];
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 6; k++)
          for (let n = 0; n < 2; n++) {
            const t = (k + n) / 6,
              start = prev[j],
              end = endpoints[j];
            pos.push(
              THREE.MathUtils.lerp(start[0], end[0], t),
              THREE.MathUtils.lerp(start[1], end[1], t) - 2.0 * t * (1 - t),
              THREE.MathUtils.lerp(start[2], end[2], t),
            );
          }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      c.root.add(
        new THREE.LineSegments(
          g,
          new THREE.LineBasicMaterial({ color: 0x444a46, transparent: true, opacity: 0.61 }),
        ),
      );
    }
    prev = endpoints;
  }
}

function* crags(c) {
  const R = c.route,
    L = R.length,
    rock = sandstone(c);
  const formations = [
    [0.055, 1, 73, 16, 10],
    [0.11, 1, 48, 17, 12],
    [0.19, -1, 31, 19, 13],
    [0.225, 1, 21, 23, 9],
    [0.246, -1, 23, 26, 9],
    [0.271, 1, 19, 31, 12],
    [0.29, -1, 22, 26, 12],
    [0.308, 1, 30, 21, 13],
    [0.338, -1, 20, 25, 10],
    [0.355, 1, 24, 20, 9],
    [0.392, 1, 26, 24, 12],
    [0.428, -1, 34, 21, 14],
    [0.475, 1, 55, 27, 13],
    [0.538, 1, 40, 23, 16],
    [0.597, -1, 69, 24, 18],
    [0.616, 1, 46, 15, 12],
    [0.685, -1, 43, 17, 10],
    [0.788, 1, 54, 21, 12],
    [0.813, -1, 51, 25, 10],
    [0.849, -1, 44, 12, 11],
    [0.887, 1, 45, 18, 10],
    [0.958, -1, 61, 21, 12],
  ];
  for (const [t, side, offset, h, w] of formations) {
    const p = c.at(L * t, side * offset),
      count = 3 + Math.floor(c.random() * 3);
    for (let k = 0; k < count; k++) {
      yield 0.63 * t;
      const dx = (k - (count - 1) / 2) * w * 0.93,
        dz = (c.random() - 0.5) * w * 0.72;
      const angle = R.sample(t * L).heading;
      const x = p.x + dx * Math.sin(angle) + dz * Math.cos(angle),
        z = p.z - dx * Math.cos(angle) + dz * Math.sin(angle);
      const near = R.project(x, z),
        rx = w * (0.29 + c.random() * 0.38),
        rz = w * (0.38 + c.random() * 0.39);
      if (near.offset < near.width / 2 + Math.max(rx, rz) * 1.4 + 0.9) continue;
      const base = R.heightAt(x, z) - 2;
      rock(x, z, base, rx, rz, h * (0.65 + c.random() * 0.48), {
        pines: c.random() > 0.29,
        obstacle: near.offset < 22,
      });
    }
  }
  // The shoulder tightens into two jointed rock faces. Interrupt one side
  // of the cleft to frame the view out over the wooded valley.
  for (const side of [-1, 1])
    for (let d = L * 0.269; d < L * 0.326; d += 9 + c.random() * 8) {
      yield;
      const t = d / L;
      if (side === -1 && t > 0.291 && t < 0.307) continue;
      const width = 3.3 + c.random() * 2.7,
        depth = 3.2 + c.random() * 2.8;
      const at = c.at(
        d,
        side * (R.sample(d).width / 2 + Math.max(width, depth) * 1.46 + 2.7 + c.random() * 2),
      );
      const y = R.heightAt(at.x, at.z) - 1.9;
      // A jointed bed disappears below the trees between its standing piers.
      // Vary the exposed height along each side of the cutting independently.
      const exposure = noise(d / 42, side * 11, 305);
      const height = (13 + c.random() * 12) * (0.27 + 0.98 * exposure);
      rock(at.x, at.z, y, width, depth, height, { pines: c.random() > 0.38, obstacle: true });
    }
  const approach = R.project(186, -2691);
  const distance = approach.distance,
    offset = approach.lateral,
    p = c.at(distance, offset),
    platform = Math.max(p.y + 18, approach.y + 17);
  c.chateau = { x: p.x, z: p.z };
  c.cragThicket = [];
  for (let i = 0; i < 63; i++) {
    const angle = (i / 63) * Math.PI * 2,
      rad = 23 + c.random() * 12;
    const x = p.x + Math.cos(angle) * rad,
      z = p.z + Math.sin(angle) * rad;
    const pr = R.project(x, z);
    if (pr.offset < pr.width / 2 + 3.7) continue;
    c.cragThicket.push({ x, z, y: R.heightAt(x, z), h: 1.1 + c.random() * 3.7 });
  }
  const forward = R.sample(distance).heading;
  // The château projects forward over a continuous rock bench. Light walls,
  // warm roofs and one dark pointed turret read clearly through the trees.
  for (let i = -3; i <= 3; i++)
    for (let j = -2; j <= 2; j++) {
      yield;
      // Keep a continuous seat beneath the masonry. Exposed outer beds
      // step down at different distances from it and split along the joints.
      const flank = Math.abs(j) === 2, end = Math.abs(i) === 3;
      const weathering = noise(i * 1.13, j * 1.31, 407);
      const across = j * 6 + (flank ? Math.sign(j) * (1.8 + 5.2 * weathering) : 0);
      const along = i * 7 + (end ? Math.sign(i) * weathering * 3.8 : 0);
      const x = p.x + Math.sin(forward) * along + Math.cos(forward) * across;
      const z = p.z - Math.cos(forward) * along + Math.sin(forward) * across;
      const bottom = R.heightAt(x, z) - 4;
      const lip = flank || end ? 3.6 + weathering * 6.3 : 0;
      rock(
        x,
        z,
        bottom,
        7.4 + c.random() * 2,
        7 + c.random() * 2,
        platform - bottom - lip + (c.random() - 0.5) * 1.1,
        { pines: flank && weathering > 0.49, pineHeight: 3.5 + weathering * 2, obstacle: false, bench: !flank && !end },
      );
    }
  yield;
  yield* chateauSteps(c, p, forward, platform);
  const far = c.at(L * 0.495, -170);
  for (const [o, h] of [
    [-11, 14],
    [11, 22],
  ]) {
    yield;
    const x = far.x + o,
      z = far.z,
      base = R.heightAt(x, z) - 3;
    rock(x, z, base, 12, 15, h, { pines: false, obstacle: false, bench: true });
    if (c.geos.ruinTower) {
      c.instance(c.geos.ruinTower, c.mats.stoneProp, x, base + h, z, 1, 1, 1, o < 0 ? 0.18 : -1.15, 0xffffff);
    } else {
      c.instance(c.geos.box, c.mats.masonry, x, base + h + 3.5, z, 7.6, 8.3, 7.6, 0, 0xb9b3a1);
      for (const corner of [-1, 1])
        c.instance(
          c.geos.box,
          c.mats.masonry,
          x + corner * 2.65,
          base + h + 7.5,
          z + 1,
          1.4,
          2.4,
          2.1,
          0.08,
          0xb7ac97,
        );
    }
  }
  yield;
  yield* rock.finishSteps();
}

export function placeLandmarks(c) {
  return finishSteps(placeLandmarksSteps(c));
}

export function* placeLandmarksSteps(c) {
  const { route } = c,
    L = route.length,
    d = (t) => L * t;
  gates(c);
  yield;
  yield* crags(c);
  yield;
  church(c, d(0.942), -27.8);
  // Measured in metres from the timing lines. The first and last villages
  // are made of irregular lots and farm yards on both sides of the lane.
  const farms = [
    [26, 13.8, 9.4, 6.7, 3.38, 1, -0.21],
    [51, -14.3, 13, 7.4, 3.54, 3, 0.38],
    [77, 18.7, 11, 7.8, 5.63, 4, 0.34],
    [99, -21, 8.7, 6.65, 3.23, 2, -0.51],
    [117, 13.7, 10.2, 6.9, 3.68, 5, 0.16],
    [149, -19, 14, 7.8, 5.45, 6, -0.3],
    [174, 24, 11.4, 7.4, 3.52, 7, 0.57],
    [196, -15.6, 10.3, 7, 3.61, 8, 0.3],
    [234, 20, 12.8, 8.5, 5.64, 10, -0.34],
    [298, -24, 9.7, 7.5, 3.18, 9, 0.4],
    [365, 29, 12.6, 7.6, 3.42, 12, -0.52],
    [d(0.132), 28, 12.5, 8.5, 4.05, 4, 0.15],
    [d(0.607), -27, 11, 7, 3.4, 5, -0.36],
    [d(0.739), 37, 9.8, 6.6, 3.66, 8, 0.15],
    [d(0.803), -27, 10.2, 7.3, 3.38, 10, -0.25],
    [d(0.842), 22, 11.7, 7.2, 3.48, 5, 0.23],
    [d(0.866), 18, 12.4, 7.4, 5.7, 7, -0.26],
    [d(0.881), -19.2, 10.3, 7.7, 3.57, 9, 0.31],
    [d(0.899), 16.7, 11.3, 7.4, 3.65, 11, -0.12],
    [d(0.91), -17.7, 10, 6.4, 3.64, 4, 0.21],
    [d(0.921), 18.4, 11.3, 7.25, 3.42, 2, 0.26],
    [d(0.929), -17.7, 9.3, 6.3, 3.51, 13, -0.39],
    [d(0.943), 18.2, 13.3, 7.7, 5.6, 12, 0.23],
    [d(0.957), 25, 9.8, 7.2, 3.61, 10, -0.41],
    [d(0.969), 15, 12.6, 7.7, 3.58, 9, 0.16],
    [d(0.978), -16.7, 10.4, 6.4, 3.39, 5, 0.22],
    [d(0.99), 17.3, 13.1, 8.1, 5.91, 7, -0.31],
    [d(0.998), -18, 10.4, 7, 3.37, 8, 0.28],
  ];
  for (const [index, lot] of farms.entries()) {
    yield 0.69 + (0.24 * index) / farms.length;
    yield* propertySteps(c, ...lot, farmDrive);
  }
  const timber = railTimber(c);
  for (const [s, e, side] of [
    [0.095, 0.122, 1],
    [0.239, 0.264, -1],
    [0.31, 0.345, -1],
    [0.441, 0.458, -1],
    [0.555, 0.584, 1],
    [0.735, 0.751, 1],
  ]) {
    yield;
    wall(c, d(s), d(e), side, 1.65, timber);
  }
  wall(c, d(0.877), d(0.893), -1, 2.6);
  villageFence(c, 12, 25, -8.6);
  villageFence(c, 66, 80, -9.0);
  villageFence(c, d(0.932), d(0.936), 9.3);
  yield;
  overheadLines(c, [31, 76, 117, 164], -1);
  yield;
  overheadLines(c, [d(0.918), d(0.931), d(0.944), d(0.956)], 1);
  yield;
  trailMarker(c, 18, 6.15);
  yield;
  trailMarker(c, d(0.439), -6.8);
  yield;
  trailMarker(c, d(0.956), -7.2);
  yield;
  roadName(c, d(0.874), 6.65, 0);
  yield;
  roadName(c, d(0.598), -7.1, 2);
  yield;
  yield* architecture(c).finishSteps();
  if (c.geos.waysideShrine) {
    for (const [t, side, off] of [
      [0.068, 1, 4.4],
      [0.445, -1, 5.2],
      [0.855, 1, 4.6],
    ]) {
      const p = route.sample(d(t));
      const a = c.at(d(t), side * (p.width / 2 + off));
      if (!c.free(a.x, a.z, 1.2)) continue;
      c.reservations.push({ x: a.x, z: a.z, sx: 1.4, sz: 1.4 });
      c.instance(
        c.geos.waysideShrine,
        c.mats.stoneProp,
        a.x,
        a.y,
        a.z,
        1,
        1,
        1,
        a.angle + (side > 0 ? -0.4 : 0.4),
        0xffffff,
      );
      c.route.obstacles.push({ x: a.x, z: a.z, radius: 0.48 });
    }
  }
  if (c.geos.woodStack) {
    for (const [t, side, extra] of [
      [0.19, 1, 4.2],
      [0.48, -1, 5.2],
      [0.53, 1, 4.8],
      [0.61, 1, 4.3],
      [0.66, -1, 5.4],
      [0.72, 1, 4.5],
      [0.76, -1, 4.7],
    ]) {
      const p = route.sample(d(t));
      const a = c.at(d(t), side * (p.width / 2 + extra));
      if (!c.free(a.x, a.z, 1.8)) continue;
      c.reservations.push({ x: a.x, z: a.z, sx: 2.0, sz: 2.0 });
      const yaw = a.angle + (c.random() - 0.5) * 0.56;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const bed = (x, z) => route.heightAt(a.x + x * cs + z * sn, a.z - x * sn + z * cs, p.distance);
      const pitch = -Math.atan((bed(0, 1) - bed(0, -1)) / 2);
      const roll = Math.atan((bed(1, 0) - bed(-1, 0)) / 2);
      c.instance(
        c.geos.woodStack,
        c.mats.woodProp ?? c.mats.prop,
        a.x,
        a.y - 0.055,
        a.z,
        0.87 + c.random() * 0.30,
        0.88 + c.random() * 0.21,
        0.98 + c.random() * 0.32,
        yaw,
        0xffffff,
        pitch,
        roll,
      );
      if (extra < 6.0) c.route.obstacles.push({ x: a.x, z: a.z, radius: 1.15 });
    }
  }
  if (c.geos.rallyTent) {
    for (const [dGate, side] of [[-4, -1], [L + 4, 1]]) {
      const road = route.sample(THREE.MathUtils.clamp(dGate, 0, L));
      const a = c.at(THREE.MathUtils.clamp(dGate, 0, L), side * (road.width * 0.5 + 4.4));
      if (!c.free(a.x, a.z, 2.2)) continue;
      c.reservations.push({ x: a.x, z: a.z, sx: 2.3, sz: 2.3 });
      c.instance(
        c.geos.rallyTent,
        c.mats.fabricProp,
        a.x,
        a.y,
        a.z,
        1,
        1,
        1,
        a.angle + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5),
        0xffffff,
      );
      c.route.obstacles.push({ x: a.x, z: a.z, radius: 1.55 });
    }
  }
  if (c.geos.chevronRight && c.geos.chevronLeft) {
    const notes = makePaceNotes(route);
    for (const note of notes) {
      if (note.label !== 'Tight' && note.label !== 'Hairpin') continue;
      const side = note.right ? -1 : 1;
      const count = note.label === 'Hairpin' ? 3 : 2;
      for (const reverse of [false, true]) {
        const geo = note.right !== reverse ? c.geos.chevronRight : c.geos.chevronLeft;
        for (let i = 0; i < count; i++) {
          const inset = 4 + i * 9;
          const atDist = reverse ? note.end - inset : note.distance + inset;
          if (atDist < note.distance || atDist > note.end) continue;
          const road = route.sample(atDist);
          const a = c.at(atDist, side * (road.width * 0.5 + 1.45));
          if (!c.free(a.x, a.z, 0.8)) continue;
          const yaw = a.angle + (reverse ? Math.PI - side * 0.22 : side * 0.22);
          c.reservations.push({ x: a.x, z: a.z, sx: 0.9, sz: 0.9 });
          c.instance(geo, c.mats.metalProp, a.x, a.y, a.z, 1, 1, 1, yaw);
          c.route.obstacles.push({ x: a.x, z: a.z, radius: 0.26 });
        }
      }
      if (note.label === 'Hairpin' && c.geos.rallyTape) {
        for (let tIdx = 0; tIdx < 2; tIdx++) {
          const td = Math.min(L - 4, note.distance + 6 + tIdx * 5);
          if (Math.abs(td - L * 0.678) < 135) continue;
          const road = route.sample(td);
          const off = side * (road.width * 0.5 + 3.0);
          const tp = c.at(td, off);
          const tpA = c.at(td - 1.15, off);
          const tpB = c.at(td + 1.15, off);
          if (Math.abs(tp.y - road.y) > 0.45 || Math.abs(tpA.y - tp.y) > 0.25 || Math.abs(tpB.y - tp.y) > 0.25) continue;
          if (!c.free(tp.x, tp.z, 1.3)) continue;
          c.reservations.push({ x: tp.x, z: tp.z, sx: 1.4, sz: 1.4 });
          c.instance(c.geos.rallyTape, c.mats.fabricProp, tp.x, tp.y, tp.z, 1, 1, 1, tp.angle + Math.PI * 0.5, 0xffffff);
        }
      }
    }
  }
  if (c.geos.kmStone) {
    let idx = 0;
    for (let distance = 115; distance < L - 60; distance += 220, idx++) {
      const road = route.sample(distance);
      const side = idx % 2 === 0 ? 1 : -1;
      const a = c.at(distance, side * (road.width * 0.5 + 1.6));
      if (!c.free(a.x, a.z, 0.7)) continue;
      c.reservations.push({ x: a.x, z: a.z, sx: 0.7, sz: 0.7 });
      c.instance(c.geos.kmStone, c.mats.stoneProp, a.x, a.y, a.z, 1, 1, 1, a.angle, 0xffffff);
    }
  }
  if (c.geos.rallyTape) {
    for (const [dGate, side] of [[8, -1], [8, 1], [L - 8, -1], [L - 8, 1]]) {
      const road = route.sample(THREE.MathUtils.clamp(dGate, 0, L));
      const a = c.at(THREE.MathUtils.clamp(dGate, 0, L), side * (road.width * 0.5 + 2.8));
      if (!c.free(a.x, a.z, 1.3)) continue;
      c.reservations.push({ x: a.x, z: a.z, sx: 1.4, sz: 1.4 });
      c.instance(c.geos.rallyTape, c.mats.fabricProp, a.x, a.y, a.z, 1, 1, 1, a.angle + Math.PI * 0.5, 0xffffff);
    }
  }
  if (c.geos.hayBale) {
    for (const [fraction, side, offset] of [
      [0.032, 1, 22],
      [0.078, -1, 29],
      [0.125, 1, 34],
      [0.845, 1, 28],
      [0.915, -1, 25],
    ]) {
      const center = d(fraction);
      const count = 2 + Math.floor(c.random() * 2);
      for (let k = 0; k < count; k++) {
        const spot = c.at(center + (c.random() - 0.5) * 9, side * (offset + (c.random() - 0.5) * 6));
        if (!c.free(spot.x, spot.z, 1.5)) continue;
        c.reservations.push({ x: spot.x, z: spot.z, sx: 1.5, sz: 1.5 });
        c.instance(
          c.geos.hayBale,
          c.mats.hayProp,
          spot.x,
          spot.y - 0.04,
          spot.z,
          0.95 + c.random() * 0.16,
          0.95 + c.random() * 0.12,
          0.95 + c.random() * 0.16,
          spot.angle + c.random() * Math.PI,
          0xffffff,
        );
      }
    }
  }
  for (let distance = 14; distance < L; distance += 41)
    for (const side of [-1, 1]) {
      const p = route.sample(distance),
        a = c.at(distance, side * (p.width / 2 + 1.1));
      if (c.geos.delineatorPost) {
        c.instance(
          c.geos.delineatorPost,
          c.mats.metalProp,
          a.x,
          a.y,
          a.z,
          1,
          1,
          1,
          a.angle + (side < 0 ? 0.05 : -0.05),
          0xffffff,
        );
      } else {
        c.instance(c.geos.box, c.mats.plain, a.x, a.y + 0.4, a.z, 0.18, 0.93, 0.15, a.angle, 0xd8d2bc);
        c.instance(c.geos.box, c.mats.plain, a.x, a.y + 0.63, a.z, 0.186, 0.2, 0.16, a.angle, 0x363a36);
        c.instance(c.geos.box, c.mats.plain, a.x, a.y + 0.63, a.z, 0.1, 0.075, 0.17, a.angle, 0xdfb491);
      }
    }
}
