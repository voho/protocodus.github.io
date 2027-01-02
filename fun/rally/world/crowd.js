// People behind the tape at the start, the finish and the sharp corners. The
// bodies, faces and clothes are the shared ones of fun/shared/people.
// They are posed, coloured and animated in the shaders, so all of a group who
// wear the same cut are a single draw.
import * as THREE from 'three';
import { makePaceNotes } from '../run.js';
import { applyStageLighting, weather } from './daylight.js';
import { hash } from './geology/surface.js';
import { carried, crowdDepth, crowdMaterial, dark, greys, dressPerson, flags, hairs, hats, jackets, lowers, models, openPart, person, vest } from '../../shared/people/figures.js';

export { openPart };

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
  const folds = c.texture('../../shared/people/folds');
  folds.colorSpace = THREE.NoColorSpace;
  const material = crowdMaterial(THREE, caps, uniforms, folds), depth = crowdDepth(THREE, uniforms);
  const flag = flags[route.site.region ?? 'bohemia'], held = [carried(THREE, false, flag), carried(THREE, true, flag)];
  // The people of the region bring their own faces.
  const { faces } = route.land, shapes = new Map();
  function shapeOf(cut, face) {
    const key = cut + face;
    if (!shapes.has(key)) shapes.set(key, [false, true].map((far) => person(THREE, cut, face, faces ?? models, far, held[Number(far)])));
    return shapes.get(key);
  }
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color(), place = new THREE.Vector3(), size = new THREE.Vector3();
  const pick = (list) => list[Math.floor(random() * list.length)];
  const owned = [depth];
  // Few come in short sleeves unless the sun is out.
  const warm = !weather.snow.value && !weather.rain.value && !weather.lamps.value.z;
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
    // The survey precedes earthworks. Stand on the final triangles after
    // terraces, paved shoulders and house entrances have been cut in.
    if (c.drivingGround) a.y = c.drivingGround(a.x, a.z, nearest);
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

  // Spectators already behind a viewing rail need no barrier tape. Add
  // them after the roadside groups so their poses keep the same seed.
  const groups = zones(route);
  for (const { distance, visitors } of c.viewpoints ?? []) groups.push([distance, 0, [], visitors]);
  for (const residents of c.residents?.values() ?? []) groups.push([0, 0, [], residents]);
  for (const [middle, half, sides, visitors] of groups) {
    yield;
    const people = visitors?.map(a => ({ a, d: middle })) ?? [];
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
    const n = people.length, matrices = [];
    const data = { build: new Float32Array(n * 4), jacket: new Float32Array(n * 3), trousers: new Float32Array(n * 3), hair: new Float32Array(n * 3), look: new Float32Array(n * 4), daylight: new Float32Array(n) };
    people.forEach(({ a, d, side, steward }, i) => {
      if (a.pose) {
        // These decisions must be independent of the order of the crowd
        // and of the random sequence used for the rest of the scenery.
        const seed = (k) => hash(Math.round(a.x * 37), Math.round(a.z * 37), k + Math.round(a.y * 19));
        const phase = seed(a.tableSide > 0 ? 13 : 2), hat = a.pose === 'stand' && seed(3) < .22;
        const pose = a.tableSide ? (a.tableSide < 0 ? 8 : 9) : a.pose === 'sit' ? 6
          : a.pose === 'window' ? 7 : seed(4) < .64 ? 0 : seed(4) < .83 ? 1 : 5;
        const tall = a.pose === 'sit' ? 1 : .91 + .14 * seed(5);
        // The garden is cut into the hillside after the houses are
        // placed. A step, chair or window keeps its authored height.
        if (a.onSoil) a.y = c.drivingGround(a.x, a.z) - .012;
        matrix.compose(place.copy(a), turn.setFromAxisAngle(up, a.facing), size.setScalar(tall));
        matrices.push(matrix.clone());
        const sample = (list, k) => list[Math.floor(seed(k) * list.length)];
        color.set(a.shirt ?? sample(jackets, 6)).toArray(data.jacket, i * 3);
        color.set(sample(lowers, 7)).toArray(data.trousers, i * 3);
        color.set(sample(hat ? hats : hairs, a.tableSide > 0 ? 15 : 8)).toArray(data.hair, i * 3);
        data.look.set([seed(9) ** 2, pose, phase, hat ? .25 : 0], i * 4);
        dressPerson(data.build, i, phase, { warm });
        data.daylight[i] = .53 + .47 * c.skylight.sample(a.x, a.z);
        return;
      }
      const road = route.sample(d), tall = 0.9 + random() * 0.17, child = !steward && random() < 0.08 ? 0.72 : 1;
      // Everyone faces the lane, turned a little towards the arriving cars.
      const facing = Math.atan2(road.x - a.x, road.z - a.z) + (random() - 0.5) * 0.7;
      matrix.compose(place.set(a.x, a.y - 0.02, a.z), turn.setFromAxisAngle(up, facing), size.setScalar(tall * child));
      matrices.push(matrix.clone());
      const carried = random(), mood = random();
      color.set(steward ? vest : pick(jackets)).toArray(data.jacket, i * 3);
      color.set(pick(lowers)).toArray(data.trousers, i * 3);
      const hat = random() < 0.42;
      color.set(pick(hat ? hats : hairs)).toArray(data.hair, i * 3);
      const pose = steward ? 0 : [0.08, 0.3, 0.55, 0.68, 0.76, 1].findIndex((limit) => mood < limit), phase = random();
      data.look.set([random() ** 3, pose, phase, (steward ? 0 : carried < 0.09 ? 1 : carried > 0.55 ? 2 : 0) + (hat ? 0.25 : 0)], i * 4);
      dressPerson(data.build, i, phase, { steward, child: child < 1, warm });
      data.daylight[i] = 0.5 + 0.5 * c.skylight.sample(a.x, a.z);
      if (pose === 3) flashes.push(a.x + Math.sin(facing) * 0.25, a.y + 1.6 * tall * child, a.z + Math.cos(facing) * 0.25, random());
    });
    const residential = Boolean(visitors?.[0]?.pose), sets = new Map();
    for (let i = 0; i < n; i++) {
      const [, woman, , outfit] = data.build.subarray(i * 4, i * 4 + 4);
      const cut = (woman ? 'w_' : 'm_') + (outfit === 4 ? 'tee' : outfit === 2 ? (woman ? 'sweater' : 'hoodie') : 'jacket');
      // Everyone in a group with the same cut shares a face. The next group has others.
      if (!sets.has(cut)) sets.set(cut, { face: [0.42, 0.82, 1].findIndex((limit) => hash(Math.round(matrices[0].elements[12]), Math.round(matrices[0].elements[14]), 31 + sets.size) < limit), who: [] });
      const set = sets.get(cut);
      set.who.push(i);
      const phase = data.look[i * 4 + 2], sample = (list) => color.set(list[Math.floor(((phase * 57.3) % 1) * list.length)]).toArray(data.hair, i * 3);
      if (data.look[i * 4 + 3] % 1 < 0.1)
        if (set.face === 2) sample(greys);
        else if (faces) sample(dark);
    }
    for (const [cut, { face, who }] of sets) {
      const [near, far] = shapeOf(cut, cut[0] + face).map(groupGeometry);
      const mesh = new THREE.InstancedMesh(near, material, who.length);
      who.forEach((i, k) => mesh.setMatrixAt(k, matrices[i]));
      for (const [name, values] of Object.entries(data)) {
        const wide = values.length / n, own = new Float32Array(who.length * wide);
        who.forEach((i, k) => own.set(values.subarray(i * wide, (i + 1) * wide), k * wide));
        const attribute = new THREE.InstancedBufferAttribute(own, wide);
        near.setAttribute(name, attribute);
        far.setAttribute(name, attribute);
      }
      mesh.userData = { near, far, residential };
      owned.push(near, far);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 2.5;
      group.add(mesh);
    }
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
    update({ position: { x, z }, matrixWorld: { elements } }, detail, modelled) {
      heard.crowd = 0;
      flash.visible = weather.lamps.value.z > 0.5;
      const range = detail === 2 ? 110 : detail === 1 ? 170 : 260;
      for (const mesh of group.children)
        if (mesh.isInstancedMesh) {
          const { center, radius } = mesh.boundingSphere;
          const dx = center.x - x, dz = center.z - z, away = Math.max(0, Math.hypot(dx, dz) - radius * 0.6);
          mesh.visible = away < range;
          mesh.geometry = away < modelled && detail === 0 ? mesh.userData.near : mesh.userData.far;
          if (mesh.userData.residential) continue;
          const loud = Math.max(0, 1 - away / 85) ** 2;
          if (loud > heard.crowd) {
            heard.crowd = loud;
            heard.crowdSide = (dx * elements[0] + dz * elements[2]) / (Math.hypot(dx, dz) + 8);
          }
        }
    },
  };
}

// Each small group needs its own instance data only. Reuse the immutable
// figure and garment buffers across every turn, terrace and street.
function groupGeometry(figure) {
  const g = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(figure.attributes)) g.setAttribute(name, attr);
  g.setIndex(figure.index);
  return g;
}
