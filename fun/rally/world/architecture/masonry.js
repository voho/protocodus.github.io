import * as THREE from 'three';
import { normalSteps } from '../mesh-normals.js';
import { finishSteps } from '../construction.js';
import { cottageGlazing, pavingWeather, stoneWeather, wallWeather } from './facades.js';
import { sampleRoadside } from '../roadside-probes.js';

// One indexed mesh per finish, cell and viewing range. Distances and UV scales are in metres.
export function architecture(c) {
  if (c.architecture) return c.architecture;
  const finishes = new Map(),
    batches = new Map(),
    paints = new Map();
  function material(key) {
    if (finishes.has(key)) return finishes.get(key);
    const maps = {
      lime: 'architecture/limewash',
      plasterWall: 'architecture/limewash',
      logWall: 'architecture/chinked-timber',
      boards: 'weathered_brown_planks',
      paintedWood: 'weathered_brown_planks',
      stone: 'architecture/sandstone-blocks',
      bank: 'geology/meadow-green',
      tiles: 'architecture/pantiles',
      slate: 'architecture/slates',
      paving: 'architecture/setts',
      glass: 'architecture/window-reflections',
      panes: 'architecture/cottage-rooms',
      signs: 'architecture/signs',
      ivy: 'architecture/ivy',
      wildOlive: 'flora/southern/sprays',
      barrel: 'clay_roof_tiles',
      rubble: 'old_stone_wall',
      rock: 'geology/tower-face',
      signage: 'regions/signs',
    };
    const common = { vertexColors: true, side: THREE.DoubleSide };
    if (maps[key]) common.map = c.texture(maps[key], ['glass', 'panes', 'signs', 'signage', 'ivy', 'wildOlive'].includes(key));
    let m;
    if (key === 'tiles' || key === 'slate' || key === 'barrel') {
      const normalMap = c.texture('architecture/' + { tiles: 'pantiles', slate: 'slates', barrel: 'barrel' }[key] + '-normal');
      normalMap.colorSpace = THREE.NoColorSpace;
      m = new THREE.MeshStandardMaterial({
        ...common,
        normalMap,
        normalScale: new THREE.Vector2(0.72, 0.72),
        roughness: 0.84,
      });
    } else if (key === 'panes') {
      m = new THREE.MeshStandardMaterial({ ...common, roughness: 0.095, envMapIntensity: 0.91 });
      c.roadsideReflections ??= c.texture('../cars/roadside-reflections', true);
      cottageGlazing(m, c.roadsideReflections);
    } else if (key === 'glass') {
      m = new THREE.MeshStandardMaterial({
        ...common,
        metalness: 0.26,
        roughness: 0.2,
        envMapIntensity: 0.55,
      });
    } else if (key === 'ivy' || key === 'wildOlive') {
      m = new THREE.MeshLambertMaterial({ ...common, alphaTest: 0.38 });
    } else if (key === 'metal') {
      m = new THREE.MeshStandardMaterial({ ...common, metalness: 0.56, roughness: 0.42 });
    } else if ((key === 'signs' || key === 'signage') && c.caps?.advanced) {
      m = new THREE.MeshStandardMaterial({ ...common, roughness: 0.30, metalness: 0.14 });
    } else if (key === 'paintedWood' && c.caps?.advanced) {
      const normalMap = c.texture('flora/bark-normal');
      normalMap.colorSpace = THREE.NoColorSpace;
      m = new THREE.MeshStandardMaterial({
        ...common,
        normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughness: 0.68,
        metalness: 0.04,
      });
    } else if (c.caps?.advanced && ['lime', 'plasterWall', 'logWall', 'stone', 'rubble', 'rock', 'boards', 'paving'].includes(key)) {
      const bump =
        key === 'logWall' || key === 'boards'
          ? 'flora/bark-normal'
          : key === 'stone' || key === 'rubble' || key === 'rock'
            ? 'geology/tower-normal'
            : 'geology/soil-relief';
      const normalMap = c.texture(bump);
      normalMap.colorSpace = THREE.NoColorSpace;
      const scale = key === 'rock' ? 1.1 : key === 'stone' || key === 'rubble' ? 0.52 : key === 'logWall' ? 0.42 : key === 'paving' ? 0.46 : 0.28;
      m = new THREE.MeshStandardMaterial({
        ...common,
        normalMap,
        normalScale: new THREE.Vector2(scale, scale),
        roughness: key === 'paving' ? 0.86 : 0.92,
        metalness: 0.02,
      });
    } else m = new THREE.MeshLambertMaterial(common);
    // Both scans were taken in the shade.
    if (key === 'barrel') m.color.setRGB(1.95, 2.5, 2.75);
    if (key === 'rubble') m.color.setScalar(1.75);
    if (key === 'plasterWall' || key === 'logWall') {
      const variation = c.texture('geology/terrain-variation');
      variation.colorSpace = THREE.NoColorSpace;
      wallWeather(m, variation, key === 'logWall');
    }
    if (['stone', 'rubble', 'lime', 'rock', 'paving'].includes(key)) {
      const variation = c.texture('geology/terrain-variation');
      variation.colorSpace = THREE.NoColorSpace;
      if (key === 'paving') pavingWeather(m, variation);
      else stoneWeather(m, variation, c.stage.id);
    }
    if (key === 'paintedWood') {
      m.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
        vec3 wood = texture2D(map, vMapUv).rgb;
        float grain = dot(wood, vec3(.29,.59,.12));
        diffuseColor.rgb *= clamp(.64+grain*3.2,.62,1.19);
        diffuseColor.rgb = mix(diffuseColor.rgb, wood, smoothstep(.15,.32,grain)*.48);`,
        );
      };
      m.customProgramCacheKey = () => 'bohemian-painted-wood-v1';
    }
    finishes.set(key, m);
    return m;
  }
  function batch(origin, finish, range, moulded = false) {
    const cell = range <= 210 ? 185 : 320;
    const key = finish + '/' + range + '/' + Math.floor(origin.x / cell) + '/' + Math.floor(origin.z / cell) + moulded;
    let b = batches.get(key);
    if (!b) {
      b = { material: material(finish), pos: [], uv: [], col: [], idx: [], normals: moulded && [], range };
      batches.set(key, b);
    }
    return b;
  }
  function face(origin, finish, tint, verts, uv, range, climate) {
    // Centimetre-scale joinery, yard props, buildings and the palace each
    // have a common visibility distance, so their identical materials batch.
    const b = batch(origin, finish, range <= 145 ? 105 : range <= 350 ? 210 : range <= 770 ? 620 : 1080);
    let color = paints.get(tint);
    if (!color) {
      color = new THREE.Color(tint);
      paints.set(tint, color);
    }
    const first = b.pos.length / 3;
    // Walls are static, so resolve each pane's environment once at construction.
    const probe = finish === 'panes' ? sampleRoadside(origin.x, origin.z, new THREE.Vector4()) : null;
    for (let i = 0; i < verts.length; i++) {
      const p = verts[i];
      b.pos.push(p.x, p.y, p.z);
      b.uv.push(...uv[i]);
      b.col.push(color.r, color.g, color.b);
      if (climate) (b.climate ??= []).push(...climate[i]);
      if (probe) (b.probes ??= []).push(probe.x, probe.y, probe.z);
    }
    b.idx.push(first, first + 1, first + 2);
    if (verts.length === 4) b.idx.push(first, first + 2, first + 3);
  }
  const reaches = { near: 170, yard: 620, far: 2600 };
  // A model from scripts/rally/models. `paint` colours its slots, such as the
  // walls or the shutters, so that two houses from one mould differ.
  function model(f, parts, paint = {}, scale = 1) {
    for (const { finish, reach, slot, geometry } of parts) {
      const b = batch(f.origin, finish, reaches[reach] ?? 1080, true);
      const { position, normal, color, uv } = geometry.attributes, first = b.pos.length / 3;
      const tint = new THREE.Color(paint[slot] ?? 0xffffff);
      const probe = finish === 'panes' ? sampleRoadside(f.origin.x, f.origin.z, new THREE.Vector4()) : null;
      for (let i = 0; i < position.count; i++) {
        const p = f.map([position.getX(i) * scale, position.getY(i) * scale, position.getZ(i) * scale]);
        const nx = normal.getX(i), nz = normal.getZ(i);
        b.pos.push(p.x, p.y, p.z);
        b.normals.push(nx * f.cos + nz * f.sin, normal.getY(i), nz * f.cos - nx * f.sin);
        b.uv.push(uv.getX(i), uv.getY(i));
        b.col.push(color.getX(i) * tint.r, color.getY(i) * tint.g, color.getZ(i) * tint.b);
        if (probe) (b.probes ??= []).push(probe.x, probe.y, probe.z);
      }
      for (const i of geometry.index.array) b.idx.push(first + i);
    }
  }
  function frame(x, y, z, angle = 0, range = 680, heightAt = c.route.heightAt) {
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    const map = ([u, h, v]) => ({ x: x + u * cs + v * sn, y: y + h, z: z - u * sn + v * cs });
    const origin = { x, z };
    const f = {
      origin,
      angle,
      cos: cs,
      sin: sn,
      map,
      at(u, h, v, turn = 0, distance = range) {
        const p = map([u, h, v]);
        return frame(p.x, p.y, p.z, angle + turn, distance, heightAt);
      },
      surface(finish, tint, verts, uv, distance = range, climate) {
        face(origin, finish, tint, verts.map(map), uv, distance, climate);
      },
      quad(finish, tint, a, b, d, e, repeatU = 1, repeatV = 1, distance = range) {
        f.surface(
          finish,
          tint,
          [a, b, d, e],
          [
            [0, 0],
            [repeatU, 0],
            [repeatU, repeatV],
            [0, repeatV],
          ],
          distance,
        );
      },
      box(finish, tint, u, h, v, w, height, depth, distance = range) {
        const l = u - w / 2,
          r = u + w / 2,
          b = h - height / 2,
          t = h + height / 2,
          n = v - depth / 2,
          p = v + depth / 2;
        const scale = finish === 'stone' ? 1.6 : finish === 'boards' ? 1.8 : finish === 'paving' ? 2 : 2.8;
        f.quad(finish, tint, [l, b, p], [r, b, p], [r, t, p], [l, t, p], w / scale, height / scale, distance);
        f.quad(finish, tint, [r, b, n], [l, b, n], [l, t, n], [r, t, n], w / scale, height / scale, distance);
        f.quad(
          finish,
          tint,
          [r, b, p],
          [r, b, n],
          [r, t, n],
          [r, t, p],
          depth / scale,
          height / scale,
          distance,
        );
        f.quad(
          finish,
          tint,
          [l, b, n],
          [l, b, p],
          [l, t, p],
          [l, t, n],
          depth / scale,
          height / scale,
          distance,
        );
        f.quad(finish, tint, [l, t, p], [r, t, p], [r, t, n], [l, t, n], w / scale, depth / scale, distance);
        f.quad(finish, tint, [l, b, n], [r, b, n], [r, b, p], [l, b, p], w / scale, depth / scale, distance);
      },
      // Round beam, chimney pot, firewood or rain gutter, oriented between actual endpoints.
      rod(finish, tint, a, b, r1, r2 = r1, segments = 8, distance = range, capTint = tint) {
        const from = new THREE.Vector3(...a),
          to = new THREE.Vector3(...b);
        const axis = to.clone().sub(from).normalize(),
          length = to.distanceTo(from);
        const uAxis = new THREE.Vector3()
          .crossVectors(
            axis,
            Math.abs(axis.y) > 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0),
          )
          .normalize();
        const vAxis = new THREE.Vector3().crossVectors(axis, uAxis);
        const p = (o, r, i) =>
          o
            .clone()
            .addScaledVector(uAxis, Math.cos((i * 2 * Math.PI) / segments) * r)
            .addScaledVector(vAxis, Math.sin((i * 2 * Math.PI) / segments) * r)
            .toArray();
        for (let i = 0; i < segments; i++) {
          const p0 = p(from, r1, i),
            p1 = p(from, r1, i + 1),
            p2 = p(to, r2, i + 1),
            p3 = p(to, r2, i);
          f.quad(finish, tint, p0, p1, p2, p3, (2 * r1 * Math.PI) / segments, length / 1.7, distance);
          f.surface(
            finish,
            capTint,
            [p2, p3, b],
            [
              [1, 1],
              [0, 1],
              [0.5, 0],
            ],
            distance,
          );
          f.surface(
            finish,
            capTint,
            [p0, a, p1],
            [
              [0, 0],
              [0.5, 1],
              [1, 0],
            ],
            distance,
          );
        }
      },
      model: (parts, paint, scale) => model(f, parts, paint, scale),
      ground(u, v) {
        const p = map([u, 0, v]);
        return heightAt(p.x, p.z) - y;
      },
      reserve(u, v, sx, sz, collision = false) {
        const p = map([u, 0, v]);
        const footprint = {
          x: p.x,
          z: p.z,
          sx: Math.abs(cs) * sx + Math.abs(sn) * sz,
          sz: Math.abs(sn) * sx + Math.abs(cs) * sz,
          halfX: sx,
          halfZ: sz,
          cos: cs,
          sin: sn,
        };
        c.reservations.push(footprint);
        if (collision) {
          const r = Math.min(sx, sz) * 0.87,
            max = Math.max(sx, sz);
          for (let h = -max + r; h < max; h += Math.max(1, r * 1.45)) {
            const obstacle = map([u + (sx > sz ? h : 0), 0, v + (sz >= sx ? h : 0)]),
              near = c.route.project(obstacle.x, obstacle.z);
            if (near.offset > near.width / 2 + r + 0.95)
              c.route.obstacles.push({ x: obstacle.x, z: obstacle.z, radius: r });
          }
        }
        return footprint;
      },
    };
    return f;
  }
  c.architecture = {
    frame,
    material,
    finish() {
      return finishSteps(this.finishSteps());
    },
    *finishSteps() {
      for (const data of batches.values()) {
        yield;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(data.pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(data.col, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
        if (data.climate) g.setAttribute('wallClimate', new THREE.Float32BufferAttribute(data.climate, 4));
        if (data.probes) g.setAttribute('paneProbe', new THREE.Float32BufferAttribute(data.probes, 3));
        if (data.material === finishes.get('paving')) {
          // A footway can turn through many separate paving strips. Carry
          // metres from the road edge across their joins, at 32 steps/m.
          const curb = new Uint8Array(data.pos.length / 3), p = {};
          for (let i = 0; i < curb.length; i++) {
            if (i && !(i % 1024)) yield;
            c.route.projectInto(data.pos[i * 3], data.pos[i * 3 + 2], p.distance, p);
            curb[i] = THREE.MathUtils.clamp(Math.round((p.offset - p.width / 2) * 32), 0, 255);
          }
          g.setAttribute('curb', new THREE.BufferAttribute(curb, 1));
        }
        g.setIndex(data.idx);
        if (data.normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
        else yield* normalSteps(g);
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, data.material);
        mesh.name = 'Masonry and joinery';
        mesh.userData.range = data.range;
        if (data.range === 1080) mesh.userData.layer = 'landmarks';
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        c.root.add(mesh);
      }
      batches.clear();
    },
  };
  return c.architecture;
}
