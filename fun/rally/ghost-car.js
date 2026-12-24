// A pale outline of the car being chased. It casts no shadow, and it thins
// out near the driver so that it never hides the road.
import * as THREE from 'three';
import { buildCarAsync } from './cars.js';
import { weather } from './world/daylight.js';

const left = new Set(['Rally glass', 'Rally decal']);

function outline(group) {
  group.updateMatrixWorld(true);
  const toGroup = group.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4(), instance = new THREE.Matrix4();
  const positions = [], normals = [], indices = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3(), turn = new THREE.Matrix3();
  function add(geometry) {
    const start = positions.length / 3, from = geometry.attributes;
    turn.getNormalMatrix(matrix);
    for (let i = 0; i < from.position.count; i++) {
      p.fromBufferAttribute(from.position, i).applyMatrix4(matrix);
      n.fromBufferAttribute(from.normal, i).applyMatrix3(turn).normalize();
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
    for (let i = 0; i < geometry.index.count; i++) indices.push(start + geometry.index.getX(i));
  }
  group.traverse((mesh) => {
    if (!mesh.isMesh || left.has(mesh.material.name) || !mesh.geometry.index) return;
    if (!mesh.isInstancedMesh) {
      matrix.multiplyMatrices(toGroup, mesh.matrixWorld);
      add(mesh.geometry);
      return;
    }
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, instance);
      matrix.multiplyMatrices(toGroup, mesh.matrixWorld).multiply(instance);
      add(mesh.geometry);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export async function makeGhostCar(scene, car, signal) {
  const model = await buildCarAsync(car, { studio: true, signal });
  const geometry = outline(model.group);
  model.dispose();
  const strength = { value: 0 };
  const material = new THREE.ShaderMaterial({
    uniforms: { strength, air: weather.air },
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    vertexShader: `varying vec3 vNormal, vView;
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.);
        vNormal = normalMatrix * normal;
        vView = -seen.xyz;
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: `uniform float strength;
      uniform vec3 air;
      varying vec3 vNormal, vView;
      void main() {
        float rim = 1. - abs(dot(normalize(vNormal), normalize(vView)));
        rim *= rim;
        gl_FragColor = vec4(mix(vec3(.30, .58, .82), vec3(.85, 1.1, 1.25), rim) * (.35 + .65 * air), (.24 + .62 * rim) * strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  // Fill the depth first, or the far side of the body shows through the near one.
  const cover = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
  const shape = new THREE.Mesh(geometry, material), hull = new THREE.Mesh(geometry, cover);
  hull.renderOrder = 8;
  shape.renderOrder = 9;
  const group = new THREE.Group();
  group.name = 'Ghost car';
  group.add(hull, shape);
  group.visible = false;
  scene.add(group);
  return {
    group,
    place(pose, driver) {
      const gap = Math.hypot(pose.x - driver.x, pose.z - driver.z);
      strength.value = THREE.MathUtils.smoothstep(gap, 5, 13) * (1 - THREE.MathUtils.smoothstep(gap, 260, 330));
      group.visible = strength.value > 0.01;
      if (!group.visible) return;
      group.position.set(pose.x, pose.supportY, pose.z);
      group.rotation.set(pose.pitch, -pose.heading, pose.roll, 'YXZ');
      group.updateMatrixWorld();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      cover.dispose();
      group.removeFromParent();
    },
  };
}
