import * as THREE from 'three';
import { branchFraction } from './sight.js';

// A single visible plant can keep a 54 m block of branch meshes alive.
// Gather the colour pass by model after the road visibility test. Keep the
// original cells, matrices and indices intact for collisions, shadows and
// the offline visibility bake.
export function plantBatches(root) {
  const sources = [], groups = new Map(), batches = [];
  const capacities = { branches: 96, rowModels: 256, rows: 2048 };

  function register({ node, layer }) {
    const capacity = capacities[layer];
    if (!capacity || !node.isInstancedMesh) return;
    const { geometry, material } = node;
    const key = geometry.id + '/' + material.id;
    let group = groups.get(key);
    if (!group) {
      // The ground footprint need only cover the horizontal axes of the
      // model. Use the whole sphere for a bent spray or a leaning branch.
      const { boundingSphere: b } = geometry;
      const radius = Math.hypot(b.center.x, b.center.z) + b.radius;
      const height = geometry.attributes.treeHeight?.getX(0);
      group = { geometry, material, layer, radius, height, capacity, meshes: [], count: 0 };
      groups.set(key, group);
    }
    sources.push({ node, group, version: 0, active: false });
  }

  function allocate(group) {
    const { geometry, material, capacity, layer } = group;
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = 'Roadside ' + layer;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * capacity), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    root.add(mesh);
    batches.push(mesh);
    return mesh;
  }

  function clear() {
    for (const mesh of batches) mesh.visible = false;
    for (const group of groups.values()) group.count = 0;
  }

  function submit(attribute, count) {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
  }

  function draw(x, z, fwdX, fwdZ, sinCone, cosCone, ranges) {
    clear();
    for (const source of sources) {
      const { node, group } = source;
      source.active = node.visible;
      if (!node.visible) continue;
      node.visible = false;
      source.version = node.instanceMatrix.version;
      const { layer, capacity, meshes, radius } = group;
      const m = node.instanceMatrix.array, c = node.instanceColor.array;
      // Cached culls can trail the eye by 5 m and the quality ramp by
      // .04. The fastest-moving band is that of the painted rows.
      const reach = ranges[layer] + (layer === 'rows' ? 12 : 8);
      for (let i = 0; i < node.count; i++) {
        const a = i * 16;
        const dx = m[a + 12] - x, dz = m[a + 14] - z;
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq > reach * reach) continue;
        if (group.height) {
          // Same height rule as treeLodShader. Keep the whole fade and
          // the full movement margin, including for a leaning sapling.
          const heightM = group.height * Math.sqrt(m[a + 4] ** 2 + m[a + 5] ** 2 + m[a + 6] ** 2);
          const limit = ranges.branches * branchFraction(heightM) + 8;
          if (distanceSq > limit * limit) continue;
        }
        const scale = Math.max(Math.abs(m[a]), Math.abs(m[a + 2]), Math.abs(m[a + 5]), Math.abs(m[a + 8]), Math.abs(m[a + 10]));
        const extent = 7 + radius * scale * 1.5;
        const fwd = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * fwdZ - dz * fwdX);
        if (fwd < -extent || side * cosCone - fwd * sinCone > extent) continue;
        const slot = Math.floor(group.count / capacity);
        const mesh = (meshes[slot] ??= allocate(group));
        const row = group.count++ % capacity;
        const matrix = mesh.instanceMatrix.array, color = mesh.instanceColor.array;
        for (let k = 0; k < 16; k++) matrix[row * 16 + k] = m[a + k];
        for (let k = 0; k < 3; k++) color[row * 3 + k] = c[i * 3 + k];
        mesh.count = row + 1;
        mesh.visible = true;
      }
    }
    for (const mesh of batches) if (mesh.visible) {
      submit(mesh.instanceMatrix, mesh.count);
      submit(mesh.instanceColor, mesh.count);
    }
  }

  // A sapling can still be falling after the car has stopped.
  function moved() {
    for (const source of sources)
      if (source.active && source.version !== source.node.instanceMatrix.version) return true;
    return false;
  }
  return { register, draw, moved, clear };
}
