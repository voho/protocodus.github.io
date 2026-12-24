import * as THREE from 'three';

const matrix = new THREE.Matrix4();
const step = new THREE.Quaternion();
const identity = new THREE.Quaternion();
const axis = new THREE.Vector3();
const upright = new THREE.Vector3();

// Moves the instances of roadside things the car has run into. The physics
// keeps the list of what is down; everything here is only the way it falls.
export function createKnocked(ctx) {
  const bodies = [];
  let run, seen = 0;

  function write({ mesh, index }, m) {
    m.toArray(mesh.instanceMatrix.array, index * 16);
    mesh.instanceMatrix.needsUpdate = true;
  }

  function drop(obstacle, { vx, vz }) {
    const speed = Math.hypot(vx, vz) || 1;
    if (obstacle.fall) bodies.push({ obstacle, moving: true, down: 0, dx: vx / speed, dz: vz / speed });
    for (const { batch, index } of obstacle.parts ?? []) {
      const mesh = batch.mesh, home = new THREE.Matrix4().fromArray(mesh.instanceMatrix.array, index * 16);
      const body = {
        mesh, index, home, obstacle, moving: true,
        position: new THREE.Vector3(), turn: new THREE.Quaternion(), scale: new THREE.Vector3(),
      };
      home.decompose(body.position, body.turn, body.scale);
      bodies.push(body);
      // The distant painting of a tree cannot lie down. It disappears instead.
      if (mesh.material.userData.canopyCard) {
        body.moving = false;
        write(body, matrix.makeScale(1e-4, 1e-4, 1e-4).setPosition(body.position));
        continue;
      }
      if (obstacle.topples) {
        // The trunk snaps low down and the crown swings over, away from the car.
        body.axis = new THREE.Vector3(vz / speed, 0, -vx / speed);
        body.rest = body.turn.clone();
        body.angle = 0.04;
        body.rate = Math.min(2.4, 0.5 + speed * 0.09);
        continue;
      }
      const box = (mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox));
      body.centre = box.getCenter(new THREE.Vector3()).multiply(body.scale);
      const size = box.getSize(new THREE.Vector3()).multiply(body.scale);
      // Longest side first: that is the one which ends up flat on the ground.
      body.long = new THREE.Vector3().setComponent([size.x, size.y, size.z].indexOf(Math.max(size.x, size.y, size.z)), 1);
      body.half = Math.max(size.x, size.y, size.z) / 2;
      body.thick = Math.min(size.x, size.y, size.z) / 2;
      body.position.add(axis.copy(body.centre).applyQuaternion(body.turn));
      const light = 1 / (1 + obstacle.mass / 45), kick = 0.55 + 0.45 * Math.random();
      body.velocity = new THREE.Vector3(vx * light * kick, 0.8 + speed * 0.16 * light * (0.6 + Math.random()), vz * light * kick);
      body.velocity.x += (Math.random() - 0.5) * speed * 0.14;
      body.velocity.z += (Math.random() - 0.5) * speed * 0.14;
      body.spin = new THREE.Vector3(vz / speed, (Math.random() - 0.5) * 0.9, -vx / speed)
        .multiplyScalar(Math.min(13, speed * 0.62) * light);
    }
  }

  function topple(body, dt) {
    // An inverted pendulum with leaves for a brake.
    body.rate += (Math.sin(body.angle) * 7 - body.rate * 0.7) * dt;
    body.angle += body.rate * dt;
    if (body.angle > 1.5) {
      body.angle = 1.5;
      body.rate *= -0.16;
      if (Math.abs(body.rate) < 0.12) body.moving = false;
    }
    body.turn.setFromAxisAngle(body.axis, body.angle).multiply(body.rest);
  }

  function fly(body, dt) {
    const { position, velocity, spin, turn } = body;
    velocity.y -= 9.81 * dt;
    position.addScaledVector(velocity, dt);
    const rate = spin.length();
    if (rate > 1e-4) turn.premultiply(step.setFromAxisAngle(axis.copy(spin).divideScalar(rate), rate * dt));
    upright.copy(body.long).applyQuaternion(turn);
    const lean = Math.abs(upright.y),
      floor = ctx.drivingGround(position.x, position.z) + body.half * lean + body.thick * (1 - lean);
    if (position.y > floor) return;
    position.y = floor;
    if (velocity.y < 0) velocity.y *= -0.3;
    const grip = Math.exp(-dt * 5);
    velocity.x *= grip;
    velocity.z *= grip;
    spin.multiplyScalar(Math.exp(-dt * 4));
    // Its own weight lays it flat.
    axis.set(upright.x, 0, upright.z);
    if (axis.lengthSq() < 1e-4) axis.set(1, 0, 0);
    turn.premultiply(step.setFromUnitVectors(upright, axis.normalize()).slerp(identity, Math.exp(-dt * 7)));
    if (velocity.lengthSq() < 0.05 && lean < 0.03) body.moving = false;
  }

  return function update(state, dt) {
    const { knocked } = state;
    if (!knocked) return;
    if (knocked !== run) {
      // A new run finds everything standing again.
      for (const body of bodies)
        if (body.home) write(body, body.home);
        else body.obstacle.fall(0, 0, 0);
      bodies.length = seen = 0;
      run = knocked;
    }
    if (knocked.size > seen) {
      let i = 0;
      for (const [obstacle, hit] of knocked) if (i++ >= seen) drop(obstacle, hit);
      seen = knocked.size;
    }
    if (!(dt > 0)) return;
    for (const body of bodies) {
      if (!body.moving) continue;
      if (body.obstacle.fall) {
        body.down = Math.min(1, body.down + dt * 3.2);
        body.obstacle.fall(body.down ** 2, body.dx, body.dz);
        body.moving = body.down < 1;
        continue;
      }
      if (body.axis) topple(body, Math.min(dt, 0.05));
      else fly(body, Math.min(dt, 0.05));
      matrix.compose(body.position, body.turn, body.scale);
      if (body.centre) {
        axis.copy(body.centre).applyQuaternion(body.turn).negate();
        matrix.elements[12] += axis.x;
        matrix.elements[13] += axis.y;
        matrix.elements[14] += axis.z;
      }
      write(body, matrix);
    }
  };
}

