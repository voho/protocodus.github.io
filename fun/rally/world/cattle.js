// Cows on the open pastures. Like the crowd, one figure is coloured and moved
// in the vertex shader and a whole herd is a single draw.
import * as THREE from 'three';
import { hash } from './geology/surface.js';
import { applyStageLighting } from './daylight.js';

const BODY = 0, NECK = 1, TAIL = 2;
const COAT = 0, HORN = 1, HOOF = 2, SKIN = 3, TAG = 4;

function cow(fenced) {
  const positions = [], roles = [], indices = [];
  // Rings of [along, x, other, half-width, half-height], lying along z or standing along y.
  function loft(rings, sides, upright, part, tint, bend = () => 0) {
    const first = positions.length / 3;
    const put = (along, x, other) => positions.push(...(upright ? [x, along, other] : [x, other, along]));
    for (const [along, x, other, rx, ry] of rings) {
      // A fuller jaw and dewlap on the cattle grazing behind the walls.
      const jaw = fenced && part === NECK && x === 0;
      const width = jaw ? rx * 1.16 : rx, height = jaw ? ry * 1.18 : ry;
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides;
        put(along, x + Math.cos(a) * width, other + Math.sin(a) * height);
        roles.push(part, tint, bend(along));
      }
    }
    for (const [along, x, other] of [rings[0], rings.at(-1)]) {
      put(along, x, other);
      roles.push(part, tint, bend(along));
    }
    const last = first + (rings.length - 1) * sides, caps = first + rings.length * sides;
    const face = (a, b, c) => indices.push(...(upright ? [a, b, c] : [a, c, b]));
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      for (let r = first; r < last; r += sides) {
        face(r + i, r + sides + i, r + j);
        face(r + j, r + sides + i, r + sides + j);
      }
      face(caps, first + i, first + j);
      face(caps + 1, last + j, last + i);
    }
  }
  loft([[-1.12, 0, 1.12, 0.1, 0.16], [-1.04, 0, 1.12, 0.24, 0.29], [-0.85, 0, 1.08, 0.31, 0.36], [-0.45, 0, 1.0, 0.36, 0.41], [0, 0, 0.97, 0.39, 0.43], [0.45, 0, 1.0, 0.34, 0.4], [0.75, 0, 1.06, 0.27, 0.36], [0.98, 0, 1.12, 0.16, 0.25]], 12, false, BODY, COAT);
  const nod = (z) => Math.min(1, Math.max(0, (z - 0.72) / 0.5));
  loft([[0.72, 0, 1.12, 0.18, 0.3], [0.95, 0, 1.19, 0.15, 0.24], [1.2, 0, 1.3, 0.115, 0.17], [1.4, 0, 1.38, 0.1, 0.13]], 9, false, NECK, COAT, nod);
  loft([[1.3, 0, 1.43, 0.08, 0.08], [1.36, 0, 1.43, 0.125, 0.125], [1.5, 0, 1.4, 0.125, 0.13], [1.7, 0, 1.31, 0.085, 0.1], [1.83, 0, 1.25, 0.08, 0.075]], 9, false, NECK, COAT, () => 1);
  loft([[1.82, 0, 1.25, 0.082, 0.077], [1.9, 0, 1.215, 0.07, 0.06], [1.92, 0, 1.21, 0.04, 0.035]], 9, false, NECK, SKIN, () => 1);
  for (const side of [-1, 1]) {
    loft([[1.38, side * 0.13, 1.47, 0.02, 0.03], [1.4, side * 0.22, 1.47, 0.09, 0.045], [1.43, side * 0.25, 1.46, 0.07, 0.03]], 5, false, NECK, COAT, () => 1);
    if (fenced) {
      // Polled cattle with a small identification tag hanging from each ear.
      loft([[1.365, side * .222, 1.449, .033, .007], [1.426, side * .222, 1.451, .032, .007],
        [1.468, side * .222, 1.447, .009, .008]], 5, true, NECK, TAG, () => 1);
    } else {
      loft([[1.5, side * 0.09, 1.4, 0.022, 0.022], [1.57, side * 0.15, 1.41, 0.018, 0.018], [1.66, side * 0.16, 1.45, 0.005, 0.005]], 5, true, NECK, HORN, () => 1);
    }
    for (const [leg, thigh] of [[0.6, 0.12], [-0.84, 0.15]]) {
      const x = side * 0.2, z = leg + (fenced ? Math.sign(leg) * side * .058 : 0);
      loft([[0, x, z + 0.03, 0.062, 0.075], [0.1, x, z + 0.02, 0.055, 0.06]], 7, true, BODY, HOOF);
      loft([[0.09, x, z + 0.01, 0.045, 0.05], [0.38, x, z - (z < 0 ? 0.05 : 0), 0.05, 0.058], [0.55, x, z - (z < 0 ? 0.04 : 0), 0.065, 0.08], [0.98, x * 0.95, z, thigh * 0.8, thigh * 1.3]], 7, true, BODY, COAT);
    }
  }
  loft([[0.5, 0, -0.55, 0.08, 0.1], [0.56, 0, -0.55, 0.14, 0.18], [0.72, 0, -0.52, 0.16, 0.22]], 8, true, BODY, SKIN);
  loft([[0.5, 0, -1.2, 0.012, 0.012], [0.58, 0, -1.2, 0.045, 0.045], [0.74, 0, -1.19, 0.022, 0.022], [1.2, 0, -1.15, 0.026, 0.026], [1.33, 0, -1.07, 0.03, 0.03]], 5, true, TAIL, COAT, (y) => (1.33 - y) / 0.83);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('role', new THREE.Float32BufferAttribute(roles, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const deform = (fenced) => `
  attribute vec3 role;
  attribute vec2 cow;
  uniform float uTime;
  uniform vec4 uCar;
  void pose(inout vec3 p, inout vec3 n) {
    float phase = cow.x * 40.;
    ${fenced ? `
    // Tuck the udder inside the body on the smaller calf instances.
    if (role.x < .5 && role.y > 2.5 && dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz) < .64)
      p.y = .79 + (p.y - .79) * .17;` : ''}
    if (role.x > 1.5) {
      p.x += role.z * .22 * sin(uTime * 1.7 + phase) * smoothstep(-.2, .8, sin(uTime * .4 + phase));
    } else if (role.x > .5) {
      vec3 ahead = transpose(mat3(instanceMatrix)) * (uCar.xyz - instanceMatrix[3].xyz);
      // They graze, look up now and then, and follow a car that comes close.
      ${fenced ? `
      // Some animals are used to traffic. The rest lift their heads at
      // different distances while the car passes the wall.
      float interest = fract(cow.x * 53.27);
      float alert = smoothstep(.16, .69, interest) * (1. - smoothstep(8., 23. + 18. * interest, length(ahead)));`
        : 'float alert = smoothstep(60., 38., length(ahead));'}
      float graze = smoothstep(-.55, -.2, sin(uTime * .13 + phase)) * (1. - alert);
      float nod = role.z * (1.12 * graze + .06 * graze * sin(uTime * 2.6 + phase));
      ${fenced ? 'nod += role.z * .125 * (1. - graze);' : ''}
      float turn = role.z * clamp(atan(ahead.x, ahead.z), -.9, .9) * alert * .8;
      vec2 at = vec2(p.z - .8, p.y - 1.15), s = vec2(sin(nod), cos(nod));
      p.z = .8 + at.x * s.y + at.y * s.x * .8;
      p.y = 1.15 + at.y * s.y - at.x * s.x;
      n.zy = vec2(n.z * s.y + n.y * s.x, n.y * s.y - n.z * s.x);
      vec2 t = vec2(sin(turn), cos(turn));
      p.xz = vec2(p.x * t.y + (p.z - .8) * t.x, .8 + (p.z - .8) * t.y - p.x * t.x);
      ${fenced ? 'n.xz = vec2(n.x * t.y + n.z * t.x, n.z * t.y - n.x * t.x);' : ''}
    }
  }`;

// The breeds of each country: three coats, spotted with white unless they are plain.
const breeds = {
  bohemia: { coats: ['vec3(.27, .085, .03)', 'vec3(.025, .02, .018)', 'vec3(.42, .27, .14)'] },
  iowa: { coats: ['vec3(.022, .019, .018)', 'vec3(.2, .06, .026)', 'vec3(.03, .024, .02)'], plain: true },
  furka: { coats: ['vec3(.2, .145, .1)', 'vec3(.29, .235, .18)', 'vec3(.12, .08, .055)'], plain: true },
  andalusia: { coats: ['vec3(.2, .055, .022)', 'vec3(.022, .019, .018)', 'vec3(.26, .1, .05)'], plain: true },
  provence: { coats: ['vec3(.024, .02, .018)', 'vec3(.05, .032, .022)', 'vec3(.62, .55, .43)'], plain: true },
  tuscany: { coats: ['vec3(.7, .67, .61)', 'vec3(.62, .59, .54)', 'vec3(.55, .51, .45)'], plain: true },
  ireland: { coats: ['vec3(.022, .019, .018)', 'vec3(.21, .061, .025)', 'vec3(.033, .027, .024)'], whiteFace: true },
  bretagne: { coats: ['vec3(.022, .019, .018)', 'vec3(.03, .024, .02)', 'vec3(.022, .019, .018)'] },
  // Water buffalo.
  vietnam: { coats: ['vec3(.06, .052, .048)', 'vec3(.085, .072, .064)', 'vec3(.045, .04, .038)'], plain: true },
};

function cowMaterial(uniforms, { coats, plain, whiteFace }, fenced) {
  const material = new THREE.MeshLambertMaterial();
  material.name = 'Cattle';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${deform(fenced)}
        varying vec3 vHide; varying vec3 vCow;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 posed = position;
        pose(posed, objectNormal);
        vHide = position;
        vCow = vec3(role.y, cow.x, cow.y * mix(.55, 1., smoothstep(0., 1., position.y)));`)
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #define STAGE_PEOPLE
        varying vec3 vHide; varying vec3 vCow;
        float blotch(vec3 p) {
          p += vCow.y * 37.;
          return sin(p.x * 2.9 + sin(p.y * 3.7)) + sin(p.y * 2.3 + sin(p.z * 2.1) * 1.6) + sin(p.z * 3.3 + p.x * 1.7);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          int tint = int(vCow.x + .5);
          vec3 coat = vCow.y < .62 ? ${coats[0]} : vCow.y < .85 ? ${coats[1]} : ${coats[2]};
          float patch_ = smoothstep(-.16, .16, blotch(vHide) + .75 - 2.6 * smoothstep(.55, .2, vHide.y) - 2.4 * smoothstep(1.42, 1.5, vHide.z));
          ${plain ? 'patch_ = 1.;' : whiteFace ? `
          // A white face, socks and brisket distinguish the red Herefords
          // from the pied dairy herd and the smaller black cattle.
          if (vCow.y >= .85) patch_ = 1.;
          else if (vCow.y >= .62) {
            float edge = sin(vHide.z * 13. + vCow.y * 115.) * .043;
            float face = smoothstep(1.43, 1.5, vHide.z + edge);
            float sock = 1. - smoothstep(.19, .29, vHide.y - edge);
            float belly = 1. - smoothstep(.59, .7, vHide.y + abs(vHide.x) * .28 + edge);
            patch_ = 1. - max(face, max(sock, belly * (1. - smoothstep(.31, .56, abs(vHide.z + .11)))));
          }` : ''}
          vec3 hide = mix(vec3(.62, .57, .48), coat, patch_);
          hide *= ${fenced ? '.967 + .033' : '.93 + .07'} * sin(vHide.y * 90. + sin(vHide.z * 31.) * 3.);
          float eye = 1. - smoothstep(.02, .03, length(vHide.zy - vec2(1.53, 1.445)));
          hide = mix(hide, vec3(.012), eye * step(.07, abs(vHide.x)));
          diffuseColor.rgb = vCow.z * (tint == 0 ? hide : tint == 1 ? vec3(.5, .44, .33) : tint == 2 ? vec3(.05, .04, .035) : vec3(.5, .27, .22));
          ${fenced ? `
          if (tint == 4) diffuseColor.rgb = vCow.z * vec3(.91, .54, .047);
          if (tint == 3 && vHide.z > 1.8) {
            float nostril = 1. - smoothstep(.011, .024, length(vec2(abs(vHide.x) - .043, vHide.y - 1.23)));
            diffuseColor.rgb *= (vCow.y >= .85 ? .19 : .82) * (1. - .94 * nostril);
          }` : ''}
        }`);
  };
  material.customProgramCacheKey = () => 'rally-cattle' + coats + (fenced ? '-farm' : '');
  return material;
}

function cowDepth(uniforms, fenced) {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + deform(fenced))
      .replace('#include <begin_vertex>', 'vec3 transformed = position, unused = vec3(0.);\npose(transformed, unused);');
  };
  material.customProgramCacheKey = () => 'rally-cattle-depth' + (fenced ? '-farm' : '');
  return material;
}

function* openPastures(c) {
  const { route } = c;
  // Open, fairly level pasture that the road does not come back to.
  function stand(x, z) {
    const p = route.project(x, z);
    if (p.offset < p.width / 2 + 7.5 || !c.free(x, z, 1.4) || c.shadeAt(x, z) > 0.12) return null;
    if (route.land.habitat(route.character(p.distance), p.lateral, x, z, 0).cover > 0.3) return null;
    if (route.land.parcels && route.fieldAt(x, z, p.distance).weight > 0) return null;
    const y = c.drivingGround(x, z);
    for (const [dx, dz] of [[1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]])
      if (Math.abs(c.drivingGround(x + dx, z + dz) - y) > 0.3) return null;
    return { x, y, z };
  }
  // A herd behind a bank is a herd nobody sees.
  function inView({ x, y, z }, d) {
    return [55, 28].every((before) => {
      const eye = route.sample(Math.max(0, d - before));
      for (let t = 0.1; t < 0.95; t += 0.08) {
        const px = eye.x + (x - eye.x) * t, pz = eye.z + (z - eye.z) * t;
        if (!c.free(px, pz, 0.2) || c.drivingGround(px, pz) > eye.y + 1.3 + (y - 0.6 - eye.y) * t) return false;
      }
      return true;
    });
  }

  for (let d = 90, side = 1; d < (route.land.cattle === false ? 0 : route.length - 60); d += 15) {
    const lateral = side * (15 + 13 * hash(d, 3, 71)), centre = c.at(d, lateral), herd = [];
    for (let i = 0; i < 16 && herd.length < 9; i++) {
      const a = hash(d, i, 72) * Math.PI * 2, r = 2 + 12 * hash(d, i, 73);
      const at = stand(centre.x + Math.cos(a) * r, centre.z + Math.sin(a) * r);
      if (at && inView(at, d) && herd.every((o) => Math.hypot(o.x - at.x, o.z - at.z) > 3)) herd.push(at);
    }
    if (herd.length < 5) {
      side = -side;
      continue;
    }
    yield { d, herd };
    side = -side;
    d += 300;
  }
}

export function placeCattle(c) {
  const { route } = c, group = new THREE.Group();
  group.name = 'Cattle';
  const uniforms = { uTime: c.windTime, uCar: c.carWake };
  const fenced = Boolean(c.graze);
  const shape = cow(fenced), material = cowMaterial(uniforms, breeds[route.site.region] ?? breeds.bohemia, fenced), depth = cowDepth(uniforms, fenced);
  const owned = [shape, depth];
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const angles = new THREE.Euler();
  const place = new THREE.Vector3(), size = new THREE.Vector3();

  // The regional stock plan can share this render path and supply the
  // slopes at the hooves. Only the open ranges need collision posts.
  for (const { d, herd } of c.graze ? c.graze() : openPastures(c)) {
    const mesh = new THREE.InstancedMesh(shape.clone(), material, herd.length), look = new Float32Array(herd.length * 2);
    owned.push(mesh.geometry);
    const heading = hash(d, 5, 74) * Math.PI * 2;
    herd.forEach(({ x, y, z, angle, pitch = 0, roll = 0, scale, coat }, i) => {
      const calf = hash(d, i, 75) < 0.16 ? 0.62 : 1;
      if (fenced) turn.setFromEuler(angles.set(pitch, angle, roll, 'YXZ'));
      else turn.setFromAxisAngle(up, heading + (hash(d, i, 76) - 0.5) * 2.6);
      matrix.compose(place.set(x, y - 0.03, z), turn, size.setScalar(scale ?? calf * (0.95 + 0.12 * hash(d, i, 77))));
      mesh.setMatrixAt(i, matrix);
      look.set([coat ?? hash(d, i, 78), 0.5 + 0.5 * c.skylight.sample(x, z)], i * 2);
      if (!fenced) route.obstacles.push({ x, z, radius: 0.55 * calf });
    });
    mesh.geometry.setAttribute('cow', new THREE.InstancedBufferAttribute(look, 2));
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  applyStageLighting(group);
  return {
    group,
    owned,
    update({ position: { x, z } }, detail) {
      const reach = detail === 2 ? 130 : detail === 1 ? 220 : 380;
      for (const mesh of group.children) {
        const { center, radius } = mesh.boundingSphere;
        mesh.visible = Math.hypot(center.x - x, center.z - z) - radius < reach;
      }
    },
  };
}
