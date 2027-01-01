import * as THREE from 'three';
import { finishSteps } from './construction.js';
import { groundWear, hash, noise, smooth, swardHeight } from './geology/surface.js';
import { fieldEdge, fieldPigment, packPigment, swardPattern, tramlines, tuftRoots } from './geology/fields.js';
import { drained, meadowAlbedo, meadowMoisture, woodrush } from './meadow.js';
import { fieldMargins, grassSurfaceSteps } from './grass-surface.js';
import { layFarmDrives } from './architecture/driveways.js';
import { stageAir, stageLight, stageUniforms, weather } from './daylight.js';
import { cutLeaves } from './flora/lighting.js';
import { windField } from './flora/wind.js';
import { pavementDistance } from '../road-surface.js';

const chunkWidth = 24;
const fieldWidth = 62;
const farRange = 138;
// Tufts per square metre, each a card with a picture of some thirty blades.
// They thin out with distance while the rest grow wider. Always round up:
// the shader completes each fade before a prefix of the list is dropped.
const tuftDensity = 24;
export const tuftTiers = [
  { fraction: 0.13, distance: 90 },
  { fraction: 0.17, distance: 72 },
  { fraction: 0.21, distance: 55 },
  { fraction: 0.28, distance: 42 },
  { fraction: 0.36, distance: 30 },
  { fraction: 0.49, distance: 23 },
  { fraction: 0.61, distance: 16 },
  { fraction: 0.82, distance: 12 },
  { fraction: 1, distance: 0 },
];

// At each distance the shader keeps a fraction of the tufts, then
// thins those again according to the current frame rate. Each value
// below is an upper bound for the whole interval. Round up to the
// next available mesh so a newly visible root always starts in a fade.
export function fillTuftLevels(range, out) {
  const density = .35 + .65 * smooth(56, 116, range);
  for (let i = 0; i < tuftTiers.length; i++) {
    const { distance, fraction } = tuftTiers[i];
    const near = .62 * (1 - smooth(6, 23, distance));
    const keep = fraction * (density + (1 - density) * near);
    let level = 0;
    while (level < i && tuftTiers[level].fraction < keep) level++;
    out[i] = level;
  }
}

// A visibility update can lag by four percent of the 275 m range.
// Beyond 125 m the shader has finished thinning the stand by half.
export function fillFarTuftLimits(range, count, limits) {
  const reach = range + 11;
  const cards = count * (.35 + .65 * smooth(105, 290, reach));
  limits[0] = Math.ceil(cards * .5) * 6;
  limits[1] = Math.ceil(cards) * 6;
  return reach;
}

// Single modelled blades, only where one is wider than a pixel.
const density = 52;
const stride = 23;
const farChunkWidth = 72;
const farFieldWidth = 188;
const farTuftRange = 400;

function bladesPerCell(span) {
  const pos = [],
    normals = [],
    colors = [],
    roots = [],
    index = [];
  const total = density * span * span;
  const clumps = tuftRoots(Math.ceil(total / 5));
  for (let i = 0; i < total; i++) {
    const random = (k) => hash(i, k, 825);
    // Blades fan out from tussocks. Each density tier keeps roots across the
    // whole cell, including the low-density stand seen from the other bank.
    const [x, z] = clumps[i % clumps.length];
    const u = (1 + x + (random(1) - 0.5) * 0.15 / span) % 1;
    const v = (1 + z + (random(2) - 0.5) * 0.15 / span) % 1;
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
  }
  return {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(normals, 3),
    color: new THREE.Float32BufferAttribute(colors, 3),
    bladeRoot: new THREE.Float32BufferAttribute(roots, 3),
    index: new THREE.Uint16BufferAttribute(index, 1),
    limits: [index.length],
  };
}

// Cards of painted grass. Every prefix of the list covers the complete square,
// so a lower level of detail removes tufts throughout the field.
function tuftsPerCell(count, short) {
  const pos = [],
    normals = [],
    colors = [],
    uvs = [],
    roots = [],
    index = [];
  const points = tuftRoots(count);
  for (let i = 0; i < count; i++) {
    const random = (k) => hash(i, k, 1207);
    const [u, v] = points[i];
    const angle = random(1) * Math.PI * 2, lean = random(3) - 0.5;
    // Two in five stand tall, the others fill the ground between them.
    const turf = random(4) < short ? 1 : 0, mirror = random(5) < 0.5;
    const tone = (turf ? 1.08 : 0.88) + 0.28 * random(6), warm = random(9) - 0.5;
    for (const y of [0, 1])
      for (const side of [0, 1]) {
        pos.push(side - 0.5, y, lean);
        normals.push(Math.cos(angle), Math.sin(angle), turf);
        colors.push(tone * (1 + 0.16 * warm), tone, tone * (1 - 0.2 * warm));
        uvs.push(.014 + .972 * (mirror ? 1 - side : side), .016 + .978 * y);
        roots.push(u, v, (i + 0.5) / count);
      }
    const base = i * 4;
    index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }
  return {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: new THREE.Float32BufferAttribute(normals, 3),
    color: new THREE.Float32BufferAttribute(colors, 3),
    uv: new THREE.Float32BufferAttribute(uvs, 2),
    bladeRoot: new THREE.Float32BufferAttribute(roots, 3),
    index: new THREE.Uint16BufferAttribute(index, 1),
    limits: tuftTiers.map((t) => Math.ceil(count * t.fraction) * 6),
    count,
  };
}

// Grass is lit in the vertex shader: one tuft or blade takes its sun, shadow,
// lamps and haze at its root, and a pixel only looks up its colour. Most blades
// are thinner than a pixel, so lighting them per pixel would cost many times more
// than all the ground below them. A blade that has faded out is dropped before
// any of that work.
const grassVertex = `
  attribute vec3 bladeRoot;
  attribute vec4 fieldCell, fieldBed, fieldGrowth, fieldColor;
  attribute vec3 fieldRotation;
  attribute vec4 fieldTracks;
  uniform float grassTime;
  uniform vec4 plantRange;
  uniform vec2 grassRange;
  uniform vec4 uCarWake;
  uniform sampler2D tReflections;
  uniform float uEnvironment;
  varying vec3 vLight, vAir, vViewPosition;
  varying vec2 vMapUv;
  #include <common>
  #include <cube_uv_reflection_fragment>
  #include <lights_pars_begin>
  ${stageLight}
  ${swardPattern}
  ${stageAir}
  TRAMPLE
  #if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && NUM_DIR_LIGHT_SHADOWS == 3
    struct DirectionalLightShadow { float shadowIntensity; float shadowBias; float shadowNormalBias; float shadowRadius; vec2 shadowMapSize; };
    uniform DirectionalLightShadow directionalLightShadows[3];
    uniform highp sampler2DShadow directionalShadowMap[3];
    uniform mat4 directionalShadowMatrix[3];
    // One bilinear tap. The corners of a tuft blend between them.
    float sunAt(vec3 spot) {
      vec4 at = vec4(spot, 1.);
      vec3 near = (directionalShadowMatrix[0] * at).xyz, edge = abs(near * 2. - 1.);
      float sun = 1.;
      if (max(edge.x, max(edge.y, edge.z)) < .95) {
        sun = mix(1., texture(directionalShadowMap[0], near + vec3(0., 0., directionalLightShadows[0].shadowBias)), directionalLightShadows[0].shadowIntensity);
      } else {
        near = (directionalShadowMatrix[1] * at).xyz;
        edge = abs(near * 2. - 1.);
        float extent = max(edge.x, max(edge.y, edge.z));
        if (extent < .99)
          sun = mix(mix(1., texture(directionalShadowMap[1], near + vec3(0., 0., directionalLightShadows[1].shadowBias)), directionalLightShadows[1].shadowIntensity), 1., smoothstep(.78, .99, extent));
      }
      near = (directionalShadowMatrix[2] * at).xyz;
      edge = abs(near * 2. - 1.);
      if (directionalLightShadows[2].shadowIntensity > 0. && max(edge.x, max(edge.y, edge.z)) < .98)
        sun *= mix(1., texture(directionalShadowMap[2], near), directionalLightShadows[2].shadowIntensity);
      return sun;
    }
  #else
    float sunAt(vec3 spot) { return mod(floor(fieldCell.w), 16.) / 15.; }
  #endif
  ${windField}
  // The youngest shoots flutter faster than the stems around them.
  float gustOver(vec2 at, out float eddy) {
    vec3 air = windAt(at, grassTime);
    eddy = air.z;
    float flutter = sin(dot(at, vec2(.547, -.104)) + 3.93 * grassTime + 1.6 * eddy);
    return .42 * air.x + .94 * air.y + (.19 + .08 * air.x) * flutter;
  }
  float interpolateTriangle(vec4 corners, vec2 uv) {
    return corners.x*(1.-max(uv.x,uv.y))+corners.w*min(uv.x,uv.y)
          +corners.y*max(0.,uv.x-uv.y)+corners.z*max(0.,uv.y-uv.x);
  }
  vec3 groundTint(vec2 uv) {
    // Interpolate the four corner colours along the same diagonal as the
    // height field. A colour sampled once in the centre reveals the grid.
    vec4 r = floor(fieldColor / 65536.);
    vec4 g = mod(floor(fieldColor / 256.), 256.);
    vec4 b = mod(fieldColor, 256.);
    return vec3(interpolateTriangle(r*r, uv), interpolateTriangle(g*g, uv),
                interpolateTriangle(b*b, uv)) / 65025.;
  }
  // A leaf also passes light from behind on, as in flora/lighting.js.
  vec3 throughLeaf(vec3 n, vec3 toLight, vec3 toEye) {
    float incidence = dot(n, toLight), forward = max(0., -dot(toEye, toLight));
    float rim = forward * forward * forward * .55;
    return max(incidence, 0.) + .7 * (vec3(.94, 1.08, .68) * (max(-incidence, 0.) * (.56 + .44 * forward * forward) + .18 * (1. - abs(incidence)))
      + vec3(1.06, 1.02, .70) * rim * (.45 + .55 * max(-incidence, .2)));
  }
  void main() {
    // Translate each square, mirror the distribution and jitter its roots.
    // The rank of a card is fixed across all density tiers. Jitter must
    // follow that rank so the grass stays rooted when the frame rate changes.
    vec2 seed = fract(SEED);
    vec2 uv2 = fract(bladeRoot.xy + seed);
    #ifdef TUFTS
      // Flip the prototype independently of the translation. Reflecting
      // the translated points with the same seed folds occupied parts
      // of every square back on themselves and leaves diagonal gaps.
      // Using multiples of the density rank here makes diagonal lines at
      // oblique angles. Scatter each root and choose its shape independently.
      vec3 salt=fract((bladeRoot.xzy+seed.xyx)*vec3(19.17,37.31,23.53));
      salt+=dot(salt,salt.yzx+17.71);
      vec3 jitter=fract((salt.xxy+salt.yzz)*salt.zyx);
      vec2 root = mix(bladeRoot.xy,1.-bladeRoot.xy,step(vec2(.5),fract(seed.yx*vec2(13.,29.))));
      if (fract(seed.x*37.+seed.y*3.)>.5) root=root.yx;
      uv2 = fract(root+seed+(jitter.xy-.5)*mix(.29,.38,step(3.,fieldCell.z)));
    #endif
    vec2 base = fieldCell.xy + uv2 * fieldCell.z;
    float h = max(0., interpolateTriangle(fieldGrowth, uv2));
    vec2 worldBase = base + modelMatrix[3].xz;
    float distanceToEye = length(worldBase - cameraPosition.xz);
    float sown = abs(fieldTracks.w);
    GROWTH
    float lodged = 0., straw = 0.;
    float phase = abs(fieldTracks.z);
    float mown = fieldTracks.z < 0. ? sown : 0.;
    if (phase > 0.) {
      vec2 plot=vec2(dot(worldBase,fieldTracks.xy),dot(worldBase,vec2(fieldTracks.y,-fieldTracks.x)));
      float away=abs(fract(plot.x+phase+.5)-.5);
      float track=abs(away-.94*length(fieldTracks.xy));
      // Patches of heavy grain bend and lie together over several
      // adjoining squares. Both the tufts and the blades follow the plot.
      float weight=snowNoise(plot*vec2(4.3,1.93)+.77*phase);
      straw=snowNoise(plot*vec2(12.,6.1)+weight*.47)-.5;
      lodged=smoothstep(.49,.89,weight+.33*straw);
      h*=(.28+.72*smoothstep(.004,.012,track))*(1.-.41*lodged+.39*straw);
    }
    // Grass lies together and opens up in patches a few steps across.
    // Both card layers and individual blades sample the same ground.
    float bunch = swardPatch(worldBase);
    float sparse = 1. - smoothstep(56., 116., grassRange.x);
    float blanket = max(sown * smoothstep(5., 35., distanceToEye), .64*sparse);
    h*=1.+bunch*(.61+.62*sown);
    // The mower leaves loose stems running along the wheel tracks.
    // Lay the straw down in patches, leaving taller tufts of regrowth.
    float flattened = mown * clamp(.57 - .44*bunch - 1.24*straw, .05, 1.);
    h *= 1. - .61 * flattened;
    blanket = max(blanket, mown * smoothstep(3., 16., distanceToEye));
    vec2 slope = (uv2.x > uv2.y ? vec2(fieldBed.y - fieldBed.x, fieldBed.w - fieldBed.y) : vec2(fieldBed.w - fieldBed.z, fieldBed.z - fieldBed.x)) / fieldCell.z;
    // Turf thins towards a rock face. On a bank the width of a spray is
    // measured along the ground, otherwise a short tuft stretches uphill.
    h*=1.-smoothstep(.48,2.15,dot(slope,slope));
    float crushed = trampled(worldBase);
    // Only the taller stems reach out of the snow.
    h = max(0., h - .15 * uSnow) * (1. - .86 * crushed);
    if (h < .004) {
      gl_Position = vec4(2., 2., 2., 1.);
      return;
    }
    float y = interpolateTriangle(fieldBed, uv2);
    vec3 groundNormal = normalize(vec3(-slope.x, 1., -slope.y));
    mat2 turn = mat2(fieldRotation.xy, vec2(-fieldRotation.y, fieldRotation.x));
    float eddy, gust = gustOver(worldBase, eddy), rise = position.y;
    vec2 windLean = windPush(.042 + .108 * gust, .017 * eddy);
    vec2 shift = windLean * h * rise * rise;
    shift += vec2(.37,.21) * (h*rise*lodged);
    float drop = 0.;
    vec2 fromCar = worldBase - uCarWake.xz;
    float carDist = length(fromCar);
    if (carDist < 4.5 && uCarWake.w > .03 && abs(y - uCarWake.y) < 3.) {
      float push = (1. - smoothstep(.9, 4.5, carDist)) * uCarWake.w * h * rise;
      shift += fromCar / max(carDist, .05) * .28 * push;
      drop = .24 * push;
    }
    if (mown > 0.) {
      // The direction is in plot coordinates. Follow the bank on slopes
      // so the shifted tips neither float above it nor sink into the soil.
      vec2 lay = normalize(vec2(fieldTracks.y, -fieldTracks.x)) * (1.38 * flattened * h * rise);
      shift += lay;
      y += dot(slope, lay);
    }
    vec3 n;
    SHAPE
    vec3 world = vec3(base.x + shift.x, y - .014 + h * rise - drop, base.y + shift.y) + modelMatrix[3].xyz;

    vec3 albedo = color * groundTint(uv2) * (1. + mix(.06, .20, smoothstep(.12, .5, h)) * clamp(gust, -1., 1.2) * rise) * (1. - .55 * crushed);
    // Little light reaches the feet of a deep sward.
    albedo *= 1. - vec3(.12,.21,.31)*lodged + vec3(.37,.23,.09)*straw + vec3(.24,.18,.09)*bunch;
    // Low cuttings share most of their illumination with the soil. Bring
    // them towards the underlying pigment before sparse stems stand out.
    albedo *= 1. - (.145 + .065*mown) * max(0., -fieldTracks.w) * smoothstep(5., 23., distanceToEye);
    albedo *= 1. - (1. - rise) * (.59 - .51*blanket) * smoothstep(.06, .5, h);
    albedo = autumnCover(albedo, worldBase);
    albedo = mix(albedo, vec3(dot(albedo, vec3(.3, .6, .1))), .3 * uWet) * (1. - .34 * uWet);
    if (uSnow > 0.) {
      float drift = snowNoise(world.xz * .55) * .6 + snowNoise(world.xz * 2.3 + world.y) * .4;
      albedo = mix(albedo, mix(vec3(.70, .76, .85), vec3(.86, .88, .90), drift) * SNOWFILL, uSnow * smoothstep(.3, .62, n.y + (drift - .5) * .55));
    }
    vec3 offset = world - cameraPosition, toEye = -normalize(offset), sky = ambientLightColor;
    #if NUM_HEMI_LIGHTS > 0
      sky += mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, .5 + .5 * n.y);
    #endif
    sky += PI * uEnvironment * textureCubeUV(tReflections, n, 1.).rgb;
    // Cool under the canopy, a little less so than the ground (car-occlusion.js).
    sky *= mix(vec3(.60, .71, .80), vec3(1.05, 1., .98), floor(fieldCell.w / 16.) / 63.);
    vec3 sun = vec3(0.);
    #if NUM_DIR_LIGHTS > 0
      // The other lights only cast shadows.
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) sun += directionalLights[i].color;
      sun *= cloudSun(worldBase);
      if (dot(sun, sun) > 0.) {
        vec3 leaf = throughLeaf(n, uSunDir, toEye);
        #ifdef TUFTS
          // At reduced density isolated clumps against the sun used to
          // light up like a field of separate discs. Match the light
          // falling on the sward as its coverage moves to the ground.
          vec3 turfLight = vec3(max(.0, dot(groundNormal, uSunDir)));
          leaf = mix(leaf, turfLight, max(sparse * (.64 + .19 * turf), .67 * blanket));
        #endif
        sun *= sunAt(vec3(world.x, world.y + .05, world.z)) * leaf;
      }
    #endif
    vec4 mvPosition = viewMatrix * vec4(world, 1.);
    vec3 lampFrom, lamp = lampLight(mvPosition.xyz, lampFrom);
    if (lamp.r > .001) sun += lamp * throughLeaf(normalize(mat3(viewMatrix) * n), lampFrom, normalize(-mvPosition.xyz));
    vec4 air = airTowards(offset, world.y);
    vLight = albedo * RECIPROCAL_PI * (sky + sun) * (1. - air.a);
    vAir = air.rgb * air.a;
    vViewPosition = -mvPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
  }`;

// Poor ground carries fewer and slimmer tufts, not flatter ones.
const rich = 'float rich = mix(.4, 1., smoothstep(.04, .17, h));';
const poor = 'smoothstep(0., .02, h - .1 * fract(jitter.z * 7.1))';
// The distance at which each blade or tuft fades, from its rank in the list.
// `thinning` is the distance as the level of detail counts it, in step with tierAt.
const growth = {
  blades: 'h *= 1. - smoothstep(.55, 1., distanceToEye / max(.01, plantRange.w));',
  tufts: `
    float density = mix(.35, 1., smoothstep(56., 116., grassRange.x));
    // Retain a short, dense verge. At low detail this is the only layer
    // left to describe the blades beside the car.
    density += .62 * (1.-density) * (1.-smoothstep(6., 23., distanceToEye));
    float keep = 1. - .4 * smoothstep(8., 16., distanceToEye) - .25 * smoothstep(16., 30., distanceToEye)
      - .15 * smoothstep(30., 55., distanceToEye) - .08 * smoothstep(55., 90., distanceToEye);
    ${rich}
    keep *= density;
    float turf = normal.z, wider = 1. + 1.2 * smoothstep(8., 70., distanceToEye) + .23 * (1. - density);
    float natural = mix(max(h * 1.04, .09), (.067 + .081 * jitter.y) * (.53 + .47 * wider), turf);
    float crop = max(h * (1.06 - .16 * turf), .06);
    h = ${poor} * mix(natural, crop, sown) * (.78+.43*jitter.x)
       * (1. - smoothstep(keep - .05, keep, bladeRoot.z)) * (1. - smoothstep(.76, 1., distanceToEye / grassRange.x));`,
  far: `
    // Fade in where the near tufts thin out, and all over the open hillsides.
    ${rich}
    float turf = 0.;
    h = ${poor} * max(h * 1.19, .16) * (.77+.48*jitter.x) * smoothstep(mix(36., 10., fieldRotation.z), mix(58., 20., fieldRotation.z), distanceToEye) * (1. - smoothstep(.76, 1., distanceToEye / grassRange.y));
    // Half of them are gone at 125 m, and the others wider.
    float keep = (1. - .5 * smoothstep(75., 125., distanceToEye)) * mix(.35, 1., smoothstep(105., 290., grassRange.y));
    h *= 1. - smoothstep(keep - .08, keep, bladeRoot.z);`,
};
const shape = {
  blades: `
    vec2 across = turn * position.xz * clamp(h * 3.1, .8, 1.8);
    vec2 lean = turn * normal.xz;
    vec3 bladeNormal = normalize(groundNormal + vec3(lean.x * 2.1 - windLean.x, .02, lean.y * 2.1 - windLean.y));
    n = normalize(mix(groundNormal, bladeNormal, smoothstep(0., .64, rise) * smoothstep(.04, .4, h)));
    shift += across;`,
  // A card turns half way towards the eye, so it is never seen on edge and few
  // of them cover the ground. Its corners follow the slope. The light falls on
  // it as on a round tuft.
  tufts: `
    vec2 side = turn * normal.xy, eye = normalize(cameraPosition.xz - worldBase + vec2(1e-4));
    vec2 wide = vec2(-eye.y, eye.x);
    float facing = .76 - .48*sown - .22*mown - .37*sparse*(1.-sown);
    side = normalize(side + wide * clamp(dot(side,wide)*3.2,-1.,1.) * facing);
    float span = .68 + .62*jitter.y + max(mown,sparse)*(.41*jitter.z-.31);
    float width = (WIDTH)*span*(1.-.086*sown)*(1.+.26*sparse*(1.-sown));
    // On sloping ground a wide, tilted rectangle reads as a single
    // diagonal stripe. Let clumps spread along the contour. Limit the
    // rise between their feet so individual stems still grow upright.
    float steep = dot(slope,slope);
    float bend = smoothstep(.044, .48, steep) * (.54 + .34*jitter.y) * (1.-.54*sown);
    side = normalize(side - slope * (dot(slope,side) * bend / max(steep,.001)));
    float incline = dot(slope, side);
    float spread = min(width * inversesqrt(1. + incline * incline),
                       h * (.35 + .29 * jitter.x) / max(.05, abs(incline)));
    h *= 1. + position.x * max(mown,.7*sparse) * (jitter.x - .5) * 1.3;
    vec2 across = side * position.x * spread;
    y += dot(slope, across);
    vec2 back = vec2(-side.y, side.x);
    shift += across + back * position.z * h * rise * (.9 - .48 * bend);
    // Seen from above it leans back, so that its picture stays in view.
    shift -= eye * h * rise * clamp((cameraPosition.y - y) / max(distanceToEye, .5), 0., 1.) * mix(.45, 1.1, turf);
    vec2 tilt = across / width * 1.5 + eye * .45;
    n = normalize(groundNormal * 1.3 + (1.-.68*blanket-.23*flattened) * vec3(tilt.x - windLean.x, .1, tilt.y - windLean.y));
    // Sparse tufts have a recognisable dome. Use a continuous windblown
    // stand for hay and cereals, mixed through the uncultivated edges.
    float row = 3. - normal.z;
    float stand=fract(jitter.y*17.65);
    if (stand < sown) row = fieldTracks.w > 0. ? 1. : 0.;
    else if (stand < .39-.16*normal.z) row = 0.;
    vMapUv = (vec2(floor(jitter.z*4.),row)+uv)*.25;`,
};

const grassFragment = `
  uniform sampler2D map;
  varying vec3 vLight, vAir, vViewPosition;
  varying vec2 vMapUv;
  #include <common>
  #include <alphatest_pars_fragment>
  void main() {
    vec4 diffuseColor = vec4(1.);
    #ifdef TUFTS
      diffuseColor = texture2D(map, vMapUv);
      diffuseColor.rgb *= 2.;
      #include <alphatest_fragment>
    #endif
    gl_FragColor = vec4(diffuseColor.rgb * vLight + vAir, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function grassMaterial(ctx, kind) {
  const cards = kind !== 'blades';
  const material = new THREE.ShaderMaterial({
    name: 'Grass ' + kind,
    side: THREE.DoubleSide,
    vertexColors: true,
    lights: true,
    alphaTest: cards ? 0.42 : 0,
    defines: {
      ...(cards && { TUFTS: '' }),
      // The layout of the baked reflections, 768 x 1024.
      ENVMAP_TYPE_CUBE_UV: '',
      CUBEUV_TEXEL_WIDTH: 1 / 768,
      CUBEUV_TEXEL_HEIGHT: 1 / 1024,
      CUBEUV_MAX_MIP: '8.0',
    },
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
      ...stageUniforms,
      map: { value: cards ? ctx.texture('flora/grass-tufts', true) : null },
      alphaTest: { value: 0.42 },
      tReflections: weather.reflections,
      uEnvironment: weather.environment,
      grassTime: ctx.windTime,
      plantRange: ctx.plantRange,
      grassRange: ctx.grassRange,
      uCarWake: ctx.carWake,
      uTrample: ctx.trample.uniform,
    },
    vertexShader: grassVertex
      .replace('TRAMPLE', ctx.trample.glsl)
      // Neighbouring squares take their seed from the table. The far ones keep it for the hillsides.
      .replace('SEED', kind === 'far' ? 'vec2(fieldCell.w, fract(fract(fieldCell.w) * 17.31))' : 'vec2(fieldCell.w, fieldRotation.z)')
      .replace('GROWTH', growth[kind])
      .replace('SNOWFILL', cards ? '1.1' : '1.')
      .replace('SHAPE', shape[cards ? 'tufts' : 'blades'])
      .replace('WIDTH', kind === 'far' ? 'rich * min(.8 + 1.1 * h, h * 2.8) * (1. + .7 * smoothstep(70., 160., distanceToEye))' : 'rich * min(mix(.3 + .55 * h, .42, turf) * wider, h * 3.3)'),
    fragmentShader: grassFragment,
  });
  if (cards) material.onBeforeCompile = cutLeaves;
  return material;
}

// One draw per level of detail and size of square, filled again when the view moves.
const layer = (shape, levels, material) => ({
  shape,
  levels,
  material,
  buckets: levels.map(() => ({ meshes: [], count: 0 })),
});

export function placeGrassland(ctx) {
  return finishSteps(placeGrasslandSteps(ctx));
}

export function* placeGrasslandSteps(ctx) {
  const { route, root } = ctx,
    { land } = route,
    margins = fieldMargins(ctx),
    ground = yield* grassSurfaceSteps(ctx);
  yield* layFarmDrives(ctx, ground);
  ctx.drivingGround = ground;
  const material = grassMaterial(ctx, 'tufts'),
    farMat = grassMaterial(ctx, 'far'),
    bladeMat = grassMaterial(ctx, 'blades'),
    blades = [1, 2].map(span => layer(bladesPerCell(span), [{ distance: 0 }], bladeMat)),
    tufts = [1, 2].map(span => layer(tuftsPerCell(tuftDensity * span * span, .60), tuftTiers, material)),
    farProto = tuftsPerCell(12, .20),
    pasture = layer(farProto, [{ distance: 125 }, { distance: 0 }], farMat);
  const layers = [...blades, ...tufts, pasture];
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
    const clearance = Math.min(rim - 0.3 + 0.66 * smooth(0.34, 0.68, noise(x * 0.55, z * 0.55, 871)), margins.clearance(x, z));
    // Below the ground by as much as the sward rises on the other side, so it
    // ends at the edge itself and not a stride before it.
    if (clearance <= 0 || p.offset > outerWidth + 3)
      return { y, h: Math.max(-0.42, Math.min(0, clearance) * 0.3), shade: 0, wooded: 0, margin: rim, fence, offset: p.offset };
    const shade = ctx.shadeAt(x, z),
      moisture = meadowMoisture(x, z);
    const patch = noise(x * 0.087, z * 0.1, 533),
      sway = noise(x * 0.027 + z * 0.01, z * 0.045, 37);
    const wooded = land.habitat(route.character(p.distance), p.lateral, x, z, shade).cover;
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
    h *= land.sward;
    if (land.bare) h *= 1 - smooth(0.25, 0.75, land.bare(x, z));
    const crop = fieldEdge(land.crop(x, z, rim, wooded), x, z, ctx.baled);
    if (crop.weight > 0) {
      const grown = swardHeight[crop.kind] ?? 0, stand = grown + 0.14 * patch * Math.min(1, grown / 0.5);
      h = THREE.MathUtils.lerp(h, stand * (1 - .42 * crop.cut), crop.weight);
    }
    // Grass gets cut near a parking strip or front garden. Keep the
    // transition wide enough for a blade growing in the neighbouring cell.
    const lawn = margins.lawnDistance(x, z);
    if (lawn < 5) h = THREE.MathUtils.lerp(Math.min(h, .086 + .069 * patch), h, smooth(.93, 4.65, lawn));
    h *= smooth(0, 0.42, clearance) * outerFeather;
    meadowAlbedo(x, z, tint, crop, land.meadow, moisture);
    const spur = land.spur(x, z) * smooth(14, 52, p.offset);
    drained(tint, spur, land.meadow, 1 - crop.weight * .6);
    h *= 1 - .45 * spur * (1 - crop.weight);
    if (h > 0) fieldPigment(crop, tint, moisture, land.height, x, z);
    tint.lerp(woodrush, wooded * .84).multiplyScalar(1 - shade * .15);
    return { y, h, pigment: packPigment(tint), wooded, margin: rim, fence, offset: p.offset };
  }

  function patchGeometry(shape, table) {
    const g = new THREE.InstancedBufferGeometry();
    for (const attr of ['position', 'normal', 'color', 'uv', 'bladeRoot']) if (shape[attr]) g.setAttribute(attr, shape[attr]);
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
    g.setAttribute('fieldRotation', new THREE.InterleavedBufferAttribute(data, 3, 16));
    g.setAttribute('fieldTracks', new THREE.InterleavedBufferAttribute(data, 4, 19));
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
      // The seed is a fraction. Above it, in sixteenths, go the open sky over the
      // square and, where there are no shadow maps, the sun that reaches it.
      const x = cx + row[0] + row[2] / 2, z = cz + row[1] + row[2] / 2, { sample } = ctx.skylight;
      table[at + 3] += Math.round(63 * sample(x, z)) * 16 + Math.round(15 * sample(x, z, 1));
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
      const edge = a.pigment ?? b.pigment ?? c.pigment ?? d.pigment;
      land.crop(x + span * 0.5, z + span * 0.5, (a.margin + d.margin) / 2, (a.wooded + d.wooded) / 2, crop);
      fieldEdge(crop, x + span * .5, z + span * .5);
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
        a.pigment ?? edge, b.pigment ?? edge, c.pigment ?? edge, d.pigment ?? edge,
        0, 0, hash(x, z, 99),
      ]);
      tramlines(crop, groups[span].at(-1), ctx.baled);
    }
    for (let x = cx; x < cx + chunkWidth; x += 2)
      for (let z = cz; z < cz + chunkWidth; z += 2) plant(x, z, 2);
    for (const span of [1, 2]) {
      const rows = groups[span];
      if (!rows.length) continue;
      const { shape } = tufts[span - 1];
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
        const edge = a.pigment ?? b.pigment ?? c.pigment ?? d.pigment;
        const meanOff = (a.offset + b.offset + c.offset + d.offset) * 0.25;
        const hillFlag = smooth(fieldWidth - 14, fieldWidth - 2, meanOff);
        land.crop(x + 2, z + 2, (a.margin + d.margin) / 2, (a.wooded + d.wooded) / 2, crop);
        fieldEdge(crop, x + 2, z + 2);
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
          a.pigment ?? edge, b.pigment ?? edge, c.pigment ?? edge, d.pigment ?? edge,
          0, 0, hillFlag,
        ]);
        tramlines(crop, rows.at(-1), ctx.baled);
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
    farRendered.push({ mesh, span: 4, x: cx + farChunkWidth / 2, z: cz + farChunkWidth / 2 });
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
  const batches = [];
  const batchSize = 1024;
  const nearby = [];
  const tuftLevels = new Uint8Array(tuftTiers.length);
  let fwdX, fwdZ, sinCone, cosCone, pastureRange;

  function makeBatch(shape, mat) {
    const g = patchGeometry(shape, new Float32Array(batchSize * stride));
    g.attributes.fieldCell.data.setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = mat === farMat ? 'Far meadow grass' : 'Meadow grass';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // patches are already culled below
    root.add(mesh);
    batches.push(mesh);
    return mesh;
  }

  function tierAt(distance, levels) {
    let i = 0;
    while (distance < levels[i].distance) i++;
    return i;
  }

  function addToBatch({ shape, levels, material: mat, buckets }, closest, x, z, source, i) {
    const tier = tierAt(closest, levels);
    const lod = levels === tuftTiers ? tuftLevels[tier] : tier;
    const bucket = buckets[lod];
    const batch = (bucket.meshes[Math.floor(bucket.count / batchSize)] ??= makeBatch(shape, mat));
    const row = bucket.count++ % batchSize;
    const g = batch.geometry, target = g.attributes.fieldCell.array;
    const at = row * stride;
    target[at] = x;
    target[at + 1] = z;
    for (let k = 2; k < stride; k++) target[at + k] = source[i + k];
    // Distant patches can change density while reusing the same batch.
    if (row === 0) g.setDrawRange(0, shape.limits[lod]);
    g.instanceCount = row + 1;
    batch.visible = true;
  }

  function updateGrass(camera) {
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
    // A cached cull can lag by five metres and four percent of the
    // quality ramp. All layers have finished fading before their last draw.
    const maxR = ctx.grassRange.value.x + 8 + halfDiag;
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
      // Keep the original per-chunk draw available for the visibility bake.
      const count = cell.shape.limits[tierAt(Math.max(0, closest - 5), tuftTiers)];
      nearby.push(cell);
      cell.mesh.geometry.setDrawRange(0, count);
      cell.mesh.visible = count > 0;
    }
    pastureRange = fillFarTuftLimits(ctx.grassRange.value.y, farProto.count, farProto.limits);
    const maxFarR = pastureRange + 5 + farHalfDiag;
    const maxFarRSq = maxFarR * maxFarR;
    for (const cell of farRendered) {
      const dx = cell.x - cx,
        dz = cell.z - cz;
      const distSq = dx * dx + dz * dz;
      const fwd = dx * fwdX + dz * fwdZ;
      const side = Math.abs(dx * rightX + dz * rightZ);
      const inCone =
        distSq < (farHalfDiag + 10) ** 2 || (fwd + farHalfDiag > 0 && side * cosCone - fwd * sinCone <= farHalfDiag);
      cell.mesh.visible = distSq < maxFarRSq && inCone;
      if (!cell.mesh.visible) continue;
      nearby.push(cell);
      const tier = distSq > (130 + farHalfDiag) ** 2 ? 0 : 1;
      cell.mesh.geometry.setDrawRange(0, farProto.limits[tier]);
    }
  }

  // The visibility bake sees the original 24 m and 72 m chunks. Once it
  // has filtered them, combine the surviving 1, 2 and 4 m patches by
  // blade count. Reuse fixed-size buffers and upload only occupied rows
  // when scenery visibility changes.
  updateGrass.batchVisible = (camera) => {
    const tuftRange = ctx.grassRange.value.x + 3;
    const bladeRange = ctx.plantRange.value.w + 1.5;
    // The shader thins the remaining fractional tier before it drops out.
    fillTuftLevels(tuftRange, tuftLevels);
    for (const { buckets } of layers) for (const bucket of buckets) bucket.count = 0;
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
        const distance = Math.sqrt(dx * dx + dz * dz);
        const closest = Math.max(0, distance - margin);
        if (span === 4) {
          // fieldRotation.z brings the distant cover in earlier on hillsides.
          const inner = 36 - 26 * source[i + 18];
          if (closest >= pastureRange || distance + margin <= inner) continue;
          addToBatch(pasture, closest, x, z, source, i);
          continue;
        }
        if (closest >= tuftRange) continue;
        addToBatch(tufts[span - 1], closest, x, z, source, i);
        if (ctx.plantRange.value.w > 0 && closest < bladeRange) addToBatch(blades[span - 1], closest, x, z, source, i);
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
