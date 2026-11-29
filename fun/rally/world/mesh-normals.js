import { BufferAttribute } from 'three';

// Large crag and masonry batches use indexed triangle lists. Accumulate the
// same area-weighted vertex normals as BufferGeometry without blocking an
// entire frame inside one large mesh.
export function* normalSteps(geometry) {
  const normals = new BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3);
  const p = geometry.attributes.position.array,
    ix = geometry.index.array;
  const n = normals.array;
  for (let i = 0; i < ix.length; i += 3) {
    if (!(i % 12288)) yield;
    const a = ix[i] * 3,
      b = ix[i + 1] * 3,
      c = ix[i + 2] * 3;
    const ux = p[c] - p[b],
      uy = p[c + 1] - p[b + 1],
      uz = p[c + 2] - p[b + 2];
    const vx = p[a] - p[b],
      vy = p[a + 1] - p[b + 1],
      vz = p[a + 2] - p[b + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    n[a] += x;
    n[a + 1] += y;
    n[a + 2] += z;
    n[b] += x;
    n[b + 1] += y;
    n[b + 2] += z;
    n[c] += x;
    n[c + 1] += y;
    n[c + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    if (!(i % 24576)) yield;
    const x = n[i],
      y = n[i + 1],
      z = n[i + 2];
    const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[i] = x * inv;
    n[i + 1] = y * inv;
    n[i + 2] = z * inv;
  }
  geometry.setAttribute('normal', normals);
}
