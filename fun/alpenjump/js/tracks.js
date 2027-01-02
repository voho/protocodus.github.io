/* What a landing leaves in the groomed snow: two ski tracks from where the
   jumper came down, or the wide furrow of a fall. */
import * as THREE from 'three';
import { dress } from './light.js';
import { hillY, HILL } from './model.js';

const STEP = 0.4;

export function createTracks() {
  // Unlit, laid over the snow as a shade of it: a groove is in its own shadow whatever the hour.
  const material = dress(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.30, 0.36, 0.50), transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  let from = 0, strips = 0, rows = 0;
  return {
    mesh,
    clear() { mesh.visible = false; },
    /* Lay them from x down to the end of the hill, along z; lanes are [offset, half width] across. */
    lay(x, z, lanes) {
      from = x; strips = lanes.length; rows = Math.max(2, Math.ceil((HILL.end - 14 - x) / STEP));
      const position = new Float32Array(rows * strips * 6), index = [];
      for (let r = 0; r < rows; r++) {
        const at = x + r * STEP, y = hillY(at) + 0.025;
        lanes.forEach(([off, half], s) => {
          // The first metre fans in from nothing: the skis bite as the weight comes onto them.
          const w = half * Math.min(1, r / 3), o = (r * strips + s) * 6;
          position.set([at, y, z + off - w, at, y, z + off + w], o);
          if (r < rows - 1) { const a = (r * strips + s) * 2, b = a + strips * 2; index.push(a, a + 1, b, a + 1, b + 1, b); }
        });
      }
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BufferGeometry();
      mesh.geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
      mesh.geometry.setIndex(index);
      mesh.geometry.setDrawRange(0, 0);
      mesh.visible = true;
    },
    /* Show them as far as the jumper has come. */
    reach(x) {
      if (mesh.visible) mesh.geometry.setDrawRange(0, Math.max(0, Math.min(rows - 1, Math.floor((x - from) / STEP))) * strips * 6);
    },
  };
}
