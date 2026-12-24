import * as THREE from 'three';
import { weather } from './daylight.js';
import { hash, noise, smooth } from './geology/surface.js';

// Trosky: two basalt plugs on one ridge, a slim tower on the taller plug and
// the broken shell of a wide one on the other, joined by the curtain wall.
// Plan positions are local metres from the middle of the ridge.
const plugs = [
  { x: -21, z: -33, height: 46, foot: 23, neck: 7.6, seed: 31 },
  { x: 20, z: 31, height: 34, foot: 25, neck: 10.4, seed: 77 },
];
const towers = [
  { width: 8.4, depth: 7.2, height: 21, thickness: 1.5, turn: 0.35, ruin: 4.2, seed: 5 },
  { width: 14.5, depth: 11.5, height: 15.5, thickness: 1.7, turn: -0.5, ruin: 7.5, seed: 18 },
];

function facets() {
  const pos = [], uv = [], col = [];
  return {
    // Corners run anticlockwise as seen from outside.
    quad(corners, uvs, tones) {
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(...corners[k]);
        uv.push(...uvs[k]);
        col.push(...tones[k]);
      }
    },
    mesh(material) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.range = 1600;
      return mesh;
    },
  };
}

// The magma cooled into upright columns. They break off at different heights,
// which leaves steps on the way up and a jagged skyline.
function plug(rock, cx, cz, base, { height, foot, neck, seed }) {
  const around = 72, rows = 30;
  const point = (i, j) => {
    const a = (i % around) / around * Math.PI * 2, t = j / rows;
    const u = Math.cos(a), v = Math.sin(a);
    const column = hash(Math.floor((i % around) / 2), seed, 61);
    const buttress = noise(u * 2.1 + seed, v * 2.1, 88);
    const step = Math.floor((t + column * 0.17) * 6) / 6;
    const profile = Math.pow(1 - Math.min(1, step * 0.55 + t * 0.45), 1.7);
    let radius = neck + (foot - neck) * profile * (0.72 + buttress * 0.56);
    radius += (column - 0.5) * 1.7 * smooth(0, 0.15, t) + (noise(u * 7, v * 7 + t * 9, seed) - 0.5) * 1.5;
    if (j === rows) radius *= 0.93;
    const y = base + height * t - (j === rows ? 0 : (hash(i % around, j, seed) - 0.5) * 0.7);
    return [cx + u * radius * 1.08, y, cz + v * radius * 0.94];
  };
  const tone = (i, j) => {
    const t = j / rows, column = hash(Math.floor((i % around) / 2), seed, 61);
    const lichen = smooth(0.52, 0.8, noise(i * 0.31, j * 0.42, seed + 3)) * 0.22;
    const l = 0.33 + column * 0.13 + t * 0.07 + lichen;
    return [l * 1.02, l, l * 0.93 - lichen * 0.12];
  };
  const map = (i, j) => [j / rows * height / 7, i / around * 14];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < around; i++) {
      const cells = [[i + 1, j], [i, j], [i, j + 1], [i + 1, j + 1]];
      rock.quad(cells.map(([a, b]) => point(a, b)), cells.map(([a, b]) => map(a, b)), cells.map(([a, b]) => tone(a, b)));
    }
  const top = [cx, base + height, cz];
  for (let i = 0; i < around; i++)
    rock.quad([point(i + 1, rows), point(i, rows), top, top], [[0, 0], [1, 0], [1, 1], [1, 1]], Array(4).fill([0.4, 0.4, 0.33]));
}

// A wall is a grid of stones along a path. Stones are missing above the ragged
// top and in the openings, so that the sky shows through the empty windows.
function wall(masonry, path, { thickness, seed, crest, opening }) {
  const lengths = [0];
  for (let i = 1; i < path.length; i++)
    lengths.push(lengths[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z));
  const total = lengths.at(-1), course = 0.72;
  const columns = Math.round(total / 0.75);
  const at = (s) => {
    let k = 1;
    while (k < path.length - 1 && s > lengths[k]) k++;
    const a = path[k - 1], b = path[k], t = Math.min(1, (s - lengths[k - 1]) / (lengths[k] - lengths[k - 1]));
    const length = lengths[k] - lengths[k - 1];
    return {
      x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t,
      nx: (b.z - a.z) / length, nz: -(b.x - a.x) / length,
    };
  };
  const spots = Array.from({ length: columns + 1 }, (_, i) => at(i / columns * total));
  const present = (i, j) => {
    if (i < 0 || i >= columns || j < 0) return false;
    const s = (i + 0.5) / columns * total, h = (j + 0.5) * course;
    return h < crest(s, total) && !opening?.(s, h);
  };
  const corner = (i, j, side) => {
    const p = spots[i], rough = (n) => (hash(i * 3 + n, j * 2 + side, seed) - 0.5) * 0.16;
    const out = (side ? -0.5 : 0.5) * thickness * (1 - 0.012 * j);
    return [p.x + p.nx * out + rough(1), p.y + j * course + rough(2), p.z + p.nz * out + rough(3)];
  };
  const tone = (i, j, dark = 1) => {
    const l = (0.74 + 0.34 * noise(i * 0.21, j * 0.27, seed) - 0.16 * (1 - smooth(0, 5, j))) * dark;
    return [l, l * 0.97, l * 0.9];
  };
  const face = (cells, uvs, dark) =>
    masonry.quad(cells.map((c) => corner(...c)), uvs, cells.map(([i, j]) => tone(i, j, dark)));
  const rows = Math.ceil(Math.max(...spots.map((_, i) => crest(i / columns * total, total))) / course);
  for (let i = 0; i < columns; i++)
    for (let j = 0; j < rows; j++) {
      if (!present(i, j)) continue;
      const u0 = i * 0.75 / 3.4, u1 = (i + 1) * 0.75 / 3.4, v0 = j * course / 3.4, v1 = (j + 1) * course / 3.4;
      face([[i, j, 0], [i + 1, j, 0], [i + 1, j + 1, 0], [i, j + 1, 0]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
      face([[i + 1, j, 1], [i, j, 1], [i, j + 1, 1], [i + 1, j + 1, 1]], [[u1, v0], [u0, v0], [u0, v1], [u1, v1]], 0.8);
      const depth = [[0, v0], [0.45, v0], [0.45, v1], [0, v1]];
      if (!present(i, j + 1)) face([[i, j + 1, 0], [i + 1, j + 1, 0], [i + 1, j + 1, 1], [i, j + 1, 1]], [[u0, 0], [u1, 0], [u1, 0.45], [u0, 0.45]], 0.95);
      if (j && !present(i, j - 1)) face([[i, j, 1], [i + 1, j, 1], [i + 1, j, 0], [i, j, 0]], [[u0, 0], [u1, 0], [u1, 0.45], [u0, 0.45]], 0.6);
      if (!present(i + 1, j)) face([[i + 1, j, 0], [i + 1, j, 1], [i + 1, j + 1, 1], [i + 1, j + 1, 0]], depth, 0.85);
      if (!present(i - 1, j)) face([[i, j, 1], [i, j, 0], [i, j + 1, 0], [i, j + 1, 1]], depth, 0.85);
    }
}

function tower(masonry, cx, cz, base, { width, depth, height, thickness, turn, ruin, seed }) {
  const cs = Math.cos(turn), sn = Math.sin(turn);
  const path = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([u, v]) => {
    const x = u * width / 2, z = v * depth / 2;
    return { x: cx + x * cs - z * sn, y: base, z: cz + x * sn + z * cs };
  });
  const corners = [0, width, width + depth, 2 * width + depth, 2 * (width + depth)];
  wall(masonry, path, {
    thickness,
    seed,
    // Corners stand longest. Between them the masonry has fallen in bites.
    crest(s, total) {
      const nearest = Math.min(...corners.map((c) => Math.abs(s - c)));
      const bite = noise(s * 0.31, seed, 45) * 0.8 + smooth(0.45, 0.6, Math.sin(s / total * 6.3 + seed)) * 0.5;
      return height - ruin * Math.max(0, bite - 0.55 * (1 - smooth(0.6, 3, nearest))) - (hash(Math.floor(s), seed, 9) - 0.5);
    },
    opening(s, h) {
      const k = corners.findIndex((c) => s < c) - 1, middle = (corners[k] + corners[k + 1]) / 2;
      const across = Math.abs(s - middle - (k % 2 ? 0 : 1.1));
      const floor = (h - 3.6 - k * 0.7) % 6.1;
      return h > 3.6 && floor > 0 && floor < 2.4 && across < (floor > 1.7 ? 0.45 : 0.8);
    },
  });
}

// Lamps at the foot of the plugs light the ruin after dark.
function floodlit(material, foot) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFlood = weather.windows;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAbove;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvAbove = position.y - ${foot.toFixed(1)};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFlood; varying float vAbove;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .74, .46) * uFlood * .55 * exp(-max(vAbove, 0.) / 50.);`);
  };
  return material;
}

export function* castleSteps(c, [x, north]) {
  const { route } = c, z = -north;
  const rock = facets(), masonry = facets();
  const ground = (px, pz) => route.heightAt(px, pz);
  for (const [i, shape] of plugs.entries()) {
    yield;
    const px = x + shape.x, pz = z + shape.z, base = ground(px, pz) - 6;
    plug(rock, px, pz, base, { ...shape, height: shape.height + 6 });
    tower(masonry, px, pz, base + shape.height + 5.6, towers[i]);
    c.reservations.push({ x: px, z: pz, sx: shape.foot * 0.9, sz: shape.foot * 0.9 });
    c.skylight.cover(px, pz, shape.foot * 0.7, shape.foot * 0.7, base + shape.height);
    // Birch and pine find a hold on the lower steps.
    c.ledgePlants ??= [];
    for (let k = 0; k < 16; k++) {
      const a = hash(k, shape.seed, 12) * Math.PI * 2, r = shape.foot * (0.92 + hash(k, shape.seed, 13) * 0.35);
      const tx = px + Math.cos(a) * r, tz = pz + Math.sin(a) * r;
      c.ledgePlants.push({ x: tx, z: tz, y: ground(tx, tz), h: 5 + hash(k, shape.seed, 14) * 6, species: k % 3 ? 'beech' : 'pine', grounded: true });
    }
  }
  // The curtain wall swings out on both sides of the ridge between the plugs.
  for (const [side, height] of [[-1, 6.4], [1, 8.2]]) {
    yield;
    const path = [];
    for (let k = 0; k <= 26; k++) {
      const t = k / 26, bow = Math.sin(Math.PI * t) * 25 * side;
      const wx = x + THREE.MathUtils.lerp(plugs[0].x, plugs[1].x, t) + bow * 0.84;
      const wz = z + THREE.MathUtils.lerp(plugs[0].z, plugs[1].z, t) - bow * 0.54;
      path.push({ x: wx, y: ground(wx, wz) - 1.2, z: wz });
    }
    wall(masonry, path, {
      thickness: 1.5,
      seed: 40 + side,
      crest: (s) => height * (0.62 + 0.55 * noise(s * 0.09, side, 71)) - 1.1 * hash(Math.floor(s / 1.4), side, 72),
      opening: (s, h) => h > 3.4 && h < 4.3 && s % 9 < 0.75,
    });
    c.reservations.push({ x: x + side * 12, z: z - side * 7, sx: 15, sz: 24 });
  }
  yield;
  const foot = ground(x, z);
  const relief = c.texture('geology/tower-normal');
  relief.colorSpace = THREE.NoColorSpace;
  c.root.add(
    rock.mesh(floodlit(new THREE.MeshStandardMaterial({
      map: c.texture('geology/tower-face'), normalMap: relief, normalScale: new THREE.Vector2(1.3, 1.3),
      vertexColors: true, roughness: 0.94,
    }), foot)),
    masonry.mesh(floodlit(
      new THREE.MeshStandardMaterial({ map: c.texture('old_stone_wall'), vertexColors: true, roughness: 0.92 }), foot)),
  );
}
