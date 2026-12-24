import * as THREE from 'three';

const size = 512;
const texel = 0.2;

// Where the car has pressed the grass down. The map covers a hundred metres
// around the car and wraps: ground that comes into reach starts out untouched.
export function trampledGrass() {
  const map = new THREE.DataTexture(new Uint8Array(size * size), size, size, THREE.RedFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const { data } = map.image;
  const wrap = (i) => i & (size - 1);
  let run, cx = 0, cz = 0, x0 = 0, z0 = 0, marked = false;

  function clearAll() {
    if (marked) data.fill(0);
    marked = false;
    map.needsUpdate = true;
  }
  function press(x, z, value) {
    const i = Math.round(x / texel - 0.5), j = Math.round(z / texel - 0.5);
    for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const k = wrap(j + dj) * size + wrap(i + di), v = di || dj ? value * 0.7 : value;
      if (data[k] < v) data[k] = v;
    }
    marked = true;
    map.needsUpdate = true;
  }

  return {
    uniform: { value: map },
    glsl: `uniform sampler2D uTrample;
      float trampled(vec2 at) {
        vec2 fromCar = abs(at - uCarWake.xz);
        return texture2D(uTrample, at / ${(size * texel).toFixed(1)}).r * step(max(fromCar.x, fromCar.y), ${(size * texel * 0.46).toFixed(1)});
      }`,
    update(s) {
      const nx = Math.round(s.x / texel), nz = Math.round(s.z / texel);
      const jumped = Math.max(Math.abs(nx - cx), Math.abs(nz - cz));
      if (s.knocked !== run || jumped > size / 4) {
        clearAll();
        run = s.knocked;
      } else if (marked) {
        const half = size / 2;
        for (let i = cx, way = Math.sign(nx - cx); i !== nx; i += way) {
          const column = wrap(i + way * half);
          for (let k = column; k < data.length; k += size) data[k] = 0;
        }
        for (let j = cz, way = Math.sign(nz - cz); j !== nz; j += way) {
          const row = wrap(j + way * half) * size;
          data.fill(0, row, row + size);
        }
      }
      cx = nx;
      cz = nz;
      const travelled = jumped > size / 4 ? 0 : Math.hypot(s.x - x0, s.z - z0);
      if (s.wheelOff && s.air <= 0.03 && Math.max(...s.wheelOff) > 0.3 && travelled > 0.02) {
        const sin = Math.sin(s.heading), cos = Math.cos(s.heading), steps = Math.ceil(travelled / 0.15);
        for (let n = 0; n < steps; n++) {
          const back = n / steps, x = s.x + (x0 - s.x) * back, z = s.z + (z0 - s.z) * back;
          const at = (along, across, value) => press(x + sin * along + cos * across, z - cos * along + sin * across, value);
          for (let i = 0; i < 4; i++)
            if (s.wheelOff[i] > 0.3) at(i < 2 ? s.frontAxle : s.frontAxle - s.wheelbase, (i & 1 ? 0.5 : -0.5) * s.track, 255);
          // The floor of the car leaves the stand between the wheels leaning.
          for (let across = -0.5; across <= 0.5; across += 0.25) at(s.frontAxle, across, 95);
        }
      }
      x0 = s.x;
      z0 = s.z;
    },
    dispose: () => map.dispose(),
  };
}
