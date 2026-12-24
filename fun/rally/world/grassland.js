import * as THREE from 'three';
import { finishSteps } from './construction.js';
import { MUSTARD, PLOUGHED, cropAt, groundWear, hash, noise, smooth } from './geology/surface.js';
import { meadowAlbedo, meadowMoisture, woodrush } from './meadow.js';
import { fieldMargins, grassSurfaceSteps } from './grass-surface.js';
import { layFarmDrives } from './architecture/driveways.js';
import { weather } from './daylight.js';
import { thinLeafLighting } from './flora/lighting.js';
import { woodlandHabitat } from './flora/habitat.js';
import { pavementDistance } from '../road-surface.js';

const chunkWidth = 24;
const fieldWidth = 62;
const farRange = 112;
const density = 52; // blades per square metre in the foreground
// Endpoints and midpoints of the blade retention curve in leafMaterial.
// Always round up: the shader completes each fade before a prefix is dropped.
const tiers = [
  { fraction: 0.04, distance: 90 },
  { fraction: 0.07, distance: 74 },
  { fraction: 0.10, distance: 58 },
  { fraction: 0.16, distance: 46 },
  { fraction: 0.22, distance: 34 },
  { fraction: 0.35, distance: 27 },
  { fraction: 0.48, distance: 20 },
  { fraction: 0.74, distance: 15 },
  { fraction: 1, distance: 0 },
];
// Close to the camera a dense low sward fills the ground between the tussocks.
const turfDensity = 420;
const turfTiers = [
  { fraction: 0.2, distance: 24 },
  { fraction: 0.32, distance: 18 },
  { fraction: 0.55, distance: 12 },
  { fraction: 0.8, distance: 7 },
  { fraction: 1, distance: 0 },
];
const turfRange = 42;
const stride = 18;
const farChunkWidth = 72;
const farFieldWidth = 188;
const farTuftRange = 275;

// Every prefix of the distribution covers the complete square. Changing
// level of detail removes stems throughout the field without exposing discs.
function bladesPerCell(span) {
  const pos = [],
    normals = [],
    colors = [],
    roots = [],
    index = [];
  const counts = [];
  const total = density * span * span;
  for (let i = 0; i < total; i++) {
    const random = (k) => hash(i, k, 825);
    // Blades fan out from tussocks. Each density tier keeps roots across the
    // whole cell, including the low-density stand seen from the other bank.
    const tussock = i % Math.ceil(total / 5);
    const u = (1 + (tussock + 0.5) * 0.754877666 + (random(1) - 0.5) * 0.15 / span) % 1;
    const v = (1 + (tussock + 0.5) * 0.569840296 + (random(2) - 0.5) * 0.15 / span) % 1;
    const rank = (i + 0.5) / total;
    const angle = random(3) * Math.PI * 2,
      ax = Math.cos(angle),
      az = Math.sin(angle);
    const height = 0.3 + random(4) ** 0.83 * 1.03,
      lean = 0.045 + random(5) ** 1.2 * 0.27;
    const width = (0.0038 + random(6) ** 2 * 0.0074) * 1.16,
      pale = random(7),
      light = 0.54 + 0.75 * random(11);
    function vertex(across, along, y, r, g, b) {
      pos.push(across * ax - along * az, y, across * az + along * ax);
      normals.push(-az * 0.51 * y, 1, ax * 0.51 * y);
      roots.push(u, v, rank);
      const leafLight = 1 + (light - 1) * Math.min(y, 1);
      colors.push(r * leafLight, g * leafLight, b * leafLight);
    }
    const base = pos.length / 3;
    // The tips carry more transmitted daylight; at the roots the leaf uses
    // the same diffuse pigment and slope normal as the soil beneath it.
    vertex(-width, 0, 0, 0.98, 0.98, 0.96);
    vertex(width, 0, 0, 0.99, 1, 0.96);
    if (rank > 0.34) {
      // Foreground-only highest-density tier uses a clean 2-triangle tapered blade.
      vertex(-width * 0.22, lean, height, 0.94 + 0.42 * pale, 1.08 + 0.2 * pale, 0.96);
      vertex(width * 0.22, lean, height, 0.95 + 0.42 * pale, 1.09 + 0.2 * pale, 0.97);
      index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    } else {
      vertex(-width * 0.66, lean * 0.28, height * 0.58, 0.7 + 0.38 * pale, 0.88, 0.75);
      vertex(width * 0.66, lean * 0.28, height * 0.58, 0.82 + 0.38 * pale, 1.04, 0.85);
      vertex(0, lean, height, 0.94 + 0.46 * pale, 1.09 + 0.22 * pale, 0.96);
      index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3, base + 2, base + 3, base + 4);
      // Only a fraction of the taller stems carry a branching seed panicle.
      if (random(8) > 0.91) {
        const stem = pos.length / 3;
        const h = height * 1.38;
        vertex(-0.0018, 0, 0, 1.01, 1.02, 0.93);
        vertex(0.0018, 0, 0, 1.01, 1.02, 0.93);
        vertex(0, 0.035, h, 1.65, 1.23, 0.7);
        index.push(stem, stem + 1, stem + 2);
        for (let j = 0; j < 4; j++) {
          const side = j % 2 ? 1 : -1,
            level = h * (0.7 + j * 0.065),
            k = pos.length / 3;
          vertex(0, 0.025, level, 1.18, 1.01, 0.71);
          vertex(side * 0.012, 0.035, level + 0.057, 1.82, 1.31, 0.74);
          vertex(side * 0.038, 0.045, level + 0.077, 1.64, 1.21, 0.77);
          index.push(k, k + 1, k + 2);
        }
      }
    }
    counts.push(index.length);
  }
  return {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(normals, 3),
    color: new THREE.Float32BufferAttribute(colors, 3),
    bladeRoot: new THREE.Float32BufferAttribute(roots, 3),
    index: new THREE.Uint16BufferAttribute(index, 1),
    limits: tiers.map((t) => counts[Math.max(0, Math.ceil(total * t.fraction) - 1)]),
    // End index of each entire blade, including its optional seed head.
    bladeEnds: counts,
  };
}

function turfPerCell(span) {
  const pos = [],
    normals = [],
    colors = [],
    roots = [],
    index = [];
  const total = turfDensity * span * span;
  for (let i = 0; i < total; i++) {
    const random = (k) => hash(i, k, 1207);
    const u = (0.5 + i * 0.754877666) % 1,
      v = (0.5 + i * 0.569840296) % 1;
    const angle = random(1) * Math.PI * 2,
      ax = Math.cos(angle),
      az = Math.sin(angle);
    const height = 0.45 + random(2) * 0.75,
      lean = 0.03 + random(3) * 0.11,
      width = 0.006 + random(4) * 0.007;
    const light = 0.86 + 0.42 * random(5),
      pale = random(6) ** 2;
    const vertex = (across, along, y, r, g, b) => {
      pos.push(across * ax - along * az, y, across * az + along * ax);
      normals.push(-az * 0.3 * y, 1, ax * 0.3 * y);
      roots.push((u + random(7) * 0.03) % 1, (v + random(8) * 0.03) % 1, (i + 0.5) / total);
      colors.push(r * light, g * light, b * light);
    };
    // Little daylight reaches the foot of a closed sward.
    vertex(-width, 0, 0, 0.76, 0.78, 0.7);
    vertex(width, 0, 0, 0.78, 0.8, 0.7);
    vertex(0, lean, height, 1.22 + 0.38 * pale, 1.34 + 0.2 * pale, 1.12);
    index.push(i * 3, i * 3 + 1, i * 3 + 2);
  }
  return {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(normals, 3),
    color: new THREE.Float32BufferAttribute(colors, 3),
    bladeRoot: new THREE.Float32BufferAttribute(roots, 3),
    index: new THREE.Uint16BufferAttribute(index, 1),
    limits: turfTiers.map((t) => Math.ceil(total * t.fraction) * 3),
  };
}

// Lightweight crossed-clump geometry for mid/far hillside & distant verge grass (~1.75 tri/m^2).
function farTuftsPerCell(span) {
  const pos = [],
    normals = [],
    colors = [],
    roots = [],
    index = [];
  // Four separate leaves give a distant tussock gaps at its tip. The old
  // pair of wide solid triangles was visible across the village hillsides.
  const clumps = 7;
  for (let i = 0; i < clumps; i++) {
    const random = (k) => hash(i, k, 941);
    const u = ((i + 0.5) * 0.754877666 + random(1) * 0.09) % 1;
    const v = ((i + 0.5) * 0.569840296 + random(2) * 0.09) % 1;
    const angle = random(3) * Math.PI * 2;
    const height = 0.68 + random(4) ** 0.85 * 0.81;
    const halfW = (0.029 + random(6) * 0.029) * (span * 0.25);
    const pale = random(7),
      golden = random(8) > 0.68,
      light = 0.72 + 0.45 * random(11);
    for (let blade = 0; blade < 4; blade++) {
      const a = angle + blade * 2.4 + (random(12 + blade) - 0.5) * 0.55;
      const ax = Math.cos(a),
        az = Math.sin(a);
      const lean = 0.09 + random(5 + blade) * 0.18;
      const tip = height * (0.54 + random(19 + blade) * 0.65);
      const base = pos.length / 3;
      const pushVert = (across, along, y, r, g, b) => {
        pos.push(across * ax - along * az, y, across * az + along * ax);
        normals.push(-az * 0.36 * y, 1, ax * 0.36 * y);
        roots.push(u, v, (i + 0.5) / clumps);
        const l = 1 + (light - 1) * Math.min(y, 1);
        colors.push(r * l, g * l, b * l);
      };
      pushVert(-halfW, 0, 0, 0.96, 0.96, 0.94);
      pushVert(halfW, 0, 0, 0.97, 0.98, 0.94);
      if (golden) pushVert(0, lean, tip * 1.14, 1.38 + 0.45 * pale, 1.16 + 0.14 * pale, 0.72);
      else pushVert(0, lean, tip, 0.96 + 0.4 * pale, 1.07 + 0.18 * pale, 0.98);
      index.push(base, base + 1, base + 2);
    }
  }
  return {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(normals, 3),
    color: new THREE.Float32BufferAttribute(colors, 3),
    bladeRoot: new THREE.Float32BufferAttribute(roots, 3),
    index: new THREE.Uint16BufferAttribute(index, 1),
  };
}

// Orientation is fixed at planting time. Reject an entire faded blade before
// doing any lighting, wind animation or shadow and camera projection work.
const patchShader = `
  attribute vec3 bladeRoot;
  attribute vec4 fieldCell, fieldBed, fieldGrowth, fieldColor;
  attribute vec2 fieldRotation;
  uniform float grassTime;
  // Gusts run over the fields in fronts, in step with the trees (flora/wind.js).
  float gustOver(vec2 at) {
    float swell=.5+.5*sin(dot(at,vec2(.048,.022))+grassTime*.89+.9*sin(at.y*.031));
    return (.35+1.05*swell*swell)*(sin(at.x*.14+at.y*.063+grassTime*1.56+.7*sin(at.y*.09))
           +.36*sin(at.y*.22-at.x*.037+grassTime*2.14));
  }
  float interpolateTriangle(vec4 corners, vec2 uv) {
    return corners.x*(1.-max(uv.x,uv.y))+corners.w*min(uv.x,uv.y)
          +corners.y*max(0.,uv.x-uv.y)+corners.z*max(0.,uv.y-uv.x);
  }`;
const bladeBase = `
  vec2 uv=fract(bladeRoot.xy+seed);
  vec2 base=fieldCell.xy+uv*fieldCell.z;
  float h=max(0.,interpolateTriangle(fieldGrowth,uv));
  vec2 worldBase=base+modelMatrix[3].xz;
  float distanceToEye=length(worldBase-cameraPosition.xz);`;
const bladeFrame = `
  if(h<0.002) {
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  float y=interpolateTriangle(fieldBed,uv);
  vec2 slope=uv.x>uv.y?vec2(fieldBed.y-fieldBed.x,fieldBed.w-fieldBed.y):
                         vec2(fieldBed.w-fieldBed.z,fieldBed.z-fieldBed.x);
  mat2 orientation=mat2(fieldRotation,vec2(-fieldRotation.y,fieldRotation.x));
  vec2 leanNormal=orientation*normal.xz;
  vec3 groundNormal=normalize(vec3(-slope.x,fieldCell.z,-slope.y));`;

// How many blades stand at each distance, and how tall.
const bladeGrowth = `
        float keep=mix(.48,1.,1.-smoothstep(10.,20.,distanceToEye))
                   -.26*smoothstep(20.,34.,distanceToEye)
                   -.12*smoothstep(34.,58.,distanceToEye)
                   -.06*smoothstep(58.,90.,distanceToEye);
        float emergence=1.-smoothstep(keep-.05,keep,bladeRoot.z);
        h*=emergence*(1.-smoothstep(90.,110.,distanceToEye));`;
const turfGrowth = `
        float keep=1.05-.25*smoothstep(3.,7.,distanceToEye)
                   -.25*smoothstep(7.,12.,distanceToEye)
                   -.23*smoothstep(12.,18.,distanceToEye)
                   -.12*smoothstep(18.,24.,distanceToEye);
        h=min(h*1.7,.075+.085*fract(bladeRoot.z*37.7))*(1.-smoothstep(keep-.05,keep,bladeRoot.z))
          *(1.-smoothstep(26.,40.,distanceToEye));`;

function leafMaterial(wind, carWake, trample, advanced = false, turf = false) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.customProgramCacheKey = () => `grass ${advanced} ${turf}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grassTime = wind;
    shader.uniforms.uCarWake = carWake;
    shader.uniforms.uTrample = trample.uniform;
    shader.uniforms.uSnowCover = weather.snow;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${patchShader}
        uniform vec4 uCarWake;
        uniform float uSnowCover;
        ${trample.glsl}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        // Translate the distribution on a torus independently in each square.
        vec2 seed=vec2(fieldCell.w,fieldColor.w);
        ${bladeBase}
        ${turf ? turfGrowth : bladeGrowth}
        float crushed=trampled(worldBase);
        // Only the taller stems reach out of the snow.
        h=max(0.,h-.15*uSnowCover)*(1.-.86*crushed);
        ${bladeFrame}
        float gust=gustOver(worldBase);
        vec3 bladeNormal=normalize(groundNormal + vec3(leanNormal.x*2.1-gust*.12, .02, leanNormal.y*2.1-gust*.04));
        // Short turf takes the light of the ground it covers.
        objectNormal=normalize(mix(groundNormal,bladeNormal,smoothstep(.0,.64,position.y)*smoothstep(.04,.4,h)));`,
      )
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb*=fieldColor.rgb;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vColor.rgb*=(1.+mix(.06,.24,smoothstep(.12,.5,h))*clamp(gust,-1.,1.2)*min(1.,position.y))*(1.-.55*crushed);
        float widen = 1.0 + ${turf ? 'smoothstep(5., 26., distanceToEye) * 2.2' : 'smoothstep(18., 112., distanceToEye) * 2.5'};
        vec2 bend=orientation*(position.xz*widen)*clamp(h*3.1,.8,1.8);
        vec2 wiggle=(vec2(.1,.04)*gust+vec2(.040,.012))*h*position.y*position.y;
        float wakeDrop=0.;
        ${advanced ? `
        if (uCarWake.w > 0.03) {
          vec2 fromCar = worldBase - uCarWake.xz;
          float carDist = length(fromCar);
          if (carDist < 4.5 && abs(y - uCarWake.y) < 3.0) {
            float push = (1.0 - smoothstep(0.9, 4.5, carDist)) * uCarWake.w;
            vec2 dir = fromCar / max(carDist, 0.05);
            wiggle += dir * (0.28 * push * h * position.y);
            wakeDrop = 0.24 * push * h * position.y;
          }
        }` : ''}
        transformed=vec3(base.x+bend.x+wiggle.x,y-.014+h*position.y-wakeDrop,base.y+bend.y+wiggle.y);`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal*=faceDirection;',
    );
    thinLeafLighting(shader, 0.71);
  };
  return material;
}

function farTuftMaterial(wind) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grassTime = wind;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${patchShader}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec2 seed=vec2(fieldCell.w,fract(fieldCell.w*17.31));
        ${bladeBase}
        // Inside fieldWidth fade tufts in where near blades thin out; outside fieldWidth show on open hillsides.
        float inFade=smoothstep(mix(44.,10.,fieldColor.w),mix(72.,20.,fieldColor.w),distanceToEye);
        float outFade=1.-smoothstep(230.,272.,distanceToEye);
        h*=(1.0+0.38*fieldColor.w)*inFade*outFade;
        ${bladeFrame}
        float gust=gustOver(worldBase);
        vec3 bladeNormal=normalize(groundNormal + vec3(leanNormal.x*1.6-gust*.1, .08, leanNormal.y*1.6));
        objectNormal=normalize(mix(groundNormal,bladeNormal,smoothstep(.0,.7,position.y)));`,
      )
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb*=fieldColor.rgb;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vColor.rgb*=(1.+mix(.06,.24,smoothstep(.12,.5,h))*clamp(gust,-1.,1.2)*min(1.,position.y));
        float widen=1.0+smoothstep(35.,210.,distanceToEye)*1.15;
        vec2 bend=orientation*(position.xz*widen)*clamp(h*2.2,0.65,2.2);
        vec2 wiggle=vec2(.08,.032)*gust*h*position.y*position.y;
        transformed=vec3(base.x+bend.x+wiggle.x,y-.025+h*position.y,base.y+bend.y+wiggle.y);`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal*=faceDirection;',
    );
    thinLeafLighting(shader, 0.64);
  };
  return material;
}

export function placeGrassland(ctx) {
  return finishSteps(placeGrasslandSteps(ctx));
}

export function* placeGrasslandSteps(ctx) {
  const { route, root } = ctx,
    margins = fieldMargins(ctx),
    ground = yield* grassSurfaceSteps(ctx);
  yield* layFarmDrives(ctx, ground);
  ctx.drivingGround = ground;
  const material = leafMaterial(ctx.windTime, ctx.carWake, ctx.trample, Boolean(ctx.caps?.advanced)),
    turfMaterial = leafMaterial(ctx.windTime, ctx.carWake, ctx.trample, Boolean(ctx.caps?.advanced), true),
    farMat = farTuftMaterial(ctx.windTime),
    prototypes = [null, bladesPerCell(1), bladesPerCell(2)],
    turfPrototypes = [null, turfPerCell(1), turfPerCell(2)],
    farProto = farTuftsPerCell(4);
  const tint = new THREE.Color(),
    crop = {},
    rendered = [],
    farRendered = [];
  const bounds = route.bounds;

  // Sample ecology and soil at shared corners, never once per isolated tuft.
  function corner(x, z, outerWidth = fieldWidth) {
    const p = route.project(x, z),
      rim = pavementDistance(x, z, p, route.length) - p.width * 0.5;
    const y = ground(x, z, p);
    const fence = margins.fenceDistance(x, z);
    const clearance = Math.min(rim - 0.36 + 0.62 * smooth(0.46, 0.76, noise(x * 0.55, z * 0.55, 871)), margins.clearance(x, z));
    if (clearance <= 0 || p.offset > outerWidth + 3)
      return { y, h: -0.42, shade: 0, wooded: 0, margin: rim, fence, offset: p.offset };
    const shade = ctx.shadeAt(x, z),
      moisture = meadowMoisture(x, z);
    const patch = noise(x * 0.087, z * 0.1, 533),
      sway = noise(x * 0.027 + z * 0.01, z * 0.045, 37);
    const wooded = woodlandHabitat(route.character(p.distance), p.lateral, x, z, shade).cover;
    const vergeWidth = 1.65 + 1.12 * noise(p.distance * 0.046, Math.sign(p.lateral) * 5, 216);
    const mown = smooth(vergeWidth - 0.6, vergeWidth + 1.35, rim);
    const short = 0.1 + 0.07 * patch;
    const meadow = (0.17 + 0.23 * sway + 0.40 * moisture) * (0.38 + 1.24 * smooth(0.12, 0.86, patch));
    let h = THREE.MathUtils.lerp(short, meadow, mown);
    h *= 1 - Math.min(0.79, 0.55 * shade + 0.3 * wooded);
    if (fence < 2.8) {
      const uncut = noise(x * 0.087, z * 0.079, 143);
      const sheltered = 1 - smooth(0.18, 1.21 + 1.44 * uncut, fence);
      h = THREE.MathUtils.lerp(h, 0.42 + 0.19 * patch + 0.33 * uncut, sheltered * smooth(0.3, 1.2, rim));
    }
    const outerFeather = 1 - smooth(outerWidth - 16 + noise(x * 0.07, z * 0.07, 404) * 7, outerWidth + 1, p.offset);
    // Tussocks stand over grazed turf, and broken ground carries none.
    h *= 0.62 + 0.8 * noise(x * 0.37, z * 0.33, 771);
    h *= 1 - smooth(0.6, 0.95, groundWear(x, z));
    const crop = cropAt(x, z, rim, wooded);
    if (crop.weight > 0) {
      const stand = crop.kind === PLOUGHED ? 0 : (crop.kind === MUSTARD ? 0.62 : 0.52) + 0.14 * patch;
      h = THREE.MathUtils.lerp(h, stand, crop.weight);
    }
    h *= smooth(0, 0.42, clearance) * outerFeather;
    return { y, h, shade, wooded, margin: rim, fence, offset: p.offset };
  }

  function patchGeometry(shape, table) {
    const g = new THREE.InstancedBufferGeometry();
    for (const attr of ['position', 'normal', 'color', 'bladeRoot']) g.setAttribute(attr, shape[attr]);
    g.setIndex(shape.index);
    g.instanceCount = table.length / stride;
    const data = new THREE.InstancedInterleavedBuffer(table, stride);
    for (const [attr, offset] of [
      ['fieldCell', 0],
      ['fieldBed', 4],
      ['fieldGrowth', 8],
      ['fieldColor', 12],
    ])
      g.setAttribute(attr, new THREE.InterleavedBufferAttribute(data, 4, offset));
    g.setAttribute('fieldRotation', new THREE.InterleavedBufferAttribute(data, 2, 16));
    return g;
  }

  function makeInstancedGrassMesh(shape, rows, mat, cx, cz, width, name, range) {
    const table = new Float32Array(rows.length * stride);
    let low = Infinity,
      high = -Infinity;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const at = i * stride;
      table.set(row, at);
      const turn = table[at + 3] * Math.PI * 2;
      table[at + 16] = Math.cos(turn);
      table[at + 17] = Math.sin(turn);
      for (let k = 4; k < 8; k++) {
        low = Math.min(low, row[k]);
        high = Math.max(high, row[k] + Math.max(0, row[k + 4]) * 1.7);
      }
    }
    const g = patchGeometry(shape, table);
    g.boundingBox = new THREE.Box3(
      new THREE.Vector3(-0.5, low - 0.25, -0.5),
      new THREE.Vector3(width + 0.5, high + 0.2, width + 0.5),
    );
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(cx, 0, cz);
    mesh.receiveShadow = true;
    mesh.name = name;
    mesh.userData.grass = true;
    mesh.userData.range = range;
    root.add(mesh);
    return mesh;
  }

  function buildChunk(cx, cz) {
    const cache = new Map(),
      groups = [null, [], []];
    function sample(x, z) {
      const key = (x - cx) * 64 + z - cz;
      let v = cache.get(key);
      if (!v) {
        v = corner(x, z, fieldWidth);
        cache.set(key, v);
      }
      return v;
    }
    function plant(x, z, span) {
      const a = sample(x, z),
        b = sample(x + span, z),
        c = sample(x, z + span),
        d = sample(x + span, z + span);
      // Resolve the gravel edge, gateways and fence lines at one-metre spacing.
      if (
        span === 2 &&
        Math.min(a.margin, b.margin, c.margin, d.margin) < fieldWidth &&
        (Math.min(a.margin, b.margin, c.margin, d.margin) < 4.8 ||
          Math.min(a.fence, b.fence, c.fence, d.fence) < 2.8)
      ) {
        for (const dx of [0, 1]) for (const dz of [0, 1]) plant(x + dx, z + dz, 1);
        return;
      }
      if (Math.max(a.h, b.h, c.h, d.h) <= 0.018) return;
      const shade = (a.shade + b.shade + c.shade + d.shade) * 0.25;
      cropAt(x + span * 0.5, z + span * 0.5, (a.margin + d.margin) / 2, (a.wooded + d.wooded) / 2, crop);
      meadowAlbedo(x + span * 0.5, z + span * 0.5, tint, crop)
        .lerp(woodrush, (a.wooded + b.wooded + c.wooded + d.wooded) * 0.21)
        .multiplyScalar(1 - shade * 0.15);
      groups[span].push([
        x - cx,
        z - cz,
        span,
        hash(x, z, 840),
        a.y,
        b.y,
        c.y,
        d.y,
        a.h,
        b.h,
        c.h,
        d.h,
        tint.r,
        tint.g,
        tint.b,
        hash(x, z, 99),
      ]);
    }
    for (let x = cx; x < cx + chunkWidth; x += 2)
      for (let z = cz; z < cz + chunkWidth; z += 2) plant(x, z, 2);
    for (const span of [1, 2]) {
      const rows = groups[span];
      if (!rows.length) continue;
      const shape = prototypes[span];
      const mesh = makeInstancedGrassMesh(shape, rows, material, cx, cz, chunkWidth, 'Meadow grass', farRange);
      rendered.push({ mesh, shape, span, x: cx + chunkWidth / 2, z: cz + chunkWidth / 2 });
    }
  }

  function buildFarChunk(cx, cz) {
    const cache = new Map(),
      rows = [];
    const sample = (x, z) => {
      const key = (x - cx) * 128 + (z - cz);
      let v = cache.get(key);
      if (!v) {
        v = corner(x, z, farFieldWidth);
        cache.set(key, v);
      }
      return v;
    };
    for (let x = cx; x < cx + farChunkWidth; x += 4)
      for (let z = cz; z < cz + farChunkWidth; z += 4) {
        const a = sample(x, z),
          b = sample(x + 4, z),
          c = sample(x, z + 4),
          d = sample(x + 4, z + 4);
        if (Math.max(a.h, b.h, c.h, d.h) <= 0.03) continue;
        const shade = (a.shade + b.shade + c.shade + d.shade) * 0.25;
        const meanOff = (a.offset + b.offset + c.offset + d.offset) * 0.25;
        const hillFlag = smooth(fieldWidth - 14, fieldWidth - 2, meanOff);
        cropAt(x + 2, z + 2, (a.margin + d.margin) / 2, (a.wooded + d.wooded) / 2, crop);
        meadowAlbedo(x + 2, z + 2, tint, crop)
          .lerp(woodrush, (a.wooded + b.wooded + c.wooded + d.wooded) * 0.21)
          .multiplyScalar(1 - shade * 0.15);
        rows.push([
          x - cx,
          z - cz,
          4,
          hash(x, z, 840),
          a.y,
          b.y,
          c.y,
          d.y,
          a.h,
          b.h,
          c.h,
          d.h,
          tint.r,
          tint.g,
          tint.b,
          hillFlag,
        ]);
      }
    if (!rows.length) return;
    const mesh = makeInstancedGrassMesh(
      farProto,
      rows,
      farMat,
      cx,
      cz,
      farChunkWidth,
      'Far meadow grass',
      farTuftRange,
    );
    farRendered.push({ mesh, x: cx + farChunkWidth / 2, z: cz + farChunkWidth / 2 });
  }

  for (
    let x = Math.floor((bounds.minX - 64) / chunkWidth) * chunkWidth;
    x < bounds.maxX + 64;
    x += chunkWidth
  )
    for (
      let z = Math.floor((bounds.minZ - 64) / chunkWidth) * chunkWidth;
      z < bounds.maxZ + 64;
      z += chunkWidth
    ) {
      if (route.project(x + chunkWidth / 2, z + chunkWidth / 2).offset < fieldWidth + chunkWidth * 0.72) {
        yield ((x - bounds.minX + 64) / (bounds.maxX - bounds.minX + 144)) * 0.7;
        buildChunk(x, z);
      }
    }
  for (
    let x = Math.floor((bounds.minX - farFieldWidth) / farChunkWidth) * farChunkWidth;
    x < bounds.maxX + farFieldWidth;
    x += farChunkWidth
  )
    for (
      let z = Math.floor((bounds.minZ - farFieldWidth) / farChunkWidth) * farChunkWidth;
      z < bounds.maxZ + farFieldWidth;
      z += farChunkWidth
    ) {
      if (route.project(x + farChunkWidth / 2, z + farChunkWidth / 2).offset < farFieldWidth + farChunkWidth * 0.72) {
        yield 0.7 + ((x - bounds.minX + farFieldWidth) / (bounds.maxX - bounds.minX + farFieldWidth * 2.1)) * 0.3;
        buildFarChunk(x, z);
      }
    }
  const _camFwd = new THREE.Vector3();
  const halfDiag = chunkWidth * 0.71;
  const farHalfDiag = farChunkWidth * 0.71;
  const layer = (shapes, levels, mat) => ({
    shapes,
    levels,
    material: mat,
    buckets: shapes.map((shape) => shape && levels.map(() => ({ meshes: [], count: 0 }))),
  });
  const sward = layer(prototypes, tiers, material),
    turf = layer(turfPrototypes, turfTiers, turfMaterial);
  const batches = [];
  const batchSize = 1024;
  const nearby = [];
  let fwdX, fwdZ, sinCone, cosCone;

  function makeBatch(shape, lod, mat) {
    const g = patchGeometry(shape, new Float32Array(batchSize * stride));
    g.attributes.fieldCell.data.setUsage(THREE.DynamicDrawUsage);
    g.setDrawRange(0, shape.limits[lod]);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'Meadow grass';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // patches are already culled below
    root.add(mesh);
    batches.push(mesh);
    return mesh;
  }

  function tierAt(distance, levels = tiers) {
    let i = 0;
    while (distance < levels[i].distance) i++;
    return i;
  }

  function addToBatch({ shapes, levels, material: mat, buckets }, span, closest, x, z, source, i) {
    const lod = tierAt(closest, levels);
    const bucket = buckets[span][lod];
    const batch = (bucket.meshes[Math.floor(bucket.count / batchSize)] ??= makeBatch(shapes[span], lod, mat));
    const row = bucket.count++ % batchSize;
    const g = batch.geometry, target = g.attributes.fieldCell.array;
    const at = row * stride;
    target[at] = x;
    target[at + 1] = z;
    for (let k = 2; k < stride; k++) target[at + k] = source[i + k];
    g.instanceCount = row + 1;
    batch.visible = true;
  }

  function updateGrass(camera, detail = 0) {
    for (const mesh of batches) mesh.visible = false;
    nearby.length = 0;
    camera.getWorldDirection(_camFwd);
    const fwdLen = Math.hypot(_camFwd.x, _camFwd.z) || 1;
    fwdX = _camFwd.x / fwdLen;
    fwdZ = _camFwd.z / fwdLen;
    const rightX = -fwdZ,
      rightZ = fwdX;
    const halfHorizFov =
      Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov || 58) * 0.5) * (camera.aspect || 1.77)) + 0.16;
    sinCone = Math.sin(halfHorizFov);
    cosCone = Math.cos(halfHorizFov);
    const cx = camera.position.x,
      cz = camera.position.z;
    const maxR = farRange + halfDiag;
    const maxRSq = maxR * maxR;
    for (const cell of rendered) {
      const dx = cell.x - cx,
        dz = cell.z - cz;
      const distSq = dx * dx + dz * dz;
      const fwd = dx * fwdX + dz * fwdZ;
      const side = Math.abs(dx * rightX + dz * rightZ);
      const inCone =
        distSq < (halfDiag + 8) ** 2 || (fwd + halfDiag > 0 && side * cosCone - fwd * sinCone <= halfDiag);
      if (distSq >= maxRSq || !inCone) {
        cell.mesh.visible = false;
        continue;
      }
      const closest = Math.max(0, Math.sqrt(distSq) - halfDiag);
      let count;
      if (detail === 0) {
        // Keep the original per-chunk draw available for the visibility bake.
        count = cell.shape.limits[tierAt(closest)];
        nearby.push(cell);
      } else {
        // Prefixes are spatially distributed. As distance increases this
        // removes individual blades across the field, preserving the sward.
        const near = detail === 1 ? 0.31 : 0.055;
        const range = detail === 1 ? 78 : 44;
        const fraction = near * (1 - smooth(0, range, closest)) ** 2;
        const end = Math.round(cell.shape.bladeEnds.length * fraction);
        count = end > 0 ? cell.shape.bladeEnds[end - 1] : 0;
      }
      cell.mesh.geometry.setDrawRange(0, count);
      cell.mesh.visible = count > 0;
    }
    const maxFarR = (detail === 2 ? 0 : detail === 1 ? 165 : farTuftRange) + farHalfDiag;
    const maxFarRSq = maxFarR * maxFarR;
    for (const cell of farRendered) {
      if (detail === 2) {
        cell.mesh.visible = false;
        continue;
      }
      const dx = cell.x - cx,
        dz = cell.z - cz;
      const distSq = dx * dx + dz * dz;
      const fwd = dx * fwdX + dz * fwdZ;
      const side = Math.abs(dx * rightX + dz * rightZ);
      const inCone =
        distSq < (farHalfDiag + 10) ** 2 || (fwd + farHalfDiag > 0 && side * cosCone - fwd * sinCone <= farHalfDiag);
      cell.mesh.visible = distSq < maxFarRSq && inCone;
    }
  }

  // The visibility bake addresses the original 24 m chunks. Once it has
  // filtered them, batch surviving 1 m and 2 m patches by blade prefix, so
  // only grass close to the camera incurs the full density. Reuse fixed-size
  // buffers and upload only occupied rows when scenery visibility changes.
  updateGrass.batchVisible = (camera, detail = 0) => {
    if (detail) return;
    for (const { buckets } of [sward, turf])
      for (const span of [1, 2]) for (const bucket of buckets[span]) bucket.count = 0;
    for (const { mesh, span } of nearby) {
      if (!mesh.visible) continue;
      mesh.visible = false;
      const source = mesh.geometry.attributes.fieldCell.array;
      // The camera can advance 5 m between visibility updates. Include the
      // patch half-diagonal for roots and another 2.5 m for waving tips.
      const margin = 5 + span * 0.71;
      for (let i = 0; i < source.length; i += stride) {
        const x = mesh.position.x + source[i], z = mesh.position.z + source[i + 1];
        const dx = x + span / 2 - camera.position.x, dz = z + span / 2 - camera.position.z;
        const forward = dx * fwdX + dz * fwdZ, side = Math.abs(dx * fwdZ - dz * fwdX);
        if (forward < -margin - 2.5 || side * cosCone - forward * sinCone > margin + 2.5) continue;
        const closest = Math.max(0, Math.sqrt(dx * dx + dz * dz) - margin);
        if (closest >= 110) continue;
        addToBatch(sward, span, closest, x, z, source, i);
        if (closest < turfRange && !weather.snow.value) addToBatch(turf, span, closest, x, z, source, i);
      }
    }
    for (const mesh of batches) {
      if (!mesh.visible) continue;
      const data = mesh.geometry.attributes.fieldCell.data;
      data.clearUpdateRanges();
      data.addUpdateRange(0, mesh.geometry.instanceCount * stride);
      data.needsUpdate = true;
    }
  };
  return updateGrass;
}
