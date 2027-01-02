import * as THREE from 'three';
import { dress } from './light.js';

/* The jumper: Alpenslide's athlete in a ski jumper's build and boots
   (fun/alpenslide/data/jumper.glb) under its helmet (rider.glb), both built by
   fun/alpenslide/tools/models/slider.py, posed here for the bar, the
   inrun, the air and the landing, with a pair of jumping skis on the feet. */

// The bones the game moves and what each hangs from, in the order the body is
// weighed by. Where the joints are comes with the body.
const BONES = [
  ['pelvis', null], ['chest', 'pelvis'], ['head', 'chest'], ['armL', 'chest'], ['foreL', 'armL'], ['armR', 'chest'], ['foreR', 'armR'],
  ['thighL', 'pelvis'], ['shinL', 'thighL'], ['footL', 'shinL'], ['thighR', 'pelvis'], ['shinR', 'thighR'], ['footR', 'shinR'],
];

const MARK = ['#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;'];  // see post.js

const flutter = { value: 0 };   // how hard the air pulls at the suit, 0 to 1

function material(options, key, colour, uniforms) {
  return dress(new THREE.MeshStandardMaterial(options), (shader) => {
    // Only cloth ripples: the skis and the helmet share this shader, and get a still 0.
    Object.assign(shader.uniforms, uniforms, { uFlutter: key === 'suit' ? flutter : { value: 0 } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aWorn; varying vec3 vRest, vRestN, vWorn; uniform float uClock, uFlutter;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position; vRestN = normal; vWorn = aWorn;
        // The suit is cut loose, and at speed the air runs ripples down it.
        if (aWorn.y < 0.5) transformed += normal * uFlutter * 0.007 * sin(dot(position, vec3(31.0, 47.0, 23.0)) + uClock * 55.0) * sin(position.y * 9.0 + uClock * 17.0);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest, vRestN, vWorn; uniform sampler2D uNoise, uArt;')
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
  float w = fwidth(p.y) + fwidth(p.x);
  #define EDGE(d) smoothstep(-w, w, d)
  if (vWorn.y > 2.5) c = vec3(0.03);
  else if (vWorn.y > 1.5) {
    // a jumping boot: white, a red cuff, a black toe
    c = mix(white, red, EDGE(p.y - 0.060));
    c = mix(c, black, EDGE(p.z - 0.125));
  } else {
    // a red yoke over the shoulders and down the arms, edged in white
    float yoke = p.y - 1.300 + ax * 0.34;
    c = mix(c, white, EDGE(yoke + 0.016)); c = mix(c, red, EDGE(yoke));
    if (p.y < 0.90) {
      float side = ax - 0.122 - (p.y - 0.5) * 0.072;
      c = mix(navy, white, EDGE(side + 0.010)); c = mix(c, red, EDGE(side));
    }
    // the start bib, front and back, printed to read the right way round from either side
    vec2 bib = vec2(p.x / 0.27 + 0.5, (p.y - 1.03) / 0.27);
    float onBib = step(abs(bib.x - 0.5), 0.5) * step(abs(bib.y - 0.5), 0.5) * step(0.05, abs(p.z)) * step(ax, 0.135);
    if (p.z < 0.0) bib.x = 1.0 - bib.x;
    c = mix(c, texture2D(uArt, bib).rgb, onBib);
    c = mix(c, black, smoothstep(-0.003, 0.003, vWorn.z + 0.025));          // gloves
    if (p.y > 1.462 && ax < 0.09) c = black;
  }
  diffuseColor.rgb = c;
  // fine knit, and the creases a tight suit pulls at the joints
  float knit = texture2D(uNoise, vRest.xy * 9.0 + vRest.z * 7.0).g;
  diffuseColor.rgb *= 0.86 + 0.28 * knit;`;

const SHELL = `
  vec3 p = vRest;
  vec3 c = vec3(0.60, 0.016, 0.030);
  float band = abs(p.x) - 0.024 - max(0.0, 0.16 - p.y) * 0.10;
  float w = fwidth(band);
  c = mix(vec3(0.82, 0.84, 0.87), c, smoothstep(-w, w, band));
  float low = p.y - 0.082 + p.z * 0.16;
  c = mix(vec3(0.013, 0.028, 0.075), c, smoothstep(-w, w, low));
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

/* The start bib: a number under the sponsor's band. */
function bibArt() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d');
  c.fillStyle = '#f4f6f8'; c.fillRect(0, 0, 256, 256);
  c.fillStyle = '#0e3a7a'; c.fillRect(0, 0, 256, 58); c.fillRect(0, 244, 256, 12);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = '#fff'; c.font = '700 40px "Barlow Condensed", "Arial Narrow", sans-serif';
  c.fillText('PROTOCODUS', 128, 31);
  c.fillStyle = '#10243d'; c.font = '700 170px "Barlow Condensed", "Arial Narrow", sans-serif';
  c.fillText('27', 128, 158);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/* What is printed on a ski, tail to tip. */
function skiArt() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048; canvas.height = 96;
  const c = canvas.getContext('2d'), W = 2048, H = 96, at = (z) => ((z + 0.95) / 2.52) * W;   // z: metres along the ski
  const sheet = c.createLinearGradient(0, 0, W, 0);
  sheet.addColorStop(0, '#f2b705'); sheet.addColorStop(0.55, '#f7d406'); sheet.addColorStop(1, '#fbe94a');
  c.fillStyle = sheet; c.fillRect(0, 0, W, H);
  c.fillStyle = '#0b0c0e';
  c.fillRect(0, 0, at(-0.80), H);                                  // tail
  c.fillRect(0, 0, W, 5); c.fillRect(0, H - 5, W, 5);               // edges
  for (const y of [15, H - 19]) c.fillRect(at(-0.80), y, W, 4);     // pinstripes
  // the tip: black, cut in with chevrons
  c.beginPath(); c.moveTo(at(1.26), 0); c.lineTo(at(1.34), H / 2); c.lineTo(at(1.26), H); c.lineTo(W, H); c.lineTo(W, 0); c.fill();
  c.fillStyle = '#f7d406';
  for (const z of [1.38, 1.44]) { c.beginPath(); c.moveTo(at(z), 22); c.lineTo(at(z + 0.045), H / 2); c.lineTo(at(z), H - 22); c.lineTo(at(z + 0.02), H - 22); c.lineTo(at(z + 0.065), H / 2); c.lineTo(at(z + 0.02), 22); c.fill(); }
  // the plate the binding stands on, and the red band ahead of it
  c.fillStyle = '#16181b'; c.fillRect(at(-0.08), 12, at(0.32) - at(-0.08), H - 24);
  c.fillStyle = '#c8102e'; c.fillRect(at(0.40), 5, at(0.44) - at(0.40), H - 10);
  c.fillStyle = '#0b0c0e'; c.textBaseline = 'middle';
  c.font = 'italic 800 58px "Barlow Condensed", "Arial Narrow", sans-serif';
  c.textAlign = 'center'; c.fillText('ALPENJUMP', at(0.86), H / 2 + 3);
  c.font = '700 30px "Barlow Condensed", "Arial Narrow", sans-serif';
  c.fillText('PROTOCODUS', at(-0.48), H / 2 + 2);
  c.fillText('252 CM', at(-0.70), H / 2 + 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  return map;
}

/* A jumping ski: long, wide, turned up at the tip. Laid out in the foot's own
   space, with the snow `ankle` metres under the joint. */
function skiGeometry(ankle) {
  const g = new THREE.BoxGeometry(0.112, 0.014, 2.52, 1, 1, 28), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), lift = Math.max(0, z - 0.93);
    p.setY(i, p.getY(i) + lift * lift * 0.95);
    p.setX(i, p.getX(i) * (1 - Math.max(0, z - 1.12) * 2.2));
  }
  g.computeVertexNormals();
  g.translate(0.008, 0.007 - ankle, 0.31);
  // aWorn for the shared material: open to the sky, no part, no cuff
  const worn = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) worn.set([1, 0, -1], i * 3);
  g.setAttribute('aWorn', new THREE.BufferAttribute(worn, 3));
  return g;
}

export function createJumper(nodes) {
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
  const group = new THREE.Group();
  const bones = {}, rest = {};
  const { joints } = nodes.jumper.extras, ankle = joints.footL[1];
  for (const [name, parent] of BONES) {
    const bone = bones[name] = new THREE.Bone();
    rest[name] = new THREE.Vector3(...joints[name]);
    bone.position.copy(rest[name]);
    if (parent) { bone.position.sub(rest[parent]); bones[parent].add(bone); }
  }
  const body = geometry('jumper');
  const { _BONE: b, _WEIGHT: w } = nodes.jumper.prims[0].attributes;
  body.setAttribute('skinIndex', new THREE.BufferAttribute(b, 4));
  body.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
  const suit = new THREE.SkinnedMesh(body, material({ roughness: 0.46 }, 'suit', SUIT, { uArt: { value: bibArt() } }));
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
  const skiStuff = material({ roughness: 0.22 }, 'ski', `
    float top = step(0.5, normalize(vRestN).y);
    // the top sheet is printed (see skiArt); the sides are black, with a steel edge along the snow
    vec3 c = texture2D(uArt, vec2((vRest.z + 0.95) / 2.52, (vRest.x - 0.008) / 0.112 + 0.5)).rgb;
    diffuseColor.rgb = mix(vec3(0.02), c, top);`, { uArt: { value: skiArt() } });
  const skis = ['footL', 'footR'].map((name) => {
    const ski = new THREE.Mesh(skiGeometry(ankle), skiStuff);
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
      flutter.value = Math.min(1, (jump.phase === 'flight' ? Math.hypot(...jump.vel) : jump.speed) / 28);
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
      bones.pelvis.position.copy(rest.pelvis);
      group.updateMatrixWorld(true);
      inverse.copy(group.matrixWorld).invert();
      let low = Infinity, back = 0;
      for (const side of ['L', 'R']) { at.setFromMatrixPosition(bones['foot' + side].matrixWorld).applyMatrix4(inverse); if (at.y < low) low = at.y; back += at.z / 2; }
      bones.pelvis.position.y += ankle - low;
      bones.pelvis.position.z -= planted ? back : back + 0.1;
      group.updateMatrixWorld(true);
    },
  };
}
