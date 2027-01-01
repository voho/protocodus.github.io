/* The slider and the sled. The meshes come from tools/rider.py; the poses are
   set here: pushing off beside the sled, diving on, and lying on it. */
import * as THREE from 'three';
import { dress } from './light.js';

// The same joints, in the same order, as JOINTS in tools/rider.py.
const BONES = [
  ['pelvis', null, 0, 0.95, 0], ['chest', 'pelvis', 0, 1.12, -0.01], ['head', 'chest', 0, 1.50, 0],
  ['armL', 'chest', 0.185, 1.415, -0.02], ['foreL', 'armL', 0.335, 1.165, -0.02],
  ['armR', 'chest', -0.185, 1.415, -0.02], ['foreR', 'armR', -0.335, 1.165, -0.02],
  ['thighL', 'pelvis', 0.095, 0.91, 0], ['shinL', 'thighL', 0.11, 0.50, 0.012], ['footL', 'shinL', 0.115, 0.09, -0.02],
  ['thighR', 'pelvis', -0.095, 0.91, 0], ['shinR', 'thighR', -0.11, 0.50, 0.012], ['footR', 'shinR', -0.115, 0.09, -0.02],
];

// Joint angles in radians: [x, y, z]. Left and right mirror in y and z.
const PRONE = {
  root: [0, 0.222, -0.045, 1.545], chest: [-0.10, 0, 0], head: [-0.96, 0, 0],
  armL: [-0.10, 0, -0.43], foreL: [-0.20, 0, 0.02], armR: [-0.10, 0, 0.43], foreR: [-0.20, 0, -0.02],
  thighL: [-0.035, 0, -0.045], shinL: [0.02, 0, 0], footL: [0.95, 0, 0], thighR: [-0.035, 0, 0.045], shinR: [0.02, 0, 0], footR: [0.95, 0, 0],
};
const PUSH = {
  root: [0.42, 0.80, -0.42, 1.02], chest: [0.34, 0, 0.10], head: [-0.95, 0, 0],
  armL: [-1.25, 0, -0.30], foreL: [-0.75, 0, 0.20], armR: [-1.28, 0, -0.42], foreR: [-0.10, 0, -0.30],
  thighL: [0, 0, 0], shinL: [0, 0, 0], footL: [0.1, 0, 0], thighR: [0, 0, 0], shinR: [0, 0, 0], footR: [0.1, 0, 0],
};

const MARK = ['#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;'];  // see post.js

function material(options, key, colour) {
  return dress(new THREE.MeshStandardMaterial(options), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform sampler2D uNoise;')
      .replace('#include <map_fragment>', colour || '')
      .replace(...MARK);
  }, key);
}

const SUIT = `
  vec3 p = vRest; float ax = abs(p.x);
  vec3 navy = vec3(0.013, 0.028, 0.075), red = vec3(0.60, 0.016, 0.030), white = vec3(0.80, 0.82, 0.85), black = vec3(0.014);
  vec3 c = navy;
  // a red yoke over the shoulders and down the arms, edged in white
  float w = fwidth(p.y) + fwidth(p.x);
  #define EDGE(d) smoothstep(-w, w, d)
  float yoke = p.y - 1.335 + ax * 0.34;
  c = mix(c, white, EDGE(yoke + 0.016)); c = mix(c, red, EDGE(yoke));
  if (p.y < 0.90) {
    float side = ax - 0.118 - (p.y - 0.5) * 0.072;
    c = mix(navy, white, EDGE(side + 0.010)); c = mix(c, red, EDGE(side));
  }
  float back = step(p.z, -0.04) * step(ax, 0.055) * step(1.12, p.y) * step(p.y, 1.30);
  c = mix(c, white, back);
  float wrist = dot(vec2(ax, p.y), normalize(vec2(-0.49, 0.87)));
  if (ax > 0.42 && p.y < 0.975) c = black;
  if (p.y < 0.135) c = p.y < 0.012 ? vec3(0.25) : mix(white, red, step(0.0, sin(p.z * 60.0 + p.y * 40.0) - 0.55));
  if (p.y > 1.487 && ax < 0.09) c = black;
  diffuseColor.rgb = c;
  // fine knit, and the creases a tight suit pulls at the joints
  float knit = texture2D(uNoise, vRest.xy * 9.0 + vRest.z * 7.0).g;
  diffuseColor.rgb *= 0.86 + 0.28 * knit;`;

const SHELL = `
  vec3 p = vRest;
  vec3 c = vec3(0.60, 0.016, 0.030);
  float band = abs(p.x) - 0.030 - p.y * 0.05;
  float w = fwidth(band);
  c = mix(vec3(0.82, 0.84, 0.87), c, smoothstep(-w, w, band));
  c = mix(c, vec3(0.013, 0.028, 0.075), step(p.y, 0.052 - p.z * 0.14));
  diffuseColor.rgb = c;`;

const PAN = `
  diffuseColor.rgb = vec3(0.020, 0.021, 0.024);
  if (abs(vRest.x) > 0.150) diffuseColor.rgb = vec3(0.56, 0.016, 0.030);`;

export function createRider(nodes) {
  const geometry = (name) => {
    const { attributes: a, index } = nodes[name].prims[0];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.POSITION, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.NORMAL, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return g;
  };
  const solid = (name, mat) => {
    const mesh = new THREE.Mesh(geometry(name), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };

  const group = new THREE.Group(), sled = new THREE.Group(), figure = new THREE.Group();
  sled.add(
    solid('pan', material({ roughness: 0.32 }, 'pan', PAN)),
    solid('steel', material({ color: 0xb9bec4, roughness: 0.24, metalness: 1 }, 'steel')),
    solid('bumpers', material({ color: 0x15171a, roughness: 0.7 }, 'rubber')),
  );

  // The dark under the sled, which no shadow map is fine enough to hold.
  const under = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.9).rotateX(-Math.PI / 2).translate(0, 0.004, -0.12), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; void main() { float d = length(max(abs(vUv) - vec2(0.16, 0.42), 0.0) / vec2(0.84, 0.58)); gl_FragColor = vec4(0.01, 0.03, 0.06, 0.62 * pow(max(0.0, 1.0 - d), 2.0)); }',
  }));
  under.renderOrder = 2;
  sled.add(under);

  const bones = {}, rest = {};
  for (const [name, parent, x, y, z] of BONES) {
    const bone = bones[name] = new THREE.Bone();
    rest[name] = new THREE.Vector3(x, y, z);
    bone.position.copy(rest[name]);
    if (parent) { bone.position.sub(rest[parent]); bones[parent].add(bone); }
  }
  const body = geometry('body');
  const { _BONE: b, _WEIGHT: w } = nodes.body.prims[0].attributes;
  const n = w.length / 2, index = new Uint16Array(n * 4), weight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) { index[i * 4 + k] = b[i * 2 + k]; weight[i * 4 + k] = w[i * 2 + k]; }
  body.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  body.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  const suit = new THREE.SkinnedMesh(body, material({ roughness: 0.46 }, 'suit', SUIT));
  suit.add(bones.pelvis);
  suit.updateMatrixWorld(true);
  suit.bind(new THREE.Skeleton(BONES.map(([name]) => bones[name])));
  suit.castShadow = suit.receiveShadow = true;
  suit.frustumCulled = false;
  const helmet = new THREE.Group();
  helmet.add(
    solid('helmet', material({ roughness: 0.16 }, 'shell', SHELL)),
    solid('visor', material({ color: 0xff9a3c, roughness: 0.05, metalness: 1 }, 'visor')),
    solid('chin', material({ color: 0x101114, roughness: 0.5 }, 'rubber')),
  );
  helmet.position.set(0, 0.015, 0);
  bones.head.add(helmet);
  figure.add(suit);
  group.add(sled, figure);

  const basis = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
  const mixed = (name, i, on) => PUSH[name][i] + (PRONE[name][i] - PUSH[name][i]) * on;

  return {
    group, sled, figure, helmet, eye: bones.head,
    place(pos, dir, up) {
      z.fromArray(dir); y.fromArray(up);
      x.crossVectors(y, z).normalize(); z.crossVectors(x, y);
      basis.makeBasis(x, y, z);
      group.quaternion.setFromRotationMatrix(basis);
      group.position.fromArray(pos);
    },
    /* on: 0 running beside the sled, 1 lying on it. stride: phase of the run.
       shake: how hard the ice rattles. */
    pose({ on = 1, stride = 0, pace = 0, steer = 0, toes = 0, load = 1, shake = 0, time = 0 }) {
      const ease = on * on * (3 - 2 * on), hop = Math.sin(on * Math.PI);
      for (const [name] of BONES) {
        if (name === 'pelvis') continue;
        bones[name].rotation.set(mixed(name, 0, ease), mixed(name, 1, ease), mixed(name, 2, ease));
      }
      const swing = pace * (1 - ease);
      const leg = (side, phase) => {
        const s = Math.sin(phase), c = Math.cos(phase);
        bones['thigh' + side].rotation.x += (-1.02 - s * 0.92) * (1 - ease);
        bones['shin' + side].rotation.x += (0.75 - c * 0.62) * (1 - ease);
        bones['foot' + side].rotation.x += s * 0.35 * (1 - ease);
      };
      leg('L', stride); leg('R', stride + Math.PI);
      bones.pelvis.position.set(mixed('root', 0, ease), mixed('root', 1, ease) + hop * 0.34 + Math.abs(Math.sin(stride)) * 0.055 * swing, mixed('root', 2, ease));
      bones.pelvis.rotation.set(mixed('root', 3, ease), 0, 0);

      // Lying down: the head presses lower under load, a shoulder goes down to steer, a shoe drags.
      const press = Math.min(1, Math.max(0, load - 1) / 4);
      bones.head.rotation.x += ease * (0.16 * press + 0.14) + ease * Math.sin(time * 61) * 0.012 * shake;
      bones.head.rotation.y = ease * -steer * 0.10;
      bones.chest.rotation.y += ease * -steer * 0.13;
      bones.pelvis.position.y += ease * (Math.sin(time * 47) * 0.0022 * shake - press * 0.008);
      bones.shinL.rotation.x += ease * (toes * 0.05 + Math.max(0, -steer) * -0.05);
      bones.footL.rotation.x += ease * -toes * 0.9;
      bones.footR.rotation.x += ease * -toes * 0.9;
      bones.thighL.rotation.z += ease * steer * 0.03;
      bones.thighR.rotation.z += ease * steer * 0.03;
    },
  };
}
