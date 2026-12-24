// The ice tunnels: where they stand, and which side of the ice things stay on.
import assert from 'node:assert/strict';
import { setWorldSeed } from '../js/noise.js';
import { TUNNEL, createTunnelRule, roofAt, tunnelIn, tunnelNear, wallAt } from '../js/iceTunnel.js';
import { builtIn } from '../js/bigair.js';
import { railsIn } from '../js/rails.js';
import { corridorHalfAt, guideAt, heightAt } from '../js/terrain.js';
import { finishZ } from '../js/race.js';
import { rivalAt } from '../js/rivals.js';

let standing = 0;
for (const seed of ['A1', 'K9', 'ZED', 'WOLF7', 'race-2026-12-24']) {
  setWorldSeed(seed);
  for (let k = 0; k < 10; k++) {
    const t = tunnelIn(k);
    if (!t) continue;
    standing++;
    const name = `${seed} ${k}`;
    assert.equal(tunnelNear(t.z1 + 5, t.z1 + 6), t, `${name}: found from inside`);
    assert.equal(tunnelNear(t.z0 + 1, t.z0 + 9), null, `${name}: not found from above`);
    assert.equal(railsIn(t.z1, t.z0).length, 0, `${name}: no rail inside`);
    assert.equal(builtIn(t.z1, t.z0), false, `${name}: no kicker or pipe inside`);
    for (let z = t.z0; z > t.z1; z -= 5) {
      assert(corridorHalfAt(z) > TUNNEL.outer + 4, `${name}: there is a way round`);
    }
    const next = tunnelIn(k + 1);
    if (next) assert(next.z0 < t.z1 - 100, `${name}: one at a time`);
  }
  assert.equal(tunnelNear(finishZ() - 5, finishZ() + 5), null, `${seed}: the finish is in the open`);
  for (let k = 0; k < 6; k++) {
    const { to } = rivalAt(k);
    assert.equal(tunnelNear(to - 5, to + 5), null, `${seed}: a rival's arch is in the open`);
  }
}
assert(standing > 40, `most stretches have one (${standing} of 50)`);
assert(Math.abs(wallAt(roofAt(4)) - 4) < 0.01, 'the wall and the roof are one curve');

setWorldSeed('A1');
const t = tunnelIn(0);
function ride(from, across, opts = {}) {
  const events = [];
  const on = {};
  for (const name of ['enter', 'through', 'wall']) on[name] = () => events.push(name);
  on.mouth = (r) => { events.push('mouth'); r.vel.z = -5; };
  const rule = createTunnelRule(on);
  const rider = { state: 'ride', grace: 0, pos: {}, vel: { x: across, y: 0, z: -28 } };
  rider.pos.z = t.z0 + 5;
  rider.pos.x = guideAt(rider.pos.z) + from;
  rider.pos.y = heightAt(rider.pos.x, rider.pos.z) + (opts.up || 0);
  const widest = { in: 0, out: 99, high: 0 };
  for (let i = 0; i < 120 * 30 && rider.pos.z > t.z1 - 5; i++) {
    const prev = { ...rider.pos };
    rider.pos.z += rider.vel.z / 120;
    rider.pos.x += rider.vel.x / 120 + (opts.follow ? guideAt(rider.pos.z) - guideAt(prev.z) : 0);
    rider.pos.y = heightAt(rider.pos.x, rider.pos.z) + (opts.up || 0);
    rule.step(prev, rider);
    const off = Math.abs(rider.pos.x - guideAt(rider.pos.z));
    if (rule.side === 'in') {
      widest.in = Math.max(widest.in, off);
      widest.high = Math.max(widest.high, rider.pos.y - heightAt(rider.pos.x, rider.pos.z));
    }
    if (rule.side === 'out') widest.out = Math.min(widest.out, off);
  }
  return { events, widest };
}

assert.deepEqual(ride(0, 0, { follow: true }).events, ['enter', 'through'], 'down the middle');
{
  const { events, widest } = ride(0, 6, { follow: true });
  assert(events.includes('wall') && events.at(-1) === 'through', 'into the wall, along it and out');
  assert(widest.in <= TUNNEL.half - TUNNEL.body + 0.01, `held inside (${widest.in})`);
}
{
  const { events, widest } = ride(13, -6, { follow: true });
  assert(!events.includes('enter') && !events.includes('through'), 'round the outside pays nothing');
  assert(widest.out >= TUNNEL.outer, `held outside (${widest.out})`);
}
assert.equal(ride(8.3, 0, { follow: true }).events[0], 'mouth', 'the end of the wall is solid');
assert(ride(0, 0, { follow: true, up: 6.8 }).widest.high < TUNNEL.height - TUNNEL.head + 0.3, 'the roof is solid');
assert.deepEqual(ride(0, 0, { follow: true, up: 14 }).events, [], 'over the top pays nothing');

{
  const rule = createTunnelRule({ enter() {}, through() {}, wall() {}, mouth() {} });
  const z = t.z0 - 20;
  const pos = { x: guideAt(z), z };
  pos.y = heightAt(pos.x, z);
  rule.step({ ...pos, z: t.z0 + 1 }, { state: 'ride', pos, vel: { x: 0, y: 0, z: -20 } });
  assert.equal(rule.side, 'in');
  const eye = { x: guideAt(z + 6) + 9, y: pos.y + 12, z: z + 6 };
  rule.frame(eye);
  assert(Math.abs(eye.x - guideAt(eye.z)) < TUNNEL.half && eye.y < heightAt(eye.x, eye.z) + TUNNEL.height, 'the lens stays inside too');
}
console.log(`ice tunnel checks passed: ${standing} of 50 stretches have one`);
