/* The slider and the sled. The meshes come from tools/models/slider.py; the
   poses are set here: pushing off beside the sled, diving on, and lying on it. */
import * as THREE from 'three';
import { dress } from './light.js';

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
  thighL: [-0.035, 0, -0.045], shinL: [0.02, 0, 0], footL: [0.95, 0, 0], thighR: [-0.035, 0, 0.045], shinR: [0.02, 0, 0], footR: [0.95, 0, 0],
};
const PUSH = {
  root: [0.44, 0.72, -0.42, 1.02], chest: [0.34, 0, 0.10], head: [-0.95, 0, 0],
  armL: [-1.25, 0, -0.30], foreL: [-0.75, 0, 0.20], armR: [-1.28, 0, -0.42], foreR: [-0.10, 0, -0.30],
  thighL: [0, 0, 0], shinL: [0, 0, 0], footL: [0.1, 0, 0], thighR: [0, 0, 0], shinR: [0, 0, 0], footR: [0.1, 0, 0],
};

const MARK = ['#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;'];  // see post.js

function material(options, key, colour, caked) {
  return dress(new THREE.MeshStandardMaterial(options), (shader) => {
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
  // fine knit, and the creases a tight suit pulls at the joints
  float knit = texture2D(uNoise, vRest.xy * 9.0 + vRest.z * 7.0).g;
  diffuseColor.rgb *= 0.86 + 0.28 * knit;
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

const PAN = `
  diffuseColor.rgb = vec3(0.020, 0.021, 0.024);
  if (abs(vRest.x) > 0.150) diffuseColor.rgb = vec3(0.56, 0.016, 0.030);`;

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
  const suit = new THREE.SkinnedMesh(body, material({ roughness: 0.46 }, 'suit', SUIT, caked));
  suit.add(bones.pelvis);
  suit.updateMatrixWorld(true);
  suit.bind(new THREE.Skeleton(BONES.map(([name]) => bones[name])));
  suit.castShadow = suit.receiveShadow = true;
  suit.frustumCulled = false;
  const helmet = new THREE.Group();
  helmet.add(
    solid('helmet', material({ roughness: 0.16 }, 'shell', SHELL)),
    solid('visor', material({ color: 0xff9a3c, roughness: 0.05, metalness: 1 }, 'visor')),
    solid('trim', material({ color: 0x101114, roughness: 0.5 }, 'rubber')),
  );
  bones.head.add(helmet);
  figure.add(suit);
  group.add(sled, figure);

  const TAU = Math.PI * 2;
  const basis = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
  const mixed = (name, i, on) => PUSH[name][i] + (PRONE[name][i] - PUSH[name][i]) * on;

  /* An arm bent so its palm comes to a point in the sled's frame: the hands
     hold the saddle rails whatever the rest of the body does. */
  const span = {}, palm = new THREE.Vector3(), pole = new THREE.Vector3(), upper = new THREE.Vector3(), lower = new THREE.Vector3();
  const turnArm = new THREE.Quaternion(), turnFore = new THREE.Quaternion();
  for (const [first, second, end] of [['armL', 'foreL', 'handL'], ['armR', 'foreR', 'handR'], ['thighL', 'shinL', 'footL'], ['thighR', 'shinR', 'footR']]) {
    const arm = rest[second].clone().sub(rest[first]), fore = new THREE.Vector3(...joints[end]).sub(rest[second]);
    span[first] = { arm: arm.length(), fore: fore.length(), armWay: arm.normalize(), foreWay: fore.normalize() };
  }
  /* A limb of two bones bent so its end comes to a point in the sled's frame. The joint between
     them goes toward `pole`, which the caller sets in the frame the limb hangs from. */
  const reach = (first, second, point, weight) => {
    const { arm, fore, armWay, foreWay } = span[first];
    const top = bones[first];
    palm.copy(point);
    top.parent.worldToLocal(group.localToWorld(palm)).sub(top.position);
    const far = Math.min(arm + fore - 0.004, Math.max(Math.abs(arm - fore) + 0.004, palm.length()));
    palm.normalize();
    const bend = Math.acos((arm * arm + far * far - fore * fore) / (2 * arm * far));
    pole.addScaledVector(palm, -pole.dot(palm)).normalize();
    upper.copy(palm).multiplyScalar(Math.cos(bend)).addScaledVector(pole, Math.sin(bend));
    turnArm.setFromUnitVectors(armWay, upper);
    lower.copy(palm).multiplyScalar(far).addScaledVector(upper, -arm).normalize().applyQuaternion(turnFore.copy(turnArm).invert());
    turnFore.setFromUnitVectors(foreWay, lower);
    top.quaternion.slerp(turnArm, weight);
    bones[second].quaternion.slerp(turnFore, weight);
  };
  const hold = (side, point, weight) => {
    if (weight <= 0) return;
    pole.set(side === 'L' ? 0.7 : -0.7, 0.2, -1);      // the elbow goes back and out
    reach('arm' + side, 'fore' + side, point, weight);
  };
  // where the hands go: the right one pushes on the near rail, then both hold the rails beside the hips
  const PUSH_GRIP = new THREE.Vector3(0.213, 0.170, -0.10), RIDE_GRIP = new THREE.Vector3(0.214, 0.150, -0.235), grip = new THREE.Vector3();
  /* A leg of the sprint. phase: 0..1 of a stride, 0 as this foot lands. The foot is on the ice for
     `duty` of it, going back under the hips as fast as the ice does, then comes through low with the
     knee ahead of it. Sprinters run on the balls of their feet: the heel never comes down. */
  const ankle = new THREE.Vector3(), shank = new THREE.Quaternion(), flat = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
  const SOLE = 0.068, BALL = 0.10;       // the ball of the foot from the ankle: down and forward
  const stepLeg = (side, phase, duty, sweep, lift, weight) => {
    const front = sweep * 0.24;
    let along, high = 0, toe;
    if (phase < duty) {
      const t = phase / duty;
      along = front - sweep * t; toe = 0.2 + 0.75 * t * t;
    } else {
      const u = (phase - duty) / (1 - duty), e = u * u * (3 - 2 * u);
      along = front - sweep * (1 - e) + Math.sin(Math.PI * u) * sweep * 0.10;
      high = lift * Math.sin(Math.PI * Math.pow(u, 0.8)); toe = 0.95 - 0.75 * e + Math.sin(Math.PI * u) * 0.3;
    }
    const hip = bones.pelvis.position, thigh = 'thigh' + side;
    ankle.set(hip.x + (side === 'L' ? 0.11 : -0.11), high + SOLE * Math.cos(toe) + BALL * Math.sin(toe), hip.z + along - BALL * Math.cos(toe) + BALL);
    pole.set(side === 'L' ? 0.12 : -0.12, 0.25, 1).applyQuaternion(shank.copy(bones.pelvis.quaternion).invert());      // the knee goes forward
    reach(thigh, 'shin' + side, ankle, weight);
    shank.copy(bones.pelvis.quaternion).multiply(bones[thigh].quaternion).multiply(bones['shin' + side].quaternion).invert();
    bones['foot' + side].quaternion.slerp(shank.multiply(flat.setFromAxisAngle(X, toe)), weight);
  };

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

  return {
    rag,
    /* How much snow is packed into the suit, 0..1. */
    caked,
    group, sled, figure, helmet, eye: bones.head,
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
    /* on: 0 running beside the sled, 1 lying on it. stride: phase of the run.
       shake: how hard the ice rattles. cheer: a fist in the air for a medal. pace: 0 standing, 1 a full sprint.
       landed: seconds since the slider came down on the sled.
       swing, bounce: how far the trailing legs are thrown sideways and up, in radians. */
    pose({ on = 1, stride = 0, pace = 0, steer = 0, toes = 0, load = 1, shake = 0, time = 0, flail = 0, cheer = 0, landed = 9, swing = 0, bounce = 0 }) {
      const ease = on * on * (3 - 2 * on), hop = Math.sin(on * Math.PI);
      for (const [name] of BONES) {
        if (name === 'pelvis') continue;
        bones[name].rotation.set(mixed(name, 0, ease), mixed(name, 1, ease), mixed(name, 2, ease));
      }
      // Running: how far along a stride each foot is, and how much of a run it is yet.
      const up = 1 - ease, go = Math.min(1, pace * 8) * up, phase = ((stride / TAU) % 1 + 1) % 1;
      const duty = 0.2 + 0.17 * (1 - pace) ** 3, twist = -Math.cos(TAU * (phase - 0.8)) * (0.10 + 0.12 * pace) * go;
      // The free arm drives against the legs, bent at the elbow, and the shoulders turn against the hips.
      bones.armL.rotation.x += (0.35 + Math.cos(TAU * (phase - 0.8)) * (0.7 + 0.4 * pace)) * go;
      bones.foreL.rotation.x += (-0.55 + Math.cos(TAU * (phase - 0.8)) * 0.4) * go;
      bones.chest.rotation.y -= twist * 1.7;
      bones.head.rotation.y += twist * 0.5;
      // On the block the slider is coiled: hips low, back flat, free arm cocked, breathing. Off it they come up as they gather speed.
      const set = up - go, low = set * 0.15 + go * (1 - pace) * 0.05, breath = Math.sin(time * 2.4) * set;
      bones.armL.rotation.x += set * 0.7; bones.foreL.rotation.x -= set * 0.5;
      bones.chest.rotation.x += breath * 0.025;
      // The hips drop into each landing and rise off each push.
      bones.pelvis.position.set(mixed('root', 0, ease), mixed('root', 1, ease) + hop * 0.34 - low + breath * 0.006 - Math.cos(2 * TAU * (phase - duty / 2)) * (0.015 + 0.02 * pace) * go, mixed('root', 2, ease));
      bones.pelvis.rotation.set(mixed('root', 3, ease) + low * 1.3 + Math.sin(2 * TAU * phase) * 0.03 * go, twist, Math.sin(TAU * (phase - 0.1)) * 0.05 * go);

      // Lying down: the head presses lower under load, a shoulder goes down to steer, a shoe drags.
      const press = Math.min(1, Math.max(0, load - 1) / 4);
      bones.head.rotation.x += ease * (0.16 * press + 0.14) + ease * Math.sin(time * 61) * 0.012 * shake;
      bones.head.rotation.y = ease * -steer * 0.10;
      bones.chest.rotation.y += ease * -steer * 0.13;
      bones.pelvis.position.y += ease * (Math.sin(time * 47) * 0.0022 * shake - press * 0.008);
      bones.shinL.rotation.x += ease * (toes * 0.05 + Math.max(0, -steer) * -0.05);
      bones.footL.rotation.x += ease * -toes * 0.9;
      bones.footR.rotation.x += ease * -toes * 0.9;
      bones.thighL.rotation.z += ease * (steer * 0.03 + swing);
      bones.thighR.rotation.z += ease * (steer * 0.03 + swing);
      bones.thighL.rotation.x += ease * bounce; bones.thighR.rotation.x += ease * bounce * 0.8;
      bones.shinL.rotation.x += ease * Math.abs(bounce) * 0.6; bones.shinR.rotation.x += ease * Math.abs(bounce) * 0.45;
      bones.chest.rotation.z += ease * -swing * 0.12;

      // Just landed on the sled: the chest goes into the saddle, the helmet nods and the legs kick up behind.
      if (landed < 1.2) {
        const jolt = Math.exp(-landed * 5) * Math.sin(landed * 9) * ease;
        bones.shinL.rotation.x += jolt * 0.9; bones.shinR.rotation.x += jolt * 0.65;
        bones.head.rotation.x += jolt * 0.35; bones.chest.rotation.x += jolt * 0.08;
        bones.pelvis.position.y -= jolt * 0.012;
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

      group.updateMatrixWorld(true);
      if (up > 0) {
        // half a step apart even at rest, as on the start block
        const sweep = 0.36 + 0.44 * pace, lift = (0.10 + 0.22 * pace) * go;
        stepLeg('L', phase, duty, sweep, lift, up); stepLeg('R', (phase + 0.5) % 1, duty, sweep, lift, up);
        group.updateMatrixWorld(true);
      }
      hold('R', grip.lerpVectors(PUSH_GRIP, RIDE_GRIP, ease).setX(PUSH_GRIP.x + (-RIDE_GRIP.x - PUSH_GRIP.x) * ease), (1 - flail) * (1 - cheer));
      hold('L', RIDE_GRIP, ease * (1 - flail));
    },
  };
}
