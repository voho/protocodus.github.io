// The television helicopter. It joins the car where the country is open, flies
// ahead of it over the verge and leaves before the trees close in.
import * as THREE from 'three';
import { applyStageLighting } from './world/daylight.js';

const RED = 0xb3201c, WHITE = 0xe9e6dd, GLASS = 0x11181d, DARK = 0x23272a;
const rotorSpeed = 41;

function airframe() {
  const positions = [], normals = [], colors = [], tint = new THREE.Color();
  // The nose points down -z, as on the cars.
  function put(geometry, paint, x, y, z, rx = 0, ry = 0, rz = 0) {
    geometry.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    const flat = geometry.toNonIndexed(), { position, normal } = flat.attributes;
    for (let i = 0; i < position.count; i++) {
      const p = [position.getX(i), position.getY(i), position.getZ(i)];
      positions.push(...p);
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      colors.push(...tint.set(typeof paint === 'function' ? paint(...p) : paint).toArray());
    }
    geometry.dispose();
    flat.dispose();
  }
  const canopy = (x, y, z) => (z < -0.55 && y > 1.15 && Math.abs(x) > 0.05 ? GLASS : z > -0.3 && z < 0.6 && y > 1.45 && y < 1.95 ? GLASS : y < 1.05 ? RED : WHITE);
  put(new THREE.SphereGeometry(1, 28, 20).scale(0.86, 0.92, 2.05), canopy, 0, 1.4, 0);
  put(new THREE.SphereGeometry(1, 14, 10).scale(0.5, 0.36, 1.35), RED, 0, 2.28, 0.55);
  put(new THREE.CylinderGeometry(0.13, 0.42, 5.2, 12), (x, y) => (y < 1.62 ? RED : WHITE), 0, 1.72, 3.9, Math.PI / 2 - 0.045);
  put(new THREE.BoxGeometry(0.09, 1.55, 0.72), RED, 0, 2.35, 6.45, -0.42);
  put(new THREE.BoxGeometry(2.1, 0.06, 0.42), WHITE, 0, 1.85, 5.35);
  put(new THREE.CylinderGeometry(0.07, 0.09, 0.62, 8), DARK, 0, 2.8, 0.25);
  for (const side of [-1, 1]) {
    put(new THREE.CylinderGeometry(0.045, 0.045, 3.3, 7), DARK, side * 1.02, 0.08, -0.05, Math.PI / 2);
    for (const z of [-0.8, 0.8]) put(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 6), DARK, side * 0.82, 0.38, z, 0, 0, side * 0.5);
    put(new THREE.BoxGeometry(0.05, 0.62, 0.3), WHITE, side * 1.05, 1.85, 5.35);
  }
  // The gimballed camera under the nose.
  put(new THREE.SphereGeometry(0.24, 12, 10), DARK, 0, 0.42, -1.35);
  return solid(positions, normals, colors);
}

function solid(positions, normals, colors) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

// A spinning rotor reads as a faint disc with a few darker streaks.
function rotor(radius) {
  const material = new THREE.MeshBasicMaterial({ color: 0x15191c, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexColors: true });
  const positions = [], colors = [], slices = 48;
  for (let i = 0; i < slices; i++) {
    const a = (i / slices) * 2 * Math.PI, b = ((i + 1) / slices) * 2 * Math.PI;
    positions.push(0, 0, 0, Math.sin(b) * radius, 0.12, Math.cos(b) * radius, Math.sin(a) * radius, 0.12, Math.cos(a) * radius);
    // Both ends of the blade darken the sky behind them and fade out.
    const shade = (k) => 0.1 + 0.55 * Math.max(0, 1 - ((k % (slices / 2)) / (slices / 2)) * 2.4) ** 2;
    const middle = (shade(i) + shade(i + 1)) / 2;
    colors.push(1, 1, 1, middle, 1, 1, 1, shade(i + 1) * 0.8, 1, 1, 1, shade(i) * 0.8);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  return new THREE.Mesh(geometry, material);
}

export function makeHelicopter(scene, route) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(airframe(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.12 }));
  const main = rotor(5.4), tail = rotor(0.95), beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 0.5, 0.3) }));
  main.position.set(0, 3.08, 0.25);
  tail.position.set(0.16, 2.5, 6.5);
  tail.rotation.z = Math.PI / 2;
  beacon.position.set(0, 0.42, 1.2);
  group.add(body, main, tail, beacon);
  group.name = 'Television helicopter';
  group.visible = false;
  scene.add(group);
  applyStageLighting(group);

  const place = new THREE.Vector3(), goal = new THREE.Vector3(), speed = new THREE.Vector3(), wish = new THREE.Vector3();
  const heard = { rotor: 0, rotorSide: 0 };
  let clock = 0, yaw = 0, bank = 0;

  return {
    group,
    heard,
    // `distance` is measured along the forward stage, and `onward` is -1 on the return.
    update(car, dt, camera, distance, onward, grounded) {
      clock += dt;
      const station = distance / route.length;
      const wanted = !grounded && route.site.flights.some(([from, to]) => station > from && station < to);
      const road = route.sample(distance);
      const fx = Math.sin(car.heading), fz = -Math.cos(car.heading);
      if (!group.visible) {
        heard.rotor = 0;
        if (!wanted) return;
        // It comes in from beyond the next hill.
        place.set(car.x + fx * 430 - fz * 160, road.y + 95, car.z + fz * 430 + fx * 160);
        speed.set(-fx * 20, 0, -fz * 20);
        yaw = car.heading + Math.PI;
        group.visible = true;
      }
      if (wanted) {
        // Over the road that the car is about to reach, so the driver sees it.
        const p = route.sample(distance + onward * 150), sway = Math.sin(clock * 0.21) * 16;
        goal.set(p.x + Math.cos(p.heading) * sway, 0, p.z + Math.sin(p.heading) * sway);
      }
      else goal.set(place.x + speed.x * 6 - fz * 120, 0, place.z + speed.z * 6 + fx * 120);
      const ground = Math.max(route.heightAt(goal.x, goal.z), route.heightAt(place.x, place.z), road.y);
      goal.y = ground + (wanted ? 17 + 3 * Math.sin(clock * 0.33) : 110);
      // Fly like something with weight: chase the goal with limited thrust.
      wish.subVectors(goal, place).multiplyScalar(0.55).clampLength(0, 62).sub(speed).multiplyScalar(1.1).clampLength(0, 15);
      speed.addScaledVector(wish, dt);
      place.addScaledVector(speed, dt);
      place.y = Math.max(place.y, route.heightAt(place.x, place.z) + 15);

      const pace = Math.hypot(speed.x, speed.z), course = Math.atan2(speed.x, -speed.z);
      // At speed it flies nose first, and it turns to the car when it hovers.
      const toCar = Math.atan2(car.x - place.x, -(car.z - place.z));
      const turn = pace > 14 ? course : toCar;
      yaw += Math.atan2(Math.sin(turn - yaw), Math.cos(turn - yaw)) * (1 - Math.exp(-dt * 1.4));
      const across = wish.x * Math.cos(yaw) + wish.z * Math.sin(yaw);
      bank += (-across * 0.035 - bank) * (1 - Math.exp(-dt * 2.5));
      group.position.copy(place);
      group.rotation.set(-Math.min(0.24, pace * 0.0052), -yaw, bank, 'YXZ');
      main.rotation.y = clock * rotorSpeed;
      tail.rotation.x = clock * 60;
      beacon.visible = clock % 1.1 < 0.12;
      group.updateMatrixWorld(true);

      const dx = place.x - camera.position.x, dz = place.z - camera.position.z, away = Math.hypot(dx, place.y - camera.position.y, dz);
      heard.rotor = 1 / (1 + (away / 55) ** 2);
      const axis = camera.matrixWorld.elements;
      heard.rotorSide = (dx * axis[0] + dz * axis[2]) / (away + 10);
      if (!wanted && away > 620) group.visible = false;
    },
    reset() {
      group.visible = false;
      heard.rotor = 0;
    },
    dispose() {
      group.removeFromParent();
      group.traverse((node) => {
        node.geometry?.dispose();
        node.material?.dispose();
      });
    },
  };
}
