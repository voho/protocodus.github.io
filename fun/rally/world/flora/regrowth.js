import * as THREE from 'three';
import { cutLeaves, leafSeed, thinLeafLighting } from './lighting.js';

const up = new THREE.Vector3(0, 1, 0);
const v = (x, y, z) => new THREE.Vector3(x, y, z);
const radial = (a, r, h) => v(Math.sin(a) * r, h, Math.cos(a) * r);

// Three juvenile growth forms have exposed leaders, crooked coppice stems,
// and boughs made of cropped leaf clusters from the mature species atlas.
function saplingGeometry(kind) {
  let seed = 7109811 + kind * 734;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const positions = [],
    colors = [],
    uvs = [],
    indices = [];
  const wood = new THREE.Color(kind === 1 ? 0x675443 : 0x716749);
  function vertex(p, c, u, v) {
    positions.push(p.x, p.y, p.z);
    colors.push(c.r, c.g, c.b);
    uvs.push(u, v);
  }
  function stem(a, b, r0, r1) {
    const b0 = positions.length / 3,
      axis = b.clone().sub(a).normalize();
    const right = axis
      .clone()
      .cross(Math.abs(axis.y) < 0.85 ? up : v(1, 0, 0))
      .normalize();
    const forward = axis.clone().cross(right);
    for (const [p, radius] of [
      [a, r0],
      [b, r1],
    ]) {
      for (let i = 0; i < 4; i++) {
        const theta = i * Math.PI * 0.5;
        vertex(
          p
            .clone()
            .addScaledVector(right, radius * Math.cos(theta))
            .addScaledVector(forward, radius * Math.sin(theta)),
          wood,
          -1,
          -1,
        );
      }
    }
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      indices.push(b0 + i, b0 + 4 + i, b0 + j, b0 + 4 + i, b0 + 4 + j, b0 + j);
    }
  }
  function spray(p, angle, length, width, rise, roll) {
    const b = positions.length / 3,
      direction = radial(angle, 1, rise).normalize();
    const side = direction.clone().cross(up).normalize().applyAxisAngle(direction, roll);
    const tone = new THREE.Color(kind === 1 ? 0xc1ceb5 : 0xe5dfad);
    const offsetX = 0.5,
      offsetY = kind === 1 ? 0 : 0.5;
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 2; i++) {
        const t = j / 2;
        const point = p
          .clone()
          .addScaledVector(direction, t * length)
          .addScaledVector(side, (i - 0.5) * width);
        point.y += Math.sin(Math.PI * t) * length * 0.19;
        vertex(
          point,
          tone.clone().multiplyScalar((0.78 + 0.22 * t) * (0.87 + 0.12 * random())),
          offsetX + 0.003 + i * 0.494,
          offsetY + 0.003 + t * 0.494,
        );
      }
    indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4, b + 3, b + 5, b + 4);
  }
  const multi = kind === 2,
    spruce = kind === 1;
  for (let s = 0; s < (multi ? 5 : 1); s++) {
    const yaw = random() * Math.PI * 2 + s * 2.4,
      h = multi ? 0.65 + random() * 0.38 : 1;
    const root = radial(yaw, multi ? 0.04 : 0, -0.018);
    const middle = radial(yaw, multi ? 0.17 : 0.035, h * 0.49);
    const crown = radial(yaw + 0.36, multi ? 0.39 : 0.085, h);
    stem(root, middle, multi ? 0.013 : 0.019, 0.01);
    stem(middle, crown, 0.01, 0.0027);
    const branches = multi ? 6 : spruce ? 15 : 10;
    for (let j = 0; j < branches; j++) {
      const t = 0.12 + (0.82 * j) / (branches - 1),
        a = yaw + j * 2.39996 + random() * 0.58;
      const join =
        t < 0.49 ? root.clone().lerp(middle, t / 0.49) : middle.clone().lerp(crown, (t - 0.49) / 0.51);
      const reach = (multi ? 0.14 : spruce ? 0.34 : 0.3) * (1 - t * 0.55) * (0.85 + 0.34 * random());
      const tip = join.clone().add(radial(a, reach, (spruce ? -0.025 : 0.115) * (0.8 + random() * 0.4)));
      stem(join, tip, 0.0062, 0.002);
      for (let n = 0; n < 4; n++) {
        const side = n % 2 ? 1 : -1,
          angle = a + side * (0.32 + random() * 0.72);
        const len = (multi ? 0.18 : spruce ? 0.25 : 0.24) * (0.77 + 0.4 * random()) * (1 - 0.19 * t);
        spray(
          join.clone().lerp(tip, 0.31 + n * 0.18),
          angle,
          len,
          len * (spruce ? 0.56 : 0.77),
          spruce ? -0.2 + random() * 0.34 : 0.21 + random() * 0.51,
          (random() - 0.5) * 2.4,
        );
      }
    }
    if (!spruce) spray(crown.clone().lerp(middle, 0.11), yaw, 0.22, 0.13, 1.45, 0.51);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function regrowthPlants(c) {
  const geometry = Array.from({ length: 3 }, (_, kind) => saplingGeometry(kind));
  const foliage = new THREE.MeshLambertMaterial({
    map: c.texture('flora/branch-sprays', true),
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    vertexColors: true,
    alphaToCoverage: true,
  });
  foliage.userData.range = 115;
  foliage.userData.cellSize = 55;
  foliage.onBeforeCompile = (shader) => {
    leafSeed(shader, 'uv.y < .5 || uv.x < 0.');
    thinLeafLighting(shader, .6, 'step(0.,vMapUv.x)', 0, 'vLeafSeed');
    cutLeaves(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      if(vMapUv.x >= 0.){
        #include <map_fragment>
      }
    `,
    );
  };
  return (kind, x, y, z, height, wide, angle, tint, lean) =>
    c.instance(geometry[kind], foliage, x, y, z, wide * height, height, wide * height, angle, tint, lean, 0);
}
