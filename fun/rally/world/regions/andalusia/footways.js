import * as THREE from 'three';
import { pavementOffset } from '../../../road-surface.js';
import { hash, smooth } from '../../geology/surface.js';

function section(c, d, side) {
  const p = c.route.sample(d), half = p.width / 2;
  const dx = side * Math.cos(p.heading), dz = side * Math.sin(p.heading);
  const point = (off, y) => [p.x + dx * (half + off), y, p.z + dz * (half + off)];
  const lane = p.y + pavementOffset(p, side * half) + 0.05;
  const from = side > 0 ? 3144 : 3223, to = side > 0 ? 3424 : 3380;
  const full = smooth(0, 3.8, Math.min(d - from, to - d));
  const lip = lane + 0.015 + full * 0.072;
  const square = side > 0 ? 1 - smooth(11, 19, Math.abs(d - 3270)) : 0;
  const width = 0.52 + full * (1.51 - 0.54 * square);
  const edge = c.at(d, side * (half + width)), back = Math.max(lip - 0.04, edge.y + 0.069);
  return { lane, lip, width, back, point };
}

// Use the same slope as the paving batch for feet and doorstep landings.
export function frontage(c, f, u, v) {
  const { x, y, z } = f.map([u, 0, v]);
  const p = c.route.project(x, z), off = p.offset - p.width / 2;
  const { lip, width, back } = section(c, p.distance, Math.sign(p.lateral));
  const t = THREE.MathUtils.clamp((off - 0.34) / (width - 0.34), 0, 1);
  const level = THREE.MathUtils.lerp(lip, back, t) - y;
  return { off, width, level, floor: off > width + 0.035 ? f.ground(u, v) : level };
}

// The rural ditch gives way to stone setts beneath the houses. Keep the
// kerb outside the lane, with a lowered lip where the footway runs out.
// Use the same surfaces for rendering and wheel contact as on farm lanes.
export function* footways(c) {
  const paving = new THREE.MeshLambertMaterial({
    map: c.texture('architecture/setts'), vertexColors: true, side: THREE.DoubleSide,
  });
  c.carOcclusion.apply(paving);
  for (const [from, to, side] of [[3144, 3424, 1], [3223, 3380, -1]]) {
    const positions = [], uvs = [], colors = [], indices = [];
    let last, start, run = 0;
    const steps = Math.ceil((to - from) / 0.81);
    for (let i = 0; i <= steps; i++) {
      if (!(i % 60)) yield;
      const d = from + (to - from) * i / steps;
      const { lane, lip, width, back, point } = section(c, d, side);
      if (!(i % 5) || i === steps) {
        const [x, , z] = point(width / 2, lip);
        if (start) c.drives.push({ a: start, b: { x, z }, radius: 1.53 });
        start = { x, z };
      }
      const row = [point(0.066, lane - 0.21), point(0.066, lane - 0.009), point(0.155, lip),
        point(0.34, lip), point(width, back), point(width, back - 0.83)];
      if (last) {
        const length = Math.hypot(row[2][0] - last[2][0], row[2][2] - last[2][2]);
        const shade = 0.88 + 0.23 * hash(i, side, 811);
        for (let j = 0; j < row.length - 1; j++) {
          const base = positions.length / 3;
          const kerb = j < 3, light = kerb ? 4.5 * shade : j === 3 ? 3.1 : 1.28;
          positions.push(...last[j], ...last[j + 1], ...row[j + 1], ...row[j]);
          const u = run / 2, next = (run + length) / 2, v = kerb ? 0.11 : (width - 0.34) / 2;
          uvs.push(u, 0, u, v, next, v, next, 0);
          for (let k = 0; k < 4; k++) colors.push(light, light * 0.98, light * 0.94);
          if (side > 0) indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
        }
        run += length;
      }
      last = row;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, paving);
    mesh.name = 'Zahara footway';
    mesh.receiveShadow = true;
    Object.assign(mesh.userData, { contactRibbon: true, range: 520, road: true });
    c.root.add(mesh);
  }
}

// The lane at the first corner narrows to flights of stone stairs. Landings
// follow the slope round to the higher of the two little streets above it.
export function steps(c, set) {
  const way = [[-923, -364], [-921, -358], [-924, -348], [-923, -338], [-920, -327], [-913, -330], [-907, -333]];
  const points = way.map(([x, z], i) => ({ x, z, y: c.route.heightAt(x, z) + (i ? 0.38 : 0.09) }));
  const angles = points.slice(1).map(({ x, z }, i) => Math.atan2(x - points[i].x, z - points[i].z));
  for (const [k, angle] of angles.entries()) {
    const a = points[k], b = points[k + 1];
    const run = Math.hypot(b.x - a.x, b.z - a.z), rise = b.y - a.y;
    const f = set.frame(a.x, a.y, a.z, angle, 540);
    // Miter the two ends on the angle bisectors so no step or wall opens
    // up at a turn, and place a single capped pillar on each join.
    const startTurn = (angle - (angles[k - 1] ?? angle)) / 2;
    const endTurn = (angle - (angles[k + 1] ?? angle)) / 2;
    const startSlope = Math.tan(startTurn), endSlope = Math.tan(endTurn);
    const miter = ([u, y, v]) => [u, y, v + u * (startSlope + (endSlope - startSlope) * v / run)];
    const quad = (finish, tint, p, q, r, s, w, h) => f.quad(finish, tint, miter(p), miter(q), miter(r), miter(s), w, h);
    c.drives.push({ a, b, radius: 1.24 });
    const n = Math.ceil(rise / 0.172), h = rise / n, depth = run / n;
    for (let i = 0; i < n; i++) {
      const start = i * depth, end = start + depth, top = (i + 1) * h;
      quad('paving', 0xede4d3, [-1.1, top, end], [1.1, top, end], [1.1, top, start], [-1.1, top, start], 1.1, depth / 2);
      quad('stone', 0xd9cdb6, [1.1, top - h - 0.23, start], [-1.1, top - h - 0.23, start],
        [-1.1, top, start], [1.1, top, start], 1.1, 0.19);
    }
    for (const side of [-1, 1]) {
      const l = side * 1.09 - 0.16, r = l + 0.32;
      for (const [low, high, finish, color] of [[-1.6, 0, 'rubble', 0xc3b89e], [0, 0.84, 'lime', 0xfffcf4], [0.84, 0.93, 'stone', 0xc4865e]]) {
        quad(finish, color, [l, low, 0], [l, low + rise, run], [l, high + rise, run], [l, high, 0], run / 2.8, (high - low) / 2.8);
        quad(finish, color, [r, low + rise, run], [r, low, 0], [r, high, 0], [r, high + rise, run], run / 2.8, (high - low) / 2.8);
      }
      quad('stone', 0xd29367, [l, 0.93 + rise, run], [r, 0.93 + rise, run], [r, 0.93, 0], [l, 0.93, 0], 0.16, run / 2);
      for (const end of k ? [1] : [0, 1]) {
        const pos = miter([side * 1.09, end * rise, end * run]);
        const column = f.at(...pos, -(end ? endTurn : startTurn));
        column.box('lime', 0xfffdf7, 0, -0.2, 0, 0.48, 2.6, 0.48);
        column.box('stone', 0xc98e69, 0, 1.16, 0, 0.54, 0.12, 0.54);
      }
    }
    const count = Math.ceil(run / 1.4);
    for (let i = 0; i < count; i++) {
      const { x, z } = f.map([0, 0, (i + 0.5) * run / count]);
      if (c.route.project(x, z).offset < 40) c.route.obstacles.push({ x, z, radius: 1.21 });
    }
  }
}
