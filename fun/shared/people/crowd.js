// Stands the shared people (figures.js) somewhere: by a bob run, at the foot of
// a kicker, on a terrace. Each game places its own spots and says what the
// people watch; who they are, what they wear and how they cheer is decided
// here from a number per person, so a crowd is the same on every visit.
import * as THREE from 'three';
import { carried, crowdDepth, crowdMaterial, dark, dressPerson, flags, greys, hairs, hats, jackets, lowers, models, person } from './figures.js';

// Ski jackets are louder than what people wear to a rally.
const skiJackets = [0x8f2230, 0x1f3f66, 0xb98420, 0x2a5f50, 0x22262b, 0xa8502c, 0x6f8196, 0x4b3552, 0xcfcabd, 0x3a6c8f, 0x8f2f2a, 0x3c5c45, 0x35373d, 0x93a5b2, 0x5b6f3a, 0x23272e];
const skiLowers = [0x16181d, 0x1b2436, 0x23262c, 0x2c3442, 0x3a3d42, 0x2c3a2f, 0x1d1f24];
const woollens = [0x7e1c2a, 0xb9902e, 0x23303f, 0xcfc9bb, 0x2f7f7a, 0xa8502c, 0x1f3a5f, 0x2a5a48, 0x2b2b30, 0x5a5f66];

const dice = (seed, k) => {
  const v = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

function shared(figure) {
  const g = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(figure.attributes)) g.setAttribute(name, attribute);
  g.setIndex(figure.index);
  return g;
}

/* `groups`: lists of spots { x, y, z, facing, seed, tall }, each list drawn and
   hidden together. `uniforms`: uTime (seconds), uCar (what they watch: its
   place, and in w how fast it goes from 0 to 1), and uRain if it can rain.
   `folds` is the texture at figures.js's FOLDS, loaded without a colour space.
   `cold` dresses them for the snow. `flag` names one of figures.js's flags for
   the few who bring one. `wrap(material, depth)` lets the game hang its own
   light on the material, and must keep what the material does to its shader.
   `children` is the share who are children, `cheering` raises or lowers how
   many do more than watch. */
export function standCrowd({ groups, uniforms, folds, advanced = true, cold = false, flag = null, wrap = null, children = 0.07, cheering = 1, shadows = true }) {
  const group = new THREE.Group();
  group.name = 'Spectators';
  const all = { uRain: { value: 0 }, ...uniforms, uCold: { value: cold ? 1 : 0 } };
  const material = crowdMaterial({ advanced }, all, folds), depth = crowdDepth(all);
  wrap?.(material, depth);
  const held = [false, true].map((far) => carried(far, flags[flag] ?? flags.bohemia));
  const shapes = new Map();
  const shapeOf = (cut, face) => {
    const key = cut + face;
    if (!shapes.has(key)) shapes.set(key, [false, true].map((far) => person(cut, face, models, far, held[Number(far)])));
    return shapes.get(key);
  };
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), place = new THREE.Vector3(), size = new THREE.Vector3();
  const color = new THREE.Color(), owned = [material, depth], meshes = [], spots = [];
  for (const people of groups) {
    const sets = new Map();
    for (const spot of people) {
      const seed = spot.seed ?? spots.length, r = (k) => dice(seed + 1, k);
      const phase = r(1), child = r(2) < children, woman = (phase * 91.7) % 1 < 0.42;
      const build = new Float32Array(4);
      dressPerson(build, 0, phase, { child, warm: !cold, cold });
      const outfit = build[3], cut = (woman && !child ? 'w_' : 'm_') + (outfit === 4 ? 'tee' : outfit === 2 ? (woman && !child ? 'sweater' : 'hoodie') : 'jacket');
      const face = cut[0] + [0.42, 0.82, 1].findIndex((limit) => r(3) < limit);
      const hat = r(4) < (cold ? 0.82 : 0.42), mood = 1 - (1 - r(5)) * cheering, carries = r(6);
      const pose = [0.08, 0.3, 0.55, 0.68, 0.76, 1].findIndex((limit) => mood < limit);
      const pick = (list, k) => list[Math.floor(r(k) * list.length)];
      // Grey hair goes with the oldest face, dark hair is the commonest.
      const hair = hat ? pick(cold ? woollens : hats, 7) : face.endsWith('2') ? pick(greys, 7) : r(8) < 0.3 ? pick(dark, 7) : pick(hairs, 7);
      const tall = (spot.tall ?? 0.9 + r(9) * 0.17) * (child ? 0.72 : 1);
      matrix.compose(place.set(spot.x, spot.y - 0.02, spot.z), turn.setFromAxisAngle(up, spot.facing + (r(10) - 0.5) * 0.5), size.setScalar(tall));
      const key = cut + face;
      if (!sets.has(key)) sets.set(key, { cut, face, who: [] });
      sets.get(key).who.push({
        matrix: matrix.clone(), build,
        jacket: color.set(pick(cold ? skiJackets : jackets, 11)).toArray(),
        trousers: color.set(pick(cold ? skiLowers : lowers, 12)).toArray(),
        hair: color.set(hair).toArray(),
        look: [r(13) ** 3, pose, phase, (flag && carries < 0.06 ? 1 : carries > 0.55 ? 2 : 0) + (hat ? 0.25 : 0)],
      });
      spots.push({ ...spot, seed, tall, pose });
    }
    for (const { cut, face, who } of sets.values()) {
      const [near, far] = shapeOf(cut, face).map(shared), n = who.length;
      const mesh = new THREE.InstancedMesh(near, material, n);
      const fill = (name, wide, of) => {
        const attribute = new THREE.InstancedBufferAttribute(new Float32Array(n * wide), wide);
        who.forEach((one, i) => attribute.array.set(of(one), i * wide));
        near.setAttribute(name, attribute);
        far.setAttribute(name, attribute);
      };
      who.forEach((one, i) => mesh.setMatrixAt(i, one.matrix));
      fill('build', 4, (one) => one.build);
      fill('jacket', 3, (one) => one.jacket);
      fill('trousers', 3, (one) => one.trousers);
      fill('hair', 3, (one) => one.hair);
      fill('look', 4, (one) => one.look);
      fill('daylight', 1, () => [1]);
      mesh.userData = { near, far };
      mesh.customDepthMaterial = depth;
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 2.5;
      owned.push(near, far);
      meshes.push(mesh);
      group.add(mesh);
    }
  }
  return {
    group, meshes, spots, material, depth,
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
      for (const thing of owned) thing.dispose();
      for (const [near, far] of shapes.values()) { near.dispose(); far.dispose(); }
    },
  };
}
