import * as THREE from 'three';
import { hash, smooth } from '../../geology/surface.js';

// The ortho ends in the sound, but the wider 64 m height survey still has
// Great Blasket and Beginish. Sample that grid at its original resolution.
export function* blaskets(c) {
  const { land } = c.route, points = [], colours = [], indices = [];
  const slate = new THREE.Color(0x474e51), grass = new THREE.Color(0x787952), tint = new THREE.Color();
  const stride = 85;
  for (let z = -2304; z <= 3264; z += 64) {
    for (let col = 0; col < stride; col++) {
      const x = -10752 + 64 * col;
      // The western tip crosses the survey boundary. Taper its last row
      // below the water instead of stretching it to the edge of the sky.
      const y = land.height(x, z) * smooth(-10752, -10368, x), i = points.length / 3;
      // Depth is compressed in the vertex shader. Pin submerged samples
      // to the waterline so a lifted underwater skirt cannot show through.
      points.push(x, Math.max(land.lake - 0.7, y), z);
      const green = smooth(18, 110, y) * (0.65 + 0.35 * hash(x, z));
      tint.copy(slate).lerp(grass, green).multiplyScalar(0.82 + 0.27 * hash(z, x));
      colours.push(tint.r, tint.g, tint.b);
      if (!col || i < stride) continue;
      const a = i - stride - 1, b = i - stride, d = i - 1;
      if (Math.max(y, points[a * 3 + 1], points[b * 3 + 1], points[d * 3 + 1]) > land.lake) indices.push(a, d, b, d, i, b);
    }
    if (z % 1024 === 0) yield;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // Some summits are 10 km away. Bring them inside the camera's far plane
  // along the sight ray so their bearing, profile and parallax stay correct.
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      // At the western tip the water ends at the far clip plane. Drop
      // the submerged edge to meet that last visible strip of ocean.
      float km = length(position.xz - cameraPosition.xz) * .001;
      float toe = 1. - smoothstep(.5, 6., position.y);
      transformed.y -= max(0., cameraPosition.y) * max(0., km / 5.32 - 1.) * toe;
      #include <project_vertex>
      float metres = length(mvPosition.xyz);
      mvPosition.xyz *= min(1., (1720. + metres * .115) / metres);
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  mat.customProgramCacheKey = () => 'blaskets';
  const islands = new THREE.Mesh(geo, mat);
  islands.frustumCulled = false;
  islands.userData.hill = true;
  c.root.add(islands);
}
