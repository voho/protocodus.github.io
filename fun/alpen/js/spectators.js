/* People who stand and watch: the ones every game here shares
   (`fun/shared/people`: MakeHuman bodies in simulated clothes, posed and
   coloured in the shader), dressed for the snow. The crowd at a kicker
   (bigair.js), the guests on a hut's terrace (huts.js) and whoever stands by
   a speed trap or a finish arch (`bystanders`) are these.

   They watch the rider: their heads follow, and as the rider comes past at
   speed they clap, wave and jump. `watchRider` tells them where the rider is,
   once a frame. */

import { peoplePool } from '../../shared/people/crowd.js';
import { FOLDS } from '../../shared/people/figures.js';
import { heightAt } from './terrain.js';

// Seconds, and what is watched: its place, and in w how fast it goes (0 to 1).
const watched = { x: 0, y: -1e4, z: 0, w: 0 };
const clock = { value: 0 };
let folds = null;

export function watchRider(dt, rider) {
  clock.value += dt;
  watched.x = rider.pos.x;
  watched.y = rider.pos.y ?? heightAt(rider.pos.x, rider.pos.z);
  watched.z = rider.pos.z;
  watched.w = Math.min(1, Math.abs(rider.speed ?? 0) / 12);
}

/* A pool of them (see peoplePool): `begin(eye)`, `put(id, x, y, z, facing)`,
   `end()`. `own` is what they watch if not the rider; `light` goes to the
   game's shading. Close to the eye they are drawn in full, otherwise plainly:
   a rider passes at speed. */
export function crowd(THREE, shading, { capacity = 32, own = null, light = {}, cheering = 1.6 } = {}) {
  // Without a page (a test) there is no picture to load; they stand all the same.
  if (!folds && typeof document !== 'undefined' && typeof Image !== 'undefined') {
    folds = new THREE.TextureLoader().load(FOLDS);
    folds.colorSpace = THREE.NoColorSpace;
  }
  return peoplePool(THREE, {
    capacity, cold: true, advanced: false, cheering, modelled: 12, folds,
    uniforms: { uTime: clock, uCar: { value: own ?? watched } },
    wrap: (material) => shading.apply(material, light),
  });
}

/* A few of them by an arch across the run, either side of its legs and a
   step up the hill from it, turned towards whoever is coming. They are the
   arch's children, so they go where it goes and show when it shows; call
   `stand` after the arch has moved, and `cheer` each frame, with `now` set
   on the frame there is something to jump about. Not solid, like the arch's
   crowd. `spots` says where each stands, from the arch. */
export function bystanders(THREE, shading, arch, count = 6) {
  // What they watch, from the arch: the rider until there is something to cheer, then the line itself.
  const seen = { x: 0, y: 0, z: 0, w: 0 };
  const pool = crowd(THREE, shading, { capacity: count, own: seen });
  const spots = [];
  let joy = 0;
  arch.add(pool.group);
  const stand = () => {
    joy = 0;
    spots.length = 0;
    const first = (Math.round(Math.abs(arch.position.z)) % 4096) * 8;   // other people at every arch
    pool.begin();
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const row = i >> 1;
      const x = side * (8.6 + row * 1.1);
      const z = 1.2 + row * 0.8;
      const y = heightAt(arch.position.x + x, arch.position.z + z) - arch.position.y - 0.03;
      spots.push({ x, y, z });
      pool.put(first + i, x, y, z, -side * 0.5);
    }
    pool.end();
  };
  const cheer = (dt, now) => {
    if (now) joy = 1;
    joy = Math.max(0, joy - dt / 2.5);
    seen.x = joy > 0 ? 0 : watched.x - arch.position.x;
    seen.y = joy > 0 ? 1 : watched.y - arch.position.y;
    seen.z = joy > 0 ? 0 : watched.z - arch.position.z;
    seen.w = joy;
  };
  stand();
  return { stand, cheer, spots, get joy() { return joy; } };
}
