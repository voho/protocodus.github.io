import * as THREE from 'three';

function decodeBase64(b64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// The meshes that the Blender scripts in scripts/rally write. A vertex takes 16
// bytes: int16 position, int8 normal, uint8 colour and uint16 texture position.
// `tone` turns a stored colour of 0 to 1 into a linear one.
export function unpackMesh(entry, tone = (value) => value) {
  const vBytes = decodeBase64(entry.v);
  const iBytes = decodeBase64(entry.i);
  const dv = new DataView(vBytes.buffer, vBytes.byteOffset, vBytes.byteLength);
  const iv = new DataView(iBytes.buffer, iBytes.byteOffset, iBytes.byteLength);
  const count = vBytes.byteLength / 16;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const scale = entry.extent / 32767;
  const uvScale = entry.uvScale / 65535;
  for (let i = 0; i < count; i++) {
    const o = i * 16;
    pos[i * 3] = dv.getInt16(o, true) * scale;
    pos[i * 3 + 1] = dv.getInt16(o + 2, true) * scale;
    pos[i * 3 + 2] = dv.getInt16(o + 4, true) * scale;
    const nx = dv.getInt8(o + 6), ny = dv.getInt8(o + 7), nz = dv.getInt8(o + 8);
    const nl = Math.hypot(nx, ny, nz) || 1;
    nor[i * 3] = nx / nl;
    nor[i * 3 + 1] = ny / nl;
    nor[i * 3 + 2] = nz / nl;
    for (let k = 0; k < 3; k++) col[i * 3 + k] = tone(dv.getUint8(o + 9 + k) / 255);
    uv[i * 2] = dv.getUint16(o + 12, true) * uvScale;
    uv[i * 2 + 1] = dv.getUint16(o + 14, true) * uvScale;
  }
  const triCount = iBytes.byteLength / 2;
  const idx = new Uint16Array(triCount);
  for (let i = 0; i < triCount; i++) idx[i] = iv.getUint16(i * 2, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}
