// Run with: node tests/riding-check.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { Rider, trickName, speedCeiling, CLEAN, SKETCHY, BAIL } from '../js/rider.js';
import { RIDER } from '../js/config.js';
import { BOARDS } from '../js/goals.js';
import { createInput } from '../js/input.js';
import { createChaseCamera } from '../js/camera.js';
import { heightAt, guideAt, getTerrainMaterialAt, nearestCenter, corridorHalfAt, beyondLipAt } from '../js/terrain.js';
import { getWorldSeed, setWorldSeed } from '../js/noise.js';

const dt = 1 / 120;
const TAU = Math.PI * 2;
const neutral = { turn: 0, tuck: false, brake: false, jump: false, trickGrab: false, trickFlip: false };
const flat = { height: () => 0, canStall: () => false };
const rider = (world = flat) => new Rider(THREE, world);
const close = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-8, `${message}: ${a} / ${b}`);

// A charged jump receives its configured impulse exactly, not another fixed
// impulse from the visual suspension reset. Taps retain a gentler launch.
for (const ticks of [1, 60]) {
  const r = rider();
  for (let i = 0; i < ticks; i++) r.step(dt, { ...neutral, jump: true });
  const expected = RIDER.popMin + (RIDER.popMax - RIDER.popMin) * r.charge;
  r.step(dt, neutral);
  assert.equal(r.state, 'air');
  close(r.vel.y, expected, 'charge determines pop');
}

// A held charge survives an automatic lip and can be released slightly late.
const late = rider();
late.charging = true;
late.charge = 0.6;
late.takeOff(0, late.UP);
let perfectPops = 0;
late.on('perfectPop', () => perfectPops++);
late.step(dt, neutral);
close(late.vel.y, (RIDER.popMin + (RIDER.popMax - RIDER.popMin) * 0.6)
  * RIDER.lipBonus - RIDER.gravity * dt, 'late pop impulse');
late.step(dt, { ...neutral, jump: true });
const beforeRepeat = late.vel.y;
late.step(dt, neutral);
close(late.vel.y, beforeRepeat - RIDER.gravity * dt, 'no double jump');
assert.equal(perfectPops, 1);

// The production takeoff feedback follows the deliberate pop, even while
// travelling downwards in world space. Keep the real listeners coupled to
// real launches so a sound-only mock cannot hide missing physics metadata.
{
  const source = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const section = (from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert(start >= 0 && end > start, 'locate production takeoff listener');
    return source.slice(start, end);
  };
  const listeners = new vm.Script([
    section("rider.on('launch',", '\n/* The lip pop,'),
    section("rider.on('perfectPop',", "\nrider.on('fall',"),
  ].join('\n'));
  const feedback = (r, mode = 'playing') => {
    const calls = [], jumps = [], pulses = [], launches = [];
    let perfect = 0;
    listeners.runInNewContext({
      rider: r, game: { mode }, goal() {},
      audio: {
        jump(power) { jumps.push(power); calls.push('jump'); },
        perfectPop() { perfect++; calls.push('perfect'); },
      },
      input: { rumble(...args) { pulses.push(args); calls.push('pulse'); } },
      hud: { clearBanner() { calls.push('clear'); }, beginFlight() { calls.push('flight'); },
        banner(name) { calls.push(name); } },
    });
    r.on('launch', vy => launches.push({ vy, pop: r.airPop, lip: r.lipPop }));
    return { calls, jumps, pulses, launches, get perfect() { return perfect; } };
  };
  const charged = (world, ticks, z = 0, x = 0) => {
    const r = rider(world); r.reset(z, x);
    r.vel.set(0, 0, -1).projectOnPlane(r.normal).setLength(26);
    const f = feedback(r);
    for (let i = 0; i < ticks; i++) r.step(dt, { ...neutral, jump: true });
    assert.equal(r.state, 'ride', 'the charge finishes before leaving the snow');
    r.step(dt, neutral);
    assert.equal(r.state, 'air');
    assert.equal(f.launches.length, 1, 'one release produces one launch');
    assert.equal(f.jumps.length, 1, 'a deliberate departure produces one pop sound');
    assert.deepEqual(f.pulses, [[0.18, 0, 70]], 'and one takeoff pulse');
    assert(f.launches[0].pop > 0, 'the impulse is available inside the launch listener');
    assert.deepEqual(f.calls, ['jump', 'pulse', 'flight'], 'takeoff hands unread results to the flight after feedback');
    return { r, f };
  };
  const seed = getWorldSeed();
  try {
    setWorldSeed('alpen-check');
    const world = { height: heightAt, surfaceAt: getTerrainMaterialAt, canStall: () => false };
    for (const z of [-250, -450, -800]) {
      const powers = [];
      for (const ticks of [1, 54]) {
        const { r, f } = charged(world, ticks, z, guideAt(z));
        assert(f.launches[0].vy < 0, 'the real downhill jump is descending in world space');
        close(f.jumps[0], f.launches[0].pop / 12, 'downhill takeoff strength follows the legs');
        powers.push(f.jumps[0]);
        let clearance = 0;
        for (let i = 0; i < 240 && r.state === 'air'; i++) {
          clearance = Math.max(clearance, r.pos.y - heightAt(r.pos.x, r.pos.z));
          r.step(dt, neutral);
        }
        assert(clearance > (ticks === 1 ? .2 : .9), 'tap and full charge genuinely clear the snow');
        assert.equal(r.state, 'ride', 'the flight returns to ordinary riding');
        assert.equal(f.jumps.length, 1, 'flight and touchdown do not replay takeoff');
      }
      assert(powers[1] > powers[0] * 1.8, 'a full pop keeps stronger feedback than a tap');
    }
  } finally { setWorldSeed(seed); }

  for (const grade of [0, -.3]) {
    const { f } = charged({ height: (x, z) => z * grade, canStall: () => false }, 54);
    close(f.jumps[0], Math.min(1, f.launches[0].vy / 12),
      'flat and uphill full pops keep their established feedback strength');
  }
  // Real tangent departures on either side of the old natural-hop threshold.
  for (const vy of [-4, .5, 3.49, 3.51, 8, 18]) {
    const r = rider({ height: (x, z) => -z * vy / 20, canStall: () => false });
    r.vel.set(0, vy, -20);
    const f = feedback(r);
    r.takeOff(0, r.normal);
    close(f.launches[0].vy, vy, 'natural takeoff preserves its tangent');
    assert.equal(f.launches[0].pop, 0);
    assert.equal(f.jumps.length, vy > 3.5 ? 1 : 0, 'passive rollers retain the natural-hop threshold');
    assert.equal(f.pulses.length, f.jumps.length);
    if (f.jumps.length) close(f.jumps[0], Math.min(1, vy / 12), 'strong natural departures retain their capped strength');
  }

  // Demo terrain can launch naturally, but the title/help never owns the
  // player's takeoff cues. Banner cleanup still belongs to every departure.
  for (const mode of ['attract', 'paused']) for (const natural of [true, false]) {
    const r = rider(natural ? { height: (x, z) => -z * .4, canStall: () => false } : flat);
    const f = feedback(r, mode);
    if (natural) { r.vel.set(0, 8, -20); r.takeOff(0, r.normal); }
    else {
      for (let i = 0; i < 54; i++) r.step(dt, { ...neutral, jump: true });
      r.step(dt, neutral);
    }
    assert.equal(r.state, 'air'); assert.equal(f.launches.length, 1);
    assert(natural ? f.launches[0].vy > 3.5 : f.launches[0].pop > 0,
      'the real departure would qualify for playing-mode feedback');
    assert.deepEqual(f.jumps, [], mode + ': departures produce no player sound');
    assert.deepEqual(f.pulses, [], mode + ': departures produce no player vibration');
    assert.deepEqual(f.calls, ['clear'], mode + ': departure still retires the previous banner');
  }

  const lip = () => {
    const height = (x, z) => z > -8 ? z * .27 : -8 * .27 + (z + 8) * .7;
    const r = rider({ height, canStall: () => false });
    r.vel.set(0, -18 * .26, -18 * .965);
    return { r, f: feedback(r) };
  };
  const delayed = lip();
  let ticks = 0;
  while (delayed.r.grounded && ticks < 240) {
    delayed.r.step(dt, { ...neutral, jump: true }); ticks++;
  }
  assert.equal(delayed.r.state, 'air');
  assert.equal(delayed.f.launches[0].pop, 0, 'the held charge leaves a natural lip unspent');
  assert.equal(delayed.f.jumps.length, 0, 'a quiet natural departure remains quiet');
  delayed.r.step(dt, neutral);
  assert(delayed.r.airPop > RIDER.popMax, 'late release receives the real lip impulse');
  assert.equal(delayed.f.launches.length, 1, 'late pop does not emit another launch');
  assert.equal(delayed.f.jumps.length, 0, 'late release does not duplicate takeoff sound');
  assert.equal(delayed.f.perfect, 1);
  assert.deepEqual(delayed.f.calls, ['flight', 'PERFECT POP', 'perfect', 'pulse']);

  const timely = lip();
  for (let i = 0; i < ticks - 1; i++) timely.r.step(dt, { ...neutral, jump: true });
  assert.equal(timely.r.state, 'ride');
  timely.r.step(dt, neutral);
  assert(timely.f.launches[0].lip && timely.f.launches[0].pop > RIDER.popMax,
    'a release on the departure step carries the lip impulse into launch');
  assert.equal(timely.f.jumps.length, 1); assert.equal(timely.f.perfect, 1);
  assert.deepEqual(timely.f.calls, ['jump', 'pulse', 'flight', 'PERFECT POP', 'perfect', 'pulse'],
    'on-lip confirmation follows the flight handoff and each cue fires once');
}

// Tucking preserves more momentum but cannot accelerate a rider in midair;
// vertical position remains the exact constant-gravity trajectory.
for (const tuck of [false, true]) {
  const r = rider();
  r.pos.y = 100;
  r.vel.set(0, 10, -20);
  r.state = 'air'; r.grounded = false;
  for (let i = 0; i < 60; i++) r.step(dt, { ...neutral, tuck });
  close(r.pos.y, 100 + 10 * 0.5 - 0.5 * RIDER.gravity * 0.25, 'ballistic position');
  close(r.vel.y, 10 - RIDER.gravity * 0.5, 'constant gravity');
  assert.ok(Math.abs(r.vel.z) < 20, 'air input cannot add propulsion');
}

// Leaving the snow takes away its friction and nothing else: an upright body
// meets the same air in flight as it did on the ground a moment ago.
{
  const r = rider({ height: () => -1000, canStall: () => false });
  r.pos.y = 0; r.vel.set(0, 0, -37);
  r.state = 'air'; r.grounded = false;
  r.step(dt, neutral);
  const speed = Math.hypot(37, RIDER.gravity * dt);
  close(-r.vel.z, 37 / (1 + RIDER.drag * speed * dt), 'flight pays the ground aero drag');
}

// The air a rider on the snow pushes through is moving: a headwind costs
// speed, a tailwind spares some, and neither moves a rider who is standing.
{
  const run = (windZ, speed = 25) => {
    const r = rider({ height: () => 0, canStall: () => false, windX: 0, windZ });
    r.vel.set(0, 0, -speed);
    for (let i = 0; i < 240; i++) r.step(dt, neutral);
    return r.speed;
  };
  const calm = run(0);
  assert.ok(run(12) < calm - 0.5, `a headwind slows the glide (${run(12)} / ${calm})`);
  assert.ok(run(-12) > calm + 0.3 && run(-12) < 25, `a tailwind spares drag and adds nothing (${run(-12)} / ${calm})`);
  // Both skate off on the rider's own foot; the gale adds only the drag it spares.
  assert.ok(run(-40, 0) - run(0, 0) < 0.1, 'a gale from behind does not push a standing rider');
}

// The tuck's floor is the hill's to give. Out of the wind everywhere, but
// nothing pushes on the flat or up a climb; down a pitch it still pulls ahead.
{
  const run = (grade, tuck) => {
    const r = rider({ height: (x, z) => z * grade, canStall: () => false });
    r.vel.set(0, 0, -20); r.flowDrive = 1;
    for (let i = 0; i < 120; i++) r.step(dt, { ...neutral, tuck });
    return r.speed;
  };
  assert.ok(run(-0.2, true) < 15, `W cannot drive a rider up a climb (${run(-0.2, true)})`);
  assert.ok(run(0, true) < 20, `W cannot drive a rider along the flat (${run(0, true)})`);
  assert.ok(run(0.3, true) > run(0.3, false) + 2, 'W still pays on a descent');
}

// An ollie pushes off the board; it cannot shove the run back up the hill.
{
  const grade = 0.36;
  const s = Math.atan(grade);
  const r = rider({ height: (x, z) => z * grade, canStall: () => false });
  r.vel.set(0, -25 * Math.sin(s), -25 * Math.cos(s));
  for (let i = 0; i < 54; i++) r.step(dt, { ...neutral, jump: true });
  const down = new THREE.Vector3(0, -Math.sin(s), -Math.cos(s));
  const before = r.vel.dot(down);
  r.step(dt, neutral);
  assert.equal(r.state, 'air');
  assert.ok(r.vel.dot(down) > before - 0.1,
    `a pop keeps the run along the slope (${before.toFixed(2)} → ${r.vel.dot(down).toFixed(2)})`);
}

// The board flies at its own attitude: it leaves parallel to the snow it was
// riding and comes down matched to the slope it lands on — not level, and not
// still at the takeoff's angle — so the touchdown has nothing to snap.
{
  const h = (x, z) => (z > -8 ? z * 0.27 : -8 * 0.27 + (z + 8) * 0.7);
  const r = rider({ height: h, canStall: () => false });
  r.vel.set(0, -25 * 0.26, -25 * 0.965);
  let leaving = null;
  let landing = null;
  let levelest = Infinity;
  const takeoffUp = new THREE.Vector3();
  r.on('launch', () => { leaving = r.airUp.angleTo(r.normal); takeoffUp.copy(r.airUp); });
  r.on('land', (summary) => { landing = summary; });
  for (let i = 0; i < 600 && !landing; i++) {
    r.step(dt, neutral);
    if (r.state === 'air') levelest = Math.min(levelest, r.airUp.angleTo(r.UP));
  }
  assert.ok(landing && landing.judged, 'the pitch break throws a real flight');
  assert.ok(leaving < 0.02, 'the board leaves parallel to the snow');
  assert.ok(takeoffUp.angleTo(r.normal) > 0.12, 'and lands on a steeper slope');
  assert.ok(levelest > 0.35, `the board never flies level over a pitch (${levelest})`);
  assert.ok(landing.tilt < 0.035, `the board meets the landing slope (${landing.tilt})`);
}

// Squaring a board that came down across its travel is a skid, and a skid
// scrubs: the further off it lands, the more of the run it costs.
{
  const land = (off) => {
    const r = rider();
    r.pos.y = 0.05; r.vel.set(0, -3, -20);
    r.state = 'air'; r.grounded = false; r.airTime = 0.8;
    r.yaw = off; r.spinAccum = off;
    for (let i = 0; i < 20 && r.state === 'air'; i++) r.step(dt, { ...neutral, turnIntent: 0.5 });
    return { speed: r.speed, verdict: r.landing?.verdict };
  };
  const square = land(0.09);
  const skewed = land(0.7);
  assert.equal(square.verdict, CLEAN);
  assert.equal(skewed.verdict, CLEAN);
  assert.ok(square.speed > 19.8, `a square landing keeps its run (${square.speed})`);
  assert.ok(skewed.speed < square.speed * 0.93, `a skewed one skids off speed (${skewed.speed})`);
}

// A trick is named and paid by the stance it LEFT the snow in. A regular 180
// necessarily lands switch; it used to be announced — and paid ×1.5 — as a
// "SWITCH + FRONTSIDE 180", while a genuine switch take-off landed regular
// and was paid nothing for it.
{
  const r = rider({ height: (x, z) => z * 0.36, canStall: () => false });
  r.grace = 0; r.vel.set(0, -8, -22);
  const landings = [];
  r.on('land', (s) => landings.push(s));
  const ollieSpin = (spinFor) => {
    const input = { ...neutral };
    for (let i = 0; i < 180; i++) r.step(dt, input);
    input.jump = true;
    for (let t = 0; t < RIDER.chargeTime; t += dt) r.step(dt, input);
    input.jump = false;
    for (let i = 0; i < 24 && r.grounded; i++) r.step(dt, input);
    for (let t = 0; t < 4 && !r.grounded; t += dt) {
      input.turn = t < spinFor ? 1 : 0;
      r.step(dt, input);
    }
    return landings.at(-1);
  };
  const regular = ollieSpin(0.55);
  assert.equal(regular.halfTurns, 1);
  assert.equal(regular.switchStance, false, 'a regular take-off is not a switch trick');
  assert.equal(regular.landedSwitch, true, 'even though a 180 comes down switch');
  assert.equal(trickName(regular, regular.verdict), 'FRONTSIDE 180');
  assert.equal(r.switchStance, true, 'the next carve rides the landed stance');
  const fromSwitch = ollieSpin(0.55);
  assert.equal(fromSwitch.switchStance, true, 'a switch take-off is paid as switch');
  assert.equal(fromSwitch.landedSwitch, false);
  assert.equal(trickName(fromSwitch, fromSwitch.verdict), 'SWITCH FRONTSIDE 180',
    'SWITCH prefixes the trick rather than being joined to it like a grab');
}

// The surface's speed ceiling is a plough on the snow, never a clamp in the
// air. It used to rescale an airborne rider to the ceiling of whatever they
// were flying over — a 40 m/s jump off the piste lost 10 m/s over powder —
// and on the snow it snapped the speed back in one step, silently.
{
  const powder = { rock: 0, groomed: 0, ice: 0, powder: 1 };
  const powderCap = speedCeiling(0, powder);
  const flier = rider({ height: () => -1000, surfaceAt: () => powder, canStall: () => false });
  flier.pos.y = 0; flier.vel.set(0, 6, -40);
  flier.state = 'air'; flier.grounded = false;
  let dragOnly = 40;
  for (let i = 0; i < 60; i++) {
    flier.step(dt, neutral);
    const v = Math.hypot(dragOnly, flier.vel.y);
    dragOnly /= 1 + RIDER.drag * RIDER.airDrag * v * dt;
  }
  const flying = Math.hypot(flier.vel.x, flier.vel.z);
  assert.ok(Math.abs(flying - dragOnly) < 0.05 && flying > powderCap + 5,
    `nothing but the air slows a flight over powder (${flying.toFixed(2)} vs ${dragOnly.toFixed(2)})`);

  const plough = rider({ height: (x, z) => z * 0.3, surfaceAt: () => powder, canStall: () => false });
  plough.grace = 0; plough.vel.set(0, -45 * 0.287, -45 * 0.958);
  plough.step(dt, neutral);
  assert.ok(plough.speed > 44, `the snow ploughs the excess off, it does not snap it (${plough.speed})`);
  assert.ok(plough.scrub > 3 && plough.slide >= plough.scrub,
    'the plough throws snow: it is booked into the slide the spray and sound read');
  for (let i = 0; i < 119; i++) plough.step(dt, neutral);
  assert.ok(plough.speed < powderCap + 2.5 && plough.speed > powderCap - 1,
    `…and a second later the board is down to the powder's pace (${plough.speed.toFixed(2)} / ${powderCap})`);
  const piste = rider({ height: (x, z) => z * 0.3, canStall: () => false });
  piste.grace = 0; piste.vel.set(0, -45 * 0.287, -45 * 0.958);
  piste.step(dt, neutral);
  assert.equal(piste.scrub, 0, 'under the ceiling nothing is shed');
}

// The lip is readable while it matters. Holding a charge towards a pitch
// break lights `lipAhead` a few tenths early (never on the open pitch), then
// `lipReady` for the release window itself — which, off a real edge, is the
// launch step and the late sixth of a second after it. Releasing while lit
// is the lip pop, and `perfectPop` fires after `launch`, so the launch's
// banner clear cannot eat the callout it is meant to trigger.
{
  const h = (x, z) => (z > -8 ? z * 0.27 : -8 * 0.27 + (z + 8) * 0.7);
  const r = rider({ height: h, canStall: () => false });
  r.vel.set(0, -18 * 0.26, -18 * 0.965);
  const order = [];
  r.on('launch', () => order.push('launch'));
  r.on('perfectPop', () => order.push('perfectPop'));
  let aheadAt = null;
  let earlyCue = false;
  for (let i = 0; i < 240 && !r.lipReady; i++) {
    r.step(dt, { ...neutral, jump: true });
    if (r.pos.z > -2 && (r.lipAhead || r.lipReady)) earlyCue = true;
    if (r.lipAhead && aheadAt === null) aheadAt = r.pos.z;
  }
  assert.equal(earlyCue, false, 'an open pitch six metres short of the break is not a lip');
  assert.ok(aheadAt !== null && aheadAt > -7.5,
    `the lip is announced before it arrives (${aheadAt})`);
  assert.ok(r.lipReady, 'and lit when it does');
  assert(!r.pumpReady, 'a live lip release cannot also promise a grounded pump');
  r.step(dt, neutral);
  assert.equal(r.state, 'air');
  assert.equal(r.lipPop, true, 'releasing while lit is the lip pop');
  assert.deepEqual(order, ['launch', 'perfectPop'], 'the callout follows the launch that clears the band');
}

// A verdict carries its reason, for the banner: what went wrong, and which
// way — a rotation stopped short is not a rotation carried past.
{
  const touchdown = ({ vy = -3, spin = 0, flip = 0, grab = false, pop = 0 }) => {
    const r = rider();
    r.pos.y = 0.05; r.vel.set(0, vy, -20);
    r.state = 'air'; r.grounded = false; r.airTime = 0.8;
    r.airPop = pop;
    r.yaw = r.spinAccum = spin;
    r.flip = r.flipAccum = flip;
    let reason = null;
    r.on('fall', (cause, into, why) => { reason = why; });
    for (let i = 0; i < 20 && r.state === 'air'; i++) {
      r.step(dt, { ...neutral, turnIntent: 0.5, trickGrab: grab });
    }
    return r.landing ? { verdict: r.landing.verdict, reason: r.landing.reason }
      : { verdict: BAIL, reason };
  };
  assert.deepEqual(touchdown({ vy: -40 }), { verdict: BAIL, reason: 'HARD LANDING' });
  assert.deepEqual(touchdown({ flip: -Math.PI }), { verdict: BAIL, reason: 'UPSIDE DOWN' });
  assert.deepEqual(touchdown({ flip: -(TAU - 1.5) }), { verdict: BAIL, reason: 'UNDER-ROTATED' });
  assert.deepEqual(touchdown({ spin: 2.0 }), { verdict: SKETCHY, reason: 'UNDER-ROTATED' });
  assert.deepEqual(touchdown({ spin: 4.3 }), { verdict: SKETCHY, reason: 'OVER-ROTATED' });
  assert.deepEqual(touchdown({ grab: true }), { verdict: SKETCHY, reason: 'GRAB HELD' });
  assert.deepEqual(touchdown({}), { verdict: CLEAN, reason: '' });
  /* Braced for the air they popped: the same 20 m/s into the snow is heavy
     off a roll-over and clean after a full pop, the raised line stops short
     of the bail so a too-fast popped air is still heavy, and past the bail
     line no pop saves it. */
  assert.deepEqual(touchdown({ vy: -20 }), { verdict: SKETCHY, reason: 'HEAVY LANDING' });
  assert.deepEqual(touchdown({ vy: -20, pop: RIDER.popMax }), { verdict: CLEAN, reason: '' });
  const topPop = RIDER.popMax * RIDER.lipBonus;
  assert.deepEqual(touchdown({ vy: -(RIDER.hardImpact - RIDER.bracedMargin + 1.5), pop: topPop }),
    { verdict: SKETCHY, reason: 'HEAVY LANDING' });
  assert.deepEqual(touchdown({ vy: -(RIDER.hardImpact + 2), pop: topPop }),
    { verdict: BAIL, reason: 'HARD LANDING' });
}

// A tree can interrupt a flip before normal landing bookkeeping clears it.
// Recovery must preserve that visible attitude at rise entry, then finish
// upright instead of carrying live flip pitch into ordinary riding forever.
{
  const samePitch = (a, b, label) => {
    close(Math.sin(a), Math.sin(b), label + ' (sine)');
    close(Math.cos(a), Math.cos(b), label + ' (cosine)');
  };
  const crashed = (angle, height = 3) => {
    const r = rider();
    r.pos.set(0, height, 0); r.vel.set(0, -2, -20);
    r.state = 'air'; r.grounded = false; r.airTime = .8;
    r.flip = angle; r.flipVel = 4; r.flipAccum = angle;
    assert.equal(r.strike(0, 1, 1), 'fall', 'the fixture is a real airborne obstacle wipeout');
    samePitch(r.flip + r.flipGlide, angle, 'the impact keeps the interrupted visible flip');
    return r;
  };
  const recover = (r, timeout) => {
    let rises = 0;
    r.on('rise', () => rises++);
    for (let i = 0; r.state === 'fall' && i < Math.ceil((RIDER.fallMax + 1) / dt); i++) {
      const before = r.flip + r.flipGlide;
      r.step(dt, neutral);
      if (r.state === 'rise') samePitch(r.flip + r.flipGlide, before, 'rise preserves orientation modulo full turns');
    }
    assert.equal(r.state, 'rise', 'the physical tumble reaches recovery');
    assert.equal(rises, 1, 'recovery emits its transition once');
    assert.equal(r.fallElapsed > RIDER.fallMax, timeout, 'the intended natural or timeout path recovered');
    assert.equal(r.flip, 0, 'recovery retires the interrupted live flip');
    assert.equal(r.flipVel, 0, 'recovery retires the interrupted flip velocity');
    assert(Math.abs(r.flipGlide) <= Math.PI, 'only the nearest visual rotation remains');
    for (let i = 0; r.state === 'rise' && i < Math.ceil((RIDER.riseTime + 1) / dt); i++) r.step(dt, neutral);
    assert.equal(r.state, 'ride', 'getting up finishes normally');
    assert.equal(r.grounded, true);
    for (let i = 0; i < 120; i++) r.step(dt, neutral);
    assert.equal(r.flip + r.flipGlide, 0, 'ordinary riding settles fully upright');
    assert.equal(r.flipVel, 0, 'ordinary riding has no leftover flip velocity');
    return r;
  };
  let nextJump;
  for (const angle of [Math.PI, 0, Math.PI / 2, -Math.PI / 2, -Math.PI,
    3 * TAU + Math.PI / 2, -3 * TAU - Math.PI / 2, 4 * TAU + .3, -4 * TAU - .3]) {
    const r = recover(crashed(angle), false);
    if (angle === Math.PI) nextJump = r;
  }
  // The body stays airborne beyond the maximum tumble duration, so this
  // reaches the real timeout branch without changing its timer or velocity.
  recover(crashed(-3 * TAU - Math.PI, 1000), true);

  // Keep a nonzero visual residual at the handoff itself. fallStep is the
  // production recovery integrator; calling it directly isolates the transfer
  // from step's ordinary visual drain, which the runs above already exercise.
  for (const [angle, glide] of [[Math.PI / 2, .4], [-Math.PI / 2, -.4], [4 * TAU + 2.9, .6]]) {
    const r = crashed(angle);
    r.fallElapsed = RIDER.fallMax;
    r.flipGlide = glide;
    const before = r.flip + r.flipGlide;
    r.fallStep(dt);
    assert.equal(r.state, 'rise');
    samePitch(r.flip + r.flipGlide, before, 'rise keeps an existing visual glide in the same orientation');
    assert.equal(r.flip, 0);
    assert.equal(r.flipVel, 0);
    assert(Math.abs(r.flipGlide) <= Math.PI, 'existing glide also takes the short path upright');
  }

  // A later ordinary jump must start with a clean trick ledger and respond
  // only to new flip input, rather than resurrecting the interrupted one.
  for (let i = 0; i < 60; i++) nextJump.step(dt, { ...neutral, jump: true });
  nextJump.step(dt, neutral);
  assert.equal(nextJump.state, 'air', 'the recovered rider can jump again');
  for (let i = 0; i < 12; i++) nextJump.step(dt, neutral);
  assert.equal(nextJump.flip, 0, 'a neutral later flight does not rotate');
  assert.equal(nextJump.flipVel, 0);
  assert.equal(nextJump.flipAccum, 0, 'the new trick ledger contains no old rotation');
  for (let i = 0; i < 6; i++) nextJump.step(dt, { ...neutral, trickFlip: true });
  assert(nextJump.flip < 0 && nextJump.flipVel < 0, 'fresh backflip input still controls the later jump');
}

// The snow types. The corduroy is the grippiest carving snow on the hill —
// powder used to out-turn it by a third — deep snow bogs a slow board down
// rather than holding it, and a loaded edge on ice chatters.
{
  const snow = {
    groomed: { rock: 0, groomed: 1, ice: 0, powder: 0 },
    powder: { rock: 0, groomed: 0, ice: 0, powder: 1 },
    ice: { rock: 0, groomed: 0, ice: 1, powder: 0 },
  };
  const carve = (mat, v) => {
    const r = rider({ height: () => 0, surfaceAt: () => mat, canStall: () => false });
    r.grace = 0; r.vel.set(0, 0, -v);
    const input = { ...neutral, turn: 1 };
    let chatter = 0;
    for (let i = 0; i < 48; i++) r.step(dt, input);
    const from = Math.atan2(r.vel.x, -r.vel.z);
    for (let i = 0; i < 36; i++) { r.step(dt, input); chatter = Math.max(chatter, r.chatter); }
    return { rate: (Math.atan2(r.vel.x, -r.vel.z) - from) / (36 * dt), chatter };
  };
  for (const v of [20, 28]) {
    const groomed = carve(snow.groomed, v).rate;
    const powder = carve(snow.powder, v).rate;
    assert.ok(groomed > powder * 1.08,
      `the corduroy out-carves powder at ${v} m/s (${groomed.toFixed(2)} vs ${powder.toFixed(2)} rad/s)`);
  }
  assert.ok(carve(snow.ice, 25).chatter > 0.5, 'a loaded edge on ice chatters');
  assert.equal(carve(snow.groomed, 25).chatter, 0, 'the corduroy does not');
  const glide = (mat) => {
    const r = rider({ height: (x, z) => z * 0.2, surfaceAt: () => mat, canStall: () => false });
    r.grace = 0; r.vel.set(0, -1, -5);
    for (let i = 0; i < 240; i++) r.step(dt, neutral);
    return r.speed;
  };
  assert.ok(glide(snow.powder) < glide(snow.groomed) - 3,
    `deep snow bogs a slow board down (${glide(snow.powder).toFixed(1)} vs ${glide(snow.groomed).toFixed(1)} m/s)`);
}

const buffered = rider();
buffered.pos.y = 0.05; buffered.vel.set(0, -5, -10);
buffered.state = 'air'; buffered.grounded = false; buffered.airTime = 0.6;
buffered.charging = true; buffered.charge = 0.8;
let launches = 0;
buffered.on('launch', () => launches++);
for (let i = 0; i < 5; i++) buffered.step(dt, neutral);
assert.equal(launches, 1, 'release immediately before landing buffers one pop');
assert.equal(buffered.state, 'air');

const stale = rider();
stale.pos.y = 10; stale.vel.set(0, -2, -10);
stale.state = 'air'; stale.grounded = false; stale.airTime = 0.6;
stale.charging = true; stale.charge = 0.8;
let staleLaunches = 0;
stale.on('launch', () => staleLaunches++);
for (let i = 0; i < 180; i++) stale.step(dt, neutral);
assert.equal(staleLaunches, 0, 'old airborne release expires before touchdown');

for (const [flip, expected] of [[5.2, CLEAN], [Math.PI, BAIL]]) {
  const r = rider();
  r.pos.y = 0.7; r.vel.set(0, -3, -10);
  r.state = 'air'; r.grounded = false; r.airTime = 0.7;
  r.flip = flip; r.flipAccum = flip;
  for (let i = 0; i < 120 && r.state === 'air'; i++) r.step(dt, neutral);
  assert.equal(expected === BAIL ? r.state : r.landing?.verdict,
    expected === BAIL ? 'fall' : CLEAN, 'assist finishes only an almost-complete flip');
}
// A lip is taken whole from any angle and wherever the last step before it
// happens to land: no approach may find it a wall.
for (const angle of [0, 0.15, 0.4, 0.7]) {
  for (let start = 0; start < 0.3; start += 0.02) {
    const r = rider({ canStall: () => false, height: (x, z) => (z > 0 && z < 8 ? 1.75 * (1 - z / 8) ** 2 : 0) });
    r.reset(9 + start, 0);
    r.heading.set(-Math.sin(angle), 0, -Math.cos(angle));
    r.vel.set(-Math.sin(angle) * 22, 0, -Math.cos(angle) * 22);
    let jolt = 0;
    while (r.pos.z > -1 && r.state === 'ride') {
      const before = r.vel.length();
      r.step(dt, neutral);
      jolt = Math.max(jolt, before - r.vel.length());
    }
    assert.equal(r.state, 'air', 'the lip lets go');
    assert.ok(jolt < 2, `a lip met at ${angle} rad from ${start.toFixed(2)} m is no wall: ${jolt} m/s lost in a step`);
  }
}

const slope = rider({ height: (x, z) => z * 0.8 });
slope.pos.y += 1; slope.vel.set(0, -6, -20);
slope.state = 'air'; slope.grounded = false; slope.airTime = 0.8; slope.yaw = 0.4;
slope.step(dt, neutral);
close(slope.yaw, 0.4, 'no early landing assist while the downhill surface recedes');

// Exercise browser input with native EventTarget; no DOM or test framework.
class Target extends EventTarget {
  dataset = { key: 'jump' };
  classList = { toggle() {}, remove() {} };
  setPointerCapture() {}
  querySelectorAll() { return [this]; }
}
const windowTarget = new Target();
globalThis.window = windowTarget;
let pads = [];
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads }, configurable: true });
function send(target, type, values = {}) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, values);
  target.dispatchEvent(event);
}

// A shallow real compression used to consume the charge even when its pump
// was too small to apply. Replay ordinary keys on seeded snow: no injected
// bend, velocity, charge or airborne state can create the boundary for us.
{
  const savedSeed = getWorldSeed();
  const hill = { height: heightAt, surfaceAt: getTerrainMaterialAt,
    canStall: (x, z) => Math.abs(x - nearestCenter(x, z)) > corridorHalfAt(z),
    beyond: beyondLipAt, grip: 1, surfaceDrag: 1 };
  function releaseOnRoller(release, duration) {
    const r = rider(hill); r.reset(-600, guideAt(-600));
    const target = new Target(), controls = createInput(target), held = new Set();
    const launches = [], pumps = [], lands = [];
    r.on('launch', () => launches.push({ pop: r.airPop, lip: r.lipPop }));
    r.on('pump', drive => pumps.push(drive));
    r.on('land', summary => lands.push(summary));
    let steering = 0, peak = 0, before, after;
    const snapshot = () => ({ state: r.state, charge: r.charge, charging: r.charging,
      buffer: r._jumpBuffer, bend: r.bend, sprung: r.sprung, lip: r.lipPop, lipReady: r.lipReady,
      lipAhead: r.lipAhead, pumpReady: r.pumpReady, velocity: r.vel.toArray() });
    try {
      for (let frame = 0; frame < release + 90; frame++) {
        const error = Math.atan2(guideAt(r.pos.z - 25) - r.pos.x, 25)
          - Math.atan2(r.vel.x, -r.vel.z);
        const zone = steering === 0 ? .055 : .02;
        steering = r.state === 'ride' && Math.abs(error) > zone ? Math.sign(error) : 0;
        const wanted = new Set([
          ...(frame >= release - duration && frame < release ? ['Space'] : []),
          ...(steering < 0 ? ['KeyA'] : steering > 0 ? ['KeyD'] : []),
        ]);
        for (const code of new Set([...held, ...wanted])) {
          if (held.has(code) === wanted.has(code)) continue;
          send(target, wanted.has(code) ? 'keydown' : 'keyup', { code });
          if (wanted.has(code)) held.add(code); else held.delete(code);
        }
        controls.update(1 / 60);
        for (let step = 0; step < 2; step++) {
          if (frame === release && step === 0) before = snapshot();
          r.step(dt, controls.state); controls.stepped();
          if (frame === release && step === 0) after = snapshot();
        }
        if (frame >= release) peak = Math.max(peak, r.pos.y - heightAt(r.pos.x, r.pos.z));
        assert.notEqual(r.state, 'fall', 'the ordinary roller route stays controlled');
      }
    } finally { controls.dispose(); }
    return { before, after, launches, pumps, lands, peak };
  }
  try {
    setWorldSeed('ALPEN01');
    for (const duration of [6, 30]) { // a 100 ms tap and a full half-second hold
      const weak = releaseOnRoller(839, duration);
      assert(weak.after.bend > RIDER.pumpFrom && weak.after.bend < RIDER.pumpFrom + .01,
        'real snow puts the release just inside the compression branch');
      assert(!weak.before.pumpReady,
        'compression that cannot apply meaningful speed does not promise a pump');
      assert.equal(weak.after.state, 'air', 'an unapplied pump must honor the released jump');
      assert.equal(weak.launches.length, 1, 'the release launches once');
      assert.deepEqual(weak.pumps, [], 'a weak pump cannot also pay speed');
      close(weak.launches[0].pop, (RIDER.popMin + (RIDER.popMax - RIDER.popMin) * weak.before.charge)
        * (1 + RIDER.popLoad * weak.after.sprung), 'the fallback keeps the actual held charge');
      assert.equal(weak.launches[0].lip, false, 'ordinary compression does not earn a lip bonus');
      assert.equal(weak.after.charge, 0); assert.equal(weak.after.charging, false);
      assert(!weak.after.pumpReady, 'the airborne release clears pump guidance');
      assert.equal(weak.after.buffer, 0, 'the spent release cannot queue another launch');
      assert(weak.peak > (duration === 6 ? .3 : .9), 'the requested tap/full jump clears the snow');
      assert.equal(weak.lands.length, 1); assert.equal(weak.lands[0].verdict, CLEAN);

      const normal = releaseOnRoller(840, duration);
      assert(!normal.before.pumpReady, 'ordinary charged hops retain flight guidance');
      assert(normal.after.bend < RIDER.pumpFrom, 'one frame later is outside the pump branch');
      assert.equal(normal.launches.length, 1);
      assert(Math.abs(normal.launches[0].pop - weak.launches[0].pop) < .05, 'the neighboring release keeps the same pop');
      assert.deepEqual(normal.pumps, []);
      assert(Math.abs(normal.peak - weak.peak) < .02, 'the narrow load boundary does not swallow jump height');
    }
    const untouched = releaseOnRoller(784, 0);
    assert(!untouched.before.pumpReady, 'compression alone cannot offer an uncharged pump');
    const tapped = releaseOnRoller(784, 6);
    assert(!tapped.before.pumpReady); assert.deepEqual(tapped.pumps, []);
    assert.equal(tapped.after.state, 'air', 'a tap has too little in it to pump with, and hops');
    {
      const pumped = releaseOnRoller(784, 30);
      assert.equal(pumped.before.pumpReady, true, 'the held charge exposes its accepted speed release');
      assert.equal(pumped.before.lipReady, false); assert.equal(pumped.before.lipAhead, false);
      assert(pumped.after.bend > RIDER.pumpFrom + .2, 'the stronger compression is also real terrain');
      assert.deepEqual(pumped.launches, [], 'an accepted pump spends the release on speed');
      assert.equal(pumped.pumps.length, 1); assert(pumped.pumps[0] > .5);
      assert.equal(pumped.after.charge, 0); assert.equal(pumped.after.charging, false);
      assert(!pumped.after.pumpReady, 'spending the charge retires pump guidance');
      assert.equal(pumped.after.buffer, 0); assert.equal(pumped.after.lip, false);
      const v = pumped.after.velocity, ordinary = untouched.after.velocity;
      close(Math.hypot(v[0] - ordinary[0], v[2] - ordinary[2]), pumped.pumps[0],
        'the reported pump is the speed actually added along the snow');
      close(v[1], ordinary[1], 'the pump does not add a vertical pop');
      assert.equal(pumped.peak, 0, 'the pump stays on the snow');
    }
    // Readiness reports the completed step, as the lip cue does. The next
    // release still reads its own terrain, even when a roller ends between frames.
    const leaving = releaseOnRoller(787, 30);
    assert.equal(leaving.before.pumpReady, true, 'the last held step still has useful compression');
    assert(!leaving.after.pumpReady);
    assert.equal(leaving.after.state, 'air', 'crossing the threshold cannot latch the prior pump');
    assert.deepEqual(leaving.pumps, []);
    assert.equal(leaving.launches.length, 1);
    close(leaving.launches[0].pop, RIDER.popMax * (1 + RIDER.popLoad * leaving.after.sprung),
      'the next step honors the full-charge hop');
    const unpressed = releaseOnRoller(839, 0);
    assert.deepEqual(unpressed.launches, []); assert.deepEqual(unpressed.pumps, []);
    assert.equal(unpressed.peak, 0, 'crossing the weak compression alone does not invent a jump');
  } finally { setWorldSeed(savedSeed); }
}

for (const touch of [false, true]) {
  const target = new Target();
  const input = createInput(target);
  if (touch) input.bindTouch(target);
  send(target, touch ? 'pointerdown' : 'keydown', { code: 'Space', pointerId: 1 });
  input.update(1 / 240); // A rendered frame that did not step physics.
  send(target, touch ? 'pointerup' : 'keyup', { code: 'Space', pointerId: 1 });
  input.update(1 / 240);
  assert.equal(input.state.jump, true, 'quick tap survives zero-step render frames');
  input.stepped();
  assert.equal(input.state.jump, false, 'next physics tick sees release, even in the same frame');
  input.stepped(); input.update(1 / 240);
  assert.equal(input.state.jump, false, 'tap does not replay');
  send(target, touch ? 'pointerdown' : 'keydown', { code: 'Space', pointerId: 1 });
  input.calm();
  assert.equal(input.state.anyPressed, false, 'pause consumes a pending input edge rather than immediately resuming');
  send(target, touch ? 'pointerup' : 'keyup', { code: 'Space', pointerId: 1 });
  input.update(dt);
  assert.equal(input.state.jump, false, 'a release during pause does not become a fresh buffered tap');
  input.dispose();
}
pads = [{ axes: [0.8], buttons: [] }];
const gamepad = createInput(new Target());
gamepad.update(0.2);
assert.ok(gamepad.state.turn > 0.3, 'a previously connected pad works without another connection event');
gamepad.clear(); gamepad.update(0.2);
assert.equal(gamepad.state.turn, 0, 'blur suppresses held controller input until neutral');
gamepad.dispose();

// Keyboard and controller may take over one continuous charge in either direction.
{
  const pad = { axes: [0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
  pads = [pad];
  const target = new Target();
  let cancelled = 0;
  const input = createInput(target, { cancelJump: () => cancelled++ });
  pad.buttons[0].pressed = true; input.update(dt); input.stepped();
  send(target, 'keydown', { code: 'Space' });
  pad.buttons[0].pressed = false; input.update(dt); input.stepped();
  assert.equal(input.state.jump, true, 'keyboard preserves a sampled pad charge');
  send(target, 'keyup', { code: 'Space' }); input.update(dt);
  assert.equal(input.state.jump, false);
  send(target, 'keydown', { code: 'Space' }); input.update(dt); input.stepped();
  pad.buttons[0].pressed = true; input.update(dt);
  send(target, 'keyup', { code: 'Space' }); input.update(dt); input.stepped();
  assert.equal(input.state.jump, true, 'pad preserves a sampled keyboard charge');
  pad.buttons[0].pressed = false; input.update(dt);
  assert.equal(input.state.jump, false);
  pad.buttons[0].pressed = true; input.update(dt); input.stepped();
  const before = cancelled; input.clear();
  assert.equal(cancelled, before + 1, 'pad-only focus loss cancels once');
  input.update(dt); assert.equal(input.state.jump, false);
  input.dispose(); pads = [];
}

// A release is player intent even while the ground steering ramp is still
// unwinding. Feed the actual input state into a nearly completed 360: the
// old double smoothing kept spinning through the remaining landing window.
pads = [];
const releaseTarget = new Target();
const released = createInput(releaseTarget);
send(releaseTarget, 'keydown', { code: 'KeyD' });
released.update(dt);
assert.ok(released.state.turn > 0 && released.state.turn < 0.1, 'ground steering still eases in');
assert.equal(released.state.turnIntent, 1);
for (let i = 0; i < 120; i++) released.update(dt);
send(releaseTarget, 'keyup', { code: 'KeyD' });
released.update(dt);
assert.ok(released.state.turn > 0.8, 'ground steering still eases out');
assert.equal(released.state.turnIntent, 0, 'air rotation sees release immediately');
const finishing = rider();
const remaining = 0.28;
finishing.pos.y = 3 * remaining + 0.5 * RIDER.gravity * remaining ** 2;
finishing.vel.set(0, -3, -15);
finishing.state = 'air'; finishing.grounded = false; finishing.airTime = 1.5;
finishing.yaw = finishing.spinAccum = 6.5;
finishing.spinVel = 5;
for (let i = 0; i < 80 && finishing.state === 'air'; i++) {
  released.update(dt);
  finishing.step(dt, released.state);
  released.stepped();
}
assert.equal(finishing.landing?.verdict, CLEAN, 'releasing before touchdown completes a clean landing');
assert.equal(finishing.landing?.halfTurns, 2, 'the intended 360 remains a 360');
released.dispose();
const committed = rider();
committed.pos.y = 0.4; committed.vel.set(0, -5, -15);
committed.state = 'air'; committed.grounded = false; committed.airTime = 1;
committed.yaw = 0.8;
committed.step(dt, { ...neutral, turnIntent: 0.5 });
close(committed.yaw, 0.8 + committed.spinVel * dt, 'landing help never fights a held stick');

// Menu edges and focus-loss suppression must work without any physics steps.
// The main-loop pause/resume integration is also exercised in the browser.
let menuEdges = 0;
const menuPad = { axes: [0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
pads = [menuPad];
const menuInput = createInput(new Target(), { key: e => {
  assert.equal(e.code, 'Escape');
  menuEdges++;
  if (menuEdges % 2 === 1) menuInput.calm(); // The production pause callback.
} });
menuPad.buttons[0].pressed = menuPad.buttons[9].pressed = true;
for (let i = 0; i < 60; i++) menuInput.update(dt);
assert.equal(menuEdges, 1, 'holding Start pauses only once');
assert.equal(menuInput.state.anyPressed, false, 'Start wins over simultaneous A without resuming immediately');
menuPad.buttons[0].pressed = menuPad.buttons[9].pressed = false;
menuInput.update(dt);
assert.equal(menuInput.state.jump, false, 'releasing A after a menu pause cannot queue a surprise jump');
menuPad.buttons[9].pressed = true;
for (let i = 0; i < 60; i++) menuInput.update(dt);
assert.equal(menuEdges, 2, 'a fresh Start press resumes only once');
menuPad.buttons[0].pressed = true;
menuInput.clear();
for (let i = 0; i < 60; i++) menuInput.update(dt);
assert.equal(menuEdges, 2, 'focus loss suppresses a held Start until neutral');
assert.equal(menuInput.state.jump, false, 'focus loss still suppresses a held jump');
assert.equal(menuInput.state.anyPressed, false);
menuPad.buttons[0].pressed = menuPad.buttons[9].pressed = false;
menuInput.update(dt);
menuPad.buttons[0].pressed = true;
menuInput.update(dt);
assert.equal(menuInput.state.anyPressed, true, 'a fresh A press can resume after neutral');
menuInput.state.anyPressed = false;
for (let i = 0; i < 20; i++) menuInput.update(dt);
assert.equal(menuInput.state.anyPressed, false, 'held A does not repeat the resume edge');
menuPad.buttons[0].pressed = false;
menuPad.axes[0] = 0.1;
menuInput.update(dt);
assert.equal(menuInput.state.turnIntent, 0, 'stick intent keeps the existing dead zone');
menuPad.axes[0] = 0.8;
menuInput.update(dt);
assert.ok(menuInput.state.turnIntent > 0 && menuInput.state.turnIntent < 0.8,
  'stick intent remains analog after dead-zone rescaling');
menuInput.dispose();

// Triggers are analogue and the rider's brake is a pressure: a half squeeze
// asks for about half of it, keys and d-pad buttons for all of it. Back is
// the pad's R — one restart per press — and a phone without a pad buzzes.
{
  const pad = { axes: [0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
  pads = [pad];
  const keys = [];
  const analog = createInput(new Target(), { key: (e) => keys.push(e.code) });
  pad.buttons[6].value = 0.5;
  pad.buttons[7].value = 1; pad.buttons[7].pressed = true;
  analog.update(dt);
  assert.equal(analog.state.brake, true);
  assert.ok(Math.abs(analog.state.brakeAmount - 0.44 / 0.94) < 1e-9, `LT passes its travel (${analog.state.brakeAmount})`);
  assert.equal(analog.state.tuckAmount, 1);
  const r = rider({ height: (x, z) => z * 0.3, canStall: () => false });
  r.vel.set(0, -6, -20);
  for (let i = 0; i < 90; i++) r.step(dt, { ...neutral, brake: true, brakeAmount: analog.state.brakeAmount });
  assert.ok(Math.abs(r.brake - analog.state.brakeAmount) < 0.02, `a half squeeze is half a speed check (${r.brake})`);
  pad.buttons[6].value = 0; pad.buttons[7].value = 0; pad.buttons[7].pressed = false;
  pad.buttons[8].pressed = true;
  for (let i = 0; i < 30; i++) analog.update(dt);
  assert.deepEqual(keys, ['KeyR'], 'holding Back restarts once');
  pad.buttons[8].pressed = false;
  analog.update(dt);
  analog.dispose();

  pads = [];
  const buzzes = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    getGamepads: () => pads, vibrate: (ms) => { buzzes.push(ms); return true; },
    userActivation: { hasBeenActive: true },
  } });
  const phone = createInput(new Target());
  phone.rumble(0.5, 0.2, 240);
  assert.equal(buzzes.length, 0, 'no touch pad bound: a laptop never buzzes');
  phone.bindTouch(new Target());
  phone.rumble(0.5, 0.2, 240);
  phone.rumble(0.1, 0.05, 90);
  assert.deepEqual(buzzes, [110], 'a touch device buzzes for strength, and skips the faint ones');
  phone.dispose();
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads }, configurable: true });
}

// Spinning the board must not orbit the chase view away from its landing.
const flying = rider();
flying.pos.y = 20; flying.vel.set(0, 0, -20);
flying.state = 'air'; flying.grounded = false; flying.airTime = 2;
const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2000);
const chase = createChaseCamera(THREE, camera);
for (let i = 0; i < 240; i++) chase.update(flying, 1 / 60, flat);
const original = camera.position.clone();
flying.yaw = Math.PI / 2;
for (let i = 0; i < 60; i++) chase.update(flying, 1 / 60, flat);
assert.ok(camera.position.distanceTo(original) < 0.02, 'camera tracks flight instead of board rotation');
assert.ok(camera.position.y >= flat.height(camera.position.x, camera.position.z) + 1.5);

// The frame keeps opening past the old 42 m/s stop — the whole top half of
// the flow range used to look exactly like 151 km/h — while the range
// everybody rides in follows the squared ramp to an eleven-degree opening.
{
  const settle = (v) => {
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2000);
    const view = createChaseCamera(THREE, cam);
    const r = rider();
    r.vel.set(0, 0, -v);
    for (let i = 0; i < 600; i++) view.update(r, 1 / 60, flat);
    return { fov: cam.fov, back: cam.position.distanceTo(r.pos) };
  };
  const slow = settle(20);
  assert.ok(Math.abs(slow.fov - (65 + 11 * (20 / 42) ** 2)) < 0.05, `20 m/s opens on the squared ramp (${slow.fov})`);
  const at = [42, 60, 96].map(settle);
  assert.ok(at[0].fov < at[1].fov && at[1].fov < at[2].fov, `the lens keeps opening (${at.map((s) => s.fov.toFixed(1))})`);
  assert.ok(at[0].back < at[1].back && at[1].back < at[2].back, 'and the boom keeps pulling back');
  assert.ok(at[2].fov < 81, 'without running away');
}
// A live OS comfort preference removes incidental movement while preserving
// the camera's actual job: keeping the rider, landing and terrain in view.
{
  const preference = { matches: false };
  let queries = 0;
  window.matchMedia = () => { queries++; return preference; };
  const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 2000);
  const view = createChaseCamera(THREE, cam);
  const r = rider();
  r.vel.set(0, 0, -96);
  r.roll = 0.5; r.carveLoad = 1; r.chatter = 1;
  r.compression = 0.5; r.tucking = true;
  r.normal.set(0.35, 0.93, 0.1).normalize();
  const settle = () => { for (let i = 0; i < 600; i++) view.update(r, 1 / 60, flat); };
  settle();
  assert.ok(cam.fov > 70, 'normal riding retains speed-responsive framing');
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
  assert.ok(Math.abs(right.y) > 0.01, 'normal riding retains its bank');

  // The camera was created before the preference changed.
  preference.matches = true;
  settle();
  assert.ok(Math.abs(cam.fov - 65) < 0.011, 'comfort settles to a stable lens at speed');
  right.set(1, 0, 0).applyQuaternion(cam.quaternion);
  assert.ok(Math.abs(right.y) < 1e-8, 'comfort levels the horizon');
  const position = cam.position.clone(), orientation = cam.quaternion.clone();
  const fov = cam.fov;
  view.kick(2); view.land(RIDER.hardImpact);
  for (let i = 0; i < 60; i++) {
    view.update(r, 1 / 60, flat);
    assert.ok(cam.position.distanceTo(position) < 1e-8, 'chatter and impacts do not shake a comfort camera');
    assert.ok(1 - Math.abs(cam.quaternion.dot(orientation)) < 1e-8, 'impacts do not roll the view');
    close(cam.fov, fov, 'a comfort landing has no lens punch');
  }
  assert.equal(view.shake, 0, 'ignored impacts are not stored for later');
  r.tucking = false; r.compression = 0;
  view.update(r, 1 / 60, flat);
  assert.ok(cam.position.distanceTo(position) < 1e-8, 'tuck and leg bob do not pump the comfort view');

  r.state = 'air'; r.grounded = false; r.airTime = 2; r.pos.y = 20;
  settle();
  assert.ok(cam.fov > 69.9, 'long-flight opening still reveals the landing');
  const flight = cam.position.clone();
  r.yaw = Math.PI / 2; settle();
  assert.ok(cam.position.distanceTo(flight) < 0.02, 'comfort tracks the flight rather than a spinning board');
  assert.ok(cam.position.y >= flat.height(cam.position.x, cam.position.z) + 1.5, 'comfort preserves ground clearance');
  assert.equal(queries, 1, 'the live preference is queried once, not allocated each frame');

  r.state = 'ride'; r.grounded = true; r.airTime = 0; r.pos.y = 0; r.yaw = 0;
  preference.matches = false; settle();
  assert.ok(cam.fov > 70, 'normal framing returns when the OS preference changes back');

  preference.matches = true;
  const portrait = new THREE.PerspectiveCamera(65, 390 / 844, 0.1, 2000);
  const portraitView = createChaseCamera(THREE, portrait);
  const quiet = rider(); quiet.vel.set(0, 0, -10);
  const trees = { ...flat, blocked: (x, z, radius) => z + radius >= 5 };
  for (let i = 0; i < 600; i++) portraitView.update(quiet, 1 / 60, trees);
  assert.ok(portrait.fov > 65 && portrait.fov <= 82, 'portrait collision framing can still widen the lens');
  portrait.updateMatrixWorld();
  const subject = quiet.pos.clone().add(new THREE.Vector3(0, 1, 0)).project(portrait);
  assert.ok(Math.abs(subject.x) < 1 && Math.abs(subject.y) < 1, 'the obstructed portrait view keeps the rider visible');
  assert.ok(portrait.position.y >= 1.5, 'portrait obstruction response preserves ground clearance');
  delete window.matchMedia;
}

// A slow hop still has a landing line. Real key presses used to make the
// camera orbit the spinning board, then pass over the rider on touchdown.
// Include the production drawn-yaw interpolation: a switch landing rewrites
// physics yaw and stance while its visible yaw is still settling.
{
  const source = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const from = source.indexOf('      const yawStep = trueYaw + rider.yawGlide - stepFromYaw;');
  const to = source.indexOf('      const flipStep', from);
  assert(from >= 0 && to > from, 'locate production camera yaw interpolation');
  const interpolateYaw = new Function('rider', 'trueYaw', 'stepFromYaw', 'stepAlpha', 'TAU',
    source.slice(from, to));
  const seed = getWorldSeed(), previousQuery = window.matchMedia, previousPads = pads;
  const preference = { matches: false };
  window.matchMedia = () => preference;
  pads = [];
  setWorldSeed('ALPEN01');
  const hill = {
    height: heightAt, surfaceAt: getTerrainMaterialAt,
    canStall: (x, z) => Math.abs(x - nearestCenter(x, z)) > corridorHalfAt(z),
    beyond: beyondLipAt,
  };

  function hop({ hz = 60, reduced = false, shoulder = false, vertical = false,
    moving = false, spin = true }) {
    preference.matches = reduced;
    const world = vertical ? flat : {
      ...hill,
      // A natural ALPEN01 wind sample; the outward shoulder pop, not an
      // injected reverse velocity, creates the nearly opposite departure.
      windX: shoulder ? .7746942382622937 : 0,
      windZ: shoulder ? .3916399061551735 : 0,
    };
    const r = rider(world), z = shoulder ? -800 : -100;
    if (!vertical) r.reset(z, guideAt(z) - (shoulder ? 67.5 : 0));
    const target = new Target(), controls = createInput(target);
    const key = (type, code) => send(target, type, { code });
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, .1, 2000);
    const view = createChaseCamera(THREE, cam);
    view.update(r, 0, world);
    const oldLens = vertical ? new THREE.PerspectiveCamera(65, 16 / 9, .1, 2000) : null;
    const oldView = oldLens ? createChaseCamera(THREE, oldLens) : null;
    if (oldView) oldView.update(r, 0, world);
    const priorQ = cam.quaternion.clone(), beforeStep = r.pos.clone();
    const truePos = new THREE.Vector3(), subject = new THREE.Vector3();
    const launches = [], landings = [], reseeded = [];
    let falls = 0, charge = false, released = false, lastStep = 0, drawnYaw = r.yaw;
    let peak = 0, minBack = Infinity, heldBearing = null, zeroFrames = 0, yawFrom = null;
    let lastAirYaw = 0, resetChecked = false;
    r.on('launch', () => {
      const horizontal = Math.hypot(r.vel.x, r.vel.z);
      const stance = r.yaw - (r.switchStance ? Math.PI : 0);
      launches.push({ horizontal, vertical: r.vel.y, yaw: r.yaw,
        headingDot: horizontal > 0 ? (Math.sin(stance) * r.vel.x - Math.cos(stance) * r.vel.z) / horizontal : 0 });
    });
    r.on('land', s => { landings.push(s); view.land(s.impact); });
    r.on('fall', () => falls++);
    if (!moving) key('keydown', 'KeyS');
    if (shoulder) key('keydown', 'KeyA');
    try {
      for (let frame = 0; frame < hz * 5; frame++) {
        const time = frame / hz;
        if (time + 1e-9 >= 2 && !charge) { key('keydown', 'Space'); charge = true; }
        if (time + 1e-9 >= 2.45 && !released) {
          key('keyup', 'Space');
          // Keeping S held through the vertical landing makes its zero-speed
          // tail meaningful: a deferred turn cannot hide behind a skate push.
          if (!vertical) key('keyup', 'KeyS');
          if (shoulder) key('keyup', 'KeyA');
          if (spin) key('keydown', 'KeyD');
          released = true;
        }
        controls.update(1 / hz);
        lastStep += 1 / hz;
        while (lastStep >= dt) {
          beforeStep.copy(r.pos);
          drawnYaw = r.yaw + r.yawGlide;
          r.step(dt, controls.state);
          controls.stepped();
          lastStep -= dt;
        }
        const trueYaw = r.yaw, alpha = Math.min(1, lastStep / dt);
        truePos.copy(r.pos);
        r.pos.copy(beforeStep).lerp(truePos, alpha);
        interpolateYaw(r, trueYaw, drawnYaw, alpha, TAU);

        if (vertical && r.state === 'air' && time >= 2.75 && !resetChecked) {
          resetChecked = true;
          for (const reset of [false, true]) {
            const lens = reset ? oldLens : new THREE.PerspectiveCamera(65, 16 / 9, .1, 2000);
            const chase = reset ? oldView : createChaseCamera(THREE, lens);
            if (reset) {
              assert(Math.abs(r.yaw) > 1, 'the reset replaces a different, pre-braking bearing');
              chase.reset();
            }
            chase.update(r, 0, world);
            const bearing = Math.atan2(r.pos.x - lens.position.x, lens.position.z - r.pos.z);
            close(bearing, r.yaw - (r.switchStance ? Math.PI : 0),
              'first/reset zero-dt airborne frame uses its own stance');
            reseeded.push({ lens, chase, bearing });
          }
        }
        view.update(r, 1 / hz, world);
        const rotation = priorQ.angleTo(cam.quaternion) * 180 / Math.PI;
        priorQ.copy(cam.quaternion);
        if (released) {
          peak = Math.max(peak, rotation);
          minBack = Math.min(minBack, Math.hypot(cam.position.x - r.pos.x, cam.position.z - r.pos.z));
        }
        assert(cam.position.y >= world.height(cam.position.x, cam.position.z) + 1.5 - 1e-8,
          'flight and landing keep the live lens above terrain');
        cam.updateMatrixWorld();
        subject.copy(r.pos); subject.y += 1;
        subject.project(cam);
        assert(Math.abs(subject.x) < 1 && Math.abs(subject.y) < 1, 'the rider stays in frame');
        for (const entry of reseeded) {
          entry.chase.update(r, 1 / hz, world);
          if (r.state === 'air') assert(Math.abs(
            Math.atan2(r.pos.x - entry.lens.position.x, entry.lens.position.z - r.pos.z)
              - entry.bearing) < (reduced ? 1e-8 : .001),
          'zero-speed flight holds a first/reset camera bearing apart from normal chatter');
        }
        if (vertical && r.state === 'air') {
          assert.equal(Math.hypot(r.vel.x, r.vel.z), 0, 'the real stopped hop is vertical');
          if (yawFrom === null) yawFrom = r.yaw;
          lastAirYaw = r.yaw;
          // Comfort removes chatter, so a fixed horizontal bearing can be
          // compared independently of jump pitch and the changing lens.
          if (reduced) {
            const bearing = Math.atan2(r.pos.x - cam.position.x, cam.position.z - r.pos.z);
            if (heldBearing === null) heldBearing = bearing;
            close(bearing, heldBearing, 'vertical flight does not follow landing-assist yaw');
          }
          zeroFrames++;
        }
        r.pos.copy(truePos); r.yaw = trueYaw;
      }
    } finally { controls.dispose(); }
    assert(launches.length > 0 && landings.length > 0 && falls === 0, 'the keys produce a landed hop, not a crash');
    if (vertical) {
      assert(resetChecked && zeroFrames > hz * .4, 'first/reset checks run inside a sustained vertical hop');
      assert(Math.abs(lastAirYaw - yawFrom) > .6, 'real landing assist changes yaw during the held camera bearing');
      assert.equal(r.speed, 0, 'held braking preserves the stationary landing tail');
    }
    return { peak, minBack, launch: launches[0], landings };
  }

  // A butter changes stance without changing course. At walking pace the
  // old board/velocity blend turned that stance change into a 69° camera
  // target jump; releasing Q while D remained held made the view turn 17°
  // in one frame. Reuse real input, terrain and drawn yaw from the hop check.
  function butter({ hz = 60, reduced = false, held = false, handoff = '', reset = false, aspect = 16 / 9 } = {}) {
    preference.matches = reduced;
    const r = rider(hill);
    r.reset(0, guideAt(0));
    const target = new Target(), controls = createInput(target);
    const key = (type, code) => send(target, type, { code });
    const cam = new THREE.PerspectiveCamera(65, aspect, .1, 2000);
    const view = createChaseCamera(THREE, cam);
    view.update(r, 0, hill);
    const priorQ = cam.quaternion.clone(), beforeStep = r.pos.clone(), truePos = r.pos.clone();
    const subject = new THREE.Vector3();
    let drawnYaw = r.yaw, lastStep = 0, peak = 0, minBack = Infinity;
    let slowFlips = 0, maxPress = 0, launches = 0, lands = 0, falls = 0, awards = 0;
    let decayFrames = 0, freshCam = null, freshView = null, resetFrames = 0;
    r.on('launch', () => launches++);
    r.on('land', s => { lands++; view.land(s.impact); });
    r.on('fall', () => falls++);
    r.on('butter', () => awards++);
    key('keydown', 'KeyQ'); key('keydown', 'KeyD');
    try {
      for (let frame = 0; frame < hz * 8; frame++) {
        if (frame === Math.round(4.2 * hz) && !held) {
          key('keyup', 'KeyQ');
          if (handoff) key('keydown', handoff === 'brake' ? 'KeyS' : 'Space');
          if (reset) {
            assert(r.press > .99, 'the reset interrupts a fully established press');
            key('keyup', 'KeyD'); controls.calm();
            r.reset(0, guideAt(0)); view.reset();
            beforeStep.copy(r.pos); drawnYaw = r.yaw;
            freshCam = new THREE.PerspectiveCamera(65, aspect, .1, 2000);
            freshView = createChaseCamera(THREE, freshCam);
            view.update(r, 0, hill); freshView.update(r, 0, hill);
            assert(cam.position.equals(freshCam.position) && cam.quaternion.equals(freshCam.quaternion),
              'reset during a butter immediately matches a fresh camera at zero dt');
            priorQ.copy(cam.quaternion);
          }
        }
        if (handoff === 'jump' && frame === Math.round(4.25 * hz)) key('keyup', 'Space');
        if (reset && frame === Math.round(5.2 * hz)) key('keydown', 'KeyD');
        if (reset && frame === Math.round(6.2 * hz)) {
          key('keyup', 'KeyD'); key('keydown', 'KeyA');
        }
        controls.update(1 / hz);
        const wasSwitch = r.switchStance;
        lastStep += 1 / hz;
        while (lastStep >= dt) {
          beforeStep.copy(r.pos); drawnYaw = r.yaw + r.yawGlide;
          r.step(dt, controls.state); controls.stepped(); lastStep -= dt;
        }
        maxPress = Math.max(maxPress, r.press);
        if (r.switchStance !== wasSwitch && r.press > .5 && Math.hypot(r.vel.x, r.vel.z) < 3.5) slowFlips++;
        if (frame / hz > 4.9 && r.press < .002) decayFrames++;
        const trueYaw = r.yaw;
        truePos.copy(r.pos);
        r.pos.copy(beforeStep).lerp(truePos, Math.min(1, lastStep / dt));
        interpolateYaw(r, trueYaw, drawnYaw, Math.min(1, lastStep / dt), TAU);
        view.update(r, 1 / hz, hill);
        peak = Math.max(peak, priorQ.angleTo(cam.quaternion) * 180 / Math.PI);
        priorQ.copy(cam.quaternion);
        minBack = Math.min(minBack, Math.hypot(cam.position.x - r.pos.x, cam.position.z - r.pos.z));
        assert(cam.position.y >= hill.height(cam.position.x, cam.position.z) + 1.5 - 1e-8,
          'the butter view retains live terrain clearance');
        cam.updateMatrixWorld();
        subject.copy(r.pos); subject.y += 1; subject.project(cam);
        assert(Math.abs(subject.x) < 1 && Math.abs(subject.y) < 1,
          'the butter view keeps the rider in its landscape or portrait frame');
        if (freshView) {
          freshView.update(r, 1 / hz, hill); resetFrames++;
          assert(cam.position.equals(freshCam.position) && cam.quaternion.equals(freshCam.quaternion)
            && cam.fov === freshCam.fov, 'the old press cannot affect subsequent ordinary ground steering');
        }
        r.pos.copy(truePos); r.yaw = trueYaw;
      }
    } finally { controls.dispose(); }
    assert(maxPress > .99 && slowFlips >= 2, 'real Q+D input changes stance repeatedly below 3.5 m/s');
    assert.equal(falls, 0, 'the camera regression stays controlled');
    if (handoff === 'jump') {
      assert.equal(launches, 1, 'the tap really hands the butter into a jump');
      assert.equal(lands, 1, 'the handoff includes the subsequent landing');
    } else {
      assert.equal(launches + lands, 0, 'the butter and brake traces remain grounded');
    }
    if (!held) assert(decayFrames > hz * 2, 'the trace covers the full press fade and ordinary steering after it');
    if (!held && !reset) assert.equal(awards, 1, 'releasing the real press finishes exactly one butter');
    if (reset) assert(resetFrames > hz * 3, 'the reset comparison covers subsequent neutral and both turn inputs');
    assert(peak < 180 / hz, `butter ${held ? 'hold' : handoff || 'release'} remains continuous at ${hz}Hz (${peak}°)`);
    assert(minBack > 6, `the butter camera retains room behind its subject (${minBack}m)`);
  }
  try {
    for (const hz of [60, 144]) for (const reduced of [false, true]) {
      const slow = hop({ hz, reduced });
      assert(slow.launch.horizontal < 1.5, 'braking, not a velocity override, produces the slow departure');
      assert(slow.peak < 360 / hz, `slow hop and landing remain continuous at ${hz}Hz (${slow.peak}°)`);
      assert(slow.minBack > 5.5, 'slow-hop framing never cuts through the rider');
      assert(slow.landings[0].landedSwitch, 'the regression includes the switch landing');
      const stopped = hop({ hz, reduced, vertical: true, spin: false });
      assert(stopped.peak < 360 / hz, 'zero-speed touchdown rejoins before its air blend expires');
      assert(stopped.minBack > 5.5, 'the vertical landing retains its boom');
    }
    for (const reduced of [false, true]) {
      // A controlled shoulder start exercises real terrain/pop opposition;
      // it is not an artificially reversed airborne velocity.
      for (const spin of [false, true]) {
        const outward = hop({ reduced, shoulder: true, spin });
        assert(outward.launch.horizontal < 1.5 && outward.launch.yaw < -1.5,
          'the shoulder departure retains its slow, outward-facing setup');
        assert(outward.launch.headingDot < -.99, 'the real pop is nearly opposite the stance heading');
        assert(outward.peak < 6, 'nearly opposite board/travel cannot collapse the camera bearing');
        assert(outward.minBack > 5.5, 'an outward pop never sends the boom through the rider');
      }
      const moving = hop({ reduced, moving: true });
      assert(moving.launch.horizontal > 20, 'omitting the brake preserves ordinary downhill speed');
      assert(moving.peak < 2 && moving.minBack > 7,
        `moving turns and hops keep their ordinary framing (${moving.peak}°, ${moving.minBack}m)`);
    }
    for (const hz of [60, 144]) for (const reduced of [false, true]) {
      butter({ hz, reduced, held: true });
      butter({ hz, reduced });
    }
    butter({ hz: 144, handoff: 'brake' }); // Comes to rest as the press fade expires.
    butter({ handoff: 'jump' });          // Takeoff clears press before air framing has opened.
    butter({ reduced: true, reset: true }); // No decorative shake phase in the fresh-camera comparison.
    butter({ aspect: 9 / 16 });          // The release also fits a phone's narrower frame.
  } finally {
    setWorldSeed(seed); pads = previousPads;
    if (previousQuery) window.matchMedia = previousQuery;
    else delete window.matchMedia;
  }
}

// Height is an outcome of the directional tangent and a modest leg impulse.
{
  const release = (speed, degrees, pop = 0, across = false) => {
    const angle = degrees * Math.PI / 180;
    const n = new THREE.Vector3(0, Math.cos(angle), Math.sin(angle));
    const r = rider({ height: () => -1000, canStall: () => false });
    r.pos.set(0, 0, 0); r.normal.copy(n);
    if (across) r.vel.set(speed, 0, 0);
    else r.vel.set(0, speed * Math.sin(angle), -speed * Math.cos(angle));
    r.takeOff(pop, n);
    const vy = r.vel.y, initialSpeed = r.vel.length();
    let apex = 0;
    const steps = Math.ceil((Math.max(0, vy) / RIDER.gravity + .1) / dt);
    for (let i = 0; i < steps; i++) { r.step(dt, neutral); apex = Math.max(apex, r.pos.y); }
    return { apex, vy, initialSpeed };
  };
  const sweep = [];
  for (const speed of [12, 24, 36]) for (const angle of [0, 12, 24]) {
    const natural = release(speed, angle);
    close(natural.initialSpeed, speed, 'the ramp adds no kinetic energy');
    close(natural.vy, speed * Math.sin(angle * Math.PI / 180), 'actual takeoff angle determines vertical velocity');
    const expected = Math.max(0, natural.vy) ** 2 / (2 * RIDER.gravity);
    assert.ok(Math.abs(natural.apex - expected) < .001, 'measured apex follows the constant-gravity arc');
    const charged = release(speed, angle, RIDER.popMax);
    sweep.push({ speed, angle, natural: +natural.apex.toFixed(3), charged: +charged.apex.toFixed(3) });
  }
  close(release(24, 24, 0, true).vy, 0, 'crossing a slope is not riding up its lip');
  for (const speed of [12, 24, 36]) {
    const heights = sweep.filter(row => row.speed === speed);
    assert.ok(heights[0].charged < heights[1].charged && heights[1].charged < heights[2].charged,
      'steeper directional takeoff angles make higher jumps');
  }
  for (const angle of [12, 24]) {
    const heights = sweep.filter(row => row.angle === angle);
    assert.ok(heights[0].charged < heights[1].charged && heights[1].charged < heights[2].charged,
      'greater speed makes a higher jump at the same takeoff angle');
  }
  const ollie = ticks => {
    const r = rider(); r.vel.set(0, 0, -24);
    for (let i = 0; i < ticks; i++) r.step(dt, { ...neutral, jump: true });
    r.step(dt, neutral);
    let apex = r.pos.y;
    for (let i = 0; i < 240 && !r.grounded; i++) { r.step(dt, neutral); apex = Math.max(apex, r.pos.y); }
    return apex;
  };
  const tap = ollie(1), full = ollie(Math.ceil(RIDER.chargeTime / dt));
  assert.ok(full >= .5 && full <= 1.5, 'full flat ollie stays modest and readable (' + full + 'm)');
  assert.ok(tap >= .12 && tap < full * .5, 'a tap stays visibly smaller (' + tap + 'm)');
  assert.ok(release(24, 0, RIDER.popMax * RIDER.lipBonus).apex <= 1.5,
    'lip timing cannot turn the legs alone into a giant launch');
  console.log('Jump height sweep (metres): ' + JSON.stringify({ tap, full, sweep }));
}

console.log('Riding checks passed: charged/late/buffered pops, production takeoff feedback, directional jump height, ballistic air, air drag, hill-paid tuck, pop direction, flight attitude, landing skid, trick stance, surface ceiling, lip cues, landing reasons, upright wipeout recovery, snow types, landing assist, input taps/pads, release intent, controller menus, analog triggers and vibration, camera framing at speed, and live motion comfort.');

/* Every board keeps the promise printed under it: the same slope, the same
   hands, and only the board different. */
{
  const slope = (surf) => ({ height: (x, z) => z * 0.34, canStall: () => false, surfaceAt: () => surf });
  const PISTE = { rock: 0, groomed: 1, ice: 0, powder: 0 };
  const DEEP = { rock: 0, groomed: 0, ice: 0, powder: 1 };
  const on = (id, surf) => {
    const r = rider(slope(surf));
    r.ride(BOARDS.find((b) => b.id === id));
    r.reset(0, 0);
    return r;
  };
  const flatOut = (id, surf) => {
    const r = on(id, surf);
    for (let i = 0; i < 40 / dt; i++) r.step(dt, neutral);
    return r.speed;
  };
  const leap = (id) => {
    const r = on(id, PISTE);
    for (let i = 0; i < 90; i++) r.step(dt, { ...neutral, jump: true });
    const before = r.vel.y;
    r.step(dt, neutral);
    const pop = r.vel.y - before;
    for (let i = 0; i < 60; i++) r.step(dt, { ...neutral, turn: 1, turnIntent: 1 });
    return { pop, spin: Math.abs(r.spinAccum) };
  };
  // How far across the hill a held edge has carried after a second and a half
  const carve = (id) => {
    const r = on(id, PISTE);
    for (let i = 0; i < 5 / dt; i++) r.step(dt, neutral);
    for (let i = 0; i < 1.5 / dt; i++) r.step(dt, { ...neutral, turn: 1, turnIntent: 1 });
    return Math.abs(r.pos.x);
  };
  const numbers = Object.fromEntries(BOARDS.map(({ id }) => [id, {
    piste: flatOut(id, PISTE), deep: flatOut(id, DEEP), ...leap(id), across: carve(id),
  }]));
  const { all, carver, powder, park } = numbers;
  assert.ok(carver.piste > all.piste * 1.02 && carver.across > all.across * 1.04, 'the carver runs and bites on the piste');
  assert.ok(carver.deep < all.deep * 0.96, 'and bogs down in powder');
  assert.ok(powder.deep > all.deep * 1.15 && powder.across < all.across * 0.97, 'the powder board floats, and is loose on the piste');
  assert.ok(park.pop > all.pop * 1.1 && park.spin > all.spin * 1.15 && park.piste < all.piste, 'the park board pops and spins, and is slower');
assert.deepEqual(on('all', PISTE).board.sink + on('all', PISTE).board.grip, 2);
  console.log('Boards: ' + JSON.stringify(numbers, (k, v) => (typeof v === 'number' ? +v.toFixed(1) : v)));
}

/* --- what the shape of the hill and the snow on it do ------------------- */
{
  const SLOPE = 0.3; // 17° down
  const snow = (kind) => () => ({ groomed: 0, powder: 0, ice: 0, rock: 0, [kind]: 1 });
  const hill = (height, kind = 'groomed') => ({ height, canStall: () => false, surfaceAt: snow(kind) });
  const at = (world, speed) => {
    const r = rider(world);
    r.reset(0, 0);
    r.vel.set(0, 0, -1).projectOnPlane(r.normal).setLength(speed);
    return r;
  };
  const past = (world, speed, end, input = () => neutral) => {
    const r = at(world, speed);
    let height = 0;
    for (let i = 0; i < 30 / dt && r.pos.z > end; i++) {
      r.step(dt, input(r));
      height = Math.max(height, r.pos.y - world.height(r.pos.x, r.pos.z));
    }
    assert.notEqual(r.state, 'fall', 'the shape is ridden, not crashed');
    return { speed: r.speed, height };
  };
  const hump = (z, from, length, rise) => {
    const u = (from - z) / length;
    return u > 0 && u < 1 ? rise / 2 * (1 - Math.cos(u * TAU)) : 0;
  };

  // A rounded bump costs no speed worth naming, and throws a fast rider
  // further than a slow one.
  const plain = hill((x, z) => z * SLOPE);
  const roller = hill((x, z) => z * SLOPE + hump(z, -40, 26, 2.2));
  const thrown = [15, 25, 40].map((speed) => {
    const over = past(roller, speed, -110);
    assert.ok(over.speed > past(plain, speed, -110).speed * 0.95, `a roller at ${speed} m/s keeps the run`);
    return over.height;
  });
  assert.ok(thrown[0] > 0.2 && thrown[1] > thrown[0] * 1.4 && thrown[2] > thrown[1] * 1.4,
    'a crest throws by speed: ' + thrown.map((h) => h.toFixed(2)));

  // A line of dips is free to coast and pays a rider who pushes through them.
  const dips = hill((x, z) => z * 0.12 + (z < -20 ? 0.6 * (Math.cos((z + 20) / 24 * TAU) - 1) : 0));
  const end = -20 - 24 * 5;
  const smooth = past(hill((x, z) => z * 0.12), 20, end).speed;
  const coasted = past(dips, 20, end).speed;
  const pumped = past(dips, 20, end, (r) => ({ ...neutral, jump: ((-20 - r.pos.z) / 24 + 1) % 1 < 0.5 })).speed;
  assert.ok(coasted > smooth * 0.92, `dips do not brake: ${coasted} / ${smooth}`);
  assert.ok(pumped > coasted + 3, `pumping pays: ${pumped} / ${coasted}`);

  // Legs loaded by the ground they just came through push harder.
  const pop = (sprung) => {
    const r = rider();
    for (let i = 0; i < 60; i++) r.step(dt, { ...neutral, jump: true });
    r.sprung = sprung;
    r.step(dt, neutral);
    return r.vel.y;
  };
  assert.ok(pop(1) > pop(0) * 1.1, 'a loaded jump goes higher');

  // The edge gives back part of what the turn took, and never more.
  {
    const turned = at(flat, 25);
    const straight = at(flat, 25);
    let back = 0;
    for (let i = 0; i < 2.5 / dt; i++) {
      const turn = i < 1 / dt ? 1 : 0;
      const before = turned.speed;
      turned.step(dt, { ...neutral, turn, turnIntent: turn });
      straight.step(dt, neutral);
      back = Math.max(back, turned.speed - before);
      assert.ok(turned.speed <= straight.speed + 1e-6, 'a turn is never faster than no turn');
    }
    assert.ok(back > 0, 'the board springs out of a turn');
  }

  // The same arrival, on each snow
  const arrive = (kind, into, { along = 20, tuck = false, skew = 0, popped = true } = {}) => {
    const r = at(hill(() => 0, kind), along);
    r.takeOff(0, r.UP);
    r.airPop = popped ? 1 : 0;
    r.pos.y = 0.01;
    r.vel.set(0, -into, -along);
    r.yaw += skew;
    r.spinAccum = skew;
    r.tuckAmount = tuck ? 1 : 0;
    let result = null;
    r.on('land', (s) => { result = s; });
    for (let i = 0; i < 30 && r.state === 'air'; i++) r.step(dt, { ...neutral, tuck });
    return { state: r.state, verdict: result?.verdict, reason: r.fallReason, speed: r.speed };
  };
  assert.deepEqual(['powder', 'groomed', 'ice'].map((kind) => arrive(kind, 30).state), ['ride', 'ride', 'fall'],
    'ice breaks a landing that packed snow holds');
  assert.deepEqual(['powder', 'groomed'].map((kind) => arrive(kind, 36).state), ['ride', 'fall'],
    'powder takes a landing that packed snow does not');
  assert.ok(arrive('groomed', 19).verdict === CLEAN && arrive('groomed', 19, { tuck: true }).verdict !== CLEAN,
    'standing up out of the tuck is what absorbs a big one');
  assert.equal(arrive('groomed', 5, { skew: 1.4 }).reason, 'CAUGHT AN EDGE');
  assert.equal(arrive('ice', 5, { skew: 1.4 }).state, 'ride', 'ice has nothing to catch');
  assert.equal(arrive('groomed', 5, { skew: 1.4, popped: false }).state, 'ride', 'and a bump taken mid-turn is not a trick');

  // A fall carries on for as far as the speed and the snow say, and ends
  // lying on one side of the body or the other.
  const tumble = (kind, speed) => {
    const r = at(hill((x, z) => z * SLOPE, kind), speed);
    r.fall('hit', speed);
    let turns = 0;
    let contacts = 0;
    let flying = true;
    while (r.state === 'fall') {
      r.step(dt, neutral);
      assert.ok(r.fallElapsed <= RIDER.fallMax + dt, 'a fall never holds the run');
      if (flying && !r.airborne) contacts++;
      flying = r.airborne;
      turns = r.tumble / TAU;
    }
    return { far: -r.pos.z, time: r.fallElapsed, turns, contacts, flat: Math.abs(Math.cos(r.tumble)) };
  };
  const slid = Object.fromEntries(['powder', 'groomed', 'ice'].map((kind) => [kind, tumble(kind, 20)]));
  assert.ok(slid.powder.far < slid.groomed.far * 0.8 && slid.groomed.far * 1.3 < slid.ice.far,
    'powder stops a body short and ice does not: ' + JSON.stringify(slid));
  const slow = tumble('groomed', 10);
  const fast = tumble('groomed', 35);
  assert.ok(fast.far > slow.far * 2.5 && fast.time > slow.time && fast.turns > slow.turns, 'a faster fall is a longer one');
  assert.ok(slid.groomed.flat < 0.35 && slow.flat < 0.35, 'and comes to rest lying down');
  assert.ok(fast.contacts < 8, 'an even slope does not keep throwing a sliding body: ' + fast.contacts);
  console.log(`Hill and snow: rollers ${thrown.map((h) => h.toFixed(1))} m, dips ${smooth.toFixed(1)}/${coasted.toFixed(1)}/${pumped.toFixed(1)} m/s, `
    + `falls ${Object.values(slid).map((q) => q.far.toFixed(0))} m`);
}
