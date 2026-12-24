// The piste groomer: it stands where there is room for it and for the traffic.
import assert from 'node:assert/strict';
import { setWorldSeed } from '../js/noise.js';
import { GROOMER, groomerAt } from '../js/groomer.js';
import { builtIn } from '../js/bigair.js';
import { tunnelNear } from '../js/iceTunnel.js';
import { rivalAt } from '../js/rivals.js';
import { corridorHalfAt } from '../js/terrain.js';

let out = 0;
for (const seed of ['A1', 'K9', 'ZED', 'WOLF7', 'KITE']) {
  setWorldSeed(seed);
  for (let k = 0; k < 10; k++) {
    const g = groomerAt(k);
    if (!g) continue;
    out++;
    const top = g.z + GROOMER.reach;
    assert(g.off - GROOMER.hw > 6, `${seed} ${k}: the racing line stays open`);
    assert(g.off + GROOMER.hw < corridorHalfAt(g.z), `${seed} ${k}: on the groomed run`);
    assert.equal(builtIn(g.z, top), false, `${seed} ${k}: no kicker or pipe in its way`);
    for (let r = 0; r < 20; r++) {
      const { from, to } = rivalAt(r);
      assert(!(from > g.z && from < top) && !(to > g.z && to < top), `${seed} ${k}: nobody waits or finishes there`);
    }
    assert.equal(tunnelNear(g.z, top), null, `${seed} ${k}: no tunnel in its way`);
  }
}
assert(out >= 35, `most stretches have one (${out} of 50)`);
console.log(`groomer checks passed: ${out} of 50 stretches have one`);
