/* Meteora — the Harrow's elites: a Thorn or a Talon with one thing changed,
   and a paint that says what. Survival is full of them; a few lead waves in
   the later missions. */

import { createLance } from './lancer.js';

export const ELITES = {
  gilt: { name: 'Gilded', text: 'heavy shields', fit(e) { e.maxShield = Math.max(60, e.maxShield * 3); e.quad = [0, 0, 0, 0].fill(e.maxShield / 4); e.shield = e.maxShield; } },
  lancer: { name: 'Lancer', text: 'shoots from two kilometres', fit(e, rng) { e.lance = createLance(rng); e.gun = null; e.missiles = 0; } },
  cinder: { name: 'Cinder', text: 'goes up like a warhead', fit(e) { e.volatile = true; } },
  wraith: {
    name: 'Wraith', text: 'half again as fast', fit(e) {
      const S = e.ship.stats, k = 1.45;
      e.ship.stats = {
        ...S, rate: S.rate.map(v => v * 1.2), angAccel: S.angAccel.map(v => v * 1.2),
        accel: { ...S.accel, forward: S.accel.forward * k, lateral: S.accel.lateral * k }, fa: { ...S.fa, forwardSpeed: S.fa.forwardSpeed * k, boostSpeed: S.fa.boostSpeed * k },
      };
    },
  },
};

/* Right after it is spawned, before anything has seen it. */
export function makeElite(e, key, rng) {
  e.elite = e.tint = key;
  e.name = `${ELITES[key].name} ${e.def.name}`;
  ELITES[key].fit(e, rng);
  return e;
}
