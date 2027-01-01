// Rooks feeding beside the road. They scatter when the car comes near, and the
// same flock then waits further on. The vertex shader folds, flaps and flies.
import * as THREE from 'three';
import { animals } from './world/animals.js';
import { openPart } from './world/crowd.js';
import { applyStageLighting } from './world/daylight.js';

const count = 26, gone = 13;

// Nose along -z with the wings spread. `role` holds
// 1 for a wing, how far out along it a vertex lies and how open it is to the sky.
function rook() {
  const { positions, normals, roles, index } = openPart(animals.rook.near);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('role', new THREE.Float32BufferAttribute(roles, 4));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

export function makeBirds(scene, route) {
  const uniforms = { uFlown: { value: 0 }, uClock: { value: 0 } };
  const material = new THREE.MeshLambertMaterial({ color: 0x1b1d22, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 habit;\nattribute vec4 role;\nvarying vec2 vFeather;\nuniform float uFlown, uClock;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // habit: its nerve, its wing beat and the way it turns.
        float aloft = max(0., uFlown - habit.x * .9), open = smoothstep(0., .25, aloft);
        float out_ = .5 * role.z, beat = sin(uClock * (15. + 5. * habit.y) + habit.y * 40.);
        vFeather = vec2(role.w, step(position.z, -.205));
        // On the ground the wings lie along the back and the bird pecks.
        if (role.x > .5) {
          float chord = position.z + .165;
          transformed = mix(vec3(sign(position.x) * (.055 - .035 * role.z), .15 - .05 * role.z - .28 * chord * (1. - role.z), -.1 + .25 * role.z + .5 * chord), position, open);
        }
        else if (position.y < .05) transformed.y = mix(position.y, .05, open);
        transformed.y += out_ * open * (beat * .85 + .12);
        transformed.y += (1. - open) * position.z * .7 * smoothstep(.55, .9, sin(uClock * 1.7 + habit.y * 50.));
        float turn = (habit.z - .5) * .5 * aloft;
        transformed.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * transformed.xz;
        float gone_ = aloft * (4. + 1.6 * min(aloft, 4.));
        transformed.x += (habit.z - .5) * aloft * aloft * 1.1;
        transformed.z -= gone_;
        transformed.y += .06 + aloft * (2.1 + habit.y * 1.3) - .06 * aloft * aloft + open * beat * -.05;`);
    // The bare grey base of the bill.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFeather;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(.12, .11, .10), vFeather.y) * mix(.5, 1., vFeather.x);');
  };
  material.customProgramCacheKey = () => 'rally-rooks';
  const mesh = new THREE.InstancedMesh(rook(), material, count);
  const habits = Float32Array.from({ length: count * 3 }, Math.random);
  mesh.geometry.setAttribute('habit', new THREE.InstancedBufferAttribute(habits, 3));
  mesh.name = 'Rooks';
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
  applyStageLighting(mesh);

  const spots = route.site.birdSpots.flatMap(([from, to]) => {
    const places = [];
    for (let d = from * route.length + 70; d < to * route.length; d += 310) places.push(d);
    return places;
  });
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  const at = new THREE.Vector3(), middle = new THREE.Vector3();
  let perched = null, flying = false;

  function perch(d, onward) {
    const p = route.sample(d), side = Math.sin(d) > 0 ? 1 : -1;
    middle.set(0, 0, 0);
    for (let i = 0; i < count; i++) {
      const along = (Math.random() - 0.5) * 15, off = side * (p.width / 2 + 3 + Math.random() * 9);
      const x = p.x + Math.cos(p.heading) * off + Math.sin(p.heading) * along;
      const z = p.z + Math.sin(p.heading) * off - Math.cos(p.heading) * along;
      at.set(x, route.heightAt(x, z, d), z);
      middle.addScaledVector(at, 1 / count);
      // They leave across the road, ahead of the car.
      const heading = p.heading + (onward < 0 ? Math.PI : 0) - side * onward * (0.1 + Math.random() * 0.6);
      mesh.setMatrixAt(i, matrix.compose(at, turn.setFromAxisAngle(up, -heading), one));
    }
    mesh.instanceMatrix.needsUpdate = true;
    uniforms.uFlown.value = 0;
    perched = d;
    flying = false;
  }

  return {
    update(car, dt, distance, onward) {
      uniforms.uClock.value += dt;
      if (flying) {
        uniforms.uFlown.value += dt;
        if (uniforms.uFlown.value > gone) flying = mesh.visible = false;
        return;
      }
      let next, best = Infinity;
      for (let i = 0; i < spots.length; i++) {
        const d = spots[i];
        const ahead = (d - distance) * onward;
        if (ahead > (d === perched ? -30 : 130) && ahead < best) {
          best = ahead;
          next = d;
        }
      }
      if (next !== undefined && next !== perched) perch(next, onward);
      mesh.visible = next !== undefined && Math.abs(next - distance) < 260;
      flying = mesh.visible && Math.hypot(car.x - middle.x, car.z - middle.z) < 20 + Math.abs(car.speed) * 0.75;
    },
    hide() {
      flying = mesh.visible = false;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
      material.dispose();
    },
  };
}
