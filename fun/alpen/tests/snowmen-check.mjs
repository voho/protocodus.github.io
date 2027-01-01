// Run with: node tests/snowmen-check.mjs
import assert from 'node:assert/strict';
import { corridorHalfAt, guideAt, nearestCenter, pipeAt, sideHitsIn, getTerrainMaterialAt } from '../js/terrain.js';
import { kickersIn } from '../js/bigair.js';
import { onHutGround } from '../js/huts.js';
import { setWorldSeed } from '../js/noise.js';
import { SNOWMEN, snowmenIn, strikes } from '../js/snowmen.js';

let families = 0;
let golden = 0;
let total = 0;
for (const seed of [0x1EE9566, 0xA11CE, 0x5EED5]) {
  setWorldSeed(seed);
  const all = snowmenIn(-12000, 0);
  assert.deepEqual(all, snowmenIn(-12000, 0), 'the same seed builds the same snowmen');
  // A window sees exactly what the whole hill has inside it
  const windowed = snowmenIn(-3000, -1000).map((m) => `${m.cell}:${m.n}`);
  assert.deepEqual(windowed, all.filter((m) => m.z < -1000 && m.z >= -3000).map((m) => `${m.cell}:${m.n}`));
  const cells = new Set(all.map((m) => m.cell));
  families += cells.size;
  total += all.length;
  for (const man of all) {
    assert.ok(-man.z > SNOWMEN.from, 'none on the start');
    const head = all.find((m) => m.cell === man.cell && m.n === 0);
    const off = Math.abs(head.x - nearestCenter(head.x, head.z)) - corridorHalfAt(head.z);
    assert.ok(off < 0 && off > -6, `a family stands just inside the groomed edge (${off})`);
    assert.ok(Math.abs(man.x - guideAt(man.z)) > SNOWMEN.lineClear - SNOWMEN.apart * 2 - 0.5,
      'and never on the racing line');
    assert.ok(getTerrainMaterialAt(man.x, man.z).groomed > 0.3, 'on the corduroy');
    assert.ok(!onHutGround(man.x, man.z) && !pipeAt(guideAt(man.z), man.z), 'clear of huts and halfpipes');
    assert.equal(kickersIn(head.z - 30, head.z + 110).length, 0, 'and of a kicker\'s flight');
    assert.ok(!sideHitsIn(head.z - 30, head.z + 30).some((h) => Math.abs(h.x - head.x) < h.halfWidth + 3),
      'and of a side hit');
    assert.equal(man.size, SNOWMEN.family[man.n]);
    if (man.gold) {
      golden++;
      assert.ok(!all.some((m) => m.cell === man.cell && m !== man), 'a gold one stands alone');
    }
  }
}
assert.ok(families / 3 > 20 && families / 3 < 55, `a family every few hundred metres (${families / 3} in 12 km)`);
assert.ok(total > families * 1.5, 'some of them families of two or three');

// Ridden through, not past and not over; and a long step still counts.
{
  const man = { x: 10, z: -500, size: 1 };
  assert.ok(strikes(man, 10, -499, 10, -501, 0));
  assert.ok(strikes(man, 10.8, -499, 10.8, -501, 0), 'a shoulder is enough');
  assert.ok(!strikes(man, 12, -499, 12, -501, 0), 'beside it is not');
  assert.ok(!strikes(man, 10, -499, 10, -501, 2.2), 'nor a jump clean over it');
  assert.ok(strikes(man, 10, -497, 10, -503, 0), 'a slow frame does not step over it');
  assert.ok(!strikes({ ...man, size: 0.55 }, 10, -499, 10, -501, 1.2), 'the small one is easier to clear');
}
assert.ok(golden >= 3 && golden < total / 6, 'a few are gold, and only a few');
console.log(`snowmen ok: ${total} in ${families} families on three seeds, ${golden} gold`);
