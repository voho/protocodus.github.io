import * as THREE from 'three';
import { pavementMoisture } from './road-surface.js';

// Keep the two rear tyre traces in a bounded batch. Their density multiplies
// the already-lit road, including any sun or canopy shadow on the receiver.
export function tyreMarks(scene, car) {
  const capacity = 480;
  const geo = new THREE.BufferGeometry();
  function attribute(name, size) {
    const a = new THREE.Float32BufferAttribute(capacity * 6 * size, size).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  }
  const pos = attribute('position', 3), tread = attribute('tread', 3);
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `
      attribute vec3 tread; varying vec3 rubber;
      void main() { rubber=tread; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `
      varying vec3 rubber;
      void main() {
        float edge=1.-smoothstep(.30,.51,abs(rubber.x-.5));
        float ribs=.5+.5*cos(rubber.x*32.+.4*sin(rubber.y*8.));
        ribs=mix(ribs,.5,smoothstep(.025,.16,fwidth(rubber.x)));
        float scuff=.85+.15*sin(rubber.y*9.6+rubber.x*6.)*cos(rubber.y*4.1);
        gl_FragColor=vec4(0.,0.,0.,edge*(.71+.29*ribs)*scuff*rubber.z);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Rubber from the rear contact patches';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  scene.add(mesh);
  const rearZ = car.frontZ + car.wheelbase;
  let head = 0, used = 0, previous = null, path = 0;
  function update(s, route) {
    if (s.offRoad > 0.65 || s.slip < 0.22 || Math.abs(s.speed) < 2.5) {
      previous = null;
      return;
    }
    const sn = Math.sin(s.heading), cs = Math.cos(s.heading);
    const ax = s.x - sn * rearZ, az = s.z + cs * rearZ;
    const distance = previous ? Math.hypot(ax - previous.ax, az - previous.az) : 0;
    if (previous && distance < 0.24) return;
    if (distance > Math.max(4, Math.abs(s.speed) * 0.18)) previous = null;
    path = previous ? previous.path + distance : 0;
    const tires = [-1, 1].map(side => {
      const offset = side * car.track / 2;
      const x = ax + cs * offset, z = az + sn * offset;
      const road = route.project(x, z, s.distance);
      const paved = 1 - THREE.MathUtils.smoothstep(road.offset - road.width / 2, -.14, .08);
      const wet = pavementMoisture(road, road.lateral);
      const deposit = THREE.MathUtils.smoothstep(s.slip, .22, .9);
      const strength = previous ? paved * deposit * (.48 - .28 * wet) : 0;
      const ground = route.contactAt ?? route.heightAt;
      return [-1, 1].map(sidewall => {
        const vx = x + cs * .106 * sidewall, vz = z + sn * .106 * sidewall;
        return [vx, ground(vx, vz, s.distance) + .007, vz, (sidewall + 1) / 2, path, strength];
      });
    });
    if (previous) {
      for (let i = 0; i < 2; i++) {
        const [a,b] = previous.tires[i], [c,d] = tires[i];
        const start = head * 6;
        for (const [j,v] of [a,b,d,a,d,c].entries()) {
          pos.setXYZ(start + j, v[0], v[1], v[2]);
          tread.setXYZ(start + j, v[3], v[4], v[5]);
        }
        pos.addUpdateRange(start * 3, 18);
        tread.addUpdateRange(start * 3, 18);
        head = (head + 1) % capacity;
        used = Math.min(capacity, used + 1);
      }
      pos.needsUpdate = tread.needsUpdate = true;
      geo.setDrawRange(0, used * 6);
    }
    previous = { tires, ax, az, path };
  }
  return {
    update,
    breakContact() { previous = null; },
    reset() { previous = null; head = used = 0; geo.setDrawRange(0, 0); },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
}
