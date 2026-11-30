/* The bike and its rider, as drawn.

   Twenty-two rigid pieces under one group at the frame's pose, each put
   where rig.solvePose says it is. The pieces are the nodes of bike.glb and
   rider.glb (tools/blender/bike.py, rider.py); until the files arrive, and
   for good if they never do, every piece is a few tubes and boxes of the
   right size standing in the same place.

   COLOUR IS A ROLE. A primitive's material name says what it is — `tyre`,
   `jersey` — and RIDER.looks says what that looks like: colour, roughness,
   metalness. All of it is drawn with one material and a twin of it that
   takes no shadow from the rider: the colour is baked into the vertices,
   and roughness and metalness are read from a one-row texture with a texel
   per role, which each vertex points at. So a piece is one draw call
   whatever it is made of (the frame two, for its chain: 23 in all), and
   nothing here edits a shader. */
import { parseGlb } from './glb.js';
import { SEGMENTS, POSE_STRIDE, createPose, solvePose } from './rig.js';

const BIKE_GLB = new URL('../assets/models/bike.glb', import.meta.url).href;
const RIDER_GLB = new URL('../assets/models/rider.glb', import.meta.url).href;

/* Spokes and chain are thinner than a texel of the rider's shadow map, and
   that map follows the rider, so a shadow sampled across them crawls. They
   cast it but do not receive it: the chain as a mesh of its own, each wheel
   whole, which nobody can see on a near-black tyre and rim and which keeps
   a wheel to one draw call. */
const thin = (node, role) => node.startsWith('bike_wheel') || role === 'chain';

// Seconds for a foot to go down or come back, and for a landed rider to fold out of the air pose.
const DAB_TIME = 0.22;
const LAND_TIME = 0.15;

/* The node a segment is drawn from. Both pedals are the one symmetric
   pedal; a right limb is the left limb's node, mirrored. */
function source(segment) {
  if (segment.startsWith('bike_pedal')) return { node: 'bike_pedal', mirrored: false };
  if (segment.startsWith('rider_') && /_[lr]$/.test(segment)) {
    return { node: segment.slice(0, -2), mirrored: segment.endsWith('_r') };
  }
  return { node: segment, mirrored: false };
}

function agree(a, b) {
  if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((value, i) => agree(a[i], value));
  return Math.abs(a - b) < 1e-4;
}

export function createBikeModel(THREE, ctx) {
  const { scene, atmosphere, config } = ctx;
  const geom = config.BIKE.geom, sk = config.RIDER.skeleton, looks = config.RIDER.looks;
  const roles = Object.keys(looks);

  /* One texel per role: roughness in green and metalness in blue, which is
     where MeshStandardMaterial reads them. */
  const texels = new Uint8Array(roles.length * 4);
  roles.forEach((role, i) => texels.set([0, Math.round(looks[role][1] * 255), Math.round(looks[role][2] * 255), 255], i * 4));
  const surface = new THREE.DataTexture(texels, roles.length, 1);
  surface.needsUpdate = true;
  const surfaceMaterial = (opts) => atmosphere.apply(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 1, roughnessMap: surface, metalnessMap: surface,
  }), opts);
  const materials = { body: surfaceMaterial(), thin: surfaceMaterial({ key: 'thin', riderShadow: false }) };

  /* parts: [{ role, position, normal, index }] → one geometry. Mirrored, x
     changes sign and every triangle is wound the other way, so the right
     limb is a true mirror image with its faces still outward. */
  const colour = new THREE.Color();
  function weld(parts, mirrored) {
    let verts = 0, indices = 0;
    for (const part of parts) { verts += part.position.length / 3; indices += part.index.length; }
    const position = new Float32Array(verts * 3), normal = new Float32Array(verts * 3);
    const color = new Float32Array(verts * 3), uv = new Float32Array(verts * 2);
    const index = new (verts > 65535 ? Uint32Array : Uint16Array)(indices);
    let v = 0, k = 0;
    for (const part of parts) {
      const slot = roles.indexOf(part.role);
      if (slot < 0) throw new Error(`no look for role ${part.role}`);
      const count = part.position.length / 3;
      position.set(part.position, v * 3);
      normal.set(part.normal, v * 3);
      colour.set(looks[part.role][0]);
      for (let i = v; i < v + count; i++) {
        if (mirrored) { position[i * 3] = -position[i * 3]; normal[i * 3] = -normal[i * 3]; }
        color[i * 3] = colour.r; color[i * 3 + 1] = colour.g; color[i * 3 + 2] = colour.b;
        uv[i * 2] = (slot + 0.5) / roles.length; uv[i * 2 + 1] = 0.5;
      }
      for (let i = 0; i < part.index.length; i += 3) {
        index[k + i] = part.index[i] + v;
        index[k + i + 1] = part.index[i + (mirrored ? 2 : 1)] + v;
        index[k + i + 2] = part.index[i + (mirrored ? 1 : 2)] + v;
      }
      v += count;
      k += part.index.length;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }

  /* ---- stand-ins: the same pieces from tubes and boxes ---- */

  const placed = new THREE.Matrix4(), from = new THREE.Vector3(), to = new THREE.Vector3();
  const spin = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), yAxis = new THREE.Vector3(0, 1, 0);
  function part(role, geometry) {
    geometry.applyMatrix4(placed);
    return { role, position: geometry.attributes.position.array, normal: geometry.attributes.normal.array, index: geometry.index.array };
  }
  function tube(role, a, b, radius, sides = 6) {
    from.fromArray(a); to.fromArray(b);
    const length = from.distanceTo(to);
    spin.setFromUnitVectors(yAxis, to.clone().sub(from).normalize());
    placed.compose(from.add(to).multiplyScalar(0.5), spin, one);
    return part(role, new THREE.CylinderGeometry(radius, radius, length, sides));
  }
  function box(role, centre, size) {
    placed.makeTranslation(...centre);
    return part(role, new THREE.BoxGeometry(...size));
  }
  // A ring round the x axis, as a wheel is.
  function ring(role, radius, thickness) {
    placed.makeRotationY(Math.PI / 2);
    return part(role, new THREE.TorusGeometry(radius, thickness, 6, 24));
  }
  function ball(role, centre, radius) {
    placed.makeTranslation(...centre);
    return part(role, new THREE.SphereGeometry(radius, 12, 8));
  }
  const bone = (role, length, radius) => tube(role, [0, 0, 0], [0, -length, 0], radius);

  function wheel() {
    const r = geom.wheelRadius, spokes = [];
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      spokes.push(tube('spoke', [i % 2 ? 0.03 : -0.03, 0, 0], [0, (r - 0.05) * Math.sin(a), (r - 0.05) * Math.cos(a)], 0.0015, 3));
    }
    return [ring('tyre', r - 0.024, 0.024), ring('rim', r - 0.052, 0.01), tube('alloy', [-0.05, 0, 0], [0.05, 0, 0], 0.02), ...spokes];
  }

  function standIns() {
    const [ry, rz] = geom.rearAxle, [hy, hz] = geom.headset, [sy, sz] = geom.seat, [gx, gy, gz] = geom.grip;
    const head = [0, hy + 0.116 * Math.cos(geom.headAngle), hz - 0.116 * Math.sin(geom.headAngle)];
    const cluster = [0, sy * 0.72, sz * 0.72];
    const clamp = [0, gy - 0.2, 0.05];
    const L = geom.crankL;
    return {
      bike_frame: [
        tube('framePaint', [0, 0, 0], [0, hy, hz], 0.019), tube('framePaint', cluster, head, 0.016),
        tube('framePaint', [0, 0, 0], [0, sy - 0.03, sz], 0.016), tube('framePaint', [0, hy, hz], head, 0.022),
        ...[-1, 1].flatMap((s) => [
          tube('framePaint', [s * 0.03, 0, 0], [s * 0.055, ry, rz], 0.01),
          tube('framePaint', [s * 0.025, cluster[1], cluster[2]], [s * 0.055, ry, rz], 0.008),
        ]),
        box('seat', [0, sy - 0.013, sz], [0.13, 0.026, 0.24]),
        tube('chain', [-0.049, 0.085, 0], [-0.049, ry + 0.032, rz], 0.004, 3),
        tube('chain', [-0.049, -0.085, 0], [-0.049, ry - 0.032, rz], 0.004, 3),
      ],
      bike_fork: [
        tube('alloy', [0, 0, 0], [0, 0.17, 0], 0.018), tube('alloy', [0, 0.17, 0], clamp, 0.016),
        ...[-1, 1].flatMap((s) => [
          tube('forkPaint', [s * 0.05, 0, 0], [s * 0.05, geom.forkAxle[0], geom.forkAxle[1]], 0.013),
          tube('steel', clamp, [s * 0.11, clamp[1], clamp[2]], 0.011),
          tube('steel', [s * 0.11, clamp[1], clamp[2]], [s * 0.21, gy - 0.006, gz + 0.022], 0.011),
          tube('steel', [s * 0.21, gy - 0.006, gz + 0.022], [s * 0.25, gy - 0.004, gz + 0.015], 0.011),
          tube('grip', [s * 0.25, gy - 0.004, gz + 0.015], [s * (gx + 0.04), gy + 0.002, gz - 0.008], 0.016),
        ]),
        tube('forkPaint', [-0.05, 0, 0], [0.05, 0, 0], 0.02),
        box('plate', [0, gy - 0.1, 0.075], [0.2, 0.16, 0.008]),
      ],
      bike_wheel_f: wheel(),
      bike_wheel_r: wheel(),
      bike_crank: [
        tube('steel', [-0.085, 0, 0], [0.085, 0, 0], 0.011),
        tube('steel', [0.085, 0, 0], [0.085, 0, L], 0.012), tube('steel', [-0.085, 0, 0], [-0.085, 0, -L], 0.012),
        tube('alloy', [-0.051, 0, 0], [-0.047, 0, 0], 0.089, 16),
      ],
      bike_pedal: [box('pedal', [0, 0, 0], [0.094, 0.02, 0.1])],
      rider_pelvis: [box('pants', [0, 0.02, -0.01], [0.3, 0.2, 0.2])],
      rider_torso: [box('jersey', [0, 0.19, 0], [0.36, 0.54, 0.22]), tube('skin', [0, 0.44, 0.01], [0, 0.5, 0.02], 0.05)],
      rider_head: [
        ball('helmet', [0, 0.14, 0.02], 0.13),
        box('visor', [0, 0.215, 0.16], [0.17, 0.012, 0.12]),
        box('goggleLens', [0, 0.125, 0.125], [0.16, 0.05, 0.04]),
      ],
      rider_upperArm: [bone('jersey', sk.upperArm, 0.045)],
      rider_foreArm: [bone('jersey', sk.foreArm, 0.038)],
      rider_hand: [box('glove', [0, -0.065, -0.012], [0.09, 0.1, 0.05])],
      rider_thigh: [bone('pants', sk.thigh, 0.07)],
      rider_shin: [bone('pants', sk.shin, 0.05)],
      rider_foot: [box('shoe', [0, -0.05, 0.05], [0.095, 0.09, 0.27])],
    };
  }

  /* ---- the pieces ---- */

  // Frame space: origin at the bottom bracket, +x left, +y up, +z forward.
  const root = new THREE.Group();
  root.name = 'bike';
  const pieces = SEGMENTS.map((segment) => {
    const group = new THREE.Group();
    group.name = segment;
    root.add(group);
    return { group, ...source(segment), body: null, thin: null };
  });

  /* Gives every piece the geometry of its node in `nodes` (node name →
     parts). The meshes are made the first time and kept after that, so a
     model that arrives later changes what is drawn and nothing else. */
  function dress(nodes) {
    for (const piece of pieces) {
      const parts = nodes[piece.node];
      for (const layer of ['body', 'thin']) {
        const own = parts.filter((p) => thin(piece.node, p.role) === (layer === 'thin'));
        if (!own.length) continue;
        const geometry = weld(own, piece.mirrored);
        if (piece[layer]) {
          piece[layer].geometry.dispose();
          piece[layer].geometry = geometry;
        } else {
          const mesh = new THREE.Mesh(geometry, materials[layer]);
          mesh.name = `${piece.group.name}:${layer}`;
          mesh.castShadow = true;
          mesh.receiveShadow = layer === 'body';
          piece.group.add(mesh);
          piece[layer] = mesh;
        }
      }
    }
  }
  dress(standIns());
  scene.add(root);

  async function fetchNodes(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} ${response.status}`);
    const nodes = parseGlb(await response.arrayBuffer());
    return Object.fromEntries(Object.entries(nodes).map(([name, node]) => [name, {
      extras: node.extras,
      parts: node.prims.map((p) => ({ role: p.role, position: p.attributes.POSITION, normal: p.attributes.NORMAL, index: p.index })),
    }]));
  }

  /* The rig stands the rider on BIKE.geom and RIDER.skeleton, not on the
     files. A file built from other numbers would put hands beside the grips
     and open the joints, so it is refused and the stand-ins, which are made
     from the config, stay. */
  async function load() {
    const [bike, rider] = await Promise.all([fetchNodes(BIKE_GLB), fetchNodes(RIDER_GLB)]);
    const nodes = { ...bike, ...rider };
    for (const piece of pieces) if (!nodes[piece.node]) throw new Error(`node ${piece.node} is missing`);
    const built = bike.bike_frame.extras.geom || {};
    for (const [key, value] of Object.entries(geom)) {
      if (!agree(built[key], value)) throw new Error(`bike.glb was built with another geom.${key}`);
    }
    for (const [key, node] of [['upperArm', 'rider_upperArm'], ['foreArm', 'rider_foreArm'], ['thigh', 'rider_thigh'], ['shin', 'rider_shin']]) {
      if (!agree(rider[node].extras.len, sk[key])) throw new Error(`rider.glb was built with another skeleton.${key}`);
    }
    dress(Object.fromEntries(Object.entries(nodes).map(([name, node]) => [name, node.parts])));
  }
  const ready = load().catch((error) => {
    console.warn(`steil: bike and rider models not loaded, the stand-ins stay (${error.message})`);
  });

  /* ---- posing ---- */

  const pose = createPose();
  /* What the rig is shown: the frame's snapshot with the two things eased
     that the physics switches in one step — the foot that goes down, and
     the end of a flight. */
  const shown = {};
  let epoch = -1, dab = 0, airTime = 0;

  function update({ snap, dt }) {
    root.position.set(snap.px, snap.py, snap.pz);
    root.quaternion.set(snap.qx, snap.qy, snap.qz, snap.qw);

    if (snap.epoch !== epoch) {
      epoch = snap.epoch;
      dab = snap.dab;
      airTime = snap.airTime;
    }
    dab += Math.min(Math.max(snap.dab - dab, -dt / DAB_TIME), dt / DAB_TIME);
    // airTime drops to zero on touchdown; the pose it stands for should not.
    airTime = Math.max(snap.airTime, airTime - dt * config.RIDER.pose.airTime / LAND_TIME);
    Object.assign(shown, snap);
    shown.dab = dab;
    shown.airTime = airTime;
    solvePose(shown, pose);

    for (let i = 0; i < pieces.length; i++) {
      const { group } = pieces[i], at = i * POSE_STRIDE;
      group.position.set(pose[at], pose[at + 1], pose[at + 2]);
      group.quaternion.set(pose[at + 3], pose[at + 4], pose[at + 5], pose[at + 6]);
    }
  }

  // `pose` is the last solved pose, in frame space (rig.SEGMENTS order): read it, do not write it.
  return { ready, update, root, pose };
}
