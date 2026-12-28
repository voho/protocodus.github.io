import * as THREE from 'three';
import { noise, smooth } from '../../geology/surface.js';

// A lip of compacted soil holds the water in each rice bed. Walk the
// triangles that carry the crop to find the top of every rise. Two corners
// on the same edge share one cross-section, including its change of height
// when the ground switches to a coarser mesh.
export function terraceBanks(ctx, terrain) {
  const { position, normal, margin, fieldPlot, levelStep } = terrain.attributes;
  const step = ctx.route.land.terraces, indices = terrain.index.array;
  const crossings = new Map(), pos = [], uv = [], colours = [], morph = [], faces = [];
  const earth = new THREE.Color(0x8e834f), turf = new THREE.Color(0x96a654);
  const corners = 5;
  function section(a, b, level) {
    const key = (level * position.count + a) * position.count + b;
    if (crossings.has(key)) return crossings.get(key);
    const y = (level - .18) * step;
    const t = (y - position.getY(a)) / (position.getY(b) - position.getY(a));
    const at = (data, axis) => data.getComponent(a, axis) * (1 - t) + data.getComponent(b, axis) * t;
    const x = at(position, 0), z = at(position, 2), rim = at(margin, 0);
    const nx = at(normal, 0), nz = at(normal, 2), length = Math.max(.02, Math.hypot(nx, nz));
    // A gate through the raised rim connects one terrace to the next.
    // Sample the crossing itself so a narrow trail can fit between the
    // terrain vertices. Ease down into the soil at each side of the gap.
    const passage = smooth(0.18, 1.47, ctx.fieldMargins.clearance(x, z));
    const strength = passage * at(fieldPlot, 0) * smooth(9, 15, rim) * (1 - smooth(43, 61, rim))
      * smooth(.9, 3.2, at(margin, 1)) * (1 - smooth(.43, .69, length));
    const edge = { first: pos.length / 3, strength };
    crossings.set(key, edge);
    const width = (.75 + .36 * noise(x * .42, z * .42, 136)) * strength / length;
    const roll = noise(x * .91, z * .91, 562), green = noise(x * .14, z * .21, 591);
    const lift = (.96 + .18 * roll) * strength - .56;
    const change = at(levelStep, 0);
    const put = (u, h, light, tint) => {
      pos.push(x + u * width * nx, y + h, z + u * width * nz);
      uv.push((x + h * .41) * .67, (z - h * .62) * .67);
      colours.push(tint.r * light, tint.g * light, tint.b * light);
      morph.push(change);
    };
    put(.78, -1.05, 5 + 2.4 * green, earth);
    put(.52, lift - .26, 6.5 + 2 * roll, green > .44 ? turf : earth);
    put(.18, lift, 6.3 + 1.8 * green, turf);
    put(-.12, lift - .03, 6.2 + 1.7 * green, turf);
    put(-.56, -.62, 5.2, earth);
    return edge;
  }
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k], b = indices[k + 1], c = indices[k + 2];
    if (margin.getX(a) > 65 || margin.getX(a) < 6 || fieldPlot.getX(a) < .24) continue;
    const ya = position.getY(a), yb = position.getY(b), yc = position.getY(c);
    const low = Math.min(ya, yb, yc) / step + .18, high = Math.max(ya, yb, yc) / step + .18;
    for (let level = Math.floor(low) + 1; level <= high; level++) {
      const h = (level - .18) * step;
      let left, right;
      for (let j = 0; j < 3; j++) {
        const u = indices[k + j], v = indices[k + (j + 1) % 3];
        if (position.getY(u) < h && position.getY(v) >= h) left = section(u, v, level);
        if (position.getY(v) < h && position.getY(u) >= h) right = section(v, u, level);
      }
      if (!left || !right || Math.max(left.strength, right.strength) < .2) continue;
      for (let j = 0; j < corners - 1; j++) {
        const l = left.first + j, r = right.first + j;
        faces.push(l, l + 1, r, r, l + 1, r + 1);
      }
    }
  }
  if (!faces.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  g.setAttribute('change', new THREE.Float32BufferAttribute(morph, 1));
  g.setIndex(faces);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, ctx.bankMaterial ??= bankMaterial(ctx));
  mesh.name = 'Paddy banks';
  mesh.receiveShadow = mesh.userData.grass = true;
  mesh.userData.range = 135;
  ctx.root.add(mesh);
}

function bankMaterial(ctx) {
  const material = new THREE.MeshLambertMaterial({ map: ctx.texture('geology/sand-grit'), vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.groundRange = ctx.groundRange;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float change; uniform vec3 groundRange;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float d = length(cameraPosition.xz - position.xz);
        transformed.y += change * smoothstep(.72 * groundRange.x, groundRange.x, d);
        transformed.y -= 2.4 * smoothstep(.42 * groundRange.y, .54 * groundRange.y, d);`);
  };
  return material;
}
