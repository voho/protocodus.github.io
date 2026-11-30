import * as THREE from 'three';
import { Coachwork, v } from './mesh.js';

const length = 0.39,
  up = v(0, 1, 0);
function instances(batch, materials, name) {
  const geometry = batch.finish(new THREE.Group()).children[0].geometry;
  const mesh = new THREE.InstancedMesh(geometry, materials.metal, 4);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}
export function makeSuspension(car, wheels, materials, body, group) {
  const strut = new Coachwork(materials, 'wheel');
  strut.rod('metal', '#53575a', v(0, 0, 0), v(0, 0.2, 0), 0.023, 10);
  strut.rod('metal', '#bbc5c5', v(0, 0.17, 0), v(0, length, 0), 0.013, 10);
  for (const y of [0.135, 0.354]) strut.rod('metal', '#787066', v(0, y, 0), v(0, y + 0.011, 0), 0.047, 12);
  const wire = [];
  for (let i = 0; i <= 96; i++) {
    const t = i / 96,
      a = t * Math.PI * 13;
    wire.push(v(0.037 * Math.cos(a), 0.145 + 0.21 * t, 0.037 * Math.sin(a)));
  }
  strut.put(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wire), 84, 0.0052, 5, false),
    'metal',
    car.id === 'audi' ? '#a19b74' : '#b59658',
  );
  const coilovers = instances(strut, materials, 'Four articulated coilovers');
  const arm = new Coachwork(materials, 'wheel');
  for (const z of [-0.107, 0.107]) arm.rod('metal', '#484c4c', v(0, 0, z), v(0, length, 0), 0.013, 7);
  const wishbones = instances(arm, materials, 'Lower suspension arms');
  group.add(coilovers, wishbones);
  const scratch = new THREE.Object3D(),
    start = v(),
    end = v(),
    axis = v();
  const cg = car.id === 'lancia' ? 0.53 : car.id === 'audi' ? 0.5 : 0.48;
  // The outer tread can meet the uphill edge of a ditch before the centreline.
  // Use the same rounded shoulder and rolling radius as the tyre mesh.
  const tread = [];
  for (const x of [-0.089, -0.067, 0, 0.067, 0.089]) {
    const radius = car.wheelRadius * (Math.abs(x) > 0.067 ? 0.984 : 1);
    for (const z of [-0.18, -0.125, 0, 0.125, 0.18]) {
      tread.push(v(x, -Math.sqrt(radius * radius - z * z), z));
    }
  }
  const contact = v();
  for (const mesh of body.children) mesh.position.y -= cg;
  function transform(mesh, i, a, b) {
    axis.subVectors(b, a);
    scratch.position.copy(a);
    scratch.scale.set(1, axis.length() / length, 1);
    scratch.quaternion.setFromUnitVectors(up, axis.normalize());
    scratch.updateMatrix();
    mesh.setMatrixAt(i, scratch.matrix);
  }
  function mount(target, x, y, z) {
    return target
      .set(x, y - cg, z)
      .applyQuaternion(body.quaternion)
      .add(body.position);
  }
  function clearTread(pivot, groundAt, distance) {
    for (let i = 0; i < 4; i++) {
      pivot.updateWorldMatrix(false, false);
      let overlap = 0;
      for (const point of tread) {
        contact.copy(point).applyMatrix4(pivot.matrixWorld);
        overlap = Math.max(overlap, groundAt(contact.x, contact.z, distance) - contact.y);
      }
      if (overlap < 0.0015) break;
      pivot.position.y += (overlap + 0.002) / group.matrixWorld.elements[5];
    }
  }
  function ackermannAngle(steer, side) {
    if (Math.abs(steer) < 1e-4) return steer;
    return -steer * (side === Math.sign(steer) ? 1.07 : 0.94);
  }

  function update(steer, spin, pitch, roll, heave, travel, groundAt, distance, rearSpin = spin, wheelSpinAngles = null) {
    body.rotation.set(pitch, 0, roll, 'YXZ');
    body.position.y = cg + heave;
    if (groundAt) group.updateWorldMatrix(true, false);
    for (const w of wheels) {
      const p = w.pivot.position,
        side = w.side,
        travelAtWheel = travel?.[w.contact] ?? 0;
      p.y = car.wheelRadius + travelAtWheel;
      const bodyAtWheel = heave + p.x * Math.sin(roll) - p.z * Math.sin(pitch);
      const compression = travelAtWheel - bodyAtWheel;
      const camber = side * (0.012 + THREE.MathUtils.clamp(compression * 0.23, -0.024, 0.035));
      w.pivot.rotation.set(0, w.front ? ackermannAngle(steer, side) : 0, camber, 'YXZ');
      if (groundAt) clearTread(w.pivot, groundAt, distance);
      w.disc.rotation.x = -(wheelSpinAngles ? (wheelSpinAngles[w.contact] ?? 0) : (w.front ? spin : rearSpin));
      start.set(p.x - side * 0.088, p.y - 0.038, p.z);
      mount(end, p.x - side * 0.184, car.wheelRadius + 0.349, p.z + 0.041);
      transform(coilovers, w.contact, start, end);
      mount(start, p.x - side * 0.309, car.wheelRadius - 0.083, p.z);
      end.set(p.x - side * 0.101, p.y - 0.061, p.z);
      transform(wishbones, w.contact, start, end);
    }
    coilovers.instanceMatrix.needsUpdate = true;
    wishbones.instanceMatrix.needsUpdate = true;
  }
  return {
    update,
    dispose() {
      coilovers.dispose();
      wishbones.dispose();
    },
  };
}
