// People behind the tape at the start, the finish and the sharp corners. One
// low-polygon figure is posed, dressed and animated in the vertex shader, so a
// whole group is a single draw.
import * as THREE from 'three';
import { makePaceNotes } from '../run.js';
import { applyStageLighting, weather } from './daylight.js';

const BODY = 0, LEFT = 1, RIGHT = 2, HEAD = 3, CAMERA = 4, FLAG = 5, UMBRELLA = 6;
const JACKET = 0, TROUSERS = 1, SKIN = 2, HAIR = 3, SHOE = 4, WHITE = 5, RED = 6, BLUE = 7;
const shoulder = [0.205, 1.42];

function figure(far) {
  const positions = [], roles = [], indices = [];
  // `role` is the moving part, the colour and how far below the elbow a point sits.
  function vertex(x, y, z, part, tint, bend = 0) {
    positions.push(x, y, z);
    roles.push(part, tint, bend);
    return positions.length / 3 - 1;
  }
  // Rings of [y, x, z, half-width, half-depth], from the bottom up.
  function loft(rings, sides, part, tint, bend = () => 0) {
    if (far) sides = Math.max(3, Math.ceil(sides * 0.55));
    const first = positions.length / 3;
    for (const [y, x, z, rx, rz] of rings)
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides;
        vertex(x + Math.cos(a) * rx, y, z + Math.sin(a) * rz, part, tint, bend(y));
      }
    for (let r = 0; r < rings.length - 1; r++)
      for (let i = 0; i < sides; i++) {
        const a = first + r * sides + i, b = first + r * sides + ((i + 1) % sides);
        indices.push(a, a + sides, b, b, a + sides, b + sides);
      }
    for (const [ring, flip] of [[0, 0], [rings.length - 1, 1]]) {
      const centre = vertex(rings[ring][1], rings[ring][0], rings[ring][2], part, tint, bend(rings[ring][0]));
      for (let i = 0; i < sides; i++) {
        const a = first + ring * sides + i, b = first + ring * sides + ((i + 1) % sides);
        indices.push(...(flip ? [centre, b, a] : [centre, a, b]));
      }
    }
  }
  const ball = (y, x, z, rx, ry, rz, from = -1, to = 1) =>
    [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const h = from + (to - from) * t, r = Math.sqrt(Math.max(0.02, 1 - h * h));
      return [y + h * ry, x, z, rx * r, rz * r];
    });

  for (const side of [-1, 1]) {
    loft([[0.07, side * 0.1, -0.01, 0.052, 0.058], [0.3, side * 0.1, -0.015, 0.062, 0.07], [0.5, side * 0.095, 0.01, 0.064, 0.07], [0.92, side * 0.088, 0, 0.088, 0.105]], 7, BODY, TROUSERS);
    loft([[0, side * 0.105, 0.045, 0.05, 0.13], [0.06, side * 0.105, 0.04, 0.052, 0.125], [0.11, side * 0.1, 0, 0.05, 0.07]], 7, BODY, SHOE);
    const arm = side < 0 ? LEFT : RIGHT, x = side * shoulder[0], below = (y) => (y < 1.15 ? 1 : y < 1.17 ? 0.5 : 0);
    loft([[0.9, x, 0, 0.038, 0.04], [1.13, x, 0, 0.047, 0.05], [1.16, x, 0, 0.05, 0.053], [1.4, x, 0, 0.058, 0.062], [1.46, x * 0.94, 0, 0.035, 0.045]], 6, arm, JACKET, below);
    loft(ball(0.845, x, 0.01, 0.036, 0.065, 0.045), 6, arm, SKIN, below);
  }
  loft([[0.83, 0, 0, 0.194, 0.138], [1.0, 0, 0, 0.178, 0.127], [1.2, 0, 0.005, 0.18, 0.125], [1.37, 0, 0, 0.2, 0.125], [1.46, 0, -0.005, 0.165, 0.095], [1.51, 0, -0.005, 0.07, 0.065]], 10, BODY, JACKET);
  loft([[1.48, 0, 0, 0.05, 0.052], [1.57, 0, 0.005, 0.048, 0.05]], 7, HEAD, SKIN);
  loft(ball(1.665, 0, 0.01, 0.076, 0.115, 0.094), 9, HEAD, SKIN);
  loft(ball(1.662, 0, 0.104, 0.013, 0.024, 0.018), 5, HEAD, SKIN);
  loft(ball(1.685, 0, -0.012, 0.086, 0.112, 0.1, -0.35, 1), 9, HEAD, HAIR);
  loft([[1.64, 0, 0.15, 0.065, 0.03], [1.72, 0, 0.15, 0.065, 0.03]], 4, CAMERA, SHOE);
  loft([[1.68, 0, 0.18, 0.035, 0.05], [1.681, 0, 0.18, 0.001, 0.05]], 6, CAMERA, SHOE);
  // The flag and the umbrella stand in the raised right hand.
  loft([[1.9, 0.3, 0.12, 0.009, 0.009], [2.95, 0.3, 0.12, 0.007, 0.007]], 4, FLAG, WHITE);
  const cloth = (u, v) => [0.3 + u * 0.78, 2.93 - v * 0.52, 0.12];
  for (const [tint, corners] of [
    [WHITE, [[0, 0], [1, 0], [1, 0.5], [0.42, 0.5]]],
    [RED, [[0.42, 0.5], [1, 0.5], [1, 1], [0, 1]]],
    [BLUE, [[0, 0], [0.42, 0.5], [0, 1], [0, 0.5]]],
  ]) {
    const n = far ? 3 : 5, first = positions.length / 3;
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const s = i / n, t = j / n, mix = (k) =>
          (corners[0][k] * (1 - s) + corners[1][k] * s) * (1 - t) + (corners[3][k] * (1 - s) + corners[2][k] * s) * t;
        vertex(...cloth(mix(0), mix(1)), FLAG, tint, mix(0));
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = first + j * (n + 1) + i;
        indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
      }
  }
  loft([[1.2, 0.16, 0.17, 0.008, 0.008], [2.12, 0.1, 0.1, 0.008, 0.008]], 4, UMBRELLA, SHOE);
  loft([[1.86, 0.1, 0.08, 0.56, 0.56], [1.99, 0.1, 0.08, 0.4, 0.4], [2.07, 0.1, 0.08, 0.2, 0.2], [2.1, 0.1, 0.08, 0.02, 0.02]], 8, UMBRELLA, HAIR);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('role', new THREE.Float32BufferAttribute(roles, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// `look`: skin tone, pose (0 watching, 1 clapping, 2 arms up, 3 taking photos),
// phase, and what is carried (1 a flag, 2 an umbrella when it rains).
const deform = `
  attribute vec3 role, jacket, trousers, hair;
  attribute vec4 look;
  attribute float daylight;
  uniform float uTime, uRain;
  uniform vec4 uCar;
  varying vec3 vDress, vSpot;
  varying vec4 vWho;
  vec3 turnX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
  vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x); }
  vec3 turnZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
  void pose(inout vec3 p, inout vec3 n) {
    vec3 foot = instanceMatrix[3].xyz;
    vec3 toCar = uCar.xyz - foot;
    float away = length(toCar.xz), beat = uTime * (7. + look.z) + look.z * 6.28;
    vec3 ahead = transpose(mat3(instanceMatrix)) * toCar;
    float thrill = smoothstep(62., 16., away) * smoothstep(.04, .2, uCar.w);
    bool sheltering = look.w > 1.5 && uRain > .01;
    int part = int(role.x + .5);
    float kind = look.y;
    if (part == 1 || part == 2) {
      float side = part == 1 ? -1. : 1.;
      float lift = -.12, spread = side * .09, elbow = -.25, inward = 0.;
      if (kind > 2.5) { lift = mix(-.45, -1.25, thrill); elbow = mix(-1.5, -1.75, thrill); inward = .45; }
      else if (kind > 1.5) { lift = mix(-.15, -2.75 + .22 * sin(beat), thrill); spread = side * mix(.1, -.38, thrill); elbow = mix(-.3, -.35, thrill); }
      else if (kind > .5) { lift = mix(-.2, -.95, thrill); elbow = mix(-.5, -.85, thrill); inward = thrill * (.34 + .12 * sin(beat * 1.7)); }
      if (look.w > .5 && look.w < 1.5 && part == 2) { lift = -2.75 + .12 * sin(beat * .5); spread = -.16; elbow = -.2; }
      if (sheltering && part == 2) { lift = -.55; spread = -.12; elbow = -1.6; }
      vec3 pivot = vec3(side * ${shoulder[0]}, ${shoulder[1]}, 0.), joint = vec3(pivot.x, 1.15, 0.);
      if (role.z > .25) { p = joint + turnX(p - joint, elbow * role.z); n = turnX(n, elbow * role.z); }
      p = pivot + turnZ(turnX(p - pivot, lift), spread);
      n = turnZ(turnX(n, lift), spread);
      p.x -= side * inward * max(p.z, 0.);
    } else if (part == 3) {
      float gaze = clamp(atan(ahead.x, ahead.z), -1.15, 1.15) * smoothstep(120., 60., away);
      p.xz = turnY(p, gaze).xz;
      n = turnY(n, gaze);
    } else if (part == 4) {
      p = kind > 2.5 ? mix(p - vec3(0., .4, 0.), p, thrill) : vec3(0., 1., 0.);
    } else if (part == 5) {
      if (look.w < .5 || look.w > 1.5) p = vec3(0., 1., 0.);
      else {
        float wave = sin(role.z * 7. - uTime * 8. + look.z * 9.) * role.z * .11;
        p.z += wave;
        p.y += wave * .3 - role.z * role.z * .07;
        p.x += .07 * sin(beat * .5);
      }
    } else if (part == 6 && !sheltering) p = vec3(0., 1., 0.);
    // Shift the weight, bounce when the car comes, and step back from a wide one.
    p.x += .022 * sin(uTime * .9 + look.z * 20.) * p.y;
    p.y += thrill * step(1.5, kind) * step(kind, 2.5) * .07 * abs(sin(beat));
    float room = max(0., 4.6 - away);
    vec3 retreat = vec3(-toCar.xz / max(away, .3), 0.).xzy * min(room, 2.6);
    p += transpose(mat3(instanceMatrix)) * retreat;
  }`;

// Faces, seams and prints are painted on by where a point sits on the body.
const dress = `
  {
    vec3 at = vSpot;
    int part = int(vWho.x + .5), dye = int(vWho.y + .5);
    float who = fract(vWho.z * 7.31), front = step(0., at.z);
    float soft = clamp(length(fwidth(at)) * 1.2, .0015, .05);
    #define BAND(v, middle, half_) (1. - smoothstep(half_ - soft * .5, half_ + soft * .5, abs(v - (middle))))
    if (dye == 0) {
      bool steward = vDress.r > vDress.g * 8. && vDress.r > .35;
      float folds = sin(at.y * 41. + sin(at.x * 17. + who * 9.) * 1.8) * sin(at.x * 13. + at.z * 9. + who * 20.);
      diffuseColor.rgb *= 1. + .11 * folds;
      if (steward) {
        float tape = max(BAND(at.y, 1.04, .024), BAND(at.y, 1.24, .024));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .64, .6) * length(vDress), tape);
      } else if (who < .3) {
        diffuseColor.rgb = mix(diffuseColor.rgb, vDress.bgr * .8 + .12 * length(vDress), BAND(at.y, 1.27, .045));
      } else if (who < .5) {
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .38, step(1.24, at.y));
      }
      if (part == 0) {
        diffuseColor.rgb *= 1. - .6 * BAND(at.x, 0., .006) * front;
        diffuseColor.rgb *= 1. - .35 * max(BAND(at.y, .85, .02), step(1.455, at.y));
        diffuseColor.rgb *= 1. - .45 * front * BAND(abs(at.x) - (at.y - 1.) * .3, .115, .005) * step(.93, at.y) * step(at.y, 1.06);
      } else diffuseColor.rgb *= 1. - .4 * BAND(at.y, .915, .012);
    } else if (dye == 1) {
      diffuseColor.rgb *= 1. + .13 * sin(at.y * 47. + at.x * 23. + who * 12.) * smoothstep(.75, .25, abs(at.y - .5));
    } else if (dye == 2 && part == 3) {
      vec2 face = vec2(abs(at.x), at.y);
      float ahead = smoothstep(.03, .06, at.z);
      float eye = 1. - smoothstep(.75, 1.25, length((face - vec2(.031, 1.686)) / vec2(.0125, .0085)));
      float brow = BAND(face.y, 1.708 - face.x * .06, .0045) * BAND(face.x, .031, .016);
      float mouth = BAND(face.y, 1.619 + face.x * face.x * 5., .0042) * BAND(face.x, 0., .021);
      float beard = step(.72, who) * smoothstep(1.648, 1.63, face.y) * (1. - .7 * mouth) * step(1.56, face.y);
      diffuseColor.rgb *= 1. - .2 * smoothstep(1.6, 1.56, face.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.3, .23, .2), beard * .8);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .022, .02), ahead * max(eye, brow * .75));
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.62, .3, .28), ahead * mouth);
    } else if (dye == 3 && part == 3) {
      // Bright heads wear knitted hats, with a turned-up brim.
      diffuseColor.rgb *= .88 + .16 * sin(at.y * 420. * step(at.y, 1.68) + atan(at.x, at.z) * 46.);
      diffuseColor.rgb *= mix(1., .72, BAND(at.y, 1.66, .016));
    }
  }`;

function crowdMaterial(caps, uniforms) {
  const material = new THREE[caps.advanced ? 'MeshStandardMaterial' : 'MeshLambertMaterial']({ side: THREE.DoubleSide });
  if (caps.advanced) material.roughness = 0.86;
  material.name = 'Spectators';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 posed = position;
        pose(posed, objectNormal);
        int dye = int(role.y + .5);
        vDress = dye == 0 ? jacket : dye == 1 ? trousers : dye == 2 ? mix(vec3(.60, .40, .31), vec3(.26, .13, .08), look.x)
          : dye == 3 ? hair : dye == 4 ? vec3(.035) : dye == 5 ? vec3(.72) : dye == 6 ? vec3(.55, .03, .03) : vec3(.03, .09, .32);
        vSpot = position;
        vWho = vec4(role.xy, look.z, look.y);
        // Feet and shaded banks see less of the sky.
        vDress *= daylight * mix(.62, 1., smoothstep(0., 1.1, position.y));`)
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n#define STAGE_PEOPLE\nvarying vec3 vDress, vSpot; varying vec4 vWho;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vDress;' + dress);
  };
  material.customProgramCacheKey = () => 'rally-crowd-v2';
  return material;
}

function crowdDepth(uniforms) {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform)
      .replace('#include <begin_vertex>', 'vec3 transformed = position, unused = vec3(0.);\npose(transformed, unused);\nvDress = vSpot = vec3(0.);\nvWho = vec4(0.);');
  };
  material.customProgramCacheKey = () => 'rally-crowd-depth-v2';
  return material;
}

const jackets = [0x8f2f2a, 0x2c4a75, 0xb98d35, 0x3c5c45, 0x23272e, 0xc9c5b8, 0x54415f, 0xa85a2e, 0x4a7078, 0x6a3a34, 0x4a4f3a, 0x93a5b2, 0x35373d, 0x66604f];
const lowers = [0x26324a, 0x1d1f24, 0x5a4a36, 0x3c4652, 0x6f6a5c, 0x2c3a2f];
const hairs = [0x20150e, 0x3d2616, 0x6d4a26, 0xa58350, 0x15151a, 0xb8b4ac, 0xb3261e, 0x1f4e8c, 0xe8e4da];
const vest = 0xff5a0a;

// Where to stand: [middle of the group, half-length, sides].
function zones(route) {
  const list = [[15, 24, [-1, 1]], [route.length - 16, 26, [-1, 1]]];
  for (const jump of route.jumps) list.push([jump.distance + 14, 20, [-1, 1]]);
  for (const note of makePaceNotes(route)) {
    if (note.label !== 'Hairpin' && note.label !== 'Tight') continue;
    const inside = note.right ? 1 : -1;
    list.push([note.distance + 8, 9, [inside]], [note.end - 6, 13, [-inside, inside]]);
  }
  return list.filter(([d], i) => list.findIndex(([other]) => Math.abs(other - d) < 34) === i);
}

export function* gatherCrowd(c) {
  const { route, random, caps } = c;
  const group = new THREE.Group();
  group.name = 'Spectators';
  const uniforms = { uTime: c.windTime, uRain: weather.rain, uCar: c.carWake };
  const material = crowdMaterial(caps, uniforms), depth = crowdDepth(uniforms);
  const shape = figure(false), farShape = figure(true);
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color(), place = new THREE.Vector3(), size = new THREE.Vector3();
  const pick = (list) => list[Math.floor(random() * list.length)];
  const owned = [depth, shape, farShape];
  const flashes = [], tape = { positions: [], uvs: [], indices: [], points: [] };

  // Clear, fairly level ground with a view of the road.
  function stand(d, side, off) {
    const road = route.sample(d), a = c.at(d, side * (road.width / 2 + off));
    const rise = a.y - road.y;
    if (rise < -0.75 || rise > 3.4 || !c.free(a.x, a.z, 0.3)) return null;
    const lean = Math.abs(c.at(d, side * (road.width / 2 + off + 0.5)).y - a.y);
    if (lean > 0.42) return null;
    // Trunks and stones are listed in the order they were built, across the whole stage.
    if (c.route.obstacles.some((o) => (o.x - a.x) ** 2 + (o.z - a.z) ** 2 < (o.radius + 0.55) ** 2)) return null;
    // A hairpin can bring another piece of the road close by.
    const nearest = route.project(a.x, a.z);
    if (nearest.offset < nearest.width / 2 + 2.6) return null;
    return a;
  }
  function tapeLine(d0, d1, side) {
    let last = null;
    for (let d = d0; d <= d1; d += 2) {
      const road = route.sample(d), a = stand(d, side, 2.75);
      if (!a) {
        last = null;
        continue;
      }
      const base = tape.positions.length / 3, low = a.y + 0.82, sag = Math.round((d - d0) / 2) % 2 ? 0.05 : 0;
      tape.positions.push(a.x, low - sag, a.z, a.x, low + 0.075 - sag, a.z);
      tape.uvs.push(d / 0.9, 0, d / 0.9, 0);
      if (last !== null) tape.indices.push(last, base, last + 1, last + 1, base, base + 1);
      last = base;
      tape.points.push({ x: a.x, y: a.y, z: a.z, base, post: sag ? null : base + 2 });
      if (sag) continue;
      const post = tape.positions.length / 3;
      for (const y of [-0.1, 0.92])
        for (const [dx, dz] of [[-0.02, -0.02], [0.02, -0.02], [0, 0.025]]) {
          tape.positions.push(a.x + dx, a.y + y, a.z + dz);
          tape.uvs.push(0.25, 1);
        }
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        tape.indices.push(post + i, post + i + 3, post + j, post + j, post + i + 3, post + j + 3);
      }
    }
  }

  for (const [middle, half, sides] of zones(route)) {
    yield;
    const people = [];
    for (const side of sides) {
      const from = Math.max(1, middle - half), to = Math.min(route.length - 1, middle + half);
      let marshal = false;
      tapeLine(from, to, side);
      for (let d = from; d < to; d += (caps.software ? 2.6 : 1.15) + random() * 0.9)
        for (const row of [0, 1]) {
          if (random() < (row ? 0.55 : 0.22)) continue;
          const at = d + row * 0.5, a = stand(at, side, 3.35 + row * 1.15 + random() * 0.5);
          if (!a) continue;
          const steward = !marshal && !row;
          marshal ||= steward;
          people.push({ a, d: at, side, steward });
        }
    }
    if (!people.length) continue;
    const n = people.length, near = shape.clone(), far = farShape.clone();
    const mesh = new THREE.InstancedMesh(near, material, n);
    const data = { jacket: new Float32Array(n * 3), trousers: new Float32Array(n * 3), hair: new Float32Array(n * 3), look: new Float32Array(n * 4), daylight: new Float32Array(n) };
    people.forEach(({ a, d, side, steward }, i) => {
      const road = route.sample(d), tall = 0.9 + random() * 0.17, child = !steward && random() < 0.08 ? 0.72 : 1;
      // Everyone faces the lane, turned a little towards the arriving cars.
      const facing = Math.atan2(road.x - a.x, road.z - a.z) + (random() - 0.5) * 0.7;
      matrix.compose(place.set(a.x, a.y - 0.02, a.z), turn.setFromAxisAngle(up, facing), size.setScalar(tall * child));
      mesh.setMatrixAt(i, matrix);
      const carried = random(), mood = random();
      color.set(steward ? vest : pick(jackets)).toArray(data.jacket, i * 3);
      color.set(pick(lowers)).toArray(data.trousers, i * 3);
      color.set(pick(hairs)).toArray(data.hair, i * 3);
      const pose = steward ? 0 : mood < 0.24 ? 0 : mood < 0.5 ? 1 : mood < 0.8 ? 2 : 3;
      data.look.set([random() ** 3, pose, random(), steward ? 0 : carried < 0.09 ? 1 : carried > 0.55 ? 2 : 0], i * 4);
      data.daylight[i] = 0.5 + 0.5 * c.skylight.sample(a.x, a.z);
      if (pose > 0) flashes.push(a.x + Math.sin(facing) * 0.25, a.y + 1.6 * tall * child, a.z + Math.cos(facing) * 0.25, random());
    });
    for (const [name, values] of Object.entries(data)) {
      const attribute = new THREE.InstancedBufferAttribute(values, values.length / n);
      near.setAttribute(name, attribute);
      far.setAttribute(name, attribute);
    }
    mesh.userData = { near, far };
    owned.push(near, far);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += 2.5;
    group.add(mesh);
  }

  const line = new THREE.BufferGeometry();
  line.setAttribute('position', new THREE.Float32BufferAttribute(tape.positions, 3));
  line.setAttribute('uv', new THREE.Float32BufferAttribute(tape.uvs, 2));
  line.setIndex(tape.indices);
  line.computeVertexNormals();
  const stripes = c.ownTexture(new THREE.DataTexture(new Uint8Array([200, 24, 20, 255, 236, 232, 222, 255]), 2, 1));
  stripes.colorSpace = THREE.SRGBColorSpace;
  stripes.wrapS = THREE.RepeatWrapping;
  stripes.needsUpdate = true;
  const tapes = new THREE.Mesh(line, new THREE[caps.advanced ? 'MeshStandardMaterial' : 'MeshLambertMaterial']({ map: stripes, side: THREE.DoubleSide }));
  tapes.name = 'Barrier tape';
  tapes.receiveShadow = true;
  group.add(tapes);
  // The car carries the tape off its posts. Each point drops with the post under it.
  const standing = line.attributes.position.array.slice();
  for (const { x, y, z, base, post } of tape.points) {
    const { position } = line.attributes, loose = [base, base + 1];
    if (post !== null) loose.push(post + 3, post + 4, post + 5);
    c.route.obstacles.push({
      x, z, radius: 0.1, mass: 1.5,
      fall(t, dx, dz) {
        for (const i of loose) {
          const [ax, ay, az] = standing.subarray(i * 3, i * 3 + 3);
          const height = ay - y, swing = t * Math.PI / 2;
          position.setXYZ(i, ax + dx * height * Math.sin(swing), y + 0.03 + height * Math.cos(swing), az + dz * height * Math.sin(swing));
        }
        position.needsUpdate = true;
      },
    });
  }

  // Camera flashes after dark.
  const sparks = new THREE.BufferGeometry();
  sparks.setAttribute('position', new THREE.Float32BufferAttribute(flashes.filter((_, i) => i % 4 < 3), 3));
  sparks.setAttribute('phase', new THREE.Float32BufferAttribute(flashes.filter((_, i) => i % 4 === 3), 1));
  const flash = new THREE.Points(sparks, new THREE.ShaderMaterial({
    uniforms: { uTime: c.windTime, uCar: c.carWake },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `attribute float phase;
      uniform float uTime;
      uniform vec4 uCar;
      varying float vGlow;
      float hash(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        float near = smoothstep(75., 20., distance(position.xz, uCar.xz)) * smoothstep(.04, .2, uCar.w);
        float t = uTime * 1.6 + phase * 40., tick = floor(t);
        float fires = step(hash(tick * 1.31 + phase * 91.), .34 * near);
        vGlow = fires * exp(-fract(t) * 11.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_PointSize = vGlow > .02 ? clamp(900. / gl_Position.w, 5., 90.) * sqrt(vGlow) : 0.;
        if (vGlow <= .02) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: `varying float vGlow;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float r = length(p), core = exp(-r * r * 26.) * 9. + exp(-r * 5.) * .8 * (1. - r);
        gl_FragColor = vec4(vec3(.86, .93, 1.) * max(core, 0.) * vGlow, 1.);
      }`,
  }));
  flash.name = 'Camera flashes';
  flash.frustumCulled = false;
  group.add(flash);
  applyStageLighting(group);

  // How loud the nearest spectators are at the camera, and on which side.
  const heard = { crowd: 0, crowdSide: 0 };
  return {
    group,
    // What a walk over the scene would not find to dispose of.
    owned,
    heard,
    update({ position: { x, z }, matrixWorld: { elements } }, detail) {
      heard.crowd = 0;
      flash.visible = weather.lamps.value.z > 0.5;
      const reach = detail === 2 ? 110 : detail === 1 ? 170 : 260;
      for (const mesh of group.children)
        if (mesh.isInstancedMesh) {
          const { center, radius } = mesh.boundingSphere;
          const dx = center.x - x, dz = center.z - z, away = Math.max(0, Math.hypot(dx, dz) - radius * 0.6);
          mesh.visible = away < reach;
          mesh.geometry = away < 30 && detail === 0 ? mesh.userData.near : mesh.userData.far;
          const loud = Math.max(0, 1 - away / 85) ** 2;
          if (loud > heard.crowd) {
            heard.crowd = loud;
            heard.crowdSide = (dx * elements[0] + dz * elements[2]) / (Math.hypot(dx, dz) + 8);
          }
        }
    },
  };
}
