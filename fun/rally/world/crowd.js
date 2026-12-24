// People behind the tape at the start, the finish and the sharp corners. One
// low-polygon figure is posed, dressed and animated in the vertex shader, so a
// whole group is a single draw.
import * as THREE from 'three';
import { makePaceNotes } from '../run.js';
import { applyStageLighting, weather } from './daylight.js';

const BODY = 0, LEFT = 1, RIGHT = 2, HEAD = 3, CAMERA = 4, FLAG = 5, UMBRELLA = 6, WORN = 7;
const JACKET = 0, TROUSERS = 1, SKIN = 2, HAIR = 3, SHOE = 4, WHITE = 5, RED = 6, BLUE = 7;
const shoulder = [0.186, 1.41];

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
    loft([[0.055, side * 0.104, -0.005, 0.068, 0.082], [0.12, side * 0.103, -0.01, 0.064, 0.077], [0.31, side * 0.101, -0.022, 0.069, 0.079], [0.47, side * 0.098, 0.006, 0.066, 0.073],
      [0.53, side * 0.097, 0.012, 0.07, 0.077], [0.7, side * 0.093, 0.004, 0.083, 0.096], [0.88, side * 0.088, -0.005, 0.095, 0.118]], 10, BODY, TROUSERS);
    loft([[0, side * 0.108, 0.042, 0.05, 0.133], [0.028, side * 0.108, 0.042, 0.053, 0.137], [0.06, side * 0.107, 0.034, 0.05, 0.12], [0.09, side * 0.104, 0.008, 0.048, 0.085], [0.14, side * 0.102, -0.015, 0.05, 0.056]], 9, BODY, SHOE);
    const arm = side < 0 ? LEFT : RIGHT, x = side * shoulder[0], below = (y) => (y < 1.14 ? 1 : y < 1.18 ? 0.5 : 0);
    loft([[0.905, x, 0.004, 0.04, 0.044], [0.93, x, 0.002, 0.046, 0.05], [1.05, x, 0, 0.05, 0.054], [1.12, x, 0, 0.055, 0.058], [1.16, x, 0, 0.056, 0.06], [1.2, x, 0, 0.055, 0.06], [1.33, x * 0.99, 0, 0.06, 0.068],
      [1.39, x * 0.95, -0.002, 0.058, 0.068], [1.43, x * 0.86, -0.004, 0.049, 0.06], [1.455, x * 0.7, -0.006, 0.034, 0.045]], 9, arm, JACKET, below);
    loft([[0.755, x * 0.99, 0.014, 0.008, 0.016], [0.785, x, 0.013, 0.015, 0.032], [0.82, x, 0.01, 0.018, 0.041], [0.86, x, 0.006, 0.02, 0.04], [0.91, x, 0.002, 0.022, 0.028]], 7, arm, SKIN, below);
    loft([[0.8, x * 0.985, 0.056, 0.008, 0.009], [0.835, x * 0.985, 0.049, 0.011, 0.013], [0.87, x, 0.028, 0.012, 0.016]], 5, arm, SKIN, below);
    loft(ball(1.658, side * 0.077, -0.004, 0.011, 0.03, 0.02), 6, HEAD, SKIN);
  }
  loft([[0.79, 0, 0, 0.19, 0.146], [0.81, 0, 0, 0.196, 0.152], [0.9, 0, 0, 0.188, 0.144], [1.02, 0, 0.004, 0.177, 0.134], [1.14, 0, 0.008, 0.183, 0.138], [1.27, 0, 0.008, 0.192, 0.141], [1.36, 0, 0.002, 0.197, 0.13],
    [1.41, 0, -0.004, 0.187, 0.114], [1.445, 0, -0.008, 0.156, 0.096], [1.472, 0, -0.01, 0.115, 0.084], [1.495, 0, -0.008, 0.084, 0.074], [1.545, 0, -0.004, 0.076, 0.073], [1.55, 0, -0.004, 0.06, 0.058]], 14, BODY, JACKET);
  loft([[1.48, 0, -0.004, 0.052, 0.054], [1.59, 0, 0, 0.05, 0.054]], 8, HEAD, SKIN);
  loft([[1.548, 0, 0.042, 0.022, 0.028], [1.562, 0, 0.034, 0.042, 0.052], [1.595, 0, 0.018, 0.06, 0.074], [1.635, 0, 0.01, 0.069, 0.086], [1.675, 0, 0.006, 0.073, 0.091], [1.715, 0, 0.002, 0.0735, 0.091], [1.752, 0, -0.004, 0.06, 0.076], [1.774, 0, -0.008, 0.03, 0.04]], 12, HEAD, SKIN);
  loft([[1.628, 0, 0.094, 0.013, 0.01], [1.638, 0, 0.099, 0.0155, 0.018], [1.66, 0, 0.096, 0.01, 0.014], [1.69, 0, 0.09, 0.006, 0.008]], 6, HEAD, SKIN);
  loft([[1.6, 0, -0.045, 0.05, 0.045], [1.64, 0, -0.03, 0.074, 0.074], [1.69, 0, -0.018, 0.0815, 0.087], [1.725, 0, -0.018, 0.0815, 0.088], [1.758, 0, -0.014, 0.071, 0.084], [1.784, 0, -0.014, 0.044, 0.056], [1.793, 0, -0.012, 0.015, 0.02]], 12, HEAD, HAIR);
  // The peak of a cap, long hair, a hood on the back and a rucksack. Most
  // people wear one or two of them.
  loft([[1.712, 0, 0.1, 0.06, 0.062], [1.72, 0, 0.098, 0.064, 0.068], [1.728, 0, 0.09, 0.064, 0.064]], 9, WORN, HAIR, () => 1);
  loft([[1.4, 0, -0.105, 0.062, 0.022], [1.47, 0, -0.092, 0.08, 0.04], [1.56, 0, -0.06, 0.084, 0.056], [1.66, 0, -0.03, 0.086, 0.078], [1.72, 0, -0.022, 0.082, 0.086]], 10, WORN, HAIR, () => 2);
  loft([[1.36, 0, -0.142, 0.05, 0.02], [1.4, 0, -0.146, 0.1, 0.042], [1.45, 0, -0.128, 0.118, 0.058], [1.5, 0, -0.095, 0.104, 0.062], [1.53, 0, -0.07, 0.07, 0.045]], 10, WORN, JACKET, () => 3);
  loft([[0.98, 0, -0.21, 0.1, 0.05], [1.0, 0, -0.215, 0.135, 0.078], [1.2, 0, -0.215, 0.14, 0.085], [1.38, 0, -0.2, 0.128, 0.07], [1.43, 0, -0.18, 0.08, 0.04]], 10, WORN, TROUSERS, () => 4);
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
// phase, and what is carried (1 a flag, 2 an umbrella when it rains) plus a
// quarter for a hat.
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
    float kind = look.y, gaze = clamp(atan(ahead.x, ahead.z), -1.15, 1.15) * smoothstep(120., 60., away);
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
    } else if (part == 0 && p.y < .86) {
      // Nobody stands with the feet together and level.
      float leg = sign(p.x), drop = .86 - p.y;
      p.x += leg * drop * .13 * fract(look.z * 3.7);
      p.z += leg * drop * .22 * (fract(look.z * 5.3) - .5);
    } else if (part == 3) {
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
    else if (part == 7) {
      float who = fract(look.z * 7.31);
      bool hat = fract(look.w) > .1, worn = role.z < 1.5 ? hat && who > .4 : role.z < 2.5 ? !hat && who < .4 : role.z < 3.5 ? who > .28 && who < .8 : who > .86;
      if (!worn) p = vec3(0., 1.2, 0.);
      else if (role.z < 2.5) { p.xz = turnY(p, gaze).xz; n = turnY(n, gaze); }
    }
    // Shift the weight, bounce when the car comes, and step back from a wide one.
    p.x += .022 * sin(uTime * .9 + look.z * 20.) * p.y;
    p.y += thrill * step(1.5, kind) * step(kind, 2.5) * .07 * abs(sin(beat));
    float room = max(0., 4.6 - away);
    vec3 retreat = vec3(-toCar.xz / max(away, .3), 0.).xzy * min(room, 2.6);
    p += transpose(mat3(instanceMatrix)) * retreat;
  }`;

// Faces, seams and prints are painted on by where a point sits on the body.
const dress = `
  vec3 at = vSpot;
  int part = int(vWho.x + .5), dye = int(vWho.y + .5);
  float who = fract(vWho.z * 7.31), cloth = 0.;
  {
    float front = step(0., at.z), soft = clamp(length(fwidth(at)) * 1.2, .0015, .05);
    #define BAND(v, middle, half_) (1. - smoothstep(half_ - soft * .5, half_ + soft * .5, abs(v - (middle))))
    if (dye < 2) {
      // Cloth bunches at the elbows, the waist, the knees and over the shoes.
      vec3 fold = at * vec3(8., 24., 8.) + vec3(0., 13. * at.x * sin(who * 40.) + 9. * at.z, who * 50.);
      float loose = part == 1 || part == 2 ? .45 + smoothstep(.16, .02, abs(at.y - 1.14))
        : dye == 0 ? .35 + smoothstep(.3, .05, abs(at.y - .98)) : .3 + smoothstep(.16, .03, abs(at.y - .49)) + smoothstep(.2, .06, at.y);
      float ridge = 1. - abs(2. * lump(fold) - 1.), crease = 1. - abs(2. * lump(fold * 2.3 + 7.) - 1.);
      cloth = (ridge * ridge * .010 + crease * crease * .0035) * loose;
      diffuseColor.rgb *= .84 + .3 * min(1., ridge * ridge * loose + .35);
    }
    if (dye == 0) {
      bool steward = vDress.r > vDress.g * 8. && vDress.r > .35;
      if (steward) {
        float tape = max(BAND(at.y, 1.04, .024), BAND(at.y, 1.24, .024));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .64, .6) * length(vDress), tape);
      } else if (who < .22) {
        diffuseColor.rgb = mix(diffuseColor.rgb, vDress.bgr * .8 + .12 * length(vDress), BAND(at.y, 1.27, .045));
      } else if (who < .42) {
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .38, step(1.24, at.y));
      } else if (who > .9) {
        // Quilted jackets.
        float quilt = abs(fract(at.y * 13.) - .5);
        cloth += .012 * sqrt(1. - 4. * (.5 - quilt) * (.5 - quilt));
      }
      if (part == 0) {
        float zip = BAND(at.x, 0., .006) * front, pocket = front * BAND(abs(at.x) - (at.y - 1.) * .3, .115, .005) * step(.93, at.y) * step(at.y, 1.06);
        diffuseColor.rgb *= 1. - .55 * zip - .4 * pocket;
        diffuseColor.rgb *= 1. - .3 * BAND(at.y, .825, .006);
        cloth -= .006 * (zip + pocket + BAND(at.y, .825, .006));
      } else diffuseColor.rgb *= 1. - .35 * BAND(at.y, .935, .008);
    } else if (dye == 1) {
      float seam = BAND(at.z, 0., .004);
      diffuseColor.rgb *= 1. - .25 * seam;
      // Worn paler over the thighs and the knees.
      diffuseColor.rgb *= 1. + .3 * front * smoothstep(.35, .55, at.y) * smoothstep(.95, .6, at.y);
    } else if (dye == 2 && part == 3) {
      vec2 face = vec2(abs(at.x), at.y);
      float ahead = smoothstep(.04, .07, at.z);
      float socket = 1. - smoothstep(.4, 1.5, length((face - vec2(.031, 1.688)) / vec2(.02, .013)));
      float eye = 1. - smoothstep(.6, 1.3, length((face - vec2(.031, 1.685)) / vec2(.0115, .0055)));
      float brow = BAND(face.y, 1.706 - face.x * .08, .0045) * BAND(face.x, .031, .017);
      float mouth = BAND(face.y, 1.613 + face.x * face.x * 4., .0045) * BAND(face.x, 0., .022);
      float beard = step(.72, who) * smoothstep(1.645, 1.625, face.y) * (1. - .7 * mouth) * step(1.55, face.y);
      float glasses = step(.42, who) * step(who, .6) * (1. - smoothstep(.85, 1.15, length((face - vec2(.032, 1.684)) / vec2(.024, .017)))) * step(.05, at.z);
      vec3 blush = diffuseColor.rgb * vec3(1.03, .89, .87);
      diffuseColor.rgb = mix(diffuseColor.rgb, blush, ahead * smoothstep(.03, .01, length(face - vec2(.042, 1.648))));
      diffuseColor.rgb *= 1. - .3 * smoothstep(1.6, 1.55, face.y) - .22 * ahead * smoothstep(.02, .006, length(face - vec2(.006, 1.625)));
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.34, .27, .24), beard * .75);
      diffuseColor.rgb *= 1. - ahead * socket * .38;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .022, .02), ahead * max(eye * .8, brow * .55));
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.72, .42, .4), ahead * mouth * .85);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), glasses);
    } else if (dye == 3 && part != 6) {
      float turn = atan(at.x, at.z), strand = lump(vec3(turn * 26., at.y * 14., who * 9.));
      diffuseColor.rgb *= .72 + .5 * strand;
      cloth = .003 * strand;
      // A knitted hat with a turned-up brim, or a cap where the peak is worn.
      if (vWho.w > .5 && part == 3) {
        float edge = 1.715 - .035 * smoothstep(.02, -.07, at.z), brim = BAND(at.y, edge + .012, .012) * step(who, .4);
        float knit = sin(turn * 58.) * step(who, .4);
        diffuseColor.rgb = at.y < edge ? vec3(.045, .028, .018) * (.6 + strand) : vDress * (.92 + .1 * knit - .2 * brim);
        cloth = .0012 * knit + .004 * brim;
      }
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
        vDress = dye == 0 ? jacket : dye == 1 ? trousers : dye == 2 ? mix(vec3(.44, .265, .19), vec3(.20, .10, .062), look.x)
          : dye == 3 ? hair : dye == 4 ? vec3(.035) : dye == 5 ? vec3(.72) : dye == 6 ? vec3(.55, .03, .03) : vec3(.03, .09, .32);
        vSpot = position;
        vWho = vec4(role.xy, look.z, step(.1, fract(look.w)));
        // Feet and shaded banks see less of the sky.
        vDress *= daylight * mix(.62, 1., smoothstep(0., 1.1, position.y));`)
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #define STAGE_PEOPLE
        varying vec3 vDress, vSpot;
        varying vec4 vWho;
        float grain(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float lump(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          f = f * f * (3. - 2. * f);
          vec2 o = vec2(1., 0.);
          return mix(mix(mix(grain(i), grain(i + o.xyy), f.x), mix(grain(i + o.yxy), grain(i + o.xxy), f.x), f.y),
            mix(mix(grain(i + o.yyx), grain(i + o.xyx), f.x), mix(grain(i + o.yxx), grain(i + o.xxx), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vDress;' + dress)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition), across = cross(dy, normal), along = cross(normal, dx);
          float det = dot(dx, across);
          vec3 slope = (dFdx(cloth) * across + dFdy(cloth) * along) * sign(det) / max(1e-9, abs(det));
          normal = normalize(normal - slope * smoothstep(34., 12., vViewPosition.z));
        }`)
  };
  material.customProgramCacheKey = () => 'rally-crowd-v3';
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
  material.customProgramCacheKey = () => 'rally-crowd-depth-v3';
  return material;
}

const jackets = [0x8f2f2a, 0x2c4a75, 0xb98d35, 0x3c5c45, 0x23272e, 0xc9c5b8, 0x4b4552, 0xa85a2e, 0x4a676c, 0x6a3a34, 0x4a4f3a, 0x93a5b2, 0x35373d, 0x66604f];
const lowers = [0x26324a, 0x1d1f24, 0x5a4a36, 0x3c4652, 0x6f6a5c, 0x2c3a2f];
const hairs = [0x20150e, 0x3d2616, 0x6d4a26, 0x9a7a4c, 0x15151a, 0x8f8b84];
const hats = [0x752c27, 0x2f4259, 0xb4afa4, 0x23262b, 0x4d5138, 0x96703a];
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
      const hat = random() < 0.42;
      color.set(pick(hat ? hats : hairs)).toArray(data.hair, i * 3);
      const pose = steward ? 0 : mood < 0.24 ? 0 : mood < 0.5 ? 1 : mood < 0.8 ? 2 : 3;
      data.look.set([random() ** 3, pose, random(), (steward ? 0 : carried < 0.09 ? 1 : carried > 0.55 ? 2 : 0) + (hat ? 0.25 : 0)], i * 4);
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
