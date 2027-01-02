/* Speed traps: an arch across the piste every couple of kilometres that reads
   how fast a rider comes through it.

   It pays for every kilometre an hour over a floor, and it remembers the
   fastest anybody on this device has been through one, so there is a number
   to beat on a hill that otherwise only counts tricks. Coming up to it is a
   decision: the tuck that makes the speed spends the flow that multiplies it.

   `trapAt` says where they stand, as a pure function of the seed. */

import { archGeometry, bannerTexture, builtIn } from './bigair.js';
import { RIVAL, rivalAt } from './rivals.js';
import { guideAt, heightAt } from './terrain.js';
import { hash2 } from './noise.js';
import { bystanders } from './spectators.js';

export const TRAP = {
  first: 500,            // metres down the hill to the first, above where the first rival waits
  every: 2100,
  jitter: 300,
  floor: 60,             // km/h below which it pays nothing
  perKmh: 12,            // points for each km/h over that
  clearOfRace: 160,      // metres above where a rival waits and below their arch
  opening: 10,           // metres either side of the arch's middle that count: its legs and a brush past them
  warn: 320,             // metres before it that it is announced
};
const KEY = 'alpen.trap';

/* Where the k-th one stands: clear of anything built, and below the whole of
   a rival's course, because "first to the arch" has to mean the next arch. */
export function trapAt(k) {
  let z = -(TRAP.first + k * TRAP.every + hash2(k, 7349, 1) * TRAP.jitter);
  const inRace = (at) => {
    const about = Math.round((-at - RIVAL.first - RIVAL.course) / RIVAL.every);
    for (let r = Math.max(0, about - 2); r <= about + 2; r++) {
      const { from, to } = rivalAt(r);
      if (at < from + TRAP.clearOfRace && at > to - TRAP.clearOfRace) return true;
    }
    return false;
  };
  while (builtIn(z - 40, z + 90) || inRace(z)) z -= 20;
  return { k, z };
}

export const trapPoints = (kmh) => Math.round(Math.max(0, kmh - TRAP.floor) * TRAP.perKmh);

/* The rules and the record, with nothing drawn. */
export function createTrapRun(storage = null) {
  let best = 0;
  try {
    const saved = Number(storage?.getItem(KEY));
    if (Number.isFinite(saved) && saved > 0) best = saved;
  } catch { /* an unreadable record is no record */ }
  const run = { slot: trapAt(0), warned: false, get best() { return best; } };

  function reset(z) {
    let k = 0;
    while (trapAt(k).z > z - 30) k++;
    run.slot = trapAt(k);
    run.warned = false;
  }

  /* Returns nothing, 'ahead' once as it comes into range, 'missed' for a
     trap passed without a reading, or the reading
     `{ kmh, points, record, previous }` on the step the rider goes through.
     `counts` is false for a rider who is sliding through on their back, or
     going round the outside of the arch. */
  function update(z, speed, counts = true) {
    const { z: at } = run.slot;
    if (z > at) {
      if (!run.warned && z - at < TRAP.warn) {
        run.warned = true;
        return 'ahead';
      }
      return null;
    }
    run.slot = trapAt(run.slot.k + 1);
    run.warned = false;
    if (!counts) return 'missed';
    const kmh = Math.round(speed * 3.6);
    const previous = best;
    const record = kmh > best;
    if (record) {
      best = kmh;
      try { storage?.setItem(KEY, String(best)); } catch { /* kept for the visit */ }
    }
    return { kmh, points: trapPoints(kmh), record, previous };
  }

  return Object.assign(run, { reset, update });
}

export function createSpeedTraps(THREE, shading, storage, on) {
  const run = createTrapRun(storage);
  const inflated = shading.apply(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.55,
  }));
  const printed = shading.apply(new THREE.MeshLambertMaterial({
    side: THREE.DoubleSide,
  }));
  // The banner carries the number to beat, once there is one
  let printedBest = -1;
  function print() {
    printedBest = run.best;
    printed.map?.dispose();
    printed.map = bannerTexture(THREE,
      run.best ? `SPEED  TRAP  ·  BEAT  ${run.best}` : 'SPEED  TRAP');
    printed.needsUpdate = true;
  }
  print();
  // The arch of the park and of the rivals, in blue bands so that it is
  // neither of them from as far off as it can be seen
  const geometry = archGeometry(THREE);
  const colour = geometry.attributes.color;
  const cream = new THREE.Color('#fff3e2');
  const blue = new THREE.Color('#1f6fe0');
  for (let i = 0; i < colour.count; i++) {
    if (Math.abs(colour.getZ(i) - cream.b) > 0.2) colour.setXYZ(i, blue.r, blue.g, blue.b);
  }
  const arch = new THREE.Mesh(geometry, inflated);
  arch.name = 'speed-trap';
  arch.castShadow = arch.receiveShadow = true;
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 1.3), printed);
  banner.position.set(0, 6.3, 0.72);
  arch.add(banner);
  // Somebody always stops to watch the number come up
  const watching = bystanders(THREE, shading, arch);
  let placed = -1;

  function place() {
    placed = run.slot.k;
    // Out of sight here, so the new record is on the next one
    if (printedBest !== run.best) print();
    const { z } = run.slot;
    const x = guideAt(z);
    arch.position.set(x, heightAt(x, z), z);
    watching.stand();
  }

  function reset(z) {
    run.reset(z);
    place();
  }

  function update(rider, playing, dt) {
    // Read only through the opening: round the outside of the arch is not a reading
    const through = Math.abs(rider.pos.x - guideAt(run.slot.z)) < TRAP.opening;
    const event = playing ? run.update(rider.pos.z, rider.speed, through && rider.state !== 'fall') : null;
    if (event === 'ahead') on.ahead(run);
    // Said for going round it: a rider sliding through on their back knows why
    else if (event === 'missed') { if (!through) on.missed(); }
    else if (event) on.through(event);
    watching.cheer(dt, event && event !== 'ahead' && event !== 'missed');
    // A demo rider, or a paused one, that is past it: the next one
    if (!playing && rider.pos.z < run.slot.z - 60) run.reset(rider.pos.z);
    // Left standing behind until it is out of sight
    if (run.slot.k !== placed && rider.pos.z < arch.position.z - 160) place();
    const to = rider.pos.z - arch.position.z;
    arch.visible = to < 900 && to > -170;
  }

  place();
  return { group: arch, run, reset, update, watching };
}
