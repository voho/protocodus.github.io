/* Meteora — drawing the belt.

   Twenty-one thousand rocks in fifteen draw calls: for each rock size one
   for the near mesh, one for the far mesh and one for the specks, packed
   nearest first. Every frame cull.js picks the rocks the camera can see,
   and their per-instance data — position and scale, tumble axis and rate,
   phase — is packed into the front of that draw's one instance buffer. A
   list that has not changed since the last frame (the boulders' seldom do)
   is neither packed nor sent again. A destroyed rock simply stops being
   picked.

   Rocks tumble in the vertex shader from that per-instance data, so
   spinning twenty thousand of them costs the CPU nothing. The collision
   sphere is the same at every angle, which is why the simulation never
   needs to know where a rock is in its turn.

   The belt is dusty, and the dust is what gives it depth: with distance a
   rock's own light gives way to the light the dust between scatters, most
   of it round the sun (`setAir`). Against the sun a rock keeps a thin
   bright rim, the grit on its surface catching the light.

   Near the camera the rocks also cast shadows, on each other and on the
   ships. The ones that can throw a shadow into view are not the ones in
   view, so they are a list of their own (`shadows`), drawn into the shadow
   map only. */

import * as THREE from 'three';
import { createCuller } from './cull.js';

const TUMBLE_HEAD = /* glsl */`
attribute vec4 aOffset;   // position xyz, scale
attribute vec4 aSpin;     // axis xyz, rate
attribute float aPhase;
uniform float uTime;
vec3 meteoraTumble(vec3 v) {
  float a = aSpin.w * uTime + aPhase;
  float c = cos(a), s = sin(a);
  vec3 k = aSpin.xyz;
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}
`;

const AIR_HEAD = /* glsl */`
uniform vec4 uAir;       // the dust's light, linear rgb, and its density per metre
uniform vec3 uAirSun;    // toward the sun, world space
uniform vec3 uRim;       // the sun's colour on a backlit edge
`;
const AIR = /* glsl */`{
  float far = length(vViewPosition);
  vec3 ray = normalize((vec4(-vViewPosition, 0.0) * viewMatrix).xyz);
  float toward = max(dot(ray, uAirSun), 0.0);
  float edge = 1.0 - max(dot(normal, normalize(vViewPosition)), 0.0);
  outgoingLight += uRim * edge * edge * edge * edge * toward * toward * (0.3 + 0.7 * diffuseColor.r);
  float veil = 1.0 - exp(-far * uAir.w);
  outgoingLight = mix(outgoingLight, uAir.rgb * (0.5 + 0.5 * toward + 2.5 * pow(toward, 10.0)), veil * 0.9);
}
#include <opaque_fragment>`;
const throughAir = (shader, air) => {
  Object.assign(shader.uniforms, air);
  shader.fragmentShader = AIR_HEAD + shader.fragmentShader.replace('#include <opaque_fragment>', AIR);
};
export const createAir = () => ({ uAir: { value: new THREE.Vector4() }, uAirSun: { value: new THREE.Vector3(0, 1, 0) }, uRim: { value: new THREE.Vector3() } });

export function tumbleMaterial(base, time, air) {
  const material = base.clone();
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = time;
    throughAir(shader, air);
    shader.vertexShader = TUMBLE_HEAD + shader.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = meteoraTumble(objectNormal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = meteoraTumble(vec3(position)) * aOffset.w + aOffset.xyz;');
  };
  material.customProgramCacheKey = () => 'meteora-belt';
  return material;
}

// The same turn for the shadow map's depth pass.
function tumbleDepth(time) {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = time;
    shader.vertexShader = TUMBLE_HEAD + shader.vertexShader
      .replace('#include <begin_vertex>', 'vec3 transformed = meteoraTumble(vec3(position)) * aOffset.w + aOffset.xyz;');
  };
  material.customProgramCacheKey = () => 'meteora-belt-shadow';
  return material;
}

const SHADOW_CASTERS = 700, SHADOW_SLACK = 60;

const STRIDE = 9;   // aOffset 4, aSpin 4, aPhase 1

function instancedFrom(base, capacity) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  for (const [name, attribute] of Object.entries(base.attributes)) g.setAttribute(name, attribute);
  // One buffer for all three, so a draw's instances go up in one copy.
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.max(1, capacity) * STRIDE), STRIDE);
  data.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aOffset', new THREE.InterleavedBufferAttribute(data, 4, 0));
  g.setAttribute('aSpin', new THREE.InterleavedBufferAttribute(data, 4, 4));
  g.setAttribute('aPhase', new THREE.InterleavedBufferAttribute(data, 1, 8));
  g.instanceCount = 0;
  return { geometry: g, data, count: 0, shown: new Int32Array(Math.max(1, capacity)) };
}

export function createFieldRender(scene, field, rocks, time, cullOptions = {}, air = createAir()) {
  const belt = field.belt, cfg = field.cfg;
  const group = new THREE.Group();
  group.name = 'belt';
  scene.add(group);
  const culler = createCuller(belt, cfg, cullOptions);
  const counts = cfg.types.map(() => 0);
  for (let i = 0; i < belt.count; i++) counts[belt.type[i]]++;

  const batches = rocks.map((rock, type) => {
    const material = tumbleMaterial(rock.material, time, air);
    const make = base => {
      const b = instancedFrom(base, counts[type]);
      const mesh = new THREE.Mesh(b.geometry, material);
      mesh.frustumCulled = false;   // cull.js already did
      mesh.receiveShadow = true;
      group.add(mesh);
      return b;
    };
    return { near: make(rock.lod0), far: make(rock.lod1), speck: make(rock.speck) };
  });

  const depth = tumbleDepth(time);
  const casters = rocks.map((rock, type) => {
    // A big rock is seen in its near mesh, and the far one, poking out of it
    // here and there, would shade it in patches.
    const b = instancedFrom(cfg.types[type].radius >= 40 ? rock.lod0 : rock.lod1, SHADOW_CASTERS);
    const mesh = new THREE.Mesh(b.geometry, rock.material);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.customDepthMaterial = depth;
    // Nothing to draw except while the shadow map is being drawn.
    mesh.onBeforeShadow = () => { b.geometry.instanceCount = b.count; };
    mesh.onAfterShadow = () => { b.geometry.instanceCount = 0; };
    mesh.visible = false;
    group.add(mesh);
    return { ...b, mesh, count: 0, list: { index: new Int32Array(SHADOW_CASTERS), count: 0 } };
  });
  const gathered = [Infinity, 0, 0];
  let gatheredAt = -Infinity;

  const pack = (batch, list) => {
    const n = list.count, shown = batch.shown;
    let same = n === batch.count;
    for (let k = 0; same && k < n; k++) same = shown[k] === list.index[k];
    if (same) return;
    batch.count = n;
    const d = batch.data.array;
    for (let k = 0, o = 0; k < n; k++, o += STRIDE) {
      const i = shown[k] = list.index[k];
      d[o] = belt.pos[3 * i]; d[o + 1] = belt.pos[3 * i + 1]; d[o + 2] = belt.pos[3 * i + 2]; d[o + 3] = belt.scale[i];
      d[o + 4] = belt.axis[3 * i]; d[o + 5] = belt.axis[3 * i + 1]; d[o + 6] = belt.axis[3 * i + 2]; d[o + 7] = belt.spin[i];
      d[o + 8] = belt.phase[i];
    }
    batch.data.clearUpdateRanges();
    batch.data.addUpdateRange(0, n * STRIDE);
    batch.data.needsUpdate = true;
  };
  const fill = (batch, list) => { pack(batch, list); batch.geometry.instanceCount = list.count; };

  // Fragments drift and turn on their own, so they get ordinary instancing.
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  const dynamic = rocks.map((r, type) => {
    const material = r.material.clone();
    material.onBeforeCompile = shader => throughAir(shader, air);
    material.customProgramCacheKey = () => 'meteora-fragment';
    const mesh = new THREE.InstancedMesh(r.lod0, material, cfg.maxDynamic);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.nominal = cfg.types[type].radius;
    group.add(mesh);
    return mesh;
  });

  const frustum = new THREE.Frustum(), projScreen = new THREE.Matrix4();
  const planes = new Float64Array(24), eye = [0, 0, 0];
  const stats = { cells: culler.cells, drawn: 0 };
  const REFERENCE = 1080 / 2 / Math.tan(35 * Math.PI / 180);   // pixels per radian the switch distances were set at
  return {
    group, stats,
    /* The rocks that may throw a shadow into a box `half` wide round `at`,
       lit from `sun`: everything in the column toward it. Gathered again
       only when the box has moved on, with that much to spare. */
    shadows(at, sun, half, reach, now) {
      const moved = Math.hypot(at.x - gathered[0], at.y - gathered[1], at.z - gathered[2]);
      if (moved < SHADOW_SLACK * 0.7 && now - gatheredAt < 1) return;
      gathered[0] = at.x; gathered[1] = at.y; gathered[2] = at.z; gatheredAt = now;
      for (const c of casters) c.list.count = 0;
      const wide = half * 1.42 + SHADOW_SLACK;
      for (let i = 0; i < belt.count; i++) {
        // The smallest are grit: their shadows are a texel or two.
        if (belt.type[i] === 0 || !field.alive[i]) continue;
        const x = belt.pos[3 * i] - at.x, y = belt.pos[3 * i + 1] - at.y, z = belt.pos[3 * i + 2] - at.z;
        const along = x * sun.x + y * sun.y + z * sun.z, r = belt.radius[i];
        if (along > reach + r || along < -wide - r) continue;
        if (x * x + y * y + z * z - along * along > (wide + r) * (wide + r)) continue;
        const list = casters[belt.type[i]].list;
        if (list.count < SHADOW_CASTERS) list.index[list.count++] = i;
      }
      for (const c of casters) { pack(c, c.list); c.mesh.visible = c.count > 0; }
    },
    castShadows(on) { if (!on) for (const c of casters) c.mesh.visible = false; gatheredAt = -Infinity; },
    /* `height`: the picture's, in pixels. */
    update(camera, height = 1080) {
      camera.updateMatrixWorld();
      projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreen, camera.coordinateSystem, camera.reversedDepth);
      frustum.planes.forEach((plane, k) => {
        planes[4 * k] = plane.normal.x; planes[4 * k + 1] = plane.normal.y;
        planes[4 * k + 2] = plane.normal.z; planes[4 * k + 3] = plane.constant;
      });
      eye[0] = camera.position.x; eye[1] = camera.position.y; eye[2] = camera.position.z;
      // As big on screen as at 1080p with a 70° lens, as detailed.
      const detail = Math.min(2, Math.max(0.6, height / 2 / Math.tan(camera.fov * Math.PI / 360) / REFERENCE));
      const lists = culler.cull(planes, eye, field.alive, detail);
      let drawn = 0;
      lists.forEach((l, type) => {
        fill(batches[type].near, l.near);
        fill(batches[type].far, l.far);
        fill(batches[type].speck, l.speck);
        drawn += l.near.count + l.far.count + l.speck.count;
      });
      stats.drawn = drawn;
    },
    syncDynamic(list) {
      const used = dynamic.map(() => 0);
      for (const rock of list) {
        const mesh = dynamic[rock.type];
        m.compose(p.set(rock.pos[0], rock.pos[1], rock.pos[2]),
          q.set(rock.q[0], rock.q[1], rock.q[2], rock.q[3]),
          sc.setScalar(rock.radius / mesh.userData.nominal));
        mesh.setMatrixAt(used[rock.type]++, m);
      }
      dynamic.forEach((mesh, type) => { mesh.count = used[type]; mesh.instanceMatrix.needsUpdate = true; });
    },
  };
}
