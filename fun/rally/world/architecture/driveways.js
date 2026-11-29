import * as THREE from 'three';

// Register the lanes before vegetation is planted. Their pavement is draped
// later, once the exact terrain triangles and shoulder ribbons are available.
export function farmDrive(c, distance, offset, door, gate) {
  const road = c.route.sample(distance - 4);
  const mouth = c.at(distance - 4, Math.sign(offset) * (road.width / 2 - 0.03));
  const entrance = { x: door[0], z: door[1] };
  const length = Math.hypot(entrance.x - mouth.x, entrance.z - mouth.z);
  if (length < 2 || length > 75) return;
  c.drives.push({ a: mouth, b: gate, radius: 1.68 }, { a: gate, b: entrance, radius: 1.38 });
  (c.farmLanes ??= []).push([mouth, gate, entrance]);
}

export function* layFarmDrives(c, ground) {
  if (!c.farmLanes?.length) return;
  const material = new THREE.MeshLambertMaterial({
    map: c.texture('gravel_road'),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const grit = c.texture('geology/sand-grit');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.dust = { value: grit };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 driveWidth; varying vec2 vDrive;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDrive=driveWidth;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDrive; uniform sampler2D dust;')
      .replace(
        '#include <map_fragment>',
        `
        vec3 stone=texture2D(map,vMapUv*1.73).rgb;
        vec3 soil=texture2D(dust,vMapUv*.94).rgb;
        float grit=dot(stone,vec3(.29,.57,.14));
        float broken=texture2D(dust,vMapUv*.22).g;
        float tread=1.-smoothstep(.14,.60,abs(abs(vDrive.x)-.70));
        float edge=1.-smoothstep(vDrive.y-.52,vDrive.y+.07,abs(vDrive.x)+(.20-broken)*.62);
        float spine=1.-smoothstep(.12,.72,abs(vDrive.x));
        diffuseColor.rgb*=mix(soil*vec3(.71,.62,.49),stone*vec3(.89,.85,.79),.32+.53*tread);
        diffuseColor.a*=edge * clamp(.72+.26*tread-spine*(.23+broken*.54)+grit*.17,0.,.98);`,
      );
  };
  c.carOcclusion.apply(material);
  for (const [mouth, gate, door] of c.farmLanes) {
    yield;
    const positions = [],
      uvs = [],
      widths = [],
      indices = [];
    const ab = Math.hypot(gate.x - mouth.x, gate.z - mouth.z);
    const bc = Math.hypot(door.x - gate.x, door.z - gate.z);
    if (Math.min(ab, bc) < 0.01) continue;
    const da = { x: (gate.x - mouth.x) / ab, z: (gate.z - mouth.z) / ab };
    const db = { x: (door.x - gate.x) / bc, z: (door.z - gate.z) / bc };
    const total = ab + bc,
      slices = Math.ceil(total / 0.44),
      cross = 12;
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
      for (let i = 0; i <= cross; i++) {
        const offset = ((i * 2) / cross - 1) * (half + 0.4);
        const x = center.x + (dz / norm) * offset,
          z = center.z - (dx / norm) * offset;
        const p = c.route.project(x, z);
        positions.push(x, ground(x, z, p) + 0.016, z);
        uvs.push(x * 0.45, z * 0.45);
        widths.push(offset, half);
        if (i && j) {
          const a = j * (cross + 1) + i;
          indices.push(a - cross - 2, a - 1, a - cross - 1, a - cross - 1, a - 1, a);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('driveWidth', new THREE.Float32BufferAttribute(widths, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'Farm drive';
    mesh.receiveShadow = true;
    mesh.userData.road = true;
    mesh.userData.range = 245;
    c.root.add(mesh);
    yield* ground.addRibbon(mesh);
  }
}
