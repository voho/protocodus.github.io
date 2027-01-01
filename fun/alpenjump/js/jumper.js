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

const MARK = ['#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;'];  // see post.js

function material(options, key, colour) {
  return dress(new THREE.MeshStandardMaterial(options), (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest; varying vec3 vRestN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vRestN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest; varying vec3 vRestN; uniform sampler2D uNoise;')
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


/* Joint angles in radians, bending forward positive at the hips' root and
   the knees, negative at the hips. [left, right] where the legs differ.
   The feet are not listed: they are turned to keep the skis where they lie. */
const POSES = {
  sit:      { root: 0.30, chest: 0.10, head: -0.10, arm: [0.25, 0.12], fore: -0.5, thigh: [-1.30, -1.30], shin: [1.20, 1.20], vee: 0 },
  crouch:   { root: 1.12, chest: 0.16, head: -0.80, arm: [-0.05, 0.10], fore: -0.1, thigh: [-2.28, -2.28], shin: [1.62, 1.62], vee: 0 },
  spring:   { root: 0.95, chest: 0.05, head: -0.70, arm: [0.55, 0.16], fore: 0.0, thigh: [-0.70, -0.70], shin: [0.25, 0.25], vee: 0.3 },
  fly:      { root: 1.30, chest: 0.02, head: -0.92, arm: [0.12, 0.30], fore: 0.0, thigh: [-0.10, -0.10], shin: [0.02, 0.02], vee: 1 },
  open:     { root: 0.55, chest: 0.05, head: -0.35, arm: [-0.1, 1.15], fore: -0.2, thigh: [-0.60, -0.45], shin: [0.45, 0.50], vee: 0.25 },
  telemark: { root: 0.32, chest: 0.05, head: -0.20, arm: [-0.1, 1.30], fore: -0.1, thigh: [-1.00, -0.12], shin: [0.80, 1.05], vee: 0 },
  ride:     { root: 0.28, chest: 0.05, head: -0.15, arm: [0.0, 0.22], fore: -0.3, thigh: [-0.50, -0.50], shin: [0.50, 0.50], vee: 0 },
  cheer:    { root: 0.05, chest: -0.05, head: -0.25, arm: [-0.2, 2.45], fore: -0.3, thigh: [-0.15, -0.15], shin: [0.18, 0.18], vee: 0 },
  sprawl:   { root: 1.45, chest: -0.2, head: -0.5, arm: [-0.9, 1.0], fore: -0.6, thigh: [-0.5, 0.2], shin: [0.9, 0.3], vee: 0.6 },
};
const flat = (p) => [p.root, p.chest, p.head, p.arm[0], p.arm[1], p.fore, p.thigh[0], p.thigh[1], p.shin[0], p.shin[1], p.vee];

/* A jumping ski: long, wide, turned up at the tip. Laid out in the foot's own
   space, where the snow is 9 cm under the ankle. */
function skiGeometry() {
  const g = new THREE.BoxGeometry(0.112, 0.014, 2.52, 1, 1, 28), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), lift = Math.max(0, z - 0.93);
    p.setY(i, p.getY(i) + lift * lift * 0.95);
    p.setX(i, p.getX(i) * (1 - Math.max(0, z - 1.12) * 2.2));
  }
  g.computeVertexNormals();
  return g.translate(0.008, -0.083, 0.31);
}

export function createJumper(nodes) {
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
  const group = new THREE.Group();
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
  const skiStuff = material({ roughness: 0.3 }, 'ski', `
    float top = step(0.5, normalize(vRestN).y), ax = abs(vRest.x - 0.008), z = vRest.z;
    vec3 c = vec3(0.93, 0.76, 0.03);
    c = mix(c, vec3(0.02), 1.0 - smoothstep(0.003, 0.005, abs(ax - 0.034)));
    c = mix(c, vec3(0.02), smoothstep(1.28, 1.36, z) + (1.0 - smoothstep(-0.86, -0.80, z)));
    c = mix(c, vec3(0.70, 0.03, 0.04), step(0.66, z) * step(z, 0.72));
    c = mix(c, vec3(0.05, 0.055, 0.06), step(-0.06, z) * step(z, 0.30) * step(ax, 0.045));
    diffuseColor.rgb = mix(vec3(0.02), c, top);`);
  const skis = ['footL', 'footR'].map((name) => {
    const ski = new THREE.Mesh(skiGeometry(), skiStuff);
    ski.castShadow = true;
    ski.frustumCulled = false;
    bones[name].add(ski);
    return ski;
  });
  group.add(suit);

  const now = flat(POSES.sit), want = new Array(now.length);
  const basis = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), at = new THREE.Vector3(), inverse = new THREE.Matrix4();
  let fresh = true, stood = 0, within = false, reach = 0;

  return {
    group, helmet, skis, eye: bones.head,
    cut() { fresh = true; stood = 0; },
    place(pos, dir, up) {
      z.fromArray(dir).normalize(); y.fromArray(up);
      x.crossVectors(y, z).normalize(); y.crossVectors(z, x);
      basis.makeBasis(x, y, z);
      group.quaternion.setFromRotationMatrix(basis);
      group.position.fromArray(pos);
    },
    /* Only the helmet goes when the camera is inside it; its shadow stays. */
    inside(on) { within = on; helmet.traverse((o) => { if (o.material) { o.material.colorWrite = !on; o.material.depthWrite = !on; } }); },
    /* jump: the model's state. happy: arms up on the outrun. */
    pose(jump, dt, happy) {
      const mixIn = (name, k) => { const p = flat(POSES[name]); for (let i = 0; i < want.length; i++) want[i] += (p[i] - want[i]) * k; };
      want.splice(0, want.length, ...flat(POSES.sit));
      let rate = 8, planted = true, lean = 0, tilt = 0;
      if (jump.phase === 'inrun') {
        mixIn('crouch', 1);
        if (jump.pushed) { mixIn('spring', 1); rate = 22; }
      } else if (jump.phase === 'flight') {
        planted = false;
        mixIn('fly', 1); mixIn('spring', Math.max(0, 1 - jump.air / 0.35)); mixIn('open', jump.open);
        rate = 12; lean = jump.lean * (1 - jump.open); tilt = jump.tilt;
      } else if (jump.phase === 'ride' || jump.phase === 'done' && !jump.result?.fell) {
        stood += dt;
        mixIn(jump.result?.telemark && stood < 1.6 ? 'telemark' : 'ride', 1);
        if (happy && stood > 2.2) mixIn('cheer', 1);
        rate = stood < 0.3 ? 20 : 5;
      } else if (jump.phase === 'fall' || jump.phase === 'done') { mixIn('sprawl', 1); rate = 10; planted = false; }
      const k = fresh ? 1 : 1 - Math.exp(-dt * rate), first = fresh;
      fresh = false;
      for (let i = 0; i < now.length; i++) now[i] += (want[i] - now[i]) * k;
      const [root, chest, head, armX, armZ, fore, thighL, thighR, shinL, shinR, vee] = now;
      const t = jump.time;
      bones.pelvis.rotation.set(root + lean * 0.26, 0, tilt * 0.32);
      bones.chest.rotation.set(chest, 0, 0);
      bones.head.rotation.set(head, 0, -tilt * 0.2);
      for (const [side, s] of [['L', 1], ['R', -1]]) {
        const flutter = jump.phase === 'flight' ? Math.sin(t * 23 + s) * 0.02 * (1 + Math.abs(tilt) * 3) : 0;
        bones['arm' + side].rotation.set(armX, 0, -s * armZ + tilt * 0.5 + flutter);
        bones['fore' + side].rotation.set(fore, 0, 0);
        const thigh = s > 0 ? thighL : thighR, shin = s > 0 ? shinL : shinR;
        bones['thigh' + side].rotation.set(thigh, 0, -s * vee * 0.05);
        bones['shin' + side].rotation.set(shin, 0, 0);
        // Whatever the legs do, the skis lie along the group's own z: in a V in the air.
        const foot = bones['foot' + side];
        foot.rotation.order = 'YXZ';
        foot.rotation.set(-(root + lean * 0.26 + thigh + shin) + flutter, s * vee * 0.30, -s * vee * 0.22 - tilt * 0.32);
      }
      // From inside the helmet a jumper sees the tips of the skis, which a camera
      // between the eyes does not: there they are slid forward into view.
      reach += ((within ? (jump.phase === 'flight' ? 0.7 : 0.55) : 0) - reach) * (first ? 1 : Math.min(1, dt * 6));
      for (const ski of skis) ski.position.z = reach;
      // Stand the lower foot on the snow.
      bones.pelvis.position.set(0, 0.95, 0);
      group.updateMatrixWorld(true);
      inverse.copy(group.matrixWorld).invert();
      let low = Infinity, back = 0;
      for (const side of ['L', 'R']) { at.setFromMatrixPosition(bones['foot' + side].matrixWorld).applyMatrix4(inverse); if (at.y < low) low = at.y; back += at.z / 2; }
      bones.pelvis.position.y += 0.09 - low;
      bones.pelvis.position.z -= planted ? back : back + 0.1;
      group.updateMatrixWorld(true);
    },
  };
}
