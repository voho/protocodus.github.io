/* Small tools for putting built things together. (From Eiskanal's village.) */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

/* Collects coloured triangles; everything static here ends up in a few meshes. */
export function builder() {
  const position = [], color = [], uv = [], index = [];
  const c = new THREE.Color(), e = new THREE.Vector3();
  const api = {
    quad(a, b, d, f, tint, uvs) {
      const o = position.length / 3;
      c.set(tint);
      for (const p of [a, b, d, f]) { position.push(p.x, p.y, p.z); color.push(c.r, c.g, c.b); }
      uv.push(...(uvs || [0, 0, 1, 0, 1, 1, 0, 1]));
      index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    },
    tri(a, b, d, tint) {
      const o = position.length / 3;
      c.set(tint);
      for (const p of [a, b, d]) { position.push(p.x, p.y, p.z); color.push(c.r, c.g, c.b); uv.push(0, 0); }
      index.push(o, o + 1, o + 2);
    },
    /* A box given by its middle, half sizes and a matrix. */
    box(m, x, y, z, hx, hy, hz, tint, wall) {
      const at = (a, b, d) => new THREE.Vector3(x + a * hx, y + b * hy, z + d * hz).applyMatrix4(m);
      const face = (p, q, r, s, w, h) => api.quad(p, q, r, s, tint, wall ? [0, 0, w, 0, w, h, 0, h] : null);
      face(at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1), hx * 2, hy * 2);
      face(at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1), hx * 2, hy * 2);
      face(at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), hz * 2, hy * 2);
      face(at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1), hz * 2, hy * 2);
      if (!wall) {
        face(at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1));
        face(at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1));
      }
    },
    /* A beam between two points. */
    beam(a, b, width, tint) {
      const length = a.distanceTo(b);
      const turn = new THREE.Quaternion().setFromUnitVectors(UP, e.subVectors(b, a).normalize());
      const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), turn, new THREE.Vector3(1, 1, 1));
      api.box(m, 0, 0, 0, width / 2, length / 2, width / 2, tint);
    },
    mesh(material) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      const mesh = new THREE.Mesh(flat, material);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    },
  };
  return api;
}

export function words(text, { width = 1024, height = 128, ink = '#fff', paper = '#b3152b', font = '700 92px' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const c = canvas.getContext('2d');
  c.fillStyle = paper; c.fillRect(0, 0, width, height);
  c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `${font} "Barlow Condensed", "Arial Narrow", sans-serif`;
  c.fillText(text, width / 2, height / 2 + 5);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

