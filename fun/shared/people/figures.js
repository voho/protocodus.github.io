// The people of every game here: spectators at a rally stage, by a bob run and
// on a ski slope. The bodies, faces and clothes come from Blender
// (tools/people.py). They are posed, coloured and animated in the shaders, so
// all of a group who wear the same cut are a single draw.
//
// What they watch is `uCar`: where it is, and in w how fast it goes (0 to 1).
// A car, a sled or a skier all do. `uRain` opens the umbrellas, and `uCold`
// puts gloves on the hands for a winter's day. Whoever builds something here
// hands in the game's own three.js, so a page and a test can both import this.
import { people as models } from './models.js';

export { models };
export const FOLDS = new URL('./folds.webp', import.meta.url).href;

// The moving parts and the colours. The body uses 0 to 3 and 7, and 0 to 4, 11 and 12.
const CAMERA = 4, FLAG = 5, UMBRELLA = 6;
const HAIR = 3, SHOE = 4, WHITE = 5, RED = 6, BLUE = 7, GREEN = 8, YELLOW = 9, ORANGE = 10;
// The flags people bring along, as coloured parts of the cloth. A part is given
// by its four corners, from 0 at the pole and the top to 1.
const bar = (tint, left, top, right, bottom) => [tint, [[left, top], [right, top], [right, bottom], [left, bottom]]];
const upright = (...tints) => tints.map((tint, i) => bar(tint, i / 3, 0, (i + 1) / 3, 1));
const starsAndStripes = [bar(BLUE, 0, 0, 0.42, 7 / 13), ...Array.from({ length: 13 }, (_, i) => bar(i % 2 ? WHITE : RED, i < 7 ? 0.42 : 0, i / 13, 1, (i + 1) / 13))];
// The gold star of Vietnam, and the red that fills the cloth around its ten corners.
const goldStar = Array.from({ length: 10 }, (_, i) => {
  const ray = (k) => [Math.sin((k * Math.PI) / 5) / 1.5, -Math.cos((k * Math.PI) / 5)];
  const tip = (k, r = k % 2 ? 0.12 : 0.31) => ray(k).map((v) => Math.round((0.5 + v * r) * 1e6) / 1e6), rim = (k) => tip(k, 0.5 / Math.max(...ray(k).map(Math.abs)));
  const [a, b] = [rim(i), rim(i + 1)], corner = [a, b].map(([x]) => x).find((x) => x === 0 || x === 1);
  // Where the edge turns between two rays, the red reaches into the corner.
  const bend = a[0] !== b[0] && a[1] !== b[1] ? [corner, [a, b].map(([, y]) => y).find((y) => y === 0 || y === 1)] : b;
  return [[YELLOW, [[0.5, 0.5], tip(i), tip(i + 1), [0.5, 0.5]]], [RED, [tip(i), a, bend, tip(i + 1)]], [RED, [tip(i + 1), bend, b, tip(i + 1)]]];
}).flat();
export const flags = {
  bohemia: [
    [WHITE, [[0, 0], [1, 0], [1, 0.5], [0.42, 0.5]]],
    [RED, [[0.42, 0.5], [1, 0.5], [1, 1], [0, 1]]],
    [BLUE, [[0, 0], [0.42, 0.5], [0, 1], [0, 0.5]]],
  ],
  iowa: starsAndStripes,
  nevada: starsAndStripes,
  furka: [
    bar(RED, 0, 0, 0.67, 0.19), bar(RED, 0, 0.19, 0.27, 0.4), bar(WHITE, 0.27, 0.19, 0.4, 0.4), bar(RED, 0.4, 0.19, 0.67, 0.4),
    bar(RED, 0, 0.4, 0.13, 0.6), bar(WHITE, 0.13, 0.4, 0.54, 0.6), bar(RED, 0.54, 0.4, 0.67, 0.6),
    bar(RED, 0, 0.6, 0.27, 0.81), bar(WHITE, 0.27, 0.6, 0.4, 0.81), bar(RED, 0.4, 0.6, 0.67, 0.81), bar(RED, 0, 0.81, 0.67, 1),
  ],
  alsace: upright(BLUE, WHITE, RED),
  provence: upright(BLUE, WHITE, RED),
  andalusia: [bar(RED, 0, 0, 1, 0.25), bar(YELLOW, 0, 0.25, 1, 0.75), bar(RED, 0, 0.75, 1, 1)],
  tuscany: upright(GREEN, WHITE, RED),
  ireland: upright(GREEN, WHITE, ORANGE),
  bretagne: upright(BLUE, WHITE, RED),
  vietnam: goldStar,
};
// The arms hang straight down in the model: where they turn, and the two bones.
// The same numbers are in tools/human.py.
const shoulder = [0.172, 1.428, -0.012], elbow = 1.136, wrist = 0.876;

const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
// Eighteen bytes to a vertex: place, place on the texture, normal, shade, and the
// moving part, the colour and how far below the elbow a point sits. Past 1 it
// runs along the fingers. On a face it is how far the jaw takes a point along.
export function openPart({ v, i }) {
  const data = new DataView(bytes(v).buffer), index = new Uint16Array(bytes(i).buffer), count = data.byteLength / 18;
  const positions = [], uvs = [], normals = [], roles = [];
  for (let at = 0; at < count * 18; at += 18) {
    for (const k of [0, 2, 4]) positions.push(data.getInt16(at + k, true) / 16000);
    for (const k of [6, 8]) uvs.push(data.getUint16(at + k, true) / 65535);
    for (const k of [10, 11, 12]) normals.push(data.getInt8(at + k) / 127);
    roles.push(data.getUint8(at + 14), data.getUint8(at + 15), data.getUint8(at + 16) / 50, data.getUint8(at + 13) / 255);
  }
  return { positions, uvs, normals, roles, index };
}

// One kind of person, with everything that somebody in these clothes may wear.
const garments = ['hood', 'rucksack', 'cap', 'beanie', 'shoes'];
export function person(THREE, cut, face, faces, far, hand) {
  const woman = cut[0] === 'w', level = far ? 'far' : 'near';
  const parts = [cut, woman ? 'w_jeans' : 'm_jeans', ...garments, 'hair_' + face].map((name) => openPart((faces[name] ?? models[name])[level]));
  parts.push(openPart(faces['face_' + face][level]), hand);
  const all = { positions: [], uvs: [], normals: [], roles: [], index: [] };
  for (const part of parts) {
    const first = all.positions.length / 3;
    for (const name of ['positions', 'uvs', 'normals', 'roles']) for (const value of part[name]) all[name].push(value);
    for (const i of part.index) all.index.push(first + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(all.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(all.normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(all.uvs, 2));
  geometry.setAttribute('role', new THREE.Float32BufferAttribute(all.roles, 4));
  geometry.setIndex(all.index);
  return geometry;
}

// What people hold: a telephone or a camera, a flag and an umbrella.
export function carried(THREE, far, flag) {
  const positions = [], roles = [], indices = [];
  function vertex(x, y, z, part, tint, bend = 0) {
    positions.push(x, y, z);
    roles.push(part, tint, bend, 1);
    return positions.length / 3 - 1;
  }
  const fewer = (n, least) => (far ? Math.max(least, Math.round(n * 0.5)) : n);
  // Rings of [y, x, z, half-width, half-depth], from the bottom up.
  function loft(rings, sides, part, tint, bend = () => 0) {
    sides = fewer(sides, 3);
    if (far) rings = rings.filter((_, i) => i % 2 === 0 || i === rings.length - 1);
    const first = positions.length / 3;
    for (const [y, x, z, rx, rz] of rings)
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) * 2 * Math.PI) / sides;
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
  // A closed sleeve of `point(az, t)` around the vertical, from the top at t = 0.
  function shell(columns, rows, point, part, tint, bend = 0) {
    const first = positions.length / 3;
    for (let r = 0; r <= rows; r++)
      for (let i = 0; i < columns; i++) vertex(...point(((i + 0.5) / columns - 0.5) * 2 * Math.PI, r / rows), part, tint, bend);
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < columns; i++) {
        const a = first + r * columns + i, b = first + r * columns + ((i + 1) % columns);
        indices.push(a, a + columns, b, b, a + columns, b + columns);
      }
  }
  const worn = (n) => () => n;
  // A telephone held up on its side, and a camera with a lens.
  loft([[1.622, 0, 0.36, 0.077, 0.0045], [1.625, 0, 0.36, 0.08, 0.0048], [1.697, 0, 0.36, 0.08, 0.0048], [1.7, 0, 0.36, 0.077, 0.0045]], 8, CAMERA, SHOE, worn(1), 0.35);
  loft([[1.633, 0, 0.155, 0.066, 0.026], [1.638, 0, 0.155, 0.07, 0.03], [1.7, 0, 0.155, 0.07, 0.03], [1.71, 0, 0.155, 0.04, 0.026], [1.728, 0, 0.155, 0.022, 0.022]], 8, CAMERA, SHOE, worn(2), 0.5);
  const lens = (az, t) => {
    const r = [0.033, 0.036, 0.036, 0.038, 0.034, 0.001][Math.round(t * 5)], z = [0.18, 0.185, 0.23, 0.265, 0.268, 0.262][Math.round(t * 5)];
    return [Math.sin(az) * r, 1.668 + Math.cos(az) * r, z];
  };
  shell(far ? 6 : 12, 5, lens, CAMERA, SHOE, 2);
  // The flag and the umbrella stand in the raised right hand.
  loft([[1.72, 0.3, 0.12, 0.009, 0.009], [2.95, 0.3, 0.12, 0.007, 0.007]], 4, FLAG, WHITE);
  const cloth = (u, v) => [0.3 + u * 0.78, 2.93 - v * 0.52, 0.12];
  for (const [tint, corners] of flag) {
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
  loft([[1.12, 0.17, 0.2, 0.011, 0.011], [1.2, 0.165, 0.19, 0.009, 0.009], [2.12, 0.1, 0.1, 0.006, 0.006]], 5, UMBRELLA, SHOE);
  // Eight panels that sag between the ribs.
  shell(far ? 8 : 24, far ? 3 : 6, (az, t) => {
    const rib = 1 - 0.07 * Math.abs(Math.sin(az * 4)) * t, r = 0.56 * t * rib + 0.004;
    return [0.1 + Math.sin(az) * r, 2.115 - 0.27 * t ** 2.2 - 0.02 * (1 - rib) * 8 * t, 0.08 + Math.cos(az) * r];
  }, UMBRELLA, HAIR);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // The last texel of the atlas is flat.
  return { positions, roles, index: indices, normals: geometry.attributes.normal.array, uvs: Array(positions.length / 3).fill([0.999, 0.001]).flat() };
}

// `look`: skin tone, what the car makes them do (0 watch, 1 clap, 2 arms up,
// 3 take a picture, 4 point, 5 wave, 6 sit, 7 watch from a window, 8 and
// 9 sit to either side of a café table), phase, and what is carried (1 a
// flag, 2 an umbrella when it rains) plus a quarter for a hat.
// `build`: girth, 1 for a woman, the size of the head, and the outfit (0 rain
// jacket, 1 quilted, 2 pullover, 3 open jacket, 4 short sleeves, 5 waistcoat,
// 6 marshal).
const deform = `
  attribute vec3 jacket, trousers, hair;
  attribute vec4 role;
  attribute vec4 look, build;
  attribute float daylight;
  uniform float uTime, uRain, uCold;
  uniform vec4 uCar;
  varying vec3 vDress, vSpot;
  varying vec4 vWho, vBuild;
  varying float vShout, vShade;
  vec3 turnX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
  vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x); }
  vec3 turnZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
  // Where a hand is, where its elbow points, how far the forearm is turned and
  // the fingers are closed.
  struct Reach { vec3 hand, aim; float twist, curl; };
  Reach between(Reach a, Reach b, float t) { return Reach(mix(a.hand, b.hand, t), mix(a.aim, b.aim, t), mix(a.twist, b.twist, t), mix(a.curl, b.curl, t)); }
  Reach waiting(float habit, float side, float phase) {
    Reach loose = Reach(vec3(side * .232, .925, .05 + .03 * sin(uTime * .7 + phase * 9.)), vec3(side * .35, 0., -1.), -.35, .5);
    Reach pocket = Reach(vec3(side * .168, .965, .12), vec3(side * .8, 0., -1.), .2, .5);
    if (habit < .24) return pocket;
    if (habit < .44) return Reach(vec3(side * -.07, 1.165 + side * .022, .168 + side * .018), vec3(side * .8, -.62, .3), -1.2, .4);
    if (habit < .6 && side < 0.) return pocket;
    if (habit > .6 && habit < .72 && side > 0.) return Reach(vec3(.2, 1.02, .045), vec3(1., 0., -.7), 1.1, .5);
    if (habit > .72 && habit < .82) return Reach(vec3(side * .062, 1.12, .24), vec3(side * .7, -1., -.3), .35, .9);
    return loose;
  }
  // How much the moving car stirs this person. Some start early and stop late.
  float thrillOf(vec3 foot) {
    float eager = fract(look.z * 19.7);
    return smoothstep(60. + 35. * eager, 30. + 15. * eager, distance(uCar.xz, foot.xz)) * smoothstep(.04, .2, uCar.w);
  }
  // Those who cheer shout as well, in bursts.
  float shoutOf(vec3 foot) {
    return look.y > .5 && (look.y < 2.5 || look.y > 4.5 && look.y < 5.5) ? thrillOf(foot) * smoothstep(-.5, .3, sin(uTime * 2.6 + look.z * 50.)) : 0.;
  }
  Reach pumping(float side, float beat) { return Reach(vec3(side * .25, 1.7 + .19 * sin(beat * 1.4), .2 - .1 * sin(beat * 1.4)), vec3(side, -.5, .2), .3, 1.25); }
  // The ways to cheer: 0 claps, 1 claps overhead, 2 shakes both arms in the air,
  // 3 pumps a fist, 4 waves both arms.
  Reach cheer(float way, float side, float beat, Reach idle) {
    if (way < .5) return Reach(vec3(side * (.028 + .085 * abs(sin(beat * .9))), 1.23, .285), vec3(side, -.9, -.2), -.12, .08);
    if (way < 1.5) return Reach(vec3(side * (.03 + .13 * abs(sin(beat * .9))), 1.85, .13), vec3(side, -.2, .3), 0., .08);
    if (way < 2.5) return Reach(vec3(side * (.27 + .05 * sin(beat * 1.6 + side)), 1.84 + .05 * sin(beat * 1.6), .08), vec3(side, -.3, .4), .5, fract(look.z * 3.1) > .5 ? 1.25 : .1);
    if (way < 3.5) { if (side * (fract(look.z * 3.1) - .3) > 0.) return pumping(side, beat); return idle; }
    return Reach(vec3(side * (.33 + .17 * sin(beat * .9)), 1.8 - .06 * sin(beat * .9), .1), vec3(side, -.4, .2), .7, .1);
  }
  void pose(inout vec3 p, inout vec3 n) {
    vec3 foot = instanceMatrix[3].xyz;
    vec3 toCar = uCar.xyz - foot;
    float away = length(toCar.xz), beat = uTime * (7. + look.z) + look.z * 6.28;
    vec3 ahead = transpose(mat3(instanceMatrix)) * toCar;
    float thrill = thrillOf(foot);
    bool sheltering = look.w > 1.5 && uRain > .01, flying = look.w > .5 && look.w < 1.5;
    int part = int(role.x + .5);
    bool filming = look.y > 2.5 && look.y < 3.5;
    float kind = look.y, gaze = clamp(atan(ahead.x, ahead.z), -1.3, 1.3) * smoothstep(120., 60., away);
    // At a table, some carry on talking while others turn as the car
    // arrives. The hip remains anchored to the chair in both cases.
    bool atTable = kind >= 8., seated = kind == 6. || atTable, atWindow = kind == 7.;
    float inward = kind == 8. ? 1. : -1.;
    if (atTable) {
      float talking = inward * .38 + .096 * sin(uTime * 1.34 + look.z * 19.);
      gaze = mix(talking, gaze, thrill * (.19 + .81 * fract(look.z * 5.94)));
    } else if (seated || atWindow) gaze *= .36 + .64 * thrill;
    float habit = fract(look.z * 13.37), stance = fract(look.z * 5.3) < .5 ? -1. : 1., outfit = build.w;
    float lean = 0.;
    if (atWindow || seated)
      lean = (atWindow ? .19 : .021 + .13 * habit) + .019 * sin(uTime * .76 + look.z * 18.);
    float wide = mix(1., .9, build.y), girth = build.x;
    if (part == 1 || part == 2) {
      float side = part == 1 ? -1. : 1.;
      vec3 s0 = vec3(side * ${shoulder[0]}, ${shoulder[1]}, ${shoulder[2]}), joint = s0 * vec3(wide * mix(1., girth, .45), 1., 1.);
      Reach r = waiting(habit, side, look.z), go = r;
      if (atWindow || seated) {
        float reach = atWindow ? .31 : .236 + .064 * habit;
        r = Reach(vec3(side * .14, atWindow ? 1.17 : 1.005, reach), vec3(side * .55, -1., -.22), .45, .35);
        // The wrist rests on the table, just to the side of the glass.
        if (atTable && side == inward && habit < .77)
          r = Reach(vec3(side * .244, 1.135 + .40 * lean, .381), vec3(side, -.91, -.44), 1.08, .3);
        go = r;
        if (side == stance && habit < .28) go = Reach(vec3(.235 * side, 1.58, .295), vec3(side, -1., .07), .3, .15);
      }
      else if (kind > 3.5 && kind < 4.5) { if (side > 0.) go = Reach(joint + normalize(vec3(ahead.x, .03 * away, max(ahead.z, .35 * away))) * .5, vec3(.6, -1., 0.), .6, .55); }
      else if (filming) {
        go = Reach(vec3(side * .1, 1.545, .285), vec3(side * .75, -1., -.1), .3, .85);
        if (fract(look.z * 7.31) > .7) go = Reach(vec3(side * .1, 1.55, .15 + side * .05), vec3(side * .7, -1., 0.), .5, 1.);
      }
      else if (kind > .5) {
        // Everybody has two or three ways to cheer and changes between them.
        float turn = uTime * (.3 + .15 * look.z) + look.z * 40.;
        vec3 ways = kind > 4.5 ? vec3(4., 3., 1.) : kind > 1.5 ? vec3(2., 3., 1.) : vec3(0., 1., 0.);
        // With a flag or an umbrella in the right hand, the left one does the cheering.
        if (flying || sheltering) go = pumping(side, beat);
        else go = between(cheer(ways[int(mod(turn, 3.))], side, beat, r), cheer(ways[int(mod(turn + 1., 3.))], side, beat, r), smoothstep(.86, 1., fract(turn)));
      }
      r = between(r, go, thrill);
      if (flying && side > 0.) r = Reach(vec3(.3 + .03 * sin(beat * .5), 1.66, .115), vec3(1., -.8, 0.), 1.2, 1.35);
      if (sheltering && side > 0.) r = Reach(vec3(.185, 1.07, .165), vec3(.9, -.9, -.4), .1, 1.35);

      // The collar bone rises with the arm.
      joint += vec3(-side * .022, .035, 0.) * smoothstep(1.25, 1.75, r.hand.y);

      // Two bones between the shoulder and the hand.
      const float upper = ${(shoulder[1] - elbow).toFixed(3)}, fore = ${(elbow - wrist).toFixed(3)};
      vec3 reach = r.hand - joint;
      float far = clamp(length(reach), .12, (upper + fore) * .985);
      reach = normalize(reach);
      float along = (upper * upper - fore * fore + far * far) / (2. * far);
      vec3 out_ = normalize(r.aim - reach * dot(r.aim, reach));
      vec3 bend = joint + reach * along + out_ * sqrt(max(0., upper * upper - along * along));
      vec3 a = normalize(bend - joint), b = normalize(joint + reach * far - bend), hinge = -normalize(cross(a, b));
      mat3 first = mat3(hinge, -a, cross(hinge, -a)), second = mat3(hinge, -b, cross(hinge, -b));
      vec3 local = p - s0;
      local.xz *= role.y < .5 ? mix(1., girth, .6) : mix(1., .88, build.y);
      vec3 hand = local + vec3(0., ${(shoulder[1] - elbow).toFixed(3)}, 0.), m = n;
      if (role.z > 1.) {
        // Fingers close towards the palm.
        float turn = side * r.curl * (role.z - 1.) * 1.5;
        vec3 knuckle = vec3(0., ${(0.797 - elbow).toFixed(3)}, 0.);
        hand = knuckle + turnZ(hand - knuckle, -turn);
        m = turnZ(m, -turn);
      }
      float roll = -side * r.twist * smoothstep(0., -.2, hand.y);
      hand = turnY(hand, roll);
      m = turnY(m, roll);
      float w = min(role.z, 1.);
      p = mix(joint + first * local, bend + second * hand, w);
      n = normalize(mix(first * n, second * m, w));
    } else if (part == 0) {
      // Weight on one leg, the other a little ahead with a soft knee.
      float leg = sign(p.x), lower = smoothstep(.9, .78, p.y);
      if (role.y > .5) {
        if (atWindow) { p = vec3(0., 0., -.19); return; }
        if (seated) {
          // A knee in front of the hip, feet flat on the terrace.
          float thigh = smoothstep(.39, .55, p.y);
          vec3 high = turnX(p - vec3(0., .87, 0.), -1.40) + vec3(0., .536, 0.);
          p.z += .403 + (.05 * leg * stance - .033) * smoothstep(.46, 0., p.y);
          p = mix(p, high, thigh);
          n = turnX(n, -1.40 * thigh);
          return;
        }
        // The waistband stays inside the jacket.
        p.xz *= 1. - .18 * smoothstep(.8, .9, p.y);
        float easy = leg == stance ? 1. : 0., drop = clamp((.88 - p.y) / .88, 0., 1.), turn = leg * (.12 + .3 * fract(look.z * 9.7)) * drop;
        vec3 axis = vec3(leg * .098, 0., -.012);
        p.xz = (p.xz - axis.xz) * mix(1., girth, .55 * smoothstep(0., .8, p.y)) * mix(1., .93, build.y) + axis.xz;
        p = axis + turnY(p - axis, turn);
        n = turnY(n, turn);
        p.x += leg * drop * (.01 + .065 * fract(look.z * 3.7));
        p.z += easy * (.12 * drop + .045 * sin(3.14 * clamp(p.y / .88, 0., 1.))) - (1. - easy) * .03 * drop;
      } else {
        p.x *= mix(1., wide, smoothstep(.95, 1.3, p.y) * smoothstep(1.52, 1.42, p.y));
        p.xz *= 1. + (girth - 1.) * smoothstep(1.5, 1.38, p.y);
        p.z += (girth - 1.) * .24 * smoothstep(.22, 0., abs(p.y - 1.02)) * smoothstep(0., .1, p.z);
      }
    } else if (part == 3 || part == 7) {
      if (part == 7) {
        float who = fract(look.z * 7.31);
        bool hat = fract(look.w) > .1, knitted = hat && who < mix(.4, .85, uCold);
        bool worn = role.z < 1.5 ? hat && !knitted : role.z < 3.5 ? outfit < .5 || outfit > 1.5 && outfit < 2.5 : role.z < 4.5 ? who > .84 && outfit < 5.5 : knitted;
        if (!worn) { p = vec3(0., 1.2, 0.); return; }
        if (role.z > 2.5 && role.z < 4.5) p.xz *= girth;
      } else if (role.y > 2.5 && role.y < 3.5) {
        // A hat presses the hair flat.
        vec3 crown = vec3(0., 1.675, .03);
        p = crown + (p - crown) * (1. - .08 * step(.1, fract(look.w)) * smoothstep(1.69, 1.735, p.y));
      }
      if (part == 3 || role.z < 2.5 || role.z > 4.5) {
        // So do the shoulders, below the collar.
        if (part == 3 && role.y > 1.5 && role.y < 2.5) p.xz = mix(p.xz, vec2(p.x * .55, p.z * .5 + .008), smoothstep(1.492, 1.462, p.y - (outfit == 4. ? 0. : .012) - .05 * smoothstep(.05, .0, p.z)));
        if (part == 3) p.yz -= vec2(.021, .006) * role.z * shoutOf(foot);
        // No two heads are alike.
        float jaw = smoothstep(1.66, 1.57, p.y), long_ = fract(look.z * 71.3) - .5;
        p.x *= 1. + .09 * (fract(look.z * 43.1) - .5) + jaw * (build.y > .5 ? -.07 : .13 * (fract(look.z * 29.7) - .35));
        p.y += long_ * .014 * smoothstep(1.7, 1.55, p.y) * smoothstep(1.5, 1.55, p.y);
        if (part == 3 && role.y > 1.5 && role.y < 2.5) p.z += max(0., p.z - .092) * 1.1 * (fract(look.z * 61.9) - .55);
        vec3 neck = vec3(0., 1.53, .005);
        float size = build.z, nod = habit > .72 && habit < .82 ? .55 * (1. - thrill) : .06 * sin(look.z * 40.), tilt = .09 * sin(look.z * 23.), free = smoothstep(1.47, 1.56, p.y);
        p = neck + (p - neck) * mix(1., size, free);
        p = neck + turnY(turnZ(turnX(p - neck, nod * free), tilt * free), gaze * .7 * free);
        n = turnY(turnZ(turnX(n, nod * free), tilt * free), gaze * .7 * free);
      }
    } else if (part == 4) {
      bool camera = fract(look.z * 7.31) > .7, reading = habit > .72 && habit < .82;
      if (seated || atWindow || !filming && !reading || camera != role.z > 1.5) { p = vec3(0., 1., 0.); return; }
      // Held up to film, or low to read.
      vec3 low = vec3(0., 1.165, .325) + turnX(p.yxz - vec3(1.661, 0., .36), -.9);
      if (camera) { low = p - vec3(0., .42, -.02); }
      p = mix(low, p, filming ? thrill : 0.);
      // The telephone goes back into the pocket, or away when there is a car to cheer.
      if (!camera && (reading && !filming ? thrill > .2 : !reading && thrill < .15)) p = vec3(0., 1., 0.);
    } else if (part == 5) {
      if (!flying) { p = vec3(0., 1., 0.); return; }
      float wave = sin(role.z * 7. - uTime * 8. + look.z * 9.) * role.z * .11;
      p.z += wave;
      p.y += wave * .3 - role.z * role.z * .07;
      p.x += (.03 + mix(.1, .3, thrill) * (p.y - 1.7)) * sin(beat * .5);
    } else if (part == 6 && !sheltering) { p = vec3(0., 1., 0.); return; }

    // The trunk carries all above the hips: it leans to the standing leg, bends
    // towards the road and turns after the car.
    float carried = part == 0 ? smoothstep(.86, 1.25, p.y) * step(role.y, .5) : 1.;
    vec3 hip = vec3(0., .95, 0.);
    float side = -stance * .035, bow = .05 * sin(look.z * 31.) + .07 * thrill + (habit > .24 && habit < .44 ? -.03 : 0.);
    if (seated || atWindow) {
      if (seated) p.y += .14 * (fract(look.z * 27.1) - .5) * smoothstep(1.13, 1.49, p.y);
      p = hip + turnX(p - hip, lean * carried);
      n = turnX(n, lean * carried);
      if (atWindow) {
        p.y -= 1.074;
        p.z -= .169 * (1. - smoothstep(-.044, .43, p.y));
        // A thin wall can have an opening or a recessed front. Clip
        // jacket hems and loose sleeves to the top of the sill itself.
        p.y = max(.001, p.y);
      } else p.y -= .334;
      return;
    }
    p = hip + turnY(turnZ(turnX(p - hip, bow * carried), side * carried), gaze * .3 * carried);
    n = turnY(turnZ(turnX(n, bow * carried), side * carried), gaze * .3 * carried);
    p.x += stance * .03 * smoothstep(.1, .9, p.y);
    // Shift the weight, and jump for joy with a dip of the knees before each jump.
    p.x += .016 * sin(uTime * .9 + look.z * 20.) * p.y;
    float spring = thrill * step(1.5, kind) * (1. - step(2.5, kind)) * step(.3, fract(look.z * 11.3)) * sin(beat);
    p.y += .13 * max(0., spring) - .06 * max(0., -spring) * smoothstep(0., .8, p.y);
    p.z += .09 * max(0., -spring) * smoothstep(0., .45, p.y) * smoothstep(.95, .45, p.y);
    // Everyone stays put when the car goes by. Only one that comes through the
    // tape makes them step aside, so that it does not drive through them.
    float room = max(0., 2.2 - away);
    vec3 retreat = vec3(-toCar.xz / max(away, .3), 0.).xzy * room;
    p += transpose(mat3(instanceMatrix)) * retreat;
  }`;

// A person moved by a game's own skeleton instead of standing and cheering:
// eleven bones, each a matrix from where the model stands at rest to where
// the game has that part of the body now. crowd.js's actor() fills them.
export const RIG = {
  bones: ['pelvis', 'chest', 'head', 'armR', 'foreR', 'armL', 'foreL', 'thighR', 'shinR', 'thighL', 'shinL'],
  // Where each bone turns in the model at rest. The figure faces +z, its left is +x.
  joints: {
    pelvis: [0, 0.93, 0], chest: [0, 1.0, 0], head: [0, 1.53, 0.005],
    armR: [-shoulder[0], shoulder[1], shoulder[2]], foreR: [-shoulder[0], elbow, shoulder[2]],
    armL: [shoulder[0], shoulder[1], shoulder[2]], foreL: [shoulder[0], elbow, shoulder[2]],
    thighR: [-0.098, 0.93, -0.012], shinR: [-0.098, 0.5, -0.012], thighL: [0.098, 0.93, -0.012], shinL: [0.098, 0.5, -0.012],
  },
  wrist, ankle: 0.085,
};
const rigged = `
  uniform mat4 uBone[11];
  uniform vec4 uRigHide;      // what the game draws itself: hands, shoes, the head, all that is worn on it
  void rig(inout vec3 p, inout vec3 n) {
    int part = int(role.x + .5), dye = int(role.y + .5);
    mat4 m = uBone[1];
    if (part == 1 || part == 2) {
      float side = part == 1 ? -1. : 1.;
      mat4 upper = part == 1 ? uBone[3] : uBone[5], fore = part == 1 ? uBone[4] : uBone[6];
      float w = min(role.z, 1.);
      m = upper * (1. - w) + fore * w;
      if (dye == 2 && uRigHide.x > .5) { p = vec3(side * ${shoulder[0]}, ${(wrist + 0.03).toFixed(3)}, ${shoulder[2]}); m = fore; }
    } else if (part == 0) {
      if (role.y > .5) {
        mat4 thigh = p.x < 0. ? uBone[7] : uBone[9], shin = p.x < 0. ? uBone[8] : uBone[10];
        // The seat and the seam between the legs stay with the hips.
        float t = smoothstep(.99, .80, p.y) * mix(smoothstep(.0, .05, abs(p.x)), 1., smoothstep(.84, .72, p.y)), s = smoothstep(.57, .43, p.y);
        m = (uBone[0] * (1. - t) + thigh * t) * (1. - s) + shin * s;
        if (dye == 4 && uRigHide.y > .5) { p = vec3(sign(p.x) * .098, .12, 0.); m = shin; }
      } else {
        float c = smoothstep(.92, 1.14, p.y);
        m = uBone[0] * (1. - c) + uBone[1] * c;
      }
    } else if (part == 3) {
      float free = smoothstep(1.47, 1.56, p.y);
      m = uBone[1] * (1. - free) + uBone[2] * free;
      if (uRigHide.z > .5) { p = vec3(0., 1.45, 0.); m = uBone[1]; }
    } else if (part == 7) {
      // A hood and a rucksack lie on the shoulders; a hat sits on the head.
      bool onBack = role.z > 1.5 && role.z < 4.5;
      m = onBack ? uBone[1] : uBone[2];
      if (uRigHide.w > .5 || onBack || uRigHide.z > .5) { p = vec3(0., 1.3, 0.); m = uBone[1]; }
    } else { p = vec3(0., 1.3, 0.); }
    p = (m * vec4(p, 1.)).xyz;
    n = normalize(mat3(m) * n);
  }`;

// Faces, seams and prints are painted on by where a point sits on the body.
const dress = `
  vec3 at = vSpot;
  int part = int(vWho.x + .5), dye = int(vWho.y + .5), outfit = int(vBuild.w + .5);
  float who = fract(vWho.z * 7.31), other = fract(vWho.z * 17.3), lit = vBuild.z, cloth = 0., shine = 0.;
  bool woman = vBuild.y > .5, sleeve = part == 1 || part == 2;
  {
    float front = step(0., at.z), soft = clamp(length(fwidth(at)) * 1.2, .0012, .05);
    #define BAND(v, middle, half_) (1. - smoothstep(half_ - soft * .5, half_ + soft * .5, abs(v - (middle))))
    #define ABOVE(v, edge) smoothstep(edge - soft * .5, edge + soft * .5, v)
    vec3 skin = mix(vec3(.47, .285, .205), vec3(.20, .10, .062), vBuild.x);
    // The sewn folds are in the texture. Cloth also bunches where the body bends.
    if (dye < 2 && part != 7) {
      float turn = atan(at.x - (sleeve || dye == 1 ? sign(at.x) * (sleeve ? .172 : .098) : 0.), at.z);
      float bunch = sleeve ? smoothstep(.1, .01, abs(at.y - 1.136)) : dye == 1 ? smoothstep(.09, .01, abs(at.y - .48)) : 0.;
      float fold = lump(vec3(turn * 1.6 + who * 20., at.y * 21. + sin(turn * 2. + who * 40.) * 1.6, who * 9.));
      float crease = 1. - abs(2. * fold - 1.);
      cloth = .004 * crease * bunch;
      diffuseColor.rgb *= .97 + .06 * lump(at * vec3(420., 300., 420.));
    }
    if (dye < 2 || dye == 4) diffuseColor.rgb *= mix(.5, 1., smoothstep(.3, 1., vFold.z));
    if (dye == 0 && part != 7) {
      float hem = BAND(at.y, .852, .004), zip = BAND(at.x, 0., .0045) * front * step(at.y, 1.53);
      float pocket = front * BAND(abs(at.x) - (at.y - 1.) * .32, .112, .004) * step(.925, at.y) * step(at.y, 1.055);
      if (outfit == 6) {
        // A bright waistcoat with reflective tape over a dark jacket.
        float vest = sleeve ? 0. : step(at.y, 1.47) * ABOVE(at.y, .83), tape = max(max(BAND(at.y, .98, .024), BAND(at.y, 1.12, .024)), BAND(abs(at.x), .105, .022) * step(1.12, at.y));
        diffuseColor.rgb = mix(vec3(.018, .022, .035) * lit, mix(diffuseColor.rgb, vec3(.6, .62, .6) * lit, tape), vest);
        diffuseColor.rgb *= 1. - .5 * zip;
      } else if (outfit == 1) {
        // Quilted in tubes, filled with down.
        float tube = abs(fract(at.y * (sleeve ? 15. : 13.)) - .5) * 2.;
        cloth += .011 * sqrt(max(0., 1. - pow(tube, 2.4)));
        diffuseColor.rgb *= 1. - .3 * smoothstep(.82, 1., tube) - .4 * zip;
        shine = .25;
      } else if (outfit == 2) {
        // A pullover: ribbed cuffs and hem, and a print or a pouch.
        float rib = max(step(at.y, sleeve ? .925 : .895), step(1.49, at.y));
        cloth += .0012 * rib * sin((atan(at.x, at.z) * 60.));
        float pouch = front * BAND(at.y, .95, .055) * BAND(at.x, 0., .1);
        if (!sleeve) cloth += .004 * pouch;
        if (other < .4 && !sleeve) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.38, .36, .33) * lit, front * BAND(at.y, 1.27, .035) * BAND(at.x, 0., .085) * step(.45, lump(vec3(at.x * 90., at.y * 34., who * 9.))));
        else if (other > .75) diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.36, .34, .31), vec3(.02, .025, .04), step(.88, other)) * lit, step(.5, fract(at.y * 11.)) * step(1.05, at.y));
      } else if (outfit == 3) {
        // The jacket hangs open over a shirt.
        float gap = front * BAND(at.x, .004, .035 + .03 * smoothstep(1.35, .85, at.y)) * (sleeve ? 0. : 1.);
        vec3 shirt = mix(vec3(.42, .41, .38), other < .5 ? vec3(.09, .02, .02) : vec3(.03, .05, .1), step(.35, other)) * lit;
        if (other > .35) shirt *= .55 + .45 * step(.5, fract(at.y * 17.)) + .3 * step(.5, fract(at.x * 19.));
        diffuseColor.rgb = mix(diffuseColor.rgb, shirt, gap);
        cloth -= .012 * gap;
        diffuseColor.rgb *= 1. - .35 * pocket;
      } else if (outfit == 4) {
        // A print on the chest, or stripes.
        if (other < .4) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42) * lit, (sleeve ? 0. : front) * BAND(at.y, 1.27, .035) * BAND(at.x, 0., .085) * step(.45, lump(vec3(at.x * 90., at.y * 34., who * 9.))));
        else if (other > .8) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5, .48, .44) * lit, step(.55, fract(at.y * 16.)));
      } else if (outfit == 5) {
        // A padded waistcoat over a jersey.
        if (sleeve) diffuseColor.rgb = mix(vec3(.05, .05, .055), vec3(.34, .33, .3), step(.5, other)) * lit;
        else cloth += .010 * sqrt(max(0., 1. - pow(abs(fract(at.y * 9.) - .5) * 2., 2.)));
      } else {
        if (who < .34) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .3 + .02 * lit, ABOVE(at.y, 1.3));
        else if (who < .5) diffuseColor.rgb = mix(diffuseColor.rgb, vDress.bgr * .7 + .04 * lit, BAND(at.y, 1.25, .02));
        shine = .12;
      }
      if (!sleeve && outfit != 4) {
        if (outfit < 2 || outfit == 5) {
          diffuseColor.rgb *= 1. - .55 * zip - .4 * pocket;
          cloth -= .005 * (zip + pocket);
          // A small badge on the left of the chest.
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55) * lit, .8 * front * BAND(at.x, .085, .018) * BAND(at.y, 1.315, .006));
        }
        cloth -= .004 * hem;
        diffuseColor.rgb *= 1. - .3 * hem;
      } else if (outfit != 4) {
        diffuseColor.rgb *= 1. - .35 * BAND(at.y, .925, .004);
      }
      // Straps of a rucksack.
      if (who > .84 && outfit < 6 && !sleeve) {
        float strap = BAND(abs(at.x), .118 - .1 * max(0., at.y - 1.3), .02) * step(1.06, at.y) * front;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.025) * lit, strap);
        cloth += .005 * strap;
      }
      // Little light gets under the arms and the chin.
      if (sleeve) diffuseColor.rgb *= 1. - .3 * smoothstep(-.02, -.06, (abs(at.x) - .17)) * step(1., at.y);
    } else if (dye == 1 && part != 7) {
      bool jeans = other < .55 - .4 * uCold; // few stand in the snow in jeans
      float leg = abs(at.x) - .095, seam = BAND(at.z, -.01, .003) * step(0., leg);
      diffuseColor.rgb *= 1. - .3 * seam;
      if (jeans) {
        // Worn pale over the thighs and the knees, with whiskers at the hip.
        float worn = front * smoothstep(.3, .5, at.y) * smoothstep(.92, .6, at.y) * smoothstep(.07, .02, abs(leg));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.075, .115, .19) * lit, .55);
        diffuseColor.rgb *= .75 + .75 * worn + .12 * lump(at * vec3(260., 90., 260.));
      }
      // Dark under the jacket and between the legs.
      diffuseColor.rgb *= (1. - .45 * smoothstep(.77, .84, at.y)) * (1. - .4 * smoothstep(-.02, -.075, leg) * smoothstep(.3, .7, at.y));
    } else if (dye == 2 && part == 3) {
      // The texture position is a place on one face that all the others share.
      float x = abs(at.x), ahead = smoothstep(.06, .085, at.z), y = at.y;
      vec3 base = diffuseColor.rgb;
      // Blood under the skin: cheeks, nose, ears.
      float flush_ = ahead * (smoothstep(.034, .0, length(vec2(x - .038, y - 1.636))) + .8 * smoothstep(.016, .005, length(vec2(x, y - 1.63)))) + .7 * smoothstep(.066, .076, x) * step(at.z, .05) * step(1.6, y);
      diffuseColor.rgb = mix(base, base * vec3(1.04, .88, .86), .6 * clamp(flush_, 0., 1.));
      diffuseColor.rgb *= .95 + .08 * lump(at * 210.) + .04 * lump(at * 900.);
      // The roots of the hair, so that it does not end at a hard edge.
      float deep = at.z - (woman ? .025 : 0.), edge = mix(1.573, mix(1.655, 1.728, smoothstep(.074, .1, deep)), smoothstep(-.005, .03, deep));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .02, .014) * lit, .7 * smoothstep(edge - .006, edge + .012, y + .006 * lump(at * 500.)) * step(x, .079));
      // Shade in the sockets, in the nostrils, under the lip and the jaw.
      vec2 lid = vec2(x - .0327, y - 1.6655);
      float socket = 1. - smoothstep(.55, 1.7, length(vec2(lid.x, lid.y - .002) / vec2(.017, .010)));
      float shade = .26 * socket + .8 * (1. - smoothstep(.0012, .0036, length(vec2((x - .0092) * .7, y - 1.6222)))) + .14 * BAND(y, 1.5805, .004) * smoothstep(.022, .008, x);
      diffuseColor.rgb *= 1. - ahead * clamp(shade, 0., .85);
      diffuseColor.rgb *= 1. - .3 * smoothstep(1.55, 1.52, y);
      // Lashes round the opening of the eye.
      float across = clamp(1. - pow(lid.x / .0126, 2.), 0., 1.), upper = 1.6652 + .0045 * sqrt(across), lower = 1.6652 - .0036 * sqrt(across);
      float lash = ahead * step(abs(lid.x), .0135) * max(BAND(y, upper + .0006, woman ? .0015 : .0009), .45 * BAND(y, lower - .0004, .0006));
      float arch = 1.6805 + .0045 * sin(clamp((x - .012) / .038, 0., 1.) * 2.4) + (woman ? .001 : 0.);
      float brow = ahead * BAND(y, arch, (woman ? .0017 : .0029) * smoothstep(.053, .03, x)) * smoothstep(.0095, .014, x) * step(x, .052);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .02, .014) * lit, max(lash * .85, brow * (.5 + .3 * lump(vec3(at.x * 900., at.y * 300., 1.)))));
      // Lips.
      float parting = 1.5945 + 9.6 * x * x, full_ = sqrt(max(0., 1. - pow(x / .0285, 2.)));
      float lips = ahead * (1. - smoothstep(-soft * .5, soft * .5, y > parting ? y - parting - .0078 * full_ + 5. * x * x * full_ : parting - y - .0095 * full_)) * step(x, .0285);
      diffuseColor.rgb = mix(diffuseColor.rgb, base * (woman ? vec3(.92, .46, .43) : vec3(.86, .62, .58)), lips * .75);
      diffuseColor.rgb *= 1. - .6 * ahead * BAND(y, parting, .0007) * step(x, .0285);
      // The inside of an open mouth.
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05, .01, .01) * lit, smoothstep(.108, .1, at.z) * step(x, .03) * BAND(y, 1.597, .028) * step(.02, at.z));
      // Stubble or a beard.
      if (!woman) {
        float jaw = smoothstep(1.632 - .5 * max(0., .05 - x) * step(.024, x), 1.612, y) * smoothstep(.02, .06, at.z + .02 * lump(at * 300.)) * smoothstep(1.545, 1.57, y);
        jaw = max(jaw, ahead * BAND(y, 1.6085, .005) * step(x, .03)) * (1. - lips);
        float growth = who > .68 ? .7 : .2 * step(.25, other);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.045, .03, .02) * lit * (.6 + .8 * lump(at * 420.)), jaw * growth);
        cloth += .002 * jaw * step(.68, who) * lump(at * 300.);
      }
      // Glasses, some of them dark.
      if (other > .5 && other < .74) {
        vec2 lens = (vec2(x - .0325, y - 1.6645)) / vec2(.0215, .0165);
        float r = length(pow(abs(lens), vec2(2.6))), pane = 1. - smoothstep(.85, .85 + soft * 40., r);
        float rim = (1. - smoothstep(.06, .12 + soft * 14., abs(pow(r, .4) - .97))) + BAND(y, 1.669, .0016) * step(x, .012);
        rim = max(rim * ahead, BAND(y, 1.67, .0018) * step(at.z, .09) * step(.04, at.z) * step(.05, x));
        if (other < .62) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.008, .009, .011), pane * ahead); shine = pane * ahead; }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.015), clamp(rim, 0., 1.) * .9);
      }
      diffuseColor.rgb *= mix(.5, 1., vShade);
    } else if (dye == 11) {
      // The eye: white, iris and pupil under the shadow of the lid.
      vec2 from = vec2(abs(at.x) - .0318, at.y - 1.6652);
      float r = length(from);
      diffuseColor.rgb = mix(vec3(.34, .32, .30), mix(vec3(.045, .024, .012), vec3(.045, .075, .09), step(.6, other)), 1. - smoothstep(.0062 - soft * .4, .0062 + soft * .4, r)) * lit;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.004), 1. - smoothstep(.0022, .003 + soft * .3, r));
      diffuseColor.rgb *= 1. - .88 * smoothstep(-.0008, .0034, from.y);
      if (other > .5 && other < .62) diffuseColor.rgb *= .05;
      shine = .9;
    } else if (dye == 2) {
      // Knuckles and nails catch the shade.
      diffuseColor.rgb *= .93 + .1 * lump(at * 190.);
      diffuseColor.rgb *= 1. - .18 * smoothstep(.012, .002, abs(at.y - .8));
      diffuseColor.rgb *= mix(.5, 1., vShade);
    } else if (dye == 3 && part != 6) {
      float turn = atan(at.x, at.z - .03), crown = smoothstep(1.7, 1.79, at.y);
      if (part == 7) {
        // A knitted hat, or a cap sewn from six panels.
        float seams = 1. - smoothstep(.0, .05, abs(fract(turn * .955 + .5) - .5) * 2.), knit = step(4.5, vWho.w);
        diffuseColor.rgb = vDress * (knit > .5 ? .84 + .2 * sin(at.y * 900.) * sin(turn * 52.) : 1. - .25 * seams * crown);
        if (knit < .5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5) * lit, BAND(at.x, 0., .02) * BAND(at.y, 1.752, .012) * front);
      } else {
        float strand = lump(vec3(turn * mix(34., 12., crown), at.y * 13., who * 9.)) * .6 + .4 * lump(vec3(turn * 80., at.y * 20., who * 5.));
        diffuseColor.rgb = (vWho.w > .5 ? vec3(.045, .028, .018) * lit : vDress) * (.5 + .9 * strand);
        cloth = .0015 * strand;
        shine = .3;
      }
      diffuseColor.rgb *= mix(.35, 1., vFold.z);
    } else if (dye == 12) {
      // Palm leaf, sewn on rings of bamboo.
      diffuseColor.rgb = vec3(.50, .37, .19) * lit * (.8 + .25 * lump(vec3(atan(at.x, at.z - .03) * 40., 1., 1.))) * mix(.45, 1., vFold.z);
    } else if (dye == 4 && part == 0) {
      // Trainers or boots on a paler sole.
      vec3 upper = other < .3 ? mix(vec3(.42, .41, .39), vec3(.07, .045, .03), uCold) : other < .6 ? vec3(.03, .03, .034) : vec3(.10, .055, .03);
      float sole = 1. - ABOVE(at.y, .022), lace = front * BAND(abs(at.x) - .102, 0., .016) * step(.06, at.y) * step(.045, at.z) * step(at.z, .115) * step(.5, fract(at.z * 62.));
      diffuseColor.rgb = mix(upper * (1. + .5 * lace), other < .6 ? vec3(.36, .35, .33) : vec3(.02), sole) * lit;
    } else if (dye == 4 && part == 4) {
      shine = .6;
      if (vWho.w < 1.5 && at.z < .36) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.16, .22, .26), BAND(at.x, 0., .072) * BAND(at.y, 1.661, .034));
    }
  }`;

export function crowdMaterial(THREE, caps, uniforms, folds) {
  const material = new THREE[caps.advanced ? 'MeshStandardMaterial' : 'MeshLambertMaterial']({ side: THREE.DoubleSide, normalMap: folds });
  if (caps.advanced) material.roughness = 0.88;
  material.name = 'Spectators';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uCold: { value: 0 }, uSnowed: { value: 0 } }, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform + (caps.rig ? rigged : ''))
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 posed = position;
        ${caps.rig ? 'rig' : 'pose'}(posed, objectNormal);
        int dye = int(role.y + .5), part = int(role.x + .5);
        vDress = dye == 0 ? jacket : dye == 1 ? trousers : dye == 2 ? mix(vec3(.47, .285, .205), vec3(.20, .10, .062), look.x)
          : dye == 3 ? hair : dye == 4 ? vec3(.035) : dye == 5 ? vec3(.72) : dye == 6 ? vec3(.55, .03, .03) : dye == 7 ? vec3(.03, .09, .32) : dye == 8 ? vec3(.02, .22, .06) : dye == 9 ? vec3(.72, .42, .02) : dye == 11 ? vec3(.5) : vec3(.80, .20, .02);
        // A face is painted where the same point lies on the reference face.
        // Gloves on a winter's day: black, or knitted in the colour of the hat.
        if (uCold > .5 && dye == 2 && (part == 1 || part == 2)) vDress = fract(look.z * 23.7) < .6 ? vec3(.022, .024, .03) : hair * .8;
        vSpot = part == 3 && (dye == 2 || dye == 11) ? vec3(uv.x - .5, uv.y + 1., position.z) : position;
        vShade = role.w;
        // What is worn, or otherwise whether there is a hat.
        vWho = vec4(role.xy, look.z, part > 3 ? role.z : step(.1, fract(look.w)));
        vBuild = vec4(look.x, max(build.y, step(1.1, build.z)), daylight, build.w); // a child has no beard either
        vShout = shoutOf(instanceMatrix[3].xyz);
        // Feet and shaded banks see less of the sky.
        vBuild.z *= mix(.62, 1., smoothstep(0., 1.1, position.y));
        vDress *= vBuild.z;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #define STAGE_PEOPLE
        uniform float uCold, uSnowed, uYoke;
        uniform vec4 uCuff, uPiping;
        uniform vec3 uGlow;
        varying vec3 vDress, vSpot;
        varying vec4 vWho, vBuild;
        varying float vShout, vShade;
        float grain(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float lump(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          f = f * f * (3. - 2. * f);
          vec2 o = vec2(1., 0.);
          return mix(mix(mix(grain(i), grain(i + o.xyy), f.x), mix(grain(i + o.yxy), grain(i + o.xxy), f.x), f.y),
            mix(mix(grain(i + o.yyx), grain(i + o.xyx), f.x), mix(grain(i + o.yxx), grain(i + o.xxx), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb = vDress;
        vec3 vFold = texture2D(normalMap, vNormalMapUv).xyz;` + dress + (caps.rig ? `
        // What a game sews on: cuffs, piping across the chest, a darker yoke.
        if (dye == 0 && part != 7) {
          float soft = clamp(length(fwidth(at)) * 1.2, .0012, .05);
          float yoke = sleeve ? smoothstep(1.33, 1.36, at.y) : smoothstep(1.352, 1.362, at.y);
          diffuseColor.rgb *= 1. - uYoke * yoke;
          float cuff = sleeve ? 1. - smoothstep(.914 - soft, .914 + soft, at.y) : 0.;
          diffuseColor.rgb = mix(diffuseColor.rgb, uCuff.rgb * lit, cuff * uCuff.a);
          float line = sleeve ? 0. : 1. - smoothstep(.0035, .0035 + soft, abs(at.y - 1.352));
          diffuseColor.rgb = mix(diffuseColor.rgb, uPiping.rgb * lit, line * uPiping.a);
        }
        // A lamp the figure carries spills onto its own clothes.
        totalEmissiveRadiance += diffuseColor.rgb * uGlow;
        // Snow that stays on the cloth after a fall, in patches.
        if (dye < 2 && uSnowed > .001) {
          float packed = lump(vSpot * 17.) * .6 + lump(vSpot * 61.) * .4;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.78, .8, .84) * lit, smoothstep(1. - uSnowed * 1.1, 1.06 - uSnowed * .8, packed));
        }` : ''))
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .3, shine);')
      .replace('#include <normal_fragment_maps>', `
        // Skin is modelled in full. Its texture position means something else.
        if (dye != 2 && dye != 11) {
          vec2 tilt = vFold.xy * 2. - 1.;
          normal = normalize(tbn * vec3(tilt, sqrt(max(.04, 1. - dot(tilt, tilt)))));
        }
        {
          vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition), across = cross(dy, normal), along = cross(normal, dx);
          float det = dot(dx, across);
          vec3 slope = (dFdx(cloth) * across + dFdy(cloth) * along) * sign(det) / max(1e-9, abs(det));
          // A hard edge is no cliff.
          slope *= min(1., .8 / max(length(slope), 1e-4));
          normal = normalize(normal - slope * smoothstep(34., 12., vViewPosition.z));
        }`)
  };
  material.customProgramCacheKey = () => (caps.rig ? 'people-rig-v2' : 'people-crowd-v7');
  return material;
}

export function crowdDepth(THREE, uniforms, rig = false) {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uCold: { value: 0 } }, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform + (rig ? rigged : ''))
      .replace('#include <begin_vertex>', `vec3 transformed = position, unused = vec3(0.);\n${rig ? 'rig' : 'pose'}(transformed, unused);\nvDress = vSpot = vec3(0.);\nvWho = vBuild = vec4(0.);\nvShout = vShade = 0.;`);
  };
  material.customProgramCacheKey = () => (rig ? 'people-rig-depth-v1' : 'people-crowd-depth-v7');
  return material;
}

export const jackets = [0x8f2f2a, 0x2c4a75, 0xb98d35, 0x3c5c45, 0x23272e, 0xc9c5b8, 0x4b4552, 0xa85a2e, 0x4a676c, 0x6a3a34, 0x4a4f3a, 0x93a5b2, 0x35373d, 0x66604f];
export const lowers = [0x26324a, 0x1d1f24, 0x5a4a36, 0x3c4652, 0x6f6a5c, 0x2c3a2f];
export const hairs = [0x20150e, 0x3d2616, 0x6d4a26, 0x9a7a4c, 0x15151a, 0x77736d];
export const hats = [0x752c27, 0x2f4259, 0xb4afa4, 0x23262b, 0x4d5138, 0x96703a];
export const dark = [0x15151a, 0x20150e, 0x1a1512], greys = [0x77736d, 0x565350, 0x928d85];
export const vest = 0xff5a0a;
// Girth, sex, head and outfit, all drawn from one number.
export function dressPerson(build, i, phase, { steward, child, warm, cold }) {
  const pick = (k) => (phase * k) % 1, woman = pick(91.7) < 0.42 ? 1 : 0;
  // In the snow nearly everybody is in down or a shell.
  const outfits = cold ? [1, 1, 1, 1, 1, 1, 0, 0, 0, 5] : warm ? [0, 1, 2, 2, 3, 3, 4, 4, 4, 5] : [0, 0, 0, 1, 1, 1, 1, 2, 3, 5];
  build.set([child ? 0.94 : 0.92 + 0.3 * pick(53.3) ** 2.2, child ? 0 : woman, child ? 1.2 : 1, steward ? 6 : outfits[Math.floor(pick(37.9) * 10)]], i * 4);
}
