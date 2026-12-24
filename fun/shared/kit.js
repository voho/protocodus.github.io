/* A kit of small clay-like pieces for the scenery and the creatures. Pieces
   are merged as they are added, so a whole jungle is one geometry, one
   material and one draw call. Colour, sway in the wind and glow live in
   vertex attributes. */
import * as THREE from 'three';

const primitives = {
  ball: new THREE.SphereGeometry(1, 11, 7),
  orb: new THREE.SphereGeometry(1, 28, 18), // for faces, which are seen up close
  bead: new THREE.SphereGeometry(1, 6, 4),
  dome: new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2),
  box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  tube: new THREE.CylinderGeometry(1, 1, 1, 10).translate(0, 0.5, 0),
  taper: new THREE.CylinderGeometry(0.6, 1, 1, 9).translate(0, 0.5, 0),
  twig: new THREE.CylinderGeometry(0.75, 1, 1, 5, 1, true).translate(0, 0.5, 0),
  cone: new THREE.ConeGeometry(1, 1, 9).translate(0, 0.5, 0),
  shard: new THREE.ConeGeometry(1, 1, 5, 1).translate(0, 0.5, 0).toNonIndexed(),
  ring: new THREE.TorusGeometry(1, 0.22, 6, 16).rotateX(Math.PI / 2),
  hoop: new THREE.TorusGeometry(1, 0.08, 4, 18).rotateX(Math.PI / 2),
  disc: new THREE.CircleGeometry(1, 18).rotateX(-Math.PI / 2),
};
primitives.shard.computeVertexNormals();
/* Rounder ones for the big pieces of a big screen. */
const rounder = { ball: new THREE.SphereGeometry(1, 17, 11), cone: new THREE.ConeGeometry(1, 1, 18).translate(0, 0.5, 0), dome: new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2) };

/* A few lumpy stones with flat faces. */
export const stones = [1, 2, 3].map((k) => {
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const at = geometry.attributes.position, point = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    point.fromBufferAttribute(at, i);
    // The same corner is stored once per face; displace it by where it is.
    const bump = Math.sin(point.x * 3.1 * k + k) * Math.cos(point.y * 2.7 + k * 2) * Math.sin(point.z * 3.7 - k);
    point.multiplyScalar(0.92 + bump * 0.24);
    at.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
});

/* A leaf lying along +z from the origin, folded at the rib and drooping. */
const leaves = new Map();
export function leaf(width = 0.3, droop = 0.5, lift = 0.25) {
  const key = `${width}:${droop}:${lift}`;
  if (leaves.has(key)) return leaves.get(key);
  const steps = 5, positions = [], index = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const half = width * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.1)) ** 0.8;
    const y = lift * t * 2 - droop * t * t;
    positions.push(-half, y - half * 0.35, t, 0, y, t, half, y - half * 0.35, t);
    if (i < steps) {
      const a = i * 3;
      index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  leaves.set(key, geometry);
  return geometry;
}

export function createKit({ fine = false } = {}) {
  const positions = [], normals = [], colours = [], motion = [], index = [];
  const base = new THREE.Matrix4(), local = new THREE.Matrix4(), full = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const point = new THREE.Vector3(), normal = new THREE.Vector3(), tint = new THREE.Color();
  const quaternion = new THREE.Quaternion(), euler = new THREE.Euler(), scaling = new THREE.Vector3();
  let phase = 0, tall = 1;

  const kit = {
    /* One piece. `size` is a number or three; `sway` bends it in the wind by
       its height, `glow` adds its own light, `flap` beats it like a wing. */
    put(shape, colour, at = [0, 0, 0], size = 1, turn = [0, 0, 0], { sway = 0, glow = 0, flap = 0, shade = true } = {}) {
      scaling.set(...(Array.isArray(size) ? size : [size, size, size]));
      const big = fine && Math.max(scaling.x, scaling.z) * base.getMaxScaleOnAxis() > 0.25;
      const geometry = typeof shape === 'string' ? (big && rounder[shape]) || primitives[shape] : shape;
      local.compose(point.set(...at), quaternion.setFromEuler(euler.set(...turn)), scaling);
      full.multiplyMatrices(base, local);
      normalMatrix.getNormalMatrix(full);
      const from = geometry.attributes.position, facing = geometry.attributes.normal, start = positions.length / 3;
      tint.set(colour);
      for (let i = 0; i < from.count; i++) {
        point.fromBufferAttribute(from, i).applyMatrix4(local);
        const height = Math.max(0, point.y);
        point.applyMatrix4(base);
        normal.fromBufferAttribute(facing, i).applyMatrix3(normalMatrix).normalize();
        positions.push(point.x, point.y, point.z);
        normals.push(normal.x, normal.y, normal.z);
        // Darker towards the ground, a little lighter at the top: the shade
        // a real light would leave between crowded things.
        const lit = shade ? 0.58 + 0.5 * Math.min(1, height / tall) : 1;
        colours.push(tint.r * lit, tint.g * lit, tint.b * lit);
        motion.push(sway * height, glow, phase, flap * Math.abs(point.x));
      }
      if (geometry.index) for (let i = 0; i < geometry.index.count; i++) index.push(start + geometry.index.getX(i));
      else for (let i = 0; i < from.count; i++) index.push(start + i);
      return kit;
    },
    /* Everything `build` puts down stands at x, z; `height` is how tall it is. */
    stand(x, z, scale, turn, height, build) {
      base.compose(point.set(x, 0, z), quaternion.setFromEuler(euler.set(0, turn, 0)), scaling.setScalar(scale));
      phase = x * 1.7 + z * 2.3;
      tall = height;
      build(kit);
      base.identity();
      tall = 1;
    },
    /* Everything `build` puts down moves along and leans sideways by `lean`. */
    shift(x, y, z, lean, build) {
      base.compose(point.set(x, y, z), quaternion.setFromEuler(euler.set(0, 0, lean)), scaling.setScalar(1));
      build(kit);
      base.identity();
    },
    geometry() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
      geometry.setAttribute('motion', new THREE.Float32BufferAttribute(motion, 4));
      geometry.setIndex(index);
      return geometry;
    },
  };
  return kit;
}

/* The one material of everything made with the kit. */
export function clayMaterial(time, { roughness = 0.7, lamps = 1, nudge = new THREE.Vector4(0, 0, -99, 1) } = {}) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.55 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = time;
    shader.uniforms.uLamps = { value: lamps };
    shader.uniforms.uNudge = { value: nudge };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 motion;\nuniform float uWind;\nuniform vec4 uNudge;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vGlow = motion.y;
transformed.x += sin(uWind * 1.1 + motion.z) * motion.x * 0.16 + sin(uWind * 2.7 + motion.z * 1.9 + position.z * 3.0) * motion.x * 0.05;
transformed.z += cos(uWind * 0.9 + motion.z * 1.3) * motion.x * 0.12;
#ifdef USE_INSTANCING
  float beat = sin(uWind * 11.0 + instanceMatrix[3].x * 3.0 + float(gl_InstanceID) * 1.7);
#else
  float beat = sin(uWind * 11.0 + motion.z);
  // A nudge runs outward from where it was given, and what stands there hops and wobbles.
  float away = distance(position.xz, uNudge.xy), since = uWind - uNudge.z - away * 0.09;
  float wobble = since > 0.0 ? exp(-since * 2.7 - away * away / (uNudge.w * uNudge.w)) : 0.0;
  transformed.y = transformed.y * (1.0 + sin(since * 17.0) * 0.3 * wobble) + abs(sin(since * 7.0)) * 0.95 * wobble;
  transformed.x += sin(since * 13.0) * (0.1 + position.y * 0.4) * wobble;
#endif
transformed.y += beat * motion.w;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uLamps;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vGlow * uLamps;');
  };
  material.customProgramCacheKey = () => 'puzzle-clay-v3';
  return material;
}
