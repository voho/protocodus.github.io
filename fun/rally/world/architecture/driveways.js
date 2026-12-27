import * as THREE from 'three';

// Short boxes leave room for planting on the outside of each bend.
// Grass uses the exact segments in c.drives.
function clearLane(c, a, b, radius) {
  c.drives.push({ a, b, radius });
  const spans = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (radius * 1.7));
  for (let i = 0; i < spans; i++) {
    const t = (i + .5) / spans;
    c.reservations.push({
      x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
      sx: radius, sz: radius, path: true,
    });
  }
}

// Register the lanes before vegetation is planted. Their pavement is draped
// later, once the exact terrain triangles and shoulder ribbons are available.
export function farmDrive(c, distance, offset, door, gate) {
  const road = c.route.sample(distance - 4);
  const mouth = c.at(distance - 4, Math.sign(offset) * (road.width / 2 - 0.03));
  const entrance = { x: door[0], z: door[1] };
  const length = Math.hypot(entrance.x - mouth.x, entrance.z - mouth.z);
  if (length < 2 || length > 75) return;
  clearLane(c, mouth, gate, 1.68);
  clearLane(c, gate, entrance, 1.38);
  const lane = [mouth, gate, entrance];
  (c.farmLanes ??= []).push(lane);
  return lane;
}

// Width is the full walking surface. Reserve the bends before planting,
// just like a drive, without implying a vehicle entrance or wheel tracks.
export function footpath(c, points, width = 1.45) {
  const line = [];
  for (const { x, z } of points) {
    const a = line.at(-1), b = { x, z };
    if (a) {
      const length = Math.hypot(x - a.x, z - a.z);
      if (length < .04) continue;
      clearLane(c, a, b, width * .5 + .09);
    }
    line.push(b);
  }
  if (line.length >= 2) (c.footpaths ??= []).push({ line, width });
}

function ribbon() {
  return { positions: [], uvs: [], widths: [], indices: [] };
}

function lay(c, material, { positions, uvs, widths, indices }, walk) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('driveWidth', new THREE.Int16BufferAttribute(widths, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = walk ? 'Footpath' : 'Farm drive';
  mesh.receiveShadow = true;
  mesh.userData.road = true;
  mesh.userData.range = walk ? 630 : 245;
  c.root.add(mesh);
  return mesh;
}

// Keep a continuous cross section across the bends. The bisector joins
// the two edges at a corner, with a limit for tight switchbacks.
function* layFootpaths(c, ground, material) {
  const cells = new Map();
  for (const { line, width } of c.footpaths) {
    const normals = [];
    for (let i = 1; i < line.length; i++) {
      const dx = line[i].x - line[i - 1].x, dz = line[i].z - line[i - 1].z;
      const length = Math.hypot(dx, dz);
      normals.push({ x: dz / length, z: -dx / length, length });
    }
    const corners = line.map((_, i) => {
      const a = normals[Math.max(0, i - 1)], b = normals[Math.min(i, normals.length - 1)];
      const scale = 1 / Math.max(.76, 1 + a.x*b.x + a.z*b.z);
      return { x: (a.x + b.x) * scale, z: (a.z + b.z) * scale };
    });
    for (let i = 0; i < normals.length; i++) {
      yield;
      const a = line[i], b = line[i + 1], n = normals[i];
      const key = Math.floor((a.x + b.x) / 192) * 65536 + Math.floor((a.z + b.z) / 192);
      if (!cells.has(key)) cells.set(key, ribbon());
      const { positions, uvs, widths, indices } = cells.get(key);
      const cross = Math.max(4, Math.ceil(width / .32)), steps = Math.ceil(n.length / .55);
      for (let j = 0; j <= steps; j++) {
        const t = j / steps, d = n.length * t, left = n.length - d;
        const fade = THREE.MathUtils.smoothstep(Math.min(i ? 1 : d, i + 1 < normals.length ? 1 : left), 0, .34);
        const k = Math.min(1, n.length * .5);
        const side = axis => n[axis] + (corners[i][axis] - n[axis]) * Math.max(0, 1 - d/k)
          + (corners[i+1][axis] - n[axis]) * Math.max(0, 1 - left/k);
        const nx = side('x'), nz = side('z');
        for (let u = 0; u <= cross; u++) {
          const offset = (2 * u / cross - 1) * (width * .5 + .28);
          const x = a.x + t * (b.x - a.x) + nx * offset, z = a.z + t * (b.z - a.z) + nz * offset;
          const index = positions.length / 3;
          positions.push(x, ground(x, z) + .022, z);
          uvs.push(x * .45, z * .45);
          widths.push(offset * 1000, width * 500, -1000, fade * 1000);
          if (j && u) indices.push(index-cross-2, index-1, index-cross-1, index-cross-1, index-1, index);
        }
      }
    }
  }
  // These are worn patches of ground. They don't raise the wheel contacts.
  for (const cell of cells.values()) lay(c, material, cell, true);
}

export function* layFarmDrives(c, ground) {
  if (!c.farmLanes?.length && !c.footpaths?.length) return;
  const material = new THREE.MeshLambertMaterial({
    map: c.texture('gravel_road'),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const grit = c.texture('geology/sand-grit');
  const variation = c.texture('geology/terrain-variation');
  variation.colorSpace = THREE.NoColorSpace;
  const shoulder = c.route.land.road.shoulder ?? 'vec3(1.)';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.dust = { value: grit };
    shader.uniforms.driveVariation = { value: variation };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 driveWidth; varying vec4 vDrive;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDrive=driveWidth*.001;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vDrive; uniform sampler2D dust, driveVariation;')
      .replace(
        '#include <map_fragment>',
        `
        vec3 stone=texture2D(map,vMapUv*1.73).rgb;
        vec3 soil=texture2D(dust,vMapUv*.94).rgb;
        vec3 mottle=texture2D(driveVariation,vMapUv*.17).rgb-.5;
        // The turning apron and doorstep are worn across their full width.
        // On the lane itself the wheels press two tracks through a grassy crown.
        float across=abs(vDrive.x-.22*mottle.r);
        float rut=1.-smoothstep(.08,.47,abs(across-.73)+mottle.g*.14);
        float walk=max(0.,-vDrive.z), wheels=max(0.,vDrive.z);
        float tread=mix(.78,rut,wheels)-walk*.23;
        float crown=(1.-smoothstep(.10,.59,across+.24*mottle.b))*wheels;
        float scatter=min(.22,.44*mottle.g+.56*(soil.g-.08));
        float edge=1.-smoothstep(vDrive.y-.51+.20*walk,vDrive.y+.17,abs(vDrive.x)-scatter);
        // Use the same local stone as the verge, from pale aggregate
        // in Tuscany to the red earth of the desert.
        vec3 loose=soil*vec3(.95,.91,.84);
        vec3 aggregate=stone*(.87+.34*tread);
        diffuseColor.rgb*=mix(loose,aggregate,.43+.39*tread)*${shoulder}*(.96+.23*mottle.b);
        diffuseColor.a*=edge*vDrive.w*clamp(.79+.23*tread-.50*crown+.22*mottle.b,0.,.98);`,
      );
  };
  material.customProgramCacheKey = () => 'farm-drive/' + shoulder;
  c.carOcclusion.apply(material);
  // A long estate lane can span several ribbons. Only flare at the road
  // and lose the wheel marks at the doorstep, never at the joins.
  // farmDrive copies the door coordinates, so a shared endpoint need
  // not be the same object as the start of the next branch.
  const key = ({ x, z }) => x + ',' + z;
  const lanes = c.farmLanes ?? [];
  const starts = new Set(lanes.map((lane) => key(lane[0])));
  const ends = new Set(lanes.map((lane) => key(lane[2])));
  for (const [mouth, gate, door] of lanes) {
    yield;
    const data = ribbon(), { positions, uvs, widths, indices } = data;
    const ab = Math.hypot(gate.x - mouth.x, gate.z - mouth.z);
    const bc = Math.hypot(door.x - gate.x, door.z - gate.z);
    if (Math.min(ab, bc) < 0.01) continue;
    const da = { x: (gate.x - mouth.x) / ab, z: (gate.z - mouth.z) / ab };
    const db = { x: (door.x - gate.x) / bc, z: (door.z - gate.z) / bc };
    const total = ab + bc,
      slices = Math.ceil(total / 0.44),
      cross = 12;
    const first = !ends.has(key(mouth)), last = !starts.has(key(door));
    const steps = c.stairGates?.has(gate) || c.stairGates?.has(mouth);
    const traffic = steps ? 0 : first && last ? THREE.MathUtils.smoothstep(total, 4.5, 10) : 1;
    for (let j = 0; j <= slices; j++) {
      const d = (total * j) / slices;
      const center =
        d < ab
          ? { x: mouth.x + da.x * d, z: mouth.z + da.z * d }
          : { x: gate.x + db.x * (d - ab), z: gate.z + db.z * (d - ab) };
      const k = THREE.MathUtils.smoothstep(d - ab, -0.77, 0.77);
      const dx = THREE.MathUtils.lerp(da.x, db.x, k),
        dz = THREE.MathUtils.lerp(da.z, db.z, k);
      const norm = Math.hypot(dx, dz) || 1;
      const half = 1.45 - (0.18 * d) / total + 0.72 * (1 - THREE.MathUtils.smoothstep(d, 0, 3.15));
      const width = steps ? half - .39 * k : first ? half : 1.27;
      const approach = first ? THREE.MathUtils.smoothstep(d, 0, 3.2) : 1;
      const threshold = last ? THREE.MathUtils.smoothstep(total - d, 0.6, 3.8) : 1;
      const worn = traffic * approach * threshold;
      const endDistance = Math.min(first ? d : total, last ? total - d : total);
      const cover = THREE.MathUtils.smoothstep(endDistance, 0, 0.68);
      for (let i = 0; i <= cross; i++) {
        const offset = ((i * 2) / cross - 1) * (half + 0.4);
        const x = center.x + (dz / norm) * offset,
          z = center.z - (dx / norm) * offset;
        const p = c.route.project(x, z);
        positions.push(x, ground(x, z, p) + 0.016, z);
        uvs.push(x * 0.45, z * 0.45);
        // Signed millimetres and thousandths keep all four channels
        // in the space of two floats, including the fades at both ends.
        widths.push(offset * 1000, width * 1000, worn * 1000, cover * 1000);
        if (i && j) {
          const a = j * (cross + 1) + i;
          indices.push(a - cross - 2, a - 1, a - cross - 1, a - cross - 1, a - 1, a);
        }
      }
    }
    yield* ground.addRibbon(lay(c, material, data, false));
  }
  if (c.footpaths) yield* layFootpaths(c, ground, material);
}
