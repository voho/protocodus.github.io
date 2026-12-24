/* The avalanche's rules: where one can start, that holding a line survives
   it, that a tuck beats it, that a mistake does not, and what ends it. */
import assert from 'node:assert/strict';
import { setWorldSeed } from '../js/noise.js';
import { heightAt } from '../js/terrain.js';
import { createSlide, slideIn, AVALANCHE as A } from '../js/avalanche.js';

const DT = 1 / 60;
let found = 0;
for (const seed of ['SLIDE1', 'SLIDE2', 'SLIDE3', 'SLIDE4']) {
  setWorldSeed(seed);
  const slides = Array.from({ length: 20 }, (_, k) => slideIn(k)).filter(Boolean);
  found += slides.length;
  assert.deepEqual(slides, Array.from({ length: 20 }, (_, k) => slideIn(k)).filter(Boolean));
  for (let i = 0; i < slides.length; i++) {
    assert.ok(-slides[i].z >= A.from, 'never in the first stretch');
    if (i) assert.ok(slides[i - 1].z - slides[i].z > A.run + A.ahead, 'one is over before the next');
  }
}
assert.ok(found > 50 && found < 76, `${found} in 80 blocks`);

setWorldSeed('SLIDE1');
const first = Array.from({ length: 9 }, (_, k) => slideIn(k)).find(Boolean);

function run(speedAt, { air = () => 0, active = true, z = first.z + 40, seconds = 60 } = {}) {
  const log = [];
  const slide = createSlide({
    start: () => log.push('start'),
    escaped: () => log.push('escaped'),
    buried: () => log.push('buried'),
  });
  const rider = { pos: { x: 0, y: 0, z }, speed: speedAt(0), state: 'ride' };
  slide.reset(z);
  let t = 0;
  let widest = 0;
  for (; t < seconds; t += DT) {
    rider.speed = speedAt(slide.state.phase === 'chasing' ? slide.state.clock : 0, slide.state);
    rider.pos.z -= rider.speed * DT;
    rider.pos.y = heightAt(0, rider.pos.z) + air(slide.state);
    slide.update(DT, rider, active);
    const s = slide.state;
    assert.ok(s.threat >= 0 && s.threat <= 1);
    if (s.phase === 'chasing') widest = Math.max(widest, s.gap);
    if (log.length > 1 && s.phase === 'idle') break;
  }
  return { log, slide, rider, widest };
}

for (const pace of [18, 27, 38, 46]) {
  const steady = run(() => pace);
  assert.deepEqual(steady.log, ['start', 'escaped'], `a steady ${pace} m/s gets away`);
  assert.ok(steady.slide.state.closest < A.land, 'but it does gain');
  const tucked = run((t) => (t > 4 && t < 14 ? pace * 1.25 : pace));
  assert.deepEqual(tucked.log, ['start', 'escaped']);
  assert.ok(tucked.slide.state.closest > steady.slide.state.closest, 'a tuck buys metres');
  assert.ok(tucked.widest < A.leash + 25, 'and it is never left behind for good');
}
// Sliding to a stop, or a slow tumble, is the end of it
assert.deepEqual(run((t) => (t > 5 ? 3 : 30)).log, ['start', 'buried']);
// …unless the rider is high over the front as it goes by
{
  const over = run((t) => (t > 5 ? 3 : 30), { air: () => A.height + 1, seconds: 12 });
  assert.deepEqual(over.log, ['start']);
}
// The title's demo rider never sets one off
assert.deepEqual(run(() => 30, { active: false, seconds: 20 }).log, []);
// One already ridden past is not waiting for whoever restarts below it
{
  const below = run(() => 30, { z: first.z - 1, seconds: 15 });
  assert.deepEqual(below.log, []);
}
// And a restart above it arms it again
{
  const again = run((t) => (t > 5 ? 3 : 30));
  again.slide.reset(first.z + 30);
  assert.equal(again.slide.state.phase, 'idle');
  again.rider.pos.z = first.z - 1;
  again.rider.speed = 30;
  again.slide.update(DT, again.rider, true);
  assert.equal(again.slide.state.phase, 'falling');
}
console.log(`avalanche: ${found} slides in 80 blocks; steady rides escape, stops do not`);
