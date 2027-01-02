/* The slider and the sled. The meshes come from tools/models/slider.py; the
   poses are set here: pushing off beside the sled, diving on, and lying on it. */
import * as THREE from 'three';
import { dress } from './light.js';
import { footAt, through, DIVE, DIVE_AT } from './gait.js';
import { createLoose } from './loose.js';

// The bones the game moves and what each hangs from, in the order tools/models/slider.py
// weighs the body by. Where the joints are comes with the body.
const BONES = [
  ['pelvis', null], ['chest', 'pelvis'], ['head', 'chest'], ['armL', 'chest'], ['foreL', 'armL'], ['armR', 'chest'], ['foreR', 'armR'],
  ['thighL', 'pelvis'], ['shinL', 'thighL'], ['footL', 'shinL'], ['thighR', 'pelvis'], ['shinR', 'thighR'], ['footR', 'shinR'],
];

// Joint angles in radians: [x, y, z]. Left and right mirror in y and z.
const PRONE = {
  root: [0, 0.222, -0.045, 1.545], chest: [-0.10, 0, 0], head: [-0.96, 0, 0],
  armL: [-0.10, 0, -0.43], foreL: [-0.20, 0, 0.02], armR: [-0.10, 0, 0.43], foreR: [-0.20, 0, -0.02],
  thighL: [-0.035, 0, -0.07], shinL: [0.02, 0, 0], footL: [0.95, 0, 0], thighR: [-0.035, 0, 0.07], shinR: [0.02, 0, 0], footR: [0.95, 0, 0],
};
const PUSH = {
  root: [0.42, 0.80, -0.42, 1.02], chest: [0.34, 0, 0.10], head: [-0.95, 0, 0],
  armL: [-1.25, 0, -0.30], foreL: [-0.75, 0, 0.20], armR: [-1.28, 0, -0.42], foreR: [-0.10, 0, -0.30],
  thighL: [0, 0, 0], shinL: [0, 0, 0], footL: [0.1, 0, 0], thighR: [0, 0, 0], shinR: [0, 0, 0], footR: [0.1, 0, 0],
};

const MARK = ['#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;'];  // see post.js

function material(options, key, colour, caked) {
  return dress(new (options.clearcoat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)(options), (shader) => {
    if (caked) shader.uniforms.uCaked = caked;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aWorn; varying vec3 vRest, vWorn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vWorn = aWorn;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest, vWorn; uniform sampler2D uNoise; uniform float uCaked;')
      .replace('#include <map_fragment>', colour || '')
      // vWorn.x is how open to the sky the point was when the model was built
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vWorn.x; reflectedLight.indirectSpecular *= vWorn.x; reflectedLight.directDiffuse *= 0.55 + 0.45 * vWorn.x;`)
      .replace(...MARK);
  }, key);
}

// vWorn: x see above, y what the point is part of (0 suit, 2 shoe, 3 sole), z metres past the wrist.
const SUIT = `
  vec3 p = vRest; float ax = abs(p.x);
  vec3 navy = vec3(0.013, 0.028, 0.075), red = vec3(0.60, 0.016, 0.030), white = vec3(0.80, 0.82, 0.85), black = vec3(0.014);
  vec3 c = navy;
  // Each edge is as soft as its own pixel, and no softer than a centimetre: seen end on, the suit keeps its pattern.
  #define EDGE(d) smoothstep(-1.0, 1.0, (d) / clamp(fwidth(d), 0.0002, 0.006))
  if (vWorn.y > 2.5) {
    // the sole, and the brush of needles under the ball of the foot
    vec2 pin = fract(p.xz * 210.0) - 0.5;
    c = mix(vec3(0.03), vec3(0.42), step(0.055, p.z) * step(dot(pin, pin), 0.05));
  } else if (vWorn.y > 1.5) {
    float bar = sin((p.z * 0.8 + p.y) * 150.0);
    c = mix(red, white, smoothstep(-1.0, 1.0, (bar - 0.35) / max(fwidth(bar), 0.001)) * step(-0.045, p.z) * step(p.z, 0.075) * step(p.y, 0.075));
    c = mix(c, black, EDGE(p.z - 0.145));
  } else {
    // a red yoke over the shoulders and down the arms, edged in white
    float yoke = p.y - 1.300 + ax * 0.34;
    c = mix(c, white, EDGE(yoke + 0.016)); c = mix(c, red, EDGE(yoke));
    if (p.y < 0.90) {
      float side = ax - 0.122 - (p.y - 0.5) * 0.072;
      c = mix(navy, white, EDGE(side + 0.010)); c = mix(c, red, EDGE(side));
    }
    float back = step(p.z, -0.04) * step(ax, 0.055) * step(1.10, p.y) * step(p.y, 1.27);
    c = mix(c, white, back);
    c = mix(c, black, smoothstep(-0.003, 0.003, vWorn.z + 0.025));          // gloves
    if (p.y > 1.462 && ax < 0.09) c = black;
  }
  diffuseColor.rgb = c;
  // fine knit, and the creases a tight suit pulls at the joints: behind the knees, at the ankles, the hips, the elbows and the waist
  float knit = texture2D(uNoise, vRest.xy * 9.0 + vRest.z * 7.0).g;
  diffuseColor.rgb *= 0.86 + 0.28 * knit;
  if (vWorn.y < 1.5) {
    float wander = texture2D(uNoise, vRest.xz * 3.1 + vRest.y * 0.7).r;
    #define FOLD(at, wide) exp(-pow((p.y - (at)) / (wide), 2.0))
    float legs = step(p.y, 0.98) * (FOLD(0.51, 0.07) * (0.45 + 0.55 * step(p.z, 0.0)) + 0.7 * FOLD(0.155, 0.04) + 0.6 * FOLD(0.90, 0.045) * step(0.0, p.z));
    float arms = step(0.215, ax) * (FOLD(1.17, 0.05) + 0.5 * FOLD(1.34, 0.04));
    float waist = step(ax, 0.2) * 0.55 * FOLD(1.09, 0.05);
    float fold = sin(p.y * 190.0 + wander * 17.0 + ax * 14.0);
    float crease = clamp(legs + arms + waist, 0.0, 1.0) * smoothstep(0.35, 0.95, fold);
    diffuseColor.rgb *= 1.0 - 0.20 * crease;
    diffuseColor.rgb += 0.035 * clamp(legs + arms + waist, 0.0, 1.0) * smoothstep(-0.2, -0.9, fold);
  }
  // snow from a fall, packed into the suit in lumps, which the wind strips again
  float lump = texture2D(uNoise, vRest.xy * 2.3 + vRest.z * 1.7).r * 0.7 + knit * 0.3;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.87, 0.92), smoothstep(0.0, 0.06, uCaked * 0.7 - lump));`;

const SHELL = `
  vec3 p = vRest;
  vec3 c = vec3(0.60, 0.016, 0.030);
  float band = abs(p.x) - 0.024 - max(0.0, 0.16 - p.y) * 0.10;
  float w = fwidth(band);
  c = mix(vec3(0.82, 0.84, 0.87), c, smoothstep(-w, w, band));
  float low = p.y - 0.082 + p.z * 0.16;
  c = mix(vec3(0.013, 0.028, 0.075), c, smoothstep(-w, w, low));
  diffuseColor.rgb = c;`;

// The belly pan: lacquered carbon cloth, a 2x2 twill of 3 mm tows, with the team's red along the edges.
const PAN = `
  vec2 tow = vec2(vRest.x + vRest.y * 0.6, vRest.z) / 0.003;
  vec2 cell = floor(tow);
  float over = step(2.0, mod(cell.x + cell.y, 4.0));                    // which way the tow on top runs
  vec2 at = fract(tow) - 0.5;
  float ridge = 1.0 - 1.6 * (over > 0.5 ? at.x * at.x : at.y * at.y);   // each tow is a low ridge
  float far = clamp(fwidth(tow.x) * 0.7, 0.0, 1.0);                     // past a few metres the cloth is one grey
  float cloth = mix((0.55 + 0.75 * over) * ridge, 0.92, far);
  diffuseColor.rgb = vec3(0.020, 0.021, 0.024) * cloth;
  float edge = abs(vRest.x) - 0.150, w = clamp(fwidth(edge), 0.0002, 0.004);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.82, 0.85), smoothstep(-w, w, edge + 0.006));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.016, 0.030), smoothstep(-w, w, edge));`;

// Steel drawn and polished along its length: the runners are mirrors, the frame a little duller.
const STEEL = `
  float grain = texture2D(uNoise, vec2((vRest.x + vRest.y) * 31.0, vRest.z * 0.9)).r;
  float knife = smoothstep(0.022, 0.012, vRest.y);
  diffuseColor.rgb *= mix(0.80 + 0.30 * grain, 1.0, knife);`;

// The rubber: the saddle pad is closed foam under grip tape, the bumpers and the taped rails plain.
const RUBBER = `
  float pad = smoothstep(0.135, 0.128, abs(vRest.x)) * smoothstep(0.094, 0.099, vRest.y) * smoothstep(0.125, 0.112, vRest.y);
  vec2 grit = vRest.xz / 0.0045;
  float stud = smoothstep(0.42, 0.18, length(fract(grit + vec2(0.5 * mod(floor(grit.y), 2.0), 0.0)) - 0.5));
  stud *= 1.0 - clamp(fwidth(grit.x) * 0.8, 0.0, 1.0);
  float seam = smoothstep(0.004, 0.0015, abs(abs(vRest.x) - 0.112)) * (0.5 + 0.5 * step(0.5, fract(vRest.z / 0.008)));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.050, 0.053, 0.060) + 0.030 * stud + vec3(0.30, 0.31, 0.33) * seam, pad);`;

export function createRider(nodes) {
  const geometry = (name) => {
    const { attributes: a, index } = nodes[name].prims[0];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.POSITION, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.NORMAL, 3));
    const n = a.POSITION.length / 3, worn = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) worn.set([a._AO ? a._AO[i] : 1, a._PART ? a._PART[i] : 0, a._CUFF ? a._CUFF[i] : -1], i * 3);
    g.setAttribute('aWorn', new THREE.BufferAttribute(worn, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    return g;
  };
  const solid = (name, mat) => {
    const mesh = new THREE.Mesh(geometry(name), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };

  const group = new THREE.Group(), sled = new THREE.Group(), figure = new THREE.Group(), caked = { value: 0 };
  const steel = material({ color: 0xc3c8ce, roughness: 0.2, metalness: 1 }, 'steel', STEEL);
  sled.add(
    solid('pan', material({ roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.08 }, 'pan', PAN)),
    solid('steel', steel),
    solid('bumpers', material({ color: 0x15171a, roughness: 0.7 }, 'rubber', RUBBER)),
  );
  /* What holds it together: a clamp with two bolt heads where each post meets its runner, and the
     ballast bar slung under the pan between the posts. */
  const fitted = (g) => {
    g.setAttribute('aWorn', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).map((_, i) => [0.8, 0, -1][i % 3]), 3));
    const mesh = new THREE.Mesh(g, steel);
    mesh.castShadow = mesh.receiveShadow = true;
    sled.add(mesh);
    return mesh;
  };
  for (const x of [-0.19, 0.19]) for (const z of [-0.30, 0.30]) {
    fitted(new THREE.BoxGeometry(0.026, 0.017, 0.046)).position.set(x, 0.0125, z);
    for (const dz of [-0.014, 0.014]) fitted(new THREE.CylinderGeometry(0.0042, 0.0042, 0.006, 6)).position.set(x, 0.0235, z + dz);
  }
  fitted(new THREE.BoxGeometry(0.05, 0.016, 0.52)).position.set(0, 0.03, 0);

  // The dark under the sled, which no shadow map is fine enough to hold.
  const under = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.9).rotateX(-Math.PI / 2).translate(0, 0.004, -0.12), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; void main() { float d = length(max(abs(vUv) - vec2(0.16, 0.42), 0.0) / vec2(0.84, 0.58)); gl_FragColor = vec4(0.01, 0.03, 0.06, 0.62 * pow(max(0.0, 1.0 - d), 2.0)); }',
  }));
  under.renderOrder = 2;
  sled.add(under);

  const bones = {}, rest = {};
  const { joints } = nodes.body.extras;
  for (const [name, parent] of BONES) {
    const bone = bones[name] = new THREE.Bone();
    rest[name] = new THREE.Vector3(...joints[name]);
    bone.position.copy(rest[name]);
    if (parent) { bone.position.sub(rest[parent]); bones[parent].add(bone); }
  }
  const body = geometry('body');
  const { _BONE: b, _WEIGHT: w } = nodes.body.prims[0].attributes;
  body.setAttribute('skinIndex', new THREE.BufferAttribute(b, 4));
  body.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
  const suit = new THREE.SkinnedMesh(body, material({ roughness: 0.37 }, 'suit', SUIT, caked));
  suit.add(bones.pelvis);
  suit.updateMatrixWorld(true);
  suit.bind(new THREE.Skeleton(BONES.map(([name]) => bones[name])));
  suit.castShadow = suit.receiveShadow = true;
  suit.frustumCulled = false;
  const helmet = new THREE.Group();
  helmet.add(
    solid('helmet', material({ roughness: 0.16 }, 'shell', SHELL)),
    solid('visor', material({ color: 0x2a3340, roughness: 0.06, metalness: 1 }, 'visor')),
    solid('trim', material({ color: 0x101114, roughness: 0.5 }, 'rubber')),
  );
  bones.head.add(helmet);
  figure.add(suit);
  group.add(sled, figure);

  const basis = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();

  /* An arm bent so its palm comes to a point in the sled's frame: the hands
     hold the saddle rails whatever the rest of the body does. */
  const span = {}, palm = new THREE.Vector3(), pole = new THREE.Vector3(), upper = new THREE.Vector3(), lower = new THREE.Vector3();
  const turnArm = new THREE.Quaternion(), turnFore = new THREE.Quaternion();
  for (const side of 'LR') {
    const arm = rest['fore' + side].clone().sub(rest['arm' + side]), fore = new THREE.Vector3(...joints['hand' + side]).sub(rest['fore' + side]);
    span[side] = { arm: arm.length(), fore: fore.length(), armWay: arm.normalize(), foreWay: fore.normalize() };
  }
  const hold = (side, point, weight) => {
    if (weight <= 0) return;
    const { arm, fore, armWay, foreWay } = span[side];
    palm.copy(point);
    bones.chest.worldToLocal(group.localToWorld(palm)).sub(bones['arm' + side].position);
    const far = Math.min(arm + fore - 0.004, Math.max(Math.abs(arm - fore) + 0.004, palm.length()));
    palm.normalize();
    const bend = Math.acos((arm * arm + far * far - fore * fore) / (2 * arm * far));
    pole.set(side === 'L' ? 0.7 : -0.7, 0.2, -1).addScaledVector(palm, -pole.dot(palm)).normalize();      // the elbow goes back and out
    upper.copy(palm).multiplyScalar(Math.cos(bend)).addScaledVector(pole, Math.sin(bend));
    turnArm.setFromUnitVectors(armWay, upper);
    lower.copy(palm).multiplyScalar(far).addScaledVector(upper, -arm).normalize().applyQuaternion(turnFore.copy(turnArm).invert());
    turnFore.setFromUnitVectors(foreWay, lower);
    bones['arm' + side].quaternion.slerp(turnArm, weight);
    bones['fore' + side].quaternion.slerp(turnFore, weight);
  };
  // where the hands go: the right one pushes on the near rail, then both hold the rails beside the hips
  const PUSH_GRIP = new THREE.Vector3(0.213, 0.170, -0.10), RIDE_GRIP = new THREE.Vector3(0.214, 0.150, -0.235), grip = new THREE.Vector3();
  const soles = [['footL', new THREE.Vector3(0, -0.068, 0.10)], ['footL', new THREE.Vector3(0, -0.068, -0.05)], ['footR', new THREE.Vector3(0, -0.068, 0.10)], ['footR', new THREE.Vector3(0, -0.068, -0.05)]];
  const sole = new THREE.Vector3();

  /* The figure laid over a fallen slider's joints (js/ragdoll.js): the trunk by its shoulders and hips,
     each limb swung to where its far joint is. */
  const J = (name) => new THREE.Vector3(...joints[name]);
  const frame = (left, right, low, high, out) => {
    x.subVectors(left, right).normalize();
    y.subVectors(high, low);
    z.crossVectors(x, y).normalize();
    y.crossVectors(z, x);
    return out.setFromRotationMatrix(basis.makeBasis(x, y, z));
  };
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), pd = new THREE.Vector3(), way = new THREE.Vector3();
  const hipsAt = J('thighL').add(J('thighR')).multiplyScalar(0.5), armsAt = J('armL').add(J('armR')).multiplyScalar(0.5);
  const trunkRest = frame(J('thighL'), J('thighR'), hipsAt, armsAt, new THREE.Quaternion()).invert();
  const fromHips = rest.pelvis.clone().sub(hipsAt);
  const limbRest = {};
  for (const [bone, from, to] of [['head', 'chest', 'head'], ['armL', 'armL', 'foreL'], ['armR', 'armR', 'foreR'], ['foreL', 'foreL', 'handL'], ['foreR', 'foreR', 'handR'],
    ['thighL', 'thighL', 'shinL'], ['thighR', 'thighR', 'shinR'], ['shinL', 'shinL', 'footL'], ['shinR', 'shinR', 'footR']]) limbRest[bone] = J(to).sub(J(from)).normalize();
  limbRest.head.set(0, 1, 0.05).normalize();
  const trunk = new THREE.Quaternion(), chestQ = new THREE.Quaternion(), parentQ = new THREE.Quaternion(), inverse = new THREE.Quaternion(), local = new THREE.Quaternion();
  const sledRest = new THREE.Vector3(0, 0.06, -0.07);
  let ragged = false;
  function rag(p) {
    const P = (i, out) => out.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    ragged = true;
    group.position.set(0, 0, 0); group.quaternion.identity();
    figure.position.set(0, 0, 0); figure.quaternion.identity();
    // joints: 0 head, 1 2 shoulders, 3 4 hips, 5 6 elbows, 7 8 hands, 9 10 knees, 11 12 feet; then the sled's corners
    P(3, pa); P(4, pb); pc.addVectors(pa, pb).multiplyScalar(0.5);
    P(1, way); pd.copy(way); P(2, way); pd.add(way).multiplyScalar(0.5);
    frame(pa, pb, pc, pd, trunk).multiply(trunkRest);
    bones.pelvis.quaternion.copy(trunk);
    bones.pelvis.position.copy(fromHips).applyQuaternion(trunk).add(pc);
    // The chest turns with the shoulders, and the trunk is stiff enough that it is the same turn.
    bones.chest.quaternion.identity();
    chestQ.copy(trunk);
    const swing = (bone, from, to, parent) => {
      P(to, way); way.sub(P(from, pa)).normalize().applyQuaternion(inverse.copy(parent).invert());
      bones[bone].quaternion.setFromUnitVectors(limbRest[bone], way);
      return local.copy(parent).multiply(bones[bone].quaternion);
    };
    // The head: from between the shoulders to where the head is.
    P(0, way).sub(pd).normalize().applyQuaternion(inverse.copy(chestQ).invert());
    bones.head.quaternion.setFromUnitVectors(limbRest.head, way);
    parentQ.copy(swing('armL', 1, 5, chestQ)); swing('foreL', 5, 7, parentQ);
    parentQ.copy(swing('armR', 2, 6, chestQ)); swing('foreR', 6, 8, parentQ);
    parentQ.copy(swing('thighL', 3, 9, trunk)); swing('shinL', 9, 11, parentQ);
    parentQ.copy(swing('thighR', 4, 10, trunk)); swing('shinR', 10, 12, parentQ);
    bones.footL.rotation.set(0.5, 0, 0); bones.footR.rotation.set(0.5, 0, 0);
    // The sled, by its corners: front left, front right, back left, back right.
    P(13, pa); P(14, pb); pc.addVectors(P(15, way), P(16, pd)).multiplyScalar(0.5); pd.addVectors(pa, pb).multiplyScalar(0.5);
    x.subVectors(pa, pb).normalize(); z.subVectors(pd, pc).normalize(); y.crossVectors(z, x).normalize(); x.crossVectors(y, z);
    sled.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z));
    sled.position.addVectors(pc, pd).multiplyScalar(0.5).sub(way.copy(sledRest).applyQuaternion(sled.quaternion));
    group.updateMatrixWorld(true);
  }


  /* A leg bent so its ankle comes to a point in the sled's frame, the knee ahead, and the sole
     turned `toe` radians down from level there. */
  const legs = {}, KNEE = new THREE.Vector3(0, 0.3, 1), ankle = new THREE.Vector3(), level = new THREE.Quaternion(), AXIS_X = new THREE.Vector3(1, 0, 0);
  for (const side of 'LR') {
    const thigh = rest['shin' + side].clone().sub(rest['thigh' + side]), shin = rest['foot' + side].clone().sub(rest['shin' + side]);
    legs[side] = { thigh: thigh.length(), shin: shin.length(), thighWay: thigh.normalize(), shinWay: shin.normalize() };
  }
  const stand = (side, point, toe) => {
    const { thigh, shin, thighWay, shinWay } = legs[side];
    palm.copy(point); bones.pelvis.worldToLocal(group.localToWorld(palm));
    pole.copy(point).add(KNEE); bones.pelvis.worldToLocal(group.localToWorld(pole)).sub(palm);
    palm.sub(bones['thigh' + side].position);
    const far = Math.min(thigh + shin - 0.004, Math.max(Math.abs(thigh - shin) + 0.004, palm.length()));
    palm.normalize();
    const bend = Math.acos((thigh * thigh + far * far - shin * shin) / (2 * thigh * far));
    pole.addScaledVector(palm, -pole.dot(palm)).normalize();
    upper.copy(palm).multiplyScalar(Math.cos(bend)).addScaledVector(pole, Math.sin(bend));
    turnArm.setFromUnitVectors(thighWay, upper);
    lower.copy(palm).multiplyScalar(far).addScaledVector(upper, -thigh).normalize().applyQuaternion(turnFore.copy(turnArm).invert());
    turnFore.setFromUnitVectors(shinWay, lower);
    bones['thigh' + side].quaternion.copy(turnArm);
    bones['shin' + side].quaternion.copy(turnFore);
    level.copy(bones.pelvis.quaternion).multiply(turnArm).multiply(turnFore).invert();
    bones['foot' + side].quaternion.copy(level).multiply(turnFore.setFromAxisAngle(AXIS_X, toe));
  };

  const loose = createLoose(), feel = { s: 0, q: 0, yaw: 0, load: 1, lift: 0, speed: 0, rub: 0, steer: 0, toes: 0, look: 0 };
  const fL = {}, fR = {}, weights = new Float32Array(DIVE_AT.length), euler = new THREE.Euler(), aim = new THREE.Quaternion(), at = new THREE.Vector3();
  const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
  const PRONE_KEY = { ...PRONE, root: [PRONE.root[0], PRONE.root[1], PRONE.root[2], PRONE.root[3]] };
  const keyed = (name, i) => { let v = 0; for (let k = 0; k < weights.length; k++) if (weights[k]) v += weights[k] * (DIVE[k] || PRONE_KEY)[name][i]; return v; };
  const LEGS = ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'], TRUNK = ['chest', 'head'];

  /* Where the thirteen joints js/ragdoll.js knows are, as the figure is posed now, in the sled's frame:
     a slider who comes off leaves from there. */
  const HEAD_UP = new THREE.Vector3(0, 0.11, 0.0), handOff = { L: J('handL').sub(rest.foreL), R: J('handR').sub(rest.foreR) };
  const JOINT_AT = [['head', HEAD_UP], ['armL'], ['armR'], ['thighL'], ['thighR'], ['foreL'], ['foreR'], ['foreL', handOff.L], ['foreR', handOff.R], ['shinL'], ['shinR'], ['footL'], ['footR']];
  function jointsNow(out) {
    group.updateMatrixWorld(true);
    JOINT_AT.forEach(([bone, off], i) => {
      if (off) bones[bone].localToWorld(pa.copy(off)); else bones[bone].getWorldPosition(pa);
      group.worldToLocal(pa);
      out[i * 3] = pa.x; out[i * 3 + 1] = pa.y; out[i * 3 + 2] = pa.z;
    });
    return out;
  }

  return {
    rag, joints: jointsNow,
    /* How much snow is packed into the suit, 0..1. */
    caked,
    group, sled, figure, helmet, eye: bones.head, soft: loose,
    place(pos, dir, up) {
      if (ragged) {
        ragged = false;
        figure.position.set(0, 0, 0); figure.quaternion.identity(); sled.position.set(0, 0, 0); sled.quaternion.identity();
        bones.pelvis.quaternion.identity(); bones.chest.quaternion.identity();
      }
      z.fromArray(dir); y.fromArray(up);
      x.crossVectors(y, z).normalize(); z.crossVectors(x, y);
      basis.makeBasis(x, y, z);
      group.quaternion.setFromRotationMatrix(basis);
      group.position.fromArray(pos);
    },
    /* on: 0 running beside the sled, 1 lying on it. stride: phase of the run. speed: m/s.
       time and dt: the clock and how long since the last pose. sled: what the sled is doing,
       for the body to answer (s, q, yaw, load, lift, rub). cheer: a fist in the air for a medal. */
    pose({ on = 1, stride = 0, speed = 0, steer = 0, toes = 0, load = 1, time = 0, dt = 0, flail = 0, cheer = 0, sled = null, look = 0 }) {
      const ease = smooth((on - 0.72) / 0.28), into = smooth(on / 0.34), up = 1 - into;
      let pitch = PRONE.root[3], twist = 0;

      if (on >= 1) {
        for (const [name] of BONES) if (name !== 'pelvis') bones[name].rotation.set(PRONE[name][0], PRONE[name][1], PRONE[name][2]);
        bones.pelvis.position.set(PRONE.root[0], PRONE.root[1], PRONE.root[2]);
        bones.pelvis.rotation.set(pitch, 0, 0);
      } else {
        /* Running: a sprinter bent to the sled, the hips the highest point and the back sloping down to the
           hand on the saddle; the other arm drives, back and up over the hips and forward to the chin. */
        const pace = Math.min(1, speed / 11), go = smooth(speed / 2.4), arms = Math.min(1, speed / 4);
        const pL = stride / (Math.PI * 2) + 0.1;
        footAt(pL, speed, fL); footAt(pL + 0.5, speed, fR);
        const beat = (pL - fL.contact / 2) * Math.PI * 2, swing = Math.sin(beat);
        // On the block: crouched, feet apart on the ice, rocking the sled in its grooves.
        const rock = (1 - go) * Math.sin(time * 2.6) * 0.022;
        pitch = 1.50 + 0.33 * go;
        twist = 0.10 * pace * swing;
        bones.pelvis.position.set(0.44 - 0.02 * go, 0.655 + 0.235 * go - 0.03 * pace * Math.cos(beat * 2) * go, -0.57 + 0.07 * go + rock);
        bones.pelvis.rotation.set(pitch, twist, 0.05 * pace * swing);
        bones.chest.rotation.set(-0.06 + 0.10 * (1 - go), -twist * 1.7, 0.07);
        bones.head.rotation.set(-1.32 + 0.25 * (1 - go), twist * 0.7, 0);
        // The free arm drives: forward and folded as its own leg goes back, back and longer as the leg comes through.
        const reachA = (-0.75 + swing * 1.35) * arms - 0.5 * (1 - arms), fold = 1.25 + (-0.35 + 0.70 * swing) * arms;
        level.copy(bones.pelvis.quaternion).multiply(bones.chest.quaternion).invert();
        upper.set(0.10, -Math.cos(reachA), Math.sin(reachA)).normalize().applyQuaternion(level);
        bones.armL.quaternion.setFromUnitVectors(span.L.armWay, upper);
        lower.set(-0.06, -Math.cos(reachA + fold), Math.sin(reachA + fold)).normalize().applyQuaternion(level).applyQuaternion(aim.copy(bones.armL.quaternion).invert());
        bones.foreL.quaternion.setFromUnitVectors(span.L.foreWay, lower);
        bones.armR.rotation.set(PUSH.armR[0], PUSH.armR[1], PUSH.armR[2]); bones.foreR.rotation.set(PUSH.foreR[0], PUSH.foreR[1], PUSH.foreR[2]);
        group.updateMatrixWorld(true);
        const wide = 0.125 - 0.03 * pace, hipZ = bones.pelvis.position.z;
        stand('L', ankle.set(bones.pelvis.position.x + wide, fL.y * go + 0.068 * (1 - go), hipZ + fL.z * go + 0.24 * (1 - go)), fL.toe * go);
        stand('R', ankle.set(bones.pelvis.position.x - wide, fR.y * go + 0.105 * (1 - go), hipZ + fR.z * go - 0.40 * (1 - go)), fR.toe * go + 0.45 * (1 - go));

        /* Getting on: the last step with both hands on the sled, over it chest first with the heels up, down, lying. */
        if (on > 0) {
          through(DIVE_AT, on, weights);
          for (const name of TRUNK) { aim.setFromEuler(euler.set(keyed(name, 0), keyed(name, 1), keyed(name, 2))); bones[name].quaternion.slerp(aim, into); }
          for (const name of LEGS) { aim.setFromEuler(euler.set(keyed(name, 0), keyed(name, 1), keyed(name, 2))); bones[name].quaternion.slerp(aim, into); }
          bones.pelvis.position.lerp(at.set(keyed('root', 0), keyed('root', 1), keyed('root', 2)), into);
          bones.pelvis.quaternion.slerp(aim.setFromEuler(euler.set(keyed('root', 3), 0, 0)), into);
        }
      }

      /* Lying down the body answers the sled: see js/loose.js. */
      if (sled) {
        feel.s = sled.s; feel.q = sled.q; feel.yaw = sled.yaw; feel.load = load; feel.lift = sled.lift || 0; feel.speed = speed; feel.rub = sled.rub || 0;
        feel.steer = steer; feel.toes = toes; feel.look = look;
        loose.step(flail > 0 || on < 0.8 ? 0 : dt, feel, on);
      }
      if (ease > 0) {
        const L = loose.out, k = ease;
        bones.head.rotation.x += k * (0.14 + L.headDown);
        bones.head.rotation.y += k * (L.headTurn + L.headSide * 0.5);
        bones.head.rotation.z += k * L.headSide;
        bones.chest.rotation.y += k * L.twist;
        bones.chest.rotation.z += k * L.bend;
        bones.pelvis.rotation.y += k * L.roll;
        bones.pelvis.position.y += k * (L.lift - Math.min(4, L.press) * 0.002);
        bones.thighL.rotation.x += k * L.legL; bones.thighR.rotation.x += k * L.legR;
        bones.thighL.rotation.z += k * (L.swing * 0.55 + L.split * 0.3 + steer * 0.03); bones.thighR.rotation.z += k * (L.swing * 0.55 - L.split * 0.3 + steer * 0.03);
        bones.shinL.rotation.x += k * (L.kneeL + toes * 0.05 + Math.max(0, -steer) * -0.05); bones.shinR.rotation.x += k * L.kneeR;
        bones.footL.rotation.x += k * (-toes * 0.9 - L.kneeL * 0.6); bones.footR.rotation.x += k * (-toes * 0.9 - L.kneeR * 0.6);
      }

      if (cheer > 0) {
        bones.armR.rotation.x += 2.5 * cheer; bones.foreR.rotation.x += (0.5 + Math.sin(time * 9) * 0.25) * cheer;
        bones.head.rotation.x -= 0.45 * cheer;
      }

      // Thrown off: nothing holds the limbs, and each swings to its own time.
      if (flail > 0) {
        const swing = (name, rate, x, z, phase) => {
          bones[name].rotation.x += Math.sin(time * rate + phase) * x * flail;
          bones[name].rotation.z += Math.sin(time * rate * 0.77 + phase * 2.3) * z * flail;
        };
        swing('armL', 9.1, 1.1, 0.8, 0.4); swing('armR', 7.9, 1.1, 0.8, 2.9); swing('foreL', 12.3, 0.7, 0.2, 1.7); swing('foreR', 11.1, 0.7, 0.2, 4.1);
        swing('thighL', 8.3, 0.8, 0.35, 5.2); swing('thighR', 9.7, 0.8, 0.35, 0.9);
        bones.shinL.rotation.x += (0.6 + 0.6 * Math.sin(time * 10.7)) * flail; bones.shinR.rotation.x += (0.6 + 0.6 * Math.sin(time * 9.3 + 2.0)) * flail;
        swing('chest', 6.1, 0.3, 0.25, 3.3); swing('head', 7.3, 0.3, 0.3, 1.1);
      }

      // Running, no foot goes into the ice.
      group.updateMatrixWorld(true);
      if (up > 0) {
        let low = Infinity;
        for (const [foot, at] of soles) low = Math.min(low, group.worldToLocal(bones[foot].localToWorld(sole.copy(at))).y);
        if (low < 0) { bones.pelvis.position.y -= low * up; group.updateMatrixWorld(true); }
      }
      // The right hand pushes on the near rail and crosses to the far one as the body comes over; the left takes the near one.
      const cross = smooth((on - 0.22) / 0.4), slide = smooth((on - 0.5) / 0.5);
      grip.set(PUSH_GRIP.x + (-RIDE_GRIP.x - PUSH_GRIP.x) * cross, PUSH_GRIP.y + (RIDE_GRIP.y - PUSH_GRIP.y) * slide, PUSH_GRIP.z + (RIDE_GRIP.z - PUSH_GRIP.z) * slide);
      hold('R', grip, (1 - flail) * (1 - cheer));
      grip.set(RIDE_GRIP.x, PUSH_GRIP.y + (RIDE_GRIP.y - PUSH_GRIP.y) * slide, 0.02 + (RIDE_GRIP.z - 0.02) * slide);
      hold('L', grip, into * (1 - flail));
    },
  };
}
