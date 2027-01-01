// Run with: node tests/letters-check.mjs
import assert from 'node:assert/strict';
import * as THREE from '../../../assets/vendor/three/three.module.min.js';
import { Rider } from '../js/rider.js';
import {
  heightAt, getTerrainMaterialAt, nearestCenter, corridorHalfAt, beyondLipAt, guideAt, pipeAt,
} from '../js/terrain.js';
import { kickersIn } from '../js/bigair.js';
import { onHutGround } from '../js/huts.js';
import { setWorldSeed } from '../js/noise.js';
import { LETTERS, wordAt, createLetterRun, letterCue } from '../js/letters.js';

const dt = 1 / 120;
const SEEDS = [0x1EE9566, 0xA11CE, 0x5EED5];
const N = LETTERS.word.length;
const ALL = (1 << N) - 1;

// Where they hang: a pure function of the seed, in order down the hill, each
// where its kind says, and nowhere a halfpipe, a kicker's flight or a hut is.
assert.equal(LETTERS.words[0], LETTERS.word, 'the first word is the game\'s name');
assert.ok(LETTERS.words.every((w) => w.length === N && /^[A-Z]+$/.test(w)), 'every word is as long as the first');
const kinds = {};
for (const seed of SEEDS) {
  setWorldSeed(seed);
  let above = 0;
  for (let k = 0; k < 40; k++) {
    const word = wordAt(k);
    assert.deepEqual(word, wordAt(k), 'the same seed hangs the same word');
    assert.equal(word.map((l) => l.ch).join(''), LETTERS.words[k % LETTERS.words.length]);
    assert.equal(word[0].kind, 'line', 'the first letter is on the racing line');
    for (const l of word) {
      kinds[l.kind] = (kinds[l.kind] || 0) + 1;
      assert.ok(l.z < above - 100, `letters come one after another (${l.ch} of word ${k})`);
      above = l.z;
      const centre = nearestCenter(l.x, l.z);
      const off = Math.abs(l.x - centre) - corridorHalfAt(l.z);
      assert.ok(!onHutGround(l.x, l.z), 'never on a hut\'s ground');
      assert.ok(!pipeAt(guideAt(l.z), l.z), 'never in a halfpipe');
      if (l.kind !== 'hit') assert.equal(kickersIn(l.z - 25, l.z + 110).length, 0, 'never in a kicker\'s flight');
      if (l.kind === 'line' || l.kind === 'hop') assert.equal(l.x, guideAt(l.z));
      if (l.kind === 'wide') assert.ok(off < 0 && off > -8, `a wide letter is on the corduroy's edge (${off})`);
      if (l.kind === 'powder') {
        assert.ok(off > 2 && off <= LETTERS.powderOut + 1e-9 || onHutGround(2 * nearestCenter(l.x, l.z) - l.x, l.z), `a powder letter is past the groomed edge (${off})`);
        assert.ok(getTerrainMaterialAt(l.x, l.z).powder > 0.5, 'and in powder');
      }
      assert.equal(l.up, l.kind === 'hop' ? LETTERS.hopUp : LETTERS.up);
    }
  }
  assert.ok(above < -(LETTERS.first + 39 * LETTERS.every), 'words keep coming down the hill');
}
for (const kind of ['line', 'wide', 'powder', 'hit', 'hop']) assert.ok(kinds[kind] > 2, `${kind} letters exist`);

// The rules: taken by passing through, missed by passing by, whole for five.
{
  setWorldSeed(SEEDS[0]);
  const run = createLetterRun();
  const word = wordAt(0);
  const pass = (l, dx = 0, dy = 0) => run.update(l.x + dx, l.up + dy, l.z + 1, l.x + dx, l.up + dy, l.z - 1);
  let e = pass(word[0]);
  assert.deepEqual(e.map((x) => x.got), [true]);
  assert.equal(run.got, 1);
  assert.equal(pass(word[0]), null, 'a letter is taken once');
  assert.equal(pass(word[1], LETTERS.reach + 0.3), null, 'too far to the side is not a touch');
  assert.equal(pass(word[1], 0, LETTERS.reachUp + 0.2), null, 'nor too high');
  assert.equal(pass(word[1], 0, -LETTERS.reachUp - 0.2), null, 'nor too low');
  // A long frame: the segment is judged, not its ends
  const l1 = word[1];
  e = run.update(l1.x, l1.up, l1.z + 4, l1.x, l1.up, l1.z - 4);
  assert.equal(e[0].got, true, 'a fast frame does not step over a letter');
  // Ridden past
  const l2 = word[2];
  e = run.update(l2.x + 20, 0, l2.z + 1, l2.x + 20, 0, l2.z - LETTERS.gone - 1);
  assert.deepEqual(e.map((x) => x.got), [false]);
  assert.equal(run.missed, 4);
  pass(word[3]);
  e = pass(word[4]);
  assert.deepEqual(e.map((x) => !!x.word), [false], 'four of five is not the word');
  assert.equal(run.words, 0);
  assert.equal(run.k, 1, 'the next word opens when the last letter is behind');
  assert.equal(run.got | run.missed, 0);
  const next = wordAt(1);
  for (const l of next.slice(0, 4)) pass(l);
  e = pass(next[4]);
  assert.deepEqual(e.map((x) => !!x.word), [false, true], 'the fifth of five is the word');
  assert.equal(run.words, 1);
  assert.equal(run.row, 1, 'a missed letter in the word before does not count against this one');
  for (const l of wordAt(2)) pass(l);
  assert.equal(run.row, 2, 'two whole words in a row');
  const broken = wordAt(3)[0];
  run.update(broken.x + 20, 0, broken.z + 1, broken.x + 20, 0, broken.z - LETTERS.gone - 1);
  assert.equal(run.row, 0, 'and a missed letter ends the row');
  run.reset(wordAt(2)[0].z + 50);
  // Not collecting (the title's demo, a rider who is down): only missed
  const third = wordAt(2);
  assert.equal(run.k, 2);
  assert.equal(run.update(third[0].x, LETTERS.up, third[0].z + 1, third[0].x, LETTERS.up, third[0].z - 1, false), null);
  // A restart part of the way down starts on the next whole word
  run.reset(third[1].z);
  assert.equal(run.k, 3);
  assert.equal(run.words, 0);
  run.reset(0);
  assert.equal(run.k, 0);
}

// What the HUD says of the next one.
{
  setWorldSeed(SEEDS[0]);
  const line = guideAt(-500);
  const cue = (kind, dx, dz) => letterCue({ ch: 'P', kind, x: line + dx, z: -500 }, -500 + dz);
  assert.equal(cue('line', 0, 124), 'P · on the line · 120 m');
  assert.equal(cue('hop', 0, 3), 'P · jump for it · 10 m');
  assert.equal(cue('wide', -9, 50), 'P · left edge · 50 m');
  assert.equal(cue('powder', 20, 50), 'P · powder, right · 50 m');
  assert.equal(cue('hit', -6, 50), 'P · side hit, left · 50 m');
}

/* On the real mountain with the real rider. Riding the line alone takes the
   letters on it and no whole word; a rider who goes for each one, and jumps
   for the high ones, takes most of them and whole words with them. */
function ride(seed, metres, keen) {
  setWorldSeed(seed);
  const world = {
    height: heightAt, surfaceAt: getTerrainMaterialAt,
    canStall: (x, z) => Math.abs(x - nearestCenter(x, z)) > corridorHalfAt(z),
    beyond: beyondLipAt, grip: 1, surfaceDrag: 1,
  };
  const rider = new Rider(THREE, world);
  rider.reset(0, guideAt(0));
  const run = createLetterRun();
  const control = { turn: 0, tuck: false, brake: false, jump: false, trickGrab: false, trickFlip: false };
  const tally = { got: 0, missed: 0, words: 0, falls: 0, byKind: {} };
  rider.on('fall', () => tally.falls++);
  let turn = 0;
  const over = () => rider.pos.y - heightAt(rider.pos.x, rider.pos.z) + 0.9;
  let px = rider.pos.x, ph = over(), pz = rider.pos.z;
  for (let t = 0; t < 600 && rider.pos.z > -metres; t += dt) {
    const target = run.letters.find((l) => !((run.got | run.missed) & (1 << l.i)));
    const dz = rider.pos.z - target.z;
    let aimX = guideAt(rider.pos.z - 26);
    let look = 26;
    if (keen && dz > 0 && dz < 130) {
      look = Math.max(6, Math.min(26, dz));
      aimX = target.x;
    }
    const heading = Math.atan2(rider.vel.x, -rider.vel.z);
    const want = Math.atan2(aimX - rider.pos.x, look) - heading;
    turn += (Math.max(-1, Math.min(1, want * 2.4)) - turn) * Math.min(1, dt * 12);
    control.turn = rider.grounded ? turn : 0;
    // Load the legs coming up to a high one, and let go a quarter second out
    const secs = dz / Math.max(5, rider.speed);
    control.jump = keen && target.kind === 'hop' && secs < 1.1 && secs > 0.25;
    rider.step(dt, control);
    const x = rider.pos.x, h = over(), z = rider.pos.z;
    const events = run.update(px, ph, pz, x, h, z, rider.state !== 'fall');
    px = x; ph = h; pz = z;
    for (const e of events || []) {
      if (e.word) tally.words++;
      else {
        tally[e.got ? 'got' : 'missed']++;
        const kind = tally.byKind[e.letter.kind] ||= [0, 0];
        kind[e.got ? 0 : 1]++;
      }
    }
  }
  return tally;
}

let keenGot = 0;
let keenAll = 0;
let keenWords = 0;
for (const seed of SEEDS) {
  const plain = ride(seed, 6000, false);
  const line = plain.byKind.line;
  assert.ok(line[0] >= line[1] * 3 && line[0] >= 3, `riding the line takes the letters on it (${line})`);
  assert.equal(plain.words, 0, 'and never a whole word');
  assert.ok(!plain.byKind.hop || plain.byKind.hop[0] <= 1, 'a high letter needs a jump, or a crest that throws one');
  assert.ok(!plain.byKind.powder || plain.byKind.powder[0] === 0, 'nor a powder one from the piste');
  const keen = ride(seed, 6000, true);
  console.log(seed.toString(16), 'line rider', JSON.stringify(plain), 'keen rider', JSON.stringify(keen));
  keenGot += keen.got;
  keenAll += keen.got + keen.missed;
  keenWords += keen.words;
  for (const kind of Object.keys(keen.byKind)) {
    assert.ok(keen.byKind[kind][0] > 0, `a rider who goes for them can take a ${kind} letter`);
  }
}
assert.ok(keenGot / keenAll > 0.7, `a keen rider takes most letters (${keenGot} of ${keenAll})`);
assert.ok(keenWords >= 2, `and whole words (${keenWords})`);
console.log('letters ok');
