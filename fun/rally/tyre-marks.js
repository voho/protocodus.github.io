import * as THREE from 'three';
import { pavementMoisture } from './road-surface.js';
import { weather } from './world/daylight.js';

// Keep all four tyre traces in a bounded ring batch: tarmac rubber skids,
// wet cleared tyre tracks, and earthy off-road ruts.
export function tyreMarks(scene, car) {
  const capacity = 960;
  const geo = new THREE.BufferGeometry();
  function attribute(name, size) {
    const a = new THREE.Float32BufferAttribute(capacity * 6 * size, size).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  }
  const pos = attribute('position', 3);
  const tread = attribute('tread', 4);
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: { uSnow: weather.snow },
    vertexShader: `
      attribute vec4 tread;
      varying vec4 rubber;
      void main() {
        rubber = tread;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uSnow;
      varying vec4 rubber;
      void main() {
        float edge = 1.0 - smoothstep(0.30, 0.51, abs(rubber.x - 0.5));
        float ribs = 0.5 + 0.5 * cos(rubber.x * 32.0 + 0.4 * sin(rubber.y * 8.0));
        ribs = mix(ribs, 0.5, smoothstep(0.025, 0.16, fwidth(rubber.x)));
        float scuff = 0.85 + 0.15 * sin(rubber.y * 9.6 + rubber.x * 6.0) * cos(rubber.y * 4.1);
        vec3 col = rubber.w < 0.5
          ? vec3(0.035, 0.036, 0.040)
          : rubber.w < 1.5
            ? vec3(0.14, 0.10, 0.06)
            : vec3(0.06, 0.07, 0.08);
        float pattern = rubber.w < 0.5
          ? (0.71 + 0.29 * ribs)
          : rubber.w < 1.5
            ? (0.62 + 0.38 * (0.5 + 0.5 * cos(rubber.y * 16.0)))
            : 0.88;
        // Tyres press the snow into shaded, bluish ruts.
        col = mix(col, vec3(0.30, 0.36, 0.46), uSnow);
        gl_FragColor = vec4(col, edge * pattern * scuff * rubber.z);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Tyre traces across road and verge';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  scene.add(mesh);

  const wheelLocalZ = [car.frontZ, car.frontZ, car.frontZ + car.wheelbase, car.frontZ + car.wheelbase];
  const wheelSide = [-1, 1, -1, 1];
  const halfTrack = car.track * 0.5;
  const prev = Array.from({ length: 4 }, () => ({
    valid: false,
    x: 0,
    z: 0,
    path: 0,
    x0: 0,
    y0: 0,
    z0: 0,
    x1: 0,
    y1: 0,
    z1: 0,
    strength: 0,
    kind: 0,
  }));
  let head = 0;
  let used = 0;

  function writeVertex(idx, x, y, z, u, path, strength, kind) {
    pos.setXYZ(idx, x, y, z);
    tread.setXYZW(idx, u, path, strength, kind);
  }

  function update(s, route) {
    const absSpeed = Math.abs(s.speed || 0);
    if (absSpeed < 2.5 || s.air > 0.03) {
      breakContact();
      return;
    }
    const sn = Math.sin(s.heading);
    const cs = Math.cos(s.heading);
    const ground = route.contactAt ?? route.heightAt;
    const maxGap = Math.max(4, absSpeed * 0.18);
    let wrote = false;

    for (let i = 0; i < 4; i++) {
      const p = prev[i];
      const wOff = s.wheelOff ? s.wheelOff[i] : i < 2 ? s.frontOff || 0 : s.rearOff || 0;
      const wWet = s.wheelWet ? s.wheelWet[i] : s.wetness || 0;
      const wSlip = s.wheelSlip ? s.wheelSlip[i] : s.slip || 0;
      const wLock = s.wheelLock ? s.wheelLock[i] : 0;

      const offRoad = wOff >= 0.4;
      const snowy = weather.snow.value > 0;
      const loose = s.surface === 'gravel';
      const active = offRoad || snowy || loose
        ? absSpeed > 3
        : wSlip > 0.20 || wLock > 0.45 || (wWet > 0.25 && absSpeed > 7);

      if (!active) {
        p.valid = false;
        continue;
      }

      const wx = s.x - sn * wheelLocalZ[i] + cs * (wheelSide[i] * halfTrack);
      const wz = s.z + cs * wheelLocalZ[i] + sn * (wheelSide[i] * halfTrack);
      const dist = p.valid ? Math.hypot(wx - p.x, wz - p.z) : 0;
      if (p.valid && dist < 0.24) continue;
      if (dist > maxGap) p.valid = false;

      const path = p.valid ? p.path + dist : 0;
      const road = route.project(wx, wz, s.distance);
      const paved = 1 - THREE.MathUtils.smoothstep(road.offset - road.width * 0.5, -0.14, 0.08);
      const wet = pavementMoisture(road, road.lateral);

      let kind = 0;
      let strength = 0;
      if (snowy) {
        kind = 1.0;
        strength = THREE.MathUtils.smoothstep(absSpeed, 2.5, 10) * (0.34 + 0.4 * Math.max(wSlip, wOff, wLock));
      } else if (loose && !offRoad) {
        // A rolling tyre only presses the stones down. A sliding one digs.
        kind = 1.0;
        strength = 0.07 + 0.4 * THREE.MathUtils.smoothstep(Math.max(wSlip, wLock * 0.9), 0.12, 0.7);
      } else if (offRoad || paved < 0.35) {
        kind = 1.0;
        strength = THREE.MathUtils.smoothstep(absSpeed, 2.5, 10) * (0.28 + 0.36 * Math.max(wSlip, wOff));
      } else if (wet > 0.25 && wSlip <= 0.28 && wLock < 0.4) {
        kind = 2.0;
        strength = paved * wet * 0.34;
      } else {
        kind = 0.0;
        const deposit = THREE.MathUtils.smoothstep(Math.max(wSlip, wLock * 0.9), 0.20, 0.88);
        strength = paved * deposit * (0.50 - 0.26 * wet);
      }

      const x0 = wx - cs * 0.106;
      const z0 = wz - sn * 0.106;
      const y0 = ground(x0, z0, s.distance) + 0.008;
      const x1 = wx + cs * 0.106;
      const z1 = wz + sn * 0.106;
      const y1 = ground(x1, z1, s.distance) + 0.008;

      if (p.valid && (p.strength > 0.01 || strength > 0.01)) {
        const start = head * 6;
        writeVertex(start,     p.x0, p.y0, p.z0, 0, p.path, p.strength, p.kind);
        writeVertex(start + 1, p.x1, p.y1, p.z1, 1, p.path, p.strength, p.kind);
        writeVertex(start + 2, x1,   y1,   z1,   1, path,   strength,   kind);
        writeVertex(start + 3, p.x0, p.y0, p.z0, 0, p.path, p.strength, p.kind);
        writeVertex(start + 4, x1,   y1,   z1,   1, path,   strength,   kind);
        writeVertex(start + 5, x0,   y0,   z0, 0, path,   strength,   kind);
        pos.addUpdateRange(start * 3, 18);
        tread.addUpdateRange(start * 4, 24);
        head = (head + 1) % capacity;
        used = Math.min(capacity, used + 1);
        wrote = true;
      }

      p.valid = true;
      p.x = wx;
      p.z = wz;
      p.path = path;
      p.x0 = x0;
      p.y0 = y0;
      p.z0 = z0;
      p.x1 = x1;
      p.y1 = y1;
      p.z1 = z1;
      p.strength = strength;
      p.kind = kind;
    }

    if (wrote) {
      pos.needsUpdate = tread.needsUpdate = true;
      geo.setDrawRange(0, used * 6);
    }
  }

  function breakContact() {
    for (const p of prev) p.valid = false;
  }

  function reset() {
    breakContact();
    head = 0;
    used = 0;
    geo.setDrawRange(0, 0);
  }

  return {
    update,
    breakContact,
    reset,
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}
