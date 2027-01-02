/* Flies the hill without drawing it: a hill of the right shape, a speed at the
   table that a flying hill has, and jumps that land where they should.
   Run: node fun/alpenjump/tests/flight-check.mjs [-v] */
import assert from 'node:assert/strict';
import { createJump, setSize, SIZES, hillY, hillSlope, hillMark, xAtMark, inrunAt, INRUN, HILL } from '../js/model.js';

const loud = process.argv.includes('-v');
const DT = 1 / 120;

/* pilot(jump) returns the stick; pushAt is metres before the edge, openAt the height to stand up at. */
function fly({ pushAt = 1.2, pilot = 'steady', openAt = 2.2, wind = 1, seed = 3, cross = 0 } = {}) {
  // The same jumper on a bigger hill is faster, so the same reactions take more room.
  const root = Math.sqrt(HILL.scale);
  if (pushAt !== null) pushAt *= root;
  if (openAt !== null) openAt *= root;
  const jump = createJump();
  jump.reset(wind, seed, { cross });
  jump.act();
  let top = 0, steps = 0, wide = 0;
  while (jump.phase !== 'done' && steps++ < 120 * 90) {
    if (jump.phase === 'inrun' && pushAt !== null && jump.d <= pushAt) jump.act();
    let stick = { x: 0, y: 0 };
    if (jump.phase === 'flight') {
      if (pilot === 'steady') stick = { x: Math.max(-1, Math.min(1, -jump.tilt * 3 - jump.tiltRate * 1.2)), y: Math.max(-1, Math.min(1, (jump.best - jump.lean) * 3 - jump.leanRate * 1.2)) };
      if (pilot === 'forward') stick = { x: 0, y: 1 };
      if (pilot === 'eager' && jump.air < 0.8) stick = { x: 0, y: 1 };
      else if (pilot === 'eager') stick = { x: Math.sign(-jump.tilt * 3 - jump.tiltRate * 1.2), y: Math.sign((jump.best - jump.lean) * 3 - jump.leanRate * 1.2) };
      // Leaning into a side wind: a little roll against the drift, as a jumper holds it.
      if (pilot === 'into') { const want = Math.max(-0.4, Math.min(0.4, -jump.pos[2] * 0.08 - jump.vel[2] * 0.25)); stick = { x: Math.max(-1, Math.min(1, (want - jump.tilt) * 3 - jump.tiltRate * 1.2)), y: Math.max(-1, Math.min(1, (jump.best - jump.lean) * 3 - jump.leanRate * 1.2)) }; }
      top = Math.max(top, jump.height);
      wide = Math.max(wide, Math.abs(jump.pos[2]));
      if (openAt !== null && jump.air > 1 && jump.height < openAt) jump.act();
    }
    jump.step(DT, stick);
  }
  return { ...jump.result, top, wide, phase: jump.phase, time: jump.time, rest: jump.pos[0] };
}

for (const [name, s] of Object.entries(SIZES)) {
  setSize(s);
  const root = Math.sqrt(s);
  const jump0 = createJump(); jump0.reset(1, 3); jump0.act();
  const kx = xAtMark(HILL.k), hx = xAtMark(HILL.hs);
  if (loud) {
    console.log('inrun top', inrunAt(INRUN.gate), 'K at x', kx.toFixed(1), 'y', hillY(kx).toFixed(1), 'slope', (hillSlope(kx) * 57.3).toFixed(1));
    console.log('HS at x', hx.toFixed(1), 'y', hillY(hx).toFixed(1), 'flat y', hillY(520 * s).toFixed(1), 'mark at 520', hillMark(520 * s).toFixed(0));
  }
  assert.ok(Math.abs(hillY(kx) / kx + 0.56) < 0.07, `h/n at K ${(-hillY(kx) / kx).toFixed(2)}`);

  const good = fly();
  if (loud) console.log('good', good);
  assert.ok(good.takeoff * 3.6 > 98 * root && good.takeoff * 3.6 < 108 * root, `speed at the table ${(good.takeoff * 3.6).toFixed(1)} km/h`);
  assert.ok(!good.fell && good.telemark, 'a well flown jump is stood');
  assert.ok(good.metres > 0.85 * HILL.hs && good.metres < 1.02 * HILL.hs, `a well flown jump goes ${good.metres} m`);
  assert.ok(good.top > 2.5 * s && good.top < 9 * s, `and rides ${good.top.toFixed(1)} m above the hill`);

  const limp = fly({ pushAt: null, pilot: 'none', seed: 8 });
  if (loud) console.log('hands off', limp);
  assert.ok(limp.metres < good.metres - 40 * s, `hands off goes ${limp.metres} m`);

  // Someone new holds the key down for most of a second, then rows back and forth with whole presses.
  const eager = fly({ pilot: 'eager' });
  if (loud) console.log('eager', eager);
  assert.ok(!eager.fell && eager.metres > 0.4 * HILL.hs, `a heavy hand still flies: ${eager.metres} m`);

  const greedy = fly({ pilot: 'forward' });
  if (loud) console.log('over the tips', greedy);
  assert.ok(greedy.fell, 'diving over the tips ends in a fall');

  const late = fly({ openAt: null });
  if (loud) console.log('never stood up', late);
  assert.ok(late.fell, 'landing flat out is a fall');

  // Wind: a head wind carries and is paid for in points, a tail wind drops and is paid back.
  const mean = (wind) => { let sum = 0; for (let seed = 0; seed < 8; seed++) sum += fly({ wind, seed }).metres / 8; return sum; };
  const calm = mean(0), head = mean(2), tail = mean(-1);
  if (loud) console.log('wind: calm', calm, 'head 2', head, 'tail 1', tail);
  assert.ok(head > calm + 4 * s && head < calm + 30 * s, `2 m/s in the face carries ${(head - calm).toFixed(1)} m`);
  assert.ok(tail < calm - 2 * s, `1 m/s from behind costs ${(calm - tail).toFixed(1)} m`);
  assert.ok(fly({ wind: 2 }).windPoints < 0 && fly({ wind: -1 }).windPoints > 0, 'wind is paid for in points');
  assert.equal(good.judges.length, 5);
  assert.ok(Math.abs(good.style * 3 - good.judges.reduce((a, b) => a + b) + Math.max(...good.judges) + Math.min(...good.judges)) < 1e-9, 'the highest and lowest marks are struck');
  // A side wind pushes a jumper who ignores it across the hill, and one who leans into it much less.
  const blown = fly({ cross: 1.5 }), held = fly({ cross: 1.5, pilot: 'into' });
  if (loud) console.log('side wind: ignored', blown.wide.toFixed(1), 'leaned into', held.wide.toFixed(1));
  assert.ok(blown.wide > 2.5 && held.wide < blown.wide * 0.8 && !held.fell, `a side wind drifts ${blown.wide.toFixed(1)} m, ${held.wide.toFixed(1)} m held`);
  assert.ok(good.rest < HILL.end - 20 * s, `a stood jump stops at ${good.rest.toFixed(0)} of ${HILL.end.toFixed(0)} m`);

  let far = 0, falls = 0;
  for (let seed = 0; seed < 20; seed++) {
    const r = fly({ seed, wind: 2.2, pushAt: 1 + (seed % 5) * 0.4 });
    far = Math.max(far, r.metres); falls += r.fell;
    if (loud) console.log('seed', seed, r.metres, r.fell ? 'fell' : r.telemark ? 'telemark' : 'stood', 'hit', r.hit.toFixed(1), 'style', r.style, 'air', r.air.toFixed(1));
  }
  assert.ok(far < 1.09 * HILL.hs, `nobody flies ${far} m onto the flat`);
  assert.ok(falls < 6, `${falls} of 20 steady jumps fell`);
  console.log(`flight-check ok: ${name} HS ${HILL.hs}, ${good.metres} m at ${(good.takeoff * 3.6).toFixed(0)} km/h, ${good.air.toFixed(1)} s in the air, a push ${jump0.toPush().toFixed(1)} s from the bar`);
}
