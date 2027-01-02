// Stands the shared people (figures.js) somewhere: by a bob run, at the foot of
// a kicker, on a terrace. Each game places its own spots and says what the
// people watch; who they are, what they wear and how they cheer is decided
// here from one number per person, so a crowd is the same on every visit.
//
// Every function takes the game's own three.js first.
import { RIG, carried, crowdDepth, crowdMaterial, dark, dressPerson, flags, greys, hairs, hats, jackets, lowers, models, person } from './figures.js';

export { RIG };

// What people wear in the snow.
const skiJackets = [0x8f2230, 0x1f3f66, 0xb98420, 0x2a5f50, 0x22262b, 0xa8502c, 0x6f8196, 0x4b3552, 0xcfcabd, 0x3a6c8f, 0x8f2f2a, 0x3c5c45, 0x35373d, 0x93a5b2, 0x5b6f3a, 0x23272e];
const skiLowers = [0x16181d, 0x1b2436, 0x23262c, 0x2c3442, 0x3a3d42, 0x2c3a2f, 0x1d1f24];
const woollens = [0x7e1c2a, 0xb9902e, 0x23303f, 0xcfc9bb, 0x2f7f7a, 0xa8502c, 0x1f3a5f, 0x2a5a48, 0x2b2b30, 0x5a5f66];

const dice = (seed, k) => {
  const v = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
const linear = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((c) => ((c / 255) <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));

/* Who the person with this number is: the cut of their clothes, their face,
   and what the shader is told about them. `options`: cold (dressed for the
   snow), children (their share), cheering (above 1, more do more than
   watch), flag (whether a few carry one). */
export function whoIs(seed, { cold = false, children = 0.07, cheering = 1, flag = false } = {}) {
  const r = (k) => dice(seed + 1, k), pick = (list, k) => list[Math.floor(r(k) * list.length)];
  const phase = r(1), child = r(2) < children, woman = !child && (phase * 91.7) % 1 < 0.42;
  const build = new Float32Array(4);
  dressPerson(build, 0, phase, { child, warm: !cold, cold });
  const outfit = build[3], cut = (woman ? 'w_' : 'm_') + (outfit === 4 ? 'tee' : outfit === 2 ? (woman ? 'sweater' : 'hoodie') : 'jacket');
  const face = cut[0] + [0.42, 0.82, 1].findIndex((limit) => r(3) < limit);
  const hat = r(4) < (cold ? 0.82 : 0.42), mood = r(5) ** (1 / cheering), carries = r(6);
  const pose = [0.08, 0.3, 0.55, 0.68, 0.76, 1].findIndex((limit) => mood < limit);
  // Grey hair goes with the oldest face.
  const hair = hat ? pick(cold ? woollens : hats, 7) : face.endsWith('2') ? pick(greys, 7) : r(8) < 0.3 ? pick(dark, 7) : pick(hairs, 7);
  return {
    cut, face, build, pose, child,
    tall: (0.9 + r(9) * 0.17) * (child ? 0.72 : 1),
    turn: (r(10) - 0.5) * 0.5,
    jacket: linear(pick(cold ? skiJackets : jackets, 11)),
    trousers: linear(pick(cold ? skiLowers : lowers, 12)),
    hair: linear(hair),
    look: [r(13) ** 3, pose, phase, (flag && carries < 0.06 ? 1 : carries > 0.55 ? 2 : 0) + (hat ? 0.25 : 0)],
  };
}

const FIELDS = [['build', 4], ['jacket', 3], ['trousers', 3], ['hair', 3], ['look', 4]];

/* The material, its shadow and the figures, made once for a crowd. */
function wardrobe(THREE, { uniforms, folds, advanced = true, cold = false, flag = null, wrap = null }) {
  const all = { uRain: { value: 0 }, ...uniforms, uCold: { value: cold ? 1 : 0 } };
  const material = crowdMaterial(THREE, { advanced }, all, folds), depth = crowdDepth(THREE, all);
  wrap?.(material, depth);
  const held = [false, true].map((far) => carried(THREE, far, flags[flag] ?? flags.bohemia));
  const shapes = new Map();
  return {
    material, depth, shapes,
    shapeOf(cut, face) {
      const key = cut + face;
      if (!shapes.has(key)) shapes.set(key, [false, true].map((far) => person(THREE, cut, face, models, far, held[Number(far)])));
      return shapes.get(key);
    },
    // Each draw needs only its own instance data: the figure's buffers are shared.
    own(figure) {
      const g = new THREE.BufferGeometry();
      for (const [name, attribute] of Object.entries(figure.attributes)) g.setAttribute(name, attribute);
      g.setIndex(figure.index);
      return g;
    },
    dispose() {
      material.dispose();
      depth.dispose();
      for (const [near, far] of shapes.values()) { near.dispose(); far.dispose(); }
    },
  };
}

function instanced(THREE, closet, cut, face, count, shadows) {
  const [near, far] = closet.shapeOf(cut, face).map(closet.own);
  const mesh = new THREE.InstancedMesh(near, closet.material, count);
  for (const [name, wide] of [...FIELDS, ['daylight', 1]]) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count * wide).fill(name === 'daylight' ? 1 : 0), wide);
    near.setAttribute(name, attribute);
    far.setAttribute(name, attribute);
  }
  mesh.userData = { near, far };
  mesh.customDepthMaterial = closet.depth;
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  return mesh;
}

const write = (mesh, i, who) => { for (const [name] of FIELDS) mesh.geometry.attributes[name].array.set(who[name], i * mesh.geometry.attributes[name].itemSize); };

/* People who stay where they are put. `groups`: lists of spots
   { x, y, z, facing, seed, tall }, each list drawn and hidden together.
   `uniforms`: uTime (seconds), uCar (what they watch: its place, and in w how
   fast it goes from 0 to 1), and uRain if it can rain. `folds` is the texture
   at figures.js's FOLDS, loaded without a colour space. `cold` dresses them
   for the snow. `flag` names one of figures.js's flags for the few who bring
   one. `wrap(material, depth)` lets the game hang its own light on the
   materials, and must keep what they do to their own shaders. */
export function standCrowd(THREE, { groups, shadows = true, children, cheering, ...options }) {
  const group = new THREE.Group();
  group.name = 'Spectators';
  const closet = wardrobe(THREE, options), { cold, flag } = options;
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), place = new THREE.Vector3(), size = new THREE.Vector3();
  const meshes = [], spots = [];
  for (const people of groups) {
    const sets = new Map();
    for (const spot of people) {
      const seed = spot.seed ?? spots.length, who = whoIs(seed, { cold, children, cheering, flag: Boolean(flag) });
      const key = who.cut + who.face;
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push({ spot, who });
      spots.push({ ...spot, seed, tall: spot.tall ?? who.tall, pose: who.pose });
    }
    for (const set of sets.values()) {
      const mesh = instanced(THREE, closet, set[0].who.cut, set[0].who.face, set.length, shadows);
      set.forEach(({ spot, who }, i) => {
        matrix.compose(place.set(spot.x, spot.y - 0.02, spot.z), turn.setFromAxisAngle(up, spot.facing + who.turn), size.setScalar(spot.tall ?? who.tall));
        mesh.setMatrixAt(i, matrix);
        write(mesh, i, who);
      });
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 2.5;
      meshes.push(mesh);
      group.add(mesh);
    }
  }
  return {
    group, meshes, spots, material: closet.material, depth: closet.depth,
    /* Draws those within `modelled` metres of the eye in full, the rest plainly, and none beyond `range`. */
    detail(eye, modelled = 28, range = 400) {
      for (const mesh of meshes) {
        const { center, radius } = mesh.boundingSphere;
        const away = Math.max(0, Math.hypot(center.x + group.position.x - eye.x, center.y + group.position.y - eye.y, center.z + group.position.z - eye.z) - radius);
        mesh.visible = away < range;
        mesh.geometry = away < modelled ? mesh.userData.near : mesh.userData.far;
      }
    },
    dispose() {
      for (const mesh of meshes) { mesh.userData.near.dispose(); mesh.userData.far.dispose(); mesh.dispose(); }
      closet.dispose();
    },
  };
}

/* People whom the game puts down anew every frame, as scenery comes and goes.
   Between `begin(eye)` and `end()`, `put(id, x, y, z, facing, size)` stands
   person number `id`, who is the same person each time; `size` scales their
   own height. At most `capacity` of any one cut and face are drawn. Options as
   for standCrowd. */
export function peoplePool(THREE, { capacity = 48, shadows = true, children, cheering, modelled = 30, ...options }) {
  const group = new THREE.Group();
  group.name = 'Spectators';
  const closet = wardrobe(THREE, options), { cold, flag } = options;
  const kinds = new Map(), known = new Map();
  let from = null;
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), place = new THREE.Vector3(), scale = new THREE.Vector3();
  const whoOf = (id) => {
    if (!known.has(id)) known.set(id, whoIs(id, { cold, children, cheering, flag: Boolean(flag) }));
    return known.get(id);
  };
  return {
    group, material: closet.material, depth: closet.depth, whoOf,
    begin(eye = null) {
      from = eye;
      for (const mesh of kinds.values()) { mesh.count = 0; mesh.userData.nearest = Infinity; }
    },
    put(id, x, y, z, facing, size = 1) {
      const who = whoOf(id), key = who.cut + who.face;
      if (!kinds.has(key)) {
        const mesh = instanced(THREE, closet, who.cut, who.face, capacity, shadows);
        mesh.frustumCulled = false;
        mesh.count = 0;
        mesh.userData.ids = new Int32Array(capacity).fill(-1);
        mesh.userData.nearest = Infinity;
        kinds.set(key, mesh);
        group.add(mesh);
      }
      const mesh = kinds.get(key), i = mesh.count;
      if (i >= capacity) return;
      mesh.count++;
      matrix.compose(place.set(x, y - 0.02, z), turn.setFromAxisAngle(up, facing + who.turn), scale.setScalar(who.tall * size));
      mesh.setMatrixAt(i, matrix);
      // Whoever stood in this place of the list last frame may have been somebody else.
      if (mesh.userData.ids[i] !== id) {
        mesh.userData.ids[i] = id;
        write(mesh, i, who);
        mesh.userData.stale = true;
      }
      if (from) mesh.userData.nearest = Math.min(mesh.userData.nearest, place.distanceTo(from));
    },
    end() {
      for (const mesh of kinds.values()) {
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        mesh.instanceMatrix.needsUpdate = true;
        if (from) mesh.geometry = mesh.userData.nearest < modelled ? mesh.userData.near : mesh.userData.far;
        if (mesh.userData.stale) {
          for (const [name] of FIELDS) mesh.geometry.attributes[name].needsUpdate = true;
          mesh.userData.stale = false;
        }
      }
    },
    dispose() {
      for (const mesh of kinds.values()) { mesh.userData.near.dispose(); mesh.userData.far.dispose(); mesh.dispose(); }
      closet.dispose();
    },
  };
}

/* One person moved by the game's own skeleton: a rider, a skier, anybody who
   does more than stand. The game owns the pose. Each frame it writes, for
   every bone of RIG.bones, the matrix that takes a point of the model at rest
   (RIG.joints says where each bone turns there) to where that part of the
   body is now, in the space of `mesh`: `bones[i]` are those matrices.

   `who` is a person as whoIs() gives one, or a number to draw one from.
   `uniforms` may carry uSnowed (how much snow is packed on the clothes, 0 to
   1), uCuff and uPiping (a colour, and in w whether it is sewn on), uYoke
   (how much darker the shoulders are) and uGlow (light from a lamp he carries).
   `hide`: what the game draws itself, { hands, shoes, head, hats }. */
export function actor(THREE, { who = 1, cold = true, hide = {}, uniforms = {}, folds = null, advanced = true, wrap = null, far = false, shadows = false }) {
  const person_ = typeof who === 'number' ? whoIs(who, { cold, children: 0 }) : who;
  const bones = RIG.bones.map(() => new THREE.Matrix4());
  const all = {
    uRain: { value: 0 }, uTime: { value: 0 }, uCar: { value: new THREE.Vector4() },
    uCuff: { value: new THREE.Vector4() }, uPiping: { value: new THREE.Vector4() }, uYoke: { value: 0 }, uGlow: { value: new THREE.Vector3() },
    ...uniforms, uCold: { value: cold ? 1 : 0 },
    uBone: { value: bones },
    uRigHide: { value: new THREE.Vector4(hide.hands ? 1 : 0, hide.shoes ? 1 : 0, hide.head ? 1 : 0, hide.hats ? 1 : 0) },
  };
  const material = crowdMaterial(THREE, { advanced, rig: true }, all, folds);
  wrap?.(material);
  // Both forms share what is said about the person; `far` is the one drawn until detail() says otherwise.
  const forms = [false, true].map((plain) => person(THREE, person_.cut, person_.face, models, plain, carried(THREE, plain, flags.bohemia)));
  for (const [name, wide] of [...FIELDS, ['daylight', 1]]) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(wide).fill(name === 'daylight' ? 1 : 0), wide);
    for (const form of forms) form.setAttribute(name, attribute);
  }
  const geometry = forms[far ? 1 : 0];
  const mesh = new THREE.InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new THREE.Matrix4());
  mesh.frustumCulled = false;
  mesh.name = 'Person';
  const depth = shadows ? crowdDepth(THREE, all, true) : null;
  if (depth) {
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true;
  }
  mesh.receiveShadow = true;
  const wear = (next) => {
    Object.assign(person_, next);
    write(mesh, 0, person_);
    for (const [name] of FIELDS) geometry.attributes[name].needsUpdate = true;
  };
  wear({});
  return {
    mesh, material, bones, who: person_, wear, uniforms: all,
    // Drawn in full when somebody is close enough to see it, plainly otherwise.
    detail(close) { mesh.geometry = forms[close ? 0 : 1]; },
    dispose() { for (const form of forms) form.dispose(); material.dispose(); depth?.dispose(); mesh.dispose(); },
  };
}
