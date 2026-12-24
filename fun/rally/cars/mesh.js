// Batch connected panels and mechanical details by finish. Positions are in meters.
import * as THREE from 'three';
import { finishSteps } from '../world/construction.js';

export const v = (x, y, z) => new THREE.Vector3(x, y, z);
const white = '#ffffff';

export class Coachwork {
  constructor(materials, scope = 'exterior') {
    this.scope = scope;
    this.materials = materials;
    this.parts = new Map();
  }

  put(geometry, finish, color = white, matrix) {
    if (matrix) geometry.applyMatrix4(matrix);
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    const geometryData = this.parts.get(finish) || {
      positions: [],
      normals: [],
      colors: [],
      finish: [],
      uv: [],
      indices: [],
    };
    const tint = new THREE.Color(color);
    const { position, normal, uv } = geometry.attributes;
    const offset = geometryData.positions.length / 3;
    for (let i = 0; i < position.count; i++) {
      geometryData.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      geometryData.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      geometryData.colors.push(tint.r, tint.g, tint.b);
      // The roof, door shells and wheel wells obstruct ambient light. Sample
      // access per vertex; direct sun stays in the normal shadow-map path.
      const x = Math.abs(position.getX(i)),
        y = position.getY(i),
        up = normal.getY(i);
      const access =
        this.scope === 'cabin'
          ? THREE.MathUtils.clamp(0.35 + 0.38 * (y - 0.43) + 0.17 * x, 0.34, 0.77)
          : this.scope === 'cockpit'
            // The eye adapts to the shade in the car, so its trim is drawn brighter than it is.
            ? THREE.MathUtils.clamp(1.7 + 1.4 * (y - 0.9) + Math.max(up, 0) * 0.7, 1.2, 2.5)
          : this.scope === 'wheel'
            ? THREE.MathUtils.clamp(0.62 + position.getX(i) * 2.42, 0.46, 0.96)
            : THREE.MathUtils.clamp(0.82 + Math.max(0, y - 0.25) * 0.28 + Math.min(up, 0) * 0.13, 0.56, 1);
      const wear =
        this.scope === 'wheel'
          ? THREE.MathUtils.smoothstep(x, 0.065, 0.114)
          : Math.max(0, 1 - THREE.MathUtils.smoothstep(y, 0.22, 0.57)) *
            (0.8 + 0.2 * Math.cos(position.getZ(i) * 7.3));
      geometryData.finish.push(access, wear);
      geometryData.uv.push(uv?.getX(i) || 0, uv?.getY(i) || 0);
    }
    if (geometry.index) {
      for (const index of geometry.index.array) geometryData.indices.push(offset + index);
    } else {
      for (let i = 0; i < position.count; i++) geometryData.indices.push(offset + i);
    }
    this.parts.set(finish, geometryData);
    geometry.dispose();
  }

  panel(finish, color, columns, rows, point, outward, texCoord) {
    const positions = [],
      uv = [],
      indices = [];
    const uTangent = point(0.51, 0.5).sub(point(0.49, 0.5));
    const vTangent = point(0.5, 0.51).sub(point(0.5, 0.49));
    const flip = uTangent.cross(vTangent).dot(outward) < 0;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const u = i / columns,
          t = j / rows;
        const p = point(u, t);
        positions.push(p.x, p.y, p.z);
        uv.push(...(texCoord ? texCoord(u, t, p) : [u, t]));
        if (!i || !j) continue;
        const d = j * (columns + 1) + i,
          c = d - 1,
          b = d - columns - 1,
          a = b - 1;
        indices.push(...(flip ? [a, d, b, a, c, d] : [a, b, d, a, d, c]));
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    this.put(geometry, finish, color);
  }

  box(finish, color, center, size, rotation = [0, 0, 0]) {
    const matrix = new THREE.Matrix4().compose(
      center,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
      v(1, 1, 1),
    );
    this.put(new THREE.BoxGeometry(...size), finish, color, matrix);
  }

  // A box with round edges.
  block(finish, color, center, size, radius, rotation = [0, 0, 0]) {
    const geometry = new THREE.BoxGeometry(2, 2, 2, 6, 6, 6);
    const { position, normal } = geometry.attributes, p = v(), core = v();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      core.set(0, 0, 0);
      // The middle third of the grid spans each face, the rest bends around the edges.
      for (const [k, axis] of ['x', 'y', 'z'].entries()) {
        const inner = size[k] / 2 - radius, t = p[axis];
        core[axis] = Math.sign(t) * Math.min(1, Math.abs(t) * 3) * inner;
        p[axis] = Math.sign(t) * Math.max(0, Math.abs(t) * 1.5 - 0.5);
      }
      p.normalize();
      normal.setXYZ(i, p.x, p.y, p.z);
      core.addScaledVector(p, radius);
      position.setXYZ(i, core.x, core.y, core.z);
    }
    const matrix = new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), v(1, 1, 1));
    this.put(geometry, finish, color, matrix);
  }

  rod(finish, color, a, b, radius, ends = 8, endRadius = radius) {
    const axis = b.clone().sub(a);
    const matrix = new THREE.Matrix4().compose(
      a.clone().lerp(b, 0.5),
      new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), axis.clone().normalize()),
      v(1, 1, 1),
    );
    this.put(new THREE.CylinderGeometry(endRadius, radius, axis.length(), ends), finish, color, matrix);
  }

  // A gap between two panels: a dark strip that lies flush with the bodywork.
  // `point` walks along it from 0 to 1.
  seam(point, outward, width = 0.0055, steps = 10) {
    this.panel('gap', '#0d0f10', 1, steps, (u, t) => {
      const along = point(Math.min(1, t + 0.02)).sub(point(Math.max(0, t - 0.02)));
      return point(t).addScaledVector(along.cross(outward).normalize(), (u - 0.5) * width);
    }, outward);
  }

  finish(target) {
    return finishSteps(this.finishSteps(target));
  }

  *finishSteps(target) {
    for (const [name, data] of this.parts) {
      const geometry = new THREE.BufferGeometry();
      for (const [attribute, values, count] of [
        ['position', data.positions, 3],
        ['normal', data.normals, 3],
        ['color', data.colors, 3],
        ['surfaceFinish', data.finish, 2],
        ['uv', data.uv, 2],
      ]) {
        geometry.setAttribute(attribute, new THREE.Float32BufferAttribute(values, count));
      }
      geometry.setIndex(data.indices);
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, this.materials[name]);
      mesh.castShadow = name !== 'glass' && name !== 'decal' && name !== 'gap';
      // Decals lie on the paint, and the glass is in front of some of them.
      if (name === 'decal') mesh.renderOrder = -1;
      mesh.receiveShadow = true;
      target.add(mesh);
      yield;
    }
    return target;
  }
}

export function bilinear(a, b, c, d) {
  return (u, t) => a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), t);
}

// The garage is a dark photo studio: two long strip lights over the car, a
// large soft box beside the camera and a warm wall behind. What a turning car
// shows of its shape is how these slide over the paint.
export function studioLight() {
  const w = 512, h = 256, height = 3.1;
  const pixels = new Uint16Array(w * h * 4), half = THREE.DataUtils.toHalfFloat, smooth = THREE.MathUtils.smoothstep;
  const within = (at, centre, reach, edge) => 1 - smooth(Math.abs(at - centre), reach - edge, reach + edge);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const el = ((y + 0.5) / h - 0.5) * Math.PI, az = ((x + 0.5) / w - 0.5) * Math.PI * 2;
      const dx = Math.cos(az) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(az) * Math.cos(el);
      const wall = dy < 0 ? 0.05 : 0.075 + 0.13 * dy;
      const light = [wall * 0.92, wall, wall * 1.1];
      const add = (r, g, b, amount) => { light[0] += r * amount; light[1] += g * amount; light[2] += b * amount; };
      if (dy > 0.05) {
        const px = dx / dy * height, pz = dz / dy * height;
        add(9, 9.4, 10, within(px, 0, 4.6, 0.15) * (within(pz, 1.5, 0.42, 0.06) + 0.8 * within(pz, -1.3, 0.34, 0.06)));
      }
      if (dz > 0.05) add(4.6, 4.3, 3.9, within(dx / dz, 0.85, 0.42, 0.05) * within(dy / dz, 0.36, 0.27, 0.05));
      if (dz < -0.05) add(3.6, 1.35, 0.5, within(dx / dz, 0.7, 0.5, 0.25) * within(dy / -dz, 0.22, 0.13, 0.08));
      if (dx < -0.05) add(0.7, 1.1, 1.6, within(dz / dx, 0, 0.5, 0.2) * within(dy / -dx, 0.3, 0.2, 0.1));
      const k = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) pixels[k + c] = half(light[c]);
      pixels[k + 3] = half(1);
    }
  const texture = new THREE.DataTexture(pixels, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
